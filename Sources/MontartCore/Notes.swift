// The note rules: a port of lib/comments.mjs, lib/extra.mjs, lib/notes.mjs and lib/edits.mjs.
import Foundation

public let NOTE_KINDS = ["picture", "sound", "voice", "words", "idea"]
public let NOTE_ACTIONS = ["fix", "remove", "louder", "quieter", "keep"]

public struct DrawShape: Equatable {
    public var tool: String   // pen, arrow, box
    public var color: String  // #rrggbb
    public var points: [[Double]] // 0..1 of the picture
    public init(tool: String, color: String, points: [[Double]]) { self.tool = tool; self.color = color; self.points = points }
    var json: JSON {
        .object(["tool": .str(tool), "color": .str(color),
                 "points": .arr(points.map { .arr($0.map { .num((min(1, max(0, $0)) * 10000).rounded() / 10000) }) })])
    }
}
public struct Reply: Equatable, Identifiable { public var id: String; public var by: String; public var text: String; public var at: String }

public struct Note: Equatable, Identifiable {
    public var id: String
    public var version: String
    public var at: Double
    public var text: String
    public var createdAt: String
    public var via: String?
    public var doneIn: String?
    public var end: Double?
    public var kind: String?
    public var action: String?
    public var status: String
    public var draw: [DrawShape]
    public var replies: [Reply]
    public var check: [String: String]
}

public struct NoteFields {
    public var end: Double??
    public var kind: String??
    public var action: String??
    public var draw: [DrawShape]?
    public init(end: Double?? = nil, kind: String?? = nil, action: String?? = nil, draw: [DrawShape]? = nil) {
        self.end = end; self.kind = kind; self.action = action; self.draw = draw
    }
}

/// One more than the highest sensible number, then up until no entry has it.
func freeID(_ prefix: String, _ used: [String]) -> String {
    let taken = Set(used)
    var n = used.reduce(0) { m, id in
        guard id.hasPrefix(prefix), let v = Int(id.dropFirst(prefix.count)), v >= 0, v <= 1_000_000_000 else { return m }
        return max(m, v)
    } + 1
    while taken.contains("\(prefix)\(n)") { n += 1 }
    return "\(prefix)\(n)"
}

public struct Notebook {
    public let store: PartStore
    /// "kgr" marks notes the web version may also delete.
    public let via: String
    public init(store: PartStore, via: String) { self.store = store; self.via = via }

    private func comments() throws -> [JSON] {
        let d = try store.read(.comments)
        if d == nil || d == .null { return [] }
        guard let a = d?.array else { throw EditError("comments.json is not a list; leaving it alone") }
        return a
    }
    private func extra() throws -> JSON {
        guard var d = try store.read(.extra) else { return .object(["schema": .int(1), "comments": .obj([]), "scores": .obj([])]) }
        guard d["schema"]?.intValue == 1 else { throw EditError("extra.json has an unknown shape; leaving it alone") }
        if d["comments"] == nil { d["comments"] = .obj([]) }
        if d["scores"] == nil { d["scores"] = .obj([]) }
        return d
    }
    private func entry(_ extra: JSON, _ c: JSON) -> JSON? {
        guard let id = c["id"]?.string, let e = extra["comments"]?[id] else { return nil }
        if let f = e["for"], f.truthy, f != c["created_at"] { return nil }
        return e
    }

    public func list() throws -> [Note] {
        try store.locked {
            let x = try extra()
            return try comments().compactMap { c in
                guard let id = c["id"]?.string, let version = c["version"]?.string, let at = c["at"]?.double, at >= 0, at <= 1e7 else { return nil }
                let e = entry(x, c) ?? .obj([])
                let done = c["done_in"]?.string
                return Note(
                    id: id, version: version, at: at, text: c["text"]?.string ?? "", createdAt: c["created_at"]?.string ?? "",
                    via: c["via"]?.string, doneIn: done, end: e["end"]?.double.flatMap { $0 >= 0 && $0 <= 1e7 ? $0 : nil }, kind: e["kind"]?.string, action: e["action"]?.string,
                    status: done != nil ? "fixed" : e["status"]?.string == "working" ? "working" : "open",
                    draw: (e["draw"]?.array ?? []).map { d in
                        DrawShape(tool: d["tool"]?.string ?? "pen", color: d["color"]?.string ?? "#ff6a5c",
                              points: (d["points"]?.array ?? []).map { ($0.array ?? []).compactMap(\.double) }.filter { $0.count == 2 && $0.allSatisfy { $0 >= 0 && $0 <= 1 } })
                    },
                    replies: (e["replies"]?.array ?? []).map {
                        Reply(id: $0["id"]?.string ?? "", by: $0["by"]?.string ?? "", text: $0["text"]?.string ?? "", at: $0["at"]?.string ?? "")
                    },
                    check: Dictionary((e["check"]?.pairs ?? []).compactMap { p in p.v.string.map { (p.k, $0) } }, uniquingKeysWith: { $1 }))
            }
        }
    }

