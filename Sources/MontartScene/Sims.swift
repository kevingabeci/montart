// Things that move by themselves. This file is the door, what every simulation shares, and the light loose things:
// particles, flocks, and the flat ones (confetti, snow, rain, sparks, fireworks, strings, webs, swarms).
import CoreImage
import CoreText
import Foundation
import MontartCore
import simd

/// A simulation that can give each of its bodies as a shape of its own, in the order of `poses(at:)`.
public protocol PiecedSimulation: Simulation {
    /// Each about its own middle; `poses(at:)` puts them in place.
    var pieces: [Mesh] { get }
}
/// A simulation whose points have colors, in the order of `points(at:)`; linear, with alpha.
public protocol ColoredSimulation: Simulation { func colors(at t: Double) -> [SIMD4<Float>] }

public enum Sims {
    public static func make(_ kind: String, _ a: JSON, _ things: Things) throws -> Simulation {
        switch kind {
        case "bodies": return try RigidSim(a, things)
        case "shatter": return try RigidSim.shatter(a, things)
        case "cloth": return try ClothSim(a)
        case "rope": return try RopeSim(a)
        case "soft": return try SoftSim(a)
        case "grass": return try GrassSim(a)
        case "particles": return try ParticleSim(a)
        case "flock": return try FlockSim(a)
        case "water": return try WaterSim(a)
        case "smoke", "fire": return try SmokeSim(a, fire: kind == "fire")
        case "ink": return try InkSim(a)
        case "reaction": return try ReactionSim(a)
        case "confetti": return try Confetti(a)
        case "snow": return try Snow(a)
        case "rain": return try Rain(a)
        case "sparks": return try Sparks(a)
        case "fireworks": return try Fireworks(a)
        case "strings": return try Strings(a)
        case "web": return try WebSim(a)
        case "swarm": return try SwarmSim(a)
        default: throw EditError("there is no simulation called \(kind.prefix(40))")
        }
    }

    public static let guide = """
    Simulations. Make them at the top of the script: const s = sim.KIND({...}). Every kind takes seconds (how long it runs, up to 120; the film's length
    unless given) and seed. Times past seconds hold still. 3D is in metres, y up; flat kinds are in film pixels (give w, h; default 1920 1080).
    Use: s.at(t) as an object in scene3d; s.draw(t, {x, y, w, h}) for flat kinds; s.poses(t), s.points(t); s.hits = [{t, force 0..1, body}] for sounds.
    bodies: {bodies:[{shape:'box'|'ball'|'capsule'|'cylinder' or a mesh.x(), size:[x,y,z], r, h, at, turn:[deg x,y,z], mass, bounce 0.3, friction 0.5,
      velocity, spin:[deg/s], fixed, release:t, keys:[[t,[x,y,z],[turn]]], color}], joints:[{type:'ball'|'hinge'|'rod', a:index, b:index (none = the world), at, axis}],
      chains:[{from, to, links 12, r 0.03, mass, pinEnd}], dominoes:[{path:[[x,z],..], count 20, size:[0.1,0.5,0.25], push 1.2}],
      floor 0 (false for none), gravity 9.81, wind:[x,y,z], blasts:[{t, at, strength 5, radius 2}], pulls:[{at, strength, from, to}]}  (at most 600 bodies)
    shatter: {size:[x,y,z] or shape: mesh.x(), at, turn, pieces 40, break:1, point:[x,y,z], strength 3, push:[x,y,z], color, bounce, friction, floor, bodies:[...]}
    cloth: {size:[w,h], at, plane:'wall'|'table', cells 40, pins:'top'|'corners'|'left'|'none'|[[u,v]..], wind, gust 0.5, floor, balls:[{at,r,keys}], thickness 0.01, color}
    rope: {from, to, length, links 30, r 0.02, pins:'start'|'both'|'none', wind, floor, balls, color}
    soft: {blobs:[{at, r 0.3, velocity, color}], stiffness 0.3, floor, balls}
    grass: {count 600, area:[w,d], at, length 0.3, bend 0.5, wind, gust 1}
    particles: {emitters:[{at, rate 200, from, to, dir:[0,1,0], spread 20 (deg), speed 2, radius 0.02, life 2, size 0.02, grow 0, colors:['#fff','#f80']}],
      gravity 9.81, drag 0.2, curl 0 (strength), floor, bounce 0.3, attract:{word:'HI', height 1, at, strength 6, from}, max 4000 (20000)}
    flock: {count 200, at, size:[x,y,z], speed 2, keys:[[t,[x,y,z]]] (where they head), r 0.04 (wing size), color}
    water: {size:[w,h,d], res 32 (to 64), blocks:[{at, size}], pour:{at, r, velocity, from, to}, balls:[{at,r,keys}], viscosity 0, gravity 9.81}
    smoke / fire: {size:[w,h,d], res 64 (to 128), emitters:[{at, r, from, to, amount (smoke 4, fire 2), heat, velocity, shake, keys}], buoyancy, weight, swirl 9, cool 0.6, fade 0.05, open:false}
    ink (flat): {res 768, sources:[{at:[x,y], r 60, color, push:[vx,vy], swirl, from, to, keys:[[t,[x,y]]]}], curl 18, fade 0.08}
    reaction (flat): {look:'coral'|'spots'|'worms'|'mitosis', colors:[dark,mid,light], word:'HI', res 480, speed 1, clear true (false: the dark fills the frame)}
    confetti: {bursts:[{t, at:[x,y], count 160, speed 1400, dir -90 (deg), spread 70}], colors, size 26, gravity 900, rain:0 (pieces a second from above)}
    snow: {count 700, wind 30, speed 90, size 6, color}   rain: {count 500, angle 10 (deg), speed 1800, length 60, color, splash:true}
    sparks: {emitters:[{at, rate 320, from, to, dir -90, spread 35, speed 1300, keys}], gravity 1400, floor (y px), color}
    fireworks: {shells:[{t, at:[x,y], color, count 170, speed 600}] (none = a show), every 0.8}  hits = the bursts
    strings: {count 5, colors, plucks:[{t, string 0, at 0.3, strength 1}], pitch 2.2, ring 2, amp 130, width 3}  hits = the plucks
    web: {cols 32, rows 18, stiffness 0.5, pokes:[{t, at:[x,y], strength 900, radius 200}], color}
    swarm: {count 6000, word:'HI', height 360, at:[x,y], gather 1, scatter:t, colors, size 6, swirl 120}
    Example 1: const d = sim.bodies({seconds:6, dominoes:[{path:[[-2,0],[0,1],[2,0]], count:30}]}); d.hits.forEach(h => sound.click({at:h.t, gain:h.force}));
      draw(t => scene3d({objects:[d.at(t)]}));
    Example 2: const ink = sim.ink({seconds:8}), c = sim.confetti({bursts:[{t:2, at:[960,800]}]}); draw(t => { ink.draw(t); c.draw(t); });
    """
}

// MARK: what every simulation shares

/// Chance with a seed: the same numbers every run.
struct Chance {
    var s: UInt64
    init(_ seed: Int) { s = UInt64(truncatingIfNeeded: seed) &* 0x9E3779B97F4A7C15 &+ 0x2545F4914F6CDD1D }
    mutating func next() -> Float {
        s &+= 0x9E3779B97F4A7C15
        var z = s
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; z ^= z >> 31
        return Float(z >> 40) / Float(1 << 24)
    }
    mutating func next(_ a: Float, _ b: Float) -> Float { a + (b - a) * next() }
    mutating func ball() -> SIMD3<Float> {
        for _ in 0..<20 { let v = SIMD3(next(-1, 1), next(-1, 1), next(-1, 1)); if simd_length_squared(v) <= 1 { return v } }
        return .zero
    }
}

