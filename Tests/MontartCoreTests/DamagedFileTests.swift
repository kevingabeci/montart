// Files we did not write must be refused, never crash or grow without limit.
import XCTest
@testable import MontartCore

private func be32(_ n: Int) -> [UInt8] { [UInt8(n >> 24 & 255), UInt8(n >> 16 & 255), UInt8(n >> 8 & 255), UInt8(n & 255)] }

/// A version 2 pack index holding one object named 0xAB..., at `offset`.
private func index(offset: Int, count: Int = 1, fanout: ((Int) -> Int)? = nil) -> [UInt8] {
    var d: [UInt8] = [0xff, 0x74, 0x4f, 0x63] + be32(2)
    for i in 0..<256 { d += be32(fanout?(i) ?? (i >= 0xab ? count : 0)) }
    d += [UInt8](repeating: 0xab, count: 20) + be32(0) + be32(offset) + [UInt8](repeating: 0, count: 40)
    return d
}

final class DamagedFileTests: XCTestCase {
    private let oid = [UInt8](repeating: 0xab, count: 20)
    private func reader() -> GitReader { GitReader(folder: FileManager.default.temporaryDirectory.appendingPathComponent("none")) }

    func testDeltaSizesMustMatch() {
        let base = Data("hello".utf8)
        // base size 5, result size 5: copy all five
        XCTAssertEqual(GitReader.delta(base, Data([5, 5, 0x90, 5])), base)
        XCTAssertNil(GitReader.delta(base, Data([4, 5, 0x90, 5])), "wrong base size")
        XCTAssertNil(GitReader.delta(base, Data([5, 3, 0x90, 5])), "output would pass the declared size")
        XCTAssertNil(GitReader.delta(base, Data([5, 9, 0x90, 5])), "output short of the declared size")
        XCTAssertNil(GitReader.delta(base, Data([5, 0xff, 0xff, 0xff, 0xff, 0x0f, 0x90, 5])), "over the cap")
        XCTAssertNil(GitReader.delta(base, Data([5] + [UInt8](repeating: 0x80, count: 30))), "endless number")
        // many large copies of a large base may not grow past what was declared
        let big = Data(count: 0x10000)
        var bomb: [UInt8] = [0x80, 0x80, 0x04, 0x80, 0x80, 0x04]
        bomb += [UInt8](repeating: 0x80, count: 5000)
        XCTAssertNil(GitReader.delta(big, Data(bomb)))
    }

    func testIndexIsCheckedAgainstItsLength() {
        let r = reader()
        XCTAssertEqual(r.offset(index(offset: 99), oid), 99)
        XCTAssertNil(r.offset(index(offset: 99, count: 1_000_000), oid), "count larger than the file")
        XCTAssertNil(r.offset(index(offset: 99, fanout: { $0 == 3 ? 5 : ($0 >= 0xab ? 1 : 0) }), oid), "fanout goes down")
        XCTAssertNil(r.offset(Array(index(offset: 99).prefix(900)), oid), "cut short")
        XCTAssertNil(r.offset(index(offset: 0x8fff_ffff), oid), "large offset past the end")
        XCTAssertNil(r.offset([], oid))
    }

    func testPackOffsetsAndDepthAreChecked() {
        let r = reader()
        let pack = Data([UInt8](repeating: 0, count: 12) + [0x35, 0x78, 0x9c] + [UInt8](repeating: 0xff, count: 30))
        XCTAssertNil(r.packed(pack, 1 << 40, 0))
        XCTAssertNil(r.packed(pack, -5, 0))
        XCTAssertNil(r.packed(pack, 12, 60), "too deep")
        XCTAssertNil(r.packed(pack, 12, 0), "damaged data")
        // an offset delta pointing at itself or before the pack
        XCTAssertNil(r.packed(Data([UInt8](repeating: 0, count: 12) + [0x61, 0x00, 1, 2]), 12, 0))
        XCTAssertNil(r.packed(Data([UInt8](repeating: 0, count: 12) + [0x61] + [UInt8](repeating: 0xff, count: 40)), 12, 0))
    }

