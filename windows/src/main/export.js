// The writing half of the export: takes finished pictures and sound from the window and writes the file with ffmpeg,
// loudness set to -14 LUFS. The window draws and mixes; nothing here changes what is seen.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { EditError } from '../core/edl.js'
import { take } from './bridge.js'
import { Cancelled, FFMPEG, ffmpeg, start } from './ffmpeg.js'
import { movieAsset } from './media.js'

export const ExportKind = { youtube: 'YouTube', short: 'Short', draft: 'Draft', custom: 'Custom', gif: 'GIF', sound: 'Sound Only' }
export const Codec = { h264: 'H.264', hevc: 'HEVC', prores: 'ProRes 422' }
export const SHAPES = { 'As the Film': null, '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 0.8, '21:9': 21 / 9, film: null, wide: 16 / 9, tall: 9 / 16, square: 1, portrait: 0.8, cinema: 21 / 9 }
/** The word on the button, or its short name. */
export function kindOf(k) {
  const found = Object.entries(ExportKind).find(([a, b]) => k === a || k === b)
  if (!found) throw new EditError('Montart does not know that kind of export')
  return found[0]
}
const codecOf = o => { const c = o?.codec ?? 'h264', f = Object.entries(Codec).find(([a, b]) => c === a || c === b); if (!f) throw new EditError('Montart does not know that format'); return f[0] }
export function ending(kind, options = {}) { const k = kindOf(kind); return k === 'gif' ? 'gif' : k === 'sound' ? 'm4a' : k === 'custom' && codecOf(options) === 'prores' ? 'mov' : 'mp4' }

export function renderSize(kind, options = {}, source) {
  // Halves go away from zero, as Swift's rounded() does; sizes are never below zero.
  const even = x => Math.round(x / 2) * 2, { width: w, height: h } = source
  switch (kindOf(kind)) {
    case 'youtube': return { width: even(w), height: even(h) }
    case 'short': return { width: 1080, height: 1920 }
    case 'draft': { const s = Math.min(1, 720 / h); return { width: even(w * s), height: even(h * s) } }
    case 'custom': {
      const shape = options?.shape ?? 'As the Film'
      if (!Object.hasOwn(SHAPES, shape)) throw new EditError('Montart does not know that shape')
      const r = SHAPES[shape] ?? w / Math.max(1, h), side = Number(options?.side ?? Math.trunc(Math.min(w, h)))
      return r >= 1 ? { width: Math.min(8192, even(side * r)), height: even(side) } : { width: even(side), height: Math.min(8192, even(side / r)) }
    }
    default: { const s = Math.min(1, 480 / Math.max(w, h)); return { width: Math.max(2, even(w * s)), height: Math.max(2, even(h * s)) } }
  }
}

/** Integrated loudness after ITU-R BS.1770, for interleaved stereo at 48 kHz. */
export class Loudness {
  #z = [[0, 0, 0, 0], [0, 0, 0, 0]]; #block = 0; #n = 0; #c = 0; #parts = []; peak = 0
  add(samples) {
    for (let i = 0; i < samples.length; i++) {
      const c = this.#c, w = this.#z[c], x = samples[i]
      this.peak = Math.max(this.peak, Math.abs(x))
      // Shelf, then high pass.
      const a = 1.53512485958697 * x + w[0]
      w[0] = -2.69169618940638 * x + 1.69065929318241 * a + w[1]
      w[1] = 1.19839281085285 * x - 0.73248077421585 * a
      const b = a + w[2]
      w[2] = -2 * a + 1.99004745483398 * b + w[3]
      w[3] = a - 0.99007225036621 * b
      this.#block += b * b
      if (c === 1 && ++this.#n === 4800) { this.#parts.push(this.#block / 4800); this.#block = 0; this.#n = 0 }
      this.#c = 1 - c
    }
  }
  get integrated() {
    const p = this.#parts
    if (p.length < 4) return null
    const lufs = x => -0.691 + 10 * Math.log10(x), mean = l => l.reduce((a, b) => a + b, 0) / l.length, blocks = []
    for (let i = 0; i + 4 <= p.length; i++) blocks.push((p[i] + p[i + 1] + p[i + 2] + p[i + 3]) / 4)
    const loud = blocks.filter(x => x > 0 && lufs(x) > -70)
    if (!loud.length) return null
    const gate = lufs(mean(loud)) - 10, kept = loud.filter(x => lufs(x) > gate)
    return kept.length ? lufs(mean(kept)) : null
  }
}
export const CEILING = 10 ** (-1 / 20)
/** Applies the loudness gain in place and bends peaks so none pass the ceiling. */
export function scale(p, gain, ceiling = CEILING) {
  const knee = ceiling * 0.8
  for (let i = 0; i < p.length; i++) { const v = p[i] * gain, a = Math.abs(v); p[i] = a <= knee ? v : (v < 0 ? -1 : 1) * (knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee))) }
  return p
}

