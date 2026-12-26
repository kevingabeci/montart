// The open project as the window sees it: opening, saving, the edit list, and the addresses of its media.
// Ports what Model.swift does with files. The window never opens or writes one itself.
import fs from 'node:fs'
import path from 'node:path'
import { EditError, soundFile } from '../core/edl.js'
import { readSmall } from '../core/files.js'
import { FolderStore } from '../core/folder.js'
import { isObject, parse } from '../core/json.js'
import { parseWords, wordsJSON } from '../core/notes.js'
import { DocumentStore } from '../core/store.js'
import { take } from './bridge.js'
import { Library, MOVIES, Project, inside, named, ref } from './library.js'
import { VersionMedia, movieAsset } from './media.js'

const PART = /^(comments|extra|edit|media|words-[vm][0-9]+)$/
const NOTES = new Set(['create', 'update', 'setStatus', 'reply', 'check', 'remove', 'score', 'setScore', 'list'])
export const state = s => s && ({ edit: s.edit.json, cursor: s.cursor, history: s.history, canUndo: s.canUndo, canRedo: s.canRedo })
/** The edit list keeps its undo history on disk beside it, so a save of it goes through the rules, never straight in. */
const kept = new Set(['edit', 'media'])

export class Projects {
  constructor(library, { thumbs, cleaner }) { this.library = library; this.thumbs = thumbs; this.cleaner = cleaner; this.opened = new Map(); this.now = null; this.turn = 0 }

  /** An open project by its name; without a name, the one on screen. Late answers of the window still reach the project they belong to. */
  get(id) {
    const p = id === undefined || id === null ? this.now : this.opened.get(id)
    if (!p) throw new EditError('that project is not open')
    return p
  }
  media() { return this.now?.media ?? {} }
  sound(file) { if (!soundFile(String(file))) throw new EditError('that is not one of the sounds of Montart'); return path.join(this.library.root, 'Sounds', file) }
  /** The film as the export needs to know it. */
  film() {
    const p = this.now
    if (!p) return null
    try { const { edit } = p.edits.current(p.sources), m = p.media[edit.base] ?? p.media[edit.clips[0]?.src]; return m ? { source: m.size, fps: edit.fps, total: edit.total } : null } catch { const m = p.versions.at(-1); return m ? { source: m.size, fps: m.fps, total: m.frames } : null }
  }
  chapters(m) {
    if (!m.timeline) return m.chapters
    try {
      const list = parse(readSmall(m.timeline))?.tracks?.find(t => t?.kind === 'blocks')?.items ?? []
      return list.slice(0, 2000).filter(i => typeof i?.start === 'number' && i.start >= 0 && i.start <= 1e7).map(i => ({ at: i.start, label: Array.from(typeof i.label === 'string' ? i.label : '').slice(0, 80).join('') }))
    } catch { return m.chapters }
  }