    func testDamagedPackInAFolderReadsAsNoVersions() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("montart-bad-\(UUID())")
        defer { try? FileManager.default.removeItem(at: folder) }
        try writeAtomic(Data((String(repeating: "ab", count: 20) + "\n").utf8), to: folder.appendingPathComponent(".git/refs/tags/v1"))
        try writeAtomic(Data((String(repeating: "cd", count: 20) + "\n").utf8), to: folder.appendingPathComponent(".git/refs/tags/v99999999999999999999999"))
        try writeAtomic(Data(index(offset: 4_000_000)), to: folder.appendingPathComponent(".git/objects/pack/a.idx"))
        try writeAtomic(Data("not a pack".utf8), to: folder.appendingPathComponent(".git/objects/pack/a.pack"))
        let v = FolderStore(folder: folder, backups: folder).versions()
        XCTAssertEqual(v.count, 2)
        XCTAssertNil(v[0].video)
    }

    func testLoneSurrogatesDoNotTakeTheNextCharacter() throws {
        func read(_ s: String) throws -> String? { try JSON.parse(Data("\"\(s)\"".utf8)).string }
        XCTAssertEqual(try read(#"\ud83d\ude00"#), "\u{1F600}")
        XCTAssertEqual(try read(#"\ud83d\u0041"#), "\u{FFFD}A")
        XCTAssertEqual(try read(#"\ud83d\n"#), "\u{FFFD}\n")
        XCTAssertEqual(try read(#"\ud83dxx\udc00"#), "\u{FFFD}xx\u{FFFD}")
        XCTAssertThrowsError(try read(#"\ud83d\uzzzz"#))
    }

    func testEditFileWithImpossibleNumbersIsRefused() throws {
        let good = try Edit.fresh(base: "v1", fps: 30, frames: 90)
        for (key, value) in [("out", JSON.num(9e14)), ("speed", .num(1e-300)), ("in", .int(-4))] {
            var j = good.json, clip = j["clips"]!.array![0]
            clip[key] = value
            j["clips"] = .arr([clip])
            XCTAssertThrowsError(try Edit(json: j), key)
        }
    }
}

final class DamagedProjectTests: XCTestCase {
    var dir: URL!
    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("montart-damaged-\(UUID())")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: dir) }

    private let sources = [(id: "v1", info: SourceInfo(fps: 30, frames: 300))]

    private func project(_ clips: [(Int, Int, Double?)], extra: (inout JSON) -> Void = { _ in }) throws -> FolderStore {
        var e = try Edit.fresh(base: "v1", fps: 30, frames: 300).json
        e["clips"] = .arr(clips.enumerated().map { i, c in
            var o = JSON.object(["id": .str("k\(i)"), "src": .str("v1"), "in": .int(c.0), "out": .int(c.1)])
            if let s = c.2 { o["speed"] = .num(s) }
            return o
        })
        extra(&e)
        let doc = JSON.object(["schema": .int(1), "sheets": .object(["main": .object(["cursor": .int(0), "rev": .int(0),
            "history": .arr([.object(["rev": .int(0), "label": .str("Start"), "edit": e])])])])])
        try writeAtomic(doc.data(), to: dir.appendingPathComponent(".kgr/edit.json"))
        return FolderStore(folder: dir, backups: dir.appendingPathComponent("b"))
    }
    private func loads(_ store: FolderStore) -> Bool { (try? EditStore(store: store).current(sources)) != nil }

    func testEditListSizesAndSourceLengthsAreChecked() throws {
        XCTAssertTrue(loads(try project([(0, 300, nil)])))
        XCTAssertTrue(loads(try project([(0, 301, nil)])), "one frame of difference between frame counters is let through")
        XCTAssertFalse(loads(try project([(0, 900_000, nil)])), "past the end of the video")
        XCTAssertFalse(loads(try project(Array(repeating: (0, 1, nil), count: 2001))), "too many clips")
        XCTAssertFalse(loads(try project([(0, 100_000_000, 0.25)])), "too long")
        XCTAssertFalse(loads(try project([(0, 300, nil)]) { $0["texts"] = .arr([.object(["id": .str("t"), "clip": .str("k0"), "text": .str("a"), "f": .num(1e18)])]) }))
        XCTAssertFalse(loads(try project([(0, 300, nil)]) { $0["layers"] = .object(["voice": .object(["db": .num(1e300)])]) }))
        XCTAssertFalse(loads(try project([(0, 300, nil)]) { $0["rev"] = .num(1e300) }))
    }

    func testFrameTimesNeverTrap() {
        for f in [Int.max, Int.min, 1 << 40, -5] { XCTAssertTrue(frameTime(f, fps: 30).isValid) }
        XCTAssertTrue(frameTime(1, fps: .infinity).isValid)
        XCTAssertTrue(frameTime(1, fps: 0).isValid)
    }

    func testNewIdsNeverRepeatAnOldOne() throws {
        let entries = ["c9223372036854775807", "c1000000000", "c1000000001", "c99999999999999999999999"].map {
            JSON.object(["id": .str($0), "version": .str("v1"), "at": .num(1), "text": .str("x"), "created_at": .str("then")])
        }
        let store = FolderStore(folder: dir, backups: dir.appendingPathComponent("b"))
        try writeAtomic(JSON.arr(entries).data(), to: dir.appendingPathComponent(".v2/comments/comments.json"))
        let book = Notebook(store: store, via: "kgr")
        let a = try book.create(version: "v1", at: 2, text: "one"), b = try book.create(version: "v1", at: 3, text: "two")
        XCTAssertEqual(a, "c1000000002")
        let ids = try book.list().map(\.id)
        XCTAssertEqual(Set(ids).count, ids.count)
        XCTAssertNotEqual(a, b)

        try writeAtomic(JSON.object(["schema": .int(1), "comments": .object([a: .object(["replies": .arr([
            .object(["id": .str("r9223372036854775807"), "by": .str("agent"), "text": .str("x")]),
            .object(["id": .str("r1"), "by": .str("agent"), "text": .str("y")])])])]), "scores": .object(["v1": .object(["score": .num(1e300)])])]).data(),
            to: dir.appendingPathComponent(".kgr/extra.json"))
        try book.reply(a, "three")
        let replies = try XCTUnwrap(book.list().first { $0.id == a }).replies.map(\.id)
        XCTAssertEqual(replies.last, "r2")
        XCTAssertNil(try book.score("v1"))
    }

    func testImpossibleTimesAndOversizeFilesAreLeftOut() throws {
        try writeAtomic(Data(#"[{"id":"c1","version":"v1","at":1e300,"text":"x"},{"id":"c2","version":"v1","at":2,"text":"y"}]"#.utf8), to: dir.appendingPathComponent(".v2/comments/comments.json"))
        XCTAssertEqual(try Notebook(store: FolderStore(folder: dir, backups: dir), via: "kgr").list().map(\.id), ["c2"])
        XCTAssertNil(parseWords(try JSON.parse(Data(#"[{"s":1e300,"e":1e301,"t":"a"}]"#.utf8)))?.first)
        XCTAssertThrowsError(try readSmall(dir.appendingPathComponent(".v2/comments/comments.json"), limit: 10))
    }
}

final class LoaderTests: XCTestCase {
    var root: URL!, project: URL!
    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("montart-loaders-\(UUID())")
        project = root.appendingPathComponent("project")
        try FileManager.default.createDirectory(at: project.appendingPathComponent(".v2/comments"), withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: root) }
    private func store() -> FolderStore { FolderStore(folder: project, backups: root.appendingPathComponent("backups")) }
    private func put(_ text: String, _ path: String) throws -> URL {
        let u = root.appendingPathComponent(path)
        try writeAtomic(Data(text.utf8), to: u)
        return u
    }
    private func link(_ path: String, to target: URL) throws {
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent(path), withDestinationURL: target)
    }

    func testOnlySmallPlainFilesAreRead() throws {
        let file = try put("12345", "plain.json")
        XCTAssertEqual(try readSmall(file, limit: 5).count, 5)
        XCTAssertThrowsError(try readSmall(file, limit: 4))
        try link("linked.json", to: file)
        XCTAssertThrowsError(try readSmall(root.appendingPathComponent("linked.json")))
        XCTAssertThrowsError(try readSmall(root))
        XCTAssertThrowsError(try readSmall(URL(fileURLWithPath: "/dev/zero")))
        let pipe = root.appendingPathComponent("pipe")
        XCTAssertEqual(mkfifo(pipe.path, 0o600), 0)
        XCTAssertThrowsError(try readSmall(pipe)) // and does not wait for a writer
    }

    func testALinkMayNotLeadOutOfTheProjectFolder() throws {
        let outside = try put("[]", "outside.json")
        try link("project/.v2/comments/comments.json", to: outside)
        XCTAssertThrowsError(try store().read(.comments))
        XCTAssertThrowsError(try store().write(.comments, .arr([])))
        try FileManager.default.removeItem(at: project.appendingPathComponent(".v2/comments/comments.json"))
        try link("project/.v2/comments/comments.json", to: try put("[]", "project/real.json"))
        XCTAssertEqual(try store().read(.comments), .arr([]))

        try FileManager.default.createDirectory(at: root.appendingPathComponent("elsewhere"), withIntermediateDirectories: true)
        try link("project/.kgr", to: root.appendingPathComponent("elsewhere"))
        XCTAssertThrowsError(try store().write(.extra, .obj([])))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.appendingPathComponent("elsewhere").path), [])

        _ = try put("ffffffffffffffffffffffffffffffffffffffff refs/tags/v1\n", "project/.git/packed-refs")
        XCTAssertEqual(store().versions().map(\.id), ["v1"])
        _ = try put(String(repeating: ".", count: 10), "secret")
        XCTAssertNil(GitReader(folder: project).object("../../../../" + String(repeating: "a", count: 28)))
    }

    func testTheClaimedFrameRateIsHeldOnce() throws {
        let fast = try mediaFacts(rate: 100_000, duration: 10, width: 1920, height: 1080)
        XCTAssertEqual(fast.fps, 240); XCTAssertEqual(fast.frames, 2400)
        let slow = try mediaFacts(rate: 0.001, duration: 10, width: 1920, height: 1080)
        XCTAssertEqual(slow.fps, 1); XCTAssertEqual(slow.frames, 10)
        XCTAssertEqual(try mediaFacts(rate: .nan, duration: 1, width: 64, height: 64).fps, 30)
        for (d, w) in [(1e9, 1920.0), (.infinity, 1920), (10, .nan), (10, 1e9)] { XCTAssertThrowsError(try mediaFacts(rate: 30, duration: d, width: w, height: 1080)) }
        XCTAssertThrowsError(try Edit.fresh(base: "v1", fps: 30, frames: MAX_FRAMES + 1))
    }

    func testClipNamesAreUniqueAndNewNamesStayNew() throws {
        var j = try Edit.fresh(base: "v1", fps: 30, frames: 300).json
        func clip(_ id: String, _ a: Int, _ b: Int) -> JSON { .object(["id": .str(id), "src": .str("v1"), "in": .int(a), "out": .int(b)]) }
        j["clips"] = .arr([clip("k1", 0, 100), clip("k1", 100, 300)])
        XCTAssertThrowsError(try Edit(json: j))
        j["clips"] = .arr([clip("k1", 0, 100), clip("k7", 100, 300)])
        j["next"] = .int(2)
        let e = try Edit(json: j)
        XCTAssertEqual(e.next, 8)
        let cut = try e.apply(.object(["op": .str("split"), "at": .int(150)])).edit
        XCTAssertEqual(Set(cut.clips.map(\.id)).count, cut.clips.count)
        // A version name with a colon in it must not crash the word list.
        var odd = try Edit.fresh(base: "v1", fps: 30, frames: 300)
        for src in ["a:b", ""] {
            odd.clips[0].src = src
            XCTAssertEqual(odd.exactWords([src: [Word(s: 1, e: 2, t: "hi")]]).map(\.t), ["hi"])
        }
    }
}
