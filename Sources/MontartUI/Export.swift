// Export with AVFoundation: reads the built film and writes H.264 and AAC, loudness set to -14 LUFS.
import AVFoundation
import ImageIO
import MontartCore
import UniformTypeIdentifiers

public enum ExportKind: String, CaseIterable, Identifiable {
    case youtube = "YouTube", short = "Short", draft = "Draft", custom = "Custom", gif = "GIF", sound = "Sound Only"
    public var id: String { rawValue }
    public var blurb: String {
        switch self {
        case .youtube: return "Full size, high quality."
        case .short: return "Tall 1080 by 1920, at most 3 minutes."
        case .draft: return "720p, quick and small."
        case .custom: return "Your own shape, size and format."
        case .gif: return "A small moving picture without sound, at most 30 seconds."
        case .sound: return "Only what is heard, as M4A."
        }
    }
    func ending(_ o: ExportOptions) -> String { self == .gif ? "gif" : self == .sound ? "m4a" : self == .custom && o.codec == .prores ? "mov" : "mp4" }
}

/// What the person may choose beyond the presets.
public struct ExportOptions: Equatable, Sendable {
    public enum Codec: String, CaseIterable, Sendable { case h264 = "H.264", hevc = "HEVC", prores = "ProRes 422" }
    public enum Shape: String, CaseIterable, Sendable {
        case film = "As the Film", wide = "16:9", tall = "9:16", square = "1:1", portrait = "4:5", cinema = "21:9"
        var ratio: Double? { switch self { case .film: return nil; case .wide: return 16.0 / 9; case .tall: return 9.0 / 16; case .square: return 1; case .portrait: return 0.8; case .cinema: return 21.0 / 9 } }
    }
    public enum Fit: String, CaseIterable, Sendable { case follow = "Follow the Person", fixed = "Fixed Place", soft = "Whole Picture" }
    public var shape = Shape.film
    /// The short side in pixels; nil keeps the film's own.
    public var side: Int?
    public var codec = Codec.h264
    public var fit = Fit.fixed
    public init() {}
}

/// Integrated loudness after ITU-R BS.1770, for interleaved stereo at 48 kHz.
struct Loudness {
    private var z = [[Double]](repeating: [0, 0, 0, 0], count: 2)
    private var block = 0.0, n = 0
    private var parts: [Double] = []   // mean square of each 100 ms
    private(set) var peak: Float = 0

    mutating func add(_ samples: [Float]) {
        for (i, s) in samples.enumerated() {
            let c = i & 1
            peak = max(peak, abs(s))
            // Shelf, then high pass.
            let x = Double(s)
            var w = z[c]
            let a: Double = 1.53512485958697 * x + w[0]
            let t0: Double = -2.69169618940638 * x
            w[0] = t0 + 1.69065929318241 * a + w[1]
            let t1: Double = 1.19839281085285 * x
            w[1] = t1 - 0.73248077421585 * a
            let b: Double = a + w[2]
            let t2: Double = -2.0 * a
            w[2] = t2 + 1.99004745483398 * b + w[3]
            w[3] = a - 0.99007225036621 * b
            z[c] = w
            block += b * b
            if c == 1 { n += 1; if n == 4800 { parts.append(block / 4800); block = 0; n = 0 } }
        }
    }
    var integrated: Double? {
        guard parts.count >= 4 else { return nil }
        var blocks: [Double] = []
        for i in 0...(parts.count - 4) {
            let sum: Double = parts[i..<(i + 4)].reduce(0.0, +)
            blocks.append(sum / 4)
        }
        func lufs(_ p: Double) -> Double { -0.691 + 10 * log10(p) }
        let loud = blocks.filter { $0 > 0 && lufs($0) > -70 }
        guard !loud.isEmpty else { return nil }
        let gate = lufs(loud.reduce(0, +) / Double(loud.count)) - 10
        let kept = loud.filter { lufs($0) > gate }
        return kept.isEmpty ? nil : lufs(kept.reduce(0, +) / Double(kept.count))
    }
}

public struct ExportResult: Equatable { public var url: URL; public var loudness: Double?; public var warnings: [String] }

