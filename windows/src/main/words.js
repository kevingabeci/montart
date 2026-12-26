// Words with times, recognised on this PC only. The Mac has speech recognition of its own; here whisper.cpp does it.
// Its program and one model are fetched once, after the person says yes, and checked before use. No sound is ever sent anywhere.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'
import { inflateRawSync } from 'node:zlib'
import { EditError } from '../core/edl.js'
import { Cancelled, SAFE, ffmpeg, start } from './ffmpeg.js'
import { movieAsset } from './media.js'

export const PROGRAM = { name: 'whisper-bin-x64.zip', size: 8194445, sha256: '49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a',
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip' }
export const MODEL = { name: 'ggml-small-q5_1.bin', size: 190085487, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small-q5_1.bin' }

/** The files of a zip whose names `wanted` lets in, by their last name only, so that none can land anywhere else. */
export function unzip(b, wanted) {
  const bad = () => new EditError('the speech files came damaged; try again')
  let end = b.length - 22
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw bad()
  const out = []; let at = b.readUInt32LE(end + 16)
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) throw bad()
    const how = b.readUInt16LE(at + 10), packed = b.readUInt32LE(at + 20), size = b.readUInt32LE(at + 24), nameSize = b.readUInt16LE(at + 28), local = b.readUInt32LE(at + 42)
    const name = path.posix.basename(b.toString('utf8', at + 46, at + 46 + nameSize).replaceAll('\\', '/'))
    at += 46 + nameSize + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32)
    if (!name || !wanted(name)) continue
    if (size > 1 << 28 || local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) throw bad()
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(from, from + packed)
    const data = how === 0 ? raw : how === 8 ? inflateRawSync(raw, { maxOutputLength: Math.max(1, size) }) : null
    if (!data || data.length !== size) throw bad()
    out.push({ name, data })
  }
  return out
}

