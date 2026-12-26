// The small set of parts every view is built from. A view is a function `Name(model, ...) -> HTMLElement`.
//
//   h('button', { class: 'chip', onClick: fn, disabled: true }, 'Text', child)   makes an element (strings become text, never HTML)
//   watch(model, ['tab'], fn)      runs fn now and again whenever one of those fields changes; stops by itself when the view goes away
//   region(model, ['tab'], build)  an element whose inside is built again whenever one of those fields changes
//   onCleanup(fn)                  runs fn when the view goes away
//   mount(parent, build)           shows a view in parent; gives back { el, dispose }
//   Chip, IconButton, Slider, Picker, Segmented, Toggle, Progress, openPopover, openMenu, MenuButton, openSheet, icon
import { SYMBOLS } from './icons.js'

const SVG = 'http://www.w3.org/2000/svg'
const PROPERTIES = new Set(['value', 'checked', 'selected', 'disabled', 'indeterminate', 'muted', 'srcObject', 'scrollTop', 'selectedIndex', 'readOnly', 'spellcheck', 'draggable', 'hidden', 'tabIndex', 'open'])

function put(el, child) {
  if (child == null || child === false || child === true) return
  if (Array.isArray(child)) { for (const c of child) put(el, c); return }
  el.append(child?.nodeType ? child : document.createTextNode(String(child)))
}
function dress(el, props) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null) continue
    if (k === 'class' || k === 'className') el.setAttribute('class', Array.isArray(v) ? v.filter(Boolean).join(' ') : v || '')
    else if (k === 'style' && typeof v === 'object') { for (const [n, x] of Object.entries(v)) { if (x == null || x === false) continue; if (n.startsWith('--')) el.style.setProperty(n, x); else el.style[n] = typeof x === 'number' && !['opacity', 'zIndex', 'flex', 'fontWeight', 'lineHeight', 'flexGrow', 'flexShrink', 'order', 'scale'].includes(n) ? `${x}px` : x } }
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else if (k === 'ref') v(el)
    else if (k === 'innerHTML' || k === 'outerHTML') throw new Error('text is put in as text')
    else if (/^on[A-Z]/.test(k)) el.addEventListener(k === 'onDoubleClick' ? 'dblclick' : k.slice(2).toLowerCase(), v)
    else if (k === 'help') { el.title = v } else if (k === 'label') el.setAttribute('aria-label', v)
    else if (PROPERTIES.has(k)) el[k] = v
    else if (v === true) el.setAttribute(k, k.startsWith('aria-') ? 'true' : '')
    else if (v === false) { if (k.startsWith('aria-')) el.setAttribute(k, 'false') } else el.setAttribute(k, v)
  }
}
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  // The choices must be there before the value that picks one of them.
  const { value, ...rest } = props ?? {}
  dress(el, rest); put(el, children)
  if (value !== undefined && value !== null) { if ('value' in el) el.value = value; else el.setAttribute('value', value) }
  return el
}
/** The same for drawings. */
export function svg(tag, props, ...children) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(props ?? {})) if (v != null && v !== false) { if (/^on[A-Z]/.test(k)) el.addEventListener(k.slice(2).toLowerCase(), v); else el.setAttribute(k === 'className' ? 'class' : k, v) }
  put(el, children)
  return el
}

// MARK: views that come and go

let current = null
export function onCleanup(fn) { current?.push(fn) }
/** Builds a view and remembers what it listens to. */
export function scope(build) {
  const before = current, mine = current = []
  let el
  try { el = build() } catch (error) { for (const f of mine.splice(0).reverse()) f(); throw error } finally { current = before }
  const dispose = () => { for (const f of mine.splice(0).reverse()) { try { f() } catch (error) { console.error(error) } } }
  return { el, dispose }
}
export function mount(parent, build) {
  const s = scope(build)
  if (s.el) parent.append(s.el)
  return { el: s.el, dispose() { s.dispose(); s.el?.remove() } }
}
const changed = e => Array.isArray(e.detail) ? e.detail : []
/** Runs `fn` now and whenever one of `keys` changes ('*' for any). Gives back a function that stops it. */
export function watch(model, keys, fn) {
  const wanted = Array.isArray(keys) ? keys : [keys]
  let live = true
  const heard = e => { if (live && (wanted.includes('*') || changed(e).some(k => wanted.includes(k)))) fn(model, e) }
  model.addEventListener('change', heard)
  const stop = () => { live = false; model.removeEventListener('change', heard) }
  onCleanup(stop)
  fn(model, null)
  return stop
}
/** An element whose inside is built again each time. `build` gives an element, a list or nothing. */
export function region(model, keys, build, props = { class: 'region' }) {
  const box = h('div', props)
  let now = null
  onCleanup(() => now?.dispose())
  watch(model, keys, () => {
    now?.dispose()
    now = scope(() => build(model))
    box.replaceChildren(...[now.el].flat(Infinity).filter(x => x != null && x !== false).map(x => x.nodeType ? x : document.createTextNode(String(x))))
  })
  return box
}

