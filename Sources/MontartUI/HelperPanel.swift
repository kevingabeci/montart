import AppKit
import MontartCore
import SwiftUI

struct HelperPanel: View {
    @ObservedObject var model: Model
    @ObservedObject var accounts: Accounts
    @ObservedObject var agent: Agent
    @ObservedObject var style: StyleBook
    @FocusState private var focused: Bool
    private var text: String { agent.asking }
    @State private var rules = false

    private let starters = [("Fix My Notes", "Work through my open notes and fix each one."),
                            ("Cut the Dead Air", "Shorten the long pauses so it keeps moving, without clipping any words."),
                            ("Make Shorts", "Make three Shorts from the best moments, tall, with word captions."),
                            ("Check the Film", "Run the checks, fix what you can, and tell me what is left.")]

    var body: some View {
        VStack(spacing: 0) {
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: 10) {
                        if agent.lines.isEmpty { welcome }
                        ForEach(agent.lines) { line($0).transition(.move(edge: .bottom).combined(with: .opacity)) }
                        if !agent.typing.isEmpty { Text(agent.typing).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                        if agent.busy { working }
                        Color.clear.frame(height: 6).id("end")
                    }
                    .font(.system(size: 13)).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 14).padding(.top, 4)
                    .animation(Motion.spring, value: agent.lines.count)
                }
                .onAppear { scroll.scrollTo("end", anchor: .bottom) }
                .onChange(of: agent.busy) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { scroll.scrollTo("end", anchor: .bottom) } }
                .onChange(of: agent.lines.count) { withAnimation(.easeOut(duration: 0.2)) { scroll.scrollTo("end", anchor: .bottom) } }
                .onChange(of: agent.typing) { scroll.scrollTo("end", anchor: .bottom) }
            }
            composer
        }
        .onAppear { model.focusHelper = { focused = true } }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !model.showStory && !model.showStudio { BrandView(size: 92, mascot: true, wave: 1).frame(maxWidth: .infinity).padding(.bottom, 2) }
            Text(model.showStudio ? "Say what it should look like, or what to change. Montazhier writes the script, looks at the pictures and mends them." : model.showStory ? "Montazhier writes the cards, then you change what you like by hand or by asking here." : "Tell Montazhier what to change. It edits the film you are watching, and Undo takes any of it back.")
                .foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true).padding(.bottom, 4)
            if !model.showStory && !model.showStudio { ForEach(starters, id: \.0) { s in Button(s.0) { agent.ask(s.1) }.buttonStyle(Chip(on: true)).focusable(false) } }
        }
    }

    @ViewBuilder private func line(_ l: ChatLine) -> some View {
        switch l.kind {
        case .person:
            Text(l.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 11).padding(.vertical, 8).background(.white.opacity(0.12), in: RoundedRectangle(cornerRadius: 11))
                .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 28)
        case .helper: Text(l.text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        case .did:
            Label { Text(l.text).fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "checkmark").foregroundStyle(Color.coral) }.foregroundStyle(Color.dim)
        case .saved:
            let url = URL(fileURLWithPath: l.text)
            Button { NSWorkspace.shared.activateFileViewerSelecting([url]) } label: { Label(url.lastPathComponent, systemImage: "film").truncationMode(.middle) }
                .buttonStyle(Chip(on: true)).focusable(false).help("Show in Finder")
        case .remembered:
            let rule = style.rules.first { $0.id == l.text }
            VStack(alignment: .leading, spacing: 4) {
                Label { Text(rule.map { "Remembered for every film: \($0.text)" } ?? "Rule removed").fixedSize(horizontal: false, vertical: true) } icon: { Image(systemName: "bookmark").foregroundStyle(Color.coral) }.foregroundStyle(Color.dim)
                if rule != nil { Button("Forget This") { try? style.remove(l.text) }.buttonStyle(Chip(on: true, height: 24)).focusable(false) }
            }
        case .trouble: Text(l.text).foregroundStyle(Color.yellow).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
    }

    private var working: some View {
        HStack(spacing: 8) {
            BrandView(size: 52, mascot: true, busy: true)
            Text(model.exportProgress.map { "Saving a clip, \(Int($0 * 100)) percent" } ?? model.filmCheck.map { "Checking, \(Int($0 * 100)) percent" }
                 ?? model.storyProgress.map { "Making the film, \(Int($0 * 100)) percent" } ?? model.studio.progress.map { "\(model.studio.doing), \(Int($0 * 100)) percent" } ?? model.wordsProgress.map { "Finding words, \(Int($0 * 100)) percent" } ?? "Working").foregroundStyle(Color.dim).monospacedDigit()
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField(model.showStory || model.showStudio ? "Ask Montazhier" : "Ask Montazhier (A)", text: $agent.asking, axis: .vertical)
                .textFieldStyle(.plain).lineLimit(1...6).font(.system(size: 13))
                .padding(.horizontal, 12).padding(.vertical, 11)
                .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 10))
                .focused($focused)
                .onKeyPress(.return, phases: .down) { press in
                    if press.modifiers.contains(.shift) { return .ignored }
                    send()
                    return .handled
                }
            if let u = accounts.now.usage, accounts.connected {
                HStack(spacing: 6) { Text("Using \(accounts.now.name) plan").foregroundStyle(Color.dim); Link("Manage Usage", destination: u).foregroundStyle(Color.coral) }.font(.system(size: 12)).padding(.horizontal, 4)
            }
            HStack(spacing: 6) {
                Button(style.rules.isEmpty ? "My Style" : "My Style, \(style.rules.count)") { rules.toggle() }.buttonStyle(Chip(on: rules, height: 24)).focusable(false)
                    .popover(isPresented: $rules, arrowEdge: .top) { StyleList(style: style) }
                Spacer()
                if !agent.lines.isEmpty && !agent.busy { Button("New Chat") { agent.clear() }.buttonStyle(Chip(height: 24)).focusable(false) }
                if agent.busy { Button("Stop") { agent.stop() }.buttonStyle(Chip(solid: true, height: 24)).focusable(false) }
                else { Button("Send") { send() }.buttonStyle(Chip(solid: true, height: 24)).focusable(false).disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
            }
        }
        .padding(10)
    }
    private func send() {
        if agent.busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return }
        agent.ask(text)
        agent.asking = ""
    }
}

