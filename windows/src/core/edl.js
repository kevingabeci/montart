// The edit list: a port of Sources/MontartCore/EDL.swift, rule for rule and message for message.
// Pure: never changes its input. All times are whole frames. `at`, `from`, `to` are frames of the edited
// film; clip `inF`/`out` are frames of a saved version.
//
// What Swift names twice has two names here: `points` and `pointsOf(layer)`, `clip.zoom` and `clip.zoomAt(t)`.
// What is optional in Swift is `null` here when it is not there.
// An Edit loses its methods on its way through the bridge: send `edit.json`, and `new Edit(json)` on the other side.
import { get, isObject, plain, put, string, array, bool } from "./json.js";
import { capital, prefix, trimAll } from "./text.js";
import * as W from "./words.js";

export const LAYERS = ["voice", "music", "beds", "fx"];
export const TEXT_STYLES = ["title", "label", "plain"];
export const CAPTION_STYLES = ["word", "phrase", "plain", "pop", "karaoke", "glow"];

/** `message` is as the rules word it; `errorDescription` is what a person sees, with a capital letter. */
export class EditError extends Error {
  constructor(m) { super(m); this.name = "EditError"; }
  get errorDescription() { return capital(this.message); }
}

/** Halves go up. */
export function jsRound(x) { const f = Math.floor(x); return (x - f >= 0.5 ? f + 1 : f) + 0; }

export const LOOK_KEYS = ["brightness", "contrast", "saturation", "warmth", "vignette", "glow", "grain", "blur"];
export const LOOK_RANGES = {
  brightness: { lo: -0.5, hi: 0.5, rest: 0 }, contrast: { lo: 0.5, hi: 1.6, rest: 1 },
  saturation: { lo: 0, hi: 2, rest: 1 }, warmth: { lo: -1, hi: 1, rest: 0 },
  vignette: { lo: 0, hi: 1, rest: 0 }, glow: { lo: 0, hi: 1, rest: 0 },
  grain: { lo: 0, hi: 1, rest: 0 }, blur: { lo: 0, hi: 1, rest: 0 },
};
export const LOOK_NAMES = ["cinema", "vivid", "warm", "cool", "film", "dream", "mono", "night"];
export const LOOK_PRESETS = {
  cinema: { contrast: 1.12, saturation: 0.9, warmth: 0.12, vignette: 0.4 },
  vivid: { contrast: 1.1, saturation: 1.4 },
  warm: { warmth: 0.45, saturation: 1.08 },
  cool: { warmth: -0.45, contrast: 1.05 },
  film: { contrast: 0.92, saturation: 0.82, warmth: 0.2, grain: 0.45, vignette: 0.3, brightness: 0.03 },
  dream: { glow: 0.6, saturation: 1.1, contrast: 0.94, brightness: 0.04 },
  mono: { saturation: 0, contrast: 1.15 },
  night: { brightness: -0.12, warmth: -0.6, saturation: 0.75, vignette: 0.55 },
};
export const TRANSITIONS = ["black", "white", "blur", "zoom", "left", "right", "glitch"];
/** Both pictures are seen at once: the clip before plays on under the first frames of this one. Only for `enter`. */
export const JOINS = ["dissolve", "push", "slide", "wipe", "iris", "swipe", "ripple", "flash"];
export const TEXT_MOVES = ["fade", "pop", "rise", "type"];

/** How a clip looks: a named preset, and single values that go over it. */
export class Look {
  constructor(preset = null, values = {}) { this.preset = preset; this.values = values; }
  /** What to draw: the preset with the single values over it. */
  get all() { return { ...(this.preset ? get(LOOK_PRESETS, this.preset) : {}), ...this.values }; }
  value(k) { return get(this.values, k) ?? get(get(LOOK_PRESETS, this.preset ?? ""), k) ?? get(LOOK_RANGES, k)?.rest ?? 0; }
}

export class Clip {
  constructor(id, src, inF, out) {
    this.id = id; this.src = src; this.inF = inF; this.out = out;
    this.speed = null;
    this.zoom = null;       // { scale, x, y }
    this.gain = null;       // { voice: dB, ... }
    /** The zoom at the end of the clip; the picture moves there from `zoom` slowly. */
    this.zoomTo = null;
    this.look = null;       // Look
    this.enter = null;      // { type, dur }
    this.leave = null;
    /** Holds the picture still for this many frames, without sound. */
    this.hold = null;
    /** Left and right changed over, and quarter turns to the right. */
    this.flip = false;
    this.turn = 0;
    /** How soft everything behind the person is, 0 to 1. */
    this.backdrop = null;
  }
  copy() { return Object.assign(new Clip(), this); }
  get hasEffects() { return this.zoomTo !== null || this.look !== null || this.enter !== null || this.leave !== null || this.flip || this.turn !== 0 || this.backdrop !== null; }
  /** The zoom at a point of the clip, 0 to 1. */
  zoomAt(t) {
    const b = this.zoomTo;
    if (!b) return this.zoom;
    const a = this.zoom ?? { scale: 1, x: b.x, y: b.y }, k = Math.min(1, Math.max(0, t)), e = k * k * (3 - 2 * k);
    return { scale: a.scale + (b.scale - a.scale) * e, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
  }
  get rate() { return this.hold !== null ? (this.out - this.inF) / Math.max(1, this.hold) : this.speed ?? 1; }
  get length() { return this.hold ?? Math.max(1, jsRound((this.out - this.inF) / this.rate)); }
}

export const OVERLAY_KINDS = ["media", "blur", "pixel", "spot", "box", "ring", "arrow"];
export const OVERLAY_MOVES = ["fade", "pop", "rise", "left", "right"];
export const BLENDS = ["screen", "multiply", "overlay", "soft", "add"];

/** A video, picture or shape laid over the film. It starts at a frame of a clip and moves with it, like a text. */
export class FilmOverlay {
  constructor(id, kind, clip = "", f = 0, dur = 90) {
    this.id = id; this.kind = kind;
    this.src = null;        // media only: m1, or a version
    this.inF = 0;           // first frame of it that shows, counted at the film's frame rate
    this.clip = clip; this.f = f; this.dur = dur;
    this.x = 0.5;           // the centre, 0 to 1, from the top
    this.y = 0.5;
    this.w = 1;             // share of the picture's width
    this.h = null;          // share of its height; left out, media keeps its own shape
    this.to = null;         // { x, y, w }: where it ends up, moving slowly over its whole time
    this.round = 0; this.opacity = 1; this.angle = 0;
    this.flip = false; this.shadow = false;
    this.person = false;    // only the person in it, cut out
    this.db = null;         // its own sound; without a number it is silent
    this.key = null;        // { color, range }: one colour made see-through, such as a green screen
    this.blend = null; this.move = null; this.color = null;
    this.amount = null;     // how strong a blur, spotlight or line is, 0 to 1
  }
  copy() { return Object.assign(new FilmOverlay(), this); }
  /** Only what differs from a plain one is written. */
  get json() {
    const o = { id: this.id, kind: this.kind, clip: this.clip, f: this.f, dur: this.dur, x: this.x, y: this.y, w: this.w };
    if (this.src !== null) { o.src = this.src; o.in = this.inF; }
    if (this.h !== null) o.h = this.h;
    if (this.to) o.to = { x: this.to.x, y: this.to.y, w: this.to.w };
    if (this.round !== 0) o.round = this.round;
    if (this.opacity !== 1) o.opacity = this.opacity;
    if (this.angle !== 0) o.angle = this.angle;
    for (const k of ["flip", "shadow", "person"]) if (this[k]) o[k] = true;
    if (this.db !== null) o.db = this.db;
    if (this.key) o.key = { color: this.key.color, range: this.key.range };
    for (const k of ["blend", "move", "color", "amount"]) if (this[k] !== null) o[k] = this[k];
    return o;
  }
}

/** Media added to a project is named m1, m2; the versions of the film itself v1, v2. */
export const isMedia = (id) => id.startsWith("m");
export const SOUND_KINDS = ["music", "fx", "voice"];
/** Only names Montart itself gives; never a path. */
export const soundFile = (s) => /^[a-f0-9]{24}\.(mp3|m4a|wav|aif|aiff)$/.test(s);

/** The longest film an edit list may describe: more than ninety hours at 30 frames a second. */
export const MAX_FRAMES = 10_000_000;

/** The time of a frame in seconds. Always a real number, whatever a file held. */
export function frameTime(f, fps) {
  const rate = Number.isFinite(fps) ? Math.min(240, Math.max(1, fps)) : 30;
  return Math.min(Math.max(Number.isNaN(f) ? 0 : f, -MAX_FRAMES * 4), MAX_FRAMES * 4) * 1000 / Math.round(rate * 1000);
}

const RAW = Symbol("raw");
const KNOWN = new Set(["split", "remove", "trim", "roll", "slip", "move", "clip", "replace", "layer", "point", "duck", "musicRuns", "text", "captions",
  "sound", "insert", "freeze", "overlay", "clean", "lock", "propose", "answer", "many"]);
const HUNG = ["texts", "points", "sounds", "overlays"];
const opName = (o) => { const n = get(o, "op"); return typeof n === "string" && KNOWN.has(n) ? n : null; };

export class Edit {
  // The places of the clips, kept only for an edit that is finished and so no longer changes.
  #done = false;
  #places = null;

