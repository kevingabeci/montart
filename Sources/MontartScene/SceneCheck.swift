// Looks a film over before it is made: every frame, without drawing it large.
// And gives an AI agent pictures of it to look at.
import CoreGraphics
import CoreImage
import CoreText
import Foundation
import MontartCore

public struct Finding: Equatable { public var rule: String; public var frame: Int; public var until: Int; public var text: String; public var serious: Bool
    public init(rule: String, frame: Int, until: Int, text: String, serious: Bool) { self.rule = rule; self.frame = frame; self.until = until; self.text = text; self.serious = serious } }

public enum SceneCheck {
    public static let guide = """
    SceneCheck.run(film, loop: false) looks every frame over and returns findings, serious ones first. No findings means these passed:
    words: outside the picture or cut by its edge, outside the middle 90% (title-safe), over other words, under 2.2% of the short side,
    low contrast with what is behind them (WCAG 3:1, 4.5:1 for small words; an outline or shadow counts), shown for less than
    max(0.6 s, words / 3.5) after they have arrived.
    picture: empty for over 1 s, unchanged for over 4 s with no sound, more than 3 flashes in a second over a quarter of the picture,
    a one-frame flicker, a sudden change with no cut(), a cut() where nothing changes, a loop seam (loop: true).
    sound: silent although sounds were written, clipping, a click at the end, a hit/impact/strike/click/pop with nothing moving.
    values: not a number, size 0, opacity outside 0...1, unreadable colour, unknown option, missing file, too many things, slow script.
    Mark a thing loose: true when it is meant to leave the picture or cross other words. Declare every hard change with cut(seconds).
    SceneCheck.sheet(film) gives a numbered, timed contact sheet; strip(film, around: t) the frames around one moment.
    """

    public static func run(_ film: SceneFilm, loop: Bool = false, progress: (Double) -> Bool = { _ in true }) throws -> [Finding] {
        try run(film, loop: loop, heard: { try film.sound() }, progress: progress)
    }

    static func run(_ film: SceneFilm, loop: Bool, heard: () throws -> (left: [Float], right: [Float]), progress: (Double) -> Bool) throws -> [Finding] {
        let look = try Looker(film)
        let total = film.frames, fps = film.fps
        let step = max(1, Int((Double(total) / 1800).rounded(.up)))
        // Always looked at: the coarse steps, the last frame and both sides of every cut.
        var must = Set(stride(from: 0, to: total, by: step)); must.insert(total - 1)
        let cutFrames = film.cuts.map { Int(($0 * fps - 1e-4).rounded(.up)) }.filter { $0 > 0 && $0 < total }
        for c in cutFrames { for f in (c - 2)...(c + 2) where f >= 0 && f < total { must.insert(f) } }
        var spare = 3600
        var last: Looker.Sample?
        for f in must.sorted() {
            try autoreleasepool {
                let s = try look.sample(f)
                // Something changed between two steps: look at what lies between.
                if let l = last, f - l.frame > 1, spare > 0, Looker.share(l.grid, s.grid, over: 0.03).share > 0.002 {
                    for g in (l.frame + 1)..<f where spare > 0 { spare -= 1; look.take(try look.sample(g)) }
                }
                look.take(s); last = s
            }
            if !progress(0.85 * Double(f + 1) / Double(total)) { throw CancellationError() }
        }
        look.finishPictures()
        look.words()
        if !progress(0.9) { throw CancellationError() }
        try look.contrast()
        look.cuts(cutFrames)
        if loop { look.seam() }
        var sound: (left: [Float], right: [Float])?
        do { sound = try heard() } catch { look.note("sound", "sound", 0, true) { _, _ in "The sound could not be made: \((error as? EditError)?.message ?? error.localizedDescription)" } }
        if let sound { look.listen(sound.left, sound.right, loop: loop) }
        look.hits(cutFrames)
        _ = progress(1)
        return look.findings()
    }

    public static func report(_ findings: [Finding]) -> String {
        if findings.isEmpty { return "Nothing found." }
        let bad = findings.filter(\.serious).count
        return "\(bad) serious, \(findings.count - bad) warnings.\n" + findings.map { "\($0.serious ? "serious" : "warning")  frame \($0.frame)\($0.until > $0.frame ? "-\($0.until)" : "")  [\($0.rule)]  \($0.text)" }.joined(separator: "\n")
    }

    // MARK: pictures to look at

    /// Numbered, timed frames on one sheet. Without `times`: the start, after each cut, the middle of each shot and the end.
    public static func sheet(_ film: SceneFilm, times: [Double]? = nil, columns: Int = 4, width: Int = 1600) throws -> CGImage {
        let end = Double(film.frames - 1) / film.fps
        var list = times ?? []
        if list.isEmpty {
            let edges = [0] + film.cuts.filter { $0 > 0 && $0 < end } + [film.seconds]
            var picks: [Double] = [0, end]
            for (a, b) in zip(edges, edges.dropFirst()) { picks.append((a + b) / 2); if a > 0 { picks.append(a + min(0.15, (b - a) / 4)) } }
            picks = Array(Set(picks.map { (min($0, end) * film.fps).rounded() / film.fps })).sorted()
            // A dozen: fill the widest gaps, or thin out evenly.
            while picks.count < min(12, film.frames) {
                let gaps = zip(picks, picks.dropFirst()).map { (a: $0.0, b: $0.1) }
                guard let g = gaps.max(by: { $0.b - $0.a < $1.b - $1.a }), g.b - g.a > 1.5 / film.fps else { break }
                picks.append(((g.a + g.b) / 2 * film.fps).rounded() / film.fps); picks.sort()
            }
            if picks.count > 12 { picks = (0..<12).map { picks[Int((Double($0) * Double(picks.count - 1) / 11).rounded())] } }
            list = picks
        }
        list = Array(list.prefix(100)).map { $0.isFinite ? max(0, min(end, $0)) : 0 }
        let columns = max(1, min(columns, list.count, 20)), width = max(160, min(width, 8192))
        let gap = 8.0, label = 22.0
        let w = ((Double(width) - gap * Double(columns + 1)) / Double(columns)).rounded(.down)
        let h = (w * film.size.height / film.size.width).rounded()
        let rows = (list.count + columns - 1) / columns
        let height = Int(gap + Double(rows) * (h + label + gap))
        guard height <= 16384, let c = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: Painter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw EditError("that sheet is too large, ask for fewer frames or a smaller width") }
        c.setFillColor(CGColor(srgbRed: 0.16, green: 0.16, blue: 0.17, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let font = CTFontCreateWithName("Menlo" as CFString, 13, nil)
        for (i, t) in list.enumerated() {
            try autoreleasepool {
                let x = gap + Double(i % columns) * (w + gap), top = gap + Double(i / columns) * (h + label + gap)
                let y = Double(height) - top - h
                c.interpolationQuality = .high
                c.draw(try film.image(at: t, scale: min(1, w / film.size.width)), in: CGRect(x: x, y: y, width: w, height: h))
                let s = String(format: "%d   %.2fs   f%d", i + 1, t, Int((t * film.fps).rounded()))
                let line = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: [
                    NSAttributedString.Key(kCTFontAttributeName as String): font,
                    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(srgbRed: 0.92, green: 0.92, blue: 0.92, alpha: 1)]))
                c.textPosition = CGPoint(x: x, y: y - 16); CTLineDraw(line, c)
            }
        }
        guard let out = c.makeImage() else { throw EditError("the sheet could not be made") }
        return out
    }

    /// The frames around a moment, side by side.
    public static func strip(_ film: SceneFilm, around t: Double, frames: Int = 5) throws -> CGImage {
        let n = max(1, min(frames, 20)), mid = Int((max(0, min(t.isFinite ? t : 0, film.seconds)) * film.fps).rounded())
        let first = max(0, min(mid - n / 2, film.frames - n))
        return try sheet(film, times: (first..<min(film.frames, first + n)).map { Double($0) / film.fps }, columns: n, width: min(8192, n * 400))
    }

    /// How much of two pictures differs (0 to 1) and the box around it, in the first one's pixels from the top left.
    public static func compare(_ a: CGImage, _ b: CGImage) -> (share: Double, box: CGRect) {
        let w = a.width, h = a.height
        func bytes(_ i: CGImage) -> [UInt8] {
            var d = [UInt8](repeating: 0, count: w * h * 4)
            d.withUnsafeMutableBytes { p in
                let c = CGContext(data: p.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: Painter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
                c?.draw(i, in: CGRect(x: 0, y: 0, width: w, height: h))
            }
            return d
        }
        let p = bytes(a), q = bytes(b)
        var n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1
        p.withUnsafeBufferPointer { p in q.withUnsafeBufferPointer { q in
            for y in 0..<h { for x in 0..<w {
                let i = (y * w + x) &* 4
                if abs(Int(p[i]) - Int(q[i])) > 8 || abs(Int(p[i + 1]) - Int(q[i + 1])) > 8 || abs(Int(p[i + 2]) - Int(q[i + 2])) > 8 || abs(Int(p[i + 3]) - Int(q[i + 3])) > 8 {
                    n += 1; x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
                }
            } }
        } }
        return (Double(n) / Double(w * h), x1 < 0 ? .zero : CGRect(x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1))
    }
}

