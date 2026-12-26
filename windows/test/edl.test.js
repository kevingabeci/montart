import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Clip, Edit, EditError, FilmOverlay, LAYERS, MAX_FRAMES, frameTime } from "../src/core/edl.js";
import { data, parse, plain } from "../src/core/json.js";
import { cutFor, pausesFor, slipsFor } from "../src/core/words.js";
import { EditStore } from "../src/core/notes.js";
import { mediaFacts } from "../src/core/media.js";

const film = (frames = 300) => Edit.fresh("v1", 30, frames);
const back = (e) => assert.deepEqual(new Edit(parse(data(e.json))), e);
const msg = (m) => (e) => e instanceof EditError && e.message === m;

// CoreTests: EDLTests
test("remove closes the gap and maps both ways", () => {
  const e = Edit.fresh("v3", 30, 900).apply({ op: "remove", from: 300, to: 400 }).edit;
  assert.equal(e.total, 800);
  assert.equal(e.toSource(300).f, 400);
  assert.deepEqual(e.toEdited("v3", 350), []);
  assert.deepEqual(e.toEdited("v3", 400), [300]);
});
test("impossible edits are refused in words", () => {
  const e = Edit.fresh("v3", 30, 900);
  for (const o of [{ op: "remove", from: 0, to: 900 }, { op: "split", at: 0 }, { op: "split", at: 1.5 }, { op: "nope" }, { op: ["lock"] }, { op: "clip", clip: "k1", speed: 99 }, null, "x", []]) assert.throws(() => e.apply(o), EditError);
  assert.throws(() => e.apply({ op: "lock", from: 1, to: 9 }, "agent"), msg("only the person can do that"));
  assert.throws(() => e.apply({ op: "split", at: 0 }), msg("at must be a whole number from 1 to 899"));
  assert.throws(() => e.apply({ op: "layer", layer: "voice", db: 99 }), msg("volume must be from -60 to 12"));
  assert.equal(new EditError("no such clip").errorDescription, "No such clip");
});
test("an agent cannot change a locked stretch", () => {
  const e = Edit.fresh("v3", 30, 900).apply({ op: "lock", from: 100, to: 200 }).edit;
  assert.throws(() => e.apply({ op: "remove", from: 150, to: 160 }, "agent"));
  e.apply({ op: "remove", from: 300, to: 330 }, "agent");
  e.apply({ op: "split", at: 150 }, "agent");
});
test("an edit is never changed in place", () => {
  let e = film().apply({ op: "text", at: 10, text: "Hi" }).edit;
  e = e.apply({ op: "sound", kind: "music", file: "a".repeat(24) + ".mp3", name: "x", at: 0, dur: 60 }).edit.apply({ op: "overlay", src: "m1", at: 5 }).edit;
  const before = plain(e.json);
  for (const o of [{ op: "split", at: 5 }, { op: "text", id: e.texts[0].id, x: 0 }, { op: "overlay", id: e.overlays[0].id, x: 0 }, { op: "layer", layer: "fx", db: -3 }, { op: "captions", fix: { word: "v1:1", text: "a" } }, { op: "remove", from: 0, to: 20 }]) e.apply(o);
  assert.equal(plain(e.json), before);
});

