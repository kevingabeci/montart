// A film written as a script: reads it once, then gives the picture at any moment and the sound of all of it.
import { EditError, Things, Wanted, flag, number, numbers, words } from './parts.js';
import { PRELUDE } from './prelude.js';
import { KIT } from './kit.js';
import { Painter } from './painter.js';
import { Footage } from './footage.js';
import { Listen } from './listen.js';
import { Type } from './type.js';

const real = (v) => typeof v === 'number' && Number.isFinite(v);
// What JavaScript itself has, without what a browser adds, the clock and the like.
const PLAIN = ['Object', 'Function', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'JSON', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Promise', 'Proxy', 'Reflect', 'RegExp', 'Iterator', 'Error', 'AggregateError', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError',
  'TypeError', 'URIError', 'ArrayBuffer', 'DataView', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'Intl',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI', 'escape', 'unescape'].filter((n) => n in globalThis);
const OURS = ['__mesh', '__sim', '__poses', '__points', '__hits', '__track', '__listen', '__say', '__measure'];
/** Everything else a page's worker knows is put out of a script's sight. The walls are elsewhere (see worker.js and src/main/sceneHost.js); this keeps films the same on every computer. */
function unseen() {
  const all = new Set(['Date', 'WebAssembly', 'self', 'window']);
  for (let o = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) for (const n of Object.getOwnPropertyNames(o)) all.add(n);
  for (const n of [...PLAIN, ...OURS, 'Math', 'globalThis', 'eval', 'undefined', 'NaN', 'Infinity', 'arguments', 'constructor', '__bag', '__from', '__out']) all.delete(n);
  return [...all].filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
}

/** Slow things made for the script as it was a moment ago serve again when it asks for the same. */
const shelf = new Map();
function kept(key, things, make) {
  const whole = `${key}|${Object.keys(things.names).sort().map((n) => `${n}=${things.names[n].stamp ?? ''}`).join(';')}`;
  let v = shelf.get(whole);
  if (v === undefined) v = make(); else shelf.delete(whole);
  shelf.set(whole, v);
  if (shelf.size > 60) shelf.delete(shelf.keys().next().value);
  return v;
}

export class SceneFilm {
  /** `names` are the files it knows, `given` are values for the script's own settings, `ask` fetches from outside. A film does one thing at a time. */
  static async open(script, { names = {}, given = {}, ask = null, had } = {}) {
    if (new TextEncoder().encode(script).length > 2_000_000) throw new EditError('that script is too long');
    // What went wrong for an earlier film may be right by now.
    if (had) for (const [k, v] of had) if (v.error) had.delete(k);
    let film;
    const things = new Things(names, async (what, args) => {
      if (what === 'track') return Footage.follow(args.kind, args.a, things);
      if (!ask) throw new EditError('there are no files here');
      return ask(what, args);
    }, had ?? new Map());
    try {
      await things.settled(() => { things.meshes = []; things.sims = []; film = new SceneFilm(script, things, given); });
    } catch (e) {
      // A script that cannot be read at all says where only when asked separately.
      if (e.unread && ask) { const line = await ask('syntax', { script }).catch(() => null); if (line) throw new EditError(`${e.message} (line ${line})`); }
      throw e;
    }
    return film;
  }

  constructor(script, things, given = {}) {
    this.things = things; this.painter = null; this.heard = null;
    this.#read(script, given);
    const about = JSON.parse(this.about()), f = about.film ?? {};
    if (!flag(about, 'draws')) throw new EditError('The script has no draw(t => ...) in it');
    const s = numbers(f, 'size');
    if (s.length !== 2 || !s.every((v) => v >= 16 && v <= 8192)) throw new EditError('The script: size is [width, height], up to 8192');
    this.size = { width: Math.round(s[0] / 2) * 2, height: Math.round(s[1] / 2) * 2 };
    this.fps = number(f, 'fps', 30, 1, 120); this.seconds = number(f, 'length', 5, 0.05, 3600); this.tempo = number(f, 'tempo', 120, 20, 400);
    this.background = f.background ?? '#000000';
    this.shutter = number(f, 'shutter', 0, 0, 1); this.taps = this.shutter > 0 ? Math.trunc(number(f, 'taps', 8, 1, 64)) : 1;
    /** The end runs into the beginning. */
    this.loops = flag(f, 'loop');
    this.cuts = numbers(about, 'cuts').sort((a, b) => a - b);
    this.markers = (Array.isArray(about.marks) ? about.marks : []).map((m) => ({ at: number(m, 'at', 0), label: words(m, 'label') }));
    this.score = Array.isArray(about.score) ? about.score : [];
    /** What can be changed from outside: name, kind, value, low, high, list. */
    this.params = about.params ?? {};
    if (this.score.length > 50_000) throw new EditError('The script: too many sounds');
  }
  get frames() { return Math.max(1, Math.round(this.seconds * this.fps)); }

  #read(script, given) {
    const things = this.things;
    /** Runs something of ours for the script; what goes wrong is thrown there, with its line. */
    const ours = (f) => (...a) => { try { return f(...a); } catch (e) { if (e instanceof Wanted) throw e; throw new Error(e?.message ?? String(e)); } };
    const sim = (i) => { const s = things.sims[i]; if (!s) throw new EditError('no such simulation'); return s; };
    const four = (p) => Array.isArray(p) ? p : Array.from(p);
    const hands = {
      __mesh: (kind, a) => { if (things.meshes.length >= 2000) throw new EditError('too many 3D shapes'); const { Solid } = things.engine('solid'); things.meshes.push(kept(`mesh|${kind}|${a}|${shapes(things, a)}`, things, () => Solid.make(kind, JSON.parse(a), things))); return things.meshes.length - 1; },
      __sim: (kind, a) => { if (things.sims.length >= 50) throw new EditError('too many simulations'); const { Sims } = things.engine('sims'); things.sims.push(kept(`sim|${kind}|${a}|${shapes(things, a)}`, things, () => Sims.make(kind, JSON.parse(a), things))); return things.sims.length - 1; },
      __poses: (i, t) => JSON.stringify(sim(i).poses(t).map((p) => ({ at: four(p.at), quat: four(p.turn), scale: four(p.scale) }))),
      __points: (i, t) => { const p = sim(i).points(t), out = []; if (p.length && typeof p[0] !== 'number') return JSON.stringify(p.map(four)); for (let k = 0; k < p.length; k += 4) out.push([p[k], p[k + 1], p[k + 2], p[k + 3]]); return JSON.stringify(out); },
      __hits: (i) => JSON.stringify(sim(i).hits.map((h) => ({ t: h.t, force: h.force, body: h.body }))),
      __track: (kind, a) => { const o = JSON.parse(a); return JSON.stringify(things.ask('track', { kind, a: o, stamp: things.known(words(o, 'src')).stamp })); },
      __listen: (a) => JSON.stringify(kept(`listen|${a}`, things, () => Listen.levels(JSON.parse(a), things)).map((v) => Math.round(v * 1e4) / 1e4)),
      __say: (a) => { const { Synth } = things.engine('synth'), { take, words: list } = Synth.said(JSON.parse(a), things); return JSON.stringify({ words: list.map((w) => ({ w: w.w, at: w.at, end: w.end })), loud: Array.from(Synth.levels(take), (v) => Math.round(v * 1000) / 1000), seconds: (take.count ?? take.left.length) / Synth.rate }); },
      __measure: (s, a) => { const b = Type.box(s, JSON.parse(a)); return JSON.stringify({ w: b.width, h: b.height }); },
    };
    const maths = Object.create(Object.prototype, Object.getOwnPropertyDescriptors(Math)), hidden = unseen(), bag = Object.create(null);
    for (const n of PLAIN) Object.defineProperty(bag, n, { value: globalThis[n], writable: true, configurable: true });
    Object.defineProperty(bag, 'Math', { value: maths, writable: true, configurable: true }); bag.globalThis = bag;
    const inner = ['Math', ...PLAIN, ...OURS, 'globalThis'];
    // The words stand as they do on the Mac: first ours, then the ready-made pieces, then the script in a block of its own, so that it may
    // use our words, such as line or path, as names. What the pieces hand over goes into `__bag`, new for every film.
    const before = `with (__bag) { return (function (${inner.join(', ')}) { return (function () { ;${PRELUDE}\n;${KIT}\n;if (__from) __given = __from; __out(__frame, __about);\n`;
    const mark = '/*MONTART SCRIPT*/{ ', text = `${before}${mark}${script}\n}\n}).call(__bag); }).call(__bag, ${inner.join(', ')}); }\n//# sourceURL=montart-script`;
    let made;
    try { made = new Function('__bag', '__from', '__out', ...OURS, ...hidden, text); } catch (e) { const wrong = new EditError(`The script: ${e}`); wrong.unread = true; throw wrong; }
    const whole = made.toString(), from = whole.slice(0, whole.indexOf(mark)).split('\n').length - 1, lines = script.split('\n').length;
    /** In the script's own words, with the line of the script it came from. */
    this.trouble = (e) => {
      let line = 0;
      for (const m of String(e?.stack ?? '').matchAll(/montart-script:(\d+):\d+/g)) { const l = Number(m[1]) - from; if (l >= 1 && l <= lines) { line = l; break; } }
      let said; try { said = e === undefined || e === null ? 'the script failed' : String(e); } catch { said = 'the script failed'; }
      return `${said}${line > 0 ? ` (line ${line})` : ''}`;
    };
    try { made(bag, Object.keys(given).length ? JSON.parse(JSON.stringify(given)) : null, (frame, about) => { this.frame = frame; this.about = about; }, ...OURS.map((n) => ours(hands[n]))); } catch (e) {
      if (e instanceof Wanted) throw e;
      if (!this.about) throw new EditError(`Montart's own words are broken: ${e}`);
      throw new EditError(`The script: ${this.trouble(e)}`);
    }
  }

  /** What the script draws at a moment. */
  nodes(t) {
    try { return JSON.parse(this.frame(t)); } catch (e) {
      if (e instanceof Wanted) throw e;
      throw new EditError(`The script, at ${t.toFixed(2)}s: ${this.trouble(e)}`);
    }
  }

  /**
   * The finished picture at a moment, as a canvas that is used again: hand it back with `done(canvas)`. `scale` makes it smaller for
   * a quick look; `marks` gets what was drawn, for the checks.
   */
  async picture(t, scale = 1, marks = null) {
    const p = (this.painter ??= new Painter());
    // The shutter opens at the frame and stays inside its shot.
    const next = this.cuts.find((c) => c > t + 1e-6) ?? Infinity, open = Math.min(this.shutter / this.fps, next - t - 1e-4);
    let out = null, seen = [];
    try {
      for (let i = 0; i < this.taps; i++) {
        const image = await this.things.settled(() => { seen = i === 0 ? [] : seen; return p.paint(this.nodes(t + open * i / this.taps), this.background, this.size, scale, this.things, i, this.taps, marks && i === 0 ? (m) => seen.push(m) : null); });
        if (!out) { out = image; continue; }
        // A running mean: each moment counts the same.
        const k = 1 / (i + 1), w = out.canvas.width, h = out.canvas.height;
        out.globalCompositeOperation = 'destination-in'; out.fillStyle = `rgb(0 0 0 / ${1 - k})`; out.fillRect(0, 0, w, h);
        out.globalCompositeOperation = 'lighter'; out.globalAlpha = k; out.drawImage(image.canvas, 0, 0);
        out.globalAlpha = 1; out.globalCompositeOperation = 'source-over';
        p.drop(image);
      }
    } catch (e) { if (out) p.drop(out); throw e; }
    if (marks) seen.forEach((m) => marks(m));
    this.out = out;
    return out.canvas;
  }
  done(canvas) { if (this.out?.canvas === canvas) { this.painter.drop(this.out); this.out = null; } }
  /** As ImageData: eight bits each of red, green, blue and opacity, from the top row down. */
  async image(t, scale = 1) {
    const c = await this.picture(t, scale);
    try { return this.out.getImageData(0, 0, c.width, c.height); } finally { this.done(c); }
  }
  async file(t, scale, type, quality) {
    const c = await this.picture(t, scale);
    try { return new Uint8Array(await (await c.convertToBlob({ type, quality })).arrayBuffer()); } finally { this.done(c); }
  }
  jpeg(t, scale = 1, quality = 0.8) { return this.file(t, scale, 'image/jpeg', quality); }
  png(t, scale = 1) { return this.file(t, scale, 'image/png'); }
  /** Every value kept, for grading elsewhere: an OpenEXR file, linear light, sixteen bits. */
  async exr(t) {
    const c = await this.picture(t);
    try {
      let d; try { d = this.out.getImageData(0, 0, c.width, c.height, { pixelFormat: 'rgba-float16' }).data; } catch { d = this.out.getImageData(0, 0, c.width, c.height).data; }
      return exrFile(d, c.width, c.height, d instanceof Uint8ClampedArray ? 255 : 1);
    } finally { this.done(c); }
  }

  /** { left, right }, 48000 a second. */
  async sound() {
    this.heard ??= await this.things.settled(async () => { const { Synth } = this.things.engine('synth'); return Synth.render(this.score, this.seconds, this.tempo, this.things); });
    return this.heard;
  }
  close() { this.painter?.close(); this.painter = null; }
}
/** What the shapes a mesh or simulation is made of are themselves made of: their numbers alone say nothing once the script has changed. */
function shapes(things, a) {
  if (!things.meshes.length || !/"mesh"|\bmesh\b/.test(a)) return '';
  return [...a.matchAll(/"mesh":(\d+)/g)].map((m) => { const g = things.meshes[Number(m[1])]; if (!g) return '-'; if (!marks.has(g)) marks.set(g, ++count); return marks.get(g); }).join(',');
}
const marks = new WeakMap();
let count = 0;

