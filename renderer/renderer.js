'use strict';

const log = document.getElementById('log');
const input = document.getElementById('input');
const nameInput = document.getElementById('name');
const status = document.getElementById('status');
const peerList = document.getElementById('peer-list');
const channels = document.getElementById('channels');
const channelBar = document.getElementById('channel-bar');
const peerCount = document.getElementById('peer-count');

const state = { me: null, channel: 'broadcast', peers: [], history: [], unread: new Map() };

function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}

const hhmm = ts => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function peerName(id) {
  const p = state.peers.find(x => x.id === id);
  return p ? p.name : id.slice(0, 8);
}

function matches(r) {
  if (r.kind === 'system') return state.channel === 'broadcast';
  if (state.channel === 'broadcast') return !r.to;
  return !!r.to && (r.dir === 'out' ? r.to === state.channel : state.me && r.to === state.me.id && r.from === state.channel);
}

function appendOne(r) {
  if (r.kind === 'system') {
    const el = document.createElement('div');
    el.className = 'sys';
    el.textContent = hhmm(r.ts) + ' - ' + r.text;
    log.appendChild(el);
    return;
  }
  const el = document.createElement('div');
  el.className = 'msg' + (r.dir === 'out' ? ' out' : '');
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = (r.dir === 'out' ? 'voce' : r.fromName) + ' - ' + hhmm(r.ts);
  el.appendChild(meta);

  if (r.kind === 'file' && r.file) {
    const row = document.createElement('div');
    row.className = 'file';
    const info = document.createElement('div');
    const nm = document.createElement('div');
    nm.className = 'name';
    nm.textContent = r.file.name;
    const sz = document.createElement('div');
    sz.className = 'size';
    sz.textContent = fmtSize(r.file.size);
    info.append(nm, sz);
    const o = document.createElement('button');
    o.textContent = 'abrir';
    o.onclick = () => window.api.openFile(r.file.path);
    const p = document.createElement('button');
    p.textContent = 'pasta';
    p.onclick = () => window.api.revealFile(r.file.path);
    const download = document.createElement('button');
    download.textContent = 'baixar';
    download.onclick = async () => {
      try { await window.api.downloadFile(r.id); }
      catch { alert('Nao foi possivel salvar o arquivo.'); }
    };
    row.append(info, o, p, download);
    el.appendChild(row);
  } else {
    const t = document.createElement('div');
    t.className = 'text';
    t.textContent = r.text || '';
    el.appendChild(t);
    const copy = document.createElement('button');
    copy.className = 'copy-message';
    copy.type = 'button';
    copy.textContent = 'copiar';
    copy.title = 'Copiar mensagem inteira';
    copy.setAttribute('aria-label', 'Copiar mensagem inteira');
    copy.onclick = async () => {
      try {
        await window.api.copyText(r.text || '');
        copy.textContent = 'copiado';
        clearTimeout(copy.resetTimer);
        copy.resetTimer = setTimeout(() => { copy.textContent = 'copiar'; }, 2000);
      } catch {
        alert('Nao foi possivel copiar a mensagem.');
      }
    };
    el.appendChild(copy);
  }
  log.appendChild(el);
}

function renderLog() {
  log.innerHTML = '';
  const items = state.history.filter(matches);
  if (!items.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = state.channel === 'broadcast'
      ? 'Nenhuma mensagem para a rede ainda.'
      : 'Nenhuma mensagem direta com ' + peerName(state.channel) + '.';
    log.appendChild(p);
    return;
  }
  items.forEach(appendOne);
  log.scrollTop = log.scrollHeight;
}

