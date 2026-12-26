// The timeline. The whole film is drawn twice, bright and dim, only when something changes; each
// frame of playback then just lays the bright copy over the dim one up to the playhead.
import { JOINS, MAX_FRAMES, Edit, isMedia, jsRound } from '../core/edl.js'
import { clockText } from './dom.js'
import { framesAt } from './model.js'
import { pointsOf } from './mediaBin.js'

const YELLOW = '#ffd60a', GREEN = '#30d158', CORAL = '#ff6a5c'
const LABELS = 92
const STEPS = (fps) => [1 / fps, 5 / fps, 10 / fps, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 14400]
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
const signed = (x) => (x < 0 || Object.is(x, -0) ? '' : '+') + x.toFixed(2)
const nearest = (list, far) => list.reduce((best, v) => best === null || far(v) < far(best) ? v : best, null)
/** A number as Swift writes a Double: 2.0, 1.5. */
const double = (d) => Number.isInteger(d) ? `${d}.0` : String(d)

export class TimelineView {
  bounds = { width: 0, height: 0 }
  scale = 1
  zoomLevel = 1          // 1 fits the whole film
  offset = 0             // first edited frame shown
  signature = ''
  drawnHead = -1
  zoomSerial = 0
  snapLine = null
  readout = null
  drag = null
  needsDisplay = true
  held = null
  keys = { shift: false, command: false, option: false }
  family = 'system-ui, sans-serif'
  #bright = null
  #dim = null

  constructor(model) { this.model = model }

  /** Called on every frame of the screen; draws only when something asks for it. */
  step(ctx) {
    const { model } = this, head = model.liveFrame
    if (Math.abs(head - this.drawnHead) > 0.01) {
      // Turn the page when the playhead leaves the view.
      if (model.playing && this.zoomLevel > 1 && (head < this.offset || head > this.offset + this.span * 0.96)) { this.offset = this.clampOffset(head - this.span * 0.05); this.signature = '' }
      this.needsDisplay = true
    }
    if (this.needsDisplay && ctx) { this.needsDisplay = false; this.draw(ctx) }
  }
  refresh() {
    const tick = this.model.zoomTick
    if (tick && tick.serial !== this.zoomSerial) {
      this.zoomSerial = tick.serial
      this.setZoom(tick.factor === 0 ? 1 : this.zoomLevel * tick.factor, this.model.liveFrame)
    }
    this.needsDisplay = true
  }

  // Geometry

  get total() { return Math.max(1, this.model.total) }
  get span() { return this.total / this.zoomLevel }
  get trackWidth() { return Math.max(1, this.bounds.width - LABELS - 12) }
  get perFrame() { return this.trackWidth / this.span }
  x(f) { return LABELS + (f - this.offset) * this.perFrame }
  frameAt(px) { return this.offset + (px - LABELS) / this.perFrame }
  clampOffset(o) { return Math.max(0, Math.min(this.total - this.span, o)) }
  setZoom(z, f) {
    const at = this.x(f)
    const maxZoom = Math.max(1, this.total * 24 / this.trackWidth) // up to 24 points a frame
    this.zoomLevel = clamp(z, 1, maxZoom)
    this.offset = this.clampOffset(f - clamp(at - LABELS, 0, this.trackWidth) / this.perFrame)
    this.signature = ''
    this.needsDisplay = true
  }

  /** Overlays in rows, so that none covers another. At most four rows are drawn; the rest share the last. */
  overRows() {
    const e = this.model.shown
    if (!e) return []
    const rows = []
    for (const v of e.overlays) {
      const at = e.anchorAt(v.clip, v.f)
      if (at == null) continue
      let i = rows.findIndex((row) => row.every(([o, a]) => at >= a + o.dur || at + v.dur <= a))
      if (i < 0) i = rows.length < 4 ? rows.length : 3
      if (i === rows.length) rows.push([])
      rows[i].push([v, at])
    }
    return rows
  }

  lanes() {
    const { model } = this, list = [], height = this.bounds.height, e = model.shown
    let y = 34
    const add = (kind, name, h) => { list.push({ kind, name, y, height: h }); y += h + 6 }
    const text = !!e && (e.texts.length > 0 || e.captions.on), layers = model.layers, sounds = !!e && e.sounds.length > 0
    if (model.chapters.length) add('chapters', 'Chapters', 16)
    // The picture gives way when there are more lanes than room.
    const rows = this.overRows().length
    const rest = y + rows * 20 + (text ? 22 : 0) + (sounds ? 24 : 0) + layers.length * 22 + 6
    // What lies over the picture stands above it, the front one on top.
    for (let i = rows - 1; i >= 0; i--) add(`over:${i}`, i === rows - 1 ? 'Over' : '', 14)
    add('picture', 'Picture', Math.max(30, Math.min(60, height - rest - 6)))
    if (text) add('text', 'Text', 16)
    if (sounds) add('sounds', 'Added', 18)
    const left = height - y - 6 - layers.length * 6
    const h = Math.max(16, Math.min(layers.length === 1 ? 110 : 42, left / Math.max(1, layers.length)))
    for (const l of layers) add(`layer:${l}`, model.layerName(l), h)
    return list
  }

