// Looks a film over before it is made: every frame, without drawing it large.
// And gives an AI agent pictures of it to look at.
import { EditError, number, words } from './parts.js';
import { Painter, decode } from './painter.js';
import { Type } from './type.js';

const RATE = 48000;
const message = (e) => e instanceof EditError ? e.message : String(e?.message ?? e);
const stopped = () => Object.assign(new EditError('stopped'), { cancelled: true });
const blank = (s) => !s.trim();
/** As %g writes it. */
const short = (v) => String(Number(v.toPrecision(6)));
const real = (v) => typeof v === 'number' && Number.isFinite(v);
/** A finding is { rule, frame, until, text, serious }. */

export const SceneCheck = {
  guide: `SceneCheck.run(film, loop: false) looks every frame over and returns findings, serious ones first. No findings means these passed:
words: outside the picture or cut by its edge, outside the middle 90% (title-safe), over other words, under 2.2% of the short side,
low contrast with what is behind them (WCAG 3:1, 4.5:1 for small words; an outline or shadow counts), shown for less than
max(0.6 s, words / 3.5) after they have arrived.
picture: empty for over 1 s, unchanged for over 4 s with no sound, more than 3 flashes in a second over a quarter of the picture,
a one-frame flicker, a sudden change with no cut(), a cut() where nothing changes, a loop seam (loop: true).
sound: silent although sounds were written, clipping, a click at the end, a hit/impact/strike/click/pop with nothing moving.
values: not a number, size 0, opacity outside 0...1, unreadable colour, unknown option, missing file, too many things, slow script.
Mark a thing loose: true when it is meant to leave the picture or cross other words. Declare every hard change with cut(seconds).
SceneCheck.sheet(film) gives a numbered, timed contact sheet; strip(film, around: t) the frames around one moment.`,

  /** `heard` gives { left, right }; left out, the film's own sound. */
  async run(film, { loop = false, heard = () => film.sound(), progress = () => true } = {}) {
    const look = new Looker(film), total = film.frames, fps = film.fps, step = Math.max(1, Math.ceil(total / 1800));
    try {
      // Always looked at: the coarse steps, the last frame and both sides of every cut.
      const must = new Set([total - 1]);
      for (let f = 0; f < total; f += step) must.add(f);
      const cutFrames = film.cuts.map((c) => Math.ceil(c * fps - 1e-4)).filter((c) => c > 0 && c < total);
      for (const c of cutFrames) for (let f = c - 2; f <= c + 2; f++) if (f >= 0 && f < total) must.add(f);
      let spare = 3600, last = null;
      for (const f of [...must].sort((a, b) => a - b)) {
        const s = await look.sample(f);
        // Something changed between two steps: look at what lies between.
        if (last && f - last.frame > 1 && spare > 0 && share(last.grid, s.grid, 0.03).share > 0.002) for (let g = last.frame + 1; g < f && spare > 0; g++) { spare--; look.take(await look.sample(g)); }
        look.take(s); last = s;
        if (!progress(0.85 * (f + 1) / total)) throw stopped();
      }
      await look.finishPictures();
      look.words();
      if (!progress(0.9)) throw stopped();
      await look.contrast(progress);
      look.cuts(cutFrames);
      if (loop) await look.seam();
      let sound = null;
      try { sound = await heard(); } catch (e) { look.note('sound', 'sound', 0, true, 0, () => `The sound could not be made: ${message(e)}`); }
      if (sound) look.listen(sound.left, sound.right, loop);
      look.hits(cutFrames);
      progress(1);
      return look.findings();
    } finally { look.painter.close(); }
  },

  report(findings) {
    if (!findings.length) return 'Nothing found.';
    const bad = findings.filter((f) => f.serious).length;
    return `${bad} serious, ${findings.length - bad} warnings.\n` + findings.map((f) => `${f.serious ? 'serious' : 'warning'}  frame ${f.frame}${f.until > f.frame ? `-${f.until}` : ''}  [${f.rule}]  ${f.text}`).join('\n');
  },

  // Pictures to look at -----------------------------------------------------------------------------------------

  /** Numbered, timed frames on one sheet, as a canvas. Without `times`: the start, after each cut, the middle of each shot and the end. */
  async sheet(film, { times = null, columns = 4, width = 1600 } = {}) {
    const end = (film.frames - 1) / film.fps;
    let list = times ?? [];
    if (!list.length) {
      const edges = [0, ...film.cuts.filter((c) => c > 0 && c < end), film.seconds], at = (v) => Math.round(v * film.fps) / film.fps;
      let picks = [0, end];
      for (let i = 1; i < edges.length; i++) { const a = edges[i - 1], b = edges[i]; picks.push((a + b) / 2); if (a > 0) picks.push(a + Math.min(0.15, (b - a) / 4)); }
      picks = [...new Set(picks.map((v) => at(Math.min(v, end))))].sort((a, b) => a - b);
      // A dozen: fill the widest gaps, or thin out evenly.
      while (picks.length < Math.min(12, film.frames)) {
        let best = null;
        for (let i = 1; i < picks.length; i++) if (!best || picks[i] - picks[i - 1] > best[1] - best[0]) best = [picks[i - 1], picks[i]];
        if (!best || best[1] - best[0] <= 1.5 / film.fps) break;
        picks.push(at((best[0] + best[1]) / 2)); picks.sort((a, b) => a - b);
      }
      if (picks.length > 12) picks = Array.from({ length: 12 }, (_, i) => picks[Math.round(i * (picks.length - 1) / 11)]);
      list = picks;
    }
    list = list.slice(0, 100).map((t) => Number.isFinite(t) ? Math.max(0, Math.min(end, t)) : 0);
    columns = Math.max(1, Math.min(columns, list.length, 20)); width = Math.max(160, Math.min(width, 8192));
    const gap = 8, label = 22, w = Math.floor((width - gap * (columns + 1)) / columns), h = Math.round(w * film.size.height / film.size.width), rows = Math.ceil(list.length / columns), height = Math.trunc(gap + rows * (h + label + gap));
    if (height > 16384) throw new EditError('that sheet is too large, ask for fewer frames or a smaller width');
    const c = new OffscreenCanvas(width, height).getContext('2d');
    c.fillStyle = 'rgb(41 41 43)'; c.fillRect(0, 0, width, height);
    c.font = '13px Consolas, Menlo, monospace'; c.imageSmoothingQuality = 'high';
    for (const [i, t] of list.entries()) {
      const x = gap + (i % columns) * (w + gap), y = gap + Math.floor(i / columns) * (h + label + gap), p = await film.picture(t, Math.min(1, w / film.size.width));
      try { c.drawImage(p, x, y, w, h); } finally { film.done(p); }
      c.fillStyle = 'rgb(235 235 235)'; c.fillText(`${i + 1}   ${t.toFixed(2)}s   f${Math.round(t * film.fps)}`, x, y + h + 16);
    }
    return c.canvas;
  },

  /** The frames around a moment, side by side. */
  strip(film, t, frames = 5) {
    const n = Math.max(1, Math.min(frames, 20)), mid = Math.round(Math.max(0, Math.min(Number.isFinite(t) ? t : 0, film.seconds)) * film.fps), first = Math.max(0, Math.min(mid - Math.trunc(n / 2), film.frames - n)), times = [];
    for (let f = first; f < Math.min(film.frames, first + n); f++) times.push(f / film.fps);
    return SceneCheck.sheet(film, { times, columns: n, width: Math.min(8192, n * 400) });
  },

  /** How much of two pictures (ImageData of one size) differs, 0 to 1, and the box around it from the top left. */
  compare(a, b) {
    const w = a.width, h = a.height, p = a.data, q = b.data;
    let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(p[i] - q[i]) > 8 || Math.abs(p[i + 1] - q[i + 1]) > 8 || Math.abs(p[i + 2] - q[i + 2]) > 8 || Math.abs(p[i + 3] - q[i + 3]) > 8) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    }
    return { share: n / (w * h), box: x1 < 0 ? { x: 0, y: 0, width: 0, height: 0 } : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
  },
};

