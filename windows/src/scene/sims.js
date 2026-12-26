// Things that move by themselves. This file is the door, what every simulation shares, and the light loose things:
// particles, flocks, and the flat ones (confetti, snow, rain, sparks, fireworks, strings, webs, swarms).
import { ClothSim, GrassSim, RigidSim, RopeSim, SoftSim } from './bodies.js';
import { InkSim, ReactionSim, SmokeSim, WaterSim } from './fluids.js';
import { Mix64, halves, rounded } from './master.js';
import { EditError, Mesh, Pose, Simulation, flag, number, vector, words } from './parts.js';

const guide = `Simulations. Make them at the top of the script: const s = sim.KIND({...}). Every kind takes seconds (how long it runs, up to 120; the film's length
unless given) and seed. Times past seconds hold still. 3D is in metres, y up; flat kinds are in film pixels (give w, h; default 1920 1080).
Use: s.at(t) as an object in scene3d; s.draw(t, {x, y, w, h}) for flat kinds; s.poses(t), s.points(t); s.hits = [{t, force 0..1, body}] for sounds.
bodies: {bodies:[{shape:'box'|'ball'|'capsule'|'cylinder' or a mesh.x(), size:[x,y,z], r, h, at, turn:[deg x,y,z], mass, bounce 0.3, friction 0.5,
  velocity, spin:[deg/s], fixed, release:t, keys:[[t,[x,y,z],[turn]]], color}], joints:[{type:'ball'|'hinge'|'rod', a:index, b:index (none = the world), at, axis}],
  chains:[{from, to, links 12, r 0.03, mass, pinEnd}], dominoes:[{path:[[x,z],..], count 20, size:[0.1,0.5,0.25], push 1.2}],
  floor 0 (false for none), gravity 9.81, wind:[x,y,z], blasts:[{t, at, strength 5, radius 2}], pulls:[{at, strength, from, to}]}  (at most 600 bodies)
shatter: {size:[x,y,z] or shape: mesh.x(), at, turn, pieces 40, break:1, point:[x,y,z], strength 3, push:[x,y,z], color, bounce, friction, floor, bodies:[...]}
cloth: {size:[w,h], at, plane:'wall'|'table', cells 40, pins:'top'|'corners'|'left'|'none'|[[u,v]..], wind, gust 0.5, floor, balls:[{at,r,keys}], thickness 0.01, color}
rope: {from, to, length, links 30, r 0.02, pins:'start'|'both'|'none', wind, floor, balls, color}
soft: {blobs:[{at, r 0.3, velocity, color}], stiffness 0.3, floor, balls}
grass: {count 600, area:[w,d], at, length 0.3, bend 0.5, wind, gust 1}
particles: {emitters:[{at, rate 200, from, to, dir:[0,1,0], spread 20 (deg), speed 2, radius 0.02, life 2, size 0.02, grow 0, colors:['#fff','#f80']}],
  gravity 9.81, drag 0.2, curl 0 (strength), floor, bounce 0.3, attract:{word:'HI', height 1, at, strength 6, from}, max 4000 (20000)}
flock: {count 200, at, size:[x,y,z], speed 2, keys:[[t,[x,y,z]]] (where they head), r 0.04 (wing size), color}
water: {size:[w,h,d], res 32 (to 64), blocks:[{at, size}], pour:{at, r, velocity, from, to}, balls:[{at,r,keys}], viscosity 0, gravity 9.81}
smoke / fire: {size:[w,h,d], res 64 (to 128), emitters:[{at, r, from, to, amount (smoke 4, fire 2), heat, velocity, shake, keys}], buoyancy, weight, swirl 9, cool 0.6, fade 0.05, open:false}
ink (flat): {res 768, sources:[{at:[x,y], r 60, color, push:[vx,vy], swirl, from, to, keys:[[t,[x,y]]]}], curl 18, fade 0.08}
reaction (flat): {look:'coral'|'spots'|'worms'|'mitosis', colors:[dark,mid,light], word:'HI', res 480, speed 1, clear true (false: the dark fills the frame)}
confetti: {bursts:[{t, at:[x,y], count 160, speed 1400, dir -90 (deg), spread 70}], colors, size 26, gravity 900, rain:0 (pieces a second from above)}
snow: {count 700, wind 30, speed 90, size 6, color}   rain: {count 500, angle 10 (deg), speed 1800, length 60, color, splash:true}
sparks: {emitters:[{at, rate 320, from, to, dir -90, spread 35, speed 1300, keys}], gravity 1400, floor (y px), color}
fireworks: {shells:[{t, at:[x,y], color, count 170, speed 600}] (none = a show), every 0.8}  hits = the bursts
strings: {count 5, colors, plucks:[{t, string 0, at 0.3, strength 1}], pitch 2.2, ring 2, amp 130, width 3}  hits = the plucks
web: {cols 32, rows 18, stiffness 0.5, pokes:[{t, at:[x,y], strength 900, radius 200}], color}
swarm: {count 6000, word:'HI', height 360, at:[x,y], gather 1, scatter:t, colors, size 6, swirl 120}
Example 1: const d = sim.bodies({seconds:6, dominoes:[{path:[[-2,0],[0,1],[2,0]], count:30}]}); d.hits.forEach(h => sound.click({at:h.t, gain:h.force}));
  draw(t => scene3d({objects:[d.at(t)]}));
Example 2: const ink = sim.ink({seconds:8}), c = sim.confetti({bursts:[{t:2, at:[960,800]}]}); draw(t => { ink.draw(t); c.draw(t); });`;

/** A script's simulation. What `Sims.make` gives may also have `pieces` (each body as a Mesh about its own middle, in the
 *  order of `poses(t)`) and `colors(t)` (four numbers a point, linear, with alpha, in the order of `points(t)`). */
function make(kind, options, things) {
  const a = options ?? {};
  switch (kind) {
    case 'bodies': return RigidSim.make(a, things);
    case 'shatter': return RigidSim.shatter(a, things);
    case 'cloth': return new ClothSim(a);
    case 'rope': return new RopeSim(a);
    case 'soft': return new SoftSim(a);
    case 'grass': return new GrassSim(a);
    case 'particles': return new ParticleSim(a);
    case 'flock': return new FlockSim(a);
    case 'water': return new WaterSim(a);
    case 'smoke': case 'fire': return new SmokeSim(a, kind === 'fire');
    case 'ink': return new InkSim(a);
    case 'reaction': return new ReactionSim(a);
    case 'confetti': return new Confetti(a);
    case 'snow': return new Snow(a);
    case 'rain': return new Rain(a);
    case 'sparks': return new Sparks(a);
    case 'fireworks': return new Fireworks(a);
    case 'strings': return new Strings(a);
    case 'web': return new WebSim(a);
    case 'swarm': return new SwarmSim(a);
    default: throw new EditError(`there is no simulation called ${String(kind).slice(0, 40)}`);
  }
}
export const Sims = { make, guide };

// What every simulation shares --------------------------------------------------------------------------
// Bodies and fluids use these too and are read before this file is, so what they share is written as functions.

