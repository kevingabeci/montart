// Looks and clip edges, drawn on the graphics card. The same code runs in the player and in the export.
// Everything is mixed in linear light and with the colours already multiplied by their see-through part, as Core Image
// does it on the Mac; the numbers below were measured against it. All places are pixels of the film's picture, from the top left.
import { JOINS, LOOK_PRESETS, LOOK_RANGES } from '../core/edl.js';

const VERTEX = `#version 300 es
in vec2 corner; out vec2 uv; void main() { uv = corner; gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 uv; out vec4 o; uniform vec4 R;
#define P (R.xy + uv * R.zw)
vec4 pick(sampler2D t, vec4 r, vec2 p) { vec2 u = (p - r.xy) / r.zw; return any(lessThan(u, vec2(0.0))) || any(greaterThan(u, vec2(1.0))) ? vec4(0.0) : textureLod(t, u, 0.0); }
vec4 held(sampler2D t, vec4 r, vec2 p) { return textureLod(t, clamp((p - r.xy) / r.zw, vec2(0.0), vec2(1.0)), 0.0); }
vec3 toEye(vec3 c) { vec3 a = abs(c); return sign(c) * mix(12.92 * a, 1.055 * pow(max(a, vec3(1e-9)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, a)); }
vec3 toLight(vec3 c) { vec3 a = abs(c); return sign(c) * mix(a / 12.92, pow((a + 0.055) / 1.055, vec3(2.4)), step(0.04045, a)); }
vec4 over(vec4 a, vec4 b) { return a + b * (1.0 - a.a); }
vec3 softLight(vec3 s, vec3 d) {
  vec3 D = mix(((16.0 * d - 12.0) * d + 4.0) * d, sqrt(max(d, vec3(0.0))), step(0.25, d));
  return clamp(mix(d - (1.0 - 2.0 * s) * d * (1.0 - d), d + (2.0 * s - 1.0) * (D - d), step(0.5, s)), 0.0, 1.0);
}
`;
/** Each program by name: what comes after the head. */
const PROGRAMS = {
  // A picture put somewhere: M takes a place in the film to a place in the picture, 0 to 1.
  // Corners, one colour made see-through and a person cut out are done here too.
  place: `uniform sampler2D A, K; uniform mat3 M; uniform vec4 box; uniform float round, alpha, masked, mips; uniform vec2 turn; uniform vec4 key; uniform float keyed;
    vec2 chroma(vec3 c) { return vec2(dot(c, vec3(-0.1687, -0.3313, 0.5)), dot(c, vec3(0.5, -0.4187, -0.0813))); }
    void main() {
      vec2 p = P, u = (M * vec3(p, 1.0)).xy;
      if (any(lessThan(u, vec2(0.0))) || any(greaterThan(u, vec2(1.0)))) { o = vec4(0.0); return; }
      vec4 c = mips > 0.5 ? texture(A, u) : textureLod(A, u, 0.0);
      if (keyed > 0.5) {
        vec3 e = toEye(c.rgb); float near = key.a * 0.45, far = near + 0.1, d = distance(chroma(e), chroma(key.rgb));
        if (d < far * 2.0) {
          if (key.r >= key.g && key.r >= key.b) e.r = min(e.r, (e.g + e.b) / 2.0 + 0.02);
          else if (key.g >= key.b) e.g = min(e.g, (e.b + e.r) / 2.0 + 0.02);
          else e.b = min(e.b, (e.r + e.g) / 2.0 + 0.02);
        }
        c = vec4(toLight(e), c.a * clamp((d - near) / (far - near), 0.0, 1.0));
      }
      if (masked > 0.5) c.a *= texture(K, u).r;
      if (round >= 0.0) {
        vec2 m = box.xy + box.zw / 2.0, q = p - m; q = vec2(q.x * turn.x + q.y * turn.y, q.y * turn.x - q.x * turn.y);
        vec2 e = abs(q) - box.zw / 2.0 + round;
        c.a *= clamp(0.5 - (length(max(e, vec2(0.0))) + min(max(e.x, e.y), 0.0) - round), 0.0, 1.0);
      }
      c.a *= alpha; o = vec4(c.rgb * c.a, c.a);
    }`,
  // One flat shape: a box with round corners, turned.
  shape: `uniform vec4 box; uniform float round, alpha; uniform vec2 turn;
    void main() {
      vec2 q = P - (box.xy + box.zw / 2.0); q = vec2(q.x * turn.x + q.y * turn.y, q.y * turn.x - q.x * turn.y);
      vec2 e = abs(q) - box.zw / 2.0 + round;
      o = vec4(clamp(0.5 - (length(max(e, vec2(0.0))) + min(max(e.x, e.y), 0.0) - round), 0.0, 1.0) * alpha);
    }`,
  copy: `uniform sampler2D A; uniform vec4 a; uniform float clampA; void main() { o = clampA > 0.5 ? held(A, a, P) : pick(A, a, P); }`,
  // One picture over another, moved, made larger around a point and faded.
  over: `uniform sampler2D A, B; uniform vec4 a, b, tint; uniform vec2 shift, about; uniform float scale, alpha, mode;
    void main() {
      vec4 s = pick(A, a, (P - shift - about) / scale + about) * alpha, d = pick(B, b, P); d.rgb += tint.rgb * d.a;
      if (mode < 0.5) { o = over(s, d); return; }
      if (mode > 4.5) { o = s + d; return; }
      vec3 c = s.a > 0.0 ? s.rgb / s.a : vec3(0.0), m, e = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
      if (mode < 1.5) m = c + e - c * e; else if (mode < 2.5) m = c * e;
      else if (mode < 3.5) m = mix(2.0 * c * e, 1.0 - 2.0 * (1.0 - c) * (1.0 - e), step(0.5, e)); else m = softLight(c, e);
      o = vec4(s.rgb * (1.0 - d.a) + d.rgb * (1.0 - s.a) + m * s.a * d.a, s.a + d.a * (1.0 - s.a));
    }`,
  // The first picture where the mask is, the second elsewhere.
  masked: `uniform sampler2D A, B, K; uniform vec4 a, b, k; void main() { o = mix(pick(B, b, P), pick(A, a, P), clamp(pick(K, k, P).r, 0.0, 1.0)); }`,
  blur: `uniform sampler2D A; uniform vec4 a; uniform vec2 step1; uniform float sigma; uniform int n;
    void main() { vec4 c = held(A, a, P); float w = 1.0; for (int i = 1; i <= n; i++) { float g = exp(-float(i * i) / (2.0 * sigma * sigma)); c += g * (held(A, a, P + step1 * float(i)) + held(A, a, P - step1 * float(i))); w += 2.0 * g; } o = c / w; }`,
  half2: `uniform sampler2D A; uniform vec4 a; uniform vec2 d; void main() { o = 0.25 * (held(A, a, P + d) + held(A, a, P - d) + held(A, a, P + vec2(d.x, -d.y)) + held(A, a, P + vec2(-d.x, d.y))); }`,
  grade: `uniform sampler2D A; uniform vec4 a; uniform mat3 warm; uniform float bright, contrast, colour, controls;
    void main() { vec4 c = pick(A, a, P); if (c.a <= 0.0) { o = vec4(0.0); return; } vec3 v = warm * (c.rgb / c.a);
      if (controls > 0.5) { v = toEye(v); v = mix(vec3(dot(v, vec3(0.2126, 0.7152, 0.0722))), v, colour); v = (v - 0.5) * contrast + 0.5 + bright; v = toLight(v); }
      o = vec4(v * c.a, c.a); }`,
  glow: `uniform sampler2D A, B; uniform vec4 a, b; uniform float k; void main() { vec4 h = pick(A, a, P), c = pick(B, b, P); h.rgb *= k; o = vec4(h.rgb + c.rgb - h.rgb * c.rgb, h.a + c.a - h.a * c.a); }`,
  finish: `uniform sampler2D A, N; uniform vec4 a, box; uniform float dark, grain; uniform vec2 at;
    void main() { vec2 p = P; vec4 c = pick(A, a, p); float wide = length(box.zw);
      if (dark > 0.0) { float v = clamp((distance(p, box.xy + box.zw / 2.0) / wide - 0.24) / 0.3, 0.0, 1.0) * dark * 0.85; c = over(vec4(0.0, 0.0, 0.0, v), c); }
      if (grain > 0.0) { vec4 n = textureLod(N, (p / max(1.0, box.w / 720.0) + at) / 1024.0, 0.0); vec3 s = vec3(n.r / max(n.a, 1e-5)); c.rgb = mix(c.rgb, softLight(s, c.rgb), grain * 0.6); }
      o = c; }`,
  dark: `uniform sampler2D A; uniform vec4 a; uniform float k; void main() { o = vec4(0.0, 0.0, 0.0, pick(A, a, P).a * k); }`,
  veil: `uniform sampler2D A; uniform vec4 a; uniform float light, k; void main() { o = over(vec4(vec3(light * k), k), pick(A, a, P)); }`,
  split: `uniform sampler2D A; uniform vec4 a; uniform float d;
    void main() { vec4 r = held(A, a, P - vec2(d, 0.0)), g = held(A, a, P), b = held(A, a, P + vec2(d, 0.0)); o = vec4(r.r, g.g, b.b, g.a); }`,
  // Both pictures of a join.
  join: `uniform sampler2D A, B; uniform vec4 a, b; uniform float e, k; uniform int kind;
    void main() { vec2 p = P, s = R.zw; vec4 black = vec4(0.0, 0.0, 0.0, 1.0);
      if (kind == 1) { o = over(pick(B, b, p - vec2(s.x * (1.0 - e), 0.0)), over(pick(A, a, p + vec2(s.x * e, 0.0)), black)); return; }
      if (kind == 2) { vec4 u = pick(A, a, p + vec2(s.x * 0.25 * e, 0.0)); u.rgb -= 0.25 * e * u.a; o = over(pick(B, b, p - vec2(s.x * (1.0 - e), 0.0)), over(u, black)); return; }
      vec4 x = pick(A, a, p), y = pick(B, b, p);
      if (kind == 3) { float at = s.x * e * 1.06, w = s.x * 0.03; o = mix(y, x, clamp((p.x - at + w) / w, 0.0, 1.0)); return; }
      if (kind == 4) { float r = length(s) / 2.0 * 1.05 * e, r0 = max(0.0, r - s.y * 0.02), r1 = max(0.01, r); o = mix(y, x, clamp((distance(p, s / 2.0) - r0) / max(1e-4, r1 - r0), 0.0, 1.0)); return; }
      if (kind == 5) { float w = s.x * 0.25, u = (e * (s.x + w) - p.x) / w; vec4 m = mix(x, y, clamp(u, 0.0, 1.0)); o = mix(m, vec4(1.0), 0.35 * max(0.0, 1.0 - abs(2.0 * u - 1.0))); return; }
      if (kind == 6) {
        float w = s.x * 0.08, far = length(s) / 2.0, r = distance(p, s / 2.0), x1 = r - (e * (far + 2.27 * w) - 1.13 * w), n = abs(x1) / w;
        float d = n < 0.41 ? sin(1.5708 * n / 0.41) : n < 1.09 ? pow(cos(1.5708 * (n - 0.41) / 0.68), 2.0) : 0.0;
        vec2 q = p + (r > 0.0 ? (p - s / 2.0) / r : vec2(0.0)) * (x1 < 0.0 ? 1.0 : -1.0) * d * 40.0;
        o = mix(pick(A, a, q), pick(B, b, q), smoothstep(-0.375, 0.375, -x1 / w)); return;
      }
      o = mix(x, y, e);
      if (kind == 7) o = over(vec4((1.0 - abs(2.0 * k - 1.0)) * 0.9), o);
    }`,
  tiles: `uniform sampler2D A; uniform vec4 a; uniform float s; uniform vec2 c;
    void main() { vec2 q = floor((P - c) / s) * s + c; vec4 t = vec4(0.0); for (int y = 0; y < 6; y++) for (int x = 0; x < 6; x++) t += held(A, a, q + (vec2(x, y) + 0.5) / 6.0 * s); o = t / 36.0; }`,
  spot: `uniform sampler2D A, K; uniform vec4 a, k; uniform float dark; void main() { vec4 c = pick(A, a, P); o = over(vec4(0.0, 0.0, 0.0, dark * (1.0 - pick(K, k, P).a)), c); }`,
  // To the values a screen or a file wants.
  show: `uniform sampler2D A; uniform vec4 a; uniform float flip; void main() { vec2 u = vec2(uv.x, mix(uv.y, 1.0 - uv.y, flip)); vec4 c = pick(A, a, R.xy + u * R.zw); vec3 v = c.a > 0.0 ? c.rgb / c.a : vec3(0.0); o = vec4(clamp(toEye(v) * c.a, 0.0, 1.0), clamp(c.a, 0.0, 1.0)); }`,
};

