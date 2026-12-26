// Recording the screen, as the window sees it: what to record, the sheet that asks for it, and the finished recording opened
// as a film with its camera, its sound and its zooms. Main does the recording itself.
import { Toggle, h, onCleanup, region, watch } from './dom.js'
import { Clicks } from '../core/clicks.js'
import { Watchable, published, stopped } from './model.js'

export class Recorder extends Watchable {
  /** Called with { screen, camera, mac, clicks } when a recording is ready. */
  done = null
  constructor(api = globalThis.montart) {
    super()
    published(this, { on: false, saving: false, seconds: 0, trouble: null, microphone: true, macSound: false, camera: false, zooms: true, sources: null })
    this.api = api
    api?.on('record.state', s => this.set({ on: !!s.on, saving: !!s.saving, seconds: s.seconds ?? 0, trouble: s.trouble ?? null }))
    api?.on('record.done', r => this.done?.(r))
  }
  /** Looks up the screens and windows that can be recorded. Windows has no picker of its own for this. */
  async choose() {
    this.trouble = null
    try { this.sources = await this.api.invoke('record.sources') } catch (e) { this.trouble = e.message }
  }
  async start(source) {
    this.trouble = null
    const { microphone, macSound, camera, zooms } = this
    try { await this.api.invoke('record.start', { source, microphone, macSound, camera, zooms }); return true } catch (e) { this.trouble = e.message; return false }
  }
  stop() { return this.api.invoke('record.stop') }
}

export const modelExtension = {
  beginRecording() {
    this.recorder.done = r => this.openRecording(r).catch(e => { if (!stopped(e)) this.say(e) })
    this.recorder.sources = null
    this.sheet = 'record'
  },
  async openRecording({ screen, camera, mac, clicks }) {
    const before = this.project?.ref.id
    await this.open([screen])
    const e = this.shown, name = p => String(p).split(/[\\/]/).at(-1).toLowerCase(), last = this.project?.versions.at(-1)
    if (!e || this.project?.ref.id === before || !last || name(last.path ?? '') !== name(screen)) return
    if (camera) {
      const [id] = await this.take([camera])
      if (id) this.edit({ op: 'overlay', src: id, at: 0, dur: e.total, w: 0.2, x: 0.875, y: 0.82, round: 0.35, shadow: true, flip: true })
    }
    if (mac) { try { await this.addSound('fx', '', { file: mac, at: 0, db: -6 }) } catch (x) { this.say(x) } }
    const now = this.shown
    if (now) {
      let ops = []
      try { ops = Clicks.ops(Clicks.closeups(clicks ?? [], now.total / now.fps), now) } catch (x) { console.warn(x.message) }
      if (ops.length) this.edit({ op: 'many', label: 'Zoomed in on the clicks', ops })
    }
    this.seek(0)
  },
}

export function RecordSheet(model, recorder = model.recorder) {
  const close = () => { model.sheet = null }
  const box = (text, key) => { const t = Toggle(text, recorder[key], on => { recorder[key] = on }); return t }
  const go = h('button', { type: 'button', class: 'button default', onClick: () => recorder.choose() }, 'Choose and Record')
  watch(recorder, ['on', 'saving'], () => { go.disabled = recorder.on || recorder.saving })
  const pick = s => h('button', { type: 'button', class: 'plain record-source', help: s.name, onClick: async () => { if (await recorder.start(s.id)) close() } }, s.picture ? h('img', { src: s.picture, alt: '' }) : h('span', { class: 'record-blank' }), h('span', { class: 'one-line' }, s.name))
  onCleanup(() => { recorder.sources = null })
  return h('div', { class: 'sheet-inside record-sheet' }, h('div', { class: 'sheet-title' }, 'Record'),
    h('div', { class: 'dim' }, 'Choose a screen or a window. Stop with the red button in the corner. The recording stays on this PC.'),
    box('Microphone', 'microphone'), box('Sound of the PC', 'macSound'), box('Camera in the Corner', 'camera'), box('Zoom In Where You Click', 'zooms'),
    region(recorder, ['sources'], () => recorder.sources ? h('div', { class: 'record-sources scroll' }, recorder.sources.length ? recorder.sources.map(pick) : h('div', { class: 'dim' }, 'Windows shows nothing that can be recorded.')) : null),
    region(recorder, ['trouble'], () => recorder.trouble ? h('div', { class: 'yellow' }, recorder.trouble) : null),
    h('div', { class: 'row' }, h('span', { class: 'spacer' }), h('button', { type: 'button', class: 'button', onClick: close }, 'Close'), go))
}
