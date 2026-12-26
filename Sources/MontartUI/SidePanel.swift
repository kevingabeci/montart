import MontartCore
import SwiftUI

struct SidePanel: View {
    @ObservedObject var model: Model
    @Namespace private var glide
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                ForEach(Tab.allCases, id: \.self) { t in
                    Button { model.tab = t } label: { Text(t.rawValue).fixedSize().padding(.horizontal, 4) }
                        .buttonStyle(Chip(on: model.tab == t, side: 2, glides: true)).focusable(false)
                        .background { if model.tab == t { RoundedRectangle(cornerRadius: 8).fill(Color(hex: 0x38383c)).matchedGeometryEffect(id: "tab", in: glide) } }
                    if t != Tab.allCases.last { Spacer(minLength: 0) }
                }
            }
            .padding(3).background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 10)).padding(10)
            .animation(Motion.spring, value: model.tab)
            switch model.tab {
            case .helper: HelperPanel(model: model, accounts: model.accounts, agent: model.agent, style: model.style)
            case .notes: NotesPanel(model: model)
            case .media: MediaPanel(model: model)
            case .words: WordsPanel(model: model, clock: model.clock)
            case .sound: SoundPanel(model: model, clock: model.clock)
            case .text: TextPanel(model: model)
            }
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .panel()
    }
}

struct NotesPanel: View {
    @ObservedObject var model: Model
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 3) {
                    ForEach(model.state?.edit.proposals ?? []) { p in SuggestionCard(model: model, proposal: p) }
                    if model.checking { CheckCard(model: model) }
                    ForEach(model.shownNotes) { n in NoteRow(model: model, note: n) }
                    if model.shownNotes.isEmpty && !model.checking {
                        Text("Press C to write a note at this moment.").foregroundStyle(Color.dim).font(.system(size: 13)).padding(.top, 30)
                    }
                }
                .padding(.horizontal, 8)
            }
            composer
        }
        .onAppear { model.focusNote = { focused = true }; if model.composing { focused = true } }
        .onChange(of: focused) { _, now in if now && !model.composing { model.beginNote() } }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 6) {
            if model.composing {
                Text(model.mark.map { "From \(clockText(Double($0.from) / model.fps)) to \(clockText(Double($0.to) / model.fps))" }
                     ?? "At \(clockText(Double(model.frame) / model.fps))")
                    .font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.coral)
                chips(NOTE_KINDS, $model.draftKind)
                chips(NOTE_ACTIONS, $model.draftAction)
            }
            TextField("Write a note (C)", text: $model.draft, axis: .vertical)
                .textFieldStyle(.plain).lineLimit(1...4).font(.system(size: 13))
                .padding(.horizontal, 12).padding(.vertical, 11)
                .background(.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 10))
                .focused($focused)
                .onKeyPress(.return, phases: .down) { press in
                    if press.modifiers.contains(.shift) { return .ignored }
                    model.submitNote(); focused = false
                    return .handled
                }
            if model.composing {
                HStack(spacing: 6) {
                    Spacer()
                    Button("Cancel") { model.cancelDraft(); focused = false }.buttonStyle(Small(on: false))
                    Button("Add Note") { model.submitNote(); focused = false }.buttonStyle(Small(on: true))
                        .disabled(model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && model.drawing.isEmpty)
                        .help("Add Note (Return)")
                }
            }
        }
        .padding(10)
    }
    private func chips(_ list: [String], _ value: Binding<String?>) -> some View {
        HStack(spacing: 2) {
            ForEach(list, id: \.self) { k in
                Button { value.wrappedValue = value.wrappedValue == k ? nil : k } label: { Text(k.capitalized).font(.system(size: 13)).fixedSize() }
                    .buttonStyle(Small(on: value.wrappedValue == k))
            }
        }
    }
    struct Small: ButtonStyle {
        let on: Bool
        func makeBody(configuration: Configuration) -> some View {
            configuration.label.padding(.horizontal, 5).frame(height: 24)
                .background(RoundedRectangle(cornerRadius: 6).fill(on ? Color.coral : .white.opacity(0.08)))
                .foregroundStyle(on ? .black : Color.dim)
                .scaleEffect(configuration.isPressed ? 0.94 : 1)
                .animation(Motion.spring, value: configuration.isPressed).animation(Motion.quick, value: on)
        }
    }
}