/** What warmth does to red, green and blue, from -1 to 1 in steps of 0.2, as Core Image does it. */
const WARMTH = [
  [0.8783, 0.0131, 0.0188, -0.1771, 1.0600, 0.0625, -0.0469, -0.0398, 1.7767], [0.9122, 0.0092, 0.0122, -0.1231, 1.0389, 0.0403, -0.0311, -0.0255, 1.4990],
  [0.9404, 0.0060, 0.0077, -0.0811, 1.0239, 0.0254, -0.0199, -0.0160, 1.3125], [0.9635, 0.0036, 0.0044, -0.0486, 1.0136, 0.0144, -0.0115, -0.0090, 1.1764],
  [0.9831, 0.0017, 0.0019, -0.0221, 1.0059, 0.0062, -0.0051, -0.0039, 1.0764], [1, 0, 0, 0, 1, 0, 0, 0, 1],
  [1.0142, -0.0013, -0.0015, 0.0178, 0.9958, -0.0050, 0.0041, 0.0031, 0.9391], [1.0266, -0.0025, -0.0028, 0.0329, 0.9926, -0.0091, 0.0075, 0.0057, 0.8900],
  [1.0379, -0.0035, -0.0039, 0.0466, 0.9897, -0.0124, 0.0103, 0.0077, 0.8504], [1.0470, -0.0043, -0.0047, 0.0569, 0.9882, -0.0153, 0.0127, 0.0095, 0.8165],
  [1.0553, -0.0050, -0.0055, 0.0662, 0.9868, -0.0177, 0.0147, 0.0110, 0.7882]];
