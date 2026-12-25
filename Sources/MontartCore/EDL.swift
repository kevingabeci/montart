// The edit list: a Swift port of the web version's public/edl.js, rule for rule and message for message.
// Pure: never changes its input. All times are whole frames. `at`, `from`, `to` are frames of the edited
// film; clip `inF`/`out` are frames of a saved version.
import CoreMedia
import Foundation

public let LAYERS = ["voice", "music", "beds", "fx"]
public let TEXT_STYLES = ["title", "label", "plain"]
public let CAPTION_STYLES = ["word", "phrase", "plain"]

public struct EditError: Error, LocalizedError, Equatable {
    public let message: String
    public init(_ m: String) { message = m }
    public var errorDescription: String? { message.prefix(1).uppercased() + message.dropFirst() }
}

/// Math.round as JavaScript does it: halves go up.
@inlinable public func jsRound(_ x: Double) -> Int { let f = x.rounded(.down); return Int(x - f >= 0.5 ? f + 1 : f) }

public struct Zoom: Equatable { public var scale: Double, x: Double, y: Double }

/// How a clip looks: a named preset, and single values that go over it.
public struct Look: Equatable {
    public var preset: String?
    public var values: [String: Double] = [:]
    public init(preset: String? = nil, values: [String: Double] = [:]) { self.preset = preset; self.values = values }
    /// What to draw: the preset with the single values over it.
    public var all: [String: Double] { (preset.flatMap { LOOK_PRESETS[$0] } ?? [:]).merging(values) { $1 } }
    public func value(_ k: String) -> Double { all[k] ?? LOOK_RANGES[k]?.rest ?? 0 }
}
/// What happens at the first or last frames of a clip.
public struct Transition: Equatable { public var type: String; public var dur: Int }

public struct LookRange { public let lo: Double, hi: Double, rest: Double }
public let LOOK_KEYS = ["brightness", "contrast", "saturation", "warmth", "vignette", "glow", "grain", "blur"]
public let LOOK_RANGES: [String: LookRange] = [
    "brightness": .init(lo: -0.5, hi: 0.5, rest: 0), "contrast": .init(lo: 0.5, hi: 1.6, rest: 1),
    "saturation": .init(lo: 0, hi: 2, rest: 1), "warmth": .init(lo: -1, hi: 1, rest: 0),
    "vignette": .init(lo: 0, hi: 1, rest: 0), "glow": .init(lo: 0, hi: 1, rest: 0),
    "grain": .init(lo: 0, hi: 1, rest: 0), "blur": .init(lo: 0, hi: 1, rest: 0),
]
public let LOOK_NAMES = ["cinema", "vivid", "warm", "cool", "film", "dream", "mono", "night"]
public let LOOK_PRESETS: [String: [String: Double]] = [
    "cinema": ["contrast": 1.12, "saturation": 0.9, "warmth": 0.12, "vignette": 0.4],
    "vivid": ["contrast": 1.1, "saturation": 1.4],
    "warm": ["warmth": 0.45, "saturation": 1.08],
    "cool": ["warmth": -0.45, "contrast": 1.05],
    "film": ["contrast": 0.92, "saturation": 0.82, "warmth": 0.2, "grain": 0.45, "vignette": 0.3, "brightness": 0.03],
    "dream": ["glow": 0.6, "saturation": 1.1, "contrast": 0.94, "brightness": 0.04],
    "mono": ["saturation": 0, "contrast": 1.15],
    "night": ["brightness": -0.12, "warmth": -0.6, "saturation": 0.75, "vignette": 0.55],
]
public let TRANSITIONS = ["black", "white", "blur", "zoom", "left", "right", "glitch"]
public let TEXT_MOVES = ["fade", "pop", "rise", "type"]

public struct Clip: Equatable, Identifiable {
    public var id: String
    public var src: String
    public var inF: Int
    public var out: Int
    public var speed: Double?
    public var zoom: Zoom?
    public var gain: [String: Double]?
    /// The zoom at the end of the clip; the picture moves there from `zoom` slowly.
    public var zoomTo: Zoom?
    public var look: Look?
    public var enter: Transition?
    public var leave: Transition?
    public var hasEffects: Bool { zoomTo != nil || look != nil || enter != nil || leave != nil }
    /// The zoom at a point of the clip, 0 to 1.
    public func zoom(at t: Double) -> Zoom? {
        guard let b = zoomTo else { return zoom }
        let a = zoom ?? Zoom(scale: 1, x: b.x, y: b.y), k = min(1, max(0, t)), e = k * k * (3 - 2 * k)
        return Zoom(scale: a.scale + (b.scale - a.scale) * e, x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e)
    }
    public init(id: String, src: String, inF: Int, out: Int) { self.id = id; self.src = src; self.inF = inF; self.out = out }
    public var rate: Double { speed ?? 1 }
    public var length: Int { max(1, jsRound(Double(out - inF) / rate)) }
}

public struct LayerState: Equatable { public var db: Double = 0; public var mute = false }
public struct VolumePoint: Equatable, Identifiable { public var id: String; public var layer: String; public var clip: String; public var f: Int; public var db: Double }
public struct Duck: Equatable { public var db: Double; public var fade: Int }
public struct FilmText: Equatable, Identifiable {
    public var id: String
    public var dur: Int
    public var x: Double
    public var y: Double
    public var style: String
    public var clip: String
    public var f: Int
    public var text: String
    public var move: String?
    public var color: String?
    public var size: Double?
}
public let SOUND_KINDS = ["music", "fx", "voice"]
/// A sound laid over the film. It starts at a frame of a clip and moves with it, like a text.
public struct FilmSound: Equatable, Identifiable {
    public var id: String
    public var kind: String
    public var file: String        // a name in Montart's own sound folder
    public var name: String        // what it is, for people
    public var clip: String
    public var f: Int
    public var dur: Int
    public var db: Double
}
/// Only names Montart itself gives; never a path.
public func soundFile(_ s: String) -> Bool { s.range(of: "^[a-f0-9]{24}\\.(mp3|m4a|wav|aif|aiff)$", options: .regularExpression) != nil }
public struct Captions: Equatable { public var on = false; public var style = "phrase"; public var fixes: [String: String] = [:] }
public struct Lock: Equatable, Identifiable { public var id: String; public var group: String?; public var src: String; public var inF: Int; public var out: Int }
public struct Proposal: Equatable, Identifiable { public var id: String; public var note: String?; public var text: String; public var ops: [JSON] }