extension JSON {
    var seed: Int { Int(number("seed", 1)) }
    var seconds: Double { number("seconds", 10, 0.1...120) }
    func count(_ k: String, _ d: Int, _ r: ClosedRange<Int>) -> Int { Int(number(k, Double(d), Double(r.lowerBound)...Double(r.upperBound))) }
    func list(_ k: String, _ most: Int) throws -> [JSON] {
        let a = self[k]?.array ?? []
        if a.count > most { throw EditError("\(k) has too many entries, use at most \(most)") }
        return a
    }
    func pair(_ k: String, _ d: SIMD2<Float>) -> SIMD2<Float> {
        guard let a = self[k]?.array, a.count >= 2, let x = a[0].double, let y = a[1].double, x.isFinite, y.isFinite else { return d }
        return SIMD2(Float(min(1e6, max(-1e6, x))), Float(min(1e6, max(-1e6, y))))
    }
    /// A place, held inside a kilometre so that nothing runs off to infinity.
    func place(_ k: String, _ d: SIMD3<Float>) -> SIMD3<Float> { simd_clamp(vector(k, d), SIMD3(repeating: -1000), SIMD3(repeating: 1000)) }
}

/// '#rrggbb' or [r, g, b] of 0 to 1, as written (not linear).
func tint(_ j: JSON?, _ d: SIMD4<Float>) -> SIMD4<Float> {
    if let a = j?.array, a.count >= 3 { return SIMD4(Float(a[0].double ?? 0), Float(a[1].double ?? 0), Float(a[2].double ?? 0), a.count > 3 ? Float(a[3].double ?? 1) : 1) }
    guard var h = j?.string else { return d }
    h = h.replacingOccurrences(of: "#", with: "")
    if h.count == 3 || h.count == 4 { h = h.map { "\($0)\($0)" }.joined() }
    guard h.count == 6 || h.count == 8, let v = UInt64(h, radix: 16) else { return d }
    let n = h.count == 8 ? v : v << 8 | 255
    return SIMD4(Float(n >> 24 & 255), Float(n >> 16 & 255), Float(n >> 8 & 255), Float(n & 255)) / 255
}
func linearLight(_ c: SIMD4<Float>) -> SIMD3<Float> { SIMD3(pow(max(0, c.x), 2.2), pow(max(0, c.y), 2.2), pow(max(0, c.z), 2.2)) }
func palette(_ a: JSON, _ d: [String]) -> [SIMD4<Float>] {
    let given = (a["colors"]?.array ?? []).prefix(16).map { tint($0, SIMD4(1, 1, 1, 1)) }
    return given.isEmpty ? d.map { tint(.str($0), .one) } : given
}

/// A place that moves by keys: [[t, [x, y, z]], ...], straight between them, eased at each end.
struct Path3 {
    var keys: [(t: Double, at: SIMD3<Float>, turn: SIMD3<Float>)] = []
    init(_ a: JSON, _ still: SIMD3<Float>, turn: SIMD3<Float> = .zero) throws {
        for k in try a.list("keys", 500) {
            guard let v = k.array, v.count >= 2, let t = v[0].double, t.isFinite else { continue }
            let p = v[1].array ?? []
            func three(_ l: [JSON], _ d: SIMD3<Float>) -> SIMD3<Float> {
                l.count >= 2 ? SIMD3(Float(l[0].double ?? 0), Float(l[1].double ?? 0), l.count > 2 ? Float(l[2].double ?? 0) : 0) : d
            }
            keys.append((t, three(p, still), three(v.count > 2 ? v[2].array ?? [] : [], turn)))
        }
        keys.sort { $0.t < $1.t }
        if keys.isEmpty { keys = [(0, still, turn)] }
    }
    var moves: Bool { keys.count > 1 }
    func at(_ t: Double) -> (at: SIMD3<Float>, turn: SIMD3<Float>) {
        if t <= keys[0].t { return (keys[0].at, keys[0].turn) }
        for i in 1..<keys.count where t < keys[i].t {
            let a = keys[i - 1], b = keys[i]
            var k = Float((t - a.t) / max(1e-9, b.t - a.t))
            // Soft at the two ends of the whole path, steady through the keys between.
            if keys.count == 2 { k = k * k * (3 - 2 * k) }
            return (simd_mix(a.at, b.at, SIMD3(repeating: k)), simd_mix(a.turn, b.turn, SIMD3(repeating: k)))
        }
        return (keys[keys.count - 1].at, keys[keys.count - 1].turn)
    }
}

/// Fixed steps from the start. A state is kept every so often, so any step can be asked for in any order.
final class Recording<S> {
    let dt: Double, last: Int
    private let every: Int, save: () -> S, load: (S) -> Void, step: (Int, Bool) -> Void
    private var keys: [S]
    private var k = 0, far = 0
    /// `bytes` is the size of one state. At most 200 MB of them are kept.
    init(seconds: Double, dt: Double, bytes: Int, save: @escaping () -> S, load: @escaping (S) -> Void, step: @escaping (_ k: Int, _ first: Bool) -> Void) {
        self.dt = dt; self.save = save; self.load = load; self.step = step
        last = max(1, Int((seconds / dt).rounded(.up)))
        let room = max(2, 200_000_000 / max(1, bytes))
        every = max(1, max(last / min(room, 400) + 1, Int((0.25 / dt).rounded())))
        keys = [save()]
    }
    func go(_ target: Int) {
        let t = min(last, max(0, target)), near = min(t / every, keys.count - 1)
        if t < k || near * every > k { load(keys[near]); k = near * every }
        while k < t {
            step(k, k >= far); k += 1; far = max(far, k)
            if k % every == 0 && k / every == keys.count { keys.append(save()) }
        }
    }
    /// The step at or before a time, and how far on toward the next.
    func place(_ t: Double) -> (k: Int, f: Float) {
        let x = t.isFinite ? max(0, min(Double(last), t / dt)) : 0, k = min(last - 1, Int(x + 1e-7))
        return (k, Float(max(0, min(1, x - Double(k)))))
    }
}

/// Says no before a script asks for more work than can be done in a fair time.
func budget(_ work: Double, _ most: Double, _ smaller: String) throws {
    if !(work <= most) { throw EditError("that simulation is too much work: make \(smaller) smaller") }
}

// MARK: drawing flat things

/// A sheet in the film's own pixels, y down from the top, scaled to what is asked. Draws with premultiplied alpha.
private func sheet(_ size: CGSize, _ w: Double, _ h: Double, _ body: (CGContext) -> Void) -> CIImage? {
    let pw = max(2, min(8192, Int(size.width.rounded()))), ph = max(2, min(8192, Int(size.height.rounded())))
    guard let c = CGContext(data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    c.translateBy(x: 0, y: CGFloat(ph)); c.scaleBy(x: CGFloat(pw) / w, y: -CGFloat(ph) / h)
    body(c)
    return c.makeImage().map { CIImage(cgImage: $0) }
}
/// Light around what was drawn.
private func glow(_ i: CIImage, _ radius: Double, _ strength: Double = 1) -> CIImage {
    var halo = i.applyingGaussianBlur(sigma: radius).cropped(to: i.extent)
    if strength != 1 { let s = CGFloat(strength); halo = halo.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: s, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: s, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: s, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: s)]) }
    return i.applyingFilter("CIAdditionCompositing", parameters: [kCIInputBackgroundImageKey: halo]).cropped(to: i.extent)
}
private func cg(_ c: SIMD4<Float>, _ a: Float = 1) -> CGColor {
    CGColor(srgbRed: CGFloat(min(1, max(0, c.x))), green: CGFloat(min(1, max(0, c.y))), blue: CGFloat(min(1, max(0, c.z))), alpha: CGFloat(min(1, max(0, c.w * a))))
}
/// A soft round dot, sharp or out of focus.
private func dot(_ c: CGContext, _ at: CGPoint, _ r: CGFloat, _ color: SIMD4<Float>, soft: CGFloat) {
    let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [cg(color), cg(color, 0.55), cg(color, 0)] as CFArray, locations: [max(0, 1 - soft), max(0, 1 - soft * 0.5), 1])!
    c.drawRadialGradient(g, startCenter: at, startRadius: 0, endCenter: at, endRadius: r, options: [])
}
/// The points inside the letters of a word, about its middle, y up, evenly and in a fixed order.
func letterPoints(_ word: String, height: Float, _ n: Int, _ seed: Int, most: Float = 1e9) throws -> [SIMD2<Float>] {
    let font = CTFontCreateWithName("Avenir Next Heavy" as CFString, 200, nil)
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: String(word.prefix(40)), attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true]))
    let w = max(8, Int(CTLineGetTypographicBounds(line, nil, nil, nil).rounded()) + 16), h = 260
    var bytes = [UInt8](repeating: 0, count: w * h)
    bytes.withUnsafeMutableBytes { b in
        let c = CGContext(data: b.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        c.setFillColor(gray: 1, alpha: 1); c.textPosition = CGPoint(x: 8, y: 60)
        CTLineDraw(line, c)
    }
    var inside: [Int] = []
    for i in 0..<w * h where bytes[i] > 127 { inside.append(i) }
    if inside.isEmpty { throw EditError("the word for the shape has no letters to fill") }
    var r = Chance(seed), out: [SIMD2<Float>] = []
    let k = min(height / 145, most / Float(w)), step = Double(inside.count) / Double(n)
    for i in 0..<n {
        let p = inside[min(inside.count - 1, Int((Double(i) + Double(r.next())) * step))]
        out.append(SIMD2(Float(p % w) + r.next() - Float(w) / 2, Float(h - 1 - p / w) + r.next() - 133) * k)
    }
    // Shuffled, so that neighbours in the list are not neighbours in the word.
    for i in stride(from: out.count - 1, to: 0, by: -1) { out.swapAt(i, Int(r.next() * Float(i + 1)) % (i + 1)) }
    return out
}
/// A smooth flow that neither gathers nor spreads, cheap enough for many points.
@inline(__always) func swirl(_ p: SIMD3<Float>, _ t: Float) -> SIMD3<Float> {
    let a = SIMD3(sin(p.z * 1.1 + t * 0.7) + cos(p.y * 1.3 - t * 0.4), sin(p.x * 0.9 - t * 0.5) + cos(p.z * 1.4 + t * 0.6), sin(p.y * 1.2 + t * 0.3) + cos(p.x * 1.0 - t * 0.8))
    let q = p * 2.3
    let b = SIMD3(sin(q.z + 1.7 - t) + cos(q.y + 4.1), sin(q.x + 2.9) + cos(q.z + 0.6 + t), sin(q.y + 5.2 + t) + cos(q.x + 3.3 - t))
    return (a + b * 0.45) * 0.5
}