const PI = Math.PI, f32 = Math.fround;
export function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
export function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function mul3(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
export function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
export function len3(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
export function unit3(a) { const l = len3(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
export function mix3(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
const mix4 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];

/** Chance with a seed: the same numbers every run, and the same as on the Mac. */
export class Chance {
  constructor(seed) { const [hi, lo] = halves(seed); this.mix = new Mix64(hi, lo); }
  /** From 0 to 1, or from a to b. */
  next(a = 0, b = 1) { this.mix.step(); return a + (b - a) * ((this.mix.a >>> 8) / 16777216); }
  /** A whole number under n. */
  under(n) { return Math.trunc(f32(this.next() * n)) % n; }
  ball() {
    for (let i = 0; i < 20; i++) { const v = [this.next(-1, 1), this.next(-1, 1), this.next(-1, 1)]; if (v[0] * v[0] + v[1] * v[1] + v[2] * v[2] <= 1) return v; }
    return [0, 0, 0];
  }
}

const real = (v) => typeof v === 'number' && Number.isFinite(v);
const loose = (v) => (real(v) ? v : 0);
export function seedOf(a) { return Math.trunc(number(a, 'seed', 1)); }
export function secondsOf(a) { return number(a, 'seconds', 10, 0.1, 120); }
export function count(a, k, d, low, high) { return Math.trunc(number(a, k, d, low, high)); }
export function list(a, k, most) {
  const v = Array.isArray(a?.[k]) ? a[k] : [];
  if (v.length > most) throw new EditError(`${k} has too many entries, use at most ${most}`);
  return v;
}
export function pair(a, k, d) {
  const v = a?.[k];
  return Array.isArray(v) && real(v[0]) && real(v[1]) ? [clamp(v[0], -1e6, 1e6), clamp(v[1], -1e6, 1e6)] : d;
}
/** Three numbers, each held between low and high. */
export function within(v, low, high) { return v.map((x, i) => clamp(x, low?.[i] ?? low, high?.[i] ?? high)); }
/** A place, held inside a kilometre so that nothing runs off to infinity. */
export function place(a, k, d) { return within(vector(a, k, d), -1000, 1000); }
/** Where the floor is, or null when `floor` is false. */
export function floorOf(a) { return a?.floor === false ? null : number(a, 'floor', 0, -1000, 1000); }

/** '#rrggbb' or [r, g, b] of 0 to 1, as written (not linear). */
export function tint(j, d) {
  if (Array.isArray(j) && j.length >= 3) return [loose(j[0]), loose(j[1]), loose(j[2]), j.length > 3 && real(j[3]) ? j[3] : 1];
  if (typeof j !== 'string') return d;
  let h = j.replaceAll('#', '');
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
  if (!/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(h)) return d;
  if (h.length === 6) h += 'ff';
  return [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
export function linearLight(c) { return [Math.max(0, c[0]) ** 2.2, Math.max(0, c[1]) ** 2.2, Math.max(0, c[2]) ** 2.2]; }
export function palette(a, d) {
  const given = (Array.isArray(a?.colors) ? a.colors : []).slice(0, 16).map((c) => tint(c, [1, 1, 1, 1]));
  return given.length ? given : d.map((c) => tint(c, [1, 1, 1, 1]));
}

/** A place that moves by keys: [[t, [x, y, z]], ...], straight between them, eased at each end. */
export class Path3 {
  constructor(a, still, turn = [0, 0, 0]) {
    const three = (l, d) => (Array.isArray(l) && l.length >= 2 ? [loose(l[0]), loose(l[1]), loose(l[2])] : d);
    this.keys = [];
    for (const v of list(a, 'keys', 500)) if (Array.isArray(v) && v.length >= 2 && real(v[0])) this.keys.push({ t: v[0], at: three(v[1], still), turn: three(v[2], turn) });
    this.keys.sort((x, y) => x.t - y.t);
    if (!this.keys.length) this.keys = [{ t: 0, at: still, turn }];
  }
  get moves() { return this.keys.length > 1; }
  at(t) {
    const { keys } = this;
    if (t <= keys[0].t) return keys[0];
    for (let i = 1; i < keys.length; i++) {
      if (t >= keys[i].t) continue;
      const a = keys[i - 1], b = keys[i];
      let k = (t - a.t) / Math.max(1e-9, b.t - a.t);
      // Soft at the two ends of the whole path, steady through the keys between.
      if (keys.length === 2) k = k * k * (3 - 2 * k);
      return { at: mix3(a.at, b.at, k), turn: mix3(a.turn, b.turn, k) };
    }
    return keys[keys.length - 1];
  }
}

/** Fixed steps from the start. A state is kept every so often, so any step can be asked for in any order. */
export class Recording {
  /** `bytes` is the size of one state. At most 200 MB of them are kept. `save` gives a copy that later steps leave alone. */
  constructor({ seconds, dt, bytes, save, load, step }) {
    this.dt = dt; this.save = save; this.load = load; this.step = step;
    this.last = Math.max(1, Math.ceil(seconds / dt));
    const room = Math.max(2, Math.trunc(200_000_000 / Math.max(1, bytes)));
    this.every = Math.max(1, Math.trunc(this.last / Math.min(room, 400)) + 1, rounded(0.25 / dt));
    this.keys = [save()]; this.k = 0; this.far = 0;
  }
  go(target) {
    const { every, keys } = this, t = clamp(target, 0, this.last), near = Math.min(Math.trunc(t / every), keys.length - 1);
    if (t < this.k || near * every > this.k) { this.load(keys[near]); this.k = near * every; }
    while (this.k < t) {
      this.step(this.k, this.k >= this.far);
      this.k++; this.far = Math.max(this.far, this.k);
      if (this.k % every === 0 && this.k / every === keys.length) keys.push(this.save());
    }
  }
  /** The step at or before a time, and how far on toward the next. */
  place(t) {
    const x = Number.isNaN(t) ? 0 : t === Infinity ? 0 : clamp(t / this.dt, 0, this.last), k = Math.min(this.last - 1, Math.trunc(x + 1e-7));
    return { k, f: clamp(x - k, 0, 1) };
  }
}

/** Says no before a script asks for more work than can be done in a fair time. */
export function budget(work, most, smaller) {
  if (!(work <= most)) throw new EditError(`that simulation is too much work: make ${smaller} smaller`);
}

/** A smooth flow that neither gathers nor spreads, cheap enough for many points. The answer is put in `out`. */
export function swirl(x, y, z, t, out) {
  const X = x * 2.3, Y = y * 2.3, Z = z * 2.3, { sin, cos } = Math;
  out[0] = (sin(z * 1.1 + t * 0.7) + cos(y * 1.3 - t * 0.4) + (sin(Z + 1.7 - t) + cos(Y + 4.1)) * 0.45) * 0.5;
  out[1] = (sin(x * 0.9 - t * 0.5) + cos(z * 1.4 + t * 0.6) + (sin(X + 2.9) + cos(Z + 0.6 + t)) * 0.45) * 0.5;
  out[2] = (sin(y * 1.2 + t * 0.3) + cos(x - t * 0.8) + (sin(Y + 5.2 + t) + cos(X + 3.3 - t)) * 0.45) * 0.5;
  return out;
}

// Shapes ------------------------------------------------------------------------------------------------

/** A mesh as it is being made. */
export class Making {
  constructor() { this.positions = []; this.normals = []; this.uvs = []; this.triangles = []; this.colors = []; }
  get count() { return this.positions.length / 3; }
  /** A flat face with its own normal. */
  addFace(p, color) {
    if (p.length < 3) return;
    let n = [0, 0, 0];
    for (let i = 0; i < p.length; i++) n = add3(n, cross3(p[i], p[(i + 1) % p.length]));
    n = dot3(n, n) > 1e-20 ? unit3(n) : [0, 1, 0];
    const base = this.count;
    for (const q of p) {
      this.positions.push(...q); this.normals.push(...n);
      if (Math.abs(n[1]) > 0.7) this.uvs.push(q[0], q[2]); else if (Math.abs(n[0]) > 0.7) this.uvs.push(q[2], q[1]); else this.uvs.push(q[0], q[1]);
      if (color) this.colors.push(...color);
    }
    for (let i = 1; i < p.length - 1; i++) this.triangles.push(base, base + i, base + i + 1);
  }
  get mesh() { return new Mesh(this); }
}
/** All the shapes in their places, as one. */
export function together(pieces, poses) {
  const n = Math.min(pieces.length, poses.length);
  let points = 0, corners = 0, tints = 0;
  for (let i = 0; i < n; i++) { points += pieces[i].positions.length; corners += pieces[i].triangles.length; tints += pieces[i].colors.length; }
  const positions = new Float32Array(points), normals = new Float32Array(points), uvs = new Float32Array(points / 3 * 2), triangles = new Uint32Array(corners), colors = new Float32Array(tints);
  let at = 0, to = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const s = pieces[i], { at: p, turn: q, scale: k } = poses[i], [x, y, z, w] = q;
    const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
    for (let j = 0; j < s.positions.length; j += 3) {
      const a = s.positions[j] * k[0], b = s.positions[j + 1] * k[1], d = s.positions[j + 2] * k[2], e = s.normals[j], f = s.normals[j + 1], g = s.normals[j + 2];
      for (let r = 0; r < 3; r++) {
        positions[at + j + r] = m[r * 3] * a + m[r * 3 + 1] * b + m[r * 3 + 2] * d + p[r];
        normals[at + j + r] = m[r * 3] * e + m[r * 3 + 1] * f + m[r * 3 + 2] * g;
      }
    }
    uvs.set(s.uvs, at / 3 * 2); colors.set(s.colors, c);
    for (let j = 0; j < s.triangles.length; j++) triangles[to + j] = at / 3 + s.triangles[j];
    at += s.positions.length; to += s.triangles.length; c += s.colors.length;
  }
  return new Mesh({ positions, normals, uvs, triangles, colors });
}
/** Normals shared between the faces that meet at a point. */
export function shareNormals(p, triangles) {
  const n = new Float64Array(p.length), out = new Float32Array(p.length);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    n[a] += x; n[a + 1] += y; n[a + 2] += z; n[b] += x; n[b + 1] += y; n[b + 2] += z; n[c] += x; n[c + 1] += y; n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]);
    if (l > 1e-10) { out[i] = n[i] / l; out[i + 1] = n[i + 1] / l; out[i + 2] = n[i + 2] / l; } else out[i + 1] = 1;
  }
  return out;
}

// Drawing flat things -----------------------------------------------------------------------------------

/** Two canvases a flat simulation draws on again and again. */
class Easel {
  /** A sheet in the film's own pixels, y down from the top, scaled to what is asked. With `light` what was drawn glows: [radius, strength]. */
  sheet(size, w, h, body, light = null) {
    const pw = clamp(rounded(size.width) || 0, 2, 8192), ph = clamp(rounded(size.height) || 0, 2, 8192);
    if (!this.canvas || this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas = new OffscreenCanvas(pw, ph); this.c = this.canvas.getContext('2d');
      this.halo = null;
    }
    const { canvas, c } = this;
    c.reset();
    c.scale(pw / w, ph / h);
    body(c);
    if (light) {
      const [radius, strength] = light;
      if (!this.halo) { this.halo = new OffscreenCanvas(pw, ph); this.h = this.halo.getContext('2d'); }
      const { halo, h: g } = this;
      g.reset();
      g.filter = `blur(${radius}px)`; g.drawImage(canvas, 0, 0);
      c.resetTransform(); c.globalCompositeOperation = 'lighter';
      for (let s = strength; s > 1e-3; s--) { c.globalAlpha = Math.min(1, s); c.drawImage(halo, 0, 0); }
      c.globalAlpha = 1;
    }
    return canvas;
  }
}
const css = (c, a = 1) => `rgb(${clamp(c[0], 0, 1) * 255} ${clamp(c[1], 0, 1) * 255} ${clamp(c[2], 0, 1) * 255} / ${clamp(c[3] * a, 0, 1)})`;
/** A soft round dot, sharp or out of focus. */
function dot(c, x, y, r, color, soft) {
  if (!(r > 0)) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(Math.max(0, 1 - soft), css(color)); g.addColorStop(Math.max(0, 1 - soft * 0.5), css(color, 0.55)); g.addColorStop(1, css(color, 0));
  c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 2 * PI); c.fill();
}
const line = (c, x0, y0, x1, y1) => { c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke(); };

/** The points inside the letters of a word, about its middle, y up, evenly and in a fixed order: [[x, y], ...]. */
export function letterPoints(word, height, n, seed, most = 1e9) {
  const text = [...word].slice(0, 40).join(''), font = '900 200px "Avenir Next", "Segoe UI Black", "Segoe UI", "Arial Black", sans-serif', h = 260;
  const ruler = new OffscreenCanvas(8, 8).getContext('2d');
  ruler.font = font;
  const w = Math.max(8, rounded(ruler.measureText(text).width) + 16), c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  c.font = font; c.fillStyle = '#fff'; c.fillText(text, 8, 200);
  const { data } = c.getImageData(0, 0, w, h), inside = [];
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 127) inside.push(i);
  if (!inside.length) throw new EditError('the word for the shape has no letters to fill');
  const r = new Chance(seed), out = [], k = Math.min(height / 145, most / w), step = inside.length / n;
  for (let i = 0; i < n; i++) {
    const p = inside[Math.min(inside.length - 1, Math.trunc((i + r.next()) * step))];
    out.push([((p % w) + r.next() - w / 2) * k, (h - 1 - Math.trunc(p / w) + r.next() - 133) * k]);
  }
  // Shuffled, so that neighbours in the list are not neighbours in the word.
  for (let i = out.length - 1; i > 0; i--) { const j = r.under(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

// Particles in space ------------------------------------------------------------------------------------

/** Numbers kept for each particle: place, speed, when it was born, how long it lives, its emitter and its number. */
const EACH = 10;

class ParticleSim extends Simulation {
  constructor(a) {
    super();
    let given = list(a, 'emitters', 32);
    if (!given.length) given = [{}];
    const seconds = secondsOf(a), most = count(a, 'max', 4000, 1, 20000), seed = seedOf(a);
    const emitters = this.emitters = given.map((e) => {
      const dir = vector(e, 'dir', [0, 1, 0]);
      return { path: new Path3(e, place(e, 'at', [0, 0, 0])), rate: number(e, 'rate', 200, 0, 20000), from: number(e, 'from', 0), to: number(e, 'to', 1e9),
        dir: len3(dir) > 1e-6 ? unit3(dir) : [0, 1, 0], spread: number(e, 'spread', 20, 0, 180) * PI / 180, speed: number(e, 'speed', 2, 0, 100), radius: number(e, 'radius', 0.02, 0, 50),
        life: number(e, 'life', 2, 0.02, 120), size: number(e, 'size', 0.02, 0.0005, 10), grow: number(e, 'grow', 0, -5, 10), colors: palette(e, ['#ffffff', '#ffd27f', '#ff7a3c']) };
    });
    const dt = 1 / 60;
    budget(seconds / dt * most, 1e8, 'max or seconds');
    const gravity = number(a, 'gravity', 9.81, -100, 100), drag = number(a, 'drag', 0.2, 0, 60), curl = number(a, 'curl', 0, 0, 100);
    const floor = real(a.floor) ? a.floor : null, bounce = number(a, 'bounce', 0.3, 0, 1);
    let goal = [], pull = 0, pullFrom = 0;
    if (a.attract != null) {
      const at = a.attract, mid = place(at, 'at', [0, 1, 0]);
      goal = letterPoints(words(at, 'word', 'O'), number(at, 'height', 1, 0.01, 100), most, seed).map((p) => [mid[0] + p[0], mid[1] + p[1], mid[2]]);
      pull = number(at, 'strength', 6, 0, 40); pullFrom = number(at, 'from', 0);
    }
    const all = this.all = new Float64Array(most * EACH), w = [0, 0, 0];
    this.n = 0;
    let made = emitters.map(() => 0), next = 0;
    this.take = new Recording({ seconds, dt, bytes: most * EACH * 8,
      save: () => ({ all: all.slice(0, this.n * EACH), made: [...made], next }),
      load: (s) => { all.set(s.all); this.n = s.all.length / EACH; made = [...s.made]; next = s.next; },
      step: (k) => {
        const t = k * dt;
        let n = 0;
        for (let i = 0; i < this.n; i++) {
          const o = i * EACH;
          if (t - all[o + 6] >= all[o + 7]) continue;
          if (n !== i) all.copyWithin(n * EACH, o, o + EACH);
          n++;
        }
        emitters.forEach((e, i) => {
          if (t < e.from || t >= e.to) return;
          const due = Math.floor((Math.min(t + dt, e.to) - e.from) * e.rate);
          while (made[i] < due) {
            made[i]++;
            if (n >= most) continue;
            const r = new Chance(seed * 7919 + next * 31 + i), side = Math.abs(e.dir[1]) < 0.9 ? unit3(cross3(e.dir, [0, 1, 0])) : [1, 0, 0], up = cross3(e.dir, side);
            const cosine = 1 - r.next() * (1 - Math.cos(e.spread)), sine = Math.sqrt(Math.max(0, 1 - cosine * cosine)), around = r.next() * 2 * PI;
            const from = e.path.at(t).at, off = r.ball(), speed = e.speed * r.next(0.75, 1.25), o = n * EACH;
            for (let x = 0; x < 3; x++) {
              all[o + x] = from[x] + off[x] * e.radius;
              all[o + 3 + x] = (e.dir[x] * cosine + (side[x] * Math.cos(around) + up[x] * Math.sin(around)) * sine) * speed;
            }
            all[o + 6] = t + r.next() * dt; all[o + 7] = e.life * r.next(0.7, 1.3); all[o + 8] = i; all[o + 9] = next;
            next++; n++;
          }
        });
        this.n = n;
        const slow = Math.exp(-drag * dt), hold = pull > 0 && t >= pullFrom;
        for (let o = 0; o < n * EACH; o += EACH) {
          let x = all[o], y = all[o + 1], z = all[o + 2], vx = all[o + 3], vy = all[o + 4] - gravity * dt * (hold ? 0.1 : 1), vz = all[o + 5];
          if (curl > 0) { swirl(x * 1.6, y * 1.6, z * 1.6, t, w); vx += w[0] * curl * dt; vy += w[1] * curl * dt; vz += w[2] * curl * dt; }
          if (hold) {
            // A damped spring toward a place of its own in the letters.
            const g = goal[all[o + 9] % goal.length], q = pull * pull, b = pull * 1.4;
            vx += ((g[0] - x) * q - vx * b) * dt; vy += ((g[1] - y) * q - vy * b) * dt; vz += ((g[2] - z) * q - vz * b) * dt;
          }
          vx *= slow; vy *= slow; vz *= slow;
          x += vx * dt; y += vy * dt; z += vz * dt;
          if (floor !== null && y < floor) { y = floor; if (vy < 0) { vy *= -bounce; vx *= 0.8; vz *= 0.8; } }
          all[o] = x; all[o + 1] = y; all[o + 2] = z; all[o + 3] = vx; all[o + 4] = vy; all[o + 5] = vz;
        }
      } });
  }
  /** Calls `f` with where each living particle starts in `all`, how old it is (0 to 1), and how far on from the last step. */
  alive(t, f) {
    const at = this.take.place(t), dt = this.take.dt, now = (at.k + at.f) * dt;
    this.take.go(at.k);
    for (let o = 0; o < this.n * EACH; o += EACH) { const age = (now - this.all[o + 6]) / this.all[o + 7]; if (age >= 0 && age < 1) f(o, age, at.f * dt); }
  }
  points(t) {
    const out = [], { all } = this;
    this.alive(t, (o, age, on) => {
      const e = this.emitters[all[o + 8]];
      // In quickly, out slowly, so nothing pops.
      const size = e.size * Math.max(0, 1 + e.grow * age) * Math.min(1, age * 12) * Math.min(1, (1 - age) * 4);
      out.push(all[o] + all[o + 3] * on, all[o + 1] + all[o + 4] * on, all[o + 2] + all[o + 5] * on, size);
    });
    return Float32Array.from(out);
  }
  colors(t) {
    const out = [];
    this.alive(t, (o, age) => {
      const c = this.emitters[this.all[o + 8]].colors, x = age * (c.length - 1), i = clamp(Math.trunc(x), 0, Math.max(0, c.length - 2)), m = c.length === 1 ? c[0] : mix4(c[i], c[i + 1], x - i);
      out.push(...linearLight(m), m[3] * Math.min(1, (1 - age) * 3));
    });
    return Float32Array.from(out);
  }
}

// A flock -----------------------------------------------------------------------------------------------

/** The turn whose three axes are these. */
function turnOf(a, b, c) {
  const trace = a[0] + b[1] + c[2];
  if (trace > 0) { const s = Math.sqrt(trace + 1) * 2; return [(b[2] - c[1]) / s, (c[0] - a[2]) / s, (a[1] - b[0]) / s, s / 4]; }
  if (a[0] > b[1] && a[0] > c[2]) { const s = Math.sqrt(1 + a[0] - b[1] - c[2]) * 2; return [s / 4, (b[0] + a[1]) / s, (c[0] + a[2]) / s, (b[2] - c[1]) / s]; }
  if (b[1] > c[2]) { const s = Math.sqrt(1 + b[1] - a[0] - c[2]) * 2; return [(b[0] + a[1]) / s, s / 4, (c[1] + b[2]) / s, (c[0] - a[2]) / s]; }
  const s = Math.sqrt(1 + c[2] - a[0] - b[1]) * 2;
  return [(c[0] + a[2]) / s, (c[1] + b[2]) / s, s / 4, (a[1] - b[0]) / s];
}

class FlockSim extends Simulation {
  constructor(a) {
    super();
    const n = count(a, 'count', 200, 2, 2000), mid = place(a, 'at', [0, 2, 0]), box = within(vector(a, 'size', [4, 2, 4]), 0.2, 200);
    const speed = number(a, 'speed', 2, 0.1, 50), seconds = secondsOf(a), dt = 1 / 30;
    budget(seconds / dt * n * n, 3e9, 'count or seconds');
    const r = new Chance(seedOf(a));
    let p = this.p = new Float64Array(n * 3), v = this.v = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) {
      const b = r.ball(), d = unit3(add3([1, 0, 0], mul3(r.ball(), 0.6)));
      for (let x = 0; x < 3; x++) { p[i * 3 + x] = mid[x] + b[x] * box[x] * 0.4; v[i * 3 + x] = d[x] * speed; }
    }
    this.wing = number(a, 'r', 0.04, 0.005, 2);
    this.pieces = Array(n).fill(FlockSim.dart(this.wing, linearLight(tint(a.color, [0.9, 0.9, 0.95, 1]))));
    const way = new Path3(a, mid), near = Math.max(0.25, this.wing * 8), close = near * near, seenAt = close * 4, w = [0, 0, 0];
    this.take = new Recording({ seconds, dt, bytes: n * 48, save: () => [p.slice(), v.slice()], load: (s) => { p.set(s[0]); v.set(s[1]); },
      step: (k) => {
        const t = k * dt, nv = new Float64Array(n * 3);
        let goal = way.at(t).at;
        // With no keys they circle about their middle.
        if (!way.moves) goal = add3(goal, [Math.cos(t * 0.6) * box[0] * 0.35, Math.sin(t * 0.9) * box[1] * 0.4 * 0.35, Math.sin(t * 0.6) * box[2] * 0.35]);
        for (let i = 0; i < n * 3; i += 3) {
          const x = p[i], y = p[i + 1], z = p[i + 2];
          let ax = 0, ay = 0, az = 0, lx = 0, ly = 0, lz = 0, mx = 0, my = 0, mz = 0, seen = 0;
          for (let j = 0; j < n * 3; j += 3) {
            const dx = p[j] - x, dy = p[j + 1] - y, dz = p[j + 2] - z, q = dx * dx + dy * dy + dz * dz;
            if (q > seenAt || j === i) continue;
            lx += v[j]; ly += v[j + 1]; lz += v[j + 2]; mx += p[j]; my += p[j + 1]; mz += p[j + 2]; seen++;
            if (q < close) { const s = Math.max(1e-4, q); ax -= dx / s; ay -= dy / s; az -= dz / s; }
          }
          const off = (i / 3) % 7, s = speed * near * 0.6;
          swirl(x * 0.8 + off, y * 0.8 + off, z * 0.8 + off, t, w);
          let fx = ax * s, fy = ay * s, fz = az * s;
          if (seen > 0) {
            fx += (lx / seen - v[i]) * 1.5 + (mx / seen - x) * 0.9; fy += (ly / seen - v[i + 1]) * 1.5 + (my / seen - y) * 0.9; fz += (lz / seen - v[i + 2]) * 1.5 + (mz / seen - z) * 0.9;
          }
          fx += (goal[0] - x) * speed * 0.8 + w[0] * speed * 0.6; fy += (goal[1] - y) * speed * 0.8 + w[1] * speed * 0.6; fz += (goal[2] - z) * speed * 0.8 + w[2] * speed * 0.6;
          const ux = v[i] + fx * dt, uy = v[i + 1] + fy * dt, uz = v[i + 2] + fz * dt, l = Math.max(1e-5, Math.sqrt(ux * ux + uy * uy + uz * uz)), g = clamp(l, speed * 0.7, speed * 1.35) / l;
          nv[i] = ux * g; nv[i + 1] = uy * g; nv[i + 2] = uz * g;
        }
        v.set(nv);
        for (let i = 0; i < n * 3; i++) p[i] += nv[i] * dt;
      } });
  }
  /** A small dart that points along x. */
  static dart(r, c) {
    const m = new Making(), nose = [r * 2.2, 0, 0], left = [-r, 0, -r * 1.3], right = [-r, 0, r * 1.3], top = [-r * 0.6, r * 0.5, 0], low = [-r * 0.6, -r * 0.25, 0];
    for (const f of [[nose, top, left], [nose, right, top], [nose, left, low], [nose, low, right], [left, top, right], [left, right, low]]) m.addFace(f, c);
    return m.mesh;
  }
  poses(t) {
    const { k, f } = this.take.place(t), on = this.take.dt * f, out = [];
    this.take.go(k);
    for (let i = 0; i < this.p.length; i += 3) {
      const u = [this.v[i], this.v[i + 1], this.v[i + 2]], v = unit3(u);
      // Nose along the way it flies, wings kept level.
      const side = unit3(add3(unit3(cross3(v, [0, 1, 0])), [0, 0, 1e-4])), up = cross3(side, v);
      out.push(new Pose([this.p[i] + u[0] * on, this.p[i + 1] + u[1] * on, this.p[i + 2] + u[2] * on], turnOf(v, up, side)));
    }
    return out;
  }
  points(t) { return Float32Array.from(this.poses(t).flatMap((p) => [...p.at, this.wing * 2])); }
  mesh(t) { return together(this.pieces, this.poses(t)); }
}

// Flat things worked out directly, with no steps ----------------------------------------------------------

/** The size of a flat scene and how long it runs. */
export class Flat {
  constructor(a) { this.w = number(a, 'w', 1920, 16, 8192); this.h = number(a, 'h', 1080, 16, 8192); this.seconds = secondsOf(a); }
  clock(t) { return Number.isFinite(t) ? clamp(t, 0, this.seconds) : 0; }
}
/** Where a thing is that was thrown into air that holds it back: slows to falling at a steady speed. */
function thrown(p, v, fall, drag, t) {
  const k = (1 - Math.exp(-drag * t)) / drag;
  return [p[0] + v[0] * k, p[1] + fall * t + (v[1] - fall) * k];
}
class FlatSim extends Simulation {
  constructor(a) { super(); this.flat = new Flat(a); this.easel = new Easel(); }
  /** `body` draws on a canvas in the film's pixels; `light` is how far what it drew glows, in those pixels, and how strongly. */
  sheet(size, body, light = null) { return this.easel.sheet(size, this.flat.w, this.flat.h, body, light && [Math.max(1, light[0] * size.width / this.flat.w), light[1]]); }
}

class Confetti extends FlatSim {
  constructor(a) {
    super(a);
    const f = this.flat, bits = this.bits = [], colors = palette(a, ['#ff4d6d', '#ffd23f', '#3bceac', '#4d9de0', '#b388ff', '#ff8c42', '#f7f4ea']);
    const size = number(a, 'size', 26, 2, 300), gravity = number(a, 'gravity', 900, 10, 10000), r = new Chance(seedOf(a));
    const bit = (born, p, v) => {
      const shape = Math.trunc(f32(r.next() * 10)), s = size * r.next(0.7, 1.3);
      // Mostly paper squares, some long ribbons, some dots.
      const w = shape < 6 ? s : shape < 8 ? s * 0.34 : s * 0.75, h = shape < 6 ? s * 0.62 : shape < 8 ? s * 2.1 : s * 0.75, drag = r.next(2.2, 4.2);
      bits.push({ born, p, v, w, h, spin: r.next(-4, 4), flip: r.next(3, 11), sway: r.next(14, 60), phase: r.next(0, 6.28), drag, fall: gravity * r.next(0.8, 1.25) / drag, color: colors[r.under(colors.length)], shape: shape < 6 ? 0 : shape < 8 ? 1 : 2 });
    };
    const rain = number(a, 'rain', 0, 0, 2000);
    let bursts = list(a, 'bursts', 40);
    if (!bursts.length && rain === 0) bursts = [{}];
    for (const b of bursts) {
      const n = count(b, 'count', 160, 1, 3000), at = pair(b, 'at', [f.w / 2, f.h * 0.8]), born = number(b, 't', 0.2);
      const speed = number(b, 'speed', 1400 * f.h / 1080, 0, 20000), dir = number(b, 'dir', -90) * PI / 180, spread = number(b, 'spread', 70, 0, 360) * PI / 180;
      if (bits.length + n > 8000) throw new EditError('too much confetti, use at most 8000 pieces');
      for (let i = 0; i < n; i++) {
        // The air takes most of the speed at once, so they are thrown much faster than they end.
        const q = dir + r.next(-0.5, 0.5) * spread, v = speed * 2.2 * (0.25 + 0.75 * Math.sqrt(r.next()));
        bit(born + r.next(0, 0.08), at, [Math.cos(q) * v, Math.sin(q) * v]);
      }
    }
    const falling = Math.min(6000, Math.trunc(rain * f.seconds));
    for (let i = 0; i < falling; i++) { const p = [r.next(0, f.w), -size * 3], v = [r.next(-60, 60), r.next(0, 200)]; bit(i / rain, p, v); }
  }
  picture(t, size) {
    const now = this.flat.clock(t), { w: W, h: H } = this.flat;
    return this.sheet(size, (c) => {
      c.lineCap = 'round';
      for (const b of this.bits) {
        const age = now - b.born;
        if (age < 0) continue;
        const p = thrown(b.p, b.v, b.fall, b.drag, age);
        // Flutter grows as the throw dies away.
        const calm = 1 - Math.exp(-age * 2);
        p[0] += Math.sin(age * b.flip * 0.45 + b.phase) * b.sway * calm;
        p[1] += Math.sin(age * b.flip * 0.9 + b.phase * 2) * b.sway * 0.25 * calm;
        if (p[1] > H + 100 || p[0] < -100 || p[0] > W + 100) continue;
        const face = Math.cos(age * b.flip + b.phase), turn = b.spin * age * 0.8 + b.phase + Math.sin(age * b.flip * 0.45 + b.phase) * 0.6;
        // The side that is turned from the light is darker, and it catches the light as it comes round.
        const lit = 0.62 + 0.38 * Math.abs(face), flash = Math.max(0, face) ** 12 * 0.35;
        let col = [b.color[0] * lit + flash, b.color[1] * lit + flash, b.color[2] * lit + flash, b.color[3]];
        if (face < 0) col = [col[0] * 0.82, col[1] * 0.82, col[2] * 0.86, col[3]];
        c.save();
        c.translate(p[0], p[1]); c.rotate(turn);
        const w = b.w, h = b.h * Math.max(0.09, Math.abs(face));
        c.fillStyle = css(col);
        if (b.shape === 0) c.fillRect(-w / 2, -h / 2, w, h);
        else if (b.shape === 2) { c.beginPath(); c.ellipse(0, 0, w / 2, h / 2, 0, 0, 2 * PI); c.fill(); } else {
          // A curled ribbon.
          const long = b.h, bend = face * w * 1.6;
          c.strokeStyle = css(col); c.lineWidth = w;
          c.beginPath(); c.moveTo(0, -long / 2); c.bezierCurveTo(bend, -long / 6, -bend, long / 6, 0, long / 2); c.stroke();
        }
        c.restore();
      }
    });
  }
}

const wrap = (x, by) => { const y = x % by; return y < 0 ? y + by : y; };

class Snow extends FlatSim {
  constructor(a) {
    super(a);
    this.n = count(a, 'count', 700, 1, 5000); this.wind = number(a, 'wind', 30, -2000, 2000); this.speed = number(a, 'speed', 90, 1, 3000);
    this.size = number(a, 'size', 6, 0.5, 80); this.color = tint(a.color, [0.95, 0.97, 1, 1]); this.seed = seedOf(a);
  }
  picture(t, out) {
    const now = this.flat.clock(t), { w: W, h: H } = this.flat, r = new Chance(this.seed), { wind, speed, size, color } = this;
    // Far flakes are small, slow and faint; a few near ones are big and out of focus.
    return this.sheet(out, (c) => {
      for (let i = 0; i < this.n; i++) {
        const deep = r.next(), near = i % 40 === 0, z = near ? r.next(2.6, 4.2) : 0.35 + deep * deep * 1.4;
        const x0 = r.next(0, W), y0 = r.next(0, H), ph = r.next(0, 6.28), pace = r.next(0.75, 1.25);
        const y = wrap(y0 + now * speed * z * pace, H + 200), x = wrap(x0 + now * wind * z + Math.sin(now * pace * 1.3 + ph) * 22 * z + Math.sin(now * 0.37 + ph * 3) * 30, W + 200);
        const rad = size * z * r.next(0.6, 1.1), alpha = near ? 0.3 : Math.min(1, 0.25 + z * 0.55);
        dot(c, x - 100, y - 100, rad, [color[0], color[1], color[2], color[3] * alpha], near ? 0.55 : 0.4);
      }
    });
  }
}

class Rain extends FlatSim {
  constructor(a) {
    super(a);
    this.n = count(a, 'count', 500, 1, 5000); this.lean = Math.tan(number(a, 'angle', 10, -60, 60) * PI / 180); this.speed = number(a, 'speed', 1800, 50, 10000);
    this.length = number(a, 'length', 60, 2, 600); this.color = tint(a.color, [0.72, 0.82, 0.95, 1]); this.splash = flag(a, 'splash', true); this.seed = seedOf(a);
  }
  picture(t, out) {
    const now = this.flat.clock(t), { w: W, h: H } = this.flat, r = new Chance(this.seed), { lean, speed, length, color, splash } = this;
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
      for (let i = 0; i < this.n; i++) {
        const z = 0.35 + r.next() ** 2 * 1.1, x0 = r.next(-0.3, 1.3) * W, start = r.next(), floor = H * (0.78 + 0.2 * r.next());
        const v = speed * (0.55 + 0.45 * z), len = length * z * r.next(0.7, 1.4), round = (floor + len + 200) / v, age = ((now / round + start) % 1) * round;
        const y = -200 + age * v, x = x0 + lean * y, head = Math.min(y, floor), tail = y - len;
        if (tail < floor && head > tail) {
          const g = c.createLinearGradient(x - lean * len, tail, x, head);
          g.addColorStop(0, css(color, 0)); g.addColorStop(1, css(color));
          c.globalAlpha = Math.min(1, 0.35 + z * 0.55); c.strokeStyle = g; c.lineWidth = 1.4 + z * 2.2;
          line(c, x - lean * len, tail, x, head);
          c.globalAlpha = 1;
        }
        // Where it lands, a ring and two drops for a moment.
        const since = age - (floor + 200) / v;
        if (splash && since >= 0 && since < 0.18) {
          const k = since / 0.18, fx = x0 + lean * floor, rad = (3 + 16 * k) * z;
          c.strokeStyle = css(color, (1 - k) * 0.5 * Math.min(1, z)); c.lineWidth = 1.2 * z;
          c.beginPath(); c.ellipse(fx, floor, rad, rad * 0.28, 0, 0, 2 * PI); c.stroke();
          c.fillStyle = css(color, (1 - k) * 0.8);
          for (const s of [-1, 1]) { c.beginPath(); c.arc(fx + s * rad * 0.8 + z, floor - Math.sin(k * 3.14) * 16 * z + z, z, 0, 2 * PI); c.fill(); }
        }
      }
    });
  }
}

