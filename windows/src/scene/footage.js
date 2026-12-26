// Work on filmed pictures for a script: following things in them, holding them steady, cutting people out,
// taking away a coloured screen, colour tables, and small shaders of the script's own.
import { EditError, number, words, flag } from './parts.js';
import { Reel } from './reel.js';

export const Footage = {
  /** Follows something through a video. Gives [seconds, x, y, w, h, angle] for every picture, in the video's own pixels. */
  async follow(kind, a, things) {
    const reel = await Reel.open(words(a, 'src'), things);
    try {
      const from = number(a, 'from', 0, 0, 36000), to = Math.min(reel.seconds, number(a, 'to', Math.min(reel.seconds, from + 120), 0, 36000)), W = reel.width, H = reel.height;
      if (!(to > from)) throw new EditError(`track.${kind}: from must come before to`);
      if ((to - from) / reel.step > 20_000) throw new EditError(`track.${kind}: that is too long a stretch; give from and to`);
      if (!await reel.picture(from, 64)) throw new EditError('that video has no picture there');
      let out = [], t = from;
      switch (kind) {
        case 'point': case 'box': {
          const w = number(a, 'w', number(a, 'size', Math.max(W, H) * 0.06), 8, 8192), h = number(a, 'h', w, 8, 8192), x = number(a, 'x', W / 2), y = number(a, 'y', H / 2);
          if (x + w / 2 <= 0 || y + h / 2 <= 0 || x - w / 2 >= W || y - h / 2 >= H) throw new EditError(`track.${kind}: that place is outside the video, which is ${W} by ${H}`);
          const need = W * Math.min(1, 80 / Math.min(w, h)), eye = new Follower({ x, y, w, h });
          let lost = 0;
          for (; t < to; t += reel.step) {
            const i = await reel.picture(t, need);
            if (!i) continue;
            if (eye.see(i, i.width / W)) lost = 0; else lost += 1;
            // Lost for half a second is lost for good; until then it is where it was last.
            if (lost * reel.step > 0.5) break;
            out.push([t, eye.x, eye.y, eye.w, eye.h, 0]);
          }
          break;
        }
        case 'face': case 'person': {
          let last = null;
          for (; t < to; t += reel.step * 2) {
            const i = await reel.picture(t, 640);
            if (!i) continue;
            const found = await things.outside(kind === 'face' ? 'faces' : 'bodies', pixels(i, 640));
            // The one that was followed before, or at first the largest. Places are shares of the picture.
            const worth = (b) => last ? -Math.hypot(b.x - last.x, b.y - last.y) : b.w * b.h;
            let best = null;
            for (const b of found) if (!best || worth(b) > worth(best)) best = b;
            if (!best) continue;
            last = best;
            // The upper half of a body, when that is what is wanted.
            const upper = kind === 'person' && flag(a, 'upper'), h = upper ? best.h / 2 : best.h, y = upper ? best.y - best.h / 4 : best.y;
            out.push([t, best.x * W, y * H, best.w * W, h * H, best.turn ?? 0]);
          }
          if (!out.length) throw new EditError(`track.${kind}: nobody was found in that video`);
          out = smooth(out, number(a, 'calm', 0.25, 0, 3));
          break;
        }
        case 'shake': {
          // How far each picture moved from the one before; the script takes away what is not meant.
          const shifts = new Shift(), need = W * 256 / Math.min(W, H);
          let x = 0, y = 0;
          for (; t < to; t += reel.step) {
            const i = await reel.picture(t, need);
            if (!i) continue;
            const m = shifts.next(i), k = W / i.width;
            x += m.x * k; y += m.y * k;
            out.push([t, x, y, 0, 0, 0]);
          }
          const calm = smooth(out, number(a, 'calm', 0.8, 0.05, 10));
          out = out.map((v, i) => [v[0], calm[i][1] - v[1], calm[i][2] - v[2], 0, 0, 0]);
          break;
        }
        default: throw new EditError('track can follow point, box, face, person and shake');
      }
      if (!out.length) throw new EditError(`track.${kind}: there was nothing to follow there`);
      return out;
    } finally { reel.close(); }
  },

  /** Only the people in a picture. Gives a canvas. */
  async person(i, things, painter) {
    const m = await things.outside('person', pixels(i, 1024)), c = painter.sheet(i.width, i.height);
    if (painter.cut) painter.drop(painter.cut);
    painter.cut = c;
    if (!m) return c.canvas;
    const mask = new OffscreenCanvas(m.width, m.height), d = new ImageData(m.width, m.height);
    for (let k = 0; k < m.width * m.height; k++) d.data[k * 4 + 3] = m.data[k];
    mask.getContext('2d').putImageData(d, 0, 0);
    c.drawImage(mask, 0, 0, i.width, i.height); c.globalCompositeOperation = 'source-in'; c.drawImage(i, 0, 0); c.globalCompositeOperation = 'source-over';
    return c.canvas;
  },
  /** Takes one colour away, and its shine off what stays. `c` is [red, green, blue]. */
  key(i, c, range, painter) {
    const n = 32, r = Math.max(0.02, Math.min(1, range)) * 0.6, tone = (r, g, b) => [-0.169 * r - 0.331 * g + 0.5 * b, 0.5 * r - 0.419 * g - 0.081 * b], goal = tone(...c), main = c[1] >= c[2] ? 1 : 2, name = `key|${c}|${range}`;
    let cube = keys.get(name);
    if (!cube) {
      if (keys.size > 20) keys.clear();
      cube = new Float32Array(n * n * n * 4);
      let at = 0;
      for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const v = [x / (n - 1), y / (n - 1), z / (n - 1)], q = tone(...v), d = Math.hypot(q[0] - goal[0], q[1] - goal[1]), a = Math.max(0, Math.min(1, (d - r * 0.6) / (r * 0.5))), other = Math.max(v[0], v[main === 1 ? 2 : 1]);
        if (v[main] > other) v[main] = other + (v[main] - other) * 0.15;
        for (let j = 0; j < 3; j++) cube[at + j] = v[j] * a;
        cube[at + 3] = a; at += 4;
      }
      keys.set(name, cube);
    }
    return painter.gl.cube(i, n, cube, 1, name);
  },

  /** A colour table in the .cube form every grading program writes. */
  table(data, file) {
    const text = new TextDecoder().decode(data.length > 20_000_000 ? new Uint8Array(0) : data), v = [];
    let n = 0, low = [0, 0, 0], high = [1, 1, 1];
    for (const l of text.split(/[\r\n\v\f\u0085\u2028\u2029]+/)) {
      const p = l.split(' ').filter(Boolean), f = p[0];
      if (!f || f.startsWith('#')) continue;
      if (f === 'LUT_3D_SIZE') n = /^[+-]?\d+$/.test(p[1] ?? '') ? Number(p[1]) : 0;
      else if (f === 'LUT_1D_SIZE') throw new EditError('that colour table is a single curve; a 3D .cube is needed');
      else if (f === 'DOMAIN_MIN' && p.length === 4) low = p.slice(1).map(Number);
      else if (f === 'DOMAIN_MAX' && p.length === 4) high = p.slice(1).map(Number);
      else if (p.length === 3) { const c = p.map((x) => Number(x.trim() || NaN)); if (!c.some(Number.isNaN)) v.push(c[0], c[1], c[2], 1); }
    }
    if (!(n >= 2 && n <= 128) || v.length !== n * n * n * 4 || !v.every(Number.isFinite) || String(low) !== '0,0,0' || String(high) !== '1,1,1') throw new EditError(`${file.slice(0, 60)} is not a colour table Montart can read`);
    return { n, data: Float32Array.from(v) };
  },

  guide: `Pictures and videos are used by the names given for them, such as m1 or f1. v1 is the open film itself.
video('m1', { t: seconds, w, h, fit: 'cover', person: true }) keeps only the people, so that words can stand behind them: draw the video, then the words, then the video again with person.
video or image with key: '#00b140', range: 0.4 takes away a green screen.
At the top of the script, not in draw (each looks through the video once; give from and to for a long one):
  const p = track.point('m1', { x, y, size: 80, from: 0, to: 5 })   something seen in the video at \`from\`, given in the video's own pixels; track.box with w and h
  const f = track.face('m1')   track.person('m1')   the largest one, smoothed by calm: 0.25 seconds
  p.at(seconds) gives { x, y, w, h, turn, scale } in the video's pixels, scale being its size against the start. Put the video in a group and what follows it in the same group, both from the same middle.
  const s = track.shake('m1', { calm: 0.8 })   s.at(seconds) gives { x, y }: move the video by it, enlarged a little (scale 1.08), and it is steady
on(p.at(t), size of the video, how it is drawn) turns a place in a video into a place in the film: const q = on(p.at(t), [3840, 2160], { x: W / 2, y: H / 2, w: W }); text('Here', { x: q.x, y: q.y - 120 })
effects: { kind: 'lut', src: 'f1', amount: 1 } uses a .cube colour table on anything drawn.
shader(code, { x, y, w, h, t, a: [4 numbers], b, c, d }) paints a rectangle by code in GLSL (Metal's float2, float3, float4, saturate work too) that has p (0..1 from the top left), size in pixels, t, a, b, c, d, noise(vec2), and ends in return vec4(r, g, b, 1.0);
const m = listen('m2', { band: 'low' })   m.at(seconds) is how loud that part of a sound is, 0 to 1. Bands: all low mid high.`,
};
const keys = new Map();

