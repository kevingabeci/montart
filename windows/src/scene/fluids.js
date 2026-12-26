// Fluids on grids: smoke and fire, flat ink, reaction and diffusion, and water. The Mac app runs these on its graphics chip.
// Here they are plain loops, since a script waits for a simulation's shape and cannot wait for a chip, and so that every PC
// gives the same answer. Each loop below is one of the Mac's kernels, with the same steps, sizes and numbers.
import { rounded } from './master.js';
import { EditError, Mesh, Simulation, Volume, flag, number, vector, words } from './parts.js';
import { Chance, Flat, Path3, Recording, add3, budget, clamp, count, cross3, len3, letterPoints, linearLight, list, mul3, pair, palette, place, secondsOf, seedOf, shareNormals, sub3, tint, unit3, within } from './sims.js';

const floats = (n) => new Float32Array(n);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;
// In the chip's own short numbers at every step: what is left of a large product after the point is different in long ones.
const fr = Math.fround, seat = (x) => { const a = fr(fr(x * fr(0.3183099)) + fr(0.1)); return fr(fr(a - Math.floor(a)) * 17); };
function hash(x, y, z) { const a = seat(x), b = seat(y), c = seat(z), r = fr(fr(fr(a * b) * c) * fr(fr(a + b) + c)); return r - Math.floor(r); }
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  let a = x - i, b = y - j, c = z - k;
  a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b); c = c * c * (3 - 2 * c);
  return mix(mix(mix(hash(i, j, k), hash(i + 1, j, k), a), mix(hash(i, j + 1, k), hash(i + 1, j + 1, k), a), b),
    mix(mix(hash(i, j, k + 1), hash(i + 1, j, k + 1), a), mix(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), a), b), c);
}
/** Evens out the pressure: twenty times there and back. The answer is in `p`. */
function settle(p, q, div, nx, ny, nz, open) {
  for (let i = 0; i < 20; i++) { jacobi(p, div, q, nx, ny, nz, open); jacobi(q, div, p, nx, ny, nz, open); }
}
function jacobi(p, div, out, nx, ny, nz, open) {
  const nxy = nx * ny, deep = nz > 1, by = 1 / (deep ? 6 : 4);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    const row = nx * (y + ny * z), end = row + nx - 1, down = y > 0 ? -nx : 0, up = y < ny - 1 ? nx : 0, back = z > 0 ? -nxy : 0, front = z < nz - 1 ? nxy : 0;
    // Over an open top there is no pressure.
    const lid = open && y === ny - 1 ? -1 : 1;
    if (deep) {
      out[row] = (p[row] + p[row + 1] + p[row + down] + lid * p[row + up] + p[row + back] + p[row + front] - div[row]) * by;
      if (lid > 0) for (let n = row + 1; n < end; n++) out[n] = (p[n - 1] + p[n + 1] + p[n + down] + p[n + up] + p[n + back] + p[n + front] - div[n]) * by;
      else for (let n = row + 1; n < end; n++) out[n] = (p[n - 1] + p[n + 1] + p[n + down] - p[n] + p[n + back] + p[n + front] - div[n]) * by;
      out[end] = (p[end - 1] + p[end] + p[end + down] + lid * p[end + up] + p[end + back] + p[end + front] - div[end]) * by;
    } else {
      out[row] = (p[row] + p[row + 1] + p[row + down] + p[row + up] - div[row]) * by;
      for (let n = row + 1; n < end; n++) out[n] = (p[n - 1] + p[n + 1] + p[n + down] + p[n + up] - div[n]) * by;
      out[end] = (p[end - 1] + p[end] + p[end + down] + p[end + up] - div[end]) * by;
    }
  }
}

// Smoke and fire ----------------------------------------------------------------------------------------

