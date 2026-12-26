// Takes noise and echo off a voice with the sound isolation built into macOS. The original is never changed:
// the clean sound is a file of its own, kept beside Montart's other sounds.
import AVFoundation
import CryptoKit
import MontartCore

public final class Cleaner {
    let folder: URL
    private var busy: [String: Task<URL, Error>] = [:]
    private let lock = NSLock()
    init(root: URL) { folder = root }

    /// Named by the video and the strength, so another video or strength is another file.
    func file(_ source: URL, _ amount: Double) -> URL {
        let a = try? FileManager.default.attributesOfItem(atPath: source.path)
        let key = "\(source.path)|\(a?[.size] ?? 0)|\((a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)|\(Int(amount * 100))|1"
        return folder.appendingPathComponent(SHA256.hash(data: Data(key.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined() + ".caf")
    }
    func ready(_ source: URL, _ amount: Double) -> URL? {
        let f = file(source, amount)
        return FileManager.default.fileExists(atPath: f.path) ? f : nil
    }
    /// Makes the clean sound, or waits for the one being made.
    func clean(_ source: URL, _ amount: Double) async throws -> URL {
        if let f = ready(source, amount) { return f }
        let out = file(source, amount)
        let task: Task<URL, Error> = lock.withLock {
            if let t = busy[out.path] { return t }
            let t = Task.detached(priority: .userInitiated) { try await Self.run(source, amount, to: out); return out }
            busy[out.path] = t
            return t
        }
        defer { lock.withLock { busy[out.path] = nil } }
        return try await task.value
    }

    static func run(_ source: URL, _ amount: Double, to out: URL) async throws {
        try FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
        let temp = out.deletingLastPathComponent().appendingPathComponent("making-\(UUID()).caf")
        defer { try? FileManager.default.removeItem(at: temp) }
        let asset = try movieAsset(source)
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { throw EditError("that video has no sound") }
        let start = try await track.load(.timeRange).start.seconds
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: Exporter.pcm)
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? EditError("cannot read the sound") }

        let format = AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2)!
        let engine = AVAudioEngine(), isolate = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
            componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_AUSoundIsolation, componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
        let eq = AVAudioUnitEQ(numberOfBands: 2)
        eq.bands[0].filterType = .highPass; eq.bands[0].frequency = 75; eq.bands[0].bypass = false
        eq.bands[1].filterType = .parametric; eq.bands[1].frequency = 3500; eq.bands[1].bandwidth = 1.2; eq.bands[1].gain = 1.5; eq.bands[1].bypass = false
        try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096)
        // Sound is handed over exactly as it is asked for, so nothing is lost or doubled at the joins.
        var waiting: [Float] = [], at = 0, ended = false
        let node = AVAudioSourceNode(format: format) { _, _, count, list in
            let n = Int(count), buffers = UnsafeMutableAudioBufferListPointer(list)
            while waiting.count - at < n * 2, !ended {
                if let b = output.copyNextSampleBuffer() {
                    if at > 0 { waiting.removeFirst(at); at = 0 }
                    waiting += Analysis.floats(b)
                } else { ended = true }
            }
            for i in 0..<n {
                for c in 0..<min(2, buffers.count) {
                    let k = at + i * 2 + c
                    buffers[c].mData!.assumingMemoryBound(to: Float.self)[i] = k < waiting.count ? waiting[k] : 0
                }
            }
            at = min(waiting.count, at + n * 2)
            return noErr
        }
        engine.attach(node); engine.attach(isolate); engine.attach(eq)
        engine.connect(node, to: isolate, format: format)
        engine.connect(isolate, to: eq, format: format)
        engine.connect(eq, to: engine.mainMixerNode, format: format)
        let unit = isolate.audioUnit
        AudioUnitSetParameter(unit, AudioUnitParameterID(kAUSoundIsolationParam_WetDryMixPercent), kAudioUnitScope_Global, 0, Float(min(1, max(0, amount)) * 100), 0)
        AudioUnitSetParameter(unit, AudioUnitParameterID(kAUSoundIsolationParam_SoundToIsolate), kAudioUnitScope_Global, 0, Float(kAUSoundIsolationSoundType_Voice), 0)
        try engine.start()
        defer { engine.stop() }

        let total = Int((try await asset.load(.duration).seconds) * 48000), lead = Int(max(0, start) * 48000)
        var skip = Int((isolate.auAudioUnit.latency * 48000).rounded()), wrote = 0
        let made = try AVAudioFile(forWriting: temp, settings: [AVFormatIDKey: kAudioFormatAppleLossless, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitDepthHintKey: 16],
                                   commonFormat: .pcmFormatFloat32, interleaved: false)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 4096) else { throw EditError("no room for the sound") }
        // A sound that starts late in its video starts just as late here.
        var quiet = lead
        while quiet > 0 {
            let n = min(4096, quiet)
            for c in 0..<2 { memset(buffer.floatChannelData![c], 0, n * 4) }
            buffer.frameLength = AVAudioFrameCount(n)
            try made.write(from: buffer); quiet -= n; wrote += n
        }
        while wrote < total {
            try Task.checkCancellation()
            guard try engine.renderOffline(4096, to: buffer) == .success else { throw EditError("the voice could not be cleaned") }
            var n = Int(buffer.frameLength)
            if n == 0 { break }
            if skip > 0 {
                // The effect answers a little late; that is taken off the front so lips and voice stay together.
                let cut = min(skip, n)
                for c in 0..<2 { let p = buffer.floatChannelData![c]; memmove(p, p + cut, (n - cut) * 4) }
                skip -= cut; n -= cut
                if n == 0 { continue }
            }
            n = min(n, total - wrote)
            buffer.frameLength = AVAudioFrameCount(n)
            try made.write(from: buffer)
            wrote += n
        }
        if reader.status == .failed { throw reader.error ?? EditError("cannot read the sound") }
        if FileManager.default.fileExists(atPath: out.path) { return }
        try FileManager.default.moveItem(at: temp, to: out)
    }
}

extension Model {
    /// The voice of each video in the film, by source: what is cleaned.
    func voices(_ e: Edit) -> [(id: String, url: URL)] {
        Set(e.clips.filter { $0.hold == nil }.map(\.src)).sorted().compactMap { s in media[s].flatMap { m in m.hasSound || m.stems["voice"] != nil ? (s, m.stems["voice"] ?? m.url) : nil } }
    }
    func cleanFiles(_ e: Edit) -> [String: URL] {
        guard let a = e.clean else { return [:] }
        return Dictionary(uniqueKeysWithValues: voices(e).compactMap { v in cleaner.ready(v.url, a).map { (v.id, $0) } })
    }
    /// Makes whatever clean voice the film still needs. True if something new was made.
    @discardableResult func cleanVoices(_ e: Edit) async throws -> Bool {
        guard let a = e.clean else { return false }
        let left = voices(e).filter { cleaner.ready($0.url, a) == nil }
        if left.isEmpty { return false }
        cleaning = true
        defer { cleaning = false }
        for v in left { _ = try await cleaner.clean(v.url, a) }
        return true
    }
    func setClean(_ amount: Double?) { edit(.object(["op": .str("clean"), "amount": amount.map { .num($0) } ?? .null])) }
}
