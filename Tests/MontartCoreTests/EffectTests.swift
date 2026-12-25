import MontartCore
import XCTest

final class EffectTests: XCTestCase {
    private func op(_ s: String) throws -> JSON { try JSON.parse(Data(s.utf8)) }
    private func film() throws -> Edit { try Edit.fresh(base: "v1", fps: 30, frames: 300) }

    func testEffectsSurviveSavingAndPlainFilmsStayAsTheyWere() throws {
        var e = try film()
        XCTAssertNil(e.json["clips"]?.array?[0]["look"], "a film without effects is written as before")
        e = try e.apply(op(#"{"op":"clip","clip":"k1","look":{"preset":"film","grain":0.2},"zoomTo":{"scale":1.5},"enter":{"type":"black","dur":12},"leave":{"type":"zoom","dur":8}}"#)).edit
        e = try e.apply(op(##"{"op":"text","at":10,"text":"Hi","move":"pop","color":"#ff6a5c","size":1.5}"##)).edit
        XCTAssertEqual(try Edit(json: e.json), e)
        XCTAssertEqual(e.clips[0].look?.value("grain"), 0.2)
        XCTAssertEqual(e.clips[0].look?.value("saturation"), 0.82)
        XCTAssertTrue(e.isEdited)
        e = try e.apply(op(#"{"op":"clip","clip":"k1","look":null,"zoomTo":null,"enter":null,"leave":null}"#)).edit
        XCTAssertFalse(e.clips[0].hasEffects)
    }
    func testACutKeepsEachEffectAtItsOwnEnd() throws {
        var e = try film().apply(op(#"{"op":"clip","clip":"k1","zoomTo":{"scale":2},"enter":{"type":"black"},"leave":{"type":"white"}}"#)).edit
        e = try e.apply(op(#"{"op":"split","at":150}"#)).edit
        XCTAssertEqual(e.clips[0].enter?.type, "black"); XCTAssertNil(e.clips[0].leave)
        XCTAssertNil(e.clips[1].enter); XCTAssertEqual(e.clips[1].leave?.type, "white")
        XCTAssertEqual(e.clips[0].zoomTo, e.clips[1].zoom, "the slow zoom does not jump at the cut")
        XCTAssertEqual(e.clips[1].zoomTo?.scale, 2)
    }
    func testBadEffectsAreRefused() throws {
        for bad in [#""look":{"preset":"nope"}"#, #""look":{"contrast":9}"#, #""look":{"magic":1}"#, #""look":3"#, #""enter":{"type":"nope"}"#, #""leave":{"type":"black","dur":0}"#, #""zoomTo":{"scale":9}"#] {
            XCTAssertThrowsError(try film().apply(op("{\"op\":\"clip\",\"clip\":\"k1\",\(bad)}")), bad)
        }
        XCTAssertThrowsError(try film().apply(op(#"{"op":"text","at":1,"text":"a","color":"red"}"#)))
        XCTAssertThrowsError(try film().apply(op(#"{"op":"text","at":1,"text":"a","move":"spin"}"#)))
    }
    func testAnAgentCannotMoveAnEffectInsideALockByTrimmingBesideIt() throws {
        for effect in [#""zoomTo":{"scale":2}"#, #""enter":{"type":"black","dur":60}"#, #""leave":{"type":"black","dur":60}"#] {
            var e = try film().apply(op("{\"op\":\"clip\",\"clip\":\"k1\",\(effect)}")).edit
            e = try e.apply(op(#"{"op":"lock","from":30,"to":270}"#)).edit
            XCTAssertThrowsError(try e.apply(op(#"{"op":"trim","clip":"k1","edge":"in","to":20}"#), by: "agent"), effect)
            XCTAssertThrowsError(try e.apply(op(#"{"op":"trim","clip":"k1","edge":"out","to":280}"#), by: "agent"), effect)
        }
    }
    func testAnAgentCannotPutAnEffectOnALockedStretch() throws {
        let e = try film().apply(op(#"{"op":"lock","from":0,"to":100}"#)).edit
        XCTAssertThrowsError(try e.apply(op(#"{"op":"clip","clip":"k1","look":{"preset":"mono"}}"#), by: "agent"))
        XCTAssertThrowsError(try e.apply(op(#"{"op":"many","ops":[{"op":"clip","clip":"k1","enter":{"type":"black"}}]}"#), by: "agent"))
        XCTAssertNoThrow(try e.apply(op(#"{"op":"clip","clip":"k1","look":{"preset":"mono"}}"#)))
    }

    func testAddedSoundsFollowTheirPicture() throws {
        let file = String(repeating: "a", count: 24) + ".mp3"
        func add(_ kind: String, _ at: Int) throws -> JSON { try op("{\"op\":\"sound\",\"kind\":\"\(kind)\",\"file\":\"\(file)\",\"name\":\"x\",\"at\":\(at),\"dur\":60}") }
        XCTAssertNil(try film().json["sounds"], "a film without them keeps its old shape")
        for bad in ["../x.mp3", "/etc/passwd", "a.mp3"] { XCTAssertThrowsError(try film().apply(try op("{\"op\":\"sound\",\"kind\":\"fx\",\"file\":\"\(bad)\",\"name\":\"x\",\"at\":0,\"dur\":9}"))) }
        var e = try film().apply(try add("music", 0)).edit.apply(try add("fx", 100)).edit
        XCTAssertEqual(try Edit(json: e.json).sounds, e.sounds)
        e = try e.apply(try op(#"{"op":"remove","from":0,"to":50}"#)).edit
        XCTAssertEqual(e.sounds.map { e.anchorAt(clip: $0.clip, f: $0.f) }, [0, 50], "music goes on, the effect moves with its picture")
        XCTAssertEqual(try e.apply(try op(#"{"op":"remove","from":40,"to":60}"#)).edit.sounds.map(\.kind), ["music"])
        let locked = try e.apply(try op(#"{"op":"lock","from":100,"to":200}"#)).edit
        XCTAssertThrowsError(try locked.apply(try add("fx", 120), by: "agent"))
        XCTAssertNoThrow(try locked.apply(try add("fx", 10), by: "agent"))
    }

    func testMusicStaysInItsPlaceInTheFilm() throws {
        let file = String(repeating: "a", count: 24) + ".mp3"
        func start(_ e: Edit) -> Int? { e.sounds.first.flatMap { e.anchorAt(clip: $0.clip, f: $0.f) } }
        let base = try film().apply(op("{\"op\":\"sound\",\"kind\":\"music\",\"file\":\"\(file)\",\"name\":\"x\",\"at\":0,\"dur\":60}")).edit
        let first = base.clips[0].id
        XCTAssertEqual(start(try base.apply(op("{\"op\":\"trim\",\"clip\":\"\(first)\",\"edge\":\"in\",\"to\":30}")).edit), 0, "trimming the start keeps it")
        let two = try base.apply(op(#"{"op":"split","at":100}"#)).edit
        XCTAssertEqual(start(try two.apply(op("{\"op\":\"slip\",\"clip\":\"\(first)\",\"by\":20}")).edit), 0)
        XCTAssertEqual(start(try two.apply(op("{\"op\":\"move\",\"clip\":\"\(first)\",\"index\":1}")).edit), 0, "moving the first piece away leaves it at the start")
        let id = two.sounds[0].id
        let later = try two.apply(op("{\"op\":\"sound\",\"id\":\"\(id)\",\"at\":150}")).edit
        XCTAssertEqual(start(try later.apply(op(#"{"op":"remove","from":120,"to":180}"#)).edit), 120, "it goes on from the cut, not from the start of the film")
        XCTAssertEqual(start(try later.apply(op(#"{"op":"remove","from":0,"to":50}"#)).edit), 100)
    }
}
