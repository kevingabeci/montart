// A film before it exists: cards with what is said and what is drawn. An agent writes them, the person
// changes and approves them, Montart draws them. Everything is held to a range when it is read.
import { EditError } from "./edl.js";
import { array, bool, describe, double, get, isObject, string } from "./json.js";
import { prefix, trimSpaces } from "./text.js";

export const STORY_KINDS = ["text", "box", "circle", "line", "shape", "picture"];
export const STORY_MOVES = ["none", "fade", "pop", "rise", "left", "right", "grow", "type"];
export const STORY_JOINS = ["cut", "fade", "push", "wipe"];

// Cards and what is on them are plain objects, so they pass through the bridge as they are; `new` may be left out.
export function StoryItem(kind) {
  return {
    kind, x: 0.5, y: 0.5, w: 0.3, h: 0.3,   // centre and size, shares of the picture
    color: "#ffffff", text: "",
    size: 0.08,                             // letters, a share of the short side
    bold: true,
    round: 0,                               // corners of a box, 0 to 1
    stroke: 0,                              // 0 is filled; else line width, a share of the short side
    points: [],                             // corners of a line or shape, shares of the picture
    file: "",                               // a picture's name, such as p1
    at: 0,                                  // seconds after the card starts
    move: "fade",
    dx: 0, dy: 0, turn: 0,                  // slow drift and turn over the card
    count: null,                            // {n} in the text counts from 0 to this
  };
}
/** A sound effect on a card, described in words. `at` is seconds after the card starts. */
export function StorySound(text) { return { text, at: 0, seconds: 1, volume: 1 }; }
/** `hold` is seconds; null is as long as the words need. */
export function StoryCard(id) { return { id, say: "", hold: null, back: ["#111113"], join: "cut", items: [], sounds: [] }; }

export class Story {
  static george = "JBFqnCBsd6RMkjVDRZzb";
  /** An ElevenLabs voice by its id, or "mac" for the computer's own; the word stays "mac" here too, so that drafts open on both. */
  static speaker(s) { return s === "mac" || /^[A-Za-z0-9]{10,40}$/.test(s); }

