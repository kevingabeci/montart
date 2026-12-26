import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DOMParser } from "@xmldom/xmldom";
import { Beats } from "../src/core/beats.js";
import { Click, Clicks } from "../src/core/clicks.js";
import { Edit, EditError } from "../src/core/edl.js";
import { devicePath, mapRegular, plainName, readSmall, resolved, writeAtomic } from "../src/core/files.js";
import { FolderStore } from "../src/core/folder.js";
import { GitReader, staysBelow } from "../src/core/git.js";
import { Handoff, Source, Subtitle, fileAddress } from "../src/core/handoff.js";
import { data, parse, plain } from "../src/core/json.js";
import { DrawShape, EditStore, Notebook, SourceInfo, parseWords } from "../src/core/notes.js";
import { DocumentStore, Part } from "../src/core/store.js";
import { Story } from "../src/core/story.js";

const WINDOWS = process.platform === "win32";
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "montart-core-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const at = (...p) => path.join(dir, ...p);
const put = (text, ...p) => { writeAtomic(Buffer.from(text), at(...p)); return at(...p); };
const link = (target, ...p) => fs.symlinkSync(target, at(...p), WINDOWS && fs.statSync(target).isDirectory() ? "junction" : undefined);

// CoreTests: StoreTests
test("notes in a document", () => {
  const store = new DocumentStore(at("a.montartproj")), book = new Notebook(store, "montart");
  const id = book.create("v1", 12.34, " Louder here ", { end: 14, kind: "sound", draw: [DrawShape("box", "#ff6a5c", [[0, 0], [1.4, 0.5]])] });
  book.reply(id, "On it", "agent");
  book.setStatus(id, "working", "v1");
  let n = new Notebook(new DocumentStore(store.url), "montart").list()[0];
  assert.deepEqual([n.id, n.text, n.status, n.kind, n.at, n.end], ["c1", "Louder here", "working", "sound", 12.3, 14]);
  assert.deepEqual(n.draw[0].points[1], [1, 0.5]);
  assert.deepEqual(n.replies.map((r) => r.text), ["On it"]);
  book.setStatus(id, "fixed", "v2");
  assert.equal(book.list()[0].status, "fixed");
  book.check(id, "v2", false, "Still quiet");
  n = book.list()[0];
  assert.equal(n.status, "open");
  assert.deepEqual(n.check, { v2: "wrong" });
  assert.equal(n.replies.length, 2);
  assert.throws(() => book.create("v1", 1, "  "), EditError);
  assert.throws(() => book.update(id, null, { end: 2 }), EditError);
  book.update(id, "Quieter", { kind: null });
  assert.deepEqual([book.list()[0].text, book.list()[0].kind], ["Quieter", null]);
  book.setScore("v1", 8, "Good");
  assert.deepEqual(book.score("v1"), { score: 8, note: "Good" });
  book.remove(id);
  assert.equal(book.list().length, 0);
});
test("a folder keeps foreign fields and backs up", () => {
  const folder = at("p"), backups = at("b"), file = at("p", ".v2", "comments", "comments.json");
  const before = '[\n  {\n    "id": "c7",\n    "version": "v1",\n    "at": 3.5,\n    "text": "from the command line",\n    "created_at": "2026-01-01T00:00:00Z",\n    "mystery": 1\n  }\n]\n';
  writeAtomic(Buffer.from(before), file);
  assert.ok(FolderStore.isProject(folder));
  const book = new Notebook(new FolderStore(folder, backups), "kgr");
  book.list();
  assert.ok(!fs.existsSync(at("p", ".kgr")), "reading writes nothing");
  assert.throws(() => book.remove("c7"), EditError, "notes made elsewhere stay");
  assert.equal(book.create("v1", 9, "mine", { kind: "idea" }), "c8");
  assert.ok(fs.readFileSync(file, "utf8").startsWith(before.slice(0, -3)), "the old entry is untouched, byte for byte");
  assert.equal(fs.readFileSync(at("p", ".kgr", ".gitignore"), "utf8"), "*\n");
  const copy = fs.readdirSync(backups).find((n) => n.startsWith("comments-"));
  assert.equal(fs.readFileSync(path.join(backups, copy), "utf8"), before);
  assert.ok(!fs.existsSync(at("p", ".kgr", "edit.lock")));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["comments.json"], "nothing half written is left");
  put('{"schema":2}', "p", ".kgr", "extra.json");
  assert.throws(() => book.list(), EditError, "an unknown shape is left alone");
});
test("edit history, undo, redo and sources", () => {
  const edits = new EditStore(new DocumentStore(at("e.montartproj"))), src = [{ id: "v1", info: SourceInfo(30, 300) }];
  assert.equal(edits.current(src).canUndo, false);
  assert.ok(!fs.existsSync(at("e.montartproj")), "nothing on disk until the first change");
  let s = edits.apply({ op: "remove", from: 10, to: 40 }, "person", src);
  assert.equal(s.edit.total, 270);
  assert.deepEqual(s.history.map((h) => h.label), ["Removed 1.0s"]);
  s = edits.step(-1, src);
  assert.equal(s.edit.total, 300);
  assert.ok(s.canRedo);
  assert.throws(() => edits.step(-1, src), (e) => e.message === "there is nothing to undo");
  s = edits.step(1, null, src);
  assert.equal(s.edit.total, 270);
  assert.equal(s.edit.rev, 3);
  assert.throws(() => edits.step(-1, "agent", src), EditError);
  assert.throws(() => edits.apply({ op: "trim", clip: "k1", edge: "out", to: 9999 }, src), EditError);
  assert.equal(edits.rebase("v1", src).edit.total, 300);
});
test("the undo history is kept short", () => {
  EditStore.steps = 5;
  try {
    const edits = new EditStore({ v: undefined, read() { return this.v; }, write(_, v) { this.v = v; }, locked: (f) => f() }), src = [{ id: "v1", info: SourceInfo(30, 300) }];
    let s;
    for (let i = 1; i < 12; i++) s = edits.apply({ op: "layer", layer: "fx", db: -i }, src);
    assert.equal(s.history.length, 5); assert.equal(s.edit.layers.fx.db, -11); assert.equal(s.cursor, 5);
  } finally { EditStore.steps = 500; }
});

