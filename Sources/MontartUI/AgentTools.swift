// What an agent can do in Montart. These are its only tools: it reads the open film, edits it, checks it
// and exports pieces of it. It cannot touch any other file on this Mac.
import AVFoundation
import AppKit
import MontartCore

struct ToolAnswer {
    var parts: [JSON]
    var failed = false
    static func text(_ s: String) -> ToolAnswer { ToolAnswer(parts: [.object(["type": .str("text"), "text": .str(s)])]) }
}

enum AgentTools {
    private static func tool(_ name: String, _ what: String, _ fields: [(String, String, String)] = [], need: [String] = []) -> JSON {
        let props = fields.map { f -> JSON.Pair in
            var o = JSON.object(["description": .str(f.2)])
            if f.1 == "frames" { o["type"] = .str("array"); o["items"] = .object(["type": .str("integer")]) }
            else if f.1 == "words" { o["type"] = .str("array"); o["items"] = .object(["type": .str("string")]) }
            else if f.1 == "numbers" { o["type"] = .str("array"); o["items"] = .object(["type": .str("number")]) }
            else if f.1 == "objects" { o["type"] = .str("array"); o["items"] = .object(["type": .str("object")]) }
            else { o["type"] = .str(f.1) }
            return .init(f.0, o)
        }
        return .object(["name": .str(name), "description": .str(what),
                        "inputSchema": .object(["type": .str("object"), "properties": .obj(props), "required": .arr(need.map(JSON.str))])])
    }

