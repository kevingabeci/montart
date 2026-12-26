// Reads a video for a script, a picture at a time. Going forwards it reads on; going back or far ahead it starts anew there.
import AVFoundation
import CoreImage
import MontartCore

final class Reel {
    private let asset: AVURLAsset, track: AVAssetTrack, turn: CGAffineTransform
    let seconds: Double, step: Double
    private var reader: AVAssetReader?, output: AVAssetReaderTrackOutput?
    private var now: (t: Double, image: CIImage)?, next: (t: Double, image: CIImage)?

    init(_ url: URL) throws {
        asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true, AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue])
        // A script waits for its pictures, so the loading is waited for here.
        final class Box: @unchecked Sendable { var v: (AVAssetTrack, CGAffineTransform, Double, Double)? }
        let box = Box(), done = DispatchSemaphore(value: 0), a = asset
        Task.detached {
            if let t = try? await a.loadTracks(withMediaType: .video).first, let (m, r) = try? await t.load(.preferredTransform, .nominalFrameRate), let d = try? await a.load(.duration).seconds { box.v = (t, m, Double(r), d) }
            done.signal()
        }
        done.wait()
        guard let v = box.v else { throw EditError("\(url.lastPathComponent.prefix(80)) is not a video") }
        (track, turn, step, seconds) = (v.0, v.1, 1 / max(1, v.2), v.3)
    }
    /// The picture being shown at that moment of the video; before its start and after its end, the nearest one.
    func picture(at t: Double) throws -> CIImage? {
        let t = max(0, min(seconds - step * 0.5, t))
        if let now, t < now.t - 1e-4 || t > (next?.t ?? now.t) + 1.5 { reader?.cancelReading(); reader = nil; self.now = nil; next = nil }
        if reader == nil, now == nil { try open(at: t) }
        while let n = next, n.t <= t + 1e-4 { now = n; next = read() }
        return now?.image ?? next?.image
    }
    private func open(at t: Double) throws {
        let r = try AVAssetReader(asset: asset)
        let o = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
        o.alwaysCopiesSampleData = false
        r.add(o)
        r.timeRange = CMTimeRange(start: CMTime(seconds: max(0, t - step * 1.5), preferredTimescale: 60000), duration: .positiveInfinity)
        guard r.startReading() else { throw r.error ?? EditError("that video cannot be read") }
        reader = r; output = o; now = read(); next = read()
    }
    private func read() -> (t: Double, image: CIImage)? {
        while let b = output?.copyNextSampleBuffer() {
            guard let p = CMSampleBufferGetImageBuffer(b) else { continue }
            let raw = CIImage(cvPixelBuffer: p), h = raw.extent.height
            // The turn is written for pictures that count down from the top; these count up.
            let flip = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: h), i = turn.isIdentity ? raw : raw.transformed(by: flip.concatenating(turn).concatenating(CGAffineTransform(scaleX: 1, y: -1)))
            return (CMSampleBufferGetPresentationTimeStamp(b).seconds, i.transformed(by: CGAffineTransform(translationX: -i.extent.minX, y: -i.extent.minY)))
        }
        return nil
    }
}