/** The color of something glowing as it cools: white, gold, orange, dark red. */
const cooling = (base, age) => (age < 0.25 ? mix4([1, 0.97, 0.86, 1], base, age * 4) : mix4(base, [base[0] * 0.75, base[1] * 0.25, base[2] * 0.2, base[3]], (age - 0.25) / 0.75));

class Sparks extends FlatSim {
  constructor(a) {
    super(a);
    const f = this.flat;
    this.gravity = number(a, 'gravity', 1400, -20000, 20000); this.floor = real(a.floor) ? a.floor : null;
    this.color = tint(a.color, [1, 0.62, 0.2, 1]); this.seed = seedOf(a);
    let given = list(a, 'emitters', 12);
    if (!given.length) given = [{}];
    this.emitters = given.map((e) => ({ path: new Path3(e, [...pair(e, 'at', [f.w / 2, f.h * 0.65]), 0]), rate: number(e, 'rate', 320, 0, 3000), from: number(e, 'from', 0), to: number(e, 'to', 1e9),
      dir: number(e, 'dir', -90) * PI / 180, spread: number(e, 'spread', 35, 0, 360) * PI / 180, speed: number(e, 'speed', 1300, 0, 20000), life: number(e, 'life', 0.9, 0.05, 10) }));
  }
  picture(t, out) {
    const now = this.flat.clock(t), { gravity, floor, color, seed } = this;
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
      this.emitters.forEach((e, n) => {
        if (!(e.rate > 0)) return;
        const first = Math.max(0, Math.trunc((now - e.life * 1.5 - e.from) * e.rate)), last = Math.trunc((Math.min(now, e.to) - e.from) * e.rate);
        if (last <= first) return;
        for (let j = first; j < Math.min(last, first + 6000); j++) {
          const born = e.from + j / e.rate, r = new Chance(seed + j * 977 + n * 100_003), life = e.life * r.next(0.35, 1.5), age = now - born;
          if (age < 0 || age > life) continue;
          const lean = r.next() - r.next(), q = e.dir + lean * e.spread, v = e.speed * r.next(0.2, 1.15), start = e.path.at(born).at, vel = [Math.cos(q) * v, Math.sin(q) * v];
          const at = (x) => { const p = thrown(start, vel, gravity / 1.6, 1.6, Math.max(0, x)); if (floor !== null && p[1] > floor) p[1] = floor - (p[1] - floor) * 0.3; return p; };
          const k = age / life;
          c.strokeStyle = css(cooling(color, k), 1 - k * k); c.lineWidth = r.next(3, 7) * (1 - k * 0.6);
          c.beginPath(); c.moveTo(...at(age - 0.07)); c.lineTo(...at(age - 0.035)); c.lineTo(...at(age)); c.stroke();
        }
        // The hot spot they fly from, flickering.
        if (now >= e.from && now < e.to) { const p = e.path.at(now).at; dot(c, p[0], p[1], new Chance(seed + Math.trunc(now * 30)).next(48, 70), [1, 0.8, 0.5, 0.85], 1); }
      });
    }, [14, 1.3]);
  }
}