export class SmokeSim extends Simulation {
  constructor(a, fire) {
    super();
    /** Fire shines by its heat; smoke only rises by it. */
    this.burns = fire;
    const box = within(vector(a, 'size', fire ? [1.2, 2, 1.2] : [2, 3, 2]), 0.05, 200), res = count(a, 'res', 64, 8, 128), h = this.cell = Math.max(...box) / res;
    const size = this.size = box.map((x) => Math.max(4, rounded(x / h))), [nx, ny, nz] = size, nxy = nx * ny, cells = nxy * nz;
    const mid = place(a, 'at', [0, box[1] / 2, 0]), low = this.low = sub3(mid, mul3(size, h / 2)), seconds = secondsOf(a), dt = 1 / 30;
    budget(cells * seconds / dt, 3e8, 'res or seconds');
    let given = list(a, 'emitters', 16);
    if (!given.length) given = [{}];
    const emitters = given.map((e) => {
      const r = number(e, 'r', box[0] * (fire ? 0.14 : 0.12), 0.005, 100);
      return { path: new Path3(e, place(e, 'at', [mid[0], mid[1] - box[1] / 2 + r * 1.6, mid[2]])), r, from: number(e, 'from', 0), to: number(e, 'to', 1e9), amount: number(e, 'amount', fire ? 2 : 4, 0, 100),
        heat: number(e, 'heat', fire ? 1 : 0.6, 0, 10), vel: place(e, 'velocity', [0, fire ? 0.6 : 0.4, 0]), shake: number(e, 'shake', fire ? 1.2 : 1, 0, 20) };
    });
    const lift = number(a, 'buoyancy', fire ? 6 : 8, -50, 50) / h, weight = number(a, 'weight', 0.05, -10, 10) / h, swirl = number(a, 'swirl', 9, 0, 60), cool = number(a, 'cool', fire ? 2.2 : 0.6, 0, 60), fade = number(a, 'fade', fire ? 0.5 : 0.05, 0, 10), open = flag(a, 'open');
    let u = floats(cells), v = floats(cells), w = floats(cells), u2 = floats(cells), v2 = floats(cells), w2 = floats(cells), d = floats(cells), q = floats(cells), d2 = floats(cells), q2 = floats(cells), d3 = floats(cells), q3 = floats(cells);
    const cx = floats(cells), cy = floats(cells), cz = floats(cells), cl = floats(cells), div = floats(cells), p = floats(cells), p2 = floats(cells);
    // How much there should be is kept, so that carrying it round the grid neither loses nor makes any.
    let mass = 0;
    const total = (s) => { let sum = 0; for (let i = 0; i < cells; i++) sum += s[i]; return sum; };
    this.fields = () => ({ density: d.slice(), heat: q.slice() });
    this.kept = null;

    // Where a step back along the flow comes from: the cell and how far into it.
    let c000 = 0, c100 = 0, c010 = 0, c110 = 0, c001 = 0, c101 = 0, c011 = 0, c111 = 0, fx = 0, fy = 0, fz = 0;
    const look = (x, y, z) => {
      x = x < 0 ? 0 : x > nx - 1 ? nx - 1 : x; y = y < 0 ? 0 : y > ny - 1 ? ny - 1 : y; z = z < 0 ? 0 : z > nz - 1 ? nz - 1 : z;
      const i = x | 0, j = y | 0, k = z | 0, r = i < nx - 1 ? 1 : 0, t = j < ny - 1 ? nx : 0, f = k < nz - 1 ? nxy : 0;
      fx = x - i; fy = y - j; fz = z - k;
      c000 = i + nx * j + nxy * k; c100 = c000 + r; c010 = c000 + t; c110 = c010 + r; c001 = c000 + f; c101 = c001 + r; c011 = c001 + t; c111 = c011 + r;
    };
    const read = (s) => {
      const a = s[c000] + (s[c100] - s[c000]) * fx, b = s[c010] + (s[c110] - s[c010]) * fx, c = s[c001] + (s[c101] - s[c001]) * fx, e = s[c011] + (s[c111] - s[c011]) * fx, f = a + (b - a) * fy;
      return f + (c + (e - c) * fy - f) * fz;
    };
    /** Between the least and the most of the places it came from. */
    const held = (s, x) => {
      const a = s[c000], b = s[c100], c = s[c010], e = s[c110], f = s[c001], g = s[c101], h = s[c011], i = s[c111];
      return clamp(x, Math.min(a, b, c, e, f, g, h, i), Math.max(a, b, c, e, f, g, h, i));
    };
    this.take = new Recording({ seconds, dt, bytes: cells * 24, save: () => [[u, v, w, d, q, p].map((s) => s.slice()), mass], load: ([s, m]) => { [u, v, w, d, q, p].forEach((x, i) => x.set(s[i])); mass = m; },
      step: (k) => {
        const time = k * dt;
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) { look(x - u[n] * dt, y - v[n] * dt, z - w[n] * dt); u2[n] = read(u); v2[n] = read(v); w2[n] = read(w); }
        [u, v, w, u2, v2, w2] = [u2, v2, w2, u, v, w];
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
          const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0, e = z > 0 ? -nxy : 0, f = z < nz - 1 ? nxy : 0;
          for (let x = 0; x < nx; x++, n++) {
            const l = n - (x > 0 ? 1 : 0), r = n + (x < nx - 1 ? 1 : 0);
            const i = (w[n + t] - w[n + b] - v[n + f] + v[n + e]) * 0.5, j = (u[n + f] - u[n + e] - w[r] + w[l]) * 0.5, m = (v[r] - v[l] - u[n + t] + u[n + b]) * 0.5;
            cx[n] = i; cy[n] = j; cz[n] = m; cl[n] = Math.sqrt(i * i + j * j + m * m);
          }
        }
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
          const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0, e = z > 0 ? -nxy : 0, f = z < nz - 1 ? nxy : 0;
          for (let x = 0; x < nx; x++, n++) {
            // Swirls that the grid would smooth away are put back.
            const gx = cl[n + (x < nx - 1 ? 1 : 0)] - cl[n - (x > 0 ? 1 : 0)], gy = cl[n + t] - cl[n + b], gz = cl[n + f] - cl[n + e], l = Math.sqrt(gx * gx + gy * gy + gz * gz);
            if (l > 1e-5) { const s = swirl * dt / l; u[n] += (gy * cz[n] - gz * cy[n]) * s; v[n] += (gz * cx[n] - gx * cz[n]) * s; w[n] += (gx * cy[n] - gy * cx[n]) * s; }
            v[n] += (lift * q[n] - weight * d[n]) * dt;
          }
        }
        let made = 0;
        for (const e of emitters) {
          if (time < e.from || time >= e.to) continue;
          const at = mul3(sub3(e.path.at(time).at, low), 1 / h).map((x) => x - 0.5), r = Math.max(1, e.r / h), vel = mul3(e.vel, 1 / h), shake = e.shake / h, i = made++, reach = r * 1.3;
          const [x0, y0, z0] = at.map((x) => Math.max(0, Math.floor(x - reach))), [x1, y1, z1] = at.map((x, k) => Math.min(size[k] - 1, Math.ceil(x + reach)));
          for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const k = Math.hypot(x - at[0], y - at[1], z - at[2]) / r;
            if (k >= 1.3) continue;
            const n = x + nx * y + nxy * z, much = smooth(1.3, 0.5, k) * smooth(0.25, 0.75, noise(x * 0.35, y * 0.35 - time * 3, z * 0.35 + i * 9)) * 2, full = Math.min(1, much), s = much * shake;
            d[n] += e.amount * much * dt; q[n] = Math.max(q[n], e.heat * full);
            u[n] = mix(u[n], vel[0], full) + (noise(x * 0.3 + time * 4, y * 0.3 + time * 4, z * 0.3 + time * 4) - 0.5) * s;
            v[n] = mix(v[n], vel[1], full) + (noise(x * 0.3 + 31, y * 0.3 + 31, z * 0.3 + 31) - 0.5) * s;
            w[n] = mix(w[n], vel[2], full) + (noise(x * 0.3 - time * 4, y * 0.3 - time * 4, z * 0.3 - time * 4) - 0.5) * s;
          }
        }
        const cooler = Math.exp(-cool * dt);
        for (let n = 0; n < cells; n++) q[n] *= cooler;
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) {
          const l = x > 0 ? u[n - 1] : -u[n], r = x < nx - 1 ? u[n + 1] : -u[n], b = y > 0 ? v[n - nx] : -v[n], t = y < ny - 1 ? v[n + nx] : open ? v[n] : -v[n], e = z > 0 ? w[n - nxy] : -w[n], f = z < nz - 1 ? w[n + nxy] : -w[n];
          div[n] = (r - l + t - b + f - e) * 0.5;
        }
        settle(p, p2, div, nx, ny, nz, open);
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
          const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0, e = z > 0 ? -nxy : 0, f = z < nz - 1 ? nxy : 0, wallY = y === 0 || (y === ny - 1 && !open), wallZ = z === 0 || z === nz - 1;
          for (let x = 0; x < nx; x++, n++) {
            u[n] = x === 0 || x === nx - 1 ? 0 : u[n] - (p[n + 1] - p[n - 1]) * 0.5;
            v[n] = wallY ? 0 : v[n] - (p[n + t] - p[n + b]) * 0.5; w[n] = wallZ ? 0 : w[n] - (p[n + f] - p[n + e]) * 0.5;
          }
        }
        // What there is now, with what the emitters have just added.
        const added = total(d);
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) { look(x - u[n] * dt, y - v[n] * dt, z - w[n] * dt); d2[n] = read(d); q2[n] = read(q); }
        // Carry back again, and correct by half of the difference, but never past the neighbours it came from.
        for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) {
          look(x + u[n] * dt, y + v[n] * dt, z + w[n] * dt);
          const dd = d2[n] + 0.5 * (d[n] - read(d2)), qq = q2[n] + 0.5 * (q[n] - read(q2));
          look(x - u[n] * dt, y - v[n] * dt, z - w[n] * dt);
          d3[n] = held(d, dd); q3[n] = held(q, qq);
        }
        [d, q, d3, q3] = [d3, q3, d, q];
        mass = added * Math.exp(-fade * dt);
        const now = total(d);
        // Carrying on a grid loses a little each step: give it back, unless the top is open and it truly left.
        if (now > 1e-6) { const fix = open ? Math.exp(-fade * dt) : mass / now; for (let n = 0; n < cells; n++) d[n] *= fix; if (open) mass = now * fix; }
      } });
  }
  volume(t) {
    const { k, f } = this.take.place(t), near = f < 0.5 ? k : k + 1;
    if (this.kept?.near !== near) { this.take.go(near); const { density, heat } = this.fields(); this.kept = { near, v: new Volume(this.size, this.low, this.cell, density, heat) }; }
    return this.kept.v;
  }
}

