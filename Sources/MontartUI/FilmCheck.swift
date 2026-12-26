// The checks before an export: cut-off and overlapping text, empty pictures, cuts inside words, sounds in each other's way.
import AVFoundation
import MontartCore
import Vision

public struct Problem: Equatable, Identifiable {
    public var id: String { "\(from)-\(text)" }
    public var from: Int
    public var to: Int
    public var text: String
}

enum FilmCheck {
    /// Everything that can be told from the edit list alone.
    static func words(_ e: Edit, words: [String: [Word]], size: CGSize) -> [Problem] {
        var out: [Problem] = []
        struct Box { var name: String; var from: Int; var to: Int; var rect: CGRect }
        func box(_ text: String, x: Double, y: Double, share: Double, weight: Int, boxed: Bool, from: Int, to: Int) -> Box {
            let l = Overlay.laid(text, share: share, weight: weight, boxed: boxed, in: size)
            var r = CGRect(x: x * size.width - l.size.width / 2, y: y * size.height - l.size.height / 2, width: l.size.width, height: l.size.height)
            if boxed { r = r.insetBy(dx: -l.font * 0.4, dy: -l.font * 0.2) }
            return Box(name: String(text.prefix(40)), from: from, to: to, rect: r)
        }
        let texts: [Box] = e.texts.compactMap { t in
            guard let at = e.anchorAt(clip: t.clip, f: t.f) else { return nil }
            let l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS["title"]!
            return box(t.text, x: t.x, y: t.y, share: l.size * (t.size ?? 1), weight: l.weight, boxed: l.boxed, from: at, to: min(e.total, at + t.dur))
        }
        let cues: [Box] = e.captionCues(words).compactMap { c in
            CAPTION_LOOKS[e.captions.style].map { box(e.captions.caps ?? $0.caps ? c.text.uppercased() : c.text, x: 0.5, y: e.captionPlace.y, share: e.captionPlace.share, weight: $0.weight, boxed: $0.boxed, from: c.at, to: c.end) }
        }
        let safe = CGRect(origin: .zero, size: size).insetBy(dx: size.width * 0.015, dy: size.height * 0.015)
        for b in texts + cues where !safe.contains(b.rect) { out.append(Problem(from: b.from, to: b.to, text: "The text \"\(b.name)\" runs off the picture or touches its edge.")) }
        for (i, a) in texts.enumerated() {
            for b in Array(texts[(i + 1)...]) + cues where a.from < b.to && b.from < a.to && a.rect.intersects(b.rect) {
                out.append(Problem(from: max(a.from, b.from), to: min(a.to, b.to), text: "\"\(a.name)\" and \"\(b.name)\" lie over each other."))
            }
        }
        // A cut that lands inside a spoken word.
        let placed = e.placed
        for p in placed {
            let list = words[p.clip.src] ?? []
            let before = p.index > 0 ? placed[p.index - 1].clip : nil, after = p.index + 1 < placed.count ? placed[p.index + 1].clip : nil
            func inside(_ f: Int) -> Word? { list.first { $0.s * e.fps + 2 < Double(f) && $0.e * e.fps - 2 > Double(f) } }
            if p.index > 0, before.map({ $0.src != p.clip.src || $0.out != p.clip.inF }) ?? false, let w = inside(p.clip.inF) {
                out.append(Problem(from: p.at, to: p.at + 1, text: "The cut here starts in the middle of the word \"\(w.t)\"."))
            }
            if let after, after.src != p.clip.src || after.inF != p.clip.out, let w = inside(p.clip.out) {
                out.append(Problem(from: p.end - 1, to: p.end, text: "The cut here chops the end of the word \"\(w.t)\"."))
            }
            if p.end - p.at < Int(e.fps / 8), placed.count > 1 {
                out.append(Problem(from: p.at, to: p.end, text: "This piece lasts only \(p.end - p.at) frames, so it flashes by."))
            }
        }
        return out
    }