let git = true;
try { execFileSync("git", ["--version"], { stdio: "ignore" }); } catch { git = false; }
/** Needs git only to build the fixture; the app itself never runs it. */
test("folder versions from loose and packed tags", { skip: !git && "git not installed" }, () => {
  const folder = at("v");
  put('{"message":"First cut","render":"out/final.mp4"}', "v", ".v2", "commit.json");
  put('{"out/final.mp4":{"sha256":"abcd"}}', "v", ".v2", "assets.json");
  put("x", "v", ".v2", "objects", "ab", "cd");
  const run = (...args) => execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", `core.hooksPath=${os.devNull}`, ...args], { stdio: "ignore" });
  run("init"); run("add", "-A"); run("commit", "-m", "one"); run("tag", "v1");
  put('{"message":"Second cut","render":"out/final.mp4"}', "v", ".v2", "commit.json");
  run("commit", "-am", "two"); run("tag", "-a", "v2", "-m", "two");
  // Many versions of one long file, so that packing makes deltas.
  for (let i = 3; i < 12; i++) {
    put(JSON.stringify({ message: `Cut ${i}`, render: "out/final.mp4", filler: Array.from({ length: 400 }, (_, k) => k * 7919) }), "v", ".v2", "commit.json");
    run("commit", "-am", `${i}`); run("tag", `v${i}`);
  }
  put("sound", "v", "out", "stems", "v1", "voice.m4a");
  const store = new FolderStore(folder, dir), check = () => {
    const v = store.versions();
    assert.deepEqual(v.map((x) => x.id), Array.from({ length: 11 }, (_, i) => `v${i + 1}`));
    assert.deepEqual(v.map((x) => x.message), ["First cut", "Second cut", ...Array.from({ length: 9 }, (_, i) => `Cut ${i + 3}`)]);
    assert.equal(path.basename(v[0].video), "cd");
  };
  check();
  run("gc", "--quiet");
  assert.ok(fs.readdirSync(at("v", ".git", "objects", "pack")).some((n) => n.endsWith(".pack")));
  check();
  assert.deepEqual(Object.keys(store.stems("v1")), ["voice"]);
  assert.deepEqual(store.stems("../v1"), {});
});

