// 3D shapes, made from what a script asks for. Metres, y up, triangles counter-clockwise seen from outside.
// Every solid is closed; only plane, disc and grid are bare sheets.
import { EditError, Mesh, number, words, flag, vector, numbers } from './parts.js';
import { Marching } from './marching.js';
import { Type } from './type.js';

const PI = Math.PI, { min, max, abs, sin, cos, tan, atan2, sqrt, floor, hypot } = Math;
const MOST = 1_500_000;
const clamp = (x, a, b) => min(b, max(a, x));
const isNum = (v) => typeof v === 'number';
const dbl = (j, k) => isNum(j?.[k]) ? j[k] : undefined;
const list = (v) => Array.isArray(v) ? v : [];
const cut = (s, n) => String(s).slice(0, n);

// Small vectors ------------------------------------------------------------------------------------------------
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = sqrt(dot(a, a)); return l > 1e-20 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0]; };
const dist2 = (a, b) => hypot(a[0] - b[0], a[1] - b[1]);
const norm2 = (a) => { const l = hypot(a[0], a[1]); return [a[0] / l, a[1] / l]; };
const same2 = (a, b) => a[0] === b[0] && a[1] === b[1];

/** A turn as three rows, from [x, y, z, w]. */
function rows(q) {
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
const times = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
const det3 = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
/** The inverse turned over, which is what normals move by. */
function normalMatrix(m, d = det3(m)) {
  const k = 1 / d;
  return [(m[4] * m[8] - m[5] * m[7]) * k, (m[5] * m[6] - m[3] * m[8]) * k, (m[3] * m[7] - m[4] * m[6]) * k,
    (m[2] * m[7] - m[1] * m[8]) * k, (m[0] * m[8] - m[2] * m[6]) * k, (m[1] * m[6] - m[0] * m[7]) * k,
    (m[1] * m[5] - m[2] * m[4]) * k, (m[2] * m[3] - m[0] * m[5]) * k, (m[0] * m[4] - m[1] * m[3]) * k];
}
function qmul(a, b) {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
const about = (angle, axis) => { const s = sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, cos(angle / 2)]; };
/** The shortest turn from straight up to n. */
function fromUp(n) {
  if (n[1] < -0.999999) return [1, 0, 0, 0];
  const q = [n[2], 0, -n[0], 1 + n[1]], l = hypot(...q);
  return q.map((v) => v / l);
}

/** A mesh while it is made: plain lists that can grow. */
class Build {
  constructor() { this.p = []; this.n = []; this.uv = []; this.t = []; this.c = []; }
  static of(m) { const b = new Build(); b.p = Array.from(m.positions); b.n = Array.from(m.normals); b.uv = Array.from(m.uvs); b.t = Array.from(m.triangles); b.c = Array.from(m.colors); return b; }
  get count() { return this.p.length / 3; }
  point(x, y, z, nx, ny, nz, u = 0, v = 0) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v); }
  get bounds() {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], p = this.p;
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < low[k]) low[k] = v; if (v > high[k]) high[k] = v; }
    return { low, high };
  }
  paint(c) { const n = this.count; this.c = new Array(n * 3); for (let i = 0; i < n; i++) { this.c[i * 3] = c[0]; this.c[i * 3 + 1] = c[1]; this.c[i * 3 + 2] = c[2]; } }
  mesh() { return new Mesh({ positions: this.p, normals: this.n, uvs: this.uv, triangles: this.t, colors: this.c }); }
}
const size3 = (b) => sub(b.high, b.low);
const biggest = (b) => { const s = size3(b); return max(s[0], s[1], s[2]); };

function make(kind, given, things) {
  const a = { ...(given && typeof given === 'object' && !Array.isArray(given) ? given : {}) };
  // `mesh.join(a, b)` and `mesh.file('x.obj')` arrive as a list.
  const items = Array.isArray(a.list) ? a.list : undefined;
  let m;
  const segments = (d, lo = 3, hi = 512) => Math.trunc(number(a, 'segments', d, lo, hi));
  const num = (k, d, lo = 0.0001, hi = 10000) => number(a, k, d, lo, hi);
  switch (kind) {
    case 'box': m = box(extent(a, 'size', [1, 1, 1]), dbl(a, 'bevel'), Math.trunc(num('round', 3, 1, 12))); break;
    case 'sphere': m = sphere(num('r', 0.5), segments(64, 8)); break;
    case 'icosphere': m = icosphere(num('r', 0.5), Math.trunc(num('detail', 3, 0, 7)), flag(a, 'faceted')); break;
    case 'capsule': m = capsule(num('r', 0.25), num('h', 1, 0, 10000), segments(48, 6)); break;
    case 'cylinder': { const r = num('r', 0.5), h = num('h', 1); m = frustum(r, r, h, num('bevel', min(r, h / 2) * 0.04, 0, 10000), segments(64)); break; }
    case 'cone': { const r = num('r', 0.5), h = num('h', 1), top = num('top', 0, 0, 10000); m = frustum(r, top, h, num('bevel', min(r, h / 2) * 0.02, 0, 10000), segments(64)); break; }
    case 'torus': {
      const R = num('r', 0.5), t = num('thick', 0.15), n = segments(32, 3, 128);
      const ring = Array.from({ length: n }, (_, i) => { const f = i / n * 2 * PI; return [R + t * cos(f), t * sin(f)]; });
      m = lathe(ring, Math.trunc(num('around', 96, 3, 512)), { closed: true });
      break;
    }
    case 'plane': case 'grid': case 'cloth': m = sheet(a); break;
    case 'disc': { const r = num('r', 0.5), inner = num('inner', 0, 0, 10000); m = lathe([[r, 0], [min(inner, r * 0.999), 0]], segments(64)); break; }
    case 'lathe': {
      const p = points2(a.profile ?? a.points, 2000);
      if (p.length < 2) throw new EditError('mesh.lathe needs profile: [[r, y], ...] with at least two points');
      m = lathe(p.map((q) => [max(0, q[0]), q[1]]), segments(96), { closed: flag(a, 'closed'), crease: num('crease', 35, 0, 180) });
      break;
    }
    case 'extrude': {
      const d = typeof a.d === 'string' ? a.d : typeof a.svg === 'string' ? a.svg : undefined;
      if (d !== undefined) {
        // SVG counts down; the world counts up.
        const shapes = flatten(d, 12).map((r) => r.map((q) => [q[0], -q[1]]));
        m = extrudeFit(shapes, a, num('size', 1));
      } else {
        const shapes = [points2(a.points, 4000), ...list(a.holes).slice(0, 200).map((h) => points2(h, 4000))];
        if (shapes[0].length < 3) throw new EditError('mesh.extrude needs points: [[x, y], ...] or d: an SVG outline');
        m = extrudeFit(shapes, a, dbl(a, 'size'));
      }
      break;
    }
    case 'slab': {
      const s = extent(a, 'size', [1, 0.1, 1]), r = min(num('corner', min(s[0], s[2]) * 0.12, 0, 10000), min(s[0], s[2]) / 2), p = [];
      for (const [cx, cy, from] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]]) {
        for (let i = 0; i <= 10; i++) { const f = (from + i * 9) * PI / 180, k = max(r, 1e-4); p.push([cx * (s[0] / 2 - r) + k * cos(f), cy * (s[2] / 2 - r) + k * sin(f)]); }
      }
      // Cut flat on the floor: the outline is in x and z, the thickness is y.
      m = extrude([tidy(p)], s[1], dbl(a, 'bevel') ?? s[1] * 0.2);
      apply(m, (x, y, z) => [x, z, -y]);
      break;
    }
    case 'text': m = text(a); break;
    case 'tube': m = tube(a, points3(a.path ?? a.points, 4000)); break;
    case 'helix': {
      const r = num('r', 0.4), h = num('h', 1, 0, 10000), turns = num('turns', 4, 0.1, 200);
      const n = Math.trunc(min(3000, max(12, turns * 48)));
      const path = Array.from({ length: n + 1 }, (_, i) => { const k = i / n, f = k * turns * 2 * PI; return [r * sin(f), (k - 0.5) * h, r * cos(f)]; });
      m = tube({ ...a, smooth: false, r: num('thick', 0.06, 0.0001, 100) }, path);
      break;
    }
    case 'gear': {
      const teeth = Math.trunc(num('teeth', 16, 3, 200)), r = num('r', 0.5), tall = num('tooth', r * 0.16, 0, 10000), hole = num('hole', r * 0.25, 0, 10000), p = [];
      for (let i = 0; i < teeth; i++) {
        for (const [k, rr] of [[0, r - tall], [0.18, r], [0.42, r], [0.6, r - tall], [0.8, r - tall]]) {
          const f = (i + k) / teeth * 2 * PI, q = max(rr, r * 0.2);
          p.push([q * cos(f), q * sin(f)]);
        }
      }
      const shapes = [p];
      if (hole > 0) { const h = min(hole, (r - tall) * 0.9); shapes.push(Array.from({ length: 48 }, (_, i) => { const f = i / 48 * 2 * PI; return [h * cos(f), h * sin(f)]; })); }
      const d = num('depth', r * 0.25);
      m = extrude(shapes, d, dbl(a, 'bevel') ?? min(d, tall) * 0.12);
      break;
    }
    case 'terrain': m = terrain(a); break;
    case 'blob': m = blob(a); break;
    case 'file': case 'model': {
      m = file([a.name, a.file, items?.[0], ''].find((v) => typeof v === 'string'), things);
      const s = dbl(a, 'fit');
      if (s > 0) { const b = m.bounds, c = mul(add(b.low, b.high), 0.5), k = s / max(1e-9, biggest(b)); apply(m, (x, y, z) => [(x - c[0]) * k, (y - c[1]) * k, (z - c[2]) * k]); }
      break;
    }
    case 'join': {
      const parts = Array.isArray(a.parts) ? a.parts : flat(items ?? []);
      m = new Build();
      for (const p of parts.slice(0, 2000)) {
        const one = Build.of(mesh(p, things));
        place(one, p);
        append(m, one);
        if (m.t.length / 3 > MOST) throw new EditError('that joined shape has too many triangles');
      }
      break;
    }
    case 'scatter': m = scatter(a, things); break;
    case 'change': case 'bend': case 'twist': case 'taper': case 'noise': {
      const source = a.mesh ?? items?.[0];
      if (source === undefined || source === null) throw new EditError(`mesh.${kind} needs mesh: a shape`);
      m = Build.of(mesh(source, things));
      // `mesh.twist({ mesh: b, angle: 90 })` means the same as `mesh.change({ mesh: b, twist: 90 })`.
      const v = a.angle ?? a.amount;
      if (kind !== 'change' && v !== undefined) a[kind] = v;
      break;
    }
    default: throw new EditError(`there is no 3D shape called ${cut(kind, 40)}`);
  }
  if (!m.t.length) throw new EditError(`mesh.${kind} came out empty`);
  // For a tube, taper is how its radius runs, which is already done.
  if (kind === 'tube' || kind === 'helix') delete a.taper;
  deform(m, a);
  place(m, a);
  if (flag(a, 'foot')) { const y = m.bounds.low[1]; for (let i = 1; i < m.p.length; i += 3) m.p[i] -= y; }
  if (typeof a.color === 'string') m.paint(linear(a.color) ?? [1, 1, 1]);
  if (m.t.length / 3 > MOST) throw new EditError(`mesh.${kind} has too many triangles`);
  for (const v of m.p) if (!(abs(v) < 1e6)) throw new EditError(`mesh.${kind} has points that are not numbers or lie too far away`);
  return m.mesh();
}

