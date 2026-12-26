// The ready-made pieces and the example films: that they draw at any time, in both shapes of film, with their words inside.
import AppKit
import MontartCore
@testable import MontartScene
import XCTest

/// One call of every piece, with what it needs to stand by itself. `t` is its own time.
private let samples: [(String, String)] = [
    ("title", "title(t, { kicker: 'Montart', text: 'Say what is wrong. Watch it change.', sub: 'A free video editor for the Mac.' })"),
    ("subtitle", "subtitle(t, { words: speech('Every word is lit as it is said, two lines at a time, and never cut off.', 0) })"),
    ("lowerThird", "lowerThird(t, { name: 'Alex Rivera', role: 'Editor and narrator' })"),
    ("kinetic", "kinetic(t, { mode: 'stack', words: 'CUT|ON THE|BEAT', every: 0.5 })"),
    ("counter", "counter(t, { to: 1284500, prefix: '$', label: 'frames looked over', roll: true, dur: 2 })"),
    ("bigNumber", "bigNumber(t, { to: 98.6, decimals: 1, suffix: '%', label: 'on time' })"),
    ("quote", "quote(t, {})"),
    ("list", "list(t, { title: 'Three moves', items: ['Watch the film through', 'Say what is wrong with it', 'Undo what you do not like'] })"),
    ("marquee", "marquee(t, { rows: 4 })"),
    ("highlight", "highlight(t, {})"),
    ("underline", "underline(t, { text: 'Cut less, but cut better', mark: 'better' })"),
    ("typewriter", "typewriter(t, { text: 'Start with a sentence. The rest of the film follows from it.' })"),
    ("scramble", "scramble(t, {})"),
    ("wordSwap", "wordSwap(t, {})"),
    ("glitch", "glitch(t, {})"),
    ("credits", "credits(t, { from: H * 0.75, speed: 40 })"),
    ("endCard", "endCard(t, { url: 'Open source, free for good' })"),
    ("chapter", "chapter(t, { number: 2, title: 'The part where it all comes together' })"),
    ("outlineFill", "outlineFill(t, {})"),
    ("pathText", "pathText(t, {})"),
    ("barChart", "barChart(t, { title: 'Where an hour goes', note: 'Minutes', unit: ' min' })"),
    ("racingBars", "racingBars(t, { title: 'What gets used' })"),
    ("lineChart", "lineChart(t, { title: 'Films finished', labels: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug'], compare: [10,12,14,17,19,22,25,28] })"),
    ("areaChart", "areaChart(t, { title: 'Minutes watched', values: [120, 340, 280, 610, 900, 1240] })"),
    ("donut", "donut(t, { title: 'Where the time goes' })"),
    ("progress", "progress(t, {})"),
    ("ring", "ring(t, { label: 'of the film is checked' })"),
    ("timeline", "timeline(t, { title: 'One week, one film' })"),
    ("table", "table(t, { title: 'What you can export', hot: 1 })"),
    ("compare", "compare(t, {})"),
    ("stats", "stats(t, {})"),
    ("dotMap", "dotMap(t, { title: 'Made anywhere' })"),
    ("gauge", "gauge(t, { unit: '%', label: 'of the voice is clear' })"),
    ("browser", "browser(t, {})"),
    ("phone", "phone(t, {})"),
    ("laptop", "laptop(t, {})"),
    ("terminal", "terminal(t, {})"),
    ("codeWindow", "codeWindow(t, { highlight: [3] })"),
    ("cursor", "button(t, { x: W * 0.5, y: H * 0.5 }), cursor(t, {})"),
    ("keycaps", "keycaps(t, { keys: ['cmd', 'shift', 'Z'], label: 'Bring it back' })"),
    ("chat", "chat(t, {})"),
    ("notification", "notification(t, {})"),
    ("toggle", "toggle(t, {})"),
    ("button", "button(t, {})"),
    ("searchBox", "searchBox(t, {})"),
    ("spotlight", "(title(5, { text: 'Find the moment' }), spotlight(t, { w: W * 0.6, h: 300, label: 'This one line' }))"),
    ("arrow", "arrow(t, { label: 'start here' })"),
    ("scribble", "(title(5, { text: 'Once' }), scribble(t, {}))"),
    ("checklist", "checklist(t, {})"),
    ("gridLines", "gridLines(t, {})"),
    ("dotGrid", "dotGrid(t, {})"),
    ("waves", "waves(t, {})"),
    ("contours", "contours(t, {})"),
    ("blobs", "blobs(t, {})"),
    ("flowLines", "flowLines(t, {})"),
    ("starfield", "starfield(t, {})"),
    ("rays", "rays(t, {})"),
    ("paper", "paper(t, { theme: 'paper' })"),
    ("confetti", "confetti(t, { loop: true })"),
    ("halftone", "halftone(t, {})"),
    ("grain", "(rect({ x: W/2, y: H/2, w: W, h: H, fill: '#555555' }), grain(t, {}))"),
    ("person", "['stand','walk','run','wave','jump','point','think','cheer'].forEach((p, i) => person(t, { pose: p, x: W * (0.14 + 0.24 * (i % 4)), y: H * (i < 4 ? 0.46 : 0.93), size: Math.min(W * 0.3, H * 0.4), mood: ['happy','flat','glad','happy','surprised','happy','thinking','glad'][i] }))"),
    ("face", "['rest','closed','small','open','wide','round','teeth'].forEach((m, i) => face(t, { mouth: m, x: W * (0.16 + 0.22 * (i % 4)), y: H * (i < 4 ? 0.3 : 0.7), r: Math.min(W, H) * 0.09, mood: i === 0 ? 'sad' : 'happy' }))"),
]
private let kinds = ["cut", "dissolve", "wipe", "slide", "push", "iris", "blinds", "zoom", "whip", "morph", "tiles", "ink", "bars"]

