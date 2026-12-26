// The sound desk: the small tools the instruments are made of, the room and echo, the finishing and the measuring.
// Everything works on whole blocks (Accelerate), so that even a debug build is quick.
import Accelerate
import Foundation

/// One side, or one voice, at 48 kHz.
typealias Wave = [Float]

/// A sound of one or two sides. With `right` empty it is mono.
struct Take {
    var left: Wave, right: Wave
    init(_ left: Wave, _ right: Wave = []) { self.left = left; self.right = right }
    var count: Int { left.count }
    mutating func each(_ f: (inout Wave) -> Void) { f(&left); if !right.isEmpty { f(&right) } }
}

/// Chance that is the same every time.
struct Dice {
    var state: UInt64
    init(_ seed: UInt64) { state = seed &* 0x9E3779B97F4A7C15 &+ 0x2545F4914F6CDD1D }
    init(_ words: String, _ n: Int = 0) {
        var h: UInt64 = 1469598103934665603
        for b in words.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
        self.init(h &+ UInt64(truncatingIfNeeded: n) &* 0xD1B54A32D192ED03)
    }
    mutating func bits() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
    /// 0 up to but not 1.
    mutating func next() -> Double { Double(bits() >> 11) / 9007199254740992 }
    mutating func between(_ a: Double, _ b: Double) -> Double { a + (b - a) * next() }
    mutating func pick<T>(_ list: [T]) -> T { list[Int(bits() % UInt64(list.count))] }
}

enum DSP {
    static let rate = 48000.0

    static func samples(_ seconds: Double) -> Int { max(0, Int((seconds * rate).rounded())) }
    static func silence(_ n: Int) -> Wave { Wave(repeating: 0, count: max(0, n)) }

    /// Adds `a` into `out` starting at `at`; what falls outside is left away.
    static func add(_ a: Wave, into out: inout Wave, at: Int, gain: Float = 1) {
        let skip = max(0, -at), from = max(0, at), n = min(a.count - skip, out.count - from)
        if n <= 0 || gain == 0 { return }
        var g = gain
        a.withUnsafeBufferPointer { s in out.withUnsafeMutableBufferPointer { d in
            vDSP_vsma(s.baseAddress! + skip, 1, &g, d.baseAddress! + from, 1, d.baseAddress! + from, 1, vDSP_Length(n))
        } }
    }
    static func scale(_ a: inout Wave, _ g: Float) { if !a.isEmpty { a = vDSP.multiply(g, a) } }
    static func times(_ a: inout Wave, _ b: Wave) { if a.count == b.count { a = vDSP.multiply(a, b) } else { for i in 0..<min(a.count, b.count) { a[i] *= b[i] } } }
    static func peak(_ a: Wave) -> Float { a.isEmpty ? 0 : vDSP.maximumMagnitude(a) }
    /// Brings the loudest point to `to`.
    static func level(_ t: inout Take, _ to: Float) {
        let p = max(peak(t.left), peak(t.right))
        if p > 1e-9 { t.each { scale(&$0, to / p) } }
    }

    static func ramp(_ n: Int, _ from: Float, _ to: Float) -> Wave {
        if n <= 0 { return [] }
        var a = from, step = n > 1 ? (to - from) / Float(n - 1) : 0, out = silence(n)
        vDSP_vramp(&a, &step, &out, 1, vDSP_Length(n))
        return out
    }
    /// exp(-t / tau)
    static func decay(_ n: Int, _ tau: Double) -> Wave {
        if n <= 0 { return [] }
        var x = ramp(n, 0, Float(-Double(n - 1) / rate / max(1e-5, tau))), count = Int32(n)
        x.withUnsafeMutableBufferPointer { p in vvexpf(p.baseAddress!, p.baseAddress!, &count) }
        return x
    }
    /// Straight lines through (seconds, value) points.
    static func line(_ points: [(Double, Double)], _ n: Int) -> Wave {
        var out = silence(n)
        out.withUnsafeMutableBufferPointer { p in
            var start = 0, value = Float(points.first?.1 ?? 0)
            for (t, v) in points {
                let end = min(n, max(start, samples(t)))
                if end > start {
                    var a = value, step = (Float(v) - value) / Float(end - start)
                    vDSP_vramp(&a, &step, p.baseAddress! + start, 1, vDSP_Length(end - start))
                }
                start = end; value = Float(v)
            }
            if start < n { var v = value; vDSP_vfill(&v, p.baseAddress! + start, 1, vDSP_Length(n - start)) }
        }
        return out
    }
    /// A soft start, so that nothing clicks.
    static func rise(_ a: inout Wave, _ seconds: Double) {
        let n = min(a.count, max(1, samples(seconds)))
        for i in 0..<n { let x = Float(i + 1) / Float(n + 1); a[i] *= x * x * (3 - 2 * x) }
    }
    /// A soft end.
    static func fall(_ a: inout Wave, _ seconds: Double) {
        let n = min(a.count, max(1, samples(seconds)))
        for i in 0..<n { let x = Float(i) / Float(n); a[a.count - 1 - i] *= x * x * (3 - 2 * x) }
    }

