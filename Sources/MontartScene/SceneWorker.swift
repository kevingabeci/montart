// Runs scripts apart from the app, in a program of its own that can be stopped at any moment: a script that never
// ends, or a scene too large for this Mac, takes only that program with it. Both sides speak one line of JSON at a time.
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import MontartCore
import UniformTypeIdentifiers

/// The side that does the work.
public final class SceneWorker {
    private var film: SceneFilm?
    public init() {}

    /// Does one thing. `progress` gives 0 to 1 and says whether to go on.
    public func handle(_ a: JSON, progress: @escaping (Double) -> Bool) throws -> JSON {
        if a.words("do") == "open" {
            film = nil
            let names = Dictionary((a["names"]?.pairs ?? []).compactMap { p in p.v.string.map { (p.k, URL(fileURLWithPath: $0)) } }, uniquingKeysWith: { $1 })
            let given = Dictionary((a["given"]?.pairs ?? []).map { ($0.k, $0.v) }, uniquingKeysWith: { $1 })
            let f = try SceneFilm(script: a.words("script"), folder: a["folder"]?.string.map { URL(fileURLWithPath: $0) }, names: names, given: given)
            film = f
            return .object(["width": .num(f.size.width), "height": .num(f.size.height), "fps": .num(f.fps), "seconds": .num(f.seconds), "frames": .int(f.frames), "tempo": .num(f.tempo), "sounds": .int(f.score.count),
                            "cuts": .arr(f.cuts.map { .num($0) }), "markers": .arr(f.markers.map { .object(["at": .num($0.at), "label": .str($0.label)]) }), "params": f.params])
        }
        guard let f = film else { throw EditError("no script is open") }
        func small(_ side: Double) -> Double { min(1, side / max(f.size.width, f.size.height)) }
        let out = a["out"]?.string.map { URL(fileURLWithPath: $0) }
        func to() throws -> URL { guard let out else { throw EditError("say where to write it") }; return out }
        switch a.words("do") {
        case "look":
            let t = max(0, min(f.seconds - 0.5 / f.fps, a.number("t", 0)))
            // A moment of the film is one of its frames.
            return .object(["jpeg": .str(try f.jpeg(at: (t * f.fps).rounded(.down) / f.fps, scale: small(a.number("side", 960, 64...8192))).base64EncodedString())])
        case "sheet":
            return .object(["jpeg": .str(try jpeg(SceneCheck.sheet(f, times: a["times"]?.array.map { $0.compactMap(\.double) }, columns: Int(a.number("columns", 4, 1...8)), width: Int(a.number("width", 1600, 200...4096)))).base64EncodedString())])
        case "strip":
            return .object(["jpeg": .str(try jpeg(SceneCheck.strip(f, around: a.number("t", 0), frames: Int(a.number("frames", 5, 2...12)))).base64EncodedString())])
        case "check":
            let found = try SceneCheck.run(f, loop: f.loops, progress: progress)
            return .object(["findings": .arr(found.map { .object(["rule": .str($0.rule), "frame": .int($0.frame), "until": .int($0.until), "text": .str($0.text), "serious": .bool($0.serious)]) }), "report": .str(SceneCheck.report(found))])
        case "sound":
            let s = try f.sound()
            try Self.write(s.left, s.right, to: try to())
            return .object(["silent": .bool(!s.left.contains { $0 != 0 } && !s.right.contains { $0 != 0 })])
        case "picture":
            if out?.pathExtension.lowercased() == "exr" { try f.exr(at: a.number("t", 0), to: try to()); return .object([:]) }
            guard let d = CGImageDestinationCreateWithURL(try to() as CFURL, UTType.png.identifier as CFString, 1, nil) else { throw EditError("the picture cannot be written") }
            CGImageDestinationAddImage(d, try f.image(at: a.number("t", 0)), nil)
            guard CGImageDestinationFinalize(d) else { throw EditError("the picture cannot be written") }
            return .object([:])
        case "film":
            try FilmMaker.make(f, to: try to(), scale: a["side"] == nil ? 1 : small(a.number("side", 1920, 64...8192)), clear: a.flag("clear"), progress: progress)
            return .object([:])
        default: throw EditError("the studio does not know how to do that")
        }
    }
    private func jpeg(_ i: CGImage) throws -> Data {
        let d = NSMutableData()
        guard let to = CGImageDestinationCreateWithData(d, UTType.jpeg.identifier as CFString, 1, nil) else { throw EditError("the picture could not be made") }
        CGImageDestinationAddImage(to, i, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        guard CGImageDestinationFinalize(to) else { throw EditError("the picture could not be made") }
        return d as Data
    }
    static func write(_ l: [Float], _ r: [Float], to url: URL) throws {
        let f = AVAudioFormat(standardFormatWithSampleRate: Synth.rate, channels: 2)!, b = AVAudioPCMBuffer(pcmFormat: f, frameCapacity: AVAudioFrameCount(max(1, l.count)))!
        b.frameLength = AVAudioFrameCount(l.count)
        for i in 0..<l.count { b.floatChannelData![0][i] = l[i]; b.floatChannelData![1][i] = r[i] }
        try AVAudioFile(forWriting: url, settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: Synth.rate, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 24, AVLinearPCMIsFloatKey: false]).write(from: b)
    }

