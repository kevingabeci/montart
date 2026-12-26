// Everything read from the video files themselves: facts, frames, waveforms, shot cuts and words.
import AVFoundation
import AppKit
import CryptoKit
import MontartCore
import Speech

public struct VersionMedia: Identifiable {
    public var id: String
    public var label: String
    public var url: URL
    public var fps: Double
    public var frames: Int
    public var size: CGSize
    public var duration: Double
    public var stems: [String: URL] = [:]
    public var timeline: URL?
    public var hasSound = true
    /// How the stored picture is turned to stand upright, and its stored size.
    public var upright = CGAffineTransform.identity
    /// Added media only: the picture itself, when this is a still. The video at `url` is then a short film of it.
    public var picture: URL?
    /// Its length counted at the film's frame rate.
    public func frames(at rate: Double) -> Int { abs(rate - fps) < 0.01 ? frames : max(1, Int((Double(frames) / fps * rate).rounded())) }
    /// Its music was already made lower under the voice.
    var ducked = false
    var info: SourceInfo { SourceInfo(fps: fps, frames: frames) }

    public static func load(id: String, label: String, url: URL) async throws -> VersionMedia {
        let asset = try movieAsset(url)
        guard let v = try await asset.loadTracks(withMediaType: .video).first else { throw EditError("that file holds no picture Montart can read") }
        let (natural, transform, rate) = try await v.load(.naturalSize, .preferredTransform, .nominalFrameRate)
        let duration = try await v.load(.timeRange).duration.seconds
        let size = natural.applying(transform)
        let (fps, frames) = try mediaFacts(rate: Double(rate), duration: duration, width: size.width, height: size.height)
        let sound = !(try await asset.loadTracks(withMediaType: .audio)).isEmpty
        return VersionMedia(id: id, label: label, url: url, fps: fps, frames: frames,
                            size: CGSize(width: abs(size.width), height: abs(size.height)), duration: duration, hasSound: sound, upright: transform)
    }
}

/// The only way a video is opened. Local files only, and a file may not pull in other files.
func movieAsset(_ url: URL) throws -> AVURLAsset {
    guard url.isFileURL else { throw EditError("Montart only opens videos that are on this Mac") }
    var options: [String: Any] = [AVURLAssetPreferPreciseDurationAndTimingKey: true,
                                  AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue]
    if url.pathExtension.isEmpty { options[AVURLAssetOverrideMIMETypeKey] = "video/mp4" }
    return AVURLAsset(url: url, options: options)
}

enum Cache {
    static let dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Montart")
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    static func file(_ source: URL, _ kind: String) -> URL {
        let a = try? FileManager.default.attributesOfItem(atPath: source.path)
        let key = "\(source.path)|\(a?[.size] ?? 0)|\((a?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)"
        let hash = SHA256.hash(data: Data(key.utf8)).prefix(12).map { String(format: "%02x", $0) }.joined()
        return dir.appendingPathComponent("\(hash).\(kind)")
    }
}

