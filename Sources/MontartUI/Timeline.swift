// The timeline. The whole film is drawn twice, bright and dim, only when something changes; each
// frame of playback then just lays the bright copy over the dim one up to the playhead.
import AppKit
import MontartCore
import SwiftUI

struct TimelinePanel: NSViewRepresentable {
    @ObservedObject var model: Model
    func makeNSView(context: Context) -> TimelineView { TimelineView(model: model) }
    func updateNSView(_ view: TimelineView, context: Context) { view.refresh() }
}

@MainActor final class TimelineView: NSView {
    unowned let model: Model
    private let labelWidth: CGFloat = 92
    private var zoomLevel = 1.0       // 1 fits the whole film
    private var offset = 0.0          // first edited frame shown
    private var bright: CGImage?, dim: CGImage?
    private var signature = ""
    private var link: CADisplayLink?
    private var drawnHead = -1.0
    private var zoomSerial = 0
    private var snapLine: Int?
    private var readout: String?
    private var drag: Drag?

    private enum Drag {
        case scrub
        case mark(Int)
        case trim(clip: String, edge: String, from: Int, to: Int)
        case move(clip: String, index: Int)
        case slip(clip: String, start: CGFloat, by: Int)
        case roll(clip: String, start: CGFloat, by: Int)
        case clip(String, start: CGFloat)
        case sound(id: String, grab: Double, at: Int)
        case over(id: String, grab: Double, at: Int)
        case overEdge(id: String, start: Bool, at: Int, dur: Int, inF: Int)
    }
    private struct Lane { var kind: String; var name: String; var y: CGFloat; var height: CGFloat }

    init(model: Model) {
        self.model = model
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel("Timeline")
        registerForDraggedTypes([.string, .fileURL])
    }
    required init?(coder: NSCoder) { nil }
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        link?.invalidate(); link = nil
        if window != nil {
            link = displayLink(target: self, selector: #selector(step))
            link?.add(to: .main, forMode: .common)
        }
    }
    @objc private func step() {
        let head = model.liveFrame
        if abs(head - drawnHead) > 0.01 {
            // Turn the page when the playhead leaves the view.
            if model.playing, zoomLevel > 1, head < offset || head > offset + span * 0.96 { offset = clampOffset(head - span * 0.05); signature = "" }
            needsDisplay = true
        }
    }
    func refresh() {
        if model.zoomTick.serial != zoomSerial {
            zoomSerial = model.zoomTick.serial
            let f = model.zoomTick.factor
            setZoom(f == 0 ? 1 : zoomLevel * f, around: model.liveFrame)
        }
        needsDisplay = true
    }

    // MARK: geometry

    private var total: Double { Double(max(1, model.total)) }
    private var span: Double { total / zoomLevel }
    private var trackWidth: CGFloat { max(1, bounds.width - labelWidth - 12) }
    private var perFrame: Double { Double(trackWidth) / span }
    private func x(_ f: Double) -> CGFloat { labelWidth + CGFloat((f - offset) * perFrame) }
    private func frameAt(_ px: CGFloat) -> Double { offset + Double(px - labelWidth) / perFrame }
    private func clampOffset(_ o: Double) -> Double { max(0, min(total - span, o)) }
    private func setZoom(_ z: Double, around f: Double) {
        let at = x(f)
        let maxZoom = max(1, total * 24 / Double(trackWidth)) // up to 24 points a frame
        zoomLevel = max(1, min(maxZoom, z))
        offset = clampOffset(f - Double(max(0, min(trackWidth, at - labelWidth))) / perFrame)
        signature = ""
        needsDisplay = true
    }

    /// Overlays in rows, so that none covers another. At most four rows are drawn; the rest share the last.
    private func overRows() -> [[(FilmOverlay, Int)]] {
        guard let e = model.shown else { return [] }
        var rows: [[(FilmOverlay, Int)]] = []
        for v in e.overlays {
            guard let at = e.anchorAt(clip: v.clip, f: v.f) else { continue }
            let i = rows.firstIndex { $0.allSatisfy { at >= $0.1 + $0.0.dur || at + v.dur <= $0.1 } } ?? (rows.count < 4 ? rows.count : 3)
            if i == rows.count { rows.append([]) }
            rows[i].append((v, at))
        }
        return rows
    }

