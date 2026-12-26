import XCTest
@testable import MontartCore

private let project = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

private func op(_ s: String) -> JSON { try! JSON.parse(Data(s.utf8)) }

private struct Rand {
    var s: UInt64
    mutating func next(_ n: Int) -> Int { s = (s &* 48271) % 2147483647; return n > 0 ? Int(s % UInt64(n)) : 0 }
    mutating func pick<T>(_ a: [T]) -> T { a[next(a.count)] }
}

private func randomOp(_ e: Edit, _ r: inout Rand) -> String {
    let T = e.total, c = r.pick(e.clips).id, a = r.next(T), b = a + 1 + r.next(max(1, T - a))
    let layer = r.pick(LAYERS), text = e.texts.isEmpty ? "t1" : r.pick(e.texts).id
    switch r.next(20) {
    case 0: return "{\"op\":\"split\",\"at\":\(r.next(T + 2))}"
    case 1: return "{\"op\":\"remove\",\"from\":\(a),\"to\":\(min(b, a + 90))}"
    case 2: return "{\"op\":\"trim\",\"clip\":\"\(c)\",\"edge\":\"\(r.pick(["in", "out", "up"]))\",\"to\":\(r.next(900))}"
    case 3: return "{\"op\":\"roll\",\"clip\":\"\(c)\",\"by\":\(r.next(60) - 30)}"
    case 4: return "{\"op\":\"slip\",\"clip\":\"\(c)\",\"by\":\(r.next(40) - 20)}"
    case 5: return "{\"op\":\"move\",\"clip\":\"\(c)\",\"index\":\(r.next(e.clips.count + 1))}"
    case 6: return "{\"op\":\"clip\",\"clip\":\"\(c)\",\"speed\":\(r.pick(["1", "2", "0.5", "1.5", "9", "null"]))}"
    case 7: return "{\"op\":\"clip\",\"clip\":\"\(c)\",\"zoom\":\(r.pick(["null", "{\"scale\":1.5}", "{\"scale\":2,\"x\":0.2,\"y\":0.9}"]))}"
    case 8: return "{\"op\":\"clip\",\"clip\":\"\(c)\",\"gain\":{\"\(layer)\":\(r.next(30) - 20)}}"
    case 9: return "{\"op\":\"replace\",\"from\":\(a),\"to\":\(min(b, a + 60)),\"src\":\"v2\",\"in\":\(r.next(800))}"
    case 10: return "{\"op\":\"layer\",\"layer\":\"\(layer)\",\"db\":\(r.next(20) - 14),\"mute\":\(r.pick(["true", "false"]))}"
    case 11: return "{\"op\":\"point\",\"layer\":\"\(layer)\",\"at\":\(a),\"db\":\(r.next(24) - 18)}"
    case 12: return "{\"op\":\"duck\",\"on\":\(r.pick(["true", "false"]))}"
    case 13: return "{\"op\":\"text\",\"at\":\(a),\"text\":\"Hello\",\"dur\":\(1 + r.next(90))}"
    case 14: return "{\"op\":\"text\",\"id\":\"\(text)\",\(r.pick(["\"remove\":true", "\"x\":0.25", "\"style\":\"label\""]))}"
    case 15: return "{\"op\":\"captions\",\"on\":\(r.pick(["true", "false"])),\"style\":\"\(r.pick(["word", "phrase", "plain"]))\",\"fix\":{\"word\":\"v1:\(r.next(40))\",\"text\":\(r.pick(["\"Fixed.\"", "null"]))}}"
    case 16: return "{\"op\":\"lock\",\"from\":\(a),\"to\":\(b)}"
    case 17: return "{\"op\":\"propose\",\"text\":\"Tighter\",\"note\":\"c5\",\"ops\":[{\"op\":\"remove\",\"from\":0,\"to\":10}]}"
    case 18: return "{\"op\":\"answer\",\"id\":\"\(e.proposals.first?.id ?? "p1")\",\"accept\":\(r.pick(["true", "false"]))}"
    default: return "{\"op\":\"many\",\"label\":\"Two\",\"ops\":[{\"op\":\"musicRuns\",\"on\":\(r.pick(["true", "false"]))},{\"op\":\"remove\",\"from\":\(a),\"to\":\(min(b, a + 9))}]}"
    }
}

