// Named effects for a finished layer, worked out on the graphics card. The Mac's are Core Image's filters: these follow their
// results, measured on a Mac. Coordinates in the shaders count up from the bottom left, as they do there.
import { EditError, number, words } from './parts.js';

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
uniform sampler2D a, b, c; uniform vec2 size; out vec4 made;
vec4 at(sampler2D s, vec2 p) { return texture(s, clamp(p, vec2(0.5), size - 0.5) / size); }
vec4 in_(sampler2D s, vec2 p) { vec2 k = clamp(min(p, size - p) + 0.5, 0.0, 1.0); return at(s, p) * k.x * k.y; }
vec4 un(vec4 v) { return v.a > 0.0 ? vec4(v.rgb / v.a, v.a) : vec4(0.0); }
vec4 re(vec4 v) { return vec4(v.rgb * v.a, v.a); }
float smoother(float x) { x = clamp(x, 0.0, 1.0); return x * x * x * (x * (x * 6.0 - 15.0) + 10.0); }
uint mixed(uint h) { h ^= h >> 16; h *= 0x7feb352dU; h ^= h >> 15; h *= 0x846ca68bU; h ^= h >> 16; return h; }
float chance(uvec3 q) { return float(mixed(q.x + mixed(q.y + mixed(q.z + 77U)))) / 4294967295.0; }
`;
const FX = {
  grade: `uniform vec3 how; uniform mat3 warm; void main() { vec4 v = un(at(a, gl_FragCoord.xy)); float l = dot(v.rgb, vec3(0.2126, 0.7152, 0.0722));
    v.rgb = (mix(vec3(l), v.rgb, how.x) - 0.5) * how.y + 0.5 + how.z; v.rgb = clamp(warm * v.rgb, 0.0, 1.0); made = re(v); }`,
  bloom: `uniform float k; void main() { vec4 v = at(a, gl_FragCoord.xy); made = v + k * max(vec4(0.0), at(b, gl_FragCoord.xy) - v); }`,
  pixels: `uniform vec2 mid; uniform float k; void main() { vec2 q = floor((gl_FragCoord.xy - mid) / k) * k + mid; vec4 v = vec4(0.0); for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) v += at(a, q + (vec2(x, y) + 0.5) / 8.0 * k); made = v / 64.0; }`,
  halftone: `uniform vec2 mid; uniform float k;
    float dot_(vec2 p, float turn, float ink) { ink = clamp(ink, 0.0, 1.0); if (ink <= 0.003) return 0.0; if (ink >= 0.997) return 1.0;
      float c = cos(turn), s = sin(turn); vec2 q = mat2(c, -s, s, c) * p / k * 6.2831853; float m = min(ink, 1.0 - ink), e = 1.5708 * m - 1.1416 * m * m, edge = ink < 0.5 ? 1.0 - e : e, v = (cos(q.x) + cos(q.y)) * 0.25 + 0.5;
      return smoothstep(edge - 0.09, edge + 0.09, v); }
    void main() { vec4 v = un(at(a, gl_FragCoord.xy)); vec3 ink = 1.0 - clamp(v.rgb, 0.0, 1.0); float g = min(ink.r, min(ink.g, ink.b)), kk = clamp(((1.016 * g + 0.598) * g - 0.153) * g, 0.0, 1.0);
      ink = ink - g + g * (0.17 + 0.45 * g); vec2 p = gl_FragCoord.xy - mid;
      vec3 c = vec3(1.0 - dot_(p, 0.2618, ink.r), 1.0 - dot_(p, 1.309, ink.g), 1.0 - dot_(p, 0.0, ink.b)); made = re(vec4(g > 0.997 ? vec3(0.0) : c * (1.0 - dot_(p, 0.7854, kk)), v.a)); }`,
  grain: `uniform float k; uniform vec2 move; void main() { vec4 v = un(at(a, gl_FragCoord.xy)); uvec2 q = uvec2(ivec2(gl_FragCoord.xy) + ivec2(move) + 4096); vec4 n = vec4(chance(uvec3(q, 0)), chance(uvec3(q, 1)), chance(uvec3(q, 2)), chance(uvec3(q, 3)));
    float s = min(200.0, 0.33 * (n.r + n.g + n.b) / max(n.a, 1e-4)); vec3 x = v.rgb, d = mix(((16.0 * x - 12.0) * x + 4.0) * x, sqrt(max(x, 0.0)), step(0.25, x));
    vec3 soft = s <= 0.5 ? x - (1.0 - 2.0 * s) * x * (1.0 - x) : x + (2.0 * s - 1.0) * (d - x); made = re(vec4(mix(x, clamp(soft, 0.0, 1.0), k), v.a)); }`,
  vignette: `uniform vec2 mid; uniform float r, k; void main() { vec4 v = at(a, gl_FragCoord.xy); float x = 1.0 - k * smoother(distance(gl_FragCoord.xy, mid) / (2.0 * r)); x = x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4); made = vec4(v.rgb * x, v.a); }`,
  split: `uniform vec2 move; void main() { vec2 p = gl_FragCoord.xy; vec4 r = in_(a, p - move), g = in_(a, p), q = in_(a, p + move); made = vec4(r.r, g.g, q.b, 1.0 - (1.0 - r.a) * (1.0 - g.a) * (1.0 - q.a)); }`,
  rays: `uniform vec2 mid; uniform float k; void main() { vec2 p = gl_FragCoord.xy, d = p - mid; float low = exp(-k / 50.0), all = 0.0; vec4 v = vec4(0.0); for (int i = 0; i < 96; i++) { float u = (float(i) + 0.5) / 96.0, w = 0.6 + 0.4 * min(1.0, min(u, 1.0 - u) / 0.2); v += in_(a, mid + d * mix(1.0, low, u)) * w; all += w; } made = min(vec4(1.0), at(a, p) + v / all); }`,
  bulge: `uniform vec2 mid; uniform float r, k; void main() { vec2 d = gl_FragCoord.xy - mid; float u = length(d) / r; made = at(a, mid + d * (1.0 - k * (1.0 - smoothstep(0.0, 1.0, u)))); }`,
  twirl: `uniform vec2 mid; uniform float r, k; void main() { vec2 d = gl_FragCoord.xy - mid; float q = -k * (1.0 - smoothstep(0.0, 1.0, length(d) / r)), c = cos(q), s = sin(q); made = at(a, mid + vec2(c * d.x - s * d.y, s * d.x + c * d.y)); }`,
  ripple: `uniform vec2 mid; uniform float r, w, k; void main() { vec2 d = gl_FragCoord.xy - mid; float l = max(1e-4, length(d)), half_ = w / 2.0, ring = r - half_, t = (l - ring) / half_;
    if (abs(t) < 1.0) { t -= (sqrt(1.0 - t * t) + 2.0) * tan(asin(t) - asin(t / k)); made = at(a, mid + d / l * (ring + half_ * t)); } else made = at(a, gl_FragCoord.xy); }`,
  posterize: `uniform float k; void main() { vec4 v = un(at(a, gl_FragCoord.xy)); v.rgb = clamp(floor(v.rgb * (k - 1.0) + 0.5) / (k - 1.0), 0.0, 1.0); made = re(v); }`,
  mono: `uniform float k; void main() { vec4 v = un(at(a, gl_FragCoord.xy)); float l = dot(v.rgb, vec3(0.2126, 0.7152, 0.0722)); vec3 c = vec3(0.95, 0.93, 0.9); v.rgb = mix(v.rgb, l < 0.5 ? 2.0 * l * c : 1.0 - 2.0 * (1.0 - l) * (1.0 - c), k); made = re(v); }`,
  invert: `void main() { vec4 v = un(at(a, gl_FragCoord.xy)); made = re(vec4(1.0 - v.rgb, v.a)); }`,
  edges: `uniform float k; void main() { vec2 p = gl_FragCoord.xy; vec4 v = at(a, p); vec3 e = (abs(v.rgb - in_(a, p + 1.0).rgb) + abs(in_(a, p + vec2(1, 0)).rgb - in_(a, p + vec2(0, 1)).rgb)) * k; made = vec4(min(e, 1.0) * v.a + v.rgb * (1.0 - v.a), v.a); }`,
  motion: `uniform vec2 way; void main() { vec4 v = vec4(0.0); float all = 0.0; for (int i = -48; i <= 48; i++) { float x = float(i) / 16.0, w = exp(-0.5 * x * x); v += in_(a, gl_FragCoord.xy + way * x) * w; all += w; } made = v / all; }`,
  halo: `uniform vec3 k; vec4 over(vec4 top, vec4 under, float f) { vec4 t = un(top), u = un(under); t.rgb *= f; t.a *= min(1.0, f); return vec4(t.rgb * t.a * (1.0 - u.a) + u.rgb * u.a * (1.0 - t.a) + t.a * u.a * min(vec3(1.0), t.rgb + u.rgb), t.a + u.a - t.a * u.a); }
    void main() { vec2 p = gl_FragCoord.xy; made = over(at(c, p), over(at(b, p), over(at(a, p), vec4(0.0), k.x), k.y), k.z); }`,
  cube: `uniform highp sampler3D table; uniform float n, k; void main() { vec4 v = un(at(a, gl_FragCoord.xy)); vec3 q = clamp(v.rgb, 0.0, 1.0) * (n - 1.0), f = fract(q); ivec3 o = ivec3(q), m = ivec3(int(n) - 1); vec4 s = vec4(0.0);
    for (int i = 0; i < 8; i++) { ivec3 e = ivec3(i & 1, (i >> 1) & 1, i >> 2); vec3 w = mix(1.0 - f, f, vec3(e)); s += texelFetch(table, min(o + e, m), 0) * w.x * w.y * w.z; } made = mix(re(v), s * v.a, k); }`,
};

/** Ways to get pictures to the card and back, best first. Without a proper graphics chip Windows can hand back an empty picture and
 *  say nothing, so the ways are tried with known colours, once. The last one copies every point itself. */
export const WAYS = [{ deep: true, copied: false }, { deep: false, copied: false }, { deep: false, copied: true }];
let best = null;
function works(way) {
  let card = null;
  try {
    card = new Card(way);
    // Small sheets are kept in memory and large ones on the card, and either can go wrong.
    return [[320, 180, true], [1280, 720, false]].every(([w, h, willReadFrequently]) => {
      const [a, b] = [0, 1].map(() => new OffscreenCanvas(w, h).getContext('2d', { colorSpace: 'srgb', colorType: 'float16', willReadFrequently }));
      a.fillStyle = '#ff2000'; a.fillRect(0, 0, w, h / 2); a.fillStyle = '#0080ff'; a.fillRect(0, h / 2, w, h / 2);
      b.drawImage(card.effect('invert', [a.canvas]), 0, 0);
      return [[0.25, [0, 223, 255, 255]], [0.75, [255, 127, 0, 255]]].every(([y, c]) => { const d = b.getImageData(w >> 1, Math.floor(h * y), 1, 1).data; return c.every((v, i) => Math.abs(d[i] - v) < 5); });
    });
  } catch { return false; } finally { card?.close(); }
}
function bestWay() {
  if (best) return best;
  best = WAYS.find(works) ?? WAYS.at(-1);
  if (best !== WAYS[0]) console.info(`effects: drawn in way ${WAYS.indexOf(best) + 1} of ${WAYS.length}, as this graphics card gives back empty pictures otherwise`);
  return best;
}

/** The graphics card: takes canvases, gives a canvas of its own, which the next call draws over. */
export class Card {
  constructor(way = bestWay()) { this.way = way; this.programs = new Map(); this.tables = new Map(); this.#open(); }
  #open() {
    this.canvas = new OffscreenCanvas(2, 2);
    const gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new EditError('this PC has no graphics card for effects and shaders');
    this.gl = gl; this.programs.clear(); this.tables.clear(); this.textures = [];
    this.deep = this.way.deep && (!!gl.getExtension('EXT_color_buffer_half_float') || !!gl.getExtension('EXT_color_buffer_float'));
    gl.disable(gl.BLEND); gl.disable(gl.DITHER);
    this.most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  }
  resize(w, h) {
    const gl = this.gl;
    if (gl.isContextLost()) { this.#open(); return this.resize(w, h); }
    if (w > this.most || h > this.most) throw new EditError('that is larger than the graphics card can draw');
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w; this.canvas.height = h;
      // Finer steps between colours, where the browser has them.
      if (this.deep && gl.drawingBufferStorage) { try { gl.drawingBufferStorage(gl.RGBA16F, w, h); } catch { /* eight bits, then */ } }
    }
    gl.viewport(0, 0, w, h);
  }
  program(key, fragment, fail) {
    let p = this.programs.get(key);
    if (p) return p;
    const gl = this.gl, make = (type, text) => {
      const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s) ?? ''; gl.deleteShader(s); throw fail ? fail(log) : new EditError(`an effect cannot be drawn here: ${log.slice(0, 200)}`); }
      return s;
    };
    const f = make(gl.FRAGMENT_SHADER, fragment), v = make(gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0, 1); }');
    p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.deleteShader(v); gl.deleteShader(f);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { const log = gl.getProgramInfoLog(p) ?? ''; gl.deleteProgram(p); throw fail ? fail(log) : new EditError(`an effect cannot be drawn here: ${log.slice(0, 200)}`); }
    p.places = new Map();
    if (this.programs.size > 80) { for (const q of this.programs.values()) gl.deleteProgram(q); this.programs.clear(); }
    this.programs.set(key, p);
    return p;
  }
  /** Numbers and lists of 2, 3, 4 or 9 numbers. */
  use(p, values) {
    const gl = this.gl;
    gl.useProgram(p);
    for (const [k, v] of Object.entries(values)) {
      if (!p.places.has(k)) p.places.set(k, gl.getUniformLocation(p, k));
      const at = p.places.get(k);
      if (at === null) continue;
      if (typeof v === 'number') gl.uniform1f(at, v); else if (v.length === 9) gl.uniformMatrix3fv(at, true, v); else gl[`uniform${v.length}fv`](at, v);
    }
  }
  draw() {
    const gl = this.gl;
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost()) throw new EditError('the graphics card stopped; the effect or shader may ask too much of it');
    return this.way.copied ? this.#copy() : this.canvas;
  }
  /** The picture read out of the card point by point. It comes bottom row first and multiplied by its opacity. */
  #copy() {
    const gl = this.gl, w = this.canvas.width, h = this.canvas.height, from = new Uint8Array(w * h * 4), to = new ImageData(w, h), d = to.data;
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, from);
    for (let y = 0, k = 0; y < h; y++) for (let x = 0, j = (h - 1 - y) * w * 4; x < w; x++, j += 4, k += 4) {
      const a = from[j + 3], m = a ? 255 / a : 0;
      d[k] = from[j] * m; d[k + 1] = from[j + 1] * m; d[k + 2] = from[j + 2] * m; d[k + 3] = a;
    }
    this.flat ??= new OffscreenCanvas(2, 2).getContext('2d', { willReadFrequently: true });
    if (this.flat.canvas.width !== w || this.flat.canvas.height !== h) { this.flat.canvas.width = w; this.flat.canvas.height = h; }
    this.flat.putImageData(to, 0, 0);
    return this.flat.canvas;
  }
  #run(name, sources, values, w = sources[0].width, h = sources[0].height) {
    const gl = this.gl;
    this.resize(w, h);
    const p = this.program(name, HEAD + FX[name]);
    this.use(p, { size: [w, h], ...values });
    sources.forEach((s, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      if (!this.textures[i]) {
        this.textures[i] = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      } else gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (this.way.copied) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.getContext('2d').getImageData(0, 0, s.width, s.height));
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, s);
      gl.uniform1i(gl.getUniformLocation(p, 'abc'[i]), i);
    });
    return p;
  }
  effect(name, sources, values = {}) { this.#run(name, sources, values); return this.draw(); }
  /** A blur along a line, `sigma` pixels wide; the angle counts up from the right. */
  motion(i, sigma, angle) { return this.effect('motion', [i], { way: [Math.cos(angle) * sigma, Math.sin(angle) * sigma] }); }
  halo(blurred, strengths) { return this.effect('halo', blurred, { k: strengths }); }
  /** Colours looked up in a table of n by n by n, red first, each red, green, blue and opacity, multiplied. */
  cube(i, n, data, amount, key) {
    const gl = this.gl, p = this.#run('cube', [i], { n, k: amount });
    let t = this.tables.get(key);
    gl.activeTexture(gl.TEXTURE3);
    if (!t) {
      if (this.tables.size > 20) { for (const x of this.tables.values()) gl.deleteTexture(x); this.tables.clear(); }
      t = gl.createTexture(); this.tables.set(key, t); gl.bindTexture(gl.TEXTURE_3D, t);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA32F, n, n, n, 0, gl.RGBA, gl.FLOAT, data);
    } else gl.bindTexture(gl.TEXTURE_3D, t);
    gl.uniform1i(gl.getUniformLocation(p, 'table'), 3);
    return this.draw();
  }
  blurred(i, sigma) {
    this.soft ??= new OffscreenCanvas(2, 2);
    this.soft.width = i.width; this.soft.height = i.height;
    const c = this.soft.getContext('2d', { colorType: 'float16' });
    c.filter = `blur(${sigma}px)`; c.drawImage(i, 0, 0); c.filter = 'none';
    return this.soft;
  }
  close() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

// How the Mac turns a picture warmer or cooler, for a light of 4000 to 9000 kelvin in steps of 500.
const WARMTH = [
  [0.8783, -0.1771, -0.0469, 0.0131, 1.06, -0.0398, 0.0188, 0.0625, 1.7767], [0.9122, -0.1231, -0.0311, 0.0092, 1.0389, -0.0255, 0.0122, 0.0403, 1.499], [0.9404, -0.0811, -0.0199, 0.006, 1.0239, -0.016, 0.0077, 0.0254, 1.3125],
  [0.9635, -0.0486, -0.0115, 0.0036, 1.0136, -0.009, 0.0044, 0.0144, 1.1764], [0.9831, -0.0221, -0.0051, 0.0017, 1.0059, -0.0039, 0.0019, 0.0062, 1.0764], [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [1.0142, 0.0178, 0.0041, -0.0013, 0.9958, 0.0031, -0.0015, -0.005, 0.9391], [1.0266, 0.0329, 0.0075, -0.0025, 0.9926, 0.0057, -0.0028, -0.0091, 0.89], [1.0379, 0.0466, 0.0103, -0.0035, 0.9897, 0.0077, -0.0039, -0.0124, 0.8504],
  [1.047, 0.0569, 0.0127, -0.0043, 0.9882, 0.0095, -0.0047, -0.0153, 0.8165], [1.0553, 0.0662, 0.0147, -0.005, 0.9868, 0.011, -0.0055, -0.0177, 0.7882],
];
/** Nine numbers, row by row, for a warmth of -1 to 1. */
export function warmth(w) { const x = (Math.max(-1, Math.min(1, w)) + 1) * 5, i = Math.min(9, Math.floor(x)); return WARMTH[i].map((v, k) => v + (WARMTH[i + 1][k] - v) * (x - i)); }

export const Effects2D = {
  names: ['grade', 'bloom', 'pixels', 'halftone', 'grain', 'vignette', 'split', 'rays', 'bulge', 'twirl', 'ripple', 'posterize', 'mono', 'invert', 'edges'],
  /** `e` is {"kind", ...}; `s` turns the script's pixels into the sheet's. Gives the canvas itself when there is nothing to do. */
  apply(e, i, s, gl) {
    const w = i.width, h = i.height, mid = [w / 2, h / 2], a = number(e, 'amount', 0.5, 0, 10), t = number(e, 't', 0), kind = words(e, 'kind'), spot = [w * number(e, 'x', 0.5), h * (1 - number(e, 'y', 0.5))], wrapped = (v, n) => Math.trunc((v * n[0]) % n[1]);
    const go = (values, more = []) => gl.effect(kind, [i, ...more], values), some = (v) => Math.max(1e-3, v);
    switch (kind) {
      case 'grade': return go({ how: [number(e, 'saturation', 1, 0, 4), number(e, 'contrast', 1, 0, 4), number(e, 'brightness', 0, -1, 1)], warm: warmth(number(e, 'warmth', 0, -1, 1)) });
      case 'bloom': { const r = number(e, 'size', 30) * s; return r > 0.05 ? go({ k: a }, [gl.blurred(i, r)]) : i; }
      case 'pixels': return go({ mid, k: Math.max(1, number(e, 'size', 20) * s) });
      case 'halftone': return go({ mid, k: Math.max(2, number(e, 'size', 8) * s) });
      case 'grain': return go({ k: Math.min(1, a * 0.4), move: [wrapped(t, [7919, 997]), wrapped(t, [6101, 991])] });
      case 'vignette': return go({ mid, r: some(Math.max(w, h) * number(e, 'size', 0.55)), k: Math.min(1, a) });
      case 'split': { const d = number(e, 'size', 8) * s, q = number(e, 'angle', 0) * Math.PI / 180; return go({ move: [Math.cos(q) * d, Math.sin(q) * d] }); }
      case 'rays': return go({ mid: spot, k: Math.max(0, number(e, 'size', 20) * s) });
      case 'bulge': return go({ mid: spot, r: some(number(e, 'size', 300) * s), k: number(e, 'amount', 0.5, -2, 2) });
      case 'twirl': return go({ mid, r: some(number(e, 'size', 400) * s), k: number(e, 'angle', 90) * Math.PI / 180 });
      case 'ripple': return go({ mid: spot, r: Math.max(1, t * number(e, 'speed', 900) * s), w: some(number(e, 'size', 90) * s), k: 1 + a });
      case 'posterize': return go({ k: number(e, 'levels', 5, 2, 64) });
      case 'mono': return go({ k: Math.min(1, a * 2) });
      case 'invert': return go({});
      case 'edges': return go({ k: a * 10 });
      default: return i;
    }
  },
};