  /** Reads an edit list written by anyone. `Edit.fresh` starts a new one. */
  constructor(json) { if (json !== RAW) { read(this, json); this.#done = true; } }
  static fromJSON(json) { return new Edit(json); }

  static fresh(base, fps, frames) {
    ver(base); real(fps, "fps", 1, 240); int(frames, "frames", 1, MAX_FRAMES);
    const e = new Edit(RAW);
    e.rev = 0; e.base = base; e.fps = fps; e.next = 2;
    e.clips = [new Clip("k1", base, 0, frames)];
    e.layers = Object.fromEntries(LAYERS.map((l) => [l, { db: 0, mute: false }]));
    e.points = [];          // { id, layer, clip, f, db }
    e.duck = null;          // { db, fade }
    e.musicRuns = false;
    e.texts = [];           // { id, dur, x, y, style, clip, f, text, move, color, size, behind }
    e.captions = { on: false, style: "phrase", fixes: {}, color: null, size: null, y: null, caps: null };
    e.sounds = [];          // { id, kind, file, name, clip, f, dur, db, fadeIn, fadeOut }
    e.overlays = [];
    e.clean = null;         // how much of the noise is taken off the voice, 0 to 1
    e.locks = [];           // { id, group, src, inF, out }
    e.proposals = [];       // { id, note, text, ops }
    e.#done = true;
    return e;
  }
  /** A copy that may be changed, as assigning to a `var` in Swift. */
  copy() {
    const e = new Edit(RAW);
    Object.assign(e, this);
    e.clips = this.clips.map((c) => c.copy());
    e.layers = Object.fromEntries(LAYERS.map((l) => [l, { ...this.layers[l] }]));
    for (const k of ["points", "texts", "sounds", "locks"]) e[k] = this[k].map((x) => ({ ...x }));
    e.overlays = this.overlays.map((x) => x.copy());
    e.captions = { ...this.captions, fixes: { ...this.captions.fixes } };
    e.proposals = [...this.proposals];
    return e;
  }

  get total() { return this.#done ? this.placed.at(-1)?.end ?? 0 : this.clips.reduce((n, c) => n + c.length, 0); }
  /** [{ clip, index, at, end }] */
  get placed() {
    if (this.#places?.of === this.clips && this.#places.list.length === this.clips.length) return this.#places.list;
    let at = 0;
    const list = this.clips.map((clip, index) => { const p = { clip, index, at, end: at + clip.length }; at = p.end; return p; });
    if (this.#done) this.#places = { of: this.clips, list };
    return list;
  }
  clipAt(f) {
    const p = this.placed;
    return p.find((c) => f >= c.at && f < c.end) ?? (f >= (p.at(-1)?.end ?? 0) ? p.at(-1) : p[0]) ?? null;
  }
  /** Edited frame to source frame, as { clip: placed clip, src, f }. `f` may be a fraction while playing. */
  toSource(f) {
    const c = this.clipAt(f);
    return c && { clip: c, src: c.clip.src, f: Math.min(c.clip.out - 1, c.clip.inF + Math.max(0, f - c.at) * c.clip.rate) };
  }
  /** Source frame to every edited frame that shows it. */
  toEdited(src, f) {
    return this.placed.filter((p) => p.clip.src === src && f >= p.clip.inF && f < p.clip.out)
      .map((p) => Math.min(p.end - 1, p.at + jsRound((f - p.clip.inF) / p.clip.rate)));
  }
  /** Anything anchored to a clip (text, volume point): its edited frame, or null when that part was cut away. */
  anchorAt(clip, f) {
    const c = this.placed.find((p) => p.clip.id === clip);
    if (!c || f < c.clip.inF || f >= c.clip.out) return null;
    return c.at + jsRound((f - c.clip.inF) / c.clip.rate);
  }
  get isEdited() {
    return this.clips.length !== 1 || this.points.length > 0 || this.texts.length > 0 || this.sounds.length > 0 || this.overlays.length > 0
      || this.captions.on || this.duck !== null || this.musicRuns || this.clean !== null
      || this.clips.some((c) => c.src !== this.base || c.inF !== 0 || c.speed !== null || c.zoom !== null || c.gain !== null || c.hold !== null || c.hasEffects)
      || LAYERS.some((l) => this.layers[l].db !== 0 || this.layers[l].mute);
  }
  /** The volume points of a layer in the order of the film: [{ at, db }]. */
  pointsOf(layer) {
    return this.points.filter((p) => p.layer === layer).map((p) => ({ at: this.anchorAt(p.clip, p.f), db: p.db }))
      .filter((p) => p.at !== null).sort((a, b) => a.at - b.at);
  }
  /** Volume of a layer at an edited frame in dB, without ducking. Points are joined by straight lines. */
  gain(layer, f, points = null) {
    const l = this.layers[layer];
    if (l.mute) return -Infinity;
    let db = l.db + (this.clipAt(f)?.clip.gain?.[layer] ?? 0);
    const pts = points ?? this.pointsOf(layer);
    if (pts.length) {
      const i = pts.findIndex((p) => p.at > f);
      if (i === 0) db += pts[0].db;
      else if (i > 0) {
        const a = pts[i - 1], b = pts[i];
        db += a.db + ((b.db - a.db) * (f - a.at)) / Math.max(1, b.at - a.at);
      } else db += pts.at(-1).db;
    }
    return db;
  }
  /** The words of the edited film; `words` are in source seconds, by version. See words.js. */
  words(words) { return W.wordsOf(this, words); }
  exactWords(words) { return W.exactWords(this, words); }
  captionCues(words) { return W.captionCues(this, words); }

  /** Makes one edit. Throws a plain sentence when it is not possible. */
  apply(op, by = "person") {
    const e = this.copy(), label = e.#run(op, by);
    for (const [name, limit] of [["clips", 2000], ["texts", 500], ["sounds", 200], ["overlays", 300], ["points", 4000], ["locks", 200], ["proposals", 200]]) {
      if (e[name].length > limit) throw new EditError(`too many ${name}`);
    }
    if (!e.clips.length) throw new EditError("that would remove the whole film");
    if (e.total > MAX_FRAMES) throw new EditError("that makes the film too long");
    if (by === "agent" && this.#lockGroups().some((g) => this.#view(g) !== e.#view(g))) throw new EditError("that changes a locked stretch");
    e.rev = this.rev + 1;
    e.#done = true;
    return { edit: e, label };
  }

  // The rules

  #splitAt(at) {
    if (at <= 0) return 0;
    const p = this.placed.find((x) => at < x.end), clips = this.clips;
    if (!p) return clips.length;
    if (at === p.at) return p.index;
    const c = p.clip.copy(), a = clips[p.index];
    if (c.hold !== null) {
      // Both halves hold the same picture.
      const b = c.copy();
      b.id = `k${this.next++}`;
      b.hold = c.hold - (at - p.at); b.enter = null;
      a.hold = at - p.at; a.leave = null;
      clips.splice(p.index + 1, 0, b);
      return p.index + 1;
    }
    if (c.out - c.inF < 2) return at - p.at < p.end - at ? p.index : p.index + 1; // one frame cannot be cut
    const cut = Math.min(c.out - 1, Math.max(c.inF + 1, c.inF + jsRound((at - p.at) * c.rate)));
    const b = c.copy();
    b.id = `k${this.next++}`;
    b.inF = cut;
    a.out = cut;
    // The start stays with the first part and the end with the second, and a slow zoom goes on where it was.
    a.leave = null;
    b.enter = null;
    if (c.zoomTo) a.zoomTo = b.zoom = c.zoomAt((cut - c.inF) / (c.out - c.inF));
    clips.splice(p.index + 1, 0, b);
    for (const k of HUNG) for (const x of this[k]) if (x.clip === a.id && x.f >= cut) x.clip = b.id;
    return p.index + 1;
  }
  #tidy() {
    const ids = new Set(this.clips.map((c) => c.id));
    for (const k of HUNG) this[k] = this[k].filter((x) => ids.has(x.clip));
  }
  /** Where each piece of music starts now. Music belongs to the film's time, other sounds to their picture. */
  #musicStarts(move = (t) => t) {
    const out = new Map();
    for (const s of this.sounds) {
      if (s.kind !== "music" || out.has(s.id)) continue;
      const t = this.anchorAt(s.clip, s.f);
      if (t !== null) out.set(s.id, move(t));
    }
    return out;
  }
  #keepMusic(at, lostOnly = false) {
    for (const x of this.sounds) {
      const t = at.get(x.id);
      if (t === undefined || (lostOnly && this.anchorAt(x.clip, x.f) !== null)) continue;
      const s = this.toSource(Math.max(0, Math.min(this.total - 1, t)));
      if (s) { x.clip = s.clip.clip.id; x.f = Math.floor(s.f); }
    }
  }
  #clip(id) {
    const c = typeof id === "string" && this.clips.find((x) => x.id === id);
    if (!c) throw new EditError("no such clip");
    return c;
  }
  #anchor(at) { const s = this.toSource(int(at, "at")); return { clip: s.clip.clip.id, f: Math.floor(s.f) }; }

  #run(o, by) {
    const name = opName(o), v = (k) => get(o, k);
    if (!name) throw new EditError(`unknown edit ${prefix(string(get(o, "op")) ?? "", 40)}`.trimEnd());
    if (by === "agent" && (name === "lock" || name === "answer")) throw new EditError("only the person can do that");
    switch (name) {
      case "split": {
        const at = int(v("at"), "at", 1, this.total - 1), n = this.clips.length;
        this.#splitAt(at);
        if (this.clips.length === n) throw new EditError("there is already a cut here");
        return "Cut";
      }
      case "remove": {
        const T = this.total, from = int(v("from"), "from", 0, T - 1), to = int(v("to"), "to", from + 1, T);
        if (from === 0 && to === T) throw new EditError("that would remove the whole film");
        const music = this.#musicStarts((t) => (t < from ? t : Math.max(from, t - (to - from))));
        const a = this.#splitAt(from), b = this.#splitAt(to);
        if (b <= a) throw new EditError("that is less than one frame of film");
        this.clips.splice(a, b - a);
        this.#keepMusic(music);
        this.#tidy();
        return `Removed ${toFixed1((to - from) / this.fps)}s`;
      }
      case "trim": {
        const c = this.#clip(v("clip")), to = int(v("to"), "to"), music = this.#musicStarts();
        if (c.hold !== null) throw new EditError("this is a held picture; change how long it holds");
        if (oneOf(v("edge"), ["in", "out"], "edge") === "in") c.inF = Math.min(to, c.out - 1);
        else c.out = Math.max(to, c.inF + 1);
        this.#keepMusic(music, true);
        return "Trimmed";
      }
      case "roll": {
        const i = this.clips.findIndex((c) => c.id === v("clip"));
        if (i < 0 || i + 1 >= this.clips.length) throw new EditError("no cut after this clip");
        const a = this.clips[i], b = this.clips[i + 1];
        if (a.hold !== null || b.hold !== null) throw new EditError("a held picture has no more film; change how long it holds");
        if (a.speed !== null || b.speed !== null) throw new EditError("set the speed back to 1x first");
        const n = int(v("by"), "by", -1_000_000, 1_000_000);
        if (a.out + n <= a.inF || b.inF + n >= b.out || b.inF + n < 0) throw new EditError("not enough film to move this cut");
        const music = this.#musicStarts();
        a.out += n; b.inF += n;
        this.#keepMusic(music, true);
        return "Moved the cut";
      }
      case "slip": {
        const c = this.#clip(v("clip")), n = int(v("by"), "by", -1_000_000, 1_000_000);
        if (c.hold !== null) throw new EditError("a held picture cannot slip");
        if (c.inF + n < 0) throw new EditError("not enough film before this clip");
        const music = this.#musicStarts();
        c.inF += n; c.out += n;
        this.#keepMusic(music, true);
        return "Slipped";
      }
      case "move": {
        const music = this.#musicStarts(), c = this.#clip(v("clip"));
        this.clips.splice(this.clips.indexOf(c), 1);
        this.clips.splice(int(v("index"), "index", 0, this.clips.length), 0, c);
        this.#keepMusic(music);
        return "Moved";
      }
      case "clip": return this.#dressClip(this.#clip(v("clip")), v);
      case "replace": {
        const T = this.total, from = int(v("from"), "from", 0, T - 1), to = int(v("to"), "to", from + 1, T);
        const start = int(v("in"), "in"), a = this.#splitAt(from), b = this.#splitAt(to);
        if (b <= a) throw new EditError("that is less than one frame of film");
        const old = new Set(this.clips.slice(a, b).map((c) => c.id)), id = `k${this.next++}`;
        const kept = HUNG.flatMap((k) => this[k]).filter((x) => old.has(x.clip)).map((x) => [x, this.anchorAt(x.clip, x.f)]);
        const src = ver(v("src"));
        this.clips.splice(a, b - a, new Clip(id, src, start, start + to - from));
        for (const [x, at] of kept) if (at !== null) { x.clip = id; x.f = start + at - from; }
        this.#tidy();
        return `Swapped in ${src}`;
      }
      case "insert": {
        const at = int(v("at"), "at", 0, this.total), start = int(or(v("in"), 0), "in"), end = int(v("out"), "out", start + 1), src = ver(v("src"));
        const music = this.#musicStarts((t) => (t < at || at === 0 ? t : t + end - start));
        const i = this.#splitAt(at), id = `k${this.next++}`;
        this.clips.splice(i, 0, new Clip(id, src, start, end));
        this.#keepMusic(music);
        return "Added a clip";
      }
      case "freeze": {
        const at = int(v("at"), "at", 0, this.total - 1), dur = int(v("dur"), "dur", 1, 100_000), s = this.toSource(at);
        if (!s) throw new EditError("there is no picture there");
        const f = Math.floor(s.f), music = this.#musicStarts((t) => (t <= at ? t : t + dur)), held = s.clip.clip.copy();
        const zoom = held.zoomAt((at - s.clip.at) / Math.max(1, s.clip.end - s.clip.at - 1)), i = this.#splitAt(at);
        held.id = `k${this.next++}`;
        held.inF = f; held.out = f + 1; held.hold = dur;
        held.speed = null; held.gain = null; held.enter = null; held.leave = null;
        held.zoom = zoom; held.zoomTo = null;
        this.clips.splice(i, 0, held);
        this.#keepMusic(music);
        return "Held the picture";
      }
      case "overlay": return this.#overlay(o);
      case "clean": {
        const a = v("amount");
        if (a === undefined || a === null || a === 0) { this.clean = null; return "Voice as recorded"; }
        this.clean = real(a, "amount", 0, 1);
        return "Cleaned the voice";
      }
      case "layer": {
        const l = oneOf(v("layer"), LAYERS, "layer");
        if (v("db") !== undefined) this.layers[l].db = real(v("db"), "volume", -60, 12);
        if (v("mute") !== undefined) this.layers[l].mute = !!v("mute");
        return `${capital(l)} volume`;
      }
      case "point": {
        if (v("id")) {
          const i = this.points.findIndex((p) => p.id === v("id")), p = this.points[i];
          if (!p) throw new EditError("no such volume point");
          if (v("remove")) { this.points.splice(i, 1); return "Removed a volume point"; }
          if (v("db") !== undefined) p.db = real(v("db"), "volume", -60, 12);
          if (v("at") !== undefined) Object.assign(p, this.#anchor(v("at")));
          return "Volume point";
        }
        const id = `g${this.next++}`, layer = oneOf(v("layer"), LAYERS, "layer"), a = this.#anchor(v("at"));
        this.points.push({ id, layer, clip: a.clip, f: a.f, db: real(v("db"), "volume", -60, 12) });
        return "Volume point";
      }
      case "duck":
        this.duck = v("on") ? { db: real(v("db") ?? -8, "amount", -40, 0), fade: int(v("fade") ?? 9, "fade", 1, 120) } : null;
        return "Music under voice";
      case "musicRuns":
        this.musicRuns = !!v("on");
        return "Music keeps going";
      case "text": {
        const hasId = !!v("id"), i = hasId ? this.texts.findIndex((t) => t.id === v("id")) : -1;
        if (hasId && v("remove")) {
          // As on the Mac, the id is only looked for when there is some text.
          if (!this.texts.length) return "Removed text";
          if (i < 0) throw new EditError("no such text");
          this.texts.splice(i, 1);
          return "Removed text";
        }
        if (hasId && i < 0) throw new EditError("no such text");
        const t = hasId ? this.texts[i] : { id: `t${this.next++}`, dur: 90, x: 0.5, y: 0.8, style: "title", clip: "", f: 0, text: "", move: null, color: null, size: null, behind: false };
        const has = (k) => v(k) !== undefined;
        if (!hasId || has("at")) Object.assign(t, this.#anchor(v("at")));
        if (!hasId || has("text")) t.text = str(v("text"), "text", 300);
        if (has("dur")) t.dur = int(v("dur"), "dur", 1);
        if (has("x")) t.x = real(v("x"), "x", 0, 1);
        if (has("y")) t.y = real(v("y"), "y", 0, 1);
        if (has("style")) t.style = oneOf(v("style"), TEXT_STYLES, "style");
        if (has("move")) t.move = v("move") === null ? null : oneOf(v("move"), TEXT_MOVES, "move");
        if (has("color")) t.color = v("color") === null ? null : colour(v("color"));
        if (has("size")) t.size = v("size") === null ? null : real(v("size"), "size", 0.4, 4);
        if (has("behind")) t.behind = !!v("behind");
        if (!hasId) this.texts.push(t);
        return "Text";
      }
      case "sound": {
        const has = (k) => v(k) !== undefined;
        let s, old = false;
        if (v("id")) {
          const i = this.sounds.findIndex((x) => x.id === v("id"));
          if (i < 0) throw new EditError("no such sound");
          if (v("remove")) { this.sounds.splice(i, 1); return "Removed a sound"; }
          s = this.sounds[i]; old = true;
        } else {
          const file = v("file");
          if (typeof file !== "string" || !soundFile(file)) throw new EditError("that is not one of Montart's sounds");
          const kind = oneOf(v("kind"), SOUND_KINDS, "kind");
          s = { id: `a${this.next++}`, kind, file, name: "", clip: "", f: 0, dur: 1, db: 0, fadeIn: null, fadeOut: null };
        }
        if (!old || has("at")) Object.assign(s, this.#anchor(v("at")));
        if (!old || has("dur")) s.dur = int(v("dur"), "dur", 1, MAX_FRAMES);
        if (!old || has("name")) s.name = str(v("name"), "name", 200);
        if (has("db")) s.db = real(v("db"), "volume", -60, 12);
        for (const k of ["fadeIn", "fadeOut"]) if (has(k)) s[k] = v(k) === null ? null : int(v(k), k, 0, MAX_FRAMES);
        if (!old) this.sounds.push(s);
        return s.kind === "music" ? "Music" : s.kind === "fx" ? "Sound effect" : "Voice";
      }
      case "captions": {
        const c = this.captions, has = (k) => v(k) !== undefined;
        if (has("on")) c.on = !!v("on");
        if (has("style")) c.style = oneOf(v("style"), CAPTION_STYLES, "style");
        if (has("color")) c.color = v("color") === null ? null : colour(v("color"));
        if (has("size")) c.size = v("size") === null ? null : real(v("size"), "size", 0.4, 3);
        if (has("y")) c.y = v("y") === null ? null : real(v("y"), "y", 0.05, 0.97);
        if (has("caps")) c.caps = v("caps") === null ? null : !!v("caps");
        const fix = v("fix");
        if (fix) {
          const w = string(get(fix, "word")) ?? "";
          if (!/^[vm][0-9]+:[0-9]+$/.test(w)) throw new EditError("a word is named like v3:120");
          if (get(fix, "text") === null) delete c.fixes[w]; else c.fixes[w] = str(get(fix, "text"), "word", 80);
        }
        return "Captions";
      }
      case "lock": {
        if (v("id")) {
          if (!this.locks.some((l) => l.id === v("id"))) throw new EditError("no such lock");
          this.locks = this.locks.filter((l) => l.id !== v("id"));
          return "Unlocked";
        }
        const from = int(v("from"), "from"), to = int(v("to"), "to", from + 1, this.total), group = `l${this.next}`;
        for (const p of this.placed) {
          const a = Math.max(from, p.at), b = Math.min(to, p.end), c = p.clip;
          if (a < b) {
            this.locks.push({ id: `l${this.next++}`, group, src: c.src, inF: Math.floor(c.inF + (a - p.at) * c.rate),
              out: Math.min(c.out, Math.ceil(c.inF + (b - p.at) * c.rate)) });
          }
        }
        return "Locked";
      }
      case "propose": {
        const ops = array(v("ops"));
        if (!ops?.length || ops.length > 50 || ops.some((x) => !opName(x) || ["propose", "answer", "lock", "many"].includes(opName(x)))) throw new EditError("a proposal needs 1 to 50 edits");
        const id = `p${this.next++}`;
        let note = null;
        if (v("note")) {
          if (typeof v("note") !== "string" || !/^c[0-9]+$/.test(v("note"))) throw new EditError("a note is named like c5");
          note = v("note");
        }
        this.proposals.push({ id, note, text: str(v("text"), "text", 500), ops: structuredClone(ops) });
        return "Proposed";
      }
      case "answer": {
        const i = this.proposals.findIndex((p) => p.id === v("id"));
        if (i < 0) throw new EditError("no such proposal");
        const [p] = this.proposals.splice(i, 1);
        if (!v("accept")) return "Turned down";
        for (const x of p.ops) this.#run(x, null);
        return "Accepted";
      }
      default: { // many
        const ops = array(v("ops"));
        if (!ops?.length || ops.length > 2000) throw new EditError("needs a list of edits");
        for (const x of ops) this.#run(x, by);
        return typeof v("label") === "string" ? prefix(v("label"), 80) : "Changes";
      }
    }
  }

  #dressClip(c, v) {
    let did = "Changed";
    const has = (k) => v(k) !== undefined;
    if (has("hold")) {
      if (c.hold === null) throw new EditError("only a held picture has this; make one with freeze");
      c.hold = int(v("hold"), "hold", 1, 100_000); did = "Held longer or shorter";
    }
    if (has("flip")) { c.flip = !!v("flip"); did = "Flipped"; }
    if (has("turn")) {
      const t = int(v("turn") ?? 0, "turn", 0, 270);
      if (t % 90 !== 0) throw new EditError("turn must be 0, 90, 180 or 270");
      c.turn = t; did = "Turned";
    }
    if (has("backdrop")) { c.backdrop = v("backdrop") === null || v("backdrop") === 0 ? null : real(v("backdrop"), "backdrop", 0, 1); did = "Soft background"; }
    if (has("speed")) {
      if (c.hold !== null) throw new EditError("a held picture has no speed; change how long it holds");
      c.speed = v("speed") === null || v("speed") === 1 ? null : real(v("speed"), "speed", 0.25, 4);
      did = "Speed";
    }
    if (has("zoom")) {
      const z = v("zoom");
      c.zoom = z === null ? null : { scale: real(get(z, "scale"), "zoom", 1, 4), x: real(get(z, "x") ?? 0.5, "x", 0, 1), y: real(get(z, "y") ?? 0.5, "y", 0, 1) };
      did = "Zoom";
    }
    if (has("zoomTo")) {
      const z = v("zoomTo");
      c.zoomTo = z === null ? null : { scale: real(get(z, "scale"), "zoom", 1, 4), x: real(or(get(z, "x"), 0.5), "x", 0, 1), y: real(or(get(z, "y"), 0.5), "y", 0, 1) };
      did = "Slow zoom";
    }
    if (has("look")) { c.look = look(v("look")); did = "Look"; }
    if (has("enter")) { c.enter = transition(v("enter"), true); did = "Start effect"; }
    if (has("leave")) { c.leave = transition(v("leave"), false); did = "End effect"; }
    if (has("gain")) {
      const g = v("gain");
      if (g === null) c.gain = null;
      else {
        const got = {};
        for (const k of isObject(g) ? Object.keys(g).filter((k) => g[k] !== undefined) : []) got[oneOf(k, LAYERS, "layer")] = real(g[k], "gain", -60, 12);
        c.gain = ordered(got, LAYERS);
      }
      did = "Volume";
    }
    return did;
  }

  #overlay(o) {
    const v = (k) => get(o, k);
    let x, index = -1;
    if (v("id")) {
      index = this.overlays.findIndex((q) => q.id === v("id"));
      if (index < 0) throw new EditError("no such overlay");
      if (v("remove")) { this.overlays.splice(index, 1); return "Removed an overlay"; }
      x = this.overlays[index];
    } else {
      x = new FilmOverlay(`o${this.next}`, oneOf(or(v("kind"), "media"), OVERLAY_KINDS, "kind"));
      this.next++;
      // Shapes start small in the middle, media as large as the picture.
      if (x.kind !== "media") { x.w = 0.3; x.h = x.kind === "arrow" ? null : 0.3; x.round = x.kind === "ring" || x.kind === "spot" ? 1 : 0.1; }
    }
    if (index < 0 || v("at") !== undefined) Object.assign(x, this.#anchor(v("at")));
    if (v("src") !== undefined) x.src = ver(v("src"));
    if ((x.kind === "media") !== (x.src !== null)) throw new EditError(x.src === null ? "say which media to show, such as m1" : "only media has a source");
    if (v("in") !== undefined) x.inF = int(v("in"), "in");
    if (v("dur") !== undefined) x.dur = int(v("dur"), "dur", 1, MAX_FRAMES);
    dress(x, o);
    if (v("front") && index >= 0) { this.overlays.splice(index, 1); index = -1; }
    if (v("back") && index >= 0) { this.overlays.splice(index, 1); this.overlays.unshift(x); return "Moved an overlay to the back"; }
    if (index < 0) this.overlays.push(x);
    return x.kind === "media" ? "Overlay" : capital(x.kind);
  }

  // Locks

  #lockGroups() {
    const g = new Map();
    for (const l of this.locks) { const k = l.group ?? l.id; if (g.has(k)) g.get(k).push(l); else g.set(k, [l]); }
    return [...g.values()];
  }

  /** Everything seen and heard in what one lock covers: changed when this text changes. */
  #view(group) {
    const parts = [], T = this.total, first = this.clips[0], placed = this.placed;
    for (const p of placed) {
      const c = p.clip;
      for (const l of group) {
        if (c.src !== l.src || c.inF >= l.out || c.out <= l.inF) continue;
        const a = Math.max(c.inF, l.inF), b = Math.min(c.out, l.out), sp = c.rate;
        const from = p.at + jsRound((a - c.inF) / sp), to = p.at + jsRound((b - c.inF) / sp);
        const seen = [sp, c.zoom, c.gain ?? {}, c.hold, c.flip, c.turn, c.backdrop, c.zoomTo, c.look, c.enter, c.leave];
        if (c.zoomTo || c.enter || c.leave) seen.push(c.inF, c.out);
        // Where two clips cross, the one before is seen here too, so it counts as part of this one.
        if (c.enter && JOINS.includes(c.enter.type) && p.index > 0 && from < p.at + Math.min(c.enter.dur, Math.max(1, p.end - p.at))) {
          const q = placed[p.index - 1].clip;
          seen.push({ ...q, id: "", gain: null, enter: null, inF: q.zoomTo ? q.inF : 0 });
        }
        const look = JSON.stringify(seen), q = parts.at(-1), touches = q ? q.to === from : false;
        if (touches && q.l === l && q.b === a && q.look === look) { q.b = b; q.to = to; }
        else parts.push({ l, a, b, from, to, look, touches });
      }
    }
    const hung = (list) => list.map((x) => [x, this.anchorAt(x.clip, x.f)]).filter(([, at]) => at !== null);
    const pts = LAYERS.map((l) => [l, this.pointsOf(l)]), shown = hung(this.texts), over = hung(this.overlays), heard = hung(this.sounds);
    const volume = (p, l, q) => (this.layers[l].mute ? "off" : [this.gain(l, p.from, q).toFixed(3), this.layers[l].db,
      q.filter((x) => x.at >= p.from && x.at < p.to).map((x) => [x.at - p.from, x.db]), this.gain(l, p.to - 1, q).toFixed(3)]);
    const c = this.captions;
    const s = [this.duck, this.musicRuns, c.on, c.style, Object.keys(c.fixes).filter((k) => group.some((l) => k.startsWith(`${l.src}:`))).sort().map((k) => [k, c.fixes[k]]),
      c.color, c.size ?? 1, c.y ?? 0, c.caps, this.clean ?? 0];
    for (const p of parts) {
      // Everything about a thing but its name and which clip it hangs on.
      const inside = (list, more) => list.filter(([x, at]) => at < p.to && at + x.dur > p.from).map(([x, at]) => ({ ...x, id: "", clip: "", f: at - p.from, ...more }));
      s.push([inside(over), inside(heard, { name: "" }), inside(shown), p.l.id, p.a, p.b, p.look, p.touches,
        this.musicRuns ? [first.src, first.inF + p.from, first.rate, Math.min(T - p.to, jsRound(this.fps * 2))] : 0, pts.map(([l, q]) => volume(p, l, q))]);
    }
    return JSON.stringify(s);
  }

