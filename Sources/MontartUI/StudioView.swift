import AppKit
import MontartCore
import MontartScene
import SwiftUI
import UniformTypeIdentifiers

/// The Studio, in the same places as the editor: picture, side panel, controls.
struct StudioView: View {
    @ObservedObject var model: Model
    @ObservedObject var studio: Studio
    @ObservedObject var agent: Agent
    @State var side = Side.helper
    enum Side: String, CaseIterable { case helper = "Montazhier", script = "Script", settings = "Settings", checks = "Checks" }

    var body: some View {
        if let d = studio.draft {
            VStack(spacing: 0) {
                bar(d)
                HStack(spacing: 12) {
                    VStack(spacing: 0) {
                        stage(d).frame(maxWidth: .infinity, maxHeight: .infinity)
                        StudioControls(studio: studio).frame(height: 74)
                    }
                    panel(d).frame(width: side == .script ? 560 : 356)
                }
                .animation(Motion.spring, value: side)
                .padding([.horizontal, .bottom], 12)
            }
            .onDisappear { studio.stop() }
        }
    }

    private func bar(_ d: ScriptDraft) -> some View {
        ZStack {
            TextField("Name", text: Binding(get: { d.name }, set: { n in studio.change { $0.name = String(n.prefix(80)) } })).textFieldStyle(.plain).multilineTextAlignment(.center).fontWeight(.semibold).frame(maxWidth: 320)
            HStack(spacing: 6) {
                Wordmark(model: model)
                Button(model.project == nil ? "Close" : "Back to the Film") { model.leaveStudio() }.buttonStyle(Chip()).disabled(studio.busy).padding(.leading, 6)
                IconButton(symbol: "arrow.uturn.backward", label: "Undo") { studio.undo(-1) }.disabled(d.past.isEmpty)
                IconButton(symbol: "arrow.uturn.forward", label: "Redo") { studio.undo(1) }.disabled(studio.next.isEmpty)
                Spacer()
                if let p = studio.progress {
                    ProgressView(value: p).frame(width: 110)
                    Text("\(studio.doing), \(Int(p * 100)) percent").foregroundStyle(Color.dim).monospacedDigit()
                    Button("Stop") { studio.cancel() }.buttonStyle(Chip(on: true))
                } else if !d.script.isEmpty {
                    Button("Add Files") { choose() }.buttonStyle(Chip())
                    if d.home == nil {
                        Button(model.project == nil ? "Make the Film" : "Make a New Version") { model.attemptStudio { try await studio.make() } }.buttonStyle(Chip(solid: true)).disabled(cannot)
                    } else {
                        Button("Lay Over the Film") { make("over") }.buttonStyle(Chip(on: true)).disabled(cannot)
                        Button(d.media == nil ? "Put Into the Film" : "Make It Again") { make(d.media == nil ? "insert" : "bin") }.buttonStyle(Chip(solid: true)).disabled(cannot)
                    }
                }
            }
            .padding(.trailing, 16)
        }
        .font(.system(size: 13)).frame(height: 52)
    }
    private var cannot: Bool { studio.facts == nil || studio.trouble != nil || agent.busy }
    private func make(_ place: String) { model.attemptStudio { if try await studio.make(place: place) != nil { model.leaveStudio() } } }

