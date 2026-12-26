// 3D shapes, made from what a script asks for. Metres, y up, triangles counter-clockwise seen from outside.
// Every solid is closed; only plane, disc and grid are bare sheets.
import CoreGraphics
import CoreText
import Foundation
import ModelIO
import MontartCore
import simd

public enum Solid {
    typealias V = SIMD3<Float>
    typealias P = SIMD2<Float>
    static let most = 1_500_000

    public static func make(_ kind: String, _ a: JSON, _ things: Things) throws -> Mesh {
        var a = a
        // `mesh.join(a, b)` and `mesh.file('x.obj')` arrive as a list.
        let list = a["list"]?.array
        var m: Mesh
        func segments(_ d: Int, _ lo: Int = 3, _ hi: Int = 512) -> Int { Int(a.number("segments", Double(d), Double(lo)...Double(hi))) }
        func num(_ k: String, _ d: Double, _ r: ClosedRange<Double> = 0.0001...10000) -> Float { Float(a.number(k, d, r)) }
        switch kind {
        case "box": m = box(extent(a, "size", V(1, 1, 1)), a["bevel"]?.double.map { Float($0) }, Int(a.number("round", 3, 1...12)))
        case "sphere": m = sphere(num("r", 0.5), segments(64, 8))
        case "icosphere": m = icosphere(num("r", 0.5), Int(a.number("detail", 3, 0...7)), flat: a.flag("faceted"))
        case "capsule": m = capsule(num("r", 0.25), num("h", 1, 0...10000), segments(48, 6))
        case "cylinder": let r = num("r", 0.5), h = num("h", 1); m = frustum(r, r, h, num("bevel", Double(min(r, h / 2)) * 0.04, 0...10000), segments(64))
        case "cone": let r = num("r", 0.5), h = num("h", 1), top = num("top", 0, 0...10000); m = frustum(r, top, h, num("bevel", Double(min(r, h / 2)) * 0.02, 0...10000), segments(64))
        case "torus":
            let R = num("r", 0.5), t = num("thick", 0.15), n = segments(32, 3, 128)
            let ring = (0..<n).map { i -> P in let f = Float(i) / Float(n) * 2 * .pi; return P(R + t * cos(f), t * sin(f)) }
            m = lathe(ring, segments: Int(a.number("around", 96, 3...512)), closed: true)
        case "plane", "grid", "cloth": m = sheet(a)
        case "disc": let r = num("r", 0.5), inner = num("inner", 0, 0...10000); m = lathe([P(r, 0), P(min(inner, r * 0.999), 0)], segments: segments(64))
        case "lathe":
            let p = try points2(a["profile"] ?? a["points"], most: 2000)
            guard p.count >= 2 else { throw EditError("mesh.lathe needs profile: [[r, y], ...] with at least two points") }
            m = lathe(p.map { P(max(0, $0.x), $0.y) }, segments: segments(96), closed: a.flag("closed"), crease: num("crease", 35, 0...180))
        case "extrude":
            var shapes: [[P]] = []
            if let d = a["d"]?.string ?? a["svg"]?.string {
                // SVG counts down; the world counts up.
                shapes = flatten(try SVG.path(d), steps: 12).map { $0.map { P($0.x, -$0.y) } }
                m = extrude(shapes, a, fit: num("size", 1))
            } else {
                shapes = [try points2(a["points"], most: 4000)] + (try (a["holes"]?.array ?? []).prefix(200).map { try points2($0, most: 4000) })
                guard shapes[0].count >= 3 else { throw EditError("mesh.extrude needs points: [[x, y], ...] or d: an SVG outline") }
                m = extrude(shapes, a, fit: a["size"]?.double.map { Float($0) })
            }
        case "slab":
            let s = extent(a, "size", V(1, 0.1, 1)), r = min(num("corner", Double(min(s.x, s.z)) * 0.12, 0...10000), min(s.x, s.z) / 2)
            var p: [P] = []
            for (cx, cy, from) in [(1, 1, 0.0), (-1, 1, 90.0), (-1, -1, 180.0), (1, -1, 270.0)] {
                for i in 0...10 { let f = Float(from + Double(i) * 9) * .pi / 180; p.append(P(Float(cx) * (s.x / 2 - r), Float(cy) * (s.z / 2 - r)) + max(r, 1e-4) * P(cos(f), sin(f))) }
            }
            // Cut flat on the floor: the outline is in x and z, the thickness is y.
            m = extrude([tidy(p)], depth: s.y, bevel: a["bevel"]?.double.map { Float($0) } ?? s.y * 0.2)
            apply(&m) { V($0.x, $0.z, -$0.y) }
        case "text": m = try text(a)
        case "tube": m = try tube(a, try points3(a["path"] ?? a["points"], most: 4000))
        case "helix":
            let r = num("r", 0.4), h = num("h", 1, 0...10000), turns = num("turns", 4, 0.1...200)
            let n = Int(min(3000, max(12, turns * 48)))
            let path = (0...n).map { i -> V in let k = Float(i) / Float(n), f = k * turns * 2 * .pi; return V(r * sin(f), (k - 0.5) * h, r * cos(f)) }
            var b = a; b["smooth"] = .bool(false); if b["r"] != nil { b["r"] = nil }; b["r"] = .num(a.number("thick", 0.06, 0.0001...100))
            m = try tube(b, path)
        case "gear":
            let teeth = Int(a.number("teeth", 16, 3...200)), r = num("r", 0.5), tall = num("tooth", Double(r) * 0.16, 0...10000), hole = num("hole", Double(r) * 0.25, 0...10000)
            var p: [P] = []
            for i in 0..<teeth {
                for (k, rr) in [(0.0, r - tall), (0.18, r), (0.42, r), (0.6, r - tall), (0.8, r - tall)] {
                    let f = Float((Double(i) + k) / Double(teeth)) * 2 * .pi
                    p.append(max(rr, r * 0.2) * P(cos(f), sin(f)))
                }
            }
            var shapes = [p]
            if hole > 0 { let h = min(hole, (r - tall) * 0.9); shapes.append((0..<48).map { i in let f = Float(i) / 48 * 2 * .pi; return h * P(cos(f), sin(f)) }) }
            let d = num("depth", Double(r) * 0.25)
            m = extrude(shapes, depth: d, bevel: a["bevel"]?.double.map { Float($0) } ?? min(d, tall) * 0.12)
        case "terrain": m = terrain(a)
        case "blob": m = try blob(a)
        case "file", "model": m = try file(a["name"]?.string ?? a["file"]?.string ?? list?.first?.string ?? "", things)
            if let s = a["fit"]?.double, s > 0 { let b = m.bounds, c = (b.low + b.high) / 2, k = Float(s) / max(1e-9, (b.high - b.low).max()); apply(&m) { ($0 - c) * k } }
        case "join":
            let parts = a["parts"]?.array ?? flat(list ?? [])
            m = Mesh()
            for p in parts.prefix(2000) {
                var one = try mesh(p, things)
                place(&one, p)
                append(&m, one)
                if m.triangles.count / 3 > most { throw EditError("that joined shape has too many triangles") }
            }
        case "scatter": m = try scatter(a, things)
        case "change", "bend", "twist", "taper", "noise":
            guard let source = a["mesh"] ?? list?.first else { throw EditError("mesh.\(kind) needs mesh: a shape") }
            m = try mesh(source, things)
            // `mesh.twist({ mesh: b, angle: 90 })` means the same as `mesh.change({ mesh: b, twist: 90 })`.
            if kind != "change", let v = a["angle"] ?? a["amount"] { a[kind] = v }
        default: throw EditError("there is no 3D shape called \(kind.prefix(40))")
        }
        if m.triangles.isEmpty { throw EditError("mesh.\(kind) came out empty") }
        // For a tube, taper is how its radius runs, which is already done.
        if kind == "tube" || kind == "helix" { a["taper"] = nil }
        deform(&m, a)
        place(&m, a)
        if a.flag("foot") { let y = m.bounds.low.y; apply(&m) { $0 - V(0, y, 0) } }
        if let c = a["color"]?.string ?? nil { m.colors = [V](repeating: linear(.str(c)) ?? .one, count: m.positions.count) }
        if m.triangles.count / 3 > most { throw EditError("mesh.\(kind) has too many triangles") }
        if !m.positions.allSatisfy({ $0.x.isFinite && $0.y.isFinite && $0.z.isFinite && abs($0.x) < 1e6 && abs($0.y) < 1e6 && abs($0.z) < 1e6 }) { throw EditError("mesh.\(kind) has points that are not numbers or lie too far away") }
        return m
    }

    // MARK: reading values

    /// A colour as the script writes it, made linear.
    static func linear(_ j: JSON) -> V? {
        var c = V.zero
        if let a = j.array, a.count >= 3 { c = V(Float(a[0].double ?? 0), Float(a[1].double ?? 0), Float(a[2].double ?? 0)) }
        else if var h = j.string {
            h = h.replacingOccurrences(of: "#", with: "")
            if h.count < 6 { h = h.map { "\($0)\($0)" }.joined() }
            guard h.count >= 6, let v = UInt32(h.prefix(6), radix: 16) else { return nil }
            c = V(Float(v >> 16 & 255), Float(v >> 8 & 255), Float(v & 255)) / 255
        } else { return nil }
        func un(_ x: Float) -> Float { let x = min(1, max(0, x.isFinite ? x : 0)); return x <= 0.04045 ? x / 12.92 : pow((x + 0.055) / 1.055, 2.4) }
        return V(un(c.x), un(c.y), un(c.z))
    }
    /// One number for all three, or three of them, each above nothing.
    static func extent(_ a: JSON, _ k: String, _ d: V) -> V { simd_clamp(a.vector(k, d), V(repeating: 1e-4), V(repeating: 1e4)) }
    static func points2(_ j: JSON?, most: Int) throws -> [P] {
        let a = j?.array ?? []
        if a.count > most { throw EditError("that outline has more than \(most) points") }
        return try a.map { p in
            guard let v = p.array, v.count >= 2, let x = v[0].double, let y = v[1].double, x.isFinite, y.isFinite, abs(x) < 1e6, abs(y) < 1e6 else { throw EditError("a point in an outline is [x, y]") }
            return P(Float(x), Float(y))
        }
    }
    static func points3(_ j: JSON?, most: Int) throws -> [V] {
        let a = j?.array ?? []
        if a.count > most { throw EditError("that path has more than \(most) points") }
        return try a.map { p in
            guard let v = p.array, v.count >= 3, let x = v[0].double, let y = v[1].double, let z = v[2].double, x.isFinite, y.isFinite, z.isFinite, max(abs(x), abs(y), abs(z)) < 1e6 else { throw EditError("a point in a path is [x, y, z]") }
            return V(Float(x), Float(y), Float(z))
        }
    }
    static func flat(_ a: [JSON]) -> [JSON] { a.flatMap { $0.array ?? [$0] } }
    /// A shape named by the script: its number, `{ mesh: n }`, or that with a place of its own.
    static func mesh(_ j: JSON, _ things: Things) throws -> Mesh {
        var j = j
        for _ in 0..<4 { if let v = j["mesh"] { j = v } else { break } }
        guard let i = j.intValue, things.meshes.indices.contains(i) else { throw EditError("that is not a shape made with mesh.*") }
        return things.meshes[i]
    }

