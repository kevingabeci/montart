// Draws every frame of the film: the clip, the clip it is joined to, what is laid over it, and the words.
// The player, the pictures Montazhier sees and the export all go through here, so they show the same film.
import AppKit
import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import MontartCore
import Vision

final class FilmInstruction: NSObject, AVVideoCompositionInstructionProtocol {
    let timeRange: CMTimeRange
    let enablePostProcessing = false
    let containsTweening = true
    let requiredSourceTrackIDs: [NSValue]?
    let passthroughTrackID = kCMPersistentTrackID_Invalid
    let painter: Painter
    init(_ range: CMTimeRange, _ tracks: [CMPersistentTrackID], _ painter: Painter) {
        timeRange = range
        requiredSourceTrackIDs = tracks.map { NSNumber(value: $0) }
        self.painter = painter
    }
}

final class Compositor: NSObject, AVVideoCompositing {
    let sourcePixelBufferAttributes: [String: any Sendable]? = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferMetalCompatibilityKey as String: true]
    let requiredPixelBufferAttributesForRenderContext: [String: any Sendable] = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferMetalCompatibilityKey as String: true]
    private static let context = CIContext(options: [.cacheIntermediates: false, .name: "montart"])
    private static let space = CGColorSpace(name: CGColorSpace.itur_709)!
    private let queue = DispatchQueue(label: "montart.compositor", qos: .userInteractive)
    private let lock = NSLock()
    private var dropped = 0   // requests made before the last cancel

    func renderContextChanged(_ context: AVVideoCompositionRenderContext) {}
    func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        let mine = lock.withLock { dropped }
        queue.async { [self] in
            if lock.withLock({ dropped }) != mine { request.finishCancelledRequest(); return }
            autoreleasepool {
                guard let i = request.videoCompositionInstruction as? FilmInstruction, let out = request.renderContext.newPixelBuffer() else {
                    request.finish(with: EditError("this frame could not be drawn")); return
                }
                let f = Int((request.compositionTime.seconds * i.painter.fps + 0.001).rounded(.down))
                let image = i.painter.paint(f) { request.sourceFrame(byTrackID: $0) }
                CVBufferSetAttachment(out, kCVImageBufferCGColorSpaceKey, Self.space, .shouldPropagate)
                Self.context.render(image, to: out, bounds: CGRect(origin: .zero, size: i.painter.size), colorSpace: Self.space)
                request.finish(withComposedVideoFrame: out)
            }
        }
    }
    func cancelAllPendingVideoCompositionRequests() { lock.withLock { dropped += 1 } }
}

/// Knows the whole film and draws any one frame of it. Used by one compositor queue at a time.
final class Painter {
    let size: CGSize
    let fps: Double
    private let placed: [PlacedClip]
    private let laid: [(FilmOverlay, Int)]
    private let sources: [String: VersionMedia]
    private let crop: Double?, path: [Double]?, soft: Bool
    private let words: Overlay
    private let main: CMPersistentTrackID, tail: CMPersistentTrackID?
    private let lanes: [String: CMPersistentTrackID]
    private let lock = NSLock()
    private var pictures: [String: CIImage] = [:]
    private var cubes: [String: Data] = [:]
    private var all: CGRect { CGRect(origin: .zero, size: size) }

    init(_ input: BuildInput, placed: [PlacedClip], laid: [(FilmOverlay, Int)], size: CGSize, main: CMPersistentTrackID, tail: CMPersistentTrackID?, lanes: [String: CMPersistentTrackID]) {
        self.placed = placed; self.laid = laid; self.size = size; self.main = main; self.tail = tail; self.lanes = lanes
        sources = input.sources; crop = input.crop; path = input.path; soft = input.soft; fps = input.edit.fps
        words = Overlay(edit: input.edit, words: input.words, size: size)
    }

    /// One instruction for every stretch that needs the same videos, so nothing is decoded that is not seen.
    func instructions(total: Int, end: CMTime) -> [FilmInstruction] {
        var marks: Set<Int> = [0, total]
        for p in placed where joined(p) { marks.insert(p.at); marks.insert(p.at + Edit.joinLength(p)) }
        for (v, at) in laid where lanes[v.id] != nil { marks.insert(at); marks.insert(min(total, at + v.dur)) }
        let list = marks.filter { $0 >= 0 && $0 <= total }.sorted()
        return zip(list, list.dropFirst()).map { a, b in
            var tracks = [main]
            if let tail, placed.contains(where: { joined($0) && a >= $0.at && a < $0.at + Edit.joinLength($0) }) { tracks.append(tail) }
            for (v, at) in laid where a >= at && a < at + v.dur { if let t = lanes[v.id], !tracks.contains(t) { tracks.append(t) } }
            let from = frameTime(a, fps: fps), to = b == total ? end : frameTime(b, fps: fps)
            return FilmInstruction(CMTimeRange(start: from, end: to), tracks, self)
        }
    }
    private func joined(_ p: PlacedClip) -> Bool { p.index > 0 && p.clip.enter.map { JOINS.contains($0.type) } ?? false }

