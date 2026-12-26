// Lines up the film: which piece of which video and sound is heard and seen when, and how loud. The player and the export
// both follow the same plan, so they show the same film. Also puts a new film's voice, music and effects together.
import { EditError, JOINS, LAYERS, jsRound } from '../core/edl.js';

export const RATE = 48000;
const framesAt = (m, rate) => Math.abs(rate - m.fps) < 0.01 ? m.frames : Math.max(1, Math.round(m.frames / m.fps * rate));
const stemsOf = m => m.stems ?? {};
const noStems = m => Object.keys(stemsOf(m)).length === 0;

/** A film Montart made has music that already goes lower under its voice, so the usual 8 dB takes nothing more off it. */
export const duckDb = (d, ducked) => ducked ? Math.min(0, d.db + 8) : d.db;
/** How long two pictures are seen at once at the start of a clip: never more than the clip. */
export const joinLength = p => Math.min(p.clip.enter?.dur ?? 0, Math.max(1, p.end - p.at));
export const isJoined = p => p.index > 0 && !!p.clip.enter && JOINS.includes(p.clip.enter.type);
/** The version the film is an edit of. It gives the film its shape and its sound layers, whatever comes first. */
export const baseOf = input => input.sources[input.edit.base] ?? (input.edit.clips[0] ? input.sources[input.edit.clips[0].src] : undefined) ?? null;

/** How loud a list of knots [frame, volume] is at a frame. */
export function volumeAt(knots, f) {
  if (!knots.length) return 1;
  let a = 0, b = knots.length - 1;
  if (f <= knots[0][0]) return knots[0][1];
  if (f >= knots[b][0]) return knots[b][1];
  while (b - a > 1) { const m = (a + b) >> 1; if (knots[m][0] <= f) a = m; else b = m; }
  const [x, v] = knots[a], [y, w] = knots[b];
  return y > x ? v + (w - v) * (f - x) / (y - x) : w;
}

