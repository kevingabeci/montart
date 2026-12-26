// The words over the picture: added texts and captions.
import AppKit
import CoreImage
import MontartCore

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

    /// True while some text is meant to stand behind the person.
    func hasBehind(at f: Int) -> Bool { texts.contains { $0.0.behind && f >= $0.1 && f < $0.1 + $0.0.dur } }

    /// `behind` picks the texts that stand behind the person; captions are always in front.
    func image(at f: Int, behind: Bool = false) -> CIImage? {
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
        for (t, at) in texts where t.behind == behind && f >= at && f < at + t.dur {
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
        if !behind, let c = cues.first(where: { f >= $0.at && f < $0.end }), let l = CAPTION_LOOKS[edit.captions.style] {
            let place = edit.captionPlace, caps = edit.captions.caps ?? l.caps
            guard let follow = l.follow else {
                add(Item(text: caps ? c.text.uppercased() : c.text, x: 0.5, y: place.y, share: place.share, weight: l.weight, boxed: l.boxed, color: edit.captions.color)); return out
            }
            let now = c.parts.lastIndex { f >= $0.at } ?? 0
            // The line jumps up a little as it comes in.
            let k = min(1, Double(f - c.at + 1) / max(1, edit.fps * 0.12)), spring = l.lined ? 0.86 + 0.14 * (1 - pow(1 - k, 3)) : 1
            if var i = followed(c.parts.map { caps ? $0.text.uppercased() : $0.text }, now, follow, l, place) {
                if spring < 1 { let cx = size.width / 2, cy = (1 - place.y) * size.height; i = i.transformed(by: CGAffineTransform(translationX: cx, y: cy).scaledBy(x: spring, y: spring).translatedBy(x: -cx, y: -cy)) }
                out = out.map { i.composited(over: $0) } ?? i
            }
        }
        return out
    }

    /// A caption whose spoken word stands out.
    private func followed(_ words: [String], _ now: Int, _ follow: String, _ look: CaptionLook, _ place: (share: Double, y: Double)) -> CIImage? {
        let key = "\(words) \(now) \(follow)" as NSString
        if let i = cache.object(forKey: key) { return i }
        guard let ctx = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let laid = Overlay.laid(words.joined(separator: " "), share: place.share, weight: look.weight, boxed: false, in: size), font = laid.font
        let color = NSColor(hex: edit.captions.color.flatMap { UInt32($0.dropFirst(), radix: 16) } ?? (follow == "box" ? 0xff6a5c : 0xffd84d))
        let storage = NSTextStorage(attributedString: laid.words), manager = NSLayoutManager(), container = NSTextContainer(size: NSSize(width: size.width * 0.9, height: size.height))
        container.lineFragmentPadding = 0
        manager.addTextContainer(container); storage.addLayoutManager(manager)
        let whole = NSRange(location: 0, length: storage.length), start = words.prefix(now).reduce(0) { $0 + ($1 as NSString).length + 1 }
        let said = NSRange(location: min(start, max(0, storage.length - 1)), length: min((words[now] as NSString).length, storage.length - min(start, storage.length)))
        if follow == "color" { storage.addAttribute(.foregroundColor, value: color, range: said) }
        if follow == "light" { storage.addAttribute(.foregroundColor, value: NSColor.white.withAlphaComponent(0.55), range: whole); storage.addAttribute(.foregroundColor, value: NSColor.white, range: said) }
        manager.ensureLayout(for: container)
        let used = manager.usedRect(for: container), origin = NSPoint(x: (size.width - size.width * 0.9) / 2, y: place.y * size.height - used.height / 2)
        // Text is laid out from the top down.
        ctx.translateBy(x: 0, y: size.height); ctx.scaleBy(x: 1, y: -1)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
        if follow == "box" {
            let r = manager.boundingRect(forGlyphRange: manager.glyphRange(forCharacterRange: said, actualCharacterRange: nil), in: container).offsetBy(dx: origin.x, dy: origin.y).insetBy(dx: -font * 0.16, dy: -font * 0.02)
            color.setFill(); NSBezierPath(roundedRect: r, xRadius: font * 0.2, yRadius: font * 0.2).fill()
        }
        if look.lined {
            // A dark outline first, wide enough to read on any picture, then the letters over it.
            let line = NSTextStorage(attributedString: storage), lm = NSLayoutManager(), box = NSTextContainer(size: container.size)
            box.lineFragmentPadding = 0; lm.addTextContainer(box); line.addLayoutManager(lm)
            line.addAttributes([.strokeWidth: 22, .strokeColor: NSColor.black], range: NSRange(location: 0, length: line.length))
            lm.ensureLayout(for: box)
            ctx.setLineJoin(.round)
            lm.drawGlyphs(forGlyphRange: lm.glyphRange(for: box), at: origin)
        }
        manager.drawGlyphs(forGlyphRange: manager.glyphRange(for: container), at: origin)
        NSGraphicsContext.restoreGraphicsState()
        guard let cg = ctx.makeImage() else { return nil }
        let image = CIImage(cgImage: cg)
        cache.setObject(image, forKey: key)
        return image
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
        let w: NSFont.Weight = weight >= 900 ? .black : weight >= 800 ? .heavy : weight >= 700 ? .bold : weight >= 600 ? .semibold : .regular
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

extension Edit {
    /// How large the captions are and how far down they stand, after the person's own changes.
    var captionPlace: (share: Double, y: Double) {
        let l = CAPTION_LOOKS[captions.style] ?? CAPTION_LOOKS["phrase"]!
        return (l.size * (captions.size ?? 1), captions.y ?? l.y)
    }
}