    func paint(_ f: Int, _ frame: (CMPersistentTrackID) -> CVPixelBuffer?) -> CIImage {
        let black = CIImage(color: .black).cropped(to: all)
        var out = black
        if let spot = placed.first(where: { f >= $0.at && f < $0.end }) ?? placed.last {
            let i = f - spot.at
            var image = frame(main).map { scene(spot, CIImage(cvPixelBuffer: $0), f, at: Double(i) / Double(max(1, spot.end - spot.at - 1))) } ?? black
            let d = Edit.joinLength(spot)
            if joined(spot), i < d, let t = spot.clip.enter, let tail, let px = frame(tail) {
                let old = scene(placed[spot.index - 1], CIImage(cvPixelBuffer: px), f, at: 1)
                image = Effects.join(t.type, from: old.composited(over: black), to: image.composited(over: black), Double(i + 1) / Double(d + 1), size: size)
            }
            image = Effects.edges(spot, image, at: f, size: size)
            out = image.composited(over: black)
        }
        if words.hasBehind(at: f), let text = words.image(at: f, behind: true) {
            let person = Person.mask(out)
            let under = text.composited(over: out)
            out = person.map { out.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: under, kCIInputMaskImageKey: $0]) } ?? under
        }
        for (v, at) in laid where f >= at && f < at + v.dur { out = lay(v, f - at, over: out, frame).cropped(to: all) }
        if let o = words.image(at: f) { out = o.composited(over: out) }
        return out.cropped(to: all)
    }

    // MARK: the clip itself

    /// A stored picture stood upright, with its corner at zero.
    private func upright(_ image: CIImage, _ m: VersionMedia?) -> CIImage {
        var out = image
        if let t = m?.upright, !(t.a == 1 && t.b == 0 && t.c == 0 && t.d == 1) {
            // The file counts from the top, Core Image from the bottom.
            let flip = CGAffineTransform(scaleX: 1, y: -1)
            out = out.transformed(by: flip.concatenating(CGAffineTransform(a: t.a, b: t.b, c: t.c, d: t.d, tx: 0, ty: 0)).concatenating(flip))
        }
        return out.transformed(by: CGAffineTransform(translationX: -out.extent.minX, y: -out.extent.minY))
    }

    /// One clip as it fills the frame: turned, zoomed, fitted and coloured.
    private func scene(_ spot: PlacedClip, _ source: CIImage, _ f: Int, at k: Double) -> CIImage {
        let clip = spot.clip
        var image = upright(source, sources[clip.src])
        if clip.turn != 0 { image = image.transformed(by: CGAffineTransform(rotationAngle: -Double(clip.turn) * .pi / 180)) }
        if clip.flip { image = image.transformed(by: CGAffineTransform(scaleX: -1, y: 1)) }
        image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
        let w = image.extent.width, h = image.extent.height
        if let z = clip.zoom(at: k), z.scale > 1 {
            // The focus point is the middle of what stays visible, kept inside the picture.
            let cw = w / z.scale, ch = h / z.scale
            let x = min(w - cw, max(0, z.x * w - cw / 2)), top = min(h - ch, max(0, z.y * h - ch / 2))
            image = image.cropped(to: CGRect(x: x, y: h - ch - top, width: cw, height: ch)).transformed(by: CGAffineTransform(translationX: -x, y: -(h - ch - top)))
        }
        // Where to look: along the path when there is one.
        let crop = path.flatMap { p in p.isEmpty ? nil : p[min(p.count - 1, max(0, f))] } ?? self.crop
        let s = crop != nil && !soft ? max(size.width / image.extent.width, size.height / image.extent.height) : min(size.width / image.extent.width, size.height / image.extent.height)
        image = image.transformed(by: CGAffineTransform(scaleX: s, y: s))
        var dx = (size.width - image.extent.width) / 2
        if let crop, !soft { dx = -min(max(0, image.extent.width - size.width), max(0, crop * image.extent.width - size.width / 2)) }
        image = image.transformed(by: CGAffineTransform(translationX: dx, y: (size.height - image.extent.height) / 2))
        if let b = clip.backdrop, b > 0, let person = Person.mask(image) {
            image = image.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: Effects.soft(image, b * image.extent.width * 0.025, image.extent), kCIInputMaskImageKey: person])
        }
        if soft, image.extent.width < size.width - 1 || image.extent.height < size.height - 1 {
            let k = max(size.width / image.extent.width, size.height / image.extent.height) * 1.08
            let big = image.transformed(by: CGAffineTransform(translationX: size.width / 2, y: size.height / 2).scaledBy(x: k, y: k).translatedBy(x: -image.extent.midX, y: -image.extent.midY)).cropped(to: all)
            image = image.composited(over: Effects.soft(big, size.width * 0.035, all).applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: -0.08]))
        }
        if let look = clip.look { image = Effects.look(look, image, frame: f) }
        return image
    }

    // MARK: overlays

    private func picture(_ url: URL) -> CIImage? {
        lock.withLock {
            if let i = pictures[url.path] { return i }
            let i = CIImage(contentsOf: url, options: [.applyOrientationProperty: true])
            pictures[url.path] = i
            return i
        }
    }

    /// Where an overlay is at a frame of its own time, in pixels from the bottom left. The editor's handles use the same numbers.
    static func box(_ v: FilmOverlay, _ i: Int, media: CGSize?, in size: CGSize) -> CGRect {
        let k = min(1, max(0, Double(i) / Double(max(1, v.dur - 1)))), e = k * k * (3 - 2 * k)
        let x = v.x + ((v.to?.x ?? v.x) - v.x) * e, y = v.y + ((v.to?.y ?? v.y) - v.y) * e, w = v.w + ((v.to?.w ?? v.w) - v.w) * e
        let bw = w * size.width
        let bh = v.h.map { $0 * size.height * (v.w > 0 ? w / v.w : 1) } ?? media.map { bw * $0.height / max(1, $0.width) } ?? bw * 0.35
        return CGRect(x: x * size.width - bw / 2, y: (1 - y) * size.height - bh / 2, width: bw, height: bh)
    }

    private func lay(_ v: FilmOverlay, _ i: Int, over under: CIImage, _ frame: (CMPersistentTrackID) -> CVPixelBuffer?) -> CIImage {
        // In over a third of a second and out over a quarter, never more than half of a short one.
        var alpha = v.opacity, scale = 1.0, dx = 0.0, dy = 0.0
        if let move = v.move {
            let a = min(1, Double(i + 1) / max(1, min(fps * 0.33, Double(v.dur) / 2))), b = min(1, Double(v.dur - i) / max(1, min(fps * 0.25, Double(v.dur) / 2)))
            let ease = 1 - pow(1 - a, 3)
            switch move {
            case "pop": alpha *= min(1, a * 2) * b; scale = a < 1 ? 0.6 + 0.4 * (1 + 2.7 * pow(a - 1, 3) + 1.7 * pow(a - 1, 2)) : 1
            case "rise": alpha *= ease * b; dy = -0.08 * size.height * (1 - ease)
            case "left": alpha *= b; dx = -(1 - ease) * size.width
            case "right": alpha *= b; dx = (1 - ease) * size.width
            default: alpha *= ease * b
            }
        }
        if alpha <= 0.001 { return under }
        let m = v.src.flatMap { sources[$0] }
        var r = Self.box(v, i, media: m?.size, in: size).offsetBy(dx: dx, dy: dy)
        if r.width < 1 || r.height < 1 { return under }
        r = r.insetBy(dx: r.width * (1 - scale) / 2, dy: r.height * (1 - scale) / 2)
        let radius = v.round * min(r.width, r.height) / 2

        switch v.kind {
        case "media":
            guard let m else { return under }
            var image: CIImage
            if let url = m.picture {
                guard let still = picture(url) else { return under }
                image = still.transformed(by: CGAffineTransform(translationX: -still.extent.minX, y: -still.extent.minY))
            } else {
                guard let t = lanes[v.id], let px = frame(t) else { return under }
                image = upright(CIImage(cvPixelBuffer: px), m)
            }
            if v.flip { image = image.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -image.extent.width, y: 0)) }
            if v.person, let mask = Person.mask(image) {
                image = image.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: CIImage(color: .clear).cropped(to: image.extent), kCIInputMaskImageKey: mask])
            }
            if let key = v.key { image = keyed(image, key) }
            // Fills its box; what does not fit is cut away evenly.
            let s = max(r.width / image.extent.width, r.height / image.extent.height)
            image = image.transformed(by: CGAffineTransform(scaleX: s, y: s))
            image = image.transformed(by: CGAffineTransform(translationX: r.midX - image.extent.midX, y: r.midY - image.extent.midY)).cropped(to: r)
            if radius > 0.5 { image = image.applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: Self.rounded(r, radius)]) }
            if v.shadow {
                let dark = image.applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: 0, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: 0.55)])
                image = image.composited(over: dark.applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: size.height * 0.018]).transformed(by: CGAffineTransform(translationX: 0, y: -size.height * 0.01)))
            }
            return blend(faded(turned(image, v.angle, r), alpha), v.blend, over: under)
        case "blur", "pixel":
            let strength = v.amount ?? 0.6
            let changed = v.kind == "blur" ? Effects.soft(under, max(1, strength * size.width * 0.04), under.extent)
                : under.clampedToExtent().applyingFilter("CIPixellate", parameters: [kCIInputScaleKey: max(2, strength * size.width * 0.04), kCIInputCenterKey: CIVector(x: r.midX, y: r.midY)]).cropped(to: under.extent)
            let mask = faded(turned(Self.rounded(r, radius), v.angle, r), alpha)
            return changed.applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: mask]).composited(over: under)
        case "spot":
            let dark = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: (v.amount ?? 0.65) * alpha)).cropped(to: under.extent)
            let hole = Effects.soft(turned(Self.rounded(r, radius), v.angle, r).composited(over: CIImage(color: .clear).cropped(to: under.extent)), size.height * 0.008, under.extent)
            return dark.applyingFilter("CISourceOutCompositing", parameters: [kCIInputBackgroundImageKey: hole]).composited(over: under)
        default:
            let line = max(2, (v.amount ?? 0.35) * min(size.width, size.height) * 0.03)
            let color = CIColor(cgColor: NSColor(hex: UInt32((v.color ?? "#ff6a5c").dropFirst(), radix: 16) ?? 0xff6a5c).cgColor)
            // An arrow and a line draw themselves; the point is at the right end before it is turned.
            let grow = v.kind == "arrow" ? 1 - pow(1 - min(1, Double(i + 1) / max(1, min(fps * 0.4, Double(v.dur) / 2))), 3) : 1
            guard let shape = Self.shape(v.kind, r, line: line, radius: radius, grow: grow) else { return under }
            return faded(turned(CIImage(color: color).cropped(to: shape.extent).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: shape]), v.angle, r), alpha).composited(over: under)
        }
    }

    private func turned(_ image: CIImage, _ angle: Double, _ r: CGRect) -> CIImage {
        angle == 0 ? image : image.transformed(by: CGAffineTransform(translationX: r.midX, y: r.midY).rotated(by: -angle * .pi / 180).translatedBy(x: -r.midX, y: -r.midY))
    }
    private func faded(_ image: CIImage, _ a: Double) -> CIImage {
        a >= 0.999 ? image : image.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: a)])
    }
    private func blend(_ image: CIImage, _ mode: String?, over under: CIImage) -> CIImage {
        let names = ["screen": "CIScreenBlendMode", "multiply": "CIMultiplyBlendMode", "overlay": "CIOverlayBlendMode", "soft": "CISoftLightBlendMode", "add": "CIAdditionCompositing"]
        guard let name = mode.flatMap({ names[$0] }) else { return image.composited(over: under) }
        return image.applyingFilter(name, parameters: [kCIInputBackgroundImageKey: under])
    }
    static func rounded(_ r: CGRect, _ radius: CGFloat) -> CIImage {
        guard radius > 0.5, let i = CIFilter(name: "CIRoundedRectangleGenerator", parameters: ["inputExtent": CIVector(cgRect: r), "inputRadius": radius, "inputColor": CIColor.white])?.outputImage else { return CIImage(color: .white).cropped(to: r) }
        return i.cropped(to: r)
    }

    /// A white line drawing, coloured afterwards.
    private static func shape(_ kind: String, _ r: CGRect, line: CGFloat, radius: CGFloat, grow: Double) -> CIImage? {
        let pad = line * 3 + 2, w = Int(ceil(r.width + pad * 2)), h = Int(ceil(max(r.height, line * 5) + pad * 2))
        guard w > 0, h > 0, w < 20000, h < 20000, let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.setStrokeColor(.white); ctx.setLineWidth(line); ctx.setLineCap(.round); ctx.setLineJoin(.round)
        let box = CGRect(x: pad, y: (Double(h) - r.height) / 2, width: r.width, height: r.height)
        switch kind {
        case "ring": ctx.strokeEllipse(in: box)
        case "arrow":
            let y = Double(h) / 2, tip = box.minX + box.width * grow, head = min(line * 3.2, box.width * 0.4)
            ctx.move(to: CGPoint(x: box.minX, y: y)); ctx.addLine(to: CGPoint(x: tip, y: y))
            ctx.move(to: CGPoint(x: tip - head, y: y + head * 0.75)); ctx.addLine(to: CGPoint(x: tip, y: y)); ctx.addLine(to: CGPoint(x: tip - head, y: y - head * 0.75))
            ctx.strokePath()
        default:
            let c = min(radius, min(box.width, box.height) / 2)
            ctx.addPath(CGPath(roundedRect: box, cornerWidth: c, cornerHeight: c, transform: nil)); ctx.strokePath()
        }
        return ctx.makeImage().map { CIImage(cgImage: $0).transformed(by: CGAffineTransform(translationX: r.midX - Double(w) / 2, y: r.midY - Double(h) / 2)) }
    }

    /// Makes one colour see-through, and takes its glow off what stays.
    private func keyed(_ image: CIImage, _ key: ColorKey) -> CIImage {
        let name = "\(key.color) \(key.range)", n = 32
        let data: Data = lock.withLock {
            if let d = cubes[name] { return d }
            let hex = UInt32(key.color.dropFirst(), radix: 16) ?? 0x00ff00
            // Compared by colour without brightness, so shadows on the screen go too.
            func chroma(_ r: Double, _ g: Double, _ b: Double) -> (Double, Double) { (-0.1687 * r - 0.3313 * g + 0.5 * b, 0.5 * r - 0.4187 * g - 0.0813 * b) }
            let kr = Double(hex >> 16 & 255) / 255, kg = Double(hex >> 8 & 255) / 255, kb = Double(hex & 255) / 255, k = chroma(kr, kg, kb)
            let near = key.range * 0.45, far = near + 0.1, main = [kr, kg, kb].firstIndex(of: max(kr, kg, kb))!
            var v = [Float](); v.reserveCapacity(n * n * n * 4)
            for b in 0..<n { for g in 0..<n { for r in 0..<n {
                var c = [Double(r), Double(g), Double(b)].map { $0 / Double(n - 1) }
                let p = chroma(c[0], c[1], c[2]), d = hypot(p.0 - k.0, p.1 - k.1)
                let a = min(1, max(0, (d - near) / (far - near)))
                if d < far * 2 { c[main] = min(c[main], (c[(main + 1) % 3] + c[(main + 2) % 3]) / 2 + 0.02) }
                v += [Float(c[0] * a), Float(c[1] * a), Float(c[2] * a), Float(a)]
            } } }
            let d = v.withUnsafeBufferPointer { Data(buffer: $0) }
            cubes[name] = d
            return d
        }
        return image.applyingFilter("CIColorCubeWithColorSpace", parameters: ["inputCubeDimension": n, "inputCubeData": data, "inputColorSpace": CGColorSpace(name: CGColorSpace.sRGB)!])
    }
}

