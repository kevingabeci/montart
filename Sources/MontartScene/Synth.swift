// Makes the sound of a film from what its script asks for. No recordings are needed: instruments, drums,
// film sounds and a composer, all worked out from the same numbers every time.
import AVFoundation
import Accelerate
import Foundation
import MontartCore

public enum Synth {
    public static let rate = 48000.0

    static let guide = """
    SOUND. Write at the top of the script: sound.KIND({at: seconds, ...}). beat(n) and bar(n) give seconds from film({tempo}).
    Every sound takes: gain (dB, 0), pan (-1..1), reverb (0..1), echo (0..1), lowpass, highpass (Hz), fadeIn, fadeOut (s), duck (true: music dips under it).
    `at` is where the sound is HEARD: a hit starts there; whoosh, swish and riser PEAK there (anchor:'start' to start there instead).
    MUSIC (compose a whole track; the best choice under a video)
      music({mood, from: 0, to: film length, key, energy: 0..1, seed, melody: true})
        mood: calm | upbeat | epic | dark | lofi | cinematic | playful. key: 'C', 'F#', 'Bb', 'A minor', 'Dm'.
        The last chord strikes on `to` if the film goes on 1 s or more after it, else earlier so it has rung out at `to`.
    NOTES
      note({at, pitch: 'C4' or MIDI number, for: seconds, voice, velocity: 0..1})
      chord({at, name: 'Am7' or pitches: ['C4','E4'], octave: 4, strum: seconds, for, voice})
      arp({at, name or pitches, for, rate: beats per note (0.25), pattern: up|down|updown|random, voice})
      melody({at, notes: 'C4:1 E4:0.5 -:0.5 C4+G4:2', voice})   (lengths in beats, - is a rest)
      pattern({kick: 'x...x...', snare: '....x...', hat: 'x.x.x.x.', bass: '1...5...', from: 0, bars: 4, swing: 0..1, key, voice})
        one character a sixteenth: X accent, x hit, o soft, . rest, | ignored. bass digits are steps of the key, x its root.
      voice: piano epiano pluck bass sub pad strings brass choir organ bell marimba glass lead guitar flute
    DRUMS  kick snare clap hat rim tom crash ride shaker cowbell 808
      {pitch: semitones up or down, or a note like 'A1'; decay: 1 is natural; drive: 0..1; character: punchy|tight|deep|lofi|acoustic; open: true (hat)}
    FILM SOUNDS
      whoosh({at, size: 'small'|'medium'|'big' or 0..1, direction: 'up'|'down'|'left'|'right', from: -1, to: 1 (pan), for})
      swish impact({size: 0..1}) boom riser({for: 2}) downlifter({for}) hit click tick key pop ding success error notification
      camera page glitch({for}) static({for}) wind({for, force}) rain({for, force}) thunder fire({for}) drip bubble({count})
      engine({for, pitch, speed}) footsteps({steps: 4, every: 0.5, surface: 'wood'|'stone'|'grass'}) heartbeat({count, every})
      laser coin zap subdrop tapestop({for}: also stops the music like a tape) vinyl({for}) roomtone({for})
      strike({material: glass|metal|wood|stone|plastic|rubber|cloth, size: 0..1, force: 0..1}): use with sim hits.
    FILES AND VOICE
      file({src, at, from: 0, for, speed: 1, gain, fadeIn, fadeOut, duck: true for a voice})
      speak({text, at, voice: 'en-GB' or a voice identifier, speed: 1})   (music ducks under it)
    BUSES (no `at`)
      master({loudness: -14 (false: leave as mixed), ceiling: -1, reverb: 0..1 (0.5), width: 0..2 (1.15), warmth: 0..1 (0.25)})
      room({size: 0..1 (0.5), wet: 0..1 (0.5)})    echo({beats: 0.75 or time: seconds, feedback: 0.35, wet: 0..1 (0.5)})
    Silence is exact silence: nothing hisses unless asked (vinyl, roomtone).
    Example:
      sound.music({mood: 'upbeat', from: 0, to: 12, key: 'D'});
      sound.whoosh({at: 2, size: 'big', from: -1, to: 1}); sound.impact({at: 4, size: 0.8, duck: true});
    Example:
      sound.music({mood: 'calm', energy: 0.3});
      for (const h of ball.hits) sound.strike({at: h.t, material: 'wood', force: h.force, gain: -6});
    """

    static let voices = ["piano", "epiano", "pluck", "bass", "sub", "pad", "strings", "brass", "choir", "organ", "bell", "marimba", "glass", "lead", "guitar", "flute"]
    static let drums = ["kick", "snare", "clap", "hat", "rim", "tom", "crash", "ride", "shaker", "cowbell", "808"]
    static let films = ["whoosh", "swish", "impact", "boom", "riser", "downlifter", "hit", "click", "tick", "key", "pop", "ding", "success", "error", "notification", "camera", "page", "glitch", "static",
                        "wind", "rain", "thunder", "fire", "drip", "bubble", "engine", "footsteps", "heartbeat", "laser", "coin", "zap", "subdrop", "tapestop", "vinyl", "roomtone", "strike"]
    static let others = ["note", "chord", "arp", "melody", "pattern", "music", "file", "speak", "master", "room", "echo"]

    /// One sound to be placed: where it is heard, how it is mixed, and how to make it.
    struct Cue {
        var at: Double = 0
        var gain: Float = 1, pan: Float = 0
        var music = false
        var room: Float = 0, echo: Float = 0
        var lowpass: Double?, highpass: Double?
        var fadeIn = 0.0, fadeOut = 0.0
        var ducks = false
        /// Film time by which it must have faded away, and how long that takes.
        var end: Double?, endFade = 0.3
        /// A file or spoken words, which may be the whole of a film's sound.
        var recorded = false
        /// Sounds with the same key are made once.
        var key: String?
        /// The sound, and which of its samples falls on `at`.
        var make: () -> (Take, Int) = { (Take([]), 0) }
    }

    struct Plan {
        var cues: [Cue] = []
        var master = Master.Settings()
        var normalise = true
        var roomAmount = 0.5, roomSize = 0.5, roomWet = 0.5
        var echoTime = 0.375, echoFeedback = 0.35, echoWet = 0.5
        var stops: [(at: Double, length: Double, hold: Double)] = []
        var total = 0.0
    }

    /// `notes` are the script's sounds in any order, each {"kind", "at": seconds, ...}. Gives the left and the right side for `seconds`.
    public static func render(_ notes: [JSON], seconds: Double, tempo: Double, _ things: Things) throws -> (left: [Float], right: [Float]) {
        if !seconds.isFinite || seconds > 1200 { throw EditError("sound is made for films of up to 20 minutes") }
        let n = DSP.samples(seconds), tempo = tempo.isFinite ? min(400, max(20, tempo)) : 120
        if notes.isEmpty || n == 0 { return (DSP.silence(n), DSP.silence(n)) }
        let plan = try read(notes, seconds: seconds, tempo: tempo, things)
        return mix(plan, n)
    }

    static func read(_ notes: [JSON], seconds: Double, tempo: Double, _ things: Things) throws -> Plan {
        var plan = Plan()
        plan.echoTime = 45 / tempo
        // The bus settings first, since the sounds lean on them.
        for o in notes {
            switch name(o.words("kind")) {
            case "master":
                if o["loudness"]?.boolValue == false || o.words("loudness") == "off" { plan.normalise = false }
                plan.master.loudness = o.number("loudness", -14, -40 ... -6)
                plan.master.ceiling = o.number("ceiling", -1, -20...0)
                plan.master.width = o.number("width", 1.15, 0...2)
                plan.master.warmth = o.number("warmth", 0.25, 0...1)
                plan.roomAmount = o.number("reverb", 0.5, 0...1)
            case "room":
                plan.roomSize = o.number("size", 0.5, 0...1); plan.roomWet = o.number("wet", 0.5, 0...1)
            case "echo":
                plan.echoTime = o["time"] != nil ? o.number("time", 0.3, 0.02...4) : o.number("beats", 0.75, 0.05...8) * 60 / tempo
                plan.echoFeedback = o.number("feedback", 0.35, 0...0.9); plan.echoWet = o.number("wet", 0.5, 0...1)
            default: break
            }
        }
        for (i, o) in notes.enumerated() {
            try add(o, i, seconds: seconds, tempo: tempo, things, &plan)
            if plan.cues.count > 60_000 || plan.total > 40_000 { throw EditError("too many or too long sounds") }
        }
        return plan
    }

    static func name(_ s: String) -> String {
        let k = String(s.prefix(40)).lowercased().filter { $0 != " " && $0 != "_" && $0 != "-" }
        return ["openhat": "openhat", "water": "drip", "waterdrip": "drip", "eightoheight": "808", "hihat": "hat", "typing": "key", "notify": "notification"][k] ?? k
    }

    static func unknown(_ what: String, _ said: String, _ list: [String]) -> EditError {
        func far(_ a: [Character], _ b: [Character]) -> Int {
            if a.isEmpty || b.isEmpty { return max(a.count, b.count) }
            var row = Array(0...b.count)
            for i in 1...a.count {
                var corner = row[0]
                row[0] = i
                for j in 1...b.count {
                    let next = min(row[j] + 1, row[j - 1] + 1, corner + (a[i - 1] == b[j - 1] ? 0 : 1))
                    corner = row[j]; row[j] = next
                }
            }
            return row[b.count]
        }
        let word = Array(said.prefix(30).lowercased())
        let near = list.enumerated().sorted { (far(word, Array($0.element)), $0.offset) < (far(word, Array($1.element)), $1.offset) }.prefix(3).map(\.element)
        return EditError("there is no \(what) called \(said.prefix(30)); the nearest are \(near.joined(separator: ", "))")
    }

    static func decibels(_ db: Double) -> Float { Float(pow(10, db / 20)) }

    /// What every sound may take, over what its kind would do by itself.
    static func shared(_ o: JSON, _ plan: Plan, room: Double, gain: Double = 0) -> Cue {
        var c = Cue()
        c.at = o.number("at", 0, -600...3600)
        c.gain = decibels(o.number("gain", 0, -80...24) + gain)
        c.pan = Float(o.number("pan", 0, -1...1))
        c.room = Float(o["reverb"]?.double != nil ? o.number("reverb", 0, 0...1) : room * plan.roomAmount * 2)
        c.echo = Float(o.number("echo", 0, 0...1))
        if o["lowpass"]?.double != nil { c.lowpass = o.number("lowpass", 20000, 20...20000) }
        if o["highpass"]?.double != nil { c.highpass = o.number("highpass", 20, 20...20000) }
        c.fadeIn = o.number("fadeIn", 0, 0...600); c.fadeOut = o.number("fadeOut", 0, 0...600)
        c.ducks = o.flag("duck")
        return c
    }

    static func add(_ o: JSON, _ index: Int, seconds: Double, tempo: Double, _ things: Things, _ plan: inout Plan) throws {
        let said = o.words("kind"), kind = name(said), beat = 60 / tempo
        let seed = Int(o.number("seed", Double(index), -1e9...1e9))
        if drums.contains(kind) || kind == "openhat" {
            var c = shared(o, plan, room: ["kick": 0.02, "808": 0.02, "snare": 0.14, "clap": 0.18, "tom": 0.14, "crash": 0.2, "ride": 0.12, "rim": 0.12][kind] ?? 0.08)
            c.music = true
            drum(kind == "openhat" ? "hat" : kind, kind == "openhat" ? o.merging("open", .bool(true)) : o, variant: seed % 4, &c)
            plan.cues.append(c); plan.total += 2
        } else if films.contains(kind) {
            try film(kind, o, seed: seed, seconds: seconds, &plan)
        } else if kind == "note" {
            let voice = try voice(o, "piano")
            let hold = o.number("for", beat, 0.01...600)
            var c = shared(o, plan, room: roomFor(voice))
            c.music = true
            let midi = try pitch(o["pitch"] ?? .num(60))
            tone(voice, midi, hold: hold, velocity: o.number("velocity", 0.8, 0...1), seed: seed % 3, &c)
            plan.cues.append(c); plan.total += hold + 2
        } else if kind == "chord" || kind == "arp" {
            let voice = try voice(o, kind == "arp" ? "pluck" : "piano")
            var midis = try (o["pitches"]?.array ?? []).prefix(12).map { try pitch($0) }
            if midis.isEmpty { midis = try chordNotes(o.words("name", "C"), octave: Int(o.number("octave", 4, 0...8))) }
            var c = shared(o, plan, room: roomFor(voice))
            c.music = true
            let at = c.at, velocity = o.number("velocity", 0.75, 0...1)
            if kind == "chord" {
                let hold = o.number("for", beat * 4, 0.01...600), strum = o.number("strum", 0, 0...1)
                c.gain *= decibels(-3 * log2(Double(max(1, midis.count))))
                for (j, m) in midis.enumerated() {
                    var d = c
                    d.at = at + strum * Double(j)
                    tone(voice, m, hold: hold, velocity: velocity, seed: j % 3, &d)
                    plan.cues.append(d); plan.total += hold + 2
                }
            } else {
                let step = o.number("rate", 0.25, 0.0625...8) * beat, length = o.number("for", beat * 4, 0.01...600)
                let way = o.words("pattern", "up")
                var order = midis.sorted()
                if way == "down" { order.reverse() } else if way == "updown" && order.count > 2 { order += order.dropFirst().dropLast().reversed() }
                var dice = Dice("arp", seed)
                var i = 0
                while Double(i) * step < length - 1e-6 && i < 4000 {
                    var d = c
                    d.at = at + Double(i) * step
                    tone(voice, way == "random" ? dice.pick(order) : order[i % order.count], hold: step * 0.95, velocity: velocity * (i % 4 == 0 ? 1 : 0.82), seed: i % 3, &d)
                    plan.cues.append(d); plan.total += step + 1
                    i += 1
                }
            }
        } else if kind == "melody" {
            let voice = try voice(o, "piano")
            var c = shared(o, plan, room: roomFor(voice))
            c.music = true
            var t = c.at
            let parts = o.words("notes").prefix(20000).split(whereSeparator: { " \n\t|,".contains($0) }).prefix(2000)
            for (i, p) in parts.enumerated() {
                let two = p.split(separator: ":", maxSplits: 1)
                if two.isEmpty { continue }
                let beats = two.count > 1 ? min(64, max(0.0625, Double(two[1]) ?? 1)) : 1
                if two[0] != "-" && two[0].lowercased() != "r" {
                    for s in two[0].split(separator: "+").prefix(8) {
                        var d = c
                        d.at = t
                        tone(voice, try pitch(.str(String(s))), hold: beats * beat * 0.97, velocity: o.number("velocity", 0.8, 0...1) * (i % 2 == 0 ? 1 : 0.92), seed: i % 3, &d)
                        plan.cues.append(d); plan.total += beats * beat + 1
                    }
                }
                t += beats * beat
            }
        } else if kind == "pattern" {
            try pattern(o, tempo: tempo, &plan)
        } else if kind == "music" {
            let song = try compose(o, seconds: seconds, tempo: tempo)
            let base = shared(o, plan, room: 0)
            for (i, note) in song.notes.enumerated() {
                var c = base
                c.at = note.at; c.music = true
                c.pan = max(-1, min(1, base.pan + Float(note.pan)))
                c.gain = base.gain * decibels(note.gain)
                if o["reverb"]?.double == nil { c.room = Float(note.room * plan.roomAmount * 2) }
                c.end = song.silentBy; c.endFade = song.endFade
                if drums.contains(note.voice) || note.voice == "openhat" {
                    drum(note.voice == "openhat" ? "hat" : note.voice, note.options, variant: i % 4, &c, velocity: note.velocity)
                } else if note.voice == "riser" {
                    let length = note.hold
                    c.key = "riser \(DSP.samples(length))"
                    c.make = { riser(length, seed: 5) }
                } else {
                    tone(note.voice, note.midi, hold: note.hold, velocity: note.velocity, seed: i % 3, &c)
                }
                plan.cues.append(c); plan.total += note.hold
            }
        } else if kind == "file" || kind == "speak" {
            var c = shared(o, plan, room: 0)
            if kind == "speak" { c.ducks = o.flag("duck", true) }
            let take = try kind == "file" ? load(o, things) : speak(o)
            if o["fadeIn"] == nil { c.fadeIn = 0.003 }
            if o["fadeOut"] == nil { c.fadeOut = 0.008 }
            c.make = { (take, 0) }
            c.recorded = true
            plan.cues.append(c); plan.total += Double(take.count) / rate
        } else if !["master", "room", "echo"].contains(kind) {
            throw unknown("sound", said, drums + films + others)
        }
    }

