// Videos and pictures added to a project, to put into the film or lay over it.
import { Chip, IconButton, Picker, Slider, Toggle, clockText, contextMenu, drag, h, icon, onCleanup, scope, svg, watch } from './dom.js'
import { Beats } from '../core/beats.js'
import { framesAt } from './model.js'

// What every panel here is built with

const sameList = (a, b) => a && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
/** Keeps what the person is doing (the field they are in, where they are in it) while `change` builds the inside of `box` again. */
function keeping(box, change) {
  const was = document.activeElement, mine = box.contains(was) && was !== box
  const all = () => [...box.querySelectorAll('input, textarea, select, button')], i = mine ? all().indexOf(was) : -1
  const place = mine && was.name, spot = mine && typeof was.selectionStart === 'number' ? [was.selectionStart, was.selectionEnd] : null
  change()
  if (!mine) return
  const now = (place && all().find((e) => e.name === place)) || (i >= 0 && !place ? all()[i] : null)
  if (now?.tagName !== was.tagName) return
  now.focus({ preventScroll: true })
  if (spot) try { now.setSelectionRange(...spot) } catch {}
}
/**
 * An element whose inside is built again when one of the values `facts()` gives is another one. While a button of the
 * mouse is down in it nothing is replaced, so that a click or a drag always ends on what it began on.
 * `el.refresh()` builds it now.
 */
export function area(model, facts, build, props = { class: 'area' }) {
  const box = h('div', props)
  let now = null, last = null, pressed = false, waiting = false
  const make = () => {
    waiting = false
    keeping(box, () => {
      now?.dispose()
      now = scope(() => build(model))
      box.replaceChildren(...[now.el].flat(Infinity).filter((x) => x != null && x !== false))
    })
  }
  const check = () => {
    const list = facts()
    if (sameList(last, list)) return
    last = list
    if (pressed) waiting = true; else make()
  }
  const down = () => { pressed = true }
  // After the click itself, which comes just behind the release.
  const up = () => { if (pressed) setTimeout(() => { pressed = false; if (waiting) make() }, 0) }
  box.addEventListener('pointerdown', down)
  addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('dragend', up)
  onCleanup(() => { removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('dragend', up); now?.dispose() })
  box.refresh = () => { last = facts(); if (pressed) waiting = true; else make() }
  watch(model, '*', check)
  return box
}
/** A frame of a video, drawn as soon as it is ready. `fit` is contain or cover. */
export function Frame(model, url, t, fit = 'contain') {
  const el = h('canvas', { class: `frame-picture ${fit}`, 'aria-hidden': 'true' })
  let done = false
  const look = () => {
    if (done) return
    const image = model.thumbs.image(url, t)
    if (!image) return
    done = true
    el.width = image.naturalWidth || image.width; el.height = image.naturalHeight || image.height
    el.getContext('2d').drawImage(image, 0, 0)
    el.classList.add('ready')
  }
  watch(model, ['drawTick'], look)
  return el
}
export const Divider = () => h('hr', { class: 'divider' })
export const Dim = (...text) => h('div', { class: 'dim' }, ...text)
/** The named value with a small up and down beside it. */
const arrow = (d) => svg('svg', { viewBox: '0 0 9 6', width: 9, height: 6, 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg('path', { d }))
export function Stepper(text, value, { min = -Infinity, max = Infinity, step = 1 }, set) {
  const go = (d) => { const v = Math.max(min, Math.min(max, value + d * step)); if (v !== value) set(v) }
  const key = (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); go(d) } }
  return h('span', { class: 'stepper', onKeydown: key }, h('span', { class: 'numbers' }, text), h('span', { class: 'stepper-arrows' },
    h('button', { type: 'button', label: `Raise ${text}`, disabled: value >= max, onClick: () => go(1) }, arrow('M1.5 4.5 4.500 1.500 7.500 4.500')), h('button', { type: 'button', label: `Lower ${text}`, disabled: value <= min, onClick: () => go(-1) }, arrow('M1.500 1.500 4.500 4.500 7.500 1.500'))))
}
export function ColorPicker(name, color, set) {
  const el = h('input', { type: 'color', class: 'color-well', value: hexText(color), label: name, onChange: () => set(hexText(el.value)) })
  return h('label', { class: 'picker-row' }, h('span', {}, name), el)
}

