// Every shortcut in one table. The same table draws the shortcut sheet, so the two cannot disagree.
import AppKit

struct KeyRow {
    let group: String
    let keys: String?
    let what: String
    let combos: [String]
    let repeats: Bool
    let run: @MainActor (Model) -> Void
}

private func row(_ g: String, _ keys: String?, _ what: String, _ combos: [String], repeats: Bool = false, _ run: @escaping @MainActor (Model) -> Void) -> KeyRow {
    KeyRow(group: g, keys: keys, what: what, combos: combos, repeats: repeats, run: run)
}

@MainActor let KEYS: [KeyRow] = [
    row("Watch", "Space or K", "Play or pause", ["space", "k"]) { $0.toggle() },
    row("Watch", "J  L", "Back, forward. Again for faster", ["j"]) { $0.back() },
    row("Watch", nil, "", ["l"]) { $0.forward() },
    row("Watch", "Left  Right", "One frame back, forward", ["left", ","], repeats: true) { $0.step(-1) },
    row("Watch", nil, "", ["right", "."], repeats: true) { $0.step(1) },
    row("Watch", "Shift Left  Right", "One second back, forward", ["shift+left"], repeats: true) { $0.step(-Int($0.fps.rounded())) },
    row("Watch", nil, "", ["shift+right"], repeats: true) { $0.step(Int($0.fps.rounded())) },
    row("Watch", "Up  Down", "Previous cut, next cut", ["up"], repeats: true) { $0.toCut(-1) },
    row("Watch", nil, "", ["down"], repeats: true) { $0.toCut(1) },
    row("Watch", "/", "Play across the last cut", ["/"]) { $0.acrossCut() },
    row("Watch", "R", "Loop around here", ["r"]) { $0.toggleLoop() },
    row("Watch", "1 to 5", "Speed, 0.5x to 3x", ["1"]) { $0.setSpeed(0.5) },
    row("Watch", nil, "", ["2"]) { $0.setSpeed(1) },
    row("Watch", nil, "", ["3"]) { $0.setSpeed(1.5) },
    row("Watch", nil, "", ["4"]) { $0.setSpeed(2) },
    row("Watch", nil, "", ["5"]) { $0.setSpeed(3) },
    row("Watch", "M", "Sound on or off", ["m"]) { $0.toggleMute() },
    row("Watch", "F", "Full screen", ["f"]) { $0.toggleFullScreen() },
    row("Watch", "Shift S", "Save this frame", ["shift+s"]) { $0.saveFrame() },
    row("Edit", "S or Cmd K", "Cut at the playhead", ["s", "mod+k"]) { $0.cut() },
    row("Edit", "Q  W", "Trim the start or the end to the playhead", ["q"]) { $0.trim("in") },
    row("Edit", nil, "", ["w"]) { m in m.checking ? m.judge(good: false) : m.trim("out") },
    row("Edit", "I  O", "Mark the start, the end", ["i"]) { $0.setMark(start: true) },
    row("Edit", nil, "", ["o"]) { $0.setMark(start: false) },
    row("Edit", "X", "Clear the mark", ["x"]) { $0.clearMark() },
    row("Edit", "Delete", "Remove the mark or the clip and close the gap", ["delete"]) { $0.remove() },
    row("Edit", "H", "Hold the picture here for two seconds", ["h"]) { if $0.canEdit { $0.freeze() } },
    row("Edit", "Cmd Z  Shift Cmd Z", "Undo, redo", ["mod+z"], repeats: true) { $0.undo(-1) },
    row("Edit", nil, "", ["mod+shift+z"], repeats: true) { $0.undo(1) },
    row("Edit", "P", "Before and after of a suggestion", ["p"]) { m in if let p = m.state?.edit.proposals.first { m.preview(p.id) } },
    row("Montazhier", "A", "Ask Montazhier for a change", ["a"]) { $0.beginAsk() },
    row("Notes", "C", "Write a note here, or draw on the picture", ["c"]) { $0.beginNote() },
    row("Notes", "Enter", "Add the note and go on", ["enter"]) { m in if m.composing { m.submitNote() } },
    row("Notes", "Shift Enter", "New line", []) { _ in },
    row("Notes", "Esc", "Leave the note, the words stay", ["escape"]) { $0.escape() },
    row("Notes", "[  ]", "Note before, next note", ["["]) { $0.toNote(-1) },
    row("Notes", nil, "", ["]"]) { $0.toNote(1) },
    row("Versions", "B", "Compare on or off", ["b"]) { $0.toggleCompare() },
    row("Versions", "V", "Side by side or wipe", ["v"]) { $0.wipe.toggle() },
    row("Versions", "Y", "Check fixes", ["y"]) { $0.toggleCheck() },
    row("Versions", "G", "Looks good", ["g"]) { m in if m.checking { m.judge(good: true) } },
    row("Versions", "W", "Still wrong, while checking", []) { _ in },
    row("Timeline", "+  Minus", "Zoom in, out", ["+", "="], repeats: true) { $0.zoom(1.5) },
    row("Timeline", nil, "", ["-"], repeats: true) { $0.zoom(1 / 1.5) },
    row("Timeline", "Z or 0", "Fit the whole film", ["z", "0"]) { $0.zoom(0) },
    row("Timeline", "N", "Snapping on or off", ["n"]) { m in m.snapping.toggle(); m.say(m.snapping ? "Snapping on" : "Snapping off") },
    row("Timeline", "Shift Drag", "Mark a stretch on the ruler", []) { _ in },
    row("Timeline", "\\", "Show or hide the side panel", ["\\"]) { $0.side.toggle() },
    row("Timeline", "?", "All keys", ["?"]) { $0.sheet = $0.sheet == .help ? nil : .help },
]

