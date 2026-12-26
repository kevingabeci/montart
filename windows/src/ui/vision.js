// Finds faces and people in a picture, on this PC. The models are part of the app and nothing is sent anywhere.
const near = p => new URL(p, import.meta.url).href;
const KIT = '../../node_modules/@mediapipe/tasks-vision/', MODELS = '../../assets/models/';

let kit = null;
const tools = new Map();
/** The library, started once. */
function start() {
  return kit ??= (async () => { const v = await import(near(KIT + 'vision_bundle.mjs')); return { v, files: await v.FilesetResolver.forVisionTasks(near(KIT + 'wasm')) }; })().catch(e => { kit = null; throw e; });
}
/** One finder, made when it is first needed. */
function tool(name, model, make) {
  let t = tools.get(name);
  if (!t) {
    t = (async () => {
      const { v, files } = await start(), answer = await fetch(near(MODELS + model));
      if (!answer.ok) throw new Error(`the part of Montart that finds people is missing (${model})`);
      return make(v, files, { modelAssetBuffer: new Uint8Array(await answer.arrayBuffer()), delegate: 'CPU' });
    })();
    tools.set(name, t);
    t.catch(() => tools.delete(name));
  }
  return t;
}

/** Finds the person in a picture. */
export const Person = {
  segmenter: null,
  get on() { return this.segmenter !== null; },
  /** Has to be waited for once before `mask`. */
  async ready() {
    this.segmenter ??= await tool('person', 'person.tflite', (v, files, baseOptions) => v.ImageSegmenter.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', outputCategoryMask: false, outputConfidenceMasks: true }));
  },
  /** White where the person is, as { data: RGBA, width, height }. `image` is { data, width, height } in RGBA. Null when nobody could be looked for. */
  mask(image) {
    if (!this.segmenter || image.width < 8 || image.height < 8) return null;
    let found = null;
    try {
      found = this.segmenter.segment(new ImageData(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.byteLength), image.width, image.height));
      const m = found.confidenceMasks?.at(-1);
      if (!m) return null;
      const from = m.getAsFloat32Array(), data = new Uint8Array(from.length * 4);
      for (let i = 0; i < from.length; i++) { data[i * 4] = Math.round(Math.min(1, Math.max(0, from[i])) * 255); data[i * 4 + 3] = 255; }
      return { data, width: m.width, height: m.height };
    } catch (e) { console.warn(e.message); return null; } finally { found?.close(); }
  },
};

/** Boxes as shares of the picture: { x: middle, w, h }. */
const boxes = (found, image, dx = 0, least = 0.5) => (found?.detections ?? []).filter(d => (d.categories[0]?.score ?? 0) > least).map(d => ({ x: (dx + d.boundingBox.originX + d.boundingBox.width / 2) / image.width, w: d.boundingBox.width / image.width, h: d.boundingBox.height / image.height }));

export const Finder = {
  /** Every face in a canvas. A wide picture is also looked at in square parts, so small faces are found. */
  async faces(canvas) {
    const make = (v, files, baseOptions) => v.FaceDetector.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', minDetectionConfidence: 0.5 });
    const far = await tool('far', 'face-far.tflite', make), close = await tool('near', 'face-near.tflite', make);
    let found = boxes(far.detect(canvas), canvas);
    if (!found.length) found = boxes(close.detect(canvas), canvas);
    if (!found.length && canvas.width > canvas.height * 1.2) {
      const side = canvas.height, part = new OffscreenCanvas(side, side), c = part.getContext('2d', { willReadFrequently: true }), n = Math.ceil((canvas.width - side) / (side * 0.5)) + 1;
      for (let i = 0; i < n; i++) { const x = Math.round((canvas.width - side) * i / Math.max(1, n - 1)); c.drawImage(canvas, -x, 0); found.push(...boxes(far.detect(part), canvas, x)); }
    }
    return found.filter(b => b.w > 0.02);
  },
  async bodies(canvas) {
    const t = await tool('body', 'body.tflite', (v, files, baseOptions) => v.ObjectDetector.createFromOptions(files, { baseOptions, runningMode: 'IMAGE', scoreThreshold: 0.5, categoryAllowlist: ['person'] }));
    return boxes(t.detect(canvas), canvas);
  },
  /** What the eye goes to first, 0 left to 1 right: where the picture differs most from what surrounds it. Null in an even picture. `image` is ImageData. */
  eye(image) {
    const w = 48, h = Math.max(4, Math.round(w * image.height / image.width)), cell = new Float32Array(w * h * 3), n = new Float32Array(w * h);
    for (let y = 0; y < image.height; y += 2) for (let x = 0; x < image.width; x += 2) {
      const k = (y * image.width + x) * 4, c = Math.min(h - 1, Math.floor(y * h / image.height)) * w + Math.min(w - 1, Math.floor(x * w / image.width));
      const r = image.data[k], g = image.data[k + 1], b = image.data[k + 2];
      cell[c * 3] += (r + g + b) / 3; cell[c * 3 + 1] += r - g; cell[c * 3 + 2] += b - (r + g) / 2; n[c]++;
    }
    for (let i = 0; i < n.length; i++) for (let j = 0; j < 3; j++) cell[i * 3 + j] /= Math.max(1, n[i]);
    const weight = new Float32Array(w * h);
    let top = 0;
    for (const reach of [2, 5, 10]) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let d = 0, m = 0;
      for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
        const p = x + a * reach, q = y + b * reach;
        if (p < 0 || q < 0 || p >= w || q >= h) continue;
        for (let j = 0; j < 3; j++) d += Math.abs(cell[(y * w + x) * 3 + j] - cell[(q * w + p) * 3 + j]);
        m++;
      }
      // The middle counts a little more, as it does for people.
      const v = d / Math.max(1, m) * (1 - 0.35 * Math.hypot((x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5));
      weight[y * w + x] += v;
    }
    for (const v of weight) top = Math.max(top, v);
    if (top < 24) return null;
    let sum = 0, all = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = weight[y * w + x]; if (v > top * 0.6) { sum += v * (x + 0.5) / w; all += v; } }
    return sum / all;
  },
};
