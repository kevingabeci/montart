import MontartCore
import XCTest

final class OverlayTests: XCTestCase {
    private func op(_ name: String, _ pairs: KeyValuePairs<String, JSON>) -> JSON { .obj([.init("op", .str(name))] + pairs.map { .init($0.key, $0.value) }) }
    private func film() throws -> Edit { try Edit.fresh(base: "v1", fps: 30, frames: 300) }

    func testAnOverlayMovesWithItsPictureAndSurvivesTheFile() throws {
        var e = try film().apply(op("overlay", ["src": .str("m1"), "at": .int(200), "dur": .int(40), "w": .num(0.3), "move": .str("pop"), "key": .object(["color": .str("#00b140")])])).edit
        e = try e.apply(op("split", ["at": .int(150)])).edit
        e = try e.apply(op("remove", ["from": .int(0), "to": .int(50)])).edit
        let o = try XCTUnwrap(e.overlays.first)
        XCTAssertEqual(e.anchorAt(clip: o.clip, f: o.f), 150)
        XCTAssertEqual(try Edit(json: e.json), e)
        e = try e.apply(op("remove", ["from": .int(100), "to": .int(250)])).edit
        XCTAssertNil(e.overlays.first.flatMap { e.anchorAt(clip: $0.clip, f: $0.f) })
    }
    func testMediaNeedsASourceAndShapesHaveNone() throws {
        XCTAssertThrowsError(try film().apply(op("overlay", ["at": .int(0)])))
        XCTAssertThrowsError(try film().apply(op("overlay", ["kind": .str("blur"), "src": .str("m1"), "at": .int(0)])))
        XCTAssertThrowsError(try film().apply(op("overlay", ["src": .str("/etc/passwd"), "at": .int(0)])))
    }
    func testInsertMovesWhatFollowsAndKeepsTheRest() throws {
        let t = try film().apply(op("text", ["at": .int(200), "text": .str("Hi")])).edit
        let e = try t.apply(op("insert", ["at": .int(100), "src": .str("m1"), "in": .int(10), "out": .int(70)])).edit
        XCTAssertEqual(e.total, 360)
        XCTAssertEqual(e.placed.map(\.at), [0, 100, 160])
        XCTAssertEqual(e.anchorAt(clip: e.texts[0].clip, f: e.texts[0].f), 260)
        XCTAssertEqual(try film().apply(op("insert", ["at": .int(300), "src": .str("m1"), "out": .int(30)])).edit.placed.last?.at, 300)
    }
    func testAHeldPictureCanBeCutAndItsLengthChanged() throws {
        var e = try film().apply(op("freeze", ["at": .int(100), "dur": .int(60)])).edit
        XCTAssertEqual(e.total, 360)
        XCTAssertEqual(e.toSource(130)?.f, 100)
        XCTAssertEqual(e.toSource(160)?.f, 100)
        XCTAssertEqual(e.toSource(161)?.f, 101)
        e = try e.apply(op("split", ["at": .int(120)])).edit
        XCTAssertEqual(e.placed.map { $0.end - $0.at }, [100, 20, 40, 200])
        let held = e.clips[1].id
        XCTAssertThrowsError(try e.apply(op("trim", ["clip": .str(held), "edge": .str("out"), "to": .int(200)])))
        XCTAssertEqual(try e.apply(op("clip", ["clip": .str(held), "hold": .int(90)])).edit.total, 430)
        XCTAssertEqual(try Edit(json: e.json), e)
    }
    func testAJoinBelongsToTheClipAfterTheCut() throws {
        let e = try film().apply(op("split", ["at": .int(150)])).edit
        let join = JSON.object(["type": .str("dissolve"), "dur": .int(20)])
        XCTAssertEqual(try e.apply(op("clip", ["clip": .str(e.clips[1].id), "enter": join])).edit.total, 300)
        XCTAssertThrowsError(try e.apply(op("clip", ["clip": .str(e.clips[0].id), "leave": join])))
    }
    func testAnAgentCannotCoverALockedPart() throws {
        let e = try film().apply(op("lock", ["from": .int(100), "to": .int(200)])).edit
        XCTAssertThrowsError(try e.apply(op("overlay", ["kind": .str("blur"), "at": .int(90), "dur": .int(30)]), by: "agent"))
        XCTAssertNoThrow(try e.apply(op("overlay", ["kind": .str("blur"), "at": .int(20), "dur": .int(30)]), by: "agent"))
    }
    func testMediaOfAnotherRateIsCountedInTheFilmsFrames() throws {
        let sources = [(id: "m1", info: SourceInfo(fps: 60, frames: 120)), (id: "v1", info: SourceInfo(fps: 30, frames: 300))]
        XCTAssertNoThrow(try EditStore.checkSources(try film().apply(op("insert", ["at": .int(0), "src": .str("m1"), "out": .int(60)])).edit, sources))
        XCTAssertThrowsError(try EditStore.checkSources(try film().apply(op("insert", ["at": .int(0), "src": .str("m1"), "out": .int(90)])).edit, sources))
        XCTAssertThrowsError(try EditStore.checkSources(try film().apply(op("overlay", ["src": .str("m2"), "at": .int(0)])).edit, sources))
    }

    func testAnAgentCannotChangeTheFadesOverALockedPart() throws {
        var e = try film().apply(op("sound", ["kind": .str("music"), "file": .str("0123456789abcdef01234567.mp3"), "name": .str("Song"), "at": .int(0), "dur": .int(300)])).edit
        e = try e.apply(op("lock", ["from": .int(100), "to": .int(200)])).edit
        for k in ["fadeIn", "fadeOut"] {
            let o = JSON.object(["op": .str("sound"), "id": .str(e.sounds[0].id), k: .int(250)])
            XCTAssertThrowsError(try e.apply(o, by: "agent"), k); XCTAssertNoThrow(try e.apply(o))
        }
    }
    func testAnAgentCannotChangeTheClipSeenThroughALockedJoin() throws {
        var e = try film().apply(op("split", ["at": .int(150)])).edit
        e = try e.apply(op("clip", ["clip": .str(e.clips[1].id), "enter": .object(["type": .str("dissolve"), "dur": .int(20)])])).edit
        let locked = try e.apply(op("lock", ["from": .int(150), "to": .int(250)])).edit, before = JSON.str(e.clips[0].id)
        XCTAssertThrowsError(try locked.apply(op("clip", ["clip": before, "flip": .bool(true)]), by: "agent"))
        // Past the join it is not seen, so there it may change.
        let later = try e.apply(op("lock", ["from": .int(180), "to": .int(250)])).edit
        XCTAssertNoThrow(try later.apply(op("clip", ["clip": before, "flip": .bool(true)]), by: "agent"))
        // Cutting the clip before in two shows nothing else.
        XCTAssertNoThrow(try locked.apply(op("split", ["at": .int(50)]), by: "agent"))
    }
}