// Looking ------------------------------------------------------------------------------------------------------

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
/** Averages of two by two pixels. */
function blocks(p, w, h) {
  const bw = Math.max(1, w >> 1), bh = Math.max(1, h >> 1), out = new Float32Array(bw * bh * 3), below = h > 1 ? w * 4 : 0;
  let k = 0;
  for (let y = 0; y < bh; y++) for (let x = 0, i = y * 2 * w * 4; x < bw; x++, i += 8) for (let c = 0; c < 3; c++) out[k++] = Math.min(1, Math.max(0, (p[i + c] + p[i + 4 + c] + p[i + below + c] + p[i + below + 4 + c]) * 0.25));
  return out;
}
/** The share of blocks that differ by more than `over`, as the eye sees it, and the most any differs. */
function share(a, b, over) {
  if (a.length !== b.length || !a.length) return { share: 0, most: 0 };
  let n = 0, most = 0;
  for (let i = 0; i < a.length; i += 3) {
    let d = 0;
    for (let c = 0; c < 3; c++) { const x = a[i + c], y = b[i + c]; if (x !== y) { const e = Math.abs(Math.sqrt(x) - Math.sqrt(y)); if (e > d) d = e; } }
    if (d > over) n++;
    if (d > most) most = d;
  }
  return { share: n / (a.length / 3), most };
}
/** Nothing stands out: a plain colour or a soft gradient has no edge anywhere. */
function empty(g, w) {
  const n = g.length / 3;
  let edges = 0;
  for (let i = 0; i < n && edges < 2; i++) for (let c = 0; c < 3; c++) {
    const v = Math.sqrt(g[i * 3 + c]);
    if ((i % w !== 0 && Math.abs(v - Math.sqrt(g[(i - 1) * 3 + c])) > 0.04) || (i >= w && Math.abs(v - Math.sqrt(g[(i - w) * 3 + c])) > 0.04)) { edges++; break; }
  }
  return edges < 2;
}
const cross = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), width = Math.min(a.x + a.width, b.x + b.width) - x, height = Math.min(a.y + a.height, b.y + b.height) - y; return width > 0 && height > 0 ? { x, y, width, height } : null; };
const midX = (b) => b.x + b.width / 2, midY = (b) => b.y + b.height / 2;
const isText = (m) => m.kind === 'text';

