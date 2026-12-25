// Puts a new film's voice, music and effects together at levels that sit well, each also kept on its own.
import AVFoundation
import MontartCore

struct Mix: Sendable {
    struct Sound: Sendable { var l: [Float]; var r: [Float] }
    private(set) var layers: [(String, Sound)] = []
    private(set) var all: Sound

    /// How loud the parts are that can be heard at all.
    static func level(_ s: [Float]) -> Float {
        var sum: Float = 0, n = 0
        for a in stride(from: 0, to: s.count - 959, by: 960) {
            var e: Float = 0
            for i in stride(from: a, to: a + 960, by: 4) { e += s[i] * s[i] }
            e /= 240
            if e > 0.0001 { sum += e; n += 1 }
        }
        return n == 0 ? 0 : (sum / Float(n)).squareRoot()
    }

    init(count: Int, voices: [(at: Int, samples: [Float])], music: URL?, effects: [(url: URL, at: Double, volume: Double)]) throws {
        let none = Sound(l: [Float](repeating: 0, count: count), r: [Float](repeating: 0, count: count))
        all = none
        var voice = none.l, speaking = [Bool](repeating: false, count: count / 480 + 1)
        for v in voices { for (i, x) in v.samples.enumerated() where v.at + i < count { voice[v.at + i] = x; if abs(x) > 0.02 { speaking[(v.at + i) / 480] = true } } }
        let spoken = Self.level(voice)
        if spoken > 0 {
            let gain = min(0.16 / spoken, 8)
            for i in voice.indices { voice[i] *= gain }
            layers.append(("voice", Sound(l: voice, r: voice)))
        }
        if let music {
            let s = try SoundShelf.samples(music)
            if s.l.isEmpty { throw EditError("that music is empty") }
            // Lower while someone speaks, coming up gently in the gaps.
            let loud = Self.level(s.l), base = loud > 0 ? (spoken > 0 ? 0.045 : 0.12) / loud : 1
            var out = none, near = 0.0
            var rest = 60
            for i in 0..<count {
                if i % 480 == 0 {
                    let ahead = speaking[min(speaking.count - 1, i / 480 + 20)] || speaking[i / 480]
                    rest = ahead ? 0 : rest + 1
                    near += ((rest < 45 ? 1 : 0) - near) * 0.05
                }
                let t = Double(i) / 48000, left = Double(count - i) / 48000
                let g = base * Float((1 - 0.5 * near) * min(1, t / 0.4) * min(1, left / 1.8))
                let k = i % s.l.count
                out.l[i] = s.l[k] * g; out.r[i] = s.r[k] * g
            }
            layers.append(("music", out))
        }
        if !effects.isEmpty {
            var out = none
            for e in effects {
                let s = try SoundShelf.samples(e.url), top = max(s.l.reduce(0) { max($0, abs($1)) }, 0.001)
                let g = Float(e.volume) * min(0.5 / top, 0.12 / max(Self.level(s.l), 0.001)), at = Int(e.at * 48000), n = min(s.l.count, count - at)
                if at < 0 || n <= 0 { continue }
                for i in 0..<n {
                    let edge = min(1, Float(min(i, n - i)) / 240)
                    out.l[at + i] += s.l[i] * g * edge; out.r[at + i] += s.r[i] * g * edge
                }
            }
            layers.append(("fx", out))
        }
        for (_, s) in layers { for i in 0..<count { all.l[i] += s.l[i]; all.r[i] += s.r[i] } }
        // Peaks are held down for a moment, the same in every layer, so that the layers still add up to the film.
        let g = Self.hold(all, under: 0.84)
        for n in layers.indices { Self.turn(&layers[n].1, g) }
        Self.turn(&all, g)
    }

    private static let block = 240
    /// How far to turn down at the start of each 5 ms block so that nothing in it goes over.
    static func hold(_ s: Sound, under top: Float) -> [Float] {
        let n = s.l.count / block + 1
        var need = [Float](repeating: 1, count: n)
        for b in 0..<n {
            var peak: Float = 0
            for i in b * block..<min(s.l.count, (b + 1) * block) { peak = max(peak, abs(s.l[i]), abs(s.r[i])) }
            if peak > top { need[b] = top / peak }
        }
        // Down within one block, back up over about a tenth of a second.
        for b in 1..<max(1, n) { need[b] = min(need[b], need[b - 1] + 0.05) }
        return (0...n).map { min(need[max(0, $0 - 1)], need[min(n - 1, $0)]) }
    }
    static func turn(_ s: inout Sound, _ g: [Float]) {
        for i in s.l.indices {
            let b = i / block, k = Float(i % block) / Float(block), v = g[b] + (g[b + 1] - g[b]) * k
            s.l[i] *= v; s.r[i] *= v
        }
    }

    static func write(_ s: Sound, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let file = try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
        var at = 0
        while at < s.l.count {
            let n = min(48000, s.l.count - at)
            guard let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(n)), let p = b.floatChannelData else { throw EditError("no room for the sound") }
            b.frameLength = AVAudioFrameCount(n)
            for i in 0..<n { p[0][i] = s.l[at + i]; p[1][i] = s.r[at + i] }
            try file.write(from: b)
            at += n
        }
    }
}