  /** The shape the Mac app and the web version write. */
  get json() {
    const c = this.captions;
    const all = {
      schema: 1, rev: this.rev, base: this.base, fps: this.fps, next: this.next,
      clips: this.clips.map((k) => {
        const o = { id: k.id, src: k.src, in: k.inF, out: k.out };
        if (k.speed !== null) o.speed = k.speed;
        for (const z of ["zoom", "zoomTo"]) if (k[z]) o[z] = { scale: k[z].scale, x: k[z].x, y: k[z].y };
        if (k.look) { o.look = ordered(k.look.values, LOOK_KEYS); if (k.look.preset !== null) o.look.preset = k.look.preset; }
        for (const t of ["enter", "leave"]) if (k[t]) o[t] = { type: k[t].type, dur: k[t].dur };
        if (k.hold !== null) o.hold = k.hold;
        if (k.flip) o.flip = true;
        if (k.turn !== 0) o.turn = k.turn;
        if (k.backdrop !== null) o.backdrop = k.backdrop;
        if (k.gain) o.gain = ordered(k.gain, LAYERS);
        return o;
      }),
      layers: Object.fromEntries(LAYERS.map((l) => [l, { db: this.layers[l].db, mute: this.layers[l].mute }])),
      points: this.points.map((p) => ({ id: p.id, layer: p.layer, clip: p.clip, f: p.f, db: p.db })),
      duck: this.duck && { db: this.duck.db, fade: this.duck.fade },
      musicRuns: this.musicRuns,
      texts: this.texts.map((t) => {
        const o = { id: t.id, dur: t.dur, x: t.x, y: t.y, style: t.style, clip: t.clip, f: t.f, text: t.text };
        for (const k of ["move", "color", "size"]) if (t[k] !== null) o[k] = t[k];
        if (t.behind) o.behind = true;
        return o;
      }),
      captions: { on: c.on, style: c.style, fixes: Object.keys(c.fixes).sort().reduce((o, k) => put(o, k, c.fixes[k]), {}) },
      locks: this.locks.map((l) => ({ id: l.id, ...(l.group !== null && { group: l.group }), src: l.src, in: l.inF, out: l.out })),
      proposals: this.proposals.map((p) => ({ id: p.id, note: p.note, text: p.text, ops: p.ops })),
    };
    // Written only when there is one, so a film without them keeps the shape the web version writes.
    if (this.sounds.length) {
      all.sounds = this.sounds.map((s) => {
        const o = { id: s.id, kind: s.kind, file: s.file, name: s.name, clip: s.clip, f: s.f, dur: s.dur, db: s.db };
        for (const k of ["fadeIn", "fadeOut"]) if (s[k] !== null) o[k] = s[k];
        return o;
      });
    }
    if (this.clean !== null) all.clean = this.clean;
    for (const k of ["color", "size", "y", "caps"]) if (c[k] !== null) all.captions[k] = c[k];
    if (this.overlays.length) all.overlays = this.overlays.map((v) => v.json);
    return all;
  }
  toJSON() { return this.json; }
}

// Shared by an edit and a saved file

const or = (v, d) => (v === undefined ? d : v);
const ordered = (o, keys) => { const out = {}; for (const k of keys) if (Object.hasOwn(o, k)) out[k] = o[k]; return out; };

function look(j) {
  if (j === null) return null;
  if (!isObject(j)) throw new EditError("a look needs a preset or values");
  const l = new Look(), values = {};
  for (const [k, v] of Object.entries(j)) {
    if (v === undefined) continue;
    if (k === "preset") l.preset = v === null ? null : oneOf(v, LOOK_NAMES, "preset");
    else if (Object.hasOwn(LOOK_RANGES, k)) values[k] = real(v, k, LOOK_RANGES[k].lo, LOOK_RANGES[k].hi);
    else throw new EditError(`a look has no ${prefix(k, 40)}`);
  }
  l.values = ordered(values, LOOK_KEYS);
  return l.preset === null && !Object.keys(values).length ? null : l;
}
function transition(j, joins) {
  if (j === null) return null;
  const type = get(j, "type");
  if (!joins && JOINS.includes(type)) throw new EditError(`${type} goes on the clip after the cut, as its enter`);
  return { type: oneOf(type, joins ? [...TRANSITIONS, ...JOINS] : TRANSITIONS, "type"), dur: int(or(get(j, "dur"), 10), "dur", 2, 240) };
}
/** How an overlay looks, the same for an edit and for a saved file. */
function dress(v, o) {
  const has = (k) => get(o, k) !== undefined, at = (k) => get(o, k);
  const number = (k, lo, hi) => (at(k) === undefined || at(k) === null ? null : real(at(k), k, lo, hi));
  const set = (k, lo, hi) => { const n = number(k, lo, hi); if (n !== null) v[k] = n; };
  // A little outside the picture is allowed, so that things can slide in or be half cut off.
  set("x", -1, 2); set("y", -1, 2); set("w", 0.01, 4);
  if (has("h")) v.h = number("h", 0.01, 4);
  if (has("to")) {
    const t = at("to");
    v.to = t === null ? null : { x: real(or(get(t, "x"), v.x), "x", -1, 2), y: real(or(get(t, "y"), v.y), "y", -1, 2), w: real(or(get(t, "w"), v.w), "w", 0.01, 4) };
  }
  set("round", 0, 1); set("opacity", 0, 1); set("angle", -360, 360);
  for (const k of ["flip", "shadow", "person"]) if (has(k)) v[k] = !!at(k);
  if (has("db")) v.db = number("db", -60, 12);
  if (has("amount")) v.amount = number("amount", 0, 1);
  if (has("key")) v.key = at("key") === null ? null : { color: colour(get(at("key"), "color")), range: real(or(get(at("key"), "range"), 0.35), "range", 0.02, 1) };
  if (has("blend")) v.blend = at("blend") === null ? null : oneOf(at("blend"), BLENDS, "blend");
  if (has("move")) v.move = at("move") === null ? null : oneOf(at("move"), OVERLAY_MOVES, "move");
  if (has("color")) v.color = at("color") === null ? null : colour(at("color"));
}

// Checks

function int(v, name, lo = 0, hi = 100_000_000) {
  if (Number.isInteger(v) && v >= lo && v <= hi) return v + 0;
  throw new EditError(`${name} must be a whole number from ${lo} to ${hi}`);
}
function real(v, name, lo, hi) {
  if (typeof v === "number" && v >= lo && v <= hi) return v + 0;
  throw new EditError(`${name} must be from ${plain(lo)} to ${plain(hi)}`);
}
function oneOf(v, list, name) {
  if (typeof v === "string" && list.includes(v)) return v;
  throw new EditError(`${name} must be one of ${list.join(", ")}`);
}
function str(v, name, max) {
  if (typeof v === "string" && trimAll(v) && v.length <= max) return v;
  throw new EditError(`${name} needs text of at most ${max} characters`);
}
function colour(v) {
  if (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v)) return v;
  throw new EditError("a colour is written like #ff6a5c");
}
function ver(v) {
  if (typeof v === "string" && /^[vm][0-9]+$/.test(v)) return v;
  throw new EditError("a source must be a version such as v3 or added media such as m1");
}
export const toFixed1 = (x) => x.toFixed(1);