const COMMON = 'k x y turn scale scaleX scaleY skew opacity loose blur blurAngle glow shadow mix mask effects tint maskOut', INKED = ' fill stroke width cap join dash dashAt trim even';
/** The options each kind of thing understands. A scene's own are not listed, so it is not checked. */
const OPTIONS = new Map(Object.entries({
  group: ' children clip fromX fromY zoom', rect: `${INKED} w h round`, ellipse: `${INKED} w h r`, star: `${INKED} points r inner`, path: `${INKED} d smooth closed`, dots: ' list fill r',
  text: `${INKED} text size weight font spacing leading align width italic reveal wave hot hotFill outside wrap`, image: ' src w h round fit person key range', video: ' src t w h round fit person key range', shader: ' code t w h round a b c d', sim: ' sim t w h round', scene: '',
}).map(([k, v]) => [k, new Set((COMMON + v).split(' '))]));
const NUMBERS = new Set(['x', 'y', 'w', 'h', 'r', 'size', 'width', 'opacity', 'scale', 'scaleX', 'scaleY', 'turn', 'skew', 'blur', 'blurAngle', 'round', 'points', 'inner', 'weight', 'spacing', 'leading', 'fromX', 'fromY', 'zoom', 'dashAt', 't']);
const EFFECTS = ['grade', 'bloom', 'pixels', 'halftone', 'grain', 'vignette', 'split', 'rays', 'bulge', 'twirl', 'ripple', 'posterize', 'mono', 'invert', 'edges', 'lut'], MIXES = ['add', 'screen', 'multiply', 'overlay', 'soft', 'difference', 'darken', 'lighten', 'dodge', 'burn', 'normal'];
// What other drawing languages call them.
const OTHERS = new Map(Object.entries({ color: 'fill', colour: 'fill', rotate: 'turn', rotation: 'turn', radius: 'round', alpha: 'opacity', fontSize: 'size', fontWeight: 'weight', lineWidth: 'width', strokeWidth: 'width', height: 'h', borderRadius: 'round', background: 'fill', anchor: 'align', letterSpacing: 'spacing', lineHeight: 'leading', maxWidth: 'wrap' }));
function steps(a, b) {
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let corner = row[0]; row[0] = i; for (let j = 1; j <= b.length; j++) { const old = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, corner + (a[i - 1] === b[j - 1] ? 0 : 1)); corner = old; } }
  return row[b.length];
}
function nearest(s, list) {
  const o = OTHERS.get(s);
  if (o && list.includes(o)) return o;
  let best = null;
  for (const v of [...list].sort()) { const d = steps([...s.toLowerCase()].slice(0, 40), [...v.toLowerCase()]); if (!best || d < best[1]) best = [v, d]; }
  return best && best[1] <= Math.max(1, Math.trunc([...s].length / 3)) ? best[0] : null;
}
function readable(j) {
  if (j === null) return true;
  if (Array.isArray(j)) return j.length >= 3 && j.every((v) => typeof v === 'number');
  if (typeof j === 'string') return /^([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(j.replaceAll('#', ''));
  if (j?.gradient !== undefined) return Array.isArray(j.colors) && j.colors.length >= 2 && j.colors.every(readable);
  return false;
}
const quote = (s) => { const one = [...s.replaceAll('\n', ' ')]; return `"${one.length > 32 ? `${one.slice(0, 29).join('')}...` : one.join('')}"`; };
function loud(l, r, from, to) {
  const a = Math.max(0, Math.min(l.length, Math.trunc(from * RATE))), b = Math.max(a, Math.min(l.length, r.length, Math.trunc(to * RATE)));
  let sum = 0;
  for (let i = a; i < b; i++) sum += l[i] * l[i] + r[i] * r[i];
  return b > a ? Math.sqrt(sum / (2 * (b - a))) : 0;
}

class Looker {
  constructor(film) {
    this.film = film; this.painter = new Painter(); this.W = film.size.width; this.H = film.size.height; this.fps = film.fps;
    this.list = new Map();
    /** What was drawn at each frame looked at. */
    this.marks = new Map(); this.frames = [];
    /** Against the frame looked at before: share of blocks that changed a little, a lot, and the most any did. */
    this.change = new Map(); this.blank = new Map(); this.window = [];
    /** Where each frame looked at stands in the list, and how many blocks a row of the small picture has. */
    this.place = new Map(); this.across = 1;
    /** Frames at which a thing had no size, to find long stretches of it. */
    this.empties = new Map(); this.grown = new Set(); this.files = new Map(); this.slow = { worst: 0, frame: 0 }; this.flashes = [new Flash(), new Flash()];
  }
  /** Remembers that a rule is broken at a frame. `amount` is how badly: the worst of a run is told. */
  note(rule, key, frame, serious, amount, say) {
    const id = `${rule}|${key}`;
    let n = this.list.get(id);
    if (!n) { if (this.list.size >= 400) return; this.list.set(id, (n = { rule, serious, frames: new Map(), worst: -Infinity, say })); }
    if (amount >= n.worst) { n.say = say; n.worst = amount; }
    n.frames.set(frame, Math.max(amount, n.frames.get(frame) ?? -Infinity));
    if (serious) n.serious = true;
  }
  /** True when a frame that was looked at lies between two others and was fine. */
  apart(a, b) { const i = this.place.get(a), j = this.place.get(b); return b - a > 1 && i !== undefined && j !== undefined ? j - i > 1 : b - a > 1; }
  clock(f) { return `${(f / this.fps).toFixed(1)}s`; }
  when(a, b) { return a === b ? `at ${this.clock(a)}` : `from ${this.clock(a)} to ${this.clock(b + 1)}`; }
  findings() {
    const out = [];
    for (const n of this.list.values()) {
      const runs = [];
      for (const f of [...n.frames.keys()].sort((a, b) => a - b)) {
        const v = n.frames.get(f), r = runs.at(-1);
        // Frames that were skipped over count as in the run.
        if (r && !this.apart(r[1], f)) { r[1] = f; r[2] = Math.max(r[2], v); } else runs.push([f, f, v]);
      }
      for (const r of runs.slice(0, 5)) out.push({ rule: n.rule, frame: r[0], until: r[1], text: n.say(r[2], this.when(r[0], r[1])), serious: n.serious });
    }
    return out.sort((a, b) => a.serious !== b.serious ? (a.serious ? -1 : 1) : a.frame !== b.frame ? a.frame - b.frame : a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0);
  }

  // One frame ---------------------------------------------------------------------------------------------------

  async sample(f) {
    const t = f / this.fps;
    let nodes = [], took = 0;
    try { nodes = await this.film.things.settled(() => { const began = performance.now(); try { return this.film.nodes(t); } finally { took = (performance.now() - began) / 1000; } }); } catch (e) { const m = message(e); this.note('script', 'script', f, true, 0, (_, when) => `The script fails ${when}: ${m}`); }
    // The very first call warms the engine up, so it is not timed.
    if (f > 0 && took > this.slow.worst) this.slow = { worst: took, frame: f };
    const count = { n: 0 };
    nodes = await this.tidied(nodes, f, count);
    if (count.n > 4000) this.note('too-many', 'nodes', f, false, count.n, (v, when) => `The script draws ${v} things in one frame ${when}. Draw fewer, or use dots() for many small ones.`);
    let marks = [], grid;
    try {
      const p = await this.paint(nodes, 160, (m) => marks.push(m), () => { marks = []; });
      grid = blocks(p.pixels, p.w, p.h); this.across = Math.max(1, p.w >> 1);
    } catch (e) { const m = message(e); this.note('cannot-draw', m, f, true, 0, (_, when) => `A frame cannot be drawn ${when}: ${m}.`); grid = this.window.at(-1)?.grid ?? new Float32Array(0); }
    return { frame: f, grid, marks };
  }
  /** The picture at a small size, as linear light, top row first. */
  async paint(nodes, long, marks = null, again = () => {}, background = this.film.background) {
    const scale = Math.min(1, long / Math.max(this.W, this.H)), c = await this.film.things.settled(() => { again(); return this.painter.paint(nodes, background, this.film.size, scale, this.film.things, 0, 1, marks); });
    const { width: w, height: h } = c.canvas, d = c.getImageData(0, 0, w, h).data, pixels = new Float32Array(w * h * 4);
    this.painter.drop(c);
    for (let i = 0; i < pixels.length; i += 4) { const a = d[i + 3] / 255; pixels[i] = LINEAR[d[i]] * a; pixels[i + 1] = LINEAR[d[i + 1]] * a; pixels[i + 2] = LINEAR[d[i + 2]] * a; pixels[i + 3] = a; }
    return { pixels, w, h, scale };
  }

  // One after another -------------------------------------------------------------------------------------------

  take(s) {
    this.place.set(s.frame, this.frames.length); this.frames.push(s.frame); this.marks.set(s.frame, s.marks);
    const l = this.window.at(-1);
    if (l) { const a = share(l.grid, s.grid, 0.03), b = share(l.grid, s.grid, 0.12); this.change.set(s.frame, { some: a.share, much: b.share, most: a.most }); }
    this.blank.set(s.frame, empty(s.grid, this.across));
    for (const [i, flash] of this.flashes.entries()) {
      if (!flash.see(s.grid, s.frame, i === 1, Math.max(2, Math.round(this.fps)))) continue;
      const key = i === 1 ? 'red' : 'light', what = i === 1 ? 'Red flashes' : 'The picture flashes';
      this.note('flashing', key, s.frame, true, flash.most, (v, when) => `${what} ${short(v / 2)} times in a second ${when}, which can cause seizures. Keep it to 3 a second, make the change smaller or cover less than a quarter of the picture.`);
      // The whole of that second is flashing, not only its last frame.
      for (const f of this.frames) if (f >= flash.from) this.note('flashing', key, f, true, -1, () => '');
    }
    this.window.push(s);
    if (this.window.length > 3) this.window.shift();
    if (this.window.length === 3) this.flicker();
  }
  /** The middle of three frames is unlike both, and they are like each other. */
  flicker() {
    const [a, b, c] = this.window;
    if (b.frame !== a.frame + 1 || c.frame !== b.frame + 1 || a.grid.length !== b.grid.length || b.grid.length !== c.grid.length) return;
    const ab = this.change.get(b.frame), bc = this.change.get(c.frame);
    if (!ab || !bc || ab.much <= 0.01 || bc.much <= 0.01) return;
    if (share(a.grid, c.grid, 0.06).share < Math.min(ab.much, bc.much) * 0.25) this.note('flicker', b.frame, b.frame, false, ab.much, (v, when) => `One frame differs from the frames around it ${when} (${Math.round(v * 100)}% of the picture). Make it last longer or take it out.`);
  }

  async finishPictures() {
    const { frames, change, fps, film } = this;
    if (this.slow.worst > 0.1) this.note('slow', 'slow', this.slow.frame, false, this.slow.worst, (v, when) => `The script takes ${Math.trunc(v * 1000)} ms for one frame ${when}. Work fixed things out at the top, outside draw().`);
    for (const [id, list] of this.empties) {
      if (this.grown.has(id)) continue;
      let run = [];
      const close = () => { if (run.length && (run.at(-1)[0] - run[0][0] + 1) / fps > 1) for (const x of run) this.note('size', id, x[0], false, 0, (_, when) => `${x[1]} has a ${x[2]} of zero ${when}, so it cannot be seen. Give it a size or take it out.`); run = []; };
      for (const x of list.sort((a, b) => a[0] - b[0])) { if (run.length && this.apart(run.at(-1)[0], x[0])) close(); run.push(x); }
      close();
    }
    // Empty stretches.
    const all = frames.every((f) => this.blank.get(f));
    if (all) for (const f of frames) this.note('empty', 'all', f, true, 0, () => 'The whole film is blank: nothing can be seen. Draw something that stands out from the background.');
    else for (const [a, b] of this.stretches((f) => this.blank.get(f))) if ((b - a + 1) / fps > 1) for (const f of frames) if (f >= a && f <= b) this.note('blank', a, f, false, 0, (_, when) => `The picture is blank ${when}. Bring something in sooner or make the film shorter.`);
    // Frozen stretches with nothing to hear.
    if (!all) {
      const heard = film.score.length ? await film.sound().catch(() => null) : null;
      for (const [a, b] of this.stretches((f) => (change.get(f)?.most ?? 1) < 0.006)) {
        if ((b - a + 1) / fps <= 4 || (heard && loud(heard.left, heard.right, a / fps, b / fps) > 0.003)) continue;
        for (const f of frames) if (f >= a && f <= b) this.note('frozen', a, f, false, 0, (_, when) => `Nothing moves and nothing is heard ${when}. Add some movement or sound, or shorten it.`);
      }
    }
    // Sudden changes nobody declared.
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i], c = change.get(f);
      if (frames[i - 1] !== f - 1 || !c || c.much <= 0.35 || film.cuts.some((x) => Math.abs(x * fps - f) < 1.01)) continue;
      if ((change.get(f - 1)?.much ?? 0) > c.much * 0.35 || (change.get(f + 1)?.much ?? 0) > c.much * 0.35) continue;
      if (this.list.has(`flicker|${f}`) || this.list.has(`flicker|${f - 1}`) || [...this.list.values()].some((n) => n.rule === 'flashing' && n.frames.has(f))) continue;
      this.note('jump', f, f, false, 0, () => `The picture changes all at once at ${(f / fps).toFixed(2)}s. If that is meant, declare it with cut(${(f / fps).toFixed(3)}); if not, ease it in.`);
    }
  }
  /** Runs of frames that pass, as first and last. */
  stretches(pass) {
    const out = [];
    let open = null;
    this.frames.forEach((f, i) => { if (pass(f)) { open ??= f; if (i === this.frames.length - 1) out.push([open, f]); } else if (open !== null) { out.push([open, this.frames[i - 1]]); open = null; } });
    return out;
  }
  cuts(at) { for (const f of at) { const c = this.change.get(f); if (c && this.marks.has(f - 1) && c.some < 0.004) this.note('empty-cut', f, f, false, 0, () => `A cut is declared at ${this.clock(f)} but nothing changes there. Move the cut to where the picture changes, or take it out.`); } }
  async seam() {
    if (this.frames.length <= 2) return;
    const end = this.film.frames - 1, a = await this.sample(0), z = await this.sample(end), seam = share(z.grid, a.grid, 0.08).share;
    // As much change as between any two frames near the seam is just movement.
    const near = Math.max(0, ...[end, end - 1, 1, 2].map((f) => this.change.get(f)?.some ?? 0));
    if (seam > Math.max(0.01, near * 2)) this.note('loop', 'seam', end, false, seam, (v) => `The loop shows its seam: the last frame and the first differ in ${Math.round(v * 100)}% of the picture. Make things end where they began.`);
  }

  // Words -------------------------------------------------------------------------------------------------------

  /** A text mark's box, drawn in closer to the letters: the line has room above capitals and below the baseline. */
  ink(m) { const top = m.size * 0.18, bottom = /[gjpqy,;()[\]{}_|$@Q]/.test(m.text) ? 0 : m.size * 0.16; return { x: m.box.x, y: m.box.y + top, width: m.box.width, height: Math.max(1, m.box.height - top - bottom) }; }
  near(a, b, slack) { return Math.abs(midX(a.box) - midX(b.box)) <= slack && Math.abs(midY(a.box) - midY(b.box)) <= slack && Math.abs(a.box.width - b.box.width) <= slack * 2 && Math.abs(a.box.height - b.box.height) <= slack * 2; }
  /** Standing still: at the same place a short while before or after. Movement in and out passes through without it. */
  settled(m, i) {
    const { frames } = this, f = frames[i], reach = Math.max(1, Math.round(this.fps * 0.15)), slack = Math.max(2, this.W * 0.002);
    for (const d of [1, -1]) {
      let j = i;
      while (j + d >= 0 && j + d < frames.length && Math.abs(frames[j] - f) < reach) j += d;
      if (Math.abs(frames[j] - f) >= reach && this.marks.get(frames[j]).some((o) => isText(o) && o.text === m.text && this.near(o, m, slack))) return true;
    }
    // A film too short to compare.
    return this.film.frames <= reach * 2;
  }

  words() {
    const { W, H, frames, fps } = this, frame = { x: 0, y: 0, width: W, height: H }, small = Math.min(W, H) * 0.022, everInside = new Set(), broken = new Map();
    for (const f of frames) for (const m of this.marks.get(f)) if (isText(m) && cross(frame, this.ink(m))) everInside.add(m.text);
    const add = (rule, key, serious, b) => { const id = `${rule}|${key}`; if (!broken.has(id)) broken.set(id, { rule, key, serious, list: [] }); broken.get(id).list.push(b); };
    const most = (l) => l.reduce((a, b) => b[1] > a[1] ? b : a);
    frames.forEach((f, i) => {
      const texts = this.marks.get(f).filter((m) => isText(m) && !m.loose && m.opacity >= 0.25 && !blank(m.text)), still = texts.map((m) => this.settled(m, i));
      texts.forEach((m, j) => {
        const b = this.ink(m), name = quote(m.text), right = b.x + b.width, bottom = b.y + b.height, worst = most([['left', -b.x], ['right', right - W], ['top', -b.y], ['bottom', bottom - H]]);
        if (!cross(frame, b)) { if (!everInside.has(m.text)) add('outside', m.text, true, { frame: f, still: still[j], amount: 1, say: (_, when) => `The words ${name} are outside the picture ${when}. Move them inside ${W} by ${H}.` }); } else if (worst[1] > 1.5) {
          const way = { left: 'right', right: 'left', top: 'down', bottom: 'up' }[worst[0]];
          add('cut-off', `${m.text}|${worst[0]}`, true, { frame: f, still: still[j], amount: worst[1], say: (v, when) => `The words ${name} run ${Math.round(v)} pixels past the ${worst[0]} edge ${when}. Make them smaller or move them ${way}.` });
        } else {
          const out = most([['left', W * 0.05 - b.x], ['right', right - W * 0.95], ['top', H * 0.05 - b.y], ['bottom', bottom - H * 0.95]]), room = (out[0] === 'left' || out[0] === 'right' ? W : H) * 0.05;
          if (out[1] > 2) add('title-safe', `${m.text}|${out[0]}`, false, { frame: f, still: still[j], amount: out[1], say: (v, when) => `The words ${name} come within ${Math.round(room - v)} pixels of the ${out[0]} edge ${when}. Keep words 5% in from every edge: screens may cut that off.` });
        }
        if (m.size > 0 && m.size < small - 0.5) add('small', m.text, false, { frame: f, still: still[j], amount: small - m.size, say: (v, when) => `The words ${name} are only ${Math.round(small - v)} pixels high ${when}. Use a size of at least ${Math.ceil(small)} for this film.` });
        if (m.opacity >= 0.35) for (let k = j + 1; k < texts.length; k++) {
          const n = texts[k];
          if (n.opacity < 0.35) continue;
          const c = this.ink(n), x = cross(b, c);
          if (!x || x.width < 2 || x.height < 2) continue;
          // The same words laid on themselves are a shadow or an offset, not a clash.
          if (m.text === n.text && this.near(m, n, m.size * 0.25)) continue;
          const part = x.width * x.height / Math.max(1, Math.min(b.width * b.height, c.width * c.height)), other = quote(n.text);
          if (part >= 0.08) add('overlap', `${m.text}|${n.text}`, true, { frame: f, still: still[j] && still[k], amount: part, say: (_, when) => `The words ${name} lie over the words ${other} ${when}. Move one, or show them one after the other.` });
        }
      });
    });
    // Passing by while moving is fine. Standing wrong for a quarter second, or being wrong for over a second, is not.
    for (const b of broken.values()) {
      let run = [];
      const close = () => {
        if (!run.length) return;
        const still = run.filter((x) => x.still), all = (run.at(-1).frame - run[0].frame + 1) / fps, stood = still.length ? (still.at(-1).frame - still[0].frame + 1) / fps : 0;
        if (stood >= Math.min(0.25, this.film.seconds * 0.8) || all > 1) for (const x of all > 1 ? run : still) this.note(b.rule, b.key, x.frame, b.serious, x.amount, x.say);
        run = [];
      };
      for (const x of b.list) { if (run.length && this.apart(run.at(-1).frame, x.frame)) close(); run.push(x); }
      close();
    }
    this.reading();
  }

  /** Every piece of words has to stay long enough to be read. */
  reading() {
    const { W, H, frames, fps } = this, tracks = [], loose = new Set(), solid = new Set();
    // A counter is one text whatever it counts.
    const plain = (s) => s.replace(/[0-9]+([.,:][0-9]+)*/g, '0');
    frames.forEach((f, i) => {
      const lasts = ((frames[i + 1] ?? this.film.frames) - f) / fps;
      for (const m of this.marks.get(f)) {
        if (!isText(m)) continue;
        const text = plain(m.text);
        (m.loose ? loose : solid).add(text);
        if (blank(m.text)) continue;
        const x = midX(m.box), y = midY(m.box), read = !m.loose && m.opacity >= 0.8 && x >= 0 && y >= 0 && x < W && y < H;
        // The same words, or words being typed or changed in the same place.
        const t = tracks.findLast((t) => t.text === text && t.seen >= i - 1) ?? tracks.findLast((t) => t.seen >= i - 1 && t.seen < i && (text.startsWith(t.text) || t.text.startsWith(text)) && Math.abs(midY(t.box) - y) < m.size && Math.abs(midX(t.box) - x) < Math.max(t.box.width, m.box.width));
        if (t) {
          if ([...text].length > [...t.text].length) t.text = text;
          const fresh = t.seen < i;
          t.box = m.box; t.seen = i; t.last = f;
          if (read && fresh) t.held += lasts;
        } else if (!m.loose || m.opacity > 0) tracks.push({ text, box: m.box, first: f, last: f, held: read ? lasts : 0, seen: i });
      }
    });
    for (const t of tracks) {
      // Never settled at all, or decoration: faint words and words that are loose throughout.
      if (!solid.has(t.text)) continue;
      const need = Math.max(0.6, t.text.split(/\s+/).filter(Boolean).length / 3.5), held = t.held, name = quote(t.text);
      if (held >= need - 0.5 / fps) continue;
      const there = frames.filter((f) => f >= t.first && f <= t.last);
      if (Math.max(0, ...there.flatMap((f) => this.marks.get(f).filter((m) => isText(m) && plain(m.text) === t.text).map((m) => m.opacity))) < 0.5) continue;
      for (const f of there) this.note('too-brief', `${t.text}|${t.first}`, f, false, 0, (_, when) => `The words ${name} can be read for only ${held.toFixed(1)}s ${when}. Keep them still and solid for at least ${need.toFixed(1)}s.`);
    }
  }

  // Contrast ----------------------------------------------------------------------------------------------------

  /**
   * Measured from pictures: where the letters are comes from a plain white drawing of them alone, their colour and what
   * touches them from the real frame, so outlines and shadows count.
   */
  async contrast(progress = () => true) {
    const { frames, fps, W, H } = this, groups = new Map();
    frames.forEach((f, i) => { for (const m of this.marks.get(f)) if (isText(m) && !m.loose && m.opacity >= 0.8 && this.settled(m, i)) { const key = `${m.text}|${Math.trunc(midX(m.box) / 40)}|${Math.trunc(midY(m.box) / 40)}`; if (!groups.has(key)) groups.set(key, []); groups.get(key).push([f, m]); } });
    let budget = 60;
    const needs = (m) => m.size < Math.min(W, H) * 0.045 ? 4.5 : 3;
    for (const [key, list] of groups) {
      // Gone within a moment: too brief to read, which is said elsewhere, or on its way out.
      if ((list.at(-1)[0] - list[0][0]) / fps < 0.3 && this.film.frames / fps > 1) continue;
      // The start, the middle and the end, and every second or so of a long stay.
      const n = Math.max(3, Math.min(8, Math.trunc(list.length / fps))), picks = [...new Set(Array.from({ length: n }, (_, i) => Math.round(i * (list.length - 1) / (n - 1))))].sort((a, b) => a - b), soon = Math.max(1, Math.trunc(fps * 0.3)), bad = [];
      const fine = async (p) => { const r = await this.ratio(...list[p]); return r === null || r >= needs(list[p][1]); };
      for (const p of picks) {
        if (budget-- <= 0) break;
        if (!progress(0.9)) throw stopped();
        // Words on their way in or out are not there to be read yet: a moment further in decides.
        if (list.length > soon * 3 && (p === 0 || p === list.length - 1) && !await fine(p) && await fine(p === 0 ? soon : p - soon)) continue;
        const [f, m] = list[p], r = await this.ratio(f, m);
        if (r !== null && r < needs(m)) bad.push([f, r, needs(m)]);
      }
      if (!bad.length) continue;
      // Never readable: said by its best moment. Readable now and then: by its worst.
      const always = bad.length === picks.length, worst = bad.reduce((a, b) => (always ? b[1] > a[1] : b[1] < a[1]) ? b : a), name = quote(list[0][1].text), from = always ? list[0][0] : bad[0][0], to = always ? list.at(-1)[0] : bad.at(-1)[0];
      for (const f of frames) if (f >= from && f <= to) this.note('contrast', key, f, worst[1] < 2, 0, (_, when) => `The words ${name} are hard to see against what is behind them ${when} (contrast ${worst[1].toFixed(1)} to 1, needs ${short(worst[2])}). Change their colour, or give them an outline, a shadow or a box behind.`);
    }
  }
  async ratio(f, m) {
    let real_, alone;
    // Large enough that the letters have an inside.
    const long = Math.max(640, Math.min(1600, 28 / Math.max(1, m.size) * Math.max(this.W, this.H)));
    try {
      const nodes = await this.tidied(await this.film.things.settled(() => this.film.nodes(f / this.fps)), f, { n: 0 });
      real_ = await this.paint(nodes, long); alone = await this.paint(this.isolate(nodes, m.text, 0), long, null, undefined, '#000000');
    } catch { return null; }
    const s = real_.scale, r = Math.max(2, Math.round(m.size * s * 0.045)), W = real_.w, x0 = Math.max(0, Math.trunc(m.box.x * s) - r), x1 = Math.min(W, Math.ceil((m.box.x + m.box.width) * s) + r), y0 = Math.max(0, Math.trunc(m.box.y * s) - r), y1 = Math.min(real_.h, Math.ceil((m.box.y + m.box.height) * s) + r), w = x1 - x0, h = y1 - y0;
    if (w < 4 || h < 4) return null;
    const cover = new Float32Array(w * h), lum = new Float32Array(w * h), wide = new Uint8Array(w * h), close = new Uint8Array(w * h), core = [], ring = [], p = real_.pixels;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = ((y + y0) * W + x + x0) * 4; cover[y * w + x] = alone.pixels[i]; lum[y * w + x] = Math.max(0, Math.min(1, 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2])); }
    // Spread the letters sideways, then up and down, to find what lies next to them.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (cover[y * w + x] > 0.6) for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) wide[y * w + k] = 1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (wide[y * w + x]) for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) close[k * w + x] = 1;
    for (let i = 0; i < w * h; i++) { if (cover[i] > 0.6) core.push(lum[i]); else if (close[i] && cover[i] < 0.08) ring.push(lum[i]); }
    if (core.length < 8 || ring.length < 8) return null;
    core.sort((a, b) => a - b);
    const ink = core[core.length >> 1], all = ring.map((v) => (Math.max(v, ink) + 0.05) / (Math.min(v, ink) + 0.05)).sort((a, b) => a - b);
    // The worst fifth of the surroundings is what makes a letter hard to make out.
    return all[Math.trunc(all.length / 5)];
  }
  /** Only the words that say `text`, in plain white, where they stand. */
  isolate(nodes, text, depth) {
    if (depth > 40) return [];
    const out = [];
    for (const { blur, glow, shadow, mix, effects, tint, stroke, hot, opacity, ...n } of nodes) {
      if (words(n, 'k') === 'group') out.push({ ...n, children: this.isolate(Array.isArray(n.children) ? n.children : [], text, depth + 1) });
      else if (words(n, 'k') === 'text' && words(n, 'text').slice(0, 5000) === text) out.push({ ...n, fill: '#ffffff' });
    }
    return out;
  }

  // Values ------------------------------------------------------------------------------------------------------

  /** As `tidy`, once it is known which of the pictures can be read. */
  async tidied(nodes, f, count) {
    for (;;) {
      const unsure = new Set();
      count.n = 0;
      const out = this.tidy(nodes, f, count, 0, unsure);
      if (!unsure.size) return out;
      for (const src of unsure) {
        let ok = false;
        try { (await decode(await this.film.things.settled(() => this.film.things.file(src)), src)).close(); ok = true; } catch { /* said by tidy */ }
        this.files.set(src, ok);
      }
    }
  }
  /** Says what is wrong with the values, and takes out what would stop the whole frame from being drawn. */
  tidy(nodes, f, count, depth, unsure) {
    if (depth > 40) return nodes;
    const out = [];
    for (let n of nodes) {
      if (++count.n > 20_000) break;
      const kind = n?.k;
      if (typeof kind !== 'string') { this.note('option', 'k', f, true, 0, (_, when) => `Something ${when} has an option called k, which is taken for the kind of thing. Put it inside reveal: { how, k }.`); continue; }
      const known = OPTIONS.get(kind), text = words(n, 'text');
      if (!known) { this.note('unknown-kind', kind, f, true, 0, (_, when) => `There is nothing called ${kind} to draw ${when}.`); continue; }
      const what = kind === 'text' ? `The words ${quote(text)}` : `A ${kind}`;
      for (const [k, v] of Object.entries(n)) {
        if (kind !== 'scene' && !known.has(k)) this.note('unknown-option', `${kind}.${k}`, f, false, 0, (_, when) => { const near = nearest(k, [...known].filter((x) => x !== 'k')); return `${kind} has no option called ${k.slice(0, 30)} (${when}).${near ? ` Did you mean ${near}?` : ' Take it out.'}`; });
        // A circle given by w alone or nothing at all leaves these empty, which is harmless.
        if (NUMBERS.has(k) && typeof v !== 'number' && !(kind === 'ellipse' && (k === 'w' || k === 'h') && n.r === undefined)) this.note('bad-number', `${kind}.${k}`, f, true, 0, (_, when) => `${what} has ${k} that is not a finite number ${when}. Check the sum that makes it, for a division by zero or a missing value.`);
      }
      if (real(n.opacity) && (n.opacity < -0.02 || n.opacity > 1.02)) { const a = n.opacity; this.note('opacity', `${kind}|${text}`, f, false, Math.abs(a), (_, when) => `${what} has an opacity of ${a.toFixed(2)} ${when}. Keep it from 0 to 1.`); }
      for (const k of ['fill', 'stroke', 'hotFill', 'tint']) if (n[k] !== undefined && !readable(n[k])) this.badColor(n[k], what, k, f);
      for (const k of ['glow', 'shadow']) if (n[k]?.color !== undefined && !readable(n[k].color)) this.badColor(n[k].color, what, `${k} colour`, f);
      if (typeof n.mix === 'string' && !MIXES.includes(n.mix)) this.unknown('mix', n.mix, MIXES, f);
      if (n.effects !== undefined) n = { ...n, effects: (Array.isArray(n.effects) ? n.effects : []).filter((e) => { const k = words(e, 'kind'), ok = EFFECTS.includes(k); if (!ok) this.unknown('effect', k, EFFECTS, f); return ok; }) };
      this.sized(n, kind, what, f);
      if (kind === 'text') { const w = Type.wrap(n); if (w !== null && w < number(n, 'size', 80)) this.note('wrap', text, f, true, 0, (_, when) => `${what} wrap at ${Math.trunc(w)}, which breaks the line after every letter or so ${when}. Take wrap out, or give the length of a line in pixels.`); }
      if (kind === 'group') {
        n = { ...n, children: this.tidy(Array.isArray(n.children) ? n.children : [], f, count, depth + 1, unsure) };
        if (Array.isArray(n.mask)) n.mask = this.tidy(n.mask, f, count, depth + 1, unsure);
      } else if (kind === 'image') {
        const src = words(n, 'src');
        if (!this.files.has(src)) unsure.add(src);
        else if (!this.files.get(src)) { this.note('missing-picture', src, f, true, 0, (_, when) => `The picture "${src.slice(0, 60)}" ${when} is not there or cannot be read. Put it beside the film.`); continue; }
      } else if (kind === 'dots') {
        const list = Array.isArray(n.list) ? n.list : [];
        if (list.length > 50_000) this.note('too-many', 'dots', f, false, list.length, (v, when) => `${v} dots in one go ${when} is slow to draw. Use fewer.`);
        if (list.slice(0, 5000).some((d) => Array.isArray(d) && d.includes(null))) this.note('bad-number', 'dots.list', f, true, 0, (_, when) => `Some dots have a place that is not a finite number ${when}.`);
      } else if (kind === 'path' && Array.isArray(n.d) && n.d.some((d) => Array.isArray(d) && d.includes(null))) this.note('bad-number', 'path.d', f, true, 0, (_, when) => `A path has a point that is not a finite number ${when}.`);
      out.push(n);
    }
    return out;
  }
  badColor(c, what, where, f) { const shown = typeof c === 'string' ? `"${c.slice(0, 20)}"` : 'given'; this.note('colour', `${where}|${shown}`, f, true, 0, (_, when) => `${what} has a ${where} ${shown} that cannot be read ${when}. Write colours as #rgb, #rrggbb or #rrggbbaa.`); }
  unknown(what, name, list, f) { const near = nearest(name, list); this.note('unknown-option', `${what}.${name}`, f, false, 0, (_, when) => `There is no ${what} called ${name.slice(0, 30)} (${when}).${near ? ` Did you mean ${near}?` : ` The ones there are: ${list.join(', ')}.`}`); }
  /** Nothing to see: never any size, for more than a second (waiting to grow is fine), or less than none. */
  sized(n, kind, what, f) {
    const keys = { rect: ['w', 'h'], image: ['w', 'h'], sim: ['w', 'h'], scene: ['w', 'h'], ellipse: ['w', 'h'], star: ['r'], text: ['size'] }[kind] ?? [];
    for (const k of keys) {
      const v = n[k];
      if (typeof v !== 'number') continue;
      const id = `${kind}.${k}|${words(n, 'text')}|${Math.trunc(number(n, 'x', 0))},${Math.trunc(number(n, 'y', 0))}`;
      if (v > 0) this.grown.add(id);
      else if (v < -0.001) this.note('size', id, f, false, 0, (_, when) => `${what} has a ${k} below zero ${when}.`);
      else { if (!this.empties.has(id)) this.empties.set(id, []); this.empties.get(id).push([f, what, k]); }
    }
  }

  // Sound -------------------------------------------------------------------------------------------------------

  listen(l, r, loop) {
    const n = Math.min(l.length, r.length), end = this.film.frames - 1;
    if (!n) return;
    let peak = 0, run = 0, first = -1, clipped = 0, broken = false, tail = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      if (!Number.isFinite(v)) broken = true;
      if (v > peak) peak = v;
      if (v >= 0.999) { if (++run >= 3) { clipped++; if (first < 0) first = i; } } else run = 0;
      if (i >= n - 96 && v > tail) tail = v;
    }
    if (broken) this.note('sound', 'broken', 0, true, 0, () => 'The sound has values that are not numbers. Check the numbers given to sound().');
    if (this.film.score.length && peak < 0.001) this.note('silent', 'silent', 0, false, 0, () => 'Sounds are written but nothing can be heard. Check their times are inside the film and their volume is not zero.');
    if (clipped > 0) { const f = Math.min(end, Math.trunc(first / RATE * this.fps)); this.note('clipping', 'clipping', f, true, 0, () => `The sound clips ${this.clock(f)} and on (${clipped} samples at full level). Turn the loudest sounds down.`); }
    if (loop ? Math.abs(l[n - 1] - l[0]) > 0.1 || Math.abs(r[n - 1] - r[0]) > 0.1 : tail > 0.05) this.note('click', 'click', end, false, 0, () => loop ? 'The sound jumps where the loop starts again, which clicks. Fade the last sounds out.' : 'The sound is cut off while still loud at the end, which clicks. End the last sounds earlier or fade them out.');
  }
  /** A sharp sound wants something to see. */
  hits(cuts) {
    for (const n of this.film.score.slice(0, 2000)) {
      const kind = words(n, 'kind'), f = Math.round(number(n, 'at', 0) * this.fps);
      if (!['hit', 'impact', 'strike', 'click', 'pop', 'kick'].includes(kind) || f <= 0 || f >= this.film.frames) continue;
      // A kick keeps time on its own; it is only asked to show at a cut.
      if (kind === 'kick' && !cuts.some((c) => Math.abs(c - f) <= 2)) continue;
      let seen = 0, moved = false;
      for (let g = f - 2; g <= f + 2; g++) { const c = this.change.get(g); if (this.marks.has(g - 1) && c) { seen++; if (c.most > 0.02) moved = true; } }
      if (seen > 0 && !moved) this.note('hit', `${kind}|${f}`, f, false, 0, () => `A ${kind} is heard at ${this.clock(f)} but nothing changes in the picture. Move something on that beat, or move the sound.`);
    }
  }
}