public struct PlacedClip: Equatable { public let clip: Clip; public let index: Int; public let at: Int; public let end: Int }

/// The longest film an edit list may describe: more than ninety hours at 30 frames a second.
public let MAX_FRAMES = 10_000_000

/// The time of a frame. Never traps, whatever number a file held.
public func frameTime(_ f: Int, fps: Double) -> CMTime {
    let rate = fps.isFinite ? min(240, max(1, fps)) : 30
    return CMTime(value: Int64(min(max(f, -MAX_FRAMES * 4), MAX_FRAMES * 4)) * 1000, timescale: CMTimeScale((rate * 1000).rounded()))
}

public struct Edit: Equatable {
    public var rev = 0
    public var base: String
    public var fps: Double
    public var next = 2
    public var clips: [Clip]
    public var layers: [String: LayerState]
    public var points: [VolumePoint] = []
    public var duck: Duck?
    public var musicRuns = false
    public var texts: [FilmText] = []
    public var captions = Captions()
    public var sounds: [FilmSound] = []
    public var locks: [Lock] = []
    public var proposals: [Proposal] = []

    public static func fresh(base: String, fps: Double, frames: Int) throws -> Edit {
        _ = try ver(.str(base))
        _ = try real(.num(fps), "fps", 1, 240)
        _ = try int(.int(frames), "frames", 1, MAX_FRAMES)
        return Edit(base: base, fps: fps, clips: [Clip(id: "k1", src: base, inF: 0, out: frames)],
                    layers: Dictionary(uniqueKeysWithValues: LAYERS.map { ($0, LayerState()) }))
    }

    public var total: Int { clips.reduce(0) { $0 + $1.length } }
    public var placed: [PlacedClip] {
        var at = 0
        return clips.enumerated().map { i, c in
            let p = PlacedClip(clip: c, index: i, at: at, end: at + c.length)
            at = p.end
            return p
        }
    }
    public func clipAt(_ f: Double) -> PlacedClip? {
        let p = placed
        if let c = p.first(where: { f >= Double($0.at) && f < Double($0.end) }) { return c }
        return f >= Double(p.last?.end ?? 0) ? p.last : p.first
    }
    /// Edited frame to source frame. `f` may be a fraction while playing.
    public func toSource(_ f: Double) -> (clip: PlacedClip, src: String, f: Double)? {
        guard let c = clipAt(f) else { return nil }
        return (c, c.clip.src, min(Double(c.clip.out - 1), Double(c.clip.inF) + max(0, f - Double(c.at)) * c.clip.rate))
    }
    /// Source frame to every edited frame that shows it.
    public func toEdited(_ src: String, _ f: Double) -> [Int] {
        placed.filter { $0.clip.src == src && f >= Double($0.clip.inF) && f < Double($0.clip.out) }
            .map { min($0.end - 1, $0.at + jsRound((f - Double($0.clip.inF)) / $0.clip.rate)) }
    }
    /// Anything anchored to a clip (text, volume point): its edited frame, or nil when that part was cut away.
    public func anchorAt(clip: String, f: Int) -> Int? {
        guard let c = placed.first(where: { $0.clip.id == clip }), f >= c.clip.inF, f < c.clip.out else { return nil }
        return c.at + jsRound(Double(f - c.clip.inF) / c.clip.rate)
    }
    public var isEdited: Bool {
        clips.count != 1 || !points.isEmpty || !texts.isEmpty || !sounds.isEmpty || captions.on || duck != nil || musicRuns
            || clips.contains { $0.src != base || $0.inF != 0 || $0.speed != nil || $0.zoom != nil || $0.gain != nil || $0.hasEffects }
            || LAYERS.contains { layers[$0]!.db != 0 || layers[$0]!.mute }
    }
    public func points(of layer: String) -> [(at: Int, db: Double)] {
        points.filter { $0.layer == layer }
            .compactMap { p in anchorAt(clip: p.clip, f: p.f).map { (at: $0, db: p.db) } }
            .enumerated().sorted { $0.element.at != $1.element.at ? $0.element.at < $1.element.at : $0.offset < $1.offset }
            .map { $0.element }
    }
    /// Volume of a layer at an edited frame in dB, without ducking. Points are joined by straight lines.
    public func gain(_ layer: String, at f: Double, points pts: [(at: Int, db: Double)]? = nil) -> Double {
        let l = layers[layer]!
        if l.mute { return -.infinity }
        var db = l.db + (clipAt(f)?.clip.gain?[layer] ?? 0)
        let pts = pts ?? points(of: layer)
        if !pts.isEmpty {
            let i = pts.firstIndex { Double($0.at) > f }
            if i == 0 { db += pts[0].db }
            else if let i {
                let a = pts[i - 1], b = pts[i]
                db += a.db + ((b.db - a.db) * (f - Double(a.at))) / Double(max(1, b.at - a.at))
            } else { db += pts[pts.count - 1].db }
        }
        return db
    }

