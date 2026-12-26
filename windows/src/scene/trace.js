// Draws a 3D scene by following light through it: reads what `scene3d` was given, lays it out for the
// graphics chip and gathers the samples (the tracing itself is in traceShader.js). Where there is no chip that
// WebGPU can use, the processor draws the same scene in a simpler way, and `Tracer.note` says so.
import { EditError, number, words, flag, vector, numbers } from './parts.js';
import { Solid } from './solid.js';
import { CLEAN_SHADER, ENERGY_SHADER, TRACE_SHADER } from './traceShader.js';

const { min, max, abs, sin, cos, tan, sqrt, floor, exp, PI, hypot } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => hypot(a[0], a[1], a[2]), unit = (a) => mul(a, 1 / len(a)), mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const ss = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
const held = (v, limit = 1e5) => v.map((x) => clamp(x, -limit, limit));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), given = (v) => v !== undefined && v !== null;
const isNum = (v) => typeof v === 'number', list = (v) => Array.isArray(v) ? v : [];
const whole = (v) => isNum(v) && Number.isFinite(v) ? Math.round(v) : undefined;
const cut = (s, n) => String(s).slice(0, n);

// Trees of boxes that find what a ray hits ----------------------------------------------------------------------------

const NOTHING = [1e30, 1e30, 1e30, -1e30, -1e30, -1e30];
/**
 * Sorts `n` boxes (six numbers each: low, high) into a tree. A node is sixteen words: for both branches the low corner, one word,
 * the high corner, one word unused. The first word's top four bits say how many things lie there, or 0 for another node; the rest is where.
 */
export function growTree(box, n, leaf) {
  const order = new Uint32Array(n), nodes = new Float32Array(max(1, n) * 16), refs = new Uint32Array(nodes.buffer);
  for (let i = 0; i < n; i++) order[i] = i;
  let used = 1;
  const write = (node, side, b, ref) => { const at = node * 16 + side * 8; for (let k = 0; k < 3; k++) { nodes[at + k] = b[k]; nodes[at + 4 + k] = b[k + 3]; } refs[at + 3] = ref; };
  const around = (from, to) => { const b = [...NOTHING]; for (let i = from; i < to; i++) { const at = order[i] * 6; for (let k = 0; k < 3; k++) { if (box[at + k] < b[k]) b[k] = box[at + k]; if (box[at + 3 + k] > b[k + 3]) b[k + 3] = box[at + 3 + k]; } } return b; };
  if (n <= leaf) { write(0, 0, around(0, n), (max(1, n) << 28 | 0) >>> 0); write(0, 1, NOTHING, 1 << 28); return { nodes: nodes.subarray(0, 16), refs: refs.subarray(0, 16), order }; }
  const BINS = 12, counts = new Uint32Array(BINS), bins = new Float64Array(BINS * 6), right = new Float64Array(BINS);
  const area = (b, o) => { const x = b[o + 3] - b[o], y = b[o + 4] - b[o + 1], z = b[o + 5] - b[o + 2]; return x < 0 ? 0 : x * y + y * z + z * x; };
  const merge = (a, b, o) => { for (let k = 0; k < 3; k++) { if (b[o + k] < a[k]) a[k] = b[o + k]; if (b[o + 3 + k] > a[k + 3]) a[k + 3] = b[o + 3 + k]; } };
  const todo = [[0, 0, n, 0]];
  while (todo.length) {
    const [node, from, to, depth] = todo.pop(), count = to - from;
    let mid = (from + to) >> 1;
    // A tree that grows too deep is cut in halves, so that a ray's list of places to return to never overflows.
    if (depth + Math.ceil(Math.log2(count)) < 30) {
      let lx = 1e30, ly = 1e30, lz = 1e30, hx = -1e30, hy = -1e30, hz = -1e30;
      for (let i = from; i < to; i++) { const at = order[i] * 6, x = box[at] + box[at + 3], y = box[at + 1] + box[at + 4], z = box[at + 2] + box[at + 5]; if (x < lx) lx = x; if (x > hx) hx = x; if (y < ly) ly = y; if (y > hy) hy = y; if (z < lz) lz = z; if (z > hz) hz = z; }
      const low = [lx, ly, lz], span = [hx - lx, hy - ly, hz - lz];
      let best = Infinity, axis = -1, place = 0;
      for (let k = 0; k < 3; k++) {
        if (!(span[k] > 0)) continue;
        const scale = BINS / span[k] * 0.999999;
        counts.fill(0);
        for (let b = 0; b < BINS; b++) for (let c = 0; c < 6; c++) bins[b * 6 + c] = NOTHING[c];
        for (let i = from; i < to; i++) {
          const at = order[i] * 6, b = min(BINS - 1, ((box[at + k] + box[at + 3 + k] - low[k]) * scale) | 0), o = b * 6;
          counts[b]++;
          if (box[at] < bins[o]) bins[o] = box[at]; if (box[at + 1] < bins[o + 1]) bins[o + 1] = box[at + 1]; if (box[at + 2] < bins[o + 2]) bins[o + 2] = box[at + 2];
          if (box[at + 3] > bins[o + 3]) bins[o + 3] = box[at + 3]; if (box[at + 4] > bins[o + 4]) bins[o + 4] = box[at + 4]; if (box[at + 5] > bins[o + 5]) bins[o + 5] = box[at + 5];
        }
        let sum = 0, all = [...NOTHING];
        for (let b = BINS - 1; b > 0; b--) { merge(all, bins, b * 6); sum += counts[b]; right[b] = area(all, 0) * sum; }
        sum = 0; all = [...NOTHING];
        for (let b = 0; b < BINS - 1; b++) { merge(all, bins, b * 6); sum += counts[b]; const cost = area(all, 0) * sum + right[b + 1]; if (sum > 0 && sum < count && cost < best) { best = cost; axis = k; place = b; } }
      }
      if (axis >= 0) {
        const scale = BINS / span[axis] * 0.999999;
        let i = from, j = to - 1;
        while (i <= j) { const at = order[i] * 6; if (min(BINS - 1, ((box[at + axis] + box[at + 3 + axis] - low[axis]) * scale) | 0) <= place) i++; else { const t = order[i]; order[i] = order[j]; order[j] = t; j--; } }
        if (i > from && i < to) mid = i;
      }
    }
    for (const [side, a, b] of [[0, from, mid], [1, mid, to]]) {
      if (b - a <= leaf) write(node, side, around(a, b), ((b - a) << 28 | a) >>> 0);
      else { write(node, side, around(a, b), used); todo.push([used, a, b, depth + 1]); used++; }
    }
  }
  return { nodes: nodes.subarray(0, used * 16), refs: refs.subarray(0, used * 16), order };
}

/** One shape as the shader reads it: its tree with the triangles behind it, and eight numbers for each point. */
class Shape {
  constructor(m, fixed = true) {
    const p = m.positions, t = m.triangles, n = p.length / 3, count = floor(t.length / 3), box = new Float32Array(count * 6);
    this.fixed = fixed; this.triangles = count; this.painted = m.colors.length === n * 3; this.home = null;
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { const a = p[t[i * 3] * 3 + k], b = p[t[i * 3 + 1] * 3 + k], c = p[t[i * 3 + 2] * 3 + k]; box[i * 6 + k] = min(a, b, c); box[i * 6 + 3 + k] = max(a, b, c); }
    const { refs, order } = growTree(box, count, 3), words = refs.length, tree = new Uint32Array(words + count * 12), f = new Float32Array(tree.buffer);
    tree.set(refs);
    // Branches are counted in fours of words; the triangles stand behind the last node.
    for (let i = 3; i < words; i += 8) { const many = tree[i] >>> 28, at = tree[i] & 0x0fffffff; tree[i] = many ? (many << 28 | (words / 4 + at * 3)) >>> 0 : at * 4; }
    for (let i = 0; i < count; i++) {
      const at = words + i * 12, a = t[order[i] * 3], b = t[order[i] * 3 + 1], c = t[order[i] * 3 + 2];
      for (let k = 0; k < 3; k++) { f[at + k] = p[a * 3 + k]; f[at + 4 + k] = p[b * 3 + k] - p[a * 3 + k]; f[at + 8 + k] = p[c * 3 + k] - p[a * 3 + k]; }
      tree[at + 3] = a; tree[at + 7] = b; tree[at + 11] = c;
    }
    this.tree = tree; this.floats = f;
    const q = this.points = new Float32Array(n * 8), normals = m.normals.length === n * 3, uvs = m.uvs.length === n * 2;
    for (let i = 0; i < n; i++) {
      const at = i * 8;
      if (normals) { q[at] = m.normals[i * 3]; q[at + 1] = m.normals[i * 3 + 1]; q[at + 2] = m.normals[i * 3 + 2]; } else q[at + 1] = 1;
      if (uvs) { q[at + 3] = m.uvs[i * 2]; q[at + 4] = m.uvs[i * 2 + 1]; }
      for (let k = 0; k < 3; k++) q[at + 5 + k] = this.painted ? m.colors[i * 3 + k] : 1;
    }
    const b = m.bounds; this.mid = mul(add(b.low, b.high), 0.5); this.half = mul(sub(b.high, b.low), 0.5);
  }
}

// Materials ---------------------------------------------------------------------------------------------------------------

