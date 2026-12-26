// Everything read from the video files themselves: facts, frames, waveforms, shot cuts and words.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { mediaFacts } from '../core/media.js'
import { take } from './bridge.js'
import { Cancelled, FFMPEG, SAFE, ffmpeg, ffprobe, lane, run } from './ffmpeg.js'

/** The only way a video is opened. Local files only, and a file may not pull in other files. */
export function movieAsset(file) {
  if (typeof file !== 'string' || file.includes('\0') || /^[a-z][a-z0-9+.-]+:/i.test(file) || !path.isAbsolute(file) || /^[\\/]{2}[?.][\\/]/.test(file)) throw new EditError('Montart only opens videos that are on this PC')
  return file
}
const number = v => { const n = Number(v); return Number.isFinite(n) ? n : null }
const ratio = v => { const [a, b] = String(v ?? '').split(/[/:]/).map(Number); return a > 0 && b > 0 ? a / b : null }
const clock = v => { const m = /^(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(v ?? '')); return m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : null }

/** Its length read to the end, for recordings that do not say it at the front. */
async function measure(file, signal) {
  let last = 0
  await run(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-progress', 'pipe:1', ...SAFE, '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'],
    { signal, each: d => { for (const m of String(d).matchAll(/out_time_(?:us|ms)=(\d+)/g)) last = Math.max(last, Number(m[1]) / 1e6) } })
  return last
}

/** The facts of one video. `url` is where the window reads it, `path` where it lies. */
export class VersionMedia {
  id; label; path; url; fps; frames; size; duration; stems = {}; timeline = null; hasSound = true
  /** Added media only: the picture itself, when this is a still. The video at `path` is then a short film of it. */
  picture = null
  /** Its music was already made lower under the voice. */
  ducked = false
  /** Has see-through parts. */
  alpha = false
  /** The window can play the file itself; otherwise it is given a copy it can. */
  direct = true
  /** For Montart's own use: how the picture is stored. */
  codec = ''; hdr = false; chapters = []

  static async load(id, label, file, { signal } = {}) {
    movieAsset(file)
    let info; try { info = fs.statSync(file) } catch { throw new EditError(`${path.basename(file)} cannot be opened`) }
    if (!info.isFile()) throw new EditError('that is not a video file')
    const j = await ffprobe(file, { signal })
    const streams = j.streams ?? [], v = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
    if (!v) throw new EditError('that file holds no picture Montart can read')
    const turned = number((v.side_data_list ?? []).find(d => d.rotation !== undefined)?.rotation ?? v.tags?.rotate) ?? 0
    const sar = ratio(v.sample_aspect_ratio) ?? 1
    let width = Math.round(v.width * sar), height = v.height
    if (Math.abs(Math.round(turned / 90)) % 2 === 1) [width, height] = [height, width]
    const rate = ratio(v.avg_frame_rate) ?? ratio(v.r_frame_rate) ?? 0
    const duration = number(v.duration) ?? clock(v.tags?.DURATION ?? v.tags?.['DURATION-eng']) ?? number(j.format?.duration) ?? await measure(file, signal)
    const { fps, frames } = mediaFacts(rate, duration, width, height)
    const m = new VersionMedia(), sound = streams.filter(s => s.codec_type === 'audio')
    const pixels = String(v.pix_fmt ?? '')
    Object.assign(m, {
      id, label, path: file, url: `montart://media/${id}`, fps, frames, size: { width, height }, duration, hasSound: sound.length > 0,
      codec: v.codec_name, alpha: /^(yuva|rgba|argb|abgr|bgra|gbrap|ya)/.test(pixels) || Object.entries(v.tags ?? {}).some(([k, x]) => k.toLowerCase() === 'alpha_mode' && x === '1'),
      hdr: ['smpte2084', 'arib-std-b67'].includes(v.color_transfer),
      chapters: (j.chapters ?? []).slice(0, 2000).map(c => ({ at: number(c.start_time) ?? -1, label: Array.from(String(c.tags?.title ?? '')).slice(0, 80).join('') })).filter(c => c.at >= 0 && c.at <= 1e7),
    })
    m.direct = playable(String(j.format?.format_name ?? ''), v, sound[0], m)
    return m
  }
  /** Its length counted at the film's frame rate. */
  framesAt(rate) { return Math.abs(rate - this.fps) < 0.01 ? this.frames : Math.max(1, Math.round(this.frames / this.fps * rate)) }
  get info() { return { fps: this.fps, frames: this.frames } }
  /** What the window is told. */
  get json() {
    return { id: this.id, label: this.label, url: this.url, path: this.path, fps: this.fps, frames: this.frames, size: this.size, duration: this.duration, hasSound: this.hasSound,
      stems: Object.fromEntries(Object.keys(this.stems).map(l => [l, `montart://media/${this.id}/${l}`])), picture: this.picture ? `montart://media/${this.id}/picture` : null,
      ducked: this.ducked, alpha: this.alpha, direct: this.direct }
  }
}

