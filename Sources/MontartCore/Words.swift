// Words of the edited film, cutting by words, pauses and captions. Ports of edl.js wordsOf,
// words.js exactWords, cutFor, pausesFor and textstyle.js captionCues.
import Foundation

public struct Word: Equatable { public var s: Double; public var e: Double; public var t: String
    public init(s: Double, e: Double, t: String) { self.s = s; self.e = e; self.t = t } }
public struct EditedWord: Equatable { public var key: String; public var clip: String; public var at: Int; public var end: Int; public var t: String }
public struct ExactWord: Equatable { public var key: String; public var at: Int; public var end: Int; public var t: String; public var s: Double; public var e: Double
    public init(key: String, at: Int, end: Int, t: String, s: Double, e: Double) { self.key = key; self.at = at; self.end = end; self.t = t; self.s = s; self.e = e } }
public struct Pause: Equatable { public var i: Int; public var id: String; public var len: Double; public var from: Int; public var to: Int }
public struct CaptionCue: Equatable { public var at: Int; public var end: Int; public var text: String
    /// The first frame of each word, for the styles that follow the voice.
    public var parts: [Part] = []
    public struct Part: Equatable { public var at: Int; public var text: String } }

public struct CaptionLook { public let name: String; public let size: Double; public let weight: Int; public let boxed: Bool; public let y: Double; public let maxWords: Int; public let maxChars: Int
    /// How the word being said stands out: its colour changes, a box slides under it, or it lights up while the others wait.
    public var follow: String?; public var caps = false; public var lined = false }
public let CAPTION_LOOKS: [String: CaptionLook] = [
    "word": .init(name: "One Word", size: 0.075, weight: 800, boxed: false, y: 0.82, maxWords: 1, maxChars: 24),
    "phrase": .init(name: "Phrase", size: 0.050, weight: 600, boxed: true, y: 0.87, maxWords: 6, maxChars: 38),
    "plain": .init(name: "Plain", size: 0.042, weight: 400, boxed: false, y: 0.9, maxWords: 14, maxChars: 88),
    "pop": .init(name: "Pop", size: 0.078, weight: 900, boxed: false, y: 0.74, maxWords: 3, maxChars: 18, follow: "color", caps: true, lined: true),
    "karaoke": .init(name: "Karaoke", size: 0.060, weight: 800, boxed: false, y: 0.78, maxWords: 5, maxChars: 28, follow: "box"),
    "glow": .init(name: "Glow", size: 0.056, weight: 700, boxed: false, y: 0.82, maxWords: 7, maxChars: 36, follow: "light"),
]
public struct TextLook { public let name: String; public let size: Double; public let weight: Int; public let boxed: Bool }
public let TEXT_LOOKS: [String: TextLook] = [
    "title": .init(name: "Title", size: 0.075, weight: 700, boxed: false),
    "label": .init(name: "Label", size: 0.040, weight: 600, boxed: true),
    "plain": .init(name: "Plain", size: 0.045, weight: 400, boxed: false),
]

extension Edit {
    /// A word is kept when its middle is kept. `words` are in source seconds, by version.
    public func words(_ words: [String: [Word]]) -> [EditedWord] {
        var out: [EditedWord] = []
        for p in placed {
            let c = p.clip
            for (i, w) in (words[c.src] ?? []).enumerated() {
                let a = w.s * fps, b = w.e * fps, mid = (a + b) / 2, sp = c.rate
                if mid < Double(c.inF) || mid >= Double(c.out) { continue }
                let key = "\(c.src):\(i)"
                out.append(EditedWord(key: key, clip: c.id,
                                      at: max(p.at, jsRound(Double(p.at) + (a - Double(c.inF)) / sp)),
                                      end: min(p.end, jsRound(Double(p.at) + (b - Double(c.inF)) / sp)),
                                      t: captions.fixes[key] ?? w.t))
            }
        }
        return out
    }

    /// Where each kept word really starts and ends, in fractions of an edited frame.
    public func exactWords(_ all: [String: [Word]]) -> [ExactWord] {
        let at = Dictionary(placed.map { ($0.clip.id, $0) }, uniquingKeysWith: { a, _ in a })
        return words(all).compactMap { w in
            // The version name may itself hold a colon, so the word number is what follows the last one.
            guard let colon = w.key.lastIndex(of: ":"), let i = Int(w.key[w.key.index(after: colon)...]),
                  let list = all[String(w.key[..<colon])], list.indices.contains(i), let p = at[w.clip] else { return nil }
            let o = list[i], sp = p.clip.rate
            return ExactWord(key: w.key, at: w.at, end: w.end, t: w.t,
                             s: max(Double(p.at), Double(p.at) + (o.s * fps - Double(p.clip.inF)) / sp),
                             e: min(Double(p.end), Double(p.at) + (o.e * fps - Double(p.clip.inF)) / sp))
        }
    }