struct StyleList: View {
    @ObservedObject var style: StyleBook
    @State private var text = ""
    @State private var wrong: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("My Style").font(.system(size: 15, weight: .semibold))
            Text("Montazhier follows these in every film.").foregroundStyle(Color.dim)
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(style.rules) { r in
                        HStack(alignment: .top) {
                            Text(r.text).fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 4)
                            IconButton(symbol: "xmark", label: "Remove this rule") { try? style.remove(r.id) }
                        }
                    }
                }
            }
            .frame(maxHeight: 260)
            TextField("Titles in Title Case, never at the edge", text: $text).textFieldStyle(.roundedBorder)
                .onSubmit { do { try style.add(text); text = ""; wrong = nil } catch { wrong = error.localizedDescription } }
            if let wrong { Text(wrong).foregroundStyle(Color.yellow) }
        }
        .font(.system(size: 13)).padding(16).frame(width: 340)
    }
}

/// Looks, slow zoom and what happens at the edges of the chosen clip.
struct EffectsPopover: View {
    @ObservedObject var model: Model
    @State private var drag: [String: Double] = [:]
    var body: some View {
        if let c = model.targetClip {
            VStack(alignment: .leading, spacing: 12) {
                Text("Look").fontWeight(.semibold)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                    pick("None", on: c.look == nil) { model.setClip("look", .null) }
                    ForEach(LOOK_NAMES, id: \.self) { n in pick(n.capitalized, on: c.look?.preset == n) { model.setClip("look", .object(["preset": .str(n)])) } }
                }
                ForEach(LOOK_KEYS, id: \.self) { k in
                    let r = LOOK_RANGES[k]!
                    HStack {
                        Text(k.capitalized).foregroundStyle(Color.dim).frame(width: 78, alignment: .leading)
                        Slider(value: Binding(get: { drag[k] ?? c.look?.value(k) ?? r.rest }, set: { drag[k] = $0 }), in: r.lo...r.hi) { going in
                            if !going, let v = drag[k] { set(c, k, v); drag[k] = nil }
                        }
                        .accessibilityLabel(k.capitalized)
                    }
                }
                Divider()
                HStack {
                    edge("Start", "enter", c.enter)
                    edge("End", "leave", c.leave)
                }
                Toggle("Slow Zoom In", isOn: Binding(get: { c.zoomTo != nil }, set: { on in
                    model.setClip("zoomTo", on ? .object(["scale": .num(min(4, (c.zoom?.scale ?? 1) * 1.15)), "x": .num(c.zoom?.x ?? 0.5), "y": .num(c.zoom?.y ?? 0.5)]) : .null)
                }))
                Text("These change the chosen clip. Cut first to change only a part.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
            }
            .font(.system(size: 13)).padding(16).frame(width: 320).disabled(!model.canEdit)
        }
    }
    private func pick(_ name: String, on: Bool, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(name).frame(maxWidth: .infinity) }.buttonStyle(Chip(on: on)).focusable(false)
    }
    private func edge(_ name: String, _ field: String, _ now: MontartCore.Transition?) -> some View {
        Picker(name, selection: Binding(get: { now?.type ?? "" }, set: { t in
            model.setClip(field, t.isEmpty ? .null : .object(["type": .str(t), "dur": .int(max(4, Int(model.fps / (JOINS.contains(t) ? 1.6 : 3))))]))
        })) {
            Text("None").tag("")
            if field == "enter", (model.shown?.clips.first?.id ?? "") != model.targetClip?.id {
                Section("With the Clip Before") { ForEach(JOINS, id: \.self) { Text(TRANSITION_NAMES[$0] ?? $0).tag($0) } }
            }
            Section("This Clip Alone") { ForEach(TRANSITIONS, id: \.self) { Text(TRANSITION_NAMES[$0] ?? $0).tag($0) } }
        }
    }
    private func set(_ c: Clip, _ k: String, _ v: Double) {
        var look = JSON.obj((c.look?.values ?? [:]).map { .init($0.key, .num($0.value)) })
        look[k] = .num((v * 100).rounded() / 100)
        if let p = c.look?.preset { look["preset"] = .str(p) }
        model.setClip("look", look)
    }
}
let TRANSITION_NAMES = ["black": "Fade Black", "white": "Flash White", "blur": "Blur", "zoom": "Zoom", "left": "Whip Left", "right": "Whip Right", "glitch": "Glitch",
                        "dissolve": "Dissolve", "push": "Push", "slide": "Slide Over", "wipe": "Wipe", "iris": "Iris", "swipe": "Light Swipe", "ripple": "Ripple", "flash": "Flash"]
