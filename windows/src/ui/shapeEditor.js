// An outline drawn by hand on the picture, moved over time: the masks of the animation page.
import { contextMenu, h, onCleanup, svg, watch } from './dom.js'

const tenth = (v) => Math.sign(v) * Math.round(Math.abs(v) * 10) / 10 || 0
const point = (p) => ({ x: p.x, y: p.y })
const same = (a, b) => a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y)
const number = (v) => typeof v === 'number' && Number.isFinite(v)

/** Moments and the outline at each, in the film's pixels. Every moment has the same points, so that one can turn into the next. */
export class ShapeKeys {
  constructor(json) {
    this.keys = (Array.isArray(json) ? json : []).flatMap((k) => Array.isArray(k) && k.length === 2 && number(k[0]) && Array.isArray(k[1])
      ? [{ t: k[0], points: k[1].flatMap((v) => Array.isArray(v) && v.length >= 2 && number(v[0]) && number(v[1]) ? [{ x: v[0], y: v[1] }] : []) }] : [])
  }
  equals(o) { return this.keys.length === o.keys.length && this.keys.every((k, i) => k.t === o.keys[i].t && same(k.points, o.keys[i].points)) }
  copy() { const out = new ShapeKeys(null); out.keys = this.keys.map((k) => ({ t: k.t, points: k.points.map(point) })); return out }
  get json() { return this.keys.map((k) => [Math.sign(k.t) * Math.round(Math.abs(k.t) * 1000) / 1000 || 0, k.points.map((p) => [tenth(p.x), tenth(p.y)])]) }

  /** The outline at a moment, as the script's own shape.at(t) gives it. */
  at(t) {
    const { keys } = this
    if (!keys.length) return []
    if (t <= keys[0].t) return keys[0].points.map(point)
    for (let i = 0; i + 1 < keys.length; i++) {
      const a = keys[i], b = keys[i + 1]
      if (t >= b.t) continue
      if (a.points.length !== b.points.length) return a.points.map(point)
      const k = (t - a.t) / (b.t - a.t)
      return a.points.map((p, n) => ({ x: p.x + (b.points[n].x - p.x) * k, y: p.y + (b.points[n].y - p.y) * k }))
    }
    return keys.at(-1).points.map(point)
  }
  /** The outline at this moment is this from now on. A moment nearer than half a frame is the same one. */
  set(points, t, near) {
    const old = this.keys.find((k) => Math.abs(k.t - t) <= near)
    if (old) old.points = points.map(point)
    else { this.keys.push({ t, points: points.map(point) }); this.keys.sort((a, b) => a.t - b.t) }
  }
  /** A new point on the nearest side, at every moment. */
  add(p, t) {
    const now = this.at(t), n = now.length
    if (n < 3) {
      if (!this.keys.length) this.keys = [{ t: 0, points: [point(p)] }]
      else for (const k of this.keys) k.points.push(point(p))
      return
    }
    const far = (i) => {
      const a = now[i], b = now[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy)))
      return Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k)
    }
    let side = 0
    for (let i = 1; i < n; i++) if (far(i) < far(side)) side = i
    const next = (side + 1) % n, mid = { x: (now[side].x + now[next].x) / 2, y: (now[side].y + now[next].y) / 2 }
    for (const k of this.keys) {
      if (k.points.length !== n) continue
      const a = k.points[side], b = k.points[next]
      k.points.splice(side + 1, 0, { x: (a.x + b.x) / 2 + p.x - mid.x, y: (a.y + b.y) / 2 + p.y - mid.y })
    }
  }
  remove(i) { for (const k of this.keys) if (k.points.length > 3 && i >= 0 && i < k.points.length) k.points.splice(i, 1) }

  /** The smooth line through the points, as the text of an SVG path. */
  static path(p) {
    if (!p.length) return ''
    const n = p.length, s = (q) => `${q.x} ${q.y}`
    if (n < 3) return `M${s(p[0])}${p.slice(1).map((q) => `L${s(q)}`).join('')}`
    let out = `M${s(p[0])}`
    for (let i = 0; i < n; i++) {
      const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], e = p[(i + 2) % n]
      out += `C${b.x + (c.x - a.x) / 6} ${b.y + (c.y - a.y) / 6} ${c.x - (e.x - b.x) / 6} ${c.y - (e.y - b.y) / 6} ${s(c)}`
    }
    return `${out}Z`
  }
}