    static let list: [JSON] = [
        tool("film", "The open film: length, frame rate, clips with their effects, texts, captions, sound layers, chapters, marks, playhead, open notes. All times are frames of the edited film. Call it first, and again after edits that move time."),
        tool("words", "What is said, with the frame of every word.", [("from", "integer", "First frame"), ("to", "integer", "Last frame")]),
        tool("see", "Looks at the finished picture at up to 8 frames of the edited film.", [("frames", "frames", "Frames to look at")], need: ["frames"]),
        tool("edit", """
        Makes edits. The whole list is one undo step and either all of it happens or none. `at`, `from`, `to` are frames of the edited film. Each edit sees the film as the one before left it, so make edits that remove time from the END backwards.
        {"op":"split","at":f}  {"op":"remove","from":f,"to":f} takes a stretch out and closes the gap
        {"op":"trim","clip":"k1","edge":"in"|"out","to":source frame}  {"op":"move","clip":"k1","index":n}
        {"op":"replace","from":f,"to":f,"src":"v2","in":source frame} shows another version there
        {"op":"insert","at":f,"src":"m1","in":frame of it,"out":frame of it} puts added media into the film; what follows moves on. Media is counted at the film's frame rate
        {"op":"freeze","at":f,"dur":frames} holds the picture there, silent
        {"op":"overlay","kind":"media"|"blur"|"pixel"|"spot"|"box"|"ring"|"arrow","at":f,"dur":frames,"x","y": centre 0..1 from the top left,"w": share of the width,"h": share of the height (leave out for the media's own shape), ...} lays something over the film without changing its length: a cutaway (w 1, h 1), picture in picture (w 0.28), a logo; blur or pixel hides a part, spot darkens all else, box, ring and arrow point at something. Also: "src":"m1" and "in":frame (media only), "to":{"x","y","w"} a slow move, "round":0..1, "opacity", "angle": degrees, "flip", "shadow", "move":"fade"|"pop"|"rise"|"left"|"right", "color":"#rrggbb", "amount":0..1 strength or line, "blend":"screen"|"multiply"|"overlay"|"soft"|"add", "person":true only the person cut out, "key":{"color":"#00b140","range":0.4} removes a green screen, "db":0 to hear its sound (silent without). With "id" it changes that one; "remove":true; "front":true
        An arrow points right before "angle" turns it clockwise about its centre; its length is w.
        {"op":"clip","clip":"k1", ...} with any of: "flip":true; "turn":0|90|180|270; "backdrop":0..1 softens what is behind the person; "hold":frames for a held picture; "speed":0.25..4; "zoom":{"scale":1..4,"x":0..1,"y":0..1}; "zoomTo": same shape, a slow move to that zoom; "gain":{"voice":dB}; "look":{"preset":name,"brightness":-0.5..0.5,"contrast":0.5..1.6,"saturation":0..2,"warmth":-1..1,"vignette":0..1,"glow":0..1,"grain":0..1,"blur":0..1}; "enter" or "leave":{"type":name,"dur":frames} an effect on the first or last frames. null clears any of them. Effects cover a whole clip, so split first to treat only a part.
        Look presets: \(LOOK_NAMES.joined(separator: ", ")). Edge effects: \(TRANSITIONS.joined(separator: ", ")). For a transition where both pictures are seen, give the clip AFTER the cut "enter" with one of: \(JOINS.joined(separator: ", ")); the length of the film stays the same. For the others give the first clip "leave" and the next "enter" of the same type.
        {"op":"text","at":f,"text":"...","dur":frames,"x":0..1,"y":0..1 from the top,"style":"title"|"label"|"plain","move":"fade"|"pop"|"rise"|"type","color":"#rrggbb","size":0.4..4,"behind":true to stand behind the person}; with "id" it changes that text, with "id" and "remove":true it goes
        {"op":"captions","on":true,"style":"word"|"phrase"|"plain"|"pop"|"karaoke"|"glow","color":"#rrggbb" of the spoken word,"size":0.4..3,"y":0.05..0.97,"caps":bool}; pop, karaoke and glow follow the voice word by word, pop suits Shorts  {"op":"captions","fix":{"word":"v1:12","text":"Montart"}} corrects a word
        {"op":"layer","layer":"voice"|"music"|"beds"|"fx","db":-60..12,"mute":bool}  {"op":"point","layer":l,"at":f,"db":n} a volume point, joined by lines
        {"op":"duck","on":true,"db":-8,"fade":9} music lower under the voice  {"op":"musicRuns","on":true} music keeps going under cuts  {"op":"clean","amount":0..1} takes noise and echo off the voice, null for as recorded
        {"op":"sound","id":"a4","db":-60..12,"at":f,"dur":frames,"fadeIn":frames,"fadeOut":frames} changes an added sound, with "remove":true it goes. New ones come from add_sound.
        """, [("label", "string", "What this step does, in a few plain words, shown to the person"), ("edits", "objects", "The edits, in order")], need: ["label", "edits"]),
        tool("add_sound", "Makes a sound with ElevenLabs and lays it over the film. music plays from `at`, by default the whole film, and goes lower under the voice. fx is a sound effect described in words. voice speaks the text.", [
            ("kind", "string", "music, fx or voice"), ("text", "string", "What it should sound like, or the words to speak"), ("at", "integer", "First frame. Music starts at 0 if left out, others at the playhead"),
            ("seconds", "number", "Length of music or an effect"), ("db", "number", "Volume. Music is -8 and effects -6 if left out"), ("speaker", "string", "voice only: the name of a voice from story, else George")], need: ["kind", "text"]),
        tool("undo", "Takes back the last step, only if you made it."),
        tool("answer_note", "Replies to a note and marks it. Mark fixed only after the edit is made and looked at.", [("note", "string", "Such as c5"), ("reply", "string", "One short sentence"), ("fixed", "boolean", "The note is dealt with")], need: ["note", "reply"]),
        tool("check", "Runs every check on the film: cut-off and overlapping text, empty pictures, cuts inside words, music or effects over the voice, silence. Takes a while on a long film."),
        tool("export_clip", "Saves one stretch of the film as its own video in Movies/Montart. The film itself stays as it is. A tall clip is at most 3 minutes and follows the person in it unless you give a crop. Look at the stretch first to choose the crop.", [
            ("name", "string", "File name"), ("from", "integer", "First frame"), ("to", "integer", "Frame after the last"), ("tall", "boolean", "1080 by 1920 for Shorts, Reels and TikTok. Otherwise the film's own shape"),
            ("crop", "number", "Tall only: a fixed centre for the part that stays, 0 left to 1 right. Leave out to follow the person"), ("captions", "string", "pop, karaoke, glow, word, phrase, plain, or none"), ("title", "string", "Optional words over the first three seconds")], need: ["name", "from", "to"]),
        tool("story", "The story cards of a new video: title, shape, cards, and the pictures the person gave."),
        tool("write_cards", """
        Writes the cards of a new video. Each card is one scene. Montart draws and animates it and the chosen voice reads `say`.
        Card: {"id":"a1" (to keep one), "say":"spoken words", "hold":seconds (only for a card without words or a longer one), "back":["#top","#bottom"], "join":"cut"|"fade"|"push"|"wipe" how it comes in, "items":[...] drawn in order, later ones on top, "sounds":[{"text":"soft bubbly pop","at":seconds after the card starts,"seconds":0.5..10,"volume":0..1}]}
        Every item: "kind", "at": seconds after the card starts, "move": none|fade|pop|rise|left|right|grow|type, "dx","dy": slow drift over the card, "turn": degrees over the card. Positions are the centre, 0..1 across and 0..1 down from the top. "w" is a share of the width, "h" of the height.
        {"kind":"text","text":"...","x","y","w": wrapping width,"size": share of the short side (0.06 small, 0.1 heading, 0.2 huge),"bold","color","count":number} with count, {n} in the text counts up to it
        {"kind":"box","x","y","w","h","color","round":0..1,"stroke":0 filled}  {"kind":"circle","x","y","w","color","stroke"} w is its width
        {"kind":"line","points":[[x,y],...],"stroke","color"} with grow it draws itself  {"kind":"shape","points":[...],"color"} any filled outline; build drawings from several shapes
        {"kind":"picture","file":"p1","x","y","w","h","round"} a picture the person gave
        """, [("title", "string", "Name of the video"), ("tall", "boolean", "1080 by 1920 instead of 1920 by 1080"), ("voice", "boolean", "Read the words aloud"), ("speaker", "string", "Name of the voice, from story"), ("music", "string", "What the music should be like, in one sentence. Empty for none"), ("effects", "boolean", "Play the cards' sound effects"), ("cards", "objects", "The cards"),
              ("only_these", "boolean", "Replace only the cards given, by id, and leave the others")], need: ["cards"]),
        tool("see_cards", "Draws up to 8 cards as they will look, near their end or at a given second.", [("cards", "words", "Card ids"), ("seconds", "number", "Seconds after the card starts")], need: ["cards"]),
        tool("make_film", "Makes the film from the cards and opens it. Only when the person has said the cards are good. Made again it becomes a new version."),
        tool("studio_guide", "How to write a film script for the Studio. Topics: \(StudioTools.topics.joined(separator: ", ")).", [("topic", "string", "start if left out")]),
        tool("write_scene", "Writes a whole script in the Studio, runs it and says what is wrong with it. Without scene it starts a new one: a piece for the open film, or with film a film of its own.", [
            ("name", "string", "A short title"), ("script", "string", "The whole script"), ("scene", "string", "The id of a scene to write over"), ("film", "boolean", "A film of its own"), ("clear", "boolean", "Without a background, to lie over the film")], need: ["name", "script"]),
        tool("change_scene", "Changes parts of the open script. Each change is {\"old\": text that is in the script exactly once, \"new\": what comes in its place}. settings is an object of the script's settings by name.", [("changes", "objects", "The changes, in order"), ("settings", "object", "Values for settings"), ("scene", "string", "Another scene than the open one")]),
        tool("see_scene", "Looks at the scene: a sheet of the whole film, or of the seconds given, or six frames in a row around a moment, or one moment large.", [("times", "numbers", "Seconds to look at"), ("around", "number", "Six frames in a row around this second"), ("large", "boolean", "The first of times, large"), ("scene", "string", "Another scene than the open one")]),
        tool("check_scene", "Runs every check on the open scene before it is made: words cut off, crossing, too small, too brief or hard to read, harmful flashing, jumps, empty stretches, sound that misses its picture.", [("scene", "string", "Another scene than the open one")]),
        tool("make_scene", "Makes the scene in full quality. A piece goes to the added media, or straight into or over the film. A film of its own opens in the editor. Made again it takes the old one's place. Look at it and check it first.", [
            ("place", "string", "bin, insert or over"), ("at", "integer", "Frame of the film to put it at, the playhead if left out"), ("scene", "string", "Another scene than the open one")]),
        tool("show", "Moves the person's playhead to a frame.", [("frame", "integer", "Frame")], need: ["frame"]),
        tool("remember", "Keeps a rule about this person's taste for every later film. Use it when they say how they like things in general, not for a one-off fix.", [("rule", "string", "One plain sentence")], need: ["rule"]),
        tool("forget", "Drops a remembered rule.", [("id", "string", "Such as s3")], need: ["id"]),
    ]
}