    /// `Montart --scene`: does what it is told on its input until that closes, which is also what happens when the app goes away.
    public static func serve() -> Never {
        let box = Box(), out = FileHandle.standardOutput, said = NSLock()
        // Whatever a framework prints must not land between our lines.
        let line = dup(out.fileDescriptor), to = FileHandle(fileDescriptor: line)
        dup2(STDERR_FILENO, STDOUT_FILENO)
        func say(_ j: JSON) { said.lock(); defer { said.unlock() }; try? to.write(contentsOf: j.data(pretty: false).filter { $0 != 10 } + [10]) }
        let work = DispatchQueue(label: "scene", qos: .userInitiated)
        // Read on a thread of its own: the main one has to stay free, because spoken words are delivered there.
        Thread.detachNewThread {
            while let l = readLine(strippingNewline: true) {
            guard let a = try? JSON.parse(Data(l.utf8)), let id = a["id"]?.intValue else { continue }
            work.async {
                autoreleasepool {
                    var last = Date.distantPast
                    do {
                        let r = try box.worker.handle(a) { x in
                            if Date().timeIntervalSince(last) > 0.1 { last = Date(); say(.object(["id": .int(id), "progress": .num(x)])) }
                            return true
                        }
                        say(.object(["id": .int(id), "ok": r]))
                    } catch { say(.object(["id": .int(id), "error": .str((error as? EditError)?.message ?? error.localizedDescription)])) }
                }
            }
            }
            exit(0)
        }
        RunLoop.main.add(Port(), forMode: .default)
        while true { RunLoop.main.run(mode: .default, before: .distantFuture) }
    }
    private final class Box: @unchecked Sendable { let worker = SceneWorker() }
}

