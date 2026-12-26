// The page around the thread a script runs in. It starts the thread, hands it its line to Montart, and finds faces and people for it.
import { Person } from '../ui/vision.js';

const near = (p) => new URL(p, import.meta.url).href, KIT = '../../node_modules/@mediapipe/tasks-vision/', MODELS = '../../assets/models/';
const picture = ({ data, width, height }) => new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height);
let kit = null;
const tools = new Map();
/** A finder, made when it is first needed. */
function tool(name, model, make) {
  if (!tools.has(name)) {
    const t = (async () => {
      kit ??= import(near(`${KIT}vision_bundle.mjs`)).then(async (v) => ({ v, files: await v.FilesetResolver.forVisionTasks(near(`${KIT}wasm`)) }));
      const { v, files } = await kit, answer = await fetch(near(MODELS + model));
      if (!answer.ok) throw new Error(`the part of Montart that finds people is missing (${model})`);
      return make(v, files, { modelAssetBuffer: new Uint8Array(await answer.arrayBuffer()), delegate: 'CPU' });
    })();
    tools.set(name, t);
    t.catch(() => { tools.delete(name); kit = null; });
  }
  return tools.get(name);
}
const face = (v, files, baseOptions) => v.FaceDetector.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
/** Places as shares of the picture, x and y the middle, and how far a face leans, in degrees. */
const boxes = (found, i) => (found?.detections ?? []).map(({ boundingBox: b, keypoints: k }) => ({ x: (b.originX + b.width / 2) / i.width, y: (b.originY + b.height / 2) / i.height, w: b.width / i.width, h: b.height / i.height, turn: k?.length >= 2 ? Math.atan2((k[1].y - k[0].y) * i.height, (k[1].x - k[0].x) * i.width) * 180 / Math.PI : 0 }));
const FINDS = {
  async faces(p) { const i = picture(p), far = boxes((await tool('far', 'face-far.tflite', face)).detect(i), i); return far.length ? far : boxes((await tool('near', 'face-near.tflite', face)).detect(i), i); },
  async bodies(p) { const i = picture(p), t = await tool('body', 'body.tflite', (v, files, baseOptions) => v.ObjectDetector.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', scoreThreshold: 0.5, categoryAllowlist: ['person'] })); return boxes(t.detect(i), i); },
  /** How much of each spot is a person, 0 to 255; null when nobody could be looked for. */
  async person(p) { await Person.ready(); const m = Person.mask(p); return m && { width: m.width, height: m.height, data: Uint8Array.from({ length: m.width * m.height }, (_, i) => m.data[i * 4]) }; },
};

addEventListener('message', (e) => {
  if (e.source !== window || e.data !== 'montart:line' || e.ports.length !== 2) return;
  const [line, own] = e.ports, { port1, port2 } = new MessageChannel(), worker = new Worker(near(new URLSearchParams(location.search).get('worker') ?? './worker.js'), { type: 'module' });
  worker.onerror = (x) => { own.postMessage({ dead: String(x.message ?? 'its thread did not start') }); };
  port1.onmessage = async ({ data: m }) => {
    try { if (!Object.hasOwn(FINDS, m.what)) throw new Error('that cannot be found'); port1.postMessage({ answer: m.ask, value: await FINDS[m.what](m.args) }); } catch (x) { port1.postMessage({ answer: m.ask, error: String(x?.message ?? x) }); }
  };
  worker.postMessage('line', [line, port2]);
}, { once: true });
