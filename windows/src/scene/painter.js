// Draws what a script asks for, on canvases, in the order the script gave. Whatever is blurred, mixed or masked is drawn on a
// sheet of its own first. Loading this file touches no canvas, so that its outlines can be used anywhere.
import { EditError, Mark, number, words, flag, numbers } from './parts.js';
import { Type } from './type.js';
import { Effects2D, Card } from './effects2D.js';
import { Footage, Shaders } from './footage.js';
import { Reel } from './reel.js';

const real = (v) => typeof v === 'number' && Number.isFinite(v);
const RAD = Math.PI / 180;
// Matrices are [a, b, c, d, e, f] as on a canvas, y down. mul(a, b) does b first.
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const det = (m) => m[0] * m[3] - m[1] * m[2];
const LAYERED = ['blur', 'glow', 'shadow', 'mix', 'mask', 'effects', 'tint'];
const MIXES = { add: 'lighter', screen: 'screen', multiply: 'multiply', overlay: 'overlay', soft: 'soft-light', difference: 'difference', darken: 'darken', lighten: 'lighten', dodge: 'color-dodge', burn: 'color-burn' };

/** An outline: a list of ['M', x, y], ['L', x, y], ['Q', cx, cy, x, y], ['C', c1x, c1y, c2x, c2y, x, y] and ['Z']. */
export class Path {
  constructor(ops = []) { this.ops = ops; }
  move(x, y) { this.ops.push(['M', x, y]); return this; }
  line(x, y) { this.ops.push(['L', x, y]); return this; }
  quad(a, b, x, y) { this.ops.push(['Q', a, b, x, y]); return this; }
  curve(a, b, c, d, x, y) { this.ops.push(['C', a, b, c, d, x, y]); return this; }
  close() { this.ops.push(['Z']); return this; }
  get isEmpty() { return this.ops.length === 0; }
  /** Straight pieces: one list of [x, y] for each part. */
  flatten(quads = 24, cubics = 32) {
    const lines = [];
    let at = [0, 0];
    for (const o of this.ops) {
      const l = lines.at(-1);
      switch (o[0]) {
        case 'M': at = [o[1], o[2]]; lines.push([at]); break;
        case 'L': at = [o[1], o[2]]; l.push(at); break;
        case 'Q': { const s = at, z = [o[3], o[4]]; for (let i = 1; i <= quads; i++) { const t = i / quads, u = 1 - t; l.push([u * u * s[0] + 2 * t * u * o[1] + t * t * z[0], u * u * s[1] + 2 * t * u * o[2] + t * t * z[1]]); } at = z; break; }
        case 'C': { const s = at, z = [o[5], o[6]]; for (let i = 1; i <= cubics; i++) { const t = i / cubics, u = 1 - t, p = u * u * u, q = 3 * u * u * t, r = 3 * u * t * t, w = t * t * t; l.push([p * s[0] + q * o[1] + r * o[3] + w * z[0], p * s[1] + q * o[2] + r * o[4] + w * z[1]]); } at = z; break; }
        default: if (l?.length) { at = l[0]; l.push(at); }
      }
    }
    return lines;
  }
  /** The box around it, tight, or null for nothing. */
  get box() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, at = [0, 0], start = [0, 0];
    const see = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const o of this.ops) {
      if (o[0] === 'Z') { at = start; continue; }
      const z = [o.at(-2), o.at(-1)];
      see(z[0], z[1]);
      if (o[0] === 'M') start = z;
      for (const k of [0, 1]) {
        const turns = [];
        if (o[0] === 'Q') { const a = at[k], b = o[1 + k], c = z[k], d = a - 2 * b + c; if (Math.abs(d) > 1e-12) turns.push((a - b) / d); }
        if (o[0] === 'C') {
          const p0 = at[k], p1 = o[1 + k], p2 = o[3 + k], p3 = z[k], a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
          if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) turns.push(-c / b); } else { const q = b * b - 4 * a * c; if (q >= 0) turns.push((-b + Math.sqrt(q)) / (2 * a), (-b - Math.sqrt(q)) / (2 * a)); }
        }
        for (const t of turns) if (t > 0 && t < 1) {
          const u = 1 - t, f = (i) => o[0] === 'Q' ? u * u * at[i] + 2 * t * u * o[1 + i] + t * t * z[i] : u * u * u * at[i] + 3 * u * u * t * o[1 + i] + 3 * u * t * t * o[3 + i] + t * t * t * z[i];
          see(f(0), f(1));
        }
      }
      at = z;
    }
    return x0 > x1 ? null : { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  get path2D() {
    if (this.made) return this.made;
    const p = new Path2D();
    for (const o of this.ops) switch (o[0]) {
      case 'M': p.moveTo(o[1], o[2]); break; case 'L': p.lineTo(o[1], o[2]); break;
      case 'Q': p.quadraticCurveTo(o[1], o[2], o[3], o[4]); break; case 'C': p.bezierCurveTo(o[1], o[2], o[3], o[4], o[5], o[6]); break;
      default: p.closePath();
    }
    return (this.made = p);
  }
  static rect(x, y, w, h) { return new Path([['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']]); }
  static ellipse(cx, cy, rx, ry) {
    const k = 0.5522847498307936, p = new Path();
    return p.move(cx + rx, cy).curve(cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry).curve(cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy)
      .curve(cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry).curve(cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy).close();
  }
  static rounded(x, y, w, h, r) {
    const k = r * (1 - 0.5522847498307936), X = x + w, Y = y + h;
    return new Path().move(x + r, y).line(X - r, y).curve(X - k, y, X, y + k, X, y + r).line(X, Y - r).curve(X, Y - k, X - k, Y, X - r, Y).line(x + r, Y).curve(x + k, Y, x, Y - k, x, Y - r).line(x, y + r).curve(x, y + k, x + k, y, x + r, y).close();
  }
  /** Corners that ease into their sides. */
  static squircle(x, y, w, h, round) {
    const X = x + w, Y = y + h;
    if (round >= Math.min(w, h) / 2 - 0.01) return Path.rounded(x, y, w, h, round);
    const k = Math.min(round * 1.28, Math.min(w, h) / 2), g = k * 0.32;
    return new Path().move(x + k, y).line(X - k, y).curve(X - g, y, X, y + g, X, y + k).line(X, Y - k).curve(X, Y - g, X - g, Y, X - k, Y).line(x + k, Y).curve(x + g, Y, x, Y - g, x, Y - k).line(x, y + k).curve(x, y + g, x + g, y, x + k, y).close();
  }
  /** The part of a line between two shares of its length. */
  static trimmed(p, a, b) {
    a = Math.max(0, Math.min(1, a)); b = Math.max(0, Math.min(1, b));
    if (a <= 0 && b >= 1) return p;
    const out = new Path();
    if (b <= a) return out;
    const lines = p.flatten();
    let whole = 0, gone = 0;
    for (const l of lines) for (let i = 1; i < l.length; i++) whole += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
    const from = a * whole, to = b * whole;
    for (const l of lines) {
      let open = false;
      for (let i = 1; i < l.length; i++) {
        const s = l[i - 1], e = l[i], d = Math.hypot(e[0] - s[0], e[1] - s[1]), x = Math.max(from, gone), y = Math.min(to, gone + d);
        if (d > 0 && y > x) {
          const pt = (v) => { const k = (v - gone) / d; return [s[0] + (e[0] - s[0]) * k, s[1] + (e[1] - s[1]) * k]; };
          if (!open) { out.move(...pt(x)); open = true; }
          out.line(...pt(y));
        }
        gone += d;
      }
    }
    return out;
  }
}

