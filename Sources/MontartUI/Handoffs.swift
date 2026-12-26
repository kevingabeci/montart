// Saves what other programs read: subtitles, chapters and the edit itself. Takes subtitles in.
import AppKit
import MontartCore
import UniformTypeIdentifiers

extension Model {
    /// What is said, line by line, as it stands in the edited film.
    func subtitles(_ e: Edit) -> [Subtitle] {
        var plain = e
        plain.captions.on = true; plain.captions.style = "plain"
        return plain.captionCues(words).map { Subtitle(from: Double($0.at) / e.fps, to: Double($0.end) / e.fps, text: $0.text) }
    }
    func handoff(_ kind: String, _ e: Edit) throws -> String {
        if kind != "fcpxml" {
            let list = subtitles(e)
            if list.isEmpty { throw EditError("there are no words yet; find them in the Words tab first") }
            return kind == "vtt" ? Handoff.vtt(list) : Handoff.srt(list)
        }
        let sources = media.values.sorted { $0.id < $1.id }.map {
            Handoff.Source(id: $0.id, name: $0.label.isEmpty ? $0.id : $0.label, url: $0.url, width: Int($0.size.width), height: Int($0.size.height), seconds: $0.duration, sound: $0.hasSound, fps: $0.fps, picture: $0.picture)
        }
        let sounds = e.sounds.compactMap { s -> (id: String, url: URL, seconds: Double)? in
            let u = shelf.url(s.file)
            return FileManager.default.fileExists(atPath: u.path) ? (s.id, u, SoundShelf.seconds(u)) : nil
        }
        return Handoff.fcpxml(e, name: project?.ref.name ?? "Montart", sources: sources, sounds: sounds, markers: notes.filter { $0.status != "fixed" }.compactMap { n in editedFrame(n).map { ($0, n.text) } })
    }
    func saveWords(_ kind: String) {
        guard let e = shown else { return }
        do {
            let text = try handoff(kind, e), panel = NSSavePanel()
            panel.allowedContentTypes = [UTType(filenameExtension: kind) ?? .plainText]
            panel.nameFieldStringValue = "\(project?.ref.name ?? "Film").\(kind)"
            guard panel.runModal() == .OK, let url = panel.url else { return }
            try writeAtomic(Data(text.utf8), to: url)
            say(kind == "fcpxml" ? "Saved. Montart's looks, captions and moving layers stay in Montart; the cuts, sounds and texts go along." : "Subtitles saved.")
        } catch { say(error.localizedDescription) }
    }
    func copyChapters() {
        guard let e = shown else { return }
        let text = Handoff.chapters(chapters.compactMap { c in e.toEdited(e.base, (c.at * e.fps).rounded()).first.map { (Double($0) / e.fps, c.label) } })
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(text, forType: .string)
        say(text.components(separatedBy: "\n").count < 3 ? "Copied. YouTube shows chapters only when there are at least three." : "Chapters copied. Paste them into the description.")
    }
    /// Subtitles made elsewhere take the place of the words Montart would find.
    func openSubtitles() {
        guard let p = project, let m = current else { return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = ["srt", "vtt"].compactMap { UTType(filenameExtension: $0) }
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            let list = Handoff.words(try Handoff.subtitles(String(decoding: try readSmall(url), as: UTF8.self))).filter { $0.s < m.duration }
            try p.store.write(.words(m.id), wordsJSON(list))
            words[m.id] = list
            Task { await refresh() }
        } catch { say(error.localizedDescription) }
    }
}