// MARK: - looking

private final class Looker {
    /// One frame as looked at. `grid` is linear red, green, blue for each block of a small picture.
    struct Sample { let frame: Int; let grid: [Float]; let marks: [Mark] }
    private struct Note { var rule: String; var key: String; var serious: Bool; var frames: [Int: Double] = [:]; var worst = -Double.infinity; var say: (Double, String) -> String }

    let film: SceneFilm, painter: Painter
    private let W: Double, H: Double, fps: Double
    private var notes: [String: Note] = [:]
    private var order: [String] = []
    /// What was drawn at each frame looked at.
    private var marks: [Int: [Mark]] = [:]
    private var frames: [Int] = []
    /// Against the frame looked at before: share of blocks that changed a little, a lot, and the most any did.
    private var change: [Int: (some: Double, much: Double, most: Double)] = [:]
    private var blank: [Int: Bool] = [:]
    private var window: [Sample] = []
    /// Where each frame looked at stands in the list, and how many blocks a row of the small picture has.
    private var place: [Int: Int] = [:]
    private var across = 1
    /// Frames at which a thing had no size, to find long stretches of it.
    private var empties: [String: [(Int, String, String)]] = [:]
    private var grown = Set<String>()
    private var files: [String: Bool] = [:]
    private var slow: (worst: Double, frame: Int) = (0, 0)
    private var flashes = [Flash(), Flash()]

    init(_ film: SceneFilm) throws {
        self.film = film; painter = try Painter()
        W = film.size.width; H = film.size.height; fps = film.fps
    }

    /// Remembers that a rule is broken at a frame. `amount` is how badly: the worst of a run is told.
    func note(_ rule: String, _ key: String, _ frame: Int, _ serious: Bool, _ amount: Double = 0, _ say: @escaping (Double, String) -> String) {
        let id = "\(rule)|\(key)"
        if notes[id] == nil {
            if order.count >= 400 { return }
            notes[id] = Note(rule: rule, key: key, serious: serious, say: say); order.append(id)
        }
        if amount >= notes[id]!.worst { notes[id]!.say = say; notes[id]!.worst = amount }
        notes[id]!.frames[frame] = max(amount, notes[id]!.frames[frame] ?? -.infinity)
        if serious { notes[id]!.serious = true }
    }

    /// True when a frame that was looked at lies between two others and was fine.
    private func apart(_ a: Int, _ b: Int) -> Bool {
        guard b - a > 1, let i = place[a], let j = place[b] else { return b - a > 1 }
        return j - i > 1
    }

    private func clock(_ f: Int) -> String { String(format: "%.1fs", Double(f) / fps) }
    private func when(_ a: Int, _ b: Int) -> String { a == b ? "at \(clock(a))" : "from \(clock(a)) to \(clock(b + 1))" }

    func findings() -> [Finding] {
        var out: [Finding] = []
        for id in order {
            let n = notes[id]!
            var runs: [(Int, Int, Double)] = []
            for f in n.frames.keys.sorted() {
                let v = n.frames[f]!
                // Frames that were skipped over count as in the run.
                if let r = runs.last, !apart(r.1, f) { runs[runs.count - 1] = (r.0, f, max(r.2, v)) }
                else { runs.append((f, f, v)) }
            }
            for r in runs.prefix(5) { out.append(Finding(rule: n.rule, frame: r.0, until: r.1, text: n.say(r.2, when(r.0, r.1)), serious: n.serious)) }
        }
        return out.sorted { $0.serious != $1.serious ? $0.serious : $0.frame != $1.frame ? $0.frame < $1.frame : $0.rule < $1.rule }
    }

    // MARK: one frame

    func sample(_ f: Int) throws -> Sample {
        let t = Double(f) / fps
        let began = DispatchTime.now().uptimeNanoseconds
        var nodes: [JSON] = []
        do { nodes = try film.nodes(at: t) } catch {
            let m = (error as? EditError)?.message ?? error.localizedDescription
            note("script", "script", f, true) { _, when in "The script fails \(when): \(m)" }
        }
        // The very first call warms the engine up, so it is not timed.
        let took = Double(DispatchTime.now().uptimeNanoseconds - began) / 1e9
        if f > 0, took > slow.worst { slow = (took, f) }
        var count = 0
        nodes = tidy(nodes, f, &count, 0)
        if count > 4000 { note("too-many", "nodes", f, false, Double(count)) { v, when in "The script draws \(Int(v)) things in one frame \(when). Draw fewer, or use dots() for many small ones." } }
        var drawn: [Mark] = []
        var grid: [Float] = []
        do {
            let p = try paint(nodes, long: 160, marks: { drawn.append($0) })
            grid = Self.blocks(p.pixels, p.w, p.h); across = max(1, p.w / 2)
        } catch {
            let m = (error as? EditError)?.message ?? error.localizedDescription
            note("cannot-draw", m, f, true) { _, when in "A frame cannot be drawn \(when): \(m)." }
            grid = window.last?.grid ?? []
        }
        return Sample(frame: f, grid: grid, marks: drawn)
    }