/** Outlines as every drawing program writes them. */
export const SVG = {
  path(s) {
    const p = new Path(), u = String(s).slice(0, 500_000);
    let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, last = null, lastQ = null;
    const skip = () => { while (i < u.length && (u[i] === ',' || /\s/.test(u[i]))) i++; };
    const num = () => {
      skip(); const from = i; let dot = false, e = false;
      while (i < u.length) {
        const c = u[i];
        if (c >= '0' && c <= '9') { /* goes on */ } else if (c === '.' && !dot && !e) dot = true; else if ((c === '-' || c === '+') && (i === from || u[i - 1] === 'e' || u[i - 1] === 'E')) { /* a sign */ } else if ((c === 'e' || c === 'E') && i > from && !e) e = true; else break;
        i++;
      }
      const t = u.slice(from, i), d = t === '' ? NaN : Number(t);
      if (!Number.isFinite(d)) throw new EditError(`that outline cannot be read near character ${from}`);
      return d;
    };
    const flagged = () => { skip(); if (u[i] !== '0' && u[i] !== '1') throw new EditError('that outline has a broken arc'); return u[i++] === '1'; };
    const letter = (c) => c !== undefined && /[A-Za-z]/.test(c);
    for (;;) {
      skip(); if (i >= u.length) break;
      if (letter(u[i])) cmd = u[i++]; else if (!cmd) throw new EditError('an outline starts with M');
      const rel = cmd >= 'a', ox = rel ? x : 0, oy = rel ? y : 0, point = () => { const a = num(), b = num(); return [ox + a, oy + b]; };
      let c = null, q = null;
      const what = cmd.toLowerCase();
      if (what === 'm') { [x, y] = point(); sx = x; sy = y; p.move(x, y); cmd = rel ? 'l' : 'L'; }
      else if (what === 'z') {
        p.close(); x = sx; y = sy; cmd = ''; skip();
        if (i < u.length && !letter(u[i])) throw new EditError('that outline goes on after it was closed');
        if (i < u.length && u[i].toLowerCase() !== 'm') p.move(x, y);
      } else {
        if (p.isEmpty) throw new EditError('an outline starts with M');
        switch (what) {
          case 'l': [x, y] = point(); p.line(x, y); break;
          case 'h': x = num() + ox; p.line(x, y); break;
          case 'v': y = num() + oy; p.line(x, y); break;
          case 'c': { const a = point(), b = point(); [x, y] = point(); p.curve(...a, ...b, x, y); c = b; break; }
          case 's': { const a = last ? [2 * x - last[0], 2 * y - last[1]] : [x, y], b = point(); [x, y] = point(); p.curve(...a, ...b, x, y); c = b; break; }
          case 'q': { const a = point(); [x, y] = point(); p.quad(...a, x, y); q = a; break; }
          case 't': { const a = lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y]; [x, y] = point(); p.quad(...a, x, y); q = a; break; }
          case 'a': { const rx = Math.abs(num()), ry = Math.abs(num()), turn = num(), large = flagged(), way = flagged(), to = point(); arc(p, x, y, to[0], to[1], rx, ry, turn, large, way); [x, y] = to; break; }
          default: throw new EditError('that outline has an unknown letter');
        }
      }
      last = c; lastQ = q;
    }
    return p;
  },
};
function arc(p, ax, ay, bx, by, rx, ry, turn, large, way) {
  if (rx < 1e-9 || ry < 1e-9 || (ax === bx && ay === by)) { p.line(bx, by); return; }
  const f = turn * RAD, co = Math.cos(f), si = Math.sin(f), dx = (ax - bx) / 2, dy = (ay - by) / 2, x = co * dx + si * dy, y = co * dy - si * dx, big = x * x / (rx * rx) + y * y / (ry * ry);
  if (big > 1) { rx *= Math.sqrt(big); ry *= Math.sqrt(big); }
  const under = rx * rx * y * y + ry * ry * x * x, left = Math.max(0, (rx * rx * ry * ry - under) / under), k = (large === way ? -1 : 1) * Math.sqrt(left), cx = k * rx * y / ry, cy = -k * ry * x / rx, mx = (ax + bx) / 2, my = (ay + by) / 2;
  const from = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let d = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - from;
  if (way && d < 0) d += 2 * Math.PI; else if (!way && d > 0) d -= 2 * Math.PI;
  // In quarters at most, each a curve.
  const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9)), step = d / n, h = 4 / 3 * Math.tan(step / 4), put = (u, v) => { const X = u * rx + cx, Y = v * ry + cy; return [co * X - si * Y + mx, si * X + co * Y + my]; };
  for (let i = 0; i < n; i++) {
    const a = from + step * i, b = a + step, end = i === n - 1 ? [bx, by] : put(Math.cos(b), Math.sin(b));
    p.curve(...put(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), ...put(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), ...end);
  }
}

