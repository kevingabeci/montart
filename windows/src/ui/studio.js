// The Studio: films written as a script. The person or Montazhier writes, Montart draws, plays, checks and makes it,
// as a film of its own or as a piece for the film that is open. The work itself is done by the scene engine, in a window of its own.
import { EditError } from '../core/edl.js';
import { capital, prefix } from '../core/text.js';
import { Watched } from './storyClock.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = o => o !== null && typeof o === 'object' && !Array.isArray(o);
export const stopped = e => e?.name === 'AbortError' || e?.cancelled === true;
const sleep = s => new Promise(done => setTimeout(done, s * 1000));
export const words = e => capital(String(e?.errorDescription ?? e?.message ?? e ?? 'something went wrong'));

/** A script and all that belongs to it, kept in Montart's own folder. A film made from it carries the same id. */
export class ScriptDraft {
  id = crypto.randomUUID().toUpperCase();
  name = 'Untitled';
  script = '';
  given = {};
  /** Without a background, to lie over another film. */
  clear = false;
  files = {};
  /** The film it is a piece of, and the media made from it there. */
  home = null;
  media = null;
  past = [];
  constructor(values) { if (values) Object.assign(this, structuredClone({ ...values })); }

  get json() {
    const o = { schema: 1, name: this.name, script: this.script, given: this.given, clear: this.clear,
      files: Object.fromEntries(Object.entries(this.files).sort(([a], [b]) => a < b ? -1 : 1)), past: this.past };
    if (this.home) o.home = this.home;
    if (this.media) o.media = this.media;
    return o;
  }
  /** What was kept on disk, or null when it is not a script. */
  static read(id, j) {
    if (!UUID.test(id) || typeof j?.script !== 'string') return null;
    const text = v => typeof v === 'string' ? v : null;
    return new ScriptDraft({ id, script: j.script, name: prefix(text(j.name) ?? 'Untitled', 80), given: plain(j.given) ? j.given : {}, clear: j.clear === true,
      files: Object.fromEntries(Object.entries(plain(j.files) ? j.files : {}).slice(0, 200).filter(([, v]) => typeof v === 'string')),
      home: text(j.home), media: text(j.media), past: (Array.isArray(j.past) ? j.past : []).filter(s => typeof s === 'string').slice(-30) });
  }
}

const NEVER = 'The script did not finish. It may be going round for ever, or ask too much of this PC.';
let turns = 0;
/**
 * The window's side of the scene engine, which runs in a window of its own that can be stopped at any moment. This is the only place that
 * knows how the bridge says it. Every question carries the whole script, so nothing is lost when the engine had to be stopped:
 *   scene.<verb> { worker, job, script, given, names, ... }   `worker` keeps one script open: 'studio' or 'poster'. `names` is { short name: path } or
 *                                                              { short name: { project, media } } for media of the open film, which main looks up.
 *   scene.open                      -> { width, height, fps, seconds, frames, tempo, sounds, cuts, markers, params, poster? }
 *   scene.frame { t, side }         -> { jpeg: base64 }, the frame that holds second `t`, its longest side at most `side`
 *   scene.sheet { times, columns }, scene.strip { t, frames } -> { jpeg }
 *   scene.check                     -> { findings: [{ rule, frame, until, text, serious }], report }
 *   scene.sound                     -> { l, r } at 48 kHz
 *   scene.picture { t, path }       -> {}     scene.make { id, clear } -> { path }, a new file under Films/<id>
 *   scene.stop { worker }           ends whatever that worker is doing; event scene.progress { job, progress }
 */
