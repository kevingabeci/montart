// The sound desk: the small tools the instruments are made of, the room and echo, the finishing and the measuring.
// Sides are Float32Array at 48 kHz; sums are worked out in doubles.

/** A sound of one or two sides. With `right` empty it is mono. */
export class Take {
  constructor(left, right = new Float32Array(0)) { this.left = left; this.right = right; }
  get count() { return this.left.length; }
  copy() { return new Take(this.left.slice(), this.right.slice()); }
  /** `f` changes a side where it is, or gives back a new one. */
  each(f) { this.left = f(this.left) ?? this.left; if (this.right.length) this.right = f(this.right) ?? this.right; }
}

/** The high half of the product of two unsigned 32 bit numbers. */
function high(a, b) {
  const al = a & 0xffff, ah = a >>> 16, bl = b & 0xffff, bh = b >>> 16;
  const mid = ah * bl + ((al * bl) >>> 16), side = al * bh + (mid & 0xffff);
  return (ah * bh + Math.floor(mid / 65536) + Math.floor(side / 65536)) >>> 0;
}

/** SplitMix64 in two halves: the same numbers as the 64 bit one, without big integers. */
export class Mix64 {
  /** Starts at `seed` * golden + a constant, wrapping at 64 bits. */
  constructor(hi, lo) {
    const l = Math.imul(lo, 0x7F4A7C15) >>> 0, h = (high(lo >>> 0, 0x7F4A7C15) + Math.imul(hi, 0x7F4A7C15) + Math.imul(lo, 0x9E3779B9)) >>> 0;
    const sum = l + 0x4F6CDD1D;
    this.lo = sum >>> 0; this.hi = (h + 0x2545F491 + (sum > 0xffffffff ? 1 : 0)) >>> 0;
    /** The last number, in halves. */
    this.a = 0; this.b = 0;
  }
  step() {
    const sum = this.lo + 0x7F4A7C15;
    this.lo = sum >>> 0; this.hi = (this.hi + 0x9E3779B9 + (sum > 0xffffffff ? 1 : 0)) >>> 0;
    let h = this.hi, l = this.lo, x;
    x = l ^ ((l >>> 30) | (h << 2)); h = (h ^ (h >>> 30)) >>> 0; l = x >>> 0;
    x = (high(l, 0x1CE4E5B9) + Math.imul(h, 0x1CE4E5B9) + Math.imul(l, 0xBF58476D)) >>> 0; l = Math.imul(l, 0x1CE4E5B9) >>> 0; h = x;
    x = l ^ ((l >>> 27) | (h << 5)); h = (h ^ (h >>> 27)) >>> 0; l = x >>> 0;
    x = (high(l, 0x133111EB) + Math.imul(h, 0x133111EB) + Math.imul(l, 0x94D049BB)) >>> 0; l = Math.imul(l, 0x133111EB) >>> 0; h = x;
    this.b = (l ^ ((l >>> 31) | (h << 1))) >>> 0; this.a = (h ^ (h >>> 31)) >>> 0;
  }
}
/** A whole number as the two halves of 64 bits. */
export const halves = (n) => [Math.floor(n / 4294967296) >>> 0, ((n % 4294967296) + 4294967296) % 4294967296 >>> 0];

/** Chance that is the same every time. From a number, or from words and a number. */
export class Dice {
  constructor(seed, n = 0) {
    let big;
    if (typeof seed === 'string') {
      let h = 1469598103934665603n;
      for (const b of new TextEncoder().encode(seed)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 1099511628211n);
      big = BigInt.asUintN(64, h + BigInt.asUintN(64, BigInt(Math.trunc(n))) * 0xD1B54A32D192ED03n);
    } else big = BigInt.asUintN(64, BigInt(seed));
    this.mix = new Mix64(Number(big >> 32n), Number(big & 0xffffffffn));
  }
  get state() { return (BigInt(this.mix.hi) << 32n) | BigInt(this.mix.lo); }
  bits() { this.mix.step(); return (BigInt(this.mix.a) << 32n) | BigInt(this.mix.b); }
  /** 0 up to but not 1. */
  next() { this.mix.step(); return (this.mix.a * 2097152 + (this.mix.b >>> 11)) / 9007199254740992; }
  between(a, b) { return a + (b - a) * this.next(); }
  pick(list) { const m = this.mix, n = list.length; m.step(); return list[((m.a % n) * (4294967296 % n) + (m.b % n)) % n]; }
}