    /// Makes one edit. Throws a plain sentence when it is not possible.
    public func apply(_ op: JSON, by: String = "person") throws -> (edit: Edit, label: String) {
        var e = self
        let label = try e.run(op, by: by)
        for (name, count, limit) in [("clips", e.clips.count, 2000), ("texts", e.texts.count, 500), ("sounds", e.sounds.count, 200), ("points", e.points.count, 4000),
                                     ("locks", e.locks.count, 200), ("proposals", e.proposals.count, 200)] where count > limit {
            throw EditError("too many \(name)")
        }
        if e.clips.isEmpty { throw EditError("that would remove the whole film") }
        if e.total > MAX_FRAMES { throw EditError("that makes the film too long") }
        if by == "agent" {
            if lockGroups().contains(where: { view($0) != e.view($0) }) { throw EditError("that changes a locked stretch") }
        }
        e.rev = rev + 1
        return (e, label)
    }

    // MARK: the rules

    private mutating func splitAt(_ at: Int) -> Int {
        if at <= 0 { return 0 }
        guard let p = placed.first(where: { at < $0.end }) else { return clips.count }
        if at == p.at { return p.index }
        let c = p.clip
        if c.out - c.inF < 2 { return at - p.at < p.end - at ? p.index : p.index + 1 } // one frame cannot be cut
        let cut = min(c.out - 1, max(c.inF + 1, c.inF + jsRound(Double(at - p.at) * c.rate)))
        var b = clips[p.index]
        b.id = "k\(next)"; next += 1
        b.inF = cut
        clips[p.index].out = cut
        // The start stays with the first part and the end with the second, and a slow zoom goes on where it was.
        clips[p.index].leave = nil
        b.enter = nil
        if c.zoomTo != nil {
            let mid = c.zoom(at: Double(cut - c.inF) / Double(c.out - c.inF))
            clips[p.index].zoomTo = mid
            b.zoom = mid
        }
        let a = clips[p.index].id
        clips.insert(b, at: p.index + 1)
        for i in texts.indices where texts[i].clip == a && texts[i].f >= cut { texts[i].clip = b.id }
        for i in points.indices where points[i].clip == a && points[i].f >= cut { points[i].clip = b.id }
        for i in sounds.indices where sounds[i].clip == a && sounds[i].f >= cut { sounds[i].clip = b.id }
        return p.index + 1
    }

    private mutating func tidy() {
        let ids = Set(clips.map(\.id))
        texts.removeAll { !ids.contains($0.clip) }
        points.removeAll { !ids.contains($0.clip) }
        sounds.removeAll { !ids.contains($0.clip) }
    }

    /// Where each piece of music starts now. Music belongs to the film's time, other sounds to their picture.
    private var musicStarts: [String: Int] {
        Dictionary(sounds.filter { $0.kind == "music" }.compactMap { s in anchorAt(clip: s.clip, f: s.f).map { (s.id, $0) } }, uniquingKeysWith: { a, _ in a })
    }
    private mutating func keepMusic(_ at: [String: Int], lostOnly: Bool = false) {
        for i in sounds.indices {
            guard let t = at[sounds[i].id], !lostOnly || anchorAt(clip: sounds[i].clip, f: sounds[i].f) == nil, let s = toSource(Double(max(0, min(total - 1, t)))) else { continue }
            sounds[i].clip = s.clip.clip.id; sounds[i].f = Int(s.f.rounded(.down))
        }
    }

    private func clipIndex(_ id: JSON?) throws -> Int {
        if let s = id?.string, let i = clips.firstIndex(where: { $0.id == s }) { return i }
        throw EditError("no such clip")
    }

    private func anchor(_ at: JSON?) throws -> (clip: String, f: Int) {
        let s = toSource(Double(try int(at, "at")))!
        return (s.clip.clip.id, Int(s.f.rounded(.down)))
    }

    private static let known: Set<String> = ["split", "remove", "trim", "roll", "slip", "move", "clip", "replace", "layer", "point",
                                             "duck", "musicRuns", "text", "captions", "sound", "lock", "propose", "answer", "many"]

    private static func opName(_ o: JSON) -> String? {
        if case .obj = o, let n = o["op"]?.string, known.contains(n) { return n }
        return nil
    }

    static func look(_ j: JSON) throws -> Look? {
        if j.isNull { return nil }
        guard let pairs = j.pairs else { throw EditError("a look needs a preset or values") }
        var l = Look()
        for p in pairs {
            if p.k == "preset" { l.preset = p.v.isNull ? nil : try oneOf(p.v, LOOK_NAMES, "preset") }
            else if let r = LOOK_RANGES[p.k] { l.values[p.k] = try real(p.v, p.k, r.lo, r.hi) }
            else { throw EditError("a look has no \(p.k.prefix(40))") }
        }
        return l.preset == nil && l.values.isEmpty ? nil : l
    }
    static func transition(_ j: JSON) throws -> Transition? {
        if j.isNull { return nil }
        return Transition(type: try oneOf(j["type"], TRANSITIONS, "type"), dur: try int(j["dur"] ?? .int(10), "dur", 2, 240))
    }

