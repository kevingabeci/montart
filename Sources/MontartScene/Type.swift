// Sets words: their size, their lines, and each letter on its way in.
import AppKit
import CoreText
import MontartCore

enum Type {
    static func font(_ o: JSON) -> NSFont {
        let size = o.number("size", 80, 1...4000), n = o.number("weight", 700, 100...900)
        let weights: [(Double, NSFont.Weight)] = [(100, .ultraLight), (200, .thin), (300, .light), (400, .regular), (500, .medium), (600, .semibold), (700, .bold), (800, .heavy), (900, .black)]
        let w = weights.min { abs($0.0 - n) < abs($1.0 - n) }!.1
        let base: NSFont
        switch o.words("font", "sans") {
        case "sans": base = .systemFont(ofSize: size, weight: w)
        case "mono": base = .monospacedSystemFont(ofSize: size, weight: w)
        case "round", "serif":
            let d = NSFont.systemFont(ofSize: size, weight: w).fontDescriptor.withDesign(o.words("font") == "round" ? .rounded : .serif)
            base = d.flatMap { NSFont(descriptor: $0, size: size) } ?? .systemFont(ofSize: size, weight: w)
        case let name:
            let d = NSFontDescriptor(fontAttributes: [.family: name, .traits: [NSFontDescriptor.TraitKey.weight: w.rawValue]])
            base = NSFont(name: name, size: size) ?? NSFont(descriptor: d, size: size) ?? .systemFont(ofSize: size, weight: w)
        }
        return o.flag("italic") ? NSFontManager.shared.convert(base, toHaveTrait: .italicFontMask) : base
    }

    struct Letter { var glyph: CGGlyph; var font: CTFont; var x: Double; var y: Double; var width: Double; var word: Int; var line: Int; var index: Int; var color: CGColor? = nil }
    struct Setting { var letters: [Letter] = []; var size = CGSize.zero; var words = 0; var lines = 0; var ascent = 0.0; var cap = 0.0 }

    /// Lines broken at `width`, with x from the left edge of the block and y down to each baseline.
    static func set(_ s: String, _ o: JSON) -> Setting {
        let f = font(o), size = Double(f.pointSize), spacing = o.number("spacing", size > 60 ? -0.02 : 0, -0.5...5) * size
        let a = NSAttributedString(string: s, attributes: [.font: f, .kern: spacing, .ligature: spacing == 0 ? 1 : 0])
        let setter = CTTypesetterCreateWithAttributedString(a), all = s as NSString, wide = wrap(o) ?? .infinity
        var out = Setting(), at = 0, lines: [(CTLine, NSRange, Double)] = []
        while at < all.length, lines.count < 400 {
            // A line ends where the script says so, or where it is full.
            let rest = NSRange(location: at, length: all.length - at), stop = all.range(of: "\n", range: rest)
            let most = stop.location == NSNotFound ? rest.length : stop.location - at
            var n = wide.isFinite ? min(most, CTTypesetterSuggestLineBreak(setter, at, max(1, wide))) : most
            if n == 0 && most > 0 { n = 1 }
            let r = NSRange(location: at, length: n), l = CTTypesetterCreateLine(setter, CFRange(location: at, length: n))
            lines.append((l, r, max(0, CTLineGetTypographicBounds(l, nil, nil, nil) - CTLineGetTrailingWhitespaceWidth(l) - (n > 0 ? spacing : 0))))
            at += n
            if at < all.length, all.character(at: at) == 10 { at += 1 }
        }
        let leading = o.number("leading", 1.12, 0.3...5) * size, ascent = Double(f.ascender), descent = -Double(f.descender)
        let width = lines.map(\.2).max() ?? 0
        out.size = CGSize(width: width, height: ascent + descent + leading * Double(max(0, lines.count - 1)))
        out.ascent = ascent; out.cap = Double(f.capHeight); out.lines = lines.count
        var word = 0, index = 0
        for (i, (l, _, w)) in lines.enumerated() {
            let left = o.words("align", "center") == "left" ? 0 : o.words("align") == "right" ? width - w : (width - w) / 2
            for run in CTLineGetGlyphRuns(l) as! [CTRun] {
                let n = CTRunGetGlyphCount(run), font = (CTRunGetAttributes(run) as NSDictionary)[kCTFontAttributeName as String] as! CTFont
                var glyphs = [CGGlyph](repeating: 0, count: n), places = [CGPoint](repeating: .zero, count: n), steps = [CGSize](repeating: .zero, count: n), from = [CFIndex](repeating: 0, count: n)
                let whole = CFRange(location: 0, length: 0)
                CTRunGetGlyphs(run, whole, &glyphs); CTRunGetPositions(run, whole, &places); CTRunGetAdvances(run, whole, &steps); CTRunGetStringIndices(run, whole, &from)
                for k in 0..<n {
                    let c = all.character(at: from[k])
                    if c == 32 || c == 10 || c == 160 { word += 1; continue }
                    out.letters.append(Letter(glyph: glyphs[k], font: font, x: left + places[k].x, y: ascent + leading * Double(i), width: steps[k].width - spacing, word: word, line: i, index: index))
                    index += 1
                }
            }
            word += 1
        }
        // Words counted without the gaps.
        var seen: [Int: Int] = [:]
        for k in out.letters.indices { let w = out.letters[k].word; if seen[w] == nil { seen[w] = seen.count }; out.letters[k].word = seen[w]! }
        out.words = seen.count
        return out
    }
    /// Where lines break. `width` says it too, as long as it is not the thickness of an outline.
    static func wrap(_ o: JSON) -> Double? { (o["wrap"] ?? (o["stroke"].map { !$0.isNull } ?? false ? nil : o["width"]))?.double.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } }
    static func box(_ s: String, _ o: JSON) -> CGSize { set(s, o).size }

    /// How a letter stands while it comes in. `k` is 0 when not yet there and 1 when settled.
    struct State { var dx = 0.0, dy = 0.0, scale = 1.0, turn = 0.0, alpha = 1.0, stretch = 1.0 }
    static func arriving(_ how: String, _ k: Double, _ size: Double, _ index: Int) -> State {
        let out = 1 - pow(1 - k, 4), back = 1 + 2.70158 * pow(k - 1, 3) + 1.70158 * pow(k - 1, 2)
        var s = State()
        switch how {
        case "fade": s.alpha = k
        case "rise": s.dy = (1 - out) * size * 0.9; s.alpha = min(1, k * 2.5)
        case "drop": s.dy = -(1 - out) * size * 0.9; s.alpha = min(1, k * 2.5)
        case "pop": s.scale = max(0, back); s.alpha = min(1, k * 4)
        case "zoom": s.scale = 1 + (1 - out) * 1.6; s.alpha = min(1, k * 2)
        case "spin": s.turn = (1 - out) * -90; s.scale = out; s.alpha = min(1, k * 2)
        case "slide": s.dx = -(1 - out) * size * 1.2; s.alpha = min(1, k * 2)
        case "flip": s.stretch = max(0.001, out); s.alpha = min(1, k * 3)
        case "type": s.alpha = k > 0 ? 1 : 0
        case "scatter": s.dx = (1 - out) * sin(Double(index) * 12.9) * size * 3; s.dy = (1 - out) * cos(Double(index) * 78.2) * size * 3; s.turn = (1 - out) * sin(Double(index) * 4.1) * 180; s.alpha = min(1, k * 2)
        default: s.alpha = k > 0 ? 1 : 0
        }
        return s
    }
}
