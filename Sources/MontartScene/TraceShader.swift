// The path tracer itself, in Metal: compiled when the app first needs it.

let TRACE_SHADER = #"""
#include <metal_stdlib>
using namespace metal;
using namespace metal::raytracing;

struct Params {
    float4 eye;        // place, and half the view's height at one metre (or in all, when flat)
    float4 right;      // and aperture radius
    float4 up;         // and focus distance
    float4 forward;    // and 1 when flat
    uint4 size;        // width, height, first sample, samples here
    uint4 counts;      // seed, lights, bounces, flags
    float4 floor;      // height, how far it reaches, material, unused
    float4 fog;        // density, reach, unused, unused
    float4 fogColor;
    float4 env;        // chance of picking the sky, width, height, and 1 for the first lot of samples
    float4 backTop;    // what the camera sees behind, when w is 1
    float4 backBottom;
    uint4 more;        // volumes, rows from, rows to, unused
};
constant uint CLEAR = 1, FLOOR = 2, GLASS = 4;
// What a scene has no use for is left out of its program, which makes the rest quicker.
constant bool HAS_CLOUD [[function_constant(0)]];
constant bool HAS_FOG [[function_constant(1)]];
constant bool HAS_SUB [[function_constant(2)]];
constant bool HAS_GLASS [[function_constant(3)]];
constant bool HAS_PATTERN [[function_constant(4)]];
constant bool HAS_CATCHER [[function_constant(5)]];

struct Material {
    float4 color;      // and metal
    float4 shine;      // rough, coat, coat rough, glass
    float4 bend;       // ior, tint depth, film thickness in nm, one sided
    float4 glow;       // and sheen
    float4 sheen;      // colour, and how much is scattered below the surface
    float4 sub;        // depth, brush, pattern, pattern size
    float4 color2;     // and pattern strength
    float4 bump;       // kind, height, size, picture (or -1)
    float4 extra;      // picture repeats u and v, shadow only, unused
};
struct Instance {
    float4 r0, r1, r2; // world to object, a row each
    float4 scale;
    float4 tint;
    device const packed_float3* positions;
    device const packed_float3* normals;
    device const float2* uvs;
    device const packed_float3* colors;
    device const uint* indices;
    uint material;
    uint flags;        // 1: has colours
};
struct Light {
    float4 at;         // and kind: panel, ball, sun, spot
    float4 u;          // half a side, or w: radius
    float4 v;          // half the other side
    float4 way;        // which way it faces, and 1 when the camera may see it
    float4 glow;       // radiance, and cosine of the sun's size
    float4 pick;       // chance to be picked, running sum, spot cosines
};
struct Volume {
    float4 low;        // and density multiplier
    float4 span;       // size in metres, and cell
    float4 color;      // and fire strength
};

struct Scene {
    constant Params& p;
    device const Material* materials;
    device const Instance* instances;
    device const Light* lights;
    device const float* marginal;
    device const float* conditional;
    device const float2* energy;      // 32 x 32: what a rough mirror gives back
    device const float* glassEnergy;  // 32 x 32 x 2
    constant Volume* volumes;
    instance_acceleration_structure world;
    texture2d<float> sky;
    array<texture2d<float>, 16> pictures;
    array<texture3d<float>, 4> clouds;
};

