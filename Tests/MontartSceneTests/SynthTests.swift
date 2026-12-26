import Accelerate
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import MontartCore
@testable import MontartScene
import XCTest

final class SynthTests: XCTestCase {
    private let things = Things(folder: nil)
    private func j(_ pairs: KeyValuePairs<String, JSON>) -> JSON { .object(pairs) }
    private func sound(_ kind: String, _ more: [String: JSON] = [:]) -> JSON {
        .obj([.init("kind", .str(kind))] + more.sorted { $0.key < $1.key }.map { .init($0.key, $0.value) })
    }
    private let flat = JSON.object(["kind": .str("master"), "loudness": .bool(false)])
    private func render(_ notes: [JSON], _ seconds: Double, tempo: Double = 120) throws -> (left: [Float], right: [Float]) {
        try Synth.render(notes, seconds: seconds, tempo: tempo, things)
    }

    /// The strongest pitch near `near`, from a long windowed transform looked at point by point.
    private func heard(_ a: [Float], near: Double) -> Double {
        let n = min(a.count, 48000)
        func power(_ f: Double) -> Double {
            var re = 0.0, im = 0.0
            let w = 2 * Double.pi * f / 48000
            a.withUnsafeBufferPointer { p in
                var c = 1.0, s = 0.0
                let dc = cos(w), ds = sin(w), hop = 2 * Double.pi / Double(n)
                var h = 1.0, k = 0.0
                let hc = cos(hop), hs = sin(hop)
                for i in 0..<n {
                    let v = Double(p[i]) * (0.5 - 0.5 * h)
                    re += v * c; im += v * s
                    (c, s) = (c * dc - s * ds, s * dc + c * ds)
                    (h, k) = (h * hc - k * hs, k * hc + h * hs)
                }
            }
            return re * re + im * im
        }
        var best = near, step = near * 0.004
        for _ in 0..<4 {
            let from = best
            var top = -1.0
            for i in -4...4 {
                let f = from + Double(i) * step
                let v = power(f)
                if v > top { top = v; best = f }
            }
            step /= 4
        }
        return best
    }

    func testTheMeterAgreesWithAKnownTone() {
        let a = (0..<48000 * 5).map { Float(pow(10, -23.0 / 20) * sin(2 * Double.pi * 997 * Double($0) / 48000)) }
        XCTAssertEqual(Master.loudness(a, a), -23, accuracy: 0.1)
        XCTAssertEqual(Master.truePeak(a, a), -23, accuracy: 0.1)
        // A quarter wave off the samples: the peak between them is still found.
        let b = (0..<4800).map { Float(sin(2 * Double.pi * 12000 * Double($0) / 48000 + Double.pi / 4)) }
        XCTAssertEqual(Master.truePeak(b, b), 0, accuracy: 0.3)
        XCTAssertEqual(Master.momentary(a, a).last!, -23, accuracy: 0.1); XCTAssertEqual(Master.shortTerm(a, a).last!, -23, accuracy: 0.1)
    }

    func testTheOtherMeasuresFindWhatIsWrong() {
        var a = (0..<48000).map { Float(0.3 * sin(2 * Double.pi * 200 * Double($0) / 48000)) }
        XCTAssertEqual(Master.clicks(a, a), []); XCTAssertEqual(Master.clipping(a, a), 0)
        XCTAssertLessThan(Master.seam(a, a), 1.5); XCTAssertEqual(Master.correlation(a, a), 1, accuracy: 1e-6)
        XCTAssertEqual(Master.correlation(a, a.map { -$0 }), -1, accuracy: 1e-6)
        for i in 24060..<30000 { a[i] = 0 }
        XCTAssertEqual(Master.clicks(a, a).first ?? 0, 24060.0 / 48000, accuracy: 0.001)
        XCTAssertEqual(Master.silences(a, a, atLeast: 0.1).first?.from ?? 0, 24060.0 / 48000, accuracy: 0.001)
        a[10] = 1
        XCTAssertEqual(Master.clipping(a, a), 2)
        XCTAssertGreaterThan(Master.offset(a.map { $0 + 0.1 }, a).left, 0.09)
        let cut = (0..<12050).map { Float(0.5 * sin(2 * Double.pi * 100 * Double($0) / 48000)) }
        XCTAssertGreaterThan(Master.seam(cut, cut), 3)
        let bands = Master.bands(cut, cut)
        XCTAssertGreaterThan(bands["low"]!, bands["high"]! + 40)
        let env = Master.envelope(of: (a, a), band: 20...400, perSecond: 10)
        XCTAssertEqual(env.count, 10); XCTAssertEqual(env.max()!, 1); XCTAssertLessThan(env[5], 0.2); XCTAssertGreaterThan(env[4], 0.8)
    }

