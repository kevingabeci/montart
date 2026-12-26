// Everything the window shows and everything a click or key does. Same fields and methods as Model.swift.
//
// For the views:
// - Every field in FIELDS below can be read, set (`model.tab = 'words'`) and watched (`watch(model, ['tab'], fn)`).
//   `model.set({ a, b })` changes several at once and tells once; `event.detail` is the list of changed names.
//   Lists and tables are never changed in place: `model.peaks = { ...model.peaks, [key]: list }`.
// - An enum case is its Swift name as text: tab 'helper' 'notes' 'media' 'words' 'sound' 'text' (TABS has the words on screen),
//   sheet 'export' 'help' 'score' 'record' or null. A missing value is null. A span is { from, to }.
// - An operation is a plain object: `model.edit({ op: 'split', at: 10 })`, `model.setClip('speed', 2)`,
//   `model.change(id, { remove: true })` for overlays, `model.changeText(id, { x: 0.5 })`.
// - `model.media[id]` and `model.current` are { id, label, url, fps, frames, size: { width, height }, duration, stems, hasSound, picture, ducked }
//   where url is `montart://media/<id>`; `framesAt(m, fps)` counts at another rate.
// - `model.clock` changes 'frame' while playing. `model.thumbs.image(m, seconds)` gives an ImageBitmap or null, and 'drawTick' changes when one arrives.
// - A file that is `extension Model` in Swift exports `modelExtension = { method() {}, get name() {} }`; app.js puts it on the Model.
import { Edit, LAYERS, EditError, isMedia, jsRound } from '../core/edl.js'
import { Notebook, EditStore } from '../core/notes.js'
import { cutFor } from '../core/words.js'
import { clockText } from './dom.js'

export { clockText }
export const TABS = [['helper', 'Montazhier'], ['notes', 'Notes'], ['media', 'Media'], ['words', 'Words'], ['sound', 'Sound'], ['text', 'Text']]
export const framesAt = (m, rate) => Math.abs(rate - m.fps) < 0.01 ? m.frames : Math.max(1, Math.round(m.frames / m.fps * rate))

/** Something that tells who watches it what has changed. */
export class Watchable extends EventTarget {
  set(values) {
    const keys = []
    for (const [k, v] of Object.entries(values)) if (!Object.is(this[k], v)) { this.keep(k, v); keys.push(k) }
    if (keys.length) this.tell(keys)
  }
  keep(k, v) { this[k] = v }
  tell(keys) { this.dispatchEvent(new CustomEvent('change', { detail: keys })) }
}
/** Fields that tell when they are set, by either way of setting them. */
export function published(target, fields) {
  const now = { ...fields }
  target.keep = (k, v) => { if (k in now) now[k] = v; else target[k] = v }
  for (const k of Object.keys(fields)) Object.defineProperty(target, k, { enumerable: true, configurable: true, get: () => now[k], set: v => { if (!Object.is(now[k], v)) { now[k] = v; target.tell([k]) } } })
}

/** The playhead, apart from the rest so that only what shows time redraws while playing. */
export class Clock extends Watchable { constructor() { super(); published(this, { frame: 0 }) } }

