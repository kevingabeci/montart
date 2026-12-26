// The checks before an export: cut-off and overlapping text, empty pictures, cuts inside words, sounds in each other's way.
import { EditError, LAYERS, SOUND_KINDS } from '../core/edl.js';
import { CAPTION_LOOKS, TEXT_LOOKS } from '../core/words.js';
import { Compositor } from './compositor.js';
import { frames } from './exporter.js';
import { Builder, SoundReader, baseOf, duckDb, soundOf } from './mix.js';
import { Overlay, captionPlace, letters } from './overlay.js';

const problem = (from, to, text) => ({ id: `${from}-${text}`, from, to, text });
const short = (s, n = 40) => letters(s).slice(0, n).join('');
/** The loudest of ten values from `i` on. */
const loudest = (p, i) => { let m = 0; for (let j = i; j <= Math.min(p.length - 1, i + 9); j++) m = Math.max(m, p[j]); return m; };

export const FilmCheck = {
  /** Everything that can be told from the edit list alone. */
  words(e, words, size) {
    const out = [], { width: W, height: H } = size;
    const box = (text, { x, y, share, weight, boxed, from, to }) => {
      const l = Overlay.laid(text, share, weight, boxed, size), dx = boxed ? l.font * 0.4 : 0, dy = boxed ? l.font * 0.2 : 0;
      return { name: short(text), from, to, left: x * W - l.size.width / 2 - dx, right: x * W + l.size.width / 2 + dx, top: y * H - l.size.height / 2 - dy, bottom: y * H + l.size.height / 2 + dy };
    };
    const texts = [];
    for (const t of e.texts) {
      const at = e.anchorAt(t.clip, t.f), l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS.title;
      if (at != null) texts.push(box(t.text, { x: t.x, y: t.y, share: l.size * (t.size ?? 1), weight: l.weight, boxed: l.boxed, from: at, to: Math.min(e.total, at + t.dur) }));
    }
    const look = CAPTION_LOOKS[e.captions.style], place = captionPlace(e);
    const cues = look ? e.captionCues(words).map(c => box(e.captions.caps ?? look.caps ? c.text.toUpperCase() : c.text, { x: 0.5, y: place.y, share: place.share, weight: look.weight, boxed: look.boxed, from: c.at, to: c.end })) : [];
    const ex = W * 0.015, ey = H * 0.015;
    for (const b of [...texts, ...cues]) if (b.left < ex || b.right > W - ex || b.top < ey || b.bottom > H - ey) out.push(problem(b.from, b.to, `The text "${b.name}" runs off the picture or touches its edge.`));
    texts.forEach((a, i) => {
      for (const b of [...texts.slice(i + 1), ...cues]) if (a.from < b.to && b.from < a.to && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
        out.push(problem(Math.max(a.from, b.from), Math.min(a.to, b.to), `"${a.name}" and "${b.name}" lie over each other.`));
      }
    });
    // A cut that lands inside a spoken word.
    const placed = e.placed;
    for (const p of placed) {
      const list = words[p.clip.src] ?? [], before = placed[p.index - 1]?.clip, after = placed[p.index + 1]?.clip;
      const inside = f => list.find(w => w.s * e.fps + 2 < f && w.e * e.fps - 2 > f);
      let w;
      if (before && (before.src !== p.clip.src || before.out !== p.clip.inF) && (w = inside(p.clip.inF))) out.push(problem(p.at, p.at + 1, `The cut here starts in the middle of the word "${w.t}".`));
      if (after && (after.src !== p.clip.src || after.inF !== p.clip.out) && (w = inside(p.clip.out))) out.push(problem(p.end - 1, p.end, `The cut here chops the end of the word "${w.t}".`));
      if (p.end - p.at < Math.trunc(e.fps / 8) && placed.length > 1) out.push(problem(p.at, p.end, `This piece lasts only ${p.end - p.at} frames, so it flashes by.`));
    }
    return out;
  },

  /** Voice, music and effects against each other. `peaks` has a hundred values a second, by "v1/voice"; `added` the same for each sound file laid over the film. */
  sound(e, layers, peaks, added = {}, ducked = false) {
    const out = [], laid = e.sounds.map(s => [s, e.anchorAt(s.clip, s.f)]).filter(x => x[1] != null);
    const over = (kind, f) => {
      if (layers.length > 1 && e.layers[kind]?.mute) return 0;
      const more = layers.length > 1 ? e.layers[kind]?.db ?? 0 : 0;
      let top = 0;
      for (const [s, at] of laid) {
        const p = added[s.file];
        if (s.kind !== kind || f < at || f >= at + s.dur || !p) continue;
        const i = Math.trunc((f - at) / e.fps * 100);
        if (i < p.length) top = Math.max(top, loudest(p, i) * 10 ** ((s.db + more) / 20));
      }
      return top;
    };
    const step = Math.max(1, Math.trunc(e.fps / 10)), points = Object.fromEntries(LAYERS.map(l => [l, e.pointsOf(l)])), hard = [], loud = [], silent = [];
    // Speech rises and falls all the time, so music is weighed against the voice over a second and a half.
    const spoken = [], played = [], at = [];
    for (let f = 0; f < e.total; f += step) {
      const s = e.toSource(f);
      if (!s) continue;
      const i = Math.trunc(s.f / e.fps * 100);
      const level = l => {
        const p = peaks[`${s.src}/${l}`];
        if (!p || i < 0 || i >= p.length) return 0;
        const db = e.gain(l, f, points[l]);
        return Number.isFinite(db) ? loudest(p, i) * 10 ** (db / 20) : 0;
      };
      const voice = Math.max(level('voice'), over('voice', f)), speaking = voice > 0.05;
      let music = level('music'), laidMusic = over('music', f);
      if (speaking && e.duck) { music *= 10 ** (duckDb(e.duck, ducked) / 20); laidMusic *= 10 ** (e.duck.db / 20); }
      music = Math.max(music, laidMusic);
      at.push(f); spoken.push(voice); played.push(music);
      if (speaking && Math.max(level('fx'), over('fx', f)) > voice * 1.4) loud.push(f);
      if (layers.every(l => level(l) < 0.003) && SOUND_KINDS.every(k => over(k, f) < 0.003)) silent.push(f);
    }
    for (let i = 0; i < at.length; i++) {
      if (!(spoken[i] > 0.05)) continue;
      const a = Math.max(0, i - 7), b = Math.min(at.length - 1, i + 7), power = v => { let s = 0; for (let j = a; j <= b; j++) s += v[j] * v[j]; return Math.sqrt(s / (b - a + 1)); };
      if (power(played) > power(spoken) * 0.6) hard.push(at[i]);
    }
    const stretches = (list, gap, least, text) => { for (const [a, b] of FilmCheck.joined(list, Math.trunc(gap * e.fps))) if (b - a + step >= least * e.fps) out.push(problem(a, Math.min(e.total, b + step), text)); };
    stretches(hard, 2, 1.5, 'The music is nearly as loud as the voice.');
    stretches(loud, 0.3, 0.3, 'A sound effect covers the voice.');
    stretches(silent, 0, 2, 'There is no sound at all here.');
    return out;
  },

  /** True when this PC can read words in a picture. Windows has it built in; the window turns it on with the TextDetector feature. */
  get reads() { return typeof globalThis.TextDetector === 'function'; },

  /** Looks at the finished picture: every frame for emptiness, two a second for words that touch the edge. */
  async picture(input, progress = () => {}, signal = null) {
    const e = input.edit, base = baseOf(input);
    if (!base) return [];
    const size = { width: 960, height: Math.max(2, Math.round(960 * base.size.height / base.size.width / 2) * 2) }, { width: w, height: h } = size;
    const built = await Builder.build({ ...input, size }), film = new Compositor(), empty = [], edge = [], said = new Map();
    let reader = FilmCheck.reads ? new globalThis.TextDetector() : null, next = 0, told = 0;
    try {
      await film.load({ ...built.input, built });
      for await (const { f, get } of frames(built, { signal })) {
        const px = film.pixels(f, get);
        if (!px) throw new EditError('reading the film failed');
        if (FilmCheck.flat(px, w, h)) empty.push(f);
        if (reader && f >= next) {
          next = f + Math.max(1, Math.trunc(e.fps / 2));
          try {
            for (const r of await reader.detect(new ImageData(new Uint8ClampedArray(px.buffer), w, h))) {
              const b = r.boundingBox, t = r.rawValue ?? '';
              if (t.length <= 2 || b.height < h * 0.025) continue;
              if (b.x / w < 0.006 || (b.x + b.width) / w > 0.994 || b.y / h < 0.006 || (b.y + b.height) / h > 0.994) { if (edge.at(-1) !== f) edge.push(f); said.set(f, t); }
            }
          } catch (error) { console.warn(`words in the picture cannot be read: ${error.message}`); reader = null; }
        }
        if (f - told > 30) { told = f; progress(Math.min(1, f / Math.max(1, e.total))); }
      }
    } finally { film.close(); }
    // Words that only pass the edge while the picture moves are fine; words that stay there are not.
    const found = [];
    for (const [a, b] of FilmCheck.joined(edge, Math.trunc(e.fps * 0.6))) if (b - a >= e.fps) found.push(problem(a, b + 1, `Words in the picture touch the edge: "${short(said.get(a) ?? '')}".`));
    for (const [a, b] of FilmCheck.joined(empty, 1)) {
      if (b - a < 1) continue;
      // A fade that was asked for is not a fault.
      const plain = t => t && ['black', 'white'].includes(t.type);
      const asked = e.placed.some(p => (plain(p.clip.enter) && a >= p.at - 1 && b <= p.at + p.clip.enter.dur) || (plain(p.clip.leave) && b <= p.end + 1 && a >= p.end - p.clip.leave.dur));
      if (!asked) found.push(problem(a, b + 1, `The picture is empty for ${b - a + 1} frames.`));
    }
    return found;
  },

  /** One even colour, or nearly. Told by brightness on the scale films are stored in, 16 to 235. */
  flat(px, w, h) {
    let lo = 255, hi = 0;
    for (let y = 2; y < h - 2; y += 6) for (let x = 2; x < w - 2; x += 6) {
      const k = (y * w + x) * 4, v = Math.round(16 + (px[k] * 0.2126 + px[k + 1] * 0.7152 + px[k + 2] * 0.0722) * 219 / 255);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      if (hi - lo > 10) return false;
    }
    return true;
  },
  /** Runs of frames that lie close together, as [first, last]. */
  joined(list, gap) {
    if (!list.length) return [];
    let step = Infinity;
    for (let i = 1; i < list.length; i++) step = Math.min(step, list[i] - list[i - 1]);
    step = Math.max(1, Number.isFinite(step) ? step : 1);
    const out = [[list[0], list[0]]];
    for (const f of list.slice(1)) { const last = out.at(-1); if (f - last[1] <= Math.max(step, gap)) last[1] = f; else out.push([f, f]); }
    return out;
  },
  /** Loudest sample of each hundredth of a second of a whole sound. */
  async peaks(url, seconds, reader = new SoundReader()) {
    const n = Math.floor(seconds * 100), out = new Float32Array(n);
    for (let a = 0; a < n; a += 1000) {
      const count = Math.min(1000, n - a), s = await reader.read(url, a * 480, count * 480);
      for (let i = 0; i < count; i++) { let m = 0; for (let j = i * 480; j < (i + 1) * 480; j++) m = Math.max(m, Math.abs(s.l[j] + s.r[j]) / 2); out[a + i] = Math.min(1, m); }
    }
    return out;
  },
};

