// Voices, music and sound effects from ElevenLabs, through its own command line program and the person's
// own sign-in. Montart never sees a key. Everything made is kept, so the same words are never paid for twice.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { stoppable } from './agent.js'
import { readJSON, writeWhole } from './agentTools.js'
import { endProgram, findProgram, mergeEnv } from './assistant.js'
import { Cancelled, ffmpeg, ffprobe, SAFE } from './ffmpeg.js'
import { sides } from './media.js'

/// Runs another program without a shell and gives back what it wrote.
export const Tool = {
  run(program, args, { env = {}, seconds = 60, signal, started = () => {} } = {}) {
    return new Promise((ok, no) => {
      if (signal?.aborted) { no(new Cancelled()); return }
      const p = spawn(program.path, [...program.args, ...args], { env: mergeEnv({ ...program.env, ...env }), windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] })
      const out = []
      let err = Buffer.alloc(0)
      const stop = () => endProgram(p), late = setTimeout(stop, seconds * 1000), done = () => { clearTimeout(late); signal?.removeEventListener('abort', stop) }
      signal?.addEventListener('abort', stop, { once: true })
      p.stdout.on('data', d => out.push(d))
      p.stderr.on('data', d => { err = Buffer.concat([err, d]).subarray(-4000) })
      p.on('error', e => { done(); no(new EditError(`that program could not be started (${e.code ?? 'unknown'})`)) })
      p.on('close', code => { done(); if (signal?.aborted) no(new Cancelled()); else ok({ out: Buffer.concat(out), err: err.toString('utf8'), code }) })
      started(p)
    })
  },
}

const ENDINGS = ['mp3', 'm4a', 'wav', 'aif', 'aiff']
const FILE = /^[0-9a-f]{24}\.(?:mp3|m4a|wav|aif|aiff)$/
const nameOf = data => createHash('sha256').update(data).digest('hex').slice(0, 24)

/// Sounds in Montart's own folder, named after what was asked for.
export class SoundShelf {
  static mostSounds = 40
  static mostLetters = 4000
  static tooMuch = 'that is more ElevenLabs sound than you may make for one request. Ask the person to press the button themselves, or to say go on'
  static quiet = { ELEVENLABS_TELEMETRY: 'off' }
  static find() {
    const c = process.arch === 'arm64' ? 'arm64' : 'x64'
    return findProgram('elevenlabs', { native: d => [path.join(d, 'node_modules', '@elevenlabs', 'cli', 'node_modules', '@elevenlabs', `cli-win32-${c}`, 'elevenlabs.exe'), path.join(d, 'node_modules', '@elevenlabs', `cli-win32-${c}`, 'elevenlabs.exe')] })
  }
  static name = nameOf
  #spent = 0; #asked = 0; #letters = 0; #making = new Map()
  ending = 'mp3'
  /// Tests put their own maker here, so they never spend anything: async (kind, body) -> { sound, about }.
  maker = null
  changed = () => {}
  constructor(root) { this.root = root }