/** What Chromium itself plays, picture and sound. Everything else gets a copy it can play. */
export function playable(container, v, a, { alpha = false, hdr = false } = {}) {
  const c = container.split(','), mp4 = c.includes('mp4'), web = c.includes('webm')
  if (hdr || (!mp4 && !web)) return false
  const eight = ['yuv420p', 'yuvj420p', 'yuva420p'].includes(v.pix_fmt)
  const picture = v.codec_name === 'h264' ? mp4 && eight && !alpha : ['vp8', 'vp9', 'av1'].includes(v.codec_name) && eight
  const sound = !a || (mp4 ? ['aac', 'mp3', 'opus', 'flac'] : ['opus', 'vorbis']).includes(a.codec_name)
  return picture && sound
}

/** Decoding with everything the copy, the export and the small frames have in common. */
export const reading = m => [...SAFE, ...(m.alpha && ['vp8', 'vp9'].includes(m.codec) ? ['-c:v', m.codec === 'vp9' ? 'libvpx-vp9' : 'libvpx'] : [])]
/** Very bright film is brought to the look of an ordinary screen, everywhere the same way. */
export const calm = m => m.hdr ? ['zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p'] : []

export class Cache {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }) }
  file(source, kind) {
    let a = null; try { a = fs.statSync(source) } catch {}
    const key = `${source}|${a?.size ?? 0}|${(a?.mtimeMs ?? 0) / 1000}`
    return path.join(this.dir, `${crypto.createHash('sha256').update(key).digest('hex').slice(0, 24)}.${kind}`)
  }
  /** The bytes kept before, or null. Marks them as used. */
  read(file) { try { const d = fs.readFileSync(file); this.touch(file); return d } catch { return null } }
  touch(file) { try { const now = new Date(); fs.utimesSync(file, now, now) } catch {} }
  write(file, data) { const t = `${file}.${crypto.randomUUID()}`; try { fs.writeFileSync(t, data); fs.renameSync(t, file) } catch { fs.rmSync(t, { force: true }) } }
  /** What nobody looked at for a month can be made again. */
  tidy(days = 30) {
    for (const n of fs.readdirSync(this.dir)) {
      const f = path.join(this.dir, n)
      try { if (Date.now() - fs.statSync(f).mtimeMs > (n.startsWith('making-') ? 1 : days) * 864e5) fs.rmSync(f, { force: true }) } catch {}
    }
  }
}

/** Collects bytes into whole pieces of `size`. */
export function pieces(size, each) {
  let held = Buffer.alloc(0)
  return d => {
    held = held.length ? Buffer.concat([held, d]) : d
    let at = 0
    while (held.length - at >= size) { each(held.subarray(at, at + size)); at += size }
    held = held.subarray(at)
  }
}
export const aligned = b => b.byteOffset % 4 === 0 ? new Float32Array(b.buffer, b.byteOffset, b.length >> 2) : new Float32Array(new Uint8Array(b).buffer, 0, b.length >> 2)

