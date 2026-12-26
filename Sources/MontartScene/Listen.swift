// How loud a sound is over time, so that a picture can move with it.
import Accelerate
import AVFoundation
import MontartCore

enum Listen {
    static func samples(_ url: URL) throws -> [Float] {
        let asset = AVURLAsset(url: url, options: [AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
        final class Box: @unchecked Sendable { var t: AVAssetTrack? }
        let box = Box(), done = DispatchSemaphore(value: 0)
        Task.detached { box.t = try? await asset.loadTracks(withMediaType: .audio).first; done.signal() }
        done.wait()
        guard let t = box.t else { throw EditError("\(url.lastPathComponent.prefix(80)) has no sound") }
        let r = try AVAssetReader(asset: asset)
        let o = AVAssetReaderTrackOutput(track: t, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVNumberOfChannelsKey: 1, AVSampleRateKey: 24000])
        r.add(o)
        guard r.startReading() else { throw r.error ?? EditError("that sound cannot be read") }
        var out: [Float] = []
        while let b = o.copyNextSampleBuffer(), let d = CMSampleBufferGetDataBuffer(b), out.count < 24000 * 3600 {
            let n = CMBlockBufferGetDataLength(d) / 4, from = out.count
            out.append(contentsOf: repeatElement(0, count: n))
            out.withUnsafeMutableBytes { _ = CMBlockBufferCopyDataBytes(d, atOffset: 0, dataLength: n * 4, destination: $0.baseAddress! + from * 4) }
        }
        return out
    }
    /// Sixty values a second, 0 to 1, quick to rise and slower to fall.
    static func levels(_ a: JSON, _ things: Things) throws -> [Double] {
        let s = try samples(try things.file(a.words("src"))), n = 1024, half = n / 2, step = 400, band = a.words("band", "all")
        guard ["all", "low", "mid", "high"].contains(band) else { throw EditError("listen: the bands are all, low, mid and high") }
        guard let f = vDSP.FFT(log2n: 10, radix: .radix2, ofType: DSPSplitComplex.self) else { return [] }
        let hz = 24000.0 / Double(n), window = vDSP.window(ofType: Float.self, usingSequence: .hanningDenormalized, count: n, isHalfWindow: false)
        let bins: Range<Int> = band == "low" ? 1..<Int(160 / hz) : band == "mid" ? Int(300 / hz)..<Int(2500 / hz) : band == "high" ? Int(5000 / hz)..<half : 1..<half
        var out: [Double] = [], re = [Float](repeating: 0, count: half), im = re, power = re
        for c in stride(from: 0, to: s.count, by: step) {
            var piece = [Float](repeating: 0, count: n)
            let from = c - half
            for i in max(0, -from)..<max(max(0, -from), min(n, s.count - from)) { piece[i] = s[from + i] }
            vDSP.multiply(piece, window, result: &piece)
            re.withUnsafeMutableBufferPointer { r in im.withUnsafeMutableBufferPointer { m in
                var z = DSPSplitComplex(realp: r.baseAddress!, imagp: m.baseAddress!)
                piece.withUnsafeBytes { vDSP_ctoz($0.bindMemory(to: DSPComplex.self).baseAddress!, 2, &z, 1, vDSP_Length(half)) }
                f.forward(input: z, output: &z)
                vDSP.squareMagnitudes(z, result: &power)
            } }
            out.append(sqrt(Double(vDSP.sum(power[bins]))))
        }
        // Against its own loud moments, not the one loudest.
        let top = out.sorted()[max(0, Int(Double(out.count) * 0.98) - 1)], fall = a.number("fall", 0.18, 0.01...5)
        if top <= 1e-6 { return out.map { _ in 0 } }
        var held = 0.0
        return out.map { v in held = max(min(1, v / top), held * exp(-1 / 60 / fall)); return held }
    }
}
