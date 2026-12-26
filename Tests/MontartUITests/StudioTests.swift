import AVFoundation
import AppKit
import MontartCore
@testable import MontartScene
@testable import MontartUI
import XCTest

@MainActor final class StudioTests: XCTestCase {
    private var root: URL!
    /// The app built beside these tests, which has the process the scripts run in.
    private var app: URL { Bundle(for: Self.self).bundleURL.deletingLastPathComponent().appendingPathComponent("Montart") }
    private func model() -> Model { let m = Model(library: Library(root: root)); m.studio = Studio(model: m, program: app); return m }
    override func setUp() async throws { root = FileManager.default.temporaryDirectory.appendingPathComponent("studio-\(UUID())") }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: root) }
    private let red = "film({ size: [320, 180], length: 1 }); const c = color('main', '#ff0000'); draw(t => rect({ x: 160, y: 90, w: 320, h: 180, fill: c }));"

    func testAScriptIsReadSeenChangedAndUndone() async throws {
        let m = model(), s = m.studio
        m.newScript()
        XCTAssertTrue(m.showStudio)
        s.write(red)
        try await s.read()
        XCTAssertEqual(s.seconds, 1); XCTAssertEqual(s.size.width, 320)
        s.write("film({}); draw(t => nothing());")
        do { try await s.read(); s.look() } catch {}
        for _ in 0..<50 where s.trouble == nil { try await Task.sleep(for: .milliseconds(100)) }
        XCTAssertTrue(s.trouble?.contains("nothing") ?? false, s.trouble ?? "no trouble")
        s.undo(-1)
        XCTAssertEqual(s.draft?.script, red)
        try await s.read()
        XCTAssertNil(s.trouble)
        XCTAssertEqual(Library(root: root).scripts(home: nil).first?.script, red, "it is kept on disk")
        m.leaveStudio()
        XCTAssertFalse(m.showStudio)
    }
    func testAScriptThatNeverEndsIsStoppedAndTheNextOneRuns() async throws {
        let h = SceneHelper(program: app)
        let t = Task { try await h.open(script: "film({}); for (;;) {}") }
        try await Task.sleep(for: .seconds(1))
        t.cancel()
        do { _ = try await t.value; XCTFail("it cannot end") } catch {}
        let f = try await h.open(script: red)
        XCTAssertEqual(f["frames"], .int(30))
        // Pictures come in many pieces; every one must be whole, however many are asked for at once.
        _ = try await h.open(script: "film({ size: [1280, 720], length: 2 }); const r = random(1); draw(t => { for (let i = 0; i < 300; i++) circle({ x: noise(i, t) * 1280, y: noise(t, i) * 720, r: 30, fill: hue(i / 300) }); });")
        var sizes: [Int] = []
        for i in 0..<6 {
            let d = Data(base64Encoded: try await h.ask("look", [("t", .num(Double(i) / 4)), ("side", .num(1280))]).words("jpeg"))!
            XCTAssertEqual(Array(d.suffix(2)), [0xff, 0xd9]); XCTAssertNotNil(NSBitmapImageRep(data: d)); sizes.append(d.count)
        }
        XCTAssertGreaterThan(sizes.min()!, 70_000, "larger than one piece of a pipe")
        await h.stop()
    }
    func testSoundAndSpeechAreMadeInTheOtherProcess() async throws {
        let h = SceneHelper(program: app), out = root.appendingPathExtension("wav")
        defer { try? FileManager.default.removeItem(at: out) }
        func loud(_ script: String, _ from: Double, _ to: Double) async throws -> Float {
            _ = try await h.open(script: script)
            _ = try await h.ask("sound", [("out", .str(out.path))], patience: 60)
            let f = try AVAudioFile(forReading: out), b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: AVAudioFrameCount(f.length))!
            try f.read(into: b)
            return (Int(from * 48000)..<Int(to * 48000)).reduce(0) { max($0, abs(b.floatChannelData![0][$1])) }
        }
        let kick = try await loud("film({ length: 2 }); sound.kick({ at: 1 }); draw(t => {});", 1, 1.2)
        XCTAssertGreaterThan(kick, 0.05)
        let voice = try await loud("film({ length: 3 }); sound.speak({ text: 'Hello from Montart', at: 0.5 }); draw(t => {});", 0.5, 2.5)
        XCTAssertGreaterThan(voice, 0.05, "the voice is heard")
        await h.stop()
    }
    func testAMistakeInTheSoundIsTold() async throws {
        let h = SceneHelper(program: app)
        _ = try await h.open(script: "film({ length: 1 }); sound.speak({ text: 'Hi', voice: 'nobody' }); draw(t => {});")
        do { _ = try await h.ask("sound", [("out", .str(root.path + ".wav"))]); XCTFail("there is no such voice") }
        catch { XCTAssertTrue("\(error)".contains("nobody"), "\(error)") }
        await h.stop()
    }
    func testAgentWritesChangesSeesAndMakesAFilmThenAPieceForIt() async throws {
        let m = model()
        func run(_ n: String, _ a: JSON) async -> ToolAnswer { await m.runTool(n, a) }
        func said(_ a: ToolAnswer) -> String { a.parts.compactMap { $0["text"]?.string }.joined() }
        let guide = await run("studio_guide", .object([:]))
        XCTAssertTrue(said(guide).contains("draw(t"))
        let wrong = await run("write_scene", .object(["name": .str("Red"), "script": .str("film({}); oops"), "film": .bool(true)]))
        XCTAssertTrue(wrong.failed); XCTAssertTrue(said(wrong).contains("oops"), said(wrong))
        let id = try XCTUnwrap(m.studio.draft?.id)
        let wrote = await run("write_scene", .object(["name": .str("Red"), "script": .str(red), "scene": .str(id)]))
        XCTAssertFalse(wrote.failed, said(wrote))
        let bad = await run("change_scene", .object(["changes": .arr([.object(["old": .str("160"), "new": .str("1")])])]))
        XCTAssertFalse(bad.failed, "160 is there once")
        let twice = await run("change_scene", .object(["changes": .arr([.object(["old": .str("180"), "new": .str("1")])])]))
        XCTAssertTrue(twice.failed && said(twice).contains("2 times"), said(twice))
        _ = await run("change_scene", .object(["changes": .arr([.object(["old": .str("x: 1,"), "new": .str("x: 160,")])]), "settings": .object(["main": .str("#0000ff")])]))
        let seen = await run("see_scene", .object(["times": .arr([.num(0.5)]), "large": .bool(true)]))
        let image = try XCTUnwrap(seen.parts.compactMap { $0["data"]?.string }.first.flatMap { Data(base64Encoded: $0) }.flatMap { NSBitmapImageRep(data: $0) })
        XCTAssertGreaterThan(image.colorAt(x: 100, y: 90)!.blueComponent, 0.9)
        let made = await run("make_scene", .object([:]))
        XCTAssertFalse(made.failed, said(made))
        XCTAssertEqual(m.project?.ref.id, id); XCTAssertEqual(m.total, 30); XCTAssertFalse(m.showStudio)

        // A piece over that film, then the same piece made again in its place.
        _ = await run("write_scene", .object(["name": .str("Title"), "clear": .bool(true), "script": .str("film({ size: [320, 180], length: 0.5, background: '#00000000' }); draw(t => rect({ x: 80, y: 90, w: 60, h: 60, fill: '#00ff00' }));")]))
        let piece = await run("make_scene", .object(["place": .str("over"), "at": .int(3)]))
        XCTAssertFalse(piece.failed, said(piece))
        let media = try XCTUnwrap(m.bin.first)
        XCTAssertEqual(m.shown?.overlays.first?.src, media.id); XCTAssertEqual(media.label, "Title")
        let film = await run("see", .object(["frames": .arr([.int(8)])]))
        let i = try XCTUnwrap(film.parts.compactMap { $0["data"]?.string }.first.flatMap { Data(base64Encoded: $0) }.flatMap { NSBitmapImageRep(data: $0) })
        XCTAssertGreaterThan(i.colorAt(x: i.pixelsWide / 4, y: i.pixelsHigh / 2)!.greenComponent, 0.7, "the piece")
        XCTAssertGreaterThan(i.colorAt(x: i.pixelsWide * 3 / 4, y: i.pixelsHigh / 2)!.blueComponent, 0.7, "the film shows where the piece is clear")
        let scene = try XCTUnwrap(Library(root: root).scripts(home: id).first)
        _ = await run("change_scene", .object(["scene": .str(scene.id), "changes": .arr([.object(["old": .str("#00ff00"), "new": .str("#ff0000")])])]))
        let again = await run("make_scene", .object([:]))
        XCTAssertFalse(again.failed, said(again))
        XCTAssertEqual(m.bin.count, 1); XCTAssertNotEqual(m.bin.first?.url, media.url)
        let back = try await Project.open(m.project!.ref, in: Library(root: root))
        XCTAssertEqual(back.bin.first?.url.lastPathComponent, m.bin.first?.url.lastPathComponent, "and it is still so when opened again")
    }
}