// Flat pictures -----------------------------------------------------------------------------------------

/** Makes a small picture the size that is asked. `data` holds red, green, blue and alpha, not multiplied. */
class Print {
  constructor(w, h) { this.w = w; this.h = h; this.data = new Uint8ClampedArray(w * h * 4); }
  /** On a page the browser does it, on a canvas that is used again; elsewhere it is worked out here. */
  sized(size) {
    const { w, h, data } = this, W = clamp(rounded(size.width) || 0, 2, 8192), H = clamp(rounded(size.height) || 0, 2, 8192);
    if (typeof OffscreenCanvas !== 'undefined') {
      if (!this.small) { this.small = new OffscreenCanvas(w, h); this.s = this.small.getContext('2d'); }
      this.s.putImageData(new ImageData(data, w, h), 0, 0);
      if (!this.big || this.big.width !== W || this.big.height !== H) { this.big = new OffscreenCanvas(W, H); this.b = this.big.getContext('2d'); }
      const { b } = this;
      b.globalCompositeOperation = 'copy'; b.imageSmoothingEnabled = true; b.imageSmoothingQuality = 'high';
      b.drawImage(this.small, 0, 0, W, H);
      return this.big;
    }
    const out = new Uint8ClampedArray(W * H * 4), side = (n, m) => Array.from({ length: n }, (_, i) => { const x = clamp((i + 0.5) * m / n - 0.5, 0, m - 1), k = Math.min(m - 2, Math.trunc(x)); return [k, x - k]; }), xs = side(W, w), ys = side(H, h);
    for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) {
      const [i, a] = xs[x], [j, b] = ys[y], sum = [0, 0, 0, 0];
      for (const [n, k] of [[j * w + i, (1 - a) * (1 - b)], [j * w + i + 1, a * (1 - b)], [(j + 1) * w + i, (1 - a) * b], [(j + 1) * w + i + 1, a * b]]) { const s = k * data[n * 4 + 3]; sum[3] += s; for (let c = 0; c < 3; c++) sum[c] += data[n * 4 + c] * s; }
      if (sum[3] > 0) { for (let c = 0; c < 3; c++) out[o + c] = sum[c] / sum[3]; out[o + 3] = sum[3]; }
    }
    return { width: W, height: H, data: out };
  }
}
/** Rows and columns of a grid that is `nx` wide, for a film of this shape. */
const tall = (nx, flat) => Math.max(16, rounded(nx * flat.h / flat.w));

// Flat ink ----------------------------------------------------------------------------------------------

