// Every read of a file Montart did not just write goes through here: one open, one check on that
// open file, and a bounded read.
import Foundation

public let PROJECT_FILE_LIMIT = 1 << 26

/// Opens a plain file of at most `limit` bytes. A link, a pipe, a device or a folder is refused.
private func openRegular(_ url: URL, limit: Int) throws -> (fd: Int32, size: Int) {
    let fd = url.isFileURL ? open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC) : -1
    guard fd >= 0 else { throw EditError("\(url.lastPathComponent) cannot be opened") }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size <= limit else {
        close(fd)
        throw EditError("\(url.lastPathComponent) is not a project file Montart will read")
    }
    return (fd, Int(info.st_size))
}

public func readSmall(_ url: URL, limit: Int = PROJECT_FILE_LIMIT) throws -> Data {
    let (fd, _) = try openRegular(url, limit: limit)
    defer { close(fd) }
    var out = Data(), chunk = [UInt8](repeating: 0, count: 1 << 16)
    while out.count <= limit {
        let n = chunk.withUnsafeMutableBytes { read(fd, $0.baseAddress, min($0.count, limit + 1 - out.count)) }
        if n == 0 { return out }
        if n < 0 { break }
        out.append(contentsOf: chunk[0..<n])
    }
    throw EditError("\(url.lastPathComponent) is not a project file Montart will read")
}

/// The same checks for a file too large to copy into memory.
func mapRegular(_ url: URL, limit: Int) throws -> Data {
    let (fd, size) = try openRegular(url, limit: limit)
    defer { close(fd) }
    guard size > 0, let p = mmap(nil, size, PROT_READ, MAP_PRIVATE, fd, 0), p != MAP_FAILED else {
        throw EditError("\(url.lastPathComponent) cannot be read")
    }
    return Data(bytesNoCopy: p, count: size, deallocator: .custom { q, n in munmap(q, n) })
}

/// Where `url` really leads once every link is followed, or nil when that is outside `folder`.
/// Parts that do not exist yet are kept as written.
public func resolved(_ url: URL, inside folder: URL) -> URL? {
    func real(_ path: String) -> String? {
        guard let p = realpath(path, nil) else { return nil }
        defer { free(p) }
        return String(cString: p)
    }
    var existing = url.standardizedFileURL, rest: [String] = [], info = stat()
    while lstat(existing.path, &info) != 0, existing.path != "/" {
        rest.insert(existing.lastPathComponent, at: 0)
        existing.deleteLastPathComponent()
    }
    guard let root = real(folder.path), var path = real(existing.path), path == root || path.hasPrefix(root + "/") else { return nil }
    for part in rest { path += "/" + part }
    return URL(fileURLWithPath: path)
}
