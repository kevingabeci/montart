// Voices, music and sound effects from ElevenLabs, through its own command line program and the person's
// own sign-in. Montart never sees a key. Everything made is kept, so the same words are never paid for twice.
import AVFoundation
import Combine
import CryptoKit
import Foundation
import MontartCore

/// Runs another program without a shell and gives back what it wrote.
enum Tool {
    struct Result { var out: Data; var err: String; var code: Int32 }
    static func run(_ path: String, _ args: [String], env: [String: String] = [:], seconds: Double = 60, started: @escaping @Sendable (Process) -> Void = { _ in }) async throws -> Result {
        let p = Process(), out = Pipe(), err = Pipe()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        p.environment = ProcessInfo.processInfo.environment.merging(env) { $1 }
        p.standardInput = FileHandle.nullDevice; p.standardOutput = out; p.standardError = err
        let done: Result = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { c in
                DispatchQueue.global(qos: .userInitiated).async {
                    do { try p.run() } catch { c.resume(throwing: error); return }
                    started(p)
                    let late = DispatchWorkItem { if p.isRunning { p.terminate() } }
                    DispatchQueue.global().asyncAfter(deadline: .now() + seconds, execute: late)
                    // Both pipes are emptied at once, or a full one would hold the program up.
                    let group = DispatchGroup(), box = Box()
                    group.enter()
                    DispatchQueue.global().async { box.data = err.fileHandleForReading.readDataToEndOfFile(); group.leave() }
                    let said = out.fileHandleForReading.readDataToEndOfFile()
                    group.wait(); p.waitUntilExit(); late.cancel()
                    c.resume(returning: Result(out: said, err: String(decoding: box.data.suffix(4000), as: UTF8.self), code: p.terminationStatus))
                }
            }
        } onCancel: { if p.isRunning { p.terminate() } }
        try Task.checkCancellation()
        return done
    }
    private final class Box: @unchecked Sendable { var data = Data() }
}

struct Speaker: Identifiable, Equatable { var id: String; var name: String; var own: Bool }

/// Sounds in Montart's own folder, named after what was asked for.
public final class SoundShelf: @unchecked Sendable {
    let root: URL
    /// Tests put their own maker here, so they never spend anything.
    var maker: (@Sendable (_ kind: String, _ body: JSON) async throws -> (sound: Data, about: JSON?))?
    var ending = "mp3"
    private let lock = NSLock()
    private var spent = 0
    /// How many new sounds were made since the count was last set back.
    var made: Int { lock.withLock { spent } }
    func startCount() { lock.withLock { spent = 0; asked = 0; letters = 0 } }

    /// True inside anything an agent started. What it may spend on one request is limited here, where the credits go,
    /// whichever tool it uses. The person's own buttons are not limited.
    @TaskLocal static var forAgent = false
    static let mostSounds = 40, mostLetters = 4000
    private var asked = 0, letters = 0
    private var making: [String: Task<(file: String, about: JSON?), Error>] = [:]
    static let tooMuch = "that is more ElevenLabs sound than you may make for one request. Ask the person to press the button themselves, or to say go on"
    func allows(sounds: Int, letters more: Int) -> Bool { lock.withLock { asked + sounds <= Self.mostSounds && letters + more <= Self.mostLetters } }

    init(root: URL) { self.root = root }
    func url(_ file: String) -> URL { root.appendingPathComponent(file) }
    static func name(_ data: Data) -> String { SHA256.hash(data: data).prefix(12).map { String(format: "%02x", $0) }.joined() }

    static func find() -> String? {
        ["\(NSHomeDirectory())/.local/bin/elevenlabs", "/opt/homebrew/bin/elevenlabs", "/usr/local/bin/elevenlabs"].first { FileManager.default.isExecutableFile(atPath: $0) }
    }
    static let quiet = ["ELEVENLABS_TELEMETRY": "off"]

    private func key(_ kind: String, _ body: JSON) -> String { Self.name(Data((kind + body.line).utf8)) }
    func has(_ kind: String, _ body: JSON) -> Bool { FileManager.default.fileExists(atPath: url(key(kind, body) + "." + ending).path) }