/** Small frames for the timeline, the note list and the export window. */
export class Thumbs {
  #kept = new Map(); #waiting = new Set(); #ask = []; #round = 0; #due = false
  changed = () => {}
  constructor(api) { this.api = api }
  #id(m) { return typeof m === 'string' ? decodeURIComponent(m.replace(/^montart:\/\/media\//, '').replace(/\?.*/, '')) : m.id }
  #key(m, t) { return `${this.#id(m)}@${Math.round(Math.max(0, t) * 10) / 10}` }
  clear() { this.#round += 1; for (const i of this.#kept.values()) i.close?.(); this.#kept.clear(); this.#waiting.clear(); this.#ask = [] }
  /** The frame if it is ready; otherwise asks for it and calls `changed` when it arrives. */
  image(m, t) {
    const k = this.#key(m, t), i = this.#kept.get(k)
    if (i) { this.#kept.delete(k); this.#kept.set(k, i); return i }
    if (this.#waiting.has(k) || this.#waiting.size > 40) return null
    this.#waiting.add(k)
    this.#ask.push({ k, id: this.#id(m), t: Math.max(0, t) })
    if (!this.#due) { this.#due = true; queueMicrotask(() => { this.#due = false; this.#send() }) }
    return null
  }
  #send() {
    const groups = Map.groupBy(this.#ask.splice(0), a => a.id), round = this.#round
    for (const [id, list] of groups) {
      this.api.invoke('media.frames', { id, times: list.map(a => a.t), width: 320 }).then(async found => {
        const pictures = await Promise.all(list.map((_, i) => bitmap(found?.[i])))
        if (round !== this.#round) { for (const p of pictures) p?.close?.(); return }
        list.forEach((a, i) => { this.#waiting.delete(a.k); if (pictures[i]) this.#kept.set(a.k, pictures[i]) })
        while (this.#kept.size > 600) { const [k, i] = this.#kept.entries().next().value; this.#kept.delete(k); i.close?.() }
        this.changed()
      }).catch(error => { if (round === this.#round) for (const a of list) this.#waiting.delete(a.k); console.warn(error.message) })
    }
  }
}
/** A picture that came over the bridge, as something a canvas can draw. */
export async function bitmap(p) {
  if (!p) return null
  try {
    if (typeof p === 'string') p = p.startsWith('data:') || p.startsWith('montart:') || p.startsWith('blob:') ? await (await fetch(p)).blob() : Uint8Array.from(atob(p), c => c.charCodeAt(0))
    if (p.data && p.width) return await createImageBitmap(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height))
    return await createImageBitmap(p instanceof Blob ? p : new Blob([p.jpeg ?? p.bytes ?? p]))
  } catch { return null }
}

/** A project's parts as last read. Notes are worked on here at once and saved through main. */
class Parts {
  constructor(api, id, failed) { this.api = api; this.id = id; this.parts = new Map(); this.failed = failed; this.saving = Promise.resolve() }
  key(part) { return typeof part === 'string' ? part : part?.key ?? (part?.words ? `words-${part.words}` : String(part)) }
  read(part) { const v = this.parts.get(this.key(part)); return v === undefined || v === null ? null : structuredClone(v) }
  write(part, value) {
    const k = this.key(part)
    this.parts.set(k, structuredClone(value))
    this.saving = this.saving.then(() => this.api.invoke('project.save', { id: this.id, part: k, value })).catch(this.failed)
  }
  locked(body) { return body() }
  async load(list) {
    await this.saving
    for (const part of list) { const k = this.key(part); this.parts.set(k, await this.api.invoke('project.read', { id: this.id, part: k })) }
  }
}

/**
 * The notes as the window works on them. A change shows at once here, and main makes the same change on the file as it is
 * then, so that a note another program has just written is never lost. What main keeps is taken over afterwards.
 */
class Book {
  #ids = new Map(); #queue = Promise.resolve(); #waiting = 0
  constructor(store, via, model) {
    this.store = store; this.model = model
    this.local = new Notebook({ read: part => store.read(part), write: (part, v) => store.parts.set(store.key(part), structuredClone(v)), locked: body => body() }, via)
    for (const method of ['create', 'update', 'setStatus', 'reply', 'check', 'remove', 'setScore']) this[method] = (...args) => this.#change(method, args)
  }
  list() { return this.local.list() }
  score(version) { return this.local.score(version) }
  #change(method, args) {
    const made = this.local[method](...args)
    this.#waiting += 1
    this.#queue = this.#queue.then(async () => {
      const { api, id } = this.store
      try {
        const { result } = await api.invoke('project.note', { id, method, args: args.map(a => this.#ids.get(a) ?? a) })
        if (method === 'create') this.#ids.set(made, result)
      } catch (e) { this.model.say(e) }
      this.#waiting -= 1
      if (this.#waiting) return
      await this.store.load(['comments', 'extra'])
      if (this.model.project?.ref.id !== id) return
      const now = this.#ids.get(this.model.selectedNote)
      if (now) this.model.selectedNote = now
      this.model.reloadNotes()
    }).catch(e => this.model.say(e))
    return made
  }
  get saving() { return this.#queue }
}

const FIELDS = {
  cleaning: false, exportStep: '', storyCard: null, makingSound: false, showAccounts: false, storyPast: [], storyNext: [], filmCheck: null, draftStory: null,
  showStory: false, showStudio: false, idea: '', storyPictures: {}, storyProgress: null, problems: null, checkedRev: null,
  projects: [], posters: {}, project: null, viewing: 'v1', state: null, shown: null, notes: [], words: {}, peaks: {}, cuts: {}, chapters: [], tab: 'notes', playing: false, speed: 1, muted: false,
  loop: null, markIn: null, markOut: null, selectedNote: null, selectedClip: null, selectedOverlay: null, snapping: true, solo: null, draft: '', composing: false, draftKind: null, draftAction: null,
  tool: null, color: '#ff6a5c', drawing: [], compare: null, wipe: false, wipeAt: 0.5, checking: false, checkIndex: 0, proposalPreview: null, sheet: null, message: null, glow: null, exportProgress: null,
  exportResult: null, crop: 0.5, wordsProgress: null, theatre: false, side: true, zoomTick: { serial: 0, factor: 0 }, drawTick: 0,
}
const has = (o, k) => Object.hasOwn(o, k)
const words = e => { const t = String(e?.message ?? e ?? 'something went wrong').replace(/^Error invoking remote method '[^']*': (Error: )?/, ''); return t.slice(0, 1).toUpperCase() + t.slice(1) }
export const stopped = e => e?.name === 'AbortError' || e?.cancelled === true
const sleep = ms => new Promise(done => setTimeout(done, ms))
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
/** Fields as an object, whether they came as one or as a list of pairs. */
const fieldsOf = f => Array.isArray(f) ? Object.fromEntries(f) : f ?? {}

export class Model extends Watchable {
  clock = new Clock()
  beats = {}
  storyEdit = ''
  focusNote = () => {}
  focusHelper = () => {}
  /** The other parts of the app, put here by app.js: player, agent, accounts, style, shelf, cleaner, recorder, storyClock, studio, library. */
  player = null; agent = null; accounts = null; style = null; shelf = null; cleaner = null; recorder = null; storyClock = null; studio = null; library = null

  #build = 0; #chase = null; #seeking = false; #lastGlow = 0; #analysis = null; #export = null; #words = null; #reverse = null; #stopAt = null
  #edits = Promise.resolve(); #waiting = 0; #opening = 0; #posters = new Set(); #glowing = false

  constructor(api = globalThis.montart, parts = {}) {
    super()
    published(this, { ...FIELDS, exportOptions: { shape: 'film', side: null, codec: 'h264', fit: 'fixed' } })
    this.api = api
    this.thumbs = new Thumbs(api)
    this.thumbs.changed = () => this.redraw()
    Object.assign(this, parts)
  }
  /** Called once by app.js, when the other parts are in place. */
  async start() {
    if (this.player) this.player.onTick = f => this.#tick(f)
    await this.listProjects()
  }
  redraw() { this.drawTick += 1 }

  // MARK: facts

  get fps() { return this.shown?.fps ?? 30 }
  get total() { return this.shown?.total ?? 0 }
  get frame() { return Math.max(0, Math.min(this.total - 1, Math.floor(this.clock.frame + 0.001))) }
  get media() { return this.project?.media ?? {} }
  get current() { return this.media[this.viewing] ?? null }
  get canEdit() { return !!this.state && this.state.edit.base === this.viewing && this.compare === null && this.proposalPreview === null && !this.checking }
  get mark() { const a = this.markIn, b = this.markOut; return a !== null && b !== null && b > a ? { from: a, to: Math.min(b, this.total) } : null }
  get layers() { const m = this.current; return m ? layersOf(m) : [] }
  layerName(l) {
    if (!Object.keys(this.current?.stems ?? {}).length) return 'Sound'
    return { voice: 'Voice', music: 'Music', beds: 'Beds', fx: 'Effects' }[l] ?? l
  }
  say(text) {
    text = words(text)
    // What only the accounts window can mend is shown there, where it stays.
    if (text.includes('Open Accounts')) { if (this.accounts) this.accounts.trouble = text; this.showAccounts = true; return }
    this.message = text
    setTimeout(() => { if (this.message === text) this.message = null }, 4000)
  }
  #attempt(body) { try { body() } catch (e) { this.say(e) } }

  // MARK: projects

  async listProjects() { try { this.projects = await this.api.invoke('project.list') ?? [] } catch (e) { this.say(e) } }

  /** `files` are paths, or files dropped on the window. */
  async open(files, asVersion = false) {
    for (const file of files) {
      const path = this.pathOf(file)
      if (!path) continue
      try {
        const p = this.project
        if (asVersion && p && !p.ref.folder) {
          await this.api.invoke('project.addVersion', { id: p.ref.id, path })
          await this.select(p.ref)
          const last = this.project?.versions.at(-1)
          if (last) this.view(last.id)
          continue
        }
        const ref = await this.api.invoke('project.newFromFiles', { paths: [path] })
        await this.listProjects()
        if (ref) await this.select(ref.ref ?? ref)
      } catch (e) { if (!stopped(e)) this.say(e) }
    }
  }
  pathOf(file) { return typeof file === 'string' ? file : file?.path || this.api.pathOf?.(file) || '' }

  async select(ref) {
    const turn = ++this.#opening
    try {
      const found = await this.api.invoke('project.open', { id: ref.id ?? ref })
      if (turn !== this.#opening) return
      const p = this.#project(found, ref)
      await p.store.load(['comments', 'extra'])
      if (turn !== this.#opening) return
      this.#analysis?.abort(); this.#words?.abort()
      this.pause()
      await this.player?.clear?.()
      if (this.studio?.draft && this.studio.draft.home !== p.ref.id) this.studio.close()
      const words = Object.fromEntries(Object.entries(found.words ?? {}).map(([id, w]) => [id, parsed(w)]).filter(x => x[1]))
      this.thumbs.clear()
      let state = null, trouble = null
      if (found.state) { try { state = readState(found.state) } catch (e) { trouble = e } }
      this.set({
        project: p, showStory: false, showStudio: false, compare: null, checking: false, proposalPreview: null, loop: null, markIn: null, markOut: null, selectedNote: null, selectedClip: null, selectedOverlay: null, solo: null,
        notes: [], words, peaks: {}, cuts: {}, chapters: [], problems: null, checkedRev: null, state, shown: null, glow: null,
        viewing: state && p.media[state.edit.base] ? state.edit.base : p.versions.at(-1)?.id ?? 'v1',
      })
      this.clock.frame = 0
      this.cancelDraft()
      if (this.draftStory?.id !== p.ref.id) { this.resetStory?.(); const d = await this.library?.story?.(p.ref.id) ?? null; if (turn !== this.#opening) return; this.set({ draftStory: d, storyPictures: {} }); if (d) this.loadPictures?.(d) }
      this.agent?.open?.(p.ref.id)
      if (!p.versions.length) { this.say('Montart cannot find the video. Put it back where it was, or remove this project.'); return }
      if (p.missing.length) this.say(`Not found: ${p.missing.join(', ')}`)
      if (trouble ?? found.trouble) this.say(trouble ?? found.trouble)
      this.reloadNotes()
      await this.refresh(false)
      this.analyse()
    } catch (e) { if (!stopped(e)) this.say(e) }
  }
  #project(found, ref) {
    const store = new Parts(this.api, found.ref?.id ?? ref.id, e => this.say(e))
    const versions = (found.versions ?? []).map(shape), bin = (found.bin ?? found.media ?? []).map(shape).filter(m => isMedia(m.id))
    const r = { ...(this.projects.find(p => p.id === (ref.id ?? ref)) ?? {}), ...(typeof ref === 'object' ? ref : {}), ...(found.ref ?? {}) }
    return makeProject({ ref: r, store, book: new Book(store, r.folder ? 'kgr' : 'montart', this), versions, bin, missing: found.missing ?? [] })
  }
  /** Gives the project other values, as when media is added: `model.changeProject({ bin })`. */
  changeProject(values) { if (this.project) this.project = makeProject({ ...this.project, ...values }) }

  closeProject() {
    this.#analysis?.abort()
    this.pause(); this.player?.clear?.()
    this.#opening += 1
    this.set({ project: null, state: null, shown: null, compare: null, checking: false, glow: null, notes: [], words: {}, problems: null })
  }
  async removeProject(ref) {
    try {
      await this.api.invoke('project.forget', { id: ref.id })
      await this.listProjects()
      if (this.project?.ref.id === ref.id) this.closeProject()
    } catch (e) { this.say(e) }
  }
  async loadPoster(ref) {
    if (this.posters[ref.id] || this.#posters.has(ref.id)) return
    this.#posters.add(ref.id)
    try { const p = await bitmap(await this.api.invoke('project.poster', { id: ref.id })); if (p) this.posters = { ...this.posters, [ref.id]: p } } catch { /* a video that is away has no poster */ } finally { this.#posters.delete(ref.id) }
  }

  /** Picks up notes and edits another program wrote. */
  async reload() {
    const p = this.project
    if (!p) return
    try {
      await this.#edits
      await p.book.saving
      await p.store.load(['comments', 'extra'])
      const found = await this.api.invoke('project.state', { id: p.ref.id })
      if (this.project?.ref.id !== p.ref.id || this.#waiting) return
      this.reloadNotes()
      const s = found && readState(found.state ?? found)
      if (s && (s.edit.rev !== this.state?.edit.rev || s.cursor !== this.state?.cursor || s.history.length !== this.state?.history.length)) { this.state = s; await this.refresh() }
    } catch (e) { this.say(e) }
  }
  reloadNotes() {
    const p = this.project
    if (!p) return
    try { this.notes = [...p.book.list()].sort((a, b) => a.at - b.at) } catch (e) { this.say(e) }
    this.redraw()
  }
  view(version) {
    if (!this.media[version] || version === this.viewing) return
    const seconds = this.sourceSeconds
    this.set({ viewing: version, markIn: null, markOut: null, loop: null, selectedClip: null, solo: null })
    return (async () => { await this.refresh(false); this.seekSeconds(seconds); this.analyse() })()
  }
  async startEditingThisVersion() { await this.rebase(this.viewing); await this.refresh() }
  /** Starts a fresh edit on a version; the old one stays one undo away. */
  async rebase(version) {
    const p = this.project
    if (!p) return
    try {
      await this.#edits
      const s = readState((await this.api.invoke('project.rebase', { id: p.ref.id, base: version })).state)
      if (this.project?.ref.id === p.ref.id) this.state = s
    } catch (e) { this.say(e) }
  }

  // MARK: analysis

  analyse() {
    const p = this.project, m = this.current
    if (!p || !m) return
    this.#analysis?.abort()
    const mine = this.#analysis = new AbortController(), off = () => mine.signal.aborted || this.project?.ref.id !== p.ref.id
    this.#loadChapters(m)
    mine.done = (async () => {
      // Voices first, from every version in the film: the music goes lower under them.
      if (this.shown && await this.hearVoices(this.shown) && !off()) await this.refresh()
      for (const b of p.bin) if (b.hasSound && !this.peaks[`${b.id}/voice`]) { const found = await this.peaksOf(b.id, 'voice'); if (off()) return; this.#peak(`${b.id}/voice`, found) }
      for (const layer of layersOf(m)) { const k = `${m.id}/${layer}`; if (this.peaks[k]) continue; const found = await this.peaksOf(m.id, layer); if (off()) return; this.#peak(k, found) }
      if (!this.cuts[m.id]) { const found = await this.api.invoke('media.shots', { id: m.id }).catch(() => []); if (off()) return; this.set({ cuts: { ...this.cuts, [m.id]: found ?? [] }, drawTick: this.drawTick + 1 }) }
    })().catch(e => { if (!stopped(e)) console.warn(e) })
  }
  #peak(k, found) { this.set({ peaks: { ...this.peaks, [k]: found }, drawTick: this.drawTick + 1 }) }
  /** Loudest sample of each hundredth of a second, 0 to 1. */
  async peaksOf(id, layer = 'voice') {
    try { const f = await this.api.invoke('media.waveform', { id, layer }); return f instanceof Float32Array ? f : Float32Array.from(f ?? []) } catch (e) { console.warn(e.message); return new Float32Array() }
  }
  /** Finds the voice in every version the film uses. True if that changes how the music sounds. */
  async hearVoices(e) {
    const id = this.project?.ref.id
    if (!e.duck || !id) return false
    let found = false
    for (const src of new Set(e.clips.map(c => c.src))) {
      const m = this.media[src]
      if (!m || this.peaks[`${src}/voice`] || (Object.keys(m.stems).length && !m.stems.voice)) continue
      const p = await this.peaksOf(src, 'voice')
      if (this.project?.ref.id !== id) return false
      this.peaks = { ...this.peaks, [`${src}/voice`]: p }
      found = true
    }
    return found
  }
  async finishAnalysis() { await this.#analysis?.done }
  async #loadChapters(m) {
    this.chapters = []
    try {
      const found = m.chapters ?? (await this.api.invoke('media.facts', { id: m.id }))?.chapters ?? []
      if (this.viewing === m.id && found.length) this.set({ chapters: found.filter(c => c.at >= 0 && c.at <= 1e7).slice(0, 2000).map(c => ({ at: c.at, label: String(c.label ?? '').slice(0, 80) })), drawTick: this.drawTick + 1 })
    } catch (e) { console.warn(e.message) }
  }

  findWords() {
    const p = this.project, m = this.current
    if (!p || !m || this.wordsProgress !== null) return
    this.wordsProgress = 0
    const mine = this.#words = new AbortController()
    const off = this.api.on?.('media.progress', x => { if (this.#words === mine && x?.kind === 'words') tell(x.value) })
    let start = 0, length = m.duration, all = 1
    const tell = x => { this.wordsProgress = clamp((start + x * length) / Math.max(0.1, all), 0, 1) }
    return (async () => {
      try {
        // The film's own video, and whatever speaks in the clips put into it.
        const more = [...new Set((this.shown?.clips ?? []).map(c => c.src))].filter(isMedia).map(s => this.media[s]).filter(x => x && x.hasSound && !this.words[x.id])
        const list = [m, ...more.sort((a, b) => a.id < b.id ? -1 : 1)]
        all = list.reduce((n, x) => n + x.duration, 0)
        let any = false
        for (const one of list) {
          length = one.duration
          mine.signal.throwIfAborted()
          const found = await this.api.invoke('media.words', { id: one.id })
          mine.signal.throwIfAborted()
          start += one.duration
          tell(0)
          if (this.project?.ref.id !== p.ref.id) break
          const got = parsed(found?.words ? found : { words: found ?? [] }) ?? []
          if (!got.length) continue
          any = true
          p.store.parts.set(`words-${one.id}`, { words: got })
          this.words = { ...this.words, [one.id]: got }
        }
        if (this.project?.ref.id === p.ref.id) { if (any) await this.refresh(); else this.say('No speech was found in this video.') }
      } catch (e) { if (!stopped(e) && !mine.signal.aborted) this.say(e) } finally { off?.(); if (this.#words === mine) { this.#words = null; this.wordsProgress = null } }
    })()
  }
  /** Waits for the words while they are being found, but never for ever. */
  async wordsDone() {
    let last = -1, still = 0
    while (this.wordsProgress !== null) {
      if (this.wordsProgress === last) still += 1; else { last = this.wordsProgress; still = 0 }
      if (still > 300) throw new EditError('the words are not found yet; Montart may still be fetching or loading the speech model. Go on without the words, or tell them')
      await sleep(200)
    }
  }
  cancelWords() { this.#words?.abort(); this.api.invoke('media.cancelWords').catch(() => {}) }

  // MARK: the film in the player

  #shownEdit() {
    const m = this.current, s = this.state
    if (!m) return null
    if (s && s.edit.base === this.viewing && this.compare === null && !this.checking) {
      if (this.proposalPreview !== null && this.project) {
        try { const { edit } = s.edit.apply({ op: 'answer', id: this.proposalPreview, accept: true }); EditStore.checkSources(edit, this.project.sources); return edit } catch { /* shown without it */ }
      }
      return s.edit
    }
    try { return Edit.fresh(m.id, m.fps, m.frames) } catch { return null }
  }
  buildInput(e) {
    const muted = new Set(this.solo ? LAYERS.filter(l => l !== this.solo) : []), voice = {}
    for (const v of Object.keys(this.media)) if (this.peaks[`${v}/voice`]) voice[v] = this.peaks[`${v}/voice`]
    return { edit: e, sources: this.media, words: this.words, peaks: voice, muted, sounds: this.shelf, cleaned: this.cleanFiles?.(e) ?? {} }
  }

  async refresh(keep = true) {
    const id = ++this.#build, e = this.#shownEdit()
    if (!e) return
    const at = keep ? this.clock.frame : 0
    this.set({ shown: e, drawTick: this.drawTick + 1 })
    try {
      const was = this.playing
      if (this.player) { await this.player.load(this.buildInput(e)); if (id !== this.#build) return }
      this.#seeking = false
      if (this.player) this.player.muted = this.muted
      this.seek(Math.trunc(Math.min(keep && was ? this.clock.frame : at, Math.max(0, e.total - 1))))
      if (was && this.playing) this.player?.play(this.speed)
      // The voice is heard as recorded until the clean one is ready.
      if (e.clean != null && !this.cleaning && this.cleanVoices) this.cleanVoices(e).then(made => { if (made && this.shown?.clean != null) return this.refresh() }).catch(x => { if (!stopped(x)) this.say(x) })
    } catch (x) { if (id === this.#build && !stopped(x)) this.say(x) }
  }

  // MARK: transport

  /** Seeks one at a time and always to the newest target, so dragging stays smooth. */
  seek(f) {
    f = Math.max(0, Math.min(this.total - 1, Math.trunc(f)))
    this.clock.frame = f
    this.#chase = f
    this.#chaseSeek()
    this.#syncOther()
  }
  async #chaseSeek() {
    if (this.#seeking || this.#chase === null || !this.player) return
    const f = this.#chase, build = this.#build
    this.#chase = null
    this.#seeking = true
    try { await this.player.seek(f) } catch (e) { if (!stopped(e)) console.warn(e) }
    if (build !== this.#build && this.#seeking === false) return
    this.#seeking = false
    this.#chaseSeek()
    this.#updateGlow()
  }
  /** Seconds of the version on screen at the playhead. */
  get sourceSeconds() { const e = this.shown, s = e?.toSource(this.frame); return s ? s.f / e.fps : 0 }
  seekSeconds(seconds) {
    const e = this.shown
    if (!e) return
    const f = seconds * e.fps, at = e.toEdited(this.viewing, Math.floor(f))[0]
    if (at !== undefined) { this.seek(at); return }
    // Cut away: go to the nearest kept frame of this version.
    const near = e.placed.filter(p => p.clip.src === this.viewing).reduce((a, b) => a && Math.abs(a.clip.inF - f) <= Math.abs(b.clip.inF - f) ? a : b, null)
    this.seek(near ? f < near.clip.inF ? near.at : near.end - 1 : jsRound(f))
  }
  /** Where the playhead is right now, read from the player for smooth drawing. */
  get liveFrame() {
    if (this.playing && !this.#seeking && this.player?.rate) { const f = this.player.frame; if (Number.isFinite(f)) return Math.min(this.total, f) }
    return this.clock.frame
  }
  #tick(frame) {
    if (!this.playing || this.#seeking || !Number.isFinite(frame) || !this.player?.rate) return
    this.clock.frame = Math.min(this.total, frame)
    const l = this.loop, now = this.clock.frame
    if (l && now >= l.to - 0.5) this.seek(l.from)
    else if (this.#stopAt !== null && now >= this.#stopAt) { this.#stopAt = null; this.pause() }
    else if (this.player.rate > 0 && now >= this.total - 1) this.pause()
    this.#syncOther(0.08)
    if (performance.now() - this.#lastGlow > 400) this.#updateGlow()
  }
  play(rate = null) {
    if (!this.player || !this.shown) return
    this.#stopReverse()
    if (this.composing && !this.draft && !this.drawing.length) this.cancelDraft()
    if (rate === null && this.frame >= this.total - 1) this.seek(0)
    this.playing = true
    this.player.play(rate ?? this.speed)
    if (this.compare !== null) this.other.play(rate ?? this.speed)
  }
  pause() {
    this.#stopReverse()
    this.#stopAt = null
    if (this.playing && this.player?.rate) { const f = this.player.frame; if (Number.isFinite(f)) this.clock.frame = Math.max(0, Math.min(this.total - 1, f)) }
    this.playing = false
    this.player?.pause()
    this.other.pause()
  }
  toggle() { this.playing ? this.pause() : this.play() }
  forward() { this.play(this.playing && this.player?.rate > 0 ? Math.min(8, this.player.rate * 2) : 1) }
  back() {
    const r = this.playing && this.#reverse !== null ? 2 : 1
    this.pause()
    this.playing = true
    this.#reverse = setInterval(() => { if (this.frame <= 0) this.pause(); else this.seek(this.frame - Math.max(1, Math.trunc(r * this.fps / 15))) }, 1000 / 15)
  }
  #stopReverse() { if (this.#reverse !== null) clearInterval(this.#reverse); this.#reverse = null }
  step(n) { this.pause(); this.seek(this.frame + n) }
  setSpeed(s) { this.speed = s; if (this.playing && this.#reverse === null) { this.player?.play(s); if (this.compare !== null) this.other.play(s) } }
  toggleMute() { this.muted = !this.muted; if (this.player) this.player.muted = this.muted }
  get boundaries() {
    const e = this.shown
    if (!e) return []
    const set = new Set(e.placed.map(p => p.at))
    for (const t of this.cuts[this.viewing] ?? []) { const f = e.toEdited(this.viewing, Math.round(t * this.fps))[0]; if (f !== undefined) set.add(f) }
    set.add(Math.max(0, e.total - 1))
    return [...set].sort((a, b) => a - b)
  }
  toCut(d) { const b = this.boundaries, f = d < 0 ? b.findLast(x => x < this.frame) : b.find(x => x > this.frame); if (f !== undefined) this.seek(f) }
  toNote(d) {
    const list = this.shownNotes.map(n => [this.editedFrame(n), n]).filter(x => x[0] !== null).sort((a, b) => a[0] - b[0])
    const found = d < 0 ? list.findLast(x => x[0] < this.frame - Math.trunc(this.fps / 2)) : list.find(x => x[0] > this.frame + 1)
    if (found) this.selectNote(found[1])
  }
  acrossCut() {
    const b = this.boundaries, cut = b.findLast(x => x <= this.frame && x > 0) ?? b.find(x => x > 0)
    if (cut === undefined) return
    this.seek(cut - Math.trunc(this.fps)); this.play(); this.#stopAt = cut + Math.trunc(this.fps)
  }
  toggleLoop() {
    this.redraw()
    if (this.loop) { this.loop = null; return }
    const f = Math.trunc(this.fps)
    let span = this.mark
    if (!span) {
      span = { from: Math.max(0, this.frame - 2 * f), to: Math.min(this.total, this.frame + 2 * f) }
      const n = this.notes.find(x => x.id === this.selectedNote), a = n ? this.editedFrame(n) : null
      if (a !== null) {
        const end = n.end == null ? a : this.shown?.toEdited(this.viewing, Math.round(n.end * this.fps))[0] ?? a
        span = { from: Math.max(0, a - 2 * f), to: Math.min(this.total, end + 2 * f) }
      }
    }
    this.loop = span
    this.seek(span.from)
  }
  zoom(factor) { this.zoomTick = { serial: this.zoomTick.serial + 1, factor } }

  /** The film's colours, very small and soft, for the light behind the window. */
  async #updateGlow() {
    if (this.#glowing || typeof OffscreenCanvas === 'undefined') return
    const picture = this.player?.canvas
    if (!picture?.width) return
    this.#lastGlow = performance.now()
    this.#glowing = true
    try { const g = await blur(picture); if (this.project) this.glow = g } catch (e) { console.warn(e.message) } finally { this.#glowing = false }
  }

  // MARK: notes

  /** Where a note sits on the timeline; null when its moment was cut away. */
  editedFrame(n) {
    const e = this.shown
    if (!e) return null
    const src = e.clips.some(c => c.src === n.version) ? n.version : this.viewing
    return e.toEdited(src, Math.min((this.media[src]?.frames ?? 1) - 1, Math.round(n.at * e.fps)))[0] ?? null
  }
  /** Notes that belong on this version: written on it, or earlier and not yet fixed, or fixed in it. */
  get shownNotes() {
    const n = number(this.viewing)
    return this.notes.filter(note => { const v = number(note.version); return v === n || (v < n && (note.doneIn == null || note.doneIn === this.viewing)) || (this.state?.edit.clips.some(c => c.src === note.version) ?? false) })
  }
  selectNote(note) {
    this.selectedNote = note.id
    this.pause()
    this.redraw()
    const f = this.editedFrame(note)
    if (f !== null) this.seek(f); else this.seekSeconds(note.at)
  }
  beginNote() {
    if (this.checking) { this.checking = false; this.refresh() }
    this.pause()
    this.set({ tab: 'notes', side: true, composing: true })
    this.focusNote()
  }
  beginAsk() { this.set({ tab: 'helper', side: true }); setTimeout(() => this.focusHelper()) }
  cancelDraft() { this.set({ composing: false, draft: '', draftKind: null, draftAction: null, drawing: [], tool: null }) }
  submitNote() {
    const p = this.project, e = this.shown
    if (!p || !e) return
    this.#attempt(() => {
      const m = this.mark, s = e.toSource(m?.from ?? this.frame)
      if (!s) return
      const fields = { draw: this.drawing }, end = m ? e.toSource(m.to - 1) : null
      if (end && end.src === s.src && end.f > s.f) fields.end = (end.f + 1) / e.fps
      if (this.draftKind) fields.kind = this.draftKind
      if (this.draftAction) fields.action = this.draftAction
      const text = !this.draft.trim() && this.drawing.length ? 'Look here' : this.draft
      this.selectedNote = p.book.create(s.src, s.f / e.fps, text, fields)
      this.cancelDraft()
      this.set({ markIn: null, markOut: null })
      this.reloadNotes()
    })
  }
  /** `body` gets the notebook: `model.note(b => b.remove(id))`. */
  note(body) {
    const p = this.project
    if (!p) return
    this.#attempt(() => body(p.book))
    this.reloadNotes()
  }
  get fixes() { return this.notes.filter(n => n.doneIn === this.viewing && n.version !== this.viewing) }
  async toggleCheck() {
    if (!this.checking && !this.fixes.length) { this.say('No note is marked fixed in this version.'); return }
    this.set({ checking: !this.checking, checkIndex: 0, compare: null, tab: 'notes', side: true })
    await this.refresh()
    if (this.checking) this.showFix(0)
  }
  showFix(i) {
    const n = this.fixes[i]
    if (!n) { this.checking = false; this.refresh(); return }
    this.set({ checkIndex: i, selectedNote: n.id })
    this.seekSeconds(n.at)
  }
  judge(good, text = '') {
    const list = this.fixes, n = list[this.checkIndex]
    if (!n) return
    this.note(b => b.check(n.id, this.viewing, good, text))
    // A rejected fix leaves the list, so the next one moves into its place.
    const next = this.fixes.length < list.length ? this.checkIndex : this.checkIndex + 1
    if (next >= this.fixes.length) { this.say('All fixes checked.'); this.checking = false; this.refresh() } else this.showFix(next)
  }

  // MARK: compare

  /** The second picture while comparing: a video element the stage shows. */
  other = new Other()
  async toggleCompare(version = null) {
    const p = this.project
    if (!p) return
    const seconds = this.sourceSeconds
    if (this.compare !== null && version === null) { this.compare = null; this.other.clear() }
    else {
      const v = version ?? p.versions.findLast(x => x.id !== this.viewing)?.id, m = this.media[v]
      if (!m) { this.say('Add a second version to compare: File, Add Version.'); return }
      // The stage takes the second picture as soon as it hears of the comparison.
      this.other.load(m.url)
      this.set({ compare: v, checking: false })
    }
    await this.refresh()
    this.seekSeconds(seconds)
  }
  #syncOther(drift = 0) {
    if (this.compare === null) return
    const t = this.sourceSeconds
    if (drift > 0 && Math.abs(this.other.time - t) < drift) return
    this.other.seek(t)
  }

  // MARK: editing

  /** Makes a change at once here and saves it through main. False when it was refused. */
  edit(op, by = 'person') {
    const p = this.project, s = this.state
    if (!p) return false
    if (!this.canEdit) {
      this.say(s?.edit.base !== this.viewing ? 'This version is not the one being edited. Use Edit This Version first.' : 'Leave compare or preview to edit.')
      return false
    }
    let next
    try {
      const { edit, label } = s.edit.apply(op, by)
      EditStore.checkSources(edit, p.sources)
      const e = withRev(edit, s.edit.rev + 1), history = [...s.history.slice(0, s.cursor), { label, by, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }].slice(-500)
      next = makeState({ edit: e, cursor: history.length, history })
    } catch (e) { this.say(e); return false }
    // The next key press must see the new film at once.
    this.set({ state: next, shown: next.edit, drawTick: this.drawTick + 1 })
    this.#send(p, () => this.api.invoke('project.apply', { id: p.ref.id, op, by }))
    this.refresh()
    return true
  }
  /** Changes reach main one after another. What main keeps is the truth; the last answer is taken when nothing else waits. */
  #send(p, ask) {
    this.#waiting += 1
    const t = this.#edits.then(async () => {
      let state = null, trouble = null
      try { state = readState((await ask()).state) } catch (e) { trouble = e }
      this.#waiting -= 1
      if (this.project?.ref.id !== p.ref.id) return
      if (trouble) {
        this.say(trouble)
        try { state = readState((await this.api.invoke('project.state', { id: p.ref.id })).state) } catch { return }
      }
      if (this.#waiting) return
      const before = this.state
      this.state = state
      if (trouble || !same(before?.edit, state.edit)) await this.refresh()
    })
    this.#edits = t.catch(e => console.error(e))
    return t
  }
  /** Waits until every change is saved, and gives the state. For the agent's tools and for tests. */
  async saved() { await this.#edits; await this.project?.book.saving; await this.project?.store.saving; return this.state }
  undo(by = -1) {
    const p = this.project
    if (!p || this.compare !== null || this.proposalPreview !== null) return
    return this.#send(p, () => this.api.invoke('project.step', { id: p.ref.id, by }))
  }
  cut() { this.edit({ op: 'split', at: this.frame }) }
  remove() {
    const e = this.shown
    if (!e) return
    const id = this.selectedOverlay
    if (id && e.overlays.some(o => o.id === id)) { this.edit({ op: 'overlay', id, remove: true }); this.selectedOverlay = null; return }
    const m = this.mark, c = e.placed.find(p => p.clip.id === this.selectedClip)
    if (m) { if (this.edit({ op: 'remove', from: m.from, to: m.to })) { this.set({ markIn: null, markOut: null }); this.seek(m.from) } }
    else if (c) { if (this.edit({ op: 'remove', from: c.at, to: c.end })) { this.selectedClip = null; this.seek(c.at) } }
    else this.say('Mark a stretch with I and O, or click a clip, then Delete.')
  }
  trim(edge) {
    const s = this.shown?.toSource(this.frame)
    if (!s) return
    const to = Math.floor(s.f) + (edge === 'out' ? 1 : 0)
    if (this.edit({ op: 'trim', clip: s.clip.clip.id, edge, to }) && edge === 'in') this.seek(s.clip.at)
  }
  setMark(start) {
    const f = this.frame
    if (start) this.set({ markIn: f, markOut: this.markOut !== null && this.markOut <= f ? null : this.markOut })
    else this.set({ markOut: f + 1, markIn: this.markIn !== null && this.markIn > f ? null : this.markIn })
    this.redraw()
  }
  clearMark() { this.set({ markIn: null, markOut: null, drawTick: this.drawTick + 1 }) }
  /** The clip the clip controls act on: the selected one, else the one under the playhead. */
  get targetClip() { const e = this.shown; return e ? e.clips.find(c => c.id === this.selectedClip) ?? e.clipAt(this.frame)?.clip ?? null : null }
  setClip(field, value) { const c = this.targetClip; if (c) this.edit({ op: 'clip', clip: c.id, [field]: value }) }
  swapTake(version) {
    const m = this.mark, s = m && this.shown?.toSource(m.from), v = this.media[version]
    if (!m || !s || !v) { this.say('Mark a stretch with I and O first.'); return }
    const start = Math.min(Math.trunc(s.f), v.frames - (m.to - m.from))
    if (start < 0) { this.say('That version is shorter than the marked stretch.'); return }
    this.edit({ op: 'replace', from: m.from, to: m.to, src: version, in: start })
  }
  lockMark() {
    const m = this.mark
    if (!m) { this.say('Mark a stretch with I and O first.'); return }
    this.edit({ op: 'lock', from: m.from, to: m.to })
  }
  cutWords(i, j) {
    const e = this.shown
    if (!e) return
    const list = e.exactWords(this.words)
    if (!list[i] || !list[j]) return
    const c = cutFor(list, i, j, e.fps, e.total)
    if (c.to > c.from && this.edit({ op: 'remove', from: c.from, to: c.to })) this.seek(c.from)
  }
  /** From the end backwards, so earlier times stay true. */
  #removeAll(list, label) { if (list.length) this.edit({ op: 'many', label, ops: list.toReversed().map(p => ({ op: 'remove', from: p.from, to: p.to })) }) }
  shortenPauses(pauses) { this.#removeAll(pauses, `Shortened ${pauses.length} pauses`) }
  cutSlips(slips) { this.#removeAll(slips, `Cut ${slips.length} slips of the tongue`) }
  fixWord(key, text) { this.edit({ op: 'captions', fix: { word: key, text: text || null } }) }
  layer(l, { db, mute } = {}) {
    const op = { op: 'layer', layer: l }
    if (db !== undefined && db !== null) op.db = Math.round(db)
    if (mute !== undefined && mute !== null) op.mute = mute
    this.edit(op)
  }
  toggleSolo(l) { this.solo = this.solo === l ? null : l; this.refresh() }
  addPoint(l, db) { this.edit({ op: 'point', layer: l, at: this.frame, db }) }
  removePoint(id) { this.edit({ op: 'point', id, remove: true }) }
  duck(on, db) { this.edit({ op: 'duck', on, db }) }
  musicRuns(on) { this.edit({ op: 'musicRuns', on }) }
  addText(text, style) { this.edit({ op: 'text', at: this.frame, text, style, dur: Math.trunc(this.fps * 3) }) }
  changeText(id, fields) { return this.edit({ op: 'text', id, ...fieldsOf(fields) }) }
  captions({ on, style } = {}) {
    const op = { op: 'captions' }
    if (on !== undefined && on !== null) op.on = on
    if (style) op.style = style
    this.edit(op)
  }
  preview(id) { this.proposalPreview = this.proposalPreview === id ? null : id; return this.refresh() }
  answer(id, accept) { this.proposalPreview = null; this.edit({ op: 'answer', id, accept }) }

  // MARK: panels and files

  async openPanel(asVersion = false) {
    try {
      const paths = await this.api.invoke('project.openDialog', { version: asVersion })
      if (paths?.length) await this.open(paths, asVersion)
    } catch (e) { if (!stopped(e)) this.say(e) }
  }
  async saveFrame() {
    if (!this.player || !this.shown) return
    this.pause()
    const name = `${this.project?.ref.name ?? 'Frame'} ${clockText(this.frame / this.fps).replaceAll(':', '.')}.png`
    try {
      const png = await this.player.png(this.frame)
      const path = await this.api.invoke('dialog.save', { name, data: png, filters: [{ name: 'PNG Picture', extensions: ['png'] }] })
      if (path) this.say('Frame saved.')
    } catch (e) { if (!stopped(e)) this.say(e) }
  }
  async startExport(kind, markedOnly) {
    const p = this.project, e = this.shown
    if (!p || !e || this.#export) return
    const name = { youtube: 'YouTube', short: 'Short', draft: 'Draft' }[kind], ending = kind === 'gif' ? 'gif' : kind === 'sound' ? 'm4a' : kind === 'custom' && this.exportOptions.codec === 'prores' ? 'mov' : 'mp4'
    const range = markedOnly ? this.mark : null
    try {
      const path = await this.api.invoke('dialog.save', { name: `${p.ref.name}${name ? ` ${name}` : ''}.${ending}`, filters: [{ name: ending.toUpperCase(), extensions: [ending] }] })
      if (path) await this.export(kind, range, path, e)
    } catch (x) { if (!stopped(x)) this.say(x) }
  }
  /** Writes the film to `path`. */
  async export(kind, range, path, e = this.shown) {
    if (this.#export || !e) return null
    const mine = this.#export = new AbortController(), crop = this.crop, options = { ...this.exportOptions }
    this.set({ exportProgress: 0, exportResult: null })
    const tell = x => { if (this.#export === mine) this.exportProgress = x }
    try {
      const { Exporter } = await import('./export.js')
      await this.hearVoices(e)
      if (e.clean != null) { this.exportStep = 'Cleaning the voice'; await this.cleanVoices(e); mine.signal.throwIfAborted() }
      let follow = null
      if (options.fit === 'follow' && (kind === 'short' || (kind === 'custom' && options.shape !== 'film'))) {
        this.exportStep = 'Finding the person'
        follow = await this.follow(e, range?.from ?? 0, range?.to ?? e.total, tell, mine.signal)
        mine.signal.throwIfAborted()
      }
      this.exportStep = 'Writing the video'
      this.exportResult = await Exporter.run(this.buildInput(e), kind, { range, crop, path: follow, options, to: path, progress: tell, signal: mine.signal })
    } catch (x) { if (!stopped(x) && !mine.signal.aborted) this.say(x) } finally { this.#export = null; this.exportProgress = null }
    return this.exportResult
  }
  cancelExport() { this.#export?.abort() }
  toggleFullScreen() {
    this.theatre = !this.theatre
    this.api.invoke('window.fullscreen', { on: this.theatre }).catch(e => this.say(e))
  }
  escape() {
    if (this.sheet) this.sheet = null
    else if (this.composing) { this.composing = false; globalThis.document?.activeElement?.blur?.() }
    else if (this.checking) this.toggleCheck()
    else if (this.compare !== null) this.toggleCompare()
    else if (this.theatre) this.toggleFullScreen()
    else if (this.mark || this.markIn !== null || this.markOut !== null) this.clearMark()
    else this.set({ selectedClip: null, selectedOverlay: null, selectedNote: null, tool: null, loop: null, drawTick: this.drawTick + 1 })
  }
}

/** Puts what another file adds to the Model on it, getters included. */
export function extendModel(...parts) { for (const p of parts) if (p) Object.defineProperties(Model.prototype, Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(p)).map(([k, d]) => [k, { ...d, enumerable: false, configurable: true }]))) }

export const layersOf = m => Object.keys(m.stems ?? {}).length ? LAYERS.filter(l => m.stems[l]) : ['voice']
const number = id => { const n = Number(String(id).slice(1)); return Number.isInteger(n) ? n : 0 }
const same = (a, b) => a === b || JSON.stringify(jsonOf(a)) === JSON.stringify(jsonOf(b))
const jsonOf = e => e ? { ...(e.json ?? e), rev: 0 } : null
/** `edit` has just been made here, so it may be given its number. */
function withRev(edit, rev) { edit.rev = rev; return edit }
const makeState = s => ({ ...s, get canUndo() { return this.cursor > 0 }, get canRedo() { return this.cursor < this.history.length } })
/** A state from main: its edit becomes an Edit again. */
export function readState(s) {
  const e = new Edit(s.edit.json ?? s.edit)
  return makeState({ edit: withRev(e, s.edit.rev ?? s.rev ?? 0), cursor: s.cursor, history: s.history ?? [] })
}
function makeProject(p) {
  return {
    ...p,
    get media() { return Object.fromEntries([...this.bin, ...this.versions].map(m => [m.id, m])) },
    // The newest version stays last: a new edit starts from it.
    get sources() { return [...this.bin, ...this.versions].map(m => ({ id: m.id, info: { fps: m.fps, frames: m.frames } })) },
  }
}
function shape(m) {
  const size = m.size ?? { width: m.width, height: m.height }
  return { label: m.name ?? m.id, stems: {}, hasSound: true, picture: null, ducked: false, ...m, size, url: `montart://media/${encodeURIComponent(m.id)}` }
}
function parsed(j) {
  const list = Array.isArray(j) ? j : j?.words
  if (!Array.isArray(list)) return null
  return list.filter(w => typeof w?.t === 'string' && Number.isFinite(w.s) && Number.isFinite(w.e)).map(w => ({ s: w.s, e: w.e, t: w.t }))
}
async function blur(source) {
  const c = new OffscreenCanvas(96, 54), x = c.getContext('2d')
  // Drawn a little larger than the canvas, so that its edges do not fade.
  x.filter = 'blur(9px) saturate(1.3)'
  x.drawImage(source, -14, -8, 124, 70)
  return await createImageBitmap(c)
}

/** The version compared with, played by itself without sound. */
class Other {
  constructor() { this.video = null; this.want = null }
  get time() { return this.video?.currentTime ?? 0 }
  load(url) {
    this.video ??= Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' })
    this.video.src = url
    this.video.onseeked = () => { const t = this.want; this.want = null; if (t !== null) this.seek(t) }
  }
  clear() { if (this.video) { this.video.pause(); this.video.removeAttribute('src'); this.video.load() } this.want = null }
  seek(t) { const v = this.video; if (!v) return; if (v.seeking) this.want = t; else v.currentTime = t }
  play(rate) { const v = this.video; if (!v) return; v.playbackRate = Math.min(16, Math.max(0.1, rate)); v.play().catch(() => {}) }
  pause() { this.video?.pause() }
}
