// What the parts of a scripted film give each other. Every part is made once, when the script is read,
// and is then only asked "how is it at this time": the same question always gets the same answer, in any order.
//
// HOW THE SWIFT SHAPES LOOK HERE
//   Mesh       positions, normals, colors: Float32Array, three numbers a point. uvs: Float32Array, two a point. triangles: Uint32Array.
//   Pose       { at: [x, y, z], turn: [x, y, z, w], scale: [x, y, z] }
//   Volume     { size: [x, y, z], low: [x, y, z], cell, density: Float32Array, heat: Float32Array }
//   points(t)  Float32Array, four numbers a point: x, y, z, size.
//   picture(t, { width, height }) and Tracer.draw   an OffscreenCanvas, ImageBitmap or ImageData, or
//              { width, height, data: Float32Array | Uint8ClampedArray } with red, green, blue, alpha from the top row down, sRGB,
//              not multiplied by alpha, or null. A canvas may be used again for the next picture: it is copied at once.
//   Tracer.draw and Sims' picture may return a promise. Solid.make, Sims.make and Synth.said may not: a script waits for them.
//
// FILES AND OTHER SLOW THINGS
//   A script runs without a stop, but files, spoken words and decoded sound come from outside. things.file(name) and the
//   other questions below answer at once when the answer is there, and otherwise throw Wanted. Let it pass: whoever started
//   the work fetches what was wanted and does the work again from the start. Never swallow it in a catch (see `rethrow`).
import { EditError } from '../core/edl.js';

export { EditError };

/** A surface of triangles. Y is up, a unit is a metre, triangles run counter-clockwise seen from outside. */
export class Mesh {
  constructor({ positions, normals, uvs, triangles, colors } = {}) {
    this.positions = f32(positions); this.normals = f32(normals); this.uvs = f32(uvs);
    this.triangles = triangles instanceof Uint32Array ? triangles : new Uint32Array(triangles ?? 0);
    /** A colour for each point, linear and multiplied with the material, when there is one. */
    this.colors = f32(colors);
  }
  get bounds() {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], p = this.positions;
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < low[k]) low[k] = v; if (v > high[k]) high[k] = v; }
    return { low, high };
  }
}
const f32 = (v) => v instanceof Float32Array ? v : new Float32Array(v ?? 0);

export class Pose {
  constructor(at = [0, 0, 0], turn = [0, 0, 0, 1], scale = [1, 1, 1]) { this.at = at; this.turn = turn; this.scale = scale; }
}
/** Smoke and fire: how thick and how hot each cell is. Cells run x first, then y, then z. */
export class Volume {
  constructor(size, low, cell, density, heat) { this.size = size; this.low = low; this.cell = cell; this.density = density; this.heat = heat; }
}

/** Something that moves by itself. Worked out in fixed steps from the start and kept, so any time can be asked for in any order. */
export class Simulation {
  /** Bodies with a place of their own, in the order the script gave them. */
  poses(_t) { return []; }
  /** Loose points: x, y, z and size. */
  points(_t) { return new Float32Array(0); }
  mesh(_t) { return null; }
  volume(_t) { return null; }
  /** A flat simulation, as a picture that fills `size`. */
  picture(_t, _size) { return null; }
  /** Moments something hit something: { t, force (0 to 1), body }. */
  get hits() { return []; }
}

/** Thrown when an answer is not there yet. */
export class Wanted extends Error {
  constructor(key, what, args) { super(`waiting for ${what}`); this.name = 'Wanted'; this.key = key; this.what = what; this.args = args; }
}
/** First thing in any catch that would hide an error: catch (e) { rethrow(e); ... } */
export const rethrow = (e) => { if (e instanceof Wanted) throw e; };

const ENGINES = { solid: () => import('./solid.js'), sims: () => import('./sims.js'), trace: () => import('./trace.js'), synth: () => import('./synth.js') };

