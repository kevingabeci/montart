// The big picture: the video, drawings over it, added text handles and the two compare layouts.
import AVFoundation
import MontartCore
import SwiftUI

struct PlayerSurface: NSViewRepresentable {
    let player: AVPlayer
    final class View: NSView {
        let video = AVPlayerLayer()
        override init(frame: NSRect) {
            super.init(frame: frame)
            wantsLayer = true
            video.videoGravity = .resizeAspect
            layer?.addSublayer(video)
        }
        required init?(coder: NSCoder) { nil }
        override func layout() {
            super.layout()
            CATransaction.begin(); CATransaction.setDisableActions(true)
            video.frame = bounds
            CATransaction.commit()
        }
    }
    func makeNSView(context: Context) -> View { let v = View(); v.video.player = player; return v }
    func updateNSView(_ view: View, context: Context) {}
}

struct StageView: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: Clock

    var body: some View {
        GeometryReader { geo in
            let size = model.current?.size ?? CGSize(width: 16, height: 9)
            let columns: CGFloat = model.compare != nil && !model.wipe ? 2 : 1
            let aspect = size.width / max(1, size.height) * columns
            let width = max(1, min(geo.size.width, geo.size.height * aspect))
            content
                .frame(width: width, height: width / aspect)
                .background(Color.black)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .shadow(color: .black.opacity(0.65), radius: 25, y: 18)
                .position(x: geo.size.width / 2, y: geo.size.height / 2)
        }
    }

    @ViewBuilder private var content: some View {
        if let other = model.compare {
            if model.wipe {
                GeometryReader { g in
                    ZStack(alignment: .leading) {
                        picture(model.player, model.still)
                        picture(model.other, model.stillOther)
                            .mask(alignment: .leading) { Rectangle().frame(width: g.size.width * model.wipeAt) }
                        Rectangle().fill(.white).frame(width: 2).offset(x: g.size.width * model.wipeAt - 1)
                        label(other).padding(10).frame(maxHeight: .infinity, alignment: .top)
                        label(model.viewing).padding(10).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    }
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0).onChanged { model.wipeAt = min(1, max(0, $0.location.x / g.size.width)) })
                }
            } else {
                HStack(spacing: 2) {
                    picture(model.other, model.stillOther).overlay(alignment: .topLeading) { label(other).padding(10) }
                    picture(model.player, model.still).overlay(alignment: .topLeading) { label(model.viewing).padding(10) }
                }
            }
        } else {
            ZStack {
                picture(model.player, model.still)
                DrawingLayer(model: model, frame: model.frame)
                if model.canEdit && model.tab == .text && !model.playing { TextHandles(model: model, frame: model.frame) }
                if model.canEdit && !model.playing && !model.composing && (model.tab == .media || model.selectedOverlay != nil) { OverlayHandles(model: model, frame: model.frame) }
                if model.shown == nil { BrandView(size: 80, mascot: false, busy: true) }
            }
            .overlay(alignment: .top) { if model.composing { DrawToolbar(model: model).padding(10) } }
            .overlay(alignment: .topLeading) {
                if model.proposalPreview != nil { label(text: "Preview of the Suggestion (P)").padding(10) }
            }
            .onTapGesture(count: 2) { model.toggleFullScreen() }
            .onTapGesture { if model.tool == nil { model.toggle() } }
        }
    }
    @ViewBuilder private func picture(_ player: AVPlayer, _ still: CGImage?) -> some View {
        if let still { Image(decorative: still, scale: 1).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity) }
        else { PlayerSurface(player: player).allowsHitTesting(false) }
    }
    private func label(_ version: String) -> some View { label(text: "Version \(version.dropFirst())") }
    private func label(text: String) -> some View {
        Text(text).font(.system(size: 13, weight: .semibold)).padding(.horizontal, 10).padding(.vertical, 5)
            .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 8))
    }
}

/// Shows the selected note's drawing and takes a new one.
struct DrawingLayer: View {
    @ObservedObject var model: Model
    let frame: Int
    @State private var current: [[Double]] = []

