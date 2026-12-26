import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Marching } from '../src/scene/marching.js';

const at = (m, i) => m.positions.subarray(i * 3, i * 3 + 3);
const volume = (m) => {
  let v = 0;
  for (let i = 0; i < m.triangles.length; i += 3) { const a = at(m, m.triangles[i]), b = at(m, m.triangles[i + 1]), c = at(m, m.triangles[i + 2]); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
  return v;
};
/** Every edge is run along once each way. */
function closed(m, what) {
  const edges = new Map();
  for (let t = 0; t < m.triangles.length; t += 3) for (let k = 0; k < 3; k++) { const a = m.triangles[t + k], b = m.triangles[t + (k + 1) % 3], key = Math.min(a, b) * 1e7 + Math.max(a, b); edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1)); }
  assert.ok(edges.size > 500, what);
  assert.equal([...edges.values()].filter((v) => v !== 0).length, 0, `${what} is closed`);
  assert.equal(m.normals.length, m.positions.length); assert.equal(m.uvs.length / 2, m.positions.length / 3);
  assert.ok(m.positions.every(Number.isFinite) && m.normals.every(Number.isFinite));
}

test('marching makes the surface of a field', () => {
  // A ball that runs out of the grid is closed at its edge; values are thickness, so inside is above.
  const n = 32, cell = 0.1, v = new Float32Array(n * n * n), size = [n, n, n];
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) v[x + n * (y + n * z)] = 1.2 - Math.hypot(x * cell - 1.55, y * cell - 1.55, z * cell - 1.55);
  const m = Marching.mesh(size, [0, 0, 0], cell, 0, v);
  closed(m, 'marched ball');
  assert.ok(Math.abs(volume(m) - 7.238) < 0.1, `${volume(m)}`);
  // The way out of the ball at each point.
  for (let i = 0; i < m.positions.length; i += 300) { const p = m.positions, d = [0, 1, 2].map((x) => p[i + x] - 1.55), l = Math.hypot(...d); assert.ok(d.reduce((s, x, k) => s + x / l * m.normals[i + k], 0) > 0.99); }
  closed(Marching.mesh(size, [0, 0, 0], cell, -0.6, v), 'cut by the grid');
  // Every kind of cube, with no order to it, still closes.
  let state = 7;
  const chaos = Float32Array.from({ length: 512 }, () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return (state >>> 8) / 16777216; });
  closed(Marching.mesh([8, 8, 8], [0, 0, 0], 1, 0.5, chaos), 'chaos');
  assert.equal(Marching.mesh([1, 1, 1], [0, 0, 0], 1, 0, [1]).triangles.length, 0);
});