function renderChannels() {
  channels.innerHTML = '';
  const all = document.createElement('li');
  all.className = 'channel' + (state.channel === 'broadcast' ? ' active' : '');
  const al = document.createElement('div');
  al.className = 'label';
  const ad = document.createElement('span');
  ad.className = 'dot all';
  const an = document.createElement('span');
  an.textContent = 'Todos';
  al.append(ad, an);
  const as = document.createElement('span');
  as.className = 'sub';
  as.textContent = 'broadcast';
  all.append(al, as);
  all.onclick = () => setChannel('broadcast');
  channels.appendChild(all);

  const known = new Set(state.peers.map(p => p.id));
  for (const r of state.history) {
    if (r.to) known.add(r.to);
    if (r.from !== 'system' && r.from !== (state.me && state.me.id)) known.add(r.from);
  }
  known.delete('system');
  known.delete('broadcast');
  if (state.me) known.delete(state.me.id);

  for (const id of known) {
    const li = document.createElement('li');
    const online = state.peers.some(p => p.id === id);
    li.className = 'channel' + (state.channel === id ? ' active' : '');
    const label = document.createElement('div');
    label.className = 'label';
    const dot = document.createElement('span');
    dot.className = 'dot';
    if (!online) dot.style.background = '#4a525e';
    const name = document.createElement('span');
    name.textContent = peerName(id);
    label.append(dot, name);
    const sub = document.createElement('span');
    sub.className = 'sub';
    sub.textContent = online ? 'online' : 'offline';
    const n = state.unread.get(id) || 0;
    if (n) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = n > 99 ? '99+' : String(n);
      label.appendChild(b);
    }
    li.append(label, sub);
    li.onclick = () => setChannel(id);
    channels.appendChild(li);
  }
}

function renderPeerList() {
  peerList.innerHTML = '';
  for (const p of state.peers) {
    const li = document.createElement('li');
    const label = document.createElement('div');
    label.className = 'label';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const name = document.createElement('span');
    name.textContent = p.name;
    label.append(dot, name);
    const host = document.createElement('span');
    host.className = 'sub';
    host.textContent = p.host;
    li.append(label, host);
    li.onclick = () => setChannel(p.id);
    peerList.appendChild(li);
  }
  status.textContent = state.peers.length
    ? state.peers.length + (state.peers.length === 1 ? ' maquina na rede' : ' maquinas na rede')
    : 'procurando...';
  status.className = 'connection-status' + (state.peers.length ? '' : ' offline');
  if (peerCount) peerCount.textContent = String(state.peers.length);
}

function setChannel(id) {
  state.channel = id;
  state.unread.delete(id);
  channelBar.textContent = id === 'broadcast' ? 'Todos (broadcast)' : 'Conversa direta - ' + peerName(id);
  input.placeholder = id === 'broadcast' ? 'Mensagem para todos...' : 'Mensagem para ' + peerName(id) + '...';
  renderChannels();
  renderLog();
  input.focus();
}

const currentTarget = () => state.channel === 'broadcast' ? null : state.channel;

async function sendText() {
  const t = input.value;
  if (!t.trim()) return;
  input.value = '';
  input.style.height = 'auto';
  await window.api.sendText(t, currentTarget());
}

async function sendFiles(paths) {
  try { await window.api.sendFiles(paths, currentTarget()); }
  catch { alert('Nao foi possivel enviar o arquivo. Verifique a conexao e se o arquivo esta disponivel.'); }
}

function onEvent(r) {
  state.history.push(r);
  if (matches(r)) {
    if (log.querySelector('.empty')) log.innerHTML = '';
    appendOne(r);
    log.scrollTop = log.scrollHeight;
  } else if (r.kind !== 'system' && r.dir === 'in') {
    state.unread.set(r.from, (state.unread.get(r.from) || 0) + 1);
  }
  if (r.kind !== 'system') renderChannels();
}

function onPeers(list) {
  state.peers = list;
  renderPeerList();
  renderChannels();
}

function wire() {
  document.getElementById('send').onclick = sendText;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendText(); }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 140) + 'px';
  });
  document.getElementById('attach').onclick = async () => {
    const ps = await window.api.pickFiles();
    if (ps.length) await sendFiles(ps);
  };
  document.getElementById('clear').onclick = async () => {
    await window.api.clear();
    state.history = [];
    state.unread.clear();
    renderChannels();
    renderLog();
  };
  nameInput.addEventListener('change', async () => {
    nameInput.value = await window.api.setName(nameInput.value);
  });
  const f = document.getElementById('drop');
  window.addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    f.classList.add('drag');
  });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) f.classList.remove('drag'); });
  window.addEventListener('drop', async e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    f.classList.remove('drag');
    const ps = [...e.dataTransfer.files].map(x => window.api.pathForFile(x)).filter(Boolean);
    if (ps.length) await sendFiles(ps);
  });
}

async function boot() {
  wire();
  window.api.onEvent(onEvent);
  window.api.onNotice(message => alert(message));
  window.api.onPeers(onPeers);
  const r = await window.api.init();
  state.me = r.me;
  state.history = r.history;
  state.peers = r.peers;
  nameInput.value = r.me.name;
  renderPeerList();
  setChannel('broadcast');
}

boot();