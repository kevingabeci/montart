import MontartCore
import XCTest

final class HandoffTests: XCTestCase {
    private func op(_ name: String, _ pairs: KeyValuePairs<String, JSON>) -> JSON { .obj([.init("op", .str(name))] + pairs.map { .init($0.key, $0.value) }) }

    func testSubtitlesGoOutAndComeBack() throws {
        let list = [Subtitle(from: 0.5, to: 2, text: "Hello there"), Subtitle(from: 3661.25, to: 3662, text: "An hour in")]
        XCTAssertTrue(Handoff.srt(list).hasPrefix("1\n00:00:00,500 --> 00:00:02,000\nHello there\n\n2\n01:01:01,250"))
        XCTAssertEqual(try Handoff.subtitles(Handoff.srt(list)), list)
        XCTAssertEqual(try Handoff.subtitles(Handoff.vtt(list)), list)
    }
    func testSubtitlesFromElsewhere() throws {
        let file = "WEBVTT\r\n\r\nNOTE x\r\n\r\n00:01.000 --> 00:02.500 align:start\r\n<i>Two</i>\r\nlines\r\n\r\nbad --> worse\r\nno\r\n"
        XCTAssertEqual(try Handoff.subtitles(file), [Subtitle(from: 1, to: 2.5, text: "Two lines")])
        XCTAssertThrowsError(try Handoff.subtitles("nothing here"))
    }
    func testSubtitleLinesBecomeWordsInOrder() {
        let w = Handoff.words([Subtitle(from: 1, to: 3, text: "a longer word")])
        XCTAssertEqual(w.map(\.t), ["a", "longer", "word"])
        XCTAssertEqual(w[0].s, 1); XCTAssertLessThanOrEqual(w[2].e, 3)
        for (a, b) in zip(w, w.dropFirst()) { XCTAssertLessThan(a.e, b.s + 0.0001) }
    }
    func testChaptersStartAtZeroAndKeepTheirDistance() {
        XCTAssertEqual(Handoff.chapters([(at: 3, label: "Hi"), (at: 8, label: "Too near"), (at: 65, label: "Next"), (at: 3700, label: "End")]), "0:00 Hi\n1:05 Next\n1:01:40 End")
    }
    func testTheEditForOtherProgramsIsWellFormed() throws {
        var e = try Edit.fresh(base: "v1", fps: 30000.0 / 1001, frames: 300)
        for o in [op("split", ["at": .int(100)]), op("remove", ["from": .int(100), "to": .int(150)]), op("freeze", ["at": .int(50), "dur": .int(20)]),
                  op("overlay", ["src": .str("m1"), "at": .int(10), "dur": .int(30), "w": .num(0.3)]), op("text", ["at": .int(5), "text": .str("A < B & \"C\"")])] { e = try e.apply(o).edit }
        let s = Handoff.fcpxml(e, name: "Q&A", sources: [
            .init(id: "v1", name: "Film", url: URL(fileURLWithPath: "/a b/film.mp4"), width: 1920, height: 1080, seconds: 10.01, sound: true, fps: 30000.0 / 1001),
            .init(id: "m1", name: "Logo", url: URL(fileURLWithPath: "/x.mp4"), width: 640, height: 360, seconds: 60, sound: false, fps: 1, picture: URL(fileURLWithPath: "/logo.png"))], sounds: [], markers: [(at: 60, text: "Look")])
        let doc = try XMLDocument(xmlString: s)
        XCTAssertEqual(try doc.nodes(forXPath: "//spine/*").count, e.placed.count)
        XCTAssertEqual(try doc.nodes(forXPath: "//sequence/@duration").first?.stringValue, "\(e.total * 1001)/30000s")
        XCTAssertEqual(try doc.nodes(forXPath: "//title//text/text-style").first?.stringValue, "A < B & \"C\"")
        XCTAssertEqual(try doc.nodes(forXPath: "//marker").count, 1)
        XCTAssertTrue(s.contains("file:///a%20b/film.mp4")); XCTAssertTrue(s.contains("logo.png"))
    }
    func testCaptionChoicesAndCleanVoiceSurviveTheFile() throws {
        let plain = try Edit.fresh(base: "v1", fps: 30, frames: 300)
        XCTAssertNil(plain.json["clean"]); XCTAssertNil(plain.json["captions"]?["color"])
        var e = try plain.apply(op("captions", ["on": .bool(true), "style": .str("karaoke"), "color": .str("#00ff00"), "size": .num(1.2), "y": .num(0.5), "caps": .bool(true)])).edit
        e = try e.apply(op("clean", ["amount": .num(0.8)])).edit
        XCTAssertEqual(try Edit(json: e.json), e)
        XCTAssertNil(try e.apply(op("clean", ["amount": .null])).edit.clean)
        XCTAssertThrowsError(try e.apply(op("clean", ["amount": .num(3)])))
    }

    func testSlipsAreFoundAndPlainRepeatsAreLeft() {
        func words(_ s: String) -> [ExactWord] { s.split(separator: " ").enumerated().map { i, t in ExactWord(key: "\(i)", at: i * 10, end: i * 10 + 8, t: String(t), s: Double(i * 10), e: Double(i * 10 + 8)) } }
        XCTAssertEqual(slipsFor(words("So, um, uh I think the I think the best is very very good"), fps: 30, length: 200).map(\.text), ["um, uh", "I think the"])
        XCTAssertEqual(slipsFor(words("no no no it is really really that that good"), fps: 30, length: 200), [])
        XCTAssertEqual(slipsFor(words("the the end"), fps: 30, length: 30).map(\.text), ["the"])
    }

    func testNamesFromAFileCannotWriteIntoTheHandoff() throws {
        let bad = "x\"/><evil a=\"", e = try Edit.fresh(base: "v1", fps: 30, frames: 90).apply(op("text", ["at": .int(0), "text": .str("Hi")])).edit
        var j = e.json
        var t = j["texts"]!.array![0]; t["id"] = .str(bad); j["texts"] = .arr([t])
        j["sounds"] = .arr([.object(["id": .str(bad), "kind": .str("fx"), "file": .str("0123456789abcdef01234567.mp3"), "name": .str(bad), "clip": .str(e.clips[0].id), "f": .int(0), "dur": .int(30), "db": .int(0)])])
        guard let read = try? Edit(json: j) else { return }
        let s = Handoff.fcpxml(read, name: bad, sources: [.init(id: "v1", name: bad, url: URL(fileURLWithPath: "/a.mp4"), width: 64, height: 36, seconds: 3, sound: true, fps: 30)], sounds: [(id: bad, url: URL(fileURLWithPath: "/b.mp3"), seconds: 1)])
        XCTAssertEqual(try XMLDocument(xmlString: s).nodes(forXPath: "//evil").count, 0)
    }
}
