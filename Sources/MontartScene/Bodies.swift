// Solid things and soft ones: rigid bodies with contacts and joints, things that break, cloth, rope, blobs and grass.
import Foundation
import MontartCore
import simd

private typealias V = SIMD3<Float>

/// A convex thing: corners and faces, or a point or line made thick.
private struct Shape {
    var verts: [V] = []
    var faces: [[Int]] = []
    var edges: [(Int, Int)] = []
    /// One of each way an edge runs.
    var ways: [V] = []
    var radius: Float = 0
    var round: Bool { faces.isEmpty }
    var bound: Float { (verts.map { simd_length($0) }.max() ?? 0) + radius }
}

/// A convex solid as its faces, each a ring of points, outside counter-clockwise.
private struct Solid3 {
    var faces: [[V]]
    static func box(_ s: V) -> Solid3 {
        let h = s / 2
        func p(_ x: Float, _ y: Float, _ z: Float) -> V { V(x * h.x, y * h.y, z * h.z) }
        return Solid3(faces: [[p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)], [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)],
                              [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)], [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)],
                              [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)], [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)]])
    }
    /// The smallest convex solid around some points. Only the farthest points in many directions are used.
    static func hull(_ points: [V], _ directions: Int = 28) -> Solid3 {
        var pick: [V] = []
        for i in 0..<directions {
            let y = 1 - 2 * (Float(i) + 0.5) / Float(directions), r = (1 - y * y).squareRoot(), a = Float(i) * 2.39996
            let d = V(cos(a) * r, y, sin(a) * r)
            var best = points[0], far = -Float.infinity
            for p in points where simd_dot(p, d) > far { far = simd_dot(p, d); best = p }
            if !pick.contains(where: { simd_distance_squared($0, best) < 1e-10 }) { pick.append(best) }
        }
        var faces: [[V]] = [], seen: [(V, Float)] = []
        let n = pick.count
        let size = pick.map { simd_length($0) }.max() ?? 1, near = max(1e-6, size * 1e-4)
        if n < 4 { return .box(V(repeating: max(0.01, size))) }
        for i in 0..<n {
            for j in i + 1..<n {
                for k in j + 1..<n {
                    var m = simd_cross(pick[j] - pick[i], pick[k] - pick[i])
                    if simd_length_squared(m) < 1e-14 { continue }
                    m = simd_normalize(m)
                    var d = simd_dot(m, pick[i]), above = false, below = false
                    for p in pick { let s = simd_dot(m, p) - d; if s > near { above = true }; if s < -near { below = true } }
                    if above && below { continue }
                    if !above && !below { continue }
                    if above { m = -m; d = -d }
                    if seen.contains(where: { simd_dot($0.0, m) > 0.9999 && abs($0.1 - d) < near * 4 }) { continue }
                    seen.append((m, d))
                    faces.append(ring(pick.filter { abs(simd_dot(m, $0) - d) <= near * 2 }, m))
                }
            }
        }
        return faces.count >= 4 ? Solid3(faces: faces) : .box(V(repeating: max(0.01, size)))
    }
    /// Points of one plane, in order round their middle.
    static func ring(_ p: [V], _ n: V) -> [V] {
        let mid = p.reduce(V.zero, +) / Float(p.count)
        let u = simd_normalize(abs(n.x) < 0.8 ? simd_cross(n, V(1, 0, 0)) : simd_cross(n, V(0, 1, 0))), w = simd_cross(n, u)
        return p.sorted { atan2(simd_dot($0 - mid, w), simd_dot($0 - mid, u)) < atan2(simd_dot($1 - mid, w), simd_dot($1 - mid, u)) }
    }
    /// What is left on the near side of a plane: points with n.p <= d.
    func cut(_ n: V, _ d: Float) -> Solid3 {
        var out: [[V]] = [], rim: [V] = []
        var changed = false
        for f in faces {
            var g: [V] = []
            for i in 0..<f.count {
                let a = f[i], b = f[(i + 1) % f.count], x = simd_dot(n, a) - d, y = simd_dot(n, b) - d
                if x <= 1e-7 { g.append(a) } else { changed = true }
                if (x < -1e-7 && y > 1e-7) || (x > 1e-7 && y < -1e-7) {
                    let p = a + (b - a) * (x / (x - y))
                    g.append(p); rim.append(p)
                } else if abs(x) <= 1e-7 { rim.append(a) }
            }
            if g.count >= 3 { out.append(g) }
        }
        if !changed { return self }
        var one: [V] = []
        for p in rim where !one.contains(where: { simd_distance_squared($0, p) < 1e-10 }) { one.append(p) }
        if one.count >= 3 && !out.isEmpty { out.append(Solid3.ring(one, n)) }
        return Solid3(faces: out)
    }
    /// Volume, middle of weight, and the turning weight about that middle for a density of one.
    func weigh() -> (volume: Float, middle: V, inertia: simd_float3x3) {
        var volume: Float = 0, middle = V.zero
        let o = faces.first?.first ?? .zero
        var xx: Float = 0, yy: Float = 0, zz: Float = 0, xy: Float = 0, yz: Float = 0, zx: Float = 0
        for f in faces where f.count >= 3 {
            for i in 1..<f.count - 1 {
                let a = f[0] - o, b = f[i] - o, c = f[i + 1] - o, v = simd_dot(a, simd_cross(b, c)) / 6
                volume += v; middle += (a + b + c) * v / 4
                let s = a + b + c
                func second(_ i: Int, _ j: Int) -> Float { v / 20 * (a[i] * a[j] + b[i] * b[j] + c[i] * c[j] + s[i] * s[j]) }
                xx += second(0, 0); yy += second(1, 1); zz += second(2, 2); xy += second(0, 1); yz += second(1, 2); zx += second(2, 0)
            }
        }
        guard volume > 1e-12 else { return (0, o, matrix_identity_float3x3) }
        let m = middle / volume
        xx -= volume * m.x * m.x; yy -= volume * m.y * m.y; zz -= volume * m.z * m.z
        xy -= volume * m.x * m.y; yz -= volume * m.y * m.z; zx -= volume * m.z * m.x
        let inertia = simd_float3x3(V(yy + zz, -xy, -zx), V(-xy, xx + zz, -yz), V(-zx, -yz, xx + yy))
        return (volume, m + o, inertia)
    }
    /// Corners shared between faces, ready for contact.
    func shape(shrink: Float = 1) -> Shape {
        var s = Shape()
        for f in faces {
            var idx: [Int] = []
            for p in f {
                let q = p * shrink
                if let i = s.verts.firstIndex(where: { simd_distance_squared($0, q) < 1e-9 }) { if idx.last != i { idx.append(i) } }
                else { idx.append(s.verts.count); s.verts.append(q) }
            }
            if idx.count >= 3 { s.faces.append(idx) }
        }
        var seen = Set<Int>()
        for f in s.faces {
            for i in 0..<f.count {
                let a = min(f[i], f[(i + 1) % f.count]), b = max(f[i], f[(i + 1) % f.count])
                if seen.insert(a * 100_000 + b).inserted {
                    s.edges.append((a, b))
                    let d = simd_normalize(s.verts[b] - s.verts[a])
                    if !s.ways.contains(where: { abs(simd_dot($0, d)) > 0.999 }) { s.ways.append(d) }
                }
            }
        }
        return s
    }
    func mesh(_ color: V?) -> Mesh {
        var m = Mesh()
        for f in faces { m.addFace(f, color) }
        return m
    }
}

/// A ball or capsule as triangles.
private func roundMesh(_ r: Float, _ half: Float, _ color: V, _ around: Int = 20, _ up: Int = 14) -> Mesh {
    var m = Mesh()
    for j in 0...up {
        let a = Float(j) / Float(up) * .pi - .pi / 2
        // The two halves of a capsule are drawn apart by its length.
        let y = sin(a) * r + (j * 2 > up ? half : -half)
        for i in 0...around {
            let b = Float(i) / Float(around) * 2 * .pi, n = V(cos(a) * cos(b), sin(a), -cos(a) * sin(b))
            m.positions.append(V(n.x * r, y, n.z * r)); m.normals.append(n)
            m.uvs.append(SIMD2(Float(i) / Float(around), Float(j) / Float(up))); m.colors.append(color)
        }
    }
    for j in 0..<up {
        for i in 0..<around {
            let a = UInt32(j * (around + 1) + i), b = a + UInt32(around + 1)
            m.triangles += [a, a + 1, b + 1, a, b + 1, b]
        }
    }
    return m
}

/// Degrees about x, then y, then z.
private func turned(_ d: V) -> simd_quatf {
    let r = d * .pi / 180
    return simd_quatf(angle: r.z, axis: V(0, 0, 1)) * simd_quatf(angle: r.y, axis: V(0, 1, 0)) * simd_quatf(angle: r.x, axis: V(1, 0, 0))
}

private struct Part {
    var shape: Shape
    var mass: Float = 1
    /// Turning weight undone, in the body's own frame. All zero for what cannot move.
    var inertia = simd_float3x3(0)
    var invMass: Float = 0
    var friction: Float = 0.5, bounce: Float = 0.3
    var at = V.zero, turn = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1), v = V.zero, w = V.zero
    var release: Double = 0
    var keys: Path3? = nil
}
private struct Body {
    var p: V, q: simd_quatf, v = V.zero, w = V.zero
    var free = false
    var quiet: Int32 = 0
    var lastHit: Float = -1
}
/// What a contact pushed with last step, to begin from this step.
private struct Kept { var local: V; var n: Float; var t1: Float; var t2: Float }
private struct Joint {
    var a: Int, b: Int
    var la: V, lb: V
    var axisA = V.zero, axisB = V.zero
    var length: Float = -1
}
private struct Contact { var p: V; var n: V; var depth: Float }
private struct Row {
    var a: Int, b: Int, ra: V, rb: V, n: V, t1: V, t2: V, p: V
    var mn: Float = 0, m1: Float = 0, m2: Float = 0
    var target: Float = 0, push: Float = 0, mu: Float = 0
    var jn: Float = 0, j1: Float = 0, j2: Float = 0, jp: Float = 0
    var key: Int
}