struct NoteRow: View {
    @ObservedObject var model: Model
    let note: Note
    @State private var reply = ""
    @State private var editing: String?
    @State private var hover = false

    var body: some View {
        let on = model.selectedNote == note.id
        let at = model.editedFrame(note)
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 11) {
                thumb.frame(width: 72, height: 41).clipShape(RoundedRectangle(cornerRadius: 6))
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(clockText(at.map { Double($0) / model.fps } ?? note.at)).fontWeight(.semibold).monospacedDigit().foregroundStyle(Color.coral)
                        if at == nil { Text("Cut Out").foregroundStyle(Color.dim) }
                        if note.status != "open" { Text(note.status.capitalized).foregroundStyle(note.status == "fixed" ? Color.green : Color.yellow) }
                    }
                    Text(note.text).lineLimit(on ? nil : 2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            if on { details }
        }
        .font(.system(size: 13))
        .padding(7)
        .background(RoundedRectangle(cornerRadius: 10).fill(.white.opacity(on ? 0.12 : hover ? 0.06 : 0)))
        .contentShape(Rectangle())
        .onTapGesture { model.select(note: note) }
        .onHover { hover = $0 }
    }

    @ViewBuilder private var thumb: some View {
        if let m = model.media[note.version] ?? model.current, let image = model.thumbs.image(m.url, note.at) {
            Image(decorative: image, scale: 1).resizable().scaledToFill()
        } else {
            Color.white.opacity(0.08)
        }
    }

    @ViewBuilder private var details: some View {
        if note.kind != nil || note.action != nil {
            Text([note.kind, note.action].compactMap { $0?.capitalized }.joined(separator: ", ")).foregroundStyle(Color.dim)
        }
        ForEach(note.replies) { r in
            Text("\(r.by == "agent" ? "Agent" : "You"): \(r.text)").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
        }
        if editing != nil {
            TextField("Note", text: Binding(get: { editing ?? "" }, set: { editing = $0 }), axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .onSubmit { let t = editing ?? ""; model.note { try $0.update(note.id, text: t) }; editing = nil }
        }
        TextField("Reply", text: $reply).textFieldStyle(.roundedBorder)
            .onSubmit { let t = reply; model.note { try $0.reply(note.id, t) }; reply = "" }
        HStack(spacing: 2) {
            Button(note.status == "working" ? "Open" : "Working") { model.note { try $0.setStatus(note.id, note.status == "working" ? "open" : "working", version: model.viewing) } }
            Button(note.status == "fixed" ? "Reopen" : "Fixed") { model.note { try $0.setStatus(note.id, note.status == "fixed" ? "open" : "fixed", version: model.viewing) } }
            Button("Edit") { editing = note.text }
            if model.project?.ref.folder != true || note.via == "kgr" { Button("Delete") { model.note { try $0.remove(note.id) } } }
        }
        .buttonStyle(Chip(height: 26))
    }
}

struct SuggestionCard: View {
    @ObservedObject var model: Model
    let proposal: Proposal
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Suggestion").fontWeight(.semibold).foregroundStyle(Color.coral)
            Text(proposal.text).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 2) {
                Button("Preview") { model.preview(proposal.id) }.buttonStyle(Chip(on: model.proposalPreview == proposal.id, height: 26))
                Button("Accept") { model.answer(proposal.id, accept: true) }.buttonStyle(Chip(solid: true, height: 26))
                Button("Turn Down") { model.answer(proposal.id, accept: false) }.buttonStyle(Chip(height: 26))
            }
        }
        .font(.system(size: 13)).padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 10).fill(Color.coral.opacity(0.14)))
    }
}