export class Analysis {
  constructor(cache) { this.cache = cache; this.busy = new Map(); this.heavy = lane(2) }
  #once(key, make) {
    if (this.busy.has(key)) return this.busy.get(key)
    const p = make().finally(() => this.busy.delete(key))
    this.busy.set(key, p)
    return p
  }
  /** Loudest sample of each hundredth of a second, 0 to 1. */
  peaks(file) {
    const kept = this.cache.file(file, 'peaks')
    return this.#once(kept, async () => {
      const d = this.cache.read(kept)
      if (d?.length) return new Float32Array(aligned(d))
      const out = []; let top = 0, n = 0
      const add = pieces(320, b => { for (const s of aligned(b)) { top = Math.max(top, Math.abs(s)); if (++n === 80) { out.push(Math.min(1, top)); top = 0; n = 0 } } })
      try {
        await this.heavy(async () => ffmpeg([...SAFE, '-i', movieAsset(file), '-map', '0:a:0', '-vn', '-af', `${await sides(file)},${MIDDLE},aresample=8000:async=1:first_pts=0`, '-ar', '8000', '-f', 'f32le', 'pipe:1'], { each: add }))
      } catch { return new Float32Array() }
      const all = Float32Array.from(out)
      this.cache.write(kept, Buffer.from(all.buffer))
      return all
    })
  }
  /** Times in seconds where the picture changes all at once. */
  cuts(m) {
    const kept = this.cache.file(m.path, 'cuts')
    return this.#once(kept, async () => {
      try { const j = JSON.parse(this.cache.read(kept)); if (Array.isArray(j)) return j.filter(Number.isFinite) } catch {}
      const find = shotFinder(m.fps)
      try {
        await this.heavy(() => ffmpeg([...reading(m), '-i', movieAsset(m.path), '-map', '0:v:0', '-an', '-vf', [`fps=${m.fps}:start_time=0`, 'scale=48:27:flags=area', 'format=bgra'].join(','), '-f', 'rawvideo', 'pipe:1'], { each: pieces(48 * 27 * 4, find.add) }))
      } catch { return [] }
      this.cache.write(kept, JSON.stringify(find.cuts))
      return find.cuts
    })
  }
}
/** Looks at small pictures one after another; `cuts` holds the seconds where a new shot begins. */
export function shotFinder(fps) {
  const cuts = []; let last = null, usual = 4, n = -1
  return { cuts, add(px) {
    n++
    const now = new Uint8Array(px.length / 4)
    for (let i = 0, p = 0; i < now.length; i++, p += 4) now[i] = Math.trunc((px[p] + 5 * px[p + 1] + 2 * px[p + 2]) / 8)
    if (last) {
      let sum = 0
      for (let i = 0; i < now.length; i++) sum += Math.abs(now[i] - last[i])
      const diff = sum / now.length, t = n / fps
      if (diff > 22 && diff > usual * 3 && t - (cuts.at(-1) ?? -1) > 0.5) cuts.push(t)
      usual = usual * 0.9 + Math.min(diff, 40) * 0.1
    }
    last = now
  } }
}

/** Small frames for the timeline, the note list and the project list. */
export class Thumbs {
  constructor() { this.kept = new Map(); this.waiting = new Map(); this.lane = lane(3) }
  /** One frame as a JPEG, no wider or taller than `width`; null when there is none. */
  async image(m, t, width = 320) {
    width = Math.round(Math.min(3840, Math.max(16, Number(width) || 320)))
    const at = Math.max(0, Math.min(Math.round((Number(t) || 0) * 10) / 10, Math.max(0, m.duration - 0.5 / m.fps))), key = `${m.path}@${at}@${width}`
    const kept = this.kept.get(key)
    if (kept) { this.kept.delete(key); this.kept.set(key, kept); return kept }
    if (this.waiting.has(key)) return this.waiting.get(key)
    const p = this.lane(() => this.exact(m, at, width)).then(d => {
      if (d) { this.kept.set(key, d); while (this.kept.size > 600) this.kept.delete(this.kept.keys().next().value) }
      return d
    }, () => null).finally(() => this.waiting.delete(key))
    this.waiting.set(key, p)
    return p
  }
  async exact(m, t, width, quality = 4) {
    const k = Math.min(1, width / Math.max(m.size.width, m.size.height)), even = x => Math.max(2, Math.round(x * k / 2) * 2)
    const one = async at => ffmpeg([...reading(m), ...(at > 0 ? ['-ss', at.toFixed(4)] : []), '-i', movieAsset(m.path), '-map', '0:v:0', '-an', '-frames:v', '1',
      '-vf', [...calm(m), `scale=${even(m.size.width)}:${even(m.size.height)}`].join(','), '-q:v', String(quality), '-pix_fmt', 'yuvj420p', '-f', 'mjpeg', 'pipe:1'])
    let d = await one(t)
    // The last picture may stand longer than one frame: then there is nothing to find right at the end.
    if (!d.length && t > 0) d = await one(Math.max(0, t - Math.max(0.5, 2 / m.fps)))
    return d.length ? d : null
  }
}

