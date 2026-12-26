// The big picture: the video, drawings over it, added text handles and the two compare layouts.
import { Chip, IconButton, MenuButton, Picker, Segmented, Slider, clockText, drag, h, icon, onCleanup, openPopover, region, svg, trimmed, watch } from './dom.js'
import { TEXT_LOOKS } from '../core/words.js'
import { BrandView } from './brand.js'
import { Overlay } from './overlay.js'
import { OverlayHandles } from './mediaBin.js'
import { EffectsPopover } from './helperPanel.js'

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))

export function StageView(model, clock = model.clock) {
  const inner = h('div', { class: 'stage-picture' }), el = h('div', { class: 'stage' }, inner)
  const fit = () => {
    const size = model.current?.size ?? { width: 16, height: 9 }, columns = model.compare !== null && !model.wipe ? 2 : 1
    const aspect = size.width / Math.max(1, size.height) * columns, width = Math.max(1, Math.min(el.clientWidth, el.clientHeight * aspect))
    inner.style.width = `${width}px`; inner.style.height = `${width / aspect}px`
  }
  const room = new ResizeObserver(fit)
  room.observe(el); onCleanup(() => room.disconnect())
  watch(model, ['project', 'viewing', 'compare', 'wipe'], fit)
  inner.append(region(model, ['compare', 'wipe', 'viewing'], () => model.compare !== null ? Compared(model) : Film(model, clock)))
  return el
}
const label = text => h('div', { class: 'stage-label' }, text)
const version = id => label(`Version ${id.slice(1)}`)
const picture = el => h('div', { class: 'stage-film' }, el)

function Compared(model) {
  const now = model.player?.canvas, other = model.other.video, against = model.compare
  if (!model.wipe) return h('div', { class: 'side-by-side' }, h('div', {}, picture(other), version(against)), h('div', {}, picture(now), version(model.viewing)))
  const over = picture(other), line = h('div', { class: 'wipe-line' })
  const el = h('div', { class: 'wiped' }, picture(now), over, line, version(against), version(model.viewing))
  watch(model, ['wipeAt'], () => { over.style.clipPath = `inset(0 ${(1 - model.wipeAt) * 100}% 0 0)`; line.style.left = `calc(${model.wipeAt * 100}% - 1px)` })
  return drag(el, { move: p => { model.wipeAt = clamp(p.x / p.width) } })
}

function Film(model, clock) {
  const film = h('div', { class: 'stage-press' })
  const place = () => { const c = model.player?.canvas; if (c && c.parentNode !== film) film.replaceChildren(c) }
  place()
  // Two quick clicks make it large; the first of them has played and the second has stopped it again.
  const el = h('div', { class: 'film', onClick: e => { if (inTools(e)) return; if (model.tool === null) model.toggle() }, onDoubleClick: e => { if (!inTools(e)) model.toggleFullScreen() } },
    film, DrawingLayer(model, clock),
    region(model, ['tab', 'playing', 'state', 'checking', 'compare', 'proposalPreview', 'viewing'], () => model.canEdit && model.tab === 'text' && !model.playing ? TextHandles(model, clock) : null),
    when(model, ['tab', 'playing', 'composing', 'state', 'checking', 'proposalPreview', 'viewing', 'selectedOverlay'], () => model.canEdit && !model.playing && !model.composing && (model.tab === 'media' || model.selectedOverlay !== null), () => OverlayHandles(model, clock)),
    when(model, ['shown'], () => !model.shown, () => h('div', { class: 'stage-busy' }, BrandView({ size: 80, mascot: false, busy: true }))),
    when(model, ['composing'], () => model.composing, () => DrawToolbar(model)),
    when(model, ['proposalPreview'], () => model.proposalPreview !== null, () => label('Preview of the Suggestion (P)')))
  return el
}
const inTools = e => !!e.target.closest?.('.stage-tool, .overlay-handle, button')
/** Built when the answer turns to yes, taken away when it turns to no; left alone in between. */
function when(model, keys, ask, build) {
  const gate = new EventTarget()
  gate.on = ask()
  watch(model, keys, () => { const on = ask(); if (on !== gate.on) { gate.on = on; gate.dispatchEvent(new CustomEvent('change', { detail: ['on'] })) } })
  return region(gate, ['on'], () => gate.on ? build() : null)
}