    /// Voice, music and effects against each other. `peaks` has a hundred values a second, by "v1/voice".
    static func sound(_ e: Edit, layers: [String], peaks: [String: [Float]], added: [String: [Float]] = [:], ducked: Bool = false) -> [Problem] {
        var out: [Problem] = []
        // `added` has the same values for each sound file laid over the film.
        let laid = e.sounds.compactMap { s in e.anchorAt(clip: s.clip, f: s.f).map { (s, $0) } }
        func over(_ kind: String, _ f: Int) -> Double {
            if layers.count > 1, e.layers[kind]?.mute == true { return 0 }
            let more = layers.count > 1 ? e.layers[kind]?.db ?? 0 : 0
            return laid.reduce(0) { top, x in
                guard x.0.kind == kind, f >= x.1, f < x.1 + x.0.dur, let p = added[x.0.file] else { return top }
                let i = Int(Double(f - x.1) / e.fps * 100)
                return i < p.count ? max(top, Double(p[i...min(p.count - 1, i + 9)].max()!) * pow(10, (x.0.db + more) / 20)) : top
            }
        }
        let step = max(1, Int(e.fps / 10)), points = Dictionary(uniqueKeysWithValues: LAYERS.map { ($0, e.points(of: $0)) })
        var hard: [Int] = [], loud: [Int] = [], silent: [Int] = []
        // Speech rises and falls all the time, so music is weighed against the voice over a second and a half.
        var spoken: [Double] = [], played: [Double] = [], frames: [Int] = []
        for f in stride(from: 0, to: e.total, by: step) {
            guard let s = e.toSource(Double(f)) else { continue }
            let i = Int(s.f / e.fps * 100)
            func level(_ l: String) -> Double {
                guard let p = peaks["\(s.src)/\(l)"], i >= 0, i < p.count else { return 0 }
                let db = e.gain(l, at: Double(f), points: points[l])
                return db.isFinite ? Double(p[i...min(p.count - 1, i + 9)].max()!) * pow(10, db / 20) : 0
            }
            let voice = max(level("voice"), over("voice", f)), speaking = voice > 0.05
            var music = level("music"), laidMusic = over("music", f)
            if speaking, let d = e.duck { music *= pow(10, e.duckDb(d, ducked: ducked) / 20); laidMusic *= pow(10, d.db / 20) }
            music = max(music, laidMusic)
            frames.append(f); spoken.append(voice); played.append(music)
            if speaking && max(level("fx"), over("fx", f)) > voice * 1.4 { loud.append(f) }
            if layers.allSatisfy({ level($0) < 0.003 }), SOUND_KINDS.allSatisfy({ over($0, f) < 0.003 }) { silent.append(f) }
        }
        for i in frames.indices where spoken[i] > 0.05 {
            let around = max(0, i - 7)...min(frames.count - 1, i + 7)
            func power(_ v: [Double]) -> Double { (around.reduce(0) { $0 + v[$1] * v[$1] } / Double(around.count)).squareRoot() }
            if power(played) > power(spoken) * 0.6 { hard.append(frames[i]) }
        }
        func stretches(_ list: [Int], gap: Double, least: Double, _ text: String) {
            for (a, b) in joined(list, gap: Int(gap * e.fps)) where Double(b - a + step) >= least * e.fps { out.append(Problem(from: a, to: min(e.total, b + step), text: text)) }
        }
        stretches(hard, gap: 2, least: 1.5, "The music is nearly as loud as the voice.")
        stretches(loud, gap: 0.3, least: 0.3, "A sound effect covers the voice.")
        stretches(silent, gap: 0, least: 2, "There is no sound at all here.")
        return out
    }

