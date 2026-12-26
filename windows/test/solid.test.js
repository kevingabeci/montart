// The Swift SolidTests. What needs letters runs in a hidden Chrome, since only a browser has fonts; the rest runs here.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { EditError, Mesh, Things } from '../src/scene/parts.js';
import { Marching } from '../src/scene/marching.js';
import { Solid } from '../src/scene/solid.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let server, browser, page;
before(async () => {
  server = http.createServer(async (q, r) => {
    const p = path.posix.normalize(new URL(q.url, 'http://x').pathname);
    if (p === '/') { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><link rel="icon" href="data:,">'); return; }
    try { const d = await readFile(path.join(root, p)); r.setHeader('content-type', /\.m?js$/.test(p) ? 'text/javascript' : 'application/octet-stream'); r.end(d); } catch { r.statusCode = 404; r.end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
});
after(async () => { await browser?.close(); server?.close(); });

const make = (kind, o = {}, things = new Things()) => Solid.make(kind, o, things);
/** A shape made in the browser. */
async function written(o) {
  const m = await page.evaluate(async (o) => {
    const { Solid } = await import('/src/scene/solid.js'), { Things } = await import('/src/scene/parts.js'), m = Solid.make('text', o, new Things());
    return { positions: [...m.positions], normals: [...m.normals], uvs: [...m.uvs], triangles: [...m.triangles], colors: [...m.colors] };
  }, o);
  return new Mesh(m);
}
const close = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what ?? 'value'}: ${a} is not ${b} (within ${within})`);

/** Every edge between two places is walked once each way, and the surface holds room inside. */
function closed(m, name) {
  const { low, high } = m.bounds, scale = Math.max(1e-6, ...high.map((v, k) => v - low[k])), place = new Map(), ids = [], p = m.positions;
  let count = 0;
  for (let i = 0; i < p.length; i += 3) {
    const v = [p[i], p[i + 1], p[i + 2]], k = v.map((x) => Math.floor(x / scale * 1e5));
    let id = -1;
    // Places a rounding error apart are one place.
    for (let x = -1; x <= 1 && id < 0; x++) for (let y = -1; y <= 1 && id < 0; y++) for (let z = -1; z <= 1 && id < 0; z++) for (const [o, j] of place.get(`${k[0] + x},${k[1] + y},${k[2] + z}`) ?? []) if (Math.hypot(v[0] - o[0], v[1] - o[1], v[2] - o[2]) < scale * 3e-6) { id = j; break; }
    if (id < 0) { id = count++; const key = k.join(); if (!place.has(key)) place.set(key, []); place.get(key).push([v, id]); }
    ids.push(id);
  }
  const edges = new Map();
  for (let t = 0; t < m.triangles.length; t += 3) {
    const v = [0, 1, 2].map((k) => ids[m.triangles[t + k]]);
    if (v[0] === v[1] || v[1] === v[2] || v[2] === v[0]) continue;
    for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3], key = Math.min(a, b) * 2 ** 26 + Math.max(a, b); edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1)); }
  }
  assert.equal([...edges.values()].filter((v) => v !== 0).length, 0, `${name} has open or doubled edges`);
  assert.ok(Solid.volume(m) > 0, `${name} is inside out`);
  // Normals look the same way as the triangles.
  let against = 0, all = 0;
  const at = (a, i, k) => a[i * 3 + k];
  for (let t = 0; t < m.triangles.length; t += 3) {
    const v = [0, 1, 2].map((k) => m.triangles[t + k]), a = [0, 1, 2].map((k) => at(p, v[1], k) - at(p, v[0], k)), b = [0, 1, 2].map((k) => at(p, v[2], k) - at(p, v[0], k));
    const f = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (Math.hypot(...f) < 1e-9 * scale * scale) continue;
    all++;
    if (f.reduce((s, x, k) => s + x * (at(m.normals, v[0], k) + at(m.normals, v[1], k) + at(m.normals, v[2], k)), 0) <= 0) against++;
  }
  assert.ok(against < all * 0.01, `${name}: ${against} of ${all} normals point the wrong way`);
}

test('every solid is closed and faces outward', async (t) => {
  const things = new Things();
  things.meshes = [make('box'), make('sphere', { segments: 16 })];
  const shapes = [
    ['box', {}], ['box', { size: [2, 0.4, 1], bevel: 0.1 }], ['box', { bevel: 0 }], ['box', { bevel: 0.5 }], ['slab', {}],
    ['sphere', {}], ['icosphere', { detail: 2 }], ['icosphere', { detail: 1, faceted: true }], ['capsule', {}],
    ['cylinder', {}], ['cylinder', { bevel: 0 }], ['cone', {}], ['cone', { top: 0.2 }], ['torus', {}],
    ['lathe', { profile: [[0, 0], [0.5, 0], [0.6, 1], [0.55, 1], [0.45, 0.1], [0, 0.1]] }], ['lathe', { profile: [[0, 1], [0.4, 0.5], [0, 0]] }],
    ['extrude', { points: [[0, 0], [2, 0], [2, 2], [0, 2]], holes: [[[0.4, 0.4], [0.9, 0.4], [0.9, 0.9]], [[1.1, 1.1], [1.6, 1.1], [1.6, 1.6], [1.1, 1.6]]], bevel: 0.05 }],
    ['extrude', { d: 'M50 0L61 35H98L68 57L79 91L50 70L21 91L32 57L2 35H39Z', size: 1, depth: 0.2 }],
    ['extrude', { d: 'M0 0h100v100h-100zM20 20h60v60h-60zM40 40h20v20h-20z', bevel: 0 }],
    ['text', { text: 'ABgo4&@8' }], ['text', { text: 'Qe', font: 'serif', bevel: 0.02 }],
    ['tube', { path: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [1, 1, 1]], r: 0.1, taper: 0.3 }], ['tube', { path: [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]], closed: true }],
    ['helix', {}], ['gear', {}], ['terrain', { segments: 24 }],
    ['box', { bend: 90, size: [2, 0.2, 0.4] }], ['box', { twist: 120, size: [0.4, 2, 0.4] }], ['cylinder', { taper: 0.4 }], ['icosphere', { noise: 0.1 }],
    ['join', { parts: [{ mesh: 0 }, { mesh: 1, at: [2, 0, 0], scale: [-1, 1, 1], color: '#ff0000' }] }],
    ['blob', { detail: 40, parts: [{ shape: 'ball', r: 0.5 }, { shape: 'ball', at: [0.55, 0.2, 0], r: 0.3 }, { shape: 'box', at: [0, -0.3, 0], size: [1.2, 0.2, 0.6] }, { shape: 'cylinder', r: 0.2, h: 2, op: 'cut', smooth: 0.02 }] }],
    ['blob', { detail: 40, parts: [{ shape: 'box', size: 1 }, { shape: 'ball', r: 0.65, op: 'keep' }, { shape: 'torus', r: 0.6, op: 'cut' }, { shape: 'capsule', from: [-1, 0, 0], to: [1, 0, 0], r: 0.15 }], rough: 0.02 }],
  ];
  for (const [kind, o] of shapes) await t.test(`${kind} ${JSON.stringify(o).slice(0, 60)}`, async () => closed(kind === 'text' ? await written(o) : make(kind, o, things), kind));
});

test('sizes are as asked', async () => {
  const b = make('box', { size: [2, 1, 4], bevel: 0.1, at: [0, 5, 0] }).bounds;
  [-1, 4.5, -2].forEach((v, k) => close(b.low[k], v, 1e-5)); [1, 5.5, 2].forEach((v, k) => close(b.high[k], v, 1e-5));
  close(Solid.volume(make('sphere', { r: 1, segments: 128 })), 4.18879, 0.01);
  close(Solid.volume(make('cylinder', { r: 1, h: 2, bevel: 0, segments: 256 })), 6.2832, 0.01);
  const c = make('cone', { r: 0.5, h: 1, bevel: 0.05, foot: true }).bounds;
  close(c.low[1], 0, 1e-6); close(c.high[1], 1, 1e-4);
  // A square with a square hole, four parts of a square metre less one, a tenth deep.
  close(Solid.volume(make('extrude', { points: [[0, 0], [2, 0], [2, 2], [0, 2]], holes: [[[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5]]], depth: 0.1, bevel: 0 })), 0.3, 1e-4);
  const bent = make('box', { size: [3.14159, 0.1, 0.2], bend: 180, bevel: 0 }).bounds;
  close(bent.high[0] - bent.low[0], 2.1, 0.05);
  const t = (await written({ text: 'HI', size: 2 })).bounds;
  // The thin strokes of a heavy serif stay open: the front of an O covers its ring and not its middle.
  const o = await written({ text: 'GOLDEN', font: 'serif', weight: 900, depth: 0.2 });
  let front = 0;
  for (let k = 0; k < o.triangles.length; k += 3) {
    const v = [0, 1, 2].map((i) => [0, 1, 2].map((c) => o.positions[o.triangles[k + i] * 3 + c]));
    if (v.every((q) => Math.abs(q[2] - 0.1) < 1e-5)) front += Math.abs((v[1][0] - v[0][0]) * (v[2][1] - v[0][1]) - (v[1][1] - v[0][1]) * (v[2][0] - v[0][0])) / 2;
  }
  // The ink of the same letters as the browser draws them, counted large, and the length of their edges. The Mac's font keeps at least
  // 0.75 of its ink on the front; how much another font keeps is its ink less the bevel along every edge, which is what is asked here.
  const { ink, edge } = await page.evaluate(async () => {
    const { Type } = await import('/src/scene/type.js'), { Solid } = await import('/src/scene/solid.js'), set = Type.set('GOLDEN', { size: 200, font: 'serif', weight: 900 });
    let ink = 0, edge = 0;
    for (const l of set.letters) {
      const c = new OffscreenCanvas(2400, 2400).getContext('2d', { willReadFrequently: true }); c.setTransform(8, 0, 0, 8, 300, 1800); Type.use(c, l); c.fillText(l.char, 0, 0);
      const d = c.getImageData(0, 0, 2400, 2400).data; for (let i = 3; i < d.length; i += 4) ink += d[i] / 255 / 64;
      for (const r of Solid.outlineOf(l)) r.forEach((q, i) => { const n = r[(i + 1) % r.length]; edge += Math.hypot(q[0] - n[0], q[1] - n[1]) / 200; });
    }
    return { ink: ink / 40000, edge };
  });
  assert.ok(front < ink * 1.01, `front ${front} of ${ink}`); close(front, ink - edge * 0.014, ink * 0.03, 'front');
  const high = t.high[1] - t.low[1];
  // The Mac's font has capitals of 0.705 of its size; the PC's may differ, so the letter is held against its own font.
  const cap = await page.evaluate(async () => { const { Type } = await import('/src/scene/type.js'); return Type.font({ size: 200, weight: 700 }).capHeight / 100; });
  close(high, cap, 0.1); close(high, 1.41, 0.1); close(t.high[0] + t.low[0], 0, 1e-4);
});

test('marching makes the surface of a field', () => {
  // A ball that runs out of the grid is closed at its edge; values are thickness, so inside is above.
  const n = 32, cell = 0.1, v = new Float32Array(n * n * n);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) v[x + n * (y + n * z)] = 1.2 - Math.hypot(x * cell - 1.55, y * cell - 1.55, z * cell - 1.55);
  const m = Marching.mesh([n, n, n], [0, 0, 0], cell, 0, v);
  closed(m, 'marched ball'); close(Solid.volume(m), 7.238, 0.1);
  closed(Marching.mesh([n, n, n], [0, 0, 0], cell, -0.6, v), 'cut by the grid');
  // Every kind of cube, with no order to it, still closes.
  let state = 7;
  const chaos = Float32Array.from({ length: 512 }, () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return (state >>> 8) / 16777216; });
  const c = Marching.mesh([8, 8, 8], [0, 0, 0], 1, 0.5, chaos), edges = new Map();
  for (let t = 0; t < c.triangles.length; t += 3) for (let k = 0; k < 3; k++) { const a = c.triangles[t + k], b = c.triangles[t + (k + 1) % 3], key = Math.min(a, b) * 2 ** 26 + Math.max(a, b); edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1)); }
  assert.ok(edges.size > 500); assert.equal([...edges.values()].filter((x) => x !== 0).length, 0);
  assert.equal(Marching.mesh([1, 1, 1], [0, 0, 0], 1, 0, [1]).triangles.length, 0);
});

test('model files are read', async () => {
  const text = (s) => new TextEncoder().encode(s), files = {};
  files['a.obj'] = text('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n');
  const p = ['0 0 0', '1 0 0', '0 1 0', '0 0 1'], faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];
  files['a.stl'] = text(`solid t\n${faces.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${p[i]}\n`).join('')}endloop\nendfacet\n`).join('')}`);
  const bin = new Uint8Array(72);
  bin.set(new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]).buffer)); bin.set(new Uint8Array(new Uint16Array(faces.flat()).buffer), 48);
  let json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, translation: [0, 2, 0], scale: [2, 2, 2] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 12, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 24 }], buffers: [{ byteLength: 72 }] });
  while (json.length % 4) json += ' ';
  files['a.glb'] = new Uint8Array(await new Blob(['glTF', new Uint32Array([2, 12 + 8 + json.length + 8 + 72, json.length, 0x4E4F534A]), json, new Uint32Array([72, 0x004E4942]), bin]).arrayBuffer());
  const things = new Things(Object.fromEntries(Object.keys(files).map((f) => [f, { file: f }])), async (what, a) => { if (what === 'bytes' && files[a.name]) return files[a.name]; throw new EditError('no such file'); });
  const read = (o) => things.settled(() => make('file', o, things));
  closed(await read({ list: ['a.obj'] }), 'obj'); closed(await read({ name: 'a.stl' }), 'stl');
  const g = await read({ name: 'a.glb' });
  closed(g, 'glb'); close(g.bounds.high[1], 4, 1e-5); assert.deepEqual([...g.colors.slice(0, 3)], [1, 0, 0]);
  close((await read({ name: 'a.glb', fit: 1 })).bounds.high[1], 0.5, 1e-5);
  await assert.rejects(read({ name: '../../etc/hosts' }), EditError);
});

test('bad values are refused, not crashed on', () => {
  for (const [kind, o] of [['nothing', {}], ['lathe', {}], ['extrude', { points: [[1]] }], ['extrude', { d: 'Q' }], ['tube', { path: [[0, 0, 0]] }],
    ['text', {}], ['blob', {}], ['join', { parts: [{ mesh: 99 }] }], ['file', { name: 'x.obj' }], ['scatter', {}]]) assert.throws(() => make(kind, o), EditError, `${kind} ${JSON.stringify(o)}`);
  const only = (work) => { try { work(); } catch (e) { assert.ok(e instanceof EditError, e.stack); } };
  for (const o of [{ size: [-1, 0, 1e30], bevel: -4, segments: 1e9 }, { size: 'big', at: [1, 2], turn: 'x', bend: 1e12 }]) for (const kind of ['box', 'sphere', 'torus', 'plane', 'cone', 'helix', 'gear']) only(() => make(kind, o));
  only(() => make('extrude', { points: [[0, 0], [1, 1], [1, 0], [0, 1]], bevel: 1 }));
});

test('a script makes and strews shapes', async () => {
  const m = await page.evaluate(async () => {
    const { SceneFilm } = await import('/src/scene/sceneFilm.js');
    const f = await SceneFilm.open(`
      const ground = mesh.terrain({ size: [4, 4], segments: 16, height: 0.3 });
      const stone = mesh.icosphere({ r: 0.05, detail: 1 });
      const many = mesh.scatter({ on: ground, what: stone, count: 40, seed: 3, size: [0.5, 1.5], colors: ['#ff0000', '#00ff00'] });
      const both = mesh.join(ground, many);
      const soft = mesh.twist({ ...mesh.box({ size: [0.3, 1, 0.3] }), angle: 90 });
      draw(t => {});`);
    return f.things.meshes.map((m) => ({ t: m.triangles.length, p: m.positions.length, c: m.colors.length }));
  });
  assert.equal(m.length, 6); assert.equal(m[2].t, 40 * 80 * 3); assert.equal(m[3].c, m[3].p); assert.ok(m[5].t > m[4].t);
});