    /// Sine of a phase counted in turns.
    static func sine(turns: [Double]) -> Wave {
        let n = turns.count
        if n == 0 { return [] }
        var whole = [Double](repeating: 0, count: n), out = silence(n), count = Int32(n)
        vDSP_vfracD(turns, 1, &whole, 1, vDSP_Length(n))
        vDSP_vdpsp(whole, 1, &out, 1, vDSP_Length(n))
        var two = Float(2 * Double.pi)
        out.withUnsafeMutableBufferPointer { p in
            vDSP_vsmul(p.baseAddress!, 1, &two, p.baseAddress!, 1, vDSP_Length(n))
            vvsinf(p.baseAddress!, p.baseAddress!, &count)
        }
        return out
    }
    /// The phase of a steady tone, in turns.
    static func turns(_ n: Int, _ f: Double, _ start: Double = 0) -> [Double] {
        var a = start, step = f / rate, out = [Double](repeating: 0, count: max(0, n))
        if n > 0 { vDSP_vrampD(&a, &step, &out, 1, vDSP_Length(n)) }
        return out
    }
    static func sine(_ n: Int, _ f: Double, _ start: Double = 0) -> Wave { sine(turns: turns(n, f, start)) }
    /// The phase of a tone that slides from `f0` towards `f1`, `tau` seconds to get most of the way.
    static func slide(_ n: Int, _ f0: Double, _ f1: Double, _ tau: Double) -> [Double] {
        var out = turns(n, f1)
        let gone = decay(n, tau), extra = (f0 - f1) * tau
        for i in 0..<n { out[i] += extra * Double(1 - gone[i]) }
        return out
    }

    /// White noise, the same for the same seed.
    static let hiss: Wave = {
        var d = Dice("noise"), out = Wave(repeating: 0, count: 1 << 18)
        for i in 0..<out.count { out[i] = Float(d.bits() >> 40) / 8388608 - 1 }
        return out
    }()
    static func noise(_ n: Int, _ seed: Int) -> Wave {
        var out = silence(n)
        var at = Int(Dice("at", seed).state % UInt64(hiss.count)), done = 0
        out.withUnsafeMutableBufferPointer { d in hiss.withUnsafeBufferPointer { s in
            while done < n {
                let m = min(n - done, s.count - at)
                (d.baseAddress! + done).update(from: s.baseAddress! + at, count: m)
                done += m; at = (at + m) % s.count
            }
        } }
        return out
    }

    enum Curve { case low, high, band, peaking(Double), lowShelf(Double), highShelf(Double) }
    /// The usual second order filters.
    static func filter(_ a: Wave, _ curve: Curve, _ f: Double, _ q: Double = 0.7071) -> Wave {
        let w = 2 * Double.pi * min(rate * 0.45, max(10, f)) / rate, c = cos(w), s = sin(w), al = s / (2 * max(0.05, q))
        var b0 = 1.0, b1 = 0.0, b2 = 0.0, a0 = 1.0, a1 = 0.0, a2 = 0.0
        switch curve {
        case .low: b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al
        case .high: b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al
        case .band: b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al
        case .peaking(let db):
            let A = pow(10, db / 40)
            b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A
        case .lowShelf(let db), .highShelf(let db):
            let A = pow(10, db / 40), k = 2 * A.squareRoot() * al
            var high = 1.0
            if case .lowShelf = curve { high = -1 }
            let hc = high * c
            b0 = A * ((A + 1) + (A - 1) * hc + k)
            b1 = -2 * high * A * ((A - 1) + (A + 1) * hc)
            b2 = A * ((A + 1) + (A - 1) * hc - k)
            a0 = (A + 1) - (A - 1) * hc + k
            a1 = 2 * high * ((A - 1) - (A + 1) * hc)
            a2 = (A + 1) - (A - 1) * hc - k
        }
        return biquad(a, [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0])
    }
    static func biquad(_ a: Wave, _ c: [Double]) -> Wave {
        if a.isEmpty { return a }
        var input = silence(a.count + 2), out = silence(a.count + 2)
        input.replaceSubrange(2..., with: a)
        var k = c.map { Float($0) }
        vDSP_deq22(&input, 1, &k, &out, 1, vDSP_Length(a.count))
        out.removeFirst(2)
        return out
    }