// Reading values -----------------------------------------------------------------------------------------------

/** A colour as the script writes it, made linear; null when it is none. */
function linear(j) {
  let c;
  if (Array.isArray(j) && j.length >= 3) c = [0, 1, 2].map((i) => isNum(j[i]) ? j[i] : 0);
  else if (typeof j === 'string') {
    let h = j.replaceAll('#', '');
    if (h.length < 6) h = [...h].map((x) => x + x).join('');
    if (!/^[0-9a-f]{6}/i.test(h)) return null;
    const v = parseInt(h.slice(0, 6), 16);
    c = [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
  } else return null;
  return c.map((x) => { x = clamp(Number.isFinite(x) ? x : 0, 0, 1); return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
}
/** One number for all three, or three of them, each above nothing. */
const extent = (a, k, d) => vector(a, k, d).map((v) => clamp(v, 1e-4, 1e4));
function points2(j, most) {
  const a = list(j);
  if (a.length > most) throw new EditError(`that outline has more than ${most} points`);
  return a.map((v) => {
    if (!Array.isArray(v) || v.length < 2 || !isNum(v[0]) || !isNum(v[1]) || !(abs(v[0]) < 1e6) || !(abs(v[1]) < 1e6)) throw new EditError('a point in an outline is [x, y]');
    return [v[0], v[1]];
  });
}
function points3(j, most) {
  const a = list(j);
  if (a.length > most) throw new EditError(`that path has more than ${most} points`);
  return a.map((v) => {
    if (!Array.isArray(v) || v.length < 3 || ![0, 1, 2].every((i) => isNum(v[i]) && abs(v[i]) < 1e6)) throw new EditError('a point in a path is [x, y, z]');
    return [v[0], v[1], v[2]];
  });
}
const flat = (a) => a.flatMap((v) => Array.isArray(v) ? v : [v]);
/** A shape named by the script: its number, `{ mesh: n }`, or that with a place of its own. */
function mesh(j, things) {
  for (let i = 0; i < 4 && j?.mesh !== undefined; i++) j = j.mesh;
  const i = isNum(j) && Number.isFinite(j) ? Math.round(j) : -1;
  if (!(i >= 0 && i < things.meshes.length)) throw new EditError('that is not a shape made with mesh.*');
  return things.meshes[i];
}

// Moving points ------------------------------------------------------------------------------------------------

/** Degrees about x, then y, then z; or a quaternion [x, y, z, w]. Gives a quaternion. */
function turning(a) {
  const q = numbers(a, 'quat');
  if (q.length === 4) { const l = hypot(...q); return l > 1e-6 && Number.isFinite(l) ? q.map((v) => v / l) : [0, 0, 0, 1]; }
  const d = mul(vector(a, 'turn', [0, 0, 0]), PI / 180);
  return qmul(qmul(about(d[2], [0, 0, 1]), about(d[1], [0, 1, 0])), about(d[0], [1, 0, 0]));
}
/** Place, turn and size as three rows of four: [xx, xy, xz, x, yx, ...]. */
function transform(at, turn, scale) {
  const r = rows(turn), s = scale.map((v) => abs(v) < 1e-5 || !Number.isFinite(v) ? 1e-5 : v);
  return [r[0] * s[0], r[1] * s[1], r[2] * s[2], at[0], r[3] * s[0], r[4] * s[1], r[5] * s[2], at[1], r[6] * s[0], r[7] * s[1], r[8] * s[2], at[2]];
}
const turnOf = (t) => [t[0], t[1], t[2], t[4], t[5], t[6], t[8], t[9], t[10]];
/** Moves a mesh by a place given in rows. */
function shift(m, t) {
  const r = turnOf(t), d = det3(r), n = normalMatrix(r, d), p = m.p, q = m.n;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    p[i] = r[0] * x + r[1] * y + r[2] * z + t[3]; p[i + 1] = r[3] * x + r[4] * y + r[5] * z + t[7]; p[i + 2] = r[6] * x + r[7] * y + r[8] * z + t[11];
    const v = unit(times(n, q[i], q[i + 1], q[i + 2]));
    q[i] = v[0]; q[i + 1] = v[1]; q[i + 2] = v[2];
  }
  if (d < 0) flip(m, false);
}
/** The `at`, `turn` and `scale` of a part. */
function place(m, a) {
  if (typeof a?.color === 'string') { const c = linear(a.color); if (c) m.paint(c); }
  if (!a || typeof a !== 'object' || (a.at === undefined && a.turn === undefined && a.quat === undefined && a.scale === undefined)) return;
  shift(m, transform(vector(a, 'at', [0, 0, 0]), turning(a), vector(a, 'scale', [1, 1, 1])));
}
/** Moves every point by a rule that only asks where it is, so what was joined stays joined; normals follow the rule. */
function apply(m, f) {
  const e = max(1e-5, biggest(m.bounds) * 1e-3), p = m.p, n = m.n;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2], q = f(x, y, z), a = f(x + e, y, z), b = f(x, y + e, z), c = f(x, y, z + e);
    const j = [(a[0] - q[0]) / e, (b[0] - q[0]) / e, (c[0] - q[0]) / e, (a[1] - q[1]) / e, (b[1] - q[1]) / e, (c[1] - q[1]) / e, (a[2] - q[2]) / e, (b[2] - q[2]) / e, (c[2] - q[2]) / e];
    const d = det3(j);
    if (abs(d) > 1e-9) { const v = unit(times(normalMatrix(j, d), n[i], n[i + 1], n[i + 2])); n[i] = v[0]; n[i + 1] = v[1]; n[i + 2] = v[2]; }
    p[i] = q[0]; p[i + 1] = q[1]; p[i + 2] = q[2];
  }
}
function flip(m, normals = true) {
  for (let i = 0; i + 2 < m.t.length; i += 3) { const k = m.t[i + 1]; m.t[i + 1] = m.t[i + 2]; m.t[i + 2] = k; }
  if (normals) for (let i = 0; i < m.n.length; i++) m.n[i] = -m.n[i];
}
function volumeOf(p, t) {
  let v = 0;
  const cx = p[0] ?? 0, cy = p[1] ?? 0, cz = p[2] ?? 0;
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ax = p[a] - cx, ay = p[a + 1] - cy, az = p[a + 2] - cz, bx = p[b] - cx, by = p[b + 1] - cy, bz = p[b + 2] - cz, dx = p[c] - cx, dy = p[c + 1] - cy, dz = p[c + 2] - cz;
    v += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
  }
  return v / 6;
}
const volume = (m) => m instanceof Build ? volumeOf(m.p, m.t) : volumeOf(m.positions, m.triangles);
function append(a, b) {
  const n = a.count, k = b.count;
  if (a.c.length || b.c.length) {
    if (!a.c.length) a.paint([1, 1, 1]);
    if (b.c.length) for (const v of b.c) a.c.push(v); else for (let i = 0; i < k * 3; i++) a.c.push(1);
  }
  for (const v of b.p) a.p.push(v);
  for (const v of b.n) a.n.push(v);
  if (b.uv.length === k * 2) for (const v of b.uv) a.uv.push(v); else for (let i = 0; i < k * 2; i++) a.uv.push(0);
  for (const v of b.t) a.t.push(v + n);
}

// Bend, twist, taper, noise --------------------------------------------------------------------------------------

function deform(m, a) {
  const bend = number(a, 'bend', 0, -720, 720) * PI / 180, twist = number(a, 'twist', 0, -3600, 3600) * PI / 180;
  const t = dbl(a, 'taper'), taper = t === undefined ? undefined : clamp(Number.isFinite(t) ? t : 1, 0, 20), noisy = a.noise;
  let amount = 0, grain = 3, seed = 0;
  if (isNum(noisy)) amount = clamp(noisy, -100, 100);
  else if (noisy && typeof noisy === 'object' && !Array.isArray(noisy)) { amount = number(noisy, 'amount', 0.05, -100, 100); grain = number(noisy, 'scale', 3, 0.01, 1000); seed = number(noisy, 'seed', 0); }
  if (!Number.isFinite(amount)) amount = 0;
  if (bend === 0 && twist === 0 && taper === undefined && amount === 0) return;
  const b = m.bounds, size = size3(b), mid = mul(add(b.high, b.low), 0.5), big = max(...size), low = b.low[1];
  // Enough points to curve: split long edges first.
  // Noise needs points closer than its bumps are wide; a small stone needs only a few.
  const longest = amount !== 0 ? max(big / 96, min(big / 6, 1 / (grain * 8))) : big / 40;
  refine(m, max(longest, 1e-5));
  if (taper !== undefined) apply(m, (x, y, z) => { const k = 1 + (taper - 1) * clamp((y - low) / max(1e-6, size[1]), 0, 1); return [mid[0] + (x - mid[0]) * k, y, mid[2] + (z - mid[2]) * k]; });
  if (twist !== 0) apply(m, (px, y, pz) => { const f = twist * (y - mid[1]) / max(1e-6, size[1]), x = px - mid[0], z = pz - mid[2], c = cos(f), s = sin(f); return [mid[0] + x * c + z * s, y, mid[2] - x * s + z * c]; });
  // A field of pushes through space, so seams cannot part.
  if (amount !== 0) { const o = seed * 7.31; apply(m, (x, y, z) => { const p = pushed(x * grain + o, y * grain + o, z * grain + o, amount * 2); return [x + p[0], y + p[1], z + p[2]]; }); }
  if (bend !== 0) {
    // Bent along its longer side on the floor, curving upwards.
    const along = size[0] >= size[2] ? 0 : 2, radius = max(1e-6, size[along]) / bend;
    apply(m, (x, y, z) => {
      const q = [x, y, z], f = (q[along] - mid[along]) / radius, r = radius - (y - mid[1]);
      q[along] = mid[along] + r * sin(f);
      q[1] = mid[1] + radius - r * cos(f);
      return q;
    });
  }
}
const pushed = (x, y, z, k) => [k * (fbm(x, y, z, 3) - 0.5), k * (fbm(x + 19.1, y + 7.7, z + 3.3, 3) - 0.5), k * (fbm(x + 5.9, y + 31.4, z + 11.8, 3) - 0.5)];
const WIDE = 2 ** 26;
function refine(m, longest) {
  const l2 = longest * longest;
  for (let round = 0; round < 9; round++) {
    if (m.t.length / 3 > 150_000) return;
    const halves = new Map(), out = [], t = m.t, p = m.p, n = m.n, uv = m.uv, c = m.c;
    let split = false;
    const middle = (i, j) => {
      const a = i * 3, b = j * 3, dx = p[a] - p[b], dy = p[a + 1] - p[b + 1], dz = p[a + 2] - p[b + 2];
      if (dx * dx + dy * dy + dz * dz <= l2) return -1;
      const key = min(i, j) * WIDE + max(i, j), had = halves.get(key);
      if (had !== undefined) return had;
      const k = p.length / 3;
      p.push((p[a] + p[b]) / 2, (p[a + 1] + p[b + 1]) / 2, (p[a + 2] + p[b + 2]) / 2);
      n.push(...unit([n[a] + n[b], n[a + 1] + n[b + 1], n[a + 2] + n[b + 2]]));
      uv.push((uv[i * 2] + uv[j * 2]) / 2, (uv[i * 2 + 1] + uv[j * 2 + 1]) / 2);
      if (c.length) c.push((c[a] + c[b]) / 2, (c[a + 1] + c[b + 1]) / 2, (c[a + 2] + c[b + 2]) / 2);
      halves.set(key, k);
      return k;
    };
    for (let i = 0; i + 2 < t.length; i += 3) {
      const v = [t[i], t[i + 1], t[i + 2]], h = [middle(v[0], v[1]), middle(v[1], v[2]), middle(v[2], v[0])];
      const many = (h[0] >= 0) + (h[1] >= 0) + (h[2] >= 0);
      if (many === 0) { out.push(v[0], v[1], v[2]); continue; }
      split = true;
      if (many === 3) out.push(v[0], h[0], h[2], h[0], v[1], h[1], h[2], h[1], v[2], h[0], h[1], h[2]);
      else if (many === 1) { const k = h.findIndex((x) => x >= 0), a = v[k], b = v[(k + 1) % 3], d = v[(k + 2) % 3], x = h[k]; out.push(a, x, d, x, b, d); }
      else { const k = h.findIndex((x) => x < 0), a = v[k], b = v[(k + 1) % 3], d = v[(k + 2) % 3], x = h[(k + 1) % 3], y = h[(k + 2) % 3]; out.push(a, b, x, a, x, y, y, x, d); }
    }
    m.t = out;
    if (!split) return;
  }
}

