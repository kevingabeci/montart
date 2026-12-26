// Sets words: their size, their lines, and each letter on its way in.
//
// A letter is { char, glyph (the same), font, stretch, size, x, y, width, word, line, index, color }: `char` is drawn with `font` (a canvas font) from its left
// edge x on the baseline y. A page is not given the glyphs of a font, so a letter is a character as a reader sees one; in scripts
// whose letters join, such as Arabic, it is a whole word.
import { number, words, flag } from './parts.js';

// Fonts of a Mac, and what stands nearest to them on a PC. A name is tried first as it is.
const FAMILIES = {
  sans: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  mono: '"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace',
  round: '"SF Pro Rounded", ui-rounded, "Arial Rounded MT Bold", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  serif: '"New York", ui-serif, "Sitka Display", Cambria, Georgia, serif',
};
const NEAR = [
  [/^avenir ?next ?condensed/i, 'Bahnschrift', 'condensed'], [/^din ?condensed/i, 'Bahnschrift', 'condensed'], [/^din( ?alternate)?/i, 'Bahnschrift', 'normal'],
  [/^avenir/i, '"Segoe UI Variable Display", "Segoe UI"', 'normal'], [/^helvetica ?neue/i, '"Helvetica Neue", Arial', 'normal'], [/^helvetica/i, 'Helvetica, Arial', 'normal'],
  [/^(sf|san francisco)/i, '"Segoe UI Variable Display", "Segoe UI"', 'normal'], [/^didot/i, '"Bodoni MT", "Sitka Banner", Georgia', 'normal'], [/^bodoni/i, '"Bodoni MT", "Sitka Banner", Georgia', 'normal'],
  [/^baskerville/i, '"Baskerville Old Face", "Palatino Linotype", Georgia', 'normal'], [/^(hoefler|new york|charter|iowan|palatino)/i, '"Palatino Linotype", Georgia', 'normal'], [/^futura/i, '"Century Gothic", "Segoe UI"', 'normal'],
  [/^gill ?sans/i, '"Gill Sans MT", "Segoe UI"', 'normal'], [/^(menlo|monaco|sf ?mono|courier)/i, '"Cascadia Mono", Consolas', 'normal'], [/^american ?typewriter/i, 'Rockwell, "Courier New"', 'normal'],
  [/^(marker ?felt|chalkboard|bradley|noteworthy)/i, '"Segoe Print", "Comic Sans MS"', 'normal'], [/^impact/i, 'Impact', 'normal'],
];
const STYLES = [[/ultra ?light|extra ?light/i, 200], [/thin|hairline/i, 100], [/demi ?bold|semi ?bold|demi/i, 600], [/extra ?bold|ultra ?bold|heavy/i, 800], [/black|ultra/i, 900], [/bold/i, 700], [/medium/i, 500], [/light/i, 300], [/regular|roman|book/i, 400]];

const real = (v) => typeof v === 'number' && Number.isFinite(v);
let probe = null, installed = new Map();
const pen = () => (probe ??= new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true }));
/** Whether the computer has a font of that name: a fallback would give both widths. */
function here(name) {
  if (installed.has(name)) return installed.get(name);
  const c = pen(), s = 'mmmWWiil10&g', wide = (f) => { c.font = f; return c.measureText(s).width; };
  c.letterSpacing = '0px'; c.fontStretch = 'normal';
  const yes = wide(`72px "${name}", monospace`) !== wide('72px monospace') || wide(`72px "${name}", serif`) !== wide('72px serif');
  installed.set(name, yes);
  return yes;
}

