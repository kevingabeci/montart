import CoreGraphics
import ImageIO
import MontartCore
@testable import MontartScene
import XCTest

final class CheckTests: XCTestCase {
    private func film(_ body: String, top: String = "", length: Double = 1, fps: Int = 30, size: String = "[320, 180]") throws -> SceneFilm {
        try SceneFilm(script: "film({ size: \(size), fps: \(fps), length: \(length), background: '#000' });\n\(top)\ndraw(t => { \(body) });")
    }
    private func check(_ body: String, top: String = "", length: Double = 1, fps: Int = 30, loop: Bool = false) throws -> [Finding] {
        try SceneCheck.run(try film(body, top: top, length: length, fps: fps), loop: loop)
    }
    private func expect(_ rule: String, _ body: String, top: String = "", length: Double = 1, fps: Int = 30, loop: Bool = false, file: StaticString = #filePath, line: UInt = #line) throws {
        let f = try check(body, top: top, length: length, fps: fps, loop: loop)
        XCTAssertTrue(f.contains { $0.rule == rule }, "no \(rule): \(SceneCheck.report(f))", file: file, line: line)
    }
    private func clean(_ body: String, top: String = "", length: Double = 1, fps: Int = 30, loop: Bool = false, file: StaticString = #filePath, line: UInt = #line) throws {
        let f = try check(body, top: top, length: length, fps: fps, loop: loop)
        XCTAssertTrue(f.isEmpty, SceneCheck.report(f), file: file, line: line)
    }
    private let box = "rect({ x: 160, y: 90, w: 100, h: 60, fill: '#888' });"

