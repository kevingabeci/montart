import AVFoundation
import MontartCore
import SwiftUI
import UniformTypeIdentifiers

public struct RootView: View {
    @ObservedObject var model: Model
    @State private var dropping = false
    @State private var gulp = 0
    /// nil when there is no opening to show; otherwise whether it is the short one.
    @State private var opening: Bool?
    /// Only the real window asks for accounts, not a picture drawn off screen.
    private let asks: Bool
    public init(model: Model, playsOpening: Bool = false) {
        self.model = model
        asks = playsOpening
        _opening = State(initialValue: playsOpening ? OpeningView.next() : nil)
    }

    public var body: some View {
        ZStack(alignment: .top) {
            Color.black
            if let glow = model.glow, !model.theatre, !model.showStory, !model.showStudio {
                Image(decorative: glow, scale: 1).resizable().interpolation(.high)
                    .frame(maxWidth: .infinity).frame(height: 660).opacity(0.58)
                    .mask(LinearGradient(colors: [.white, .white, .clear], startPoint: .top, endPoint: .bottom))
                    .animation(.easeInOut(duration: 0.45), value: model.glow)
                    .allowsHitTesting(false)
            }
            if model.showStudio { StudioView(model: model, studio: model.studio, agent: model.agent).transition(.opacity.combined(with: .scale(scale: 0.985))) }
            else if model.showStory { StoryView(model: model, agent: model.agent, accounts: model.accounts).transition(.opacity.combined(with: .scale(scale: 0.985))) } 
            else if model.project == nil { WelcomeView(model: model, ready: opening == nil, hungry: dropping, gulp: gulp).transition(.opacity.combined(with: .scale(scale: 1.03))) }
            else { editor.transition(.opacity.combined(with: .scale(scale: 0.985))) }
            if let text = model.message {
                Text(text).font(.system(size: 13, weight: .medium)).padding(.horizontal, 16).padding(.vertical, 10)
                    .panel(10).padding(.top, 56).transition(.move(edge: .top).combined(with: .opacity))
                    .accessibilityAddTraits(.updatesFrequently)
            }
            if let quick = opening { OpeningView(quick: quick) { opening = nil } }
            if dropping {
                RoundedRectangle(cornerRadius: 16).strokeBorder(Color.coral, lineWidth: 2).padding(6).allowsHitTesting(false)
            }
        }
        .animation(Motion.spring, value: model.message)
        .animation(Motion.spring, value: place)
        .frame(minWidth: 1100, minHeight: 700)
        .foregroundStyle(Color(hex: 0xf4f4f5))
        .environment(\.colorScheme, .dark)
        .tint(.coral)
        .ignoresSafeArea()
        .dropDestination(for: URL.self) { urls, _ in
            let asVersion = NSEvent.modifierFlags.contains(.option)
            Task {
                // On the first screen the bird swallows it before the editor comes in.
                if place == 0 && Motion.spring != nil { gulp += 1; try? await Task.sleep(for: .milliseconds(520)) }
                // On an open film, files join it. Another project still opens as its own.
                if model.showStudio { model.studio.add(urls) }
                else if place == 2 && !asVersion && !urls.contains(where: { FolderStore.isProject($0) }) { await model.take(urls) }
                else { await model.open(urls: urls, asVersion: asVersion) }
            }
            return true
        } isTargeted: { dropping = $0 }
        .sheet(isPresented: $model.showAccounts) { AccountsView(model: model, accounts: model.accounts) { model.showAccounts = false } }
        .onChange(of: opening == nil, initial: true) { _, over in if over && asks && !model.accounts.welcomed { model.showAccounts = true } }
        .sheet(item: $model.sheet) { sheet in
            switch sheet {
            case .export: ExportSheet(model: model)
            case .help: HelpSheet(model: model)
            case .record: RecordSheet(model: model, recorder: model.recorder)
            case .score: ScoreSheet(model: model)
            }
        }
    }

    /// The first screen, the cards or the editor.
    private var place: Int { model.showStory || model.showStudio ? 1 : model.project == nil ? 0 : 2 }

    private var editor: some View {
        VStack(spacing: 0) {
            if !model.theatre { TopBar(model: model) }
            HStack(spacing: 12) {
                StageView(model: model, clock: model.clock).frame(maxWidth: .infinity, maxHeight: .infinity)
                if !model.theatre && model.side { SidePanel(model: model).frame(width: 356).transition(.move(edge: .trailing).combined(with: .opacity)) }
            }
            .animation(Motion.spring, value: model.side)
            .padding(.horizontal, 12)
            ControlsView(model: model, clock: model.clock).frame(height: 66).padding(.horizontal, 12)
            if !model.theatre {
                if model.compare == nil {
                    EditBar(model: model).frame(height: 36).padding(.horizontal, 12).padding(.bottom, 6)
                    TimelinePanel(model: model).frame(height: 232).panel().padding([.horizontal, .bottom], 12)
                } else {
                    CompareBar(model: model, clock: model.clock).frame(height: 70).panel().padding([.horizontal, .bottom], 12)
                }
            }
        }
    }
}

