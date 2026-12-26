// How loud a sound is over time, so that a picture can move with it.
import { EditError, number, words } from './parts.js';
import { FFT } from './footage.js';

export const Listen = {
  /** One channel at 24000 a second. */
  samples(name, things) { const at = things.known(name); return things.ask('mono', { name, stamp: at.stamp }); },
  /** Sixty values a second, 0 to 1, quick to rise and slower to fall. */
  levels(a, things) {
    const s = Listen.samples(words(a, 'src'), things), n = 1024, half = n / 2, step = 400, band = words(a, 'band', 'all');
    if (!['all', 'low', 'mid', 'high'].includes(band)) throw new EditError('listen: the bands are all, low, mid and high');
    const hz = 24000 / n, low = band === 'mid' ? Math.trunc(300 / hz) : band === 'high' ? Math.trunc(5000 / hz) : 1, high = band === 'low' ? Math.trunc(160 / hz) : band === 'mid' ? Math.trunc(2500 / hz) : half;
    const fft = new FFT(n), window = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)), re = new Float64Array(n), im = new Float64Array(n), out = [];
    for (let c = 0; c < s.length; c += step) {
      const from = c - half;
      for (let i = 0; i < n; i++) { const j = from + i; re[i] = j >= 0 && j < s.length ? s[j] * window[i] : 0; im[i] = 0; }
      fft.turn(re, im, 1);
      let sum = 0;
      for (let k = low; k < high; k++) sum += 4 * (re[k] * re[k] + im[k] * im[k]);
      out.push(Math.sqrt(sum));
    }
    // Against its own loud moments, not the one loudest.
    if (!out.length) return [];
    const top = Float64Array.from(out).sort()[Math.max(0, Math.trunc(out.length * 0.98) - 1)], fall = number(a, 'fall', 0.18, 0.01, 5);
    if (top <= 1e-6) return out.map(() => 0);
    let held = 0;
    return out.map((v) => (held = Math.max(Math.min(1, v / top), held * Math.exp(-1 / 60 / fall))));
  },
};