    func testWordsInAndOutOfThePicture() throws {
        let cut = try check("text('Launch day', { x: 290, size: 24 });")
        let c = try XCTUnwrap(cut.first { $0.rule == "cut-off" })
        XCTAssertTrue(c.serious); XCTAssertEqual(c.frame, 0); XCTAssertEqual(c.until, 29)
        XCTAssertTrue(c.text.contains("\"Launch day\"") && c.text.contains("past the right edge from 0.0s to 1.0s"), c.text)
        print("SAY \(c.text)")
        try expect("outside", "text('Gone', { x: 600, size: 24 });")
        try expect("title-safe", "text('Edge', { x: 6, size: 24, align: 'left' });")
        try clean("text('Edge', { x: 18, size: 24, align: 'left' });")
        // Sliding in from outside and leaving again is how films move.
        try clean("text('Hello', { x: ramp(t, 0, 0.4, -200, 160), size: 24 });", length: 1.5)
        try clean("text('Hello', { x: ramp(t, 1.2, 1.5, 160, 600, 'leave'), size: 24 });", length: 1.5)
        try clean("text('Ticker words go by', { x: 400 - t * 400, size: 24, loose: true });")
    }
    func testWordsOverWordsAndTooSmall() throws {
        try expect("overlap", "text('First', { y: 90, size: 24 }); text('Second', { y: 96, size: 24 });")
        try clean("text('First', { y: 70, size: 24 }); text('Second', { y: 100, size: 24 });")
        try clean("text('Echo', { y: 90, size: 24, fill: '#777' }); text('Echo', { y: 88, size: 24 });")
        try expect("small", "text('tiny words', { size: 3 });")
        XCTAssertFalse(try check("text('small words', { size: 7 });").contains { $0.rule == "small" })
    }
    func testContrastIsReadFromThePicture() throws {
        try expect("contrast", "text('Dim words', { size: 30, fill: '#333' });")
        try clean("text('Grey words', { size: 30, fill: '#999' });")
        try expect("contrast", "rect({ x: 160, y: 90, w: 300, h: 100, fill: '#eee' }); text('Pale', { size: 30, fill: '#fff' });")
        // The outline is what the letters stand against.
        try clean("rect({ x: 160, y: 90, w: 300, h: 100, fill: '#eee' }); text('Edged', { size: 40, fill: '#fff', stroke: '#000' });")
        try clean("text('Edged', { size: 40, fill: '#000', stroke: '#fff' });")
    }
    func testWordsStayLongEnoughToRead() throws {
        try expect("too-brief", "if (t < 0.4) text('Blink', { size: 30 });", length: 1)
        try clean("if (t < 0.7) text('Blink', { size: 30 });")
        try expect("too-brief", "if (t < 0.9) text('one two three four', { size: 20 });", length: 1.5)
        try clean("if (t < 1.2) text('one two three four', { size: 20 });", length: 1.5)
        // A counter and words being typed are one thing to read.
        try clean("text(String(Math.floor(t * 30)), { size: 30 });")
        try clean("text('Typed out'.slice(0, 1 + Math.floor(t * 30)), { size: 30, x: 80, align: 'left' });", length: 1.5)
    }
    func testBlankAndFrozen() throws {
        try expect("empty", "")
        XCTAssertTrue(try check("").first?.serious == true)
        try expect("blank", "if (t > 1.4) rect({ x: 40 + t * 40, y: 90, w: 40, h: 40 });", length: 2, fps: 10)
        try clean("if (t > 0.7) rect({ x: 40 + t * 40, y: 90, w: 40, h: 40 });", length: 2, fps: 10)
        try expect("frozen", box, length: 5, fps: 10)
        try clean(box, length: 3.5, fps: 10)
    }
    func testThreeFlashesASecondPassAndFourDoNot() throws {
        let flash = { (hz: Int, w: Int, colour: String) in "rect({ x: 160, y: 90, w: \(w), h: 180, fill: Math.floor(t * \(hz * 2) + 1e-6) % 2 ? '\(colour)' : '#000' }); rect({ x: 5, y: 5, w: 8, h: 8, fill: '#888' });" }
        for fps in [30, 60] {
            let three = try check(flash(3, 320, "#fff"), length: 3, fps: fps), four = try check(flash(4, 320, "#fff"), length: 3, fps: fps)
            XCTAssertFalse(three.contains { $0.rule == "flashing" }, SceneCheck.report(three))
            XCTAssertTrue(four.contains { $0.rule == "flashing" && $0.serious }, SceneCheck.report(four))
        }
        XCTAssertFalse(try check(flash(5, 60, "#fff"), length: 2).contains { $0.rule == "flashing" })
        try expect("flashing", flash(5, 160, "#f00"), length: 2)
        XCTAssertFalse(try check(flash(3, 320, "#f00"), length: 2).contains { $0.rule == "flashing" })
    }
    func testFlickersJumpsAndCuts() throws {
        try expect("flicker", "\(box) if (Math.round(t * 30) == 15) rect({ x: 60, y: 40, w: 80, h: 60 });")
        XCTAssertFalse(try check("\(box) if (t > 0.5) rect({ x: 60, y: 40, w: 80, h: 60 });").contains { $0.rule == "flicker" })
        let two = "rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#246' : '#a63' }); \(box)"
        try expect("jump", two)
        try clean(two, top: "cut(0.5);")
        try clean("rect({ x: 160, y: 90, w: 320, h: 180, fill: blend('#246', '#a63', ramp(t, 0.2, 0.8, 0, 1, 'linear')) }); \(box)")
        try expect("empty-cut", box, top: "cut(0.5);")
        try expect("loop", "rect({ x: 40 + t * 200, y: 90, w: 40, h: 40 });", loop: true)
        try clean("rect({ x: 160 + 100 * Math.sin(t * TAU), y: 90, w: 40, h: 40 });", loop: true)
    }
    func testValuesThatMakeNoSense() throws {
        try expect("bad-number", "rect({ x: 1 / 0, y: 90 }); \(box)")
        try expect("bad-number", "path([[0, 0], [0 / 0, 10]], { stroke: '#fff' }); \(box)")
        try expect("opacity", "rect({ x: 60, y: 90, opacity: 1.5 }); \(box)")
        try expect("colour", "rect({ x: 60, y: 90, w: 20, h: 20, fill: 'red' }); \(box)")
        let o = try check("rect({ x: 60, y: 90, colour: '#f00' }); text('Hi', { siz: 20 });")
        XCTAssertTrue(o.contains { $0.text.contains("Did you mean fill?") }, SceneCheck.report(o))
        XCTAssertTrue(o.contains { $0.text.contains("Did you mean size?") }, SceneCheck.report(o))
        try expect("unknown-option", "group({ effects: [{ kind: 'blom' }] }, () => \(box.dropLast()));")
        try expect("missing-picture", "image('nothing.png'); \(box)")
        try expect("wrap", "text('Edged', { size: 40, wrap: 4 }); \(box)")
        try expect("size", "rect({ x: 60, y: 90, w: 0, h: 20 }); \(box)", length: 1.5, fps: 10)
        try clean("rect({ x: 60, y: 90, w: ramp(t, 0, 0.5, 0, 40), h: 20 }); circle({ x: 200, y: 90, r: 20 }); \(box)")
        try expect("too-many", "for (let i = 0; i < 4100; i++) rect({ x: i % 320, y: 90, w: 1, h: 1 }); \(box)", length: 0.1, fps: 10)
        try expect("slow", "if (t > 0.45 && t < 0.55) { let s = 0; for (let i = 0; i < 4e7; i++) s += Math.sin(i); } \(box)", fps: 10)
        try expect("script", "if (t > 0.5) nothing(); \(box)")
    }
    func testSounds() throws {
        let f = try film("\(box)", top: "sound.note({ at: 0 });")
        let n = 48000
        func rules(_ a: [Float]) throws -> Set<String> { Set(try SceneCheck.run(f, loop: false, heard: { (a, a) }, progress: { _ in true }).map(\.rule)) }
        let tone = (0..<n).map { i -> Float in Float(sin(Double(i) * 0.05)) * 0.5 * min(1, Float(n - i) / 4800) }
        XCTAssertEqual(try rules(tone), [])
        XCTAssertEqual(try rules([Float](repeating: 0, count: n)), ["silent"])
        XCTAssertEqual(try rules(tone.map { max(-1, min(1, $0 * 4)) }), ["clipping"])
        XCTAssertEqual(try rules((0..<n).map { Float(cos(Double($0) * 0.001)) * 0.5 }), ["click"])
        let hit = { (body: String) in try SceneCheck.run(try self.film(body, top: "sound.hit({ at: 0.5 });"), loop: false, heard: { (tone, tone) }, progress: { _ in true }) }
        XCTAssertEqual(try hit(box).map(\.rule), ["hit"])
        XCTAssertEqual(try hit("\(box) if (t >= 0.5) rect({ x: 40, y: 40, w: 30, h: 30 });").map(\.rule), [])
    }

