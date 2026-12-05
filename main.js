'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const FormData = require('form-data');
const { WebSocketServer, WebSocket } = require('ws');
const dgram = require('node:dgram');
const { broadcastAddresses } = require('./broadcast');

const PORT = Number(process.env.LANCHAT_PORT || 41234);
const UPORT = Number(process.env.LANCHAT_UDP || 41235);
const TAG = 'lanchat-1';
const TTL = 9000;
const MAX = 2 * 1024 * 1024 * 1024;

const D = () => app.getPath('userData');
const FILES = () => path.join(D(), 'files');
const TMP = () => path.join(D(), 'tmp');
const DB = () => path.join(D(), 'history.ndjson');
const CFG = () => path.join(D(), 'config.json');

let win, myId, myName, srv, wss, udp, bTimer, pTimer;
const peers = new Map();
const socks = new Set();
const outs = new Map();
const seen = new Set();

const cfg = () => { try { return JSON.parse(fs.readFileSync(CFG(), 'utf8')); } catch { return {}; } };
const save = p => fs.writeFileSync(CFG(), JSON.stringify(Object.assign(cfg(), p), null, 2));
const name0 = () => { let u = 'pc'; try { u = os.userInfo().username; } catch {} return u + '@' + os.hostname(); };

function init() {
  const c = cfg();
  myId = c.id || crypto.randomUUID();
  myName = c.name || name0();
  save({ id: myId, name: myName });
}

const emit = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };
const listPeers = () => [...peers.values()]
  .sort((a, b) => a.name.localeCompare(b.name))
  .map(p => ({ id: p.id, name: p.name, host: p.host }));

async function addHist(r) { await fsp.appendFile(DB(), JSON.stringify(r) + os.EOL); }

async function readHist() {
  try {
    const t = await fsp.readFile(DB(), 'utf8');
    return t.split(os.EOL).filter(l => l.trim()).map(l => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

async function sysEvent(text) {
  const r = { id: crypto.randomUUID(), ts: Date.now(), dir: 'sys', from: 'system', fromName: 'sistema', to: null, kind: 'system', text };
  await addHist(r);
  emit('chat:event', r);
}

function fanout(r) {
  const d = JSON.stringify(r);
  for (const w of socks) if (w.readyState === WebSocket.OPEN) w.send(d);
}

async function incoming(ev) {
  if (!ev || !ev.id || seen.has(ev.id)) return;
  seen.add(ev.id);
  if (seen.size > 5000) seen.clear();
  const r = {
    id: ev.id, ts: ev.ts || Date.now(), dir: 'in',
    from: ev.from || '?', fromName: ev.fromName || 'Desconhecido',
    to: ev.to || null,
    kind: ev.kind === 'file' ? 'file' : 'text',
    text: ev.kind === 'text' ? String(ev.text || '').slice(0, 100000) : undefined,
    file: ev.file
  };
  await addHist(r);
  emit('chat:event', r);
  fanout(r);
}

const targets = to => to ? (peers.get(to) ? [peers.get(to)] : []) : [...peers.values()];
const url = p => 'http://' + p.host + ':' + p.port;

async function sendText(text, to) {
  const r = { id: crypto.randomUUID(), ts: Date.now(), dir: 'out', from: myId, fromName: myName, to: to || null, kind: 'text', text };
  await addHist(r);
  emit('chat:event', r);
  fanout(r);
  for (const p of targets(to)) {
    fetch(url(p) + '/api/message', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: r.id, from: myId, fromName: myName, to: r.to, kind: 'text', text })
    }).catch(() => {});
  }
}

async function sendFile(fp, to) {
  const st = await fsp.stat(fp).catch(() => null);
  if (!st || !st.isFile()) return null;
  const name = path.basename(fp);
  const dest = path.join(FILES(), crypto.randomUUID() + path.extname(name).slice(0, 20));
  await fsp.copyFile(fp, dest);
  const r = { id: crypto.randomUUID(), ts: Date.now(), dir: 'out', from: myId, fromName: myName, to: to || null, kind: 'file', file: { name, size: st.size, path: dest } };
  await addHist(r);
  emit('chat:event', r);
  fanout(r);
  for (const p of targets(to)) {
    const form = new FormData();
    form.append('id', r.id);
    form.append('from', myId);
    form.append('fromName', myName);
    form.append('to', r.to || '');
    form.append('file', fs.createReadStream(dest), { filename: name });
    fetch(url(p) + '/api/file', { method: 'POST', body: form, headers: form.getHeaders(), duplex: 'half' }).catch(() => {});
  }
  return r;
}

