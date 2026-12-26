import MontartCore
import XCTest

final class BeatTests: XCTestCase {
    /// Thirty seconds of drum hits at a tempo, each dying away, over a steady quiet hum.
    private func drums(_ bpm: Double, start: Double = 0.37) -> [Float] {
        var p = [Float](repeating: 0.05, count: 3000), t = start
        while t < 30 {
            let i = Int(t * 100)
            for k in 0..<18 where i + k < p.count { p[i + k] = max(p[i + k], 0.9 * exp(-Float(k) / 5)) }
            t += 60 / bpm
        }
        return p
    }
    func testFindsTheBeatAtManyTempos() {
        for bpm in [84.0, 100, 120, 128, 140] {
            let found = Beats.find(drums(bpm)), step = 60 / bpm
            XCTAssertGreaterThan(found.count, Int(24 / step), "\(bpm)")
            for t in found.dropFirst(2) { let off = (t - 0.37) / step; XCTAssertLessThan(abs(off - off.rounded()) * step, 0.04, "\(bpm) at \(t)") }
        }
    }
    func testNoBeatInSilenceOrAHum() {
        XCTAssertEqual(Beats.find([Float](repeating: 0, count: 3000)), [])
        XCTAssertEqual(Beats.find([Float](repeating: 0.4, count: 3000)), [])
        XCTAssertEqual(Beats.find([]), [])
    }
    func testFadesSurviveTheFile() throws {
        let e = try Edit.fresh(base: "v1", fps: 30, frames: 300).apply(.object(["op": .str("sound"), "kind": .str("music"), "file": .str("0123456789abcdef01234567.mp3"), "name": .str("Song"), "at": .int(0), "dur": .int(200), "fadeIn": .int(60), "fadeOut": .int(90)])).edit
        XCTAssertEqual(e.sounds[0].fadeIn, 60)
        XCTAssertEqual(try Edit(json: e.json), e)
    }

    func testClicksBecomeCloseups() throws {
        let c = Clicks.closeups([Click(t: 5, x: 0.2, y: 0.3), Click(t: 6, x: 0.3, y: 0.3), Click(t: 15, x: 0.1, y: 0.1), Click(t: 16, x: 0.9, y: 0.9)], length: 20)
        XCTAssertEqual(c.count, 1); XCTAssertEqual(c[0].x, 0.25, accuracy: 0.001)
        var e = try Edit.fresh(base: "v1", fps: 30, frames: 600)
        for o in try Clicks.ops(c, on: e) { e = try e.apply(o).edit }
        XCTAssertEqual(e.total, 600)
        XCTAssertEqual(e.clips.count, 5)
        XCTAssertEqual(e.clips[2].zoom?.scale, 1.7); XCTAssertNil(e.clips[4].zoom)
    }
}