    // Notes -----------------------------------------------------------------------------------------------

    static func voice(_ o: JSON, _ usual: String) throws -> String {
        let v = o.words("voice", usual)
        if !voices.contains(v) { throw unknown("voice", v, voices) }
        return v
    }
    static func roomFor(_ voice: String) -> Double {
        ["piano": 0.16, "epiano": 0.16, "pluck": 0.2, "bass": 0.02, "sub": 0, "pad": 0.3, "strings": 0.3, "brass": 0.22, "choir": 0.4, "organ": 0.2, "bell": 0.35, "marimba": 0.18, "glass": 0.4, "lead": 0.18, "guitar": 0.16, "flute": 0.28][voice] ?? 0.15
    }

    static let letters: [Character: Int] = ["c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11]
    static let pitchNames = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
    /// The pitch class at the start of a name and what comes after it.
    static func root(_ s: Substring) -> (Int, Substring)? {
        guard let f = s.first, var p = letters[Character(f.lowercased())] else { return nil }
        var rest = s.dropFirst()
        while let c = rest.first, c == "#" || c == "b" { p += c == "#" ? 1 : -1; rest = rest.dropFirst() }
        return ((p % 12 + 12) % 12, rest)
    }
    /// 'C4' is 60. A number is a MIDI note.
    static func pitch(_ v: JSON) throws -> Double {
        if let n = v.double, n.isFinite { return min(127, max(0, n)) }
        let s = Substring((v.string ?? "").prefix(8))
        if let f = s.first, let base = letters[Character(f.lowercased())] {
            var p = base, rest = s.dropFirst()
            while let c = rest.first, c == "#" || c == "b" { p += c == "#" ? 1 : -1; rest = rest.dropFirst() }
            if let octave = rest.isEmpty ? 4 : Int(rest), (-1...9).contains(octave) { return Double(min(127, max(0, (octave + 1) * 12 + p))) }
        }
        throw EditError("\(s) is not a note; write one like C4, F#3 or Bb2")
    }
    static func frequency(_ midi: Double) -> Double { 440 * pow(2, (midi - 69) / 12) }

    static let chordShapes: [String: [Int]] = ["": [0, 4, 7], "maj": [0, 4, 7], "m": [0, 3, 7], "min": [0, 3, 7], "7": [0, 4, 7, 10], "maj7": [0, 4, 7, 11], "m7": [0, 3, 7, 10], "dim": [0, 3, 6], "aug": [0, 4, 8],
        "sus2": [0, 2, 7], "sus4": [0, 5, 7], "6": [0, 4, 7, 9], "add9": [0, 4, 7, 14], "9": [0, 4, 7, 10, 14], "m9": [0, 3, 7, 10, 14], "maj9": [0, 4, 7, 11, 14], "5": [0, 7, 12]]
    static func chordNotes(_ name: String, octave: Int) throws -> [Double] {
        guard let (p, rest) = root(Substring(name.prefix(12))), let shape = chordShapes[String(rest)] else { throw unknown("chord", name, ["C", "Am", "G7", "Fmaj7", "Dm7", "Bdim", "Csus4", "Cadd9", "Am9"]) }
        return shape.map { Double(min(127, (octave + 1) * 12 + p + $0)) }
    }

    static let tables: [(harmonics: Int, saw: Wave, square: Wave)] = [2, 4, 8, 16, 32, 64, 128].map { h in
        let size = 4096
        var saw = DSP.silence(size + 1), square = DSP.silence(size + 1)
        for k in 1...h {
            // The top harmonics are eased in, which keeps the edge from ringing.
            let ease = Float(0.5 + 0.5 * cos(Double.pi * Double(k - 1) / Double(h + 1)))
            let w = DSP.sine(turns: (0...size).map { Double($0 * k) / Double(size) })
            DSP.add(w, into: &saw, at: 0, gain: ease / Float(k))
            if k % 2 == 1 { DSP.add(w, into: &square, at: 0, gain: ease / Float(k)) }
        }
        return (h, saw, square)
    }
    /// A sawtooth or square without aliasing, at the phases given in turns.
    static func table(_ turns: [Double], _ f: Double, square: Bool = false, bright: Double = 14000) -> Wave {
        let n = turns.count
        if n == 0 { return [] }
        let most = max(2, Int(min(16000, bright) / max(1, f)))
        let t = tables.last { $0.harmonics <= most } ?? tables[0]
        var whole = [Double](repeating: 0, count: n), at = DSP.silence(n), out = DSP.silence(n)
        vDSP_vfracD(turns, 1, &whole, 1, vDSP_Length(n))
        var size = 4096.0
        vDSP_vsmulD(whole, 1, &size, &whole, 1, vDSP_Length(n))
        vDSP_vdpsp(whole, 1, &at, 1, vDSP_Length(n))
        var low: Float = 0, high: Float = 4095.999
        at.withUnsafeMutableBufferPointer { p in vDSP_vclip(p.baseAddress!, 1, &low, &high, p.baseAddress!, 1, vDSP_Length(n)) }
        vDSP_vlint(square ? t.square : t.saw, at, 1, &out, 1, vDSP_Length(n), vDSP_Length(4097))
        return out
    }
    /// Lets the pitch of a tone waver, `cents` each way, coming in after `after` seconds.
    static func vibrato(_ turns: inout [Double], _ f: Double, cents: Double, speed: Double, after: Double, phase: Double = 0) {
        let n = turns.count, depth = f * (pow(2, cents / 1200) - 1) / (2 * Double.pi * speed)
        let wave = DSP.sine(n, speed, phase), grow = DSP.line([(after, 0), (after + 0.5, 1)], n)
        turns.withUnsafeMutableBufferPointer { t in wave.withUnsafeBufferPointer { w in grow.withUnsafeBufferPointer { g in
            for i in 0..<n { t[i] += depth * Double(w[i] * g[i]) }
        } } }
    }

    /// A sum of sines: pitch over the note's, loudness, how fast it dies (per second), and how long it takes to speak.
    static func partials(_ n: Int, _ f: Double, _ list: [(Double, Double, Double, Double)], into out: inout Wave, seed: Int = 0) {
        for (k, p) in list.enumerated() {
            let (ratio, amp, die, attack) = p
            if f * ratio > 19000 || amp < 0.002 { continue }
            let length = die > 0.01 ? min(n, DSP.samples(9 / die)) : n
            var w = DSP.sine(length, f * ratio, k == 0 ? 0 : Double((k * 37 + seed * 11) % 17) / 17)
            if die > 0.01 { DSP.times(&w, DSP.decay(length, 1 / die)) }
            if attack > 0 { DSP.rise(&w, attack) }
            DSP.add(w, into: &out, at: 0, gain: Float(amp))
        }
    }

    /// One note of an instrument, held for `hold` seconds and then left to ring as it would.
    static func tone(_ voice: String, _ midi: Double, hold: Double, velocity: Double, seed: Int, _ c: inout Cue) {
        let vel = min(1, max(0, velocity)), hold = min(600, max(0.01, hold))
        c.gain *= Float(pow(vel, 1.4))
        c.key = "\(voice) \(midi) \(DSP.samples(hold)) \(Int(vel * 10)) \(seed)"
        c.make = { (note(voice, frequency(midi), hold: hold, velocity: vel, seed: seed), 0) }
    }

    static func note(_ voice: String, _ f: Double, hold: Double, velocity v: Double, seed: Int) -> Take {
        // How long it rings on after being let go, and its loudest point.
        let shape: [String: (Double, Float)] = ["piano": (0.25, 0.34), "epiano": (0.3, 0.3), "pluck": (0.2, 0.3), "guitar": (0.25, 0.32), "bass": (0.08, 0.42), "sub": (0.1, 0.4), "pad": (1.0, 0.16),
            "strings": (0.45, 0.2), "brass": (0.18, 0.24), "choir": (0.6, 0.2), "organ": (0.06, 0.2), "bell": (1.8, 0.24), "marimba": (0.4, 0.34), "glass": (1.6, 0.22), "lead": (0.14, 0.2), "flute": (0.14, 0.24)]
        let (release, loud) = shape[voice] ?? (0.2, 0.25)
        let h = DSP.samples(hold)
        var n = h + DSP.samples(release * 2.6)
        // Struck things die by themselves.
        if voice == "marimba" { n = min(n, DSP.samples(1.6)) }
        var out = DSP.silence(n), other: Wave = []
        let high = max(0.6, (f / 261.6).squareRoot())
        switch voice {
        case "piano":
            let stiff = 0.00025
            var list: [(Double, Double, Double, Double)] = []
            for k in 1...16 {
                let d = Double(k)
                let ratio = d * ((1 + stiff * d * d) / (1 + stiff)).squareRoot()
                let amp = (k == 1 ? 1 : pow(d, -1.35) * (0.45 + 0.75 * v)) * (0.25 + 0.75 * abs(sin(d * 0.39 * Double.pi)))
                list.append((ratio, amp, (0.55 + 0.28 * d) * high, 0.0012))
            }
            // Two strings a hair apart, which gives the slow shimmer.
            partials(n, f * 1.00025, list.map { ($0.0, $0.1 * 0.55, $0.2, $0.3) }, into: &out, seed: seed)
            partials(n, f * 0.99975, list.map { ($0.0, $0.1 * 0.45, $0.2 * 0.75, $0.3) }, into: &out, seed: seed)
            var knock = DSP.filter(DSP.noise(min(n, DSP.samples(0.04)), seed + 11), .low, 900 + 2200 * v)
            DSP.times(&knock, DSP.decay(knock.count, 0.007)); DSP.rise(&knock, 0.0008)
            DSP.add(knock, into: &out, at: 0, gain: Float(0.14 * v))
        case "epiano":
            var turns = DSP.turns(n, f)
            let bend = DSP.sine(n, f)
            let index = vDSP.add(Float(0.05 + 0.02 * v), vDSP.multiply(Float(0.22 * v), DSP.decay(n, 0.45)))
            for i in 0..<n { turns[i] += Double(bend[i] * index[i]) }
            out = DSP.sine(turns: turns)
            DSP.times(&out, DSP.decay(n, 1.6 / high))
            partials(n, f, [(2, 0.12, 3.5, 0.002), (7.02, 0.07 * v, 22, 0.001)], into: &out)
            DSP.rise(&out, 0.0015)
            let sway = DSP.sine(n, 4.3, Double(seed) / 3)
            other = out
            DSP.times(&out, vDSP.add(1, vDSP.multiply(0.14, sway)))
            DSP.times(&other, vDSP.add(1, vDSP.multiply(-0.14, sway)))
        case "pluck", "guitar":
            let soft = voice == "guitar"
            let count = soft ? 20 : 14
            var list: [(Double, Double, Double, Double)] = []
            for k in 1...count {
                let d = Double(k), where_ = soft ? 0.13 : 0.22
                let amp = (0.2 + abs(sin(d * where_ * Double.pi))) / pow(d, soft ? 1.15 : 1.25) * (k == 1 ? 1 : 0.5 + 0.6 * v)
                list.append((d * (1 + 0.00006 * d * d), amp, ((soft ? 0.9 : 2.2) + (soft ? 0.45 : 0.9) * d) * high, 0.0008))
            }
            partials(n, f, list, into: &out, seed: seed)
            var pick = DSP.filter(DSP.noise(min(n, DSP.samples(0.02)), seed + 3), .band, soft ? 2800 : 3600, 0.8)
            DSP.times(&pick, DSP.decay(pick.count, 0.003)); DSP.rise(&pick, 0.0005)
            DSP.add(pick, into: &out, at: 0, gain: Float(0.25 * v))
            if soft { out = DSP.filter(DSP.filter(out, .peaking(4), 110, 2), .peaking(3), 230, 2) }
        case "bass":
            var list: [(Double, Double, Double, Double)] = [(1, 1, 0.5, 0.004)]
            for k in 2...10 { let d = Double(k); list.append((d, pow(d, -1.2) * (0.5 + 0.7 * v), 1.5 + d * 1.1, 0.002)) }
            partials(n, f, list, into: &out)
            DSP.drive(&out, 0.18)
        case "sub":
            partials(n, f, [(1, 1, 0.25, 0.01), (2, 0.07, 0.8, 0.01), (3, 0.03, 1.2, 0.01)], into: &out)
        case "pad", "strings":
            let strings = voice == "strings"
            let spread: [Double] = strings ? [-9, -4, 0, 4, 9] : [-7, 0, 7]
            other = DSP.silence(n)
            for (k, cents) in spread.enumerated() {
                let own = f * pow(2, cents / 1200)
                var turns = DSP.turns(n, own, Double((k * 5 + seed * 3) % 11) / 11)
                if strings { vibrato(&turns, own, cents: 9, speed: 4.8 + Double(k) * 0.23, after: 0.15, phase: Double(k) / 4) }
                let w = table(turns, own, bright: strings ? 9000 : 6000)
                // The one in tune is the loudest and the others lean evenly to the two sides, so the pitch stays clear.
                let outer = abs(cents) > (strings ? 5 : 1), sharp = cents > 0
                let l: Float = cents == 0 ? 2.4 : strings ? (outer ? 0.7 : 0.2) : sharp ? 0.45 : 0.9
                let r: Float = cents == 0 ? 2.4 : strings ? (outer ? 0.2 : 0.7) : sharp ? 0.9 : 0.45
                DSP.add(w, into: &out, at: 0, gain: l); DSP.add(w, into: &other, at: 0, gain: r)
            }
            let top = strings ? min(7000, max(1600, f * 6) * (0.6 + 0.6 * v)) : min(4200, max(700, f * 4) * (0.6 + 0.7 * v))
            out = DSP.filter(out, .low, top, 0.6); other = DSP.filter(other, .low, top, 0.6)
            let attack = min(strings ? 0.18 : 0.6, max(0.02, hold * 0.4))
            DSP.rise(&out, attack); DSP.rise(&other, attack)
        case "brass":
            var list: [(Double, Double, Double, Double)] = []
            for k in 1...18 {
                let d = Double(k)
                // The top comes in after the bottom, which is what makes brass blare.
                list.append((d, pow(d, -0.75) * exp(-d * d * f * f / (3200.0 * 3200.0 * (0.4 + v))), 0.05, 0.02 + 0.009 * d * (1.2 - v)))
            }
            partials(n, f * 1.0007, list, into: &out, seed: seed)
            other = DSP.silence(n)
            partials(n, f * 0.9993, list, into: &other, seed: seed + 1)
            let both = out
            DSP.add(other, into: &out, at: 0, gain: 0.6); DSP.add(both, into: &other, at: 0, gain: 0.6)
        case "choir":
            other = DSP.silence(n)
            var turns = DSP.turns(1, f)
            for (k, cents) in [-9.0, 0, 9].enumerated() {
                let own = f * pow(2, cents / 1200)
                turns = DSP.turns(n, own, Double(k) / 3)
                vibrato(&turns, own, cents: 14, speed: 5.1 + Double(k) * 0.3, after: 0.1, phase: Double(k) / 3)
                var one = DSP.silence(n)
                for h in 1...24 {
                    let at = Double(h) * own
                    if at > 9000 { break }
                    func form(_ centre: Double, _ width: Double) -> Double { exp(-pow((at - centre) / width, 2)) }
                    let amp = (form(750, 180) + 0.6 * form(1150, 200) + 0.25 * form(2900, 300) + (h == 1 ? 0.7 : 0.06)) / Double(h).squareRoot()
                    DSP.add(DSP.sine(turns: vDSP.multiply(Double(h), turns)), into: &one, at: 0, gain: Float(amp))
                }
                DSP.add(one, into: &out, at: 0, gain: [0.7, 1.0, 0.25][k])
                DSP.add(one, into: &other, at: 0, gain: [0.25, 1.0, 0.7][k])
            }
            let attack = min(0.35, hold * 0.4)
            DSP.rise(&out, attack); DSP.rise(&other, attack)
        case "organ":
            partials(n, f, [(0.5, 0.35, 0, 0.006), (1, 1, 0, 0.006), (1.5, 0.3, 0, 0.006), (2, 0.5, 0, 0.006), (3, 0.22, 0, 0.006), (4, 0.18, 0, 0.006), (6, 0.09, 0, 0.006), (8, 0.05, 0, 0.006)], into: &out)
            other = out
            let turn = DSP.sine(n, 6.2)
            DSP.times(&out, vDSP.add(1, vDSP.multiply(0.09, turn)))
            DSP.times(&other, vDSP.add(1, vDSP.multiply(-0.09, turn)))
        case "bell":
            partials(n, f, [(1, 1, 1.1, 0.001), (1.0015, 0.5, 1.3, 0.001), (0.5, 0.18, 0.8, 0.004), (2.0, 0.35, 1.8, 0.001), (2.76, 0.4, 2.6, 0.001), (5.4, 0.22, 5, 0.001), (8.93, 0.12, 9, 0.001)], into: &out, seed: seed)
        case "marimba":
            partials(n, f, [(1, 1, 5 * high, 0.0015), (3.93, 0.3, 18, 0.001), (9.2, 0.1, 45, 0.0008)], into: &out)
        case "glass":
            partials(n, f, [(1, 1, 1.0, 0.004), (1.002, 0.5, 1.1, 0.004), (2.32, 0.4, 1.8, 0.003), (4.25, 0.22, 3, 0.002), (6.63, 0.1, 5, 0.002)], into: &out, seed: seed)
        case "lead":
            var turns = DSP.turns(n, f)
            vibrato(&turns, f, cents: 14, speed: 5.4, after: 0.25)
            out = table(turns, f, bright: 9000)
            DSP.add(table(turns, f, square: true, bright: 9000), into: &out, at: 0, gain: 0.7)
            out = DSP.filter(out, .low, min(8000, 1400 + 4000 * v + f * 2), 1.0)
            DSP.rise(&out, 0.008)
        default:  // flute
            var turns = DSP.turns(n, f)
            vibrato(&turns, f, cents: 12, speed: 5.2, after: 0.2)
            out = DSP.sine(turns: turns)
            DSP.add(DSP.sine(turns: vDSP.multiply(2.0, turns)), into: &out, at: 0, gain: Float(0.18 + 0.12 * v))
            DSP.add(DSP.sine(turns: vDSP.multiply(3.0, turns)), into: &out, at: 0, gain: 0.06)
            var breath = DSP.filter(DSP.noise(n, seed + 7), .band, min(12000, f * 2), 2.5)
            DSP.times(&breath, DSP.line([(0, 1.6), (0.12, 0.7)], n))
            DSP.add(breath, into: &out, at: 0, gain: 0.12)
            DSP.rise(&out, min(0.06, hold * 0.4))
        }
        var take = Take(out, other)
        // Let go: the ringing dies away from the end of the hold.
        if n > h {
            let tail = DSP.decay(n - h, release / 3.2)
            take.each { w in for i in h..<n { w[i] *= tail[i - h] } }
        }
        take.each { DSP.fall(&$0, 0.008) }
        DSP.level(&take, loud)
        return take
    }

    // Drums -----------------------------------------------------------------------------------------------

    static func drum(_ kind: String, _ o: JSON, variant: Int, _ c: inout Cue, velocity: Double? = nil) {
        let vel = velocity ?? o.number("velocity", 1, 0...1)
        c.gain *= Float(pow(vel, 1.4))
        var semis = o.number("pitch", 0, -48...48), absolute: Double?
        if let s = o["pitch"]?.string, let m = try? pitch(.str(s)) { absolute = frequency(m); semis = 0 }
        let long = o.number("decay", 1, 0.05...8), drive = o.number("drive", -1, 0...1)
        let character = o.words("character", "punchy"), open = o.flag("open")
        c.key = "\(kind) \(semis) \(absolute ?? 0) \(long) \(drive) \(character) \(open) \(variant)"
        c.make = { (hit(kind, semis: semis, absolute: absolute, long: long, drive: drive, character: character, open: open, seed: variant), 0) }
    }

    /// Noise through a filter, dying over `tau`.
    static func burst(_ length: Double, _ curve: DSP.Curve, _ f: Double, q: Double = 0.7071, tau: Double, seed: Int, attack: Double = 0.0004) -> Wave {
        var w = DSP.filter(DSP.noise(DSP.samples(length), seed), curve, f, q)
        DSP.times(&w, DSP.decay(w.count, tau)); DSP.rise(&w, attack)
        return w
    }
    /// A tone that slides from `f0` to `f1` and dies over `tau`.
    static func thump(_ length: Double, _ f0: Double, _ f1: Double, slide: Double, tau: Double, attack: Double = 0.0004) -> Wave {
        let n = DSP.samples(length)
        var w = DSP.sine(turns: DSP.slide(n, f0, f1, slide))
        DSP.times(&w, DSP.decay(n, tau)); DSP.rise(&w, attack)
        return w
    }
    /// The clang of struck metal: square waves at pitches that do not fit together.
    static func metal(_ n: Int, _ ratio: Double) -> Wave {
        var w = DSP.silence(n)
        for (k, f) in [205.3, 304.4, 369.6, 522.7, 540.0, 800.0].enumerated() {
            DSP.add(table(DSP.turns(n, f * ratio, Double(k) / 7), f * ratio, square: true, bright: 16000), into: &w, at: 0, gain: 0.2)
        }
        return w
    }

    static func hit(_ kind: String, semis: Double, absolute: Double?, long: Double, drive: Double, character: String, open: Bool, seed: Int) -> Take {
        let up = pow(2, semis / 12)
        let tight = character == "tight", deep = character == "deep", lofi = character == "lofi", live = character == "acoustic"
        let short = long * (tight ? 0.55 : deep ? 1.5 : 1)
        var w: Wave, right: Wave = [], loud: Float = 0.6, push = 0.0
        switch kind {
        case "kick":
            let f = (absolute ?? (deep ? 43 : live ? 60 : tight ? 55 : 49)) * up, tau = 0.13 * short
            w = thump(min(3, tau * 6), f * (tight ? 5 : 3.6), f, slide: live ? 0.018 : 0.028, tau: tau)
            DSP.add(burst(0.02, .high, 1400, tau: 0.0025, seed: seed, attack: 0.0002), into: &w, at: 0, gain: live ? 0.35 : 0.18)
            if live { DSP.add(thump(0.2, f * 2.6, f * 1.7, slide: 0.02, tau: 0.04), into: &w, at: 0, gain: 0.3) }
            loud = 0.8; push = 0.22
        case "808":
            let f = (absolute ?? 55) * up, tau = 0.45 * long
            w = thump(min(8, tau * 5), f * 2.4, f, slide: 0.016, tau: tau)
            DSP.add(burst(0.01, .high, 2000, tau: 0.0015, seed: seed, attack: 0.0002), into: &w, at: 0, gain: 0.1)
            loud = 0.75; push = 0.3
        case "snare":
            let f = (absolute ?? (deep ? 150 : tight ? 210 : 185)) * up
            w = thump(0.5 * max(1, short), f * 1.35, f, slide: 0.012, tau: 0.055 * short)
            DSP.add(thump(0.2, f * 2.1, f * 1.78, slide: 0.01, tau: 0.03 * short), into: &w, at: 0, gain: 0.55)
            var rattle = burst(0.5 * max(1, short), .high, live ? 1100 : 1700, tau: (live ? 0.14 : 0.095) * short, seed: seed + 21)
            rattle = DSP.filter(DSP.filter(rattle, .peaking(5), 4800, 1), .low, live ? 9000 : 12000)
            DSP.add(rattle, into: &w, at: 0, gain: 0.85)
            loud = 0.55; push = 0.15
        case "clap":
            let n = DSP.samples(0.45 * max(1, short))
            var env = DSP.silence(n)
            for (k, t) in [0.0, 0.010, 0.021].enumerated() {
                DSP.add(DSP.decay(DSP.samples(0.0095), 0.0035), into: &env, at: DSP.samples(t), gain: k == 0 ? 0.9 : 0.75)
            }
            DSP.add(DSP.decay(env.count, 0.075 * short), into: &env, at: DSP.samples(0.030), gain: 0.8)
            // Many hands: each side has its own noise.
            let hands = (0..<2).map { k in
                var noise = DSP.filter(DSP.filter(DSP.noise(n, seed + 31 + k * 101), .band, 1250 * up, 1.1), .high, 700)
                DSP.times(&noise, env); DSP.rise(&noise, 0.0003)
                return noise
            }
            w = hands[0]; right = hands[1]; loud = 0.5
        case "hat":
            let tau = (open ? 0.13 : 0.028) * long
            let n = DSP.samples(min(3, tau * 8))
            w = metal(n, 5.4 * up)
            DSP.add(DSP.noise(n, seed + 41), into: &w, at: 0, gain: 0.55)
            w = DSP.filter(DSP.filter(w, .high, lofi ? 4500 : 7200), .high, lofi ? 4500 : 6500)
            DSP.times(&w, DSP.decay(n, tau)); DSP.rise(&w, 0.0004)
            loud = open ? 0.3 : 0.26
        case "rim":
            w = thump(0.12, 1800 * up, 1720 * up, slide: 0.01, tau: 0.011 * long, attack: 0.0002)
            DSP.add(thump(0.1, 520 * up, 480 * up, slide: 0.01, tau: 0.016 * long), into: &w, at: 0, gain: 0.7)
            DSP.add(burst(0.02, .band, 3500, tau: 0.002, seed: seed, attack: 0.0002), into: &w, at: 0, gain: 0.9)
            loud = 0.4
        case "tom":
            let f = (absolute ?? 110) * up
            w = thump(1.4 * long, f * 1.6, f, slide: 0.035, tau: 0.2 * short)
            DSP.add(thump(0.5, f * 2.3, f * 1.59, slide: 0.03, tau: 0.07 * short), into: &w, at: 0, gain: 0.3)
            DSP.add(burst(0.09, .band, f * 6, q: 0.8, tau: 0.02, seed: seed + 5), into: &w, at: 0, gain: 0.45)
            loud = 0.65; push = 0.12
        case "crash", "ride":
            let ride = kind == "ride"
            let tau = (ride ? 0.55 : 0.6) * long
            let n = DSP.samples(min(6, tau * 4.5))
            func side(_ k: Int) -> Wave {
                var w = metal(n, (ride ? 6.1 : 4.3) * up * (1 + Double(k) * 0.013))
                DSP.scale(&w, ride ? 0.35 : 0.8)
                DSP.add(DSP.noise(n, seed + 51 + k * 7), into: &w, at: 0, gain: ride ? 0.22 : 0.8)
                w = DSP.filter(DSP.filter(w, .high, ride ? 5000 : 3200), .low, 13000)
                DSP.times(&w, DSP.decay(n, tau))
                if ride {
                    DSP.scale(&w, 0.7)
                    partials(n, 440 * up, [(1, 0.12, 2.6 / long, 0.0006), (1.51, 0.2, 2.2 / long, 0.0006), (2.63, 0.16, 3 / long, 0.0006), (3.9, 0.1, 4 / long, 0.0006)], into: &w, seed: k)
                }
                DSP.rise(&w, ride ? 0.0006 : 0.0015); DSP.fall(&w, 0.25)
                return w
            }
            w = side(0); right = side(1); loud = ride ? 0.22 : 0.34
        case "shaker":
            w = DSP.filter(DSP.noise(DSP.samples(0.16 * long), seed + 61), .band, 6800 * up, 1.4)
            DSP.times(&w, DSP.line([(0, 0), (0.0015, 0.5), (0.018 * long, 1), (0.05 * long, 0.35), (0.14 * long, 0)], w.count))
            loud = 0.2
        default:  // cowbell
            let n = DSP.samples(0.6 * long)
            w = table(DSP.turns(n, 540 * up), 540 * up, square: true, bright: 9000)
            DSP.add(table(DSP.turns(n, 800 * up), 800 * up, square: true, bright: 9000), into: &w, at: 0, gain: 0.9)
            w = DSP.filter(w, .band, 850 * up, 1.5)
            DSP.times(&w, DSP.line([(0, 1), (0.02, 0.45), (0.1, 0.25), (0.6 * long, 0)], n)); DSP.rise(&w, 0.0004)
            loud = 0.3
        }
        var take = Take(w, right)
        let grit = drive >= 0 ? drive : push + (lofi ? 0.3 : 0)
        DSP.level(&take, 1)
        take.each { DSP.drive(&$0, grit) }
        if lofi { take.each { $0 = DSP.filter(DSP.filter($0, .low, 4200), .high, 60) } }
        take.each { DSP.fall(&$0, 0.01) }
        DSP.level(&take, loud)
        return take
    }

    // Patterns --------------------------------------------------------------------------------------------

    static func pattern(_ o: JSON, tempo: Double, _ plan: inout Plan) throws {
        let beat = 60 / tempo, step = beat / 4
        let start = o.number("from", o.number("at", 0, 0...3600), 0...3600), swing = o.number("swing", 0, 0...1)
        let key = try keyOf(o.words("key", "C"), minor: false)
        var rows: [(String, [Character])] = []
        for p in o.pairs ?? [] {
            let row = name(p.k)
            guard row == "bass" || row == "openhat" || drums.contains(row), let s = p.v.string else {
                if ["kind", "at", "from", "bars", "swing", "key", "voice", "gain", "pan", "reverb", "echo", "lowpass", "highpass", "fadein", "fadeout", "duck", "seed", "velocity", "octave"].contains(row) { continue }
                throw unknown("pattern row", p.k, drums + ["openhat", "bass"])
            }
            rows.append((row, Array(s.prefix(1024).filter { $0 != " " && $0 != "|" })))
        }
        let longest = rows.map(\.1.count).max() ?? 0
        if longest == 0 { return }
        let steps = o["bars"] != nil ? Int(o.number("bars", 1, 0.25...512) * 16) : longest
        let scale = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]
        let low = (Int(o.number("octave", 2, 0...6)) + 1) * 12 + key.tonic
        let voice = try voice(o, "bass")
        var base = shared(o, plan, room: 0.08)
        base.music = true
        for (row, marks) in rows where !marks.isEmpty {
            for i in 0..<steps {
                let m = marks[i % marks.count]
                if m == "." || m == "-" { continue }
                var c = base
                c.at = start + Double(i) * step + (i % 2 == 1 ? swing * step / 3 : 0)
                c.room = row == "snare" || row == "clap" ? base.room * 1.8 : row == "kick" || row == "bass" || row == "808" ? 0 : base.room
                let vel = m == "X" ? 1.0 : m == "o" ? 0.45 : 0.82
                if row == "bass" {
                    let degree = Int(String(m)) ?? 1
                    let midi = low + scale[max(0, degree - 1) % 7] + 12 * (max(0, degree - 1) / 7)
                    var held = 1
                    while held < 8 && i + held < steps && marks[(i + held) % marks.count] == "." { held += 1 }
                    tone(voice, Double(midi), hold: Double(held) * step * 0.92, velocity: vel, seed: 0, &c)
                } else {
                    drum(row == "openhat" ? "hat" : row, row == "openhat" ? .object(["open": .bool(true)]) : .object([:]), variant: i % 3, &c, velocity: vel)
                }
                plan.cues.append(c); plan.total += 1
                if plan.cues.count > 40_000 { return }
            }
        }
    }