    /// A filter whose pitch moves while it plays. `at` is asked every 32 samples.
    static func sweep(_ a: Wave, q: Double, band: Bool, at: (Double) -> Double) -> Wave {
        var out = silence(a.count)
        var s1: Float = 0, s2: Float = 0
        let k = Float(1 / max(0.1, q))
        a.withUnsafeBufferPointer { x in out.withUnsafeMutableBufferPointer { y in
            var i = 0
            while i < x.count {
                let f = min(rate * 0.45, max(20, at(Double(i) / rate)))
                let g = Float(tan(Double.pi * f / rate))
                let a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2
                let end = min(x.count, i + 32)
                while i < end {
                    let v3 = x[i] - s2
                    let v1 = a1 * s1 + a2 * v3
                    let v2 = s2 + a2 * s1 + a3 * v3
                    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2
                    y[i] = band ? v1 : v2
                    i += 1
                }
            }
        } }
        return out
    }

    /// Gentle overdrive; 0 leaves it alone.
    static func drive(_ a: inout Wave, _ amount: Double) {
        if amount <= 0 || a.isEmpty { return }
        let k = Float(1 + amount * 5)
        var x = vDSP.multiply(k, a), n = Int32(a.count)
        x.withUnsafeMutableBufferPointer { p in vvtanhf(p.baseAddress!, p.baseAddress!, &n) }
        a = vDSP.multiply(1 / tanh(k), x)
    }

    // The room and the echo ------------------------------------------------------------------------------

