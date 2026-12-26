// The list of projects Montart knows, kept in its own folder, with the way to the person's files.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { EditError, LAYERS } from '../core/edl.js'
import { readSmall, writeAtomic } from '../core/files.js'
import { FolderStore } from '../core/folder.js'
import { data as bytes, isObject, parse } from '../core/json.js'
import { EditStore, Notebook } from '../core/notes.js'
import { DocumentStore, stamp } from '../core/store.js'
import { StillFilm, VersionMedia, movieAsset } from './media.js'

export const isID = s => typeof s === 'string' && /^[\p{L}\p{N}-]{1,80}$/u.test(s)
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const short = (s, n) => Array.from(String(s)).slice(0, n).join('')
export const hash24 = d => crypto.createHash('sha256').update(d).digest('hex').slice(0, 24)
const nameOf = file => path.basename(file, path.extname(file))
const remote = p => /^[\\/]{2}/.test(p)
const real = p => { try { return fs.realpathSync.native(p) } catch { return path.resolve(p) } }
/** Two ways of writing the same place. Windows does not tell large letters from small ones. */
const same = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
export const inside = (file, folder) => { const f = real(folder) + path.sep, p = real(file); return same(p.slice(0, f.length), f) }

/** The way back to a file of the person's, kept only in Montart's own folder. Windows has no bookmarks as macOS has,
 *  so this is the path itself: a file that was moved or renamed is not found again. */