// Chance that stays ----------------------------------------------------------------------------------------------

function hash(x, y, z) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1440662683)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return Math.fround((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, z) {
  x = clamp(x, -1e6, 1e6); y = clamp(y, -1e6, 1e6); z = clamp(z, -1e6, 1e6);
  const i = floor(x), j = floor(y), k = floor(z);
  let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const row = (b, c) => { const a = hash(i, j + b, k + c); return a + (hash(i + 1, j + b, k + c) - a) * u; };
  const a = row(0, 0), b = row(1, 0), c = row(0, 1), d = row(1, 1), e = a + (b - a) * v, f = c + (d - c) * v;
  return e + (f - e) * w;
}
function fbm(x, y, z, octaves) {
  let sum = 0, k = 0.5, all = 0;
  for (let i = 0; i < octaves; i++) { sum += noise(x, y, z) * k; all += k; x = x * 2.03 + 1.7; y = y * 2.03 + 9.2; z = z * 2.03 + 4.1; k *= 0.5; }
  return sum / all;
}

// Round things ---------------------------------------------------------------------------------------------------

/** A profile of [radius, height] turned round the y axis. Run it from the bottom, out, up and back in. */
function lathe(profile, segments, { closed = false, crease = 35 } = {}) {
  const p = [];
  for (const q of profile) if (!p.length || dist2(p.at(-1), q) > 1e-6) p.push(q);
  if (closed && p.length > 1 && dist2(p[0], p.at(-1)) < 1e-6) p.pop();
  const m = new Build(), n = p.length;
  if (n < 2 || segments < 3 || n * segments >= 1_000_000) return m;
  const faces = closed ? n : n - 1, side = [], length = [0];
  for (let i = 0; i < faces; i++) { const a = p[i], b = p[(i + 1) % n]; side.push(norm2([b[1] - a[1], a[0] - b[0]])); length.push(length[i] + dist2(a, b)); }
  const soft = cos(crease * PI / 180);
  /** The normal at one end of a face: shared with its neighbour unless the profile turns sharply there. */
  const normal = (face, end) => {
    const other = end === 0 ? face - 1 : face + 1;
    let v = side[face];
    if (closed || (other >= 0 && other < faces)) { const o = side[(other + faces) % faces]; if (o[0] * v[0] + o[1] * v[1] >= soft) v = norm2([v[0] + o[0], v[1] + o[1]]); }
    // On the axis a smooth surface looks straight up or down.
    if (p[(face + end) % n][0] < 1e-6 && abs(v[1]) > 0.9) v = [0, v[1] > 0 ? 1 : -1];
    return v;
  };
  const turn = Array.from({ length: segments + 1 }, (_, j) => { const f = (j % segments) / segments * 2 * PI; return [sin(f), cos(f)]; });
  for (let face = 0; face < faces; face++) {
    const base = m.count;
    for (let end = 0; end < 2; end++) {
      const at = p[(face + end) % n], v = normal(face, end), up = length[face + end] / max(1e-9, length[faces]);
      for (let j = 0; j <= segments; j++) { const [s, c] = turn[j]; m.point(at[0] * s, at[1], at[0] * c, v[0] * s, v[1], v[0] * c, j / segments, up); }
    }
    const row = segments + 1;
    for (let j = 0; j < segments; j++) {
      const a = base + j, b = a + 1, c = a + row + 1, d = a + row;
      if (p[face][0] > 1e-6) m.t.push(a, b, c);
      if (p[(face + 1) % n][0] > 1e-6) m.t.push(a, c, d);
    }
  }
  // A profile drawn the other way round would be inside out.
  if ((closed || (p[0][0] < 1e-6 && p[n - 1][0] < 1e-6)) && volume(m) < 0) flip(m);
  return m;
}
const arc = (c, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const f = from + (to - from) * i / n; return [c[0] + r * cos(f), c[1] + r * sin(f)]; });
function sphere(r, n) {
  const p = arc([0, 0], r, -PI / 2, PI / 2, floor(n / 2));
  p[0][0] = 0; p.at(-1)[0] = 0;
  return lathe(p, n);
}
function capsule(r, h, n) {
  const p = [...arc([0, -h / 2], r, -PI / 2, 0, floor(n / 4)), ...arc([0, h / 2], r, 0, PI / 2, floor(n / 4))];
  p[0][0] = 0; p.at(-1)[0] = 0;
  return lathe(p, n);
}
function frustum(r, top, h, bevel, n) {
  const b = max(0, min(bevel, min(r, h / 2) * 0.95, top > 0 ? top * 0.95 : Infinity));
  if (b <= 1e-5) return lathe([[0, -h / 2], [r, -h / 2], [top, h / 2], [0, h / 2]], n, { crease: 20 });
  const p = [[0, -h / 2]];
  // The rounded corners touch both the end and the side, whatever the slope.
  const a = atan2(r - top, h);
  p.push(...arc([r - b * (1 + sin(a)) / cos(a), -h / 2 + b], b, -PI / 2, a, 4));
  if (top > 0) p.push(...arc([top - b * (1 - sin(a)) / cos(a), h / 2 - b], b, a, PI / 2, 4)); else p.push([0, h / 2]);
  p.push([0, h / 2]);
  return lathe(p, n, { crease: 40 });
}
function icosphere(r, detail, faceted = false) {
  const t = (1 + sqrt(5)) / 2;
  const p = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(unit);
  let f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let round = 0; round < min(7, detail); round++) {
    const made = new Map(), out = [];
    const mid = (a, b) => {
      const k = min(a, b) * WIDE + max(a, b), v = made.get(k);
      if (v !== undefined) return v;
      p.push(unit(add(p[a], p[b]))); made.set(k, p.length - 1);
      return p.length - 1;
    };
    for (let i = 0; i < f.length; i += 3) { const a = f[i], b = f[i + 1], c = f[i + 2], x = mid(a, b), y = mid(b, c), z = mid(c, a); out.push(a, x, z, b, y, x, c, z, y, x, y, z); }
    f = out;
  }
  const m = new Build();
  const uv = (v) => [atan2(v[0], v[2]) / (2 * PI) + 0.5, Math.asin(clamp(v[1], -1, 1)) / PI + 0.5];
  if (faceted) {
    for (let i = 0; i < f.length; i += 3) {
      const v = [p[f[i]], p[f[i + 1]], p[f[i + 2]]], n = unit(cross(sub(v[1], v[0]), sub(v[2], v[0])));
      for (const q of v) { m.t.push(m.count); m.point(q[0] * r, q[1] * r, q[2] * r, ...n, ...uv(q)); }
    }
  } else { for (const q of p) m.point(q[0] * r, q[1] * r, q[2] * r, ...q, ...uv(q)); m.t = f; }
  return m;
}

/** A box whose edges are rounded by `bevel`, `round` steps to each edge. */
function box(size, bevel, round) {
  const h = mul(size, 0.5), least = min(...h);
  let b = clamp(bevel === undefined ? least * 0.04 : Number.isFinite(bevel) ? bevel : 0, 0, least);
  if (b < 1e-5) b = 0;
  const inner = h.map((v) => v - b);
  /** Where the grid lines fall along one side: closer on the rounded edges. */
  const stops = (i) => {
    if (b === 0) return [-h[i], h[i]];
    const edge = Array.from({ length: round + 1 }, (_, k) => -inner[i] - b * tan((round - k) / round * PI / 4)), out = [];
    for (const v of [...edge, ...edge.toReversed().map((x) => -x)]) if (!out.length || v - out.at(-1) > 1e-6) out.push(v);
    return out;
  };
  const m = new Build();
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [-1, 1]) {
      // The two other axes, in the order that faces outward.
      const u = sign > 0 ? (axis + 1) % 3 : (axis + 2) % 3, v = sign > 0 ? (axis + 2) % 3 : (axis + 1) % 3;
      const us = stops(u), vs = stops(v), base = m.count;
      for (const y of vs) for (const x of us) {
        let p = [0, 0, 0], n = [0, 0, 0];
        p[axis] = sign * h[axis]; p[u] = x; p[v] = y; n[axis] = sign;
        if (b > 0) { const q = p.map((w, i) => clamp(w, -inner[i], inner[i])); n = unit(sub(p, q)); p = add(q, mul(n, b)); }
        m.point(...p, ...n, (x + h[u]) / (2 * h[u]), (y + h[v]) / (2 * h[v]));
      }
      const row = us.length;
      for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < row - 1; i++) { const a = base + j * row + i; m.t.push(a, a + 1, a + row + 1, a, a + row + 1, a + row); }
    }
  }
  return m;
}

// Sheets and land ------------------------------------------------------------------------------------------------

