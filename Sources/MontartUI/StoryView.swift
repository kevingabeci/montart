// New Video: an idea becomes cards, the person changes and approves them, Montart makes the film.
import AVFoundation
import AppKit
import MontartCore
import SwiftUI
import UniformTypeIdentifiers

/// A story and its pictures, kept in Montart's own folder under the same id as the film made from it.
struct StoryDraft: Identifiable, Equatable {
    var id: String
    var story = Story()
    var pictures: [(name: String, path: String)] = []
    static func == (a: StoryDraft, b: StoryDraft) -> Bool { a.id == b.id && a.story == b.story && a.pictures.map(\.path) == b.pictures.map(\.path) }
}

extension Library {
    private func storyURL(_ id: String) -> URL { root.appendingPathComponent("Stories/\(id).json") }
    func story(_ id: String) -> StoryDraft? {
        guard UUID(uuidString: id) != nil, let d = try? readSmall(storyURL(id)), let j = try? JSON.parse(d), let s = j["story"].flatMap({ try? Story(json: $0) }) else { return nil }
        return StoryDraft(id: id, story: s, pictures: (j["pictures"]?.array ?? []).prefix(100).compactMap { p in p["name"]?.string.flatMap { n in p["path"]?.string.map { (n, $0) } } })
    }
    func save(_ d: StoryDraft) throws {
        try writeAtomic(JSON.object(["schema": .int(1), "story": d.story.json,
                                     "pictures": .arr(d.pictures.map { .object(["name": .str($0.name), "path": .str($0.path)]) })]).data(), to: storyURL(d.id))
    }
    /// Stories no film was made from yet, newest first.
    func drafts() -> [StoryDraft] {
        let dir = root.appendingPathComponent("Stories")
        let files = (try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        func date(_ u: URL) -> Date { (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        return files.filter { $0.pathExtension == "json" }.sorted { date($0) > date($1) }.map { $0.deletingPathExtension().lastPathComponent }
            .filter { id in !projects.contains { $0.id == id } }.prefix(20).compactMap(story).filter { !$0.story.cards.isEmpty }
    }
    func filmURL(_ id: String) throws -> URL {
        let dir = root.appendingPathComponent("Films/\(id)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var n = 1
        while FileManager.default.fileExists(atPath: dir.appendingPathComponent("v\(n).mp4").path) { n += 1 }
        return dir.appendingPathComponent("v\(n).mp4")
    }
}

extension Model {
    func newStory(tall: Bool = false) {
        var d = StoryDraft(id: UUID().uuidString)
        d.story.tall = tall
        openStory(d)
    }
    func openStory(_ d: StoryDraft) {
        pause()
        resetStory()
        if project?.ref.id != d.id { closeProject() }
        draftStory = d
        loadPictures(d)
        agent.open(film: d.id)
        showStory = true
    }
    func resetStory() { storyClock.stop(); storyClock.time = 0; storyCard = nil; storyPast = []; storyNext = []; storyEdit = "" }
    func leaveStory() { showStory = false; if project == nil { draftStory = nil; agent.open(film: nil) } }

    /// `typing` names a text field: its letters are one step for undo, not one each.
    func changeStory(typing: String = "", _ body: (inout Story) throws -> Void) throws {
        guard var d = draftStory else { throw EditError("there is no story open") }
        if storyProgress != nil { throw EditError("the film is being made; wait for it") }
        let before = d.story
        try body(&d.story)
        if d.story == before { return }
        try library.save(d)
        if typing.isEmpty || typing != storyEdit { storyPast.append(before); if storyPast.count > 100 { storyPast.removeFirst() } }
        storyEdit = typing; storyNext = []
        draftStory = d
    }
    func undoStory(_ by: Int) {
        guard var d = draftStory, storyProgress == nil, !agent.busy, let s = by < 0 ? storyPast.popLast() : storyNext.popLast() else { return }
        if by < 0 { storyNext.append(d.story) } else { storyPast.append(d.story) }
        d.story = s; storyEdit = ""
        do { try library.save(d); draftStory = d } catch { say(error.localizedDescription) }
    }
    func removeCard(_ id: String) {
        guard let i = draftStory?.story.cards.firstIndex(where: { $0.id == id }), draftStory!.story.cards.count > 1 else { return }
        attemptStory { $0.cards.remove(at: i) }
        if let c = draftStory?.story.cards { showCard(c[min(i, c.count - 1)].id) }
    }
    func loadPictures(_ d: StoryDraft) {
        storyPictures = [:]
        for p in d.pictures {
            guard let s = CGImageSourceCreateWithURL(URL(fileURLWithPath: p.path) as CFURL, nil) else { continue }
            storyPictures[p.name] = CGImageSourceCreateThumbnailAtIndex(s, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 2160] as CFDictionary)
        }
    }
    func addPictures(_ urls: [URL]) {
        guard var d = draftStory else { return }
        for u in urls where d.pictures.count < 100 && !d.pictures.contains(where: { $0.path == u.path }) {
            d.pictures.append(("p\((d.pictures.compactMap { Int($0.name.dropFirst()) }.max() ?? 0) + 1)", u.path))
        }
        do { try library.save(d); draftStory = d; loadPictures(d) } catch { say(error.localizedDescription) }
    }

    /// Draws and speaks the cards, then opens the film. Made again, it becomes the next version of the same film.
    /// Stop reaches it here, whoever started it.
    func makeFilm() async throws {
        if filmTask != nil { throw EditError("the film is already being made") }
        let t = Task { try await makeFilmNow() }
        filmTask = t
        defer { filmTask = nil }
        try await withTaskCancellationHandler { try await t.value } onCancel: { t.cancel() }
    }
    private func makeFilmNow() async throws {
        guard let d = draftStory else { throw EditError("there is no story open") }
        if storyProgress != nil { throw EditError("the film is already being made") }
        if d.story.speaker != "mac" && d.story.voice || !d.story.music.isEmpty || d.story.effects && d.story.cards.contains(where: { !$0.sounds.isEmpty }) {
            if shelf.maker == nil && SoundShelf.find() == nil { throw EditError("ElevenLabs is not set up on this Mac. Open Accounts to connect it, or choose the Mac's voice and turn music and effects off") }
            if SoundShelf.forAgent, !shelf.allows(sounds: d.story.sounds(shelf), letters: d.story.letters(shelf)) { throw EditError("this film needs more new sound than you may buy for one request. Ask the person to press Make the Film themselves") }
        }
        let url = try library.filmURL(d.id)
        storyProgress = 0
        defer { storyProgress = nil }
        let found: [Word]
        do {
            found = try await StoryRender.film(d.story, shelf: shelf, pictures: storyPictures, to: url) { x in Task { @MainActor [weak self] in if self?.storyProgress != nil { self?.storyProgress = x } } }
            try Task.checkCancellation()
        } catch { try? FileManager.default.removeItem(at: url); try? FileManager.default.removeItem(at: Library.stemFolder(url)); throw error }
        // Someone who went on to another film is not pulled away from it.
        let here = draftStory?.id == d.id
        if let ref = library.projects.first(where: { $0.id == d.id }) {
            let doc = try DocumentStore(url: library.documentURL(d.id))
            try library.addVersion(url, to: doc)
            try keep(found, doc)
            if !here { say("\(d.story.title) is ready."); return }
            await select(ref)
            if let last = project?.versions.last {
                // Nothing of the person's is dropped: with edits of theirs, the new version only opens beside them.
                if let p = project, state?.edit.isEdited != true { state = try? p.edits.rebase(last.id, sources: p.sources) }
                view(last.id)
            }
        } else {
            let ref = try await library.newDocument(video: url, id: d.id, name: d.story.title)
            try keep(found, try DocumentStore(url: library.documentURL(d.id)))
            projects = library.projects
            if !here { say("\(d.story.title) is ready."); return }
            await select(ref)
        }
        showStory = false
        tab = .helper
    }
    private func keep(_ found: [Word], _ doc: DocumentStore) throws {
        if !found.isEmpty, let id = doc.root["versions"]?.array?.last?["id"]?.string { try doc.write(.words(id), wordsJSON(found)) }
    }

    // MARK: the agent's side

    func storyTool(_ name: String, _ a: JSON) async throws -> ToolAnswer? {
        guard ["story", "write_cards", "see_cards", "make_film"].contains(name) else { return nil }
        guard let d = draftStory else { throw EditError(project == nil ? "no story is open" : "this film was not made from story cards; edit it with the edit tool") }
        switch name {
        case "story":
            let files = d.pictures.map { p in "\(p.name): \(URL(fileURLWithPath: p.path).lastPathComponent), \(storyPictures[p.name].map { "\($0.width) by \($0.height)" } ?? "cannot be read")" }
            let voices = accounts.voices.isEmpty ? "George" : accounts.voices.prefix(60).map(\.name).joined(separator: "; ")
            return .text(d.story.json.line + "\nVoices: \(voices); Mac\nPictures the person gave: " + (files.isEmpty ? "none" : files.joined(separator: "; ")))
        case "write_cards":
            let cards = try Story.cards(a["cards"] ?? .arr([]))
            if cards.isEmpty { throw EditError("give at least one card") }
            let raw = a["cards"]?.array ?? []
            try changeStory { s in
                if let t = a["title"]?.string, !t.isEmpty { s.title = String(t.prefix(80)) }
                if let t = a["tall"]?.boolValue { s.tall = t }
                if let v = a["voice"]?.boolValue { s.voice = v }
                if let v = a["effects"]?.boolValue { s.effects = v }
                if let n = a["speaker"]?.string, !n.isEmpty { s.speaker = try speaker(named: n) }
                if let m = a["music"]?.string { s.music = Story.line(m, 600) }
                guard a["only_these"]?.boolValue == true else { s.cards = cards; return }
                for (i, c) in cards.enumerated() {
                    guard raw[i]["id"]?.string == c.id, let at = s.cards.firstIndex(where: { $0.id == c.id }) else { throw EditError("only_these needs the id of a card that exists") }
                    s.cards[at] = c
                }
            }
            showStory = true
            agent.did(a["only_these"]?.boolValue == true ? "Changed \(cards.count) \(cards.count == 1 ? "card" : "cards")" : "Wrote \(cards.count) \(cards.count == 1 ? "card" : "cards")")
            let missing = Set(cards.flatMap(\.items).filter { $0.kind == "picture" && storyPictures[$0.file] == nil }.map(\.file))
            let faults = StoryRender.faults(draftStory!.story) + (missing.isEmpty ? [] : ["there is no picture called \(missing.sorted().joined(separator: ", "))"])
            return .text("Saved. Cards: " + draftStory!.story.cards.map { "\($0.id) about \(Int(StoryRender.guess($0, voice: draftStory!.story.voice).rounded()))s" }.joined(separator: ", ") + (faults.isEmpty ? "" : "\nTo mend:\n" + faults.joined(separator: "\n")))
        case "see_cards":
            let ids = (a["cards"]?.array ?? []).compactMap(\.string).prefix(8)
            var parts: [JSON] = []
            for id in ids {
                guard let c = d.story.cards.first(where: { $0.id == id }) else { throw EditError("there is no card \(id.prefix(10))") }
                let l = StoryRender.guess(c, voice: d.story.voice), t = a["seconds"]?.double.map { max(0, min(60, $0)) } ?? l * 0.9
                if let i = StoryRender.still(d.story, c, at: t, length: l, width: d.story.tall ? 480 : 800, pictures: storyPictures),
                   let jpeg = NSBitmapImageRep(cgImage: i).representation(using: .jpeg, properties: [.compressionFactor: 0.75]) {
                    parts.append(.object(["type": .str("text"), "text": .str("\(id) at \(String(format: "%.1f", t))s")]))
                    parts.append(.object(["type": .str("image"), "data": .str(jpeg.base64EncodedString()), "mimeType": .str("image/jpeg")]))
                }
            }
            if parts.isEmpty { throw EditError("give the ids of the cards to look at") }
            return ToolAnswer(parts: parts)
        default:
            agent.did("Making the film")
            try await makeFilm()
            return .text("The film is made and open in Montart as version \(viewing). It is \(clockText(Double(total) / fps)) long. Film tools work on it now.")
        }
    }
}

extension Model {
    /// Each card with where it starts and how long it is thought to last.
    var storyPlan: [(card: StoryCard, at: Double, length: Double)] {
        var at = 0.0
        let voice = draftStory?.story.voice ?? true
        return (draftStory?.story.cards ?? []).map { c in let l = StoryRender.guess(c, voice: voice); defer { at += l }; return (c, at, l) }
    }
    var storyLength: Double { storyPlan.last.map { $0.at + $0.length } ?? 0 }
    func storySpot(_ t: Double) -> (card: StoryCard, at: Double, length: Double)? { let p = storyPlan; return p.last { $0.at <= t + 0.0001 } ?? p.first }
    /// Shows a card near its end, when everything on it has arrived.
    func showCard(_ id: String) {
        guard let p = storyPlan.first(where: { $0.card.id == id }) else { return }
        storyClock.stop()
        storyCard = id
        storyClock.time = p.at + p.length * 0.9
    }
    func stepCard(_ by: Int) {
        let p = storyPlan
        guard !p.isEmpty else { return }
        let now = p.firstIndex { $0.card.id == storyCard } ?? 0
        showCard(p[max(0, min(p.count - 1, now + by))].card.id)
    }
    func playStory() { if storyClock.playing { storyClock.stop() } else if storyLength > 0 { storyClock.play(to: storyLength) } }
    func attemptStory(typing: String = "", _ body: (inout Story) throws -> Void) { do { try changeStory(typing: typing, body) } catch { say(error.localizedDescription) } }
}

/// New Video, in the same places as the editor: picture, side panel, controls and timeline.
struct StoryView: View {
    @ObservedObject var model: Model
    @ObservedObject var agent: Agent
    @ObservedObject var accounts: Accounts
    @State private var side = Side.helper
    enum Side: String, CaseIterable { case helper = "Montazhier", card = "Card", sound = "Sound" }

    var body: some View {
        if let d = model.draftStory {
            VStack(spacing: 0) {
                bar(d)
                HStack(spacing: 12) {
                    StoryStage(model: model, clock: model.storyClock, agent: agent, accounts: accounts, draft: d).id(d.id).frame(maxWidth: .infinity, maxHeight: .infinity)
                    panel(d).frame(width: 320)
                }
                .padding(.horizontal, 12)
                StoryControls(model: model, clock: model.storyClock, draft: d).frame(height: 66).padding(.horizontal, 12)
                StoryTimeline(model: model, clock: model.storyClock, draft: d) { model.showCard($0); side = .card }.frame(height: 232).panel().padding([.horizontal, .bottom], 12)
            }
            .onAppear { if model.storyCard == nil, let c = d.story.cards.first { model.showCard(c.id) } }
            .onChange(of: d.story.cards.map(\.id)) { _, now in
                if !now.contains(model.storyCard ?? "") { if let first = now.first { model.showCard(first) } else { model.storyCard = nil } }
            }
            .onChange(of: model.storyPlan.map(\.length)) { if !model.storyClock.playing, let c = model.storyCard { model.showCard(c) } }
            .onDisappear { model.storyClock.stop() }
        }
    }

    private func bar(_ d: StoryDraft) -> some View {
        ZStack {
            Text(d.story.title).fontWeight(.semibold).lineLimit(1).frame(maxWidth: 380)
            HStack(spacing: 6) {
                Wordmark(model: model)
                Button(model.project == nil ? "Close" : "Back to the Film") { model.leaveStory() }.buttonStyle(Chip()).disabled(model.storyProgress != nil).padding(.leading, 6)
                Spacer()
                if let p = model.storyProgress {
                    ProgressView(value: p).frame(width: 110)
                    Text("Making, \(Int(p * 100)) percent").foregroundStyle(Color.dim).monospacedDigit()
                    Button("Stop") { model.filmTask?.cancel() }.buttonStyle(Chip(on: true))
                } else {
                    Button("Add Pictures") { choose() }.buttonStyle(Chip())
                    Button(model.project == nil ? "Make the Film" : "Make a New Version") {
                        Task { do { try await model.makeFilm() } catch is CancellationError {} catch { model.say(error.localizedDescription) }; await accounts.refresh() }
                    }
                    .buttonStyle(Chip(solid: true)).disabled(agent.busy || d.story.cards.isEmpty)
                    .help(d.story.cost(model.shelf))
                }
            }
            .padding(.trailing, 16)
        }
        .font(.system(size: 13)).frame(height: 52)
    }

    private func panel(_ d: StoryDraft) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(Side.allCases, id: \.self) { t in
                    Button { side = t } label: { Text(t.rawValue).fixedSize().frame(maxWidth: .infinity) }.buttonStyle(Chip(on: side == t, side: 2)).focusable(false)
                }
            }
            .padding(3).background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 10)).padding(10)
            switch side {
            case .helper: HelperPanel(model: model, accounts: model.accounts, agent: model.agent, style: model.style)
            case .card:
                if let c = d.story.cards.first(where: { $0.id == model.storyCard }) { CardPanel(model: model, draft: d, card: c).id(d.id + c.id) }
                else { Text("Your cards come first.").font(.system(size: 13)).foregroundStyle(Color.dim).padding(.top, 30) }
            case .sound: StorySoundPanel(model: model, accounts: accounts, draft: d).id(d.id)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top).panel()
    }
    private func choose() {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = true
        p.allowedContentTypes = [.image]
        p.message = "Choose pictures Montazhier may put in this video."
        if p.runModal() == .OK { model.addPictures(p.urls) }
    }
}