/** A picture as plain numbers, no longer than `most` on its long side: { data, width, height }. */
let small = null;
function pixels(i, most) {
  const k = Math.min(1, most / Math.max(i.width, i.height)), w = Math.max(1, Math.round(i.width * k)), h = Math.max(1, Math.round(i.height * k));
  small ??= new OffscreenCanvas(2, 2).getContext('2d', { willReadFrequently: true });
  small.canvas.width = w; small.canvas.height = h; small.imageSmoothingQuality = 'high'; small.drawImage(i, 0, 0, w, h);
  return { data: small.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** An even mean over `seconds` to both sides. */
function smooth(v, seconds) {
  return v.map((p, i) => {
    const sum = [0, 0, 0, 0, 0];
    let n = 0;
    for (let j = i; j >= 0 && p[0] - v[j][0] <= seconds; j--) { const w = 1 - (p[0] - v[j][0]) / (seconds + 0.001); for (let k = 0; k < 5; k++) sum[k] += v[j][k + 1] * w; n += w; }
    for (let j = i + 1; j < v.length && v[j][0] - p[0] <= seconds; j++) { const w = 1 - (v[j][0] - p[0]) / (seconds + 0.001); for (let k = 0; k < 5; k++) sum[k] += v[j][k + 1] * w; n += w; }
    return [p[0], ...sum.map((x) => x / n)];
  });
}

/** The waves a list of numbers is made of. `n` is a power of two. */
export class FFT {
  constructor(n) {
    this.n = n; this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2); this.swap = new Uint32Array(n);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = Math.sin(2 * Math.PI * i / n); }
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); this.swap[i] = r; }
  }
  /** In place; `way` 1 forward, -1 back (not divided by n). `at` and `step` pick a row or a column. */
  turn(re, im, way, at = 0, step = 1) {
    const n = this.n;
    for (let i = 0; i < n; i++) { const j = this.swap[i]; if (j > i) { const p = at + i * step, q = at + j * step; let x = re[p]; re[p] = re[q]; re[q] = x; x = im[p]; im[p] = im[q]; im[q] = x; } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, jump = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
        const c = this.cos[k * jump], s = -way * this.sin[k * jump], p = at + (i + k) * step, q = p + half * step, x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
        re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
      }
    }
  }
  square(re, im, way) { const n = this.n; for (let y = 0; y < n; y++) this.turn(re, im, way, y * n, 1); for (let x = 0; x < n; x++) this.turn(re, im, way, x, n); }
}
/** Where between the squares the highest place is. */
const between = (a, b, c) => { const d = a - 2 * b + c; return Math.abs(d) < 1e-12 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)); };