private func sampleScript(_ w: Int, _ h: Int) -> String {
    """
    film({ size: [\(w), \(h)], length: \(samples.count * 10), background: '#0e0e10' });
    const S = [\(samples.map { "['\($0.0)', t => { \($0.1); }]" }.joined(separator: ",\n"))];
    const scene = (c, s) => () => { rect({ x: W/2, y: H/2, w: W, h: H, fill: c }); text(s, { size: 200, fill: '#ffffff' }); };
    const K = \(String(decoding: try! JSONSerialization.data(withJSONObject: kinds), as: UTF8.self));
    draw(t => {
      const missing = __pieces.filter(n => !S.some(s => s[0] === n));
      if (missing.length) throw new Error('no sample for ' + missing);
      if (t >= S.length * 10 - 0.001) return;
      const i = Math.floor(t / 10);
      S[i][1](t - i * 10);
    });
    """
}

private func words(_ f: SceneFilm, _ t: Double, scale: Double) throws -> [Mark] {
    var out: [Mark] = []
    _ = try f.picture(at: t, scale: scale) { if $0.kind == "text", !$0.loose, $0.opacity > 0.6 { out.append($0) } }
    return out
}
private func outside(_ m: [Mark], _ size: CGSize) -> [String] {
    let room = CGRect(origin: .zero, size: size).insetBy(dx: -3, dy: -3)
    return m.filter { !room.contains($0.box) }.map { "\($0.text.prefix(24)) \(Int($0.box.minX)),\(Int($0.box.minY)) \(Int($0.box.width))x\(Int($0.box.height))" }
}
/// Words lying on other words. The boxes hold the room above and below the letters, so only the middle of each counts.
private func crossing(_ m: [Mark]) -> [String] {
    var out: [String] = []
    for (i, a) in m.enumerated() {
        for b in m[(i + 1)...] where a.text != b.text {
            let p = a.box.insetBy(dx: 1, dy: a.box.height * 0.22), q = b.box.insetBy(dx: 1, dy: b.box.height * 0.22), c = p.intersection(q)
            if !c.isNull, c.width * c.height > 0.12 * min(p.width * p.height, q.width * q.height) { out.append("\(a.text.prefix(20)) / \(b.text.prefix(20))") }
        }
    }
    return out
}

