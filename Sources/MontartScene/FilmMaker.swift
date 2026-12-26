// Makes the finished video of a scripted film.
import AVFoundation
import CoreImage
import MontartCore

public enum FilmMaker {
    /// Draws every frame and writes them with the sound. `progress` gives 0 to 1 and says whether to go on.
    /// `clear` keeps what is not drawn see-through, as ProRes 4444, for laying over another film.
    public static func make(_ film: SceneFilm, to url: URL, scale: Double = 1, clear: Bool = false, progress: (Double) -> Bool = { _ in true }) throws {
        let temp = url.deletingLastPathComponent().appendingPathComponent("making-\(UUID().uuidString).\(url.pathExtension)")
        defer { try? FileManager.default.removeItem(at: temp) }
        let first = try film.picture(at: 0, scale: scale), w = Int(first.extent.width), h = Int(first.extent.height)
        let writer = try AVAssetWriter(outputURL: temp, fileType: clear ? .mov : .mp4)
        var set: [String: Any] = [AVVideoCodecKey: clear ? AVVideoCodecType.proRes4444 : AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2]]
        if !clear { set[AVVideoCompressionPropertiesKey] = [AVVideoAverageBitRateKey: max(2_000_000, Int(Double(w * h) * film.fps * 0.25)), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel] }
        let picture = AVAssetWriterInput(mediaType: .video, outputSettings: set)
        let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: clear ? kCVPixelFormatType_64RGBAHalf : kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
            kCVPixelBufferMetalCompatibilityKey as String: true, kCVPixelBufferIOSurfacePropertiesKey as String: [:]])
        writer.add(picture)
        let heard = film.score.isEmpty ? nil : try film.sound()
        let sound = heard.map { _ in AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: Synth.rate, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 256_000]) }
        if let sound { writer.add(sound) }
        guard writer.startWriting() else { throw writer.error ?? EditError("the film cannot be written") }
        writer.startSession(atSourceTime: .zero)
        let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Synth.rate, channels: 2, interleaved: true)!
        var spoken = 0, quiet = false
        /// Hands over as much of the sound, up to a moment, as is wanted now. The writer takes sound and pictures in turn
        /// and holds one back until the other has caught up, so nothing here ever waits for the sound alone.
        func speak(until t: Double) throws {
            guard let heard, let sound, !quiet else { return }
            let end = min(heard.left.count, Int(t * Synth.rate))
            while spoken < end, sound.isReadyForMoreMediaData {
                let n = min(4800, end - spoken), b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n))!
                b.frameLength = AVAudioFrameCount(n)
                let to = b.floatChannelData![0]
                for i in 0..<n { to[i * 2] = heard.left[spoken + i]; to[i * 2 + 1] = heard.right[spoken + i] }
                var out: CMSampleBuffer?
                var time = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: Int32(Synth.rate)), presentationTimeStamp: CMTime(value: Int64(spoken), timescale: Int32(Synth.rate)), decodeTimeStamp: .invalid)
                CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: format.formatDescription, sampleCount: n, sampleTimingEntryCount: 1, sampleTimingArray: &time, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &out)
                CMSampleBufferSetDataBufferFromAudioBufferList(out!, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, bufferList: b.audioBufferList)
                guard sound.append(out!) else { throw writer.error ?? EditError("the sound cannot be written") }
                spoken += n
            }
            // Said at once: until it knows that no more sound comes, it holds the last pictures back for it.
            if spoken == heard.left.count { sound.markAsFinished(); quiet = true }
        }
        func wait(until done: () throws -> Bool) throws {
            let from = Date()
            while try !done() {
                if writer.status == .failed || Date().timeIntervalSince(from) > 60 { throw writer.error ?? EditError("the film cannot be written") }
                usleep(1500)
            }
        }
        do {
            for f in 0..<film.frames {
                try autoreleasepool {
                    try speak(until: Double(f) / film.fps + 1)
                    let image = f == 0 ? first : try film.picture(at: Double(f) / film.fps, scale: scale)
                    var b: CVPixelBuffer?
                    CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &b)
                    guard let b else { throw EditError("there is no room for the picture") }
                    film.write(image, into: b)
                    try wait { try speak(until: Double(f) / film.fps + 3); return picture.isReadyForMoreMediaData }
                    guard pixels.append(b, withPresentationTime: frameTime(f, fps: film.fps)) else { throw writer.error ?? EditError("the picture cannot be written") }
                }
                if !progress(Double(f + 1) / Double(film.frames)) { throw CancellationError() }
            }
            // No more pictures: from here the sound is taken as it comes.
            picture.markAsFinished()
            try wait { try speak(until: 1e9); return quiet || heard == nil }
        } catch { writer.cancelWriting(); throw error }
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        guard writer.status == .completed else { throw writer.error ?? EditError("the film was not finished") }
        if FileManager.default.fileExists(atPath: url.path) { _ = try FileManager.default.replaceItemAt(url, withItemAt: temp) } else { try FileManager.default.moveItem(at: temp, to: url) }
    }
}

func frameTime(_ f: Int, fps: Double) -> CMTime {
    for whole in [24, 30, 48, 60, 120] where abs(fps - Double(whole) * 1000 / 1001) < 0.005 { return CMTime(value: Int64(f) * 1001, timescale: Int32(whole * 1000)) }
    return CMTime(value: Int64((Double(f) * 60000 / fps).rounded()), timescale: 60000)
}