class Rand {
  constructor(s) { this.s = BigInt(s); }
  next(n) { this.s = (this.s * 48271n) % 2147483647n; return n > 0 ? Number(this.s % BigInt(n)) : 0; }
  pick(a) { return a[this.next(a.length)]; }
}
function randomOp(e, r) {
  const T = e.total, clip = r.pick(e.clips).id, a = r.next(T), b = a + 1 + r.next(Math.max(1, T - a)), layer = r.pick(LAYERS), text = e.texts.length ? r.pick(e.texts).id : "t1";
  switch (r.next(20)) {
    case 0: return { op: "split", at: r.next(T + 2) };
    case 1: return { op: "remove", from: a, to: Math.min(b, a + 90) };
    case 2: return { op: "trim", clip, edge: r.pick(["in", "out", "up"]), to: r.next(900) };
    case 3: return { op: "roll", clip, by: r.next(60) - 30 };
    case 4: return { op: "slip", clip, by: r.next(40) - 20 };
    case 5: return { op: "move", clip, index: r.next(e.clips.length + 1) };
    case 6: return { op: "clip", clip, speed: r.pick([1, 2, 0.5, 1.5, 9, null]) };
    case 7: return { op: "clip", clip, zoom: r.pick([null, { scale: 1.5 }, { scale: 2, x: 0.2, y: 0.9 }]) };
    case 8: return { op: "clip", clip, gain: { [layer]: r.next(30) - 20 } };
    case 9: return { op: "replace", from: a, to: Math.min(b, a + 60), src: "v2", in: r.next(800) };
    case 10: return { op: "layer", layer, db: r.next(20) - 14, mute: r.pick([true, false]) };
    case 11: return { op: "point", layer, at: a, db: r.next(24) - 18 };
    case 12: return { op: "duck", on: r.pick([true, false]) };
    case 13: return { op: "text", at: a, text: "Hello", dur: 1 + r.next(90) };
    case 14: return { op: "text", id: text, ...r.pick([{ remove: true }, { x: 0.25 }, { style: "label" }]) };
    case 15: return { op: "captions", on: r.pick([true, false]), style: r.pick(["word", "phrase", "plain"]), fix: { word: `v1:${r.next(40)}`, text: r.pick(["Fixed.", null]) } };
    case 16: return { op: "lock", from: a, to: b };
    case 17: return { op: "propose", text: "Tighter", note: "c5", ops: [{ op: "remove", from: 0, to: 10 }] };
    case 18: return { op: "answer", id: e.proposals[0]?.id ?? "p1", accept: r.pick([true, false]) };
    default: return { op: "many", label: "Two", ops: [{ op: "musicRuns", on: r.pick([true, false]) }, { op: "remove", from: a, to: Math.min(b, a + 9) }] };
  }
}
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../kg-review/public");

test("the web version and this one agree on thousands of random edits", { skip: !fs.existsSync(path.join(web, "edl.js")) && "web version not here" }, async () => {
  const load = (f) => import(pathToFileURL(path.join(web, f)));
  const W = await load("edl.js"), { captionCues } = await load("textstyle.js"), src = fs.readFileSync(path.join(web, "words.js"), "utf8");
  // words.js imports page helpers, so only its pure functions are lifted out of it, as tools/edl-oracle.mjs does.
  const pure = src.slice(src.indexOf("export function exactWords"), src.indexOf("export class Words")).replaceAll("export function", "function");
  const their = new Function("placed", "wordsOf", "clamp", "PAD", `${pure}; return { exactWords, cutFor, pausesFor };`)(W.placed, W.wordsOf, (v, a, b) => Math.min(b, Math.max(a, v)), 0.12);
  const near = (a, b, at) => {
    if (typeof a === "number" && typeof b === "number") return assert.ok(Math.abs(a - b) < 1e-9, `${at}: ${a} and ${b}`);
    if (a === null || typeof a !== "object") return assert.equal(a, b, at);
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), at);
    for (const k of Object.keys(a)) near(a[k], b[k], `${at}.${k}`);
  };
  let applied = 0, refused = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = new Rand(seed * 7919), fps = r.pick([24, 25, 30, 29.97]), list = [];
    for (let i = 0, t = 0.3; i < 40; i++) {
      const len = 0.15 + r.next(40) / 100;
      list.push({ s: t, e: t + len, t: i % 9 === 8 ? "stop." : `word${i}` });
      t += len + (r.next(5) === 0 ? 0.9 : 0.05);
    }
    const all = { v1: list };
    let e = Edit.fresh("v1", fps, 900), w = W.fresh("v1", fps, 900);
    for (let step = 0; step < 70 && e.total >= 90; step++) {
      const op = randomOp(e, r), by = r.next(5) === 0 ? "agent" : "person", at = `case ${seed} step ${step} ${plain(op)}`;
      const mine = {}, theirs = {};
      try { const n = e.apply(op, by); e = n.edit; mine.label = n.label; applied++; } catch (x) { assert.ok(x instanceof EditError, x.stack); mine.error = x.message; refused++; }
      try { const n = W.apply(w, structuredClone(op), by); w = n.edit; theirs.label = n.label; } catch (x) { theirs.error = x.message; }
      const T = e.total, samples = [0, 1, Math.floor(T / 3), Math.floor(T / 2), T - 1], exact = e.exactWords(all), other = their.exactWords(w, all);
      near(mine, theirs, at);
      near(e.json, w, at);
      near(T, W.total(w), at);
      near(LAYERS.map((l) => samples.map((f) => { const g = e.gain(l, f); return Number.isFinite(g) ? g : null; })), LAYERS.map((l) => samples.map((f) => { const g = W.gainAt(w, l, f); return Number.isFinite(g) ? g : null; })), at);
      near(samples.map((f) => e.toSource(f).f), samples.map((f) => W.toSource(w, f).f), at);
      const cue = (c) => ({ at: c.at, end: c.end, text: c.text });
      near(e.captionCues(all).map(cue), captionCues(w, all).map(cue), at);
      near(pausesFor(exact, fps, 0.5, 0.2).map((p) => [p.i, p.from, p.to]), their.pausesFor(other, fps, 0.5, 0.2).map((p) => [p.i, p.from, p.to]), at);
      if (exact.length > 3) near(cutFor(exact, 1, 2, fps, T), their.cutFor(other, 1, 2, fps, T), at);
    }
  }
  assert.ok(applied > 1000, `${applied} applied, ${refused} refused`);
});