/** Reads an edit list written by anyone: every number is held to the range the rules allow. */
function read(e, j) {
  const bad = () => new EditError("this edit list has a shape Montart does not know");
  const whole = (v, lo = 0, hi = 100_000_000) => { if (Number.isInteger(v) && v >= lo && v <= hi) return v + 0; throw bad(); };
  const ranged = (v, lo, hi, missing) => {
    if (v === undefined || v === null) return missing;
    if (typeof v === "number" && v >= lo && v <= hi) return v + 0;
    throw bad();
  };
  const list = (v, limit) => { const a = array(v) ?? []; if (a.length > limit) throw bad(); return a; };
  const text = (o, k) => { const s = get(o, k); if (typeof s !== "string") throw bad(); return s; };
  const there = (o, k) => get(o, k) !== undefined && get(o, k) !== null;
  const known = (v, all) => (typeof v === "string" && all.includes(v) ? v : null);
  const attempt = (v) => { try { return colour(v); } catch { return null; } };

  const schema = get(j, "schema"), fps = get(j, "fps");
  if (typeof schema !== "number" || Math.round(schema) !== 1 || typeof get(j, "base") !== "string" || typeof fps !== "number" || !(fps >= 1 && fps <= 240)) throw bad();
  const cs = list(j.clips, 2000);
  if (!cs.length) throw bad();
  e.rev = whole(or(get(j, "rev"), 0));
  e.base = j.base;
  e.fps = fps;
  e.next = whole(or(get(j, "next"), 2));
  let length = 0;
  e.clips = cs.map((c) => {
    const id = text(c, "id"), src = text(c, "src"), i = whole(get(c, "in")), o = whole(get(c, "out"));
    if (o <= i) throw bad();
    const k = new Clip(id, src, i, o);
    if (there(c, "speed")) k.speed = ranged(c.speed, 0.25, 4, 1);
    for (const z of ["zoom", "zoomTo"]) if (there(c, z)) k[z] = { scale: ranged(get(c[z], "scale"), 1, 4, 1), x: ranged(get(c[z], "x"), 0, 1, 0.5), y: ranged(get(c[z], "y"), 0, 1, 0.5) };
    if (get(c, "look") !== undefined) k.look = look(c.look);
    if (get(c, "enter") !== undefined) k.enter = transition(c.enter, true);
    if (get(c, "leave") !== undefined) k.leave = transition(c.leave, false);
    if (there(c, "hold")) k.hold = whole(c.hold, 1, 100_000);
    k.flip = bool(get(c, "flip")) ?? false;
    if (there(c, "turn")) { k.turn = whole(c.turn, 0, 270); if (k.turn % 90 !== 0) throw bad(); }
    if (there(c, "backdrop")) k.backdrop = ranged(c.backdrop, 0, 1, 0);
    if (isObject(get(c, "gain"))) k.gain = ordered(Object.fromEntries(Object.entries(c.gain).map(([l, v]) => [l, ranged(v, -60, 12, 0)])), LAYERS);
    length += k.length;
    if (length > MAX_FRAMES) throw new EditError("this edit list describes a film that is too long");
    return k;
  });
  e.layers = Object.fromEntries(LAYERS.map((l) => { const v = get(get(j, "layers"), l); return [l, { db: ranged(get(v, "db"), -60, 12, 0), mute: bool(get(v, "mute")) ?? false }]; }));
  e.points = list(get(j, "points"), 4000).map((p) => {
    const id = text(p, "id"), layer = known(text(p, "layer"), LAYERS), clip = text(p, "clip");
    if (!layer) throw bad();
    return { id, layer, clip, f: whole(p.f), db: ranged(p.db, -60, 12, 0) };
  });
  e.duck = there(j, "duck") ? { db: ranged(get(j.duck, "db"), -40, 0, -8), fade: whole(or(get(j.duck, "fade"), 9), 1, 120) } : null;
  e.musicRuns = bool(get(j, "musicRuns")) ?? false;
  e.texts = list(get(j, "texts"), 500).map((t) => {
    const id = text(t, "id"), clip = text(t, "clip"), words = text(t, "text");
    if (words.length > 300) throw bad();
    return { id, dur: whole(or(t.dur, 90), 1), x: ranged(t.x, 0, 1, 0.5), y: ranged(t.y, 0, 1, 0.8), style: known(t.style, TEXT_STYLES) ?? "title", clip, f: whole(t.f), text: words,
      move: known(t.move, TEXT_MOVES), color: attempt(t.color), size: ranged(t.size, 0.4, 4, null), behind: bool(t.behind) ?? false };
  });
  const C = get(j, "captions"), fixes = {};
  e.captions = {
    on: bool(get(C, "on")) ?? false, style: known(get(C, "style"), CAPTION_STYLES) ?? "phrase", fixes, color: attempt(get(C, "color")),
    size: ranged(get(C, "size"), 0.4, 3, null), y: ranged(get(C, "y"), 0.05, 0.97, null), caps: bool(get(C, "caps")) ?? null,
  };
  if (isObject(get(C, "fixes"))) for (const [k, v] of Object.entries(C.fixes)) if (typeof v === "string") put(fixes, k, v);
  e.sounds = list(get(j, "sounds"), 200).map((t) => {
    const id = text(t, "id"), clip = text(t, "clip"), file = text(t, "file"), kind = known(text(t, "kind"), SOUND_KINDS);
    if (!soundFile(file) || !kind) throw bad();
    return { id, kind, file, name: prefix(string(t.name) ?? "", 200), clip, f: whole(t.f), dur: whole(t.dur, 1), db: ranged(t.db, -60, 12, 0),
      fadeIn: there(t, "fadeIn") ? whole(t.fadeIn) : null, fadeOut: there(t, "fadeOut") ? whole(t.fadeOut) : null };
  });
  e.overlays = list(get(j, "overlays"), 300).map((t) => {
    const id = text(t, "id"), clip = text(t, "clip"), kind = known(text(t, "kind"), OVERLAY_KINDS);
    if (!kind) throw bad();
    const v = new FilmOverlay(id, kind, clip, whole(t.f), whole(t.dur, 1, MAX_FRAMES));
    v.inF = whole(or(t.in, 0));
    if (there(t, "src")) v.src = ver(t.src);
    if ((kind === "media") !== (v.src !== null)) throw bad();
    dress(v, t);
    return v;
  });
  e.clean = ranged(get(j, "clean"), 0, 1, null);
  e.locks = list(get(j, "locks"), 200).map((l) => ({ id: text(l, "id"), group: string(l.group) ?? null, src: text(l, "src"), inF: whole(l.in), out: whole(l.out) }));
  e.proposals = list(get(j, "proposals"), 200).map((p) => {
    // Only what `propose` itself would have let in.
    const ops = list(get(p, "ops"), 50), id = text(p, "id");
    if (ops.some((o) => ["propose", "answer", "lock", "many"].includes(get(o, "op")))) throw bad();
    return { id, note: string(p.note) ?? null, text: prefix(string(p.text) ?? "", 500), ops };
  });
  if (new Set(e.clips.map((c) => c.id)).size !== e.clips.length) throw new EditError("this edit list uses one clip name twice");
  // New names count up from `next`, so it must lie above every number already in use.
  const named = [e.clips, e.texts, e.points, e.locks, e.proposals, e.sounds, e.overlays].flat();
  for (const id of [...named.map((x) => x.id), ...e.locks.map((l) => l.group ?? "")]) {
    const n = Number(/[0-9]+$/.exec(id)?.[0] ?? -1);
    if (n >= e.next && n < 50_000_000) e.next = n + 1;
  }
}