extension Model {
    func runTool(_ name: String, _ a: JSON) async -> ToolAnswer {
        do { return try await tool(name, a) }
        catch { return ToolAnswer(parts: ToolAnswer.text(error.localizedDescription).parts, failed: true) }
    }

    private func whole(_ a: JSON, _ k: String) throws -> Int {
        guard let n = a[k]?.intValue else { throw EditError("\(k) must be a whole number") }
        return n
    }

    private func tool(_ name: String, _ a: JSON) async throws -> ToolAnswer {
        if let done = try await storyTool(name, a) { return done }
        if let done = try await studioTool(name, a) { return done }
        if name == "remember" || name == "forget" { return try styleTool(name, a) }
        guard let p = project, let e = state?.edit else { throw EditError("no video is open in Montart") }
        switch name {
        case "film": return .text(filmFacts(e))
        case "words":
            let src = Set(e.clips.map(\.src))
            if src.allSatisfy({ words[$0] == nil }) {
                if viewing != e.base { throw EditError("the person is looking at another version; ask them to go back to version \(e.base.dropFirst())") }
                findWords()
                try await wordsDone()
                if words[viewing] == nil { throw EditError("no words were found. The film may have no speech, or speech recognition may be off for Montart in System Settings, Privacy and Security.") }
            }
            let from = a["from"]?.intValue ?? 0, to = a["to"]?.intValue ?? e.total
            var lines: [String] = [], last = -1000
            for w in e.words(words) where w.end > from && w.at < to {
                if w.at - last > Int(e.fps * 0.6) || lines.last.map({ $0.count > 600 }) ?? true { lines.append("") }
                lines[lines.count - 1] += "\(w.at):\(w.t) "
                last = w.end
            }
            if lines.count > 1500 { throw EditError("that is a lot of words; ask for a shorter stretch with from and to") }
            return .text(lines.isEmpty ? "Nothing is said there." : "Each word follows its first frame. A new line is a pause.\n" + lines.joined(separator: "\n"))
        case "see":
            let frames = (a["frames"]?.array ?? []).compactMap(\.intValue).prefix(8).map { max(0, min(e.total - 1, $0)) }
            if frames.isEmpty { throw EditError("give the frames to look at") }
            var parts: [JSON] = []
            for (f, image) in try await pictures(e, Array(frames)) {
                parts.append(.object(["type": .str("text"), "text": .str("Frame \(f), \(clockText(Double(f) / e.fps))")]))
                parts.append(.object(["type": .str("image"), "data": .str(image.base64EncodedString()), "mimeType": .str("image/jpeg")]))
            }
            return ToolAnswer(parts: parts)
        case "edit":
            guard let ops = a["edits"]?.array, !ops.isEmpty else { throw EditError("give a list of edits") }
            let label = String((a["label"]?.string ?? "Edit").prefix(80))
            try leaveSpecialViews()
            state = try p.edits.apply(.object(["op": .str("many"), "label": .str(label), "ops": .arr(ops)]), by: "agent", sources: p.sources)
            shown = state?.edit
            drawTick += 1
            agent.did(label)
            await refresh()
            let now = state!.edit
            return .text("Done. The film is now \(now.total) frames, \(clockText(Double(now.total) / now.fps)). Clips: \(clipFacts(now))")
        case "undo":
            try leaveSpecialViews()
            // Whose step it is gets checked under the same lock that takes it back.
            let now = try p.edits.step(-1, onlyBy: "agent", sources: p.sources)
            state = now
            shown = state?.edit
            agent.did("Undid \(now.history.indices.contains(now.cursor) ? now.history[now.cursor].label : "the last step")")
            await refresh()
            return .text("Taken back.")
        case "add_sound":
            let kind = a["kind"]?.string ?? ""
            guard SOUND_KINDS.contains(kind) else { throw EditError("kind must be one of \(SOUND_KINDS.joined(separator: ", "))") }
            try leaveSpecialViews()
            agent.did(kind == "music" ? "Making music" : kind == "fx" ? "Making a sound effect" : "Speaking a line")
            let id = try await addSound(kind, a["text"]?.string ?? "", at: a["at"]?.intValue, seconds: a["seconds"]?.double.map { min(600, max(0.5, $0)) }, db: a["db"]?.double.map { min(12, max(-60, $0)) },
                                        speaker: try a["speaker"]?.string.map(speaker(named:)) ?? Story.george, by: "agent")
            let s = state?.edit.sounds.first { $0.id == id }
            return .text("Added as \(id), \(s?.dur ?? 0) frames long, \(Int(s?.db ?? 0)) dB.")
        case "answer_note":
            guard let id = a["note"]?.string, let text = a["reply"]?.string else { throw EditError("give the note and a reply") }
            try p.book.reply(id, text, by: "agent")
            try p.book.setStatus(id, a["fixed"]?.boolValue == true ? "fixed" : "working", version: e.base)
            reloadNotes()
            return .text("Noted.")
        case "check":
            agent.did("Checking the film")
            let found = try await checkFilm()
            return .text(found.isEmpty ? "All checks passed." : found.prefix(80).map { "\($0.from) to \($0.to) (\(clockText(Double($0.from) / e.fps))): \($0.text)" }.joined(separator: "\n"))
        case "export_clip": return try await exportClip(a, e)
        case "show": seek(try whole(a, "frame")); return .text("Shown.")
        default: throw EditError("Montart has no tool called \(name.prefix(40))")
        }
    }

