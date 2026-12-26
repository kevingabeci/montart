// The Studio: films written as a script. The person or Montazhier writes, Montart draws, plays, checks and makes it,
// as a film of its own or as a piece for the film that is open. The work itself is done by MontartScene, in another process.
import AVFoundation
import AppKit
import CryptoKit
import MontartCore
import MontartScene
import SwiftUI
import UniformTypeIdentifiers

/// A script and all that belongs to it, kept in Montart's own folder. A film made from it carries the same id.
struct ScriptDraft: Identifiable, Equatable {
    var id = UUID().uuidString
    var name = "Untitled"
    var script = ""
    var given = JSON.obj([])
    /// Without a background, to lie over another film.
    var clear = false
    var files: [String: String] = [:]
    /// The film it is a piece of, and the media made from it there.
    var home: String?
    var media: String?
    var past: [String] = []

    var json: JSON {
        var o = JSON.object(["schema": .int(1), "name": .str(name), "script": .str(script), "given": given, "clear": .bool(clear),
                             "files": .obj(files.sorted { $0.key < $1.key }.map { .init($0.key, .str($0.value)) }), "past": .arr(past.map { .str($0) })])
        if let home { o["home"] = .str(home) }
        if let media { o["media"] = .str(media) }
        return o
    }
    init() {}
    init?(id: String, _ j: JSON) {
        guard UUID(uuidString: id) != nil, let s = j["script"]?.string else { return nil }
        self.id = id; script = s; name = String(j.words("name", "Untitled").prefix(80)); given = j["given"] ?? .obj([]); clear = j.flag("clear")
        files = Dictionary((j["files"]?.pairs ?? []).prefix(200).compactMap { p in p.v.string.map { (p.k, $0) } }, uniquingKeysWith: { $1 })
        home = j["home"]?.string; media = j["media"]?.string; past = (j["past"]?.array ?? []).compactMap(\.string).suffix(30)
    }
}

