// Plays the film: every picture through the compositor, every sound at the volume the plan says.
//
//   const player = new Player(canvas)
//   await player.load(edit, media, words)      or player.load(buildInput)
//   player.play(1.5); player.pause(); await player.seek(120)
//   player.frame (a fraction while playing), .playing, .rate (0 while paused), .muted, .loop = { from, to } | null
//   player.on('frame' | 'state', fn) -> stop listening;  player.onTick = fn(frame) while playing
//   await player.snapshot(frame, width, { type, quality }) -> Blob;  await player.png(frame) -> bytes at the film's full size
import { Compositor } from './compositor.js';
import { Builder, baseOf, volumeAt } from './mix.js';

const wait = ms => new Promise(done => setTimeout(done, ms));
/** Waits for one of a media element's events; a file that cannot be read, or that never answers, is an error. */
function told(el, name, limit = 15000) {
  return new Promise((resolve, reject) => {
    const end = fn => v => { clearTimeout(timer); el.removeEventListener(name, yes); el.removeEventListener('error', no); fn(v); };
    const yes = end(() => resolve()), no = end(() => reject(new Error(el.error?.message || 'that video cannot be played')));
    const timer = setTimeout(end(() => reject(new Error('the video did not answer'))), limit);
    el.addEventListener(name, yes, { once: true }); el.addEventListener('error', no, { once: true });
  });
}