// OverlayTests
test("an overlay moves with its picture and survives the file", () => {
  let e = film().apply({ op: "overlay", src: "m1", at: 200, dur: 40, w: 0.3, move: "pop", key: { color: "#00b140" } }).edit;
  e = e.apply({ op: "split", at: 150 }).edit.apply({ op: "remove", from: 0, to: 50 }).edit;
  const o = e.overlays[0];
  assert.equal(e.anchorAt(o.clip, o.f), 150);
  back(e);
  e = e.apply({ op: "remove", from: 100, to: 250 }).edit;
  assert.equal(e.overlays.length ? e.anchorAt(e.overlays[0].clip, e.overlays[0].f) : null, null);
});
test("media needs a source and shapes have none", () => {
  for (const o of [{ at: 0 }, { kind: "blur", src: "m1", at: 0 }, { src: "/etc/passwd", at: 0 }, { src: "C:\\Windows", at: 0 }]) assert.throws(() => film().apply({ op: "overlay", ...o }), EditError);
});
test("insert moves what follows and keeps the rest", () => {
  const e = film().apply({ op: "text", at: 200, text: "Hi" }).edit.apply({ op: "insert", at: 100, src: "m1", in: 10, out: 70 }).edit;
  assert.equal(e.total, 360);
  assert.deepEqual(e.placed.map((p) => p.at), [0, 100, 160]);
  assert.equal(e.anchorAt(e.texts[0].clip, e.texts[0].f), 260);
  assert.equal(film().apply({ op: "insert", at: 300, src: "m1", out: 30 }).edit.placed.at(-1).at, 300);
});
test("a held picture can be cut and its length changed", () => {
  let e = film().apply({ op: "freeze", at: 100, dur: 60 }).edit;
  assert.equal(e.total, 360);
  assert.deepEqual([130, 160, 161].map((f) => e.toSource(f).f), [100, 100, 101]);
  e = e.apply({ op: "split", at: 120 }).edit;
  assert.deepEqual(e.placed.map((p) => p.end - p.at), [100, 20, 40, 200]);
  const held = e.clips[1].id;
  assert.throws(() => e.apply({ op: "trim", clip: held, edge: "out", to: 200 }), EditError);
  assert.equal(e.apply({ op: "clip", clip: held, hold: 90 }).edit.total, 430);
  back(e);
});
test("a join belongs to the clip after the cut", () => {
  const e = film().apply({ op: "split", at: 150 }).edit, join = { type: "dissolve", dur: 20 };
  assert.equal(e.apply({ op: "clip", clip: e.clips[1].id, enter: join }).edit.total, 300);
  assert.throws(() => e.apply({ op: "clip", clip: e.clips[0].id, leave: join }), msg("dissolve goes on the clip after the cut, as its enter"));
});
test("an agent cannot cover a locked part", () => {
  const e = film().apply({ op: "lock", from: 100, to: 200 }).edit;
  assert.throws(() => e.apply({ op: "overlay", kind: "blur", at: 90, dur: 30 }, "agent"), EditError);
  e.apply({ op: "overlay", kind: "blur", at: 20, dur: 30 }, "agent");
});
test("media of another rate is counted in the film's frames", () => {
  const sources = [{ id: "m1", info: { fps: 60, frames: 120 } }, { id: "v1", info: { fps: 30, frames: 300 } }];
  const put = (out) => film().apply({ op: "insert", at: 0, src: "m1", out }).edit;
  EditStore.checkSources(put(60), sources);
  assert.throws(() => EditStore.checkSources(put(90), sources), EditError);
  assert.throws(() => EditStore.checkSources(film().apply({ op: "overlay", src: "m2", at: 0 }).edit, sources), EditError);
});
test("an agent cannot change the fades over a locked part", () => {
  const e = film().apply({ op: "sound", kind: "music", file: "0123456789abcdef01234567.mp3", name: "Song", at: 0, dur: 300 }).edit.apply({ op: "lock", from: 100, to: 200 }).edit;
  for (const k of ["fadeIn", "fadeOut"]) {
    const o = { op: "sound", id: e.sounds[0].id, [k]: 250 };
    assert.throws(() => e.apply(o, "agent"), EditError);
    e.apply(o);
  }
});
test("an agent cannot change the clip seen through a locked join", () => {
  let e = film().apply({ op: "split", at: 150 }).edit;
  e = e.apply({ op: "clip", clip: e.clips[1].id, enter: { type: "dissolve", dur: 20 } }).edit;
  const locked = e.apply({ op: "lock", from: 150, to: 250 }).edit, flip = { op: "clip", clip: e.clips[0].id, flip: true };
  assert.throws(() => locked.apply(flip, "agent"), EditError);
  // Past the join it is not seen, so there it may change.
  e.apply({ op: "lock", from: 180, to: 250 }).edit.apply(flip, "agent");
  // Cutting the clip before in two shows nothing else.
  locked.apply({ op: "split", at: 50 }, "agent");
});