// Chance ---------------------------------------------------------------------------------------------------
static uint hash(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
static uint scramble(uint x, uint seed) {
    x = reverse_bits(x);
    x += seed; x ^= x * 0x6c50b47cu; x ^= x * 0xb82f1e52u; x ^= x * 0xc7afe638u; x ^= x * 0x8d22f6e6u;
    return reverse_bits(x);
}
struct Dice {
    uint index, seed, dim;
    // Pairs that fill the square evenly over the samples of a pixel (Owen-scrambled Sobol).
    float2 two() {
        uint s = hash(seed + dim * 0x9e3779b9u); dim++;
        uint i = scramble(index, s);
        uint x = reverse_bits(i), y = i;
        // The second Sobol sequence in five steps rather than thirty two.
        y ^= (y >> 16) & 0x0000ffffu; y ^= (y >> 8) & 0x00ff00ffu; y ^= (y >> 4) & 0x0f0f0f0fu; y ^= (y >> 2) & 0x33333333u; y ^= (y >> 1) & 0x55555555u;
        y = reverse_bits(y);
        x = scramble(x, hash(s ^ 0xa511e9b3u)); y = scramble(y, hash(s ^ 0x63d83595u));
        return min(float2(x >> 8, y >> 8) * (1.0f / 16777216.0f), 0.99999994f);
    }
    float one() { return two().x; }
};

static float luma(float3 c) { return dot(c, float3(0.2126, 0.7152, 0.0722)); }
static void frame(float3 n, thread float3& t, thread float3& b) {
    float s = n.z >= 0 ? 1.0 : -1.0, a = -1.0 / (s + n.z), c = n.x * n.y * a;
    t = float3(1 + s * n.x * n.x * a, s * c, -s * n.x); b = float3(c, s + n.y * n.y * a, -n.y);
}
static float3 cosineDir(float2 u) { float r = sqrt(u.x), f = 2 * M_PI_F * u.y; return float3(r * cos(f), r * sin(f), sqrt(max(0.0, 1 - u.x))); }
static float3 sphereDir(float2 u) { float z = 1 - 2 * u.x, r = sqrt(max(0.0, 1 - z * z)), f = 2 * M_PI_F * u.y; return float3(r * cos(f), r * sin(f), z); }
static float3 coneDir(float3 axis, float cosMax, float2 u) {
    float z = 1 - u.x * (1 - cosMax), r = sqrt(max(0.0, 1 - z * z)), f = 2 * M_PI_F * u.y;
    float3 t, b; frame(axis, t, b);
    return normalize(t * r * cos(f) + b * r * sin(f) + axis * z);
}
static float mis(float a, float b) { float x = a * a, y = b * b; return x / max(1e-20, x + y); }

// Microfacets ----------------------------------------------------------------------------------------------
static float ggxD(float3 h, float2 a) {
    float k = h.x * h.x / (a.x * a.x) + h.y * h.y / (a.y * a.y) + h.z * h.z;
    return 1 / max(1e-20, M_PI_F * a.x * a.y * k * k);
}
static float lambda(float3 v, float2 a) { return (-1 + sqrt(1 + (a.x * a.x * v.x * v.x + a.y * a.y * v.y * v.y) / max(1e-12, v.z * v.z))) * 0.5; }
// A facet as seen from v (Dupuy and Benyoub).
static float3 visibleNormal(float3 v, float2 a, float2 u) {
    float3 s = normalize(float3(a.x * v.x, a.y * v.y, v.z));
    float f = 2 * M_PI_F * u.x, z = (1 - u.y) * (1 + s.z) - s.z, r = sqrt(clamp(1 - z * z, 0.0, 1.0));
    float3 h = float3(r * cos(f), r * sin(f), z) + s;
    return normalize(float3(a.x * h.x, a.y * h.y, max(1e-6, h.z)));
}
static float dielectric(float c, float eta) { // eta: from over into
    float s = eta * eta * max(0.0, 1 - c * c);
    if (s >= 1) return 1;
    float t = sqrt(1 - s), a = (eta * c - t) / (eta * c + t), b = (c - eta * t) / (c + eta * t);
    return 0.5 * (a * a + b * b);
}
static float2 energyAt(device const float2* t, float mu, float rough) {
    float x = clamp(mu, 0.0, 1.0) * 31, y = clamp(rough, 0.0, 1.0) * 31;
    int i = min(30, int(x)), j = min(30, int(y)); float fx = x - i, fy = y - j;
    return mix(mix(t[j * 32 + i], t[j * 32 + i + 1], fx), mix(t[(j + 1) * 32 + i], t[(j + 1) * 32 + i + 1], fx), fy);
}
static float glassAt(device const float* t, float mu, float rough, bool leaving) {
    float x = clamp(mu, 0.0, 1.0) * 31, y = clamp(rough, 0.0, 1.0) * 31;
    int i = min(30, int(x)), j = min(30, int(y)); float fx = x - i, fy = y - j;
    device const float* b = t + (leaving ? 1024 : 0);
    return mix(mix(b[j * 32 + i], b[j * 32 + i + 1], fx), mix(b[(j + 1) * 32 + i], b[(j + 1) * 32 + i + 1], fx), fy);
}

// The surface at a point, everything worked out.
struct Surface {
    float3 color, f0, glow, sheen, t, b, n;
    float metal, glass, coat, coatRough, rough, ior, film, depth, sub, subDepth, sheenAmount;
    float2 alpha;
};
// Interference in a film thinner than a hair: how much each colour is strengthened.
static float3 thinFilm(float c, float thick) {
    float inside = sqrt(max(0.0, 1 - (1 - c * c) / (1.35 * 1.35)));
    float3 phase = 4 * M_PI_F * 1.35 * thick * inside / float3(650, 540, 450);
    return 0.5 - 0.5 * cos(phase);
}
static float3 fresnelBase(thread const Surface& s, float c) {
    if (max(s.f0.x, max(s.f0.y, s.f0.z)) < 1e-6 && s.film <= 0) return 0;     // an index of 1 shines not at all
    float3 F = s.f0 + (1 - s.f0) * pow(clamp(1 - c, 0.0, 1.0), 5.0);
    if (s.film > 0) F = mix(F * 0.25, saturate(F * 2.5 + 0.12), thinFilm(c, s.film));
    return F;
}

struct Lobes { float coat, spec, diffuse; float3 comp, kd; float coatPass; };
static Lobes lobes(thread const Scene& sc, thread const Surface& s, float3 wo) {
    Lobes l;
    float mu = max(1e-4, wo.z);
    float2 e = energyAt(sc.energy, mu, s.rough);
    float all = max(0.05, e.x + e.y);
    l.comp = 1 + s.f0 * (1 / all - 1);
    float3 given = max(s.f0.x, max(s.f0.y, s.f0.z)) < 1e-6 ? float3(0) : (s.f0 * e.x + e.y) * l.comp;
    if (s.film > 0) given = mix(given, fresnelBase(s, mu), 0.8);
    l.kd = s.color * (1 - s.metal) * saturate(1 - given);
    float2 ce = energyAt(sc.energy, mu, s.coatRough);
    float coatGiven = s.coat * saturate((0.04 * ce.x + ce.y) * (1 + 0.04 * (1 / max(0.05, ce.x + ce.y) - 1)));
    l.coatPass = 1 - coatGiven;
    float w0 = coatGiven, w1 = luma(given) * l.coatPass, w2 = luma(l.kd + s.sheen * s.sheenAmount) * l.coatPass;
    float sum = w0 + w1 + w2;
    if (sum <= 1e-6) { l.coat = 0; l.spec = 0; l.diffuse = 1; return l; }
    l.coat = w0 / sum; l.spec = w1 / sum; l.diffuse = w2 / sum;
    return l;
}
// f times the cosine, and the chance of having picked wi.
static float3 shade(thread const Scene& sc, thread const Surface& s, thread const Lobes& l, float3 wo, float3 wi, thread float& pdf) {
    pdf = 0;
    if (wi.z <= 0 || wo.z <= 0) return 0;
    float3 h = normalize(wo + wi), f = 0;
    float oh = max(1e-4, dot(wo, h));
    float lo = lambda(wo, s.alpha), li = lambda(wi, s.alpha);
    float D = ggxD(h, s.alpha);
    f += l.coatPass * fresnelBase(s, oh) * l.comp * (D / ((1 + lo + li) * 4 * wo.z));
    pdf += l.spec * D / ((1 + lo) * 4 * wo.z);
    if (s.coat > 0) {
        float2 ca = float2(max(0.001, s.coatRough * s.coatRough));
        float cd = ggxD(h, ca), cl = lambda(wo, ca), ci = lambda(wi, ca);
        float F = 0.04 + 0.96 * pow(1 - oh, 5.0);
        f += s.coat * F * (1 + 0.04 * 0.5) * cd / ((1 + cl + ci) * 4 * wo.z);
        pdf += l.coat * cd / ((1 + cl) * 4 * wo.z);
    }
    float3 kd = l.kd;
    if (s.sheenAmount > 0) kd = mix(kd, s.sheen, saturate(s.sheenAmount * pow(1 - wo.z, 2.0) + s.sheenAmount * 0.15));
    // What goes below the surface is followed there, not answered here.
    f += l.coatPass * kd * ((1 - s.sub) * wi.z / M_PI_F);
    pdf += l.diffuse * (1 - s.sub) * wi.z / M_PI_F;
    return f;
}

// Patterns --------------------------------------------------------------------------------------------------
static float vhash(int3 c) { return float(hash(uint(c.x * 374761393 + c.y * 668265263 + c.z * 1440662683))) / 4294967296.0; }
static float vnoise(float3 p) {
    float3 f = floor(p), t = p - f, u = t * t * (3 - 2 * t);
    int3 c = int3(f);
    return mix(mix(mix(vhash(c), vhash(c + int3(1, 0, 0)), u.x), mix(vhash(c + int3(0, 1, 0)), vhash(c + int3(1, 1, 0)), u.x), u.y),
               mix(mix(vhash(c + int3(0, 0, 1)), vhash(c + int3(1, 0, 1)), u.x), mix(vhash(c + int3(0, 1, 1)), vhash(c + int3(1, 1, 1)), u.x), u.y), u.z);
}
static float fbm(float3 p) { float s = 0, k = 0.5; for (int i = 0; i < 4; i++) { s += vnoise(p) * k; p = p * 2.03 + float3(1.7, 9.2, 4.1); k *= 0.5; } return s / 0.9375; }
// How much of the second colour stands at p: checker, stripes, noise, wood, marble, scratches, dots.
static float pattern(int kind, float3 p) {
    switch (kind) {
    case 1: { float3 c = floor(p + 0.001); return fmod(abs(c.x + c.y + c.z), 2.0); }
    case 2: return smoothstep(-0.15, 0.15, sin(p.x * M_PI_F));
    case 3: return smoothstep(0.3, 0.7, fbm(p));
    case 4: {
        // Boards side by side, each with rings of its own and its own tone.
        float plank = floor(p.z / 1.1), across = p.z - (plank + 0.5) * 1.1, odd = vhash(int3(int(plank), 3, 7));
        if (abs(across) > 0.541) return 1.0;
        float along = p.x + odd * 23;
        float2 q = float2(p.y + 0.55 + odd * 0.5, across + (vhash(int3(int(plank), 5, 11)) - 0.5) * 0.7);
        float r = length(q) * 6 + fbm(float3(along * 0.45, q * 2.2)) * 2.6;
        float g = fract(r), ring = smoothstep(0.3, 0.92, g) * (1 - smoothstep(0.92, 1.0, g));
        return saturate(ring * 0.65 + (vnoise(float3(along * 1.6, q * 28)) - 0.5) * 0.4 + (odd - 0.5) * 0.4 + 0.12);
    }
    case 5: { float w = fbm(p * 0.9) * 6 + p.x * 1.3 + p.y * 0.7; float v = 1 - abs(sin(w)); float v2 = 1 - abs(sin(w * 2.3 + fbm(p * 2.5) * 5)); float there = smoothstep(0.3, 0.75, fbm(p * 0.8 + 5)); return saturate(pow(v, 9.0) * there * 0.8 + pow(v2, 16.0) * 0.25 + smoothstep(0.4, 0.85, fbm(p * 2.0)) * 0.3); }
    case 6: { float m = 0; for (int i = 0; i < 3; i++) { float3 a = normalize(float3(vhash(int3(i, 1, 2)) - 0.5, vhash(int3(i, 3, 4)) - 0.5, vhash(int3(i, 5, 6)) - 0.5)); float3 t, b; frame(a, t, b); float3 q = float3(dot(p, t) * 5, dot(p, b) * 5, dot(p, a) * 0.25); m = max(m, smoothstep(0.78, 0.86, vnoise(q + float(i) * 17))); } return m; }
    case 7: { float3 c = fract(p) - 0.5; return smoothstep(0.34, 0.3, length(c)); }
    default: return 0;
    }
}
// Heights for bumps: noise, brushed, scratches, checker, hammered, ripples.
static float height(int kind, float3 p) {
    switch (kind) {
    case 1: return fbm(p);
    case 2: return vnoise(float3(p.x * 0.6, p.y * 40, p.z * 40)) * 0.3;
    case 3: return -pattern(6, p) * 0.3;
    case 4: return pattern(1, p);
    case 5: { float3 f = floor(p), t = p - f; float d = 8; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { int3 c = int3(f) + int3(x, y, z); float3 o = float3(x, y, z) + float3(vhash(c), vhash(c + 17), vhash(c + 31)) - t; d = min(d, dot(o, o)); } return min(1.0, d * 1.4); }
    case 6: return vnoise(p) * 0.7 + vnoise(p * 2.7 + 9) * 0.3;
    default: return 0;
    }
}

static float3 pictureAt(thread const Scene& sc, int i, float2 uv) {
    constexpr sampler s(filter::linear, address::repeat);
    return sc.pictures[i].sample(s, float2(uv.x, 1 - uv.y), level(0)).xyz;
}
// The sky ----------------------------------------------------------------------------------------------------
static float2 skyUV(float3 d) { return float2(atan2(d.x, -d.z) / (2 * M_PI_F) + 0.5, acos(clamp(d.y, -1.0, 1.0)) / M_PI_F); }
static float3 skyAt(thread const Scene& sc, float3 d) {
    constexpr sampler s(filter::linear, s_address::repeat, t_address::clamp_to_edge);
    return sc.sky.sample(s, skyUV(d), level(0)).xyz;
}
static float skyPdf(thread const Scene& sc, float3 d) {
    int w = int(sc.p.env.y), h = int(sc.p.env.z);
    float2 uv = skyUV(d);
    int x = min(w - 1, int(uv.x * w)), y = min(h - 1, int(uv.y * h));
    float row = sc.marginal[y + 1] - sc.marginal[y];
    device const float* c = sc.conditional + y * (w + 1);
    float here = c[x + 1] - c[x];
    float st = sqrt(max(1e-8, 1 - d.y * d.y));
    return row * here * w * h / (2 * M_PI_F * M_PI_F * st);
}
static int find(device const float* c, int n, float u) {
    int lo = 0, hi = n - 1;
    while (lo < hi) { int mid = (lo + hi + 1) / 2; if (c[mid] <= u) lo = mid; else hi = mid - 1; }
    return lo;
}
static float3 skySample(thread const Scene& sc, float2 u) {
    int w = int(sc.p.env.y), h = int(sc.p.env.z);
    int y = find(sc.marginal, h, u.y);
    float fy = (u.y - sc.marginal[y]) / max(1e-9, sc.marginal[y + 1] - sc.marginal[y]);
    device const float* c = sc.conditional + y * (w + 1);
    int x = find(c, w, u.x);
    float fx = (u.x - c[x]) / max(1e-9, c[x + 1] - c[x]);
    float phi = ((x + clamp(fx, 0.0, 1.0)) / w - 0.5) * 2 * M_PI_F, th = (y + clamp(fy, 0.0, 1.0)) / h * M_PI_F;
    return float3(sin(th) * sin(phi), cos(th), -sin(th) * cos(phi));
}

// Rays -------------------------------------------------------------------------------------------------------
struct Hit { float t; int kind; uint instance, primitive; float2 bary; };   // kind: 0 nothing, 1 shape, 2 floor
static float near(float3 p) { return 1e-5 + 2e-5 * max(abs(p.x), max(abs(p.y), abs(p.z))); }
// How much of the floor is still there: the far floor thins away into the sky, so there is no hard line.
static float floorLeft(thread const Scene& sc, float3 at) { return 1 - smoothstep(sc.p.floor.y * 0.3, sc.p.floor.y, length(at.xz - sc.p.eye.xz)); }
static Hit closest(thread const Scene& sc, float3 o, float3 d, float tmax, float floorChance) {
    intersector<instancing, triangle_data> in;
    in.assume_geometry_type(geometry_type::triangle);
    in.force_opacity(forced_opacity::opaque);
    ray r(o, d, 0, tmax);
    intersection_result<instancing, triangle_data> got = in.intersect(r, sc.world);
    Hit h; h.t = tmax; h.kind = 0; h.instance = 0; h.primitive = 0; h.bary = 0;
    if (got.type == intersection_type::triangle) { h.t = got.distance; h.kind = 1; h.instance = got.instance_id; h.primitive = got.primitive_id; h.bary = got.triangle_barycentric_coord; }
    if ((sc.p.counts.w & FLOOR) && d.y < -1e-6 && o.y > sc.p.floor.x) {
        float t = (sc.p.floor.x - o.y) / d.y;
        if (t < h.t && floorChance < floorLeft(sc, o + d * t)) { h.t = t; h.kind = 2; }
    }
    return h;
}
// How much light gets through between a point and a distance along d, and whether it passed glass.
static float3 visible(thread const Scene& sc, float3 o, float3 d, float tmax, thread bool& glassy) {
    float3 through = 1;
    glassy = false;
    intersector<instancing, triangle_data> in;
    in.assume_geometry_type(geometry_type::triangle);
    in.force_opacity(forced_opacity::opaque);
    bool clear = HAS_GLASS && (sc.p.counts.w & GLASS);
    in.accept_any_intersection(!clear);
    for (int i = 0; i < 8; i++) {
        ray r(o, d, 0, tmax);
        intersection_result<instancing, triangle_data> got = in.intersect(r, sc.world);
        if (got.type != intersection_type::triangle) break;
        if (!clear) return 0;
        const device Instance& it = sc.instances[got.instance_id];
        const device Material& m = sc.materials[it.material];
        if (m.shine.w <= 0) return 0;
        through *= m.shine.w * mix(float3(1), m.color.xyz * it.tint.xyz, 0.5) * 0.95;
        glassy = true;
        float go = got.distance + near(o + d * got.distance);
        o += d * go; tmax -= go;
        if (tmax <= 0) break;
        if (i == 7) return 0;
    }
    if ((sc.p.counts.w & FLOOR) && d.y < -1e-6 && o.y > sc.p.floor.x && (sc.p.floor.x - o.y) / d.y < tmax) return 0;
    return through;
}

// Smoke, fire and fog ------------------------------------------------------------------------------------------
static float2 cloudAt(thread const Scene& sc, float3 p) {
    constexpr sampler s(filter::linear, address::clamp_to_zero);
    float2 sum = 0;
    for (uint i = 0; i < sc.p.more.x; i++) {
        float3 q = (p - sc.volumes[i].low.xyz) / sc.volumes[i].span.xyz;
        if (any(q < 0) || any(q > 1)) continue;
        float2 v = sc.clouds[i].sample(s, q, level(0)).xy;
        sum += float2(v.x * sc.volumes[i].low.w, v.y);
    }
    return sum;
}
static float3 cloudColor(thread const Scene& sc, float3 p) {
    for (uint i = 0; i < sc.p.more.x; i++) {
        float3 q = (p - sc.volumes[i].low.xyz) / sc.volumes[i].span.xyz;
        if (all(q >= 0) && all(q <= 1)) return sc.volumes[i].color.xyz;
    }
    return 0.8;
}
static float3 fire(thread const Scene& sc, float heat, float3 p) {
    float k = 0;
    for (uint i = 0; i < sc.p.more.x; i++) { float3 q = (p - sc.volumes[i].low.xyz) / sc.volumes[i].span.xyz; if (all(q >= 0) && all(q <= 1)) k = max(k, sc.volumes[i].color.w); }
    float h = max(0.0, heat);
    return k * float3(1.0, 0.08 + 0.45 * saturate(h - 0.2), 0.02 + 0.25 * saturate(h - 0.75)) * (h * h * h) * 14.0;
}
// The stretch of a ray that crosses any cloud.
static float2 cloudSpan(thread const Scene& sc, float3 o, float3 d, float tmax, thread float& step) {
    float2 span = float2(1e30, 0);
    step = 1e30;
    for (uint i = 0; i < sc.p.more.x; i++) {
        float3 inv = 1 / d, a = (sc.volumes[i].low.xyz - o) * inv, b = (sc.volumes[i].low.xyz + sc.volumes[i].span.xyz - o) * inv;
        float3 lo = min(a, b), hi = max(a, b);
        float t0 = max(0.0, max(lo.x, max(lo.y, lo.z))), t1 = min(tmax, min(hi.x, min(hi.y, hi.z)));
        if (t1 > t0) { span.x = min(span.x, t0); span.y = max(span.y, t1); step = min(step, sc.volumes[i].span.w); }
    }
    return span;
}
static float cloudThrough(thread const Scene& sc, float3 o, float3 d, float tmax, float jitter) {
    float step; float2 s = HAS_CLOUD ? cloudSpan(sc, o, d, tmax, step) : float2(1, 0);
    float depth = 0;
    if (s.y > s.x) {
        step = max(step * 1.5, (s.y - s.x) / 200);
        for (float t = s.x + step * jitter; t < s.y; t += step) { depth += cloudAt(sc, o + d * t).x * step; if (depth > 8) return 0; }
    }
    float fogged = HAS_FOG && sc.p.fog.x > 0 ? sc.p.fog.x * min(tmax, sc.p.fog.y) : 0.0;
    return exp(-depth - fogged);
}

// Direct light ------------------------------------------------------------------------------------------------
struct Toward { float3 d; float dist; float3 light; float pdf; };
static float lightPdf(thread const Scene& sc, const device Light& l, float3 from, float3 d, thread float& t, thread float3& glow) {
    int kind = int(l.at.w);
    glow = l.glow.xyz; t = 1e30;
    if (kind == 0) {
        float3 n = l.way.xyz; float c = dot(d, n);
        if (c >= -1e-6) return 0;                       // it shines from one side
        float k = dot(l.at.xyz - from, n) / c;
        if (k <= 0) return 0;
        float3 q = from + d * k - l.at.xyz;
        float a = dot(q, l.u.xyz) / dot(l.u.xyz, l.u.xyz), b = dot(q, l.v.xyz) / dot(l.v.xyz, l.v.xyz);
        if (abs(a) > 1 || abs(b) > 1) return 0;
        // A soft edge, as a cloth in front of a lamp gives.
        glow *= smoothstep(0.0, 0.12, 1 - abs(a)) * smoothstep(0.0, 0.12, 1 - abs(b)) * 1.13;
        t = k;
        return k * k / (4 * length(l.u.xyz) * length(l.v.xyz) * -c);
    }
    if (kind == 2) {
        if (dot(d, l.way.xyz) < l.glow.w) return 0;
        return 1 / (2 * M_PI_F * max(1e-7, 1 - l.glow.w));
    }
    float3 q = l.at.xyz - from;
    float d2 = dot(q, q), r2 = l.u.w * l.u.w;
    if (d2 <= r2) return 0;
    float b = dot(q, d), h = b * b - d2 + r2;
    if (b <= 0 || h < 0) return 0;
    t = b - sqrt(h);
    if (kind == 3) glow *= smoothstep(l.pick.w, l.pick.z, dot(-d, l.way.xyz));
    float cm = sqrt(max(0.0, 1 - r2 / d2));
    return 1 / (2 * M_PI_F * max(1e-7, 1 - cm));
}
// One light or the sky, chosen by how much it gives.
static Toward toward(thread const Scene& sc, float3 from, float pick, float2 u) {
    Toward r; r.pdf = 0; r.light = 0; r.d = float3(0, 1, 0); r.dist = 1e30;
    if (pick < sc.p.env.x) {
        r.d = skySample(sc, u);
        r.pdf = sc.p.env.x * skyPdf(sc, r.d);
        r.light = skyAt(sc, r.d);
        return r;
    }
    for (uint i = 0; i < sc.p.counts.y; i++) {
        const device Light& l = sc.lights[i];
        if (pick >= l.pick.y && i + 1 < sc.p.counts.y) continue;
        int kind = int(l.at.w);
        if (kind == 0) r.d = normalize(l.at.xyz + l.u.xyz * (u.x * 2 - 1) + l.v.xyz * (u.y * 2 - 1) - from);
        else if (kind == 2) r.d = coneDir(l.way.xyz, l.glow.w, u);
        else { float3 q = l.at.xyz - from; float d2 = dot(q, q), r2 = l.u.w * l.u.w; if (d2 <= r2) return r; r.d = coneDir(normalize(q), sqrt(1 - r2 / d2), u); }
        float t; float3 glow;
        float pdf = lightPdf(sc, l, from, r.d, t, glow);
        r.dist = t >= 1e30 ? 1e30 : t * 0.999; r.light = glow; r.pdf = pdf * l.pick.x;
        return r;
    }
    return r;
}

// One path ------------------------------------------------------------------------------------------------------
struct Sample { float3 light; float alpha; float3 albedo; float3 normal; float3 place; float depth; uint id; float3 caught; float3 behind; bool smoke; };

static float3 backdrop(thread const Scene& sc, float3 d) {
    if (sc.p.backTop.w > 0) return mix(sc.p.backBottom.xyz, sc.p.backTop.xyz, smoothstep(-0.25, 0.45, d.y));
    return skyAt(sc, d);
}
static float3 bright(float3 c, bool indirect) {
    if (!all(isfinite(c))) return 0;
    if (!indirect) return c;
    // Rare very bright paths would speckle the picture.
    float l = luma(c);
    return l > 8 ? c * (8 / l) : c;
}

static Surface surfaceAt(thread const Scene& sc, const device Material& m, float3 op, float2 uv, float3 tint, float3 n, const device Instance* it, float3 wop) {
    Surface s;
    s.color = m.color.xyz * tint; s.metal = m.color.w; s.rough = m.shine.x; s.coat = m.shine.y; s.coatRough = m.shine.z; s.glass = m.shine.w;
    s.ior = m.bend.x; s.depth = m.bend.y; s.film = m.bend.z; s.glow = m.glow.xyz * tint; s.sheenAmount = m.glow.w; s.sheen = m.sheen.xyz; s.sub = m.sheen.w; s.subDepth = m.sub.x;
    float brush = m.sub.y; int kind = int(m.sub.z);
    if (HAS_PATTERN && m.bump.w >= 0) s.color *= pictureAt(sc, int(m.bump.w), uv * m.extra.xy);
    if (HAS_PATTERN && kind > 0) {
        float k = pattern(kind, op / m.sub.w) * m.color2.w;
        s.color = mix(s.color, m.color2.xyz * tint, k);
        if (kind == 6) s.rough = mix(s.rough, 0.6, k);
    }
    int bk = int(m.bump.x);
    float3 t, b;
    // Brushing runs round the object's upright axis.
    float3 axis = it ? normalize(float3(it->r1.xyz)) : float3(0, 1, 0);
    float3 along = cross(axis, n);
    if (length_squared(along) > 1e-4 && brush > 0) { t = normalize(along); b = cross(n, t); } else frame(n, t, b);
    if (brush > 0) s.rough = clamp(s.rough + (vnoise(float3(op.x * 3, op.y * 900, op.z * 3)) - 0.5) * 0.12 * brush, 0.02, 1.0);
    if (HAS_PATTERN && bk > 0) {
        // The slope of a field of heights, felt in the two directions of the surface.
        float size = m.bump.z, e = size * 0.05;
        float3 tw = t * e, bw = b * e, to = tw, bo = bw;
        if (it) { to = float3(dot(it->r0.xyz, tw), dot(it->r1.xyz, tw), dot(it->r2.xyz, tw)) * it->scale.xyz; bo = float3(dot(it->r0.xyz, bw), dot(it->r1.xyz, bw), dot(it->r2.xyz, bw)) * it->scale.xyz; }
        float h0 = height(bk, op / size), ht = height(bk, (op + to) / size), hb = height(bk, (op + bo) / size);
        float3 bent = normalize(n - (t * (ht - h0) + b * (hb - h0)) * (m.bump.y / e) * size);
        if (dot(bent, wop) > 0.05) n = bent;
    }
    s.n = n; s.t = normalize(t - n * dot(t, n)); s.b = cross(n, s.t);
    float a = max(0.001, s.rough * s.rough);
    float aspect = sqrt(1 - 0.9 * brush);
    s.alpha = float2(min(1.0, a / aspect), max(0.001, a * aspect));
    float f = (s.ior - 1) / (s.ior + 1);
    s.f0 = mix(float3(f * f), s.color, s.metal);
    return s;
}

static Sample trace(thread const Scene& sc, float3 o, float3 d, thread Dice& dice) {
    constant Params& p = sc.p;
    Sample out; out.light = 0; out.alpha = 0; out.albedo = 1; out.normal = 0; out.place = 0; out.depth = 1e6; out.id = 0; out.caught = 0; out.behind = 0; out.smoke = false;
    float3 thr = 1, look = 1;
    float3 eyeDir = d;
    bool clear = p.counts.w & CLEAR;
    bool direct = false;        // true once direct light was sampled at the last rough point
    bool passed = false;        // and glass was crossed since
    bool guided = false, indirect = false;
    float lastPdf = 0;
    float3 from = o;
    float3 medium = -1;         // how fast light dies inside glass, or -1 outside
    int rough = 0;
    float travelled = 0;
    for (int step = 0; step < int(p.counts.z) + 20; step++) {
        bool first = step == 0;
        // For the camera the fade is worked out rather than rolled, so the horizon has no grain.
        Hit h = closest(sc, o, d, 1e30, first ? 0.0 : dice.one());
        // Lamps stand in the air: whatever passes through one takes its light.
        for (uint i = 0; i < p.counts.y; i++) {
            const device Light& l = sc.lights[i];
            if (first && l.way.w < 0.5) continue;
            float t; float3 glow;
            float pdf = lightPdf(sc, l, o, d, t, glow);
            if (pdf <= 0 || (int(l.at.w) == 2 ? h.kind != 0 : t >= h.t)) continue;
            if (direct && passed) continue;
            float w = direct ? mis(lastPdf, pdf * l.pick.x) : 1.0;
            float3 add = bright(thr * glow * w, indirect);
            out.light += add;
            if (first) out.alpha = 1;
        }
        // Fog is not left to chance: what gets through does, and the air in between is lit at one place in it.
        if (HAS_FOG && p.fog.x > 0) {
            float len = min(h.t, p.fog.y), T = exp(-p.fog.x * len);
            float3 q = o + d * (-log(1 - dice.one() * (1 - T)) / p.fog.x);
            float pick = dice.one(); float2 u = dice.two();
            Toward w = toward(sc, q, pick, u);
            if (w.pdf > 0) {
                bool glassy;
                float3 v = visible(sc, q, w.d, w.dist, glassy);
                if (any(v > 0)) {
                    v *= cloudThrough(sc, q, w.d, w.dist, dice.one());
                    float g = 0.3, phase = (1 - g * g) / (4 * M_PI_F * pow(1 + g * g - 2 * g * dot(d, w.d), 1.5));
                    out.light += bright(thr * p.fogColor.xyz * (1 - T) * w.light * v * phase / w.pdf, indirect);
                }
            }
            thr *= T;
        }
        // Scattering on the way there.
        bool scattered = false;
        float3 scatterAt = 0, scatterColor = 1;
        if (HAS_CLOUD && p.more.x > 0) {
            float cell; float2 s = cloudSpan(sc, o, d, h.t, cell);
            if (s.y > s.x) {
                float want = -log(1 - dice.one()), depth = 0;
                float dt = max(cell, (s.y - s.x) / 320);
                for (float t = s.x + dt * dice.one(); t < s.y; t += dt) {
                    float3 q = o + d * t;
                    float2 c = cloudAt(sc, q);
                    if (c.y > 0.01) { out.light += bright(thr * fire(sc, c.y, q) * exp(-depth) * dt, indirect); if (first) out.alpha = max(out.alpha, saturate(c.y * 2)); }
                    depth += c.x * dt;
                    if (depth >= want) { scattered = true; scatterAt = q; scatterColor = cloudColor(sc, q); break; }
                }
            }
        }
        if (scattered) {
            if (first) { out.alpha = 1; out.smoke = true; }
            thr *= scatterColor;
            // Mostly onward, as smoke scatters.
            float g = 0.25;
            float pick = dice.one(); float2 u = dice.two();
            Toward w = toward(sc, scatterAt, pick, u);
            if (w.pdf > 0) {
                float c = dot(d, w.d), phase = (1 - g * g) / (4 * M_PI_F * pow(1 + g * g - 2 * g * c, 1.5));
                bool glassy;
                float3 v = visible(sc, scatterAt, w.d, w.dist, glassy);
                if (any(v > 0)) {
                    v *= cloudThrough(sc, scatterAt, w.d, w.dist, dice.one());
                    out.light += bright(thr * w.light * v * phase / w.pdf * (glassy ? 1.0 : mis(w.pdf, phase)), indirect);
                }
            }
            float2 v = dice.two();
            float sq = (1 - g * g) / (1 - g + 2 * g * v.x), c = (1 + g * g - sq * sq) / (2 * g), sn = sqrt(max(0.0, 1 - c * c));
            float3 t, b; frame(d, t, b);
            float3 nd = normalize(d * c + t * sn * cos(2 * M_PI_F * v.y) + b * sn * sin(2 * M_PI_F * v.y));
            lastPdf = (1 - g * g) / (4 * M_PI_F * pow(1 + g * g - 2 * g * c, 1.5));
            o = scatterAt; d = nd; direct = true; passed = false; indirect = true; medium = -1;
            if (++rough > int(p.counts.z)) break;
            continue;
        }
        if (h.kind == 0) {
            if (first) {
                out.behind = backdrop(sc, d);
                if (!clear) { out.light += out.behind; out.alpha = 1; }
                break;
            }
            if (direct && passed) break;
            float pdf = p.env.x > 0 ? p.env.x * skyPdf(sc, d) : 0.0;
            float w = direct && pdf > 0 ? mis(lastPdf, pdf) : 1.0;
            // A mirror or a window shows the sky the camera would have seen only when it is the backdrop's own.
            out.light += bright(thr * skyAt(sc, d) * w, indirect);
            break;
        }
        float3 at = o + d * h.t;
        travelled += h.t;
        if (HAS_GLASS && medium.x >= 0) thr *= exp(-medium * h.t);

        // What was hit.
        const device Instance* it = nullptr;
        float3 n, ng, op = at, tint = 1;
        float2 uv = at.xz;
        uint material = uint(p.floor.z), id = 1;
        if (h.kind == 1) {
            it = &sc.instances[h.instance];
            material = it->material; id = 2 + h.instance;
            uint3 v = uint3(it->indices[h.primitive * 3], it->indices[h.primitive * 3 + 1], it->indices[h.primitive * 3 + 2]);
            float3 w = float3(1 - h.bary.x - h.bary.y, h.bary.x, h.bary.y);
            float3 pa = it->positions[v.x], pb = it->positions[v.y], pc = it->positions[v.z];
            float3 ln = float3(it->normals[v.x]) * w.x + float3(it->normals[v.y]) * w.y + float3(it->normals[v.z]) * w.z;
            float3 lg = cross(pb - pa, pc - pa);
            n = normalize(it->r0.xyz * ln.x + it->r1.xyz * ln.y + it->r2.xyz * ln.z);
            ng = normalize(it->r0.xyz * lg.x + it->r1.xyz * lg.y + it->r2.xyz * lg.z);
            if (dot(ng, n) < 0) ng = -ng;
            uv = it->uvs[v.x] * w.x + it->uvs[v.y] * w.y + it->uvs[v.z] * w.z;
            op = float3(dot(it->r0, float4(at, 1)), dot(it->r1, float4(at, 1)), dot(it->r2, float4(at, 1))) * it->scale.xyz;
            tint = it->tint.xyz;
            if (it->flags & 1) tint *= float3(it->colors[v.x]) * w.x + float3(it->colors[v.y]) * w.y + float3(it->colors[v.z]) * w.z;
        } else { n = ng = float3(0, 1, 0); }
        const device Material& m = sc.materials[material];
        bool inside = dot(ng, d) > 0;
        if (inside && m.bend.w > 0.5) { o = at + d * near(at); continue; }
        if (inside) { n = -n; ng = -ng; }
        float3 wd = -d;
        if (dot(n, wd) <= 0.001) n = normalize(n + wd * (0.002 - dot(n, wd)));
        if (first && h.kind == 2) {
            float keep = floorLeft(sc, at);
            out.behind = backdrop(sc, d);
            if (!clear) out.light += thr * out.behind * (1 - keep);
            thr *= keep;
        }
        if (first) { out.alpha = clear && h.kind == 2 ? floorLeft(sc, at) : 1.0; out.id = id; out.depth = dot(at - p.eye.xyz, p.forward.xyz); }

        if (HAS_CATCHER && m.extra.z > 0.5) {
            // Only its shadows are seen.
            if (first) {
                float pick = dice.one(); float2 u = dice.two();
                Toward w = toward(sc, at, pick, u);
                float c = dot(n, w.d);
                if (w.pdf > 0 && c > 0) {
                    float full = luma(w.light) * c / w.pdf;
                    bool glassy; float3 v = visible(sc, at + ng * near(at), w.d, w.dist, glassy);
                    out.caught = float3(min(40.0, full * luma(v)), min(40.0, full), 1);
                } else out.caught = float3(0, 0, 1);
                out.behind = backdrop(sc, d); out.alpha = 0;
                break;
            }
            o = at + d * near(at); continue;
        }
        Surface s = surfaceAt(sc, m, op, uv, tint, n, it, wd);
        if (any(s.glow > 0)) out.light += bright(thr * s.glow, indirect);

        // Glass, chosen as often as the surface is glass.
        if (HAS_GLASS && s.glass > 0 && dice.one() < s.glass) {
            float3 lo = float3(dot(wd, s.t), dot(wd, s.b), max(1e-4, dot(wd, s.n)));
            float3 h2 = s.rough < 0.02 ? float3(0, 0, 1) : visibleNormal(lo, s.alpha, dice.two());
            float eta = inside ? s.ior : 1 / s.ior, c = saturate(dot(lo, h2));
            float F = dielectric(c, eta);
            float3 F3 = F;
            if (s.film > 0) F3 = saturate(F * 0.3 + thinFilm(c, s.film) * 0.22);
            float chance = luma(F3);
            float3 li;
            bool through = dice.one() >= chance;
            if (!through) { li = reflect(-lo, h2); thr *= F3 / max(1e-4, chance); if (li.z <= 0) break; }
            else {
                li = refract(-lo, h2, eta);
                if (length_squared(li) < 0.5 || li.z >= 0) break;
                thr *= (1 - F3) / max(1e-4, 1 - chance);
                passed = true;
            }
            if (s.rough >= 0.02) thr *= min(1.0, (1 + lambda(lo, s.alpha)) / (1 + lambda(lo, s.alpha) + lambda(li, s.alpha))) / glassAt(sc.glassEnergy, lo.z, s.rough, inside);
            float3 nd = normalize(s.t * li.x + s.b * li.y + s.n * li.z);
            if (through) {
                if (inside) medium = -1;
                else medium = -log(clamp(s.color, 0.001, 1.0)) / max(1e-4, s.depth);
            }
            o = at + ng * (dot(nd, ng) > 0 ? near(at) : -near(at)); d = nd;
            continue;
        }
        float3 wo = float3(dot(wd, s.t), dot(wd, s.b), max(1e-4, dot(wd, s.n)));
        Lobes l = lobes(sc, s, wo);
        bool mirror = s.rough < 0.12 && (s.metal > 0.5 || l.diffuse < 0.05);
        if (!guided) {
            if (!mirror || rough > 0) {
                out.albedo = look * clamp(s.color + s.glow, 0.02, 1.0); out.normal = s.n; out.place = at; guided = true;
                if (s.metal < 0.5) out.albedo = look * clamp(mix(s.color, float3(1), s.coat * 0.04) + s.glow, 0.02, 1.0);
            } else look *= clamp(s.color, 0.05, 1.0);
        }
        float3 origin = at + ng * near(at);
        // Light asked for directly.
        {
            float pick = dice.one(); float2 u = dice.two();
            Toward w = toward(sc, origin, pick, u);
            if (w.pdf > 0 && dot(w.d, ng) > 0) {
                float3 wi = float3(dot(w.d, s.t), dot(w.d, s.b), dot(w.d, s.n));
                float pdf; float3 f = shade(sc, s, l, wo, wi, pdf);
                if (pdf > 0 && any(f > 0)) {
                    bool glassy;
                    float3 v = visible(sc, origin, w.d, w.dist, glassy);
                    if (any(v > 0)) {
                        if (HAS_CLOUD || HAS_FOG) v *= cloudThrough(sc, origin, w.d, w.dist, dice.one());
                        out.light += bright(thr * f * w.light * v / w.pdf * (glassy ? 1.0 : mis(w.pdf, pdf)), indirect);
                    }
                }
            }
        }
        // On to the next.
        float which = dice.one(); float2 u = dice.two();
        float3 wi;
        if (which < l.coat) { float3 m2 = visibleNormal(wo, float2(max(0.001, s.coatRough * s.coatRough)), u); wi = reflect(-wo, m2); }
        else if (which < l.coat + l.spec) { float3 m2 = visibleNormal(wo, s.alpha, u); wi = reflect(-wo, m2); }
        else {
            if (HAS_SUB && s.sub > 0 && dice.one() < s.sub) {
                // Into the body, scattered about until it comes out again.
                thr *= l.coatPass * l.kd / max(1e-4, l.diffuse) / max(s.color, float3(0.02));
                float3 alb = 1 - (1 - saturate(s.color)) * (1 - saturate(s.color));
                float3 t, b; frame(-ng, t, b);
                float3 c = cosineDir(u), nd = normalize(t * c.x + b * c.y - ng * c.z);
                float3 q = at - ng * near(at);
                bool came = false;
                float3 outN = ng;
                for (int k = 0; k < 40; k++) {
                    float t2 = -log(1 - dice.one()) * s.subDepth;
                    Hit e = closest(sc, q, nd, t2, 1.0);
                    if (e.kind == 1) {
                        const device Instance& j = sc.instances[e.instance];
                        uint3 v = uint3(j.indices[e.primitive * 3], j.indices[e.primitive * 3 + 1], j.indices[e.primitive * 3 + 2]);
                        float3 ln = float3(j.normals[v.x]) + float3(j.normals[v.y]) + float3(j.normals[v.z]);
                        outN = normalize(j.r0.xyz * ln.x + j.r1.xyz * ln.y + j.r2.xyz * ln.z);
                        if (dot(outN, nd) < 0) outN = -outN;
                        q += nd * e.t + outN * near(q + nd * e.t);
                        came = true; break;
                    }
                    q += nd * t2;
                    thr *= alb;
                    nd = sphereDir(dice.two());
                    if (k > 4) { float keep = min(1.0, max(thr.x, max(thr.y, thr.z))); if (dice.one() > keep) break; thr /= max(1e-4, keep); }
                }
                if (!came) break;
                float pick = dice.one(); float2 u2 = dice.two();
                Toward w = toward(sc, q, pick, u2);
                float cw = dot(w.d, outN);
                if (w.pdf > 0 && cw > 0) {
                    bool glassy; float3 v = visible(sc, q, w.d, w.dist, glassy);
                    out.light += bright(thr * w.light * v * (cw / M_PI_F) / w.pdf * (glassy ? 1.0 : mis(w.pdf, cw / M_PI_F)), indirect);
                }
                frame(outN, t, b);
                c = cosineDir(dice.two());
                d = normalize(t * c.x + b * c.y + outN * c.z); o = q;
                lastPdf = c.z / M_PI_F; direct = true; passed = false; indirect = true;
                if (++rough > int(p.counts.z)) break;
                continue;
            }
            wi = cosineDir(u);
        }
        float pdf; float3 f = shade(sc, s, l, wo, wi, pdf);
        if (pdf <= 1e-7) break;
        thr *= f / pdf;
        float3 nd = normalize(s.t * wi.x + s.b * wi.y + s.n * wi.z);
        if (dot(nd, ng) <= 0) break;
        o = origin; d = nd; lastPdf = pdf; direct = true; passed = false; medium = -1;
        if (!mirror) indirect = true;
        if (++rough > int(p.counts.z)) break;
        if (rough > 2 || step > 6) {
            float keep = min(1.0, max(thr.x, max(thr.y, thr.z)));
            if (dice.one() > keep) break;
            thr /= max(1e-4, keep);
        }
    }
    if (!guided) out.albedo = 1;
    return out;
}

struct Sums { float4 light; float4 albedo; float4 normal; float4 place; float4 caught; float4 behind; float4 smoke; };

#define SCENE_ARGS constant Params& p [[buffer(0)]], device const Material* materials [[buffer(1)]], device const Instance* instances [[buffer(2)]], \
    device const Light* lights [[buffer(3)]], device const float* marginal [[buffer(4)]], device const float* conditional [[buffer(5)]], \
    device const float2* energy [[buffer(6)]], device const float* glassEnergy [[buffer(7)]], constant Volume* volumes [[buffer(8)]], \
    instance_acceleration_structure world [[buffer(9)]], texture2d<float> sky [[texture(0)]], array<texture2d<float>, 16> pictures [[texture(1)]], array<texture3d<float>, 4> clouds [[texture(17)]]

kernel void traceRays(SCENE_ARGS, device Sums* sums [[buffer(10)]], uint2 at [[thread_position_in_grid]]) {
    Scene sc = { p, materials, instances, lights, marginal, conditional, energy, glassEnergy, volumes, world, sky, pictures, clouds };
    uint2 px = uint2(at.x, at.y + p.more.y);
    uint index = px.y * p.size.x + px.x;
    Sums s = sums[index];
    for (uint k = 0; k < p.size.w; k++) {
        Dice dice = { p.size.z + k, hash(index * 0x9e3779b9u + p.counts.x), 0 };
        float2 j = dice.two();
        // A tent over the pixel: smooth edges without blur.
        float2 t = float2(j.x < 0.5 ? sqrt(2 * j.x) - 1 : 1 - sqrt(2 - 2 * j.x), j.y < 0.5 ? sqrt(2 * j.y) - 1 : 1 - sqrt(2 - 2 * j.y));
        float2 q = (float2(px) + 0.5 + t * 0.7 - float2(p.size.xy) * 0.5) / (float(p.size.y) * 0.5);
        float3 o = p.eye.xyz, d;
        if (p.forward.w > 0.5) { o += (p.right.xyz * q.x - p.up.xyz * q.y) * p.eye.w; d = p.forward.xyz; }
        else {
            d = p.forward.xyz + (p.right.xyz * q.x - p.up.xyz * q.y) * p.eye.w;
            if (p.right.w > 0) {
                float2 u = dice.two();
                float r = sqrt(u.x) * p.right.w, f = 2 * M_PI_F * u.y;
                float3 focal = o + d * p.up.w;
                o += p.right.xyz * (r * cos(f)) + p.up.xyz * (r * sin(f));
                d = focal - o;
            }
            d = normalize(d);
        }
        Sample r = trace(sc, o, d, dice);
        // What smoke sends is kept apart: it is as smooth as smoke, whatever stands behind it.
        if (r.smoke) { s.smoke += float4(r.light, 1); if (p.env.w > 0.5 && k == 0) s.behind.w = float(r.id); continue; }
        s.light += float4(r.light, r.alpha);
        float l = luma(r.light / max(r.albedo, float3(0.02)));
        s.albedo += float4(r.albedo, min(l, 1e4));
        s.normal += float4(r.normal, min(l * l, 1e8));
        s.place += float4(r.place, r.depth);
        s.caught += float4(r.caught, 0);
        s.behind.xyz += r.caught.z > 0 ? r.behind : float3(0);
        if (p.env.w > 0.5 && k == 0) s.behind.w = float(r.id);
    }
    sums[index] = s;
}

// What a rough surface gives back, measured once.
kernel void measureEnergy(device float2* mirror [[buffer(0)]], device float* glass [[buffer(1)]], uint2 at [[thread_position_in_grid]]) {
    float mu = max(0.001, at.x / 31.0), rough = at.y / 31.0, a = max(0.001, rough * rough);
    float3 wo = float3(sqrt(1 - mu * mu), 0, mu);
    float2 sum = 0;
    float g0 = 0, g1 = 0;
    for (uint i = 0; i < 1024; i++) {
        float2 u = float2((i + 0.5) / 1024.0, reverse_bits(i) * 2.3283064365e-10);
        float3 h = visibleNormal(wo, float2(a), u);
        float3 wi = reflect(-wo, h);
        float lo = lambda(wo, float2(a));
        if (wi.z > 0) {
            float w = (1 + lo) / (1 + lo + lambda(wi, float2(a))), fc = pow(1 - saturate(dot(wo, h)), 5.0);
            sum += float2((1 - fc) * w, fc * w);
        }
        for (int side = 0; side < 2; side++) {
            float eta = side ? 1.5 : 1 / 1.5, F = dielectric(saturate(dot(wo, h)), eta);
            float total = 0;
            if (wi.z > 0) total += F * (1 + lo) / (1 + lo + lambda(wi, float2(a)));
            float3 r = refract(-wo, h, eta);
            if (length_squared(r) > 0.5 && r.z < 0) total += (1 - F) * (1 + lo) / (1 + lo + lambda(r, float2(a)));
            if (side) g1 += total; else g0 += total;
        }
    }
    uint k = at.y * 32 + at.x;
    mirror[k] = sum / 1024;
    glass[k] = clamp(g0 / 1024, 0.2, 1.0);
    glass[1024 + k] = clamp(g1 / 1024, 0.2, 1.0);
}

// Cleaning the noise ---------------------------------------------------------------------------------------------
struct Guide { float4 normal; float4 place; float4 albedo; };
struct Finish {
    uint4 size;        // width, height, samples, flags: 1 clear, 2 film look, 4 smooth
    float4 look;       // exposure, angle of a pixel, unused, unused
};

kernel void resolve(constant Finish& f [[buffer(0)]], device const Sums* sums [[buffer(1)]], device float4* color [[buffer(2)]], device Guide* guides [[buffer(3)]], device float4* smoke [[buffer(4)]], uint2 at [[thread_position_in_grid]]) {
    uint i = at.y * f.size.x + at.x;
    Sums s = sums[i];
    // The surfaces are judged by the rays that reached them.
    float n = max(1.0, f.size.z - s.smoke.w);
    smoke[i] = s.smoke / f.size.z;
    float3 albedo = s.albedo.xyz / n;
    float3 light = s.light.xyz / n / max(albedo, float3(0.02));
    float mean = s.albedo.w / n;
    float variance = max(0.0, s.normal.w / n - mean * mean) / max(1.0, n - 1);
    color[i] = float4(light, variance);
    float3 nn = s.normal.xyz / n;
    guides[i].normal = float4(nn, s.behind.w);
    guides[i].place = float4(s.place.xyz / n, s.place.w / n);
    guides[i].albedo = float4(albedo, s.light.w / n);
}

kernel void smoothOut(constant Finish& f [[buffer(0)]], constant int& stride [[buffer(1)]], device const float4* from [[buffer(2)]], device float4* to [[buffer(3)]], device const Guide* guides [[buffer(4)]], uint2 at [[thread_position_in_grid]]) {
    int2 size = int2(f.size.xy), p = int2(at);
    uint i = p.y * size.x + p.x;
    float4 c = from[i];
    Guide g = guides[i];
    float nl = length(g.normal.xyz);
    if (nl < 0.5) { to[i] = c; return; }
    float3 n = g.normal.xyz / nl;
    // The noise here, judged from the neighbours too.
    float v = 0, vw = 0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        int2 q = p + int2(x, y);
        if (any(q < 0) || any(q >= size)) continue;
        float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
        v += from[q.y * size.x + q.x].w * w; vw += w;
    }
    float dev = sqrt(v / vw), l = luma(c.xyz);
    float foot = max(1e-5, g.place.w * f.look.y);
    float3 sum = 0; float weight = 0, var = 0;
    const float kernel3[3] = { 0.375, 0.25, 0.0625 };
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        int2 q = p + int2(x, y) * stride;
        if (any(q < 0) || any(q >= size)) continue;
        uint j = q.y * size.x + q.x;
        Guide o = guides[j];
        float4 c2 = from[j];
        float w = kernel3[abs(x)] * kernel3[abs(y)];
        if (x != 0 || y != 0) {
            float ol = length(o.normal.xyz);
            if (o.normal.w != g.normal.w || ol < 0.5) continue;
            w *= pow(max(0.0, dot(n, o.normal.xyz / ol)), 96.0);
            w *= exp(-abs(dot(n, o.place.xyz - g.place.xyz)) / (foot * 2));
            w *= exp(-abs(l - luma(c2.xyz)) / (3.0 * dev + 0.002));
            float3 da = o.albedo.xyz - g.albedo.xyz;
            w *= exp(-dot(da, da) * 12);
        }
        sum += c2.xyz * w; weight += w; var += c2.w * w * w;
    }
    to[i] = float4(sum / weight, var / (weight * weight));
}