export class SceneHelper {
  #api; #worker; #given = null; #waits = new Map(); #off = null;
  constructor(worker = 'studio', api = globalThis.montart) { this.#worker = worker; this.#api = api; }

  async open(script, names = {}, given = {}, signal = null) {
    this.#given = { script, given, names };
    return await this.#ask('open', {}, { patience: 90, signal });
  }
  async look(t, side) { return await pictureFrom(await this.jpeg(t, side, 60)); }
  async jpeg(t, side, patience = 90) { const r = await this.#ask('frame', { t, side }, { patience }); this.note = r.note ?? ''; return r.jpeg; }
  async sheet(times, columns) { return (await this.#ask('sheet', { ...(times ? { times } : {}), columns }, { patience: 180 })).jpeg; }
  async strip(t, frames) { return (await this.#ask('strip', { t, frames }, { patience: 180 })).jpeg; }
  async check(tell) { return await this.#ask('check', {}, { patience: 180, tell }); }
  async sound() { return await this.#ask('sound', {}, { patience: 180 }); }
  async picture(t, path) { await this.#ask('picture', { t, path }, { patience: 180 }); }
  /** Gives the path of the new film. */
  async film(d, tell, signal) { return (await this.#ask('make', { id: d.id, clear: d.clear }, { patience: 300, tell, signal })).path; }
  async poster(name, script) {
    const h = new SceneHelper('poster', this.#api);
    try { const f = await h.open(script); return await h.look(f.poster ?? f.seconds * 0.6, 480); } finally { h.stop(); }
  }
  stop() {
    const all = [...this.#waits.values()];
    this.#waits.clear(); this.#off?.(); this.#off = null;
    if (all.length) this.#halt();
    for (const w of all) w.no(new DOMException('stopped', 'AbortError'));
  }
  #halt() { Promise.resolve(this.#api.invoke('scene.stop', { worker: this.#worker })).catch(() => {}); }

  /** `patience` is how long it may go without a sign of life, in seconds. */
  #ask(verb, fields, { patience, tell = () => {}, signal = null }) {
    signal?.throwIfAborted();
    if (!this.#given) throw new EditError('no script is open');
    const job = `${this.#worker}${++turns}`;
    this.#off ??= this.#api.on('scene.progress', e => { const w = this.#waits.get(e.job); if (w) { w.heard = performance.now(); w.tell(e.progress); } });
    return new Promise((ok, no) => {
      const w = { heard: performance.now(), tell };
      const done = () => { clearInterval(watch); signal?.removeEventListener('abort', leave); this.#waits.delete(job); };
      // Work in hand cannot be interrupted from outside, so the engine doing it is ended.
      const leave = () => { if (!this.#waits.has(job)) return; done(); this.#halt(); no(new DOMException('stopped', 'AbortError')); };
      const watch = setInterval(() => { if (performance.now() - w.heard > patience * 1000) { done(); this.#halt(); no(new EditError(NEVER)); } }, 1000);
      w.no = e => { done(); no(e); };
      this.#waits.set(job, w);
      signal?.addEventListener('abort', leave, { once: true });
      this.#api.invoke(`scene.${verb}`, { worker: this.#worker, job, ...this.#given, ...fields }).then(r => { if (this.#waits.has(job)) { done(); ok(r); } }, e => { if (this.#waits.has(job)) { done(); no(e); } });
    });
  }
}
const pictureFrom = async jpeg => await createImageBitmap(new Blob([Uint8Array.from(atob(jpeg), c => c.charCodeAt(0))], { type: 'image/jpeg' }));

/** A sound that can be played from any moment, with the few words of an <audio> that the Studio uses. */
function sounding({ l, r }) {
  const ctx = new AudioContext({ sampleRate: 48000 }), b = ctx.createBuffer(2, Math.max(1, l.length), 48000);
  b.copyToChannel(l, 0); b.copyToChannel(r, 1);
  let node = null, at = 0, begun = 0;
  const now = () => node ? Math.min(b.duration, at + ctx.currentTime - begun) : at;
  const halt = () => { if (node) { node.onended = null; node.stop(); node = null; } };
  return {
    get currentTime() { return now(); },
    set currentTime(t) { const on = node !== null; halt(); at = Math.max(0, Math.min(b.duration, t)); if (on) this.play(); },
    get paused() { return node === null; },
    get ended() { return node === null && at >= b.duration; },
    play() {
      if (node) return;
      ctx.resume();
      const n = ctx.createBufferSource();
      n.buffer = b; n.connect(ctx.destination); n.onended = () => { at = b.duration; node = null; };
      begun = ctx.currentTime; node = n; n.start(0, at);
    },
    pause() { at = now(); halt(); },
    close() { halt(); ctx.close(); },
  };
}

export class Studio extends Watched {
  draft = null;
  facts = null;
  /** What is wrong with the script as it stands, in its own words. */
  trouble = null;
  /** The present moment, an ImageBitmap. */
  picture = null;
  time = 0;
  playing = false;
  progress = null;
  doing = '';
  findings = null;
  next = [];
  /** The outline being drawn on the picture. */
  shaping = null;

  /** 3D that is drawn without the graphics chip is said once. */
  #toldSimpler = false;
  #opening = null; #looking = false; #again = false; #job = null;
  #player = null; #ticker = null; #begun = 0; #from = 0; #heard = null; #posters = Promise.resolve(); #kept = new Map(); #playId = 0;

  constructor(model, helper = new SceneHelper()) { super(); this.model = model; this.helper = helper; }

  get seconds() { return this.facts?.seconds ?? 0; }
  get fps() { return this.facts?.fps ?? 30; }
  get size() { return { width: this.facts?.width ?? 1920, height: this.facts?.height ?? 1080 }; }
  get busy() { return this.progress !== null; }
  /** By short name: the film's own media, then what was given to the script. */
  #names(d) {
    const n = { ...d.files }, p = this.model.project;
    if (d.home && p?.ref.id === d.home) for (const m of [...(p.bin ?? []), ...(p.versions ?? [])]) n[m.id] = { project: d.home, media: m.id };
    return n;
  }

  // MARK: the script

  open(d) {
    this.stop();
    const values = { draft: d };
    if (this.draft?.id !== d.id) { Object.assign(values, { picture: null, facts: null, time: 0, next: [], findings: null, shaping: null }); this.#heard = null; }
    if (!d.script) values.trouble = null;
    this.set(values);
    if (d.script) this.read().catch(() => {});
  }
  close() {
    this.stop(); this.#silence(); this.#heard = null; this.#job?.abort(); this.#opening?.abort(); this.#opening = null;
    this.set({ draft: null, facts: null, picture: null, trouble: null, findings: null });
    this.helper.stop();
  }

  /** `body` changes a copy of the draft, which then takes its place and is kept. */
  change(body) {
    if (!this.draft) return;
    const d = new ScriptDraft(this.draft);
    body(d);
    if (same({ ...d }, { ...this.draft })) return;
    this.set({ draft: d });
    Promise.resolve(this.model.library.saveScript(d)).catch(e => this.model.say(words(e)));
  }
  /** A new script. What was there is kept for Undo; typing keeps one step for each pause. */
  write(s, typing = false) {
    const d = this.draft;
    if (!d || d.script === s) return;
    this.change(n => { if (d.script && (!typing || this.#opening === null)) n.past = [...n.past, d.script].slice(-30); n.script = s; });
    this.set({ next: [] });
    this.#reread(typing ? 0.6 : 0);
  }
  /** With a name, a value for one of the script's own settings; else what `Watched` does. */
  set(name, v) {
    if (typeof name !== 'string') return super.set(name);
    this.change(d => { if (v === null || v === undefined) delete d.given[name]; else d.given[name] = v; });
    this.#reread(0.12);
  }
  undo(by) {
    const d = this.draft;
    if (!d) return;
    if (by < 0 && d.past.length) { this.set({ next: [...this.next, d.script] }); this.change(n => { n.script = n.past.pop(); }); }
    else if (by > 0 && this.next.length) { const n = this.next.at(-1); this.set({ next: this.next.slice(0, -1) }); this.change(o => { o.past.push(d.script); o.script = n; }); }
    else return;
    this.#reread(0);
  }
  #reread(after) {
    this.#opening?.abort();
    const mine = new AbortController();
    this.#opening = mine;
    (async () => {
      await sleep(after);
      if (mine.signal.aborted) return;
      this.#opening = null;
      try { await this.read(); } catch { /* shown as the trouble */ }
    })();
  }
  /** Hands the script to the engine and shows where it stands. Throws what is wrong with it. */
  async read() {
    const d = this.draft;
    if (!d) throw new EditError('no script is open');
    this.set({ findings: null }); this.#heard = null;
    try {
      const f = await this.helper.open(d.script, this.#names(d), d.given);
      if (this.draft?.id !== d.id || this.draft.script !== d.script) return;
      this.set({ facts: f, trouble: null });
      this.set({ time: Math.min(this.time, Math.max(0, this.seconds - 1 / this.fps)) });
      this.look();
    } catch (e) {
      if (stopped(e)) throw e;
      if (this.draft?.id === d.id && this.draft.script === d.script) this.set({ trouble: words(e) });
      throw e;
    }
  }

  // MARK: seeing and hearing it

  /** Draws the present moment. While one is being drawn, only the newest wish is kept. */
  async look() {
    if (this.#looking) { this.#again = true; return; }
    if (!this.facts) return;
    this.#looking = true;
    const id = this.draft?.id;
    try {
      const i = await this.helper.look(this.time, this.playing ? 640 : 1280);
      if (this.helper.note && !this.#toldSimpler) { this.#toldSimpler = true; this.model.say(this.helper.note); }
      if (this.draft && this.draft.id === id) { this.set({ picture: i }); if (this.trouble !== null && !this.playing) this.set({ trouble: null }); }
    } catch (e) { if (!stopped(e) && this.draft && this.draft.id === id) { this.set({ trouble: words(e) }); this.stop(); } }
    this.#looking = false;
    if (this.#again) { this.#again = false; this.look(); }
  }
  seek(t) {
    this.set({ time: Math.max(0, Math.min(Math.max(0, this.seconds - 1 / this.fps), t)) });
    if (this.playing) { this.stop(); this.play(); } else this.look();
  }
  toggle() { if (this.playing) this.stop(); else this.play(); }
  async play() {
    if (!this.facts || this.playing) return;
    if (this.time >= this.seconds - 1.5 / this.fps) this.set({ time: 0 });
    this.set({ playing: true });
    const turn = ++this.#playId, d = this.draft, key = JSON.stringify([d.script, d.given]);
    if ((this.facts.sounds ?? 0) > 0) {
      if (this.#heard !== key) {
        this.set({ doing: 'Making the sound' });
        try { const wav = await this.helper.sound(); this.#silence(); this.#player = sounding(wav); this.#heard = key; } catch { this.#silence(); }
        if (!this.busy) this.set({ doing: '' });
      }
    } else this.#silence();
    if (!this.playing || turn !== this.#playId) return;
    this.#from = this.time; this.#begun = performance.now();
    if (this.#player) { this.#player.currentTime = this.time; this.#player.play(); }
    clearInterval(this.#ticker);
    this.#ticker = setInterval(() => this.#tick(), 1000 / 30);
  }
  #silence() { this.#player?.close(); this.#player = null; }
  #tick() {
    if (!this.playing) return;
    // The sound leads, as it cannot wait.
    const p = this.#player, t = p && !p.paused && !p.ended ? p.currentTime : this.#from + (performance.now() - this.#begun) / 1000;
    if (t >= this.seconds) { this.#from = 0; this.#begun = performance.now(); this.set({ time: 0 }); if (p) { p.currentTime = 0; p.play(); } } else this.set({ time: t });
    this.look();
  }
  stop() { clearInterval(this.#ticker); this.#ticker = null; this.#player?.pause(); if (this.playing) { this.set({ playing: false }); this.look(); } }

  async check() {
    return await this.#run('Checking', async tell => {
      const r = await this.helper.check(tell);
      this.set({ findings: (r.findings ?? []).map(f => ({ rule: f.rule ?? '', frame: f.frame ?? 0, until: f.until ?? 0, text: f.text ?? '', serious: f.serious === true })) });
      return r.report ?? '';
    });
  }
  /** These give a JPEG in base64, for the agent. */
  async sheet(times, columns = 4) { return await this.helper.sheet(times ?? null, columns); }
  async strip(t) { return await this.helper.strip(t, 6); }
  async moment(t) { return await this.helper.jpeg(t, 1280); }
  async savePicture(path) { await this.helper.picture(this.time, path); }

  async #run(what, body) {
    if (this.busy) throw new EditError('the Studio is busy; wait for it');
    this.stop();
    this.set({ progress: 0, doing: what });
    try { return await body(x => { if (this.progress !== null) this.set({ progress: x }); }); } finally { this.set({ progress: null, doing: '' }); }
  }
  cancel() { this.#job?.abort(); }
  /** A small picture of an example, made once and kept. One at a time. */
  async poster(name, script) {
    if (this.#kept.has(name)) return this.#kept.get(name);
    const t = this.#posters.then(() => this.helper.poster(name, script)).catch(() => null);
    this.#posters = t;
    const i = await t;
    if (i) this.#kept.set(name, i);
    return i;
  }

  // MARK: making it

  /** Makes the film, or the piece for the open film, and puts it there. Gives the media's id when it is a piece. */
  async make(place = 'bin', at = null, signal = null) {
    if (this.#job) throw new EditError('the Studio is busy; wait for it');
    const job = new AbortController(), stop = () => job.abort();
    if (signal?.aborted) job.abort(); else signal?.addEventListener('abort', stop, { once: true });
    this.#job = job;
    try { return await this.#makeNow(place, at, job.signal); } finally { signal?.removeEventListener('abort', stop); if (this.#job === job) this.#job = null; }
  }
  async #makeNow(place, at, signal) {
    await this.read();
    signal.throwIfAborted();
    const d = this.draft, model = this.model;
    if (!d) throw new EditError('no script is open');
    const path = await this.#run('Making the film', tell => this.helper.film(d, tell, signal));
    signal.throwIfAborted();
    if (!d.home) { await model.openMade(d, path); return null; }
    if (model.project?.ref.id !== d.home) throw new EditError('the film this belongs to is not open');
    const id = await model.placeMade(d, path, model.project, place, at);
    this.change(n => { n.media = id; });
    return id;
  }

  /** Files get short names a script can use: f1, f2. */
  add(paths) {
    this.change(d => {
      for (const p of paths) if (Object.keys(d.files).length < 200 && !Object.values(d.files).includes(p)) d.files[`f${Math.max(0, ...Object.keys(d.files).map(k => Number.parseInt(k.slice(1), 10) || 0)) + 1}`] = p;
    });
    if (this.draft?.script) this.read().catch(() => {});
  }
}