/** Keeps its eye on one thing: learns what sets it apart from what surrounds it, and learns on as it changes. */
class Follower {
  constructor(box) {
    Object.assign(this, box);
    const n = this.n = 64, all = n * n;
    this.fft = new FFT(n); this.pen = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true });
    this.window = Float64Array.from({ length: all }, (_, i) => (0.5 - 0.5 * Math.cos(2 * Math.PI * ((i % n) + 0.5) / n)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (Math.floor(i / n) + 0.5) / n)));
    // What it should answer: a sharp hill at the middle.
    this.goalRe = new Float64Array(all); this.goalIm = new Float64Array(all);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) this.goalRe[y * n + x] = Math.exp(-((x - n / 2) ** 2 + (y - n / 2) ** 2) / (2 * 2 * 2));
    this.fft.square(this.goalRe, this.goalIm, 1);
    this.top = null;
  }
  /** What is seen around a place, twice as wide as the thing, in waves. */
  look(i, k, x, y, zoom) {
    const n = this.n, all = n * n, w = this.w * 2 * zoom * k, h = this.h * 2 * zoom * k, c = this.pen, re = new Float64Array(all), im = new Float64Array(all);
    c.fillStyle = '#808080'; c.fillRect(0, 0, n, n); c.imageSmoothingQuality = 'medium';
    c.drawImage(i, x * k - w / 2, y * k - h / 2, w, h, 0, 0, n, n);
    const d = c.getImageData(0, 0, n, n).data;
    let mean = 0, much = 0;
    for (let j = 0; j < all; j++) { re[j] = Math.log(1 + d[j * 4] * 0.3 + d[j * 4 + 1] * 0.59 + d[j * 4 + 2] * 0.11); mean += re[j]; }
    mean /= all;
    for (let j = 0; j < all; j++) { re[j] -= mean; much += re[j] * re[j]; }
    much = Math.sqrt(much / all) + 1e-3;
    for (let j = 0; j < all; j++) re[j] = re[j] / much * this.window[j];
    this.fft.square(re, im, 1);
    return [re, im];
  }
  learn(re, im, share) {
    const all = this.n * this.n, fresh = !this.top;
    if (fresh) { this.top = [new Float64Array(all), new Float64Array(all)]; this.under = new Float64Array(all); share = 1; }
    for (let j = 0; j < all; j++) {
      const a = this.goalRe[j] * re[j] + this.goalIm[j] * im[j], b = this.goalIm[j] * re[j] - this.goalRe[j] * im[j];
      this.top[0][j] += (a - this.top[0][j]) * share; this.top[1][j] += (b - this.top[1][j]) * share; this.under[j] += (re[j] * re[j] + im[j] * im[j] - this.under[j]) * share;
    }
  }
  find([re, im]) {
    const n = this.n, all = n * n, a = new Float64Array(all), b = new Float64Array(all);
    let soft = 0; for (const v of this.under) soft += v;
    soft = soft / all * 0.01 + 1e-6;
    for (let j = 0; j < all; j++) { const u = this.under[j] + soft, p = this.top[0][j] / u, q = this.top[1][j] / u; a[j] = p * re[j] - q * im[j]; b[j] = p * im[j] + q * re[j]; }
    this.fft.square(a, b, -1);
    let top = 0; for (let j = 1; j < all; j++) if (a[j] > a[top]) top = j;
    const px = top % n, py = Math.floor(top / n), at = (x, y) => a[((y + n) % n) * n + (x + n) % n];
    // How far the hill stands out from everything else.
    let sum = 0, square = 0, count = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (Math.abs(x - px) > 5 || Math.abs(y - py) > 5) { const v = a[y * n + x]; sum += v; square += v * v; count++; }
    const mean = sum / count, sharp = (a[top] - mean) / (Math.sqrt(Math.max(0, square / count - mean * mean)) + 1e-9);
    return { x: px + between(at(px - 1, py), at(px, py), at(px + 1, py)) - n / 2, y: py + between(at(px, py - 1), at(px, py), at(px, py + 1)) - n / 2, height: a[top] / all, sharp };
  }
  /** `k` turns the video's pixels into the picture's. False when it is not to be seen. */
  see(i, k) {
    if (!this.top) { this.learn(...this.look(i, k, this.x, this.y, 1), 1); return true; }
    const n = this.n;
    let x = this.x, y = this.y, best = null, zoom = 1;
    // Twice, as the second look is at the right place already.
    for (let r = 0; r < 2; r++) { best = this.find(this.look(i, k, x, y, 1)); if (best.sharp < 5) return false; x += best.x / n * this.w * 2; y += best.y / n * this.h * 2; }
    for (const z of [0.97, 1.03]) { const f = this.find(this.look(i, k, x, y, z)); if (f.height > best.height * 1.02) { best = f; zoom = z; } }
    this.x = x; this.y = y; this.w = Math.min(8192, Math.max(4, this.w * zoom)); this.h = Math.min(8192, Math.max(4, this.h * zoom));
    this.learn(...this.look(i, k, x, y, 1), 0.1);
    return true;
  }
}