/** Everything a script made while it was read. */
export class Things {
  /**
   * `names` are the short names a script knows its files by: { m1: { file: 'clip.mp4', stamp } }; where they lie stays outside.
   * `ask(what, args)` gives a promise of what lies outside; `had` keeps the answers, and may be shared by several films.
   */
  constructor(names = {}, ask = null, had = new Map()) {
    this.names = names; this.meshes = []; this.sims = []; this.folder = null;
    this.outside = ask; this.had = had; this.wants = new Map();
  }
  /** The file's entry, or the same words as on the Mac when there is none. */
  known(name) {
    if (name && Object.hasOwn(this.names, name)) return this.names[name];
    const all = Object.keys(this.names).sort();
    throw new EditError(`there is no file called ${String(name).slice(0, 80)}${all.length ? `; there are ${all.slice(0, 20).join(', ')}` : ''}`);
  }
  /** What a file holds: { name, file: 'clip.obj', ext: 'obj', data: Uint8Array }. */
  file(name) {
    const at = this.known(name);
    return { name, file: at.file, ext: (/\.([^./\\]+)$/.exec(at.file)?.[1] ?? '').toLowerCase(), data: this.ask('bytes', { name, stamp: at.stamp }) };
  }
  /** A file that lies beside one of the script's own, as a glTF names its parts; empty when there is none or it lies elsewhere. */
  near(name, relative) { const at = this.known(name); return this.ask('near', { name, relative, stamp: at.stamp }); }
  /** A sound, or the sound of a video, at 48000 a second: { left: Float32Array, right: Float32Array }. Throws when it has none. */
  sound(name) { const at = this.known(name); return this.ask('sound', { name, stamp: at.stamp }); }
  /** Spoken words: { samples: Float32Array at 48000 a second, words: [{ w, at, end }] }. o: { text, voice, speed, pitch }. */
  speech(o) { return this.ask('speech', { text: o.text, voice: o.voice, speed: o.speed, pitch: o.pitch }); }

  /** One of the engine's own large parts, read the first time a film needs it: solid, sims, trace or synth. */
  engine(name) { return this.ask('engine', { name }); }

  ask(what, args) {
    const key = `${what}|${JSON.stringify(args)}`, got = this.had.get(key);
    if (got) { if (got.error) throw new EditError(got.error); return got.value; }
    const w = new Wanted(key, what, args);
    this.wants.set(key, w);
    throw w;
  }
  /** Fetches all that was wanted. False when nothing was. */
  async fetch() {
    const all = [...this.wants.values()];
    this.wants.clear();
    if (!all.length) return false;
    await Promise.all(all.map(async (w) => {
      try {
        if (w.what === 'engine') { this.had.set(w.key, { value: await ENGINES[w.args.name]() }); return; }
        if (!this.outside) throw new EditError('there are no files here');
        this.had.set(w.key, { value: await this.outside(w.what, w.args) });
      } catch (e) { this.had.set(w.key, { error: e?.message ?? String(e) }); }
    }));
    return true;
  }
  /** Does something that may want things from outside, and does it again once they are there. */
  async settled(work) {
    for (let i = 0; ; i++) {
      try {
        const r = await work();
        if (!this.wants.size) return r;
      } catch (e) { if (!this.wants.size) throw e; }
      if (i > 500) throw new EditError('the script asks for ever more files');
      await this.fetch();
    }
  }
}

/** One thing that was drawn, for the checks: what it is and where it stands, in pixels from the top left. */
export class Mark {
  constructor({ kind, text = '', box, opacity = 1, size = 0, loose = false }) {
    this.kind = kind; this.text = text; this.box = box; this.opacity = opacity; this.size = size;
    /** True while it is on its way in or out, or marked `loose` by the script, so it may leave the picture or cross others. */
    this.loose = loose;
  }
}

// Reading values a script gave, with what to use when they are missing or make no sense. The Swift j.number("x", 1, 0...2) is
// number(j, 'x', 1, 0, 2) here.
const real = (v) => typeof v === 'number' && Number.isFinite(v);
export const number = (j, k, d = 0, low = -1e9, high = 1e9) => { const v = j?.[k]; return real(v) ? Math.min(high, Math.max(low, v)) : d; };
export const words = (j, k, d = '') => { const v = j?.[k]; return typeof v === 'string' ? v : d; };
export const flag = (j, k, d = false) => { const v = j?.[k]; return typeof v === 'boolean' ? v : d; };
export const vector = (j, k, d) => {
  const v = j?.[k];
  if (real(v)) return [v, v, v];
  if (!Array.isArray(v) || v.length < 3) return d;
  const out = [0, 1, 2].map((i) => typeof v[i] === 'number' ? v[i] : 0);
  return out.every(Number.isFinite) ? out : d;
};
export const numbers = (j, k) => (Array.isArray(j?.[k]) ? j[k] : []).map((v) => real(v) ? v : 0);