/** The outline of a drawn shape, as SVG path text. */
export function drawnPath(s, size) {
  const pts = s.points.map(p => [p[0] * size.width, p[1] * size.height]), a = pts[0], b = pts.at(-1)
  if (!a) return ''
  if (s.tool === 'box') return `M${Math.min(a[0], b[0])} ${Math.min(a[1], b[1])}h${Math.abs(b[0] - a[0])}v${Math.abs(b[1] - a[1])}h${-Math.abs(b[0] - a[0])}Z`
  if (s.tool === 'arrow') {
    const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
    return `M${a.join(' ')}L${b.join(' ')}` + [2.6, -2.6].map(d => `M${b.join(' ')}L${b[0] + 16 * Math.cos(angle + d)} ${b[1] + 16 * Math.sin(angle + d)}`).join('')
  }
  return `M${pts.map(p => p.join(' ')).join('L')}`
}
/** Shows the selected note's drawing and takes a new one. */
export function DrawingLayer(model, clock = model.clock) {
  const el = svg('svg', { class: 'drawing', 'aria-hidden': 'true' })
  let current = []
  const shapes = () => {
    if (model.composing) return model.drawing
    const n = model.notes.find(x => x.id === model.selectedNote)
    if (!n || model.playing) return []
    const at = model.editedFrame(n)
    return at !== null && Math.abs(at - model.frame) <= 1 ? n.draw : []
  }
  let last = ''
  const paint = () => {
    const all = [...shapes()]
    if (model.tool !== null && current.length > 1) all.push({ tool: model.tool, color: model.color, points: current })
    const size = { width: el.clientWidth, height: el.clientHeight }, now = JSON.stringify([all, size])
    el.classList.toggle('takes', model.composing && model.tool !== null)
    if (now === last) return
    last = now
    el.replaceChildren(...all.map(s => svg('path', { d: drawnPath(s, size), stroke: /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#ff6a5c' })))
  }
  drag(el, { least: 1, start: () => model.composing && model.tool !== null, move: p => {
    const q = [clamp(p.x / p.width), clamp(p.y / p.height)], start = [clamp(p.startX / p.width), clamp(p.startY / p.height)]
    current = model.tool === 'pen' ? [...(current.length ? current : [start]), q] : [start, q]
    paint()
  }, end: () => {
    const shape = { tool: model.tool, color: model.color, points: current }
    current = []
    if (shape.tool !== null && shape.points.length > 1) model.drawing = [...model.drawing, shape]
    paint()
  } })
  const size = new ResizeObserver(paint)
  size.observe(el); onCleanup(() => size.disconnect())
  watch(model, ['composing', 'drawing', 'notes', 'selectedNote', 'playing', 'tool', 'color', 'shown'], paint)
  watch(clock, ['frame'], paint)
  return el
}

export function DrawToolbar(model) {
  const tools = [['pen', 'scribble', 'Draw'], ['arrow', 'arrow.up.right', 'Arrow'], ['box', 'rectangle', 'Box']].map(([id, symbol, name]) => {
    const b = IconButton(symbol, name, () => { model.tool = model.tool === id ? null : id })
    b.tool = id
    return b
  })
  const colours = ['#ff6a5c', '#ffd23f', '#5ce1ff'].map(c => { const b = h('button', { type: 'button', class: 'plain draw-colour', label: 'Drawing colour', tabIndex: -1, style: { '--colour': c }, onClick: () => { model.color = c } }, h('span')); b.color = c; return b })
  watch(model, ['tool'], () => { for (const b of tools) { b.classList.toggle('on', b.tool === model.tool); b.setAttribute('aria-pressed', b.tool === model.tool) } })
  watch(model, ['color'], () => { for (const b of colours) { b.classList.toggle('on', b.color === model.color); b.setAttribute('aria-pressed', b.color === model.color) } })
  return h('div', { class: 'draw-toolbar stage-tool panel' }, tools, colours, IconButton('arrow.uturn.backward', 'Undo the last shape', () => { if (model.drawing.length) model.drawing = model.drawing.slice(0, -1) }))
}

/** As big as the drawn words, plus a little air. */
export function textBox(t, size) {
  const l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS.title
  const laid = Overlay.laid(t.text, l.size * (t.size ?? 1), l.weight, l.boxed, size), air = laid.font * (l.boxed ? 1.2 : 0.6)
  return { width: Math.max(40, laid.size.width + air), height: Math.max(28, laid.size.height + air * 0.6) }
}
/** Dashed handles for added texts; drag one to move it. */
export function TextHandles(model, clock = model.clock) {
  const el = h('div', { class: 'text-handles' })
  let held = null, last = ''
  const paint = () => {
    const e = model.shown, size = { width: el.clientWidth, height: el.clientHeight }
    if (!e || held || !size.width) return
    const f = model.frame, list = e.texts.filter(t => { const at = e.anchorAt(t.clip, t.f); return at !== null && f >= at && f < at + t.dur }), now = JSON.stringify([list, size])
    if (now === last) return
    last = now
    el.replaceChildren(...list.map(t => {
      const box = textBox(t, size), home = { x: t.x * size.width, y: t.y * size.height }
      const handle = h('div', { class: 'text-handle stage-tool', label: `Move ${t.text}`, style: { width: box.width, height: box.height } })
      const put = p => { handle.style.left = `${p.x}px`; handle.style.top = `${p.y}px` }
      put(home)
      return drag(handle, { least: 3, move: p => { held = { x: home.x + p.dx, y: home.y + p.dy }; put(held) }, end: () => {
        const at = held
        held = null; last = ''
        if (at) model.changeText(t.id, { x: clamp(at.x / size.width), y: clamp(at.y / size.height) })
        paint()
      } })
    }))
  }
  const room = new ResizeObserver(paint)
  room.observe(el); onCleanup(() => room.disconnect())
  watch(model, ['shown'], paint)
  watch(clock, ['frame'], paint)
  return el
}

export function ControlsView(model, clock = model.clock) {
  const now = h('span', { class: 'clock-now numbers' }), all = h('span', { class: 'clock-all numbers dim' }), frame = h('span', { class: 'clock-frame numbers dim' })
  const time = () => {
    const text = clockText(clock.frame / model.fps), at = `Frame ${model.frame}`
    if (now.textContent !== text) now.textContent = text
    if (frame.textContent !== at) frame.textContent = at
  }
  watch(clock, ['frame'], time)
  watch(model, ['shown', 'playing'], () => { time(); all.textContent = clockText(model.total / model.fps); frame.hidden = model.playing })
  const play = h('button', { type: 'button', class: 'play', help: 'Play or pause (Space)', tabIndex: -1, onClick: () => model.toggle() })
  watch(model, ['playing'], () => { play.replaceChildren(icon(model.playing ? 'pause.fill' : 'play.fill', 19)); play.setAttribute('aria-label', model.playing ? 'Pause' : 'Play') })
  const jump = (symbol, name, help, d) => h('button', { type: 'button', class: 'plain', help, label: name, tabIndex: -1, onClick: () => model.toNote(d) }, icon(symbol, 17))
  const speeds = [0.5, 1, 1.5, 2, 3].map(s => { const b = h('button', { type: 'button', tabIndex: -1, onClick: () => model.setSpeed(s) }, `${s}x`); b.speed = s; return b })
  watch(model, ['speed'], () => { for (const b of speeds) { b.classList.toggle('on', b.speed === model.speed); b.setAttribute('aria-pressed', b.speed === model.speed) } })
  return h('div', { class: 'controls' },
    h('div', { class: 'clock' }, now, all, frame),
    h('div', { class: 'transport' }, jump('backward.end', 'Note before', 'Note before ([)', -1), play, jump('forward.end', 'Next note', 'Next note (])', 1)),
    h('div', { class: 'controls-end' }, h('div', { class: 'speeds', role: 'group', label: 'Speed' }, speeds),
      region(model, ['muted'], () => IconButton(model.muted ? 'speaker.slash' : 'speaker.wave.2', 'Sound on or off (M)', () => model.toggleMute())),
      IconButton('camera', 'Save this frame (Shift S)', () => model.saveFrame()),
      IconButton('arrow.up.left.and.arrow.down.right', 'Full screen (F)', () => model.toggleFullScreen())))
}

/** While comparing, the edit lanes give way to one plain scrubber. */
export function CompareBar(model, clock = model.clock) {
  const how = Segmented([[false, 'Side by Side'], [true, 'Wipe']], model.wipe, v => { model.wipe = v }, { class: 'compare-how', label: 'How to compare' })
  watch(model, ['wipe'], () => how.show(model.wipe))
  const others = (model.project?.versions ?? []).filter(v => v.id !== model.viewing).map(v => [v.id, `Version ${v.id.slice(1)}`])
  const at = Slider({ min: 0, max: Math.max(1, model.total - 1), step: 1, value: model.frame, label: 'Position', onInput: v => model.seek(v) })
  watch(model, ['shown'], () => { at.max = Math.max(1, model.total - 1); at.show(model.frame) })
  watch(clock, ['frame'], () => at.show(model.frame))
  return h('div', { class: 'compare-bar' }, how, Picker('Against', others, model.compare, v => model.toggleCompare(v)), at, Chip('Done', () => model.toggleCompare(), { solid: true }))
}

export function EditBar(model) {
  const off = []   // what needs the film to be open for editing
  const tool = (symbol, title, help, run, editing = true) => { const b = Chip(title, run, { symbol, help, focusable: false }); if (editing) off.push(b); return b }
  const line = () => h('span', { class: 'bar-line' })
  const menu = (text, items) => { const b = MenuButton(text, items); off.push(b); return b }
  const clip = () => model.targetClip

  const speed = menu('', () => [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4].map(s => ({ label: `${trimmed(s)}x`, run: () => model.setClip('speed', s) })))
  const hang = (label, build, also = () => false) => {
    const b = Chip(label, () => { b.open = true; paint(); openPopover(b, build, { onClose: () => { b.open = false; paint() } }) }, { focusable: false })
    b.also = also; off.push(b)
    return b
  }
  const zoom = hang('', () => ZoomPopover(model)), effects = hang('Effects', () => EffectsPopover(model), () => clip()?.hasEffects === true)
  const volume = menu('', () => [6, 3, 0, -3, -6, -12, -24].map(db => ({ label: `${db} dB`, run: () => model.setClip('gain', db === 0 ? null : Object.fromEntries(model.layers.map(l => [l, db]))) })))
  const more = menu('Clip', () => {
    const c = clip()
    return [
      { label: 'Hold This Picture for 2 Seconds', run: () => model.freeze() },
      { label: c?.flip ? 'Flip Back' : 'Flip Left and Right', run: () => model.setClip('flip', !c?.flip) },
      { label: 'Turn a Quarter to the Right', run: () => model.setClip('turn', ((c?.turn ?? 0) + 90) % 360) },
      { label: 'Soften What Is Behind the Person', items: [['Off', 0], ['A Little', 0.35], ['Medium', 0.6], ['Strong', 1]].map(([n, v]) => ({ label: n, run: () => model.setClip('backdrop', v) })) },
      c?.hold != null && { label: `Hold for ${(c.hold / model.fps).toFixed(1)} Seconds`, items: [0.5, 1, 2, 3, 5, 10].map(s => ({ label: `${trimmed(s)} s`, run: () => model.setClip('hold', Math.trunc(s * model.fps)) })) },
    ]
  })
  const take = menu('Take', () => {
    const versions = model.project?.versions ?? []
    return [...versions.filter(v => v.id !== model.viewing).map(v => ({ label: `Swap in Version ${v.id.slice(1)} Over the Mark`, run: () => model.swapTake(v.id) })), versions.length < 2 && { label: 'Add a second version first', disabled: true }]
  })
  const lock = menu('Lock', () => [{ label: 'Lock the Marked Stretch', run: () => model.lockMark() }, ...(model.shown?.locks ?? []).map(l => ({ label: `Unlock ${l.id}`, run: () => model.edit({ op: 'lock', id: l.id }) }))])
  const loop = IconButton('repeat', 'Loop around here (R)', () => model.toggleLoop()), snap = IconButton('arrow.left.and.right.righttriangle.left.righttriangle.right', 'Snapping (N)', () => { model.snapping = !model.snapping })
  const base = Chip('Edit This Version', () => model.startEditingThisVersion(), { on: true, focusable: false }), edited = h('span', { class: 'edited dim' })
  const undo = IconButton('arrow.uturn.backward', 'Undo (Ctrl Z)', () => model.undo(-1)), redo = IconButton('arrow.uturn.forward', 'Redo (Shift Ctrl Z)', () => model.undo(1))

  const el = h('div', { class: 'edit-bar panel' },
    tool('scissors', 'Cut', 'Cut at the playhead (S)', () => model.cut()),
    tool('arrow.right.to.line', 'Trim Start', 'Trim the start to the playhead (Q)', () => model.trim('in')),
    tool('arrow.left.to.line', 'Trim End', 'Trim the end to the playhead (W)', () => model.trim('out')), line(),
    tool('chevron.left.to.line', 'In', 'Mark the start (I)', () => model.setMark(true), false),
    tool('chevron.right.to.line', 'Out', 'Mark the end (O)', () => model.setMark(false), false),
    tool('trash', 'Delete', 'Remove the mark or the clip and close the gap (Delete)', () => model.remove()), line(),
    speed, zoom, effects, volume, more, take, lock, line(), loop, snap,
    h('span', { class: 'edited-place' }, edited), base, undo, redo, IconButton('questionmark.circle', 'All keys (?)', () => { model.sheet = 'help' }))
  const say = (b, text) => { if (b.textContent !== text) b.textContent = text }
  function paint() {
    const c = clip(), can = model.canEdit, s = model.shown
    for (const b of off) b.disabled = !can
    say(speed, `Speed ${c ? trimmed(c.rate) : '1'}x`)
    say(zoom, `Zoom ${c?.zoom ? `${trimmed(c.zoom.scale)}x` : 'Off'}`)
    say(volume, `Volume ${Math.trunc(Object.values(c?.gain ?? {})[0] ?? 0)} dB`)
    for (const b of [zoom, effects]) { const on = b.open || b.also(); b.classList.toggle('on', !!on) }
    loop.classList.toggle('on', model.loop !== null); snap.classList.toggle('on', model.snapping)
    base.hidden = !model.state || model.state.edit.base === model.viewing
    say(edited, s?.isEdited ? `Edited, ${clockText(s.total / s.fps)}` : '')
    undo.disabled = !model.state?.canUndo; redo.disabled = !model.state?.canRedo
  }
  watch(model, ['shown', 'state', 'viewing', 'compare', 'checking', 'proposalPreview', 'selectedClip', 'loop', 'snapping'], paint)
  // While the film plays, the clip under the playhead changes now and then.
  let under = null
  watch(model.clock, ['frame'], () => { const id = clip()?.id; if (id !== under) { under = id; paint() } })
  return el
}

export function ZoomPopover(model) {
  const z = model.targetClip?.zoom, now = { scale: z?.scale ?? 1, x: z?.x ?? 0.5, y: z?.y ?? 0.5 }
  const slider = (name, k, min, max) => h('div', { class: 'zoom-row' }, h('span', { class: 'dim' }, name),
    Slider({ min, max, value: now[k], label: name, onInput: v => { now[k] = v }, onChange: () => model.setClip('zoom', now.scale <= 1.001 ? null : { ...now }) }))
  return h('div', { class: 'zoom-popover' }, h('span', { class: 'popover-title' }, 'Zoom This Clip'), slider('Amount', 'scale', 1, 4), slider('Left to Right', 'x', 0, 1), slider('Top to Bottom', 'y', 0, 1))
}