// MARK: where two things touch

private struct World3 {
    var verts: [V]
    var normals: [V]
    var offsets: [Float]
    var ways: [V]
    var mid: V
    var low: V, high: V
}

private func closest(_ p1: V, _ q1: V, _ p2: V, _ q2: V) -> (V, V) {
    let d1 = q1 - p1, d2 = q2 - p2, r = p1 - p2, a = simd_dot(d1, d1), e = simd_dot(d2, d2), f = simd_dot(d2, r)
    var s: Float = 0, t: Float = 0
    if a <= 1e-10 { t = e <= 1e-10 ? 0 : min(1, max(0, f / e)) }
    else {
        let c = simd_dot(d1, r)
        if e <= 1e-10 { s = min(1, max(0, -c / a)) }
        else {
            let b = simd_dot(d1, d2), den = a * e - b * b
            s = den > 1e-10 ? min(1, max(0, (b * f - c * e) / den)) : 0
            t = (b * s + f) / e
            if t < 0 { t = 0; s = min(1, max(0, -c / a)) } else if t > 1 { t = 1; s = min(1, max(0, (b - c) / a)) }
        }
    }
    return (p1 + d1 * s, p2 + d2 * t)
}

/// How far a point is outside a solid, and the way out.
private func distance(_ p: V, _ s: Shape, _ w: World3) -> (Float, V) {
    var most = -Float.infinity, way = V(0, 1, 0)
    for i in w.normals.indices { let d = simd_dot(w.normals[i], p) - w.offsets[i]; if d > most { most = d; way = w.normals[i] } }
    if most <= 0 { return (most, way) }
    var best = Float.infinity, out = way
    for i in w.normals.indices {
        let n = w.normals[i], d = simd_dot(n, p) - w.offsets[i]
        if d <= 0 { continue }
        let f = s.faces[i]
        var c = p - n * d, inside = true
        for k in 0..<f.count {
            let a = w.verts[f[k]], b = w.verts[f[(k + 1) % f.count]]
            if simd_dot(simd_cross(b - a, c - a), n) < -1e-7 { inside = false; break }
        }
        if !inside {
            var near = Float.infinity, q = c
            for k in 0..<f.count {
                let e = closest(c, c, w.verts[f[k]], w.verts[f[(k + 1) % f.count]]).1, l = simd_distance_squared(e, c)
                if l < near { near = l; q = e }
            }
            c = q
        }
        let l = simd_distance(p, c)
        if l < best { best = l; out = l > 1e-6 ? (p - c) / l : n }
    }
    return (best, out)
}

private func collide(_ a: Shape, _ wa: World3, _ b: Shape, _ wb: World3, _ margin: Float) -> [Contact] {
    if a.round && b.round {
        let (p, q) = closest(wa.verts[0], wa.verts[wa.verts.count - 1], wb.verts[0], wb.verts[wb.verts.count - 1])
        let d = q - p, l = simd_length(d), depth = a.radius + b.radius - l
        if depth < -margin { return [] }
        let n = l > 1e-6 ? d / l : V(0, 1, 0)
        return [Contact(p: (p + n * a.radius + q - n * b.radius) / 2, n: n, depth: depth)]
    }
    if a.round || b.round {
        let (r, wr, s, ws) = a.round ? (a, wa, b, wb) : (b, wb, a, wa)
        let p0 = wr.verts[0], p1 = wr.verts[wr.verts.count - 1]
        var at: [Float] = [0]
        if wr.verts.count > 1 {
            // Distance to a convex solid has one low place along a straight line: close in on it.
            var lo: Float = 0, hi: Float = 1
            for _ in 0..<18 {
                let m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3
                if distance(p0 + (p1 - p0) * m1, s, ws).0 < distance(p0 + (p1 - p0) * m2, s, ws).0 { hi = m2 } else { lo = m1 }
            }
            at = [0, 1, (lo + hi) / 2]
        }
        var out: [Contact] = []
        for k in at {
            let c = p0 + (p1 - p0) * k
            let (d, n) = distance(c, s, ws)
            let depth = r.radius - d
            if depth < -margin { continue }
            let p = c - n * (d + r.radius) / 2
            if out.contains(where: { simd_distance_squared($0.p, p) < 1e-4 }) { continue }
            // The normal runs from the first thing to the second.
            out.append(Contact(p: p, n: a.round ? -n : n, depth: depth))
        }
        return out
    }
    // Two solids: look for a gap along every face and every pair of edges.
    func faces(_ x: World3, _ y: World3) -> (Float, Int) {
        var best = -Float.infinity, face = 0
        for i in x.normals.indices {
            var low = Float.infinity
            for v in y.verts { low = min(low, simd_dot(x.normals[i], v)) }
            let sep = low - x.offsets[i]
            if sep > best { best = sep; face = i; if sep > margin { break } }
        }
        return (best, face)
    }
    let (sa, fa) = faces(wa, wb)
    if sa > margin { return [] }
    let (sb, fb) = faces(wb, wa)
    if sb > margin { return [] }
    var se = -Float.infinity, axis = V.zero, ea = V.zero, eb = V.zero
    for da in wa.ways {
        for db in wb.ways {
            var n = simd_cross(da, db)
            let l = simd_length(n)
            if l < 0.02 { continue }
            n /= l
            if simd_dot(n, wb.mid - wa.mid) < 0 { n = -n }
            var high = -Float.infinity, low = Float.infinity
            for v in wa.verts { high = max(high, simd_dot(n, v)) }
            for v in wb.verts { low = min(low, simd_dot(n, v)) }
            if low - high > se { se = low - high; axis = n; ea = da; eb = db }
        }
    }
    if se > margin { return [] }
    if se > max(sa, sb) + 0.003 {
        func edge(_ s: Shape, _ w: World3, _ along: V, _ n: V) -> (V, V) {
            var best = -Float.infinity, out = (w.verts[0], w.verts[0])
            for (i, j) in s.edges {
                let d = w.verts[j] - w.verts[i]
                if abs(simd_dot(simd_normalize(d), along)) < 0.99 { continue }
                let k = simd_dot(w.verts[i] + w.verts[j], n)
                if k > best { best = k; out = (w.verts[i], w.verts[j]) }
            }
            return out
        }
        let x = edge(a, wa, ea, axis), y = edge(b, wb, eb, -axis)
        let (p, q) = closest(x.0, x.1, y.0, y.1)
        return [Contact(p: (p + q) / 2, n: axis, depth: -se)]
    }
    let flip = sb > sa + 0.001
    let (ref, wr, inc, wi, face) = flip ? (b, wb, a, wa, fb) : (a, wa, b, wb, fa)
    let n = wr.normals[face]
    var best = Float.infinity, other = 0
    for i in wi.normals.indices { let d = simd_dot(wi.normals[i], n); if d < best { best = d; other = i } }
    var poly = inc.faces[other].map { wi.verts[$0] }
    let ring = ref.faces[face]
    for k in 0..<ring.count {
        let p = wr.verts[ring[k]], q = wr.verts[ring[(k + 1) % ring.count]]
        let side = simd_normalize(simd_cross(q - p, n)), d = simd_dot(side, p)
        var out: [V] = []
        for i in 0..<poly.count {
            let x = poly[i], y = poly[(i + 1) % poly.count], u = simd_dot(side, x) - d, v = simd_dot(side, y) - d
            if u <= 1e-6 { out.append(x) }
            if (u < -1e-6 && v > 1e-6) || (u > 1e-6 && v < -1e-6) { out.append(x + (y - x) * (u / (u - v))) }
        }
        poly = out
        if poly.isEmpty { break }
    }
    var out: [Contact] = []
    for p in poly {
        let sep = simd_dot(n, p) - wr.offsets[face]
        if sep <= margin { out.append(Contact(p: p - n * sep / 2, n: flip ? -n : n, depth: -sep)) }
    }
    return four(out)
}

/// At most four points that keep the most of the patch: the deepest, the farthest from it, and the widest to each side.
private func four(_ c: [Contact]) -> [Contact] {
    if c.count <= 4 { return c }
    var a = 0
    for i in c.indices where c[i].depth > c[a].depth + 1e-5 { a = i }
    var b = a, far: Float = -1
    for i in c.indices { let d = simd_distance_squared(c[i].p, c[a].p); if d > far { far = d; b = i } }
    var left = a, right = a, most: Float = 0, least: Float = 0
    for i in c.indices {
        let s = simd_dot(simd_cross(c[b].p - c[a].p, c[i].p - c[a].p), c[a].n)
        if s > most { most = s; left = i }
        if s < least { least = s; right = i }
    }
    var out = [c[a], c[b]]
    if left != a { out.append(c[left]) }
    if right != a { out.append(c[right]) }
    return out
}

// MARK: rigid bodies

public final class RigidSim: PiecedSimulation {
    public let pieces: [Mesh]
    private var parts: [Part]
    private var joints: [Joint]
    private let jointed: Set<Int>
    private struct State { var bodies: [Body]; var kept: [Int: [Kept]] = [:]; var jp: [V] }
    private var s: State
    private var take: Recording<State>!
    private var found: [(t: Double, force: Double, body: Int)] = []
    private let seconds: Double
    private var floor: Float? = 0
    private var gravity: Float = 9.81, wind = V.zero, drag: Float = 0.6
    private var blasts: [(t: Double, at: V, strength: Float, radius: Float)] = []
    private var pulls: [(at: V, strength: Float, from: Double, to: Double)] = []
    /// Where a shattered thing is struck, and how the pieces are thrown when it breaks.
    private var burst: (t: Double, at: V, strength: Float, push: V, count: Int)? = nil
    private static let dt = 1.0 / 240

