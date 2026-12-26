import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditError } from '../src/scene/parts.js';
import { Chance, Sims } from '../src/scene/sims.js';

// Node has no canvas. This one draws nothing but a block for each letter, which is enough to fill a word with points,
// and keeps what it was asked to draw, so that two pictures can be held against each other. Real pictures need a
// real browser.
class Canvas {
  constructor(width, height) { this.width = width; this.height = height; this.said = []; }
  getContext() {
    const { said, width, height } = this, own = { measureText: (t) => ({ width: t.length * 140 }), createRadialGradient: (...a) => { said.push(a); return { addColorStop: (...b) => said.push(b) }; } };
    own.createLinearGradient = own.createRadialGradient;
    own.getImageData = (_x, _y, w, h) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 60; y < 200; y++) for (let x = 8; x < width - 20; x++) if (x % 140 > 20) data[(y * w + x) * 4 + 3] = 255; assert.equal(h, height); return { data }; };
    own.reset = () => { said.length = 0; };
    return this.c ??= new Proxy(own, { get: (o, k) => (k in o ? o[k] : (...a) => said.push([k, ...a.filter((x) => typeof x === 'number')])), set: (o, k, v) => { if (typeof v !== 'object') said.push([k, v]); o[k] = v; return true; } });
  }
}
const canvases = (f) => { const was = globalThis.OffscreenCanvas; globalThis.OffscreenCanvas = Canvas; try { return f(); } finally { if (was) globalThis.OffscreenCanvas = was; else delete globalThis.OffscreenCanvas; } };
const drawn = (p) => p.said ?? p.data;