// MARK: buttons

/** One drawing for each SF Symbol name the Mac app uses. */
export function icon(name, size = 14) {
  const s = SYMBOLS[name]
  if (!s) console.error(`no picture for ${name}`)
  const el = svg('svg', { viewBox: '0 0 20 20', width: size * 1.25, height: size * 1.25, class: 'icon', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.45, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  for (const p of s ?? []) el.append(svg('path', typeof p === 'string' ? { d: p } : p))
  return el
}
/** `Chip('Text', run, { on, solid, height, side, glides, disabled, help, symbol, class })`. The label may be an element. */
export function Chip(label, run, o = {}) {
  return h('button', {
    type: 'button', class: ['chip', o.on && 'on', o.solid && 'solid', o.glides && 'glides', o.class], disabled: !!o.disabled, help: o.help, label: o.label, tabIndex: o.focusable === false ? -1 : 0,
    'aria-pressed': o.on === undefined ? undefined : !!o.on, style: { '--chip-height': o.height && `${o.height}px`, '--chip-side': o.side !== undefined && `${o.side}px` }, onClick: run,
  }, o.symbol && icon(o.symbol, 13), label)
}
export function IconButton(symbol, label, run, o = {}) {
  return Chip(icon(symbol, o.size ?? 14), run, { focusable: false, ...o, help: o.help ?? label, label, class: ['icon-button', o.class].filter(Boolean).join(' ') })
}

// MARK: controls

/** `onInput(value)` while it moves, `onChange(value)` once it is let go. */
export function Slider(o) {
  const min = o.min ?? 0, max = o.max ?? 1
  const paint = () => el.style.setProperty('--fill', `${max > min ? (Number(el.value) - min) / (max - min) * 100 : 0}%`)
  const el = h('input', { type: 'range', class: ['slider', o.class], min, max, step: o.step ?? 'any', value: o.value ?? min, label: o.label, help: o.help, disabled: !!o.disabled,
    onInput: () => { paint(); o.onInput?.(Number(el.value)) }, onChange: () => { paint(); o.onChange?.(Number(el.value)) } })
  el.show = v => { if (Number(el.value) !== v) el.value = v; paint() }
  paint()
  return el
}
/** `choices` is a list of [value, name] or { group, choices }. Any value may be used, not only text. */
export function Picker(name, choices, value, onChange, o = {}) {
  const flat = []
  const option = ([v, n]) => { flat.push(v); return h('option', { value: String(flat.length - 1) }, n ?? String(v)) }
  const list = choices.map(c => Array.isArray(c) ? option(c) : h('optgroup', { label: undefined, 'data-name': c.group, ref: e => { e.label = c.group } }, c.choices.map(option)))
  const el = h('select', { class: 'picker', label: name || o.label, disabled: !!o.disabled, onChange: () => onChange(flat[Number(el.value)]) }, list)
  el.show = v => { const i = flat.findIndex(x => x === v); el.selectedIndex = i }
  el.show(value)
  return name && !o.hideLabel ? h('label', { class: 'picker-row' }, h('span', {}, name), el) : el
}
export function Segmented(choices, value, onChange, o = {}) {
  const el = h('div', { class: ['segmented', o.class], role: 'radiogroup', label: o.label })
  el.show = v => { for (const b of el.children) { b.classList.toggle('on', b.choice === v); b.setAttribute('aria-checked', String(b.choice === v)) } }
  for (const [v, n] of choices) { const b = h('button', { type: 'button', role: 'radio', disabled: !!o.disabled, onClick: () => { el.show(v); onChange(v) } }, n); b.choice = v; el.append(b) }
  el.show(value)
  return el
}
/** A tick box, or with `{ switch: true }` a switch. */
export function Toggle(label, on, onChange, o = {}) {
  const box = h('input', { type: 'checkbox', checked: !!on, disabled: !!o.disabled, role: o.switch ? 'switch' : undefined, onChange: () => onChange(box.checked) })
  const el = h('label', { class: ['toggle', o.switch && 'switch', o.class], help: o.help }, o.switch ? [h('span', { class: 'toggle-label' }, label), box] : [box, h('span', { class: 'toggle-label' }, label)])
  el.show = v => { box.checked = !!v }
  return el
}
/** A bar from 0 to 1; without a value it turns. */
export function Progress(value) {
  if (value === undefined || value === null) return h('span', { class: 'spinner', role: 'progressbar', label: 'Working' })
  const bar = h('span', {}), el = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 1 }, bar)
  el.show = v => { const x = Math.min(1, Math.max(0, v)); bar.style.width = `${x * 100}%`; el.setAttribute('aria-valuenow', x) }
  el.show(value)
  return el
}