    /// Looks at the finished picture: every frame for emptiness, two a second for words that touch the edge.
    static func picture(_ input: BuildInput, progress: @escaping @Sendable (Double) -> Void) async throws -> [Problem] {
        let e = input.edit
        guard let base = input.base else { return [] }
        var small = input
        small.renderSize = CGSize(width: 960, height: max(2, (960 * base.size.height / base.size.width / 2).rounded() * 2))
        let built = try await Builder.build(small)
        let reader = try AVAssetReader(asset: built.asset)
        let out = AVAssetReaderVideoCompositionOutput(videoTracks: try await built.asset.loadTracks(withMediaType: .video),
                                                      videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
        out.videoComposition = built.video
        out.alwaysCopiesSampleData = false
        reader.add(out)
        guard reader.startReading() else { throw reader.error ?? EditError("cannot read the film") }
        return try await Task.detached(priority: .utility) {
            var empty: [Int] = [], edge: [Int] = [], said: [Int: String] = [:], nextLook = 0, told = 0
            while let buffer = out.copyNextSampleBuffer() {
                if Task.isCancelled { reader.cancelReading(); throw CancellationError() }
                try autoreleasepool {
                    guard let px = CMSampleBufferGetImageBuffer(buffer) else { return }
                    let f = Int((CMSampleBufferGetPresentationTimeStamp(buffer).seconds * e.fps + 0.5).rounded(.down))
                    if flat(px) { empty.append(f) }
                    if f >= nextLook {
                        nextLook = f + max(1, Int(e.fps / 2))
                        let ask = VNRecognizeTextRequest()
                        ask.recognitionLevel = .fast
                        ask.minimumTextHeight = 0.025
                        try VNImageRequestHandler(cvPixelBuffer: px).perform([ask])
                        for r in ask.results ?? [] {
                            guard let t = r.topCandidates(1).first, t.confidence > 0.45, t.string.count > 2 else { continue }
                            let b = r.boundingBox
                            if b.minX < 0.006 || b.maxX > 0.994 || b.minY < 0.006 || b.maxY > 0.994 { if edge.last != f { edge.append(f) }; said[f] = t.string }
                        }
                    }
                    if f - told > 30 { told = f; progress(min(1, Double(f) / Double(max(1, e.total)))) }
                }
            }
            if reader.status == .failed { throw reader.error ?? EditError("reading the film failed") }
            // Words that only pass the edge while the picture moves are fine; words that stay there are not.
            var found: [Problem] = []
            for (a, b) in joined(edge, gap: Int(e.fps * 0.6)) where Double(b - a) >= e.fps {
                found.append(Problem(from: a, to: b + 1, text: "Words in the picture touch the edge: \"\((said[a] ?? "").prefix(40))\"."))
            }
            for (a, b) in joined(empty, gap: 1) where b - a >= 1 {
                // A fade that was asked for is not a fault.
                let asked = e.placed.contains { p in
                    (p.clip.enter.map { ["black", "white"].contains($0.type) && a >= p.at - 1 && b <= p.at + $0.dur } ?? false)
                        || (p.clip.leave.map { ["black", "white"].contains($0.type) && b <= p.end + 1 && a >= p.end - $0.dur } ?? false)
                }
                if !asked { found.append(Problem(from: a, to: b + 1, text: "The picture is empty for \(b - a + 1) frames.")) }
            }
            return found
        }.value
    }

    private static func flat(_ px: CVPixelBuffer) -> Bool {
        CVPixelBufferLockBaseAddress(px, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(px, .readOnly) }
        guard let base = CVPixelBufferGetBaseAddressOfPlane(px, 0)?.assumingMemoryBound(to: UInt8.self) else { return false }
        let w = CVPixelBufferGetWidthOfPlane(px, 0), h = CVPixelBufferGetHeightOfPlane(px, 0), row = CVPixelBufferGetBytesPerRowOfPlane(px, 0)
        var lo: UInt8 = 255, hi: UInt8 = 0
        for y in stride(from: 2, to: h - 2, by: 6) { for x in stride(from: 2, to: w - 2, by: 6) {
            let v = base[y * row + x]
            lo = min(lo, v); hi = max(hi, v)
            if hi - lo > 10 { return false }
        } }
        return true
    }
    static func joined(_ list: [Int], gap: Int) -> [(Int, Int)] {
        guard let first = list.first else { return [] }
        let step = max(1, zip(list, list.dropFirst()).map { $1 - $0 }.min() ?? 1)
        var out = [(first, first)]
        for f in list.dropFirst() { if f - out[out.count - 1].1 <= max(step, gap) { out[out.count - 1].1 = f } else { out.append((f, f)) } }
        return out
    }
}

extension Model {
    /// All the checks on the film as it is edited now.
    public func checkFilm() async throws -> [Problem] {
        guard let p = project, let e = shown else { throw EditError("open a video first") }
        let id = p.ref.id
        filmCheck = 0
        defer { filmCheck = nil }
        var heard = peaks
        for src in Set(e.clips.map(\.src)) {
            guard let m = media[src] else { continue }
            for l in Builder.layers(of: m) where heard["\(src)/\(l)"] == nil { heard["\(src)/\(l)"] = await Analysis.peaks(m.stems[l] ?? m.url) }
        }
        let size = media[e.base]?.size ?? CGSize(width: 1920, height: 1080)
        var added: [String: [Float]] = [:], found = FilmCheck.words(e, words: words, size: size)
        for s in e.sounds where added[s.file] == nil {
            guard let at = e.anchorAt(clip: s.clip, f: s.f) else { continue }
            let url = shelf.url(s.file)
            if FileManager.default.fileExists(atPath: url.path) { added[s.file] = await Analysis.peaks(url) }
            else { found.append(Problem(from: at, to: min(e.total, at + s.dur), text: "The sound \"\(s.name.prefix(40))\" is missing from this Mac, so nothing is heard here.")) }
        }
        found += FilmCheck.sound(e, layers: layers, peaks: heard, added: added, ducked: media[e.base]?.ducked ?? false)
        found += try await FilmCheck.picture(buildInput(e)) { x in Task { @MainActor [weak self] in if self?.filmCheck != nil { self?.filmCheck = x } } }
        found.sort { $0.from < $1.from }
        if project?.ref.id == id { problems = found; checkedRev = state?.edit.rev }
        return found
    }
}
