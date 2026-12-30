const { contextBridge, ipcRenderer } = require('electron');
const call = (ch) => async (arg) => { const r = await ipcRenderer.invoke(ch, arg); if (r.error) throw new Error(r.error); return r.ok; };
const api = Object.fromEntries(['search', 'translate', 'openChannel', 'transcribe', 'cancel', 'watch', 'open', 'copy', 'settings', 'save', 'block', 'setKey', 'google'].map((c) => [c, call(c)]));
api.on = (ch, fn) => { if (['progress', 'tr-progress', 'updating'].includes(ch)) ipcRenderer.on(ch, (_, d) => fn(d)); };
contextBridge.exposeInMainWorld('api', api);
