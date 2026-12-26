// The window's side of the helper: its copy of the chat, the accounts, the sounds and the remembered taste, which are all
// kept in main, and the tools an agent uses on the film, which run here because the film is here.
//
// app.js: `const agent = new Agent(api), accounts = new Accounts(api), style = new StyleBook(api), shelf = new SoundShelf(api)`,
// put them on the Model, `extendModel(modelExtension)`, then `agent.attach(model)`.
//
// The tools: main says `agent.tool { id, name, args }`, this answers `agent.toolDone { id, answer }` with
// answer = { parts: [{ type: 'text', text } | { type: 'image', data: base64, mimeType }], failed }.
// `agent.toolCancel { id }` stops one. A tool changes the film only through the Model and the shared edit rules, as 'agent'.
import { EditError, LAYERS, SOUND_KINDS } from '../core/edl.js'
import { Handoff } from '../core/handoff.js'
import { EditStore } from '../core/notes.js'
import { Story } from '../core/story.js'
import { clockText } from './dom.js'
import { Watchable, framesAt, layersOf, published, readState, stopped } from './model.js'

const letters = (s, n) => Array.from(String(s)).slice(0, n).join('')
const string = v => typeof v === 'string' ? v : null
const bool = v => typeof v === 'boolean' ? v : null
const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null
const integer = v => { const n = number(v); return n === null || Math.abs(n) >= 1e15 ? null : Math.round(n) }
const list = v => Array.isArray(v) ? v : []
const upper = s => s.slice(0, 1).toUpperCase() + s.slice(1)
const say = e => upper(String(e?.errorDescription ?? e?.message ?? e ?? 'something went wrong'))
const text = s => ({ parts: [{ type: 'text', text: s }], failed: false })
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const jpeg = data => ({ type: 'image', data, mimeType: 'image/jpeg' })

// MARK: what main keeps

