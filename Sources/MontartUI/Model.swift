// Everything the window shows and everything a click or key does.
import AVFoundation
import AppKit
import CoreImage
import MontartCore
import SwiftUI
import UniformTypeIdentifiers

/// The playhead, apart from the rest so that only what shows time redraws while playing.
public final class Clock: ObservableObject {
    @Published public var frame = 0.0
}

public enum Tab: String, CaseIterable { case helper = "Montazhier", notes = "Notes", media = "Media", words = "Words", sound = "Sound", text = "Text" }
enum Sheet: Identifiable { case export, help, score, record; var id: Self { self } }

struct Span: Equatable { var from: Int; var to: Int }

@MainActor public final class Model: ObservableObject {
    public let library: Library
    public let clock = Clock()
    let player = AVPlayer()
    let other = AVPlayer()   // the second picture while comparing
    let thumbs = Thumbs()
    public let agent: Agent
    public let style: StyleBook
    public let accounts: Accounts
    public let shelf: SoundShelf
    public let cleaner: Cleaner
    let recorder = Recorder()
    @Published var cleaning = false
    @Published var exportOptions = ExportOptions()
    @Published var exportStep = ""
    let storyClock = StoryClock()
    @Published var storyCard: String?
    @Published var makingSound = false
    @Published var showAccounts = false
    var filmTask: Task<Void, Error>?
    /// The cards as they were before each change, for undo.
    @Published var storyPast: [Story] = []
    @Published var storyNext: [Story] = []
    var storyEdit = ""
    /// Where clips made by Montazhier are saved.
    var clipsRoot = Model.clipsFolder
    @Published var filmCheck: Double?
    @Published var draftStory: StoryDraft?
    @Published var showStory = false
    @Published var showStudio = false
    lazy var studio = Studio(model: self)
    @Published var storyPictures: [String: CGImage] = [:]
    @Published var storyProgress: Double?
    @Published public var problems: [Problem]?
    @Published var checkedRev: Int?
    var focusHelper: () -> Void = {}

    @Published var projects: [ProjectRef] = []
    @Published var posters: [String: CGImage] = [:]
    @Published var project: Project?
    @Published var viewing = "v1"
    @Published var state: EditStore.State?
    @Published var shown: Edit?
    @Published var notes: [Note] = []
    @Published var words: [String: [Word]] = [:]
    @Published var peaks: [String: [Float]] = [:]   // "v1/voice"
    var beats: [String: [Double]] = [:]  // by sound file, in seconds of it
    @Published var cuts: [String: [Double]] = [:]
    @Published var chapters: [(at: Double, label: String)] = []
    @Published public var tab = Tab.notes
    @Published var playing = false
    @Published var speed: Float = 1
    @Published var muted = false
    @Published var loop: Span?
    @Published var markIn: Int?
    @Published var markOut: Int?
    @Published public var selectedNote: String?
    @Published public var selectedClip: String?
    @Published public var selectedOverlay: String?
    @Published var snapping = true
    @Published var solo: String?
    @Published var draft = ""
    @Published var composing = false
    @Published var draftKind: String?
    @Published var draftAction: String?
    @Published var tool: String?
    @Published var color = "#ff6a5c"
    @Published var drawing: [DrawShape] = []
    @Published public var compare: String?
    @Published public var wipe = false
    @Published var wipeAt = 0.5
    @Published public var checking = false
    @Published var checkIndex = 0
    @Published var proposalPreview: String?
    @Published var sheet: Sheet?
    @Published var message: String?
    @Published var glow: CGImage?
    @Published var exportProgress: Double?
    @Published var exportResult: ExportResult?
    @Published var crop = 0.5
    @Published var wordsProgress: Double?
    @Published var theatre = false
    @Published var side = true
    @Published var zoomTick = (serial: 0, factor: 0.0)
    @Published var drawTick = 0   // bumps when the timeline must be drawn again

    /// Set only when rendering off screen, where a video layer draws nothing.
    public var still: CGImage?
    public var stillOther: CGImage?
    var focusNote: () -> Void = {}
    private var observer: Any?
    private var buildID = 0
    private var chase: Int?
    private var seeking = false
    private var output: AVPlayerItemVideoOutput?
    private var lastGlow = Date.distantPast
    private var analysis: Task<Void, Never>?
    private var exportTask: Task<Void, Never>?
    private var wordsTask: Task<Void, Never>?
    private var reverseTimer: Timer?
    private var stopAt: Int?