/** A colour as #rrggbb, from such a text or from { r, g, b } between 0 and 1. */
export function hexText(c) {
  if (typeof c === 'string') return /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : '#ff6a5c'
  return `#${[c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`
}

// The model's part in this

/** The volume points of a layer that are still in the film, as { at, db } in order. */
export function pointsOf(edit, layer) {
  return edit.points.filter((p) => p.layer === layer).flatMap((p) => { const at = edit.anchorAt(p.clip, p.f); return at == null ? [] : [{ at, db: p.db }] }).sort((a, b) => a.at - b.at)
}
const SHAPES = [['spot', 'Spotlight', 'sun.max'], ['arrow', 'Arrow', 'arrow.right'], ['ring', 'Circle', 'circle'], ['box', 'Box', 'rectangle'], ['blur', 'Blur', 'drop'], ['pixel', 'Pixels', 'squareshape.split.3x3']]
const FILMS = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg', 'mts', 'm2ts', '3gp']
const PICTURES = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif']
export const SOUNDS = ['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'oga', 'opus', 'wma']
const ending = (path) => /\.([^.\\/]+)$/.exec(path)?.[1].toLowerCase() ?? ''
export const isPicture = (path) => PICTURES.includes(ending(path))
export const isSound = (path) => SOUNDS.includes(ending(path))

/** The loudest sample of each hundredth of a second, both sides heard as one. */
export function peaksOfSamples({ l, r }, rate = 48000) {
  const n = rate / 100, out = new Float32Array(Math.floor(l.length / n))
  for (let i = 0; i < out.length; i++) {
    let top = 0
    for (let k = i * n; k < (i + 1) * n; k++) top = Math.max(top, Math.abs(l[k] + (r?.[k] ?? l[k])) / 2)
    out[i] = Math.min(1, top)
  }
  return out
}

/** What the media of a project adds to the Model; app.js puts it there. */
export const modelExtension = {
  get bin() { return this.project?.bin ?? [] },
  get chosenOverlay() { return this.shown?.overlays.find((o) => o.id === this.selectedOverlay) ?? null },

  /** Takes in files dropped on or chosen for the open film: media to the bin, sounds over the film. Gives the ids of the new media. */
  async take(files) {
    const p = this.project, ids = []
    if (!p) return ids
    for (const file of files) {
      const path = this.pathOf(file)
      if (!path) continue
      try {
        if (isSound(path)) { await this.addSound('music', '', { file: path }); continue }
        const m = { stems: {}, hasSound: true, picture: null, ...await this.api.invoke('project.addMedia', { id: p.ref.id, path }) }
        if (this.project?.ref.id !== p.ref.id) return ids
        if (!this.bin.some((b) => b.id === m.id)) this.changeProject({ bin: [...this.bin, m] })
        ids.push(m.id)
        if (m.hasSound && this.peaks[`${m.id}/voice`] == null) this.hear(m)
      } catch (error) { if (error.name !== 'AbortError') this.say(`${path.split(/[\\/]/).at(-1)}: ${error.message}`) }
    }
    if (ids.length) this.set({ tab: 'media', side: true, drawTick: this.drawTick + 1 })
    return ids
  },
  async hear(m) {
    const id = this.project?.ref.id, found = await this.peaksOf(m.id, 'voice')
    if (this.project?.ref.id === id) this.set({ peaks: { ...this.peaks, [`${m.id}/voice`]: found }, drawTick: this.drawTick + 1 })
  },
  async chooseMedia() {
    try {
      const paths = await this.api.invoke('dialog.open', { title: 'Choose videos, pictures or sounds for this film.', extensions: [...FILMS, ...PICTURES, ...SOUNDS], multiple: true })
      if (paths?.length) await this.take(paths)
    } catch (error) { this.say(error) }
  },
  uses(id) { const e = this.shown; return !!e && (e.clips.some((c) => c.src === id) || e.overlays.some((o) => o.src === id)) },
  async dropMedia(id) {
    const p = this.project
    if (!p) return
    // Undo may still need it, so only media no step ever used can go. The part that keeps the history looks.
    try {
      await this.saved()
      await this.api.invoke('project.removeMedia', { id: p.ref.id, media: id })
      if (this.project?.ref.id === p.ref.id) this.changeProject({ bin: this.bin.filter((m) => m.id !== id) })
    } catch (error) { this.say(error) }
  },

  /** How long a piece runs when it is first used: a picture four seconds, a video all of it. */
  firstLength(m) { return m.picture != null ? Math.trunc(4 * this.fps) : framesAt(m, this.fps) },
  /** Puts media into the film itself; everything after it moves on. */
  insertMedia(id, at = null) {
    const m = this.media[id]
    if (!m) return
    const f = at ?? (this.frame >= this.total - 1 ? this.total : this.frame)
    if (this.edit({ op: 'insert', at: f, src: id, in: 0, out: this.firstLength(m) })) this.seek(f)
  },
  /** Lays media over the film from the playhead on. */
  layMedia(id, at = null) {
    const m = this.media[id], film = this.current
    if (!m || !film) return
    const f = Math.max(0, Math.min(this.total - 1, at ?? this.frame)), tall = m.size.width / Math.max(1, m.size.height) < film.size.width / Math.max(1, film.size.height) * 0.9
    const o = { op: 'overlay', kind: 'media', src: id, at: f, dur: Math.max(1, Math.min(this.firstLength(m), this.total - f)), w: 1 }
    // A logo or a phone picture starts small; one of the film's own shape covers it, as a cutaway does.
    if (tall || m.size.width < film.size.width * 0.5) Object.assign(o, { w: 0.32, round: 0.12, shadow: m.picture == null }); else o.h = 1
    if (this.edit(o)) this.selectedOverlay = this.shown?.overlays.at(-1)?.id ?? null
  },
  addShape(kind) {
    if (this.edit({ op: 'overlay', kind, at: this.frame, dur: Math.max(1, Math.min(Math.trunc(3 * this.fps), this.total - this.frame)), move: 'fade' })) this.selectedOverlay = this.shown?.overlays.at(-1)?.id ?? null
  },
  /** `fields` is an object, or a list of [name, value]. */
  change(id, fields) { return this.edit({ op: 'overlay', id, ...(Array.isArray(fields) ? Object.fromEntries(fields) : fields) }) },
  freeze() { this.edit({ op: 'freeze', at: this.frame, dur: Math.trunc(2 * this.fps) }) },
  title(v) { return v.src != null ? this.media[v.src]?.label ?? v.src : SHAPES.find((s) => s[0] === v.kind)?.[1] ?? v.kind },

  /** The film's frames on which the beat of its added music falls. Listens once for each piece, in the background. */
  beatFrames(e) {
    const out = []
    for (const s of e.sounds) {
      if (s.kind !== 'music') continue
      const list = this.beats[s.file]
      if (!list) {
        this.beats[s.file] = []
        this.api.invoke('eleven.samples', { file: s.file }).then((found) => { this.beats[s.file] = Beats.find(peaksOfSamples(found)); this.redraw() }).catch((error) => console.warn(error.message))
        continue
      }
      const at = e.anchorAt(s.clip, s.f)
      if (at == null) continue
      for (const t of list) { const f = Math.round(t * e.fps); if (f < s.dur && at + f < e.total) out.push(at + f) }
    }
    return out.sort((a, b) => a - b)
  },
}

// The Media tab

const editing = (m) => [m.shown, m.canEdit]
/** Nothing in it can be pressed while the film may not be edited. */
export const locked = (model, el) => { watch(model, '*', () => { const off = !model.canEdit; if (el.inert !== off) { el.inert = off; el.classList.toggle('off', off) } }); return el }

export function MediaPanel(model) {
  return h('div', { class: 'tab-scroll' }, locked(model, h('div', { class: 'tab-inside media-panel' },
    area(model, () => [...editing(model), model.selectedOverlay, model.media], () => { const v = model.chosenOverlay; return v ? [OverlayControls(model, v), Divider()] : [] }),
    h('div', { class: 'line' }, h('b', {}, 'Media'), h('span', { class: 'spacer' }),
      Chip('Animate', () => model.newScript(model.project?.ref.id), { help: 'Make a title, chart, 3D object or animation for this film' }),
      Chip('Add', () => model.chooseMedia(), { on: true, symbol: 'plus' })),
    area(model, () => [model.bin], () => model.bin.length
      ? h('div', { class: 'media-grid' }, model.bin.map((m) => MediaTile(model, m)))
      : h('button', { type: 'button', class: 'media-empty', onClick: () => model.chooseMedia() }, icon('photo.on.rectangle.angled', 26), h('span', {}, 'Drop videos, pictures or sounds here'))),
    Divider(),
    h('b', {}, 'Point Something Out'),
    h('div', { class: 'shape-grid' }, SHAPES.map(([kind, name, symbol]) => Chip(name, () => model.addShape(kind), { on: true, symbol }))),
    area(model, () => [...editing(model), model.selectedOverlay, model.media], () => {
      const e = model.shown
      if (!e?.overlays.length) return []
      return [Divider(), h('b', {}, 'Over the Film'), h('div', { class: 'over-list' }, e.overlays.toReversed().map((v) => {
        const at = e.anchorAt(v.clip, v.f)
        return h('div', { class: 'line tight' },
          at != null && Chip(clockText(at / e.fps), () => { model.seek(at); model.selectedOverlay = v.id }, { height: 24 }),
          h('button', { type: 'button', class: ['over-name', 'one-line', model.selectedOverlay === v.id && 'coral'], onClick: () => { model.selectedOverlay = v.id } }, model.title(v)),
          IconButton('xmark', 'Remove this overlay', () => model.change(v.id, { remove: true })))
      }))]
    }))))
}

export function MediaTile(model, item) {
  const picture = h('div', { class: 'media-picture', draggable: true, onDragstart: (e) => { e.dataTransfer.setData('text/plain', `montart-media:${item.id}`); e.dataTransfer.effectAllowed = 'copy' } },
    Frame(model, item.url, Math.min(1, item.duration / 3)),
    item.picture == null && h('span', { class: 'media-length numbers' }, clockText(item.duration)))
  let script = null
  // Which animation it was made from is asked before the menu, so that the menu is whole when it opens.
  picture.addEventListener('pointerenter', async () => { try { script = (await model.library?.scripts?.(model.project?.ref.id) ?? []).find((d) => d.media === item.id) ?? null } catch { script = null } })
  contextMenu(picture, () => [script && { label: 'Change This Animation', run: () => model.openScript(script) }, { label: 'Remove From This Project', run: () => model.dropMedia(item.id) }])
  return h('div', { class: 'media-tile' }, picture, h('div', { class: 'media-name dim one-line', help: item.label }, middle(item.label)),
    h('div', { class: 'line tight' },
      Chip('Insert', () => model.insertMedia(item.id), { on: true, height: 24, help: 'Into the film at the playhead' }),
      Chip('Lay Over', () => model.layMedia(item.id), { on: true, height: 24, help: 'Over the film from the playhead' })))
}
/** A long name loses its middle, so that its ending can still be read. */
const middle = (s) => s.length <= 22 ? s : `${s.slice(0, 12).trimEnd()}\u2026${s.slice(-9).trimStart()}`

/** Everything about the chosen overlay. */
export function OverlayControls(model, item) {
  const media = item.kind === 'media', soft = item.kind === 'blur' || item.kind === 'pixel', source = item.src != null ? model.media[item.src] : null
  const set = (k, v) => model.change(item.id, { [k]: v })
  const slider = (name, key, min, max, now, make = (v) => v) => h('div', { class: 'named-slider' }, h('span', { class: 'dim' }, name),
    Slider({ min, max, value: Math.min(max, Math.max(min, now)), label: name, onChange: (v) => set(key, make(Math.round(v * 1000) / 1000)) }))
  const { key } = item
  return h('div', { class: 'overlay-controls' },
    h('div', { class: 'line' }, h('b', { class: 'one-line' }, model.title(item)), h('span', { class: 'spacer' }),
      IconButton('square.3.layers.3d.top.filled', 'Bring to the front', () => set('front', true)),
      IconButton('trash', 'Remove (Delete)', () => { set('remove', true); model.selectedOverlay = null }),
      IconButton('xmark', 'Done', () => { model.selectedOverlay = null })),
    media && h('div', { class: 'place-grid' }, OverlayControls.places.map((p) => Chip(p.name, () => model.change(item.id, { x: p.x, y: p.y, w: p.w, h: p.h ?? null, round: p.h == null ? Math.max(item.round, 0.12) : 0 }), { on: true, height: 26 }))),
    slider('Size', 'w', 0.03, 1.5, item.w),
    !['spot', 'ring', 'arrow'].includes(item.kind) && slider('Corners', 'round', 0, 1, item.round),
    media ? slider('Opacity', 'opacity', 0, 1, item.opacity)
      : slider(item.kind === 'spot' ? 'Darkness' : soft ? 'Strength' : 'Line', 'amount', 0, 1, item.amount ?? (item.kind === 'spot' ? 0.65 : soft ? 0.6 : 0.35)),
    slider('Turn', 'angle', -180, 180, item.angle),
    Picker('Comes In', [['', 'At Once'], ['fade', 'Fade'], ['pop', 'Pop'], ['rise', 'Rise'], ['left', 'From Left'], ['right', 'From Right']], item.move ?? '', (v) => set('move', v || null)),
    media && [
      Picker('Mix', [['', 'Normal'], ['screen', 'Screen'], ['multiply', 'Multiply'], ['overlay', 'Overlay'], ['soft', 'Soft Light'], ['add', 'Add']], item.blend ?? '', (v) => set('blend', v || null)),
      Toggle('Shadow', item.shadow, (on) => set('shadow', on)),
      Toggle('Cut Out the Person', item.person, (on) => set('person', on)),
      Toggle('Remove Green Screen', key != null, (on) => set('key', on ? { color: '#00b140', range: 0.4 } : null)),
      key != null && [ColorPicker('Screen Colour', key.color, (c) => set('key', { color: c, range: key.range })), slider('How Much', 'key', 0.02, 1, key.range, (v) => ({ color: key.color, range: v }))],
      source && source.picture == null && source.hasSound === true && [Toggle('Its Own Sound', item.db != null, (on) => set('db', on ? 0 : null)), item.db != null && slider('Volume', 'db', -40, 12, item.db)],
    ],
    ['box', 'ring', 'arrow'].includes(item.kind) && ColorPicker('Colour', item.color ?? '#ff6a5c', (c) => set('color', c)),
    Chip(item.to == null ? 'Move Slowly to Another Place' : 'Stop Moving', () => set('to', item.to == null ? { x: item.x, y: item.y, w: Math.min(4, item.w * 1.12) } : null), { on: true, class: 'hug' }),
    item.to != null && Dim('Go to its end and drag it there.'))
}
OverlayControls.places = [{ name: 'Full', x: 0.5, y: 0.5, w: 1, h: 1 }, { name: 'Top Left', x: 0.17, y: 0.2, w: 0.28 }, { name: 'Top Right', x: 0.83, y: 0.2, w: 0.28 },
  { name: 'Bottom Left', x: 0.17, y: 0.8, w: 0.28 }, { name: 'Bottom Right', x: 0.83, y: 0.8, w: 0.28 }, { name: 'Left Half', x: 0.25, y: 0.5, w: 0.5, h: 1 }, { name: 'Right Half', x: 0.75, y: 0.5, w: 0.5, h: 1 }]

/** Where an overlay is at a frame of its own time, by its centre from the top left. The same numbers as Painter.box. */
export function overlayBox(v, i, media, size) {
  const k = Math.min(1, Math.max(0, i / Math.max(1, v.dur - 1))), e = k * k * (3 - 2 * k), mix = (n) => v[n] + ((v.to?.[n] ?? v[n]) - v[n]) * e, w = mix('w')
  const width = w * size.width
  const height = v.h != null ? v.h * size.height * (v.w > 0 ? w / v.w : 1) : media ? width * media.height / Math.max(1, media.width) : width * 0.35
  return { midX: mix('x') * size.width, midY: mix('y') * size.height, width, height }
}
/** What a drag on the picture changes. `by` is in points of the picture, `grow` how much larger it became. */
export function movedOverlay(v, i, size, by, grow) {
  const dx = by.x / size.width, dy = by.y / size.height, keep = (x) => Math.round(Math.min(2, Math.max(-1, x)) * 10000) / 10000, part = (x) => Math.min(4, Math.max(0.01, x))
  // Past the middle of a slow move it is the end place that is being set.
  if (v.to && i > Math.trunc(v.dur / 2)) return { to: { x: keep(v.to.x + dx), y: keep(v.to.y + dy), w: part(v.to.w * grow) } }
  return { x: keep(v.x + dx), y: keep(v.y + dy), ...(grow !== 1 ? { w: part(v.w * grow), ...(v.h != null ? { h: part(v.h * grow) } : {}) } : {}) }
}

/** On the picture: drag an overlay to move it, its corner to size it. It follows the playhead by itself and fills its parent. */
export function OverlayHandles(model) {
  const el = h('div', { class: 'overlay-handles' }), kept = new Map()
  let moving = null   // { id, by, grow }
  const size = () => ({ width: el.clientWidth, height: el.clientHeight })
  const now = (id) => { const e = model.shown, v = e?.overlays.find((o) => o.id === id), at = v && e.anchorAt(v.clip, v.f); return at == null ? null : { v, i: model.frame - at } }
  const flat = ({ v, i }) => overlayBox(v, i, v.src != null ? model.media[v.src]?.size : null, size())
  const finish = (id) => {
    const d = moving, n = now(id)
    moving = null
    if (d && n) model.change(id, movedOverlay(n.v, n.i, size(), d.by, d.grow))
    paint()
  }
  function make(id) {
    const corner = h('span', { class: 'overlay-corner', label: 'Size' }), one = h('div', { class: 'overlay-handle' }, corner)
    let from = 0, middle = null
    corner.addEventListener('click', (e) => e.stopPropagation())
    // The corner first, so that its press is not also a move.
    drag(corner, {
      start: ({ event }) => { event.stopPropagation(); const n = now(id); if (!n) return false; const b = flat(n), r = el.getBoundingClientRect(); middle = { x: r.left + b.midX, y: r.top + b.midY }; from = Math.hypot(event.clientX - middle.x, event.clientY - middle.y) },
      least: 1,
      move: ({ event }) => { moving = { id, by: { x: 0, y: 0 }, grow: Math.max(0.05, Math.min(20, Math.hypot(event.clientX - middle.x, event.clientY - middle.y) / Math.max(4, from))) }; paint() },
      end: () => finish(id),
    })
    let moved = false
    drag(one, {
      start: () => { moved = false }, least: 3,
      move: ({ dx, dy }) => { moved = true; moving = { id, by: { x: dx, y: dy }, grow: 1 }; model.selectedOverlay = id; paint() },
      end: () => finish(id),
    })
    one.addEventListener('click', () => { if (!moved) model.set({ selectedOverlay: id, tab: 'media' }) })
    kept.set(id, one)
    return one
  }
  function paint() {
    const e = model.shown, seen = new Set()
    if (e && el.clientWidth) for (const v of e.overlays) {
      const n = now(v.id)
      if (!n || n.i < 0 || n.i >= v.dur) continue
      seen.add(v.id)
      const one = kept.get(v.id) ?? make(v.id), b = flat(n), mine = moving?.id === v.id ? moving : null, grow = mine?.grow ?? 1
      const w = Math.max(12, b.width * grow), t = Math.max(12, b.height * grow)
      Object.assign(one.style, { width: `${w}px`, height: `${t}px`, left: `${b.midX + (mine?.by.x ?? 0) - w / 2}px`, top: `${b.midY + (mine?.by.y ?? 0) - t / 2}px`, transform: `rotate(${v.angle}deg)`, zIndex: seen.size })
      one.classList.toggle('on', model.selectedOverlay === v.id)
      if (one.parentNode !== el) el.append(one)
    }
    for (const [id, one] of kept) if (!seen.has(id)) { one.remove(); kept.delete(id) }
  }
  const room = new ResizeObserver(paint)
  room.observe(el); onCleanup(() => room.disconnect())
  watch(model, ['shown', 'selectedOverlay', 'project'], paint)
  watch(model.clock, ['frame'], paint)
  return el
}