const PRESETS = {"gold":{"color":"#ffdb93","metal":1,"rough":0.18},"brushed-gold":{"color":"#ffdb93","metal":1,"rough":0.32,"brush":0.8},
  "rose-gold":{"color":"#f6c7b6","metal":1,"rough":0.2},"silver":{"color":"#f9f7f1","metal":1,"rough":0.12},
  "copper":{"color":"#f9c8b0","metal":1,"rough":0.22},"brass":{"color":"#f0dc9e","metal":1,"rough":0.28},"bronze":{"color":"#c99a6b","metal":1,"rough":0.35},
  "aluminium":{"color":"#f0f1f2","metal":1,"rough":0.3},"steel":{"color":"#c6c7c9","metal":1,"rough":0.22},"brushed-steel":{"color":"#cfd0d2","metal":1,"rough":0.34,"brush":0.85},
  "chrome":{"color":"#e8eaec","metal":1,"rough":0.03},"mirror":{"color":"#f4f4f4","metal":1,"rough":0},"iron":{"color":"#8e8a86","metal":1,"rough":0.48,"bump":{"kind":"noise","height":0.002,"size":0.03}},
  "titanium":{"color":"#bdb6ae","metal":1,"rough":0.35},"black-metal":{"color":"#3a3a3e","metal":1,"rough":0.3},"hammered-gold":{"color":"#ffdb93","metal":1,"rough":0.16,"bump":{"kind":"hammered","height":0.012,"size":0.09}},
  "plastic":{"color":"#d9d9d9","rough":0.4},"glossy-plastic":{"color":"#d9d9d9","rough":0.12},"rubber":{"color":"#202022","rough":0.75},"matte":{"color":"#cccccc","rough":1},
  "clay":{"color":"#c9a48c","rough":0.9},"chalk":{"color":"#ecebe6","rough":1,"bump":{"kind":"noise","height":0.002,"size":0.02}},
  "porcelain":{"color":"#f3f1ec","rough":0.35,"coat":1,"coatRough":0.03},"ceramic":{"color":"#2f6f8f","rough":0.45,"coat":1,"coatRough":0.05},
  "car-paint":{"color":"#b0101c","metal":0.6,"rough":0.35,"coat":1,"coatRough":0.02},"piano-black":{"color":"#0a0a0c","rough":0.3,"coat":1,"coatRough":0.015},
  "carbon":{"color":"#17181a","rough":0.35,"coat":0.8,"pattern":{"kind":"checker","color":"#2c2e31","size":0.02}},
  "glass":{"color":"#ffffff","glass":1,"rough":0,"ior":1.5},"frosted-glass":{"color":"#ffffff","glass":1,"rough":0.35,"ior":1.5},
  "tinted-glass":{"color":"#7fc8b8","glass":1,"rough":0,"depth":0.3},"water":{"color":"#d8f0f4","glass":1,"rough":0,"ior":1.333,"depth":1},
  "ice":{"color":"#dcf2fa","glass":1,"rough":0.14,"ior":1.31,"depth":0.5,"bump":{"kind":"noise","height":0.01,"size":0.15}},
  "diamond":{"color":"#ffffff","glass":1,"rough":0,"ior":2.42},"emerald":{"color":"#2fbf7a","glass":1,"rough":0.02,"ior":1.57,"depth":0.15},
  "ruby":{"color":"#d01f3c","glass":1,"rough":0.02,"ior":1.76,"depth":0.15},"sapphire":{"color":"#2650d8","glass":1,"rough":0.02,"ior":1.77,"depth":0.15},"amber":{"color":"#e8941c","glass":1,"rough":0.05,"ior":1.54,"depth":0.2},
  "soap-bubble":{"color":"#ffffff","glass":1,"rough":0,"ior":1.02,"film":420},"oil-slick":{"color":"#141418","rough":0.1,"film":520,"metal":0.7},
  "pearl":{"color":"#f1ece6","rough":0.25,"film":320,"coat":1,"coatRough":0.08},
  "wax":{"color":"#f0e2c4","rough":0.4,"sub":0.9,"subDepth":0.06},"skin":{"color":"#d99a7e","rough":0.48,"sub":0.6,"subDepth":0.02,"bump":{"kind":"noise","height":0.001,"size":0.012}},
  "jade":{"color":"#5fae7a","rough":0.12,"sub":0.85,"subDepth":0.05,"pattern":{"kind":"noise","color":"#2e7a52","size":0.2}},
  "milk":{"color":"#f6f4ee","rough":0.2,"sub":1,"subDepth":0.04},
  "marble":{"color":"#ece9e4","rough":0.12,"coat":0.5,"coatRough":0.03,"pattern":{"kind":"marble","color":"#6d6f74","size":0.45}},
  "black-marble":{"color":"#101114","rough":0.1,"coat":0.6,"coatRough":0.02,"pattern":{"kind":"marble","color":"#c9bfae","size":0.45}},
  "wood":{"color":"#b98553","rough":0.45,"coat":0.3,"coatRough":0.15,"pattern":{"kind":"wood","color":"#7a4a26","size":0.35}},
  "walnut":{"color":"#6b4630","rough":0.4,"coat":0.4,"coatRough":0.12,"pattern":{"kind":"wood","color":"#2f1c12","size":0.3}},
  "oak":{"color":"#c9a474","rough":0.5,"coat":0.2,"pattern":{"kind":"wood","color":"#96703f","size":0.3}},
  "concrete":{"color":"#9b9893","rough":0.85,"pattern":{"kind":"noise","color":"#7c7a76","size":0.2},"bump":{"kind":"noise","height":0.006,"size":0.04}},
  "velvet":{"color":"#4a0d1e","rough":0.9,"sheen":{"amount":0.8,"color":"#e0607e"}},"fabric":{"color":"#8c8f98","rough":0.9,"sheen":{"amount":0.4,"color":"#ffffff"},"bump":{"kind":"checker","height":0.0012,"size":0.006}},
  "leather":{"color":"#5a3220","rough":0.45,"coat":0.2,"bump":{"kind":"hammered","height":0.003,"size":0.018}},"paper":{"color":"#f2efe8","rough":0.95,"bump":{"kind":"noise","height":0.001,"size":0.008}},
  "scratched-metal":{"color":"#bfc1c4","metal":1,"rough":0.2,"pattern":{"kind":"scratches","color":"#e8e8ea","size":0.3},"bump":{"kind":"scratches","height":0.001,"size":0.3}},
  "neon":{"color":"#000000","rough":0.5,"glow":{"color":"#ff3d81","strength":5}},"lamp":{"color":"#000000","glow":{"color":"#ffe2b8","strength":8}},
  "checker":{"color":"#e8e8e8","rough":0.6,"pattern":{"kind":"checker","color":"#222222","size":0.25}},"stripes":{"color":"#f0f0f0","rough":0.5,"pattern":{"kind":"stripes","color":"#d8342c","size":0.12}},
  "dots":{"color":"#f0f0f0","rough":0.5,"pattern":{"kind":"dots","color":"#1b4dd8","size":0.15}},
  "shadow":{"shadowOnly":true}};
const PATTERNS = { checker: 1, stripes: 2, noise: 3, wood: 4, marble: 5, scratches: 6, dots: 7 };
const BUMPS = { noise: 1, brushed: 2, scratches: 3, checker: 4, hammered: 5, ripples: 6 };

/** A material as the script names or describes it, over the one below it. */
function described(j, depth = 0) {
  if (!given(j)) return {};
  if (typeof j === 'string') {
    if (j.startsWith('#')) return { color: j, rough: 0.6 };
    if (!Object.hasOwn(PRESETS, j)) throw new EditError(`there is no material called ${cut(j, 40)}`);
    return { ...PRESETS[j] };
  }
  if (Array.isArray(j)) return { color: j, rough: 0.6 };
  if (!isObject(j)) return {};
  const base = j.like !== undefined && depth < 3 ? described(j.like, depth + 1) : {};
  for (const [k, v] of Object.entries(j)) if (k !== 'like') base[k] = v;
  return base;
}

// Pictures and skies --------------------------------------------------------------------------------------------------------

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const x = i / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
/** A picture file as linear numbers, brought to at most `most` wide. Rows run from the top. */
async function pixels(name, file, wide) {
  const bad = new EditError(`${cut(name, 80)} is not a picture`);
  if (file.ext === 'hdr') { const p = file.data.length < 200_000_000 ? radiance(file.data) : null; if (!p) throw bad; return smaller(p, wide); }
  let i;
  try { i = await createImageBitmap(new Blob([file.data])); } catch { throw bad; }
  const k = min(1, wide / max(i.width, i.height)), w = max(1, floor(i.width * k + 1e-6)), h = max(1, floor(i.height * k + 1e-6));
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high'; c.drawImage(i, 0, 0, w, h); i.close();
  const from = c.getImageData(0, 0, w, h).data, data = new Float32Array(from.length);
  for (let q = 0; q < from.length; q += 4) { const a = from[q + 3] / 255; data[q] = LINEAR[from[q]] * a; data[q + 1] = LINEAR[from[q + 1]] * a; data[q + 2] = LINEAR[from[q + 2]] * a; data[q + 3] = a; }
  return { w, h, data };
}
/** The Radiance .hdr format: a line or two of words, then each row packed with a shared power of two. Null when it is broken. */
export function radiance(b) {
  let at = 0;
  const line = () => { const end = b.indexOf(10, at); if (end < 0 || end - at >= 1000) return null; const s = new TextDecoder().decode(b.subarray(at, end)); at = end + 1; return s; };
  if (!line()?.startsWith('#?')) return null;
  for (let i = 0; i < 100; i++) { const l = line(); if (l === null) return null; if (!l) break; }
  const m = /^-Y +(\d+) +\+X +(\d+) *$/.exec(line() ?? ''), h = Number(m?.[1]), w = Number(m?.[2]);
  if (!(w >= 1 && w <= 16384 && h >= 1 && h <= 8192)) return null;
  const data = new Float32Array(w * h * 4), row = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (at + 4 <= b.length && b[at] === 2 && b[at + 1] === 2 && b[at + 2] < 128 && w >= 8) {
      at += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < w;) {
        if (at >= b.length) return null;
        let n = b[at++];
        if (n > 128) { n -= 128; if (at >= b.length || x + n > w) return null; for (; n > 0; n--) row[x++ * 4 + c] = b[at]; at++; }
        else { if (n === 0 || at + n > b.length || x + n > w) return null; for (; n > 0; n--) row[x++ * 4 + c] = b[at++]; }
      }
    } else { if (at + w * 4 > b.length) return null; row.set(b.subarray(at, at + w * 4)); at += w * 4; }
    for (let x = 0; x < w; x++) {
      const e = row[x * 4 + 3], k = e === 0 ? 0 : 2 ** (e - 136), o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[o + c] = min(1e5, row[x * 4 + c] * k);
      data[o + 3] = 1;
    }
  }
  return { w, h, data };
}
function smaller(p, wide) {
  const k = floor((p.w + wide - 1) / wide);
  if (k <= 1) return p;
  const w = max(1, floor(p.w / k)), h = max(1, floor(p.h / k)), data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] += p.data[(min(p.h - 1, y * k + j) * p.w + min(p.w - 1, x * k + i)) * 4 + c] / (k * k);
  return { w, h, data };
}
const direction = (turn, height) => { const a = turn * PI / 180, e = height * PI / 180; return [sin(a) * cos(e), sin(e), cos(a) * cos(e)]; };

// The scene as laid out -------------------------------------------------------------------------------------------------------

/** What `Scene` holds while the script's object is read. */
class Scene {
  materials = []; keys = new Map(); instances = []; pictures = []; pictureIndex = new Map(); clouds = []; lights = []; weights = []; glassy = false; triangles = 0;
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
/** Three rows of four times three rows of four. */
function chain(a, b) {
  const o = new Array(12);
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) o[r + c] = a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + (c === 3 ? a[r + 3] : 0);
  return o;
}
function placeOf(a) {
  const scale = held(vector(a, 'scale', [1, 1, 1])).map((v) => abs(v) < 1e-5 ? 1e-5 : v);
  return Solid.transform(held(vector(a, 'at', [0, 0, 0])), Solid.turning(a), scale);
}
function reference(j, key) {
  let v = j?.[key];
  for (let i = 0; i < 3 && v?.[key] !== undefined; i++) v = v[key];
  return whole(v);
}

const SKIES = 8, FLAG = { clear: 1, floor: 2, glass: 4 };
class Lost extends Error {}

