// Finds where to look: follows the faces of a wide film, so that a tall or square one keeps them in view.
import { baseOf } from './mix.js';
import { Stills } from './player.js';
import { Finder } from './vision.js';

export const Reframe = {
  /**
   * One centre for every frame from `from` to `to`. Within a shot the picture stands still when it can, and glides when
   * the person walks; at a cut it jumps, because the film does too. `shots` are the frames where a shot begins.
   * `seen` is [{ f, x, sure }]: the middle of what matters at a frame, 0 left to 1 right, and how sure that is.
   */
  path(seen, shots, from, to, fps) {
    if (to <= from) return [];
    const out = new Array(to - from).fill(0.5), edges = [from, ...shots.filter(s => s > from && s < to), to].sort((a, b) => a - b);
    let last = 0.5;
    for (let n = 0; n + 1 < edges.length; n++) {
      const a = edges[n], b = edges[n + 1];
      if (b <= a) continue;
      const here = seen.filter(g => g.f >= a && g.f < b);
      // Something sure, such as a face, counts alone; a guess only when there is nothing better.
      const sure = here.filter(g => g.sure >= 0.5), use = sure.length * 4 >= here.length && sure.length ? sure : here;
      if (!use.length) { out.fill(last, a - from, b - from); continue; }
      const xs = use.map(g => g.x).sort((p, q) => p - q), middle = xs[Math.trunc(xs.length / 2)], low = xs[Math.trunc((xs.length - 1) * 0.1)], high = xs[Math.trunc((xs.length - 1) * 0.9)];
      if (high - low < 0.14 || use.length < 3) { out.fill(middle, a - from, b - from); last = middle; continue; }
      // A walk: joined up, then smoothed over about a second, both ways so it neither lags nor leads.
      const line = new Array(b - a).fill(0);
      let k = 0;
      for (let i = 0; i < b - a; i++) {
        const f = a + i;
        while (k + 1 < use.length && use[k + 1].f <= f) k++;
        if (f <= use[0].f) line[i] = use[0].x;
        else if (k + 1 < use.length) { const p = use[k], q = use[k + 1]; line[i] = p.x + (q.x - p.x) * (f - p.f) / Math.max(1, q.f - p.f); }
        else line[i] = use.at(-1).x;
      }
      const pull = 1 - Math.exp(-1 / (0.45 * fps));
      for (let turn = 0; turn < 2; turn++) {
        let v = line[0];
        for (let i = 0; i < line.length; i++) { v += (line[i] - v) * pull; line[i] = v; }
        v = line.at(-1);
        for (let i = line.length - 1; i >= 0; i--) { v += (line[i] - v) * pull; line[i] = v; }
      }
      line.forEach((x, i) => { out[a - from + i] = x; });
      last = line.at(-1);
    }
    return out;
  },

  /** Looks at the film about five times a second. Everything happens on this PC. */
  async look(input, from, to, progress = () => {}, signal = null) {
    const base = baseOf(input), e = input.edit;
    if (!base) return [];
    // The words must not count as something to look at.
    const plain = e.copy();
    plain.texts = []; plain.captions.on = false;
    const k = Math.min(1, 640 / Math.max(base.size.width, base.size.height)), even = x => Math.max(2, Math.round(x * k / 2) * 2), film = new Stills(), out = [];
    try {
      await film.load({ ...input, edit: plain, crop: null, path: null, soft: false }, { size: { width: even(base.size.width), height: even(base.size.height) } });
      const step = Math.max(1, Math.trunc(e.fps / 5));
      let last = null;
      for (let f = from; f < to; f += step) {
        signal?.throwIfAborted();
        let canvas;
        try { canvas = await film.at(f); } catch { continue; }
        const seen = await Reframe.glance(canvas, last);
        if (seen) { out.push({ f, ...seen }); if (seen.sure >= 0.5) last = seen.x; }
        progress((f - from) / Math.max(1, to - from));
      }
      return out;
    } finally { film.close(); }
  },

  /** The faces, weighed by size and by how near they are to the one followed so far; else what the eye goes to first. */
  async glance(canvas, near = null) {
    const picture = new OffscreenCanvas(canvas.width, canvas.height), c = picture.getContext('2d', { willReadFrequently: true });
    c.drawImage(canvas, 0, 0);
    const score = r => Math.sqrt(r.w * r.h) * (near === null ? 1 : 1.4 - Math.min(1, Math.abs(r.x - near) * 2)), pick = list => list.reduce((a, b) => a && score(a) >= score(b) ? a : b, null)?.x;
    const face = pick(await Finder.faces(picture));
    if (face !== undefined) return { x: face, sure: 1 };
    const body = pick(await Finder.bodies(picture));
    if (body !== undefined) return { x: body, sure: 0.7 };
    const x = Finder.eye(c.getImageData(0, 0, picture.width, picture.height));
    return x === null ? null : { x, sure: 0.3 };
  },
};

export const modelExtension = {
  /** Every frame of the film where the picture changes at once: the edit's own cuts and those inside the videos. */
  async shots(e) {
    const out = new Set(e.placed.map(p => p.at));
    for (const src of new Set(e.clips.map(c => c.src))) {
      const m = this.media[src];
      if (!m || m.picture) continue;
      for (const t of this.cuts?.[src] ?? await this.api.invoke('media.shots', { id: src }) ?? []) for (const f of e.toEdited(src, Math.round(t * e.fps))) out.add(f);
    }
    for (const v of e.overlays) if (v.kind === 'media' && v.w >= 0.9) { const at = e.anchorAt(v.clip, v.f); if (at != null) { out.add(at); out.add(at + v.dur); } }
    return [...out].sort((a, b) => a - b);
  },
  /** Where to look at each frame of a stretch, for the whole film's length. */
  async follow(e, from, to, progress = () => {}, signal = null) {
    const seen = await Reframe.look(this.buildInput(e), from, to, progress, signal), part = Reframe.path(seen, await this.shots(e), from, to, e.fps);
    return [...new Array(from).fill(part[0] ?? 0.5), ...part];
  },
};