    mutating func run(_ o: JSON, by: String?) throws -> String {
        guard let name = Edit.opName(o) else {
            throw EditError("unknown edit \(String((o["op"]?.string ?? "").prefix(40)))".trimmingCharacters(in: .whitespaces))
        }
        if by == "agent", name == "lock" || name == "answer" { throw EditError("only the person can do that") }
        switch name {
        case "split":
            _ = try int(o["at"], "at", 1, total - 1)
            let n = clips.count
            _ = splitAt(try int(o["at"], "at"))
            if clips.count == n { throw EditError("there is already a cut here") }
            return "Cut"
        case "remove":
            let T = total, from = try int(o["from"], "from", 0, T - 1), to = try int(o["to"], "to", from + 1, T)
            if from == 0 && to == T { throw EditError("that would remove the whole film") }
            let music = musicStarts.mapValues { $0 < from ? $0 : max(from, $0 - (to - from)) }
            let a = splitAt(from), b = splitAt(to)
            if b <= a { throw EditError("that is less than one frame of film") }
            clips.removeSubrange(a..<b)
            keepMusic(music)
            tidy()
            return "Removed \(toFixed1(Double(to - from) / fps))s"
        case "trim":
            let i = try clipIndex(o["clip"]), to = try int(o["to"], "to"), music = musicStarts
            defer { keepMusic(music, lostOnly: true) }
            if try oneOf(o["edge"], ["in", "out"], "edge") == "in" { clips[i].inF = min(to, clips[i].out - 1) }
            else { clips[i].out = max(to, clips[i].inF + 1) }
            return "Trimmed"
        case "roll":
            let i = clips.firstIndex { $0.id == o["clip"]?.string } ?? -1
            guard i + 1 >= 0, i + 1 < clips.count, i >= 0 else { throw EditError("no cut after this clip") }
            let a = clips[i], b = clips[i + 1]
            if a.speed != nil || b.speed != nil { throw EditError("set the speed back to 1x first") }
            let by = try int(o["by"], "by", -1_000_000, 1_000_000)
            if a.out + by <= a.inF || b.inF + by >= b.out || b.inF + by < 0 { throw EditError("not enough film to move this cut") }
            let music = musicStarts
            clips[i].out += by; clips[i + 1].inF += by
            keepMusic(music, lostOnly: true)
            return "Moved the cut"
        case "slip":
            let i = try clipIndex(o["clip"]), by = try int(o["by"], "by", -1_000_000, 1_000_000)
            if clips[i].inF + by < 0 { throw EditError("not enough film before this clip") }
            let music = musicStarts
            clips[i].inF += by; clips[i].out += by
            keepMusic(music, lostOnly: true)
            return "Slipped"
        case "move":
            let music = musicStarts, i = try clipIndex(o["clip"]), c = clips.remove(at: i)
            clips.insert(c, at: try int(o["index"], "index", 0, clips.count))
            keepMusic(music)
            return "Moved"
        case "clip":
            let i = try clipIndex(o["clip"])
            var did = "Changed"
            if let v = o["speed"] {
                if v.isNull || v == .num(1) { clips[i].speed = nil } else { clips[i].speed = try real(v, "speed", 0.25, 4) }
                did = "Speed"
            }
            if let z = o["zoom"] {
                if z.isNull { clips[i].zoom = nil }
                else {
                    let scale = try real(z["scale"], "zoom", 1, 4)
                    let x = try real(z["x"].flatMap { $0.isNull ? nil : $0 } ?? .num(0.5), "x", 0, 1)
                    let y = try real(z["y"].flatMap { $0.isNull ? nil : $0 } ?? .num(0.5), "y", 0, 1)
                    clips[i].zoom = Zoom(scale: scale, x: x, y: y)
                }
                did = "Zoom"
            }
            if let z = o["zoomTo"] {
                clips[i].zoomTo = z.isNull ? nil : Zoom(scale: try real(z["scale"], "zoom", 1, 4), x: try real(z["x"] ?? .num(0.5), "x", 0, 1),
                                                       y: try real(z["y"] ?? .num(0.5), "y", 0, 1))
                did = "Slow zoom"
            }
            if let l = o["look"] { clips[i].look = try Edit.look(l); did = "Look" }
            if let t = o["enter"] { clips[i].enter = try Edit.transition(t); did = "Start effect" }
            if let t = o["leave"] { clips[i].leave = try Edit.transition(t); did = "End effect" }
            if let g = o["gain"] {
                if g.isNull { clips[i].gain = nil }
                else {
                    var gain: [String: Double] = [:]
                    for p in g.pairs ?? [] { gain[try oneOf(.str(p.k), LAYERS, "layer")] = try real(p.v, "gain", -60, 12) }
                    clips[i].gain = gain
                }
                did = "Volume"
            }
            return did
        case "replace":
            let T = total, from = try int(o["from"], "from", 0, T - 1), to = try int(o["to"], "to", from + 1, T)
            let start = try int(o["in"], "in"), a = splitAt(from), b = splitAt(to)
            if b <= a { throw EditError("that is less than one frame of film") }
            let old = Set(clips[a..<b].map(\.id)), id = "k\(next)"
            next += 1
            let keptTexts = texts.enumerated().filter { old.contains($0.element.clip) }.map { ($0.offset, anchorAt(clip: $0.element.clip, f: $0.element.f)) }
            let keptPoints = points.enumerated().filter { old.contains($0.element.clip) }.map { ($0.offset, anchorAt(clip: $0.element.clip, f: $0.element.f)) }
            let keptSounds = sounds.enumerated().filter { old.contains($0.element.clip) }.map { ($0.offset, anchorAt(clip: $0.element.clip, f: $0.element.f)) }
            let src = try ver(o["src"])
            clips.replaceSubrange(a..<b, with: [Clip(id: id, src: src, inF: start, out: start + to - from)])
            for (i, at) in keptTexts { if let at { texts[i].clip = id; texts[i].f = start + at - from } }
            for (i, at) in keptPoints { if let at { points[i].clip = id; points[i].f = start + at - from } }
            for (i, at) in keptSounds { if let at { sounds[i].clip = id; sounds[i].f = start + at - from } }
            tidy()
            return "Swapped in \(o["src"]?.string ?? "")"
        case "layer":
            let l = try oneOf(o["layer"], LAYERS, "layer")
            if let db = o["db"] { layers[l]!.db = try real(db, "volume", -60, 12) }
            if let m = o["mute"] { layers[l]!.mute = m.truthy }
            return "\(l.prefix(1).uppercased())\(l.dropFirst()) volume"
        case "point":
            if let id = o["id"], id.truthy {
                guard let i = points.firstIndex(where: { $0.id == id.string }) else { throw EditError("no such volume point") }
                if o["remove"]?.truthy == true { points.remove(at: i); return "Removed a volume point" }
                if let db = o["db"] { points[i].db = try real(db, "volume", -60, 12) }
                if let at = o["at"] { let a = try anchor(at); points[i].clip = a.clip; points[i].f = a.f }
                return "Volume point"
            }
            let id = "g\(next)"; next += 1
            let layer = try oneOf(o["layer"], LAYERS, "layer"), a = try anchor(o["at"])
            points.append(VolumePoint(id: id, layer: layer, clip: a.clip, f: a.f, db: try real(o["db"], "volume", -60, 12)))
            return "Volume point"
        case "duck":
            if o["on"]?.truthy == true {
                func or(_ k: String, _ d: Double) -> JSON { if let v = o[k], !v.isNull { return v }; return .num(d) }
                duck = Duck(db: try real(or("db", -8), "amount", -40, 0), fade: try int(or("fade", 9), "fade", 1, 120))
            } else { duck = nil }
            return "Music under voice"
        case "musicRuns":
            musicRuns = o["on"]?.truthy == true
            return "Music keeps going"
        case "text":
            let hasId = o["id"]?.truthy == true
            if hasId, o["remove"]?.truthy == true {
                // As in the JavaScript, the id is only looked for when there is some text.
                if texts.isEmpty { return "Removed text" }
                guard let i = texts.firstIndex(where: { $0.id == o["id"]?.string }) else { throw EditError("no such text") }
                texts.remove(at: i)
                return "Removed text"
            }
            var t: FilmText
            var index: Int?
            if hasId {
                guard let i = texts.firstIndex(where: { $0.id == o["id"]?.string }) else { throw EditError("no such text") }
                t = texts[i]; index = i
            } else {
                t = FilmText(id: "t\(next)", dur: 90, x: 0.5, y: 0.8, style: "title", clip: "", f: 0, text: "")
                next += 1
            }
            if !hasId || o["at"] != nil { let a = try anchor(o["at"]); t.clip = a.clip; t.f = a.f }
            if !hasId || o["text"] != nil { t.text = try str(o["text"], "text", 300) }
            if let v = o["dur"] { t.dur = try int(v, "dur", 1) }
            if let v = o["x"] { t.x = try real(v, "x", 0, 1) }
            if let v = o["y"] { t.y = try real(v, "y", 0, 1) }
            if let v = o["style"] { t.style = try oneOf(v, TEXT_STYLES, "style") }
            if let v = o["move"] { t.move = v.isNull ? nil : try oneOf(v, TEXT_MOVES, "move") }
            if let v = o["color"] { t.color = v.isNull ? nil : try colour(v) }
            if let v = o["size"] { t.size = v.isNull ? nil : try real(v, "size", 0.4, 4) }
            if let index { texts[index] = t } else { texts.append(t) }
            return "Text"
        case "sound":
            var s: FilmSound, index: Int?
            if o["id"]?.truthy == true {
                guard let i = sounds.firstIndex(where: { $0.id == o["id"]?.string }) else { throw EditError("no such sound") }
                if o["remove"]?.truthy == true { sounds.remove(at: i); return "Removed a sound" }
                s = sounds[i]; index = i
            } else {
                guard let file = o["file"]?.string, soundFile(file) else { throw EditError("that is not one of Montart's sounds") }
                let kind = try oneOf(o["kind"], SOUND_KINDS, "kind")
                s = FilmSound(id: "a\(next)", kind: kind, file: file, name: "", clip: "", f: 0, dur: 1, db: 0)
                next += 1
            }
            if index == nil || o["at"] != nil { let a = try anchor(o["at"]); s.clip = a.clip; s.f = a.f }
            if index == nil || o["dur"] != nil { s.dur = try int(o["dur"], "dur", 1, MAX_FRAMES) }
            if index == nil || o["name"] != nil { s.name = try str(o["name"], "name", 200) }
            if let v = o["db"] { s.db = try real(v, "volume", -60, 12) }
            if let index { sounds[index] = s } else { sounds.append(s) }
            return s.kind == "music" ? "Music" : s.kind == "fx" ? "Sound effect" : "Voice"
        case "captions":
            if let v = o["on"] { captions.on = v.truthy }
            if let v = o["style"] { captions.style = try oneOf(v, CAPTION_STYLES, "style") }
            if let fix = o["fix"], fix.truthy {
                let w = fix["word"]?.string ?? ""
                if w.range(of: "^v[0-9]+:[0-9]+$", options: .regularExpression) == nil { throw EditError("a word is named like v3:120") }
                if fix["text"] == .null { captions.fixes[w] = nil } else { captions.fixes[w] = try str(fix["text"], "word", 80) }
            }
            return "Captions"
        case "lock":
            if let id = o["id"], id.truthy {
                if !locks.contains(where: { $0.id == id.string }) { throw EditError("no such lock") }
                locks.removeAll { $0.id == id.string }
                return "Unlocked"
            }
            let from = try int(o["from"], "from"), to = try int(o["to"], "to", from + 1, total), group = "l\(next)"
            for p in placed {
                let a = max(from, p.at), b = min(to, p.end), c = p.clip
                if a < b {
                    locks.append(Lock(id: "l\(next)", group: group, src: c.src,
                                      inF: Int((Double(c.inF) + Double(a - p.at) * c.rate).rounded(.down)),
                                      out: min(c.out, Int((Double(c.inF) + Double(b - p.at) * c.rate).rounded(.up)))))
                    next += 1
                }
            }
            return "Locked"
        case "propose":
            guard let ops = o["ops"]?.array, !ops.isEmpty, ops.count <= 50,
                  !ops.contains(where: { Edit.opName($0) == nil || ["propose", "answer", "lock", "many"].contains(Edit.opName($0)!) })
            else { throw EditError("a proposal needs 1 to 50 edits") }
            let id = "p\(next)"; next += 1
            var note: String?
            if let n = o["note"], n.truthy {
                guard let s = n.string, s.range(of: "^c[0-9]+$", options: .regularExpression) != nil else { throw EditError("a note is named like c5") }
                note = s
            }
            proposals.append(Proposal(id: id, note: note, text: try str(o["text"], "text", 500), ops: ops))
            return "Proposed"
        case "answer":
            guard let i = proposals.firstIndex(where: { $0.id == o["id"]?.string }) else { throw EditError("no such proposal") }
            let p = proposals.remove(at: i), accept = o["accept"]?.truthy == true
            if accept { for x in p.ops { _ = try run(x, by: nil) } }
            return accept ? "Accepted" : "Turned down"
        default: // many
            guard let ops = o["ops"]?.array, !ops.isEmpty, ops.count <= 2000 else { throw EditError("needs a list of edits") }
            for x in ops { _ = try run(x, by: by) }
            return o["label"]?.string.map { String($0.prefix(80)) } ?? "Changes"
        }
    }