    // The composer ----------------------------------------------------------------------------------------

    static let moods = ["calm", "upbeat", "epic", "dark", "lofi", "cinematic", "playful"]

    static func keyOf(_ s: String, minor usual: Bool) throws -> (tonic: Int, minor: Bool) {
        guard let (p, rest) = root(Substring(s.prefix(16))) else { throw EditError("\(s.prefix(20)) is not a key; write one like C, F#, Bb, A minor or Dm") }
        let r = rest.trimmingCharacters(in: .whitespaces).lowercased()
        if r.isEmpty { return (p, usual) }
        if ["m", "min", "minor"].contains(r) { return (p, true) }
        if ["maj", "major"].contains(r) { return (p, false) }
        throw EditError("\(s.prefix(20)) is not a key; write one like C, F#, Bb, A minor or Dm")
    }

    /// A note of the composed music. Drums use `voice` for their kind.
    struct Note {
        var at: Double, voice: String, midi: Double, hold: Double, velocity: Double
        var gain = 0.0, pan = 0.0, room = 0.15
        var part = "chord"
        var options = JSON.obj([])
    }
    struct Chord { var at: Double; var length: Double; var name: String; var root: Int; var tones: [Int]; var scale: [Int] }
    struct Song { var notes: [Note]; var chords: [Chord]; var hit: Double; var silentBy: Double?; var endFade: Double; var key: (tonic: Int, minor: Bool); var beat: Double }