let made = null;
/** The graphics chip and the programs every scene uses, once for the whole app; null when there is none that can. */
function chip() { return made ??= start().catch((e) => { made = null; throw e; }); }
async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const l = adapter.limits, wide = adapter.features.has('float32-filterable');
  const device = await adapter.requestDevice({ requiredFeatures: wide ? ['float32-filterable'] : [], requiredLimits: { maxStorageBufferBindingSize: l.maxStorageBufferBindingSize, maxBufferSize: l.maxBufferSize, maxSampledTexturesPerShaderStage: l.maxSampledTexturesPerShaderStage } });
  const c = { device, wide, lost: null, programs: new Map(), limit: min(l.maxStorageBufferBindingSize, l.maxBufferSize) };
  device.lost.then((why) => { c.lost = why.message || 'it was lost'; made = null; });
  const pipe = (code, entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint } });
  const energy = device.createBuffer({ size: 4096 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }), measure = await pipe(ENERGY_SHADER, 'measureEnergy');
  const e = device.createCommandEncoder(), q = e.beginComputePass();
  q.setPipeline(measure); q.setBindGroup(0, device.createBindGroup({ layout: measure.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: energy } }] })); q.dispatchWorkgroups(4, 4); q.end();
  device.queue.submit([e.finish()]);
  c.energy = energy;
  [c.resolve, c.smooth, c.smoke, c.finish] = await Promise.all(['resolve', 'smoothOut', 'smoothSmoke', 'finishPicture'].map((n) => pipe(CLEAN_SHADER, n)));
  c.around = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' });
  c.tiled = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  return c;
}