let pen = null
const inside = (points, p) => points.length > 2 && (pen ??= document.createElement('canvas').getContext('2d')).isPointInPath(new Path2D(ShapeKeys.path(points)), p.x, p.y)

/**
 * Lies on the picture while an outline is being drawn: drag a point, press beside the line for a new one, right-click a
 * point to take it out. `keys` may be a function, asked each time, so that the editor can stay while the outline changes.
 */
export function ShapeEditor(studio, name, keys) {
  const now = typeof keys === 'function' ? keys : () => own
  let own = typeof keys === 'function' ? null : keys
  let held = null   // { index, points }
  const fill = svg('path', { class: 'shape-fill' }), line = svg('path', { class: 'shape-line' }), dots = h('div', { class: 'shape-dots' })
  const el = h('div', { class: 'shape-editor', role: 'group', label: `The outline ${name}` }, svg('svg', { class: 'shape-lines', 'aria-hidden': 'true' }, fill, line), dots)
  const save = (change) => { const k = now().copy(); change(k); own = k; studio.set(name, k.json); paint() }
  const share = () => el.clientWidth / Math.max(1, studio.size.width)
  const outline = () => { const k = share(); return (held?.points ?? now().at(studio.time)).map((p) => ({ x: p.x * k, y: p.y * k })) }

  function paint() {
    if (!el.clientWidth) return
    const shown = outline(), d = ShapeKeys.path(shown)
    fill.setAttribute('d', d); line.setAttribute('d', d)
    while (dots.children.length > shown.length) dots.lastChild.remove()
    while (dots.children.length < shown.length) {
      const i = dots.children.length
      dots.append(contextMenu(h('div', { class: 'shape-dot', label: `Point ${i + 1}` }, h('span')), () => [{ label: 'Remove This Point', disabled: now().at(studio.time).length <= 3, run: () => save((k) => k.remove(i)) }]))
    }
    shown.forEach((p, i) => { dots.children[i].style.transform = `translate(${p.x}px, ${p.y}px)` })
  }

  let from = null, pointer = null
  const at = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const move = (p) => {
    const k = share(), dx = p.x - from.x, dy = p.y - from.y
    if (!(Math.hypot(dx, dy) > 2) && held.index === null) return
    const start = now().at(studio.time)
    if (held.index !== null) held.points = held.points.map((q, i) => i === held.index ? { x: p.x / k, y: p.y / k } : q)
    else if (held.whole || !same(held.points, start)) held.points = start.map((q) => ({ x: q.x + dx / k, y: q.y + dy / k }))
    paint()
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointer !== null) return
    e.preventDefault()
    if (studio.playing) studio.stop()
    pointer = e.pointerId; el.setPointerCapture(pointer)
    from = at(e)
    // A point under the pointer is moved; inside the outline the whole of it is.
    const shown = outline(), far = (i) => Math.hypot(shown[i].x - from.x, shown[i].y - from.y)
    let near = null
    for (let i = 0; i < shown.length; i++) if (near === null || far(i) < far(near)) near = i
    held = { index: near !== null && far(near) < 14 ? near : null, points: now().at(studio.time), whole: inside(shown, from) }
    move(from)
  })
  el.addEventListener('pointermove', (e) => { if (e.pointerId === pointer) move(at(e)) })
  el.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointer || e.button !== 0) return
    const last = held, p = at(e), k = share()
    pointer = null; held = null
    if (!same(last.points, now().at(studio.time))) save((s) => s.set(last.points, studio.time, 0.5 / studio.fps))
    else if (last.index === null && Math.hypot(p.x - from.x, p.y - from.y) < 3) save((s) => s.add({ x: p.x / k, y: p.y / k }, studio.time))
    else paint()
  })
  el.addEventListener('lostpointercapture', () => { if (pointer !== null) { pointer = null; held = null; paint() } })
  const size = new ResizeObserver(paint)
  size.observe(el); onCleanup(() => size.disconnect())
  watch(studio, '*', paint)
  return el
}
