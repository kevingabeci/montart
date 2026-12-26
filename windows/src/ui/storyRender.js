// Draws story cards, speaks their words and makes the film of them, on this PC only.
import { EditError } from '../core/edl.js';
import { away, prefix } from '../core/text.js';
import { Mix } from './mix.js';

const RATE = 48000;
/** The Mac's letters are this high above and below the line, as shares of their size; other fonts are set on the same lines. */
const UP = 0.952, DOWN = 0.241, LEADING = 0.95;
const FONT = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
const cutter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = s => Array.from(cutter.segment(s), x => x.segment);

/** Sound at 48 kHz and when each word of it is said. */
export class Spoken {
  constructor(samples = new Float32Array(0), words = []) { this.samples = samples; this.words = words; }
  get seconds() { return this.samples.length / RATE; }
}

let ruler = null;
function measurer() { return ruler ??= new OffscreenCanvas(8, 8).getContext('2d'); }

/** Breaks a text into lines no wider than `width`; each knows where in the text it starts, counted in letters. */
function lines(ctx, text, width) {
  const out = [];
  let at = 0;
  for (const part of text.split(/\r\n|[\n\r\u2028\u2029]/)) {
    const letters = graphemes(part);
    let from = 0;
    if (!letters.length) out.push({ text: '', from: at, width: 0 });
    while (from < letters.length) {
      // As many whole words as fit; a word wider than the line is broken inside.
      let end = from, broke = -1;
      let so = '';
      while (end < letters.length) {
        const next = so + letters[end];
        if (/^\s+$/.test(letters[end])) broke = end;
        else if (end > from && ctx.measureText(next).width > width + 0.01) break;
        so = next; end += 1;
        if (letters[end - 1] === '-' && end < letters.length) broke = end - 1;
      }
      if (end < letters.length && broke >= from) end = broke + 1;
      const line = letters.slice(from, end).join('').replace(/\s+$/, '');
      out.push({ text: line, from: at + from, width: ctx.measureText(line).width });
      from = end;
    }
    at += letters.length + 1;
  }
  return out;
}

