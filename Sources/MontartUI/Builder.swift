// Turns an edit list into what AVFoundation plays and exports, so both show the same film.
import AVFoundation
import AppKit
import CoreImage
import MontartCore

struct Built {
    var asset: AVMutableComposition
    var video: AVMutableVideoComposition?
    var audio: AVMutableAudioMix
    /// The mix is turned down by this much so volume above 0 dB fits; export turns it back up.
    var headroom: Float
}

struct BuildInput {
    var edit: Edit
    var sources: [String: VersionMedia]
    var words: [String: [Word]] = [:]
    var peaks: [String: [Float]] = [:]   // voice sound of each version, for ducking
    var muted: Set<String> = []          // listening only: solo and mute
    var sounds: SoundShelf?              // where added sounds are kept
    var renderSize: CGSize?
    var crop: Double?                    // centre of the tall picture, 0 to 1
    var path: [Double]?                  // the same centre for every frame of the film, when it follows someone
    var soft = false                     // the whole picture stays visible, over a soft copy of itself that fills the rest
    var cleaned: [String: URL] = [:]     // voices without their noise, by source
    /// The version the film is an edit of. It gives the film its shape and its sound layers, whatever comes first.
    var base: VersionMedia? { sources[edit.base] ?? edit.clips.first.flatMap { sources[$0.src] } }
}

extension Edit {
    /// A film Montart made has music that already goes lower under its voice, so the usual 8 dB takes nothing more off it.
    func duckDb(_ d: Duck, ducked: Bool) -> Double { ducked ? min(0, d.db + 8) : d.db }
}

enum Builder {
    static func layers(of m: VersionMedia) -> [String] { m.stems.isEmpty ? ["voice"] : LAYERS.filter { m.stems[$0] != nil } }

    /// Drops the knots a straight line already passes through. The player takes time that grows with the
    /// square of their number: a nine minute film with all its knots took minutes to open.
    static func thin(_ list: [(Double, Double)], within: Double = 0.003) -> [(Double, Double)] {
        guard list.count > 2 else { return list }
        var keep = [Bool](repeating: false, count: list.count)
        keep[0] = true; keep[list.count - 1] = true
        var open = [(0, list.count - 1)]
        while let (a, b) = open.popLast() {
            if b - a < 2 { continue }
            let (x, y) = list[a], width = list[b].0 - x, rise = list[b].1 - y
            var worst = within, at = -1
            for i in (a + 1)..<b {
                let off = abs(list[i].1 - (width > 0 ? y + rise * (list[i].0 - x) / width : y))
                if off > worst { worst = off; at = i }
            }
            if at > 0 { keep[at] = true; open.append((a, at)); open.append((at, b)) }
        }
        return zip(list, keep).filter(\.1).map(\.0)
    }

    static func build(_ input: BuildInput) async throws -> Built {
        let e = input.edit, placed = e.placed, T = e.total
        guard let base = input.base else { throw EditError("the video for this edit is missing") }
        let frame = frameTime(1, fps: e.fps)
        func time(_ f: Int) -> CMTime { frameTime(f, fps: e.fps) }
        let comp = AVMutableComposition()
        guard let video = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw EditError("cannot build the film") }

        var tracks: [String: AVAsset] = [:]
        func asset(_ url: URL) throws -> AVAsset { if let a = tracks[url.path] { return a }; let a = try movieAsset(url); tracks[url.path] = a; return a }

        /// Puts source frames [from, from+count) at edited frame `at`, stretched to `length` frames.
        func insert(_ track: AVMutableCompositionTrack, _ source: AVAsset, _ type: AVMediaType, from: Int, count: Int, at: Int, length: Int) async throws {
            guard let s = try await source.loadTracks(withMediaType: type).first else { return }
            let have = try await s.load(.timeRange)
            var range = CMTimeRange(start: time(from), duration: time(count))
            range = range.intersection(have)
            if range.duration <= .zero { return }
            let start = time(at)
            let end = track.timeRange.duration.isValid ? track.timeRange.end : .zero
            if start > end { track.insertEmptyTimeRange(CMTimeRange(start: end, end: start)) }
            try track.insertTimeRange(range, of: s, at: start)
            if count != length { track.scaleTimeRange(CMTimeRange(start: start, duration: range.duration), toDuration: time(length)) }
        }