    /// The picture at a small size, as linear light, top row first.
    private func paint(_ nodes: [JSON], long: Double, marks: ((Mark) -> Void)? = nil, background: JSON? = nil) throws -> (pixels: [Float], w: Int, h: Int, scale: Double) {
        let scale = min(1, long / max(W, H))
        let image = try painter.paint(nodes, background: background ?? film.background, size: film.size, scale: scale, things: film.things, pass: 0, passes: 1, marks: marks)
        let w = Int(image.extent.width), h = Int(image.extent.height)
        var p = [Float](repeating: 0, count: w * h * 4)
        p.withUnsafeMutableBytes { b in
            painter.context.render(image, toBitmap: b.baseAddress!, rowBytes: w * 16, bounds: image.extent, format: .RGBAf, colorSpace: CGColorSpace(name: CGColorSpace.linearSRGB)!)
        }
        return (p, w, h, scale)
    }

    /// Averages of two by two pixels.
    static func blocks(_ p: [Float], _ w: Int, _ h: Int) -> [Float] {
        let bw = max(1, w / 2), bh = max(1, h / 2)
        var out = [Float](repeating: 0, count: bw * bh * 3)
        out.withUnsafeMutableBufferPointer { o in p.withUnsafeBufferPointer { p in
            var k = 0
            for y in 0..<bh {
                var i = y &* 2 &* w &* 4
                let below = h > 1 ? w &* 4 : 0
                for _ in 0..<bw {
                    var c = 0
                    while c < 3 {
                        var v = (p[i &+ c] + p[i &+ 4 &+ c] + p[i &+ below &+ c] + p[i &+ below &+ 4 &+ c]) * 0.25
                        if !(v >= 0) { v = 0 } else if v > 1 { v = 1 }
                        o[k] = v; k &+= 1; c &+= 1
                    }
                    i &+= 8
                }
            }
        } }
        return out
    }

    /// The share of blocks that differ by more than `over`, as the eye sees it, and the most any differs.
    static func share(_ a: [Float], _ b: [Float], over: Float) -> (share: Double, most: Double) {
        guard a.count == b.count, !a.isEmpty else { return (0, 0) }
        var n = 0, most: Float = 0
        a.withUnsafeBufferPointer { a in b.withUnsafeBufferPointer { b in
            var i = 0
            while i < a.count {
                var d: Float = 0, c = 0
                while c < 3 {
                    let x = a[i &+ c], y = b[i &+ c]
                    if x != y { let e = abs(x.squareRoot() - y.squareRoot()); if e > d { d = e } }
                    c &+= 1
                }
                if d > over { n &+= 1 }
                if d > most { most = d }
                i &+= 3
            }
        } }
        return (Double(n) / Double(a.count / 3), Double(most))
    }

    // MARK: one after another

    func take(_ s: Sample) {
        place[s.frame] = frames.count; frames.append(s.frame); marks[s.frame] = s.marks
        if let l = window.last {
            let a = Self.share(l.grid, s.grid, over: 0.03), b = Self.share(l.grid, s.grid, over: 0.12)
            change[s.frame] = (a.share, b.share, a.most)
        }
        blank[s.frame] = Self.empty(s.grid, across)
        for i in 0..<2 where flashes[i].see(s.grid, s.frame, red: i == 1, window: max(2, Int(fps.rounded()))) {
            let red = i == 1
            note("flashing", red ? "red" : "light", s.frame, true, Double(flashes[i].most)) { v, when in
                "\(red ? "Red flashes" : "The picture flashes") \(String(format: "%g", v / 2)) times in a second \(when), which can cause seizures. Keep it to 3 a second, make the change smaller or cover less than a quarter of the picture." }
            // The whole of that second is flashing, not only its last frame.
            for f in frames.reversed() where f >= flashes[i].from { note("flashing", red ? "red" : "light", f, true, -1) { _, _ in "" } }
        }
        window.append(s)
        if window.count > 3 { window.removeFirst() }
        if window.count == 3 { flicker() }
    }

    /// Nothing stands out: a plain colour or a soft gradient has no edge anywhere.
    private static func empty(_ g: [Float], _ w: Int) -> Bool {
        let n = g.count / 3
        var edges = 0
        g.withUnsafeBufferPointer { g in
            for i in 0..<n where edges < 2 {
                var c = 0
                while c < 3 {
                    let v = g[i &* 3 &+ c].squareRoot()
                    if (i % w != 0 && abs(v - g[(i &- 1) &* 3 &+ c].squareRoot()) > 0.04) || (i >= w && abs(v - g[(i &- w) &* 3 &+ c].squareRoot()) > 0.04) { edges &+= 1; break }
                    c &+= 1
                }
            }
        }
        return edges < 2
    }

    /// The middle of three frames is unlike both, and they are like each other.
    private func flicker() {
        let a = window[0], b = window[1], c = window[2]
        guard b.frame == a.frame + 1, c.frame == b.frame + 1, a.grid.count == b.grid.count, b.grid.count == c.grid.count else { return }
        guard let ab = change[b.frame], let bc = change[c.frame], ab.much > 0.01, bc.much > 0.01 else { return }
        let ac = Self.share(a.grid, c.grid, over: 0.06).share
        if ac < min(ab.much, bc.much) * 0.25 {
            let f = b.frame
            note("flicker", "\(f)", f, false, ab.much) { v, when in "One frame differs from the frames around it \(when) (\(Int((v * 100).rounded()))% of the picture). Make it last longer or take it out." }
        }
    }