/// The card under the playhead, moving as it will in the film; before there are cards, the question.
struct StoryStage: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: StoryClock
    @ObservedObject var agent: Agent
    @ObservedObject var accounts: Accounts
    let draft: StoryDraft
    @State private var idea = ""
    @FocusState private var focused: Bool
    var body: some View {
        if draft.story.cards.isEmpty { start } else if let spot = model.storySpot(clock.time) {
            CardPicture(story: draft.story, card: spot.card, at: clock.time - spot.at, length: spot.length, pictures: model.storyPictures)
                .clipShape(RoundedRectangle(cornerRadius: 10)).frame(maxWidth: .infinity, maxHeight: .infinity)
                .onTapGesture { model.playStory() }
                .accessibilityLabel("Card, \(spot.card.say)")
        }
    }
    private var start: some View {
        VStack(spacing: 14) {
            BrandView(size: 84, mascot: true, busy: agent.busy)
            Text(agent.busy ? "Montazhier Is Writing Your Cards" : "What Is the Video About?").font(.system(size: 24, weight: .semibold))
            if !agent.busy {
                TextField("A 40 second video on why octopuses have three hearts", text: $idea, axis: .vertical)
                    .textFieldStyle(.plain).lineLimit(2...5).font(.system(size: 15)).padding(14)
                    .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 12)).frame(maxWidth: 540).focused($focused)
                    .onKeyPress(.return, phases: .down) { p in if p.modifiers.contains(.shift) { return .ignored }; send(); return .handled }
                HStack(spacing: 8) {
                    Button("Wide") { model.attemptStory { $0.tall = false } }.buttonStyle(Chip(on: !draft.story.tall))
                    Button("Tall") { model.attemptStory { $0.tall = true } }.buttonStyle(Chip(on: draft.story.tall))
                    if !draft.pictures.isEmpty { Text("\(draft.pictures.count) \(draft.pictures.count == 1 ? "picture" : "pictures")").foregroundStyle(Color.dim) }
                    if accounts.needed { Button("Connect Montazhier") { model.showAccounts = true }.buttonStyle(Chip(solid: true)) }
                    else { Button("Write the Cards") { send() }.buttonStyle(Chip(solid: true)).disabled(StoryRender.blank(idea)) }
                }
                Text("You see every card before the film is made.").font(.system(size: 13)).foregroundStyle(Color.dim)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Color(hex: 0x111113, 0.6), in: RoundedRectangle(cornerRadius: 10))
        .onAppear { focused = true }
    }
    private func send() {
        let t = idea.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return }
        if accounts.needed { model.showAccounts = true; return }
        agent.ask("Write the cards for a new \(draft.story.tall ? "tall" : "wide") video: \(t)")
    }
}

