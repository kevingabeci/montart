// Runs scripts apart from the app, in a hidden window of its own that can be ended at any moment: a script that never ends, or a scene
// too large for this PC, takes only that window with it. The window has no bridge, no network and no storage; what a script needs
// from outside is asked for here, by the short names it was given, and every answer is made here.
//
//   scene.<verb> { worker?, job?, script, given?, names?, ... }   `worker` keeps one script open: 'studio' when left out. `names` is
//       { short name: path } or { short name: { project, media } } for media of the open film.
//   scene.open -> { width, height, fps, seconds, frames, tempo, sounds, cuts, markers, params }
//   scene.frame { t, side? | scale? }, scene.sheet { times?, columns, width? }, scene.strip { t, frames } -> { jpeg: base64 }
//   scene.check -> { findings: [{ rule, frame, until, text, serious }], report };  scene.sound -> { l, r } at 48 kHz
//   scene.picture { t, path }: a .png or .exr the person chose with dialog.save;  scene.make { id, clear?, side? } -> { path }
//   scene.stop { worker };  says: scene.progress { job, progress }
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { EditError } from '../core/edl.js'
import * as bridge from './bridge.js'
import { Cancelled, FFMPEG, FFPROBE, SAFE, run, start } from './ffmpeg.js'
import { VersionMedia, calm, movieAsset, reading, samples } from './media.js'
import { TYPES } from './protocol.js'
import { Pull } from './source.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), ORIGIN = 'https://scene.montart'
const NEVER = 'The script did not finish. It may be going round for ever, or ask too much of this PC.', GONE = 'The studio stopped. The scene may be too large for this PC.'
/** How long each may go without a sign of life, in seconds. */
const PATIENCE = { open: 90, look: 90, sheet: 180, strip: 180, check: 180, sound: 180, picture: 180, film: 300 }
const OPEN = [/^src\/(scene|core)\/[\w-]+\.(js|html)$/, /^src\/ui\/vision\.js$/, /^node_modules\/@mediapipe\/tasks-vision\/(vision_bundle\.mjs|wasm\/[\w.-]+)$/, /^assets\/models\/[\w-]+\.tflite$/]
// The page may start its thread and the finder of faces; the thread, where scripts run, may not even do that.
const PAGE_RULES = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"
const THREAD_RULES = "default-src 'none'; script-src 'self' 'unsafe-eval'; worker-src 'none'; connect-src 'none'"

// Videos, a picture at a time ------------------------------------------------------------------------------------