export const Builder = {
  layers: m => noStems(m) ? ['voice'] : LAYERS.filter(l => stemsOf(m)[l]),

  /** Drops the knots a straight line already passes through. */
  thin(list, within = 0.003) {
    if (list.length <= 2) return list;
    const keep = new Uint8Array(list.length), open = [[0, list.length - 1]];
    keep[0] = 1; keep[list.length - 1] = 1;
    while (open.length) {
      const [a, b] = open.pop();
      if (b - a < 2) continue;
      const [x, y] = list[a], width = list[b][0] - x, rise = list[b][1] - y;
      let worst = within, at = -1;
      for (let i = a + 1; i < b; i++) {
        const off = Math.abs(list[i][1] - (width > 0 ? y + rise * (list[i][0] - x) / width : y));
        if (off > worst) { worst = off; at = i; }
      }
      if (at > 0) { keep[at] = 1; open.push([a, at], [at, b]); }
    }
    return list.filter((_, i) => keep[i]);
  },

  /**
   * `input`: { edit, sources, words, peaks, muted: Set, sounds, size?, crop?, path?, soft?, cleaned: { src: url } }.
   * Gives { input, edit, fps, total, base, size, placed, laid, main, tail, lanes: Map(id, piece), tracks: [{ layer, pieces, knots }], headroom }.
   * A piece { src, url, from, count, at, length } shows or plays `count` frames from `from` over `length` frames of the film from `at`.
   */
  async build(input) {
    const e = input.edit, placed = e.placed, T = e.total, base = baseOf(input), fps = e.fps, sources = input.sources;
    if (!base) throw new EditError('the video for this edit is missing');
    const muted = new Set(input.muted ?? []), cleaned = input.cleaned ?? {};
    const put = (list, m, url, from, count, at, length, sound = false) => {
      const have = framesAt(m, fps);
      // Sound may go on a little after the last picture.
      const fits = Math.min(count, have + (sound ? 1 : 0) - from);
      if (fits <= 0 || from < 0) return;
      const p = { src: m.id, url, from, count: fits, at, length: fits === count ? length : Math.max(1, Math.round(length * fits / count)) }, last = list.at(-1);
      // Two pieces that simply go on are one.
      if (last && last.url === url && last.from + last.count === from && last.at + last.length === at && last.count === last.length && p.count === p.length) { last.count += p.count; last.length += p.length; }
      else list.push(p);
    };
    const main = [], tail = [], lanes = new Map();
    for (const p of placed) {
      const m = sources[p.clip.src];
      if (!m) throw new EditError(`there is no video for ${p.clip.src}`);
      put(main, m, m.url, p.clip.inF, p.clip.out - p.clip.inF, p.at, p.end - p.at);
    }
    // Where two pictures are joined, the clip before plays on under the next one.
    for (const p of placed) {
      if (!isJoined(p)) continue;
      const before = placed[p.index - 1].clip, d = joinLength(p), m = sources[before.src];
      if (!m) continue;
      const want = Math.max(1, jsRound(d * before.rate)), have = framesAt(m, fps) - before.out;
      if (before.hold == null && have >= want) put(tail, m, m.url, before.out, want, p.at, d);
      // No film left after the cut: its last picture stands still.
      else put(tail, m, m.url, Math.max(0, before.out - 1), 1, p.at, d);
    }
    const laid = e.overlays.map(v => [v, e.anchorAt(v.clip, v.f)]).filter(x => x[1] != null);
    for (const [v, at] of laid) {
      const m = v.kind === 'media' && v.src ? sources[v.src] : null;
      if (!m || m.picture) continue;
      const count = Math.min(v.dur, T - at, framesAt(m, fps) - v.inF);
      if (count < 1) continue;
      const list = []; put(list, m, m.url, v.inF, count, at, count);
      if (list[0]) lanes.set(v.id, list[0]);
    }

    // Sound: one track per layer, or the film's own sound as the one layer.
    const names = Builder.layers(base), keepMusic = !!e.musicRuns && !!stemsOf(base).music, tracks = [];
    for (const layer of names) {
      const pieces = [];
      if (keepMusic && layer === 'music') put(pieces, base, stemsOf(base).music, e.clips.find(c => c.src === base.id)?.inF ?? 0, T, 0, T, true);
      else for (const p of placed) {
        const m = sources[p.clip.src];
        // A clip without layers is heard once, on the voice's track. A held picture is silent.
        if (!m || p.clip.hold != null) continue;
        let url = noStems(m) ? layer === names[0] && m.hasSound !== false ? m.url : null : stemsOf(m)[layer];
        if (!url) continue;
        if (layer === 'voice' && cleaned[p.clip.src]) url = cleaned[p.clip.src];
        put(pieces, m, url, p.clip.inF, p.clip.out - p.clip.inF, p.at, p.end - p.at, true);
      }
      if (pieces.length) tracks.push({ layer, pieces, knots: [] });
    }

    // How far "under the voice" each frame is, 0 to 1.
    let under = null;
    const duck = e.duck;
    if (duck && (names.includes('music') || e.sounds.some(s => s.kind === 'music'))) {
      const near = new Float64Array(T).fill(duck.fade);
      for (const p of placed) {
        const pk = input.peaks?.[p.clip.src] ?? [];
        for (let f = p.at; f < p.end; f++) {
          const i = Math.trunc((p.clip.inF + (f - p.at) * p.clip.rate) / fps * 100);
          for (let j = i; j >= 0 && j < pk.length && j <= i + 4; j++) if (pk[j] > 0.04) { near[f] = 0; break; }
        }
      }
      for (const s of e.sounds) if (s.kind === 'voice') { const at = e.anchorAt(s.clip, s.f); if (at != null) near.fill(0, at, Math.min(T, at + s.dur)); }
      for (let f = 1; f < T; f++) near[f] = Math.min(near[f], near[f - 1] + 1);
      for (let f = T - 2; f >= 0; f--) near[f] = Math.min(near[f], near[f + 1] + 1);
      under = near.map(n => Math.max(0, 1 - n / duck.fade));
    }
    const underAt = f => under[Math.max(0, Math.min(T - 1, Math.trunc(f)))];

    // Volume: knots about twenty a second, with a 10 ms fade on each side of a cut.
    const step = Math.max(1, Math.trunc(fps / 20));
    let loudest = 1;
    const highest = list => { for (const k of list) loudest = Math.max(loudest, k[1]); };
    for (const t of tracks) {
      const pts = e.pointsOf(t.layer), runs = keepMusic && t.layer === 'music', fade = 0.01 * fps;
      const amp = f => {
        if (muted.has(t.layer)) return 0;
        let db = e.gain(t.layer, f, pts);
        if (t.layer === 'music' && under) db += duckDb(duck, !!base.ducked) * underAt(f);
        return Number.isFinite(db) ? 10 ** (db / 20) : 0;
      };
      let list = [];
      for (const p of placed) {
        const prev = placed[p.index - 1]?.clip, next = placed[p.index + 1]?.clip;
        const cutIn = !runs && !!prev && (prev.src !== p.clip.src || prev.out !== p.clip.inF), cutOut = !runs && !!next && (next.src !== p.clip.src || next.inF !== p.clip.out);
        const a = p.at, b = p.end, edge = Math.min(fade, (b - a) / 2);
        if (cutIn) list.push([a, 0], [a + edge, amp(a + edge)]); else list.push([a, amp(a)]);
        for (let f = a + step; f < b - edge; f += step) list.push([f, amp(f)]);
        if (cutOut) list.push([b - edge, amp(b - edge)], [b - 0.001, 0]); else list.push([b - 0.001, amp(b - 1)]);
      }
      if (runs) { const start = T - Math.min(T, 2 * fps); list = list.map(([f, v]) => [f, f > start ? v * Math.max(0, (T - f) / (T - start)) : v]); }
      highest(list);
      t.knots = Builder.thin(list);
    }
    // Sounds laid over the film, each on a track of its own.
    const added = [];
    for (const s of e.sounds) {
      const at = e.anchorAt(s.clip, s.f);
      if (at == null) continue;
      const { url, seconds } = await soundOf(input, s.file), have = Math.floor(seconds * fps + 1e-6), count = Math.min(s.dur, T - at, have);
      if (!url || !(count >= 1)) continue;
      const a = at, b = at + count, music = s.kind === 'music', quick = 0.005 * fps; // always a hair, so that nothing clicks
      const up = Math.min(count / 2, Math.max(quick, s.fadeIn ?? (music ? 0.4 * fps : 0.01 * fps))), down = Math.min(count / 2, Math.max(quick, s.fadeOut ?? (music ? 1.5 * fps : 0.03 * fps)));
      // The layer's own mute and volume count here too. A film with one sound has no such layers: there they are for that sound alone.
      const set = noStems(base) ? null : e.layers[s.kind];
      const amp = f => {
        if (muted.has(s.kind) || set?.mute) return 0;
        let db = s.db + (set?.db ?? 0);
        if (music && under) db += duck.db * underAt(f);
        return 10 ** (db / 20) * Math.min(1, (f - a) / up) * Math.min(1, (b - f) / down);
      };
      const list = [[a, 0]];
      // A long rise or fall is drawn in steps too, so that ducking inside it is heard.
      for (let g = a + step; g < a + up; g += step) list.push([g, amp(g)]);
      list.push([a + up, amp(a + up)]);
      for (let f = a + up + step; f < b - down; f += step) list.push([f, amp(f)]);
      if (b - down > a + up) list.push([b - down, amp(b - down)]);
      for (let g = b - down + step; g < b; g += step) list.push([g, amp(g)]);
      list.push([b, 0]);
      highest(list);
      added.push({ layer: s.kind, sound: s.id, pieces: [{ src: s.file, url, from: 0, count, at, length: count }], knots: Builder.thin(list) });
    }
    for (const [v, at] of laid) {
      // The sound of a video laid over the film.
      const m = v.src ? sources[v.src] : null;
      if (v.db == null || !m || m.hasSound === false || m.picture || muted.has('fx')) continue;
      const count = Math.min(v.dur, T - at, framesAt(m, fps) - v.inF);
      if (count < 1) continue;
      const a = at, b = at + count, edge = Math.min(count / 2, 0.05 * fps), level = 10 ** (v.db / 20);
      loudest = Math.max(loudest, level);
      added.push({ layer: 'fx', overlay: v.id, pieces: [{ src: m.id, url: m.url, from: v.inF, count, at, length: count }], knots: [[a, 0], [a + edge, level], [b - edge, level], [b, 0]] });
    }
    const size = input.size ?? input.renderSize ?? base.size;
    return { input, edit: e, fps, total: T, base, sources, size: { width: Math.round(size.width), height: Math.round(size.height) }, placed, laid, main, tail, lanes, tracks: [...tracks, ...added], headroom: 1 / loudest };
  },

  /** The piece of a list that is on at a frame, and the frame of its video, counted at the film's rate. */
  piece(list, f) { const p = list.find(p => f >= p.at && f < p.at + p.length); return p ? { piece: p, at: p.from + (f - p.at) * p.count / p.length } : null; },
  /** Every picture that is needed at a frame: [{ slot: 'main' | 'tail' | 'lane:<id>', piece, at }]. */
  needs(built, f) {
    const out = [], add = (slot, found) => { if (found) out.push({ slot, ...found }); };
    add('main', Builder.piece(built.main, f));
    add('tail', Builder.piece(built.tail, f));
    for (const [id, p] of built.lanes) add(`lane:${id}`, Builder.piece([p], f));
    return out;
  },
};