// Smoke: how thick it is here and the light it sends, smoothed over what is about as thick.
kernel void smoothSmoke(constant Finish& f [[buffer(0)]], constant int& stride [[buffer(1)]], device const float4* from [[buffer(2)]], device float4* to [[buffer(3)]], uint2 at [[thread_position_in_grid]]) {
    int2 size = int2(f.size.xy), p = int2(at);
    float4 c = from[p.y * size.x + p.x], sum = 0;
    float dev = sqrt(max(c.w * (1 - c.w), 1 / float(f.size.z)) / f.size.z), weight = 0;
    const float kernel3[3] = { 0.375, 0.25, 0.0625 };
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        int2 q = p + int2(x, y) * stride;
        if (any(q < 0) || any(q >= size)) continue;
        float4 o = from[q.y * size.x + q.x];
        float w = kernel3[abs(x)] * kernel3[abs(y)] * exp(-abs(o.w - c.w) / (4 * dev));
        sum += o * w; weight += w;
    }
    to[p.y * size.x + p.x] = sum / weight;
}

static float3 curve(float3 c, bool film) {
    if (film) {
        // Colours in the middle stay as written; bright ones roll off softly and pale towards white.
        float top = max(c.x, max(c.y, c.z));
        c = mix(c, float3(top), smoothstep(2.0, 18.0, top) * 0.85);
        float3 over = max(c - 0.72, 0.0);
        c = min(c, 0.72) + 0.28 * (1 - exp(-over / 0.28));
    }
    c = saturate(c);
    float3 s = select(1.055 * pow(c, float3(1 / 2.4)) - 0.055, c * 12.92, c <= 0.0031308);
    if (film) s = mix(s, s * s * (3 - 2 * s), 0.12);
    return s;
}

