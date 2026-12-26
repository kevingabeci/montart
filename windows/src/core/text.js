// The few places where Swift counts and trims text differently from JavaScript.

const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
/** How many letters a person sees, as Swift's `count`. */
export function letters(s) { let n = 0; for (const _ of seg.segment(s)) n++; return n; }
/** The first `n` letters a person sees, as Swift's `prefix`. */
export function prefix(s, n) {
  if (s.length <= n) return s;
  let k = 0;
  for (const g of seg.segment(s)) if (k++ === n) return s.slice(0, g.index);
  return s;
}
/** Without spaces and tabs at the ends (CharacterSet.whitespaces). */
export const trimSpaces = (s) => s.replace(/^[\t\p{Zs}\u200b]+/u, "").replace(/[\t\p{Zs}\u200b]+$/u, "");
/** Without spaces and line ends at the ends (CharacterSet.whitespacesAndNewlines). */
export const trimAll = (s) => s.replace(/^[\t-\r\u0085\u2028\u2029\p{Zs}\u200b]+/u, "").replace(/[\t-\r\u0085\u2028\u2029\p{Zs}\u200b]+$/u, "");
export const capital = (s) => s.slice(0, 1).toUpperCase() + s.slice(1);
/** Swift's rounded(): halves go away from zero. */
export const away = (x) => (x < 0 ? -Math.round(-x) : Math.round(x)) + 0;
/** A moment as the files have it: 2026-01-01T00:00:00Z. */
export const stamp = (date = new Date()) => date.toISOString().slice(0, 19) + "Z";