const RATE = 48000;
/** To the nearest whole number, halves away from zero. */
export const rounded = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));

// A sine read from a table, straight between its points: right to about 2e-8.
const SINES = 16384;
const sines = new Float64Array(SINES + 2);
for (let i = 0; i < sines.length; i++) sines[i] = Math.sin((2 * Math.PI * i) / SINES);

let hiss = null;
function theHiss() {
  if (hiss) return hiss;
  const d = new Dice('noise'), out = new Float32Array(1 << 18);
  for (let i = 0; i < out.length; i++) { d.mix.step(); out[i] = (d.mix.a >>> 8) / 8388608 - 1; }
  return (hiss = out);
}

export const DSP = {
  rate: RATE,
  samples(seconds) { return Math.max(0, rounded(seconds * RATE)); },
  silence(n) { return new Float32Array(Math.max(0, n)); },

  /** Adds `a` into `out` starting at `at`; what falls outside is left away. */
  add(a, out, at = 0, gain = 1) {
    const skip = Math.max(0, -at), from = Math.max(0, at), n = Math.min(a.length - skip, out.length - from);
    if (n <= 0 || gain === 0) return;
    for (let i = 0; i < n; i++) out[from + i] += a[skip + i] * gain;
  },
  scale(a, g) { for (let i = 0; i < a.length; i++) a[i] *= g; },
  times(a, b) { const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) a[i] *= b[i]; },
  peak(a) { let p = 0; for (let i = 0; i < a.length; i++) { const v = a[i] < 0 ? -a[i] : a[i]; if (v > p) p = v; } return p; },
  /** Brings the loudest point to `to`. */
  level(t, to) {
    const p = Math.max(DSP.peak(t.left), DSP.peak(t.right));
    if (p > 1e-9) t.each((a) => DSP.scale(a, to / p));
  },

  ramp(n, from, to) {
    const out = DSP.silence(n), step = n > 1 ? (to - from) / (n - 1) : 0;
    for (let i = 0; i < out.length; i++) out[i] = from + i * step;
    return out;
  },
  /** exp(-t / tau) */
  decay(n, tau) {
    const out = DSP.silence(n), by = Math.exp(-1 / RATE / Math.max(1e-5, tau));
    let v = 1;
    for (let i = 0; i < out.length; i++) { out[i] = v; v *= by; if (v < 1e-40) break; }
    return out;
  },
  /** Straight lines through [seconds, value] points. */
  line(points, n) {
    const out = DSP.silence(n);
    let start = 0, value = points.length ? points[0][1] : 0;
    for (const [t, v] of points) {
      const end = Math.min(out.length, Math.max(start, DSP.samples(t)));
      if (end > start) { const step = (v - value) / (end - start); for (let i = start; i < end; i++) out[i] = value + (i - start) * step; }
      start = end; value = v;
    }
    out.fill(value, start);
    return out;
  },
  /** A soft start, so that nothing clicks. */
  rise(a, seconds) {
    const n = Math.min(a.length, Math.max(1, DSP.samples(seconds)));
    for (let i = 0; i < n; i++) { const x = (i + 1) / (n + 1); a[i] *= x * x * (3 - 2 * x); }
  },
  /** A soft end. */
  fall(a, seconds) {
    const n = Math.min(a.length, Math.max(1, DSP.samples(seconds)));
    for (let i = 0; i < n; i++) { const x = i / n; a[a.length - 1 - i] *= x * x * (3 - 2 * x); }
  },

  /** Sine of a phase counted in turns, `by` times over. */
  sineOf(turns, by = 1) {
    const n = turns.length, out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = turns[i] * by, x = (t - Math.floor(t)) * SINES, k = x | 0, a = sines[k];
      out[i] = a + (sines[k + 1] - a) * (x - k);
    }
    return out;
  },
  /** The phase of a steady tone, in turns. */
  turns(n, f, start = 0) {
    const out = new Float64Array(Math.max(0, n)), step = f / RATE;
    for (let i = 0; i < out.length; i++) out[i] = start + i * step;
    return out;
  },
  sine(n, f, start = 0) {
    const out = DSP.silence(n), w = (2 * Math.PI * f) / RATE, dc = Math.cos(w), ds = Math.sin(w);
    let c = Math.cos(2 * Math.PI * start), s = Math.sin(2 * Math.PI * start);
    for (let i = 0; i < out.length; i++) { out[i] = s; const t = s * dc + c * ds; c = c * dc - s * ds; s = t; }
    return out;
  },
  /** The phase of a tone that slides from `f0` towards `f1`, `tau` seconds to get most of the way. */
  slide(n, f0, f1, tau) {
    const out = DSP.turns(n, f1), gone = DSP.decay(n, tau), extra = (f0 - f1) * tau;
    for (let i = 0; i < out.length; i++) out[i] += extra * (1 - gone[i]);
    return out;
  },

  /** White noise, the same for the same seed. */
  noise(n, seed) {
    const out = DSP.silence(n), s = theHiss();
    let at = new Dice('at', seed).mix.lo & (s.length - 1);
    for (let done = 0; done < out.length;) {
      const m = Math.min(out.length - done, s.length - at);
      out.set(s.subarray(at, at + m), done);
      done += m; at = (at + m) % s.length;
    }
    return out;
  },

  /** The usual second order filters. `curve` is 'low', 'high', 'band', {peaking: dB}, {lowShelf: dB} or {highShelf: dB}. */
  filter(a, curve, f, q = 0.7071) {
    const w = (2 * Math.PI * Math.min(RATE * 0.45, Math.max(10, f))) / RATE, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Math.max(0.05, q));
    let b0, b1, b2, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
    if (curve === 'low') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    else if (curve === 'high') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else if (curve === 'band') { b0 = al; b1 = 0; b2 = -al; }
    else if (curve.peaking !== undefined) {
      const A = 10 ** (curve.peaking / 40);
      b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a2 = 1 - al / A;
    } else {
      const low = curve.lowShelf !== undefined, A = 10 ** ((low ? curve.lowShelf : curve.highShelf) / 40), k = 2 * Math.sqrt(A) * al, side = low ? -1 : 1, hc = side * c;
      b0 = A * (A + 1 + (A - 1) * hc + k);
      b1 = -2 * side * A * (A - 1 + (A + 1) * hc);
      b2 = A * (A + 1 + (A - 1) * hc - k);
      a0 = A + 1 - (A - 1) * hc + k;
      a1 = 2 * side * (A - 1 - (A + 1) * hc);
      a2 = A + 1 - (A - 1) * hc - k;
    }
    return DSP.biquad(a, [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]);
  },
  biquad(a, [b0, b1, b2, a1, a2]) {
    const n = a.length, out = new Float32Array(n);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const x = a[i];
      let y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      if (y < 1e-25 && y > -1e-25) y = 0; // numbers that small only slow the chip down
      x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y;
    }
    return out;
  },

  /** A filter whose pitch moves while it plays. `at` is asked every 32 samples. */
  sweep(a, q, band, at) {
    const n = a.length, out = new Float32Array(n), k = 1 / Math.max(0.1, q);
    let s1 = 0, s2 = 0;
    for (let i = 0; i < n;) {
      const f = Math.min(RATE * 0.45, Math.max(20, at(i / RATE))), g = Math.tan((Math.PI * f) / RATE);
      const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2, end = Math.min(n, i + 32);
      for (; i < end; i++) {
        const v3 = a[i] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
        s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
        out[i] = band ? v1 : v2;
      }
    }
    return out;
  },

  /** Gentle overdrive; 0 leaves it alone. */
  drive(a, amount) {
    if (amount <= 0) return;
    const k = 1 + amount * 5, by = 1 / Math.tanh(k);
    for (let i = 0; i < a.length; i++) a[i] = Math.tanh(a[i] * k) * by;
  },

  // The room and the echo ------------------------------------------------------------------------------

  /** A room: a few diffusing steps and eight delay lines feeding one another. `size` 0 to 1. */
  room(left, right, size) {
    const n = left.length;
    const diffuse = (x, d, g) => {
      const y = new Float32Array(n);
      for (let i = 0; i < n; i++) y[i] = i >= d ? -g * x[i] + x[i - d] + g * y[i - d] : -g * x[i];
      return y;
    };
    const late = DSP.samples(0.014);
    let inL = DSP.silence(n), inR = DSP.silence(n);
    DSP.add(DSP.filter(left, 'high', 160), inL, late);
    DSP.add(DSP.filter(right, 'high', 160), inR, late);
    for (const d of [142, 379]) inL = diffuse(inL, d, 0.65);
    for (const d of [163, 353]) inR = diffuse(inR, d, 0.65);
    const stretch = 0.55 + 0.9 * size;
    const lengths = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797].map((l) => Math.trunc(l * stretch));
    const seconds = 0.35 + size * size * 3.2 + size * 0.6, dark = 0.45 - 0.2 * size;
    const gains = lengths.map((l) => (1 - dark) * 10 ** ((-3 * l) / (RATE * seconds)));
    const lines = lengths.map((l) => new Float32Array(l)), heads = new Int32Array(8), last = new Float64Array(8);
    const outL = new Float32Array(n), outR = new Float32Array(n), third = 1 / Math.sqrt(8);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < 8; j++) {
        // What comes out of the line, with a little of the top lost on every trip.
        const y = gains[j] * lines[j][heads[j]] + dark * last[j];
        last[j] = y < 1e-25 && y > -1e-25 ? 0 : y;
      }
      const v0 = last[0], v1 = last[1], v2 = last[2], v3 = last[3], v4 = last[4], v5 = last[5], v6 = last[6], v7 = last[7];
      outL[i] = 0.5 * (v0 - v2 + v4 - v6); outR[i] = 0.5 * (v1 - v3 + v5 - v7);
      // Every line feeds every other, so that the echoes thicken.
      const a0 = v0 + v1, a1 = v0 - v1, a2 = v2 + v3, a3 = v2 - v3, a4 = v4 + v5, a5 = v4 - v5, a6 = v6 + v7, a7 = v6 - v7;
      const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7, l = inL[i], r = inR[i];
      lines[0][heads[0]] = (b0 + b4) * third + l; lines[1][heads[1]] = (b1 + b5) * third + r;
      lines[2][heads[2]] = (b2 + b6) * third + l; lines[3][heads[3]] = (b3 + b7) * third + r;
      lines[4][heads[4]] = (b0 - b4) * third + l; lines[5][heads[5]] = (b1 - b5) * third + r;
      lines[6][heads[6]] = (b2 - b6) * third + l; lines[7][heads[7]] = (b3 - b7) * third + r;
      for (let j = 0; j < 8; j++) if (++heads[j] === lengths[j]) heads[j] = 0;
    }
    return [outL, outR];
  },

  /** An echo that goes from side to side, a little darker each time. */
  echo(left, right, time, feedback) {
    const n = left.length, d = Math.max(64, DSP.samples(time)), outL = DSP.silence(n), outR = DSP.silence(n);
    let from = half(left, right), g = 1;
    for (let k = 1; k <= 24; k++) {
      if (g < 0.02) break;
      from = DSP.filter(from, 'low', 4200 - Math.min(k, 6) * 350);
      DSP.add(from, k % 2 === 1 ? outL : outR, d * k, g);
      g *= Math.min(0.9, Math.max(0, feedback));
    }
    return [outL, outR];
  },
};