    // MARK: moving points

    /// Degrees about x, then y, then z; or a quaternion [x, y, z, w].
    static func turning(_ a: JSON) -> simd_quatf {
        let q = a.numbers("quat")
        if q.count == 4 {
            let v = simd_quatf(ix: Float(q[0]), iy: Float(q[1]), iz: Float(q[2]), r: Float(q[3]))
            return v.length > 1e-6 && v.length.isFinite ? v.normalized : simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
        }
        let d = a.vector("turn", .zero) * (.pi / 180)
        return simd_quatf(angle: d.z, axis: V(0, 0, 1)) * simd_quatf(angle: d.y, axis: V(0, 1, 0)) * simd_quatf(angle: d.x, axis: V(1, 0, 0))
    }
    static func transform(_ at: V, _ turn: simd_quatf, _ scale: V) -> simd_float4x4 {
        let r = simd_float3x3(turn)
        var s = scale
        for i in 0..<3 where abs(s[i]) < 1e-5 || !s[i].isFinite { s[i] = 1e-5 }
        return simd_float4x4(SIMD4(r.columns.0 * s.x, 0), SIMD4(r.columns.1 * s.y, 0), SIMD4(r.columns.2 * s.z, 0), SIMD4(at, 1))
    }
    /// The `at`, `turn` and `scale` of a part.
    static func place(_ m: inout Mesh, _ a: JSON) {
        if a["color"]?.string != nil, let c = linear(a["color"]!) { m.colors = [V](repeating: c, count: m.positions.count) }
        if a["at"] == nil, a["turn"] == nil, a["quat"] == nil, a["scale"] == nil { return }
        let t = transform(a.vector("at", .zero), turning(a), a.vector("scale", .one))
        let r = simd_float3x3(V(t.columns.0.x, t.columns.0.y, t.columns.0.z), V(t.columns.1.x, t.columns.1.y, t.columns.1.z), V(t.columns.2.x, t.columns.2.y, t.columns.2.z))
        let n = r.inverse.transpose
        for i in m.positions.indices {
            m.positions[i] = r * m.positions[i] + V(t.columns.3.x, t.columns.3.y, t.columns.3.z)
            m.normals[i] = unit(n * m.normals[i])
        }
        if r.determinant < 0 { flip(&m, normals: false) }
    }
    static func unit(_ v: V) -> V { let l = simd_length(v); return l > 1e-20 ? v / l : V(0, 1, 0) }
    /// Moves every point by a rule that only asks where it is, so what was joined stays joined; normals follow the rule.
    static func apply(_ m: inout Mesh, _ f: (V) -> V) {
        let b = m.bounds, e = max(1e-5, (b.high - b.low).max() * 1e-3)
        for i in m.positions.indices {
            let p = m.positions[i], q = f(p)
            let x = (f(p + V(e, 0, 0)) - q) / e, y = (f(p + V(0, e, 0)) - q) / e, z = (f(p + V(0, 0, e)) - q) / e
            let j = simd_float3x3(x, y, z)
            if abs(j.determinant) > 1e-9 { m.normals[i] = unit(j.inverse.transpose * m.normals[i]) }
            m.positions[i] = q
        }
    }
    static func flip(_ m: inout Mesh, normals: Bool = true) {
        for i in stride(from: 0, to: m.triangles.count - 2, by: 3) { m.triangles.swapAt(i + 1, i + 2) }
        if normals { m.normals = m.normals.map { -$0 } }
    }
    static func volume(_ m: Mesh) -> Float {
        var v: Float = 0
        let c = m.positions.first ?? .zero
        for i in stride(from: 0, to: m.triangles.count - 2, by: 3) {
            v += simd_dot(m.positions[Int(m.triangles[i])] - c, simd_cross(m.positions[Int(m.triangles[i + 1])] - c, m.positions[Int(m.triangles[i + 2])] - c))
        }
        return v / 6
    }
    static func append(_ a: inout Mesh, _ b: Mesh) {
        let n = UInt32(a.positions.count)
        if !a.colors.isEmpty || !b.colors.isEmpty {
            if a.colors.isEmpty { a.colors = [V](repeating: .one, count: a.positions.count) }
            a.colors += b.colors.isEmpty ? [V](repeating: .one, count: b.positions.count) : b.colors
        }
        a.positions += b.positions; a.normals += b.normals
        a.uvs += b.uvs.count == b.positions.count ? b.uvs : [P](repeating: .zero, count: b.positions.count)
        a.triangles += b.triangles.map { $0 + n }
    }

    // MARK: bend, twist, taper, noise

    static func deform(_ m: inout Mesh, _ a: JSON) {
        let bend = Float(a.number("bend", 0, -720...720)) * .pi / 180, twist = Float(a.number("twist", 0, -3600...3600)) * .pi / 180
        let taper = a["taper"]?.double.map { Float(min(20, max(0, $0.isFinite ? $0 : 1))) }
        let noisy = a["noise"]
        var amount: Float = 0, grain: Float = 3, seed: Float = 0
        if let k = noisy?.double { amount = Float(min(100, max(-100, k))) }
        else if let o = noisy, o.pairs != nil { amount = Float(o.number("amount", 0.05, -100...100)); grain = Float(o.number("scale", 3, 0.01...1000)); seed = Float(o.number("seed", 0)) }
        if noisy != nil { amount = amount.isFinite ? amount : 0 }
        if bend == 0, twist == 0, taper == nil, amount == 0 { return }
        let box = m.bounds, size = box.high - box.low, mid = (box.high + box.low) / 2
        // Enough points to curve: split long edges first.
        // Noise needs points closer than its bumps are wide; a small stone needs only a few.
        let longest = amount != 0 ? max(size.max() / 96, min(size.max() / 6, 1 / (grain * 8))) : size.max() / 40
        refine(&m, to: max(longest, 1e-5))
        if let taper { apply(&m) { p in let k = 1 + (taper - 1) * min(1, max(0, (p.y - box.low.y) / max(1e-6, size.y))); return V(mid.x + (p.x - mid.x) * k, p.y, mid.z + (p.z - mid.z) * k) } }
        if twist != 0 { apply(&m) { p in let f = twist * (p.y - mid.y) / max(1e-6, size.y), x = p.x - mid.x, z = p.z - mid.z; return V(mid.x + x * cos(f) + z * sin(f), p.y, mid.z - x * sin(f) + z * cos(f)) } }
        if amount != 0 {
            // A field of pushes through space, so seams cannot part.
            apply(&m) { p in
                let q = p * grain + V(repeating: seed * 7.31)
                return p + amount * 2 * V(fbm(q, 3) - 0.5, fbm(q + V(19.1, 7.7, 3.3), 3) - 0.5, fbm(q + V(5.9, 31.4, 11.8), 3) - 0.5)
            }
        }
        if bend != 0 {
            // Bent along its longer side on the floor, curving upwards.
            let along = size.x >= size.z ? 0 : 2, length = max(1e-6, size[along]), radius = length / bend
            apply(&m) { p in
                let s = p[along] - mid[along], f = s / radius, r = radius - (p.y - mid.y)
                var q = p
                q[along] = mid[along] + r * sin(f)
                q.y = mid.y + radius - r * cos(f)
                return q
            }
        }
    }
    static func refine(_ m: inout Mesh, to longest: Float) {
        for _ in 0..<9 {
            if m.triangles.count / 3 > 150_000 { return }
            var halves = [UInt64: UInt32](), out: [UInt32] = [], split = false
            func middle(_ a: UInt32, _ b: UInt32) -> UInt32? {
                let i = Int(a), j = Int(b)
                if simd_distance(m.positions[i], m.positions[j]) <= longest { return nil }
                let key = UInt64(min(a, b)) << 32 | UInt64(max(a, b))
                if let k = halves[key] { return k }
                let k = UInt32(m.positions.count)
                m.positions.append((m.positions[i] + m.positions[j]) / 2)
                m.normals.append(unit(m.normals[i] + m.normals[j]))
                m.uvs.append((m.uvs[i] + m.uvs[j]) / 2)
                if !m.colors.isEmpty { m.colors.append((m.colors[i] + m.colors[j]) / 2) }
                halves[key] = k
                return k
            }
            out.reserveCapacity(m.triangles.count * 2)
            for t in stride(from: 0, to: m.triangles.count - 2, by: 3) {
                let v = [m.triangles[t], m.triangles[t + 1], m.triangles[t + 2]]
                let h = [middle(v[0], v[1]), middle(v[1], v[2]), middle(v[2], v[0])]
                switch h.compactMap({ $0 }).count {
                case 0: out += v
                case 3: out += [v[0], h[0]!, h[2]!, h[0]!, v[1], h[1]!, h[2]!, h[1]!, v[2], h[0]!, h[1]!, h[2]!]; split = true
                case 1:
                    let k = h.firstIndex { $0 != nil }!, a = v[k], b = v[(k + 1) % 3], c = v[(k + 2) % 3], x = h[k]!
                    out += [a, x, c, x, b, c]; split = true
                default:
                    let k = h.firstIndex { $0 == nil }!, a = v[k], b = v[(k + 1) % 3], c = v[(k + 2) % 3], x = h[(k + 1) % 3]!, y = h[(k + 2) % 3]!
                    out += [a, b, x, a, x, y, y, x, c]; split = true
                }
            }
            m.triangles = out
            if !split { return }
        }
    }

    // MARK: chance that stays