  /** Makes a project of a film or a folder, or finds the one that already holds it. */
  async take(file) {
    movieAsset(file)
    let info; try { info = fs.statSync(file) } catch { throw new EditError(`${path.basename(file)} cannot be opened`) }
    // A project document of Montart's own opens as the project it is.
    if (info.isDirectory() && /\.montartproj$/i.test(file)) { const r = this.library.find(path.basename(file).slice(0, -12)); if (r && inside(file, this.library.root)) return r }
    if (!info.isDirectory() && /\.montart$/i.test(file)) return this.link(file)
    const have = this.library.existing(file)
    if (have) return have
    if (!info.isDirectory()) return this.library.newDocument(file)
    if (FolderStore.isProject(file)) return this.library.newFolder(file)
    throw new EditError('Choose a video file.')
  }
  /** A .montart file names a project kept on this PC, so that it can lie on the desktop and be opened with two clicks. */
  link(file) {
    let j = null; try { j = parse(readSmall(file, 1 << 16)) } catch {}
    const r = isObject(j) && j.schema === 1 ? this.library.find(j.id) : null
    if (!r) throw new EditError('That project is not on this PC.')
    return r
  }
  async open(id) {
    const turn = ++this.turn
    const r = this.library.find(id) ?? (path.isAbsolute(String(id)) ? await this.take(id) : null)
    if (!r) throw new EditError('there is no such project')
    const p = await Project.open(r, this.library)
    this.opened.delete(r.id); this.opened.set(r.id, p)
    while (this.opened.size > 4) this.opened.delete(this.opened.keys().next().value)
    // Of two asked for one after the other, the later one stays.
    if (turn === this.turn) this.now = p
    return this.snapshot(p)
  }
  snapshot(p) {
    const out = { ref: ref(p.ref), state: null, trouble: null, notes: [], versions: p.versions.map(m => m.json), bin: p.bin.map(m => m.json), media: {}, words: {}, missing: p.missing }
    for (const m of [...out.bin, ...out.versions]) out.media[m.id] = m
    if (!p.versions.length) return out
    const trouble = e => { out.trouble ??= e.errorDescription ?? e.message }
    try { out.state = state(p.edits.current(p.sources)) } catch (e) { trouble(e) }
    for (const m of [...p.bin, ...p.versions]) { try { const w = parseWords(p.store.read(`words-${m.id}`)); if (w) out.words[m.id] = w } catch {} }
    try { out.notes = p.book.list().sort((a, b) => a.at - b.at) } catch (e) { trouble(e) }
    return out
  }
  async addVersion(p, file) {
    if (p.ref.folder) throw new EditError('versions of this project are saved in its own folder')
    await VersionMedia.load('v0', '', file)
    const id = this.library.addVersion(file, p.store)
    if (this.now === p) await this.open(p.ref.id)
    return id
  }
  forget(id) {
    this.library.remove(id)
    this.opened.delete(id)
    if (this.now?.ref.id === id) this.now = null
    return this.library.refs
  }
  async poster(id) {
    const r = this.library.find(id)
    if (!r) return null
    try {
      const { Bookmark } = await import('./library.js')
      let file
      if (r.folder) { const f = Bookmark.resolve(r.bookmark); file = f && new FolderStore(f, this.library.backups(id)).versions().filter(v => v.video).at(-1)?.video }
      else file = Bookmark.resolve(new DocumentStore(this.library.documentURL(id)).root.versions?.at(-1)?.bookmark)
      if (!file) return null
      const m = await VersionMedia.load('v0', '', file)
      return await this.thumbs.image(m, m.duration * 0.15, 320)
    } catch { return null }
  }
  async addMedia(p, file) {
    const m = await this.library.addMedia(file, p), have = p.bin.find(b => b.id === m.id)
    if (!have) p.bin.push(m)
    return have ?? m
  }
  /** Undo may still need it, so only media no step ever used can go. */
  removeMedia(p, id) {
    if (JSON.stringify(p.store.read('edit') ?? null).includes(`"src":${JSON.stringify(id)}`)) throw new EditError('This is used in the film or in its history, so it stays.')
    this.library.removeMedia(id, p.store)
    p.bin = p.bin.filter(m => m.id !== id)
  }
  save(p, part, value) {
    if (!PART.test(part)) throw new EditError('there is no such part of a project')
    if (kept.has(part)) throw new EditError(`${part} is changed with its own commands`)
    if (value === undefined || value === null) throw new EditError('there is nothing to save')
    p.store.write(part, value)
  }
  keepWords(p, id, words) { if (words.length) p.store.write(`words-${id}`, wordsJSON(words)) }
  async openFilm(id, name, file, words) {
    movieAsset(file)
    if (!inside(file, path.join(this.library.root, 'Films'))) throw new EditError('that film was not made here')
    let r = this.library.find(id)
    if (r) this.library.addVersion(file, new DocumentStore(this.library.documentURL(id)))
    else r = await this.library.newDocument(file, { id, name: Array.from(String(name || 'Film')).slice(0, 120).join('') })
    const found = parseWords(words ?? [])
    if (found?.length) { const doc = new DocumentStore(this.library.documentURL(id)); doc.write(`words-${doc.root.versions.at(-1).id}`, wordsJSON(found)) }
    this.opened.delete(id)
    return ref(r)
  }

  /** The file a sound of the film is read from: a film's own, one of its layers, its clean voice, or a sound laid over it. */
  soundFile(id, layer, amount) {
    if (soundFile(String(id))) return this.sound(id)
    const m = this.media()[id]
    if (!m) return null
    if (layer === 'clean') return this.cleaner.ready(m.stems.voice ?? m.path, Number(amount))
    return layer ? Object.hasOwn(m.stems, layer) ? m.stems[layer] : null : m.path
  }

  /** Where an address like montart://media/m1/picture leads: { file } or { data }, or null. The names are looked up, never used as paths. */
  async resolve(parts, query, { proxies, tell }) {
    const [id, layer] = parts
    if (soundFile(id ?? '')) return { file: this.sound(id) }
    const m = this.media()[id]
    if (!m) return null
    if (!layer) return { file: await proxies.get(m, tell(id)) }
    if (layer === 'original') return { file: m.path }
    if (layer === 'picture') return m.picture ? { file: m.picture } : null
    if (layer === 'clean') { const f = this.cleaner.ready(m.stems.voice ?? m.path, Number(query.get('amount'))); return f ? { file: f } : null }
    if (layer === 'frame') { const d = await this.thumbs.image(m, Number(query.get('t')), Number(query.get('w')) || 320); return d ? { data: d, type: 'image/jpeg' } : null }
    return Object.hasOwn(m.stems, layer) ? { file: m.stems[layer] } : null
  }
}