function twoSides(a, d, low) {
  const s = numbers(a, 'size'), k = dbl(a, 'size');
  const [w, h] = s.length >= 2 ? s : k !== undefined ? [k, k] : [d, d];
  return [clamp(w, low, 1e4), clamp(h, low, 1e4)];
}
function sheet(a) {
  const [w, d] = twoSides(a, 1, 1e-4);
  const n = Math.trunc(number(a, 'segments', a.wave !== undefined || a.drape !== undefined ? 64 : 1, 1, 400)), m = new Build();
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) m.point((i / n - 0.5) * w, 0, (0.5 - j / n) * d, 0, 1, 0, i / n, j / n);
  const row = n + 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * row + i; m.t.push(k, k + 1, k + row + 1, k, k + row + 1, k + row); }
  if (a.wave !== undefined) {
    const o = a.wave, tall = number(o, 'height', 0.08, -100, 100), across = number(o, 'count', 2, 0, 100), phase = number(o, 'phase', 0);
    // A flag: still at its left edge.
    const pin = flag(o, 'pinned', true);
    apply(m, (x, y, z) => { const u = x / w + 0.5; return [x, y + tall * (pin ? max(0, u) : 1) * sin(u * across * 2 * PI - phase * 2 * PI + z / d * 2), z]; });
  }
  // Stood up facing the camera.
  if (words(a, 'face') === 'z') apply(m, (x, y, z) => [x, -z, y]);
  return m;
}

function terrain(a) {
  const [w, d] = twoSides(a, 10, 0.01);
  const n = Math.trunc(number(a, 'segments', 128, 2, 512)), tall = number(a, 'height', 1, 0, 1000), base = number(a, 'base', 0.2, 0.001, 1000);
  const grain = number(a, 'grain', 3, 0.1, 100), seed = number(a, 'seed', 1), octaves = Math.trunc(number(a, 'octaves', 5, 1, 8)), sharp = flag(a, 'ridged');
  const heights = new Float32Array((n + 1) * (n + 1)), row = n + 1, m = new Build();
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    let h = fbm(i / n * grain + seed * 13.7, j / n * grain + seed * 3.1, 0.5, octaves);
    if (sharp) { h = 1 - abs(h * 2 - 1); h *= h; }
    heights[j * row + i] = max(0, (h - 0.2) / 0.6) * tall;
  }
  const at = (i, j) => [(i / n - 0.5) * w, heights[j * row + i], (0.5 - j / n) * d];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = sub(at(min(n, i + 1), j), at(max(0, i - 1), j)), z = sub(at(i, min(n, j + 1)), at(i, max(0, j - 1)));
    m.point(...at(i, j), ...unit(cross(x, z)), i / n, j / n);
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * row + i; m.t.push(k, k + 1, k + row + 1, k, k + row + 1, k + row); }
  // Sides and a floor, so that it is a solid block.
  const rim = [], low = -base;
  for (let i = 0; i < n; i++) rim.push(at(i, 0));
  for (let j = 0; j < n; j++) rim.push(at(n, j));
  for (let i = 0; i < n; i++) rim.push(at(n - i, n));
  for (let j = 0; j < n; j++) rim.push(at(0, n - j));
  rim.forEach((p, k) => {
    const q = rim[(k + 1) % rim.length], e = sub(q, p), side = unit([-e[2], 0, e[0]]), i = m.count;
    m.point(...p, ...side); m.point(...q, ...side); m.point(q[0], low, q[2], ...side); m.point(p[0], low, p[2], ...side);
    m.t.push(i, i + 2, i + 1, i, i + 3, i + 2);
  });
  const c = m.count;
  m.point(0, low, 0, 0, -1, 0);
  for (const p of rim) m.point(p[0], low, p[2], 0, -1, 0);
  for (let k = 0; k < rim.length; k++) m.t.push(c, c + 1 + (k + 1) % rim.length, c + 1 + k);
  return m;
}

// Cut outlines ---------------------------------------------------------------------------------------------------

/** The corners of every part of an SVG outline, curves cut into `steps` straight pieces. (A canvas path cannot be asked for its points.) */
function flatten(d, steps) {
  const s = d.slice(0, 500_000), all = [];
  let now = [], total = 0, i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, begun = false, last = null, lastQ = null;
  const put = (a, b) => { if (total < 40_000 && Number.isFinite(a) && Number.isFinite(b)) { now.push([a, b]); total++; } };
  const end = () => { if (now.length >= 3) all.push(now); now = []; };
  const move = (a, b) => { end(); begun = true; put(a, b); };
  const skip = () => { while (i < s.length && /[ ,\t\n\v\f\r]/.test(s[i])) i++; };
  const letter = () => i < s.length && /[a-z]/i.test(s[i]);
  const num = () => {
    skip();
    const from = i, m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/i.exec(s.slice(i, i + 400)), v = m ? Number(m[0]) : NaN;
    if (!Number.isFinite(v)) throw new EditError(`that outline cannot be read near character ${from}`);
    i += m[0].length;
    return v;
  };
  const yes = () => { skip(); if (s[i] !== '0' && s[i] !== '1') throw new EditError('that outline has a broken arc'); return s[i++] === '1'; };
  const curve = (f) => { for (let k = 1; k <= steps; k++) { const t = k / steps, [a, b] = f(t, 1 - t); put(a, b); } };
  for (;;) {
    skip();
    if (i >= s.length) break;
    if (letter()) cmd = s[i++]; else if (!cmd) throw new EditError('an outline starts with M');
    const rel = cmd >= 'a', ox = rel ? x : 0, oy = rel ? y : 0, point = () => { const a = num(), b = num(); return [ox + a, oy + b]; };
    let c = null, q = null;
    const kind = cmd.toLowerCase();
    if (kind === 'm') { [x, y] = point(); sx = x; sy = y; move(x, y); cmd = rel ? 'l' : 'L'; }
    else if (kind === 'z') {
      end(); x = sx; y = sy; cmd = ''; skip();
      if (i < s.length && !letter()) throw new EditError('that outline goes on after it was closed');
      if (i < s.length && s[i].toLowerCase() !== 'm') move(x, y);
    } else {
      if (!begun) throw new EditError('an outline starts with M');
      const x0 = x, y0 = y;
      switch (kind) {
        case 'l': [x, y] = point(); put(x, y); break;
        case 'h': x = num() + ox; put(x, y); break;
        case 'v': y = num() + oy; put(x, y); break;
        case 'c': case 's': {
          const a = kind === 'c' ? point() : last ? [2 * x - last[0], 2 * y - last[1]] : [x, y], b = point();
          [x, y] = point(); c = b;
          curve((t, u) => [0, 1].map((k) => u * u * u * [x0, y0][k] + 3 * u * u * t * a[k] + 3 * u * t * t * b[k] + t * t * t * [x, y][k]));
          break;
        }
        case 'q': case 't': {
          const a = kind === 'q' ? point() : lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
          [x, y] = point(); q = a;
          curve((t, u) => [0, 1].map((k) => u * u * [x0, y0][k] + 2 * t * u * a[k] + t * t * [x, y][k]));
          break;
        }
        case 'a': { const rx = abs(num()), ry = abs(num()), turn = num(), large = yes(), sweep = yes(); [x, y] = point(); round([x0, y0], [x, y], rx, ry, turn, large, sweep, steps, put); break; }
        default: throw new EditError('that outline has an unknown letter');
      }
    }
    last = c; lastQ = q;
  }
  end();
  return all;
}
function round(a, b, rx, ry, turn, large, sweep, steps, put) {
  if (rx < 1e-9 || ry < 1e-9 || same2(a, b)) { put(b[0], b[1]); return; }
  const f = turn * PI / 180, co = cos(f), si = sin(f), dx = (a[0] - b[0]) / 2, dy = (a[1] - b[1]) / 2, x = co * dx + si * dy, y = co * dy - si * dx;
  const big = x * x / (rx * rx) + y * y / (ry * ry);
  if (big > 1) { rx *= sqrt(big); ry *= sqrt(big); }
  const under = rx * rx * y * y + ry * ry * x * x, k = (large === sweep ? -1 : 1) * sqrt(max(0, (rx * rx * ry * ry - under) / under));
  const cx = k * rx * y / ry, cy = -k * ry * x / rx, mx = co * cx - si * cy + (a[0] + b[0]) / 2, my = si * cx + co * cy + (a[1] + b[1]) / 2;
  const from = atan2((y - cy) / ry, (x - cx) / rx);
  let d = atan2((-y - cy) / ry, (-x - cx) / rx) - from;
  if (sweep && d < 0) d += 2 * PI; else if (!sweep && d > 0) d -= 2 * PI;
  // As many pieces as a curve gets, for each quarter of the way round.
  const n = steps * max(1, Math.ceil(abs(d) / (PI / 2) - 1e-9));
  for (let i = 1; i <= n; i++) { const e = from + d * i / n, p = rx * cos(e), q = ry * sin(e); put(mx + co * p - si * q, my + si * p + co * q); }
}
const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; };
function inside(q, p) {
  let odd = false;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < a[0] + (q[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) odd = !odd;
  }
  return odd;
}
function reach(shapes) {
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const s of shapes) for (const q of s) for (let k = 0; k < 2; k++) { if (q[k] < lo[k]) lo[k] = q[k]; if (q[k] > hi[k]) hi[k] = q[k]; }
  return { lo, hi, most: max(hi[0] - lo[0], hi[1] - lo[1]) };
}
/** Takes out points that sit on each other or on a straight run. */
function tidy(p) {
  const e = max(1e-7, reach([p]).most * 1e-4), out = [];
  for (const q of p) if (!out.length || dist2(out.at(-1), q) > e) out.push(q);
  while (out.length > 1 && dist2(out[0], out.at(-1)) <= e) out.pop();
  let i = 0;
  while (out.length > 3 && i < out.length) {
    const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length], ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    if (abs(ux * vy - uy * vx) <= 1e-5 * hypot(ux, uy) * hypot(vx, vy) && ux * vx + uy * vy > 0) out.splice(i, 1); else i++;
  }
  return out;
}

/** Outlines sorted into outer edges and the holes in each, whatever way round they were drawn. */
function regions(shapes) {
  const clean = shapes.slice(0, 600).map(tidy).filter((p) => p.length >= 3 && abs(area(p)) > 1e-12), size = clean.map((p) => abs(area(p)));
  const holding = clean.map((p, i) => clean.map((_, k) => k).filter((k) => k !== i && size[k] > size[i] && inside(p[0], clean[k])));
  const out = [], place = new Map();
  clean.forEach((p, i) => { if (holding[i].length % 2 === 0) { place.set(i, out.length); out.push({ outer: area(p) > 0 ? p : p.toReversed(), holes: [] }); } });
  clean.forEach((p, i) => {
    if (holding[i].length % 2 !== 1) return;
    let best = -1;
    for (const k of holding[i]) if (place.has(k) && (best < 0 || size[k] < size[best])) best = k;
    if (best >= 0) out[place.get(best)].holes.push(area(p) < 0 ? p : p.toReversed());
  });
  return out;
}

