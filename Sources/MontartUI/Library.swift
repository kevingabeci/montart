// The list of projects Montart knows, kept in its own container, with bookmarks to the user's files.
import Foundation
import MontartCore

public struct ProjectRef: Identifiable, Equatable {
    public var id: String
    public var name: String
    public var folder: Bool
    var bookmark: String?
}

enum Bookmark {
    static func make(_ url: URL) -> String? {
        if let d = try? url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil) { return d.base64EncodedString() }
        return (try? url.bookmarkData())?.base64EncodedString()
    }
    /// Access stays open while the app runs.
    static func resolve(_ text: String?, mounting: Bool = true) -> URL? {
        guard let text, let data = Data(base64Encoded: text) else { return nil }
        var stale = false
        let url = (try? URL(resolvingBookmarkData: data, options: mounting ? .withSecurityScope : [.withSecurityScope, .withoutMounting], relativeTo: nil, bookmarkDataIsStale: &stale))
            ?? (try? URL(resolvingBookmarkData: data, options: mounting ? [] : .withoutMounting, relativeTo: nil, bookmarkDataIsStale: &stale))
        if let url { _ = url.startAccessingSecurityScopedResource() }
        return url
    }
}

public final class Library {
    public let root: URL
    public private(set) var projects: [ProjectRef] = []

    public init(root: URL? = nil) {
        self.root = root ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Montart")
        let data = try? readSmall(self.root.appendingPathComponent("library.json"))
        for p in data.flatMap({ try? JSON.parse($0) })?["projects"]?.array ?? [] {
            guard let id = p["id"]?.string, id.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }), let name = p["name"]?.string else { continue }
            projects.append(ProjectRef(id: id, name: name, folder: p["folder"]?.boolValue ?? false, bookmark: p["bookmark"]?.string))
        }
    }
    func save() throws {
        let list = projects.map { p -> JSON in
            var o = JSON.object(["id": .str(p.id), "name": .str(p.name), "folder": .bool(p.folder)])
            if let b = p.bookmark { o["bookmark"] = .str(b) }
            return o
        }
        try writeAtomic(JSON.object(["schema": .int(1), "projects": .arr(list)]).data(), to: root.appendingPathComponent("library.json"))
    }
    func add(_ ref: ProjectRef) throws { projects.insert(ref, at: 0); try save() }
    /// Removes Montart's own record only. The user's videos are never touched.
    public func remove(_ id: String) throws {
        projects.removeAll { $0.id == id }
        try save()
        let dir = documentURL(id)
        if FileManager.default.fileExists(atPath: dir.path) { try FileManager.default.removeItem(at: dir) }
        let copies = mediaFolder(id)
        if FileManager.default.fileExists(atPath: copies.path) { try FileManager.default.removeItem(at: copies) }
    }
    func documentURL(_ id: String) -> URL { root.appendingPathComponent("Projects/\(id).montartproj") }
    func backups(_ id: String) -> URL { root.appendingPathComponent("Backups/\(id)") }
}

/// An open project: its store and the videos it holds.
struct Project {
    var ref: ProjectRef
    var store: PartStore
    var book: Notebook
    var edits: EditStore
    var versions: [VersionMedia]
    /// Videos and pictures added to put into the film or over it: m1, m2.
    var bin: [VersionMedia] = []
    var missing: [String]