    static func hash(_ x: Int32, _ y: Int32, _ z: Int32) -> Float {
        var h = UInt32(bitPattern: x &* 374761393 &+ y &* 668265263 &+ z &* 1440662683)
        h = (h ^ (h >> 13)) &* 1274126177
        return Float(h ^ (h >> 16)) / 4294967296
    }
    static func noise(_ p: V) -> Float {
        let c = simd_clamp(p, V(repeating: -1e6), V(repeating: 1e6))
        let f = V(floor(c.x), floor(c.y), floor(c.z)), t = c - f, u = t * t * (V(repeating: 3) - 2 * t)
        let x = Int32(f.x), y = Int32(f.y), z = Int32(f.z)
        func at(_ i: Int32, _ j: Int32, _ k: Int32) -> Float { hash(x &+ i, y &+ j, z &+ k) }
        func mix(_ a: Float, _ b: Float, _ k: Float) -> Float { a + (b - a) * k }
        return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u.x), mix(at(0, 1, 0), at(1, 1, 0), u.x), u.y), mix(mix(at(0, 0, 1), at(1, 0, 1), u.x), mix(at(0, 1, 1), at(1, 1, 1), u.x), u.y), u.z)
    }
    static func fbm(_ p: V, _ octaves: Int) -> Float {
        var sum: Float = 0, k: Float = 0.5, q = p, all: Float = 0
        for _ in 0..<octaves { sum += noise(q) * k; all += k; q = q * 2.03 + V(1.7, 9.2, 4.1); k *= 0.5 }
        return sum / all
    }

    // MARK: round things

    /// A profile of [radius, height] turned round the y axis. Run it from the bottom, out, up and back in.
    static func lathe(_ profile: [P], segments: Int, closed: Bool = false, crease: Float = 35) -> Mesh {
        var p: [P] = []
        for q in profile where p.last.map({ simd_distance($0, q) > 1e-6 }) ?? true { p.append(q) }
        if closed, p.count > 1, simd_distance(p[0], p[p.count - 1]) < 1e-6 { p.removeLast() }
        var m = Mesh()
        let n = p.count
        guard n >= 2, segments >= 3, n * segments < 1_000_000 else { return m }
        let faces = closed ? n : n - 1
        let side = (0..<faces).map { i -> P in let d = p[(i + 1) % n] - p[i]; return simd_normalize(P(d.y, -d.x)) }
        var length: [Float] = [0]
        for i in 0..<faces { length.append(length[i] + simd_distance(p[i], p[(i + 1) % n])) }
        let soft = cos(crease * .pi / 180)
        /// The normal at one end of a face: shared with its neighbour unless the profile turns sharply there.
        func normal(_ face: Int, _ end: Int) -> P {
            let other = end == 0 ? face - 1 : face + 1
            var v = side[face]
            if closed || (0..<faces).contains(other) { let o = side[(other + faces) % faces]; if simd_dot(o, v) >= soft { v = simd_normalize(v + o) } }
            // On the axis a smooth surface looks straight up or down.
            let at = p[(face + end) % n]
            if at.x < 1e-6, abs(v.y) > 0.9 { v = P(0, v.y > 0 ? 1 : -1) }
            return v
        }
        for face in 0..<faces {
            let base = UInt32(m.positions.count)
            for end in 0...1 {
                let at = p[(face + end) % n], v = normal(face, end)
                for j in 0...segments {
                    let f = Float(j % segments) / Float(segments) * 2 * .pi
                    m.positions.append(V(at.x * sin(f), at.y, at.x * cos(f)))
                    m.normals.append(V(v.x * sin(f), v.y, v.x * cos(f)))
                    m.uvs.append(P(Float(j) / Float(segments), length[face + end] / max(1e-9, length[faces])))
                }
            }
            let row = UInt32(segments + 1)
            for j in 0..<UInt32(segments) {
                let a = base + j, b = a + 1, c = a + row + 1, d = a + row
                if p[face].x > 1e-6 { m.triangles += [a, b, c] }
                if p[(face + 1) % n].x > 1e-6 { m.triangles += [a, c, d] }
            }
        }
        // A profile drawn the other way round would be inside out.
        if (closed || (p[0].x < 1e-6 && p[n - 1].x < 1e-6)), volume(m) < 0 { flip(&m) }
        return m
    }
    static func arc(_ c: P, _ r: Float, _ from: Float, _ to: Float, _ n: Int) -> [P] {
        (0...n).map { let f = from + (to - from) * Float($0) / Float(n); return c + r * P(cos(f), sin(f)) }
    }
    static func sphere(_ r: Float, _ n: Int) -> Mesh {
        var p = arc(.zero, r, -.pi / 2, .pi / 2, n / 2)
        p[0].x = 0; p[p.count - 1].x = 0
        return lathe(p, segments: n)
    }
    static func capsule(_ r: Float, _ h: Float, _ n: Int) -> Mesh {
        var p = arc(P(0, -h / 2), r, -.pi / 2, 0, n / 4) + arc(P(0, h / 2), r, 0, .pi / 2, n / 4)
        p[0].x = 0; p[p.count - 1].x = 0
        return lathe(p, segments: n)
    }
    static func frustum(_ r: Float, _ top: Float, _ h: Float, _ bevel: Float, _ n: Int) -> Mesh {
        let b = max(0, min(bevel, min(r, h / 2) * 0.95, top > 0 ? top * 0.95 : .infinity))
        if b <= 1e-5 { return lathe([P(0, -h / 2), P(r, -h / 2), P(top, h / 2), P(0, h / 2)], segments: n, crease: 20) }
        var p = [P(0, -h / 2)]
        // The rounded corners touch both the end and the side, whatever the slope.
        let side = simd_normalize(P(h, r - top)), a = atan2(side.y, side.x)
        let low = P(r - b * (1 + sin(a)) / cos(a), -h / 2 + b)
        p += arc(low, b, -.pi / 2, a, 4)
        if top > 0 { p += arc(P(top - b * (1 - sin(a)) / cos(a), h / 2 - b), b, a, .pi / 2, 4) } else { p.append(P(0, h / 2)) }
        p.append(P(0, h / 2))
        return lathe(p, segments: n, crease: 40)
    }
    static func icosphere(_ r: Float, _ detail: Int, flat: Bool = false) -> Mesh {
        let t = (1 + Float(5).squareRoot()) / 2
        var p = [V(-1, t, 0), V(1, t, 0), V(-1, -t, 0), V(1, -t, 0), V(0, -1, t), V(0, 1, t), V(0, -1, -t), V(0, 1, -t), V(t, 0, -1), V(t, 0, 1), V(-t, 0, -1), V(-t, 0, 1)].map { simd_normalize($0) }
        var f: [UInt32] = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1]
        for _ in 0..<min(7, detail) {
            var made = [UInt64: UInt32](), out: [UInt32] = []
            func mid(_ a: UInt32, _ b: UInt32) -> UInt32 {
                let k = UInt64(min(a, b)) << 32 | UInt64(max(a, b))
                if let v = made[k] { return v }
                p.append(simd_normalize(p[Int(a)] + p[Int(b)])); made[k] = UInt32(p.count - 1); return UInt32(p.count - 1)
            }
            for i in stride(from: 0, to: f.count, by: 3) {
                let a = f[i], b = f[i + 1], c = f[i + 2], x = mid(a, b), y = mid(b, c), z = mid(c, a)
                out += [a, x, z, b, y, x, c, z, y, x, y, z]
            }
            f = out
        }
        var m = Mesh()
        func uv(_ v: V) -> P { P(atan2(v.x, v.z) / (2 * .pi) + 0.5, asin(min(1, max(-1, v.y))) / .pi + 0.5) }
        if flat {
            for i in stride(from: 0, to: f.count, by: 3) {
                let v = [p[Int(f[i])], p[Int(f[i + 1])], p[Int(f[i + 2])]], n = unit(simd_cross(v[1] - v[0], v[2] - v[0]))
                for q in v { m.triangles.append(UInt32(m.positions.count)); m.positions.append(q * r); m.normals.append(n); m.uvs.append(uv(q)) }
            }
        } else { m.positions = p.map { $0 * r }; m.normals = p; m.uvs = p.map(uv); m.triangles = f }
        return m
    }

    /// A box whose edges are rounded by `bevel`, `round` steps to each edge.
    static func box(_ size: V, _ bevel: Float?, _ round: Int) -> Mesh {
        let h = size / 2, least = h.min()
        var b = max(0, min(bevel.map { $0.isFinite ? $0 : 0 } ?? least * 0.04, least))
        if b < 1e-5 { b = 0 }
        let inner = h - V(repeating: b)
        /// Where the grid lines fall along one side: closer on the rounded edges.
        func stops(_ i: Int) -> [Float] {
            if b == 0 { return [-h[i], h[i]] }
            let edge = (0...round).map { k -> Float in let a = Float(round - k) / Float(round) * .pi / 4; return -inner[i] - b * tan(a) }
            let both = edge + edge.reversed().map { -$0 }
            var out: [Float] = []
            for v in both where out.last.map({ v - $0 > 1e-6 }) ?? true { out.append(v) }
            return out
        }
        var m = Mesh()
        for axis in 0..<3 {
            for sign: Float in [-1, 1] {
                // The two other axes, in the order that faces outward.
                let u = sign > 0 ? (axis + 1) % 3 : (axis + 2) % 3, v = sign > 0 ? (axis + 2) % 3 : (axis + 1) % 3
                let us = stops(u), vs = stops(v), base = UInt32(m.positions.count)
                for y in vs { for x in us {
                    var p = V.zero; p[axis] = sign * h[axis]; p[u] = x; p[v] = y
                    var n = V.zero; n[axis] = sign
                    if b > 0 {
                        let q = simd_clamp(p, -inner, inner)
                        n = unit(p - q); p = q + n * b
                    }
                    m.positions.append(p); m.normals.append(n)
                    m.uvs.append(P((x + h[u]) / (2 * h[u]), (y + h[v]) / (2 * h[v])))
                } }
                let row = UInt32(us.count)
                for j in 0..<UInt32(vs.count - 1) { for i in 0..<row - 1 {
                    let a = base + j * row + i
                    m.triangles += [a, a + 1, a + row + 1, a, a + row + 1, a + row]
                } }
            }
        }
        return m
    }

    // MARK: sheets and land

    static func sheet(_ a: JSON) -> Mesh {
        var w: Float = 1, d: Float = 1
        let s = a.numbers("size")
        if s.count >= 2 { w = Float(s[0]); d = Float(s[1]) } else if let k = a["size"]?.double { w = Float(k); d = Float(k) }
        w = min(1e4, max(1e-4, w)); d = min(1e4, max(1e-4, d))
        let n = Int(a.number("segments", a["wave"] != nil || a["drape"] != nil ? 64 : 1, 1...400))
        var m = Mesh()
        for j in 0...n { for i in 0...n {
            let u = Float(i) / Float(n), v = Float(j) / Float(n)
            m.positions.append(V((u - 0.5) * w, 0, (0.5 - v) * d)); m.normals.append(V(0, 1, 0)); m.uvs.append(P(u, v))
        } }
        let row = UInt32(n + 1)
        for j in 0..<UInt32(n) { for i in 0..<UInt32(n) { let k = j * row + i; m.triangles += [k, k + 1, k + row + 1, k, k + row + 1, k + row] } }
        if let o = a["wave"] {
            let tall = Float(o.number("height", 0.08, -100...100)), across = Float(o.number("count", 2, 0...100)), phase = Float(o.number("phase", 0))
            // A flag: still at its left edge.
            let pin = o.flag("pinned", true)
            apply(&m) { p in let u = p.x / w + 0.5; return p + V(0, tall * (pin ? max(0, u) : 1) * sin(u * across * 2 * .pi - phase * 2 * .pi + p.z / d * 2), 0) }
        }
        // Stood up facing the camera.
        if a.words("face") == "z" { apply(&m) { V($0.x, -$0.z, $0.y) } }
        return m
    }

    static func terrain(_ a: JSON) -> Mesh {
        var w: Float = 10, d: Float = 10
        let s = a.numbers("size")
        if s.count >= 2 { w = Float(s[0]); d = Float(s[1]) } else if let k = a["size"]?.double { w = Float(k); d = Float(k) }
        w = min(1e4, max(0.01, w)); d = min(1e4, max(0.01, d))
        let n = Int(a.number("segments", 128, 2...512)), tall = Float(a.number("height", 1, 0...1000)), base = Float(a.number("base", 0.2, 0.001...1000))
        let grain = Float(a.number("grain", 3, 0.1...100)), seed = Float(a.number("seed", 1)), octaves = Int(a.number("octaves", 5, 1...8)), sharp = a.flag("ridged")
        var heights = [Float](repeating: 0, count: (n + 1) * (n + 1))
        for j in 0...n { for i in 0...n {
            let p = V(Float(i) / Float(n) * grain + seed * 13.7, Float(j) / Float(n) * grain + seed * 3.1, 0.5)
            var h = fbm(p, octaves)
            if sharp { h = 1 - abs(h * 2 - 1); h *= h }
            heights[j * (n + 1) + i] = max(0, (h - 0.2) / 0.6) * tall
        } }
        var m = Mesh()
        func at(_ i: Int, _ j: Int) -> V { V((Float(i) / Float(n) - 0.5) * w, heights[j * (n + 1) + i], (0.5 - Float(j) / Float(n)) * d) }
        for j in 0...n { for i in 0...n {
            let x = at(min(n, i + 1), j) - at(max(0, i - 1), j), z = at(i, min(n, j + 1)) - at(i, max(0, j - 1))
            m.positions.append(at(i, j)); m.normals.append(unit(simd_cross(x, z))); m.uvs.append(P(Float(i) / Float(n), Float(j) / Float(n)))
        } }
        let row = UInt32(n + 1)
        for j in 0..<UInt32(n) { for i in 0..<UInt32(n) { let k = j * row + i; m.triangles += [k, k + 1, k + row + 1, k, k + row + 1, k + row] } }
        // Sides and a floor, so that it is a solid block.
        var rim: [V] = []
        for i in 0..<n { rim.append(at(i, 0)) }
        for j in 0..<n { rim.append(at(n, j)) }
        for i in 0..<n { rim.append(at(n - i, n)) }
        for j in 0..<n { rim.append(at(0, n - j)) }
        let low = -base
        for k in rim.indices {
            let p = rim[k], q = rim[(k + 1) % rim.count], e = q - p, side = unit(V(-e.z, 0, e.x))
            let i = UInt32(m.positions.count)
            m.positions += [p, q, V(q.x, low, q.z), V(p.x, low, p.z)]; m.normals += [side, side, side, side]; m.uvs += [.zero, .zero, .zero, .zero]
            m.triangles += [i, i + 2, i + 1, i, i + 3, i + 2]
        }
        let c = UInt32(m.positions.count)
        m.positions.append(V(0, low, 0)); m.normals.append(V(0, -1, 0)); m.uvs.append(.zero)
        for p in rim { m.positions.append(V(p.x, low, p.z)); m.normals.append(V(0, -1, 0)); m.uvs.append(.zero) }
        for k in 0..<UInt32(rim.count) { m.triangles += [c, c + 1 + (k + 1) % UInt32(rim.count), c + 1 + k] }
        return m
    }

    // MARK: cut outlines

    /// The corners of every part of an outline, curves cut into `steps` straight pieces.
    static func flatten(_ path: CGPath, steps: Int) -> [[P]] {
        var all: [[P]] = [], now: [P] = [], at = CGPoint.zero, total = 0
        func add(_ p: CGPoint) { if total < 40_000, p.x.isFinite, p.y.isFinite { now.append(P(Float(p.x), Float(p.y))); total += 1 } }
        func end() { if now.count >= 3 { all.append(now) }; now = [] }
        path.applyWithBlock { e in
            let p = e.pointee.points
            switch e.pointee.type {
            case .moveToPoint: end(); at = p[0]; add(at)
            case .addLineToPoint: at = p[0]; add(at)
            case .addQuadCurveToPoint:
                for i in 1...steps { let t = CGFloat(i) / CGFloat(steps), u = 1 - t
                    add(CGPoint(x: u * u * at.x + 2 * u * t * p[0].x + t * t * p[1].x, y: u * u * at.y + 2 * u * t * p[0].y + t * t * p[1].y)) }
                at = p[1]
            case .addCurveToPoint:
                for i in 1...steps { let t = CGFloat(i) / CGFloat(steps), u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
                    add(CGPoint(x: a * at.x + b * p[0].x + c * p[1].x + d * p[2].x, y: a * at.y + b * p[0].y + c * p[1].y + d * p[2].y)) }
                at = p[2]
            case .closeSubpath: end()
            @unknown default: break
            }
        }
        end()
        return all
    }
    static func area(_ p: [P]) -> Float {
        var a: Float = 0
        for i in p.indices { let q = p[(i + 1) % p.count]; a += p[i].x * q.y - q.x * p[i].y }
        return a / 2
    }
    static func inside(_ q: P, _ p: [P]) -> Bool {
        var odd = false
        for i in p.indices {
            let a = p[i], b = p[(i + 1) % p.count]
            if (a.y > q.y) != (b.y > q.y), q.x < a.x + (q.y - a.y) / (b.y - a.y) * (b.x - a.x) { odd.toggle() }
        }
        return odd
    }
    /// Takes out points that sit on each other or on a straight run.
    static func tidy(_ p: [P]) -> [P] {
        var lo = P(repeating: .infinity), hi = P(repeating: -.infinity)
        for q in p { lo = simd_min(lo, q); hi = simd_max(hi, q) }
        let e = max(1e-7, (hi - lo).max() * 1e-4)
        var out: [P] = []
        for q in p where out.last.map({ simd_distance($0, q) > e }) ?? true { out.append(q) }
        while out.count > 1, simd_distance(out[0], out[out.count - 1]) <= e { out.removeLast() }
        var i = 0
        while out.count > 3, i < out.count {
            let a = out[(i + out.count - 1) % out.count], b = out[i], c = out[(i + 1) % out.count], u = b - a, v = c - b
            if abs(u.x * v.y - u.y * v.x) <= 1e-5 * simd_length(u) * simd_length(v), simd_dot(u, v) > 0 { out.remove(at: i) } else { i += 1 }
        }
        return out
    }

    /// Outlines sorted into outer edges and the holes in each, whatever way round they were drawn.
    static func regions(_ shapes: [[P]]) -> [(outer: [P], holes: [[P]])] {
        let clean = shapes.prefix(600).map(tidy).filter { $0.count >= 3 && abs(area($0)) > 1e-12 }
        let holding = clean.indices.map { i in clean.indices.filter { $0 != i && inside(clean[i][0], clean[$0]) && abs(area(clean[$0])) > abs(area(clean[i])) } }
        var out: [(outer: [P], holes: [[P]])] = [], place: [Int: Int] = [:]
        for i in clean.indices where holding[i].count % 2 == 0 {
            place[i] = out.count
            out.append((area(clean[i]) > 0 ? clean[i] : clean[i].reversed(), []))
        }
        for i in clean.indices where holding[i].count % 2 == 1 {
            guard let p = holding[i].filter({ place[$0] != nil }).min(by: { abs(area(clean[$0])) < abs(area(clean[$1])) }) else { continue }
            out[place[p]!].holes.append(area(clean[i]) < 0 ? clean[i] : clean[i].reversed())
        }
        return out
    }

    /// Triangles over an outline with holes, by cutting off ears. `rings` are indices into `p`: the outer first, counter-clockwise.
    static func triangulate(_ p: [P], _ rings: [[Int]]) -> [UInt32] {
        func cross(_ a: P, _ b: P, _ c: P) -> Float { (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
        func within(_ q: P, _ a: P, _ b: P, _ c: P) -> Bool { cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= 0 }
        var ring = rings[0]
        // Each hole is opened and sewn to the outer edge, the rightmost first.
        let holes = rings.dropFirst().map { h -> [Int] in let k = h.indices.max { p[h[$0]].x < p[h[$1]].x }!; return Array(h[k...] + h[..<k]) }.sorted { p[$0[0]].x > p[$1[0]].x }
        for h in holes {
            let m = p[h[0]]
            var best: Float = .infinity, join = -1
            for i in ring.indices {
                let a = p[ring[i]], b = p[ring[(i + 1) % ring.count]]
                if (a.y > m.y) == (b.y > m.y) { continue }
                let x = a.x + (m.y - a.y) / (b.y - a.y) * (b.x - a.x)
                if x >= m.x - 1e-6, x < best { best = x; join = a.x > b.x ? i : (i + 1) % ring.count }
            }
            if join < 0 { join = ring.indices.min { simd_distance(p[ring[$0]], m) < simd_distance(p[ring[$1]], m) }! }
            // A corner that pokes into the way has to be used instead.
            let cut = P(best.isFinite ? best : m.x, m.y), far = p[ring[join]]
            var angle: Float = .infinity
            for i in ring.indices {
                let q = p[ring[i]]
                if q == far || q.x < m.x { continue }
                let a = p[ring[(i + ring.count - 1) % ring.count]], c = p[ring[(i + 1) % ring.count]]
                if cross(a, q, c) > 0 { continue }
                if within(q, m, cut, far) || within(q, m, far, cut) {
                    let k = abs(q.y - m.y) / max(1e-9, q.x - m.x)
                    if k < angle { angle = k; join = i }
                }
            }
            ring.insert(contentsOf: h + [h[0], ring[join]], at: join + 1)
        }
        var out: [UInt32] = []
        var n = ring.count
        guard n >= 3 else { return out }
        var next = (0..<n).map { ($0 + 1) % n }, before = (0..<n).map { ($0 + n - 1) % n }
        var i = 0, tried = 0
        while n > 3 {
            let a = before[i], c = next[i], A = p[ring[a]], B = p[ring[i]], C = p[ring[c]]
            var ear = cross(A, B, C) > 0
            if ear {
                var j = next[c]
                while j != a {
                    let q = p[ring[j]]
                    if q != A, q != B, q != C, within(q, A, B, C) { ear = false; break }
                    j = next[j]
                }
            }
            // A tangled outline still has to end with every edge used once.
            if ear || tried > n {
                out += [UInt32(ring[a]), UInt32(ring[i]), UInt32(ring[c])]
                next[a] = c; before[c] = a; n -= 1; tried = 0; i = c
            } else { i = c; tried += 1 }
        }
        out += [UInt32(ring[before[i]]), UInt32(ring[i]), UInt32(ring[next[i]])]
        return out
    }

    /// Outlines cut out of a plate: `depth` along z, the edges rounded by `bevel`, centred on z = 0.
    static func extrude(_ shapes: [[P]], depth: Float, bevel: Float, steps: Int = 4) -> Mesh {
        var m = Mesh()
        var lo = P(repeating: .infinity), hi = P(repeating: -.infinity)
        for s in shapes { for q in s { lo = simd_min(lo, q); hi = simd_max(hi, q) } }
        let span = simd_max(hi - lo, P(repeating: 1e-6))
        let d = max(1e-5, depth), b = max(0, min(bevel.isFinite ? bevel : 0, d * 0.5))
        for region in regions(shapes) {
            let rings = [region.outer] + region.holes
            if rings.reduce(0, { $0 + $1.count }) > 8000 { continue }
            // For every corner: which way is inwards, and how far it may go before it meets the other side.
            var inward: [[P]] = [], limit: [[Float]] = []
            let segments = rings.flatMap { r in r.indices.map { (r[$0], r[($0 + 1) % r.count]) } }
            for r in rings {
                let n = r.count
                let out = r.indices.map { i -> P in let e = simd_normalize(r[(i + 1) % n] - r[i]); return P(e.y, -e.x) }
                var way = [P](), far = [Float]()
                for i in 0..<n {
                    let a = out[(i + n - 1) % n], c = out[i]
                    let mid = a + c, l = simd_length(mid)
                    // Longer on a sharp corner, but not without end.
                    let v = l < 1e-4 ? -c : -(mid / l) * min(2.5, 2 / l)
                    way.append(v)
                    var t = b * 2
                    if b > 0 {
                        for (p0, p1) in segments where p0 != r[i] && p1 != r[i] {
                            let e = p1 - p0, det = v.x * -e.y + e.x * v.y
                            if abs(det) < 1e-12 { continue }
                            let w = p0 - r[i], k = (w.x * -e.y + e.x * w.y) / det, s = (v.x * w.y - v.y * w.x) / det
                            if k > 0, s >= 0, s <= 1 { t = min(t, k * 0.45) }
                        }
                    }
                    far.append(t)
                }
                // Two corners must not pass each other along the edge between them.
                for _ in 0..<2 { for i in 0..<n {
                    let j = (i + 1) % n, e = r[j] - r[i], len = simd_length(e), u = e / max(1e-9, len)
                    let closing = simd_dot(way[i], u) - simd_dot(way[j], u)
                    if closing > 1e-6 { let most = 0.9 * len / closing; far[i] = min(far[i], most); far[j] = min(far[j], most) }
                } }
                inward.append(way); limit.append(far)
            }
            // A thin stroke can still fold over itself: where two edges of the inner outline cross, both hold back.
            if b > 0 {
                let ends = rings.indices.flatMap { r in rings[r].indices.map { (r, $0, ($0 + 1) % rings[r].count) } }
                for attempt in 0..<8 {
                    let inner = ends.map { e in (rings[e.0][e.1] + inward[e.0][e.1] * min(b, limit[e.0][e.1]), rings[e.0][e.2] + inward[e.0][e.2] * min(b, limit[e.0][e.2])) }
                    var folded: Set<Int> = []
                    for i in inner.indices {
                        let (p, q) = inner[i], lo = simd_min(p, q), hi = simd_max(p, q)
                        if simd_dot(q - p, rings[ends[i].0][ends[i].2] - rings[ends[i].0][ends[i].1]) < 0 { folded.insert(i) }
                        for j in inner.indices where j > i {
                            let (u, v) = inner[j]
                            if max(u.x, v.x) < lo.x || min(u.x, v.x) > hi.x || max(u.y, v.y) < lo.y || min(u.y, v.y) > hi.y { continue }
                            if ends[i].0 == ends[j].0, ends[i].1 == ends[j].2 || ends[i].2 == ends[j].1 { continue }
                            func side(_ a: P, _ b: P, _ c: P) -> Float { (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
                            if side(p, q, u) * side(p, q, v) < 0, side(u, v, p) * side(u, v, q) < 0 { folded.insert(i); folded.insert(j) }
                        }
                    }
                    if folded.isEmpty { break }
                    for i in folded { let e = ends[i]; for k in [e.1, e.2] { limit[e.0][k] = attempt == 7 ? 0 : min(b, limit[e.0][k]) * 0.6 } }
                }
            }
            func corner(_ r: Int, _ i: Int, _ inset: Float) -> P { rings[r][i] + inward[r][i] * min(inset, limit[r][i]) }
            // The rings of the edge from back to front: how far in, how far along z, and which way they face.
            var profile: [(inset: Float, z: Float, c: Float, s: Float)] = []
            if b > 0 {
                for k in 0...steps { let f = Float(steps - k) / Float(steps) * .pi / 2; profile.append((b * (1 - cos(f)), -d / 2 + b - b * sin(f), cos(f), -sin(f))) }
                for k in 0...steps { let f = Float(k) / Float(steps) * .pi / 2; profile.append((b * (1 - cos(f)), d / 2 - b + b * sin(f), cos(f), sin(f))) }
            } else { profile = [(0, -d / 2, 1, 0), (0, d / 2, 1, 0)] }
            for r in rings.indices {
                let n = rings[r].count
                let face = (0..<n).map { i -> P in let e = simd_normalize(rings[r][(i + 1) % n] - rings[r][i]); return P(e.y, -e.x) }
                var along: [Float] = [0]
                for i in 0..<n { along.append(along[i] + simd_distance(rings[r][i], rings[r][(i + 1) % n])) }
                for i in 0..<n {
                    let j = (i + 1) % n, base = UInt32(m.positions.count)
                    /// Smooth round a curve, sharp at a corner.
                    func way(_ at: Int, _ other: Int) -> P { simd_dot(face[i], face[other]) > 0.82 ? simd_normalize(face[i] + face[other]) : face[i] }
                    let na = way(i, (i + n - 1) % n), nb = way(j, j)
                    for q in profile {
                        for (v, nv, l) in [(i, na, along[i]), (j, nb, along[i + 1])] {
                            let at = corner(r, v, q.inset)
                            m.positions.append(V(at.x, at.y, q.z)); m.normals.append(unit(V(nv.x * q.c, nv.y * q.c, q.s))); m.uvs.append(P(l / span.x, (q.z + d / 2) / span.x))
                        }
                    }
                    for k in 0..<UInt32(profile.count - 1) { let a = base + k * 2; m.triangles += [a, a + 1, a + 3, a, a + 3, a + 2] }
                }
            }
            // The two faces.
            var flat: [P] = [], index: [[Int]] = []
            for r in rings.indices { index.append(Array(flat.count..<flat.count + rings[r].count)); flat += rings[r].indices.map { corner(r, $0, b) } }
            let tris = triangulate(flat, index)
            for side: Float in [1, -1] {
                let base = UInt32(m.positions.count)
                for q in flat { m.positions.append(V(q.x, q.y, side * d / 2)); m.normals.append(V(0, 0, side)); m.uvs.append((q - lo) / span) }
                for t in stride(from: 0, to: tris.count - 2, by: 3) { m.triangles += side > 0 ? [base + tris[t], base + tris[t + 1], base + tris[t + 2]] : [base + tris[t], base + tris[t + 2], base + tris[t + 1]] }
            }
        }
        return m
    }
    /// Outlines of any size brought to `fit` high and centred.
    static func extrude(_ shapes: [[P]], _ a: JSON, fit: Float?) -> Mesh {
        var shapes = shapes
        if let fit, fit > 0, fit.isFinite {
            var lo = P(repeating: .infinity), hi = P(repeating: -.infinity)
            for s in shapes { for q in s { lo = simd_min(lo, q); hi = simd_max(hi, q) } }
            let k = min(fit, 1e4) / max(1e-6, (hi - lo).max()), mid = (lo + hi) / 2
            shapes = shapes.map { $0.map { ($0 - mid) * k } }
        }
        let d = Float(a.number("depth", 0.2, 0.0001...1000))
        return extrude(shapes, depth: d, bevel: a["bevel"]?.double.map { Float($0) } ?? min(0.02, d * 0.15))
    }

    // MARK: letters

    static func text(_ a: JSON) throws -> Mesh {
        let s = String(a.words("text", a["list"]?.array?.first?.string ?? "").prefix(300))
        if s.isEmpty { throw EditError("mesh.text needs text: what to say") }
        // Set large and then scaled, so curves stay smooth.
        let em = Float(a.number("size", 1, 0.001...1000)), k = em / 200
        var o = JSON.object(["size": .num(200)])
        for key in ["font", "weight", "italic", "spacing", "leading", "align"] { o[key] = a[key] }
        if let w = a["width"]?.double, w > 0 { o["width"] = .num(w / Double(k)) }
        let set = Type.set(s, o)
        let depth = Float(a.number("depth", Double(em) * 0.2, 0.0001...1000)), bevel = a["bevel"]?.double.map { Float($0) } ?? em * 0.014
        var m = Mesh()
        let mid = P(Float(set.size.width) / 2, Float(set.size.height) / 2)
        for l in set.letters {
            guard let path = CTFontCreatePathForGlyph(l.font, l.glyph, nil) else { continue }
            // Some letters are drawn from pieces that overlap; these are joined first.
            let shapes = flatten(path.normalized(using: .winding), steps: 8).map { $0.map { (P(Float(l.x), -Float(l.y)) + $0 - P(mid.x, -mid.y)) * k } }
            append(&m, extrude(shapes, depth: depth, bevel: bevel, steps: 3))
            if m.triangles.count / 3 > 600_000 { throw EditError("that text is too long for 3D letters") }
        }
        let b = m.bounds
        if m.positions.isEmpty { throw EditError("those letters have no shape") }
        let c = (b.low + b.high) / 2
        for i in m.positions.indices { m.positions[i] -= V(c.x, c.y, 0) }
        return m
    }

    // MARK: tubes

    static func tube(_ a: JSON, _ path: [V]) throws -> Mesh {
        var p: [V] = []
        for q in path where p.last.map({ simd_distance($0, q) > 1e-6 }) ?? true { p.append(q) }
        let closed = a.flag("closed") && p.count > 2
        if closed, simd_distance(p[0], p[p.count - 1]) < 1e-6 { p.removeLast() }
        if p.count < 2 { throw EditError("a tube needs path: [[x, y, z], ...] with two places or more") }
        if a.flag("smooth", p.count > 2) && p.count > 2 {
            let n = p.count, pieces = max(2, min(24, 2000 / n))
            var fine: [V] = []
            for i in 0..<(closed ? n : n - 1) {
                let p0 = closed ? p[(i + n - 1) % n] : p[max(0, i - 1)], p1 = p[i], p2 = p[(i + 1) % n], p3 = closed ? p[(i + 2) % n] : p[min(n - 1, i + 2)]
                let c = 2 * p0 - 5 * p1, q = c + 4 * p2 - p3, e = 3 * p1 - p0, f = e - 3 * p2 + p3
                for k in 0..<pieces {
                    let t = Float(k) / Float(pieces), m = (p2 - p0) * t
                    let second = q * (t * t), third = f * (t * t * t)
                    let sum = 2 * p1 + m + second + third
                    fine.append(sum * 0.5)
                }
            }
            if !closed { fine.append(p[n - 1]) }
            p = fine
        }
        let n = p.count, sides = Int(a.number("sides", 24, 3...128)), r = Float(a.number("r", 0.05, 0.0001...1000)), taper = Float(a.number("taper", 1, 0...100))
        if n * sides > 600_000 { throw EditError("that tube is too fine") }
        let tangent = (0..<n).map { i -> V in unit(p[closed ? (i + 1) % n : min(n - 1, i + 1)] - p[closed ? (i + n - 1) % n : max(0, i - 1)]) }
        // A frame carried along the path without spinning.
        var frames: [V] = []
        var u = unit(simd_cross(tangent[0], abs(tangent[0].y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0)))
        for i in 0..<n { u = unit(u - tangent[i] * simd_dot(u, tangent[i])); frames.append(u) }
        var spin: Float = 0
        if closed {
            let t = tangent[0], u1 = unit(frames[n - 1] - t * simd_dot(frames[n - 1], t))
            spin = atan2(simd_dot(simd_cross(u1, frames[0]), t), simd_dot(u1, frames[0]))
        }
        var along: [Float] = [0]
        for i in 1..<n { along.append(along[i - 1] + simd_distance(p[i - 1], p[i])) }
        let total = max(1e-6, along[n - 1])
        var m = Mesh()
        let rows = closed ? n + 1 : n
        func radius(_ i: Int) -> Float { max(r * 0.001, r * (1 + (taper - 1) * along[i] / total)) }
        for row in 0..<rows {
            let i = row % n, t = tangent[i], u = frames[i], v = simd_cross(t, u)
            let extra = closed ? spin * Float(row) / Float(n) : 0
            let slope = closed ? 0 : (radius(min(n - 1, i + 1)) - radius(max(0, i - 1))) / max(1e-6, along[min(n - 1, i + 1)] - along[max(0, i - 1)])
            for j in 0...sides {
                let f = Float(j % sides) / Float(sides) * 2 * .pi + extra
                let out = u * cos(f) + v * sin(f)
                m.positions.append(p[i] + out * radius(i)); m.normals.append(unit(out - t * slope)); m.uvs.append(P(Float(j) / Float(sides), along[i] / total))
            }
        }
        let w = UInt32(sides + 1)
        for row in 0..<UInt32(rows - 1) { for j in 0..<UInt32(sides) { let a = row * w + j; m.triangles += [a, a + 1, a + w + 1, a, a + w + 1, a + w] } }
        if !closed {
            for (i, way) in [(0, Float(-1)), (n - 1, Float(1))] {
                let base = UInt32(m.positions.count), t = tangent[i] * way, ring = i * Int(w)
                m.positions.append(p[i]); m.normals.append(t); m.uvs.append(.zero)
                for j in 0...sides { m.positions.append(m.positions[ring + j]); m.normals.append(t); m.uvs.append(.zero) }
                for j in 0..<UInt32(sides) { m.triangles += way > 0 ? [base, base + 1 + j, base + 2 + j] : [base, base + 2 + j, base + 1 + j] }
            }
        }
        return m
    }

    // MARK: blobs, cuts and joins by distance

    private struct Part { var shape: String; var turn: simd_float3x3; var at: V; var size: V; var to: V; var r: Float; var thick: Float; var h: Float; var op: String; var k: Float; var color: V? }

    private static func distance(_ p: V, _ o: Part) -> Float {
        if o.shape == "capsule" {
            let a = p - o.at, b = o.to - o.at, k = min(1, max(0, simd_dot(a, b) / max(1e-12, simd_length_squared(b))))
            return simd_length(a - b * k) - o.r
        }
        let q = o.turn * (p - o.at)
        switch o.shape {
        case "box":
            let d = simd_abs(q) - o.size / 2 + V(repeating: o.r)
            return simd_length(simd_max(d, .zero)) + min(0, d.max()) - o.r
        case "torus": return simd_length(P(simd_length(P(q.x, q.z)) - o.r, q.y)) - o.thick
        case "cylinder":
            let d = P(simd_length(P(q.x, q.z)) - o.r, abs(q.y) - o.h / 2)
            return min(0, max(d.x, d.y)) + simd_length(simd_max(d, .zero))
        case "plane": return q.y
        default: return simd_length(q) - o.r
        }
    }

    static func blob(_ a: JSON) throws -> Mesh {
        let given = a["parts"]?.array ?? []
        if given.isEmpty { throw EditError("mesh.blob needs parts: [{ shape: 'ball', at, r }, ...]") }
        if given.count > 200 { throw EditError("mesh.blob takes up to 200 parts") }
        let soft = Float(a.number("smooth", 0.1, 0...100))
        var parts: [Part] = []
        var lo = V(repeating: .infinity), hi = V(repeating: -.infinity)
        for j in given {
            let shape = j.words("shape", "ball")
            if !["ball", "sphere", "box", "capsule", "torus", "cylinder", "plane"].contains(shape) { throw EditError("mesh.blob has no part called \(shape.prefix(30))") }
            let op = j.words("op", "add")
            if !["add", "cut", "keep"].contains(op) { throw EditError("a part's op is 'add', 'cut' or 'keep'") }
            let at = simd_clamp(j.vector("at", j.vector("from", .zero)), V(repeating: -1e4), V(repeating: 1e4))
            let size = extent(j, "size", V(0.5, 0.5, 0.5))
            let r = Float(j.number("r", shape == "box" ? Double(j.number("round", 0.02, 0...1000)) : shape == "torus" ? 0.4 : 0.25, 0...1000))
            let part = Part(shape: shape, turn: simd_float3x3(turning(j)).transpose, at: at, size: size, to: simd_clamp(j.vector("to", at + V(0, 0.5, 0)), V(repeating: -1e4), V(repeating: 1e4)), r: shape == "box" ? min(r, size.min() / 2) : r,
                            thick: Float(j.number("thick", 0.12, 0.001...1000)), h: Float(j.number("h", 0.5, 0.001...1000)), op: op, k: Float(j.number("smooth", Double(soft), 0...100)), color: j["color"].flatMap(linear))
            parts.append(part)
            if op != "add" || shape == "plane" { continue }
            var reach: V
            switch shape {
            case "box": reach = V(repeating: simd_length(size) / 2)
            case "torus": reach = V(repeating: part.r + part.thick)
            case "cylinder": reach = V(repeating: simd_length(P(part.r, part.h / 2)))
            case "capsule": lo = simd_min(lo, part.to - V(repeating: part.r)); hi = simd_max(hi, part.to + V(repeating: part.r)); reach = V(repeating: part.r)
            default: reach = V(repeating: part.r)
            }
            lo = simd_min(lo, at - reach); hi = simd_max(hi, at + reach)
        }
        if !(hi.x > lo.x) { throw EditError("mesh.blob has nothing to add to") }
        let rough = Float(a.number("rough", 0, 0...100)), grain = Float(a.number("grain", 4, 0.01...1000))
        let pad = V(repeating: soft / 4 + rough + (hi - lo).max() * 0.02)
        lo -= pad; hi += pad
        let across = Int(a.number("detail", 112, 8...256))
        let cell = (hi - lo).max() / Float(across)
        let n = SIMD3<Int32>(Int32(((hi.x - lo.x) / cell).rounded(.up)) + 2, Int32(((hi.y - lo.y) / cell).rounded(.up)) + 2, Int32(((hi.z - lo.z) / cell).rounded(.up)) + 2)
        let nx = Int(n.x), ny = Int(n.y), nz = Int(n.z)
        var values = [Float](repeating: -1e9, count: nx * ny * nz)
        values.withUnsafeMutableBufferPointer { out in parts.withUnsafeBufferPointer { parts in
            let base = out.baseAddress!
            DispatchQueue.concurrentPerform(iterations: nz) { z in
                for y in 0..<ny { for x in 0..<nx {
                    var p = lo + V(Float(x), Float(y), Float(z)) * cell
                    if rough > 0 { let q = p * grain; p += rough * 2 * V(fbm(q, 3) - 0.5, fbm(q + V(19.1, 7.7, 3.3), 3) - 0.5, fbm(q + V(5.9, 31.4, 11.8), 3) - 0.5) }
                    var d: Float = 1e9
                    for o in parts {
                        let e = distance(p, o)
                        switch o.op {
                        case "cut": d = -smooth(-d, e, o.k)
                        case "keep": d = -smooth(-d, -e, o.k)
                        default: d = smooth(d, e, o.k)
                        }
                    }
                    base[x + nx * (y + ny * z)] = -d
                } }
            }
        } }
        var m = Marching.mesh(size: n, low: lo, cell: cell, level: 0, values: values)
        if parts.contains(where: { $0.color != nil }) {
            m.colors = m.positions.map { p in
                var sum = V.zero, all: Float = 0
                for o in parts where o.color != nil { let w = exp(-max(0, abs(distance(p, o))) / max(cell, o.k * 0.35)); sum += o.color! * w; all += w }
                return all > 1e-12 ? sum / all : V.one
            }
        }
        return m
    }
    /// The nearer of two distances, melted together over `k`.
    private static func smooth(_ a: Float, _ b: Float, _ k: Float) -> Float {
        if k <= 0 { return min(a, b) }
        let h = max(0, k - abs(a - b)) / k
        return min(a, b) - h * h * k / 4
    }

    // MARK: strewn over a surface

    /// Places on a surface, spread by area: where, and which way the surface faces there.
    static func spots(_ m: Mesh, count: Int, seed: Int) -> [(at: V, normal: V)] {
        var sum: [Float] = [], total: Float = 0
        for t in stride(from: 0, to: m.triangles.count - 2, by: 3) {
            total += simd_length(simd_cross(m.positions[Int(m.triangles[t + 1])] - m.positions[Int(m.triangles[t])], m.positions[Int(m.triangles[t + 2])] - m.positions[Int(m.triangles[t])]))
            sum.append(total)
        }
        guard total > 0 else { return [] }
        return (0..<count).map { i in
            let s = Int32(truncatingIfNeeded: seed), x = Int32(i)
            // Spread evenly through the area, jittered.
            let pick = (Float(i) + hash(x, s, 1)) / Float(count) * total
            var lo = 0, hi = sum.count - 1
            while lo < hi { let mid = (lo + hi) / 2; if sum[mid] < pick { lo = mid + 1 } else { hi = mid } }
            var u = hash(x, s, 2), v = hash(x, s, 3)
            if u + v > 1 { u = 1 - u; v = 1 - v }
            let a = Int(m.triangles[lo * 3]), b = Int(m.triangles[lo * 3 + 1]), c = Int(m.triangles[lo * 3 + 2])
            let at = m.positions[a] * (1 - u - v) + m.positions[b] * u + m.positions[c] * v
            return (at, unit(m.normals[a] * (1 - u - v) + m.normals[b] * u + m.normals[c] * v))
        }
    }
    /// Where each strewn copy stands: its place, turn and size.
    static func strewn(_ a: JSON, on: Mesh) -> [(at: V, turn: simd_quatf, scale: Float, index: Int)] {
        let count = Int(a.number("count", 100, 0...20000)), seed = Int(a.number("seed", 1, -1e6...1e6))
        let sizes = a.numbers("size")
        let lo = Float(sizes.first ?? a.number("size", 1)), hi = Float(sizes.count > 1 ? sizes[1] : sizes.first ?? a.number("size", 1))
        let align = a.flag("align", true), spin = a.flag("spin", true), up = Float(a.number("above", -2, -2...1))
        return spots(on, count: count, seed: seed).enumerated().compactMap { i, s in
            if s.normal.y < up { return nil }
            let x = Int32(i), k = Int32(truncatingIfNeeded: seed)
            var turn = align ? simd_quatf(from: V(0, 1, 0), to: s.normal) : simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
            if !turn.vector.x.isFinite { turn = simd_quatf(angle: .pi, axis: V(1, 0, 0)) }
            if spin { turn = turn * simd_quatf(angle: hash(x, k, 4) * 2 * .pi, axis: V(0, 1, 0)) }
            return (s.at, turn, max(1e-4, min(1e4, lo + (hi - lo) * hash(x, k, 5))), i)
        }
    }
    static func scatter(_ a: JSON, _ things: Things) throws -> Mesh {
        guard let on = a["on"], let what = a["what"] else { throw EditError("mesh.scatter needs on: a shape and what: a shape") }
        let ground = try mesh(on, things), one = try mesh(what, things)
        let colors = (a["colors"]?.array ?? []).compactMap(linear)
        let spots = strewn(a, on: ground)
        if spots.count * (one.triangles.count / 3) > most { throw EditError("mesh.scatter would have too many triangles: fewer copies or a simpler shape") }
        var m = Mesh()
        for s in spots {
            var c = one
            let r = simd_float3x3(s.turn)
            c.positions = c.positions.map { r * ($0 * s.scale) + s.at }
            c.normals = c.normals.map { r * $0 }
            if !colors.isEmpty { c.colors = [V](repeating: colors[Int(hash(Int32(s.index), 9, 9) * Float(colors.count)) % colors.count], count: c.positions.count) }
            append(&m, c)
        }
        return m
    }

    // MARK: models from files

    static func file(_ name: String, _ things: Things) throws -> Mesh {
        let url = try things.file(name)
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        if size > 80_000_000 { throw EditError("\(name.prefix(80)) is too large a model") }
        let bad = EditError("\(name.prefix(80)) could not be read as a 3D model")
        var m: Mesh
        switch url.pathExtension.lowercased() {
        case "obj": m = obj(String(decoding: try Data(contentsOf: url), as: UTF8.self))
        case "stl": m = stl(try Data(contentsOf: url))
        case "gltf", "glb": guard let g = gltf(try Data(contentsOf: url), url.deletingLastPathComponent(), things) else { throw bad }; m = g
        case "usdz", "usdc": m = usd(url)
        default: throw EditError("3D models can be OBJ, STL, glTF, GLB or USDZ")
        }
        if m.triangles.isEmpty { throw bad }
        if m.triangles.count / 3 > most { throw EditError("\(name.prefix(80)) has too many triangles") }
        if m.normals.count != m.positions.count { smoothNormals(&m) }
        if m.uvs.count != m.positions.count { m.uvs = [P](repeating: .zero, count: m.positions.count) }
        return m
    }
    static func smoothNormals(_ m: inout Mesh) {
        var n = [V](repeating: .zero, count: m.positions.count)
        // Corners standing on the same place share a normal.
        var same: [SIMD3<Float>: Int] = [:]
        let key = m.positions.enumerated().map { i, p -> Int in if let k = same[p] { return k }; same[p] = i; return i }
        for t in stride(from: 0, to: m.triangles.count - 2, by: 3) {
            let v = [Int(m.triangles[t]), Int(m.triangles[t + 1]), Int(m.triangles[t + 2])]
            let f = simd_cross(m.positions[v[1]] - m.positions[v[0]], m.positions[v[2]] - m.positions[v[0]])
            for i in v { n[key[i]] += f }
        }
        m.normals = key.map { unit(n[$0]) }
    }
    static func obj(_ s: String) -> Mesh {
        var v: [V] = [], vt: [P] = [], vn: [V] = [], vc: [V] = [], m = Mesh()
        var made: [SIMD3<Int32>: UInt32] = [:], lacking = false
        for line in s.split(separator: "\n", omittingEmptySubsequences: true) {
            let f = line.split(whereSeparator: { $0 == " " || $0 == "\t" || $0 == "\r" })
            guard f.count > 2 else { continue }
            func n(_ i: Int) -> Float { let x = i < f.count ? Float(f[i]) ?? 0 : 0; return x.isFinite ? x : 0 }
            switch f[0] {
            case "v": v.append(V(n(1), n(2), n(3))); if f.count >= 7 { vc.append(V(n(4), n(5), n(6))) }
            case "vt": vt.append(P(n(1), n(2)))
            case "vn": vn.append(V(n(1), n(2), n(3)))
            case "f":
                var ids: [UInt32] = []
                for c in f.dropFirst().prefix(64) {
                    let p = c.split(separator: "/", omittingEmptySubsequences: false)
                    func index(_ i: Int, _ count: Int) -> Int32 { guard i < p.count, let k = Int(p[i]) else { return -1 }; let j = k < 0 ? count + k : k - 1; return (0..<count).contains(j) ? Int32(j) : -1 }
                    let key = SIMD3(index(0, v.count), index(1, vt.count), index(2, vn.count))
                    if key.x < 0 { continue }
                    if let k = made[key] { ids.append(k); continue }
                    made[key] = UInt32(m.positions.count); ids.append(UInt32(m.positions.count))
                    m.positions.append(v[Int(key.x)])
                    m.uvs.append(key.y >= 0 ? vt[Int(key.y)] : .zero)
                    if key.z >= 0 { m.normals.append(unit(vn[Int(key.z)])) } else { lacking = true; m.normals.append(.zero) }
                    if vc.count == v.count, !vc.isEmpty { m.colors.append(vc[Int(key.x)]) }
                }
                if ids.count >= 3 { for i in 1..<ids.count - 1 { m.triangles += [ids[0], ids[i], ids[i + 1]] } }
                if m.triangles.count > most * 3 { return m }
            default: break
            }
        }
        if m.colors.count != m.positions.count { m.colors = [] }
        if lacking { smoothNormals(&m) }
        return m
    }
    static func stl(_ d: Data) -> Mesh {
        var m = Mesh()
        func add(_ p: [V]) {
            let n = unit(simd_cross(p[1] - p[0], p[2] - p[0]))
            for q in p { m.triangles.append(UInt32(m.positions.count)); m.positions.append(q); m.normals.append(n); m.uvs.append(.zero) }
        }
        let b = [UInt8](d)
        let count = b.count >= 84 ? Int(b[80]) | Int(b[81]) << 8 | Int(b[82]) << 16 | Int(b[83]) << 24 : -1
        if count >= 0, count <= most, b.count >= 84 + count * 50 {
            b.withUnsafeBytes { raw in
                for t in 0..<count {
                    let p = (0..<3).map { k -> V in
                        let at = 84 + t * 50 + 12 + k * 12
                        var v = V.zero
                        for c in 0..<3 { let x = Float(bitPattern: raw.loadUnaligned(fromByteOffset: at + c * 4, as: UInt32.self)); v[c] = x.isFinite ? x : 0 }
                        return v
                    }
                    add(p)
                }
            }
        } else {
            var p: [V] = []
            for line in String(decoding: d, as: UTF8.self).split(separator: "\n") {
                let f = line.split(whereSeparator: { $0 == " " || $0 == "\t" || $0 == "\r" })
                if f.count >= 4, f[0] == "vertex" { let q = V(Float(f[1]) ?? 0, Float(f[2]) ?? 0, Float(f[3]) ?? 0); p.append(q.x.isFinite && q.y.isFinite && q.z.isFinite ? q : .zero) }
                if p.count == 3 { add(p); p = [] }
                if m.triangles.count >= most * 3 { break }
            }
        }
        return m
    }
    /// glTF and its one-file form: every mesh of the scene where it stands, with each material's base colour on the points.
    static func gltf(_ d: Data, _ folder: URL, _ things: Things) -> Mesh? {
        var text = d, bin = Data()
        let b = [UInt8](d.prefix(12))
        func word(_ at: Int) -> Int { d.subdata(in: at..<at + 4).withUnsafeBytes { Int($0.loadUnaligned(as: UInt32.self)) } }
        if b.count == 12, b[0] == 0x67, b[1] == 0x6C, b[2] == 0x54, b[3] == 0x46 {
            var at = 12
            while at + 8 <= d.count {
                let n = word(at), kind = word(at + 4)
                guard n >= 0, n <= d.count - at - 8 else { return nil }
                if kind == 0x4E4F534A { text = d.subdata(in: at + 8..<at + 8 + n) } else if kind == 0x004E4942 { bin = d.subdata(in: at + 8..<at + 8 + n) }
                at += 8 + n
            }
        }
        guard let j = try? JSON.parse(text) else { return nil }
        let buffers: [Data] = (j["buffers"]?.array ?? []).prefix(32).map { o in
            guard let uri = o["uri"]?.string else { return bin }
            if uri.hasPrefix("data:"), let c = uri.firstIndex(of: ",") { return Data(base64Encoded: String(uri[uri.index(after: c)...])) ?? Data() }
            guard let u = resolved(folder.appendingPathComponent(uri.removingPercentEncoding ?? uri), inside: things.folder ?? folder) else { return Data() }
            return (try? Data(contentsOf: u)) ?? Data()
        }
        let views = j["bufferViews"]?.array ?? [], accessors = j["accessors"]?.array ?? []
        /// The numbers of one accessor, `wide` to each entry.
        func read(_ i: Int?, _ wide: Int) -> [Float]? {
            guard let i, accessors.indices.contains(i) else { return nil }
            let a = accessors[i]
            guard let v = a["bufferView"]?.intValue, views.indices.contains(v), let b = views[v]["buffer"]?.intValue, buffers.indices.contains(b) else { return nil }
            let type = a["componentType"]?.intValue ?? 5126, count = a["count"]?.intValue ?? 0
            let have = ["SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4][a.words("type", "SCALAR")] ?? 0
            let size = type == 5126 || type == 5125 ? 4 : type == 5123 || type == 5122 ? 2 : 1
            let data = buffers[b]
            let start = (views[v]["byteOffset"]?.intValue ?? 0) + (a["byteOffset"]?.intValue ?? 0), step = views[v]["byteStride"]?.intValue ?? have * size
            guard count > 0, count <= 4_000_000, have >= wide, start >= 0, step > 0, step < 4096, start + (count - 1) * step + have * size <= data.count else { return nil }
            var out = [Float](repeating: 0, count: count * wide)
            let normalized = a["normalized"]?.boolValue ?? false
            data.withUnsafeBytes { raw in
                for k in 0..<count { for c in 0..<wide {
                    let at = start + k * step + c * size
                    var x: Float
                    switch type {
                    case 5126: x = Float(bitPattern: raw.loadUnaligned(fromByteOffset: at, as: UInt32.self))
                    case 5125: x = Float(raw.loadUnaligned(fromByteOffset: at, as: UInt32.self))
                    case 5123: x = Float(raw.loadUnaligned(fromByteOffset: at, as: UInt16.self)); if normalized { x /= 65535 }
                    case 5122: x = Float(raw.loadUnaligned(fromByteOffset: at, as: Int16.self)); if normalized { x /= 32767 }
                    default: x = Float(raw[at]); if normalized { x /= 255 }
                    }
                    out[k * wide + c] = x.isFinite ? x : 0
                } }
            }
            return out
        }
        let nodes = j["nodes"]?.array ?? [], meshes = j["meshes"]?.array ?? [], materials = j["materials"]?.array ?? []
        var out = Mesh(), visits = 0
        func walk(_ i: Int, _ parent: simd_float4x4, _ depth: Int) {
            visits += 1
            guard nodes.indices.contains(i), depth < 32, visits < 5000 else { return }
            let n = nodes[i]
            var local = matrix_identity_float4x4
            let m = n.numbers("matrix")
            if m.count == 16 { local = simd_float4x4(columns: (SIMD4(Float(m[0]), Float(m[1]), Float(m[2]), Float(m[3])), SIMD4(Float(m[4]), Float(m[5]), Float(m[6]), Float(m[7])), SIMD4(Float(m[8]), Float(m[9]), Float(m[10]), Float(m[11])), SIMD4(Float(m[12]), Float(m[13]), Float(m[14]), Float(m[15])))) }
            else {
                let r = n.numbers("rotation")
                let q = r.count == 4 ? simd_quatf(ix: Float(r[0]), iy: Float(r[1]), iz: Float(r[2]), r: Float(r[3])) : simd_quatf(ix: 0, iy: 0, iz: 0, r: 1)
                local = transform(n.vector("translation", .zero), q, n.vector("scale", .one))
            }
            let world = parent * local
            if let k = n["mesh"]?.intValue, meshes.indices.contains(k) {
                for prim in meshes[k]["primitives"]?.array ?? [] where (prim["mode"]?.intValue ?? 4) == 4 && out.triangles.count < most * 3 {
                    let at = prim["attributes"]
                    guard let p = read(at?["POSITION"]?.intValue, 3) else { continue }
                    let count = p.count / 3
                    var one = Mesh()
                    one.positions = (0..<count).map { V(p[$0 * 3], p[$0 * 3 + 1], p[$0 * 3 + 2]) }
                    if let q = read(at?["NORMAL"]?.intValue, 3), q.count == p.count { one.normals = (0..<count).map { unit(V(q[$0 * 3], q[$0 * 3 + 1], q[$0 * 3 + 2])) } }
                    if let q = read(at?["TEXCOORD_0"]?.intValue, 2), q.count == count * 2 { one.uvs = (0..<count).map { P(q[$0 * 2], 1 - q[$0 * 2 + 1]) } } else { one.uvs = [P](repeating: .zero, count: count) }
                    let idx = read(prim["indices"]?.intValue, 1)?.map { UInt32(min(4e9, max(0, $0))) } ?? (0..<UInt32(count)).map { $0 }
                    for t in stride(from: 0, to: idx.count - 2, by: 3) where idx[t] < count && idx[t + 1] < count && idx[t + 2] < count { one.triangles += [idx[t], idx[t + 1], idx[t + 2]] }
                    if one.normals.count != count { smoothNormals(&one) }
                    let mat = prim["material"]?.intValue
                    let factor = mat.flatMap { materials.indices.contains($0) ? materials[$0]["pbrMetallicRoughness"]?.numbers("baseColorFactor") : nil } ?? []
                    let tint = factor.count >= 3 ? V(Float(factor[0]), Float(factor[1]), Float(factor[2])) : V.one
                    if let c = read(at?["COLOR_0"]?.intValue, 3), c.count == p.count { one.colors = (0..<count).map { V(c[$0 * 3], c[$0 * 3 + 1], c[$0 * 3 + 2]) * tint } }
                    else { one.colors = [V](repeating: tint, count: count) }
                    let r = simd_float3x3(V(world.columns.0.x, world.columns.0.y, world.columns.0.z), V(world.columns.1.x, world.columns.1.y, world.columns.1.z), V(world.columns.2.x, world.columns.2.y, world.columns.2.z))
                    guard abs(r.determinant) > 1e-12 else { continue }
                    let nm = r.inverse.transpose, move = V(world.columns.3.x, world.columns.3.y, world.columns.3.z)
                    one.positions = one.positions.map { r * $0 + move }; one.normals = one.normals.map { unit(nm * $0) }
                    if r.determinant < 0 { flip(&one, normals: false) }
                    append(&out, one)
                }
            }
            for c in n["children"]?.array ?? [] { if let k = c.intValue { walk(k, world, depth + 1) } }
        }
        let scenes = j["scenes"]?.array ?? [], which = j["scene"]?.intValue ?? 0
        let roots = scenes.indices.contains(which) ? (scenes[which]["nodes"]?.array ?? []).compactMap(\.intValue) : Array(nodes.indices)
        for r in roots { walk(r, matrix_identity_float4x4, 0) }
        return out
    }
    static func usd(_ url: URL) -> Mesh {
        var out = Mesh()
        guard MDLAsset.canImportFileExtension(url.pathExtension) else { return out }
        let asset = MDLAsset(url: url)
        for case let mesh as MDLMesh in asset.childObjects(of: MDLMesh.self) {
            if mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributeNormal) == nil { mesh.addNormals(withAttributeNamed: MDLVertexAttributeNormal, creaseThreshold: 0.5) }
            guard let p = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributePosition, as: .float3) else { continue }
            let n = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributeNormal, as: .float3)
            let uv = mesh.vertexAttributeData(forAttributeNamed: MDLVertexAttributeTextureCoordinate, as: .float2)
            var world = matrix_identity_float4x4, node: MDLObject? = mesh
            while let o = node { if let t = o.transform { world = t.matrix * world }; node = o.parent }
            let r = simd_float3x3(V(world.columns.0.x, world.columns.0.y, world.columns.0.z), V(world.columns.1.x, world.columns.1.y, world.columns.1.z), V(world.columns.2.x, world.columns.2.y, world.columns.2.z))
            guard abs(r.determinant) > 1e-12, mesh.vertexCount < 2_000_000 else { continue }
            var one = Mesh()
            for i in 0..<mesh.vertexCount {
                func read(_ d: MDLVertexAttributeData, _ c: Int) -> Float { d.dataStart.advanced(by: i * d.stride + c * 4).loadUnaligned(as: Float.self) }
                one.positions.append(r * V(read(p, 0), read(p, 1), read(p, 2)) + V(world.columns.3.x, world.columns.3.y, world.columns.3.z))
                one.normals.append(n.map { unit(r.inverse.transpose * V(read($0, 0), read($0, 1), read($0, 2))) } ?? V(0, 1, 0))
                one.uvs.append(uv.map { P(read($0, 0), read($0, 1)) } ?? .zero)
            }
            for case let sub as MDLSubmesh in mesh.submeshes ?? [] where sub.geometryType == .triangles {
                let buffer = sub.indexBuffer(asIndexType: .uInt32).map()
                for k in 0..<sub.indexCount { one.triangles.append(buffer.bytes.loadUnaligned(fromByteOffset: k * 4, as: UInt32.self)) }
            }
            if r.determinant < 0 { flip(&one, normals: false) }
            if one.triangles.allSatisfy({ $0 < one.positions.count }) { append(&out, one) }
            if out.triangles.count > most * 3 { break }
        }
        return out
    }

    // MARK: what a script can write

    public static let guide = """
    3D shapes: made at the top of the script, `const b = mesh.box({ size: 1 })`. Metres, y up, centred on their origin.
    Every mesh.* also takes: at [x,y,z], turn [deg x,y,z] or quat, scale, color '#rrggbb', foot true (stand it on y = 0),
    bend deg, twist deg, taper (top width as a part of the bottom), noise amount or { amount, scale 3, seed 0 }.
    box { size 1 or [w,h,d], bevel (default small), round 3 }      slab { size [w,h,d] (lies flat), corner, bevel }
    sphere { r .5, segments 64 }     icosphere { r .5, detail 3, faceted }     capsule { r .25, h 1 }
    cylinder { r .5, h 1, bevel }    cone { r .5, top 0, h 1 }                 torus { r .5, thick .15 }
    plane|grid|cloth { size [w,d], segments, face 'z' (stand it up), wave { height .08, count 2, phase 0, pinned true } }
    disc { r .5, inner 0 }
    lathe { profile [[r,y],...] from the bottom out, up and back in, segments 96, crease 35, closed }
    extrude { points [[x,y],...], holes [[...]] or d 'SVG outline', depth .2, bevel, size (largest side) }
    text { text, size 1 (letter size), depth, bevel, font 'sans'|'serif'|'round'|'mono'|name, weight 700, spacing, width, align }
    tube { path [[x,y,z],...], r .05, taper 1, sides 24, closed, smooth true }   helix { r .4, h 1, turns 4, thick .06 }
    gear { r .5, teeth 16, tooth, hole, depth, bevel }
    terrain { size [w,d], height 1, base .2, segments 128, grain 3, seed 1, octaves 5, ridged }
    blob { parts [{ shape 'ball'|'box'|'capsule'|'torus'|'cylinder'|'plane', at, r, size, from, to, h, thick, turn,
           op 'add'|'cut'|'keep', smooth, color }], smooth .1 (how far parts melt), detail 112, rough, grain 4 }
    file { name 'part.obj'|'.stl'|'.glb'|'.gltf'|'.usdz', fit (largest side) }
    join { parts [{ mesh: b, at, turn, scale, color }, ...] }  or mesh.join(a, b, c)
    scatter { on: ground, what: pebble, count 100, seed 1, size [lo,hi], align true, spin true, above (lowest normal y), colors [...] }
    change { mesh: b, twist: 90 }  (also mesh.bend / twist / taper / noise { mesh: b, angle or amount })
    Examples:
      const cup = mesh.lathe({ profile: [[0,0],[.3,0],[.36,.7],[.34,.7],[.29,.06],[0,.06]] });
      const drop = mesh.blob({ smooth: .25, parts: [{ shape: 'ball', r: .5 }, { shape: 'ball', at: [.5,.3,0], r: .25 }] });
    """
}
