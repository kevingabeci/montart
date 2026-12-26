// Fluids on grids, run on the graphics chip: smoke and fire, flat ink, reaction and diffusion, and water.
// Every kernel adds in a fixed way (water sums whole numbers), so the same machine gives the same answer every run.
import Accelerate
import CoreImage
import Foundation
import Metal
import MontartCore
import simd

private let SOURCE = #"""
#include <metal_stdlib>
using namespace metal;

struct Grid { int nx, ny, nz; float dt; float a, b, c, d; int count; int open; float time; float pad; };
struct Puff { float4 at; float4 vel; float4 color; };

static inline int at(constant Grid& g, int x, int y, int z) { return (z * g.ny + y) * g.nx + x; }
static inline int held(constant Grid& g, int x, int y, int z) { return at(g, clamp(x, 0, g.nx - 1), clamp(y, 0, g.ny - 1), clamp(z, 0, g.nz - 1)); }
static inline float hash(float3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
static inline float noise(float3 x) {
    float3 i = floor(x), f = fract(x); f = f * f * (3 - 2 * f);
    return mix(mix(mix(hash(i), hash(i + float3(1, 0, 0)), f.x), mix(hash(i + float3(0, 1, 0)), hash(i + float3(1, 1, 0)), f.x), f.y),
               mix(mix(hash(i + float3(0, 0, 1)), hash(i + float3(1, 0, 1)), f.x), mix(hash(i + float3(0, 1, 1)), hash(i + float3(1, 1, 1)), f.x), f.y), f.z);
}
template <typename T> static T sample(constant Grid& g, device const T* s, float3 p) {
    p = clamp(p, float3(0), float3(g.nx - 1, g.ny - 1, g.nz - 1));
    int3 i = int3(floor(p)); float3 f = p - float3(i);
    int x = i.x, y = i.y, z = i.z;
    T a = mix(mix(s[held(g, x, y, z)], s[held(g, x + 1, y, z)], f.x), mix(s[held(g, x, y + 1, z)], s[held(g, x + 1, y + 1, z)], f.x), f.y);
    T b = mix(mix(s[held(g, x, y, z + 1)], s[held(g, x + 1, y, z + 1)], f.x), mix(s[held(g, x, y + 1, z + 1)], s[held(g, x + 1, y + 1, z + 1)], f.x), f.y);
    return mix(a, b, f.z);
}
#define CELL uint3 id [[thread_position_in_grid]]
#define HERE int x = id.x, y = id.y, z = id.z, n = at(g, x, y, z)

kernel void advectVel(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device float4* out [[buffer(2)]], CELL) {
    HERE; out[n] = sample(g, v, float3(id) - v[n].xyz * g.dt);
}
// Smoke: what is carried is thickness and heat, in two numbers.
kernel void carry(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device const float2* s [[buffer(2)]], device float2* out [[buffer(3)]], CELL) {
    HERE; out[n] = sample(g, s, float3(id) - v[n].xyz * g.dt);
}
// Carry back again, and correct by half of the difference, but never past the neighbours it came from.
kernel void sharpen(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device const float2* s [[buffer(2)]], device const float2* fwd [[buffer(3)]], device float2* out [[buffer(4)]], CELL) {
    HERE; float3 from = float3(id) - v[n].xyz * g.dt;
    float2 back = sample(g, fwd, float3(id) + v[n].xyz * g.dt);
    float2 r = fwd[n] + 0.5 * (s[n] - back);
    int3 i = int3(floor(clamp(from, float3(0), float3(g.nx - 1, g.ny - 1, g.nz - 1))));
    float2 lo = s[held(g, i.x, i.y, i.z)], hi = lo;
    for (int k = 1; k < 8; k++) { float2 q = s[held(g, i.x + (k & 1), i.y + ((k >> 1) & 1), i.z + (k >> 2))]; lo = min(lo, q); hi = max(hi, q); }
    out[n] = clamp(r, lo, hi);
}
kernel void curl3(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device float4* out [[buffer(2)]], CELL) {
    HERE;
    float3 dx = v[held(g, x + 1, y, z)].xyz - v[held(g, x - 1, y, z)].xyz, dy = v[held(g, x, y + 1, z)].xyz - v[held(g, x, y - 1, z)].xyz, dz = v[held(g, x, y, z + 1)].xyz - v[held(g, x, y, z - 1)].xyz;
    float3 w = 0.5 * float3(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x);
    out[n] = float4(w, length(w));
}
kernel void forces(constant Grid& g [[buffer(0)]], device float4* v [[buffer(1)]], device float2* s [[buffer(2)]], device const float4* w [[buffer(3)]], constant Puff* e [[buffer(4)]], CELL) {
    HERE; float3 u = v[n].xyz; float2 q = s[n];
    // Swirls that the grid would smooth away are put back.
    float3 gr = float3(w[held(g, x + 1, y, z)].w - w[held(g, x - 1, y, z)].w, w[held(g, x, y + 1, z)].w - w[held(g, x, y - 1, z)].w, w[held(g, x, y, z + 1)].w - w[held(g, x, y, z - 1)].w);
    float l = length(gr); if (l > 1e-5) u += g.c * g.dt * cross(gr / l, w[n].xyz);
    u.y += (g.a * q.y - g.b * q.x) * g.dt;
    for (int i = 0; i < g.count; i++) {
        float3 d = float3(id) - e[i].at.xyz; float r = e[i].at.w, k = length(d) / r;
        if (k >= 1.3) continue;
        float ragged = noise(float3(id) * 0.35 + float3(0, -g.time * 3, float(i) * 9));
        float in = smoothstep(1.3, 0.5, k) * smoothstep(0.25, 0.75, ragged) * 2;
        q.x += e[i].color.x * in * g.dt; q.y = max(q.y, e[i].color.y * min(1.0, in));
        u = mix(u, e[i].vel.xyz, min(1.0, in));
        u += (float3(noise(float3(id) * 0.3 + g.time * 4), noise(float3(id) * 0.3 + 31), noise(float3(id) * 0.3 - g.time * 4)) - 0.5) * in * e[i].vel.w;
    }
    q.y *= exp(-g.d * g.dt);
    v[n] = float4(u, 0); s[n] = q;
}
kernel void divergence(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device float* out [[buffer(2)]], CELL) {
    HERE; float3 u = v[n].xyz;
    float l = x > 0 ? v[n - 1].x : -u.x, r = x < g.nx - 1 ? v[n + 1].x : -u.x;
    float d = y > 0 ? v[n - g.nx].y : -u.y, t = y < g.ny - 1 ? v[n + g.nx].y : (g.open ? u.y : -u.y);
    float b = z > 0 ? v[n - g.nx * g.ny].z : -u.z, f = z < g.nz - 1 ? v[n + g.nx * g.ny].z : -u.z;
    if (g.nz == 1) { b = 0; f = 0; }
    out[n] = 0.5 * (r - l + t - d + f - b);
}
kernel void jacobi(constant Grid& g [[buffer(0)]], device const float* p [[buffer(1)]], device const float* div [[buffer(2)]], device float* out [[buffer(3)]], CELL) {
    HERE;
    float sum = p[held(g, x - 1, y, z)] + p[held(g, x + 1, y, z)] + p[held(g, x, y - 1, z)] + (g.open && y == g.ny - 1 ? -p[n] : p[held(g, x, y + 1, z)]);
    float k = 4;
    if (g.nz > 1) { sum += p[held(g, x, y, z - 1)] + p[held(g, x, y, z + 1)]; k = 6; }
    out[n] = (sum - div[n]) / k;
}
kernel void project(constant Grid& g [[buffer(0)]], device float4* v [[buffer(1)]], device const float* p [[buffer(2)]], CELL) {
    HERE;
    float3 gr = 0.5 * float3(p[held(g, x + 1, y, z)] - p[held(g, x - 1, y, z)], p[held(g, x, y + 1, z)] - p[held(g, x, y - 1, z)], g.nz > 1 ? p[held(g, x, y, z + 1)] - p[held(g, x, y, z - 1)] : 0);
    float3 u = v[n].xyz - gr;
    if (x == 0 || x == g.nx - 1) u.x = 0;
    if (y == 0 || (y == g.ny - 1 && !g.open)) u.y = 0;
    if (g.nz > 1 && (z == 0 || z == g.nz - 1)) u.z = 0;
    v[n] = float4(u, 0);
}

// Flat ink: the dye is a color times how much, and how much.
kernel void carryInk(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device const float4* s [[buffer(2)]], device float4* out [[buffer(3)]], CELL) {
    HERE; out[n] = sample(g, s, float3(id) - v[n].xyz * g.dt);
}
kernel void sharpenInk(constant Grid& g [[buffer(0)]], device const float4* v [[buffer(1)]], device const float4* s [[buffer(2)]], device const float4* fwd [[buffer(3)]], device float4* out [[buffer(4)]], CELL) {
    HERE; float3 from = float3(id) - v[n].xyz * g.dt;
    float4 r = fwd[n] + 0.5 * (s[n] - sample(g, fwd, float3(id) + v[n].xyz * g.dt));
    int3 i = int3(floor(clamp(from, float3(0), float3(g.nx - 1, g.ny - 1, 0))));
    float4 a = s[held(g, i.x, i.y, 0)], b = s[held(g, i.x + 1, i.y, 0)], c = s[held(g, i.x, i.y + 1, 0)], d = s[held(g, i.x + 1, i.y + 1, 0)];
    out[n] = clamp(r, min(min(a, b), min(c, d)), max(max(a, b), max(c, d))) * exp(-g.d * g.dt);
}
kernel void stir(constant Grid& g [[buffer(0)]], device float4* v [[buffer(1)]], device float4* s [[buffer(2)]], device const float4* w [[buffer(3)]], constant Puff* e [[buffer(4)]], CELL) {
    HERE; float3 u = v[n].xyz; float4 q = s[n];
    float3 gr = float3(abs(w[held(g, x + 1, y, 0)].z) - abs(w[held(g, x - 1, y, 0)].z), abs(w[held(g, x, y + 1, 0)].z) - abs(w[held(g, x, y - 1, 0)].z), 0);
    float l = length(gr); if (l > 1e-5) u += g.c * g.dt * cross(gr / l, float3(0, 0, w[n].z));
    for (int i = 0; i < g.count; i++) {
        float2 d = float2(id.xy) - e[i].at.xy; float r = e[i].at.w, k = length(d) / r;
        if (k >= 1.5) continue;
        float soft = exp(-k * k * 2.2);
        float streak = 0.35 + 1.3 * smoothstep(0.3, 0.7, noise(float3(float2(id.xy) * 3.2 / r, g.time * 2.5 + float(i) * 7)));
        float add = soft * streak * e[i].color.w * g.dt * 5;
        q += float4(e[i].color.rgb, 1) * add;
        float2 turn = float2(-d.y, d.x) / r * e[i].at.z;
        u.xy = mix(u.xy, e[i].vel.xy + turn, min(1.0, soft * g.dt * 14));
    }
    if (q.w > 2.2) q *= 2.2 / q.w;
    v[n] = float4(u, 0); s[n] = q;
}
kernel void shadeInk(constant Grid& g [[buffer(0)]], device const float4* s [[buffer(1)]], device uchar4* out [[buffer(2)]], CELL) {
    HERE; float4 q = s[n];
    float m = q.w, mx = s[held(g, x + 2, y, 0)].w - s[held(g, x - 2, y, 0)].w, my = s[held(g, x, y + 2, 0)].w - s[held(g, x, y - 2, 0)].w;
    float3 base = m > 1e-4 ? q.rgb / m : float3(0);
    // Lit from the upper left as if the thickness were a height; thin edges glow, thick folds are deep.
    float3 nn = normalize(float3(-mx * 2.2, -my * 2.2, 1));
    float light = dot(nn, normalize(float3(-0.5, -0.65, 0.57)));
    float a = 1 - exp(-m * 2.6);
    float grey = dot(base, float3(0.3, 0.6, 0.1));
    base = clamp(mix(float3(grey), base, 1.0 + 0.45 * smoothstep(0.2, 1.6, m)), 0.0, 1.0);
    float3 col = base * (0.55 + 0.6 * max(light, 0.0)) + base * base * 0.25 * smoothstep(0.6, 0.0, m);
    col += pow(max(light, 0.0), 14.0) * 0.28 * a;
    col = clamp(col, 0.0, 1.0);
    out[n] = uchar4(float4(col * a, a) * 255.0 + 0.5);
}

kernel void react(constant Grid& g [[buffer(0)]], device const float2* s [[buffer(1)]], device float2* out [[buffer(2)]], CELL) {
    int x = id.x, y = id.y, w = g.nx, h = g.ny, n = y * w + x;
    int l = (x + w - 1) % w, r = (x + 1) % w, u = (y + h - 1) % h, d = (y + 1) % h;
    float2 c = s[n];
    float2 lap = 0.2 * (s[y * w + l] + s[y * w + r] + s[u * w + x] + s[d * w + x]) + 0.05 * (s[u * w + l] + s[u * w + r] + s[d * w + l] + s[d * w + r]) - c;
    float uvv = c.x * c.y * c.y;
    out[n] = clamp(c + float2(1.0 * lap.x - uvv + g.a * (1 - c.x), 0.5 * lap.y + uvv - (g.a + g.b) * c.y), 0.0, 1.0);
}
kernel void shadeReact(constant Grid& g [[buffer(0)]], device const float2* s [[buffer(1)]], device uchar4* out [[buffer(2)]], constant Puff* e [[buffer(3)]], CELL) {
    HERE; float v = s[n].y;
    float dx = s[held(g, x + 1, y, 0)].y - s[held(g, x - 1, y, 0)].y, dy = s[held(g, x, y + 1, 0)].y - s[held(g, x, y - 1, 0)].y;
    float3 nn = normalize(float3(-dx * 9, -dy * 9, 1));
    float light = max(0.0, dot(nn, normalize(float3(-0.5, -0.6, 0.62))));
    float k = smoothstep(0.08, 0.34, v);
    float3 col = mix(e[0].color.rgb, e[1].color.rgb, smoothstep(0.0, 0.6, k));
    col = mix(col, e[2].color.rgb, smoothstep(0.55, 1.0, k));
    col *= 0.6 + 0.55 * light;
    col += pow(light, 22.0) * 0.4 * k;
    float a = g.open ? smoothstep(0.04, 0.2, v) : 1.0;
    out[n] = uchar4(float4(clamp(col, 0.0, 1.0) * a, a) * 255.0 + 0.5);
}

// Water: points that carry their own motion, meeting on a grid. Sums are whole numbers so that order does not matter.
struct Drop { float4 p; float4 v; float4 c0; float4 c1; float4 c2; };
struct Tank { int nx, ny, nz; float dt; float gravity, stiff, viscosity, time; int count; int balls; float pad0, pad1; };
struct Sphere { float4 at; float4 vel; };
constant float FIXED = 65536.0;

kernel void clearTank(device int* m [[buffer(0)]], uint id [[thread_position_in_grid]]) { m[id] = 0; }
static inline void weights(float3 p, thread int3& base, thread float3 w[3], thread float3& f) {
    base = int3(floor(p - 0.5)); f = p - float3(base);
    w[0] = 0.5 * (1.5 - f) * (1.5 - f); w[1] = 0.75 - (f - 1) * (f - 1); w[2] = 0.5 * (f - 0.5) * (f - 0.5);
}
kernel void scatter(constant Tank& g [[buffer(0)]], device Drop* drops [[buffer(1)]], device atomic_int* cells [[buffer(2)]], uint id [[thread_position_in_grid]]) {
    Drop d = drops[id];
    if (d.p.w > g.time) return;
    int3 base; float3 w[3], f; weights(d.p.xyz, base, w, f);
    float J = d.v.w;
    float3x3 C = float3x3(d.c0.xyz, d.c1.xyz, d.c2.xyz);
    float pressure = g.stiff * (J - 1);
    float3x3 A = C * 1.0 + float3x3(float3(-g.dt * 4 * pressure, 0, 0), float3(0, -g.dt * 4 * pressure, 0), float3(0, 0, -g.dt * 4 * pressure));
    A += (C + transpose(C)) * (-g.viscosity * g.dt * 4);
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) for (int k = 0; k < 3; k++) {
        float wt = w[i].x * w[j].y * w[k].z;
        float3 to = float3(i, j, k) - f;
        float3 mv = wt * (d.v.xyz + A * to);
        int3 c = base + int3(i, j, k);
        int n = ((c.z * g.ny + c.y) * g.nx + c.x) * 4;
        atomic_fetch_add_explicit(&cells[n], int(mv.x * FIXED), memory_order_relaxed);
        atomic_fetch_add_explicit(&cells[n + 1], int(mv.y * FIXED), memory_order_relaxed);
        atomic_fetch_add_explicit(&cells[n + 2], int(mv.z * FIXED), memory_order_relaxed);
        atomic_fetch_add_explicit(&cells[n + 3], int(wt * FIXED), memory_order_relaxed);
    }
}
kernel void settle(constant Tank& g [[buffer(0)]], device const int* cells [[buffer(1)]], device float4* v [[buffer(2)]], constant Sphere* b [[buffer(3)]], CELL) {
    int x = id.x, y = id.y, z = id.z, n = (z * g.ny + y) * g.nx + x;
    float m = cells[n * 4 + 3] / FIXED;
    float3 u = float3(0);
    if (m > 0) {
        u = float3(cells[n * 4], cells[n * 4 + 1], cells[n * 4 + 2]) / FIXED / m;
        u.y -= g.gravity * g.dt;
        if ((x < 3 && u.x < 0) || (x > g.nx - 4 && u.x > 0)) u.x = 0;
        if ((y < 3 && u.y < 0) || (y > g.ny - 4 && u.y > 0)) u.y = 0;
        if ((z < 3 && u.z < 0) || (z > g.nz - 4 && u.z > 0)) u.z = 0;
        for (int i = 0; i < g.balls; i++) {
            float3 d = float3(id) - b[i].at.xyz; float l = length(d);
            if (l < b[i].at.w && l > 1e-3) {
                float3 out = d / l, rel = u - b[i].vel.xyz; float into = dot(rel, out);
                if (into < 0) u -= out * into;
            }
        }
    }
    v[n] = float4(u, m);
}
kernel void gather(constant Tank& g [[buffer(0)]], device Drop* drops [[buffer(1)]], device const float4* v [[buffer(2)]], uint id [[thread_position_in_grid]]) {
    Drop d = drops[id];
    if (d.p.w > g.time) return;
    int3 base; float3 w[3], f; weights(d.p.xyz, base, w, f);
    float rho = 0;
    float3 nv = float3(0), c0 = float3(0), c1 = float3(0), c2 = float3(0);
    for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) for (int k = 0; k < 3; k++) {
        float wt = w[i].x * w[j].y * w[k].z;
        float3 to = float3(i, j, k) - f;
        int3 c = base + int3(i, j, k);
        float3 q = wt * v[(c.z * g.ny + c.y) * g.nx + c.x].xyz;
        rho += wt * v[(c.z * g.ny + c.y) * g.nx + c.x].w;
        nv += q; c0 += 4 * q * to.x; c1 += 4 * q * to.y; c2 += 4 * q * to.z;
    }
    float J = d.v.w * (1 + g.dt * (c0.x + c1.y + c2.z));
    // Where they have crowded more than still water does, say so, or the sums drift and it slowly shrinks.
    if (rho > 8.6) J = mix(J, min(J, 8.6 / rho), 0.02);
    float3 p = d.p.xyz + nv * g.dt;
    p = clamp(p, float3(1.5), float3(g.nx, g.ny, g.nz) - 2.5);
    drops[id].p = float4(p, d.p.w);
    drops[id].v = float4(nv, clamp(J, 0.6, 1.4));
    drops[id].c0 = float4(c0, 0); drops[id].c1 = float4(c1, 0); drops[id].c2 = float4(c2, 0);
}
"""#

/// The graphics chip and our kernels, made once.
private final class Gpu {
    let device: MTLDevice, queue: MTLCommandQueue, library: MTLLibrary
    private var made: [String: MTLComputePipelineState] = [:]
    private let lock = NSLock()
    static let shared: Result<Gpu, Error> = Result { try Gpu() }
    static func get() throws -> Gpu { try shared.get() }
    private init() throws {
        guard let d = MTLCreateSystemDefaultDevice(), let q = d.makeCommandQueue() else { throw EditError("this Mac has no graphics chip to simulate fluids on") }
        device = d; queue = q
        let o = MTLCompileOptions(); o.fastMathEnabled = false
        library = try d.makeLibrary(source: SOURCE, options: o)
    }
    func pipeline(_ name: String) throws -> MTLComputePipelineState {
        lock.lock(); defer { lock.unlock() }
        if let p = made[name] { return p }
        guard let f = library.makeFunction(name: name) else { throw EditError("there is no kernel called \(name)") }
        let p = try device.makeComputePipelineState(function: f)
        made[name] = p
        return p
    }
    func buffer(_ bytes: Int) throws -> MTLBuffer {
        guard let b = device.makeBuffer(length: max(16, bytes), options: .storageModeShared) else { throw EditError("there is no room for the fluid: make res smaller") }
        memset(b.contents(), 0, b.length)
        return b
    }
}

/// One run of work on the chip. Each call is one kernel over a grid.
private struct Work {
    let buffer: MTLCommandBuffer, encoder: MTLComputeCommandEncoder
    init(_ gpu: Gpu) {
        buffer = gpu.queue.makeCommandBuffer()!; encoder = buffer.makeComputeCommandEncoder()!
    }
    func run<C>(_ p: MTLComputePipelineState, _ size: (Int, Int, Int), _ constants: inout C, _ buffers: [MTLBuffer], extra: [SIMD4<Float>]? = nil) {
        encoder.setComputePipelineState(p)
        encoder.setBytes(&constants, length: MemoryLayout<C>.stride, index: 0)
        for (i, b) in buffers.enumerated() { encoder.setBuffer(b, offset: 0, index: i + 1) }
        if let extra { extra.withUnsafeBytes { encoder.setBytes($0.baseAddress!, length: $0.count, index: buffers.count + 1) } }
        let w = p.threadExecutionWidth, h = max(1, p.maxTotalThreadsPerThreadgroup / w)
        encoder.dispatchThreads(MTLSize(width: size.0, height: size.1, depth: size.2), threadsPerThreadgroup: MTLSize(width: w, height: min(h, 8), depth: 1))
    }
    func wipe(_ p: MTLComputePipelineState, _ b: MTLBuffer, _ n: Int) {
        encoder.setComputePipelineState(p)
        encoder.setBuffer(b, offset: 0, index: 0)
        encoder.dispatchThreads(MTLSize(width: n, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: p.threadExecutionWidth, height: 1, depth: 1))
    }
    func end() {
        encoder.endEncoding(); buffer.commit(); buffer.waitUntilCompleted()
    }
}

private struct Grid { var nx: Int32, ny: Int32, nz: Int32, dt: Float; var a: Float = 0, b: Float = 0, c: Float = 0, d: Float = 0; var count: Int32 = 0, open: Int32 = 0; var time: Float = 0, pad: Float = 0 }

private func copy(_ b: MTLBuffer) -> Data { Data(bytes: b.contents(), count: b.length) }
private func restore(_ d: Data, _ b: MTLBuffer) { d.withUnsafeBytes { _ = memcpy(b.contents(), $0.baseAddress!, min($0.count, b.length)) } }

// MARK: smoke and fire

final class SmokeSim: Simulation {
    private struct Emitter { var path: Path3; var r: Float; var from, to: Double; var amount, heat: Float; var vel: SIMD3<Float>; var shake: Float }
    private let gpu: Gpu
    private let size: SIMD3<Int32>, low: SIMD3<Float>, cell: Float
    private var vel, vel2, s, s2, s3, w, div, p, p2: MTLBuffer
    private var take: Recording<[Data]>!
    /// How much there should be, kept so that carrying it round the grid neither loses nor makes any.
    private var mass: Float = 0
    private var last: (k: Int, v: Volume)? = nil

    /// Fire shines by its heat; smoke only rises by it.
    let burns: Bool
    init(_ a: JSON, fire: Bool) throws {
        burns = fire
        gpu = try Gpu.get()
        let box = simd_clamp(a.vector("size", fire ? SIMD3(1.2, 2, 1.2) : SIMD3(2, 3, 2)), SIMD3(repeating: 0.05), SIMD3(repeating: 200))
        let res = a.count("res", 64, 8...128)
        cell = simd_reduce_max(box) / Float(res)
        let n = SIMD3<Int32>(max(4, Int32((box.x / cell).rounded())), max(4, Int32((box.y / cell).rounded())), max(4, Int32((box.z / cell).rounded())))
        size = n
        let mid = a.place("at", SIMD3(0, box.y / 2, 0))
        low = mid - SIMD3(Float(n.x), Float(n.y), Float(n.z)) * cell / 2
        let cells = Int(n.x) * Int(n.y) * Int(n.z), seconds = a.seconds, dt = 1.0 / 30
        try budget(Double(cells) * seconds / dt, 3e8, "res or seconds")
        vel = try gpu.buffer(cells * 16); vel2 = try gpu.buffer(cells * 16); w = try gpu.buffer(cells * 16)
        s = try gpu.buffer(cells * 8); s2 = try gpu.buffer(cells * 8); s3 = try gpu.buffer(cells * 8)
        div = try gpu.buffer(cells * 4); p = try gpu.buffer(cells * 4); p2 = try gpu.buffer(cells * 4)
        var list = try a.list("emitters", 16)
        if list.isEmpty { list = [.object([:])] }
        let emitters: [Emitter] = try list.map { e in
            let r = Float(e.number("r", Double(box.x) * (fire ? 0.14 : 0.12), 0.005...100))
            return try Emitter(path: Path3(e, e.place("at", SIMD3(mid.x, mid.y - box.y / 2 + r * 1.6, mid.z))), r: r, from: e.number("from", 0), to: e.number("to", 1e9),
                               amount: Float(e.number("amount", fire ? 2 : 4, 0...100)), heat: Float(e.number("heat", fire ? 1 : 0.6, 0...10)),
                               vel: e.place("velocity", SIMD3(0, fire ? 0.6 : 0.4, 0)), shake: Float(e.number("shake", fire ? 1.2 : 1, 0...20)))
        }
        let buoyancy = Float(a.number("buoyancy", fire ? 6 : 8, -50...50)), weight = Float(a.number("weight", 0.05, -10...10))
        let swirl = Float(a.number("swirl", 9, 0...60)), cool = Float(a.number("cool", fire ? 2.2 : 0.6, 0...60)), fade = Float(a.number("fade", fire ? 0.5 : 0.05, 0...10))
        let open = a.flag("open")
        let names = ["advectVel", "curl3", "forces", "divergence", "jacobi", "project", "carry", "sharpen"]
        let k = try names.map { try gpu.pipeline($0) }
        let count = (Int(n.x), Int(n.y), Int(n.z)), h = cell
        take = Recording(seconds: seconds, dt: dt, bytes: cells * 28,
                    save: { [unowned self] in [copy(vel), copy(s), copy(p), withUnsafeBytes(of: mass) { Data($0) }] },
                    load: { [unowned self] d in restore(d[0], vel); restore(d[1], s); restore(d[2], p); mass = d[3].withUnsafeBytes { $0.load(as: Float.self) } }) { [unowned self] step, _ in
            let t = Double(step) * dt
            var g = Grid(nx: n.x, ny: n.y, nz: n.z, dt: Float(dt), a: buoyancy / h, b: weight / h, c: swirl, d: cool, time: Float(t))
            g.open = open ? 1 : 0
            var puffs: [SIMD4<Float>] = []
            for e in emitters where t >= e.from && t < e.to {
                let at = (e.path.at(t).at - low) / h - SIMD3(repeating: 0.5)
                puffs += [SIMD4(at, max(1, e.r / h)), SIMD4(e.vel / h, e.shake / h), SIMD4(e.amount, e.heat, 0, 0)]
                g.count += 1
            }
            if puffs.isEmpty { puffs = [.zero, .zero, .zero] }
            var work = Work(gpu)
            work.run(k[0], count, &g, [vel, vel2])
            work.run(k[1], count, &g, [vel2, w])
            work.run(k[2], count, &g, [vel2, s, w], extra: puffs)
            work.run(k[3], count, &g, [vel2, div])
            for _ in 0..<20 { work.run(k[4], count, &g, [p, div, p2]); work.run(k[4], count, &g, [p2, div, p]) }
            work.run(k[5], count, &g, [vel2, p])
            work.end()
            (vel, vel2) = (vel2, vel)
            // What there is now, with what the emitters have just added.
            let added = total(s)
            work = Work(gpu)
            work.run(k[6], count, &g, [vel, s, s2])
            work.run(k[7], count, &g, [vel, s, s2, s3])
            work.end()
            (s, s3) = (s3, s)
            mass = added * exp(-fade * Float(dt))
            let now = total(s)
            // Carrying on a grid loses a little each step: give it back, unless the top is open and it truly left.
            if now > 1e-6 {
                let fix = open ? exp(-fade * Float(dt)) : mass / now
                let q = s.contents().assumingMemoryBound(to: Float.self)
                var by = fix
                vDSP_vsmul(q, 2, &by, q, 2, vDSP_Length(cells))
                if open { mass = now * fix }
            }
        }
    }
    private func total(_ b: MTLBuffer) -> Float {
        var sum: Float = 0
        vDSP_sve(b.contents().assumingMemoryBound(to: Float.self), 2, &sum, vDSP_Length(b.length / 8))
        return sum
    }
    private func fields(_ k: Int) -> (density: [Float], heat: [Float]) {
        take.go(k)
        let cells = s.length / 8, q = s.contents().assumingMemoryBound(to: Float.self)
        var d = [Float](repeating: 0, count: cells), h = d
        var one: Float = 1
        vDSP_vsmul(q, 2, &one, &d, 1, vDSP_Length(cells))
        vDSP_vsmul(q + 1, 2, &one, &h, 1, vDSP_Length(cells))
        return (d, h)
    }
    func volume(at t: Double) -> Volume? {
        let (k, f) = take.place(t), near = f < 0.5 ? k : k + 1
        if let last, last.k == near { return last.v }
        let q = fields(near)
        let v = Volume(size: size, low: low, cell: cell, density: q.density, heat: q.heat)
        last = (near, v)
        return v
    }
}

// MARK: flat ink

final class InkSim: Simulation {
    private struct Source { var path: Path3; var r: Float; var color: SIMD4<Float>; var push: SIMD2<Float>; var swirl: Float; var from, to: Double }
    private let gpu: Gpu
    private var vel, vel2, s, s2, s3, w, div, p, p2: MTLBuffer
    private let out: MTLBuffer
    private var take: Recording<[Data]>!
    private let nx, ny: Int
    private let shade: MTLComputePipelineState

    init(_ a: JSON) throws {
        gpu = try Gpu.get()
        let flat = Flat(a)
        let nx = a.count("res", 768, 64...1920), ny = max(16, Int((Double(nx) * flat.h / flat.w).rounded()))
        self.nx = nx; self.ny = ny
        let cells = nx * ny, dt = 1.0 / 30
        if ny > 2160 { throw EditError("ink is too tall for that res: make res smaller") }
        try budget(Double(cells) * flat.seconds / dt, 1.5e9, "res or seconds")
        vel = try gpu.buffer(cells * 16); vel2 = try gpu.buffer(cells * 16); w = try gpu.buffer(cells * 16)
        s = try gpu.buffer(cells * 16); s2 = try gpu.buffer(cells * 16); s3 = try gpu.buffer(cells * 16)
        div = try gpu.buffer(cells * 4); p = try gpu.buffer(cells * 4); p2 = try gpu.buffer(cells * 4)
        out = try gpu.buffer(cells * 4)
        shade = try gpu.pipeline("shadeInk")
        let scale = Float(Double(nx) / flat.w), W = Float(flat.w), H = Float(flat.h)
        let colors = palette(a, ["#ff3d7f", "#2ad4ff", "#ffc23d", "#8c5cff"])
        var sources: [Source] = try a.list("sources", 16).enumerated().map { i, e in
            let at = e.pair("at", SIMD2(W / 2, H / 2))
            return try Source(path: Path3(e, SIMD3(at.x, at.y, 0)), r: Float(e.number("r", 60, 2...2000)), color: tint(e["color"], colors[i % colors.count]),
                              push: e.pair("push", SIMD2(0, 0)), swirl: Float(e.number("swirl", 0, -5000...5000)), from: e.number("from", 0), to: e.number("to", 1e9))
        }
        if sources.isEmpty {
            // Three jets that circle the middle and fold into each other.
            for i in 0..<3 {
                var keys: [JSON] = []
                var t = 0.0
                while t <= flat.seconds + 0.25 && keys.count < 480 {
                    let q = Double(i) * 2.0944 + t * 0.9, rad = flat.h * (0.3 - 0.09 * sin(t * 0.7 + Double(i)))
                    keys.append(.arr([.num(t), .arr([.num(flat.w / 2 + cos(q) * rad * 1.45), .num(flat.h / 2 + sin(q) * rad)])]))
                    t += 0.25
                }
                sources.append(Source(path: try Path3(.object(["keys": .arr(keys)]), .zero), r: H * 0.045, color: colors[i], push: .zero, swirl: i == 1 ? -260 : 260, from: 0, to: 1e9))
            }
        }
        let curl = Float(a.number("curl", 18, 0...100)), fade = Float(a.number("fade", 0.08, 0...10))
        let k = try ["advectVel", "curl3", "stir", "divergence", "jacobi", "project", "carryInk", "sharpenInk"].map { try gpu.pipeline($0) }
        let count = (nx, ny, 1), list = sources
        take = Recording(seconds: flat.seconds, dt: dt, bytes: cells * 36,
                    save: { [unowned self] in [copy(vel), copy(s), copy(p)] },
                    load: { [unowned self] d in restore(d[0], vel); restore(d[1], s); restore(d[2], p) }) { [unowned self] step, _ in
            let t = Double(step) * dt
            var g = Grid(nx: Int32(nx), ny: Int32(ny), nz: 1, dt: Float(dt), c: curl * scale, d: fade, time: Float(t))
            var puffs: [SIMD4<Float>] = []
            for e in list where t >= e.from && t < e.to {
                let at = e.path.at(t).at, next = e.path.at(t + dt).at
                // A source that moves drags the ink with it, and jets back the way it came.
                let move = SIMD2(next.x - at.x, next.y - at.y) / Float(dt)
                let push = e.push - move * 0.45
                puffs += [SIMD4(at.x * scale, at.y * scale, e.swirl * scale, max(1, e.r * scale)), SIMD4(push.x * scale, push.y * scale, 0, 0), e.color]
                g.count += 1
            }
            if puffs.isEmpty { puffs = [.zero, .zero, .zero] }
            let work = Work(gpu)
            work.run(k[0], count, &g, [vel, vel2])
            work.run(k[1], count, &g, [vel2, w])
            work.run(k[2], count, &g, [vel2, s, w], extra: puffs)
            work.run(k[3], count, &g, [vel2, div])
            for _ in 0..<20 { work.run(k[4], count, &g, [p, div, p2]); work.run(k[4], count, &g, [p2, div, p]) }
            work.run(k[5], count, &g, [vel2, p])
            work.run(k[6], count, &g, [vel2, s, s2])
            work.run(k[7], count, &g, [vel2, s, s2, s3])
            work.end()
            (vel, vel2) = (vel2, vel)
            (s, s3) = (s3, s)
        }
    }
    func picture(at t: Double, size: CGSize) -> CIImage? {
        let (k, f) = take.place(t)
        take.go(f < 0.5 ? k : k + 1)
        var g = Grid(nx: Int32(nx), ny: Int32(ny), nz: 1, dt: 0)
        let work = Work(gpu)
        work.run(shade, (nx, ny, 1), &g, [s, out])
        work.end()
        return picture8(out, nx, ny, size)
    }
}

/// A finished picture of premultiplied bytes, made the size asked.
private func picture8(_ b: MTLBuffer, _ w: Int, _ h: Int, _ size: CGSize) -> CIImage {
    let i = CIImage(bitmapData: copy(b), bytesPerRow: w * 4, size: CGSize(width: w, height: h), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
    let tw = max(2, size.width.rounded()), th = max(2, size.height.rounded())
    return i.clampedToExtent().transformed(by: CGAffineTransform(scaleX: tw / CGFloat(w), y: th / CGFloat(h)), highQualityDownsample: true).cropped(to: CGRect(x: 0, y: 0, width: tw, height: th))
}

// MARK: reaction and diffusion

final class ReactionSim: Simulation {
    private let gpu: Gpu
    private var s, s2: MTLBuffer
    private let out: MTLBuffer
    private var take: Recording<Data>!
    private let nx, ny: Int
    private let shade: MTLComputePipelineState
    private let colors: [SIMD4<Float>], clear: Bool

    init(_ a: JSON) throws {
        gpu = try Gpu.get()
        let flat = Flat(a)
        let nx = a.count("res", 480, 64...1280), ny = max(16, Int((Double(nx) * flat.h / flat.w).rounded()))
        self.nx = nx; self.ny = ny
        let cells = nx * ny, dt = 1.0 / 30, speed = a.number("speed", 1, 0.05...4)
        let turns = max(2, Int((24 * speed).rounded()) / 2 * 2)
        if ny > 1440 { throw EditError("reaction is too tall for that res: make res smaller") }
        try budget(Double(cells) * flat.seconds / dt * Double(turns), 2.5e10, "res, speed or seconds")
        s = try gpu.buffer(cells * 8); s2 = try gpu.buffer(cells * 8); out = try gpu.buffer(cells * 4)
        shade = try gpu.pipeline("shadeReact")
        let c = palette(a, ["#07121f", "#1f8f8a", "#f4e9c1"])
        colors = [c[0], c[min(1, c.count - 1)], c[c.count - 1]]
        clear = a.flag("clear", true)
        let looks: [String: (Float, Float)] = ["coral": (0.0545, 0.062), "spots": (0.035, 0.065), "worms": (0.046, 0.063), "mitosis": (0.0367, 0.0649)]
        let look = a.words("look", "coral")
        guard let (feed, kill) = looks[look] else { throw EditError("look is 'coral', 'spots', 'worms' or 'mitosis'") }
        let q = s.contents().assumingMemoryBound(to: SIMD2<Float>.self)
        for i in 0..<cells { q[i] = SIMD2(1, 0) }
        var r = Chance(a.seed)
        func seed(_ x: Int, _ y: Int, _ rad: Int) {
            for dy in -rad...rad { for dx in -rad...rad where dx * dx + dy * dy <= rad * rad { q[((y + dy + ny * 4) % ny) * nx + (x + dx + nx * 4) % nx] = SIMD2(0.5, 0.25 + r.next() * 0.1) } }
        }
        let word = a.words("word")
        if word.isEmpty {
            for _ in 0..<a.count("spots", 18, 1...400) { seed(Int(r.next() * Float(nx)), Int(r.next() * Float(ny)), 3 + Int(r.next() * 4)) }
        } else {
            for p in try letterPoints(word, height: Float(ny) * 0.42, 1600, a.seed, most: Float(nx) * 0.9) { seed(nx / 2 + Int(p.x), ny / 2 - Int(p.y), 2) }
        }
        let step = try gpu.pipeline("react")
        take = Recording(seconds: flat.seconds, dt: dt, bytes: cells * 8, save: { [unowned self] in copy(s) }, load: { [unowned self] in restore($0, s) }) { [unowned self] _, _ in
            var g = Grid(nx: Int32(nx), ny: Int32(ny), nz: 1, dt: 1, a: feed, b: kill)
            let work = Work(gpu)
            for _ in 0..<turns / 2 { work.run(step, (nx, ny, 1), &g, [s, s2]); work.run(step, (nx, ny, 1), &g, [s2, s]) }
            work.end()
        }
    }
    func picture(at t: Double, size: CGSize) -> CIImage? {
        let (k, f) = take.place(t)
        take.go(f < 0.5 ? k : k + 1)
        var g = Grid(nx: Int32(nx), ny: Int32(ny), nz: 1, dt: 0)
        g.open = clear ? 1 : 0
        let work = Work(gpu)
        work.run(shade, (nx, ny, 1), &g, [s, out], extra: colors.flatMap { [.zero, .zero, $0] })
        work.end()
        return picture8(out, nx, ny, size)
    }
}

// MARK: water

private struct Drop { var p: SIMD4<Float>; var v: SIMD4<Float>; var c0: SIMD4<Float> = .zero; var c1: SIMD4<Float> = .zero; var c2: SIMD4<Float> = .zero }
private struct Tank { var nx: Int32, ny: Int32, nz: Int32, dt: Float, gravity: Float, stiff: Float, viscosity: Float, time: Float; var count: Int32, balls: Int32, pad0: Float = 0, pad1: Float = 0 }

/// Water as many small points that meet on a grid; its skin is found again for each moment asked.
final class WaterSim: Simulation {
    private let gpu: Gpu
    private let drops, cells, grid: MTLBuffer
    private var take: Recording<Data>!
    private let n: SIMD3<Int32>, low: SIMD3<Float>, cell: Float, count: Int
    private let color: SIMD3<Float>
    private var last: (k: Int, m: Mesh)? = nil

    init(_ a: JSON) throws {
        gpu = try Gpu.get()
        let box = simd_clamp(a.vector("size", SIMD3(1.6, 1.2, 1)), SIMD3(repeating: 0.05), SIMD3(repeating: 100))
        let res = a.count("res", 32, 12...64)
        cell = simd_reduce_max(box) / Float(res)
        let h = cell
        // Three cells of wall on each side.
        let n = SIMD3<Int32>(Int32((box.x / h).rounded()) + 6, Int32((box.y / h).rounded()) + 6, Int32((box.z / h).rounded()) + 6)
        self.n = n
        let mid = a.place("at", SIMD3(0, box.y / 2, 0)), corner = mid - box / 2
        let origin = corner - SIMD3(repeating: 2.5 * h)
        low = origin
        color = linearLight(tint(a["color"], SIMD4(0.35, 0.68, 0.9, 1)))
        let seconds = a.seconds
        var r = Chance(a.seed), points: [Drop] = []
        var blocks = try a.list("blocks", 20)
        let pour = a["pour"]
        if blocks.isEmpty && (pour == nil || pour!.isNull) {
            blocks = [.object(["at": .arr([.num(Double(corner.x + box.x * 0.2)), .num(Double(corner.y + box.y * 0.36)), .num(Double(mid.z))]),
                               "size": .arr([.num(Double(box.x * 0.4)), .num(Double(box.y * 0.72)), .num(Double(box.z))])])]
        }
        // Eight points to a cell.
        let gap = Float(0.5), most = 80_000
        func inGrid(_ p: SIMD3<Float>) -> SIMD3<Float> { simd_clamp((p - origin) / h, SIMD3(repeating: 2.5), SIMD3(Float(n.x), Float(n.y), Float(n.z)) - 3.5) }
        for b in blocks {
            let size = simd_clamp(b.vector("size", box * 0.4), SIMD3(repeating: h), box), at = b.place("at", mid)
            let lo = inGrid(at - size / 2), hi = inGrid(at + size / 2)
            let m = SIMD3<Int>(Int((hi.x - lo.x) / gap), Int((hi.y - lo.y) / gap), Int((hi.z - lo.z) / gap))
            if m.x < 1 || m.y < 1 || m.z < 1 { continue }
            if points.count + m.x * m.y * m.z > most { throw EditError("too much water: make res or the blocks smaller") }
            for z in 0..<m.z { for y in 0..<m.y { for x in 0..<m.x {
                let p = lo + (SIMD3(Float(x), Float(y), Float(z)) + SIMD3(0.5, 0.5, 0.5) + SIMD3(r.next(-0.15, 0.15), r.next(-0.15, 0.15), r.next(-0.15, 0.15))) * gap
                points.append(Drop(p: SIMD4(p, 0), v: SIMD4(0, 0, 0, 1)))
            } } }
        }
        if let q = pour, !q.isNull {
            let radius = Float(q.number("r", Double(box.x) * 0.07, Double(h)...Double(box.x))), at = q.place("at", SIMD3(mid.x, corner.y + box.y * 0.85, mid.z))
            let vel = q.place("velocity", SIMD3(0, -1, 0)), from = q.number("from", 0, 0...seconds), to = q.number("to", from + 2, from...seconds)
            let speed = max(0.2, simd_length(vel)), along = vel / speed
            let side = abs(along.y) < 0.9 ? simd_normalize(simd_cross(along, SIMD3(0, 1, 0))) : SIMD3<Float>(1, 0, 0), up = simd_cross(along, side)
            // Enough points each second to fill the pipe at this speed.
            let each = Double(.pi * radius * radius * speed / (h * h * h) * 8)
            let total = Int(each * (to - from))
            if points.count + total > most { throw EditError("too much water poured: make r, the time or res smaller") }
            for i in 0..<total {
                let rad = radius * r.next().squareRoot(), q = r.next(0, 6.2832)
                let p = at + side * cos(q) * rad + up * sin(q) * rad + along * r.next(0, 0.5 * h)
                points.append(Drop(p: SIMD4(inGrid(p), Float(from + Double(i) / each)), v: SIMD4(vel / h, 1)))
            }
        }
        if points.isEmpty { throw EditError("there is no water: give blocks or pour") }
        count = points.count
        let gravity = Float(a.number("gravity", 9.81, -50...50))
        // Stiff enough that a column of this height is squeezed by only a few parts in a hundred.
        let sound = max(6, (abs(gravity) * box.y * 25).squareRoot())
        let fine = Double(0.35 * h / (sound + 3)), frame = 1.0 / 60
        let subs = max(1, Int((frame / fine).rounded(.up)))
        let total = Int(n.x) * Int(n.y) * Int(n.z)
        try budget(seconds / frame * Double(subs) * Double(count + total / 4), 6e8, "res or seconds")
        let first = try gpu.buffer(count * MemoryLayout<Drop>.stride)
        points.withUnsafeBytes { _ = memcpy(first.contents(), $0.baseAddress!, $0.count) }
        drops = first
        cells = try gpu.buffer(total * 16); grid = try gpu.buffer(total * 16)
        let balls: [(path: Path3, r: Float)] = try a.list("balls", 8).map { (try Path3($0, $0.place("at", mid)), Float($0.number("r", 0.15, 0.01...20))) }
        let k = try ["clearTank", "scatter", "settle", "gather"].map { try gpu.pipeline($0) }
        let viscosity = Float(a.number("viscosity", 0.02, 0...2)) * 0.1 / (h * h), count = self.count
        take = Recording(seconds: seconds, dt: frame, bytes: drops.length, save: { [unowned self] in copy(drops) }, load: { [unowned self] in restore($0, drops) }) { [unowned self] step, _ in
            let work = Work(gpu)
            let dt = Float(frame) / Float(subs)
            for sub in 0..<subs {
                let t = Double(step) * frame + Double(sub) * Double(dt)
                var tank = Tank(nx: n.x, ny: n.y, nz: n.z, dt: dt, gravity: gravity / h, stiff: (sound / h) * (sound / h), viscosity: min(viscosity, 0.08 / dt), time: Float(t), count: Int32(count), balls: Int32(balls.count))
                var spheres: [SIMD4<Float>] = []
                for b in balls {
                    let now = b.path.at(t).at, next = b.path.at(t + Double(dt)).at
                    spheres += [SIMD4((now - origin) / h, b.r / h), SIMD4((next - now) / dt / h, 0)]
                }
                if spheres.isEmpty { spheres = [.zero, .zero] }
                work.wipe(k[0], cells, total * 4)
                work.run(k[1], (count, 1, 1), &tank, [drops, cells])
                work.run(k[2], (Int(n.x), Int(n.y), Int(n.z)), &tank, [cells, grid], extra: spheres)
                work.run(k[3], (count, 1, 1), &tank, [drops, grid])
            }
            work.end()
        }
    }
    private func now(_ t: Double) -> [SIMD3<Float>] {
        let (k, f) = take.place(t)
        take.go(k)
        let time = Float((Double(k) + Double(f)) * take.dt)
        let q = drops.contents().assumingMemoryBound(to: Drop.self)
        var out: [SIMD3<Float>] = []
        out.reserveCapacity(count)
        for i in 0..<count where q[i].p.w <= time {
            let p = SIMD3(q[i].p.x, q[i].p.y, q[i].p.z) + SIMD3(q[i].v.x, q[i].v.y, q[i].v.z) * Float(take.dt) * f
            out.append(low + p * cell)
        }
        return out
    }
    func points(at t: Double) -> [SIMD4<Float>] { now(t).map { SIMD4($0, cell * 0.31) } }
    func mesh(at t: Double) -> Mesh? {
        let k = Int((max(0, t.isFinite ? t : 0) * 600).rounded())
        if let last, last.k == k { return last.m }
        let m = skin(now(t))
        last = (k, m)
        return m
    }

    /// The surface round the points: how crowded each place is, then where that crosses the edge value,
    /// cube by cube, each cut into six tetrahedra.
    private func skin(_ points: [SIMD3<Float>]) -> Mesh {
        let step = cell * 0.6
        let size = SIMD3<Float>(Float(n.x), Float(n.y), Float(n.z)) * cell
        let nx = Int(size.x / step) + 2, ny = Int(size.y / step) + 2, nz = Int(size.z / step) + 2, total = nx * ny * nz
        var field = [Float](repeating: 0, count: total)
        let reach = cell * 0.9, r = Int((reach / step).rounded(.up))
        field.withUnsafeMutableBufferPointer { f in
            for p in points {
                let q = (p - low) / step, i = Int(q.x), j = Int(q.y), k = Int(q.z)
                for z in max(0, k - r + 1)...min(nz - 1, k + r) {
                    for y in max(0, j - r + 1)...min(ny - 1, j + r) {
                        for x in max(0, i - r + 1)...min(nx - 1, i + r) {
                            let d = simd_distance_squared(SIMD3(Float(x), Float(y), Float(z)) * step + low, p) / (reach * reach)
                            if d < 1 { let w = 1 - d; f[(z * ny + y) * nx + x] += w * w * w }
                        }
                    }
                }
            }
        }
        // How crowded the inside of still water is, at eight points to a cell; the skin is where it is half that.
        let inside = 8 / (cell * cell * cell) * reach * reach * reach * 1.0213
        let iso = inside * 0.34
        var m = Mesh()
        var made: [Int: UInt32] = [:]
        let corner = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]
        let tets = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]]
        func place(_ i: Int) -> SIMD3<Float> { low + SIMD3(Float(i % nx), Float(i / nx % ny), Float(i / (nx * ny))) * step }
        func edge(_ a: Int, _ b: Int) -> UInt32 {
            let key = min(a, b) * total + max(a, b)
            if let v = made[key] { return v }
            let lo = min(a, b), hi = max(a, b), k = (iso - field[lo]) / (field[hi] - field[lo])
            let v = UInt32(m.positions.count)
            m.positions.append(place(lo) + (place(hi) - place(lo)) * max(0.02, min(0.98, k)))
            made[key] = v
            return v
        }
        func face(_ a: UInt32, _ b: UInt32, _ c: UInt32, _ outward: SIMD3<Float>) {
            let p = m.positions[Int(a)]
            if simd_dot(simd_cross(m.positions[Int(b)] - p, m.positions[Int(c)] - p), outward) >= 0 { m.triangles += [a, b, c] } else { m.triangles += [a, c, b] }
        }
        var ids = [Int](repeating: 0, count: 8)
        for z in 0..<nz - 1 {
            for y in 0..<ny - 1 {
                for x in 0..<nx - 1 {
                    var above = 0
                    for c in 0..<8 { ids[c] = ((z + corner[c].2) * ny + y + corner[c].1) * nx + x + corner[c].0; if field[ids[c]] > iso { above += 1 } }
                    if above == 0 || above == 8 { continue }
                    for t in tets {
                        var inn: [Int] = [], out: [Int] = []
                        for c in t { if field[ids[c]] > iso { inn.append(ids[c]) } else { out.append(ids[c]) } }
                        if inn.isEmpty || out.isEmpty { continue }
                        var way = SIMD3<Float>.zero
                        for o in out { way += place(o) / Float(out.count) }
                        for i in inn { way -= place(i) / Float(inn.count) }
                        if inn.count == 1 { face(edge(inn[0], out[0]), edge(inn[0], out[1]), edge(inn[0], out[2]), way) }
                        else if out.count == 1 { face(edge(out[0], inn[0]), edge(out[0], inn[1]), edge(out[0], inn[2]), way) }
                        else {
                            let a = edge(inn[0], out[0]), b = edge(inn[0], out[1]), c = edge(inn[1], out[1]), d = edge(inn[1], out[0])
                            face(a, b, c, way); face(a, c, d, way)
                        }
                    }
                }
            }
        }
        // Two passes of evening out, out and back, so the surface smooths without shrinking.
        for amount: Float in [0.6, -0.62, 0.6, -0.62] {
            var sum = [SIMD3<Float>](repeating: .zero, count: m.positions.count), near = [Float](repeating: 0, count: m.positions.count)
            for i in stride(from: 0, to: m.triangles.count, by: 3) {
                let t = [Int(m.triangles[i]), Int(m.triangles[i + 1]), Int(m.triangles[i + 2])]
                for k in 0..<3 { sum[t[k]] += m.positions[t[(k + 1) % 3]] + m.positions[t[(k + 2) % 3]]; near[t[k]] += 2 }
            }
            for i in m.positions.indices where near[i] > 0 { m.positions[i] += (sum[i] / near[i] - m.positions[i]) * amount }
        }
        m.shareNormals()
        m.uvs = m.positions.map { SIMD2($0.x, $0.z) }
        m.colors = Array(repeating: color, count: m.positions.count)
        return m
    }
}