struct WelcomeView: View {
    @ObservedObject var model: Model
    var ready = true
    var hungry = false
    var gulp = 0
    @State private var look = CGPoint.zero
    @State private var wave = 0
    @State private var shown = false
    @State private var sleepy = false
    @State private var touched = Date()
    var body: some View {
        VStack(spacing: 18) {
            BrandView(size: 210, mascot: true, look: look, wave: wave, gulp: gulp, hungry: hungry, sleepy: sleepy)
                .background { Circle().fill(RadialGradient(colors: [Color.coral.opacity(hungry ? 0.34 : 0.17), .clear], center: .center, startRadius: 0, endRadius: 270)).frame(width: 540, height: 540).offset(x: look.x * 14, y: look.y * 10).animation(Motion.spring, value: hungry).allowsHitTesting(false) }
                .scaleEffect(shown ? 1 : 0.86).animation(Motion.spring, value: shown)
            Text("Montart").font(.system(size: 34, weight: .semibold)).modifier(Arrive(shown: shown, turn: 0))
            Text(hungry ? "Drop it. I'm ready." : "Drop a video here to watch it, leave notes and edit it.").font(.system(size: 15)).foregroundStyle(hungry ? Color.white : Color.dim).contentTransition(.opacity).animation(Motion.quick, value: hungry).modifier(Arrive(shown: shown, turn: 1))
            HStack(spacing: 10) {
                Button("Open a Video") { model.openPanel() }.buttonStyle(Chip(solid: true, height: 34))
                Button("New Video") { model.newStory() }.buttonStyle(Chip(on: true, height: 34))
                Button("Studio") { model.newScript() }.buttonStyle(Chip(on: true, height: 34)).help("Draw a film: motion graphics, 3D and sound")
                Button("Record") { model.beginRecording() }.buttonStyle(Chip(on: true, height: 34))
            }.modifier(Arrive(shown: shown, turn: 2))
            AccountLine(model: model, accounts: model.accounts).modifier(Arrive(shown: shown, turn: 3))
            Text("Your videos stay on this Mac. Montazhier gets the words and pictures it needs, and ElevenLabs the text to speak.").font(.system(size: 13)).foregroundStyle(Color.dim).modifier(Arrive(shown: shown, turn: 4))
            if !model.projects.isEmpty || !model.library.drafts().isEmpty || !model.library.scripts(home: nil).isEmpty {
                VStack(spacing: 4) {
                    ForEach(model.library.drafts().prefix(3)) { d in
                        Button("\(d.story.title), cards only") { model.openStory(d) }.buttonStyle(Chip(height: 30))
                    }
                    ForEach(model.library.scripts(home: nil).filter { d in !model.projects.contains { $0.id == d.id } }.prefix(3)) { d in
                        Button("\(d.name), script only") { model.openScript(d) }.buttonStyle(Chip(height: 30))
                    }
                    ForEach(model.projects.prefix(5)) { p in
                        Button(p.name) { Task { await model.select(p) } }.buttonStyle(Chip(height: 30))
                    }
                }.padding(.top, 14).modifier(Arrive(shown: shown, turn: 5))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(GeometryReader { g in
            Color.clear.contentShape(Rectangle()).onContinuousHover { phase in
                touched = Date(); if sleepy { sleepy = false }
                if case .active(let p) = phase {
                    look = CGPoint(x: (p.x / max(1, g.size.width) - 0.5) * 2, y: (p.y / max(1, g.size.height) - 0.35) * 2)
                } else { look = .zero }
            }
        })
        .onChange(of: ready, initial: true) { _, now in
            if now && !shown { shown = true; touched = Date(); wave += 1 }
        }
        .onChange(of: hungry) { touched = Date(); sleepy = false }
        // Left alone for half a minute, the bird nods off until the pointer comes back.
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                if shown && !sleepy && !hungry && Date().timeIntervalSince(touched) > 30 { sleepy = true }
            }
        }
    }
}

/// Each line of the first screen rises into place a moment after the one above it.
private struct Arrive: ViewModifier {
    let shown: Bool
    let turn: Int
    func body(content: Content) -> some View {
        content.opacity(shown ? 1 : 0).offset(y: shown ? 0 : 16).animation(Motion.spring?.delay(0.06 * Double(turn)), value: shown)
    }
}

