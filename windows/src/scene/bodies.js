// Solid things and soft ones: rigid bodies with contacts and joints, things that break, cloth, rope, blobs and grass.
// Places are [x, y, z] where a thing is made, and flat arrays of numbers where it is moved, which happens many thousand times.
import { rounded } from './master.js';
import { EditError, Mesh, Pose, Simulation, flag, number, vector, words } from './parts.js';
import { Chance, Making, Path3, Recording, add3, budget, clamp, count, cross3, dot3, floorOf, len3, linearLight, list, mix3, mul3, pair, place, secondsOf, seedOf, shareNormals, sub3, swirl, tint, together, unit3, within } from './sims.js';

const PI = Math.PI;
const real = (v) => typeof v === 'number' && Number.isFinite(v);
const far2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const far = (a, b) => Math.sqrt(far2(a, b));
const least = (list) => list.reduce((a, b) => Math.min(a, b), Infinity), most = (list) => list.reduce((a, b) => Math.max(a, b), -Infinity);

// Turns [x, y, z, w] and 3 by 3 tables, row by row --------------------------------------------------------

const STILL = [0, 0, 0, 1];
const spin = (angle, axis) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
const after = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const undo = (q) => [-q[0], -q[1], -q[2], q[3]];
const unit4 = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
const table = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
const by = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const act = (q, v) => by(table(q), v);
/** The turn that takes one direction to another. */
function between(a, b) {
  const w = 1 + dot3(a, b);
  return w > 1e-6 ? unit4([...cross3(a, b), w]) : [...unit3(Math.abs(a[0]) < 0.8 ? cross3(a, [1, 0, 0]) : cross3(a, [0, 1, 0])), 0];
}
/** Degrees about x, then y, then z. */
const turned = (d) => after(after(spin(d[2] * PI / 180, [0, 0, 1]), spin(d[1] * PI / 180, [0, 1, 0])), spin(d[0] * PI / 180, [1, 0, 0]));
function slerp(a, b, k) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  let x = 1 - k, y = k;
  if (d < 0.9995) { const o = Math.acos(d), n = Math.sin(o); x = Math.sin(x * o) / n; y = Math.sin(y * o) / n; }
  return unit4([a[0] * x + b[0] * y * s, a[1] * x + b[1] * y * s, a[2] * x + b[2] * y * s, a[3] * x + b[3] * y * s]);
}
const determinant = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
function inverse(m) {
  const d = 1 / determinant(m);
  return [(m[4] * m[8] - m[5] * m[7]) * d, (m[2] * m[7] - m[1] * m[8]) * d, (m[1] * m[5] - m[2] * m[4]) * d, (m[5] * m[6] - m[3] * m[8]) * d, (m[0] * m[8] - m[2] * m[6]) * d, (m[2] * m[3] - m[0] * m[5]) * d,
    (m[3] * m[7] - m[4] * m[6]) * d, (m[1] * m[6] - m[0] * m[7]) * d, (m[0] * m[4] - m[1] * m[3]) * d];
}
const diagonal = (a, b = a, c = a) => [a, 0, 0, 0, b, 0, 0, 0, c];

// Shapes ------------------------------------------------------------------------------------------------

/** A convex thing: corners and faces, or a point or line made thick. */
class Shape {
  constructor(verts, faces = [], radius = 0) {
    this.verts = Float64Array.from(verts.flat()); this.n = verts.length; this.faces = faces; this.radius = radius;
    this.round = !faces.length;
    this.bound = most(verts.map(len3)) + radius;
    // The way out of each face, and one of each way an edge runs.
    this.normals = Float64Array.from(faces.flatMap((f) => {
      let x = [0, 0, 0];
      for (let k = 1; k < f.length - 1; k++) x = add3(x, cross3(sub3(verts[f[k]], verts[f[0]]), sub3(verts[f[k + 1]], verts[f[0]])));
      return unit3(x);
    }));
    this.edges = [];
    const ways = [], seen = new Set();
    for (const f of faces) for (let i = 0; i < f.length; i++) {
      const a = Math.min(f[i], f[(i + 1) % f.length]), b = Math.max(f[i], f[(i + 1) % f.length]), key = a * 100_000 + b;
      if (seen.has(key)) continue;
      seen.add(key); this.edges.push([a, b]);
      const d = unit3(sub3(verts[b], verts[a]));
      if (!ways.some((w) => Math.abs(dot3(w, d)) > 0.999)) ways.push(d);
    }
    this.ways = Float64Array.from(ways.flat());
  }
}

/** A convex solid as its faces, each a ring of points, outside counter-clockwise. */
class Solid3 {
  constructor(faces) { this.faces = faces; }
  static box(s) {
    const p = (x, y, z) => [x * s[0] / 2, y * s[1] / 2, z * s[2] / 2];
    return new Solid3([[p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)], [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)], [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)],
      [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)], [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)]]);
  }
  /** The smallest convex solid around some points. Only the farthest points in many directions are used. */
  static hull(points, directions = 28) {
    const pick = [];
    for (let i = 0; i < directions; i++) {
      const y = 1 - 2 * (i + 0.5) / directions, r = Math.sqrt(1 - y * y), a = i * 2.39996, d = [Math.cos(a) * r, y, Math.sin(a) * r];
      let best = points[0], long = -Infinity;
      for (const p of points) { const x = dot3(p, d); if (x > long) { long = x; best = p; } }
      if (!pick.some((p) => far2(p, best) < 1e-10)) pick.push(best);
    }
    const faces = [], seen = [], n = pick.length, size = most(pick.map(len3)), near = Math.max(1e-6, size * 1e-4), plain = () => Solid3.box(Array(3).fill(Math.max(0.01, size)));
    if (n < 4) return plain();
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
      let m = cross3(sub3(pick[j], pick[i]), sub3(pick[k], pick[i]));
      if (dot3(m, m) < 1e-14) continue;
      m = unit3(m);
      let d = dot3(m, pick[i]), above = false, below = false;
      for (const p of pick) { const s = dot3(m, p) - d; if (s > near) above = true; if (s < -near) below = true; if (above && below) break; }
      if (above === below) continue;
      if (above) { m = mul3(m, -1); d = -d; }
      if (seen.some((s) => dot3(s[0], m) > 0.9999 && Math.abs(s[1] - d) < near * 4)) continue;
      seen.push([m, d]);
      faces.push(Solid3.ring(pick.filter((p) => Math.abs(dot3(m, p) - d) <= near * 2), m));
    }
    return faces.length >= 4 ? new Solid3(faces) : plain();
  }
  /** Points of one plane, in order round their middle. */
  static ring(p, n) {
    const mid = mul3(p.reduce(add3, [0, 0, 0]), 1 / p.length), u = unit3(Math.abs(n[0]) < 0.8 ? cross3(n, [1, 0, 0]) : cross3(n, [0, 1, 0])), w = cross3(n, u);
    return p.map((q) => [Math.atan2(dot3(sub3(q, mid), w), dot3(sub3(q, mid), u)), q]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  /** What is left on the near side of a plane: points with n.p <= d. */
  cut(n, d) {
    const out = [], rim = [];
    let changed = false;
    for (const f of this.faces) {
      const g = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length], x = dot3(n, a) - d, y = dot3(n, b) - d;
        if (x <= 1e-7) g.push(a); else changed = true;
        if ((x < -1e-7 && y > 1e-7) || (x > 1e-7 && y < -1e-7)) { const p = mix3(a, b, x / (x - y)); g.push(p); rim.push(p); } else if (Math.abs(x) <= 1e-7) rim.push(a);
      }
      if (g.length >= 3) out.push(g);
    }
    if (!changed) return this;
    const one = [];
    for (const p of rim) if (!one.some((q) => far2(q, p) < 1e-10)) one.push(p);
    if (one.length >= 3 && out.length) out.push(Solid3.ring(one, n));
    return new Solid3(out);
  }
  /** Volume, middle of weight, and the turning weight about that middle for a density of one. */
  weigh() {
    const o = this.faces[0]?.[0] ?? [0, 0, 0];
    let volume = 0, middle = [0, 0, 0], xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0;
    for (const f of this.faces) for (let i = 1; i < f.length - 1; i++) {
      const a = sub3(f[0], o), b = sub3(f[i], o), c = sub3(f[i + 1], o), v = dot3(a, cross3(b, c)) / 6, s = add3(add3(a, b), c);
      volume += v; middle = add3(middle, mul3(s, v / 4));
      const second = (i, j) => v / 20 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + s[i] * s[j]);
      xx += second(0, 0); yy += second(1, 1); zz += second(2, 2); xy += second(0, 1); yz += second(1, 2); zx += second(2, 0);
    }
    if (!(volume > 1e-12)) return { volume: 0, middle: o, inertia: diagonal(1) };
    const m = mul3(middle, 1 / volume);
    xx -= volume * m[0] * m[0]; yy -= volume * m[1] * m[1]; zz -= volume * m[2] * m[2];
    xy -= volume * m[0] * m[1]; yz -= volume * m[1] * m[2]; zx -= volume * m[2] * m[0];
    return { volume, middle: add3(m, o), inertia: [yy + zz, -xy, -zx, -xy, xx + zz, -yz, -zx, -yz, xx + yy] };
  }
  about(m) { return new Solid3(this.faces.map((f) => f.map((p) => sub3(p, m)))); }
  /** Corners shared between faces, ready for contact. */
  shape(shrink = 1) {
    const verts = [], faces = [];
    for (const f of this.faces) {
      const idx = [];
      for (const p of f) {
        const q = mul3(p, shrink), i = verts.findIndex((v) => far2(v, q) < 1e-9);
        if (i < 0) { idx.push(verts.length); verts.push(q); } else if (idx.at(-1) !== i) idx.push(i);
      }
      if (idx.length >= 3) faces.push(idx);
    }
    return new Shape(verts, faces);
  }
  mesh(color) { const m = new Making(); for (const f of this.faces) m.addFace(f, color); return m.mesh; }
}

/** A ball or capsule as triangles. */
function roundMesh(r, half, color, around = 20, up = 14) {
  const m = new Making();
  for (let j = 0; j <= up; j++) {
    const a = j / up * PI - PI / 2;
    // The two halves of a capsule are drawn apart by its length.
    const y = Math.sin(a) * r + (j * 2 > up ? half : -half);
    for (let i = 0; i <= around; i++) {
      const b = i / around * 2 * PI, n = [Math.cos(a) * Math.cos(b), Math.sin(a), -Math.cos(a) * Math.sin(b)];
      m.positions.push(n[0] * r, y, n[2] * r); m.normals.push(...n); m.uvs.push(i / around, j / up); m.colors.push(...color);
    }
  }
  quilt(m.triangles, up, around);
  return m.mesh;
}
/** Two triangles for every square of a sheet of points, `across` squares in each of `rows` rows. */
function quilt(triangles, rows, across) {
  for (let j = 0; j < rows; j++) for (let i = 0; i < across; i++) { const a = j * (across + 1) + i, b = a + across + 1; triangles.push(a, a + 1, b + 1, a, b + 1, b); }
}

// Where two things touch --------------------------------------------------------------------------------

