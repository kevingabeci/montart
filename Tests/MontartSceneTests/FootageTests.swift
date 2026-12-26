import AVFoundation
import MontartCore
@testable import MontartScene
import XCTest

final class FootageTests: XCTestCase {
    private var dir: URL!
    override func setUpWithError() throws { dir = FileManager.default.temporaryDirectory.appendingPathComponent("footage-\(UUID())"); try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
    override func tearDownWithError() throws { try? FileManager.default.removeItem(at: dir) }
    private func made(_ name: String, _ script: String) throws -> URL { let u = dir.appendingPathComponent(name); try FilmMaker.make(try SceneFilm(script: script), to: u); return u }

    func testAMovingThingIsFollowedAndAWordSitsOnIt() throws {
        // A patterned ball over a patterned ground, as tracking needs something to hold on to.
        let u = try made("a.mp4", "film({ size: [640, 360], length: 1.5, background: '#30506a' }); const r = random(2), d = Array.from({ length: 60 }, () => [r(640), r(360), 6 + r(14)]); draw(t => { dots(d, { fill: '#48708c' }); group({ x: 120 + t * 220, y: 180 + 40 * Math.sin(t * 3) }, () => { circle({ r: 34, fill: '#fff' }); rect({ w: 34, h: 12, fill: '#e02020' }); rect({ w: 12, h: 34, fill: '#202020' }); }); });")
        let f = try SceneFilm(script: "film({ size: [640, 360], length: 1.5 }); const p = track.point('m1', { x: 120, y: 180, size: 76 }); draw(t => { const q = on(p.at(t), [640, 360], { w: W }); rect({ x: q.x, y: q.y, w: 10, h: 10 }); });", names: ["m1": u])
        for t in [0.1, 0.7, 1.3] {
            let n = try f.nodes(at: t)[0]
            XCTAssertEqual(n.number("x", 0), 120 + t * 220, accuracy: 12, "at \(t)"); XCTAssertEqual(n.number("y", 0), 180 + 40 * sin(t * 3), accuracy: 12, "at \(t)")
        }
    }
    func testAShakingVideoIsHeldSteady() throws {
        let u = try made("b.mp4", "film({ size: [640, 360], length: 1.5, background: '#203040' }); const r = random(5), d = Array.from({ length: 260 }, () => [r(-60, 700), r(-60, 420), 4 + r(16)]); draw(t => { const s = Math.sin(t * 40) * 9; group({ x: s, y: -s / 2 }, () => dots(d, { fill: '#d0c0a0' })); });")
        let f = try SceneFilm(script: "film({ size: [640, 360], length: 1.5 }); const p = track.shake('m1', { calm: 0.6 }); draw(t => { const q = p.at(t); rect({ x: q.x, y: q.y }); });", names: ["m1": u])
        for k in 12..<34 {
            let t = Double(k) / 30, n = try f.nodes(at: t)[0], s = sin(t * 40) * 9
            // What is taken away is the shake itself.
            XCTAssertEqual(n.number("x", 0), -s, accuracy: 3.5, "at \(t)"); XCTAssertEqual(n.number("y", 0), s / 2, accuracy: 3, "at \(t)")
        }
    }
    func testAGreenScreenGoesAndTheRestStays() throws {
        let u = try made("c.mp4", "film({ size: [320, 180], length: 0.2, background: '#00b140' }); draw(t => rect({ x: 160, y: 90, w: 80, h: 80, fill: '#c08060' }));")
        let i = try SceneFilm(script: "film({ size: [320, 180], length: 0.2, background: '#0000ff' }); draw(t => video('m1', { t, w: W, key: '#00b140' }));", names: ["m1": u]).image(at: 0)
        let out = pixel(i, 0.1, 0.5), keep = pixel(i, 0.5, 0.5)
        XCTAssertGreaterThan(out.b, 235); XCTAssertLessThan(out.g, 20); XCTAssertEqual(Double(keep.r), 192, accuracy: 14); XCTAssertLessThan(keep.b, 125)
    }
    func testAColourTableAndItsMistakes() throws {
        let u = dir.appendingPathComponent("swap.cube")
        // Red and blue change places.
        var s = "TITLE \"x\"\nLUT_3D_SIZE 2\n"
        for b in 0..<2 { for g in 0..<2 { for r in 0..<2 { s += "\(b) \(g) \(r)\n" } } }
        try Data(s.utf8).write(to: u)
        let script = "film({ size: [320, 180] }); draw(t => group({ effects: [{ kind: 'lut', src: 'f1' }] }, () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#ff2000' })));"
        let c = pixel(try SceneFilm(script: script, names: ["f1": u]).image(at: 0), 0.5, 0.5)
        XCTAssertLessThan(c.r, 6); XCTAssertGreaterThan(c.b, 250); XCTAssertEqual(Double(c.g), 32, accuracy: 4)
        try Data("LUT_3D_SIZE 2\n0 0 0\n".utf8).write(to: u)
        XCTAssertThrowsError(try SceneFilm(script: script, names: ["f1": u]).image(at: 0))
    }
    func testAShaderPaintsAndAWrongOneSaysSo() throws {
        let i = try SceneFilm(script: "film({ size: [320, 180] }); draw(t => shader('return vec4(p.x, p.y, a.x, 1.0);', { a: [0.5] }));").image(at: 0)
        let c = pixel(i, 0.8, 0.2); XCTAssertEqual(Double(c.r), 204, accuracy: 4); XCTAssertEqual(Double(c.g), 51, accuracy: 4); XCTAssertEqual(Double(c.b), 128, accuracy: 4)
        XCTAssertThrowsError(try SceneFilm(script: "film({}); draw(t => shader('return nonsense;'));").image(at: 0))
    }
    func testAShaderCannotReachAFile() throws {
        let secret = dir.appendingPathComponent("secret.txt")
        try Data("PRIVATEWORDS here".utf8).write(to: secret)
        let s = try Shaders(), q = "\"\(secret.path)\""
        for body in ["\n#include \(q)\nreturn vec4(1.0);", "\n%:include \(q)\nreturn vec4(1.0);", "\n??=include \(q)\nreturn vec4(1.0);", "\n#\\\ninclude \(q)\nreturn vec4(1.0);",
                     "return vec4(1.0); } static float4 more() { return vec4(1.0);", "if (t > 0) { return vec4(1.0);"] {
            XCTAssertThrowsError(try s.paint(body, width: 4, height: 4, t: 0, [[], [], [], []]), body) { XCTAssertFalse("\($0)".contains("PRIVATEWORDS"), "\($0)") }
        }
        XCTAssertNoThrow(try s.paint("vec4 c = a; if (p.x > 0.5) { c.r = 1.0; } return c;", width: 4, height: 4, t: 0, [[], [], [], []]))
    }
    func testASoundMovesThePicture() throws {
        let u = dir.appendingPathComponent("beat.wav")
        // Low thumps twice a second under a steady high tone.
        let n = 96000, s = (0..<n).map { i -> Float in let t = Double(i) / 48000, b = t.truncatingRemainder(dividingBy: 0.5); return Float(sin(t * 2 * .pi * 80) * exp(-b * 18) * 0.7 + sin(t * 2 * .pi * 7000) * 0.1) }
        try SceneWorker.write(s, s, to: u)
        let f = try SceneFilm(script: "film({ size: [320, 180], length: 2 }); const l = listen('m1', { band: 'low' }), h = listen('m1', { band: 'high' }); draw(t => rect({ x: l.at(t), y: h.at(t) }));", names: ["m1": u])
        XCTAssertGreaterThan(try f.nodes(at: 0.52)[0].number("x", 0), 0.7); XCTAssertLessThan(try f.nodes(at: 0.95)[0].number("x", 0), 0.35)
        XCTAssertGreaterThan(try f.nodes(at: 0.95)[0].number("y", 0), 0.7)
    }
}