/// Finds the person in a picture, on this Mac.
enum Person {
    private static let request: VNGeneratePersonSegmentationRequest = {
        let r = VNGeneratePersonSegmentationRequest()
        r.qualityLevel = .balanced
        r.outputPixelFormat = kCVPixelFormatType_OneComponent8
        return r
    }()
    private static let lock = NSLock()
    private static let context = CIContext(options: [.cacheIntermediates: false])

    /// White where the person is, the size of the picture. Nil when nobody could be looked for.
    static func mask(_ image: CIImage) -> CIImage? {
        let box = image.extent
        guard !box.isInfinite, box.width >= 8, box.height >= 8 else { return nil }
        // Looked for in a small copy: the mask itself is small anyway.
        let s = min(1, 1024 / max(box.width, box.height))
        let small = image.transformed(by: CGAffineTransform(translationX: -box.minX, y: -box.minY)).transformed(by: CGAffineTransform(scaleX: s, y: s))
        return lock.withLock {
            guard let cg = context.createCGImage(small, from: CGRect(x: 0, y: 0, width: floor(box.width * s), height: floor(box.height * s))) else { return nil }
            guard (try? VNImageRequestHandler(cgImage: cg).perform([request])) != nil, let px = request.results?.first?.pixelBuffer else { return nil }
            let m = CIImage(cvPixelBuffer: px)
            return m.transformed(by: CGAffineTransform(scaleX: box.width / m.extent.width, y: box.height / m.extent.height)).transformed(by: CGAffineTransform(translationX: box.minX, y: box.minY))
        }
    }
}