    private let card = """
    film({ size: [1280, 720], fps: 30, length: 4, background: linear(['#101828', '#1d2b4a'], 90) });
    draw(t => {
      circle({ x: 1040 - t * 12, y: 170, r: 90, fill: '#f2a23a', opacity: ramp(t, 0, 0.6, 0, 1) });
      text('Launch day', { x: 640, y: 330, size: 130, reveal: { how: 'rise', k: ramp(t, 0.1, 1.0, 0, 1, 'linear') } });
      text('Everything you made, in one place', { x: 640, y: 450, size: 44, fill: '#c9d4ea', opacity: ramp(t, 0.8, 1.3, 0, 1) });
      rect({ x: 640, y: 530, w: ramp(t, 1.0, 1.8, 0, 360), h: 8, round: 4, fill: '#f2a23a' });
    });
    """
    private let montage = """
    film({ size: [720, 1280], fps: 30, length: 4, tempo: 120 });
    cut(1, 2, 3);
    for (let i = 0; i < 8; i++) sound.kick({ at: beat(i) });
    for (let i = 1; i < 4; i++) sound.hit({ at: i });
    const shots = [['Plan', '#14324a'], ['Build', '#4a1f3d'], ['Test', '#1f4a32'], ['Ship', '#3d2a12']];
    draw(t => {
      const i = Math.min(3, Math.floor(t + 1e-6)), x = t - i;
      rect({ x: 360, y: 640, w: 720, h: 1280, fill: shots[i][1] });
      circle({ x: 360, y: 420, r: 150 + 25 * pulse(t), fill: hue(i / 4 + 0.05, 0.7, 0.62) });
      text(shots[i][0], { x: 360, y: 800, size: 150, reveal: { how: 'pop', k: clamp(x / 0.2) } });
    });
    """
    func testGoodFilmsHaveNothingToSay() throws {
        for (name, script) in [("card", card), ("montage", montage)] {
            let f = try SceneFilm(script: script), tone = (0..<Int(f.seconds * 48000)).map { i -> Float in Float(sin(Double(i) * 0.03)) * 0.3 * min(1, Float(Int(f.seconds * 48000) - i) / 4800) }
            let began = Date()
            let found = try SceneCheck.run(f, loop: false, heard: { (tone, tone) }, progress: { _ in true })
            print("SAY \(name) checked in \(String(format: "%.2f", -began.timeIntervalSinceNow))s")
            XCTAssertTrue(found.isEmpty, "\(name): \(SceneCheck.report(found))")
            try save(try SceneCheck.sheet(f), "sheet-\(name)")
        }
    }
    func testTenSecondsAreCheckedQuickly() throws {
        let f = try film("""
        rect({ x: 960, y: 540, w: 1920, h: 1080, fill: radial(['#234', '#000']) });
        for (let i = 0; i < 60; i++) circle({ x: 960 + 700 * Math.cos(t + i), y: 540 + 400 * Math.sin(t * 1.3 + i), r: 20, fill: hue(i / 60) });
        group({ glow: 20 }, () => rect({ x: 960, y: 800, w: 400, h: 30, fill: '#fa0' }));
        text('Ten seconds of film', { x: 960, y: 300, size: 120, stroke: '#000' });
        """, length: 10, size: "[1920, 1080]")
        let began = Date()
        var told = 0.0
        let found = try SceneCheck.run(f) { told = $0; return true }
        let took = -began.timeIntervalSinceNow
        print("SAY 10 s at 1080p checked in \(String(format: "%.2f", took))s")
        for x in found { print("SAY \(x.rule): \(x.text)") }
        XCTAssertLessThan(took, 10); XCTAssertEqual(told, 1)
        XCTAssertThrowsError(try SceneCheck.run(f) { _ in false })
    }
    func testSheetStripCompareAndReport() throws {
        let f = try film("rect({ x: 40 + t * 200, y: 90, w: 40, h: 40 });", length: 2)
        let sheet = try SceneCheck.sheet(f, columns: 4, width: 1200)
        XCTAssertEqual(sheet.width, 1200); XCTAssertEqual(Double(sheet.height), 8 + 3 * (164 + 22 + 8), accuracy: 3)
        let strip = try SceneCheck.strip(f, around: 0.5, frames: 3)
        XCTAssertEqual(strip.width, 1200)
        try save(strip, "strip")
        let a = try f.image(at: 0), b = try f.image(at: 0.5)
        XCTAssertEqual(SceneCheck.compare(a, a).share, 0)
        let d = SceneCheck.compare(a, b)
        XCTAssertEqual(d.share, 2 * 1600.0 / 57600, accuracy: 0.003)
        XCTAssertEqual(d.box, CGRect(x: 20, y: 70, width: 140, height: 40))
        XCTAssertEqual(SceneCheck.report([]), "Nothing found.")
        let r = SceneCheck.report([Finding(rule: "blank", frame: 3, until: 9, text: "Blank.", serious: false)])
        XCTAssertEqual(r, "0 serious, 1 warnings.\nwarning  frame 3-9  [blank]  Blank.")
    }
    private func save(_ i: CGImage, _ name: String) throws {
        guard FileManager.default.fileExists(atPath: "../out") else { return }
        let d = try XCTUnwrap(CGImageDestinationCreateWithURL(URL(fileURLWithPath: "../out/\(name).jpg") as CFURL, "public.jpeg" as CFString, 1, nil))
        CGImageDestinationAddImage(d, i, [kCGImageDestinationLossyCompressionQuality: 0.7] as CFDictionary)
        CGImageDestinationFinalize(d)
    }
}