/// The same moment before and after, for each note marked fixed in this version.
struct CheckCard: View {
    @ObservedObject var model: Model
    @State private var why = ""
    var body: some View {
        if model.fixes.indices.contains(model.checkIndex) {
            let note = model.fixes[model.checkIndex]
            VStack(alignment: .leading, spacing: 8) {
                Text("Check Fixes, \(model.checkIndex + 1) of \(model.fixes.count)").fontWeight(.semibold)
                Text(note.text).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    side("Before", note.version, note.at)
                    side("After", model.viewing, note.at)
                }
                TextField("What is still wrong (optional)", text: $why).textFieldStyle(.roundedBorder)
                HStack(spacing: 2) {
                    Button("Looks Good (G)") { model.judge(good: true); why = "" }.buttonStyle(Chip(solid: true, height: 26))
                    Button("Still Wrong (W)") { model.judge(good: false, text: why); why = "" }.buttonStyle(Chip(on: true, height: 26))
                }
            }
            .font(.system(size: 13)).padding(10)
            .background(RoundedRectangle(cornerRadius: 10).fill(.white.opacity(0.08)))
        }
    }
    private func side(_ title: String, _ version: String, _ at: Double) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Group {
                if let m = model.media[version], let image = model.thumbs.image(m.url, at) { Image(decorative: image, scale: 1).resizable().scaledToFit() }
                else { Color.white.opacity(0.08).frame(height: 70) }
            }
            .clipShape(RoundedRectangle(cornerRadius: 6))
            Text(title).foregroundStyle(Color.dim)
        }
    }
}

struct SoundPanel: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: Clock
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let e = model.shown {
                    CleanControls(model: model, amount: e.clean)
                    Divider()
                    AddedSounds(model: model, accounts: model.accounts, edit: e)
                    Divider()
                    ForEach(model.layers, id: \.self) { layer in LayerControls(model: model, edit: e, layer: layer, frame: model.frame) }
                    Divider()
                    if (model.layers.contains("music") || e.sounds.contains { $0.kind == "music" }) {
                        Toggle("Music Under Voice", isOn: Binding(get: { e.duck != nil }, set: { model.duck($0, db: e.duck?.db ?? -8) }))
                        if let d = e.duck {
                            Picker("Turn Down By", selection: Binding(get: { d.db }, set: { model.duck(true, db: $0) })) {
                                ForEach([-4.0, -8, -12, -18], id: \.self) { Text("\(Int($0)) dB").tag($0) }
                            }
                        }
                        Toggle("Keep Music Going Under Cuts", isOn: Binding(get: { e.musicRuns }, set: { model.musicRuns($0) }))
                    } else {
                        Text("This video has one sound layer, so there is no separate music to duck.").foregroundStyle(Color.dim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Text("Volume above 0 dB is heard in the export.").foregroundStyle(Color.dim)
                }
            }
            .font(.system(size: 13)).padding(14).disabled(!model.canEdit)
        }
    }
}