/** The two sides as one. */
function half(left, right) {
  const out = new Float32Array(left.length);
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * (left[i] + right[i]);
  return out;
}
const reach = (db) => 10 ** (db / 20);
const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
function rms(a, from, to) { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / Math.max(1, to - from)); }

/** The largest value at and between the samples, four looks for each. */
const between = [1, 2, 3].map((phase) => {
  const taps = Array.from({ length: 16 }, (_, i) => {
    const x = i - 7 - phase / 4;
    return (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 8.5));
  });
  const all = taps.reduce((a, b) => a + b, 0);
  return Float64Array.from(taps, (t) => t / all);
});

/** The finishing of a film's sound, and the ways to measure any sound. All at 48 kHz. */
export const Master = {
  rate: RATE,
  /** `push` is how hard the limiter may work to reach the loudness, in dB. */
  Settings: () => ({ loudness: -14, ceiling: -1, width: 1.15, warmth: 0.25, push: 10 }),

  /** Warmth, width, level and limiter, in that order. Gives the new sides. */
  finish(left, right, s) {
    const n = left.length;
    if (n === 0) return { left, right };
    // No rumble or offset.
    left = DSP.filter(left, 'high', 24); right = DSP.filter(right, 'high', 24);
    if (s.warmth > 0) {
      const warm = (a) => DSP.filter(DSP.filter(a, { lowShelf: 2 * s.warmth }, 180), { highShelf: -2 * s.warmth }, 7000);
      left = warm(left); right = warm(right);
    }
    // The low end stays in the middle; the rest is as wide as asked.
    const mid = half(left, right);
    let side = new Float32Array(n);
    for (let i = 0; i < n; i++) side[i] = 0.5 * (left[i] - right[i]);
    side = DSP.filter(side, 'high', 140);
    for (let i = 0; i < n; i++) { const v = side[i] * s.width; left[i] = mid[i] + v; right[i] = mid[i] - v; }
    // The film stops here, so the sound must not be cut mid-swing.
    DSP.fall(left, 0.03); DSP.fall(right, 0.03);

    const peakNow = Master.truePeak(left, right);
    if (peakNow < -90) return { left: DSP.silence(n), right: DSP.silence(n) };
    const before = Master.loudness(left, right);
    // A sparse film of a few small sounds is not pumped up to the target: the limiter works `push` dB at most.
    const most = Math.min(36, s.ceiling - peakNow + s.push);
    let gain = Math.min(most, s.loudness - (Number.isFinite(before) ? before : -40)), l = left, r = right;
    for (let k = 0; k < 4; k++) {
      l = left.slice(); r = right.slice();
      DSP.scale(l, reach(gain)); DSP.scale(r, reach(gain));
      Master.limit(l, r, s.ceiling - 0.1);
      const now = Master.loudness(l, r);
      if (!Number.isFinite(now) || Math.abs(now - s.loudness) < 0.15) break;
      const next = Math.min(most, gain + s.loudness - now);
      if (Math.abs(next - gain) < 0.05) break;
      gain = next;
    }
    const over = Master.truePeak(l, r) - s.ceiling;
    if (over > 0) { const g = reach(-(over + 0.02)); DSP.scale(l, g); DSP.scale(r, g); }
    Master.hush(l, r);
    return { left: l, right: r };
  },

  /** Where nothing is heard there is exactly nothing. */
  hush(left, right) {
    for (let i = 0; i < left.length; i += 480) {
      const l = left.subarray(i, i + 480), r = right.subarray(i, i + 480);
      if (Math.max(DSP.peak(l), DSP.peak(r)) < 4e-5) { l.fill(0); r.fill(0); }
    }
  },

  /** Turns down ahead of every peak, smoothly, and comes back slowly. Nothing is delayed. */
  limit(left, right, ceiling) {
    const n = left.length, c = Math.fround(reach(ceiling)), peaks = Master.oversampled(left), other = Master.oversampled(right);
    for (let i = 0; i < n; i++) if (other[i] > peaks[i]) peaks[i] = other[i];
    if (DSP.peak(peaks) <= c) return;
    // A peak counts for its neighbours too, and for the time the gain needs to get down to it.
    const near = 8, ahead = 240, window = ahead + near * 2 + 1, lead = ahead + near, need = new Float32Array(n + ahead);
    const back = 1 - Math.exp(-1 / (0.09 * RATE));
    // The largest peak from sample i - ahead - near up to i + near, kept by a queue of the peaks that still count.
    const queue = new Int32Array(window + 1), size = queue.length, at = (i) => (i >= lead && i < lead + n ? peaks[i - lead] : 0);
    let head = 0, tail = 0, g = 1;
    for (let j = 0; j < n + ahead + window - 1; j++) {
      const v = at(j);
      while (tail !== head && at(queue[(tail + size - 1) % size]) <= v) tail = (tail + size - 1) % size;
      queue[tail] = j; tail = (tail + 1) % size;
      const i = j - window + 1;
      if (i < 0) continue;
      while (queue[head] < i) head = (head + 1) % size;
      const top = at(queue[head]), want = top > c ? c / top : 1;
      g += (1 - g) * back;
      if (want < g) g = want;
      need[i] = g;
    }
    // Averaged over the look ahead, which makes the way down a smooth slope.
    let run = 0;
    for (let i = 0; i < ahead; i++) run += need[i];
    for (let i = 0; i < n; i++) { run += need[i + ahead] - need[i]; const k = run / ahead; left[i] *= k; right[i] *= k; }
  },

  oversampled(a) {
    const n = a.length, out = new Float32Array(n), p = new Float32Array(n + 16);
    p.set(a, 7);
    for (let i = 0; i < n; i++) out[i] = Math.abs(a[i]);
    for (const t of between) {
      const [t0, t1, t2, t3, t4, t5, t6, t7, t8, t9, ta, tb, tc, td, te, tf] = t;
      for (let i = 0; i < n; i++) {
        const y = Math.abs(p[i] * t0 + p[i + 1] * t1 + p[i + 2] * t2 + p[i + 3] * t3 + p[i + 4] * t4 + p[i + 5] * t5 + p[i + 6] * t6 + p[i + 7] * t7
          + p[i + 8] * t8 + p[i + 9] * t9 + p[i + 10] * ta + p[i + 11] * tb + p[i + 12] * tc + p[i + 13] * td + p[i + 14] * te + p[i + 15] * tf);
        if (y > out[i]) out[i] = y;
      }
    }
    return out;
  },

  // Measuring ----------------------------------------------------------------------------------------

  /** The true peak of both sides in dB full scale. */
  truePeak(left, right) {
    if (!left.length) return -Infinity;
    const p = Math.max(DSP.peak(Master.oversampled(left)), DSP.peak(Master.oversampled(right)));
    return p > 0 ? 20 * Math.log10(p) : -Infinity;
  },
  /** The weighting of BS.1770 at 48 kHz, then the square of every sample, added to `out`. */
  weighted(a, out = new Float64Array(a.length)) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      let y = 1.53512485958697 * x - 2.69169618940638 * x1 + 1.19839281085285 * x2 + 1.69065929318241 * y1 - 0.73248077421585 * y2;
      if (y < 1e-25 && y > -1e-25) y = 0;
      let z = y - 2 * y1 + y2 + 1.99004745483398 * z1 - 0.99007225036621 * z2;
      if (z < 1e-25 && z > -1e-25) z = 0;
      x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z; out[i] += z * z;
    }
    return out;
  },
  /** Mean power of both sides over windows of `window` seconds, one every `step`. */
  powers(left, right, window, step) {
    const n = left.length, out = [];
    if (n === 0) return out;
    const both = Master.weighted(right, Master.weighted(left)), w = Math.min(n, DSP.samples(window)), hop = Math.max(1, DSP.samples(step));
    for (let i = 0; i <= n - w; i += hop) { let s = 0; for (let k = i; k < i + w; k++) s += both[k]; out.push(s / w); }
    return out;
  },
  units(power) { return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity; },
  /** Integrated loudness in LUFS, BS.1770-4 with both gates. */
  loudness(left, right) {
    const blocks = Master.powers(left, right, 0.4, 0.1).filter((p) => Master.units(p) > -70);
    if (!blocks.length) return -Infinity;
    const first = Master.units(sum(blocks) / blocks.length), kept = blocks.filter((p) => Master.units(p) > first - 10);
    return Master.units(sum(kept) / Math.max(1, kept.length));
  },
  /** Loudness of the last 0.4 s, every 0.1 s. */
  momentary(left, right) { return Master.powers(left, right, 0.4, 0.1).map(Master.units); },
  /** Loudness of the last 3 s, every 0.1 s. */
  shortTerm(left, right) { return Master.powers(left, right, 3, 0.1).map(Master.units); },

  /** Samples at or past full scale. */
  clipping(left, right) {
    let n = 0;
    for (const side of [left, right]) for (let i = 0; i < side.length; i++) if (Math.abs(side[i]) >= Math.fround(0.9999)) n++;
    return n;
  },
  /** Moments where the wave jumps: a bend far sharper than anything just before and just after it. */
  clicks(left, right) {
    const found = [];
    for (const side of [left, right]) {
      const n = side.length;
      if (n < 8) continue;
      const d = new Float32Array(n);
      for (let i = 2; i < n; i++) d[i] = side[i] - 2 * side[i - 1] + side[i - 2];
      const around = (a, b) => { const from = Math.max(0, a), to = Math.min(n, b); return to - from < 1 ? 0 : rms(d, from, to); };
      for (let i = 2; i < n;) {
        const v = Math.abs(d[i]);
        if (v > 0.04 && v > 12 * around(i - 244, i - 4) && v > 12 * around(i + 4, i + 244)) { found.push(i / RATE); i += 480; } else i++;
      }
    }
    return found.sort((a, b) => a - b);
  },
  /** The standing offset of each side. */
  offset(left, right) { return { left: left.length ? sum(left) / left.length : 0, right: right.length ? sum(right) / right.length : 0 }; },
  /** Stretches of at least `atLeast` seconds where both sides stay under `below` dB. */
  silences(left, right, below = -80, atLeast = 0.2) {
    const limit = reach(below), out = [];
    let start = -1;
    for (let i = 0; i <= left.length; i++) {
      if (i < left.length && Math.abs(left[i]) <= limit && Math.abs(right[i]) <= limit) { if (start < 0) start = i; } else if (start >= 0) {
        if ((i - start) / RATE >= atLeast) out.push({ from: start / RATE, to: i / RATE });
        start = -1;
      }
    }
    return out;
  },
  /** 1 when both sides are the same, 0 when unrelated, -1 when one is the other upside down. */
  correlation(left, right) {
    if (!left.length || left.length !== right.length) return 1;
    let lr = 0, ll = 0, rr = 0;
    for (let i = 0; i < left.length; i++) { const l = left[i], r = right[i]; lr += l * r; ll += l * l; rr += r * r; }
    return ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1;
  },
  /** Level of each stretch of `hop` samples. */
  steps(a, hop) {
    const out = new Float32Array(Math.ceil(a.length / hop));
    for (let i = 0; i < out.length; i++) out[i] = DSP.peak(a.subarray(i * hop, (i + 1) * hop));
    return out;
  },
  /** Where sounds start: the sample where a sharp rise in level first gets a tenth of the way up.
   *  The high part is listened to on its own too, so that a hat is heard over a ringing drum. */
  onsets(left, right) {
    const all = rises(left, right, 0.03);
    for (const t of rises(DSP.filter(left, 'high', 5000), DSP.filter(right, 'high', 5000), 0.12)) if (!all.some((x) => Math.abs(x - t) < 0.06)) all.push(t);
    return all.sort((a, b) => a - b);
  },
  /** The tempo heard and where its beats fall. */
  beats(left, right) {
    const n = left.length, hop = 480, frame = 1024;
    if (n < DSP.samples(3)) return { tempo: 0, times: [] };
    const mono = new Float32Array(n);
    for (let i = 0; i < n; i++) mono[i] = left[i] + right[i];
    // How much the level rises from one hundredth of a second to the next, low and high apart.
    let flux = new Float64Array(Math.floor((n - frame) / hop) + 1);
    for (const band of [DSP.filter(mono, 'low', 200), DSP.filter(mono, 'high', 2500), mono]) {
      let last = 0;
      for (let k = 0; k < flux.length; k++) { const v = Math.log(1 + 1000 * rms(band, k * hop, k * hop + frame)); flux[k] += Math.max(0, v - last); last = v; }
    }
    const mean = sum(flux) / flux.length;
    flux = flux.map((v) => Math.max(0, v - mean));
    let best = 0, period = 50;
    for (let lag = 30; lag <= 100; lag += 0.25) {
      let s = 0;
      for (let k = 0; k < flux.length; k++) { const j = Math.round(k + lag); if (j < flux.length) s += flux[k] * flux[j]; }
      // Leaning gently towards 110 a minute settles the choice between a beat and its double.
      s *= Math.exp(-0.5 * (Math.log2(6000 / lag / 110) / 0.9) ** 2);
      if (s > best) { best = s; period = lag; }
    }
    let phase = 0, most = -1;
    for (let p = 0; p < Math.trunc(period); p++) {
      let s = 0;
      for (let at = p; at < flux.length; at += period) s += flux[Math.trunc(at)];
      if (s > most) { most = s; phase = p; }
    }
    const times = [];
    for (let at = phase; at < flux.length; at += period) times.push((at * hop + frame / 2) / RATE);
    return { tempo: 6000 / period, times };
  },
  /** The part of a sound between two pitches, [low, high]. */
  part(a, [low, high]) {
    let out = a;
    if (low > 25) out = DSP.filter(DSP.filter(out, 'high', low), 'high', low);
    if (high < 18000) out = DSP.filter(DSP.filter(out, 'low', high), 'low', high);
    return out;
  },
  bandNames: { all: [20, 20000], sub: [20, 60], low: [20, 200], mid: [200, 2500], high: [2500, 20000], air: [8000, 20000] },
  /** Level in dB of the low, middle and high parts, and the others named in `bandNames`. */
  bands(left, right) {
    const mono = half(left, right), out = {};
    for (const [name, band] of Object.entries(Master.bandNames)) {
      const p = Master.part(mono, band), v = p.length ? rms(p, 0, p.length) : 0;
      out[name] = v > 0 ? 20 * Math.log10(v) : -Infinity;
    }
    return out;
  },
  /** How loud a part of the sound is over time, `perSecond` values a second, the loudest being 1. For pictures that follow music. */
  envelope(sound, band = [20, 20000], perSecond = 30) {
    const n = sound.left.length;
    if (n === 0 || !Number.isFinite(perSecond)) return [];
    const mono = Master.part(half(sound.left, sound.right), band), hop = RATE / Math.min(1000, Math.max(0.1, perSecond)), out = [];
    let top = 0;
    for (let i = 0; i < Math.ceil(n / hop); i++) {
      const from = Math.min(n - 1, Math.trunc(i * hop)), to = Math.min(n, Math.max(from + 1, Math.trunc(i * hop + Math.max(hop, 960)))), v = rms(mono, from, to);
      out.push(v); if (v > top) top = v;
    }
    return out.map((v) => (top > 1e-6 ? v / top : 0));
  },
  /** For a sound that repeats: how big the step from the end back to the start is, beside the usual steps around it.
   *  1 is like any other step; much more than 3 would be heard as a tick. */
  seam(left, right) {
    let worst = 0;
    for (const a of [left, right]) {
      const n = a.length;
      if (n <= 2000) continue;
      let usual = 1e-4;
      for (let i = 1; i < 480; i++) usual = Math.max(usual, Math.abs(a[i] - a[i - 1]), Math.abs(a[n - i] - a[n - i - 1]));
      worst = Math.max(worst, Math.abs(a[0] - a[n - 1]) / usual);
    }
    return worst;
  },
};

function rises(left, right, share) {
  const n = left.length, out = [];
  if (n === 0) return out;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = Math.max(Math.abs(left[i]), Math.abs(right[i]));
  const hop = 48, level = Master.steps(mono, hop), top = DSP.peak(mono);
  for (let i = 0; i < level.length;) {
    let floor = 0;
    for (let j = Math.max(0, i - 40); j < i; j++) floor = Math.max(floor, level[j]);
    if (level[i] > top * share && level[i] > floor * 1.8) {
      let high = level[i];
      for (let j = i; j < Math.min(level.length, i + 15); j++) high = Math.max(high, level[j]);
      const need = floor + (high - floor) * 0.1;
      let s = i * hop;
      while (s < n - 1 && mono[s] <= need) s++;
      out.push(s / RATE);
      i += 60;
    } else i++;
  }
  return out;
}
