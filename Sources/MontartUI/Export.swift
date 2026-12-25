// Export with AVFoundation: reads the built film and writes H.264 and AAC, loudness set to -14 LUFS.
import AVFoundation
import MontartCore

public enum ExportKind: String, CaseIterable, Identifiable {
    case youtube = "YouTube", short = "Short", draft = "Draft"
    public var id: String { rawValue }
    public var blurb: String {
        switch self {
        case .youtube: return "Full size, high quality."
        case .short: return "Tall 1080 by 1920, at most 60 seconds."
        case .draft: return "720p, quick and small."
        }
    }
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

    static func renderSize(_ kind: ExportKind, source: CGSize) -> CGSize {
        func even(_ x: Double) -> Double { (x / 2).rounded() * 2 }
        switch kind {
        case .youtube: return CGSize(width: even(source.width), height: even(source.height))
        case .short: return CGSize(width: 1080, height: 1920)
        case .draft:
            let s = min(1, 720 / source.height)
            return CGSize(width: even(source.width * s), height: even(source.height * s))
        }
    }

    static func run(_ input: BuildInput, kind: ExportKind, range: (from: Int, to: Int)?, crop: Double, to destination: URL,
                    progress: @escaping @Sendable (Double) -> Void) async throws -> ExportResult {
        var input = input
        let e = input.edit
        guard let base = input.sources[e.clips[0].src] else { throw EditError("the video for this edit is missing") }
        let from = range?.from ?? 0, to = range?.to ?? e.total
        if kind == .short && Double(to - from) / e.fps > 60.05 { throw EditError("a Short can be at most 60 seconds; mark a stretch with I and O first") }
        let size = renderSize(kind, source: base.size)
        input.renderSize = size
        input.crop = kind == .short ? crop : nil
        input.muted = []
        let built = try await Builder.build(input)
        let time = CMTimeRange(start: frameTime(from, fps: e.fps), duration: frameTime(to - from, fps: e.fps))
        let audioTracks = try await built.asset.loadTracks(withMediaType: .audio)
        let videoTracks = try await built.asset.loadTracks(withMediaType: .video)
        var warnings: [String] = []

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

        let temp = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID()).mp4")
        defer { try? FileManager.default.removeItem(at: temp) }
        let reader = try AVAssetReader(asset: built.asset)
        reader.timeRange = time
        let writer = try AVAssetWriter(outputURL: temp, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true

        let videoOut = AVAssetReaderVideoCompositionOutput(videoTracks: videoTracks, videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        videoOut.videoComposition = built.video
        reader.add(videoOut)
        let rate = Int(size.width * size.height * e.fps * (kind == .draft ? 0.08 : 0.2))
        let videoIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: rate, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]])
        videoIn.expectsMediaDataInRealTime = false
        writer.add(videoIn)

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
                group.addTask {
                    await pump(videoIn) {
                        guard !cancelled.on, let b = videoOut.copyNextSampleBuffer() else { return nil }
                        progress(max(0, min(1, (CMSampleBufferGetPresentationTimeStamp(b) - time.start).seconds / time.duration.seconds)))
                        return b
                    }
                }
                if let audioIn, let audioOut {
                    group.addTask {
                        await pump(audioIn) {
                            guard !cancelled.on, let b = audioOut.copyNextSampleBuffer() else { return nil }
                            scale(b, gain: gain, ceiling: ceiling)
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