export class InkSim extends Simulation {
  constructor(a) {
    super();
    const flat = new Flat(a), nx = this.nx = count(a, 'res', 768, 64, 1920), ny = this.ny = tall(nx, flat), cells = nx * ny, dt = 1 / 30;
    if (ny > 2160) throw new EditError('ink is too tall for that res: make res smaller');
    budget(cells * flat.seconds / dt, 1.5e9, 'res or seconds');
    const scale = nx / flat.w, colors = palette(a, ['#ff3d7f', '#2ad4ff', '#ffc23d', '#8c5cff']);
    const sources = list(a, 'sources', 16).map((e, i) => ({ path: new Path3(e, [...pair(e, 'at', [flat.w / 2, flat.h / 2]), 0]), r: number(e, 'r', 60, 2, 2000), color: tint(e?.color, colors[i % colors.length]),
      push: pair(e, 'push', [0, 0]), swirl: number(e, 'swirl', 0, -5000, 5000), from: number(e, 'from', 0), to: number(e, 'to', 1e9) }));
    // Three jets that circle the middle and fold into each other.
    if (!sources.length) for (let i = 0; i < 3; i++) {
      const keys = [];
      for (let t = 0; t <= flat.seconds + 0.25 && keys.length < 480; t += 0.25) {
        const q = i * 2.0944 + t * 0.9, rad = flat.h * (0.3 - 0.09 * Math.sin(t * 0.7 + i));
        keys.push([t, [flat.w / 2 + Math.cos(q) * rad * 1.45, flat.h / 2 + Math.sin(q) * rad]]);
      }
      sources.push({ path: new Path3({ keys }, [0, 0, 0]), r: flat.h * 0.045, color: colors[i % colors.length], push: [0, 0], swirl: i === 1 ? -260 : 260, from: 0, to: 1e9 });
    }
    const curl = number(a, 'curl', 18, 0, 100) * scale, thin = Math.exp(-number(a, 'fade', 0.08, 0, 10) * dt);
    // The dye is a color times how much, and how much: four numbers a cell.
    let u = floats(cells), v = floats(cells), u2 = floats(cells), v2 = floats(cells), s = floats(cells * 4), s2 = floats(cells * 4), s3 = floats(cells * 4);
    const w = floats(cells), div = floats(cells), p = floats(cells), p2 = floats(cells);
    this.dye = () => s;
    this.print = new Print(nx, ny);
    let c00 = 0, c10 = 0, c01 = 0, c11 = 0, fx = 0, fy = 0;
    const look = (x, y) => {
      x = x < 0 ? 0 : x > nx - 1 ? nx - 1 : x; y = y < 0 ? 0 : y > ny - 1 ? ny - 1 : y;
      const i = x | 0, j = y | 0;
      fx = x - i; fy = y - j; c00 = i + nx * j; c10 = c00 + (i < nx - 1 ? 1 : 0); c01 = c00 + (j < ny - 1 ? nx : 0); c11 = c01 + c10 - c00;
    };
    const read = (s) => { const a = s[c00] + (s[c10] - s[c00]) * fx, b = s[c01] + (s[c11] - s[c01]) * fx; return a + (b - a) * fy; };
    this.take = new Recording({ seconds: flat.seconds, dt, bytes: cells * 28, save: () => [u, v, s, p].map((x) => x.slice()), load: (was) => [u, v, s, p].forEach((x, i) => x.set(was[i])),
      step: (k) => {
        const time = k * dt;
        for (let y = 0, n = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) { look(x - u[n] * dt, y - v[n] * dt); u2[n] = read(u); v2[n] = read(v); }
        [u, v, u2, v2] = [u2, v2, u, v];
        for (let y = 0, n = 0; y < ny; y++) { const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0; for (let x = 0; x < nx; x++, n++) w[n] = (v[n + (x < nx - 1 ? 1 : 0)] - v[n - (x > 0 ? 1 : 0)] - u[n + t] + u[n + b]) * 0.5; }
        for (let y = 0, n = 0; y < ny; y++) {
          const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0;
          for (let x = 0; x < nx; x++, n++) {
            const gx = Math.abs(w[n + (x < nx - 1 ? 1 : 0)]) - Math.abs(w[n - (x > 0 ? 1 : 0)]), gy = Math.abs(w[n + t]) - Math.abs(w[n + b]), l = Math.sqrt(gx * gx + gy * gy);
            if (l > 1e-5) { const m = curl * dt * w[n] / l; u[n] += gy * m; v[n] -= gx * m; }
          }
        }
        let made = 0;
        for (const e of sources) {
          if (time < e.from || time >= e.to) continue;
          const at = e.path.at(time).at, next = e.path.at(time + dt).at, X = at[0] * scale, Y = at[1] * scale, r = Math.max(1, e.r * scale), i = made++, reach = r * 1.5;
          // A source that moves drags the ink with it, and jets back the way it came.
          const px = (e.push[0] - (next[0] - at[0]) / dt * 0.45) * scale, py = (e.push[1] - (next[1] - at[1]) / dt * 0.45) * scale, turn = e.swirl * scale / r;
          for (let y = Math.max(0, Math.floor(Y - reach)); y <= Math.min(ny - 1, Y + reach); y++) for (let x = Math.max(0, Math.floor(X - reach)); x <= Math.min(nx - 1, X + reach); x++) {
            const dx = x - X, dy = y - Y, k = Math.sqrt(dx * dx + dy * dy) / r;
            if (k >= 1.5) continue;
            const n = x + nx * y, o = n * 4, soft = Math.exp(-k * k * 2.2), add = soft * (0.35 + 1.3 * smooth(0.3, 0.7, noise(x * 3.2 / r, y * 3.2 / r, time * 2.5 + i * 7))) * e.color[3] * dt * 5, m = Math.min(1, soft * dt * 14);
            s[o] += e.color[0] * add; s[o + 1] += e.color[1] * add; s[o + 2] += e.color[2] * add; s[o + 3] += add;
            u[n] = mix(u[n], px - dy * turn, m); v[n] = mix(v[n], py + dx * turn, m);
          }
        }
        for (let o = 3; o < s.length; o += 4) if (s[o] > 2.2) { const m = 2.2 / s[o]; s[o - 3] *= m; s[o - 2] *= m; s[o - 1] *= m; s[o] *= m; }
        for (let y = 0, n = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) {
          const l = x > 0 ? u[n - 1] : -u[n], r = x < nx - 1 ? u[n + 1] : -u[n], b = y > 0 ? v[n - nx] : -v[n], t = y < ny - 1 ? v[n + nx] : -v[n];
          div[n] = (r - l + t - b) * 0.5;
        }
        settle(p, p2, div, nx, ny, 1, false);
        for (let y = 0, n = 0; y < ny; y++) { const wall = y === 0 || y === ny - 1; for (let x = 0; x < nx; x++, n++) { u[n] = x === 0 || x === nx - 1 ? 0 : u[n] - (p[n + 1] - p[n - 1]) * 0.5; v[n] = wall ? 0 : v[n] - (p[n + nx] - p[n - nx]) * 0.5; } }
        // Where no ink comes from there is none to carry, and most of the sheet is like that.
        for (let y = 0, n = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) {
          look(x - u[n] * dt, y - v[n] * dt);
          const a = c00 * 4, b = c10 * 4, c = c01 * 4, d = c11 * 4, o = n * 4;
          if (s[a + 3] === 0 && s[b + 3] === 0 && s[c + 3] === 0 && s[d + 3] === 0) { s2[o] = s2[o + 1] = s2[o + 2] = s2[o + 3] = 0; continue; }
          for (let j = 0; j < 4; j++) { const e = s[a + j] + (s[b + j] - s[a + j]) * fx, f = s[c + j] + (s[d + j] - s[c + j]) * fx; s2[o + j] = e + (f - e) * fy; }
        }
        for (let y = 0, n = 0; y < ny; y++) for (let x = 0; x < nx; x++, n++) {
          look(x - u[n] * dt, y - v[n] * dt);
          const a = c00 * 4, b = c10 * 4, c = c01 * 4, d = c11 * 4, o = n * 4;
          if (s[a + 3] === 0 && s[b + 3] === 0 && s[c + 3] === 0 && s[d + 3] === 0) { s3[o] = s3[o + 1] = s3[o + 2] = s3[o + 3] = 0; continue; }
          look(x + u[n] * dt, y + v[n] * dt);
          const e = c00 * 4, f = c10 * 4, g = c01 * 4, h = c11 * 4;
          for (let j = 0; j < 4; j++) {
            const i = s2[e + j] + (s2[f + j] - s2[e + j]) * fx, m = s2[g + j] + (s2[h + j] - s2[g + j]) * fx, r = s2[o + j] + 0.5 * (s[o + j] - i - (m - i) * fy), A = s[a + j], B = s[b + j], C = s[c + j], D = s[d + j];
            const lo = Math.min(A, B, C, D), hi = Math.max(A, B, C, D);
            s3[o + j] = (r < lo ? lo : r > hi ? hi : r) * thin;
          }
        }
        [s, s3] = [s3, s];
      } });
  }
  picture(t, size) {
    const { k, f } = this.take.place(t), { nx, ny, print } = this, { data } = print, L = unit3([-0.5, -0.65, 0.57]);
    this.take.go(f < 0.5 ? k : k + 1);
    const s = this.dye();
    data.fill(0);
    for (let y = 0, n = 0; y < ny; y++) {
      const b = Math.max(0, y - 2) * nx, t = Math.min(ny - 1, y + 2) * nx;
      for (let x = 0; x < nx; x++, n++) {
        const o = n * 4, m = s[o + 3], a = 1 - Math.exp(-m * 2.6);
        if (a < 0.001) continue;
        // Lit from the upper left as if the thickness were a height; thin edges glow, thick folds are deep.
        const mx = (s[(y * nx + Math.min(nx - 1, x + 2)) * 4 + 3] - s[(y * nx + Math.max(0, x - 2)) * 4 + 3]) * -2.2, my = (s[(t + x) * 4 + 3] - s[(b + x) * 4 + 3]) * -2.2;
        const light = Math.max(0, (mx * L[0] + my * L[1] + L[2]) / Math.sqrt(mx * mx + my * my + 1)), R = s[o] / m, G = s[o + 1] / m, B = s[o + 2] / m, grey = R * 0.3 + G * 0.6 + B * 0.1;
        const rich = 1 + 0.45 * smooth(0.2, 1.6, m), dim = 0.55 + 0.6 * light, edge = 0.25 * smooth(0.6, 0, m), shine = light ** 14 * 0.28 * a;
        for (let j = 0; j < 3; j++) { const c = clamp(mix(grey, j === 0 ? R : j === 1 ? G : B, rich), 0, 1); data[o + j] = (c * dim + c * c * edge + shine) * 255; }
        data[o + 3] = a * 255;
      }
    }
    return print.sized(size);
  }
}