// EffectTests
test("effects survive saving and plain films stay as they were", () => {
  let e = film();
  assert.equal(e.json.clips[0].look, undefined, "a film without effects is written as before");
  e = e.apply({ op: "clip", clip: "k1", look: { preset: "film", grain: 0.2 }, zoomTo: { scale: 1.5 }, enter: { type: "black", dur: 12 }, leave: { type: "zoom", dur: 8 } }).edit;
  e = e.apply({ op: "text", at: 10, text: "Hi", move: "pop", color: "#ff6a5c", size: 1.5 }).edit;
  back(e);
  assert.equal(e.clips[0].look.value("grain"), 0.2);
  assert.equal(e.clips[0].look.value("saturation"), 0.82);
  assert.ok(e.isEdited);
  e = e.apply({ op: "clip", clip: "k1", look: null, zoomTo: null, enter: null, leave: null }).edit;
  assert.equal(e.clips[0].hasEffects, false);
});
test("a cut keeps each effect at its own end", () => {
  const e = film().apply({ op: "clip", clip: "k1", zoomTo: { scale: 2 }, enter: { type: "black" }, leave: { type: "white" } }).edit.apply({ op: "split", at: 150 }).edit, [a, b] = e.clips;
  assert.equal(a.enter.type, "black"); assert.equal(a.leave, null);
  assert.equal(b.enter, null); assert.equal(b.leave.type, "white");
  assert.deepEqual(a.zoomTo, b.zoom, "the slow zoom does not jump at the cut");
  assert.equal(b.zoomTo.scale, 2);
});
test("bad effects are refused", () => {
  for (const bad of [{ look: { preset: "nope" } }, { look: { contrast: 9 } }, { look: { magic: 1 } }, { look: 3 }, { enter: { type: "nope" } }, { leave: { type: "black", dur: 0 } }, { zoomTo: { scale: 9 } }]) assert.throws(() => film().apply({ op: "clip", clip: "k1", ...bad }), EditError);
  assert.throws(() => film().apply({ op: "text", at: 1, text: "a", color: "red" }), EditError);
  assert.throws(() => film().apply({ op: "text", at: 1, text: "a", move: "spin" }), EditError);
});
test("an agent cannot move an effect inside a lock by trimming beside it", () => {
  for (const effect of [{ zoomTo: { scale: 2 } }, { enter: { type: "black", dur: 60 } }, { leave: { type: "black", dur: 60 } }]) {
    const e = film().apply({ op: "clip", clip: "k1", ...effect }).edit.apply({ op: "lock", from: 30, to: 270 }).edit;
    assert.throws(() => e.apply({ op: "trim", clip: "k1", edge: "in", to: 20 }, "agent"), EditError);
    assert.throws(() => e.apply({ op: "trim", clip: "k1", edge: "out", to: 280 }, "agent"), EditError);
  }
});
test("an agent cannot put an effect on a locked stretch", () => {
  const e = film().apply({ op: "lock", from: 0, to: 100 }).edit, look = { op: "clip", clip: "k1", look: { preset: "mono" } };
  assert.throws(() => e.apply(look, "agent"), EditError);
  assert.throws(() => e.apply({ op: "many", ops: [{ op: "clip", clip: "k1", enter: { type: "black" } }] }, "agent"), EditError);
  e.apply(look);
});
const file = "a".repeat(24) + ".mp3", sound = (kind, at) => ({ op: "sound", kind, file, name: "x", at, dur: 60 });
test("added sounds follow their picture", () => {
  assert.equal(film().json.sounds, undefined, "a film without them keeps its old shape");
  for (const bad of ["../x.mp3", "/etc/passwd", "a.mp3"]) assert.throws(() => film().apply({ op: "sound", kind: "fx", file: bad, name: "x", at: 0, dur: 9 }), EditError);
  let e = film().apply(sound("music", 0)).edit.apply(sound("fx", 100)).edit;
  assert.deepEqual(new Edit(e.json).sounds, e.sounds);
  e = e.apply({ op: "remove", from: 0, to: 50 }).edit;
  assert.deepEqual(e.sounds.map((s) => e.anchorAt(s.clip, s.f)), [0, 50], "music goes on, the effect moves with its picture");
  assert.deepEqual(e.apply({ op: "remove", from: 40, to: 60 }).edit.sounds.map((s) => s.kind), ["music"]);
  const locked = e.apply({ op: "lock", from: 100, to: 200 }).edit;
  assert.throws(() => locked.apply(sound("fx", 120), "agent"), EditError);
  locked.apply(sound("fx", 10), "agent");
});
test("music stays in its place in the film", () => {
  const start = (e) => (e.sounds[0] ? e.anchorAt(e.sounds[0].clip, e.sounds[0].f) : null), base = film().apply(sound("music", 0)).edit, first = base.clips[0].id;
  assert.equal(start(base.apply({ op: "trim", clip: first, edge: "in", to: 30 }).edit), 0, "trimming the start keeps it");
  const two = base.apply({ op: "split", at: 100 }).edit;
  assert.equal(start(two.apply({ op: "slip", clip: first, by: 20 }).edit), 0);
  assert.equal(start(two.apply({ op: "move", clip: first, index: 1 }).edit), 0, "moving the first piece away leaves it at the start");
  const later = two.apply({ op: "sound", id: two.sounds[0].id, at: 150 }).edit;
  assert.equal(start(later.apply({ op: "remove", from: 120, to: 180 }).edit), 120, "it goes on from the cut, not from the start of the film");
  assert.equal(start(later.apply({ op: "remove", from: 0, to: 50 }).edit), 100);
});

