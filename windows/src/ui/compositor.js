// Draws every frame of the film: the clip, the clip it is joined to, what is laid over it, and the words.
// The player, the pictures Montazhier sees and the export all go through here, so they show the same film.
// Places are counted in pixels from the top left.
import { Brush, Effects, common, whole } from './effects.js';
import { Builder, isJoined, joinLength } from './mix.js';
import { Overlay } from './overlay.js';
import { Person } from './vision.js';

const NONE = [0, 0, 0, 0];
const turnOf = angle => { const a = angle * Math.PI / 180; return [Math.cos(a), Math.sin(a)]; };
/** A matrix for the card from what a function does to three points. */
function matrix(to) { const o = to(0, 0), x = to(1, 0), y = to(0, 1); return [x[0] - o[0], x[1] - o[1], 0, y[0] - o[0], y[1] - o[1], 0, o[0], o[1], 1]; }
const hex = s => { const n = parseInt(String(s).slice(1), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

export const Painter = {
  /** Where an overlay is at a frame of its own time, in pixels from the top left: { x, y, width, height }. The editor's handles use the same numbers. */
  box(v, i, media, size) {
    const k = Math.min(1, Math.max(0, i / Math.max(1, v.dur - 1))), e = k * k * (3 - 2 * k), go = key => v[key] + ((v.to?.[key] ?? v[key]) - v[key]) * e;
    const x = go('x'), y = go('y'), w = go('w'), bw = w * size.width;
    const bh = v.h != null ? v.h * size.height * (v.w > 0 ? w / v.w : 1) : media ? bw * media.height / Math.max(1, media.width) : bw * 0.35;
    return { x: x * size.width - bw / 2, y: y * size.height - bh / 2, width: bw, height: bh };
  },
  /** Where a clip's picture lies in the frame and which part of it: `at` takes a place in the film to a place in the picture, 0 to 1. */
  fit(clip, w0, h0, k, size, { crop = null, soft = false } = {}) {
    const turn = ((clip.turn ?? 0) % 360 + 360) % 360, side = turn === 90 || turn === 270, w = side ? h0 : w0, h = side ? w0 : h0;
    const z = clip.zoomAt(k);
    let x = 0, y = 0, cw = w, ch = h;
    if (z && z.scale > 1) {
      // The focus point is the middle of what stays visible, kept inside the picture.
      cw = w / z.scale; ch = h / z.scale;
      x = Math.min(w - cw, Math.max(0, z.x * w - cw / 2)); y = Math.min(h - ch, Math.max(0, z.y * h - ch / 2));
    }
    const s = crop != null && !soft ? Math.max(size.width / cw, size.height / ch) : Math.min(size.width / cw, size.height / ch), iw = cw * s, ih = ch * s;
    const dx = crop != null && !soft ? -Math.min(Math.max(0, iw - size.width), Math.max(0, crop * iw - size.width / 2)) : (size.width - iw) / 2;
    const box = whole({ x: dx, y: (size.height - ih) / 2, w: iw, h: ih });
    const at = (px, py) => {
      let a = (x + (px - box.x) / box.w * cw) / w, b = (y + (py - box.y) / box.h * ch) / h;
      if (clip.flip) a = 1 - a;
      return turn === 90 ? [b, 1 - a] : turn === 180 ? [1 - a, 1 - b] : turn === 270 ? [1 - b, a] : [a, b];
    };
    return { box, at, shrink: s };
  },
};

/** Knows the whole film and draws any one frame of it. */
export class Compositor {
  #textures = new Map(); #words = new Map(); #pictures = new Map(); #build = 0;
  constructor(canvas = null) {
    this.canvas = canvas ?? new OffscreenCanvas(16, 16);
    this.brush = new Brush(this.canvas);
    this.brush.onRestored = () => { this.#textures.clear(); this.#words.clear(); for (const p of this.#pictures.values()) p.tex = null; this.onRestored?.(); };
    this.built = null;
  }
  /** `edit` with its `media`, or a whole build input (see Builder.build). `more` adds to it: words, size, crop, path, soft. */
  async load(edit, media = null, more = {}) {
    const mine = ++this.#build;
    const input = edit?.edit ? { ...edit, ...more } : { edit, sources: media, ...more };
    const built = input.built ?? await Builder.build(input), e = built.edit, wanted = new Map();
    for (const src of new Set([...e.clips.map(c => c.src), ...built.laid.filter(x => x[0].kind === 'media').map(x => x[0].src)])) { const m = input.sources[src]; if (m?.picture) wanted.set(m.picture, m); }
    for (const url of wanted.keys()) if (!this.#pictures.has(url)) {
      try { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); this.#pictures.set(url, { bitmap: await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none' }), tex: null }); } catch { /* like the Mac: a picture that cannot be read is not laid over the film */ }
    }
    if (e.clips.some(c => c.backdrop > 0) || e.overlays.some(v => v.person) || e.texts.some(t => t.behind)) await Person.ready().catch(error => console.warn(error.message));
    if (mine !== this.#build) return built;
    for (const [url, p] of this.#pictures) if (!wanted.has(url)) { this.brush.drop(p.tex); p.bitmap.close(); this.#pictures.delete(url); }
    this.built = built; this.input = input; this.size = built.size;
    this.words = new Overlay(e, input.words ?? {}, this.size);
    if (this.canvas.width !== this.size.width) this.canvas.width = this.size.width;
    if (this.canvas.height !== this.size.height) this.canvas.height = this.size.height;
    return built;
  }
  close() { this.#build++; for (const p of this.#pictures.values()) p.bitmap.close(); this.#pictures.clear(); this.brush.close(); }

  /** Shows frame `f` on the canvas. `sources` gives the picture of a slot ('main', 'tail', 'lane:<id>'): an object, a Map or a function. */
  draw(f, sources) { this.#paint(f, sources, image => this.brush.run('show', { x: 0, y: 0, w: this.size.width, h: this.size.height }, { A: image, flip: 1 }, { onto: 'canvas' })); }
  /** Frame `f` as RGBA, top row first. */
  pixels(f, sources) { return this.#paint(f, sources, image => this.brush.read(this.brush.run('show', { x: 0, y: 0, w: this.size.width, h: this.size.height }, { A: image, flip: 0 }, { onto: 'bytes' }))); }

  #paint(f, sources, end) {
    const get = typeof sources === 'function' ? sources : sources instanceof Map ? s => sources.get(s) : s => sources?.[s];
    const b = this.brush;
    if (b.lost || !this.built) return null;
    try { return end(this.#film(f, get)); } finally { b.done(); }
  }

  #film(f, get) {
    const b = this.brush, { size, built } = this, all = { x: 0, y: 0, w: size.width, h: size.height }, placed = built.placed;
    const black = () => b.run('shape', all, { box: { x: -9, y: -9, w: 1, h: 1 }, round: 0, alpha: 0, turn: [1, 0] });
    let out = null;
    const spot = placed.find(p => f >= p.at && f < p.end) ?? placed.at(-1);
    if (spot) {
      const i = f - spot.at, wide = Effects.wide(spot, f), source = this.#source('main', spot.clip.src, get);
      let image = source ? this.#scene(spot, source, f, i / Math.max(1, spot.end - spot.at - 1), wide) : null;
      const d = joinLength(spot);
      if (isJoined(spot) && i < d) {
        const before = placed[spot.index - 1], px = this.#source('tail', before.clip.src, get);
        if (px) image = Effects.join(b, spot.clip.enter.type, this.#onBlack(this.#scene(before, px, f, 1)), this.#onBlack(image ?? black()), (i + 1) / (d + 1), size);
      }
      image ??= this.#onBlack(black());
      out = this.#onBlack(Effects.edges(b, spot, image, f, size));
    }
    out ??= this.#onBlack(black());
    if (this.words.hasBehind(f)) {
      const text = this.words.image(f, true);
      if (text.length) {
        const mask = this.#mask(out);
        let under = out;
        for (const t of text) under = this.#word(t, under);
        out = mask ? b.run('masked', all, { A: out, B: under, K: mask }) : under;
      }
    }
    for (const [v, at] of built.laid) if (f >= at && f < at + v.dur) out = this.#lay(v, f - at, out, get);
    for (const t of this.words.image(f)) out = this.#word(t, out);
    return out;
  }
  #onBlack(image) { return this.#over(image, this.#black(), 0, { x: 0, y: 0, w: this.size.width, h: this.size.height }); }
  #black() { return { tex: this.brush.black, rect: { x: -1e6, y: -1e6, w: 2e6, h: 2e6 } }; }

  /** The texture of what is on a slot now. */
  #source(slot, src, get) {
    const m = this.input.sources[src], b = this.brush;
    if (m?.picture && this.#pictures.has(m.picture)) { const p = this.#pictures.get(m.picture); return p.tex ??= b.upload(p.bitmap, null, { mips: true }); }
    const now = get(slot);
    if (!now) return null;
    const old = this.#textures.get(slot);
    if (old && old.of === now && old.stamp !== undefined && old.stamp === now.stamp) return old;
    const w = now.videoWidth ?? now.displayWidth ?? now.width, t = b.upload(now, old ?? null, { mips: w > this.size.width * 1.6 });
    if (!t) return null;
    t.of = now; t.stamp = now.stamp;
    this.#textures.set(slot, t);
    return t;
  }

  /** One clip as it fills the frame: turned, zoomed, fitted and coloured. */
  #scene(spot, source, f, k, wide = false) {
    const b = this.brush, { size, input } = this, clip = spot.clip, all = { x: 0, y: 0, w: size.width, h: size.height }, soft = !!input.soft;
    // Where to look: along the path when there is one.
    const crop = input.path?.length ? input.path[Math.min(input.path.length - 1, Math.max(0, f))] : input.crop ?? null;
    const { box, at } = Painter.fit(clip, source.w, source.h, k, size, { crop, soft });
    let image = b.run('place', wide ? box : common(box, all), { A: source.tex, M: matrix(at), alpha: 1, round: -1, keyed: 0, masked: 0, mips: source.mips ? 1 : 0 }, { box });
    if (clip.backdrop > 0) {
      const mask = this.#mask(image);
      if (mask) image = b.run('masked', image.rect, { A: image, B: Effects.soft(b, image, clip.backdrop * box.w * 0.025), K: mask }, { box });
    }
    if (soft && (box.w < size.width - 1 || box.h < size.height - 1)) {
      const s = Math.max(size.width / box.w, size.height / box.h) * 1.08, mid = [box.x + box.w / 2, box.y + box.h / 2];
      const big = b.run('over', all, { A: image, B: b.white, b: { x: -9e6, y: 0, w: 1, h: 1 }, scale: s, about: mid, shift: [size.width / 2 - mid[0], size.height / 2 - mid[1]], alpha: 1, tint: NONE, mode: 0 });
      image = b.run('over', all, { A: image, B: Effects.soft(b, big, size.width * 0.035), scale: 1, alpha: 1, about: [0, 0], shift: [0, 0], tint: [-0.08, -0.08, -0.08, 0], mode: 0 });
    }
    return clip.look ? Effects.look(b, clip.look, image, f) : image;
  }

  /** Where the person is, as a picture that fits over `image`. Null when nobody could be looked for. */
  #mask(image) {
    const b = this.brush, r = image.rect;
    if (r.w < 8 || r.h < 8 || !Person.on) return null;
    const s = Math.min(1, 512 / Math.max(r.w, r.h)), small = b.run('show', r, { A: Effects.soft(b, image, 0.4 / s), flip: 0 }, { onto: 'bytes', detail: s });
    const found = Person.mask({ data: b.read(small), width: small.w, height: small.h });
    if (!found) return null;
    const old = this.#textures.get('mask'), t = b.upload(found, old ?? null, { plain: true });
    this.#textures.set('mask', t);
    // Copied, because the next one takes its place.
    return { ...b.run('copy', r, { A: t.tex, a: r, clampA: 1 }), rect: r };
  }

  #texture(key, canvas) {
    let t = this.#words.get(key);
    if (t) { this.#words.delete(key); this.#words.set(key, t); return t; }
    t = this.brush.upload(canvas);
    this.#words.set(key, t);
    if (this.#words.size > 40) { const [k, old] = this.#words.entries().next().value; this.#words.delete(k); this.brush.drop(old); }
    return t;
  }
  #word(t, under) {
    const b = this.brush, all = under.rect, s = t.scale, [cx, cy] = t.about, tex = this.#texture(t.key, t.canvas);
    const at = (x, y) => [((x - cx) / s + cx - t.x) / t.w, ((y - t.down - cy) / s + cy - t.y) / t.h];
    return this.#over(b.run('place', all, { A: tex.tex, M: matrix(at), alpha: t.alpha, round: -1, keyed: 0, masked: 0, mips: 0 }), under);
  }
  #over(image, under, mode = 0, rect = under.rect) { return this.brush.run('over', rect, { A: image, B: under, scale: 1, alpha: 1, about: [0, 0], shift: [0, 0], tint: NONE, mode }); }

  #lay(v, i, under, get) {
    const b = this.brush, { size, built } = this, fps = built.fps;
    // In over a third of a second and out over a quarter, never more than half of a short one.
    let alpha = v.opacity ?? 1, scale = 1, dx = 0, dy = 0;
    if (v.move) {
      const a = Math.min(1, (i + 1) / Math.max(1, Math.min(fps * 0.33, v.dur / 2))), z = Math.min(1, (v.dur - i) / Math.max(1, Math.min(fps * 0.25, v.dur / 2))), ease = 1 - (1 - a) ** 3;
      switch (v.move) {
        case 'pop': alpha *= Math.min(1, a * 2) * z; scale = a < 1 ? 0.6 + 0.4 * (1 + 2.7 * (a - 1) ** 3 + 1.7 * (a - 1) ** 2) : 1; break;
        case 'rise': alpha *= ease * z; dy = 0.08 * size.height * (1 - ease); break;
        case 'left': alpha *= z; dx = -(1 - ease) * size.width; break;
        case 'right': alpha *= z; dx = (1 - ease) * size.width; break;
        default: alpha *= ease * z;
      }
    }
    if (alpha <= 0.001) return under;
    const m = v.src ? this.input.sources[v.src] : null, r0 = Painter.box(v, i, m?.size ?? null, size);
    if (r0.width < 1 || r0.height < 1) return under;
    const r = { w: r0.width * scale, h: r0.height * scale };
    r.x = r0.x + dx + (r0.width - r.w) / 2; r.y = r0.y + dy + (r0.height - r.h) / 2;
    const round = (v.round ?? 0) * Math.min(r.w, r.h) / 2, turn = turnOf(v.angle ?? 0), cx = r.x + r.w / 2, cy = r.y + r.h / 2, all = under.rect;
    const mask = (a = 1) => b.run('shape', all, { box: r, round, alpha: a, turn });
    switch (v.kind) {
      case 'media': {
        if (!m || (m.picture && !this.#pictures.has(m.picture))) return under;
        const source = this.#source(`lane:${v.id}`, v.src, get);
        if (!source) return under;
        let cut = null;
        if (v.person) {
          const w = Math.min(1, 512 / Math.max(source.w, source.h)), rect = { x: 0, y: 0, w: Math.max(8, Math.round(source.w * w)), h: Math.max(8, Math.round(source.h * w)) };
          cut = this.#mask(b.run('place', rect, { A: source.tex, M: matrix((x, y) => [x / rect.w, y / rect.h]), alpha: 1, round: -1, keyed: 0, masked: 0, mips: source.mips ? 1 : 0 }));
        }
        // Fills its box; what does not fit is cut away evenly.
        const s = Math.max(r.w / source.w, r.h / source.h), iw = source.w * s, ih = source.h * s;
        const at = (x, y) => { const px = x - cx, py = y - cy, a = (px * turn[0] + py * turn[1]) / iw + 0.5, c = (py * turn[0] - px * turn[1]) / ih + 0.5; return [v.flip ? 1 - a : a, c]; };
        const blur = size.height * 0.018, pad = v.shadow ? Math.ceil(blur * 3 + size.height * 0.01) : 0, rect = { x: -pad, y: -pad, w: all.w + pad * 2, h: all.h + pad * 2 };
        const key = v.key ? [...hex(v.key.color), v.key.range] : NONE;
        let image = b.run('place', rect, { A: source.tex, K: cut ? cut.tex : b.white, M: matrix(at), box: r, round, turn, alpha: 1, keyed: v.key ? 1 : 0, key, masked: cut ? 1 : 0, mips: source.mips && s < 0.7 ? 1 : 0 });
        if (v.shadow) {
          const dark = Effects.soft(b, b.run('dark', rect, { A: image, k: 0.55 }), blur), down = size.height * 0.01;
          image = b.run('over', rect, { A: image, B: b.run('over', rect, { A: dark, B: b.white, b: { x: -9e6, y: 0, w: 1, h: 1 }, scale: 1, alpha: 1, about: [0, 0], shift: [-turn[1] * down, turn[0] * down], tint: NONE, mode: 0 }), scale: 1, alpha: 1, about: [0, 0], shift: [0, 0], tint: NONE, mode: 0 });
        }
        const mode = { screen: 1, multiply: 2, overlay: 3, soft: 4, add: 5 }[v.blend] ?? 0;
        return b.run('over', all, { A: image, B: under, scale: 1, alpha: alpha >= 0.999 ? 1 : alpha, about: [0, 0], shift: [0, 0], tint: NONE, mode });
      }
      case 'blur': case 'pixel': {
        const wide = Math.max(1, (v.amount ?? 0.6) * size.width * 0.04);
        const changed = v.kind === 'blur' ? Effects.soft(b, under, wide) : b.run('tiles', all, { A: under, s: Math.max(2, wide), c: [cx, cy] });
        return b.run('masked', all, { A: changed, B: under, K: mask(alpha) });
      }
      case 'spot': return b.run('spot', all, { A: under, K: Effects.soft(b, mask(), size.height * 0.008), dark: (v.amount ?? 0.65) * alpha });
      default: {
        const line = Math.max(2, (v.amount ?? 0.35) * Math.min(size.width, size.height) * 0.03);
        // An arrow and a line draw themselves; the point is at the right end before it is turned.
        const grow = v.kind === 'arrow' ? 1 - (1 - Math.min(1, (i + 1) / Math.max(1, Math.min(fps * 0.4, v.dur / 2)))) ** 3 : 1;
        const key = JSON.stringify(['shape', v.kind, r, line, round, grow, v.angle ?? 0, v.color]);
        const tex = this.#texture(key, this.#words.has(key) ? null : drawShape(v.kind, r, { line, round, grow, angle: v.angle ?? 0, color: v.color ?? '#ff6a5c' }, size));
        return this.#over(b.run('place', all, { A: tex.tex, M: matrix((x, y) => [x / size.width, y / size.height]), alpha, round: -1, keyed: 0, masked: 0, mips: 0 }), under);
      }
    }
  }
}

/** A line drawing on a canvas as large as the film. */
function drawShape(kind, r, { line, round, grow, angle, color }, size) {
  const canvas = new OffscreenCanvas(size.width, size.height), c = canvas.getContext('2d');
  c.translate(r.x + r.w / 2, r.y + r.h / 2); c.rotate(angle * Math.PI / 180);
  c.strokeStyle = color; c.lineWidth = line; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  if (kind === 'ring') c.ellipse(0, 0, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'arrow') {
    const from = -r.w / 2, tip = from + r.w * grow, head = Math.min(line * 3.2, r.w * 0.4);
    c.moveTo(from, 0); c.lineTo(tip, 0); c.moveTo(tip - head, -head * 0.75); c.lineTo(tip, 0); c.lineTo(tip - head, head * 0.75);
  } else c.roundRect(-r.w / 2, -r.h / 2, r.w, r.h, Math.min(round, Math.min(r.w, r.h) / 2));
  c.stroke();
  return canvas;
}