  // Drawing

  #currentSignature() {
    const m = this.model
    return JSON.stringify([m.drawTick, this.bounds.width, this.bounds.height, this.zoomLevel, this.offset, this.scale, m.shown?.rev, m.total, m.notes.length, m.selectedNote, m.selectedClip, m.selectedOverlay,
      m.bin.length, m.viewing, Object.keys(m.peaks).length, m.mark, m.markIn, m.markOut, m.loop, m.chapters.length, m.solo])
  }

  draw(ctx) {
    const { model, bounds, scale } = this
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, bounds.width, bounds.height)
    if (!model.shown) return
    const s = this.#currentSignature()
    if (s !== this.signature || !this.#bright) {
      this.signature = s
      this.#bright = this.#render(this.#bright)
      this.#dim = this.#bright && this.#dimmed(this.#bright, this.#dim)
    }
    const bright = this.#bright, dim = this.#dim
    if (!bright || !dim) return
    const head = model.liveFrame, hx = this.x(head)
    this.drawnHead = head
    ctx.drawImage(dim, 0, 0, bounds.width, bounds.height)
    ctx.save()
    const lit = Math.max(LABELS, hx)
    ctx.beginPath(); ctx.rect(0, 0, lit, bounds.height); ctx.clip()
    ctx.drawImage(bright, 0, 0, bounds.width, bounds.height)
    ctx.restore()
    if (this.snapLine != null) { ctx.fillStyle = YELLOW; ctx.fillRect(this.x(this.snapLine), 24, 1, bounds.height - 28) }
    if (hx >= LABELS - 1 && hx <= bounds.width) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(hx - 1, 20, 2, bounds.height - 22)
      round(ctx, hx - 5, 15, 10, 14, 4); ctx.fill()
    }
    if (this.readout) this.#text(ctx, this.readout, Math.min(bounds.width - 120, hx + 10), 6, YELLOW, 12, 600)
  }

  #text(ctx, s, x, y, color, size = 12, weight = 400) {
    ctx.font = `${weight} ${size}px ${this.family}`
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = color
    ctx.fillText(s, x, y + size * 0.97)
  }

  #sheet(old) {
    const w = Math.trunc(this.bounds.width * this.scale), h = Math.trunc(this.bounds.height * this.scale)
    if (old && old.width === w && old.height === h) { const c = old.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h); return old }
    return new OffscreenCanvas(w, h)
  }
  #dimmed(bright, old) {
    const sheet = this.#sheet(old), ctx = sheet.getContext('2d'), k = this.scale
    ctx.drawImage(bright, 0, 0)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.fillStyle = 'rgba(0,0,0,0.55)'
    ctx.fillRect(LABELS * k, 32 * k, this.trackWidth * k, (this.bounds.height - 32) * k)
    return sheet
  }

  #render(old) {
    const { model, bounds, trackWidth, perFrame, offset, span } = this, e = model.shown
    if (!(bounds.width > 100 && bounds.height > 60) || !e) return null
    const sheet = this.#sheet(old), ctx = sheet.getContext('2d'), scale = this.scale
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    const x = (f) => this.x(f), fps = e.fps, lanes = this.lanes(), placed = e.placed
    const text = (...a) => this.#text(ctx, ...a)
    const box = (a, y, w, h, r, color) => { ctx.fillStyle = color; round(ctx, a, y, w, h, r); ctx.fill() }
    const within = (a, y, w, h, fn) => { ctx.save(); ctx.beginPath(); ctx.rect(a, y, w, h); ctx.clip(); fn(); ctx.restore() }
    for (const lane of lanes) text(lane.name, 16, lane.y + lane.height / 2 - 7, '#b8b8be', 12, 500)
    ctx.save()
    ctx.beginPath(); ctx.rect(LABELS, 0, trackWidth, bounds.height); ctx.clip()

    // Ruler: a label about every 80 points, in whole steps of time.
    const perSecond = perFrame * fps
    const step = STEPS(fps).find((s) => s * perSecond >= 76) ?? 36000
    for (let t = Math.floor(offset / fps / step) * step; t * fps <= offset + span; t += step) {
      const px = x(t * fps)
      ctx.fillStyle = '#8e8e94'; ctx.fillRect(px, 17, 1, 8)
      ctx.fillStyle = '#3a3a3e'
      for (let i = 1; i < 5; i++) ctx.fillRect(px + i * step / 5 * perSecond, 21, 1, 4)
      const label = step < 1 ? `${clockText(t)}:${String(jsRound((t - Math.floor(t)) * fps)).padStart(2, '0')}` : clockText(t)
      text(label, px + 4, 3, '#a9a9b0', 11)
    }

    const visible = (a, b) => b >= offset && a <= offset + span
    const { drag } = this
    for (const lane of lanes) {
      if (lane.kind === 'chapters') {
        model.chapters.forEach((c, i) => {
          const end = i + 1 < model.chapters.length ? model.chapters[i + 1].at : model.media[model.viewing]?.duration ?? c.at + 1
          const a = e.toEdited(model.viewing, Math.round(c.at * fps))[0]
          if (a == null) return
          const b = e.toEdited(model.viewing, Math.round(end * fps) - 1)[0] ?? Math.min(e.total, a + jsRound(clamp(end - c.at, 0, 1e7) * fps))
          const rx = x(a), w = Math.max(2, x(b) - rx - 2)
          box(rx, lane.y, w, lane.height, 4, 'rgba(255,255,255,0.1)')
          if (w > 40) within(rx + 4, lane.y, w - 8, lane.height, () => text(c.label, rx + 5, lane.y + 1, '#fff', 11))
        })
      } else if (lane.kind === 'picture') this.#pictures(ctx, e, lane, placed, visible, perSecond, box, text)
      else if (lane.kind === 'text') {
        for (const item of e.texts) {
          const a = e.anchorAt(item.clip, item.f)
          if (a == null || !visible(a, a + item.dur)) continue
          const rx = x(a), w = Math.max(3, x(a + item.dur) - rx)
          box(rx, lane.y, w, lane.height, 4, '#6b5bd2')
          if (w > 30) within(rx, lane.y, w, lane.height, () => text(item.text, rx + 4, lane.y + 1, '#fff', 11))
        }
        ctx.fillStyle = 'rgba(255,255,255,0.35)'
        for (const c of e.captionCues(model.words)) if (visible(c.at, c.end)) ctx.fillRect(x(c.at), lane.y + lane.height - 4, Math.max(1, x(c.end) - x(c.at) - 1), 3)
      } else if (lane.kind.startsWith('over:')) {
        for (const [item, start] of this.overRows()[Number(lane.kind.slice(5))] ?? []) {
          let a = start, dur = item.dur
          if (drag?.kind === 'over' && drag.id === item.id) a = drag.at
          if (drag?.kind === 'overEdge' && drag.id === item.id) { a = drag.at; dur = drag.dur }
          const end = Math.min(e.total, a + dur)
          if (!visible(a, end)) continue
          const rx = x(a), w = Math.max(5, x(end) - rx - 1)
          box(rx, lane.y, w, lane.height, 4, item.kind === 'media' ? '#2f8f83' : '#8a6a2f')
          if (w > 30) within(rx + 3, lane.y, w - 6, lane.height, () => text(model.title(item), rx + 5, lane.y, '#fff', 11))
          if (model.selectedOverlay === item.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; round(ctx, rx + 0.75, lane.y + 0.75, w - 1.5, lane.height - 1.5, 4); ctx.stroke() }
        }
      } else if (lane.kind === 'sounds') {
        // The beats, as fine lines behind the music, once they are far enough apart to be of use.
        const beats = model.beatFrames(e)
        if (beats.length > 1 && (beats[1] - beats[0]) * perFrame > 5) {
          ctx.fillStyle = 'rgba(138,180,255,0.45)'
          for (const b of beats) if (visible(b, b + 1)) ctx.fillRect(x(b), lane.y, 1, lane.height)
        }
        for (const item of [...e.sounds.filter((s) => s.kind === 'music'), ...e.sounds.filter((s) => s.kind !== 'music')]) {
          let a = e.anchorAt(item.clip, item.f)
          if (a == null) continue
          if (drag?.kind === 'sound' && drag.id === item.id) a = drag.at
          const end = Math.min(e.total, a + item.dur)
          if (!visible(a, end)) continue
          // Music lies along the bottom so that the short sounds over it can still be seen and held.
          const music = item.kind === 'music'
          box(x(a), lane.y + (music ? 11 : 0), Math.max(4, x(end) - x(a)), music ? 7 : 11, 3, music ? '#8ab4ff' : item.kind === 'fx' ? '#ffb38a' : '#fff')
        }
      } else this.#waves(ctx, e, lane, placed)
    }

    const mark = model.mark
    if (mark) { ctx.fillStyle = 'rgba(255,106,92,0.2)'; ctx.fillRect(x(mark.from), 24, x(mark.to) - x(mark.from), bounds.height - 28) }
    ctx.fillStyle = CORAL
    for (const f of [model.markIn, model.markOut]) if (f != null) ctx.fillRect(x(f), 14, 2, bounds.height - 18)
    if (model.loop) { ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.fillRect(x(model.loop.from), 26, x(model.loop.to) - x(model.loop.from), 2) }
    // Where the film itself changes shot.
    ctx.fillStyle = 'rgba(255,255,255,0.25)'
    for (const t of model.cuts[model.viewing] ?? []) {
      const f = e.toEdited(model.viewing, Math.round(t * fps))[0]
      if (f != null) ctx.fillRect(x(f), 29, 1, 3)
    }
    const pictureTop = lanes.find((l) => l.kind === 'picture')?.y ?? 34
    for (const n of model.shownNotes) {
      const f = model.editedFrame(n)
      if (f == null || !visible(f, f)) continue
      const px = x(f), r = model.selectedNote === n.id ? 6 : 4
      ctx.fillStyle = n.status === 'fixed' ? GREEN : CORAL
      ctx.fillRect(px - 1, pictureTop - 4, 2, bounds.height - pictureTop - 4)
      ctx.beginPath(); ctx.arc(px, pictureTop - 5, r, 0, Math.PI * 2); ctx.fill()
      const g = n.end != null ? e.toEdited(n.version, Math.round(n.end * fps) - 1)[0] : null
      if (g != null && g > f) { ctx.fillStyle = 'rgba(255,106,92,0.55)'; ctx.fillRect(px, pictureTop - 6, x(g) - px, 3) }
    }
    ctx.restore()
    return sheet
  }

  #pictures(ctx, e, lane, placed, visible, perSecond, box, text) {
    const { model, bounds } = this, x = (f) => this.x(f), fps = e.fps
    for (const p of placed) {
      if (!visible(p.at, p.end)) continue
      const rx = x(p.at), width = Math.max(1, x(p.end) - rx - (placed.length > 1 ? 2 : 0)), bottom = lane.y + lane.height
      ctx.save()
      round(ctx, rx, lane.y, width, lane.height, 6); ctx.clip()
      ctx.fillStyle = '#232326'; ctx.fillRect(rx, lane.y, width, lane.height)
      const m = model.media[p.clip.src]
      if (m) {
        const w = Math.max(20, lane.height * m.size.width / Math.max(1, m.size.height))
        // Frames are asked for on a coarse grid so zooming reuses them.
        const grid = clamp(2 ** Math.floor(Math.log2(w / perSecond)), 0.1, 10)
        for (let i = Math.max(0, Math.trunc(Math.max(0, LABELS - rx) / w)); i * w < width && rx + i * w < bounds.width; i++) {
          const left = rx + i * w
          const source = (p.clip.inF + (this.frameAt(left + (w + 0.5) / 2) - p.at) * p.clip.rate) / fps
          const image = model.thumbs.image(m.url, Math.max(0, Math.min(m.duration - 0.05, Math.round(source / grid) * grid)))
          if (image) ctx.drawImage(image, left, lane.y, w + 0.5, lane.height)
        }
      }
      ctx.restore()
      const badge = []
      if (p.clip.speed != null && p.clip.hold == null) badge.push(`${double(p.clip.speed)}x`)
      if (p.clip.zoom != null) badge.push('Zoom')
      if (p.clip.hold != null) badge.push('Held')
      if (isMedia(p.clip.src)) badge.push(m?.label ?? 'Added'); else if (p.clip.src !== e.base) badge.push(`Version ${p.clip.src.slice(1)}`)
      if (badge.length && width > 60) {
        const s = badge.join(', ')
        box(rx + 4, bottom - 20, Math.min(width - 8, s.length * 7 + 10), 16, 4, 'rgba(0,0,0,0.75)')
        text(s, rx + 9, bottom - 19, '#fff', 11)
      }
      if (p.clip.enter && JOINS.includes(p.clip.enter.type) && p.index > 0) {
        // The two pictures cross here.
        const w = Math.min(width, Edit.joinLength(p) * this.perFrame)
        ctx.fillStyle = 'rgba(255,255,255,0.35)'
        ctx.beginPath(); ctx.moveTo(rx, bottom); ctx.lineTo(rx + w, lane.y); ctx.lineTo(rx, lane.y); ctx.closePath(); ctx.fill()
      }
      if (model.selectedClip === p.clip.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; round(ctx, rx + 1, lane.y + 1, width - 2, lane.height - 2, 6); ctx.stroke() }
    }
    ctx.fillStyle = YELLOW
    for (const l of e.locks) for (const p of placed) {
      if (p.clip.src !== l.src) continue
      const a = Math.max(p.clip.inF, l.inF), b = Math.min(p.clip.out, l.out)
      if (a >= b) continue
      const from = p.at + (a - p.clip.inF) / p.clip.rate, to = p.at + (b - p.clip.inF) / p.clip.rate
      ctx.fillRect(x(from), lane.y - 3, x(to) - x(from), 2)
    }
  }

  #waves(ctx, e, lane, placed) {
    const { model, trackWidth, total } = this, layer = lane.kind.slice(6)
    ctx.fillStyle = { music: '#8ab4ff', fx: '#ffb38a', beds: '#9fe0b0' }[layer] ?? '#fff'
    const points = pointsOf(e, layer), muted = e.layers[layer].mute || (model.solo != null && model.solo !== layer)
    let index = 0
    ctx.beginPath()
    for (let px = LABELS; px < LABELS + trackWidth; px += 4) {
      const a = this.frameAt(px), b = this.frameAt(px + 4)
      if (a < 0 || a >= total) continue
      while (index < placed.length - 1 && a >= placed[index].end) index++
      const p = placed[index], pk = model.peaks[`${p.clip.src}/${layer}`]
      if (!pk?.length) continue
      const from = (p.clip.inF + (a - p.at) * p.clip.rate) / e.fps * 100, to = (p.clip.inF + (b - p.at) * p.clip.rate) / e.fps * 100
      const i = clamp(Math.trunc(from), 0, pk.length - 1), j = Math.max(i, Math.min(pk.length - 1, Math.trunc(to)))
      let top = 0
      for (let k = i; k <= j; k++) top = Math.max(top, pk[k])
      const gain = muted ? 0 : Math.min(1.4, 10 ** (Math.max(-60, e.gain(layer, a, points)) / 20))
      const h = Math.min(lane.height, Math.max(1.5, Math.sqrt(top) * gain * lane.height))
      ctx.roundRect(px, lane.y + (lane.height - h) / 2, 2.5, h, 1.2)
    }
    ctx.fill()
    ctx.fillStyle = '#fff'
    for (const p of points) {
      const y = lane.y + lane.height * clamp((12 - p.db) / 52, 0, 1)
      ctx.beginPath(); ctx.arc(this.x(p.at), y, 4, 0, Math.PI * 2); ctx.fill()
    }
  }

  // Pointer

  snap(f, skip = null) {
    const { model } = this, raw = Math.round(f), e = model.shown
    this.snapLine = null
    if (!model.snapping || this.keys.command || !e) return raw
    const targets = [...model.boundaries, model.frame]
    for (const n of model.shownNotes) { const at = model.editedFrame(n); if (at != null) targets.push(at) }
    for (const w of e.words(model.words)) targets.push(w.at, w.end)
    targets.push(...model.beatFrames(e))
    for (const v of e.overlays) if (v.id !== model.selectedOverlay) { const at = e.anchorAt(v.clip, v.f); if (at != null) targets.push(at, at + v.dur) }
    const near = nearest(targets.filter((t) => t !== skip && Math.abs(t - f) * this.perFrame < 7), (t) => Math.abs(t - f))
    if (near != null) { this.snapLine = near; return near }
    return raw
  }

  /** `p` is { x, y } in the timeline. */
  mouseDown(p) {
    const { model } = this, e = model.shown
    if (!e) return
    const x = (f) => this.x(f), f = this.frameAt(p.x)
    if (p.x < LABELS) return
    const all = this.lanes(), lane = all.find((l) => p.y >= l.y - 3 && p.y <= l.y + l.height + 3)
    if (this.keys.shift) {
      const a = clamp(Math.trunc(f), 0, e.total - 1)
      this.drag = { kind: 'mark', from: a }
      model.set({ markIn: a, markOut: a + 1 })
      return
    }
    // A note marker sits just above the picture.
    const pictureTop = all.find((l) => l.kind === 'picture')?.y ?? 34
    if (p.y < pictureTop && p.y > pictureTop - 14) {
      const n = model.shownNotes.find((n) => { const at = model.editedFrame(n); return at != null && Math.abs(x(at) - p.x) < 8 })
      if (n) { model.selectNote(n); model.set({ tab: 'notes' }); return }
    }
    if (lane?.kind === 'picture' && model.canEdit) {
      const c = e.placed.find((c) => f >= c.at && f < c.end)
      if (c) {
        const left = this.keys.command ? e.placed.find((c) => c.end < e.total && Math.abs(x(c.end) - p.x) < 9) : null
        if (left) { this.drag = { kind: 'roll', clip: left.clip.id, start: p.x, by: 0 }; return }
        if (Math.abs(x(c.at) - p.x) < 7) { this.drag = { kind: 'trim', clip: c.clip.id, edge: 'in', from: c.clip.inF, to: c.clip.inF }; return }
        if (Math.abs(x(c.end) - p.x) < 7) { this.drag = { kind: 'trim', clip: c.clip.id, edge: 'out', from: c.clip.out, to: c.clip.out }; return }
        if (this.keys.option) { this.drag = { kind: 'slip', clip: c.clip.id, start: p.x, by: 0 }; return }
        model.set({ selectedClip: c.clip.id, selectedOverlay: null })
        model.pause(); model.seek(Math.trunc(f))
        this.drag = { kind: 'clip', clip: c.clip.id, start: p.x }
        this.needsDisplay = true
        return
      }
    }
    if (lane?.kind.startsWith('over:') && model.canEdit) {
      const row = this.overRows()[Number(lane.kind.slice(5))] ?? []
      const hit = row.findLast(([v, at]) => p.x >= x(at) - 4 && p.x <= x(at + v.dur) + 4)
      if (hit) {
        const [v, at] = hit
        model.set({ selectedOverlay: v.id, selectedClip: null, tab: 'media' })
        const a = x(at), b = x(Math.min(e.total, at + v.dur))
        if (b - a > 16 && (Math.abs(p.x - a) < 6 || Math.abs(p.x - b) < 6)) this.drag = { kind: 'overEdge', id: v.id, start: Math.abs(p.x - a) < 6, at, dur: v.dur, inF: v.inF }
        else this.drag = { kind: 'over', id: v.id, grab: f - at, at }
        this.held = p.x
        model.pause()
        if (model.frame < at || model.frame >= at + v.dur) model.seek(Math.max(at, Math.min(at + v.dur - 1, Math.trunc(f))))
        this.needsDisplay = true
        return
      }
    }
    if (lane?.kind === 'sounds' && model.canEdit) {
      const low = p.y - lane.y >= 11
      const s = e.sounds.findLast((s) => { const at = e.anchorAt(s.clip, s.f); return (s.kind === 'music') === low && at != null && p.x >= x(at) - 3 && p.x <= x(at + s.dur) + 3 })
      if (s) {
        const at = e.anchorAt(s.clip, s.f)
        this.drag = { kind: 'sound', id: s.id, grab: f - at, at }; this.held = p.x; this.readout = s.name; this.needsDisplay = true
        return
      }
    }
    model.pause()
    this.drag = { kind: 'scrub' }
    model.seek(this.snap(f))
  }

  mouseDragged(p) {
    const { model, drag: d } = this, e = model.shown
    if (!e || !d) return
    const f = clamp(this.frameAt(p.x), 0, e.total)
    switch (d.kind) {
      case 'scrub': model.seek(this.snap(f)); break
      case 'mark': {
        const b = clamp(this.snap(f), 0, e.total - 1)
        model.set({ markIn: Math.min(d.from, b), markOut: Math.max(d.from, b) + 1 })
        break
      }
      case 'trim': {
        const c = e.placed.find((c) => c.clip.id === d.clip)
        if (!c) return
        const side = d.edge === 'in' ? c.at : c.end, line = this.snap(f, side), delta = jsRound((line - side) * c.clip.rate)
        const m = model.media[c.clip.src], frames = m ? framesAt(m, e.fps) : c.clip.out
        const to = d.edge === 'in' ? Math.max(0, Math.min(c.clip.out - 1, d.from + delta)) : Math.max(c.clip.inF + 1, Math.min(frames, d.from + delta))
        this.drag = { ...d, to }
        this.readout = `${signed((d.edge === 'in' ? d.from - to : to - d.from) / e.fps)}s`
        this.snapLine = line
        break
      }
      case 'clip':
        if (Math.abs(p.x - d.start) > 10 && e.clips.length > 1) this.drag = { kind: 'move', clip: d.clip, index: Math.max(0, e.clips.findIndex((c) => c.id === d.clip)) }
        else model.seek(Math.trunc(f))
        break
      case 'move': {
        const others = e.placed.filter((c) => c.clip.id !== d.clip)
        let index = others.findIndex((c) => f < (c.at + c.end) / 2)
        if (index < 0) index = others.length
        this.drag = { ...d, index }
        this.snapLine = index < others.length ? others[index].at : others.at(-1)?.end ?? null
        this.readout = 'Move'
        break
      }
      case 'sound': case 'over':
        // A click that shakes a little is not a move.
        if (this.held != null && Math.abs(p.x - this.held) < 5) return
        this.held = null
        this.drag = { ...d, at: clamp(this.snap(f - d.grab), 0, e.total - 1) }
        this.signature = ''
        break
      case 'overEdge': {
        if (this.held != null && Math.abs(p.x - this.held) < 3) return
        this.held = null
        const v = e.overlays.find((v) => v.id === d.id), at = v && e.anchorAt(v.clip, v.f)
        if (at == null) return
        const m = v.src != null ? model.media[v.src] : null, film = m && m.picture == null, line = this.snap(f)
        if (d.start) {
          // The end stays; a video starts later or earlier in itself.
          const by = Math.max(film ? -v.inF : -at, Math.min(v.dur - 1, line - at)), to = Math.max(0, at + by)
          this.drag = { ...d, at: to, dur: v.dur - (to - at), inF: film ? Math.max(0, v.inF + to - at) : v.inF }
        } else {
          const most = film ? framesAt(m, e.fps) - v.inF : MAX_FRAMES
          this.drag = { ...d, at, dur: Math.max(1, Math.min(most, e.total - at, line - at)), inF: v.inF }
        }
        this.readout = `${(this.drag.dur / e.fps).toFixed(2)}s`
        this.signature = ''
        break
      }
      case 'slip': {
        const by = -jsRound((p.x - d.start) / this.perFrame) || 0
        this.drag = { ...d, by }
        this.readout = `Slip ${signed(by / e.fps)}s`
        break
      }
      case 'roll': {
        const by = jsRound((p.x - d.start) / this.perFrame) || 0
        this.drag = { ...d, by }
        this.readout = `Roll ${signed(by / e.fps)}s`
      }
    }
    this.needsDisplay = true
  }

  mouseUp() {
    const { model, drag: d } = this, e = model.shown
    this.drag = null; this.snapLine = null; this.readout = null
    this.needsDisplay = true
    switch (d?.kind) {
      case 'trim': if (d.to !== d.from) model.edit({ op: 'trim', clip: d.clip, edge: d.edge, to: d.to }); break
      case 'move': if (e?.clips.findIndex((c) => c.id === d.clip) !== d.index) model.edit({ op: 'move', clip: d.clip, index: d.index }); break
      case 'sound': {
        this.signature = ''
        const s = e?.sounds.find((s) => s.id === d.id)
        if (s && e.anchorAt(s.clip, s.f) !== d.at) model.edit({ op: 'sound', id: d.id, at: d.at })
        break
      }
      case 'over': {
        this.signature = ''
        const v = e?.overlays.find((v) => v.id === d.id)
        if (v && e.anchorAt(v.clip, v.f) !== d.at) model.change(d.id, { at: d.at })
        break
      }
      case 'overEdge': {
        this.signature = ''
        const v = e?.overlays.find((v) => v.id === d.id)
        if (v && v.dur !== d.dur) model.change(d.id, { dur: d.dur, ...(d.start ? { at: d.at, ...(v.src != null ? { in: d.inF } : {}) } : {}) })
        break
      }
      case 'slip': if (d.by !== 0) model.edit({ op: 'slip', clip: d.clip, by: d.by }); break
      case 'roll': if (d.by !== 0) model.edit({ op: 'roll', clip: d.clip, by: d.by })
    }
  }
  /** Windows took the pointer away: nothing is changed. */
  mouseLost() { this.drag = null; this.snapLine = null; this.readout = null; this.signature = ''; this.needsDisplay = true }

  // Dropped files and media

  draggingUpdated(p) {
    if (!this.model.canEdit || !this.model.shown) return false
    const { at, into } = this.place(p)
    this.snapLine = at; this.readout = into ? 'Into the Film' : 'Over the Film'; this.needsDisplay = true
    return true
  }
  draggingExited() { this.snapLine = null; this.readout = null; this.needsDisplay = true }
  /** On the picture it goes into the film, at the nearest cut when one is near; anywhere else it lies over it. */
  place(p) {
    const f = clamp(this.frameAt(p.x), 0, this.total), lane = this.lanes().find((l) => l.kind === 'picture')
    const into = !!lane && p.y >= lane.y - 2 && p.y <= lane.y + lane.height + 2
    const cut = into ? nearest((this.model.shown?.placed ?? []).flatMap((c) => [c.at, c.end]), (c) => Math.abs(c - f)) : null
    if (cut != null && Math.abs(this.x(cut) - p.x) < 14) return { at: cut, into: true }
    return { at: into ? Math.trunc(f) : Math.min(this.total - 1, Math.trunc(f)), into }
  }
  async drop(p, text, files) {
    const { at, into } = this.place(p), { model } = this
    this.draggingExited()
    const put = (id) => into ? model.insertMedia(id, at) : model.layMedia(id, at)
    if (text?.startsWith('montart-media:')) { put(text.slice(14)); return true }
    if (!files.length) return false
    // Put in from the last to the first, so that they stand in the order they were dropped.
    for (const id of (await model.take(files)).toReversed()) put(id)
    return true
  }

  /** Deltas as the browser gives them: down and right are more. A pinch arrives as a wheel with Ctrl held. */
  scrollWheel(p, dx, dy, zooming) {
    // One notch of a wheel is a hundred points here; it zooms by a quarter, and fingers zoom as they move.
    if (zooming) this.setZoom(this.zoomLevel * Math.exp(-clamp(dy, -22, 22) * 0.01), this.frameAt(p.x))
    else {
      const d = Math.abs(dx) > Math.abs(dy) ? dx : dy
      this.offset = this.clampOffset(this.offset + d / this.perFrame)
      this.signature = ''; this.needsDisplay = true
    }
  }
}