    /// A room: a few diffusing steps and eight delay lines feeding one another. `size` 0 to 1.
    static func room(_ left: Wave, _ right: Wave, size: Double) -> (Wave, Wave) {
        let n = left.count
        func diffuse(_ a: Wave, _ d: Int, _ g: Float) -> Wave {
            // y = -g x + x[n-d] + g y[n-d], worked out a block of d at a time.
            var y = silence(n)
            var k = g, m = -g
            a.withUnsafeBufferPointer { x in y.withUnsafeMutableBufferPointer { y in
                let X = x.baseAddress!, Y = y.baseAddress!
                var i = 0
                while i < n {
                    let c = vDSP_Length(min(d, n - i))
                    vDSP_vsmul(X + i, 1, &m, Y + i, 1, c)
                    if i >= d {
                        vDSP_vadd(Y + i, 1, X + i - d, 1, Y + i, 1, c)
                        vDSP_vsma(Y + i - d, 1, &k, Y + i, 1, Y + i, 1, c)
                    }
                    i += d
                }
            } }
            return y
        }
        let late = samples(0.014)
        var inL = silence(n), inR = silence(n)
        add(filter(left, .high, 160), into: &inL, at: late)
        add(filter(right, .high, 160), into: &inR, at: late)
        for d in [142, 379] { inL = diffuse(inL, d, 0.65) }
        for d in [163, 353] { inR = diffuse(inR, d, 0.65) }
        let stretch = 0.55 + 0.9 * size
        let lengths = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797].map { Int(Double($0) * stretch) }
        let seconds = 0.35 + size * size * 3.2 + size * 0.6
        let gains = lengths.map { Float(pow(10, -3 * Double($0) / (rate * seconds))) }
        let dark: Float = Float(0.45 - 0.2 * size)
        let block = 512
        var lines = lengths.map { silence($0) }
        var heads = [Int](repeating: 0, count: 8)
        var lastIn = [Float](repeating: 0, count: 8), lastOut = [Float](repeating: 0, count: 8)
        var outL = silence(n), outR = silence(n)
        var v = [Wave](repeating: silence(block), count: 8), w = [Wave](repeating: silence(block), count: 8)
        var i = 0
        while i < n {
            let c = min(block, n - i)
            for j in 0..<8 {
                // What comes out of the line, with a little of the top lost on every trip.
                let len = lengths[j], head = heads[j], first = min(c, len - head)
                var x = silence(c + 2), y = silence(c + 2)
                x.withUnsafeMutableBufferPointer { x in lines[j].withUnsafeBufferPointer { l in
                    (x.baseAddress! + 2).update(from: l.baseAddress! + head, count: first)
                    if c > first { (x.baseAddress! + 2 + first).update(from: l.baseAddress!, count: c - first) }
                } }
                x[1] = lastIn[j]; y[1] = lastOut[j]
                var k: [Float] = [(1 - dark) * gains[j], 0, 0, -dark, 0]
                vDSP_deq22(&x, 1, &k, &y, 1, vDSP_Length(c))
                lastIn[j] = x[c + 1]; lastOut[j] = y[c + 1]
                v[j].withUnsafeMutableBufferPointer { d in y.withUnsafeBufferPointer { s in d.baseAddress!.update(from: s.baseAddress! + 2, count: c) } }
            }
            for j in 0..<8 {
                let g: Float = j % 4 < 2 ? 0.5 : -0.5
                if j % 2 == 0 { add2(v[j], into: &outL, at: i, count: c, gain: g) } else { add2(v[j], into: &outR, at: i, count: c, gain: g) }
            }
            // Every line feeds every other, so that the echoes thicken.
            var step = 1
            while step < 8 {
                var j = 0
                while j < 8 {
                    for m in j..<j + step {
                        v[m].withUnsafeBufferPointer { a in v[m + step].withUnsafeBufferPointer { b in
                            w[m].withUnsafeMutableBufferPointer { s in vDSP_vadd(a.baseAddress!, 1, b.baseAddress!, 1, s.baseAddress!, 1, vDSP_Length(c)) }
                            w[m + step].withUnsafeMutableBufferPointer { d in vDSP_vsub(b.baseAddress!, 1, a.baseAddress!, 1, d.baseAddress!, 1, vDSP_Length(c)) }
                        } }
                    }
                    j += step * 2
                }
                swap(&v, &w)
                step *= 2
            }
            for j in 0..<8 {
                var g = Float(1 / 8.0.squareRoot())
                let len = lengths[j], head = heads[j], first = min(c, len - head), src = j % 2 == 0 ? inL : inR
                v[j].withUnsafeMutableBufferPointer { a in src.withUnsafeBufferPointer { s in lines[j].withUnsafeMutableBufferPointer { l in
                    vDSP_vsmul(a.baseAddress!, 1, &g, a.baseAddress!, 1, vDSP_Length(c))
                    vDSP_vadd(a.baseAddress!, 1, s.baseAddress! + i, 1, a.baseAddress!, 1, vDSP_Length(c))
                    (l.baseAddress! + head).update(from: a.baseAddress!, count: first)
                    if c > first { l.baseAddress!.update(from: a.baseAddress! + first, count: c - first) }
                } } }
                heads[j] = (head + c) % len
            }
            i += c
        }
        return (outL, outR)
    }
    private static func add2(_ a: Wave, into out: inout Wave, at: Int, count: Int, gain: Float) {
        var g = gain
        a.withUnsafeBufferPointer { s in out.withUnsafeMutableBufferPointer { d in
            vDSP_vsma(s.baseAddress!, 1, &g, d.baseAddress! + at, 1, d.baseAddress! + at, 1, vDSP_Length(count))
        } }
    }

    /// An echo that goes from side to side, a little darker each time.
    static func echo(_ left: Wave, _ right: Wave, time: Double, feedback: Double) -> (Wave, Wave) {
        let n = left.count, d = max(64, samples(time))
        var outL = silence(n), outR = silence(n)
        var from = vDSP.multiply(0.5, vDSP.add(left, right))
        var g: Float = 1
        for k in 1...24 {
            if g < 0.02 { break }
            from = filter(from, .low, 4200 - Double(min(k, 6)) * 350)
            if k % 2 == 1 { add(from, into: &outL, at: d * k, gain: g) } else { add(from, into: &outR, at: d * k, gain: g) }
            g *= Float(min(0.9, max(0, feedback)))
        }
        return (outL, outR)
    }
}

/// The finishing of a film's sound, and the ways to measure any sound. All at 48 kHz.
public enum Master {
    static let rate = DSP.rate

    struct Settings {
        var loudness = -14.0, ceiling = -1.0, width = 1.15, warmth = 0.25
        /// How hard the limiter may work to reach the loudness, in dB.
        var push = 10.0
    }