/** How far a whole picture moved since the last one, by comparing the waves both are made of. Down is more, as in the film. */
export class Shift {
  constructor() { this.n = 256; this.fft = new FFT(256); this.before = null; this.window = Float64Array.from({ length: 256 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / 256)); this.pen = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true }); }
  next(i) {
    // The middle of the picture, brought to 256 squares each way.
    const n = this.n, all = n * n, side = Math.min(i.width, i.height), k = n / side;
    this.pen.imageSmoothingQuality = 'high'; this.pen.drawImage(i, (i.width - side) / 2, (i.height - side) / 2, side, side, 0, 0, n, n);
    const d = this.pen.getImageData(0, 0, n, n).data, re = new Float64Array(all), im = new Float64Array(all);
    let mean = 0;
    for (let j = 0; j < all; j++) { re[j] = (d[j * 4] * 0.3 + d[j * 4 + 1] * 0.6 + d[j * 4 + 2] * 0.1) / 255; mean += re[j]; }
    mean /= all;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) re[y * n + x] = (re[y * n + x] - mean) * this.window[x] * this.window[y];
    this.fft.square(re, im, 1);
    const b = this.before;
    this.before = [re, im];
    if (!b) return { x: 0, y: 0 };
    const cr = new Float64Array(all), ci = new Float64Array(all);
    for (let j = 0; j < all; j++) {
      const p = re[j] * b[0][j] + im[j] * b[1][j], q = im[j] * b[0][j] - re[j] * b[1][j], l = Math.hypot(p, q);
      // Mostly the phase; a little of the strength keeps empty waves from shouting.
      const w = l > 1e-9 ? 1 / l ** 0.85 : 0;
      cr[j] = p * w; ci[j] = q * w;
    }
    this.fft.square(cr, ci, -1);
    let top = 0; for (let j = 1; j < all; j++) if (cr[j] > cr[top]) top = j;
    if (!(cr[top] > 0)) return { x: 0, y: 0 };
    const px = top % n, py = Math.floor(top / n), at = (x, y) => cr[((y + n) % n) * n + (x + n) % n];
    let dx = px + between(at(px - 1, py), at(px, py), at(px + 1, py)), dy = py + between(at(px, py - 1), at(px, py), at(px, py + 1));
    if (dx > n / 2) dx -= n; if (dy > n / 2) dy -= n;
    // More than a fifth of the picture is a cut, not a shake.
    return Math.hypot(dx, dy) > n / 5 ? { x: 0, y: 0 } : { x: dx / k, y: dy / k };
  }
}