    public var hits: [(t: Double, force: Double, body: Int)] {
        take.go(take.last)
        return found.filter { $0.t <= seconds }.sorted { $0.t < $1.t }
    }

    convenience init(_ a: JSON, _ things: Things) throws {
        var parts: [Part] = [], meshes: [Mesh] = [], joints: [Joint] = []
        try RigidSim.read(a, things, &parts, &meshes, &joints)
        if parts.isEmpty { throw EditError("sim.bodies needs bodies, chains or dominoes") }
        try self.init(a, parts, meshes, joints, burst: nil)
    }

    private init(_ a: JSON, _ parts: [Part], _ meshes: [Mesh], _ joints: [Joint], burst: (t: Double, at: V, strength: Float, push: V, count: Int)?) throws {
        if parts.count > 600 { throw EditError("too many bodies, use at most 600") }
        self.parts = parts; pieces = meshes; self.joints = joints; self.burst = burst; seconds = a.seconds
        floor = a["floor"]?.boolValue == false ? nil : Float(a.number("floor", 0, -1000...1000))
        gravity = Float(a.number("gravity", 9.81, -100...100))
        wind = a.place("wind", .zero); drag = Float(a.number("drag", 0.6, 0...30))
        blasts = try a.list("blasts", 50).map { (t: $0.number("t", 1), at: $0.place("at", .zero), strength: Float($0.number("strength", 5, -100...100)), radius: Float($0.number("radius", 2, 0.05...100))) }
        pulls = try a.list("pulls", 20).map { (at: $0.place("at", .zero), strength: Float($0.number("strength", 5, -100...100)), from: $0.number("from", 0), to: $0.number("to", 1e9)) }
        var set = Set<Int>()
        for j in joints where j.b >= 0 { set.insert(min(j.a, j.b) * 1000 + max(j.a, j.b)) }
        jointed = set
        try budget(seconds / RigidSim.dt * Double(parts.count), 1.5e6, "the number of bodies or seconds")
        s = State(bodies: parts.map { Body(p: $0.at, q: $0.turn) }, jp: Array(repeating: .zero, count: joints.count))
        for i in parts.indices where parts[i].release <= 0 && parts[i].invMass > 0 { s.bodies[i].free = true; s.bodies[i].v = parts[i].v; s.bodies[i].w = parts[i].w }
        take = Recording(seconds: seconds, dt: RigidSim.dt, bytes: parts.count * 260 + 64, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, first in step(k, first) }
    }

    private static func read(_ a: JSON, _ things: Things, _ parts: inout [Part], _ meshes: inout [Mesh], _ joints: inout [Joint]) throws {
        let palette = ["#e8e4da", "#d9684a", "#3f7fb5", "#e2b04a", "#5a9a7a", "#8a6fb0"]
        func add(_ j: JSON, shape kind: String, size: V, r: Float, h: Float, at: V, turn: simd_quatf, hull: [V]? = nil) throws {
            if parts.count >= 600 { throw EditError("too many bodies, use at most 600") }
            let color = linearLight(tint(j["color"], tint(.str(palette[parts.count % palette.count]), .one)))
            var part: Part, mesh: Mesh, inertia = simd_float3x3(1), volume: Float = 1, middle = V.zero
            switch kind {
            case "ball", "sphere":
                part = Part(shape: Shape(verts: [.zero], radius: r))
                volume = 4.18879 * r * r * r; inertia = simd_float3x3(diagonal: V(repeating: 0.4 * r * r))
                mesh = roundMesh(r, 0, color)
            case "capsule":
                let half = max(0, h / 2)
                part = Part(shape: Shape(verts: [V(0, -half, 0), V(0, half, 0)], radius: r))
                volume = .pi * r * r * (2 * half) + 4.18879 * r * r * r
                let long = 2 * half + 2 * r
                inertia = simd_float3x3(diagonal: V((3 * r * r + long * long) / 12, r * r / 2, (3 * r * r + long * long) / 12))
                mesh = roundMesh(r, half, color)
            default:
                var solid: Solid3
                if let hull { solid = Solid3.hull(hull) }
                else if kind == "cylinder" {
                    var p: [V] = []
                    for i in 0..<16 { let q = Float(i) / 16 * 2 * .pi; for y in [-h / 2, h / 2] { p.append(V(cos(q) * r, y, sin(q) * r)) } }
                    solid = Solid3.hull(p, 80)
                } else if kind == "box" { solid = .box(size) }
                else { throw EditError("there is no body shape called \(kind.prefix(30))") }
                let w = solid.weigh()
                if w.volume <= 0 { throw EditError("a body has no volume") }
                middle = w.middle
                solid = Solid3(faces: solid.faces.map { $0.map { $0 - middle } })
                volume = w.volume; inertia = simd_float3x3(w.inertia.columns.0 / volume, w.inertia.columns.1 / volume, w.inertia.columns.2 / volume)
                part = Part(shape: solid.shape())
                mesh = solid.mesh(color)
            }
            part.at = at + turn.act(middle); part.turn = turn
            part.mass = Float(j.number("mass", Double(volume) * 1000, 1e-4...1e7))
            part.friction = Float(j.number("friction", 0.5, 0...2)); part.bounce = Float(j.number("bounce", 0.3, 0...1))
            part.v = j.place("velocity", .zero); part.w = j.place("spin", .zero) * .pi / 180
            part.release = j.number("release", 0, 0...1e4)
            let keyed = !(j["keys"]?.array ?? []).isEmpty
            if keyed { part.keys = try Path3(j, at, turn: j.vector("turn", .zero)); let k = part.keys!.at(0); part.at = k.at; part.turn = turned(k.turn) }
            if !j.flag("fixed") && !keyed {
                part.invMass = 1 / part.mass
                part.inertia = (inertia * part.mass).inverse
            }
            parts.append(part); meshes.append(mesh)
        }
        for b in try a.list("bodies", 600) {
            var kind = b.words("shape", "box"), hull: [V]? = nil
            if let id = b["shape"]?["mesh"]?.intValue {
                guard things.meshes.indices.contains(id), !things.meshes[id].positions.isEmpty else { throw EditError("that mesh is not there") }
                hull = things.meshes[id].positions; kind = "hull"
            }
            let r = Float(b.number("r", 0.25, 0.005...100)), h = Float(b.number("h", 0.5, 0.005...200))
            let size = simd_clamp(b.vector("size", V(repeating: 0.5)), V(repeating: 0.005), V(repeating: 200))
            try add(b, shape: kind, size: size, r: r, h: h, at: b.place("at", V(0, 1, 0)), turn: turned(b.vector("turn", .zero)), hull: hull)
        }
        for c in try a.list("chains", 20) {
            let from = c.place("from", V(0, 2, 0)), to = c.place("to", V(1, 2, 0)), n = c.count("links", 12, 1...200)
            let step = (to - from) / Float(n), l = simd_length(step), r = Float(c.number("r", 0.03, 0.005...5))
            if l < 1e-3 { throw EditError("a chain needs two places apart") }
            let turn = simd_quatf(from: V(0, 1, 0), to: step / l), first = parts.count
            for i in 0..<n {
                var link = c
                link["mass"] = .num(c.number("mass", 0.2, 0.001...1e5))
                try add(link, shape: "capsule", size: .one, r: r, h: max(0, l - r * 2), at: from + step * (Float(i) + 0.5), turn: turn)
                let end = V(0, l / 2, 0)
                if i == 0 { joints.append(Joint(a: first, b: -1, la: -end, lb: from)) }
                else { joints.append(Joint(a: first + i - 1, b: first + i, la: end, lb: -end)) }
            }
            if c.flag("pinEnd") { joints.append(Joint(a: first + n - 1, b: -1, la: V(0, l / 2, 0), lb: to)) }
        }
        for d in try a.list("dominoes", 10) {
            var path = (d["path"]?.array ?? []).prefix(200).compactMap { p -> SIMD2<Float>? in
                guard let v = p.array, v.count >= 2, let x = v[0].double, let z = v[1].double, x.isFinite, z.isFinite else { return nil }
                return SIMD2(Float(x), Float(z))
            }
            if path.count < 2 { path = [SIMD2(-1.5, 0), SIMD2(1.5, 0)] }
            let n = d.count("count", 20, 2...400), size = simd_clamp(d.vector("size", V(0.1, 0.5, 0.25)), V(repeating: 0.01), V(repeating: 20))
            let y = Float(a.number("floor", 0, -1000...1000))
            // Evenly along the line, by length.
            var lengths: [Float] = [0]
            for i in 1..<path.count { lengths.append(lengths[i - 1] + simd_distance(path[i], path[i - 1])) }
            let total = max(1e-3, lengths.last!)
            for i in 0..<n {
                let s = total * Float(i) / Float(n - 1)
                var k = 1
                while k < path.count - 1 && lengths[k] < s { k += 1 }
                let u = (s - lengths[k - 1]) / max(1e-5, lengths[k] - lengths[k - 1])
                let p = simd_mix(path[k - 1], path[k], SIMD2(repeating: u)), way = path[k] - path[k - 1]
                let turn = simd_quatf(angle: -atan2(way.y, way.x), axis: V(0, 1, 0))
                var tile = d
                tile["bounce"] = .num(d.number("bounce", 0.05, 0...1))
                try add(tile, shape: "box", size: size, r: 0, h: 0, at: V(p.x, y + size.y / 2, p.y), turn: turn)
                if i == 0 {
                    // A tap high on the first one.
                    let push = Float(d.number("push", 1.2, 0...50)), along = turn.act(V(1, 0, 0))
                    parts[parts.count - 1].w = simd_cross(V(0, 1, 0), along) * push * 3
                    parts[parts.count - 1].v = along * push * size.y * 1.5
                    parts[parts.count - 1].release = d.number("start", 0.2, 0...1e4)
                }
            }
        }
        for j in try a.list("joints", 600) {
            let ia = j.count("a", 0, 0...599), ib = Int(j.number("b", -1, -1...599))
            guard parts.indices.contains(ia), ib < parts.count, ia != ib else { throw EditError("a joint names a body that is not there") }
            let pa = parts[ia], at = j.place("at", pa.at)
            var k = Joint(a: ia, b: ib, la: pa.turn.inverse.act(at - pa.at), lb: ib < 0 ? at : parts[ib].turn.inverse.act(at - parts[ib].at))
            switch j.words("type", "ball") {
            case "hinge":
                let axis = j.vector("axis", V(0, 0, 1)), n = simd_length(axis) > 1e-6 ? simd_normalize(axis) : V(0, 0, 1)
                k.axisA = pa.turn.inverse.act(n); k.axisB = ib < 0 ? n : parts[ib].turn.inverse.act(n)
            case "rod":
                // A stiff rod from the first body's middle to the point.
                k.la = .zero; k.lb = ib < 0 ? at : .zero
                k.length = simd_distance(pa.at, ib < 0 ? at : parts[ib].at)
            case "ball": break
            default: throw EditError("joints are 'ball', 'hinge' or 'rod'")
            }
            joints.append(k)
        }
    }

