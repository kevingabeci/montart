// Words of the edited film, cutting by words, pauses and captions. A port of Words.swift.
// Swift's `edit.words(all)`, `edit.exactWords(all)` and `edit.captionCues(all)` are methods of Edit here too.
import { jsRound } from "./edl.js";
import { get } from "./json.js";
import { letters } from "./text.js";

// Plain objects, so they pass through the bridge as they are; `new` may be left out.
export function Word(s, e, t) { return { s, e, t }; }
export function ExactWord(key, at, end, t, s, e) { return { key, at, end, t, s, e }; }

/** `follow` is how the word being said stands out: its colour changes, a box slides under it, or it lights up while the others wait. */
export const CAPTION_LOOKS = {
  word: { name: "One Word", size: 0.075, weight: 800, boxed: false, y: 0.82, maxWords: 1, maxChars: 24, follow: null, caps: false, lined: false },
  phrase: { name: "Phrase", size: 0.050, weight: 600, boxed: true, y: 0.87, maxWords: 6, maxChars: 38, follow: null, caps: false, lined: false },
  plain: { name: "Plain", size: 0.042, weight: 400, boxed: false, y: 0.9, maxWords: 14, maxChars: 88, follow: null, caps: false, lined: false },
  pop: { name: "Pop", size: 0.078, weight: 900, boxed: false, y: 0.74, maxWords: 3, maxChars: 18, follow: "color", caps: true, lined: true },
  karaoke: { name: "Karaoke", size: 0.060, weight: 800, boxed: false, y: 0.78, maxWords: 5, maxChars: 28, follow: "box", caps: false, lined: false },
  glow: { name: "Glow", size: 0.056, weight: 700, boxed: false, y: 0.82, maxWords: 7, maxChars: 36, follow: "light", caps: false, lined: false },
};
export const TEXT_LOOKS = {
  title: { name: "Title", size: 0.075, weight: 700, boxed: false },
  label: { name: "Label", size: 0.040, weight: 600, boxed: true },
  plain: { name: "Plain", size: 0.045, weight: 400, boxed: false },
};

/** A word is kept when its middle is kept. `words` are in source seconds, by version. Gives [{ key, clip, at, end, t }]. */
export function wordsOf(edit, words) {
  const out = [], fps = edit.fps, fixes = edit.captions.fixes;
  for (const p of edit.placed) {
    const c = p.clip, sp = c.rate;
    (get(words, c.src) ?? []).forEach((w, i) => {
      const a = w.s * fps, b = w.e * fps, mid = (a + b) / 2;
      if (mid < c.inF || mid >= c.out) return;
      const key = `${c.src}:${i}`;
      out.push({ key, clip: c.id, at: Math.max(p.at, jsRound(p.at + (a - c.inF) / sp)), end: Math.min(p.end, jsRound(p.at + (b - c.inF) / sp)), t: get(fixes, key) ?? w.t });
    });
  }
  return out;
}

/** Where each kept word really starts and ends, in fractions of an edited frame. */
export function exactWords(edit, all) {
  const at = new Map(edit.placed.map((p) => [p.clip.id, p])), fps = edit.fps;
  return wordsOf(edit, all).map((w) => {
    // The version name may itself hold a colon, so the word number is what follows the last one.
    const colon = w.key.lastIndexOf(":"), o = all[w.key.slice(0, colon)][Number(w.key.slice(colon + 1))], p = at.get(w.clip), sp = p.clip.rate;
    return ExactWord(w.key, w.at, w.end, w.t, Math.max(p.at, p.at + (o.s * fps - p.clip.inF) / sp), Math.min(p.end, p.at + (o.e * fps - p.clip.inF) / sp));
  });
}

