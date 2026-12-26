// The path tracer itself, in WGSL. The Mac's graphics chip finds what a ray hits by itself; here the shader walks
// the trees of boxes that trace.js builds. Everything else is the Mac's program, step for step.

const COMMON = /* wgsl */`
const PI = 3.14159265358979;
fn hash(a: u32) -> u32 { var x = a; x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn ss(a: f32, b: f32, x: f32) -> f32 { let k = saturate((x - a) / (b - a)); return k * k * (3.0 - 2.0 * k); }

// Microfacets
fn lambda(v: vec3f, a: vec2f) -> f32 { return (-1.0 + sqrt(1.0 + (a.x * a.x * v.x * v.x + a.y * a.y * v.y * v.y) / max(1e-12, v.z * v.z))) * 0.5; }
// A facet as seen from v (Dupuy and Benyoub).
fn visibleNormal(v: vec3f, a: vec2f, u: vec2f) -> vec3f {
  let s = normalize(vec3f(a.x * v.x, a.y * v.y, v.z));
  let f = 2.0 * PI * u.x; let z = (1.0 - u.y) * (1.0 + s.z) - s.z; let r = sqrt(clamp(1.0 - z * z, 0.0, 1.0));
  let h = vec3f(r * cos(f), r * sin(f), z) + s;
  return normalize(vec3f(a.x * h.x, a.y * h.y, max(1e-6, h.z)));
}
fn dielectric(c: f32, eta: f32) -> f32 { // eta: from over into
  let s = eta * eta * max(0.0, 1.0 - c * c);
  if (s >= 1.0) { return 1.0; }
  let t = sqrt(1.0 - s); let a = (eta * c - t) / (eta * c + t); let b = (c - eta * t) / (c + eta * t);
  return 0.5 * (a * a + b * b);
}
struct Sums { light: vec4f, albedo: vec4f, normal: vec4f, place: vec4f, caught: vec4f, behind: vec4f, smoke: vec4f }
`;

/** What a rough surface gives back, measured once: 32 x 32 pairs for mirrors, then 32 x 32 twice for glass. */
export const ENERGY_SHADER = COMMON + /* wgsl */`
@group(0) @binding(0) var<storage, read_write> table: array<f32>;
@compute @workgroup_size(8, 8) fn measureEnergy(@builtin(global_invocation_id) at: vec3u) {
  let mu = max(0.001, f32(at.x) / 31.0); let rough = f32(at.y) / 31.0; let a = vec2f(max(0.001, rough * rough));
  let wo = vec3f(sqrt(1.0 - mu * mu), 0.0, mu);
  var sum = vec2f(0.0); var g = vec2f(0.0);
  let lo = lambda(wo, a);
  for (var i = 0u; i < 1024u; i++) {
    let u = vec2f((f32(i) + 0.5) / 1024.0, f32(reverseBits(i)) * 2.3283064365e-10);
    let h = visibleNormal(wo, a, u);
    let wi = reflect(-wo, h);
    let c = saturate(dot(wo, h));
    if (wi.z > 0.0) {
      let w = (1.0 + lo) / (1.0 + lo + lambda(wi, a)); let fc = pow(1.0 - c, 5.0);
      sum += vec2f((1.0 - fc) * w, fc * w);
    }
    for (var side = 0; side < 2; side++) {
      let eta = select(1.0 / 1.5, 1.5, side == 1); let F = dielectric(c, eta);
      var total = 0.0;
      if (wi.z > 0.0) { total += F * (1.0 + lo) / (1.0 + lo + lambda(wi, a)); }
      let r = refract(-wo, h, eta);
      if (dot(r, r) > 0.5 && r.z < 0.0) { total += (1.0 - F) * (1.0 + lo) / (1.0 + lo + lambda(r, a)); }
      g[side] += total;
    }
  }
  let k = at.y * 32u + at.x;
  table[k * 2u] = sum.x / 1024.0; table[k * 2u + 1u] = sum.y / 1024.0;
  table[2048u + k] = clamp(g.x / 1024.0, 0.2, 1.0);
  table[3072u + k] = clamp(g.y / 1024.0, 0.2, 1.0);
}
`;

