// The two programs that read and write films, always started with a list of arguments and never through a shell.
// They are separate programs (see LICENSES.md). A file may not pull in other files or addresses.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { EditError } from '../core/edl.js'

const require = createRequire(import.meta.url)
/** Programs cannot be started from inside app.asar; the builder puts them beside it. */
const outside = p => p.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
export const FFMPEG = outside(require('ffmpeg-static') ?? 'ffmpeg')
export const FFPROBE = outside(require('ffprobe-static').path)

/** What may be opened: plain films, sounds and pictures. Playlists, scripts of files and anything over a network are not in the list. */
export const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,mpegvideo,h264,hevc,m4v,flv,asf,ogg,mxf,dv,gif,apng,mp3,wav,w64,aac,flac,aiff,caf,ac3,' +
  'image2,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe,jpegxl_pipe'
export const SAFE = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', FORMATS]

const children = new Set()
export function killAll() { for (const c of children) { try { c.kill('SIGKILL') } catch {} } }

export class Cancelled extends EditError { constructor() { super('stopped'); this.name = 'AbortError'; this.cancelled = true } }

/** Starts a program and keeps the end of what it complains about. */
export function start(program, args, { signal, stdin = 'ignore', cwd, env } = {}) {
  if (signal?.aborted) throw new Cancelled()
  const child = spawn(program, args, { stdio: [stdin, 'pipe', 'pipe'], windowsHide: true, shell: false, cwd, env: env ? { ...process.env, ...env } : process.env })
  children.add(child)
  child.said = ''
  child.stderr.on('data', d => { child.said = (child.said + d).slice(-8000) })
  child.stdin?.on('error', () => {})   // a program that ends early closes its door; its exit code tells why
  const stop = () => { try { child.kill('SIGKILL') } catch {} }
  signal?.addEventListener('abort', stop, { once: true })
  child.done = new Promise((resolve, reject) => {
    child.on('error', error => { children.delete(child); reject(new EditError(`Montart could not start one of its own parts (${error.code ?? error.message})`)) })
    child.on('close', code => {
      children.delete(child); signal?.removeEventListener('abort', stop)
      if (signal?.aborted) reject(new Cancelled()); else resolve({ code, said: child.said })
    })
  })
  child.done.catch(() => {})
  return child
}

/** Runs to the end. `each` gets the output as it comes, otherwise it is given back whole. */
export async function run(program, args, { each, input, limit = 1 << 28, ...more } = {}) {
  const child = start(program, args, { ...more, stdin: input === undefined ? 'ignore' : 'pipe' })
  const parts = []; let size = 0, wrong = null
  child.stdout.on('data', d => {
    if (wrong) return
    try {
      if (each) return each(d)
      size += d.length
      if (size > limit) throw new EditError('that file gave more than Montart will hold')
      parts.push(d)
    } catch (error) { wrong = error; child.kill('SIGKILL') }
  })
  if (input !== undefined) child.stdin.end(input)
  const { code, said } = await child.done
  if (wrong) throw wrong
  return { code, said, out: Buffer.concat(parts) }
}

const QUIET = ['-hide_banner', '-nostdin', '-loglevel', 'error']
/** ffmpeg, with the way in and out given by the caller. Fails in words when it fails. `length` in seconds makes `progress` possible. */
export async function ffmpeg(args, { progress, length = 0, trouble = 'that file cannot be read', ...more } = {}) {
  const watch = progress && length > 0
  const each = watch ? d => { for (const m of String(d).matchAll(/out_time_(?:us|ms)=(\d+)/g)) progress(Math.min(1, Number(m[1]) / 1e6 / length)) } : more.each
  const r = await run(FFMPEG, [...QUIET, ...(watch ? ['-progress', 'pipe:1', '-nostats'] : []), ...args], { ...more, each })
  if (r.code !== 0) { const e = new EditError(trouble); e.detail = r.said; throw e }
  return r.out
}
export async function ffprobe(path, { signal } = {}) {
  const r = await run(FFPROBE, ['-v', 'error', ...SAFE, '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', path], { signal, limit: 1 << 25 })
  if (r.code !== 0) { const e = new EditError('that file holds no picture Montart can read'); e.detail = r.said; throw e }
  return JSON.parse(r.out.toString('utf8'))
}

/** Lets `most` jobs run at once; the others wait their turn. */
export function lane(most) {
  let going = 0; const waiting = []
  const next = () => { going--; waiting.shift()?.() }
  return async job => {
    if (going >= most) await new Promise(go => waiting.push(go))
    going++
    try { return await job() } finally { next() }
  }
}
