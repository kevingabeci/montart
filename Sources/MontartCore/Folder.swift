// A project folder made by the web version. Same files, same shapes, written whole, copied aside first.
import Foundation

public final class FolderStore: PartStore {
    public let folder: URL
    public let backups: URL
    private var lastEditBackup = Date.distantPast

    public init(folder: URL, backups: URL) { self.folder = folder; self.backups = backups }

    public static func isProject(_ url: URL) -> Bool {
        var dir: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.appendingPathComponent(".v2").path, isDirectory: &dir) && dir.boolValue
    }

    func url(_ part: Part) throws -> URL {
        switch part {
        case .comments: return folder.appendingPathComponent(".v2/comments/comments.json")
        case .extra: return folder.appendingPathComponent(".kgr/extra.json")
        case .edit: return folder.appendingPathComponent(".kgr/edit.json")
        case .media: return folder.appendingPathComponent(".kgr/media.json")
        case .words(let v):
            guard v.range(of: "^[vm][0-9]+$", options: .regularExpression) != nil else { throw EditError("a version looks like v3") }
            return folder.appendingPathComponent("out/words/\(v).json")
        }
    }
    /// A link is followed only while it stays inside the project folder.
    private func safe(_ u: URL) throws -> URL {
        guard let r = resolved(u, inside: folder) else { throw EditError("\(u.lastPathComponent) leads outside the project folder") }
        return r
    }
    public func read(_ part: Part) throws -> JSON? {
        let u = try url(part)
        guard FileManager.default.fileExists(atPath: u.path) else { return nil }
        return try JSON.parse(readSmall(safe(u)))
    }
    public func write(_ part: Part, _ value: JSON) throws {
        let u = try safe(url(part))
        // The undo history covers the minutes between edit copies.
        if part != .edit || Date().timeIntervalSince(lastEditBackup) > 300 {
            try backup(u, part.key)
            if part == .edit { lastEditBackup = Date() }
        }
        if part == .extra || part == .edit || part == .media {
            let ignore = folder.appendingPathComponent(".kgr/.gitignore")
            if !FileManager.default.fileExists(atPath: ignore.path) { try writeAtomic(Data("*\n".utf8), to: safe(ignore)) }
        }
        try writeAtomic(value.data(pretty: part != .edit), to: u)
    }
    private func backup(_ file: URL, _ prefix: String) throws {
        let fm = FileManager.default
        guard fm.fileExists(atPath: file.path) else { return }
        try fm.createDirectory(at: backups, withIntermediateDirectories: true)
        let time = String(format: "%017.3f", Date().timeIntervalSince1970)
        try fm.copyItem(at: file, to: backups.appendingPathComponent("\(prefix)-\(time)-\(UUID().uuidString.prefix(4)).json"))
        let all = try fm.contentsOfDirectory(atPath: backups.path).filter { $0.hasPrefix(prefix + "-") }.sorted()
        for n in all.dropLast(30) { try fm.removeItem(at: backups.appendingPathComponent(n)) }
    }
    /// The same lock file the web version uses around the edit list.
    private var held = false
    public func locked<T>(_ body: () throws -> T) throws -> T {
        if held { return try body() }
        let lock = folder.appendingPathComponent(".kgr/edit.lock")
        // Reading a folder that has never been written must not create anything.
        guard FileManager.default.fileExists(atPath: lock.deletingLastPathComponent().path) else { return try body() }
        _ = try safe(lock.deletingLastPathComponent())
        var fd: Int32 = -1
        for _ in 0..<300 {
            fd = open(lock.path, O_CREAT | O_EXCL | O_WRONLY, 0o644)
            if fd >= 0 { break }
            if let m = try? FileManager.default.attributesOfItem(atPath: lock.path)[.modificationDate] as? Date, Date().timeIntervalSince(m) > 5 {
                unlink(lock.path)
            }
            usleep(10_000)
        }
        if fd < 0 { throw EditError("another program is writing this project; try again") }
        held = true
        defer { held = false; close(fd); unlink(lock.path) }
        return try body()
    }
}
