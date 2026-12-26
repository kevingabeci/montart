// The small recording window hands its pieces of film to main and hears when to begin and end. It can do nothing else.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('recorder', {
  say: (what, value) => ipcRenderer.invoke('montart:record', String(what), value),
  on: fn => { ipcRenderer.on('montart:record', (_e, what, value) => fn(what, value)) },
})