export const Type = {
  /** { css, stretch, size, ascender, descender, capHeight }: descender counts down from the line, so it is below zero as on the Mac. */
  font(o) {
    const size = number(o, 'size', 80, 1, 4000), n = number(o, 'weight', 700, 100, 900), name = words(o, 'font', 'sans');
    let weight = Math.min(900, Math.max(100, Math.round(n / 100) * 100)), family = FAMILIES[name], stretch = 'normal', italic = flag(o, 'italic');
    if (!family) {
      const clean = name.replace(/["\\;{}]/g, '').slice(0, 100), dash = clean.lastIndexOf('-'), style = dash > 0 ? clean.slice(dash + 1) : '', base = dash > 0 ? clean.slice(0, dash) : clean;
      // AvenirNext-Heavy names one weight of a family: it is used, whatever weight says.
      const spaced = base.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^DIN(?=[A-Z][a-z])/, 'DIN ');
      if (style) { const hit = STYLES.find(([r]) => r.test(style)); weight = hit ? hit[1] : 400; if (/italic|oblique/i.test(style)) italic = true; if (/condensed|narrow/i.test(style)) stretch = 'condensed'; }
      const near = NEAR.find(([r]) => r.test(spaced)), own = [clean, spaced].find((f) => here(f));
      if (!own && near?.[2] === 'condensed') stretch = 'condensed';
      family = `${own ? `"${own}", ` : ''}${near ? `${near[1]}, ` : ''}${FAMILIES.sans}`;
    }
    const css = `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`, key = `${css}|${stretch}`;
    let f = fonts.get(key);
    if (!f) {
      const c = pen(); set(c, css, stretch, 0);
      const m = c.measureText('H');
      f = { css, stretch, size, ascender: m.fontBoundingBoxAscent, descender: -m.fontBoundingBoxDescent, capHeight: m.actualBoundingBoxAscent };
      if (fonts.size > 500) fonts.clear();
      fonts.set(key, f);
    }
    return f;
  },

  /** Lines broken at `width`, with x from the left edge of the block and y down to each baseline. */
  set(s, o) {
    const f = Type.font(o), size = f.size, spacing = number(o, 'spacing', size > 60 ? -0.02 : 0, -0.5, 5) * size, wide = Type.wrap(o) ?? Infinity, c = pen();
    set(c, f.css, f.stretch, spacing);
    const measure = (t) => c.measureText(t).width;
    /** Its width without the gap after the last letter and without the blanks at its end. */
    const long = (t) => { const x = t.replace(/[ \t]+$/, ''); return x ? Math.max(0, measure(x) - spacing) : 0; };
    const lines = [];
    let at = 0;
    while (at < s.length && lines.length < 400) {
      // A line ends where the script says so, or where it is full.
      const stop = s.indexOf('\n', at), most = (stop < 0 ? s.length : stop) - at, n = Number.isFinite(wide) ? Math.min(most, fill(s.slice(at, at + most), Math.max(1, wide), long)) : most, t = s.slice(at, at + n);
      lines.push([t, long(t)]);
      at += n;
      if (s[at] === '\n') at += 1; else if (n === 0) at += 1;
    }
    const leading = number(o, 'leading', 1.12, 0.3, 5) * size, ascent = f.ascender, descent = -f.descender, width = lines.reduce((a, l) => Math.max(a, l[1]), 0), align = words(o, 'align', 'center');
    const out = { letters: [], size: { width, height: ascent + descent + leading * Math.max(0, lines.length - 1) }, words: 0, lines: lines.length, ascent, cap: f.capHeight };
    let word = 0, index = 0;
    lines.forEach(([t, w], i) => {
      const left = align === 'left' ? 0 : align === 'right' ? width - w : (width - w) / 2, rtl = RTL.test(t), whole = rtl ? measure(t) : 0;
      for (const [from, char] of pieces(t)) {
        if (/^[ \n\u00a0\t]+$/.test(char)) { word += 1; continue; }
        const own = measure(char), after = measure(t.slice(0, from + char.length));
        out.letters.push({ char, glyph: char, size, font: f.css, stretch: f.stretch, x: left + (rtl ? whole - after : after - own), y: ascent + leading * i, width: own - spacing, word, line: i, index, color: null });
        index += 1;
      }
      word += 1;
    });
    // Words counted without the gaps.
    const seen = new Map();
    for (const l of out.letters) { if (!seen.has(l.word)) seen.set(l.word, seen.size); l.word = seen.get(l.word); }
    out.words = seen.size;
    return out;
  },
  /** Where lines break. `width` says it too, as long as it is not the thickness of an outline. */
  wrap(o) { const v = o?.wrap !== undefined ? o.wrap : o?.stroke !== undefined && o.stroke !== null ? undefined : o?.width; return real(v) && v > 0 ? v : null; },
  box(s, o) { return Type.set(s, o).size; },
  /** Makes a canvas ready to draw a letter by itself. */
  use(c, l) { set(c, l.font, l.stretch, 0); },

  /** How a letter stands while it comes in. `k` is 0 when not yet there and 1 when settled. */
  arriving(how, k, size, index) {
    const out = 1 - (1 - k) ** 4, back = 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2, s = state();
    switch (how) {
      case 'fade': s.alpha = k; break;
      case 'rise': s.dy = (1 - out) * size * 0.9; s.alpha = Math.min(1, k * 2.5); break;
      case 'drop': s.dy = -(1 - out) * size * 0.9; s.alpha = Math.min(1, k * 2.5); break;
      case 'pop': s.scale = Math.max(0, back); s.alpha = Math.min(1, k * 4); break;
      case 'zoom': s.scale = 1 + (1 - out) * 1.6; s.alpha = Math.min(1, k * 2); break;
      case 'spin': s.turn = (1 - out) * -90; s.scale = out; s.alpha = Math.min(1, k * 2); break;
      case 'slide': s.dx = -(1 - out) * size * 1.2; s.alpha = Math.min(1, k * 2); break;
      case 'flip': s.stretch = Math.max(0.001, out); s.alpha = Math.min(1, k * 3); break;
      case 'type': s.alpha = k > 0 ? 1 : 0; break;
      case 'scatter': s.dx = (1 - out) * Math.sin(index * 12.9) * size * 3; s.dy = (1 - out) * Math.cos(index * 78.2) * size * 3; s.turn = (1 - out) * Math.sin(index * 4.1) * 180; s.alpha = Math.min(1, k * 2); break;
      default: s.alpha = k > 0 ? 1 : 0;
    }
    return s;
  },
  state: () => state(),
};
const fonts = new Map();
const state = () => ({ dx: 0, dy: 0, scale: 1, turn: 0, alpha: 1, stretch: 1 });
function set(c, css, stretch, spacing) {
  if (c.font !== css) c.font = css;
  if (c.fontStretch !== stretch) c.fontStretch = stretch;
  const s = `${spacing}px`;
  if (c.letterSpacing !== s) c.letterSpacing = s;
  if (c.fontKerning !== 'normal') c.fontKerning = 'normal';
}

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/, JOINED = /[\u0600-\u08ff\u0900-\u0dff\u0f00-\u109f\u1780-\u17ff\ufb50-\ufdff\ufe70-\ufeff]/;
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }), wordly = new Intl.Segmenter(undefined, { granularity: 'word' });
/** [where, what] for each letter; letters that join stay together as a word. */
function pieces(t) {
  if (JOINED.test(t)) return [...t.matchAll(/[ \u00a0\t]+|[^ \u00a0\t]+/g)].map((m) => [m.index, m[0]]);
  return [...letters.segment(t)].map((g) => [g.index, g.segment]);
}
/** How many characters go into a line that is `wide`. Breaks between words, or inside one that is too long by itself. */
function fill(t, wide, long) {
  if (!t.length || long(t) <= wide) return t.length;
  const stops = [];
  for (const m of t.matchAll(/[ \t]+|-(?=\S)/g)) stops.push(m.index + m[0].length);
  // Chinese, Japanese and Thai have no blanks between words.
  if (/[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(t)) for (const w of wordly.segment(t)) if (w.index > 0) stops.push(w.index);
  stops.sort((a, b) => a - b);
  let best = 0;
  for (const n of stops) { if (long(t.slice(0, n)) <= wide) best = n; else break; }
  if (best > 0) return best;
  let n = 0;
  for (const g of letters.segment(t)) { const e = g.index + g.segment.length; if (n > 0 && long(t.slice(0, e)) > wide) break; n = e; }
  return n;
}
