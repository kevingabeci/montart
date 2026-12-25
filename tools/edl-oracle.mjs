// Test helper: runs the web version's edit rules on the cases Swift sends, so the two can be compared.
// Usage: node edl-oracle.mjs <path to kg-review/public> < cases.json
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const load = (f) => import(pathToFileURL(path.join(process.argv[2], f)));
const { apply, fresh, placed, total, gainAt, toSource, wordsOf, LAYERS } = await load("edl.js");
const { captionCues } = await load("textstyle.js");
// words.js imports page helpers, so only its two pure functions are lifted out of it.
const src = readFileSync(path.join(process.argv[2], "words.js"), "utf8");
const pure = src.slice(src.indexOf("export function exactWords"), src.indexOf("export class Words")).replaceAll("export function", "function");
const { exactWords, cutFor, pausesFor } = new Function("placed", "wordsOf", "clamp", "PAD", `${pure}; return { exactWords, cutFor, pausesFor };`)(
  placed, wordsOf, (v, a, b) => Math.min(b, Math.max(a, v)), 0.12);

const cases = JSON.parse(readFileSync(0, "utf8"));
const out = cases.map(({ fps, frames, words, ops }) => {
  let e = fresh("v1", fps, frames);
  return ops.map(({ op, by }) => {
    let res;
    try { const r = apply(e, op, by); e = r.edit; res = { label: r.label }; } catch (x) { res = { error: x.message }; }
    const T = total(e), samples = [0, 1, Math.floor(T / 3), Math.floor(T / 2), T - 1];
    const list = exactWords(e, words);
    return { ...res, edit: e, total: T,
      gains: LAYERS.map((l) => samples.map((f) => { const g = gainAt(e, l, f); return Number.isFinite(g) ? g : null; })),
      source: samples.map((f) => toSource(e, f).f),
      cues: captionCues(e, words),
      pauses: pausesFor(list, fps, 0.5, 0.2).map((p) => [p.i, p.from, p.to]),
      cut: list.length > 3 ? cutFor(list, 1, 2, fps, T) : null };
  });
});
process.stdout.write(JSON.stringify(out));