    func finishPictures() {
        if slow.worst > 0.1 {
            note("slow", "slow", slow.frame, false, slow.worst) { v, when in "The script takes \(Int(v * 1000)) ms for one frame \(when). Work fixed things out at the top, outside draw()." }
        }
        for (id, list) in empties where !grown.contains(id) {
            var run: [(Int, String, String)] = []
            func close() {
                if let a = run.first, let z = run.last, Double(z.0 - a.0 + 1) / fps > 1 {
                    for x in run { note("size", id, x.0, false) { _, when in "\(x.1) has a \(x.2) of zero \(when), so it cannot be seen. Give it a size or take it out." } }
                }
                run = []
            }
            for x in list.sorted(by: { $0.0 < $1.0 }) { if let z = run.last, apart(z.0, x.0) { close() }; run.append(x) }
            close()
        }
        // Empty stretches.
        let empties = frames.filter { blank[$0] == true }
        if empties.count == frames.count {
            for f in frames { note("empty", "all", f, true) { _, _ in "The whole film is blank: nothing can be seen. Draw something that stands out from the background." } }
        } else {
            for r in stretches({ blank[$0] == true }) where Double(r.1 - r.0 + 1) / fps > 1 {
                for f in frames where f >= r.0 && f <= r.1 { note("blank", "\(r.0)", f, false) { _, when in "The picture is blank \(when). Bring something in sooner or make the film shorter." } }
            }
        }
        // Frozen stretches with nothing to hear.
        let heard = film.score.isEmpty ? nil : try? film.sound()
        for r in stretches({ (change[$0]?.most ?? 1) < 0.006 }) where Double(r.1 - r.0 + 1) / fps > 4 {
            if empties.count == frames.count { break }
            if let heard, Self.loud(heard.left, heard.right, Double(r.0) / fps, Double(r.1) / fps) > 0.003 { continue }
            for f in frames where f >= r.0 && f <= r.1 { note("frozen", "\(r.0)", f, false) { _, when in "Nothing moves and nothing is heard \(when). Add some movement or sound, or shorten it." } }
        }
        // Sudden changes nobody declared.
        for (i, f) in frames.enumerated() where i > 0 && frames[i - 1] == f - 1 {
            guard let c = change[f], c.much > 0.35 else { continue }
            if film.cuts.contains(where: { abs($0 * fps - Double(f)) < 1.01 }) { continue }
            let before = change[f - 1]?.much ?? 0, after = change[f + 1]?.much ?? 0
            if before > c.much * 0.35 || after > c.much * 0.35 { continue }
            if notes.keys.contains(where: { $0.hasPrefix("flicker|") && ($0 == "flicker|\(f)" || $0 == "flicker|\(f - 1)") }) || notes.values.contains(where: { $0.rule == "flashing" && $0.frames[f] != nil }) { continue }
            note("jump", "\(f)", f, false) { _, _ in "The picture changes all at once at \(String(format: "%.2f", Double(f) / self.fps))s. If that is meant, declare it with cut(\(String(format: "%.3f", Double(f) / self.fps))); if not, ease it in." }
        }
    }

    /// Runs of frames that pass, as first and last.
    private func stretches(_ pass: (Int) -> Bool) -> [(Int, Int)] {
        var out: [(Int, Int)] = [], open: Int?
        for (i, f) in frames.enumerated() {
            if pass(f) { if open == nil { open = f }; if i == frames.count - 1 { out.append((open!, f)) } }
            else if let o = open { out.append((o, frames[i - 1])); open = nil }
        }
        return out
    }

    func cuts(_ at: [Int]) {
        for f in at {
            guard let c = change[f], marks[f - 1] != nil else { continue }
            if c.some < 0.004 { note("empty-cut", "\(f)", f, false) { _, _ in "A cut is declared at \(self.clock(f)) but nothing changes there. Move the cut to where the picture changes, or take it out." } }
        }
    }

    func seam() {
        guard frames.count > 2 else { return }
        let end = film.frames - 1
        guard let a = try? sample(0), let z = try? sample(end) else { return }
        let seam = Self.share(z.grid, a.grid, over: 0.08).share
        // As much change as between any two frames near the seam is just movement.
        let near = [end, end - 1, 1, 2].compactMap { change[$0]?.some }.max() ?? 0
        if seam > max(0.01, near * 2) {
            note("loop", "seam", end, false, seam) { v, _ in "The loop shows its seam: the last frame and the first differ in \(Int((v * 100).rounded()))% of the picture. Make things end where they began." }
        }
    }

    // MARK: words

    /// A text mark's box, drawn in closer to the letters: the line has room above capitals and below the baseline.
    private func ink(_ m: Mark) -> CGRect {
        let top = m.size * 0.18, bottom = m.text.contains(where: { "gjpqy,;()[]{}_|$@Q".contains($0) }) ? 0 : m.size * 0.16
        return CGRect(x: m.box.minX, y: m.box.minY + top, width: m.box.width, height: max(1, m.box.height - top - bottom))
    }

    private func quote(_ s: String) -> String {
        let one = s.replacingOccurrences(of: "\n", with: " ")
        return "\"\(one.count > 32 ? String(one.prefix(29)) + "..." : one)\""
    }

    private func near(_ a: Mark, _ b: Mark, _ slack: Double) -> Bool {
        abs(a.box.midX - b.box.midX) <= slack && abs(a.box.midY - b.box.midY) <= slack && abs(a.box.width - b.box.width) <= slack * 2 && abs(a.box.height - b.box.height) <= slack * 2
    }

    /// Standing still: at the same place a short while before or after. Movement in and out passes through without it.
    private func settled(_ m: Mark, _ i: Int) -> Bool {
        let f = frames[i], reach = max(1, Int((fps * 0.15).rounded())), slack = max(2, W * 0.002)
        for d in [reach, -reach] {
            var j = i
            while j + (d > 0 ? 1 : -1) >= 0, j + (d > 0 ? 1 : -1) < frames.count, abs(frames[j] - f) < abs(d) { j += d > 0 ? 1 : -1 }
            if abs(frames[j] - f) >= abs(d), marks[frames[j]]!.contains(where: { $0.kind == "text" && $0.text == m.text && near($0, m, slack) }) { return true }
        }
        // A film too short to compare.
        return film.frames <= reach * 2
    }

    private struct Broken { var frame: Int; var still: Bool; var amount: Double; var say: (Double, String) -> String }