/** One video as a script reads it. Forwards it reads on; going back or far ahead it starts anew there. */
export class Film {
  static async open(file) {
    const f = new Film()
    f.media = await VersionMedia.load('scene', 'scene', file)
    const r = await run(FFPROBE, ['-v', 'error', ...SAFE, '-select_streams', 'V:0', '-show_entries', 'packet=pts_time,flags:stream=color_space,height:format=start_time', '-of', 'compact', file])
    const text = r.out.toString('latin1'), from = Number(/^format\|start_time=(-?[\d.]+)/m.exec(text)?.[1] ?? 0), at = []
    for (const m of text.matchAll(/^packet\|pts_time=([^|\r\n]*)\|flags=(\S*)/gm)) if (!m[2].includes('D')) at.push(m[1] === 'N/A' ? NaN : Number(m[1]) - from)
    if (r.code !== 0 || !at.length) throw new EditError(`${path.basename(file).slice(0, 80)} is not a video`)
    // A file that does not say when its pictures are has them evenly.
    f.at = at.every(Number.isFinite) ? at.sort((a, b) => a - b) : at.map((_, i) => i / f.media.fps)
    // Large video that does not name its colours means the ones of HD.
    const space = /color_space=(\S+?)(?:\||\s)/.exec(text)?.[1], tall = Number(/^stream\|.*\bheight=(\d+)/m.exec(text)?.[1] ?? 0)
    f.colours = (!space || space === 'unknown') && tall >= 720 ? ['scale=in_color_matrix=bt709'] : []
    return f
  }
  get about() { const m = this.media; return { width: m.size.width, height: m.size.height, seconds: m.duration, step: 1 / Math.max(1, m.fps), alpha: m.alpha } }
  /** The one standing at `t`; a `part` of 2 is half as wide and high. */
  async picture(t, part) {
    if (!(Number.isFinite(t) && [1, 2, 4, 8, 16].includes(part))) throw new EditError('that is not a moment of a video')
    let low = 0, high = this.at.length - 1
    while (low < high) { const mid = (low + high + 1) >> 1; if (this.at[mid] <= t + 1e-4) low = mid; else high = mid - 1 }
    if (this.last?.i === low && this.last.part === part) return this.last.picture
    const { size } = this.media, width = Math.max(2, Math.round(size.width / part)), height = Math.max(2, Math.round(size.height / part)), bytes = width * height * 4
    if (!this.pull || this.part !== part || low < this.next || this.at[low] - (this.at[this.next] ?? 0) > 1.5) {
      this.pull?.close()
      // Between two pictures, so that there is no doubt which one comes first.
      const skip = low > 0 ? ['-ss', Math.max(0, (this.at[low - 1] + this.at[low]) / 2).toFixed(6)] : []
      this.pull = new Pull(start(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...reading(this.media), ...skip, '-i', movieAsset(this.media.path), '-map', '0:V:0', '-an', '-sn', '-dn',
        '-vf', [...calm(this.media), ...this.colours, `scale=${width}:${height}:flags=${part > 1 ? 'area' : 'bicubic'}:out_range=pc`, 'format=rgba'].join(','), '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']), bytes * 2)
      this.part = part; this.next = low
    }
    let data = null
    while (this.next <= low) { const d = await this.pull.read(bytes); if (!d) break; data = d; this.next++ }
    // Fewer pictures than the file said: the last one stands.
    if (!data) { this.at.length = Math.max(1, Math.min(this.at.length, this.next)); this.close(); if (this.at.length > low) throw new EditError('that video cannot be read'); return this.picture(t, part) }
    const picture = { data, width, height, from: low === 0 ? -Infinity : this.at[low], until: this.at[low + 1] ?? Infinity }
    this.last = { i: low, part, picture }
    return picture
  }
  close() { this.pull?.close(); this.pull = null }
}

/** Takes the pictures of a film being made and writes it, first under another name. */
class Writer {
  constructor(to) { this.to = to; this.temp = path.join(path.dirname(to), `making-${crypto.randomUUID()}${path.extname(to)}`); this.sound = `${this.temp}.wav` }
  begin({ width, height, rate, seconds, clear, bits, sound }) {
    if (this.child) throw new EditError('one film at a time')
    const whole = (v, high) => { if (!Number.isInteger(v) || v < 1 || v > high) throw new EditError('that is not a film'); return v }
    this.size = whole(width, 8192) * whole(height, 8192) * 4
    if (!(seconds > 0 && seconds <= 3600)) throw new EditError('that is not a film')
    if (sound) fs.writeFileSync(this.sound, sound)
    const tags = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
    this.child = start(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', `${whole(rate[0], 240000)}/${whole(rate[1], 1001)}`, '-i', 'pipe:0', ...(sound ? ['-i', this.sound] : []),
      '-map', '0:v', ...(sound ? ['-map', '1:a', '-c:a', 'aac', '-b:a', '256k', '-t', String(seconds)] : []), '-vf', `scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=${clear ? 'yuva444p10le' : 'yuv420p'}`,
      ...(clear ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-alpha_bits', '16'] : ['-c:v', 'libx264', '-preset', 'fast', '-profile:v', 'high', '-b:v', String(whole(bits, 2e9))]), ...tags, '-movflags', '+faststart', '-y', this.temp], { stdin: 'pipe' })
    this.child.stdout.resume()
  }
  async write(rgba) {
    if (!this.child || rgba?.length !== this.size) throw new EditError('that is not a picture of the film')
    if (this.child.exitCode !== null || this.child.stdin.destroyed) await this.end()
    if (!this.child.stdin.write(Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength))) await Promise.race([new Promise(ok => this.child.stdin.once('drain', ok)), this.child.done])
  }
  async end() {
    this.child.stdin.end()
    const { code, said } = await this.child.done
    fs.rmSync(this.sound, { force: true })
    if (code !== 0) { const e = new EditError('the film could not be written'); e.detail = said; throw e }
    fs.renameSync(this.temp, this.to)
    this.finished = true
  }
  async halt() {
    if (this.finished) return
    this.finished = true
    this.child?.kill('SIGKILL')
    await this.child?.done.catch(() => {})
    for (const f of [this.temp, this.sound]) fs.rmSync(f, { force: true, maxRetries: 5, retryDelay: 100 })
  }
}

// The window --------------------------------------------------------------------------------------------------

const ours = new Set()
/** One hidden window with one script in it. */
export class SceneEngine {
  /** `outside` answers what a script asks for: { media(project, id) -> path, speak(text) }. `extra` serves further files, for the tests. */
  constructor(name, { outside, extra = () => null, thread = null, patience = PATIENCE }) { this.name = name; this.outside = outside; this.extra = extra; this.thread = thread; this.patience = patience; this.waits = new Map(); this.count = 0; this.films = new Map(); this.sounds = new Map(); this.opened = null; this.names = new Map(); this.turn = Promise.resolve() }