/** Where an added sound is and how long: from the shelf when it knows, else from main. A sound that is gone is { seconds: 0 }. */
export async function soundOf(input, file) {
  const shelf = input.sounds, api = globalThis.montart, url = shelf?.url?.(file) ?? `montart://media/${file}`;
  try {
    if (typeof shelf?.seconds === 'function') return { url, seconds: Number(await shelf.seconds(file)) || 0 };
    if (!api) return { url, seconds: 0 };
    const s = await api.invoke('media.sound', { file });
    return { url: s.url ?? url, seconds: Number(s.seconds) || 0 };
  } catch { return { url, seconds: 0 }; }
}

// MARK: the sound as numbers

/** Reads stretches of any sound the film uses at 48 kHz. Main gives only the stretch when it can; otherwise the whole sound is decoded here. */
export class SoundReader {
  #whole = new Map(); #parts = true;
  constructor(api = globalThis.montart) { this.api = api; }
  /** { l, r }, always `count` long; silence where there is no sound. */
  async read(url, from, count) {
    const out = { l: new Float32Array(count), r: new Float32Array(count) }, a = Math.max(0, from), n = from + count - a;
    if (n <= 0) return out;
    const m = /^montart:\/\/media\/([^/?]+)(?:\/([^/?]+))?(?:\?(.*))?$/.exec(url);
    if (this.#parts && m && this.api) {
      try {
        const query = new URLSearchParams(m[3] ?? ''), s = await this.api.invoke('media.samples', { id: decodeURIComponent(m[1]), layer: m[2] ?? null, amount: query.has('amount') ? Number(query.get('amount')) : null, from: a, count: n });
        for (let i = 0, k = a - from; i * 2 + 1 < s.length; i++, k++) { out.l[k] = s[i * 2]; out.r[k] = s[i * 2 + 1]; }
        return out;
      } catch (e) { if (!/has no media\.samples|not a channel/i.test(e.message)) throw e; this.#parts = false; }
    }
    const b = await this.#decoded(url), l = b.getChannelData(0), r = b.numberOfChannels > 1 ? b.getChannelData(1) : l;
    if (a < l.length) { out.l.set(l.subarray(a, Math.min(l.length, a + n)), a - from); out.r.set(r.subarray(a, Math.min(r.length, a + n)), a - from); }
    return out;
  }
  #decoded(url) {
    let p = this.#whole.get(url);
    if (!p) {
      p = (async () => {
        const answer = await fetch(url);
        if (!answer.ok) throw new EditError('cannot read the sound');
        return new OfflineAudioContext(2, 1, RATE).decodeAudioData(await answer.arrayBuffer());
      })().catch(() => { this.#whole.delete(url); throw new EditError('cannot read the sound'); });
      if (this.#whole.size >= 4) this.#whole.delete(this.#whole.keys().next().value);
    } else this.#whole.delete(url);
    this.#whole.set(url, p);
    return p;
  }
}

const HOP = 960, REACH = 480, WINDOW = Float32Array.from({ length: HOP * 2 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / HOP));
/** Plays one piece from any place in it, one stretch after another. At another speed the pitch stays: short overlapping parts, each laid where it fits the one before best. */
class Voice {
  constructor(read, piece, fps, skip) {
    this.read = read; this.start = Math.round(piece.from / fps * RATE); this.rate = piece.count / piece.length;
    this.at = skip; this.k = Math.floor(skip / HOP); this.last = null; this.rest = null;
  }
  async next(n) {
    if (this.rate === 1) { const s = await this.read(this.start + this.at, n); this.at += n; return s; }
    const out = { l: new Float32Array(n), r: new Float32Array(n) };
    let done = 0;
    while (done < n) {
      if (!this.rest) await this.#more(n - done);
      const inside = this.at - this.restAt, m = Math.min(n - done, this.rest.l.length - inside);
      out.l.set(this.rest.l.subarray(inside, inside + m), done); out.r.set(this.rest.r.subarray(inside, inside + m), done);
      done += m; this.at += m;
      if (this.at - this.restAt >= this.rest.l.length) this.rest = null;
    }
    return out;
  }
  async #more(wanted) {
    // One hop of sound comes from the end of one part and the start of the next.
    const hops = Math.max(2, Math.min(200, Math.ceil(wanted / HOP) + 2)), first = this.k, place = k => Math.round(k * HOP * this.rate);
    const from = Math.min(place(first - 1), this.last ?? Infinity) - REACH - HOP, to = place(first + hops) + REACH + HOP * 3, s = await this.read(this.start + from, to - from);
    const mono = new Float32Array(to - from); for (let i = 0; i < mono.length; i++) mono[i] = s.l[i] + s.r[i];
    if (this.last === null) this.last = place(first - 1);
    const out = { l: new Float32Array(hops * HOP), r: new Float32Array(hops * HOP) };
    for (let h = 0; h < hops; h++) {
      const want = this.last + HOP - from, about = place(first + h) - from;
      let best = about, top = -Infinity;
      const score = c => { let x = 0, y = 1e-9; for (let i = 0; i < HOP; i += 4) { x += mono[want + i] * mono[c + i]; y += mono[c + i] ** 2; } return x / Math.sqrt(y); };
      for (let c = about - REACH; c <= about + REACH; c += 8) { const v = score(c); if (v > top) { top = v; best = c; } }
      for (let c = best - 7, end = best + 7; c <= end; c++) { const v = score(c); if (v > top) { top = v; best = c; } }
      for (let i = 0; i < HOP; i++) {
        const a = WINDOW[HOP + i], b = WINDOW[i], o = h * HOP + i;
        out.l[o] = s.l[want + i] * a + s.l[best + i] * b; out.r[o] = s.r[want + i] * a + s.r[best + i] * b;
      }
      this.last = best + from;
    }
    this.rest = out; this.restAt = first * HOP; this.k = first + hops;
  }
}

/** The film's sound from frame `from` to `to`, a few seconds at a time, as stereo numbers at 48 kHz. Turned down by the plan's headroom. */
export async function* filmSound(built, from, to, reader = new SoundReader(), { signal = null, block = RATE * 4 } = {}) {
  const { fps, headroom } = built, sample = f => Math.round(f / fps * RATE), begin = sample(from), end = sample(to), voices = new Map();
  for (let s0 = begin; s0 < end; s0 += block) {
    signal?.throwIfAborted();
    const s1 = Math.min(end, s0 + block), out = new Float32Array((s1 - s0) * 2);
    for (const t of built.tracks) for (const p of t.pieces) {
      const a = Math.max(s0, sample(p.at)), b = Math.min(s1, sample(p.at + p.length));
      if (b <= a) continue;
      let v = voices.get(p);
      if (!v) voices.set(p, v = new Voice((x, n) => reader.read(p.url, x, n), p, fps, a - sample(p.at)));
      const s = await v.next(b - a), k = t.knots;
      if (b === sample(p.at + p.length)) voices.delete(p);
      // The volume goes in straight lines from knot to knot.
      let i = 0; const f0 = a / RATE * fps; while (i + 1 < k.length && k[i + 1][0] <= f0) i++;
      for (let n = a; n < b; n++) {
        const f = n / RATE * fps;
        while (i + 1 < k.length && k[i + 1][0] <= f) i++;
        const x = k[i], y = k[i + 1], g = (!y || f <= x[0] ? x[1] : x[1] + (y[1] - x[1]) * (f - x[0]) / (y[0] - x[0])) * headroom, o = (n - s0) * 2, q = n - a;
        out[o] += s.l[q] * g; out[o + 1] += s.r[q] * g;
      }
    }
    yield out;
  }
}

/** Stereo numbers as a WAV file, 16 bit unless `float`. */
export function wav(l, r, { float = false } = {}) {
  const size = float ? 4 : 2, n = l.length, b = new ArrayBuffer(44 + n * 2 * size), v = new DataView(b), text = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2 * size, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2 * size, true); v.setUint16(32, 2 * size, true); v.setUint16(34, size * 8, true); text(36, 'data'); v.setUint32(40, n * 2 * size, true);
  if (float) for (let i = 0; i < n; i++) { v.setFloat32(44 + i * 8, l[i], true); v.setFloat32(48 + i * 8, r[i], true); }
  else for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, l[i])) * 32767), true); v.setInt16(46 + i * 4, Math.round(Math.max(-1, Math.min(1, r[i])) * 32767), true); }
  return new Uint8Array(b);
}