/** [{ at, end, text, parts: [{ at, text }] }]; `parts` has the first frame of each word, for the styles that follow the voice. */
export function captionCues(edit, all) {
  const look = get(CAPTION_LOOKS, edit.captions.style), cues = [], fps = edit.fps;
  if (!edit.captions.on || !look) return [];
  for (const w of wordsOf(edit, all)) {
    const cur = cues.at(-1), part = { at: w.at, text: w.t };
    if (!cur || cur.parts.length >= look.maxWords || cur.text.length + 1 + w.t.length > look.maxChars || w.at - cur.end > 0.4 * fps || /[.!?]$/.test(cur.text)) {
      cues.push({ at: w.at, end: w.end, text: w.t, parts: [part] });
    } else { cur.end = w.end; cur.text += ` ${w.t}`; cur.parts.push(part); }
  }
  return cues.map((c, i) => {
    const next = cues[i + 1]?.at;
    return { ...c, end: next !== undefined && next - c.end <= 0.4 * fps ? next : jsRound(c.end + 0.25 * fps) };
  });
}

function quiet(a, b, pad, left) {
  const lo = Math.ceil(a - 1e-6), hi = Math.floor(b + 1e-6);
  if (lo > hi) return jsRound((a + b) / 2);
  return left ? Math.min(lo + pad, Math.floor((lo + hi) / 2)) : Math.max(hi - pad, Math.ceil((lo + hi) / 2));
}

/** The stretch to remove so that words i through j are gone, as { from, to }. */
export function cutFor(list, i, j, fps, length) {
  const pad = jsRound(0.12 * fps), hold = (x) => Math.min(Math.max(x, 0), length);
  const from = i > 0 ? quiet(list[i - 1].e, list[i].s, pad, true) : Math.max(0, Math.floor(list[0].s) - pad);
  const to = j < list.length - 1 ? quiet(list[j].e, list[j + 1].s, pad, false) : Math.min(length, Math.ceil(list[j].e) + pad);
  return { from: hold(from), to: hold(to) };
}

/** Pauses longer than `over` seconds, each cut down to about `keep` seconds: [{ i, id, len, from, to }]. */
export function pausesFor(list, fps, over, keep) {
  const out = [], k = jsRound(keep * fps), before = Math.ceil(k / 2);
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1], b = list[i], len = b.s - a.e;
    if (len <= over * fps) continue;
    const from = Math.ceil(a.e) + before, to = Math.floor(b.s) - (k - before);
    if (to - from >= 2) out.push({ i, id: `${a.key}>${b.key}`, len, from, to });
  }
  return out;
}

const FILLERS = new Set(["um", "umm", "uhm", "uh", "uhh", "er", "erm", "hmm", "mm", "mhm", "ah", "eh"]);
const STUMBLES = new Set(["i", "the", "a", "and", "but", "so", "to", "we", "it", "of", "in", "my", "this"]);
/**
 * Words nobody misses: hesitations, and a start that is said again straight away ("I think the, I think the best").
 * Of a start said twice the first goes. A single doubled word goes only when it is one that is stumbled over.
 * Gives [{ from, to, text }].
 */
export function slipsFor(list, fps, length) {
  const plain = list.map((w) => w.t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}']/gu, "")), out = [];
  const add = (a, b) => {
    const c = cutFor(list, a, b, fps, length), from = Math.max(c.from, out.at(-1)?.to ?? 0);
    if (c.to > from) out.push({ from, to: c.to, text: list.slice(a, b + 1).map((w) => w.t).join(" ") });
  };
  let i = 0;
  while (i < list.length) {
    if (FILLERS.has(plain[i])) {
      let j = i;
      while (j + 1 < list.length && FILLERS.has(plain[j + 1])) j++;
      add(i, j); i = j + 1; continue;
    }
    let found = 0;
    for (let n = 8; n >= 2; n--) {
      if (i + n * 2 > list.length) continue;
      // Said again within three seconds; "bye bye, bye bye" and the like are too short to be a new start.
      const a = plain.slice(i, i + n);
      if (a.every((w, k) => w && w === plain[i + n + k]) && new Set(a).size > 1 && letters(a.join("")) >= 5 && list[i + n].s - list[i + n - 1].e < 3 * fps) { found = n; break; }
    }
    if (!found && i + 1 < list.length && plain[i] === plain[i + 1] && STUMBLES.has(plain[i])) found = 1;
    if (found) { add(i, i + found - 1); i += found; } else i++;
  }
  return out;
}
