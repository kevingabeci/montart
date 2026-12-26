// Writes the finished film. Every frame is drawn by the compositor and handed to main, which writes H.264 and AAC and sets
// the loudness to -14 LUFS; the sound is mixed here by the same plan the player follows.
import { EditError } from '../core/edl.js';
import { Compositor, Painter } from './compositor.js';
import { Builder, SoundReader, baseOf, filmSound } from './mix.js';

const kindMaker = (key, id, blurb, ending) => Object.freeze({ key, id, rawValue: id, blurb, ending, toString: () => id });
export const Codec = { h264: 'H.264', hevc: 'HEVC', prores: 'ProRes 422' };
/** Name on screen and shape; null keeps the film's own. */
export const Shape = { film: ['As the Film', null], wide: ['16:9', 16 / 9], tall: ['9:16', 9 / 16], square: ['1:1', 1], portrait: ['4:5', 0.8], cinema: ['21:9', 21 / 9] };
export const Fit = { follow: 'Follow the Person', fixed: 'Fixed Place', soft: 'Whole Picture' };
const keyOf = (table, v, usual) => v == null ? usual : Object.hasOwn(table, v) ? v : Object.keys(table).find(k => (Array.isArray(table[k]) ? table[k][0] : table[k].id ?? table[k]) === v) ?? usual;
export const ExportKind = {
  youtube: kindMaker('youtube', 'YouTube', 'Full size, high quality.', () => 'mp4'),
  short: kindMaker('short', 'Short', 'Tall 1080 by 1920, at most 3 minutes.', () => 'mp4'),
  draft: kindMaker('draft', 'Draft', '720p, quick and small.', () => 'mp4'),
  custom: kindMaker('custom', 'Custom', 'Your own shape, size and format.', o => keyOf(Codec, o?.codec, 'h264') === 'prores' ? 'mov' : 'mp4'),
  gif: kindMaker('gif', 'GIF', 'A small moving picture without sound, at most 30 seconds.', () => 'gif'),
  sound: kindMaker('sound', 'Sound Only', 'Only what is heard, as M4A.', () => 'm4a'),
};
/** What the person may choose beyond the presets. `side` is the short side in pixels; null keeps the film's own. */
export const ExportOptions = (o = {}) => ({ shape: keyOf(Shape, o.shape, 'film'), side: o.side ?? null, codec: keyOf(Codec, o.codec, 'h264'), fit: keyOf(Fit, o.fit, 'fixed') });