    private func lanes() -> [Lane] {
        var list: [Lane] = [], y: CGFloat = 34
        func add(_ kind: String, _ name: String, _ h: CGFloat) { list.append(Lane(kind: kind, name: name, y: y, height: h)); y += h + 6 }
        let e = model.shown
        let chapters = !model.chapters.isEmpty, text = !(e?.texts.isEmpty ?? true) || (e?.captions.on ?? false)
        if chapters { add("chapters", "Chapters", 16) }
        let layers = model.layers, sounds = !(e?.sounds.isEmpty ?? true)
        // The picture gives way when there are more lanes than room.
        let rows = overRows().count
        let rest = y + CGFloat(rows) * 20 + (text ? 22 : 0) + (sounds ? 24 : 0) + CGFloat(layers.count) * 22 + 6
        // What lies over the picture stands above it, the front one on top.
        for i in (0..<rows).reversed() { add("over:\(i)", i == rows - 1 ? "Over" : "", 14) }
        add("picture", "Picture", max(30, min(60, bounds.height - rest - 6)))
        if text { add("text", "Text", 16) }
        if sounds { add("sounds", "Added", 18) }
        let left = bounds.height - y - 6 - CGFloat(layers.count) * 6
        let h = max(16, min(layers.count == 1 ? 110 : 42, left / CGFloat(max(1, layers.count))))
        for l in layers { add("layer:\(l)", model.layerName(l), h) }
        return list
    }

    // MARK: drawing

    private func currentSignature() -> String {
        "\(model.drawTick)|\(bounds.size)|\(zoomLevel)|\(offset)|\(window?.backingScaleFactor ?? 2)|\(model.shown?.rev ?? 0)|\(model.total)|\(model.notes.count)|\(model.selectedNote ?? "")|\(model.selectedClip ?? "")|\(model.selectedOverlay ?? "")|\(model.bin.count)|\(model.viewing)|\(model.peaks.count)|\(model.mark.map { "\($0)" } ?? "")|\(model.markIn ?? -1)|\(model.loop.map { "\($0)" } ?? "")|\(model.chapters.count)"
    }

    override func draw(_ dirtyRect: NSRect) {
        guard model.shown != nil else { return }
        let s = currentSignature()
        if s != signature || bright == nil {
            signature = s
            bright = render(dimmed: false)
            dim = render(dimmed: true)
        }
        guard let ctx = NSGraphicsContext.current?.cgContext, let bright, let dim else { return }
        let head = model.liveFrame
        drawnHead = head
        let hx = x(head)
        func put(_ image: CGImage) {
            ctx.saveGState(); ctx.translateBy(x: 0, y: bounds.height); ctx.scaleBy(x: 1, y: -1)
            ctx.draw(image, in: bounds)
            ctx.restoreGState()
        }
        put(dim)
        ctx.saveGState()
        ctx.clip(to: CGRect(x: 0, y: 0, width: max(labelWidth, hx), height: bounds.height))
        put(bright)
        ctx.restoreGState()
        if let line = snapLine {
            NSColor.systemYellow.setFill()
            NSRect(x: x(Double(line)), y: 24, width: 1, height: bounds.height - 28).fill()
        }
        if hx >= labelWidth - 1 && hx <= bounds.width {
            NSColor.white.setFill()
            NSRect(x: hx - 1, y: 20, width: 2, height: bounds.height - 22).fill()
            NSBezierPath(roundedRect: NSRect(x: hx - 5, y: 15, width: 10, height: 14), xRadius: 4, yRadius: 4).fill()
        }
        if let readout { text(readout, at: NSPoint(x: min(bounds.width - 120, hx + 10), y: 6), color: .systemYellow, weight: .semibold) }
    }