/** Makes the copy the window can play, when it cannot play the file itself. */
export class Proxies {
  constructor(cache) { this.cache = cache; this.busy = new Map(); this.lane = lane(1) }
  file(m) { return this.cache.file(m.path, m.alpha ? 'proxy.webm' : 'proxy.mp4') }
  ready(m) { if (m.direct) return m.path; const f = this.file(m); if (!fs.existsSync(f)) return null; this.cache.touch(f); return f }
  async get(m, progress = () => {}) {
    const have = this.ready(m)
    if (have) return have
    const out = this.file(m)
    const now = this.busy.get(out)
    if (now) { now.listeners.push(progress); return now.work }
    const job = { listeners: [progress] }
    job.work = this.lane(async () => {
      const temp = path.join(this.cache.dir, `making-${crypto.randomUUID()}${m.alpha ? '.webm' : '.mp4'}`)
      const k = Math.min(1, 1920 / Math.max(m.size.width, m.size.height)), even = x => Math.max(2, Math.round(x * k / 2) * 2)
      const picture = m.alpha ? ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '26', '-deadline', 'realtime', '-cpu-used', '6', '-row-mt', '1', '-auto-alt-ref', '0', '-g', '15', '-c:a', 'libopus', '-b:a', '192k']
        : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', String(Math.max(1, Math.round(m.fps / 2))), '-bf', '0', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']
      try {
        await ffmpeg([...reading(m), '-i', movieAsset(m.path), '-map', '0:v:0', '-map', '0:a:0?', '-vf', [...calm(m), `fps=${m.fps}:start_time=0`, `scale=${even(m.size.width)}:${even(m.size.height)}${m.alpha ? '' : ':out_color_matrix=bt709:out_range=tv'}`].join(','),
          ...picture, ...(m.alpha ? [] : ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']), '-ar', '48000', ...(m.hasSound ? ['-af', `${await sides(m.path)},aresample=async=1:first_pts=0`] : []), '-y', temp],
        { length: m.duration, progress: x => { for (const f of job.listeners) f(x) }, trouble: 'Montart could not make a copy of that video it can play' })
        fs.renameSync(temp, out)
      } finally { fs.rmSync(temp, { force: true }) }
      return out
    }).finally(() => this.busy.delete(out))
    this.busy.set(out, job)
    return job.work
  }
}

// Which way up a photo was taken, from its own notes: 1 to 8, as EXIF counts it.
export function orientation(d) {
  if (d[0] !== 0xff || d[1] !== 0xd8) return 1
  for (let i = 2; i + 4 < d.length && d[i] === 0xff;) {
    const size = d.readUInt16BE(i + 2)
    if (d[i + 1] === 0xe1 && d.toString('latin1', i + 4, i + 8) === 'Exif') {
      const t = i + 10, little = d.toString('latin1', t, t + 2) === 'II', u16 = o => o + 2 <= d.length ? (little ? d.readUInt16LE(o) : d.readUInt16BE(o)) : 0, u32 = o => o + 4 <= d.length ? (little ? d.readUInt32LE(o) : d.readUInt32BE(o)) : 0
      const list = t + u32(t + 4), n = Math.min(200, u16(list))
      for (let k = 0; k < n; k++) if (u16(list + 2 + k * 12) === 0x0112) { const v = u16(list + 2 + k * 12 + 8); return v >= 1 && v <= 8 ? v : 1 }
      return 1
    }
    if (d[i + 1] === 0xda) return 1
    i += 2 + size
  }
  return 1
}
const TURN = { 2: 'hflip', 3: 'hflip,vflip', 4: 'vflip', 5: 'transpose=0', 6: 'transpose=1', 7: 'transpose=3', 8: 'transpose=2' }

/** A still picture as a short film, so that it can stand in the timeline like any other clip. */
export const StillFilm = {
  seconds: 60,
  async make(picture, out) {
    const wrong = new EditError('Montart cannot read that picture')
    const way = orientation(fs.readFileSync(movieAsset(picture)))
    let v; try { v = (await ffprobe(picture)).streams?.find(s => s.codec_type === 'video') } catch { throw wrong }
    if (!v || !(v.width >= 2) || !(v.height >= 2)) throw wrong
    const [w0, h0] = way >= 5 ? [v.height, v.width] : [v.width, v.height], k = Math.min(1, 3840 / Math.max(w0, h0)), even = x => Math.max(2, Math.round(x * k / 2) * 2), w = even(w0), h = even(h0)
    fs.mkdirSync(path.dirname(out), { recursive: true })
    const temp = path.join(path.dirname(out), `making-${crypto.randomUUID()}.mp4`)
    try {
      await ffmpeg([...SAFE, '-noautorotate', '-i', picture, '-filter_complex',
        `color=c=black:s=${w}x${h}:r=1:d=${this.seconds},format=gbrp[bg];[0:v:0]trim=end_frame=1,${TURN[way] ? TURN[way] + ',' : ''}scale=${w}:${h}:flags=lanczos,setsar=1,format=gbrap[p];[bg][p]overlay=format=gbrp:eof_action=repeat,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`,
        '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '16', '-g', '10', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-y', temp], { trouble: wrong.message })
      fs.rmSync(out, { force: true })
      fs.renameSync(temp, out)
    } finally { fs.rmSync(temp, { force: true }) }
  },
}

