// All this page is given: one line to Montart, passed on once. No bridge, no power of any other kind.
const { ipcRenderer } = require('electron');
ipcRenderer.once('montart:line', (e) => { const go = () => window.postMessage('montart:line', location.origin, e.ports); if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true }); });
