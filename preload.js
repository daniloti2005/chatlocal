'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('chat:init'),
  setName: n => ipcRenderer.invoke('chat:setName', n),
  sendText: (t, to) => ipcRenderer.invoke('chat:sendText', t, to),
  pickFiles: () => ipcRenderer.invoke('chat:pickFiles'),
  sendFiles: (p, to) => ipcRenderer.invoke('chat:sendFiles', p, to),
  openFile: p => ipcRenderer.invoke('chat:openFile', p),
  revealFile: p => ipcRenderer.invoke('chat:revealFile', p),
  copyText: text => ipcRenderer.invoke('chat:copyText', text),
  downloadFile: id => ipcRenderer.invoke('chat:downloadFile', id),
  clear: () => ipcRenderer.invoke('chat:clear'),
  pathForFile: f => webUtils.getPathForFile(f),
  onEvent: cb => ipcRenderer.on('chat:event', (_e, d) => cb(d)),
  onNotice: cb => ipcRenderer.on('chat:notice', (_e, d) => cb(d)),
  onPeers: cb => ipcRenderer.on('chat:peers', (_e, d) => cb(d))
});