// Takes noise off a voice. macOS has a voice isolation of its own; Windows has none a program may use, so this is
// ffmpeg's noise reduction, which listens to the noise and takes it away, and a soft gate for the gaps. It takes off
// hum, hiss and fans; echo and other people's voices it only makes a little lower. The original is never changed.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { SAFE, ffmpeg, ffprobe } from './ffmpeg.js'
import { movieAsset, sides } from './media.js'

export class Cleaner {
  constructor(root) { this.folder = root; this.busy = new Map() }
  /** Named by the video and the strength, so another video or strength is another file. */
  file(source, amount) {
    let a = null; try { a = fs.statSync(source) } catch {}
    const key = `${source}|${a?.size ?? 0}|${(a?.mtimeMs ?? 0) / 1000}|${Math.trunc(amount * 100)}|w1`
    return path.join(this.folder, crypto.createHash('sha256').update(key).digest('hex').slice(0, 24) + '.flac')
  }
  ready(source, amount) { const f = this.file(source, amount); return fs.existsSync(f) ? f : null }
  /** Makes the clean sound, or waits for the one being made. */
  async clean(source, amount) {
    if (!Number.isFinite(amount)) throw new EditError('clean needs a strength from 0 to 1')
    const have = this.ready(source, amount)
    if (have) return have
    const out = this.file(source, amount)
    if (this.busy.has(out)) return this.busy.get(out)
    const work = Cleaner.run(source, amount, out).then(() => out).finally(() => this.busy.delete(out))
    this.busy.set(out, work)
    return work
  }
  static async run(source, amount, out) {
    const j = await ffprobe(movieAsset(source)), a = j.streams?.find(s => s.codec_type === 'audio')
    if (!a) throw new EditError('that video has no sound')
    const total = Math.trunc((Number(j.format?.duration) || Number(a.duration) || 0) * 48000), wet = Math.min(1, Math.max(0, amount))
    if (total < 1) throw new EditError('that video has no sound')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    const temp = path.join(path.dirname(out), `making-${crypto.randomUUID()}.flac`)
    // Each noise reduction answers 1200 samples late at 48 kHz. That is taken off the front again, so lips and voice stay together.
    // A sound that starts late in its video starts just as late here.
    const same = `${await sides(source)},aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp,apad=whole_len=${total},atrim=end_sample=${total}`
    try {
      await ffmpeg([...SAFE, '-i', source, '-filter_complex',
        `[0:a:0]${same},asplit=2[dry][in];[in]apad=pad_len=2400,afftdn=nr=30:nf=-40:tn=1:om=o,afftdn=nr=12:nf=-50:tn=1,atrim=start_sample=2400,asetpts=PTS-STARTPTS,agate=threshold=0.012:ratio=2.5:range=0.12:attack=8:release=220:knee=4[clean];` +
        `[dry]volume=${(1 - wet).toFixed(3)}[d];[clean]volume=${wet.toFixed(3)}[w];[d][w]amix=inputs=2:normalize=0:duration=longest,` +
        `highpass=f=75,equalizer=f=3500:width_type=o:width=1.2:g=1.5,alimiter=limit=0.98:level=0:latency=1,atrim=end_sample=${total}[out]`,
        '-map', '[out]', '-ar', '48000', '-sample_fmt', 's16', '-c:a', 'flac', '-y', temp], { trouble: 'the voice could not be cleaned' })
      if (!fs.existsSync(out)) fs.renameSync(temp, out)
    } finally { fs.rmSync(temp, { force: true }) }
  }
}