function round(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), r) }

/** The timeline as it stands in the window. */
export function TimelinePanel(model) {
  const view = new TimelineView(model), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
  canvas.className = 'timeline-canvas'; canvas.tabIndex = -1
  canvas.setAttribute('role', 'group'); canvas.setAttribute('aria-label', 'Timeline')
  const host = document.createElement('div')
  host.className = 'timeline-panel'
  host.append(canvas)
  host.view = view

  const at = (e) => { const r = canvas.getBoundingClientRect(); view.keys = { shift: e.shiftKey, command: e.ctrlKey || e.metaKey, option: e.altKey }; return { x: e.clientX - r.left, y: e.clientY - r.top } }
  let pointer = null
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointer !== null) return
    e.preventDefault()
    canvas.focus({ preventScroll: true })
    pointer = e.pointerId; canvas.setPointerCapture(pointer)
    view.mouseDown(at(e))
  })
  canvas.addEventListener('pointermove', (e) => { if (e.pointerId === pointer) view.mouseDragged(at(e)) })
  canvas.addEventListener('pointerup', (e) => { if (e.pointerId === pointer && e.button === 0) { pointer = null; at(e); view.mouseUp() } })
  canvas.addEventListener('lostpointercapture', () => { if (pointer !== null) { pointer = null; view.mouseLost() } })
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.trackWidth : 1
    view.scrollWheel(at(e), e.deltaX * k, e.deltaY * k, e.ctrlKey || e.metaKey)
  }, { passive: false })

  const over = (e) => {
    if (![...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/plain')) return
    e.preventDefault(); e.stopPropagation()
    e.dataTransfer.dropEffect = view.draggingUpdated(at(e)) ? 'copy' : 'none'
  }
  canvas.addEventListener('dragenter', over)
  canvas.addEventListener('dragover', over)
  canvas.addEventListener('dragleave', () => view.draggingExited())
  canvas.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation()
    if (!model.canEdit || !model.shown) { view.draggingExited(); return }
    const files = [...e.dataTransfer.files]
    view.drop(at(e), e.dataTransfer.getData('text/plain'), files).catch((error) => model.say(error))
  })

  const fit = () => {
    const r = host.getBoundingClientRect(), scale = window.devicePixelRatio || 1
    if (r.width === view.bounds.width && r.height === view.bounds.height && scale === view.scale) return
    view.bounds = { width: r.width, height: r.height }; view.scale = scale
    canvas.width = Math.round(r.width * scale); canvas.height = Math.round(r.height * scale)
    view.offset = view.clampOffset(view.offset)
    view.family = getComputedStyle(host).fontFamily
    view.needsDisplay = true
  }
  const change = () => view.refresh()
  let link = 0
  const step = () => { link = 0; if (!host.isConnected) { model.removeEventListener('change', change); return } fit(); view.step(ctx); link = requestAnimationFrame(step) }
  // It listens only while it stands in the window, and again when it is put back.
  new ResizeObserver(() => { if (host.isConnected && !link) { model.addEventListener('change', change); view.refresh(); step() } }).observe(host)
  return host
}