/// Noise and echo off the voice, with one switch.
struct CleanControls: View {
    @ObservedObject var model: Model
    let amount: Double?
    @State private var held: Double?
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Toggle("Clean Voice", isOn: Binding(get: { amount != nil }, set: { model.setClean($0 ? 0.85 : nil) })).fontWeight(.semibold)
                Spacer()
                if model.cleaning { ProgressView().controlSize(.small); Text("Cleaning").foregroundStyle(Color.dim) }
            }
            if let a = amount {
                Slider(value: Binding(get: { held ?? a }, set: { held = $0 }), in: 0.1...1) { going in if !going, let h = held { model.setClean((h * 20).rounded() / 20); held = nil } }.accessibilityLabel("How much noise is taken off")
            }
            Text("Takes noise and echo off the voice, on this Mac.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Music, effects and spoken lines laid over the film.
struct AddedSounds: View {
    @ObservedObject var model: Model
    @ObservedObject var accounts: Accounts
    let edit: Edit
    @State private var kind = "music"
    @State private var text = ""
    @State private var speaker = Story.george
    @State private var drag: [String: Double] = [:]
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Add Sound").fontWeight(.semibold)
            Picker("", selection: $kind) { Text("Music").tag("music"); Text("Effect").tag("fx"); Text("Voice").tag("voice") }.pickerStyle(.segmented).labelsHidden()
            TextField(kind == "music" ? "Calm piano, slow, hopeful" : kind == "fx" ? "A door creaks open" : "Words to speak", text: $text, axis: .vertical).textFieldStyle(.roundedBorder).lineLimit(1...4)
            if kind == "voice" { VoicePicker(accounts: accounts, speaker: $speaker) }
            HStack(spacing: 6) {
                Button(model.makingSound ? "Making It" : kind == "music" ? "Make Music" : kind == "fx" ? "Make Effect" : "Speak It") { add() }.buttonStyle(Chip(solid: true))
                    .disabled(model.makingSound || StoryRender.blank(text))
                Button("Choose a File") { choose() }.buttonStyle(Chip(on: true)).disabled(model.makingSound)
                if model.makingSound { ProgressView().controlSize(.small) }
            }
            Text((kind == "music" ? edit.sounds.contains { $0.kind == "music" } ? "Plays together with the music below. Remove that one to replace it." : "Plays under the whole film." : "Starts at the playhead.")
                 + " Making a sound uses ElevenLabs credits.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
            ForEach(edit.sounds) { s in
                if edit.anchorAt(clip: s.clip, f: s.f) == nil {
                    HStack(spacing: 4) {
                        Text("\(s.name), in a part that is trimmed away").foregroundStyle(Color.dim).lineLimit(2)
                        Spacer(minLength: 2)
                        IconButton(symbol: "xmark", label: "Remove this sound") { change(s.id, [.init("remove", .bool(true))]) }
                    }
                }
                if let at = edit.anchorAt(clip: s.clip, f: s.f) {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            Button(clockText(Double(at) / edit.fps)) { model.seek(at) }.buttonStyle(Chip(height: 24))
                            Text(s.name).lineLimit(1).truncationMode(.tail).help(s.name)
                            Spacer(minLength: 2)
                            Text("\(Int(drag[s.id] ?? s.db)) dB").monospacedDigit().foregroundStyle(Color.dim)
                            IconButton(symbol: "xmark", label: "Remove this sound") { change(s.id, [.init("remove", .bool(true))]) }
                        }
                        Slider(value: Binding(get: { drag[s.id] ?? s.db }, set: { drag[s.id] = $0 }), in: -40...12) { going in
                            if !going, let d = drag[s.id] { change(s.id, [.init("db", .num(d.rounded()))]); drag[s.id] = nil }
                        }.accessibilityLabel("\(s.name) volume")
                        HStack(spacing: 6) {
                            fade("Fade In", s.fadeIn, s.kind == "music" ? 0.4 : 0) { change(s.id, [.init("fadeIn", $0)]) }
                            fade("Fade Out", s.fadeOut, s.kind == "music" ? 1.5 : 0) { change(s.id, [.init("fadeOut", $0)]) }
                        }
                    }
                }
            }
        }
    }
    private func fade(_ name: String, _ now: Int?, _ usual: Double, _ set: @escaping (JSON) -> Void) -> some View {
        Menu("\(name) \(String(format: "%g", now.map { (Double($0) / edit.fps * 10).rounded() / 10 } ?? usual))s") {
            ForEach([0, 0.5, 1, 2, 3, 5], id: \.self) { v in Button("\(String(format: "%g", v))s") { set(.int(Int((v * edit.fps).rounded()))) } }
        }.menuStyle(.borderlessButton).fixedSize()
    }
    private func change(_ id: String, _ more: [JSON.Pair]) { model.edit(.obj([.init("op", .str("sound")), .init("id", .str(id))] + more)) }
    private func add(_ file: URL? = nil) {
        let words = text
        Task {
            do { _ = try await model.addSound(kind, words, file: file, speaker: speaker); if file == nil { text = "" } } catch { model.say(error.localizedDescription) }
            if file == nil { await accounts.refresh() }
        }
    }
    private func choose() {
        let p = NSOpenPanel()
        p.allowedContentTypes = [.audio]
        if p.runModal() == .OK, let u = p.url { add(u) }
    }
}