// BeatTests
describe("beats", () => {
  /** Thirty seconds of drum hits at a tempo, each dying away, over a steady quiet hum. */
  const drums = (bpm) => {
    const p = new Float32Array(3000).fill(0.05);
    for (let t = 0.37; t < 30; t += 60 / bpm) { const i = Math.trunc(t * 100); for (let k = 0; k < 18 && i + k < p.length; k++) p[i + k] = Math.max(p[i + k], 0.9 * Math.exp(-k / 5)); }
    return p;
  };
  test("finds the beat at many tempos", () => {
    for (const bpm of [84, 100, 120, 128, 140]) {
      const found = Beats.find(drums(bpm)), step = 60 / bpm;
      assert.ok(found.length > Math.trunc(24 / step), `${bpm}`);
      for (const t of found.slice(2)) { const off = (t - 0.37) / step; assert.ok(Math.abs(off - Math.round(off)) * step < 0.04, `${bpm} at ${t}`); }
    }
  });
  test("no beat in silence or a hum", () => {
    for (const p of [new Float32Array(3000), new Float32Array(3000).fill(0.4), new Float32Array(0)]) assert.deepEqual(Beats.find(p), []);
  });
});
test("clicks become close-ups", () => {
  const c = Clicks.closeups([Click(5, 0.2, 0.3), Click(6, 0.3, 0.3), Click(15, 0.1, 0.1), Click(16, 0.9, 0.9)], 20);
  assert.equal(c.length, 1); assert.ok(Math.abs(c[0].x - 0.25) < 0.001);
  let e = Edit.fresh("v1", 30, 600);
  for (const o of Clicks.ops(c, e)) e = e.apply(o).edit;
  assert.equal(e.total, 600);
  assert.equal(e.clips.length, 5);
  assert.equal(e.clips[2].zoom.scale, 1.7); assert.equal(e.clips[4].zoom, null);
});

// HandoffTests
test("subtitles go out and come back", () => {
  const list = [Subtitle(0.5, 2, "Hello there"), Subtitle(3661.25, 3662, "An hour in")];
  assert.ok(Handoff.srt(list).startsWith("1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n01:01:01,250"));
  assert.deepEqual(Handoff.subtitles(Handoff.srt(list)), list);
  assert.deepEqual(Handoff.subtitles(Handoff.vtt(list)), list);
});
test("subtitles from elsewhere", () => {
  const file = "WEBVTT\r\n\r\nNOTE x\r\n\r\n00:01.000 --> 00:02.500 align:start\r\n<i>Two</i>\r\nlines\r\n\r\nbad --> worse\r\nno\r\n";
  assert.deepEqual(Handoff.subtitles(file), [Subtitle(1, 2.5, "Two lines")]);
  assert.throws(() => Handoff.subtitles("nothing here"), EditError);
});
test("subtitle lines become words in order", () => {
  const w = Handoff.words([Subtitle(1, 3, "a longer word")]);
  assert.deepEqual(w.map((x) => x.t), ["a", "longer", "word"]);
  assert.equal(w[0].s, 1); assert.ok(w[2].e <= 3);
  for (let i = 1; i < w.length; i++) assert.ok(w[i - 1].e < w[i].s + 0.0001);
});
test("chapters start at zero and keep their distance", () => {
  assert.equal(Handoff.chapters([{ at: 3, label: "Hi" }, { at: 8, label: "Too near" }, { at: 65, label: "Next" }, { at: 3700, label: "End" }]), "0:00 Hi\n1:05 Next\n1:01:40 End");
});
const xml = (s) => new DOMParser({ onError: (level, m) => { throw new Error(`${level}: ${m}`); } }).parseFromString(s, "text/xml");
const tags = (doc, n) => Array.from(doc.getElementsByTagName(n));
test("the edit for other programs is well formed", () => {
  let e = Edit.fresh("v1", 30000 / 1001, 300);
  for (const o of [{ op: "split", at: 100 }, { op: "remove", from: 100, to: 150 }, { op: "freeze", at: 50, dur: 20 }, { op: "overlay", src: "m1", at: 10, dur: 30, w: 0.3 }, { op: "text", at: 5, text: 'A < B & "C"' }]) e = e.apply(o).edit;
  const s = Handoff.fcpxml(e, "Q&A", [Source("v1", "Film", "/a b/film.mp4", 1920, 1080, 10.01, true, 30000 / 1001), Source("m1", "Logo", "/x.mp4", 640, 360, 60, false, 1, "/logo.png")], [], [{ at: 60, text: "Look" }]);
  const doc = xml(s);
  assert.equal(Array.from(tags(doc, "spine")[0].childNodes).filter((n) => n.nodeType === 1).length, e.placed.length);
  assert.equal(tags(doc, "sequence")[0].getAttribute("duration"), `${e.total * 1001}/30000s`);
  assert.equal(tags(tags(doc, "title")[0], "text")[0].textContent, 'A < B & "C"');
  assert.equal(tags(doc, "marker").length, 1);
  assert.ok(s.includes("file:///a%20b/film.mp4") && s.includes("logo.png"));
});
test("names from a file cannot write into the handoff", () => {
  const bad = 'x"/><evil a="', e = Edit.fresh("v1", 30, 90).apply({ op: "text", at: 0, text: "Hi" }).edit, j = e.json;
  j.texts[0].id = bad;
  j.sounds = [{ id: bad, kind: "fx", file: "0123456789abcdef01234567.mp3", name: bad, clip: e.clips[0].id, f: 0, dur: 30, db: 0 }];
  const s = Handoff.fcpxml(new Edit(j), bad, [Source("v1", bad, "/a.mp4", 64, 36, 3, true, 30)], [{ id: bad, url: "/b.mp3", seconds: 1 }]);
  assert.equal(tags(xml(s), "evil").length, 0);
  assert.equal(tags(xml(s), "title").length, 1);
});
test("paths of both systems become addresses", () => {
  assert.equal(fileAddress("C:\\a b\\film #1.mp4"), "file:///C:/a%20b/film%20%231.mp4");
  assert.equal(fileAddress("\\\\server\\share\\x.mp4"), "file://server/share/x.mp4");
  assert.equal(fileAddress("/a/50%.mp4"), "file:///a/50%25.mp4");
});

