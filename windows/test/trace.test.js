// The Swift TraceTests, drawn by the real graphics chip in a hidden Chrome. The same scenes, the same limits.
// MONTART_OUT=<folder> also writes the pictures to look at there.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { growTree, radiance } from '../src/scene/trace.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let server, browser, page, works;

/** Runs in the page: what every test there uses. */
async function prepare() {
  const { Tracer } = await import('/src/scene/trace.js'), { Solid } = await import('/src/scene/solid.js'), { Things, Simulation, Volume, Pose } = await import('/src/scene/parts.js'), { SceneFilm } = await import('/src/scene/sceneFilm.js');
  const tracer = new Tracer(), bad = [];
  class Shot {
    constructor(p) { this.w = p.width; this.h = p.height; this.v = p.data; }
    at(x, y, half = 2) {
      const s = [0, 0, 0, 0], cx = Math.trunc(x * (this.w - 1)), cy = Math.trunc(y * (this.h - 1));
      let n = 0;
      for (let j = Math.max(0, cy - half); j <= Math.min(this.h - 1, cy + half); j++) for (let i = Math.max(0, cx - half); i <= Math.min(this.w - 1, cx + half); i++) { for (let c = 0; c < 4; c++) s[c] += this.v[(j * this.w + i) * 4 + c]; n++; }
      return s.map((v) => v / n);
    }
    light(x, y, half = 2) { const s = this.at(x, y, half)[0]; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
  }
  /** One of each kind a simulation can hand over. */
  class Stand extends Simulation {
    cloud = null; dots = []; bodies = []; surface = null;
    volume() { return this.cloud; } points() { return new Float32Array(this.dots); } poses() { return this.bodies; } mesh() { return this.surface; }
  }
  const T = {
    Tracer, Solid, Things, SceneFilm, Volume, Pose, Stand, tracer, bad,
    things: async (top = '', o = {}) => (await SceneFilm.open(`film({});\n${top}\ndraw(t => {});`, o)).things,
    shot: async (scene, things = new Things(), w = 64, h = 64, pass = 0, passes = 1) => new Shot(await things.settled(() => tracer.draw(scene, things, { width: w, height: h }, pass, passes))),
    front: { camera: { at: [0, 0, 4], look: [0, 0, 0], fov: 35 }, look: 'plain', smooth: false },
    ok(yes, what) { if (!yes) bad.push(what); }, near(a, b, within, what) { if (!(Math.abs(a - b) <= within)) bad.push(`${what}: ${a} is not ${b} within ${within}`); },
    async throws(work, what) { try { await work(); } catch { return; } bad.push(`${what} was not refused`); },
  };
  globalThis.T = T;
  return Tracer.works();
}
const inside = async (work, arg) => {
  const r = await page.evaluate(`(async () => { T.bad.length = 0; const say = await (${work})(${JSON.stringify(arg ?? null)}); return { bad: [...T.bad], say }; })()`);
  assert.deepEqual(r.bad, []);
  return r.say;
};
before(async () => {
  server = http.createServer(async (q, r) => {
    const p = path.posix.normalize(new URL(q.url, 'http://x').pathname);
    if (p === '/') { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><link rel="icon" href="data:,">'); return; }
    try { const d = await readFile(path.join(root, p)); r.setHeader('content-type', /\.m?js$/.test(p) ? 'text/javascript' : 'application/octet-stream'); r.end(d); } catch { r.statusCode = 404; r.end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  works = await page.evaluate(prepare);
});
after(async () => { await browser?.close(); server?.close(); });
/** A test of the full drawing; skipped where there is no chip for it, as on the Mac. */
const chip = (name, work, arg) => test(name, async (t) => { if (!works) { t.skip('this PC cannot trace rays'); return; } const say = await inside(work, arg); if (say) t.diagnostic(say); });

test('the trees hold every thing once, inside its boxes', () => {
  for (const [n, leaf, same] of [[0, 1], [1, 1], [2, 1], [3, 3], [500, 1], [5000, 3], [300, 1, true]]) {
    const box = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = same ? 1 : Math.sin(i * 12.9 + k * 78.2) * 50 * (i % 7 ? 1 : 100); box[i * 6 + k] = v; box[i * 6 + 3 + k] = v + 0.5; }
    const { nodes, refs, order } = growTree(box, n, leaf), seen = new Set();
    const walk = (node, low, high, depth) => {
      assert.ok(depth < 34, 'too deep');
      for (const at of [node * 16, node * 16 + 8]) {
        const many = refs[at + 3] >>> 28, first = refs[at + 3] & 0x0fffffff;
        if (nodes[at] > nodes[at + 4]) continue;
        for (let k = 0; k < 3; k++) assert.ok(nodes[at + k] >= low[k] && nodes[at + 4 + k] <= high[k]);
        if (!many) walk(first, nodes.subarray(at, at + 3), nodes.subarray(at + 4, at + 7), depth + 1);
        else for (let i = first; i < first + many; i++) { assert.ok(!seen.has(order[i])); seen.add(order[i]); for (let k = 0; k < 3; k++) assert.ok(box[order[i] * 6 + k] >= nodes[at + k] && box[order[i] * 6 + 3 + k] <= nodes[at + 4 + k]); }
      }
    };
    walk(0, [-1e30, -1e30, -1e30], [1e30, 1e30, 1e30], 0);
    assert.equal(seen.size, n);
  }
});

test('a broken .hdr is refused', () => {
  const text = (s) => new TextEncoder().encode(s);
  for (const s of ['', 'x', '#?RADIANCE\n\n-Y 99999999 +X 4\n', '#?RADIANCE\n\n-Y 4 +X 4\nab', '#?RADIANCE\n\n+Y 4 +X 4\n']) assert.equal(radiance(text(s)), null);
});

chip('a white ball in a white sky stays white', async () => {
  const balls = await T.things('mesh.sphere({ r: 1, segments: 96 });'), say = [];
  for (const [name, material, within] of [
    ['rough white', { color: '#ffffff', rough: 1 }, 0.02], ['satin white', { color: '#ffffff', rough: 0.4 }, 0.02],
    ['coated white', { color: '#ffffff', rough: 0.7, coat: 1 }, 0.03],
    ['mirror', { color: '#ffffff', metal: 1, rough: 0 }, 0.02], ['rough metal', { color: '#ffffff', metal: 1, rough: 0.6 }, 0.03],
    ['roughest metal', { color: '#ffffff', metal: 1, rough: 1 }, 0.04],
    ['glass', { color: '#ffffff', glass: 1, rough: 0 }, 0.02], ['frosted glass', { color: '#ffffff', glass: 1, rough: 0.35 }, 0.05],
    ['scattering white', { color: '#ffffff', sub: 1, subDepth: 0.4, ior: 1 }, 0.04],
  ]) {
    const s = await T.shot({ ...T.front, sky: { color: '#ffffff', strength: 0.5 }, samples: 144, bounces: 12, objects: [{ mesh: 0, material }] }, balls);
    T.near(s.light(0.03, 0.03), 0.5, 0.004, `sky behind ${name}`);
    // The middle, half way out and near the rim.
    const got = [s.light(0.5, 0.5, 5), s.light(0.72, 0.5, 3), s.light(0.5, 0.16, 1)].map((v) => v / 0.5);
    say.push(`${name} ${got.map((v) => v.toFixed(3))}`);
    for (const g of got) T.near(g, 1, within, name);
  }
  return say.join('; ');
});

chip('a lit plane has the brightness worked out by hand', async () => {
  const albedo = T.Solid.linear('#bcbcbc')[0], floor = { color: '#bcbcbc', rough: 1, ior: 1 }, base = { camera: { at: [0, 3, 2], look: [0, 0, 0] }, look: 'plain', smooth: false, floor };
  const plane = async (l) => (await T.shot({ ...base, sky: '#000000', samples: 64, lights: [l] })).light(0.5, 0.5);
  const sun = await plane({ kind: 'sun', height: 60, turn: 0, strength: 1 });
  T.near(sun, albedo * 0.866, albedo * 0.015, 'sun');
  // Strength 1 lights a white surface at the place looked at to white, whatever lamp it is.
  const panel = await plane({ kind: 'panel', at: [0, 4, 0], size: 1, strength: 1 }), ball = await plane({ kind: 'ball', at: [0, 3, 0], size: 0.3, strength: 0.5 }), spot = await plane({ kind: 'spot', at: [0, 3, 0], size: 50, strength: 1 });
  T.near(panel / albedo, 1, 0.03, 'panel'); T.near(ball / albedo, 0.5, 0.02, 'ball'); T.near(spot / albedo, 1, 0.03, 'spot');
  // A plane under an even sky is as bright as its colour.
  const sky = (await T.shot({ ...base, sky: '#ffffff', samples: 128 })).light(0.5, 0.5);
  T.near(sky / albedo, 1, 0.02, 'sky');
  return `sun ${sun / albedo} panel ${panel / albedo} ball ${ball / albedo} spot ${spot / albedo} sky ${sky / albedo}`;
});

chip('the same question gets the same picture and the shutter asks anew', async () => {
  const t = await T.things('mesh.torus({}); mesh.box({ size: 0.4 });'), same = (a, b) => a.v.every((v, i) => v === b.v[i]);
  const scene = { samples: 8, floor: 'walnut', objects: [{ mesh: 0, material: 'gold', at: [0, 0.2, 0] }, { mesh: 1, material: 'glass', at: [0.7, 0.2, 0.4] }] };
  const a = await T.shot(scene, t);
  // A quicker or slower chip takes other pieces: a new tracer starts learning again.
  const other = await new T.Tracer().draw(scene, t, { width: 64, height: 64 }, 0, 1);
  T.ok(same(a, await T.shot(scene, t)), 'the second picture differs'); T.ok(same(a, { v: other.data }), 'another tracer differs');
  T.ok(!same(a, await T.shot(scene, t, 64, 64, 1, 2)), 'the shutter asks the same');
});

chip('denoising brings a few samples close to many', async () => {
  const t = await T.things('mesh.sphere({ r: 0.5 });');
  const shot = (samples, smooth) => T.shot({ samples, smooth, camera: { at: [0, 1, 3], look: [0, 0.3, 0] }, sky: { studio: true }, floor: { pattern: { kind: 'checker', color: '#203060', size: 0.4 } }, objects: [{ mesh: 0, at: [0, 0.5, 0], material: 'clay' }] }, t, 160, 100);
  const truth = await shot(512, false), noisy = await shot(6, false), clean = await shot(6, true);
  const off = (s) => { let sum = 0; for (let i = 0; i < s.v.length; i++) if (i % 4 < 3) sum += Math.abs(s.v[i] - truth.v[i]); return sum / s.v.length; };
  T.ok(off(clean) < off(noisy) * 0.7, `denoise: ${off(noisy)} to ${off(clean)}`);
  return `error ${off(noisy)} to ${off(clean)}`;
});

chip('clear leaves nothing where nothing is and a shadow is still caught', async () => {
  const t = await T.things('mesh.sphere({ r: 0.5 });');
  const s = await T.shot({ clear: true, samples: 64, floor: 'shadow', sky: '#404040', lights: [{ kind: 'sun', turn: 0, height: 80, strength: 2 }], camera: { at: [0, 2, 3], look: [0, 0.2, 0] }, objects: [{ mesh: 0, at: [0, 0.7, 0] }] }, t, 96, 96);
  T.near(s.at(0.03, 0.03)[3], 0, 0.01, 'nothing'); T.near(s.at(0.5, 0.33, 3)[3], 1, 0.01, 'ball');
  // Under the ball the floor takes light away and nothing else.
  const under = s.at(0.5, 0.68, 2);
  T.ok(under[3] > 0.3, `shadow ${under}`); T.ok(under[0] * under[3] < 0.05, `shadow colour ${under}`); T.ok(s.at(0.08, 0.9)[3] < 0.15, 'floor beside');
  // Laid over a film, the film shows where the scene is clear, and a smaller scene stays in its box.
  const film = await T.SceneFilm.open("film({ size: [160, 160], background: '#ff0000' }); const b = mesh.box({ size: 1 }); draw(t => scene3d({ x: 40, y: 40, w: 80, h: 80, clear: true, samples: 8, camera: { at: [0, 0, 3], look: [0, 0, 0] }, objects: [{ ...b, material: 'rubber' }] }));");
  const i = await film.image(0), pixel = (x, y) => { const k = (Math.trunc(y * (i.height - 1)) * i.width + Math.trunc(x * (i.width - 1))) * 4; return i.data.slice(k, k + 4); };
  T.ok(pixel(0.02, 0.02)[0] > 250 && pixel(0.02, 0.02)[1] < 3, `film corner ${pixel(0.02, 0.02)}`);
  T.ok(pixel(0.25, 0.25)[0] < 90, `box ${pixel(0.25, 0.25)}`); T.ok(pixel(0.75, 0.75)[0] > 250, `beside ${pixel(0.75, 0.75)}`);
});

chip('the aperture blurs what is out of focus', async () => {
  const t = await T.things('mesh.box({ size: [4, 4, 0.1], bevel: 0 });');
  const edges = async (aperture, focus) => {
    const s = await T.shot({ samples: 32, sky: '#ffffff', camera: { at: [0, 0, 4], look: [0, 0, 0], aperture, focus }, objects: [{ mesh: 0, material: { rough: 1, pattern: { kind: 'checker', color: '#000000', size: 0.25 } } }] }, t, 96, 96);
    let sum = 0; for (let i = 1; i < s.w - 1; i++) sum += (s.v[(s.h / 2 * s.w + i) * 4] - s.v[(s.h / 2 * s.w + i - 1) * 4]) ** 2; return sum;
  };
  const sharp = await edges(0, 4), held = await edges(0.15, 3.95), soft = await edges(0.15, 1.5);
  T.ok(held > sharp * 0.6, `held ${held} of ${sharp}`); T.ok(soft < sharp * 0.3, `soft ${soft} of ${sharp}`);
});

chip('every simulation can be seen', async () => {
  const t = await T.things('mesh.sphere({ r: 0.3 }); mesh.box({ size: 0.5 });'), [cloud, dots, bodies, surface] = [0, 1, 2, 3].map(() => new T.Stand()), n = 16;
  const make = (density, heat) => new T.Volume([n, n, n], [-0.8, -0.8, -0.8], 0.1, new Float32Array(n ** 3).fill(density), new Float32Array(n ** 3).fill(heat));
  cloud.cloud = make(1, 0); dots.dots = [0, 0, 0, 0.5]; bodies.bodies = [new T.Pose([-0.7, 0, 0]), new T.Pose([0.7, 0, 0])]; surface.surface = t.meshes[1];
  t.sims = [cloud, dots, bodies, surface];
  const look = (o) => T.shot({ ...T.front, sky: '#ffffff', samples: 32, objects: [o] }, t);
  const smoke = await look({ sim: 0, t: 0, color: '#404040', density: 6 });
  T.ok(smoke.light(0.5, 0.5) < 0.5, `smoke ${smoke.light(0.5, 0.5)}`); T.ok(smoke.light(0.02, 0.02) > 0.95, 'sky by the smoke');
  T.ok((await look({ sim: 1, t: 0, material: 'rubber' })).light(0.5, 0.5) < 0.2, 'dots');
  const two = await look({ sim: { sim: 2, t: 0 }, mesh: { mesh: 0 }, material: 'rubber' });
  T.ok(two.light(0.22, 0.5) < 0.2 && two.light(0.78, 0.5) < 0.2 && two.light(0.5, 0.5) > 0.9, 'bodies');
  T.ok((await look({ sim: 3, t: 0, material: 'rubber' })).light(0.5, 0.5) < 0.2, 'surface');
  // Fire gives light of its own.
  cloud.cloud = make(0.1, 0.8);
  const fire = (await T.shot({ ...T.front, sky: '#000000', samples: 16, objects: [{ sim: 0, t: 0 }] }, t)).at(0.5, 0.5);
  T.ok(fire[0] > 0.5 && fire[0] > fire[2], `fire ${fire}`);
});

chip('skies, pictures, models and fog all draw', async () => {
  // A sky with one bright square, as an .hdr file, and a picture red on top and blue below.
  const head = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 16 +X 32\n'), rows = [];
  for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) rows.push(...(x >= 15 && x < 17 && y >= 7 && y < 9 ? [200, 20, 20, 131] : [20, 20, 60, 128]));
  const c = new OffscreenCanvas(4, 4), g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 4, 2); g.fillStyle = '#0000ff'; g.fillRect(0, 2, 4, 2);
  const files = { 'sky.hdr': new Uint8Array([...head, ...rows]), 'two.png': new Uint8Array(await (await c.convertToBlob()).arrayBuffer()), 'not.png': new Uint8Array([1, 2, 3]) };
  const t = await T.things("mesh.plane({ size: 1.6, face: 'z' });", { names: Object.fromEntries(Object.keys(files).map((f) => [f, { file: f }])), ask: async (what, a) => { if (what !== 'bytes') throw new Error('no'); return files[a.name]; } });
  const { front } = T, sky = await T.shot({ camera: { at: [0, 0, 4], look: [0, 0, 0], fov: 60 }, look: 'plain', sky: { image: 'sky.hdr' }, samples: 4 }, t);
  T.ok(sky.at(0.5, 0.5)[0] > 0.95 && sky.at(0.05, 0.05)[0] < 0.4 && sky.at(0.05, 0.05)[2] > 0.4, `hdr ${sky.at(0.5, 0.5)} ${sky.at(0.05, 0.05)}`);
  const picture = await T.shot({ ...front, sky: '#ffffff', samples: 32, objects: [{ mesh: 0, material: { image: 'two.png', rough: 1, ior: 1 } }] }, t);
  T.ok(picture.at(0.5, 0.3)[0] > 0.9 && picture.at(0.5, 0.3)[2] < 0.1 && picture.at(0.5, 0.7)[2] > 0.9, `picture ${picture.at(0.5, 0.3)} ${picture.at(0.5, 0.7)}`);
  const fogged = await T.shot({ ...front, sky: '#000000', samples: 64, fog: { density: 0.3, reach: 8 }, lights: [{ kind: 'ball', at: [0, 1, 0], size: 0.1, strength: 2 }] }, t);
  T.ok(fogged.at(0.5, 0.3, 6)[0] > 0.05, `fog ${fogged.at(0.5, 0.3, 6)}`);
  const gradient = await T.shot({ ...front, sky: { top: '#0000ff', bottom: '#ff0000' }, samples: 4 }, t);
  T.ok(gradient.at(0.5, 0.02)[2] > gradient.at(0.5, 0.98)[2], 'gradient');
  await T.throws(() => T.shot({ sky: { image: 'no.hdr' } }, t), 'a sky that is not there'); await T.throws(() => T.shot({ sky: { image: 'not.png' } }, t), 'a broken picture');
  // A drawing that fails half way leaves nothing broken behind.
  await T.throws(() => T.shot({ objects: [{ mesh: 0 }, { mesh: 0, material: 'nothing' }] }, t), 'nothing');
  await T.shot({ samples: 1, objects: [{ mesh: 0 }] }, t, 16, 16);
  await T.throws(() => T.shot({ objects: [{ mesh: 9 }] }, t), 'mesh 9'); await T.throws(() => T.shot({ objects: [{ mesh: 0, material: 'unobtainium' }] }, t), 'unobtainium');
  await T.throws(() => T.shot({ lights: [{ kind: 'torch' }] }, t), 'torch'); await T.throws(() => T.shot({ objects: [{ sim: 4 }] }, t), 'sim 4');
  // Nonsense numbers are held to their limits.
  await T.shot({ camera: { at: [0, 0, 0], look: [0, 0, 0], fov: -5 }, samples: 1, bounces: 1e9, exposure: 1e9, objects: [{ mesh: 0, scale: 0, at: [1e30, 0, 0], copies: [{}] }], lights: [{ at: [0, 0, 0], look: [0, 0, 0], size: -1 }] }, t);
  for (const material of ['gold', 'brushed-steel', 'glass', 'frosted-glass', 'wax', 'jade', 'marble', 'wood', 'velvet', 'soap-bubble', 'neon', 'shadow', 'concrete', 'leather']) await T.shot({ samples: 1, objects: [{ mesh: 0, material }] }, t, 16, 16);
});

test('without a chip the simpler drawing gives the same scene and says so', async () => {
  await inside(async () => {
    T.Tracer.simpler = true;
    try {
      const t = await T.things('mesh.sphere({ r: 0.5 });'), albedo = T.Solid.linear('#bcbcbc')[0], floor = { color: '#bcbcbc', rough: 1, ior: 1 }, base = { camera: { at: [0, 3, 2], look: [0, 0, 0] }, look: 'plain', floor };
      for (const l of [{ kind: 'sun', height: 90, strength: 1 }, { kind: 'panel', at: [0, 4, 0] }, { kind: 'ball', at: [0, 3, 0] }, { kind: 'spot', at: [0, 3, 0], size: 50 }]) T.near((await T.shot({ ...base, sky: '#000000', lights: [l] }, t)).light(0.5, 0.5) / albedo, 1, 0.05, l.kind);
      T.near((await T.shot({ ...base, sky: '#ffffff' }, t)).light(0.5, 0.5) / albedo, 1, 0.05, 'sky');
      const s = await T.shot({ clear: true, floor: 'shadow', sky: '#404040', lights: [{ kind: 'sun', turn: 0, height: 80, strength: 2 }], camera: { at: [0, 2, 3], look: [0, 0.2, 0] }, objects: [{ mesh: 0, at: [0, 0.7, 0] }] }, t, 96, 96);
      T.near(s.at(0.03, 0.03)[3], 0, 0.01, 'nothing'); T.near(s.at(0.5, 0.33, 3)[3], 1, 0.01, 'ball'); T.ok(s.at(0.5, 0.68)[3] > 0.3, `shadow ${s.at(0.5, 0.68)}`); T.ok(s.at(0.08, 0.9)[3] < 0.15, 'floor beside');
      T.ok(T.Tracer.note.includes('simpler'), 'nothing was said');
      await T.throws(() => T.shot({ objects: [{ mesh: 9 }] }, t), 'mesh 9');
    } finally { T.Tracer.simpler = false; }
  });
});

chip('a body is drawn once and smoke does not shine', async () => {
  // A thin tall tile: the ball around it would reach far to its sides.
  const pixel = async (f, x, y) => { const c = await f.image(0), i = (Math.trunc(y * c.height) * c.width + Math.trunc(x * c.width)) * 4; return Array.from(c.data.subarray(i, i + 4)); };
  const head = 'film({ size: [320, 180], length: 1 });', scene = "camera: { at: [0, 0.5, 4], look: [0, 0.5, 0], fov: 30 }, sky: '#ffffff', lights: [], samples: 8";
  for (const shape of ['', ', mesh: b.mesh']) {
    const f = await T.SceneFilm.open(`${head}const b = mesh.box({ size: [0.1, 1, 0.1] }); const s = sim.bodies({ bodies: [{ shape: 'box', size: [0.1, 1, 0.1], at: [0, 0.5, 0], fixed: true }] }); draw(t => scene3d({ ${scene}, objects: [{ ...s.at(t), color: '#000000'${shape} }] }));`);
    const on = (await pixel(f, 0.5, 0.5))[1], beside = (await pixel(f, 0.58, 0.5))[1];
    T.ok(on < 60, `the tile is ${on} ${shape}`); T.ok(beside > 200, `there is something beside the tile: ${beside} ${shape}`);
  }
  const smoke = await T.SceneFilm.open(`${head}const s = sim.smoke({ size: [1, 1, 1], res: 24, seconds: 1, emitters: [{ at: [0, 0.3, 0], r: 0.25 }] }); draw(t => scene3d({ camera: { at: [0, 0.5, 3], look: [0, 0.5, 0], fov: 30 }, sky: '#8090a0', samples: 8, objects: [s.at(0.9)] }));`);
  const c = await pixel(smoke, 0.5, 0.6);
  T.ok(c[0] < c[2] + 12, `it is lit by the sky and gives no light: ${c}`);
});

const BEAUTY = {
  letters: `
    film({ size: [960, 540] });
    const a = mesh.text({ text: 'GOLDEN R&B 8', size: .6, weight: 900, font: 'serif', depth: .1 });
    const b = mesh.text({ text: 'Quick Bagel 40%', size: .6, weight: 700, depth: .1 });
    draw(t => scene3d({ camera: { at: [0, 0, 7], look: [0, 0, 0], fov: 30 }, sky: { studio: true },
      objects: [ { ...a, at: [0, .45, 0], material: 'gold' }, { ...b, at: [0, -.45, 0], material: 'porcelain' } ] }));`,
  product: `
    film({ size: [960, 540] });
    const body = mesh.lathe({ profile: [[0,0],[.34,0],[.36,.02],[.36,.78],[.34,.86],[.2,.94],[.14,.96],[.14,1.02],[0,1.02]] });
    const cap = mesh.cylinder({ r: .16, h: .2, bevel: .015 });
    const band = mesh.cylinder({ r: .364, h: .3, bevel: .004 });
    const jar = mesh.lathe({ profile: [[0,0],[.3,0],[.33,.03],[.33,.26],[.31,.29],[0,.29]] });
    const lid = mesh.cylinder({ r: .335, h: .1, bevel: .02 });
    const ball = mesh.sphere({ r: .14 });
    draw(t => scene3d({ camera: { at: [.5, 1.05, 3.6], look: [.05, .48, 0], fov: 28, aperture: .012 }, sky: { studio: true },
      floor: { color: '#17171a', rough: .18 },
      objects: [ { ...body, material: { like: 'car-paint', color: '#0e3b43' } }, { ...band, at: [0,.42,0], material: 'brushed-gold' }, { ...cap, at: [0,1.1,0], material: 'gold' },
                 { ...jar, at: [.72,0,.18], material: 'porcelain' }, { ...lid, at: [.72,.34,.18], material: 'brushed-gold' }, { ...ball, at: [-.6,.14,.35], material: 'chrome' } ] }));`,
  gold: `
    film({ size: [960, 540] });
    const word = mesh.text({ text: 'GOLDEN', size: 1, weight: 900, font: 'serif', depth: .24, bevel: .022, foot: true });
    const small = mesh.text({ text: 'HOUR', size: .34, weight: 800, depth: .1, spacing: .5, foot: true });
    draw(t => scene3d({ camera: { at: [-1.5, 1.35, 5.6], look: [0, .34, .2], fov: 32, aperture: .018 }, sky: { studio: true, turn: 10, strength: 1.1 },
      floor: { color: '#0b0b0d', rough: .32 },
      lights: [{ kind: 'panel', at: [2.5, 2.2, 2.5], size: [2, .5], strength: .8, color: '#ffd9a8' }, { kind: 'panel', at: [-3, 1.5, -1.5], size: [.4, 2], strength: 1.2, color: '#9fc0ff' }],
      objects: [ { ...word, material: 'gold' }, { ...small, at: [0, 0, 1.0], material: 'silver' } ] }));`,
  glass: `
    film({ size: [960, 540] });
    const wine = mesh.lathe({ profile: [[0,0],[.28,0],[.28,.015],[.05,.04],[.025,.07],[.025,.42],[.06,.46],[.22,.56],[.27,.7],[.25,.88],[.235,.88],[.255,.7],[.2,.58],[.05,.49],[0,.485]], segments: 128 });
    const tumbler = mesh.lathe({ profile: [[0,0],[.22,0],[.235,.015],[.265,.5],[.25,.5],[.222,.07],[0,.065]] });
    const orb = mesh.sphere({ r: .24, segments: 96 });
    const cube = mesh.box({ size: .3, bevel: .045, round: 5 });
    const pear = mesh.sphere({ r: .17 });
    const straw = mesh.tube({ path: [[0,0,0],[.12,.75,0]], r: .012 });
    draw(t => scene3d({ camera: { at: [0, 1.15, 2.9], look: [0, .34, 0], fov: 32, aperture: .014 },
      sky: { sun: { turn: -55, height: 34, strength: 1.7, size: 4 }, strength: .7 }, floor: { like: 'oak', pattern: { kind: 'wood', color: '#8a5f36', size: .5 } }, bounces: 8,
      objects: [ { ...wine, at: [-.42,0,0], material: 'glass' }, { ...tumbler, at: [.14,0,.22], material: 'water' }, { ...orb, at: [.66,.24,-.05], material: 'glass' },
                 { ...cube, at: [.55,.15,.55], turn: [0,32,0], material: 'emerald' }, { ...pear, at: [-.12,.17,-.45], material: { color: '#c0261c', rough: .25, coat: 1 } }, { ...straw, at: [.1,.06,.22], material: 'brushed-gold' } ] }));`,
  blob: `
    film({ size: [960, 540] });
    const goo = mesh.blob({ smooth: .3, detail: 160, parts: [
      { shape: 'ball', at: [0,.55,0], r: .5, color: '#ff5a36' }, { shape: 'ball', at: [.5,.95,.1], r: .24, color: '#ffb000' }, { shape: 'ball', at: [-.52,.32,.2], r: .26, color: '#d81e5b' },
      { shape: 'capsule', from: [-.2,.1,0], to: [.35,.1,.3], r: .14, color: '#ff5a36' }, { shape: 'ball', at: [.1,1.3,0], r: .11, color: '#ffd000' },
      { shape: 'ball', at: [.3,.6,.55], r: .2, op: 'cut', smooth: .08 } ] });
    const drop = mesh.icosphere({ r: .1, detail: 4 });
    const pot = mesh.blob({ detail: 130, parts: [{ shape: 'box', at: [0,.3,0], size: .6, r: .08 }, { shape: 'ball', at: [0,.3,0], r: .38, op: 'keep', smooth: .02 }, { shape: 'ball', at: [0,.62,0], r: .26, op: 'cut', smooth: .03 }, { shape: 'torus', at: [0,.3,0], r: .42, thick: .05, op: 'cut', smooth: .02 }] });
    draw(t => scene3d({ camera: { at: [.3, 1.2, 3.8], look: [.12, .58, 0], fov: 32, aperture: .02 }, sky: { studio: true, turn: -15 }, floor: { color: '#e9e2d8', rough: .55 },
      lights: [{ kind: 'panel', at: [-2,3,1.5], size: 1.4, strength: .9 }],
      objects: [ { ...goo, material: { like: 'glossy-plastic', color: '#ffffff', coat: 1 } }, { ...pot, at: [1.15,0,-.3], turn: [0,30,0], material: 'jade' },
                 { ...drop, at: [-.95,.1,.35], material: 'wax', color: '#ffd9a0' } ] }));`,
  focus: `
    film({ size: [960, 540] });
    const ball = mesh.sphere({ r: .2 }), ring = mesh.torus({ r: .2, thick: .075 }), block = mesh.box({ size: .34, bevel: .03 }), cone = mesh.cone({ r: .2, h: .45 }), gear = mesh.gear({ r: .24, depth: .09 }), coil = mesh.helix({ r: .16, h: .42, thick: .035 });
    const pill = mesh.capsule({ r: .13, h: .24 });
    draw(t => scene3d({ camera: { at: [-1.5, 1, 2.5], look: [.1, .2, -.25], fov: 34, aperture: .075, focus: [0, .22, 0] },
      sky: { top: '#7f9fd0', bottom: '#40342c', strength: .9 }, floor: 'marble',
      lights: [{ kind: 'panel', at: [-2.5, 2.5, 1.5], size: 1.5, strength: 1.3, color: '#fff1e0' }, { kind: 'ball', at: [1.5, 1.4, -2.2], size: .12, strength: 1.5, color: '#ffb060', seen: true }],
      objects: [ { ...ball, at: [0,.2,0], material: 'copper' }, { ...ring, at: [-.55,.075,.5], material: 'gold' }, { ...block, at: [.6,.17,-.35], turn: [0,25,0], material: { color: '#1d6fb8', rough: .2 } },
                 { ...cone, at: [1.05,.225,-.95], material: 'ceramic' }, { ...gear, at: [-.7,.045,-.45], turn: [-90,0,20], material: 'brushed-steel' }, { ...coil, at: [.35,.21,.62], material: 'silver' },
                 { ...pill, at: [-.15,.25,-1.1], material: { color: '#d8342c', rough: .3 } }, { ...ball, at: [1.3,.2,-2], material: 'rubber' }, { ...block, at: [-1.2,.17,-1.7], turn: [0,-20,0], material: 'wood' },
                 { ...ball, at: [.45,.1,-2.6], scale: .5, material: { glow: { color: '#40d0ff', strength: 3 } } }, { ...ball, at: [2.1,.12,-2.9], scale: .6, material: { glow: { color: '#ff4080', strength: 3 } } } ] }));`,
  swatches: `
    film({ size: [960, 540] });
    const ball = mesh.sphere({ r: .4, segments: 96 });
    const names = ['gold','brushed-steel','copper','hammered-gold','chrome','car-paint','porcelain','rubber', 'glass','frosted-glass','ruby','amber','soap-bubble','pearl','oil-slick','wax',
                   'jade','skin','marble','black-marble','walnut','concrete','velvet','leather', 'carbon','scratched-metal','stripes','checker','ice','neon','milk','iron'];
    draw(t => scene3d({ camera: { at: [0, 6.2, 9.5], look: [0, .1, .1], fov: 34 }, sky: { studio: true, strength: 1.15, turn: 8 }, floor: '#4a4a50',
      objects: names.map((n, i) => ({ ...ball, at: [(i % 8 - 3.5) * .95, .4, (Math.floor(i / 8) - 1.5) * 1.05], material: n })) }));`,
  land: `
    film({ size: [960, 540] });
    const land = mesh.terrain({ size: [14, 14], height: 1.5, segments: 200, grain: 4, seed: 3, ridged: true });
    const dark = mesh.icosphere({ r: .09, detail: 2, noise: { amount: .03, scale: 9 } });
    const stones = mesh.scatter({ on: land, what: dark, count: 700, size: [.3, 1.1], above: .6 });
    const flag = mesh.cloth({ size: [.9, .55], face: 'z', wave: { height: .07, count: 1.5 } });
    const pole = mesh.cylinder({ r: .02, h: 1.6, foot: true });
    draw(t => scene3d({ camera: { at: [0, 2.6, 6.4], look: [0, .9, 0], fov: 38 }, sky: { sun: { turn: 75, height: 14, strength: 2.5 }, strength: .8 }, fog: { density: .025, color: '#c8d0dc', reach: 30 },
      objects: [ { ...land, at: [0,-.9,0], material: { color: '#6b5a48', rough: .9, pattern: { kind: 'noise', color: '#46542f', size: .9 } } }, { ...stones, at: [0,-.9,0], material: 'concrete' },
                 { ...pole, at: [1.5,0,1], material: 'steel' }, { ...flag, at: [1.97,1.3,1], material: { color: '#c8321e', rough: .8 } } ] }));`,
};
test('beauty pictures', { skip: process.env.MONTART_OUT ? false : 'set MONTART_OUT to a folder to have them drawn' }, async (t) => {
  for (const [name, script] of Object.entries(BEAUTY)) for (const simpler of name === 'product' || name === 'glass' ? [false, true] : [false]) {
    const r = await page.evaluate(async ([script, simpler]) => {
      T.Tracer.simpler = simpler;
      try { const f = await T.SceneFilm.open(script), at = performance.now(), d = await f.jpeg(0, 1, 0.88); let s = ''; for (const b of d) s += String.fromCharCode(b); return { data: btoa(s), ms: performance.now() - at }; } finally { T.Tracer.simpler = false; }
    }, [script, simpler]);
    t.diagnostic(`${name}: ${(r.ms / 1000).toFixed(2)} s`);
    await writeFile(path.join(process.env.MONTART_OUT, `${name}${simpler ? '-simpler' : ''}.jpg`), Buffer.from(r.data, 'base64'));
  }
});