    @ViewBuilder private func stage(_ d: ScriptDraft) -> some View {
        if d.script.isEmpty { StudioStart(model: model, studio: studio, agent: agent, accounts: model.accounts) }
        else {
            ZStack {
                if let i = studio.picture {
                    ZStack {
                        if d.clear { Checker() }
                        Image(decorative: i, scale: 1).resizable()
                    }
                    .aspectRatio(CGFloat(i.width) / CGFloat(i.height), contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 10))
                    .opacity(studio.trouble == nil ? 1 : 0.35)
                    .onTapGesture { studio.toggle() }
                    .accessibilityLabel("The film at \(clockText(studio.time))")
                } else if studio.trouble == nil { ProgressView() }
                if let t = studio.trouble {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("The Script Has a Mistake").fontWeight(.semibold)
                        Text(t).foregroundStyle(Color.dim).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        if !model.accounts.needed { Button("Let Montazhier Fix It") { side = .helper; agent.ask("The scene does not run: \(t). Please fix it.") }.buttonStyle(Chip(solid: true)).disabled(agent.busy) }
                    }
                    .font(.system(size: 13)).padding(18).frame(maxWidth: 460, alignment: .leading).panel()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func panel(_ d: ScriptDraft) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(Side.allCases, id: \.self) { t in
                    Button { side = t } label: { Text(t.rawValue).fixedSize().frame(maxWidth: .infinity) }.buttonStyle(Chip(on: side == t, side: 2)).focusable(false)
                }
            }
            .padding(3).background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 10)).padding(10)
            switch side {
            case .helper: HelperPanel(model: model, accounts: model.accounts, agent: model.agent, style: model.style)
            case .script: ScriptEditor(text: d.script) { studio.write($0, typing: true) }.id(d.id).padding([.horizontal, .bottom], 10)
            case .settings: settings(d)
            case .checks: checks
            }
        }
        .frame(maxHeight: .infinity, alignment: .top).panel()
    }

    private func settings(_ d: ScriptDraft) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                let all = studio.facts?["params"]?.pairs ?? []
                ForEach(all, id: \.k) { p in SettingRow(name: p.k, about: p.v, now: d.given[p.k]) { studio.set(p.k, $0) } }
                if all.isEmpty { Text("This script has no settings. Ask Montazhier to make its colours, words or speeds changeable here.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true) }
                else if d.given.pairs?.isEmpty == false { Button("As the Script Has Them") { for p in all { studio.set(p.k, nil) } }.buttonStyle(Chip(on: true)) }
                Divider()
                Toggle("Without a Background", isOn: Binding(get: { d.clear }, set: { v in studio.change { $0.clear = v } }))
                Text("For titles and objects that lie over a film. The script's background must be see-through too, such as #00000000.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                if !d.files.isEmpty {
                    Divider()
                    Text("Files").fontWeight(.semibold)
                    ForEach(d.files.keys.sorted(), id: \.self) { k in
                        HStack { Text(k).monospaced(); Text(URL(fileURLWithPath: d.files[k]!).lastPathComponent).lineLimit(1).truncationMode(.middle).foregroundStyle(Color.dim); Spacer(); IconButton(symbol: "xmark", label: "Remove") { studio.change { $0.files[k] = nil } } }
                    }
                }
                Divider()
                Button("Save This Picture...") { savePicture() }.buttonStyle(Chip(on: true)).disabled(studio.facts == nil)
            }
            .font(.system(size: 13)).padding(14)
        }
    }
    private var checks: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Button("Check the Film") { model.attemptStudio { _ = try await studio.check() } }.buttonStyle(Chip(solid: true)).disabled(studio.busy || cannot)
                Text("Looks for cut-off, crossing and unreadable words, harmful flashing, jumps and sound that misses its picture, before anything is made.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                if let f = studio.findings {
                    if f.isEmpty { Label("Nothing to mend.", systemImage: "checkmark").foregroundStyle(Color.coral) }
                    ForEach(Array(f.enumerated()), id: \.offset) { _, x in
                        Button { studio.seek(Double(x.frame) / studio.fps) } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(clockText(Double(x.frame) / studio.fps)).fontWeight(.semibold).foregroundStyle(x.serious ? Color.coral : Color.dim)
                                Text(x.text).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(10).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 9)).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    }
                    if !f.isEmpty, !model.accounts.needed { Button("Let Montazhier Fix These") { side = .helper; agent.ask("Check the scene and fix what the checks find, then look at it again.") }.buttonStyle(Chip(on: true)).disabled(agent.busy) }
                }
            }
            .font(.system(size: 13)).frame(maxWidth: .infinity, alignment: .leading).padding(14)
        }
    }
    private func choose() {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = true
        p.allowedContentTypes = [.image, .movie, .audio, .threeDContent, .font, .data]
        p.message = "Choose pictures, videos, sounds or 3D models for this script."
        if p.runModal() == .OK { studio.add(p.urls); side = .settings }
    }
    private func savePicture() {
        let p = NSSavePanel()
        p.allowedContentTypes = [.png, UTType("com.ilm.openexr-image")].compactMap { $0 }; p.nameFieldStringValue = "\(studio.draft?.name ?? "Picture").png"
        if p.runModal() == .OK, let u = p.url { model.attemptStudio { try await studio.savePicture(to: u) } }
    }
}