export const modelExtension = {
  /** All the checks on the film as it is edited now. */
  async checkFilm(signal = null) {
    const p = this.project, e = this.shown;
    if (!p || !e) throw new EditError('open a video first');
    const id = p.ref.id, rev = this.state?.edit.rev ?? null;
    this.filmCheck = 0;
    try {
      const heard = { ...this.peaks }, input = this.buildInput(e), layers = this.layers, base = this.media[e.base];
      for (const src of new Set(e.clips.map(c => c.src))) {
        const m = this.media[src];
        if (m) for (const l of Builder.layers(m)) heard[`${src}/${l}`] ??= await this.peaksOf(src, l);
      }
      const size = base?.size ?? { width: 1920, height: 1080 }, added = {}, found = FilmCheck.words(e, this.words, size), reader = new SoundReader(this.api);
      for (const s of e.sounds) {
        const at = e.anchorAt(s.clip, s.f);
        if (added[s.file] || at == null) continue;
        const { url, seconds } = await soundOf(input, s.file);
        if (seconds > 0) added[s.file] = await FilmCheck.peaks(url, seconds, reader);
        else found.push(problem(at, Math.min(e.total, at + s.dur), `The sound "${short(s.name)}" is missing from this PC, so nothing is heard here.`));
      }
      found.push(...FilmCheck.sound(e, layers, heard, added, base?.ducked ?? false));
      found.push(...await FilmCheck.picture({ ...input, muted: null }, x => { if (this.filmCheck !== null) this.filmCheck = x; }, signal));
      found.sort((a, b) => a.from - b.from);
      if (this.project?.ref.id === id) this.set({ problems: found, checkedRev: rev });
      return found;
    } finally { this.filmCheck = null; }
  },
};