struct TopBar: View {
    @ObservedObject var model: Model
    @State private var history = false
    @State private var films = false
    var body: some View {
        ZStack {
            HStack(spacing: 8) {
                Text(model.project?.ref.name ?? "").fontWeight(.semibold).lineLimit(1)
                if let p = model.project, let v = model.current {
                    Menu {
                        ForEach(p.versions) { version in
                            Button(title(version)) { model.view(version.id) }
                        }
                        Divider()
                        if !p.ref.folder { Button("Add Version...") { model.openPanel(asVersion: true) } }
                        Button("Score This Version...") { model.sheet = .score }
                        Button("Check Fixes (Y)") { model.toggleCheck() }
                        if model.state?.edit.base != v.id { Button("Edit This Version") { model.startEditingThisVersion() } }
                    } label: {
                        Text("Version \(v.id.dropFirst())\(score)").foregroundStyle(Color.dim)
                    }
                    .menuStyle(.button).buttonStyle(.plain).fixedSize()
                }
            }
            .frame(maxWidth: 340)
            HStack(spacing: 6) {
                Wordmark(model: model)
                Spacer()
                Button("Open") { films.toggle() }.buttonStyle(Chip(on: films))
                    .popover(isPresented: $films, arrowEdge: .bottom) { FilmsList(model: model) { films = false } }
                if model.draftStory != nil { Button("Cards") { model.pause(); model.showStory = true }.buttonStyle(Chip()).help("The story cards this film was made from") }
                if let id = model.project?.ref.id, let d = model.library.script(id) { Button("Script") { model.openScript(d) }.buttonStyle(Chip()).help("The script this film was made from") }
                Button("Compare") { model.toggleCompare() }.buttonStyle(Chip(on: model.compare != nil))
                Button("History") { history.toggle() }.buttonStyle(Chip(on: history))
                    .popover(isPresented: $history, arrowEdge: .bottom) { HistoryList(model: model) }
                Button("Export") { model.sheet = .export }.buttonStyle(Chip(solid: true))
            }
            .padding(.trailing, 16)
        }
        .font(.system(size: 13))
        .frame(height: 52)
    }
    private func title(_ v: VersionMedia) -> String {
        let s = (try? model.project?.book.score(v.id))?.map { ", \(format($0.score)) out of 10" } ?? ""
        return "\(v.id == model.viewing ? "Showing " : "")Version \(v.id.dropFirst()): \(v.label)\(s)"
    }
    private var score: String {
        (try? model.project?.book.score(model.viewing))?.map { ", \(format($0.score))/10" } ?? ""
    }
    private func format(_ d: Double) -> String { d == d.rounded() ? String(Int(d)) : String(d) }
}

struct HistoryList: View {
    @ObservedObject var model: Model
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("History").font(.system(size: 14, weight: .semibold))
                Spacer()
                Button("Undo") { model.undo(-1) }.buttonStyle(Chip()).disabled(model.state?.canUndo != true)
                Button("Redo") { model.undo(1) }.buttonStyle(Chip()).disabled(model.state?.canRedo != true)
            }
            if let s = model.state, !s.history.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(s.history.enumerated()).reversed(), id: \.offset) { i, step in
                            HStack {
                                Text(step.label)
                                Spacer()
                                Text(plainDate(step.at)).foregroundStyle(Color.dim)
                            }
                            .font(.system(size: 13))
                            .opacity(i < s.cursor ? 1 : 0.4)
                            .padding(.vertical, 3)
                        }
                    }
                }.frame(height: min(320, CGFloat(s.history.count) * 24))
            } else {
                Text("No edits yet.").foregroundStyle(Color.dim)
            }
        }
        .padding(14).frame(width: 300)
    }
}

func plainDate(_ iso: String?) -> String {
    guard let iso, let d = ISO8601DateFormatter().date(from: iso) else { return "" }
    let f = DateFormatter()
    f.dateFormat = "d MMM, HH:mm"
    return f.string(from: d)
}

/// Every project, and the way to a new one, under Open in the top bar.
struct FilmsList: View {
    @ObservedObject var model: Model
    let done: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Your Videos").font(.system(size: 14, weight: .semibold))
                Spacer()
                Button("Studio") { done(); model.newScript() }.buttonStyle(Chip(height: 30))
                Button("New Video") { done(); model.newStory() }.buttonStyle(Chip(height: 30))
                Button { done(); model.openPanel() } label: { Label("Open a Video", systemImage: "plus") }.buttonStyle(Chip(height: 30))
            }
            ScrollView(showsIndicators: false) {
                LazyVGrid(columns: [GridItem(.fixed(154), spacing: 14), GridItem(.fixed(154))], alignment: .leading, spacing: 14) {
                    ForEach(model.projects) { p in FilmRow(model: model, ref: p, done: done) }
                }
                .padding(3)
            }
            .frame(height: min(430, CGFloat((model.projects.count + 1) / 2) * 122))
        }
        .padding(14).frame(width: 356)
    }
}

struct FilmRow: View {
    @ObservedObject var model: Model
    let ref: ProjectRef
    let done: () -> Void
    @State private var hover = false
    var body: some View {
        let on = model.project?.ref.id == ref.id
        Button { done(); Task { await model.select(ref) } } label: {
            VStack(alignment: .leading, spacing: 5) {
                ZStack {
                    Color.white.opacity(0.06)
                    if let poster = model.posters[ref.id] { Image(decorative: poster, scale: 1).resizable().scaledToFill() }
                }
                .frame(width: 148, height: 83).clipShape(RoundedRectangle(cornerRadius: 8))
                .opacity(on || hover ? 1 : 0.6)
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.white, lineWidth: on ? 2 : 0).padding(-3))
                Text(ref.name).font(.system(size: 13, weight: on ? .semibold : .regular)).foregroundStyle(on ? .white : Color.dim).lineLimit(1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .contextMenu { Button("Remove From Montart") { model.removeProject(ref) } }
        .task(id: ref.id) { await model.loadPoster(ref) }
    }
}