// StoryTests: what belongs to the cards
test("cards are held to their ranges", () => {
  const s = new Story({ title: "Hearts", cards: [{ hold: 1, back: ["#204060"], items: [{ kind: "text", text: "{n} Hearts", count: 3, size: 0.12, move: "pop" }] },
    { say: "An octopus has three hearts.", join: "push", back: ["#d08040", "#a04020"], items: [{ kind: "circle", w: 0.2, color: "#ffffff", move: "grow" }, { kind: "line", points: [[0.1, 0.9], [0.9, 0.9]], move: "grow" }] }] });
  assert.deepEqual(s.cards.map((c) => c.id), ["a1", "a2"]);
  assert.deepEqual(new Story(parse(data(s.json))), s);
  assert.deepEqual(s.copy(), s);
  for (const bad of [[{ back: ["red"] }], [{ items: [{ kind: "movie" }] }], [{ items: [{ kind: "text" }] }], [{ items: [{ kind: "line", points: [[1]] }] }], [{ items: [{ kind: "box", x: 99 }] }], [{ hold: 900 }], [3]]) assert.throws(() => Story.cards(bad), EditError);
  assert.throws(() => Story.cards([{ hold: 900 }]), (e) => e.message === "card 1: hold must be from 0.5 to 30.0");
  assert.throws(() => Story.cards([{ say: "e" + "\u0301".repeat(5000), items: [{ kind: "circle", w: 0.2 }] }]), /1200 letters/);
});

// DamagedFileTests
const b32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], many = (v, n) => Array(n).fill(v);
/** A version 2 pack index holding one object named 0xAB..., at `offset`. */
const index = (offset, count = 1, fanout = (i) => (i >= 0xab ? count : 0)) =>
  Uint8Array.from([0xff, 0x74, 0x4f, 0x63, ...b32(2), ...Array.from({ length: 256 }, (_, i) => b32(fanout(i))).flat(), ...many(0xab, 20), ...b32(0), ...b32(offset), ...many(0, 40)]);
const oid = Uint8Array.from(many(0xab, 20)), bytes = (...a) => Uint8Array.from(a.flat());