    /// Read, change and write straight away so a note another program just wrote is never lost.
    private func mutateComments<T>(_ fn: (inout [JSON]) throws -> T) throws -> T {
        try store.locked {
            var l = try comments()
            let r = try fn(&l)
            try store.write(.comments, .arr(l))
            return r
        }
    }
    private func mutateExtra(_ fn: (inout JSON) throws -> Void) throws {
        try store.locked {
            var x = try extra()
            try fn(&x)
            try store.write(.extra, x)
        }
    }
    private func find(_ id: String) throws -> JSON {
        guard let c = try comments().first(where: { $0["id"]?.string == id }) else { throw EditError("that note is gone") }
        return c
    }
    private func change(_ id: String, _ fn: (inout JSON) -> Void) throws {
        try mutateComments { l in
            guard let i = l.firstIndex(where: { $0["id"]?.string == id }) else { throw EditError("that note is gone") }
            fn(&l[i])
        }
    }
    /// Sets or clears fields of a note's side entry. A stale entry left by an earlier note is dropped first.
    private func patch(_ c: JSON, _ fn: (inout JSON) -> Void) throws {
        guard let id = c["id"]?.string else { return }
        try mutateExtra { x in
            var e = entry(x, c) ?? .obj([])
            e["for"] = c["created_at"] ?? .null
            fn(&e)
            e = .obj((e.pairs ?? []).filter { !$0.v.isNull && $0.v != .arr([]) })
            var all = x["comments"] ?? .obj([])
            all[id] = e
            x["comments"] = all
        }
    }

    private func apply(_ f: NoteFields, at: Double, to e: inout JSON) throws {
        if let end = f.end {
            if let v = end {
                let r = (v * 10).rounded() / 10
                if r < at { throw EditError("the end must not be before the start") }
                e["end"] = r == at ? .null : .num(r)
            } else { e["end"] = .null }
        }
        if let k = f.kind {
            if let v = k, !NOTE_KINDS.contains(v) { throw EditError("unknown kind of note") }
            e["kind"] = k.map(JSON.str) ?? .null
        }
        if let a = f.action {
            if let v = a, !NOTE_ACTIONS.contains(v) { throw EditError("unknown action") }
            e["action"] = a.map(JSON.str) ?? .null
        }
        if let d = f.draw { e["draw"] = .arr(d.prefix(200).map(\.json)) }
    }

    private func clean(_ text: String) throws -> String {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { throw EditError("write something first") }
        if s.count > 10000 { throw EditError("that note is too long") }
        return s
    }

    @discardableResult
    public func create(version: String, at: Double, text: String, fields: NoteFields = NoteFields()) throws -> String {
        guard at.isFinite, at >= 0, at <= 1e7 else { throw EditError("a note needs a time") }
        let text = try clean(text), rounded = (at * 10).rounded() / 10
        var probe = JSON.obj([])
        try apply(fields, at: rounded, to: &probe) // refuse bad fields before anything is written
        let c: JSON = try mutateComments { l in
            let c = JSON.object(["id": .str(freeID("c", l.compactMap { $0["id"]?.string })), "version": .str(version), "at": .num(rounded), "text": .str(text),
                                 "created_at": .str(stamp()), "via": .str(via)])
            l.append(c)
            return c
        }
        let id = c["id"]!.string!
        try mutateExtra { x in var all = x["comments"] ?? .obj([]); all[id] = nil; x["comments"] = all }
        if (probe.pairs ?? []).contains(where: { !$0.v.isNull && $0.v != .arr([]) }) {
            try patch(c) { e in try? apply(fields, at: rounded, to: &e) }
        }
        return id
    }

    public func update(_ id: String, text: String? = nil, fields: NoteFields = NoteFields()) throws {
        let c = try find(id)
        var probe = JSON.obj([])
        try apply(fields, at: c["at"]?.double ?? 0, to: &probe)
        var edited = false
        if let text {
            let t = try clean(text)
            if t != c["text"]?.string { try change(id) { $0["text"] = .str(t) }; edited = true }
        }
        if edited || !(probe.pairs ?? []).isEmpty {
            try patch(c) { e in
                try? apply(fields, at: c["at"]?.double ?? 0, to: &e)
                if edited { e["edited_at"] = .str(stamp()) }
            }
        }
    }