    static func open(_ ref: ProjectRef, in library: Library) async throws -> Project {
        var versions: [VersionMedia] = [], missing: [String] = []
        let store: PartStore
        if ref.folder {
            guard let url = Bookmark.resolve(ref.bookmark) else { throw EditError("Montart can no longer find the folder for \(ref.name)") }
            let folder = FolderStore(folder: url, backups: library.backups(ref.id))
            store = folder
            for v in folder.versions() {
                guard let file = v.video else { missing.append(v.id); continue }
                if var m = try? await VersionMedia.load(id: v.id, label: v.message, url: file) {
                    m.stems = folder.stems(v.id)
                    m.timeline = v.timeline
                    versions.append(m)
                } else { missing.append(v.id) }
            }
        } else {
            let doc = try DocumentStore(url: library.documentURL(ref.id))
            store = doc
            for v in doc.root["versions"]?.array ?? [] {
                guard let id = v["id"]?.string, id.range(of: "^v[0-9]+$", options: .regularExpression) != nil,
                      !versions.contains(where: { $0.id == id }) else { continue }
                if let url = Bookmark.resolve(v["bookmark"]?.string), var m = try? await VersionMedia.load(id: id, label: v["name"]?.string ?? id, url: url) {
                    m.stems = library.stems(of: url)
                    m.ducked = !m.stems.isEmpty
                    versions.append(m)
                } else { missing.append(v["name"]?.string ?? id) }
            }
        }
        let added = await library.loadMedia(store, project: ref.id)
        return Project(ref: ref, store: store, book: Notebook(store: store, via: ref.folder ? "kgr" : "montart"),
                       edits: EditStore(store: store), versions: versions, bin: added.found, missing: missing + added.missing)
    }

    var sources: [(id: String, info: SourceInfo)] { (bin + versions).map { ($0.id, $0.info) } }   // the newest version stays last: a new edit starts from it
    var media: [String: VersionMedia] { Dictionary((bin + versions).map { ($0.id, $0) }, uniquingKeysWith: { $1 }) }
}

extension Library {
    /// Where a film Montart made keeps its voice, music and effects apart.
    static func stemFolder(_ film: URL) -> URL { film.deletingPathExtension() }
    func stems(of film: URL) -> [String: URL] {
        let films = root.appendingPathComponent("Films").resolvingSymlinksInPath().path + "/"
        guard film.resolvingSymlinksInPath().path.hasPrefix(films) else { return [:] }
        return Dictionary(uniqueKeysWithValues: LAYERS.compactMap { l in
            let u = Self.stemFolder(film).appendingPathComponent(l + ".m4a")
            return FileManager.default.fileExists(atPath: u.path) ? (l, u) : nil
        })
    }
    func newDocument(video: URL, id: String = UUID().uuidString, name given: String? = nil) async throws -> ProjectRef {
        let name = given ?? video.deletingPathExtension().lastPathComponent
        _ = try await VersionMedia.load(id: "v1", label: name, url: video) // refuse unreadable files before anything is made
        let ref = ProjectRef(id: id, name: name, folder: false, bookmark: nil)
        try addVersion(video, to: try DocumentStore(url: documentURL(ref.id)))
        try add(ref)
        return ref
    }
    func addVersion(_ video: URL, to doc: DocumentStore) throws {
        var list = doc.root["versions"]?.array ?? []
        let taken = Set(list.compactMap { $0["id"]?.string })
        var n = taken.reduce(0) { m, id in Int(id.dropFirst()).map { $0 >= 0 && $0 <= 1_000_000 ? max(m, $0) : m } ?? m } + 1
        while taken.contains("v\(n)") { n += 1 }
        guard let mark = Bookmark.make(video) else { throw EditError("Montart could not keep access to that file") }
        list.append(.object(["id": .str("v\(n)"), "name": .str(video.deletingPathExtension().lastPathComponent),
                             "bookmark": .str(mark), "path": .str(video.path), "added": .str(stamp())]))
        try doc.set("versions", .arr(list))
    }
    func newFolder(_ url: URL) throws -> ProjectRef {
        let ref = ProjectRef(id: UUID().uuidString, name: url.lastPathComponent.replacingOccurrences(of: "-", with: " ").capitalized,
                             folder: true, bookmark: Bookmark.make(url))
        try add(ref)
        return ref
    }
    /// The project already holding this file or folder, if any.
    func existing(_ url: URL) -> ProjectRef? {
        let path = url.resolvingSymlinksInPath().path
        return projects.first { ref in
            if ref.folder { return Bookmark.resolve(ref.bookmark)?.resolvingSymlinksInPath().path == path }
            let doc = try? DocumentStore(url: documentURL(ref.id))
            return doc?.root["versions"]?.array?.contains { $0["path"]?.string == url.path } ?? false
        }
    }
}