    func speaker(named n: String) throws -> String {
        let all = accounts.voices, low = n.lowercased(), exact = all.first { $0.name.lowercased() == low || $0.id == n }
        if exact == nil && ["mac", "the mac", "mac voice", "mac's voice", "the mac's voice"].contains(low) { return "mac" }
        if exact == nil && low == "george" { return Story.george }
        guard let v = exact ?? all.first(where: { $0.name.lowercased().hasPrefix(low) }) else { throw EditError("there is no voice called \(n.prefix(40)); story lists them") }
        return v.id
    }

    private func styleTool(_ name: String, _ a: JSON) throws -> ToolAnswer {
        if name == "forget" { try style.remove(a["id"]?.string ?? ""); return .text("Dropped.") }
        let id = try style.add(a["rule"]?.string ?? "")
        agent.remembered(id)
        return .text("Kept as \(id).")
    }

    /// Edits show at once, so the window goes back to the edited film first.
    private func leaveSpecialViews() throws {
        guard let base = state?.edit.base else { return }
        proposalPreview = nil
        checking = false
        if compare != nil { throw EditError("the person is comparing two versions; ask them to close Compare first") }
        if viewing != base { throw EditError("the person is looking at version \(viewing.dropFirst()), but version \(base.dropFirst()) is the one being edited; ask which one they mean") }
    }