    private var shapes: [DrawShape] {
        if model.composing { return model.drawing }
        guard let n = model.notes.first(where: { $0.id == model.selectedNote }), !model.playing,
              let at = model.editedFrame(n), abs(at - frame) <= 1 else { return [] }
        return n.draw
    }

    var body: some View {
        GeometryReader { g in
            Canvas { ctx, size in
                var all = shapes
                if let tool = model.tool, current.count > 1 { all.append(DrawShape(tool: tool, color: model.color, points: current)) }
                for s in all { ctx.stroke(path(s, size), with: .color(Color(hexString: s.color)), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round)) }
            }
            .contentShape(Rectangle())
            .allowsHitTesting(model.composing && model.tool != nil)
            .gesture(DragGesture(minimumDistance: 1)
                .onChanged { v in
                    let p = [Double(min(1, max(0, v.location.x / g.size.width))), Double(min(1, max(0, v.location.y / g.size.height)))]
                    let start = [Double(v.startLocation.x / g.size.width), Double(v.startLocation.y / g.size.height)]
                    if model.tool == "pen" { if current.isEmpty { current = [start] }; current.append(p) }
                    else { current = [start, p] }
                }
                .onEnded { _ in
                    if let tool = model.tool, current.count > 1 { model.drawing.append(DrawShape(tool: tool, color: model.color, points: current)) }
                    current = []
                })
        }
    }

    private func path(_ s: DrawShape, _ size: CGSize) -> Path {
        let pts = s.points.map { CGPoint(x: $0[0] * size.width, y: $0[1] * size.height) }
        var p = Path()
        guard let a = pts.first, let b = pts.last else { return p }
        switch s.tool {
        case "box": p.addRect(CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y)))
        case "arrow":
            p.move(to: a); p.addLine(to: b)
            let angle = atan2(b.y - a.y, b.x - a.x)
            for d in [2.6, -2.6] { p.move(to: b); p.addLine(to: CGPoint(x: b.x + 16 * cos(angle + d), y: b.y + 16 * sin(angle + d))) }
        default:
            p.move(to: a)
            for q in pts.dropFirst() { p.addLine(to: q) }
        }
        return p
    }
}

struct DrawToolbar: View {
    @ObservedObject var model: Model
    var body: some View {
        HStack(spacing: 4) {
            ForEach([("pen", "scribble", "Draw"), ("arrow", "arrow.up.right", "Arrow"), ("box", "rectangle", "Box")], id: \.0) { t in
                IconButton(symbol: t.1, label: t.2, on: model.tool == t.0) { model.tool = model.tool == t.0 ? nil : t.0 }
            }
            ForEach(["#ff6a5c", "#ffd23f", "#5ce1ff"], id: \.self) { c in
                Button { model.color = c } label: {
                    Circle().fill(Color(hexString: c)).frame(width: 14, height: 14)
                        .overlay(Circle().strokeBorder(.white, lineWidth: model.color == c ? 2 : 0).padding(-3))
                        .frame(width: 24, height: 24)
                }.buttonStyle(.plain).accessibilityLabel("Drawing colour")
            }
            IconButton(symbol: "arrow.uturn.backward", label: "Undo the last shape") { if !model.drawing.isEmpty { model.drawing.removeLast() } }
        }
        .padding(4).panel(12)
    }
}