    /// Pieces of a box or a convex shape that come apart at a time, struck at a point.
    static func shatter(_ a: JSON, _ things: Things) throws -> RigidSim {
        var whole: Solid3
        if let id = a["shape"]?["mesh"]?.intValue {
            guard things.meshes.indices.contains(id), !things.meshes[id].positions.isEmpty else { throw EditError("that mesh is not there") }
            whole = Solid3.hull(things.meshes[id].positions, 48)
        } else { whole = .box(simd_clamp(a.vector("size", V(1.2, 0.8, 0.06)), V(repeating: 0.01), V(repeating: 50))) }
        var low = V(repeating: .infinity), high = V(repeating: -.infinity)
        for f in whole.faces { for p in f { low = simd_min(low, p); high = simd_max(high, p) } }
        let at = a.place("at", V(0, 1.2, 0)), turn = turned(a.vector("turn", .zero)), when = a.number("break", 1, 0...1e4)
        let hit = a.place("point", at), local = turn.inverse.act(hit - at)
        let n = a.count("pieces", 40, 2...250), reach = simd_reduce_max(high - low)
        var r = Chance(a.seed), seeds: [V] = []
        // Small near the blow, large far from it.
        for i in 0..<n {
            let s = i < n * 3 / 5 ? local + r.ball() * reach * 0.28 : V(r.next(low.x, high.x), r.next(low.y, high.y), r.next(low.z, high.z))
            seeds.append(simd_clamp(s, low, high))
        }
        let color = linearLight(tint(a["color"], SIMD4(0.75, 0.82, 0.86, 1)))
        var parts: [Part] = [], meshes: [Mesh] = [], joints: [Joint] = []
        for (i, s) in seeds.enumerated() {
            var cell = whole
            for (j, o) in seeds.enumerated() where j != i {
                let d = o - s, l = simd_length(d)
                if l < 1e-5 { if j < i { cell.faces = [] }; continue }
                cell = cell.cut(d / l, simd_dot(d / l, (s + o) / 2))
                if cell.faces.isEmpty { break }
            }
            let w = cell.weigh()
            if cell.faces.count < 4 || w.volume < reach * reach * reach * 1e-7 { continue }
            let about = Solid3(faces: cell.faces.map { $0.map { $0 - w.middle } })
            // Held a hair smaller than drawn, so that neighbours do not push each other apart.
            var p = Part(shape: about.shape(shrink: 0.97))
            p.at = at + turn.act(w.middle); p.turn = turn
            p.mass = w.volume * Float(a.number("density", 2500, 1...30000))
            p.invMass = 1 / p.mass
            let each = Float(p.mass / w.volume)
            p.inertia = simd_float3x3(w.inertia.columns.0 * each, w.inertia.columns.1 * each, w.inertia.columns.2 * each).inverse
            p.friction = Float(a.number("friction", 0.6, 0...2)); p.bounce = Float(a.number("bounce", 0.2, 0...1))
            p.release = max(1e-6, when)
            parts.append(p); meshes.append(about.mesh(color))
        }
        let count = parts.count
        try read(a, things, &parts, &meshes, &joints)
        return try RigidSim(a, parts, meshes, joints, burst: (when, hit, Float(a.number("strength", 3, 0...60)), a.place("push", .zero), count))
    }

    private func world(_ i: Int, _ b: Body) -> World3 {
        let s = parts[i].shape, m = simd_float3x3(b.q)
        let v = s.verts.map { m * $0 + b.p }
        var n: [V] = [], o: [Float] = []
        n.reserveCapacity(s.faces.count); o.reserveCapacity(s.faces.count)
        for f in s.faces {
            let a = s.verts[f[0]]
            var x = V.zero
            for k in 1..<f.count - 1 { x += simd_cross(s.verts[f[k]] - a, s.verts[f[k + 1]] - a) }
            let w = m * simd_normalize(x)
            n.append(w); o.append(simd_dot(w, v[f[0]]))
        }
        var low = V(repeating: .infinity), high = V(repeating: -.infinity)
        for p in v { low = simd_min(low, p); high = simd_max(high, p) }
        return World3(verts: v, normals: n, offsets: o, ways: s.ways.map { m * $0 }, mid: b.p, low: low - s.radius, high: high + s.radius)
    }