/// Draws one card at one moment with the same code that makes the film.
struct CardPicture: View, Equatable {
    /// Drawing is slow, so a card is only drawn again when it looks different.
    static func == (a: CardPicture, b: CardPicture) -> Bool {
        a.story.tall == b.story.tall && a.card == b.card && a.at == b.at && a.length == b.length && a.pictures.count == b.pictures.count && a.pictures.allSatisfy { b.pictures[$0.key] === $0.value }
    }
    let story: Story
    let card: StoryCard
    let at: Double
    let length: Double
    let pictures: [String: CGImage]
    var body: some View {
        Canvas { ctx, size in
            ctx.withCGContext { cg in
                cg.translateBy(x: 0, y: size.height); cg.scaleBy(x: 1, y: -1)
                StoryRender.draw(card, at: at, length: length, size: size, pictures: pictures, in: cg)
            }
        }
        .aspectRatio(CGFloat(story.size.w) / CGFloat(story.size.h), contentMode: .fit)
    }
}

struct StoryControls: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: StoryClock
    let draft: StoryDraft
    var body: some View {
        let n = draft.story.cards.firstIndex { $0.id == (clock.playing ? model.storySpot(clock.time)?.card.id : model.storyCard) }
        ZStack {
            HStack(alignment: .lastTextBaseline, spacing: 10) {
                Text(clockText(clock.time)).font(.system(size: 34, weight: .light)).monospacedDigit()
                Text("about \(clockText(model.storyLength))").font(.system(size: 14)).monospacedDigit().foregroundStyle(Color.dim)
                if let n { Text("Card \(n + 1) of \(draft.story.cards.count)").font(.system(size: 13)).foregroundStyle(Color.dim) }
                Spacer()
            }
            .padding(.leading, 14)
            HStack(spacing: 22) {
                Button { model.stepCard(-1) } label: { Image(systemName: "backward.end").font(.system(size: 17)) }.buttonStyle(.plain).help("Card before (Left)").accessibilityLabel("Card before")
                Button { model.playStory() } label: {
                    Image(systemName: clock.playing ? "pause.fill" : "play.fill").font(.system(size: 22)).foregroundStyle(.black).frame(width: 54, height: 54).background(Circle().fill(.white))
                }.buttonStyle(.plain).help("Play the cards without sound (Space)").accessibilityLabel(clock.playing ? "Pause" : "Play")
                Button { model.stepCard(1) } label: { Image(systemName: "forward.end").font(.system(size: 17)) }.buttonStyle(.plain).help("Next card (Right)").accessibilityLabel("Next card")
            }
            .focusable(false)
            HStack(spacing: 2) {
                Spacer()
                IconButton(symbol: "arrow.uturn.backward", label: "Undo (Cmd Z)") { model.undoStory(-1) }.disabled(model.storyPast.isEmpty)
                IconButton(symbol: "arrow.uturn.forward", label: "Redo (Shift Cmd Z)") { model.undoStory(1) }.disabled(model.storyNext.isEmpty)
                if let id = model.storyCard, let i = draft.story.cards.firstIndex(where: { $0.id == id }) {
                    IconButton(symbol: "arrow.left", label: "Move this card earlier") { swap(i, i - 1) }.disabled(i == 0)
                    IconButton(symbol: "arrow.right", label: "Move this card later") { swap(i, i + 1) }.disabled(i == draft.story.cards.count - 1)
                    IconButton(symbol: "trash", label: "Remove this card") { model.removeCard(id) }.disabled(draft.story.cards.count < 2)
                }
            }
            .disabled(model.storyProgress != nil || model.agent.busy || clock.playing)
        }
        .onChange(of: clock.playing) { _, on in if !on { model.storyCard = model.storySpot(clock.time)?.card.id } }
        .disabled(draft.story.cards.isEmpty).opacity(draft.story.cards.isEmpty ? 0.4 : 1)
    }
    private func swap(_ a: Int, _ b: Int) {
        guard let id = model.storyCard else { return }
        model.attemptStory { if $0.cards.indices.contains(a), $0.cards.indices.contains(b) { $0.cards.swapAt(a, b) } }
        model.showCard(id)
    }
}