/** The tracing program with just what a scene uses; what it has no use for is left out, which makes the rest quicker. */
export function TRACE_SHADER({ cloud, fog, sub, glass, pattern, catcher, pictures, clouds }) {
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
  return COMMON + /* wgsl */`
const HAS_CLOUD = ${!!cloud}; const HAS_FOG = ${!!fog}; const HAS_SUB = ${!!sub}; const HAS_GLASS = ${!!glass}; const HAS_PATTERN = ${!!pattern}; const HAS_CATCHER = ${!!catcher};
const CLEAR = 1u; const FLOOR = 2u; const GLASS = 4u;
struct Light {
  at: vec4f,    // and kind: panel, ball, sun, spot
  u: vec4f,     // half a side, or w: radius
  v: vec4f,     // half the other side
  way: vec4f,   // which way it faces, and 1 when the camera may see it
  glow: vec4f,  // radiance, and cosine of the sun's size
  pick: vec4f,  // chance to be picked, running sum, spot cosines
}
struct Volume {
  low: vec4f,   // and density multiplier
  span: vec4f,  // size in metres, and cell
  color: vec4f, // and fire strength
}
struct Params {
  eye: vec4f,      // place, and half the view's height at one metre (or in all, when flat)
  right: vec4f,    // and aperture radius
  up: vec4f,       // and focus distance
  forward: vec4f,  // and 1 when flat
  size: vec4u,     // width, height, first sample, samples here
  counts: vec4u,   // seed, lights, bounces, flags
  floor: vec4f,    // height, how far it reaches, material, unused
  fog: vec4f,      // density, reach, unused, unused
  fogColor: vec4f,
  env: vec4f,      // chance of picking the sky, width, height, and 1 for the first lot of samples
  backTop: vec4f,  // what the camera sees behind, when w is 1
  backBottom: vec4f,
  more: vec4u,     // volumes, rows from, rows to, where the tree over all things starts
  lights: array<Light, 32>,
  volumes: array<Volume, 4>,
}
struct Material {
  color: vec4f,   // and metal
  shine: vec4f,   // rough, coat, coat rough, glass
  bend: vec4f,    // ior, tint depth, film thickness in nm, one sided
  glow: vec4f,    // and sheen
  sheen: vec4f,   // colour, and how much is scattered below the surface
  sub: vec4f,     // depth, brush, pattern, pattern size
  color2: vec4f,  // and pattern strength
  bump: vec4f,    // kind, height, size, picture (or -1)
  extra: vec4f,   // picture repeats u and v, shadow only, unused
}
struct Instance {
  r0: vec4f, r1: vec4f, r2: vec4f, // world to object, a row each
  scale: vec4f,
  tint: vec4f,
  ids: vec4u,     // material, 1: has colours, where its tree starts, where its points start
}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> materials: array<Material>;
@group(0) @binding(2) var<storage, read> instances: array<Instance>;
@group(0) @binding(3) var<storage, read> tree: array<vec4u>;
@group(0) @binding(4) var<storage, read> points: array<f32>;   // eight for each point: normal, uv, colour
@group(0) @binding(5) var<storage, read> tables: array<f32>;   // energy, glass, then the sky's chances
@group(0) @binding(6) var<storage, read_write> sums: array<Sums>;
@group(0) @binding(7) var around: sampler;                      // repeats sideways, held at top and bottom
@group(0) @binding(8) var tiled: sampler;
@group(0) @binding(9) var skyMap: texture_2d<f32>;
${many(pictures, (i) => `@group(0) @binding(${10 + i}) var picture${i}: texture_2d<f32>;`)}
${many(clouds, (i) => `@group(0) @binding(${30 + i}) var cloud${i}: texture_3d<f32>;`)}

// Chance -----------------------------------------------------------------------------------------------------
fn scramble(a: u32, seed: u32) -> u32 {
  var x = reverseBits(a);
  x += seed; x ^= x * 0x6c50b47cu; x ^= x * 0xb82f1e52u; x ^= x * 0xc7afe638u; x ^= x * 0x8d22f6e6u;
  return reverseBits(x);
}
var<private> diceIndex: u32; var<private> diceSeed: u32; var<private> diceDim: u32;
// Pairs that fill the square evenly over the samples of a pixel (Owen-scrambled Sobol).
fn two() -> vec2f {
  let s = hash(diceSeed + diceDim * 0x9e3779b9u); diceDim++;
  let i = scramble(diceIndex, s);
  var x = reverseBits(i); var y = i;
  // The second Sobol sequence in five steps rather than thirty two.
  y ^= (y >> 16u) & 0x0000ffffu; y ^= (y >> 8u) & 0x00ff00ffu; y ^= (y >> 4u) & 0x0f0f0f0fu; y ^= (y >> 2u) & 0x33333333u; y ^= (y >> 1u) & 0x55555555u;
  y = reverseBits(y);
  x = scramble(x, hash(s ^ 0xa511e9b3u)); y = scramble(y, hash(s ^ 0x63d83595u));
  return min(vec2f(f32(x >> 8u), f32(y >> 8u)) * (1.0 / 16777216.0), vec2f(0.99999994));
}
fn one() -> f32 { return two().x; }

struct Frame { t: vec3f, b: vec3f }
fn frame(n: vec3f) -> Frame {
  let s = select(-1.0, 1.0, n.z >= 0.0); let a = -1.0 / (s + n.z); let c = n.x * n.y * a;
  return Frame(vec3f(1.0 + s * n.x * n.x * a, s * c, -s * n.x), vec3f(c, s + n.y * n.y * a, -n.y));
}
fn cosineDir(u: vec2f) -> vec3f { let r = sqrt(u.x); let f = 2.0 * PI * u.y; return vec3f(r * cos(f), r * sin(f), sqrt(max(0.0, 1.0 - u.x))); }
fn sphereDir(u: vec2f) -> vec3f { let z = 1.0 - 2.0 * u.x; let r = sqrt(max(0.0, 1.0 - z * z)); let f = 2.0 * PI * u.y; return vec3f(r * cos(f), r * sin(f), z); }
fn coneDir(axis: vec3f, cosMax: f32, u: vec2f) -> vec3f {
  let z = 1.0 - u.x * (1.0 - cosMax); let r = sqrt(max(0.0, 1.0 - z * z)); let f = 2.0 * PI * u.y;
  let q = frame(axis);
  return normalize(q.t * r * cos(f) + q.b * r * sin(f) + axis * z);
}
fn mis(a: f32, b: f32) -> f32 { let x = a * a; let y = b * b; return x / max(1e-20, x + y); }
fn finite(c: vec3f) -> bool { return all((bitcast<vec3u>(c) & vec3u(0x7f800000u)) != vec3u(0x7f800000u)); }

fn ggxD(h: vec3f, a: vec2f) -> f32 {
  let k = h.x * h.x / (a.x * a.x) + h.y * h.y / (a.y * a.y) + h.z * h.z;
  return 1.0 / max(1e-20, PI * a.x * a.y * k * k);
}
struct Cell { i: u32, j: u32, fx: f32, fy: f32 }
fn cellAt(mu: f32, rough: f32) -> Cell {
  let x = saturate(mu) * 31.0; let y = saturate(rough) * 31.0; let i = min(30u, u32(x)); let j = min(30u, u32(y));
  return Cell(i, j, x - f32(i), y - f32(j));
}
fn pair(k: u32) -> vec2f { return vec2f(tables[k * 2u], tables[k * 2u + 1u]); }
fn energyAt(mu: f32, rough: f32) -> vec2f {
  let c = cellAt(mu, rough); let k = c.j * 32u + c.i;
  return mix(mix(pair(k), pair(k + 1u), c.fx), mix(pair(k + 32u), pair(k + 33u), c.fx), c.fy);
}
fn glassAt(mu: f32, rough: f32, leaving: bool) -> f32 {
  let c = cellAt(mu, rough); let k = select(2048u, 3072u, leaving) + c.j * 32u + c.i;
  return mix(mix(tables[k], tables[k + 1u], c.fx), mix(tables[k + 32u], tables[k + 33u], c.fx), c.fy);
}

// The surface at a point, everything worked out.
struct Surface {
  color: vec3f, f0: vec3f, glow: vec3f, sheen: vec3f, t: vec3f, b: vec3f, n: vec3f,
  metal: f32, glass: f32, coat: f32, coatRough: f32, rough: f32, ior: f32, film: f32, depth: f32, sub: f32, subDepth: f32, sheenAmount: f32,
  alpha: vec2f,
}
// Interference in a film thinner than a hair: how much each colour is strengthened.
fn thinFilm(c: f32, thick: f32) -> vec3f {
  let inside = sqrt(max(0.0, 1.0 - (1.0 - c * c) / (1.35 * 1.35)));
  return 0.5 - 0.5 * cos(4.0 * PI * 1.35 * thick * inside / vec3f(650.0, 540.0, 450.0));
}
var<private> S: Surface;
fn most(v: vec3f) -> f32 { return max(v.x, max(v.y, v.z)); }
fn fresnelBase(c: f32) -> vec3f {
  if (most(S.f0) < 1e-6 && S.film <= 0.0) { return vec3f(0.0); }     // an index of 1 shines not at all
  var F = S.f0 + (1.0 - S.f0) * pow(saturate(1.0 - c), 5.0);
  if (S.film > 0.0) { F = mix(F * 0.25, saturate(F * 2.5 + 0.12), thinFilm(c, S.film)); }
  return F;
}
struct Lobes { coat: f32, spec: f32, diffuse: f32, comp: vec3f, kd: vec3f, coatPass: f32 }
fn lobes(wo: vec3f) -> Lobes {
  var l: Lobes;
  let mu = max(1e-4, wo.z);
  let e = energyAt(mu, S.rough);
  let whole = max(0.05, e.x + e.y);
  l.comp = 1.0 + S.f0 * (1.0 / whole - 1.0);
  var given = vec3f(0.0);
  if (most(S.f0) >= 1e-6) { given = (S.f0 * e.x + e.y) * l.comp; }
  if (S.film > 0.0) { given = mix(given, fresnelBase(mu), 0.8); }
  l.kd = S.color * (1.0 - S.metal) * saturate(1.0 - given);
  let ce = energyAt(mu, S.coatRough);
  let coatGiven = S.coat * saturate((0.04 * ce.x + ce.y) * (1.0 + 0.04 * (1.0 / max(0.05, ce.x + ce.y) - 1.0)));
  l.coatPass = 1.0 - coatGiven;
  let w0 = coatGiven; let w1 = luma(given) * l.coatPass; let w2 = luma(l.kd + S.sheen * S.sheenAmount) * l.coatPass;
  let sum = w0 + w1 + w2;
  if (sum <= 1e-6) { l.coat = 0.0; l.spec = 0.0; l.diffuse = 1.0; return l; }
  l.coat = w0 / sum; l.spec = w1 / sum; l.diffuse = w2 / sum;
  return l;
}
// f times the cosine, and the chance of having picked wi.
struct Shaded { f: vec3f, pdf: f32 }
fn shade(l: Lobes, wo: vec3f, wi: vec3f) -> Shaded {
  if (wi.z <= 0.0 || wo.z <= 0.0) { return Shaded(vec3f(0.0), 0.0); }
  let h = normalize(wo + wi);
  let oh = max(1e-4, dot(wo, h));
  let lo = lambda(wo, S.alpha); let li = lambda(wi, S.alpha);
  let D = ggxD(h, S.alpha);
  var f = l.coatPass * fresnelBase(oh) * l.comp * (D / ((1.0 + lo + li) * 4.0 * wo.z));
  var pdf = l.spec * D / ((1.0 + lo) * 4.0 * wo.z);
  if (S.coat > 0.0) {
    let ca = vec2f(max(0.001, S.coatRough * S.coatRough));
    let cd = ggxD(h, ca); let cl = lambda(wo, ca); let ci = lambda(wi, ca);
    let F = 0.04 + 0.96 * pow(max(0.0, 1.0 - oh), 5.0);
    f += vec3f(S.coat * F * (1.0 + 0.04 * 0.5) * cd / ((1.0 + cl + ci) * 4.0 * wo.z));
    pdf += l.coat * cd / ((1.0 + cl) * 4.0 * wo.z);
  }
  var kd = l.kd;
  if (S.sheenAmount > 0.0) { let q = max(0.0, 1.0 - wo.z); kd = mix(kd, S.sheen, saturate(S.sheenAmount * q * q + S.sheenAmount * 0.15)); }
  // What goes below the surface is followed there, not answered here.
  f += l.coatPass * kd * ((1.0 - S.sub) * wi.z / PI);
  pdf += l.diffuse * (1.0 - S.sub) * wi.z / PI;
  return Shaded(f, pdf);
}

// Patterns ----------------------------------------------------------------------------------------------------
fn vhash(c: vec3i) -> f32 { return f32(hash(bitcast<u32>(c.x * 374761393 + c.y * 668265263 + c.z * 1440662683))) / 4294967296.0; }
fn vnoise(p: vec3f) -> f32 {
  let f = floor(p); let t = p - f; let u = t * t * (3.0 - 2.0 * t); let c = vec3i(f);
  return mix(mix(mix(vhash(c), vhash(c + vec3i(1, 0, 0)), u.x), mix(vhash(c + vec3i(0, 1, 0)), vhash(c + vec3i(1, 1, 0)), u.x), u.y),
             mix(mix(vhash(c + vec3i(0, 0, 1)), vhash(c + vec3i(1, 0, 1)), u.x), mix(vhash(c + vec3i(0, 1, 1)), vhash(c + vec3i(1, 1, 1)), u.x), u.y), u.z);
}
fn fbm(at: vec3f) -> f32 { var p = at; var s = 0.0; var k = 0.5; for (var i = 0; i < 4; i++) { s += vnoise(p) * k; p = p * 2.03 + vec3f(1.7, 9.2, 4.1); k *= 0.5; } return s / 0.9375; }
fn checks(p: vec3f) -> f32 { let c = floor(p + 0.001); return abs(c.x + c.y + c.z) % 2.0; }
fn scratches(p: vec3f) -> f32 {
  var m = 0.0;
  for (var i = 0; i < 3; i++) {
    let a = normalize(vec3f(vhash(vec3i(i, 1, 2)) - 0.5, vhash(vec3i(i, 3, 4)) - 0.5, vhash(vec3i(i, 5, 6)) - 0.5)); let r = frame(a);
    let q = vec3f(dot(p, r.t) * 5.0, dot(p, r.b) * 5.0, dot(p, a) * 0.25);
    m = max(m, ss(0.78, 0.86, vnoise(q + f32(i) * 17.0)));
  }
  return m;
}
// How much of the second colour stands at p: checker, stripes, noise, wood, marble, scratches, dots.
fn patternAt(kind: i32, p: vec3f) -> f32 {
  switch (kind) {
    case 1: { return checks(p); }
    case 2: { return ss(-0.15, 0.15, sin(p.x * PI)); }
    case 3: { return ss(0.3, 0.7, fbm(p)); }
    case 4: {
      // Boards side by side, each with rings of its own and its own tone.
      let plank = floor(p.z / 1.1); let across = p.z - (plank + 0.5) * 1.1; let odd = vhash(vec3i(i32(plank), 3, 7));
      if (abs(across) > 0.541) { return 1.0; }
      let along = p.x + odd * 23.0;
      let q = vec2f(p.y + 0.55 + odd * 0.5, across + (vhash(vec3i(i32(plank), 5, 11)) - 0.5) * 0.7);
      let r = length(q) * 6.0 + fbm(vec3f(along * 0.45, q * 2.2)) * 2.6;
      let g = fract(r); let ring = ss(0.3, 0.92, g) * (1.0 - ss(0.92, 1.0, g));
      return saturate(ring * 0.65 + (vnoise(vec3f(along * 1.6, q * 28.0)) - 0.5) * 0.4 + (odd - 0.5) * 0.4 + 0.12);
    }
    case 5: {
      let w = fbm(p * 0.9) * 6.0 + p.x * 1.3 + p.y * 0.7; let v = saturate(1.0 - abs(sin(w))); let v2 = saturate(1.0 - abs(sin(w * 2.3 + fbm(p * 2.5) * 5.0)));
      let there = ss(0.3, 0.75, fbm(p * 0.8 + 5.0));
      return saturate(pow(v, 9.0) * there * 0.8 + pow(v2, 16.0) * 0.25 + ss(0.4, 0.85, fbm(p * 2.0)) * 0.3);
    }
    case 6: { return scratches(p); }
    case 7: { return ss(0.34, 0.3, length(fract(p) - 0.5)); }
    default: { return 0.0; }
  }
}
// Heights for bumps: noise, brushed, scratches, checker, hammered, ripples.
fn heightAt(kind: i32, p: vec3f) -> f32 {
  switch (kind) {
    case 1: { return fbm(p); }
    case 2: { return vnoise(vec3f(p.x * 0.6, p.y * 40.0, p.z * 40.0)) * 0.3; }
    case 3: { return -scratches(p) * 0.3; }
    case 4: { return checks(p); }
    case 5: {
      let f = floor(p); let t = p - f; var d = 8.0;
      for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { for (var z = -1; z <= 1; z++) {
        let c = vec3i(f) + vec3i(x, y, z); let o = vec3f(f32(x), f32(y), f32(z)) + vec3f(vhash(c), vhash(c + 17), vhash(c + 31)) - t; d = min(d, dot(o, o));
      } } }
      return min(1.0, d * 1.4);
    }
    case 6: { return vnoise(p) * 0.7 + vnoise(p * 2.7 + 9.0) * 0.3; }
    default: { return 0.0; }
  }
}
fn pictureAt(i: i32, uv: vec2f) -> vec3f {
  let q = vec2f(uv.x, 1.0 - uv.y);
  switch (i) {
${many(pictures, (i) => `    case ${i}: { return textureSampleLevel(picture${i}, tiled, q, 0.0).xyz; }`)}
    default: { return vec3f(0.0); }
  }
}
// The sky -------------------------------------------------------------------------------------------------------
fn skyUV(d: vec3f) -> vec2f { return vec2f(atan2(d.x, -d.z) / (2.0 * PI) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / PI); }
fn skyAt(d: vec3f) -> vec3f { return textureSampleLevel(skyMap, around, skyUV(d), 0.0).xyz; }
const MARGINAL = 4096u;
fn skyPdf(d: vec3f) -> f32 {
  let w = u32(P.env.y); let h = u32(P.env.z);
  let uv = saturate(skyUV(d));
  let x = min(w - 1u, u32(uv.x * f32(w))); let y = min(h - 1u, u32(uv.y * f32(h)));
  let row = tables[MARGINAL + y + 1u] - tables[MARGINAL + y];
  let c = MARGINAL + h + 1u + y * (w + 1u) + x;
  let here = tables[c + 1u] - tables[c];
  let st = sqrt(max(1e-8, 1.0 - d.y * d.y));
  return row * here * f32(w) * f32(h) / (2.0 * PI * PI * st);
}
fn find(c: u32, n: u32, u: f32) -> u32 {
  var lo = 0u; var hi = n - 1u;
  while (lo < hi) { let mid = (lo + hi + 1u) / 2u; if (tables[c + mid] <= u) { lo = mid; } else { hi = mid - 1u; } }
  return lo;
}
fn skySample(u: vec2f) -> vec3f {
  let w = u32(P.env.y); let h = u32(P.env.z);
  let y = find(MARGINAL, h, u.y);
  let fy = (u.y - tables[MARGINAL + y]) / max(1e-9, tables[MARGINAL + y + 1u] - tables[MARGINAL + y]);
  let c = MARGINAL + h + 1u + y * (w + 1u);
  let x = find(c, w, u.x);
  let fx = (u.x - tables[c + x]) / max(1e-9, tables[c + x + 1u] - tables[c + x]);
  let phi = ((f32(x) + saturate(fx)) / f32(w) - 0.5) * 2.0 * PI; let th = (f32(y) + saturate(fy)) / f32(h) * PI;
  return vec3f(sin(th) * sin(phi), cos(th), -sin(th) * cos(phi));
}

// Rays ----------------------------------------------------------------------------------------------------------
struct Hit { t: f32, kind: i32, instance: u32, primitive: u32, bary: vec2f }   // kind: 0 nothing, 1 shape, 2 floor
fn close(p: vec3f) -> f32 { return 1e-5 + 2e-5 * max(abs(p.x), max(abs(p.y), abs(p.z))); }
fn over(d: vec3f) -> vec3f { return 1.0 / select(d, vec3f(1e-20), abs(d) < vec3f(1e-20)); }
fn entered(lo: vec3f, hi: vec3f, o: vec3f, inv: vec3f, tmax: f32) -> f32 {
  let a = (lo - o) * inv; let b = (hi - o) * inv; let n = min(a, b); let f = max(a, b);
  let t0 = max(0.0, max(n.x, max(n.y, n.z))); let t1 = min(tmax, min(f.x, min(f.y, f.z)) * 1.0000005);
  return select(1e30, t0, t0 <= t1);
}
// A branch is one word: the top bits say how many triangles (or that it is one thing) lie there, none for two more branches.
const LEAVE = 0xffffffffu;
fn cast_(o: vec3f, d: vec3f, tmax: f32, any_: bool) -> Hit {
  var h = Hit(tmax, 0, 0u, 0u, vec2f(0.0));
  var stack: array<u32, 72>; var sp = 0;
  let top = P.more.w; let invWorld = over(d);
  var ro = o; var rd = d; var inv = invWorld; var base = top; var here = 0u; var within = false; var e = 0u;
  loop {
    let n = e >> 28u; let at = base + (e & 0x0fffffffu);
    var pop = true;
    if (n == 0u) {
      let a = tree[at]; let b = tree[at + 1u]; let c = tree[at + 2u]; let f = tree[at + 3u];
      let t0 = entered(bitcast<vec3f>(a.xyz), bitcast<vec3f>(b.xyz), ro, inv, h.t); let t1 = entered(bitcast<vec3f>(c.xyz), bitcast<vec3f>(f.xyz), ro, inv, h.t);
      if (t0 < 1e30 || t1 < 1e30) {
        pop = false;
        if (t0 <= t1) { e = a.w; if (t1 < 1e30) { stack[sp] = c.w; sp++; } }
        else { e = c.w; if (t0 < 1e30) { stack[sp] = a.w; sp++; } }
      }
    } else if (!within) {
      here = e & 0x0fffffffu;
      let r0 = instances[here].r0; let r1 = instances[here].r1; let r2 = instances[here].r2;
      let p = vec4f(o, 1.0);
      ro = vec3f(dot(r0, p), dot(r1, p), dot(r2, p)); rd = vec3f(dot(r0.xyz, d), dot(r1.xyz, d), dot(r2.xyz, d)); inv = over(rd);
      base = instances[here].ids.z; within = true; stack[sp] = LEAVE; sp++; e = 0u; pop = false;
    } else {
      for (var k = 0u; k < n; k++) {
        let q = at + k * 3u; let v0 = bitcast<vec3f>(tree[q].xyz); let e1 = bitcast<vec3f>(tree[q + 1u].xyz); let e2 = bitcast<vec3f>(tree[q + 2u].xyz);
        let pv = cross(rd, e2); let det = dot(e1, pv);
        if (det == 0.0) { continue; }
        let id = 1.0 / det; let tv = ro - v0; let u = dot(tv, pv) * id;
        if (u < 0.0 || u > 1.0) { continue; }
        let qv = cross(tv, e1); let v = dot(rd, qv) * id;
        if (v < 0.0 || u + v > 1.0) { continue; }
        let t = dot(e2, qv) * id;
        if (t > 0.0 && t < h.t) { h = Hit(t, 1, here, q, vec2f(u, v)); if (any_) { return h; } }
      }
    }
    if (pop) {
      if (sp == 0) { break; }
      sp--; e = stack[sp];
      if (e == LEAVE) { ro = o; rd = d; inv = invWorld; base = top; within = false; if (sp == 0) { break; } sp--; e = stack[sp]; }
    }
  }
  return h;
}
// How much of the floor is still there: the far floor thins away into the sky, so there is no hard line.
fn floorLeft(at: vec3f) -> f32 { return 1.0 - ss(P.floor.y * 0.3, P.floor.y, length(at.xz - P.eye.xz)); }
fn closest(o: vec3f, d: vec3f, tmax: f32, floorChance: f32) -> Hit {
  var h = cast_(o, d, tmax, false);
  if ((P.counts.w & FLOOR) != 0u && d.y < -1e-6 && o.y > P.floor.x) {
    let t = (P.floor.x - o.y) / d.y;
    if (t < h.t && floorChance < floorLeft(o + d * t)) { h.t = t; h.kind = 2; }
  }
  return h;
}
// How much light gets through between a point and a distance along d, and whether it passed glass.
struct Seen { v: vec3f, glassy: bool }
fn visible(from_: vec3f, d: vec3f, far: f32) -> Seen {
  var o = from_; var tmax = far;
  var r = Seen(vec3f(1.0), false);
  let clear = HAS_GLASS && (P.counts.w & GLASS) != 0u;
  for (var i = 0; i < 8; i++) {
    let got = cast_(o, d, tmax, !clear);
    if (got.kind == 0) { break; }
    if (!clear) { r.v = vec3f(0.0); return r; }
    let m = instances[got.instance].ids.x; let glass = materials[m].shine.w;
    if (glass <= 0.0) { r.v = vec3f(0.0); return r; }
    r.v *= glass * mix(vec3f(1.0), materials[m].color.xyz * instances[got.instance].tint.xyz, 0.5) * 0.95;
    r.glassy = true;
    let go = got.t + close(o + d * got.t);
    o += d * go; tmax -= go;
    if (tmax <= 0.0) { break; }
    if (i == 7) { r.v = vec3f(0.0); return r; }
  }
  if ((P.counts.w & FLOOR) != 0u && d.y < -1e-6 && o.y > P.floor.x && (P.floor.x - o.y) / d.y < tmax) { r.v = vec3f(0.0); }
  return r;
}

// Smoke, fire and fog ---------------------------------------------------------------------------------------------
fn cloudSample(i: u32, q: vec3f) -> vec2f {
  switch (i) {
${many(clouds, (i) => `    case ${i}u: { let n = vec3f(textureDimensions(cloud${i})); let e = saturate(q * n + 0.5) * saturate((1.0 - q) * n + 0.5); return textureSampleLevel(cloud${i}, around, clamp(q, 0.5 / n, 1.0 - 0.5 / n), 0.0).xy * (e.x * e.y * e.z); }`)}
    default: { return vec2f(0.0); }
  }
}
fn cloudPlace(i: u32, p: vec3f) -> vec3f { return (p - P.volumes[i].low.xyz) / P.volumes[i].span.xyz; }
fn holds(q: vec3f) -> bool { return all(q >= vec3f(0.0)) && all(q <= vec3f(1.0)); }
fn cloudAt(p: vec3f) -> vec2f {
  var sum = vec2f(0.0);
  for (var i = 0u; i < P.more.x; i++) {
    let q = cloudPlace(i, p);
    if (!holds(q)) { continue; }
    let v = cloudSample(i, q);
    sum += vec2f(v.x * P.volumes[i].low.w, v.y);
  }
  return sum;
}
fn cloudColor(p: vec3f) -> vec3f {
  for (var i = 0u; i < P.more.x; i++) { if (holds(cloudPlace(i, p))) { return P.volumes[i].color.xyz; } }
  return vec3f(0.8);
}
fn fire(heat: f32, p: vec3f) -> vec3f {
  var k = 0.0;
  for (var i = 0u; i < P.more.x; i++) { if (holds(cloudPlace(i, p))) { k = max(k, P.volumes[i].color.w); } }
  let h = max(0.0, heat);
  return k * vec3f(1.0, 0.08 + 0.45 * saturate(h - 0.2), 0.02 + 0.25 * saturate(h - 0.75)) * (h * h * h) * 14.0;
}
// The stretch of a ray that crosses any cloud: from, to, and the smallest cell.
fn cloudSpan(o: vec3f, d: vec3f, tmax: f32) -> vec3f {
  var span = vec3f(1e30, 0.0, 1e30);
  let inv = over(d);
  for (var i = 0u; i < P.more.x; i++) {
    let a = (P.volumes[i].low.xyz - o) * inv; let b = (P.volumes[i].low.xyz + P.volumes[i].span.xyz - o) * inv;
    let lo = min(a, b); let hi = max(a, b);
    let t0 = max(0.0, max(lo.x, max(lo.y, lo.z))); let t1 = min(tmax, min(hi.x, min(hi.y, hi.z)));
    if (t1 > t0) { span.x = min(span.x, t0); span.y = max(span.y, t1); span.z = min(span.z, P.volumes[i].span.w); }
  }
  return span;
}
fn cloudThrough(o: vec3f, d: vec3f, tmax: f32, jitter: f32) -> f32 {
  var depth = 0.0;
  if (HAS_CLOUD) {
    let s = cloudSpan(o, d, tmax);
    if (s.y > s.x) {
      let step = max(s.z * 1.5, (s.y - s.x) / 200.0);
      for (var t = s.x + step * jitter; t < s.y; t += step) { depth += cloudAt(o + d * t).x * step; if (depth > 8.0) { return 0.0; } }
    }
  }
  if (HAS_FOG && P.fog.x > 0.0) { depth += P.fog.x * min(tmax, P.fog.y); }
  return exp(-depth);
}

// Direct light ----------------------------------------------------------------------------------------------------
struct Lit { pdf: f32, t: f32, glow: vec3f }
fn lightPdf(i: u32, from_: vec3f, d: vec3f) -> Lit {
  let at = P.lights[i].at; let kind = i32(at.w); let way = P.lights[i].way.xyz; let gl = P.lights[i].glow; let lu = P.lights[i].u;
  var r = Lit(0.0, 1e30, gl.xyz);
  if (kind == 0) {
    let c = dot(d, way);
    if (c >= -1e-6) { return r; }                       // it shines from one side
    let k = dot(at.xyz - from_, way) / c;
    if (k <= 0.0) { return r; }
    let q = from_ + d * k - at.xyz; let lv = P.lights[i].v.xyz;
    let a = dot(q, lu.xyz) / dot(lu.xyz, lu.xyz); let b = dot(q, lv) / dot(lv, lv);
    if (abs(a) > 1.0 || abs(b) > 1.0) { return r; }
    // A soft edge, as a cloth in front of a lamp gives.
    r.glow *= ss(0.0, 0.12, 1.0 - abs(a)) * ss(0.0, 0.12, 1.0 - abs(b)) * 1.13;
    r.t = k;
    r.pdf = k * k / (4.0 * length(lu.xyz) * length(lv) * -c);
    return r;
  }
  if (kind == 2) {
    if (dot(d, way) < gl.w) { return r; }
    r.pdf = 1.0 / (2.0 * PI * max(1e-7, 1.0 - gl.w));
    return r;
  }
  let q = at.xyz - from_;
  let d2 = dot(q, q); let r2 = lu.w * lu.w;
  if (d2 <= r2) { return r; }
  let b = dot(q, d); let h = b * b - d2 + r2;
  if (b <= 0.0 || h < 0.0) { return r; }
  r.t = b - sqrt(h);
  if (kind == 3) { r.glow *= ss(P.lights[i].pick.w, P.lights[i].pick.z, dot(-d, way)); }
  let cm = sqrt(max(0.0, 1.0 - r2 / d2));
  r.pdf = 1.0 / (2.0 * PI * max(1e-7, 1.0 - cm));
  return r;
}
// One light or the sky, chosen by how much it gives.
struct Toward { d: vec3f, dist: f32, light: vec3f, pdf: f32 }
fn toward(from_: vec3f, pick: f32, u: vec2f) -> Toward {
  var r = Toward(vec3f(0.0, 1.0, 0.0), 1e30, vec3f(0.0), 0.0);
  if (pick < P.env.x) {
    r.d = skySample(u);
    r.pdf = P.env.x * skyPdf(r.d);
    r.light = skyAt(r.d);
    return r;
  }
  for (var i = 0u; i < P.counts.y; i++) {
    if (pick >= P.lights[i].pick.y && i + 1u < P.counts.y) { continue; }
    let at = P.lights[i].at; let kind = i32(at.w); let lu = P.lights[i].u;
    if (kind == 0) { r.d = normalize(at.xyz + lu.xyz * (u.x * 2.0 - 1.0) + P.lights[i].v.xyz * (u.y * 2.0 - 1.0) - from_); }
    else if (kind == 2) { r.d = coneDir(P.lights[i].way.xyz, P.lights[i].glow.w, u); }
    else { let q = at.xyz - from_; let d2 = dot(q, q); let r2 = lu.w * lu.w; if (d2 <= r2) { return r; } r.d = coneDir(normalize(q), sqrt(1.0 - r2 / d2), u); }
    let l = lightPdf(i, from_, r.d);
    r.dist = select(l.t * 0.999, 1e30, l.t >= 1e30); r.light = l.glow; r.pdf = l.pdf * P.lights[i].pick.x;
    return r;
  }
  return r;
}

// One path ----------------------------------------------------------------------------------------------------------
struct Sample { light: vec3f, alpha: f32, albedo: vec3f, normal: vec3f, place: vec3f, depth: f32, id: u32, caught: vec3f, behind: vec3f, smoke: bool }

fn backdrop(d: vec3f) -> vec3f {
  if (P.backTop.w > 0.0) { return mix(P.backBottom.xyz, P.backTop.xyz, ss(-0.25, 0.45, d.y)); }
  return skyAt(d);
}
fn bright(c: vec3f, indirect: bool) -> vec3f {
  if (!finite(c)) { return vec3f(0.0); }
  if (!indirect) { return c; }
  // Rare very bright paths would speckle the picture.
  let l = luma(c);
  return select(c, c * (8.0 / l), l > 8.0);
}
fn turned(i: u32, v: vec3f) -> vec3f { return vec3f(dot(instances[i].r0.xyz, v), dot(instances[i].r1.xyz, v), dot(instances[i].r2.xyz, v)); }
fn outward(i: u32, v: vec3f) -> vec3f { return normalize(instances[i].r0.xyz * v.x + instances[i].r1.xyz * v.y + instances[i].r2.xyz * v.z); }

fn surfaceAt(mi: u32, op: vec3f, uv: vec2f, tint: vec3f, nn: vec3f, shape: bool, it: u32, wop: vec3f) {
  let m = materials[mi];
  var n = nn;
  S.color = m.color.xyz * tint; S.metal = m.color.w; S.rough = m.shine.x; S.coat = m.shine.y; S.coatRough = m.shine.z; S.glass = m.shine.w;
  S.ior = m.bend.x; S.depth = m.bend.y; S.film = m.bend.z; S.glow = m.glow.xyz * tint; S.sheenAmount = m.glow.w; S.sheen = m.sheen.xyz; S.sub = m.sheen.w; S.subDepth = m.sub.x;
  let brush = m.sub.y; let kind = i32(m.sub.z);
  if (HAS_PATTERN && m.bump.w >= 0.0) { S.color *= pictureAt(i32(m.bump.w), uv * m.extra.xy); }
  if (HAS_PATTERN && kind > 0) {
    let k = patternAt(kind, op / m.sub.w) * m.color2.w;
    S.color = mix(S.color, m.color2.xyz * tint, k);
    if (kind == 6) { S.rough = mix(S.rough, 0.6, k); }
  }
  // Brushing runs round the object's upright axis.
  var axis = vec3f(0.0, 1.0, 0.0);
  if (shape) { axis = normalize(instances[it].r1.xyz); }
  let along = cross(axis, n);
  var f = frame(n);
  if (dot(along, along) > 1e-4 && brush > 0.0) { f.t = normalize(along); f.b = cross(n, f.t); }
  if (brush > 0.0) { S.rough = clamp(S.rough + (vnoise(vec3f(op.x * 3.0, op.y * 900.0, op.z * 3.0)) - 0.5) * 0.12 * brush, 0.02, 1.0); }
  let bk = i32(m.bump.x);
  if (HAS_PATTERN && bk > 0) {
    // The slope of a field of heights, felt in the two directions of the surface.
    let size = m.bump.z; let e = size * 0.05;
    var to = f.t * e; var bo = f.b * e;
    if (shape) { to = turned(it, to) * instances[it].scale.xyz; bo = turned(it, bo) * instances[it].scale.xyz; }
    let h0 = heightAt(bk, op / size); let ht = heightAt(bk, (op + to) / size); let hb = heightAt(bk, (op + bo) / size);
    let bent = normalize(n - (f.t * (ht - h0) + f.b * (hb - h0)) * (m.bump.y / e) * size);
    if (dot(bent, wop) > 0.05) { n = bent; }
  }
  S.n = n; S.t = normalize(f.t - n * dot(f.t, n)); S.b = cross(n, S.t);
  let a = max(0.001, S.rough * S.rough);
  let aspect = sqrt(1.0 - 0.9 * brush);
  S.alpha = vec2f(min(1.0, a / aspect), max(0.001, a * aspect));
  let q = (S.ior - 1.0) / (S.ior + 1.0);
  S.f0 = mix(vec3f(q * q), S.color, S.metal);
}
fn normalOf(i: u32) -> vec3f { return vec3f(points[i], points[i + 1u], points[i + 2u]); }

fn trace(start: vec3f, way: vec3f) -> Sample {
  var o = start; var d = way;
  var out: Sample; out.albedo = vec3f(1.0); out.depth = 1e6;
  var thr = vec3f(1.0); var look = vec3f(1.0);
  let clear = (P.counts.w & CLEAR) != 0u;
  var direct = false;        // true once direct light was sampled at the last rough point
  var passed = false;        // and glass was crossed since
  var guided = false; var indirect = false;
  var lastPdf = 0.0;
  var medium = vec3f(-1.0);  // how fast light dies inside glass, or -1 outside
  var rough = 0;
  let bounces = i32(P.counts.z);
  for (var step = 0; step < bounces + 20; step++) {
    let first = step == 0;
    // For the camera the fade is worked out rather than rolled, so the horizon has no grain.
    var chance = 0.0;
    if (!first) { chance = one(); }
    let h = closest(o, d, 1e30, chance);
    // Lamps stand in the air: whatever passes through one takes its light.
    for (var i = 0u; i < P.counts.y; i++) {
      if (first && P.lights[i].way.w < 0.5) { continue; }
      let l = lightPdf(i, o, d);
      if (l.pdf <= 0.0) { continue; }
      if (i32(P.lights[i].at.w) == 2) { if (h.kind != 0) { continue; } } else if (l.t >= h.t) { continue; }
      if (direct && passed) { continue; }
      var w = 1.0;
      if (direct) { w = mis(lastPdf, l.pdf * P.lights[i].pick.x); }
      out.light += bright(thr * l.glow * w, indirect);
      if (first) { out.alpha = 1.0; }
    }
    // Fog is not left to chance: what gets through does, and the air in between is lit at one place in it.
    if (HAS_FOG && P.fog.x > 0.0) {
      let far = min(h.t, P.fog.y); let T = exp(-P.fog.x * far);
      let q = o + d * (-log(1.0 - one() * (1.0 - T)) / P.fog.x);
      let pick = one(); let u = two();
      let w = toward(q, pick, u);
      if (w.pdf > 0.0) {
        let s = visible(q, w.d, w.dist);
        if (any(s.v > vec3f(0.0))) {
          let v = s.v * cloudThrough(q, w.d, w.dist, one());
          let g = 0.3; let phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * dot(d, w.d), 1.5));
          out.light += bright(thr * P.fogColor.xyz * (1.0 - T) * w.light * v * phase / w.pdf, indirect);
        }
      }
      thr *= T;
    }
    // Scattering on the way there.
    if (HAS_CLOUD && P.more.x > 0u) {
      var scattered = false; var at = vec3f(0.0); var tone = vec3f(1.0);
      let s = cloudSpan(o, d, h.t);
      if (s.y > s.x) {
        let want = -log(1.0 - one()); var depth = 0.0;
        let dt = max(s.z, (s.y - s.x) / 320.0);
        for (var t = s.x + dt * one(); t < s.y; t += dt) {
          let q = o + d * t;
          let c = cloudAt(q);
          if (c.y > 0.01) { out.light += bright(thr * fire(c.y, q) * exp(-depth) * dt, indirect); if (first) { out.alpha = max(out.alpha, saturate(c.y * 2.0)); } }
          depth += c.x * dt;
          if (depth >= want) { scattered = true; at = q; tone = cloudColor(q); break; }
        }
      }
      if (scattered) {
        if (first) { out.alpha = 1.0; out.smoke = true; }
        thr *= tone;
        // Mostly onward, as smoke scatters.
        let g = 0.25;
        let pick = one(); let u = two();
        let w = toward(at, pick, u);
        if (w.pdf > 0.0) {
          let phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * dot(d, w.d), 1.5));
          let s2 = visible(at, w.d, w.dist);
          if (any(s2.v > vec3f(0.0))) {
            let v = s2.v * cloudThrough(at, w.d, w.dist, one());
            out.light += bright(thr * w.light * v * phase / w.pdf * select(mis(w.pdf, phase), 1.0, s2.glassy), indirect);
          }
        }
        let v = two();
        let sq = (1.0 - g * g) / (1.0 - g + 2.0 * g * v.x); let c = (1.0 + g * g - sq * sq) / (2.0 * g); let sn = sqrt(max(0.0, 1.0 - c * c));
        let f = frame(d);
        let nd = normalize(d * c + f.t * sn * cos(2.0 * PI * v.y) + f.b * sn * sin(2.0 * PI * v.y));
        lastPdf = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5));
        o = at; d = nd; direct = true; passed = false; indirect = true; medium = vec3f(-1.0);
        rough++;
        if (rough > bounces) { break; }
        continue;
      }
    }
    if (h.kind == 0) {
      if (first) {
        out.behind = backdrop(d);
        if (!clear) { out.light += out.behind; out.alpha = 1.0; }
        break;
      }
      if (direct && passed) { break; }
      var pdf = 0.0;
      if (P.env.x > 0.0) { pdf = P.env.x * skyPdf(d); }
      var w = 1.0;
      if (direct && pdf > 0.0) { w = mis(lastPdf, pdf); }
      // A mirror or a window shows the sky the camera would have seen only when it is the backdrop's own.
      out.light += bright(thr * skyAt(d) * w, indirect);
      break;
    }
    let at = o + d * h.t;
    if (HAS_GLASS && medium.x >= 0.0) { thr *= exp(-medium * h.t); }

    // What was hit.
    let shape = h.kind == 1; let it = h.instance;
    var n = vec3f(0.0, 1.0, 0.0); var ng = n; var op = at; var tint = vec3f(1.0);
    var uv = at.xz;
    var material = u32(P.floor.z); var id = 1u;
    if (shape) {
      let ids = instances[it].ids;
      material = ids.x; id = 2u + it;
      let a = tree[h.primitive]; let b = tree[h.primitive + 1u]; let c = tree[h.primitive + 2u];
      let va = ids.w + a.w * 8u; let vb = ids.w + b.w * 8u; let vc = ids.w + c.w * 8u;
      let w = vec3f(1.0 - h.bary.x - h.bary.y, h.bary.x, h.bary.y);
      n = outward(it, normalOf(va) * w.x + normalOf(vb) * w.y + normalOf(vc) * w.z);
      ng = outward(it, cross(bitcast<vec3f>(b.xyz), bitcast<vec3f>(c.xyz)));
      if (dot(ng, n) < 0.0) { ng = -ng; }
      uv = vec2f(points[va + 3u], points[va + 4u]) * w.x + vec2f(points[vb + 3u], points[vb + 4u]) * w.y + vec2f(points[vc + 3u], points[vc + 4u]) * w.z;
      let p = vec4f(at, 1.0);
      op = vec3f(dot(instances[it].r0, p), dot(instances[it].r1, p), dot(instances[it].r2, p)) * instances[it].scale.xyz;
      tint = instances[it].tint.xyz;
      if ((ids.y & 1u) != 0u) { tint *= normalOf(va + 5u) * w.x + normalOf(vb + 5u) * w.y + normalOf(vc + 5u) * w.z; }
    }
    let inside = dot(ng, d) > 0.0;
    if (inside && materials[material].bend.w > 0.5) { o = at + d * close(at); continue; }
    if (inside) { n = -n; ng = -ng; }
    let wd = -d;
    if (dot(n, wd) <= 0.001) { n = normalize(n + wd * (0.002 - dot(n, wd))); }
    if (first && h.kind == 2) {
      let keep = floorLeft(at);
      out.behind = backdrop(d);
      if (!clear) { out.light += thr * out.behind * (1.0 - keep); }
      thr *= keep;
    }
    if (first) {
      out.alpha = 1.0;
      if (clear && h.kind == 2) { out.alpha = floorLeft(at); }
      out.id = id; out.depth = dot(at - P.eye.xyz, P.forward.xyz);
    }

    if (HAS_CATCHER && materials[material].extra.z > 0.5) {
      // Only its shadows are seen.
      if (first) {
        let pick = one(); let u = two();
        let w = toward(at, pick, u);
        let c = dot(n, w.d);
        out.caught = vec3f(0.0, 0.0, 1.0);
        if (w.pdf > 0.0 && c > 0.0) {
          let full = luma(w.light) * c / w.pdf;
          let s = visible(at + ng * close(at), w.d, w.dist);
          out.caught = vec3f(min(40.0, full * luma(s.v)), min(40.0, full), 1.0);
        }
        out.behind = backdrop(d); out.alpha = 0.0;
        break;
      }
      o = at + d * close(at); continue;
    }
    surfaceAt(material, op, uv, tint, n, shape, it, wd);
    if (any(S.glow > vec3f(0.0))) { out.light += bright(thr * S.glow, indirect); }

    // Glass, chosen as often as the surface is glass.
    if (HAS_GLASS && S.glass > 0.0) { if (one() < S.glass) {
      let lo = vec3f(dot(wd, S.t), dot(wd, S.b), max(1e-4, dot(wd, S.n)));
      var h2 = vec3f(0.0, 0.0, 1.0);
      if (S.rough >= 0.02) { h2 = visibleNormal(lo, S.alpha, two()); }
      let eta = select(1.0 / S.ior, S.ior, inside); let c = saturate(dot(lo, h2));
      let F = dielectric(c, eta);
      var F3 = vec3f(F);
      if (S.film > 0.0) { F3 = saturate(F * 0.3 + thinFilm(c, S.film) * 0.22); }
      let likely = luma(F3);
      var li: vec3f;
      let through = one() >= likely;
      if (!through) { li = reflect(-lo, h2); thr *= F3 / max(1e-4, likely); if (li.z <= 0.0) { break; } }
      else {
        li = refract(-lo, h2, eta);
        if (dot(li, li) < 0.5 || li.z >= 0.0) { break; }
        thr *= (1.0 - F3) / max(1e-4, 1.0 - likely);
        passed = true;
      }
      if (S.rough >= 0.02) { let ll = lambda(lo, S.alpha); thr *= min(1.0, (1.0 + ll) / (1.0 + ll + lambda(li, S.alpha))) / glassAt(lo.z, S.rough, inside); }
      let nd = normalize(S.t * li.x + S.b * li.y + S.n * li.z);
      if (through) {
        if (inside) { medium = vec3f(-1.0); }
        else { medium = -log(clamp(S.color, vec3f(0.001), vec3f(1.0))) / max(1e-4, S.depth); }
      }
      o = at + ng * select(-close(at), close(at), dot(nd, ng) > 0.0); d = nd;
      continue;
    } }
    let wo = vec3f(dot(wd, S.t), dot(wd, S.b), max(1e-4, dot(wd, S.n)));
    let l = lobes(wo);
    let mirror = S.rough < 0.12 && (S.metal > 0.5 || l.diffuse < 0.05);
    if (!guided) {
      if (!mirror || rough > 0) {
        var c = S.color;
        if (S.metal < 0.5) { c = mix(S.color, vec3f(1.0), S.coat * 0.04); }
        out.albedo = look * clamp(c + S.glow, vec3f(0.02), vec3f(1.0)); out.normal = S.n; out.place = at; guided = true;
      } else { look *= clamp(S.color, vec3f(0.05), vec3f(1.0)); }
    }
    let origin = at + ng * close(at);
    // Light asked for directly.
    {
      let pick = one(); let u = two();
      let w = toward(origin, pick, u);
      if (w.pdf > 0.0 && dot(w.d, ng) > 0.0) {
        let f = shade(l, wo, vec3f(dot(w.d, S.t), dot(w.d, S.b), dot(w.d, S.n)));
        if (f.pdf > 0.0 && any(f.f > vec3f(0.0))) {
          let s = visible(origin, w.d, w.dist);
          if (any(s.v > vec3f(0.0))) {
            var v = s.v;
            if (HAS_CLOUD || HAS_FOG) { v *= cloudThrough(origin, w.d, w.dist, one()); }
            out.light += bright(thr * f.f * w.light * v / w.pdf * select(mis(w.pdf, f.pdf), 1.0, s.glassy), indirect);
          }
        }
      }
    }
    // On to the next.
    let which = one(); let u = two();
    var wi: vec3f;
    if (which < l.coat) { wi = reflect(-wo, visibleNormal(wo, vec2f(max(0.001, S.coatRough * S.coatRough)), u)); }
    else if (which < l.coat + l.spec) { wi = reflect(-wo, visibleNormal(wo, S.alpha, u)); }
    else {
      if (HAS_SUB && S.sub > 0.0) { if (one() < S.sub) {
        // Into the body, scattered about until it comes out again.
        thr *= l.coatPass * l.kd / max(1e-4, l.diffuse) / max(S.color, vec3f(0.02));
        let alb = 1.0 - (1.0 - saturate(S.color)) * (1.0 - saturate(S.color));
        let f = frame(-ng);
        let c = cosineDir(u); var nd = normalize(f.t * c.x + f.b * c.y - ng * c.z);
        var q = at - ng * close(at);
        var came = false;
        var outN = ng;
        for (var k = 0; k < 40; k++) {
          let t2 = -log(1.0 - one()) * S.subDepth;
          let e = closest(q, nd, t2, 1.0);
          if (e.kind == 1) {
            let vs = instances[e.instance].ids.w;
            outN = outward(e.instance, normalOf(vs + tree[e.primitive].w * 8u) + normalOf(vs + tree[e.primitive + 1u].w * 8u) + normalOf(vs + tree[e.primitive + 2u].w * 8u));
            if (dot(outN, nd) < 0.0) { outN = -outN; }
            q += nd * e.t; q += outN * close(q);
            came = true; break;
          }
          q += nd * t2;
          thr *= alb;
          nd = sphereDir(two());
          if (k > 4) { let keep = min(1.0, most(thr)); if (one() > keep) { break; } thr /= max(1e-4, keep); }
        }
        if (!came) { break; }
        let pick = one(); let u2 = two();
        let w = toward(q, pick, u2);
        let cw = dot(w.d, outN);
        if (w.pdf > 0.0 && cw > 0.0) {
          let s = visible(q, w.d, w.dist);
          out.light += bright(thr * w.light * s.v * (cw / PI) / w.pdf * select(mis(w.pdf, cw / PI), 1.0, s.glassy), indirect);
        }
        let f2 = frame(outN);
        let c2 = cosineDir(two());
        d = normalize(f2.t * c2.x + f2.b * c2.y + outN * c2.z); o = q;
        lastPdf = c2.z / PI; direct = true; passed = false; indirect = true;
        rough++;
        if (rough > bounces) { break; }
        continue;
      } }
      wi = cosineDir(u);
    }
    let f = shade(l, wo, wi);
    if (f.pdf <= 1e-7) { break; }
    thr *= f.f / f.pdf;
    let nd = normalize(S.t * wi.x + S.b * wi.y + S.n * wi.z);
    if (dot(nd, ng) <= 0.0) { break; }
    o = origin; d = nd; lastPdf = f.pdf; direct = true; passed = false; medium = vec3f(-1.0);
    if (!mirror) { indirect = true; }
    rough++;
    if (rough > bounces) { break; }
    if (rough > 2 || step > 6) {
      let keep = min(1.0, most(thr));
      if (one() > keep) { break; }
      thr /= max(1e-4, keep);
    }
  }
  if (!guided) { out.albedo = vec3f(1.0); }
  return out;
}
fn tent(x: f32) -> f32 { return select(1.0 - sqrt(max(0.0, 2.0 - 2.0 * x)), sqrt(2.0 * x) - 1.0, x < 0.5); }

@compute @workgroup_size(8, 8) fn traceRays(@builtin(global_invocation_id) at: vec3u) {
  let px = vec2u(at.x, at.y + P.more.y);
  if (px.x >= P.size.x || px.y >= P.more.z) { return; }
  let index = px.y * P.size.x + px.x;
  var s = sums[index];
  for (var k = 0u; k < P.size.w; k++) {
    diceIndex = P.size.z + k; diceSeed = hash(index * 0x9e3779b9u + P.counts.x); diceDim = 0u;
    let j = two();
    // A tent over the pixel: smooth edges without blur.
    let t = vec2f(tent(j.x), tent(j.y));
    let q = (vec2f(px) + 0.5 + t * 0.7 - vec2f(P.size.xy) * 0.5) / (f32(P.size.y) * 0.5);
    var o = P.eye.xyz; var d = P.forward.xyz;
    let aside = (P.right.xyz * q.x - P.up.xyz * q.y) * P.eye.w;
    if (P.forward.w > 0.5) { o += aside; }
    else {
      d += aside;
      if (P.right.w > 0.0) {
        let u = two();
        let r = sqrt(u.x) * P.right.w; let f = 2.0 * PI * u.y;
        let focal = o + d * P.up.w;
        o += P.right.xyz * (r * cos(f)) + P.up.xyz * (r * sin(f));
        d = focal - o;
      }
      d = normalize(d);
    }
    let r = trace(o, d);
    let named = P.env.w > 0.5 && k == 0u;
    if (named) { s.behind.w = f32(r.id); }
    // What smoke sends is kept apart: it is as smooth as smoke, whatever stands behind it.
    if (r.smoke) { s.smoke += vec4f(r.light, 1.0); continue; }
    s.light += vec4f(r.light, r.alpha);
    let l = luma(r.light / max(r.albedo, vec3f(0.02)));
    s.albedo += vec4f(r.albedo, min(l, 1e4));
    s.normal += vec4f(r.normal, min(l * l, 1e8));
    s.place += vec4f(r.place, r.depth);
    s.caught += vec4f(r.caught, 0.0);
    if (r.caught.z > 0.0) { s.behind += vec4f(r.behind, 0.0); }
  }
  sums[index] = s;
}
`;
}