    func testEveryVoiceIsInTuneWithinThreeCents() throws {
        var worst = 0.0, at = ""
        for voice in Synth.voices {
            for midi in [45.0, 69.0] {
                let m = voice == "sub" || voice == "bass" ? midi - 12 : midi
                let f = Synth.frequency(m)
                let take = Synth.note(voice, f, hold: 1.1, velocity: 0.7, seed: 1)
                let body = Array(take.left.dropFirst(voice == "pad" || voice == "choir" ? 12000 : 1000))
                let got = heard(body, near: f)
                let cents = abs(1200 * log2(got / f))
                if cents > worst { worst = cents; at = "\(voice) \(m)" }
            }
        }
        print("SAY pitch: worst \(String(format: "%.2f", worst)) cents (\(at))")
        XCTAssertLessThan(worst, 3, at)
        XCTAssertEqual(try Synth.pitch(.str("C4")), 60); XCTAssertEqual(try Synth.pitch(.str("Bb2")), 46); XCTAssertEqual(try Synth.pitch(.num(69)), 69)
        XCTAssertThrowsError(try Synth.pitch(.str("H2")))
    }

    func testHitsLandWithinAMillisecond() throws {
        let kinds = ["kick", "snare", "clap", "hat", "rim", "tom", "crash", "ride", "shaker", "cowbell", "808", "impact", "boom", "hit", "click", "tick", "key", "pop", "ding", "camera", "drip", "laser", "coin", "zap", "subdrop", "strike", "footsteps", "heartbeat", "thunder", "glitch"]
        var worst = 0.0, at = ""
        for k in kinds {
            let s = try render([flat, sound(k, ["at": .num(0.25), "reverb": .num(0), "steps": .num(1)])], 0.8)
            let top = max(DSP.peak(s.left), DSP.peak(s.right))
            let first = s.left.indices.first { max(abs(s.left[$0]), abs(s.right[$0])) > top * 0.1 } ?? 0
            let off = abs(Double(first) / 48000 - 0.25)
            if off > worst { worst = off; at = k }
        }
        for voice in ["piano", "epiano", "pluck", "bell", "marimba", "guitar", "bass"] {
            let s = try render([flat, sound("note", ["at": .num(0.25), "voice": .str(voice), "reverb": .num(0)])], 0.8)
            let top = DSP.peak(s.left)
            let off = abs(Double(s.left.indices.first { abs(s.left[$0]) > top * 0.1 } ?? 0) / 48000 - 0.25)
            if voice != "bass" && off > worst { worst = off; at = voice }
            XCTAssertLessThan(off, 0.004, voice)
        }
        print("SAY onset: worst \(String(format: "%.3f", worst * 1000)) ms (\(at))")
        XCTAssertLessThan(worst, 0.001, at)
        let beats = try render((0..<8).map { sound("kick", ["at": .num(0.3 + Double($0) * 0.5)]) }, 4.6)
        let found = Master.onsets(beats.left, beats.right)
        XCTAssertEqual(found.count, 8, "\(found)")
        for (i, t) in found.enumerated() { XCTAssertEqual(t, 0.3 + Double(i) * 0.5, accuracy: 0.001) }
        let pulse = Master.beats(beats.left, beats.right)
        XCTAssertEqual(pulse.tempo, 120, accuracy: 2)
        XCTAssertTrue(pulse.times.contains { abs($0 - 1.8) < 0.03 }, "\(pulse.times)")
    }

