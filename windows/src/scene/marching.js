// The surface of a field, by marching cubes: liquid, blobs and every shape cut out of another.
import { Mesh } from './parts.js';

/** Numbers that are not yet counted: a typed array that grows. */
class Grow {
  constructor(Kind) { this.Kind = Kind; this.a = new Kind(3072); this.n = 0; }
  push(x, y, z) {
    if (this.n + 3 > this.a.length) { const b = new this.Kind(this.a.length * 2); b.set(this.a); this.a = b; }
    const { a, n } = this;
    a[n] = x; a[n + 1] = y; a[n + 2] = z; this.n = n + 3;
  }
  get done() { return this.a.slice(0, this.n); }
}

/** The twelve edges of a cube: the corner each starts at and the way it runs. Corner bits are x, y, z. */
const edges = [[0, 0], [2, 0], [4, 0], [6, 0], [0, 1], [1, 1], [4, 1], [5, 1], [0, 2], [1, 2], [2, 2], [3, 2]];

/**
 * The 256 ways a surface can pass through a cube, worked out rather than typed in: on every face the crossings are
 * joined so that inside corners stay apart, and the joins are chained into rings. Two cubes that share a face
 * see the same corners, so they join it the same way and no crack can open.
 */
const cases = (() => {
  // The corners of each face, counter-clockwise seen from outside the cube.
  const faces = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];
  const edge = (a, b) => { const lo = Math.min(a, b), axis = (a ^ b) === 1 ? 0 : (a ^ b) === 2 ? 1 : 2; return edges.findIndex((e) => e[0] === lo && e[1] === axis); };
  return Array.from({ length: 256 }, (_, mask) => {
    const next = new Map(), inside = (c) => (mask >> c) & 1;
    for (const f of faces) for (let k = 0; k < 4; k++) {
      if (!inside(f[k]) || inside(f[(k + 3) % 4])) continue;
      // A run of inside corners starts here: join where it ends to where it starts.
      let j = k;
      while (inside(f[(j + 1) % 4])) j = (j + 1) % 4;
      next.set(edge(f[j], f[(j + 1) % 4]), edge(f[(k + 3) % 4], f[k]));
    }
    const used = [], triangles = [];
    while (next.size) {
      const first = Math.min(...next.keys()), ring = [first];
      let at = next.get(first);
      next.delete(first);
      while (at !== first) { ring.push(at); const to = next.get(at); next.delete(at); at = to; }
      used.push(...ring);
      for (let i = 1; i < ring.length - 1; i++) triangles.push(ring[0], ring[i + 1], ring[i]);
    }
    return { edges: used, triangles };
  });
})();

export const Marching = {
  /**
   * The surface where `values` cross `level`. Cells run x first, then y, then z; `size` counts the values along each side,
   * `low` is where the first one stands and `cell` how far apart they are. Inside is where a value is above the level,
   * as with how thick a liquid is (hand a distance field over with its sign turned and level 0).
   * With `closed` the outside of the grid counts as empty, so the surface never has a hole at the edge.
   */
  mesh(size, low, cell, level, values, closed = true) {
    const [nx, ny, nz] = size;
    if (!(nx > 1 && ny > 1 && nz > 1 && nx <= 1024 && ny <= 1024 && nz <= 1024 && values.length >= nx * ny * nz && cell > 0 && Number.isFinite(cell) && Number.isFinite(level))) return new Mesh();
    // One empty layer round the grid closes the surface.
    const pad = closed ? 1 : 0, gx = nx + 2 * pad, gy = ny + 2 * pad, gz = nz + 2 * pad, gxy = gx * gy;
    if (gxy * gz > 40_000_000) return new Mesh();
    const empty = level - Math.max(1e-6, Math.abs(level)), f = new Float32Array(gxy * gz).fill(empty);
    for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
      let from = nx * (y + ny * z), to = pad + gx * (y + pad + gy * (z + pad));
      for (let x = 0; x < nx; x++, from++, to++) { const a = values[from]; if (Number.isFinite(a)) f[to] = a; }
    }
    const sx = low[0] - pad * cell, sy = low[1] - pad * cell, sz = low[2] - pad * cell;
    // Which point of the mesh already stands on each edge: three edges start at every corner of the grid.
    const made = new Int32Array(f.length * 3).fill(-1), step = [1, gx, gxy], corner = Array.from({ length: 8 }, (_, c) => (c & 1) + (c >> 1 & 1) * gx + (c >> 2 & 1) * gxy);
    const positions = new Grow(Float32Array), normals = new Grow(Float32Array), uvs = [], triangles = new Grow(Uint32Array), ids = new Int32Array(12), g = [0, 0, 0], h = [0, 0, 0];
    const slope = (out, x, y, z) => {
      const i = x + gx * y + gxy * z;
      out[0] = (x + 1 < gx ? f[i + 1] : empty) - (x > 0 ? f[i - 1] : empty);
      out[1] = (y + 1 < gy ? f[i + gx] : empty) - (y > 0 ? f[i - gx] : empty);
      out[2] = (z + 1 < gz ? f[i + gxy] : empty) - (z > 0 ? f[i - gxy] : empty);
    };
    const [, c1, c2, c3, c4, c5, c6, c7] = corner;
    for (let z = 0; z < gz - 1; z++) for (let y = 0; y < gy - 1; y++) for (let x = 0, base = gx * (y + gy * z); x < gx - 1; x++, base++) {
      const mask = (f[base] > level ? 1 : 0) | (f[base + c1] > level ? 2 : 0) | (f[base + c2] > level ? 4 : 0) | (f[base + c3] > level ? 8 : 0)
        | (f[base + c4] > level ? 16 : 0) | (f[base + c5] > level ? 32 : 0) | (f[base + c6] > level ? 64 : 0) | (f[base + c7] > level ? 128 : 0);
      if (mask === 0 || mask === 255) continue;
      const t = cases[mask];
      for (const e of t.edges) {
        const c = edges[e][0], axis = edges[e][1], i = base + corner[c], key = i * 3 + axis;
        if (made[key] < 0) {
          const a = f[i], b = f[i + step[axis]];
          // Never quite on a corner, so no triangle is empty.
          const k = Math.min(0.999, Math.max(0.001, (level - a) / (b - a)));
          const px = x + (c & 1), py = y + (c >> 1 & 1), pz = z + (c >> 2 & 1);
          const ax = px + (axis === 0 ? k : 0), ay = py + (axis === 1 ? k : 0), az = pz + (axis === 2 ? k : 0);
          slope(g, px, py, pz); slope(h, px + (axis === 0 ? 1 : 0), py + (axis === 1 ? 1 : 0), pz + (axis === 2 ? 1 : 0));
          const ux = -(g[0] + (h[0] - g[0]) * k), uy = -(g[1] + (h[1] - g[1]) * k), uz = -(g[2] + (h[2] - g[2]) * k), l = Math.hypot(ux, uy, uz);
          made[key] = positions.n / 3;
          positions.push(sx + ax * cell, sy + ay * cell, sz + az * cell);
          if (l > 1e-12) normals.push(ux / l, uy / l, uz / l); else normals.push(0, 1, 0);
          uvs.push((ax + az) * cell, ay * cell);
        }
        ids[e] = made[key];
      }
      const r = t.triangles;
      for (let i = 0; i < r.length; i += 3) triangles.push(ids[r[i]], ids[r[i + 1]], ids[r[i + 2]]);
    }
    return new Mesh({ positions: positions.done, normals: normals.done, uvs: Float32Array.from(uvs), triangles: triangles.done });
  },
};