// MARK: particles in space

final class ParticleSim: ColoredSimulation {
    private struct Emitter { var path: Path3; var rate, from, to: Double; var dir: SIMD3<Float>; var spread, speed, radius, life, size, grow: Float; var colors: [SIMD4<Float>] }
    private struct One { var p: SIMD3<Float>; var v: SIMD3<Float>; var born: Float; var life: Float; var emitter: Int32; var id: Int32 }
    private struct State { var all: [One] = []; var made: [Int] = []; var next = 0 }
    private var s = State()
    private var take: Recording<State>!
    private let emitters: [Emitter]

    init(_ a: JSON) throws {
        var list = try a.list("emitters", 32)
        if list.isEmpty { list = [.object([:])] }
        let seconds = a.seconds, most = a.count("max", 4000, 1...20000), seed = a.seed
        emitters = try list.map { e in
            let dir = e.vector("dir", SIMD3(0, 1, 0))
            return try Emitter(path: Path3(e, e.place("at", .zero)), rate: e.number("rate", 200, 0...20000), from: e.number("from", 0), to: e.number("to", 1e9),
                               dir: simd_length(dir) > 1e-6 ? simd_normalize(dir) : SIMD3(0, 1, 0), spread: Float(e.number("spread", 20, 0...180)) * .pi / 180,
                               speed: Float(e.number("speed", 2, 0...100)), radius: Float(e.number("radius", 0.02, 0...50)), life: Float(e.number("life", 2, 0.02...120)),
                               size: Float(e.number("size", 0.02, 0.0005...10)), grow: Float(e.number("grow", 0, -5...10)), colors: palette(e, ["#ffffff", "#ffd27f", "#ff7a3c"]))
        }
        let dt = 1.0 / 60
        try budget(seconds / dt * Double(most), 1e8, "max or seconds")
        let gravity = Float(a.number("gravity", 9.81, -100...100)), drag = Float(a.number("drag", 0.2, 0...60)), curl = Float(a.number("curl", 0, 0...100))
        let floor: Float? = a["floor"].flatMap { $0.double }.map { Float($0) }, bounce = Float(a.number("bounce", 0.3, 0...1))
        var goal: [SIMD3<Float>] = [], pull: Float = 0, pullFrom: Float = 0
        if let at = a["attract"], !at.isNull {
            let mid = at.place("at", SIMD3(0, 1, 0))
            goal = try letterPoints(at.words("word", "O"), height: Float(at.number("height", 1, 0.01...100)), most, seed).map { mid + SIMD3($0.x, $0.y, 0) }
            pull = Float(at.number("strength", 6, 0...40)); pullFrom = Float(at.number("from", 0))
        }
        s.made = Array(repeating: 0, count: emitters.count)
        let emitters = self.emitters
        take = Recording(seconds: seconds, dt: dt, bytes: most * 48, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let t = Double(k) * dt, h = Float(dt)
            var all = s.all
            all.removeAll { Float(t) - $0.born >= $0.life }
            for (i, e) in emitters.enumerated() where t >= e.from && t < e.to {
                let due = Int(((min(t + dt, e.to) - e.from) * e.rate).rounded(.down))
                while s.made[i] < due {
                    s.made[i] += 1
                    if all.count >= most { continue }
                    var r = Chance(seed &* 7919 &+ s.next &* 31 &+ i)
                    let side = abs(e.dir.y) < 0.9 ? simd_normalize(simd_cross(e.dir, SIMD3(0, 1, 0))) : SIMD3(1, 0, 0), up = simd_cross(e.dir, side)
                    let cosine = 1 - r.next() * (1 - cos(e.spread)), sine = (max(0, 1 - cosine * cosine)).squareRoot(), around = r.next() * 2 * .pi
                    let v = e.dir * cosine + (side * cos(around) + up * sin(around)) * sine
                    all.append(One(p: e.path.at(t).at + r.ball() * e.radius, v: v * e.speed * r.next(0.75, 1.25), born: Float(t) + r.next() * h, life: e.life * r.next(0.7, 1.3), emitter: Int32(i), id: Int32(s.next)))
                    s.next += 1
                }
            }
            let slow = exp(-drag * h), hold = pull > 0 && Float(t) >= pullFrom
            for i in all.indices {
                var o = all[i]
                o.v.y -= gravity * h * (hold ? 0.1 : 1)
                if curl > 0 { o.v += swirl(o.p * 1.6, Float(t)) * curl * h }
                if hold {
                    // A damped spring toward a place of its own in the letters.
                    let g = goal[Int(o.id) % goal.count]
                    o.v += ((g - o.p) * pull * pull - o.v * pull * 1.4) * h
                }
                o.v *= slow
                o.p += o.v * h
                if let floor, o.p.y < floor { o.p.y = floor; if o.v.y < 0 { o.v.y *= -bounce; o.v.x *= 0.8; o.v.z *= 0.8 } }
                all[i] = o
            }
            s.all = all
        }
    }
    private func alive(_ t: Double) -> [(o: One, p: SIMD3<Float>, age: Float)] {
        let (k, f) = take.place(t)
        take.go(k)
        let now = Float(Double(k) * take.dt + Double(f) * take.dt)
        return s.all.compactMap { o in
            let age = (now - o.born) / o.life
            return age >= 0 && age < 1 ? (o, o.p + o.v * Float(take.dt) * f, age) : nil
        }
    }
    func points(at t: Double) -> [SIMD4<Float>] {
        alive(t).map { a in
            let e = emitters[Int(a.o.emitter)]
            // In quickly, out slowly, so nothing pops.
            let size = e.size * max(0, 1 + e.grow * a.age) * min(1, a.age * 12) * min(1, (1 - a.age) * 4)
            return SIMD4(a.p, size)
        }
    }
    func colors(at t: Double) -> [SIMD4<Float>] {
        alive(t).map { a in
            let c = emitters[Int(a.o.emitter)].colors, x = a.age * Float(c.count - 1), i = max(0, min(c.count - 2, Int(x)))
            let m = c.count == 1 ? c[0] : simd_mix(c[i], c[i + 1], SIMD4(repeating: x - Float(i)))
            return SIMD4(linearLight(m), m.w * min(1, (1 - a.age) * 3))
        }
    }
}

// MARK: a flock