    func words() {
        let safe = CGRect(x: W * 0.05, y: H * 0.05, width: W * 0.9, height: H * 0.9), frame = CGRect(x: 0, y: 0, width: W, height: H)
        let small = min(W, H) * 0.022
        var everInside = Set<String>()
        for f in frames { for m in marks[f]! where m.kind == "text" && frame.intersects(ink(m)) { everInside.insert(m.text) } }
        var broken: [String: (rule: String, serious: Bool, list: [Broken])] = [:]
        var keys: [String] = []
        func add(_ rule: String, _ key: String, _ serious: Bool, _ b: Broken) {
            let id = "\(rule)|\(key)"
            if broken[id] == nil { broken[id] = (rule, serious, []); keys.append(id) }
            broken[id]!.list.append(b)
        }
        for (i, f) in frames.enumerated() {
            let texts = marks[f]!.filter { $0.kind == "text" && !$0.loose && $0.opacity >= 0.25 && !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            if texts.isEmpty { continue }
            let still = texts.map { settled($0, i) }
            for (j, m) in texts.enumerated() {
                let b = ink(m), name = quote(m.text)
                let sides: [(String, Double)] = [("left", Double(-b.minX)), ("right", Double(b.maxX) - W), ("top", Double(-b.minY)), ("bottom", Double(b.maxY) - H)]
                let worst = sides.max { $0.1 < $1.1 }!
                if !frame.intersects(b) {
                    if !everInside.contains(m.text) { add("outside", m.text, true, Broken(frame: f, still: still[j], amount: 1, say: { _, when in "The words \(name) are outside the picture \(when). Move them inside \(Int(self.W)) by \(Int(self.H))." })) }
                } else if worst.1 > 1.5 {
                    add("cut-off", "\(m.text)|\(worst.0)", true, Broken(frame: f, still: still[j], amount: worst.1, say: { v, when in
                        "The words \(name) run \(Int(v.rounded())) pixels past the \(worst.0) edge \(when). Make them smaller or move them \(["left": "right", "right": "left", "top": "down", "bottom": "up"][worst.0]!)." }))
                } else {
                    let margins: [(String, Double)] = [("left", Double(safe.minX - b.minX)), ("right", Double(b.maxX - safe.maxX)), ("top", Double(safe.minY - b.minY)), ("bottom", Double(b.maxY - safe.maxY))]
                    let out = margins.max { $0.1 < $1.1 }!
                    if out.1 > 2 { add("title-safe", "\(m.text)|\(out.0)", false, Broken(frame: f, still: still[j], amount: out.1, say: { v, when in
                        "The words \(name) come within \(Int((out.0 == "left" || out.0 == "right" ? self.W * 0.05 - v : self.H * 0.05 - v).rounded())) pixels of the \(out.0) edge \(when). Keep words 5% in from every edge: screens may cut that off." })) }
                }
                if m.size > 0, m.size < small - 0.5 {
                    add("small", m.text, false, Broken(frame: f, still: still[j], amount: small - m.size, say: { v, when in
                        "The words \(name) are only \(Int((small - v).rounded())) pixels high \(when). Use a size of at least \(Int(small.rounded(.up))) for this film." }))
                }
                for k in (j + 1)..<max(j + 1, texts.count) where m.opacity >= 0.35 && texts[k].opacity >= 0.35 {
                    let n = texts[k], c = ink(n), cross = b.intersection(c)
                    if cross.isNull || cross.width < 2 || cross.height < 2 { continue }
                    // The same words laid on themselves are a shadow or an offset, not a clash.
                    if m.text == n.text && near(m, n, m.size * 0.25) { continue }
                    let part = cross.width * cross.height / max(1, min(b.width * b.height, c.width * c.height))
                    if part < 0.08 { continue }
                    let other = quote(n.text)
                    add("overlap", "\(m.text)|\(n.text)", true, Broken(frame: f, still: still[j] && still[k], amount: part, say: { _, when in "The words \(name) lie over the words \(other) \(when). Move one, or show them one after the other." }))
                }
            }
        }
        // Passing by while moving is fine. Standing wrong for a quarter second, or being wrong for over a second, is not.
        for id in keys {
            let b = broken[id]!
            var run: [Broken] = []
            func close() {
                guard let a = run.first, let z = run.last else { return }
                let still = run.filter(\.still), all = Double(z.frame - a.frame + 1) / fps
                let stood = still.first.map { Double(still.last!.frame - $0.frame + 1) / fps } ?? 0
                if stood >= min(0.25, film.seconds * 0.8) || all > 1 {
                    for x in all > 1 ? run : still { note(b.rule, String(id.dropFirst(b.rule.count + 1)), x.frame, b.serious, x.amount, x.say) }
                }
                run = []
            }
            for x in b.list {
                if let z = run.last, apart(z.frame, x.frame) { close() }
                run.append(x)
            }
            close()
        }
        reading()
    }

    /// Every piece of words has to stay long enough to be read.
    private func reading() {
        struct Track { var text: String; var box: CGRect; var first: Int; var last: Int; var held: Double; var seen: Int }
        var tracks: [Track] = []
        // A counter is one text whatever it counts.
        func plain(_ s: String) -> String { s.replacingOccurrences(of: "[0-9]+([.,:][0-9]+)*", with: "0", options: .regularExpression) }
        for (i, f) in frames.enumerated() {
            let lasts = Double((i + 1 < frames.count ? frames[i + 1] : film.frames) - f) / fps
            for m in marks[f]! where m.kind == "text" && !m.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let read = !m.loose && m.opacity >= 0.8 && CGRect(x: 0, y: 0, width: W, height: H).contains(CGPoint(x: m.box.midX, y: m.box.midY))
                let text = plain(m.text)
                // The same words, or words being typed or changed in the same place.
                var at = tracks.lastIndex { $0.text == text && $0.seen >= i - 1 }
                if at == nil { at = tracks.lastIndex { $0.seen >= i - 1 && $0.seen < i && (text.hasPrefix($0.text) || $0.text.hasPrefix(text)) && abs($0.box.midY - m.box.midY) < m.size && abs($0.box.midX - m.box.midX) < max($0.box.width, m.box.width) } }
                if let k = at {
                    if text.count > tracks[k].text.count { tracks[k].text = text }
                    let new = tracks[k].seen < i
                    tracks[k].box = m.box; tracks[k].seen = i; tracks[k].last = f
                    if read && new { tracks[k].held += lasts }
                } else if !m.loose || m.opacity > 0 {
                    // Words that are marked loose by the script and never settle are not for reading.
                    tracks.append(Track(text: text, box: m.box, first: f, last: f, held: read ? lasts : 0, seen: i))
                }
            }
        }
        var loose = Set<String>(), solid = Set<String>()
        for f in frames { for m in marks[f]! where m.kind == "text" { if m.loose { loose.insert(plain(m.text)) } else { solid.insert(plain(m.text)) } } }
        for t in tracks {
            // Never settled at all, or decoration: faint words and words that are loose throughout.
            if !solid.contains(t.text) { continue }
            let count = t.text.split(whereSeparator: \.isWhitespace).count
            let need = max(0.6, Double(count) / 3.5)
            if t.held >= need - 0.5 / fps { continue }
            let strongest = frames.filter { $0 >= t.first && $0 <= t.last }.flatMap { marks[$0]!.filter { $0.kind == "text" && plain($0.text) == t.text }.map(\.opacity) }.max() ?? 0
            if strongest < 0.5 { continue }
            let name = quote(t.text), held = t.held
            for f in frames where f >= t.first && f <= t.last {
                note("too-brief", "\(t.text)|\(t.first)", f, false) { _, when in
                    "The words \(name) can be read for only \(String(format: "%.1f", held))s \(when). Keep them still and solid for at least \(String(format: "%.1f", need))s." }
            }
        }
    }

    // MARK: contrast