// Reaction and diffusion --------------------------------------------------------------------------------

const LOOKS = { coral: [0.0545, 0.062], spots: [0.035, 0.065], worms: [0.046, 0.063], mitosis: [0.0367, 0.0649] };

export class ReactionSim extends Simulation {
  constructor(a) {
    super();
    const flat = new Flat(a), nx = this.nx = count(a, 'res', 480, 64, 1280), ny = this.ny = tall(nx, flat), cells = nx * ny, dt = 1 / 30, turns = Math.max(2, Math.trunc(rounded(24 * number(a, 'speed', 1, 0.05, 4)) / 2) * 2);
    if (ny > 1440) throw new EditError('reaction is too tall for that res: make res smaller');
    budget(cells * flat.seconds / dt * turns, 2.5e10, 'res, speed or seconds');
    const c = palette(a, ['#07121f', '#1f8f8a', '#f4e9c1']);
    this.colors = [c[0], c[Math.min(1, c.length - 1)], c.at(-1)]; this.clear = flag(a, 'clear', true);
    const look = words(a, 'look', 'coral');
    if (!Object.hasOwn(LOOKS, look)) throw new EditError("look is 'coral', 'spots', 'worms' or 'mitosis'");
    const [feed, kill] = LOOKS[look], u = floats(cells).fill(1), v = this.v = floats(cells), u2 = floats(cells), v2 = floats(cells), r = new Chance(seedOf(a));
    const seed = (x, y, rad) => {
      for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) if (dx * dx + dy * dy <= rad * rad) { const n = ((y + dy + ny * 4) % ny) * nx + (x + dx + nx * 4) % nx; u[n] = 0.5; v[n] = 0.25 + r.next() * 0.1; }
    };
    const word = words(a, 'word');
    if (!word) for (let i = count(a, 'spots', 18, 1, 400); i > 0; i--) { const x = Math.trunc(r.next() * nx), y = Math.trunc(r.next() * ny); seed(x, y, 3 + Math.trunc(r.next() * 4)); }
    else for (const p of letterPoints(word, ny * 0.42, 1600, seedOf(a), nx * 0.9)) seed(Math.trunc(nx / 2) + Math.trunc(p[0]), Math.trunc(ny / 2) - Math.trunc(p[1]), 2);
    this.print = new Print(nx, ny);
    this.take = new Recording({ seconds: flat.seconds, dt, bytes: cells * 8, save: () => [u.slice(), v.slice()], load: (s) => { u.set(s[0]); v.set(s[1]); },
      step: () => { for (let i = 0; i < turns; i += 2) { react(u, v, u2, v2, nx, ny, feed, kill); react(u2, v2, u, v, nx, ny, feed, kill); } } });
  }
  picture(t, size) {
    const { k, f } = this.take.place(t), { nx, ny, v, print, colors: [low, mid, high], clear } = this, { data } = print, L = unit3([-0.5, -0.6, 0.62]);
    this.take.go(f < 0.5 ? k : k + 1);
    for (let y = 0, n = 0; y < ny; y++) {
      const b = y > 0 ? -nx : 0, t = y < ny - 1 ? nx : 0;
      for (let x = 0; x < nx; x++, n++) {
        const o = n * 4, s = v[n], dx = (v[n + (x < nx - 1 ? 1 : 0)] - v[n - (x > 0 ? 1 : 0)]) * -9, dy = (v[n + t] - v[n + b]) * -9, light = Math.max(0, (dx * L[0] + dy * L[1] + L[2]) / Math.sqrt(dx * dx + dy * dy + 1));
        const k = smooth(0.08, 0.34, s), one = smooth(0, 0.6, k), two = smooth(0.55, 1, k), lit = 0.6 + 0.55 * light, shine = k > 0 ? light ** 22 * 0.4 * k : 0;
        for (let j = 0; j < 3; j++) data[o + j] = (mix(mix(low[j], mid[j], one), high[j], two) * lit + shine) * 255;
        data[o + 3] = clear ? smooth(0.04, 0.2, s) * 255 : 255;
      }
    }
    return print.sized(size);
  }
}
/** One turn. The sheet runs round at its edges. */
function react(u, v, U, V, nx, ny, feed, kill) {
  const loss = feed + kill;
  for (let y = 0; y < ny; y++) {
    const row = y * nx, up = (y > 0 ? y - 1 : ny - 1) * nx - row, down = (y < ny - 1 ? y + 1 : 0) * nx - row;
    for (let x = 0; x < nx; x++) {
      const n = row + x, l = x > 0 ? n - 1 : row + nx - 1, r = x < nx - 1 ? n + 1 : row, a = u[n], b = v[n], hit = a * b * b;
      const c = a + 0.2 * (u[l] + u[r] + u[n + up] + u[n + down]) + 0.05 * (u[l + up] + u[r + up] + u[l + down] + u[r + down]) - a - hit + feed * (1 - a);
      const d = b + 0.5 * (0.2 * (v[l] + v[r] + v[n + up] + v[n + down]) + 0.05 * (v[l + up] + v[r + up] + v[l + down] + v[r + down]) - b) + hit - loss * b;
      U[n] = c < 0 ? 0 : c > 1 ? 1 : c; V[n] = d < 0 ? 0 : d > 1 ? 1 : d;
    }
  }
}

// Water -------------------------------------------------------------------------------------------------

/** Numbers kept for each point: place, speed, how much it is squeezed, how the flow turns and stretches round it (nine), and when it is poured. */
const EACH = 17, SQUEEZE = 6, FLOW = 7, BORN = 16;