final class FlockSim: PiecedSimulation {
    private struct State { var p: [SIMD3<Float>]; var v: [SIMD3<Float>] }
    private var s: State
    private var take: Recording<State>!
    let pieces: [Mesh]
    private let color: SIMD3<Float>, wing: Float

    init(_ a: JSON) throws {
        let n = a.count("count", 200, 2...2000), mid = a.place("at", SIMD3(0, 2, 0)), box = simd_clamp(a.vector("size", SIMD3(4, 2, 4)), SIMD3(repeating: 0.2), SIMD3(repeating: 200))
        let speed = Float(a.number("speed", 2, 0.1...50)), seconds = a.seconds, dt = 1.0 / 30
        try budget(seconds / dt * Double(n) * Double(n), 3e9, "count or seconds")
        var r = Chance(a.seed), p: [SIMD3<Float>] = [], v: [SIMD3<Float>] = []
        for _ in 0..<n {
            p.append(mid + r.ball() * box * 0.4)
            v.append(simd_normalize(SIMD3(1, 0, 0) + r.ball() * 0.6) * speed)
        }
        s = State(p: p, v: v)
        wing = Float(a.number("r", 0.04, 0.005...2))
        color = linearLight(tint(a["color"], SIMD4(0.9, 0.9, 0.95, 1)))
        pieces = Array(repeating: FlockSim.dart(wing, color), count: n)
        let way = try Path3(a, mid), near = max(0.25, wing * 8)
        take = Recording(seconds: seconds, dt: dt, bytes: n * 32, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let t = Double(k) * dt, h = Float(dt)
            var goal = way.at(t).at
            // With no keys they circle about their middle.
            if !way.moves { goal += SIMD3(cos(Float(t) * 0.6) * box.x, sin(Float(t) * 0.9) * box.y * 0.4, sin(Float(t) * 0.6) * box.z) * 0.35 }
            var nv = s.v
            s.p.withUnsafeBufferPointer { p in
                s.v.withUnsafeBufferPointer { v in
                    for i in 0..<n {
                        var apart = SIMD3<Float>.zero, along = SIMD3<Float>.zero, middle = SIMD3<Float>.zero, seen: Float = 0
                        for j in 0..<n where j != i {
                            let d = p[j] - p[i], q = simd_length_squared(d)
                            if q > near * near * 4 { continue }
                            along += v[j]; middle += p[j]; seen += 1
                            if q < near * near { apart -= d / max(1e-4, q) }
                        }
                        var push = apart * speed * near * 0.6
                        if seen > 0 { push += (along / seen - v[i]) * 1.5 + (middle / seen - p[i]) * 0.9 }
                        push += (goal - p[i]) * speed * 0.8 + swirl(p[i] * 0.8 + SIMD3(repeating: Float(i % 7)), Float(t)) * speed * 0.6
                        var w = v[i] + push * h
                        let l = max(1e-5, simd_length(w))
                        w *= min(speed * 1.35, max(speed * 0.7, l)) / l
                        nv[i] = w
                    }
                }
            }
            s.v = nv
            for i in 0..<n { s.p[i] += nv[i] * h }
        }
    }
    /// A small dart that points along x.
    private static func dart(_ r: Float, _ c: SIMD3<Float>) -> Mesh {
        var m = Mesh()
        let nose = SIMD3<Float>(r * 2.2, 0, 0), left = SIMD3<Float>(-r, 0, -r * 1.3), right = SIMD3<Float>(-r, 0, r * 1.3), top = SIMD3<Float>(-r * 0.6, r * 0.5, 0), low = SIMD3<Float>(-r * 0.6, -r * 0.25, 0)
        for f in [[nose, top, left], [nose, right, top], [nose, left, low], [nose, low, right], [left, top, right], [left, right, low]] { m.addFace(f, c) }
        return m
    }
    func poses(at t: Double) -> [Pose] {
        let (k, f) = take.place(t)
        take.go(k)
        return s.p.indices.map { i in
            let v = simd_normalize(s.v[i])
            // Nose along the way it flies, wings kept level.
            let side = simd_normalize(simd_cross(v, SIMD3(0, 1, 0)) + SIMD3(0, 0, 1e-4)), up = simd_cross(side, v)
            return Pose(at: s.p[i] + s.v[i] * Float(take.dt) * f, turn: simd_quatf(simd_float3x3(v, up, side)))
        }
    }
    func points(at t: Double) -> [SIMD4<Float>] { poses(at: t).map { SIMD4($0.at, wing * 2) } }
    func mesh(at t: Double) -> Mesh? { Mesh.together(pieces, poses(at: t)) }
}

extension Mesh {
    /// A flat face with its own normal.
    mutating func addFace(_ p: [SIMD3<Float>], _ color: SIMD3<Float>?) {
        if p.count < 3 { return }
        var n = SIMD3<Float>.zero
        for i in 0..<p.count { n += simd_cross(p[i], p[(i + 1) % p.count]) }
        n = simd_length_squared(n) > 1e-20 ? simd_normalize(n) : SIMD3(0, 1, 0)
        let base = UInt32(positions.count)
        for q in p {
            positions.append(q); normals.append(n)
            uvs.append(abs(n.y) > 0.7 ? SIMD2(q.x, q.z) : abs(n.x) > 0.7 ? SIMD2(q.z, q.y) : SIMD2(q.x, q.y))
            if let color { colors.append(color) }
        }
        for i in 1..<p.count - 1 { triangles += [base, base + UInt32(i), base + UInt32(i + 1)] }
    }
    /// All the shapes in their places, as one.
    static func together(_ pieces: [Mesh], _ poses: [Pose]) -> Mesh {
        var m = Mesh()
        for (s, p) in zip(pieces, poses) {
            let base = UInt32(m.positions.count)
            for q in s.positions { m.positions.append(p.turn.act(q * p.scale) + p.at) }
            for n in s.normals { m.normals.append(p.turn.act(n)) }
            m.uvs += s.uvs; m.colors += s.colors
            for i in s.triangles { m.triangles.append(base + i) }
        }
        return m
    }
    /// Normals shared between the faces that meet at a point.
    mutating func shareNormals() {
        var n = [SIMD3<Float>](repeating: .zero, count: positions.count)
        for i in stride(from: 0, to: triangles.count, by: 3) {
            let a = Int(triangles[i]), b = Int(triangles[i + 1]), c = Int(triangles[i + 2])
            let f = simd_cross(positions[b] - positions[a], positions[c] - positions[a])
            n[a] += f; n[b] += f; n[c] += f
        }
        normals = n.map { simd_length_squared($0) > 1e-20 ? simd_normalize($0) : SIMD3(0, 1, 0) }
    }
}

// MARK: flat things worked out directly, with no steps

/// The size of a flat scene and how long it runs.
struct Flat {
    let w, h, seconds: Double
    init(_ a: JSON) { w = a.number("w", 1920, 16...8192); h = a.number("h", 1080, 16...8192); seconds = a.seconds }
    func clock(_ t: Double) -> Float { Float(t.isFinite ? min(seconds, max(0, t)) : 0) }
}
/// Where a thing is that was thrown into air that holds it back: slows to falling at a steady speed.
@inline(__always) private func thrown(_ p: SIMD2<Float>, _ v: SIMD2<Float>, _ fall: Float, _ drag: Float, _ t: Float) -> SIMD2<Float> {
    let end = SIMD2<Float>(0, fall), k = (1 - exp(-drag * t)) / drag
    return p + end * t + (v - end) * k
}

final class Confetti: Simulation {
    private struct Bit { var born: Float; var p, v: SIMD2<Float>; var w, h, spin, flip, sway, phase, drag, fall: Float; var color: SIMD4<Float>; var shape: Int }
    private var bits: [Bit] = []
    private let flat: Flat