/** A shape in its place. Worked out again only when it has moved. */
class World3 {
  constructor(shape) {
    this.shape = shape;
    this.verts = new Float64Array(shape.verts.length); this.normals = new Float64Array(shape.normals.length); this.offsets = new Float64Array(shape.faces.length); this.ways = new Float64Array(shape.ways.length);
    this.low = [0, 0, 0]; this.high = [0, 0, 0]; this.mid = [NaN, 0, 0]; this.q = [0, 0, 0, 0]; this.m = null;
  }
  put(P, Q, i) {
    const { mid, q, shape: s } = this, p = i * 3, o = i * 4;
    if (mid[0] === P[p] && mid[1] === P[p + 1] && mid[2] === P[p + 2] && q[0] === Q[o] && q[1] === Q[o + 1] && q[2] === Q[o + 2] && q[3] === Q[o + 3]) return;
    mid[0] = P[p]; mid[1] = P[p + 1]; mid[2] = P[p + 2]; q[0] = Q[o]; q[1] = Q[o + 1]; q[2] = Q[o + 2]; q[3] = Q[o + 3];
    const m = this.m = table(q), { low, high, verts: v } = this;
    const carry = (from, to, x, y, z) => { for (let k = 0; k < from.length; k += 3) { const a = from[k], b = from[k + 1], c = from[k + 2]; to[k] = m[0] * a + m[1] * b + m[2] * c + x; to[k + 1] = m[3] * a + m[4] * b + m[5] * c + y; to[k + 2] = m[6] * a + m[7] * b + m[8] * c + z; } };
    carry(s.verts, v, mid[0], mid[1], mid[2]); carry(s.normals, this.normals, 0, 0, 0); carry(s.ways, this.ways, 0, 0, 0);
    for (let k = 0; k < this.offsets.length; k++) { const a = s.faces[k][0] * 3; this.offsets[k] = this.normals[k * 3] * v[a] + this.normals[k * 3 + 1] * v[a + 1] + this.normals[k * 3 + 2] * v[a + 2]; }
    for (let x = 0; x < 3; x++) { let a = Infinity, b = -Infinity; for (let k = x; k < v.length; k += 3) { if (v[k] < a) a = v[k]; if (v[k] > b) b = v[k]; } low[x] = a - s.radius; high[x] = b + s.radius; }
  }
  vert(i) { return [this.verts[i * 3], this.verts[i * 3 + 1], this.verts[i * 3 + 2]]; }
  normal(i) { return [this.normals[i * 3], this.normals[i * 3 + 1], this.normals[i * 3 + 2]]; }
}