    /// Warmth, width, level and limiter, in that order.
    static func finish(_ left: inout Wave, _ right: inout Wave, _ s: Settings) {
        let n = left.count
        if n == 0 { return }
        // No rumble or offset.
        left = DSP.filter(left, .high, 24); right = DSP.filter(right, .high, 24)
        if s.warmth > 0 {
            for side in 0..<2 {
                var a = side == 0 ? left : right
                a = DSP.filter(a, .lowShelf(2.0 * s.warmth), 180)
                a = DSP.filter(a, .highShelf(-2.0 * s.warmth), 7000)
                if side == 0 { left = a } else { right = a }
            }
        }
        // The low end stays in the middle; the rest is as wide as asked.
        let mid = vDSP.multiply(0.5, vDSP.add(left, right))
        var side = vDSP.multiply(0.5, vDSP.subtract(left, right))
        side = DSP.filter(side, .high, 140)
        DSP.scale(&side, Float(s.width))
        left = vDSP.add(mid, side); right = vDSP.subtract(mid, side)
        // The film stops here, so the sound must not be cut mid-swing.
        DSP.fall(&left, 0.03); DSP.fall(&right, 0.03)

        let peakNow = truePeak(left, right)
        if peakNow < -90 { left = DSP.silence(n); right = DSP.silence(n); return }
        let before = loudness(left, right)
        // A sparse film of a few small sounds is not pumped up to the target: the limiter works `push` dB at most.
        let most = min(36, s.ceiling - peakNow + s.push)
        var gain = min(most, s.loudness - (before.isFinite ? before : -40))
        var out = (left, right)
        for _ in 0..<4 {
            out = (left, right)
            let g = Float(pow(10, gain / 20))
            DSP.scale(&out.0, g); DSP.scale(&out.1, g)
            limit(&out.0, &out.1, ceiling: s.ceiling - 0.1)
            let now = loudness(out.0, out.1)
            if !now.isFinite || abs(now - s.loudness) < 0.15 { break }
            let next = min(most, gain + s.loudness - now)
            if abs(next - gain) < 0.05 { break }
            gain = next
        }
        left = out.0; right = out.1
        let over = truePeak(left, right) - s.ceiling
        if over > 0 { let g = Float(pow(10, -(over + 0.02) / 20)); DSP.scale(&left, g); DSP.scale(&right, g) }
        hush(&left, &right)
    }

    /// Where nothing is heard there is exactly nothing.
    static func hush(_ left: inout Wave, _ right: inout Wave) {
        let n = left.count, block = 480
        left.withUnsafeMutableBufferPointer { l in right.withUnsafeMutableBufferPointer { r in
            var i = 0
            while i < n {
                let c = min(block, n - i)
                var a: Float = 0, b: Float = 0
                vDSP_maxmgv(l.baseAddress! + i, 1, &a, vDSP_Length(c)); vDSP_maxmgv(r.baseAddress! + i, 1, &b, vDSP_Length(c))
                if max(a, b) < 4e-5 { vDSP_vclr(l.baseAddress! + i, 1, vDSP_Length(c)); vDSP_vclr(r.baseAddress! + i, 1, vDSP_Length(c)) }
                i += c
            }
        } }
    }

    /// Turns down ahead of every peak, smoothly, and comes back slowly. Nothing is delayed.
    static func limit(_ left: inout Wave, _ right: inout Wave, ceiling: Double) {
        let n = left.count, c = Float(pow(10, ceiling / 20))
        var peaks = oversampled(left)
        let other = oversampled(right)
        peaks = vDSP.maximum(peaks, other)
        if DSP.peak(peaks) <= c { return }
        // A peak counts for its neighbours too, and for the time the gain needs to get down to it.
        let near = 8, ahead = 240, window = ahead + near * 2 + 1
        // held[i] is the largest peak from sample i - ahead - near up to i + near.
        let padded = DSP.silence(ahead + near) + peaks + DSP.silence(window)
        var held = DSP.silence(n + ahead)
        vDSP_vswmax(padded, 1, &held, 1, vDSP_Length(n + ahead), vDSP_Length(window))
        var need = DSP.silence(n + ahead)
        let back = Float(1 - exp(-1 / (0.09 * rate)))
        need.withUnsafeMutableBufferPointer { out in held.withUnsafeBufferPointer { h in
            var g: Float = 1
            for i in 0..<out.count {
                let want: Float = h[i] > c ? c / h[i] : 1
                g += (1 - g) * back
                if want < g { g = want }
                out[i] = g
            }
        } }
        // Averaged over the look ahead, which makes the way down a smooth slope.
        var sum = DSP.silence(n)
        var run = 0.0
        for i in 0..<ahead { run += Double(need[i]) }
        sum.withUnsafeMutableBufferPointer { out in need.withUnsafeBufferPointer { g in
            for i in 0..<n {
                run += Double(g[i + ahead]) - Double(g[i])
                out[i] = Float(run / Double(ahead))
            }
        } }
        DSP.times(&left, sum); DSP.times(&right, sum)
    }

