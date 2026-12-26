// The transcript of the edited film: the current word lit, click to go there, select and press
// Delete to cut it, shorten the pauses, double click to fix a caption word.
import AppKit
import MontartCore
import SwiftUI

final class WordsTextView: NSTextView {
    var ranges: [NSRange] = []
    var onCut: (Int, Int) -> Void = { _, _ in }
    var onClick: (Int) -> Void = { _ in }
    var onFix: (Int) -> Void = { _ in }

    private func word(at index: Int) -> Int? { ranges.firstIndex { index >= $0.location && index <= $0.location + $0.length } }
    var selectedWords: (Int, Int)? {
        let s = selectedRange()
        guard s.length > 0 else { return nil }
        let hit = ranges.indices.filter { NSIntersectionRange(ranges[$0], s).length > 0 }
        return hit.first.map { ($0, hit.last!) }
    }
    func cutSelection() -> Bool {
        guard let (i, j) = selectedWords else { return false }
        setSelectedRange(NSRange(location: 0, length: 0))
        onCut(i, j)
        return true
    }
    override func mouseDown(with event: NSEvent) {
        super.mouseDown(with: event) // returns when the drag ends
        if selectedRange().length == 0 || event.clickCount == 2 {
            let i = characterIndexForInsertion(at: convert(event.locationInWindow, from: nil))
            if let w = word(at: i) { if event.clickCount == 2 { onFix(w) } else { onClick(w) } }
        }
    }
}

struct WordsText: NSViewRepresentable {
    let words: [ExactWord]
    let now: Int
    let fps: Double
    let model: Model

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        let text = WordsTextView(frame: NSRect(x: 0, y: 0, width: 270, height: 300))
        text.isEditable = false
        text.isSelectable = true
        text.drawsBackground = false
        text.autoresizingMask = [.width]
        text.textContainerInset = NSSize(width: 8, height: 4)
        text.selectedTextAttributes = [.backgroundColor: NSColor.coral.withAlphaComponent(0.45), .foregroundColor: NSColor.white]
        text.setAccessibilityLabel("Words of the video")
        scroll.documentView = text
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? WordsTextView, let storage = view.textStorage else { return }
        let model = self.model, words = self.words
        view.onCut = { i, j in model.cutWords(i, j) }
        view.onClick = { i in if words.indices.contains(i) { model.seek(words[i].at) } }
        view.onFix = { i in
            guard words.indices.contains(i) else { return }
            let alert = NSAlert()
            alert.messageText = "Fix This Word in the Captions"
            let field = NSTextField(string: words[i].t)
            field.frame = NSRect(x: 0, y: 0, width: 220, height: 24)
            alert.accessoryView = field
            alert.addButton(withTitle: "Save"); alert.addButton(withTitle: "Cancel")
            if alert.runModal() == .alertFirstButtonReturn { model.fixWord(words[i].key, field.stringValue.trimmingCharacters(in: .whitespaces)) }
        }
        let signature = words.map { "\($0.key) \($0.t) \($0.at)" }.joined(separator: "\n")
        if signature != context.coordinator.signature {
            context.coordinator.signature = signature
            context.coordinator.now = -2
            let style = NSMutableParagraphStyle()
            style.lineSpacing = 6
            let base: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 16), .foregroundColor: NSColor(hex: 0x8f8f96), .paragraphStyle: style]
            let all = NSMutableAttributedString()
            var ranges: [NSRange] = []
            for (i, w) in words.enumerated() {
                if i > 0 {
                    let gap = (w.s - words[i - 1].e) / fps
                    all.append(NSAttributedString(string: gap > 0.8 ? String(format: "  [%.1fs]  ", gap) : " ", attributes: base))
                }
                ranges.append(NSRange(location: all.length, length: (w.t as NSString).length))
                all.append(NSAttributedString(string: w.t, attributes: base))
            }
            storage.setAttributedString(all)
            view.ranges = ranges
        }
        if now != context.coordinator.now, storage.length > 0 {
            context.coordinator.now = now
            let whole = NSRange(location: 0, length: storage.length)
            storage.beginEditing()
            storage.removeAttribute(.backgroundColor, range: whole)
            storage.addAttribute(.foregroundColor, value: NSColor(hex: 0x8f8f96), range: whole)
            if view.ranges.indices.contains(now) {
                let r = view.ranges[now]
                storage.addAttribute(.foregroundColor, value: NSColor(hex: 0xf4f4f5), range: NSRange(location: 0, length: r.location))
                storage.addAttributes([.backgroundColor: NSColor.coral, .foregroundColor: NSColor.black], range: r)
            }
            storage.endEditing()
            if view.ranges.indices.contains(now), view.selectedRange().length == 0 { view.scrollRangeToVisible(view.ranges[now]) }
        }
    }
    final class Coordinator { var signature = ""; var now = -2 }
    func makeCoordinator() -> Coordinator { Coordinator() }
}

struct WordsPanel: View {
    @ObservedObject var model: Model
    @ObservedObject var clock: Clock
    @State private var over = 0.8
    @State private var keep = 0.35

    var body: some View {
        if let e = model.shown, model.words[model.viewing] != nil {
            let list = e.exactWords(model.words)
            let now = list.lastIndex { Double($0.at) <= clock.frame + 0.5 } ?? -1
            let pauses = pausesFor(list, fps: e.fps, over: over, keep: keep)
            VStack(spacing: 6) {
                HStack(spacing: 4) {
                    Menu("Over \(format(over))s") { ForEach([0.5, 0.8, 1.2, 2.0], id: \.self) { v in Button("\(format(v))s") { over = v } } }
                    Menu("To \(format(keep))s") { ForEach([0.2, 0.35, 0.5], id: \.self) { v in Button("\(format(v))s") { keep = v } } }
                }
                .padding(.horizontal, 10)
                Button("Shorten \(pauses.count) Pauses") { model.shortenPauses(pauses) }
                    .buttonStyle(Chip(on: true, height: 26)).disabled(pauses.isEmpty || !model.canEdit)
                let slips = slipsFor(list, fps: e.fps, length: e.total)
                if !slips.isEmpty {
                    Button("Cut \(slips.count) Slips") { model.cutSlips(slips) }.buttonStyle(Chip(on: true, height: 26)).disabled(!model.canEdit)
                        .help(slips.prefix(12).map(\.text).joined(separator: ", "))
                }
                WordsText(words: list, now: now, fps: e.fps, model: model)
                Text("Select words and press Delete to cut them.").font(.system(size: 13)).foregroundStyle(Color.dim).padding(.bottom, 10)
            }
            .font(.system(size: 13))
        } else {
            VStack(spacing: 12) {
                Spacer()
                if let p = model.wordsProgress {
                    ProgressView(value: p).padding(.horizontal, 30)
                    Text("Listening to the video on this Mac.").foregroundStyle(Color.dim)
                    Button("Stop") { model.cancelWords() }.buttonStyle(Chip(on: true))
                } else {
                    Text("Montart can write down what is said, on this Mac. Nothing is sent anywhere.")
                        .multilineTextAlignment(.center).foregroundStyle(Color.dim).padding(.horizontal, 20)
                    Button("Find Words") { model.findWords() }.buttonStyle(Chip(solid: true)).disabled(model.current?.hasSound != true)
                    Button("Open a Subtitle File") { model.openSubtitles() }.buttonStyle(Chip(on: true))
                }
                Spacer()
            }
            .font(.system(size: 13))
        }
    }
    private func format(_ d: Double) -> String { d == d.rounded() ? String(Int(d)) : String(d) }
}
