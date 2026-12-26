// Exact frames of a video, one after another, for the export. ffmpeg decodes; the window asks for the next one when it wants it.
import { EditError } from '../core/edl.js'
import { take } from './bridge.js'
import { FFMPEG, SAFE, start } from './ffmpeg.js'
import { calm, movieAsset, reading, sides } from './media.js'

/** Takes what a program writes in pieces of a known size, and holds the program back while nobody asks. */
export class Pull {
  constructor(child, ahead) {
    this.child = child; this.ahead = ahead; this.held = []; this.have = 0; this.waiting = null; this.ended = false; this.wrong = null
    child.stdout.on('data', d => { this.held.push(d); this.have += d.length; if (this.have >= this.ahead) child.stdout.pause(); this.#answer() })
    child.done.then(({ code, said }) => { if (code !== 0 && !this.closed) { this.wrong = new EditError('reading the film failed'); this.wrong.detail = said } }, e => { this.wrong = e }).finally(() => { this.ended = true; this.#answer() })
  }
  #answer() {
    if (!this.waiting) return
    const { n, short, resolve, reject } = this.waiting
    if (this.have >= n) { this.waiting = null; resolve(this.#cut(n)) }
    else if (this.wrong) { this.waiting = null; reject(this.wrong) }
    else if (this.ended) { this.waiting = null; resolve(short ? this.#cut(this.have) : null) }
    else this.child.stdout.resume()
  }
  #cut(n) {
    const out = new Uint8Array(n); let at = 0
    while (at < n) {
      const first = this.held[0], k = Math.min(first.length, n - at)
      out.set(first.subarray(0, k), at); at += k
      if (k === first.length) this.held.shift(); else this.held[0] = first.subarray(k)
    }
    this.have -= n
    if (this.have < this.ahead) this.child.stdout.resume()
    return out
  }
  /** The next `n` bytes, or null when there are not so many any more; with `short`, what is left. One at a time. */
  read(n, short = false) {
    if (this.waiting) return Promise.reject(new EditError('one at a time'))
    return new Promise((resolve, reject) => { this.waiting = { n, short, resolve, reject }; this.#answer() })
  }
  close() { this.closed = true; this.ended = true; this.held = []; this.have = 0; this.child.kill('SIGKILL'); this.#answer() }
}

export class Reader {
  /** Frames from `from` on, counted at `fps`, each `w` by `h` as RGBA, top row first. A frame that stands longer comes more than once. */
  constructor(m, { from = 0, fps = m.fps, w = m.size.width, h = m.size.height } = {}) {
    if (!(fps >= 1 && fps <= 240)) throw new EditError('fps must be from 1 to 240')
    for (const x of [w, h]) if (!Number.isInteger(x) || x < 2 || x > 8192) throw new EditError('that is not a picture size')
    if (!Number.isInteger(from) || from < 0) throw new EditError('from must be a whole frame')
    this.size = w * h * 4
    // Started a little earlier, so that the picture already standing at `from` is known, whatever the file's own rhythm.
    const early = Math.max(0, from - Math.ceil(fps * Math.max(1, 2 / m.fps))), at = early > 0 ? (early - 0.25) / fps : 0
    this.pull = new Pull(start(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...reading(m), ...(at > 0 ? ['-ss', at.toFixed(6)] : []), '-i', movieAsset(m.path), '-map', '0:v:0', '-an', '-sn',
      '-vf', [...calm(m), `fps=${fps}:start_time=0`, `select=gte(n\\,${from - early})`, `scale=${w}:${h}:flags=bicubic:out_range=pc`, 'format=rgba'].join(','), '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']), this.size * 2)
  }
  next() { return this.pull.read(this.size) }
  close() { this.pull.close() }
}

const RATE = 48000
/** Stretches of any sound at 48 kHz, left and right. One asked for right after another goes on where that one stopped, so no join can be heard. */
export class SoundReader {
  constructor() { this.open = new Map() }
  async read(file, from, count) {
    if (!Number.isInteger(from) || from < 0 || !Number.isInteger(count) || count < 0 || count > RATE * 600) throw new EditError('that is not a stretch of sound')
    if (!count) return new Float32Array()
    const key = `${file}@${from}`
    let s = this.open.get(key)
    this.open.delete(key)
    if (!s) {
      // A little before, thrown away: the first moments after a jump are not decoded cleanly.
      const lead = Math.min(from, 9600)
      s = { pull: new Pull(start(FFMPEG, ['-hide_banner', '-nostdin', '-loglevel', 'error', ...SAFE, ...(from > lead ? ['-ss', ((from - lead) / RATE).toFixed(6)] : []), '-i', movieAsset(file), '-map', '0:a:0', '-vn',
        '-af', `${await sides(file)},aresample=${RATE}:async=1:first_pts=0,aformat=sample_fmts=flt,atrim=start_sample=${lead}`, '-f', 'f32le', 'pipe:1']), RATE * 8 * 2) }
    }
    const d = await s.pull.read(count * 8, true)
    if (d && d.length === count * 8) {
      s.used = Date.now()
      const next = `${file}@${from + count}`
      this.open.get(next)?.pull.close()
      this.open.set(next, s)
      while (this.open.size > 24) { const [k, old] = this.open.entries().next().value; old.pull.close(); this.open.delete(k) }
      this.sweep ??= setInterval(() => { for (const [k, x] of this.open) if (Date.now() - x.used > 20_000) { x.pull.close(); this.open.delete(k) } if (!this.open.size) { clearInterval(this.sweep); this.sweep = null } }, 5000).unref()
    } else s.pull.close()
    const n = (d?.length ?? 0) >> 3
    return new Float32Array(d?.buffer ?? new ArrayBuffer(0), 0, n * 2)
  }
  close() { for (const s of this.open.values()) s.pull.close(); this.open.clear(); clearInterval(this.sweep); this.sweep = null }
}

export function register({ handle, project }) {
  const readers = new Map(); let n = 0
  handle('source.open', args => {
    let { id, options, ...rest } = take(args, 'id', 'options')
    const m = project.media()[id]
    if (!m) throw new EditError(`there is no video for ${String(id).slice(0, 40)}`)
    if (readers.size >= 24) throw new EditError('too many films are being read at once')
    const reader = `r${++n}`
    readers.set(reader, new Reader(m, { ...rest, ...options }))
    return { reader }
  })
  // A reader may come back as the word itself or as the object `open` gave.
  const name = args => { const r = take(args, 'reader').reader; return r?.reader ?? r }
  handle('source.next', args => { const r = readers.get(name(args)); if (!r) throw new EditError('that film is no longer being read'); return r.next() })
  handle('source.close', args => { const k = name(args); readers.get(k)?.close(); readers.delete(k) })
  const sounds = new SoundReader()
  handle('media.samples', async args => {
    const a = take(args, 'id', 'layer', 'from', 'count', 'amount'), at = await project.soundFile(a.id, a.layer, a.amount)
    if (!at) throw new EditError('cannot read the sound')
    return sounds.read(at, a.from ?? 0, a.count)
  })
  return { closeAll() { sounds.close(); for (const r of readers.values()) r.close(); readers.clear() } }
}
