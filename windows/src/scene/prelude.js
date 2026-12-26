// The words a film script is written in. It is plain JavaScript with no way to files or the net; chance and time are fixed,
// so the same script always makes the same film. The text is the same as in Prelude.swift, letter for letter.
export const PRELUDE = `'use strict';
var W = 1920, H = 1080, FPS = 30, LENGTH = 5, TEMPO = 120;
var __film = { size: [1920, 1080], fps: 30, length: 5, tempo: 120, background: '#0b0b0d', shutter: 0, taps: 1 };
var __draw = null, __stack = [], __score = [], __cuts = [], __marks = [], __building = true, __params = {}, __seed = 7;

function film(o) {
  if (!__building) throw new Error('film() belongs at the top of the script');
  Object.assign(__film, o || {});
  W = __film.size[0]; H = __film.size[1]; FPS = __film.fps; LENGTH = __film.length; TEMPO = __film.tempo;
}
function draw(f) { __draw = f; }
/** A value that can be changed from outside without touching the script: number('glow', 0.4, 0, 1). */
function number(name, value, low, high) { __params[name] = { kind: 'number', value: value, low: low, high: high }; return name in __given ? Math.min(high ?? Infinity, Math.max(low ?? -Infinity, +__given[name])) : value; }
function color(name, value) { __params[name] = { kind: 'color', value: value }; return name in __given ? String(__given[name]) : value; }
function choice(name, value, list) { __params[name] = { kind: 'choice', value: value, list: list }; return list.includes(__given[name]) ? __given[name] : value; }
function words(name, value) { __params[name] = { kind: 'words', value: value }; return name in __given ? String(__given[name]) : value; }
/** Says that the picture changes at once here, so that the checks and the shutter know. */
function cut(...times) { __cuts.push(...times.flat()); }
function marker(at, label) { __marks.push({ at: at, label: String(label) }); }

// Time ------------------------------------------------------------------------------------------------------
const beat = (n) => n * 60 / TEMPO;
const bar = (n, of = 4) => beat(n * of);
const frame = (n) => n / FPS;
/** 0 before the beat falls, then how far the present beat has gone, 0 to 1. */
const pulse = (t, every = 1, fall = 0.25) => { const b = beat(every), x = ((t % b) + b) % b; return Math.exp(-x / fall * 3); };

// Numbers ---------------------------------------------------------------------------------------------------
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, k) => Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : a + (b - a) * k;
const map = (x, a, b, c, d) => c + (d - c) * clamp((x - a) / (b - a));
const wave = (t, every = 1, low = 0, high = 1) => low + (high - low) * (0.5 - 0.5 * Math.cos(t / every * 2 * Math.PI));
const TAU = Math.PI * 2, deg = (r) => r * 180 / Math.PI, rad = (d) => d * Math.PI / 180;
/** Chance that is the same every time: random(3) gives a function of its own. */
function random(seed = 1) {
  let s = (seed * 2654435761 + 1013904223) >>> 0;
  const r = (a = 1, b) => { s = (s + 0x6D2B79F5) >>> 0; let z = s; z = Math.imul(z ^ (z >>> 15), z | 1); z ^= z + Math.imul(z ^ (z >>> 7), z | 61); const u = ((z ^ (z >>> 14)) >>> 0) / 4294967296; return b === undefined ? u * a : a + (b - a) * u; };
  r.pick = (list) => list[Math.floor(r() * list.length)];
  r.shuffle = (list) => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  r.gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TAU * r());
  return r;
}
Math.random = random(20);
const __hash = (x, y, z) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 1440662683) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Smooth noise, 0 to 1, over one, two or three numbers. */
function noise(x, y = 0, z = 0) {
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z), f = (u) => u * u * u * (u * (u * 6 - 15) + 10), u = f(x - a), v = f(y - b), w = f(z - c), L = (p, q, k) => p + (q - p) * k;
  const s = (k) => L(L(__hash(a, b, k), __hash(a + 1, b, k), u), L(__hash(a, b + 1, k), __hash(a + 1, b + 1, k), u), v);
  return z === 0 ? s(0) : L(s(c), s(c + 1), w);
}

// Movement --------------------------------------------------------------------------------------------------
const __bez = (x1, y1, x2, y2) => (x) => { if (x <= 0) return 0; if (x >= 1) return 1; let a = 0, b = 1, m = x; for (let i = 0; i < 24; i++) { m = (a + b) / 2; const v = 3 * m * (1 - m) * (1 - m) * x1 + 3 * m * m * (1 - m) * x2 + m * m * m; if (v < x) a = m; else b = m; } return 3 * m * (1 - m) * (1 - m) * y1 + 3 * m * m * (1 - m) * y2 + m * m * m; };
const ease = {
  linear: (x) => clamp(x), in: (x) => clamp(x) ** 3, out: (x) => 1 - (1 - clamp(x)) ** 3, both: (x) => { x = clamp(x); return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2; },
  snap: __bez(0.16, 1, 0.3, 1), whip: __bez(0.87, 0, 0.13, 1), leave: __bez(0.7, 0, 0.84, 0), glide: __bez(0.45, 0, 0.15, 1),
  fall: (x) => clamp(x) ** 2, back: (x) => { x = clamp(x) - 1; return 1 + 2.70158 * x ** 3 + 1.70158 * x * x; }, soft: (x) => { x = clamp(x); return x * x * (3 - 2 * x); },
  bounce: (x) => { x = clamp(x); const n = 7.5625, d = 2.75; if (x < 1 / d) return n * x * x; if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75; if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375; return n * (x -= 2.625 / d) * x + 0.984375; },
  elastic: (x) => { x = clamp(x); return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * TAU / 3) + 1; },
  get inOut() { return ease.both; }, curve: __bez, steps: (n) => (x) => Math.floor(clamp(x) * n) / n,
};
const __ease = (e) => typeof e === 'function' ? e : (ease[e] || ease.snap);
/** From one value to another between two times: ramp(t, 1, 1.5, 0, 200, 'whip'). Values may be numbers or lists of them. */
const ramp = (t, from, to, a = 0, b = 1, e = 'snap') => mix(a, b, __ease(e)(to <= from ? (t >= from ? 1 : 0) : clamp((t - from) / (to - from))));
/** In, a rest, and out again: 0, then 1, then 0. */
const show = (t, from, to, inFor = 0.35, outFor = 0.25) => t < from || t >= to ? 0 : Math.min(ramp(t, from, from + inFor, 0, 1, 'snap'), 1 - ramp(t, to - outFor, to, 0, 1, 'leave'));
/** Keys: key(t, [[0, 0], [1, 100, 'whip'], [2, 50]]). The third says how it gets there. */
function key(t, list, e = 'glide') {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) if (t < list[i][0]) return ramp(t, list[i - 1][0], list[i][0], list[i - 1][1], list[i][1], list[i][2] || e);
  return list[list.length - 1][1];
}
/** A spring let go at \`from\`: worked out exactly, so it can be asked for at any time. */
function spring(t, from = 0, a = 0, b = 1, o = {}) {
  const x = t - from; if (x <= 0) return a;
  const w = TAU / (o.period ?? 0.45), z = clamp(o.calm ?? 0.55, 0.02, 1), v0 = o.speed ?? 0;
  let k; if (z >= 1) k = 1 - Math.exp(-w * x) * (1 + (w - v0) * x); else { const d = w * Math.sqrt(1 - z * z); k = 1 - Math.exp(-z * w * x) * (Math.cos(d * x) + (z * w - v0) / d * Math.sin(d * x)); }
  return mix(a, b, k);
}
/** The same thing for many, each a little later: each(5, 0.05, (i, late) => ...). */
const each = (n, late, f) => { const list = Array.isArray(n) ? n : Array.from({ length: n }, (_, i) => i); return list.map((v, i) => f(v, i * late, i)); };
/** Held drawings, as if made by hand: onTwos(t) gives twelve a second. */
const onTwos = (t, perSecond = 12) => Math.floor(t * perSecond + 1e-6) / perSecond;
const shake = (t, size = 10, speed = 12, seed = 1) => [(noise(t * speed, seed * 17) - 0.5) * 2 * size, (noise(t * speed, seed * 31 + 5) - 0.5) * 2 * size];

// Colour ----------------------------------------------------------------------------------------------------
const __rgb = (c) => { if (Array.isArray(c)) return c.length > 3 ? c : [...c, 1]; let h = String(c).replace('#', ''); if (h.length < 6) h = [...h].map((x) => x + x).join(''); return [0, 2, 4, 6].map((i) => i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1); };
const __hex = (c) => '#' + c.map((v) => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('');
const blend = (a, b, k) => { const p = __rgb(a), q = __rgb(b), l = (v) => v ** 2.2, g = (v) => v ** (1 / 2.2); return __hex([0, 1, 2].map((i) => g(l(p[i]) + (l(q[i]) - l(p[i])) * clamp(k))).concat(p[3] + (q[3] - p[3]) * clamp(k))); };
const fade = (c, a) => { const p = __rgb(c); return __hex([p[0], p[1], p[2], p[3] * clamp(a)]); };
const hue = (h, s = 0.8, l = 0.6, a = 1) => { h = ((h % 1) + 1) % 1; const f = (n) => { const k = (n + h * 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return __hex([f(0), f(8), f(4), a]); };
/** linear(['#f00', '#00f'], 90), radial([...]), sweep([...]): usable wherever a colour is. */
const linear = (colors, angle = 90, stops) => ({ gradient: 'linear', colors, angle, stops });
const radial = (colors, o = {}) => ({ gradient: 'radial', colors, ...o });
const sweep = (colors, angle = 0) => ({ gradient: 'sweep', colors, angle });

// Drawing ---------------------------------------------------------------------------------------------------
function __put(k, o) { if (__building) throw new Error(k + '() belongs inside draw()'); const n = Object.assign({}, o, { k: k }); __stack[__stack.length - 1].push(n); return n; }
/** x and y are the middle of the thing, in pixels from the top left. */
const rect = (o) => __put('rect', o), ellipse = (o) => __put('ellipse', o), circle = (o) => __put('ellipse', { ...o, w: (o.r ?? (o.w ?? 100) / 2) * 2, h: (o.r ?? (o.w ?? 100) / 2) * 2 });
const path = (d, o = {}) => __put('path', { d: Array.isArray(d) ? d : String(d), ...o });
const line = (a, b, o = {}) => __put('path', { d: [a, b], stroke: '#fff', width: 4, ...o });
const star = (o) => __put('star', o);
const text = (s, o = {}) => __put('text', { text: String(s), x: W / 2, y: H / 2, ...o, ...(o.reveal && o.k !== undefined ? { reveal: { ...(typeof o.reveal === 'string' ? { how: o.reveal } : o.reveal), k: o.k } } : {}) });
const image = (src, o = {}) => __put('image', { src: src, x: W / 2, y: H / 2, ...o });
/** A moment of a video: video('m2', { t: t + 3, w: W, h: H, fit: 'cover' }). */
const video = (src, o = {}) => __put('video', { src: src, t: 0, x: W / 2, y: H / 2, ...o });
/** Many small dots at once: dots([[x, y, r, alpha], ...], { fill }). */
const dots = (list, o = {}) => __put('dots', { list, ...o });
/** Things moved, faded, blurred, masked or mixed as one. */
function group(o, f) { const n = __put('group', o); const inner = []; __stack.push(inner); try { f(); } finally { __stack.pop(); } n.children = inner; return n; }
function mask(shape, f, o = {}) { const n = __put('group', o); const m = [], c = []; __stack.push(m); try { shape(); } finally { __stack.pop(); } __stack.push(c); try { f(); } finally { __stack.pop(); } n.mask = m; n.children = c; return n; }
/** A view that moves over the drawing: camera({ x, y, zoom, turn }, () => ...). x and y are what stands in the middle. */
const camera = (o, f) => { const z = o.zoom ?? 1; return group({ ...o, x: W / 2, y: H / 2, scale: z, turn: -(o.turn ?? 0), fromX: o.x ?? W / 2, fromY: o.y ?? H / 2 }, f); };
/** Something seen in 3D. See mesh, sim. */
const scene3d = (o) => __put('scene', o);
const measure = (s, o = {}) => JSON.parse(__measure(String(s), JSON.stringify(o)));

// Made once -------------------------------------------------------------------------------------------------
const __once = (what) => { if (!__building) throw new Error(what + ' belongs at the top of the script, not inside draw()'); };
const mesh = new Proxy({}, { get: (_, kind) => (...a) => { __once('mesh.' + kind); const o = a.length === 1 && !Array.isArray(a[0]) && typeof a[0] === 'object' ? a[0] : { list: a }; return { mesh: __mesh(String(kind), JSON.stringify(o)) }; } });
const sim = new Proxy({}, { get: (_, kind) => (o = {}) => {
  __once('sim.' + kind); const id = __sim(String(kind), JSON.stringify({ seconds: Math.min(120, LENGTH), ...o }));
  return { sim: id, at: (t) => ({ sim: id, t: t }), poses: (t) => JSON.parse(__poses(id, t)), points: (t) => JSON.parse(__points(id, t)), get hits() { return JSON.parse(__hits(id)); },
           draw: (t, o = {}) => __put('sim', { sim: id, t: t, x: W / 2, y: H / 2, w: W, h: H, ...o }) };
} });
/** What was followed through a video, by its own seconds. */
const __path = (list) => { const first = list[0]; return { list, at: (t) => {
  let a = 0, b = list.length - 1; if (t <= list[0][0]) b = 0; else if (t >= list[b][0]) a = b; else while (b - a > 1) { const m = (a + b) >> 1; if (list[m][0] <= t) a = m; else b = m; }
  const p = list[a], q = list[b], k = q[0] > p[0] ? (t - p[0]) / (q[0] - p[0]) : 0, v = p.map((x, i) => x + (q[i] - x) * k);
  return { x: v[1], y: v[2], w: v[3], h: v[4], turn: v[5], scale: first[3] > 0 ? Math.sqrt(v[3] * v[4] / (first[3] * first[4])) : 1 };
} }; };
const track = new Proxy({}, { get: (_, kind) => (src, o = {}) => { __once('track.' + kind); return __path(JSON.parse(__track(String(kind), JSON.stringify({ ...o, src })))); } });
/** A place in a video, as a place in the film. */
const on = (p, size, o) => { const k = o.w / size[0] * (o.scale ?? 1), kh = o.h ? Math.max(k, o.h / size[1] * (o.scale ?? 1)) : k; return { ...p, x: (o.x ?? W / 2) + (p.x - size[0] / 2) * kh, y: (o.y ?? H / 2) + (p.y - size[1] / 2) * kh, w: p.w * kh, h: p.h * kh }; };
/** How loud a sound is over time, 0 to 1. */
const listen = (src, o = {}) => { __once('listen'); const list = JSON.parse(__listen(JSON.stringify({ ...o, src }))); return { list, at: (t) => { const x = clamp(t * 60, 0, list.length - 1), i = Math.floor(x); return list.length ? list[i] + ((list[i + 1] ?? list[i]) - list[i]) * (x - i) : 0; } }; };
/** Speaks a line in the film and gives its words with the times they are really heard, for captions and for mouths. */
const say = (text, o = {}) => {
  __once('say'); const r = JSON.parse(__say(JSON.stringify({ ...o, text: String(text) }))), at = o.at ?? 0;
  __score.push({ kind: 'speak', ...o, text: String(text), at });
  const list = r.words.map((w) => ({ w: w.w, at: w.at + at, end: w.end + at }));
  list.loud = (t) => r.loud[clamp(Math.round((t - at) * 60), 0, r.loud.length - 1)] ?? 0; list.end = at + r.seconds;
  return list;
};
/** An outline the person can draw on the picture and move over time: shape('Mask', [[x, y], ...]) or [[time, [[x, y], ...]], ...]. */
function shape(name, value) {
  const keyed = (v) => Array.isArray(v?.[0]?.[1]) ? v : [[0, v ?? []]];
  __params[name] = { kind: 'shape', value: keyed(value) };
  return __keys(name in __given ? keyed(__given[name]) : keyed(value));
}
const __keys = (keys) => ({ keys, at: (t) => {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) {
    const a = keys[i - 1], b = keys[i], k = (t - a[0]) / (b[0] - a[0]);
    return a[1].length === b[1].length ? a[1].map((p, j) => mix(p, b[1][j], k)) : morph(a[1], b[1], k);
  }
  return keys[keys.length - 1][1];
} });
/** What is drawn in f, cut out by a hand-drawn outline: cutout(mask.at(t), () => video(...), { feather: 6, out: false }). */
const cutout = (points, f, o = {}) => { const { feather = 0, out = false, smooth = true, grow = 0, ...rest } = o; return mask(() => path(points, { closed: true, smooth, fill: '#ffffff', ...(grow > 0 ? { stroke: '#ffffff', width: grow * 2 } : {}), ...(feather > 0 ? { blur: feather } : {}) }), f, { ...rest, maskOut: out }); };
/** Paint made by code like GLSL: see the guide on footage. */
const shader = (code, o = {}) => __put('shader', { code: String(code), x: W / 2, y: H / 2, w: W, h: H, t: 0, ...o });
/** sound.kick({ at: beat(2) }), sound.note({ at: 1, pitch: 'C4', for: 0.5 }), sound.whoosh({ at: 3 }) ... */
const sound = new Proxy({}, { get: (_, kind) => (o = {}) => { __once('sound.' + kind); __score.push({ kind: String(kind), at: 0, ...o }); } });

var __given = {};
function __frame(t) { __building = false; const top = []; __stack = [top]; if (__draw) __draw(t); return JSON.stringify(top); }
function __about() { return JSON.stringify({ film: __film, score: __score, cuts: __cuts, marks: __marks, params: __params, draws: !!__draw }); }`;