    func testSweepsPeakWhereTheyAreAsked() throws {
        for k in ["whoosh", "swish", "riser"] {
            let s = try render([flat, sound(k, ["at": .num(2.5), "reverb": .num(0)])], 3.5)
            let env = Master.envelope(of: s, perSecond: 100)
            let peak = Double(env.indices.max { env[$0] < env[$1] }!) / 100
            XCTAssertEqual(peak, 2.5, accuracy: 0.08, k)
            let late = try render([flat, sound(k, ["at": .num(0.5), "anchor": .str("start"), "reverb": .num(0)])], 3)
            XCTAssertEqual(DSP.peak(Array(late.left[0..<23900])), 0, k)
        }
    }

    func testEveryKindIsHeardFiniteCleanAndItsOwn() throws {
        var seen: [String: [Double]] = [:]
        for k in Synth.drums + Synth.films {
            let s = try render([flat, sound(k, ["at": .num(0.4), "for": .num(1.2)])], 2.4)
            let top = max(DSP.peak(s.left), DSP.peak(s.right))
            XCTAssertGreaterThan(top, k == "roomtone" ? 0.001 : 0.03, k)
            XCTAssertTrue(s.left.allSatisfy(\.isFinite) && s.right.allSatisfy(\.isFinite), k)
            XCTAssertEqual(Master.clipping(s.left, s.right), 0, k)
            XCTAssertLessThan(abs(Master.offset(s.left, s.right).left), 0.002, k)
            if !["glitch", "vinyl", "static", "fire", "rain", "key", "click"].contains(k) { XCTAssertEqual(Master.clicks(s.left, s.right), [], k) }
            if !["whoosh", "swish", "riser"].contains(k) { XCTAssertEqual(DSP.peak(Array(s.left[0..<9000])), 0, "\(k) is silent before it") }
            let env = Master.envelope(of: s, perSecond: 10)
            let b = Master.bands(s.left, s.right)
            let mark = env + ["low", "mid", "high", "air", "sub"].map { max(-90, b[$0]!) / 30 }
            for (other, m) in seen { XCTAssertGreaterThan(zip(m, mark).reduce(0) { $0 + abs($1.0 - $1.1) }, 0.12, "\(k) and \(other)") }
            seen[k] = mark
        }
        for voice in Synth.voices {
            let t = Synth.note(voice, 220, hold: 0.5, velocity: 0.8, seed: 0)
            XCTAssertGreaterThan(DSP.peak(t.left), 0.05, voice)
            XCTAssertTrue(t.left.allSatisfy(\.isFinite), voice)
            XCTAssertLessThan(abs(t.left.last!), 0.001, voice); XCTAssertLessThan(abs(t.left.first!), 0.02, voice)
            XCTAssertEqual(Master.clicks(t.left, t.left), [], voice)
        }
    }