/** Triangles over an outline with holes, by cutting off ears. `rings` are indices into `p`: the outer first, counter-clockwise. */
function triangulate(p, rings) {
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const within = (q, a, b, c) => turn(a, b, q) >= 0 && turn(b, c, q) >= 0 && turn(c, a, q) >= 0;
  const ring = [...rings[0]];
  // Each hole is opened and sewn to the outer edge, the rightmost first.
  const holes = rings.slice(1).map((h) => { let k = 0; for (let i = 1; i < h.length; i++) if (p[h[i]][0] > p[h[k]][0]) k = i; return [...h.slice(k), ...h.slice(0, k)]; }).sort((a, b) => p[b[0]][0] - p[a[0]][0]);
  for (const h of holes) {
    const m = p[h[0]], n = ring.length;
    let best = Infinity, join = -1;
    for (let i = 0; i < n; i++) {
      const a = p[ring[i]], b = p[ring[(i + 1) % n]];
      if ((a[1] > m[1]) === (b[1] > m[1])) continue;
      const x = a[0] + (m[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
      if (x >= m[0] - 1e-6 && x < best) { best = x; join = a[0] > b[0] ? i : (i + 1) % n; }
    }
    if (join < 0) { join = 0; for (let i = 1; i < n; i++) if (dist2(p[ring[i]], m) < dist2(p[ring[join]], m)) join = i; }
    // A corner that pokes into the way has to be used instead.
    const cutAt = [Number.isFinite(best) ? best : m[0], m[1]], far = p[ring[join]];
    let angle = Infinity;
    for (let i = 0; i < n; i++) {
      const q = p[ring[i]];
      if (same2(q, far) || q[0] < m[0]) continue;
      if (turn(p[ring[(i + n - 1) % n]], q, p[ring[(i + 1) % n]]) > 0) continue;
      if (within(q, m, cutAt, far) || within(q, m, far, cutAt)) { const k = abs(q[1] - m[1]) / max(1e-9, q[0] - m[0]); if (k < angle) { angle = k; join = i; } }
    }
    ring.splice(join + 1, 0, ...h, h[0], ring[join]);
  }
  const out = [];
  let n = ring.length;
  if (n < 3) return out;
  const next = ring.map((_, i) => (i + 1) % n), before = ring.map((_, i) => (i + n - 1) % n);
  let i = 0, tried = 0;
  while (n > 3) {
    const a = before[i], c = next[i], A = p[ring[a]], B = p[ring[i]], C = p[ring[c]];
    let ear = turn(A, B, C) > 0;
    if (ear) for (let j = next[c]; j !== a; j = next[j]) { const q = p[ring[j]]; if (!same2(q, A) && !same2(q, B) && !same2(q, C) && within(q, A, B, C)) { ear = false; break; } }
    // A tangled outline still has to end with every edge used once.
    if (ear || tried > n) { out.push(ring[a], ring[i], ring[c]); next[a] = c; before[c] = a; n--; tried = 0; i = c; } else { i = c; tried++; }
  }
  out.push(ring[before[i]], ring[i], ring[next[i]]);
  return out;
}

/** Outlines cut out of a plate: `depth` along z, the edges rounded by `bevel`, centred on z = 0. */
function extrude(shapes, depth, bevel, steps = 4) {
  const m = new Build(), { lo, hi } = reach(shapes), span = [max(hi[0] - lo[0], 1e-6), max(hi[1] - lo[1], 1e-6)];
  const d = max(1e-5, depth), b = max(0, min(Number.isFinite(bevel) ? bevel : 0, d * 0.5));
  for (const region of regions(shapes)) {
    const rings = [region.outer, ...region.holes];
    if (rings.reduce((s, r) => s + r.length, 0) > 8000) continue;
    // For every corner: which way is inwards, and how far it may go before it meets the other side.
    const inward = [], limit = [], segments = rings.flatMap((r) => r.map((q, i) => [q, r[(i + 1) % r.length]]));
    const faces = rings.map((r) => r.map((q, i) => { const w = r[(i + 1) % r.length], e = norm2([w[0] - q[0], w[1] - q[1]]); return [e[1], -e[0]]; }));
    rings.forEach((r, ri) => {
      const n = r.length, out = faces[ri], way = [], far = [];
      for (let i = 0; i < n; i++) {
        const a = out[(i + n - 1) % n], c = out[i], mx = a[0] + c[0], my = a[1] + c[1], l = hypot(mx, my), k = -min(2.5, 2 / l) / l;
        // Longer on a sharp corner, but not without end.
        const v = l < 1e-4 ? [-c[0], -c[1]] : [mx * k, my * k];
        way.push(v);
        let t = b * 2;
        if (b > 0) {
          for (const [p0, p1] of segments) {
            if (same2(p0, r[i]) || same2(p1, r[i])) continue;
            const ex = p1[0] - p0[0], ey = p1[1] - p0[1], det = v[0] * -ey + ex * v[1];
            if (abs(det) < 1e-12) continue;
            const wx = p0[0] - r[i][0], wy = p0[1] - r[i][1], g = (wx * -ey + ex * wy) / det, s = (v[0] * wy - v[1] * wx) / det;
            if (g > 0 && s >= 0 && s <= 1) t = min(t, g * 0.45);
          }
        }
        far.push(t);
      }
      // Two corners must not pass each other along the edge between them.
      for (let round = 0; round < 2; round++) for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, ex = r[j][0] - r[i][0], ey = r[j][1] - r[i][1], l = hypot(ex, ey), ux = ex / max(1e-9, l), uy = ey / max(1e-9, l);
        const closing = way[i][0] * ux + way[i][1] * uy - way[j][0] * ux - way[j][1] * uy;
        if (closing > 1e-6) { const most = 0.9 * l / closing; far[i] = min(far[i], most); far[j] = min(far[j], most); }
      }
      inward.push(way); limit.push(far);
    });
    const corner = (r, i, inset) => { const k = min(inset, limit[r][i]); return [rings[r][i][0] + inward[r][i][0] * k, rings[r][i][1] + inward[r][i][1] * k]; };
    // A thin stroke can still fold over itself: where two edges of the inner outline cross, both hold back.
    if (b > 0) {
      const ends = rings.flatMap((ring, r) => ring.map((_, i) => [r, i, (i + 1) % ring.length]));
      const side = (a, c, q) => (c[0] - a[0]) * (q[1] - a[1]) - (c[1] - a[1]) * (q[0] - a[0]);
      for (let attempt = 0; attempt < 8; attempt++) {
        const inner = ends.map((e) => { const p = corner(e[0], e[1], b), q = corner(e[0], e[2], b); return { p, q, x0: min(p[0], q[0]), x1: max(p[0], q[0]), y0: min(p[1], q[1]), y1: max(p[1], q[1]) }; }), folded = new Set();
        for (let i = 0; i < inner.length; i++) {
          const A = inner[i], { p, q } = A, e = ends[i], from = rings[e[0]][e[1]], to = rings[e[0]][e[2]];
          if ((q[0] - p[0]) * (to[0] - from[0]) + (q[1] - p[1]) * (to[1] - from[1]) < 0) folded.add(i);
          for (let j = i + 1; j < inner.length; j++) {
            const B = inner[j], { p: u, q: v } = B, o = ends[j];
            if (B.x1 < A.x0 || B.x0 > A.x1 || B.y1 < A.y0 || B.y0 > A.y1) continue;
            if (e[0] === o[0] && (e[1] === o[2] || e[2] === o[1])) continue;
            if (side(p, q, u) * side(p, q, v) < 0 && side(u, v, p) * side(u, v, q) < 0) { folded.add(i); folded.add(j); }
          }
        }
        if (!folded.size) break;
        for (const i of folded) { const e = ends[i]; for (const k of [e[1], e[2]]) limit[e[0]][k] = attempt === 7 ? 0 : min(b, limit[e[0]][k]) * 0.6; }
      }
    }
    // The rings of the edge from back to front: how far in, how far along z, and which way they face.
    const profile = [];
    if (b > 0) {
      for (let k = 0; k <= steps; k++) { const f = (steps - k) / steps * PI / 2; profile.push([b * (1 - cos(f)), -d / 2 + b - b * sin(f), cos(f), -sin(f)]); }
      for (let k = 0; k <= steps; k++) { const f = k / steps * PI / 2; profile.push([b * (1 - cos(f)), d / 2 - b + b * sin(f), cos(f), sin(f)]); }
    } else profile.push([0, -d / 2, 1, 0], [0, d / 2, 1, 0]);
    rings.forEach((ring, r) => {
      const n = ring.length, face = faces[r], along = [0];
      for (let i = 0; i < n; i++) along.push(along[i] + dist2(ring[i], ring[(i + 1) % n]));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, base = m.count;
        /** Smooth round a curve, sharp at a corner. */
        const way = (o) => { const f = face[i], g = face[o]; return f[0] * g[0] + f[1] * g[1] > 0.82 ? norm2([f[0] + g[0], f[1] + g[1]]) : f; };
        const na = way((i + n - 1) % n), nb = way(j);
        for (const [inset, z, c, s] of profile) for (const [v, nv, l] of [[i, na, along[i]], [j, nb, along[i + 1]]]) {
          const at = corner(r, v, inset);
          m.point(at[0], at[1], z, ...unit([nv[0] * c, nv[1] * c, s]), l / span[0], (z + d / 2) / span[0]);
        }
        for (let k = 0; k < profile.length - 1; k++) { const a = base + k * 2; m.t.push(a, a + 1, a + 3, a, a + 3, a + 2); }
      }
    });
    // The two faces.
    const flatPoints = [], index = [];
    rings.forEach((ring, r) => { index.push(ring.map((_, i) => flatPoints.length + i)); ring.forEach((_, i) => flatPoints.push(corner(r, i, b))); });
    const tris = triangulate(flatPoints, index);
    for (const way of [1, -1]) {
      const base = m.count;
      for (const q of flatPoints) m.point(q[0], q[1], way * d / 2, 0, 0, way, (q[0] - lo[0]) / span[0], (q[1] - lo[1]) / span[1]);
      for (let t = 0; t + 2 < tris.length; t += 3) if (way > 0) m.t.push(base + tris[t], base + tris[t + 1], base + tris[t + 2]); else m.t.push(base + tris[t], base + tris[t + 2], base + tris[t + 1]);
    }
  }
  return m;
}
/** Outlines of any size brought to `fit` high and centred. */
function extrudeFit(shapes, a, fit) {
  if (fit > 0 && Number.isFinite(fit)) {
    const { lo, hi, most } = reach(shapes), k = min(fit, 1e4) / max(1e-6, most), mx = (lo[0] + hi[0]) / 2, my = (lo[1] + hi[1]) / 2;
    shapes = shapes.map((r) => r.map((q) => [(q[0] - mx) * k, (q[1] - my) * k]));
  }
  const d = number(a, 'depth', 0.2, 0.0001, 1000);
  return extrude(shapes, d, dbl(a, 'bevel') ?? min(0.02, d * 0.15));
}

// Letters --------------------------------------------------------------------------------------------------------

