// Draws what a script asks for. Flat shapes and words go straight onto a sheet; whatever is blurred, mixed, masked,
// simulated or 3D is laid between the sheets, in the order the script gave.
import AppKit
import CoreImage
import MontartCore

final class Painter {
    static let space = CGColorSpace(name: CGColorSpace.sRGB)!
    let context: CIContext
    private var tracer: Tracer?
    private var pictures: [String: CIImage] = [:]
    private var shaders: Shaders?
    private var tables: [String: (n: Int, data: Data)] = [:]
    private var reels: [String: Reel] = [:]
    private var settings: [String: Type.Setting] = [:]

    init() throws { context = CIContext(options: [.workingColorSpace: Self.space, .workingFormat: CIFormat.RGBAh, .cacheIntermediates: false]) }

    /// Works a picture out now, so that a long chain of them does not pile up.
    func settle(_ i: CIImage) throws -> CIImage {
        let e = i.extent.integral
        var b: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(e.width), Int(e.height), kCVPixelFormatType_64RGBAHalf, [kCVPixelBufferMetalCompatibilityKey: true, kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary, &b)
        guard let b else { throw EditError("there is no room for the picture") }
        context.render(i, to: b, bounds: e, colorSpace: Self.space)
        return CIImage(cvPixelBuffer: b, options: [.colorSpace: Self.space]).transformed(by: CGAffineTransform(translationX: e.minX, y: e.minY))
    }

    private struct Job { let things: Things; let pass: Int; let passes: Int; let scale: Double; let full: CGSize; var marks: ((Mark) -> Void)? }