kernel void finishPicture(constant Finish& f [[buffer(0)]], device const float4* color [[buffer(1)]], device const Guide* guides [[buffer(2)]], device const Sums* sums [[buffer(3)]], device const float4* smoke [[buffer(4)]], device half4* out [[buffer(5)]], uint2 at [[thread_position_in_grid]]) {
    int2 size = int2(f.size.xy), p = int2(at);
    uint i = p.y * size.x + p.x;
    bool clear = f.size.w & 1;
    float alpha = guides[i].albedo.w;
    float3 c = color[i].xyz * guides[i].albedo.xyz;
    Sums s = sums[i];
    if (s.caught.z > 0) {
        // Shadows alone: how much light was kept from the catcher, averaged with the pixels round about.
        float lit = 0, full = 0;
        for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) {
            int2 q = clamp(p + int2(x, y), int2(0), size - 1);
            float w = exp(-float(x * x + y * y) / 8.0);
            lit += sums[q.y * size.x + q.x].caught.x * w; full += sums[q.y * size.x + q.x].caught.y * w;
        }
        float dark = full > 1e-6 ? saturate(1 - lit / full) : 0.0;
        float share = s.caught.z / max(1.0, f.size.z - s.smoke.w);
        if (clear) alpha = saturate(alpha + share * dark);
        else { c += s.behind.xyz / max(1.0, f.size.z - s.smoke.w) * (1 - dark); alpha = 1; }
    }
    c = c * (1 - smoke[i].w) + smoke[i].xyz;
    alpha = alpha * (1 - smoke[i].w) + smoke[i].w;
    float a = clear ? alpha : 1.0;
    float3 straight = a > 1e-4 ? c / a : float3(0);
    float3 shown = curve(straight * f.look.x, f.size.w & 2);
    // A grain far below one step of 255 stops bands in soft gradients.
    float grain = (float(hash(i * 2654435761u)) / 4294967296.0 - 0.5) / 255.0;
    shown = saturate(shown + grain * step(float3(0.002), shown) * step(shown, float3(0.998)));
    out[i] = half4(half3(shown * a), half(a));
}
"""#