    private func make(_ kind: String, _ body: JSON) async throws -> (file: String, about: JSON?) {
        let k = key(kind, body), file = k + "." + ending, sound = url(file), notes = url(k + ".json")
        if FileManager.default.fileExists(atPath: sound.path) { return (file, (try? readSmall(notes)).flatMap { try? JSON.parse($0) }) }
        // The request goes on by itself even if the person presses Stop: it is paid for by then, so it is kept for next time.
        let t: Task<(file: String, about: JSON?), Error> = try lock.withLock {
            if let t = making[k] { return t }
            if Self.forAgent {
                let n = kind == "voice" ? body["text"]?.string?.unicodeScalars.count ?? 0 : 0
                if asked + 1 > Self.mostSounds || letters + n > Self.mostLetters { throw EditError(Self.tooMuch) }
                asked += 1; letters += n
            }
            let t = Task.detached { [self] in
                defer { lock.withLock { making[k] = nil } }
                return try await order(kind, body, file, sound, notes)
            }
            making[k] = t
            return t
        }
        let over = AsyncStream<Void> { c in Task.detached { _ = await t.result; c.finish() } }
        for await _ in over {}
        try Task.checkCancellation()
        return try await t.value
    }
    private func order(_ kind: String, _ body: JSON, _ file: String, _ sound: URL, _ notes: URL) async throws -> (file: String, about: JSON?) {
        let got = try await (maker ?? Self.ask)(kind, body)
        if got.sound.count < 200 { throw EditError("ElevenLabs sent back an empty sound") }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        if let about = got.about { try writeAtomic(about.data(), to: notes) }
        try got.sound.write(to: sound, options: .atomic)
        // A sound that cannot be played must not be kept, or it would be used for ever.
        if (try? AVAudioFile(forReading: sound))?.length ?? 0 < 1 { try? FileManager.default.removeItem(at: sound); throw EditError("ElevenLabs sent a sound that cannot be played") }
        lock.withLock { spent += 1 }
        return (file, got.about)
    }

    @Sendable private static func ask(_ kind: String, _ body: JSON) async throws -> (sound: Data, about: JSON?) {
        guard let tool = find() else { throw EditError("ElevenLabs is not set up on this Mac. Open Accounts to connect it, or choose the Mac's voice") }
        var args: [String], body = body
        switch kind {
        case "voice":
            args = ["text-to-speech", "convert_with_timestamps", "--voice-id", body["voice"]?.string ?? "", "--format", "json"]
            body = .obj((body.pairs ?? []).filter { $0.k != "voice" })
        case "music": args = ["music", "compose", "--format", "raw"]
        default: args = ["text-to-sound-effects", "convert", "--format", "raw"]
        }
        let r = try await Tool.run(tool, args + ["--json", body.line], env: quiet, seconds: 240)
        guard r.code == 0 else { throw EditError(trouble(r.err + String(decoding: r.out.prefix(2000), as: UTF8.self))) }
        if kind != "voice" { return (r.out, nil) }
        guard let j = try? JSON.parse(r.out), let text = j["audio_base64"]?.string, let sound = Data(base64Encoded: text) else { throw EditError("ElevenLabs answered in a way Montart does not know") }
        return (sound, j["alignment"])
    }
    static func trouble(_ said: String) -> String {
        let s = said.lowercased()
        if s.contains("quota") || s.contains("credits") { return "there are not enough ElevenLabs credits left for this" }
        if s.contains("401") || s.contains("unauthorized") || s.contains("not logged in") || s.contains("authenticat") { return "ElevenLabs is signed out. Open Accounts to connect it" }
        if s.contains("429") || s.contains("too_many") { return "ElevenLabs is busy. Try again in a minute" }
        if s.contains("voice_not_found") { return "that ElevenLabs voice is gone. Choose another" }
        return "ElevenLabs could not make that sound"
    }

    // MARK: what can be asked for

    static func words(_ text: String, _ voice: String) -> JSON { .object(["voice": .str(voice), "text": .str(text), "model_id": .str("eleven_v4")]) }

