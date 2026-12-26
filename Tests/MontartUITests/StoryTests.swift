import AVFoundation
import MontartCore
@testable import MontartUI
import XCTest

final class StoryTests: XCTestCase {
    private var dir: URL!
    override func setUp() { dir = FileManager.default.temporaryDirectory.appendingPathComponent("ms-\(UUID().uuidString.prefix(8))") }
    override func tearDown() { try? FileManager.default.removeItem(at: dir) }
    /// Stands in for ElevenLabs: a tone as long as was asked for, and a time for every letter. Nothing is spent.
    static let maker: @Sendable (String, JSON) async throws -> (sound: Data, about: JSON?) = { kind, body in
        let text = body["text"]?.string ?? ""
        let seconds = kind == "voice" ? Double(text.count) * 0.06 : kind == "music" ? Double(body["music_length_ms"]!.intValue!) / 1000 : body["duration_seconds"]!.double!
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("tone-\(UUID()).m4a")
        defer { try? FileManager.default.removeItem(at: url) }
        let step = (kind == "voice" ? 220.0 : kind == "music" ? 440 : 1500) * 2 * .pi / 48000
        let tone = (0..<Int(seconds * 48000)).map { Float(sin(Double($0) * step)) * 0.4 }
        try Mix.write(.init(l: tone, r: tone), to: url)
        let letters = text.map { JSON.str(String($0)) }
        return (try Data(contentsOf: url), kind != "voice" ? nil : .object(["characters": .arr(letters), "character_start_times_seconds": .arr(letters.indices.map { .num(Double($0) * 0.06) }),
                                                                            "character_end_times_seconds": .arr(letters.indices.map { .num(Double($0 + 1) * 0.06) })]))
    }
    @MainActor private func model() -> Model { let m = Model(library: Library(root: dir)); m.shelf.maker = Self.maker; m.shelf.ending = "m4a"; return m }
    private func j(_ s: String) throws -> JSON { try JSON.parse(Data(s.utf8)) }
    private let two = ##"{"title":"Hearts","cards":[{"hold":1,"back":["#204060"],"items":[{"kind":"text","text":"{n} Hearts","count":3,"size":0.12,"move":"pop"}]},{"say":"An octopus has three hearts.","join":"push","back":["#d08040","#a04020"],"items":[{"kind":"circle","w":0.2,"color":"#ffffff","move":"grow"},{"kind":"line","points":[[0.1,0.9],[0.9,0.9]],"move":"grow"}]}]}"##

    func testCardsAreHeldToTheirRanges() throws {
        let s = try Story(json: j(two))
        XCTAssertEqual(s.cards.map(\.id), ["a1", "a2"])
        XCTAssertEqual(try Story(json: s.json), s)
        for bad in [##"[{"back":["red"]}]"##, ##"[{"items":[{"kind":"movie"}]}]"##, ##"[{"items":[{"kind":"text"}]}]"##, ##"[{"items":[{"kind":"line","points":[[1]]}]}]"##,
                    ##"[{"items":[{"kind":"box","x":99}]}]"##, ##"[{"hold":900}]"##, "[3]"] {
            XCTAssertThrowsError(try Story.cards(j(bad)), bad)
        }
    }