    private func step(_ k: Int, _ first: Bool) {
        let dt = Float(RigidSim.dt), t = Double(k) * RigidSim.dt, n = parts.count
        var bodies = s.bodies
        var invM = [Float](repeating: 0, count: n + 1), invI = [simd_float3x3](repeating: simd_float3x3(0), count: n + 1)
        for i in 0..<n {
            let p = parts[i]
            if let keys = p.keys {
                let a = keys.at(t), b = keys.at(t + RigidSim.dt), q = turned(b.turn)
                bodies[i].p = a.at; bodies[i].v = (b.at - a.at) / dt
                var d = q * bodies[i].q.inverse
                if d.real < 0 { d = simd_quatf(vector: -d.vector) }
                bodies[i].w = d.imag * 2 / dt
                continue
            }
            if p.invMass == 0 { continue }
            if !bodies[i].free {
                if p.release > t { continue }
                bodies[i].free = true; bodies[i].v = p.v; bodies[i].w = p.w; bodies[i].quiet = 0
                if let b = burst, i < b.count {
                    // Thrown out from the blow, the nearest hardest.
                    var r = Chance(i &* 131 &+ 7)
                    let d = p.at - b.at, l = simd_length(d), near = 1 / (1 + l * l * 3)
                    bodies[i].v += (l > 1e-4 ? d / l : V(0, 1, 0)) * b.strength * near * r.next(0.7, 1.3) + b.push * near
                    bodies[i].w += r.ball() * b.strength * 3 * near
                    if first && i == 0 { found.append((t, 1, 0)) }
                }
            }
            invM[i] = p.invMass
            let m = simd_float3x3(bodies[i].q)
            invI[i] = m * p.inertia * m.transpose
            var force = V(0, -gravity, 0)
            if wind != .zero { force += (wind - bodies[i].v) * drag / max(0.05, p.mass).squareRoot() }
            for pull in pulls where t >= pull.from && t < pull.to { let d = pull.at - bodies[i].p; force += d * pull.strength / max(0.2, simd_length(d)) }
            bodies[i].v += force * dt
            for b in blasts where b.t >= t && b.t < t + RigidSim.dt {
                let d = bodies[i].p - b.at, l = simd_length(d)
                if l < b.radius {
                    bodies[i].v += (l > 1e-4 ? d / l : V(0, 1, 0)) * b.strength * (1 - l / b.radius)
                    bodies[i].quiet = 0
                }
            }
        }
        // Who is near whom: along x, then the other two.
        let worlds = (0..<n).map { world($0, bodies[$0]) }
        let margins = (0..<n).map { max(0.004, simd_length(bodies[$0].v) * dt * 1.5) }
        let order = (0..<n).sorted { worlds[$0].low.x != worlds[$1].low.x ? worlds[$0].low.x < worlds[$1].low.x : $0 < $1 }
        var pairs: [(Int, Int)] = []
        for x in 0..<n {
            let i = order[x], a = worlds[i]
            for y in x + 1..<max(x + 1, n) {
                let j = order[y], b = worlds[j], m = margins[i] + margins[j]
                if b.low.x > a.high.x + m { break }
                if invM[i] == 0 && invM[j] == 0 { continue }
                if b.low.y > a.high.y + m || a.low.y > b.high.y + m || b.low.z > a.high.z + m || a.low.z > b.high.z + m { continue }
                let p = (min(i, j), max(i, j))
                if jointed.contains(p.0 * 1000 + p.1) { continue }
                pairs.append(p)
            }
        }
        pairs.sort { $0.0 != $1.0 ? $0.0 < $1.0 : $0.1 < $1.1 }
        var rows: [Row] = []
        var kept: [Int: [Kept]] = [:]
        var link: [Int] = Array(0..<n)
        func root(_ i: Int) -> Int { var i = i; while link[i] != i { link[i] = link[link[i]]; i = link[i] }; return i }
        func speed(_ i: Int, _ p: V) -> V { i < n ? bodies[i].v + simd_cross(bodies[i].w, p - bodies[i].p) : .zero }
        func add(_ i: Int, _ j: Int, _ contacts: [Contact], _ mu: Float, _ e: Float) {
            if contacts.isEmpty { return }
            let key = i * 1024 + j, old = s.kept[key]
            var struck: Float = 0, when = t
            for c in contacts {
                let pa = bodies[i].p, pb = j < n ? bodies[j].p : c.p
                var row = Row(a: i, b: j, ra: c.p - pa, rb: c.p - pb, n: c.n, t1: .zero, t2: .zero, p: c.p, key: key)
                row.t1 = simd_normalize(abs(c.n.x) > 0.57 ? V(c.n.y, -c.n.x, 0) : V(0, c.n.z, -c.n.y))
                row.t2 = simd_cross(c.n, row.t1)
                func mass(_ d: V) -> Float {
                    let x = simd_cross(row.ra, d), y = simd_cross(row.rb, d)
                    let k = invM[i] + invM[j] + simd_dot(x, invI[i] * x) + simd_dot(y, invI[j] * y)
                    return k > 1e-10 ? 1 / k : 0
                }
                row.mn = mass(c.n); row.m1 = mass(row.t1); row.m2 = mass(row.t2); row.mu = mu
                let vn = simd_dot(speed(j, c.p) - speed(i, c.p), c.n), gap = -c.depth
                let reaches = gap <= 0 || vn * dt < -gap
                if reaches && -vn > 0.35 && e > 0 {
                    // The speed it has when it really touches, not the speed a step early or late.
                    let fall = 2 * gravity * abs(c.n.y) * gap
                    row.target = e * max(0, vn * vn + fall).squareRoot()
                    // It still has the gap to fall before it turns back.
                    if gap > 0 { row.push = -gap * (1 + e) / dt }
                } else {
                    row.target = gap > 0 ? -gap / dt : 0
                }
                if c.depth > 0.001 { row.push = min(2, (c.depth - 0.001) * 0.2 / dt) }
                if reaches && -vn > struck { struck = -vn; when = t + (gap > 0 && vn < 0 ? Double(gap / -vn) : 0) }
                if let old, row.target <= 0.01 {
                    let local = bodies[i].q.inverse.act(row.ra)
                    var best: Float = 0.0016, m = -1
                    for (x, o) in old.enumerated() { let d = simd_distance_squared(o.local, local); if d < best { best = d; m = x } }
                    if m >= 0 { row.jn = old[m].n; row.j1 = old[m].t1; row.j2 = old[m].t2 }
                }
                rows.append(row)
            }
            // A new touch that is hard enough is a moment a sound can be put on.
            if first && old == nil && struck > 0.3 {
                let who = j < n && simd_length_squared(bodies[j].v) > simd_length_squared(bodies[i].v) ? j : i
                if Float(when) - bodies[who].lastHit > 0.08 {
                    found.append((when, min(1, Double(struck) / 5), who))
                    bodies[who].lastHit = Float(when)
                }
            }
            if j < n && invM[i] > 0 && invM[j] > 0 { link[root(i)] = root(j) }
            // Something moved by the script wakes what it touches.
            if j < n && (parts[i].keys != nil || parts[j].keys != nil) && simd_length_squared(speed(i, contacts[0].p) - speed(j, contacts[0].p)) > 0.001 { bodies[i].quiet = 0; bodies[j].quiet = 0 }
        }
        for (i, j) in pairs {
            let c = collide(parts[i].shape, worlds[i], parts[j].shape, worlds[j], margins[i] + margins[j])
            add(i, j, c, (parts[i].friction * parts[j].friction).squareRoot(), max(parts[i].bounce, parts[j].bounce))
        }
        if let floor {
            for i in 0..<n where invM[i] > 0 && worlds[i].low.y < floor + margins[i] {
                let r = parts[i].shape.radius
                var c: [Contact] = []
                for p in worlds[i].verts where p.y - r - floor < margins[i] { c.append(Contact(p: V(p.x, (p.y - r + floor) / 2, p.z), n: V(0, -1, 0), depth: floor - (p.y - r))) }
                add(i, n, four(c), parts[i].friction, parts[i].bounce)
            }
        }
        var v = bodies.map(\.v) + [.zero], w = bodies.map(\.w) + [.zero]
        var pv = [V](repeating: .zero, count: n + 1), pw = pv
        @inline(__always) func give(_ r: Row, _ j: V, _ v: inout [V], _ w: inout [V]) {
            v[r.a] -= j * invM[r.a]; w[r.a] -= invI[r.a] * simd_cross(r.ra, j)
            v[r.b] += j * invM[r.b]; w[r.b] += invI[r.b] * simd_cross(r.rb, j)
        }
        for r in rows { give(r, r.n * r.jn + r.t1 * r.j1 + r.t2 * r.j2, &v, &w) }
        // Joints: where their two points are now, and the push that holds them together.
        struct Held { var ra: V; var rb: V; var a: Int; var b: Int; var mass: simd_float3x3; var bias: V }
        let held: [Held] = joints.map { j in
            let ra = bodies[j.a].q.act(j.la), b = j.b < 0 ? n : j.b
            let rb = j.b < 0 ? V.zero : bodies[j.b].q.act(j.lb)
            let pa = bodies[j.a].p + ra, pb = j.b < 0 ? j.lb : bodies[j.b].p + rb
            func skew(_ r: V) -> simd_float3x3 { simd_float3x3(V(0, r.z, -r.y), V(-r.z, 0, r.x), V(r.y, -r.x, 0)) }
            let sa = skew(ra), sb = skew(rb)
            var k = simd_float3x3(diagonal: V(repeating: invM[j.a] + invM[b]))
            k = k - sa * invI[j.a] * sa - sb * invI[b] * sb
            var error = pb - pa
            var mass = k.determinant > 1e-20 ? k.inverse : simd_float3x3(0)
            if j.length >= 0 {
                let d = pb - pa, l = max(1e-5, simd_length(d)), u = d / l
                error = u * (l - j.length)
                let m = simd_dot(u, k * u)
                mass = m > 1e-10 ? simd_float3x3(u * u.x / m, u * u.y / m, u * u.z / m) : simd_float3x3(0)
            }
            return Held(ra: ra, rb: rb, a: j.a, b: b, mass: mass, bias: error * 0.2 / dt)
        }
        var jp = [V](repeating: .zero, count: joints.count)
        for it in 0..<14 {
            for (x, h) in held.enumerated() {
                let rel = v[h.b] + simd_cross(w[h.b], h.rb) - v[h.a] - simd_cross(w[h.a], h.ra)
                let j = h.mass * -rel
                jp[x] += j
                v[h.a] -= j * invM[h.a]; w[h.a] -= invI[h.a] * simd_cross(h.ra, j)
                v[h.b] += j * invM[h.b]; w[h.b] += invI[h.b] * simd_cross(h.rb, j)
                // The same again for the drift, kept apart so that it adds no speed.
                let off = pv[h.b] + simd_cross(pw[h.b], h.rb) - pv[h.a] - simd_cross(pw[h.a], h.ra)
                let p = h.mass * -(off + h.bias)
                pv[h.a] -= p * invM[h.a]; pw[h.a] -= invI[h.a] * simd_cross(h.ra, p)
                pv[h.b] += p * invM[h.b]; pw[h.b] += invI[h.b] * simd_cross(h.rb, p)
                let joint = joints[x]
                if joint.axisA != .zero {
                    // A hinge: no turning across the axis, and the two axes drawn into line.
                    let a = bodies[h.a].q.act(joint.axisA), b = h.b < n ? bodies[h.b].q.act(joint.axisB) : joint.axisB
                    let u = simd_normalize(abs(a.x) < 0.8 ? simd_cross(a, V(1, 0, 0)) : simd_cross(a, V(0, 1, 0))), q = simd_cross(a, u)
                    let lean = simd_cross(a, b)
                    for d in [u, q] {
                        let m = simd_dot(d, invI[h.a] * d) + simd_dot(d, invI[h.b] * d)
                        if m < 1e-10 { continue }
                        let j = d * ((simd_dot(lean, d) * 0.2 / dt - simd_dot(w[h.b] - w[h.a], d)) / m)
                        w[h.a] -= invI[h.a] * j; w[h.b] += invI[h.b] * j
                    }
                }
            }
            for i in rows.indices {
                var r = rows[i]
                let rel = v[r.b] + simd_cross(w[r.b], r.rb) - v[r.a] - simd_cross(w[r.a], r.ra)
                let jn = max(0, r.jn + (r.target - simd_dot(rel, r.n)) * r.mn), dn = jn - r.jn
                r.jn = jn
                give(r, r.n * dn, &v, &w)
                let slide = v[r.b] + simd_cross(w[r.b], r.rb) - v[r.a] - simd_cross(w[r.a], r.ra)
                var j1 = r.j1 - simd_dot(slide, r.t1) * r.m1, j2 = r.j2 - simd_dot(slide, r.t2) * r.m2
                let most = r.mu * r.jn, long = (j1 * j1 + j2 * j2).squareRoot()
                if long > most { let s = long > 0 ? most / long : 0; j1 *= s; j2 *= s }
                let d = r.t1 * (j1 - r.j1) + r.t2 * (j2 - r.j2)
                r.j1 = j1; r.j2 = j2
                give(r, d, &v, &w)
                if r.push != 0 && it < 8 {
                    let off = pv[r.b] + simd_cross(pw[r.b], r.rb) - pv[r.a] - simd_cross(pw[r.a], r.ra)
                    var jp = r.jp + (r.push - simd_dot(off, r.n)) * r.mn
                    if r.push > 0 { jp = max(0, jp) }
                    give(r, r.n * (jp - r.jp), &pv, &pw)
                    r.jp = jp
                }
                rows[i] = r
            }
        }
        for r in rows where r.jn > 0 { kept[r.key, default: []].append(Kept(local: bodies[r.a].q.inverse.act(r.ra), n: r.jn, t1: r.j1, t2: r.j2)) }
        // What has been still for half a second, with all it rests on, stays still.
        var awake = [Bool](repeating: false, count: n)
        for i in 0..<n where invM[i] > 0 {
            if simd_length_squared(v[i]) < 0.0016 && simd_length_squared(w[i]) < 0.01 { bodies[i].quiet += 1 } else { bodies[i].quiet = 0 }
            if bodies[i].quiet < 120 { awake[root(i)] = true }
        }
        for x in held.indices where joints[x].b >= 0 { if bodies[joints[x].a].quiet < 120 || bodies[joints[x].b].quiet < 120 { awake[root(joints[x].a)] = true; awake[root(joints[x].b)] = true } }
        for i in 0..<n {
            if parts[i].keys != nil {
                bodies[i].p += bodies[i].v * dt
                bodies[i].q = turned(parts[i].keys!.at(t + RigidSim.dt).turn)
                continue
            }
            if invM[i] == 0 { continue }
            if !awake[root(i)] { bodies[i].v = .zero; bodies[i].w = .zero; continue }
            bodies[i].v = v[i]; bodies[i].w = w[i]
            bodies[i].p += (v[i] + pv[i]) * dt
            let turn = w[i] + pw[i], a = simd_length(turn) * dt
            if a > 1e-8 { bodies[i].q = simd_normalize(simd_quatf(angle: a, axis: simd_normalize(turn)) * bodies[i].q) }
        }
        s.bodies = bodies; s.kept = kept; s.jp = jp
    }