  /// How many new sounds were made since the count was last set back.
  get made() { return this.#spent }
  startCount() { this.#spent = 0; this.#asked = 0; this.#letters = 0; this.changed() }
  allows(sounds, letters) { return this.#asked + sounds <= SoundShelf.mostSounds && this.#letters + letters <= SoundShelf.mostLetters }
  get files() { try { return readdirSync(this.root).filter(f => FILE.test(f)) } catch { return [] } }
  state() { return { asked: this.#asked, letters: this.#letters, made: this.#spent, files: this.files, ready: !!this.maker || !!SoundShelf.find() } }

  /// Where a sound lies. Only names the shelf gives are taken.
  url(file) {
    if (typeof file !== 'string' || !FILE.test(file)) throw new EditError('that is not a sound')
    return path.join(this.root, file)
  }
  #key(kind, body) { return nameOf(kind + JSON.stringify(body)) }
  has(kind, body) { return existsSync(this.url(`${this.#key(kind, body)}.${this.ending}`)) }

  /// `agent` is true inside anything an agent started. What it may spend on one request is limited here, where the
  /// credits go, whichever tool it uses. The person's own buttons are not limited.
  async #make(kind, body, { agent = false, signal } = {}) {
    if (signal?.aborted) throw new Cancelled()
    const k = this.#key(kind, body), file = `${k}.${this.ending}`, sound = this.url(file), notes = path.join(this.root, k + '.json')
    if (existsSync(sound)) return { file, about: readJSON(notes) }
    // The request goes on by itself even if the person presses Stop: it is paid for by then, so it is kept for next time.
    let t = this.#making.get(k)
    if (!t) {
      if (agent) {
        const n = kind === 'voice' ? [...body.text].length : 0
        if (!this.allows(1, n)) throw new EditError(SoundShelf.tooMuch)
        this.#asked += 1; this.#letters += n
      }
      t = this.#order(kind, body, file, sound, notes).finally(() => { this.#making.delete(k); this.changed() })
      this.#making.set(k, t)
    }
    return await stoppable(t, signal)
  }
  async #order(kind, body, file, sound, notes) {
    const got = await (this.maker ?? ask)(kind, body)
    if (got.sound.length < 200) throw new EditError('ElevenLabs sent back an empty sound')
    mkdirSync(this.root, { recursive: true })
    const fresh = path.join(this.root, `new-${file}`)
    writeFileSync(fresh, got.sound)
    // A sound that cannot be played must not be kept, or it would be used for ever.
    if (!(await SoundShelf.seconds(fresh) > 0)) { rmSync(fresh, { force: true }); throw new EditError('ElevenLabs sent a sound that cannot be played') }
    if (got.about) writeWhole(notes, JSON.stringify(got.about) + '\n')
    renameSync(fresh, sound)
    this.#spent += 1
    return { file, about: got.about ?? null }
  }

  // MARK: what can be asked for

  static words(text, voice) { return { voice, text, model_id: 'eleven_v4' } }
  /// In steps of ten seconds, so that a film that grows a little keeps its music.
  static musicBody(prompt, seconds) { return { prompt, music_length_ms: Math.min(600, Math.max(10, Math.ceil(seconds / 10) * 10)) * 1000, force_instrumental: true, model_id: 'music_v2_5' } }
  static effectBody(prompt, seconds) { return { text: prompt, duration_seconds: Math.min(30, Math.max(0.5, Math.round(seconds * 2) / 2)), model_id: 'eleven_text_to_sound_v3' } }

  async voice(text, speaker, o) {
    if (typeof speaker !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(speaker)) throw new EditError('that ElevenLabs voice is gone. Choose another')
    const r = await this.#make('voice', SoundShelf.words(said(text), speaker), o)
    return { file: r.file, words: r.about ? SoundShelf.timed(r.about) : [] }
  }
  async music(prompt, seconds, o) { return (await this.#make('music', SoundShelf.musicBody(said(prompt), length(seconds)), o)).file }
  async effect(prompt, seconds, o) { return (await this.#make('fx', SoundShelf.effectBody(said(prompt), length(seconds)), o)).file }

  /// Takes in a sound file the person chose.
  async take(from) {
    const end = path.extname(String(from)).slice(1).toLowerCase()
    if (!ENDINGS.includes(end)) throw new EditError('choose an mp3, m4a, wav or aiff file')
    let s
    try { s = statSync(from) } catch { s = null }
    if (!s?.isFile()) throw new EditError('that sound cannot be read')
    if (s.size > 300_000_000) throw new EditError('that sound file is too big')
    if (!(await SoundShelf.seconds(from) > 0)) throw new EditError('that sound cannot be read')
    const hash = createHash('sha256')
    for await (const d of createReadStream(from)) hash.update(d)
    const file = `${hash.digest('hex').slice(0, 24)}.${end}`
    mkdirSync(this.root, { recursive: true })
    if (!existsSync(this.url(file))) { const fresh = path.join(this.root, `new-${file}`); copyFileSync(from, fresh); renameSync(fresh, this.url(file)) }
    this.changed()
    return file
  }

  /// Letters with their times become words. Directions in square brackets are not spoken.
  static timed(j) {
    const list = k => Array.isArray(j?.[k]) ? j[k] : [], num = x => typeof x === 'number' ? x : 0
    const letters = list('characters').map(c => typeof c === 'string' ? c : ''), from = list('character_start_times_seconds').map(num), to = list('character_end_times_seconds').map(num)
    if (letters.length !== from.length || from.length !== to.length) return []
    const out = []
    let now = null, aside = false
    letters.forEach((l, i) => {
      if (l === '[') aside = true
      if (aside) { if (l === ']') aside = false; return }
      if (!l.trim()) { if (now) { out.push(now); now = null } return }
      if (!now) now = { s: from[i], e: to[i], t: l }; else { now.t += l; now.e = Math.max(now.e, to[i]) }
    })
    if (now) out.push(now)
    return out.map(w => ({ s: w.s, e: Math.max(w.e, w.s + 0.03), t: w.t }))
  }
  /// A sound as 48 kHz stereo.
  static async samples(file) {
    const raw = await ffmpeg([...SAFE, '-i', file, '-map', '0:a:0', '-vn', '-af', await sides(file), '-ar', '48000', '-f', 'f32le', 'pipe:1'], { trouble: 'that sound cannot be read', limit: 2 ** 31 })
    const n = Math.floor(raw.length / 8), all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + n * 8)), l = new Float32Array(n), r = new Float32Array(n)
    for (let i = 0; i < n; i++) { l[i] = all[i * 2]; r[i] = all[i * 2 + 1] }
    return { l, r }
  }
  static async seconds(file) {
    try {
      const j = await ffprobe(file), a = j.streams?.find(s => s.codec_type === 'audio'), t = Number(a?.duration ?? j.format?.duration)
      return a && Number.isFinite(t) ? Math.max(0, t) : 0
    } catch { return 0 }
  }
}

const said = t => { if (typeof t !== 'string' || !t.trim()) throw new EditError('say what it should sound like'); return t }
const length = s => { if (!Number.isFinite(s)) throw new EditError('give the length in seconds'); return s }

async function ask(kind, body) {
  const tool = SoundShelf.find()
  if (!tool) throw new EditError("ElevenLabs is not set up on this PC. Open Accounts to connect it, or choose the PC's voice")
  let args
  if (kind === 'voice') {
    const { voice, ...rest } = body
    args = ['text-to-speech', 'convert_with_timestamps', '--voice-id', voice, '--format', 'json']
    body = rest
  } else if (kind === 'music') args = ['music', 'compose', '--format', 'raw']
  else args = ['text-to-sound-effects', 'convert', '--format', 'raw']
  const r = await Tool.run(tool, [...args, '--json', JSON.stringify(body)], { env: SoundShelf.quiet, seconds: 240 })
  if (r.code !== 0) throw new EditError(trouble(r.err + r.out.subarray(0, 2000).toString('utf8')))
  if (kind !== 'voice') return { sound: r.out, about: null }
  let j = null
  try { j = JSON.parse(r.out.toString('utf8')) } catch { /* said below */ }
  if (typeof j?.audio_base64 !== 'string') throw new EditError('ElevenLabs answered in a way Montart does not know')
  return { sound: Buffer.from(j.audio_base64, 'base64'), about: j.alignment ?? null }
}
export function trouble(text) {
  const s = text.toLowerCase(), any = (...w) => w.some(x => s.includes(x))
  if (any('quota', 'credits')) return 'there are not enough ElevenLabs credits left for this'
  if (any('401', 'unauthorized', 'not logged in', 'authenticat')) return 'ElevenLabs is signed out. Open Accounts to connect it'
  if (any('429', 'too_many')) return 'ElevenLabs is busy. Try again in a minute'
  if (any('voice_not_found')) return 'that ElevenLabs voice is gone. Choose another'
  return 'ElevenLabs could not make that sound'
}

export function register({ handle, send, app, helper = null }) {
  const all = helper ? Promise.resolve(() => helper) : import('./account.js').then(m => () => m.parts({ send, app }))
  const on = (name, fn) => handle(name, async args => fn((await all)(), args ?? {}))
  // While an agent is at work, whatever is bought counts as its own unless the window says a person's button did it.
  const who = (p, a) => a.person === true ? { agent: false } : p.agent.spending()
  on('eleven.state', p => p.shelf.state())
  on('eleven.voice', (p, a) => p.shelf.voice(a.text, a.speaker, who(p, a)))
  on('eleven.music', (p, a) => p.shelf.music(a.prompt, a.seconds, who(p, a)))
  on('eleven.effect', (p, a) => p.shelf.effect(a.prompt, a.seconds, who(p, a)))
  on('eleven.allows', (p, a) => p.shelf.allows(a.sounds, a.letters))
  on('eleven.has', (p, a) => a.list.map(x => a.kind === 'voice' ? p.shelf.has('voice', SoundShelf.words(x.text, x.speaker)) : p.shelf.has('fx', SoundShelf.effectBody(x.text, x.seconds))))
  on('eleven.take', (p, a) => p.shelf.take(typeof a === 'string' ? a : a.path))
  on('eleven.seconds', (p, a) => SoundShelf.seconds(p.shelf.url(typeof a === 'string' ? a : a.file)))
  on('eleven.samples', (p, a) => SoundShelf.samples(p.shelf.url(typeof a === 'string' ? a : a.file)))
}