    private func clipFacts(_ e: Edit) -> String {
        let list = e.json["clips"]?.array ?? []
        return e.placed.prefix(300).map { p in
            var o = list[p.index]
            o["at"] = .int(p.at); o["end"] = .int(p.end)
            return o.line
        }.joined(separator: "\n")
    }

    func filmFacts(_ e: Edit) -> String {
        var s = "Film: \(project?.ref.name ?? ""). Editing version \(e.base) of \(project?.versions.map(\.id).joined(separator: ", ") ?? ""). \(e.fps) frames a second, \(e.total) frames, \(clockText(Double(e.total) / e.fps))."
        if let m = media[e.base] { s += " Picture \(Int(m.size.width)) by \(Int(m.size.height)). Sound layers: \(Builder.layers(of: m).joined(separator: ", "))\(m.stems.isEmpty ? " (all sound in one)" : "")." }
        if draftStory != nil { s += " It was made from story cards: to change what a scene shows or says, change its card and make the film again." }
        s += "\nPlayhead \(frame)." + (mark.map { " Marked stretch \($0.from) to \($0.to)." } ?? "")
        if let c = e.clips.first(where: { $0.id == selectedClip }) { s += " Selected clip \(c.id)." }
        s += "\n\nClips:\n\(clipFacts(e))"
        let texts = e.texts.compactMap { t in e.anchorAt(clip: t.clip, f: t.f).map { "\(t.id) at \($0) for \(t.dur), \(t.style), x \(t.x), y \(t.y)\(t.move.map { ", \($0)" } ?? ""): \(t.text)" } }
        if !texts.isEmpty { s += "\n\nTexts:\n" + texts.joined(separator: "\n") }
        if !bin.isEmpty {
            s += "\n\nAdded media, for insert and overlay:\n" + bin.map { "\($0.id) \($0.picture != nil ? "picture" : "video of \($0.frames(at: e.fps)) frames\($0.hasSound ? "" : ", silent")"), \(Int($0.size.width)) by \(Int($0.size.height)): \($0.label)" }.joined(separator: "\n")
        }
        let onBeat = beatFrames(e)
        if !onBeat.isEmpty { s += "\n\nBeats of the music, to cut on: " + onBeat.prefix(400).map(String.init).joined(separator: " ") }
        let over = e.overlays.compactMap { v in e.anchorAt(clip: v.clip, f: v.f).map { "at \($0) for \(v.dur): \(v.json.line)" } }
        if !over.isEmpty { s += "\n\nLaid over the film, the last in front:\n" + over.joined(separator: "\n") }
        let sounds = e.sounds.compactMap { t in e.anchorAt(clip: t.clip, f: t.f).map { "\(t.id) \(t.kind) at \($0) for \(t.dur), \(Int(t.db)) dB: \(t.name)" } }
        if !sounds.isEmpty { s += "\n\nAdded sounds:\n" + sounds.joined(separator: "\n") }
        s += e.clean.map { "\n\nThe voice is cleaned, \(Int($0 * 100)) percent." } ?? ""
        s += "\n\nCaptions \(e.captions.on ? "on, \(e.captions.style)" : "off"). Layers: " + LAYERS.map { "\($0) \(Int(e.layers[$0]!.db)) dB\(e.layers[$0]!.mute ? " muted" : "")" }.joined(separator: ", ")
            + ". Music under voice \(e.duck.map { "\(Int($0.db)) dB" } ?? "off")."
        let ch = chapters.compactMap { c in e.toEdited(e.base, (c.at * e.fps).rounded()).first.map { "\($0) \(c.label)" } }
        if !ch.isEmpty { s += "\n\nChapters:\n" + ch.prefix(200).joined(separator: "\n") }
        let open = notes.filter { $0.status != "fixed" }
        s += "\n\nOpen notes" + (open.isEmpty ? ": none." : ":\n" + open.prefix(200).map { n in
            let end = n.end.flatMap { shown?.toEdited(n.version, ($0 * e.fps).rounded()).first }
            return "\(n.id) at \(editedFrame(n).map(String.init) ?? "a part that was cut out")\(end.map { " to \($0)" } ?? "")\(n.kind.map { ", \($0)" } ?? "")\(n.action.map { ", \($0)" } ?? "")\(n.draw.isEmpty ? "" : ", with a drawing around x \(middle(n.draw, 0)), y \(middle(n.draw, 1))"): \(n.text)"
                + n.replies.map { "\n   \($0.by == "agent" ? "you" : "person"): \($0.text)" }.joined()
        }.joined(separator: "\n"))
        let scenes = project.map { library.scripts(home: $0.ref.id) + (library.script($0.ref.id).map { [$0] } ?? []) } ?? []
        if !scenes.isEmpty { s += "\n\nStudio scenes:\n" + scenes.prefix(40).map { "\($0.id) \($0.name)\($0.media.map { ", made as \($0)" } ?? "")" }.joined(separator: "\n") }
        if !e.locks.isEmpty { s += "\n\nSome stretches are locked; an edit that changes them is refused." }
        return s
    }
    private func middle(_ d: [DrawShape], _ i: Int) -> String {
        let v = d.flatMap(\.points).map { $0[i] }
        return String(format: "%.2f", v.isEmpty ? 0.5 : (v.min()! + v.max()!) / 2)
    }