/// Dashed handles for added texts; drag one to move it.
struct TextHandles: View {
    @ObservedObject var model: Model
    let frame: Int
    @State private var drag: (id: String, at: CGPoint)?
    /// As big as the drawn words, plus a little air.
    static func box(_ t: FilmText, in size: CGSize) -> CGSize {
        let l = TEXT_LOOKS[t.style] ?? TEXT_LOOKS["title"]!
        let laid = Overlay.laid(t.text, share: l.size * (t.size ?? 1), weight: l.weight, boxed: l.boxed, in: size)
        let air = laid.font * (l.boxed ? 1.2 : 0.6)
        return CGSize(width: max(40, laid.size.width + air), height: max(28, laid.size.height + air * 0.6))
    }
    var body: some View {
        GeometryReader { g in
            if let e = model.shown {
                ForEach(e.texts.filter { t in e.anchorAt(clip: t.clip, f: t.f).map { frame >= $0 && frame < $0 + t.dur } ?? false }) { t in
                    let home = CGPoint(x: t.x * g.size.width, y: t.y * g.size.height)
                    let box = Self.box(t, in: g.size)
                    RoundedRectangle(cornerRadius: 6).strokeBorder(Color.coral, style: StrokeStyle(lineWidth: 1.5, dash: [5, 4]))
                        .background(Color.white.opacity(0.001))
                        .frame(width: box.width, height: box.height)
                        .position(drag?.id == t.id ? drag!.at : home)
                        .gesture(DragGesture()
                            .onChanged { drag = (t.id, CGPoint(x: home.x + $0.translation.width, y: home.y + $0.translation.height)) }
                            .onEnded { _ in
                                if let d = drag {
                                    model.changeText(t.id, [("x", .num(min(1, max(0, d.at.x / g.size.width)))), ("y", .num(min(1, max(0, d.at.y / g.size.height))))])
                                }
                                drag = nil
                            })
                }
            }
        }
    }
}

struct ControlsView: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: Clock
    var body: some View {
        ZStack {
            HStack(alignment: .lastTextBaseline, spacing: 10) {
                Text(clockText(clock.frame / model.fps)).font(.system(size: 34, weight: .light)).monospacedDigit()
                Text(clockText(Double(model.total) / model.fps)).font(.system(size: 14)).monospacedDigit().foregroundStyle(Color.dim)
                if !model.playing {
                    Text("Frame \(model.frame)").font(.system(size: 13)).monospacedDigit().foregroundStyle(Color.dim)
                }
                Spacer()
            }
            .padding(.leading, 14)
            HStack(spacing: 22) {
                Button { model.toNote(-1) } label: { Image(systemName: "backward.end").font(.system(size: 17)) }
                    .buttonStyle(.plain).help("Note before ([)").accessibilityLabel("Note before")
                Button { model.toggle() } label: {
                    Image(systemName: model.playing ? "pause.fill" : "play.fill").font(.system(size: 22)).foregroundStyle(.black)
                        .frame(width: 54, height: 54).background(Circle().fill(.white))
                }
                .buttonStyle(Press()).help("Play or pause (Space)").accessibilityLabel(model.playing ? "Pause" : "Play")
                Button { model.toNote(1) } label: { Image(systemName: "forward.end").font(.system(size: 17)) }
                    .buttonStyle(.plain).help("Next note (])").accessibilityLabel("Next note")
            }
            .focusable(false)
            HStack(spacing: 8) {
                Spacer()
                HStack(spacing: 0) {
                    ForEach([Float(0.5), 1, 1.5, 2, 3], id: \.self) { s in
                        Button(s == s.rounded() ? "\(Int(s))x" : "\(String(format: "%.1f", s))x") { model.setSpeed(s) }
                            .buttonStyle(Speed(on: model.speed == s)).focusable(false)
                    }
                }
                .padding(3).background(Color(hex: 0x1b1b1e), in: RoundedRectangle(cornerRadius: 10))
                IconButton(symbol: model.muted ? "speaker.slash" : "speaker.wave.2", label: "Sound on or off (M)") { model.toggleMute() }
                IconButton(symbol: "camera", label: "Save this frame (Shift S)") { model.saveFrame() }
                IconButton(symbol: "arrow.up.left.and.arrow.down.right", label: "Full screen (F)") { model.toggleFullScreen() }
            }
        }
    }
    private struct Press: ButtonStyle {
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1).animation(.easeOut(duration: 0.1), value: configuration.isPressed)
        }
    }
    private struct Speed: ButtonStyle {
        let on: Bool
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.font(.system(size: 13, weight: .medium)).foregroundStyle(on ? .black : Color.dim)
                .padding(.horizontal, 10).frame(height: 26)
                .background(RoundedRectangle(cornerRadius: 7).fill(on ? Color.white : .clear)).contentShape(Rectangle())
        }
    }
}

