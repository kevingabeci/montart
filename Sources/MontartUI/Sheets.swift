import AppKit
import MontartCore
import SwiftUI

struct ExportSheet: View {
    @ObservedObject var model: Model
    @State private var kind = ExportKind.youtube
    @State private var markedOnly = false
    private var reshapes: Bool { kind == .short || (kind == .custom && model.exportOptions.shape != .film) }
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Export").font(.system(size: 18, weight: .semibold))
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 3), spacing: 6) {
                ForEach(ExportKind.allCases) { k in
                    Button { kind = k; model.exportResult = nil } label: { Text(k.rawValue).frame(maxWidth: .infinity) }.buttonStyle(Chip(solid: kind == k, height: 32)).focusable(false)
                        .background(RoundedRectangle(cornerRadius: 8).fill(.white.opacity(kind == k ? 0 : 0.07)))
                }
            }
            Text(kind.blurb + (kind == .gif ? "" : " Sound is set to -14 LUFS.")).foregroundStyle(Color.dim)
            if kind == .custom {
                HStack {
                    Picker("Shape", selection: $model.exportOptions.shape) { ForEach(ExportOptions.Shape.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                    Picker("Size", selection: $model.exportOptions.side) {
                        Text("As the Film").tag(Int?.none)
                        ForEach([("4K", 2160), ("1440p", 1440), ("1080p", 1080), ("720p", 720), ("480p", 480)], id: \.1) { Text($0.0).tag(Int?.some($0.1)) }
                    }
                    Picker("Format", selection: $model.exportOptions.codec) { ForEach(ExportOptions.Codec.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                }
            }
            if reshapes {
                Picker("", selection: $model.exportOptions.fit) { ForEach(ExportOptions.Fit.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.segmented).labelsHidden()
                if model.exportOptions.fit == .fixed { cropPicker }
                else { Text(model.exportOptions.fit == .follow ? "Montart finds the faces and keeps them in the picture, shot by shot." : "Nothing is cut off. The rest is filled with a soft copy of the picture.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true) }
            }
            if model.mark != nil { Toggle("Only the marked stretch", isOn: $markedOnly) }
            CheckBox(model: model)
            if let p = model.exportProgress {
                HStack(spacing: 12) {
                    BrandView(size: 56, mascot: true, busy: true)
                    ProgressView(value: p)
                }
                HStack { Text("\(model.exportStep), \(Int(p * 100)) percent"); Spacer(); Button("Cancel Export") { model.cancelExport() } }
            } else if let r = model.exportResult {
                HStack(spacing: 12) {
                    BrandView(size: 56, mascot: true, cheer: 1)
                    Text("Saved \(r.url.lastPathComponent).")
                }
                ForEach(r.warnings, id: \.self) { Text($0).foregroundStyle(Color.yellow) }
                Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([r.url]) }
            }
            HStack {
                Menu("More") {
                    Button("Subtitles, SRT...") { model.saveWords("srt") }
                    Button("Subtitles, VTT...") { model.saveWords("vtt") }
                    Button("Copy Chapters for YouTube") { model.copyChapters() }.disabled(model.chapters.isEmpty)
                    Divider()
                    Button("For Final Cut Pro or DaVinci Resolve...") { model.saveWords("fcpxml") }
                }.fixedSize()
                Spacer()
                Button("Close") { model.sheet = nil }.keyboardShortcut(.cancelAction)
                Button("Export...") { model.startExport(kind, markedOnly: markedOnly) }.keyboardShortcut(.defaultAction)
                    .disabled(model.exportProgress != nil || model.shown == nil)
            }
        }
        .padding(22).frame(width: 500)
    }
    /// Drag the tall window over the picture to choose what a Short shows.
    private var cropPicker: some View {
        let size = model.current?.size ?? CGSize(width: 16, height: 9)
        let width: CGFloat = 456, height = min(300, width * size.height / max(1, size.width))
        let window = min(width, height * (kind == .short ? 9.0 / 16 : model.exportOptions.shape.ratio ?? 1))
        return ZStack(alignment: .leading) {
            if let m = model.current, let image = model.thumbs.image(m.url, model.sourceSeconds) {
                Image(decorative: image, scale: 1).resizable()
            } else { Color.white.opacity(0.08) }
            RoundedRectangle(cornerRadius: 4).strokeBorder(Color.coral, lineWidth: 2)
                .frame(width: window).offset(x: min(width - window, max(0, model.crop * width - window / 2)))
        }
        .frame(width: width, height: height)
        .gesture(DragGesture(minimumDistance: 0).onChanged { model.crop = min(1, max(0, $0.location.x / width)) })
        .accessibilityLabel("Part of the picture the Short shows")
    }
}

struct HelpSheet: View {
    @ObservedObject var model: Model
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack { Text("All Keys").font(.system(size: 18, weight: .semibold)); Spacer(); Button("Close") { model.sheet = nil }.keyboardShortcut(.cancelAction) }
            HStack(alignment: .top, spacing: 28) {
                column(["Watch", "Versions"])
                column(["Edit", "Notes"])
                column(["Timeline"])
            }
        }
        .padding(22).frame(width: 980)
    }
    private func column(_ groups: [String]) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            ForEach(groups, id: \.self) { g in
                Text(g).font(.system(size: 14, weight: .semibold)).padding(.top, 6)
                ForEach(Array(KEYS.filter { $0.group == g && $0.keys != nil }.enumerated()), id: \.offset) { _, k in
                    HStack(alignment: .top, spacing: 8) {
                        Text(k.keys!).font(.system(size: 13, weight: .semibold, design: .monospaced)).frame(width: 118, alignment: .leading)
                        Text(k.what).font(.system(size: 13)).foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ScoreSheet: View {
    @ObservedObject var model: Model
    @State private var score = 7.0
    @State private var line = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Score Version \(model.viewing.dropFirst())").font(.system(size: 18, weight: .semibold))
            Text("\(Int(score)) out of 10").font(.system(size: 28, weight: .light))
            Slider(value: $score, in: 0...10, step: 1)
            TextField("One line about it", text: $line).textFieldStyle(.roundedBorder)
            HStack {
                Button("Clear") { model.note { try $0.setScore(model.viewing, nil, "") }; model.sheet = nil }
                Spacer()
                Button("Cancel") { model.sheet = nil }.keyboardShortcut(.cancelAction)
                Button("Save") { model.note { try $0.setScore(model.viewing, score, line) }; model.sheet = nil }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(22).frame(width: 360)
        .onAppear { if let s = (try? model.project?.book.score(model.viewing)) ?? nil { score = s.score; line = s.note } }
    }
}

/// The checks before an export, in the export sheet.
struct CheckBox: View {
    @ObservedObject var model: Model
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if let p = model.filmCheck { ProgressView(value: p); Text("Checking").foregroundStyle(Color.dim) }
                else if let list = model.problems, model.checkedRev == model.state?.edit.rev {
                    Text(list.isEmpty ? "All checks passed." : "\(list.count) \(list.count == 1 ? "thing" : "things") to look at").fontWeight(.semibold)
                    Spacer()
                } else { Text("Not checked since the last edit.").foregroundStyle(Color.dim); Spacer() }
                Button("Check") { Task { do { _ = try await model.checkFilm() } catch { model.say(error.localizedDescription) } } }
                    .disabled(model.filmCheck != nil || model.shown == nil)
            }
            if let list = model.problems, model.checkedRev == model.state?.edit.rev, !list.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(list.enumerated()), id: \.offset) { _, p in
                            Button { model.sheet = nil; model.seek(p.from) } label: {
                                HStack(alignment: .top, spacing: 8) {
                                    Text(clockText(Double(p.from) / model.fps)).monospacedDigit().foregroundStyle(Color.coral)
                                    Text(p.text).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            .buttonStyle(.plain).help("Go there")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxHeight: 150)
                Button("Let Montazhier Fix These") {
                    model.sheet = nil; model.beginAsk()
                    model.agent.ask("Run the checks, fix what you can, and tell me what is left.")
                }
                .disabled(model.agent.busy)
            }
        }
        .padding(12).background(RoundedRectangle(cornerRadius: 10).fill(.white.opacity(0.06)))
    }
}