test("delta sizes must match", () => {
  const base = bytes([...Buffer.from("hello")]), d = (...x) => GitReader.delta(base, bytes(...x));
  assert.deepEqual(d(5, 5, 0x90, 5), base);
  assert.equal(d(4, 5, 0x90, 5), null, "wrong base size");
  assert.equal(d(5, 3, 0x90, 5), null, "output would pass the declared size");
  assert.equal(d(5, 9, 0x90, 5), null, "output short of the declared size");
  assert.equal(d(5, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x90, 5), null, "over the cap");
  assert.equal(d(5, many(0x80, 30)), null, "endless number");
  assert.equal(GitReader.delta(new Uint8Array(0x10000), bytes(0x80, 0x80, 0x04, 0x80, 0x80, 0x04, many(0x80, 5000))), null, "copies may not grow past what was declared");
});
test("an index is checked against its length", () => {
  const r = new GitReader(at("none"));
  assert.equal(r.offset(index(99), oid), 99);
  assert.equal(r.offset(index(99, 1_000_000), oid), null, "count larger than the file");
  assert.equal(r.offset(index(99, 1, (i) => (i === 3 ? 5 : i >= 0xab ? 1 : 0)), oid), null, "fanout goes down");
  assert.equal(r.offset(index(99).slice(0, 900), oid), null, "cut short");
  assert.equal(r.offset(index(0x8fffffff), oid), null, "large offset past the end");
  assert.equal(r.offset(new Uint8Array(0), oid), null);
});
test("pack offsets and depth are checked", () => {
  const r = new GitReader(at("none")), pack = bytes(many(0, 12), 0x35, 0x78, 0x9c, many(0xff, 30));
  for (const [o, depth] of [[2 ** 40, 0], [-5, 0], [12, 60], [12, 0]]) assert.equal(r.packed(pack, o, depth), null);
  // an offset delta pointing at itself or before the pack
  assert.equal(r.packed(bytes(many(0, 12), 0x61, 0, 1, 2), 12, 0), null);
  assert.equal(r.packed(bytes(many(0, 12), 0x61, many(0xff, 40)), 12, 0), null);
});
test("a damaged pack in a folder reads as no versions", () => {
  put("ab".repeat(20) + "\n", ".git", "refs", "tags", "v1");
  put("cd".repeat(20) + "\n", ".git", "refs", "tags", "v99999999999999999999999");
  writeAtomic(index(4_000_000), at(".git", "objects", "pack", "a.idx"));
  put("not a pack", ".git", "objects", "pack", "a.pack");
  const v = new FolderStore(dir, dir).versions();
  assert.equal(v.length, 2);
  assert.equal(v[0].video, null);
});
test("lone surrogates do not take the next character", () => {
  const read = (s) => parse(Buffer.from(`"${s}"`));
  assert.equal(read("\\ud83d\\ude00"), "\u{1F600}");
  assert.equal(read("\\ud83d\\u0041"), "\ufffdA");
  assert.equal(read("\\ud83d\\n"), "\ufffd\n");
  assert.equal(read("\\ud83dxx\\udc00"), "\ufffdxx\ufffd");
  assert.throws(() => read("\\ud83d\\uzzzz"));
});
test("json is written as the Mac writes it", () => {
  assert.equal(plain({ a: [], b: {}, c: 30, d: 0.1, e: 0.00001, f: 1.5e-7, g: 1e15, h: -0, i: null, j: "a\"\\\n\u0001/é", k: 2 ** 60 }),
    '{"a":[],"b":{},"c":30,"d":0.1,"e":1e-05,"f":1.5e-07,"g":1000000000000000.0,"h":0,"i":null,"j":"a\\"\\\\\\n\\u0001/é","k":1.152921504606847e+18}');
  assert.equal(Buffer.from(data({ a: [1, { b: 2 }] })).toString(), '{\n  "a": [\n    1,\n    {\n      "b": 2\n    }\n  ]\n}\n');
  assert.throws(() => parse("[1,]")); assert.throws(() => parse("[1] x")); assert.throws(() => parse("[".repeat(300))); assert.throws(() => parse("01x"));
  const o = parse('{"__proto__":{"x":1},"a":1}');
  assert.equal(o.x, undefined); assert.equal(plain(o), '{"__proto__":{"x":1},"a":1}');
});

