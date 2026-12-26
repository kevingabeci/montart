// Small choices the person makes, kept in one file in Montart's own folder.
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { readSmall, writeAtomic } from '../core/files.js'
import { take } from './bridge.js'

export class Settings {
  constructor(root) {
    this.path = path.join(root, 'settings.json')
    this.values = {}
    try {
      const j = JSON.parse(Buffer.from(readSmall(this.path)).toString('utf8'))
      if (j && typeof j.values === 'object' && !Array.isArray(j.values)) this.values = { ...j.values }
    } catch {}
  }
  get(key) { return key === undefined ? { ...this.values } : Object.hasOwn(this.values, key) ? this.values[key] : null }
  set(key, value) {
    if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9.-]{0,60}$/.test(key)) throw new EditError('that is not a setting')
    if (Object.keys(this.values).length >= 200 && !(key in this.values)) throw new EditError('there are too many settings')
    if (value !== undefined && JSON.stringify(value).length > 100_000) throw new EditError('that setting is too long')
    const now = { ...this.values }
    if (value === undefined || value === null) delete now[key]; else now[key] = value
    writeAtomic(Buffer.from(JSON.stringify({ schema: 1, values: now }, null, 2) + '\n'), this.path)
    this.values = now
    return this.get(key)
  }
}

export function register({ handle, app }) {
  const settings = new Settings(app.getPath('userData'))
  handle('settings.get', args => settings.get(take(args, 'key').key))
  handle('settings.set', args => { const { key, value } = take(args, 'key', 'value'); return settings.set(key, value) })
  return settings
}