    /// One layer being drawn: the sheet at hand, and what already lies under it.
    private final class Layer {
        let size: CGSize; var below: CIImage?; var sheet: CGContext?
        init(_ size: CGSize) { self.size = size }
        func pen() throws -> CGContext {
            if let sheet { return sheet }
            guard let c = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 16, bytesPerRow: 0, space: Painter.space,
                                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.floatComponents.rawValue | CGBitmapInfo.byteOrder16Little.rawValue) else { throw EditError("there is no room for the picture") }
            c.setAllowsFontSmoothing(false); c.interpolationQuality = .high
            sheet = c
            return c
        }
        func flush() {
            guard let s = sheet, let cg = s.makeImage() else { return }
            sheet = nil
            let i = CIImage(cgImage: cg)
            below = below.map { i.composited(over: $0) } ?? i
        }
        func lay(_ i: CIImage, _ mix: String?) { flush(); below = below.map { Painter.mix(i, over: $0, mix) } ?? i }
        func done() -> CIImage { flush(); return below ?? CIImage(color: .clear).cropped(to: CGRect(origin: .zero, size: size)) }
    }
    private static func mix(_ a: CIImage, over b: CIImage, _ how: String?) -> CIImage {
        let names = ["add": "CILinearDodgeBlendMode", "screen": "CIScreenBlendMode", "multiply": "CIMultiplyBlendMode", "overlay": "CIOverlayBlendMode", "soft": "CISoftLightBlendMode",
                     "difference": "CIDifferenceBlendMode", "darken": "CIDarkenBlendMode", "lighten": "CILightenBlendMode", "dodge": "CIColorDodgeBlendMode", "burn": "CIColorBurnBlendMode"]
        guard let how, let f = names[how] else { return a.composited(over: b) }
        return a.applyingFilter(f, parameters: [kCIInputBackgroundImageKey: b]).cropped(to: b.extent)
    }

    func paint(_ nodes: [JSON], background: JSON, size full: CGSize, scale: Double, things: Things, pass: Int, passes: Int, marks: ((Mark) -> Void)?) throws -> CIImage {
        let size = CGSize(width: max(2, (full.width * scale / 2).rounded() * 2), height: max(2, (full.height * scale / 2).rounded() * 2))
        let layer = Layer(size), job = Job(things: things, pass: pass, passes: passes, scale: size.width / full.width, full: full, marks: marks)
        // From the script's pixels, down from the top left, to the sheet's.
        let m = CGAffineTransform(a: job.scale, b: 0, c: 0, d: -size.height / full.height, tx: 0, ty: size.height)
        let ground = try layer.pen()
        ground.saveGState(); ground.concatenate(m)
        fill(ground, CGPath(rect: CGRect(origin: .zero, size: full), transform: nil), background)
        ground.restoreGState()
        try run(nodes, layer, m, 1, job, depth: 0)
        return layer.done().cropped(to: CGRect(origin: .zero, size: size))
    }

    // MARK: one thing after another

    private func run(_ nodes: [JSON], _ layer: Layer, _ m: CGAffineTransform, _ alpha: Double, _ job: Job, depth: Int) throws {
        if depth > 40 { throw EditError("groups inside groups, too deep") }
        for n in nodes {
            let a = n.number("opacity", 1, 0...1)
            if a <= 0.0005 { continue }
            let kind = n.words("k")
            // What needs a layer of its own: anything done to the finished thing.
            if ["blur", "glow", "shadow", "mix", "mask", "effects", "tint"].contains(where: { n[$0].map { !$0.isNull && $0 != .num(0) } ?? false }) || (a < 1 && (kind == "group" || (n["fill"] != nil && n["stroke"] != nil))) {
                let own = Layer(layer.size)
                var bare = n
                bare["opacity"] = .num(1)
                for k in ["blur", "glow", "shadow", "mix", "mask", "effects", "tint"] { bare[k] = nil }
                try one(kind, bare, own, m, 1, job, depth, seen: a * alpha)
                layer.lay(try dressed(own.done(), n, m, a, job, depth), n["mix"]?.string)
            } else { try one(kind, n, layer, m, a, job, depth, seen: alpha) }
        }
    }

    private func one(_ kind: String, _ n: JSON, _ layer: Layer, _ m: CGAffineTransform, _ a: Double, _ job: Job, _ depth: Int, seen: Double) throws {
        let x = n.number("x", 0), y = n.number("y", 0)
        // Its own turn and size, about its own middle.
        var own = CGAffineTransform(translationX: x, y: y).rotated(by: n.number("turn", 0) * .pi / 180)
        let sx = n.number("scaleX", 1) * n.number("scale", 1), sy = n.number("scaleY", 1) * n.number("scale", 1)
        if abs(sx) < 1e-6 || abs(sy) < 1e-6 { return }
        own = own.scaledBy(x: sx, y: sy)
        if let s = n["skew"]?.double { own = CGAffineTransform(a: 1, b: 0, c: tan(max(-80, min(80, s)) * .pi / 180), d: 1, tx: 0, ty: 0).concatenating(own) }
        func pen(_ body: (CGContext) throws -> Void) throws {
            let c = try layer.pen()
            c.saveGState(); defer { c.restoreGState() }
            c.concatenate(own.concatenating(m)); c.setAlpha(a)
            try body(c)
        }
        func mark(_ box: CGRect, _ text: String = "", _ size: Double = 0, loose: Bool = false) {
            guard let marks = job.marks else { return }
            // Back from the sheet to the film's own pixels.
            let all = own.concatenating(m), r = box.applying(all), s = job.scale
            marks(Mark(kind: kind, text: text, box: CGRect(x: r.minX / s, y: job.full.height - r.maxY / s, width: r.width / s, height: r.height / s), opacity: a * seen, size: size * sqrt(abs(all.a * all.d - all.b * all.c)) / s, loose: loose || n.flag("loose")))
        }
        switch kind {
        case "group":
            let inner = CGAffineTransform(translationX: -(n["fromX"]?.double ?? 0), y: -(n["fromY"]?.double ?? 0)).concatenating(own).concatenating(m)
            if let clip = n["clip"], !clip.isNull {
                let part = Layer(layer.size), c = try part.pen(), w = clip.number("w", 100), h = clip.number("h", 100), r = min(clip.number("round", 0, 0...1e5), min(w, h) / 2)
                c.concatenate(own.concatenating(m)); c.setFillColor(.white)
                c.addPath(CGPath(roundedRect: CGRect(x: clip.number("x", 0) - w / 2, y: clip.number("y", 0) - h / 2, width: w, height: h), cornerWidth: r, cornerHeight: r, transform: nil)); c.fillPath()
                let inside = Layer(layer.size)
                try run(n["children"]?.array ?? [], inside, inner, a * seen, job, depth: depth + 1)
                layer.lay(inside.done().applyingFilter("CIBlendWithAlphaMask", parameters: [kCIInputMaskImageKey: part.done(), kCIInputBackgroundImageKey: CIImage.empty()]), nil)
                return
            }
            try run(n["children"]?.array ?? [], layer, inner, a * seen, job, depth: depth + 1)
        case "rect":
            let w = n.number("w", 100), h = n.number("h", 100), box = CGRect(x: -w / 2, y: -h / 2, width: w, height: h), r = min(n.number("round", 0, 0...1e5), min(abs(w), abs(h)) / 2)
            try pen { shape($0, r > 0 ? squircle(box, r) : CGPath(rect: box, transform: nil), n) }; mark(box)
        case "ellipse":
            let w = n.number("w", 100), h = n.number("h", 100), box = CGRect(x: -w / 2, y: -h / 2, width: w, height: h)
            try pen { shape($0, CGPath(ellipseIn: box, transform: nil), n) }; mark(box)
        case "star":
            let p = CGMutablePath(), k = Int(n.number("points", 5, 3...200)), r = n.number("r", 50), inner = n.number("inner", 0.45, 0.01...1) * r
            for i in 0..<k * 2 { let q = Double(i) * .pi / Double(k) - .pi / 2, d = i % 2 == 0 ? r : inner, at = CGPoint(x: cos(q) * d, y: sin(q) * d); if i == 0 { p.move(to: at) } else { p.addLine(to: at) } }
            p.closeSubpath()
            try pen { shape($0, p, n) }; mark(p.boundingBox)
        case "path":
            let p = try outline(n["d"] ?? .null, n)
            try pen { shape($0, p, n) }; mark(p.boundingBoxOfPath)
        case "dots":
            let list = n["list"]?.array ?? []
            try pen { c in
                c.setFillColor(color(n["fill"] ?? .str("#ffffff")))
                for d in list { guard let v = d.array, v.count >= 2, let px = v[0].double, let py = v[1].double, px.isFinite, py.isFinite else { continue }
                    let r = v.count > 2 ? v[2].double ?? 3 : n.number("r", 3)
                    if v.count > 3 { c.setAlpha(max(0, min(1, (v[3].double ?? 1) * a))) }
                    c.fillEllipse(in: CGRect(x: px - r, y: py - r, width: r * 2, height: r * 2)) }
            }
        case "text": try words(n, pen, mark)
        case "image", "video":
            guard var i = kind == "video" ? try reel(n.words("src"), job.things).picture(at: n.number("t", 0)) : try picture(n.words("src"), job.things) else { return }
            if n.flag("person") { i = Footage.person(i) }
            if let k = n["key"], !k.isNull { i = Footage.key(i, color(k), n.number("range", 0.4, 0.01...1)) }
            let w = n["w"]?.double ?? n["h"]?.double.map { $0 * i.extent.width / i.extent.height } ?? i.extent.width, h = n["h"]?.double ?? w * i.extent.height / i.extent.width
            lay(i, w, h, own, m, layer, a, round: n.number("round", 0), cover: n.words("fit") == "cover"); mark(CGRect(x: -w / 2, y: -h / 2, width: w, height: h))
        case "shader":
            let w = n.number("w", 100, 1...8192), h = n.number("h", 100, 1...8192), s = max(0.02, sqrt(abs(own.a * own.d - own.b * own.c)) * job.scale), all = CGRect(x: 0, y: 0, width: max(1, (w * s).rounded()), height: max(1, (h * s).rounded()))
            let paints = try shaders ?? Shaders()
            shaders = paints
            let i = try paints.paint(n.words("code"), width: Int(all.width), height: Int(all.height), t: n.number("t", 0), ["a", "b", "c", "d"].map { n.numbers($0) })
            lay(i, w, h, own, m, layer, a, round: n.number("round", 0), cover: false)
        case "scene", "sim":
            let w = n.number("w", job.full.width, 2...8192), h = n.number("h", job.full.height, 2...8192)
            let s = max(0.02, sqrt(abs(own.a * own.d - own.b * own.c)) * job.scale), size = CGSize(width: max(2, (w * s).rounded()), height: max(2, (h * s).rounded()))
            var place = own
            if kind == "scene", n["x"] == nil { place = own.translatedBy(x: job.full.width / 2, y: job.full.height / 2) }
            let i: CIImage?
            if kind == "scene" { if tracer == nil { tracer = try Tracer() }; i = try tracer!.draw(n, job.things, size: size, pass: job.pass, passes: job.passes) }
            else { let id = n["sim"]?.intValue ?? -1; guard job.things.sims.indices.contains(id) else { throw EditError("no such simulation") }; i = job.things.sims[id].picture(at: n.number("t", 0), size: size) }
            if let i { lay(i, w, h, place, m, layer, a, round: n.number("round", 0), cover: false) }
        default: throw EditError("there is nothing called \(kind) to draw")
        }
    }

    // MARK: laying pictures

    private func lay(_ i: CIImage, _ w: Double, _ h: Double, _ own: CGAffineTransform, _ m: CGAffineTransform, _ layer: Layer, _ a: Double, round: Double, cover: Bool) {
        var i = i.transformed(by: CGAffineTransform(translationX: -i.extent.minX, y: -i.extent.minY))
        if cover {
            let k = max(w / i.extent.width, h / i.extent.height), cw = w / k, ch = h / k
            i = i.cropped(to: CGRect(x: (i.extent.width - cw) / 2, y: (i.extent.height - ch) / 2, width: cw, height: ch))
            i = i.transformed(by: CGAffineTransform(translationX: -i.extent.minX, y: -i.extent.minY))
        }
        if round > 0 {
            let k = i.extent.width / w, f = CIFilter(name: "CIRoundedRectangleGenerator", parameters: ["inputExtent": CIVector(cgRect: i.extent), "inputRadius": min(round, min(w, h) / 2) * k, "inputColor": CIColor.white])!
            i = i.applyingFilter("CIBlendWithAlphaMask", parameters: [kCIInputMaskImageKey: f.outputImage!, kCIInputBackgroundImageKey: CIImage.empty()])
        }
        if a < 1 { i = i.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: a)]) }
        // Pictures stand on their feet, up from the bottom left; the script counts down from the top.
        let up = CGAffineTransform(a: w / i.extent.width, b: 0, c: 0, d: -h / i.extent.height, tx: -w / 2, ty: h / 2)
        layer.lay(i.transformed(by: up.concatenating(own).concatenating(m), highQualityDownsample: true).cropped(to: CGRect(origin: .zero, size: layer.size)), nil)
    }
    private func reel(_ name: String, _ things: Things) throws -> Reel {
        if let r = reels[name] { return r }
        if reels.count > 8 { reels = [:] }
        let r = try Reel(try things.file(name))
        reels[name] = r
        return r
    }
    private func picture(_ name: String, _ things: Things) throws -> CIImage? {
        if let i = pictures[name] { return i }
        guard let i = CIImage(contentsOf: try things.file(name), options: [.applyOrientationProperty: true]) else { throw EditError("\(name.prefix(80)) is not a picture") }
        pictures[name] = i
        return i
    }

    /// Everything done to a finished thing: tint, blur, glow, shadow, mask and the named effects, in that order.
    private func dressed(_ i: CIImage, _ n: JSON, _ m: CGAffineTransform, _ a: Double, _ job: Job, _ depth: Int) throws -> CIImage {
        let all = i.extent, s = job.scale
        var i = i
        func only(_ c: CIImage) -> CIImage { c.cropped(to: all) }
        if let t = n["tint"], !t.isNull { i = only(CIImage(color: CIColor(cgColor: color(t))).cropped(to: all)).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: i]) }
        for e in (n["effects"]?.array ?? []).prefix(16) { 
            if e.words("kind") == "lut" {
                let src = e.words("src"), t = try tables[src] ?? Footage.table(try job.things.file(src)), k = e.number("amount", 1, 0...1)
                tables[src] = t
                let done = i.applyingFilter("CIColorCube", parameters: ["inputCubeDimension": t.n, "inputCubeData": t.data])
                i = only(k < 1 ? done.applyingFilter("CIMix", parameters: [kCIInputBackgroundImageKey: i, "inputAmount": k]) : done)
            } else { i = only(Effects2D.apply(e, i, s)) }
            }
        let b = n.number("blur", 0, 0...2000) * s
        if b > 0.05 { i = only(n["blurAngle"]?.double.map { i.applyingFilter("CIMotionBlur", parameters: [kCIInputRadiusKey: b, kCIInputAngleKey: -$0 * .pi / 180]) } ?? i.applyingGaussianBlur(sigma: b)) }
        if let k = n["mask"]?.array {
            let shape = Layer(all.size)
            try run(k, shape, m, 1, Job(things: job.things, pass: job.pass, passes: job.passes, scale: job.scale, full: job.full, marks: nil), depth: depth + 1)
            i = i.applyingFilter(n.flag("maskOut") ? "CISourceOutCompositing" : "CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: shape.done()])
        }
        if let g = n["glow"], !g.isNull {
            let r = (g.double ?? g.number("size", 30)) * s, k = g.number("strength", 1, 0...10)
            var halo = CIImage.empty()
            // Wide and narrow together, as light spreads.
            for (w, f) in [(0.35, 0.6), (1.0, 0.5), (2.6, 0.35)] { halo = i.applyingGaussianBlur(sigma: max(0.1, r * w)).applyingFilter("CIColorMatrix", parameters: ["inputRVector": CIVector(x: f * k, y: 0, z: 0, w: 0), "inputGVector": CIVector(x: 0, y: f * k, z: 0, w: 0), "inputBVector": CIVector(x: 0, y: 0, z: f * k, w: 0), "inputAVector": CIVector(x: 0, y: 0, z: 0, w: min(1, f * k))]).applyingFilter("CILinearDodgeBlendMode", parameters: [kCIInputBackgroundImageKey: halo]) }
            if let c = g["color"] { halo = CIImage(color: CIColor(cgColor: color(c))).cropped(to: all).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: halo]) }
            i = only(i.composited(over: halo))
        }
        if let h = n["shadow"], !h.isNull {
            let r = (h.double ?? h.number("size", 24)) * s, c = color(h["color"] ?? .str("#00000099"))
            let dark = CIImage(color: CIColor(cgColor: c)).cropped(to: all).applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: i.applyingGaussianBlur(sigma: max(0.1, r))])
            i = only(i.composited(over: dark.transformed(by: CGAffineTransform(translationX: h.number("x", 0) * s, y: -h.number("y", r / s * 0.5) * s))))
        }
        if a < 1 { i = i.applyingFilter("CIColorMatrix", parameters: ["inputAVector": CIVector(x: 0, y: 0, z: 0, w: a)]) }
        return i
    }

    // MARK: shapes

    private func shape(_ c: CGContext, _ p: CGPath, _ n: JSON) {
        var p = p
        if let t = n["trim"]?.array, t.count == 2 { p = Self.trimmed(p, t[0].double ?? 0, t[1].double ?? 1) }
        if let f = n["fill"], !f.isNull { fill(c, p, f, even: n.flag("even")) }
        else if n["fill"] == nil, n["stroke"] == nil { fill(c, p, .str("#ffffff")) }
        guard let s = n["stroke"], !s.isNull else { return }
        let w = n.number("width", 4, 0...5000)
        if w <= 0 { return }
        let cap: CGLineCap = n.words("cap", "round") == "butt" ? .butt : n.words("cap") == "square" ? .square : .round, join: CGLineJoin = n.words("join", "round") == "miter" ? .miter : .round
        var q = p
        let dash = n.numbers("dash").filter { $0 >= 0 }
        if !dash.isEmpty, dash.reduce(0, +) > 0.5 { q = p.copy(dashingWithPhase: n.number("dashAt", 0), lengths: dash.map { CGFloat($0) }) }
        if s["gradient"] != nil { fill(c, q.copy(strokingWithWidth: w, lineCap: cap, lineJoin: join, miterLimit: 10), s) }
        else { c.addPath(q); c.setStrokeColor(color(s)); c.setLineWidth(w); c.setLineCap(cap); c.setLineJoin(join); c.strokePath() }
    }
    /// Corners that ease into their sides.
    private func squircle(_ r: CGRect, _ round: Double) -> CGPath {
        if round >= min(r.width, r.height) / 2 - 0.01 { return CGPath(roundedRect: r, cornerWidth: round, cornerHeight: round, transform: nil) }
        let k = min(round * 1.28, min(r.width, r.height) / 2), h = k * 0.32, p = CGMutablePath()
        p.move(to: CGPoint(x: r.minX + k, y: r.minY)); p.addLine(to: CGPoint(x: r.maxX - k, y: r.minY))
        p.addCurve(to: CGPoint(x: r.maxX, y: r.minY + k), control1: CGPoint(x: r.maxX - h, y: r.minY), control2: CGPoint(x: r.maxX, y: r.minY + h)); p.addLine(to: CGPoint(x: r.maxX, y: r.maxY - k))
        p.addCurve(to: CGPoint(x: r.maxX - k, y: r.maxY), control1: CGPoint(x: r.maxX, y: r.maxY - h), control2: CGPoint(x: r.maxX - h, y: r.maxY)); p.addLine(to: CGPoint(x: r.minX + k, y: r.maxY))
        p.addCurve(to: CGPoint(x: r.minX, y: r.maxY - k), control1: CGPoint(x: r.minX + h, y: r.maxY), control2: CGPoint(x: r.minX, y: r.maxY - h)); p.addLine(to: CGPoint(x: r.minX, y: r.minY + k))
        p.addCurve(to: CGPoint(x: r.minX + k, y: r.minY), control1: CGPoint(x: r.minX, y: r.minY + h), control2: CGPoint(x: r.minX + h, y: r.minY)); p.closeSubpath()
        return p
    }
    private func outline(_ d: JSON, _ n: JSON) throws -> CGPath {
        if let s = d.string { return try SVG.path(s) }
        let pts = (d.array ?? []).compactMap { v -> CGPoint? in guard let a = v.array, a.count >= 2, let x = a[0].double, let y = a[1].double, x.isFinite, y.isFinite else { return nil }; return CGPoint(x: x, y: y) }
        let p = CGMutablePath()
        guard let first = pts.first else { return p }
        p.move(to: first)
        if n.flag("smooth"), pts.count > 2 {
            // Through every point, bending by its neighbours.
            let closed = n.flag("closed"), k = pts.count
            func q(_ i: Int) -> CGPoint { closed ? pts[((i % k) + k) % k] : pts[max(0, min(k - 1, i))] }
            for i in 0..<(closed ? k : k - 1) {
                let a = q(i - 1), b = q(i), c = q(i + 1), e = q(i + 2)
                p.addCurve(to: c, control1: CGPoint(x: b.x + (c.x - a.x) / 6, y: b.y + (c.y - a.y) / 6), control2: CGPoint(x: c.x - (e.x - b.x) / 6, y: c.y - (e.y - b.y) / 6))
            }
        } else { pts.dropFirst().forEach { p.addLine(to: $0) } }
        if n.flag("closed") { p.closeSubpath() }
        return p
    }
    /// The part of a line between two shares of its length.
    static func trimmed(_ p: CGPath, _ a: Double, _ b: Double) -> CGPath {
        let a = max(0, min(1, a)), b = max(0, min(1, b))
        if a <= 0 && b >= 1 { return p }
        let out = CGMutablePath()
        if b <= a { return out }
        var lines: [[CGPoint]] = [], at = CGPoint.zero
        p.applyWithBlock { e in
            let q = e.pointee.points
            func curve(_ n: Int, _ f: (Double) -> CGPoint) { for i in 1...n { lines[lines.count - 1].append(f(Double(i) / Double(n))) } }
            switch e.pointee.type {
            case .moveToPoint: lines.append([q[0]]); at = q[0]
            case .addLineToPoint: lines[lines.count - 1].append(q[0]); at = q[0]
            case .addQuadCurveToPoint: let s = at, c = q[0], z = q[1]; curve(24) { t in CGPoint(x: (1 - t) * (1 - t) * s.x + 2 * t * (1 - t) * c.x + t * t * z.x, y: (1 - t) * (1 - t) * s.y + 2 * t * (1 - t) * c.y + t * t * z.y) }; at = z
            case .addCurveToPoint: let s = at, c = q[0], d = q[1], z = q[2]
                curve(32) { t in let u = 1 - t; return CGPoint(x: u * u * u * s.x + 3 * u * u * t * c.x + 3 * u * t * t * d.x + t * t * t * z.x, y: u * u * u * s.y + 3 * u * u * t * c.y + 3 * u * t * t * d.y + t * t * t * z.y) }; at = z
            case .closeSubpath: if let f = lines.last?.first { lines[lines.count - 1].append(f); at = f }
            @unknown default: break
            }
        }
        let whole = lines.reduce(0.0) { s, l in s + zip(l, l.dropFirst()).reduce(0) { $0 + hypot($1.1.x - $1.0.x, $1.1.y - $1.0.y) } }
        let from = a * whole, to = b * whole
        var gone = 0.0
        for l in lines {
            var open = false
            for (s, e) in zip(l, l.dropFirst()) {
                let d = hypot(e.x - s.x, e.y - s.y), x = max(from, gone), y = min(to, gone + d)
                if d > 0, y > x {
                    func pt(_ v: Double) -> CGPoint { let k = (v - gone) / d; return CGPoint(x: s.x + (e.x - s.x) * k, y: s.y + (e.y - s.y) * k) }
                    if !open { out.move(to: pt(x)); open = true }
                    out.addLine(to: pt(y))
                }
                gone += d
            }
        }
        return out
    }

    // MARK: colour

    func color(_ j: JSON) -> CGColor {
        if let a = j.array, a.count >= 3 { return CGColor(srgbRed: a[0].double ?? 0, green: a[1].double ?? 0, blue: a[2].double ?? 0, alpha: a.count > 3 ? a[3].double ?? 1 : 1) }
        var h = (j.string ?? j["colors"]?.array?.first?.string ?? "#ffffff").replacingOccurrences(of: "#", with: "")
        if h.count < 6 { h = h.map { "\($0)\($0)" }.joined() }
        let v = UInt64(h, radix: 16) ?? 0xffffff, wide = h.count >= 8
        func part(_ s: UInt64) -> CGFloat { CGFloat((v >> s) & 255) / 255 }
        return wide ? CGColor(srgbRed: part(24), green: part(16), blue: part(8), alpha: part(0)) : CGColor(srgbRed: part(16), green: part(8), blue: part(0), alpha: 1)
    }
    private func fill(_ c: CGContext, _ p: CGPath, _ f: JSON, even: Bool = false) {
        guard let kind = f["gradient"]?.string else { c.addPath(p); c.setFillColor(color(f)); c.fillPath(using: even ? .evenOdd : .winding); return }
        let colors = (f["colors"]?.array ?? []).map { color($0) }
        guard colors.count > 1 else { return }
        let stops = f.numbers("stops"), at = (stops.count == colors.count ? stops : colors.indices.map { Double($0) / Double(colors.count - 1) }).map { CGFloat($0) }
        guard let g = CGGradient(colorsSpace: Self.space, colors: colors as CFArray, locations: at) else { return }
        let r = p.boundingBoxOfPath, mid = CGPoint(x: r.midX, y: r.midY), on: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        if r.isNull || r.isEmpty { return }
        c.saveGState(); defer { c.restoreGState() }
        c.addPath(p); c.clip(using: even ? .evenOdd : .winding)
        switch kind {
        case "radial":
            let m = CGPoint(x: r.minX + r.width * f.number("x", 0.5), y: r.minY + r.height * f.number("y", 0.5))
            c.drawRadialGradient(g, startCenter: m, startRadius: 0, endCenter: m, endRadius: f["r"]?.double ?? max(r.width, r.height) / 2, options: on)
        case "sweep":
            // Thin slices, each with its own colour, a little wider than they need to be so that no line shows between them.
            let n = 720, far = hypot(r.width, r.height), turn = f.number("angle", 0) * .pi / 180, parts = colors.map { $0.components ?? [0, 0, 0, 1] }
            for i in 0..<n {
                let k = CGFloat(i) / CGFloat(n), j = max(0, (at.firstIndex { $0 > k } ?? at.count) - 1), e = min(j + 1, at.count - 1), u = e == j ? 0 : min(1, max(0, (k - at[j]) / max(1e-6, at[e] - at[j])))
                let v = (0..<4).map { parts[j][$0] + (parts[e][$0] - parts[j][$0]) * u }, a = turn + Double(k) * 2 * .pi, b = a + 2 * .pi / Double(n) * 1.6
                c.setFillColor(CGColor(srgbRed: v[0], green: v[1], blue: v[2], alpha: v[3]))
                c.move(to: mid); c.addLine(to: CGPoint(x: mid.x + cos(a) * far, y: mid.y + sin(a) * far)); c.addLine(to: CGPoint(x: mid.x + cos(b) * far, y: mid.y + sin(b) * far)); c.closePath(); c.fillPath()
            }
        default:
            // The angle is where it goes to: 0 right, 90 down.
            let q = f.number("angle", 90) * .pi / 180, d = CGPoint(x: cos(q), y: sin(q)), half = (abs(d.x) * r.width + abs(d.y) * r.height) / 2
            c.drawLinearGradient(g, start: CGPoint(x: mid.x - d.x * half, y: mid.y - d.y * half), end: CGPoint(x: mid.x + d.x * half, y: mid.y + d.y * half), options: on)
        }
    }

    // MARK: words

    private func words(_ n: JSON, _ pen: ((CGContext) throws -> Void) throws -> Void, _ mark: (CGRect, String, Double, Bool) -> Void) throws {
        let s = String(n.words("text").prefix(5000)), key = "\(s)|\(n.number("size", 80))|\(n.number("weight", 700))|\(n.words("font"))|\(n.number("spacing", -9))|\(n.number("leading", 1.12))|\(n.words("align"))|\(Type.wrap(n) ?? -1)|\(n.flag("italic"))"
        if s.isEmpty { return }
        let set = settings[key] ?? Type.set(s, n)
        if settings.count > 400 { settings = [:] }
        settings[key] = set
        // x and y are the middle of the block, or with `align` its left or right edge; the first capitals sit evenly about y.
        let w = set.size.width, top = -(set.ascent - set.cap / 2) - (set.size.height - Double(Type.font(n).ascender - Type.font(n).descender)) / 2
        let left = n.words("align", "center") == "left" ? 0 : n.words("align") == "right" ? -w : -w / 2
        let reveal = n["reveal"], how = reveal?.string ?? reveal?.words("how", "rise") ?? "", by = reveal?.words("by", "letter") ?? "letter", k = n["reveal"] == nil ? 1 : reveal?.number("k", 1, 0...1) ?? 1, overlap = reveal?.number("overlap", 0.7, 0...0.98) ?? 0.7
        let count = by == "word" ? set.words : by == "line" ? set.lines : by == "all" ? 1 : set.letters.count, size = n.number("size", 80)
        let moving = n["reveal"] != nil && k < 1
        let hot = n["hot"]?.array?.compactMap(\.intValue) ?? n["hot"]?.intValue.map { [$0] } ?? []
        try pen { c in
            let base = n["fill"] ?? .str("#ffffff"), gradient = base["gradient"] != nil
            let sheet = CGMutablePath()
            for l in set.letters {
                let i = by == "word" ? l.word : by == "line" ? l.line : by == "all" ? 0 : l.index
                // Each has its own stretch of the way, and they overlap.
                let own = 1 / (1 + Double(max(0, count - 1)) * (1 - overlap)), start = Double(i) * own * (1 - overlap), kk = moving ? max(0, min(1, (k - start) / own)) : 1
                var st = n["reveal"] == nil ? Type.State() : Type.arriving(how, kk, size, l.index)
                if let v = n["wave"] { st.dy += sin(v.number("t", 0) * 2 * .pi * v.number("speed", 1) + Double(l.index) * v.number("spread", 0.5)) * v.number("size", size * 0.12) }
                if st.alpha <= 0.001 || st.scale <= 0.001 { continue }
                let mid = CGPoint(x: left + l.x + l.width / 2, y: top + l.y - set.cap / 2)
                var m = CGAffineTransform(translationX: mid.x + st.dx, y: mid.y + st.dy).rotated(by: st.turn * .pi / 180).scaledBy(x: st.scale, y: st.scale * st.stretch)
                m = m.translatedBy(x: -l.width / 2, y: set.cap / 2).scaledBy(x: 1, y: -1)
                guard let p = CTFontCreatePathForGlyph(l.font, l.glyph, nil) else {
                    // Emoji are pictures, not outlines.
                    c.saveGState(); c.concatenate(m); c.setAlpha(st.alpha * n.number("opacity", 1, 0...1)); var g = l.glyph, z = CGPoint.zero; CTFontDrawGlyphs(l.font, &g, &z, 1, c); c.restoreGState(); continue
                }
                let q = CGMutablePath(); q.addPath(p, transform: m)
                if gradient, st.alpha >= 0.999, n["stroke"] == nil { sheet.addPath(q); continue }
                c.saveGState(); c.setAlpha(st.alpha * n.number("opacity", 1, 0...1))
                var one = n; one["trim"] = nil
                if hot.contains(l.word) { one["fill"] = n["hotFill"] ?? .str("#ffd84d") }
                if n["stroke"] != nil, n.flag("outside", true), n["fill"].map({ !$0.isNull }) ?? true {
                    // The outline goes under, so the letters keep their shape.
                    var under = one; under["fill"] = .null; under["width"] = .num(n.number("width", 4) * 2); shape(c, q, under); one["stroke"] = nil
                }
                shape(c, q, one)
                c.restoreGState()
            }
            if !sheet.isEmpty { fill(c, sheet, base) }
        }
        mark(CGRect(x: left, y: top, width: w, height: set.size.height), s, size, moving)
    }
}