/** The nearest places of two lines. */
function closest(p1, q1, p2, q2) {
  const d1 = sub3(q1, p1), d2 = sub3(q2, p2), r = sub3(p1, p2), a = dot3(d1, d1), e = dot3(d2, d2), f = dot3(d2, r);
  let s = 0, t = 0;
  if (a <= 1e-10) t = e <= 1e-10 ? 0 : clamp(f / e, 0, 1);
  else {
    const c = dot3(d1, r);
    if (e <= 1e-10) s = clamp(-c / a, 0, 1);
    else {
      const b = dot3(d1, d2), den = a * e - b * b;
      s = den > 1e-10 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  return [add3(p1, mul3(d1, s)), add3(p2, mul3(d2, t))];
}

/** How far a point is outside a solid, and the way out: [distance, way]. */
function distance(p, w) {
  const s = w.shape, count = s.faces.length;
  let deep = -Infinity, face = 0;
  for (let i = 0; i < count; i++) { const d = w.normals[i * 3] * p[0] + w.normals[i * 3 + 1] * p[1] + w.normals[i * 3 + 2] * p[2] - w.offsets[i]; if (d > deep) { deep = d; face = i; } }
  if (deep <= 0) return [deep, w.normal(face)];
  let best = Infinity, out = w.normal(face);
  for (let i = 0; i < count; i++) {
    const n = w.normal(i), d = dot3(n, p) - w.offsets[i];
    if (d <= 0) continue;
    const f = s.faces[i];
    let c = sub3(p, mul3(n, d)), inside = true;
    for (let k = 0; k < f.length && inside; k++) { const a = w.vert(f[k]); if (dot3(cross3(sub3(w.vert(f[(k + 1) % f.length]), a), sub3(c, a)), n) < -1e-7) inside = false; }
    if (!inside) {
      let near = Infinity, q = c;
      for (let k = 0; k < f.length; k++) { const e = closest(c, c, w.vert(f[k]), w.vert(f[(k + 1) % f.length]))[1], l = far2(e, c); if (l < near) { near = l; q = e; } }
      c = q;
    }
    const l = far(p, c);
    if (l < best) { best = l; out = l > 1e-6 ? mul3(sub3(p, c), 1 / l) : n; }
  }
  return [best, out];
}

/** How far the points `v` stay outside a plane. */
function gap(v, x, y, z, off) {
  let low = Infinity;
  for (let k = 0; k < v.length; k += 3) { const d = x * v[k] + y * v[k + 1] + z * v[k + 2]; if (d < low) low = d; }
  return low - off;
}
/** The gap along the direction across two edges, or -Infinity when they run alike. `least` is the gap to beat. */
const across = [0, 0, 0];
function crossed(wa, i, wb, j, least) {
  const a = wa.ways, b = wb.ways;
  let x = a[i + 1] * b[j + 2] - a[i + 2] * b[j + 1], y = a[i + 2] * b[j] - a[i] * b[j + 2], z = a[i] * b[j + 1] - a[i + 1] * b[j];
  let l = Math.sqrt(x * x + y * y + z * z);
  if (l < 0.02) return -Infinity;
  if (x * (wb.mid[0] - wa.mid[0]) + y * (wb.mid[1] - wa.mid[1]) + z * (wb.mid[2] - wa.mid[2]) < 0) l = -l;
  x /= l; y /= l; z /= l;
  let high = -Infinity, low = Infinity;
  const v = wa.verts, u = wb.verts;
  for (let k = 0; k < v.length; k += 3) { const d = x * v[k] + y * v[k + 1] + z * v[k + 2]; if (d > high) high = d; }
  for (let k = 0; k < u.length; k += 3) { const d = x * u[k] + y * u[k + 1] + z * u[k + 2]; if (d < low) { low = d; if (low - high <= least) return -Infinity; } }
  across[0] = x; across[1] = y; across[2] = z;
  return low - high;
}

const contact = (p, n, depth) => ({ p, n, depth });
const NONE = [];

/** `memory` is the pair's own: the gap that kept them apart last time is looked at first. */
function collide(wa, wb, margin, memory) {
  const a = wa.shape, b = wb.shape;
  if (a.round && b.round) {
    const [p, q] = closest(wa.vert(0), wa.vert(a.n - 1), wb.vert(0), wb.vert(b.n - 1)), d = sub3(q, p), l = len3(d), depth = a.radius + b.radius - l;
    if (depth < -margin) return NONE;
    const n = l > 1e-6 ? mul3(d, 1 / l) : [0, 1, 0];
    return [contact(mul3(add3(add3(p, mul3(n, a.radius)), sub3(q, mul3(n, b.radius))), 0.5), n, depth)];
  }
  if (a.round || b.round) {
    const [r, wr, ws] = a.round ? [a, wa, wb] : [b, wb, wa], p0 = wr.vert(0), p1 = wr.vert(r.n - 1);
    let at = [0];
    if (r.n > 1) {
      // Distance to a convex solid has one low place along a straight line: close in on it.
      let lo = 0, hi = 1;
      for (let i = 0; i < 18; i++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        if (distance(mix3(p0, p1, m1), ws)[0] < distance(mix3(p0, p1, m2), ws)[0]) hi = m2; else lo = m1;
      }
      at = [0, 1, (lo + hi) / 2];
    }
    const out = [];
    for (const k of at) {
      const c = mix3(p0, p1, k), [d, n] = distance(c, ws), depth = r.radius - d;
      if (depth < -margin) continue;
      const p = sub3(c, mul3(n, (d + r.radius) / 2));
      // The normal runs from the first thing to the second.
      if (!out.some((o) => far2(o.p, p) < 1e-4)) out.push(contact(p, a.round ? mul3(n, -1) : n, depth));
    }
    return out;
  }
  // Two solids: look for a gap along every face and every pair of edges.
  const plane = (x, y, i) => gap(y.verts, x.normals[i * 3], x.normals[i * 3 + 1], x.normals[i * 3 + 2], x.offsets[i]);
  if (memory.kind === 1 && plane(wa, wb, memory.i) > margin) return NONE;
  if (memory.kind === 2 && plane(wb, wa, memory.i) > margin) return NONE;
  if (memory.kind === 3 && crossed(wa, memory.i, wb, memory.j, margin) > margin) return NONE;
  memory.kind = 0;
  let sa = -Infinity, fa = 0, sb = -Infinity, fb = 0, se = -Infinity, ea = 0, eb = 0, axis = null;
  for (let i = 0; i < a.faces.length; i++) { const s = plane(wa, wb, i); if (s > sa) { sa = s; fa = i; if (s > margin) { memory.kind = 1; memory.i = i; return NONE; } } }
  for (let i = 0; i < b.faces.length; i++) { const s = plane(wb, wa, i); if (s > sb) { sb = s; fb = i; if (s > margin) { memory.kind = 2; memory.i = i; return NONE; } } }
  for (let i = 0; i < wa.ways.length; i += 3) for (let j = 0; j < wb.ways.length; j += 3) {
    const s = crossed(wa, i, wb, j, se);
    if (s <= se) continue;
    if (s > margin) { memory.kind = 3; memory.i = i; memory.j = j; return NONE; }
    se = s; axis = [...across]; ea = i; eb = j;
  }
  if (axis && se > Math.max(sa, sb) + 0.003) {
    const edge = (w, at, n) => {
      const along = [w.ways[at], w.ways[at + 1], w.ways[at + 2]];
      let best = -Infinity, out = [w.vert(0), w.vert(0)];
      for (const [i, j] of w.shape.edges) {
        const p = w.vert(i), q = w.vert(j);
        if (Math.abs(dot3(unit3(sub3(q, p)), along)) < 0.99) continue;
        const k = dot3(add3(p, q), n);
        if (k > best) { best = k; out = [p, q]; }
      }
      return out;
    };
    const [p, q] = closest(...edge(wa, ea, axis), ...edge(wb, eb, mul3(axis, -1)));
    return [contact(mul3(add3(p, q), 0.5), axis, -se)];
  }
  const flip = sb > sa + 0.001, [wr, wi, face] = flip ? [wb, wa, fb] : [wa, wb, fa], n = wr.normal(face), ring = wr.shape.faces[face];
  let best = Infinity, other = 0;
  for (let i = 0; i < wi.shape.faces.length; i++) { const d = dot3(wi.normal(i), n); if (d < best) { best = d; other = i; } }
  let poly = wi.shape.faces[other].map((i) => wi.vert(i));
  for (let k = 0; k < ring.length && poly.length; k++) {
    const p = wr.vert(ring[k]), q = wr.vert(ring[(k + 1) % ring.length]), side = unit3(cross3(sub3(q, p), n)), d = dot3(side, p), out = [];
    for (let i = 0; i < poly.length; i++) {
      const x = poly[i], y = poly[(i + 1) % poly.length], u = dot3(side, x) - d, v = dot3(side, y) - d;
      if (u <= 1e-6) out.push(x);
      if ((u < -1e-6 && v > 1e-6) || (u > 1e-6 && v < -1e-6)) out.push(mix3(x, y, u / (u - v)));
    }
    poly = out;
  }
  const out = [], way = flip ? mul3(n, -1) : n;
  for (const p of poly) { const sep = dot3(n, p) - wr.offsets[face]; if (sep <= margin) out.push(contact(sub3(p, mul3(n, sep / 2)), way, -sep)); }
  return four(out);
}

/** At most four points that keep the most of the patch: the deepest, the farthest from it, and the widest to each side. */
function four(c) {
  if (c.length <= 4) return c;
  let a = 0, b = 0, long = -1, left = 0, right = 0, high = 0, low = 0;
  c.forEach((x, i) => { if (x.depth > c[a].depth + 1e-5) a = i; });
  c.forEach((x, i) => { const d = far2(x.p, c[a].p); if (d > long) { long = d; b = i; } });
  left = right = a;
  c.forEach((x, i) => {
    const s = dot3(cross3(sub3(c[b].p, c[a].p), sub3(x.p, c[a].p)), c[a].n);
    if (s > high) { high = s; left = i; }
    if (s < low) { low = s; right = i; }
  });
  return [c[a], c[b], ...(left !== a ? [c[left]] : []), ...(right !== a ? [c[right]] : [])];
}

// Rigid bodies ------------------------------------------------------------------------------------------

const DT = 1 / 240, SHADES = ['#e8e4da', '#d9684a', '#3f7fb5', '#e2b04a', '#5a9a7a', '#8a6fb0'], WHITE = [1, 1, 1, 1];

/** The corners of a mesh the script made. */
function meshOf(things, id) {
  const m = things.meshes[id];
  if (!m?.positions.length) throw new EditError('that mesh is not there');
  return Array.from({ length: m.positions.length / 3 }, (_, i) => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]);
}

function readBodies(a, things, parts, meshes, joints) {
  const add = (j, kind, { size, r, h, at, turn, hull = null }) => {
    if (parts.length >= 600) throw new EditError('too many bodies, use at most 600');
    const color = linearLight(tint(j?.color, tint(SHADES[parts.length % SHADES.length], WHITE)));
    let shape, mesh, inertia, volume, middle = [0, 0, 0];
    if (kind === 'ball' || kind === 'sphere') {
      shape = new Shape([[0, 0, 0]], [], r); volume = 4.18879 * r * r * r; inertia = diagonal(0.4 * r * r); mesh = roundMesh(r, 0, color);
    } else if (kind === 'capsule') {
      const half = Math.max(0, h / 2), long = 2 * half + 2 * r, over = (3 * r * r + long * long) / 12;
      shape = new Shape([[0, -half, 0], [0, half, 0]], [], r); volume = PI * r * r * (2 * half) + 4.18879 * r * r * r;
      inertia = diagonal(over, r * r / 2, over); mesh = roundMesh(r, half, color);
    } else {
      let solid;
      if (hull) solid = Solid3.hull(hull);
      else if (kind === 'cylinder') {
        const p = [];
        for (let i = 0; i < 16; i++) { const q = i / 16 * 2 * PI; for (const y of [-h / 2, h / 2]) p.push([Math.cos(q) * r, y, Math.sin(q) * r]); }
        solid = Solid3.hull(p, 80);
      } else if (kind === 'box') solid = Solid3.box(size);
      else throw new EditError(`there is no body shape called ${kind.slice(0, 30)}`);
      const w = solid.weigh();
      if (w.volume <= 0) throw new EditError('a body has no volume');
      middle = w.middle; volume = w.volume; inertia = w.inertia.map((x) => x / volume);
      solid = solid.about(middle); shape = solid.shape(); mesh = solid.mesh(color);
    }
    const p = { shape, at: add3(at, act(turn, middle)), turn, mass: number(j, 'mass', volume * 1000, 1e-4, 1e7), friction: number(j, 'friction', 0.5, 0, 2), bounce: number(j, 'bounce', 0.3, 0, 1),
      v: place(j, 'velocity', [0, 0, 0]), w: mul3(place(j, 'spin', [0, 0, 0]), PI / 180), release: number(j, 'release', 0, 0, 1e4), keys: null, invMass: 0, inertia: diagonal(0) };
    const keyed = Array.isArray(j?.keys) && j.keys.length > 0;
    if (keyed) { p.keys = new Path3(j, at, vector(j, 'turn', [0, 0, 0])); const k = p.keys.at(0); p.at = k.at; p.turn = turned(k.turn); }
    // The turning weight is kept undone, in the body's own frame, and is all zero for what cannot move.
    if (!flag(j, 'fixed') && !keyed) { p.invMass = 1 / p.mass; p.inertia = inverse(inertia.map((x) => x * p.mass)); }
    parts.push(p); meshes.push(mesh);
    return p;
  };
  for (const b of list(a, 'bodies', 600)) {
    const id = b?.shape?.mesh, hull = Number.isInteger(id) ? meshOf(things, id) : null;
    add(b, hull ? 'hull' : words(b, 'shape', 'box'), { size: within(vector(b, 'size', [0.5, 0.5, 0.5]), 0.005, 200), r: number(b, 'r', 0.25, 0.005, 100), h: number(b, 'h', 0.5, 0.005, 200),
      at: place(b, 'at', [0, 1, 0]), turn: turned(vector(b, 'turn', [0, 0, 0])), hull });
  }
  const joint = (a, b, la, lb) => ({ a, b, la, lb, axisA: null, axisB: null, length: -1 });
  for (const c of list(a, 'chains', 20)) {
    const from = place(c, 'from', [0, 2, 0]), to = place(c, 'to', [1, 2, 0]), n = count(c, 'links', 12, 1, 200), step = mul3(sub3(to, from), 1 / n), l = len3(step), r = number(c, 'r', 0.03, 0.005, 5);
    if (l < 1e-3) throw new EditError('a chain needs two places apart');
    const turn = between([0, 1, 0], mul3(step, 1 / l)), first = parts.length, link = { ...c, mass: number(c, 'mass', 0.2, 0.001, 1e5) };
    for (let i = 0; i < n; i++) {
      add(link, 'capsule', { r, h: Math.max(0, l - r * 2), at: add3(from, mul3(step, i + 0.5)), turn });
      joints.push(i === 0 ? joint(first, -1, [0, -l / 2, 0], from) : joint(first + i - 1, first + i, [0, l / 2, 0], [0, -l / 2, 0]));
    }
    if (flag(c, 'pinEnd')) joints.push(joint(first + n - 1, -1, [0, l / 2, 0], to));
  }
  for (const d of list(a, 'dominoes', 10)) {
    let path = (Array.isArray(d?.path) ? d.path : []).slice(0, 200).filter((v) => Array.isArray(v) && real(v[0]) && real(v[1]));
    if (path.length < 2) path = [[-1.5, 0], [1.5, 0]];
    const n = count(d, 'count', 20, 2, 400), size = within(vector(d, 'size', [0.1, 0.5, 0.25]), 0.01, 20), y = number(a, 'floor', 0, -1000, 1000), tile = { ...d, bounce: number(d, 'bounce', 0.05, 0, 1) };
    // Evenly along the line, by length.
    const lengths = [0];
    for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const total = Math.max(1e-3, lengths.at(-1));
    for (let i = 0; i < n; i++) {
      const s = total * i / (n - 1);
      let k = 1;
      while (k < path.length - 1 && lengths[k] < s) k++;
      const u = (s - lengths[k - 1]) / Math.max(1e-5, lengths[k] - lengths[k - 1]), p = path[k - 1], q = path[k], x = q[0] - p[0], z = q[1] - p[1], turn = spin(-Math.atan2(z, x), [0, 1, 0]);
      const made = add(tile, 'box', { size, at: [p[0] + x * u, y + size[1] / 2, p[1] + z * u], turn });
      if (i === 0) {
        // A tap high on the first one.
        const push = number(d, 'push', 1.2, 0, 50), along = act(turn, [1, 0, 0]);
        made.w = mul3(cross3([0, 1, 0], along), push * 3); made.v = mul3(along, push * size[1] * 1.5); made.release = number(d, 'start', 0.2, 0, 1e4);
      }
    }
  }
  for (const j of list(a, 'joints', 600)) {
    const ia = count(j, 'a', 0, 0, 599), ib = count(j, 'b', -1, -1, 599);
    if (ia >= parts.length || ib >= parts.length || ia === ib) throw new EditError('a joint names a body that is not there');
    const pa = parts[ia], pb = parts[ib], at = place(j, 'at', pa.at), k = joint(ia, ib, act(undo(pa.turn), sub3(at, pa.at)), pb ? act(undo(pb.turn), sub3(at, pb.at)) : at);
    switch (words(j, 'type', 'ball')) {
      case 'hinge': {
        const axis = vector(j, 'axis', [0, 0, 1]), n = len3(axis) > 1e-6 ? unit3(axis) : [0, 0, 1];
        k.axisA = act(undo(pa.turn), n); k.axisB = pb ? act(undo(pb.turn), n) : n;
        break;
      }
      case 'rod':
        // A stiff rod from the first body's middle to the point.
        k.la = [0, 0, 0]; k.lb = pb ? [0, 0, 0] : at; k.length = far(pa.at, pb ? pb.at : at);
        break;
      case 'ball': break;
      default: throw new EditError("joints are 'ball', 'hinge' or 'rod'");
    }
    joints.push(k);
  }
}

// One contact in the solver's list: three directions (out, and two along the touch), how each turns the two bodies, and what it pushed.
const ROW = 60, NORMAL = 0, SIDE = 3, SIDE2 = 6, MASS = 45, MU = 48, TARGET = 49, PUSH = 50, JN = 51, J1 = 52, J2 = 53, JP = 54, IMA = 55, IMB = 56, RA = 57;
/** How fast the two places of a contact move apart along one of its directions. */
function along(R, o, d, v, w, a, b) {
  const n = o + d, x = o + 9 + d * 2;
  return R[n] * (v[b] - v[a]) + R[n + 1] * (v[b + 1] - v[a + 1]) + R[n + 2] * (v[b + 2] - v[a + 2]) + w[b] * R[x + 3] + w[b + 1] * R[x + 4] + w[b + 2] * R[x + 5] - w[a] * R[x] - w[a + 1] * R[x + 1] - w[a + 2] * R[x + 2];
}
function give(R, o, d, j, v, w, a, b) {
  const n = o + d, x = o + 27 + d * 2, ja = j * R[o + IMA], jb = j * R[o + IMB];
  v[a] -= R[n] * ja; v[a + 1] -= R[n + 1] * ja; v[a + 2] -= R[n + 2] * ja; w[a] -= R[x] * j; w[a + 1] -= R[x + 1] * j; w[a + 2] -= R[x + 2] * j;
  v[b] += R[n] * jb; v[b + 1] += R[n + 1] * jb; v[b + 2] += R[n + 2] * jb; w[b] += R[x + 3] * j; w[b + 1] += R[x + 4] * j; w[b + 2] += R[x + 5] * j;
}

export class RigidSim extends Simulation {
  static make(a, things) {
    const parts = [], meshes = [], joints = [];
    readBodies(a, things, parts, meshes, joints);
    if (!parts.length) throw new EditError('sim.bodies needs bodies, chains or dominoes');
    return new RigidSim(a, parts, meshes, joints);
  }

  /** `burst` is where a shattered thing is struck, and how its first `count` parts are thrown when it breaks. */
  constructor(a, parts, meshes, joints, burst = null) {
    super();
    const n = parts.length;
    if (n > 600) throw new EditError('too many bodies, use at most 600');
    this.parts = parts; this.pieces = meshes; this.joints = joints; this.burst = burst; this.seconds = secondsOf(a); this.found = [];
    this.floor = floorOf(a); this.gravity = number(a, 'gravity', 9.81, -100, 100); this.wind = place(a, 'wind', [0, 0, 0]); this.drag = number(a, 'drag', 0.6, 0, 30);
    this.blasts = list(a, 'blasts', 50).map((b) => ({ t: number(b, 't', 1), at: place(b, 'at', [0, 0, 0]), strength: number(b, 'strength', 5, -100, 100), radius: number(b, 'radius', 2, 0.05, 100) }));
    this.pulls = list(a, 'pulls', 20).map((b) => ({ at: place(b, 'at', [0, 0, 0]), strength: number(b, 'strength', 5, -100, 100), from: number(b, 'from', 0), to: number(b, 'to', 1e9) }));
    this.jointed = new Set(joints.filter((j) => j.b >= 0).map((j) => Math.min(j.a, j.b) * 1000 + Math.max(j.a, j.b)));
    budget(this.seconds / DT * n, 1.5e6, 'the number of bodies or seconds');
    const s = this.s = { p: new Float64Array(n * 3), q: new Float64Array(n * 4), v: new Float64Array(n * 3), w: new Float64Array(n * 3), free: new Uint8Array(n), quiet: new Int32Array(n), struck: new Float64Array(n).fill(-1) };
    /** What each contact pushed with last step, to begin from this step: by pair, [x, y, z, n, t1, t2] with the place in the first body's frame. */
    this.kept = new Map();
    parts.forEach((p, i) => { s.p.set(p.at, i * 3); s.q.set(p.turn, i * 4); if (p.release <= 0 && p.invMass > 0) { s.free[i] = 1; s.v.set(p.v, i * 3); s.w.set(p.w, i * 3); } });
    this.worlds = parts.map((p) => new World3(p.shape)); this.memory = new Map(); this.rows = new Float64Array(ROW * 64);
    this.take = new Recording({ seconds: this.seconds, dt: DT, bytes: n * 400 + 64,
      save: () => ({ s: Object.fromEntries(Object.entries(s).map(([k, x]) => [k, x.slice()])), kept: this.kept }),
      load: (was) => { for (const k in s) s[k].set(was.s[k]); this.kept = was.kept; },
      step: (k, first) => this.step(k, first) });
  }
  get hits() {
    this.take.go(this.take.last);
    return this.found.filter((h) => h.t <= this.seconds).sort((a, b) => a.t - b.t);
  }

  /** Pieces of a box or a convex shape that come apart at a time, struck at a point. */
  static shatter(a, things) {
    const id = a.shape?.mesh, whole = Number.isInteger(id) ? Solid3.hull(meshOf(things, id), 48) : Solid3.box(within(vector(a, 'size', [1.2, 0.8, 0.06]), 0.01, 50));
    const all = whole.faces.flat(), low = [0, 1, 2].map((x) => least(all.map((p) => p[x]))), high = [0, 1, 2].map((x) => most(all.map((p) => p[x])));
    const at = place(a, 'at', [0, 1.2, 0]), turn = turned(vector(a, 'turn', [0, 0, 0])), when = number(a, 'break', 1, 0, 1e4), hit = place(a, 'point', at), local = act(undo(turn), sub3(hit, at));
    const n = count(a, 'pieces', 40, 2, 250), reach = Math.max(...sub3(high, low)), r = new Chance(seedOf(a)), seeds = [];
    // Small near the blow, large far from it.
    for (let i = 0; i < n; i++) seeds.push(within(i < Math.trunc(n * 3 / 5) ? add3(local, mul3(r.ball(), reach * 0.28)) : low.map((l, x) => r.next(l, high[x])), low, high));
    const color = linearLight(tint(a.color, [0.75, 0.82, 0.86, 1])), parts = [], meshes = [], joints = [];
    seeds.forEach((s, i) => {
      let cell = whole;
      for (let j = 0; j < n && cell.faces.length; j++) {
        if (j === i) continue;
        const d = sub3(seeds[j], s), l = len3(d);
        if (l < 1e-5) { if (j < i) cell = new Solid3([]); continue; }
        const way = mul3(d, 1 / l);
        cell = cell.cut(way, dot3(way, mix3(s, seeds[j], 0.5)));
      }
      const w = cell.weigh();
      if (cell.faces.length < 4 || w.volume < reach * reach * reach * 1e-7) return;
      const about = cell.about(w.middle), density = number(a, 'density', 2500, 1, 30000), mass = w.volume * density;
      // Held a hair smaller than drawn, so that neighbours do not push each other apart.
      parts.push({ shape: about.shape(0.97), at: add3(at, act(turn, w.middle)), turn, mass, invMass: 1 / mass, inertia: inverse(w.inertia.map((x) => x * density)),
        friction: number(a, 'friction', 0.6, 0, 2), bounce: number(a, 'bounce', 0.2, 0, 1), release: Math.max(1e-6, when), v: [0, 0, 0], w: [0, 0, 0], keys: null });
      meshes.push(about.mesh(color));
    });
    const many = parts.length;
    readBodies(a, things, parts, meshes, joints);
    return new RigidSim(a, parts, meshes, joints, { t: when, at: hit, strength: number(a, 'strength', 3, 0, 60), push: place(a, 'push', [0, 0, 0]), count: many });
  }

  step(k, first) {
    const t = k * DT, { parts, s, worlds, gravity, wind, burst, floor, joints } = this, n = parts.length, { p: P, q: Q, v: V, w: W, free, quiet } = s;
    const invM = new Float64Array(n + 1), invI = new Float64Array((n + 1) * 9), windy = wind.some((x) => x !== 0);
    for (let i = 0; i < n; i++) {
      const p = parts[i], o = i * 3;
      if (p.keys) {
        const a = p.keys.at(t), b = p.keys.at(t + DT);
        P.set(a.at, o); V.set(mul3(sub3(b.at, a.at), 1 / DT), o);
        const d = after(turned(b.turn), undo(Q.subarray(i * 4, i * 4 + 4))), sign = d[3] < 0 ? -1 : 1;
        W.set([d[0] * 2 * sign / DT, d[1] * 2 * sign / DT, d[2] * 2 * sign / DT], o);
        continue;
      }
      if (p.invMass === 0) continue;
      if (!free[i]) {
        if (p.release > t) continue;
        free[i] = 1; V.set(p.v, o); W.set(p.w, o); quiet[i] = 0;
        if (burst && i < burst.count) {
          // Thrown out from the blow, the nearest hardest.
          const r = new Chance(i * 131 + 7), d = sub3(p.at, burst.at), l = len3(d), near = 1 / (1 + l * l * 3), hard = burst.strength * near * r.next(0.7, 1.3), way = l > 1e-4 ? mul3(d, 1 / l) : [0, 1, 0], turn = r.ball();
          for (let x = 0; x < 3; x++) { V[o + x] += way[x] * hard + burst.push[x] * near; W[o + x] += turn[x] * burst.strength * 3 * near; }
          if (first && i === 0) this.found.push({ t, force: 1, body: 0 });
        }
      }
      invM[i] = p.invMass;
      // The body's own table of turning weight, turned the way it lies now.
      const m = table(Q.subarray(i * 4, i * 4 + 4)), c = p.inertia, e = i * 9;
      for (let x = 0; x < 3; x++) {
        const a = m[x * 3] * c[0] + m[x * 3 + 1] * c[3] + m[x * 3 + 2] * c[6], b = m[x * 3] * c[1] + m[x * 3 + 1] * c[4] + m[x * 3 + 2] * c[7], d = m[x * 3] * c[2] + m[x * 3 + 1] * c[5] + m[x * 3 + 2] * c[8];
        for (let y = 0; y < 3; y++) invI[e + x * 3 + y] = a * m[y * 3] + b * m[y * 3 + 1] + d * m[y * 3 + 2];
      }
      const force = [0, -gravity, 0];
      if (windy) { const g = this.drag / Math.sqrt(Math.max(0.05, p.mass)); for (let x = 0; x < 3; x++) force[x] += (wind[x] - V[o + x]) * g; }
      for (const pull of this.pulls) if (t >= pull.from && t < pull.to) { const d = [pull.at[0] - P[o], pull.at[1] - P[o + 1], pull.at[2] - P[o + 2]], g = pull.strength / Math.max(0.2, len3(d)); for (let x = 0; x < 3; x++) force[x] += d[x] * g; }
      for (let x = 0; x < 3; x++) V[o + x] += force[x] * DT;
      for (const b of this.blasts) if (b.t >= t && b.t < t + DT) {
        const d = [P[o] - b.at[0], P[o + 1] - b.at[1], P[o + 2] - b.at[2]], l = len3(d);
        if (l < b.radius) { const g = b.strength * (1 - l / b.radius), way = l > 1e-4 ? mul3(d, 1 / l) : [0, 1, 0]; for (let x = 0; x < 3; x++) V[o + x] += way[x] * g; quiet[i] = 0; }
      }
    }
    // Who is near whom: along x, then the other two.
    const margins = new Float64Array(n), order = [];
    for (let i = 0; i < n; i++) { worlds[i].put(P, Q, i); margins[i] = Math.max(0.004, Math.hypot(V[i * 3], V[i * 3 + 1], V[i * 3 + 2]) * DT * 1.5); order.push(i); }
    order.sort((a, b) => worlds[a].low[0] - worlds[b].low[0] || a - b);
    const pairs = [];
    for (let x = 0; x < n; x++) {
      const i = order[x], a = worlds[i];
      for (let y = x + 1; y < n; y++) {
        const j = order[y], b = worlds[j], m = margins[i] + margins[j];
        if (b.low[0] > a.high[0] + m) break;
        if (invM[i] === 0 && invM[j] === 0) continue;
        if (b.low[1] > a.high[1] + m || a.low[1] > b.high[1] + m || b.low[2] > a.high[2] + m || a.low[2] > b.high[2] + m) continue;
        const key = Math.min(i, j) * 1000 + Math.max(i, j);
        if (!this.jointed.has(key)) pairs.push(key);
      }
    }
    pairs.sort((a, b) => a - b);

    const link = Int32Array.from({ length: n }, (_, i) => i), A = [], B = [], keys = [];
    const root = (i) => { while (link[i] !== i) { link[i] = link[link[i]]; i = link[i]; } return i; };
    const speed = (i, p) => {
      if (i >= n) return [0, 0, 0];
      const o = i * 3, x = p[0] - P[o], y = p[1] - P[o + 1], z = p[2] - P[o + 2];
      return [V[o] + W[o + 1] * z - W[o + 2] * y, V[o + 1] + W[o + 2] * x - W[o] * z, V[o + 2] + W[o] * y - W[o + 1] * x];
    };
    const turn = (e, x, at, R) => { for (let r = 0; r < 3; r++) R[at + r] = invI[e * 9 + r * 3] * x[0] + invI[e * 9 + r * 3 + 1] * x[1] + invI[e * 9 + r * 3 + 2] * x[2]; return x[0] * R[at] + x[1] * R[at + 1] + x[2] * R[at + 2]; };
    let R = this.rows;
    const add = (i, j, contacts, mu, e) => {
      if (!contacts.length) return;
      const key = i * 1024 + j, old = this.kept.get(key);
      let struck = 0, when = t;
      for (const c of contacts) {
        const o = A.length * ROW, nn = c.n, ra = [c.p[0] - P[i * 3], c.p[1] - P[i * 3 + 1], c.p[2] - P[i * 3 + 2]], rb = j < n ? [c.p[0] - P[j * 3], c.p[1] - P[j * 3 + 1], c.p[2] - P[j * 3 + 2]] : [0, 0, 0];
        if (o + ROW > R.length) { const more = new Float64Array(R.length * 2); more.set(R); R = this.rows = more; }
        const t1 = unit3(Math.abs(nn[0]) > 0.57 ? [nn[1], -nn[0], 0] : [0, nn[2], -nn[1]]);
        [nn, t1, cross3(nn, t1)].forEach((d, x) => {
          const xa = cross3(ra, d), xb = cross3(rb, d), at = o + x * 6;
          R.set(d, o + x * 3); R.set(xa, at + 9); R.set(xb, at + 12);
          const m = invM[i] + invM[j] + turn(i, xa, at + 27, R) + turn(j, xb, at + 30, R);
          R[o + MASS + x] = m > 1e-10 ? 1 / m : 0;
        });
        R.fill(0, o + TARGET, o + JP + 1);
        R[o + MU] = mu; R[o + IMA] = invM[i]; R[o + IMB] = invM[j]; R.set(ra, o + RA);
        const vn = dot3(sub3(speed(j, c.p), speed(i, c.p)), nn), gap = -c.depth, reaches = gap <= 0 || vn * DT < -gap;
        if (reaches && -vn > 0.35 && e > 0) {
          // The speed it has when it really touches, not the speed a step early or late.
          R[o + TARGET] = e * Math.sqrt(Math.max(0, vn * vn + 2 * gravity * Math.abs(nn[1]) * gap));
          // It still has the gap to fall before it turns back.
          if (gap > 0) R[o + PUSH] = -gap * (1 + e) / DT;
        } else R[o + TARGET] = gap > 0 ? -gap / DT : 0;
        if (c.depth > 0.001) R[o + PUSH] = Math.min(2, (c.depth - 0.001) * 0.2 / DT);
        if (reaches && -vn > struck) { struck = -vn; when = t + (gap > 0 && vn < 0 ? gap / -vn : 0); }
        if (old && R[o + TARGET] <= 0.01) {
          const local = act(undo(Q.subarray(i * 4, i * 4 + 4)), ra);
          let best = 0.0016, m = null;
          for (const x of old) { const d = far2(x, local); if (d < best) { best = d; m = x; } }
          if (m) { R[o + JN] = m[3]; R[o + J1] = m[4]; R[o + J2] = m[5]; }
        }
        A.push(i * 3); B.push(j * 3); keys.push(key);
      }
      // A new touch that is hard enough is a moment a sound can be put on.
      if (first && !old && struck > 0.3) {
        const fast = (x) => V[x * 3] ** 2 + V[x * 3 + 1] ** 2 + V[x * 3 + 2] ** 2, who = j < n && fast(j) > fast(i) ? j : i;
        if (when - s.struck[who] > 0.08) { this.found.push({ t: when, force: Math.min(1, struck / 5), body: who }); s.struck[who] = when; }
      }
      if (j < n && invM[i] > 0 && invM[j] > 0) link[root(i)] = root(j);
      // Something moved by the script wakes what it touches.
      if (j < n && (parts[i].keys || parts[j].keys) && far2(speed(i, contacts[0].p), speed(j, contacts[0].p)) > 0.001) { quiet[i] = 0; quiet[j] = 0; }
    };
    for (const key of pairs) {
      const i = Math.trunc(key / 1000), j = key % 1000;
      let memory = this.memory.get(key);
      if (!memory) this.memory.set(key, memory = { kind: 0, i: 0, j: 0 });
      add(i, j, collide(worlds[i], worlds[j], margins[i] + margins[j], memory), Math.sqrt(parts[i].friction * parts[j].friction), Math.max(parts[i].bounce, parts[j].bounce));
    }
    if (floor !== null) for (let i = 0; i < n; i++) {
      if (!(invM[i] > 0 && worlds[i].low[1] < floor + margins[i])) continue;
      const r = parts[i].shape.radius, v = worlds[i].verts, c = [];
      for (let x = 0; x < v.length; x += 3) if (v[x + 1] - r - floor < margins[i]) c.push(contact([v[x], (v[x + 1] - r + floor) / 2, v[x + 2]], [0, -1, 0], floor - (v[x + 1] - r)));
      add(i, n, four(c), parts[i].friction, parts[i].bounce);
    }

    const v = new Float64Array(n * 3 + 3), w = new Float64Array(n * 3 + 3), pv = new Float64Array(n * 3 + 3), pw = new Float64Array(n * 3 + 3), count = A.length;
    v.set(V); w.set(W);
    for (let r = 0, o = 0; r < count; r++, o += ROW) if (R[o + JN] !== 0) { give(R, o, NORMAL, R[o + JN], v, w, A[r], B[r]); give(R, o, SIDE, R[o + J1], v, w, A[r], B[r]); give(R, o, SIDE2, R[o + J2], v, w, A[r], B[r]); }
    const held = joints.map((j) => this.hold(j, invM, invI));
    for (let it = 0; it < 14; it++) {
      for (const h of held) {
        pinch(h, v, w, 0, 0, 0);
        // The same again for the drift, kept apart so that it adds no speed.
        pinch(h, pv, pw, h.bias[0], h.bias[1], h.bias[2]);
        for (const x of h.hinge) {
          // A hinge: no turning across the axis, and the two axes drawn into line.
          const { a, b } = h, d = x.d, j = (x.lean - (w[b] - w[a]) * d[0] - (w[b + 1] - w[a + 1]) * d[1] - (w[b + 2] - w[a + 2]) * d[2]) / x.m;
          for (let y = 0; y < 3; y++) { w[a + y] -= x.ia[y] * j; w[b + y] += x.ib[y] * j; }
        }
      }
      for (let r = 0, o = 0; r < count; r++, o += ROW) {
        const a = A[r], b = B[r], was = R[o + JN], jn = Math.max(0, was + (R[o + TARGET] - along(R, o, NORMAL, v, w, a, b)) * R[o + MASS]);
        R[o + JN] = jn;
        give(R, o, NORMAL, jn - was, v, w, a, b);
        let j1 = R[o + J1] - along(R, o, SIDE, v, w, a, b) * R[o + MASS + 1], j2 = R[o + J2] - along(R, o, SIDE2, v, w, a, b) * R[o + MASS + 2];
        const most = R[o + MU] * jn, long = Math.sqrt(j1 * j1 + j2 * j2);
        if (long > most) { const s = most / long; j1 *= s; j2 *= s; }
        give(R, o, SIDE, j1 - R[o + J1], v, w, a, b); give(R, o, SIDE2, j2 - R[o + J2], v, w, a, b);
        R[o + J1] = j1; R[o + J2] = j2;
        if (R[o + PUSH] !== 0 && it < 8) {
          let jp = R[o + JP] + (R[o + PUSH] - along(R, o, NORMAL, pv, pw, a, b)) * R[o + MASS];
          if (R[o + PUSH] > 0) jp = Math.max(0, jp);
          give(R, o, NORMAL, jp - R[o + JP], pv, pw, a, b);
          R[o + JP] = jp;
        }
      }
    }
    const kept = new Map();
    for (let r = 0, o = 0; r < count; r++, o += ROW) {
      if (!(R[o + JN] > 0)) continue;
      const i = A[r] / 3, k = [...act(undo(Q.subarray(i * 4, i * 4 + 4)), [R[o + RA], R[o + RA + 1], R[o + RA + 2]]), R[o + JN], R[o + J1], R[o + J2]], got = kept.get(keys[r]);
      if (got) got.push(k); else kept.set(keys[r], [k]);
    }
    this.kept = kept;
    // What has been still for half a second, with all it rests on, stays still.
    const awake = new Uint8Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      if (!(invM[i] > 0)) continue;
      if (v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2] < 0.0016 && w[o] * w[o] + w[o + 1] * w[o + 1] + w[o + 2] * w[o + 2] < 0.01) quiet[i]++; else quiet[i] = 0;
      if (quiet[i] < 120) awake[root(i)] = 1;
    }
    for (const j of joints) if (j.b >= 0 && (quiet[j.a] < 120 || quiet[j.b] < 120)) { awake[root(j.a)] = 1; awake[root(j.b)] = 1; }
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      const { keys: path } = parts[i];
      if (path) { for (let x = 0; x < 3; x++) P[o + x] += V[o + x] * DT; Q.set(turned(path.at(t + DT).turn), i * 4); continue; }
      if (invM[i] === 0) continue;
      if (!awake[root(i)]) { V.fill(0, o, o + 3); W.fill(0, o, o + 3); continue; }
      for (let x = 0; x < 3; x++) { V[o + x] = v[o + x]; W[o + x] = w[o + x]; P[o + x] += (v[o + x] + pv[o + x]) * DT; }
      const turn = [w[o] + pw[o], w[o + 1] + pw[o + 1], w[o + 2] + pw[o + 2]], l = len3(turn);
      if (l * DT > 1e-8) Q.set(unit4(after(spin(l * DT, mul3(turn, 1 / l)), Q.subarray(i * 4, i * 4 + 4))), i * 4);
    }
  }
  /** A joint: where its two points are now, and the push that holds them together. */
  hold(j, invM, invI) {
    const { p: P, q: Q } = this.s, n = this.parts.length, b = j.b < 0 ? n : j.b, qa = Q.subarray(j.a * 4, j.a * 4 + 4), qb = j.b < 0 ? STILL : Q.subarray(b * 4, b * 4 + 4);
    const ra = act(qa, j.la), rb = j.b < 0 ? [0, 0, 0] : act(qb, j.lb), pa = add3(P.subarray(j.a * 3, j.a * 3 + 3), ra), pb = j.b < 0 ? j.lb : add3(P.subarray(b * 3, b * 3 + 3), rb);
    const Ia = invI.subarray(j.a * 9, j.a * 9 + 9), Ib = invI.subarray(b * 9, b * 9 + 9), K = diagonal(invM[j.a] + invM[b]);
    // How the two places give when they are pushed along each axis.
    for (let c = 0; c < 3; c++) { const e = [0, 0, 0]; e[c] = 1; const x = cross3(by(Ia, cross3(ra, e)), ra), y = cross3(by(Ib, cross3(rb, e)), rb); for (let r = 0; r < 3; r++) K[r * 3 + c] += x[r] + y[r]; }
    let error = sub3(pb, pa), mass;
    if (j.length >= 0) {
      const l = Math.max(1e-5, len3(error)), u = mul3(error, 1 / l), m = dot3(u, by(K, u));
      error = mul3(u, l - j.length);
      mass = m > 1e-10 ? u.flatMap((x) => mul3(u, x / m)) : diagonal(0);
    } else mass = determinant(K) > 1e-20 ? inverse(K) : diagonal(0);
    const hinge = [];
    if (j.axisA) {
      const a = act(qa, j.axisA), c = act(qb, j.axisB), u = unit3(Math.abs(a[0]) < 0.8 ? cross3(a, [1, 0, 0]) : cross3(a, [0, 1, 0])), lean = cross3(a, c);
      for (const d of [u, cross3(a, u)]) { const ia = by(Ia, d), ib = by(Ib, d), m = dot3(d, ia) + dot3(d, ib); if (m >= 1e-10) hinge.push({ d, ia, ib, m, lean: dot3(lean, d) * 0.2 / DT }); }
    }
    return { a: j.a * 3, b: b * 3, ra, rb, mass, Ia, Ib, ma: invM[j.a], mb: invM[b], bias: mul3(error, 0.2 / DT), hinge };
  }

  /** Every body at a time: { p, q, v } in flat arrays. */
  moment(t) {
    if (this.now && Object.is(this.now.t, t)) return this.now;
    const { s, take } = this, { k, f } = take.place(t);
    take.go(k);
    const p = s.p.slice(), q = s.q.slice(), v = s.v.slice();
    if (f > 1e-4) {
      take.go(k + 1);
      for (let i = 0; i < p.length; i++) { p[i] += (s.p[i] - p[i]) * f; v[i] += (s.v[i] - v[i]) * f; }
      for (let i = 0; i < q.length; i += 4) q.set(slerp(q.subarray(i, i + 4), s.q.subarray(i, i + 4), f), i);
    }
    return (this.now = { t, p, q, v });
  }
  poses(t) { const { p, q } = this.moment(t); return this.parts.map((_, i) => new Pose([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], [q[i * 4], q[i * 4 + 1], q[i * 4 + 2], q[i * 4 + 3]])); }
  mesh(t) { return together(this.pieces, this.poses(t)); }
  points(t) { const { p } = this.moment(t); return Float32Array.from(this.parts.flatMap((part, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2], part.shape.bound])); }
  /** Speeds and weights, for checks. */
  momentum(t) { const { v } = this.moment(t), out = [0, 0, 0]; this.parts.forEach((p, i) => { if (p.invMass > 0) for (let x = 0; x < 3; x++) out[x] += v[i * 3 + x] * p.mass; }); return out; }
}