extension Studio {
    /// Files get short names a script can use: f1, f2.
    func add(_ urls: [URL]) {
        change { d in
            for u in urls where d.files.count < 200 && !d.files.values.contains(u.path) { d.files["f\((d.files.keys.compactMap { Int($0.dropFirst()) }.max() ?? 0) + 1)"] = u.path }
        }
        if draft?.script.isEmpty == false { Task { try? await read() } }
    }
}

private struct Checker: View {
    var body: some View {
        Canvas { c, s in
            for y in 0..<Int(s.height / 14 + 1) { for x in 0..<Int(s.width / 14 + 1) where (x + y) % 2 == 0 { c.fill(Path(CGRect(x: x * 14, y: y * 14, width: 14, height: 14)), with: .color(.white.opacity(0.1))) } }
        }
    }
}

struct SettingRow: View {
    let name: String
    let about: JSON
    let now: JSON?
    let set: (JSON?) -> Void
    private var title: String { name.replacingOccurrences(of: "_", with: " ").capitalized }
    var body: some View {
        let value = now ?? about["value"] ?? .null
        switch about.words("kind") {
        case "number":
            let v = value.double ?? 0, low = about["low"]?.double ?? min(0, v * 2), high = about["high"]?.double ?? max(1, v * 2)
            VStack(alignment: .leading, spacing: 4) {
                HStack { Text(title); Spacer(); Text(v.formatted(.number.precision(.fractionLength(0...2)))).foregroundStyle(Color.dim).monospacedDigit() }
                if high > low { Slider(value: Binding(get: { min(high, max(low, v)) }, set: { set(.num(($0 * 1000).rounded() / 1000)) }), in: low...high).accessibilityLabel(title) }
            }
        case "color":
            ColorPicker(title, selection: Binding(get: { Color(hexString: String((value.string ?? "#ffffff").prefix(7))) }, set: { set(.str(hexText($0))) }), supportsOpacity: false)
        case "choice":
            Picker(title, selection: Binding(get: { value.string ?? "" }, set: { set(.str($0)) })) { ForEach((about["list"]?.array ?? []).compactMap(\.string), id: \.self) { Text($0).tag($0) } }
        default:
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                TextField(title, text: Binding(get: { value.string ?? "" }, set: { set(.str($0)) }), axis: .vertical).textFieldStyle(.plain).lineLimit(1...4).padding(8).background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }
}

struct StudioControls: View {
    @ObservedObject var studio: Studio
    var body: some View {
        HStack(spacing: 12) {
            IconButton(symbol: studio.playing ? "pause.fill" : "play.fill", label: studio.playing ? "Pause (Space)" : "Play (Space)") { studio.toggle() }
            Text("\(clockText(studio.time)) of \(clockText(studio.seconds))").font(.system(size: 13)).monospacedDigit().foregroundStyle(Color.dim).fixedSize()
            GeometryReader { g in
                let k = studio.seconds > 0 ? g.size.width / studio.seconds : 0
                ZStack(alignment: .leading) {
                    Capsule().fill(.white.opacity(0.14)).frame(height: 5)
                    Capsule().fill(Color.coral).frame(width: max(0, studio.time * k), height: 5)
                    ForEach(Array((studio.facts?.numbers("cuts") ?? []).enumerated()), id: \.offset) { _, c in Rectangle().fill(.white.opacity(0.5)).frame(width: 1.5, height: 13).offset(x: c * k) }
                    ForEach(Array((studio.facts?["markers"]?.array ?? []).enumerated()), id: \.offset) { _, m in Circle().fill(.yellow).frame(width: 6, height: 6).offset(x: m.number("at", 0) * k - 3, y: -11).help(m.words("label")) }
                    Circle().fill(.white).frame(width: 13, height: 13).offset(x: studio.time * k - 6.5)
                }
                .frame(maxHeight: .infinity).contentShape(Rectangle())
                .gesture(DragGesture(minimumDistance: 0).onChanged { if studio.playing { studio.stop() }; if k > 0 { studio.seek($0.location.x / k) } })
            }
            .accessibilityElement().accessibilityLabel("Place in the film")
            if !studio.doing.isEmpty && studio.progress == nil { Text(studio.doing).font(.system(size: 13)).foregroundStyle(Color.dim) }
            IconButton(symbol: "chevron.left", label: "One frame back (Left)") { studio.stop(); studio.seek(studio.time - 1 / studio.fps) }
            IconButton(symbol: "chevron.right", label: "One frame on (Right)") { studio.stop(); studio.seek(studio.time + 1 / studio.fps) }
        }
        .disabled(studio.facts == nil)
    }
}

/// The first page: say what it should be, or start from one of the films that come with Montart.
struct StudioStart: View {
    @ObservedObject var model: Model
    @ObservedObject var studio: Studio
    @ObservedObject var agent: Agent
    @ObservedObject var accounts: Accounts
    @State private var idea = ""
    @FocusState private var focused: Bool
    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                BrandView(size: 84, mascot: true, busy: agent.busy)
                Text(agent.busy ? "Montazhier Is Writing the Script" : "What Should Montart Draw?").font(.system(size: 24, weight: .semibold))
                if !agent.busy {
                    TextField(studio.draft?.home == nil ? "A 10 second launch film for my app, with a gold 3D logo that drops and shatters the title" : "A lower third with my name that slides in on the beat", text: $idea, axis: .vertical)
                        .textFieldStyle(.plain).lineLimit(2...5).font(.system(size: 15)).padding(14)
                        .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 12)).frame(maxWidth: 540).focused($focused)
                        .onKeyPress(.return, phases: .down) { p in if p.modifiers.contains(.shift) { return .ignored }; send(); return .handled }
                    HStack(spacing: 8) {
                        if accounts.needed { Button("Connect Montazhier") { model.showAccounts = true }.buttonStyle(Chip(solid: true)) }
                        else { Button("Write the Script") { send() }.buttonStyle(Chip(solid: true)).disabled(StoryRender.blank(idea)) }
                        Button("Empty Script") { studio.write(Self.blank) }.buttonStyle(Chip(on: true))
                    }
                    if !Examples.all.isEmpty {
                        Text("Or Start From One of These").fontWeight(.semibold).padding(.top, 18)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 190), spacing: 14)], spacing: 16) {
                            ForEach(Examples.all, id: \.name) { e in ExampleTile(studio: studio, name: e.name, title: e.title, about: e.about, script: e.script) }
                        }
                        .frame(maxWidth: 860)
                    }
                }
            }
            .padding(24).frame(maxWidth: .infinity)
        }
        .background(Color(hex: 0x111113, 0.6), in: RoundedRectangle(cornerRadius: 10))
        .onAppear { focused = true }
    }
    private func send() {
        if StoryRender.blank(idea) || accounts.needed { return }
        agent.ask(idea)
        if agent.busy { idea = "" }
    }
    static let blank = """
    film({ size: [1920, 1080], fps: 30, length: 5, tempo: 120, background: '#0b0b0d' });

    const accent = color('accent', '#ff6a5c');

    draw(t => {
      text('Your Film', { size: 220, reveal: { how: 'rise', k: ramp(t, 0.2, 1.2, 0, 1, 'linear') } });
      rect({ y: 700, w: ramp(t, 0.7, 1.5, 0, 520), h: 10, round: 5, fill: accent });
    });

    """
}