/// The cards laid out in time, with what is said, the effects and the music under them.
struct StoryTimeline: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: StoryClock
    let draft: StoryDraft
    let open: (String) -> Void
    private let label: CGFloat = 92
    var body: some View {
        GeometryReader { g in
            let plan = model.storyPlan, total = max(0.1, model.storyLength), wide = max(1, g.size.width - label - 12), k = wide / total
            ZStack(alignment: .topLeading) {
                lane("Cards", 30, 82); lane("Voice", 120, 34); lane("Effects", 162, 22); lane("Music", 192, 24)
                if plan.isEmpty {
                    ForEach([(30.0, 82.0), (120, 34), (162, 22), (192, 24)], id: \.0) { y, h in
                        RoundedRectangle(cornerRadius: 6).fill(.white.opacity(0.04)).frame(width: wide, height: h).offset(x: label, y: y)
                    }
                    Text("Your cards appear here").font(.system(size: 13)).foregroundStyle(Color.dim).frame(width: wide, height: 82).offset(x: label, y: 30)
                }
                ForEach(plan, id: \.card.id) { p in
                    let x = label + p.at * k, w = max(3, p.length * k - 2)
                    CardPicture(story: draft.story, card: p.card, at: p.length * 0.9, length: p.length, pictures: model.storyPictures).equatable()
                        .frame(width: w, height: 82).background(.white.opacity(0.06)).clipShape(RoundedRectangle(cornerRadius: 6))
                        .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(.white, lineWidth: model.storyCard == p.card.id ? 2 : 0))
                        .contentShape(Rectangle()).onTapGesture(count: 2) { open(p.card.id) }.simultaneousGesture(TapGesture().onEnded { model.showCard(p.card.id) }).offset(x: x, y: 30)
                        .help("Double click to change its words")
                        .accessibilityLabel(p.card.say.isEmpty ? "Card" : p.card.say).accessibilityAddTraits(.isButton)
                    if draft.story.voice && !StoryRender.blank(p.card.say) {
                        Text(p.card.say).font(.system(size: 11)).lineLimit(2).padding(.horizontal, 6).frame(width: w, height: 34, alignment: .leading)
                            .background(.white.opacity(0.13), in: RoundedRectangle(cornerRadius: 6)).contentShape(Rectangle()).onTapGesture { open(p.card.id) }.offset(x: x, y: 120).help("Click to change these words")
                    }
                    if draft.story.effects {
                        ForEach(Array(p.card.sounds.enumerated()), id: \.offset) { _, s in
                            let long = max(20, min(w, s.seconds * k))
                            Group { if long < 70 { Image(systemName: "waveform") } else { Text(s.text.prefix(1).uppercased() + s.text.dropFirst()).lineLimit(1).padding(.horizontal, 4).frame(maxWidth: .infinity, alignment: .leading) } }
                                .font(.system(size: 11)).foregroundStyle(.black).frame(width: long, height: 22)
                                .background(Color(hex: 0xffb38a), in: RoundedRectangle(cornerRadius: 4)).offset(x: x + min(s.at, p.length) * k, y: 162).help(s.text)
                        }
                    }
                }
                if !plan.isEmpty && !draft.story.music.isEmpty {
                    Text(draft.story.music).font(.system(size: 11)).foregroundStyle(.black).lineLimit(1).padding(.horizontal, 6).frame(width: wide - 2, height: 24, alignment: .leading)
                        .background(Color(hex: 0x8ab4ff), in: RoundedRectangle(cornerRadius: 5)).offset(x: label, y: 192).allowsHitTesting(false)
                }
                if !plan.isEmpty {
                    // The ruler is the handle for the playhead.
                    Color.white.opacity(0.001).frame(width: wide, height: 26).offset(x: label)
                        .gesture(DragGesture(minimumDistance: 0, coordinateSpace: .named("story")).onChanged { v in
                            clock.stop(); clock.time = max(0, min(total - 0.02, (v.location.x - label) / k)); model.storyCard = model.storySpot(clock.time)?.card.id
                        })
                    ForEach(plan, id: \.card.id) { p in Text(clockText(p.at)).font(.system(size: 11)).monospacedDigit().foregroundStyle(Color.dim).offset(x: label + p.at * k + 3, y: 9).allowsHitTesting(false) }
                    RoundedRectangle(cornerRadius: 1).fill(.white).frame(width: 2, height: 208).offset(x: label + clock.time * k - 1, y: 16).allowsHitTesting(false)
                    RoundedRectangle(cornerRadius: 4).fill(.white).frame(width: 10, height: 14).offset(x: label + clock.time * k - 5, y: 12).allowsHitTesting(false)
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading).coordinateSpace(name: "story").clipped()
        }
    }
    private func lane(_ name: String, _ y: CGFloat, _ h: CGFloat) -> some View {
        Text(name).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dim).frame(height: h).offset(x: 16, y: y)
    }
}