    private func text(_ s: String, at: NSPoint, color: NSColor, size: CGFloat = 12, weight: NSFont.Weight = .regular) {
        (s as NSString).draw(at: at, withAttributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight), .foregroundColor: color])
    }

    private func render(dimmed: Bool) -> CGImage? {
        let scale = window?.backingScaleFactor ?? 2
        guard bounds.width > 100, bounds.height > 60, let e = model.shown,
              let ctx = CGContext(data: nil, width: Int(bounds.width * scale), height: Int(bounds.height * scale), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        else { return nil }
        ctx.scaleBy(x: scale, y: -scale)
        ctx.translateBy(x: 0, y: -bounds.height)
        NSGraphicsContext.saveGraphicsState()
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)

        let fps = e.fps, lanes = lanes(), placed = e.placed
        for lane in lanes { text(lane.name, at: NSPoint(x: 16, y: lane.y + lane.height / 2 - 7), color: NSColor(hex: 0xb8b8be), weight: .medium) }
        ctx.saveGState()
        ctx.clip(to: CGRect(x: labelWidth, y: 0, width: trackWidth, height: bounds.height))

        // Ruler: a label about every 80 points, in whole steps of time.
        let perSecond = perFrame * fps
        let steps: [Double] = [1 / fps, 5 / fps, 10 / fps, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600, 14400]
        let step = steps.first { $0 * perSecond >= 76 } ?? 36000
        var t = floor(offset / fps / step) * step
        while t * fps <= offset + span {
            let px = x(t * fps)
            NSColor(hex: 0x8e8e94).setFill(); NSRect(x: px, y: 17, width: 1, height: 8).fill()
            NSColor(hex: 0x3a3a3e).setFill()
            for i in 1..<5 { NSRect(x: px + CGFloat(Double(i) * step / 5 * perSecond), y: 21, width: 1, height: 4).fill() }
            let label = step < 1 ? "\(clockText(t)):\(String(format: "%02d", jsRound((t - floor(t)) * fps)))" : clockText(t)
            text(label, at: NSPoint(x: px + 4, y: 3), color: NSColor(hex: 0xa9a9b0), size: 11)
            t += step
        }

        func visible(_ a: Int, _ b: Int) -> Bool { Double(b) >= offset && Double(a) <= offset + span }
        for lane in lanes {
            switch lane.kind {
            case "chapters":
                for (i, c) in model.chapters.enumerated() {
                    let end = i + 1 < model.chapters.count ? model.chapters[i + 1].at : model.media[model.viewing]?.duration ?? c.at + 1
                    guard let a = e.toEdited(model.viewing, (c.at * fps).rounded()).first else { continue }
                    let b = e.toEdited(model.viewing, (end * fps).rounded() - 1).first ?? min(e.total, a + jsRound(max(0, min(1e7, end - c.at)) * fps))
                    let r = NSRect(x: x(Double(a)), y: lane.y, width: max(2, x(Double(b)) - x(Double(a)) - 2), height: lane.height)
                    NSColor.white.withAlphaComponent(0.1).setFill(); NSBezierPath(roundedRect: r, xRadius: 4, yRadius: 4).fill()
                    if r.width > 40 {
                        ctx.saveGState(); ctx.clip(to: r.insetBy(dx: 4, dy: 0))
                        text(c.label, at: NSPoint(x: r.minX + 5, y: r.minY + 1), color: .white, size: 11)
                        ctx.restoreGState()
                    }
                }
            case "picture":
                for p in placed where visible(p.at, p.end) {
                    let r = NSRect(x: x(Double(p.at)), y: lane.y, width: max(1, x(Double(p.end)) - x(Double(p.at)) - (placed.count > 1 ? 2 : 0)), height: lane.height)
                    ctx.saveGState()
                    NSBezierPath(roundedRect: r, xRadius: 6, yRadius: 6).addClip()
                    NSColor(hex: 0x232326).setFill(); r.fill()
                    if let m = model.media[p.clip.src] {
                        let w = max(20, lane.height * m.size.width / max(1, m.size.height))
                        var i = max(0, Int(max(0, labelWidth - r.minX) / w))
                        while CGFloat(i) * w < r.width && r.minX + CGFloat(i) * w < bounds.width {
                            let tile = NSRect(x: r.minX + CGFloat(i) * w, y: lane.y, width: w + 0.5, height: lane.height)
                            let source = (Double(p.clip.inF) + (frameAt(tile.midX) - Double(p.at)) * p.clip.rate) / fps
                            // Frames are asked for on a coarse grid so zooming reuses them.
                            let grid = max(0.1, min(10, pow(2, (log2(Double(w) / perSecond)).rounded(.down))))
                            if let image = model.thumbs.image(m.url, max(0, min(m.duration - 0.05, (source / grid).rounded() * grid))) {
                                NSImage(cgImage: image, size: tile.size).draw(in: tile, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                            }
                            i += 1
                        }
                    }
                    ctx.restoreGState()
                    var badge: [String] = []
                    if let s = p.clip.speed, p.clip.hold == nil { badge.append("\(s)x") }
                    if p.clip.zoom != nil { badge.append("Zoom") }
                    if p.clip.hold != nil { badge.append("Held") }
                    if isMedia(p.clip.src) { badge.append(model.media[p.clip.src]?.label ?? "Added") } else if p.clip.src != e.base { badge.append("Version \(p.clip.src.dropFirst())") }
                    if !badge.isEmpty && r.width > 60 {
                        let s = badge.joined(separator: ", ")
                        NSColor.black.withAlphaComponent(0.75).setFill()
                        NSBezierPath(roundedRect: NSRect(x: r.minX + 4, y: r.maxY - 20, width: min(r.width - 8, CGFloat(s.count) * 7 + 10), height: 16), xRadius: 4, yRadius: 4).fill()
                        text(s, at: NSPoint(x: r.minX + 9, y: r.maxY - 19), color: .white, size: 11)
                    }
                    if let t = p.clip.enter, JOINS.contains(t.type), p.index > 0 {
                        // The two pictures cross here.
                        let j = NSRect(x: r.minX, y: r.minY, width: min(r.width, CGFloat(Double(Edit.joinLength(p)) * perFrame)), height: r.height), path = NSBezierPath()
                        path.move(to: NSPoint(x: j.minX, y: j.maxY)); path.line(to: NSPoint(x: j.maxX, y: j.minY)); path.line(to: NSPoint(x: j.minX, y: j.minY)); path.close()
                        NSColor.white.withAlphaComponent(0.35).setFill(); path.fill()
                    }
                    if model.selectedClip == p.clip.id {
                        NSColor.white.setStroke()
                        let path = NSBezierPath(roundedRect: r.insetBy(dx: 1, dy: 1), xRadius: 6, yRadius: 6); path.lineWidth = 2; path.stroke()
                    }
                }
                for l in e.locks {
                    for p in placed where p.clip.src == l.src {
                        let a = max(p.clip.inF, l.inF), b = min(p.clip.out, l.out)
                        if a >= b { continue }
                        NSColor.systemYellow.setFill()
                        let from = Double(p.at) + Double(a - p.clip.inF) / p.clip.rate, to = Double(p.at) + Double(b - p.clip.inF) / p.clip.rate
                        NSRect(x: x(from), y: lane.y - 3, width: x(to) - x(from), height: 2).fill()
                    }
                }
            case "text":
                for item in e.texts {
                    guard let a = e.anchorAt(clip: item.clip, f: item.f), visible(a, a + item.dur) else { continue }
                    let r = NSRect(x: x(Double(a)), y: lane.y, width: max(3, x(Double(a + item.dur)) - x(Double(a))), height: lane.height)
                    NSColor(hex: 0x6b5bd2).setFill(); NSBezierPath(roundedRect: r, xRadius: 4, yRadius: 4).fill()
                    if r.width > 30 { ctx.saveGState(); ctx.clip(to: r); text(item.text, at: NSPoint(x: r.minX + 4, y: r.minY + 1), color: .white, size: 11); ctx.restoreGState() }
                }
                for c in e.captionCues(model.words) where visible(c.at, c.end) {
                    NSColor.white.withAlphaComponent(0.35).setFill()
                    NSRect(x: x(Double(c.at)), y: lane.y + lane.height - 4, width: max(1, x(Double(c.end)) - x(Double(c.at)) - 1), height: 3).fill()
                }
            case let k where k.hasPrefix("over:"):
                let rows = overRows()
                guard let i = Int(k.dropFirst(5)), rows.indices.contains(i) else { break }
                for (item, start) in rows[i] {
                    var a = start, dur = item.dur
                    if case .over(let id, _, let at) = drag, id == item.id { a = at }
                    if case .overEdge(let id, _, let at, let d, _) = drag, id == item.id { a = at; dur = d }
                    let end = min(e.total, a + dur)
                    if !visible(a, end) { continue }
                    let r = NSRect(x: x(Double(a)), y: lane.y, width: max(5, x(Double(end)) - x(Double(a)) - 1), height: lane.height)
                    NSColor(hex: item.kind == "media" ? 0x2f8f83 : 0x8a6a2f).setFill()
                    NSBezierPath(roundedRect: r, xRadius: 4, yRadius: 4).fill()
                    if r.width > 30 { ctx.saveGState(); ctx.clip(to: r.insetBy(dx: 3, dy: 0)); text(model.title(item), at: NSPoint(x: r.minX + 5, y: r.minY), color: .white, size: 11); ctx.restoreGState() }
                    if model.selectedOverlay == item.id {
                        NSColor.white.setStroke()
                        let path = NSBezierPath(roundedRect: r.insetBy(dx: 0.75, dy: 0.75), xRadius: 4, yRadius: 4); path.lineWidth = 1.5; path.stroke()
                    }
                }
            case "sounds":
                // The beats, as fine lines behind the music, once they are far enough apart to be of use.
                let beats = model.beatFrames(e)
                if beats.count > 1, CGFloat(Double(beats[1] - beats[0]) * perFrame) > 5 {
                    NSColor(hex: 0x8ab4ff).withAlphaComponent(0.45).setFill()
                    for b in beats where visible(b, b + 1) { NSRect(x: x(Double(b)), y: lane.y, width: 1, height: lane.height).fill() }
                }
                for item in e.sounds.sorted(by: { a, _ in a.kind == "music" }) {
                    guard var a = e.anchorAt(clip: item.clip, f: item.f) else { continue }
                    if case .sound(let id, _, let at) = drag, id == item.id { a = at }
                    let end = min(e.total, a + item.dur)
                    if !visible(a, end) { continue }
                    // Music lies along the bottom so that the short sounds over it can still be seen and held.
                    let music = item.kind == "music"
                    let r = NSRect(x: x(Double(a)), y: lane.y + (music ? 11 : 0), width: max(4, x(Double(end)) - x(Double(a))), height: music ? 7 : 11)
                    (music ? NSColor(hex: 0x8ab4ff) : item.kind == "fx" ? NSColor(hex: 0xffb38a) : .white).setFill()
                    NSBezierPath(roundedRect: r, xRadius: 3, yRadius: 3).fill()
                }
            default:
                let layer = String(lane.kind.dropFirst(6))
                (layer == "music" ? NSColor(hex: 0x8ab4ff) : layer == "fx" ? NSColor(hex: 0xffb38a) : layer == "beds" ? NSColor(hex: 0x9fe0b0) : .white).setFill()
                let points = e.points(of: layer)
                let muted = e.layers[layer]!.mute || (model.solo != nil && model.solo != layer)
                var px = labelWidth
                var index = 0
                while px < labelWidth + trackWidth {
                    let a = frameAt(px), b = frameAt(px + 4)
                    px += 4
                    if a < 0 || a >= total { continue }
                    while index < placed.count - 1 && a >= Double(placed[index].end) { index += 1 }
                    let p = placed[index]
                    guard let pk = model.peaks["\(p.clip.src)/\(layer)"], !pk.isEmpty else { continue }
                    let from = (Double(p.clip.inF) + (a - Double(p.at)) * p.clip.rate) / fps * 100
                    let to = (Double(p.clip.inF) + (b - Double(p.at)) * p.clip.rate) / fps * 100
                    let i = max(0, min(pk.count - 1, Int(from))), j = max(i, min(pk.count - 1, Int(to)))
                    var top: Float = 0
                    for k in i...j { top = max(top, pk[k]) }
                    let gain = muted ? 0 : min(1.4, pow(10, max(-60, e.gain(layer, at: a, points: points)) / 20))
                    let h = min(lane.height, max(1.5, CGFloat(Double(top).squareRoot() * gain) * lane.height))
                    NSBezierPath(roundedRect: NSRect(x: px - 4, y: lane.y + (lane.height - h) / 2, width: 2.5, height: h), xRadius: 1.2, yRadius: 1.2).fill()
                }
                for p in points {
                    NSColor.white.setFill()
                    let y = lane.y + lane.height * CGFloat(min(1, max(0, (12 - p.db) / 52)))
                    NSBezierPath(ovalIn: NSRect(x: x(Double(p.at)) - 4, y: y - 4, width: 8, height: 8)).fill()
                }
            }
        }

        if let m = model.mark {
            NSColor.coral.withAlphaComponent(0.2).setFill()
            NSRect(x: x(Double(m.from)), y: 24, width: x(Double(m.to)) - x(Double(m.from)), height: bounds.height - 28).fill(using: .sourceOver)
        }
        for f in [model.markIn, model.markOut].compactMap({ $0 }) { NSColor.coral.setFill(); NSRect(x: x(Double(f)), y: 14, width: 2, height: bounds.height - 18).fill() }
        if let l = model.loop {
            NSColor.white.withAlphaComponent(0.6).setFill()
            NSRect(x: x(Double(l.from)), y: 26, width: x(Double(l.to)) - x(Double(l.from)), height: 2).fill()
        }
        // Where the film itself changes shot.
        NSColor.white.withAlphaComponent(0.25).setFill()
        for t in model.cuts[model.viewing] ?? [] {
            if let f = e.toEdited(model.viewing, (t * fps).rounded()).first { NSRect(x: x(Double(f)), y: 29, width: 1, height: 3).fill() }
        }
        let pictureTop = lanes.first { $0.kind == "picture" }?.y ?? 34
        for n in model.shownNotes {
            guard let f = model.editedFrame(n), visible(f, f) else { continue }
            let px = x(Double(f)), on = model.selectedNote == n.id
            (n.status == "fixed" ? NSColor.systemGreen : NSColor.coral).setFill()
            NSRect(x: px - 1, y: pictureTop - 4, width: 2, height: bounds.height - pictureTop - 4).fill()
            let r: CGFloat = on ? 6 : 4
            NSBezierPath(ovalIn: NSRect(x: px - r, y: pictureTop - 5 - r, width: r * 2, height: r * 2)).fill()
            if let end = n.end, let g = e.toEdited(n.version, (end * fps).rounded() - 1).first, g > f {
                NSColor.coral.withAlphaComponent(0.55).setFill()
                NSRect(x: px, y: pictureTop - 6, width: x(Double(g)) - px, height: 3).fill()
            }
        }
        ctx.restoreGState()
        if dimmed {
            ctx.setBlendMode(.destinationOut)
            ctx.setFillColor(NSColor.black.withAlphaComponent(0.55).cgColor)
            ctx.fill(CGRect(x: labelWidth, y: 32, width: trackWidth, height: bounds.height - 32))
        }
        return ctx.makeImage()
    }

    // MARK: pointer

    private func snap(_ f: Double, skip: Int? = nil) -> Int {
        let raw = Int(f.rounded())
        snapLine = nil
        guard model.snapping, !NSEvent.modifierFlags.contains(.command), let e = model.shown else { return raw }
        var targets = model.boundaries + [model.frame]
        targets += model.shownNotes.compactMap { model.editedFrame($0) }
        targets += e.words(model.words).flatMap { [$0.at, $0.end] }
        targets += model.beatFrames(e)
        for v in e.overlays where v.id != model.selectedOverlay { if let at = e.anchorAt(clip: v.clip, f: v.f) { targets += [at, at + v.dur] } }
        let near = targets.filter { $0 != skip && abs(Double($0) - f) * perFrame < 7 }.min { abs(Double($0) - f) < abs(Double($1) - f) }
        if let near { snapLine = near; return near }
        return raw
    }

    private var held: CGFloat?
    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        guard let e = model.shown else { return }
        let p = convert(event.locationInWindow, from: nil), f = frameAt(p.x)
        if p.x < labelWidth { return }
        let all = lanes()
        let lane = all.first { p.y >= $0.y - 3 && p.y <= $0.y + $0.height + 3 }
        if event.modifierFlags.contains(.shift) {
            let a = max(0, min(e.total - 1, Int(f)))
            drag = .mark(a); model.markIn = a; model.markOut = a + 1
            return
        }
        // A note marker sits just above the picture.
        let pictureTop = all.first { $0.kind == "picture" }?.y ?? 34
        if p.y < pictureTop, p.y > pictureTop - 14,
           let n = model.shownNotes.first(where: { model.editedFrame($0).map { abs(x(Double($0)) - p.x) < 8 } ?? false }) {
            model.select(note: n); model.tab = .notes; return
        }
        if lane?.kind == "picture", model.canEdit, let c = e.placed.first(where: { f >= Double($0.at) && f < Double($0.end) }) {
            if event.modifierFlags.contains(.command), let left = e.placed.first(where: { $0.end < e.total && abs(x(Double($0.end)) - p.x) < 9 }) {
                drag = .roll(clip: left.clip.id, start: p.x, by: 0); return
            }
            if abs(x(Double(c.at)) - p.x) < 7 { drag = .trim(clip: c.clip.id, edge: "in", from: c.clip.inF, to: c.clip.inF); return }
            if abs(x(Double(c.end)) - p.x) < 7 { drag = .trim(clip: c.clip.id, edge: "out", from: c.clip.out, to: c.clip.out); return }
            if event.modifierFlags.contains(.option) { drag = .slip(clip: c.clip.id, start: p.x, by: 0); return }
            model.selectedClip = c.clip.id; model.selectedOverlay = nil
            model.pause(); model.seek(Int(f))
            drag = .clip(c.clip.id, start: p.x)
            needsDisplay = true
            return
        }
        if let k = lane?.kind, k.hasPrefix("over:"), model.canEdit, let i = Int(k.dropFirst(5)) {
            let rows = overRows()
            if rows.indices.contains(i), let (v, at) = rows[i].last(where: { p.x >= x(Double($0.1)) - 4 && p.x <= x(Double($0.1 + $0.0.dur)) + 4 }) {
                model.selectedOverlay = v.id; model.selectedClip = nil; model.tab = .media
                let a = x(Double(at)), b = x(Double(min(e.total, at + v.dur)))
                if b - a > 16, abs(p.x - a) < 6 || abs(p.x - b) < 6 { drag = .overEdge(id: v.id, start: abs(p.x - a) < 6, at: at, dur: v.dur, inF: v.inF) }
                else { drag = .over(id: v.id, grab: f - Double(at), at: at) }
                held = p.x
                model.pause()
                if model.frame < at || model.frame >= at + v.dur { model.seek(max(at, min(at + v.dur - 1, Int(f)))) }
                needsDisplay = true
                return
            }
        }
        if lane?.kind == "sounds", model.canEdit {
            let low = p.y - (lane?.y ?? 0) >= 11
            if let s = e.sounds.last(where: { s in (s.kind == "music") == low && (e.anchorAt(clip: s.clip, f: s.f).map { p.x >= x(Double($0)) - 3 && p.x <= x(Double($0 + s.dur)) + 3 } ?? false) }), let at = e.anchorAt(clip: s.clip, f: s.f) {
                drag = .sound(id: s.id, grab: f - Double(at), at: at); held = p.x; readout = s.name; needsDisplay = true
                return
            }
        }
        model.pause()
        drag = .scrub
        model.seek(snap(f))
    }

    override func mouseDragged(with event: NSEvent) {
        guard let e = model.shown, let d = drag else { return }
        let p = convert(event.locationInWindow, from: nil), f = max(0, min(Double(e.total), frameAt(p.x)))
        switch d {
        case .scrub: model.seek(snap(f))
        case .mark(let a):
            let b = max(0, min(e.total - 1, snap(f)))
            model.markIn = min(a, b); model.markOut = max(a, b) + 1
        case .trim(let id, let edge, let from, _):
            guard let c = e.placed.first(where: { $0.clip.id == id }) else { return }
            let line = snap(f, skip: edge == "in" ? c.at : c.end)
            let delta = jsRound(Double(line - (edge == "in" ? c.at : c.end)) * c.clip.rate)
            let frames = model.media[c.clip.src]?.frames(at: e.fps) ?? c.clip.out
            let to = edge == "in" ? max(0, min(c.clip.out - 1, from + delta)) : max(c.clip.inF + 1, min(frames, from + delta))
            drag = .trim(clip: id, edge: edge, from: from, to: to)
            readout = String(format: "%+.2fs", Double(edge == "in" ? from - to : to - from) / e.fps)
            snapLine = line
        case .clip(let id, let start):
            if abs(p.x - start) > 10, e.clips.count > 1 { drag = .move(clip: id, index: e.clips.firstIndex { $0.id == id } ?? 0) } else { model.seek(Int(f)) }
        case .move(let id, _):
            let others = e.placed.filter { $0.clip.id != id }
            let index = others.firstIndex { f < Double($0.at + $0.end) / 2 } ?? others.count
            drag = .move(clip: id, index: index)
            snapLine = index < others.count ? others[index].at : others.last?.end
            readout = "Move"
        case .sound(let id, let grab, _):
            // A click that shakes a little is not a move.
            if let h = held, abs(p.x - h) < 5 { return }
            held = nil
            drag = .sound(id: id, grab: grab, at: max(0, min(e.total - 1, snap(f - grab))))
            signature = ""
        case .over(let id, let grab, _):
            if let h = held, abs(p.x - h) < 5 { return }
            held = nil
            drag = .over(id: id, grab: grab, at: max(0, min(e.total - 1, snap(f - grab))))
            signature = ""
        case .overEdge(let id, let start, _, _, _):
            if let h = held, abs(p.x - h) < 3 { return }
            held = nil
            guard let v = e.overlays.first(where: { $0.id == id }), let at = e.anchorAt(clip: v.clip, f: v.f) else { return }
            let m = v.src.flatMap { model.media[$0] }, line = snap(f)
            if start {
                // The end stays; a video starts later or earlier in itself.
                let by = max(m?.picture == nil && m != nil ? -v.inF : -at, min(v.dur - 1, line - at)), to = max(0, at + by)
                drag = .overEdge(id: id, start: true, at: to, dur: v.dur - (to - at), inF: m != nil && m?.picture == nil ? max(0, v.inF + to - at) : v.inF)
            } else {
                let most = m.map { $0.picture == nil ? $0.frames(at: e.fps) - v.inF : MAX_FRAMES } ?? MAX_FRAMES
                drag = .overEdge(id: id, start: false, at: at, dur: max(1, min(most, e.total - at, line - at)), inF: v.inF)
            }
            if case .overEdge(_, _, _, let d, _) = drag { readout = String(format: "%.2fs", Double(d) / e.fps) }
            signature = ""
        case .slip(let id, let start, _):
            let by = -jsRound(Double(p.x - start) / perFrame)
            drag = .slip(clip: id, start: start, by: by)
            readout = String(format: "Slip %+.2fs", Double(by) / e.fps)
        case .roll(let id, let start, _):
            let by = jsRound(Double(p.x - start) / perFrame)
            drag = .roll(clip: id, start: start, by: by)
            readout = String(format: "Roll %+.2fs", Double(by) / e.fps)
        }
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        let d = drag
        drag = nil; snapLine = nil; readout = nil
        func op(_ name: String, _ clip: String, _ more: [JSON.Pair]) -> JSON { .obj([.init("op", .str(name)), .init("clip", .str(clip))] + more) }
        switch d {
        case .trim(let id, let edge, let from, let to) where to != from: model.edit(op("trim", id, [.init("edge", .str(edge)), .init("to", .int(to))]))
        case .move(let id, let index): if model.shown?.clips.firstIndex(where: { $0.id == id }) != index { model.edit(op("move", id, [.init("index", .int(index))])) }
        case .sound(let id, _, let at):
            signature = ""
            if let e = model.shown, let s = e.sounds.first(where: { $0.id == id }), e.anchorAt(clip: s.clip, f: s.f) != at { model.edit(.object(["op": .str("sound"), "id": .str(id), "at": .int(at)])) }
        case .over(let id, _, let at):
            signature = ""
            if let e = model.shown, let v = e.overlays.first(where: { $0.id == id }), e.anchorAt(clip: v.clip, f: v.f) != at { model.change(overlay: id, [("at", .int(at))]) }
        case .overEdge(let id, let start, let at, let dur, let inF):
            signature = ""
            if let v = model.shown?.overlays.first(where: { $0.id == id }), v.dur != dur {
                var f: [(String, JSON)] = [("dur", .int(dur))]
                if start { f.append(("at", .int(at))); if v.src != nil { f.append(("in", .int(inF))) } }
                model.change(overlay: id, f)
            }
        case .slip(let id, _, let by) where by != 0: model.edit(op("slip", id, [.init("by", .int(by))]))
        case .roll(let id, _, let by) where by != 0: model.edit(op("roll", id, [.init("by", .int(by))]))
        default: break
        }
        needsDisplay = true
    }

    // MARK: dropped files and media

    override func draggingEntered(_ s: NSDraggingInfo) -> NSDragOperation { draggingUpdated(s) }
    override func draggingUpdated(_ s: NSDraggingInfo) -> NSDragOperation {
        guard model.canEdit, model.shown != nil else { return [] }
        let (at, into) = place(s)
        snapLine = at; readout = into ? "Into the Film" : "Over the Film"; needsDisplay = true
        return .copy
    }
    override func draggingExited(_ s: NSDraggingInfo?) { snapLine = nil; readout = nil; needsDisplay = true }
    /// On the picture it goes into the film, at the nearest cut when one is near; anywhere else it lies over it.
    private func place(_ s: NSDraggingInfo) -> (Int, Bool) {
        let p = convert(s.draggingLocation, from: nil), f = max(0, min(total, frameAt(p.x)))
        let into = lanes().first { $0.kind == "picture" }.map { p.y >= $0.y - 2 && p.y <= $0.y + $0.height + 2 } ?? false
        let cut = into ? (model.shown?.placed.flatMap { [$0.at, $0.end] } ?? []).min { abs(Double($0) - f) < abs(Double($1) - f) } : nil
        if let cut, abs(x(Double(cut)) - p.x) < 14 { return (cut, true) }
        return (into ? Int(f) : min(Int(total) - 1, Int(f)), into)
    }
    override func performDragOperation(_ s: NSDraggingInfo) -> Bool {
        let (at, into) = place(s), model = model
        snapLine = nil; readout = nil; needsDisplay = true
        func put(_ id: String) { if into { model.insertMedia(id, at: at) } else { model.layMedia(id, at: at) } }
        if let text = s.draggingPasteboard.string(forType: .string), text.hasPrefix("montart-media:") { put(String(text.dropFirst(14))); return true }
        guard let urls = s.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty else { return false }
        // Put in from the last to the first, so that they stand in the order they were dropped.
        Task { for id in await model.take(urls).reversed() { put(id) } }
        return true
    }

    override func scrollWheel(with event: NSEvent) {
        let p = convert(event.locationInWindow, from: nil)
        if event.modifierFlags.contains(.command) { setZoom(zoomLevel * exp(Double(event.scrollingDeltaY) * 0.01), around: frameAt(p.x)) }
        else {
            let d = abs(event.scrollingDeltaX) > abs(event.scrollingDeltaY) ? event.scrollingDeltaX : event.scrollingDeltaY
            offset = clampOffset(offset - Double(d) / perFrame)
            signature = ""; needsDisplay = true
        }
    }
    override func magnify(with event: NSEvent) {
        setZoom(zoomLevel * Double(1 + event.magnification), around: frameAt(convert(event.locationInWindow, from: nil).x))
    }
}