/** Pushes the two places of a joint together, until they move alike and the drift between them is made up. */
function pinch(h, v, w, bx, by, bz) {
  const { a, b, ra, rb, mass: m, Ia, Ib, ma, mb } = h;
  const x = v[b] + w[b + 1] * rb[2] - w[b + 2] * rb[1] - v[a] - w[a + 1] * ra[2] + w[a + 2] * ra[1] + bx;
  const y = v[b + 1] + w[b + 2] * rb[0] - w[b] * rb[2] - v[a + 1] - w[a + 2] * ra[0] + w[a] * ra[2] + by;
  const z = v[b + 2] + w[b] * rb[1] - w[b + 1] * rb[0] - v[a + 2] - w[a] * ra[1] + w[a + 1] * ra[0] + bz;
  const jx = -(m[0] * x + m[1] * y + m[2] * z), jy = -(m[3] * x + m[4] * y + m[5] * z), jz = -(m[6] * x + m[7] * y + m[8] * z);
  v[a] -= jx * ma; v[a + 1] -= jy * ma; v[a + 2] -= jz * ma; v[b] += jx * mb; v[b + 1] += jy * mb; v[b + 2] += jz * mb;
  let cx = ra[1] * jz - ra[2] * jy, cy = ra[2] * jx - ra[0] * jz, cz = ra[0] * jy - ra[1] * jx;
  w[a] -= Ia[0] * cx + Ia[1] * cy + Ia[2] * cz; w[a + 1] -= Ia[3] * cx + Ia[4] * cy + Ia[5] * cz; w[a + 2] -= Ia[6] * cx + Ia[7] * cy + Ia[8] * cz;
  cx = rb[1] * jz - rb[2] * jy; cy = rb[2] * jx - rb[0] * jz; cz = rb[0] * jy - rb[1] * jx;
  w[b] += Ib[0] * cx + Ib[1] * cy + Ib[2] * cz; w[b + 1] += Ib[3] * cx + Ib[4] * cy + Ib[5] * cz; w[b + 2] += Ib[6] * cx + Ib[7] * cy + Ib[8] * cz;
}