    /// Measured from pictures: where the letters are comes from a plain white drawing of them alone,
    /// their colour and what touches them from the real frame, so outlines and shadows count.
    func contrast() throws {
        var groups: [String: [(Int, Mark)]] = [:], order: [String] = []
        for (i, f) in frames.enumerated() {
            for m in marks[f]! where m.kind == "text" && !m.loose && m.opacity >= 0.8 && settled(m, i) {
                let key = "\(m.text)|\(Int(m.box.midX / 40))|\(Int(m.box.midY / 40))"
                if groups[key] == nil { groups[key] = []; order.append(key) }
                groups[key]!.append((f, m))
            }
        }
        var budget = 60
        for key in order {
            let list = groups[key]!
            // Gone within a moment: too brief to read, which is said elsewhere, or on its way out.
            if Double(list.last!.0 - list.first!.0) / fps < 0.3, Double(film.frames) / fps > 1 { continue }
            // The start, the middle and the end, and every second or so of a long stay.
            let n = max(3, min(8, Int(Double(list.count) / fps)))
            let picks = Set((0..<n).map { Int((Double($0) * Double(list.count - 1) / Double(n - 1)).rounded()) }).sorted()
            var bad: [(Int, Double, Double)] = []
            let soon = max(1, Int(fps * 0.3))
            func fine(_ p: Int) throws -> Bool { let (f, m) = list[p]; guard let r = try ratio(f, m) else { return true }; return r >= (m.size < min(W, H) * 0.045 ? 4.5 : 3) }
            for p in picks where budget > 0 {
                budget -= 1
                let (f, m) = list[p]
                // Words on their way in or out are not there to be read yet: a moment further in decides.
                if list.count > soon * 3, p == 0 || p == list.count - 1, try !fine(p), try fine(p == 0 ? soon : p - soon) { continue }
                if let r = try ratio(f, m) { let need = m.size < min(W, H) * 0.045 ? 4.5 : 3.0; if r < need { bad.append((f, r, need)) } }
            }
            // Never readable: said by its best moment. Readable now and then: by its worst.
            guard let worst = bad.count == picks.count ? bad.max(by: { $0.1 < $1.1 }) : bad.min(by: { $0.1 < $1.1 }) else { continue }
            let name = quote(list[0].1.text)
            let from = bad.first!.0, to = bad.count == picks.count ? list.last!.0 : bad.last!.0
            for f in frames where f >= (bad.count == picks.count ? list.first!.0 : from) && f <= to {
                note("contrast", key, f, worst.1 < 2) { _, when in
                    "The words \(name) are hard to see against what is behind them \(when) (contrast \(String(format: "%.1f", worst.1)) to 1, needs \(String(format: "%g", worst.2))). Change their colour, or give them an outline, a shadow or a box behind." }
            }
        }
    }

    private func ratio(_ f: Int, _ m: Mark) throws -> Double? {
        var count = 0
        let nodes = tidy((try? film.nodes(at: Double(f) / fps)) ?? [], f, &count, 0)
        // Large enough that the letters have an inside.
        let long = max(640, min(1600, 28 / max(1, m.size) * max(W, H)))
        guard let real = try? paint(nodes, long: long), let alone = try? paint(isolate(nodes, m.text, 0), long: long, background: .str("#000000")), real.w == alone.w, real.h == alone.h else { return nil }
        let s = real.scale, r = max(2, Int((m.size * s * 0.045).rounded()))
        let x0 = max(0, Int(m.box.minX * s) - r), x1 = min(real.w, Int((m.box.maxX * s).rounded(.up)) + r)
        let y0 = max(0, Int(m.box.minY * s) - r), y1 = min(real.h, Int((m.box.maxY * s).rounded(.up)) + r)
        let w = x1 - x0, h = y1 - y0
        if w < 4 || h < 4 { return nil }
        var cover = [Float](repeating: 0, count: w * h), lum = cover
        for y in 0..<h { for x in 0..<w {
            let i = ((y + y0) * real.w + x + x0) * 4
            cover[y * w + x] = alone.pixels[i]
            lum[y * w + x] = max(0, min(1, 0.2126 * real.pixels[i] + 0.7152 * real.pixels[i + 1] + 0.0722 * real.pixels[i + 2]))
        } }
        var core: [Float] = [], ring: [Float] = []
        // Spread the letters sideways, then up and down, to find what lies next to them.
        var wide = [Bool](repeating: false, count: w * h), close = wide
        for y in 0..<h { for x in 0..<w where cover[y * w + x] > 0.6 { for k in max(0, x - r)...min(w - 1, x + r) { wide[y * w + k] = true } } }
        for y in 0..<h { for x in 0..<w where wide[y * w + x] { for k in max(0, y - r)...min(h - 1, y + r) { close[k * w + x] = true } } }
        for i in 0..<w * h {
            if cover[i] > 0.6 { core.append(lum[i]) } else if close[i] && cover[i] < 0.08 { ring.append(lum[i]) }
        }
        if core.count < 8 || ring.count < 8 { return nil }
        core.sort()
        let ink = Double(core[core.count / 2])
        let all = ring.map { v -> Double in let v = Double(v); return (max(v, ink) + 0.05) / (min(v, ink) + 0.05) }.sorted()
        // The worst fifth of the surroundings is what makes a letter hard to make out.
        return all[all.count / 5]
    }

    /// Only the words that say `text`, in plain white, where they stand.
    private func isolate(_ nodes: [JSON], _ text: String, _ depth: Int) -> [JSON] {
        if depth > 40 { return [] }
        return nodes.compactMap { n in
            var n = n
            for k in ["blur", "glow", "shadow", "mix", "effects", "tint", "stroke", "hot"] { n[k] = nil }
            if n.words("k") == "group" { n["opacity"] = nil; n["children"] = .arr(isolate(n["children"]?.array ?? [], text, depth + 1)); return n }
            guard n.words("k") == "text", String(n.words("text").prefix(5000)) == text else { return nil }
            n["opacity"] = nil; n["fill"] = .str("#ffffff")
            return n
        }
    }

    // MARK: values

    private static let common = "k x y turn scale scaleX scaleY skew opacity loose blur blurAngle glow shadow mix mask effects tint maskOut"
    private static let inked = " fill stroke width cap join dash dashAt trim even"
    /// The options each kind of thing understands. A scene's own are not listed, so it is not checked.
    private static let options: [String: Set<String>] = [
        "group": " children clip fromX fromY zoom", "rect": inked + " w h round", "ellipse": inked + " w h r",
        "star": inked + " points r inner", "path": inked + " d smooth closed", "dots": " list fill r",
        "text": inked + " text size weight font spacing leading align width italic reveal wave hot hotFill outside wrap",
        "image": " src w h round fit person key range", "video": " src t w h round fit person key range", "shader": " code t w h round a b c d", "sim": " sim t w h round", "scene": ""
    ].mapValues { Set((common + $0).split(separator: " ").map(String.init)) }
    private static let numbers: Set<String> = ["x", "y", "w", "h", "r", "size", "width", "opacity", "scale", "scaleX", "scaleY", "turn", "skew", "blur", "blurAngle", "round", "points", "inner", "weight", "spacing", "leading", "fromX", "fromY", "zoom", "dashAt", "t"]
    private static let effects = ["grade", "bloom", "pixels", "halftone", "grain", "vignette", "split", "rays", "bulge", "twirl", "ripple", "posterize", "mono", "invert", "edges", "lut"]
    private static let mixes = ["add", "screen", "multiply", "overlay", "soft", "difference", "darken", "lighten", "dodge", "burn", "normal"]