/** The sound in a WAV as stereo numbers: 16, 24 or 32 bit, or floating point; one or two channels at 48 kHz. */
export function readWav(b) {
  b = Buffer.from(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength)
  const bad = () => new EditError('that is not a sound Montart can write')
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw bad()
  let f = null, data = null
  for (let i = 12; i + 8 <= b.length;) {
    const id = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4)
    if (id === 'fmt ' && i + 24 <= b.length) { f = { tag: b.readUInt16LE(i + 8), ch: b.readUInt16LE(i + 10), rate: b.readUInt32LE(i + 12), bits: b.readUInt16LE(i + 22) }; if (f.tag === 0xfffe && n >= 26) f.tag = b.readUInt16LE(i + 32) }
    if (id === 'data') { data = b.subarray(i + 8, Math.min(b.length, i + 8 + n)); break }
    i += 8 + n + (n & 1)
  }
  if (!f || !data || f.rate !== 48000 || f.ch < 1 || f.ch > 2) throw bad()
  const step = f.bits / 8, read = f.tag === 3 && f.bits === 32 ? o => data.readFloatLE(o) : f.tag !== 1 ? null
    : f.bits === 16 ? o => data.readInt16LE(o) / 32768 : f.bits === 24 ? o => data.readIntLE(o, 3) / 8388608 : f.bits === 32 ? o => data.readInt32LE(o) / 2147483648 : null
  if (!read) throw bad()
  const n = Math.floor(data.length / step / f.ch), out = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) { out[i * 2] = read(i * f.ch * step); out[i * 2 + 1] = f.ch === 2 ? read((i * 2 + 1) * step) : out[i * 2] }
  return out
}

function picture(kind, options, { width, height }, fps, clear) {
  const colour = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'], pixels = width * height * fps
  if (clear) return ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16', '-vendor', 'apl0', ...colour]
  const codec = kind === 'custom' ? codecOf(options) : 'h264'
  if (codec === 'prores') return ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', '-vendor', 'apl0', ...colour]
  const rate = Math.trunc(pixels * (codec === 'hevc' ? 0.12 : kind === 'draft' ? 0.08 : 0.2)), b = ['-b:v', String(rate), '-maxrate', String(rate * 2), '-bufsize', String(rate * 4), '-pix_fmt', 'yuv420p', '-g', String(Math.max(1, Math.round(fps * 2)))]
  if (codec === 'hevc') return ['-c:v', 'libx265', '-preset', 'fast', '-tag:v', 'hvc1', '-x265-params', 'log-level=error', ...b, ...colour]
  return ['-c:v', 'libx264', '-profile:v', 'high', '-preset', kind === 'draft' ? 'veryfast' : 'fast', ...b, ...colour]
}