function text(a) {
  const s = [...words(a, 'text', typeof a.list?.[0] === 'string' ? a.list[0] : '')].slice(0, 300).join('');
  if (!s) throw new EditError('mesh.text needs text: what to say');
  // Set large and then scaled, so curves stay smooth.
  const em = number(a, 'size', 1, 0.001, 1000), k = em / 200, o = { size: 200 };
  for (const key of ['font', 'weight', 'italic', 'spacing', 'leading', 'align']) if (a[key] !== undefined) o[key] = a[key];
  if (dbl(a, 'width') > 0) o.width = a.width / k;
  const set = Type.set(s, o), depth = number(a, 'depth', em * 0.2, 0.0001, 1000), bevel = dbl(a, 'bevel') ?? em * 0.014;
  const m = new Build(), mx = set.size.width / 2, my = set.size.height / 2;
  for (const l of set.letters) {
    const shapes = outlineOf(l).map((r) => r.map((q) => [(l.x + q[0] - mx) * k, (-l.y + q[1] + my) * k]));
    append(m, extrude(shapes, depth, bevel, 3));
    if (m.t.length / 3 > 600_000) throw new EditError('that text is too long for 3D letters');
  }
  if (!m.p.length) throw new EditError('those letters have no shape');
  const b = m.bounds, cx = (b.low[0] + b.high[0]) / 2, cy = (b.low[1] + b.high[1]) / 2;
  for (let i = 0; i < m.p.length; i += 3) { m.p[i] -= cx; m.p[i + 1] -= cy; }
  return m;
}

const outlines = new Map();
/** The outline of a letter about its place on the line, y up. A page is given no outlines, so the letter is drawn large and walked round. */
function outlineOf(l) {
  const glyph = l.char, key = `${l.font}|${l.stretch}|${glyph}`, had = outlines.get(key);
  if (had) return had;
  const k = 1000 / (Number(/([\d.]+)px/.exec(l.font)?.[1]) || 200), probe = new OffscreenCanvas(8, 8).getContext('2d');
  Type.use(probe, l);
  const box = probe.measureText(glyph), left = Math.ceil(max(0, box.actualBoundingBoxLeft) * k) + 6, up = Math.ceil(max(0, box.actualBoundingBoxAscent) * k) + 6;
  const w = left + Math.ceil(max(0, box.actualBoundingBoxRight) * k) + 6, h = up + Math.ceil(max(0, box.actualBoundingBoxDescent) * k) + 6;
  if (w > 8000 || h > 8000) return [];
  const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  c.setTransform(k, 0, 0, k, left, up); Type.use(c, l); c.fillStyle = '#000'; c.fillText(glyph, 0, 0);
  const rgba = c.getImageData(0, 0, w, h).data, ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = rgba[i * 4 + 3];
  const out = trace(ink, w, h).map((r) => r.map((q) => [(q[0] - left) / k, (up - q[1]) / k]));
  if (outlines.size > 600) outlines.clear();
  outlines.set(key, out);
  return out;
}
/** Walks round what is inked, to a part of a pixel, and gives its corners. Pixel middles stand at whole and a half. */
function trace(ink, w, h, level = 127.5) {
  // A crossing on an edge between two pixel middles is named by the first pixel and the way the edge runs.
  const next = new Map(), at = (e) => {
    const i = e >> 1, x = i % w, y = (i - x) / w, a = ink[i], b = ink[e & 1 ? i + w : i + 1], k = (level - a) / (b - a);
    return e & 1 ? [x + 0.5, y + 0.5 + k] : [x + 0.5 + k, y + 0.5];
  };
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x, mask = (ink[i] > level) | (ink[i + 1] > level) << 1 | (ink[i + w + 1] > level) << 2 | (ink[i + w] > level) << 3;
    if (mask === 0 || mask === 15) continue;
    const T = i * 2, R = (i + 1) * 2 + 1, B = (i + w) * 2, L = i * 2 + 1, edges = [T, R, B, L];
    // Each run of inked corners is walked past with the ink on one side.
    for (let k = 0; k < 4; k++) {
      if (!(mask >> k & 1) || mask >> ((k + 3) % 4) & 1) continue;
      let j = k;
      while (mask >> ((j + 1) % 4) & 1) j = (j + 1) % 4;
      next.set(edges[(k + 3) % 4], edges[j]);
    }
  }
  const rings = [];
  for (const start of next.keys()) {
    if (!next.has(start)) continue;
    const ring = [];
    for (let e = start; next.has(e);) { ring.push(at(e)); const n = next.get(e); next.delete(e); e = n; }
    if (ring.length >= 8) { const r = sharpen(simplify(ring, 0.3)); if (r.length >= 3) rings.push(r); }
  }
  return rings;
}
/** A ring with the points left out that lie within `off` of the line between the others. */
function simplify(p, off) {
  let far = 0, most = -1;
  for (let i = 1; i < p.length; i++) { const d = dist2(p[0], p[i]); if (d > most) { most = d; far = i; } }
  const ring = [...p, p[0]], keep = new Set([0, far]), todo = [[0, far], [far, p.length]];
  while (todo.length) {
    const [a, b] = todo.pop(), A = ring[a], B = ring[b], ux = B[0] - A[0], uy = B[1] - A[1], l = hypot(ux, uy);
    let worst = off, w = -1;
    for (let i = a + 1; i < b; i++) { const dx = ring[i][0] - A[0], dy = ring[i][1] - A[1], d = l < 1e-9 ? hypot(dx, dy) : abs(dx * uy - dy * ux) / l; if (d > worst) { worst = d; w = i; } }
    if (w >= 0) { keep.add(w); todo.push([a, w], [w, b]); }
  }
  return [...keep].sort((a, b) => a - b).map((i) => p[i]);
}
/** Corners that the pixels cut off are put back where the two long edges beside them meet. */
function sharpen(p) {
  const out = [], n = p.length, skip = new Set();
  const long = (i) => dist2(p[(i + n) % n], p[(i + 1) % n]);
  for (let i = 0; i < n; i++) {
    if (skip.has(i)) continue;
    const j = (i + 1) % n;
    if (n > 4 && long(i) < 3 && long(i - 1) > 6 && long(j) > 6 && j !== 0) {
      const a = p[(i + n - 1) % n], b = p[i], c = p[j], d = p[(j + 1) % n], ux = b[0] - a[0], uy = b[1] - a[1], vx = d[0] - c[0], vy = d[1] - c[1], det = ux * vy - uy * vx;
      if (abs(det) > 0.2 * hypot(ux, uy) * hypot(vx, vy)) {
        const k = ((c[0] - b[0]) * vy - (c[1] - b[1]) * vx) / det, q = [b[0] + ux * k, b[1] + uy * k];
        if (dist2(q, b) < 6) { out.push(q); skip.add(j); continue; }
      }
    }
    out.push(p[i]);
  }
  return out;
}

// Tubes ----------------------------------------------------------------------------------------------------------