// Soft things made of points ----------------------------------------------------------------------------

/** Balls in the way of cloth, rope or blobs, still or moved by keys. */
const balls = (a) => list(a, 'balls', 20).map((b) => ({ path: new Path3(b, place(b, 'at', [0, 0, 0])), r: number(b, 'r', 0.3, 0.01, 50) }));

/** Things made of points: `p` is where each is and `old` where it was, three numbers a point. */
class PointSim extends Simulation {
  begin(points, { seconds, dt, step, more = {} }) {
    const p = this.p = Float64Array.from(points), old = this.old = p.slice(), extra = Object.keys(more);
    this.take = new Recording({ seconds, dt, bytes: p.length * 16, step,
      save: () => [p.slice(), old.slice(), ...extra.map((k) => more[k].slice())],
      load: (s) => { p.set(s[0]); old.set(s[1]); extra.forEach((k, i) => more[k].set(s[i + 2])); } });
  }
  /** Moves a point on by what it was doing. `i` is where its three numbers begin. */
  push(i, x, y, z, h, slow) {
    const { p, old } = this, hh = h * h, a = p[i], b = p[i + 1], c = p[i + 2];
    p[i] = a + (a - old[i]) * slow + x * hh; p[i + 1] = b + (b - old[i + 1]) * slow + y * hh; p[i + 2] = c + (c - old[i + 2]) * slow + z * hh;
    old[i] = a; old[i + 1] = b; old[i + 2] = c;
  }
  /** Keeps a point out of the floor and the balls, each { at, r }. */
  keepOut(i, floor, balls, thick) {
    const { p, old } = this;
    if (floor !== null && p[i + 1] < floor + thick) {
      p[i + 1] = floor + thick;
      old[i] += (p[i] - old[i]) * 0.6; old[i + 2] += (p[i + 2] - old[i + 2]) * 0.6;
    }
    for (const b of balls) {
      const x = p[i] - b.at[0], y = p[i + 1] - b.at[1], z = p[i + 2] - b.at[2], l = Math.sqrt(x * x + y * y + z * z), r = b.r + thick;
      if (l >= r) continue;
      const near = l > 1e-5 ? r / l : 0;
      p[i] = b.at[0] + x * near; p[i + 1] = b.at[1] + (near ? y * near : r); p[i + 2] = b.at[2] + z * near;
      for (let k = i; k < i + 3; k++) old[k] += (p[k] - old[k]) * 0.25;
    }
  }
  /** Draws two points together or apart to a length. `wa` and `wb` are 0 for a point that is held. */
  pull(a, b, wa, wb, length, much) {
    const { p } = this, x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], l = Math.sqrt(x * x + y * y + z * z);
    if (l < 1e-7 || wa + wb === 0) return;
    const k = (l - length) / l * much / (wa + wb), i = k * wa, j = k * wb;
    p[a] += x * i; p[a + 1] += y * i; p[a + 2] += z * i; p[b] -= x * j; p[b + 1] -= y * j; p[b + 2] -= z * j;
  }
  places(t) {
    if (this.now && Object.is(this.now.t, t)) return this.now.p;
    const { k, f } = this.take.place(t);
    this.take.go(k);
    const p = this.p.slice();
    if (f > 1e-4) { this.take.go(k + 1); for (let i = 0; i < p.length; i++) p[i] += (this.p[i] - p[i]) * f; }
    this.now = { t, p };
    return p;
  }
  /** Every point with a size of its own. */
  dots(t, size) { const p = this.places(t), out = new Float32Array(p.length / 3 * 4); for (let i = 0, o = 0; i < p.length; i += 3, o += 4) { out[o] = p[i]; out[o + 1] = p[i + 1]; out[o + 2] = p[i + 2]; out[o + 3] = size; } return out; }
}
const placed = (ball, t) => ball.map((b) => ({ at: b.path.at(t).at, r: b.r }));
const same = (color, n) => { const out = new Float32Array(n * 3); for (let i = 0; i < out.length; i++) out[i] = color[i % 3]; return out; };