final class KitTests: XCTestCase {
    func testEveryExampleHasItsSound() throws {
        for e in Examples.all {
            let f = try SceneFilm(script: e.script)
            do { let s = try f.sound(); XCTAssertTrue(s.left.contains { abs($0) > 0.05 }, e.name) } catch { XCTFail("\(e.name): \(error)") }
        }
    }
    private func every(_ w: Int, _ h: Int) throws {
        let f = try SceneFilm(script: sampleScript(w, h))
        for (i, (name, _)) in samples.enumerated() {
            for at in [0, 0.2, 0.7, 2.2, 6.0] { XCTAssertNoThrow(_ = try f.picture(at: Double(i) * 10 + at, scale: 0.1), "\(name) at \(at), \(w)x\(h)") }
            XCTAssertFalse(try f.nodes(at: Double(i) * 10 + 2.2).isEmpty, "\(name) draws nothing")
            for at in [2.6, 6.0] {
                let m = try words(f, Double(i) * 10 + at, scale: 0.1)
                XCTAssertEqual(outside(m, f.size), [], "\(name) at \(at), \(w)x\(h): words outside")
                if !["person", "face", "spotlight", "scribble", "pathText"].contains(name) { XCTAssertEqual(crossing(m), [], "\(name) at \(at), \(w)x\(h): words on words") }
            }
        }
    }
    func testEveryPieceDrawsWide() throws { try every(1920, 1080) }
    func testEveryPieceDrawsTall() throws { try every(1080, 1920) }
    func testEveryPieceLeavesWhenTold() throws {
        let names = ["title", "lowerThird", "quote", "stats", "browser", "chat", "endCard"]
        for n in names {
            let f = try SceneFilm(script: "film({ size: [640, 360], length: 4 }); draw(t => \(n)(t, { out: 2 }));")
            XCTAssertFalse(try f.nodes(at: 1.5).isEmpty, n); XCTAssertTrue(try f.nodes(at: 3).isEmpty, n)
        }
    }
    func testEveryMoveGoesFromOneToTheOther() throws {
        let f = try SceneFilm(script: """
        film({ size: [320, 180], length: 20, background: '#000' });
        const K = \(String(decoding: try JSONSerialization.data(withJSONObject: kinds), as: UTF8.self));
        const all = c => () => rect({ x: W/2, y: H/2, w: W, h: H, fill: c });
        draw(t => { const i = Math.floor(t); transition(K[i], (t - i) * 1.25, all('#ff0000'), all('#0000ff'), { edge: '#00ff00', colors: ['#00ff00'] }); });
        """)
        for (i, k) in kinds.enumerated() {
            let a = try f.image(at: Double(i)), b = try f.image(at: Double(i) + 0.85)
            XCTAssertGreaterThan(pixel(a, 0.5, 0.5).r, 230, k); XCTAssertGreaterThan(pixel(b, 0.5, 0.5).b, 230, k); XCTAssertLessThan(pixel(b, 0.04, 0.9).r, 25, k)
            XCTAssertNoThrow(_ = try f.image(at: Double(i) + 0.4), k)
        }
        XCTAssertThrowsError(try SceneFilm(script: "film({}); draw(t => transition('nope', 0.5, () => {}, () => {}));").nodes(at: 0))
    }
    func testNumbersCountAndLand() throws {
        let f = try SceneFilm(script: "film({ length: 5 }); draw(t => counter(t, { to: 12500, prefix: '$', roll: t > 3, dur: 2 }));")
        func said(_ t: Double) throws -> String { try f.nodes(at: t).flatMap { $0["children"]?.array ?? [$0] }.filter { $0.words("k") == "text" }.map { $0.words("text") }.joined() }
        XCTAssertEqual(try said(2.9), "$12,500"); XCTAssertEqual(try said(4), "$12,500")
        XCTAssertNotEqual(try said(0.3), "$12,500")
    }
    func testHelpers() throws {
        let f = try SceneFilm(script: """
        film({ size: [800, 600], length: 1 });
        const bad = [];
        const q = fit('A rather long line of words that will not fit', 300, { size: 90 });
        if (measure('A rather long line of words that will not fit', q).w > 300.5) bad.push('fit');
        const c = gridOf(6, { cols: 3, box: { x: 0, y: 0, w: 320, h: 210 }, gap: 10 });
        if (c.length !== 6 || Math.abs(c[5].right - 320) > 0.01 || Math.abs(c[5].bottom - 210) > 0.01) bad.push('gridOf');
        const r = reach([0, 0], [100, 0], 60, 60, 1);
        if (Math.abs(Math.hypot(...r.joint) - 60) > 0.01 || Math.abs(Math.hypot(r.joint[0] - 100, r.joint[1]) - 60) > 0.01) bad.push('reach');
        const s = speech('map feet', 1);
        if (mouthAt(s, 0) !== 'rest' || mouthAt(s, 0.97) !== 'closed' || mouthAt(s, s[1].at) !== 'teeth') bad.push('mouth ' + mouthAt(s, 0.97) + mouthAt(s, s[1].at));
        if (morph(outline('circle'), outline('square'), 0.5, 48).length !== 48) bad.push('morph');
        draw(t => text(bad.join(' ') || 'ok'));
        """)
        XCTAssertEqual(try f.nodes(at: 0).first?.words("text"), "ok")
    }
    func testAScriptMayUseThePieceNamesForItsOwn() throws {
        XCTAssertNoThrow(try SceneFilm(script: "film({}); const title = 'x', list = [1], card = 2, row = 3; let face = 1; draw(t => text(title));").nodes(at: 0))
    }
    func testThemesAndTheGuide() throws {
        let f = try SceneFilm(script: "film({ length: 1 }); theme('paper'); draw(t => { theme('signal'); title(5, { text: 'A' }); });")
        let fill = try f.nodes(at: 0).first?.words("fill")
        XCTAssertEqual(fill, "#1d1b17")
        let names = try SceneFilm(script: "film({}); draw(t => text(__pieces.join(' ')));").nodes(at: 0).first?.words("text").split(separator: " ") ?? []
        for n in names { XCTAssertTrue(Kit.guide.contains(n), "\(n) is not in the guide") }
    }
    func testExamplesDrawEveryHalfSecond() throws {
        XCTAssertGreaterThanOrEqual(Examples.all.count, 8)
        var tall = 0
        for e in Examples.all {
            let f = try SceneFilm(script: e.script)
            XCTAssertTrue((5...20).contains(f.seconds), e.name); XCTAssertFalse(f.score.isEmpty, e.name)
            if f.size.height > f.size.width { tall += 1 }
            var bad: [String] = []
            for i in 0...Int(f.seconds * 2) {
                let t = min(Double(i) / 2, f.seconds - 1 / f.fps)
                do {
                    // Settled words: those that stand where they will still stand a moment later, not on their way through a transition.
                    let later = try words(f, min(t + 0.1, f.seconds - 0.001), scale: 0.1)
                    let m = try words(f, t, scale: 0.1).filter { a in later.contains { $0.text == a.text && abs($0.box.minX - a.box.minX) < 3 && abs($0.box.minY - a.box.minY) < 3 } }
                    bad += outside(m, f.size).map { "\(t)s outside: \($0)" } + crossing(m).map { "\(t)s crossing: \($0)" }
                } catch { bad.append("\(t)s \(error)") }
            }
            for b in bad.prefix(8) { print("SAY \(e.name): \(b)") }
            XCTAssertEqual(bad.count, 0, e.name)
        }
        XCTAssertGreaterThanOrEqual(tall, 1)
    }
}