const RISE = 0.9;

class Fireworks extends FlatSim {
  constructor(a) {
    super(a);
    const f = this.flat, colors = palette(a, ['#ff5a7a', '#ffc94d', '#62e8ff', '#b58cff', '#7dff9b', '#fff1d0']), given = list(a, 'shells', 80), scale = f.h / 1080, r = new Chance(this.seed = seedOf(a));
    this.shells = given.map((s, i) => ({ t: number(s, 't', 1 + i), at: pair(s, 'at', [f.w * r.next(0.2, 0.8), f.h * r.next(0.18, 0.45)]), color: tint(s?.color, colors[i % colors.length]),
      count: count(s, 'count', 170, 5, 600), speed: number(s, 'speed', 600, 10, 4000) * scale, ring: flag(s, 'ring') }));
    if (!given.length) {
      const every = number(a, 'every', 0.8, 0.15, 30);
      for (let t = 0.9, i = 0; t < f.seconds && i < 80; i++) {
        this.shells.push({ t, at: [f.w * r.next(0.15, 0.85), f.h * r.next(0.16, 0.44)], color: colors[i % colors.length], count: 160 + Math.trunc(r.next(0, 100)), speed: r.next(500, 720) * scale, ring: i % 5 === 3 });
        t += every * r.next(0.6, 1.4);
      }
    }
  }
  get hits() { return this.shells.map((s, body) => ({ t: s.t, force: Math.min(1, s.count / 180), body })).filter((h) => h.t <= this.flat.seconds); }
  picture(t, out) {
    const now = this.flat.clock(t), H = this.flat.h;
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
      this.shells.forEach((s, n) => {
        const age = now - s.t;
        if (age < -RISE || age > 3) return;
        const r = new Chance(this.seed + n * 7001);
        if (age < 0) {
          // The shell climbing, slowing as it gets there, with a few sparks falling off.
          const start = [s.at[0] + r.next(-90, 90), H + 20], k = 1 + age / RISE;
          for (let j = 0; j < 14; j++) {
            const b = k - j * 0.016;
            if (b <= 0) break;
            const fade = 1 - j / 14, e = 1 - (1 - b) * (1 - b), x = start[0] + (s.at[0] - start[0]) * (e * 0.4 + b * 0.1), y = start[1] + (s.at[1] - start[1]) * e;
            const dx = r.next(-3, 3), dy = r.next(-3, 3);
            dot(c, x + dx, y + dy, 2 + 4 * fade, [1, 0.78, 0.45, fade], 0.8);
          }
          return;
        }
        if (age < 0.25) dot(c, s.at[0], s.at[1], s.speed * (0.2 + age * 1.2), [s.color[0], s.color[1], s.color[2], (1 - age * 4) * 0.55], 1);
        for (let j = 0; j < s.count; j++) {
          // Even over a ball, seen from the front.
          const z = s.ring ? r.next(-0.12, 0.12) : r.next(-1, 1), q = r.next(0, 6.2832), flat = Math.sqrt(1 - z * z), far = flat * s.speed * r.next(0.93, 1.05) * 1.9;
          const v = [Math.cos(q) * far, Math.sin(q) * (s.ring ? 0.55 : 1) * far], life = r.next(1.3, 2.3), twinkle = r.next(0, 6.28);
          if (age > life) continue;
          const k = age / life, at = (x) => thrown(s.at, v, 75, 2.1, Math.max(0, x));
          let alpha = 1 - k * k;
          if (k > 0.6) alpha *= 0.55 + 0.45 * Math.sin(age * 34 + twinkle * (j % 7 + 1));
          const col = k < 0.12 ? mix4([1, 1, 0.95, 1], s.color, k / 0.12) : s.color, tip = at(age);
          // A tail in three pieces that thins and fades.
          let from = tip;
          for (let m = 1; m <= 3; m++) {
            const to = at(age - m * 0.07);
            c.strokeStyle = css(col, alpha * (1 - (m - 1) * 0.33)); c.lineWidth = (5.6 - m * 1.3) * (1 - k * 0.5);
            line(c, ...from, ...to);
            from = to;
          }
          if (j % 3 === 0) dot(c, ...tip, 8 * (1 - k), [1, 0.96, 0.88, alpha], 0.8);
        }
      });
    }, [16, 1.5]);
  }
}