export class ClothSim extends PointSim {
  constructor(a) {
    super();
    const [sx, sy] = pair(a, 'size', [2, 1.4]).map((x) => clamp(x, 0.05, 50)), cells = count(a, 'cells', 40, 4, 120);
    const nx = this.nx = Math.max(2, rounded(cells * Math.min(1, sx / sy))) + 1, ny = this.ny = Math.max(2, rounded(cells * Math.min(1, sy / sx))) + 1, n = nx * ny;
    this.color = linearLight(tint(a.color, [0.8, 0.16, 0.2, 1]));
    const flat = words(a, 'plane', 'wall') === 'table', at = place(a, 'at', [0, flat ? 1.5 : 1.8, 0]), p = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const u = i / (nx - 1), v = j / (ny - 1);
      // Row 0 is the top of a wall, or the far edge of a table.
      p.push(at[0] + (u - 0.5) * sx, at[1] + (flat ? 0 : (0.5 - v) * sy), at[2] + (flat ? (v - 0.5) * sy : (u * 17 % 1) * 0.002));
    }
    const free = new Uint8Array(n).fill(1), hold = (i) => { free[i] = 0; };
    switch (typeof a.pins === 'string' ? a.pins : Array.isArray(a.pins) ? 'list' : flat ? 'none' : 'top') {
      case 'top': for (let i = 0; i < nx; i++) hold(i); break;
      case 'corners': hold(0); hold(nx - 1); break;
      case 'left': for (let j = 0; j < ny; j++) hold(j * nx); break;
      case 'none': break;
      case 'list':
        for (const v of (Array.isArray(a.pins) ? a.pins : []).slice(0, 200)) if (Array.isArray(v) && real(v[0]) && real(v[1])) hold(rounded(clamp(v[1], 0, 1) * (ny - 1)) * nx + rounded(clamp(v[0], 0, 1) * (nx - 1)));
        break;
      default: throw new EditError("pins are 'top', 'corners', 'left', 'none' or a list of [u, v]");
    }
    const apart = (a, b) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]), links = [], soft = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const tie = (di, dj, into) => { const x = i + di, y = j + dj; if (x >= 0 && x < nx && y < ny) { const a = (j * nx + i) * 3, b = (y * nx + x) * 3; into.push([a, b, apart(a, b)]); } };
      tie(1, 0, links); tie(0, 1, links); tie(1, 1, links); tie(-1, 1, links); tie(2, 0, soft); tie(0, 2, soft);
    }
    this.rest = links;
    // Each point may never be farther from a pin than it was at the start: this is what keeps heavy cloth from stretching.
    const pins = [...free.keys()].filter((i) => !free[i]), tether = [];
    if (pins.length) for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      let best = pins[0], near = Infinity;
      for (const k of pins) { const d = apart(i * 3, k * 3); if (d < near) { near = d; best = k; } }
      tether.push([i * 3, best * 3, near * 1.01]);
    }
    const dt = 1 / 60, subs = 12, seconds = secondsOf(a);
    budget(seconds / dt * n * subs, 4e8, 'cells or seconds');
    const wind = place(a, 'wind', [0, 0, 0]), gust = number(a, 'gust', 0.5, 0, 5), gravity = number(a, 'gravity', 9.81, -100, 100), floor = floorOf(a), thick = number(a, 'thickness', 0.01, 0.001, 1), stiff = number(a, 'stiffness', 0.95, 0.1, 1), ball = balls(a);
    const blows = len3(wind), h = dt / subs, w = [0, 0, 0], g = [0, 0, 0];
    // As flat lists, which are far quicker to go through.
    const packed = (l) => ({ n: l.length, a: Int32Array.from(l, (c) => c[0]), b: Int32Array.from(l, (c) => c[1]), wa: Uint8Array.from(l, (c) => free[c[0] / 3]), wb: Uint8Array.from(l, (c) => free[c[1] / 3]), l: Float64Array.from(l, (c) => c[2]) });
    const L = packed(links), S = packed(soft), T = packed(tether), air = new Float64Array(n * 3);
    const all = (c, much) => { for (let i = 0; i < c.n; i++) this.pull(c.a[i], c.b[i], c.wa[i], c.wb[i], c.l[i], much); };
    this.begin(p, { seconds, dt, step: (k) => {
      const { p: q, old } = this;
      // The wind on each point, by how squarely the cloth there faces it.
      if (blows > 0) {
        const t = k * dt;
        air.fill(0);
        for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          const a = (j * nx + i) * 3, b = a + 3, d = a + nx * 3, c = d + 3;
          const ux = q[c] - q[a], uy = q[c + 1] - q[a + 1], uz = q[c + 2] - q[a + 2], vx = q[d] - q[b], vy = q[d + 1] - q[b + 1], vz = q[d + 2] - q[b + 2];
          let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
          const l = Math.sqrt(x * x + y * y + z * z);
          if (l < 1e-7) continue;
          x /= l; y /= l; z /= l;
          const mx = (q[a] + q[c]) / 2, my = (q[a + 1] + q[c + 1]) / 2, mz = (q[a + 2] + q[c + 2]) / 2;
          swirl(mx * 1.7 - wind[0] * t * 0.6, my * 1.7 - wind[1] * t * 0.6, mz * 1.7 - wind[2] * t * 0.6, t, w); swirl(mx * 2.6, my * 2.6, mz * 2.6, t * 1.7, g);
          const hard = 1 + gust * w[0], more = gust * blows * 0.35;
          const nx_ = wind[0] * hard + g[0] * more - (mx - (old[a] + old[c]) / 2) / h, ny_ = wind[1] * hard + g[1] * more - (my - (old[a + 1] + old[c + 1]) / 2) / h, nz_ = wind[2] * hard + g[2] * more - (mz - (old[a + 2] + old[c + 2]) / 2) / h;
          const face = (nx_ * x + ny_ * y + nz_ * z) * 3.2, fx = (x * face + nx_ * 0.25) / 4, fy = (y * face + ny_ * 0.25) / 4, fz = (z * face + nz_ * 0.25) / 4;
          air[a] += fx; air[a + 1] += fy; air[a + 2] += fz; air[b] += fx; air[b + 1] += fy; air[b + 2] += fz; air[c] += fx; air[c + 1] += fy; air[c + 2] += fz; air[d] += fx; air[d + 1] += fy; air[d + 2] += fz;
        }
      }
      for (let sub = 0; sub < subs; sub++) {
        const here = placed(ball, k * dt + (sub + 1) * h);
        for (let i = 0; i < n; i++) if (free[i]) this.push(i * 3, air[i * 3], air[i * 3 + 1] - gravity, air[i * 3 + 2], h, 0.999);
        all(S, 0.04); all(L, stiff);
        for (let i = 0; i < T.n; i++) {
          const a = T.a[i], b = T.b[i], x = q[a] - q[b], y = q[a + 1] - q[b + 1], z = q[a + 2] - q[b + 2], l = Math.sqrt(x * x + y * y + z * z);
          if (l > T.l[i]) { const s = T.l[i] / l; q[a] = q[b] + x * s; q[a + 1] = q[b + 1] + y * s; q[a + 2] = q[b + 2] + z * s; }
        }
        for (let i = L.n - 1; i >= 0; i--) this.pull(L.a[i], L.b[i], L.wa[i], L.wb[i], L.l[i], stiff * 0.6);
        for (let i = 0; i < n; i++) if (free[i]) this.keepOut(i * 3, floor, here, thick);
      }
    } });
  }
  mesh(t) {
    const p = this.places(t), { nx, ny } = this, uvs = [], triangles = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) uvs.push(i / (nx - 1), j / (ny - 1));
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; triangles.push(a, c, d, a, d, b); }
    return new Mesh({ positions: Float32Array.from(p), normals: shareNormals(p, triangles), uvs, triangles, colors: same(this.color, p.length / 3) });
  }
  points(t) { return this.dots(t, 0.01); }
  /** The most any thread is longer than it was cut, as a part of its length. */
  stretch(t) { const p = this.places(t); return most(this.rest.map(([a, b, l]) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]) / l - 1)); }
}