/// Contact sheets, for looking at. Made only where there is a folder to put them in.
final class KitSheets: XCTestCase {
    private func sheet(_ name: String, _ shots: [(CGImage, String)], cols: Int, cell: CGSize) throws {
        let rows = (shots.count + cols - 1) / cols
        let c = CGContext(data: nil, width: Int(cell.width) * cols, height: Int(cell.height) * rows, bitsPerComponent: 8, bytesPerRow: 0, space: Painter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.setFillColor(CGColor(gray: 0.5, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: c.width, height: c.height))
        NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
        for (i, (image, label)) in shots.enumerated() {
            let r = CGRect(x: CGFloat(i % cols) * cell.width, y: CGFloat(c.height) - CGFloat(i / cols + 1) * cell.height, width: cell.width, height: cell.height)
            c.draw(image, in: r.insetBy(dx: 2, dy: 2))
            (label as NSString).draw(at: CGPoint(x: r.minX + 4, y: r.minY + 3), withAttributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.white, .backgroundColor: NSColor.black])
        }
        let rep = NSBitmapImageRep(cgImage: c.makeImage()!)
        try rep.representation(using: .jpeg, properties: [.compressionFactor: 0.62])!.write(to: URL(fileURLWithPath: "../out/\(name).jpg"))
    }
    func testSheets() throws {
        try XCTSkipUnless(FileManager.default.fileExists(atPath: "../out"), "nowhere to put them")
        let only = (try? String(contentsOfFile: "../out/only.txt", encoding: .utf8))?.split(whereSeparator: \.isWhitespace).map(String.init) ?? []
        for (tag, w, h, cols, scale) in [("wide", 1920, 1080, 4, 0.25), ("tall", 1080, 1920, 8, 0.25)] {
            let f = try SceneFilm(script: sampleScript(w, h))
            var shots: [(CGImage, String)] = [], n = 0
            for (i, (name, _)) in samples.enumerated() where only.isEmpty || only.contains(name) {
                for at in only.isEmpty ? [3.2] : [0.15, 0.8, 1.6, 4.0] { shots.append((try f.image(at: Double(i) * 10 + at, scale: scale), "\(name) \(at)")) }
                while shots.count >= 16 { try sheet("\(tag)-\(n)", Array(shots.prefix(16)), cols: cols, cell: CGSize(width: Double(w) * scale, height: Double(h) * scale)); shots.removeFirst(16); n += 1 }
            }
            if !shots.isEmpty { try sheet("\(tag)-\(n)", shots, cols: cols, cell: CGSize(width: Double(w) * scale, height: Double(h) * scale)) }
        }
        if only.isEmpty || only.contains("moves") {
            let f = try SceneFilm(script: """
            film({ length: 20, background: '#000' });
            const K = \(String(decoding: try JSONSerialization.data(withJSONObject: kinds), as: UTF8.self));
            const one = () => { rect({ x: W/2, y: H/2, w: W, h: H, fill: '#f3eee3' }); title(5, { text: 'From here', theme: 'paper' }); };
            const two = () => { rect({ x: W/2, y: H/2, w: W, h: H, fill: '#10382c' }); title(5, { text: 'To there', theme: 'forest' }); };
            draw(t => { const i = Math.floor(t); transition(K[i], t - i, one, two, {}); text(K[i], { x: 200, y: 1000, size: 60, fill: '#ff5a36' }); });
            """)
            var shots: [(CGImage, String)] = []
            for i in 1..<kinds.count { for k in [0.35, 0.65] { shots.append((try f.image(at: Double(i) + k, scale: 0.25), "\(kinds[i]) \(k)")) } }
            try sheet("moves", shots, cols: 4, cell: CGSize(width: 480, height: 270))
        }
        for e in Examples.all where only.isEmpty || only.contains(e.name) {
            let f = try SceneFilm(script: e.script), tall = f.size.height > f.size.width, start = Date()
            var shots: [(CGImage, String)] = []
            for i in 0..<16 {
                let t = i == 15 ? f.seconds - 1 / f.fps : f.seconds * Double(i) / 15
                shots.append((try f.image(at: t, scale: 0.25), String(format: "%.2f", t)))
            }
            try sheet("ex-\(e.name)", shots, cols: tall ? 8 : 4, cell: CGSize(width: f.size.width / 4, height: f.size.height / 4))
            _ = try f.image(at: f.seconds / 2)
            let s = Date(); _ = try f.image(at: f.seconds * 0.55)
            print("SAY \(e.name): 16 small frames \(String(format: "%.1f", -start.timeIntervalSinceNow))s, one full frame \(Int(-s.timeIntervalSinceNow * 1000))ms")
        }
    }
}
