// The Model's ways into main that belong to no single view: kept drafts, clean voices and films made in the Studio.
import { framesAt, stopped } from './model.js'
import { ScriptDraft } from './studio.js'
import { StoryDraft } from './storyView.js'

/** Drafts and media kept by main. Same names as Library.swift. */
export function libraryOf(api) {
  const ask = (name, args) => api.invoke(`project.${name}`, args)
  const script = d => d ? ScriptDraft.read(d.id, d) : null, story = d => d ? StoryDraft.read(d) : null
  // A plain copy crosses the bridge, whatever the draft is made of; saves go out in the order they were asked for.
  let saving = Promise.resolve()
  const keep = (name, draft) => { const d = structuredClone({ ...(draft.json ?? draft), id: draft.id }), next = saving.then(() => ask(name, { draft: d })); saving = next.catch(() => {}); return next }
  return {
    drafts: async () => (await ask('drafts')).stories.map(story).filter(Boolean),
    story: async id => story(await ask('story', { id })),
    script: async id => script(await ask('script', { id })),
    scripts: async (home = null) => (await ask('scripts', { home })).map(script).filter(Boolean),
    saveStory: d => keep('saveStory', d), saveScript: d => keep('saveScript', d),
    picture: (id, p) => ask('picture', { id, name: p.name ?? p }), filmPath: (id, ending = 'mp4') => ask('filmPath', { id, ending }),
  }
}

/** Cleaner.swift's part of the Model. Main makes and keeps the clean voices; `cleanMade` says which are there. */
export const cleanerExtension = {
  /** The videos in the film that have a voice, by source: what is cleaned. */
  voices(e) { return [...new Set(e.clips.filter(c => c.hold == null).map(c => c.src))].sort().filter(s => { const m = this.media[s]; return m && (m.hasSound || m.stems.voice) }) },
  cleanFiles(e) {
    if (e.clean == null) return {}
    const id = this.project?.ref.id
    return Object.fromEntries(this.voices(e).map(v => [v, this.cleanMade?.[`${id}/${v}@${e.clean}`]]).filter(x => x[1]))
  },
  /** Makes whatever clean voice the film still needs. True if something new can be heard. */
  async cleanVoices(e) {
    const amount = e.clean, id = this.project?.ref.id
    if (amount == null || !id) return false
    const made = this.cleanMade ??= {}, left = this.voices(e).filter(v => !made[`${id}/${v}@${amount}`])
    if (!left.length) return false
    const there = await this.api.invoke('media.cleaned', { ids: left, amount })
    for (const [v, url] of Object.entries(there)) made[`${id}/${v}@${amount}`] = url
    const missing = left.filter(v => !there[v])
    if (!missing.length) return true
    this.cleaning = true
    try { for (const v of missing) made[`${id}/${v}@${amount}`] = (await this.api.invoke('media.clean', { id: v, amount })).url } finally { this.cleaning = false }
    return true
  },
  setClean(amount) { this.edit({ op: 'clean', amount }) },
}

/** Studio.swift's part of the Model. */
export const studioExtension = {
  newScript(home = null) { const d = new ScriptDraft(); d.home = home ?? null; this.openScript(d) },
  openScript(d) {
    this.pause()
    this.showStory = false
    if (d.home == null && this.project?.ref.id !== d.id) { this.closeProject(); this.draftStory = null; this.resetStory(); this.agent?.open(d.id) }
    this.studio.open(d)
    this.showStudio = true
  },
  leaveStudio() {
    this.studio.stop()
    this.showStudio = false
    if (!this.project) { this.studio.close(); this.agent?.open(null) }
  },
  attemptStudio(body) { return Promise.resolve().then(body).catch(e => { if (!stopped(e)) this.say(e) }) },
  async openMade(d, path) {
    if (await this.openFilm(d.id, d.name, path, null, () => this.studio.draft?.id === d.id)) this.set({ showStudio: false, tab: 'helper' })
  },
  async placeMade(d, path, p, place, at) {
    const id = p.ref.id
    // Made again, it takes the place of the one before it wherever that is used, as long as it is not shorter.
    const old = d.media != null ? this.bin.find(b => b.id === d.media) : null
    if (old) {
      const made = await this.api.invoke('project.addMedia', { id, path })
      const drop = () => made.id === old.id ? null : this.api.invoke('project.removeMedia', { id, media: made.id })
      if (framesAt(made, this.fps) >= framesAt(old, this.fps)) {
        await drop()
        const now = { ...old, ...await this.api.invoke('project.replaceMedia', { id, media: old.id, path, name: d.name }) }
        if (this.project?.ref.id !== id) return old.id
        // The address stays the same, so a mark on it makes everything read the new film.
        now.url = `${now.url.split('?')[0]}?made=${Date.now()}`
        const { [`${old.id}/voice`]: _, ...peaks } = this.peaks
        this.changeProject({ bin: this.bin.map(b => b.id === old.id ? now : b) })
        this.peaks = peaks
        this.thumbs.clear()
        if (now.hasSound) this.hear(now)
        await this.refresh()
        return old.id
      }
      if (this.uses(old.id)) this.say('The new one is shorter, so it was added beside the old one.')
    }
    const m = { stems: {}, hasSound: true, picture: null, ...await this.api.invoke('project.addMedia', { id, path }), label: d.name }
    await this.api.invoke('project.renameMedia', { id, media: m.id, name: d.name })
    if (this.project?.ref.id !== id) return m.id
    if (!this.bin.some(b => b.id === m.id)) this.changeProject({ bin: [...this.bin, m] })
    if (m.hasSound) this.hear(m)
    if (place === 'insert') this.insertMedia(m.id, at); else if (place === 'over') this.layMedia(m.id, at)
    this.redraw()
    return m.id
  },
}

export const filmExtension = {
  /** Opens a film Montart has just made, as a new project or a new version of its own. False when the person went on to something else (`here`). */
  async openFilm(id, name, path, words, here = () => true) {
    const ref = await this.api.invoke('project.openFilm', { id, name, path, words })
    await this.listProjects()
    if (!here()) { this.say(`${name} is ready.`); return false }
    await this.select(ref)
    const p = this.project, last = p?.versions.at(-1)
    if (p?.ref.id === id && last) {
      // Nothing of the person's is dropped: with edits of theirs, the new version only opens beside them.
      if (this.state && !this.state.edit.isEdited && this.state.edit.base !== last.id) await this.rebase(last.id)
      this.view(last.id)
    }
    this.set({ showStory: false, tab: 'helper' })
    return true
  },
}