export class RopeSim extends PointSim {
  constructor(a) {
    super();
    const from = place(a, 'from', [-1, 2, 0]), to = place(a, 'to', [1, 2, 0]), n = count(a, 'links', 30, 1, 300), length = number(a, 'length', far(from, to) * 1.1, 0.01, 1000), p = [];
    for (let i = 0; i <= n; i++) p.push(...mix3(from, to, i / n));
    this.r = number(a, 'r', 0.02, 0.002, 2); this.color = linearLight(tint(a.color, [0.85, 0.66, 0.42, 1]));
    const pins = words(a, 'pins', 'both'), each = length / n, free = new Uint8Array(n + 1).fill(1);
    if (pins === 'start' || pins === 'both') free[0] = 0;
    if (pins === 'both') free[n] = 0;
    const dt = 1 / 60, subs = 20, seconds = secondsOf(a), h = dt / subs;
    budget(seconds / dt * (n + 1) * subs, 4e8, 'links or seconds');
    const wind = place(a, 'wind', [0, 0, 0]), blows = len3(wind), gravity = number(a, 'gravity', 9.81, -100, 100), thick = this.r, ball = balls(a), floor = floorOf(a), w = [0, 0, 0];
    this.begin(p, { seconds, dt, step: (k) => {
      const { p: q, old } = this;
      for (let sub = 0; sub < subs; sub++) {
        const t = k * dt + (sub + 1) * h, here = placed(ball, t);
        for (let i = 0; i <= n; i++) {
          if (!free[i]) continue;
          const o = i * 3;
          let x = 0, y = 0, z = 0;
          if (blows > 0) {
            swirl(q[o] * 2, q[o + 1] * 2, q[o + 2] * 2, t, w);
            x = (wind[0] + w[0] * blows * 0.4 - (q[o] - old[o]) / h) * 0.8; y = (wind[1] + w[1] * blows * 0.4 - (q[o + 1] - old[o + 1]) / h) * 0.8; z = (wind[2] + w[2] * blows * 0.4 - (q[o + 2] - old[o + 2]) / h) * 0.8;
          }
          this.push(o, x, y - gravity, z, h, 0.9995);
        }
        for (let pass = 0; pass < 4; pass++) for (let x = 0; x < n; x++) { const i = pass % 2 === 0 ? x : n - 1 - x; this.pull(i * 3, i * 3 + 3, free[i], free[i + 1], each, 1); }
        // A little stiffness, so it curves and does not kink.
        for (let i = 0; i < n - 1; i++) {
          const o = i * 3, l = Math.hypot(q[o + 6] - q[o], q[o + 7] - q[o + 1], q[o + 8] - q[o + 2]);
          if (l <= each * 2) this.pull(o, o + 6, free[i], free[i + 2], each * 2, 0.08);
        }
        for (let i = 0; i <= n; i++) if (free[i]) this.keepOut(i * 3, floor, here, thick);
      }
    } });
  }
  points(t) { return this.dots(t, this.r); }
  mesh(t) { return tube(this.places(t), this.r, this.r, this.color, 8); }
}

/** A round skin along a line of points. */
function tube(p, start, end, color, around) {
  const m = new Making(), n = p.length / 3, at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
  let side = [0, 0, 1];
  for (let i = 0; i < n; i++) {
    const d = sub3(at(Math.min(n - 1, i + 1)), at(Math.max(0, i - 1))), way = dot3(d, d) > 1e-12 ? unit3(d) : [0, 1, 0];
    // Carry the last side along so that the skin does not twist.
    let u = sub3(side, mul3(way, dot3(side, way)));
    if (dot3(u, u) < 1e-6) u = cross3(way, [1, 0, 0]);
    side = unit3(u);
    const q = cross3(way, side), along = i / Math.max(1, n - 1), r = start + (end - start) * along;
    for (let k = 0; k <= around; k++) {
      const a = k / around * 2 * PI, out = add3(mul3(side, Math.cos(a)), mul3(q, Math.sin(a)));
      m.positions.push(...add3(at(i), mul3(out, r))); m.normals.push(...out); m.colors.push(...color); m.uvs.push(k / around, along);
    }
  }
  quilt(m.triangles, n - 1, around);
  return m.mesh;
}