/** One film being written. */
export class Exporter {
  constructor(plan, { temp = os.tmpdir() } = {}) {
    Object.assign(this, plan)
    this.temp = fs.mkdtempSync(path.join(temp, 'montart-export-'))
    this.stop = new AbortController(); this.count = 0; this.heard = 0; this.meter = new Loudness(); this.headroom = 1
    this.film = path.join(this.temp, `film.${this.end}`); this.raw = path.join(this.temp, 'sound.f32')
    // The caller names the file; ProRes needs the QuickTime kind inside, whatever its name.
    this.box = this.end === 'mov' || (this.kind === 'custom' && codecOf(this.options) === 'prores') ? 'mov' : 'mp4'
    if (this.kind === 'sound') return
    const size = `${this.width}x${this.height}`, gif = this.kind === 'gif'
    this.writer = start(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', size, '-framerate', String(this.fps / this.step), '-i', 'pipe:0',
      ...(gif ? ['-vf', 'split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=sierra2_4a', '-loop', '0', '-f', 'gif']
        : ['-vf', `scale=out_color_matrix=bt709:out_range=tv,format=${this.clear ? 'yuva444p10le' : this.kind === 'custom' && codecOf(this.options) === 'prores' ? 'yuv422p10le' : 'yuv420p'}`, ...picture(this.kind, this.options, this, this.fps, this.clear), '-f', this.box, '-video_track_timescale', String(Math.round(this.fps * 1000))]),
      '-y', this.film], { stdin: 'pipe', signal: this.stop.signal })
  }
  /** Writes one picture. Comes back when there is room for the next. */
  async frame(rgba) {
    if (this.stop.signal.aborted) throw new Cancelled()
    if (!this.writer) throw new EditError('this export has no pictures')
    const d = Buffer.from(rgba.buffer ?? rgba, rgba.byteOffset ?? 0, rgba.byteLength)
    if (d.length !== this.width * this.height * 4) throw new EditError('that picture has another size than the film')
    if (this.count >= this.frames) throw new EditError('the film has more pictures than it should')
    this.count++
    if (this.writer.exitCode !== null || this.writer.stdin.destroyed) throw this.#failed()
    if (!this.writer.stdin.write(d)) await Promise.race([once(this.writer.stdin, 'drain').catch(() => {}), this.writer.done.catch(() => {})])
    if (this.stop.signal.aborted) throw new Cancelled()
    if (this.writer.exitCode) throw this.#failed()
    return this.count
  }
  #failed() { const e = new EditError(/No space left/i.test(this.writer.said) ? 'there is not enough room on the disk' : 'writing the film failed'); e.detail = this.writer.said; return e }
  /** Takes the sound whole as a WAV, or part after part as stereo numbers at 48 kHz. */
  audio(wav, headroom) {
    if (this.stop.signal.aborted) throw new Cancelled()
    if (headroom !== undefined && headroom !== null) { if (!(headroom > 0 && headroom <= 1)) throw new EditError('headroom must be from 0 to 1'); this.headroom = headroom }
    const s = wav instanceof Float32Array ? wav : readWav(wav)
    if (s.length % 2) throw new EditError('the sound must have a left and a right')
    this.heard += s.length / 2
    // Bad numbers would spoil the whole measurement.
    let own = s
    if (s.some(x => !Number.isFinite(x))) own = s.map(x => Number.isFinite(x) ? x : 0)
    if (this.headroom !== 1) own = own.map(x => x / this.headroom)
    this.meter.add(own)
    fs.appendFileSync(this.raw, Buffer.from(own.buffer, own.byteOffset, own.byteLength))
  }
  async #loud(warnings) {
    let gain = 1, measured = null
    if (!this.plain) {
      const l = this.meter.integrated
      if (l !== null) { gain = 10 ** ((-14 - l) / 20); measured = -14 } else warnings.push('The sound is too quiet or too short to set its loudness.')
    }
    const out = path.join(this.temp, 'loud.f32'), from = await fs.promises.open(this.raw, 'r'), to = await fs.promises.open(out, 'w')
    try {
      for (;;) {
        const b = Buffer.alloc(1 << 20), { bytesRead: n } = await from.read(b, 0, b.length)
        if (!n) break
        const p = new Float32Array(b.buffer, b.byteOffset, n >> 2)
        if (!this.plain) scale(p, gain)
        await to.write(b, 0, n)
        if (this.stop.signal.aborted) throw new Cancelled()
      }
    } finally { await from.close(); await to.close() }
    return { file: out, measured }
  }
  async finish() {
    const warnings = []; let loudness = null
    try {
      if (this.stop.signal.aborted) throw new Cancelled()
      if (this.writer) {
        this.writer.stdin.end()
        const { code } = await this.writer.done
        if (code !== 0) throw this.#failed()
        if (this.count !== this.frames) throw new EditError(`writing the film stopped after ${this.count} of ${this.frames} pictures`)
      }
      let made = this.film
      if (this.heard > 0 && this.kind !== 'gif') {
        const s = await this.#loud(warnings)
        loudness = s.measured
        const length = String((this.to - this.from) / this.fps), rate = this.plain ? '192k' : this.kind === 'draft' ? '128k' : '320k'
        made = path.join(this.temp, `done.${this.end}`)
        await ffmpeg([...(this.writer ? ['-i', this.film] : []), '-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', s.file, ...(this.writer ? ['-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy'] : ['-map', '0:a:0', '-vn']),
          '-c:a', 'aac', '-b:a', rate, '-t', length, '-movflags', '+faststart', '-f', this.end === 'm4a' ? 'ipod' : this.box, '-y', made], { signal: this.stop.signal, trouble: 'writing the sound failed' })
      } else if (this.kind === 'sound') throw new EditError('this film has no sound')
      else if (this.end !== 'gif') {
        made = path.join(this.temp, `done.${this.end}`)
        await ffmpeg(['-i', this.film, '-c', 'copy', '-movflags', '+faststart', '-f', this.box, '-y', made], { signal: this.stop.signal, trouble: 'writing the file failed' })
      }
      place(made, this.path)
      return { path: this.path, name: path.basename(this.path), loudness, warnings }
    } finally { this.clean() }
  }
  async cancel() { this.stop.abort(); try { await this.writer?.done } catch {} this.clean() }
  clean() { try { fs.rmSync(this.temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {} }
}
/** Puts a finished file in its place in one step, so a failure never leaves half a film there. */
export function place(made, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  try { fs.renameSync(made, to) } catch (error) {
    if (error.code !== 'EXDEV') { if (['EPERM', 'EBUSY', 'EACCES'].includes(error.code) && fs.existsSync(to)) throw new EditError(`${path.basename(to)} is open in another program; close it and try again`); throw new EditError('writing the file failed') }
    // Another drive: copied beside it first.
    const near = path.join(path.dirname(to), `.${crypto.randomUUID()}.part`)
    try { fs.copyFileSync(made, near); fs.renameSync(near, to) } catch (e) { throw new EditError(e.code === 'ENOSPC' ? 'there is not enough room on the disk' : fs.existsSync(to) ? `${path.basename(to)} is open in another program; close it and try again` : 'writing the file failed') } finally { fs.rmSync(near, { force: true }) }
  }
}

/** Everything an export needs to know, checked before a single picture is drawn. `source` is the film's own size. */
export function plan(o, { source = null, fps = null, total = null } = {}) {
  const kind = kindOf(o.kind), options = o.options ?? {}, rate = Number(o.fps ?? fps), plain = o.plain === true, clear = plain && o.clear === true
  if (!(rate >= 1 && rate <= 240)) throw new EditError('there is no film to export')
  const from = o.range?.from ?? 0, to = o.range?.to ?? o.frames ?? total
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from) throw new EditError('that stretch is empty')
  if (kind === 'short' && !plain && (to - from) / rate > 180.05) throw new EditError('a Short can be at most 3 minutes; mark a stretch with I and O first')
  if (kind === 'gif' && (to - from) / rate > 30.05) throw new EditError('a GIF can be at most 30 seconds; mark a stretch with I and O first')
  const size = plain ? { width: Number(o.width), height: Number(o.height) } : renderSize(kind, options, source ?? { width: Number(o.width), height: Number(o.height) })
  if (![size.width, size.height].every(x => Number.isInteger(x) && x >= 2 && x <= 8192 && x % 2 === 0)) throw new EditError('that is not a picture size')
  // Every second, third or fourth frame, near fifteen a second: a GIF counts its times in hundredths.
  const step = kind === 'gif' ? Math.max(1, Math.round(rate / 15)) : 1
  const file = movieAsset(o.path ?? o.to ?? ''), end = clear ? 'mov' : ending(kind, options), given = path.extname(file).slice(1).toLowerCase()
  return { kind, options, fps: rate, from, to, step, ...size, frames: Math.ceil((to - from) / step), path: file, plain, clear, end: ['mp4', 'mov'].includes(given) && ['mp4', 'mov'].includes(end) ? given : end }
}

