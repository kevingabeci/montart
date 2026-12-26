// The words over the picture: added texts and captions.
import { CAPTION_LOOKS, TEXT_LOOKS, captionCues } from '../core/words.js';

const FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
/** The Mac's letters are this high above and below the line, as shares of their size; other fonts are set on the same lines. */
const UP = 0.952, DOWN = 0.241;
const cutter = new Intl.Segmenter('en', { granularity: 'grapheme' });
export const letters = s => Array.from(cutter.segment(s), x => x.segment);
const makeCanvas = (w, h) => typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });

let ruler = null;
/** How wide a line is. Without a canvas, as in a plain test, it is told from the letters. */
function widthOf(text, font, weight) {
  if (typeof OffscreenCanvas === 'undefined') { let w = 0; for (const c of text) w += /[ilj.,:;'!| ]/.test(c) ? 0.27 : /[mwMW]/.test(c) ? 0.85 : /[A-Z0-9]/.test(c) ? 0.64 : 0.54; return w * font * (weight >= 700 ? 1.05 : 1); }
  ruler ??= new OffscreenCanvas(8, 8).getContext('2d');
  ruler.font = `${weight} ${font}px ${FONT}`;
  return ruler.measureText(text).width;
}
const weightOf = w => w >= 900 ? 900 : w >= 800 ? 800 : w >= 700 ? 700 : w >= 600 ? 600 : 400;

/** Breaks a text into lines no wider than `room`. `start` is where in the text a line begins. Spaces at a line's end take no room. */
function wrap(text, font, weight, room) {
  const out = [], put = (s, start) => { const t = s.replace(/[ \t]+$/, ''); out.push({ text: t, start, width: widthOf(t, font, weight) }); };
  let base = 0;
  for (const part of text.split(/(\r\n|[\n\r\u2028\u2029])/)) {
    if (/^(\r\n|[\n\r\u2028\u2029])$/.test(part)) { base += part.length; continue; }
    let line = '', from = 0, at = 0;
    for (const piece of part.match(/[^\s-]*(?:-+|\s+)|[^\s-]+/g) ?? []) {
      if (line && widthOf((line + piece).trimEnd(), font, weight) > room) { put(line, base + from); from = at; line = ''; }
      if (!line && widthOf(piece.trimEnd(), font, weight) > room) {
        // A word wider than the picture is broken inside.
        for (const c of letters(piece)) { if (line && widthOf(line + c, font, weight) > room) { put(line, base + from); from = at; line = ''; } line += c; at += c.length; }
      } else { line += piece; at += piece.length; }
    }
    put(line, base + from);
    base += part.length;
  }
  return out;
}

/** How large the captions are and how far down they stand, after the person's own changes. */
export function captionPlace(edit) {
  const c = edit.captions, l = CAPTION_LOOKS[c.style] ?? CAPTION_LOOKS.phrase;
  return { share: l.size * (c.size ?? 1), y: c.y ?? l.y };
}
const cuesOf = (edit, words) => typeof edit.captionCues === 'function' ? edit.captionCues(words) : captionCues(edit, words);

/**
 * Added text and captions, drawn with the system font. Sizes are shares of the picture's short side.
 * `image` gives what to lay over the film at a frame, from the back to the front: [{ canvas, key, x, y, w, h, alpha, scale, about, down }].
 */
export class Overlay {
  constructor(edit, words, size) {
    this.edit = edit; this.size = size; this.cache = new Map();
    this.cues = cuesOf(edit, words ?? {});
    this.texts = edit.texts.map(t => [t, edit.anchorAt(t.clip, t.f)]).filter(x => x[1] != null);
  }
  /** True while some text is meant to stand behind the person. */
  hasBehind(f) { return this.texts.some(([t, at]) => t.behind && f >= at && f < at + t.dur); }

  /** `behind` picks the texts that stand behind the person; captions are always in front. */
  image(f, behind = false) {
    const out = [], { size, edit } = this;
    const add = (item, alpha = 1, scale = 1, drop = 0) => {
      const i = this.drawn(item);
      if (i && alpha > 0) out.push({ ...i, alpha, scale, about: [item.x * size.width, item.y * size.height], down: drop * size.height });
    };
    for (const [t, at] of this.texts) {
      if (!!t.behind !== behind || f < at || f >= at + t.dur) continue;
      const l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS.title;
      const item = { text: t.text, x: t.x, y: t.y, share: l.size * (t.size ?? 1), weight: l.weight, boxed: l.boxed, color: t.color ?? null, typed: null };
      if (!t.move) { add(item); continue; }
      // In over a third of a second, out over a quarter, never more than half of a short text.
      const inside = f - at, left = t.dur - (f - at);
      const a = Math.min(1, (inside + 1) / Math.max(1, Math.min(edit.fps * 0.33, t.dur / 2))), b = Math.min(1, left / Math.max(1, Math.min(edit.fps * 0.25, t.dur / 2)));
      const ease = 1 - (1 - a) ** 3;
      switch (t.move) {
        case 'pop': add(item, Math.min(1, a * 2) * b, a < 1 ? 0.6 + 0.4 * (1 + 2.7 * (a - 1) ** 3 + 1.7 * (a - 1) ** 2) : 1); break;
        case 'rise': add(item, ease * b, 1, 0.05 * (1 - ease)); break;
        case 'type': {
          const n = letters(t.text).length;
          item.typed = Math.min(n, Math.ceil(n * (inside + 1) / Math.max(1, Math.min(n * edit.fps / 24, t.dur * 0.6))));
          add(item, b); break;
        }
        default: add(item, ease * b);
      }
    }
    const c = behind ? null : this.cues.find(c => f >= c.at && f < c.end), l = CAPTION_LOOKS[edit.captions.style];
    if (c && l) {
      const place = captionPlace(edit), caps = edit.captions.caps ?? l.caps ?? false;
      if (!l.follow) { add({ text: caps ? c.text.toUpperCase() : c.text, x: 0.5, y: place.y, share: place.share, weight: l.weight, boxed: l.boxed, color: edit.captions.color ?? null, typed: null }); return out; }
      const now = Math.max(0, c.parts.findLastIndex(p => f >= p.at));
      // The line jumps up a little as it comes in.
      const k = Math.min(1, (f - c.at + 1) / Math.max(1, edit.fps * 0.12)), spring = l.lined ? 0.86 + 0.14 * (1 - (1 - k) ** 3) : 1;
      const i = this.followed(c.parts.map(p => caps ? p.text.toUpperCase() : p.text), now, l.follow, l, place);
      if (i) out.push({ ...i, alpha: 1, scale: spring, about: [size.width / 2, place.y * size.height], down: 0 });
    }
    return out;
  }

  #kept(key, make) {
    let i = this.cache.get(key);
    if (i) { this.cache.delete(key); this.cache.set(key, i); return i; }
    i = make();
    if (i) { i.key = key; this.cache.set(key, i); if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value); }
    return i;
  }
  /** A canvas around a place in the film, with room for shadows, no larger than the film. */
  #sheet(x, y, w, h, font) {
    const pad = font * 0.8 + 2, x0 = Math.max(0, Math.floor(x - pad)), y0 = Math.max(0, Math.floor(y - pad));
    const x1 = Math.min(Math.floor(this.size.width), Math.ceil(x + w + pad)), y1 = Math.min(Math.floor(this.size.height), Math.ceil(y + h + pad));
    if (x1 <= x0 || y1 <= y0) return null;
    const canvas = makeCanvas(x1 - x0, y1 - y0), ctx = canvas.getContext('2d');
    ctx.translate(-x0, -y0);
    return { canvas, ctx, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  drawn(item) {
    return this.#kept(JSON.stringify(item), () => {
      const l = Overlay.laid(item.text, item.share, item.weight, item.boxed, this.size);
      const s = this.#sheet(item.x * this.size.width - l.size.width / 2, item.y * this.size.height - l.size.height / 2, l.size.width, l.size.height, l.font);
      if (!s) return null;
      Overlay.draw(s.ctx, item.text, item, this.size);
      return { canvas: s.canvas, x: s.x, y: s.y, w: s.w, h: s.h };
    });
  }
  /** A caption whose spoken word stands out. */
  followed(words, now, follow, look, place) {
    return this.#kept(JSON.stringify([words, now, follow]), () => {
      const { size } = this, text = words.join(' '), l = Overlay.laid(text, place.share, look.weight, false, size), font = l.font;
      const color = this.edit.captions.color ?? (follow === 'box' ? '#ff6a5c' : '#ffd84d');
      const start = words.slice(0, now).reduce((n, w) => n + w.length + 1, 0), end = start + (words[now] ?? '').length;
      const top = place.y * size.height - l.height / 2, s = this.#sheet(size.width / 2 - l.size.width / 2, top, l.size.width, l.height, font);
      if (!s) return null;
      const { ctx } = s;
      // Each line in pieces: before the word being said, the word, and after it.
      const pieces = l.lines.flatMap((line, i) => {
        const x = size.width / 2 - line.width / 2, y = top + i * l.step, a = Math.max(0, Math.min(line.text.length, start - line.start)), b = Math.max(0, Math.min(line.text.length, end - line.start));
        return [[0, a, false], [a, b, true], [b, line.text.length, false]].filter(p => p[1] > p[0]).map(([p, q, said]) => ({ text: line.text.slice(p, q), x: x + widthOf(line.text.slice(0, p), font, l.weight), y, w: widthOf(line.text.slice(0, q), font, l.weight) - widthOf(line.text.slice(0, p), font, l.weight), said }));
      });
      setFont(ctx, font, l.weight);
      if (follow === 'box') {
        ctx.fillStyle = color;
        for (const p of pieces) if (p.said) { ctx.beginPath(); ctx.roundRect(p.x - font * 0.16, p.y - font * 0.02, p.w + font * 0.32, l.step + font * 0.04, font * 0.2); ctx.fill(); }
      }
      shadow(ctx, font);
      // A dark outline first, wide enough to read on any picture, then the letters over it.
      if (look.lined) { ctx.lineJoin = 'round'; ctx.lineWidth = font * 0.22; ctx.strokeStyle = '#000'; for (const p of pieces) ctx.strokeText(p.text, p.x, p.y + UP * font); }
      for (const p of pieces) {
        ctx.fillStyle = follow === 'color' && p.said ? color : follow === 'light' && !p.said ? 'rgba(255,255,255,0.55)' : '#fff';
        ctx.fillText(p.text, p.x, p.y + UP * font);
      }
      return { canvas: s.canvas, x: s.x, y: s.y, w: s.w, h: s.h };
    });
  }

  /** The words ready to draw, the font size, and how much room they take. The editor's drag box uses the same numbers. */
  static laid(text, share, weight, boxed, size) {
    const font = Math.min(size.width, size.height) * share, w = weightOf(weight), step = (UP + DOWN) * font;
    const lines = wrap(text, font, w, size.width * 0.9), height = lines.length * step;
    return { words: text, lines, font, weight: w, boxed, step, height, size: { width: Math.ceil(Math.max(0, ...lines.map(l => l.width))), height: Math.ceil(height) } };
  }
  static draw(ctx, text, { x, y, share, weight, boxed, color = null, typed = null }, size) {
    const l = Overlay.laid(text, share, weight, boxed, size), font = l.font, bw = l.size.width, bh = l.size.height;
    const left = x * size.width - bw / 2, top = y * size.height - bh / 2;
    ctx.save();
    if (boxed) { ctx.fillStyle = 'rgba(0,0,0,0.72)'; ctx.beginPath(); ctx.roundRect(left - font * 0.4, top - font * 0.2, bw + font * 0.8, bh + font * 0.4, font * 0.22); ctx.fill(); }
    else shadow(ctx, font);
    setFont(ctx, font, l.weight);
    ctx.fillStyle = color ?? '#fff';
    // Letters still to come keep their place but are not seen.
    const until = typed == null ? Infinity : letters(text).slice(0, typed).join('').length;
    l.lines.forEach((line, i) => { const seen = line.text.slice(0, Math.max(0, until - line.start)); if (seen) ctx.fillText(seen, x * size.width - line.width / 2, top + i * l.step + UP * font); });
    ctx.restore();
  }
}
function setFont(ctx, font, weight) { ctx.font = `${weight} ${font}px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; }
function shadow(ctx, font) { ctx.shadowColor = 'rgba(0,0,0,0.85)'; ctx.shadowBlur = font * 0.18; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = font * 0.05; }