// MARK: popovers, menus and sheets

const layers = []
/** True while a sheet, a popover or a menu is open; the shortcut keys rest then. */
export const layerOpen = () => layers.length > 0
export const closeLayers = () => { for (const l of [...layers].reverse()) l.close() }

function place(el, anchor, edge, gap) {
  const a = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor, b = el.getBoundingClientRect(), W = innerWidth, H = innerHeight
  let x = edge === 'right' ? a.right + gap : edge === 'start' ? a.left : a.left + (a.right - a.left) / 2 - b.width / 2
  let y = edge === 'right' ? a.top - 5 : a.bottom + gap
  if (edge === 'right' && x + b.width > W - 8) x = a.left - gap - b.width
  if (edge !== 'right' && y + b.height > H - 8 && a.top - gap - b.height >= 8) y = a.top - gap - b.height
  el.style.left = `${Math.max(8, Math.min(W - 8 - b.width, x))}px`
  el.style.top = `${Math.max(8, Math.min(H - 8 - b.height, y))}px`
}
/** A box that hangs from `anchor` (an element, or a rectangle) until the person clicks elsewhere. `build(close)` gives its inside. */
export function openPopover(anchor, build, o = {}) {
  const back = document.activeElement, box = h('div', { class: ['popover', o.class], role: o.role ?? 'dialog', tabIndex: -1 })
  let done = false
  const layer = { box, close(why) {
    if (done) return
    done = true
    removeEventListener('pointerdown', outside, true); removeEventListener('keydown', key, true); removeEventListener('resize', again)
    size.disconnect()
    const i = layers.indexOf(layer)
    for (const l of layers.slice(i + 1).reverse()) l.close()
    layers.splice(i, 1)
    inside.dispose(); box.remove()
    if (box.contains(document.activeElement) || document.activeElement === document.body) back?.focus?.({ preventScroll: true })
    o.onClose?.(why)
  } }
  const again = () => place(box, anchor, o.edge, o.gap ?? 8)
  const outside = e => {
    const i = layers.indexOf(layer)
    if (box.contains(e.target) || layers.slice(i + 1).some(l => l.box.contains(e.target))) return
    // A second click on the button closes it; the button must not open it again.
    if (anchor.contains?.(e.target) && !o.keepAnchor) { const stop = c => { c.stopPropagation(); c.preventDefault() }; anchor.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => anchor.removeEventListener('click', stop, true), 600) }
    layer.close('outside')
  }
  const key = e => { if (e.key === 'Escape' && layers.at(-1) === layer) { e.preventDefault(); e.stopImmediatePropagation(); layer.close('escape') } }
  const size = new ResizeObserver(again)
  document.body.append(box)
  const inside = mount(box, () => build(layer.close))
  layers.push(layer)
  again(); size.observe(box)
  addEventListener('pointerdown', outside, true); addEventListener('keydown', key, true); addEventListener('resize', again)
  if (o.focus !== false) box.focus({ preventScroll: true })
  return layer
}
/** Items: { label, run, disabled, on, items } or { divider: true } or { header: 'Text' }. `items` opens a second menu. */
export function openMenu(anchor, items, o = {}) {
  const list = (typeof items === 'function' ? items() : items).filter(Boolean)
  const menu = openPopover(anchor, close => {
    let sub = null, wait = 0
    const all = close => { close(); o.closeAll?.() }
    const row = item => {
      if (item.divider) return h('div', { class: 'menu-line', role: 'separator' })
      if (item.header) return h('div', { class: 'menu-header' }, item.header)
      const open = () => { if (sub?.item === item) return; sub?.layer.close(); sub = { item, layer: openMenu(b, item.items, { edge: 'right', gap: 2, closeAll: () => all(close), onClose: () => { if (sub?.item === item) sub = null } }) } }
      const b = h('button', { type: 'button', class: ['menu-item', item.on && 'on'], role: 'menuitem', disabled: !!item.disabled, 'aria-haspopup': item.items ? 'menu' : undefined,
        onPointerenter: () => { b.focus({ preventScroll: true }); clearTimeout(wait); wait = setTimeout(() => { if (item.items) open(); else sub?.layer.close() }, 120) },
        onClick: () => { if (item.items) return open(); all(close); item.run?.() },
        onKeydown: e => { if (e.key === 'ArrowRight' && item.items) { e.preventDefault(); e.stopPropagation(); open(); sub.layer.box.querySelector('.menu-item:enabled')?.focus() } },
      }, h('span', {}, item.label), item.items && icon('chevron.right', 10))
      return b
    }
    onCleanup(() => clearTimeout(wait))
    return h('div', { class: 'menu-list', onKeydown: e => {
      const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (d) { e.preventDefault(); e.stopPropagation(); const b = [...menu.box.querySelectorAll('.menu-item:enabled')]; b[(b.indexOf(document.activeElement) + d + b.length) % b.length]?.focus() }
      else if (e.key === 'ArrowLeft' && o.edge === 'right') { e.preventDefault(); e.stopPropagation(); close() }
    } }, list.map(row))
  }, { edge: 'start', gap: 4, role: 'menu', ...o, class: 'menu' })
  return menu
}
/** A button that opens a menu. `items` may be a function, asked each time it opens. */
export function MenuButton(label, items, o = {}) {
  const b = o.plain ? h('button', { type: 'button', class: ['plain', o.class], disabled: !!o.disabled, help: o.help, onClick: () => openMenu(b, items) }, label) : Chip(label, () => openMenu(b, items), { focusable: false, ...o, on: undefined })
  b.setAttribute('aria-haspopup', 'menu')
  return b
}
/** Right click. */
export function contextMenu(el, items) {
  el.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, items, { gap: 0 }) })
  return el
}
/** A sheet over the window. Esc closes it when `onCancel` is not false; Enter presses the button with class `default`. */
export function openSheet(build, o = {}) {
  const back = document.activeElement
  const card = h('div', { class: ['sheet', o.class], role: 'dialog', 'aria-modal': true, tabIndex: -1 }), veil = h('div', { class: 'sheet-veil' }, card)
  let done = false
  const layer = { box: veil, card, close(why) {
    if (done) return
    done = true
    removeEventListener('keydown', key, true)
    const i = layers.indexOf(layer)
    for (const l of layers.slice(i + 1).reverse()) l.close()
    layers.splice(i, 1)
    inside.dispose(); veil.remove(); back?.isConnected && back.focus?.({ preventScroll: true })
    o.onClose?.(why)
  } }
  const key = e => {
    if (layers.at(-1) !== layer) return
    if (e.key === 'Escape' && o.cancel !== false) { e.preventDefault(); e.stopImmediatePropagation(); layer.close('escape') }
    else if (e.key === 'Enter' && !e.isComposing && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLSelectElement)) { const b = card.querySelector('button.default:enabled'); if (b) { e.preventDefault(); e.stopImmediatePropagation(); b.click() } }
    else if (e.key === 'Tab') {
      const all = [...card.querySelectorAll('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href]')].filter(x => x.tabIndex >= 0 && x.offsetParent)
      const at = all.indexOf(document.activeElement)
      if (all.length && (at < 0 || (e.shiftKey ? at === 0 : at === all.length - 1))) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus() }
    }
  }
  document.body.append(veil)
  const inside = mount(card, () => build(layer.close))
  layers.push(layer)
  addEventListener('keydown', key, true)
  card.focus({ preventScroll: true })
  return layer
}