    init(_ a: JSON) throws {
        let f = Flat(a)
        flat = f
        let colors = palette(a, ["#ff4d6d", "#ffd23f", "#3bceac", "#4d9de0", "#b388ff", "#ff8c42", "#f7f4ea"])
        let size = Float(a.number("size", 26, 2...300)), gravity = Float(a.number("gravity", 900, 10...10000))
        var r = Chance(a.seed)
        func bit(_ born: Float, _ p: SIMD2<Float>, _ v: SIMD2<Float>) {
            let shape = Int(r.next() * 10), s = size * r.next(0.7, 1.3)
            // Mostly paper squares, some long ribbons, some dots.
            let w = shape < 6 ? s : shape < 8 ? s * 0.34 : s * 0.75, h = shape < 6 ? s * 0.62 : shape < 8 ? s * 2.1 : s * 0.75
            let drag = r.next(2.2, 4.2)
            bits.append(Bit(born: born, p: p, v: v, w: w, h: h, spin: r.next(-4, 4), flip: r.next(3, 11), sway: r.next(14, 60), phase: r.next(0, 6.28), drag: drag, fall: gravity * r.next(0.8, 1.25) / drag,
                            color: colors[Int(r.next() * Float(colors.count)) % colors.count], shape: shape < 6 ? 0 : shape < 8 ? 1 : 2))
        }
        let rain = a.number("rain", 0, 0...2000)
        var bursts = try a.list("bursts", 40)
        if bursts.isEmpty && rain == 0 { bursts = [.object([:])] }
        for b in bursts {
            let n = b.count("count", 160, 1...3000), at = b.pair("at", SIMD2(Float(f.w) / 2, Float(f.h) * 0.8)), born = Float(b.number("t", 0.2))
            let speed = Float(b.number("speed", 1400 * f.h / 1080, 0...20000)), dir = Float(b.number("dir", -90)) * .pi / 180, spread = Float(b.number("spread", 70, 0...360)) * .pi / 180
            if bits.count + n > 8000 { throw EditError("too much confetti, use at most 8000 pieces") }
            for _ in 0..<n {
                // The air takes most of the speed at once, so they are thrown much faster than they end.
                let q = dir + r.next(-0.5, 0.5) * spread, v = speed * 2.2 * (0.25 + 0.75 * r.next().squareRoot())
                bit(born + r.next(0, 0.08), at, SIMD2(cos(q), sin(q)) * v)
            }
        }
        let falling = min(6000, Int(rain * f.seconds))
        for i in 0..<max(0, falling) { bit(Float(Double(i) / rain), SIMD2(r.next(0, Float(f.w)), -size * 3), SIMD2(r.next(-60, 60), r.next(0, 200))) }
    }
    func picture(at t: Double, size: CGSize) -> CIImage? {
        let now = flat.clock(t)
        return sheet(size, flat.w, flat.h) { c in
            for b in bits {
                let age = now - b.born
                if age < 0 { continue }
                var p = thrown(b.p, b.v, b.fall, b.drag, age)
                // Flutter grows as the throw dies away.
                let calm = 1 - exp(-age * 2)
                p.x += sin(age * b.flip * 0.45 + b.phase) * b.sway * calm
                p.y += sin(age * b.flip * 0.9 + b.phase * 2) * b.sway * 0.25 * calm
                if p.y > Float(flat.h) + 100 || p.x < -100 || p.x > Float(flat.w) + 100 { continue }
                let face = cos(age * b.flip + b.phase), turn = b.spin * age * 0.8 + b.phase + sin(age * b.flip * 0.45 + b.phase) * 0.6
                // The side that is turned from the light is darker, and it catches the light as it comes round.
                let lit = 0.62 + 0.38 * abs(face), flash = pow(max(0, face), 12) * 0.35
                var col = b.color * SIMD4(lit, lit, lit, 1) + SIMD4(flash, flash, flash, 0)
                if face < 0 { col = col * SIMD4(0.82, 0.82, 0.86, 1) }
                c.saveGState()
                c.translateBy(x: CGFloat(p.x), y: CGFloat(p.y)); c.rotate(by: CGFloat(turn))
                let w = CGFloat(b.w), h = CGFloat(b.h) * CGFloat(max(0.09, abs(face)))
                c.setFillColor(cg(col))
                if b.shape == 0 { c.fill(CGRect(x: -w / 2, y: -h / 2, width: w, height: h)) }
                else if b.shape == 2 { c.fillEllipse(in: CGRect(x: -w / 2, y: -h / 2, width: w, height: h)) }
                else {
                    // A curled ribbon.
                    let long = CGFloat(b.h), bend = CGFloat(face) * w * 1.6
                    c.setStrokeColor(cg(col)); c.setLineWidth(w); c.setLineCap(.round)
                    c.move(to: CGPoint(x: 0, y: -long / 2))
                    c.addCurve(to: CGPoint(x: 0, y: long / 2), control1: CGPoint(x: bend, y: -long / 6), control2: CGPoint(x: -bend, y: long / 6))
                    c.strokePath()
                }
                c.restoreGState()
            }
        }
    }
}

final class Snow: Simulation {
    private let flat: Flat
    private let n: Int, wind, speed, size: Float, color: SIMD4<Float>, seed: Int
    init(_ a: JSON) throws {
        flat = Flat(a); n = a.count("count", 700, 1...5000); wind = Float(a.number("wind", 30, -2000...2000)); speed = Float(a.number("speed", 90, 1...3000))
        size = Float(a.number("size", 6, 0.5...80)); color = tint(a["color"], SIMD4(0.95, 0.97, 1, 1)); seed = a.seed
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let now = flat.clock(t), W = Float(flat.w), H = Float(flat.h)
        var r = Chance(seed)
        // Far flakes are small, slow and faint; a few near ones are big and out of focus.
        return sheet(out, flat.w, flat.h) { c in
            for i in 0..<n {
                let deep = r.next(), near = i % 40 == 0, z: Float = near ? r.next(2.6, 4.2) : 0.35 + deep * deep * 1.4
                let x0 = r.next(0, W), y0 = r.next(0, H), ph = r.next(0, 6.28), pace = r.next(0.75, 1.25)
                let wide = W + 200, high = H + 200
                var y = (y0 + now * speed * z * pace).truncatingRemainder(dividingBy: high); if y < 0 { y += high }
                var x = (x0 + now * wind * z + sin(now * pace * 1.3 + ph) * 22 * z + sin(now * 0.37 + ph * 3) * 30).truncatingRemainder(dividingBy: wide); if x < 0 { x += wide }
                let rad = size * z * r.next(0.6, 1.1)
                let alpha: Float = near ? 0.3 : min(1, 0.25 + z * 0.55)
                dot(c, CGPoint(x: CGFloat(x - 100), y: CGFloat(y - 100)), CGFloat(rad), color * SIMD4(1, 1, 1, alpha), soft: near ? 0.55 : 0.4)
            }
        }
    }
}

final class Rain: Simulation {
    private let flat: Flat
    private let n: Int, lean, speed, length: Float, color: SIMD4<Float>, splash: Bool, seed: Int
    init(_ a: JSON) throws {
        flat = Flat(a); n = a.count("count", 500, 1...5000); lean = Float(tan(a.number("angle", 10, -60...60) * .pi / 180)); speed = Float(a.number("speed", 1800, 50...10000))
        length = Float(a.number("length", 60, 2...600)); color = tint(a["color"], SIMD4(0.72, 0.82, 0.95, 1)); splash = a.flag("splash", true); seed = a.seed
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let now = flat.clock(t), W = Float(flat.w), H = Float(flat.h)
        var r = Chance(seed)
        let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [cg(color, 0), cg(color)] as CFArray, locations: [0, 1])!
        return sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter)
            for _ in 0..<n {
                let z = 0.35 + pow(r.next(), 2) * 1.1, x0 = r.next(-0.3, 1.3) * W, start = r.next(), floor = H * (0.78 + 0.2 * r.next())
                let v = speed * (0.55 + 0.45 * z), len = length * z * r.next(0.7, 1.4), round = (floor + len + 200) / v
                let age = (now / round + start).truncatingRemainder(dividingBy: 1) * round
                let y = -200 + age * v, x = x0 + lean * y
                if y - len < floor {
                    let head = CGPoint(x: CGFloat(x), y: CGFloat(min(y, floor))), tail = CGPoint(x: CGFloat(x - lean * len), y: CGFloat(y - len))
                    if head.y > tail.y {
                        c.saveGState()
                        let p = CGMutablePath(); p.move(to: tail); p.addLine(to: head)
                        c.addPath(p); c.setLineWidth(CGFloat(1.4 + z * 2.2)); c.setLineCap(.round); c.replacePathWithStrokedPath(); c.clip()
                        c.setAlpha(CGFloat(min(1, 0.35 + z * 0.55)))
                        c.drawLinearGradient(gradient, start: tail, end: head, options: [.drawsAfterEndLocation])
                        c.restoreGState()
                    }
                }
                // Where it lands, a ring and two drops for a moment.
                let since = age - (floor + 200) / v
                if splash && since >= 0 && since < 0.18 {
                    let k = since / 0.18, fx = CGFloat(x0 + lean * floor), rad = CGFloat((3 + 16 * k) * z)
                    c.setStrokeColor(cg(color, (1 - k) * 0.5 * min(1, z))); c.setLineWidth(CGFloat(1.2 * z))
                    c.strokeEllipse(in: CGRect(x: fx - rad, y: CGFloat(floor) - rad * 0.28, width: rad * 2, height: rad * 0.56))
                    c.setFillColor(cg(color, (1 - k) * 0.8))
                    for s in [-1.0, 1.0] { c.fillEllipse(in: CGRect(x: fx + s * rad * 0.8, y: CGFloat(floor) - CGFloat(sin(k * 3.14) * 16 * z), width: CGFloat(2 * z), height: CGFloat(2 * z))) }
                }
            }
        }
    }
}