/** What whisper wrote, as whole words. A piece without a space before it belongs to the word before; notes like [Music] are not speech. */
export function wordsOfWhisper(j) {
  const out = []; let aside = null
  for (const s of Array.isArray(j?.transcription) ? j.transcription : []) {
    const text = typeof s?.text === 'string' ? s.text : '', t = text.trim(), a = s?.offsets?.from / 1000, b = s?.offsets?.to / 1000
    if (!t || !(a >= 0) || !(b >= a)) continue
    if (!aside && /^[[(*♪]/.test(t)) aside = { '[': ']', '(': ')', '*': '*', '♪': '♪' }[t[0]]
    if (aside) { if (t.length > 1 && t.replace(/[.,!?]+$/, '').endsWith(aside) || (t === aside && t !== '[' && t !== '(')) aside = null; continue }
    const last = out.at(-1)
    if (last && !/^\s/.test(text)) { last.t += t; last.e = Math.max(last.e, b) } else out.push({ s: a, e: b, t })
  }
  // A word lasts at least a moment, and never runs into the next.
  return out.map((w, i) => ({ ...w, e: Math.max(w.s + 0.03, Math.min(w.e, out[i + 1]?.s ?? Infinity)) })).filter(w => /[\p{L}\p{N}]/u.test(w.t))
}

export class Words {
  /** `ask()` puts the question about fetching to the person. */
  constructor(root, { ask = async () => false, get = globalThis.fetch, program = PROGRAM, model = MODEL, platform = process.platform, cli = null } = {}) {
    Object.assign(this, { folder: path.join(root, 'Speech'), ask, get, program, model, platform, cli })
    this.job = null
  }
  get exe() { return this.cli ?? path.join(this.folder, 'whisper-cli.exe') }
  get ready() { return fs.existsSync(this.exe) && fs.existsSync(path.join(this.folder, this.model.name)) }
  get missing() { return (fs.existsSync(this.exe) ? 0 : this.program.size) + (fs.existsSync(path.join(this.folder, this.model.name)) ? 0 : this.model.size) }
  cancel() { this.job?.abort() }

  async fetch(progress, signal) {
    fs.mkdirSync(this.folder, { recursive: true })
    const all = this.missing; let had = 0
    const one = async (what, then) => {
      const temp = path.join(this.folder, `${crypto.randomUUID()}.part`), hash = crypto.createHash('sha256'); let n = 0
      try {
        let r
        try { r = await this.get(what.url, { redirect: 'follow', signal }) } catch (e) { if (signal?.aborted) throw new Cancelled(); throw new EditError('the speech files could not be fetched; check that this PC is online') }
        if (!r.ok || !r.body) throw new EditError(`the speech files could not be fetched (${r.status})`)
        try {
          await pipeline(Readable.fromWeb(r.body), new Transform({ transform(d, _, done) { n += d.length; if (n > what.size) return done(new EditError('the speech files are not the ones Montart knows')); hash.update(d); progress((had + n) / all); done(null, d) } }), fs.createWriteStream(temp), { signal })
        } catch (e) { if (signal?.aborted) throw new Cancelled(); if (e instanceof EditError) throw e; throw new EditError(e.code === 'ENOSPC' ? 'there is not enough room on the disk' : 'the speech files stopped coming; try again') }
        if (n !== what.size || hash.digest('hex') !== what.sha256) throw new EditError('the speech files are not the ones Montart knows')
        then(temp)
        had += n
      } finally { fs.rmSync(temp, { force: true }) }
    }
    if (!fs.existsSync(this.exe)) await one(this.program, temp => {
      const files = unzip(fs.readFileSync(temp), n => n === 'whisper-cli.exe' || n === 'whisper.dll' || /^ggml[a-z0-9-]*\.dll$/.test(n))
      // The program itself goes last: its being there means all of it is.
      for (const f of files.sort((a, b) => (a.name === 'whisper-cli.exe') - (b.name === 'whisper-cli.exe'))) fs.writeFileSync(path.join(this.folder, f.name), f.data)
      if (!fs.existsSync(this.exe)) throw new EditError('the speech files came damaged; try again')
    })
    if (!fs.existsSync(path.join(this.folder, this.model.name))) await one(this.model, temp => fs.renameSync(temp, path.join(this.folder, this.model.name)))
  }

  /** `language` is two letters such as "en"; left out, whisper listens for it itself. */
  async find(file, duration, { language, progress = () => {}, fetching = progress } = {}) {
    movieAsset(file)
    if (language !== undefined && language !== null && !/^[a-z]{2,3}$/.test(language)) throw new EditError('a language is two letters, such as en')
    if (this.job) throw new EditError('the words of another video are being found; wait for it')
    const job = this.job = new AbortController(), { signal } = job, name = crypto.randomUUID(), at = x => path.join(this.folder, `${name}${x}`)
    try {
      if (!this.ready) {
        if (this.platform !== 'win32' && !this.cli) throw new EditError('finding words works on Windows only')
        if (!await this.ask(this.missing)) throw new Cancelled()
        signal.throwIfAborted()
        await this.fetch(fetching, signal)
      }
      progress(0.01)
      await ffmpeg([...SAFE, '-i', file, '-map', '0:a:0', '-vn', '-af', 'aresample=16000:async=1:first_pts=0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-y', at('.wav')], { signal, trouble: 'that file has no sound to read' })
      // Everything is named from inside its own folder: a name with other letters in the way there would not be understood.
      const child = start(this.exe, ['-m', this.model.name, '-f', `${name}.wav`, '-of', name, '-oj', '-ml', '1', '-sow', '-l', language ?? 'auto', '-pp', '-t', String(Math.max(1, Math.min(8, os.availableParallelism() - 1)))], { signal, cwd: this.folder })
      child.stdout.resume()
      child.stderr.on('data', d => { for (const m of String(d).matchAll(/progress\s*=\s*(\d+)%/g)) progress(Math.max(0.01, Math.min(1, Number(m[1]) / 100))) })
      const { code, said } = await child.done
      if (code !== 0) {
        const e = new EditError(code === 0xC0000135 || code === -1073741515 ? 'finding words needs the Microsoft Visual C++ Redistributable (x64). Install it from Microsoft and try again' : 'the words could not be found')
        e.detail = said; throw e
      }
      const found = wordsOfWhisper(JSON.parse(fs.readFileSync(at('.json'), 'utf8').replace(/\uFFFD/g, ''))).filter(w => w.s < duration)
      progress(1)
      return found
    } catch (e) { if (signal.aborted) throw new Cancelled(); throw e } finally {
      this.job = null
      for (const x of ['.wav', '.json']) fs.rmSync(at(x), { force: true })
    }
  }
}