struct LayerControls: View {
    @ObservedObject var model: Model
    let edit: Edit
    let layer: String
    let frame: Int
    @State private var dragging: Double?
    var body: some View {
        let state = edit.layers[layer]!
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                Text(model.layerName(layer)).fontWeight(.semibold)
                Spacer()
                Text("\(Int(dragging ?? state.db)) dB").monospacedDigit().foregroundStyle(Color.dim)
                Button("Solo") { model.toggleSolo(layer) }.buttonStyle(Chip(on: model.solo == layer, height: 24))
                Button("Mute") { model.layer(layer, mute: !state.mute) }.buttonStyle(Chip(on: state.mute, height: 24))
            }
            Slider(value: Binding(get: { dragging ?? state.db }, set: { dragging = $0 }), in: -30...12) { editing in
                if !editing, let d = dragging { model.layer(layer, db: d); dragging = nil }
            }
            .accessibilityLabel("\(model.layerName(layer)) volume")
            meter
            Button("Add Volume Point Here") { model.addPoint(layer, db: 0) }.buttonStyle(Chip(height: 24))
            ForEach(edit.points.filter { $0.layer == layer }) { p in
                if let at = edit.anchorAt(clip: p.clip, f: p.f) {
                    HStack(spacing: 4) {
                        Button(clockText(Double(at) / edit.fps)) { model.seek(at) }.buttonStyle(Chip(height: 24))
                        Stepper("\(Int(p.db)) dB", value: Binding(get: { p.db }, set: { model.edit(.object(["op": .str("point"), "id": .str(p.id), "db": .num($0)])) }), in: -40...12, step: 2)
                        Spacer()
                        IconButton(symbol: "xmark", label: "Remove this point") { model.removePoint(p.id) }
                    }
                }
            }
        }
    }
    private var meter: some View {
        var level = 0.0
        if let s = edit.toSource(Double(frame)), let pk = model.peaks["\(s.src)/\(layer)"] {
            let i = Int(s.f / edit.fps * 100)
            if pk.indices.contains(i) { level = Double(pk[i]) * pow(10, max(-60, edit.gain(layer, at: Double(frame))) / 20) }
        }
        return GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.1))
                Capsule().fill(level > 1 ? Color.coral : .white).frame(width: g.size.width * min(1, level))
            }
        }
        .frame(height: 4)
        .accessibilityHidden(true)
    }
}

struct TextPanel: View {
    @ObservedObject var model: Model
    @State private var text = ""
    @State private var style = "title"
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                TextField("Text to show", text: $text).textFieldStyle(.roundedBorder)
                Picker("Style", selection: $style) { ForEach(TEXT_STYLES, id: \.self) { Text(TEXT_LOOKS[$0]!.name).tag($0) } }.pickerStyle(.segmented)
                Button("Add at the Playhead") { model.addText(text, style: style); text = "" }.buttonStyle(Chip(solid: true))
                    .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                if let e = model.shown {
                    ForEach(e.texts) { t in TextRow(model: model, item: t, at: e.anchorAt(clip: t.clip, f: t.f), fps: e.fps) }
                    if !e.texts.isEmpty { Text("Drag a text on the picture to move it.").foregroundStyle(Color.dim) }
                    Divider()
                    Toggle("Captions", isOn: Binding(get: { e.captions.on }, set: { model.captions(on: $0) }))
                    if e.captions.on {
                        CaptionControls(model: model, look: e.captions)
                        if model.words[model.viewing] == nil {
                            Text("Captions need the words of this video.").foregroundStyle(Color.dim)
                            Button("Go to Words") { model.tab = .words }.buttonStyle(Chip(on: true))
                        }
                    }
                }
            }
            .font(.system(size: 13)).padding(14).disabled(!model.canEdit)
        }
    }
}