/// The color of something glowing as it cools: white, gold, orange, dark red.
private func cooling(_ base: SIMD4<Float>, _ age: Float) -> SIMD4<Float> {
    let white = SIMD4<Float>(1, 0.97, 0.86, 1), red = base * SIMD4(0.75, 0.25, 0.2, 1)
    return age < 0.25 ? simd_mix(white, base, SIMD4(repeating: age * 4)) : simd_mix(base, red, SIMD4(repeating: (age - 0.25) / 0.75))
}

final class Sparks: Simulation {
    private struct Emitter { var path: Path3; var rate, from, to: Double; var dir, spread, speed, life: Float }
    private let flat: Flat
    private let emitters: [Emitter], gravity: Float, floor: Float?, color: SIMD4<Float>, seed: Int
    init(_ a: JSON) throws {
        let f = Flat(a)
        flat = f; gravity = Float(a.number("gravity", 1400, -20000...20000)); floor = a["floor"]?.double.map { Float($0) }
        color = tint(a["color"], SIMD4(1, 0.62, 0.2, 1)); seed = a.seed
        var list = try a.list("emitters", 12)
        if list.isEmpty { list = [.object([:])] }
        emitters = try list.map { e in
            let at = e.pair("at", SIMD2(Float(f.w) / 2, Float(f.h) * 0.65))
            return try Emitter(path: Path3(e, SIMD3(at.x, at.y, 0)), rate: e.number("rate", 320, 0...3000), from: e.number("from", 0), to: e.number("to", 1e9),
                               dir: Float(e.number("dir", -90)) * .pi / 180, spread: Float(e.number("spread", 35, 0...360)) * .pi / 180,
                               speed: Float(e.number("speed", 1300, 0...20000)), life: Float(e.number("life", 0.9, 0.05...10)))
        }
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let now = Double(flat.clock(t))
        let i = sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter); c.setLineCap(.round)
            for (n, e) in emitters.enumerated() where e.rate > 0 {
                let first = max(0, Int((now - Double(e.life) * 1.5 - e.from) * e.rate)), last = Int((min(now, e.to) - e.from) * e.rate)
                if last <= first { continue }
                for j in first..<min(last, first + 6000) {
                    let born = e.from + Double(j) / e.rate
                    var r = Chance(seed &+ j &* 977 &+ n &* 100_003)
                    let life = e.life * r.next(0.35, 1.5), age = Float(now - born)
                    if age < 0 || age > life { continue }
                    let q = e.dir + (r.next() - r.next()) * e.spread, v = e.speed * r.next(0.2, 1.15)
                    let p0 = e.path.at(born).at, start = SIMD2(p0.x, p0.y), vel = SIMD2(cos(q), sin(q)) * v
                    func at(_ a: Float) -> CGPoint {
                        var p = thrown(start, vel, gravity / 1.6, 1.6, max(0, a))
                        if let floor, p.y > floor { p.y = floor - (p.y - floor) * 0.3 }
                        return CGPoint(x: CGFloat(p.x), y: CGFloat(p.y))
                    }
                    let k = age / life, col = cooling(color, k), width = CGFloat(r.next(3, 7) * (1 - k * 0.6))
                    c.setStrokeColor(cg(col, 1 - k * k)); c.setLineWidth(width)
                    c.move(to: at(age - 0.07)); c.addLine(to: at(age - 0.035)); c.addLine(to: at(age)); c.strokePath()
                }
                // The hot spot they fly from, flickering.
                if now >= e.from && now < e.to {
                    var r = Chance(seed &+ Int(now * 30))
                    let p = e.path.at(now).at
                    dot(c, CGPoint(x: CGFloat(p.x), y: CGFloat(p.y)), CGFloat(r.next(48, 70)), SIMD4(1, 0.8, 0.5, 0.85), soft: 1)
                }
            }
        }
        return i.map { glow($0, max(1, 14 * size(out)), 1.3) }
    }
    private func size(_ out: CGSize) -> Double { Double(out.width) / flat.w }
}

final class Fireworks: Simulation {
    private struct Shell { var t: Double; var at: SIMD2<Float>; var color: SIMD4<Float>; var count: Int; var speed: Float; var ring: Bool }
    private let flat: Flat
    private let shells: [Shell], seed: Int
    private let rise = 0.9
    var hits: [(t: Double, force: Double, body: Int)] { shells.enumerated().filter { $0.element.t <= flat.seconds }.map { (t: $0.element.t, force: min(1, Double($0.element.count) / 180), body: $0.offset) } }
    init(_ a: JSON) throws {
        let f = Flat(a)
        flat = f; seed = a.seed
        let colors = palette(a, ["#ff5a7a", "#ffc94d", "#62e8ff", "#b58cff", "#7dff9b", "#fff1d0"])
        var r = Chance(seed), list: [Shell] = []
        let given = try a.list("shells", 80), scale = Float(f.h / 1080)
        for (i, s) in given.enumerated() {
            list.append(Shell(t: s.number("t", 1 + Double(i)), at: s.pair("at", SIMD2(Float(f.w) * r.next(0.2, 0.8), Float(f.h) * r.next(0.18, 0.45))),
                              color: tint(s["color"], colors[i % colors.count]), count: s.count("count", 170, 5...600), speed: Float(s.number("speed", 600, 10...4000)) * scale, ring: s.flag("ring")))
        }
        if given.isEmpty {
            let every = a.number("every", 0.8, 0.15...30)
            var t = 0.9, i = 0
            while t < f.seconds && i < 80 {
                list.append(Shell(t: t, at: SIMD2(Float(f.w) * r.next(0.15, 0.85), Float(f.h) * r.next(0.16, 0.44)), color: colors[i % colors.count], count: 160 + Int(r.next(0, 100)), speed: r.next(500, 720) * scale, ring: i % 5 == 3))
                t += every * Double(r.next(0.6, 1.4)); i += 1
            }
        }
        shells = list
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let now = Double(flat.clock(t)), H = Float(flat.h)
        let i = sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter); c.setLineCap(.round)
            func pt(_ p: SIMD2<Float>) -> CGPoint { CGPoint(x: CGFloat(p.x), y: CGFloat(p.y)) }
            for (n, s) in shells.enumerated() {
                let age = Float(now - s.t)
                if age < -Float(rise) || age > 3 { continue }
                var r = Chance(seed &+ n &* 7001)
                if age < 0 {
                    // The shell climbing, slowing as it gets there, with a few sparks falling off.
                    let start = SIMD2(s.at.x + r.next(-90, 90), H + 20)
                    func at(_ k: Float) -> SIMD2<Float> { let e = 1 - (1 - k) * (1 - k); return simd_mix(start, s.at, SIMD2(e * 0.4 + k * 0.1, e)) }
                    let k = 1 + age / Float(rise)
                    for j in 0..<14 {
                        let b = k - Float(j) * 0.016
                        if b <= 0 { break }
                        let fade = 1 - Float(j) / 14
                        dot(c, pt(at(b) + SIMD2(r.next(-3, 3), r.next(-3, 3))), CGFloat(2 + 4 * fade), SIMD4(1, 0.78, 0.45, fade), soft: 0.8)
                    }
                    continue
                }
                if age < 0.25 { dot(c, pt(s.at), CGFloat(s.speed * (0.2 + age * 1.2)), SIMD4(s.color.x, s.color.y, s.color.z, (1 - age * 4) * 0.55), soft: 1) }
                for j in 0..<s.count {
                    // Even over a ball, seen from the front.
                    let z = s.ring ? r.next(-0.12, 0.12) : r.next(-1, 1), q = r.next(0, 6.2832), flat2 = (1 - z * z).squareRoot()
                    let v = SIMD2(cos(q), sin(q) * (s.ring ? 0.55 : 1)) * flat2 * s.speed * r.next(0.93, 1.05) * 1.9
                    let life = r.next(1.3, 2.3), twinkle = r.next(0, 6.28)
                    if age > life { continue }
                    let k = age / life
                    func at(_ a: Float) -> CGPoint { pt(thrown(s.at, v, 75, 2.1, max(0, a))) }
                    var alpha = 1 - k * k
                    if k > 0.6 { alpha *= 0.55 + 0.45 * sin(age * 34 + twinkle * Float(j % 7 + 1)) }
                    let col = k < 0.12 ? simd_mix(SIMD4(1, 1, 0.95, 1), s.color, SIMD4(repeating: k / 0.12)) : s.color
                    // A tail in three pieces that thins and fades.
                    var from = at(age)
                    for m in 1...3 {
                        let to = at(age - Float(m) * 0.07)
                        c.setStrokeColor(cg(col, alpha * (1 - Float(m - 1) * 0.33))); c.setLineWidth(CGFloat(5.6 - Float(m) * 1.3) * CGFloat(1 - k * 0.5))
                        c.move(to: from); c.addLine(to: to); c.strokePath()
                        from = to
                    }
                    if j % 3 == 0 { dot(c, at(age), CGFloat(8 * (1 - k)), SIMD4(1, 0.96, 0.88, alpha), soft: 0.8) }
                }
            }
        }
        return i.map { glow($0, max(1, 16 * Double(out.width) / flat.w), 1.5) }
    }
}

