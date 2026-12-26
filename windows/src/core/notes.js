// The note rules and the edit list with its undo history: a port of Notes.swift.
// A store is anything with `read(part)`, `write(part, value)` and `locked(fn)`; see store.js. All of it answers at once.
import { Edit, EditError, isMedia } from "./edl.js";
import { array, double, equal, get, intValue, isObject, put, string } from "./json.js";
import { away, letters, prefix, stamp, trimAll, trimSpaces } from "./text.js";
import { Word } from "./words.js";

export const NOTE_KINDS = ["picture", "sound", "voice", "words", "idea"];
export const NOTE_ACTIONS = ["fix", "remove", "louder", "quieter", "keep"];

/** `tool` is pen, arrow or box, `color` #rrggbb, `points` 0..1 of the picture. A plain object; `new` may be left out. */
export function DrawShape(tool, color, points) { return { tool, color, points }; }
const shapeJSON = (d) => ({ tool: d.tool, color: d.color, points: d.points.map((p) => p.map((n) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000)) });

/** One more than the highest sensible number, then up until no entry has it. */
function freeID(letter, used) {
  const taken = new Set(used);
  let n = used.reduce((m, id) => {
    const v = id.startsWith(letter) && /^\+?[0-9]+$/.test(id.slice(letter.length)) ? Number(id.slice(letter.length)) : -1;
    return v >= 0 && v <= 1_000_000_000 ? Math.max(m, v) : m;
  }, 0) + 1;
  while (taken.has(letter + n)) n++;
  return letter + n;
}
const ids = (list) => list.map((x) => string(get(x, "id"))).filter((x) => x !== undefined);
const real = (v) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length);
const time = (v) => (typeof v === "number" && v >= 0 && v <= 1e7 ? v : null);

/**
 * The notes of a project. `fields` is { end, kind, action, draw }: one left out stays as it is, null takes it away.
 * A note is { id, version, at, text, createdAt, via, doneIn, end, kind, action, status, draw, replies, check }.
 */
export class Notebook {
  /** `via` "kgr" marks notes the web version may also delete. */
  constructor(store, via) { this.store = store; this.via = via; }