/// The app's side. One for each script being worked on.
public actor SceneHelper {
    public nonisolated let program: URL?
    private var process: Process?, input: FileHandle?
    private var count = 0, rest = Data()
    private struct Wait { let done: CheckedContinuation<JSON, Error>; let progress: (Double) -> Void; var heard: Date; let patience: Double }
    private var waits: [Int: Wait] = [:]
    private var opened: JSON?
    private var inside: SceneWorker?

    /// `program` is Montart itself. Without one the work is done in this process, where it can be left but not stopped.
    public init(program: URL?) { self.program = program }

    @discardableResult public func open(script: String, names: [String: URL] = [:], given: JSON = .obj([])) async throws -> JSON {
        let a = JSON.object(["do": .str("open"), "script": .str(script), "given": given, "names": .obj(names.sorted { $0.key < $1.key }.map { .init($0.key, .str($0.value.path)) })])
        opened = a
        return try await send(a, patience: 90)
    }
    /// `patience` is how long it may go without a sign of life, in seconds.
    public func ask(_ what: String, _ fields: [(String, JSON)] = [], patience: Double = 90, progress: @escaping (Double) -> Void = { _ in }) async throws -> JSON {
        // Stopped or fallen over since: the script is opened again first.
        if program != nil, process?.isRunning != true, let opened { _ = try await send(opened, patience: 90) }
        return try await send(.obj([.init("do", .str(what))] + fields.map { .init($0.0, $0.1) }), patience: patience, progress: progress)
    }
    public func stop() { process?.terminate(); fail(CancellationError()); process = nil; input = nil }

    private func send(_ a: JSON, patience: Double, progress: @escaping (Double) -> Void = { _ in }) async throws -> JSON {
        try Task.checkCancellation()
        if program == nil {
            let w = inside ?? SceneWorker(); inside = w
            return try await Self.here(w, a, progress)
        }
        try start()
        count += 1
        let id = count
        var a = a
        a["id"] = .int(id)
        let line = a.data(pretty: false).filter { $0 != 10 } + [10]
        let watch = Task { [weak self] in while !Task.isCancelled { try? await Task.sleep(for: .seconds(1)); await self?.look(id) } }
        defer { watch.cancel() }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { c in
                waits[id] = Wait(done: c, progress: progress, heard: Date(), patience: patience)
                do { try input?.write(contentsOf: line) } catch { waits[id] = nil; c.resume(throwing: EditError("the studio stopped")) }
            }
        } onCancel: { Task { await self.leave(id) } }
    }
    /// Work in hand cannot be interrupted from outside, so the program doing it goes.
    private func leave(_ id: Int) { if waits[id] != nil { stop() } }
    private static func here(_ w: SceneWorker, _ a: JSON, _ progress: @escaping (Double) -> Void) async throws -> JSON {
        final class Flag: @unchecked Sendable { var off = false }
        struct Load: @unchecked Sendable { let w: SceneWorker, progress: (Double) -> Void }
        let flag = Flag(), load = Load(w: w, progress: progress)
        return try await withTaskCancellationHandler {
            try await Task.detached { try load.w.handle(a) { x in load.progress(x); return !flag.off } }.value
        } onCancel: { flag.off = true }
    }
    private func look(_ id: Int) {
        guard let w = waits[id], Date().timeIntervalSince(w.heard) > w.patience else { return }
        process?.terminate(); process = nil; input = nil
        fail(EditError("The script did not finish. It may be going round for ever, or ask too much of this Mac."))
    }
    private func start() throws {
        if let process, process.isRunning { return }
        let p = Process(), into = Pipe(), out = Pipe()
        p.executableURL = program; p.arguments = ["--scene"]
        p.standardInput = into; p.standardOutput = out; p.standardError = FileHandle.nullDevice
        // It needs nothing this app was started with.
        p.environment = ["HOME": NSHomeDirectory(), "TMPDIR": NSTemporaryDirectory(), "PATH": "/usr/bin:/bin"].merging(ProcessInfo.processInfo.environment.filter { $0.key.hasPrefix("DYLD_") }) { a, _ in a }
        rest = Data()
        // One listener takes the pieces in the order they came; a task for each would mix them up.
        let (pieces, to) = AsyncStream.makeStream(of: Data.self)
        out.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; to.finish() } else { to.yield(d) }
        }
        Task { [weak self, weak p] in
            for await d in pieces { await self?.hear(d, p) }
            await self?.hear(Data(), p)
        }
        try p.run()
        _ = fcntl(into.fileHandleForWriting.fileDescriptor, F_SETNOSIGPIPE, 1)
        process = p; input = into.fileHandleForWriting
    }
    private func hear(_ d: Data, _ from: Process?) {
        guard from === process, process != nil else { return }
        if d.isEmpty { process = nil; input = nil; fail(EditError("The studio stopped. The scene may be too large for this Mac.")); return }
        rest.append(d)
        while let e = rest.firstIndex(of: 10) {
            let line = rest[rest.startIndex..<e]
            rest = Data(rest[(e + 1)...])
            guard let j = try? JSON.parse(Data(line)), let id = j["id"]?.intValue, var w = waits[id] else { continue }
            if let x = j["progress"]?.double { w.heard = Date(); waits[id] = w; w.progress(x); continue }
            waits[id] = nil
            if let r = j["ok"] { w.done.resume(returning: r) } else { w.done.resume(throwing: EditError(j.words("error", "the studio stopped"))) }
        }
    }
    private func fail(_ e: Error) { let all = waits; waits = [:]; for w in all.values { w.done.resume(throwing: e) } }
}