/// While comparing, the edit lanes give way to one plain scrubber.
struct CompareBar: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: Clock
    var body: some View {
        HStack(spacing: 14) {
            Picker("", selection: $model.wipe) { Text("Side by Side").tag(false); Text("Wipe").tag(true) }
                .pickerStyle(.segmented).frame(width: 220).labelsHidden()
            if let p = model.project {
                Picker("Against", selection: Binding(get: { model.compare ?? "" }, set: { model.toggleCompare($0) })) {
                    ForEach(p.versions.filter { $0.id != model.viewing }) { Text("Version \($0.id.dropFirst())").tag($0.id) }
                }.frame(width: 200)
            }
            Slider(value: Binding(get: { clock.frame }, set: { model.seek(Int($0)) }), in: 0...Double(max(1, model.total - 1)))
                .accessibilityLabel("Position")
            Button("Done") { model.toggleCompare() }.buttonStyle(Chip(solid: true))
        }
        .padding(.horizontal, 16)
    }
}

struct EditBar: View {
    @ObservedObject var model: Model
    @State private var zoom = false
    @State private var effects = false
    var body: some View {
        HStack(spacing: 2) {
            tool("scissors", "Cut", "Cut at the playhead (S)") { model.cut() }
            tool("arrow.right.to.line", "Trim Start", "Trim the start to the playhead (Q)") { model.trim("in") }
            tool("arrow.left.to.line", "Trim End", "Trim the end to the playhead (W)") { model.trim("out") }
            divider
            tool("chevron.left.to.line", "In", "Mark the start (I)", editing: false) { model.setMark(start: true) }
            tool("chevron.right.to.line", "Out", "Mark the end (O)", editing: false) { model.setMark(start: false) }
            tool("trash", "Delete", "Remove the mark or the clip and close the gap (Delete)") { model.remove() }
            divider
            clipMenus
            divider
            IconButton(symbol: "repeat", label: "Loop around here (R)", on: model.loop != nil) { model.toggleLoop() }
            IconButton(symbol: "arrow.left.and.right.righttriangle.left.righttriangle.right", label: "Snapping (N)", on: model.snapping) { model.snapping.toggle() }
            Spacer(minLength: 4)
            if model.state.map({ $0.edit.base != model.viewing }) ?? false {
                Button("Edit This Version") { model.startEditingThisVersion() }.buttonStyle(Chip(on: true))
            }
            // Dropped, not cut short, when the window is narrow.
            if let s = model.shown, s.isEdited {
                ViewThatFits(in: .horizontal) {
                    Text("Edited, \(clockText(Double(s.total) / s.fps))").font(.system(size: 13)).lineLimit(1).foregroundStyle(Color.dim).fixedSize().padding(.trailing, 6)
                    Color.clear.frame(width: 0, height: 0)
                }
            }
            IconButton(symbol: "arrow.uturn.backward", label: "Undo (Cmd Z)") { model.undo(-1) }.disabled(model.state?.canUndo != true)
            IconButton(symbol: "arrow.uturn.forward", label: "Redo (Shift Cmd Z)") { model.undo(1) }.disabled(model.state?.canRedo != true)
            IconButton(symbol: "questionmark.circle", label: "All keys (?)") { model.sheet = .help }
        }
        .padding(.horizontal, 6)
        .panel(10)
    }
    private var divider: some View { Rectangle().fill(.white.opacity(0.1)).frame(width: 1, height: 18).padding(.horizontal, 4) }
    private func tool(_ symbol: String, _ title: String, _ help: String, editing: Bool = true, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Label(title, systemImage: symbol).labelStyle(.titleAndIcon) }
            .buttonStyle(Chip()).help(help).disabled(editing && !model.canEdit).focusable(false).fixedSize()
    }
    @ViewBuilder private var clipMenus: some View {
        let clip = model.targetClip
        Menu("Speed \(clip.map { trimmed($0.rate) } ?? "1")x") {
            ForEach([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4], id: \.self) { s in Button("\(trimmed(s))x") { model.setClip("speed", .num(s)) } }
        }.modifier(BarMenu()).disabled(!model.canEdit)
        Button("Zoom \(clip?.zoom.map { trimmed($0.scale) + "x" } ?? "Off")") { zoom.toggle() }
            .buttonStyle(Chip(on: zoom)).disabled(!model.canEdit).fixedSize().focusable(false)
            .popover(isPresented: $zoom) { ZoomPopover(model: model) }
        Button("Effects") { effects.toggle() }
            .buttonStyle(Chip(on: effects || clip?.hasEffects == true)).disabled(!model.canEdit).fixedSize().focusable(false)
            .popover(isPresented: $effects) { EffectsPopover(model: model) }
        Menu("Volume \(Int(clip?.gain?.values.first ?? 0)) dB") {
            ForEach([6, 3, 0, -3, -6, -12, -24], id: \.self) { db in
                Button("\(db) dB") {
                    model.setClip("gain", db == 0 ? .null : .obj(model.layers.map { .init($0, .int(db)) }))
                }
            }
        }.modifier(BarMenu()).disabled(!model.canEdit)
        Menu("Clip") {
            Button("Hold This Picture for 2 Seconds") { model.freeze() }
            Button(clip?.flip == true ? "Flip Back" : "Flip Left and Right") { model.setClip("flip", .bool(clip?.flip != true)) }
            Button("Turn a Quarter to the Right") { model.setClip("turn", .int(((clip?.turn ?? 0) + 90) % 360)) }
            Menu("Soften What Is Behind the Person") {
                ForEach([("Off", 0.0), ("A Little", 0.35), ("Medium", 0.6), ("Strong", 1)], id: \.0) { s in Button(s.0) { model.setClip("backdrop", .num(s.1)) } }
            }
            if let hold = clip?.hold {
                Menu("Hold for \(String(format: "%.1f", Double(hold) / model.fps)) Seconds") { ForEach([0.5, 1, 2, 3, 5, 10], id: \.self) { s in Button("\(trimmed(s)) s") { model.setClip("hold", .int(Int(s * model.fps))) } } }
            }
        }.modifier(BarMenu()).disabled(!model.canEdit)
        Menu("Take") {
            ForEach(model.project?.versions.filter { $0.id != model.viewing } ?? []) { v in
                Button("Swap in Version \(v.id.dropFirst()) Over the Mark") { model.swapTake(v.id) }
            }
            if (model.project?.versions.count ?? 0) < 2 { Text("Add a second version first") }
        }.modifier(BarMenu()).disabled(!model.canEdit)
        Menu("Lock") {
            Button("Lock the Marked Stretch") { model.lockMark() }
            ForEach(model.shown?.locks ?? []) { l in Button("Unlock \(l.id)") { model.edit(.object(["op": .str("lock"), "id": .str(l.id)])) } }
        }.modifier(BarMenu()).disabled(!model.canEdit)
    }
    private func trimmed(_ d: Double) -> String { d == d.rounded() ? String(Int(d)) : String(d) }
    struct BarMenu: ViewModifier {
        func body(content: Content) -> some View {
            content.menuStyle(.button).buttonStyle(Chip()).menuIndicator(.hidden).fixedSize().focusable(false)
        }
    }
}

struct ZoomPopover: View {
    @ObservedObject var model: Model
    @State private var scale = 1.0
    @State private var x = 0.5
    @State private var y = 0.5
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Zoom This Clip").font(.system(size: 14, weight: .semibold))
            slider("Amount", $scale, 1...4)
            slider("Left to Right", $x, 0...1)
            slider("Top to Bottom", $y, 0...1)
        }
        .padding(14).frame(width: 260)
        .onAppear { if let z = model.targetClip?.zoom { scale = z.scale; x = z.x; y = z.y } }
    }
    private func slider(_ name: String, _ value: Binding<Double>, _ range: ClosedRange<Double>) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).foregroundStyle(Color.dim)
            Slider(value: value, in: range) { editing in
                if !editing { model.setClip("zoom", scale <= 1.001 ? .null : .object(["scale": .num(scale), "x": .num(x), "y": .num(y)])) }
            }
        }
    }
}