const things = { meshes: [] };
const sim = (kind, a = {}) => canvases(() => Sims.make(kind, a, things));
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b} within ${by}`);
const less = (a, b, what = '') => assert.ok(a < b, `${what} ${a} is not under ${b}`);
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const volume = (m) => {
  let v = 0;
  const at = (i) => m.positions.subarray(m.triangles[i] * 3, m.triangles[i] * 3 + 3);
  for (let i = 0; i < m.triangles.length; i += 3) { const a = at(i), b = at(i + 1), c = at(i + 2); v += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6; }
  return v;
};

test('chance gives the numbers of the Mac', () => {
  const wrap = (x) => BigInt.asUintN(64, x), G = 0x9E3779B97F4A7C15n;
  for (const seed of [1, 0, -5, 7919 * 100000, 4294967296 * 3 + 9]) {
    let s = wrap(BigInt(seed) * G + 0x2545F4914F6CDD1Dn);
    const r = new Chance(seed);
    for (let i = 0; i < 100; i++) {
      s = wrap(s + G);
      let z = s;
      z = wrap((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n); z = wrap((z ^ (z >> 27n)) * 0x94D049BB133111EBn); z ^= z >> 31n;
      assert.equal(r.next(), Number(z >> 40n) / 2 ** 24);
    }
  }
});

test('a dropped ball lands when physics says and bounces to the right height', () => {
  const s = sim('bodies', { seconds: 2, bodies: [{ shape: 'ball', r: 0.1, at: [0, 1.1, 0], bounce: 0.8 }] }), first = s.hits[0];
  near(first.t, Math.sqrt(2 / 9.81), 1 / 240);
  let peak = 0;
  for (let i = 0; i < 120; i++) peak = Math.max(peak, s.poses(first.t + i * 0.005)[0].at[1]);
  near(peak - 0.1, 0.64, 0.025);
  // Every hit is a moment the ball is at the floor.
  for (const h of s.hits) near(s.poses(h.t)[0].at[1], 0.1, 0.03, `hit at ${h.t}`);
});

test('momentum is kept in a collision', () => {
  const s = sim('bodies', { seconds: 1, gravity: 0, floor: false, bodies: [{ shape: 'box', size: [0.3, 0.3, 0.3], at: [-1, 0, 0], velocity: [3, 0, 0], mass: 1 }, { shape: 'ball', r: 0.2, at: [0, 0.08, 0.05], mass: 3 }] });
  const before = s.momentum(0.05), after = s.momentum(0.9);
  less(far(before, after), 0.01 * Math.hypot(...before));
  assert.ok(s.poses(0.9)[1].at[0] > 0.1);
});

test('a stack of five boxes stands still', () => {
  const s = sim('bodies', { seconds: 3, bodies: [0, 1, 2, 3, 4].map((i) => ({ size: [0.4, 0.4, 0.4], at: [0, 0.2 + i * 0.4, 0] })) }), a = s.poses(0), b = s.poses(3);
  less(Math.max(...a.map((p, i) => far(p.at, b[i].at))), 0.01);
});

test('a pendulum swings at its period', () => {
  const q = 8 * Math.PI / 180, s = sim('bodies', { seconds: 6, floor: false, bodies: [{ shape: 'ball', r: 0.05, at: [Math.sin(q), 2 - Math.cos(q), 0] }], joints: [{ a: 0, at: [0, 2, 0] }] }), crossings = [];
  let last = s.poses(0)[0].at[0];
  for (let i = 1; i <= 600; i++) { const t = i * 0.01, x = s.poses(t)[0].at[0]; if (last > 0 && x <= 0) crossings.push(t - 0.01 * x / (x - last)); last = x; }
  near((crossings.at(-1) - crossings[0]) / (crossings.length - 1), 2.0093, 0.02);
});

test('a hinge only turns about its axis and a chain holds', () => {
  const s = sim('bodies', { seconds: 2, floor: false, bodies: [{ size: [1, 0.05, 0.4], at: [0.5, 2, 0] }], joints: [{ type: 'hinge', a: 0, at: [0, 2, 0], axis: [0, 0, 1] }], chains: [{ from: [2, 2, 0], to: [3, 2, 0], links: 10 }] });
  const p = s.poses(0.5)[0];
  near(p.at[2], 0, 0.01); less(p.at[1], 1.8); near(far(p.at, [0, 2, 0]), 0.5, 0.02);
  const q = s.poses(0.6);
  for (let i = 2; i <= 10; i++) near(far(q[i].at, q[i - 1].at), 0.1, 0.035, `link ${i}`);
});

test('dominoes fall one after another, and can be heard', () => {
  // The row the Mac's own pictures are made from, and how many stand there on the Mac at each moment.
  const s = sim('bodies', { seconds: 4, dominoes: [{ path: [[-1.6, -0.4], [-0.4, 0.3], [0.6, -0.2], [1.6, 0.3]], count: 16, size: [0.06, 0.36, 0.18] }] }), up = (t) => s.poses(t).filter((p) => { const [x, , z] = p.turn; return 1 - 2 * (x * x + z * z) > 0.95; }).length;
  assert.deepEqual([0.25, 0.5, 1, 2, 4].map(up), [16, 15, 11, 5, 0]);
  assert.equal(s.hits.length, 15); near(s.hits[0].t, 0.349956, 1e-4); near(s.hits[2].t, 0.735293, 1e-3);
});

test('the same settings and seed give what the Mac app gives', () => {
  // Said by the Swift code itself for these settings: how many points, then their middle and how far out they lie.
  const mac = [['grass', { seconds: 2, count: 50 }, 1.9, 250, [0.1080, 0.1020, 0.0214, 0.9439]], ['particles', { seconds: 3, curl: 1, floor: 0 }, 2.5, 398, [0.1319, 0.0214, 0.0697, 0.0819]], ['flock', { seconds: 2, count: 60 }, 1.9, 60, [2.9722, 2.3118, 1.1029, 15.8036]],
    ['shatter', { seconds: 1.4, pieces: 22, break: 0.3 }, 1.35, 22, [-0.2676, 0.0508, -0.0569, 1.7979]], ['rope', { seconds: 2, wind: [2, 0, 1], pins: 'start', length: 2 }, 1.9, 31, [-0.8983, 1.0114, 0.0600, 2.1844]],
    ['cloth', { seconds: 2.5, cells: 24, pins: 'corners', wind: [1, 0, 3] }, 2, 450, [0.0032, 1.8469, 0.2619, 4.0188]], ['soft', { seconds: 2, blobs: [{ at: [-0.3, 1.2, 0] }, { at: [0.15, 2, 0], r: 0.25 }] }, 1.9, 2, [0.1076, 0.3701, 0, 0.5840]],
    ['water', { seconds: 2, res: 24 }, 1.9, 14250, [-0.1610, 0.1911, -0.0002, 0.4370]], ['water', { seconds: 1.5, res: 20, pour: { r: 0.07 } }, 1.4, 440, [-0.0011, 0.1841, 0.0134, 0.5045]]];
  for (const [kind, o, t, many, want] of mac) {
    const p = sim(kind, o).points(t), got = [0, 0, 0, 0];
    assert.equal(p.length / 4, many, kind);
    for (let i = 0; i < p.length; i += 4) for (let x = 0; x < 3; x++) { got[x] += p[i + x] / many; got[3] += p[i + x] ** 2 / many; }
    want.forEach((w, i) => near(got[i], w, 0.002, `${kind} ${i}`));
  }
  for (const [kind, o, want] of [['smoke', {}, [720.397, 150.753]], ['fire', {}, [372.910, 270.252]], ['smoke', { open: true, buoyancy: 20 }, [965.850, 167.475]]]) {
    const v = sim(kind, { seconds: 2, res: 40, ...o }).volume(1.9), sum = (x) => x.reduce((a, b) => a + b, 0);
    near(sum(v.density), want[0], want[0] * 0.001, kind); near(sum(v.heat), want[1], want[1] * 0.01, `heat of ${kind}`);
  }
});

test('any order gives the same answer', () => {
  const o = { seconds: 3, dominoes: [{ path: [[-1, 0], [0, 0.3], [1, 0]], count: 12 }], bodies: [{ shape: 'cylinder', r: 0.15, h: 0.3, at: [0.3, 1.5, 0.1], turn: [30, 0, 20] }] };
  const a = sim('bodies', o), b = sim('bodies', o);
  a.poses(2.9);
  assert.deepEqual(a.poses(0.7), b.poses(0.7)); assert.deepEqual(a.poses(2.9), b.poses(2.9));
  const size = { width: 64, height: 36 };
  for (const kind of ['cloth', 'rope', 'soft', 'grass', 'particles', 'flock', 'web', 'swarm', 'ink', 'reaction']) {
    const more = { seconds: 1, count: 60, cells: 12, res: 96 }, x = sim(kind, more), y = sim(kind, more), picture = (s, t) => { const p = ['web', 'swarm'].includes(kind) ? canvases(() => s.picture(t, size)) : s.picture(t, size); return p && structuredClone(drawn(p)); };
    x.points(0.9); picture(x, 0.9);
    assert.deepEqual(x.points(0.4), y.points(0.4), kind);
    assert.deepEqual(x.mesh(0.4)?.positions, y.mesh(0.4)?.positions, kind);
    assert.deepEqual(picture(x, 0.4), picture(y, 0.4), kind);
  }
});

test('cloth hangs from its pins without stretching', () => {
  const c = sim('cloth', { seconds: 2.5, cells: 24, size: [1.6, 1.2], at: [0, 2, 0], pins: 'corners', wind: [0, 0, 3] }), start = c.points(0).slice(), end = () => c.points(2.5), low = (p) => p.reduce((m, v, i) => (i % 4 === 1 ? Math.min(m, v) : m), Infinity);
  for (const t of [0.5, 1, 1.7, 2.5]) less(c.stretch(t), 0.1);
  assert.deepEqual(end().slice(0, 4), start.slice(0, 4));
  less(low(end()), low(start) + 0.3);
});

test('smoke rises and keeps its mass', () => {
  const o = { seconds: 2.5, res: 32, size: [1, 2, 1], fade: 0, emitters: [{ to: 0.6, r: 0.14 }] }, s = sim('smoke', o);
  const measure = (t) => { const v = s.volume(t); let mass = 0, high = 0; v.density.forEach((d, i) => { mass += d; high += d * (Math.trunc(i / v.size[0]) % v.size[1] + 0.5) * v.cell; }); return { mass, high: high / Math.max(mass, 1e-9) }; };
  const a = measure(0.7), b = measure(2.4);
  assert.ok(a.mass > 10); near(b.mass, a.mass, a.mass * 0.03); assert.ok(b.high > a.high + 0.2, `${a.high} then ${b.high}`);
  s.volume(0.2);
  assert.deepEqual(s.volume(0.7).density, sim('smoke', o).volume(0.7).density);
});

test('water keeps its volume', () => {
  const o = { seconds: 2.5, res: 24, size: [1.2, 0.9, 0.6] }, s = sim('water', o), block = 0.48 * 0.648 * 0.6, v = [0, 0.4, 1, 2.4].map((t) => volume(s.mesh(t)));
  near(v[0], block, block * 0.15);
  for (const x of v) near(x, v[0], v[0] * 0.1, `${v}`);
  const p = s.points(2.4);
  for (let i = 0; i < p.length; i += 4) assert.ok(Math.abs(p[i]) <= 0.66 && p[i + 1] >= -0.05 && p[i + 1] < 1);
  assert.deepEqual(s.mesh(0.4).positions, sim('water', o).mesh(0.4).positions);
});

test('poured water comes a little at a time and stays off a ball', () => {
  const s = sim('water', { seconds: 1.5, res: 20, size: [1, 1, 0.7], pour: { at: [-0.25, 0.9, 0], velocity: [0.6, -1, 0], r: 0.07, to: 1 }, balls: [{ at: [0.1, 0.18, 0], r: 0.17 }] }), n = [0.2, 0.6, 1.4].map((t) => s.points(t).length / 4);
  assert.ok(n[0] > 0 && n[0] < n[1] && n[1] < n[2], `${n}`);
  const p = s.points(1.4);
  let inside = 0;
  for (let i = 0; i < p.length; i += 4) if (far(p.subarray(i, i + 3), [0.1, 0.18, 0]) < 0.12) inside++;
  less(inside, n[2] * 0.01);
});

test('glass breaks where and when it is struck', () => {
  const s = sim('shatter', { seconds: 1.4, size: [1.4, 0.9, 0.06], at: [0, 0.75, 0], break: 0.3, point: [0.2, 0.85, 0.03], push: [0, 0, 2.5], pieces: 22 });
  assert.equal(s.pieces.length, s.poses(0).length);
  near(volume(s.mesh(0)), 1.4 * 0.9 * 0.06, 0.002);
  near(s.hits[0].t, 0.3, 0.01);
  assert.deepEqual(s.poses(0.2), s.poses(0));
  assert.ok(s.poses(1.35).every((p) => p.at[1] > 0 && p.at[1] < 1.6));
});

test('solid and loose kinds move as they should', () => {
  const whole = (m, what) => { assert.ok(m.positions.every(Number.isFinite) && m.normals.every(Number.isFinite), what); assert.equal(m.colors.length, m.positions.length, what); assert.equal(m.uvs.length / 2, m.positions.length / 3, what); assert.ok(m.triangles.every((i) => i * 3 < m.positions.length), what); };
  const kinds = { cloth: { seconds: 2, cells: 22, plane: 'table', size: [1.8, 1.8], at: [0, 1.5, 0], balls: [{ at: [0, 0.6, 0], r: 0.5 }], color: '#3f8fd0' }, soft: { seconds: 2, blobs: [{ at: [-0.3, 1.2, 0] }, { at: [0.15, 2, 0], r: 0.25 }] },
    rope: { seconds: 2, from: [-1, 1.8, 0], to: [1, 1.8, 0], length: 2.8, balls: [{ at: [-2, 0.8, 0], r: 0.3, keys: [[0, [0, 0.7, -1.5]], [1.6, [0, 0.9, 1.5]]] }] }, grass: { seconds: 2, count: 50 }, flock: { seconds: 2, count: 60 }, water: { seconds: 1, res: 14 },
    bodies: { seconds: 1, bodies: [{ shape: 'ball' }, { shape: 'capsule', at: [1, 1, 0] }, { shape: 'cylinder', at: [2, 1, 0] }] } };
  for (const [kind, o] of Object.entries(kinds)) for (const t of [0, 0.7, 1.9]) whole(sim(kind, o).mesh(t), kind);
  // The cloth lies on the ball: its middle is at the top of it.
  const c = sim('cloth', kinds.cloth).points(1.9);
  near(Math.max(...c.filter((_, i) => i % 4 === 1)), 1.11, 0.03);
  assert.ok(sim('soft', kinds.soft).hits.length >= 2);
  const p = sim('particles', { seconds: 3, floor: 0, max: 2500, emitters: [{ at: [0, 0.1, 0], rate: 700, speed: 4, spread: 18, life: 1.6 }] });
  assert.ok(p.points(1.4).length > 2000); assert.equal(p.points(1.4).length, p.colors(1.4).length);
  assert.ok(p.points(2.5).every((v, i) => i % 4 !== 1 || v >= -0.1));
  const word = sim('particles', { seconds: 3, max: 500, gravity: 0, emitters: [{ at: [0, 1, 0], rate: 3000, spread: 180, speed: 1, life: 4, to: 0.5 }], attract: { word: 'HI', height: 1.1, from: 0.8 } }).points(2.5);
  assert.ok(word.length > 1000); for (let i = 0; i < word.length; i += 4) less(Math.abs(word[i + 2]), 0.1, 'gathered into the plane of the word');
});

test('flat kinds draw, and their moments can be heard', () => {
  const size = { width: 480, height: 270 };
  for (const [kind, t] of [['confetti', 0.7], ['snow', 1], ['rain', 1], ['sparks', 1.2], ['fireworks', 2.5], ['strings', 0.75], ['web', 0.8], ['swarm', 3.5]]) {
    const p = canvases(() => sim(kind, { seconds: 4 }).picture(t, size));
    assert.equal(p.width, 480); assert.equal(p.height, 270);
    assert.ok(p.said.length > 100, kind); assert.ok(p.said.flat().every((v) => typeof v !== 'number' || Number.isFinite(v)), kind);
  }
  assert.ok(sim('fireworks', { seconds: 5 }).hits.length > 3); assert.ok(sim('strings', { seconds: 4 }).hits.every((h) => h.t <= 4 && h.force <= 1));
  for (const [kind, o, times] of [['ink', { seconds: 3, res: 256 }, [1, 2.8]], ['reaction', { seconds: 4, res: 240, look: 'mitosis', speed: 2, spots: 30 }, [0.5, 3.5]]]) for (const t of times) {
    const { data, width, height } = sim(kind, o).picture(t, size);
    let seen = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 8) seen++;
    assert.equal(width * height * 4, data.length); assert.ok(seen > 100 && seen < width * height * 0.995, `${kind} at ${t}: ${seen}`);
  }
});

test('bad values say so and never crash', () => {
  for (const [kind, o] of [['bodies', {}], ['bodies', { bodies: [{ shape: 'egg' }] }], ['bodies', { joints: [{ a: 5 }], bodies: [{}] }], ['cloth', { pins: 'nose' }], ['smoke', { res: 128, size: [5, 5, 5], seconds: 120 }], ['reaction', { look: 'x' }], ['nothing', {}], ['bodies', { bodies: [{ shape: { mesh: 9 } }] }]]) {
    assert.throws(() => sim(kind, o), EditError, `${kind} ${JSON.stringify(o)}`);
  }
  const s = sim('bodies', { seconds: 1e99, bodies: [{ r: -4, size: [0, 0, 0], mass: 0, at: [1e300, 1, 0], velocity: 'fast' }] });
  assert.ok(Number.isFinite(s.poses(NaN)[0].at[0])); assert.ok(Number.isFinite(s.poses(-5)[0].at[1]));
  canvases(() => { Sims.make('confetti', { w: -1, bursts: [{ count: 1e12 }] }, things).picture(1e9, { width: 0, height: 0 }); Sims.make('swarm', { word: 'O', count: 50, seconds: 0.1 }, things).picture(3, { width: 40, height: 40 }); });
});

test('a normal simulation is made quickly', (t) => {
  for (const [kind, o] of [['smoke', {}], ['fire', {}], ['ink', {}], ['reaction', {}], ['water', { seconds: 1.5 }], ['bodies', { dominoes: [{ count: 30 }] }], ['shatter', {}], ['cloth', { wind: [1, 0, 2] }]]) {
    const start = performance.now(), s = sim(kind, { seconds: 5, ...o });
    s.take.go(s.take.last);
    const took = (performance.now() - start) / 1000;
    t.diagnostic(`${o.seconds ?? 5} s of ${kind} took ${took.toFixed(2)} s`);
    // GitHub's machines are slower than a PC and their speed varies.
    less(took, process.env.CI ? 25 : 10, kind);
  }
});