    // MARK: locks

    private func lockGroups() -> [[Lock]] {
        var order: [String] = [], g: [String: [Lock]] = [:]
        for l in locks {
            let k = l.group ?? l.id
            if g[k] == nil { order.append(k) }
            g[k, default: []].append(l)
        }
        return order.map { g[$0]! }
    }

    /// Everything seen and heard in what one lock covers: changed when this text changes.
    private func view(_ group: [Lock]) -> String {
        struct Part { let l: Lock; let a: Int; var b: Int; let from: Int; var to: Int; let look: String; let touches: Bool }
        var parts: [Part] = []
        let T = total, first = clips[0]
        for p in placed {
            let c = p.clip
            for l in group {
                if c.src != l.src || c.inF >= l.out || c.out <= l.inF { continue }
                let a = max(c.inF, l.inF), b = min(c.out, l.out), sp = c.rate
                let look = "\(sp)|\(String(describing: c.zoom))|\((c.gain ?? [:]).sorted { $0.key < $1.key })"
                    + (c.hasEffects ? "|\(c.zoomTo != nil || c.enter != nil || c.leave != nil ? "\(c.inF) \(c.out)" : "")|\(String(describing: c.zoomTo))|\(c.look?.preset ?? "")\((c.look?.values ?? [:]).sorted { $0.key < $1.key })|\(String(describing: c.enter))|\(String(describing: c.leave))" : "")
                let from = p.at + jsRound(Double(a - c.inF) / sp), to = p.at + jsRound(Double(b - c.inF) / sp)
                let touches = parts.last.map { $0.to == from } ?? false
                if touches, let q = parts.last, q.l == l, q.b == a, q.look == look { parts[parts.count - 1].b = b; parts[parts.count - 1].to = to }
                else { parts.append(Part(l: l, a: a, b: b, from: from, to: to, look: look, touches: touches)) }
            }
        }
        let shown = texts.compactMap { t in anchorAt(clip: t.clip, f: t.f).map { (t, $0) } }
        let pts = LAYERS.map { ($0, points(of: $0)) }
        func volume(_ p: Part, _ x: String, _ q: [(at: Int, db: Double)]) -> String {
            if layers[x]!.mute { return "off" }
            let inner = q.filter { $0.at >= p.from && $0.at < p.to }.map { "\($0.at - p.from):\($0.db)" }
            return String(format: "%.3f", gain(x, at: Double(p.from), points: q)) + " \(layers[x]!.db) \(inner) "
                + String(format: "%.3f", gain(x, at: Double(p.to - 1), points: q))
        }
        func music(_ p: Part) -> String {
            musicRuns ? "\(first.src) \(first.inF + p.from) \(first.rate) \(min(T - p.to, jsRound(fps * 2)))" : "0"
        }
        let fixes = captions.fixes.filter { k, _ in group.contains { k.hasPrefix("\($0.src):") } }.sorted { $0.key < $1.key }
        var s = "\(String(describing: duck)) \(musicRuns) \(captions.on) \(captions.style) \(fixes)"
        let heard = sounds.compactMap { t in anchorAt(clip: t.clip, f: t.f).map { (t, $0) } }
        for p in parts {
            let inside = shown.filter { $0.1 < p.to && $0.1 + $0.0.dur > p.from }
                .map { "\($0.1 - p.from) \($0.0.dur) \($0.0.x) \($0.0.y) \($0.0.style) \($0.0.text) \($0.0.move ?? "") \($0.0.color ?? "") \($0.0.size ?? 1)" }
            let sounding = heard.filter { $0.1 < p.to && $0.1 + $0.0.dur > p.from }.map { "\($0.1 - p.from) \($0.0.dur) \($0.0.file) \($0.0.db) \($0.0.kind)" }
            if !sounding.isEmpty { s += "\n\(sounding)" }
            s += "\n\(p.l.id) \(p.a) \(p.b) \(p.look) \(p.touches) \(music(p)) \(pts.map { volume(p, $0.0, $0.1) }) \(inside)"
        }
        return s
    }
}

