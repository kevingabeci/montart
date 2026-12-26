// The private montart:// scheme. The page and every film, sound and picture in it come through here and from nowhere
// else, by name, never by path. Page and films share one address, so a film may be drawn on a canvas.
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'

export const PAGE = 'montart://media/~app/src/ui/index.html'
export const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self' blob: data:; worker-src 'self' blob:; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'"
export const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json', wasm: 'application/wasm', riv: 'application/octet-stream', tflite: 'application/octet-stream', task: 'application/octet-stream', binarypb: 'application/octet-stream', data: 'application/octet-stream',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', aif: 'audio/aiff', aiff: 'audio/aiff',
}
const typeOf = p => TYPES[path.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream'
/** The parts of the app the page may load. Main's own code and everything else in the package stay out of reach. */
const OPEN = [/^src\/(ui|core|scene)\//, /^assets\//, /^node_modules\/(@rive-app\/canvas|@mediapipe\/tasks-vision)\//]

/** Which bytes a Range header asks for: null for all of them, false when there are none such. */
export function rangeOf(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '')
  if (!m || (!m[1] && !m[2])) return null
  let from, to
  if (!m[1]) { const n = Number(m[2]); if (!n) return false; from = Math.max(0, size - n); to = size - 1 } else { from = Number(m[1]); to = m[2] ? Math.min(size - 1, Number(m[2])) : size - 1 }
  return from >= size || to < from ? false : { from, to }
}
const no = (status, text) => new Response(text, { status, headers: { 'content-type': 'text/plain' } })

export function serveFile(file, request) {
  let size
  try { const s = fs.statSync(file); if (!s.isFile()) return no(404, 'not found'); size = s.size } catch { return no(404, 'not found') }
  const headers = { 'content-type': typeOf(file), 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  const r = rangeOf(request.headers.get('range'), size)
  if (r === false) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } })
  const { from, to } = r ?? { from: 0, to: size - 1 }
  headers['content-length'] = String(Math.max(0, to - from + 1))
  if (r) headers['content-range'] = `bytes ${from}-${to}/${size}`
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status: r ? 206 : 200, headers })
  const stream = fs.createReadStream(file, { start: from, end: to, highWaterMark: 1 << 18 })
  // A film left halfway lets go of its file at once, or Windows would not let it be replaced.
  request.signal?.addEventListener('abort', () => stream.destroy(), { once: true })
  return new Response(Readable.toWeb(stream), { status: r ? 206 : 200, headers })
}
/** A piece of the app itself, or null when the page has no business with it. */
export function appFile(rel, root) {
  if (rel.includes('\\') || rel.includes('\0') || rel.split('/').some(p => p === '..' || p === '.' || p === '') || !OPEN.some(o => o.test(rel))) return null
  return path.join(root, ...rel.split('/'))
}

/** `resolve(parts, query)` gives { file } or { data, type } for the name of a film. */
export function answerWith({ root, resolve }) {
  return async request => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'media' || !['GET', 'HEAD'].includes(request.method)) return no(404, 'not found')
      const parts = url.pathname.slice(1).split('/').map(decodeURIComponent)
      if (parts[0] === '~app') {
        const file = appFile(parts.slice(1).join('/'), root)
        if (!file) return no(404, 'not found')
        let d; try { d = await fs.promises.readFile(file) } catch { return no(404, 'not found') }
        const type = typeOf(file)
        return new Response(d, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...(type.startsWith('text/html') ? { 'content-security-policy': CSP } : {}) } })
      }
      const found = await resolve(parts, url.searchParams)
      if (!found) return no(404, 'not found')
      if (found.data) return new Response(found.data, { headers: { 'content-type': found.type, 'cache-control': 'no-store' } })
      return serveFile(found.file, request)
    } catch (error) { return no(500, String(error?.message ?? error).slice(0, 200)) }
  }
}
/** Before the app is ready. */
export function announce(protocol) {
  protocol.registerSchemesAsPrivileged([{ scheme: 'montart', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])
}