/** [red, green, blue, opacity], each 0 to 1. */
export function color(j) {
  if (Array.isArray(j) && j.length >= 3) return [0, 1, 2, 3].map((i) => typeof j[i] === 'number' ? j[i] : i === 3 ? 1 : 0);
  let h = (typeof j === 'string' ? j : typeof j?.colors?.[0] === 'string' ? j.colors[0] : '#ffffff').replaceAll('#', '');
  if (h.length < 6) h = [...h].map((c) => c + c).join('');
  const v = /^[0-9a-f]{1,16}$/i.test(h) ? BigInt(`0x${h}`) : 0xffffffn, part = (s) => Number((v >> s) & 255n) / 255;
  return h.length >= 8 ? [part(24n), part(16n), part(8n), part(0n)] : [part(16n), part(8n), part(0n), 1];
}
const css = (c) => { const f = (v) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; return `rgb(${f(c[0]) * 255} ${f(c[1]) * 255} ${f(c[2]) * 255} / ${f(c[3])})`; };
const isGradient = (f) => typeof f?.gradient === 'string';

/** What a canvas can fill with: a colour, or a gradient laid over the box `r`. Null when there is nothing to draw. */
function paint(c, f, r) {
  if (!isGradient(f)) return css(color(f));
  const colors = (Array.isArray(f.colors) ? f.colors : []).map(color);
  if (colors.length < 2 || !r || !(r.width > 0) || !(r.height > 0)) return null;
  const stops = numbers(f, 'stops'), at = stops.length === colors.length ? stops : colors.map((_, i) => i / (colors.length - 1)), mx = r.x + r.width / 2, my = r.y + r.height / 2;
  let g;
  if (f.gradient === 'radial') { const x = r.x + r.width * number(f, 'x', 0.5), y = r.y + r.height * number(f, 'y', 0.5); g = c.createRadialGradient(x, y, 0, x, y, Math.max(0, real(f.r) ? f.r : Math.max(r.width, r.height) / 2)); }
  else if (f.gradient === 'sweep') g = c.createConicGradient(number(f, 'angle', 0) * RAD, mx, my);
  else { const q = number(f, 'angle', 90) * RAD, dx = Math.cos(q), dy = Math.sin(q), half = (Math.abs(dx) * r.width + Math.abs(dy) * r.height) / 2; g = c.createLinearGradient(mx - dx * half, my - dy * half, mx + dx * half, my + dy * half); }
  // Colours are mixed as they are, not multiplied by their opacity, as the Mac does: a clear stop still has its colour.
  const order = at.map((v, i) => [Math.max(0, Math.min(1, v)), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  order.forEach(([v, i], k) => {
    g.addColorStop(v, css(colors[i]));
    const n = order[k + 1];
    if (n && colors[i][3] !== colors[n[1]][3]) for (let q = 1; q < 8; q++) g.addColorStop(v + (n[0] - v) * q / 8, css(colors[i].map((x, j) => x + (colors[n[1]][j] - x) * q / 8)));
  });
  return g;
}

/** Fills with a gradient lie over the box of what is filled. */
function fill(c, p, f, even = false) {
  const s = paint(c, f, isGradient(f) ? p.box : null);
  if (s === null) return;
  c.fillStyle = s; c.fill(p.path2D, even ? 'evenodd' : 'nonzero');
}

export class Painter {
  constructor() { this.tracer = null; this.shaders = null; this.card = null; this.pictures = new Map(); this.tables = new Map(); this.reels = new Map(); this.settings = new Map(); this.free = []; }

  // Sheets are used again, as making one for every blurred thing in every frame is slow.
  sheet(w, h) {
    const i = this.free.findIndex((c) => c.canvas.width === w && c.canvas.height === h);
    if (i >= 0) { const c = this.free.splice(i, 1)[0]; c.reset(); return ready(c); }
    let c = null;
    try { c = new OffscreenCanvas(w, h).getContext('2d', { colorSpace: 'srgb', colorType: 'float16', willReadFrequently: Math.max(w, h) <= 700 }); } catch { /* said below */ }
    if (!c) throw new EditError('there is no room for the picture');
    return ready(c);
  }
  drop(c) { if (!c) return; if (this.free.length > 12) { const old = this.free.shift(); old.canvas.width = 1; old.canvas.height = 1; } this.free.push(c); }
  get gl() { return (this.card ??= new Card()); }

  /** Gives a sheet (a canvas context) that the caller hands back with `drop`. */
  async paint(nodes, background, full, scale, things, pass = 0, passes = 1, marks = null) {
    const width = Math.max(2, Math.round(full.width * scale / 2) * 2), height = Math.max(2, Math.round(full.height * scale / 2) * 2), c = this.sheet(width, height);
    const job = { things, pass, passes, scale: width / full.width, full, marks, width, height }, m = [job.scale, 0, 0, height / full.height, 0, 0];
    try {
      c.setTransform(...m); fill(c, Path.rect(0, 0, full.width, full.height), background); c.resetTransform();
      await this.#run(nodes, c, m, 1, job, 0);
      return c;
    } catch (e) { this.drop(c); throw e; }
  }

  // One thing after another --------------------------------------------------------------------------------------

  async #run(nodes, c, m, alpha, job, depth) {
    if (depth > 40) throw new EditError('groups inside groups, too deep');
    for (const n of nodes) {
      const a = number(n, 'opacity', 1, 0, 1);
      if (a <= 0.0005) continue;
      const kind = words(n, 'k');
      // What needs a layer of its own: anything done to the finished thing.
      if (LAYERED.some((k) => n[k] !== undefined && n[k] !== null && n[k] !== 0) || (a < 1 && (kind === 'group' || (n.fill !== undefined && n.stroke !== undefined)))) {
        const bare = { ...n, opacity: 1 };
        for (const k of LAYERED) delete bare[k];
        let own = this.sheet(job.width, job.height);
        try {
          await this.#one(kind, bare, own, m, 1, job, depth, a * alpha);
          own = await this.#dressed(own, n, m, job, depth);
          c.globalAlpha = a; c.globalCompositeOperation = MIXES[n.mix] ?? 'source-over';
          c.drawImage(own.canvas, 0, 0);
          c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
        } finally { this.drop(own); }
      } else await this.#one(kind, n, c, m, a, job, depth, alpha);
    }
  }

  async #one(kind, n, c, m, a, job, depth, seen) {
    // Its own turn and size, about its own middle.
    const q = number(n, 'turn', 0) * RAD, sx = number(n, 'scaleX', 1) * number(n, 'scale', 1), sy = number(n, 'scaleY', 1) * number(n, 'scale', 1);
    if (Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6) return;
    let own = [Math.cos(q) * sx, Math.sin(q) * sx, -Math.sin(q) * sy, Math.cos(q) * sy, number(n, 'x', 0), number(n, 'y', 0)];
    if (real(n.skew)) own = mul(own, [1, 0, Math.tan(Math.max(-80, Math.min(80, n.skew)) * RAD), 1, 0, 0]);
    const all = mul(m, own), s = job.scale;
    const pen = (body) => { c.save(); try { c.setTransform(...all); c.globalAlpha = a; body(c); } finally { c.restore(); } };
    const mark = (box, text = '', size = 0, loose = false) => {
      if (!job.marks || !box) return;
      // Back from the sheet to the film's own pixels.
      const xs = [], ys = [];
      for (const [x, y] of [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]]) { xs.push(all[0] * x + all[2] * y + all[4]); ys.push(all[1] * x + all[3] * y + all[5]); }
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      job.marks(new Mark({ kind, text, box: { x: x0 / s, y: job.full.height - (job.height - y0) / s, width: (x1 - x0) / s, height: (y1 - y0) / s }, opacity: a * seen, size: size * Math.sqrt(Math.abs(det(all))) / s, loose: loose || flag(n, 'loose') }));
    };
    const centred = (w, h) => ({ x: Math.min(-w / 2, w / 2), y: Math.min(-h / 2, h / 2), width: Math.abs(w), height: Math.abs(h) });
    switch (kind) {
      case 'group': {
        const inner = mul(all, [1, 0, 0, 1, -(real(n.fromX) ? n.fromX : 0), -(real(n.fromY) ? n.fromY : 0)]), children = Array.isArray(n.children) ? n.children : [];
        if (n.clip !== undefined && n.clip !== null) {
          const k = n.clip, w = number(k, 'w', 100), h = number(k, 'h', 100), r = Math.max(0, Math.min(number(k, 'round', 0, 0, 1e5), Math.min(w, h) / 2)), inside = this.sheet(job.width, job.height);
          try {
            await this.#run(children, inside, inner, a * seen, job, depth + 1);
            c.save(); c.setTransform(...all); c.clip(Path.rounded(number(k, 'x', 0) - w / 2, number(k, 'y', 0) - h / 2, w, h, r).path2D); c.resetTransform(); c.drawImage(inside.canvas, 0, 0); c.restore();
          } finally { this.drop(inside); }
          return;
        }
        await this.#run(children, c, inner, a * seen, job, depth + 1);
        return;
      }
      case 'rect': {
        const w = number(n, 'w', 100), h = number(n, 'h', 100), b = centred(w, h), r = Math.min(number(n, 'round', 0, 0, 1e5), Math.min(b.width, b.height) / 2);
        pen((c) => shape(c, r > 0 ? Path.squircle(b.x, b.y, b.width, b.height, r) : Path.rect(b.x, b.y, b.width, b.height), n)); mark(b);
        return;
      }
      case 'ellipse': { const b = centred(number(n, 'w', 100), number(n, 'h', 100)); pen((c) => shape(c, Path.ellipse(0, 0, b.width / 2, b.height / 2), n)); mark(b); return; }
      case 'star': {
        const p = new Path(), k = Math.trunc(number(n, 'points', 5, 3, 200)), r = number(n, 'r', 50), inner = number(n, 'inner', 0.45, 0.01, 1) * r;
        for (let i = 0; i < k * 2; i++) { const f = i * Math.PI / k - Math.PI / 2, d = i % 2 === 0 ? r : inner; if (i === 0) p.move(Math.cos(f) * d, Math.sin(f) * d); else p.line(Math.cos(f) * d, Math.sin(f) * d); }
        p.close(); pen((c) => shape(c, p, n)); mark(p.box);
        return;
      }
      case 'path': { const p = outline(n.d ?? null, n); pen((c) => shape(c, p, n)); mark(p.box); return; }
      case 'dots':
        pen((c) => {
          c.fillStyle = css(color(n.fill ?? '#ffffff'));
          for (const v of Array.isArray(n.list) ? n.list : []) {
            if (!Array.isArray(v) || v.length < 2 || !real(v[0]) || !real(v[1])) continue;
            const r = Math.abs(v.length > 2 ? real(v[2]) ? v[2] : 3 : number(n, 'r', 3));
            if (v.length > 3) c.globalAlpha = Math.max(0, Math.min(1, (real(v[3]) ? v[3] : 1) * a));
            c.beginPath(); c.arc(v[0], v[1], r, 0, 2 * Math.PI); c.fill();
          }
        });
        return;
      case 'text': this.#words(n, c, all, a, job, pen, mark); return;
      case 'image': case 'video': {
        const src = words(n, 'src'), unit = Math.sqrt(Math.abs(det(all)));
        let i;
        if (kind === 'video') { const r = await this.#reel(src, job.things), nw = real(n.w) ? n.w : real(n.h) ? n.h * r.width / r.height : r.width, nh = real(n.h) ? n.h : nw * r.height / r.width; i = await r.picture(number(n, 't', 0), Math.max(Math.abs(nw), Math.abs(nh) * r.width / r.height) * unit); }
        else i = await this.#picture(src, job.things);
        if (!i) return;
        // What is asked of a video is counted in its own pixels, however large the picture is that was read.
        const full = i.full ?? { width: i.width, height: i.height };
        if (flag(n, 'person')) i = await Footage.person(i, job.things, this);
        if (n.key !== undefined && n.key !== null) i = Footage.key(i, color(n.key), number(n, 'range', 0.4, 0.01, 1), this);
        const wide = full.width / full.height, w = real(n.w) ? n.w : real(n.h) ? n.h * wide : full.width, h = real(n.h) ? n.h : w / wide;
        this.#lay(i, w, h, all, c, a, number(n, 'round', 0), words(n, 'fit') === 'cover'); mark(centred(w, h));
        return;
      }
      case 'shader': {
        const w = number(n, 'w', 100, 1, 8192), h = number(n, 'h', 100, 1, 8192), k = Math.max(0.02, Math.sqrt(Math.abs(det(own))) * s);
        this.shaders ??= new Shaders(this.gl);
        const i = this.shaders.paint(words(n, 'code'), Math.min(8192, Math.max(1, Math.round(w * k))), Math.min(8192, Math.max(1, Math.round(h * k))), number(n, 't', 0), ['a', 'b', 'c', 'd'].map((x) => numbers(n, x)));
        this.#lay(i, w, h, all, c, a, number(n, 'round', 0), false);
        return;
      }
      case 'scene': case 'sim': {
        const w = number(n, 'w', job.full.width, 2, 8192), h = number(n, 'h', job.full.height, 2, 8192), k = Math.max(0.02, Math.sqrt(Math.abs(det(own))) * s), size = { width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)) };
        let i;
        if (kind === 'scene') {
          if (!this.tracer) { const { Tracer } = await job.things.engine('trace'); this.tracer = new Tracer(); await this.tracer.ready; }
          i = await this.tracer.draw(n, job.things, size, job.pass, job.passes);
        } else {
          const it = job.things.sims[Number.isInteger(n.sim) ? n.sim : -1];
          if (!it) throw new EditError('no such simulation');
          i = await it.picture(number(n, 't', 0), size);
        }
        if (i) this.#lay(await this.#still(i), w, h, kind === 'scene' && n.x === undefined ? mul(all, [1, 0, 0, 1, job.full.width / 2, job.full.height / 2]) : all, c, a, number(n, 'round', 0), false);
        return;
      }
      default: throw new EditError(`there is nothing called ${kind} to draw`);
    }
  }

  // Laying pictures ---------------------------------------------------------------------------------------------

  #lay(i, w, h, all, c, a, round, cover) {
    if (!(i.width > 0) || !(i.height > 0) || !w || !h) return;
    let x = 0, y = 0, iw = i.width, ih = i.height;
    if (cover) { const k = Math.max(w / iw, h / ih), cw = w / k, ch = h / k; x = (iw - cw) / 2; y = (ih - ch) / 2; iw = cw; ih = ch; }
    c.save();
    c.setTransform(...all); c.globalAlpha = a; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    if (round > 0) c.clip(Path.rounded(-w / 2, -h / 2, w, h, Math.min(round, Math.min(w, h) / 2)).path2D);
    c.drawImage(i, x, y, iw, ih, -w / 2, -h / 2, w, h);
    c.restore();
  }
  /** What a 3D scene or a simulation gives, as something a canvas can draw. */
  async #still(i) {
    if (typeof ImageData !== 'undefined' && i instanceof ImageData) { const c = this.sheet(i.width, i.height); c.putImageData(i, 0, 0); this.kept && this.drop(this.kept); this.kept = c; return c.canvas; }
    if (!i.data) return i;
    const n = i.width * i.height * 4, d = new ImageData(i.width, i.height), to = d.data, from = i.data;
    if (from instanceof Float32Array) for (let k = 0; k < n; k++) to[k] = from[k] * 255; else to.set(from.subarray(0, n));
    return this.#still(d);
  }
  async #reel(name, things) {
    const at = things.known(name), key = `${name}|${at.stamp ?? ''}`;
    let r = this.reels.get(key);
    if (r) return r;
    if (this.reels.size > 8) { for (const x of this.reels.values()) x.close(); this.reels.clear(); }
    r = await Reel.open(name, things);
    this.reels.set(key, r);
    return r;
  }
  async #picture(name, things) {
    const f = things.file(name), key = `${name}|${things.known(name).stamp ?? ''}`;
    let i = this.pictures.get(key);
    if (i) return i;
    const b = await decode(f, name), c = new OffscreenCanvas(b.width, b.height);
    c.getContext('2d').drawImage(b, 0, 0); b.close();
    i = c;
    if (this.pictures.size > 60) this.pictures.clear();
    this.pictures.set(key, i);
    return i;
  }

  /** Everything done to a finished thing: tint, the named effects, blur, mask, glow and shadow, in that order. Hands back the sheet that holds it. */
  async #dressed(i, n, m, job, depth) {
    const s = job.scale, w = job.width, h = job.height, there = (k) => n[k] !== undefined && n[k] !== null;
    const swap = (f) => { const c = this.sheet(w, h); try { f(c); } catch (e) { this.drop(c); throw e; } const old = i; i = c; this.drop(old); };
    const flood = (c, col) => { c.globalCompositeOperation = 'source-in'; c.fillStyle = css(color(col)); c.fillRect(0, 0, w, h); c.globalCompositeOperation = 'source-over'; };
    try {
      if (there('tint')) flood(i, n.tint);
      for (const e of (Array.isArray(n.effects) ? n.effects : []).slice(0, 16)) {
        let made;
        if (words(e, 'kind') === 'lut') {
          const src = words(e, 'src'), f = job.things.file(src), key = `${src}|${job.things.known(src).stamp ?? ''}`, t = this.tables.get(key) ?? Footage.table(f.data, f.file);
          this.tables.set(key, t);
          made = this.gl.cube(i.canvas, t.n, t.data, number(e, 'amount', 1, 0, 1), key);
        } else made = Effects2D.apply(e, i.canvas, s, this.gl);
        if (made !== i.canvas) swap((c) => c.drawImage(made, 0, 0));
      }
      const b = number(n, 'blur', 0, 0, 2000) * s;
      if (b > 0.05) {
        if (real(n.blurAngle)) { const made = this.gl.motion(i.canvas, b, -n.blurAngle * RAD); swap((c) => c.drawImage(made, 0, 0)); }
        else swap((c) => { c.filter = `blur(${b}px)`; c.drawImage(i.canvas, 0, 0); c.filter = 'none'; });
      }
      if (Array.isArray(n.mask)) {
        const shape = this.sheet(w, h);
        try { await this.#run(n.mask, shape, m, 1, { ...job, marks: null }, depth + 1); i.globalCompositeOperation = flag(n, 'maskOut') ? 'destination-out' : 'destination-in'; i.drawImage(shape.canvas, 0, 0); i.globalCompositeOperation = 'source-over'; } finally { this.drop(shape); }
      }
      if (there('glow')) {
        const g = n.glow, r = (real(g) ? g : number(g, 'size', 30)) * s, k = number(g, 'strength', 1, 0, 10), halo = this.sheet(w, h);
        try {
          // Wide and narrow together, as light spreads.
          const parts = [[0.35, 0.6], [1, 0.5], [2.6, 0.35]].map(([wide, f]) => { const c = this.sheet(w, h); c.filter = `blur(${Math.max(0.1, r * wide)}px)`; c.drawImage(i.canvas, 0, 0); c.filter = 'none'; return [c, f * k]; });
          try { halo.drawImage(this.gl.halo(parts.map((p) => p[0].canvas), parts.map((p) => p[1])), 0, 0); } finally { for (const p of parts) this.drop(p[0]); }
          if (g.color !== undefined) flood(halo, g.color);
          halo.drawImage(i.canvas, 0, 0);
          const old = i; i = halo; this.drop(old);
        } catch (e) { this.drop(halo); throw e; }
      }
      if (there('shadow')) {
        const g = n.shadow, r = (real(g) ? g : number(g, 'size', 24)) * s, dark = this.sheet(w, h);
        try {
          dark.filter = `blur(${Math.max(0.1, r)}px)`; dark.drawImage(i.canvas, 0, 0); dark.filter = 'none'; flood(dark, g.color ?? '#00000099');
          swap((c) => { c.drawImage(dark.canvas, number(g, 'x', 0) * s, number(g, 'y', r / s * 0.5) * s); c.drawImage(i.canvas, 0, 0); });
        } finally { this.drop(dark); }
      }
      return i;
    } catch (e) { this.drop(i); throw e; }
  }

  // Words -------------------------------------------------------------------------------------------------------

  #words(n, c, all, a, job, pen, mark) {
    const s = words(n, 'text').slice(0, 5000);
    if (!s) return;
    const key = `${s}|${number(n, 'size', 80)}|${number(n, 'weight', 700)}|${words(n, 'font')}|${number(n, 'spacing', -9)}|${number(n, 'leading', 1.12)}|${words(n, 'align')}|${Type.wrap(n) ?? -1}|${flag(n, 'italic')}`;
    let set = this.settings.get(key);
    if (!set) { set = Type.set(s, n); if (this.settings.size > 400) this.settings.clear(); this.settings.set(key, set); }
    // x and y are the middle of the block, or with `align` its left or right edge; the first capitals sit evenly about y.
    const font = Type.font(n), over = (set.size.height - (font.ascender - font.descender)) / 2, w = set.size.width, top = -(set.ascent - set.cap / 2) - over, align = words(n, 'align', 'center'), left = align === 'left' ? 0 : align === 'right' ? -w : -w / 2;
    const reveal = n.reveal, there = reveal !== undefined, how = typeof reveal === 'string' ? reveal : there && reveal !== null ? words(reveal, 'how', 'rise') : '', by = words(reveal, 'by', 'letter'), k = there ? number(reveal, 'k', 1, 0, 1) : 1, overlap = number(reveal, 'overlap', 0.7, 0, 0.98);
    const count = by === 'word' ? set.words : by === 'line' ? set.lines : by === 'all' ? 1 : set.letters.length, size = number(n, 'size', 80), moving = there && k < 1;
    const hot = Array.isArray(n.hot) ? n.hot.filter(real).map(Math.round) : real(n.hot) ? [Math.round(n.hot)] : [], own = 1 / (1 + Math.max(0, count - 1) * (1 - overlap));
    const base = n.fill ?? '#ffffff', gradient = isGradient(base), stroked = n.stroke !== undefined, sheet = [], letterAlpha = number(n, 'opacity', 1, 0, 1);
    pen((c) => {
      for (const l of set.letters) {
        const i = by === 'word' ? l.word : by === 'line' ? l.line : by === 'all' ? 0 : l.index;
        // Each has its own stretch of the way, and they overlap.
        const start = i * own * (1 - overlap), kk = moving ? Math.max(0, Math.min(1, (k - start) / own)) : 1, st = there ? Type.arriving(how, kk, size, l.index) : Type.state(), v = n.wave;
        if (v !== undefined) st.dy += Math.sin(number(v, 't', 0) * 2 * Math.PI * number(v, 'speed', 1) + l.index * number(v, 'spread', 0.5)) * number(v, 'size', size * 0.12);
        if (st.alpha <= 0.001 || st.scale <= 0.001) continue;
        const q = st.turn * RAD, sx = st.scale, sy = st.scale * st.stretch;
        const at = mul([Math.cos(q) * sx, Math.sin(q) * sx, -Math.sin(q) * sy, Math.cos(q) * sy, left + l.x + l.width / 2 + st.dx, top + l.y - set.cap / 2 + st.dy], [1, 0, 0, 1, -l.width / 2, set.cap / 2]);
        if (gradient && st.alpha >= 0.999 && !stroked) { sheet.push([l, at]); continue; }
        c.save();
        c.globalAlpha = st.alpha * letterAlpha; c.transform(...at); Type.use(c, l);
        const inside = hot.includes(l.word) ? n.hotFill ?? '#ffd84d' : n.fill, ink = letterBox(c, l);
        const under = stroked && flag(n, 'outside', true) && n.fill !== null, filled = inside !== null && (inside !== undefined || !stroked || under);
        // The outline goes under, so the letters keep their shape.
        if (under) outlined(c, l, n, number(n, 'width', 4) * 2, ink);
        if (filled) { const f = paint(c, inside ?? '#ffffff', ink); if (f !== null) { c.fillStyle = f; c.fillText(l.char, 0, 0); } }
        if (stroked && !under) outlined(c, l, n, number(n, 'width', 4, 0, 5000), ink);
        c.restore();
      }
    });
    if (sheet.length) {
      // One gradient over all of them.
      const own = this.sheet(job.width, job.height), box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      try {
        own.fillStyle = '#ffffff';
        for (const [l, at] of sheet) {
          own.setTransform(...mul(all, at)); Type.use(own, l); own.fillText(l.char, 0, 0);
          const b = letterBox(own, l);
          for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { const X = at[0] * x + at[2] * y + at[4], Y = at[1] * x + at[3] * y + at[5]; box.x0 = Math.min(box.x0, X); box.x1 = Math.max(box.x1, X); box.y0 = Math.min(box.y0, Y); box.y1 = Math.max(box.y1, Y); }
        }
        const r = { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }, f = paint(own, base, r);
        if (f !== null) {
          own.setTransform(...all); own.globalCompositeOperation = 'source-in'; own.fillStyle = f; own.fillRect(r.x - 10, r.y - 10, r.width + 20, r.height + 20); own.resetTransform();
          c.save(); c.resetTransform(); c.globalAlpha = a; c.drawImage(own.canvas, 0, 0); c.restore();
        }
      } finally { this.drop(own); }
    }
    mark({ x: left, y: top, width: w, height: set.size.height }, s, size, moving);
  }

  close() { for (const r of this.reels.values()) r.close(); this.reels.clear(); this.card?.close(); this.card = null; this.shaders = null; this.tracer?.close?.(); this.tracer = null; this.free = []; }
}
const ready = (c) => { c.imageSmoothingQuality = 'high'; c.textBaseline = 'alphabetic'; return c; };
const letterBox = (c, l) => { const m = c.measureText(l.char); return { x: -m.actualBoundingBoxLeft, y: -m.actualBoundingBoxAscent, width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight, height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent }; };