    func voice(_ text: String, speaker: String) async throws -> (file: String, words: [Word]) {
        let r = try await make("voice", Self.words(text, speaker))
        return (r.file, r.about.map(Self.timed) ?? [])
    }
    func music(_ prompt: String, seconds: Double) async throws -> String {
        // In steps of ten seconds, so that a film that grows a little keeps its music.
        let whole = min(600, max(10, Int((seconds / 10).rounded(.up)) * 10))
        return try await make("music", .object(["prompt": .str(prompt), "music_length_ms": .int(whole * 1000), "force_instrumental": .bool(true), "model_id": .str("music_v2_5")])).file
    }
    func effect(_ prompt: String, seconds: Double) async throws -> String {
        try await make("fx", Self.effectBody(prompt, seconds)).file
    }
    static func effectBody(_ prompt: String, _ seconds: Double) -> JSON {
        .object(["text": .str(prompt), "duration_seconds": .num(min(30, max(0.5, (seconds * 2).rounded() / 2))), "model_id": .str("eleven_text_to_sound_v3")])
    }
    /// Takes in a sound file the person chose.
    func take(_ from: URL) throws -> String {
        let end = from.pathExtension.lowercased()
        guard ["mp3", "m4a", "wav", "aif", "aiff"].contains(end) else { throw EditError("choose an mp3, m4a, wav or aiff file") }
        let size = (try from.resourceValues(forKeys: [.fileSizeKey])).fileSize ?? 0
        if size > 300_000_000 { throw EditError("that sound file is too big") }
        _ = try AVAudioFile(forReading: from)
        let file = Self.name(try Data(contentsOf: from, options: .mappedIfSafe)) + "." + end
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: url(file).path) { try FileManager.default.copyItem(at: from, to: url(file)) }
        return file
    }

    /// Letters with their times become words. Directions in square brackets are not spoken.
    static func timed(_ j: JSON) -> [Word] {
        let letters = (j["characters"]?.array ?? []).map { $0.string ?? "" }
        let from = (j["character_start_times_seconds"]?.array ?? []).map { $0.double ?? 0 }, to = (j["character_end_times_seconds"]?.array ?? []).map { $0.double ?? 0 }
        guard letters.count == from.count, from.count == to.count else { return [] }
        var out: [Word] = [], now: Word?, aside = false
        for i in letters.indices {
            let l = letters[i]
            if l == "[" { aside = true }
            if aside { if l == "]" { aside = false }; continue }
            if l.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { if let w = now { out.append(w); now = nil }; continue }
            if now == nil { now = Word(s: from[i], e: to[i], t: l) } else { now!.t += l; now!.e = max(now!.e, to[i]) }
        }
        if let now { out.append(now) }
        return out.map { Word(s: $0.s, e: max($0.e, $0.s + 0.03), t: $0.t) }
    }

    /// A sound as 48 kHz stereo.
    static func samples(_ url: URL) throws -> (l: [Float], r: [Float]) {
        let file = try AVAudioFile(forReading: url)
        let to = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 2, interleaved: false)!
        guard let source = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(max(1, file.length))), let c = AVAudioConverter(from: file.processingFormat, to: to) else { throw EditError("that sound cannot be read") }
        try file.read(into: source)
        guard let made = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(Double(source.frameLength) * 48000 / file.processingFormat.sampleRate) + 4096) else { throw EditError("that sound cannot be read") }
        var given = false, wrong: NSError?
        c.convert(to: made, error: &wrong) { _, status in
            if given { status.pointee = .endOfStream; return nil }
            given = true; status.pointee = .haveData; return source
        }
        if let wrong { throw wrong }
        let n = Int(made.frameLength), p = made.floatChannelData!
        return (Array(UnsafeBufferPointer(start: p[0], count: n)), Array(UnsafeBufferPointer(start: p[1], count: n)))
    }
    static func seconds(_ url: URL) -> Double { (try? AVAudioFile(forReading: url)).map { Double($0.length) / $0.processingFormat.sampleRate } ?? 0 }
}

/// Who Montazhier works through, what ElevenLabs is signed in as, and whether other agents may connect.
@MainActor public final class Accounts: ObservableObject {
    typealias Status = Assistant.Status
    let assistants: [Assistant]
    @Published private var chosen: String
    var now: Assistant { assistants.first { $0.id == chosen } ?? assistants[0] }
    var chat: ChatGPT? { assistants.lazy.compactMap { $0 as? ChatGPT }.first }
    var connected: Bool { if case .on = now.status { return true }; return false }
    /// Known to need the person; still looking or not sure does not count.
    var needed: Bool { now.status == .out || now.status == .missing }
    @Published private(set) var eleven = Status.looking
    @Published public private(set) var left: Int?
    @Published private(set) var voices: [Speaker] = []
    @Published private(set) var signing = false      // while a browser is open for ElevenLabs
    var busy: Bool { signing || assistants.contains(where: \.signing) }
    @Published var trouble: String?
    @Published var welcomed: Bool
    /// Whether other agents on this Mac may connect.
    @Published private(set) var outside: Bool
    var door: (Bool) throws -> Void = { _ in }
    var changed: () -> Void = {}
    private var watching: [AnyCancellable] = []
    private let root: URL
    private var process: Process?
    private var round = 0