    private static func nearest(_ s: String, _ list: [String]) -> String? {
        func steps(_ a: [Character], _ b: [Character]) -> Int {
            if a.isEmpty || b.isEmpty { return max(a.count, b.count) }
            var row = Array(0...b.count)
            for i in 1...a.count {
                var corner = row[0]; row[0] = i
                for j in 1...b.count { let old = row[j]; row[j] = min(row[j] + 1, row[j - 1] + 1, corner + (a[i - 1] == b[j - 1] ? 0 : 1)); corner = old }
            }
            return row[b.count]
        }
        // What other drawing languages call them.
        let others = ["color": "fill", "colour": "fill", "rotate": "turn", "rotation": "turn", "radius": "round", "alpha": "opacity", "fontSize": "size", "fontWeight": "weight", "lineWidth": "width", "strokeWidth": "width", "height": "h", "borderRadius": "round", "background": "fill", "anchor": "align", "letterSpacing": "spacing", "lineHeight": "leading", "maxWidth": "wrap"]
        if let o = others[s], list.contains(o) { return o }
        let best = list.sorted().map { ($0, steps(Array(s.lowercased().prefix(40)), Array($0.lowercased()))) }.min { $0.1 < $1.1 }
        return best.flatMap { $0.1 <= max(1, s.count / 3) ? $0.0 : nil }
    }

    private static func readable(_ j: JSON) -> Bool {
        if j.isNull { return true }
        if let a = j.array { return a.count >= 3 && a.allSatisfy { $0.double != nil } }
        if let s = j.string { let h = s.replacingOccurrences(of: "#", with: ""); return [3, 4, 6, 8].contains(h.count) && h.allSatisfy(\.isHexDigit) }
        if j["gradient"] != nil { let c = j["colors"]?.array ?? []; return c.count >= 2 && c.allSatisfy(readable) }
        return false
    }

    /// Says what is wrong with the values, and takes out what would stop the whole frame from being drawn.
    private func tidy(_ nodes: [JSON], _ f: Int, _ count: inout Int, _ depth: Int) -> [JSON] {
        if depth > 40 { return nodes }
        var out: [JSON] = []
        for var n in nodes {
            count += 1
            if count > 20_000 { break }
            guard let kind = n["k"]?.string else {
                note("option", "k", f, true) { _, when in "Something \(when) has an option called k, which is taken for the kind of thing. Put it inside reveal: { how, k }." }
                continue
            }
            guard let known = Self.options[kind] else {
                note("unknown-kind", kind, f, true) { _, when in "There is nothing called \(kind) to draw \(when)." }
                continue
            }
            let what = kind == "text" ? "The words \(quote(n.words("text")))" : "A \(kind)"
            for p in n.pairs ?? [] {
                if kind != "scene" && !known.contains(p.k) {
                    let near = Self.nearest(p.k, known.subtracting(["k"]).sorted())
                    note("unknown-option", "\(kind).\(p.k)", f, false) { _, when in "\(kind) has no option called \(p.k.prefix(30)) (\(when)).\(near.map { " Did you mean \($0)?" } ?? " Take it out.")" }
                }
                // A circle given by w alone or nothing at all leaves these empty, which is harmless.
                if Self.numbers.contains(p.k), p.v.double == nil, !(kind == "ellipse" && (p.k == "w" || p.k == "h") && n["r"] == nil) {
                    note("bad-number", "\(kind).\(p.k)", f, true) { _, when in "\(what) has \(p.k) that is not a finite number \(when). Check the sum that makes it, for a division by zero or a missing value." }
                }
            }
            if let a = n["opacity"]?.double, a < -0.02 || a > 1.02 {
                note("opacity", "\(kind)|\(n.words("text"))", f, false, abs(a)) { _, when in "\(what) has an opacity of \(String(format: "%.2f", a)) \(when). Keep it from 0 to 1." }
            }
            for k in ["fill", "stroke", "hotFill", "tint"] { if let c = n[k], !Self.readable(c) { badColor(c, "\(what)", k, f) } }
            for k in ["glow", "shadow"] { if let c = n[k]?["color"], !Self.readable(c) { badColor(c, "\(what)", "\(k) colour", f) } }
            if let m = n["mix"]?.string, !Self.mixes.contains(m) { unknown("mix", m, Self.mixes, f) }
            var fine: [JSON] = []
            for e in n["effects"]?.array ?? [] { let k = e.words("kind"); if Self.effects.contains(k) { fine.append(e) } else { unknown("effect", k, Self.effects, f) } }
            if n["effects"] != nil { n["effects"] = .arr(fine) }
            sized(n, kind, what, f)
            if kind == "text", let w = Type.wrap(n), w < n.number("size", 80) {
                note("wrap", n.words("text"), f, true) { _, when in "\(what) wrap at \(Int(w)), which breaks the line after every letter or so \(when). Take wrap out, or give the length of a line in pixels." }
            }
            switch kind {
            case "group":
                n["children"] = .arr(tidy(n["children"]?.array ?? [], f, &count, depth + 1))
                if let m = n["mask"]?.array { n["mask"] = .arr(tidy(m, f, &count, depth + 1)) }
            case "image":
                let src = n.words("src")
                if files[src] == nil { files[src] = (try? film.things.file(src)).flatMap { CIImage(contentsOf: $0) } != nil }
                if files[src] != true {
                    note("missing-picture", src, f, true) { _, when in "The picture \"\(src.prefix(60))\" \(when) is not there or cannot be read. Put it beside the film." }
                    continue
                }
            case "dots":
                let list = n["list"]?.array ?? []
                if list.count > 50_000 { note("too-many", "dots", f, false, Double(list.count)) { v, when in "\(Int(v)) dots in one go \(when) is slow to draw. Use fewer." } }
                if list.prefix(5000).contains(where: { $0.array?.contains(.null) ?? false }) { note("bad-number", "dots.list", f, true) { _, when in "Some dots have a place that is not a finite number \(when)." } }
            case "path":
                if n["d"]?.array?.contains(where: { $0.array?.contains(.null) ?? false }) == true { note("bad-number", "path.d", f, true) { _, when in "A path has a point that is not a finite number \(when)." } }
            default: break
            }
            out.append(n)
        }
        return out
    }

    private func badColor(_ c: JSON, _ what: String, _ where_: String, _ f: Int) {
        let shown = c.string.map { "\"\($0.prefix(20))\"" } ?? "given"
        note("colour", "\(where_)|\(shown)", f, true) { _, when in "\(what) has a \(where_) \(shown) that cannot be read \(when). Write colours as #rgb, #rrggbb or #rrggbbaa." }
    }
    private func unknown(_ what: String, _ name: String, _ list: [String], _ f: Int) {
        let near = Self.nearest(name, list)
        note("unknown-option", "\(what).\(name)", f, false) { _, when in "There is no \(what) called \(name.prefix(30)) (\(when)).\(near.map { " Did you mean \($0)?" } ?? " The ones there are: \(list.joined(separator: ", ")).")" }
    }