final class Exporter {
    static let pcm: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2,
                                     AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false]

    static func renderSize(_ kind: ExportKind, _ options: ExportOptions = .init(), source: CGSize) -> CGSize {
        func even(_ x: Double) -> Double { (x / 2).rounded() * 2 }
        switch kind {
        case .youtube: return CGSize(width: even(source.width), height: even(source.height))
        case .short: return CGSize(width: 1080, height: 1920)
        case .draft:
            let s = min(1, 720 / source.height)
            return CGSize(width: even(source.width * s), height: even(source.height * s))
        case .custom:
            let ratio = options.shape.ratio ?? source.width / max(1, source.height), side = Double(options.side ?? Int(min(source.width, source.height)))
            return ratio >= 1 ? CGSize(width: min(8192, even(side * ratio)), height: even(side)) : CGSize(width: even(side), height: min(8192, even(side / ratio)))
        case .gif, .sound:
            let s = min(1, 480 / max(source.width, source.height))
            return CGSize(width: max(2, even(source.width * s)), height: max(2, even(source.height * s)))
        }
    }

    private static func picture(_ kind: ExportKind, _ o: ExportOptions, _ size: CGSize, _ fps: Double) -> [String: Any] {
        var s: [String: Any] = [
            AVVideoWidthKey: size.width, AVVideoHeightKey: size.height,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2]]
        let codec = kind == .custom ? o.codec : .h264, pixels = size.width * size.height * fps
        switch codec {
        case .h264:
            s[AVVideoCodecKey] = AVVideoCodecType.h264
            s[AVVideoCompressionPropertiesKey] = [AVVideoAverageBitRateKey: Int(pixels * (kind == .draft ? 0.08 : 0.2)), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]
        case .hevc:
            s[AVVideoCodecKey] = AVVideoCodecType.hevc
            s[AVVideoCompressionPropertiesKey] = [AVVideoAverageBitRateKey: Int(pixels * 0.12)]
        case .prores: s[AVVideoCodecKey] = AVVideoCodecType.proRes422
        }
        return s
    }

    static func run(_ input: BuildInput, kind: ExportKind, range: (from: Int, to: Int)?, crop: Double, path: [Double]? = nil, options: ExportOptions = .init(), to destination: URL,
                    progress: @escaping @Sendable (Double) -> Void) async throws -> ExportResult {
        var input = input
        let e = input.edit
        guard let base = input.base else { throw EditError("the video for this edit is missing") }
        let from = range?.from ?? 0, to = range?.to ?? e.total
        if kind == .short && Double(to - from) / e.fps > 180.05 { throw EditError("a Short can be at most 3 minutes; mark a stretch with I and O first") }
        if kind == .gif && Double(to - from) / e.fps > 30.05 { throw EditError("a GIF can be at most 30 seconds; mark a stretch with I and O first") }
        let size = renderSize(kind, options, source: base.size)
        input.renderSize = size
        let reshaped = kind == .short || (kind == .custom && abs(size.width / size.height - base.size.width / base.size.height) > 0.01)
        input.crop = reshaped && options.fit != .soft ? crop : nil
        input.path = reshaped && options.fit == .follow ? path : nil
        input.soft = reshaped && options.fit == .soft
        input.muted = []
        let built = try await Builder.build(input)
        let time = CMTimeRange(start: frameTime(from, fps: e.fps), duration: frameTime(to - from, fps: e.fps))
        let audioTracks = try await built.asset.loadTracks(withMediaType: .audio)
        let videoTracks = try await built.asset.loadTracks(withMediaType: .video)
        var warnings: [String] = []
        if kind == .gif { return try await gif(built, from: from, to: to, fps: e.fps, size: size, destination, progress) }
        if kind == .sound && audioTracks.isEmpty { throw EditError("this film has no sound") }

        func audioOutput(_ reader: AVAssetReader) -> AVAssetReaderAudioMixOutput {
            let o = AVAssetReaderAudioMixOutput(audioTracks: audioTracks, audioSettings: pcm)
            o.audioMix = built.audio
            o.audioTimePitchAlgorithm = .spectral
            reader.add(o)
            return o
        }

        // First pass: how loud is it.
        var gain: Float = 1 / built.headroom, measured: Double?
        if !audioTracks.isEmpty {
            let reader = try AVAssetReader(asset: built.asset)
            reader.timeRange = time
            let out = audioOutput(reader)
            guard reader.startReading() else { throw reader.error ?? EditError("cannot read the sound") }
            var meter = Loudness()
            while let b = out.copyNextSampleBuffer() { try Task.checkCancellation(); meter.add(Analysis.floats(b).map { $0 / built.headroom }) }
            if let l = meter.integrated { gain *= Float(pow(10, (-14 - l) / 20)); measured = -14 }
            else { warnings.append("The sound is too quiet or too short to set its loudness.") }
        }

        let temp = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID()).\(kind.ending(options))")
        defer { try? FileManager.default.removeItem(at: temp) }
        let reader = try AVAssetReader(asset: built.asset)
        reader.timeRange = time
        let writer = try AVAssetWriter(outputURL: temp, fileType: kind == .sound ? .m4a : kind.ending(options) == "mov" ? .mov : .mp4)
        writer.shouldOptimizeForNetworkUse = true

        let withPicture = kind != .sound
        let videoOut = AVAssetReaderVideoCompositionOutput(videoTracks: videoTracks, videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        videoOut.videoComposition = built.video
        if withPicture { reader.add(videoOut) }
        let videoIn = AVAssetWriterInput(mediaType: .video, outputSettings: picture(kind, options, size, e.fps))
        videoIn.expectsMediaDataInRealTime = false
        if withPicture { writer.add(videoIn) }

        var audioOut: AVAssetReaderAudioMixOutput?, audioIn: AVAssetWriterInput?
        if !audioTracks.isEmpty {
            audioOut = audioOutput(reader)
            let a = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: kind == .draft ? 128_000 : 320_000])
            a.expectsMediaDataInRealTime = false
            writer.add(a)
            audioIn = a
        }
        guard reader.startReading() else { throw reader.error ?? EditError("cannot read the film") }
        guard writer.startWriting() else { throw writer.error ?? EditError("cannot write the file") }
        writer.startSession(atSourceTime: time.start)

        let ceiling = Float(pow(10, -1.0 / 20))
        func pump(_ input: AVAssetWriterInput, _ next: @escaping () -> CMSampleBuffer?) async {
            await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                let queue = DispatchQueue(label: "montart.export", qos: .utility)
                var finished = false
                input.requestMediaDataWhenReady(on: queue) {
                    while !finished && input.isReadyForMoreMediaData {
                        let more = autoreleasepool { () -> Bool in
                            guard !Task.isCancelled, let b = next() else { return false }
                            return input.append(b)
                        }
                        if !more { finished = true; input.markAsFinished(); done.resume() }
                    }
                }
            }
        }
        let cancelled = Flag()
        await withTaskCancellationHandler {
            await withTaskGroup(of: Void.self) { group in
                if withPicture { group.addTask {
                    await pump(videoIn) {
                        guard !cancelled.on, let b = videoOut.copyNextSampleBuffer() else { return nil }
                        progress(max(0, min(1, (CMSampleBufferGetPresentationTimeStamp(b) - time.start).seconds / time.duration.seconds)))
                        return b
                    }
                } }
                if let audioIn, let audioOut {
                    group.addTask {
                        await pump(audioIn) {
                            guard !cancelled.on, let b = audioOut.copyNextSampleBuffer() else { return nil }
                            scale(b, gain: gain, ceiling: ceiling)
                            if !withPicture { progress(max(0, min(1, (CMSampleBufferGetPresentationTimeStamp(b) - time.start).seconds / time.duration.seconds))) }
                            return b
                        }
                    }
                }
            }
        } onCancel: { cancelled.on = true }
        if cancelled.on || Task.isCancelled { reader.cancelReading(); writer.cancelWriting(); throw CancellationError() }
        if reader.status == .failed { writer.cancelWriting(); throw reader.error ?? EditError("reading the film failed") }
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? EditError("writing the file failed") }
        if FileManager.default.fileExists(atPath: destination.path) {
            _ = try FileManager.default.replaceItemAt(destination, withItemAt: temp)
        } else {
            try FileManager.default.moveItem(at: temp, to: destination)
        }
        return ExportResult(url: destination, loudness: measured, warnings: warnings)
    }

    private static func gif(_ built: Built, from: Int, to: Int, fps: Double, size: CGSize, _ destination: URL, _ progress: @escaping @Sendable (Double) -> Void) async throws -> ExportResult {
        let g = AVAssetImageGenerator(asset: built.asset)
        g.videoComposition = built.video
        g.maximumSize = size
        g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
        // Every second, third or fourth frame, near fifteen a second: a GIF counts its times in hundredths.
        let step = max(1, Int((fps / 15).rounded())), frames = Array(stride(from: from, to: to, by: step))
        let temp = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID()).gif")
        defer { try? FileManager.default.removeItem(at: temp) }
        guard let out = CGImageDestinationCreateWithURL(temp as CFURL, UTType.gif.identifier as CFString, frames.count, nil) else { throw EditError("cannot write the file") }
        CGImageDestinationSetProperties(out, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary)
        for (i, f) in frames.enumerated() {
            try Task.checkCancellation()
            let image = try await g.image(at: frameTime(f, fps: fps)).image
            let until = Double((i + 1) * step) / fps * 100, since = Double(i * step) / fps * 100
            CGImageDestinationAddImage(out, image, [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFUnclampedDelayTime: (until.rounded() - since.rounded()) / 100]] as CFDictionary)
            progress(Double(i + 1) / Double(frames.count))
        }
        guard CGImageDestinationFinalize(out) else { throw EditError("writing the file failed") }
        if FileManager.default.fileExists(atPath: destination.path) { _ = try FileManager.default.replaceItemAt(destination, withItemAt: temp) } else { try FileManager.default.moveItem(at: temp, to: destination) }
        return ExportResult(url: destination, loudness: nil, warnings: [])
    }

    /// Applies the loudness gain in place and bends peaks so none pass the ceiling.
    static func scale(_ buffer: CMSampleBuffer, gain: Float, ceiling: Float) {
        guard let block = CMSampleBufferGetDataBuffer(buffer) else { return }
        var length = 0, pointer: UnsafeMutablePointer<CChar>?
        guard CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: nil, totalLengthOut: &length, dataPointerOut: &pointer) == noErr, let pointer else { return }
        let knee = ceiling * 0.8
        pointer.withMemoryRebound(to: Float.self, capacity: length / 4) { p in
            for i in 0..<(length / 4) {
                let v = p[i] * gain, a = abs(v)
                p[i] = a <= knee ? v : (v < 0 ? -1 : 1) * (knee + (ceiling - knee) * tanh((a - knee) / (ceiling - knee)))
            }
        }
    }
}

final class Flag: @unchecked Sendable { var on = false }