const known = new Map()
/** The filter that makes a sound left and right. One channel goes to both sides as loud as it is, as on the Mac; ffmpeg alone would make it quieter. */
export async function sides(file) {
  let key = file; try { const s = fs.statSync(file); key = `${file}|${s.size}|${s.mtimeMs}` } catch {}
  if (!known.has(key)) {
    let n = 2; try { n = (await ffprobe(movieAsset(file))).streams?.find(s => s.codec_type === 'audio')?.channels ?? 2 } catch {}
    if (known.size > 500) known.clear()
    known.set(key, n === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=channel_layouts=stereo')
  }
  return known.get(key)
}
const MIDDLE = 'pan=mono|c0=0.5*c0+0.5*c1'

/** Any sound as 48 kHz stereo numbers, one after the other: left, right. */
export async function samples(file, { rate = 48000, channels = 2, signal } = {}) {
  const d = await ffmpeg([...SAFE, '-i', movieAsset(file), '-map', '0:a:0', '-vn', '-af', `${await sides(file)}${channels === 1 ? `,${MIDDLE}` : ''}`, '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { signal, limit: 2 ** 31, trouble: 'that sound cannot be read' })
  return new Float32Array(aligned(d))
}
/** Seconds of sound in a file, 0 when it cannot be read. */
export async function seconds(file) {
  try { const j = await ffprobe(movieAsset(file)), a = j.streams?.find(s => s.codec_type === 'audio'); return a ? number(a.duration) ?? number(j.format?.duration) ?? 0 : 0 } catch { return 0 }
}

/** What the window may ask about media. `project` gives the media that is open. */
export function register({ handle, send, project, words, voice, cleaner, analysis, thumbs, proxies }) {
  const find = id => { const m = project.media()[id]; if (!m) throw new EditError(`there is no video for ${String(id).slice(0, 40)}`); return m }
  const told = new Map()
  const progress = (id, kind) => value => { const k = `${id}/${kind}`, now = Date.now(); if (value < 1 && now - (told.get(k) ?? 0) < 150) return; told.set(k, now); send('media.progress', { id, kind, value }) }
  handle('media.facts', args => { const m = find(take(args, 'id').id); return { ...m.json, chapters: project.chapters(m) } })
  handle('media.waveform', args => { const { id, layer } = take(args, 'id', 'layer'), m = find(id); return analysis.peaks(m.stems[layer] ?? m.path) })
  handle('media.frames', args => {
    const { id, times, width } = take(args, 'id', 'times', 'width'), m = find(id)
    if (!Array.isArray(times) || times.length > 200) throw new EditError('ask for at most 200 frames')
    return Promise.all(times.map(t => thumbs.image(m, t, width)))
  })
  handle('media.shots', args => analysis.cuts(find(take(args, 'id').id)))
  handle('media.words', async args => {
    const { id, language } = take(args, 'id', 'language'), m = find(id), home = project.now, told = progress(id, 'words')
    const found = await words.find(m.stems.voice ?? m.path, m.duration, { language, progress: p => { told(p); send('media.wordsProgress', { id, progress: p }) }, fetching: progress(id, 'fetch') })
    // Kept with the project they were asked for, even if another is on screen by now.
    if (home) project.keepWords(home, id, found)
    return found
  })
  handle('media.cancelWords', () => { words.cancel() })
  handle('media.proxy', async args => { const m = find(take(args, 'id').id); await proxies.get(m, progress(m.id, 'proxy')); return { url: m.url } })
  handle('media.clean', async args => { const { id, amount } = take(args, 'id', 'amount'), m = find(id); await cleaner.clean(m.stems.voice ?? m.path, Number(amount)); return { url: `montart://media/${id}/clean?amount=${Number(amount)}` } })
  handle('media.cleaned', args => {
    const { ids, amount } = take(args, 'ids', 'amount'), out = {}
    for (const id of ids ?? []) { const m = find(id); if (cleaner.ready(m.stems.voice ?? m.path, Number(amount))) out[id] = `montart://media/${id}/clean?amount=${Number(amount)}` }
    return out
  })
  handle('media.speak', args => voice.speak(String(take(args, 'text').text ?? '')))
  handle('media.sound', async args => { const { file } = take(args, 'file'), at = project.sound(file); return { url: `montart://media/${file}`, seconds: await seconds(at) } })
}
export { Cancelled }