    struct Mood {
        var minor: Bool, tonic: Int
        /// Steps of the scale, 0 is the home chord. 4 in a minor key is played major, to lead home.
        var progressions: [[Int]]
        var sevenths = false
        var energy: Double, swing: Double
        /// Where in a bar the tune may start a note, one of these to a bar, and its voice.
        var rhythms: [[Double]]
        var lead: String
    }
    static func moodOf(_ name: String) -> Mood {
        switch name {
        case "calm": return Mood(minor: false, tonic: 0, progressions: [[0, 3, 0, 4], [0, 5, 3, 4], [0, 2, 3, 4]], sevenths: true, energy: 0.4, swing: 0, rhythms: [[0, 2], [0, 1.5, 2], [0, 3], [0, 2, 3]], lead: "bell")
        case "upbeat": return Mood(minor: false, tonic: 2, progressions: [[0, 4, 5, 3], [0, 3, 4, 3], [5, 3, 0, 4]], energy: 0.75, swing: 0, rhythms: [[0, 0.5, 1, 2.5, 3], [0, 1.5, 2, 2.5, 3], [0, 1, 1.5, 2.5], [0, 0.5, 1.5, 2, 3, 3.5]], lead: "marimba")
        case "epic": return Mood(minor: true, tonic: 2, progressions: [[0, 5, 2, 6], [0, 6, 5, 6], [0, 5, 6, 4]], energy: 0.9, swing: 0, rhythms: [[0, 2], [0, 1.5, 2], [0, 1, 2, 3], [0, 2, 3]], lead: "brass")
        case "dark": return Mood(minor: true, tonic: 4, progressions: [[0, 0, 5, 4], [0, 3, 0, 4], [0, 5, 3, 4]], energy: 0.45, swing: 0, rhythms: [[0], [0, 2.5], [1, 2], [0, 3]], lead: "glass")
        case "lofi": return Mood(minor: false, tonic: 5, progressions: [[1, 4, 0, 5], [3, 2, 1, 0], [0, 5, 1, 4]], sevenths: true, energy: 0.55, swing: 0.6, rhythms: [[0.5, 1, 2.5], [0, 1.5, 2, 3.5], [1, 1.5, 3], [0, 2.5, 3]], lead: "piano")
        case "playful": return Mood(minor: false, tonic: 7, progressions: [[0, 3, 4, 0], [0, 5, 1, 4], [0, 3, 0, 4]], energy: 0.65, swing: 0.25, rhythms: [[0, 0.5, 1, 2, 3], [0, 1, 1.5, 2, 3], [0, 0.5, 2, 2.5, 3], [0, 1, 2, 2.5, 3.5]], lead: "marimba")
        default: return Mood(minor: true, tonic: 9, progressions: [[0, 5, 2, 6], [0, 3, 5, 4], [0, 5, 3, 4]], energy: 0.65, swing: 0, rhythms: [[0, 2], [0, 1.5, 2, 3], [0, 3], [0, 1, 2]], lead: "strings")
        }
    }

    /// Writes a whole track: form, chords, parts, tune and ending.
    static func compose(_ o: JSON, seconds: Double, tempo: Double) throws -> Song {
        let asked = o.words("mood", "cinematic")
        // Near words mean the nearest mood.
        let moodName = ["driving": "upbeat", "punchy": "upbeat", "happy": "upbeat", "focused": "lofi", "chill": "lofi", "warm": "calm", "gentle": "calm", "triumphant": "epic", "heroic": "epic", "tense": "dark", "mysterious": "dark", "fun": "playful"][asked] ?? asked
        if !moods.contains(moodName) { throw unknown("mood", moodName, moods) }
        let mood = moodOf(moodName)
        let beat = 60 / tempo, barLength = beat * 4
        let from = o.number("from", o.number("at", 0, 0...3600), 0...3600)
        let to = max(from + beat, min(seconds, o.number("to", seconds, 0...3600)))
        var key = (tonic: mood.tonic, minor: mood.minor)
        if o["key"] != nil { key = try keyOf(o.words("key"), minor: mood.minor) }
        let energy = o.number("energy", mood.energy, 0...1)
        var dice = Dice(moodName, Int(o.number("seed", 0, -1e9...1e9)) &* 31 &+ key.tonic)
        let tuned = o.flag("melody", true)
        // Where the last chord strikes: on `to` if the film goes on, else early enough to ring out.
        let after = seconds - to >= 1
        let ring = after ? min(3, seconds - to) : min(max(beat * 2, 1.4), (to - from) * 0.4)
        let hit = after ? to : to - ring
        let silentBy: Double? = after ? nil : to
        let body = max(0, hit - from)
        // Whole bars on the script's beat; what is left over lengthens the last bar or makes a short one.
        var starts: [Double] = []
        var t = from
        while hit - t > 0.05 && starts.count < 700 {
            starts.append(t)
            t += barLength
            if hit - t < barLength * 0.5 { break }
        }
        let bars = starts.count
        let intro = bars >= 8 ? 2 : bars >= 4 ? 1 : 0
        let peak = bars >= 6 ? max(intro + 2, Int((Double(bars) * 0.55).rounded())) : bars
        let progression = dice.pick(mood.progressions)
        let second = dice.pick(mood.progressions)
        let perChord = tempo > 150 ? 2 : 1

        let steps = key.minor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]
        func chord(_ degree: Int, _ at: Double, _ length: Double, seventh: Bool) -> Chord {
            var scale = steps.map { (key.tonic + $0) % 12 }
            // The chord before home is made major in a minor key.
            if key.minor && degree == 4 { scale[6] = (key.tonic + 11) % 12 }
            var tones = [0, 2, 4].map { scale[(degree + $0) % 7] }
            if seventh { tones.append(scale[(degree + 6) % 7]) }
            let third = (tones[1] - tones[0] + 12) % 12, fifth = (tones[2] - tones[0] + 12) % 12
            var name = pitchNames[tones[0]] + (third == 3 ? (fifth == 6 ? "dim" : "m") : "")
            if tones.count > 3 { name += (tones[3] - tones[0] + 12) % 12 == 11 ? "maj7" : "7" }
            return Chord(at: at, length: length, name: name, root: tones[0], tones: tones, scale: scale)
        }
        var chords: [Chord] = []
        for i in 0..<bars {
            let length = i == bars - 1 ? hit - starts[i] : barLength
            let turn = (i / perChord) % 4
            var degree = ((i / perChord) / 4 % 2 == 1 ? second : progression)[turn]
            if i == 0 { degree = progression[0] }
            // Lead into the end from the chord that wants to go home.
            if i == bars - 1 && bars > 1 { degree = key.minor && moodName != "epic" || !key.minor ? 4 : 6 }
            chords.append(chord(degree, starts[i], length, seventh: mood.sevenths))
        }

        var notes: [Note] = []
        func put(_ voice: String, _ midi: Int, _ at: Double, _ hold: Double, _ vel: Double, gain: Double = 0, pan: Double = 0, part: String = "chord", loose: Double = 0.004) {
            if at >= hit - 0.01 || at < from - 0.01 { return }
            var t = at + dice.between(-loose, loose)
            if abs(at - from) < 0.001 { t = from }
            notes.append(Note(at: t, voice: voice, midi: Double(midi), hold: max(0.03, min(hold, hit - at)), velocity: min(1, max(0.05, vel * dice.between(0.94, 1.04))), gain: gain, pan: pan, room: roomFor(voice), part: part))
        }
        func drumAt(_ kind: String, _ at: Double, _ vel: Double, gain: Double = 0, pan: Double = 0, character: String = "punchy", pitch: Double = 0, decay: Double = 1, loose: Double = 0) {
            if at >= hit - 0.01 || at < from - 0.01 { return }
            let room = ["snare": 0.14, "clap": 0.18, "tom": 0.22, "crash": 0.2, "rim": 0.14, "kick": 0.0, "808": 0.0][kind] ?? 0.08
            var o = JSON.object(["character": .str(character), "pitch": .num(pitch), "decay": .num(decay)])
            if kind == "openhat" { o["open"] = .bool(true) }
            notes.append(Note(at: at + (loose > 0 ? dice.between(-loose, loose) : 0), voice: kind, midi: 0, hold: 0.4, velocity: min(1, max(0.05, vel)), gain: gain, pan: pan, room: room, part: "drum", options: o))
        }
        /// Where each note of a chord sits, side to side.
        func wide(_ j: Int) -> Double { [-0.65, 0.55, -0.2, 0.7][j % 4] }
        /// The chord close to where the last one lay, without two notes a half step apart.
        var lay: [Int] = []
        func voiced(_ c: Chord, _ centre: Int) -> [Int] {
            var best: [Int] = [], least = Double.infinity
            for turn in 0..<c.tones.count {
                var out: [Int] = [], last = centre - 8
                for k in 0..<c.tones.count {
                    var m = c.tones[(turn + k) % c.tones.count]
                    while m <= last { m += 12 }
                    out.append(m); last = m
                }
                let mean = Double(out.reduce(0, +)) / Double(out.count)
                var cost = abs(mean - Double(centre))
                if lay.count == out.count { cost += zip(out, lay).reduce(0) { $0 + Double(abs($1.0 - $1.1)) } * 0.5 }
                for k in 1..<out.count where out[k] - out[k - 1] == 1 { cost += 40 }
                if cost < least { least = cost; best = out }
            }
            lay = best
            return best
        }
        func above(_ pc: Int, _ low: Int) -> Int { low + ((pc - low) % 12 + 12) % 12 }

        // The tune: a shape for the first bar, an answer, the shape again, and a long note to close the line.
        let shapeA = dice.pick(mood.rhythms), shapeB = dice.pick(mood.rhythms)
        var walks: [[Int]] = []
        for _ in 0..<2 {
            var walk: [Int] = []
            for _ in 0..<8 { walk.append(dice.pick([-2, -1, -1, 1, 1, 2, 2, -3, 3])) }
            walks.append(walk)
        }
        var sung = above(key.tonic, 72)
        func tune(_ bar: Int, _ c: Chord, _ vel: Double, voice: String, octave: Int, gain: Double) {
            let inLine = (bar % 4 + 4) % 4
            // Scale notes that do not rub against the chord.
            let fine = c.scale.filter { p in c.tones.contains(p) || !c.tones.contains { abs((p - $0 + 18) % 12 - 6) == 1 } }
            let range = 67...84
            var rhythm = inLine % 2 == 1 ? shapeB : shapeA
            if inLine == 3 { rhythm = [0, 2] }
            let walk = walks[inLine % 2]
            if inLine == 0 { sung = above(c.tones[bar % 8 == 0 ? 0 : 1], 72) }
            for (k, b) in rhythm.enumerated() {
                let at = c.at + b * beat
                if at >= c.at + c.length - 0.05 { break }
                let next = k + 1 < rhythm.count ? rhythm[k + 1] : 4
                let strong = b == 0 || b == 2 || next - b >= 1.5
                var want = sung + walk[k % walk.count] + (inLine == 2 && k == rhythm.count - 1 ? 3 : 0)
                if want > range.upperBound - 2 { want = sung - 3 }
                if want < range.lowerBound + 2 { want = sung + 3 }
                let allowed = strong ? Array(c.tones.prefix(3)) : fine
                var choice = sung, gap = 100
                for m in range where allowed.contains(m % 12) {
                    // Not the same note twice running, unless there is no other near.
                    let far = abs(m - want) * 2 + (m == sung ? 3 : 0)
                    if far < gap { gap = far; choice = m }
                }
                sung = choice
                if inLine == 3 && k == 1 { continue }
                let hold = (inLine == 3 ? 3 : next - b) * beat * (moodName == "playful" ? 0.7 : 0.95)
                put(voice, choice + octave, at, min(hold, c.at + c.length - at), vel * (strong ? 1 : 0.85), gain: gain, pan: 0.08, part: "melody", loose: 0.006)
            }
        }