    @MainActor func testCardsBecomeAFilmAndThenASecondVersion() async throws {
        let m = model()
        m.newStory()
        let r = await m.runTool("write_cards", try j(two))
        XCTAssertFalse(r.failed)
        XCTAssertEqual(m.library.drafts().map(\.story.title), ["Hearts"], "cards are kept before a film exists")
        let far = await m.runTool("write_cards", try j(##"{"only_these":true,"cards":[{"id":"a1","hold":1,"items":[{"kind":"text","text":"Much too far over","x":0.98}]}]}"##))
        XCTAssertTrue(far.parts[0]["text"]?.string?.contains("runs off") ?? false)
        XCTAssertEqual(m.draftStory?.story.cards.count, 2)
        _ = await m.runTool("write_cards", try j(two))
        try await m.makeFilm()
        XCTAssertFalse(m.showStory)
        XCTAssertEqual(m.project?.versions.count, 1)
        XCTAssertEqual(m.current?.size, CGSize(width: 1920, height: 1080))
        XCTAssertGreaterThan(m.total, 60)
        // The voice spoke, and each word has its time.
        let words = try XCTUnwrap(m.words["v1"])
        XCTAssertEqual(words.map(\.t).joined(separator: " "), "An octopus has three hearts.")
        XCTAssertGreaterThan(words[0].s, 1.0); XCTAssertEqual(words.map(\.s), words.map(\.s).sorted())
        let peaks = await Analysis.peaks(m.current!.url)
        XCTAssertGreaterThan(peaks.max() ?? 0, 0.05, "the voice can be heard")
        XCTAssertTrue(m.library.drafts().isEmpty)
        // Changed and made again, it is version 2 of the same film.
        m.showStory = true
        try m.changeStory { $0.cards[0].hold = 2 }
        try await m.makeFilm()
        XCTAssertEqual(m.project?.versions.map(\.id), ["v1", "v2"])
        XCTAssertEqual(m.viewing, "v2"); XCTAssertTrue(m.canEdit)
        XCTAssertEqual(m.projects.count, 1)
    }

    func testLettersBecomeWords() throws {
        let t = "[laughs] Hi, you."
        let a = JSON.object(["characters": .arr(t.map { .str(String($0)) }), "character_start_times_seconds": .arr(t.indices.enumerated().map { .num(Double($0.offset)) }), "character_end_times_seconds": .arr(t.indices.enumerated().map { .num(Double($0.offset) + 1) })])
        let w = SoundShelf.timed(a)
        XCTAssertEqual(w.map(\.t), ["Hi,", "you."]); XCTAssertEqual(w[0].s, 9); XCTAssertEqual(w[0].e, 12)
    }

    @MainActor func testAFilmKeepsVoiceMusicAndEffectsApartAndPaysOnce() async throws {
        let m = model()
        m.newStory()
        let cards = ##"{"title":"Hearts","music":"soft piano","cards":[{"say":"An octopus has three hearts.","items":[{"kind":"circle","w":0.2}],"sounds":[{"text":"pop","at":0.5,"seconds":0.5}]},{"hold":3,"items":[{"kind":"circle","w":0.3}],"sounds":[{"text":"pop","at":1,"seconds":0.5}]}]}"##
        let r = await m.runTool("write_cards", try j(cards))
        XCTAssertFalse(r.failed)
        try await m.makeFilm()
        XCTAssertEqual(m.layers, ["voice", "music", "fx"])
        XCTAssertEqual(m.shelf.made, 3, "a voice, the music, and one pop used twice")
        XCTAssertEqual(m.words["v1"]?.count, 5)
        let film = m.current!, all = await Analysis.peaks(film.url), voice = await Analysis.peaks(film.stems["voice"]!), fx = await Analysis.peaks(film.stems["fx"]!)
        XCTAssertGreaterThan(all.max()!, 0.05)
        // The voice in its own file begins when it does in the film.
        let start = voice.firstIndex { $0 > 0.05 }!
        XCTAssertEqual(Double(start) / 100, 0.15, accuracy: 0.05)
        XCTAssertEqual(Double(fx.firstIndex { $0 > 0.05 }!) / 100, 0.5, accuracy: 0.05)
        let found = try await m.checkFilm()
        XCTAssertFalse(found.contains { $0.text.contains("loud") || $0.text.contains("covers") }, "\(found)")
        // Made again with one card changed, nothing is paid for twice.
        m.showStory = true
        try m.changeStory { $0.cards[1].hold = 4 }
        try await m.makeFilm()
        XCTAssertEqual(m.shelf.made, 3)
    }

    @MainActor func testAnAddedSoundIsHeardWhereItWasPut() async throws {
        let m = model()
        m.newStory()
        try m.changeStory { $0.voice = false; $0.cards = try Story.cards(try JSON.parse(Data(##"[{"hold":6,"items":[{"kind":"circle","w":0.2}]}]"##.utf8))) }
        try await m.makeFilm()
        XCTAssertTrue(m.current!.stems.isEmpty)
        let id = try await m.addSound("fx", "bell", at: 90, seconds: 1)
        XCTAssertEqual(m.state?.edit.sounds.first?.dur, 30)
        func start() async throws -> Double {
            let out = dir.appendingPathComponent("\(UUID()).mp4")
            let r = await m.exportForTest(.youtube, to: out)
            XCTAssertNotNil(r)
            return Double((await Analysis.peaks(out)).firstIndex { $0 > 0.03 } ?? -1) / 100
        }
        var at = try await start()
        XCTAssertEqual(at, 3, accuracy: 0.08)
        // A second cut from the start takes the sound along with its picture.
        XCTAssertTrue(m.edit(.object(["op": .str("remove"), "from": .int(0), "to": .int(30)])))
        at = try await start()
        XCTAssertEqual(at, 2, accuracy: 0.08)
        XCTAssertTrue(m.edit(.object(["op": .str("sound"), "id": .str(id), "remove": .bool(true)])))
        at = try await start()
        XCTAssertLessThan(at, 0)
    }

    func testLayersAddUpToTheFilmAndNothingGoesOver() throws {
        let url = dir.appendingPathComponent("hit.m4a"), n = 96000
        try Mix.write(.init(l: (0..<n).map { sin(Float($0) * 0.05) * 0.9 }, r: (0..<n).map { sin(Float($0) * 0.05) * 0.9 }), to: url)
        // Speech with sharp peaks, a loud effect over it that is still sounding when the film ends.
        let voice = (0..<n).map { i in sin(Float(i) * 0.03) * (i % 9600 < 300 ? 0.9 : 0.12) }
        let m = try Mix(count: n, voices: [(0, voice)], music: url, effects: [(url, 1.0, 1)])
        XCTAssertLessThanOrEqual(max(m.all.l.max()!, -m.all.l.min()!), 0.845)
        for i in stride(from: 0, to: n, by: 7) { XCTAssertEqual(m.layers.reduce(Float(0)) { $0 + $1.1.l[i] }, m.all.l[i], accuracy: 0.001) }
        let fx = m.layers.first { $0.0 == "fx" }!.1.l
        XCTAssertLessThan(abs(fx[n - 1]), 0.01, "it ends softly")
        XCTAssertGreaterThan(fx[(n - 4000)...].max()!, 0.1)
    }

    @MainActor func testStopKeepsWhatIsPaidForAndMakesNoFilm() async throws {
        let m = model(), fast = Self.maker
        m.shelf.maker = { k, b in try await Task.sleep(for: .milliseconds(400)); return try await fast(k, b) }
        m.newStory()
        try m.changeStory { $0.cards = try Story.cards(try JSON.parse(Data(##"[{"say":"One two three.","items":[{"kind":"circle","w":0.2}]}]"##.utf8))) }
        let t = Task { try await m.makeFilm() }
        try await Task.sleep(for: .milliseconds(150))
        m.filmTask?.cancel()
        do { try await t.value; XCTFail("it went on") } catch { XCTAssertTrue(error is CancellationError) }
        XCTAssertNil(m.storyProgress); XCTAssertNil(m.project)
        try await Task.sleep(for: .milliseconds(700))
        XCTAssertTrue(m.shelf.has("voice", SoundShelf.words("One two three.", Story.george)), "the voice that was paid for is kept")
        // Stopped while it is being drawn, nothing is left either.
        m.shelf.maker = fast
        try m.changeStory { $0.cards[0].hold = 30 }
        let again = Task { try await m.makeFilm() }
        while (m.storyProgress ?? 0) < 0.45 { try await Task.sleep(for: .milliseconds(10)) }
        m.filmTask?.cancel()
        do { try await again.value; XCTFail("it went on") } catch { XCTAssertTrue(error is CancellationError) }
        XCTAssertNil(m.project)
        XCTAssertEqual(m.shelf.made, 1)
    }

    @MainActor func testAnAgentCannotSpendWithoutEnd() async throws {
        let m = model()
        m.newStory()
        let card = try Story.cards(try JSON.parse(Data(##"[{"say":"x","items":[{"kind":"circle","w":0.2}]}]"##.utf8)))[0]
        try m.changeStory { s in s.cards = (0..<50).map { i in var c = card; c.id = "a\(i)"; c.say = "Line \(i)."; return c } }
        do { try await SoundShelf.$forAgent.withValue(true) { try await m.makeFilm() }; XCTFail("it was made") } catch { XCTAssertTrue(error.localizedDescription.contains("press Make the Film")) }
        XCTAssertEqual(m.shelf.made, 0, "refused before anything is bought")
        // One letter on screen can be thousands to pay for.
        let heavy = "e" + String(repeating: "\u{301}", count: 5000)
        XCTAssertThrowsError(try Story.cards(.arr([.object(["say": .str(heavy), "items": .arr([.object(["kind": .str("circle"), "w": .num(0.2)])])])]))) { XCTAssertTrue($0.localizedDescription.contains("1200 letters")) }
        do { _ = try await SoundShelf.$forAgent.withValue(true) { try await m.shelf.voice(heavy, speaker: Story.george) }; XCTFail("it was said") } catch { XCTAssertTrue(error.localizedDescription.contains("more ElevenLabs sound")) }
        XCTAssertEqual(m.shelf.made, 0)
        var refused = false
        await SoundShelf.$forAgent.withValue(true) { for i in 0..<45 { do { _ = try await m.shelf.effect("pop \(i)", seconds: 0.5) } catch { refused = true } } }
        XCTAssertTrue(refused); XCTAssertEqual(m.shelf.made, 40)
        _ = try await m.shelf.effect("mine", seconds: 0.5)
        XCTAssertEqual(m.shelf.made, 41, "the person's own button still works")
    }

    @MainActor func testASoundLandsWhereItWasAskedForAndLocksAreAskedFirst() async throws {
        let m = model(), fast = Self.maker
        m.newStory()
        try m.changeStory { $0.voice = false; $0.cards = try Story.cards(try JSON.parse(Data(##"[{"hold":8,"items":[{"kind":"circle","w":0.2}]}]"##.utf8))) }
        try await m.makeFilm()
        m.shelf.maker = { k, b in try await Task.sleep(for: .milliseconds(400)); return try await fast(k, b) }
        async let id = m.addSound("fx", "bell", at: 150, seconds: 1)
        try await Task.sleep(for: .milliseconds(150))
        XCTAssertTrue(m.edit(.object(["op": .str("remove"), "from": .int(0), "to": .int(60)])))
        _ = try await id
        var e = m.state!.edit
        XCTAssertEqual(e.anchorAt(clip: e.sounds[0].clip, f: e.sounds[0].f), 90)
        // The check hears it, and knows when its file is gone.
        var found = try await m.checkFilm().filter { $0.text.contains("no sound") }
        XCTAssertFalse(found.contains { $0.from < 100 && $0.to > 110 }, "\(found)")
        XCTAssertTrue(m.edit(.object(["op": .str("lock"), "from": .int(100), "to": .int(110)])))
        let before = m.shelf.made
        do { _ = try await m.addSound("music", "piano", by: "agent"); XCTFail("the lock let it in") } catch { XCTAssertTrue(error.localizedDescription.contains("locked")) }
        XCTAssertEqual(m.shelf.made, before, "nothing was bought for it")
        _ = try await m.addSound("music", "piano", at: 130, seconds: 1, by: "agent")
        e = m.state!.edit
        XCTAssertNil(e.duck)
        try FileManager.default.removeItem(at: m.shelf.url(e.sounds[0].file))
        found = try await m.checkFilm().filter { $0.text.contains("missing") }
        XCTAssertEqual(found.count, 1)
    }

    @MainActor func testUndoAndSelectionOnTheCards() throws {
        let m = model()
        m.newStory()
        try m.changeStory { $0.cards = try Story.cards(try JSON.parse(Data(##"[{"say":"A.","items":[{"kind":"circle","w":0.2}]},{"say":"B.","items":[{"kind":"circle","w":0.2}]},{"say":"C.","items":[{"kind":"circle","w":0.2}]}]"##.utf8))) }
        let ids = m.draftStory!.story.cards.map(\.id)
        m.showCard(ids[1]); m.removeCard(ids[1])
        XCTAssertEqual(m.storyCard, ids[2])
        m.undoStory(-1)
        XCTAssertEqual(m.draftStory!.story.cards.map(\.id), ids)
        for t in ["H", "He", "Hey"] { m.attemptStory(typing: "say") { $0.cards[0].say = t } }
        m.undoStory(-1)
        XCTAssertEqual(m.draftStory!.story.cards[0].say, "A.", "typing is one step")
        m.undoStory(1)
        XCTAssertEqual(m.draftStory!.story.cards[0].say, "Hey")
        m.newStory()
        XCTAssertNil(m.storyCard); XCTAssertTrue(m.storyPast.isEmpty); XCTAssertEqual(m.storyClock.time, 0)
        var c = try Story.cards(try JSON.parse(Data(##"[{"items":[{"kind":"circle","w":0.2}]}]"##.utf8)))[0]; c.say = Array(repeating: "word", count: 30).joined(separator: " "); c.hold = 2
        XCTAssertGreaterThan(StoryRender.guess(c), 12); XCTAssertEqual(StoryRender.guess(c, voice: false), 2)
    }
}
