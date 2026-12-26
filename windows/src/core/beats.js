// Finds the beat of a piece of music from how loud each hundredth of a second is.

export const Beats = {
  /** Seconds at which the beat falls; empty when there is no steady one. `peaks` are the loudest samples of each hundredth. */
  find(peaks) {
    const n = peaks.length;
    if (n < 400 || n > 1_500_000) return [];
    // What matters is where it gets louder, against how loud it was just before.
    const level = Float64Array.from(peaks, (p) => Math.fround(Math.log(Math.fround(1 + Math.fround(60 * Math.max(0, p)))))), rise = new Float64Array(n);
    for (let i = 3; i < n; i++) rise[i] = Math.max(0, level[i] - (level[i - 1] + level[i - 2] + level[i - 3]) / 3);
    // Taken against its surroundings, so a quiet verse counts as much as a loud chorus.
    let sum = 0, square = 0;
    const flat = new Float64Array(n), half = 150;
    for (let i = 0; i < n + half; i++) {
      if (i < n) { sum += rise[i]; square += rise[i] * rise[i]; }
      if (i > half * 2) { const old = rise[i - half * 2 - 1]; sum -= old; square -= old * old; }
      const at = i - half;
      if (at >= 0 && at < n) {
        const count = Math.min(n - 1, i) - Math.max(0, i - half * 2) + 1, mean = sum / count, spread = Math.sqrt(Math.max(1e-9, square / count - mean * mean));
        flat[at] = spread < 0.01 ? 0 : Math.max(0, (rise[at] - mean) / spread);
      }
    }
    // A rise is a few hundredths wide.
    const on = Float64Array.from(flat);
    for (let i = 1; i < n - 1; i++) on[i] = flat[i - 1] * 0.5 + flat[i] + flat[i + 1] * 0.5;
    if (on.reduce((a, x) => a + x * x, 0) < 1) return [];

    // How far apart: 60 to 200 a minute, with a liking for about 120, looked at over at most four minutes.
    const part = Math.min(n, 24_000);
    const alike = (lag) => { let s = 0; for (let i = lag; i < part; i++) s += on[i] * on[i - lag]; return s / (part - lag); };
    let own = 0;
    for (let i = 0; i < part; i++) own += on[i] * on[i];
    own /= part;
    let best = 0, top = 0;
    for (let lag = 30; lag <= 100; lag++) {
      const bend = Math.log2(lag / 50), score = (alike(lag) + 0.5 * alike(lag * 2)) * Math.exp(-0.5 * bend * bend);
      if (score > top) { top = score; best = lag; }
    }
    if (best === 0 || alike(best) < own * 0.12) return [];

    // The chain of beats that lands on the most rises while keeping its step.
    const score = Float64Array.from(on), from = new Int32Array(n).fill(-1), nearest = Math.trunc(best / 2), cost = new Float64Array(best * 2 + 1);
    for (let d = 1; d <= best * 2; d++) { const off = Math.log(d / best); cost[d] = 100 * off * off; }
    for (let i = nearest; i < n; i++) {
      let high = 0, k = -1;
      for (let j = Math.max(0, i - best * 2); j <= i - nearest; j++) {
        const s = score[j] - cost[i - j];
        if (s > high) { high = s; k = j; }
      }
      score[i] = on[i] + high; from[i] = k;
    }
    let at = Math.max(0, n - best);
    for (let i = at + 1; i < n; i++) if (score[i] > score[at]) at = i;
    const out = [];
    for (; at >= 0; at = from[at]) out.push(at / 100);
    return out.reverse();
  },
};
