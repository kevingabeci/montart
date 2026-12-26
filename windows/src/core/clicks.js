// Turns the clicks made during a screen recording into slow zooms, so that small things on a large screen can be read.

/** Seconds; 0 to 1 from the top left. A plain object, so it passes through the bridge as it is. */
export function Click(t, x, y) { return { t, x, y }; }

export const Clicks = {
  /** Clicks near each other in time share one close-up. Those far apart on the screen are left wide, since no close-up shows both. Gives [{ from, until, x, y }]. */
  closeups(clicks, length) {
    const groups = [], inside = (n) => n >= 0 && n <= 1;
    for (const c of [...clicks].sort((a, b) => a.t - b.t)) {
      if (!(c.t < length && inside(c.x) && inside(c.y))) continue;
      const last = groups.at(-1)?.at(-1);
      if (last && c.t - last.t < 3.2) groups.at(-1).push(c); else groups.push([c]);
    }
    const out = [];
    for (const g of groups) {
      const span = (k) => g.reduce(([lo, hi], c) => [Math.min(lo, c[k]), Math.max(hi, c[k])], [Infinity, -Infinity]);
      const [x0, x1] = span("x"), [y0, y1] = span("y"), from = Math.max(0, g[0].t - 0.9), until = Math.min(length, g.at(-1).t + 2);
      if (x1 - x0 > 0.5 || y1 - y0 > 0.5 || until - from < 1.8) continue;
      out.push({ from, until, x: (x1 + x0) / 2, y: (y1 + y0) / 2 });
    }
    return out;
  },
  /** The edits that make them: the film is cut where a close-up begins, stands and ends. */
  ops(list, edit, scale = 1.7) {
    let e = edit;
    const out = [], run = (o) => { e = e.apply(o).edit; out.push(o); };
    const cut = (f) => { if (f > 0 && f < e.total && !e.placed.some((p) => p.at === f)) run({ op: "split", at: f }); };
    const at = (f) => e.placed.find((p) => p.at === f)?.clip.id, move = Math.round(0.7 * e.fps);
    for (const c of list) {
      const a = Math.round(c.from * e.fps), b = Math.min(e.total, Math.round(c.until * e.fps));
      if (b - a < move * 2 + 2) continue;
      for (const f of [a, a + move, b - move, b]) cut(f);
      const near = { scale, x: c.x, y: c.y }, wide = { scale: 1, x: c.x, y: c.y }, one = at(a), two = at(a + move), three = at(b - move);
      if (one === undefined || two === undefined || three === undefined) continue;
      run({ op: "clip", clip: one, zoom: wide, zoomTo: near });
      run({ op: "clip", clip: two, zoom: near });
      run({ op: "clip", clip: three, zoom: near, zoomTo: wide });
    }
    return out;
  },
};