/// What one card says and how it comes in.
struct CardPanel: View {
    @ObservedObject var model: Model
    let draft: StoryDraft
    let card: StoryCard
    @State private var say = ""
    @FocusState private var writing: Bool
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("What Is Said").fontWeight(.semibold)
                TextField("Nothing is said here", text: $say, axis: .vertical).textFieldStyle(.plain).focused($writing).lineLimit(3...12).padding(10)
                    .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 10))
                    .onChange(of: say) { keep() }
                    .onKeyPress(.return, phases: .down) { p in if p.modifiers.contains(.shift) { return .ignored }; writing = false; return .handled }
                Picker("Comes In With", selection: Binding(get: { card.join }, set: { j in change { $0.join = j } })) {
                    Text("Cut").tag("cut"); Text("Fade").tag("fade"); Text("Push").tag("push"); Text("Wipe").tag("wipe")
                }
                Picker("Length", selection: Binding(get: { card.hold ?? 0 }, set: { h in change { $0.hold = h == 0 ? nil : h } })) {
                    Text("As Long as the Words").tag(0.0)
                    ForEach(Array(Set([2, 3, 4, 5, 6, 8, 10] + [card.hold].compactMap { $0 })).sorted(), id: \.self) { Text("At Least \(String(format: "%g", $0)) Seconds").tag($0) }
                }
                if !card.sounds.isEmpty {
                    Divider()
                    Text("Sound Effects").fontWeight(.semibold)
                    ForEach(Array(card.sounds.enumerated()), id: \.offset) { i, s in
                        HStack(alignment: .top) {
                            Text("\(s.text), at \(String(format: "%.1f", s.at))s").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            IconButton(symbol: "xmark", label: "Remove this effect") { change { if $0.sounds.indices.contains(i) { $0.sounds.remove(at: i) } } }
                        }
                    }
                }
                Text("To change the picture, ask Montazhier.").foregroundStyle(Color.dim)
            }
            .font(.system(size: 13)).padding(14)
        }
        .onAppear { say = card.say }
        .onChange(of: card.say) { _, now in if say != now { say = now } }
        .disabled(model.storyProgress != nil)
    }
    /// Every letter is kept as it is typed, so no button can come before it.
    private func keep() {
        if say.count > 1200 { say = String(say.prefix(1200)); return }
        if say != card.say { change(typing: "say " + card.id) { $0.say = say } }
    }
    private func change(typing: String = "", _ body: (inout StoryCard) -> Void) { model.attemptStory(typing: typing) { s in if let i = s.cards.firstIndex(where: { $0.id == card.id }) { body(&s.cards[i]) } } }
}