export function register({ handle, project, dialogs, films }) {
  const jobs = new Map(); let n = 0
  const find = id => { const j = jobs.get(id?.job ?? id); if (!j) throw new EditError('that export has ended'); return j }
  handle('export.start', args => {
    const o = args?.options?.kind ? args.options : args ?? {}
    if (jobs.size >= 3) throw new EditError('another export is running; wait for it')
    const p = plan(o, project.film() ?? {})
    // Only where the person said, or into Montart's own folders.
    if (!dialogs.allowed(p.path) && !films(p.path)) throw new EditError('choose where to save the film first')
    const job = `x${++n}`
    jobs.set(job, new Exporter(p))
    return { job, width: p.width, height: p.height, fps: p.fps, step: p.step, from: p.from, to: p.to, frames: p.frames }
  })
  handle('export.frame', args => { const { job, rgba } = take(args, 'job', 'rgba'); return find(job).frame(rgba) })
  handle('export.audio', args => { const { job, wav, headroom } = take(args, 'job', 'wav', 'headroom'); return find(job).audio(wav, headroom) })
  handle('export.finish', async args => { const id = take(args, 'job').job, j = find(id); try { return await j.finish() } finally { jobs.delete(id?.job ?? id) } })
  handle('export.cancel', async args => { const id = take(args, 'job').job, j = jobs.get(id?.job ?? id); jobs.delete(id?.job ?? id); await j?.cancel() })
  return { cancelAll() { for (const j of jobs.values()) j.cancel(); jobs.clear() } }
}
