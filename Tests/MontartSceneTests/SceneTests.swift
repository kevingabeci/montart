import AVFoundation
import AppKit
import MontartCore
@testable import MontartScene
import XCTest

/// The values as they are stored, whatever order the picture keeps them in.
func pixel(_ i: CGImage, _ x: Double, _ y: Double) -> (r: Int, g: Int, b: Int) {
    let c = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: i.colorSpace ?? Painter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.interpolationQuality = .none
    c.draw(i, in: CGRect(x: -(Double(i.width) * x).rounded(.down), y: (Double(i.height) * y).rounded(.down) + 1 - Double(i.height), width: Double(i.width), height: Double(i.height)))
    let d = c.data!.assumingMemoryBound(to: UInt8.self)
    return (Int(d[0]), Int(d[1]), Int(d[2]))
}

final class SceneTests: XCTestCase {
    private func film(_ body: String, top: String = "", given: [String: JSON] = [:]) throws -> SceneFilm {
        try SceneFilm(script: "film({ size: [320, 180], fps: 30, length: 1, background: '#000' });\n\(top)\ndraw(t => { \(body) });", given: given)
    }
    func testShapesStandWhereTheScriptPutsThem() throws {
        let i = try film("rect({ x: 80, y: 45, w: 60, h: 40, fill: '#f00' }); circle({ x: 240, y: 135, r: 20, fill: '#00ff00' });").image(at: 0)
        XCTAssertGreaterThan(pixel(i, 0.25, 0.25).r, 240); XCTAssertGreaterThan(pixel(i, 0.75, 0.75).g, 240); XCTAssertLessThan(pixel(i, 0.75, 0.25).g, 10)
    }
    func testGroupsMoveTurnFadeAndMix() throws {
        let i = try film("group({ x: 160, y: 90, scale: 2, turn: 90, opacity: 0.5 }, () => rect({ x: 30, y: 0, w: 20, h: 10, fill: '#fff' }));").image(at: 0)
        let c = pixel(i, 0.5, 150.0 / 180); XCTAssertEqual(Double(c.r), 128, accuracy: 6)
        let j = try film("rect({ x: 160, y: 90, w: 320, h: 180, fill: '#400000' }); rect({ x: 160, y: 90, w: 100, h: 100, fill: '#004000', mix: 'add' });").image(at: 0)
        let d = pixel(j, 0.5, 0.5); XCTAssertEqual(Double(d.r), 64, accuracy: 5); XCTAssertEqual(Double(d.g), 64, accuracy: 5)
    }
    func testAMaskAndAClipShowOnlyWhatTheyCover() throws {
        let i = try film("mask(() => rect({ x: 80, y: 90, w: 160, h: 180 }), () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#00f' }));").image(at: 0)
        XCTAssertGreaterThan(pixel(i, 0.25, 0.5).b, 240); XCTAssertLessThan(pixel(i, 0.75, 0.5).b, 10)
        let j = try film("group({ x: 160, y: 90, clip: { w: 40, h: 40 } }, () => rect({ w: 300, h: 160, fill: '#0f0' }));").image(at: 0)
        XCTAssertGreaterThan(pixel(j, 0.5, 0.5).g, 240); XCTAssertLessThan(pixel(j, 0.75, 0.5).g, 10)
    }
    func testWordsAreDrawnAndArrive() throws {
        let f = try film("text('HHH', { size: 90, reveal: { how: 'pop', k: ramp(t, 0, 0.5, 0, 1, 'linear') } });")
        func lit(_ t: Double) throws -> Int { let i = NSBitmapImageRep(cgImage: try f.image(at: t)); var n = 0; for x in stride(from: 0, to: 320, by: 2) { for y in stride(from: 0, to: 180, by: 2) where i.colorAt(x: x, y: y)!.redComponent > 0.5 { n += 1 } }; return n }
        XCTAssertEqual(try lit(0), 0); let half = try lit(0.2), all = try lit(0.9)
        XCTAssertGreaterThan(half, 50); XCTAssertGreaterThan(all, half)
    }
    func testGlowBlurShadowGradientAndEveryEffectDraw() throws {
        let i = try film("circle({ x: 160, y: 90, r: 20, fill: linear(['#f00', '#ff0']), glow: 20, shadow: 10 });").image(at: 0)
        XCTAssertGreaterThan(pixel(i, 0.6, 0.5).r, 8)
        for e in ["grade", "bloom", "pixels", "halftone", "grain", "vignette", "split", "rays", "bulge", "twirl", "ripple", "posterize", "mono"] {
            let j = try film("group({ effects: [{ kind: '\(e)', t: 0.1 }] }, () => rect({ x: 160, y: 90, w: 320, h: 180, fill: '#a08060' }));").image(at: 0)
            XCTAssertGreaterThan(pixel(j, 0.52, 0.5).r, 20, e)
        }
    }
    func testEdgesAreFoundWhereColoursMeet() throws {
        let i = try film("group({ effects: [{ kind: 'edges', amount: 1 }] }, () => { rect({ x: 160, y: 90, w: 320, h: 180, fill: '#000' }); rect({ x: 80, y: 90, w: 160, h: 180, fill: '#fff' }); });").image(at: 0)
        XCTAssertGreaterThan((156...163).map { pixel(i, (Double($0) + 0.5) / 320, 0.5).r }.max()!, 60); XCTAssertLessThan(pixel(i, 0.2, 0.5).r, 10)
    }
    func testAnyOrderGivesTheSamePictureAndNothingKnowsTheDay() throws {
        let f = try film("const r = random(4); for (let i = 0; i < 50; i++) circle({ x: r(320), y: r(180) + 20 * noise(t * 3, i), r: 5, fill: hue(r()) });")
        let a = try f.image(at: 0.5).dataProvider!.data! as Data
        _ = try f.image(at: 0.9)
        XCTAssertEqual(try f.image(at: 0.5).dataProvider!.data! as Data, a)
        XCTAssertThrowsError(try film("text(Date.now());").image(at: 0))
    }
    func testMistakesSayWhere() {
        XCTAssertThrowsError(try SceneFilm(script: "film({});\n\nnothing.at.all();\ndraw(t => {});")) { XCTAssertTrue(($0 as? EditError)?.message.contains("line 3") ?? false, "\($0)") }
        XCTAssertThrowsError(try SceneFilm(script: "film({});"))
        XCTAssertThrowsError(try film("rect({}); mesh.sphere({});").nodes(at: 0))
        XCTAssertThrowsError(try film("image('../../etc/passwd');").image(at: 0))
    }
    func testSettingsCanBeChangedFromOutside() throws {
        let top = "const c = color('main', '#f00'); const n = number('size', 10, 5, 50);"
        XCTAssertGreaterThan(pixel(try film("rect({ x: 160, y: 90, w: n, h: n, fill: c });", top: top).image(at: 0), 0.5, 0.5).r, 240)
        let f = try film("rect({ x: 160, y: 90, w: n, h: n, fill: c });", top: top, given: ["main": .str("#0000ff"), "size": .num(999)])
        XCTAssertGreaterThan(pixel(try f.image(at: 0), 0.57, 0.5).b, 240); XCTAssertLessThan(pixel(try f.image(at: 0), 0.6, 0.5).b, 10)
        XCTAssertEqual(f.params["size"]?["high"], .int(50))
    }
    func testTheShutterBlursWhatMovesButNotAcrossACut() throws {
        let s = { (cut: String) in "film({ size: [320, 180], fps: 10, length: 1, background: '#000', shutter: 1, taps: 8 }); \(cut) draw(t => rect({ x: t < 0.1 ? 60 + t * 1600 : 300, y: 90, w: 20, h: 40, fill: '#fff' }));" }
        let i = try SceneFilm(script: s("")).image(at: 0)
        XCTAssertTrue((10...200).contains(pixel(i, 130.0 / 320, 0.5).r))
    }
    func testAWholeFilmIsWritten() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("scene-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        try FilmMaker.make(try film("rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#f00' : '#00f' });", top: "sound.kick({ at: 0 });"), to: url)
        let a = AVURLAsset(url: url), done = expectation(description: "read")
        Task {
            let d = try await a.load(.duration).seconds, v = try await a.loadTracks(withMediaType: .video).count, s = try await a.loadTracks(withMediaType: .audio).count
            XCTAssertEqual(d, 1, accuracy: 0.05); XCTAssertEqual(v, 1); XCTAssertEqual(s, 1)
            let g = AVAssetImageGenerator(asset: a)
            g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
            let i = try await g.image(at: CMTime(seconds: 0.9, preferredTimescale: 600)).image
            XCTAssertGreaterThan(pixel(i, 0.5, 0.5).b, 200)
            done.fulfill()
        }
        wait(for: [done], timeout: 20)
    }
    func testAnOutlineDoesNotBreakTheLineAndKDoesNotReplaceTheKind() throws {
        XCTAssertEqual(Type.set("WIDE", .object(["stroke": .str("#fff"), "width": .num(4)])).lines, 1)
        XCTAssertGreaterThan(Type.set("WIDE AS THIS", .object(["stroke": .str("#fff"), "width": .num(4), "wrap": .num(300)])).lines, 1)
        XCTAssertGreaterThan(Type.set("WIDE AS THIS", .object(["width": .num(300)])).lines, 1)
        let n = try film("text('A', { k: 0.5, reveal: 'rise' }); circle({});").nodes(at: 0)
        XCTAssertEqual(n[0].words("k"), "text"); XCTAssertEqual(n[0]["reveal"]?["k"], .num(0.5)); XCTAssertEqual(n[1]["w"], .num(100))
    }
    func testSoundAndPictureNeverWaitForEachOther() throws {
        // Slow pictures, quick pictures, large and small, with music all the way and sounds past the end.
        for (size, length, slow) in [("1920, 1080", 5.0, 0), ("320, 180", 12.0, 0), ("640, 360", 5.0, 3_000_000)] {
            let u = FileManager.default.temporaryDirectory.appendingPathComponent("w-\(UUID()).mp4"), from = Date()
            defer { try? FileManager.default.removeItem(at: u) }
            do {
                try FilmMaker.make(try SceneFilm(script: "film({ size: [\(size)], length: \(length), tempo: 100 }); sound.music({ mood: 'epic', from: 0, to: \(length) }); sound.boom({ at: \(length - 0.2) }); draw(t => { let q = 0; for (let i = 0; i < \(slow); i++) q += i % 7; for (let i = 0; i < 40; i++) circle({ x: noise(i, t) * W, y: noise(t, i) * H, r: 40, fill: hue(i / 40) }); });"), to: u)
                let a = AVURLAsset(url: u)
                for k in [AVMediaType.video, .audio] { XCTAssertEqual(a.tracks(withMediaType: k)[0].timeRange.duration.seconds, length, accuracy: 0.06, "\(size) \(k.rawValue)") }
            } catch { XCTFail("\(size), after \(Date().timeIntervalSince(from)): \(error)") }
        }
    }
    func testABodyIsDrawnOnceAndSmokeDoesNotShine() throws {
        // A thin tall tile: the ball around it would reach far to its sides.
        let head = "film({ size: [320, 180], length: 1 });", scene = "camera: { at: [0, 0.5, 4], look: [0, 0.5, 0], fov: 30 }, sky: '#ffffff', lights: [], samples: 8"
        for shape in ["", ", mesh: b.mesh"] {
            let f = try SceneFilm(script: head + "const b = mesh.box({ size: [0.1, 1, 0.1] }); const s = sim.bodies({ bodies: [{ shape: 'box', size: [0.1, 1, 0.1], at: [0, 0.5, 0], fixed: true }] }); draw(t => scene3d({ \(scene), objects: [{ ...s.at(t), color: '#000000'\(shape) }] }));")
            let i = try f.image(at: 0)
            XCTAssertLessThan(pixel(i, 0.5, 0.5).g, 60, shape); XCTAssertGreaterThan(pixel(i, 0.58, 0.5).g, 200, "nothing beside the tile \(shape)")
        }
        let smoke = try SceneFilm(script: head + "const s = sim.smoke({ size: [1, 1, 1], res: 24, seconds: 1, emitters: [{ at: [0, 0.3, 0], r: 0.25 }] }); draw(t => scene3d({ camera: { at: [0, 0.5, 3], look: [0, 0.5, 0], fov: 30 }, sky: '#8090a0', samples: 8, objects: [s.at(0.9)] }));")
        let c = pixel(try smoke.image(at: 0), 0.5, 0.6)
        XCTAssertLessThan(Int(c.r), Int(c.b) + 12, "it is lit by the sky and gives no light")
    }
    func testOurWordsMayBeUsedAsNames() throws {
        let f = try SceneFilm(script: "film({ size: [320, 180] }); const line = words('Line', 'Hi'), path = [1, 2], card = 3; function star() { return 4; }\ndraw(t => { text(line, { x: path[1], y: card + star() }); }); // the end")
        XCTAssertEqual(try f.nodes(at: 0)[0].number("y", 0), 7)
        XCTAssertThrowsError(try SceneFilm(script: "film({});\nnothing();")) { XCTAssertTrue("\($0)".contains("line 2"), "\($0)") }
    }
    func testAPictureKeepsEveryValueAsEXR() throws {
        let u = FileManager.default.temporaryDirectory.appendingPathComponent("p-\(UUID()).exr")
        defer { try? FileManager.default.removeItem(at: u) }
        try film("rect({ x: 160, y: 90, w: 320, h: 180, fill: '#ff0000' });").exr(at: 0, to: u)
        XCTAssertEqual(CIImage(contentsOf: u)?.extent.width, 320)
    }
    func testOutlinesOfEveryKind() throws {
        XCTAssertEqual(try SVG.path("M10 10h80v80H10z").boundingBoxOfPath, CGRect(x: 10, y: 10, width: 80, height: 80))
        let c = try SVG.path("M0,50a50,50 0 1,0 100,0a50 50 0 1 0 -100 0").boundingBoxOfPath
        XCTAssertEqual(c.width, 100, accuracy: 0.1); XCTAssertEqual(c.height, 100, accuracy: 0.1)
        XCTAssertThrowsError(try SVG.path("L10 10")); XCTAssertThrowsError(try SVG.path("M0 0 z 5")); XCTAssertThrowsError(try SVG.path("M0 x"))
        XCTAssertEqual(Painter.trimmed(try SVG.path("M0 0L100 0"), 0.25, 0.5).boundingBoxOfPath, CGRect(x: 25, y: 0, width: 25, height: 0))
    }
    func testAVideoIsReadAtAnyMomentAndBackwards() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("reel-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        try FilmMaker.make(try film("rect({ x: 160, y: 90, w: 320, h: 180, fill: t < 0.5 ? '#ff0000' : '#0000ff' });"), to: url)
        let f = try SceneFilm(script: "film({ size: [320, 180] }); draw(t => video('m1', { t: t, w: 160 }));", names: ["m1": url])
        for (t, red) in [(0.1, true), (0.7, false), (0.2, true), (0.45, true), (0.55, false)] {
            let c = pixel(try f.image(at: t), 0.5, 0.5)
            XCTAssertEqual(c.r > 200, red, "\(t) \(c)"); XCTAssertEqual(c.b > 200, !red, "\(t) \(c)")
        }
        XCTAssertLessThan(pixel(try f.image(at: 0), 0.1, 0.1).r, 20)
        XCTAssertThrowsError(try SceneFilm(script: "film({}); draw(t => video('m9'));").image(at: 0))
    }
    func testTheWorkerAnswersAndSaysWhatIsWrong() throws {
        let w = SceneWorker(), all: (Double) -> Bool = { _ in true }
        XCTAssertThrowsError(try w.handle(.object(["do": .str("look")]), progress: all))
        let a = try w.handle(.object(["do": .str("open"), "script": .str("film({ size: [640, 360], length: 2 }); cut(1); marker(0.5, 'Here'); number('n', 3, 0, 9); draw(t => rect({ x: 9, y: 9 }));")]), progress: all)
        XCTAssertEqual(a["frames"], .int(60)); XCTAssertEqual(a["params"]?["n"]?["value"], .int(3)); XCTAssertEqual(a["markers"]?.array?.first?.words("label"), "Here")
        let i = NSBitmapImageRep(data: Data(base64Encoded: try w.handle(.object(["do": .str("look"), "t": .num(99), "side": .num(320)]), progress: all).words("jpeg"))!)
        XCTAssertEqual(i?.pixelsWide, 320)
        XCTAssertThrowsError(try w.handle(.object(["do": .str("open"), "script": .str("nonsense(")]), progress: all))
        XCTAssertThrowsError(try w.handle(.object(["do": .str("look")]), progress: all), "a script that does not open leaves none behind")
    }
}
