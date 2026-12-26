// Ready-made pieces for scripts, themselves written in the script's own words on top of prelude.js.
// Everything is private to the closure and handed over as ordinary global properties, so a script may use any of
// these names for its own things. The text is the same as in Kit.swift, letter for letter.
export const KIT = `(() => {
const U = () => Math.min(W, H) / 1080;
const tall = () => H > W * 1.1;
const or = (v, d) => v === undefined || v === null ? d : v;

// Themes ----------------------------------------------------------------------------------------------------
const THEMES = {
  ink:    { bg: '#0e0e10', fg: '#f4f1ea', sub: '#a09c93', accent: '#ff5a36', accent2: '#ffd166', card: '#19191c', line: '#313137', good: '#55c98a', bad: '#ff6257', font: 'sans', body: 'sans', weight: 800, spacing: -0.028 },
  paper:  { bg: '#f3eee3', fg: '#1d1b17', sub: '#726b5e', accent: '#c2431f', accent2: '#1f5f5b', card: '#fbf8f1', line: '#d6cebd', good: '#2f7d4f', bad: '#b3361f', font: 'serif', body: 'sans', weight: 700, spacing: -0.015 },
  signal: { bg: '#ffcc00', fg: '#121210', sub: '#5d4a00', accent: '#121210', accent2: '#d9301c', card: '#ffe066', line: '#c29b00', good: '#1c6b3c', bad: '#c22a17', font: 'DINCondensed-Bold', body: 'DINAlternate-Bold', weight: 800, spacing: 0 },
  mono:   { bg: '#111112', fg: '#ececea', sub: '#8a8a86', accent: '#d8f34e', accent2: '#ececea', card: '#1a1a1c', line: '#333336', good: '#d8f34e', bad: '#ff7a6b', font: 'mono', body: 'mono', weight: 700, spacing: -0.02 },
  warm:   { bg: '#f7e6c8', fg: '#2e221b', sub: '#7d6654', accent: '#df4f24', accent2: '#2d6e62', card: '#fff6e4', line: '#e2cba6', good: '#2d6e62', bad: '#c2391f', font: 'round', body: 'round', weight: 800, spacing: -0.01 },
  mint:   { bg: '#e7f3ec', fg: '#0f231b', sub: '#587066', accent: '#0b8a60', accent2: '#ff7442', card: '#ffffff', line: '#c6ddd0', good: '#0b8a60', bad: '#d9482b', font: 'AvenirNext-Heavy', body: 'AvenirNext-DemiBold', weight: 800, spacing: -0.02 },
  forest: { bg: '#10382c', fg: '#f2e9d6', sub: '#9db8a9', accent: '#ff8a3d', accent2: '#e9d9a6', card: '#17463a', line: '#2c5c4d', good: '#a8d98a', bad: '#ff7a66', font: 'AvenirNext-Bold', body: 'AvenirNext-Medium', weight: 700, spacing: -0.015 },
  noir:   { bg: '#110c0c', fg: '#ebe1d2', sub: '#98897b', accent: '#b4332a', accent2: '#c9a86a', card: '#1c1414', line: '#3a2c29', good: '#8fb573', bad: '#d0483d', font: 'Didot', body: 'Baskerville', weight: 400, spacing: 0 },
};
let house = THEMES.ink;
/** theme('paper') at the top sets the look for every piece; inside draw() it only hands the look back. */
function theme(name = 'ink', over) {
  const th = { ...(typeof name === 'object' ? name : THEMES[name] || THEMES.ink), ...(over || {}) };
  if (__building) house = th;
  return th;
}
const TH = (o) => !o.theme ? house : typeof o.theme === 'string' ? THEMES[o.theme] || house : { ...house, ...o.theme };

// Words and layout ------------------------------------------------------------------------------------------
const head = (th, size, more) => ({ size, font: th.font, weight: th.weight, spacing: th.spacing, fill: th.fg, ...(more || {}) });
const body = (th, size, more) => ({ size, font: th.body, weight: 500, spacing: 0, fill: th.fg, ...(more || {}) });
const widthOf = (s, o) => s === '' ? 0 : measure(s, { ...o, width: undefined }).w;
/** The options with a size at which the words are no wider than \`width\`. */
function fit(s, width, o = {}) {
  let size = o.size ?? 120 * U();
  const lines = String(s).split('\\n');
  for (let i = 0; i < 3; i++) {
    const w = Math.max(...lines.map((l) => widthOf(l, { ...o, size })));
    if (w <= width || w <= 0) break;
    size *= width / w * 0.995;
  }
  return { ...o, size };
}
/** The words broken into lines no wider than \`width\`. */
function wrap(s, width, o) {
  const out = [];
  for (const part of String(s).split('\\n')) {
    let now = '';
    for (const w of part.split(' ')) {
      const next = now ? now + ' ' + w : w;
      if (now && widthOf(next, o) > width) { out.push(now); now = w; } else now = next;
    }
    out.push(now);
  }
  return out;
}
/** Lines that are never wider than the room, one word too long included. */
function setLines(s, width, o, most = 4) {
  let q = { ...o }, lines = wrap(s, width, q);
  for (let i = 0; i < 8; i++) {
    const w = Math.max(...lines.map((l) => widthOf(l, q)));
    if (lines.length <= most && w <= width) break;
    q.size *= lines.length > most ? 0.9 : width / w * 0.99; lines = wrap(s, width, q);
  }
  return { lines, o: q };
}
const safe = (m) => { const e = m ?? Math.round(Math.min(W, H) * 0.08); return { x: e, y: e, w: W - 2 * e, h: H - 2 * e, cx: W / 2, cy: H / 2, right: W - e, bottom: H - e }; };
const boxAt = (x, y, w, h) => ({ x, y, w, h, cx: x + w / 2, cy: y + h / 2, right: x + w, bottom: y + h });
/** Cells of a grid, left to right and down. */
function gridOf(n, o = {}) {
  const b = o.box || safe(), cols = o.cols ?? Math.ceil(Math.sqrt(n * b.w / b.h)), rows = Math.max(1, Math.ceil(n / cols)), gap = o.gap ?? 24 * U();
  const w = (b.w - gap * (cols - 1)) / cols, h = (b.h - gap * (rows - 1)) / rows;
  return Array.from({ length: n }, (_, i) => boxAt(b.x + (i % cols) * (w + gap), b.y + Math.floor(i / cols) * (h + gap), w, h));
}
const row = (n, o = {}) => gridOf(n, { ...o, cols: n });
const stack = (n, o = {}) => gridOf(n, { ...o, cols: 1 });
/** A rounded panel with a soft shadow; what f draws comes on top, with the panel's box. */
function card(o = {}, f) {
  const th = TH(o), x = o.x ?? W / 2, y = o.y ?? H / 2, w = o.w ?? W * 0.5, h = o.h ?? H * 0.4, r = o.round ?? 26 * U();
  rect({ x, y: y + 16 * U(), w: w * 0.97, h, round: r, fill: '#00000022' });
  rect({ x, y: y + 5 * U(), w, h, round: r, fill: '#0000001c' });
  rect({ x, y, w, h, round: r, fill: o.fill ?? th.card, stroke: o.stroke ?? th.line, width: 1.5 * U() });
  if (f) f(boxAt(x - w / 2, y - h / 2, w, h));
}

// Coming and going ------------------------------------------------------------------------------------------
const come = (t, at = 0, dur = 0.6, e = 'snap') => ramp(t, at, at + dur, 0, 1, e);
/** Everything a piece drew leaves together when o.out comes. */
function leaving(t, o, f) {
  if (o.out === undefined || t < o.out) return f();
  const k = come(t, o.out, o.outFor ?? 0.35, 'leave');
  if (k >= 1) return;
  group({ opacity: 1 - k, y: -40 * U() * k }, f);
}
/** A line of words that rises out of nothing behind its own baseline. */
function lineUp(s, k, o) {
  if (k <= 0) return;
  if (k >= 1) return void text(s, o);
  const size = o.size;
  group({ clip: { x: W / 2, y: o.y + size * 0.04, w: W * 3, h: size * 1.3 } }, () => text(s, { ...o, y: o.y + (1 - k) * size * 1.15, loose: true }));
}
/** Words that fade up a little. */
function fadeUp(s, k, o, by) {
  if (k <= 0) return;
  text(s, { ...o, y: o.y + (1 - k) * (by ?? o.size * 0.5), opacity: k * (o.opacity ?? 1), loose: k < 1 });
}

// Type ------------------------------------------------------------------------------------------------------
function title(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), al = o.align ?? 'center', width = o.width ?? s.w * (al === 'center' ? 0.92 : 0.8);
  const x = o.x ?? (al === 'left' ? s.x : al === 'right' ? s.right : W / 2), y = o.y ?? H / 2;
  const set = setLines(o.text ?? 'Your film starts here', width, head(th, o.size ?? (tall() ? 138 : 156) * u), o.lines ?? 3);
  const size = set.o.size, lh = size * 1.04;
  const ks = Math.max(22 * u, size * 0.2), sub = o.sub ? setLines(o.sub, Math.min(width, 1200 * u), body(th, Math.max(30 * u, size * 0.27), { fill: th.sub }), 3) : null;
  const hk = o.kicker ? ks * 2.6 : 0, hs = sub ? size * 0.3 + sub.lines.length * sub.o.size * 1.4 : 0;
  let top = y - (hk + set.lines.length * lh + hs) / 2;
  leaving(t, o, () => {
    if (o.kicker) fadeUp(String(o.kicker).toUpperCase(), come(t, 0, 0.5), { ...fit(String(o.kicker).toUpperCase(), width, body(th, ks, { fill: th.accent, weight: 700, spacing: 0.18 })), x, y: top + ks * 0.7, align: al });
    set.lines.forEach((l, i) => lineUp(l, come(t, 0.1 + i * 0.1, 0.75), { ...set.o, x, y: top + hk + lh * (i + 0.5), align: al }));
    if (sub) sub.lines.forEach((l, i) => fadeUp(l, come(t, 0.45 + set.lines.length * 0.1 + i * 0.07, 0.6), { ...sub.o, x, y: top + hk + set.lines.length * lh + size * 0.3 + sub.o.size * 1.4 * (i + 0.5), align: al }));
  });
}
/** Words with their times, spoken one after another: speech('Say what is wrong', 1). */
function speech(s, at = 0, o = {}) {
  let t = at;
  return String(s).split(/\\s+/).filter(Boolean).map((w) => {
    const d = (o.letter ?? 0.065) * w.length + 0.1, e = { w, at: t, end: t + d };
    t += d + (/[.!?]$/.test(w) ? 0.35 : /[,;:]$/.test(w) ? 0.18 : o.gap ?? 0.05);
    return e;
  });
}
/** Captions: one or two lines at the foot, the word being said lit. */
function subtitle(t, o = {}) {
  const th = TH(o), u = U(), size = o.size ?? (tall() ? 56 : 48) * u;
  const list = o.words ?? (o.text ? speech(o.text, o.at ?? 0) : speech('Words appear as they are spoken.', 0));
  if (!list.length || t < list[0].at - 0.15 || t > list[list.length - 1].end + (o.hold ?? 0.6)) return;
  const st = body(th, size, { weight: 700, fill: '#ffffff' }), width = o.width ?? Math.min(W * 0.82, 1300 * u), x = o.x ?? W / 2;
  const set = setLines(list.map((w) => w.w).join(' '), width, st, 6);
  let n = 0;
  const lines = set.lines.map((l) => { const k = l.split(' ').length, words = list.slice(n, n + k); n += k; return { l, words }; });
  // Two lines at a time: the pair that holds the word being said.
  let cur = 0; lines.forEach((l, i) => { if (l.words.length && t >= l.words[0].at - 0.15) cur = i; });
  const pair = lines.slice(cur - cur % 2, cur - cur % 2 + 2), lh = set.o.size * 1.4, y = o.y ?? H - (tall() ? H * 0.17 : H * 0.1);
  const wide = Math.max(...pair.map((l) => widthOf(l.l, set.o)));
  if (o.box !== false) rect({ x, y: y - lh * (pair.length - 1) / 2, w: wide + set.o.size * 1.2, h: lh * pair.length + set.o.size * 0.35, round: set.o.size * 0.32, fill: o.back ?? '#000000c4' });
  pair.forEach((l, i) => {
    let said = -1; l.words.forEach((w, j) => { if (t >= w.at) said = j; });
    const now = said >= 0 && t < l.words[said].end ? said : -1;
    text(l.l, { ...set.o, x, y: y - lh * (pair.length - 1 - i), hot: now >= 0 ? [now] : [], hotFill: o.hot ?? '#ffd84d' });
  });
}
function lowerThird(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), size = o.size ?? 52 * u, x = o.x ?? s.x, y = o.y ?? (tall() ? H * 0.74 : H - s.y - size * 1.6);
  const room = W - x - s.x - size * 1.4;
  const a = fit(o.name ?? 'Alex Rivera', room, head(th, size, { fill: o.color ?? th.fg }));
  const b = fit(o.role ?? 'Editor', room, body(th, size * 0.58, { fill: th.sub }));
  const w = Math.max(widthOf(o.name ?? 'Alex Rivera', a), widthOf(o.role ?? 'Editor', b)) + size * 1.4, h = size * 2.45;
  leaving(t, o, () => {
    const k = come(t, 0, 0.55), k2 = come(t, 0.12, 0.6);
    if (k <= 0) return;
    group({ clip: { x: x + w / 2, y: y, w: w, h: h } }, () => {
      rect({ x: x + w / 2 - w * (1 - k), y, w, h, fill: o.back ?? th.card, loose: true });
      text(o.name ?? 'Alex Rivera', { ...a, x: x + size * 0.75 - (1 - k2) * w, y: y - size * 0.38, align: 'left', loose: k2 < 1 });
      text(o.role ?? 'Editor', { ...b, x: x + size * 0.75 - (1 - come(t, 0.22, 0.6)) * w, y: y + size * 0.55, align: 'left', loose: t < 0.82 });
    });
    rect({ x: x + 5 * u, y: y, w: 10 * u, h: h * come(t, 0, 0.35), fill: o.accent ?? th.accent });
  });
}
/** Words that land on beats. mode 'one' shows one at a time, 'stack' builds a poster of full-width lines. */
function kinetic(t, o = {}) {
  const th = TH(o), u = U(), s = safe();
  const list = Array.isArray(o.words) ? o.words : String(o.words ?? 'CUT|ON THE|BEAT').split('|');
  const at = (i) => o.at ? o.at[Math.min(i, o.at.length - 1)] : (o.start ?? 0) + beat(i * (o.every ?? 1));
  const cols = o.colors ?? [th.fg];
  const base = head(th, o.size ?? 420 * u, { font: o.font ?? 'HelveticaNeue-CondensedBlack', spacing: o.spacing ?? -0.01 });
  let now = -1; for (let i = 0; i < list.length; i++) if (t >= at(i)) now = i;
  if (now < 0) return;
  leaving(t, o, () => {
    if (o.mode === 'stack') {
      const width = o.width ?? s.w * 0.94;
      let sizes = list.map((w) => { const q = { ...base, size: 100 }; return Math.min(o.size ?? 520 * u, 100 * width / Math.max(1, widthOf(w, q))); });
      let total = sizes.reduce((a, z) => a + z * 0.86, 0);
      const k = Math.min(1, s.h * 0.96 / total); sizes = sizes.map((z) => z * k); total *= k;
      let y = (o.y ?? H / 2) - total / 2;
      list.forEach((w, i) => {
        const mid = y + sizes[i] * 0.43; y += sizes[i] * 0.86;
        if (i > now) return;
        const q = come(t, at(i), 0.22);
        text(w, { ...base, size: sizes[i], x: o.x ?? W / 2, y: mid + (1 - q) * sizes[i] * 0.25, scale: 1 + (1 - q) * 0.14, fill: cols[i % cols.length], loose: q < 1 });
      });
    } else {
      const w = list[now], q = come(t, at(now), o.land ?? 0.24), set = fit(w, o.width ?? s.w * 0.96, base);
      const drift = 1 + Math.max(0, t - at(now)) * (o.drift ?? 0.02);
      text(w, { ...set, x: o.x ?? W / 2, y: o.y ?? H / 2, scale: q < 1 ? 1 + (1 - q) * 0.3 : Math.min(1.035, drift), fill: cols[now % cols.length], loose: q < 1 });
    }
  });
}
const grouped = (s, sep) => s.replace(/\\B(?=(\\d{3})+(?!\\d))/g, sep);
const spell = (v, dec, sep) => { const [a, b] = Math.abs(v).toFixed(dec).split('.'); return (v < 0 ? '-' : '') + grouped(a, sep) + (b ? '.' + b : ''); };
/** Figures in cells of one width, so that they do not shiver while they count. */
function figures(s, x, y, o, align = 'center', moving = true) {
  if (!moving) { text(s, { ...o, x, y, align }); return widthOf(s, o); }
  const digit = widthOf('0', o) * 1.02, wide = [...s].map((c) => /\\d/.test(c) ? digit : widthOf(c === ' ' ? 'i' : c, o)), total = wide.reduce((a, w) => a + w, 0);
  let at = align === 'left' ? x : align === 'right' ? x - total : x - total / 2;
  [...s].forEach((c, i) => { if (c !== ' ') text(c, { ...o, x: at + wide[i] / 2, y }); at += wide[i]; });
  return total;
}
const figureWidth = (s, o) => { const digit = widthOf('0', o) * 1.02; return [...s].reduce((a, c) => a + (/\\d/.test(c) ? digit : widthOf(c === ' ' ? 'i' : c, o)), 0); };
/** A number that counts up, or with roll: true turns over like a meter. */
function counter(t, o = {}) {
  const th = TH(o), u = U(), to = o.to ?? 12500, from = o.from ?? 0, dec = o.decimals ?? 0, sep = o.sep ?? ',', dur = o.dur ?? 1.6, pre = o.prefix ?? '', suf = o.suffix ?? '';
  const x = o.x ?? W / 2, y = o.y ?? H / 2, k = come(t, o.delay ?? 0, dur, o.ease ?? (o.roll ? 'glide' : 'snap')), v = mix(from, to, k);
  const widest = pre + spell(Math.abs(to) > Math.abs(from) ? to : from, dec, sep) + suf;
  let st = head(th, o.size ?? 260 * u, { fill: o.color ?? th.fg, spacing: 0 });
  const room = o.width ?? safe().w * 0.94;
  const fw = figureWidth(widest, st); if (fw > room) st.size *= room / fw;
  const size = st.size;
  leaving(t, o, () => {
    if (o.label) { const lb = fit(o.label, room, body(th, Math.max(30 * u, size * 0.16), { fill: th.sub, weight: 600 })); fadeUp(o.label, come(t, 0.2, 0.6), { ...lb, x, y: y + size * 0.72 }); }
    const q = come(t, o.delay ?? 0, 0.4);
    if (q <= 0) return;
    if (!o.roll || k >= 1) return void group({ opacity: q, y: (1 - q) * 30 * u }, () => figures(pre + spell(v, dec, sep) + suf, x, y, st, 'center', k < 1));
    // Each wheel turns as the one below it passes nine.
    const end = spell(to, dec, sep), digits = end.replace(/\\D/g, '').length, scaled = Math.abs(v) * 10 ** dec, cell = widthOf('0', st) * 1.02;
    const total = figureWidth(pre + end + suf, st), lh = size * 1.08;
    let at = x - total / 2, place = digits;
    group({ clip: { x, y, w: total + size, h: size * 0.98 } }, () => {
      if (pre) { const w = figureWidth(pre, st); figures(pre, at, y, st, 'left'); at += w; }
      for (const c of end) {
        if (!/\\d/.test(c)) { const w = figureWidth(c, st); text(c, { ...st, x: at + w / 2, y }); at += w; continue; }
        place--;
        const unit = 10 ** place, n = Math.floor(scaled / unit), turn = place === 0 ? scaled % 1 : clamp(scaled % unit - (unit - 1));
        if (place === 0 || n > 0 || turn > 0 || place <= dec) {
          text(String(n % 10), { ...st, x: at + cell / 2, y: y - turn * lh, loose: true });
          text(String((n + 1) % 10), { ...st, x: at + cell / 2, y: y + (1 - turn) * lh, loose: true });
        }
        at += cell;
      }
      if (suf) figures(suf, at, y, st, 'left');
    });
  });
}
const bigNumber = counter;
function quote(t, o = {}) {
  const th = TH(o), u = U(), width = o.width ?? Math.min(safe().w * 0.82, 1400 * u), x = o.x ?? W / 2, y = o.y ?? H / 2;
  const set = setLines(o.text ?? 'The cut you do not notice is the one that works.', width, head(th, o.size ?? 82 * u, { italic: o.italic ?? true, weight: o.weight ?? 500, spacing: 0 }), 5);
  const size = set.o.size, lh = size * 1.3, top = y - set.lines.length * lh / 2;
  leaving(t, o, () => {
    const q = come(t, 0, 0.7);
    if (q > 0) text('\\u201C', { ...set.o, italic: false, size: size * 2.6, x: x - width / 2 + size * 0.4, y: top - size * 0.45 + (1 - q) * 20 * u, fill: th.accent, opacity: q, loose: q < 1 });
    set.lines.forEach((l, i) => fadeUp(l, come(t, 0.15 + i * 0.16, 0.8), { ...set.o, x, y: top + lh * (i + 0.5) }));
    const by = o.by ?? 'A working editor';
    if (by) {
      const q2 = come(t, 0.4 + set.lines.length * 0.16, 0.6), b = fit(by, width * 0.8, body(th, size * 0.42, { fill: th.sub, weight: 600, spacing: 0.04 })), by_y = top + set.lines.length * lh + size * 0.7;
      rect({ x, y: by_y - b.size * 1.3, w: 70 * u * q2, h: 3 * u, fill: th.accent, opacity: q2 });
      fadeUp(by, q2, { ...b, x, y: by_y });
    }
  });
}
/** A list that arrives one line at a time. marker: 'number', 'dash', 'check' or 'none'. */
function list(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), items = o.items ?? ['Watch the film', 'Say what is wrong', 'Undo what you do not like'];
  const size0 = o.size ?? 58 * u, width = o.width ?? Math.min(s.w * 0.9, 1200 * u), x = o.x ?? (W - width) / 2, y = o.y ?? H / 2;
  const mk = o.marker ?? 'number', indent = mk === 'none' ? 0 : size0 * 1.7;
  const size = Math.min(size0, ...items.map((i) => fit(i, width - indent, body(th, size0, { weight: 600 })).size));
  const hs = o.title ? size * 2.6 : 0, gap = Math.min(o.spacing ?? size * 2.1, (s.h - hs) / items.length), top = y - (hs + gap * items.length) / 2;
  leaving(t, o, () => {
    if (o.title) lineUp(o.title, come(t, 0, 0.7), { ...fit(o.title, width, head(th, size * 1.45)), x, y: top + size * 0.9, align: 'left' });
    items.forEach((it, i) => {
      const at = (o.at ? o.at[i] : (o.title ? 0.35 : 0) + i * (o.every ?? 0.35)), q = come(t, at, 0.6), cy = top + hs + gap * (i + 0.5), dx = -(1 - q) * 60 * u;
      if (q <= 0) return;
      group({ opacity: Math.min(1, q * 1.5) }, () => {
        rect({ x: x + width / 2, y: top + hs + gap * i, w: width, h: 1.5 * u, fill: th.line });
        if (mk === 'number') text(String(i + 1).padStart(2, '0'), { ...head(th, size * 0.72, { fill: th.accent, spacing: 0 }), x: x + dx, y: cy, align: 'left', loose: q < 1 });
        if (mk === 'dash') rect({ x: x + size * 0.4 + dx, y: cy, w: size * 0.8, h: 5 * u, fill: th.accent });
        if (mk === 'check') tick(x + size * 0.45 + dx, cy, size * 0.85, come(t, at + 0.25, 0.35, 'out'), th.accent);
        text(it, { ...body(th, size, { weight: 600 }), x: x + indent + dx, y: cy, align: 'left', loose: q < 1 });
      });
    });
  });
}
const tick = (x, y, s, k, c) => { if (k > 0) path([[x - s * 0.42, y + s * 0.02], [x - s * 0.1, y + s * 0.32], [x + s * 0.46, y - s * 0.3]], { stroke: c, width: s * 0.16, trim: [0, k] }); };
const cross = (x, y, s, k, c) => { if (k > 0) { line([x - s * 0.3, y - s * 0.3], [x + s * 0.3, y + s * 0.3], { stroke: c, width: s * 0.15, trim: [0, clamp(k * 2)] }); if (k > 0.5) line([x + s * 0.3, y - s * 0.3], [x - s * 0.3, y + s * 0.3], { stroke: c, width: s * 0.15, trim: [0, clamp(k * 2 - 1)] }); } };
/** Rows of words that run sideways for ever. */
function marquee(t, o = {}) {
  const th = TH(o), u = U(), s = String(o.text ?? 'CUT  TRIM  TITLE  EXPORT').toUpperCase(), rows = o.rows ?? 1, size = o.size ?? 130 * u, lh = size * 1.2, y = o.y ?? H / 2;
  const st = head(th, size, { fill: o.color ?? th.fg, font: o.font ?? 'AvenirNext-Heavy', spacing: 0 }), unit = widthOf(s, st) + size * 0.9, n = Math.min(20, Math.ceil(W / unit) + 2);
  leaving(t, o, () => {
    for (let r = 0; r < Math.min(rows, 24); r++) {
      const dir = r % 2 ? -1 : 1, shift = ((t * (o.speed ?? 180) * u + r * unit * 0.37) % unit + unit) % unit;
      for (let i = -1; i < n; i++) {
        const x = i * unit + (dir > 0 ? -shift + unit : shift - unit), cy = y + (r - (rows - 1) / 2) * lh;
        const hollow = o.outline ?? (r % 2 === 1);
        text(s, { ...st, x, y: cy, align: 'left', fill: hollow ? null : st.fill, stroke: hollow ? st.fill : undefined, loose: true });
        circle({ x: x + unit - size * 0.45, y: cy, r: size * 0.09, fill: o.accent ?? th.accent, loose: true });
      }
    }
  });
}
/** A line with its own wobble, the same every time. */
function wobbly(a, b, seed, amp, n = 14) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  return Array.from({ length: n + 1 }, (_, i) => { const k = i / n, d = (noise(k * 3.2, seed * 7.31) - 0.5) * 2 * amp; return [a[0] + dx * k - dy / len * d, a[1] + dy * k + dx / len * d]; });
}
/** Black or white, whichever reads on this colour. */
const inkOn = (c) => { const [r, g, b] = __rgb(c); return 0.3 * r + 0.6 * g + 0.1 * b > 0.55 ? '#141210' : '#ffffff'; };
/** Words with a stroke behind, under, round or through some of them. */
function highlight(t, o = {}) {
  const th = TH(o), u = U(), kind = o.kind ?? 'marker', width = o.width ?? Math.min(safe().w * 0.85, 1500 * u), al = o.align ?? 'center';
  const set = setLines(o.text ?? 'Say what is wrong and watch it change', width, head(th, o.size ?? 108 * u), 4), size = set.o.size, lh = size * 1.3;
  const x = o.x ?? (al === 'left' ? safe().x : W / 2), y = o.y ?? H / 2, top = y - set.lines.length * lh / 2;
  const marks = [].concat(o.mark ?? (o.text ? o.text.split(' ').slice(-2).join(' ') : 'watch it change'));
  const hits = [];
  set.lines.forEach((l, i) => {
    const w = widthOf(l, set.o), left = al === 'left' ? x : x - w / 2, cy = top + lh * (i + 0.5);
    for (const m of marks) {
      // A phrase broken over two lines is marked a word at a time.
      const parts = l.includes(m) ? [m] : String(m).split(' ').filter((p) => (' ' + l + ' ').includes(' ' + p + ' '));
      for (const p of parts) {
        const from = l.indexOf(p); if (from < 0) continue;
        const pw = widthOf(p, set.o), x0 = left + widthOf(l.slice(0, from + p.length), set.o) - pw;
        const first = l.slice(0, from).split(' ').filter(Boolean).length;
        hits.push({ x0, x1: x0 + pw, cy, line: i, words: p.split(' ').filter(Boolean).map((_, j) => first + j) });
      }
    }
  });
  leaving(t, o, () => {
    const col = o.color ?? (kind === 'marker' ? blend(th.accent2, th.bg, 0.05) : th.accent);
    const stroke = (i) => come(t, (o.at ?? 0.7) + i * 0.3, 0.45, 'glide');
    if (kind === 'marker') hits.forEach((h, i) => {
      const k = stroke(i); if (k <= 0) return;
      const pad = size * 0.14, a = h.x0 - pad, b = a + (h.x1 - h.x0 + pad * 2) * k;
      path([...wobbly([a, h.cy - size * 0.42], [b, h.cy - size * 0.47], i + 1, size * 0.04), ...wobbly([b + size * 0.05, h.cy + size * 0.44], [a - size * 0.05, h.cy + size * 0.47], i + 9, size * 0.04)], { closed: true, fill: col });
    });
    set.lines.forEach((l, i) => {
      const hot = kind === 'marker' ? hits.flatMap((h, j) => h.line === i && stroke(j) > 0.5 ? h.words : []) : [];
      lineUp(l, come(t, i * 0.1, 0.7), { ...set.o, x, y: top + lh * (i + 0.5), align: al, hot, hotFill: o.ink ?? inkOn(col) });
    });
    if (kind !== 'marker') hits.forEach((h, i) => {
      const k = stroke(i); if (k <= 0) return;
      const pen = { stroke: col, width: size * 0.075, trim: [0, k], smooth: true };
      if (kind === 'underline') path(wobbly([h.x0, h.cy + size * 0.56], [h.x1, h.cy + size * 0.52], i + 3, size * 0.035), pen);
      else if (kind === 'strike') path(wobbly([h.x0 - size * 0.1, h.cy + size * 0.04], [h.x1 + size * 0.1, h.cy - size * 0.04], i + 4, size * 0.03), pen);
      else path(loop((h.x0 + h.x1) / 2, h.cy, (h.x1 - h.x0) / 2 + size * 0.35, size * 0.72, i + 5), pen);
    });
  });
}
const underline = (t, o = {}) => highlight(t, { ...o, kind: 'underline' });
/** An ellipse drawn by hand: it does not quite meet itself. */
function loop(cx, cy, rx, ry, seed) {
  return Array.from({ length: 40 }, (_, i) => { const k = i / 39, a = -2.6 + k * TAU * 1.08, w = 1 + (noise(k * 4, seed * 5.7) - 0.5) * 0.14 + k * 0.05; return [cx + Math.cos(a) * rx * w, cy + Math.sin(a) * ry * w]; });
}
function typewriter(t, o = {}) {
  const th = TH(o), u = U(), s = o.text ?? 'Start with a sentence.', width = o.width ?? safe().w * 0.86, cps = o.cps ?? 18;
  const set = setLines(s, width, head(th, o.size ?? 90 * u, { font: o.font ?? 'mono', weight: o.weight ?? 500, spacing: 0 }), 6), size = set.o.size, lh = size * 1.35;
  const wide = Math.max(...set.lines.map((l) => widthOf(l, set.o))), x = o.x ?? (W - wide) / 2, y = o.y ?? H / 2;
  let n = Math.floor(clamp((t - (o.delay ?? 0)) * cps, 0, 1e6)), shown = n;
  leaving(t, o, () => {
    let cx = x, cy = y - (set.lines.length - 1) * lh / 2;
    for (let i = 0; i < set.lines.length; i++) {
      const l = set.lines[i], part = l.slice(0, Math.max(0, n)), ly = y + (i - (set.lines.length - 1) / 2) * lh;
      if (part) text(part, { ...set.o, x, y: ly, align: 'left' });
      if (n >= 0) { cx = x + widthOf(part.replace(/ /g, '_'), set.o); cy = ly; }
      n -= l.length + 1;
    }
    const busy = shown > 0 && shown < s.length;
    if (o.caret !== false && (busy || Math.floor(t * 2) % 2 === 0)) rect({ x: cx + size * 0.12, y: cy, w: size * 0.09, h: size * 1.02, fill: o.accent ?? th.accent });
  });
}
const SIGNS = 'ABCDEFGHKNPRSTUVXYZ0123456789#%&*+=?';
/** Letters that tumble through signs and settle from left to right. */
function scramble(t, o = {}) {
  const th = TH(o), u = U(), s = o.text ?? 'MONTART', dur = o.dur ?? 1.4;
  const st = fit(s, o.width ?? safe().w * 0.9, head(th, o.size ?? 190 * u, { font: o.font ?? 'mono', spacing: 0 }));
  const x = o.x ?? W / 2, y = o.y ?? H / 2, total = widthOf(s, st), left = x - total / 2, k = clamp((t - (o.delay ?? 0)) / dur), n = s.length;
  if (t < (o.delay ?? 0)) return;
  leaving(t, o, () => {
    if (k >= 1) return void text(s, { ...st, x, y });
    [...s].forEach((c, i) => {
      if (c === ' ' || k < i / n * 0.45) return;
      const done = k >= 0.35 + i / n * 0.65, cw = widthOf(c, st), cx = left + widthOf(s.slice(0, i + 1), st) - cw / 2;
      const r = random(i * 97 + Math.floor(t * 24) + 3);
      text(done ? c : r.pick([...SIGNS]), { ...st, x: cx, y, fill: done ? st.fill : o.accent ?? th.accent, loose: !done });
    });
  });
}
/** One word of a line rolls over into the next. */
function wordSwap(t, o = {}) {
  const th = TH(o), u = U(), before = o.before ?? 'Make it', after = o.after ?? '', words = o.words ?? ['shorter', 'louder', 'yours'], every = o.every ?? 1.2;
  let st = head(th, o.size ?? 130 * u);
  const longest = words.reduce((a, w) => widthOf(w, st) > widthOf(a, st) ? w : a, words[0]), whole = [before, longest, after].filter(Boolean).join(' ');
  const two = widthOf(whole, st) > safe().w * 0.94 && widthOf(whole, st) > 0 && tall();
  st = fit(two ? longest : whole, o.width ?? safe().w * 0.94, st);
  if (two) st = fit(before + ' ' + after, safe().w * 0.94, st);
  const size = st.size, space = size * 0.28, x = o.x ?? W / 2, y = o.y ?? H / 2;
  const i = Math.min(words.length - 1, Math.max(0, Math.floor((t - (o.delay ?? 0)) / every))), since = t - (o.delay ?? 0) - i * every;
  const k = i > 0 ? come(since, 0, 0.5, 'snap') : 1;
  const ww = i > 0 ? mix(widthOf(words[i - 1], st), widthOf(words[i], st), k) : widthOf(words[0], st);
  const wb = widthOf(before, st), wa = widthOf(after, st);
  let left = x - (wb + (before ? space : 0) + ww + (after ? space + wa : 0)) / 2, wy = y, slot;
  if (two) { wy = y + size * 0.62; slot = x; } else slot = left + wb + (before ? space : 0) + ww / 2;
  leaving(t, o, () => {
    const q = come(t, 0, 0.6);
    if (q <= 0) return;
    group({ opacity: q, y: (1 - q) * 30 * u }, () => {
      if (two) text([before, after].filter(Boolean).join(' '), { ...st, x, y: y - size * 0.62 });
      else {
        if (before) text(before, { ...st, x: left, y, align: 'left' });
        if (after) text(after, { ...st, x: slot + ww / 2 + space, y, align: 'left' });
      }
      const acc = { ...st, fill: o.color ?? th.accent };
      if (k >= 1) text(words[i], { ...acc, x: slot, y: wy });
      else group({ clip: { x: slot, y: wy + size * 0.04, w: W * 2, h: size * 1.24 } }, () => {
        text(words[i - 1], { ...acc, x: slot, y: wy - k * size * 1.25, loose: true });
        text(words[i], { ...acc, x: slot, y: wy + (1 - k) * size * 1.25, loose: true });
      });
    });
  });
}
/** Words that tear for a moment, on a schedule of their own. */
function glitch(t, o = {}) {
  const th = TH(o), u = U(), s = o.text ?? 'SIGNAL LOST', every = o.every ?? 1.1, long = o.for ?? 0.22, amount = (o.amount ?? 1) * 40 * u;
  const st = fit(s, o.width ?? safe().w * 0.88, head(th, o.size ?? 200 * u)), x = o.x ?? W / 2, y = o.y ?? H / 2, size = st.size, w = widthOf(s, st);
  leaving(t, o, () => {
    const on = ((t % every) + every) % every < long;
    if (!on) return void text(s, { ...st, x, y });
    const r = random(Math.floor(t * 20) + 11);
    text(s, { ...st, x: x - r(amount * 0.3, amount), y, fill: o.a ?? '#ff2a4d', opacity: 0.8, loose: true });
    text(s, { ...st, x: x + r(amount * 0.3, amount), y, fill: o.b ?? '#16e0c8', opacity: 0.8, loose: true });
    const cuts = 4, h = size * 1.2;
    for (let i = 0; i < cuts; i++) {
      const dx = r() < 0.5 ? 0 : r(-amount * 2, amount * 2), cy = y - h / 2 + h / cuts * (i + 0.5);
      group({ clip: { x, y: cy, w: w + amount * 8, h: h / cuts + 0.5 } }, () => text(s, { ...st, x: x + dx, y, loose: true }));
    }
    rect({ x: x + r(-w / 2, w / 2), y: y + r(-h / 2, h / 2), w: r(size * 0.4, size * 1.6), h: r(3, 12) * u, fill: th.accent, loose: true });
  });
}
/** Names that scroll up: rows of [role, name]; a row with one entry is a heading. */
function credits(t, o = {}) {
  const th = TH(o), u = U(), rows = o.rows ?? [['Directed by', 'You'], ['Edited by', 'You'], ['Sound', 'You'], ['Titles', 'Montart']], size = o.size ?? 44 * u;
  const gap = size * 2.2, speed = (o.speed ?? 120) * u, start = o.from ?? H + gap, x = o.x ?? W / 2, one = tall() && W < 1200;
  rows.forEach((r, i) => {
    const y = start + i * gap * (one ? 1.5 : 1) - t * speed;
    if (y < -gap || y > H + gap) return;
    if (r.length < 2) return void text(String(r[0]).toUpperCase(), { ...fit(String(r[0]).toUpperCase(), W * 0.8, head(th, size * 1.1, { fill: th.accent, spacing: 0.2 })), x, y, loose: true });
    const a = body(th, size * 0.72, { fill: th.sub, spacing: 0.08 }), b = head(th, size, { spacing: 0.01 });
    if (one) { text(String(r[0]).toUpperCase(), { ...fit(r[0], W * 0.86, a), x, y: y - size * 0.55, loose: true }); text(r[1], { ...fit(r[1], W * 0.86, b), x, y: y + size * 0.55, loose: true }); }
    else { text(String(r[0]).toUpperCase(), { ...fit(String(r[0]).toUpperCase(), W * 0.36, a), x: x - size * 0.5, y, align: 'right', loose: true }); text(r[1], { ...fit(r[1], W * 0.36, b), x: x + size * 0.5, y, align: 'left', loose: true }); }
  });
}
function endCard(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), x = o.x ?? W / 2, y = o.y ?? H / 2;
  const a = fit(o.title ?? 'Montart', s.w * 0.9, head(th, o.size ?? 190 * u)), size = a.size;
  const b = setLines(o.sub ?? 'A free video editor for Windows', s.w * 0.82, body(th, Math.max(32 * u, size * 0.24), { fill: th.sub }), 2);
  const label = o.button === undefined ? 'Get it free' : o.button;
  const bs = body(th, b.o.size * 0.95, { weight: 700, fill: o.buttonText ?? th.bg });
  const bw = label ? widthOf(label, bs) + bs.size * 2.4 : 0, bh = bs.size * 2.3;
  const hs = b.lines.length * b.o.size * 1.4, total = size + size * 0.25 + hs + (label ? bh + size * 0.35 : 0) + (o.url ? b.o.size * 2 : 0);
  let top = y - total / 2;
  leaving(t, o, () => {
    lineUp(o.title ?? 'Montart', come(t, 0, 0.8), { ...a, x, y: top + size * 0.5 });
    b.lines.forEach((l, i) => fadeUp(l, come(t, 0.35 + i * 0.08, 0.6), { ...b.o, x, y: top + size * 1.25 + b.o.size * 1.4 * (i + 0.5) }));
    let at = top + size * 1.25 + hs + size * 0.35;
    if (label) {
      const q = spring(t, 0.7, 0, 1, { period: 0.5, calm: 0.6 });
      if (q > 0.01) group({ x, y: at + bh / 2, scale: q }, () => { rect({ w: bw, h: bh, round: bh / 2, fill: o.accent ?? th.accent }); text(label, { ...bs, x: 0, y: 0, loose: t < 1.4 }); });
      at += bh;
    }
    if (o.url) fadeUp(o.url, come(t, 1.0, 0.6), { ...fit(o.url, s.w * 0.9, body(th, b.o.size * 0.82, { fill: th.sub, spacing: 0.06 })), x, y: at + b.o.size * 1.4 });
  });
}
/** A chapter opener: number, rule, title. */
function chapter(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), x = o.x ?? s.x + (tall() ? 0 : s.w * 0.06), y = o.y ?? H / 2, num = String(o.number ?? 1).padStart(2, '0');
  const room = W - x - s.x, set = setLines(o.title ?? 'The first cut', room, head(th, o.size ?? 150 * u), 3), size = set.o.size, lh = size * 1.05;
  const top = y - (set.lines.length * lh + size * 0.9) / 2;
  leaving(t, o, () => {
    fadeUp(num, come(t, 0, 0.5), { ...head(th, size * 0.5, { fill: th.accent, spacing: 0.02 }), x, y: top + size * 0.25, align: 'left' });
    rect({ x: x + room * 0.5 * come(t, 0.15, 0.8, 'glide'), y: top + size * 0.68, w: room * come(t, 0.15, 0.8, 'glide'), h: 2.5 * u, fill: th.line });
    set.lines.forEach((l, i) => lineUp(l, come(t, 0.35 + i * 0.1, 0.75), { ...set.o, x, y: top + size * 0.9 + lh * (i + 0.5), align: 'left' }));
  });
}
/** Hollow letters first, then colour runs through them from the left. */
function outlineFill(t, o = {}) {
  const th = TH(o), u = U(), s = o.text ?? 'MONTART';
  const st = fit(s, o.width ?? safe().w * 0.9, head(th, o.size ?? 300 * u, { font: o.font ?? 'AvenirNext-Heavy' })), x = o.x ?? W / 2, y = o.y ?? H / 2, size = st.size, w = widthOf(s, st);
  leaving(t, o, () => {
    const a = come(t, 0, 0.9, 'out'), k = come(t, o.fillAt ?? 1.0, 0.9, 'whip');
    if (a <= 0) return;
    if (k < 1) text(s, { ...st, x, y, fill: null, stroke: o.line ?? st.fill, reveal: { how: 'fade', k: a } });
    if (k > 0) {
      const col = o.color ?? th.accent;
      if (k >= 1) text(s, { ...st, x, y, fill: col });
      else {
        group({ clip: { x: x - w / 2 - size * 0.1 + (w + size * 0.2) * k / 2, y, w: (w + size * 0.2) * k, h: size * 1.4 } }, () => text(s, { ...st, x, y, fill: col }));
        rect({ x: x - w / 2 - size * 0.1 + (w + size * 0.2) * k, y, w: 6 * u, h: size * 0.95, fill: col });
      }
    }
  });
}
/** Places along a line of points. */
function along(pts) {
  const lens = [0]; for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = lens[lens.length - 1] || 1;
  const at = (d) => {
    let i = 1; while (i < pts.length - 1 && lens[i] < d) i++;
    const a = pts[i - 1], b = pts[i], k = (d - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1);
    return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, turn: deg(Math.atan2(b[1] - a[1], b[0] - a[0])) };
  };
  return { total, at };
}
/** Words set along any line of points, or round a circle. */
function pathText(t, o = {}) {
  const th = TH(o), u = U(), s = o.text ?? 'CUT ON THE BEAT  -  TRIM WHAT DRAGS  -  ';
  const cx = o.x ?? W / 2, cy = o.y ?? H / 2, r = o.r ?? Math.min(W, H) * 0.32;
  const pts = o.d ?? Array.from({ length: 181 }, (_, i) => [cx + Math.cos(i / 180 * TAU - Math.PI / 2) * r, cy + Math.sin(i / 180 * TAU - Math.PI / 2) * r]);
  const p = along(pts), round = !o.d;
  let st = head(th, o.size ?? 62 * u, { fill: o.color ?? th.fg, spacing: 0 });
  const track = o.track ?? 0.06, need = widthOf(s.replace(/ /g, 'i'), st) + st.size * track * s.length;
  if (need > p.total) st.size *= p.total / need;
  const size = st.size, extra = round ? (p.total - widthOf(s.replace(/ /g, 'i'), st)) / s.length : size * track;
  leaving(t, o, () => {
    let d = (o.speed ?? 40) * u * t;
    [...s].forEach((c, i) => {
      const w = widthOf(c === ' ' ? 'i' : c, st), mid = d + w / 2;
      d += w + extra;
      const q = come(t, i * (o.every ?? 0.025), 0.4);
      if (c === ' ' || q <= 0) return;
      const at = p.at(round ? ((mid % p.total) + p.total) % p.total : mid);
      if (!round && mid > p.total) return;
      text(c, { ...st, x: at.x, y: at.y, turn: at.turn, opacity: q });
    });
  });
}

// Data ------------------------------------------------------------------------------------------------------
const PALETTE = (th) => [th.accent, th.accent2, blend(th.fg, th.bg, 0.45), blend(th.accent, th.bg, 0.5), blend(th.accent2, th.bg, 0.55), blend(th.fg, th.bg, 0.72)];
const entries = (d) => d.map((e) => Array.isArray(e) ? { label: e[0], value: e[1] } : e);
const SAMPLE = [['Import', 8], ['Rough cut', 21], ['Fine cut', 34], ['Sound', 19], ['Titles', 12]];
const unitly = (v, o, dec) => (o.prefix ?? '') + spell(v, dec, o.sep ?? ',') + (o.unit ?? '');
const decimalsOf = (list, o) => o.decimals ?? (list.every((v) => Number.isInteger(v)) ? 0 : 1);
/** Title and note at the head of a chart; gives back the room left for the chart itself. */
function chartFrame(t, o, th) {
  const u = U(), s = safe(), w = o.w ?? s.w * (tall() ? 1 : 0.86), h = o.h ?? (tall() ? s.h * 0.55 : s.h * 0.92);
  const x = (o.x ?? W / 2) - w / 2, y = (o.y ?? H / 2) - h / 2;
  let used = 0;
  if (o.title) { const a = setLines(o.title, w, head(th, o.titleSize ?? 62 * u), 2); a.lines.forEach((l, i) => lineUp(l, come(t, i * 0.08, 0.7), { ...a.o, x, y: y + a.o.size * (0.5 + i * 1.1), align: 'left' })); used = a.o.size * (1.1 * a.lines.length + 0.25); }
  if (o.note) { const b = fit(o.note, w, body(th, 30 * u, { fill: th.sub })); fadeUp(o.note, come(t, 0.2, 0.5), { ...b, x, y: y + used + b.size * 0.2, align: 'left' }); used += b.size * 1.7; }
  if (used) used += 30 * u;
  return boxAt(x, y + used, w, h - used);
}
/** Bars that grow from a baseline with their values. horizontal is chosen by itself when the film is tall. */
function barChart(t, o = {}) {
  const th = TH(o), u = U(), data = entries(o.data ?? SAMPLE), n = Math.min(data.length, 40), values = data.map((d) => d.value), dec = decimalsOf(values, o);
  const max = o.max ?? Math.max(1e-9, ...values), flat = o.horizontal ?? (tall() || n > 8), hot = o.hot ?? values.indexOf(Math.max(...values));
  leaving(t, o, () => {
    const b = chartFrame(t, o, th);
    if (flat) {
      const gap = Math.min(b.h / n, 130 * u), th_ = gap * 0.42, top = b.y + (b.h - gap * n) / 2;
      const fs = Math.min(34 * u, gap * 0.3), vw = figureWidth(unitly(max, o, dec), head(th, fs * 1.15, { spacing: 0 })) + 24 * u;
      data.slice(0, n).forEach((d, i) => {
        const q = come(t, 0.35 + i * 0.09, 0.9), gy = top + gap * i, len = Math.max(0, d.value / max) * (b.w - vw), by = gy + gap * 0.62, c = d.color ?? (i === hot ? th.accent : blend(th.fg, th.bg, 0.62));
        fadeUp(d.label, come(t, 0.25 + i * 0.09, 0.5), { ...fit(d.label, b.w, body(th, fs, { fill: i === hot ? th.fg : th.sub, weight: 600 })), x: b.x, y: gy + gap * 0.22, align: 'left' });
        if (q <= 0) return;
        rect({ x: b.x + len * q / 2, y: by, w: Math.max(2, len * q), h: th_, round: Math.min(5 * u, th_ / 2), fill: c });
        figures(unitly(d.value * q, o, dec), b.x + len * q + 14 * u, by, head(th, fs * 1.15, { spacing: 0, opacity: Math.min(1, q * 3) }), 'left', q < 1);
      });
    } else {
      const slot = b.w / n, bw = Math.min(slot * 0.62, 200 * u), labelH = 62 * u, base = b.bottom - labelH, room = base - b.y - 60 * u;
      const fs = Math.min(32 * u, ...data.slice(0, n).map((d) => fit(d.label, slot * 0.92, body(th, 32 * u, { weight: 600 })).size));
      const vs = Math.min(46 * u, ...values.map((v) => 46 * u * Math.min(1, slot * 0.92 / figureWidth(unitly(v, o, dec), head(th, 46 * u, { spacing: 0 })))));
      for (let g = 1; g <= 3; g++) rect({ x: b.x + b.w / 2, y: base - room * g / 3, w: b.w * come(t, 0.1, 0.8, 'glide'), h: 1.2 * u, fill: th.line });
      data.slice(0, n).forEach((d, i) => {
        const q = come(t, 0.35 + i * 0.09, 0.9), cx = b.x + slot * (i + 0.5), h = Math.max(0, d.value / max) * room * q, c = d.color ?? (i === hot ? th.accent : blend(th.fg, th.bg, 0.62));
        fadeUp(d.label, come(t, 0.25 + i * 0.09, 0.5), { ...body(th, fs, { fill: i === hot ? th.fg : th.sub, weight: 600 }), x: cx, y: base + labelH * 0.55 });
        if (q <= 0) return;
        rect({ x: cx, y: base - h / 2, w: bw, h: Math.max(1, h), fill: c });
        figures(unitly(d.value * q, o, dec), cx, base - h - vs * 0.75, head(th, vs, { spacing: 0, opacity: Math.min(1, q * 3), fill: i === hot ? th.accent : th.fg }), 'center', q < 1);
      });
      rect({ x: b.x + b.w * come(t, 0, 0.7, 'glide') / 2, y: base + 1 * u, w: b.w * come(t, 0, 0.7, 'glide'), h: 3 * u, fill: th.fg });
    }
  });
}
/** Bars that overtake one another through the years. series: [{label, values}], periods: names of the steps. */
function racingBars(t, o = {}) {
  const th = TH(o), u = U(), series = o.series ?? [{ label: 'Cuts', values: [4, 9, 15, 22, 30] }, { label: 'Captions', values: [1, 4, 14, 29, 41] }, { label: 'Colour', values: [6, 8, 11, 13, 17] }, { label: 'Sound', values: [3, 7, 9, 18, 24] }, { label: 'Titles', values: [5, 6, 7, 8, 9] }];
  const periods = o.periods ?? series[0].values.map((_, i) => 'Week ' + (i + 1)), steps = periods.length - 1, dur = o.dur ?? Math.max(2, steps * 1.2);
  const n = Math.min(series.length, o.top ?? 8), cols = PALETTE(th);
  const valuesAt = (time) => { const p = clamp((time - 0.5) / dur) * steps, i = Math.min(steps - 1, Math.floor(p)), k = ease.soft(p - i); return series.map((s) => mix(s.values[i] ?? 0, s.values[i + 1] ?? 0, k)); };
  // A bar's row is its mean rank over a short while, so that passing is a slide and not a jump.
  const ranks = series.map(() => 0);
  for (let j = -4; j <= 4; j++) { const v = valuesAt(t + j * 0.05); v.map((x, i) => [x, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i], r) => ranks[i] += r / 9); }
  const v = valuesAt(t), max = Math.max(1e-9, ...v), dec = o.decimals ?? 0;
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), gap = Math.min(b.h / n, 140 * u), fs = Math.min(34 * u, gap * 0.34);
    const lw = Math.min(b.w * 0.3, Math.max(...series.map((s) => widthOf(s.label, body(th, fs, { weight: 700 })))) + 26 * u), vw = figureWidth(unitly(max, o, dec), head(th, fs, { spacing: 0 })) + 24 * u;
    series.forEach((s, i) => {
      if (ranks[i] > n - 0.5) return;
      const cy = b.y + gap * (ranks[i] + 0.5), q = come(t, 0.1 + i * 0.05, 0.6), len = (b.w - lw - vw) * v[i] / max * q;
      if (q <= 0) return;
      text(s.label, { ...fit(s.label, lw - 14 * u, body(th, fs, { weight: 700 })), x: b.x + lw - 14 * u, y: cy, align: 'right', opacity: q });
      rect({ x: b.x + lw + len / 2, y: cy, w: Math.max(2, len), h: gap * 0.66, round: 5 * u, fill: s.color ?? cols[i % cols.length] });
      figures(unitly(v[i], o, dec), b.x + lw + len + 14 * u, cy, head(th, fs, { spacing: 0, opacity: q }), 'left');
    });
    const p = periods[Math.round(clamp((t - 0.5) / dur) * steps)];
    text(p, { ...fit(p, b.w * 0.35, head(th, 90 * u, { fill: fade(th.fg, 0.28) })), x: b.right, y: b.bottom - 60 * u, align: 'right' });
  });
}
const nice = (max) => { const e = 10 ** Math.floor(Math.log10(Math.max(1e-9, max))), m = max / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e; };
/** A line that draws itself, with a dot at its head and the value there. */
function lineChart(t, o = {}) {
  const th = TH(o), u = U(), values = (o.values ?? [12, 18, 15, 27, 31, 29, 44, 58]).slice(0, 400), n = values.length, dec = decimalsOf(values, o);
  const low = o.min ?? Math.min(0, ...values), top = o.max ?? low + nice((Math.max(...values, ...(o.compare ?? [])) - low) * 1.08);
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), fs = 28 * u, st = body(th, fs, { fill: th.sub, weight: 500 });
    const axis = Math.max(...[0, 1, 2, 3, 4].map((g) => widthOf(unitly(mix(low, top, g / 4), o, decimalsOf([top / 4], o)), st))) + 22 * u;
    const x0 = b.x + axis, x1 = b.right - 30 * u, y1 = b.bottom - (o.labels ? fs * 2 : 8 * u), y0 = b.y + 70 * u;
    const X = (i) => x0 + (x1 - x0) * (n < 2 ? 0.5 : i / (n - 1)), Y = (v) => y1 - (y1 - y0) * (v - low) / ((top - low) || 1);
    const k = come(t, 0.5, o.dur ?? 2.2, 'glide'), q = come(t, 0.1, 0.6);
    if (q > 0) for (let g = 0; g <= 4; g++) {
      const v = mix(low, top, g / 4), y = Y(v);
      rect({ x: x0 + (x1 - x0) * q / 2, y, w: (x1 - x0) * q, h: (g ? 1.2 : 2.5) * u, fill: g ? th.line : th.sub });
      text(unitly(v, o, decimalsOf([top / 4], o)), { ...st, x: x0 - 16 * u, y, align: 'right', opacity: q });
    }
    if (o.labels) {
      const every = Math.max(1, Math.ceil(o.labels.length / (tall() ? 4 : 8)));
      o.labels.slice(0, n).forEach((l, i) => { if ((i % every === 0 && n - 1 - i >= every) || i === n - 1) text(l, { ...fit(l, (x1 - x0) / n * every * 0.95, st), x: clamp(X(i), x0, b.right - widthOf(l, st) / 2), y: y1 + fs * 1.3, opacity: q }); });
    }
    const pts = values.map((v, i) => [X(i), Y(v)]);
    if (o.compare) path(o.compare.slice(0, n).map((v, i) => [X(i), Y(v)]), { stroke: fade(th.sub, 0.6), width: 4 * u, dash: [10 * u, 12 * u], trim: [0, k] });
    if (k <= 0 || n < 2) return;
    const at = k * (n - 1), i = Math.min(n - 2, Math.floor(at)), f = at - i, hx = mix(X(i), X(i + 1), f), hy = mix(pts[i][1], pts[i + 1][1], f);
    const drawn = [...pts.slice(0, i + 1), [hx, hy]], col = o.color ?? th.accent;
    if (o.area) path([...drawn, [hx, y1], [x0, y1]], { closed: true, fill: linear([fade(col, 0.34), fade(col, 0.02)], 90) });
    path(drawn, { stroke: col, width: 7 * u });
    circle({ x: hx, y: hy, r: 20 * u, fill: fade(col, 0.2) });
    circle({ x: hx, y: hy, r: 10 * u, fill: col, stroke: th.bg, width: 3 * u });
    // The label rides above the head and keeps inside the chart.
    const label = unitly(mix(values[i], values[i + 1], f), o, dec), ls = head(th, 42 * u, { spacing: 0 }), lw = figureWidth(label, ls) + 32 * u;
    const lx = clamp(hx - (hx > b.right - lw ? lw / 2 : 0), x0 + lw / 2, b.right - lw / 2), ly = hy - 58 * u;
    rect({ x: lx, y: ly, w: lw, h: 62 * u, round: 10 * u, fill: th.fg });
    figures(label, lx, ly, { ...ls, fill: th.bg }, 'center', k < 1);
  });
}
const areaChart = (t, o = {}) => lineChart(t, { ...o, area: true });
const arc = (cx, cy, r, a, b) => { const n = Math.max(2, Math.ceil(Math.abs(b - a) / 0.05)); return Array.from({ length: n + 1 }, (_, i) => { const q = a + (b - a) * i / n; return [cx + Math.cos(q) * r, cy + Math.sin(q) * r]; }); };
/** Parts of a whole, with a legend that never overlaps. */
function donut(t, o = {}) {
  const th = TH(o), u = U(), data = entries(o.data ?? [['Cutting', 46], ['Sound', 27], ['Titles', 15], ['Colour', 12]]).slice(0, 8);
  const total = data.reduce((a, d) => a + Math.max(0, d.value), 0) || 1, cols = PALETTE(th), hot = o.hot ?? 0, dec = decimalsOf(data.map((d) => d.value), o);
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), down = tall(), r = down ? Math.min(b.w * 0.36, b.h * 0.27) : Math.min(b.h * 0.42, b.w * 0.22), wide = r * 0.34;
    const cx = down ? b.cx : b.x + r + 20 * u, cy = down ? b.y + r + 20 * u : b.cy, k = come(t, 0.3, 1.4, 'glide');
    let a = -Math.PI / 2;
    data.forEach((d, i) => {
      const span = Math.max(0, d.value) / total * TAU, from = a, to = Math.min(a + span - 0.018, -Math.PI / 2 + TAU * k);
      a += span;
      if (to > from) path(arc(cx, cy, r - wide / 2, from, to), { stroke: d.color ?? cols[i % cols.length], width: i === hot ? wide * 1.14 : wide, cap: 'butt' });
    });
    const centre = o.center ?? Math.round(data[hot].value / total * 100) + '%';
    const cs = fit(centre, (r - wide) * 1.6, head(th, r * 0.5, { spacing: 0 }));
    fadeUp(centre, come(t, 0.8, 0.6), { ...cs, x: cx, y: cy - (o.center ? 0 : cs.size * 0.16) });
    if (!o.center) fadeUp(data[hot].label, come(t, 0.95, 0.6), { ...fit(data[hot].label, (r - wide) * 1.6, body(th, r * 0.14, { fill: th.sub })), x: cx, y: cy + cs.size * 0.56 });
    const lx = down ? b.x : cx + r + 90 * u, lw = down ? b.w : b.right - lx, gap = Math.min(92 * u, (down ? b.bottom - cy - r - 40 * u : b.h) / data.length);
    const ly = down ? cy + r + 50 * u : b.cy - gap * data.length / 2, fs = Math.min(36 * u, gap * 0.44);
    data.forEach((d, i) => {
      const q = come(t, 0.6 + i * 0.12, 0.5), y = ly + gap * (i + 0.5), value = unitly(d.value, o, dec), vs = head(th, fs * 1.1, { spacing: 0 }), vw = figureWidth(value, vs);
      if (q <= 0) return;
      group({ opacity: q, x: (1 - q) * 30 * u }, () => {
        circle({ x: lx + fs * 0.4, y, r: fs * 0.34, fill: d.color ?? cols[i % cols.length] });
        text(d.label, { ...fit(d.label, lw - vw - fs * 2.6, body(th, fs, { weight: i === hot ? 700 : 500 })), x: lx + fs * 1.3, y, align: 'left', loose: q < 1 });
        figures(value, lx + lw, y, vs, 'right', false);
        rect({ x: lx + lw / 2, y: y + gap / 2, w: lw, h: 1.2 * u, fill: th.line });
      });
    });
  });
}
/** A bar that fills, with its label and share. */
function progress(t, o = {}) {
  const th = TH(o), u = U(), w = o.w ?? Math.min(safe().w, 1100 * u), x = (o.x ?? W / 2) - w / 2, y = o.y ?? H / 2, h = o.h ?? 26 * u;
  const value = clamp(o.value ?? 0.72), k = come(t, o.delay ?? 0.15, o.dur ?? 1.6, 'glide') * value;
  leaving(t, o, () => {
    const pct = Math.round(k * 100) + '%', ps = head(th, 46 * u, { spacing: 0 });
    text(o.label ?? 'Exporting', { ...fit(o.label ?? 'Exporting', w - figureWidth('100%', ps) - 30 * u, body(th, 40 * u, { weight: 600 })), x, y: y - h - 32 * u, align: 'left' });
    figures(pct, x + w, y - h - 32 * u, ps, 'right', k < value);
    rect({ x: x + w / 2, y, w, h, round: h / 2, fill: th.line });
    if (k > 0) rect({ x: x + Math.max(h, w * k) / 2, y, w: Math.max(h, w * k), h, round: h / 2, fill: o.color ?? th.accent });
  });
}
/** A ring that fills, the share in its middle. */
function ring(t, o = {}) {
  const th = TH(o), u = U(), x = o.x ?? W / 2, y = o.y ?? H / 2, r = o.r ?? Math.min(W, H) * 0.24, wide = o.width ?? r * 0.13;
  const value = clamp(o.value ?? 0.72), k = come(t, o.delay ?? 0.1, o.dur ?? 1.6, 'glide') * value;
  leaving(t, o, () => {
    circle({ x, y, r, fill: null, stroke: th.line, width: wide });
    if (k > 0.001) path(arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TAU * k), { stroke: o.color ?? th.accent, width: wide });
    const centre = o.text ?? Math.round(k * 100) + '%';
    figures(centre, x, y, head(th, r * (o.text ? 0.9 : 0.55), { spacing: 0 }), 'center', !o.text && k < value);
    if (o.label) fadeUp(o.label, come(t, 0.3, 0.6), { ...fit(o.label, safe().w, body(th, Math.max(30 * u, r * 0.14), { fill: th.sub, weight: 600 })), x, y: y + r + wide + 52 * u });
  });
}
/** Steps along a line: [{when, what}]. It runs down the frame when the film is tall. */
function timeline(t, o = {}) {
  const th = TH(o), u = U(), items = (o.items ?? [{ when: 'Monday', what: 'Import the takes' }, { when: 'Tuesday', what: 'Rough cut' }, { when: 'Thursday', what: 'Sound and titles' }, { when: 'Friday', what: 'Export' }]).slice(0, 10);
  const n = items.length, every = o.every ?? 0.45;
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), grow = come(t, 0.15, 0.3 + every * (n - 1), 'glide'), down = o.vertical ?? (tall() || n > 6);
    if (down) {
      const gap = b.h / n, x = b.x + 20 * u, y0 = b.y + gap / 2, fs = Math.min(44 * u, gap * 0.24);
      rect({ x, y: y0 + gap * (n - 1) * grow / 2, w: 4 * u, h: gap * (n - 1) * grow, fill: th.line });
      items.forEach((it, i) => {
        const at = 0.15 + i * every, y = y0 + gap * i, p = spring(t, at, 0, 1), q = come(t, at + 0.08, 0.5);
        if (p <= 0.01) return;
        circle({ x, y, r: 14 * u * p, fill: th.bg, stroke: th.accent, width: 6 * u });
        fadeUp(String(it.when).toUpperCase(), q, { ...fit(String(it.when).toUpperCase(), b.w - 80 * u, body(th, fs * 0.72, { fill: th.accent, weight: 700, spacing: 0.1 })), x: x + 50 * u, y: y - fs * 0.6, align: 'left' });
        fadeUp(it.what, q, { ...fit(it.what, b.w - 80 * u, body(th, fs, { weight: 600 })), x: x + 50 * u, y: y + fs * 0.5, align: 'left' });
      });
    } else {
      const slot = b.w / n, y = b.cy, x0 = b.x + slot / 2, fs = 38 * u;
      rect({ x: x0 + slot * (n - 1) * grow / 2, y, w: slot * (n - 1) * grow, h: 4 * u, fill: th.line });
      items.forEach((it, i) => {
        const at = 0.15 + i * every, x = x0 + slot * i, p = spring(t, at, 0, 1), q = come(t, at + 0.08, 0.6), up = i % 2 === 0 ? -1 : 1;
        if (p <= 0.01) return;
        rect({ x, y: y + up * 52 * u * q / 2, w: 2 * u, h: 52 * u * q, fill: th.line });
        circle({ x, y, r: 15 * u * p, fill: th.bg, stroke: th.accent, width: 6 * u });
        const room = Math.min(slot * 1.5, 2 * Math.min(x - b.x, b.right - x));
        const set = setLines(it.what, room, body(th, fs, { weight: 600 }), 2), lh = set.o.size * 1.25, hb = lh * set.lines.length + fs * 1.1;
        const top = up < 0 ? y - 70 * u - hb : y + 70 * u;
        fadeUp(String(it.when).toUpperCase(), q, { ...fit(String(it.when).toUpperCase(), room, body(th, fs * 0.66, { fill: th.accent, weight: 700, spacing: 0.1 })), x, y: top + fs * 0.4 });
        set.lines.forEach((l, j) => fadeUp(l, q, { ...set.o, x, y: top + fs * 1.1 + lh * (j + 0.5) }));
      });
    }
  });
}
/** A table whose rows arrive in turn; \`hot\` marks a row. Figures stand to the right. */
function table(t, o = {}) {
  const th = TH(o), u = U(), heads = o.head ?? ['Format', 'Size', 'Length'], rows = (o.rows ?? [['Landscape', '1920 x 1080', '4:10'], ['Vertical', '1080 x 1920', '0:45'], ['Square', '1080 x 1080', '1:00']]).slice(0, 20);
  const hot = o.hot ?? -1, n = heads.length;
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), gap = Math.min(110 * u, b.h / (rows.length + 1)), top = b.y + (b.h - gap * (rows.length + 1)) / 2;
    let fs = Math.min(38 * u, gap * 0.4);
    const pad = () => fs * 1.6;
    const wide = () => heads.map((h, c) => Math.max(widthOf(String(h).toUpperCase(), body(th, fs * 0.7, { weight: 700, spacing: 0.08 })), ...rows.map((r) => widthOf(String(r[c] ?? ''), body(th, fs, { weight: 700 })))));
    let w = wide(), need = w.reduce((a, v) => a + v + pad(), 0);
    if (need > b.w) { fs *= b.w / need; w = wide(); need = w.reduce((a, v) => a + v + pad(), 0); }
    const spare = (b.w - need) / n, at = []; let x = b.x;
    w.forEach((v) => { at.push([x + pad() / 2, x + v + pad() / 2 + spare]); x += v + pad() + spare; });
    const figure = heads.map((_, c) => c > 0 && rows.every((r) => /^[^A-Za-z]*\\d/.test(String(r[c] ?? ''))));
    heads.forEach((h, c) => text(String(h).toUpperCase(), { ...body(th, fs * 0.7, { fill: th.sub, weight: 700, spacing: 0.08 }), x: figure[c] ? at[c][1] : at[c][0], y: top + gap * 0.55, align: figure[c] ? 'right' : 'left', opacity: come(t, 0.1, 0.5) }));
    rect({ x: b.x + b.w * come(t, 0.1, 0.7, 'glide') / 2, y: top + gap, w: b.w * come(t, 0.1, 0.7, 'glide'), h: 3 * u, fill: th.fg });
    rows.forEach((r, i) => {
      const q = come(t, 0.35 + i * 0.14, 0.55), y = top + gap * (i + 1.5);
      if (q <= 0) return;
      group({ opacity: q, y: (1 - q) * 24 * u }, () => {
        if (i === hot) rect({ x: b.cx, y, w: b.w * come(t, 0.35 + i * 0.14 + 0.3, 0.5), h: gap - 6 * u, round: 8 * u, fill: fade(th.accent, 0.18) });
        rect({ x: b.cx, y: y + gap / 2, w: b.w, h: 1.2 * u, fill: th.line });
        heads.forEach((_, c) => text(String(r[c] ?? ''), { ...body(th, fs, { weight: c === 0 || i === hot ? 700 : 500 }), x: figure[c] ? at[c][1] : at[c][0], y, align: figure[c] ? 'right' : 'left', loose: q < 1 }));
      });
    });
  });
}
/** Two sides: {title, items}. The left is crossed, the right ticked. */
function compare(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), down = tall();
  const sides = [o.left ?? { title: 'By hand', items: ['Scrub for the dull part', 'Cut, ripple, check', 'Do it all again'] }, o.right ?? { title: 'By asking', items: ['Say what drags', 'Watch it change', 'Undo if you must'] }];
  const w = down ? s.w : (s.w - 40 * u) / 2, count = Math.max(sides[0].items.length, sides[1].items.length);
  const h = o.h ?? Math.min(down ? (s.h - 40 * u) / 2 : s.h, 170 * u + count * 100 * u), pad = 54 * u;
  const fs = Math.min(40 * u, ...sides.flatMap((x) => x.items).map((i) => fit(i, w - pad * 2 - 70 * u, body(th, 40 * u)).size));
  leaving(t, o, () => sides.forEach((side, j) => {
    const q = come(t, j * 0.5, 0.7); if (q <= 0) return;
    const cx = down ? W / 2 : s.x + w / 2 + j * (w + 40 * u), cy = down ? H / 2 + (j - 0.5) * (h + 40 * u) : o.y ?? H / 2;
    group({ opacity: q, y: (1 - q) * 60 * u }, () => card({ x: cx, y: cy, w, h, theme: o.theme }, (b) => {
      rect({ x: b.cx, y: b.y + 5 * u, w: w - pad * 2, h: 8 * u, fill: j ? th.accent : th.line });
      text(side.title, { ...fit(side.title, w - pad * 2, head(th, 60 * u)), x: b.x + pad, y: b.y + 80 * u, align: 'left', loose: q < 1 });
      const gap = Math.min(100 * u, (b.h - 170 * u) / count);
      side.items.forEach((it, i) => {
        const at = j * 0.5 + 0.45 + i * 0.22, p = come(t, at, 0.5), y = b.y + 150 * u + gap * (i + 0.5);
        if (p <= 0) return;
        (j ? tick : cross)(b.x + pad + 18 * u, y, 40 * u, come(t, at + 0.15, 0.35, 'out'), j ? th.accent : th.sub);
        text(it, { ...body(th, fs, { fill: j ? th.fg : th.sub }), x: b.x + pad + 70 * u, y: y + (1 - p) * 20 * u, align: 'left', opacity: p, loose: p < 1 });
      });
    }));
  }));
}
/** Figures side by side with what they count: [{value, label, prefix, suffix, decimals}]. */
function stats(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), items = (o.items ?? [{ value: 3, label: 'minutes to a first cut' }, { value: 40, suffix: '%', label: 'shorter, same story' }, { value: 0, prefix: '$', label: 'to use it' }]).slice(0, 8);
  const n = items.length, down = tall(), cols = o.cols ?? (down ? (n > 3 ? 2 : 1) : Math.min(n, 4)), rows = Math.ceil(n / cols);
  const h = Math.min(down ? 420 * u : 440 * u, (s.h - (rows - 1) * 28 * u) / rows), total = h * rows + 28 * u * (rows - 1);
  const cells = gridOf(n, { cols, box: boxAt(s.x, (o.y ?? H / 2) - total / 2, s.w, total), gap: 28 * u });
  const sizes = items.map((it, i) => { const a = head(th, Math.min(170 * u, h * 0.42), { spacing: 0 }), all = (it.prefix ?? '') + spell(it.value, it.decimals ?? 0, ',') + (it.suffix ?? ''), fw = figureWidth(all, a), room = cells[i].w - 80 * u; return fw > room ? a.size * room / fw : a.size; });
  const big = Math.min(...sizes);
  leaving(t, o, () => items.forEach((it, i) => {
    const c = cells[i], q = come(t, i * 0.18, 0.7); if (q <= 0) return;
    group({ opacity: q, y: (1 - q) * 60 * u }, () => card({ x: c.cx, y: c.cy, w: c.w, h: c.h, theme: o.theme }, () => {
      const v = it.value * come(t, 0.15 + i * 0.18, 1.3);
      figures((it.prefix ?? '') + spell(v, it.decimals ?? 0, ',') + (it.suffix ?? ''), c.cx, c.cy - h * 0.1, head(th, big, { spacing: 0, fill: i === (o.hot ?? -1) ? th.accent : th.fg }), 'center', t < 1.45 + i * 0.18);
      rect({ x: c.cx, y: c.cy + h * 0.15, w: 60 * u * come(t, 0.4 + i * 0.18, 0.6), h: 5 * u, fill: th.accent });
      const lb = setLines(String(it.label), c.w - 70 * u, body(th, 34 * u, { fill: th.sub, weight: 600 }), 2);
      lb.lines.forEach((l, j) => text(l, { ...lb.o, x: c.cx, y: c.cy + h * 0.29 + j * lb.o.size * 1.3, loose: q < 1 }));
    }));
  }));
}
/** A field of dots in the shape of lands, with places that ring: [{x, y, label}] in 0 to 1. */
function dotMap(t, o = {}) {
  const th = TH(o), u = U(), pins = o.pins ?? [{ x: 0.22, y: 0.38, label: 'Home studio' }, { x: 0.52, y: 0.3, label: 'On the road' }, { x: 0.76, y: 0.64, label: 'Field crew' }];
  leaving(t, o, () => {
    const b = chartFrame(t, o, th), h = Math.min(b.h, b.w * 0.62), top = b.cy - h / 2, step = o.step ?? Math.max(18 * u, b.w / 74);
    const cols = Math.floor(b.w / step), rows = Math.floor(h / step), land = [], seed = o.seed ?? 3, k = come(t, 0, 1.4, 'glide');
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = i / cols, y = j / rows, v = noise(x * 5 + seed, y * 4) * 0.7 + noise(x * 13, y * 11 + seed) * 0.3 - Math.abs(y - 0.5) * 0.3;
      const near = pins.some((p) => Math.hypot(p.x - x, (p.y - y) * 0.62) < 0.05);
      if ((v > 0.42 || near) && x < k * 1.2) land.push([b.x + (i + 0.5) * step, top + (j + 0.5) * step, step * 0.24 * clamp((k * 1.2 - x) * 5)]);
    }
    dots(land, { fill: blend(th.fg, th.bg, 0.72) });
    pins.forEach((p, i) => {
      const at = 1 + i * (o.every ?? 0.45), s = spring(t, at, 0, 1); if (s <= 0.01) return;
      const x = b.x + p.x * b.w, y = top + p.y * h, again = ((t - at) % 1.6) / 1.6;
      if (t > at) circle({ x, y, r: (16 + 50 * again) * u, fill: null, stroke: fade(th.accent, 0.8 * (1 - again)), width: 3 * u });
      circle({ x, y, r: 13 * u * s, fill: th.accent, stroke: th.bg, width: 4 * u });
      if (p.label) {
        const st = fit(p.label, b.w * 0.4, body(th, 30 * u, { weight: 700 })), lw = widthOf(p.label, st) + 32 * u, lx = clamp(x, b.x + lw / 2, b.right - lw / 2), q = come(t, at + 0.12, 0.45);
        if (q > 0) group({ opacity: q, y: (1 - q) * 16 * u }, () => { rect({ x: lx, y: y - 56 * u, w: lw, h: 52 * u, round: 9 * u, fill: th.card, stroke: th.line, width: 1.5 * u }); text(p.label, { ...st, x: lx, y: y - 56 * u, loose: q < 1 }); });
      }
    });
  });
}
/** A dial with a needle. */
function gauge(t, o = {}) {
  const th = TH(o), u = U(), low = o.min ?? 0, high = o.max ?? 100, value = o.value ?? 68;
  const x = o.x ?? W / 2, r = o.r ?? Math.min(W * 0.36, H * 0.33), y = o.y ?? H / 2 + r * 0.12, wide = r * 0.1;
  const a = Math.PI * 0.8, b = Math.PI * 2.2, k = clamp((value - low) / ((high - low) || 1));
  const q = spring(t, 0.3, 0, 1, { period: 0.9, calm: 0.62 }), now = a + (b - a) * clamp(k * q, 0, 1);
  leaving(t, o, () => {
    path(arc(x, y, r, a, b), { stroke: th.line, width: wide });
    if (now > a + 0.01) path(arc(x, y, r, a, now), { stroke: o.color ?? th.accent, width: wide });
    for (let i = 0; i <= 10; i++) { const g = a + (b - a) * i / 10; line([x + Math.cos(g) * (r - wide * 1.1), y + Math.sin(g) * (r - wide * 1.1)], [x + Math.cos(g) * (r - wide * (i % 5 ? 1.5 : 2)), y + Math.sin(g) * (r - wide * (i % 5 ? 1.5 : 2))], { stroke: th.sub, width: (i % 5 ? 2 : 4) * u }); }
    line([x - Math.cos(now) * r * 0.1, y - Math.sin(now) * r * 0.1], [x + Math.cos(now) * r * 0.68, y + Math.sin(now) * r * 0.68], { stroke: th.fg, width: 9 * u });
    circle({ x, y, r: 20 * u, fill: th.fg });
    figures((o.prefix ?? '') + spell(mix(low, value, clamp(q)), o.decimals ?? 0, ',') + (o.unit ?? ''), x, y + r * 0.42, head(th, r * 0.28, { spacing: 0 }), 'center', t < 2.3);
    if (o.label) fadeUp(o.label, come(t, 0.3, 0.6), { ...fit(o.label, safe().w, body(th, Math.max(28 * u, r * 0.1), { fill: th.sub, weight: 600 })), x, y: y + r * 0.75 });
  });
}

// Screens ---------------------------------------------------------------------------------------------------
/** Draws inside a rounded window of the screen; the given function gets the box. */
function screenIn(b, round, fill, content, t) {
  group({ clip: { x: b.cx, y: b.cy, w: b.w, h: b.h, round } }, () => { rect({ x: b.cx, y: b.cy, w: b.w, h: b.h, fill }); if (content) content(b, t); });
}
/** Three quiet dots at the head of a window. */
const lights = (x, y, u, c) => [0, 1, 2].forEach((i) => circle({ x: x + i * 26 * u, y, r: 7.5 * u, fill: c }));
function skeleton(b, th, t) {
  const u = U(), p = b.w * 0.07;
  if (b.h > b.w * 1.6) b = boxAt(b.x, b.y + b.w * 0.14, b.w, b.h - b.w * 0.14);
  rect({ x: b.x + p + b.w * 0.25 * come(t, 0.2, 0.6), y: b.y + p, w: b.w * 0.5 * come(t, 0.2, 0.6), h: b.h * 0.07, round: 8 * u, fill: th.fg });
  for (let i = 0; i < 3; i++) { const w = b.w * [0.7, 0.62, 0.4][i] * come(t, 0.35 + i * 0.1, 0.6); rect({ x: b.x + p + w / 2, y: b.y + p + b.h * (0.12 + i * 0.06), w, h: b.h * 0.025, round: 6 * u, fill: th.line }); }
  gridOf(3, { cols: b.w < b.h ? 1 : 3, box: boxAt(b.x + p, b.y + b.h * 0.4, b.w - p * 2, b.h * 0.52), gap: p * 0.5 }).forEach((c, i) => { const q = come(t, 0.6 + i * 0.12, 0.6); if (q > 0) rect({ x: c.cx, y: c.cy + (1 - q) * 30 * u, w: c.w, h: c.h, round: 14 * u, fill: i === 0 ? th.accent : th.line, opacity: q }); });
}
function windowBox(o, th, w, h) {
  const x = o.x ?? W / 2, y = o.y ?? H / 2;
  return { x, y, w, h, box: boxAt(x - w / 2, y - h / 2, w, h) };
}
/** A browser window. content(box, t) draws the page. */
function browser(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), { x, y, w, h, box } = windowBox(o, th, o.w ?? Math.min(s.w, 1500 * u), o.h ?? Math.min(s.h * (tall() ? 0.55 : 0.96), 920 * u));
  const bar_ = 70 * u, q = come(t, 0, 0.7);
  if (q <= 0) return;
  leaving(t, o, () => group({ x, y: y + (1 - q) * 90 * u, fromX: x, fromY: y, scale: 0.96 + 0.04 * q, opacity: q }, () => {
    card({ x, y, w, h, theme: o.theme, round: 18 * u }, () => {
      lights(box.x + 34 * u, box.y + bar_ / 2, u, th.line);
      const url = o.url ?? 'yoursite.com', ps = body(th, 25 * u, { fill: th.sub, font: 'sans' }), pw = Math.min(w * 0.5, 620 * u);
      rect({ x, y: box.y + bar_ / 2, w: pw, h: 44 * u, round: 22 * u, fill: th.bg });
      text(url, { ...fit(url, pw - 40 * u, ps), x, y: box.y + bar_ / 2, loose: q < 1 });
      const page = boxAt(box.x + 2 * u, box.y + bar_, w - 4 * u, h - bar_ - 2 * u);
      screenIn(page, 16 * u, o.page ?? th.bg, o.content ?? ((b) => skeleton(b, th, t)), t);
    });
  }));
}
/** A phone. content(box, t) draws the screen, box in film pixels. */
function phone(t, o = {}) {
  const th = TH(o), u = U(), h = o.h ?? Math.min(H * (tall() ? 0.66 : 0.88), W * 0.9 / 0.49), w = o.w ?? h * 0.49;
  const x = o.x ?? W / 2, y = o.y ?? H / 2, q = come(t, 0, 0.8), m = w * 0.035;
  if (q <= 0) return;
  leaving(t, o, () => group({ x, y: y + (1 - q) * 160 * u, fromX: x, fromY: y, turn: (o.turn ?? 0) + (1 - q) * 4, opacity: Math.min(1, q * 1.6) }, () => {
    rect({ x, y: y + 24 * u, w: w * 0.94, h: h * 0.99, round: w * 0.16, fill: '#00000030' });
    for (const [dx, dy, hh] of [[-1, -0.24, 0.07], [-1, -0.14, 0.07], [1, -0.18, 0.11]]) rect({ x: x + dx * w / 2, y: y + dy * h, w: 8 * u, h: h * hh, round: 3 * u, fill: '#3a3a3f' });
    rect({ x, y, w, h, round: w * 0.155, fill: o.body ?? '#151517', stroke: '#47474d', width: 3 * u });
    const scr = boxAt(x - w / 2 + m, y - h / 2 + m, w - m * 2, h - m * 2);
    screenIn(scr, w * 0.125, o.page ?? th.bg, o.content ?? ((b) => skeleton(b, th, t)), t);
    rect({ x, y: scr.y + w * 0.06, w: w * 0.3, h: w * 0.075, round: w * 0.04, fill: '#0b0b0c' });
  }));
}
function laptop(t, o = {}) {
  const th = TH(o), u = U(), w = o.w ?? Math.min(safe().w * 0.86, H * 1.15), h = o.h ?? w * 0.625;
  const x = o.x ?? W / 2, y = o.y ?? H / 2 - 20 * u, q = come(t, 0, 0.8), m = w * 0.014;
  if (q <= 0) return;
  leaving(t, o, () => group({ x, y: y + (1 - q) * 120 * u, fromX: x, fromY: y, opacity: Math.min(1, q * 1.6) }, () => {
    const base = y + h / 2;
    ellipse({ x, y: base + h * 0.075, w: w * 1.15, h: h * 0.05, fill: '#00000033' });
    rect({ x, y, w, h, round: w * 0.022, fill: '#121214', stroke: '#4a4a50', width: 2.5 * u });
    screenIn(boxAt(x - w / 2 + m, y - h / 2 + m, w - m * 2, h - m * 2.6), w * 0.01, o.page ?? th.bg, o.content ?? ((b) => skeleton(b, th, t)), t);
    path([[x - w * 0.6, base], [x + w * 0.6, base], [x + w * 0.56, base + h * 0.055], [x - w * 0.56, base + h * 0.055]], { closed: true, fill: '#b9bbbf' });
    rect({ x, y: base + h * 0.008, w: w * 0.16, h: h * 0.018, round: 5 * u, fill: '#8d9096' });
  }));
}
/** A terminal. Lines starting with "$ " are typed; the rest are printed after them. */
function terminal(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), lines = o.lines ?? ['$ montart --mcp', 'Listening. Open a video and ask for a change.', '$ trim the slow start', 'Cut 00:00 to 00:07. Undo takes it back.'];
  const { x, y, w, h, box } = windowBox(o, th, o.w ?? Math.min(s.w, 1300 * u), o.h ?? Math.min(s.h * (tall() ? 0.55 : 0.9), 760 * u));
  const cps = o.cps ?? 26, pad = 40 * u, bar_ = 62 * u;
  let size = o.size ?? 34 * u;
  const chw = widthOf('MMMMMMMMMM', { size: 100, font: 'mono', weight: 500, spacing: 0 }) / 1000;
  const longest = Math.max(10, ...lines.map((l) => l.length + 1));
  size = Math.max(18 * u, Math.min(size, (w - pad * 2) / (longest * chw)));
  const room = Math.max(8, Math.floor((w - pad * 2) / (size * chw)));
  let at = o.delay ?? 0.4; const rows = [];
  for (const l of lines) {
    const typed = l.startsWith('$ '), raw = typed ? l.slice(2) : l;
    if (typed) { rows.push({ typed, raw: raw.slice(0, room - 2), at }); at += raw.length / cps + 0.35; }
    else { for (let i = 0; i < Math.max(1, raw.length); i += room) rows.push({ typed, raw: raw.slice(i, i + room), at }); at += 0.16; }
  }
  const q = come(t, 0, 0.6); if (q <= 0) return;
  const lh = size * 1.7, most = Math.max(1, Math.floor((h - bar_ - pad) / lh));
  leaving(t, o, () => group({ x, y: y + (1 - q) * 80 * u, fromX: x, fromY: y, opacity: q }, () => {
    card({ x, y, w, h, fill: o.fill ?? '#141416', stroke: '#35353a', round: 18 * u }, () => {
      lights(box.x + 34 * u, box.y + bar_ / 2, u, '#46464c');
      text(o.name ?? 'Terminal', { size: 24 * u, font: 'sans', weight: 600, fill: '#8d8d92', x, y: box.y + bar_ / 2, loose: q < 1 });
      rect({ x, y: box.y + bar_, w, h: 1.5 * u, fill: '#2b2b30' });
      const shown = rows.filter((r) => t >= r.at), first = Math.max(0, shown.length - most), st = { size, font: 'mono', weight: 500, spacing: 0, align: 'left' };
      shown.slice(first).forEach((r, i) => {
        const ly = box.y + bar_ + pad * 0.7 + lh * (i + 0.5), lx = box.x + pad;
        if (r.typed) {
          const part = r.raw.slice(0, Math.floor((t - r.at) * cps));
          text('$', { ...st, x: lx, y: ly, fill: o.accent ?? th.accent, weight: 700 });
          if (part) text(part, { ...st, x: lx + size * chw * 2, y: ly, fill: '#f0f0ec' });
          if (i === shown.length - first - 1 && (part.length < r.raw.length || Math.floor(t * 2) % 2 === 0)) rect({ x: lx + size * chw * (2 + part.length + 0.5), y: ly, w: size * chw, h: size * 1.1, fill: '#f0f0ecaa' });
        } else if (r.raw) text(r.raw, { ...st, x: lx, y: ly, fill: r.raw.startsWith('!') ? '#ff7a6b' : '#9a9aa0', opacity: come(t, r.at, 0.2) });
      });
    });
  }));
}
const KEYWORDS = {
  js: 'const let var function return if else for while of in new class import from export default async await true false null undefined this => switch case break throw try catch',
  swift: 'let var func return if else for while in struct class enum case switch guard import public private static self true false nil try throw throws async await extension protocol',
  python: 'def return if elif else for while in import from class with as True False None and or not lambda yield try except raise async await',
  shell: 'if then else fi for do done echo cd export function local',
  json: 'true false null',
};
/** Splits a line of code into [text, what it is]. */
function tokens(l, lang) {
  const words = new Set((KEYWORDS[lang] ?? KEYWORDS.js).split(' ')), hash = lang === 'python' || lang === 'shell';
  const rx = hash ? /(#.*$)|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_$][\\w$]*)|(\\s+)|(=>|.)/g
                  : /(\\/\\/.*$)|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`[^\`]*\`)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_$][\\w$]*)|(\\s+)|(=>|.)/g;
  const out = []; let m, col = 0;
  while ((m = rx.exec(l)) !== null) {
    const s = m[0];
    const kind = m[1] ? 'comment' : m[2] ? 'string' : m[3] ? 'number' : m[4] ? (words.has(s) ? 'key' : l[rx.lastIndex] === '(' ? 'call' : 'name') : m[5] ? 'space' : words.has(s) ? 'key' : 'mark';
    if (kind !== 'space') { const last = out[out.length - 1]; if (last && last[1] === kind && last[2] + last[0].length === col && kind === 'mark') last[0] += s; else out.push([s, kind, col]); }
    col += s.length;
  }
  return out;
}
const SYNTAX = { comment: '#6f7a72', string: '#a8cf8e', number: '#f2b866', key: '#ff7d66', call: '#7fc4d6', name: '#e6e3da', mark: '#9a9894' };
/** Code in a window. Lines may come one by one or be typed; some can be lit; lines that start "-" or "+" change at changeAt. */
function codeWindow(t, o = {}) {
  const th = TH(o), u = U(), s = safe(), code = String(o.code ?? "film({ length: 6, tempo: 120 });\\n\\ndraw(t => {\\n  // one title, landing on the second beat\\n- title(t, { text: 'Hello' });\\n+ title(t - beat(1), { text: 'Hello' });\\n});").split('\\n').slice(0, 200);
  const lang = o.lang ?? 'js', diff = code.some((l) => /^[-+] /.test(l)), reveal = o.reveal ?? 'lines', changeAt = o.changeAt ?? 2.0;
  const { x, y, w, h, box } = windowBox(o, th, o.w ?? Math.min(s.w, 1400 * u), o.h ?? Math.min(s.h * (tall() ? 0.6 : 0.95), 150 * u + code.length * 58 * u));
  const pad = 36 * u, bar_ = 62 * u, plain = code.map((l) => diff && /^[-+] /.test(l) ? ' ' + l.slice(1) : l);
  const chw = widthOf('MMMMMMMMMM', { size: 100, font: 'mono', weight: 500, spacing: 0 }) / 1000;
  const longest = Math.max(12, ...plain.map((l) => l.length));
  const size = Math.min(o.size ?? 34 * u, (w - pad * 2) / ((longest + 5) * chw), (h - bar_ - pad * 1.5) / (code.length * 1.65));
  const q = come(t, 0, 0.6); if (q <= 0) return;
  const lit = o.steps ? o.steps.filter((p) => t >= p.at).map((p) => [].concat(p.lines)).pop() ?? [] : [].concat(o.highlight ?? []);
  const lh = size * 1.65, k = come(t, changeAt, 0.6, 'glide');
  leaving(t, o, () => group({ x, y: y + (1 - q) * 80 * u, fromX: x, fromY: y, opacity: q }, () => {
    card({ x, y, w, h, fill: o.fill ?? '#17181a', stroke: '#34363a', round: 18 * u }, () => {
      lights(box.x + 34 * u, box.y + bar_ / 2, u, '#46484d');
      text(o.name ?? 'film.js', { size: 24 * u, font: 'sans', weight: 600, fill: '#8d8d92', x, y: box.y + bar_ / 2, loose: q < 1 });
      rect({ x, y: box.y + bar_, w, h: 1.5 * u, fill: '#2a2c30' });
      let ly = box.y + bar_ + pad * 0.6, typed = Math.floor(Math.max(0, t - 0.3) * (o.cps ?? 40)), num = 0;
      code.forEach((raw, i) => {
        const sign = diff && /^[-+] /.test(raw) ? raw[0] : '', src = plain[i];
        const grow = sign === '+' ? k : sign === '-' ? 1 - k : 1;
        const rowH = lh * grow, cy = ly + rowH / 2; ly += rowH;
        if (sign !== '-' || k < 0.5) num++;
        if (grow < 0.02) return;
        const appear = reveal === 'lines' ? come(t, 0.25 + i * (o.every ?? 0.09), 0.4) : 1;
        const colFrom = box.x + pad + size * chw * 4;
        if (lit.includes(i + 1)) rect({ x: box.cx, y: cy, w: w - 4 * u, h: rowH, fill: '#ffffff14' });
        if (lit.includes(i + 1)) rect({ x: box.x + 7 * u, y: cy, w: 7 * u, h: rowH, fill: o.accent ?? th.accent });
        if (sign) rect({ x: box.cx, y: cy, w: w - 4 * u, h: rowH, fill: sign === '+' ? '#4fbf7030' : t < changeAt - 0.6 ? '#00000000' : '#ff5a4830' });
        if (grow < 0.6 || appear <= 0) { typed -= src.length + 1; return; }
        const dim = lit.length && !lit.includes(i + 1) ? 0.45 : 1, al = appear * dim * clamp(grow * 2.5 - 1.5);
        const st = { size, font: 'mono', weight: 500, spacing: 0, align: 'left' };
        text(sign === '+' || (sign === '-' && t >= changeAt - 0.6) ? sign : String(num), { ...st, x: box.x + pad, y: cy, fill: sign ? (sign === '+' ? '#7ddc97' : '#ff8a7c') : '#55585e', opacity: al });
        for (const [s_, kind, col] of tokens(src, lang)) {
          const part = reveal === 'type' && !diff ? s_.slice(0, Math.max(0, typed - col)) : s_;
          if (part.trim()) text(part, { ...st, x: colFrom + col * size * chw, y: cy, fill: SYNTAX[kind], opacity: al, loose: appear < 1 });
        }
        typed -= src.length + 1;
      });
    });
  }));
}
/** A pointer that moves on arcs: path [{at, x, y, click}]. It arrives at \`at\`. */
function cursor(t, o = {}) {
  const th = TH(o), u = U(), pts = o.path ?? [{ at: 0, x: W * 0.8, y: H * 0.85 }, { at: 1.1, x: W * 0.5, y: H * 0.5, click: true }, { at: 2.4, x: W * 0.3, y: H * 0.35, click: true }];
  if (!pts.length || t < pts[0].at - 0.001) return;
  let x = pts[0].x, y = pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dur = Math.min(b.dur ?? 0.8, b.at - a.at);
    if (t < b.at - dur) break;
    const k = ease.glide(clamp((t - (b.at - dur)) / (dur || 1))), dx = b.x - a.x, dy = b.y - a.y, bend = (b.bend ?? 0.14) * (i % 2 ? 1 : -1);
    const mx = (a.x + b.x) / 2 - dy * bend, my = (a.y + b.y) / 2 + dx * bend;
    x = (1 - k) * (1 - k) * a.x + 2 * k * (1 - k) * mx + k * k * b.x; y = (1 - k) * (1 - k) * a.y + 2 * k * (1 - k) * my + k * k * b.y;
  }
  let press = 0;
  for (const p of pts) if (p.click) {
    const s = t - p.at - 0.05;
    if (s > -0.08 && s < 0.14) press = 1 - Math.abs(s - 0.03) / 0.11;
    if (s > 0 && s < 0.5) circle({ x: p.x, y: p.y, r: (10 + 62 * ease.out(s / 0.5)) * u, fill: null, stroke: fade(o.color ?? th.accent, 1 - s / 0.5), width: 6 * u * (1 - s / 0.5) + 1 });
  }
  const sc = (o.size ?? 1) * u * 1.5 * (1 - 0.14 * clamp(press));
  group({ x, y, scale: sc }, () => path('M0 0L0 38L9 30L15 45L23 41.5L17 27L29 27Z', { fill: o.fill ?? '#111114', stroke: '#ffffff', width: 3.2, join: 'round' }));
}
const KEYSIGN = { cmd: '\\u2318', shift: '\\u21E7', option: '\\u2325', alt: 'Alt', control: 'Ctrl', ctrl: 'Ctrl', enter: '\\u23CE', return: '\\u23CE', delete: '\\u232B', tab: '\\u21E5', left: '\\u2190', right: '\\u2192', up: '\\u2191', down: '\\u2193', space: 'space', esc: 'esc' };
/** Key caps that go down together at \`press\`. */
function keycaps(t, o = {}) {
  const th = TH(o), u = U(), names = o.keys ?? ['ctrl', 'Z'], press = o.press ?? 0.9;
  const size = o.size ?? 150 * u, gap = size * 0.2;
  const labels = names.map((n) => KEYSIGN[String(n).toLowerCase()] ?? String(n));
  const wide = labels.map((l) => Math.max(size, widthOf(l, { size: size * 0.36, weight: 600 }) + size * 0.6, l === 'space' ? size * 3 : 0));
  let total = wide.reduce((a, w) => a + w, 0) + gap * (names.length - 1);
  const k = Math.min(1, safe().w / total), x = o.x ?? W / 2, y = o.y ?? H / 2;
  leaving(t, o, () => {
    let at = x - total * k / 2;
    labels.forEach((l, i) => {
      const w = wide[i] * k, h = size * k, cx = at + w / 2; at += w + gap * k;
      const q = spring(t, i * 0.09, 0, 1, { period: 0.45, calm: 0.65 }), down = show(t, press + i * 0.07, press + 0.55, 0.09, 0.16);
      if (q <= 0.01) return;
      group({ x: cx, y: y + down * h * 0.08, scale: q }, () => {
        rect({ y: h * (0.1 - down * 0.07), w, h, round: h * 0.2, fill: blend(th.line, '#000000', 0.45) });
        rect({ w, h, round: h * 0.2, fill: down > 0.3 ? th.accent : th.card, stroke: th.line, width: 2 * u });
        text(l, { size: h * (l.length > 1 ? 0.3 : 0.46), weight: 600, font: 'sans', fill: down > 0.3 ? th.bg : th.fg, x: 0, y: 0, loose: q < 0.999 });
      });
    });
    if (o.label) fadeUp(o.label, come(t, press + 0.15, 0.5), { ...fit(o.label, safe().w, body(th, 40 * u, { fill: th.sub, weight: 600 })), x, y: y + size * k * 1.2 });
  });
}
/** Chat bubbles arriving in turn: [{from: 'me' or 'them', text, at}]. */
function chat(t, o = {}) {
  const th = TH(o), u = U(), msgs = o.messages ?? [{ from: 'me', text: 'The intro drags.', at: 0.2 }, { from: 'them', text: 'Trimmed seven seconds. Want the music to start sooner too?', at: 1.6 }, { from: 'me', text: 'Yes, on the first cut.', at: 2.9 }];
  const w = o.w ?? Math.min(safe().w, 920 * u), x = o.x ?? W / 2, h = o.h ?? Math.min(safe().h, 900 * u), bottom = (o.y ?? H / 2) + h / 2;
  const size = o.size ?? 38 * u, pad = size * 0.75, lh = size * 1.35;
  const items = msgs.map((m, i) => ({ ...m, at: m.at ?? i * 1.3 })).map((m) => {
    const set = setLines(m.text, w * 0.72, body(th, size), 8);
    return { ...m, set, bw: Math.max(...set.lines.map((l) => widthOf(l, set.o))) + pad * 2, bh: set.lines.length * lh + pad * 1.1 };
  });
  leaving(t, o, () => {
    // Newest at the foot; each new one lifts the others.
    let y = bottom; const placed = [];
    for (let i = items.length - 1; i >= 0; i--) {
      const m = items[i], wait = m.from === 'them' && o.typing !== false ? 0.7 : 0;
      if (t >= m.at) { placed.push({ m, bottom: y, q: spring(t, m.at, 0, 1, { period: 0.42, calm: 0.7 }) }); y -= (m.bh + size * 0.55) * come(t, m.at, 0.45); }
      else if (wait && t >= m.at - wait) { placed.push({ m, bottom: y, dots: true }); y -= (lh + pad * 1.1 + size * 0.55) * come(t, m.at - wait, 0.3); }
    }
    for (const p of placed) {
      const m = p.m, mine = m.from === 'me', side = mine ? 1 : -1;
      const bw = p.dots ? size * 3.6 : m.bw, bh = p.dots ? lh + pad * 1.1 : m.bh, left = mine ? x + w / 2 - bw : x - w / 2;
      if (p.bottom - bh < bottom - h) continue;
      const fill = mine ? o.mine ?? th.accent : o.theirs ?? th.card, ink = mine ? o.mineText ?? th.bg : th.fg;
      const draw_ = () => {
        rect({ x: left + bw / 2, y: p.bottom - bh / 2, w: bw, h: bh, round: Math.min(size * 0.9, bh / 2), fill, stroke: mine ? undefined : th.line, width: 1.5 * u });
        if (p.dots) [0, 1, 2].forEach((j) => circle({ x: left + size * (1 + j * 0.8), y: p.bottom - bh / 2 - Math.max(0, Math.sin(t * 9 - j * 0.9)) * size * 0.2, r: size * 0.19, fill: th.sub }));
        else m.set.lines.forEach((l, j) => text(l, { ...m.set.o, fill: ink, x: left + pad, y: p.bottom - bh + pad * 0.55 + lh * (j + 0.5), align: 'left', loose: p.q < 0.999 }));
      };
      if (p.dots || p.q >= 0.999) draw_();
      else { const ax = mine ? left + bw : left; group({ x: ax, y: p.bottom, fromX: ax, fromY: p.bottom, scale: Math.max(0.01, p.q), opacity: clamp(p.q * 2) }, draw_); }
    }
  });
}
/** A notice that slides in from the top. */
function notification(t, o = {}) {
  const th = TH(o), u = U(), w = o.w ?? Math.min(safe().w, 720 * u), size = o.size ?? 32 * u;
  const app = o.app ?? 'Montart', head_ = o.title ?? 'Your film is ready', msg = o.body ?? 'Exported in 1080p. Open it to watch.';
  const inner = w - size * 5, set = setLines(msg, inner, body(th, size * 0.9, { fill: th.sub }), 3);
  const h = size * 3.3 + set.lines.length * size * 1.2, x = o.x ?? (tall() ? W / 2 : W - safe().x - w / 2), y = o.y ?? safe().y + h / 2;
  const q = spring(t, o.delay ?? 0, 0, 1, { period: 0.55, calm: 0.75 });
  if (q <= 0) return;
  leaving(t, o, () => group({ y: -(1 - q) * (y + h), opacity: clamp(q * 2) }, () => card({ x, y, w, h, theme: o.theme }, (b) => {
    const ic = size * 2.2;
    rect({ x: b.x + size + ic / 2, y: b.y + size + ic / 2, w: ic, h: ic, round: ic * 0.24, fill: th.accent, loose: q < 1 });
    path([[b.x + size + ic * 0.36, b.y + size + ic * 0.28], [b.x + size + ic * 0.74, b.y + size + ic * 0.5], [b.x + size + ic * 0.36, b.y + size + ic * 0.72]], { closed: true, fill: th.bg });
    const tx = b.x + size * 4;
    text(app.toUpperCase(), { ...fit(app.toUpperCase(), inner, body(th, size * 0.68, { fill: th.sub, weight: 700, spacing: 0.1 })), x: tx, y: b.y + size * 1.05, align: 'left', loose: q < 0.999 });
    text(head_, { ...fit(head_, inner, body(th, size, { weight: 700 })), x: tx, y: b.y + size * 2.2, align: 'left', loose: q < 0.999 });
    set.lines.forEach((l, i) => text(l, { ...set.o, x: tx, y: b.y + size * 3.45 + i * size * 1.2, align: 'left', loose: q < 0.999 }));
  })));
}
/** A switch with its label, flipped at \`at\`. */
function toggle(t, o = {}) {
  const th = TH(o), u = U(), size = o.size ?? 90 * u, label = o.label ?? 'Captions', at = o.at ?? 0.8;
  const st = fit(label, safe().w - size * 2.6, body(th, size * 0.55, { weight: 700 })), lw = widthOf(label, st), total = lw + size * 2.6;
  const x = o.x ?? W / 2, y = o.y ?? H / 2, k = spring(t, at, 0, 1, { period: 0.35, calm: 0.7 }), sw = size * 1.8, sx = x + total / 2 - sw / 2;
  leaving(t, o, () => {
    text(label, { ...st, x: x - total / 2, y, align: 'left', opacity: come(t, 0, 0.4) });
    rect({ x: sx, y, w: sw, h: size, round: size / 2, fill: blend(th.line, o.color ?? th.accent, clamp(k)) });
    const press = show(t, at - 0.1, at + 0.2, 0.1, 0.1);
    rect({ x: sx - sw / 2 + size / 2 + (sw - size) * clamp(k, -0.04, 1.04) + press * size * 0.06 * (k < 0.5 ? 1 : -1), y, w: size * (0.82 + press * 0.12), h: size * 0.82, round: size * 0.41, fill: '#ffffff', shadow: 8 * u });
  });
}
/** A button that is pressed at \`press\`: it sinks, and a ring runs out from it. */
function button(t, o = {}) {
  const th = TH(o), u = U(), size = o.size ?? 56 * u, label = o.label ?? 'Export', press = o.press ?? 1.0;
  const st = fit(label, safe().w - size * 2.4, body(th, size, { weight: 700, fill: o.textColor ?? th.bg }));
  const w = o.w ?? widthOf(label, st) + size * 2.4, h = o.h ?? size * 2.3, x = o.x ?? W / 2, y = o.y ?? H / 2;
  const q = spring(t, 0, 0, 1, { period: 0.45, calm: 0.65 }), down = show(t, press, press + 0.3, 0.08, 0.2), s = t - press - 0.08;
  if (q <= 0.01) return;
  leaving(t, o, () => {
    if (s > 0 && s < 0.6) { const k = ease.out(s / 0.6); rect({ x, y, w: w + 90 * u * k, h: h + 90 * u * k, round: (h + 90 * u * k) / 2, fill: null, stroke: fade(o.color ?? th.accent, 1 - k), width: 5 * u }); }
    group({ x, y, scale: q * (1 - down * 0.06) }, () => {
      rect({ y: 10 * u * (1 - down), w, h, round: h / 2, fill: '#00000030' });
      rect({ w, h, round: h / 2, fill: down > 0.3 ? blend(o.color ?? th.accent, '#000000', 0.2) : o.color ?? th.accent });
      text(label, { ...st, x: 0, y: 0, loose: q < 0.999 });
    });
  });
}
/** A search box that is typed into, with results under it. */
function searchBox(t, o = {}) {
  const th = TH(o), u = U(), query = o.query ?? 'where I say the price', results = o.results ?? ['00:42  "it costs nothing to use"', '03:10  "the price is the same"'];
  const w = o.w ?? Math.min(safe().w, 1100 * u), h = 118 * u, x = o.x ?? W / 2, y = o.y ?? H / 2 - results.length * 54 * u, cps = o.cps ?? 18;
  const q = come(t, 0, 0.55); if (q <= 0) return;
  const n = Math.floor(Math.max(0, t - 0.45) * cps), done = 0.45 + query.length / cps + 0.25;
  leaving(t, o, () => group({ opacity: q, y: (1 - q) * 40 * u }, () => {
    card({ x, y, w, h, round: h / 2, theme: o.theme });
    const gx = x - w / 2 + 62 * u;
    circle({ x: gx, y: y - 4 * u, r: 18 * u, fill: null, stroke: th.sub, width: 5 * u });
    line([gx + 13 * u, y + 9 * u], [gx + 28 * u, y + 25 * u], { stroke: th.sub, width: 6 * u });
    const st = fit(query, w - 190 * u, body(th, 46 * u)), part = query.slice(0, n), tx = gx + 56 * u;
    if (part) text(part, { ...st, x: tx, y, align: 'left' });
    else text(o.placeholder ?? 'Search your film', { ...st, x: tx + 12 * u, y, align: 'left', fill: th.sub, loose: q < 1 });
    if (n < query.length || Math.floor(t * 2) % 2 === 0) rect({ x: tx + widthOf(part.replace(/ /g, '_'), st) + 5 * u, y, w: 4 * u, h: 52 * u, fill: th.accent });
    results.forEach((r, i) => {
      const p = come(t, done + i * 0.12, 0.5), ry = y + h / 2 + 70 * u + i * 108 * u;
      if (p <= 0) return;
      group({ opacity: p, y: (1 - p) * 30 * u }, () => {
        rect({ x, y: ry, w: w - 60 * u, h: 92 * u, round: 16 * u, fill: i === 0 ? fade(th.accent, 0.16) : th.card, stroke: th.line, width: 1.5 * u });
        text(r, { ...fit(r, w - 140 * u, body(th, 36 * u, { weight: i === 0 ? 700 : 500 })), x: x - w / 2 + 70 * u, y: ry, align: 'left', loose: p < 1 });
      });
    });
  }));
}
/** Darkens all but one place and names it. */
function spotlight(t, o = {}) {
  const th = TH(o), u = U(), x = o.x ?? W / 2, y = o.y ?? H / 2, w = o.w ?? (o.r ? o.r * 2 : 420 * u), h = o.h ?? (o.r ? o.r * 2 : 260 * u);
  const k = come(t, 0, 0.8, 'glide'), rr = Math.min(o.round ?? (o.r ? o.r : 24 * u), Math.min(w, h) / 2);
  leaving(t, o, () => {
    if (k <= 0) return;
    const cw = mix(W * 2.4, w, k), ch = mix(H * 2.4, h, k), r = Math.min(rr, cw / 2, ch / 2), a = x - cw / 2, b = y - ch / 2;
    path('M0 0H' + W + 'V' + H + 'H0Z M' + (a + r) + ' ' + b + 'h' + (cw - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + (ch - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + r + 'h' + (2 * r - cw) + 'a' + r + ' ' + r + ' 0 0 1 ' + (-r) + ' ' + (-r) + 'v' + (2 * r - ch) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + (-r) + 'Z', { fill: fade('#000000', (o.dim ?? 0.7) * k), even: true });
    rect({ x, y, w: cw, h: ch, round: r, fill: null, stroke: o.color ?? th.accent, width: 4 * u });
    if (o.label) {
      const q = come(t, 0.6, 0.5); if (q <= 0) return;
      const st = fit(o.label, safe().w * 0.7, { size: 42 * u, weight: 700, font: th.body, fill: '#ffffff', spacing: 0 }), lw = widthOf(o.label, st);
      const below = y + h / 2 + 140 * u < H, ly = below ? y + h / 2 + 100 * u : y - h / 2 - 100 * u, lx = clamp(x, safe().x + lw / 2, safe().right - lw / 2);
      line([x, below ? y + h / 2 + 10 * u : y - h / 2 - 10 * u], [x, below ? ly - 40 * u : ly + 40 * u], { stroke: o.color ?? th.accent, width: 4 * u, trim: [0, q] });
      text(o.label, { ...st, x: lx, y: ly + (1 - q) * 16 * u, opacity: q, loose: q < 1 });
    }
  });
}
/** An arrow drawn by hand from one point to another, with a note at its start. */
function arrow(t, o = {}) {
  const th = TH(o), u = U(), a = o.from ?? [W * 0.28, H * 0.7], b = o.to ?? [W * 0.62, H * 0.42], bend = o.bend ?? 0.22;
  const dx = b[0] - a[0], dy = b[1] - a[1], mx = (a[0] + b[0]) / 2 + dy * bend, my = (a[1] + b[1]) / 2 - dx * bend, seed = o.seed ?? 1;
  const pts = Array.from({ length: 25 }, (_, i) => { const k = i / 24, j = (noise(k * 4, seed * 3.7) - 0.5) * 9 * u * Math.sin(k * Math.PI); return [(1 - k) * (1 - k) * a[0] + 2 * k * (1 - k) * mx + k * k * b[0] + j, (1 - k) * (1 - k) * a[1] + 2 * k * (1 - k) * my + k * k * b[1] + j]; });
  const k = come(t, o.delay ?? 0.1, o.dur ?? 0.6, 'glide'), col = o.color ?? th.accent, wide = o.width ?? 8 * u;
  leaving(t, o, () => {
    if (o.label) {
      const st = fit(o.label, safe().w * 0.5, body(th, o.size ?? 46 * u, { weight: 700, fill: col, font: o.font ?? 'Noteworthy-Bold' })), lw = widthOf(o.label, st);
      const lx = clamp(a[0], safe().x + lw / 2, safe().right - lw / 2), ly = a[1] + (b[1] < a[1] ? 1 : -1) * st.size * 1.05;
      fadeUp(o.label, come(t, 0, 0.45), { ...st, x: lx, y: ly });
    }
    if (k <= 0) return;
    path(pts, { stroke: col, width: wide, trim: [0, k], smooth: true });
    const q = come(t, (o.delay ?? 0.1) + (o.dur ?? 0.6) - 0.08, 0.2, 'out'); if (q <= 0) return;
    const c = pts[20], g = Math.atan2(b[1] - c[1], b[0] - c[0]), len = 38 * u * q;
    path([[b[0] - Math.cos(g - 0.55) * len, b[1] - Math.sin(g - 0.55) * len], b, [b[0] - Math.cos(g + 0.55) * len, b[1] - Math.sin(g + 0.55) * len]], { stroke: col, width: wide });
  });
}
/** A mark drawn by hand: kind 'circle', 'underline', 'box', 'cross' or 'tick'. */
function scribble(t, o = {}) {
  const th = TH(o), u = U(), kind = o.kind ?? 'circle', x = o.x ?? W / 2, y = o.y ?? H / 2, w = o.w ?? 520 * u, h = o.h ?? 220 * u, seed = o.seed ?? 2;
  const k = come(t, o.delay ?? 0, o.dur ?? 0.7, 'glide'), pen = { stroke: o.color ?? th.accent, width: o.width ?? 9 * u, smooth: true };
  if (k <= 0) return;
  leaving(t, o, () => {
    const draw_ = (strokes) => strokes.forEach((s, i) => { const q = clamp(k * strokes.length - i); if (q > 0) path(s, { ...pen, trim: [0, q] }); });
    const l = x - w / 2, r = x + w / 2, a = y - h / 2, b = y + h / 2, j = Math.min(w, h) * 0.025;
    if (kind === 'underline') draw_([wobbly([l, y], [r, y - h * 0.06], seed, j * 2), wobbly([r - w * 0.05, y + h * 0.08], [l + w * 0.18, y + h * 0.12], seed + 1, j * 2)]);
    else if (kind === 'box') draw_([wobbly([l - j, a], [r, a + j], seed, j), wobbly([r, a - j], [r - j, b], seed + 1, j), wobbly([r + j, b], [l, b - j], seed + 2, j), wobbly([l + j, b + j], [l, a - j], seed + 3, j)]);
    else if (kind === 'cross') draw_([wobbly([l, a], [r, b], seed, j * 2), wobbly([r, a], [l, b], seed + 1, j * 2)]);
    else if (kind === 'tick') draw_([[...wobbly([l, y], [l + w * 0.32, b], seed, j, 6), ...wobbly([l + w * 0.36, b - h * 0.04], [r, a], seed + 1, j)]]);
    else draw_([loop(x, y, w / 2, h / 2, seed)]);
  });
}
/** A card of things to do, ticked off one by one. */
function checklist(t, o = {}) {
  const th = TH(o), u = U(), items = o.items ?? ['Cut the dead air', 'Level the voice', 'Add captions', 'Export'], w = o.w ?? Math.min(safe().w, 900 * u);
  const head_ = o.title ?? 'Before you post', gap = Math.min(110 * u, (safe().h - 190 * u) / items.length), h = 180 * u + gap * items.length;
  const x = o.x ?? W / 2, y = o.y ?? H / 2, every = o.every ?? 0.6, q = come(t, 0, 0.6);
  const fs = Math.min(42 * u, gap * 0.42, ...items.map((i) => fit(i, w - 190 * u, body(th, 42 * u)).size));
  if (q <= 0) return;
  leaving(t, o, () => group({ opacity: q, y: (1 - q) * 60 * u }, () => card({ x, y, w, h, theme: o.theme }, (b) => {
    text(head_, { ...fit(head_, w - 110 * u, head(th, 56 * u)), x: b.x + 55 * u, y: b.y + 82 * u, align: 'left', loose: q < 1 });
    items.forEach((it, i) => {
      const at = (o.at ? o.at[i] : 0.7 + i * every), k = come(t, at, 0.35, 'out'), cy = b.y + 150 * u + gap * (i + 0.5), box = 46 * u, pop = 1 + 0.25 * show(t, at, at + 0.3, 0.1, 0.2);
      rect({ x: b.cx, y: cy - gap / 2, w: w - 110 * u, h: 1.5 * u, fill: th.line });
      group({ x: b.x + 55 * u + box / 2, y: cy, scale: pop }, () => {
        rect({ w: box, h: box, round: 11 * u, fill: k > 0 ? th.accent : null, stroke: k > 0 ? th.accent : th.sub, width: 3.5 * u });
        tick(0, 0, box * 0.75, k, th.bg);
      });
      const tx = b.x + 55 * u + box + 30 * u, st = body(th, fs, { fill: k > 0.5 ? th.sub : th.fg });
      text(it, { ...st, x: tx, y: cy, align: 'left', loose: q < 1 });
      const strike = come(t, at + 0.12, 0.35, 'glide');
      if (strike > 0 && o.strike !== false) rect({ x: tx + widthOf(it, st) * strike / 2, y: cy + fs * 0.03, w: widthOf(it, st) * strike, h: 3 * u, fill: th.sub });
    });
  })));
}

// From one drawing to another -------------------------------------------------------------------------------
/** Even steps round a closed outline. */
function resample(pts, n) {
  const p = along([...pts, pts[0]]);
  return Array.from({ length: n }, (_, i) => { const a = p.at(p.total * i / n); return [a.x, a.y]; });
}
/** The outline part of the way from one to another. */
function morph(a, b, k, n = 96) {
  const p = resample(a, n), q = resample(b, n);
  // Start the second where it travels least.
  let best = 0, least = Infinity;
  for (let s = 0; s < n; s++) { let d = 0; for (let i = 0; i < n; i += 4) { const j = (i + s) % n; d += (p[i][0] - q[j][0]) ** 2 + (p[i][1] - q[j][1]) ** 2; } if (d < least) { least = d; best = s; } }
  return p.map((v, i) => mix(v, q[(i + best) % n], k));
}
/** The corners of simple shapes: 'circle', 'square', 'triangle', 'play', 'star', 'diamond', 'hexagon', 'heart', 'plus'. */
function outline(kind, o = {}) {
  const x = o.x ?? W / 2, y = o.y ?? H / 2, r = o.r ?? Math.min(W, H) * 0.25;
  const ring_ = (n, turn = -Math.PI / 2, f = () => 1) => Array.from({ length: n }, (_, i) => { const a = turn + i / n * TAU; return [x + Math.cos(a) * r * f(i), y + Math.sin(a) * r * f(i)]; });
  if (kind === 'square') return [[x - r * 0.85, y - r * 0.85], [x + r * 0.85, y - r * 0.85], [x + r * 0.85, y + r * 0.85], [x - r * 0.85, y + r * 0.85]];
  if (kind === 'triangle') return ring_(3);
  if (kind === 'play') return ring_(3, 0);
  if (kind === 'diamond') return ring_(4);
  if (kind === 'hexagon') return ring_(6);
  if (kind === 'star') return ring_(10, -Math.PI / 2, (i) => i % 2 ? 0.45 : 1);
  if (kind === 'plus') { const a = r * 0.33; return [[-a, -r], [a, -r], [a, -a], [r, -a], [r, a], [a, a], [a, r], [-a, r], [-a, a], [-r, a], [-r, -a], [-a, -a]].map(([i, j]) => [x + i, y + j]); }
  if (kind === 'heart') return Array.from({ length: 60 }, (_, i) => { const a = i / 60 * TAU; return [x + r / 16 * 16 * Math.sin(a) ** 3, y - r / 16 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))]; });
  return ring_(72);
}
const all = (c) => rect({ x: W / 2, y: H / 2, w: W, h: H, fill: c });
/** From drawing a to drawing b; k is 0 to 1. Each drawing paints its whole frame. */
function transition(kind, k, a, b, o = {}) {
  k = clamp(k);
  if (k <= 0) return void a();
  if (k >= 1) return void b();
  const u = U(), dir = o.dir ?? 'left', e = __ease(o.ease ?? 'whip')(k);
  const way = dir === 'right' ? [1, 0] : dir === 'up' ? [0, -1] : dir === 'down' ? [0, 1] : [-1, 0];
  const span = way[0] ? W : H;
  if (kind === 'dissolve') { a(); group({ opacity: ease.both(k) }, b); }
  else if (kind === 'wipe') {
    a();
    const w = way[0] ? W * e : W, h = way[1] ? H * e : H;
    const x = way[0] < 0 ? W - w / 2 : way[0] > 0 ? w / 2 : W / 2, y = way[1] < 0 ? H - h / 2 : way[1] > 0 ? h / 2 : H / 2;
    group({ clip: { x, y, w, h } }, b);
    const edge = o.edge ?? house.accent;
    if (way[0]) rect({ x: way[0] < 0 ? W - w : w, y: H / 2, w: 10 * u, h: H, fill: edge }); else rect({ x: W / 2, y: way[1] < 0 ? H - h : h, w: W, h: 10 * u, fill: edge });
  } else if (kind === 'slide') {
    group({ x: way[0] * span * e * 0.25, y: way[1] * span * e * 0.25 }, a);
    const dx = -way[0] * span * (1 - e), dy = -way[1] * span * (1 - e);
    rect({ x: W / 2 + dx + way[0] * 14 * u, y: H / 2 + dy + way[1] * 14 * u, w: W, h: H, fill: '#00000050' });
    group({ x: dx, y: dy, clip: { x: W / 2, y: H / 2, w: W, h: H } }, b);
  } else if (kind === 'push') {
    group({ x: way[0] * span * e, y: way[1] * span * e }, a);
    group({ x: -way[0] * span * (1 - e), y: -way[1] * span * (1 - e), clip: { x: W / 2, y: H / 2, w: W, h: H } }, b);
  } else if (kind === 'iris') {
    a();
    const x = o.x ?? W / 2, y = o.y ?? H / 2, r = Math.hypot(Math.max(x, W - x), Math.max(y, H - y)) * ease.both(k);
    mask(() => circle({ x, y, r }), b);
    circle({ x, y, r, fill: null, stroke: o.edge ?? house.accent, width: 12 * u * (1 - k) + 1 });
  } else if (kind === 'blinds') {
    a();
    const n = o.n ?? 9, w = W / n;
    mask(() => { for (let i = 0; i < n; i++) { const q = ease.both(clamp(k * 1.6 - i / n * 0.6)); if (q > 0) rect({ x: i * w + w * q / 2, y: H / 2, w: w * q + 0.7, h: H }); } }, b);
  } else if (kind === 'zoom') {
    const x = o.x ?? W / 2, y = o.y ?? H / 2;
    all(o.ground ?? house.bg);
    if (k < 0.5) group({ x, y, fromX: x, fromY: y, scale: 1 + 3.5 * ease.in(k * 2), blur: 18 * u * ease.in(k * 2) }, a);
    else group({ x, y, fromX: x, fromY: y, scale: 1 - 0.35 * (1 - ease.out(k * 2 - 1)), blur: 18 * u * (1 - ease.out(k * 2 - 1)) }, b);
  } else if (kind === 'whip') {
    const q = ease.whip(k), blur = 90 * u * Math.sin(q * Math.PI);
    group({ blur, blurAngle: way[0] ? 0 : 90 }, () => {
      if (q < 0.999) group({ x: way[0] * span * q, y: way[1] * span * q }, a);
      group({ x: -way[0] * span * (1 - q), y: -way[1] * span * (1 - q) }, b);
    });
  } else if (kind === 'morph') {
    a();
    const x = o.x ?? W / 2, y = o.y ?? H / 2, q = ease.both(k), big = Math.hypot(W, H);
    const from = outline(o.shape ?? 'play', { x, y, r: big * 0.12 * ease.out(k * 2) }), to = [[0, 0], [W, 0], [W, H], [0, H]];
    const pts = morph(from, to, ease.in(clamp(q * 1.15 - 0.15)));
    mask(() => path(pts, { closed: true }), b);
  } else if (kind === 'tiles') {
    a();
    const cols = o.n ?? (tall() ? 5 : 9), s = W / cols, rows = Math.ceil(H / s);
    mask(() => { for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const q = ease.both(clamp(k * 1.7 - (i / cols + j / rows) * 0.35)); if (q > 0) rect({ x: (i + 0.5) * s, y: (j + 0.5) * s, w: s * q + 0.8, h: s * q + 0.8 }); } }, b);
  } else if (kind === 'ink') {
    a();
    const q = ease.both(k), pts = (grow) => { const out = [], n = 34; for (let i = 0; i <= n; i++) { const y = H * i / n, x = -W * 0.3 + (W * 1.6) * q + (noise(i * 0.45, 3.1, k * 2) - 0.5) * W * 0.32 + grow; out.push(way[0] < 0 ? [W - x, y] : [x, y]); } out.push(way[0] < 0 ? [W + 50, H + 50] : [-50, H + 50], way[0] < 0 ? [W + 50, -50] : [-50, -50]); return out; };
    path(pts(34 * u), { closed: true, smooth: true, fill: o.edge ?? house.accent });
    mask(() => path(pts(0), { closed: true, smooth: true }), b);
  } else if (kind === 'bars') {
    const n = o.n ?? 5, h = H / n, colors = o.colors ?? [house.accent];
    if (k < 0.5) a(); else b();
    for (let i = 0; i < n; i++) {
      const late = i / n * 0.25, q = k < 0.5 ? ease.both(clamp((k * 2 - late) / 0.75)) : ease.both(clamp(((k - 0.5) * 2 - late) / 0.75));
      const w = W * (k < 0.5 ? q : 1 - q), left = (way[0] > 0) === (k < 0.5) ? 0 : W - w;
      if (w > 0.5) rect({ x: left + w / 2, y: (i + 0.5) * h, w, h: h + 1, fill: colors[i % colors.length] });
    }
  } else if (kind === 'cut') { if (k < 0.5) a(); else b(); }
  else throw new Error('there is no transition called ' + kind);
}

// Grounds ---------------------------------------------------------------------------------------------------
function gridLines(t, o = {}) {
  const th = TH(o), u = U(), step = Math.max(12 * u, o.step ?? 90 * u), col = o.color ?? fade(th.fg, 0.09), shift = ((t * (o.speed ?? 14) * u) % step + step) % step;
  let d = '';
  for (let x = (W / 2) % step + shift - step; x <= W; x += step) d += 'M' + x.toFixed(1) + ' 0V' + H;
  for (let y = (H / 2) % step + shift - step; y <= H; y += step) d += 'M0 ' + y.toFixed(1) + 'H' + W;
  path(d, { stroke: col, width: o.width ?? 1.5 * u, cap: 'butt' });
}
function dotGrid(t, o = {}) {
  const th = TH(o), u = U(), step = Math.max(Math.sqrt(W * H / 2800), o.step ?? 46 * u), list_ = [];
  for (let x = step / 2; x < W; x += step) for (let y = step / 2; y < H; y += step) {
    const v = noise(x / (420 * u), y / (420 * u), t * (o.speed ?? 0.35));
    list_.push([x, y, (o.r ?? 3) * u * (0.5 + v * 1.3), 0.25 + v * 0.75]);
  }
  dots(list_, { fill: o.color ?? fade(th.fg, 0.35) });
}
function waves(t, o = {}) {
  const th = TH(o), u = U(), n = Math.min(o.n ?? 14, 80), top = o.from ?? H * 0.55, col = o.color ?? th.accent;
  for (let i = 0; i < n; i++) {
    const y = mix(top, H * 1.02, i / Math.max(1, n - 1)), pts = [];
    for (let j = 0; j <= 48; j++) { const x = W * j / 48; pts.push([x, y + Math.sin(j * 0.22 + i * 0.5 + t * (o.speed ?? 1.2)) * 22 * u * (1 + i / n) + (noise(j * 0.14, i * 0.3, t * 0.25) - 0.5) * 90 * u]); }
    path(pts, { stroke: fade(col, 0.15 + 0.65 * i / n), width: (o.width ?? 2.5) * u, smooth: true });
  }
}
/** Height lines of a slowly moving land. */
function contours(t, o = {}) {
  const th = TH(o), u = U(), cols = 56, rows = Math.max(8, Math.round(cols * H / W)), sw = W / cols, sh = H / rows, scale = (o.scale ?? 420) * u, z = t * (o.speed ?? 0.12);
  const f = []; for (let j = 0; j <= rows; j++) { const r = []; for (let i = 0; i <= cols; i++) r.push(noise(i * sw / scale + 3, j * sh / scale + 7, z + 0.01)); f.push(r); }
  const levels = Math.min(o.levels ?? 11, 30);
  for (let l = 1; l <= levels; l++) {
    const v = 0.15 + 0.7 * l / (levels + 1); let d = '';
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const c = [f[j][i], f[j][i + 1], f[j + 1][i + 1], f[j + 1][i]], at = [];
      const P = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (let e = 0; e < 4; e++) { const a = c[e], b = c[(e + 1) % 4]; if ((a < v) !== (b < v)) { const k = (v - a) / (b - a), p = P[e], q = P[(e + 1) % 4]; at.push((p[0] + (q[0] - p[0]) * k) * sw, (p[1] + (q[1] - p[1]) * k) * sh); } }
      for (let s = 0; s + 3 < at.length; s += 4) d += 'M' + at[s].toFixed(1) + ' ' + at[s + 1].toFixed(1) + 'L' + at[s + 2].toFixed(1) + ' ' + at[s + 3].toFixed(1);
    }
    if (d) path(d, { stroke: l % 4 === 0 ? fade(o.accent ?? th.accent, 0.55) : o.color ?? fade(th.fg, 0.15), width: (l % 4 === 0 ? 2.6 : 1.5) * u });
  }
}
/** Soft round lights of colour that drift, like a mesh of gradients. */
function blobs(t, o = {}) {
  const th = TH(o), cols = o.colors ?? [th.accent, th.accent2, blend(th.accent, th.bg, 0.5)], n = Math.min(o.n ?? 4, 12), r = random(o.seed ?? 5);
  for (let i = 0; i < n; i++) {
    const bx = r(0.05, 0.95) * W, by = r(0.05, 0.95) * H, ph = r(TAU), rr = r(0.35, 0.6) * Math.max(W, H) * (o.size ?? 1), c = cols[i % cols.length], s = t * (o.speed ?? 0.35);
    circle({ x: bx + Math.cos(s + ph) * W * 0.08, y: by + Math.sin(s * 1.3 + ph) * H * 0.1, r: rr, fill: radial([fade(c, o.strength ?? 0.5), fade(c, (o.strength ?? 0.5) * 0.45), fade(c, 0)], { stops: [0, 0.5, 1] }) });
  }
}
/** Fine lines that follow a slow wind. */
function flowLines(t, o = {}) {
  const th = TH(o), u = U(), n = Math.min(o.n ?? 220, 900), r = random(o.seed ?? 8), col = o.color ?? fade(th.fg, 0.2);
  for (let i = 0; i < n; i++) {
    let x = r(W), y = r(H); const pts = [[x, y]], hot = r() < 0.08;
    for (let s = 0; s < 14; s++) { const a = noise(x / (520 * u), y / (520 * u), t * (o.speed ?? 0.12)) * TAU * 2; x += Math.cos(a) * 16 * u; y += Math.sin(a) * 16 * u; pts.push([x, y]); }
    const run = ((t * 0.5 + r()) % 1);
    path(pts, { stroke: hot ? o.accent ?? th.accent : col, width: (hot ? 3 : 1.6) * u, trim: [clamp(run * 1.6 - 0.6), clamp(run * 1.6)] });
  }
}
/** Stars that come towards the eye. */
function starfield(t, o = {}) {
  const th = TH(o), u = U(), n = Math.min(o.n ?? 500, 2500), r = random(o.seed ?? 12), list_ = [];
  for (let i = 0; i < n; i++) {
    const x = r(-1, 1), y = r(-1, 1), z0 = r(), z = (((z0 - t * (o.speed ?? 0.08)) % 1) + 1) % 1 * 0.95 + 0.05;
    const px = W / 2 + x / z * W * 0.3, py = H / 2 + y / z * H * 0.3;
    if (px >= 0 && px <= W && py >= 0 && py <= H) list_.push([px, py, Math.min(6, 0.9 / z + 0.5) * u, clamp((1 - z) * 1.3)]);
  }
  dots(list_, { fill: o.color ?? th.fg });
}
function rays(t, o = {}) {
  const th = TH(o), n = Math.min(o.n ?? 24, 120), x = o.x ?? W / 2, y = o.y ?? H / 2, far = Math.hypot(W, H), turn = t * (o.speed ?? 0.08);
  let d = '';
  for (let i = 0; i < n; i++) { const a = turn + i / n * TAU, b = a + TAU / n * 0.5; d += 'M' + x + ' ' + y + 'L' + (x + Math.cos(a) * far).toFixed(1) + ' ' + (y + Math.sin(a) * far).toFixed(1) + 'L' + (x + Math.cos(b) * far).toFixed(1) + ' ' + (y + Math.sin(b) * far).toFixed(1) + 'Z'; }
  path(d, { fill: o.color ?? fade(th.fg, 0.06) });
}
/** Paper: a flat ground with its fibres and specks, the same every time. */
function paper(t, o = {}) {
  const th = TH(o), u = U(), r = random(o.seed ?? 31), ink = o.ink ?? fade(th.fg, 0.16);
  all(o.color ?? th.bg);
  const specks = []; for (let i = 0; i < 1500; i++) specks.push([r(W), r(H), r(0.5, 1.7) * u, r(0.15, 0.8)]);
  dots(specks, { fill: ink });
  let d = ''; for (let i = 0; i < 260; i++) { const x = r(W), y = r(H), a = r(TAU), l = r(8, 26) * u; d += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + 'q' + (Math.cos(a) * l * 0.5 + r(-6, 6) * u).toFixed(1) + ' ' + (Math.sin(a) * l * 0.5).toFixed(1) + ' ' + (Math.cos(a) * l).toFixed(1) + ' ' + (Math.sin(a) * l).toFixed(1); }
  path(d, { stroke: fade(th.fg, 0.07), width: 1.2 * u });
  rect({ x: W / 2, y: H / 2, w: W, h: H, fill: radial(['#00000000', '#00000000', '#0000001c'], { stops: [0, 0.6, 1], r: Math.hypot(W, H) / 2 }) });
}
/** Paper pieces falling, turning as they go. \`from\` is when they are let go. */
function confetti(t, o = {}) {
  const th = TH(o), u = U(), n = Math.min(o.n ?? 220, 1200), r = random(o.seed ?? 17), cols = o.colors ?? [th.accent, th.accent2, th.fg];
  for (let i = 0; i < n; i++) {
    const x = r(W), delay = r(o.spread ?? 1.2), speed = r(280, 520) * u, sway = r(20, 90) * u, ph = r(TAU), spin = r(-260, 260), s = r(9, 18) * u, c = cols[i % cols.length];
    const q = t - delay; if (q < 0) continue;
    let y = -40 * u + speed * q * (o.speed ?? 1);
    if (o.loop) y = ((y % (H + 80 * u)) + H + 80 * u) % (H + 80 * u) - 40 * u;
    if (y > H + 40 * u) continue;
    rect({ x: x + Math.sin(q * 2.4 + ph) * sway, y, w: s, h: s * 1.7, turn: spin * q + deg(ph), scaleX: Math.max(0.12, Math.abs(Math.cos(q * 5 + ph))), fill: c, loose: true });
  }
}
/** A screen of printing dots whose size follows a slow field. */
function halftone(t, o = {}) {
  const th = TH(o), u = U(), step = Math.max(Math.sqrt(W * H / 2900), o.step ?? 30 * u), list_ = [], a = rad(o.angle ?? 35), list2 = [];
  for (let x = step / 2; x < W; x += step) for (let y = step / 2; y < H; y += step) {
    const along_ = (x * Math.cos(a) + y * Math.sin(a)) / Math.hypot(W, H), v = clamp(along_ * 1.5 - 0.35 + (noise(x / (500 * u), y / (500 * u), t * 0.3) - 0.5) * 0.7);
    if (v > 0.04) list_.push([x, y, step * (o.max ?? 0.62) * v]);
  }
  dots(list_, { fill: o.color ?? fade(th.fg, 0.85) });
}
/** Film grain over whatever is under it; it changes twelve times a second. */
function grain(t, o = {}) {
  const u = U(), r = random(Math.floor(t * (o.rate ?? 12) + 1e-6) + 401), n = Math.min(o.n ?? 2600, 2900), a = o.amount ?? 0.16, light = [], dark = [];
  for (let i = 0; i < n; i++) (i % 2 ? light : dark).push([r(W), r(H), r(0.6, 1.6) * u, r(a * 0.3, a)]);
  dots(light, { fill: '#ffffff' }); dots(dark, { fill: '#000000' });
}

// People ----------------------------------------------------------------------------------------------------
/** The middle joint of two bones from root to target; bend is 1 or -1. */
function reach(root, target, l1, l2, bend = 1) {
  const dx = target[0] - root[0], dy = target[1] - root[1], far = Math.hypot(dx, dy) || 1e-6;
  const d = clamp(far, Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01), base = Math.atan2(dy, dx);
  const q = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1)) * bend;
  return { joint: [root[0] + Math.cos(base + q) * l1, root[1] + Math.sin(base + q) * l1], end: [root[0] + Math.cos(base) * d, root[1] + Math.sin(base) * d] };
}
/** The mouth shape for timed words: rest, closed, small, open, wide, round or teeth. It leads the sound a little. */
function mouthAt(words_, t) {
  const at = t + 0.05;
  // A recording says only how loud it is.
  if (words_ && !Array.isArray(words_) && words_.at) { const v = words_.at(t); return v < 0.1 ? 'rest' : v < 0.3 ? 'small' : v < 0.45 ? 'round' : v < 0.7 ? 'wide' : 'open'; }
  for (const w of words_ || []) if (at >= w.at && at < w.end) {
    const s = String(w.w).toLowerCase().replace(/[^a-z]/g, '') || 'a';
    const c = s[Math.min(s.length - 1, Math.floor((at - w.at) / (w.end - w.at) * s.length))];
    return 'mbp'.includes(c) ? 'closed' : 'fv'.includes(c) ? 'teeth' : 'a'.includes(c) ? 'open' : 'ei'.includes(c) ? 'wide' : 'ouwq'.includes(c) ? 'round' : 'small';
  }
  return 'rest';
}
const blinkAt = (t, seed) => { const every = 3.1, x = ((t + seed * 1.7) % every + every) % every; return x < 0.16 ? Math.abs(x - 0.08) / 0.08 : 1; };
/** A face alone, about its own middle, with radius r. */
function drawFace(t, o, r, th) {
  const look = o.lookBy ?? [0, 0], mood = o.mood ?? 'happy', ink = o.ink ?? '#2a1c16', side = o.side ?? 0;
  const skin = o.skin ?? '#f3c9a3', hair = o.hair ?? '#3a2a22';
  const fx = side * r * 0.16 + look[0] * r * 0.09, fy = look[1] * r * 0.07;
  circle({ x: -r * 0.97 - side * r * 0.05, y: r * 0.06, r: r * 0.17, fill: skin }); circle({ x: r * 0.97 - side * r * 0.05, y: r * 0.06, r: r * 0.17, fill: skin });
  circle({ x: 0, y: 0, r, fill: skin });
  // Hair: a cap with a swept fringe.
  path('M' + (-r * 1.04) + ' ' + (r * 0.02) + 'C' + (-r * 1.16) + ' ' + (-r * 0.86) + ' ' + (-r * 0.62) + ' ' + (-r * 1.24) + ' 0 ' + (-r * 1.22) +
       'C' + (r * 0.7) + ' ' + (-r * 1.2) + ' ' + (r * 1.16) + ' ' + (-r * 0.8) + ' ' + (r * 1.04) + ' ' + (r * 0.02) +
       'C' + (r * 0.86) + ' ' + (-r * 0.2) + ' ' + (r * 0.84) + ' ' + (-r * 0.4) + ' ' + (r * 0.76) + ' ' + (-r * 0.56) +
       'C' + (r * 0.3) + ' ' + (-r * 0.42) + ' ' + (-r * 0.3) + ' ' + (-r * 0.52) + ' ' + (-r * 0.52) + ' ' + (-r * 0.76) +
       'C' + (-r * 0.68) + ' ' + (-r * 0.52) + ' ' + (-r * 0.9) + ' ' + (-r * 0.36) + ' ' + (-r * 1.04) + ' ' + (r * 0.02) + 'Z', { fill: hair });
  const open = o.blink === false ? 1 : blinkAt(t, o.seed ?? 1);
  const wide = mood === 'surprised' ? 1.25 : 1;
  for (const s of [-1, 1]) {
    const ex = fx + s * r * 0.34, ey = fy + r * 0.02;
    if (open < 0.3 || mood === 'glad') path([[ex - r * 0.12, ey + (mood === 'glad' ? r * 0.03 : 0)], [ex, ey + (mood === 'glad' ? -r * 0.07 : r * 0.04)], [ex + r * 0.12, ey + (mood === 'glad' ? r * 0.03 : 0)]], { stroke: ink, width: r * 0.07, smooth: true });
    else {
      ellipse({ x: ex + look[0] * r * 0.04, y: ey + look[1] * r * 0.04, w: r * 0.19 * wide, h: r * 0.27 * open * wide, fill: ink });
      circle({ x: ex + look[0] * r * 0.04 + r * 0.035, y: ey - r * 0.05 * open, r: r * 0.035, fill: '#ffffff' });
    }
    const lift = mood === 'surprised' ? -0.1 : 0, tilt = mood === 'sad' ? -s * 0.09 : mood === 'cross' ? s * 0.1 : mood === 'thinking' && s > 0 ? -0.08 : 0;
    path([[ex - r * 0.15, ey + r * (-0.28 + lift + tilt)], [ex, ey + r * (-0.32 + lift)], [ex + r * 0.15, ey + r * (-0.28 + lift - tilt)]], { stroke: hair, width: r * 0.08, smooth: true });
    ellipse({ x: fx + s * r * 0.6, y: fy + r * 0.3, w: r * 0.26, h: r * 0.15, fill: '#e8745a55' });
  }
  const mx = fx, my = fy + r * 0.45, shape = o.mouth ?? (o.talk ? mouthAt(o.talk, t) : 'rest'), dark = '#6b2420', w = r * 0.07;
  if (shape === 'open') { ellipse({ x: mx, y: my + r * 0.04, w: r * 0.36, h: r * 0.34, fill: dark }); ellipse({ x: mx, y: my + r * 0.14, w: r * 0.22, h: r * 0.11, fill: '#e27468' }); }
  else if (shape === 'wide') { rect({ x: mx, y: my, w: r * 0.46, h: r * 0.19, round: r * 0.095, fill: dark }); rect({ x: mx, y: my - r * 0.052, w: r * 0.34, h: r * 0.055, round: r * 0.02, fill: '#ffffff' }); }
  else if (shape === 'round') ellipse({ x: mx, y: my + r * 0.02, w: r * 0.2, h: r * 0.24, fill: dark });
  else if (shape === 'small') ellipse({ x: mx, y: my, w: r * 0.28, h: r * 0.14, fill: dark });
  else if (shape === 'teeth') { rect({ x: mx, y: my, w: r * 0.3, h: r * 0.12, round: r * 0.05, fill: '#ffffff', stroke: dark, width: r * 0.035 }); line([mx - r * 0.16, my + r * 0.08], [mx + r * 0.16, my + r * 0.08], { stroke: dark, width: w }); }
  else if (shape === 'closed') line([mx - r * 0.15, my], [mx + r * 0.15, my], { stroke: ink, width: w });
  else if (mood === 'surprised') ellipse({ x: mx, y: my + r * 0.03, w: r * 0.18, h: r * 0.22, fill: dark });
  else {
    const curve = mood === 'sad' || mood === 'cross' ? -0.11 : mood === 'flat' || mood === 'thinking' ? 0.01 : 0.14;
    path([[mx - r * 0.22, my - r * 0.02], [mx, my + r * curve], [mx + r * 0.22, my - r * 0.02]], { stroke: ink, width: w, smooth: true });
  }
}
const toward = (from, to, r) => [clamp((to[0] - from[0]) / (r * 8), -1, 1), clamp((to[1] - from[1]) / (r * 8), -1, 1)];
function face(t, o = {}) {
  const th = TH(o), x = o.x ?? W / 2, y = o.y ?? H / 2, r = o.r ?? Math.min(W, H) * 0.2;
  const lookBy = o.look ? toward([x, y], o.look, r) : [(noise(t * 0.5, 2) - 0.5) * 0.8, (noise(t * 0.4, 9) - 0.5) * 0.4];
  leaving(t, o, () => group({ x, y: y + Math.sin(t * 2.2) * r * 0.015 }, () => drawFace(t, { ...o, lookBy }, r, th)));
}
/** How far a walking or running figure goes in a second, so that its feet do not slide. */
const strideSpeed = (size, pose = 'walk') => pose === 'run' ? size * 0.3 * 2 * 1.5 : size * 0.18 * 2 * 1.05;
/** A jointed figure. (x, y) is the ground between its feet; size is its height. */
function person(t, o = {}) {
  const th = TH(o), u = U(), h = o.size ?? H * (tall() ? 0.36 : 0.6), pose = o.pose ?? 'stand', face_ = o.facing ?? 1;
  let x = o.x ?? W / 2, ground = o.y ?? H / 2 + h * 0.5;
  if (o.travel) x += strideSpeed(h, pose) * t * face_;
  const skin = o.skin ?? '#f3c9a3', hair = o.hair ?? '#3a2a22', shirt = o.shirt ?? th.accent, pants = o.pants ?? '#2f3e54', shoes = o.shoes ?? '#22201f';
  const leg = h * 0.212, arm = h * 0.165, headR = h * 0.165;
  const breathe = Math.sin(t * 2.1) * h * 0.004;
  let hipY = -h * 0.44 + breathe * 0.3, hipX = 0, lean = 0, squash = 1, lift = 0;
  let footL = [-h * 0.085, 0], footR = [h * 0.085, 0];
  // Hands hang at the sides until a pose asks for more.
  let handL = [-h * 0.2, -h * 0.31 + breathe], handR = [h * 0.2, -h * 0.31 + breathe], bendL = 1, bendR = -1;
  const inAt = come(t, o.at ?? 0, 0.45, 'back');
  if (pose === 'walk' || pose === 'run') {
    const run = pose === 'run', rate = run ? 1.5 : 1.05, stride = h * (run ? 0.3 : 0.18), up = h * (run ? 0.17 : 0.085), p = t * rate;
    const foot = (off) => { const q = ((p + off) % 1 + 1) % 1; if (q < 0.5) return [(stride / 2 - q * 2 * stride) * face_, 0]; const s = (q - 0.5) * 2; return [(-stride / 2 + ease.soft(s) * stride) * face_, -Math.sin(s * Math.PI) * up]; };
    footL = foot(0); footR = foot(0.5);
    hipY = -h * (run ? 0.39 : 0.405) - Math.abs(Math.sin(p * TAU)) * h * (run ? 0.045 : 0.018);
    lean = (run ? 0.065 : 0.02) * h * face_;
    const sw = Math.cos(p * TAU) * face_;
    if (run) { handL = [-h * 0.15 + sw * h * 0.12 + lean, -h * 0.48 - Math.abs(sw) * h * 0.02]; handR = [h * 0.15 - sw * h * 0.12 + lean, -h * 0.48 - Math.abs(sw) * h * 0.02]; bendL = bendR = face_; }
    else { handL = [-h * 0.15 + sw * h * 0.11, -h * 0.32 - Math.abs(sw) * h * 0.02]; handR = [h * 0.15 - sw * h * 0.11, -h * 0.32 - Math.abs(sw) * h * 0.02]; }
  } else if (pose === 'jump') {
    const every = o.every ?? 1.5, q = ((t - (o.at ?? 0)) % every + every) % every;
    const dip = q < 0.28 ? Math.sin(q / 0.28 * Math.PI / 2) : q > 0.85 && q < 1.15 ? Math.sin((q - 0.85) / 0.3 * Math.PI) : 0;
    const air = q >= 0.28 && q <= 0.85 ? Math.sin((q - 0.28) / 0.57 * Math.PI) : 0;
    lift = air * h * 0.3; hipY = -h * 0.42 + dip * h * 0.075; squash = 1 - dip * 0.05 + air * 0.03;
    footL = [-h * 0.1, -air * h * 0.07]; footR = [h * 0.1, -air * h * 0.07];
    handL = [-h * (0.2 + air * 0.08), -h * (0.31 - dip * 0.02 + air * 0.5)]; handR = [h * (0.2 + air * 0.08), -h * (0.31 - dip * 0.02 + air * 0.5)];
    if (air > 0.35) { bendL = -1; bendR = 1; }
  } else if (pose === 'wave') {
    const k = come(t, o.at ?? 0.15, 0.5, 'back'), s = Math.sin(t * 9) * h * 0.05 * clamp(k);
    handR = mix(handR, [h * 0.29 + s, -h * 0.8], k);
    if (k > 0.5) bendR = 1;
    lean = h * 0.008 * clamp(k);
  } else if (pose === 'cheer') {
    const k = come(t, o.at ?? 0.1, 0.45, 'back'), s = Math.sin(t * 8) * h * 0.02 * clamp(k);
    handL = mix(handL, [-h * 0.25, -h * 0.9 + s], k); handR = mix(handR, [h * 0.25, -h * 0.9 - s], k);
    if (k > 0.5) { bendL = -1; bendR = 1; }
    hipY -= Math.abs(Math.sin(t * 8)) * h * 0.012 * clamp(k);
  } else if (pose === 'point') {
    const target = o.point ?? [x + h * 0.7 * face_, ground - h * 0.75];
    const right = target[0] >= x, sh = [(right ? 1 : -1) * h * 0.11, -h * 0.6];
    const dx = target[0] - x - sh[0], dy = target[1] - ground - sh[1], d = Math.hypot(dx, dy) || 1;
    const k = spring(t, o.at ?? 0.2, 0, 1, { period: 0.5, calm: 0.62 });
    const goal = [sh[0] + dx / d * arm * 1.97, sh[1] + dy / d * arm * 1.97];
    if (right) handR = mix(handR, goal, k); else handL = mix(handL, goal, k);
    lean = (right ? 1 : -1) * h * 0.015 * clamp(k);
  } else if (pose === 'think') {
    const k = come(t, o.at ?? 0.1, 0.5);
    handR = mix(handR, [h * 0.045, -h * 0.645], k); handL = mix(handL, [h * 0.08, -h * 0.45], k); bendL = -1;
  }
  const lx = lean + hipX;
  const neck = [lx, hipY - h * 0.225], shL = [neck[0] - h * 0.11, neck[1] + h * 0.035], shR = [neck[0] + h * 0.11, neck[1] + h * 0.035];
  const hipL = [hipX - h * 0.062, hipY], hipR = [hipX + h * 0.062, hipY];
  const headAt = [neck[0] + lean * 0.3 + (o.look ? clamp((o.look[0] - x) / h, -1, 1) * h * 0.012 : 0), neck[1] - headR * 0.92];
  const lookBy = o.look ? toward([x + headAt[0], ground + headAt[1]], o.look, headR) : pose === 'walk' || pose === 'run' ? [face_ * 0.7, 0] : pose === 'think' ? [0.5, -0.8] : [(noise(t * 0.45, 3) - 0.5) * 0.7, 0];
  const tone = (c) => blend(c, '#000000', 0.22);
  const limb = (a, t_, l, bend, w, c) => { const r_ = reach(a, t_, l, l, bend); path([a, r_.joint, r_.end], { stroke: c, width: w }); return r_; };
  const legs = (hipP, foot, c, side) => {
    const going = pose === 'walk' || pose === 'run', bend = going ? -face_ : -side;
    const r_ = limb(hipP, [foot[0], foot[1] - h * 0.02], leg, bend, h * 0.082, c);
    ellipse({ x: r_.end[0] + h * 0.022 * (going ? face_ : side), y: r_.end[1] + h * 0.008, w: h * 0.12, h: h * 0.058, fill: shoes });
  };
  const arms = (sh, hand, bend, c) => {
    const r_ = reach(sh, hand, arm, arm, bend);
    path([sh, r_.joint, r_.end], { stroke: skin, width: h * 0.052 });
    path([sh, mix(sh, r_.joint, 0.82)], { stroke: c, width: h * 0.072 });
    circle({ x: r_.end[0], y: r_.end[1], r: h * 0.036, fill: skin });
  };
  if (inAt <= 0) return;
  leaving(t, o, () => {
    ellipse({ x, y: ground + h * 0.012, w: h * 0.42 * (1 - lift / h), h: h * 0.045 * (1 - lift / h), fill: '#00000026' });
    group({ x, y: ground - lift, scaleX: (2 - squash) * inAt, scaleY: squash * inAt }, () => {
      const backL = face_ > 0;
      // The far arm and leg first, a shade darker.
      const handUp = (hand) => hand[1] < neck[1] + h * 0.04;
      if (!handUp(backL ? handL : handR)) arms(backL ? shL : shR, backL ? handL : handR, backL ? bendL : bendR, tone(shirt));
      legs(backL ? hipL : hipR, backL ? footL : footR, tone(pants), backL ? -1 : 1);
      legs(backL ? hipR : hipL, backL ? footR : footL, pants, backL ? 1 : -1);
      path([neck, [headAt[0], headAt[1] + headR * 0.5]], { stroke: skin, width: h * 0.06 });
      path('M' + (neck[0] - h * 0.075) + ' ' + neck[1] + 'C' + (neck[0] - h * 0.13) + ' ' + (neck[1] + h * 0.005) + ' ' + (shL[0] - h * 0.03) + ' ' + (shL[1] + h * 0.02) + ' ' + (hipX - h * 0.12) + ' ' + (hipY + h * 0.012) +
           'Q' + hipX + ' ' + (hipY + h * 0.05) + ' ' + (hipX + h * 0.12) + ' ' + (hipY + h * 0.012) +
           'C' + (shR[0] + h * 0.03) + ' ' + (shR[1] + h * 0.02) + ' ' + (neck[0] + h * 0.13) + ' ' + (neck[1] + h * 0.005) + ' ' + (neck[0] + h * 0.075) + ' ' + neck[1] + 'Q' + neck[0] + ' ' + (neck[1] - h * 0.02) + ' ' + (neck[0] - h * 0.075) + ' ' + neck[1] + 'Z', { fill: shirt });
      if (handUp(backL ? handL : handR)) arms(backL ? shL : shR, backL ? handL : handR, backL ? bendL : bendR, tone(shirt));
      group({ x: headAt[0], y: headAt[1], turn: (o.tilt ?? 0) + lookBy[0] * 4 + (pose === 'think' ? 7 : 0) }, () => drawFace(t, { ...o, skin, hair, lookBy, side: pose === 'walk' || pose === 'run' ? face_ : o.side ?? 0 }, headR, th));
      arms(backL ? shR : shL, backL ? handR : handL, backL ? bendR : bendL, shirt);
    });
  });
}

// People in 3D ----------------------------------------------------------------------------------------------
/** How the mouth stands, as sizes that can be mixed: width, height, teeth, tongue. */
const MOUTHS = { rest: [0.1, 0, 0, 0], closed: [0.1, 0.012, 0, 0], small: [0.105, 0.05, 0.2, 0.3], open: [0.135, 0.125, 0.5, 1], wide: [0.175, 0.066, 1, 0.3], round: [0.068, 0.088, 0, 0], teeth: [0.125, 0.034, 1, 0] };
const unit3 = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const between3 = (a, b) => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
/** The middle joint of two bones in space; it bends towards \`way\`. */
function reach3(root, target, l1, l2, way) {
  const d0 = between3(root, target), far = Math.hypot(...d0) || 1e-6, d = clamp(far, Math.abs(l1 - l2) + 0.001, l1 + l2 - 0.001), n = d0.map((x) => x / far);
  const along_ = (d * d + l1 * l1 - l2 * l2) / (2 * d), up = Math.sqrt(Math.max(0, l1 * l1 - along_ * along_)), dot = way[0] * n[0] + way[1] * n[1] + way[2] * n[2];
  const side = unit3(way.map((x, i) => x - n[i] * dot));
  return { joint: root.map((x, i) => x + n[i] * along_ + side[i] * up), end: root.map((x, i) => x + n[i] * d) };
}
/** Someone in 3D, made at the top: const mira = actor({ hair: '#3a2418' }). In the scene: mira.at(t, { pose, talk, at }). About 1.6 metres tall. */
function actor(o = {}) {
  // Plain materials: light inside the skin and fuzz on the cloth look much the same here and take twice as long.
  const skin = { color: o.skin ?? '#e8b48f', rough: 0.5 }, hairM = { color: o.hair ?? '#3a2418', rough: 0.5, coat: 0.15, coatRough: 0.4 };
  const shirt = { color: o.shirt ?? '#ff6a5c', rough: 0.9 }, pants = { color: o.pants ?? '#2f3e54', rough: 0.9 }, shoes = { color: o.shoes ?? '#f4f1ea', rough: 0.45 };
  const ink = { color: '#120d0c', rough: 0.08, coat: 1 }, brow = { color: o.brows ?? blend(o.hair ?? '#3a2418', '#000000', 0.25), rough: 0.8 };
  const ball = (x, y, z, r, more) => ({ shape: 'ball', at: [x, y, z], r, ...more }), limb = (r) => mesh.capsule({ r, h: 1, segments: 32 });
  const one = mesh.sphere({ r: 0.5, segments: 48 });
  const head = mesh.blob({ smooth: 0.08, detail: 120, parts: [ball(0, 0.03, 0, 0.27), ball(0, -0.09, 0.05, 0.205), ball(-0.12, -0.07, 0.12, 0.12), ball(0.12, -0.07, 0.12, 0.12),
    ball(0, -0.035, 0.285, 0.04, { smooth: 0.025 }), ball(-0.275, -0.02, -0.01, 0.06, { smooth: 0.02 }), ball(0.275, -0.02, -0.01, 0.06, { smooth: 0.02 }), { shape: 'capsule', from: [0, -0.2, -0.02], to: [0, -0.4, -0.03], r: 0.075, smooth: 0.05 }] });
  const cuts = [{ shape: 'ball', at: [0, -0.09, 0.27], r: 0.27, op: 'cut', smooth: 0.04 }, { shape: 'box', at: [0, -0.3, 0.27], size: [0.8, 0.5, 0.5], round: 0.1, op: 'cut', smooth: 0.05 }, { shape: 'box', at: [0, -0.45, 0], size: [1, 0.5, 1], round: 0.05, op: 'cut', smooth: 0.04 }];
  const cap = [ball(0, 0.055, -0.03, 0.305)], sweep3 = (from, to, r) => ({ shape: 'capsule', from, to, r, smooth: 0.035 }), fringe = [sweep3([0.1, 0.29, 0.13], [-0.2, 0.16, 0.17], 0.062), sweep3([0.1, 0.25, 0.17], [-0.11, 0.17, 0.225], 0.045), sweep3([0.12, 0.28, 0.12], [0.23, 0.13, 0.13], 0.055)];
  const styles = {
    short: [...cap, ...cuts, ...fringe],
    bob: [...cap, ...cuts, ...fringe, ball(-0.25, -0.1, -0.02, 0.11), ball(0.25, -0.1, -0.02, 0.11), ball(-0.16, -0.12, -0.17, 0.15), ball(0.16, -0.12, -0.17, 0.15)],
    bun: [...cap, ...cuts, ...fringe, ball(0, 0.37, -0.12, 0.13, { smooth: 0.03 })],
    long: [...cap, ...cuts, ...fringe, { shape: 'capsule', from: [-0.25, 0, -0.06], to: [-0.23, -0.42, -0.05], r: 0.09 }, { shape: 'capsule', from: [0.25, 0, -0.06], to: [0.23, -0.42, -0.05], r: 0.09 }, { shape: 'capsule', from: [0, 0, -0.18], to: [0, -0.44, -0.17], r: 0.16 }],
    curly: [...cap, ...cuts, ...Array.from({ length: 46 }, (_, i) => { const a = i * 2.39996, y = 1 - (i + 0.5) / 46 * 1.25, q = Math.sqrt(Math.max(0, 1 - y * y)), z = Math.sin(a) * q; return ball(Math.cos(a) * q * 0.31, 0.06 + y * 0.31, z * 0.31 - 0.03, 0.075, { smooth: 0.025, skip: z > 0.3 && y < 0.5 }); }).filter((p) => !p.skip)],
    spiky: [...cap, ...cuts, ...Array.from({ length: 16 }, (_, i) => { const a = i * 2.39996, y = 0.95 - i / 16 * 0.6, q = Math.sqrt(1 - y * y), d = [Math.cos(a) * q, y, Math.sin(a) * q * 0.9]; return { shape: 'capsule', from: d.map((v, j) => v * 0.24 + (j === 1 ? 0.06 : 0)), to: d.map((v, j) => v * 0.4 + (j === 1 ? 0.08 : 0)), r: 0.045, smooth: 0.05 }; })],
  };
  const style = o.style ?? 'short', wig = style === 'bald' ? null : mesh.blob({ smooth: 0.05, detail: 112, parts: styles[style] ?? styles.short });
  const chest = mesh.blob({ smooth: 0.1, detail: 80, parts: [{ shape: 'capsule', from: [0, 0.56, 0], to: [0, 0.84, 0], r: 0.145 }, ball(-0.1, 0.86, 0, 0.085), ball(0.1, 0.86, 0, 0.085), ball(0, 0.62, 0.03, 0.14)] });
  const hips = mesh.blob({ smooth: 0.06, detail: 56, parts: [ball(0, 0.53, 0, 0.15), ball(-0.08, 0.46, 0, 0.09), ball(0.08, 0.46, 0, 0.09)] });
  const shoe = mesh.blob({ smooth: 0.05, detail: 56, parts: [ball(0, 0.055, -0.02, 0.07), ball(0, 0.045, 0.08, 0.072), { shape: 'box', at: [0, -0.09, 0.03], size: [1, 0.18, 1], op: 'cut', smooth: 0.008 }] });
  const palm = (s) => mesh.blob({ smooth: 0.03, detail: 48, parts: [ball(0, 0.035, 0, 0.05), { shape: 'capsule', from: [0, 0.06, 0], to: [0, 0.1, 0.006], r: 0.036 }, { shape: 'capsule', from: [-s * 0.035, 0.035, 0.01], to: [-s * 0.065, 0.075, 0.02], r: 0.02, smooth: 0.015 }] });
  const hands = [palm(-1), palm(1)], upper = limb(0.5), curveOf = (d, y) => mesh.tube({ path: [-0.085, -0.045, 0, 0.045, 0.085].map((x) => [x, y + d * (x / 0.085) ** 2, -1.6 * x * x]), r: 0.0085 });
  const smiles = { happy: curveOf(0.036, -0.014), flat: curveOf(0, 0), sad: curveOf(-0.03, 0.014) }, lens = o.glasses ? mesh.torus({ r: 0.082, thick: 0.009 }) : null, bridge = o.glasses ? mesh.tube({ path: [[-0.022, 0, 0], [0, 0.012, 0.012], [0.022, 0, 0]], r: 0.007 }) : null;
  /** A bone from a to b: a rod with a ball at each end. */
  const bone = (a, b, r, material) => {
    const v = between3(a, b), l = Math.hypot(...v) || 1e-4, n = v.map((x) => x / l), quat = n[1] < -0.9999 ? [1, 0, 0, 0] : [n[2], 0, -n[0], 1 + n[1]], mid = a.map((x, i) => (x + b[i]) / 2);
    return [{ ...rod, at: mid, quat, scale: [r * 2, l, r * 2], material }, { ...one, at: a, scale: r * 2, material }, { ...one, at: b, scale: r * 2, material }];
  };
  const rod = mesh.cylinder({ r: 0.5, h: 1, bevel: 0, segments: 32 });
  const mouthOf = (talk, t) => {
    let m = [0, 0, 0, 0], n = 0;
    for (const [d, w] of [[-0.05, 1], [-0.02, 2], [0.01, 2], [0.04, 1]]) { MOUTHS[mouthAt(talk, t + d)].forEach((v, i) => { m[i] += v * w; }); n += w; }
    m = m.map((v) => v / n);
    if (talk && talk.loud) m[1] *= 0.55 + 0.65 * talk.loud(t);
    return m;
  };
  return { at(t, p = {}) {
    const seed = p.seed ?? o.seed ?? 1, pose = p.pose ?? 'stand', mood = p.mood ?? 'happy', at = p.at ?? [0, 0, 0], size = p.scale ?? 1, turn = p.turn ?? 0, from = p.from ?? 0;
    const loudness = p.talk ? (mouthAt(p.talk, t) === 'rest' ? 0 : 1) : 0, talking = p.talk ? [-0.3, -0.2, -0.1, 0, 0.1, 0.2].reduce((s, d) => s + (mouthAt(p.talk, t + d) === 'rest' ? 0 : 1 / 6), 0) : 0;
    const drift = (k, speed = 0.5) => (noise(t * speed + seed * 7.3, k * 11.7) - 0.5) * 2, breath = Math.sin(t * 2.1 + seed) * 0.005;
    // A place in the scene, seen from the actor's own feet.
    const own = (w) => { const a = rad(-turn), x = (w[0] - at[0]) / size, z = (w[2] - at[2]) / size; return [x * Math.cos(a) + z * Math.sin(a), (w[1] - at[1]) / size, -x * Math.sin(a) + z * Math.cos(a)]; };
    let bob = 0, lean = 0, footL = [-0.09, 0, 0], footR = [0.09, 0, 0], toeL = 0, toeR = 0, handL = [-0.27, 0.5, 0.05], handR = [0.27, 0.5, 0.05], elbowL = [-0.6, -0.2, -1], elbowR = [0.6, -0.2, -1], nod = 0;
    const k = pose === 'stand' ? 0 : clamp(spring(t, from, 0, 1, { period: 0.6, calm: 0.7 }), 0, 1.12);
    if (talking > 0 && (pose === 'stand' || pose === 'talk')) {
      const g = ease.soft(talking);
      handL = mix(handL, [-0.23 + drift(3, 1.1) * 0.07, 0.72 + drift(4, 1.3) * 0.12, 0.24 + drift(5, 0.9) * 0.05], g); handR = mix(handR, [0.23 + drift(6, 1.2) * 0.07, 0.75 + drift(7, 1.4) * 0.13, 0.24 + drift(8, 1) * 0.05], g);
      nod = drift(9, 2.4) * 5 * g;
    }
    if (pose === 'wave') { handR = mix(handR, [0.45 + Math.sin((t - from) * 10) * 0.06, 1.12, 0.14], k); elbowR = [1, -0.6, -0.1]; lean = -2 * k; }
    else if (pose === 'cheer') { const s = Math.sin((t - from) * 9); handL = mix(handL, [-0.33, 1.24 + s * 0.03, 0.05], k); handR = mix(handR, [0.33, 1.24 - s * 0.03, 0.05], k); elbowL = [-1, -0.3, 0]; elbowR = [1, -0.3, 0]; bob = Math.abs(s) * 0.03 * k; }
    else if (pose === 'think') { handR = mix(handR, [0.06, 0.93, 0.25], k); handL = mix(handL, [0.1, 0.71, 0.2], k); elbowR = [0.5, -1, 0.2]; elbowL = [-0.6, -0.8, 0]; nod = -4 * k; }
    else if (pose === 'point') {
      const goal = own(p.point ?? [at[0] + 2, at[1] + 1.2, at[2] + 1]), right = goal[0] >= 0, sh = [right ? 0.17 : -0.17, 0.87, 0], d = unit3(between3(sh, goal)), hand = sh.map((v, i) => v + d[i] * 0.4);
      if (right) { handR = mix(handR, hand, k); elbowR = [0.3, -1, -0.3]; } else { handL = mix(handL, hand, k); elbowL = [-0.3, -1, -0.3]; }
    } else if (pose === 'walk' || pose === 'run') {
      const run = pose === 'run', rate = run ? 1.5 : 1, stride = run ? 0.44 : 0.3, up = run ? 0.16 : 0.07, c = t * rate;
      const foot = (off) => { const q = ((c + off) % 1 + 1) % 1; if (q < 0.5) return [stride / 2 - q * 2 * stride, 0, 0]; const s = (q - 0.5) * 2; return [-stride / 2 + ease.soft(s) * stride, Math.sin(s * Math.PI) * up, Math.sin(s * TAU) * 28]; };
      const a = foot(0), b = foot(0.5), sw = Math.cos(c * TAU);
      footL = [-0.075, a[1], a[0]]; footR = [0.075, b[1], b[0]]; toeL = a[2]; toeR = b[2];
      bob = Math.abs(Math.sin(c * TAU)) * (run ? 0.035 : 0.015) - 0.02; lean = run ? 9 : 3;
      handL = [-0.24, run ? 0.68 : 0.53, -sw * (run ? 0.22 : 0.17) + (run ? 0.08 : 0.03)]; handR = [0.24, run ? 0.68 : 0.53, sw * (run ? 0.22 : 0.17) + (run ? 0.08 : 0.03)];
    }
    const seen = p.look ? own(p.look) : null, yaw = seen ? clamp(deg(Math.atan2(seen[0], Math.max(0.01, seen[2]))), -60, 60) : drift(1) * 9, pitch = (seen ? clamp(-deg(Math.atan2(seen[1] - 1.25, Math.hypot(seen[0], seen[2]))), -35, 35) : drift(2, 0.4) * 4) + nod + (pose === 'think' ? -10 * k : 0);
    const m = mouthOf(p.talk, t), shape = p.mouth ? MOUTHS[p.mouth] ?? m : m, open = blinkAt(t, seed) * (mood === 'surprised' ? 1.2 : mood === 'glad' ? 0.35 : 1), eyeX = clamp(yaw / 60, -1, 1) * 0.012, eyeY = clamp(-pitch / 35, -1, 1) * 0.01;
    const lift = mood === 'surprised' ? 0.035 : 0, tilt = mood === 'sad' ? 16 : mood === 'cross' ? -18 : 0, hipY = 0.5 + breath * 0.3 + bob;
    const objects = [];
    for (const s of [-1, 1]) {
      const f = s < 0 ? footL : footR, toe = s < 0 ? toeL : toeR, hip = [s * 0.078, hipY - 0.03, 0], leg = reach3(hip, [f[0], f[1] + 0.07, f[2]], 0.21, 0.21, [s * 0.05, 0, 1]);
      objects.push(...bone(hip, leg.joint, 0.066, pants), ...bone(leg.joint, leg.end, 0.056, pants), { ...shoe, at: [leg.end[0], leg.end[1] - 0.07, leg.end[2]], turn: [toe, s * 6, 0], material: shoes });
    }
    const top = [];
    top.push({ ...chest, scale: [1, 1, 0.86], material: shirt }, { ...hips, scale: [1, 1, 0.86], material: pants });
    for (const s of [-1, 1]) {
      const sh = [s * 0.155, 0.865 + breath, 0], arm = reach3(sh, s < 0 ? handL : handR, 0.2, 0.19, s < 0 ? elbowL : elbowR), d = unit3(between3(arm.joint, arm.end));
      top.push(...bone(sh, arm.joint, 0.056, shirt), ...bone(arm.joint, mix(arm.joint, arm.end, 0.25), 0.05, shirt), ...bone(arm.joint, arm.end, 0.036, skin),
        { ...hands[s < 0 ? 0 : 1], at: arm.end, quat: d[1] < -0.9999 ? [1, 0, 0, 0] : [d[2], 0, -d[0], 1 + d[1]], material: skin });
    }
    const face_ = [{ ...head, material: skin }];
    if (wig) face_.push({ ...wig, material: hairM });
    for (const s of [-1, 1]) {
      const x = s * 0.1;
      face_.push({ ...one, at: [x + eyeX, 0.03 + eyeY, 0.262], turn: [0, s * 18, 0], scale: [0.066, Math.max(0.008, 0.1 * open), 0.035], material: ink });
      if (open > 0.5) face_.push({ ...one, at: [x + eyeX + 0.012, 0.055 + eyeY, 0.279], scale: [0.017, 0.02, 0.008], material: { color: '#ffffff', glow: 1.2 } });
      face_.push(...bone([x - 0.036, 0.13 + lift - s * tilt * 0.0008, 0.262 - (s < 0 ? 0.012 : 0)], [x + 0.036, 0.13 + lift + s * tilt * -0.0008 + s * tilt * 0.0004, 0.262 - (s > 0 ? 0.012 : 0)], 0.011, brow));
      if (lens) face_.push({ ...lens, at: [x, 0.03, 0.29], turn: [90, 0, 0], material: { color: '#1a1a1c', rough: 0.2, coat: 1 } }, ...bone([s * 0.18, 0.04, 0.275], [s * 0.275, 0.04, 0.02], 0.006, { color: '#1a1a1c', rough: 0.2 }));
    }
    if (bridge) face_.push({ ...bridge, at: [0, 0.035, 0.29], material: { color: '#1a1a1c', rough: 0.2 } });
    const mz = 0.262, my = -0.135;
    if (shape[1] < 0.016) face_.push({ ...smiles[mood === 'sad' || mood === 'cross' ? 'sad' : mood === 'flat' || mood === 'thinking' ? 'flat' : 'happy'], at: [0, my, mz + 0.004], material: { color: '#6b2a24', rough: 0.6 } });
    else {
      const [w, h, teeth, tongue] = shape;
      face_.push({ ...one, at: [0, my - h * 0.15, mz - 0.008], scale: [w, h, 0.034], material: { color: '#4a1512', rough: 0.5 } });
      if (teeth > 0.35 && h > 0.025) face_.push({ ...one, at: [0, my - h * 0.15 + h * 0.3, mz + 0.002], scale: [w * 0.72, h * 0.26, 0.022], material: { color: '#ffffff', rough: 0.25 } });
      if (tongue > 0.5 && h > 0.05) face_.push({ ...one, at: [0, my - h * 0.15 - h * 0.28, mz + 0.001], scale: [w * 0.58, h * 0.34, 0.022], material: { color: '#d9625a', rough: 0.4 } });
    }
    top.push({ at: [0, 1.23 + breath * 1.6, 0.01], turn: [pitch * 0.8, yaw * 0.85, drift(10, 0.4) * 3 + (pose === 'think' ? 7 * k : 0)], objects: face_ });
    // The upper body leans about the hips.
    objects.push({ at: [0, bob, 0], turn: [pose === 'wave' ? 0 : lean, 0, pose === 'wave' ? lean : 0], objects: top });
    return { at, turn: [0, turn, 0], scale: size, objects };
  } };
}

const pieces = { title, subtitle, lowerThird, kinetic, counter, bigNumber, quote, list, marquee, highlight, underline, typewriter, scramble, wordSwap, glitch, credits, endCard, chapter, outlineFill, pathText,
  barChart, racingBars, lineChart, areaChart, donut, progress, ring, timeline, table, compare, stats, dotMap, gauge,
  browser, phone, laptop, terminal, codeWindow, cursor, keycaps, chat, notification, toggle, button, searchBox, spotlight, arrow, scribble, checklist,
  gridLines, dotGrid, waves, contours, blobs, flowLines, starfield, rays, paper, confetti, halftone, grain,
  person, face };
const helpers = { theme, transition, morph, outline, fit, safe, gridOf, row, stack, card, speech, mouthAt, reach, strideSpeed, figures, wrap, along, actor };
Object.assign(globalThis, pieces, helpers, { __pieces: Object.keys(pieces) });
})();`;

export const Kit = {
  /** Everything a script can write of the ready-made pieces, for whoever writes films. */
  guide: `READY-MADE PIECES. Each is piece(t, options), t = seconds since the piece began (pass t - start). All options optional.
They lay themselves out for any film size. Shared options: theme, x, y (the middle), size (letters, px at 1080), out (time the piece leaves).
theme(name, overrides) at the top sets the look: ink paper signal mono warm mint forest noir. Fields: bg fg sub accent accent2 card line font body weight spacing.
Film background is yours: film({ background: theme('paper').bg }).

TYPE
title {text, sub, kicker, align:'center'|'left', width, lines}
subtitle {text, at} or {words: speech(text, at)}: captions, spoken word lit {hot, box:false, hold, width}
lowerThird {name, role}
kinetic {words:'A|B|C' or list, at:[seconds] or every: beats, mode:'one'|'stack', colors:[], font}
counter = bigNumber {to, from, dur, decimals, sep, prefix, suffix, label, roll:true for a meter, color}
quote {text, by}
list {items, title, marker:'number'|'dash'|'check'|'none', every, at:[]}
marquee {text, rows, speed, outline}
highlight {text, mark: words or [..], kind:'marker'|'underline'|'circle'|'strike', at, color};  underline = highlight with kind underline
typewriter {text, cps, caret:false, delay}
scramble {text, dur, delay}
wordSwap {before, words:[], after, every}
glitch {text, every, for, amount}
credits {rows:[[role,name]|[heading]], speed, from}
endCard {title, sub, button (null for none), url}
chapter {number, title}
outlineFill {text, fillAt, color}
pathText {text, d:[[x,y]..] or r (circle), speed, track}

DATA (also title, note, w, h, prefix, unit, decimals)
barChart {data:[[label,value]], hot: index, horizontal, max}
racingBars {series:[{label,values,color}], periods:[], dur, top}
lineChart {values, labels, compare: values, min, max, dur};  areaChart same
donut {data:[[label,value]], hot, center}
progress {value 0..1, label, dur};  ring {value 0..1, label, r, text}
timeline {items:[{when,what}], every, vertical}
table {head, rows, hot: row}
compare {left:{title,items}, right:{title,items}}
stats {items:[{value,label,prefix,suffix,decimals}], cols, hot}
dotMap {pins:[{x,y,label}] in 0..1, seed}
gauge {value, min, max, unit, label, r}

SCREENS (content: (box, t) => {...} draws inside; box = {x,y,w,h,cx,cy,right,bottom} in film pixels)
browser {url, w, h, content, page}   phone {h, content, page, turn}   laptop {w, content, page}
terminal {lines:['$ typed','printed','!error'], cps, w, h, name}
codeWindow {code, lang:'js'|'swift'|'python'|'shell'|'json', reveal:'lines'|'type'|'all', highlight:[line numbers], steps:[{at,lines}], changeAt (lines starting "- " leave, "+ " arrive), name}
cursor {path:[{at,x,y,click:true}]}   keycaps {keys:['ctrl','shift','Z'], press, label}
chat {messages:[{from:'me'|'them',text,at}], w, h}   notification {app, title, body}
toggle {label, at}   button {label, press}   searchBox {query, results:[]}
spotlight {x, y, w, h or r, label, dim}   arrow {from:[x,y], to:[x,y], label, bend}
scribble {kind:'circle'|'underline'|'box'|'cross'|'tick', x, y, w, h}   checklist {title, items, every, at:[]}

MOVES
transition(kind, k, () => {a}, () => {b}, {dir:'left'|'right'|'up'|'down', edge, n, x, y}): k 0..1; each side paints a full frame, ground included.
  kinds: cut dissolve wipe slide push iris blinds zoom whip morph tiles ink bars
outline(kind,{x,y,r}) -> points (circle square triangle play star diamond hexagon heart plus); morph(a, b, k) -> points; path(morph(..), {closed:true, fill})

GROUNDS (draw first): gridLines dotGrid waves contours blobs flowLines starfield rays paper confetti halftone {angle, step, max}; grain goes last.

LAYOUT: safe(margin); gridOf(n,{cols,box,gap}), row(n,..), stack(n,..) -> boxes; fit(text, width, textOptions) -> options that fit; wrap(text, width, options) -> lines; card({x,y,w,h}, box => {..}).

PEOPLE
person {x, y: ground, size: height, pose:'stand'|'walk'|'run'|'wave'|'jump'|'point'|'think'|'cheer', at, travel:true (walk/run on without sliding), facing:1|-1, point:[x,y], look:[x,y], mood:'happy'|'glad'|'sad'|'surprised'|'flat'|'cross'|'thinking', talk: speech(..), skin, hair, shirt, pants, shoes, seed}
face {x, y, r, look, mood, talk, mouth}. speech(text, at) -> timed words; mouthAt(words, t); strideSpeed(size, pose); reach(root, target, l1, l2, bend) -> {joint, end}.

actor {skin, hair, shirt, pants, shoes, style:'short'|'bob'|'bun'|'long'|'curly'|'spiky'|'bald', glasses, seed}: someone in 3D, 1.55 metres tall, looking along +z. Made at the top: const mira = actor({ style: 'bob' });
  in scene3d objects: mira.at(t, { at:[x,0,z], turn, scale, pose:'stand'|'talk'|'wave'|'point'|'think'|'cheer'|'walk'|'run', from: when the pose begins, point:[x,y,z], look:[x,y,z] (use the camera's place), mood, talk })
  talk: what say() gives, speech(..), or listen('voice.m4a') for a recording. The mouth follows it, and the hands and head move with it. Frame the face: camera at [0,1.25,1.6] look [0,1.15,0]; whole body: [0,1,3.6], look [0,.8,0]. samples: 32 is enough for them; a panel light of strength 1.1 from the front side.
  const line = say('Hi, I am Mira.', { at: 0.5, voice: 'en-GB' }): speaks it in the film and gives its words with their real times, also for subtitle {words: line} and for person or face.

EXAMPLES
theme('paper'); film({ length: 5, background: theme('paper').bg });
draw(t => barChart(t, { title: 'Where the hour goes', data: [['Cutting', 34], ['Sound', 19]], unit: ' min' }));

film({ length: 6, tempo: 120, background: '#0e0e10' });
for (let i = 0; i < 3; i++) sound.kick({ at: beat(i * 2) });
draw(t => transition('wipe', ramp(t, 3, 3.6, 0, 1, 'linear'),
  () => { rect({ x: W/2, y: H/2, w: W, h: H, fill: '#0e0e10' }); kinetic(t, { words: 'CUT|TRIM|DONE', every: 2 }); },
  () => { rect({ x: W/2, y: H/2, w: W, h: H, fill: '#0e0e10' }); endCard(t - 3, { title: 'Montart' }); }));`,
};