struct StorySoundPanel: View {
    @ObservedObject var model: Model
    @ObservedObject var accounts: Accounts
    let draft: StoryDraft
    @State private var music = ""
    @State private var player: AVAudioPlayer?
    @State private var trying: Task<Void, Never>?
    @FocusState private var writing: Bool
    var body: some View {
        let s = draft.story
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Voice").fontWeight(.semibold)
                VoicePicker(accounts: accounts, none: true, speaker: Binding(get: { s.voice ? s.speaker : "" }, set: { v in model.attemptStory { $0.voice = !v.isEmpty; if !v.isEmpty { $0.speaker = v } } }))
                if s.voice && s.speaker != "mac" {
                    Button(trying != nil ? "Making the Voice" : "Hear This Card") { hear() }.buttonStyle(Chip(on: true)).disabled(trying != nil || said.isEmpty)
                        .help("Uses credits the first time. The film then uses the same voice for free")
                }
                Divider()
                Text("Music").fontWeight(.semibold)
                TextField("Calm and curious, light marimba. Empty for no music", text: $music, axis: .vertical).textFieldStyle(.plain).lineLimit(2...6).padding(10)
                    .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 10)).focused($writing)
                    .onChange(of: music) { keep() }
                    .onKeyPress(.return, phases: .down) { _ in writing = false; return .handled }
                Toggle("Sound Effects", isOn: Binding(get: { s.effects }, set: { on in model.attemptStory { $0.effects = on } }))
                Divider()
                if let left = accounts.left {
                    Text(s.cost(model.shelf) + " You have \(left.formatted()) credits left.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                } else if accounts.eleven == .out || accounts.eleven == .missing {
                    Text("ElevenLabs makes the voice, music and effects.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                    Button("Connect ElevenLabs") { model.showAccounts = true }.buttonStyle(Chip(on: true))
                }
            }
            .font(.system(size: 13)).padding(14)
        }
        .onAppear { music = s.music }
        .onDisappear { trying?.cancel(); player?.stop() }
        .onChange(of: s.music) { _, now in if Story.line(music, 600) != now { music = now } }
        .disabled(model.storyProgress != nil)
    }
    private var said: String { draft.story.cards.first { $0.id == model.storyCard }?.say.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
    private func keep() { if Story.line(music, 600) != draft.story.music { model.attemptStory(typing: "music") { $0.music = Story.line(music, 600) } } }
    private func hear() {
        guard let text = draft.story.cards.first(where: { $0.id == model.storyCard })?.say else { return }
        trying = Task {
            do {
                let v = try await model.shelf.voice(text, speaker: draft.story.speaker)
                try Task.checkCancellation()
                player = try AVAudioPlayer(contentsOf: model.shelf.url(v.file)); player?.play()
            } catch is CancellationError {} catch { model.say(error.localizedDescription) }
            trying = nil
            await accounts.refresh()
        }
    }
}