public enum Analysis {
    /// Loudest sample of each hundredth of a second, 0 to 1.
    public static func peaks(_ url: URL) async -> [Float] {
        let cache = Cache.file(url, "peaks")
        if let d = try? Data(contentsOf: cache), !d.isEmpty { return d.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) } }
        guard let asset = try? movieAsset(url), let track = try? await asset.loadTracks(withMediaType: .audio).first, let reader = try? AVAssetReader(asset: asset) else { return [] }
        let out = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 8000, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false])
        reader.add(out)
        guard reader.startReading() else { return [] }
        var peaks: [Float] = [], top: Float = 0, n = 0
        while let buffer = out.copyNextSampleBuffer() {
            if Task.isCancelled { reader.cancelReading(); return [] }
            for s in floats(buffer) {
                top = max(top, abs(s)); n += 1
                if n == 80 { peaks.append(min(1, top)); top = 0; n = 0 }
            }
        }
        if reader.status == .completed { try? peaks.withUnsafeBytes { Data($0) }.write(to: cache) }
        return peaks
    }

    static func floats(_ buffer: CMSampleBuffer) -> [Float] {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { return [] }
        let bytes = CMBlockBufferGetDataLength(block)
        if bytes < 4 { return [] }
        var out = [Float](repeating: 0, count: bytes / 4)
        out.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: $0.count, destination: $0.baseAddress!) }
        return out
    }

    /// Times in seconds where the picture changes all at once.
    public static func cuts(_ url: URL) async -> [Double] {
        let cache = Cache.file(url, "cuts")
        if let d = try? Data(contentsOf: cache), let j = try? JSON.parse(d), let a = j.array { return a.compactMap(\.double) }
        guard let asset = try? movieAsset(url), let track = try? await asset.loadTracks(withMediaType: .video).first, let reader = try? AVAssetReader(asset: asset) else { return [] }
        let out = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: 48, kCVPixelBufferHeightKey as String: 27])
        out.alwaysCopiesSampleData = false
        reader.add(out)
        guard reader.startReading() else { return [] }
        var cuts: [Double] = [], last: [UInt8] = [], usual = 4.0
        while let buffer = out.copyNextSampleBuffer() {
            if Task.isCancelled { reader.cancelReading(); return [] }
            guard let px = CMSampleBufferGetImageBuffer(buffer) else { continue }
            CVPixelBufferLockBaseAddress(px, .readOnly)
            defer { CVPixelBufferUnlockBaseAddress(px, .readOnly) }
            guard let base = CVPixelBufferGetBaseAddress(px)?.assumingMemoryBound(to: UInt8.self) else { continue }
            let w = CVPixelBufferGetWidth(px), h = CVPixelBufferGetHeight(px), row = CVPixelBufferGetBytesPerRow(px)
            var now: [UInt8] = []
            now.reserveCapacity(w * h)
            for y in 0..<h {
                for x in 0..<w {
                    let p: UnsafeMutablePointer<UInt8> = base + (y * row + x * 4)
                    let blue = Int(p[0]), green = Int(p[1]), red = Int(p[2])
                    let luma: Int = (blue + 5 * green + 2 * red) / 8
                    now.append(UInt8(luma))
                }
            }
            if now.count == last.count {
                let diff = Double(zip(now, last).reduce(0) { $0 + abs(Int($1.0) - Int($1.1)) }) / Double(now.count)
                let t = CMSampleBufferGetPresentationTimeStamp(buffer).seconds
                if diff > 22, diff > usual * 3, t - (cuts.last ?? -1) > 0.5 { cuts.append(t) }
                usual = usual * 0.9 + min(diff, 40) * 0.1
            }
            last = now
        }
        if reader.status == .completed { try? JSON.arr(cuts.map { .num($0) }).data().write(to: cache) }
        return cuts
    }

    /// Words with times, recognised on this Mac only. Nothing is sent anywhere.
    public static func words(_ url: URL, duration: Double, progress: @escaping @MainActor (Double) -> Void) async throws -> [Word] {
        let status = await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
        guard status == .authorized else { throw EditError("speech recognition is off for Montart; allow it in System Settings, Privacy and Security") }
        guard let recognizer = SFSpeechRecognizer(), recognizer.supportsOnDeviceRecognition else {
            throw EditError("this Mac cannot recognise speech in your language without a server, so Montart does not do it")
        }
        let asset = try movieAsset(url)
        var words: [Word] = [], from = 0.0
        while from < duration {
            try Task.checkCancellation()
            let len = min(50, duration - from)
            let part = FileManager.default.temporaryDirectory.appendingPathComponent("speech-\(UUID()).m4a")
            defer { try? FileManager.default.removeItem(at: part) }
            guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw EditError("that file has no sound to read") }
            export.outputURL = part
            export.outputFileType = .m4a
            export.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 48000), duration: CMTime(seconds: len, preferredTimescale: 48000))
            await export.export()
            guard export.status == .completed else { throw export.error ?? EditError("that file has no sound to read") }
            let request = SFSpeechURLRecognitionRequest(url: part)
            request.requiresOnDeviceRecognition = true
            request.shouldReportPartialResults = false
            request.addsPunctuation = true
            let found: [Word] = try await withCheckedThrowingContinuation { c in
                var done = false
                recognizer.recognitionTask(with: request) { result, error in
                    if done { return }
                    if let result, result.isFinal {
                        done = true
                        c.resume(returning: result.bestTranscription.segments.map { Word(s: $0.timestamp, e: $0.timestamp + $0.duration, t: $0.substring) })
                    } else if let error {
                        done = true
                        // A silent stretch ends in "no speech": that is an empty answer, not a failure.
                        if (error as NSError).code == 1110 { c.resume(returning: []) } else { c.resume(throwing: error) }
                    }
                }
            }
            words += found.map { Word(s: $0.s + from, e: $0.e + from, t: $0.t) }
            from += len
            await progress(min(1, from / duration))
        }
        return words
    }
}

/// Small frames for the timeline, the note list and the project list.
public final class Thumbs {
    private let cache = NSCache<NSString, CGImage>()
    private var makers: [URL: AVAssetImageGenerator] = [:]
    private var waiting = Set<NSString>()
    public var changed: () -> Void = {}
    public init() { cache.countLimit = 600 }

    private func maker(_ url: URL) -> AVAssetImageGenerator? {
        if let m = makers[url] { return m }
        guard let asset = try? movieAsset(url) else { return nil }
        let m = AVAssetImageGenerator(asset: asset)
        m.appliesPreferredTrackTransform = true
        m.maximumSize = CGSize(width: 320, height: 320)
        makers[url] = m
        return m
    }
    private func key(_ url: URL, _ t: Double) -> NSString { "\(url.path)@\((t * 10).rounded() / 10)" as NSString }

    /// The frame if it is ready; otherwise asks for it and calls `changed` when it arrives.
    public func image(_ url: URL, _ t: Double) -> CGImage? {
        let k = key(url, t)
        if let i = cache.object(forKey: k) { return i }
        if waiting.contains(k) || waiting.count > 40 { return nil }
        waiting.insert(k)
        maker(url)?.generateCGImageAsynchronously(for: CMTime(seconds: max(0, t), preferredTimescale: 600)) { [weak self] image, _, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                self.waiting.remove(k)
                if let image { self.cache.setObject(image, forKey: k); self.changed() }
            }
        }
        return nil
    }
    /// Loads at once; used when drawing off screen.
    public func prime(_ url: URL, _ t: Double) async {
        if let i = try? await maker(url)?.image(at: CMTime(seconds: max(0, t), preferredTimescale: 600)).image { cache.setObject(i, forKey: key(url, t)) }
    }
}