@MainActor public enum Keys {
    static func combo(_ e: NSEvent) -> String {
        let special: [UInt16: String] = [49: "space", 123: "left", 124: "right", 125: "down", 126: "up", 51: "delete", 117: "delete", 36: "enter", 76: "enter", 53: "escape"]
        var key = special[e.keyCode] ?? e.charactersIgnoringModifiers?.lowercased() ?? ""
        if key == "/" && e.modifierFlags.contains(.shift) { key = "?" }
        let mod = !e.modifierFlags.intersection([.command, .control]).isEmpty
        let letter = key.count == 1 && key.first!.isLetter
        let shift = e.modifierFlags.contains(.shift) && (letter || ["left", "right", "up", "down"].contains(key))
        return (mod ? "mod+" : "") + (shift ? "shift+" : "") + key
    }
    /// Keys never fire while typing.
    public static func install(_ model: Model) -> Any? {
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            MainActor.assumeIsolated {
                if model.showStory, let w = event.window, w.isKeyWindow, w.sheetParent == nil, !(w is NSPanel), event.modifierFlags.intersection([.control, .option]).isEmpty,
                   !((w.firstResponder as? NSTextView)?.isEditable ?? false), model.storyProgress == nil {
                    switch combo(event) {
                    case "space": model.playStory(); return nil
                    case "mod+z": model.undoStory(-1); return nil
                    case "mod+shift+z": model.undoStory(1); return nil
                    case "left": model.stepCard(-1); return nil
                    case "right": model.stepCard(1); return nil
                    default: return event
                    }
                }
                if model.showStudio {
                    guard let w = event.window, w.isKeyWindow, w.sheetParent == nil, !(w is NSPanel), event.modifierFlags.intersection([.control, .option]).isEmpty, !((w.firstResponder as? NSTextView)?.isEditable ?? false) else { return event }
                    let s = model.studio
                    switch combo(event) {
                    case "space": s.toggle(); return nil
                    case "mod+z": s.undo(-1); return nil
                    case "mod+shift+z": s.undo(1); return nil
                    case "left": s.stop(); s.seek(s.time - 1 / s.fps); return nil
                    case "right": s.stop(); s.seek(s.time + 1 / s.fps); return nil
                    default: return event
                    }
                }
                guard let window = event.window, window.isKeyWindow, window.sheetParent == nil, !(window is NSPanel),
                      !event.modifierFlags.contains(.option), model.project != nil, !model.showStory else { return event }
                if let text = window.firstResponder as? NSTextView, text.isEditable {
                    if event.keyCode == 53 { model.escape(); window.makeFirstResponder(nil); return nil }
                    return event
                }
                let c = combo(event)
                if c == "delete", let words = window.firstResponder as? WordsTextView, words.cutSelection() { return nil }
                guard let row = KEYS.first(where: { $0.combos.contains(c) }) else { return event }
                if event.isARepeat && !row.repeats { return nil }
                row.run(model)
                return nil
            }
        }
    }
}
