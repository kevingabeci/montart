// The thread a script runs in. Its own words reach nothing: before the first script is read, everything a browser gives a thread
// to talk with is taken away, and the page's rules (see src/main/sceneHost.js) forbid the rest. All it has is one line to Montart, kept in here.
import { SceneWorker } from './sceneWorker.js';

const TALK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'Worker', 'SharedWorker', 'BroadcastChannel', 'importScripts', 'indexedDB', 'caches', 'postMessage', 'close', 'webkitRequestFileSystem', 'webkitRequestFileSystemSync',
  'webkitResolveLocalFileSystemURL', 'webkitResolveLocalFileSystemSyncURL', 'cookieStore', 'Notification', 'PushManager', 'RTCDataChannel', 'FileReaderSync', 'serial', 'scheduler', 'crossOriginIsolated', 'SharedArrayBuffer', 'onmessage', 'MessageChannel', 'reportError'];

self.addEventListener('message', (e) => {
  const [main, page] = e.ports, waits = new Map(), send = main.postMessage.bind(main), look = page.postMessage.bind(page);
  let count = 0;
  for (const n of TALK) for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) { try { delete o[n]; } catch { /* the page's rules hold all the same */ } }
  // The graphics card is all that is needed of what the browser tells about itself.
  const card = navigator.gpu;
  for (let o = self; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) { try { delete o.navigator; } catch { /* as above */ } }
  Object.defineProperty(self, 'navigator', { value: Object.freeze({ gpu: card }) });
  const ask = (what, args) => new Promise((ok, no) => { const id = ++count; waits.set(id, { ok, no }); (['faces', 'bodies', 'person'].includes(what) ? look : send)({ ask: id, what, args }); });
  const answer = ({ data: m }) => { const w = waits.get(m.answer); if (!w) return; waits.delete(m.answer); if (m.error !== undefined) w.no(new Error(m.error)); else w.ok(m.value); };
  const worker = new SceneWorker(ask);
  let turn = Promise.resolve();
  const work = async (m) => {
    let last = -Infinity;
    const out = { begin: (about) => ask('begin', about), frame: (rgba) => ask('write', { rgba }), end: () => ask('end', {}), stop: () => ask('halt', {}) };
    const progress = (x) => { const now = performance.now(); if (now - last > 100) { last = now; send({ id: m.id, progress: x }); } return true; };
    try { send({ id: m.id, ok: await worker.handle(m.a, { progress, out }) }); } catch (e) { send({ id: m.id, error: String(e?.message ?? e).slice(0, 4000), cancelled: e?.cancelled === true }); }
  };
  main.onmessage = (e) => { if (e.data.answer !== undefined) answer(e); else turn = turn.then(() => work(e.data)); };
  page.onmessage = answer;
  send({ ready: true });
}, { once: true });