/** Cleaning the noise and making the picture: `resolve`, `smoothOut`, `smoothSmoke`, `finishPicture`. */
export const CLEAN_SHADER = COMMON + /* wgsl */`
struct Guide { normal: vec4f, place: vec4f, albedo: vec4f }
struct Finish {
  size: vec4u,       // width, height, samples, flags: 1 clear, 2 film look
  look: vec4f,       // exposure, angle of a pixel, how far apart the neighbours are asked, unused
}
@group(0) @binding(0) var<uniform> F: Finish;
@group(0) @binding(1) var<storage, read> sums: array<Sums>;
@group(0) @binding(2) var<storage, read> source: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> dest: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> guides: array<Guide>;
@group(0) @binding(5) var<storage, read_write> smoke: array<vec4f>;

@compute @workgroup_size(8, 8) fn resolve(@builtin(global_invocation_id) at: vec3u) {
  if (any(at.xy >= F.size.xy)) { return; }
  let i = at.y * F.size.x + at.x;
  let s = sums[i]; let samples = f32(F.size.z);
  // The surfaces are judged by the rays that reached them.
  let n = max(1.0, samples - s.smoke.w);
  smoke[i] = s.smoke / samples;
  let albedo = s.albedo.xyz / n;
  let light = s.light.xyz / n / max(albedo, vec3f(0.02));
  let mean = s.albedo.w / n;
  let variance = max(0.0, s.normal.w / n - mean * mean) / max(1.0, n - 1.0);
  dest[i] = vec4f(light, variance);
  guides[i] = Guide(vec4f(s.normal.xyz / n, s.behind.w), vec4f(s.place / n), vec4f(albedo, s.light.w / n));
}
fn weight(i: i32) -> f32 { let k = abs(i); return select(select(0.0625, 0.25, k == 1), 0.375, k == 0); }

@compute @workgroup_size(8, 8) fn smoothOut(@builtin(global_invocation_id) at: vec3u) {
  if (any(at.xy >= F.size.xy)) { return; }
  let size = vec2i(F.size.xy); let p = vec2i(at.xy); let stride = i32(F.look.z);
  let i = p.y * size.x + p.x;
  let c = source[i];
  let g = guides[i];
  let nl = length(g.normal.xyz);
  if (nl < 0.5) { dest[i] = c; return; }
  let n = g.normal.xyz / nl;
  // The noise here, judged from the neighbours too.
  var v = 0.0; var vw = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = p + vec2i(x, y);
    if (any(q < vec2i(0)) || any(q >= size)) { continue; }
    let w = select(1.0, 2.0, x == 0) * select(1.0, 2.0, y == 0);
    v += source[q.y * size.x + q.x].w * w; vw += w;
  } }
  let dev = sqrt(v / vw); let l = luma(c.xyz);
  let foot = max(1e-5, g.place.w * F.look.y);
  var sum = vec3f(0.0); var weigh = 0.0; var vary = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = p + vec2i(x, y) * stride;
    if (any(q < vec2i(0)) || any(q >= size)) { continue; }
    let j = q.y * size.x + q.x;
    let c2 = source[j];
    var w = weight(x) * weight(y);
    if (x != 0 || y != 0) {
      let o = guides[j];
      let ol = length(o.normal.xyz);
      if (o.normal.w != g.normal.w || ol < 0.5) { continue; }
      w *= pow(saturate(dot(n, o.normal.xyz / ol)), 96.0);
      w *= exp(-abs(dot(n, o.place.xyz - g.place.xyz)) / (foot * 2.0));
      w *= exp(-abs(l - luma(c2.xyz)) / (3.0 * dev + 0.002));
      let da = o.albedo.xyz - g.albedo.xyz;
      w *= exp(-dot(da, da) * 12.0);
    }
    sum += c2.xyz * w; weigh += w; vary += c2.w * w * w;
  } }
  dest[i] = vec4f(sum / weigh, vary / (weigh * weigh));
}

// Smoke: how thick it is here and the light it sends, smoothed over what is about as thick.
@compute @workgroup_size(8, 8) fn smoothSmoke(@builtin(global_invocation_id) at: vec3u) {
  if (any(at.xy >= F.size.xy)) { return; }
  let size = vec2i(F.size.xy); let p = vec2i(at.xy); let stride = i32(F.look.z); let samples = f32(F.size.z);
  let c = source[p.y * size.x + p.x]; var sum = vec4f(0.0); var weigh = 0.0;
  let dev = sqrt(max(c.w * (1.0 - c.w), 1.0 / samples) / samples);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = p + vec2i(x, y) * stride;
    if (any(q < vec2i(0)) || any(q >= size)) { continue; }
    let o = source[q.y * size.x + q.x];
    let w = weight(x) * weight(y) * exp(-abs(o.w - c.w) / (4.0 * dev));
    sum += o * w; weigh += w;
  } }
  dest[p.y * size.x + p.x] = sum / weigh;
}

fn curve(given: vec3f, film: bool) -> vec3f {
  var c = given;
  if (film) {
    // Colours in the middle stay as written; bright ones roll off softly and pale towards white.
    let top = max(c.x, max(c.y, c.z));
    c = mix(c, vec3f(top), ss(2.0, 18.0, top) * 0.85);
    let above = max(c - 0.72, vec3f(0.0));
    c = min(c, vec3f(0.72)) + 0.28 * (1.0 - exp(-above / 0.28));
  }
  c = saturate(c);
  var s = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
  if (film) { s = mix(s, s * s * (3.0 - 2.0 * s), 0.12); }
  return s;
}

/** Red, green, blue and alpha, not multiplied. */
@compute @workgroup_size(8, 8) fn finishPicture(@builtin(global_invocation_id) at: vec3u) {
  if (any(at.xy >= F.size.xy)) { return; }
  let size = vec2i(F.size.xy); let p = vec2i(at.xy);
  let i = p.y * size.x + p.x;
  let clear = (F.size.w & 1u) != 0u;
  var alpha = guides[i].albedo.w;
  var c = source[i].xyz * guides[i].albedo.xyz;
  let s = sums[i]; let n = max(1.0, f32(F.size.z) - s.smoke.w);
  if (s.caught.z > 0.0) {
    // Shadows alone: how much light was kept from the catcher, averaged with the pixels round about.
    var lit = 0.0; var full = 0.0;
    for (var y = -4; y <= 4; y++) { for (var x = -4; x <= 4; x++) {
      let q = clamp(p + vec2i(x, y), vec2i(0), size - 1);
      let w = exp(-f32(x * x + y * y) / 8.0); let k = sums[q.y * size.x + q.x].caught;
      lit += k.x * w; full += k.y * w;
    } }
    var dark = 0.0;
    if (full > 1e-6) { dark = saturate(1.0 - lit / full); }
    if (clear) { alpha = saturate(alpha + s.caught.z / n * dark); }
    else { c += s.behind.xyz / n * (1.0 - dark); alpha = 1.0; }
  }
  let k = smoke[i];
  c = c * (1.0 - k.w) + k.xyz;
  alpha = alpha * (1.0 - k.w) + k.w;
  let a = select(1.0, alpha, clear);
  var straight = vec3f(0.0);
  if (a > 1e-4) { straight = c / a; }
  var shown = curve(straight * F.look.x, (F.size.w & 2u) != 0u);
  // A grain far below one step of 255 stops bands in soft gradients.
  let grain = (f32(hash(u32(i) * 2654435761u)) / 4294967296.0 - 0.5) / 255.0;
  shown = saturate(shown + grain * step(vec3f(0.002), shown) * step(shown, vec3f(0.998)));
  dest[i] = vec4f(shown, a);
}
`;