const FRONT = `#version 300 es
precision highp float; precision highp int;
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define int2 ivec2
#define int3 ivec3
#define int4 ivec4
#define half float
#define half2 vec2
#define half3 vec3
#define half4 vec4
#define float2x2 mat2
#define float3x3 mat3
#define float4x4 mat4
#define saturate(x) clamp((x), 0.0, 1.0)
#define fmod(x, y) ((x) - (y) * trunc((x) / (y)))
#define mod(x, y) ((x) - (y) * trunc((x) / (y)))
#define atan2(y, x) atan((y), (x))
#define rsqrt(x) inversesqrt(x)
#define dfdx(x) dFdx(x)
#define dfdy(x) (-dFdy(x))
#define M_PI_F 3.14159265358979
uniform vec4 In_a, In_b, In_c, In_d; uniform vec2 In_size; uniform float In_t; out vec4 In_out;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
vec4 In_made(vec2 p, vec2 size, float t, vec4 a, vec4 b, vec4 c, vec4 d) {
{
#line 1
`, BACK = `
}
}
float In_real(float x) { return isnan(x) || isinf(x) ? 0.0 : x; }
void main() {
  vec4 k = In_made(vec2(gl_FragCoord.x, In_size.y - gl_FragCoord.y) / In_size, In_size, In_t, In_a, In_b, In_c, In_d);
  k = vec4(In_real(k.r), In_real(k.g), In_real(k.b), In_real(k.a));
  float s = clamp(k.a, 0.0, 1.0); In_out = vec4(clamp(k.rgb, 0.0, 1.0) * s, s);
}
`;
/** The Mac's language takes a whole number where one with a point is meant, and GLSL does not: 2 becomes 2.0, but not where things are counted. */
function pointed(body) {
  const whole = new Set([...body.matchAll(/\b(?:int|uint|ivec[234]|int[234]?)\s+([A-Za-z_]\w*)/g)].map((m) => m[1]));
  const parts = body.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[uUfFhH]?|\s+|[^\s\w]/g) ?? [], solid = parts.map((p, i) => [p, i]).filter(([p]) => !/^(\s|\/\/|\/\*)/.test(p));
  let square = 0, round = 0, counting = false;
  const calls = [];
  solid.forEach(([p, i], j) => {
    if (p === '[') square++; else if (p === ']') square--;
    if (p === '(') { round++; calls.push(/^(int|uint|ivec[234]|int[234])$/.test(solid[j - 1]?.[0] ?? '')); } else if (p === ')') { round--; calls.pop(); }
    if (/^(int|uint)$/.test(p) && solid[j + 1]?.[0] !== '(') counting = true;
    if (p === ';') counting = false;
    if (/^\d+[fFhH]$/.test(p)) { parts[i] = `${p.slice(0, -1)}.0`; return; }
    if (/^(\d+\.\d*|\.\d+)(e[+-]?\d+)?[fFhH]$/i.test(p)) { parts[i] = p.slice(0, -1); return; }
    if (!/^\d+$/.test(p) || square > 0 || counting || calls.at(-1)) return;
    // Beside something that is counted, across a sign: i < 5, i % 2 == 0, 3 * i.
    const near = (step) => { let k = j + step; while (/^[-+*/%<>=!&|^]$/.test(solid[k]?.[0] ?? '')) k += step; const q = solid[k]?.[0] ?? ''; return k !== j + step && (whole.has(q) || (/^\d+$/.test(q) && solid.slice(Math.max(0, j - 6), j + 7).some(([x]) => whole.has(x)))); };
    if (near(-1) || near(1)) return;
    parts[i] = `${p}.0`;
  });
  return parts.join('');
}