// MARK: checks, worded as in the JavaScript

private func int(_ v: JSON?, _ name: String, _ lo: Int = 0, _ hi: Int = 100_000_000) throws -> Int {
    if let n = v?.double, n == n.rounded(), n >= Double(lo), n <= Double(hi) { return Int(n) }
    throw EditError("\(name) must be a whole number from \(lo) to \(hi)")
}
private func real(_ v: JSON?, _ name: String, _ lo: Double, _ hi: Double) throws -> Double {
    if let n = v?.double, n.isFinite, n >= lo, n <= hi { return n }
    throw EditError("\(name) must be from \(JSON.num(lo).plain) to \(JSON.num(hi).plain)")
}
private func oneOf(_ v: JSON?, _ list: [String], _ name: String) throws -> String {
    if let s = v?.string, list.contains(s) { return s }
    throw EditError("\(name) must be one of \(list.joined(separator: ", "))")
}
private func str(_ v: JSON?, _ name: String, _ max: Int) throws -> String {
    if let s = v?.string, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, s.utf16.count <= max { return s }
    throw EditError("\(name) needs text of at most \(max) characters")
}
private func colour(_ v: JSON?) throws -> String {
    if let s = v?.string, s.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil { return s }
    throw EditError("a colour is written like #ff6a5c")
}
private func ver(_ v: JSON?) throws -> String {
    if let s = v?.string, s.range(of: "^v[0-9]+$", options: .regularExpression) != nil { return s }
    throw EditError("a source must be a version such as v3")
}
/// Number.toFixed(1): exact quarters round up, unlike printf.
func toFixed1(_ x: Double) -> String {
    let q = x * 4
    if q == q.rounded(), Int(q) % 2 != 0 { return String(format: "%.1f", x + 0.01) }
    return String(format: "%.1f", x)
}
extension JSON { var plain: String { String(decoding: data(pretty: false).dropLast(), as: UTF8.self) } }