    private func pictures(_ e: Edit, _ frames: [Int]) async throws -> [(Int, Data)] {
        guard let base = media[e.base] else { throw EditError("the video for this edit is missing") }
        await hearVoices(e)
        var input = buildInput(e)
        let k = min(1, 960 / max(base.size.width, base.size.height))
        input.renderSize = CGSize(width: (base.size.width * k / 2).rounded() * 2, height: (base.size.height * k / 2).rounded() * 2)
        let built = try await Builder.build(input)
        let g = AVAssetImageGenerator(asset: built.asset)
        g.videoComposition = built.video
        g.requestedTimeToleranceBefore = .zero
        g.requestedTimeToleranceAfter = .zero
        var out: [(Int, Data)] = []
        for f in frames {
            let image = try await g.image(at: frameTime(f, fps: e.fps)).image
            if let d = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.75]) { out.append((f, d)) }
        }
        return out
    }

    static var clipsFolder: URL { FileManager.default.urls(for: .moviesDirectory, in: .userDomainMask)[0].appendingPathComponent("Montart") }

    private func exportClip(_ a: JSON, _ e: Edit) async throws -> ToolAnswer {
        if exportProgress != nil { throw EditError("another export is running; wait for it") }
        let from = max(0, try whole(a, "from")), to = min(e.total, try whole(a, "to")), tall = a["tall"]?.boolValue ?? false
        if to - from < 2 { throw EditError("that stretch is empty") }
        var cut = e
        if let c = a["captions"]?.string { cut = try cut.apply(c == "none" ? .object(["op": .str("captions"), "on": .bool(false)]) : .object(["op": .str("captions"), "on": .bool(true), "style": .str(c)])).edit }
        if let t = a["title"]?.string, !t.isEmpty {
            // In a tall picture the words must fit a much narrower frame.
            cut = try cut.apply(.object(["op": .str("text"), "at": .int(from), "text": .str(t), "dur": .int(min(to - from, Int(e.fps * 3))), "style": .str("title"), "y": .num(tall ? 0.2 : 0.18), "move": .str("pop")])).edit
        }
        let bad = CharacterSet(charactersIn: "/:\\").union(.controlCharacters).union(.newlines)
        var name = String((a["name"]?.string ?? "Clip").components(separatedBy: bad).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: ". ")).prefix(80))
        if name.isEmpty { name = "Clip" }
        let film = (project?.ref.name ?? "Film").components(separatedBy: bad).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        let folder = clipsRoot.appendingPathComponent(film.isEmpty ? "Film" : film)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var url = folder.appendingPathComponent("\(name).mp4"), n = 2
        while FileManager.default.fileExists(atPath: url.path) { url = folder.appendingPathComponent("\(name) \(n).mp4"); n += 1 }
        exportProgress = 0
        defer { exportProgress = nil }
        await hearVoices(cut)
        try await cleanVoices(cut)
        var options = ExportOptions(), path: [Double]?
        if tall, a["crop"]?.double == nil { options.fit = .follow; path = try await follow(cut, from: from, to: to) }
        let r = try await Exporter.run(buildInput(cut), kind: tall ? .short : .youtube, range: (from, to), crop: min(1, max(0, a["crop"]?.double ?? 0.5)), path: path, options: options, to: url) { x in
            Task { @MainActor [weak self] in if self?.exportProgress != nil { self?.exportProgress = x } }
        }
        agent.saved(url)
        var said = ToolAnswer.text("Saved \(url.lastPathComponent) in Movies/Montart/\(folder.lastPathComponent), \(String(format: "%.1f", Double(to - from) / e.fps)) seconds." + r.warnings.map { " \($0)" }.joined() + " This is how it came out, near the start, in the middle and near the end:")
        let g = AVAssetImageGenerator(asset: try movieAsset(url))
        g.maximumSize = CGSize(width: 640, height: 640)
        for part in [0.06, 0.5, 0.92] {
            let at = CMTime(seconds: Double(to - from) / e.fps * part, preferredTimescale: 600)
            if let image = try? await g.image(at: at).image, let d = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.7]) {
                said.parts.append(.object(["type": .str("image"), "data": .str(d.base64EncodedString()), "mimeType": .str("image/jpeg")]))
            }
        }
        return said
    }
}