export function warmthMatrix(w) {
  const at = (Math.max(-1, Math.min(1, w)) + 1) * 5, i = Math.min(9, Math.floor(at)), k = at - i;
  return WARMTH[i].map((v, n) => v + (WARMTH[i + 1][n] - v) * k);
}

/** The part of two rectangles that both cover, never empty. */
export const common = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.max(1, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(1, Math.min(a.y + a.h, b.y + b.h) - y) }; };
/** Whole pixels. */
export const whole = r => { const x = Math.round(r.x), y = Math.round(r.y); return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) }; };

/**
 * The graphics card. A picture here is { tex, rect, box }: `rect` is the part of the film it holds, `box` how large the whole of it is.
 * Pictures made with `run` belong to the frame being drawn and are used again after `done`.
 */
export class Brush {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('this PC cannot draw the film: its graphics driver has no WebGL 2');
    this.canvas.addEventListener?.('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener?.('webglcontextrestored', () => { this.setUp(); this.lost = false; this.onRestored?.(); });
    this.setUp();
  }
  setUp() {
    const gl = this.gl;
    const deep = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    this.kinds = deep ? { internal: gl.RGBA16F, type: gl.HALF_FLOAT } : { internal: gl.SRGB8_ALPHA8, type: gl.UNSIGNED_BYTE };
    this.max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.programs = new Map(); this.free = new Map(); this.used = []; this.noise = null;
    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND); gl.disable(gl.DITHER);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.white = this.texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.black = this.texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }
  texture(mips = false, wrap = this.gl.CLAMP_TO_EDGE) {
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return t;
  }
  /** Puts a video, canvas, bitmap or { data, width, height } of plain RGBA into a texture, its first row at the top. `mips` for what is shown much smaller. */
  upload(source, into = null, { mips = false, plain = false } = {}) {
    const gl = this.gl, w = source.videoWidth ?? source.displayWidth ?? source.width, h = source.videoHeight ?? source.displayHeight ?? source.height;
    if (!(w > 0 && h > 0)) return null;
    let t = into && into.mips === mips ? into : null;
    if (into && !t) gl.deleteTexture(into.tex);
    t ??= { tex: this.texture(mips), mips };
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const inside = plain ? gl.RGBA8 : gl.SRGB8_ALPHA8;
    if (ArrayBuffer.isView(source.data)) gl.texImage2D(gl.TEXTURE_2D, 0, inside, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data instanceof Uint8Array ? source.data : new Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength));
    else gl.texImage2D(gl.TEXTURE_2D, 0, inside, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    t.w = w; t.h = h;
    return t;
  }
  drop(t) { if (t) this.gl.deleteTexture(t.tex); }

  program(name) {
    let p = this.programs.get(name);
    if (p) return p;
    const gl = this.gl, made = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, HEAD + PROGRAMS[name]]]) {
      const s = gl.createShader(kind); gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`the effect ${name} could not be prepared: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(made, s);
    }
    gl.bindAttribLocation(made, 0, 'corner'); gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`the effect ${name} could not be prepared: ${gl.getProgramInfoLog(made)}`);
    const at = new Map(), count = gl.isContextLost() ? 0 : gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) { const u = gl.getActiveUniform(made, i); at.set(u.name, { at: gl.getUniformLocation(made, u.name), type: u.type }); }
    p = { made, at }; this.programs.set(name, p);
    return p;
  }

  target(w, h, exact = null) {
    const key = `${w} ${h} ${exact ?? ''}`, list = this.free.get(key);
    let t = list?.pop();
    if (!t) {
      const gl = this.gl;
      t = { tex: this.texture(), frame: gl.createFramebuffer(), key, w, h };
      const { internal, type } = exact ? { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE } : this.kinds;
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, gl.RGBA, type, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    }
    this.used.push(t);
    return t;
  }
  /** Draws one program over `rect`. In `values` a picture sets its texture and, under the same letter made small, its place. */
  run(name, rect, values, { box = rect, onto = null, detail = 1 } = {}) {
    const gl = this.gl, p = this.program(name);
    const r = whole(rect), w = Math.min(this.max, Math.max(1, Math.round(r.w * detail))), h = Math.min(this.max, Math.max(1, Math.round(r.h * detail)));
    const t = onto === 'canvas' ? null : this.target(w, h, onto);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.frame : null);
    gl.viewport(0, 0, t ? w : this.canvas.width, t ? h : this.canvas.height);
    gl.useProgram(p.made); gl.bindVertexArray(this.quad);
    let unit = 0;
    const set = (k, v) => {
      const u = p.at.get(k); if (!u) return;
      switch (u.type) {
        case gl.SAMPLER_2D: gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v); gl.uniform1i(u.at, unit++); break;
        case gl.FLOAT: gl.uniform1f(u.at, v); break;
        case gl.INT: gl.uniform1i(u.at, v); break;
        case gl.FLOAT_VEC2: gl.uniform2f(u.at, ...v); break;
        case gl.FLOAT_VEC4: gl.uniform4f(u.at, ...v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.at, false, v); break;
      }
    };
    set('R', [r.x, r.y, r.w, r.h]);
    for (const [k, v] of Object.entries(values)) {
      if (v?.tex) { set(k, v.tex); if (v.rect && k !== k.toLowerCase()) set(k.toLowerCase(), [v.rect.x, v.rect.y, v.rect.w, v.rect.h]); }
      else if (v && typeof v === 'object' && 'w' in v) set(k, [v.x, v.y, v.w, v.h]);
      else set(k, v);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return t ? { tex: t.tex, frame: t.frame, w, h, rect: r, box } : null;
  }
  /** The frame is drawn: its pictures may be used for the next. */
  done() {
    for (const t of this.used) { const l = this.free.get(t.key) ?? []; this.free.delete(t.key); this.free.set(t.key, l); l.push(t); }
    this.used = [];
    // Sizes not used for a while make room.
    while (this.free.size > 40) { const [k, l] = this.free.entries().next().value; this.free.delete(k); for (const t of l) { this.gl.deleteFramebuffer(t.frame); this.gl.deleteTexture(t.tex); } }
  }
  /** What was drawn, as RGBA rows from the top. */
  read(image) {
    const gl = this.gl, out = new Uint8Array(image.w * image.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, image.frame);
    gl.readPixels(0, 0, image.w, image.h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }
  grains() {
    if (this.noise) return this.noise;
    const n = 1024, d = new Uint32Array(n * n);
    let s = 0x9e3779b9;
    for (let i = 0; i < d.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = s; }
    const gl = this.gl, tex = this.texture(false, gl.REPEAT);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(d.buffer));
    return this.noise = tex;
  }
  close() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

/** One value of a look: the single value, else the preset's, else what changes nothing. */
export const lookValue = (l, k) => l.values?.[k] ?? l[k] ?? (l.preset ? LOOK_PRESETS[l.preset]?.[k] : undefined) ?? LOOK_RANGES[k]?.rest ?? 0;

export const Effects = {
  look(b, l, image, frame) {
    const box = image.box, rect = image.rect, keep = { box };
    let out = image;
    const warmth = lookValue(l, 'warmth'), bright = lookValue(l, 'brightness'), contrast = lookValue(l, 'contrast'), colour = lookValue(l, 'saturation');
    // On the values the eye sees; on linear light the same contrast would crush every dark colour.
    const controls = bright !== 0 || contrast !== 1 || colour !== 1;
    if (warmth !== 0 || controls) out = b.run('grade', rect, { A: out, warm: warmthMatrix(warmth), bright, contrast, colour, controls: controls ? 1 : 0 }, keep);
    const blur = lookValue(l, 'blur'), glow = lookValue(l, 'glow'), dark = lookValue(l, 'vignette'), grain = lookValue(l, 'grain');
    if (blur > 0) out = Effects.soft(b, out, blur * box.w * 0.03);
    if (glow > 0) out = b.run('glow', rect, { A: Effects.soft(b, out, box.w * 0.02), B: out, k: glow * 0.6 }, keep);
    // Another part of the same noise each frame, so it lives.
    if (dark > 0 || grain > 0) out = b.run('finish', rect, { A: out, N: grain > 0 ? b.grains() : b.white, box, dark, grain, at: [frame * 97 % 1000, frame * 57 % 1000] }, keep);
    return out;
  },

  /** The first and last frames of a clip. `k` is 1 at the cut and 0 once the effect is over. */
  edges(b, p, image, f, size) {
    const half = Math.max(1, Math.trunc((p.end - p.at) / 2));
    let out = image;
    const enter = p.clip.enter, leave = p.clip.leave;
    if (enter && !JOINS.includes(enter.type)) { const d = Math.min(enter.dur, half), i = f - p.at; if (i < d) out = Effects.edge(b, enter.type, out, 1 - i / d, size, true); }
    if (leave) { const d = Math.min(leave.dur, half), i = p.end - 1 - f; if (i < d) out = Effects.edge(b, leave.type, out, 1 - i / d, size, false); }
    return out;
  },
  /** True while an edge needs what lies beside the picture. */
  wide(p, f) {
    const half = Math.max(1, Math.trunc((p.end - p.at) / 2)), moves = t => t && !['black', 'white'].includes(t.type) && !JOINS.includes(t.type);
    return (moves(p.clip.enter) && f - p.at < Math.min(p.clip.enter.dur, half)) || (moves(p.clip.leave) && p.end - 1 - f < Math.min(p.clip.leave.dur, half));
  },

  edge(b, type, image, k, size, entering) {
    const box = image.box, all = { x: 0, y: 0, w: size.width, h: size.height }, pull = k * k, keep = { box };
    switch (type) {
      case 'black': case 'white': return b.run('veil', all, { A: image, light: type === 'white' ? 1 : 0, k });
      case 'blur': return Effects.soft(b, image, k * box.w * 0.04);
      case 'zoom': {
        const big = b.run('over', image.rect, { A: image, B: b.white, b: { x: -9e6, y: 0, w: 1, h: 1 }, scale: 1 + 0.7 * pull, about: [box.x + box.w / 2, box.y + box.h / 2], shift: [0, 0], alpha: 1, tint: [0, 0, 0, 0], mode: 0 }, keep);
        return Effects.soft(b, big, pull * box.w * 0.012);
      }
      case 'left': case 'right': {
        // Moves that way through the cut: in from the other side, out on this one.
        const way = (type === 'left' ? -1 : 1) * (entering ? -1 : 1), streak = Effects.soft(b, image, pull * box.w * 0.03, true), by = Math.round(way * pull * size.width);
        return { ...streak, rect: { ...streak.rect, x: streak.rect.x + by }, box: { ...box, x: box.x + by } };
      }
      case 'glitch': return b.run('split', image.rect, { A: image, d: k * box.w * 0.02 * (Math.trunc(k * 1000) % 2 === 0 ? 1 : -1) }, keep);
      default: return image;
    }
  },

  /** Both pictures of a join. `k` goes from 0, all of the clip before, to 1. */
  join(b, type, from, to, k, size) {
    const kinds = { push: 1, slide: 2, wipe: 3, iris: 4, swipe: 5, ripple: 6, flash: 7 };
    return b.run('join', { x: 0, y: 0, w: size.width, h: size.height }, { A: from, B: to, e: k * k * (3 - 2 * k), k, kind: kinds[type] ?? 0 });
  },

  /** Blurred, with its edge pixels going on outside. Large blurs are made on a smaller copy. `flat` only from side to side. */
  soft(b, image, radius, flat = false) {
    if (radius < 0.3) return image;
    const rect = image.rect, box = image.box;
    if (flat) { const s = Math.max(1, radius / 12); return b.run('blur', rect, { A: image, step1: [s, 0], sigma: radius / s, n: Math.ceil(3 * radius / s) }, { box }); }
    let small = image, detail = 1, sx = radius, w = rect.w, h = rect.h;
    while (sx > 5 && w > 8 && h > 8) {
      const d = detail / 2;
      small = b.run('half2', rect, { A: small, d: [0.5 / detail, 0.5 / detail] }, { box, detail: d });
      detail = d; sx /= 2; w /= 2; h /= 2;
    }
    // Making it small already softened it by a little.
    const own = detail < 1 ? Math.sqrt(Math.max(0.1, sx * sx - 0.33)) : sx, n = Math.min(24, Math.ceil(own * 3));
    small = b.run('blur', rect, { A: small, step1: [1 / detail, 0], sigma: own, n }, { box, detail });
    small = b.run('blur', rect, { A: small, step1: [0, 1 / detail], sigma: own, n }, { box, detail });
    return detail < 1 ? b.run('copy', rect, { A: small, clampA: 1 }, { box }) : small;
  },
};