  #session() {
    const s = electron.session.fromPartition(`scene-${this.name}`)
    if (s.protocol.isProtocolHandled('https')) return s
    s.setPermissionRequestHandler((_c, _p, done) => done(false)); s.setPermissionCheckHandler(() => false); s.setDevicePermissionHandler(() => false)
    s.on('will-download', e => e.preventDefault())
    s.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith(`${ORIGIN}/`) && !d.url.startsWith('devtools:') }))
    s.protocol.handle('https', async request => {
      const url = new URL(request.url), no = () => new Response('not found', { status: 404 })
      let rel; try { rel = decodeURIComponent(url.pathname.slice(1)) } catch { return no() }
      if (url.origin !== ORIGIN || request.method !== 'GET' || rel.split('/').some(p => p === '..' || p === '.' || p === '')) return no()
      const file = OPEN.some(o => o.test(rel)) ? path.join(ROOT, ...rel.split('/')) : this.extra(rel)
      if (!file) return no()
      try { return new Response(await fs.promises.readFile(file), { headers: { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': rel === 'src/scene/index.html' ? PAGE_RULES : THREAD_RULES } }) } catch { return no() }
    })
    return s
  }

  #start() {
    if (this.starting) return this.starting
    let w = null, late = null
    return this.starting = (async () => {
      w = this.window = new electron.BrowserWindow({ show: false, width: 320, height: 200, skipTaskbar: true, focusable: false, title: 'Montart scene', webPreferences: { session: this.#session(), preload: path.join(ROOT, 'src', 'scene', 'port.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, webviewTag: false, backgroundThrottling: false, spellcheck: false } })
      const id = w.id, c = w.webContents
      ours.add(id); w.once('closed', () => ours.delete(id))
      w.setMenu?.(null)
      c.setWindowOpenHandler(() => ({ action: 'deny' })); c.setAudioMuted(true)
      for (const e of ['will-navigate', 'will-redirect', 'will-attach-webview']) c.on(e, event => event.preventDefault())
      c.once('render-process-gone', () => { if (this.window === w) this.kill(new EditError(GONE)) })
      const line = new electron.MessageChannelMain(), page = new electron.MessageChannelMain()
      const ready = new Promise((ok, no) => {
        this.notReady = no
        line.port1.on('message', e => { if (this.window !== w) return; if (e.data?.ready) ok(); else this.#hear(e.data) })
        page.port1.on('message', e => { if (this.window === w) this.kill(new EditError(`the studio could not start: ${String(e.data?.dead).slice(0, 300)}`)) })
      })
      ready.catch(() => {})
      line.port1.start(); page.port1.start()
      this.line = line.port1
      late = setTimeout(() => { if (this.window === w) this.kill(new EditError('the studio did not start')) }, 60_000)
      await c.loadURL(`${ORIGIN}/src/scene/index.html${this.thread ? `?worker=${encodeURIComponent(this.thread)}` : ''}`)
      c.postMessage('montart:line', null, [line.port2, page.port2])
      await ready
    })().catch(e => { if (w && this.window === w) this.kill(e); throw w?.why ?? e }).finally(() => clearTimeout(late))
  }

  /** Ends whatever is being done, and the window with it. The next question starts a new one. */
  kill(error = new Cancelled()) {
    const w = this.window, all = [...this.waits.values()]
    this.window = null; this.starting = null; this.opened = null; this.line = null
    this.waits.clear(); clearTimeout(this.idle)
    this.notReady?.(error)
    for (const f of this.films.values()) f.then(x => x.close(), () => {})
    this.films.clear(); this.sounds.clear()
    if (w) w.why = error
    if (w && !w.isDestroyed()) { try { w.webContents.forcefullyCrashRenderer() } catch {} w.destroy() }
    for (const x of all) x.no(error)
  }

  /** The files a script may know, checked: they are on this PC and are files. */
  #files(names) {
    const out = new Map()
    for (const [k, v] of Object.entries(names ?? {}).slice(0, 2000)) {
      const file = typeof v === 'string' ? v : this.outside.media(v?.project, v?.media)
      if (typeof file !== 'string' || !path.isAbsolute(file) || file.includes('\0') || /^[\\/]{2}/.test(file)) continue
      try { const s = fs.statSync(file); if (s.isFile()) out.set(k, { path: file, size: s.size, stamp: `${s.size}-${Math.trunc(s.mtimeMs)}` }) } catch { /* a file that is gone is one the script does not have */ }
    }
    return out
  }
  /**
   * Does one thing with a script, which is opened first when it is not the one that is open. `what` is a word SceneWorker.handle knows;
   * `to` is where a film is written.
   */
  ask(what, { script, given = {}, names = {} }, fields = {}, { tell = () => {}, to = null } = {}) {
    const mine = this.round ??= {}
    const job = this.turn.then(async () => {
      if (mine !== this.round) throw new Cancelled()
      if (typeof script !== 'string') throw new EditError('there is no script')
      clearTimeout(this.idle)
      const files = this.#files(names), listed = Object.fromEntries([...files].map(([k, f]) => [k, { file: path.basename(f.path), stamp: f.stamp }])), key = JSON.stringify([script, given, [...files].map(([k, f]) => [k, f.path, f.stamp])])
      try {
        if (what === 'open' || !this.opened || this.opened.key !== key) {
          await this.#start()
          this.opened = null; this.names = files
          for (const f of this.films.values()) f.then(x => x.close(), () => {})
          this.films.clear(); this.sounds.clear()
          const facts = await this.#send('open', { script, given: given ?? {}, names: listed })
          this.opened = { key }
          if (what === 'open') return facts
        }
        return await this.#send(what, fields, tell, to)
      } finally { this.idle = setTimeout(() => this.kill(), 300_000); this.idle.unref?.() }
    })
    this.turn = job.catch(() => {})
    return job
  }
  stop() { this.round = null; this.kill() }

  async #send(what, fields, tell = () => {}, to = null) {
    const id = ++this.count, writer = to ? new Writer(to) : null
    this.writer = writer
    let watch = null
    try {
      return await new Promise((ok, no) => {
        const w = { ok, no, tell, heard: Date.now() }
        this.waits.set(id, w)
        // Work in hand cannot be interrupted from outside, so the window doing it goes.
        watch = setInterval(() => { if (Date.now() - w.heard > this.patience[what] * 1000) this.kill(new EditError(NEVER)) }, 500)
        this.line.postMessage({ id, a: { ...fields, do: what } })
      })
    } finally { clearInterval(watch); await writer?.halt(); this.writer = null }
  }
  #hear(m) {
    if (!m || typeof m !== 'object') return
    if (m.ask !== undefined) {
      const line = this.line
      this.#answer(String(m.what), m.args ?? {}).then(value => ({ answer: m.ask, value }), e => ({ answer: m.ask, error: String(e?.message ?? e) }))
        .then(a => { for (const w of this.waits.values()) w.heard = Date.now(); if (this.line === line) line.postMessage(a) })
      return
    }
    const w = this.waits.get(m.id)
    if (!w) return
    if (m.progress !== undefined) { w.heard = Date.now(); w.tell(Math.max(0, Math.min(1, Number(m.progress) || 0))); return }
    this.waits.delete(m.id)
    if (m.error !== undefined) w.no(m.cancelled ? new Cancelled() : new EditError(String(m.error))); else w.ok(m.ok)
  }

  // What a script may ask for. Everything it says is doubted: it can only name files it was given.
  #file(a) { const f = this.names.get(a.name); if (!f) throw new EditError('there is no such file'); return f }
  #once(key, make) { if (!this.sounds.has(key)) { this.sounds.set(key, make()); if (this.sounds.size > 6) this.sounds.delete(this.sounds.keys().next().value) } return this.sounds.get(key) }
  async #answer(what, a) {
    switch (what) {
      case 'bytes': { const f = this.#file(a); if (f.size > 2 ** 29) throw new EditError(`${path.basename(f.path).slice(0, 80)} is too large to be read whole`); return new Uint8Array(await fs.promises.readFile(f.path)) }
      case 'near': {
        const none = new Uint8Array(0), dir = path.dirname(this.#file(a).path), rel = String(a.relative ?? '')
        if (!rel || rel.length > 500 || /[:\0]/.test(rel) || path.isAbsolute(rel)) return none
        try {
          const home = await fs.promises.realpath(dir), at = await fs.promises.realpath(path.join(dir, rel)), s = await fs.promises.stat(at)
          return at.startsWith(home.endsWith(path.sep) ? home : home + path.sep) && s.isFile() && s.size <= 2 ** 29 ? new Uint8Array(await fs.promises.readFile(at)) : none
        } catch { return none }
      }
      case 'sound': return this.#once(`sound|${a.name}`, async () => { const s = await samples(this.#file(a).path), n = s.length >> 1, left = new Float32Array(n), right = new Float32Array(n); for (let i = 0; i < n; i++) { left[i] = s[i * 2]; right[i] = s[i * 2 + 1] } return { left, right } })
      case 'mono': return samples(this.#file(a).path, { rate: 24000, channels: 1 })
      case 'speech': return this.#speech(String(a.text ?? '').slice(0, 5000), Math.min(2, Math.max(0.5, Number(a.speed) || 1)))
      // Read only, never run: it is asked where the first mistake is.
      case 'syntax': try { new vm.Script(`(function () { {${String(a.script ?? '').slice(0, 2_000_000)}\n}\n})`, { filename: 'montart-script' }); return null } catch (e) { const n = Number(/montart-script:(\d+)/.exec(String(e.stack))?.[1]); return n > 0 ? Math.min(n, String(a.script).split('\n').length) : null }
      case 'reel': {
        this.#file(a)
        if (this.films.size >= 24) { const [k, f] = this.films.entries().next().value; this.films.delete(k); f.then(x => x.close(), () => {}) }
        const reel = `r${++this.count}`, f = Film.open(this.#file(a).path)
        this.films.set(reel, f)
        try { return { reel, ...(await f).about } } catch (e) { this.films.delete(reel); throw e }
      }
      case 'frame': { const f = await this.films.get(a.reel); if (!f) throw new EditError('that video is no longer being read'); return f.picture(Number(a.t), a.part) }
      case 'shut': { const f = this.films.get(a.reel); this.films.delete(a.reel); f?.then(x => x.close(), () => {}); return null }
      case 'begin': case 'write': case 'end': case 'halt': {
        if (!this.writer) throw new EditError('no film is being made')
        if (what === 'begin') this.writer.begin(a); else if (what === 'write') await this.writer.write(a.rgba); else if (what === 'end') await this.writer.end(); else await this.writer.halt()
        return null
      }
      default: throw new EditError('Montart does not give that to a script')
    }
  }
  async #speech(text, speed) {
    const s = await this.outside.speak(text), words = s.words.map(w => ({ w: w.t ?? w.w, at: (w.s ?? w.at) / speed, end: (w.e ?? w.end) / speed }))
    if (speed === 1 || !s.samples.length) return { samples: s.samples, words }
    // Quicker or slower at the same pitch.
    const r = await run(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'f32le', '-ar', '48000', '-ac', '1', '-i', 'pipe:0', '-af', `atempo=${speed}`, '-f', 'f32le', '-ar', '48000', '-ac', '1', 'pipe:1'], { input: Buffer.from(s.samples.buffer, s.samples.byteOffset, s.samples.byteLength) })
    if (r.code !== 0) throw new EditError('those words could not be spoken')
    return { samples: new Float32Array(new Uint8Array(r.out).buffer, 0, r.out.length >> 2), words }
  }
}

// The bridge ---------------------------------------------------------------------------------------------------

export function register({ handle, send, app = electron.app, call = bridge.call, extra, thread }) {
  const engines = new Map()
  // What the other parts of Montart know is asked of them the way the window does.
  const paths = new Map(), outside = { media: (_project, id) => paths.get(id), speak: text => call('media.speak', { text }) }
  const engine = name => {
    const n = name === undefined ? 'studio' : String(name)
    if (!/^[a-z]{1,20}$/.test(n)) throw new EditError('that is not a worker')
    if (!engines.has(n)) { if (engines.size >= 4) throw new EditError('too many scripts at once'); engines.set(n, new SceneEngine(n, { outside, extra, thread })) }
    return engines.get(n)
  }
  const KEYS = ['script', 'given']
  const ask = async (what, a, fields, more = {}) => {
    for (const v of Object.values(a.names ?? {})) if (v && typeof v === 'object') { try { const id = String(v.media); paths.set(id, (await call('media.facts', { id })).path) } catch { paths.delete(String(v.media)) } }
    return engine(a.worker).ask(what, a, fields, { ...more, tell: progress => { if (a.job !== undefined) send('scene.progress', { job: a.job, progress }) } })
  }
  const verb = (name, keys, does) => handle(`scene.${name}`, args => does(bridge.take(args, ...KEYS, ...keys)))
  verb('open', ['names'], a => ask('open', a))
  verb('frame', ['t', 'scale'], async a => { const f = typeof a.scale === 'number' ? await ask('open', a) : null; return ask('look', a, { t: a.t, side: f ? Math.max(f.width, f.height) * a.scale : a.side }) })
  verb('sheet', ['times', 'columns'], a => ask('sheet', a, { times: a.times, columns: a.columns, width: a.width }))
  verb('strip', ['t', 'frames'], a => ask('strip', a, { t: a.t, frames: a.frames }))
  verb('check', [], a => ask('check', a))
  verb('sound', [], a => ask('sound', a))
  verb('picture', ['t', 'path'], async a => {
    if (typeof a.path !== 'string' || !/\.(png|exr)$/i.test(a.path)) throw new EditError('a picture is saved as .png or .exr')
    const { file } = await ask('picture', a, { t: a.t, exr: /\.exr$/i.test(a.path) })
    await call('dialog.write', { path: a.path, data: file })
    return {}
  })
  verb('make', ['options'], async a => {
    const o = { ...a.options, ...a }, to = await call('project.filmPath', { id: o.id ?? crypto.randomUUID().toUpperCase(), ending: o.clear === true ? 'mov' : 'mp4' })
    await ask('film', a, { clear: o.clear === true, side: o.side }, { to })
    return { path: to }
  })
  handle('scene.stop', args => { const n = String(bridge.take(args, 'worker').worker ?? 'studio'); engines.get(n)?.stop() })

  const end = () => { for (const e of engines.values()) e.stop() }
  // A hidden window must not keep Montart going once the last one that can be seen is closed.
  app.on('browser-window-created', (_e, w) => w.once('closed', () => setImmediate(() => { const all = electron.BrowserWindow.getAllWindows(); if (all.length && all.every(x => ours.has(x.id))) end() })))
  app.on('before-quit', end)
  return { end, engines }
}