describe("damaged projects", () => {
  const sources = [{ id: "v1", info: SourceInfo(30, 300) }];
  const loads = (clips, extra = () => {}) => {
    const e = Edit.fresh("v1", 30, 300).json;
    e.clips = clips.map(([a, b, speed], i) => ({ id: `k${i}`, src: "v1", in: a, out: b, ...(speed && { speed }) }));
    extra(e);
    writeAtomic(data({ schema: 1, sheets: { main: { cursor: 0, rev: 0, history: [{ rev: 0, label: "Start", edit: e }] } } }), at(".kgr", "edit.json"));
    try { new EditStore(new FolderStore(dir, at("b"))).current(sources); return true; } catch (x) { assert.ok(x instanceof EditError, x.stack); return false; }
  };
  test("edit list sizes and source lengths are checked", () => {
    assert.ok(loads([[0, 300]]));
    assert.ok(loads([[0, 301]]), "one frame of difference between frame counters is let through");
    assert.ok(!loads([[0, 900_000]]), "past the end of the video");
    assert.ok(!loads(Array(2001).fill([0, 1])), "too many clips");
    assert.ok(!loads([[0, 100_000_000, 0.25]]), "too long");
    assert.ok(!loads([[0, 300]], (e) => { e.texts = [{ id: "t", clip: "k0", text: "a", f: 1e18 }]; }));
    assert.ok(!loads([[0, 300]], (e) => { e.layers = { voice: { db: 1e300 } }; }));
    assert.ok(!loads([[0, 300]], (e) => { e.rev = 1e300; }));
  });
  test("new ids never repeat an old one", () => {
    const entries = ["c9223372036854775807", "c1000000000", "c1000000001", "c99999999999999999999999"].map((id) => ({ id, version: "v1", at: 1, text: "x", created_at: "then" }));
    writeAtomic(data(entries), at(".v2", "comments", "comments.json"));
    const book = new Notebook(new FolderStore(dir, at("b")), "kgr"), a = book.create("v1", 2, "one"), b = book.create("v1", 3, "two");
    assert.equal(a, "c1000000002");
    const ids = book.list().map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.notEqual(a, b);
    writeAtomic(data({ schema: 1, comments: { [a]: { replies: [{ id: "r9223372036854775807", by: "agent", text: "x" }, { id: "r1", by: "agent", text: "y" }] } }, scores: { v1: { score: 1e300 } } }), at(".kgr", "extra.json"));
    book.reply(a, "three");
    assert.equal(book.list().find((n) => n.id === a).replies.at(-1).id, "r2");
    assert.equal(book.score("v1"), null);
  });
  test("impossible times and oversize files are left out", () => {
    const file = put('[{"id":"c1","version":"v1","at":1e300,"text":"x"},{"id":"c2","version":"v1","at":2,"text":"y"}]', ".v2", "comments", "comments.json");
    assert.deepEqual(new Notebook(new FolderStore(dir, dir), "kgr").list().map((n) => n.id), ["c2"]);
    assert.deepEqual(parseWords([{ s: 1e300, e: 1e301, t: "a" }]), []);
    assert.deepEqual(parseWords({ segments: [{ words: [{ start: 2, end: 3, word: " b " }, { start: 1, end: 2, word: "a" }] }] }).map((w) => w.t), ["a", "b"]);
    assert.equal(parseWords({}), null);
    assert.throws(() => readSmall(file, 10), EditError);
  });
});