function server() {
  const api = express();
  api.use(express.json({ limit: '2mb' }));

  api.get('/api/hello', (q, s) => s.json({ id: myId, name: myName, port: PORT }));

  api.post('/api/message', async (q, s) => {
    const b = q.body || {};
    if (b.kind === 'text' && !b.text) return s.status(400).json({ error: 'vazio' });
    await incoming(b);
    s.json({ ok: true });
  });

  const up = multer({ dest: TMP(), limits: { fileSize: MAX } });

  api.post('/api/file', up.single('file'), async (q, s) => {
    if (!q.file) return s.status(400).json({ error: 'ausente' });
    const name = Buffer.from(q.file.originalname, 'latin1').toString('utf8');
    const dest = path.join(FILES(), crypto.randomUUID() + path.extname(name).slice(0, 20));
    await fsp.rename(q.file.path, dest);
    await incoming({
      id: q.body.id, from: q.body.from, fromName: q.body.fromName,
      to: q.body.to || null, kind: 'file',
      file: { name, size: q.file.size, path: dest }
    });
    s.json({ ok: true });
  });

  const s2 = require('node:http').createServer(api);
  wss = new WebSocketServer({ server: s2, path: '/ws' });
  wss.on('connection', w => {
    socks.add(w);
    w.on('close', () => socks.delete(w));
    w.on('error', () => {});
  });
  return s2;
}

function beacon(host) {
  if (!udp) return;
  const b = Buffer.from(JSON.stringify({ tag: TAG, id: myId, name: myName, port: PORT }));
  const destinations = host ? [host] : broadcastAddresses(os.networkInterfaces());
  if (!destinations.length) destinations.push('255.255.255.255');
  for (const destination of destinations) {
    try { udp.send(b, 0, b.length, UPORT, destination, () => {}); } catch {}
  }
}

async function identify(p) {
  try {
    const r = await fetch(url(p) + '/api/hello', { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return;
    const i = await r.json();
    const c = peers.get(p.id);
    if (c && i.name && i.name !== c.name) {
      c.name = i.name;
      emit('chat:peers', listPeers());
    }
  } catch {}
}

function addPeer(m, host) {
  const known = peers.get(m.id);
  if (known) {
    known.lastSeen = Date.now();
    if (m.name && m.name !== known.name) {
      known.name = m.name;
      emit('chat:peers', listPeers());
    }
    connect(known);
    return;
  }
  const p = { id: m.id, name: m.name || host, host, port: m.port || PORT, lastSeen: Date.now() };
  peers.set(p.id, p);
  emit('chat:peers', listPeers());
  sysEvent(p.name + ' entrou na rede (' + host + ')');
  connect(p);
  identify(p);
  beacon(host);
}

function connect(p) {
  const e = outs.get(p.id);
  if (e && (e.readyState === WebSocket.OPEN || e.readyState === WebSocket.CONNECTING)) return;
  const w = new WebSocket('ws://' + p.host + ':' + p.port + '/ws');
  outs.set(p.id, w);
  w.on('message', b => { try { incoming(JSON.parse(b.toString())); } catch {} });
  w.on('close', () => { if (outs.get(p.id) === w) outs.delete(p.id); });
  w.on('error', () => {});
}

function discovery() {
  udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  udp.on('message', (b, r) => {
    let m;
    try { m = JSON.parse(b.toString()); } catch { return; }
    if (m.tag !== TAG || !m.id || m.id === myId) return;
    addPeer(m, r.address);
  });
  udp.bind(UPORT, () => { try { udp.setBroadcast(true); } catch {} });
  bTimer = setInterval(beacon, 2000);
  beacon();
  pTimer = setInterval(() => {
    const now = Date.now();
    let ch = false;
    for (const [id, p] of peers) {
      if (now - p.lastSeen > TTL) {
        peers.delete(id);
        const w = outs.get(id);
        if (w) { try { w.close(); } catch {} outs.delete(id); }
        sysEvent(p.name + ' saiu da rede');
        ch = true;
      }
    }
    if (ch) emit('chat:peers', listPeers());
  }, 2000);
}

function createWin() {
  win = new BrowserWindow({
    width: 1020, height: 720, title: 'LAN Chat', backgroundColor: '#14161a',
    minWidth: 620, minHeight: 500,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
}

ipcMain.handle('chat:init', async () => ({
  me: { id: myId, name: myName, port: PORT },
  history: await readHist(),
  peers: listPeers()
}));

ipcMain.handle('chat:setName', (e, n) => {
  myName = String(n || '').trim().slice(0, 40) || name0();
  save({ name: myName });
  beacon();
  sysEvent('voce agora aparece como ' + myName);
  return myName;
});

ipcMain.handle('chat:sendText', async (e, t, to) => {
  const c = String(t || '').trim();
  if (!c) return false;
  await sendText(c, to);
  return true;
});

ipcMain.handle('chat:pickFiles', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('chat:sendFiles', async (e, ps, to) => {
  let n = 0;
  for (const p of ps || []) if (await sendFile(p, to)) n++;
  return n;
});

ipcMain.handle('chat:openFile', (e, p) => shell.openPath(p));
ipcMain.handle('chat:revealFile', (e, p) => shell.showItemInFolder(p));
ipcMain.handle('chat:clear', async () => { await fsp.writeFile(DB(), ''); return true; });

app.whenReady().then(async () => {
  await fsp.mkdir(FILES(), { recursive: true });
  await fsp.mkdir(TMP(), { recursive: true });
  init();
  srv = server();
  srv.listen(PORT, '0.0.0.0');
  discovery();
  createWin();
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

app.on('before-quit', () => {
  clearInterval(bTimer);
  clearInterval(pTimer);
  try { udp.close(); } catch {}
  try { srv.close(); } catch {}
});