    /// status: open, working or fixed (fixed in `version`).
    public func setStatus(_ id: String, _ status: String, version: String) throws {
        let c = try find(id)
        if status == "fixed" {
            if c["done_in"] == nil { try change(id) { $0["done_in"] = .str(version) } }
            try patch(c) { $0["status"] = .null }
        } else {
            if c["done_in"] != nil { try change(id) { $0["done_in"] = nil; $0["resolved_at"] = nil; $0["resolved_via"] = nil } }
            try patch(c) { $0["status"] = status == "working" ? .str("working") : .null }
        }
    }

    public func reply(_ id: String, _ text: String, by: String = "person") throws {
        let t = try clean(text)
        try patch(try find(id)) { e in
            var list = e["replies"]?.array ?? []
            list.append(.object(["id": .str(freeID("r", list.compactMap { $0["id"]?.string })), "by": .str(by), "text": .str(t), "at": .str(stamp())]))
            e["replies"] = .arr(list)
        }
    }

    public func check(_ id: String, version: String, good: Bool, text: String = "") throws {
        let c = try find(id)
        if !good {
            try change(id) { $0["done_in"] = nil; $0["resolved_at"] = nil; $0["resolved_via"] = nil }
            if !text.trimmingCharacters(in: .whitespaces).isEmpty { try reply(id, text) }
        }
        try patch(c) { e in
            if !good { e["status"] = .null }
            var k = e["check"] ?? .obj([])
            k[version] = .str(good ? "good" : "wrong")
            e["check"] = k
        }
    }

    public func remove(_ id: String) throws {
        try mutateComments { l in
            guard let i = l.firstIndex(where: { $0["id"]?.string == id }) else { throw EditError("that note is gone") }
            if l[i]["via"]?.string != via { throw EditError("this note was not made here, so it stays") }
            l.remove(at: i)
        }
        if try extra()["comments"]?[id] != nil {
            try mutateExtra { x in var all = x["comments"] ?? .obj([]); all[id] = nil; x["comments"] = all }
        }
    }

    public func score(_ version: String) throws -> (score: Double, note: String)? {
        guard let s = try extra()["scores"]?[version], let v = s["score"]?.double, v >= 0, v <= 10 else { return nil }
        return (v, s["note"]?.string ?? "")
    }
    public func setScore(_ version: String, _ score: Double?, _ line: String) throws {
        if let s = score, !(s >= 0 && s <= 10) { throw EditError("a score goes from 0 to 10") }
        try mutateExtra { x in
            var all = x["scores"] ?? .obj([])
            all[version] = score.map { .object(["score": .num($0), "note": .str(String(line.prefix(500))), "at": .str(stamp())]) }
            x["scores"] = all
        }
    }
}

/// Facts about a version the edit list is checked against.
public struct SourceInfo: Equatable { public var fps: Double; public var frames: Int
    public init(fps: Double, frames: Int) { self.fps = fps; self.frames = frames } }

public struct HistoryStep: Equatable { public var label: String; public var by: String; public var at: String? }

/// The edit list with its undo history: { schema, sheets: { main: { cursor, rev, history } } }.
public struct EditStore {
    public static let steps = 500
    public let store: PartStore
    public init(store: PartStore) { self.store = store }

    public struct State: Equatable {
        public var edit: Edit
        public var cursor: Int
        public var history: [HistoryStep]
        public var canUndo: Bool { cursor > 0 }
        public var canRedo: Bool { cursor < history.count }
    }
    private struct Sheet { var cursor: Int; var rev: Int; var history: [JSON] }