/** One piece's frames, one after another, each as { data, width, height }. */
class Strip {
  #reader = null; #at = 0; #now = null; #work = Promise.resolve();
  constructor(api, piece, media, fps, size) {
    Object.assign(this, { api, piece, size, held: piece.count === 1 && piece.length > 1 });
    // Slower than it was filmed, the frames in between are shown too.
    const rate = piece.count / piece.length;
    this.fine = !this.held && rate < 1 && media.fps > fps * 1.01 ? Math.max(1, Math.min(Math.floor(240 / fps), Math.ceil(1 / rate))) : 1;
    this.fps = fps * this.fine;
  }
  #index(f) { const p = this.piece; return this.held ? p.from : Math.floor((p.from + (f - p.at) * p.count / p.length) * this.fine + 1e-6); }
  open(f) {
    return this.opening ??= (async () => {
      this.#at = this.#index(f) - 1;
      const { reader } = await this.api.invoke('source.open', { id: this.piece.src, from: this.#at + 1, fps: this.fps, w: this.size.w, h: this.size.h });
      if (this.closed) await this.api.invoke('source.close', { reader }); else this.#reader = reader;
    })();
  }
  frame(f) {
    return this.#work = this.#work.then(async () => {
      await this.open(f);
      const want = this.#index(f);
      while (this.#at < want && !this.ended) {
        const d = await this.api.invoke('source.next', { reader: this.#reader });
        // After the last picture it stays.
        if (!d) { this.ended = true; break; }
        this.#at++; this.#now = { data: d, width: this.size.w, height: this.size.h, stamp: this.#at };
      }
      return this.#now;
    });
  }
  async close() { this.closed = true; await this.opening?.catch(() => {}); if (this.#reader) { const reader = this.#reader; this.#reader = null; await this.api.invoke('source.close', { reader }).catch(() => {}); } }
}

/** How large a piece has to be read so that nothing of it is lost in the finished picture. */
function sizeFor(built, slot, piece) {
  const m = built.sources[piece.src], { width: W, height: H } = m.size, { input, size } = built;
  let s = 0;
  if (slot.startsWith('lane:')) {
    const v = built.laid.find(x => `lane:${x[0].id}` === slot)[0];
    for (const i of [0, v.dur - 1]) { const r = Painter.box(v, i, m.size, size); s = Math.max(s, r.width / W, r.height / H); }
    s *= 1.1;
  } else {
    const crop = input.path?.length || input.crop != null ? 0.5 : null, end = piece.at + piece.length;
    for (const p of built.placed) if (p.clip.src === piece.src && (slot === 'tail' || (p.at < end && p.end > piece.at))) for (const k of [0, 1]) s = Math.max(s, Painter.fit(p.clip, W, H, k, size, { crop, soft: !!input.soft }).shrink);
  }
  const k = Math.min(1, s || 1, 8192 / Math.max(W, H)), even = x => Math.max(2, Math.round(x * k / 2) * 2);
  return { w: even(W), h: even(H) };
}

/** Every `step`th frame from `from` to `to`, read exactly: gives { f, get } where `get` is what `compositor.draw` takes. */
export async function* frames(built, { from = 0, to = built.total, step = 1, api = globalThis.montart, signal = null } = {}) {
  const strips = new Map(), lists = [['main', built.main], ['tail', built.tail], ...[...built.lanes].map(([id, p]) => [`lane:${id}`, [p]])];
  const strip = (slot, p) => { let s = strips.get(p); if (!s) strips.set(p, s = new Strip(api, p, built.sources[p.src], built.fps, sizeFor(built, slot, p))); return s; };
  try {
    for (let f = from; f < to; f += step) {
      signal?.throwIfAborted();
      const now = new Map();
      await Promise.all(lists.flatMap(([slot, list]) => list.map(async p => {
        if (p.at >= to || p.at + p.length <= from || built.sources[p.src]?.picture) return;
        if (f >= p.at && f < p.at + p.length) now.set(slot, await strip(slot, p).frame(f));
        // The next one is opened a little before it is needed.
        else if (p.at > f && p.at <= f + 20) strip(slot, p).open(p.at + (step - (p.at - from) % step) % step).catch(() => {});
      })));
      yield { f, get: slot => now.get(slot) };
      for (const [p, s] of strips) if (p.at + p.length <= f + step) { strips.delete(p); s.close(); }
    }
  } finally { await Promise.all([...strips.values()].map(s => s.close())); }
}

export class Exporter {
  static renderSize(kind, options = {}, source) {
    const even = x => Math.round(x / 2) * 2, { width: w, height: h } = source, o = ExportOptions(options);
    switch (keyOf(ExportKind, kind?.key ?? kind)) {
      case 'youtube': return { width: even(w), height: even(h) };
      case 'short': return { width: 1080, height: 1920 };
      case 'draft': { const s = Math.min(1, 720 / h); return { width: even(w * s), height: even(h * s) }; }
      case 'custom': {
        const ratio = Shape[o.shape][1] ?? w / Math.max(1, h), side = o.side ?? Math.trunc(Math.min(w, h));
        return ratio >= 1 ? { width: Math.min(8192, even(side * ratio)), height: even(side) } : { width: even(side), height: Math.min(8192, even(side / ratio)) };
      }
      default: { const s = Math.min(1, 480 / Math.max(w, h)); return { width: Math.max(2, even(w * s)), height: Math.max(2, even(h * s)) }; }
    }
  }

  /** Writes the film `input` describes to the file `to`. `range` { from, to } in frames; `crop` and `path` say where a tall picture looks. Gives { url, path, name, loudness, warnings }. */
  static async run(input, kind, { range = null, crop = 0.5, path = null, options = {}, to, progress = () => {}, signal = null, api = globalThis.montart } = {}) {
    const k = keyOf(ExportKind, kind?.key ?? kind), o = ExportOptions(options), e = input.edit, base = baseOf(input);
    if (!k) throw new EditError('Montart does not know that kind of export');
    if (!base) throw new EditError('the video for this edit is missing');
    const from = range?.from ?? 0, end = range?.to ?? e.total, long = (end - from) / e.fps;
    if (k === 'short' && long > 180.05) throw new EditError('a Short can be at most 3 minutes; mark a stretch with I and O first');
    if (k === 'gif' && long > 30.05) throw new EditError('a GIF can be at most 30 seconds; mark a stretch with I and O first');
    const size = Exporter.renderSize(k, o, base.size);
    const reshaped = k === 'short' || (k === 'custom' && Math.abs(size.width / size.height - base.size.width / base.size.height) > 0.01);
    const built = await Builder.build({ ...input, size, muted: new Set(), crop: reshaped && o.fit !== 'soft' ? crop : null, path: reshaped && o.fit === 'follow' ? path : null, soft: reshaped && o.fit === 'soft' });
    if (k === 'sound' && !built.tracks.length) throw new EditError('this film has no sound');
    signal?.throwIfAborted();
    const job = await api.invoke('export.start', { kind: ExportKind[k].id, options: o, range: { from, to: end }, fps: e.fps, frames: e.total, width: base.size.width, height: base.size.height, path: to });
    let compositor = null;
    try {
      const sound = async () => {
        if (k === 'gif' || !built.tracks.length) return;
        let done = 0; const all = Math.max(1, long * 48000 * 2);
        for await (const part of filmSound(built, from, end, new SoundReader(api), { signal })) {
          await api.invoke('export.audio', { job: job.job, wav: part, headroom: built.headroom });
          done += part.length;
          if (k === 'sound') progress(Math.min(1, done / all));
        }
      };
      await sound();
      if (k !== 'sound') {
        compositor = new Compositor();
        await compositor.load({ ...built.input, built });
        let written = Promise.resolve();
        for await (const { f, get } of frames(built, { from, to: end, step: job.step ?? 1, api, signal })) {
          const rgba = compositor.pixels(f, get);
          if (!rgba) throw new EditError('the graphics card stopped; try the export again');
          await written;
          written = api.invoke('export.frame', { job: job.job, rgba });
          written.catch(() => {}); // told when the next one is handed over
          progress(Math.max(0, Math.min(1, (f - from) / Math.max(1, end - from))));
        }
        await written;
      }
      signal?.throwIfAborted();
      const r = await api.invoke('export.finish', { job: job.job });
      progress(1);
      return { url: r.path, path: r.path, name: r.name, loudness: r.loudness ?? null, warnings: r.warnings ?? [] };
    } catch (error) { await api.invoke('export.cancel', { job: job.job }).catch(() => {}); throw error; } finally { compositor?.close(); }
  }
}
