// Reads version tags of a project folder straight from its .git directory. Only the import of a
// web version's folder uses this; Montart's own projects never touch Git. The sandbox does not
// allow running git, and nothing here ever writes. The files are not ours, so every size and
// offset is checked and a damaged file reads as "not there".
import Foundation
import zlib

public struct FolderVersion: Equatable {
    public var id: String
    public var message: String
    public var savedAt: String?
    public var video: URL?
    public var timeline: URL?
}

struct GitReader {
    /// Larger objects than this are refused.
    static let cap = 1 << 26
    let folder: URL
    let git: URL
    private var packs: [(idx: [UInt8], pack: Data)] = []

    /// A file of the repository, read only if it really lies inside the project folder.
    private func contents(_ url: URL, limit: Int = PROJECT_FILE_LIMIT) -> Data? {
        resolved(url, inside: folder).flatMap { try? readSmall($0, limit: limit) }
    }

    init(folder: URL) {
        self.folder = folder
        git = folder.appendingPathComponent(".git")
        let dir = git.appendingPathComponent("objects/pack")
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).filter { $0.hasSuffix(".idx") }
        for n in names.sorted().prefix(64) {
            if let i = contents(dir.appendingPathComponent(n)),
               let at = resolved(dir.appendingPathComponent(String(n.dropLast(3)) + "pack"), inside: folder),
               let p = try? mapRegular(at, limit: 1 << 32) {
                packs.append(([UInt8](i), p))
            }
        }
    }

    func tags() -> [String: String] {
        var out: [String: String] = [:]
        if let data = contents(git.appendingPathComponent("packed-refs")) {
            let packed = String(decoding: data, as: UTF8.self)
            for line in packed.split(separator: "\n") {
                let p = line.split(separator: " ")
                if p.count == 2, p[1].hasPrefix("refs/tags/") { out[String(p[1].dropFirst(10))] = String(p[0]) }
            }
        }
        let dir = git.appendingPathComponent("refs/tags")
        for n in (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? [] {
            if let d = contents(dir.appendingPathComponent(n), limit: 200) {
                let s = String(decoding: d, as: UTF8.self)
                out[n] = s.trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return out
    }

    static func inflate(_ input: Data, sizeHint: Int, limit: Int = GitReader.cap) -> Data? {
        var s = z_stream()
        guard inflateInit_(&s, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else { return nil }
        defer { inflateEnd(&s) }
        var out = Data()
        var chunk = [UInt8](repeating: 0, count: max(1024, min(sizeHint + 64, 1 << 20)))
        var src = [UInt8](input)
        return src.withUnsafeMutableBufferPointer { sp -> Data? in
            s.next_in = sp.baseAddress
            s.avail_in = uInt(sp.count)
            while true {
                let rc: Int32 = chunk.withUnsafeMutableBufferPointer { cp in
                    s.next_out = cp.baseAddress
                    s.avail_out = uInt(cp.count)
                    return zlib.inflate(&s, Z_NO_FLUSH)
                }
                out.append(contentsOf: chunk[0..<(chunk.count - Int(s.avail_out))])
                if rc == Z_STREAM_END { return out.count <= limit ? out : nil }
                if rc != Z_OK || out.count > limit { return nil }
            }
        }
    }

    /// (type, body) of an object; type is commit, tree, blob or tag.
    func object(_ sha: String, depth: Int = 0) -> (String, Data)? {
        // Only hex names, so a file cannot point the path anywhere else.
        guard sha.utf8.count == 40, sha.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }), depth < 60 else { return nil }
        let loose = git.appendingPathComponent("objects/\(sha.prefix(2))/\(sha.dropFirst(2))")
        if let z = contents(loose), let d = Self.inflate(z, sizeHint: z.count * 4), let nul = d.firstIndex(of: 0) {
            let head = String(decoding: d[d.startIndex..<nul], as: UTF8.self)
            return (String(head.split(separator: " ").first ?? ""), Data(d[(nul + 1)...]))
        }
        var id: [UInt8] = []
        var i = sha.startIndex
        while i < sha.endIndex { let j = sha.index(i, offsetBy: 2); id.append(UInt8(sha[i..<j], radix: 16) ?? 0); i = j }
        for p in packs {
            if let off = offset(p.idx, id) { return packed(p.pack, off, depth) }
        }
        return nil
    }

    private func be32(_ b: [UInt8], _ o: Int) -> Int {
        o >= 0 && o + 4 <= b.count ? Int(b[o]) << 24 | Int(b[o + 1]) << 16 | Int(b[o + 2]) << 8 | Int(b[o + 3]) : 0
    }

    /// Where an object sits in its pack, from a version 2 index.
    func offset(_ idx: [UInt8], _ id: [UInt8]) -> Int? {
        // header, 256 fanout counts, two trailing checksums
        guard id.count == 20, idx.count >= 8 + 1024 + 40, idx[0] == 0xff, idx[1] == 0x74, idx[2] == 0x4f, idx[3] == 0x63, be32(idx, 4) == 2 else { return nil }
        var last = 0
        for i in 0..<256 {
            let n = be32(idx, 8 + i * 4)
            if n < last { return nil }
            last = n
        }
        let count = last, names = 8 + 1024
        // name, checksum and offset of each object
        guard count <= (idx.count - names - 40) / 28 else { return nil }
        var lo = id[0] == 0 ? 0 : be32(idx, 8 + (Int(id[0]) - 1) * 4), hi = be32(idx, 8 + Int(id[0]) * 4)
        while lo < hi {
            let mid = (lo + hi) / 2, at = names + mid * 20
            guard at + 20 <= idx.count else { return nil }
            let name = idx[at..<at + 20]
            if name.elementsEqual(id) {
                let small = be32(idx, names + count * 24 + mid * 4)
                if small & 0x8000_0000 == 0 { return small }
                let big = names + count * 28 + (small & 0x7fff_ffff) * 8
                guard big + 8 <= idx.count - 40 else { return nil }
                return Int(exactly: UInt64(be32(idx, big)) << 32 | UInt64(be32(idx, big + 4)))
            }
            if name.lexicographicallyPrecedes(id) { lo = mid + 1 } else { hi = mid }
        }
        return nil
    }

    func packed(_ pack: Data, _ off: Int, _ depth: Int) -> (String, Data)? {
        guard depth < 60, off >= 12, off < pack.count else { return nil }
        var o = off
        func byte() -> Int { defer { o += 1 }; return o < pack.count ? Int(pack[pack.startIndex + o]) : 0 }
        var c = byte()
        let type = (c >> 4) & 7
        var size = c & 15, shift = 4
        while c & 0x80 != 0 {
            if shift > 49 { return nil }
            c = byte(); size |= (c & 0x7f) << shift; shift += 7
        }
        guard size <= Self.cap else { return nil }
        var base: (String, Data)?
        if type == 6 {
            c = byte()
            var back = c & 0x7f
            while c & 0x80 != 0 {
                if back > off { return nil }
                c = byte(); back = ((back + 1) << 7) | (c & 0x7f)
            }
            if back <= 0 || back > off { return nil }
            base = packed(pack, off - back, depth + 1)
            if base == nil { return nil }
        } else if type == 7 {
            var sha = ""
            for _ in 0..<20 { sha += String(format: "%02x", byte()) }
            base = object(sha, depth: depth + 1)
            if base == nil { return nil }
        } else if !(1...4).contains(type) { return nil }
        let end = min(pack.count, o + size + size / 1000 + 1024)
        guard o < end, let data = Self.inflate(pack.subdata(in: (pack.startIndex + o)..<(pack.startIndex + end)), sizeHint: size, limit: size),
              data.count == size else { return nil }
        if type == 6 || type == 7 { return base.flatMap { b in Self.delta(b.1, data).map { (b.0, $0) } } }
        return (["", "commit", "tree", "blob", "tag"][type], data)
    }

    static func delta(_ base: Data, _ d: Data) -> Data? {
        let b = [UInt8](base), x = [UInt8](d)
        var i = 0
        func varint() -> Int? {
            var v = 0, s = 0
            while i < x.count, s <= 49 {
                let c = Int(x[i]); i += 1
                v |= (c & 0x7f) << s; s += 7
                if c & 0x80 == 0 { return v }
            }
            return nil
        }
        guard let baseSize = varint(), baseSize == b.count, let size = varint(), size <= cap else { return nil }
        var out = Data()
        while i < x.count {
            let c = Int(x[i]); i += 1
            if c & 0x80 != 0 {
                var off = 0, len = 0
                for k in 0..<4 where c & (1 << k) != 0 { guard i < x.count else { return nil }; off |= Int(x[i]) << (8 * k); i += 1 }
                for k in 0..<3 where c & (1 << (4 + k)) != 0 { guard i < x.count else { return nil }; len |= Int(x[i]) << (8 * k); i += 1 }
                if len == 0 { len = 0x10000 }
                guard off + len <= b.count, out.count + len <= size else { return nil }
                out.append(contentsOf: b[off..<off + len])
            } else {
                guard c > 0, i + c <= x.count, out.count + c <= size else { return nil }
                out.append(contentsOf: x[i..<i + c]); i += c
            }
        }
        return out.count == size ? out : nil
    }

    func file(_ path: [String], inCommit sha: String) -> Data? {
        guard var (type, body) = object(sha) else { return nil }
        if type == "tag" {
            guard let target = firstHash(body, "object"), let o = object(target) else { return nil }
            (type, body) = o
        }
        guard type == "commit", var tree = firstHash(body, "tree") else { return nil }
        for (n, name) in path.enumerated() {
            guard let (_, t) = object(tree), let next = entry(t, name) else { return nil }
            if n == path.count - 1 { return object(next)?.1 }
            tree = next
        }
        return nil
    }
    private func firstHash(_ body: Data, _ key: String) -> String? {
        String(decoding: body, as: UTF8.self).split(separator: "\n").first { $0.hasPrefix(key + " ") }.map { String($0.dropFirst(key.count + 1)) }
    }
    private func entry(_ tree: Data, _ name: String) -> String? {
        let b = [UInt8](tree)
        var i = 0
        while i < b.count {
            guard let sp = b[i...].firstIndex(of: 32), let nul = b[sp...].firstIndex(of: 0), nul + 21 <= b.count else { return nil }
            if String(decoding: b[(sp + 1)..<nul], as: UTF8.self) == name { return b[(nul + 1)..<(nul + 21)].map { String(format: "%02x", $0) }.joined() }
            i = nul + 21
        }
        return nil
    }
}

extension FolderStore {
    /// Versions are the tags v1, v2 and so on; each holds .v2/commit.json and .v2/assets.json.
    public func versions() -> [FolderVersion] {
        let reader = GitReader(folder: folder)
        let tags = reader.tags()
        let ids = tags.keys.filter { $0.range(of: "^v[0-9]+$", options: .regularExpression) != nil }
            .sorted { (Int($0.dropFirst()) ?? .max) < (Int($1.dropFirst()) ?? .max) }
            .suffix(200)
        let fm = FileManager.default
        func json(_ name: String, _ sha: String) -> JSON? { reader.file([".v2", name], inCommit: sha).flatMap { try? JSON.parse($0) } }
        func object(_ sha: String?) -> URL? {
            guard let sha, sha.count > 2, sha.allSatisfy(\.isHexDigit) else { return nil }
            let u = folder.appendingPathComponent(".v2/objects/\(sha.prefix(2))/\(sha.dropFirst(2))")
            return fm.fileExists(atPath: u.path) ? resolved(u, inside: folder) : nil
        }
        func inside(_ rel: String) -> URL? {
            if rel.hasPrefix("/") || rel.split(separator: "/").contains("..") { return nil }
            let u = folder.appendingPathComponent(rel)
            return fm.fileExists(atPath: u.path) ? resolved(u, inside: folder) : nil
        }
        return ids.enumerated().map { n, id -> FolderVersion in
            let commit = json("commit.json", tags[id]!) ?? .obj([]), assets = json("assets.json", tags[id]!) ?? .obj([])
            let render = commit["render"]?.string ?? "out/final.mp4"
            let newest = n == ids.count - 1
            return FolderVersion(
                id: id, message: commit["message"]?.string ?? id, savedAt: commit["saved_at"]?.string,
                video: object(assets[render]?["sha256"]?.string) ?? (newest ? inside(render) : nil),
                timeline: object(assets["out/timeline.json"]?["sha256"]?.string) ?? (newest ? inside("out/timeline.json") : nil))
        }
    }
    public func stems(_ version: String) -> [String: URL] {
        var out: [String: URL] = [:]
        for l in LAYERS {
            let u = folder.appendingPathComponent("out/stems/\(version)/\(l).m4a")
            if FileManager.default.fileExists(atPath: u.path), let r = resolved(u, inside: folder) { out[l] = r }
        }
        return out
    }
}