    /// Nothing to see: never any size, for more than a second (waiting to grow is fine), or less than none.
    private func sized(_ n: JSON, _ kind: String, _ what: String, _ f: Int) {
        let keys: [String]
        switch kind { case "rect", "image", "sim", "scene": keys = ["w", "h"]; case "ellipse": keys = ["w", "h"]; case "star": keys = ["r"]; case "text": keys = ["size"]; default: return }
        for k in keys {
            guard let v = n[k]?.double else { continue }
            let id = "\(kind).\(k)|\(n.words("text"))|\(Int(n.number("x", 0))),\(Int(n.number("y", 0)))"
            if v > 0 { grown.insert(id); continue }
            if v < -0.001 { note("size", id, f, false) { _, when in "\(what) has a \(k) below zero \(when)." } }
            else { empties[id, default: []].append((f, what, k)) }
        }
    }
    // MARK: sound

    private static func loud(_ l: [Float], _ r: [Float], _ from: Double, _ to: Double) -> Float {
        let a = max(0, min(l.count, Int(from * Synth.rate))), b = max(a, min(l.count, r.count, Int(to * Synth.rate)))
        var sum: Float = 0
        l.withUnsafeBufferPointer { l in r.withUnsafeBufferPointer { r in var i = a; while i < b { sum += l[i] * l[i] + r[i] * r[i]; i &+= 1 } } }
        return b > a ? (sum / Float(2 * (b - a))).squareRoot() : 0
    }

    func listen(_ l: [Float], _ r: [Float], loop: Bool) {
        let n = min(l.count, r.count)
        if n == 0 { return }
        var peak: Float = 0, run = 0, first = -1, clipped = 0, broken = false
        l.withUnsafeBufferPointer { l in r.withUnsafeBufferPointer { r in
            for i in 0..<n {
                let v = max(abs(l[i]), abs(r[i]))
                if !v.isFinite { broken = true }
                if v > peak { peak = v }
                if v >= 0.999 { run += 1; if run >= 3 { clipped += 1; if first < 0 { first = i } } } else { run = 0 }
            }
        } }
        let end = film.frames - 1
        if broken { note("sound", "broken", 0, true) { _, _ in "The sound has values that are not numbers. Check the numbers given to sound()." } }
        if !film.score.isEmpty && peak < 0.001 {
            note("silent", "silent", 0, false) { _, _ in "Sounds are written but nothing can be heard. Check their times are inside the film and their volume is not zero." }
        }
        if clipped > 0 {
            let f = min(end, Int(Double(first) / Synth.rate * fps)), count = clipped
            note("clipping", "clipping", f, true) { _, _ in "The sound clips \(self.clock(f)) and on (\(count) samples at full level). Turn the loudest sounds down." }
        }
        let tail = (max(0, n - 96)..<n).map { max(abs(l[$0]), abs(r[$0])) }.max() ?? 0
        if loop ? abs(l[n - 1] - l[0]) > 0.1 || abs(r[n - 1] - r[0]) > 0.1 : tail > 0.05 {
            note("click", "click", end, false) { _, _ in loop ? "The sound jumps where the loop starts again, which clicks. Fade the last sounds out." : "The sound is cut off while still loud at the end, which clicks. End the last sounds earlier or fade them out." }
        }
    }

    /// A sharp sound wants something to see.
    func hits(_ cuts: [Int]) {
        let sharp: Set<String> = ["hit", "impact", "strike", "click", "pop", "kick"]
        for n in film.score.prefix(2000) {
            let kind = n.words("kind"), f = Int((n.number("at", 0) * fps).rounded())
            guard sharp.contains(kind), f > 0, f < film.frames else { continue }
            // A kick keeps time on its own; it is only asked to show at a cut.
            if kind == "kick" && !cuts.contains(where: { abs($0 - f) <= 2 }) { continue }
            var seen = 0, moved = false
            for g in (f - 2)...(f + 2) { if marks[g - 1] != nil, let c = change[g] { seen += 1; if c.most > 0.02 { moved = true } } }
            if seen > 0 && !moved {
                note("hit", "\(kind)|\(f)", f, false) { _, _ in "A \(kind) is heard at \(self.clock(f)) but nothing changes in the picture. Move something on that beat, or move the sound." }
            }
        }
    }

    // MARK: flashing

    /// The rule for flashing light (WCAG 2.3.1): a flash is a rise and a fall in brightness of a tenth or more where the dark side is under 0.8,
    /// or the same into and out of strong red; more than three a second over a quarter of the picture is harmful.
    private struct Flash {
        var low: [Float] = [], high: [Float] = [], way: [Int8] = [], up: [Int] = [], down: [Int] = []
        var turns: [Int] = [], last = 0, most = 0, from = 0

        mutating func see(_ g: [Float], _ f: Int, red: Bool, window: Int) -> Bool {
            let n = g.count / 3
            if n == 0 { return false }
            let fresh = low.count != n
            if fresh { low = [Float](repeating: 0, count: n); high = low; way = [Int8](repeating: 0, count: n); up = [Int](repeating: -100, count: n); down = up }
            var ups = 0, downs = 0
            g.withUnsafeBufferPointer { g in
                for i in 0..<n {
                    let r = g[i &* 3], gr = g[i &* 3 &+ 1], b = g[i &* 3 &+ 2]
                    let v: Float, step: Float
                    if red {
                        // How red, counted only where the colour is nearly all red.
                        v = r >= 0.8 * (r + gr + b) && r > 0 ? max(0, r - gr - b) * 320 : 0; step = 20
                    } else { v = 0.2126 * r + 0.7152 * gr + 0.0722 * b; step = 0.1 }
                    if fresh { low[i] = v; high[i] = v; continue }
                    let w = way[i]
                    if w >= 0 && v > high[i] { high[i] = v }
                    if w <= 0 && v < low[i] { low[i] = v }
                    if w <= 0 && v - low[i] >= step && (red || low[i] < 0.8) { way[i] = 1; high[i] = v; up[i] = f }
                    else if w >= 0 && high[i] - v >= step && (red || v < 0.8) { way[i] = -1; low[i] = v; down[i] = f }
                    if f - up[i] < 3 { ups &+= 1 }
                    if f - down[i] < 3 { downs &+= 1 }
                }
            }
            while let t = turns.first, t <= f - window { turns.removeFirst() }
            let area = n / 4
            if ups >= area && last != 1 { last = 1; turns.append(f) }
            else if downs >= area && last != -1 { last = -1; turns.append(f) }
            else { return false }
            if turns.count < 7 { return false }
            most = turns.count; from = turns[0]
            return true
        }
    }
}