class Strings extends FlatSim {
  constructor(a) {
    super(a);
    const n = this.n = count(a, 'count', 5, 1, 24), { seconds } = this.flat;
    this.pitch = number(a, 'pitch', 2.2, 0.2, 40); this.ring = number(a, 'ring', 2, 0.1, 20); this.amp = number(a, 'amp', 130, 1, 2000); this.width = number(a, 'width', 3, 0.5, 60);
    this.colors = palette(a, ['#62e8ff', '#7dffc3', '#ffe27a', '#ff9e6b', '#ff6ba8', '#b58cff']);
    const r = new Chance(seedOf(a)), p = list(a, 'plucks', 500).map((j) => ({ t: number(j, 't', 0), string: count(j, 'string', 0, 0, n - 1), at: number(j, 'at', 0.3, 0.02, 0.98), strength: number(j, 'strength', 1, 0, 3) }));
    if (!p.length) for (let i = 0; i < Math.trunc(seconds / 0.45) + 1; i++) p.push({ t: 0.2 + i * 0.45, string: (i * 3 + 1) % n, at: r.next(0.15, 0.85), strength: r.next(0.6, 1) });
    this.plucks = p.sort((x, y) => x.t - y.t);
    // Every way a string can swing, along its length.
    this.ways = Array.from({ length: 13 }, (_, m) => Float64Array.from({ length: 161 }, (_, j) => Math.sin(m * PI * j / 160)));
  }
  get hits() { return this.plucks.filter((p) => p.t <= this.flat.seconds).map((p) => ({ t: p.t, force: p.strength, body: p.string })); }
  picture(t, out) {
    const now = this.flat.clock(t), { w: W, h: H } = this.flat, x0 = W * 0.08, long = W * 0.84, { n, pitch, ring, amp, width, colors, ways } = this;
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round';
      for (let s = 0; s < n; s++) {
        const y = H * (s + 0.5) / n * 0.76 + H * 0.12, col = colors[s % colors.length], f = pitch * (1 + s * 0.22), mine = this.plucks.filter((p) => p.string === s && p.t <= now);
        let loud = 0;
        // How the string lies a moment `back` from now.
        const lies = (back) => {
          const wave = new Float64Array(161);
          for (const p of mine) {
            const age = now - p.t - back;
            if (age < 0 || age > ring * 3) continue;
            const fade = Math.exp(-age / ring * 1.6);
            loud = Math.max(loud, fade * p.strength);
            // The shape of a plucked string as a sum of its ways of swinging; high ones die first.
            for (let m = 1; m <= 12; m++) {
              const k = m * PI, a = 2 * Math.sin(k * p.at) / (k * k * p.at * (1 - p.at)) * Math.cos(age * f * m * 6.2832) * Math.exp(-age / ring * (m - 1) * 0.6) * fade * p.strength * amp, w = ways[m];
              for (let j = 0; j <= 160; j++) wave[j] += a * w[j];
            }
          }
          c.beginPath();
          for (let j = 0; j <= 160; j++) c.lineTo(x0 + long * j / 160, y + wave[j]);
        };
        // Faint copies from just before: the fan a shaking string makes to the eye.
        for (let g = 9; g > 0; g--) { lies(g * 0.022); c.strokeStyle = css(col, 0.16 * (1 - g / 10)); c.lineWidth = width; c.stroke(); }
        lies(0);
        c.strokeStyle = css(col, 0.22 + loud * 0.2); c.lineWidth = width * (3 + loud * 3); c.stroke();
        c.strokeStyle = css(mix4(col, [1, 1, 1, 1], Math.min(0.8, loud * 0.6))); c.lineWidth = width; c.stroke();
        for (const end of [x0, x0 + long]) dot(c, end, y, width * 4, col, 0.5);
      }
    }, [12, 0.8]);
  }
}