function tube(a, path) {
  let p = [];
  for (const q of path) if (!p.length || len(sub(p.at(-1), q)) > 1e-6) p.push(q);
  const closed = flag(a, 'closed') && p.length > 2;
  if (closed && len(sub(p[0], p.at(-1))) < 1e-6) p.pop();
  if (p.length < 2) throw new EditError('a tube needs path: [[x, y, z], ...] with two places or more');
  if (flag(a, 'smooth', p.length > 2) && p.length > 2) {
    const n = p.length, pieces = max(2, min(24, floor(2000 / n))), fine = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const p0 = closed ? p[(i + n - 1) % n] : p[max(0, i - 1)], p1 = p[i], p2 = p[(i + 1) % n], p3 = closed ? p[(i + 2) % n] : p[min(n - 1, i + 2)];
      for (let k = 0; k < pieces; k++) {
        const t = k / pieces;
        fine.push([0, 1, 2].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)));
      }
    }
    if (!closed) fine.push(p[n - 1]);
    p = fine;
  }
  const n = p.length, sides = Math.trunc(number(a, 'sides', 24, 3, 128)), r = number(a, 'r', 0.05, 0.0001, 1000), taper = number(a, 'taper', 1, 0, 100);
  if (n * sides > 600_000) throw new EditError('that tube is too fine');
  const tangent = p.map((_, i) => unit(sub(p[closed ? (i + 1) % n : min(n - 1, i + 1)], p[closed ? (i + n - 1) % n : max(0, i - 1)])));
  // A frame carried along the path without spinning.
  const frames = [];
  let u = unit(cross(tangent[0], abs(tangent[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  for (const t of tangent) { u = unit(sub(u, mul(t, dot(u, t)))); frames.push(u); }
  let spin = 0;
  if (closed) { const t = tangent[0], u1 = unit(sub(frames[n - 1], mul(t, dot(frames[n - 1], t)))); spin = atan2(dot(cross(u1, frames[0]), t), dot(u1, frames[0])); }
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + len(sub(p[i], p[i - 1])));
  const total = max(1e-6, along[n - 1]), m = new Build(), rowsHere = closed ? n + 1 : n;
  const radius = (i) => max(r * 0.001, r * (1 + (taper - 1) * along[i] / total));
  for (let row = 0; row < rowsHere; row++) {
    const i = row % n, t = tangent[i], u = frames[i], v = cross(t, u), extra = closed ? spin * row / n : 0, e = min(n - 1, i + 1), s = max(0, i - 1);
    const slope = closed ? 0 : (radius(e) - radius(s)) / max(1e-6, along[e] - along[s]), R = radius(i);
    for (let j = 0; j <= sides; j++) {
      const f = (j % sides) / sides * 2 * PI + extra, out = add(mul(u, cos(f)), mul(v, sin(f)));
      m.point(p[i][0] + out[0] * R, p[i][1] + out[1] * R, p[i][2] + out[2] * R, ...unit(sub(out, mul(t, slope))), j / sides, along[i] / total);
    }
  }
  const w = sides + 1;
  for (let row = 0; row < rowsHere - 1; row++) for (let j = 0; j < sides; j++) { const q = row * w + j; m.t.push(q, q + 1, q + w + 1, q, q + w + 1, q + w); }
  if (!closed) {
    for (const [i, way] of [[0, -1], [n - 1, 1]]) {
      const base = m.count, t = mul(tangent[i], way), ring = i * w * 3;
      m.point(...p[i], ...t);
      for (let j = 0; j <= sides; j++) m.point(m.p[ring + j * 3], m.p[ring + j * 3 + 1], m.p[ring + j * 3 + 2], ...t);
      for (let j = 0; j < sides; j++) if (way > 0) m.t.push(base, base + 1 + j, base + 2 + j); else m.t.push(base, base + 2 + j, base + 1 + j);
    }
  }
  return m;
}

// Blobs, cuts and joins by distance --------------------------------------------------------------------------------

function distance(x, y, z, o) {
  let a = x - o.at[0], b = y - o.at[1], c = z - o.at[2];
  if (o.shape === 'capsule') {
    const w = o.way, k = clamp((a * w[0] + b * w[1] + c * w[2]) / o.way2, 0, 1);
    a -= w[0] * k; b -= w[1] * k; c -= w[2] * k;
    return sqrt(a * a + b * b + c * c) - o.r;
  }
  const t = o.turn, qx = t[0] * a + t[3] * b + t[6] * c, qy = t[1] * a + t[4] * b + t[7] * c, qz = t[2] * a + t[5] * b + t[8] * c;
  switch (o.shape) {
    case 'box': {
      const dx = abs(qx) - o.size[0] / 2 + o.r, dy = abs(qy) - o.size[1] / 2 + o.r, dz = abs(qz) - o.size[2] / 2 + o.r, ex = max(dx, 0), ey = max(dy, 0), ez = max(dz, 0);
      return sqrt(ex * ex + ey * ey + ez * ez) + min(0, max(dx, dy, dz)) - o.r;
    }
    case 'torus': { const e = sqrt(qx * qx + qz * qz) - o.r; return sqrt(e * e + qy * qy) - o.thick; }
    case 'cylinder': { const dx = sqrt(qx * qx + qz * qz) - o.r, dy = abs(qy) - o.h / 2, ex = max(dx, 0), ey = max(dy, 0); return min(0, max(dx, dy)) + sqrt(ex * ex + ey * ey); }
    case 'plane': return qy;
    default: return sqrt(qx * qx + qy * qy + qz * qz) - o.r;
  }
}

function blob(a) {
  const given = list(a.parts);
  if (!given.length) throw new EditError("mesh.blob needs parts: [{ shape: 'ball', at, r }, ...]");
  if (given.length > 200) throw new EditError('mesh.blob takes up to 200 parts');
  const soft = number(a, 'smooth', 0.1, 0, 100), parts = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (at, r) => { for (let k = 0; k < 3; k++) { lo[k] = min(lo[k], at[k] - r); hi[k] = max(hi[k], at[k] + r); } };
  const held = (v) => v.map((x) => clamp(x, -1e4, 1e4));
  for (const j of given) {
    const shape = words(j, 'shape', 'ball'), op = words(j, 'op', 'add');
    if (!['ball', 'sphere', 'box', 'capsule', 'torus', 'cylinder', 'plane'].includes(shape)) throw new EditError(`mesh.blob has no part called ${cut(shape, 30)}`);
    if (!['add', 'cut', 'keep'].includes(op)) throw new EditError("a part's op is 'add', 'cut' or 'keep'");
    const at = held(vector(j, 'at', vector(j, 'from', [0, 0, 0]))), size = extent(j, 'size', [0.5, 0.5, 0.5]);
    const r = number(j, 'r', shape === 'box' ? number(j, 'round', 0.02, 0, 1000) : shape === 'torus' ? 0.4 : 0.25, 0, 1000), to = held(vector(j, 'to', add(at, [0, 0.5, 0]))), way = sub(to, at);
    const part = { shape, op, at, size, way, way2: max(1e-12, dot(way, way)), turn: rows(turning(j ?? {})), r: shape === 'box' ? min(r, min(...size) / 2) : r,
      thick: number(j, 'thick', 0.12, 0.001, 1000), h: number(j, 'h', 0.5, 0.001, 1000), k: number(j, 'smooth', soft, 0, 100), color: linear(j?.color) };
    parts.push(part);
    if (op !== 'add' || shape === 'plane') continue;
    if (shape === 'capsule') grow(to, part.r);
    grow(at, shape === 'box' ? len(size) / 2 : shape === 'torus' ? part.r + part.thick : shape === 'cylinder' ? hypot(part.r, part.h / 2) : part.r);
  }
  if (!(hi[0] > lo[0])) throw new EditError('mesh.blob has nothing to add to');
  const rough = number(a, 'rough', 0, 0, 100), grain = number(a, 'grain', 4, 0.01, 1000), pad = soft / 4 + rough + max(...sub(hi, lo)) * 0.02;
  for (let k = 0; k < 3; k++) { lo[k] -= pad; hi[k] += pad; }
  const cell = max(...sub(hi, lo)) / Math.trunc(number(a, 'detail', 112, 8, 256)), [nx, ny, nz] = sub(hi, lo).map((v) => Math.ceil(v / cell) + 2);
  const values = new Float32Array(nx * ny * nz);
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let h = 0; h < nx; h++, i++) {
    let x = lo[0] + h * cell, y = lo[1] + j * cell, z = lo[2] + k * cell;
    if (rough > 0) { const p = pushed(x * grain, y * grain, z * grain, rough * 2); x += p[0]; y += p[1]; z += p[2]; }
    let d = 1e9;
    for (const o of parts) { const e = distance(x, y, z, o); d = o.op === 'cut' ? -smooth(-d, e, o.k) : o.op === 'keep' ? -smooth(-d, -e, o.k) : smooth(d, e, o.k); }
    values[i] = -d;
  }
  const m = Build.of(Marching.mesh([nx, ny, nz], lo, cell, 0, values));
  if (parts.some((o) => o.color)) {
    for (let i = 0; i < m.p.length; i += 3) {
      let r = 0, g = 0, b = 0, all = 0;
      for (const o of parts) if (o.color) { const w = Math.exp(-abs(distance(m.p[i], m.p[i + 1], m.p[i + 2], o)) / max(cell, o.k * 0.35)); r += o.color[0] * w; g += o.color[1] * w; b += o.color[2] * w; all += w; }
      if (all > 1e-12) m.c.push(r / all, g / all, b / all); else m.c.push(1, 1, 1);
    }
  }
  return m;
}
/** The nearer of two distances, melted together over `k`. */
function smooth(a, b, k) {
  if (k <= 0) return min(a, b);
  const h = max(0, k - abs(a - b)) / k;
  return min(a, b) - h * h * k / 4;
}

// Strewn over a surface --------------------------------------------------------------------------------------------

/** Places on a surface, spread by area: where, and which way the surface faces there. */
function spots(m, count, seed) {
  const p = m.positions, n = m.normals, t = m.triangles, sum = new Float64Array(floor(t.length / 3));
  const at = (v, i) => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]];
  let total = 0;
  for (let i = 0; i < sum.length; i++) { const a = at(p, t[i * 3]); total += len(cross(sub(at(p, t[i * 3 + 1]), a), sub(at(p, t[i * 3 + 2]), a))); sum[i] = total; }
  if (!(total > 0)) return [];
  return Array.from({ length: count }, (_, i) => {
    // Spread evenly through the area, jittered.
    const pick = (i + hash(i, seed | 0, 1)) / count * total;
    let lo = 0, hi = sum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sum[mid] < pick) lo = mid + 1; else hi = mid; }
    let u = hash(i, seed | 0, 2), v = hash(i, seed | 0, 3);
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const [a, b, c] = [t[lo * 3], t[lo * 3 + 1], t[lo * 3 + 2]], w = 1 - u - v, mix = (f) => add(add(mul(at(f, a), w), mul(at(f, b), u)), mul(at(f, c), v));
    return { at: mix(p), normal: unit(mix(n)) };
  });
}
/** Where each strewn copy stands: its place, turn and size. */
function strewn(a, on) {
  const count = Math.trunc(number(a, 'count', 100, 0, 20000)), seed = Math.trunc(number(a, 'seed', 1, -1e6, 1e6)), sizes = numbers(a, 'size');
  const lo = sizes[0] ?? number(a, 'size', 1), hi = sizes[1] ?? lo, align = flag(a, 'align', true), spin = flag(a, 'spin', true), up = number(a, 'above', -2, -2, 1), out = [];
  spots(on, count, seed).forEach((s, i) => {
    if (s.normal[1] < up) return;
    let turn = align ? fromUp(s.normal) : [0, 0, 0, 1];
    if (spin) turn = qmul(turn, about(hash(i, seed | 0, 4) * 2 * PI, [0, 1, 0]));
    out.push({ at: s.at, turn, scale: clamp(lo + (hi - lo) * hash(i, seed | 0, 5), 1e-4, 1e4), index: i });
  });
  return out;
}
function scatter(a, things) {
  if (a.on === undefined || a.what === undefined) throw new EditError('mesh.scatter needs on: a shape and what: a shape');
  const ground = mesh(a.on, things), one = mesh(a.what, things), colors = list(a.colors).map(linear).filter(Boolean), places = strewn(a, ground);
  if (places.length * (one.triangles.length / 3) > MOST) throw new EditError('mesh.scatter would have too many triangles: fewer copies or a simpler shape');
  const m = new Build();
  for (const s of places) {
    const c = Build.of(one);
    shift(c, transform(s.at, s.turn, [s.scale, s.scale, s.scale]));
    if (colors.length) c.paint(colors[floor(hash(s.index, 9, 9) * colors.length) % colors.length]);
    append(m, c);
  }
  return m;
}

// Models from files ------------------------------------------------------------------------------------------------