  #comments() {
    const d = this.store.read("comments");
    if (d === undefined || d === null) return [];
    if (!Array.isArray(d)) throw new EditError("comments.json is not a list; leaving it alone");
    return structuredClone(d);
  }
  #extra() {
    const read = this.store.read("extra");
    if (read === undefined || read === null) return { schema: 1, comments: {}, scores: {} };
    if (intValue(get(read, "schema")) !== 1) throw new EditError("extra.json has an unknown shape; leaving it alone");
    const d = structuredClone(read);
    for (const k of ["comments", "scores"]) if (get(d, k) === undefined) d[k] = {};
    return d;
  }
  #entry(extra, c) {
    const id = string(get(c, "id")), e = id === undefined ? undefined : get(get(extra, "comments"), id);
    if (e === undefined || (get(e, "for") && !equal(get(e, "for"), get(c, "created_at")))) return null;
    return e;
  }

  list() {
    return this.store.locked(() => {
      const x = this.#extra(), out = [];
      for (const c of this.#comments()) {
        const s = (k) => string(get(c, k)), id = s("id"), version = s("version"), at = time(get(c, "at"));
        if (id === undefined || version === undefined || at === null) continue;
        const e = this.#entry(x, c) ?? {}, v = (k) => get(e, k), done = s("done_in") ?? null, check = {};
        if (isObject(v("check"))) for (const [k, r] of Object.entries(v("check"))) if (typeof r === "string") put(check, k, r);
        out.push({
          id, version, at, text: s("text") ?? "", createdAt: s("created_at") ?? "", via: s("via") ?? null, doneIn: done,
          end: time(v("end")), kind: string(v("kind")) ?? null, action: string(v("action")) ?? null,
          status: done !== null ? "fixed" : v("status") === "working" ? "working" : "open",
          draw: (array(v("draw")) ?? []).map((d) => DrawShape(string(get(d, "tool")) ?? "pen", string(get(d, "color")) ?? "#ff6a5c",
            (array(get(d, "points")) ?? []).map((p) => (array(p) ?? []).filter((n) => double(n) !== undefined)).filter((p) => p.length === 2 && p.every((n) => n >= 0 && n <= 1)))),
          replies: (array(v("replies")) ?? []).map((r) => Object.fromEntries(["id", "by", "text", "at"].map((k) => [k, string(get(r, k)) ?? ""]))),
          check,
        });
      }
      return out;
    });
  }

  /** Read, change and write straight away so a note another program just wrote is never lost. */
  #mutateComments(fn) {
    return this.store.locked(() => { const l = this.#comments(), r = fn(l); this.store.write("comments", l); return r; });
  }
  #mutateExtra(fn) { this.store.locked(() => { const x = this.#extra(); fn(x); this.store.write("extra", x); }); }
  #find(id) {
    const c = this.#comments().find((x) => get(x, "id") === id);
    if (!c || typeof id !== "string") throw new EditError("that note is gone");
    return c;
  }
  #change(id, fn) {
    this.#mutateComments((l) => {
      const c = l.find((x) => get(x, "id") === id);
      if (!c) throw new EditError("that note is gone");
      fn(c);
    });
  }
  /** Sets or clears fields of a note's side entry. A stale entry left by an earlier note is dropped first. */
  #patch(c, fn) {
    this.#mutateExtra((x) => {
      const old = this.#entry(x, c), e = isObject(old) ? old : {};
      e.for = get(c, "created_at") ?? null;
      fn(e);
      for (const k of Object.keys(e)) if (!real(e[k])) delete e[k];
      if (!isObject(x.comments)) x.comments = {};
      put(x.comments, c.id, e);
    });
  }
  #forget(id) { this.#mutateExtra((x) => { if (isObject(x.comments)) put(x.comments, id, undefined); else x.comments = {}; }); }

  /** The fields as the file has them, or a plain sentence about what is wrong with them. */
  #fields(f, at) {
    const e = {};
    if (f.end !== undefined) {
      const r = f.end === null ? null : away(f.end * 10) / 10;
      if (r !== null && r < at) throw new EditError("the end must not be before the start");
      e.end = r === at ? null : r;
    }
    if (f.kind !== undefined) {
      if (f.kind !== null && !NOTE_KINDS.includes(f.kind)) throw new EditError("unknown kind of note");
      e.kind = f.kind;
    }
    if (f.action !== undefined) {
      if (f.action !== null && !NOTE_ACTIONS.includes(f.action)) throw new EditError("unknown action");
      e.action = f.action;
    }
    if (f.draw !== undefined && f.draw !== null) e.draw = f.draw.slice(0, 200).map(shapeJSON);
    return e;
  }
  #clean(text) {
    const s = trimAll(text);
    if (!s) throw new EditError("write something first");
    if (s.length > 10000 && letters(s) > 10000) throw new EditError("that note is too long");
    return s;
  }

  /** Gives the new note's id. */
  create(version, at, text, fields = {}) {
    if (time(at) === null) throw new EditError("a note needs a time");
    const words = this.#clean(text), rounded = Math.round(at * 10) / 10;
    const extra = this.#fields(fields, rounded); // refuse bad fields before anything is written
    const c = this.#mutateComments((l) => {
      const n = { id: freeID("c", ids(l)), version, at: rounded, text: words, created_at: stamp(), via: this.via };
      l.push(n);
      return n;
    });
    this.#forget(c.id);
    if (Object.values(extra).some(real)) this.#patch(c, (e) => Object.assign(e, extra));
    return c.id;
  }

  update(id, text = null, fields = {}) {
    const c = this.#find(id), extra = this.#fields(fields, double(get(c, "at")) ?? 0);
    let edited = false;
    if (text !== null && text !== undefined) {
      const t = this.#clean(text);
      if (t !== get(c, "text")) { this.#change(id, (n) => { n.text = t; }); edited = true; }
    }
    if (edited || Object.keys(extra).length) this.#patch(c, (e) => { Object.assign(e, extra); if (edited) e.edited_at = stamp(); });
  }

  /** status: open, working or fixed (fixed in `version`). */
  setStatus(id, status, version) {
    const c = this.#find(id);
    if (status === "fixed") {
      if (get(c, "done_in") === undefined) this.#change(id, (n) => { n.done_in = version; });
      this.#patch(c, (e) => { e.status = null; });
    } else {
      if (get(c, "done_in") !== undefined) this.#change(id, reopen);
      this.#patch(c, (e) => { e.status = status === "working" ? "working" : null; });
    }
  }

  reply(id, text, by = "person") {
    const t = this.#clean(text);
    this.#patch(this.#find(id), (e) => {
      const list = array(get(e, "replies")) ?? [];
      e.replies = [...list, { id: freeID("r", ids(list)), by, text: t, at: stamp() }];
    });
  }

  check(id, version, good, text = "") {
    const c = this.#find(id);
    if (!good) {
      this.#change(id, reopen);
      if (trimSpaces(text)) this.reply(id, text);
    }
    this.#patch(c, (e) => {
      if (!good) e.status = null;
      if (!isObject(get(e, "check"))) e.check = {};
      put(e.check, version, good ? "good" : "wrong");
    });
  }

  remove(id) {
    this.#mutateComments((l) => {
      const i = l.findIndex((x) => get(x, "id") === id);
      if (i < 0) throw new EditError("that note is gone");
      if (get(l[i], "via") !== this.via) throw new EditError("this note was not made here, so it stays");
      l.splice(i, 1);
    });
    if (get(get(this.#extra(), "comments"), id) !== undefined) this.#forget(id);
  }

  /** { score, note } or null. */
  score(version) {
    const s = get(get(this.#extra(), "scores"), version), v = get(s, "score");
    return typeof v === "number" && v >= 0 && v <= 10 ? { score: v, note: string(get(s, "note")) ?? "" } : null;
  }
  setScore(version, score, line = "") {
    if (score !== null && !(score >= 0 && score <= 10)) throw new EditError("a score goes from 0 to 10");
    this.#mutateExtra((x) => {
      if (!isObject(x.scores)) x.scores = {};
      put(x.scores, version, score === null ? undefined : { score, note: prefix(line, 500), at: stamp() });
    });
  }
}
const reopen = (n) => { delete n.done_in; delete n.resolved_at; delete n.resolved_via; };

/** Facts about a version the edit list is checked against. Sources are [{ id, info }], the newest version last. */
export function SourceInfo(fps, frames) { return { fps, frames }; }

/**
 * The edit list with its undo history: { schema, sheets: { main: { cursor, rev, history } } }.
 * Its state is { edit, cursor, history: [{ label, by, at }], canUndo, canRedo }.
 */
export class EditStore {
  static steps = 500;
  constructor(store) { this.store = store; }

  #start(sources) {
    const last = sources.at(-1);
    if (!last) throw new EditError("there is no video to edit yet");
    return { cursor: 0, rev: 0, history: [{ rev: 0, label: "Start", by: "person", at: null, edit: Edit.fresh(last.id, last.info.fps, last.info.frames).json }] };
  }
  #load() {
    const d = this.store.read("edit");
    if (d === undefined) return null;
    const sh = get(get(d, "sheets"), "main"), history = array(get(sh, "history")), cursor = intValue(get(sh, "cursor"));
    if (intValue(get(d, "schema")) !== 1 || !history || cursor === undefined || history.length > EditStore.steps * 2 || cursor < 0 || cursor >= history.length) {
      throw new EditError("edit.json has an unknown shape; leaving it alone");
    }
    return { doc: d, sheet: { cursor, rev: Math.min(Math.max(0, intValue(get(sh, "rev")) ?? 0), 50_000_000), history: [...history] } };
  }
  #state(s, sources) {
    const e = new Edit(get(s.history[s.cursor], "edit") ?? null);
    EditStore.checkSources(e, sources);
    e.rev = s.rev;
    return { edit: e, cursor: s.cursor, canUndo: s.cursor > 0, canRedo: s.cursor < s.history.length - 1,
      history: s.history.slice(1).map((h) => ({ label: string(get(h, "label")) ?? "", by: string(get(h, "by")) ?? "", at: string(get(h, "at")) ?? null })) };
  }
  /** Creates nothing on disk until the first change. */
  current(sources) { return this.#state(this.#load()?.sheet ?? this.#start(sources), sources); }

  #mutate(sources, fn) {
    return this.store.locked(() => {
      const loaded = this.#load(), sheet = loaded?.sheet ?? this.#start(sources);
      fn(sheet);
      const doc = { ...(loaded?.doc ?? { schema: 1, sheets: {} }) };
      doc.sheets = { ...doc.sheets, main: { cursor: sheet.cursor, rev: sheet.rev, history: sheet.history } };
      this.store.write("edit", doc);
      return this.#state(sheet, sources);
    });
  }
  #push(s, label, by, edit) {
    s.rev += 1;
    s.history.length = s.cursor + 1;
    s.history.push({ rev: s.rev, label, by, at: stamp(), edit: { ...edit.json, rev: s.rev } });
    if (s.history.length > EditStore.steps + 1) s.history.splice(0, s.history.length - EditStore.steps - 1);
    s.cursor = s.history.length - 1;
  }
  static checkSources(edit, sources) {
    const find = (id) => sources.find((s) => s.id === id)?.info;
    for (const c of edit.clips) {
      const s = find(c.src);
      if (!s) throw new EditError(`there is no video for ${c.src}`);
      // Added media is counted in the film's own frames, whatever its rate.
      if (!isMedia(c.src) && Math.abs(s.fps - edit.fps) > 0.01) throw new EditError(`${c.src} runs at a different frame rate from this edit`);
      const frames = isMedia(c.src) ? Math.round(s.frames / s.fps * edit.fps) : s.frames;
      if (c.inF < 0 || c.out > frames + 2 || c.out <= c.inF) throw new EditError(`that points past the end of ${c.src}`);
    }
    for (const v of edit.overlays) if (v.src !== null && !find(v.src)) throw new EditError(`there is no media called ${v.src}`);
  }
  /** `by` may be left out: apply(op, sources). */
  apply(op, by, sources) {
    if (Array.isArray(by)) [by, sources] = ["person", by];
    return this.#mutate(sources, (s) => {
      const { edit, label } = new Edit(get(s.history[s.cursor], "edit") ?? null).apply(op, by ?? "person");
      EditStore.checkSources(edit, sources);
      this.#push(s, label, by ?? "person", edit);
    });
  }
  /** Starts a fresh list on another version; the old one stays one undo away. */
  rebase(base, sources) {
    const info = sources.find((s) => s.id === base)?.info;
    if (!info) throw new EditError("there is no video for that version");
    return this.#mutate(sources, (s) => this.#push(s, `Moved to ${base}`, "person", Edit.fresh(base, info.fps, info.frames)));
  }
  /** `onlyBy` may be left out: step(by, sources). */
  step(by, onlyBy, sources) {
    if (Array.isArray(onlyBy)) [onlyBy, sources] = [null, onlyBy];
    return this.#mutate(sources, (s) => {
      if (onlyBy && (s.cursor === 0 || get(s.history[s.cursor], "by") !== onlyBy)) throw new EditError("the last step was not yours, so only the person can undo it");
      const n = s.cursor + by;
      if (!(n in s.history)) throw new EditError(by < 0 ? "there is nothing to undo" : "there is nothing to redo");
      s.cursor = n;
      s.rev += 1;
    });
  }
}

/** Words from any of the shapes speech programs write, or null when there are none to be found. */
export function parseWords(data) {
  const list = array(data) ?? array(get(data, "words")) ?? array(get(data, "segments"))?.flatMap((s) => array(get(s, "words")) ?? []);
  if (!list || list.length > 200_000) return null;
  const pick = (w, ...keys) => { for (const k of keys) if (get(w, k) !== undefined) return get(w, k); };
  const out = [];
  for (const w of list) {
    const s = double(pick(w, "s", "start")), e = double(pick(w, "e", "end")), t = trimSpaces(string(pick(w, "t", "word", "text")) ?? "");
    if (s >= 0 && e >= s && e <= 1e7 && t && (t.length <= 80 || letters(t) <= 80)) out.push(Word(s, e, t));
  }
  return out.sort((a, b) => a.s - b.s);
}
export const wordsJSON = (words) => ({ words: words.map((w) => ({ s: w.s, e: w.e, t: w.t })) });
