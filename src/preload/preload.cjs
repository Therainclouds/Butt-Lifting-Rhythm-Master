const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = [
  'config:update', 'timer:update', 'timer:state', 'timer:phaseChange',
  'reminder:cue', 'reminder:escalate', 'reminder:dismiss', 'reminder:suppressed',
  'rhythm:start', 'rhythm:stop', 'pet:state', 'pet:toast', 'app:state', 'bgm:status'
];

contextBridge.exposeInMainWorld('api', {
  musicSource: process.platform === 'win32' ? '网易云音乐' : '电脑音频',
  getState: () => ipcRenderer.invoke('app:getState'),
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
  send: (channel, payload) => ipcRenderer.send(channel, payload),
  on: (channel, listener) => {
    if (!CHANNELS.includes(channel)) throw new Error('Disallowed IPC channel: ' + channel);
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  }
});