/// Outlines as every drawing program writes them.
enum SVG {
    static func path(_ s: String) throws -> CGPath {
        let p = CGMutablePath(), u = Array(s.utf8.prefix(500_000))
        var i = 0, cmd: UInt8 = 0, at = CGPoint.zero, start = CGPoint.zero, last: CGPoint?, lastQ: CGPoint?
        func skip() { while i < u.count, u[i] == 32 || u[i] == 44 || (9...13).contains(u[i]) { i += 1 } }
        func number() throws -> Double {
            skip(); let from = i; var dot = false, e = false
            while i < u.count { let c = u[i]
                if (48...57).contains(c) {} else if c == 46, !dot, !e { dot = true } else if c == 45 || c == 43, i == from || u[i - 1] | 32 == 101 {} else if c | 32 == 101, i > from, !e { e = true } else { break }
                i += 1 }
            guard let d = Double(String(decoding: u[from..<i], as: UTF8.self)), d.isFinite else { throw EditError("that outline cannot be read near character \(from)") }
            return d
        }
        func flag() throws -> Bool { skip(); guard i < u.count, u[i] == 48 || u[i] == 49 else { throw EditError("that outline has a broken arc") }; i += 1; return u[i - 1] == 49 }
        while true {
            skip(); if i >= u.count { break }
            if (65...90).contains(u[i]) || (97...122).contains(u[i]) { cmd = u[i]; i += 1 } else if cmd == 0 { throw EditError("an outline starts with M") }
            let rel = cmd >= 97, o = rel ? at : .zero
            func point() throws -> CGPoint { let x = try number(), y = try number(); return CGPoint(x: o.x + x, y: o.y + y) }
            var c: CGPoint?, q: CGPoint?
            switch cmd | 32 {
            case 109: at = try point(); start = at; p.move(to: at); cmd = rel ? 108 : 76
            case 122: p.closeSubpath(); at = start; cmd = 0; skip(); if i < u.count, !((65...90).contains(u[i]) || (97...122).contains(u[i])) { throw EditError("that outline goes on after it was closed") }; if i < u.count, u[i] | 32 != 109 { p.move(to: at) }
            default:
                if p.isEmpty { throw EditError("an outline starts with M") }
                switch cmd | 32 {
                case 108: at = try point(); p.addLine(to: at)
                case 104: at.x = try number() + o.x; p.addLine(to: at)
                case 118: at.y = try number() + o.y; p.addLine(to: at)
                case 99: let a = try point(), b = try point(); at = try point(); p.addCurve(to: at, control1: a, control2: b); c = b
                case 115: let a = last.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at, b = try point(); at = try point(); p.addCurve(to: at, control1: a, control2: b); c = b
                case 113: let a = try point(); at = try point(); p.addQuadCurve(to: at, control: a); q = a
                case 116: let a = lastQ.map { CGPoint(x: 2 * at.x - $0.x, y: 2 * at.y - $0.y) } ?? at; at = try point(); p.addQuadCurve(to: at, control: a); q = a
                case 97: let rx = abs(try number()), ry = abs(try number()), turn = try number(), large = try flag(), sweep = try flag(), to = try point(); arc(p, at, to, rx, ry, turn, large, sweep); at = to
                default: throw EditError("that outline has an unknown letter")
                }
            }
            last = c; lastQ = q
        }
        return p
    }
    private static func arc(_ p: CGMutablePath, _ a: CGPoint, _ b: CGPoint, _ rx: Double, _ ry: Double, _ turn: Double, _ large: Bool, _ sweep: Bool) {
        if rx < 1e-9 || ry < 1e-9 || a == b { p.addLine(to: b); return }
        let f = turn * .pi / 180, dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2, x = cos(f) * dx + sin(f) * dy, y = -sin(f) * dx + cos(f) * dy
        var rx = rx, ry = ry
        let big = x * x / (rx * rx) + y * y / (ry * ry)
        if big > 1 { rx *= sqrt(big); ry *= sqrt(big) }
        let under = rx * rx * y * y + ry * ry * x * x, k = (large == sweep ? -1.0 : 1.0) * sqrt(max(0, (rx * rx * ry * ry - under) / under)), cx = k * rx * y / ry, cy = -k * ry * x / rx
        let m = CGAffineTransform(translationX: cos(f) * cx - sin(f) * cy + (a.x + b.x) / 2, y: sin(f) * cx + cos(f) * cy + (a.y + b.y) / 2).rotated(by: f).scaledBy(x: rx, y: ry)
        let from = atan2((y - cy) / ry, (x - cx) / rx), to = atan2((-y - cy) / ry, (-x - cx) / rx)
        var d = to - from
        if sweep, d < 0 { d += 2 * .pi } else if !sweep, d > 0 { d -= 2 * .pi }
        p.addRelativeArc(center: .zero, radius: 1, startAngle: from, delta: d, transform: m)
    }
}
