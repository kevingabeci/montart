// Finds where to look: follows the faces of a wide film, so that a tall or square one keeps them in view.
import AVFoundation
import CoreImage
import MontartCore
import Vision

enum Reframe {
    /// What was seen at one frame: the middle of what matters, 0 left to 1 right, and how sure that is.
    struct Glance: Equatable { var f: Int; var x: Double; var sure: Double }

    /// One centre for every frame from `from` to `to`. Within a shot the picture stands still when it can, and glides when
    /// the person walks; at a cut it jumps, because the film does too. `shots` are the frames where a shot begins.
    static func path(_ seen: [Glance], shots: [Int], from: Int, to: Int, fps: Double) -> [Double] {
        guard to > from else { return [] }
        var out = [Double](repeating: 0.5, count: to - from), last = 0.5
        let edges = ([from] + shots.filter { $0 > from && $0 < to } + [to]).sorted()
        for (a, b) in zip(edges, edges.dropFirst()) where b > a {
            let here = seen.filter { $0.f >= a && $0.f < b }
            // Something sure, such as a face, counts alone; a guess only when there is nothing better.
            let sure = here.filter { $0.sure >= 0.5 }, use = sure.count * 4 >= here.count && !sure.isEmpty ? sure : here
            if use.isEmpty { for f in a..<b { out[f - from] = last }; continue }
            let xs = use.map(\.x).sorted(), middle = xs[xs.count / 2]
            let low = xs[Int(Double(xs.count - 1) * 0.1)], high = xs[Int(Double(xs.count - 1) * 0.9)]
            if high - low < 0.14 || use.count < 3 { for f in a..<b { out[f - from] = middle }; last = middle; continue }
            // A walk: joined up, then smoothed over about a second, both ways so it neither lags nor leads.
            var line = [Double](repeating: 0, count: b - a), k = 0
            for i in 0..<(b - a) {
                let f = a + i
                while k + 1 < use.count && use[k + 1].f <= f { k += 1 }
                if f <= use[0].f { line[i] = use[0].x }
                else if k + 1 < use.count { let p = use[k], q = use[k + 1]; line[i] = p.x + (q.x - p.x) * Double(f - p.f) / Double(max(1, q.f - p.f)) }
                else { line[i] = use[use.count - 1].x }
            }
            let pull = 1 - exp(-1 / (0.45 * fps))
            for _ in 0..<2 {
                var v = line[0]
                for i in line.indices { v += (line[i] - v) * pull; line[i] = v }
                v = line[line.count - 1]
                for i in line.indices.reversed() { v += (line[i] - v) * pull; line[i] = v }
            }
            for i in line.indices { out[a - from + i] = line[i] }
            last = line[line.count - 1]
        }
        return out
    }

    /// Looks at the film about five times a second. Everything happens on this Mac.
    static func look(_ input: BuildInput, from: Int, to: Int, progress: @escaping @Sendable (Double) -> Void) async throws -> [Glance] {
        guard let base = input.base else { return [] }
        let e = input.edit
        var small = input
        small.crop = nil; small.path = nil; small.soft = false
        // The words must not count as something to look at.
        small.edit.texts = []; small.edit.captions.on = false
        let k = min(1, 640 / max(base.size.width, base.size.height))
        small.renderSize = CGSize(width: max(2, (base.size.width * k / 2).rounded() * 2), height: max(2, (base.size.height * k / 2).rounded() * 2))
        let built = try await Builder.build(small), g = AVAssetImageGenerator(asset: built.asset)
        g.videoComposition = built.video
        let step = max(1, Int(e.fps / 5)), near = frameTime(max(1, step / 3), fps: e.fps)
        g.requestedTimeToleranceBefore = near; g.requestedTimeToleranceAfter = near
        var out: [Glance] = [], last: Double?
        for f in stride(from: from, to: to, by: step) {
            try Task.checkCancellation()
            guard let image = try? await g.image(at: frameTime(f, fps: e.fps)).image else { continue }
            if let seen = glance(image, near: last) { out.append(Glance(f: f, x: seen.x, sure: seen.sure)); last = seen.sure >= 0.5 ? seen.x : last }
            progress(Double(f - from) / Double(max(1, to - from)))
        }
        return out
    }

    /// The faces, weighed by size and by how near they are to the one followed so far; else what the eye goes to first.
    static func glance(_ image: CGImage, near: Double?) -> (x: Double, sure: Double)? {
        let faces = VNDetectFaceRectanglesRequest(), bodies = VNDetectHumanRectanglesRequest(), eye = VNGenerateAttentionBasedSaliencyImageRequest()
        bodies.upperBodyOnly = true
        let handler = VNImageRequestHandler(cgImage: image)
        try? handler.perform([faces])
        func pick(_ boxes: [CGRect]) -> Double? {
            boxes.max { score($0) < score($1) }.map { Double($0.midX) }
        }
        func score(_ r: CGRect) -> Double { Double(r.width * r.height).squareRoot() * (near.map { 1.4 - min(1, abs(Double(r.midX) - $0) * 2) } ?? 1) }
        if let x = pick((faces.results ?? []).filter { $0.confidence > 0.5 && $0.boundingBox.width > 0.02 }.map(\.boundingBox)) { return (x, 1) }
        try? handler.perform([bodies])
        if let x = pick((bodies.results ?? []).filter { $0.confidence > 0.5 }.map(\.boundingBox)) { return (x, 0.7) }
        try? handler.perform([eye])
        if let r = (eye.results?.first as? VNSaliencyImageObservation)?.salientObjects?.max(by: { $0.confidence < $1.confidence }) { return (Double(r.boundingBox.midX), 0.3) }
        return nil
    }
}

extension Model {
    /// Every frame of the film where the picture changes at once: the edit's own cuts and those inside the videos.
    func shots(_ e: Edit) async -> [Int] {
        var out = Set(e.placed.map(\.at))
        for src in Set(e.clips.map(\.src)) {
            guard let m = media[src], m.picture == nil else { continue }
            for t in await Analysis.cuts(m.url) { for f in e.toEdited(src, (t * e.fps).rounded()) { out.insert(f) } }
        }
        for v in e.overlays where v.kind == "media" && v.w >= 0.9 { if let at = e.anchorAt(clip: v.clip, f: v.f) { out.insert(at); out.insert(at + v.dur) } }
        return out.sorted()
    }
    /// Where to look at each frame of a stretch, for the whole film's length.
    func follow(_ e: Edit, from: Int, to: Int, progress: @escaping @Sendable (Double) -> Void = { _ in }) async throws -> [Double] {
        let seen = try await Reframe.look(buildInput(e), from: from, to: to, progress: progress)
        let part = Reframe.path(seen, shots: await shots(e), from: from, to: to, fps: e.fps)
        return [Double](repeating: part.first ?? 0.5, count: from) + part
    }
}