    public func captionCues(_ all: [String: [Word]]) -> [CaptionCue] {
        guard captions.on, let look = CAPTION_LOOKS[captions.style] else { return [] }
        var cues: [(at: Int, end: Int, text: String, parts: [CaptionCue.Part])] = []
        for w in words(all) {
            let full: Bool
            if let cur = cues.last {
                full = cur.parts.count >= look.maxWords || cur.text.utf16.count + 1 + w.t.utf16.count > look.maxChars
                    || Double(w.at - cur.end) > 0.4 * fps || ".!?".contains(cur.text.last ?? " ")
            } else { full = true }
            if full { cues.append((w.at, w.end, w.t, [.init(at: w.at, text: w.t)])) }
            else { cues[cues.count - 1].end = w.end; cues[cues.count - 1].text += " \(w.t)"; cues[cues.count - 1].parts.append(.init(at: w.at, text: w.t)) }
        }
        return cues.enumerated().map { i, c in
            let next = i + 1 < cues.count ? cues[i + 1].at : nil
            if let next, Double(next - c.end) <= 0.4 * fps { return CaptionCue(at: c.at, end: next, text: c.text, parts: c.parts) }
            return CaptionCue(at: c.at, end: jsRound(Double(c.end) + 0.25 * fps), text: c.text, parts: c.parts)
        }
    }
}

private func quiet(_ a: Double, _ b: Double, _ pad: Int, left: Bool) -> Int {
    let lo = Int((a - 1e-6).rounded(.up)), hi = Int((b + 1e-6).rounded(.down))
    if lo > hi { return jsRound((a + b) / 2) }
    return left ? min(lo + pad, Int((Double(lo + hi) / 2).rounded(.down))) : max(hi - pad, Int((Double(lo + hi) / 2).rounded(.up)))
}

/// The stretch to remove so that words i through j are gone.
public func cutFor(_ list: [ExactWord], _ i: Int, _ j: Int, fps: Double, length: Int) -> (from: Int, to: Int) {
    let pad = jsRound(0.12 * fps)
    let from = i > 0 ? quiet(list[i - 1].e, list[i].s, pad, left: true) : max(0, Int(list[0].s.rounded(.down)) - pad)
    let to = j < list.count - 1 ? quiet(list[j].e, list[j + 1].s, pad, left: false) : min(length, Int(list[j].e.rounded(.up)) + pad)
    return (min(max(from, 0), length), min(max(to, 0), length))
}

/// Pauses longer than `over` seconds, each cut down to about `keep` seconds.
public func pausesFor(_ list: [ExactWord], fps: Double, over: Double, keep: Double) -> [Pause] {
    var out: [Pause] = []
    let k = jsRound(keep * fps), before = Int((Double(k) / 2).rounded(.up))
    for i in list.indices.dropFirst() {
        let a = list[i - 1], b = list[i], len = b.s - a.e
        if len <= over * fps { continue }
        let from = Int(a.e.rounded(.up)) + before, to = Int(b.s.rounded(.down)) - (k - before)
        if to - from >= 2 { out.append(Pause(i: i, id: "\(a.key)>\(b.key)", len: len, from: from, to: to)) }
    }
    return out
}

public struct Slip: Equatable { public var from: Int; public var to: Int; public var text: String }
private let FILLERS: Set<String> = ["um", "umm", "uhm", "uh", "uhh", "er", "erm", "hmm", "mm", "mhm", "ah", "eh"]
/// Words nobody misses: hesitations, and a start that is said again straight away ("I think the, I think the best").
/// Of a start said twice the first goes. A single doubled word goes only when it is one that is stumbled over.
public func slipsFor(_ list: [ExactWord], fps: Double, length: Int) -> [Slip] {
    let plain = list.map { $0.t.lowercased().filter { $0.isLetter || $0.isNumber || $0 == "'" } }
    var out: [Slip] = [], i = 0
    func add(_ a: Int, _ b: Int) {
        let c = cutFor(list, a, b, fps: fps, length: length), from = max(c.from, out.last?.to ?? 0)
        if c.to > from { out.append(Slip(from: from, to: c.to, text: list[a...b].map(\.t).joined(separator: " "))) }
    }
    while i < list.count {
        if FILLERS.contains(plain[i]) {
            var j = i
            while j + 1 < list.count, FILLERS.contains(plain[j + 1]) { j += 1 }
            add(i, j); i = j + 1; continue
        }
        var found = 0
        for n in stride(from: 8, through: 2, by: -1) where i + n * 2 <= list.count {
            // Said again within three seconds; "bye bye, bye bye" and the like are too short to be a new start.
            let a = Array(plain[i..<i + n])
            if a == Array(plain[i + n..<i + n * 2]), !a.contains(""), Set(a).count > 1, a.joined().count >= 5, list[i + n].s - list[i + n - 1].e < 3 * fps { found = n; break }
        }
        if found == 0, i + 1 < list.count, plain[i] == plain[i + 1], ["i", "the", "a", "and", "but", "so", "to", "we", "it", "of", "in", "my", "this"].contains(plain[i]) { found = 1 }
        if found > 0 { add(i, i + found - 1); i += found } else { i += 1 }
    }
    return out
}