    public init(library: Library = Library()) {
        self.library = library
        agent = Agent(root: library.root)
        style = StyleBook(url: library.root.appendingPathComponent("style.json"))
        accounts = Accounts(root: library.root)
        shelf = SoundShelf(root: library.root.appendingPathComponent("Sounds"))
        cleaner = Cleaner(root: library.root.appendingPathComponent("Clean"))
        projects = library.projects
        agent.attach(self)
        accounts.changed = { [weak self] in self?.agent.newAccount() }
        accounts.door = { [weak self] in try self?.agent.openDoor($0) }
        thumbs.changed = { [weak self] in self?.drawTick += 1 }
        observer = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 30), queue: .main) { [weak self] t in
            MainActor.assumeIsolated { self?.tick(t.seconds) }
        }
    }

    // MARK: facts

    var fps: Double { shown?.fps ?? 30 }
    var total: Int { shown?.total ?? 0 }
    var frame: Int { max(0, min(total - 1, Int((clock.frame + 0.001).rounded(.down)))) }
    var media: [String: VersionMedia] { project?.media ?? [:] }
    var current: VersionMedia? { media[viewing] }
    var canEdit: Bool { state?.edit.base == viewing && compare == nil && proposalPreview == nil && !checking }
    var mark: Span? {
        if let a = markIn, let b = markOut, b > a { return Span(from: a, to: min(b, total)) }
        return nil
    }
    var layers: [String] { current.map { Builder.layers(of: $0) } ?? [] }
    func layerName(_ l: String) -> String {
        if current?.stems.isEmpty ?? true { return "Sound" }
        return ["voice": "Voice", "music": "Music", "beds": "Beds", "fx": "Effects"][l] ?? l
    }
    func say(_ text: String) {
        // What only the accounts window can mend is shown there, where it stays.
        if text.contains("Open Accounts") { accounts.trouble = text; showAccounts = true; return }
        message = text
        Task { try? await Task.sleep(for: .seconds(4)); if message == text { message = nil } }
    }
    private func attempt(_ body: () throws -> Void) {
        do { try body() } catch { say(error.localizedDescription) }
    }

    // MARK: projects

    public func open(urls: [URL], asVersion: Bool = false) async {
        for url in urls {
            _ = url.startAccessingSecurityScopedResource()
            do {
                var dir: ObjCBool = false
                guard FileManager.default.fileExists(atPath: url.path, isDirectory: &dir) else { continue }
                if asVersion, !dir.boolValue, let p = project, let doc = p.store as? DocumentStore {
                    _ = try await VersionMedia.load(id: "v0", label: "", url: url)
                    try library.addVersion(url, to: doc)
                    await select(p.ref)
                    if let last = project?.versions.last { view(last.id) }
                    continue
                }
                var ref = library.existing(url)
                if ref == nil {
                    if !dir.boolValue { ref = try await library.newDocument(video: url) }
                    else if FolderStore.isProject(url) { ref = try library.newFolder(url) }
                    else { say("Choose a video file."); continue }
                }
                projects = library.projects
                await select(ref!)
            } catch { say(error.localizedDescription) }
        }
    }

    public func select(_ ref: ProjectRef) async {
        do {
            let p = try await Project.open(ref, in: library)
            analysis?.cancel()
            pause()
            player.replaceCurrentItem(with: nil)
            other.replaceCurrentItem(with: nil)
            project = p
            showStory = false; showStudio = false
            if studio.draft?.home != ref.id { studio.close() }
            if draftStory?.id != ref.id { resetStory(); draftStory = library.story(ref.id); storyPictures = [:]; if let d = draftStory { loadPictures(d) } }
            compare = nil; checking = false; proposalPreview = nil; loop = nil; markIn = nil; markOut = nil
            selectedNote = nil; selectedClip = nil; selectedOverlay = nil; solo = nil; notes = []; words = [:]; peaks = [:]; cuts = [:]; chapters = []
            problems = nil; checkedRev = nil; agent.open(film: p.ref.id)
            state = nil; shown = nil; clock.frame = 0; glow = nil; cancelDraft()
            if p.versions.isEmpty { say("Montart cannot find the video. Put it back where it was, or remove this project."); return }
            if !p.missing.isEmpty { say("Not found: \(p.missing.joined(separator: ", "))") }
            do { state = try p.edits.current(p.sources) } catch { say(error.localizedDescription) }
            viewing = state.flatMap { p.media[$0.edit.base] != nil ? $0.edit.base : nil } ?? p.versions.last!.id
            for v in p.bin + p.versions { if let w = parseWords((try? p.store.read(.words(v.id))) ?? nil) { words[v.id] = w } }
            reloadNotes()
            await refresh(keep: false)
            analyse()
        } catch { say(error.localizedDescription) }
    }

    func closeProject() {
        analysis?.cancel()
        player.replaceCurrentItem(with: nil); other.replaceCurrentItem(with: nil)
        project = nil; state = nil; shown = nil; compare = nil; checking = false; glow = nil; notes = []; words = [:]; problems = nil
    }
    func removeProject(_ ref: ProjectRef) {
        attempt {
            try library.remove(ref.id)
            projects = library.projects
            if project?.ref.id == ref.id { project = nil; state = nil; shown = nil; player.replaceCurrentItem(with: nil) }
        }
    }

    public func loadPoster(_ ref: ProjectRef) async {
        if posters[ref.id] != nil { return }
        let url: URL?
        if ref.folder {
            guard let folder = Bookmark.resolve(ref.bookmark) else { return }
            url = FolderStore(folder: folder, backups: library.backups(ref.id)).versions().last { $0.video != nil }?.video
        } else {
            let doc = try? DocumentStore(url: library.documentURL(ref.id))
            url = Bookmark.resolve(doc?.root["versions"]?.array?.last?["bookmark"]?.string)
        }
        guard let url, let asset = try? movieAsset(url) else { return }
        let g = AVAssetImageGenerator(asset: asset)
        g.appliesPreferredTrackTransform = true
        g.maximumSize = CGSize(width: 320, height: 320)
        let duration = (try? await g.asset.load(.duration).seconds) ?? 0
        if let image = try? await g.image(at: CMTime(seconds: duration * 0.15, preferredTimescale: 600)).image { posters[ref.id] = image }
    }

    /// Picks up notes and edits another program wrote.
    public func reload() {
        guard let p = project else { return }
        reloadNotes()
        if let s = try? p.edits.current(p.sources), s != state { state = s; Task { await refresh() } }
    }
    func reloadNotes() {
        guard let p = project else { return }
        do { notes = try p.book.list().sorted { $0.at < $1.at } } catch { say(error.localizedDescription) }
        drawTick += 1
    }

    func view(_ version: String) {
        guard media[version] != nil, version != viewing else { return }
        let seconds = sourceSeconds
        viewing = version
        markIn = nil; markOut = nil; loop = nil; selectedClip = nil; solo = nil
        Task {
            await refresh(keep: false)
            seek(seconds: seconds)
            analyse()
        }
    }
    func startEditingThisVersion() {
        guard let p = project else { return }
        attempt { state = try p.edits.rebase(viewing, sources: p.sources) }
        Task { await refresh() }
    }

    // MARK: analysis

    func analyse() {
        guard let p = project, let m = current else { return }
        analysis?.cancel()
        loadChapters(m)
        analysis = Task(priority: .utility) { [weak self] in
            // Voices first, from every version in the film: the music goes lower under them.
            if let e = self?.shown, await self?.hearVoices(e) == true, !Task.isCancelled { await self?.refresh() }
            for m in p.bin where m.hasSound && self?.peaks["\(m.id)/voice"] == nil {
                let found = await Analysis.peaks(m.url)
                if Task.isCancelled || self?.project?.ref.id != p.ref.id { return }
                self?.peaks["\(m.id)/voice"] = found
                self?.drawTick += 1
            }
            for layer in Builder.layers(of: m) {
                let key = "\(m.id)/\(layer)"
                if self?.peaks[key] != nil { continue }
                let found = await Analysis.peaks(m.stems[layer] ?? m.url)
                if Task.isCancelled { return }
                self?.peaks[key] = found
                self?.drawTick += 1
            }
            if self?.cuts[m.id] == nil {
                let found = await Analysis.cuts(m.url)
                if Task.isCancelled || self?.project?.ref.id != p.ref.id { return }
                self?.cuts[m.id] = found
                self?.drawTick += 1
            }
        }
    }
    /// Finds the voice in every version the film uses. True if that changes how the music sounds.
    @discardableResult func hearVoices(_ e: Edit) async -> Bool {
        guard e.duck != nil, let id = project?.ref.id else { return false }
        var found = false
        for src in Set(e.clips.map(\.src)) {
            guard let m = media[src], peaks["\(src)/voice"] == nil, let url = m.stems.isEmpty ? m.url : m.stems["voice"] else { continue }
            let p = await Analysis.peaks(url)
            if project?.ref.id != id { return false }
            peaks["\(src)/voice"] = p
            found = true
        }
        return found
    }
    /// Waits for the waveforms and cuts; used when drawing off screen.
    public func finishAnalysis() async { await analysis?.value }
    private func loadChapters(_ m: VersionMedia) {
        chapters = []
        if let url = m.timeline, let data = try? readSmall(url), let j = try? JSON.parse(data) {
            let track = j["tracks"]?.array?.first { $0["kind"]?.string == "blocks" }
            chapters = (track?["items"]?.array ?? []).prefix(2000).compactMap { i in
                i["start"]?.double.flatMap { $0 >= 0 && $0 <= 1e7 ? ($0, String((i["label"]?.string ?? "").prefix(80))) : nil }
            }
        } else {
            Task {
                guard let asset = try? movieAsset(m.url) else { return }
                let groups = (try? await asset.loadChapterMetadataGroups(bestMatchingPreferredLanguages: Locale.preferredLanguages)) ?? []
                var found: [(at: Double, label: String)] = []
                for g in groups {
                    let item = g.items.first { $0.commonKey == .commonKeyTitle }
                    let title = try? await item?.load(.stringValue)
                    let at = g.timeRange.start.seconds
                    if at.isFinite, at >= 0, at <= 1e7, found.count < 2000 { found.append((at, String((title ?? "").prefix(80)))) }
                }
                if viewing == m.id { chapters = found; drawTick += 1 }
            }
        }
    }

    public func findWords() {
        guard let p = project, let m = current, wordsProgress == nil else { return }
        wordsProgress = 0
        wordsTask = Task {
            do {
                // The film's own video, and whatever speaks in the clips put into it.
                let more = Set((shown?.clips ?? []).map(\.src)).filter { isMedia($0) }.compactMap { media[$0] }.filter { $0.hasSound && words[$0.id] == nil }
                let list = [m] + more.sorted { $0.id < $1.id }, all = list.reduce(0) { $0 + $1.duration }
                var before = 0.0, any = false
                for one in list {
                    let start = before
                    let found = try await Analysis.words(one.stems["voice"] ?? one.url, duration: one.duration) { [weak self] x in self?.wordsProgress = (start + x * one.duration) / max(0.1, all) }
                    before += one.duration
                    guard project?.ref.id == p.ref.id else { break }
                    if found.isEmpty { continue }
                    any = true
                    try p.store.write(.words(one.id), wordsJSON(found))
                    words[one.id] = found
                }
                if !any { say("No speech was found in this video.") } else { await refresh() }
            } catch is CancellationError {} catch { say(error.localizedDescription) }
            wordsProgress = nil
        }
    }
    /// Waits for the words while they are being found, but never for ever: the Mac may be asking for permission.
    func wordsDone() async throws {
        var last = -1.0, still = 0
        while let now = wordsProgress {
            if now == last { still += 1 } else { last = now; still = 0 }
            if still > 300 { throw EditError("the words are not found yet; macOS may be asking the person to allow speech recognition. Go on without the words, or tell them") }
            try await Task.sleep(for: .milliseconds(200))
        }
    }
    func cancelWords() { wordsTask?.cancel() }

    // MARK: the film in the player

    private func shownEdit() -> Edit? {
        guard let m = current else { return nil }
        if let s = state, s.edit.base == viewing, compare == nil, !checking {
            if let id = proposalPreview, let p = project, let a = try? s.edit.apply(.object(["op": .str("answer"), "id": .str(id), "accept": .bool(true)])),
               (try? EditStore.checkSources(a.edit, p.sources)) != nil { return a.edit }
            return s.edit
        }
        return try? Edit.fresh(base: m.id, fps: m.fps, frames: m.frames)
    }

    func buildInput(_ e: Edit) -> BuildInput {
        var muted = Set<String>()
        if let solo { muted = Set(LAYERS.filter { $0 != solo }) }
        let voice = Dictionary(uniqueKeysWithValues: media.keys.compactMap { v in peaks["\(v)/voice"].map { (v, $0) } })
        return BuildInput(edit: e, sources: media, words: words, peaks: voice, muted: muted, sounds: shelf, cleaned: cleanFiles(e))
    }

    /// Makes a sound with ElevenLabs, or takes the person's own file, and lays it over the film.
    func addSound(_ kind: String, _ text: String, file own: URL? = nil, at: Int? = nil, seconds: Double? = nil, db: Double? = nil, speaker: String = Story.george, by: String = "person") async throws -> String {
        guard let p = project, let e = state?.edit, canEdit else { throw EditError("open the version being edited first") }
        if makingSound { throw EditError("another sound is being made; wait for it") }
        if kind == "voice" && speaker == "mac" { throw EditError("choose an ElevenLabs voice for this") }
        let words = Story.line(own?.deletingPathExtension().lastPathComponent ?? text, 600)
        if words.isEmpty { throw EditError("say what it should sound like") }
        let start = max(0, min(e.total - 1, at ?? (kind == "music" ? 0 : frame))), room = Double(e.total - start) / e.fps
        // Kept as a place in the picture, because the film may be edited while the sound is being made.
        let place = start == 0 ? nil : e.toSource(Double(start))
        func ops(_ file: String, at: Int, dur: Int, _ now: Edit) -> JSON {
            // Turning the film's music down everywhere would also change a locked part, so an agent's music just starts lower then.
            let lower = by == "agent" && !now.locks.isEmpty && now.duck == nil
            var list: [JSON] = [.object(["op": .str("sound"), "kind": .str(kind), "file": .str(file), "name": .str(String(words.prefix(200))), "at": .int(min(at, now.total - 1)),
                                         "dur": .int(max(1, dur)), "db": .num(db ?? (kind == "music" ? lower ? -14 : -8 : kind == "fx" ? -6 : 0))])]
            if kind == "music" && now.duck == nil && !lower { list.append(.object(["op": .str("duck"), "on": .bool(true)])) }
            return .object(["op": .str("many"), "label": .str(kind == "music" ? "Added music" : kind == "fx" ? "Added a sound effect" : "Added a voice"), "ops": .arr(list)])
        }
        // Tried first with an empty name, so that nothing is paid for that a lock would refuse.
        let guess = min(room, seconds ?? (kind == "music" ? room : kind == "fx" ? 1.5 : Double(words.split(separator: " ").count) / 2.3))
        _ = try e.apply(ops(String(repeating: "0", count: 24) + ".mp3", at: start, dur: Int(guess * e.fps), e), by: by)
        makingSound = true
        defer { makingSound = false }
        let file: String
        if let own { file = try shelf.take(own) }
        else if kind == "music" { file = try await shelf.music(words, seconds: min(room, seconds ?? room)) }
        else if kind == "fx" { file = try await shelf.effect(words, seconds: seconds ?? 1.5) }
        else { file = try await shelf.voice(words, speaker: speaker).file }
        guard project?.ref.id == p.ref.id, let now = state?.edit else { throw EditError("another film was opened meanwhile") }
        try Task.checkCancellation()
        guard now.base == e.base else { throw EditError("you changed to another version meanwhile. Make the sound again there; it costs nothing more") }
        let at = place.map { p in now.toEdited(p.src, p.f).first ?? start } ?? start
        let long = SoundShelf.seconds(shelf.url(file)), last = kind == "music" ? min(room, long, seconds ?? long) : long
        state = try p.edits.apply(ops(file, at: at, dur: Int(last * now.fps), now), by: by, sources: p.sources)
        shown = state?.edit
        drawTick += 1
        await refresh()
        return state?.edit.sounds.last?.id ?? ""
    }

    public func refresh(keep: Bool = true) async {
        buildID += 1
        let id = buildID
        guard let e = shownEdit() else { return }
        let at = keep ? clock.frame : 0
        shown = e
        drawTick += 1
        do {
            let built = try await Builder.build(buildInput(e))
            guard id == buildID else { return }
            let item = AVPlayerItem(asset: built.asset)
            item.videoComposition = built.video
            item.audioMix = built.audio
            item.audioTimePitchAlgorithm = .timeDomain
            let out = AVPlayerItemVideoOutput(pixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
            item.add(out)
            output = out
            let was = playing
            seeking = false
            player.replaceCurrentItem(with: item)
            player.isMuted = muted
            seek(Int(min(at, Double(max(0, e.total - 1)))))
            if was { player.rate = speed }
            // The voice is heard as recorded until the clean one is ready.
            if e.clean != nil, !cleaning {
                Task { do { if try await cleanVoices(e), shown?.clean != nil { await refresh() } } catch { say(error.localizedDescription) } }
            }
        } catch { say(error.localizedDescription) }
    }

    // MARK: transport

    private func time(_ f: Int) -> CMTime { frameTime(max(0, f), fps: fps) }

    /// Seeks one at a time and always to the newest target, so dragging stays smooth.
    public func seek(_ f: Int) {
        let f = max(0, min(total - 1, f))
        clock.frame = Double(f)
        chase = f
        chaseSeek()
        syncOther()
    }
    private func chaseSeek() {
        guard !seeking, let f = chase, player.currentItem != nil else { return }
        chase = nil
        seeking = true
        player.seek(to: time(f), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            DispatchQueue.main.async {
                self?.seeking = false
                self?.chaseSeek()
                self?.updateGlow()
            }
        }
    }
    /// Seconds of the version on screen at the playhead.
    var sourceSeconds: Double {
        guard let e = shown, let s = e.toSource(Double(frame)) else { return 0 }
        return s.f / e.fps
    }
    func seek(seconds: Double) {
        guard let e = shown else { return }
        let f = seconds * e.fps
        if let at = e.toEdited(viewing, f.rounded(.down)).first { seek(at); return }
        // Cut away: go to the nearest kept frame of this version.
        let near = e.placed.filter { $0.clip.src == viewing }.min { abs(Double($0.clip.inF) - f) < abs(Double($1.clip.inF) - f) }
        seek(near.map { f < Double($0.clip.inF) ? $0.at : $0.end - 1 } ?? jsRound(f))
    }
    /// Where the playhead is right now, read from the player for smooth drawing.
    var liveFrame: Double {
        if playing, !seeking, player.rate != 0 { let t = player.currentTime().seconds; if t.isFinite { return min(Double(total), t * fps) } }
        return clock.frame
    }

    private func tick(_ seconds: Double) {
        guard playing, !seeking, seconds.isFinite, player.rate != 0 else { return }
        clock.frame = seconds * fps
        if let l = loop, clock.frame >= Double(l.to) - 0.5 { seek(l.from) }
        if let s = stopAt, clock.frame >= Double(s) { stopAt = nil; pause() }
        if player.rate > 0, clock.frame >= Double(total) - 1 { pause() }
        if player.rate < 0, clock.frame <= 0 { pause() }
        syncOther(drift: 0.08)
        if Date().timeIntervalSince(lastGlow) > 0.4 { updateGlow() }
    }

    func play(rate: Float? = nil) {
        guard player.currentItem != nil else { return }
        stopReverse()
        if composing && draft.isEmpty && drawing.isEmpty { cancelDraft() }
        if rate == nil && frame >= total - 1 { seek(0) }
        playing = true
        player.rate = rate ?? speed
        if compare != nil { other.rate = player.rate }
    }
    func pause() {
        stopReverse()
        stopAt = nil
        if playing, player.rate != 0 { let t = player.currentTime().seconds; if t.isFinite { clock.frame = max(0, min(Double(total - 1), t * fps)) } }
        playing = false
        player.pause()
        other.pause()
    }
    func toggle() { playing ? pause() : play() }
    func forward() {
        let r = playing && player.rate > 0 ? min(8, player.rate * 2) : 1
        play(rate: r)
    }
    func back() {
        let r: Float = playing && (player.rate < 0 || reverseTimer != nil) ? 2 : 1
        pause()
        playing = true
        if player.currentItem?.canPlayReverse == true { player.rate = -r; return }
        reverseTimer = Timer.scheduledTimer(withTimeInterval: 1 / 15, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                if self.frame <= 0 { self.pause() } else { self.seek(self.frame - Int(Double(r) * self.fps / 15)) }
            }
        }
    }
    private func stopReverse() { reverseTimer?.invalidate(); reverseTimer = nil }
    func step(_ n: Int) { pause(); seek(frame + n) }
    func setSpeed(_ s: Float) { speed = s; if playing { player.rate = s; if compare != nil { other.rate = s } } }
    func toggleMute() { muted.toggle(); player.isMuted = muted }
    var boundaries: [Int] {
        guard let e = shown else { return [] }
        var set = Set(e.placed.map(\.at))
        for t in cuts[viewing] ?? [] { if let f = e.toEdited(viewing, (t * fps).rounded()).first { set.insert(f) } }
        set.insert(max(0, e.total - 1))
        return set.sorted()
    }
    func toCut(_ d: Int) {
        let b = boundaries
        if let f = d < 0 ? b.last(where: { $0 < frame }) : b.first(where: { $0 > frame }) { seek(f) }
    }
    func toNote(_ d: Int) {
        let list = shownNotes.compactMap { n in editedFrame(n).map { ($0, n) } }.sorted { $0.0 < $1.0 }
        let found = d < 0 ? list.last(where: { $0.0 < frame - Int(fps / 2) }) : list.first(where: { $0.0 > frame + 1 })
        if let found { select(note: found.1) }
    }
    func acrossCut() {
        guard let cut = boundaries.last(where: { $0 <= frame && $0 > 0 }) ?? boundaries.first(where: { $0 > 0 }) else { return }
        seek(cut - Int(fps)); play(); stopAt = cut + Int(fps)
    }
    func toggleLoop() {
        drawTick += 1
        if loop != nil { loop = nil; return }
        let f = Int(fps)
        if let m = mark { loop = m }
        else {
            var span = Span(from: max(0, frame - 2 * f), to: min(total, frame + 2 * f))
            if let n = notes.first(where: { $0.id == selectedNote }), let a = editedFrame(n) {
                let end = n.end.flatMap { shown?.toEdited(viewing, ($0 * fps).rounded()).first } ?? a
                span = Span(from: max(0, a - 2 * f), to: min(total, end + 2 * f))
            }
            loop = span
        }
        seek(loop!.from)
    }
    func zoom(_ factor: Double) { zoomTick = (zoomTick.serial + 1, factor) }

    private func updateGlow() {
        guard let out = output, let item = player.currentItem else { return }
        lastGlow = Date()
        guard let px = out.copyPixelBuffer(forItemTime: item.currentTime(), itemTimeForDisplay: nil) else { return }
        glow = Self.blur(CIImage(cvPixelBuffer: px))
    }
    private static let ci = CIContext()
    public static func blur(_ image: CIImage) -> CGImage? {
        let small = image.transformed(by: CGAffineTransform(scaleX: 96 / image.extent.width, y: 54 / image.extent.height))
        let out = small.clampedToExtent().applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 9])
            .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 1.3]).cropped(to: CGRect(x: 0, y: 0, width: 96, height: 54))
        return ci.createCGImage(out, from: out.extent)
    }
    public func setGlow(_ image: CGImage?) { glow = image }

    // MARK: notes

    /// Where a note sits on the timeline; nil when its moment was cut away.
    func editedFrame(_ n: Note) -> Int? {
        guard let e = shown else { return nil }
        let src = e.clips.contains { $0.src == n.version } ? n.version : viewing
        return e.toEdited(src, min(Double((media[src]?.frames ?? 1) - 1), (n.at * e.fps).rounded())).first
    }
    /// Notes that belong on this version: written on it, or earlier and not yet fixed, or fixed in it.
    var shownNotes: [Note] {
        let n = Int(viewing.dropFirst()) ?? 0
        return notes.filter { note in
            let v = Int(note.version.dropFirst()) ?? 0
            return v == n || (v < n && (note.doneIn == nil || note.doneIn == viewing)) || (state?.edit.clips.contains { $0.src == note.version } ?? false)
        }
    }
    func select(note: Note) {
        selectedNote = note.id
        pause()
        drawTick += 1
        if let f = editedFrame(note) { seek(f) } else { seek(seconds: note.at) }
    }
    public func beginNote() {
        if checking { checking = false; Task { await refresh() } }
        pause()
        tab = .notes
        side = true
        composing = true
        focusNote()
    }
    func beginAsk() { tab = .helper; side = true; DispatchQueue.main.async { [weak self] in self?.focusHelper() } }
    func cancelDraft() { composing = false; draft = ""; draftKind = nil; draftAction = nil; drawing = []; tool = nil }
    public func submitNote() {
        guard let p = project, let e = shown else { return }
        attempt {
            let start = mark?.from ?? frame
            guard let s = e.toSource(Double(start)) else { return }
            var fields = NoteFields(draw: drawing)
            if let m = mark, let end = e.toSource(Double(m.to - 1)), end.src == s.src, end.f > s.f { fields.end = .some((end.f + 1) / e.fps) }
            if let k = draftKind { fields.kind = .some(k) }
            if let a = draftAction { fields.action = .some(a) }
            let text = draft.trimmingCharacters(in: .whitespaces).isEmpty && !drawing.isEmpty ? "Look here" : draft
            selectedNote = try p.book.create(version: s.src, at: s.f / e.fps, text: text, fields: fields)
            cancelDraft()
            markIn = nil; markOut = nil
            reloadNotes()
        }
    }
    func note(_ body: (Notebook) throws -> Void) {
        guard let p = project else { return }
        attempt { try body(p.book) }
        reloadNotes()
    }

    var fixes: [Note] { notes.filter { $0.doneIn == viewing && $0.version != viewing } }
    func toggleCheck() {
        if !checking && fixes.isEmpty { say("No note is marked fixed in this version."); return }
        checking.toggle(); checkIndex = 0; compare = nil; tab = .notes; side = true
        Task { await refresh(); if checking { showFix(0) } }
    }
    func showFix(_ i: Int) {
        guard fixes.indices.contains(i) else { checking = false; Task { await refresh() }; return }
        checkIndex = i
        selectedNote = fixes[i].id
        seek(seconds: fixes[i].at)
    }
    func judge(good: Bool, text: String = "") {
        guard fixes.indices.contains(checkIndex) else { return }
        let id = fixes[checkIndex].id, count = fixes.count
        note { try $0.check(id, version: viewing, good: good, text: text) }
        // A rejected fix leaves the list, so the next one moves into its place.
        let next = fixes.count < count ? checkIndex : checkIndex + 1
        if next >= fixes.count { say("All fixes checked."); checking = false; Task { await refresh() } } else { showFix(next) }
    }

    // MARK: compare

    public func toggleCompare(_ version: String? = nil) {
        guard let p = project else { return }
        if compare != nil && version == nil { compare = nil; other.pause(); other.replaceCurrentItem(with: nil) }
        else {
            guard let v = version ?? p.versions.last(where: { $0.id != viewing })?.id, let m = media[v] else {
                say("Add a second version to compare: File, Add Version.")
                return
            }
            compare = v
            checking = false
            other.replaceCurrentItem(with: (try? movieAsset(m.url)).map { AVPlayerItem(asset: $0) })
            other.isMuted = true
        }
        let seconds = sourceSeconds
        Task { await refresh(); seek(seconds: seconds) }
    }
    private func syncOther(drift: Double = 0) {
        guard compare != nil, other.currentItem != nil else { return }
        let t = sourceSeconds
        if drift > 0 && abs(other.currentTime().seconds - t) < drift { return }
        other.seek(to: CMTime(seconds: t, preferredTimescale: 60000), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    // MARK: editing

    @discardableResult public func edit(_ op: JSON) -> Bool {
        guard let p = project else { return false }
        if !canEdit {
            say(state?.edit.base != viewing ? "This version is not the one being edited. Use Edit This Version first." : "Leave compare or preview to edit.")
            return false
        }
        do { state = try p.edits.apply(op, sources: p.sources) } catch { say(error.localizedDescription); return false }
        // The next key press must see the new film at once.
        shown = state?.edit
        drawTick += 1
        Task { await refresh() }
        return true
    }
    private func op(_ name: String, _ fields: [(String, JSON)]) -> JSON { .obj([.init("op", .str(name))] + fields.map { .init($0.0, $0.1) }) }
    func undo(_ by: Int = -1) {
        guard let p = project, compare == nil, proposalPreview == nil else { return }
        attempt { state = try p.edits.step(by, sources: p.sources); shown = shownEdit() }
        Task { await refresh() }
    }
    func cut() { edit(op("split", [("at", .int(frame))])) }
    func remove() {
        guard let e = shown else { return }
        if let id = selectedOverlay, e.overlays.contains(where: { $0.id == id }) { change(overlay: id, [("remove", .bool(true))]); selectedOverlay = nil; return }
        if let m = mark {
            if edit(op("remove", [("from", .int(m.from)), ("to", .int(m.to))])) { markIn = nil; markOut = nil; seek(m.from) }
        } else if let c = e.placed.first(where: { $0.clip.id == selectedClip }) {
            if edit(op("remove", [("from", .int(c.at)), ("to", .int(c.end))])) { selectedClip = nil; seek(c.at) }
        } else { say("Mark a stretch with I and O, or click a clip, then Delete.") }
    }
    func trim(_ edge: String) {
        guard let e = shown, let s = e.toSource(Double(frame)) else { return }
        let to = Int(s.f.rounded(.down)) + (edge == "out" ? 1 : 0)
        if edit(op("trim", [("clip", .str(s.clip.clip.id)), ("edge", .str(edge)), ("to", .int(to))])), edge == "in" { seek(s.clip.at) }
    }
    func setMark(start: Bool) {
        if start { markIn = frame; if let o = markOut, o <= frame { markOut = nil } }
        else { markOut = frame + 1; if let i = markIn, i > frame { markIn = nil } }
        drawTick += 1
    }
    func clearMark() { markIn = nil; markOut = nil; drawTick += 1 }
    /// The clip the clip controls act on: the selected one, else the one under the playhead.
    var targetClip: Clip? {
        guard let e = shown else { return nil }
        return e.clips.first { $0.id == selectedClip } ?? e.clipAt(Double(frame))?.clip
    }
    func setClip(_ field: String, _ value: JSON) {
        if let c = targetClip { edit(op("clip", [("clip", .str(c.id)), (field, value)])) }
    }
    func swapTake(_ version: String) {
        guard let e = shown, let m = mark, let s = e.toSource(Double(m.from)), let v = media[version] else {
            say("Mark a stretch with I and O first."); return
        }
        let start = min(Int(s.f), v.frames - (m.to - m.from))
        if start < 0 { say("That version is shorter than the marked stretch."); return }
        edit(op("replace", [("from", .int(m.from)), ("to", .int(m.to)), ("src", .str(version)), ("in", .int(start))]))
    }
    func lockMark() {
        guard let m = mark else { say("Mark a stretch with I and O first."); return }
        edit(op("lock", [("from", .int(m.from)), ("to", .int(m.to))]))
    }
    public func cutWords(_ i: Int, _ j: Int) {
        guard let e = shown else { return }
        let list = e.exactWords(words)
        guard list.indices.contains(i), list.indices.contains(j) else { return }
        let c = cutFor(list, i, j, fps: e.fps, length: e.total)
        if c.to > c.from, edit(op("remove", [("from", .int(c.from)), ("to", .int(c.to))])) { seek(c.from) }
    }
    func shortenPauses(_ pauses: [Pause]) {
        if pauses.isEmpty { return }
        // From the end backwards, so earlier times stay true.
        let ops = pauses.reversed().map { op("remove", [("from", .int($0.from)), ("to", .int($0.to))]) }
        edit(op("many", [("label", .str("Shortened \(pauses.count) pauses")), ("ops", .arr(ops))]))
    }
    func cutSlips(_ slips: [Slip]) {
        if slips.isEmpty { return }
        let ops = slips.reversed().map { op("remove", [("from", .int($0.from)), ("to", .int($0.to))]) }
        edit(op("many", [("label", .str("Cut \(slips.count) slips of the tongue")), ("ops", .arr(ops))]))
    }
    func fixWord(_ key: String, _ text: String) {
        edit(op("captions", [("fix", .object(["word": .str(key), "text": text.isEmpty ? .null : .str(text)]))]))
    }
    func layer(_ l: String, db: Double? = nil, mute: Bool? = nil) {
        var f: [(String, JSON)] = [("layer", .str(l))]
        if let db { f.append(("db", .num(db.rounded()))) }
        if let mute { f.append(("mute", .bool(mute))) }
        edit(op("layer", f))
    }
    func toggleSolo(_ l: String) { solo = solo == l ? nil : l; Task { await refresh() } }
    func addPoint(_ l: String, db: Double) { edit(op("point", [("layer", .str(l)), ("at", .int(frame)), ("db", .num(db))])) }
    func removePoint(_ id: String) { edit(op("point", [("id", .str(id)), ("remove", .bool(true))])) }
    func duck(_ on: Bool, db: Double) { edit(op("duck", [("on", .bool(on)), ("db", .num(db))])) }
    func musicRuns(_ on: Bool) { edit(op("musicRuns", [("on", .bool(on))])) }
    public func addText(_ text: String, style: String) {
        edit(op("text", [("at", .int(frame)), ("text", .str(text)), ("style", .str(style)), ("dur", .int(Int(fps * 3)))]))
    }
    func changeText(_ id: String, _ fields: [(String, JSON)]) { edit(op("text", [("id", .str(id))] + fields)) }
    public func captions(on: Bool? = nil, style: String? = nil) {
        var f: [(String, JSON)] = []
        if let on { f.append(("on", .bool(on))) }
        if let style { f.append(("style", .str(style))) }
        edit(op("captions", f))
    }
    func preview(_ id: String) {
        proposalPreview = proposalPreview == id ? nil : id
        Task { await refresh() }
    }
    func answer(_ id: String, accept: Bool) {
        proposalPreview = nil
        edit(op("answer", [("id", .str(id)), ("accept", .bool(accept))]))
    }

    // MARK: panels and files

    public func openPanel(asVersion: Bool = false) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = !asVersion
        panel.canChooseDirectories = !asVersion
        panel.allowedContentTypes = asVersion ? [.movie] : [.movie, .folder]
        panel.message = asVersion ? "Choose a newer cut of this video." : "Choose a video."
        if panel.runModal() == .OK { let urls = panel.urls; Task { await open(urls: urls, asVersion: asVersion) } }
    }
    public func saveFrame() {
        guard let item = player.currentItem else { return }
        pause()
        let generator = AVAssetImageGenerator(asset: item.asset)
        generator.videoComposition = item.videoComposition
        generator.appliesPreferredTrackTransform = true
        generator.requestedTimeToleranceBefore = .zero
        generator.requestedTimeToleranceAfter = .zero
        let at = time(frame), name = "\(project?.ref.name ?? "Frame") \(clockText(Double(frame) / fps).replacingOccurrences(of: ":", with: ".")).png"
        Task {
            do {
                let image = try await generator.image(at: at).image
                let panel = NSSavePanel()
                panel.allowedContentTypes = [.png]
                panel.nameFieldStringValue = name
                guard panel.runModal() == .OK, let url = panel.url,
                      let data = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else { return }
                try data.write(to: url)
                say("Frame saved.")
            } catch { say(error.localizedDescription) }
        }
    }
    func startExport(_ kind: ExportKind, markedOnly: Bool) {
        guard let p = project, let e = shown, exportTask == nil else { return }
        let panel = NSSavePanel()
        let ending = kind.ending(exportOptions)
        panel.allowedContentTypes = [UTType(filenameExtension: ending) ?? .mpeg4Movie]
        panel.nameFieldStringValue = "\(p.ref.name)\(kind == .custom || kind == .gif || kind == .sound ? "" : " \(kind.rawValue)").\(ending)"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        export(kind, range: markedOnly ? mark : nil, to: url, edit: e)
    }
    private func export(_ kind: ExportKind, range: Span?, to url: URL, edit e: Edit) {
        exportProgress = 0
        exportResult = nil
        let crop = self.crop, options = exportOptions
        exportTask = Task {
            do {
                await hearVoices(e)
                if e.clean != nil { exportStep = "Cleaning the voice"; try await cleanVoices(e) }
                var path: [Double]?
                if options.fit == .follow, kind == .short || (kind == .custom && options.shape != .film) {
                    exportStep = "Finding the person"
                    path = try await follow(e, from: range?.from ?? 0, to: range?.to ?? e.total) { x in
                        DispatchQueue.main.async { [weak self] in if self?.exportTask != nil { self?.exportProgress = x } }
                    }
                }
                exportStep = "Writing the video"
                let input = buildInput(e)
                exportResult = try await Exporter.run(input, kind: kind, range: range.map { ($0.from, $0.to) }, crop: crop, path: path, options: options, to: url) { x in
                    DispatchQueue.main.async { [weak self] in if self?.exportTask != nil { self?.exportProgress = x } }
                }
            } catch is CancellationError {} catch { say(error.localizedDescription) }
            exportProgress = nil
            exportTask = nil
        }
    }
    /// The same export without a save panel, for tests.
    public func exportForTest(_ kind: ExportKind, to url: URL, range: (Int, Int)? = nil) async -> ExportResult? {
        guard let e = shown else { return nil }
        export(kind, range: range.map { Span(from: $0.0, to: $0.1) }, to: url, edit: e)
        await exportTask?.value
        return exportResult
    }
    func cancelExport() { exportTask?.cancel() }
    func toggleFullScreen() {
        theatre.toggle()
        if let w = NSApp?.keyWindow ?? NSApp?.mainWindow, w.styleMask.contains(.fullScreen) != theatre { w.toggleFullScreen(nil) }
    }
    func escape() {
        if sheet != nil { sheet = nil }
        else if composing { composing = false; NSApp?.keyWindow?.makeFirstResponder(nil) }
        else if checking { toggleCheck() }
        else if compare != nil { toggleCompare() }
        else if theatre { toggleFullScreen() }
        else if mark != nil || markIn != nil || markOut != nil { clearMark() }
        else { selectedClip = nil; selectedOverlay = nil; selectedNote = nil; tool = nil; loop = nil; drawTick += 1 }
    }
}

func clockText(_ seconds: Double) -> String {
    let s = seconds.isFinite ? Int(min(1e9, max(0, seconds))) : 0
    return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%02d:%02d", s / 60, s % 60)
}