  constructor(j) {
    const s = string(get(j, "speaker"));
    this.title = prefix(string(get(j, "title")) ?? "New Video", 80);
    this.tall = bool(get(j, "tall")) ?? false;
    this.voice = bool(get(j, "voice")) ?? true;
    this.speaker = s !== undefined && Story.speaker(s) ? s : Story.george;
    this.effects = bool(get(j, "effects")) ?? true;
    /** What the music should be like, in words. Empty is no music. */
    this.music = Story.line(string(get(j, "music")) ?? "", 600);
    this.cards = Story.cards(get(j, "cards") ?? []);
  }
  static fromJSON(j) { return new Story(j); }
  /** A copy that may be changed, as assigning to a `var` in Swift. */
  copy() { return Object.assign(new Story(), structuredClone({ ...this })); }
  get size() { return this.tall ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 }; }

  static line(s, most) { return prefix(trimSpaces(s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ")), most); }

  static cards(j) {
    const list = array(j) ?? [], out = [];
    if (list.length > 80) throw new EditError("a story can have at most 80 cards");
    list.forEach((c, i) => {
      if (!isObject(c)) throw new EditError(`card ${i + 1} is not a card`);
      const bad = (s) => new EditError(`card ${i + 1}: ${s}`);
      const num = (v, name, lo, hi, rest) => {
        if (v === undefined || v === null) return rest;
        if (typeof v === "number" && v >= lo && v <= hi) return v + 0;
        throw bad(`${name} must be from ${describe(lo)} to ${describe(hi)}`);
      };
      const pick = (v, name, from, rest) => {
        if (v === undefined || v === null) return rest;
        if (from.includes(v)) return v;
        throw bad(`${name} must be one of ${from.join(", ")}`);
      };
      const colour = (v, rest) => {
        if (v === undefined || v === null) return rest;
        if (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v)) return v;
        throw bad("a colour is written like #ff6a5c");
      };
      const k = StoryCard(""), id = get(c, "id"), back = get(c, "back");
      if (typeof id === "string" && /^a[0-9]{1,6}$/.test(id) && !out.some((x) => x.id === id)) k.id = id;
      k.say = string(get(c, "say")) ?? "";
      if (k.say.length > 1200 && [...k.say].length > 1200) throw bad("say at most 1200 letters");
      k.hold = num(get(c, "hold"), "hold", 0.5, 30, null);
      k.back = (array(back) ?? (back === undefined ? [] : [back])).slice(0, 2).map((v) => colour(v, "#111113"));
      if (!k.back.length) k.back = ["#111113"];
      k.join = pick(get(c, "join"), "join", STORY_JOINS, "cut");
      const items = array(get(c, "items")) ?? [];
      if (items.length > 60) throw bad("at most 60 things on one card");
      k.items = items.map((o) => {
        const v = (n) => get(o, n), t = StoryItem(pick(v("kind"), "kind", STORY_KINDS, "text")), drawn = t.kind === "line" || t.kind === "shape";
        t.x = num(v("x"), "x", -1, 2, 0.5); t.y = num(v("y"), "y", -1, 2, 0.5);
        t.w = num(v("w"), "w", 0, 3, t.kind === "text" ? 0.86 : 0.3); t.h = num(v("h"), "h", 0, 3, 0.3);
        t.color = colour(v("color"), "#ffffff");
        t.text = prefix(string(v("text")) ?? "", 400);
        if (t.kind === "text" && !t.text) throw bad("a text needs words");
        t.size = num(v("size"), "size", 0.015, 0.8, 0.08);
        t.bold = bool(v("bold")) ?? true;
        t.round = num(v("round"), "round", 0, 1, 0);
        t.stroke = num(v("stroke"), "stroke", 0, 0.2, t.kind === "line" ? 0.008 : 0);
        t.points = (array(v("points")) ?? []).slice(0, 200).map((p) => (array(p) ?? []).filter((n) => double(n) !== undefined));
        if (drawn && (t.points.length < 2 || !t.points.every((p) => p.length === 2 && p.every((n) => Math.abs(n) <= 3)))) throw bad(`a ${t.kind} needs points such as [[0.1,0.5],[0.9,0.5]]`);
        t.file = prefix(string(v("file")) ?? "", 10);
        t.at = num(v("at"), "at", 0, 60, 0);
        t.move = pick(v("move"), "move", STORY_MOVES, "fade");
        t.dx = num(v("dx"), "dx", -2, 2, 0); t.dy = num(v("dy"), "dy", -2, 2, 0); t.turn = num(v("turn"), "turn", -720, 720, 0);
        t.count = num(v("count"), "count", -1e12, 1e12, null);
        return t;
      });
      const heard = array(get(c, "sounds")) ?? [];
      if (heard.length > 6) throw bad("at most 6 sound effects on one card");
      k.sounds = heard.map((o) => {
        const s = StorySound(Story.line(string(get(o, "text")) ?? "", 200));
        if (!s.text) throw bad("a sound effect needs a description");
        s.at = num(get(o, "at"), "at", 0, 60, 0); s.seconds = num(get(o, "seconds"), "seconds", 0.5, 10, 1); s.volume = num(get(o, "volume"), "volume", 0, 1, 1);
        return s;
      });
      out.push(k);
    });
    let next = Math.max(0, ...out.map((c) => Number(c.id.slice(1)))) + 1;
    for (const c of out) if (!c.id) c.id = `a${next++}`;
    return out;
  }

  get json() {
    return {
      title: this.title, tall: this.tall, voice: this.voice, speaker: this.speaker, effects: this.effects, music: this.music,
      cards: this.cards.map((c) => {
        const o = { id: c.id, say: c.say, back: [...c.back], join: c.join };
        if (c.hold !== null) o.hold = c.hold;
        o.items = c.items.map((t) => {
          const i = { kind: t.kind };
          if (t.kind === "line" || t.kind === "shape") i.points = t.points.map((p) => [...p]);
          else { i.x = t.x; i.y = t.y; i.w = t.w; if (t.kind !== "text") i.h = t.h; }
          if (t.kind === "text") { i.text = t.text; i.size = t.size; i.bold = t.bold; }
          if (t.kind === "picture") i.file = t.file; else i.color = t.color;
          if (t.round !== 0) i.round = t.round;
          if (t.stroke !== 0) i.stroke = t.stroke;
          i.at = t.at; i.move = t.move;
          for (const k of ["dx", "dy", "turn"]) if (t[k] !== 0) i[k] = t[k];
          if (t.count !== null) i.count = t.count;
          return i;
        });
        if (c.sounds.length) o.sounds = c.sounds.map((s) => ({ text: s.text, at: s.at, seconds: s.seconds, volume: s.volume }));
        return o;
      }),
    };
  }
  toJSON() { return this.json; }
}
