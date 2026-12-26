// What an agent can do in the Studio.
import Foundation
import MontartCore
import MontartScene

enum StudioTools {
    static let names: Set<String> = ["studio_guide", "write_scene", "change_scene", "see_scene", "check_scene", "make_scene"]
    static let topics = Guide.topics
}

extension Model {
    func studioTool(_ name: String, _ a: JSON) async throws -> ToolAnswer? {
        guard StudioTools.names.contains(name) else { return nil }
        func picture(_ s: String, _ what: String) -> [JSON] { [.object(["type": .str("text"), "text": .str(what)]), .object(["type": .str("image"), "data": .str(s), "mimeType": .str("image/jpeg")])] }
        if name == "studio_guide" {
            guard let g = Guide.text(a["topic"]?.string ?? "start") else { throw EditError("the topics are \(Guide.topics.joined(separator: ", "))") }
            return .text(g)
        }
        if name == "write_scene" {
            guard let script = a["script"]?.string, !script.isEmpty else { throw EditError("give the whole script") }
            // A piece for the open film, or a film of its own.
            let whole = a["film"]?.boolValue ?? (project == nil), id = a["scene"]?.string
            if let id {
                guard let d = library.script(id) ?? studio.draft.flatMap({ $0.id == id ? $0 : nil }) else { throw EditError("there is no scene \(id.prefix(40))") }
                if studio.draft?.id != id { openScript(d) }
            } else if whole {
                if project != nil && !showStudio { throw EditError("a film is open. Leave out film to make a piece for it, or ask the person to close it first") }
                if studio.draft == nil || studio.draft?.home != nil || !(studio.draft?.script.isEmpty ?? true) { newScript() }
            } else {
                guard let p = project else { throw EditError("no film is open, so there is nothing to make a piece for; set film to true") }
                newScript(home: p.ref.id)
            }
            studio.change { d in
                if let n = a["name"]?.string, !n.isEmpty { d.name = String(n.prefix(80)) }
                if let c = a["clear"]?.boolValue { d.clear = c }
            }
            studio.write(script)
            showStudio = true
            agent.did(id == nil ? "Wrote \(studio.draft?.name ?? "a scene")" : "Rewrote \(studio.draft?.name ?? "the scene")")
            return try await studioFacts()
        }
        if let id = a["scene"]?.string, studio.draft?.id != id { guard let d = library.script(id) else { throw EditError("there is no scene \(id.prefix(40))") }; openScript(d) }
        guard let d = studio.draft, !d.script.isEmpty else { throw EditError("no scene is open; write one with write_scene") }
        switch name {
        case "change_scene":
            var s = d.script
            for c in a["changes"]?.array ?? [] {
                guard let old = c["old"]?.string, !old.isEmpty, let new = c["new"]?.string else { throw EditError("each change has old and new") }
                let n = s.components(separatedBy: old).count - 1
                if n != 1 { throw EditError(n == 0 ? "this is not in the script: \(old.prefix(120))" : "this is in the script \(n) times, give more of what is around it: \(old.prefix(120))") }
                s = s.replacingOccurrences(of: old, with: new)
            }
            studio.write(s)
            for v in a["settings"]?.pairs ?? [] { studio.set(v.k, v.v) }
            showStudio = true
            agent.did("Changed \(d.name)")
            return try await studioFacts()
        case "see_scene":
            if studio.facts == nil || studio.trouble != nil { try await studio.read() }
            let times = (a["times"]?.array ?? []).compactMap(\.double)
            if let t = a["around"]?.double { return ToolAnswer(parts: picture(try await studio.strip(t), "Frames around \(t)s")) }
            if a["large"]?.boolValue == true, let t = times.first { studio.seek(t); return ToolAnswer(parts: picture(try await studio.moment(t), "At \(t)s")) }
            return ToolAnswer(parts: picture(try await studio.sheet(times.isEmpty ? nil : Array(times.prefix(24))), times.isEmpty ? "The whole film at a glance" : "The moments asked for"))
        case "check_scene":
            if studio.facts == nil || studio.trouble != nil { try await studio.read() }
            agent.did("Checked \(d.name)")
            return .text(try await studio.check())
        default:
            agent.did("Making \(d.name)")
            let id = try await studio.make(place: a["place"]?.string ?? "bin", at: a["at"]?.intValue)
            if let id { showStudio = false; return .text("Made. It is \(id) in the added media\(a["place"]?.string == "insert" ? ", put into the film" : a["place"]?.string == "over" ? ", laid over the film" : "").") }
            return .text("Made, and open as a film. Look at it with see.")
        }
    }
    private func studioFacts() async throws -> ToolAnswer {
        do { try await studio.read() } catch is CancellationError { throw CancellationError() } catch { return ToolAnswer(parts: ToolAnswer.text("Kept as scene \(studio.draft?.id ?? ""), but it does not run: \(error.localizedDescription)").parts, failed: true) }
        guard let d = studio.draft, let f = studio.facts else { throw EditError("the scene was closed") }
        var known = d.files.keys.sorted()
        if d.home != nil { known += bin.map { "\($0.id) (\($0.picture == nil ? "video" : "picture"), \($0.label))" } + (project?.versions ?? []).map { "\($0.id) (video, the film itself)" } }
        return .text("Kept as scene \(d.id). \(Int(f.number("width", 0))) by \(Int(f.number("height", 0))), \(f.number("fps", 0)) frames a second, \(f.number("seconds", 0)) seconds, \(f["sounds"]?.intValue ?? 0) sounds. Settings: \(f["params"]?.line ?? "none"). Files it may use: \(known.isEmpty ? "none" : known.joined(separator: ", ")). Look at it with see_scene.")
    }
}