/** One video element for every piece that is on or about to be. */
class Feeds {
  #feeds = new Map(); #free = [];
  constructor() { this.built = null; this.last = new Map(); }
  use(built) { this.built = built; for (const [p, f] of this.#feeds) { this.#feeds.delete(p); this.#rest(f); } this.last.clear(); }
  #rest(f) { f.el.pause(); this.#free.push(f); while (this.#free.length > 4) this.#drop(this.#free.shift()); }
  #drop(f) { f.el.removeAttribute('src'); f.el.load(); }
  close() { this.use(null); for (const f of this.#free) this.#drop(f); this.#free = []; }
  still(piece) { return !!this.built.sources[piece.src]?.picture; }
  /** The middle of the stored frame that is on at `at`, in seconds, so that rounding never shows its neighbour. */
  time(piece, at) {
    const m = this.built.sources[piece.src], n = Math.max(0, Math.min(m.frames - 1, Math.floor(at / this.built.fps * m.fps + 0.001)));
    return (n + 0.5) / m.fps;
  }
  feed(piece) {
    let f = this.#feeds.get(piece);
    if (f) return f;
    const i = this.#free.findIndex(x => x.url === piece.url);
    f = i >= 0 ? this.#free.splice(i, 1)[0] : null;
    if (!f) {
      const el = document.createElement('video');
      el.muted = true; el.preload = 'auto'; el.playsInline = true; el.disableRemotePlayback = true;
      el.src = piece.url;
      f = { el, url: piece.url, queue: Promise.resolve() };
    }
    f.corrected = 0;
    this.#feeds.set(piece, f);
    return f;
  }
  /** Puts a video exactly on a moment. */
  settle(f, t, near = 0.004) {
    return f.queue = f.queue.catch(() => {}).then(async () => {
      const { el } = f;
      if (el.error) { el.src = f.url; }
      if (el.readyState < 1) await told(el, 'loadedmetadata');
      if (Math.abs(el.currentTime - t) > near || el.readyState < 2) { const done = told(el, 'seeked'); el.currentTime = Math.min(t, Math.max(0, (el.duration || Infinity) - 0.001)); await done; }
    });
  }
  /** Every picture of one frame, exactly. */
  async exact(f) {
    const needs = Builder.needs(this.built, f).filter(n => !this.still(n.piece)), used = new Set(needs.map(n => n.piece));
    for (const n of needs) this.feed(n.piece).el.pause();
    await Promise.all(needs.map(n => this.settle(this.feed(n.piece), this.time(n.piece, n.at))));
    for (const n of needs) this.last.set(n.slot, this.#feeds.get(n.piece)?.el);
    this.trim(used);
    const now = new Map(needs.map(n => [n.slot, this.#feeds.get(n.piece)?.el]));
    return slot => now.get(slot);
  }
  trim(used) { for (const [p, f] of this.#feeds) if (!used.has(p)) { this.#feeds.delete(p); this.#rest(f); } }
  /** The pieces that are on at `f` or begin within `ahead` frames: [{ slot, piece, at }]. */
  soon(f, ahead) {
    const { built } = this, out = [], add = (slot, list) => { for (const p of list) if (p.at < f + ahead && p.at + p.length > f && !this.still(p)) out.push({ slot, piece: p, at: p.from + Math.max(0, f - p.at) * p.count / p.length, on: p.at <= f }); };
    add('main', built.main); add('tail', built.tail);
    for (const [id, p] of built.lanes) add(`lane:${id}`, [p]);
    return out;
  }
  /** While playing: starts what is on, holds ready what comes next, and gives the pictures there are now. */
  run(f, rate) {
    const { built } = this, list = this.soon(f, Math.max(8, built.fps * 1.5 * rate)), now = new Map(), t = performance.now();
    for (const n of list) {
      const x = this.feed(n.piece), { el } = x, speed = n.piece.count / n.piece.length * rate, held = n.piece.count === 1 && n.piece.length > 1;
      if (!n.on || held) {
        if (!el.paused) el.pause();
        if (x.set !== n.piece) { x.set = n.piece; this.settle(x, this.time(n.piece, n.piece.from)).catch(() => {}); }
        if (n.on && el.readyState >= 2 && !el.seeking) now.set(n.slot, el);
        continue;
      }
      x.set = null;
      const want = n.at / built.fps, off = el.currentTime - want;
      if (el.readyState >= 2 && !el.seeking) {
        now.set(n.slot, el);
        if (Math.abs(off) > 0.3 && t - x.corrected > 700) { x.corrected = t; el.currentTime = want + 0.03 * speed; }
        const go = Math.max(0.0625, Math.min(16, speed * (Math.abs(off) > 0.02 ? 1 - Math.max(-0.25, Math.min(0.25, off * 1.5)) : 1)));
        if (Math.abs(el.playbackRate - go) > 0.004) el.playbackRate = go;
      }
      if (el.paused && !el.ended && !el.seeking) el.play().catch(() => {});
    }
    this.trim(new Set(list.map(n => n.piece)));
    for (const [slot, el] of now) this.last.set(slot, el);
    // A video that is not there yet leaves the picture before it a moment longer.
    return slot => now.get(slot) ?? this.last.get(slot);
  }
  pause() { for (const f of this.#feeds.values()) f.el.pause(); }
}

const EARLY = 0.08;
/** The sound while playing: one volume per track, one element per piece that is on or about to be. */
class Desk {
  #voices = new Map(); #free = []; #tracks = []; #muted = false; built = null;
  get muted() { return this.#muted; }
  set muted(m) { this.#muted = !!m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.005); }
  use(built) { this.stop(); for (const t of this.#tracks) t.gain.disconnect(); this.#tracks = []; this.built = built; }
  #open() {
    if (!this.ctx) { this.ctx = new AudioContext({ latencyHint: 'interactive' }); this.master = this.ctx.createGain(); this.master.gain.value = this.#muted ? 0 : 1; this.master.connect(this.ctx.destination); }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    if (!this.#tracks.length) this.#tracks = this.built.tracks.map(t => { const gain = this.ctx.createGain(); gain.connect(this.master); return { ...t, gain }; });
  }
  /** Begins at frame `f`; everything before is forgotten. */
  start(f, rate) {
    this.stop(); this.#open();
    this.f0 = f; this.rate = rate; this.t0 = this.ctx.currentTime;
    for (const t of this.#tracks) { const p = t.gain.gain; p.cancelScheduledValues(0); p.setValueAtTime(volumeAt(t.knots, f) * this.built.headroom, this.t0); t.next = t.knots.findIndex(k => k[0] > f); if (t.next < 0) t.next = t.knots.length; }
  }
  /** The moment of a frame on the sound card's own clock. */
  #when(f) { return this.t0 + (f - this.f0) / (this.built.fps * this.rate); }
  run(f, rate) {
    const { ctx, built } = this, now = ctx.currentTime, step = built.fps * rate;
    // The two clocks drift apart by a little; the picture's is followed.
    const off = this.#when(f) - now;
    if (Math.abs(off) > 0.05) { const kept = this.#voices; this.#voices = new Map(); this.start(f, rate); this.#voices = kept; for (const v of kept.values()) v.gated = false; }
    for (const t of this.#tracks) {
      // Volume a few seconds ahead, and always one knot past that.
      while (t.next < t.knots.length && (t.next === 0 || t.knots[t.next - 1][0] < f + step * 4)) { const k = t.knots[t.next++]; t.gain.gain.linearRampToValueAtTime(k[1] * built.headroom, Math.max(now, this.#when(k[0]))); }
      for (const p of t.pieces) {
        const ends = p.at + p.length, v = this.#voices.get(p);
        if (ends <= f || p.at > f + step * 1.5) { if (v) this.#rest(p, v); continue; }
        this.#voice(t, p, f, rate, v ?? this.#take(t, p));
      }
    }
  }
  #take(t, p) {
    const i = this.#free.findIndex(x => x.url === p.url);
    let v = i >= 0 ? this.#free.splice(i, 1)[0] : null;
    if (!v) {
      const el = new Audio();
      el.preload = 'auto'; el.preservesPitch = true; el.src = p.url;
      v = { el, url: p.url, gate: this.ctx.createGain() };
      this.ctx.createMediaElementSource(el).connect(v.gate);
    }
    v.gate.gain.cancelScheduledValues(0); v.gate.gain.value = 0; v.gate.connect(t.gain); v.gated = false; v.corrected = 0; v.started = false; v.placed = false;
    this.#voices.set(p, v);
    return v;
  }
  #voice(t, p, f, rate, v) {
    const { el } = v, fps = this.built.fps, speed = p.count / p.length * rate, now = this.ctx.currentTime;
    const at = g => (p.from + (g - p.at) * p.count / p.length) / fps, lead = EARLY * fps * rate, want = at(f);
    if (el.error || el.readyState < 1) return;
    if (!v.gated) {
      // Heard only between its own two cuts, whenever the element happens to start.
      const g = v.gate.gain; g.cancelScheduledValues(0);
      const from = this.#when(p.at), to = this.#when(p.at + p.length);
      if (from > now) { g.setValueAtTime(0, now); g.setValueAtTime(1, from); } else g.setValueAtTime(1, now);
      g.setValueAtTime(0, Math.max(now, to)); v.gated = true;
    }
    if (!v.started && f < p.at - lead) { if (!v.placed) { v.placed = true; el.currentTime = Math.max(0, at(p.at - lead)); } return; }
    if (want < 0) return;
    const go = Math.max(0.0625, Math.min(16, speed)), off = el.currentTime - want, t1 = performance.now();
    if (el.paused && !el.ended) { if (Math.abs(off) > 0.04 && !el.seeking) el.currentTime = want; el.playbackRate = go; el.play().catch(() => {}); v.started = true; v.corrected = t1; return; }
    if (el.seeking || t1 - v.corrected < 400) return;
    if (Math.abs(off) > 0.12) { v.corrected = t1; el.currentTime = want + 0.02; }
    else { const r = Math.abs(off) > 0.025 ? go * (1 - Math.max(-0.02, Math.min(0.02, off))) : go; if (Math.abs(el.playbackRate - r) > 0.001) el.playbackRate = r; }
  }
  #rest(p, v) { this.#voices.delete(p); v.el.pause(); v.gate.disconnect(); this.#free.push(v); while (this.#free.length > 6) { const x = this.#free.shift(); x.el.removeAttribute('src'); x.el.load(); } }
  stop() { for (const [p, v] of this.#voices) this.#rest(p, v); if (this.ctx) for (const t of this.#tracks) { t.gain.gain.cancelScheduledValues(0); } }
  close() { this.use(null); for (const v of this.#free) { v.el.removeAttribute('src'); v.el.load(); } this.#free = []; this.ctx?.close().catch(() => {}); this.ctx = null; }
}

/** Any single frame of a film, exactly, off the screen: for saved pictures, for Montazhier and for finding people. */
export class Stills {
  #work = Promise.resolve();
  constructor() { this.compositor = new Compositor(); this.feeds = new Feeds(); }
  get canvas() { return this.compositor.canvas; }
  /** `width` or `size` say how large; the film's own size otherwise. */
  async load(input, { width = null, size = null } = {}) {
    const own = input.size ?? baseOf(input)?.size;
    const k = width && own ? Math.min(1, width / own.width) : 1, even = x => Math.max(2, Math.round(x / 2) * 2);
    this.built = await this.compositor.load({ ...input, built: null, size: size ?? (k < 1 ? { width: even(own.width * k), height: even(own.height * k) } : own) });
    this.feeds.use(this.built);
    return this;
  }
  /** Draws a frame on `canvas`. One at a time. */
  at(f) {
    f = Math.max(0, Math.min(this.built.total - 1, Math.trunc(f)));
    return this.#work = this.#work.catch(() => {}).then(async () => { this.compositor.draw(f, await this.feeds.exact(f)); return this.canvas; });
  }
  async blob(f, type = 'image/png', quality = 0.92) { return (await this.at(f)).convertToBlob({ type, quality }); }
  close() { this.feeds.close(); this.compositor.close(); }
}

export class Player {
  #listeners = { frame: new Set(), state: new Set() }; #frame = 0; #rate = 0; #playing = false; #turn = 0; #since = 0; #from = 0; #load = 0; #seek = null; #waiting = false; #starting = false; #round = 0;
  #desk = new Desk(); #feeds = new Feeds();
  onTick = null; loop = null;
  /** The longest side drawn while playing. Saved pictures and the export are always full size. */
  most = 2560;
  constructor(canvas = document.createElement('canvas')) {
    this.canvas = canvas;
    this.compositor = new Compositor(canvas);
    this.compositor.onRestored = () => { if (!this.#playing) this.seek(this.#frame).catch(() => {}); };
  }
  on(name, fn) { this.#listeners[name].add(fn); return () => this.#listeners[name].delete(fn); }
  #say(name, value) { for (const fn of [...this.#listeners[name]]) fn(value); }

  get built() { return this.compositor.built; }
  get total() { return this.built?.total ?? 0; }
  get playing() { return this.#playing; }
  get rate() { return this.#playing ? this.#rate : 0; }
  get muted() { return this.#desk.muted; }
  set muted(m) { this.#desk.muted = m; }
  /** Where the playhead is, a fraction while playing. */
  get frame() {
    if (!this.#playing || this.#rate < 0 || this.#waiting || this.#starting || !this.built) return this.#frame;
    return Math.max(0, Math.min(this.total, this.#from + (performance.now() - this.#since) / 1000 * this.built.fps * this.#rate));
  }

  /** The film as it is edited now. What plays goes on until the new one is ready; then it stands at the same frame, still playing if it was. */
  async load(edit, media = null, words = {}, more = {}) {
    const mine = ++this.#load, input = edit?.edit ? edit : { edit, sources: media, words, ...more }, base = baseOf(input);
    const k = base && !input.size ? Math.min(1, this.most / Math.max(base.size.width, base.size.height)) : 1, even = x => Math.max(2, Math.round(x / 2) * 2);
    const built = await Builder.build(k < 1 ? { ...input, size: { width: even(base.size.width * k), height: even(base.size.height * k) } } : input);
    if (mine !== this.#load) return;
    const was = this.#playing ? this.#rate : 0, at = this.frame;
    this.#halt();
    await this.compositor.load({ ...built.input, built });
    if (mine !== this.#load) return;
    this.input = input;
    this.#feeds.use(built); this.#desk.use(built);
    this.#frame = Math.max(0, Math.min(built.total - 1, at));
    this.#still?.then(s => s.close()).catch(() => {}); this.#still = null;
    if (was) this.play(was); else await this.seek(this.#frame);
  }
  /** Nothing is shown any more. */
  async clear() {
    this.#load++; this.pause(); this.#feeds.use(null); this.#desk.use(null); this.compositor.built = null; this.input = null; this.#frame = 0;
    this.#still?.then(s => s.close()).catch(() => {}); this.#still = null;
    const gl = this.compositor.brush.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  close() { this.#load++; this.#halt(); this.#playing = false; this.#feeds.close(); this.#desk.close(); this.compositor.close(); this.#still?.then(s => s.close()).catch(() => {}); this.#still = null; }

  play(rate = 1) {
    if (!this.built || !Number.isFinite(rate) || rate === 0) return;
    const at = this.frame;
    this.#halt();
    this.#frame = at; this.#rate = Math.max(-16, Math.min(16, rate)); this.#playing = true;
    this.#say('state', { playing: true, rate: this.#rate });
    if (rate < 0) { this.#backwards(); return; }
    this.#begin();
  }
  /** The clock starts once the first pictures are there. */
  async #begin() {
    const mine = ++this.#round, f = this.#frame;
    this.#starting = true;
    try { await Promise.race([Promise.all(this.#feeds.soon(f, 1).filter(n => n.on).map(n => this.#feeds.settle(this.#feeds.feed(n.piece), n.at / this.built.fps, 0.02))), wait(1500)]); } catch { /* played without it */ }
    if (mine !== this.#round || !this.#playing) return;
    this.#starting = false;
    this.#from = f; this.#since = performance.now();
    try { this.#desk.start(f, this.#rate); } catch (e) { console.warn(e.message); }
    this.#tick(mine);
  }
  #next(fn) { this.#turn = typeof document !== 'undefined' && !document.hidden && typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : -setTimeout(fn, 1000 / 60); }
  #tick(mine) {
    if (mine !== this.#round || !this.#playing) return;
    let f = this.frame;
    const { total } = this, l = this.loop;
    if (l && f >= l.to - 0.5) { this.seek(l.from).catch(() => {}); return; }
    if (f >= total) { this.#frame = total - 1; this.#halt(); this.#playing = false; this.#say('state', { playing: false, rate: 0 }); this.#say('frame', this.#frame); return; }
    const shown = Math.min(total - 1, Math.floor(f + 0.001));
    this.compositor.draw(shown, this.#feeds.run(f, this.#rate));
    try { this.#desk.run(f, this.#rate); } catch (e) { console.warn(e.message); }
    this.#say('frame', f); this.onTick?.(f);
    if (mine === this.#round && this.#playing) this.#next(() => this.#tick(mine));
  }
  /** Backwards there is no sound: one picture after another, about fifteen a second. */
  async #backwards() {
    const mine = ++this.#round;
    while (mine === this.#round && this.#playing) {
      const t = performance.now();
      this.#frame = Math.max(0, Math.trunc(this.#frame + this.#rate * this.built.fps / 15));
      await this.#show(Math.floor(this.#frame)).catch(() => {});
      if (mine !== this.#round) return;
      this.#say('frame', this.#frame); this.onTick?.(this.#frame);
      if (this.#frame <= 0) { this.pause(); return; }
      await wait(Math.max(0, 1000 / 15 - (performance.now() - t)));
    }
  }
  #halt() {
    this.#round++; this.#starting = false;
    if (this.#turn > 0) cancelAnimationFrame(this.#turn); else if (this.#turn < 0) clearTimeout(-this.#turn);
    this.#turn = 0;
    this.#feeds.pause(); this.#desk.stop();
  }
  pause() {
    if (!this.#playing) return;
    const at = Math.min(Math.max(0, this.total - 1), this.frame);
    this.#halt(); this.#playing = false; this.#rate = 0; this.#frame = at;
    this.#say('state', { playing: false, rate: 0 });
    // The picture that stays is the exact one.
    if (this.built) this.#show(Math.floor(at + 0.001)).catch(() => {});
  }
  step(n) { this.pause(); return this.seek(Math.floor(this.#frame + 0.001) + n); }

  /** Goes to a frame, exactly. Only the newest of several wishes is shown, so dragging stays smooth. While playing it goes on from there. */
  async seek(f) {
    if (!this.built) return;
    f = Math.max(0, Math.min(this.total - 1, Math.trunc(f)));
    const going = this.#playing && this.#rate > 0;
    if (going) { this.#halt(); this.#waiting = true; }
    this.#frame = f;
    try { await this.#show(f); } finally { this.#waiting = false; }
    this.#say('frame', f);
    if (going && this.#playing && this.#frame === f) this.#begin();
  }
  #wish = null;
  #show(f) {
    this.#wish = f;
    return this.#seek ??= (async () => {
      try {
        while (this.#wish !== null && this.built) { const now = this.#wish, built = this.built; this.#wish = null; const get = await this.#feeds.exact(now); if (built === this.built) this.compositor.draw(now, get); }
      } finally { this.#seek = null; }
    })();
  }

  #still = null;
  #stills(width) {
    const key = width ?? 0;
    if (!this.#still || this.#still.key !== key) { this.#still?.then(s => s.close()).catch(() => {}); const s = new Stills(); this.#still = s.load({ ...this.input, muted: null }, { width }); this.#still.key = key; }
    return this.#still;
  }
  /** One frame as a picture file, not wider than `width`, whatever is on the screen. */
  async snapshot(frame, width = null, { type = 'image/png', quality = 0.92 } = {}) {
    if (!this.input) throw new Error('open a video first');
    return (await this.#stills(width)).blob(frame, type, quality);
  }
  async png(frame) { return new Uint8Array(await (await this.snapshot(frame)).arrayBuffer()); }
}