/** Water as many small points that meet on a grid; its skin is found again for each moment asked. */
export class WaterSim extends Simulation {
  constructor(a) {
    super();
    const box = within(vector(a, 'size', [1.6, 1.2, 1]), 0.05, 100), h = this.cell = Math.max(...box) / count(a, 'res', 32, 12, 64);
    // Three cells of wall on each side.
    const size = this.size = box.map((x) => rounded(x / h) + 6), [nx, ny, nz] = size, nxy = nx * ny, total = nxy * nz;
    const mid = place(a, 'at', [0, box[1] / 2, 0]), corner = sub3(mid, mul3(box, 0.5)), low = this.low = corner.map((x) => x - 2.5 * h);
    this.color = linearLight(tint(a.color, [0.35, 0.68, 0.9, 1]));
    const seconds = secondsOf(a), r = new Chance(seedOf(a)), made = [], pour = a.pour ?? null, most = 80_000;
    let blocks = list(a, 'blocks', 20);
    if (!blocks.length && pour === null) blocks = [{ at: [corner[0] + box[0] * 0.2, corner[1] + box[1] * 0.36, mid[2]], size: [box[0] * 0.4, box[1] * 0.72, box[2]] }];
    // Eight points to a cell.
    const gap = 0.5, inGrid = (p) => p.map((x, i) => clamp((x - low[i]) / h, 2.5, size[i] - 3.5));
    const drop = (p, v, born) => made.push(p[0], p[1], p[2], v[0], v[1], v[2], 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, born);
    for (const b of blocks) {
      const s = within(vector(b, 'size', mul3(box, 0.4)), h, box), at = place(b, 'at', mid), lo = inGrid(sub3(at, mul3(s, 0.5))), hi = inGrid(add3(at, mul3(s, 0.5))), m = lo.map((x, i) => Math.trunc(Math.fround((hi[i] - x) / gap)));
      if (Math.min(...m) < 1) continue;
      if (made.length / EACH + m[0] * m[1] * m[2] > most) throw new EditError('too much water: make res or the blocks smaller');
      for (let z = 0; z < m[2]; z++) for (let y = 0; y < m[1]; y++) for (let x = 0; x < m[0]; x++) drop([x, y, z].map((c, i) => lo[i] + (c + 0.5 + r.next(-0.15, 0.15)) * gap), [0, 0, 0], 0);
    }
    if (pour !== null) {
      const radius = number(pour, 'r', box[0] * 0.07, h, Math.max(h, box[0])), at = place(pour, 'at', [mid[0], corner[1] + box[1] * 0.85, mid[2]]), vel = place(pour, 'velocity', [0, -1, 0]), from = number(pour, 'from', 0, 0, seconds), to = number(pour, 'to', from + 2, from, seconds);
      const speed = Math.max(0.2, len3(vel)), along = mul3(vel, 1 / speed), side = Math.abs(along[1]) < 0.9 ? unit3(cross3(along, [0, 1, 0])) : [1, 0, 0], up = cross3(along, side);
      // Enough points each second to fill the pipe at this speed.
      const each = Math.PI * radius * radius * speed / (h * h * h) * 8, many = Math.trunc(each * (to - from));
      if (made.length / EACH + many > most) throw new EditError('too much water poured: make r, the time or res smaller');
      for (let i = 0; i < many; i++) {
        const rad = radius * Math.sqrt(r.next()), q = r.next(0, 6.2832), on = r.next(0, 0.5 * h);
        drop(inGrid(at.map((x, k) => x + side[k] * Math.cos(q) * rad + up[k] * Math.sin(q) * rad + along[k] * on)), mul3(vel, 1 / h), from + i / each);
      }
    }
    if (!made.length) throw new EditError('there is no water: give blocks or pour');
    const drops = this.drops = Float32Array.from(made), n = drops.length / EACH, gravity = number(a, 'gravity', 9.81, -50, 50);
    // Stiff enough that a column of this height is squeezed by only a few parts in a hundred.
    const sound = Math.max(6, Math.sqrt(Math.abs(gravity) * box[1] * 25)), frame = 1 / 60, subs = Math.max(1, Math.ceil(frame / (0.35 * h / (sound + 3))));
    budget(seconds / frame * subs * (n + Math.trunc(total / 4)), 6e8, 'res or seconds');
    const balls = list(a, 'balls', 8).map((b) => ({ path: new Path3(b, place(b, 'at', mid)), r: number(b, 'r', 0.15, 0.01, 20) })), dt = frame / subs;
    const tank = { size, dt, gravity: gravity / h, stiff: (sound / h) ** 2, viscosity: Math.min(number(a, 'viscosity', 0.02, 0, 2) * 0.1 / (h * h), 0.08 / dt), sums: new Int32Array(total * 4), grid: floats(total * 4) };
    this.take = new Recording({ seconds, dt: frame, bytes: drops.length * 4, save: () => drops.slice(), load: (s) => drops.set(s),
      step: (k) => {
        for (let sub = 0; sub < subs; sub++) {
          const t = k * frame + sub * dt, spheres = balls.map((b) => { const now = b.path.at(t).at, next = b.path.at(t + dt).at; return { at: mul3(sub3(now, low), 1 / h), r: b.r / h, v: mul3(sub3(next, now), 1 / dt / h) }; });
          tank.sums.fill(0);
          scatter(tank, drops, t); quiet(tank, spheres); gather(tank, drops, t);
        }
      } });
    this.kept = null;
  }
  /** Where each point is that has been poured, three numbers each. */
  now(t) {
    const { k, f } = this.take.place(t), { drops: d, low, cell } = this, on = this.take.dt * f, time = (k + f) * this.take.dt, out = [];
    this.take.go(k);
    for (let o = 0; o < d.length; o += EACH) if (d[o + BORN] <= time) out.push(low[0] + (d[o] + d[o + 3] * on) * cell, low[1] + (d[o + 1] + d[o + 4] * on) * cell, low[2] + (d[o + 2] + d[o + 5] * on) * cell);
    return out;
  }
  points(t) { const p = this.now(t), out = floats(p.length / 3 * 4); for (let i = 0, o = 0; i < p.length; i += 3, o += 4) { out[o] = p[i]; out[o + 1] = p[i + 1]; out[o + 2] = p[i + 2]; out[o + 3] = this.cell * 0.31; } return out; }
  mesh(t) {
    const k = rounded(Math.max(0, Number.isFinite(t) ? t : 0) * 600);
    if (this.kept?.k !== k) this.kept = { k, m: this.skin(this.now(t)) };
    return this.kept.m;
  }
  /** The surface round the points: how crowded each place is, then where that crosses the edge value,
   *  cube by cube, each cut into six tetrahedra. */
  skin(points) {
    const { cell, low } = this, step = cell * 0.6, [nx, ny, nz] = this.size.map((n) => Math.trunc(n * cell / step) + 2), nxy = nx * ny, total = nxy * nz, field = floats(total), reach = cell * 0.9, r = Math.ceil(reach / step), near = (step / reach) ** 2;
    for (let i = 0; i < points.length; i += 3) {
      const x = (points[i] - low[0]) / step, y = (points[i + 1] - low[1]) / step, z = (points[i + 2] - low[2]) / step, a = Math.trunc(x), b = Math.trunc(y), c = Math.trunc(z);
      const x0 = Math.max(0, a - r + 1), x1 = Math.min(nx - 1, a + r), y0 = Math.max(0, b - r + 1), y1 = Math.min(ny - 1, b + r), z1 = Math.min(nz - 1, c + r);
      for (let k = Math.max(0, c - r + 1); k <= z1; k++) for (let j = y0; j <= y1; j++) {
        const side = (k - z) * (k - z) + (j - y) * (j - y), row = nxy * k + nx * j;
        for (let l = x0; l <= x1; l++) { const w = 1 - (side + (l - x) * (l - x)) * near; if (w > 0) field[row + l] += w * w * w; }
      }
    }
    // How crowded the inside of still water is, at eight points to a cell; the skin is where it is a third of that.
    const iso = 8 / (cell * cell * cell) * reach * reach * reach * 1.0213 * 0.34;
    const corner = [0, 1, 1 + nx, nx, nxy, 1 + nxy, 1 + nx + nxy, nx + nxy], tets = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
    // Every edge of the six runs up along x, y and z or not at all: seven ways from each place.
    const made = new Int32Array(total * 7).fill(-1), ways = new Map([1, nx, 1 + nx, nxy, 1 + nxy, nx + nxy, 1 + nx + nxy].map((d, i) => [d, i])), p = [], triangles = [];
    const spot = (i) => [i % nx, Math.trunc(i / nx) % ny, Math.trunc(i / nxy)];
    const edge = (a, b) => {
      const lo = Math.min(a, b), hi = Math.max(a, b), key = lo * 7 + ways.get(hi - lo);
      if (made[key] >= 0) return made[key];
      const k = clamp((iso - field[lo]) / (field[hi] - field[lo]), 0.02, 0.98), x = spot(lo), y = spot(hi);
      made[key] = p.length / 3;
      for (let c = 0; c < 3; c++) p.push(low[c] + (x[c] + (y[c] - x[c]) * k) * step);
      return made[key];
    };
    const face = (a, b, c, way) => {
      const i = a * 3, j = b * 3, k = c * 3, ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2], vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
      if ((uy * vz - uz * vy) * way[0] + (uz * vx - ux * vz) * way[1] + (ux * vy - uy * vx) * way[2] >= 0) triangles.push(a, b, c); else triangles.push(a, c, b);
    };
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0, n = nxy * z + nx * y; x < nx - 1; x++, n++) {
      let above = 0;
      for (let c = 0; c < 8; c++) if (field[n + corner[c]] > iso) above++;
      if (above === 0 || above === 8) continue;
      for (const t of tets) {
        const inn = [], out = [], way = [0, 0, 0];
        for (const c of t) (field[n + corner[c]] > iso ? inn : out).push(n + corner[c]);
        if (!inn.length || !out.length) continue;
        for (const o of out) spot(o).forEach((v, c) => { way[c] += v / out.length; });
        for (const i of inn) spot(i).forEach((v, c) => { way[c] -= v / inn.length; });
        if (inn.length === 1) face(edge(inn[0], out[0]), edge(inn[0], out[1]), edge(inn[0], out[2]), way);
        else if (out.length === 1) face(edge(out[0], inn[0]), edge(out[0], inn[1]), edge(out[0], inn[2]), way);
        else { const a = edge(inn[0], out[0]), b = edge(inn[0], out[1]), c = edge(inn[1], out[1]), d = edge(inn[1], out[0]); face(a, b, c, way); face(a, c, d, way); }
      }
    }
    const q = Float32Array.from(p), n = q.length / 3;
    // Two passes of evening out, out and back, so the surface smooths without shrinking.
    for (const amount of [0.6, -0.62, 0.6, -0.62]) {
      const sum = new Float64Array(n * 3), many = new Uint32Array(n);
      for (let i = 0; i < triangles.length; i += 3) for (let k = 0; k < 3; k++) { const a = triangles[i + k], b = triangles[i + (k + 1) % 3] * 3, c = triangles[i + (k + 2) % 3] * 3; for (let x = 0; x < 3; x++) sum[a * 3 + x] += q[b + x] + q[c + x]; many[a] += 2; }
      for (let i = 0; i < n * 3; i++) { const m = many[(i / 3) | 0]; if (m > 0) q[i] += (sum[i] / m - q[i]) * amount; }
    }
    const uvs = floats(n * 2), colors = floats(n * 3);
    for (let i = 0; i < n; i++) { uvs[i * 2] = q[i * 3]; uvs[i * 2 + 1] = q[i * 3 + 2]; colors.set(this.color, i * 3); }
    return new Mesh({ positions: q, normals: shareNormals(q, triangles), uvs, triangles, colors });
  }
}