/** Numbers as a texture: exact where the chip can blend those, halves elsewhere. */
function texture(c, w, h, d, channels, data) {
  const flat = d === 0, format = `${channels === 4 ? 'rgba' : 'rg'}${c.wide ? 32 : 16}float`, size = flat ? [w, h] : [w, h, d];
  const t = c.device.createTexture({ size, dimension: flat ? '2d' : '3d', format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  const values = c.wide ? data : halves(data);
  c.device.queue.writeTexture({ texture: t }, values, { bytesPerRow: w * channels * values.BYTES_PER_ELEMENT, rowsPerImage: h }, size);
  return t;
}
function halves(data) {
  const out = new Uint16Array(data.length), f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < data.length; i++) { f[0] = min(65504, data[i]); const b = u[0], e = (b >>> 23 & 255) - 112; out[i] = f[0] <= 0 ? 0 : e <= 0 ? Math.round(f[0] * 16777216) : (e << 10) + ((b & 0x7fffff) + 0x1000 >> 13); }
  return out;
}

export class Tracer {
  #chip = null; #things = null; #shapes = new Map(); #pictures = new Map(); #skies = new Map(); #coming = new Map(); #ball = null;
  #pools = {}; #room = null; #rate = 1500; #told = false; #turn = Promise.resolve();

  /** Whether this PC has a graphics chip that can draw 3D in full. Without one the simpler drawing is used. */
  static async works() { try { return !!(await chip()); } catch { return false; } }
  /** What to tell the person when 3D is drawn the simpler way; empty when it is drawn in full. */
  static note = '';
  /** For tests: always draw the simpler way. */
  static simpler = false;

  /**
   * `json` is what the script gave `scene3d`. `pass` counts the moments of the shutter, so each takes other samples; the painter averages them.
   * Gives { width, height, data }: red, green, blue, alpha from the top row down, sRGB, not multiplied by alpha.
   */
  draw(json, things, size, pass = 0, passes = 1) {
    const now = this.#turn.then(() => this.#draw(json, things, size, pass, passes));
    this.#turn = now.catch(() => {});
    return now;
  }
  async #draw(json, things, size, pass, passes) {
    const width = max(2, min(8192, Math.round(size.width))), height = max(2, min(8192, Math.round(size.height)));
    if (width * height > 9_000_000) throw new EditError('a 3D picture can be up to 4K large');
    for (let tries = 0; ; tries++) {
      let c = null;
      if (!Tracer.simpler) { try { c = await chip(); } catch (e) { console.warn('3D: the graphics chip could not be used', e); } }
      Tracer.note = c ? '' : 'This PC has no graphics chip that Montart can trace light with, so 3D is drawn in a simpler way: hard shadows, simpler glass and fewer details.';
      if (Tracer.note && !this.#told) { this.#told = true; console.warn(Tracer.note); }
      if (c !== this.#chip) { this.#chip = c; this.#pools = {}; this.#room = null; for (const s of [...this.#shapes.values(), this.#ball]) if (s) s.home = null; for (const p of [...this.#pictures.values(), ...this.#skies.values()]) p.map = null; }
      // Shapes belong to one film.
      if (this.#things !== things) { this.#shapes.clear(); this.#pictures.clear(); this.#skies.clear(); this.#things = things; }
      // Pictures take a moment to open: the scene is laid out again once they are there.
      let laid;
      for (;;) {
        this.#coming.clear();
        laid = this.#lay(json, things, width, height, pass, passes);
        if (!this.#coming.size) break;
        for (const [key, p] of this.#coming) this.#pictures.set(key, await p);
      }
      if (!c) return simple(laid, width, height);
      try { return await this.#render(c, laid, width, height, flag(json, 'smooth', true), tries); } catch (e) {
        // Other programs may keep the chip busy: it is asked again, in smaller pieces, before giving up.
        if (!(e instanceof Lost)) throw e;
        this.#chip = null; made = null;
        if (tries === 2) throw new EditError(`the graphics chip stopped: ${e.message}`);
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  /** Gives back what the chip holds for this film; the next picture lays it out again. */
  close() {
    for (const b of [...Object.values(this.#room ?? {}), ...Object.values(this.#pools)]) b?.destroy?.();
    for (const m of [...this.#pictures.values(), ...this.#skies.values()]) m.map?.destroy();
    this.#room = null; this.#pools = {}; this.#things = null; this.#shapes.clear(); this.#pictures.clear(); this.#skies.clear();
    if (this.#ball) this.#ball.home = null;
  }

  // Reading the scene -----------------------------------------------------------------------------------------------------

  #lay(json, things, width, height, pass, passes) {
    const scene = new Scene();
    // The camera.
    const cam = json?.camera ?? {}, eye = held(vector(cam, 'at', [0, 1.2, 4]));
    let target = held(vector(cam, 'look', [0, 0.4, 0]));
    if (len(sub(eye, target)) < 1e-4) target = sub(eye, [0, 0, 1]);
    const forward = unit(sub(target, eye)), away = len(sub(eye, target));
    let right = cross(forward, [0, 1, 0]);
    right = len(right) < 1e-4 ? [1, 0, 0] : unit(right);
    let up = cross(right, forward);
    const roll = number(cam, 'roll', 0, -3600, 3600) * PI / 180;
    [right, up] = [sub(mul(right, cos(roll)), mul(up, sin(roll))), add(mul(up, cos(roll)), mul(right, sin(roll)))];
    const flat = isNum(cam.flat) ? clamp(Number.isFinite(cam.flat) ? cam.flat : 1, 1e-3, 1e5) : null;
    const half = flat !== null ? flat / 2 : tan(number(cam, 'fov', 35, 1, 170) * PI / 360);
    let focus = number(cam, 'focus', away, 0.001, 100000);
    if (Array.isArray(cam.focus)) focus = max(0.001, dot(sub(vector(cam, 'focus', target), eye), forward));
    const p = { eye: [...eye, half], right: [...right, flat === null ? number(cam, 'aperture', 0, 0, 100) : 0], up: [...up, focus], forward: [...forward, flat === null ? 0 : 1],
      floor: [0, 0, 0, 0], fog: [0, 0, 0, 0], fogColor: [0, 0, 0, 0], backTop: [0, 0, 0, 0], backBottom: [0, 0, 0, 0] };

    // Sky and lights.
    const skyJSON = json?.sky === undefined ? { studio: true } : json.sky === null ? '#000000' : json.sky, sky = this.#sky(skyJSON, things);
    for (const l of list(json?.lights)) light(l, target, scene);
    const s = isObject(skyJSON) ? skyJSON.sun : undefined;
    if (s !== undefined) {
      const low = clamp(number(s, 'height', 35, -10, 90) / 30, 0, 1), c = mix([1, 0.55, 0.25], [1, 0.93, 0.82], low);
      light({ kind: 'sun', turn: number(s, 'turn', -40, -36000, 36000), height: number(s, 'height', 35, -10, 90), strength: number(s, 'strength', 2, 0, 1000), size: number(s, 'size', 1.2, 0.05, 90), color: s?.color ?? c.map((v) => v ** (1 / 2.2)) }, target, scene);
    }
    // What the camera sees behind the things.
    let seen = isObject(skyJSON) ? skyJSON.seen : undefined;
    if (seen === undefined && flag(skyJSON, 'studio')) seen = { top: '#303036', bottom: '#101013' };
    if (given(seen)) {
      const top = Solid.linear(seen) ?? Solid.linear(seen.top) ?? [0, 0, 0];
      p.backTop = [...top, 1]; p.backBottom = [...(Solid.linear(seen) ?? Solid.linear(seen.bottom) ?? top), 0];
    }

    // Things.
    for (const o of list(json?.objects).slice(0, 100_000)) this.#object(o, IDENTITY, undefined, things, scene, 0);
    let flags = flag(json, 'clear') ? FLAG.clear : 0;
    const f = json?.floor;
    if (given(f) && f !== false) {
      let look = f;
      const options = isObject(f) ? f : {};
      if (isObject(f)) { look = { ...f }; delete look.y; delete look.reach; if (!Object.keys(look).length) look = undefined; }
      const m = this.#material(look, undefined, things, scene);
      flags |= FLAG.floor;
      p.floor = [number(options, 'y', 0, -1e5, 1e5), number(options, 'reach', max(12, away * 8), 0.1, 1e6), m, 0];
    }
    if (scene.glassy) flags |= FLAG.glass;
    const fog = json?.fog;
    if (given(fog)) {
      p.fog = [isNum(fog) ? clamp(fog, 0, 100) : number(fog, 'density', 0.05, 0, 100), number(fog, 'reach', 60, 0.1, 10000), 0, 0];
      p.fogColor = [...(Solid.linear(fog?.color) ?? [0.8, 0.82, 0.85]), 0];
    }
    if (!scene.materials.length) this.#material(undefined, undefined, things, scene);
    if (scene.triangles > 300_000_000) throw new EditError('that 3D scene is too heavy');

    // How often each light is asked.
    let shares = [sky.weight, ...scene.weights], total = shares.reduce((a, b) => a + b, 0);
    if (total > 0) { const least = 0.15 * total / shares.length; shares = shares.map((v, i) => i === 0 && sky.weight <= 0 ? 0 : max(v, least)); total = shares.reduce((a, b) => a + b, 0); }
    let running = total > 0 ? shares[0] / total : 0;
    p.env = [running, sky.w, sky.h, 1];
    scene.lights.forEach((l, i) => { const share = shares[i + 1] / total; running += share; l.pick[0] = share; l.pick[1] = running; });

    // Sampling.
    const samples = Math.trunc(number(json, 'samples', 64, 1, 4096)), each = max(1, floor((samples + max(1, passes) - 1) / max(1, passes)));
    p.size = [width, height, pass * each, 0];
    p.counts = [Math.trunc(number(json, 'seed', 1, -1e9, 1e9)) >>> 0, scene.lights.length, Math.trunc(number(json, 'bounces', 6, 0, 32)), flags];
    p.more = [scene.clouds.length, 0, 0, 0];
    const look = words(json, 'look', 'film');
    if (look !== 'film' && look !== 'plain') throw new EditError("look is 'film' or 'plain'");
    const finish = { flags: (flags & 1) | (look === 'film' ? 2 : 0), exposure: 2 ** number(json, 'exposure', 0, -20, 20), angle: 2 * half / height / (flat === null ? 1 : max(1e-3, away)) };
    return { scene, p, sky, finish, samples: each };
  }

  #shape(id, things) {
    if (!(id >= 0 && id < things.meshes.length)) throw new EditError('that is not a shape made with mesh.*');
    let s = this.#shapes.get(id);
    if (!s) { const m = things.meshes[id]; if (!m.triangles.length) return null; s = new Shape(m); this.#shapes.set(id, s); }
    return s;
  }
  #put(shape, world, material, tint, scene) {
    if (scene.instances.length >= 250_000) throw new EditError('too many things in one 3D scene');
    if (!world.every(Number.isFinite)) return;
    const [a, b, c, , d, e, f, , g, h, i] = world, k = 1 / (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g));
    const r = [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k, 0, (f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k, 0, (d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k, 0];
    for (let q = 0; q < 12; q += 4) r[q + 3] = -(r[q] * world[3] + r[q + 1] * world[7] + r[q + 2] * world[11]);
    if (!r.every(Number.isFinite)) return;
    scene.instances.push({ shape, world, inverse: r, scale: [hypot(a, d, g), hypot(b, e, h), hypot(c, f, i)], tint, material });
    scene.triangles += shape.triangles;
  }

  #material(j, color, things, scene) {
    const d = described(j);
    if (given(color)) d.color = color;
    // A lamp or neon given a colour shines in it.
    const own = given(color) ? color : isObject(j) ? j.color : undefined;
    if (own !== undefined && !(isObject(j) && j.glow !== undefined) && d.glow?.color !== undefined) { d.glow = { color: own, strength: number(d.glow, 'strength', 1) }; d.color = '#000000'; }
    const key = JSON.stringify(d), had = scene.keys.get(key);
    if (had !== undefined) return had;
    if (scene.materials.length >= 1000) throw new EditError('too many materials in one 3D scene');
    const f = (k, v, lo = 0, hi = 1) => number(d, k, v, lo, hi), base = Solid.linear(d.color) ?? [0.6, 0.6, 0.6], glass = d.glass === true ? 1 : f('glass', 0);
    const m = {
      color: [...base, f('metal', 0)], shine: [f('rough', 0.5), f('coat', 0), f('coatRough', 0.05), glass],
      bend: [number(d, 'bend', number(d, 'ior', 1.5, 1, 4), 1, 4), f('depth', 0.2, 0.0001, 1000), f('film', 0, 0, 3000), flag(d, 'oneSided') || d.twoSided === false ? 1 : 0],
      glow: [0, 0, 0, 0], sheen: [0, 0, 0, f('sub', 0)], sub: [f('subDepth', 0.05, 0.0005, 100), f('brush', 0), 0, 0.25], color2: [0, 0, 0, 0], bump: [0, 0, 0.1, -1], extra: [1, 1, flag(d, 'shadowOnly') ? 1 : 0, 0],
    };
    const g = d.glow;
    if (given(g)) { const strength = isNum(g) ? clamp(g, 0, 10000) : number(g, 'strength', 1, 0, 10000); m.glow = [...mul(Solid.linear(g.color) ?? base, strength), 0]; }
    const s = d.sheen;
    if (given(s)) { m.glow[3] = isNum(s) ? clamp(s, 0, 1) : number(s, 'amount', 0.5, 0, 1); const c = Solid.linear(s.color) ?? [1, 1, 1]; m.sheen = [...c, m.sheen[3]]; }
    const p = d.pattern;
    if (given(p)) {
      const name = typeof p === 'string' ? p : words(p, 'kind', 'noise');
      if (!Object.hasOwn(PATTERNS, name)) throw new EditError(`there is no pattern called ${cut(name, 30)}`);
      m.sub[2] = PATTERNS[name]; m.sub[3] = number(p, 'size', number(d, 'size', 0.25, 0.0001, 1000), 0.0001, 1000);
      m.color2 = [...(Solid.linear(p.color) ?? Solid.linear(d.color2) ?? mul(base, 0.25)), number(p, 'strength', 1, 0, 1)];
    }
    const b = d.bump;
    if (given(b)) {
      const name = typeof b === 'string' ? b : words(b, 'kind', 'noise');
      if (!Object.hasOwn(BUMPS, name)) throw new EditError(`there is no bump called ${cut(name, 30)}`);
      const size = number(b, 'size', 0.1, 0.0001, 1000);
      m.bump = [BUMPS[name], number(b, 'height', size * 0.05, -10, 10), size, -1];
    }
    if (typeof d.image === 'string') {
      if (!scene.pictureIndex.has(d.image)) {
        if (scene.pictures.length >= 16) throw new EditError('one 3D scene takes up to 16 different pictures');
        scene.pictureIndex.set(d.image, scene.pictures.length);
        scene.pictures.push(this.#picture(d.image, things, 4096));
      }
      m.bump[3] = scene.pictureIndex.get(d.image);
      if (d.color === undefined) m.color = [1, 1, 1, m.color[3]];
      const r = numbers(d, 'repeat'), k = isNum(d.repeat) ? d.repeat : undefined;
      m.extra[0] = r[0] ?? k ?? 1; m.extra[1] = r[1] ?? r[0] ?? k ?? 1;
    }
    if (glass > 0) scene.glassy = true;
    scene.materials.push(m); scene.keys.set(key, scene.materials.length - 1);
    return scene.materials.length - 1;
  }

  /** A picture's numbers, or a black dot while it is opened. */
  #picture(name, things, wide) {
    const key = `${wide}|${name}`, had = this.#pictures.get(key);
    if (had) return had;
    if (!this.#coming.has(key)) { const file = things.file(name), p = pixels(name, file, wide); p.catch(() => {}); this.#coming.set(key, p); }
    return { w: 1, h: 1, data: new Float32Array([0, 0, 0, 1]) };
  }

  /** The sky all round as a picture, with the tables that find its bright parts. */
  #sky(j, things) {
    const key = JSON.stringify(j), had = this.#skies.get(key);
    if (had) return had;
    let w = 512, h = 256, data, waiting = false;
    const strength = number(j, 'strength', 1, 0, 1000);
    /** Every direction of the map, coloured by a rule. */
    const paint = (f) => {
      const out = new Float32Array(w * h * 4).fill(1);
      for (let y = 0; y < h; y++) {
        const e = (y + 0.5) / h * PI, s = sin(e), c = cos(e);
        for (let x = 0; x < w; x++) { const a = (x + 0.5) / w * 2 * PI - PI, v = f([s * sin(a), c, -s * cos(a)]), i = (y * w + x) * 4; out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2]; }
      }
      return out;
    };
    const o = isObject(j) ? j : {};
    if (typeof o.image === 'string') {
      const p = this.#picture(o.image, things, 1024), shift = ((Math.round(number(o, 'turn', 0, -36000, 36000) / 360 * p.w) % p.w) + p.w) % p.w;
      waiting = this.#coming.size > 0;
      w = p.w; h = p.h; data = p.data;
      if (shift !== 0 || strength !== 1) { data = p.data.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) data[(y * w + x) * 4 + c] = p.data[(y * w + (x + shift) % w) * 4 + c] * strength; }
    } else if (flag(o, 'studio')) {
      const turn = number(o, 'turn', 0, -36000, 36000);
      // The lamps of a studio as soft-edged shapes on a dim room: where each is, how wide and tall, how bright.
      const boxes = [
        [direction(turn - 48, 38), 30, 22, [5.2, 5.0, 4.8]], [direction(turn + 142, 18), 7, 42, [3.6, 3.9, 4.4]],
        [direction(turn + 68, 8), 22, 30, [0.75, 0.78, 0.85]], [direction(turn + 5, 84), 34, 34, [1.5, 1.5, 1.5]],
        [direction(turn - 122, 12), 5, 36, [2.2, 2.0, 1.8]],
      ].map(([n, a, b, c]) => { const r = unit(cross(abs(n[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0], n)); return { n, r, u: cross(n, r), a, b, c }; });
      data = paint((d) => {
        let c = mix([0.055, 0.052, 0.05], [0.17, 0.175, 0.19], ss(-0.35, 0.5, d[1]));
        for (const b of boxes) {
          const z = dot(d, b.n);
          if (z <= 0.1) continue;
          const x = Math.atan(dot(d, b.r) / z) * 180 / PI, y = Math.atan(dot(d, b.u) / z) * 180 / PI, k = (1 - ss(b.a * 0.7, b.a, abs(x))) * (1 - ss(b.b * 0.7, b.b, abs(y)));
          // A lamp is brightest in its middle.
          c = add(c, mul(b.c, k * (1 - 0.35 * min(1, x * x / (b.a * b.a) + y * y / (b.b * b.b)))));
        }
        return mul(c, strength);
      });
    } else if (o.sun !== undefined || o.top !== undefined || o.bottom !== undefined) {
      const low = o.sun !== undefined ? clamp(number(o.sun, 'height', 35, -10, 90) / 30, 0, 1) : 1;
      const top = Solid.linear(o.top) ?? mix([0.09, 0.11, 0.25], [0.14, 0.3, 0.68], low), bottom = Solid.linear(o.bottom) ?? mul([0.14, 0.12, 0.1], 0.3 + 0.7 * low);
      const horizon = o.sun !== undefined ? mix([0.75, 0.34, 0.16], [0.62, 0.7, 0.82], low) : mul(add(top, bottom), 0.5);
      data = paint((d) => mul(d[1] >= 0 ? mix(horizon, top, d[1] ** 0.55) : mix(horizon, bottom, ss(0, 0.25, -d[1])), strength));
    } else {
      const c = mul(Solid.linear(isObject(j) ? j.color : j) ?? [0, 0, 0], strength);
      w = 16; h = 8;
      data = paint(() => c);
    }
    // The chance of each part of the map follows its light.
    const marginal = new Float64Array(h + 1), table = new Float32Array(h + 1 + h * (w + 1));
    let total = 0, mean = 0, area = 0;
    for (let y = 0; y < h; y++) {
      const s = sin((y + 0.5) / h * PI), at = h + 1 + y * (w + 1), row = new Float64Array(w + 1);
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; mean += l * s; area += s; row[x + 1] = row[x] + l * s + 1e-7; }
      for (let x = 1; x < w; x++) table[at + x] = row[x] / row[w];
      table[at + w] = 1; total += row[w]; marginal[y + 1] = total;
    }
    for (let y = 1; y < h; y++) table[y] = marginal[y] / total;
    table[h] = 1;
    const sky = { w, h, data, table, weight: mean / max(1e-9, area), map: null };
    if (!waiting) { if (this.#skies.size > SKIES) this.#skies.clear(); this.#skies.set(key, sky); }
    return sky;
  }

  // Things ------------------------------------------------------------------------------------------------------------------

  #object(o, parent, inherited, things, scene, depth) {
    if (depth > 8) return;
    // `{ sim: thing.at(t) }` means the same as `thing.at(t)`.
    if (isObject(o?.sim)) { const s = o.sim; o = { ...o, sim: s.sim, t: o.t ?? s.t }; }
    const world = chain(parent, placeOf(o)), skin = o?.material !== undefined ? o.material : inherited, tint = o?.color, id = reference(o, 'mesh');
    const use = (m, color) => this.#material(m, color, things, scene);
    let s;
    if (o?.sim !== undefined) {
      const sim = things.sims[whole(o.sim)];
      if (!sim) throw new EditError('no such simulation');
      this.#simulated(sim, o, world, skin, things, scene);
    } else if (isObject(o?.scatter) && id !== undefined) {
      // Many copies of one shape strewn over another.
      s = this.#shape(id, things);
      if (o.scatter.on === undefined || !s) throw new EditError('scatter needs on: a shape to strew over');
      const m = use(skin, tint), colors = list(o.scatter.colors).map(Solid.linear).filter(Boolean);
      for (const spot of Solid.strewn(o.scatter, Solid.mesh(o.scatter.on, things))) {
        const c = colors.length ? colors[floor(Solid.hash(spot.index, 9, 9) * colors.length) % colors.length] : [1, 1, 1];
        this.#put(s, chain(world, Solid.transform(spot.at, spot.turn, [spot.scale, spot.scale, spot.scale])), m, c, scene);
      }
    } else if (id !== undefined && (s = this.#shape(id, things))) {
      if (Array.isArray(o.copies)) {
        if (o.copies.length > 100_000) throw new EditError('up to 100,000 copies of one object');
        const m = use(skin, tint);
        for (const c of o.copies) this.#put(s, chain(world, placeOf(c)), c?.color !== undefined || c?.material !== undefined ? use(c.material !== undefined ? c.material : skin, c.color !== undefined ? c.color : tint) : m, [1, 1, 1], scene);
      } else this.#put(s, world, use(skin, tint), [1, 1, 1], scene);
    }
    for (const child of list(o?.objects).slice(0, 100_000)) this.#object(child, world, skin, things, scene, depth + 1);
  }

  #simulated(sim, o, world, skin, things, scene) {
    const t = number(o, 't', 0, -1e6, 1e6), color = o.color;
    // Bodies: body i gets pose i.
    const shapes = Array.isArray(o.meshes) ? o.meshes : o.mesh !== undefined ? [o.mesh] : [];
    if (shapes.length) {
      const ids = shapes.map((v) => { for (let i = 0; i < 3 && v?.mesh !== undefined; i++) v = v.mesh; const id = whole(v); if (id === undefined) throw new EditError("a simulation's mesh is a shape made with mesh.*"); return id; });
      const skins = list(o.materials), colors = list(o.colors);
      sim.poses(t).slice(0, 100_000).forEach((p, i) => {
        const s = this.#shape(ids[i % ids.length], things);
        if (s) this.#put(s, chain(world, Solid.transform(p.at, p.turn, p.scale)), this.#material(skins.length ? skins[i % skins.length] : skin, colors.length ? colors[i % colors.length] : color, things, scene), [1, 1, 1], scene);
      });
    }
    // One picture of it: the shapes given for its bodies, or else its own surface, or else its points.
    const surface = shapes.length ? null : sim.mesh(t);
    if (surface?.triangles.length) {
      const n = surface.positions.length / 3;
      if (surface.triangles.length / 3 > 2_000_000 || !surface.triangles.every((i) => i < n)) throw new EditError('that simulated surface cannot be drawn');
      this.#put(new Shape(surface, false), world, this.#material(skin, color, things, scene), [1, 1, 1], scene);
    }
    const points = shapes.length || surface ? [] : sim.points(t);
    if (points.length) {
      // Sparks and the like bring colours of their own, unless told otherwise.
      const own = skin === undefined && !given(color) && o.colors === undefined ? sim.colors?.(t) ?? [] : [];
      const s = this.#ball ??= new Shape(Solid.icosphere(1, 2)), m = this.#material(own.length ? { color: '#000000', glow: { color: '#ffffff', strength: number(o, 'glow', 2, 0, 1000) } } : skin, own.length ? undefined : color, things, scene);
      const grow = number(o, 'size', 1, 0, 1000), tints = list(o.colors).map(Solid.linear).filter(Boolean);
      for (let i = 0; i < min(200_000, points.length / 4); i++) {
        const x = points[i * 4], y = points[i * 4 + 1], z = points[i * 4 + 2], r = points[i * 4 + 3] * grow;
        if (!(r > 0) || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        const c = i * 4 < own.length ? [own[i * 4] * own[i * 4 + 3], own[i * 4 + 1] * own[i * 4 + 3], own[i * 4 + 2] * own[i * 4 + 3]] : tints.length ? tints[i % tints.length] : [1, 1, 1];
        this.#put(s, chain(world, [r, 0, 0, x, 0, r, 0, y, 0, 0, r, z]), m, c, scene);
      }
    }
    const v = sim.volume(t);
    if (v) {
      if (scene.clouds.length >= 4) throw new EditError('one 3D scene takes up to 4 clouds');
      const [w, h, d] = v.size, n = w * h * d;
      if (!(w > 0 && h > 0 && d > 0 && w <= 512 && h <= 512 && d <= 512 && n <= 16_000_000 && v.density.length >= n && v.cell > 0 && Number.isFinite(v.cell))) throw new EditError('that cloud cannot be drawn');
      const data = new Float32Array(n * 2), hot = (v.heat?.length ?? 0) >= n;
      for (let i = 0; i < n; i++) { const a = v.density[i], b = hot ? v.heat[i] : 0; data[i * 2] = a > 0 && a < Infinity ? a : 0; data[i * 2 + 1] = b > 0 && b < Infinity ? min(b, 4) : 0; }
      // A cloud keeps upright: it is moved and sized, not turned.
      const grow = hypot(world[0], world[4], world[8]), at = (r) => world[r] * v.low[0] + world[r + 1] * v.low[1] + world[r + 2] * v.low[2] + world[r + 3];
      scene.clouds.push({ w, h, d, data, low: [at(0), at(4), at(8), number(o, 'density', 10, 0, 10000) / max(1e-4, grow)], span: [w * v.cell * grow, h * v.cell * grow, d * v.cell * grow, v.cell * grow],
        color: [...(Solid.linear(color) ?? [0.8, 0.8, 0.8]), number(o, 'fire', sim.burns === false ? 0 : 1, 0, 1000)] });
    }
  }

  // Drawing -----------------------------------------------------------------------------------------------------------------

  /** A buffer that only grows. What it held is gone when it does. */
  #pool(c, name, bytes) {
    const had = this.#pools[name];
    if (had && had.size >= bytes) return had;
    if (bytes > c.limit) throw new EditError('there is no room for the 3D scene');
    had?.destroy();
    return this.#pools[name] = c.device.createBuffer({ size: min(c.limit - c.limit % 16, Math.ceil(max(4096, bytes * 1.3) / 16) * 16), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }
  /** Lays the shapes and the tree over all things into the chip's memory. Shapes of the film stay there from picture to picture. */
  #place(c, scene) {
    const unique = [...new Set(scene.instances.map((i) => i.shape))], fixed = unique.filter((s) => s.fixed), loose = unique.filter((s) => !s.fixed);
    const { over, root } = overTree(scene), size = (all, k) => all.reduce((a, s) => a + s[k].length, 0), held = this.#pools.held ??= { tree: 0, points: 0, shapes: new Set() };
    const fresh = () => fixed.filter((s) => !held.shapes.has(s));
    const need = (k) => held[k] + size(fresh(), k) + size(loose, k) + (k === 'tree' ? over.length : 0);
    if (!(this.#pools.tree?.size >= need('tree') * 4) || !(this.#pools.points?.size >= max(8, need('points')) * 4)) { held.tree = held.points = 0; held.shapes.clear(); }
    const tree = this.#pool(c, 'tree', need('tree') * 4), points = this.#pool(c, 'points', max(8, need('points')) * 4);
    let a = held.tree, b = held.points;
    const lay = (s) => { s.home = [a / 4, b]; c.device.queue.writeBuffer(tree, a * 4, s.tree); c.device.queue.writeBuffer(points, b * 4, s.points); a += s.tree.length; b += s.points.length; };
    for (const s of fresh()) { lay(s); held.shapes.add(s); }
    held.tree = a; held.points = b;
    loose.forEach(lay);
    c.device.queue.writeBuffer(tree, a * 4, over);
    const n = max(1, scene.instances.length), f = new Float32Array(n * 24), u = new Uint32Array(f.buffer);
    root.forEach((k, i) => { const o = scene.instances[k], at = i * 24; f.set(o.inverse, at); f.set(o.scale, at + 12); f.set(o.tint, at + 16); f[at + 19] = 1; u[at + 20] = o.material; u[at + 21] = o.shape.painted ? 1 : 0; u[at + 22] = o.shape.home[0]; u[at + 23] = o.shape.home[1]; });
    const instances = this.#pool(c, 'instances', f.byteLength);
    c.device.queue.writeBuffer(instances, 0, f);
    return { tree, points, instances, top: a / 4 };
  }
  async #program(c, uses) {
    const key = JSON.stringify(uses);
    if (!c.programs.has(key)) c.programs.set(key, c.device.createComputePipelineAsync({ layout: 'auto', compute: { module: c.device.createShaderModule({ code: TRACE_SHADER(uses) }), entryPoint: 'traceRays' } }));
    try { return await c.programs.get(key); } catch (e) { c.programs.delete(key); if (c.lost) throw new Lost(c.lost); throw e; }
  }

  async #render(c, { scene, p, sky, finish, samples }, width, height, smooth, tries) {
    const { device } = c, { queue } = device, pixels = width * height, brief = [];
    const stop = () => { if (c.lost) throw new Lost(c.lost); };
    const buffer = (size, usage) => { const b = device.createBuffer({ size, usage }); brief.push(b); return b; };
    if (pixels * 112 > c.limit) throw new EditError('there is no room for the picture');
    device.pushErrorScope('out-of-memory'); device.pushErrorScope('validation');
    try {
      if (this.#room?.pixels !== pixels) {
        for (const b of Object.values(this.#room ?? {})) b.destroy?.();
        const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, b = (n, usage = S) => device.createBuffer({ size: pixels * n, usage });
        this.#room = { pixels, sums: b(112), a: b(16), b: b(16), guides: b(48), smoke: b(16), smoke2: b(16), out: b(16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST) };
      }
      const room = this.#room, put = (data) => { const b = buffer(Math.ceil(data.byteLength / 16) * 16, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST); queue.writeBuffer(b, 0, data); return b; };
      const { tree, points, instances, top } = this.#place(c, scene);
      const materials = put(new Float32Array(scene.materials.flatMap((m) => [...m.color, ...m.shine, ...m.bend, ...m.glow, ...m.sheen, ...m.sub, ...m.color2, ...m.bump, ...m.extra])));
      if (!sky.map) { sky.map = texture(c, sky.w, sky.h, 0, 4, sky.data); }
      const tables = buffer((4096 + sky.table.length) * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      queue.writeBuffer(tables, 4096 * 4, sky.table);
      for (const q of scene.pictures) q.map ??= texture(c, q.w, q.h, 0, 4, q.data);
      const clouds = scene.clouds.map((v) => { const t = texture(c, v.w, v.h, v.d, 2, v.data); brief.push(t); return t; });

      const uses = { cloud: scene.clouds.length > 0, fog: p.fog[0] > 0, sub: scene.materials.some((m) => m.sheen[3] > 0), glass: scene.glassy,
        pattern: scene.materials.some((m) => m.sub[2] > 0 || m.bump[0] > 0 || m.bump[3] >= 0), catcher: scene.materials.some((m) => m.extra[2] > 0), pictures: scene.pictures.length, clouds: scene.clouds.length };
      const program = await this.#program(c, uses);
      const f = new Float32Array(868), u = new Uint32Array(f.buffer);
      [p.eye, p.right, p.up, p.forward].forEach((v, i) => f.set(v, i * 4));
      u.set(p.size, 16); u.set(p.counts, 20);
      [p.floor, p.fog, p.fogColor, p.env, p.backTop, p.backBottom].forEach((v, i) => f.set(v, 24 + i * 4));
      u.set(p.more, 48); u[51] = top;
      scene.lights.forEach((l, i) => [l.at, l.u, l.v, l.way, l.glow, l.pick].forEach((v, k) => f.set(v, 52 + i * 24 + k * 4)));
      scene.clouds.forEach((v, i) => { f.set(v.low, 820 + i * 12); f.set(v.span, 824 + i * 12); f.set(v.color, 828 + i * 12); });
      const params = buffer(f.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
      const layout = program.getBindGroupLayout(0), at = (binding, b) => ({ binding, resource: { buffer: b } });
      const entries = [at(0, params), at(1, materials), at(2, instances), at(3, tree), at(4, points), at(5, tables), at(6, room.sums), { binding: 7, resource: c.around }, { binding: 9, resource: sky.map.createView() }];
      if (scene.pictures.length) entries.push({ binding: 8, resource: c.tiled });
      scene.pictures.forEach((q, i) => entries.push({ binding: 10 + i, resource: q.map.createView() }));
      clouds.forEach((t, i) => entries.push({ binding: 30 + i, resource: t.createView() }));
      const group = device.createBindGroup({ layout, entries });
      const first = device.createCommandEncoder();
      first.copyBufferToBuffer(c.energy, 0, tables, 0, 4096 * 4);
      first.clearBuffer(room.sums);
      queue.submit([first.finish()]);

      // The work goes in small pieces, so that the screen stays quick and Windows never thinks the chip has hung.
      const begin = p.size[2];
      let done = 0;
      while (done < samples) {
        let n = 1, from = 0;
        do {
          const atOnce = max(width * 8, this.#rate * 70 / 4 ** tries), rows = clamp(floor(atOnce / width / 8) * 8, 8, height), high = min(rows, height - from);
          if (from === 0) n = clamp(floor(atOnce / pixels), 1, samples - done);
          u[18] = begin + done; u[19] = n; u[49] = from; u[50] = from + high; f[39] = done === 0 ? 1 : 0;
          queue.writeBuffer(params, 0, f);
          const e = device.createCommandEncoder(), q = e.beginComputePass();
          q.setPipeline(program); q.setBindGroup(0, group); q.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(high / 8)); q.end();
          const t = performance.now();
          queue.submit([e.finish()]);
          await queue.onSubmittedWorkDone();
          stop();
          // How much a thousandth of a second draws, learnt as it goes.
          this.#rate = clamp(width * high * n / max(0.5, performance.now() - t), this.#rate / 4, this.#rate * 3);
          from += high;
        } while (from < height);
        done += n;
      }

      // Clean the noise, then make the picture.
      const e = device.createCommandEncoder(), q = e.beginComputePass();
      const run = (pipe, buffers, stride = 1) => {
        const d = new ArrayBuffer(32);
        new Uint32Array(d).set([width, height, samples, finish.flags]); new Float32Array(d).set([finish.exposure, finish.angle, stride, 0], 4);
        const b = buffer(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
        queue.writeBuffer(b, 0, d);
        q.setPipeline(pipe); q.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [at(0, b), ...Object.entries(buffers).map(([k, v]) => at(Number(k), v))] }));
        q.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
      };
      run(c.resolve, { 1: room.sums, 3: room.a, 4: room.guides, 5: room.smoke });
      let now = room.a, next = room.b, haze = room.smoke, haze2 = room.smoke2;
      if (smooth) for (const s of [1, 2, 4, 8]) { run(c.smooth, { 2: now, 3: next, 4: room.guides }, s); [now, next] = [next, now]; }
      if (smooth && scene.clouds.length) for (const s of [1, 2, 4]) { run(c.smoke, { 2: haze, 3: haze2 }, s); [haze, haze2] = [haze2, haze]; }
      run(c.finish, { 1: room.sums, 2: now, 3: next, 4: room.guides, 5: haze });
      q.end();
      e.copyBufferToBuffer(next, 0, room.out, 0, pixels * 16);
      queue.submit([e.finish()]);
      try { await room.out.mapAsync(GPUMapMode.READ); } catch (e) { stop(); this.#room = null; throw e; }
      const data = new Float32Array(room.out.getMappedRange().slice(0));
      room.out.unmap();
      return { width, height, data };
    } finally {
      const wrong = await device.popErrorScope().catch(() => null), full = await device.popErrorScope().catch(() => null);
      for (const b of brief) b.destroy();
      if (full) { this.#room = null; this.#pools = {}; for (const s of this.#skies.values()) s.map = null; for (const s of this.#pictures.values()) s.map = null; if (!c.lost) throw new EditError('there is no room for the picture'); }
      if (c.lost) throw new Lost(c.lost);
      if (wrong) throw new EditError(`the graphics chip stopped: ${wrong.message}`);
    }
  }
}

/** The tree over all things: its words, with things counted in the order `root` gives. */
function overTree(scene) {
  const n = scene.instances.length, box = new Float32Array(n * 6);
  scene.instances.forEach(({ world: m, shape }, i) => {
    for (let k = 0; k < 3; k++) {
      const r = k * 4, c = m[r] * shape.mid[0] + m[r + 1] * shape.mid[1] + m[r + 2] * shape.mid[2] + m[r + 3], e = abs(m[r]) * shape.half[0] + abs(m[r + 1]) * shape.half[1] + abs(m[r + 2]) * shape.half[2], pad = (abs(c) + e) * 1e-6 + 1e-9;
      box[i * 6 + k] = c - e - pad; box[i * 6 + 3 + k] = c + e + pad;
    }
  });
  const { refs, order } = growTree(box, n, 1), over = refs.slice();
  for (let i = 3; i < over.length; i += 8) if (!(over[i] >>> 28)) over[i] *= 4;
  return { over, root: Array.from(order) };
}

// Lights --------------------------------------------------------------------------------------------------------------------------

function light(j, look, scene) {
  if (scene.lights.length >= 32) throw new EditError('one 3D scene takes up to 32 lights');
  const kind = words(j, 'kind', 'panel'), strength = number(j, 'strength', 1, 0, 100000), color = Solid.linear(j?.color) ?? [1, 1, 1], target = held(vector(j, 'look', look));
  let at = held(vector(j, 'at', [-2, 3, 2]));
  if (len(sub(at, target)) < 1e-4) at = add(target, [0, 1, 0]);
  const way = unit(sub(target, at)), d2 = dot(sub(target, at), sub(target, at)), l = { at: [0, 0, 0, 0], u: [0, 0, 0, 0], v: [0, 0, 0, 0], way: [0, 0, 0, 0], glow: [0, 0, 0, 0], pick: [0, 0, 0, 0] };
  switch (kind) {
    case 'sun': {
      const toSun = j.turn !== undefined || j.height !== undefined ? direction(number(j, 'turn', -40, -36000, 36000), number(j, 'height', 45, -90, 90)) : mul(way, -1), c = cos(number(j, 'size', 1.5, 0.05, 90) * PI / 360);
      l.way = [...toSun, flag(j, 'seen', true) ? 1 : 0]; l.at[3] = 2; l.glow = [...mul(color, strength / (2 * max(1e-7, 1 - c))), c];
      break;
    }
    case 'ball': case 'spot': {
      const spot = kind === 'spot', r = number(j, spot ? 'radius' : 'size', spot ? 0.05 : 0.2, 0.001, 1000);
      l.at = [...at, spot ? 3 : 1]; l.u[3] = r; l.way = [...way, flag(j, 'seen') ? 1 : 0]; l.glow = [...mul(color, strength * d2 / (r * r)), 0];
      const outer = number(j, 'size', 40, 1, 170) * PI / 360, soft = number(j, 'soft', 0.3, 0, 1);
      l.pick[2] = cos(outer * (1 - soft * 0.9) * 0.999); l.pick[3] = cos(outer);
      break;
    }
    case 'panel': {
      const s = numbers(j, 'size'), w = clamp(s[0] ?? number(j, 'size', 1), 0.001, 1000), h = clamp(s[1] ?? w, 0.001, 1000);
      const right = unit(cross(way, abs(way[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0])), up = cross(right, way), roll = number(j, 'roll', 0, -360, 360) * PI / 180;
      l.at = [...at, 0]; l.way = [...way, flag(j, 'seen') ? 1 : 0];
      l.u = [...mul(add(mul(right, cos(roll)), mul(up, sin(roll))), w / 2), 0]; l.v = [...mul(sub(mul(up, cos(roll)), mul(right, sin(roll))), h / 2), 0];
      l.glow = [...mul(color, strength * (PI * d2 + w * h) / (w * h)), 0];
      break;
    }
    default: throw new EditError(`there is no light called ${cut(kind, 30)}: panel, ball, sun or spot`);
  }
  if (strength <= 0) return;
  // What a white surface at the place looked at would get, for the simpler drawing.
  l.plain = mul(color, strength); l.reach = d2;
  scene.lights.push(l);
  scene.weights.push(max(0.001, 0.2126 * l.plain[0] + 0.7152 * l.plain[1] + 0.0722 * l.plain[2]));
}

// The simpler drawing, without a graphics chip ----------------------------------------------------------------------------------------
// One ray for each point of a smaller picture, straight light with hard shadows, the sky as even light with dark corners, one mirror
// image. The same camera, colours, materials, lights and finishing curve as the full drawing.

const POINTS = 320_000;
/** The nearest thing a ray meets, by the same trees the shader walks. */
function caster(scene) {
  const { over, root } = overTree(scene), overF = new Float32Array(over.buffer), stack = new Uint32Array(80), near2 = [0, 0];
  const hit = { t: 0, thing: null, tri: 0, u: 0, v: 0 }, small = (x) => 1 / (abs(x) < 1e-20 ? 1e-20 : x);
  const enter = (f, at, ox, oy, oz, ix, iy, iz, t) => {
    const ax = (f[at] - ox) * ix, bx = (f[at + 4] - ox) * ix, ay = (f[at + 1] - oy) * iy, by = (f[at + 5] - oy) * iy, az = (f[at + 2] - oz) * iz, bz = (f[at + 6] - oz) * iz;
    const a = max(0, min(ax, bx), min(ay, by), min(az, bz)), b = min(t, max(ax, bx), max(ay, by), max(az, bz)) * 1.0000005;
    return a <= b ? a : 1e30;
  };
  const walk = (f, u, base, o, d, any, leaf) => {
    const ix = small(d[0]), iy = small(d[1]), iz = small(d[2]);
    let sp = base, e = 0;
    for (;;) {
      if (e >>> 28) { if (leaf(e, sp) && any) return true; } else {
        near2[0] = enter(f, e * 4, o[0], o[1], o[2], ix, iy, iz, hit.t); near2[1] = enter(f, e * 4 + 8, o[0], o[1], o[2], ix, iy, iz, hit.t);
        const a = near2[0], b = near2[1], ra = u[e * 4 + 3], rb = u[e * 4 + 11];
        if (a < 1e30 || b < 1e30) { if (a <= b) { e = ra; if (b < 1e30) stack[sp++] = rb; } else { e = rb; if (a < 1e30) stack[sp++] = ra; } continue; }
      }
      if (sp === base) return false;
      e = stack[--sp];
    }
  };
  return (o, d, tmax, any = false) => {
    hit.t = tmax; hit.thing = null;
    walk(overF, over, 0, o, d, any, (e, sp) => {
      const thing = scene.instances[root[e & 0x0fffffff]];
      if (!thing) return false;
      const m = thing.inverse, f = thing.shape.floats, go = (r, p, w) => m[r] * p[0] + m[r + 1] * p[1] + m[r + 2] * p[2] + m[r + 3] * w;
      const lo = [go(0, o, 1), go(4, o, 1), go(8, o, 1)], ld = [go(0, d, 0), go(4, d, 0), go(8, d, 0)];
      return walk(f, thing.shape.tree, sp, lo, ld, any, (leaf) => {
        let found = false;
        for (let k = 0, q = (leaf & 0x0fffffff) * 4; k < leaf >>> 28; k++, q += 12) {
          const ax = f[q + 4], ay = f[q + 5], az = f[q + 6], bx = f[q + 8], by = f[q + 9], bz = f[q + 10], px = ld[1] * bz - ld[2] * by, py = ld[2] * bx - ld[0] * bz, pz = ld[0] * by - ld[1] * bx, det = ax * px + ay * py + az * pz;
          if (det === 0) continue;
          const tx = lo[0] - f[q], ty = lo[1] - f[q + 1], tz = lo[2] - f[q + 2], u = (tx * px + ty * py + tz * pz) / det;
          if (u < 0 || u > 1) continue;
          const qx = ty * az - tz * ay, qy = tz * ax - tx * az, qz = tx * ay - ty * ax, v = (ld[0] * qx + ld[1] * qy + ld[2] * qz) / det;
          if (v < 0 || u + v > 1) continue;
          const t = (bx * qx + by * qy + bz * qz) / det;
          if (t > 0 && t < hit.t) { hit.t = t; hit.thing = thing; hit.tri = q; hit.u = u; hit.v = v; found = true; }
        }
        return found;
      });
    });
    return hit.thing ? { ...hit } : null;
  };
}

async function simple({ scene, p, sky, finish }, width, height) {
  const k = min(1, sqrt(POINTS / (width * height))), w = max(2, Math.round(width * k)), h = max(2, Math.round(height * k)), cast = caster(scene), out = new Float32Array(w * h * 4);
  const eye = p.eye.slice(0, 3), half = p.eye[3], [right, up, forward] = [p.right, p.up, p.forward].map((v) => v.slice(0, 3)), flags = p.counts[3], clear = !!(flags & 1), hasFloor = !!(flags & 2);
  const skyAt = (d) => { const x = clamp(floor((Math.atan2(d[0], -d[2]) / (2 * PI) + 0.5) * sky.w), 0, sky.w - 1), y = clamp(floor(Math.acos(clamp(d[1], -1, 1)) / PI * sky.h), 0, sky.h - 1), i = (y * sky.w + x) * 4; return [sky.data[i], sky.data[i + 1], sky.data[i + 2]]; };
  // The even light of the sky on a surface that looks along each axis.
  const cube = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((n) => {
    let sum = [0, 0, 0], all = 0;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 48; j++) { const e = (i + 0.5) / 24 * PI, a = (j + 0.5) / 48 * 2 * PI - PI, d = [sin(e) * sin(a), cos(e), -sin(e) * cos(a)], c = max(0, dot(d, n)) * sin(e); if (c > 0) { sum = add(sum, mul(skyAt(d), c)); all += c; } }
    return mul(sum, 1 / all);
  });
  const even = (n) => { let c = [0, 0, 0]; for (let a = 0; a < 3; a++) c = add(c, mul(cube[a * 2 + (n[a] < 0 ? 1 : 0)], n[a] * n[a])); return c; };
  const behind = (d) => p.backTop[3] > 0 ? mix(p.backBottom.slice(0, 3), p.backTop.slice(0, 3), ss(-0.25, 0.45, d[1])) : skyAt(d);
  const floorLeft = (at) => 1 - ss(p.floor[1] * 0.3, p.floor[1], hypot(at[0] - eye[0], at[2] - eye[2]));
  const about = Array.from({ length: 10 }, (_, i) => { const r = sqrt((i + 0.5) / 10), a = i * 2.39996; return [r * cos(a), r * sin(a), sqrt(1 - r * r)]; });
  const blocked = (o, d, far) => { let t = far; for (let i = 0; i < 4; i++) { const s = cast(o, d, t); if (!s) return 1; if (!(scene.materials[s.thing.material].shine[3] > 0.5)) return 0; o = add(o, mul(d, s.t + 1e-4)); t -= s.t + 1e-4; } return 0.7; };
  const pattern = (m, q) => {
    const [x, y, z] = q.map((v) => v / m.sub[3]);
    switch (m.sub[2]) {
      case 1: return abs(floor(x + 0.001) + floor(y + 0.001) + floor(z + 0.001)) % 2;
      case 2: return ss(-0.15, 0.15, sin(x * PI));
      case 7: return 1 - ss(0.3, 0.34, hypot(x - floor(x) - 0.5, y - floor(y) - 0.5, z - floor(z) - 0.5));
      case 4: return ss(0.3, 0.7, Solid.fbm([x * 0.45, y * 6, z * 6], 3));
      case 0: return 0;
      default: return ss(0.35, 0.75, Solid.fbm([x, y, z], 4)) * (m.sub[2] === 3 ? 1 : 0.5);
    }
  };
  /** Light that comes back along a ray: [r, g, b, how solid]. */
  const look = (o, d, depth, i) => {
    let s = cast(o, d, 1e30), t = s ? s.t : 1e30, onFloor = false, keep = 1;
    if (hasFloor && d[1] < -1e-6 && o[1] > p.floor[0]) { const f = (p.floor[0] - o[1]) / d[1];
      // What stands on the floor touches it: there the floor is seen, not what lies below.
      if (f < t + 1e-4 + t * 1e-5) { keep = floorLeft(add(o, mul(d, f))); if (keep > 0) { t = f; onFloor = true; } }
    }
    let c, solid = 1;
    if (t >= 1e30) {
      c = depth ? skyAt(d) : behind(d); solid = depth || !clear ? 1 : 0;
      if (!solid) c = [0, 0, 0];
    } else {
      const at = add(o, mul(d, t));
      let n = [0, 1, 0], uv = [at[0], at[2]], own = at, tint = [1, 1, 1], m = scene.materials[p.floor[2]];
      if (!onFloor) {
        const { shape, inverse: r, scale } = s.thing, q = shape.points, vs = [3, 7, 11].map((e) => shape.tree[s.tri + e] * 8), b = [1 - s.u - s.v, s.u, s.v], blend = (e) => q[vs[0] + e] * b[0] + q[vs[1] + e] * b[1] + q[vs[2] + e] * b[2];
        const [x, y, z] = [blend(0), blend(1), blend(2)];
        n = unit([r[0] * x + r[4] * y + r[8] * z, r[1] * x + r[5] * y + r[9] * z, r[2] * x + r[6] * y + r[10] * z]);
        uv = [blend(3), blend(4)]; own = [0, 4, 8].map((e, a) => (r[e] * at[0] + r[e + 1] * at[1] + r[e + 2] * at[2] + r[e + 3]) * scale[a]);
        tint = [0, 1, 2].map((e) => s.thing.tint[e] * blend(5 + e)); m = scene.materials[s.thing.material];
      }
      const leaving = dot(n, d) > 0;
      if (leaving) n = mul(n, -1);
      const start = add(at, mul(n, 1e-4 + t * 1e-5));
      // Dark corners: how much of the sky each place sees.
      const f = abs(n[1]) < 0.9 ? unit(cross([0, 1, 0], n)) : [1, 0, 0], g = cross(n, f), spin = (i % w % 2 + (floor(i / w) % 2) * 2) * 0.262;
      let open = 0;
      if (depth === 0) { for (const a of about) { const x = a[0] * cos(spin) - a[1] * sin(spin), y = a[0] * sin(spin) + a[1] * cos(spin); if (!cast(start, add(add(mul(f, x), mul(g, y)), mul(n, a[2])), 1e4, true)) open++; } open /= about.length; } else open = 0.8;
      let lit = mul(even(n), open), full = add(even(n), [0, 0, 0]), shine = [0, 0, 0];
      const turned = sub(d, mul(n, 2 * dot(d, n))), rough = max(0.05, m.shine[0]);
      for (const l of scene.lights) {
        const kind = l.at[3], to = kind === 2 ? l.way.slice(0, 3) : sub(l.at.slice(0, 3), at), far = kind === 2 ? 1e30 : len(to), way = unit(to);
        let much = max(0, dot(n, way)) * (kind === 2 ? 1 : l.reach / (far * far));
        if (kind === 0) much *= max(0, -dot(way, l.way)); else if (kind === 3) much *= ss(l.pick[3], l.pick[2], -dot(way, l.way));
        if (much <= 0) continue;
        full = add(full, mul(l.plain, much));
        much *= blocked(start, way, far * 0.999);
        lit = add(lit, mul(l.plain, much));
        shine = add(shine, mul(l.plain, much * max(0, dot(turned, way)) ** (2 / (rough * rough)) * min(12, 1 / (rough * rough * 4))));
      }
      if (m.extra[2] > 0.5) {
        const lum = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2], dark = clamp(1 - lum(lit) / max(1e-6, lum(full)), 0, 1);
        c = clear && !depth ? [0, 0, 0] : mul(depth ? skyAt(d) : behind(d), 1 - dark); solid = clear && !depth ? dark * keep : 1;
      } else {
        let color = m.color.slice(0, 3).map((v, a) => v * tint[a]);
        if (m.bump[3] >= 0) { const q = scene.pictures[m.bump[3]], x = uv[0] * m.extra[0], y = 1 - uv[1] * m.extra[1], a = (min(q.h - 1, floor((y - floor(y)) * q.h)) * q.w + min(q.w - 1, floor((x - floor(x)) * q.w))) * 4; color = color.map((v, e) => v * q.data[a + e]); }
        color = mix(color, m.color2.slice(0, 3).map((v, a) => v * tint[a]), pattern(m, own) * m.color2[3]);
        const metal = m.color[3], facing = (1 - clamp(-dot(d, n), 0, 1)) ** 5, f0 = ((m.bend[0] - 1) / (m.bend[0] + 1)) ** 2, glass = m.shine[3], coat = max(m.shine[1], 0);
        const back = color.map((v) => { const a = f0 + (v - f0) * metal; return (a + (1 - a) * facing) * (1 - rough * 0.4 * (1 - metal)) + coat * 0.05; });
        const mirror = depth < (glass > 0 ? 1 : 2) && (rough < 0.45 || coat > 0 || glass > 0) && max(...back) > 0.03 ? look(start, turned, depth + 1, i).slice(0, 3) : even(turned);
        const seen = mix(mirror, even(turned), clamp((rough - 0.15) * 2, 0, 1) * (coat > 0 || glass > 0 ? 0 : 1));
        c = color.map((v, a) => v * (1 - metal) * lit[a] * (1 - back[a]) + back[a] * (seen[a] + shine[a]) + m.glow[a] * tint[a]);
        if (glass > 0) {
          // Through it, tinted, a little bent on the way in and back on the way out.
          const inner = depth < 7 ? look(add(at, mul(d, 1e-5 + t * 2e-5)), unit(sub(d, mul(n, (m.bend[0] - 1) * (leaving ? -0.15 : 0.15)))), depth + 1, i) : [...even(d), 1];
          c = mix(c, color.map((v, a) => inner[a] * v ** 0.5 * (1 - back[a]) + back[a] * seen[a] + shine[a] * 0.2), glass);
        }
      }
      if (onFloor && keep < 1) { if (clear && !depth) solid *= keep; else c = mix(depth ? skyAt(d) : behind(d), c, keep); }
    }
    // Smoke and fire on the way.
    for (const v of scene.clouds) {
      let a = 0, b = t;
      for (let e = 0; e < 3; e++) { const i2 = 1 / (d[e] || 1e-20), x = (v.low[e] - o[e]) * i2, y = (v.low[e] + v.span[e] - o[e]) * i2; a = max(a, min(x, y)); b = min(b, max(x, y)); }
      if (b <= a) continue;
      const steps = 32, dt = (b - a) / steps, light = scene.lights.reduce((q, l) => add(q, mul(l.plain, 0.3)), even([0, 1, 0]));
      let through = 1, sum = [0, 0, 0];
      for (let e = 0; e < steps; e++) {
        const q = add(o, mul(d, a + dt * (e + 0.5))), g = (e2, n) => clamp(floor((q[e2] - v.low[e2]) / v.span[e2] * n), 0, n - 1), at = (g(0, v.w) + v.w * (g(1, v.h) + v.h * g(2, v.d))) * 2, heat = v.data[at + 1], pass = exp(-v.data[at] * v.low[3] * dt);
        if (heat > 0.01) sum = add(sum, mul([1, 0.08 + 0.45 * clamp(heat - 0.2, 0, 1), 0.02 + 0.25 * clamp(heat - 0.75, 0, 1)], v.color[3] * heat ** 3 * 14 * dt * through));
        sum = add(sum, v.color.slice(0, 3).map((x, e2) => x * light[e2] * (1 - pass) * through)); through *= pass;
      }
      c = add(mul(c, through), sum); solid = 1 - (1 - solid) * through;
    }
    if (p.fog[0] > 0) { const T = exp(-p.fog[0] * min(t, p.fog[1])); c = add(mul(c, T), mul(p.fogColor.slice(0, 3).map((v, a) => v * even([0, 1, 0])[a]), 1 - T)); }
    return [...c, solid];
  };
  const film = !!(finish.flags & 2), tone = (c) => {
    if (film) { const top = max(...c), q = ss(2, 18, top) * 0.85; c = c.map((v) => { v += (top - v) * q; return min(v, 0.72) + 0.28 * (1 - exp(-max(v - 0.72, 0) / 0.28)); }); }
    return c.map((v) => { v = clamp(v, 0, 1); v = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055; return film ? v + (v * v * (3 - 2 * v) - v) * 0.12 : v; });
  };
  let since = performance.now();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const qx = (x + 0.5 - w / 2) / (h / 2), qy = (y + 0.5 - h / 2) / (h / 2), aside = sub(mul(right, qx * half), mul(up, qy * half)), i = y * w + x;
      const c = p.forward[3] > 0.5 ? look(add(eye, aside), forward, 0, i) : look(eye, unit(add(forward, aside)), 0, i), a = clear ? clamp(c[3], 0, 1) : 1;
      out.set([...tone(c.slice(0, 3).map((v) => (Number.isFinite(v) ? v : 0) * finish.exposure)), a], i * 4);
    }
    // Let the rest of the window breathe.
    if (performance.now() - since > 60) { await new Promise((r) => setTimeout(r)); since = performance.now(); }
  }
  if (w === width && h === height) return { width, height, data: out };
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fx = clamp((x + 0.5) * w / width - 0.5, 0, w - 1), fy = clamp((y + 0.5) * h / height - 0.5, 0, h - 1), x0 = floor(fx), y0 = floor(fy), x1 = min(w - 1, x0 + 1), y1 = min(h - 1, y0 + 1), u = fx - x0, v = fy - y0, o = (y * width + x) * 4;
    for (let c = 0; c < 4; c++) data[o + c] = (out[(y0 * w + x0) * 4 + c] * (1 - u) + out[(y0 * w + x1) * 4 + c] * u) * (1 - v) + (out[(y1 * w + x0) * 4 + c] * (1 - u) + out[(y1 * w + x1) * 4 + c] * u) * v;
  }
  return { width, height, data };
}

// What a script can write ------------------------------------------------------------------------------------------------------------

Tracer.guide = `scene3d({ ... }) inside draw(): a 3D picture, path traced. Metres, y up, angles in degrees, colours '#rrggbb'.
x, y, w, h: where it lies in the film (default: the whole picture).
camera { at [0,1.2,4], look [0,.4,0], fov 35 (top to bottom), roll, aperture 0 (lens radius, blurs what is out of focus),
         focus (metres, or a point [x,y,z]; default: look), flat: height in metres (no perspective) }
sky (default { studio: true }): '#rrggbb' | { top, bottom, strength } | { studio: true, strength, turn }
    | { sun: { turn, height, strength 2, size }, top, bottom, strength } | { image: 'room.hdr'|'x.jpg', turn, strength }
    Add seen: '#rrggbb' or { top, bottom } to change only what the camera sees behind.
lights [{ kind 'panel'|'ball'|'sun'|'spot', at, look (default: camera look), color, strength 1, seen }]
    strength 1 lights a white surface at \`look\` to white, whatever the size or distance.
    size: panel 1 or [w,h] (soft light, soft shadows); ball radius .2; sun degrees 1.5 (or turn, height);
    spot cone degrees 40 (radius .05, soft .3).
objects [{ mesh: m or ...m, at, turn [x,y,z], quat, scale, material, color, copies [{ at, turn, scale, color }],
           objects [children], scatter: { on: mesh, count, seed, size [lo,hi], colors } }]
    A simulation: { ...thing.at(t), material, mesh or meshes [...] for bodies, size and glow for points, density/fire for smoke }.
floor: colour, material name or { color|like, rough, ..., y 0, reach }: endless ground fading at the horizon.
fog: density or { density .05, color, reach 60 }.
clear true: transparent where nothing is, for laying over film (material 'shadow' still catches shadows).
samples 64, bounces 6, exposure 0 (stops), look 'film' | 'plain', smooth true (denoise), seed.
material: a name, a colour, or { like: name, color, metal 0..1, rough 0..1, coat, coatRough, glass 0..1, bend 1.5 (ior),
    depth (metres of glass to reach the colour), glow n or { strength, color }, sheen { amount, color },
    film nm (thin film colours), sub 0..1 (light scattered inside), subDepth, brush 0..1, image 'x.jpg', repeat [u,v],
    pattern 'checker'|'stripes'|'noise'|'wood'|'marble'|'scratches'|'dots' or { kind, color, size, strength },
    bump 'noise'|'brushed'|'scratches'|'checker'|'hammered'|'ripples' or { kind, height, size }, oneSided, shadowOnly }
Names: gold brushed-gold hammered-gold rose-gold silver copper brass bronze aluminium steel brushed-steel chrome mirror
    iron titanium black-metal scratched-metal plastic glossy-plastic rubber matte clay chalk porcelain ceramic car-paint
    piano-black carbon glass frosted-glass tinted-glass water ice diamond emerald ruby sapphire amber soap-bubble
    oil-slick pearl wax skin jade milk marble black-marble wood walnut oak concrete velvet fabric leather paper neon
    lamp checker stripes dots shadow
Examples:
  scene3d({ camera: { at: [2,1.4,3], look: [0,.5,0], aperture: .03 }, floor: 'walnut',
            objects: [{ ...cup, at: [0,0,0], material: 'porcelain' }, { ...ball, at: [.7,.2,.3], material: 'gold' }] });
  scene3d({ clear: true, sky: { sun: { turn: 30, height: 25 } }, floor: 'shadow',
            objects: [{ ...title, turn: [0, 20*Math.sin(t), 0], material: { like: 'glass', color: '#9fd8ff' } }] });`;