/// How this person likes their films, kept over all projects and given to Montazhier every time.
@MainActor public final class StyleBook: ObservableObject {
    struct Rule: Identifiable, Equatable { var id: String; var text: String }
    @Published private(set) var rules: [Rule] = []
    private let url: URL
    init(url: URL) {
        self.url = url
        if let d = try? readSmall(url), let j = try? JSON.parse(d) {
            rules = (j["rules"]?.array ?? []).prefix(200).compactMap { r in r["id"]?.string.flatMap { id in r["text"]?.string.map { Rule(id: id, text: String($0.prefix(400))) } } }
        }
    }
    @discardableResult func add(_ text: String) throws -> String {
        // One line, whatever was sent, so a rule can never look like more than a rule.
        let t = text.components(separatedBy: CharacterSet.controlCharacters.union(.newlines)).joined(separator: " ").replacingOccurrences(of: "<", with: "").replacingOccurrences(of: ">", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty || t.count > 400 { throw EditError("a rule is one sentence of at most 400 letters") }
        if let same = rules.first(where: { $0.text.lowercased() == t.lowercased() }) { return same.id }
        if rules.count >= 200 { throw EditError("there are already 200 rules; drop one first") }
        let id = "s\((rules.compactMap { Int($0.id.dropFirst()) }.max() ?? 0) + 1)"
        try save(rules + [Rule(id: id, text: t)])
        return id
    }
    func remove(_ id: String) throws {
        guard rules.contains(where: { $0.id == id }) else { throw EditError("there is no such rule") }
        try save(rules.filter { $0.id != id })
    }
    private func save(_ now: [Rule]) throws {
        try writeAtomic(JSON.object(["schema": .int(1), "rules": .arr(now.map { .object(["id": .str($0.id), "text": .str($0.text)]) })]).data(), to: url)
        rules = now
    }
}

extension JSON { var line: String { String(decoding: data(pretty: false), as: UTF8.self).trimmingCharacters(in: .newlines) } }
