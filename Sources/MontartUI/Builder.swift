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
        guard let base = input.sources[e.clips[0].src] else { throw EditError("the video for this edit is missing") }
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
        if let s = try await try asset(base.url).loadTracks(withMediaType: .video).first { video.preferredTransform = try await s.load(.preferredTransform) }

        // Sound: one track per layer, or the film's own sound as the one layer.
        let names = layers(of: base)
        let keepMusic = e.musicRuns && base.stems["music"] != nil
        var soundTracks: [(String, AVMutableCompositionTrack)] = []
        for layer in names {
            guard let track = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            if keepMusic && layer == "music" {
                let first = e.clips[0]
                try await insert(track, try asset(base.stems["music"]!), .audio, from: first.inF, count: T, at: 0, length: T)
            } else {
                for p in placed {
                    guard let m = input.sources[p.clip.src] else { continue }
                    let url = m.stems.isEmpty ? m.url : m.stems[layer]
                    guard let url else { continue }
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
            let up = min(Double(count) / 2, music ? 0.4 * e.fps : 0.01 * e.fps), down = min(Double(count) / 2, music ? 1.5 * e.fps : 0.03 * e.fps)
            // The layer's own mute and volume count here too. A film with one sound has no such layers: there they are for that sound alone.
            let set = base.stems.isEmpty ? nil : e.layers[layer]
            func amp(_ f: Double) -> Double {
                if input.muted.contains(layer) || set?.mute == true { return 0 }
                var db = s.db + (set?.db ?? 0)
                if music, !under.isEmpty, let duck = e.duck { db += duck.db * under[max(0, min(T - 1, Int(f)))] }
                return pow(10, db / 20) * min(1, (f - a) / up) * min(1, (b - f) / down)
            }
            var list = [(a, 0.0), (a + up, amp(a + up))], f = a + up + Double(step)
            while f < b - down { list.append((f, amp(f))); f += Double(step) }
            list += [(b - down, amp(b - down)), (b, 0)]
            loudest = max(loudest, list.map(\.1).max() ?? 0)
            added.append((track, thin(list)))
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

        // Picture: only filtered when something has to be drawn or reframed.
        let needs = input.crop != nil || input.renderSize != nil || !e.texts.isEmpty || e.captions.on
            || e.clips.contains { $0.zoom != nil || $0.hasEffects } || Set(e.clips.map { input.sources[$0.src]?.size.width ?? 0 }).count > 1
        var vc: AVMutableVideoComposition?
        if needs {
            let size = input.renderSize ?? base.size
            let overlay = Overlay(edit: e, words: input.words, size: size)
            let crop = input.crop, fps = e.fps
            let made = try await AVMutableVideoComposition.videoComposition(with: comp) { request in
                let f = Int((request.compositionTime.seconds * fps + 0.001).rounded(.down))
                let spot = placed.first { f >= $0.at && f < $0.end }, clip = spot?.clip
                var image = request.sourceImage
                image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
                let w = image.extent.width, h = image.extent.height
                if let clip, let spot, let z = clip.zoom(at: Double(f - spot.at) / Double(max(1, spot.end - spot.at - 1))), z.scale > 1 {
                    // The focus point is the middle of what stays visible, kept inside the picture.
                    let cw = w / z.scale, ch = h / z.scale
                    let x = min(w - cw, max(0, z.x * w - cw / 2)), top = min(h - ch, max(0, z.y * h - ch / 2))
                    image = image.cropped(to: CGRect(x: x, y: h - ch - top, width: cw, height: ch))
                        .transformed(by: CGAffineTransform(translationX: -x, y: -(h - ch - top)))
                }
                let r = request.renderSize
                let fill = crop != nil
                let s = fill ? max(r.width / image.extent.width, r.height / image.extent.height) : min(r.width / image.extent.width, r.height / image.extent.height)
                image = image.transformed(by: CGAffineTransform(scaleX: s, y: s))
                var dx = (r.width - image.extent.width) / 2
                if let crop { dx = -min(max(0, image.extent.width - r.width), max(0, crop * image.extent.width - r.width / 2)) }
                image = image.transformed(by: CGAffineTransform(translationX: dx, y: (r.height - image.extent.height) / 2))
                if let look = clip?.look { image = Effects.look(look, image, frame: f) }
                if let spot { image = Effects.edges(spot, image, at: f, size: r) }
                var out = image.composited(over: CIImage(color: .black).cropped(to: CGRect(origin: .zero, size: r)))
                if let o = overlay.image(at: f) { out = o.composited(over: out) }
                request.finish(with: out.cropped(to: CGRect(origin: .zero, size: r)), context: nil)
            }
            made.renderSize = size
            made.frameDuration = frame
            vc = made
        }
        return Built(asset: comp, video: vc, audio: mix, headroom: headroom)
    }
}

/// Added text and captions, drawn with the system font. Sizes are shares of the picture's short side.
final class Overlay {
    private let edit: Edit
    private let cues: [CaptionCue]
    private let texts: [(FilmText, Int)]
    private let size: CGSize
    private let cache: NSCache<NSString, CIImage> = { let c = NSCache<NSString, CIImage>(); c.countLimit = 40; return c }()

    init(edit: Edit, words: [String: [Word]], size: CGSize) {
        self.edit = edit
        self.size = size
        cues = edit.captionCues(words)
        texts = edit.texts.compactMap { t in edit.anchorAt(clip: t.clip, f: t.f).map { (t, $0) } }
    }

    private struct Item { var text: String; var x: Double; var y: Double; var share: Double; var weight: Int; var boxed: Bool; var color: String?; var typed: Int? }

    func image(at f: Int) -> CIImage? {
        var out: CIImage?
        func add(_ item: Item, alpha: Double = 1, scale: Double = 1, drop: Double = 0) {
            guard var i = drawn(item) else { return }
            if scale != 1 {
                let cx = item.x * size.width, cy = (1 - item.y) * size.height
                i = i.transformed(by: CGAffineTransform(translationX: cx, y: cy).scaledBy(x: scale, y: scale).translatedBy(x: -cx, y: -cy))
            }
            if drop != 0 { i = i.transformed(by: CGAffineTransform(translationX: 0, y: -drop * size.height)) }
            if alpha < 1 { i = i.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha)]) }
            out = out.map { i.composited(over: $0) } ?? i
        }
        for (t, at) in texts where f >= at && f < at + t.dur {
            let l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS["title"]!
            var item = Item(text: t.text, x: t.x, y: t.y, share: l.size * (t.size ?? 1), weight: l.weight, boxed: l.boxed, color: t.color)
            guard let move = t.move else { add(item); continue }
            // In over a third of a second, out over a quarter, never more than half of a short text.
            let inside = Double(f - at), left = Double(t.dur - (f - at))
            let a = min(1, (inside + 1) / max(1, min(edit.fps * 0.33, Double(t.dur) / 2))), b = min(1, left / max(1, min(edit.fps * 0.25, Double(t.dur) / 2)))
            let ease = 1 - pow(1 - a, 3)
            switch move {
            case "pop": add(item, alpha: min(1, a * 2) * b, scale: a < 1 ? 0.6 + 0.4 * (1 + 2.7 * pow(a - 1, 3) + 1.7 * pow(a - 1, 2)) : 1)
            case "rise": add(item, alpha: ease * b, drop: 0.05 * (1 - ease))
            case "type":
                let n = t.text.count
                item.typed = min(n, Int(ceil(Double(n) * (inside + 1) / max(1, min(Double(n) * edit.fps / 24, Double(t.dur) * 0.6)))))
                add(item, alpha: b)
            default: add(item, alpha: ease * b)
            }
        }
        if let c = cues.first(where: { f >= $0.at && f < $0.end }), let l = CAPTION_LOOKS[edit.captions.style] {
            add(Item(text: c.text, x: 0.5, y: l.y, share: l.size, weight: l.weight, boxed: l.boxed))
        }
        return out
    }

    private func drawn(_ item: Item) -> CIImage? {
        let key = "\(item)" as NSString
        if let i = cache.object(forKey: key) { return i }
        guard let ctx = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
        Overlay.draw(item.text, x: item.x, y: item.y, share: item.share, weight: item.weight, boxed: item.boxed, color: item.color, typed: item.typed, in: size)
        NSGraphicsContext.restoreGraphicsState()
        guard let cg = ctx.makeImage() else { return nil }
        let image = CIImage(cgImage: cg)
        cache.setObject(image, forKey: key)
        return image
    }

    /// The words ready to draw, the font size, and how much room they take. The editor's drag box uses the same numbers.
    static func laid(_ text: String, share: Double, weight: Int, boxed: Bool, in size: CGSize) -> (words: NSAttributedString, font: Double, size: CGSize) {
        let font = min(size.width, size.height) * share
        let w: NSFont.Weight = weight >= 800 ? .heavy : weight >= 700 ? .bold : weight >= 600 ? .semibold : .regular
        let style = NSMutableParagraphStyle()
        style.alignment = .center
        var attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: font, weight: w), .foregroundColor: NSColor.white, .paragraphStyle: style]
        if !boxed {
            let shadow = NSShadow()
            shadow.shadowColor = NSColor.black.withAlphaComponent(0.85)
            shadow.shadowBlurRadius = font * 0.18
            shadow.shadowOffset = NSSize(width: 0, height: -font * 0.05)
            attrs[.shadow] = shadow
        }
        let s = NSAttributedString(string: text, attributes: attrs)
        let box = s.boundingRect(with: NSSize(width: size.width * 0.9, height: size.height), options: [.usesLineFragmentOrigin, .usesFontLeading])
        return (s, font, CGSize(width: ceil(box.width), height: ceil(box.height)))
    }

    static func draw(_ text: String, x: Double, y: Double, share: Double, weight: Int, boxed: Bool, color: String? = nil, typed: Int? = nil, in size: CGSize) {
        let (s, font, box) = laid(text, share: share, weight: weight, boxed: boxed, in: size)
        let bw = box.width, bh = box.height
        let rect = NSRect(x: x * size.width - bw / 2, y: (1 - y) * size.height - bh / 2, width: bw, height: bh)
        if boxed {
            NSColor.black.withAlphaComponent(0.72).setFill()
            NSBezierPath(roundedRect: rect.insetBy(dx: -font * 0.4, dy: -font * 0.2), xRadius: font * 0.22, yRadius: font * 0.22).fill()
        }
        let words = NSMutableAttributedString(attributedString: s)
        let whole = NSRange(location: 0, length: words.length)
        if let color, let hex = UInt32(color.dropFirst(), radix: 16) { words.addAttribute(.foregroundColor, value: NSColor(hex: hex), range: whole) }
        if let typed, typed < text.count {
            // Letters still to come keep their place but are not seen.
            let start = text.index(text.startIndex, offsetBy: typed).utf16Offset(in: text)
            let rest = NSRange(location: start, length: words.length - start)
            words.addAttribute(.foregroundColor, value: NSColor.clear, range: rest)
            words.removeAttribute(.shadow, range: rest)
        }
        words.draw(with: rect, options: [.usesLineFragmentOrigin, .usesFontLeading])
    }
}