// MARK: JSON form, the same shape edl.js writes

extension Edit {
    public var json: JSON {
        func n(_ d: Double) -> JSON { .num(d) }
        func s(_ v: String) -> JSON { .str(v) }
        let clipsJSON: [JSON] = clips.map { c in
            var o = JSON.object(["id": s(c.id), "src": s(c.src), "in": .int(c.inF), "out": .int(c.out)])
            if let v = c.speed { o["speed"] = n(v) }
            if let z = c.zoom { o["zoom"] = .object(["scale": n(z.scale), "x": n(z.x), "y": n(z.y)]) }
            if let z = c.zoomTo { o["zoomTo"] = .object(["scale": n(z.scale), "x": n(z.x), "y": n(z.y)]) }
            if let l = c.look {
                var look = JSON.obj(LOOK_KEYS.compactMap { k in l.values[k].map { JSON.Pair(k, n($0)) } })
                if let p = l.preset { look["preset"] = s(p) }
                o["look"] = look
            }
            if let t = c.enter { o["enter"] = .object(["type": s(t.type), "dur": .int(t.dur)]) }
            if let t = c.leave { o["leave"] = .object(["type": s(t.type), "dur": .int(t.dur)]) }
            if let g = c.gain { o["gain"] = .obj(LAYERS.compactMap { l in g[l].map { JSON.Pair(l, n($0)) } }) }
            return o
        }
        var all = JSON.object([
            "schema": .int(1), "rev": .int(rev), "base": s(base), "fps": n(fps), "next": .int(next), "clips": .arr(clipsJSON),
            "layers": .obj(LAYERS.map { .init($0, .object(["db": n(layers[$0]!.db), "mute": .bool(layers[$0]!.mute)])) }),
            "points": .arr(points.map { .object(["id": s($0.id), "layer": s($0.layer), "clip": s($0.clip), "f": .int($0.f), "db": n($0.db)]) }),
            "duck": duck.map { .object(["db": n($0.db), "fade": .int($0.fade)]) } ?? .null,
            "musicRuns": .bool(musicRuns),
            "texts": .arr(texts.map { t in
                var o = JSON.object(["id": s(t.id), "dur": .int(t.dur), "x": n(t.x), "y": n(t.y), "style": s(t.style), "clip": s(t.clip), "f": .int(t.f), "text": s(t.text)])
                if let v = t.move { o["move"] = s(v) }
                if let v = t.color { o["color"] = s(v) }
                if let v = t.size { o["size"] = n(v) }
                return o
            }),
            "captions": .object(["on": .bool(captions.on), "style": s(captions.style), "fixes": .obj(captions.fixes.sorted { $0.key < $1.key }.map { .init($0.key, s($0.value)) })]),
            "locks": .arr(locks.map { l in
                var o = JSON.object(["id": s(l.id)])
                if let g = l.group { o["group"] = s(g) }
                o["src"] = s(l.src); o["in"] = .int(l.inF); o["out"] = .int(l.out)
                return o
            }),
            "proposals": .arr(proposals.map { .object(["id": s($0.id), "note": $0.note.map(s) ?? .null, "text": s($0.text), "ops": .arr($0.ops)]) }),
        ])
        // Written only when there is one, so a film without them keeps the shape the web version writes.
        if !sounds.isEmpty {
            all["sounds"] = .arr(sounds.map { .object(["id": s($0.id), "kind": s($0.kind), "file": s($0.file), "name": s($0.name), "clip": s($0.clip), "f": .int($0.f), "dur": .int($0.dur), "db": n($0.db)]) })
        }
        return all
    }