// BeatTests and HandoffTests: what belongs to the edit
test("fades survive the file", () => {
  const e = film().apply({ op: "sound", kind: "music", file: "0123456789abcdef01234567.mp3", name: "Song", at: 0, dur: 200, fadeIn: 60, fadeOut: 90 }).edit;
  assert.equal(e.sounds[0].fadeIn, 60);
  back(e);
});
test("caption choices and a clean voice survive the file", () => {
  const p = film();
  assert.equal(p.json.clean, undefined); assert.equal(p.json.captions.color, undefined);
  const e = p.apply({ op: "captions", on: true, style: "karaoke", color: "#00ff00", size: 1.2, y: 0.5, caps: true }).edit.apply({ op: "clean", amount: 0.8 }).edit;
  back(e);
  assert.equal(e.apply({ op: "clean", amount: null }).edit.clean, null);
  assert.throws(() => e.apply({ op: "clean", amount: 3 }), EditError);
});
test("slips are found and plain repeats are left", () => {
  const words = (s) => s.split(" ").map((t, i) => ({ key: `${i}`, at: i * 10, end: i * 10 + 8, t, s: i * 10, e: i * 10 + 8 }));
  assert.deepEqual(slipsFor(words("So, um, uh I think the I think the best is very very good"), 30, 200).map((s) => s.text), ["um, uh", "I think the"]);
  assert.deepEqual(slipsFor(words("no no no it is really really that that good"), 30, 200), []);
  assert.deepEqual(slipsFor(words("the the end"), 30, 30).map((s) => s.text), ["the"]);
});