    /// The largest value at and between the samples, four looks for each.
    static let between: [Wave] = (1..<4).map { phase in
        var taps = (0..<16).map { i -> Float in
            let x = Double(i - 7) - Double(phase) / 4
            let window = 0.5 + 0.5 * cos(Double.pi * x / 8.5)
            return Float(sin(Double.pi * x) / (Double.pi * x) * window)
        }
        let sum = taps.reduce(0, +)
        taps = taps.map { $0 / sum }
        return taps
    }
    static func oversampled(_ a: Wave) -> Wave {
        let n = a.count
        var out = vDSP.absolute(a)
        let padded = DSP.silence(7) + a + DSP.silence(9)
        var y = DSP.silence(n)
        for taps in between {
            vDSP_conv(padded, 1, taps, 1, &y, 1, vDSP_Length(n), vDSP_Length(16))
            out = vDSP.maximum(out, vDSP.absolute(y))
        }
        return out
    }

    // Measuring ----------------------------------------------------------------------------------------

    /// The true peak of both sides in dB full scale.
    public static func truePeak(_ left: [Float], _ right: [Float]) -> Double {
        if left.isEmpty { return -.infinity }
        let p = max(DSP.peak(oversampled(left)), DSP.peak(oversampled(right)))
        return p > 0 ? 20 * log10(Double(p)) : -.infinity
    }
    /// The weighting of BS.1770 at 48 kHz, then the square of every sample.
    static func weighted(_ a: [Float]) -> [Double] {
        let n = a.count
        var x = [Double](repeating: 0, count: n + 2), y = [Double](repeating: 0, count: n + 2)
        a.withUnsafeBufferPointer { s in x.withUnsafeMutableBufferPointer { d in vDSP_vspdp(s.baseAddress!, 1, d.baseAddress! + 2, 1, vDSP_Length(n)) } }
        var first: [Double] = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]
        var second: [Double] = [1, -2, 1, -1.99004745483398, 0.99007225036621]
        vDSP_deq22D(&x, 1, &first, &y, 1, vDSP_Length(n))
        var z = [Double](repeating: 0, count: n + 2)
        vDSP_deq22D(&y, 1, &second, &z, 1, vDSP_Length(n))
        z.removeFirst(2)
        vDSP_vsqD(z, 1, &z, 1, vDSP_Length(n))
        return z
    }
    /// Mean power of both sides over windows of `window` seconds, one every `step`.
    static func powers(_ left: [Float], _ right: [Float], window: Double, step: Double) -> [Double] {
        let n = left.count
        if n == 0 { return [] }
        var both = weighted(left)
        let r = weighted(right)
        vDSP_vaddD(both, 1, r, 1, &both, 1, vDSP_Length(n))
        let w = min(n, DSP.samples(window)), hop = max(1, DSP.samples(step))
        return both.withUnsafeBufferPointer { p in
            stride(from: 0, through: n - w, by: hop).map { i in
                var mean = 0.0
                vDSP_meanvD(p.baseAddress! + i, 1, &mean, vDSP_Length(w))
                return mean
            }
        }
    }
    static func units(_ power: Double) -> Double { power > 0 ? -0.691 + 10 * log10(power) : -.infinity }
    /// Integrated loudness in LUFS, BS.1770-4 with both gates.
    public static func loudness(_ left: [Float], _ right: [Float]) -> Double {
        let blocks = powers(left, right, window: 0.4, step: 0.1).filter { units($0) > -70 }
        if blocks.isEmpty { return -.infinity }
        let first = blocks.reduce(0, +) / Double(blocks.count)
        let kept = blocks.filter { units($0) > units(first) - 10 }
        return units(kept.reduce(0, +) / Double(max(1, kept.count)))
    }
    /// Loudness of the last 0.4 s, every 0.1 s.
    public static func momentary(_ left: [Float], _ right: [Float]) -> [Double] { powers(left, right, window: 0.4, step: 0.1).map(units) }
    /// Loudness of the last 3 s, every 0.1 s.
    public static func shortTerm(_ left: [Float], _ right: [Float]) -> [Double] { powers(left, right, window: 3, step: 0.1).map(units) }

    /// Samples at or past full scale.
    public static func clipping(_ left: [Float], _ right: [Float]) -> Int {
        var n = 0
        for side in [left, right] where DSP.peak(side) >= 0.9999 { for v in side where abs(v) >= 0.9999 { n += 1 } }
        return n
    }
    /// Moments where the wave jumps: a bend far sharper than anything just before and just after it.
    public static func clicks(_ left: [Float], _ right: [Float]) -> [Double] {
        var found: [Double] = []
        for side in [left, right] {
            let n = side.count
            if n < 8 { continue }
            var d = DSP.silence(n)
            for i in 2..<n { d[i] = side[i] - 2 * side[i - 1] + side[i - 2] }
            func around(_ a: Int, _ b: Int) -> Float {
                let from = max(0, a), to = min(n, b)
                if to - from < 1 { return 0 }
                var rms: Float = 0
                d.withUnsafeBufferPointer { p in vDSP_rmsqv(p.baseAddress! + from, 1, &rms, vDSP_Length(to - from)) }
                return rms
            }
            var i = 2
            while i < n {
                let v = abs(d[i])
                if v > 0.04, v > 12 * around(i - 244, i - 4), v > 12 * around(i + 4, i + 244) {
                    found.append(Double(i) / rate)
                    i += 480
                } else { i += 1 }
            }
        }
        return found.sorted()
    }
    /// The standing offset of each side.
    public static func offset(_ left: [Float], _ right: [Float]) -> (left: Double, right: Double) {
        (left.isEmpty ? 0 : Double(vDSP.mean(left)), right.isEmpty ? 0 : Double(vDSP.mean(right)))
    }
    /// Stretches of at least `atLeast` seconds where both sides stay under `below` dB.
    public static func silences(_ left: [Float], _ right: [Float], below: Double = -80, atLeast: Double = 0.2) -> [(from: Double, to: Double)] {
        let limit = Float(pow(10, below / 20))
        var out: [(from: Double, to: Double)] = [], start = -1
        for i in 0...left.count {
            let quiet = i < left.count && abs(left[i]) <= limit && abs(right[i]) <= limit
            if quiet { if start < 0 { start = i } } else if start >= 0 {
                if Double(i - start) / rate >= atLeast { out.append((Double(start) / rate, Double(i) / rate)) }
                start = -1
            }
        }
        return out
    }
    /// 1 when both sides are the same, 0 when unrelated, -1 when one is the other upside down.
    public static func correlation(_ left: [Float], _ right: [Float]) -> Double {
        if left.isEmpty || left.count != right.count { return 1 }
        let lr = Double(vDSP.dot(left, right)), ll = Double(vDSP.dot(left, left)), rr = Double(vDSP.dot(right, right))
        return ll > 0 && rr > 0 ? lr / (ll * rr).squareRoot() : 1
    }
    /// Level of each millisecond.
    static func steps(_ a: [Float], _ hop: Int) -> [Float] {
        a.withUnsafeBufferPointer { p in
            stride(from: 0, to: a.count, by: hop).map { i in
                var m: Float = 0
                vDSP_maxmgv(p.baseAddress! + i, 1, &m, vDSP_Length(min(hop, a.count - i)))
                return m
            }
        }
    }
    /// Where sounds start: the sample where a sharp rise in level first gets a tenth of the way up.
    /// The high part is listened to on its own too, so that a hat is heard over a ringing drum.
    public static func onsets(_ left: [Float], _ right: [Float]) -> [Double] {
        var all = rises(left, right, share: 0.03)
        let high = rises(DSP.filter(left, .high, 5000), DSP.filter(right, .high, 5000), share: 0.12)
        for t in high where !all.contains(where: { abs($0 - t) < 0.06 }) { all.append(t) }
        return all.sorted()
    }
    private static func rises(_ left: [Float], _ right: [Float], share: Float) -> [Double] {
        let n = left.count
        if n == 0 { return [] }
        let mono = vDSP.maximum(vDSP.absolute(left), vDSP.absolute(right))
        let hop = 48, level = steps(mono, hop), top = DSP.peak(mono)
        var out: [Double] = [], i = 0
        while i < level.count {
            var floor: Float = 0
            for j in max(0, i - 40)..<i { floor = max(floor, level[j]) }
            if level[i] > top * share, level[i] > floor * 1.8 {
                var high = level[i]
                for j in i..<min(level.count, i + 15) { high = max(high, level[j]) }
                let need = floor + (high - floor) * 0.1
                var s = i * hop
                while s < n - 1 && mono[s] <= need { s += 1 }
                out.append(Double(s) / rate)
                i += 60
            } else { i += 1 }
        }
        return out
    }
    /// The tempo heard and where its beats fall.
    public static func beats(_ left: [Float], _ right: [Float]) -> (tempo: Double, times: [Double]) {
        let n = left.count, hop = 480, frame = 1024
        if n < DSP.samples(3) { return (0, []) }
        let mono = vDSP.add(left, right)
        // How much the level rises from one hundredth of a second to the next, low and high apart.
        var flux = [Double](repeating: 0, count: (n - frame) / hop + 1)
        for band in [DSP.filter(mono, .low, 200), DSP.filter(mono, .high, 2500), mono] {
            var last = 0.0
            band.withUnsafeBufferPointer { p in
                for k in 0..<flux.count {
                    var power: Float = 0
                    vDSP_measqv(p.baseAddress! + k * hop, 1, &power, vDSP_Length(frame))
                    let v = log(1 + 1000 * Double(power).squareRoot())
                    flux[k] += max(0, v - last); last = v
                }
            }
        }
        let mean = flux.reduce(0, +) / Double(flux.count)
        flux = flux.map { max(0, $0 - mean) }
        var best = 0.0, period = 50.0
        var lag = 30.0
        while lag <= 100 {
            var sum = 0.0
            for k in 0..<flux.count {
                let j = Int((Double(k) + lag).rounded())
                if j < flux.count { sum += flux[k] * flux[j] }
            }
            // Leaning gently towards 110 a minute settles the choice between a beat and its double.
            let bias = exp(-0.5 * pow(log2(6000 / lag / 110) / 0.9, 2))
            if sum * bias > best { best = sum * bias; period = lag }
            lag += 0.25
        }
        var phase = 0.0, most = -1.0
        for p in 0..<Int(period) {
            var sum = 0.0, at = Double(p)
            while at < Double(flux.count) { sum += flux[Int(at)]; at += period }
            if sum > most { most = sum; phase = Double(p) }
        }
        var times: [Double] = [], at = phase
        while at < Double(flux.count) { times.append((at * Double(hop) + Double(frame) / 2) / rate); at += period }
        return (6000 / period, times)
    }
    /// The part of a sound between two pitches.
    static func part(_ a: [Float], _ band: ClosedRange<Double>) -> [Float] {
        var out = a
        if band.lowerBound > 25 { out = DSP.filter(DSP.filter(out, .high, band.lowerBound), .high, band.lowerBound) }
        if band.upperBound < 18000 { out = DSP.filter(DSP.filter(out, .low, band.upperBound), .low, band.upperBound) }
        return out
    }
    public static let bandNames: [String: ClosedRange<Double>] = ["all": 20...20000, "sub": 20...60, "low": 20...200, "mid": 200...2500, "high": 2500...20000, "air": 8000...20000]
    /// Level in dB of the low, middle and high parts, and the others named in `bandNames`.
    public static func bands(_ left: [Float], _ right: [Float]) -> [String: Double] {
        let mono = vDSP.multiply(0.5, vDSP.add(left, right))
        var out: [String: Double] = [:]
        for (name, band) in bandNames {
            let p = part(mono, band)
            let rms = p.isEmpty ? 0 : Double(vDSP.rootMeanSquare(p))
            out[name] = rms > 0 ? 20 * log10(rms) : -.infinity
        }
        return out
    }
    /// How loud a part of the sound is over time, `perSecond` values a second, the loudest being 1. For pictures that follow music.
    public static func envelope(of sound: (left: [Float], right: [Float]), band: ClosedRange<Double> = 20...20000, perSecond: Double = 30) -> [Double] {
        let n = sound.left.count
        if n == 0 || !perSecond.isFinite { return [] }
        let mono = part(vDSP.multiply(0.5, vDSP.add(sound.left, sound.right)), band)
        let hop = DSP.rate / min(1000, max(0.1, perSecond))
        let count = Int((Double(n) / hop).rounded(.up))
        var out = [Double](repeating: 0, count: count)
        mono.withUnsafeBufferPointer { p in
            for i in 0..<count {
                let from = min(n - 1, Int(Double(i) * hop)), to = min(n, max(from + 1, Int(Double(i) * hop + max(hop, 960))))
                var rms: Float = 0
                vDSP_rmsqv(p.baseAddress! + from, 1, &rms, vDSP_Length(to - from))
                out[i] = Double(rms)
            }
        }
        let top = out.max() ?? 0
        return top > 1e-6 ? out.map { $0 / top } : out.map { _ in 0 }
    }
    /// For a sound that repeats: how big the step from the end back to the start is, beside the usual steps around it.
    /// 1 is like any other step; much more than 3 would be heard as a tick.
    public static func seam(_ left: [Float], _ right: [Float]) -> Double {
        var worst = 0.0
        for a in [left, right] where a.count > 2000 {
            let n = a.count
            var usual: Float = 1e-4
            for i in 1..<480 { usual = max(usual, abs(a[i] - a[i - 1]), abs(a[n - i] - a[n - i - 1])) }
            worst = max(worst, Double(abs(a[0] - a[n - 1]) / usual))
        }
        return worst
    }
}