    init(root: URL) {
        self.root = root
        let j = (try? readSmall(root.appendingPathComponent("accounts.json"))).flatMap { try? JSON.parse($0) }
        assistants = Assistant.all(root)
        chosen = j?["assistant"]?.string ?? ""
        welcomed = j?["welcomed"]?.boolValue ?? false
        outside = j?["outside"]?.boolValue ?? false
        for a in assistants {
            watching.append(a.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() })
            a.changed = { [weak self, weak a] in if let self, a === self.now { self.changed() } }
        }
    }
    func choose(_ id: String) { if now.id == id { return }; chosen = id; save(); changed() }
    private func save() { try? writeAtomic(JSON.object(["schema": .int(1), "assistant": .str(now.id), "welcomed": .bool(welcomed), "outside": .bool(outside)]).data(), to: root.appendingPathComponent("accounts.json")) }
    func seen() { welcomed = true; save() }
    func letIn(_ on: Bool) {
        do { try door(on); outside = on; trouble = nil; save() } catch { trouble = error.localizedDescription }
    }
    /// Called once by the app itself, never by tests or tools, so that only one Montart answers.
    public func start() { if outside { do { try door(true) } catch { outside = false; trouble = error.localizedDescription } } }
    static func command(_ agent: String) -> String { "\(agent) mcp add montart -- '\((Bundle.main.executablePath ?? "Montart").replacingOccurrences(of: "'", with: "'\\''"))' --mcp" }

    public func refresh() async {
        round += 1
        let now = round
        async let e: Void = lookEleven(now)
        let looks = assistants.map { a in Task { await a.refresh() } }
        for l in looks { await l.value }
        await e
    }
    private func lookEleven(_ now: Int) async {
        guard !Agent.boxed, let tool = SoundShelf.find() else { eleven = .missing; return }
        let r = try? await Tool.run(tool, ["user", "subscription", "get", "--format", "json"], env: SoundShelf.quiet, seconds: 20)
        guard now == round else { return }
        guard let r, r.code == 0, let j = try? JSON.parse(r.out), let tier = j["tier"]?.string else {
            // Offline or busy is not signed out.
            let said = r.map { $0.err + String(decoding: $0.out.prefix(2000), as: UTF8.self) } ?? ""
            eleven = said.contains("401") || said.contains("authError") ? .out : .unsure
            left = nil
            return
        }
        eleven = .on(tier.capitalized)
        left = j["character_limit"]?.intValue.map { max(0, $0 - (j["character_count"]?.intValue ?? 0)) }
        if voices.isEmpty, let v = try? await Tool.run(tool, ["voices", "search", "--page-size", "100", "--format", "json"], env: SoundShelf.quiet, seconds: 20), let j = try? JSON.parse(v.out), now == round {
            let all = (j["voices"]?.array ?? []).compactMap { v -> Speaker? in
                guard let id = v["voice_id"]?.string, Story.speaker(id), let name = v["name"]?.string else { return nil }
                return Speaker(id: id, name: String(name.prefix(60)), own: v["is_owner"]?.boolValue == true || v["category"]?.string == "cloned")
            }
            voices = all.filter(\.own) + all.filter { !$0.own }.sorted { $0.name < $1.name }
        }
    }

    func signInEleven() {
        guard let tool = SoundShelf.find() else { return }
        if busy { return }
        voices = []; signing = true; trouble = nil; attempt += 1
        let mine = attempt
        Task {
            let r = try? await Tool.run(tool, ["auth", "login"], env: SoundShelf.quiet, seconds: 300) { p in DispatchQueue.main.async { MainActor.assumeIsolated { if mine == self.attempt, self.signing { self.process = p } else { p.terminate() } } } }
            if mine != attempt { return }
            let stopped = !signing
            signing = false; process = nil
            if r?.code != 0, !stopped { trouble = "The sign-in did not finish. Try again." }
            await refresh()
        }
    }
    private var attempt = 0
    public func cancel() {
        for a in assistants { a.cancel() }
        if signing { signing = false; process?.terminate() }
    }
}

extension Story {
    /// How many sounds a film of these cards still has to buy, at most.
    func sounds(_ shelf: SoundShelf) -> Int {
        let lines = !voice || speaker == "mac" ? 0 : Set(cards.map(\.say).filter { !StoryRender.blank($0) && !shelf.has("voice", SoundShelf.words($0, speaker)) }).count
        return lines + (effects ? Set(cards.flatMap(\.sounds).filter { !shelf.has("fx", SoundShelf.effectBody($0.text, $0.seconds)) }.map { "\($0.seconds) \($0.text)" }).count : 0) + (music.isEmpty ? 0 : 1)
    }
    /// Letters that still have to be spoken, each one ElevenLabs credit.
    func letters(_ shelf: SoundShelf) -> Int {
        !voice || speaker == "mac" ? 0 : cards.map(\.say).filter { !$0.isEmpty && !shelf.has("voice", SoundShelf.words($0, speaker)) }.reduce(0) { $0 + $1.unicodeScalars.count }
    }
}
