// A film before it exists: cards with what is said and what is drawn. An agent writes them, the person
// changes and approves them, Montart draws them. Everything is held to a range when it is read.
import Foundation

public let STORY_KINDS = ["text", "box", "circle", "line", "shape", "picture"]
public let STORY_MOVES = ["none", "fade", "pop", "rise", "left", "right", "grow", "type"]
public let STORY_JOINS = ["cut", "fade", "push", "wipe"]

public struct StoryItem: Equatable {
    public var kind: String
    public var x = 0.5, y = 0.5, w = 0.3, h = 0.3      // centre and size, shares of the picture
    public var color = "#ffffff"
    public var text = ""
    public var size = 0.08                              // letters, a share of the short side
    public var bold = true
    public var round = 0.0                              // corners of a box, 0 to 1
    public var stroke = 0.0                             // 0 is filled; else line width, a share of the short side
    public var points: [[Double]] = []                  // corners of a line or shape, shares of the picture
    public var file = ""                                // a picture's name, such as p1
    public var at = 0.0                                 // seconds after the card starts
    public var move = "fade"
    public var dx = 0.0, dy = 0.0, turn = 0.0           // slow drift and turn over the card
    public var count: Double?                           // {n} in the text counts from 0 to this
}

/// A sound effect on a card, described in words.
public struct StorySound: Equatable {
    public var text: String
    public var at = 0.0            // seconds after the card starts
    public var seconds = 1.0
    public var volume = 1.0
}

public struct StoryCard: Equatable, Identifiable {
    public var id: String
    public var say = ""
    public var hold: Double?                            // seconds; else as long as the words need
    public var back = ["#111113"]
    public var join = "cut"
    public var items: [StoryItem] = []
    public var sounds: [StorySound] = []
}

public struct Story: Equatable {
    public var title = "New Video"
    public var tall = false
    public var voice = true
    /// An ElevenLabs voice by its id, or "mac" for the Mac's own.
    public var speaker = Story.george
    public var effects = true
    /// What the music should be like, in words. Empty is no music.
    public var music = ""
    public static let george = "JBFqnCBsd6RMkjVDRZzb"
    public static func speaker(_ s: String) -> Bool { s == "mac" || s.range(of: "^[A-Za-z0-9]{10,40}$", options: .regularExpression) != nil }
    public var cards: [StoryCard] = []
    public init() {}
    public var size: (w: Int, h: Int) { tall ? (1080, 1920) : (1920, 1080) }

    public init(json j: JSON) throws {
        title = String((j["title"]?.string ?? "New Video").prefix(80))
        tall = j["tall"]?.boolValue ?? false
        voice = j["voice"]?.boolValue ?? true
        if let s = j["speaker"]?.string, Story.speaker(s) { speaker = s }
        effects = j["effects"]?.boolValue ?? true
        music = Story.line(j["music"]?.string ?? "", 600)
        cards = try Story.cards(j["cards"] ?? .arr([]))
    }

    public static func line(_ s: String, _ most: Int) -> String {
        String(s.components(separatedBy: CharacterSet.controlCharacters.union(.newlines)).joined(separator: " ").trimmingCharacters(in: .whitespaces).prefix(most))
    }