export const Bookmark = {
  make(file) {
    try { fs.statSync(movieAsset(file)); return Buffer.from(JSON.stringify({ path: file })).toString('base64') } catch { return null }
  },
  /** Where it leads, or null when nothing is there. Without `mounting`, no other computer is asked for it. */
  resolve(text, { mounting = true } = {}) {
    if (typeof text !== 'string') return null
    try {
      const { path: file } = JSON.parse(Buffer.from(text, 'base64').toString('utf8'))
      movieAsset(file)
      if (!mounting && remote(file)) return null
      return fs.existsSync(file) ? file : null
    } catch { return null }
  },
}
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif', 'ico'])
const SOUNDS = new Set(['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'oga', 'opus', 'wma', 'caf'])
export const MOVIES = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mpg', 'mpeg', 'mts', 'm2ts', 'ts', 'wmv', '3gp', 'mxf', 'flv', 'ogv']
const extension = p => path.extname(p).slice(1).toLowerCase()
/** What a reader puts in place of a part it does not know is only what the project file itself holds. */
const items = store => { const j = store.read('media'); return Array.isArray(j?.items) ? j.items.filter(isObject) : [] }

export class Library {
  constructor(root) {
    this.root = root
    this.projects = []
    let list = []
    try { list = parse(readSmall(path.join(root, 'library.json')))?.projects } catch {}
    for (const p of Array.isArray(list) ? list : []) {
      if (!isID(p?.id) || typeof p.name !== 'string') continue
      this.projects.push({ id: p.id, name: p.name, folder: p.folder === true, bookmark: typeof p.bookmark === 'string' ? p.bookmark : null })
    }
  }
  /** What the window is told: never the way to the files. */
  get refs() { return this.projects.map(ref) }
  find(id) { return this.projects.find(p => p.id === id) ?? null }
  save() {
    const list = this.projects.map(p => ({ id: p.id, name: p.name, folder: p.folder, ...(p.bookmark ? { bookmark: p.bookmark } : {}) }))
    writeAtomic(bytes({ schema: 1, projects: list }), path.join(this.root, 'library.json'))
  }
  add(r) { this.projects.unshift(r); this.save() }
  /** Removes Montart's own record only. The person's videos are never touched. */
  remove(id) {
    if (!isID(id)) throw new EditError('there is no such project')
    this.projects = this.projects.filter(p => p.id !== id)
    this.save()
    for (const dir of [this.documentURL(id), this.mediaFolder(id)]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  documentURL(id) { return path.join(this.root, 'Projects', `${id}.montartproj`) }
  backups(id) { return path.join(this.root, 'Backups', id) }
  /** Montart's own copies of pictures, by project. Videos stay where the person keeps them. */
  mediaFolder(id) { if (!isID(id)) throw new EditError('there is no such project'); return path.join(this.root, 'Media', id) }

  // Where a film Montart made keeps its voice, music and effects apart.
  static stemFolder(film) { return path.join(path.dirname(film), nameOf(film)) }
  stems(film) {
    if (!inside(film, path.join(this.root, 'Films'))) return {}
    return Object.fromEntries(LAYERS.map(l => [l, path.join(Library.stemFolder(film), `${l}.m4a`)]).filter(([, f]) => fs.existsSync(f)))
  }
  async newDocument(video, { id = crypto.randomUUID().toUpperCase(), name = nameOf(video) } = {}) {
    await VersionMedia.load('v1', name, video) // refuse unreadable files before anything is made
    this.addVersion(video, new DocumentStore(this.documentURL(id)))
    const r = { id, name, folder: false, bookmark: null }
    this.add(r)
    return r
  }
  addVersion(video, doc) {
    const list = Array.isArray(doc.root.versions) ? [...doc.root.versions] : [], taken = new Set(list.map(v => v?.id))
    let n = 1 + list.reduce((m, v) => { const k = /^v(\d+)$/.test(v?.id ?? '') ? Number(v.id.slice(1)) : -1; return k >= 0 && k <= 1_000_000 ? Math.max(m, k) : m }, 0)
    while (taken.has(`v${n}`)) n++
    const mark = Bookmark.make(video)
    if (!mark) throw new EditError('Montart could not keep access to that file')
    list.push({ id: `v${n}`, name: nameOf(video), bookmark: mark, path: video, added: stamp() })
    doc.set('versions', list)
    return `v${n}`
  }
  newFolder(folder) {
    const name = path.basename(folder).replaceAll('-', ' ').toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
    const r = { id: crypto.randomUUID().toUpperCase(), name, folder: true, bookmark: Bookmark.make(folder) }
    this.add(r)
    return r
  }
  /** The project already holding this file or folder, if any. */
  existing(file) {
    const at = real(file)
    return this.projects.find(p => {
      if (p.folder) { const f = Bookmark.resolve(p.bookmark, { mounting: remote(file) }); return !!f && same(real(f), at) }
      try { return !!new DocumentStore(this.documentURL(p.id)).root.versions?.some(v => typeof v?.path === 'string' && same(path.resolve(v.path), path.resolve(file))) } catch { return false }
    }) ?? null
  }

  // MARK: added media

  static isPicture(file) { return PICTURES.has(extension(file)) }
  static isSound(file) { return SOUNDS.has(extension(file)) }

  async addMedia(file, p) {
    movieAsset(file)
    const name = short(nameOf(file), 120), item = { name }
    let found
    if (Library.isPicture(file)) {
      let size; try { size = fs.statSync(file).size } catch { throw new EditError(`${path.basename(file)} cannot be opened`) }
      if (size > 200_000_000) throw new EditError('that picture is larger than 200 MB')
      const d = fs.readFileSync(file), kept = `${hash24(d)}.${extension(file)}`, copy = path.join(this.mediaFolder(p.ref.id), kept)
      writeAtomic(d, copy)
      item.picture = kept
      found = await this.#picture(copy, 'm0', name)
    } else {
      found = await VersionMedia.load('m0', name, file)
      item.link = this.#keepLink(file, p)
    }
    return p.store.locked(() => {
      const list = items(p.store)
      if (list.length >= 500) throw new EditError('there are already 500 pieces of media in this project')
      // The same file twice is the same media.
      const twin = list.find(i => (i.link !== undefined && i.link === item.link) || (i.picture !== undefined && i.picture === item.picture))
      const id = twin?.id ?? `m${Math.max(0, ...list.map(i => Number(String(i.id).slice(1)) || 0)) + 1}`
      if (!twin) p.store.write('media', { schema: 1, items: [...list, { ...item, id }] })
      return named(found, id)
    })
  }
  async #picture(copy, id, name) {
    const film = path.join(path.dirname(copy), `${nameOf(copy)}.still.mp4`)
    if (!fs.existsSync(film)) await StillFilm.make(copy, film)
    const m = await VersionMedia.load(id, name, film)
    m.picture = copy
    return m
  }
  async loadMedia(store, project) {
    const found = [], missing = []
    let list = []
    try { list = items(store).slice(0, 500) } catch {}
    const loaded = await Promise.all(list.map(async i => {
      if (typeof i.id !== 'string' || !/^m[0-9]+$/.test(i.id)) return null
      const name = short(typeof i.name === 'string' ? i.name : i.id, 120)
      try {
        if (typeof i.picture === 'string' && /^[a-f0-9]{24}\.[a-z0-9]{1,8}$/.test(i.picture)) return { id: i.id, name, m: await this.#picture(path.join(this.mediaFolder(project), i.picture), i.id, name) }
        if (typeof i.link === 'string' && /^[a-f0-9]{24}$/.test(i.link)) {
          const file = Bookmark.resolve(Buffer.from(readSmall(path.join(this.mediaFolder(project), `${i.link}.link`))).toString('utf8'), { mounting: false })
          if (file) return { id: i.id, name, m: await VersionMedia.load(i.id, name, file) }
        }
      } catch {}
      return { id: i.id, name, m: null }
    }))
    const seen = new Set()
    for (const l of loaded) { if (!l || seen.has(l.id)) continue; if (l.m) { seen.add(l.id); found.push(l.m) } else missing.push(l.name) }
    return { found, missing }
  }
  #change(id, p, body) {
    p.store.locked(() => {
      const list = structuredClone(items(p.store)), i = list.find(x => x.id === id)
      if (!i) throw new EditError(`there is no media called ${short(id, 10)}`)
      body(i)
      p.store.write('media', { schema: 1, items: list })
    })
  }
  renameMedia(id, name, p) { this.#change(id, p, i => { i.name = short(name, 120) }) }
  /** Puts another video in the place of one that was added. */
  replaceMedia(id, file, name, p) {
    const link = this.#keepLink(file, p)
    this.#change(id, p, i => { i.link = link; delete i.picture; i.name = short(name, 120) })
  }
  /** The way to the file stays in Montart's own folder. A project folder can come from someone else, so it only names it. */
  #keepLink(file, p) {
    const mark = Bookmark.make(file)
    if (!mark) throw new EditError('Montart could not keep access to that file')
    const link = hash24(Buffer.from(path.resolve(file)))
    writeAtomic(Buffer.from(mark), path.join(this.mediaFolder(p.ref.id), `${link}.link`))
    return link
  }
  removeMedia(id, store) { store.locked(() => store.write('media', { schema: 1, items: items(store).filter(i => i.id !== id) })) }

  // MARK: stories and scripts, kept as the window wrote them

  #drafts(folder) {
    const dir = path.join(this.root, folder)
    let names = []; try { names = fs.readdirSync(dir) } catch {}
    const age = n => { try { return fs.statSync(path.join(dir, n)).mtimeMs } catch { return 0 } }
    return names.filter(n => n.endsWith('.json')).map(n => [n.slice(0, -5), age(n)]).sort((a, b) => b[1] - a[1]).map(([id]) => id)
  }
  #draft(folder, id) {
    if (!UUID.test(id ?? '')) return null
    try { const j = parse(readSmall(path.join(this.root, folder, `${id}.json`))); return isObject(j) ? { ...j, id } : null } catch { return null }
  }
  #keep(folder, draft) {
    const { id, ...rest } = draft ?? {}
    if (!UUID.test(id ?? '')) throw new EditError('that draft has no name of its own')
    writeAtomic(bytes({ schema: 1, ...rest }), path.join(this.root, folder, `${id}.json`))
  }
  story(id) { const d = this.#draft('Stories', id); return d?.story ? { ...d, pictures: (Array.isArray(d.pictures) ? d.pictures : []).slice(0, 100).filter(p => typeof p?.name === 'string' && typeof p?.path === 'string') } : null }
  saveStory(d) { if (!isObject(d?.story)) throw new EditError('there is no story to keep'); this.#keep('Stories', { id: d.id, story: d.story, pictures: d.pictures ?? [] }) }
  /** Stories no film was made from yet, newest first. */
  drafts() { return this.#drafts('Stories').filter(id => !this.find(id)).slice(0, 20).map(id => this.story(id)).filter(d => d?.story?.cards?.length) }
  script(id) { const d = this.#draft('Scripts', id); return typeof d?.script === 'string' ? d : null }
  saveScript(d) { if (typeof d?.script !== 'string') throw new EditError('there is no script to keep'); this.#keep('Scripts', d) }
  /** The newest first. `home` picks those that belong to one film; null those that stand alone. */
  scripts(home = null) { return this.#drafts('Scripts').slice(0, 200).map(id => this.script(id)).filter(d => d && (d.home ?? null) === home && d.script !== '') }
  filmPath(id, end = 'mp4') {
    if (!UUID.test(id ?? '')) throw new EditError('that draft has no name of its own')
    if (!['mp4', 'mov', 'webm'].includes(end)) throw new EditError('Montart does not make films of that kind')
    const dir = path.join(this.root, 'Films', id)
    fs.mkdirSync(dir, { recursive: true })
    let n = 1
    while (['mp4', 'mov', 'webm'].some(e => fs.existsSync(path.join(dir, `v${n}.${e}`)))) n++
    return path.join(dir, `v${n}.${end}`)
  }
}
export const ref = p => ({ id: p.id, name: p.name, folder: p.folder })
export const named = (m, id) => Object.assign(m, { id, url: `montart://media/${id}` })

/** An open project: its store and the videos it holds. */
export class Project {
  static async open(r, library) {
    const p = new Project(), versions = [], missing = []
    p.library = library
    let store
    if (r.folder) {
      const folder = Bookmark.resolve(r.bookmark)
      if (!folder) throw new EditError(`Montart can no longer find the folder for ${r.name}`)
      store = new FolderStore(folder, library.backups(r.id))
      for (const v of store.versions()) {
        const video = v.video
        if (!video) { missing.push(v.id); continue }
        try { const m = await VersionMedia.load(v.id, v.message, video); m.stems = store.stems(v.id); m.timeline = v.timeline ?? null; versions.push(m) } catch { missing.push(v.id) }
      }
    } else {
      store = new DocumentStore(library.documentURL(r.id))
      for (const v of Array.isArray(store.root.versions) ? store.root.versions : []) {
        if (typeof v?.id !== 'string' || !/^v[0-9]+$/.test(v.id) || versions.some(x => x.id === v.id)) continue
        const label = typeof v.name === 'string' ? v.name : v.id, file = Bookmark.resolve(v.bookmark)
        try {
          if (!file) throw new Error()
          const m = await VersionMedia.load(v.id, label, file)
          m.stems = library.stems(file); m.ducked = Object.keys(m.stems).length > 0
          versions.push(m)
        } catch { missing.push(label) }
      }
    }
    const added = await library.loadMedia(store, r.id)
    return Object.assign(p, { ref: r, store, book: new Notebook(store, r.folder ? 'kgr' : 'montart'), edits: new EditStore(store), versions, bin: added.found, missing: [...missing, ...added.missing] })
  }
  /** The newest version stays last: a new edit starts from it. */
  get sources() { return [...this.bin, ...this.versions].map(m => ({ id: m.id, info: m.info })) }
  get media() { return Object.fromEntries([...this.bin, ...this.versions].map(m => [m.id, m])) }
}