export class SoftSim extends PointSim {
  constructor(a) {
    super();
    let given = list(a, 'blobs', 24);
    if (!given.length) given = [{}];
    const [dirs, triangles] = sphere(2), n = this.count = dirs.length, blobs = this.blobs = given.length, seconds = this.seconds = secondsOf(a);
    this.triangles = triangles; this.found = [];
    const p = [], v = [], colors = this.colors = [], radius = [], rest = [], shades = ['#ff6b8a', '#ffc04d', '#4fd1c5', '#8a7dff', '#7fd857'];
    given.forEach((b, i) => {
      const at = place(b, 'at', [(i % 3) * 0.5 - 0.4, 1.4 + i * 0.6, 0]), r = number(b, 'r', 0.3, 0.02, 20), speed = place(b, 'velocity', [0, 0, 0]);
      colors.push(linearLight(tint(b?.color, tint(shades[i % shades.length], WHITE)))); radius.push(r);
      for (const d of dirs) { p.push(...add3(at, mul3(d, r))); v.push(...speed); rest.push(...mul3(d, r)); }
    });
    const R = this.rest = Float64Array.from(rest), dt = 1 / 60, subs = 10, h = dt / subs, many = n * blobs;
    budget(seconds / dt * many * subs, 2e8, 'the number of blobs or seconds');
    const turn = new Float64Array(blobs * 4), down = new Uint8Array(blobs), mids = new Float64Array(blobs * 3), size = new Float64Array(blobs);
    for (let b = 0; b < blobs; b++) { turn[b * 4 + 3] = 1; for (let i = b * n * 3; i < (b + 1) * n * 3; i++) size[b] += R[i] * R[i]; }
    const pull = number(a, 'stiffness', 0.3, 0.02, 1) * 0.07, gravity = number(a, 'gravity', 9.81, -100, 100), ball = balls(a), floor = floorOf(a);
    this.begin(p, { seconds, dt, more: { turn, down }, step: (k, first) => {
      const { p: q, old } = this;
      for (let sub = 0; sub < subs; sub++) {
        const t = k * dt + (sub + 1) * h, here = placed(ball, t);
        for (let i = 0; i < many; i++) this.push(i * 3, 0, -gravity, 0, h, 0.999);
        for (let b = 0; b < blobs; b++) {
          const from = b * n * 3, to = from + n * 3;
          let mx = 0, my = 0, mz = 0;
          for (let i = from; i < to; i += 3) { mx += q[i]; my += q[i + 1]; mz += q[i + 2]; }
          mx /= n; my /= n; mz /= n;
          mids[b * 3] = mx; mids[b * 3 + 1] = my; mids[b * 3 + 2] = mz;
          // How it lies now against how it was made, three columns.
          const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
          for (let i = from; i < to; i += 3) { const x = q[i] - mx, y = q[i + 1] - my, z = q[i + 2] - mz; for (let j = 0; j < 3; j++) { const r = R[i + j], d = c[j]; d[0] += x * r; d[1] += y * r; d[2] += z * r; } }
          // The turn that best matches how it lies now.
          let o = [...turn.subarray(b * 4, b * 4 + 4)];
          const columns = (q) => { const m = table(q); return [[m[0], m[3], m[6]], [m[1], m[4], m[7]], [m[2], m[5], m[8]]]; };
          for (let i = 0; i < 3; i++) {
            const m = columns(o), d = Math.abs(dot3(m[0], c[0]) + dot3(m[1], c[1]) + dot3(m[2], c[2])) + 1e-9, w = mul3(add3(add3(cross3(m[0], c[0]), cross3(m[1], c[1])), cross3(m[2], c[2])), 1 / d), angle = len3(w);
            if (angle < 1e-6) break;
            o = unit4(after(spin(angle, mul3(w, 1 / angle)), o));
          }
          turn.set(o, b * 4);
          // Also a stretch of the same volume, so it squashes wide as it is pressed flat.
          const m = columns(o), l = c.map((x) => mul3(x, 3 / size[b])), det = dot3(l[0], cross3(l[1], l[2])), same = det > 0.05 ? Math.cbrt(1 / det) : 0;
          const [g0, g1, g2] = m.map((x, i) => (same ? mix3(x, mul3(l[i], same), 0.75) : x));
          for (let i = from; i < to; i += 3) {
            const x = R[i], y = R[i + 1], z = R[i + 2];
            q[i] += (g0[0] * x + g1[0] * y + g2[0] * z + mx - q[i]) * pull; q[i + 1] += (g0[1] * x + g1[1] * y + g2[1] * z + my - q[i + 1]) * pull; q[i + 2] += (g0[2] * x + g1[2] * y + g2[2] * z + mz - q[i + 2]) * pull;
          }
        }
        // Blobs press on each other as soft balls.
        for (let b = 0; b < blobs; b++) for (let c = 0; c < blobs; c++) {
          if (c === b) continue;
          const reach = radius[c] * 1.02;
          for (let i = b * n * 3; i < (b + 1) * n * 3; i += 3) {
            const x = q[i] - mids[c * 3], y = q[i + 1] - mids[c * 3 + 1], z = q[i + 2] - mids[c * 3 + 2], l = Math.sqrt(x * x + y * y + z * z);
            if (l < reach && l > 1e-5) { const s = (reach - l) * 0.3 / l; q[i] += x * s; q[i + 1] += y * s; q[i + 2] += z * s; }
          }
        }
        for (let b = 0; b < blobs; b++) {
          let touch = false, speed = 0;
          for (let i = b * n * 3; i < (b + 1) * n * 3; i += 3) {
            if (floor !== null && q[i + 1] < floor) { touch = true; speed = Math.max(speed, (old[i + 1] - q[i + 1]) / h); }
            this.keepOut(i, floor, here, 0);
          }
          if (touch && !down[b] && speed > 0.5 && first) this.found.push({ t, force: Math.min(1, speed / 5), body: b });
          down[b] = touch ? 1 : 0;
        }
      }
    } });
    // They start with a speed of their own, which is in where they were before.
    for (let i = 0; i < v.length; i++) this.old[i] -= v[i] * h;
    this.take.keys[0] = this.take.save();
  }
  get hits() { this.take.go(this.take.last); return this.found.filter((x) => x.t <= this.seconds); }
  mesh(t) {
    const p = this.places(t), { count: n, blobs, rest } = this, triangles = [], colors = [], uvs = [];
    for (let b = 0; b < blobs; b++) {
      for (const i of this.triangles) triangles.push(i + b * n);
      for (let i = 0; i < n; i++) { const o = (b * n + i) * 3, d = unit3([rest[o], rest[o + 1], rest[o + 2]]); colors.push(...this.colors[b]); uvs.push(Math.atan2(d[2], d[0]) / 6.2832 + 0.5, d[1] / 2 + 0.5); }
    }
    return new Mesh({ positions: Float32Array.from(p), normals: shareNormals(p, triangles), uvs, triangles, colors });
  }
  points(t) {
    const p = this.places(t), { count: n, blobs, rest } = this, out = new Float32Array(blobs * 4);
    for (let b = 0; b < blobs; b++) {
      const o = b * n * 3, sum = [0, 0, 0];
      for (let i = 0; i < n * 3; i++) sum[i % 3] += p[o + i];
      out.set([...mul3(sum, 1 / n), Math.hypot(rest[o], rest[o + 1], rest[o + 2])], b * 4);
    }
    return out;
  }
}
/** A ball of triangles of nearly one size: [directions, triangles]. */
function sphere(times) {
  const g = 1.618034, p = [[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]].map(unit3);
  let f = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let i = 0; i < times; i++) {
    const mid = new Map(), out = [], half = (a, b) => { const key = Math.min(a, b) * 100_000 + Math.max(a, b); if (!mid.has(key)) { mid.set(key, p.length); p.push(unit3(add3(p[a], p[b]))); } return mid.get(key); };
    for (let j = 0; j < f.length; j += 3) { const [a, b, c] = f.slice(j, j + 3), x = half(a, b), y = half(b, c), z = half(c, a); out.push(a, x, z, b, y, x, c, z, y, x, y, z); }
    f = out;
  }
  return [p, f];
}

export class GrassSim extends PointSim {
  constructor(a) {
    super();
    const n = this.count = count(a, 'count', 600, 1, 4000), area = pair(a, 'area', [3, 2]).map((x) => clamp(x, 0.01, 100)), at = place(a, 'at', [0, 0, 0]), long = number(a, 'length', 0.3, 0.01, 20), bend = number(a, 'bend', 0.5, 0, 1);
    this.color = linearLight(tint(a.color, [0.36, 0.6, 0.22, 1]));
    const r = new Chance(seedOf(a)), p = [], length = this.length = [], lean = [];
    for (let i = 0; i < n; i++) {
      const x = r.next(-0.5, 0.5), z = r.next(-0.5, 0.5), root = [at[0] + x * area[0], at[1], at[2] + z * area[1]], l = long * r.next(0.6, 1.3), dx = r.next(-bend, bend), dz = r.next(-bend, bend), d = unit3([dx, 1, dz]);
      length.push(l); lean.push(d);
      for (let j = 0; j < 5; j++) p.push(...add3(root, mul3(d, l * j / 4)));
    }
    const dt = 1 / 60, subs = 3, seconds = secondsOf(a), h = dt / subs;
    budget(seconds / dt * n * 5 * subs, 3e8, 'count or seconds');
    const wind = place(a, 'wind', [1.5, 0, 0.3]), gust = number(a, 'gust', 1, 0, 5), g = [0, 0, 0];
    this.begin(p, { seconds, dt, step: (k) => {
      const { p: q } = this;
      for (let sub = 0; sub < subs; sub++) {
        const t = k * dt + (sub + 1) * h;
        for (let i = 0; i < n; i++) {
          const base = i * 15, l = length[i], each = l / 4, x = q[base], y = q[base + 1], z = q[base + 2], d = lean[i];
          // Gusts travel across the field.
          swirl(x * 0.9 - wind[0] * t * 0.7, y * 0.9 - wind[1] * t * 0.7, z * 0.9 - wind[2] * t * 0.7, t * 0.4, g);
          const hard = Math.max(0, 1 + gust * g[0]), ax = wind[0] * hard + g[1] * gust * 0.5, ay = wind[1] * hard, az = wind[2] * hard + g[2] * gust * 0.5;
          for (let j = 1; j < 5; j++) {
            const o = base + j * 3, high = j / 4, firm = 120 * (1.2 - high * 0.7) / Math.max(0.05, l * 3), up = l * high, w = 9 * high;
            this.push(o, ax * w + (x + d[0] * up - q[o]) * firm, ay * w + (y + d[1] * up - q[o + 1]) * firm, az * w + (z + d[2] * up - q[o + 2]) * firm, h, 0.985);
          }
          for (let o = base + 3; o < base + 15; o += 3) {
            const dx = q[o] - q[o - 3], dy = q[o + 1] - q[o - 2], dz = q[o + 2] - q[o - 1], s = each / Math.max(1e-7, Math.sqrt(dx * dx + dy * dy + dz * dz));
            q[o] = q[o - 3] + dx * s; q[o + 1] = q[o - 2] + dy * s; q[o + 2] = q[o - 1] + dz * s;
          }
        }
      }
    } });
  }
  points(t) { return this.dots(t, 0.004); }
  /** Each blade a thin ribbon that comes to a point. */
  mesh(t) {
    const p = this.places(t), m = new Making(), at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    for (let n = 0; n < this.count; n++) {
      const base = m.count, w = this.length[n] * 0.022, r = new Chance(n), q = r.next(0, 6.28), side = [Math.cos(q), 0, Math.sin(q)], shade = mul3(this.color, r.next(0.7, 1.25));
      for (let j = 0; j < 5; j++) {
        const here = at(n * 5 + j), d = sub3(at(n * 5 + Math.min(4, j + 1)), at(n * 5 + Math.max(0, j - 1))), out = cross3(side, d), normal = dot3(out, out) > 1e-12 ? unit3(out) : [0, 0, 1], half = w * (1 - j / 4 * 0.95), lit = mul3(shade, 0.45 + 0.55 * j / 4);
        for (const s of [-1, 1]) { m.positions.push(...add3(here, mul3(side, half * s))); m.normals.push(...normal); m.colors.push(...lit); m.uvs.push(s * 0.5 + 0.5, j / 4); }
      }
      for (let j = 0; j < 4; j++) { const a = base + j * 2; m.triangles.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    }
    return m.mesh;
  }
}