/**
 * The rule for flashing light (WCAG 2.3.1): a flash is a rise and a fall in brightness of a tenth or more where the dark side is under 0.8,
 * or the same into and out of strong red; more than three a second over a quarter of the picture is harmful.
 */
class Flash {
  low = new Float32Array(0); turns = []; last = 0; most = 0; from = 0;
  see(g, f, red, window) {
    const n = g.length / 3, fresh = this.low.length !== n;
    if (!n) return false;
    if (fresh) { this.low = new Float32Array(n); this.high = new Float32Array(n); this.way = new Int8Array(n); this.up = new Int32Array(n).fill(-100); this.down = new Int32Array(n).fill(-100); }
    const { low, high, way, up, down } = this, step = red ? 20 : 0.1;
    let ups = 0, downs = 0;
    for (let i = 0; i < n; i++) {
      const r = g[i * 3], gr = g[i * 3 + 1], b = g[i * 3 + 2];
      // How red, counted only where the colour is nearly all red.
      const v = red ? (r >= 0.8 * (r + gr + b) && r > 0 ? Math.max(0, r - gr - b) * 320 : 0) : 0.2126 * r + 0.7152 * gr + 0.0722 * b;
      if (fresh) { low[i] = v; high[i] = v; continue; }
      const w = way[i];
      if (w >= 0 && v > high[i]) high[i] = v;
      if (w <= 0 && v < low[i]) low[i] = v;
      if (w <= 0 && v - low[i] >= step && (red || low[i] < 0.8)) { way[i] = 1; high[i] = v; up[i] = f; } else if (w >= 0 && high[i] - v >= step && (red || v < 0.8)) { way[i] = -1; low[i] = v; down[i] = f; }
      if (f - up[i] < 3) ups++;
      if (f - down[i] < 3) downs++;
    }
    while (this.turns.length && this.turns[0] <= f - window) this.turns.shift();
    const area = Math.trunc(n / 4);
    if (ups >= area && this.last !== 1) this.last = 1; else if (downs >= area && this.last !== -1) this.last = -1; else return false;
    this.turns.push(f);
    if (this.turns.length < 7) return false;
    this.most = this.turns.length; this.from = this.turns[0];
    return true;
  }
}