    func testMistakesAreNamedAndNothingCrashes() throws {
        func fails(_ n: JSON, _ word: String) {
            XCTAssertThrowsError(try render([n], 2)) { XCTAssertTrue(($0 as? EditError)?.message.contains(word) ?? false, "\($0)") }
        }
        fails(sound("wosh"), "whoosh"); fails(sound("note", ["voice": .str("paino")]), "piano"); fails(sound("music", ["mood": .str("epik")]), "epic")
        fails(sound("strike", ["material": .str("glas")]), "glass"); fails(sound("note", ["pitch": .str("xx")]), "not a note")
        fails(sound("file", ["src": .str("../../etc/passwd")]), "no file"); fails(sound("chord", ["name": .str("Qz")]), "chord"); fails(sound("speak"), "text")
        fails(sound("pattern", ["kik": .str("x...")]), "kick")
        let wild: [String: JSON] = ["at": .num(.nan), "gain": .num(1e300), "for": .num(-5), "pan": .str("left"), "pitch": .num(1e9), "decay": .num(0), "size": .num(-3), "count": .num(1e9), "speed": .num(0), "steps": .num(-1), "rate": .num(0), "lowpass": .num(-1), "reverb": .num(99)]
        for k in ["kick", "note", "whoosh", "bubble", "engine", "arp", "strike", "footsteps"] {
            var more = wild
            if k == "bubble" { more["count"] = .num(3) }
            let s = try render([sound(k, more)], 1)
            XCTAssertTrue(s.left.allSatisfy(\.isFinite), k)
            XCTAssertLessThanOrEqual(Master.truePeak(s.left, s.right), -0.9, k)
        }
        for (from, to, long) in [(0.0, 0.2, 1.0), (50, 60, 2), (0, 2, 2), (1.9, 0, 2)] {
            let s = try render([sound("music", ["mood": .str("upbeat"), "from": .num(from), "to": .num(to)])], long, tempo: 400)
            XCTAssertTrue(s.left.allSatisfy(\.isFinite))
        }
        let early = try render([sound("boom", ["at": .num(-0.5)]), sound("kick", ["at": .num(9)])], 1)
        XCTAssertEqual(early.left.count, 48000)
        let nothing = try render([], 1)
        XCTAssertEqual(DSP.peak(nothing.left), 0)
    }

    func testNotesChordsArpsMelodiesAndPatternsPlayWhatIsWritten() throws {
        let m = try render([flat, sound("melody", ["at": .num(0.5), "notes": .str("A4:1 -:1 E5:1"), "voice": .str("flute"), "reverb": .num(0)])], 2.5)
        XCTAssertEqual(heard(Array(m.left[26000..<46000]), near: 440), 440, accuracy: 1)
        XCTAssertEqual(DSP.peak(Array(m.left[66000..<71900])), 0)
        XCTAssertEqual(heard(Array(m.left[75000..<94000]), near: 659.25), 659.25, accuracy: 1.5)
        let chord = try render([flat, sound("chord", ["name": .str("Am"), "voice": .str("organ"), "reverb": .num(0)])], 1.5)
        for f in [440.0, 523.25, 659.25] { XCTAssertEqual(heard(chord.left, near: f), f, accuracy: f * 0.003) }
        let arp = try render([flat, sound("arp", ["pitches": .arr([.str("C5"), .str("G5")]), "rate": .num(1), "for": .num(1), "reverb": .num(0)])], 1.5)
        XCTAssertEqual(heard(Array(arp.left[25000..<46000]), near: 784), 783.99, accuracy: 1.5)
        let p = try render([flat, sound("pattern", ["kick": .str("x.......|x......."), "hat": .str("..x."), "from": .num(0.5), "reverb": .num(0)])], 3)
        let kicks = Master.onsets(Master.part(p.left, 20...120), Master.part(p.right, 20...120))
        XCTAssertEqual(kicks.first ?? 0, 0.5, accuracy: 0.003); XCTAssertEqual(kicks.count, 2, "\(kicks)")
        XCTAssertGreaterThan(Master.onsets(p.left, p.right).count, 4)
    }