// MARK: a new film's sound

const BLOCK = 240;
/**
 * Puts a new film's voice, music and effects together at levels that sit well, each also kept on its own.
 * `voices` [{ at, samples }] in samples from the start; `music` { l, r } or null; `effects` [{ sound: { l, r }, at: seconds, volume }].
 * `layers` is [[name, { l, r }]] and `all` the film.
 */
export class Mix {
  layers = [];
  constructor(count, voices = [], music = null, effects = []) {
    const none = () => ({ l: new Float32Array(count), r: new Float32Array(count) });
    const voice = new Float32Array(count), speaking = new Uint8Array(Math.trunc(count / 480) + 1);
    for (const v of voices) for (let i = 0; i < v.samples.length && v.at + i < count; i++) { voice[v.at + i] = v.samples[i]; if (Math.abs(v.samples[i]) > 0.02) speaking[Math.trunc((v.at + i) / 480)] = 1; }
    const spoken = Mix.level(voice);
    if (spoken > 0) {
      const gain = Math.min(0.16 / spoken, 8);
      for (let i = 0; i < count; i++) voice[i] *= gain;
      this.layers.push(['voice', { l: voice, r: voice.slice() }]);
    }
    if (music) {
      if (!music.l.length) throw new EditError('that music is empty');
      // Lower while someone speaks, coming up gently in the gaps.
      const loud = Mix.level(music.l), base = loud > 0 ? (spoken > 0 ? 0.045 : 0.12) / loud : 1, out = none();
      let near = 0, rest = 60;
      for (let i = 0; i < count; i++) {
        if (i % 480 === 0) {
          const j = i / 480, ahead = speaking[Math.min(speaking.length - 1, j + 20)] || speaking[j];
          rest = ahead ? 0 : rest + 1;
          near += ((rest < 45 ? 1 : 0) - near) * 0.05;
        }
        const g = base * (1 - 0.5 * near) * Math.min(1, i / RATE / 0.4) * Math.min(1, (count - i) / RATE / 1.8), k = i % music.l.length;
        out.l[i] = music.l[k] * g; out.r[i] = music.r[k] * g;
      }
      this.layers.push(['music', out]);
    }
    if (effects.length) {
      const out = none();
      for (const e of effects) {
        const s = e.sound;
        let top = 0.001; for (const x of s.l) top = Math.max(top, Math.abs(x));
        const g = e.volume * Math.min(0.5 / top, 0.12 / Math.max(Mix.level(s.l), 0.001)), at = Math.trunc(e.at * RATE), n = Math.min(s.l.length, count - at);
        if (at < 0 || n <= 0) continue;
        for (let i = 0; i < n; i++) { const edge = Math.min(1, Math.min(i, n - i) / 240); out.l[at + i] += s.l[i] * g * edge; out.r[at + i] += s.r[i] * g * edge; }
      }
      this.layers.push(['fx', out]);
    }
    this.all = none();
    for (const [, s] of this.layers) for (let i = 0; i < count; i++) { this.all.l[i] += s.l[i]; this.all.r[i] += s.r[i]; }
    // Peaks are held down for a moment, the same in every layer, so that the layers still add up to the film.
    const g = Mix.hold(this.all, 0.84);
    for (const [, s] of this.layers) Mix.turn(s, g);
    Mix.turn(this.all, g);
  }
  /** How loud the parts are that can be heard at all. */
  static level(s) {
    let sum = 0, n = 0;
    for (let a = 0; a < s.length - 959; a += 960) { let e = 0; for (let i = a; i < a + 960; i += 4) e += s[i] * s[i]; e /= 240; if (e > 0.0001) { sum += e; n++; } }
    return n ? Math.sqrt(sum / n) : 0;
  }
  /** How far to turn down at the start of each 5 ms block so that nothing in it goes over. */
  static hold(s, top) {
    const n = Math.trunc(s.l.length / BLOCK) + 1, need = new Float32Array(n).fill(1);
    for (let b = 0; b < n; b++) { let peak = 0; for (let i = b * BLOCK; i < Math.min(s.l.length, (b + 1) * BLOCK); i++) peak = Math.max(peak, Math.abs(s.l[i]), Math.abs(s.r[i])); if (peak > top) need[b] = top / peak; }
    // Down within one block, back up over about a tenth of a second.
    for (let b = 1; b < n; b++) need[b] = Math.min(need[b], need[b - 1] + 0.05);
    return Float32Array.from({ length: n + 1 }, (_, i) => Math.min(need[Math.max(0, i - 1)], need[Math.min(n - 1, i)]));
  }
  static turn(s, g) { for (let i = 0; i < s.l.length; i++) { const b = Math.trunc(i / BLOCK), v = g[b] + (g[b + 1] - g[b]) * (i % BLOCK) / BLOCK; s.l[i] *= v; s.r[i] *= v; } }
  /** A sound as a file main can write down. */
  static write(s) { return wav(s.l, s.r); }
}