    private func start(_ sources: [(id: String, info: SourceInfo)]) throws -> Sheet {
        guard let last = sources.last else { throw EditError("there is no video to edit yet") }
        let e = try Edit.fresh(base: last.id, fps: last.info.fps, frames: last.info.frames)
        return Sheet(cursor: 0, rev: 0, history: [.object(["rev": .int(0), "label": .str("Start"), "by": .str("person"), "at": .null, "edit": e.json])])
    }
    private func load() throws -> (JSON, Sheet)? {
        guard let d = try store.read(.edit) else { return nil }
        guard d["schema"]?.intValue == 1, let sh = d["sheets"]?["main"], let h = sh["history"]?.array,
              let cursor = sh["cursor"]?.intValue, h.count <= Self.steps * 2, h.indices.contains(cursor) else {
            throw EditError("edit.json has an unknown shape; leaving it alone")
        }
        return (d, Sheet(cursor: cursor, rev: min(max(0, sh["rev"]?.intValue ?? 0), 50_000_000), history: h))
    }
    private func state(_ s: Sheet, _ sources: [(id: String, info: SourceInfo)]) throws -> State {
        var e = try Edit(json: s.history[s.cursor]["edit"] ?? .null)
        try Self.checkSources(e, sources)
        e.rev = s.rev
        return State(edit: e, cursor: s.cursor, history: s.history.dropFirst().map {
            HistoryStep(label: $0["label"]?.string ?? "", by: $0["by"]?.string ?? "", at: $0["at"]?.string)
        })
    }
    /// Creates nothing on disk until the first change.
    public func current(_ sources: [(id: String, info: SourceInfo)]) throws -> State {
        try state(try load()?.1 ?? start(sources), sources)
    }
    private func mutate(_ sources: [(id: String, info: SourceInfo)], _ fn: (inout Sheet) throws -> Void) throws -> State {
        try store.locked {
            let loaded = try load()
            var sheet = try loaded?.1 ?? start(sources)
            try fn(&sheet)
            var doc = loaded?.0 ?? .object(["schema": .int(1), "sheets": .obj([])])
            var sheets = doc["sheets"] ?? .obj([])
            sheets["main"] = .object(["cursor": .int(sheet.cursor), "rev": .int(sheet.rev), "history": .arr(sheet.history)])
            doc["sheets"] = sheets
            try store.write(.edit, doc)
            return try state(sheet, sources)
        }
    }
    private func push(_ s: inout Sheet, _ label: String, _ by: String, _ edit: Edit) {
        s.rev += 1
        var e = edit
        e.rev = s.rev
        s.history.removeSubrange((s.cursor + 1)...)
        s.history.append(.object(["rev": .int(s.rev), "label": .str(label), "by": .str(by), "at": .str(stamp()), "edit": e.json]))
        if s.history.count > Self.steps + 1 { s.history.removeFirst(s.history.count - Self.steps - 1) }
        s.cursor = s.history.count - 1
    }
    public static func checkSources(_ edit: Edit, _ sources: [(id: String, info: SourceInfo)]) throws {
        for c in edit.clips {
            guard let s = sources.first(where: { $0.id == c.src })?.info else { throw EditError("there is no video for \(c.src)") }
            // Added media is counted in the film's own frames, whatever its rate.
            if !isMedia(c.src), abs(s.fps - edit.fps) > 0.01 { throw EditError("\(c.src) runs at a different frame rate from this edit") }
            let frames = isMedia(c.src) ? Int((Double(s.frames) / s.fps * edit.fps).rounded()) : s.frames
            if c.inF < 0 || c.out > frames + 2 || c.out <= c.inF { throw EditError("that points past the end of \(c.src)") }
        }
        for v in edit.overlays { if let src = v.src, !sources.contains(where: { $0.id == src }) { throw EditError("there is no media called \(src)") } }
    }
    public func apply(_ op: JSON, by: String = "person", sources: [(id: String, info: SourceInfo)]) throws -> State {
        try mutate(sources) { s in
            let now = try Edit(json: s.history[s.cursor]["edit"] ?? .null)
            let (edit, label) = try now.apply(op, by: by)
            try Self.checkSources(edit, sources)
            push(&s, label, by, edit)
        }
    }
    /// Starts a fresh list on another version; the old one stays one undo away.
    public func rebase(_ base: String, sources: [(id: String, info: SourceInfo)]) throws -> State {
        guard let info = sources.first(where: { $0.id == base })?.info else { throw EditError("there is no video for that version") }
        return try mutate(sources) { s in
            push(&s, "Moved to \(base)", "person", try Edit.fresh(base: base, fps: info.fps, frames: info.frames))
        }
    }
    public func step(_ by: Int, onlyBy: String? = nil, sources: [(id: String, info: SourceInfo)]) throws -> State {
        try mutate(sources) { s in
            if let onlyBy, s.cursor == 0 || s.history[s.cursor]["by"]?.string != onlyBy { throw EditError("the last step was not yours, so only the person can undo it") }
            let n = s.cursor + by
            if !s.history.indices.contains(n) { throw EditError(by < 0 ? "there is nothing to undo" : "there is nothing to redo") }
            s.cursor = n
            s.rev += 1
        }
    }
}

public func parseWords(_ data: JSON?) -> [Word]? {
    let list = data?.array ?? data?["words"]?.array ?? data?["segments"]?.array.map { $0.flatMap { $0["words"]?.array ?? [] } }
    guard let list, list.count <= 200_000 else { return nil }
    let words = list.compactMap { w -> Word? in
        guard let s = (w["s"] ?? w["start"])?.double, let e = (w["e"] ?? w["end"])?.double else { return nil }
        let t = ((w["t"] ?? w["word"] ?? w["text"])?.string ?? "").trimmingCharacters(in: .whitespaces)
        guard s >= 0, e >= s, e <= 1e7, !t.isEmpty, t.count <= 80 else { return nil }
        return Word(s: s, e: e, t: t)
    }
    return words.sorted { $0.s < $1.s }
}
public func wordsJSON(_ words: [Word]) -> JSON {
    .object(["words": .arr(words.map { .object(["s": .num($0.s), "e": .num($0.e), "t": .str($0.t)]) })])
}