    func testBusesFadeDuckFilterAndStopTheTape() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("synth-\(UUID())")
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: url) }
        // Half a second of tone at 22050, as a WAV written by hand.
        var wav = Data()
        func put<T>(_ v: T) { withUnsafeBytes(of: v) { wav.append(contentsOf: $0) } }
        let count = 11025
        wav.append(contentsOf: Array("RIFF".utf8)); put(UInt32(36 + count * 2)); wav.append(contentsOf: Array("WAVEfmt ".utf8))
        put(UInt32(16)); put(UInt16(1)); put(UInt16(1)); put(UInt32(22050)); put(UInt32(44100)); put(UInt16(2)); put(UInt16(16))
        wav.append(contentsOf: Array("data".utf8)); put(UInt32(count * 2))
        for i in 0..<count { put(Int16(12000 * sin(2 * Double.pi * 500 * Double(i) / 22050))) }
        try wav.write(to: url.appendingPathComponent("say.wav"))
        let here = Things(folder: url)
        let bed = sound("note", ["voice": .str("organ"), "pitch": .str("C4"), "for": .num(3), "reverb": .num(0)])
        let voice = sound("file", ["src": .str("say.wav"), "at": .num(1.2), "duck": .bool(true), "gain": .num(-60)])
        let loudVoice = sound("file", ["src": .str("say.wav"), "at": .num(1.2)])
        let plain = try Synth.render([flat, loudVoice], seconds: 2, tempo: 120, here)
        XCTAssertEqual(heard(Array(plain.left[58000..<80000]), near: 500), 500, accuracy: 0.5)
        XCTAssertEqual(DSP.peak(Array(plain.left[0..<57590])), 0); XCTAssertEqual(DSP.peak(Array(plain.left[82000...])), 0)
        // The voice is made very quiet, so that only what it does to the music is measured. It still ducks.
        var ducking = voice
        ducking["gain"] = .num(-20)
        let under = try Synth.render([flat, bed, ducking], seconds: 3, tempo: 120, here)
        let low = Master.part(under.left, 200...320)
        XCTAssertLessThan(vDSPrms(low, 1.35, 1.65), vDSPrms(low, 0.4, 0.8) * 0.5)
        XCTAssertGreaterThan(vDSPrms(low, 2.6, 2.9), vDSPrms(low, 0.4, 0.8) * 0.8)
        let filtered = try render([flat, sound("hat", ["lowpass": .num(500)])], 0.3), open = try render([flat, sound("hat")], 0.3)
        XCTAssertLessThan(DSP.peak(filtered.left), DSP.peak(open.left) * 0.2)
        let faded = try render([flat, sound("note", ["voice": .str("organ"), "for": .num(2), "fadeIn": .num(1), "fadeOut": .num(0.5), "reverb": .num(0)])], 2.5)
        XCTAssertLessThan(vDSPrms(faded.left, 0.05, 0.15), vDSPrms(faded.left, 1.1, 1.3) * 0.3)
        let stopped = try render([flat, bed, sound("tapestop", ["at": .num(1), "for": .num(0.5), "gain": .num(-60)])], 3)
        XCTAssertEqual(DSP.peak(Array(stopped.left[75000..<94000])), 0, accuracy: 0.001)
        XCTAssertGreaterThan(DSP.peak(Array(stopped.left[100000..<120000])), 0.05)
        let echoed = try render([flat, sound("echo", ["time": .num(0.4)]), sound("click", ["echo": .num(1), "reverb": .num(0)])], 1.2)
        XCTAssertGreaterThan(DSP.peak(Array(echoed.left[19000..<20000])), 0.01)
        let roomy = try render([flat, sound("room", ["size": .num(0.9), "wet": .num(1)]), sound("click", ["reverb": .num(1)])], 2)
        XCTAssertGreaterThan(DSP.peak(Array(roomy.left[48000..<60000])), 0.0001)
        XCTAssertLessThan(Master.correlation(Array(roomy.left[4800...]), Array(roomy.right[4800...])), 0.6)
        let panned = try render([flat, sound("kick", ["pan": .num(-1), "reverb": .num(0)])], 0.3)
        XCTAssertEqual(DSP.peak(panned.right), 0, accuracy: 0.001)
    }
    private func vDSPrms(_ a: [Float], _ from: Double, _ to: Double) -> Float {
        let part = a[Int(from * 48000)..<Int(to * 48000)]
        return (part.reduce(0) { $0 + $1 * $1 } / Float(part.count)).squareRoot()
    }

    func testEveryMoodIsInKeyAndEndsWhereAsked() throws {
        for mood in Synth.moods {
            let song = try Synth.compose(sound("music", ["mood": .str(mood), "to": .num(20)]), seconds: 20, tempo: 100)
            var tune = 0, onChord = 0, strong = 0
            for note in song.notes where !["drum"].contains(note.part) {
                guard let c = song.chords.last(where: { $0.at <= note.at + 0.03 }) else { continue }
                let pc = Int(note.midi) % 12
                XCTAssertTrue(c.scale.contains(pc), "\(mood): \(note.voice) \(Synth.pitchNames[pc]) at \(note.at) is outside \(c.name)")
                if note.part == "melody" {
                    tune += 1
                    // No held note a half step from a note of the chord.
                    if !c.tones.contains(pc) { XCTAssertFalse(c.tones.contains { abs((pc - $0 + 18) % 12 - 6) == 1 }, "\(mood): \(Synth.pitchNames[pc]) over \(c.name)") }
                    let inBar = (note.at - c.at) / song.beat
                    if abs(inBar) < 0.05 || abs(inBar - 2) < 0.05 { strong += 1; if c.tones.contains(pc) { onChord += 1 } }
                } else { XCTAssertTrue(c.tones.contains(pc), "\(mood): \(note.part) \(Synth.pitchNames[pc]) over \(c.name)") }
            }
            XCTAssertEqual(onChord, strong, mood)
            XCTAssertGreaterThan(tune, 3, mood)
            XCTAssertEqual(song.chords.last!.root, song.key.tonic, mood)
            XCTAssertEqual(song.silentBy, 20, mood); XCTAssertLessThan(song.hit, 19, mood); XCTAssertGreaterThan(song.hit, 16.5, mood)
            XCTAssertEqual(song.notes.map(\.at).max()!, song.hit, accuracy: 0.1, mood)
            let heard = song.chords.map(\.name).joined(separator: " ")
            let line = song.notes.filter { $0.part == "melody" }.prefix(12).map { Synth.pitchNames[Int($0.midi) % 12] + "\(Int($0.midi) / 12 - 1)" }.joined(separator: " ")
            print("SAY \(mood) \(song.key.minor ? "\(Synth.pitchNames[song.key.tonic])m" : Synth.pitchNames[song.key.tonic]): \(heard) | \(line)")
        }
        let through = try Synth.compose(sound("music", ["mood": .str("calm"), "to": .num(8), "key": .str("F# minor")]), seconds: 12, tempo: 90)
        XCTAssertEqual(through.hit, 8); XCTAssertNil(through.silentBy); XCTAssertEqual(through.key.tonic, 6); XCTAssertTrue(through.key.minor)
        let a = try render([sound("music", ["mood": .str("lofi")])], 6), b = try render([sound("music", ["mood": .str("lofi")])], 6)
        XCTAssertTrue(a.left == b.left && a.right == b.right, "same question, same answer")
        let ring = try render([sound("music", ["mood": .str("upbeat"), "to": .num(5.5)])], 6)
        XCTAssertLessThan(DSP.peak(Array(ring.left[Int(5.9 * 48000)...])), 0.05)
    }

    func testAFilmIsMasteredToLoudnessUnderTheCeiling() throws {
        for (mood, target) in [("upbeat", -14.0), ("calm", -14.0), ("epic", -18.0)] {
            let s = try render([sound("master", ["loudness": .num(target)]), sound("music", ["mood": .str(mood)]), sound("impact", ["at": .num(4)])], 10)
            let lufs = Master.loudness(s.left, s.right), peak = Master.truePeak(s.left, s.right)
            let stereo = Master.correlation(s.left, s.right)
            print("SAY \(mood): \(String(format: "%.2f", lufs)) LUFS, \(String(format: "%.2f", peak)) dBTP, correlation \(String(format: "%.2f", stereo))")
            XCTAssertEqual(lufs, target, accuracy: 0.5, mood)
            XCTAssertLessThanOrEqual(peak, -1.0, mood)
            XCTAssertEqual(Master.clipping(s.left, s.right), 0, mood)
            XCTAssertGreaterThan(stereo, 0.3, mood); XCTAssertLessThan(stereo, 0.99, mood)
            XCTAssertLessThan(abs(Master.offset(s.left, s.right).left), 0.001, mood)
        }
        // A lone small effect keeps its shape instead of being pressed up to the target.
        let lone = try render([sound("click", ["at": .num(0.5)])], 1.5)
        XCTAssertLessThan(Master.loudness(lone.left, lone.right), -20)
        let low = try render([sound("master", ["ceiling": .num(-6)]), sound("kick", ["at": .num(0.5)])], 1.5)
        XCTAssertLessThanOrEqual(Master.truePeak(low.left, low.right), -6)
    }

    func testAMinuteOfFullMusicIsMadeQuickly() throws {
        let start = Date()
        let s = try render([sound("music", ["mood": .str("epic"), "energy": .num(1)])] + (0..<20).map { sound("whoosh", ["at": .num(Double($0) * 3)]) }, 60, tempo: 110)
        let took = Date().timeIntervalSince(start)
        print("SAY 60 s of epic with 20 whooshes took \(String(format: "%.2f", took)) s")
        XCTAssertLessThan(took, 3.5)
        XCTAssertEqual(s.left.count, 2_880_000)
    }

    func testAVoiceIsSpokenOrSaysWhyNot() throws {
        do {
            let s = try render([flat, sound("speak", ["text": .str("Montart can speak."), "at": .num(0.5)])], 4)
            print("SAY speech: works, peak \(DSP.peak(s.left))")
            XCTAssertGreaterThan(DSP.peak(s.left), 0.02)
        } catch let e as EditError { print("SAY speech: \(e.message)") }
    }

    /// Pictures of the sound, to be looked at. Only where there is a folder for them.
    func testDrawPictures() throws {
        guard FileManager.default.fileExists(atPath: "../out") else { return }
        var panels: [(String, (left: [Float], right: [Float]))] = []
        for mood in Synth.moods { panels.append((mood, try render([sound("music", ["mood": .str(mood)])], 16, tempo: 100))) }
        try picture(panels, "../out/moods.jpg", columns: 2)
        panels = []
        for k in ["kick", "snare", "clap", "hat", "crash", "808", "whoosh", "riser", "impact", "boom", "key", "ding", "success", "error", "glitch", "rain", "thunder", "drip", "footsteps", "laser", "coin", "engine", "fire", "wind"] {
            panels.append((k, try render([flat, sound(k, ["at": .num(k == "whoosh" ? 0.6 : k == "riser" ? 1.3 : 0.15), "for": .num(k == "riser" ? 1.2 : 1.3)])], 1.6)))
        }
        try picture(panels, "../out/films.jpg", columns: 4)
        panels = []
        for v in Synth.voices { panels.append((v, try render([flat, sound("note", ["voice": .str(v), "pitch": .str("A3"), "for": .num(1.2)])], 1.6))) }
        try picture(panels, "../out/voices.jpg", columns: 4)
    }

    /// Spectrogram (30 Hz to 16 kHz on a log scale, 70 dB) with the wave under it.
    private func picture(_ panels: [(String, (left: [Float], right: [Float]))], _ path: String, columns: Int) throws {
        let pw = columns == 2 ? 640 : 340, ph = columns == 2 ? 230 : 190, rows = (panels.count + columns - 1) / columns
        let W = pw * columns, H = ph * rows
        var px = [UInt8](repeating: 20, count: W * H * 4)
        for i in stride(from: 3, to: px.count, by: 4) { px[i] = 255 }
        let size = 4096
        let dft = try XCTUnwrap(vDSP_DFT_zop_CreateSetup(nil, vDSP_Length(size), .FORWARD))
        let window = (0..<size).map { Float(0.5 - 0.5 * cos(2 * Double.pi * Double($0) / Double(size))) }
        func set(_ x: Int, _ y: Int, _ r: Double, _ g: Double, _ b: Double) {
            if x < 0 || y < 0 || x >= W || y >= H { return }
            let i = (y * W + x) * 4
            px[i] = UInt8(max(0, min(255, r))); px[i + 1] = UInt8(max(0, min(255, g))); px[i + 2] = UInt8(max(0, min(255, b))); px[i + 3] = 255
        }
        for (p, panel) in panels.enumerated() {
            let x0 = (p % columns) * pw, y0 = (p / columns) * ph
            let mono = zip(panel.1.left, panel.1.right).map { ($0 + $1) / 2 }
            let top = 16, spec = ph - 16 - 44, width = pw - 4
            var im = [Float](repeating: 0, count: size), ro = im, io = im, re = im
            for x in 0..<width {
                let centre = Int(Double(x) / Double(width) * Double(mono.count))
                for i in 0..<size { let k = centre + i - size / 2; re[i] = k >= 0 && k < mono.count ? mono[k] * window[i] : 0; im[i] = 0 }
                vDSP_DFT_Execute(dft, re, im, &ro, &io)
                for y in 0..<spec {
                    let hi = 30 * pow(16000.0 / 30, 1 - Double(y) / Double(spec)), lo = 30 * pow(16000.0 / 30, 1 - Double(y + 1) / Double(spec))
                    let a = max(1, Int(lo / 48000 * Double(size))), b = max(a, Int(hi / 48000 * Double(size)))
                    var m: Float = 0
                    for k in a...min(b, size / 2) { m = max(m, ro[k] * ro[k] + io[k] * io[k]) }
                    let db = 10 * log10(Double(m) / Double(size * size / 16) + 1e-12)
                    let v = max(0, min(1, (db + 72) / 66))
                    set(x0 + x, y0 + top + y, 255 * min(1, v * 1.9), 255 * max(0, v * 1.8 - 0.65), 255 * (v < 0.4 ? v * 1.6 : max(0.1, 1.1 - v * 1.2) + max(0, v - 0.85) * 5))
                }
                let from = Int(Double(x) / Double(width) * Double(mono.count)), to = max(from + 1, Int(Double(x + 1) / Double(width) * Double(mono.count)))
                var peak: Float = 0
                for i in from..<min(to, mono.count) { peak = max(peak, abs(mono[i])) }
                let mid = y0 + top + spec + 22
                for d in 0...max(0, Int(Double(peak) * 20)) { set(x0 + x, mid - d, 130, 200, 160); set(x0 + x, mid + d, 130, 200, 160) }
            }
            // Lines at 100 Hz, 1 kHz and 10 kHz.
            for f in [100.0, 1000, 10000] {
                let y = y0 + top + Int((1 - log(f / 30) / log(16000.0 / 30)) * Double(spec))
                for x in stride(from: 0, to: width, by: 6) { set(x0 + x, y, 120, 120, 130) }
            }
        }
        vDSP_DFT_DestroySetup(dft)
        let space = CGColorSpace(name: CGColorSpace.sRGB)!
        let ctx = try XCTUnwrap(px.withUnsafeMutableBytes { CGContext(data: $0.baseAddress, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) })
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 12, nil)
        for (p, panel) in panels.enumerated() {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: panel.0, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 1, green: 1, blue: 1, alpha: 1)]))
            ctx.textPosition = CGPoint(x: (p % columns) * pw + 4, y: H - (p / columns) * ph - 12)
            CTLineDraw(line, ctx)
        }
        let out = try XCTUnwrap(CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(out, try XCTUnwrap(ctx.makeImage()), [kCGImageDestinationLossyCompressionQuality: 0.72] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(out))
    }
}
