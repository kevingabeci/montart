// The logo, mascot and opening, drawn by Rive from montart.riv. Views ask for `BrandView` or
// `OpeningView`; nothing else knows how they are drawn. Nothing is ever fetched from a network.
import { h, onCleanup, reduceMotion } from './dom.js'

const local = path => new URL(path, import.meta.url).href
let art = null, ready = false
/** The artwork, read once. Null when it is missing. */
export function data() {
  return art ??= (async () => {
    try {
      const answer = await fetch(local('../../assets/montart.riv'))
      return answer.ok ? await answer.arrayBuffer() : null
    } catch { return null }
  })()
}
function runtime() {
  const rive = globalThis.rive
  if (!rive) return null
  if (!ready) {
    ready = true
    rive.RuntimeLoader.setWasmUrl(local('../../node_modules/@rive-app/canvas/rive.wasm'))
    rive.RuntimeLoader.setWasmFallbackUrl(local('../../node_modules/@rive-app/canvas/rive_fallback.wasm'))
  }
  return rive
}

/** One running copy of an artboard with its view model. `BrandRive.make` gives null when it cannot be drawn. */
export class BrandRive {
  static async make(canvas, artboard, fit, before = () => {}, buffer = undefined) {
    const rive = runtime(), bytes = buffer === undefined ? await data() : buffer
    if (!rive || !bytes) return null
    const file = await new Promise(done => {
      const f = new rive.RiveFile({ buffer: bytes, enableRiveAssetCDN: false, onLoad: () => done(f), onLoadError: () => done(null) })
      f.init().catch(() => done(null))
    })
    if (!file) return null
    const self = new BrandRive()
    const loaded = await new Promise(done => {
      self.player = new rive.Rive({ riveFile: file, canvas, artboard, stateMachine: 'Montart', autoplay: false, autoBind: true, enableRiveAssetCDN: false,
        layout: new rive.Layout({ fit: fit === 'cover' ? rive.Fit.Cover : rive.Fit.Contain, alignment: rive.Alignment.Center }), onLoad: () => done(true), onLoadError: () => done(false) })
    }).catch(() => false)
    self.values = loaded ? self.player.viewModelInstance : null
    if (!self.values) { self.close(); return null }
    before(self)   // set before the state machine starts
    self.player.resizeDrawingSurfaceToCanvas()
    self.player.play()
    return self
  }
  set(name, v) {
    if (typeof v === 'boolean') { const p = this.values?.boolean(name); if (p) p.value = v } else { const p = this.values?.number(name); if (p) p.value = Math.min(1, Math.max(-1, v)) }
  }
  fire(name) { this.values?.trigger(name)?.trigger() }
  close() { try { this.player?.cleanup() } catch {} this.player = null; this.values = null }
}

/**
 * The bird, or with `mascot: false` the plain M. Kept off the film and the timeline while someone works.
 * `el.show({ busy, look: { x, y }, hungry, sleepy })` changes it; `el.wave()`, `el.cheer()` and `el.gulp()` play once.
 */
export function BrandView({ size, mascot, busy = false, hungry = false, sleepy = false, awake = true, cheer = 0, wave = 0 }) {
  const canvas = h('canvas', { 'aria-hidden': 'true' }), el = h('div', { class: 'brand-view', role: 'img', style: { width: size, height: size * 10 / 8 } }, canvas)
  const now = { busy, hungry, sleepy, look: { x: 0, y: 0 } }, due = []
  let rive = null, gone = false, first = 0
  const name = () => el.setAttribute('aria-label', now.busy ? 'Working' : 'Montart')
  const fire = n => { if (rive && performance.now() - first > 250) rive.fire(n); else due.push(n) }
  el.show = v => {
    Object.assign(now, v); name()
    for (const k of ['busy', 'hungry', 'sleepy']) if (k in v) rive?.set(k, !!v[k])
    if (v.look) { rive?.set('lookX', v.look.x); rive?.set('lookY', v.look.y) }
  }
  el.wave = () => fire('wave'); el.cheer = () => fire('cheer'); el.gulp = () => fire('gulp')
  if (cheer) el.cheer(); else if (wave) el.wave()
  name()
  const fit = new ResizeObserver(() => { if (canvas.clientWidth) rive?.player?.resizeDrawingSurfaceToCanvas() })
  requestAnimationFrame(async () => {
    if (gone) return
    const made = await BrandRive.make(canvas, 'Bird', 'contain', r => { r.set('bird', mascot); r.set('busy', now.busy); r.set('hungry', now.hungry); r.set('awake', awake && mascot) }).catch(e => { console.error(e); return null })
    if (gone) { made?.close(); return }
    rive = made; first = performance.now()
    if (!rive) return
    fit.observe(canvas)
    el.show({ sleepy: now.sleepy, look: now.look })
    // A trigger sent before the first drawn frame would be lost.
    setTimeout(() => { if (!gone) for (const n of due.splice(0)) rive?.fire(n) }, 260)
  })
  onCleanup(() => { gone = true; fit.disconnect(); rive?.close(); rive = null })
  return el
}

/**
 * The opening, laid over the real window: a ball lands and becomes the M, the M wakes up
 * as the bird, and the camera flies in through its open beak.
 */
export function OpeningView({ quick, done }) {
  const canvas = h('canvas'), el = h('div', { class: 'opening dark', 'aria-hidden': 'true', onClick: () => end() }, canvas)
  let rive = null, over = false, timer = 0
  const end = () => { if (over) return; over = true; done() }
  // Any key skips; keys with Ctrl still reach the menus.
  const key = e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopImmediatePropagation(); end() }
  addEventListener('keydown', key, true)
  const size = new ResizeObserver(() => rive?.player?.resizeDrawingSurfaceToCanvas())
  requestAnimationFrame(async () => {
    const made = over ? null : await BrandRive.make(canvas, 'Opening', 'cover', r => r.set('quick', quick)).catch(e => { console.error(e); return null })
    if (over) { made?.close(); return }
    rive = made
    if (!rive) { end(); return }
    size.observe(canvas)
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('dark')))
    timer = setTimeout(end, quick ? 2900 : 6800)
  })
  onCleanup(() => { over = true; clearTimeout(timer); removeEventListener('keydown', key, true); size.disconnect(); rive?.close(); rive = null })
  return el
}
/** Which opening this start gets: null for none with Reduce Motion, false for the long one, only the first time, then true for the short one. */
OpeningView.next = (store = localStorage, still = reduceMotion(), available = !!globalThis.rive) => {
  if (still || !available) return null
  const seen = store.getItem('openingSeen') === 'true'
  store.setItem('openingSeen', 'true')
  return seen
}