    /// Reads an edit list written by anyone: every number is held to the range the rules allow.
    public init(json j: JSON) throws {
        func bad() -> EditError { EditError("this edit list has a shape Montart does not know") }
        func whole(_ v: JSON?, _ lo: Int = 0, _ hi: Int = 100_000_000) throws -> Int {
            if let n = v?.double, n == n.rounded(), n >= Double(lo), n <= Double(hi) { return Int(n) }
            throw bad()
        }
        func ranged(_ v: JSON?, _ lo: Double, _ hi: Double, _ missing: Double) throws -> Double {
            guard let v, !v.isNull else { return missing }
            if let n = v.double, n >= lo, n <= hi { return n }
            throw bad()
        }
        func list(_ v: JSON?, _ limit: Int) throws -> [JSON] {
            let a = v?.array ?? []
            if a.count > limit { throw bad() }
            return a
        }
        guard j["schema"]?.intValue == 1, let base = j["base"]?.string, let fps = j["fps"]?.double, fps >= 1, fps <= 240 else { throw bad() }
        let cs = try list(j["clips"], 2000)
        if cs.isEmpty { throw bad() }
        self.base = base
        self.fps = fps
        rev = try whole(j["rev"] ?? .int(0))
        next = try whole(j["next"] ?? .int(2))
        var length = 0
        clips = try cs.map { c in
            guard let id = c["id"]?.string, let src = c["src"]?.string else { throw bad() }
            let i = try whole(c["in"]), o = try whole(c["out"])
            if o <= i { throw bad() }
            var k = Clip(id: id, src: src, inF: i, out: o)
            if let v = c["speed"], !v.isNull { k.speed = try ranged(v, 0.25, 4, 1) }
            if let z = c["zoom"], !z.isNull {
                k.zoom = Zoom(scale: try ranged(z["scale"], 1, 4, 1), x: try ranged(z["x"], 0, 1, 0.5), y: try ranged(z["y"], 0, 1, 0.5))
            }
            if let z = c["zoomTo"], !z.isNull {
                k.zoomTo = Zoom(scale: try ranged(z["scale"], 1, 4, 1), x: try ranged(z["x"], 0, 1, 0.5), y: try ranged(z["y"], 0, 1, 0.5))
            }
            if let l = c["look"] { k.look = try Edit.look(l) }
            if let t = c["enter"] { k.enter = try Edit.transition(t) }
            if let t = c["leave"] { k.leave = try Edit.transition(t) }
            if let g = c["gain"]?.pairs { k.gain = Dictionary(try g.map { ($0.k, try ranged($0.v, -60, 12, 0)) }, uniquingKeysWith: { $1 }) }
            length += k.length
            if length > MAX_FRAMES { throw EditError("this edit list describes a film that is too long") }
            return k
        }
        layers = Dictionary(uniqueKeysWithValues: try LAYERS.map { l in
            (l, LayerState(db: try ranged(j["layers"]?[l]?["db"], -60, 12, 0), mute: j["layers"]?[l]?["mute"]?.boolValue ?? false))
        })
        points = try list(j["points"], 4000).map { p in
            guard let id = p["id"]?.string, let l = p["layer"]?.string, LAYERS.contains(l), let c = p["clip"]?.string else { throw bad() }
            return VolumePoint(id: id, layer: l, clip: c, f: try whole(p["f"]), db: try ranged(p["db"], -60, 12, 0))
        }
        if let d = j["duck"], !d.isNull { duck = Duck(db: try ranged(d["db"], -40, 0, -8), fade: try whole(d["fade"] ?? .int(9), 1, 120)) }
        musicRuns = j["musicRuns"]?.boolValue ?? false
        texts = try list(j["texts"], 500).map { t in
            guard let id = t["id"]?.string, let c = t["clip"]?.string, let text = t["text"]?.string, text.utf16.count <= 300 else { throw bad() }
            let style = t["style"]?.string ?? "title"
            return FilmText(id: id, dur: try whole(t["dur"] ?? .int(90), 1), x: try ranged(t["x"], 0, 1, 0.5), y: try ranged(t["y"], 0, 1, 0.8),
                            style: TEXT_STYLES.contains(style) ? style : "title", clip: c, f: try whole(t["f"]), text: text,
                            move: t["move"]?.string.flatMap { TEXT_MOVES.contains($0) ? $0 : nil },
                            color: try? colour(t["color"]), size: t["size"].flatMap { $0.isNull ? nil : $0 } == nil ? nil : try ranged(t["size"], 0.4, 4, 1))
        }
        sounds = try list(j["sounds"], 200).map { t in
            guard let id = t["id"]?.string, let c = t["clip"]?.string, let file = t["file"]?.string, soundFile(file), let kind = t["kind"]?.string, SOUND_KINDS.contains(kind) else { throw bad() }
            return FilmSound(id: id, kind: kind, file: file, name: String((t["name"]?.string ?? "").prefix(200)), clip: c, f: try whole(t["f"]), dur: try whole(t["dur"], 1), db: try ranged(t["db"], -60, 12, 0))
        }
        let look = j["captions"]?["style"]?.string ?? "phrase"
        captions = Captions(on: j["captions"]?["on"]?.boolValue ?? false, style: CAPTION_STYLES.contains(look) ? look : "phrase",
                            fixes: Dictionary((j["captions"]?["fixes"]?.pairs ?? []).compactMap { p in p.v.string.map { (p.k, $0) } }, uniquingKeysWith: { $1 }))
        locks = try list(j["locks"], 200).map { l in
            guard let id = l["id"]?.string, let src = l["src"]?.string else { throw bad() }
            return Lock(id: id, group: l["group"]?.string, src: src, inF: try whole(l["in"]), out: try whole(l["out"]))
        }
        proposals = try list(j["proposals"], 200).map { p in
            // Only what `propose` itself would have let in.
            let ops = try list(p["ops"], 50)
            guard let id = p["id"]?.string, !ops.contains(where: { ["propose", "answer", "lock", "many"].contains($0["op"]?.string ?? "") }) else { throw bad() }
            return Proposal(id: id, note: p["note"]?.string, text: String((p["text"]?.string ?? "").prefix(500)), ops: ops)
        }
        if Set(clips.map(\.id)).count != clips.count { throw EditError("this edit list uses one clip name twice") }
        // New names count up from `next`, so it must lie above every number already in use.
        let ids = clips.map(\.id) + texts.map(\.id) + points.map(\.id) + locks.map(\.id) + locks.compactMap(\.group) + proposals.map(\.id)
        for id in ids {
            let digits = String(id.reversed().prefix { "0123456789".contains($0) }.reversed())
            if let n = Int(digits), n >= next, n < 50_000_000 { next = n + 1 }
        }
    }
}