function exrFile(d, w, h, over) {
  const half = (v) => { float[0] = v; const x = bits[0], s = (x >>> 16) & 0x8000, e = ((x >>> 23) & 255) - 112, m = x & 0x7fffff; if (e >= 31) return s | 0x7bff; if (e <= 0) return e < -10 ? s : s | ((m | 0x800000) >> (14 - e)); return s | (e << 10) | (m >> 13); };
  const float = new Float32Array(1), bits = new Uint32Array(float.buffer), linear = (v) => { const a = Math.abs(v); return Math.sign(v) * (a <= 0.04045 ? a / 12.92 : ((a + 0.055) / 1.055) ** 2.4); };
  const head = [], text = (s) => { for (const c of s) head.push(c.charCodeAt(0)); head.push(0); }, int = (v) => head.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255), attr = (n, type, size) => { text(n); text(type); int(size); };
  head.push(0x76, 0x2f, 0x31, 0x01); int(2);
  attr('channels', 'chlist', 4 * 18 + 1); for (const c of 'ABGR') { text(c); int(1); int(0); int(1); int(1); } head.push(0);
  attr('compression', 'compression', 1); head.push(0);
  for (const n of ['dataWindow', 'displayWindow']) { attr(n, 'box2i', 16); int(0); int(0); int(w - 1); int(h - 1); }
  attr('lineOrder', 'lineOrder', 1); head.push(0);
  const one = (v) => { float[0] = v; int(bits[0]); };
  attr('pixelAspectRatio', 'float', 4); one(1); attr('screenWindowCenter', 'v2f', 8); one(0); one(0); attr('screenWindowWidth', 'float', 4); one(1); head.push(0);
  const row = 8 + w * 8, start = head.length + h * 8, out = new Uint8Array(start + h * row), view = new DataView(out.buffer);
  out.set(head);
  for (let y = 0; y < h; y++) {
    const at = start + y * row;
    view.setBigUint64(head.length + y * 8, BigInt(at), true); view.setInt32(at, y, true); view.setInt32(at + 4, w * 8, true);
    for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, a = d[i + 3] / over; [a, linear(d[i + 2] / over) * a, linear(d[i + 1] / over) * a, linear(d[i] / over) * a].forEach((v, k) => view.setUint16(at + 8 + (k * w + x) * 2, half(v), true)); }
  }
  return out;
}