struct VoicePicker: View {
    @ObservedObject var accounts: Accounts
    var none = false
    @Binding var speaker: String
    var body: some View {
        Picker("", selection: $speaker) {
            let own = accounts.voices.filter(\.own), rest = accounts.voices.filter { !$0.own }
            if !accounts.voices.contains(where: { $0.id == Story.george }) { Text("George").tag(Story.george) }
            if !own.isEmpty { Section("Your Voices") { ForEach(own) { Text($0.name).tag($0.id) } } }
            Section("ElevenLabs") { ForEach(rest) { Text($0.name).tag($0.id) } }
            if !["", "mac", Story.george].contains(speaker), !accounts.voices.contains(where: { $0.id == speaker }) { Text("Chosen Voice").tag(speaker) }
            Divider()
            if none { Text("The Mac's Voice").tag("mac"); Text("No Voice").tag("") }
        }
        .labelsHidden().accessibilityLabel("Voice")
    }
}

extension Story {
    /// What making the film will cost, in words.
    func cost(_ shelf: SoundShelf) -> String {
        let n = letters(shelf), spoken = voice && speaker != "mac", more = !music.isEmpty || effects && cards.contains { !$0.sounds.isEmpty }
        let first = !spoken ? "The voice costs nothing." : n == 0 ? "The voice is already made." : "The voice takes \(n.formatted()) ElevenLabs credits."
        return first + (more ? " New music and effects take some too." : "")
    }
}