/// How the captions look, each style shown as it reads.
struct CaptionControls: View {
    @ObservedObject var model: Model
    let look: Captions
    @State private var held: [String: Double] = [:]
    var body: some View {
        let own = CAPTION_LOOKS[look.style]!
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
            ForEach(["pop", "karaoke", "glow", "word", "phrase", "plain"], id: \.self) { s in
                let l = CAPTION_LOOKS[s]!, on = look.style == s
                Button { set("style", .str(s)) } label: {
                    HStack(spacing: 3) {
                        Text(l.caps ? "SAY" : "Say").fontWeight(l.weight >= 800 ? .black : l.weight >= 600 ? .bold : .regular).foregroundStyle(l.follow == "light" ? .white.opacity(0.5) : .white)
                        Text(l.caps ? "IT" : "it").fontWeight(l.weight >= 800 ? .black : l.weight >= 600 ? .bold : .regular).foregroundStyle(l.follow == "color" ? Color(hex: 0xffd84d) : .white)
                            .padding(.horizontal, l.follow == "box" ? 4 : 0).background(l.follow == "box" ? Color.coral : .clear, in: RoundedRectangle(cornerRadius: 4))
                    }
                    .font(.system(size: 14)).frame(maxWidth: .infinity).frame(height: 40)
                    .background(l.boxed ? Color.black : .clear, in: RoundedRectangle(cornerRadius: 6)).padding(4)
                    .background(RoundedRectangle(cornerRadius: 10).fill(.white.opacity(0.07)))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color.coral, lineWidth: on ? 2 : 0)).contentShape(Rectangle())
                }.buttonStyle(.plain).help(l.name).accessibilityLabel(l.name)
            }
        }
        slider("Size", "size", 0.5...2, look.size ?? 1)
        slider("Height", "y", 0.05...0.97, look.y ?? own.y)
        Toggle("Capitals", isOn: Binding(get: { look.caps ?? own.caps }, set: { set("caps", .bool($0)) }))
        if own.follow != "light" { ColorPicker(own.follow == nil ? "Colour" : "Spoken Word", selection: Binding(get: { Color(hexString: look.color ?? (own.follow == nil ? "#ffffff" : own.follow == "box" ? "#ff6a5c" : "#ffd84d")) }, set: { set("color", .str(hexText($0))) }), supportsOpacity: false) }
    }
    private func set(_ k: String, _ v: JSON) { model.edit(.obj([.init("op", .str("captions")), .init(k, v)])) }
    private func slider(_ name: String, _ key: String, _ range: ClosedRange<Double>, _ now: Double) -> some View {
        HStack {
            Text(name).foregroundStyle(Color.dim).frame(width: 54, alignment: .leading)
            Slider(value: Binding(get: { held[key] ?? now }, set: { held[key] = $0 }), in: range) { going in if !going, let v = held[key] { set(key, .num((v * 100).rounded() / 100)); held[key] = nil } }.accessibilityLabel(name)
        }
    }
}

struct TextRow: View {
    @ObservedObject var model: Model
    let item: FilmText
    let at: Int?
    let fps: Double
    @State private var text = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            TextField("Text", text: $text).textFieldStyle(.roundedBorder)
                .onSubmit { model.changeText(item.id, [("text", .str(text))]) }
                .onAppear { text = item.text }
                .onChange(of: item.text) { _, now in text = now }
            HStack(spacing: 4) {
                if let at { Button(clockText(Double(at) / fps)) { model.seek(at) }.buttonStyle(Chip(height: 24)) }
                Stepper("\(String(format: "%.1f", Double(item.dur) / fps))s", value: Binding(
                    get: { item.dur }, set: { model.changeText(item.id, [("dur", .int(max(1, $0)))]) }), step: max(1, Int(fps / 2)))
                Spacer()
                IconButton(symbol: item.behind ? "person.fill" : "person", label: item.behind ? "Put in front of the person" : "Put behind the person") { model.changeText(item.id, [("behind", .bool(!item.behind))]) }
                IconButton(symbol: "xmark", label: "Remove this text") { model.changeText(item.id, [("remove", .bool(true))]) }
            }
        }
        .padding(8).background(RoundedRectangle(cornerRadius: 8).fill(.white.opacity(0.06)))
    }
}