describe("loaders", () => {
  test("only small plain files are read", (t) => {
    const file = put("12345", "plain.json");
    assert.equal(readSmall(file, 5).length, 5);
    assert.throws(() => readSmall(file, 4), EditError);
    try { link(file, "linked.json"); assert.throws(() => readSmall(at("linked.json")), EditError); } catch (e) { if (e.code !== "EPERM") throw e; t.diagnostic("no right to make links here"); }
    assert.throws(() => readSmall(dir), EditError);
    for (const p of WINDOWS ? ["\\\\.\\NUL", "\\\\.\\pipe\\x", at("NUL"), file + ":stream"] : ["/dev/zero"]) assert.throws(() => readSmall(p), EditError);
    if (!WINDOWS) { execFileSync("mkfifo", [at("pipe")]); assert.throws(() => readSmall(at("pipe")), EditError); } // and does not wait for a writer
    const m = mapRegular(file, 100);
    assert.equal(m.length, 5); assert.equal(m.bytes(1, 99).toString(), "2345"); m.close(); m.close();
  });
  test("a link may not lead out of the project folder", () => {
    const store = () => new FolderStore(at("project"), at("backups"));
    fs.mkdirSync(at("project", ".v2"), { recursive: true });
    // On Windows anyone may make a junction, a link to a folder; that is the way out to guard there.
    fs.mkdirSync(at("outside"));
    put("[]", "outside", "comments.json");
    link(at("outside"), "project", ".v2", "comments");
    assert.throws(() => store().read(Part.comments), EditError);
    assert.throws(() => store().write(Part.comments, []), EditError);
    fs.unlinkSync(at("project", ".v2", "comments"));
    put("[]", "project", "real", "comments.json");
    link(at("project", "real"), "project", ".v2", "comments");
    assert.deepEqual(store().read(Part.comments), []);

    fs.mkdirSync(at("elsewhere"));
    link(at("elsewhere"), "project", ".kgr");
    assert.throws(() => store().write(Part.extra, {}), EditError);
    assert.deepEqual(fs.readdirSync(at("elsewhere")), []);

    put("f".repeat(40) + " refs/tags/v1\n", "project", ".git", "packed-refs");
    assert.deepEqual(store().versions().map((v) => v.id), ["v1"]);
    assert.equal(new GitReader(at("project")).object("../../../../" + "a".repeat(28)), null);
    assert.throws(() => store().read("words-../../x"), EditError);
    assert.throws(() => store().read("__proto__"), EditError);
    assert.equal(resolved(at("project", "..", "secret"), at("project")), null);
    assert.equal(resolved(at("project-two"), at("project")), null);
  });
  test("a link to a single file may not lead out either", { skip: WINDOWS && "needs a right most people do not have" }, () => {
    fs.mkdirSync(at("project", ".v2", "comments"), { recursive: true });
    link(put("[]", "outside.json"), "project", ".v2", "comments", "comments.json");
    const store = new FolderStore(at("project"), at("backups"));
    assert.throws(() => store.read(Part.comments), EditError);
    assert.throws(() => store.write(Part.comments, []), EditError);
    fs.unlinkSync(at("project", ".v2", "comments", "comments.json"));
    link(put("[]", "project", "real.json"), "project", ".v2", "comments", "comments.json");
    assert.deepEqual(store.read(Part.comments), []);
  });
  test("names that mean something else on Windows are known", () => {
    for (const n of ["CON", "nul", "NUL.json", "com1.txt", "LPT\u00b9", "aux ", "a.", "a ", "a:b", "x\\y", "a?"]) assert.ok(!plainName(n), n);
    for (const n of ["project.json", ".kgr", "console", "com10", "nullable.json", "My Film (2).montartproj"]) assert.ok(plainName(n), n);
    for (const p of ["\\\\.\\pipe\\a", "\\\\?\\C:\\a", "C:\\a\\NUL", "C:\\a\\b.json:hidden", "C:\\a \\b"]) assert.ok(devicePath(p), p);
    for (const p of ["C:\\Users\\Kevin P\\..\\a.json", "\\\\server\\share\\a.json", "D:/x/y"]) assert.ok(!devicePath(p), p);
    for (const p of ["/etc", "\\x", "C:\\x", "c:x", "a/../../b", "a\\..\\..\\b"]) assert.ok(!staysBelow(p), p);
    assert.ok(staysBelow("out/final.mp4"));
  });
  test("a write replaces the file whole, and an old lock is taken over", () => {
    const file = put("one", "a", "b", "x.json");
    writeAtomic(Buffer.from("two"), file);
    assert.equal(fs.readFileSync(file, "utf8"), "two");
    fs.mkdirSync(at("dir.json"));
    assert.throws(() => writeAtomic(Buffer.from("x"), at("dir.json")));
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith(".part")), []);
    const lock = put("", ".kgr", "edit.lock"), store = new FolderStore(dir, at("b"));
    fs.utimesSync(lock, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    assert.equal(store.locked(() => store.locked(() => { assert.ok(fs.existsSync(lock)); return 7; })), 7);
    assert.ok(!fs.existsSync(lock));
    fs.writeFileSync(lock, "");
    assert.throws(() => store.locked(() => 1), (e) => e.message === "another program is writing this project; try again");
    assert.ok(fs.existsSync(lock), "a fresh lock of another program stays");
  });
  test("a document opens again, and a newer one is refused", () => {
    const d = new DocumentStore(at("a.montartproj"));
    d.set("name", "Film"); d.write(Part.words("m1"), { words: [] }); d.set("x", 1); d.set("x", undefined);
    assert.deepEqual(new DocumentStore(at("a.montartproj")).root, { schema: 1, parts: { "words-m1": { words: [] } }, name: "Film" });
    put('{"schema":2}', "n.montartproj", "project.json");
    assert.throws(() => new DocumentStore(at("n.montartproj")), (e) => e.message === "this project was made by a newer Montart");
  });
});