    private func moment(_ t: Double) -> [Body] {
        let (k, f) = take.place(t)
        take.go(k)
        var a = s.bodies
        if f > 1e-4 {
            take.go(k + 1)
            for i in a.indices {
                let b = s.bodies[i]
                a[i].p = simd_mix(a[i].p, b.p, V(repeating: f)); a[i].q = simd_slerp(a[i].q, b.q, f)
                a[i].v = simd_mix(a[i].v, b.v, V(repeating: f))
            }
        }
        return a
    }
    public func poses(at t: Double) -> [Pose] { moment(t).map { Pose(at: $0.p, turn: $0.q) } }
    public func mesh(at t: Double) -> Mesh? { Mesh.together(pieces, poses(at: t)) }
    public func points(at t: Double) -> [SIMD4<Float>] { moment(t).enumerated().map { SIMD4($0.element.p, parts[$0.offset].shape.bound) } }
    /// Speeds and weights, for checks.
    func momentum(at t: Double) -> SIMD3<Float> {
        moment(t).enumerated().reduce(V.zero) { $0 + (parts[$1.offset].invMass > 0 ? $1.element.v * parts[$1.offset].mass : .zero) }
    }
}

// MARK: soft things made of points

/// A ball in the way of cloth, rope or blobs, still or moved by keys.
private struct Ball { var path: Path3; var r: Float }
private func balls(_ a: JSON) throws -> [Ball] {
    try a.list("balls", 20).map { Ball(path: try Path3($0, $0.place("at", .zero)), r: Float($0.number("r", 0.3, 0.01...50))) }
}
private struct Points { var p: [V]; var old: [V] }

/// Moves each point on by what it was doing, then keeps it out of the floor and the balls.
private func push(_ s: inout Points, _ i: Int, _ force: V, _ h: Float, _ slow: Float) {
    let p = s.p[i], v = (p - s.old[i]) * slow
    s.old[i] = p
    s.p[i] = p + v + force * h * h
}
private func keepOut(_ s: inout Points, _ i: Int, _ t: Double, _ floor: Float?, _ balls: [Ball], _ thick: Float) {
    if let floor, s.p[i].y < floor + thick {
        s.p[i].y = floor + thick
        let v = s.p[i] - s.old[i]
        s.old[i] += V(v.x, 0, v.z) * 0.6
    }
    for b in balls {
        let c = b.path.at(t).at, d = s.p[i] - c, l = simd_length(d)
        if l < b.r + thick {
            s.p[i] = c + (l > 1e-5 ? d / l : V(0, 1, 0)) * (b.r + thick)
            s.old[i] += (s.p[i] - s.old[i]) * 0.25
        }
    }
}

final class ClothSim: Simulation {
    private var s: Points
    private var take: Recording<Points>!
    private let nx, ny: Int
    private let color: V
    fileprivate let rest: [(Int, Int, Float)]

    init(_ a: JSON) throws {
        let size = simd_clamp(a.pair("size", SIMD2(2, 1.4)), SIMD2(repeating: 0.05), SIMD2(repeating: 50))
        let cells = a.count("cells", 40, 4...120)
        let nx = max(2, Int((Float(cells) * min(1, size.x / size.y)).rounded())) + 1, ny = max(2, Int((Float(cells) * min(1, size.y / size.x)).rounded())) + 1
        self.nx = nx; self.ny = ny
        color = linearLight(tint(a["color"], SIMD4(0.8, 0.16, 0.2, 1)))
        let table = a.words("plane", "wall") == "table", at = a.place("at", V(0, table ? 1.5 : 1.8, 0))
        var p: [V] = []
        for j in 0..<ny {
            for i in 0..<nx {
                let u = Float(i) / Float(nx - 1), v = Float(j) / Float(ny - 1)
                // Row 0 is the top of a wall, or the far edge of a table.
                p.append(table ? at + V((u - 0.5) * size.x, 0, (v - 0.5) * size.y) : at + V((u - 0.5) * size.x, (0.5 - v) * size.y, (u * 17).truncatingRemainder(dividingBy: 1) * 0.002))
            }
        }
        var held = [Bool](repeating: false, count: nx * ny)
        switch a["pins"]?.string ?? (a["pins"]?.array != nil ? "list" : table ? "none" : "top") {
        case "top": for i in 0..<nx { held[i] = true }
        case "corners": held[0] = true; held[nx - 1] = true
        case "left": for j in 0..<ny { held[j * nx] = true }
        case "none": break
        case "list":
            for q in (a["pins"]?.array ?? []).prefix(200) {
                guard let v = q.array, v.count >= 2, let x = v[0].double, let y = v[1].double, x.isFinite, y.isFinite else { continue }
                held[Int((max(0, min(1, y)) * Double(ny - 1)).rounded()) * nx + Int((max(0, min(1, x)) * Double(nx - 1)).rounded())] = true
            }
        default: throw EditError("pins are 'top', 'corners', 'left', 'none' or a list of [u, v]")
        }
        var links: [(Int, Int, Float)] = []
        var soft: [(Int, Int, Float)] = []
        for j in 0..<ny {
            for i in 0..<nx {
                let n = j * nx + i
                func tie(_ di: Int, _ dj: Int, _ into: inout [(Int, Int, Float)]) {
                    let x = i + di, y = j + dj
                    if x >= 0 && x < nx && y < ny { into.append((n, y * nx + x, simd_distance(p[n], p[y * nx + x]))) }
                }
                tie(1, 0, &links); tie(0, 1, &links); tie(1, 1, &links); tie(-1, 1, &links); tie(2, 0, &soft); tie(0, 2, &soft)
            }
        }
        rest = links
        // Each point may never be farther from a pin than it was at the start: this is what keeps heavy cloth from stretching.
        let pins = held.indices.filter { held[$0] }
        var tether: [(Int, Int, Float)] = []
        for i in p.indices where !held[i] && !pins.isEmpty {
            var best = pins[0]
            for k in pins where simd_distance_squared(p[i], p[k]) < simd_distance_squared(p[i], p[best]) { best = k }
            tether.append((i, best, simd_distance(p[i], p[best]) * 1.01))
        }
        s = Points(p: p, old: p)
        let dt = 1.0 / 60, subs = 12, seconds = a.seconds
        try budget(seconds / dt * Double(p.count * subs), 4e8, "cells or seconds")
        let wind = a.place("wind", .zero), gust = Float(a.number("gust", 0.5, 0...5)), gravity = Float(a.number("gravity", 9.81, -100...100))
        let floor: Float? = a["floor"]?.boolValue == false ? nil : Float(a.number("floor", 0, -1000...1000))
        let thick = Float(a.number("thickness", 0.01, 0.001...1)), stiff = Float(a.number("stiffness", 0.95, 0.1...1)), ball = try balls(a)
        take = Recording(seconds: seconds, dt: dt, bytes: p.count * 32, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let h = Float(dt) / Float(subs)
            // The wind on each point, by how squarely the cloth there faces it.
            var air = [V](repeating: .zero, count: s.p.count)
            if wind != .zero {
                let t = Float(Double(k) * dt)
                for j in 0..<ny - 1 {
                    for i in 0..<nx - 1 {
                        let q = [j * nx + i, j * nx + i + 1, (j + 1) * nx + i + 1, (j + 1) * nx + i]
                        var n = simd_cross(s.p[q[2]] - s.p[q[0]], s.p[q[3]] - s.p[q[1]])
                        if simd_length_squared(n) < 1e-14 { continue }
                        n = simd_normalize(n)
                        let mid = (s.p[q[0]] + s.p[q[2]]) * 0.5, v = (mid - (s.old[q[0]] + s.old[q[2]]) * 0.5) / h
                        let now = wind * (1 + gust * swirl(mid * 1.7 - wind * t * 0.6, t).x) + swirl(mid * 2.6, t * 1.7) * gust * simd_length(wind) * 0.35
                        let f = n * simd_dot(now - v, n) * 3.2 + (now - v) * 0.25
                        for x in q { air[x] += f * 0.25 }
                    }
                }
            }
            for sub in 0..<subs {
                let t = Double(k) * dt + Double(sub + 1) * Double(h)
                for i in s.p.indices where !held[i] { push(&s, i, air[i] + V(0, -gravity, 0), h, 0.999) }
                s.p.withUnsafeMutableBufferPointer { q in
                    func pull(_ c: (Int, Int, Float), _ stiff: Float) {
                        let d = q[c.1] - q[c.0], l = simd_length(d)
                        let wa: Float = held[c.0] ? 0 : 1, wb: Float = held[c.1] ? 0 : 1
                        if l < 1e-7 || wa + wb == 0 { return }
                        let move = d * ((l - c.2) / l * stiff / (wa + wb))
                        q[c.0] += move * wa; q[c.1] -= move * wb
                    }
                    for c in soft { pull(c, 0.04) }
                    for c in links { pull(c, stiff) }
                    for c in tether {
                        let d = q[c.0] - q[c.1], l = simd_length(d)
                        if l > c.2 { q[c.0] = q[c.1] + d * (c.2 / l) }
                    }
                    for c in links.reversed() { pull(c, stiff * 0.6) }
                }
                for i in s.p.indices where !held[i] { keepOut(&s, i, t, floor, ball, thick) }
            }
        }
    }
    func mesh(at t: Double) -> Mesh? {
        let p = places(t)
        var m = Mesh()
        m.positions = p
        for j in 0..<ny { for i in 0..<nx { m.uvs.append(SIMD2(Float(i) / Float(nx - 1), Float(j) / Float(ny - 1))) } }
        m.colors = Array(repeating: color, count: p.count)
        for j in 0..<ny - 1 {
            for i in 0..<nx - 1 {
                let a = UInt32(j * nx + i), b = a + 1, c = a + UInt32(nx), d = c + 1
                m.triangles += [a, c, d, a, d, b]
            }
        }
        m.shareNormals()
        return m
    }
    private func places(_ t: Double) -> [V] {
        let (k, f) = take.place(t)
        take.go(k)
        var p = s.p
        if f > 1e-4 { take.go(k + 1); for i in p.indices { p[i] = simd_mix(p[i], s.p[i], V(repeating: f)) } }
        return p
    }
    func points(at t: Double) -> [SIMD4<Float>] { places(t).map { SIMD4($0, 0.01) } }
    /// The most any thread is longer than it was cut, as a part of its length.
    func stretch(at t: Double) -> Float {
        let p = places(t)
        return rest.map { simd_distance(p[$0.0], p[$0.1]) / $0.2 - 1 }.max() ?? 0
    }
}