/** Turns a picture file into a picture. */
export async function decode(f, name) {
  const type = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon' }[f.ext] ?? '';
  try { return await createImageBitmap(new Blob([f.data], { type })); } catch { throw new EditError(`${name.slice(0, 80)} is not a picture`); }
}

// Shapes --------------------------------------------------------------------------------------------------------

function strokeWith(c, n, width) {
  const cap = words(n, 'cap', 'round');
  c.lineWidth = width; c.lineCap = cap === 'butt' ? 'butt' : cap === 'square' ? 'square' : 'round'; c.lineJoin = words(n, 'join', 'round') === 'miter' ? 'miter' : 'round'; c.miterLimit = 10;
  const dash = numbers(n, 'dash').filter((v) => v >= 0), on = dash.reduce((a, b) => a + b, 0) > 0.5;
  c.setLineDash(on ? dash : []); c.lineDashOffset = on ? number(n, 'dashAt', 0) : 0;
}
const grown = (b, by) => b && { x: b.x - by, y: b.y - by, width: b.width + by * 2, height: b.height + by * 2 };
function outlined(c, l, n, width, ink) {
  if (n.stroke === null || width <= 0) return;
  const s = paint(c, n.stroke, grown(ink, width / 2));
  if (s === null) return;
  strokeWith(c, n, width); c.strokeStyle = s; c.strokeText(l.char, 0, 0);
}
function shape(c, p, n) {
  if (Array.isArray(n.trim) && n.trim.length === 2) p = Path.trimmed(p, real(n.trim[0]) ? n.trim[0] : 0, real(n.trim[1]) ? n.trim[1] : 1);
  if (n.fill !== undefined && n.fill !== null) fill(c, p, n.fill, flag(n, 'even'));
  else if (n.fill === undefined && n.stroke === undefined) fill(c, p, '#ffffff');
  if (n.stroke === undefined || n.stroke === null) return;
  const width = number(n, 'width', 4, 0, 5000);
  if (width <= 0) return;
  const s = paint(c, n.stroke, isGradient(n.stroke) ? grown(p.box, width / 2) : null);
  if (s === null) return;
  strokeWith(c, n, width); c.strokeStyle = s; c.stroke(p.path2D);
}
function outline(d, n) {
  if (typeof d === 'string') return SVG.path(d);
  const pts = (Array.isArray(d) ? d : []).filter((a) => Array.isArray(a) && a.length >= 2 && real(a[0]) && real(a[1])), p = new Path();
  if (!pts.length) return p;
  p.move(pts[0][0], pts[0][1]);
  if (flag(n, 'smooth') && pts.length > 2) {
    // Through every point, bending by its neighbours.
    const closed = flag(n, 'closed'), k = pts.length, q = (i) => closed ? pts[((i % k) + k) % k] : pts[Math.max(0, Math.min(k - 1, i))];
    for (let i = 0; i < (closed ? k : k - 1); i++) { const a = q(i - 1), b = q(i), c = q(i + 1), e = q(i + 2); p.curve(b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, c[0], c[1]); }
  } else for (const v of pts.slice(1)) p.line(v[0], v[1]);
  if (flag(n, 'closed')) p.close();
  return p;
}