final class Strings: Simulation {
    private let flat: Flat
    private let n: Int, pitch, ring, amp, width: Float, colors: [SIMD4<Float>]
    private let plucks: [(t: Double, string: Int, at: Float, strength: Float)]
    var hits: [(t: Double, force: Double, body: Int)] { plucks.filter { $0.t <= flat.seconds }.map { (t: $0.t, force: Double($0.strength), body: $0.string) } }
    init(_ a: JSON) throws {
        flat = Flat(a)
        let n = a.count("count", 5, 1...24)
        self.n = n
        pitch = Float(a.number("pitch", 2.2, 0.2...40)); ring = Float(a.number("ring", 2, 0.1...20)); amp = Float(a.number("amp", 130, 1...2000)); width = Float(a.number("width", 3, 0.5...60))
        colors = palette(a, ["#62e8ff", "#7dffc3", "#ffe27a", "#ff9e6b", "#ff6ba8", "#b58cff"])
        var r = Chance(a.seed)
        var p: [(t: Double, string: Int, at: Float, strength: Float)] = try a.list("plucks", 500).map { j in
            (j.number("t", 0), j.count("string", 0, 0...n - 1), Float(j.number("at", 0.3, 0.02...0.98)), Float(j.number("strength", 1, 0...3)))
        }
        if p.isEmpty { for i in 0..<Int(flat.seconds / 0.45) + 1 { p.append((0.2 + Double(i) * 0.45, (i * 3 + 1) % n, r.next(0.15, 0.85), r.next(0.6, 1))) } }
        plucks = p.sorted { $0.t < $1.t }
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let now = Double(flat.clock(t)), W = Float(flat.w), H = Float(flat.h), x0 = W * 0.08, long = W * 0.84
        let i = sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter); c.setLineCap(.round); c.setLineJoin(.round)
            for s in 0..<n {
                let y = H * (Float(s) + 0.5) / Float(n) * 0.76 + H * 0.12, col = colors[s % colors.count], f = pitch * (1 + Float(s) * 0.22)
                var loud: Float = 0
                // How the string lies a moment `back` from now.
                func lies(_ back: Float) -> CGMutablePath {
                    var wave = [Float](repeating: 0, count: 161)
                    for p in plucks where p.string == s && p.t <= now {
                        let age = Float(now - p.t) - back
                        if age < 0 || age > ring * 3 { continue }
                        let fade = exp(-age / ring * 1.6)
                        loud = max(loud, fade * p.strength)
                        // The shape of a plucked string as a sum of its ways of swinging; high ones die first.
                        for m in 1...12 {
                            let k = Float(m) * .pi
                            let a = 2 * sin(k * p.at) / (k * k * p.at * (1 - p.at)) * cos(age * f * Float(m) * 6.2832) * exp(-age / ring * Float(m - 1) * 0.6)
                            for j in 0...160 { wave[j] += a * sin(k * Float(j) / 160) * fade * p.strength * amp }
                        }
                    }
                    let path = CGMutablePath()
                    for j in 0...160 { let pt = CGPoint(x: CGFloat(x0 + long * Float(j) / 160), y: CGFloat(y + wave[j])); if j == 0 { path.move(to: pt) } else { path.addLine(to: pt) } }
                    return path
                }
                // Faint copies from just before: the fan a shaking string makes to the eye.
                for g in stride(from: 9, to: 0, by: -1) {
                    let old = lies(Float(g) * 0.022)
                    c.addPath(old); c.setStrokeColor(cg(col, 0.16 * (1 - Float(g) / 10))); c.setLineWidth(CGFloat(width)); c.strokePath()
                }
                let path = lies(0)
                c.addPath(path); c.setStrokeColor(cg(col, 0.22 + loud * 0.2)); c.setLineWidth(CGFloat(width * (3 + loud * 3))); c.strokePath()
                c.addPath(path); c.setStrokeColor(cg(simd_mix(col, SIMD4(1, 1, 1, 1), SIMD4(repeating: min(0.8, loud * 0.6))))); c.setLineWidth(CGFloat(width)); c.strokePath()
                for end in [x0, x0 + long] { dot(c, CGPoint(x: CGFloat(end), y: CGFloat(y)), CGFloat(width * 4), col, soft: 0.5) }
            }
        }
        return i.map { glow($0, max(1, 12 * Double(out.width) / flat.w), 0.8) }
    }
}

// MARK: flat things worked out in steps