final class RopeSim: Simulation {
    private var s: Points
    private var take: Recording<Points>!
    private let r: Float, color: V

    init(_ a: JSON) throws {
        let from = a.place("from", V(-1, 2, 0)), to = a.place("to", V(1, 2, 0)), n = a.count("links", 30, 1...300)
        let span = simd_distance(from, to), length = Float(a.number("length", Double(span) * 1.1, 0.01...1000))
        let p = (0...n).map { simd_mix(from, to, V(repeating: Float($0) / Float(n))) }
        s = Points(p: p, old: p)
        r = Float(a.number("r", 0.02, 0.002...2)); color = linearLight(tint(a["color"], SIMD4(0.85, 0.66, 0.42, 1)))
        let pins = a.words("pins", "both"), each = length / Float(n)
        var held = [Bool](repeating: false, count: n + 1)
        if pins == "start" || pins == "both" { held[0] = true }
        if pins == "both" { held[n] = true }
        let dt = 1.0 / 60, subs = 20, seconds = a.seconds
        try budget(seconds / dt * Double((n + 1) * subs), 4e8, "links or seconds")
        let wind = a.place("wind", .zero), gravity = Float(a.number("gravity", 9.81, -100...100)), thick = r, ball = try balls(a)
        let floor: Float? = a["floor"]?.boolValue == false ? nil : Float(a.number("floor", 0, -1000...1000))
        take = Recording(seconds: seconds, dt: dt, bytes: (n + 1) * 32, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let h = Float(dt) / Float(subs)
            for sub in 0..<subs {
                let t = Double(k) * dt + Double(sub + 1) * Double(h)
                for i in 0...n where !held[i] {
                    let v = (s.p[i] - s.old[i]) / h
                    let air = wind == .zero ? V.zero : (wind + swirl(s.p[i] * 2, Float(t)) * simd_length(wind) * 0.4 - v) * 0.8
                    push(&s, i, air + V(0, -gravity, 0), h, 0.9995)
                }
                for pass in 0..<4 {
                    for x in 0..<n {
                        let i = pass % 2 == 0 ? x : n - 1 - x
                        let d = s.p[i + 1] - s.p[i], l = simd_length(d)
                        let wa: Float = held[i] ? 0 : 1, wb: Float = held[i + 1] ? 0 : 1
                        if l < 1e-7 || wa + wb == 0 { continue }
                        let move = d * ((l - each) / l / (wa + wb))
                        s.p[i] += move * wa; s.p[i + 1] -= move * wb
                    }
                }
                // A little stiffness, so it curves and does not kink.
                for i in 0..<max(0, n - 1) {
                    let d = s.p[i + 2] - s.p[i], l = simd_length(d)
                    let wa: Float = held[i] ? 0 : 1, wb: Float = held[i + 2] ? 0 : 1
                    if l < 1e-7 || l > each * 2 || wa + wb == 0 { continue }
                    let move = d * ((l - each * 2) / l * 0.08 / (wa + wb))
                    s.p[i] += move * wa; s.p[i + 2] -= move * wb
                }
                for i in 0...n where !held[i] { keepOut(&s, i, t, floor, ball, thick) }
            }
        }
    }
    private func places(_ t: Double) -> [V] {
        let (k, f) = take.place(t)
        take.go(k)
        var p = s.p
        if f > 1e-4 { take.go(k + 1); for i in p.indices { p[i] = simd_mix(p[i], s.p[i], V(repeating: f)) } }
        return p
    }
    func points(at t: Double) -> [SIMD4<Float>] { places(t).map { SIMD4($0, r) } }
    func mesh(at t: Double) -> Mesh? { tube(places(t), r, r, color, 8) }
}

/// A round skin along a line of points.
private func tube(_ p: [V], _ start: Float, _ end: Float, _ color: V, _ around: Int) -> Mesh {
    var m = Mesh()
    var side = V(0, 0, 1)
    for i in p.indices {
        let d = p[min(p.count - 1, i + 1)] - p[max(0, i - 1)], way = simd_length_squared(d) > 1e-12 ? simd_normalize(d) : V(0, 1, 0)
        // Carry the last side along so that the skin does not twist.
        var u = side - way * simd_dot(side, way)
        if simd_length_squared(u) < 1e-6 { u = simd_cross(way, V(1, 0, 0)) }
        side = simd_normalize(u)
        let q = simd_cross(way, side), r = start + (end - start) * Float(i) / Float(max(1, p.count - 1))
        for k in 0...around {
            let a = Float(k) / Float(around) * 2 * .pi, n = side * cos(a) + q * sin(a)
            m.positions.append(p[i] + n * r); m.normals.append(n); m.colors.append(color)
            m.uvs.append(SIMD2(Float(k) / Float(around), Float(i) / Float(max(1, p.count - 1))))
        }
    }
    let w = UInt32(around + 1)
    for i in 0..<max(0, p.count - 1) {
        for k in 0..<around {
            let a = UInt32(i) * w + UInt32(k), b = a + w
            m.triangles += [a, a + 1, b + 1, a, b + 1, b]
        }
    }
    return m
}

final class SoftSim: Simulation {
    private struct State { var all: Points; var turn: [simd_quatf]; var down: [Bool] }
    private var s: State
    private var take: Recording<State>!
    private var found: [(t: Double, force: Double, body: Int)] = []
    private let count: Int, triangles: [UInt32], colors: [V], rest: [V], blobs: Int, seconds: Double
    var hits: [(t: Double, force: Double, body: Int)] { take.go(take.last); return found.filter { $0.t <= seconds } }