/** The chat with Montazhier. Fields: lines [{ id, kind, text }], busy, typing, asking. Kinds: person helper did saved remembered trouble. */
export class Agent extends Watchable {
  #model = null; #running = new Map(); #seen = 0
  constructor(api = globalThis.montart) {
    super()
    published(this, { lines: [], busy: false, typing: '', visiting: 0, film: null, asking: '' })
    this.api = api
  }
  /** Called once by app.js, when the Model has its other parts. */
  async attach(model) {
    this.#model = model
    this.api.on('agent.changed', s => { this.#seen += 1; this.#take(s) })
    this.api.on('agent.rules', rules => model.style?.set({ rules }))
    this.api.on('agent.tool', t => this.#work(t))
    this.api.on('agent.toolCancel', t => { this.#running.get(t.id)?.abort(); if (this.#running.get(t.id)?.film) model.filmTask?.abort?.() })
    const s = await this.api.invoke('agent.state')
    model.style?.set({ rules: s.rules ?? [] })
    if (!this.#seen) this.#take(s)
  }
  #take(s) {
    const now = { busy: !!s.busy, typing: s.typing ?? '', visiting: s.visiting ?? 0, film: s.film ?? null }
    if (s.lines) now.lines = s.lines
    this.set(now)
  }
  async #work({ id, name, args }) {
    const stop = new AbortController()
    stop.film = name === 'make_film'
    this.#running.set(id, stop)
    let answer
    try { answer = await this.#model.runTool(name, args ?? {}, stop.signal) } finally { this.#running.delete(id) }
    if (!stop.signal.aborted) await this.api.invoke('agent.toolDone', { id, answer })
  }
  #do(name, args) { return this.api.invoke(name, args).catch(e => { if (!stopped(e)) this.#model?.say(e) }) }

  ask(words) {
    const t = String(words).trim(), m = this.#model
    if (!t || this.busy || !m || !(m.project || m.draftStory || m.studio?.draft)) return
    this.set({ busy: true })
    this.api.invoke('agent.ask', { text: t, context: m.agentContext() }).catch(e => { this.set({ busy: false }); m.say(e) })
  }
  stop() { return this.#do('agent.stop') }
  quit() { return this.#do('agent.quit') }
  clear() { return this.#do('agent.clear') }
  /** One talk per film. */
  open(film) {
    if ((film ?? null) === this.film) return
    this.set({ film: film ?? null, lines: [], typing: '', asking: '', busy: false })
    return this.#do('agent.open', { film: film ?? null })
  }
  did(words) { return this.#do('agent.did', { text: words }) }
  saved(path) { return this.#do('agent.saved', { path }) }
}

/** How this person likes their films. `add` gives the id and throws in plain words. */
export class StyleBook extends Watchable {
  constructor(api = globalThis.montart) { super(); published(this, { rules: [] }); this.api = api }
  add(words) { return this.api.invoke('agent.addRule', { text: words }) }
  remove(id) { return this.api.invoke('agent.removeRule', { id }) }
}

/** A status is { kind: 'looking' | 'missing' | 'out' | 'unsure' | 'on', text }. */
export class Accounts extends Watchable {
  constructor(api = globalThis.montart) {
    super()
    published(this, { assistants: [], current: '', eleven: { kind: 'looking' }, left: null, voices: [], signing: false, trouble: null, welcomed: true, outside: false, known: false })
    this.api = api
    api?.on('account.changed', s => this.#take(s))
    /** Settles when the accounts file has been read, so that nobody is welcomed twice. */
    this.loaded = api ? api.invoke('account.state').then(s => { if (!this.known) this.#take(s) }).catch(e => { this.trouble = say(e) }) : Promise.resolve()
  }
  #take({ now, ...s }) {
    // What is the same stays the same thing, so that no button is made anew under someone's finger.
    for (const k of Object.keys(s)) if (JSON.stringify(s[k]) === JSON.stringify(this[k])) s[k] = this[k]
    this.set({ ...s, current: now, known: true })
  }
  get now() { return this.assistants.find(a => a.id === this.current) ?? this.assistants[0] ?? { id: '', name: '', missing: '', usage: null, status: { kind: 'looking' }, detail: '', signing: false, trouble: null, greeting: false, actions: [] } }
  get chat() { return this.assistants.find(a => a.id === 'chatgpt') ?? null }
  get connected() { return this.now.status.kind === 'on' }
  /** Known to need the person; still looking or not sure does not count. */
  get needed() { return ['out', 'missing'].includes(this.now.status.kind) }
  get busy() { return this.signing || this.assistants.some(a => a.signing) }
  #do(name, args) { return this.api.invoke(name, args).catch(e => { this.trouble = say(e) }) }
  refresh() { return this.#do('account.refresh') }
  choose(id) { return this.#do('account.choose', { id }) }
  act(assistant, action) { return this.#do('account.act', { assistant, action }) }
  signInEleven() { return this.#do('account.signInEleven') }
  cancel() { return this.#do('account.cancel') }
  seen() { this.welcomed = true; return this.#do('account.seen') }
  letIn(on) { return this.#do('account.letIn', { on }) }
  greeted() { return this.#do('account.greeted') }
  clearTrouble() { this.trouble = null; return this.#do('account.clear') }
  openUsage() { return this.#do('account.usage') }
  command(agent) { return this.api.invoke('mcp.command', { agent }) }
}

/** The kept sounds. The last argument may hold { signal, forAgent }: false says that a person's own button asked. */
export class SoundShelf {
  constructor(api = globalThis.montart) { this.api = api }
  /** An address the player can use. */
  url(file) { return `montart://media/${file}` }
  #ask(name, args, { signal, forAgent } = {}) {
    signal?.throwIfAborted()
    const work = this.api.invoke(name, { ...args, person: forAgent === false })
    if (!signal) return work
    return new Promise((ok, no) => { const stop = () => no(signal.reason); signal.addEventListener('abort', stop, { once: true }); work.then(ok, no).finally(() => signal.removeEventListener('abort', stop)) })
  }
  /** { file, words } */
  voice(words, speaker, o) { return this.#ask('eleven.voice', { text: words, speaker }, o) }
  music(prompt, seconds, o) { return this.#ask('eleven.music', { prompt, seconds }, o) }
  effect(prompt, seconds, o) { return this.#ask('eleven.effect', { prompt, seconds }, o) }
  /** Takes in a sound file the person chose, by its path. */
  take(path) { return this.api.invoke('eleven.take', { path }) }
  seconds(file) { return this.api.invoke('eleven.seconds', { file }) }
  /** { l, r } as Float32Array at 48 kHz. */
  samples(file) { return this.api.invoke('eleven.samples', { file }) }
  async ready() { return (await this.api.invoke('eleven.state')).ready }
  async allows(sounds, more) { return await this.api.invoke('eleven.allows', { sounds, letters: more }) }
  async #missing(kind, wants) { const got = await this.api.invoke('eleven.has', { kind, list: wants }); return wants.filter((_, i) => !got[i]) }
  /** How many sounds a film of these cards still has to buy, at most. */
  async sounds(story) {
    let n = story.music ? 1 : 0
    if (story.voice && story.speaker !== 'mac') n += (await this.#missing('voice', [...new Set(story.cards.map(c => c.say).filter(s => s.trim()))].map(s => ({ text: s, speaker: story.speaker })))).length
    if (story.effects) n += (await this.#missing('fx', [...new Map(story.cards.flatMap(c => c.sounds).map(s => [`${s.seconds} ${s.text}`, { text: s.text, seconds: s.seconds }])).values()])).length
    return n
  }
  /** Letters that still have to be spoken, each one ElevenLabs credit. */
  async letters(story) {
    if (!story.voice || story.speaker === 'mac') return 0
    return (await this.#missing('voice', story.cards.map(c => c.say).filter(Boolean).map(s => ({ text: s, speaker: story.speaker })))).reduce((n, w) => n + [...w.text].length, 0)
  }
}

// MARK: what goes on the Model

const middle = (shapes, i) => { const v = shapes.flatMap(d => d.points ?? []).map(p => p[i]); return (v.length ? (Math.min(...v) + Math.max(...v)) / 2 : 0.5).toFixed(2) }
const whole = (a, k) => { const n = integer(a[k]); if (n === null) throw new EditError(`${k} must be a whole number`); return n }
/** Makes a name that can stand in a folder on Windows. */
export function fileName(s, or) {
  const n = letters(String(s).replace(/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/^[. ]+|[. ]+$/g, ''), 80).replace(/[. ]+$/, '')
  return !n ? or : /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(n) ? `${n}_` : n
}
const base64 = async blob => { const d = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode(...d.subarray(i, i + 32768)); return btoa(s) }
const seconds = (frames, fps) => clockText(frames / fps)

export const modelExtension = {
  /** Where the person is looking, so that "here" and "this" mean something to the helper. */
  agentContext() {
    const d = this.studio?.draft
    let s
    if (this.showStudio) s = `[The person is on the animation page, looking at scene ${d?.id ?? ''}, ${d?.script ? `at ${(this.studio.time ?? 0).toFixed(2)} seconds` : 'which is still empty'}${d?.home ? ', a piece for the open film' : ', a film of its own'}`
    else if (this.showStory) s = '[The person is looking at the story cards'
    else {
      s = `[Playhead at frame ${this.frame}, ${seconds(this.frame, this.fps)}.`
      if (this.mark) s += ` Marked ${this.mark.from} to ${this.mark.to}.`
      if (this.selectedClip) s += ` Selected clip ${this.selectedClip}.`
    }
    return s + ']\n'
  },

  /** Runs a tool and always gives an answer, never an error. */
  async runTool(name, a = {}, signal = undefined) {
    try { return await this.agentTool(String(name), a && typeof a === 'object' && !Array.isArray(a) ? a : {}, signal) }
    catch (e) { return { ...text(say(e)), failed: true } }
  },
  async agentTool(name, a, signal) {
    if (name === 'new_video') {
      if (this.agent.busy || this.storyProgress !== null || this.exportProgress !== null) throw new EditError('Montart is busy with something else; try again when it is done')
      await this.saved?.()
      await this.newStory(bool(a.tall) ?? false)
      this.agent.did('Started a new video')
      return text('A new video is open. Write its cards with write_cards.')
    }
    const done = await this.storyTool(name, a, true, signal) ?? await this.studioTool(name, a, signal)
    if (done) return done
    const p = this.project
    if (!p || !this.state) throw new EditError('no video is open in Montart')
    // What the person did a moment ago is saved first, so that the agent works on the same film.
    await this.saved()
    signal?.throwIfAborted()
    const e = this.state.edit
    switch (name) {
      case 'film': return text(await this.filmFacts(e))
      case 'words': return await this.toldWords(a, e, signal)
      case 'see': {
        const frames = list(a.frames).map(integer).filter(f => f !== null).slice(0, 8).map(f => clamp(f, 0, e.total - 1))
        if (!frames.length) throw new EditError('give the frames to look at')
        const parts = []
        for (const [f, data] of await this.pictures(e, frames, signal)) parts.push({ type: 'text', text: `Frame ${f}, ${seconds(f, e.fps)}` }, jpeg(data))
        return { parts, failed: false }
      }
      case 'edit': {
        const ops = list(a.edits)
        if (!ops.length) throw new EditError('give a list of edits')
        const label = letters(string(a.label) ?? 'Edit', 80)
        this.leaveSpecialViews()
        await this.agentEdit({ op: 'many', label, ops })
        this.agent.did(label)
        const now = this.state.edit
        return text(`Done. The film is now ${now.total} frames, ${seconds(now.total, now.fps)}. Clips: ${this.clipFacts(now)}`)
      }
      case 'undo': {
        this.leaveSpecialViews()
        // Whose step it is gets checked where it is kept, under the same lock that takes it back.
        const now = readState((await this.api.invoke('project.step', { id: p.ref.id, by: -1, onlyBy: 'agent' })).state)
        if (this.project?.ref.id !== p.ref.id) throw new EditError('another film was opened meanwhile')
        this.set({ state: now, shown: now.edit, drawTick: this.drawTick + 1 })
        this.agent.did(`Undid ${now.history[now.cursor]?.label ?? 'the last step'}`)
        await this.refresh()
        return text('Taken back.')
      }
      case 'add_sound': {
        const kind = string(a.kind) ?? ''
        if (!SOUND_KINDS.includes(kind)) throw new EditError(`kind must be one of ${SOUND_KINDS.join(', ')}`)
        this.leaveSpecialViews()
        this.agent.did(kind === 'music' ? 'Making music' : kind === 'fx' ? 'Making a sound effect' : 'Speaking a line')
        const long = number(a.seconds), db = number(a.db), who = string(a.speaker)
        const id = await this.addSound(kind, string(a.text) ?? '', { at: integer(a.at), seconds: long === null ? null : clamp(long, 0.5, 600), db: db === null ? null : clamp(db, -60, 12), speaker: who === null ? Story.george : this.speaker(who), by: 'agent', signal })
        const s = this.state?.edit.sounds.find(x => x.id === id)
        return text(`Added as ${id}, ${s?.dur ?? 0} frames long, ${Math.trunc(s?.db ?? 0)} dB.`)
      }
      case 'answer_note': {
        const id = string(a.note), reply = string(a.reply)
        if (id === null || reply === null) throw new EditError('give the note and a reply')
        p.book.reply(id, reply, 'agent')
        p.book.setStatus(id, a.fixed === true ? 'fixed' : 'working', e.base)
        this.reloadNotes()
        return text('Noted.')
      }
      case 'check': {
        this.agent.did('Checking the film')
        const found = await this.checkFilm(signal)
        return text(found.length ? found.slice(0, 80).map(x => `${x.from} to ${x.to} (${seconds(x.from, e.fps)}): ${x.text}`).join('\n') : 'All checks passed.')
      }
      case 'export_clip': return await this.exportClip(a, e, signal)
      case 'show': this.seek(whole(a, 'frame')); return text('Shown.')
      default: throw new EditError(`Montart has no tool called ${letters(name, 40)}`)
    }
  },
  /** One step of an agent: checked first so that the agent hears why it was refused, then made as any other edit. */
  async agentEdit(op) {
    const p = this.project, before = this.state
    const { edit, label } = before.edit.apply(op, 'agent')
    EditStore.checkSources(edit, p.sources)
    if (!this.edit(op, 'agent')) throw new EditError('the film cannot be edited right now')
    const now = await this.saved()
    if (this.project?.ref.id !== p.ref.id) throw new EditError('another film was opened meanwhile')
    if (!now || now.edit.rev <= before.edit.rev || !now.history.slice(-20).some(h => h.by === 'agent' && h.label === label)) throw new EditError('the edit could not be saved; call film and try again')
  },

  async toldWords(a, e, signal) {
    const src = [...new Set(e.clips.map(c => c.src))]
    if (src.every(s => !this.words[s])) {
      if (this.viewing !== e.base) throw new EditError(`the person is looking at another version; ask them to go back to version ${e.base.slice(1)}`)
      this.findWords()
      const stop = () => this.cancelWords()
      signal?.addEventListener('abort', stop, { once: true })
      try { await this.wordsDone() } finally { signal?.removeEventListener('abort', stop) }
      if (!this.words[this.viewing]) throw new EditError('no words were found. The film may have no speech, or the speech files may not have been fetched yet; the Words tab does that.')
    }
    const from = integer(a.from) ?? 0, to = integer(a.to) ?? e.total, lines = []
    let last = -1000
    for (const w of e.words(this.words)) {
      if (!(w.end > from && w.at < to)) continue
      if (w.at - last > Math.trunc(e.fps * 0.6) || !lines.length || lines.at(-1).length > 600) lines.push('')
      lines[lines.length - 1] += `${w.at}:${w.t} `
      last = w.end
    }
    if (lines.length > 1500) throw new EditError('that is a lot of words; ask for a shorter stretch with from and to')
    return text(lines.length ? 'Each word follows its first frame. A new line is a pause.\n' + lines.join('\n') : 'Nothing is said there.')
  },

  /** Frames of the edited film as JPEG in base64, at most 960 pixels a side, drawn by the same code as the player and the export. */
  async pictures(e, frames, signal) {
    const base = this.media[e.base]
    if (!base) throw new EditError('the video for this edit is missing')
    await this.hearVoices(e)
    const [{ Compositor }, { Builder }] = await Promise.all([import('./compositor.js'), import('./mix.js')])
    const k = Math.min(1, 960 / Math.max(base.size.width, base.size.height)), size = { width: Math.round(base.size.width * k / 2) * 2, height: Math.round(base.size.height * k / 2) * 2 }
    const input = { ...this.buildInput(e), size }, film = new Compositor(), out = []
    try {
      const built = await film.load({ ...input, built: await Builder.build(input) })
      for (const f of frames) {
        signal?.throwIfAborted()
        const now = {}
        try {
          for (const { slot, piece, at } of Builder.needs(built, f)) if (!built.sources[piece.src].picture) now[slot] = await this.exactFrame(built.sources[piece.src], Math.floor(at + 1e-6), e.fps, size)
          film.draw(f, now)
          // Taken at once: what WebGL has drawn is gone after a turn of the page.
          const blob = await film.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
          out.push([f, await base64(blob)])
        } finally { for (const i of Object.values(now)) i?.close?.() }
      }
      return out
    } finally { film.close() }
  },
  /** One picture of a video, exactly that frame; main keeps thumbnails only to a tenth of a second. */
  async exactFrame(m, from, fps, size) {
    const k = Math.min(1, 2 * Math.max(size.width, size.height) / Math.max(m.size.width, m.size.height)), even = x => Math.max(2, Math.round(x * k / 2) * 2), w = even(m.size.width), h = even(m.size.height)
    const { reader } = await this.api.invoke('source.open', { id: m.id, options: { from, fps, w, h } })
    try {
      const d = await this.api.invoke('source.next', { reader })
      if (!d) throw new EditError('cannot read that part of the video')
      return await createImageBitmap(new ImageData(new Uint8ClampedArray(d.buffer, d.byteOffset, d.byteLength), w, h), { premultiplyAlpha: 'none' })
    } finally { this.api.invoke('source.close', { reader }).catch(() => {}) }
  },

  speaker(n) {
    const all = this.accounts?.voices ?? [], low = n.toLowerCase(), exact = all.find(v => v.name.toLowerCase() === low || v.id === n)
    if (!exact && ['pc', 'the pc', 'pc voice', "pc's voice", "the pc's voice", 'mac', 'the mac', 'mac voice', "mac's voice", "the mac's voice"].includes(low)) return 'mac'
    if (!exact && low === 'george') return Story.george
    const v = exact ?? all.find(x => x.name.toLowerCase().startsWith(low))
    if (!v) throw new EditError(`there is no voice called ${letters(n, 40)}; story lists them`)
    return v.id
  },
  /** Edits show at once, so the window goes back to the edited film first. */
  leaveSpecialViews() {
    const base = this.state?.edit.base
    if (!base) return
    this.set({ proposalPreview: null, checking: false })
    if (this.compare !== null) throw new EditError('the person is comparing two versions; ask them to close Compare first')
    if (this.viewing !== base) throw new EditError(`the person is looking at version ${this.viewing.slice(1)}, but version ${base.slice(1)} is the one being edited; ask which one they mean`)
  },

  clipFacts(e) {
    const all = e.json.clips
    return e.placed.slice(0, 300).map(p => JSON.stringify({ ...all[p.index], at: p.at, end: p.end })).join('\n')
  },
  async filmFacts(e) {
    const p = this.project, m = this.media[e.base], db = x => Math.trunc(x)
    let s = `Film: ${p?.ref.name ?? ''}. Editing version ${e.base} of ${(p?.versions ?? []).map(v => v.id).join(', ')}. ${e.fps} frames a second, ${e.total} frames, ${seconds(e.total, e.fps)}.`
    if (m) s += ` Picture ${Math.trunc(m.size.width)} by ${Math.trunc(m.size.height)}. Sound layers: ${layersOf(m).join(', ')}${Object.keys(m.stems ?? {}).length ? '' : ' (all sound in one)'}.`
    if (this.draftStory) s += ' It was made from story cards: to change what a scene shows or says, change its card and make the film again.'
    s += `\nPlayhead ${this.frame}.` + (this.mark ? ` Marked stretch ${this.mark.from} to ${this.mark.to}.` : '')
    if (e.clips.some(c => c.id === this.selectedClip)) s += ` Selected clip ${this.selectedClip}.`
    s += `\n\nClips:\n${this.clipFacts(e)}`
    const placed = (all, say) => all.map(x => [e.anchorAt(x.clip, x.f), x]).filter(([at]) => at !== null).map(([at, x]) => say(at, x))
    const put = (head, lines) => { if (lines.length) s += `\n\n${head}\n` + lines.join('\n') }
    put('Texts:', placed(e.texts, (at, t) => `${t.id} at ${at} for ${t.dur}, ${t.style}, x ${t.x}, y ${t.y}${t.move ? `, ${t.move}` : ''}: ${t.text}`))
    put('Added media, for insert and overlay:', (this.bin ?? []).map(b => `${b.id} ${b.picture ? 'picture' : `video of ${framesAt(b, e.fps)} frames${b.hasSound ? '' : ', silent'}`}, ${Math.trunc(b.size.width)} by ${Math.trunc(b.size.height)}: ${b.label}`))
    const beats = this.beatFrames?.(e) ?? []
    if (beats.length) s += '\n\nBeats of the music, to cut on: ' + beats.slice(0, 400).join(' ')
    put('Laid over the film, the last in front:', placed(e.overlays, (at, v) => `at ${at} for ${v.dur}: ${JSON.stringify(v.json ?? v)}`))
    put('Added sounds:', placed(e.sounds, (at, t) => `${t.id} ${t.kind} at ${at} for ${t.dur}, ${db(t.db)} dB: ${t.name}`))
    if (e.clean !== null) s += `\n\nThe voice is cleaned, ${Math.trunc(e.clean * 100)} percent.`
    s += `\n\nCaptions ${e.captions.on ? `on, ${e.captions.style}` : 'off'}. Layers: ` + LAYERS.map(l => `${l} ${db(e.layers[l].db)} dB${e.layers[l].mute ? ' muted' : ''}`).join(', ') + `. Music under voice ${e.duck ? `${db(e.duck.db)} dB` : 'off'}.`
    put('Chapters:', this.chapters.map(c => [e.toEdited(e.base, Math.round(c.at * e.fps))[0], c.label]).filter(([at]) => at !== undefined).slice(0, 200).map(([at, l]) => `${at} ${l}`))
    const open = this.notes.filter(n => n.status !== 'fixed')
    s += '\n\nOpen notes' + (open.length ? ':\n' + open.slice(0, 200).map(n => {
      const end = n.end == null ? undefined : this.shown?.toEdited(n.version, Math.round(n.end * e.fps))[0], draw = n.draw ?? []
      return `${n.id} at ${this.editedFrame(n) ?? 'a part that was cut out'}${end === undefined ? '' : ` to ${end}`}${n.kind ? `, ${n.kind}` : ''}${n.action ? `, ${n.action}` : ''}${draw.length ? `, with a drawing around x ${middle(draw, 0)}, y ${middle(draw, 1)}` : ''}: ${n.text}`
        + (n.replies ?? []).map(r => `\n   ${r.by === 'agent' ? 'you' : 'person'}: ${r.text}`).join('')
    }).join('\n') : ': none.')
    if (p && this.library?.scripts) {
      const own = await this.library.script(p.ref.id)
      put('Studio scenes:', [...await this.library.scripts(p.ref.id), ...(own ? [own] : [])].slice(0, 40).map(d => `${d.id} ${d.name}${d.media ? `, made as ${d.media}` : ''}`))
    }
    if (e.locks.length) s += '\n\nSome stretches are locked; an edit that changes them is refused.'
    return s
  },

  /** Makes a sound with ElevenLabs, or takes the person's own file, and lays it over the film. Gives its id. */
  async addSound(kind, words, { file: own = null, at = null, seconds: want = null, db = null, speaker = Story.george, by = 'person', signal } = {}) {
    const p = this.project, e = this.state?.edit
    if (!p || !e || !this.canEdit) throw new EditError('open the version being edited first')
    if (this.makingSound) throw new EditError('another sound is being made; wait for it')
    if (kind === 'voice' && speaker === 'mac') throw new EditError('choose an ElevenLabs voice for this')
    words = Story.line(own === null ? words : own.split(/[\\/]/).at(-1).replace(/\.[^.]+$/, ''), 600)
    if (!words) throw new EditError('say what it should sound like')
    const start = clamp(at ?? (kind === 'music' ? 0 : this.frame), 0, e.total - 1), room = (e.total - start) / e.fps
    // Kept as a place in the picture, because the film may be edited while the sound is being made.
    const place = start === 0 ? null : e.toSource(start)
    const ops = (name, from, dur, now) => {
      // Turning the film's music down everywhere would also change a locked part, so an agent's music just starts lower then.
      const lower = by === 'agent' && now.locks.length > 0 && !now.duck
      const all = [{ op: 'sound', kind, file: name, name: letters(words, 200), at: Math.min(from, now.total - 1), dur: Math.max(1, dur), db: db ?? (kind === 'music' ? lower ? -14 : -8 : kind === 'fx' ? -6 : 0) }]
      if (kind === 'music' && !now.duck && !lower) all.push({ op: 'duck', on: true })
      return { op: 'many', label: kind === 'music' ? 'Added music' : kind === 'fx' ? 'Added a sound effect' : 'Added a voice', ops: all }
    }
    // Tried first with an empty name, so that nothing is paid for that a lock would refuse.
    const guess = Math.min(room, want ?? (kind === 'music' ? room : kind === 'fx' ? 1.5 : words.split(' ').filter(Boolean).length / 2.3))
    e.apply(ops('0'.repeat(24) + '.mp3', start, Math.trunc(guess * e.fps), e), by)
    this.makingSound = true
    try {
      const o = { signal, forAgent: by === 'agent' }
      const file = own !== null ? await this.shelf.take(own) : kind === 'music' ? await this.shelf.music(words, Math.min(room, want ?? room), o)
        : kind === 'fx' ? await this.shelf.effect(words, want ?? 1.5, o) : (await this.shelf.voice(words, speaker, o)).file
      const long = await this.shelf.seconds(file)
      await this.saved()
      const now = this.state?.edit
      if (this.project?.ref.id !== p.ref.id || !now) throw new EditError('another film was opened meanwhile')
      signal?.throwIfAborted()
      if (now.base !== e.base) throw new EditError('you changed to another version meanwhile. Make the sound again there; it costs nothing more')
      const from = place ? now.toEdited(place.src, place.f)[0] ?? start : start, last = kind === 'music' ? Math.min(room, long, want ?? long) : long
      const op = ops(file, from, Math.trunc(last * now.fps), now)
      if (by === 'agent') await this.agentEdit(op)
      else {
        now.apply(op, by)
        if (!this.canEdit) throw new EditError('open the version being edited first')
        this.edit(op, by)
        await this.saved()
      }
      return this.state?.edit.sounds.at(-1)?.id ?? ''
    } finally { this.makingSound = false }
  },

  async exportClip(a, e, signal) {
    if (this.exportProgress !== null) throw new EditError('another export is running; wait for it')
    const from = Math.max(0, whole(a, 'from')), to = Math.min(e.total, whole(a, 'to')), tall = bool(a.tall) ?? false
    if (to - from < 2) throw new EditError('that stretch is empty')
    let cut = e
    const c = string(a.captions), title = string(a.title), crop = number(a.crop)
    if (c !== null) cut = cut.apply(c === 'none' ? { op: 'captions', on: false } : { op: 'captions', on: true, style: c }).edit
    // In a tall picture the words must fit a much narrower frame.
    if (title) cut = cut.apply({ op: 'text', at: from, text: title, dur: Math.min(to - from, Math.trunc(e.fps * 3)), style: 'title', y: tall ? 0.2 : 0.18, move: 'pop' }).edit
    const place = await this.api.invoke('agent.clipPath', { film: fileName(this.project?.ref.name ?? 'Film', 'Film'), name: fileName(string(a.name) ?? 'Clip', 'Clip') })
    this.exportProgress = 0
    let made
    try {
      const { Exporter } = await import('./export.js'), tell = x => { if (this.exportProgress !== null) this.exportProgress = x }
      await this.hearVoices(cut)
      if (cut.clean !== null) await this.cleanVoices(cut)
      signal?.throwIfAborted()
      const options = { shape: 'film', side: null, codec: 'h264', fit: 'fixed' }
      let follow = null
      if (tall && crop === null) { options.fit = 'follow'; follow = await this.follow(cut, from, to, undefined, signal) }
      signal?.throwIfAborted()
      made = await Exporter.run(this.buildInput(cut), tall ? 'short' : 'youtube', { range: { from, to }, crop: clamp(crop ?? 0.5, 0, 1), path: follow, options, to: place.path, progress: tell, signal })
    } finally { this.exportProgress = null }
    this.agent.saved(place.path)
    const said = text(`Saved ${place.name} in Videos/Montart/${place.folder}, ${((to - from) / e.fps).toFixed(1)} seconds.${(made?.warnings ?? []).map(w => ` ${w}`).join('')} This is how it came out, near the start, in the middle and near the end:`)
    for (const data of await this.api.invoke('agent.clipPictures', { path: place.path, times: [0.06, 0.5, 0.92].map(k => (to - from) / e.fps * k) })) if (data) said.parts.push(jpeg(data))
    return said
  },

  // MARK: what other programs read: subtitles, chapters and the edit itself

  /** What is said, line by line, as it stands in the edited film: [{ from, to, text }] in seconds. */
  subtitles(e) {
    const plain = e.copy()
    plain.captions.on = true; plain.captions.style = 'plain'
    return plain.captionCues(this.words).map(c => ({ from: c.at / e.fps, to: c.end / e.fps, text: c.text }))
  },
  /** `kind` is srt, vtt or fcpxml. */
  async handoff(kind, e) {
    if (kind !== 'fcpxml') {
      const all = this.subtitles(e)
      if (!all.length) throw new EditError('there are no words yet; find them in the Words tab first')
      return kind === 'vtt' ? Handoff.vtt(all) : Handoff.srt(all)
    }
    return await this.api.invoke('handoff.fcpxml', {
      edit: e.json, name: this.project?.ref.name ?? 'Montart',
      sources: Object.values(this.media).map(m => ({ id: m.id, name: m.label || m.id, path: m.path, width: Math.trunc(m.size.width), height: Math.trunc(m.size.height), seconds: m.duration, sound: m.hasSound, fps: m.fps, still: !!m.picture })),
      markers: this.notes.filter(n => n.status !== 'fixed').map(n => ({ at: this.editedFrame(n), text: n.text })).filter(m => m.at !== null),
    })
  },
  async saveWords(kind) {
    const e = this.shown
    if (!e) return
    try {
      const data = await this.handoff(kind, e), to = await this.api.invoke('dialog.save', { name: `${this.project?.ref.name ?? 'Film'}.${kind}`, extensions: [kind], data })
      if (to) this.say(kind === 'fcpxml' ? "Saved. Montart's looks, captions and moving layers stay in Montart; the cuts, sounds and texts go along." : 'Subtitles saved.')
    } catch (x) { if (!stopped(x)) this.say(say(x)) }
  },
  async copyChapters() {
    const e = this.shown
    if (!e) return
    const all = Handoff.chapters(this.chapters.map(c => ({ at: e.toEdited(e.base, Math.round(c.at * e.fps))[0], label: c.label })).filter(c => c.at !== undefined).map(c => ({ at: c.at / e.fps, label: c.label })))
    try {
      await this.api.invoke('dialog.copy', { text: all })
      this.say(all.split('\n').length < 3 ? 'Copied. YouTube shows chapters only when there are at least three.' : 'Chapters copied. Paste them into the description.')
    } catch (x) { this.say(say(x)) }
  },
  /** Subtitles made elsewhere take the place of the words Montart would find. */
  async openSubtitles() {
    const p = this.project, m = this.current
    if (!p || !m) return
    try {
      const f = await this.api.invoke('dialog.openText', { extensions: ['srt', 'vtt'] })
      if (!f || this.project?.ref.id !== p.ref.id) return
      const found = Handoff.words(Handoff.subtitles(f.text)).filter(w => w.s < m.duration)
      p.store.write(`words-${m.id}`, { words: found })
      this.words = { ...this.words, [m.id]: found }
      await this.refresh()
    } catch (x) { if (!stopped(x)) this.say(say(x)) }
  },
}