        for p in placed {
            guard let m = input.sources[p.clip.src] else { throw EditError("there is no video for \(p.clip.src)") }
            try await insert(video, try asset(m.url), .video, from: p.clip.inF, count: p.clip.out - p.clip.inF, at: p.at, length: p.end - p.at)
        }
        // Where two pictures are joined, the clip before plays on under the next one, on a track of its own.
        var tail: AVMutableCompositionTrack?
        for p in placed.dropFirst() {
            guard let t = p.clip.enter, JOINS.contains(t.type) else { continue }
            let before = placed[p.index - 1].clip, d = Edit.joinLength(p)
            guard let m = input.sources[before.src] else { continue }
            if tail == nil { tail = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) }
            guard let tail else { break }
            let want = max(1, jsRound(Double(d) * before.rate)), have = m.frames(at: e.fps) - before.out
            if before.hold == nil, have >= want { try await insert(tail, try asset(m.url), .video, from: before.out, count: want, at: p.at, length: d) }
            // No film left after the cut: its last picture stands still.
            else { try await insert(tail, try asset(m.url), .video, from: max(0, before.out - 1), count: 1, at: p.at, length: d) }
        }
        // Videos laid over the film. Those that never show at the same time share a track.
        let laid = e.overlays.compactMap { v in e.anchorAt(clip: v.clip, f: v.f).map { (v, $0) } }
        var lanes: [(track: AVMutableCompositionTrack, end: Int)] = [], lane: [String: CMPersistentTrackID] = [:]
        for (v, at) in laid.sorted(by: { $0.1 < $1.1 }) {
            guard v.kind == "media", let src = v.src, let m = input.sources[src], m.picture == nil else { continue }
            let count = min(v.dur, T - at, m.frames(at: e.fps) - v.inF)
            if count < 1 { continue }
            var i = lanes.firstIndex { $0.end <= at }
            if i == nil, let t = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) { lanes.append((t, 0)); i = lanes.count - 1 }
            guard let i else { continue }
            try await insert(lanes[i].track, try asset(m.url), .video, from: v.inF, count: count, at: at, length: count)
            lanes[i].end = at + count
            lane[v.id] = lanes[i].track.trackID
        }

        // Sound: one track per layer, or the film's own sound as the one layer.
        let names = layers(of: base)
        let keepMusic = e.musicRuns && base.stems["music"] != nil
        var soundTracks: [(String, AVMutableCompositionTrack)] = []
        for layer in names {
            guard let track = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            if keepMusic && layer == "music" {
                let first = e.clips.first { $0.src == base.id }
                try await insert(track, try asset(base.stems["music"]!), .audio, from: first?.inF ?? 0, count: T, at: 0, length: T)
            } else {
                for p in placed {
                    guard let m = input.sources[p.clip.src] else { continue }
                    // A clip without layers is heard once, on the voice's track. A held picture is silent.
                    if p.clip.hold != nil { continue }
                    let url = m.stems.isEmpty ? (layer == names[0] ? m.url : nil) : m.stems[layer]
                    guard var url else { continue }
                    if layer == "voice", let clean = input.cleaned[p.clip.src] { url = clean }
                    try await insert(track, try asset(url), .audio, from: p.clip.inF, count: p.clip.out - p.clip.inF, at: p.at, length: p.end - p.at)
                }
            }
            if track.segments.isEmpty { comp.removeTrack(track) } else { soundTracks.append((layer, track)) }
        }

        // How far "under the voice" each frame is, 0 to 1.
        var under: [Double] = []
        if let duck = e.duck, names.contains("music") || e.sounds.contains(where: { $0.kind == "music" }) {
            var near = [Int](repeating: duck.fade, count: T)
            for p in placed {
                let pk = input.peaks[p.clip.src] ?? []
                for f in p.at..<p.end {
                    let t = (Double(p.clip.inF) + Double(f - p.at) * p.clip.rate) / e.fps
                    let i = Int(t * 100)
                    if i >= 0, i < pk.count, pk[i...min(pk.count - 1, i + 4)].max()! > 0.04 { near[f] = 0 }
                }
            }
            for s in e.sounds where s.kind == "voice" {
                if let at = e.anchorAt(clip: s.clip, f: s.f) { for f in at..<min(T, at + s.dur) { near[f] = 0 } }
            }
            for f in 1..<max(1, T) { near[f] = min(near[f], near[f - 1] + 1) }
            for f in stride(from: T - 2, through: 0, by: -1) { near[f] = min(near[f], near[f + 1] + 1) }
            under = near.map { max(0, 1 - Double($0) / Double(duck.fade)) }
        }

        // Volume: knots about twenty a second, with a 10 ms fade on each side of a cut.
        let step = max(1, Int(e.fps / 20))
        var knots: [String: [(Double, Double)]] = [:], loudest = 1.0
        for (layer, _) in soundTracks {
            let pts = e.points(of: layer)
            func amp(_ f: Double) -> Double {
                if input.muted.contains(layer) { return 0 }
                var db = e.gain(layer, at: f, points: pts)
                if layer == "music", !under.isEmpty, let duck = e.duck { db += e.duckDb(duck, ducked: base.ducked) * under[min(T - 1, Int(f))] }
                return db.isFinite ? pow(10, db / 20) : 0
            }
            var list: [(Double, Double)] = []
            let fade = 0.01 * e.fps
            for p in placed {
                let prev = p.index > 0 ? placed[p.index - 1].clip : nil
                let next = p.index < placed.count - 1 ? placed[p.index + 1].clip : nil
                let runs = keepMusic && layer == "music"
                let cutIn = !runs && prev.map { $0.src != p.clip.src || $0.out != p.clip.inF } ?? false
                let cutOut = !runs && next.map { $0.src != p.clip.src || $0.inF != p.clip.out } ?? false
                let a = Double(p.at), b = Double(p.end), edge = min(fade, (b - a) / 2)
                if cutIn { list.append((a, 0)); list.append((a + edge, amp(a + edge))) } else { list.append((a, amp(a))) }
                var f = a + Double(step)
                while f < b - edge { list.append((f, amp(f))); f += Double(step) }
                if cutOut { list.append((b - edge, amp(b - edge))); list.append((b - 0.001, 0)) } else { list.append((b - 0.001, amp(b - 1))) }
            }
            if keepMusic && layer == "music" {
                let start = Double(T) - min(Double(T), 2 * e.fps)
                list = list.map { ($0.0, $0.0 > start ? $0.1 * max(0, (Double(T) - $0.0) / (Double(T) - start)) : $0.1) }
            }
            loudest = max(loudest, list.map(\.1).max() ?? 0)
            knots[layer] = thin(list)
        }
        // Sounds laid over the film, each on a track of its own.
        var added: [(AVMutableCompositionTrack, [(Double, Double)])] = []
        for s in e.sounds {
            guard let at = e.anchorAt(clip: s.clip, f: s.f), let url = input.sounds?.url(s.file), FileManager.default.fileExists(atPath: url.path),
                  let track = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            let source = try asset(url), have = Int((try await source.load(.duration).seconds * e.fps).rounded(.down))
            let count = min(s.dur, T - at, have)
            if count < 1 { comp.removeTrack(track); continue }
            try await insert(track, source, .audio, from: 0, count: count, at: at, length: count)
            if track.segments.isEmpty { comp.removeTrack(track); continue }
            let layer = s.kind, a = Double(at), b = Double(at + count), music = s.kind == "music"
            let quick = 0.005 * e.fps      // always a hair, so that nothing clicks
            let up = min(Double(count) / 2, max(quick, s.fadeIn.map(Double.init) ?? (music ? 0.4 * e.fps : 0.01 * e.fps)))
            let down = min(Double(count) / 2, max(quick, s.fadeOut.map(Double.init) ?? (music ? 1.5 * e.fps : 0.03 * e.fps)))
            // The layer's own mute and volume count here too. A film with one sound has no such layers: there they are for that sound alone.
            let set = base.stems.isEmpty ? nil : e.layers[layer]
            func amp(_ f: Double) -> Double {
                if input.muted.contains(layer) || set?.mute == true { return 0 }
                var db = s.db + (set?.db ?? 0)
                if music, !under.isEmpty, let duck = e.duck { db += duck.db * under[max(0, min(T - 1, Int(f)))] }
                return pow(10, db / 20) * min(1, (f - a) / up) * min(1, (b - f) / down)
            }
            var list = [(a, 0.0)]
            // A long rise or fall is drawn in steps too, so that ducking inside it is heard.
            var g = a + Double(step)
            while g < a + up { list.append((g, amp(g))); g += Double(step) }
            list.append((a + up, amp(a + up)))
            var f = a + up + Double(step)
            while f < b - down { list.append((f, amp(f))); f += Double(step) }
            if b - down > a + up { list.append((b - down, amp(b - down))) }
            g = b - down + Double(step)
            while g < b { list.append((g, amp(g))); g += Double(step) }
            list.append((b, 0))
            loudest = max(loudest, list.map(\.1).max() ?? 0)
            added.append((track, thin(list)))
        }
        for (v, at) in laid {
            // The sound of a video laid over the film.
            guard let db = v.db, let src = v.src, let m = input.sources[src], m.hasSound, !input.muted.contains("fx"),
                  let track = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            let count = min(v.dur, T - at, m.frames(at: e.fps) - v.inF)
            if count < 1 { comp.removeTrack(track); continue }
            try await insert(track, try asset(m.url), .audio, from: v.inF, count: count, at: at, length: count)
            if track.segments.isEmpty { comp.removeTrack(track); continue }
            let a = Double(at), b = Double(at + count), edge = min(Double(count) / 2, 0.05 * e.fps), level = pow(10, db / 20)
            loudest = max(loudest, level)
            added.append((track, [(a, 0), (a + edge, level), (b - edge, level), (b, 0)]))
        }
        let headroom = Float(1 / loudest)
        let mix = AVMutableAudioMix()
        mix.inputParameters = (soundTracks.map { ($0.1, knots[$0.0] ?? []) } + added).map { track, list in
            let p = AVMutableAudioMixInputParameters(track: track)
            p.audioTimePitchAlgorithm = .spectral
            let at = { (f: Double) in CMTime(seconds: f / e.fps, preferredTimescale: 48000) }
            if let first = list.first { p.setVolume(Float(first.1) * headroom, at: .zero) }
            for (a, b) in zip(list, list.dropFirst()) {
                let range = CMTimeRange(start: at(a.0), end: at(b.0))
                if range.duration > .zero { p.setVolumeRamp(fromStartVolume: Float(a.1) * headroom, toEndVolume: Float(b.1) * headroom, timeRange: range) }
            }
            return p
        }

        // Picture: only drawn by us when something has to be laid over it or reframed.
        let shapes = Set(e.clips.compactMap { input.sources[$0.src].map { "\($0.size) \($0.upright)" } })
        let needs = input.crop != nil || input.path != nil || input.soft || input.renderSize != nil || !e.texts.isEmpty || !e.overlays.isEmpty || e.captions.on
            || e.clips.contains { $0.zoom != nil || $0.hasEffects } || shapes.count > 1
        video.preferredTransform = base.upright
        var vc: AVMutableVideoComposition?
        if needs {
            let size = input.renderSize ?? base.size
            let painter = Painter(input, placed: placed, laid: laid, size: size, main: video.trackID, tail: tail?.trackID, lanes: lane)
            let made = AVMutableVideoComposition()
            made.customVideoCompositorClass = Compositor.self
            made.renderSize = size
            made.frameDuration = frame
            // One look for every source: a bright phone video laid over a normal one is brought to the same scale.
            made.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
            made.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
            made.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
            made.instructions = painter.instructions(total: T, end: CMTimeMaximum(time(T), try await comp.load(.duration)))
            vc = made
        }
        return Built(asset: comp, video: vc, audio: mix, headroom: headroom)
    }
}

extension Edit {
    /// How long two pictures are seen at once at the start of a clip: never more than the clip.
    static func joinLength(_ p: PlacedClip) -> Int { min(p.clip.enter?.dur ?? 0, max(1, p.end - p.at)) }
}