/** Follows a drag from pointer down to up. `move` and `end` get { x, y, dx, dy, event } in the element's own pixels. */
export function drag(el, { start, move, end, least = 0 }) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    const r = el.getBoundingClientRect(), k = { x: e.clientX, y: e.clientY }
    const at = v => ({ x: v.clientX - r.left, y: v.clientY - r.top, dx: v.clientX - k.x, dy: v.clientY - k.y, startX: k.x - r.left, startY: k.y - r.top, width: r.width, height: r.height, event: v })
    if (start?.(at(e)) === false) return
    let going = least === 0
    try { el.setPointerCapture(e.pointerId) } catch {}
    if (going) move?.(at(e))
    const m = v => { if (!going && Math.hypot(v.clientX - k.x, v.clientY - k.y) < least) return; going = true; move?.(at(v)) }
    const u = v => { el.removeEventListener('pointermove', m); el.removeEventListener('pointerup', u); el.removeEventListener('pointercancel', u); if (going) end?.(at(v)) }
    el.addEventListener('pointermove', m); el.addEventListener('pointerup', u); el.addEventListener('pointercancel', u)
  })
  return el
}

export const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** 00:27, or 1:02:03 for a long film. */
export function clockText(seconds) {
  const s = Number.isFinite(seconds) ? Math.floor(Math.min(1e9, Math.max(0, seconds))) : 0, two = n => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`
}
/** 1 as "1", 1.5 as "1.5". */
export const trimmed = d => String(d)