private func same(_ a: JSON, _ b: JSON) -> Bool {
    switch (a, b) {
    case (.num(let x), .num(let y)): return abs(x - y) < 1e-9
    case (.arr(let x), .arr(let y)): return x.count == y.count && zip(x, y).allSatisfy(same)
    case (.obj(let x), .obj(let y)):
        return x.count == y.count && x.allSatisfy { p in b[p.k].map { same(p.v, $0) } ?? false }
    default: return a == b
    }
}

final class EDLTests: XCTestCase {
    func testRemoveClosesTheGapAndMapsBothWays() throws {
        let e = try Edit.fresh(base: "v3", fps: 30, frames: 900).apply(op(#"{"op":"remove","from":300,"to":400}"#)).edit
        XCTAssertEqual(e.total, 800)
        XCTAssertEqual(e.toSource(300)?.f, 400)
        XCTAssertEqual(e.toEdited("v3", 350), [])
        XCTAssertEqual(e.toEdited("v3", 400), [300])
    }
    func testImpossibleEditsAreRefusedInWords() throws {
        let e = try Edit.fresh(base: "v3", fps: 30, frames: 900)
        for o in [#"{"op":"remove","from":0,"to":900}"#, #"{"op":"split","at":0}"#, #"{"op":"split","at":1.5}"#, #"{"op":"nope"}"#, #"{"op":["lock"]}"#, #"{"op":"clip","clip":"k1","speed":99}"#] {
            XCTAssertThrowsError(try e.apply(op(o)), o)
        }
        XCTAssertThrowsError(try e.apply(op(#"{"op":"lock","from":1,"to":9}"#), by: "agent")) { XCTAssertEqual(($0 as? EditError)?.message, "only the person can do that") }
    }
    func testAgentCannotChangeALockedStretch() throws {
        let e = try Edit.fresh(base: "v3", fps: 30, frames: 900).apply(op(#"{"op":"lock","from":100,"to":200}"#)).edit
        XCTAssertThrowsError(try e.apply(op(#"{"op":"remove","from":150,"to":160}"#), by: "agent"))
        XCTAssertNoThrow(try e.apply(op(#"{"op":"remove","from":300,"to":330}"#), by: "agent"))
        XCTAssertNoThrow(try e.apply(op(#"{"op":"split","at":150}"#), by: "agent"))
    }

    /// Thousands of random edits through both implementations; every answer must match.
    func testSwiftAndJavaScriptAgree() throws {
        let web = project.deletingLastPathComponent().appendingPathComponent("kg-review/public")
        try XCTSkipUnless(FileManager.default.fileExists(atPath: web.appendingPathComponent("edl.js").path), "web version not here")
        let node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].first { FileManager.default.isExecutableFile(atPath: $0) }
        try XCTSkipUnless(node != nil, "node not installed")

        var cases: [JSON] = [], mine: [[JSON]] = [], applied = 0, refused = 0
        for seed in 1...60 {
            var r = Rand(s: UInt64(seed * 7919))
            let fps = r.pick([24.0, 25, 30, 29.97]), frames = 900
            var words: [Word] = [], t = 0.3
            for i in 0..<40 {
                let len = 0.15 + Double(r.next(40)) / 100
                words.append(Word(s: t, e: t + len, t: i % 9 == 8 ? "stop." : "word\(i)"))
                t += len + (r.next(5) == 0 ? 0.9 : 0.05)
            }
            var e = try Edit.fresh(base: "v1", fps: fps, frames: frames)
            var ops: [JSON] = [], results: [JSON] = []
            for _ in 0..<70 {
                if e.total < 90 { break }
                let o = op(randomOp(e, &r)), by = r.next(5) == 0 ? "agent" : "person"
                ops.append(.object(["op": o, "by": .str(by)]))
                var res = JSON.obj([])
                do { let n = try e.apply(o, by: by); e = n.edit; res["label"] = .str(n.label); applied += 1 }
                catch let x as EditError { res["error"] = .str(x.message); refused += 1 }
                let T = e.total, samples = [0, 1, T / 3, T / 2, T - 1], all = ["v1": words], list = e.exactWords(all)
                res["edit"] = e.json
                res["total"] = .int(T)
                res["gains"] = .arr(LAYERS.map { l in .arr(samples.map { let g = e.gain(l, at: Double($0)); return g.isFinite ? .num(g) : .null }) })
                res["source"] = .arr(samples.map { .num(e.toSource(Double($0))!.f) })
                res["cues"] = .arr(e.captionCues(all).map { .object(["at": .int($0.at), "end": .int($0.end), "text": .str($0.text)]) })
                res["pauses"] = .arr(pausesFor(list, fps: fps, over: 0.5, keep: 0.2).map { .arr([.int($0.i), .int($0.from), .int($0.to)]) })
                if list.count > 3 { let c = cutFor(list, 1, 2, fps: fps, length: T); res["cut"] = .object(["from": .int(c.from), "to": .int(c.to)]) }
                else { res["cut"] = .null }
                results.append(res)
            }
            cases.append(.object(["fps": .num(fps), "frames": .int(frames), "words": wordsJSON(words)["words"].map { .object(["v1": $0]) }!, "ops": .arr(ops)]))
            mine.append(results)
        }

        let input = FileManager.default.temporaryDirectory.appendingPathComponent("montart-cases-\(UUID()).json")
        try JSON.arr(cases).data(pretty: false).write(to: input)
        defer { try? FileManager.default.removeItem(at: input) }
        let p = Process(), pipe = Pipe()
        p.executableURL = URL(fileURLWithPath: node!)
        p.arguments = [project.appendingPathComponent("tools/edl-oracle.mjs").path, web.path]
        p.standardInput = try FileHandle(forReadingFrom: input)
        p.standardOutput = pipe
        try p.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        XCTAssertEqual(p.terminationStatus, 0)
        let theirs = try XCTUnwrap(JSON.parse(data).array)
        var compared = 0
        for (i, list) in mine.enumerated() {
            let other = try XCTUnwrap(theirs[i].array)
            for (j, a) in list.enumerated() {
                let b = other[j]
                for k in ["label", "error", "edit", "total", "gains", "source", "cues", "pauses", "cut"] {
                    if !same(a[k] ?? .null, b[k] ?? .null) {
                        return XCTFail("case \(i) step \(j) differs in \(k): swift \(a[k]?.data(pretty: false).count ?? 0) \(String(decoding: (a[k] ?? .null).data(pretty: false), as: UTF8.self)) js \(String(decoding: (b[k] ?? .null).data(pretty: false), as: UTF8.self)) op \(String(decoding: cases[i]["ops"]!.array![j].data(pretty: false), as: UTF8.self))")
                    }
                }
                compared += 1
            }
        }
        print("PARITY steps compared: \(compared), applied: \(applied), refused: \(refused)")
        XCTAssertGreaterThan(applied, 1000)
    }
}

final class StoreTests: XCTestCase {
    var dir: URL!
    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("montart-test-\(UUID())")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: dir) }

    func testNotesInADocument() throws {
        let store = try DocumentStore(url: dir.appendingPathComponent("a.montartproj"))
        let book = Notebook(store: store, via: "montart")
        let id = try book.create(version: "v1", at: 12.34, text: " Louder here ", fields: NoteFields(end: 14, kind: "sound", draw: [DrawShape(tool: "box", color: "#ff6a5c", points: [[0, 0], [1.4, 0.5]])]))
        try book.reply(id, "On it", by: "agent")
        try book.setStatus(id, "working", version: "v1")
        var n = try XCTUnwrap(Notebook(store: DocumentStore(url: store.url), via: "montart").list().first)
        XCTAssertEqual([n.id, n.text, n.status, n.kind], ["c1", "Louder here", "working", "sound"])
        XCTAssertEqual(n.at, 12.3)
        XCTAssertEqual(n.draw[0].points[1], [1, 0.5])
        XCTAssertEqual(n.replies.map(\.text), ["On it"])
        try book.setStatus(id, "fixed", version: "v2")
        try book.check(id, version: "v2", good: false, text: "Still quiet")
        n = try XCTUnwrap(book.list().first)
        XCTAssertEqual(n.status, "open")
        XCTAssertEqual(n.check, ["v2": "wrong"])
        XCTAssertEqual(n.replies.count, 2)
        XCTAssertThrowsError(try book.create(version: "v1", at: 1, text: "  "))
        XCTAssertThrowsError(try book.update(id, fields: NoteFields(end: 2)))
        try book.setScore("v1", 8, "Good")
        XCTAssertEqual(try book.score("v1")?.score, 8)
        try book.remove(id)
        XCTAssertEqual(try book.list().count, 0)
    }

    func testFolderKeepsForeignFieldsAndBacksUp() throws {
        let folder = dir.appendingPathComponent("p"), backups = dir.appendingPathComponent("b")
        let file = folder.appendingPathComponent(".v2/comments/comments.json")
        let before = "[\n  {\n    \"id\": \"c7\",\n    \"version\": \"v1\",\n    \"at\": 3.5,\n    \"text\": \"from the command line\",\n    \"created_at\": \"2026-01-01T00:00:00Z\",\n    \"mystery\": 1\n  }\n]\n"
        try writeAtomic(Data(before.utf8), to: file)
        let book = Notebook(store: FolderStore(folder: folder, backups: backups), via: "kgr")
        _ = try book.list()
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent(".kgr").path), "reading writes nothing")
        XCTAssertThrowsError(try book.remove("c7"), "notes made elsewhere stay")
        XCTAssertEqual(try book.create(version: "v1", at: 9, text: "mine", fields: NoteFields(kind: "idea")), "c8")
        let after = try String(contentsOf: file, encoding: .utf8)
        XCTAssertTrue(after.hasPrefix(String(before.dropLast(3))), "the old entry is untouched, byte for byte")
        XCTAssertEqual(try String(contentsOf: folder.appendingPathComponent(".kgr/.gitignore"), encoding: .utf8), "*\n")
        let copy = try XCTUnwrap(FileManager.default.contentsOfDirectory(atPath: backups.path).first { $0.hasPrefix("comments-") })
        XCTAssertEqual(try String(contentsOf: backups.appendingPathComponent(copy), encoding: .utf8), before)
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.appendingPathComponent(".kgr/edit.lock").path))
        try writeAtomic(Data("{\"schema\":2}".utf8), to: folder.appendingPathComponent(".kgr/extra.json"))
        XCTAssertThrowsError(try book.list(), "an unknown shape is left alone")
    }

    func testEditHistoryUndoRedoAndSources() throws {
        let edits = EditStore(store: try DocumentStore(url: dir.appendingPathComponent("e.montartproj")))
        let src = [(id: "v1", info: SourceInfo(fps: 30, frames: 300))]
        XCTAssertFalse(try edits.current(src).canUndo)
        var s = try edits.apply(op(#"{"op":"remove","from":10,"to":40}"#), sources: src)
        XCTAssertEqual(s.edit.total, 270)
        XCTAssertEqual(s.history.map(\.label), ["Removed 1.0s"])
        s = try edits.step(-1, sources: src)
        XCTAssertEqual(s.edit.total, 300)
        XCTAssertTrue(s.canRedo)
        XCTAssertEqual(try edits.step(1, sources: src).edit.total, 270)
        XCTAssertThrowsError(try edits.apply(op(#"{"op":"trim","clip":"k1","edge":"out","to":9999}"#), sources: src))
    }

    /// Needs git only to build the fixture; the app itself never runs it.
    func testFolderVersionsFromLooseAndPackedTags() throws {
        let folder = dir.appendingPathComponent("v")
        try writeAtomic(Data(#"{"message":"First cut","render":"out/final.mp4"}"#.utf8), to: folder.appendingPathComponent(".v2/commit.json"))
        try writeAtomic(Data(#"{"out/final.mp4":{"sha256":"abcd"}}"#.utf8), to: folder.appendingPathComponent(".v2/assets.json"))
        try writeAtomic(Data("x".utf8), to: folder.appendingPathComponent(".v2/objects/ab/cd"))
        func git(_ args: [String]) throws {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            p.arguments = ["-C", folder.path, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.hooksPath=/dev/null"] + args
            p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
            try p.run(); p.waitUntilExit()
            XCTAssertEqual(p.terminationStatus, 0, args.joined(separator: " "))
        }
        try git(["init"]); try git(["add", "-A"]); try git(["commit", "-m", "one"]); try git(["tag", "v1"])
        try writeAtomic(Data(#"{"message":"Second cut","render":"out/final.mp4"}"#.utf8), to: folder.appendingPathComponent(".v2/commit.json"))
        try git(["commit", "-am", "two"]); try git(["tag", "-a", "v2", "-m", "two"])
        let store = FolderStore(folder: folder, backups: dir)
        func check() {
            let v = store.versions()
            XCTAssertEqual(v.map(\.id), ["v1", "v2"])
            XCTAssertEqual(v.map(\.message), ["First cut", "Second cut"])
            XCTAssertEqual(v.first?.video?.lastPathComponent, "cd")
        }
        check()
        try git(["gc", "--quiet"])
        check()
    }
}