const FIXED = 65536;
/** Each point gives its motion to the 27 places round it, in whole parts of 65536 with the rest cut off, as the Mac does. That
 *  is so small a loss that it looks like nothing, but over a second it decides how high the water stands. */
function scatter({ size: [nx, ny], dt, stiff, viscosity, sums: G }, D, time) {
  const row = nx * 4, sheet = nx * ny * 4, thick = -viscosity * dt * 4;
  for (let o = 0; o < D.length; o += EACH) {
    if (D[o + BORN] > time) continue;
    const x = D[o], y = D[o + 1], z = D[o + 2], i = (x - 0.5) | 0, j = (y - 0.5) | 0, k = (z - 0.5) | 0, fx = x - i, fy = y - j, fz = z - k;
    const press = -dt * 4 * stiff * (D[o + SQUEEZE] - 1), a = D[o + FLOW], b = D[o + FLOW + 1], c = D[o + FLOW + 2], d = D[o + FLOW + 3], e = D[o + FLOW + 4], f = D[o + FLOW + 5], g = D[o + FLOW + 6], h = D[o + FLOW + 7], l = D[o + FLOW + 8];
    // How the speed differs from place to place: its own turning, the push of the pressure, and what sticks. By column.
    const axx = a + press + 2 * a * thick, axy = b + (b + d) * thick, axz = c + (c + g) * thick, ayx = d + (d + b) * thick, ayy = e + press + 2 * e * thick, ayz = f + (f + h) * thick, azx = g + (g + c) * thick, azy = h + (h + f) * thick, azz = l + press + 2 * l * thick;
    const wx0 = 0.5 * (1.5 - fx) * (1.5 - fx), wx1 = 0.75 - (fx - 1) * (fx - 1), wx2 = 0.5 * (fx - 0.5) * (fx - 0.5), wy0 = 0.5 * (1.5 - fy) * (1.5 - fy), wy1 = 0.75 - (fy - 1) * (fy - 1), wy2 = 0.5 * (fy - 0.5) * (fy - 0.5), wz0 = 0.5 * (1.5 - fz) * (1.5 - fz), wz1 = 0.75 - (fz - 1) * (fz - 1), wz2 = 0.5 * (fz - 0.5) * (fz - 0.5);
    let u0 = D[o + 3] - axx * fx - ayx * fy - azx * fz, v0 = D[o + 4] - axy * fx - ayy * fy - azy * fz, w0 = D[o + 5] - axz * fx - ayz * fy - azz * fz;
    const first = i * 4 + j * row + k * sheet;
    for (let r = 0; r < 3; r++, u0 += azx, v0 += azy, w0 += azz) {
      const wz = r === 0 ? wz0 : r === 1 ? wz1 : wz2;
      let u = u0, v = v0, w = w0;
      for (let s = 0; s < 3; s++, u += ayx, v += ayy, w += ayz) {
        const wy = wz * (s === 0 ? wy0 : s === 1 ? wy1 : wy2), n = first + r * sheet + s * row, p = wy * wx0, q = wy * wx1, t = wy * wx2;
        G[n] += p * u * FIXED | 0; G[n + 1] += p * v * FIXED | 0; G[n + 2] += p * w * FIXED | 0; G[n + 3] += p * FIXED | 0;
        G[n + 4] += q * (u + axx) * FIXED | 0; G[n + 5] += q * (v + axy) * FIXED | 0; G[n + 6] += q * (w + axz) * FIXED | 0; G[n + 7] += q * FIXED | 0;
        G[n + 8] += t * (u + 2 * axx) * FIXED | 0; G[n + 9] += t * (v + 2 * axy) * FIXED | 0; G[n + 10] += t * (w + 2 * axz) * FIXED | 0; G[n + 11] += t * FIXED | 0;
      }
    }
  }
}
/** What was given becomes a speed, which weight pulls down and the walls and balls hold back. */
function quiet({ size: [nx, ny, nz], dt, gravity, sums, grid: G }, balls) {
  for (let z = 0, n = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, n += 4) {
    const m = sums[n + 3];
    if (!(m > 0)) { G[n] = G[n + 1] = G[n + 2] = G[n + 3] = 0; continue; }
    let u = sums[n] / m, v = sums[n + 1] / m - gravity * dt, w = sums[n + 2] / m;
    if ((x < 3 && u < 0) || (x > nx - 4 && u > 0)) u = 0;
    if ((y < 3 && v < 0) || (y > ny - 4 && v > 0)) v = 0;
    if ((z < 3 && w < 0) || (z > nz - 4 && w > 0)) w = 0;
    for (const b of balls) {
      const dx = x - b.at[0], dy = y - b.at[1], dz = z - b.at[2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (!(l < b.r && l > 1e-3)) continue;
      const into = ((u - b.v[0]) * dx + (v - b.v[1]) * dy + (w - b.v[2]) * dz) / l;
      if (into < 0) { u -= dx / l * into; v -= dy / l * into; w -= dz / l * into; }
    }
    G[n] = u; G[n + 1] = v; G[n + 2] = w; G[n + 3] = m / FIXED;
  }
}
/** Each point takes its new motion from the places round it, and moves. */
function gather({ size: [nx, ny, nz], dt, grid: G }, D, time) {
  const row = nx * 4, sheet = nx * ny * 4;
  for (let o = 0; o < D.length; o += EACH) {
    if (D[o + BORN] > time) continue;
    const x = D[o], y = D[o + 1], z = D[o + 2], i = (x - 0.5) | 0, j = (y - 0.5) | 0, k = (z - 0.5) | 0, fx = x - i, fy = y - j, fz = z - k;
    const wx0 = 0.5 * (1.5 - fx) * (1.5 - fx), wx1 = 0.75 - (fx - 1) * (fx - 1), wx2 = 0.5 * (fx - 0.5) * (fx - 0.5), wy0 = 0.5 * (1.5 - fy) * (1.5 - fy), wy1 = 0.75 - (fy - 1) * (fy - 1), wy2 = 0.5 * (fy - 0.5) * (fy - 0.5), wz0 = 0.5 * (1.5 - fz) * (1.5 - fz), wz1 = 0.75 - (fz - 1) * (fz - 1), wz2 = 0.5 * (fz - 0.5) * (fz - 0.5);
    let rho = 0, u = 0, v = 0, w = 0, xu = 0, xv = 0, xw = 0, yu = 0, yv = 0, yw = 0, zu = 0, zv = 0, zw = 0;
    const first = i * 4 + j * row + k * sheet;
    for (let r = 0; r < 3; r++) {
      const wz = r === 0 ? wz0 : r === 1 ? wz1 : wz2, tz = r - fz;
      let su = 0, sv = 0, sw = 0;
      for (let s = 0; s < 3; s++) {
        const wy = wz * (s === 0 ? wy0 : s === 1 ? wy1 : wy2), ty = s - fy, n = first + r * sheet + s * row, p = wy * wx0, q = wy * wx1, t = wy * wx2;
        const pu = p * G[n], pv = p * G[n + 1], pw = p * G[n + 2], qu = q * G[n + 4], qv = q * G[n + 5], qw = q * G[n + 6], ru = t * G[n + 8], rv = t * G[n + 9], rw = t * G[n + 10], lu = pu + qu + ru, lv = pv + qv + rv, lw = pw + qw + rw;
        rho += p * G[n + 3] + q * G[n + 7] + t * G[n + 11];
        // Across x the three lie at 0, 1 and 2 less how far in it is.
        xu += qu + 2 * ru - lu * fx; xv += qv + 2 * rv - lv * fx; xw += qw + 2 * rw - lw * fx;
        yu += lu * ty; yv += lv * ty; yw += lw * ty; su += lu; sv += lv; sw += lw;
      }
      u += su; v += sv; w += sw; zu += su * tz; zv += sv * tz; zw += sw * tz;
    }
    let J = D[o + SQUEEZE] * (1 + dt * 4 * (xu + yv + zw));
    // Where they have crowded more than still water does, say so, or the sums drift and it slowly shrinks.
    if (rho > 8.6) J += (Math.min(J, 8.6 / rho) - J) * 0.02;
    D[o] = clamp(x + u * dt, 1.5, nx - 2.5); D[o + 1] = clamp(y + v * dt, 1.5, ny - 2.5); D[o + 2] = clamp(z + w * dt, 1.5, nz - 2.5);
    D[o + 3] = u; D[o + 4] = v; D[o + 5] = w; D[o + SQUEEZE] = clamp(J, 0.6, 1.4);
    D[o + FLOW] = 4 * xu; D[o + FLOW + 1] = 4 * xv; D[o + FLOW + 2] = 4 * xw; D[o + FLOW + 3] = 4 * yu; D[o + FLOW + 4] = 4 * yv; D[o + FLOW + 5] = 4 * yw; D[o + FLOW + 6] = 4 * zu; D[o + FLOW + 7] = 4 * zv; D[o + FLOW + 8] = 4 * zw;
  }
}