extension Library {
    private var scripts: URL { root.appendingPathComponent("Scripts") }
    func script(_ id: String) -> ScriptDraft? {
        guard UUID(uuidString: id) != nil, let d = try? readSmall(scripts.appendingPathComponent("\(id).json")), let j = try? JSON.parse(d) else { return nil }
        return ScriptDraft(id: id, j)
    }
    func save(_ d: ScriptDraft) throws { try writeAtomic(d.json.data(), to: scripts.appendingPathComponent("\(d.id).json")) }
    /// The newest first. `home` picks those that belong to one film; nil those that stand alone.
    func scripts(home: String?) -> [ScriptDraft] {
        let files = (try? FileManager.default.contentsOfDirectory(at: scripts, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        func date(_ u: URL) -> Date { (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
        return files.filter { $0.pathExtension == "json" }.sorted { date($0) > date($1) }.prefix(200).compactMap { script($0.deletingPathExtension().lastPathComponent) }
            .filter { $0.home == home && !$0.script.isEmpty }
    }
    func sceneURL(_ d: ScriptDraft) throws -> URL {
        let dir = root.appendingPathComponent("Films/\(d.id)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var n = 1
        let kinds = ["mp4", "mov"]
        while kinds.contains(where: { FileManager.default.fileExists(atPath: dir.appendingPathComponent("v\(n).\($0)").path) }) { n += 1 }
        return dir.appendingPathComponent("v\(n).\(d.clear ? "mov" : "mp4")")
    }
}

@MainActor public final class Studio: ObservableObject {
    @Published private(set) var draft: ScriptDraft?
    @Published private(set) var facts: JSON?
    /// What is wrong with the script as it stands, in its own words.
    @Published private(set) var trouble: String?
    @Published private(set) var picture: CGImage?
    @Published var time = 0.0
    @Published private(set) var playing = false
    @Published private(set) var progress: Double?
    @Published private(set) var doing = ""
    @Published private(set) var findings: [Finding]?
    @Published private(set) var drawing = false
    @Published private(set) var next: [String] = []

    unowned let model: Model
    private var helper: SceneHelper
    private var opening: Task<Void, Never>?, looking = false, again = false, job: Task<Void, Error>?
    private var player: AVAudioPlayer?, ticker: Timer?, begun = Date(), from = 0.0
    private var heard: String?
    private var posters: Task<Void, Never>?
    /// Tests use another program than the one they run in.
    nonisolated static var program: URL? { Agent.boxed ? nil : Bundle.main.executableURL }

    init(model: Model, program: URL? = Studio.program) { self.model = model; helper = SceneHelper(program: program) }

    var seconds: Double { facts?.number("seconds", 0) ?? 0 }
    var fps: Double { facts?.number("fps", 30) ?? 30 }
    var size: CGSize { CGSize(width: facts?.number("width", 1920) ?? 1920, height: facts?.number("height", 1080) ?? 1080) }
    var busy: Bool { progress != nil }
    /// By short name: the film's own media, then what was given to the script.
    private func names(_ d: ScriptDraft) -> [String: URL] {
        var n = d.files.mapValues { URL(fileURLWithPath: $0) }
        if let home = d.home, model.project?.ref.id == home { for m in model.bin + (model.project?.versions ?? []) { n[m.id] = m.picture ?? m.url } }
        return n
    }

    // MARK: the script

    func open(_ d: ScriptDraft) {
        stop()
        if draft?.id != d.id { picture = nil; facts = nil; time = 0; next = []; findings = nil; heard = nil }
        draft = d
        if d.script.isEmpty { trouble = nil } else { Task { try? await read() } }
    }
    func close() { stop(); job?.cancel(); draft = nil; facts = nil; picture = nil; trouble = nil; findings = nil; Task { [helper] in await helper.stop() } }

    func change(_ body: (inout ScriptDraft) -> Void) {
        guard var d = draft else { return }
        body(&d)
        if d == draft { return }
        draft = d
        do { try model.library.save(d) } catch { model.say(error.localizedDescription) }
    }
    /// A new script. What was there is kept for Undo; typing keeps one step for each pause.
    func write(_ s: String, typing: Bool = false) {
        guard let d = draft, d.script != s else { return }
        change { if !d.script.isEmpty && (!typing || opening == nil) { $0.past = Array(($0.past + [d.script]).suffix(30)) }; $0.script = s }
        next = []
        reread(after: typing ? 0.6 : 0)
    }
    func set(_ name: String, _ v: JSON?) { change { $0.given[name] = v }; reread(after: 0.12) }
    func undo(_ by: Int) {
        guard let d = draft else { return }
        if by < 0, let last = d.past.last { next.append(d.script); change { $0.script = last; $0.past.removeLast() } }
        else if by > 0, let n = next.popLast() { change { $0.past.append(d.script); $0.script = n } } else { return }
        reread(after: 0)
    }
    private func reread(after s: Double) {
        let old = opening
        old?.cancel()
        opening = Task { [weak self] in
            await old?.value
            try? await Task.sleep(for: .seconds(s))
            if Task.isCancelled { return }
            self?.opening = nil
            try? await self?.read()
        }
    }
    /// Hands the script to the engine and shows where it stands. Throws what is wrong with it.
    func read() async throws {
        guard let d = draft else { throw EditError("no script is open") }
        findings = nil; heard = nil
        do {
            let f = try await helper.open(script: d.script, names: names(d), given: d.given)
            guard draft?.id == d.id, draft?.script == d.script else { return }
            facts = f; trouble = nil
            time = min(time, max(0, seconds - 1 / fps))
            look()
        } catch is CancellationError { throw CancellationError() }
        catch { if draft?.script == d.script { trouble = error.localizedDescription }; throw error }
    }

    // MARK: seeing and hearing it

    /// Draws the present moment. While one is being drawn, only the newest wish is kept.
    func look() {
        if looking { again = true; return }
        guard facts != nil else { return }
        looking = true
        Task {
            let t = time
            do {
                let r = try await helper.ask("look", [("t", .num(t)), ("side", .num(playing ? 640 : 1280))], patience: 60)
                if let d = Data(base64Encoded: r.words("jpeg")), let s = CGImageSourceCreateWithData(d as CFData, nil), let i = CGImageSourceCreateImageAtIndex(s, 0, nil) { picture = i }
                if trouble != nil, !playing { trouble = nil }
            } catch is CancellationError {} catch { trouble = error.localizedDescription; stop() }
            looking = false
            if again { again = false; look() }
        }
    }
    func seek(_ t: Double) { time = max(0, min(max(0, seconds - 1 / fps), t)); if playing { stop(); play() } else { look() } }
    func toggle() { playing ? stop() : play() }
    func play() {
        guard facts != nil, !playing else { return }
        if time >= seconds - 1.5 / fps { time = 0 }
        playing = true
        Task {
            if facts?["sounds"]?.intValue ?? 0 > 0, heard != draft?.script {
                doing = "Making the sound"
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("montart-studio-\(ProcessInfo.processInfo.processIdentifier).wav"), script = draft?.script
                if (try? await helper.ask("sound", [("out", .str(url.path))], patience: 180)) != nil { player = try? AVAudioPlayer(contentsOf: url); player?.prepareToPlay(); heard = script }
                doing = ""
            } else if facts?["sounds"]?.intValue ?? 0 == 0 { player = nil }
            guard playing else { return }
            from = time; begun = Date()
            player?.currentTime = time; player?.play()
            ticker?.invalidate()
            ticker = Timer.scheduledTimer(withTimeInterval: 1 / 30, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
        }
    }
    private func tick() {
        guard playing else { return }
        // The sound leads, as it cannot wait.
        let t = player.map { $0.isPlaying ? $0.currentTime : from - begun.timeIntervalSinceNow } ?? from - begun.timeIntervalSinceNow
        if t >= seconds { time = 0; from = 0; begun = Date(); player?.currentTime = 0; player?.play() } else { time = t }
        look()
    }
    func stop() { ticker?.invalidate(); ticker = nil; player?.pause(); if playing { playing = false; look() } }

    func check() async throws -> String {
        try await run("Checking") { [helper] tell in
            let r = try await helper.ask("check", patience: 180, progress: tell)
            await MainActor.run { self.findings = (r["findings"]?.array ?? []).map { Finding(rule: $0.words("rule"), frame: $0["frame"]?.intValue ?? 0, until: $0["until"]?.intValue ?? 0, text: $0.words("text"), serious: $0.flag("serious")) } }
            return r.words("report")
        }
    }
    func sheet(_ times: [Double]?, columns: Int = 4) async throws -> String {
        try await helper.ask("sheet", (times.map { [("times", .arr($0.map { .num($0) }))] } ?? []) + [("columns", .int(columns))], patience: 180).words("jpeg")
    }
    func strip(_ t: Double) async throws -> String { try await helper.ask("strip", [("t", .num(t)), ("frames", .int(6))], patience: 180).words("jpeg") }
    func moment(_ t: Double) async throws -> String { try await helper.ask("look", [("t", .num(t)), ("side", .num(1280))], patience: 90).words("jpeg") }
    func savePicture(to url: URL) async throws { _ = try await helper.ask("picture", [("t", .num(time)), ("out", .str(url.path))], patience: 180) }

    private func run<T>(_ what: String, _ body: @escaping (@escaping (Double) -> Void) async throws -> T) async throws -> T {
        if busy { throw EditError("the Studio is busy; wait for it") }
        stop()
        progress = 0; doing = what
        defer { progress = nil; doing = "" }
        return try await body { x in Task { @MainActor [weak self] in if self?.progress != nil { self?.progress = x } } }
    }
    func cancel() { job?.cancel() }
    /// A small picture of an example, made once and kept. One at a time, in a process of its own.
    func poster(_ name: String, _ script: String) async -> CGImage? {
        let key = SHA256.hash(data: Data(script.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined(), file = Cache.dir.appendingPathComponent("example-\(name)-\(key).jpg")
        func read() -> CGImage? { CGImageSourceCreateWithURL(file as CFURL, nil).flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) } }
        if let i = read() { return i }
        let before = posters
        let t = Task { [program = helper.program] in
            await before?.value
            if Task.isCancelled { return }
            let h = SceneHelper(program: program)
            if let f = try? await h.open(script: script), let r = try? await h.ask("look", [("t", .num(f.number("poster", f.number("seconds", 1) * 0.6))), ("side", .num(480))]), let d = Data(base64Encoded: r.words("jpeg")) { try? d.write(to: file) }
            await h.stop()
        }
        posters = t
        await t.value
        return read()
    }

    // MARK: making it

    /// Makes the film, or the piece for the open film, and puts it there. Gives the media's id when it is a piece.
    @discardableResult func make(place: String = "bin", at: Int? = nil) async throws -> String? {
        var made: String?
        let t = Task { made = try await makeNow(place, at) }
        job = t
        defer { job = nil }
        try await withTaskCancellationHandler { try await t.value } onCancel: { t.cancel() }
        return made
    }
    private func makeNow(_ place: String, _ at: Int?) async throws -> String? {
        try await read()
        guard let d = draft else { throw EditError("no script is open") }
        let url = try model.library.sceneURL(d)
        do {
            _ = try await run("Making the film") { [helper] tell in try await helper.ask("film", [("out", .str(url.path)), ("clear", .bool(d.clear))], patience: 300, progress: tell) }
            try Task.checkCancellation()
        } catch { try? FileManager.default.removeItem(at: url); throw error }
        guard let home = d.home else { try await model.openMade(d, url); return nil }
        guard let p = model.project, p.ref.id == home else { throw EditError("the film this belongs to is not open") }
        let id = try await model.placeMade(d, url, in: p, place: place, at: at)
        change { $0.media = id }
        return id
    }
}

extension Model {
    func newScript(home: String? = nil) { var d = ScriptDraft(); d.home = home; openScript(d) }
    func openScript(_ d: ScriptDraft) {
        pause()
        showStory = false
        if d.home == nil, project?.ref.id != d.id { closeProject(); draftStory = nil; resetStory(); agent.open(film: d.id) }
        studio.open(d)
        showStudio = true
    }
    func leaveStudio() {
        studio.stop()
        showStudio = false
        if project == nil { studio.close(); agent.open(film: nil) }
    }
    func attemptStudio(_ body: @escaping () async throws -> Void) { Task { do { try await body() } catch is CancellationError {} catch { say(error.localizedDescription) } } }

    fileprivate func openMade(_ d: ScriptDraft, _ url: URL) async throws {
        let here = studio.draft?.id == d.id, ref: ProjectRef
        if let old = library.projects.first(where: { $0.id == d.id }) { try library.addVersion(url, to: try DocumentStore(url: library.documentURL(d.id))); ref = old }
        else { ref = try await library.newDocument(video: url, id: d.id, name: d.name); projects = library.projects }
        if !here { say("\(d.name) is ready."); return }
        await select(ref)
        if let last = project?.versions.last {
            if let p = project, state?.edit.isEdited != true { state = try? p.edits.rebase(last.id, sources: p.sources) }
            view(last.id)
        }
        showStudio = false
        tab = .helper
    }
    fileprivate func placeMade(_ d: ScriptDraft, _ url: URL, in p: Project, place: String, at: Int?) async throws -> String {
        // Made again, it takes the place of the one before it wherever that is used, as long as it is not shorter.
        if let id = d.media, let old = bin.first(where: { $0.id == id }) {
            let new = try await VersionMedia.load(id: id, label: d.name, url: url)
            if new.frames(at: fps) >= old.frames(at: fps) {
                try library.replaceMedia(id, with: url, name: d.name, in: p)
                if let i = project?.bin.firstIndex(where: { $0.id == id }) { project?.bin[i] = new }
                peaks["\(id)/voice"] = nil; if new.hasSound { hear(new) }
                await refresh()
                drawTick += 1
                return id
            }
            if uses(id) { say("The new one is shorter, so it was added beside the old one.") }
        }
        var m = try await library.addMedia(url, to: p)
        guard project?.ref.id == p.ref.id else { return m.id }
        m.label = d.name
        try library.renameMedia(m.id, d.name, in: p)
        if !bin.contains(where: { $0.id == m.id }) { project?.bin.append(m) }
        if m.hasSound { hear(m) }
        if place == "insert" { insertMedia(m.id, at: at) } else if place == "over" { layMedia(m.id, at: at) }
        drawTick += 1
        return m.id
    }
}
