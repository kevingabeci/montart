// The edit for Final Cut Pro and DaVinci Resolve. It names the files the film is made of, so it is put together here,
// where the sounds lie. Subtitles and chapters are words only; the window makes those (src/ui/agentModel.js).
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Edit, EditError } from '../core/edl.js'
import { Handoff } from '../core/handoff.js'
import { SoundShelf } from './eleven.js'

const text = (v, or = '') => typeof v === 'string' ? v : or
const number = v => { if (!Number.isFinite(v)) throw new EditError('that film cannot be written down'); return v }

export async function fcpxml(shelf, { edit, name, sources, markers }) {
  const e = new Edit(edit)
  const all = (Array.isArray(sources) ? sources : []).filter(s => typeof s?.path === 'string' && path.isAbsolute(s.path)).sort((a, b) => a.id < b.id ? -1 : 1).map(s => {
    const url = pathToFileURL(s.path).href
    return { id: text(s.id), name: text(s.name), url, width: number(s.width), height: number(s.height), seconds: number(s.seconds), sound: s.sound === true, fps: number(s.fps), picture: s.still ? url : null }
  })
  const sounds = []
  for (const s of e.sounds) {
    const file = shelf.url(s.file)
    if (existsSync(file)) sounds.push({ id: s.id, url: pathToFileURL(file).href, seconds: await SoundShelf.seconds(file) })
  }
  return Handoff.fcpxml(e, text(name, 'Montart'), all, sounds, (Array.isArray(markers) ? markers : []).filter(m => Number.isInteger(m?.at)).map(m => ({ at: m.at, text: text(m.text) })))
}

export function register({ handle, send, app }) {
  handle('handoff.fcpxml', async args => fcpxml((await import('./account.js')).parts({ send, app }).shelf, args ?? {}))
}