private struct ExampleTile: View {
    @ObservedObject var studio: Studio
    let name, title, about, script: String
    @State private var poster: CGImage?
    @State private var hover = false
    var body: some View {
        Button { studio.change { $0.name = title }; studio.write(script) } label: {
            VStack(alignment: .leading, spacing: 6) {
                ZStack { Color.white.opacity(0.06); if let poster { Image(decorative: poster, scale: 1).resizable().scaledToFill() } }
                    .frame(height: 108).frame(maxWidth: .infinity).clipShape(RoundedRectangle(cornerRadius: 9))
                    .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.coral, lineWidth: hover ? 2 : 0))
                Text(title).fontWeight(.medium)
                Text(about).foregroundStyle(Color.dim).lineLimit(2).multilineTextAlignment(.leading)
            }.font(.system(size: 13)).contentShape(Rectangle())
        }
        .buttonStyle(.plain).onHover { hover = $0 }
        .task { poster = await studio.poster(name, script) }
    }
}

/// Plain text with fixed letters. AppKit's own, since SwiftUI's turns quotes into curly ones.
struct ScriptEditor: NSViewRepresentable {
    let text: String
    let changed: (String) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let s = NSTextView.scrollableTextView(), v = s.documentView as! NSTextView
        v.isRichText = false; v.allowsUndo = true; v.usesFindBar = true
        v.isAutomaticQuoteSubstitutionEnabled = false; v.isAutomaticDashSubstitutionEnabled = false; v.isAutomaticTextReplacementEnabled = false; v.isAutomaticSpellingCorrectionEnabled = false; v.isContinuousSpellCheckingEnabled = false
        v.font = .monospacedSystemFont(ofSize: 12.5, weight: .regular); v.textColor = NSColor(hex: 0xe9e9ee); v.insertionPointColor = .coral
        v.backgroundColor = NSColor(hex: 0x0a0a0b); v.textContainerInset = NSSize(width: 8, height: 10)
        v.string = text; v.delegate = context.coordinator
        v.setAccessibilityLabel("Script")
        s.drawsBackground = false; s.wantsLayer = true; s.layer?.cornerRadius = 9; s.hasVerticalScroller = true
        context.coordinator.color(v)
        return s
    }
    func updateNSView(_ s: NSScrollView, context: Context) {
        context.coordinator.owner = self
        guard let v = s.documentView as? NSTextView, v.string != text, !context.coordinator.typing else { return }
        let at = v.selectedRange()
        v.string = text
        v.setSelectedRange(NSRange(location: min(at.location, (text as NSString).length), length: 0))
        context.coordinator.color(v)
    }
    @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
        var owner: ScriptEditor
        var typing = false
        init(_ o: ScriptEditor) { owner = o }
        func textDidChange(_ n: Notification) {
            guard let v = n.object as? NSTextView else { return }
            typing = true
            color(v)
            owner.changed(v.string)
            typing = false
        }
        private static let kinds: [(NSRegularExpression, NSColor)] = [
            (#"\b(const|let|var|function|return|if|else|for|of|in|while|new|true|false|null)\b"#, NSColor(hex: 0xff8a7e)),
            (#"\b[a-zA-Z_][a-zA-Z0-9_]*(?=\()"#, NSColor(hex: 0xffd27a)), (#"\b[0-9]+\.?[0-9]*\b"#, NSColor(hex: 0x9fd8ff)),
            (#"'[^'\n]*'|"[^"\n]*"|`[^`]*`"#, NSColor(hex: 0xb7e39a)), (#"//[^\n]*|/\*[\s\S]*?\*/"#, NSColor(hex: 0x85858d))
        ].map { (try! NSRegularExpression(pattern: $0.0), $0.1) }
        func color(_ v: NSTextView) {
            guard let m = v.layoutManager else { return }
            let all = NSRange(location: 0, length: (v.string as NSString).length)
            m.removeTemporaryAttribute(.foregroundColor, forCharacterRange: all)
            if all.length > 200_000 { return }
            for (r, c) in Self.kinds { for f in r.matches(in: v.string, range: all) { m.addTemporaryAttribute(.foregroundColor, value: c, forCharacterRange: f.range) } }
        }
    }
}