// Flat things worked out in steps -------------------------------------------------------------------------

/** A net of springs held at its edge, pushed where it is poked. */
class WebSim extends FlatSim {
  constructor(a) {
    super(a);
    const f = this.flat, cols = this.cols = count(a, 'cols', 32, 2, 80), rows = this.rows = count(a, 'rows', 18, 2, 80), w = cols + 1, n = w * (rows + 1);
    this.color = tint(a.color, [0.42, 0.72, 1, 1]);
    const rest = this.rest = new Float64Array(n * 2);
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const o = (j * w + i) * 2; rest[o] = f.w * (0.04 + 0.92 * i / cols); rest[o + 1] = f.h * (0.05 + 0.9 * j / rows); }
    const p = this.p = rest.slice(), v = this.v = new Float64Array(n * 2);
    const pokes = list(a, 'pokes', 100).map((j) => ({ t: number(j, 't', 0.5), at: pair(j, 'at', [f.w / 2, f.h / 2]), strength: number(j, 'strength', 600, -5000, 5000), radius: number(j, 'radius', 200, 5, 4000) }));
    if (!pokes.length) {
      const r = new Chance(seedOf(a));
      for (let i = 0; i < Math.trunc(f.seconds / 1.1) + 1; i++) pokes.push({ t: 0.3 + i * 1.1, at: [f.w * r.next(0.2, 0.8), f.h * r.next(0.2, 0.8)], strength: (i % 2 === 0 ? 1 : -1) * 620, radius: 280 });
    }
    const dt = 1 / 120, stiff = number(a, 'stiffness', 0.5, 0.02, 1);
    budget(f.seconds / dt * n, 6e8, 'cols, rows or seconds');
    const add = new Float64Array(n * 2), pull = stiff * 2400, hold = -pull * 0.06, most = 1.4 * f.w / cols;
    this.take = new Recording({ seconds: f.seconds, dt, bytes: n * 32, save: () => [p.slice(), v.slice()], load: (s) => { p.set(s[0]); v.set(s[1]); },
      step: (k) => {
        const t = k * dt;
        for (const poke of pokes) if (poke.t >= t && poke.t < t + dt) for (let o = 0; o < n * 2; o += 2) {
          const dx = p[o] - poke.at[0], dy = p[o + 1] - poke.at[1], l = Math.hypot(dx, dy), x = l / poke.radius;
          if (x < 2.5) { const much = poke.strength * Math.exp(-x * x); v[o] += (l > 1e-3 ? dx / l : 0) * much; v[o + 1] += (l > 1e-3 ? dy / l : 1) * much; }
        }
        add.set(v);
        for (let j = 1; j < rows; j++) for (let i = 1; i < cols; i++) for (let q = (j * w + i) * 2, x = 0; x < 2; x++, q++) {
          const off = p[q] - rest[q], a = q - 2, b = q + 2, c = q - w * 2, d = q + w * 2;
          const apart = p[a] - rest[a] + p[b] - rest[b] + p[c] - rest[c] + p[d] - rest[d] - off * 4, faster = v[a] + v[b] + v[c] + v[d] - v[q] * 4;
          add[q] = v[q] + (off * hold - v[q] * 2.2 + apart * pull + faster * 3) * dt;
        }
        v.set(add);
        // Never farther than most of a cell from its own place, so the net cannot fold over itself.
        for (let o = 0; o < n * 2; o += 2) {
          const x = p[o] + v[o] * dt - rest[o], y = p[o + 1] + v[o + 1] * dt - rest[o + 1], l = Math.hypot(x, y), s = l > most ? most / l : 1;
          p[o] = rest[o] + x * s; p[o + 1] = rest[o + 1] + y * s;
        }
      } });
  }
  picture(t, out) {
    const { k, f } = this.take.place(t), { rest, cols, rows, color } = this, on = this.take.dt * f;
    this.take.go(k);
    const p = this.p.map((x, i) => x + this.v[i] * on), n = p.length / 2, w = cols + 1, away = Float64Array.from({ length: n }, (_, i) => Math.hypot(p[i * 2] - rest[i * 2], p[i * 2 + 1] - rest[i * 2 + 1]));
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
      const thread = (a, b) => {
        // Brighter where it is stretched or thrown out of place.
        const hot = Math.min(1, (away[a] + away[b]) / 90);
        c.strokeStyle = css(mix4(color, [1, 0.95, 0.85, 1], hot), 0.22 + hot * 0.7); c.lineWidth = 1.4 + hot * 2.2;
        line(c, p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1]);
      };
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { const m = j * w + i; if (i < cols) thread(m, m + 1); if (j < rows) thread(m, m + w); }
      for (let i = 0; i < n; i++) { const hot = Math.min(1, away[i] / 45); dot(c, p[i * 2], p[i * 2 + 1], 3 + hot * 6, mix4(color, [1, 1, 1, 1], hot), 0.6); }
    }, [7, 0.8]);
  }
}

