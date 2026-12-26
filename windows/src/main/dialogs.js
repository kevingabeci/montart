// The windows of Windows itself for choosing and saving files. What is written goes only where the person said.
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { readSmall, writeAtomic } from '../core/files.js'
import { take } from './bridge.js'

const clean = list => { const l = (Array.isArray(list) ? list : []).map(e => String(e).replace(/^\./, '').toLowerCase()).filter(e => /^[a-z0-9]{1,12}$/.test(e)); return l }
const filters = o => Array.isArray(o.filters) && o.filters.length ? o.filters.map(f => ({ name: String(f.name ?? 'Files').slice(0, 60), extensions: clean(f.extensions) })).filter(f => f.extensions.length)
  : clean(o.extensions).length ? [{ name: String(o.name && !/\./.test(o.name) ? o.name : 'Files').slice(0, 60), extensions: clean(o.extensions) }] : []
/** A name Windows lets a file have. */
export function fileName(s) {
  const t = Array.from(String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ')).slice(0, 180).join('').replace(/[. ]+$/, '').trim()
  return !t ? 'Film' : /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(t) ? `_${t}` : t
}

export class Dialogs {
  constructor({ dialog, window, app }) { this.dialog = dialog; this.window = window; this.app = app; this.chosen = new Set() }
  key(p) { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }
  /** Only a file the person pointed at in this run may be written. */
  allowed(p) { return this.chosen.has(this.key(p)) }
  allow(p) { this.chosen.add(this.key(p)); return p }
  #ask(kind, options) { const w = this.window(); return w ? this.dialog[kind](w, options) : this.dialog[kind](options) }
  async open(o = {}) {
    const properties = [o.folders ? 'openDirectory' : 'openFile', ...(o.multiple ? ['multiSelections'] : [])]
    const r = await this.#ask('showOpenDialog', { title: o.title ? String(o.title).slice(0, 200) : undefined, properties, filters: o.folders ? [] : filters(o) })
    return r.canceled ? [] : r.filePaths
  }
  async save(o = {}) {
    const list = filters(o), end = list[0]?.extensions[0]
    const r = await this.#ask('showSaveDialog', { title: o.title ? String(o.title).slice(0, 200) : undefined, defaultPath: path.join(this.app.getPath('videos'), fileName(o.name)), filters: list, properties: ['showOverwriteConfirmation', 'createDirectory'] })
    if (r.canceled || !r.filePath) return null
    const file = this.allow(end && !path.extname(r.filePath) ? `${r.filePath}.${end}` : r.filePath)
    if (o.data !== undefined && o.data !== null) this.write(file, o.data)
    return file
  }
  write(file, data) {
    if (!this.allowed(file)) throw new EditError('choose where to save it first')
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : data instanceof ArrayBuffer ? Buffer.from(data) : null
    if (!bytes) throw new EditError('there is nothing to save')
    try { writeAtomic(bytes, file) } catch { throw new EditError(`${path.basename(file)} cannot be written there`) }
  }
}

export function register({ handle, dialogs, clipboard }) {
  handle('dialog.open', args => dialogs.open(args ?? {}))
  handle('dialog.save', args => dialogs.save(args ?? {}))
  handle('dialog.write', args => { const { path: file, data } = take(args, 'path', 'data'); dialogs.write(String(file), data) })
  handle('dialog.openText', async args => {
    const [file] = await dialogs.open({ ...args, multiple: false })
    return file ? { name: path.basename(file), text: Buffer.from(readSmall(file)).toString('utf8') } : null
  })
  handle('dialog.copy', args => { clipboard.writeText(String(take(args, 'text').text ?? '').slice(0, 1_000_000)) })
}