        for (i, c) in chords.enumerated() {
            let level = i < intro ? 0 : i < peak ? 1 : 2
            let last = i == bars - 1
            let fill = bars > 2 && (last || i == peak - 1)
            // A steady rise in strength towards the end.
            let push = 0.72 + 0.28 * Double(i + 1) / Double(bars)
            let e = push * (0.75 + 0.35 * energy)
            let count = Int((c.length / beat - 0.02).rounded(.up))
            func b(_ x: Double) -> Double { c.at + x * beat + (Int((x * 2).rounded()) % 2 == 1 ? mood.swing * beat / 6 : 0) }
            func inside(_ x: Double) -> Bool { x * beat < c.length - 0.02 }
            let chordLay = voiced(c, 60)
            // An opening with few parts is brought up, so that the film does not start in a whisper.
            let lift = level == 0 ? 3.0 : 0
            let bassNote = above(c.root, moodName == "dark" || moodName == "epic" ? 33 : 36)
            let fifth = above(c.tones[2], bassNote)
            switch moodName {
            case "calm":
                for m in chordLay { put("pad", m, c.at, c.length, 0.55 * e, gain: -6) }
                let order = [0, 1, 2, chordLay.count > 3 ? 3 : 1, 2, 1, 2, 1]
                for k in 0..<8 where inside(Double(k) / 2) && (level > 0 || k % 2 == 0) {
                    put("piano", chordLay[order[k] % chordLay.count] + (k == 3 || k == 6 ? 12 : 0), b(Double(k) / 2), beat, (k == 0 ? 0.62 : 0.45) * e, gain: -2, pan: -0.12, part: "arp", loose: 0.008)
                }
                if level > 0 { put("sub", bassNote, c.at, c.length * 0.95, 0.6 * e, gain: -13, part: "bass", loose: 0) }
                else { put("piano", bassNote + 12, c.at, c.length, 0.5 * e, gain: -4, part: "bass") }
                if level == 2 && energy > 0.3 { for k in 0..<count * 2 { drumAt("shaker", b(Double(k) / 2), k % 2 == 0 ? 0.3 : 0.5, gain: -10, pan: 0.3, loose: 0.004) } }
                if tuned && level > 0 && bars > 1 { tune(i - intro, c, 0.55 * e, voice: mood.lead, octave: 0, gain: -8) }
            case "upbeat":
                if level == 0 {
                    for k in 0..<count * 2 where k % 2 == 1 { for (j, m) in chordLay.enumerated() { put("pluck", m + 12, b(Double(k) / 2), beat * 0.4, 0.6 * e, gain: -6 + lift, pan: wide(j)) } }
                    for k in 0..<count * 2 { drumAt("hat", b(Double(k) / 2), k % 2 == 0 ? 0.6 : 0.4, gain: -3, pan: 0.3) }
                    for m in chordLay { put("pad", m, c.at, c.length, 0.55, gain: -9 + lift) }
                } else {
                    for k in 0..<count {
                        if level == 2 || k % 2 == 0 { drumAt("kick", b(Double(k)), 0.95 * e, gain: -1) }
                        if k % 2 == 1 { drumAt("clap", b(Double(k)), 0.8 * e, gain: -4); drumAt("snare", b(Double(k)), 0.6 * e, gain: -7, character: "tight") }
                        drumAt("hat", b(Double(k)), 0.45 * e, gain: -8, pan: -0.35, loose: 0.003)
                        drumAt(level == 2 ? "openhat" : "hat", b(Double(k) + 0.5), 0.7 * e, gain: level == 2 ? -11 : -7, pan: 0.45, decay: level == 2 ? 0.7 : 1)
                        for (j, m) in chordLay.enumerated() { put("pluck", m + 12, b(Double(k) + 0.5), beat * 0.4, 0.7 * e, gain: -6, pan: wide(j)) }
                    }
                    let line = [(0.0, bassNote), (0.75, bassNote), (1.5, bassNote + 12), (2.0, bassNote), (2.75, fifth), (3.5, bassNote + 12)]
                    for (x, m) in line where inside(x) { put("bass", m, b(x), beat * 0.42, 0.85 * e, gain: -3, part: "bass", loose: 0) }
                    for m in chordLay { put("pad", m, c.at, c.length, 0.45, gain: -9) }
                    if tuned && (level == 2 || bars < 6) { tune(i - peak, c, 0.8 * e, voice: mood.lead, octave: 0, gain: -5) }
                    else if tuned { tune(i - intro, c, 0.6 * e, voice: "epiano", octave: -12, gain: -8) }
                }
            case "epic":
                let spin = [0, 0, 1, 0, 2, 0, 1, 2]
                for k in 0..<8 where inside(Double(k) / 2) {
                    put("strings", chordLay[spin[k] % chordLay.count], b(Double(k) / 2), beat * 0.32, (k % 4 == 0 ? 0.85 : 0.6) * e, gain: -5 + lift, pan: k % 2 == 0 ? -0.55 : 0.45, part: "arp")
                }
                for m in chordLay { put("choir", m + (level == 2 ? 12 : 0), c.at, c.length, 0.55 * e, gain: -9 + lift) }
                put("strings", bassNote + 12, c.at, c.length, 0.7 * e, gain: -6 + lift, pan: 0.2, part: "bass")
                if level > 0 {
                    put("sub", bassNote, c.at, c.length, 0.8 * e, gain: -7, part: "bass", loose: 0)
                    for (j, m) in chordLay.enumerated() { put("brass", m - 12, c.at, beat * 1.8, 0.7 * e, gain: -7, pan: wide(j)); put("brass", m - 12, b(2), inside(2.5) ? beat * 1.8 : beat, 0.6 * e, gain: -8, pan: wide(j)) }
                    let drumming: [(Double, Double)] = level == 2 ? [(0, 1), (0.75, 0.55), (1.5, 0.8), (2, 0.95), (2.5, 0.5), (3, 0.85), (3.5, 0.7)] : [(0, 0.9), (2, 0.7), (3.5, 0.45)]
                    for (x, vel) in drumming where inside(x) {
                        drumAt("tom", b(x), vel * e, gain: -2, pan: -0.15, character: "deep", pitch: -7, decay: 1.4)
                        if x == 0 || x == 2 { drumAt("kick", b(x), vel * e, gain: -3, character: "deep") }
                    }
                }
                if level == 2 { for k in 0..<count where k % 2 == 1 { drumAt("snare", b(Double(k)), 0.7 * e, gain: -9, character: "acoustic") } }
                if tuned && (level == 2 || bars < 6) { tune(i - peak, c, 0.85 * e, voice: "brass", octave: 0, gain: -5); tune(i - peak, c, 0.7, voice: "strings", octave: 0, gain: -9) }
            case "dark":
                for m in chordLay.prefix(3) { put("pad", m - 12, c.at, c.length, 0.65 * e, gain: -4) }
                put("sub", bassNote, c.at, c.length, 0.75 * e, gain: -5, part: "bass", loose: 0)
                for x in [0.0, 2.0] where inside(x) && level > 0 { drumAt("kick", b(x), 0.7 * e, gain: -4, character: "deep", decay: 1.2); drumAt("kick", b(x + 0.33), 0.45 * e, gain: -7, character: "deep") }
                if level == 2 {
                    for m in chordLay.prefix(3) { put("strings", m, c.at, c.length, 0.5 * e, gain: -9) }
                    for k in 0..<count * 4 { drumAt("hat", c.at + Double(k) * beat / 4, k % 4 == 2 ? 0.5 : 0.22, gain: -11, pan: k % 2 == 0 ? -0.3 : 0.3, character: "tight") }
                    if inside(3) { drumAt("rim", b(3), 0.6, gain: -8, pan: 0.2) }
                }
                if tuned { tune(i, c, (level == 0 ? 0.4 : 0.55) * e, voice: "glass", octave: 0, gain: -7) }
                if level == 0 { put("bass", bassNote + 12, c.at, beat * 2, 0.4, gain: -8, part: "bass") }
            case "lofi":
                for (x, hold, vel) in [(0.0, 1.4, 0.65), (1.5, 0.45, 0.42), (2.5, 1.3, 0.55)] where inside(x) {
                    for (k, m) in chordLay.enumerated() { put("epiano", m, b(x) + Double(k) * 0.012, beat * hold, vel * e, gain: -4, pan: -0.15, loose: 0.006) }
                }
                put("sub", bassNote, c.at, beat * 1.4, 0.75 * e, gain: -6, part: "bass", loose: 0)
                if inside(2.5) { put("sub", fifth, b(2.5), beat * 0.9, 0.6 * e, gain: -8, part: "bass") }
                if level > 0 {
                    for x in [0.0, 1.75, 2.5] where inside(x) { drumAt("kick", b(x), (x == 0 ? 0.9 : 0.65) * e, gain: -2, character: "lofi") }
                    for x in [1.0, 3.0] where inside(x) { drumAt("snare", b(x) + 0.008, 0.75 * e, gain: -5, character: "lofi") }
                    for k in 0..<count * 2 { drumAt("hat", b(Double(k) / 2), k % 2 == 0 ? 0.55 : 0.32, gain: -9, pan: 0.25, character: "lofi", loose: 0.006) }
                } else {
                    for x in [1.0, 3.0] where inside(x) { drumAt("rim", b(x), 0.45, gain: -8, pan: 0.2) }
                }
                if tuned && (level == 2 || bars < 6) { tune(i - peak, c, 0.55 * e, voice: "piano", octave: 0, gain: -6) }
            case "playful":
                for k in 0..<count {
                    let m = k % 2 == 0 ? bassNote + 12 : fifth + 12
                    put("pluck", m - 12, b(Double(k)), beat * 0.35, 0.8 * e, gain: -4, pan: -0.1, part: "bass", loose: 0)
                    if level > 0 { for m in chordLay { put("marimba", m, b(Double(k) + 0.5), beat * 0.3, 0.55 * e, gain: -8, pan: -0.3) } }
                    else if k % 2 == 1 { for m in chordLay { put("pluck", m, b(Double(k)), beat * 0.4, 0.55 * e, gain: -9, pan: -0.3) } }
                }
                if level > 0 {
                    for x in [0.0, 2.0] where inside(x) { drumAt("kick", b(x), 0.75 * e, gain: -4, character: "tight") }
                    for x in [1.0, 3.0] where inside(x) { drumAt("clap", b(x), 0.65 * e, gain: -6) }
                    for k in 0..<count * 2 where k % 2 == 1 { drumAt("rim", b(Double(k) / 2), 0.4, gain: -10, pan: 0.35, pitch: 5) }
                    if level == 2 { for k in 0..<count * 4 { drumAt("shaker", b(Double(k) / 4), k % 4 == 2 ? 0.55 : 0.3, gain: -11, pan: 0.3) } }
                }
                if tuned { tune(i, c, (level == 0 ? 0.6 : 0.75) * e, voice: level == 2 ? "flute" : "marimba", octave: 0, gain: level == 2 ? -6 : -4) }
            default:  // cinematic
                let order = [0, 1, 2, 1, chordLay.count > 3 ? 3 : 0, 1, 2, 1]
                for k in 0..<8 where inside(Double(k) / 2) {
                    put("piano", chordLay[order[k]] + (k >= 4 && level == 2 ? 12 : 0), b(Double(k) / 2), beat * 0.9, (k % 4 == 0 ? 0.65 : 0.48) * e, gain: -3, pan: -0.15, part: "arp", loose: 0.007)
                }
                for m in chordLay { put("strings", m, c.at, c.length, (level == 0 ? 0.4 : 0.6) * e, gain: -10, pan: 0.1) }
                put("sub", bassNote, c.at, c.length, 0.65 * e, gain: -8, part: "bass", loose: 0)
                if level > 0 { put("strings", bassNote + 12, c.at, c.length, 0.65 * e, gain: -8, pan: 0.25, part: "bass") }
                if level == 2 {
                    for m in chordLay { put("choir", m + 12, c.at, c.length, 0.45 * e, gain: -13) }
                    for (x, vel) in [(0.0, 0.85), (2.0, 0.55), (3.5, 0.4)] where inside(x) {
                        drumAt("tom", b(x), vel * e, gain: -5, character: "deep", pitch: -9, decay: 1.6)
                        if x == 0 { drumAt("kick", b(x), 0.8 * e, gain: -5, character: "deep") }
                    }
                }
                if tuned && level > 0 { tune(i - intro, c, (level == 2 ? 0.75 : 0.55) * e, voice: level == 2 ? "strings" : "piano", octave: 0, gain: -5) }
            }
            // Into the busy part and into the end: a run on the drums and a rise.
            if fill && energy > 0.25 && !["calm", "dark"].contains(moodName) {
                let end = c.at + c.length, beats = min(2.0, c.length / beat)
                let soft = moodName == "lofi" || moodName == "playful"
                for k in 0..<Int(beats * 4) {
                    let at = end - Double(k + 1) * beat / 4, x = 1 - Double(k) / (beats * 4)
                    if soft { if k < 3 { drumAt("snare", at, 0.3 + 0.35 * x, gain: -8, character: "lofi") } }
                    else { drumAt(moodName == "upbeat" ? "snare" : "tom", at, (0.25 + 0.6 * x) * e, gain: -6, pan: Double(k % 4) * 0.12 - 0.2, character: "tight", pitch: moodName == "upbeat" ? 0 : Double(k / 2) - 2) }
                }
            }
            if fill && !soft(moodName) && c.length >= beat * 2 {
                let rise = min(c.length, barLength)
                var riser = Note(at: c.at + c.length, voice: "riser", midi: 0, hold: rise, velocity: 0.8, gain: -14 + energy * 4, room: 0.2, part: "drum")
                riser.pan = 0
                notes.append(riser)
            }
            if i == peak && i > 0 {
                drumAt("crash", c.at, 0.85 * e, gain: moodName == "calm" || moodName == "dark" ? -14 : -5)
            }
        }
        // The desk: each part brought up to where it sits well against the drums, mood by mood.
        let desk: [String: Double]
        switch moodName {
        case "calm": desk = ["bass": 2, "chord": 2, "arp": 0, "melody": 10]
        case "upbeat": desk = ["bass": 1, "chord": 7, "melody": 11]
        case "epic": desk = ["bass": 5, "chord": 7, "arp": 8, "melody": 9]
        case "dark": desk = ["chord": 3, "melody": 11]
        case "lofi": desk = ["bass": 4, "chord": 1, "melody": 9]
        case "playful": desk = ["bass": 4, "chord": 6, "melody": 4]
        default: desk = ["bass": 2, "chord": 6, "melody": 7]
        }
        for i in notes.indices { notes[i].gain += desk[notes[i].part] ?? 0 }
        // The last chord, home.
        let home = chord(0, hit, ring, seventh: false)
        let finalLay = bars == 0 ? [above(home.tones[0], 57), above(home.tones[1], 60), above(home.tones[2], 63)] : voiced(home, 60)
        let held = after ? ring : ring * 0.85
        // A quiet piece ends quietly.
        let hush = moodName == "calm" || moodName == "lofi" || moodName == "dark" ? -2.0 : 3
        func end(_ voice: String, _ midi: Int, _ vel: Double, _ gain: Double, _ pan: Double = 0, _ part: String = "chord", _ delay: Double = 0) {
            notes.append(Note(at: hit + delay, voice: voice, midi: Double(midi), hold: held, velocity: vel, gain: gain + hush, pan: pan, room: max(0.3, roomFor(voice)), part: part))
        }
        let main = ["calm": "piano", "upbeat": "pluck", "epic": "brass", "dark": "pad", "lofi": "epiano", "cinematic": "strings", "playful": "marimba"][moodName] ?? "piano"
        for (k, m) in finalLay.enumerated() {
            end(main, m, 0.8, -5, -0.15, "chord", moodName == "calm" || moodName == "lofi" ? Double(k) * 0.025 : 0)
            if moodName == "epic" || moodName == "cinematic" { end("choir", m + 12, 0.6, -10, 0.15) }
            if moodName == "upbeat" || moodName == "playful" { end("piano", m, 0.7, -7, 0.1) }
        }
        end("sub", above(key.tonic, 33), 0.85, -5, 0, "bass")
        end("piano", above(key.tonic, 45), 0.8, -5, 0.1, "bass")
        if tuned { end(moodName == "epic" ? "brass" : moodName == "cinematic" ? "piano" : "bell", above(key.tonic, 72), 0.55, -9, 0.1, "melody") }
        if !["calm", "lofi"].contains(moodName) {
            notes.append(Note(at: hit, voice: "kick", midi: 0, hold: 0.4, velocity: 0.95, gain: -1, room: 0.1, part: "drum", options: .object(["character": .str(moodName == "playful" ? "tight" : "deep")])))
            if moodName != "playful" { notes.append(Note(at: hit, voice: "crash", midi: 0, hold: 0.4, velocity: 0.8, gain: moodName == "dark" ? -13 : -6, room: 0.25, part: "drum")) }
        }
        chords.append(Chord(at: hit, length: ring, name: home.name, root: home.root, tones: home.tones, scale: home.scale))
        return Song(notes: body > 0.01 ? notes : notes.filter { $0.at >= hit - 0.01 }, chords: chords, hit: hit, silentBy: silentBy, endFade: min(1.2, ring * 0.6), key: key, beat: beat)
    }
    static func soft(_ mood: String) -> Bool { ["calm", "lofi", "playful"].contains(mood) }

    // Film sounds -----------------------------------------------------------------------------------------

    static func sizeOf(_ o: JSON, _ usual: Double) -> Double {
        if let w = o["size"]?.string { return ["tiny": 0.1, "small": 0.2, "medium": 0.5, "big": 0.85, "large": 0.85, "huge": 1.0][w] ?? usual }
        return o.number("size", usual, 0...1)
    }

    /// A rise in noise and tone that ends on its peak.
    static func riser(_ length: Double, seed: Int) -> (Take, Int) {
        let n = DSP.samples(length), tail = DSP.samples(0.04)
        var env = DSP.line([(0, 0)], n + tail)
        for i in 0..<n { let x = Float(i) / Float(n); env[i] = 0.015 + 0.985 * x * x * x }
        for i in 0..<tail { let x = 1 - Float(i) / Float(tail); env[n + i] = x * x }
        DSP.rise(&env, 0.05)
        var sides: [Wave] = []
        for k in 0..<2 {
            var w = DSP.sweep(DSP.noise(n + tail, seed + 71 + k * 13), q: 2.2, band: true) { t in 350 * pow(24, min(1, t / length)) }
            var turns = DSP.turns(n + tail, 0)
            var phase = Double(k) * 0.4
            for i in 0..<turns.count {
                phase += 110 * Double(1 + k) * 0.5 * pow(4, min(1, Double(i) / Double(n))) * (k == 0 ? 2 : 2.01) / rate
                turns[i] = phase
            }
            DSP.add(table(turns, 900, bright: 9000), into: &w, at: 0, gain: 0.16)
            DSP.times(&w, env)
            sides.append(w)
        }
        var take = Take(sides[0], sides[1])
        DSP.level(&take, 0.5)
        return (take, n)
    }

    static func film(_ kind: String, _ o: JSON, seed: Int, seconds: Double, _ plan: inout Plan) throws {
        let rooms: [String: Double] = ["impact": 0.25, "boom": 0.25, "whoosh": 0.12, "swish": 0.1, "riser": 0.15, "downlifter": 0.2, "hit": 0.2, "ding": 0.25, "success": 0.2, "notification": 0.18, "thunder": 0.3, "drip": 0.3, "bubble": 0.15,
            "coin": 0.1, "laser": 0.12, "zap": 0.1, "strike": 0.18, "footsteps": 0.14, "camera": 0.06, "key": 0.05, "click": 0.04, "pop": 0.08, "page": 0.08]
        var c = shared(o, plan, room: rooms[kind] ?? 0)
        let beat = 0.5, size = sizeOf(o, 0.5), force = o.number("force", 0.7, 0...1)
        let atStart = o.words("anchor") == "start"
        let long = o.number("for", -1, 0.02...600)
        func length(_ usual: Double) -> Double { long > 0 ? long : usual }
        /// An ambient sound: until told otherwise it lasts to the end of the film.
        func lasting() -> Double { min(600, long > 0 ? long : max(0.2, seconds - c.at)) }
        func one(_ take: Take, _ loud: Float) -> Take { var t = take; DSP.level(&t, loud); t.each { DSP.fall(&$0, 0.006) }; return t }
        var make: () -> (Take, Int)
        var cost = 2.0
        switch kind {
        case "whoosh", "swish":
            let swish = kind == "swish"
            let dur = length(swish ? 0.14 + size * 0.14 : 0.35 + size * 1.1)
            let way = o.words("direction")
            var a = o.number("from", 0, -1...1), b = o.number("to", 0, -1...1)
            if o["from"] == nil && o["to"] == nil {
                if way == "right" { a = -0.8; b = 0.8 } else if way == "left" { a = 0.8; b = -0.8 }
            }
            let peak = way == "up" ? 0.75 : way == "down" ? 0.3 : 0.55
            let low = (swish ? 1600 : 650) * pow(2, -(size - 0.5) * 2.2), high = low * (swish ? 4 : 5.5)
            let pFrom = a, pTo = b
            c.pan = 0
            make = {
                let n = DSP.samples(dur), top = max(1, Int(Double(n) * peak))
                var env = DSP.silence(n)
                for i in 0..<n {
                    let x = i <= top ? Double(i) / Double(top) : 1 - Double(i - top) / Double(max(1, n - top))
                    env[i] = Float(i <= top ? pow(x, 2.6) : pow(max(0, x), 2.2))
                }
                let at: (Double) -> Double = { t in
                    let x = min(1, t / dur)
                    if way == "up" { return low * pow(high / low, x) }
                    if way == "down" { return high * pow(low / high, x) }
                    return low * pow(high / low, x < peak ? x / peak : 1 - 0.7 * (x - peak) / (1 - peak))
                }
                var sides: [Wave] = []
                for k in 0..<2 {
                    let noise = DSP.noise(n, seed + 81 + k * 17)
                    var w = DSP.sweep(noise, q: swish ? 2.4 : 1.5, band: true, at: at)
                    DSP.add(DSP.sweep(noise, q: 0.7, band: false) { at($0) * 0.45 }, into: &w, at: 0, gain: Float(0.25 + 0.5 * size))
                    DSP.times(&w, env)
                    // Where it is, from one side to the other.
                    for i in 0..<n {
                        let p = pFrom + (pTo - pFrom) * Double(i) / Double(n)
                        w[i] *= Float(k == 0 ? cos((p + 1) * Double.pi / 4) : sin((p + 1) * Double.pi / 4))
                    }
                    sides.append(w)
                }
                var t = Take(sides[0], sides[1])
                DSP.level(&t, swish ? 0.4 : Float(0.4 + 0.25 * size))
                t.each { DSP.rise(&$0, 0.004); DSP.fall(&$0, 0.01) }
                return (t, atStart ? 0 : top)
            }
            cost = dur
        case "riser":
            let dur = length(2)
            make = { let r = riser(dur, seed: seed % 8); return (r.0, atStart ? 0 : r.1) }
            cost = dur
        case "downlifter":
            let dur = length(1.8)
            make = {
                let n = DSP.samples(dur)
                var sides: [Wave] = []
                for k in 0..<2 {
                    var w = DSP.sweep(DSP.noise(n, seed + 91 + k), q: 1.6, band: true) { t in 7000 * pow(0.03, min(1, t / dur)) }
                    DSP.add(thump(dur, k == 0 ? 440 : 443, 55, slide: dur / 3, tau: dur, attack: 0.003), into: &w, at: 0, gain: 0.3)
                    DSP.times(&w, DSP.decay(n, dur / 3.5)); DSP.rise(&w, 0.002); DSP.fall(&w, dur * 0.3)
                    sides.append(w)
                }
                return (one(Take(sides[0], sides[1]), 0.45), 0)
            }
            cost = dur
        case "impact":
            make = {
                let deep = 0.6 + size
                var w = thump(1.6 * deep, 150, 38 + 16 * (1 - size), slide: 0.035, tau: 0.3 * deep)
                DSP.drive(&w, 0.35)
                DSP.add(burst(0.9, .low, 1400 + 3000 * force, tau: 0.09 * deep, seed: seed), into: &w, at: 0, gain: 0.55)
                DSP.add(burst(0.05, .high, 2500, tau: 0.006, seed: seed + 1, attack: 0.0002), into: &w, at: 0, gain: Float(0.5 * force))
                return (one(Take(w), Float(0.5 + 0.35 * force)), 0)
            }
        case "boom":
            make = {
                var w = thump(3, 85, 34, slide: 0.12, tau: 0.75 * (0.6 + size), attack: 0.002)
                DSP.drive(&w, 0.25)
                DSP.add(burst(1.6, .low, 190, tau: 0.35, seed: seed, attack: 0.001), into: &w, at: 0, gain: 1.4)
                DSP.fall(&w, 0.4)
                return (one(Take(w), 0.75), 0)
            }
            cost = 3
        case "hit":
            make = {
                var w = thump(0.6, 230, 75, slide: 0.02, tau: 0.11)
                DSP.drive(&w, 0.3)
                DSP.add(burst(0.3, .band, 1800, q: 0.9, tau: 0.045, seed: seed, attack: 0.0002), into: &w, at: 0, gain: 1.1)
                return (one(Take(w), 0.65), 0)
            }
        case "click":
            make = {
                var w = thump(0.012, 2400, 2100, slide: 0.002, tau: 0.0016, attack: 0.0002)
                DSP.add(burst(0.006, .high, 3000, tau: 0.0008, seed: seed, attack: 0.0001), into: &w, at: 0, gain: 0.4)
                return (one(Take(w), 0.35), 0)
            }
        case "tick":
            make = {
                var w = thump(0.03, 4200, 4200, slide: 0.01, tau: 0.004, attack: 0.0002)
                DSP.add(thump(0.02, 6900, 6900, slide: 0.01, tau: 0.002, attack: 0.0001), into: &w, at: 0, gain: 0.5)
                return (one(Take(w), 0.28), 0)
            }
        case "key":
            var dice = Dice("key", seed)
            let tune = dice.between(0.85, 1.15)
            make = {
                var w = burst(0.03, .band, 3200 * tune, q: 1.2, tau: 0.0035, seed: seed, attack: 0.0002)
                DSP.scale(&w, 1.6)
                var low = thump(0.08, 260 * tune, 170 * tune, slide: 0.008, tau: 0.012, attack: 0.0003)
                DSP.scale(&low, 0.6)
                w += DSP.silence(low.count - w.count)
                DSP.add(low, into: &w, at: 0)
                // The key comes back up.
                DSP.add(burst(0.012, .band, 4200 * tune, q: 1.5, tau: 0.002, seed: seed + 9), into: &w, at: DSP.samples(0.062), gain: 0.5)
                return (one(Take(w), 0.32), 0)
            }
        case "pop":
            make = { (one(Take(thump(0.14, 320, 940, slide: 0.022, tau: 0.028, attack: 0.001)), 0.45), 0) }
        case "ding":
            let f = frequency(try pitch(o["pitch"] ?? .str("A5")))
            make = { (one(note("bell", f, hold: 0.5, velocity: 0.8, seed: 0), 0.35), 0) }
        case "success", "error", "notification", "coin":
            make = {
                var w = DSP.silence(DSP.samples(2))
                func tone(_ voice: String, _ midi: Double, _ at: Double, _ hold: Double, _ g: Float) {
                    let t = note(voice, frequency(midi), hold: hold, velocity: 0.8, seed: 0)
                    DSP.add(t.left, into: &w, at: DSP.samples(at), gain: g)
                }
                if kind == "success" { tone("marimba", 72, 0, 0.2, 1); tone("marimba", 76, 0.09, 0.2, 1); tone("marimba", 79, 0.18, 0.3, 1); tone("bell", 84, 0.27, 0.4, 0.8) }
                else if kind == "notification" { tone("glass", 76, 0, 0.18, 1); tone("glass", 81, 0.13, 0.5, 1.1) }
                else {
                    let coin = kind == "coin"
                    let parts: [(Double, Double, Double)] = coin ? [(83, 0, 0.07), (88, 0.075, 0.4)] : [(51, 0, 0.13), (46, 0.17, 0.3)]
                    for (midi, at, hold) in parts {
                        let n = DSP.samples(hold), f = frequency(midi)
                        var s = table(DSP.turns(n, f), f, square: true, bright: coin ? 9000 : 2600)
                        if coin { DSP.times(&s, DSP.decay(n, hold * 0.5)) }
                        DSP.rise(&s, 0.001); DSP.fall(&s, 0.012)
                        DSP.add(s, into: &w, at: DSP.samples(at))
                    }
                    w.removeLast(w.count - DSP.samples(0.55))
                }
                return (one(Take(w), 0.35), 0)
            }
        case "camera":
            make = {
                var w = DSP.silence(DSP.samples(0.22))
                for (at, f, g) in [(0.0, 2600.0, 1.0), (0.018, 1400.0, 0.5), (0.085, 3400.0, 0.85), (0.1, 900.0, 0.45)] {
                    DSP.add(burst(0.045, .band, f, q: 1.3, tau: 0.006, seed: seed + Int(f), attack: 0.0002), into: &w, at: DSP.samples(at), gain: Float(g))
                }
                return (one(Take(w), 0.5), 0)
            }
        case "page":
            make = {
                let n = DSP.samples(length(0.42))
                var w = DSP.sweep(DSP.noise(n, seed + 101), q: 0.9, band: true) { t in 1800 + 3200 * t / 0.42 }
                var env = DSP.line([(0, 0), (0.002, 0.7), (0.04, 0.25), (0.17, 1), (0.25, 0.3), (0.33, 0.65), (0.42, 0)], n)
                var dice = Dice("page", seed)
                var k = 0
                while k < n { let g = Float(dice.between(0.55, 1)); for i in k..<min(n, k + 240) { env[i] *= g }; k += 240 }
                DSP.times(&w, DSP.filter(env, .low, 400))
                return (one(Take(w), 0.3), 0)
            }
        case "glitch":
            let dur = length(0.45)
            make = {
                let n = DSP.samples(dur)
                var w = DSP.silence(n), dice = Dice("glitch", seed)
                var k = 0
                while k < n {
                    let m = min(n - k, DSP.samples(dice.between(0.012, 0.06)))
                    let what = k == 0 ? 1 : Int(dice.between(0, 4))
                    var piece: Wave
                    switch what {
                    case 0: piece = DSP.silence(m)
                    case 1: let f = dice.between(200, 2400); piece = table(DSP.turns(m, f), f, square: true)
                    case 2: piece = DSP.noise(m, k)
                    default:
                        let f = dice.between(900, 6000), one_ = DSP.sine(DSP.samples(0.004), f)
                        piece = DSP.silence(m)
                        var j = 0
                        while j < m { DSP.add(one_, into: &piece, at: j); j += one_.count }
                    }
                    DSP.rise(&piece, 0.0006); DSP.fall(&piece, 0.0012)
                    DSP.add(piece, into: &w, at: k, gain: Float(dice.between(0.4, 1)))
                    k += m
                }
                return (one(Take(w), 0.35), 0)
            }
            cost = dur
        case "static":
            let dur = length(0.6)
            make = {
                let n = DSP.samples(dur)
                var w = DSP.filter(DSP.filter(DSP.noise(n, seed + 111), .high, 900), .low, 7000)
                var dice = Dice("static", seed)
                var k = 0
                while k < n { let g = Float(dice.next() < 0.1 ? 1 : dice.between(0.15, 0.5)); for i in k..<min(n, k + 480) { w[i] *= g }; k += 480 }
                DSP.rise(&w, 0.004); DSP.fall(&w, 0.02)
                return (one(Take(w), 0.25), 0)
            }
            cost = dur
        case "wind", "rain", "fire", "engine", "vinyl", "roomtone":
            let dur = lasting()
            cost = dur
            let speed = o.number("speed", 1, 0.2...4), rumble = o["pitch"] == nil ? 48.0 : frequency(try pitch(o["pitch"]!))
            make = {
                let n = DSP.samples(dur)
                var sides: [Wave] = []
                for k in 0..<2 {
                    var dice = Dice(kind, seed &* 7 &+ k)
                    var w: Wave
                    if kind == "wind" {
                        let a = dice.between(0, 6), b = dice.between(0, 6)
                        let gust: (Double) -> Double = { t in 0.5 + 0.3 * sin(t * 0.9 + a) + 0.2 * sin(t * 2.3 + b) }
                        w = DSP.sweep(DSP.noise(n, seed + 121 + k), q: 1.8, band: true) { t in 220 + 750 * max(0, gust(t)) * (0.4 + force) }
                        var env = DSP.silence(n)
                        for i in 0..<(n / 480 + 1) { let v = Float(0.25 + max(0, gust(Double(i) / 100))); for j in i * 480..<min(n, (i + 1) * 480) { env[j] = v } }
                        DSP.times(&w, DSP.filter(env, .low, 30))
                    } else if kind == "rain" {
                        w = DSP.filter(DSP.filter(DSP.noise(n, seed + 131 + k), .high, 1200), .low, 6500)
                        DSP.scale(&w, 0.35)
                        let drop = (0..<12).map { i in thump(0.012, 1500 + Double(i) * 420, 2200 + Double(i) * 500, slide: 0.004, tau: 0.0025, attack: 0.0004) }
                        for _ in 0..<Int(dur * (60 + 260 * force)) { DSP.add(drop[Int(dice.between(0, 12))], into: &w, at: Int(dice.between(0, Double(n))), gain: Float(pow(dice.next(), 3) * 2.6)) }
                    } else if kind == "fire" {
                        w = DSP.filter(DSP.filter(DSP.noise(n, seed + 141 + k), .low, 320), .high, 50)
                        DSP.scale(&w, 1.3)
                        let pops = (0..<8).map { i in burst(0.012, .high, 900 + Double(i) * 500, tau: 0.0012 + Double(i % 3) * 0.001, seed: seed + i, attack: 0.0003) }
                        for _ in 0..<Int(dur * 22) { DSP.add(pops[Int(dice.between(0, 8))], into: &w, at: Int(dice.between(0, Double(n))), gain: Float(pow(dice.next(), 4) * 1.6)) }
                    } else if kind == "engine" {
                        let f = rumble * speed
                        var turns = DSP.turns(n, f, Double(k) * 0.1)
                        vibrato(&turns, f, cents: 30, speed: 2.3, after: 0, phase: Double(k) * 0.2)
                        w = table(turns, f, bright: 1500 * speed)
                        DSP.add(table(DSP.turns(n, f * 0.5), f * 0.5, square: true, bright: 900), into: &w, at: 0, gain: 0.5)
                        var growl = DSP.filter(DSP.noise(n, seed + 151 + k), .low, 700)
                        DSP.times(&growl, vDSP.add(1, DSP.sine(n, f * 0.5)))
                        DSP.add(growl, into: &w, at: 0, gain: 0.5)
                        w = DSP.filter(w, .low, 1400 * speed)
                    } else if kind == "vinyl" {
                        w = DSP.filter(DSP.filter(DSP.noise(n, seed + 161 + k), .high, 500), .low, 5000)
                        DSP.scale(&w, 0.035)
                        let dust = (0..<6).map { i in burst(0.004, .band, 1500 + Double(i) * 900, tau: 0.0005, seed: seed + i, attack: 0.0001) }
                        for _ in 0..<Int(dur * 9) { DSP.add(dust[Int(dice.between(0, 6))], into: &w, at: Int(dice.between(0, Double(n))), gain: Float(pow(dice.next(), 3))) }
                    } else {
                        w = DSP.filter(DSP.filter(DSP.noise(n, seed + 171 + k), .low, 260), .low, 900)
                    }
                    let edge = min(kind == "roomtone" || kind == "vinyl" ? 0.2 : 0.6, dur * 0.3)
                    DSP.rise(&w, edge); DSP.fall(&w, edge)
                    sides.append(w)
                }
                let loud: Float = kind == "roomtone" ? 0.006 : kind == "vinyl" ? 0.12 : kind == "engine" ? 0.3 : kind == "fire" ? 0.4 : Float(0.15 + 0.25 * force)
                return (one(Take(sides[0], sides[1]), loud), 0)
            }
        case "thunder":
            let dur = length(4)
            make = {
                let n = DSP.samples(dur)
                var sides: [Wave] = []
                for k in 0..<2 {
                    var w = DSP.filter(DSP.filter(DSP.noise(n, seed + 181 + k), .low, 260), .high, 28)
                    var dice = Dice("thunder", seed &+ k)
                    var points: [(Double, Double)] = [(0, 1), (0.25, 0.5)]
                    var t = 0.25
                    while t < dur { t += dice.between(0.12, 0.4); points.append((t, dice.between(0.3, 1) * exp(-t / dur * 2.2))) }
                    DSP.times(&w, DSP.line(points, n))
                    DSP.scale(&w, 2.2)
                    DSP.add(burst(0.5, .low, 3500, tau: 0.07, seed: seed + 191 + k), into: &w, at: 0, gain: Float(0.5 + 0.5 * force))
                    DSP.rise(&w, 0.001); DSP.fall(&w, dur * 0.35)
                    sides.append(w)
                }
                return (one(Take(sides[0], sides[1]), 0.6), 0)
            }
            cost = dur
        case "drip":
            var dice = Dice("drip", seed)
            let f = dice.between(750, 1100)
            make = {
                var w = thump(0.16, f, f * 2.3, slide: 0.045, tau: 0.03, attack: 0.0008)
                DSP.add(thump(0.08, f * 2.6, f * 3.4, slide: 0.02, tau: 0.012, attack: 0.001), into: &w, at: DSP.samples(0.045), gain: 0.3)
                return (one(Take(w), 0.4), 0)
            }
        case "bubble":
            let count = Int(o.number("count", 1, 1...200))
            make = {
                var dice = Dice("bubble", seed), w = DSP.silence(DSP.samples(0.2 + Double(count) * 0.09))
                var at = 0.0
                for _ in 0..<count {
                    let f = dice.between(260, 620)
                    DSP.add(thump(0.15, f, f * 2.6, slide: 0.06, tau: 0.035, attack: 0.002), into: &w, at: DSP.samples(at), gain: Float(dice.between(0.6, 1)))
                    at += dice.between(0.04, 0.09)
                }
                return (one(Take(w), 0.35), 0)
            }
            cost = 0.2 + Double(count) * 0.09
        case "footsteps":
            let steps = Int(o.number("steps", 4, 1...400)), every = o.number("every", beat, 0.15...5)
            let surface = o.words("surface", "wood")
            if !["wood", "stone", "grass"].contains(surface) { throw unknown("surface", surface, ["wood", "stone", "grass"]) }
            // Each step is its own cue, so that each lands on time.
            for i in 0..<steps {
                var d = c
                d.at = c.at + Double(i) * every
                d.pan = max(-1, min(1, c.pan + (i % 2 == 0 ? -0.06 : 0.06)))
                d.key = "step \(surface) \(seed) \(i % 4)"
                let v = seed &+ i % 4
                d.make = {
                    var dice = Dice("step", v)
                    let tune = dice.between(0.9, 1.1)
                    var w = DSP.silence(DSP.samples(0.25))
                    if surface == "grass" {
                        DSP.add(burst(0.2, .band, 2600 * tune, q: 0.6, tau: 0.045, seed: v, attack: 0.001), into: &w, at: 0)
                        DSP.add(burst(0.12, .low, 500, tau: 0.02, seed: v + 1), into: &w, at: 0, gain: 0.8)
                    } else {
                        let stone = surface == "stone"
                        DSP.add(thump(0.15, (stone ? 190 : 140) * tune, (stone ? 110 : 80) * tune, slide: 0.012, tau: stone ? 0.018 : 0.035), into: &w, at: 0)
                        DSP.add(burst(0.08, .band, (stone ? 2800 : 900) * tune, q: stone ? 0.8 : 1.6, tau: stone ? 0.008 : 0.016, seed: v, attack: 0.0002), into: &w, at: 0, gain: stone ? 1.3 : 0.9)
                        DSP.add(burst(0.05, .high, 3000, tau: 0.008, seed: v + 2), into: &w, at: DSP.samples(0.055), gain: 0.25)
                    }
                    return (one(Take(w), 0.4), 0)
                }
                plan.cues.append(d); plan.total += 0.3
            }
            return
        case "heartbeat":
            let count = Int(o.number("count", 1, 1...600)), every = o.number("every", 0.9, 0.4...5)
            for i in 0..<count {
                var d = c
                d.at = c.at + Double(i) * every
                d.key = "heart"
                d.make = {
                    var w = DSP.silence(DSP.samples(0.6))
                    DSP.add(thump(0.25, 95, 46, slide: 0.03, tau: 0.06, attack: 0.002), into: &w, at: 0)
                    DSP.add(thump(0.25, 85, 42, slide: 0.03, tau: 0.05, attack: 0.002), into: &w, at: DSP.samples(0.27), gain: 0.65)
                    DSP.drive(&w, 0.2)
                    return (one(Take(w), 0.6), 0)
                }
                plan.cues.append(d); plan.total += 0.6
            }
            return
        case "laser":
            make = {
                let n = DSP.samples(0.35)
                var w = table(DSP.slide(n, 2600, 180, 0.075), 700, square: true)
                DSP.add(DSP.sine(turns: DSP.slide(n, 2600, 180, 0.075)), into: &w, at: 0, gain: 0.6)
                DSP.times(&w, DSP.decay(n, 0.11)); DSP.rise(&w, 0.0006); DSP.fall(&w, 0.02)
                return (one(Take(w), 0.35), 0)
            }
        case "zap":
            make = {
                let n = DSP.samples(length(0.28))
                var w = table(DSP.slide(n, 900, 90, 0.09), 300)
                var buzz = DSP.filter(DSP.noise(n, seed + 201), .high, 1500)
                DSP.add(buzz, into: &w, at: 0, gain: 0.7)
                buzz = DSP.sine(n, 95)
                DSP.times(&w, buzz)
                DSP.times(&w, DSP.decay(n, 0.1)); DSP.rise(&w, 0.0004); DSP.fall(&w, 0.02)
                return (one(Take(w), 0.45), 0)
            }
        case "subdrop":
            let dur = length(1.8)
            make = {
                var w = thump(dur, 160, 31, slide: dur * 0.22, tau: dur * 0.5, attack: 0.002)
                DSP.drive(&w, 0.2); DSP.fall(&w, dur * 0.3)
                return (one(Take(w), 0.7), 0)
            }
            cost = dur
        case "tapestop":
            let dur = length(0.8)
            plan.stops.append((at: c.at, length: dur, hold: dur))
            make = {
                let n = DSP.samples(dur)
                var turns = DSP.turns(n, 0), phase = 0.0
                for i in 0..<n { phase += 220 * pow(1 - Double(i) / Double(n), 1.5) / rate; turns[i] = phase }
                var w = table(turns, 220, bright: 2200)
                DSP.add(burst(dur, .low, 600, tau: dur, seed: seed), into: &w, at: 0, gain: 0.3)
                DSP.times(&w, DSP.line([(0, 1), (dur * 0.7, 0.7), (dur, 0)], n)); DSP.rise(&w, 0.002)
                return (one(Take(w), 0.12), 0)
            }
            cost = dur
        case "strike":
            let material = o.words("material", "wood")
            let materials = ["glass", "metal", "wood", "stone", "plastic", "rubber", "cloth"]
            if !materials.contains(material) { throw unknown("material", material, materials) }
            make = { (strike(material, size: size, force: force, seed: seed % 16), 0) }
            c.gain *= Float(0.25 + 0.75 * force)
        default: return
        }
        c.make = make
        plan.cues.append(c)
        plan.total += cost
    }

    /// Something of a material is struck: its own ringing pitches, each dying in its own time, and the knock.
    static func strike(_ material: String, size: Double, force: Double, seed: Int) -> Take {
        // Ratios, base pitch, seconds to die, knock: how loud, how bright, how long.
        let m: (ratios: [Double], f: Double, die: Double, knock: Double, bright: Double, short: Double)
        switch material {
        case "glass": m = ([1, 2.32, 4.25, 6.63, 9.38], 1150, 0.32, 0.2, 7000, 0.002)
        case "metal": m = ([1, 1.59, 2.14, 2.65, 3.61, 4.23, 5.43], 430, 0.6, 0.25, 6000, 0.002)
        case "wood": m = ([1, 2.57, 4.9, 8.1], 290, 0.055, 0.6, 2600, 0.004)
        case "stone": m = ([1, 1.71, 2.93, 4.12, 5.8], 640, 0.028, 0.9, 4200, 0.005)
        case "plastic": m = ([1, 2.21, 3.73, 5.12], 560, 0.035, 0.5, 3400, 0.003)
        case "rubber": m = ([1, 1.93], 130, 0.05, 0.3, 500, 0.006)
        default: m = ([1], 140, 0.02, 1.4, 650, 0.028)
        }
        var dice = Dice("strike", seed)
        let tune = pow(2, (0.5 - size) * 2.6) * dice.between(0.96, 1.04), long = 0.45 + size * 1.1
        let n = DSP.samples(min(5, m.die * long * 7 + 0.05))
        var w = DSP.silence(n)
        var list: [(Double, Double, Double, Double)] = []
        for (k, r) in m.ratios.enumerated() {
            let amp = (k == 0 ? 1 : pow(0.35 + 0.55 * force, Double(k)) * dice.between(0.6, 1.3)) * (material == "cloth" ? 0.25 : 1)
            list.append((r, amp, (1 + Double(k) * 0.45) / (m.die * long), 0.0003))
        }
        partials(n, m.f * tune, list, into: &w, seed: seed)
        DSP.add(burst(min(0.2, m.short * 8), .low, m.bright * (0.5 + force) * min(2, tune), tau: m.short * long, seed: seed + 211, attack: 0.0002), into: &w, at: 0, gain: Float(m.knock * (0.5 + 0.7 * force)))
        DSP.fall(&w, 0.01)
        var t = Take(w)
        DSP.level(&t, 0.55)
        return t
    }

    // Files and speech ------------------------------------------------------------------------------------

    /// Brings any buffers to 48 kHz, two sides.
    static func converted(_ buffers: [AVAudioPCMBuffer]) throws -> Take {
        guard let first = buffers.first else { return Take([], []) }
        let target = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
        guard let converter = AVAudioConverter(from: first.format, to: target) else { throw EditError("that sound is in a form that cannot be read") }
        var left: Wave = [], right: Wave = [], next = 0
        let out = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: 16384)!
        while left.count < DSP.samples(1200) {
            var error: NSError?
            let status = converter.convert(to: out, error: &error) { _, state in
                if next >= buffers.count { state.pointee = .endOfStream; return nil }
                state.pointee = .haveData
                next += 1
                return buffers[next - 1]
            }
            if status == .error { throw EditError("that sound could not be read") }
            let n = Int(out.frameLength)
            if n > 0, let d = out.floatChannelData {
                left += UnsafeBufferPointer(start: d[0], count: n)
                right += UnsafeBufferPointer(start: d[first.format.channelCount > 1 ? 1 : 0], count: n)
            }
            if status == .endOfStream || n == 0 { break }
        }
        return Take(left, right)
    }

    static func load(_ o: JSON, _ things: Things) throws -> Take {
        let url = try things.file(o.words("src"))
        let speed = o.number("speed", 1, 0.25...4), from = o.number("from", 0, 0...36000), length = o.number("for", 1200, 0.001...1200)
        var buffers: [AVAudioPCMBuffer] = []
        do {
            let file = try AVAudioFile(forReading: url)
            let sr = file.processingFormat.sampleRate
            file.framePosition = min(file.length, AVAudioFramePosition(from * sr))
            var left = AVAudioFramePosition(min(length * speed + 0.1, 1200) * sr)
            while left > 0 && file.framePosition < file.length {
                let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 32768)!
                try file.read(into: b, frameCount: AVAudioFrameCount(min(32768, left)))
                if b.frameLength == 0 { break }
                left -= AVAudioFramePosition(b.frameLength)
                buffers.append(b)
            }
        } catch { throw EditError("the sound file \(o.words("src").prefix(80)) could not be read") }
        var t = try converted(buffers)
        if speed != 1 && t.count > 1 {
            let n = Int(Double(t.count - 1) / speed)
            let places = DSP.ramp(n, 0, Float(Double(n - 1) * speed))
            t.each { w in
                var out = DSP.silence(n)
                vDSP_vlint(w, places, 1, &out, 1, vDSP_Length(n), vDSP_Length(w.count))
                w = out
            }
        }
        let keep = min(t.count, DSP.samples(length))
        t.each { $0.removeLast($0.count - keep) }
        return t
    }

    static func speak(_ o: JSON) throws -> Take {
        let text = String(o.words("text").prefix(5000))
        if text.trimmingCharacters(in: .whitespaces).isEmpty { throw EditError("speak needs some text") }
        let line = AVSpeechUtterance(string: text)
        let who = o.words("voice", "en-US")
        // A name it does not know gives the usual voice instead of none.
        guard let voice = AVSpeechSynthesisVoice(identifier: who).flatMap({ $0.identifier == who ? $0 : nil }) ?? AVSpeechSynthesisVoice(language: who) else { throw EditError("there is no spoken voice called \(who.prefix(60))") }
        line.voice = voice
        line.rate = Float(min(1, max(0, Double(AVSpeechUtteranceDefaultSpeechRate) * o.number("speed", 1, 0.5...2))))
        final class Box: @unchecked Sendable { var buffers: [AVAudioPCMBuffer] = []; var done = false; let lock = NSLock() }
        let box = Box(), speaker = AVSpeechSynthesizer()
        speaker.write(line) { buffer in
            box.lock.lock(); defer { box.lock.unlock() }
            if let b = buffer as? AVAudioPCMBuffer, b.frameLength > 0 { box.buffers.append(b) } else { box.done = true }
        }
        // The words come back on the run loop, so it is turned until they are all here.
        var turns = 0, seen = 0, still = 0
        while turns < 1200 {
            RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.025))
            Thread.sleep(forTimeInterval: 0.005)
            turns += 1
            box.lock.lock(); let done = box.done, count = box.buffers.count; box.lock.unlock()
            if done { break }
            still = count == seen ? still + 1 : 0
            seen = count
            if count == 0 && turns > 300 || count > 0 && still > 100 { break }
        }
        box.lock.lock(); let buffers = box.buffers; box.lock.unlock()
        if buffers.isEmpty { throw EditError("this Mac could not speak the words here; record them and use sound.file instead") }
        return try converted(buffers)
    }

    // The mix ---------------------------------------------------------------------------------------------

    struct Bus { var left: Wave, right: Wave, roomLeft: Wave, roomRight: Wave, echoLeft: Wave, echoRight: Wave
        init(_ n: Int) { left = DSP.silence(n); right = left; roomLeft = left; roomRight = left; echoLeft = left; echoRight = left } }

    static func mix(_ plan: Plan, _ n: Int) -> (left: [Float], right: [Float]) {
        // Sounds used more than once are made first, once.
        var makers: [String: Int] = [:], order: [Int] = []
        for (i, c) in plan.cues.enumerated() { if let k = c.key, makers[k] == nil { makers[k] = order.count; order.append(i) } }
        func inParallel(_ cues: [Int]) -> [(Take, Int)] {
            var out = [(Take, Int)](repeating: (Take([]), 0), count: cues.count)
            out.withUnsafeMutableBufferPointer { p in
                let to = p
                DispatchQueue.concurrentPerform(iterations: cues.count) { i in to[i] = plan.cues[cues[i]].make() }
            }
            return out
        }
        let made = inParallel(order)
        var music = Bus(n), other = Bus(n)
        var voiced: [(from: Int, level: [Float])] = []
        var start = 0
        while start < plan.cues.count {
            let end = min(plan.cues.count, start + 48)
            let single = (start..<end).filter { plan.cues[$0].key == nil }
            let fresh = inParallel(single)
            var f = 0
            for i in start..<end {
                let c = plan.cues[i]
                let (take, anchor): (Take, Int)
                if let k = c.key { (take, anchor) = made[makers[k]!] } else { (take, anchor) = fresh[f]; f += 1 }
                if c.music { place(c, take, anchor, into: &music, plan, &voiced) } else { place(c, take, anchor, into: &other, plan, &voiced) }
            }
            start = end
        }
        for s in plan.stops { tapeStop(&music, s.at, s.length, s.hold) }
        duck(&music, voiced, n)
        var left = music.left, right = music.right
        DSP.add(other.left, into: &left, at: 0); DSP.add(other.right, into: &right, at: 0)
        let roomL = vDSP.add(music.roomLeft, other.roomLeft), roomR = vDSP.add(music.roomRight, other.roomRight)
        if plan.roomWet > 0 && max(DSP.peak(roomL), DSP.peak(roomR)) > 0 {
            let (l, r) = DSP.room(roomL, roomR, size: plan.roomSize)
            DSP.add(l, into: &left, at: 0, gain: Float(plan.roomWet * 2)); DSP.add(r, into: &right, at: 0, gain: Float(plan.roomWet * 2))
        }
        let echoL = vDSP.add(music.echoLeft, other.echoLeft), echoR = vDSP.add(music.echoRight, other.echoRight)
        if plan.echoWet > 0 && max(DSP.peak(echoL), DSP.peak(echoR)) > 0 {
            let (l, r) = DSP.echo(echoL, echoR, time: plan.echoTime, feedback: plan.echoFeedback)
            DSP.add(l, into: &left, at: 0, gain: Float(plan.echoWet * 2)); DSP.add(r, into: &right, at: 0, gain: Float(plan.echoWet * 2))
        }
        // Beds asked for on their own stay as quiet as they are.
        let onlyBeds = plan.cues.allSatisfy { $0.key == nil && $0.gain <= 1 } && plan.cues.count < 3 && DSP.peak(left) < 0.02
        if plan.normalise && !onlyBeds {
            var master = plan.master
            // Music and speech may be pressed to the target; a few lone effects keep their shape.
            master.push = plan.cues.contains { $0.music || $0.recorded } ? 10 : 3
            Master.finish(&left, &right, master)
        } else {
            DSP.fall(&left, 0.03); DSP.fall(&right, 0.03)
            Master.limit(&left, &right, ceiling: plan.master.ceiling - 0.1)
            Master.hush(&left, &right)
        }
        return (left, right)
    }

    static func place(_ c: Cue, _ take: Take, _ anchor: Int, into bus: inout Bus, _ plan: Plan, _ voiced: inout [(from: Int, level: [Float])]) {
        let n = bus.left.count, from = Int((c.at * rate).rounded()) - anchor
        if take.count == 0 || from >= n || from + take.count <= 0 || c.gain <= 0 { return }
        var t = take
        if let f = c.lowpass { t.each { $0 = DSP.filter($0, .low, f) } }
        if let f = c.highpass { t.each { $0 = DSP.filter($0, .high, f) } }
        if c.fadeIn > 0 { t.each { DSP.rise(&$0, c.fadeIn) } }
        if c.fadeOut > 0 { t.each { DSP.fall(&$0, c.fadeOut) } }
        // A sound that begins before the film is eased in where it is cut.
        if from < 0 { t.each { w in let k = -from; if k < w.count { for i in 0..<min(96, w.count - k) { w[k + i] *= Float(i) / 96 } } } }
        if let end = c.end {
            let stop = Int(end * rate) - from, soft = max(1, DSP.samples(c.endFade))
            if stop < t.count {
                t.each { w in for i in max(0, stop - soft)..<w.count { let x = max(0, Float(stop - i) / Float(soft)); w[i] *= x * x } }
            }
        }
        var lg = c.gain, rg = c.gain
        if t.right.isEmpty {
            let a = (Double(c.pan) + 1) * Double.pi / 4
            lg *= Float(cos(a) * 2.0.squareRoot()); rg *= Float(sin(a) * 2.0.squareRoot())
        } else {
            lg *= min(1, 1 - c.pan); rg *= min(1, 1 + c.pan)
        }
        let r = t.right.isEmpty ? t.left : t.right
        DSP.add(t.left, into: &bus.left, at: from, gain: lg); DSP.add(r, into: &bus.right, at: from, gain: rg)
        if c.room > 0 { DSP.add(t.left, into: &bus.roomLeft, at: from, gain: lg * c.room); DSP.add(r, into: &bus.roomRight, at: from, gain: rg * c.room) }
        if c.echo > 0 { DSP.add(t.left, into: &bus.echoLeft, at: from, gain: lg * c.echo); DSP.add(r, into: &bus.echoRight, at: from, gain: rg * c.echo) }
        if c.ducks { voiced.append((from: from, level: Master.steps(t.left, 480).map { $0 * c.gain })) }
    }

    /// Turns the music down while something that ducks it is heard, a little before and after.
    static func duck(_ bus: inout Bus, _ voiced: [(from: Int, level: [Float])], _ n: Int) {
        if voiced.isEmpty { return }
        let count = n / 480 + 2
        var on = [Bool](repeating: false, count: count)
        for v in voiced {
            for (i, level) in v.level.enumerated() where level > 0.01 {
                let at = v.from / 480 + i
                for j in max(0, at - 12)..<max(0, min(count, at + 30)) { on[j] = true }
            }
        }
        var gains = [Float](repeating: 1, count: count), g: Float = 1
        for i in 0..<count {
            let want: Float = on[i] ? 0.3 : 1
            g += (want - g) * (on[i] ? 0.22 : 0.05)
            gains[i] = g
        }
        var curve = DSP.silence(count * 480)
        curve.withUnsafeMutableBufferPointer { p in
            for i in 0..<count {
                var a = i == 0 ? gains[0] : gains[i - 1], step = (gains[i] - a) / 480
                vDSP_vramp(&a, &step, p.baseAddress! + i * 480, 1, 480)
            }
        }
        curve.removeLast(curve.count - n)
        DSP.times(&bus.left, curve); DSP.times(&bus.right, curve)
        DSP.times(&bus.roomLeft, curve); DSP.times(&bus.roomRight, curve)
        DSP.times(&bus.echoLeft, curve); DSP.times(&bus.echoRight, curve)
    }

    /// The music slows to a stop, as a tape does, and comes back afterwards.
    static func tapeStop(_ bus: inout Bus, _ at: Double, _ length: Double, _ hold: Double) {
        let n = bus.left.count, from = max(0, Int(at * rate)), slow = DSP.samples(length), back = min(n, from + slow + DSP.samples(hold))
        if from >= n || slow < 2 { return }
        func stop(_ w: inout Wave) {
            let old = w
            for i in from..<back {
                let k = i - from
                if k >= slow { w[i] = 0; continue }
                let p = Double(from) + Double(k) - Double(k * k) / Double(2 * slow)
                let j = Int(p), x = Float(p - Double(j))
                w[i] = j + 1 < n ? (old[j] * (1 - x) + old[j + 1] * x) * min(1, Float(slow - k) / Float(slow) * 4) : 0
            }
            for i in back..<min(n, back + 480) { w[i] *= Float(i - back) / 480 }
        }
        stop(&bus.left); stop(&bus.right); stop(&bus.roomLeft); stop(&bus.roomRight); stop(&bus.echoLeft); stop(&bus.echoRight)
    }
}

private extension JSON {
    func merging(_ k: String, _ v: JSON) -> JSON { var o = self; o[k] = v; return o }
}