    public static func cards(_ j: JSON) throws -> [StoryCard] {
        let list = j.array ?? []
        if list.count > 80 { throw EditError("a story can have at most 80 cards") }
        var out: [StoryCard] = []
        for (i, c) in list.enumerated() {
            guard c.pairs != nil else { throw EditError("card \(i + 1) is not a card") }
            func bad(_ s: String) -> EditError { EditError("card \(i + 1): \(s)") }
            func num(_ v: JSON?, _ name: String, _ lo: Double, _ hi: Double, _ rest: Double) throws -> Double {
                guard let v, !v.isNull else { return rest }
                if let n = v.double, n.isFinite, n >= lo, n <= hi { return n }
                throw bad("\(name) must be from \(lo) to \(hi)")
            }
            func pick(_ v: JSON?, _ name: String, _ from: [String], _ rest: String) throws -> String {
                guard let v, !v.isNull else { return rest }
                if let s = v.string, from.contains(s) { return s }
                throw bad("\(name) must be one of \(from.joined(separator: ", "))")
            }
            func colour(_ v: JSON?, _ rest: String) throws -> String {
                guard let v, !v.isNull else { return rest }
                if let s = v.string, s.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil { return s }
                throw bad("a colour is written like #ff6a5c")
            }
            var k = StoryCard(id: "")
            if let id = c["id"]?.string, id.range(of: "^a[0-9]{1,6}$", options: .regularExpression) != nil, !out.contains(where: { $0.id == id }) { k.id = id }
            k.say = c["say"]?.string ?? ""
            if k.say.unicodeScalars.count > 1200 { throw bad("say at most 1200 letters") }
            if let h = c["hold"], !h.isNull { k.hold = try num(h, "hold", 0.5, 30, 3) }
            k.back = try (c["back"]?.array ?? c["back"].map { [$0] } ?? []).prefix(2).map { try colour($0, "#111113") }
            if k.back.isEmpty { k.back = ["#111113"] }
            k.join = try pick(c["join"], "join", STORY_JOINS, "cut")
            let items = c["items"]?.array ?? []
            if items.count > 60 { throw bad("at most 60 things on one card") }
            k.items = try items.map { o in
                var t = StoryItem(kind: try pick(o["kind"], "kind", STORY_KINDS, "text"))
                t.x = try num(o["x"], "x", -1, 2, 0.5); t.y = try num(o["y"], "y", -1, 2, 0.5)
                t.w = try num(o["w"], "w", 0, 3, t.kind == "text" ? 0.86 : 0.3); t.h = try num(o["h"], "h", 0, 3, 0.3)
                t.color = try colour(o["color"], "#ffffff")
                t.text = String((o["text"]?.string ?? "").prefix(400))
                if t.kind == "text" && t.text.isEmpty { throw bad("a text needs words") }
                t.size = try num(o["size"], "size", 0.015, 0.8, 0.08)
                t.bold = o["bold"]?.boolValue ?? true
                t.round = try num(o["round"], "round", 0, 1, 0)
                t.stroke = try num(o["stroke"], "stroke", 0, 0.2, t.kind == "line" ? 0.008 : 0)
                t.points = (o["points"]?.array ?? []).prefix(200).map { ($0.array ?? []).compactMap(\.double) }
                if ["line", "shape"].contains(t.kind), t.points.count < 2 || !t.points.allSatisfy({ $0.count == 2 && $0.allSatisfy { abs($0) <= 3 } }) {
                    throw bad("a \(t.kind) needs points such as [[0.1,0.5],[0.9,0.5]]")
                }
                t.file = String((o["file"]?.string ?? "").prefix(10))
                t.at = try num(o["at"], "at", 0, 60, 0)
                t.move = try pick(o["move"], "move", STORY_MOVES, "fade")
                t.dx = try num(o["dx"], "dx", -2, 2, 0); t.dy = try num(o["dy"], "dy", -2, 2, 0); t.turn = try num(o["turn"], "turn", -720, 720, 0)
                if let n = o["count"], !n.isNull { t.count = try num(n, "count", -1e12, 1e12, 0) }
                return t
            }
            let heard = c["sounds"]?.array ?? []
            if heard.count > 6 { throw bad("at most 6 sound effects on one card") }
            k.sounds = try heard.map { o in
                var s = StorySound(text: line(o["text"]?.string ?? "", 200))
                if s.text.isEmpty { throw bad("a sound effect needs a description") }
                s.at = try num(o["at"], "at", 0, 60, 0); s.seconds = try num(o["seconds"], "seconds", 0.5, 10, 1); s.volume = try num(o["volume"], "volume", 0, 1, 1)
                return s
            }
            out.append(k)
        }
        var next = (out.compactMap { Int($0.id.dropFirst()) }.max() ?? 0) + 1
        for i in out.indices where out[i].id.isEmpty { out[i].id = "a\(next)"; next += 1 }
        return out
    }

    public var json: JSON {
        .object(["title": .str(title), "tall": .bool(tall), "voice": .bool(voice), "speaker": .str(speaker), "effects": .bool(effects), "music": .str(music), "cards": .arr(cards.map { c in
            var o = JSON.object(["id": .str(c.id), "say": .str(c.say), "back": .arr(c.back.map(JSON.str)), "join": .str(c.join)])
            if let h = c.hold { o["hold"] = .num(h) }
            o["items"] = .arr(c.items.map { t in
                var i = JSON.object(["kind": .str(t.kind)])
                if ["line", "shape"].contains(t.kind) { i["points"] = .arr(t.points.map { .arr($0.map(JSON.num)) }) }
                else { i["x"] = .num(t.x); i["y"] = .num(t.y); i["w"] = .num(t.w); if t.kind != "text" { i["h"] = .num(t.h) } }
                if t.kind == "text" { i["text"] = .str(t.text); i["size"] = .num(t.size); i["bold"] = .bool(t.bold) }
                if t.kind == "picture" { i["file"] = .str(t.file) } else { i["color"] = .str(t.color) }
                if t.round != 0 { i["round"] = .num(t.round) }
                if t.stroke != 0 { i["stroke"] = .num(t.stroke) }
                i["at"] = .num(t.at); i["move"] = .str(t.move)
                if t.dx != 0 { i["dx"] = .num(t.dx) }; if t.dy != 0 { i["dy"] = .num(t.dy) }; if t.turn != 0 { i["turn"] = .num(t.turn) }
                if let n = t.count { i["count"] = .num(n) }
                return i
            })
            if !c.sounds.isEmpty { o["sounds"] = .arr(c.sounds.map { .object(["text": .str($0.text), "at": .num($0.at), "seconds": .num($0.seconds), "volume": .num($0.volume)]) }) }
            return o
        })])
    }
}