    init(_ a: JSON) throws {
        var list = try a.list("blobs", 24)
        if list.isEmpty { list = [.object([:])] }
        let (dirs, tris) = SoftSim.sphere(2)
        count = dirs.count; blobs = list.count; triangles = tris; seconds = a.seconds
        var p: [V] = [], v: [V] = [], colors: [V] = [], radius: [Float] = [], rest: [V] = []
        let shades = ["#ff6b8a", "#ffc04d", "#4fd1c5", "#8a7dff", "#7fd857"]
        for (i, b) in list.enumerated() {
            let at = b.place("at", V(Float(i % 3) * 0.5 - 0.4, 1.4 + Float(i) * 0.6, 0)), r = Float(b.number("r", 0.3, 0.02...20))
            colors.append(linearLight(tint(b["color"], tint(.str(shades[i % shades.count]), .one))))
            radius.append(r)
            for d in dirs { p.append(at + d * r); v.append(b.place("velocity", .zero)); rest.append(d * r) }
        }
        self.colors = colors; self.rest = rest
        let dt = 1.0 / 60, subs = 10
        try budget(seconds / dt * Double(p.count * subs), 2e8, "the number of blobs or seconds")
        let n = count
        s = State(all: Points(p: p, old: p.indices.map { p[$0] - v[$0] * Float(dt) / Float(subs) }), turn: Array(repeating: simd_quatf(ix: 0, iy: 0, iz: 0, r: 1), count: list.count), down: Array(repeating: false, count: list.count))
        let stiff = Float(a.number("stiffness", 0.3, 0.02...1)), gravity = Float(a.number("gravity", 9.81, -100...100)), ball = try balls(a)
        let floor: Float? = a["floor"]?.boolValue == false ? nil : Float(a.number("floor", 0, -1000...1000))
        take = Recording(seconds: seconds, dt: dt, bytes: p.count * 32, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, first in
            let h = Float(dt) / Float(subs)
            for sub in 0..<subs {
                let t = Double(k) * dt + Double(sub + 1) * Double(h)
                for i in s.all.p.indices { push(&s.all, i, V(0, -gravity, 0), h, 0.999) }
                var mids = [V](repeating: .zero, count: blobs)
                for b in 0..<blobs {
                    let base = b * n
                    var mid = V.zero
                    for i in 0..<n { mid += s.all.p[base + i] }
                    mid /= Float(n)
                    mids[b] = mid
                    var cols = (V.zero, V.zero, V.zero)
                    for i in 0..<n { let d = s.all.p[base + i] - mid, q = self.rest[base + i]; cols.0 += d * q.x; cols.1 += d * q.y; cols.2 += d * q.z }
                    // The turn that best matches how it lies now.
                    var q = s.turn[b]
                    for _ in 0..<3 {
                        let m = simd_float3x3(q)
                        let w = (simd_cross(m.columns.0, cols.0) + simd_cross(m.columns.1, cols.1) + simd_cross(m.columns.2, cols.2))
                        let d = abs(simd_dot(m.columns.0, cols.0) + simd_dot(m.columns.1, cols.1) + simd_dot(m.columns.2, cols.2)) + 1e-9
                        let o = w / d, angle = simd_length(o)
                        if angle < 1e-6 { break }
                        q = simd_normalize(simd_quatf(angle: angle, axis: o / angle) * q)
                    }
                    s.turn[b] = q
                    // Also a stretch of the same volume, so it squashes wide as it is pressed flat.
                    var sq = Float(0)
                    for i in 0..<n { sq += simd_length_squared(self.rest[base + i]) }
                    let scale = 3 / sq
                    var lin = simd_float3x3(cols.0 * scale, cols.1 * scale, cols.2 * scale)
                    let det = lin.determinant
                    let turn = simd_float3x3(q)
                    if det > 0.05 { let k = pow(1 / det, Float(1) / 3); lin = simd_float3x3(lin.columns.0 * k, lin.columns.1 * k, lin.columns.2 * k) } else { lin = turn }
                    let goal = simd_float3x3(simd_mix(turn.columns.0, lin.columns.0, V(repeating: 0.75)), simd_mix(turn.columns.1, lin.columns.1, V(repeating: 0.75)), simd_mix(turn.columns.2, lin.columns.2, V(repeating: 0.75)))
                    let pull = stiff * 0.07
                    for i in 0..<n { s.all.p[base + i] += (goal * self.rest[base + i] + mid - s.all.p[base + i]) * pull }
                }
                // Blobs press on each other as soft balls.
                for b in 0..<blobs {
                    for c in 0..<blobs where c != b {
                        let reach = radius[c] * 1.02
                        for i in b * n..<(b + 1) * n {
                            let d = s.all.p[i] - mids[c], l = simd_length(d)
                            if l < reach && l > 1e-5 { s.all.p[i] += d / l * (reach - l) * 0.3 }
                        }
                    }
                }
                for b in 0..<blobs {
                    var touch = false, speed: Float = 0
                    for i in b * n..<(b + 1) * n {
                        if let floor, s.all.p[i].y < floor { touch = true; speed = max(speed, (s.all.old[i].y - s.all.p[i].y) / h) }
                        keepOut(&s.all, i, t, floor, ball, 0)
                    }
                    if touch && !s.down[b] && speed > 0.5 && first { found.append((t, min(1, Double(speed) / 5), b)) }
                    s.down[b] = touch
                }
            }
        }
    }
    private static func sphere(_ times: Int) -> ([V], [UInt32]) {
        let g: Float = 1.618034
        var p: [V] = [V(-1, g, 0), V(1, g, 0), V(-1, -g, 0), V(1, -g, 0), V(0, -1, g), V(0, 1, g), V(0, -1, -g), V(0, 1, -g), V(g, 0, -1), V(g, 0, 1), V(-g, 0, -1), V(-g, 0, 1)].map { simd_normalize($0) }
        var f: [UInt32] = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1]
        for _ in 0..<times {
            var mid: [Int: UInt32] = [:], out: [UInt32] = []
            func half(_ a: UInt32, _ b: UInt32) -> UInt32 {
                let key = Int(min(a, b)) * 100_000 + Int(max(a, b))
                if let m = mid[key] { return m }
                let m = UInt32(p.count); p.append(simd_normalize(p[Int(a)] + p[Int(b)])); mid[key] = m
                return m
            }
            for i in stride(from: 0, to: f.count, by: 3) {
                let a = f[i], b = f[i + 1], c = f[i + 2], x = half(a, b), y = half(b, c), z = half(c, a)
                out += [a, x, z, b, y, x, c, z, y, x, y, z]
            }
            f = out
        }
        return (p, f)
    }
    private func places(_ t: Double) -> [V] {
        let (k, f) = take.place(t)
        take.go(k)
        var p = s.all.p
        if f > 1e-4 { take.go(k + 1); for i in p.indices { p[i] = simd_mix(p[i], s.all.p[i], V(repeating: f)) } }
        return p
    }
    func mesh(at t: Double) -> Mesh? {
        var m = Mesh()
        m.positions = places(t)
        for b in 0..<blobs {
            for i in triangles { m.triangles.append(i + UInt32(b * count)) }
            m.colors += Array(repeating: colors[b], count: count)
            for i in 0..<count { let d = simd_normalize(rest[b * count + i]); m.uvs.append(SIMD2(atan2(d.z, d.x) / 6.2832 + 0.5, d.y / 2 + 0.5)) }
        }
        m.shareNormals()
        return m
    }
    func points(at t: Double) -> [SIMD4<Float>] {
        let p = places(t)
        return (0..<blobs).map { b in SIMD4(p[b * count..<(b + 1) * count].reduce(V.zero, +) / Float(count), simd_length(rest[b * count])) }
    }
}

final class GrassSim: Simulation {
    private var s: Points
    private var take: Recording<Points>!
    private let joints = 5, count: Int, length: [Float], color: V

    init(_ a: JSON) throws {
        let count = a.count("count", 600, 1...4000), area = simd_clamp(a.pair("area", SIMD2(3, 2)), SIMD2(repeating: 0.01), SIMD2(repeating: 100))
        self.count = count
        let at = a.place("at", .zero), long = Float(a.number("length", 0.3, 0.01...20)), bend = Float(a.number("bend", 0.5, 0...1))
        color = linearLight(tint(a["color"], SIMD4(0.36, 0.6, 0.22, 1)))
        var r = Chance(a.seed), p: [V] = [], length: [Float] = [], lean: [V] = []
        for _ in 0..<count {
            let root = at + V(r.next(-0.5, 0.5) * area.x, 0, r.next(-0.5, 0.5) * area.y), l = long * r.next(0.6, 1.3)
            let d = simd_normalize(V(r.next(-bend, bend), 1, r.next(-bend, bend)))
            length.append(l); lean.append(d)
            for j in 0..<5 { p.append(root + d * l * Float(j) / 4) }
        }
        self.length = length
        s = Points(p: p, old: p)
        let dt = 1.0 / 60, subs = 3, seconds = a.seconds
        try budget(seconds / dt * Double(p.count * subs), 3e8, "count or seconds")
        let wind = a.place("wind", V(1.5, 0, 0.3)), gust = Float(a.number("gust", 1, 0...5))
        take = Recording(seconds: seconds, dt: dt, bytes: p.count * 32, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let h = Float(dt) / Float(subs)
            for sub in 0..<subs {
                let t = Float(Double(k) * dt) + Float(sub + 1) * h
                for n in 0..<count {
                    let base = n * 5, l = self.length[n], each = l / 4, root = s.p[base]
                    // Gusts travel across the field.
                    let g = swirl(root * 0.9 - wind * t * 0.7, t * 0.4)
                    let air = wind * max(0, 1 + gust * g.x) + V(g.y, 0, g.z) * gust * 0.5
                    for j in 1..<5 {
                        let i = base + j, high = Float(j) / 4
                        let want = root + lean[n] * l * high
                        push(&s, i, air * 9 * high + (want - s.p[i]) * 120 * (1.2 - high * 0.7) / max(0.05, l * 3), h, 0.985)
                    }
                    for j in 1..<5 {
                        let i = base + j, d = s.p[i] - s.p[i - 1], x = max(1e-7, simd_length(d))
                        s.p[i] = s.p[i - 1] + d * (each / x)
                    }
                }
            }
        }
    }
    private func places(_ t: Double) -> [V] {
        let (k, f) = take.place(t)
        take.go(k)
        var p = s.p
        if f > 1e-4 { take.go(k + 1); for i in p.indices { p[i] = simd_mix(p[i], s.p[i], V(repeating: f)) } }
        return p
    }
    func points(at t: Double) -> [SIMD4<Float>] { places(t).map { SIMD4($0, 0.004) } }
    /// Each blade a thin ribbon that comes to a point.
    func mesh(at t: Double) -> Mesh? {
        let p = places(t)
        var m = Mesh()
        for n in 0..<count {
            let base = UInt32(m.positions.count), w = length[n] * 0.022
            var r = Chance(n)
            let q = r.next(0, 6.28), side = V(cos(q), 0, sin(q)), shade = color * r.next(0.7, 1.25)
            for j in 0..<5 {
                let at = p[n * 5 + j], d = p[n * 5 + min(4, j + 1)] - p[n * 5 + max(0, j - 1)]
                var normal = simd_cross(side, d)
                normal = simd_length_squared(normal) > 1e-12 ? simd_normalize(normal) : V(0, 0, 1)
                let half = side * w * (1 - Float(j) / 4 * 0.95)
                for s: Float in [-1, 1] {
                    m.positions.append(at + half * s); m.normals.append(normal); m.colors.append(shade * (0.45 + 0.55 * Float(j) / 4))
                    m.uvs.append(SIMD2(s * 0.5 + 0.5, Float(j) / 4))
                }
            }
            for j in 0..<4 { let a = base + UInt32(j * 2); m.triangles += [a, a + 1, a + 3, a, a + 3, a + 2] }
        }
        return m
    }
}