const utf8 = (d) => new TextDecoder().decode(d);
function file(name, things) {
  const f = things.file(name), short = cut(name, 80);
  if (f.data.length > 80_000_000) throw new EditError(`${short} is too large a model`);
  const bad = new EditError(`${short} could not be read as a 3D model`);
  let m;
  switch (f.ext) {
    case 'obj': m = obj(utf8(f.data)); break;
    case 'stl': m = stl(f.data); break;
    case 'gltf': case 'glb': m = gltf(f.data, (uri) => things.near(name, uri)); if (!m) throw bad; break;
    case 'usdz': case 'usdc': throw new EditError(`${short}: USDZ models can only be read on a Mac; save it as GLB`);
    default: throw new EditError('3D models can be OBJ, STL, glTF or GLB');
  }
  if (!m.t.length) throw bad;
  if (m.t.length / 3 > MOST) throw new EditError(`${short} has too many triangles`);
  if (m.n.length !== m.p.length) smoothNormals(m);
  if (m.uv.length !== m.count * 2) m.uv = new Array(m.count * 2).fill(0);
  return m;
}
function smoothNormals(m) {
  const p = m.p, t = m.t, n = new Float64Array(p.length), same = new Map(), key = new Uint32Array(p.length / 3);
  // Corners standing on the same place share a normal.
  for (let i = 0; i < key.length; i++) { const k = `${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`, had = same.get(k); if (had === undefined) { same.set(k, i); key[i] = i; } else key[i] = had; }
  const at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = at(t[i]), f = cross(sub(at(t[i + 1]), a), sub(at(t[i + 2]), a));
    for (let k = 0; k < 3; k++) { const j = key[t[i + k]] * 3; n[j] += f[0]; n[j + 1] += f[1]; n[j + 2] += f[2]; }
  }
  m.n = [];
  for (const k of key) m.n.push(...unit([n[k * 3], n[k * 3 + 1], n[k * 3 + 2]]));
}
const real = (s) => { const x = Number(s ?? 0); return Number.isFinite(x) ? x : 0; };
function obj(s) {
  const v = [], vt = [], vn = [], vc = [], m = new Build(), made = new Map();
  let lacking = false;
  for (const line of s.split('\n')) {
    const f = line.split(/[ \t\r]+/).filter(Boolean);
    if (f.length <= 2) continue;
    if (f[0] === 'v') { v.push([real(f[1]), real(f[2]), real(f[3])]); if (f.length >= 7) vc.push([real(f[4]), real(f[5]), real(f[6])]); }
    else if (f[0] === 'vt') vt.push([real(f[1]), real(f[2])]);
    else if (f[0] === 'vn') vn.push([real(f[1]), real(f[2]), real(f[3])]);
    else if (f[0] === 'f') {
      const ids = [];
      for (const c of f.slice(1, 65)) {
        const p = c.split('/'), index = (i, count) => { if (!/^[+-]?\d+$/.test(p[i] ?? '')) return -1; const k = Number(p[i]), j = k < 0 ? count + k : k - 1; return j >= 0 && j < count ? j : -1; };
        const a = index(0, v.length), b = index(1, vt.length), d = index(2, vn.length), key = `${a}/${b}/${d}`;
        if (a < 0) continue;
        const had = made.get(key);
        if (had !== undefined) { ids.push(had); continue; }
        made.set(key, m.count); ids.push(m.count);
        if (d < 0) lacking = true;
        m.point(...v[a], ...(d >= 0 ? unit(vn[d]) : [0, 0, 0]), ...(b >= 0 ? vt[b] : [0, 0]));
        if (vc.length === v.length) m.c.push(...vc[a]);
      }
      for (let i = 1; i < ids.length - 1; i++) m.t.push(ids[0], ids[i], ids[i + 1]);
      if (m.t.length > MOST * 3) return m;
    }
  }
  if (m.c.length !== m.p.length) m.c = [];
  if (lacking) smoothNormals(m);
  return m;
}
function stl(d) {
  const m = new Build(), view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const face = (p) => { const n = unit(cross(sub(p[1], p[0]), sub(p[2], p[0]))); for (const q of p) { m.t.push(m.count); m.point(...q, ...n); } };
  const count = d.length >= 84 ? view.getUint32(80, true) : -1;
  if (count >= 0 && count <= MOST && d.length >= 84 + count * 50) {
    for (let t = 0; t < count; t++) face([0, 1, 2].map((k) => [0, 4, 8].map((c) => real(view.getFloat32(84 + t * 50 + 12 + k * 12 + c, true)))));
  } else {
    let p = [];
    for (const line of utf8(d).split('\n')) {
      const f = line.split(/[ \t\r]+/).filter(Boolean);
      if (f.length >= 4 && f[0] === 'vertex') p.push([real(f[1]), real(f[2]), real(f[3])]);
      if (p.length === 3) { face(p); p = []; }
      if (m.t.length >= MOST * 3) break;
    }
  }
  return m;
}
const whole = (v) => isNum(v) && Number.isFinite(v) ? Math.round(v) : undefined;
function bytesOf(base64) {
  try { const s = atob(base64), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; } catch { return new Uint8Array(0); }
}
/** Three rows of four times three rows of four. */
function chain(a, b) {
  const o = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) o.push(a[r] * b[c] + a[r + 1] * b[4 + c] + a[r + 2] * b[8 + c] + (c === 3 ? a[r + 3] : 0));
  return o;
}
/** glTF and its one-file form: every mesh of the scene where it stands, with each material's base colour on the points. Null when it is broken. */
function gltf(d, near) {
  let json = d, bin = new Uint8Array(0);
  if (d.length >= 12 && d[0] === 0x67 && d[1] === 0x6C && d[2] === 0x54 && d[3] === 0x46) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    for (let at = 12; at + 8 <= d.length;) {
      const n = v.getUint32(at, true), kind = v.getUint32(at + 4, true);
      if (n > d.length - at - 8) return null;
      if (kind === 0x4E4F534A) json = d.subarray(at + 8, at + 8 + n); else if (kind === 0x004E4942) bin = d.subarray(at + 8, at + 8 + n);
      at += 8 + n;
    }
  }
  let j;
  try { j = JSON.parse(utf8(json)); } catch { return null; }
  const buffers = list(j?.buffers).slice(0, 32).map((o) => {
    const uri = o?.uri;
    if (typeof uri !== 'string') return bin;
    if (uri.startsWith('data:') && uri.includes(',')) return bytesOf(uri.slice(uri.indexOf(',') + 1));
    let plain = uri;
    try { plain = decodeURIComponent(uri); } catch { /* it is written as it is */ }
    return near(plain) ?? new Uint8Array(0);
  });
  const views = list(j?.bufferViews), accessors = list(j?.accessors), nodes = list(j?.nodes), meshes = list(j?.meshes), materials = list(j?.materials);
  /** The numbers of one accessor, `wide` to each entry. */
  const read = (i, wide) => {
    const a = accessors[whole(i)], v = views[whole(a?.bufferView)], b = buffers[whole(v?.buffer)];
    if (!a || !v || !b) return null;
    const type = whole(a.componentType) ?? 5126, count = whole(a.count) ?? 0, have = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[words(a, 'type', 'SCALAR')] ?? 0;
    const size = type === 5126 || type === 5125 ? 4 : type === 5123 || type === 5122 ? 2 : 1, start = (whole(v.byteOffset) ?? 0) + (whole(a.byteOffset) ?? 0), step = whole(v.byteStride) ?? have * size;
    if (!(count > 0 && count <= 4_000_000 && have >= wide && start >= 0 && step > 0 && step < 4096 && start + (count - 1) * step + have * size <= b.length)) return null;
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength), out = new Float64Array(count * wide), part = a.normalized === true;
    for (let k = 0; k < count; k++) for (let c = 0; c < wide; c++) {
      const at = start + k * step + c * size;
      const x = type === 5126 ? view.getFloat32(at, true) : type === 5125 ? view.getUint32(at, true) : type === 5123 ? view.getUint16(at, true) / (part ? 65535 : 1) : type === 5122 ? view.getInt16(at, true) / (part ? 32767 : 1) : b[at] / (part ? 255 : 1);
      out[k * wide + c] = Number.isFinite(x) ? x : 0;
    }
    return out;
  };
  const out = new Build();
  let visits = 0;
  const walk = (i, parent, depth) => {
    visits++;
    const n = nodes[i];
    if (!n || depth >= 32 || visits >= 5000) return;
    const m = numbers(n, 'matrix'), r = numbers(n, 'rotation');
    const local = m.length === 16 ? [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]] : transform(vector(n, 'translation', [0, 0, 0]), r.length === 4 ? r : [0, 0, 0, 1], vector(n, 'scale', [1, 1, 1]));
    const world = chain(parent, local);
    for (const prim of list(meshes[whole(n.mesh)]?.primitives)) {
      if ((whole(prim?.mode) ?? 4) !== 4 || out.t.length >= MOST * 3) continue;
      const at = prim.attributes, p = read(at?.POSITION, 3);
      if (!p) continue;
      const count = p.length / 3, one = new Build(), q = read(at?.NORMAL, 3), uv = read(at?.TEXCOORD_0, 2), idx = read(prim.indices, 1);
      one.p = Array.from(p);
      if (q?.length === p.length) for (let k = 0; k < p.length; k += 3) one.n.push(...unit([q[k], q[k + 1], q[k + 2]]));
      for (let k = 0; k < count; k++) if (uv?.length === count * 2) one.uv.push(uv[k * 2], 1 - uv[k * 2 + 1]); else one.uv.push(0, 0);
      const many = idx ? idx.length : count, id = (k) => idx ? max(0, floor(idx[k])) : k;
      for (let t = 0; t + 2 < many; t += 3) { const a = id(t), b = id(t + 1), c = id(t + 2); if (a < count && b < count && c < count) one.t.push(a, b, c); }
      if (one.n.length !== p.length) smoothNormals(one);
      const factor = numbers(materials[whole(prim.material)]?.pbrMetallicRoughness, 'baseColorFactor'), tint = factor.length >= 3 ? factor : [1, 1, 1], c = read(at?.COLOR_0, 3);
      if (c?.length === p.length) for (let k = 0; k < p.length; k++) one.c.push(c[k] * tint[k % 3]); else one.paint(tint);
      if (abs(det3(turnOf(world))) <= 1e-12) continue;
      shift(one, world);
      append(out, one);
    }
    for (const c of list(n.children)) { const k = whole(c); if (k !== undefined) walk(k, world, depth + 1); }
  };
  const scene = list(j?.scenes)[whole(j?.scene) ?? 0], roots = scene ? list(scene.nodes).map(whole).filter((k) => k !== undefined) : nodes.map((_, i) => i);
  for (const r of roots) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 0);
  return out;
}

// What a script can write --------------------------------------------------------------------------------------------

const guide = `3D shapes: made at the top of the script, \`const b = mesh.box({ size: 1 })\`. Metres, y up, centred on their origin.
Every mesh.* also takes: at [x,y,z], turn [deg x,y,z] or quat, scale, color '#rrggbb', foot true (stand it on y = 0),
bend deg, twist deg, taper (top width as a part of the bottom), noise amount or { amount, scale 3, seed 0 }.
box { size 1 or [w,h,d], bevel (default small), round 3 }      slab { size [w,h,d] (lies flat), corner, bevel }
sphere { r .5, segments 64 }     icosphere { r .5, detail 3, faceted }     capsule { r .25, h 1 }
cylinder { r .5, h 1, bevel }    cone { r .5, top 0, h 1 }                 torus { r .5, thick .15 }
plane|grid|cloth { size [w,d], segments, face 'z' (stand it up), wave { height .08, count 2, phase 0, pinned true } }
disc { r .5, inner 0 }
lathe { profile [[r,y],...] from the bottom out, up and back in, segments 96, crease 35, closed }
extrude { points [[x,y],...], holes [[...]] or d 'SVG outline', depth .2, bevel, size (largest side) }
text { text, size 1 (letter size), depth, bevel, font 'sans'|'serif'|'round'|'mono'|name, weight 700, spacing, width, align }
tube { path [[x,y,z],...], r .05, taper 1, sides 24, closed, smooth true }   helix { r .4, h 1, turns 4, thick .06 }
gear { r .5, teeth 16, tooth, hole, depth, bevel }
terrain { size [w,d], height 1, base .2, segments 128, grain 3, seed 1, octaves 5, ridged }
blob { parts [{ shape 'ball'|'box'|'capsule'|'torus'|'cylinder'|'plane', at, r, size, from, to, h, thick, turn,
       op 'add'|'cut'|'keep', smooth, color }], smooth .1 (how far parts melt), detail 112, rough, grain 4 }
file { name 'part.obj'|'.stl'|'.glb'|'.gltf', fit (largest side) }
join { parts [{ mesh: b, at, turn, scale, color }, ...] }  or mesh.join(a, b, c)
scatter { on: ground, what: pebble, count 100, seed 1, size [lo,hi], align true, spin true, above (lowest normal y), colors [...] }
change { mesh: b, twist: 90 }  (also mesh.bend / twist / taper / noise { mesh: b, angle or amount })
Examples:
  const cup = mesh.lathe({ profile: [[0,0],[.3,0],[.36,.7],[.34,.7],[.29,.06],[0,.06]] });
  const drop = mesh.blob({ smooth: .25, parts: [{ shape: 'ball', r: .5 }, { shape: 'ball', at: [.5,.3,0], r: .25 }] });`;

/** Shapes. `make(kind, options, things)` gives a Mesh; the rest is for the tracer and the simulations. */
export const Solid = { most: MOST, make, guide, linear, mesh, turning, transform, strewn, spots, volume, hash,
  noise: (p) => noise(p[0], p[1], p[2]), fbm: (p, octaves) => fbm(p[0], p[1], p[2], octaves), regions, area, flatten, triangulate, outlineOf,
  icosphere: (r, detail, faceted) => icosphere(r, detail, faceted).mesh(), box: (size, bevel, round = 3) => box(size, bevel, round).mesh(), sphere: (r, n) => sphere(r, n).mesh() };