/** Paint made by code of the script's own, on the graphics card. */
export class Shaders {
  constructor(card) { this.card = card; this.made = new Map(); }
  paint(body, width, height, t, values) {
    if (new TextEncoder().encode(body).length >= 20_000) throw new EditError('that shader is too long');
    // The same words are kept out as on the Mac, so that a script which runs here runs there. The body also has to stay inside its function.
    if (['#', '%:', '??', '\\', '_Pragma'].some((w) => body.includes(w))) throw new EditError('a shader cannot use #, %:, ?? or a backslash: write plain code only');
    let depth = 0;
    for (const c of body) { if (c === '{') depth++; else if (c === '}') depth--; if (depth < 0) break; }
    if (depth !== 0) throw new EditError("the shader's brackets { } do not match");
    const fail = (log) => {
      const first = log.split('\n').find((l) => l.includes('ERROR:'))?.replace(/^ERROR: \d+:(\d+): */, 'line $1: ').replaceAll('\0', '').trim() || 'it cannot be read';
      return new EditError(`the shader has a mistake: ${first.slice(0, 300)}`);
    };
    this.card.resize(width, height);
    if (!/\breturn\b/.test(body)) throw new EditError('the shader has a mistake: it has to end in return vec4(r, g, b, 1.0);');
    let p;
    // As it is written first; with points put to its numbers when that is what is wrong.
    const plain = this.made.get(body);
    try { p = this.card.program(`shader|${plain ?? body}`, FRONT + (plain ?? body) + BACK, fail); } catch (e) {
      const other = pointed(body);
      if (plain !== undefined || other === body) throw e;
      try { p = this.card.program(`shader|${other}`, FRONT + other + BACK, fail); this.made.set(body, other); } catch { throw e; }
    }
    const four = (v) => [0, 1, 2, 3].map((i) => v[i] ?? 0);
    this.card.use(p, { In_a: four(values[0]), In_b: four(values[1]), In_c: four(values[2]), In_d: four(values[3]), In_size: [width, height], In_t: t });
    this.card.draw();
    return this.card.canvas;
  }
}