export function register({ handle, projects, dialogs, shell }) {
  const { library } = projects, of = a => projects.get(a.id)
  handle('project.list', () => library.refs)
  handle('project.recent', () => library.refs.slice(0, 10))
  handle('project.drafts', () => ({ stories: library.drafts(), scripts: library.scripts(null) }))
  handle('project.openDialog', args => {
    const a = take(args, 'version'), version = a.version === true || a.asVersion === true
    return dialogs.open({ title: version ? 'Choose a newer cut of this video.' : 'Choose a video.', extensions: version ? MOVIES : [...MOVIES, 'montart'], name: 'Videos', multiple: !version })
  })
  handle('project.newFromFiles', async args => {
    let r = null
    for (const p of [take(args, 'paths').paths ?? []].flat()) r = await projects.take(p)
    return r && ref(r)
  })
  handle('project.open', args => projects.open(take(args, 'id').id))
  handle('project.addVersion', async args => { const a = take(args, 'id', 'path'); return { version: await projects.addVersion(of(a), a.path) } })
  handle('project.close', () => { projects.now = null; projects.turn++ })
  handle('project.forget', args => projects.forget(take(args, 'id').id))
  handle('project.poster', args => projects.poster(take(args, 'id').id))
  handle('project.read', args => { const a = args?.part !== undefined ? args : take(args, 'part'); if (!PART.test(a.part)) throw new EditError('there is no such part of a project'); return of(a).store.read(a.part) ?? null })
  handle('project.save', args => { const a = args?.part !== undefined ? args : take(args, 'part', 'value'); projects.save(of(a), a.part, a.value) })
  handle('project.state', args => { const p = of(take(args, 'id')); return { state: state(p.edits.current(p.sources)) } })
  handle('project.reload', args => { const p = of(take(args, 'id')); return { state: state(p.edits.current(p.sources)), notes: p.book.list().sort((a, b) => a.at - b.at) } })
  handle('project.apply', args => { const a = typeof args?.op === 'string' ? { op: args } : take(args, 'op', 'by'), p = of(a); return { state: state(p.edits.apply(a.op, a.by ?? 'person', p.sources)) } })
  handle('project.step', args => { const a = take(args, 'by', 'onlyBy'), p = of(a); if (a.by !== 1 && a.by !== -1) throw new EditError('one step at a time'); return { state: state(p.edits.step(a.by, a.onlyBy ?? null, p.sources)) } })
  handle('project.rebase', args => { const a = take(args, 'base'), p = of(a); return { state: state(p.edits.rebase(a.base, p.sources)) } })
  handle('project.note', args => {
    const a = take(args, 'method', 'args'), p = of(a)
    if (!NOTES.has(a.method)) throw new EditError('notes cannot do that')
    const result = p.book[a.method](...(a.args ?? []))
    return { result, notes: p.book.list().sort((x, y) => x.at - y.at) }
  })
  handle('project.addMedia', async args => { const a = take(args, 'path'); return (await projects.addMedia(of(a), a.path)).json })
  handle('project.renameMedia', args => { const a = take(args, 'media', 'name'), p = of(a); library.renameMedia(a.media, String(a.name), p); const m = p.bin.find(x => x.id === a.media); if (m) m.label = Array.from(String(a.name)).slice(0, 120).join('') })
  handle('project.replaceMedia', async args => {
    const a = take(args, 'media', 'path', 'name'), p = of(a), m = await VersionMedia.load('m0', String(a.name ?? ''), a.path)
    library.replaceMedia(a.media, a.path, String(a.name ?? ''), p)
    named(m, a.media)
    p.bin = p.bin.map(x => x.id === a.media ? m : x)
    return m.json
  })
  handle('project.removeMedia', args => { const a = take(args, 'media'); projects.removeMedia(of(a), a.media); return true })
  handle('project.reveal', args => {
    const { path: file, id } = take(args, 'path')
    const at = file ? movieAsset(file) : projects.get(id).versions.at(-1)?.path
    if (!at || !fs.existsSync(at)) throw new EditError('that file is no longer there')
    shell.showItemInFolder(path.normalize(at))
  })
  handle('project.story', args => library.story(take(args, 'id').id))
  handle('project.saveStory', args => library.saveStory(take(args, 'draft').draft))
  handle('project.script', args => library.script(take(args, 'id').id))
  handle('project.saveScript', args => library.saveScript(take(args, 'draft').draft))
  handle('project.scripts', args => library.scripts(take(args, 'home').home ?? null))
  handle('project.picture', args => {
    const { id, name } = take(args, 'id', 'name'), found = library.story(id)?.pictures.find(p => p.name === name)
    if (!found || !Library.isPicture(found.path)) return null
    movieAsset(found.path)
    if (fs.statSync(found.path).size > 200_000_000) throw new EditError('that picture is larger than 200 MB')
    return fs.readFileSync(found.path)
  })
  handle('project.filmPath', args => { const { id, ending } = take(args, 'id', 'ending'); return library.filmPath(id, ending ?? 'mp4') })
  handle('project.openFilm', args => { const { id, name, path: file, words } = take(args, 'id', 'name', 'path', 'words'); return projects.openFilm(id, name, file, words) })
}