/// A net of springs held at its edge, pushed where it is poked.
final class WebSim: Simulation {
    private struct State { var p, v: [SIMD2<Float>] }
    private var s: State
    private var take: Recording<State>!
    private let flat: Flat
    private let cols, rows: Int, rest: [SIMD2<Float>], color: SIMD4<Float>
    init(_ a: JSON) throws {
        let f = Flat(a)
        flat = f; cols = a.count("cols", 32, 2...80); rows = a.count("rows", 18, 2...80); color = tint(a["color"], SIMD4(0.42, 0.72, 1, 1))
        var rest: [SIMD2<Float>] = []
        for j in 0...rows { for i in 0...cols { rest.append(SIMD2(Float(f.w) * (0.04 + 0.92 * Float(i) / Float(cols)), Float(f.h) * (0.05 + 0.9 * Float(j) / Float(rows)))) } }
        self.rest = rest
        s = State(p: rest, v: Array(repeating: .zero, count: rest.count))
        var pokes = try a.list("pokes", 100).map { j in
            (t: j.number("t", 0.5), at: j.pair("at", SIMD2(Float(f.w) / 2, Float(f.h) / 2)), strength: Float(j.number("strength", 600, -5000...5000)), radius: Float(j.number("radius", 200, 5...4000)))
        }
        if pokes.isEmpty {
            var r = Chance(a.seed)
            for i in 0..<Int(f.seconds / 1.1) + 1 { pokes.append((0.3 + Double(i) * 1.1, SIMD2(Float(f.w) * r.next(0.2, 0.8), Float(f.h) * r.next(0.2, 0.8)), (i % 2 == 0 ? 1 : -1) * 620, 280)) }
        }
        let dt = 1.0 / 120, stiff = Float(a.number("stiffness", 0.5, 0.02...1)), cols = self.cols, rows = self.rows
        try budget(f.seconds / dt * Double(rest.count), 6e8, "cols, rows or seconds")
        take = Recording(seconds: f.seconds, dt: dt, bytes: rest.count * 16, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let t = Double(k) * dt, h = Float(dt)
            for poke in pokes where poke.t >= t && poke.t < t + dt {
                for i in s.p.indices {
                    let d = s.p[i] - poke.at, l = simd_length(d), x = l / poke.radius
                    if x < 2.5 { s.v[i] += (l > 1e-3 ? d / l : SIMD2(0, 1)) * poke.strength * exp(-x * x) }
                }
            }
            let w = cols + 1, pull = stiff * 2400
            var add = s.v
            s.p.withUnsafeBufferPointer { p in
                s.v.withUnsafeBufferPointer { v in
                    for j in 1..<rows {
                        for i in 1..<cols {
                            let n = j * w + i, off = p[n] - rest[n]
                            var f = -off * pull * 0.06 - v[n] * 2.2
                            for m in [n - 1, n + 1, n - w, n + w] { f += ((p[m] - rest[m]) - off) * pull + (v[m] - v[n]) * 3 }
                            add[n] = v[n] + f * h
                        }
                    }
                }
            }
            s.v = add
            // Never farther than most of a cell from its own place, so the net cannot fold over itself.
            let most = 1.4 * Float(f.w) / Float(cols)
            for i in s.p.indices {
                let off = s.p[i] + add[i] * h - rest[i], l = simd_length(off)
                s.p[i] = rest[i] + (l > most ? off * (most / l) : off)
            }
        }
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let (k, f) = take.place(t)
        take.go(k)
        let p = s.p.indices.map { s.p[$0] + s.v[$0] * Float(take.dt) * f }
        let i = sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter); c.setLineCap(.round)
            let w = cols + 1
            func line(_ a: Int, _ b: Int) {
                // Brighter where it is stretched or thrown out of place.
                let hot = min(1, (simd_length(p[a] - rest[a]) + simd_length(p[b] - rest[b])) / 90)
                c.setStrokeColor(cg(simd_mix(color, SIMD4(1, 0.95, 0.85, 1), SIMD4(repeating: hot)), 0.22 + hot * 0.7)); c.setLineWidth(CGFloat(1.4 + hot * 2.2))
                c.move(to: CGPoint(x: CGFloat(p[a].x), y: CGFloat(p[a].y))); c.addLine(to: CGPoint(x: CGFloat(p[b].x), y: CGFloat(p[b].y))); c.strokePath()
            }
            for j in 0...rows { for i in 0...cols { let n = j * w + i; if i < cols { line(n, n + 1) }; if j < rows { line(n, n + w) } } }
            for n in p.indices {
                let hot = min(1, simd_length(p[n] - rest[n]) / 45)
                dot(c, CGPoint(x: CGFloat(p[n].x), y: CGFloat(p[n].y)), CGFloat(3 + hot * 6), simd_mix(color, SIMD4(1, 1, 1, 1), SIMD4(repeating: hot)), soft: 0.6)
            }
        }
        return i.map { glow($0, max(1, 7 * Double(out.width) / flat.w), 0.8) }
    }
}

/// Many small lights that drift on a flow, gather into a word and can be blown apart again.
final class SwarmSim: Simulation {
    private struct State { var p, v: [SIMD2<Float>] }
    private var s: State
    private var take: Recording<State>!
    private let flat: Flat
    private let colors: [SIMD4<Float>], dotSize: Float
    private var shade: [Int] = []
    init(_ a: JSON) throws {
        let f = Flat(a)
        flat = f
        let n = a.count("count", 6000, 10...20000), mid = a.pair("at", SIMD2(Float(f.w) / 2, Float(f.h) / 2)), dt = 1.0 / 60
        try budget(f.seconds / dt * Double(n), 2.5e7, "count or seconds")
        let goal = try letterPoints(a.words("word", "O"), height: Float(a.number("height", 360, 10...4000)), n, a.seed, most: Float(f.w) * 0.9).map { mid + SIMD2($0.x, -$0.y) }
        colors = palette(a, ["#ff5f8f", "#ffb14a", "#ffe9a8", "#5fe0ff", "#8d7bff"])
        dotSize = Float(a.number("size", 6, 0.5...60))
        var r = Chance(a.seed &+ 9), p: [SIMD2<Float>] = []
        let span = simd_reduce_max(SIMD2(Float(f.w), Float(f.h)))
        for i in 0..<n {
            p.append(SIMD2(r.next(-0.1, 1.1) * Float(f.w), r.next(-0.1, 1.1) * Float(f.h)))
            // Color by where it will stand, so the word reads as one sweep of color.
            shade.append(max(0, min(colors.count - 1, Int(((goal[i].x - mid.x) / span * 1.8 + 0.5) * Float(colors.count)))))
        }
        s = State(p: p, v: Array(repeating: .zero, count: n))
        let gather = a.number("gather", 1, 0...1e4), scatter = a.number("scatter", 1e9), flow = Float(a.number("swirl", 120, 0...3000))
        take = Recording(seconds: f.seconds, dt: dt, bytes: n * 16, save: { [unowned self] in s }, load: { [unowned self] in s = $0 }) { [unowned self] k, _ in
            let t = Double(k) * dt, h = Float(dt), scattered = t >= scatter
            if scatter >= t && scatter < t + dt {
                var r = Chance(a.seed &+ 77)
                for i in s.p.indices { let d = s.p[i] - mid; s.v[i] += d * r.next(1, 4) + SIMD2(r.next(-200, 200), r.next(-300, 100)) }
            }
            var chance = Chance(a.seed &+ 5)
            // Taken out, so that both can be changed at once.
            var np = s.p, nv = s.v
            np.withUnsafeMutableBufferPointer { p in
                nv.withUnsafeMutableBufferPointer { v in
                    for i in 0..<n {
                        let late = Double(chance.next()) * 1.1, pace = chance.next(0.6, 1.4)
                        let k = scattered ? 0 : Float(max(0, min(1, (t - gather - late) / 0.8)))
                        let q = p[i], w = swirl(SIMD3(q.x / 260, q.y / 260, Float(i % 13) * 0.21), Float(t) * 0.5)
                        // Free: drawn along the flow. Gathering: a damped spring to its own place.
                        let drift: SIMD2<Float> = SIMD2<Float>(w.x, w.y) * (flow * 2.2)
                        var f: SIMD2<Float> = (drift - v[i] * 1.6) * (1 - k)
                        if k > 0 {
                            let pull = 7 * pace * (0.3 + 0.7 * k)
                            let off: SIMD2<Float> = goal[i] + SIMD2<Float>(w.x, w.y) * 3 - q
                            let spring: SIMD2<Float> = off * (pull * pull)
                            let brake: SIMD2<Float> = v[i] * (pull * 1.5)
                            f += (spring - brake) * k
                        }
                        v[i] += f * h
                        p[i] = q + v[i] * h
                    }
                }
            }
            s = State(p: np, v: nv)
        }
    }
    func picture(at t: Double, size out: CGSize) -> CIImage? {
        let (k, f) = take.place(t)
        take.go(k)
        let i = sheet(out, flat.w, flat.h) { c in
            c.setBlendMode(.plusLighter); c.setLineCap(.round)
            // All of one color in one go: far quicker than one at a time.
            var lines = Array(repeating: CGMutablePath(), count: colors.count)
            for j in lines.indices { lines[j] = CGMutablePath() }
            for i in s.p.indices {
                let p = s.p[i] + s.v[i] * Float(take.dt) * f, tail = s.v[i] * 0.022
                lines[shade[i]].move(to: CGPoint(x: CGFloat(p.x - tail.x), y: CGFloat(p.y - tail.y)))
                lines[shade[i]].addLine(to: CGPoint(x: CGFloat(p.x + 0.1), y: CGFloat(p.y)))
            }
            for (j, l) in lines.enumerated() { c.addPath(l); c.setStrokeColor(cg(colors[j], 0.9)); c.setLineWidth(CGFloat(dotSize)); c.strokePath() }
        }
        return i.map { glow($0, max(1, 9 * Double(out.width) / flat.w), 1.4) }
    }
}