// DamagedFileTests: what belongs to the edit
test("an edit file with impossible numbers is refused", () => {
  for (const [k, v] of [["out", 9e14], ["speed", 1e-300], ["in", -4]]) { const j = film(90).json; j.clips[0][k] = v; assert.throws(() => new Edit(j), EditError, k); }
  for (const j of [null, undefined, 3, [], {}, { schema: 1 }]) assert.throws(() => new Edit(j), EditError);
});
test("frame times are always real numbers", () => {
  for (const f of [Infinity, -Infinity, NaN, 2 ** 40, -5]) assert.ok(Number.isFinite(frameTime(f, 30)));
  assert.ok(Number.isFinite(frameTime(1, Infinity)) && Number.isFinite(frameTime(1, 0)));
  assert.equal(frameTime(90, 30), 3);
});
test("clip names are unique and new names stay new", () => {
  const j = film().json, clip = (id, a, b) => ({ id, src: "v1", in: a, out: b });
  j.clips = [clip("k1", 0, 100), clip("k1", 100, 300)];
  assert.throws(() => new Edit(j), EditError);
  j.clips = [clip("k1", 0, 100), clip("k7", 100, 300)];
  j.next = 2;
  const e = new Edit(j);
  assert.equal(e.next, 8);
  const cut = e.apply({ op: "split", at: 150 }).edit;
  assert.equal(new Set(cut.clips.map((c) => c.id)).size, cut.clips.length);
  // A version name with a colon in it must not crash the word list.
  const odd = film().copy();
  for (const src of ["a:b", ""]) { odd.clips[0].src = src; assert.deepEqual(odd.exactWords({ [src]: [{ s: 1, e: 2, t: "hi" }] }).map((w) => w.t), ["hi"]); }
});
test("the claimed frame rate is held once", () => {
  assert.deepEqual(mediaFacts(100_000, 10, 1920, 1080), { fps: 240, frames: 2400 });
  assert.deepEqual(mediaFacts(0.001, 10, 1920, 1080), { fps: 1, frames: 10 });
  assert.equal(mediaFacts(NaN, 1, 64, 64).fps, 30);
  for (const [d, w] of [[1e9, 1920], [Infinity, 1920], [10, NaN], [10, 1e9]]) assert.throws(() => mediaFacts(30, d, w, 1080), EditError);
  assert.throws(() => Edit.fresh("v1", 30, MAX_FRAMES + 1), EditError);
});
test("an edit goes through the bridge as its json", () => {
  const e = film().apply({ op: "clip", clip: "k1", look: { preset: "film" }, gain: { fx: -3 } }).edit.apply({ op: "overlay", kind: "ring", at: 3 }).edit, over = new Edit(structuredClone(e.json));
  assert.deepEqual(over, e);
  assert.ok(over.clips[0] instanceof Clip && over.overlays[0] instanceof FilmOverlay);
  assert.equal(JSON.stringify(e), JSON.stringify(e.json));
});
