// Where a project's notes, edits and words live. Both kinds of project hold the same JSON shapes,
// so the rules above them are written once.
import Foundation

public enum Part: Hashable {
    case comments, extra, edit, media
    case words(String)
    var key: String {
        switch self {
        case .comments: return "comments"
        case .extra: return "extra"
        case .edit: return "edit"
        case .media: return "media"
        case .words(let v): return "words-\(v)"
        }
    }
}

public protocol PartStore: AnyObject {
    func read(_ part: Part) throws -> JSON?
    func write(_ part: Part, _ value: JSON) throws
    /// Holds off other writers while `body` reads and writes.
    func locked<T>(_ body: () throws -> T) throws -> T
}

public func writeAtomic(_ data: Data, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try data.write(to: url, options: .atomic)
}

public func stamp(_ date: Date = Date()) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f.string(from: date)
}

/// Montart's own project document: one JSON file in a .montartproj folder.
public final class DocumentStore: PartStore {
    public let url: URL
    public private(set) var root: JSON

    public init(url: URL) throws {
        self.url = url
        let file = url.appendingPathComponent("project.json")
        if FileManager.default.fileExists(atPath: file.path) {
            root = try JSON.parse(readSmall(file))
            guard root["schema"]?.intValue == 1 else { throw EditError("this project was made by a newer Montart") }
        } else {
            root = .object(["schema": .int(1), "parts": .obj([])])
        }
    }
    public func read(_ part: Part) throws -> JSON? { root["parts"]?[part.key] }
    public func write(_ part: Part, _ value: JSON) throws {
        var parts = root["parts"] ?? .obj([])
        parts[part.key] = value
        root["parts"] = parts
        try save()
    }
    public func set(_ key: String, _ value: JSON?) throws { root[key] = value; try save() }
    private func save() throws { try writeAtomic(root.data(), to: url.appendingPathComponent("project.json")) }
    public func locked<T>(_ body: () throws -> T) throws -> T { try body() }
}