/** Many small lights that drift on a flow, gather into a word and can be blown apart again. */
class SwarmSim extends FlatSim {
  constructor(a) {
    super(a);
    const f = this.flat, n = count(a, 'count', 6000, 10, 20000), mid = pair(a, 'at', [f.w / 2, f.h / 2]), dt = 1 / 60, seed = seedOf(a);
    budget(f.seconds / dt * n, 2.5e7, 'count or seconds');
    const goal = new Float64Array(n * 2);
    letterPoints(words(a, 'word', 'O'), number(a, 'height', 360, 10, 4000), n, seed, f.w * 0.9).forEach((g, i) => { goal[i * 2] = mid[0] + g[0]; goal[i * 2 + 1] = mid[1] - g[1]; });
    const colors = this.colors = palette(a, ['#ff5f8f', '#ffb14a', '#ffe9a8', '#5fe0ff', '#8d7bff']);
    this.dotSize = number(a, 'size', 6, 0.5, 60);
    const r = new Chance(seed + 9), p = this.p = new Float64Array(n * 2), v = this.v = new Float64Array(n * 2), span = Math.max(f.w, f.h), shade = this.shade = new Uint8Array(n);
    // Each has its own delay and pace, the same all through.
    const late = new Float64Array(n), pace = new Float64Array(n), own = new Chance(seed + 5);
    for (let i = 0; i < n; i++) {
      p[i * 2] = r.next(-0.1, 1.1) * f.w; p[i * 2 + 1] = r.next(-0.1, 1.1) * f.h;
      // Color by where it will stand, so the word reads as one sweep of color.
      shade[i] = clamp(Math.trunc(((goal[i * 2] - mid[0]) / span * 1.8 + 0.5) * colors.length), 0, colors.length - 1);
      late[i] = own.next() * 1.1; pace[i] = own.next(0.6, 1.4);
    }
    const gather = number(a, 'gather', 1, 0, 1e4), scatter = number(a, 'scatter', 1e9), flow = number(a, 'swirl', 120, 0, 3000) * 2.2, w = [0, 0, 0];
    this.take = new Recording({ seconds: f.seconds, dt, bytes: n * 32, save: () => [p.slice(), v.slice()], load: (s) => { p.set(s[0]); v.set(s[1]); },
      step: (k) => {
        const t = k * dt, scattered = t >= scatter;
        if (scatter >= t && scatter < t + dt) {
          const r = new Chance(seed + 77);
          for (let o = 0; o < n * 2; o += 2) { const s = r.next(1, 4), x = r.next(-200, 200), y = r.next(-300, 100); v[o] += (p[o] - mid[0]) * s + x; v[o + 1] += (p[o + 1] - mid[1]) * s + y; }
        }
        for (let i = 0, o = 0; i < n; i++, o += 2) {
          const g = scattered ? 0 : clamp((t - gather - late[i]) / 0.8, 0, 1), x = p[o], y = p[o + 1];
          swirl(x / 260, y / 260, (i % 13) * 0.21, t * 0.5, w);
          // Free: drawn along the flow. Gathering: a damped spring to its own place.
          let fx = (w[0] * flow - v[o] * 1.6) * (1 - g), fy = (w[1] * flow - v[o + 1] * 1.6) * (1 - g);
          if (g > 0) {
            const pull = 7 * pace[i] * (0.3 + 0.7 * g), q = pull * pull, brake = pull * 1.5;
            fx += ((goal[o] + w[0] * 3 - x) * q - v[o] * brake) * g; fy += ((goal[o + 1] + w[1] * 3 - y) * q - v[o + 1] * brake) * g;
          }
          v[o] += fx * dt; v[o + 1] += fy * dt;
          p[o] = x + v[o] * dt; p[o + 1] = y + v[o + 1] * dt;
        }
      } });
  }
  picture(t, out) {
    const { k, f } = this.take.place(t), { p, v, shade, colors } = this, on = this.take.dt * f;
    this.take.go(k);
    return this.sheet(out, (c) => {
      c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineWidth = this.dotSize;
      // All of one color in one go: far quicker than one at a time.
      colors.forEach((color, j) => {
        c.beginPath();
        for (let i = 0, o = 0; i < shade.length; i++, o += 2) {
          if (shade[i] !== j) continue;
          const x = p[o] + v[o] * on, y = p[o + 1] + v[o + 1] * on;
          c.moveTo(x - v[o] * 0.022, y - v[o + 1] * 0.022); c.lineTo(x + 0.1, y);
        }
        c.strokeStyle = css(color, 0.9); c.stroke();
      });
    }, [9, 1.4]);
  }
}