function setup(ctx, item, size) {
  ctx.font = `${item.bold ? 800 : 500} ${item.size * Math.min(size.width, size.height)}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '0px';
}

function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }

function layer(w, h) { return new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h))); }

export const StoryRender = {
  fps: 30,

  // MARK: drawing

  /** One card at `t` seconds. `length` is how long the card lasts; `size` is { width, height }. */
  draw(c, t, length, size, pictures, ctx) {
    const { width: W, height: H } = size, short = Math.min(W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    const g = ctx.createLinearGradient(0, 0, W * 0.3, H);
    g.addColorStop(0, c.back[0]); g.addColorStop(1, c.back[1] ?? c.back[0]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (const item of c.items) {
      const since = t - item.at;
      if (since < 0) continue;
      const a = item.move === 'none' ? 1 : Math.min(1, since / 0.45), ease = 1 - (1 - a) ** 3, along = length > 0 ? Math.min(1, t / length) : 0;
      let alpha = 1, scale = 1, dx = item.dx * along * W, dy = item.dy * along * H;
      switch (item.move) {
        case 'fade': alpha = ease; break;
        case 'pop': alpha = Math.min(1, a * 3); scale = 0.5 + 0.5 * (1 + 2.7 * (a - 1) ** 3 + 1.7 * (a - 1) ** 2); break;
        case 'rise': alpha = ease; dy += (1 - ease) * H * 0.08; break;
        case 'left': alpha = Math.min(1, a * 3); dx -= (1 - ease) * W * 0.5; break;
        case 'right': alpha = Math.min(1, a * 3); dx += (1 - ease) * W * 0.5; break;
      }
      let cx = item.x * W, cy = item.y * H;
      if (item.points.length) {
        const xs = item.points.map(p => p[0]), ys = item.points.map(p => p[1]);
        cx = (Math.min(...xs) + Math.max(...xs)) / 2 * W; cy = (Math.min(...ys) + Math.max(...ys)) / 2 * H;
      }
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx + dx, cy + dy);
      if (item.turn !== 0) ctx.rotate(item.turn * along * Math.PI / 180);
      ctx.scale(scale, scale);
      const wide = item.w * W, tall = item.h * H, box = { x: -wide / 2, y: -tall / 2, w: wide, h: tall };
      // A bar grows along its long side, from the left or from the bottom.
      if (item.move === 'grow') { if (box.w >= box.h) box.w *= ease; else { box.h *= ease; box.y = tall / 2 - box.h; } }
      const paint = () => {
        if (item.stroke > 0) { ctx.strokeStyle = item.color; ctx.lineWidth = item.stroke * short; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); }
        else { ctx.fillStyle = item.color; ctx.fill(); }
      };
      switch (item.kind) {
        case 'box':
          roundRect(ctx, box.x, box.y, box.w, box.h, Math.min(box.w, box.h) / 2 * item.round);
          paint();
          break;
        case 'circle':
          ctx.beginPath(); ctx.arc(0, 0, item.w * W * (item.move === 'grow' ? ease : 1) / 2, 0, Math.PI * 2); ctx.closePath();
          paint();
          break;
        case 'line': case 'shape': {
          const pts = item.points.map(p => [p[0] * W - cx, p[1] * H - cy]);
          ctx.beginPath();
          ctx.moveTo(...pts[0]);
          if (item.kind === 'line' && item.move === 'grow') {
            // The line draws itself.
            let left = 0;
            for (let i = 1; i < pts.length; i++) left += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
            left *= ease;
            for (let i = 1; i < pts.length && left > 0; i++) {
              const [p, q] = [pts[i - 1], pts[i]], l = Math.hypot(q[0] - p[0], q[1] - p[1]), k = l > 0 ? Math.min(1, left / l) : 1;
              ctx.lineTo(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k); left -= l;
            }
          } else for (const p of pts.slice(1)) ctx.lineTo(...p);
          if (item.kind === 'shape') ctx.closePath();
          paint();
          break;
        }
        case 'picture': {
          const image = pictures[item.file];
          if (image) {
            const k = Math.min(item.w * W / image.width, item.h * H / image.height), w = image.width * k, h = image.height * k;
            if (w > 0 && h > 0) {
              roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(w, h) / 2 * item.round); ctx.clip();
              ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(image, -w / 2, -h / 2, w, h);
            }
          }
          break;
        }
        default: {
          const s = StoryRender.letters(item, since, size, ctx);
          ctx.fillStyle = item.color;
          s.lines.forEach((l, i) => {
            const shown = s.shown === null ? l.text : graphemes(l.text).slice(0, Math.max(0, s.shown - l.from)).join('');
            if (shown) ctx.fillText(shown, -l.width / 2, -s.height / 2 + (i + 1) * s.step - DOWN * s.size);
          });
        }
      }
      ctx.restore();
    }
    ctx.restore();
  },

  /** The words of a text at a moment, set in lines: { lines, shown, size, step, width, height }. `shown` is how many letters are typed so far, or null for all. */
  letters(item, since, size, ctx = measurer()) {
    let text = item.text;
    if (item.count !== null && item.count !== undefined) {
      const n = item.count, whole = n === away(n), k = 1 - (1 - Math.min(1, Math.max(0, since) / 1.2)) ** 3;
      const f = new Intl.NumberFormat('en-US', { maximumFractionDigits: whole ? 0 : 1, roundingMode: 'halfEven' });
      const now = k >= 1 ? n : whole ? away(n * k) : n * k;
      text = text.replaceAll('{n}', () => f.format(now === 0 ? 0 : now));
    }
    setup(ctx, item, size);
    const found = lines(ctx, text, item.w * size.width), px = item.size * Math.min(size.width, size.height), step = (UP + DOWN) * LEADING * px;
    return { lines: found, shown: item.move === 'type' ? Math.min(graphemes(text).length, Math.trunc(since * 26) + 1) : null, size: px, step,
      width: Math.max(0, ...found.map(l => l.width)), height: step * found.length };
  },

  /** Text that would run off the picture, said plainly so the agent can mend it before anyone sees it. */
  faults(s) {
    const { w, h } = s.size, size = { width: w, height: h };
    return s.cards.flatMap(c => c.items.filter(t => t.kind === 'text').flatMap(t => {
      const b = StoryRender.letters({ ...t, move: 'none' }, 99, size);
      const x = t.x * w - b.width / 2, y = t.y * h - b.height / 2;
      const inside = x >= w * 0.02 && y >= h * 0.02 && x + b.width <= w * 0.98 && y + b.height <= h * 0.98;
      return inside ? [] : [`${c.id}: the text "${prefix(t.text, 40)}" runs off the picture`];
    }));
  },

  /** One moment of a card as a canvas of its own. */
  still(s, c, t, length, width, pictures) {
    const size = { width, height: Math.trunc(width * s.size.h / s.size.w) }, canvas = layer(size.width, size.height);
    StoryRender.draw(c, t, length, size, pictures, canvas.getContext('2d'));
    return canvas;
  },

  /** About how long a card lasts before its words have been spoken. */
  guess(c, voice = true) {
    const said = c.say.split(' ').filter(Boolean).length / 2.3 + 0.6;
    // A chosen length is the least a card lasts: its words are never cut short.
    if (c.hold !== null && c.hold !== undefined) return voice && !StoryRender.blank(c.say) ? Math.max(c.hold, said) : c.hold;
    return Math.max(2, said, last(c));
  },

  blank(s) { return s.trim() === ''; },

  // MARK: voice

  /** Words said by the PC's own voice, with the time of each. */
  async speak(text) {
    if (StoryRender.blank(text)) return new Spoken();
    const r = await globalThis.montart.invoke('media.speak', { text });
    return new Spoken(r.samples, r.words ?? []);
  },

  // MARK: the film

  /** What is on screen at frame `i` of one card: the card, coming in over the one before it. Both canvases have the film's size. */
  moment(spans, n, i, size, pictures, ctx, spare) {
    const span = spans[n], fps = StoryRender.fps, t = i / fps, k = Math.min(1, t / 0.4), e = k * k * (3 - 2 * k), { width: w, height: h } = size, join = span.card.join;
    const now = to => StoryRender.draw(span.card, t, span.count / fps, size, pictures, to);
    const before = () => { const b = spans[n - 1], l = b.count / fps; StoryRender.draw(b.card, l, l, size, pictures, ctx); };
    if (n === 0 || k >= 1 || join === 'cut') { now(ctx); return; }
    ctx.save();
    if (join === 'push') {
      ctx.save(); ctx.translate(-e * w, 0); before(); ctx.restore();
      ctx.translate((1 - e) * w, 0); now(ctx);
    } else if (join === 'wipe') {
      before(); ctx.beginPath(); ctx.rect(0, 0, w * e, h); ctx.clip(); now(ctx);
    } else {
      before(); now(spare); ctx.globalAlpha = e; ctx.drawImage(spare.canvas, 0, 0);
    }
    ctx.restore();
  },

  /** How long each card lasts once its words are spoken, and where the words then are: { spans, words, total }. */
  lay(cards, spoken) {
    const fps = StoryRender.fps, words = [], spans = [];
    let frame = 0;
    cards.forEach((c, i) => {
      const v = spoken[i], end = last(c), hold = c.hold ?? null;
      const seconds = Math.max(hold ?? 0, v.seconds > 0 ? v.seconds + 0.45 : hold ?? Math.max(StoryRender.guess(c), end), hold === null ? Math.min(end, 60) : 0);
      const count = Math.max(15, Math.ceil(seconds * fps)), at = frame / fps + 0.15;
      for (const w of v.words) words.push({ s: w.s + at, e: w.e + at, t: w.t });
      spans.push({ card: c, from: frame, count });
      frame += count;
    });
    return { spans, words, total: frame };
  },

  /** Speaks, mixes and draws the film into `path`. The voice, music and effects are also kept apart beside it, so each has its own volume in the editor.
   *  Gives the words with their times. `signal` stops it. */
  async film(s, shelf, pictures, path, progress, signal, forAgent = false) {
    if (!s.cards.length) throw new EditError('there are no cards yet');
    const api = globalThis.montart, fps = StoryRender.fps, o = { signal, forAgent }, spoken = s.cards.map(() => new Spoken()), n = s.cards.length;
    if (s.voice && s.speaker === 'mac') {
      for (const [i, c] of s.cards.entries()) { signal.throwIfAborted(); spoken[i] = await StoryRender.speak(c.say); progress(0.25 * (i + 1) / n); }
    } else if (s.voice) {
      // The same words twice are asked for once.
      const texts = [...new Set(s.cards.map(c => c.say).filter(t => !StoryRender.blank(t)))];
      const made = await each(texts.map(t => async () => { const v = await shelf.voice(t, s.speaker, o); return new Spoken((await shelf.samples(v.file)).l, v.words); }), signal, done => progress(0.25 * done / n));
      s.cards.forEach((c, i) => { const k = texts.indexOf(c.say); if (k >= 0) spoken[i] = made[k]; });
    }
    const { spans, words, total } = StoryRender.lay(s.cards, spoken), length = total / fps;

    const key = x => `${x.seconds} ${x.text}`, wants = new Map();
    if (s.effects) for (const c of s.cards) for (const x of c.sounds) if (!wants.has(key(x))) wants.set(key(x), x);
    const found = await each([...wants.values()].map(x => () => shelf.effect(x.text, x.seconds, o)), signal, done => progress(0.25 + 0.1 * done / wants.size));
    const effects = new Map([...wants.keys()].map((k, i) => [k, found[i]]));
    const music = s.music ? await shelf.music(s.music, length, o) : null;
    progress(0.4);
    signal.throwIfAborted();

    const heard = new Map();
    for (const f of new Set([...effects.values(), ...(music ? [music] : [])])) heard.set(f, await shelf.samples(f));
    const placed = s.effects ? spans.flatMap(p => p.card.sounds.map(x => ({ sound: heard.get(effects.get(key(x))), at: p.from / fps + x.at, volume: x.volume }))) : [];
    const mix = new Mix(total * RATE / fps, spans.map((p, i) => ({ at: p.from * RATE / fps + 7200, samples: spoken[i].samples })), music ? heard.get(music) : null, placed);
    signal.throwIfAborted();

    const { w, h } = s.size, size = { width: w, height: h }, common = { fps, frames: total, width: w, height: h, plain: true };
    let job = (await api.invoke('export.start', { ...common, kind: 'YouTube', path })).job;
    try {
      const ctx = layer(w, h).getContext('2d', { willReadFrequently: true, alpha: false }), spare = layer(w, h).getContext('2d', { alpha: false });
      let written = Promise.resolve();
      for (const [n, span] of spans.entries()) for (let i = 0; i < span.count; i++) {
        signal.throwIfAborted();
        StoryRender.moment(spans, n, i, size, pictures, ctx, spare);
        const d = ctx.getImageData(0, 0, w, h).data;
        await written;
        written = api.invoke('export.frame', { job, rgba: new Uint8Array(d.buffer, d.byteOffset, d.byteLength) });
        written.catch(() => {});   // told when the next one is handed over
        const f = span.from + i;
        if (f % 15 === 0) { progress(0.4 + 0.6 * f / total); await new Promise(r => setTimeout(r)); }
      }
      await written;
      await hand(api, job, mix.all);
      signal.throwIfAborted();
      await api.invoke('export.finish', { job });
      job = null;
      // From here nothing stops it: a film without its layers would sound different in the editor.
      const folder = path.replace(/\.[^.\\/]*$/, ''), slash = path.includes('\\') ? '\\' : '/';
      for (const [name, sound] of mix.layers) {
        job = (await api.invoke('export.start', { ...common, kind: 'Sound Only', path: `${folder}${slash}${name}.m4a` })).job;
        await hand(api, job, sound);
        await api.invoke('export.finish', { job });
        job = null;
      }
    } finally { if (job !== null) await api.invoke('export.cancel', { job }).catch(() => {}); }
    return words;
  },
};

/** Several jobs at a time, never more than ElevenLabs takes from one person. */
async function each(jobs, signal, done) {
  const out = new Array(jobs.length);
  let next = 0, finished = 0, wrong = false;
  const work = async () => {
    while (next < jobs.length && !wrong) {
      signal.throwIfAborted();
      const n = next++;
      try { out[n] = await jobs[n](); } catch (e) { wrong = true; throw e; }
      done(++finished);
    }
  };
  await Promise.all([work(), work(), work()]);
  return out;
}
/** Hands a sound over in pieces of ten seconds, left and right in turn. */
async function hand(api, job, { l, r }) {
  for (let at = 0; at < l.length; at += RATE * 10) {
    const n = Math.min(RATE * 10, l.length - at), part = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { part[i * 2] = l[at + i]; part[i * 2 + 1] = r[at + i]; }
    await api.invoke('export.audio', { job, wav: part });
  }
}

const last = c => Math.max(0, ...c.items.map(i => i.at)) + 1.2;
