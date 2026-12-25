import Foundation

/// A JSON value that keeps the order of object keys, so files shared with other tools
/// keep every field where it was.
public enum JSON: Equatable {
    case null
    case bool(Bool)
    case num(Double)
    case str(String)
    case arr([JSON])
    case obj([Pair])

    public struct Pair: Equatable {
        public var k: String
        public var v: JSON
        public init(_ k: String, _ v: JSON) { self.k = k; self.v = v }
    }

    public static func object(_ pairs: KeyValuePairs<String, JSON>) -> JSON { .obj(pairs.map { Pair($0.key, $0.value) }) }
    public static func int(_ n: Int) -> JSON { .num(Double(n)) }

    public subscript(_ key: String) -> JSON? {
        get {
            if case .obj(let p) = self { return p.first { $0.k == key }?.v }
            return nil
        }
        set {
            var p: [Pair] = []
            if case .obj(let q) = self { p = q }
            if let i = p.firstIndex(where: { $0.k == key }) {
                if let v = newValue { p[i].v = v } else { p.remove(at: i) }
            } else if let v = newValue { p.append(Pair(key, v)) }
            self = .obj(p)
        }
    }

    public var string: String? { if case .str(let s) = self { return s }; return nil }
    public var double: Double? { if case .num(let n) = self { return n }; return nil }
    public var intValue: Int? { if case .num(let n) = self, n.isFinite, abs(n) < 1e15 { return Int(n.rounded()) }; return nil }
    public var boolValue: Bool? { if case .bool(let b) = self { return b }; return nil }
    public var array: [JSON]? { if case .arr(let a) = self { return a }; return nil }
    public var pairs: [Pair]? { if case .obj(let p) = self { return p }; return nil }
    public var isNull: Bool { self == .null }
    /// JavaScript truthiness.
    public var truthy: Bool {
        switch self {
        case .null: return false
        case .bool(let b): return b
        case .num(let n): return n != 0 && !n.isNaN
        case .str(let s): return !s.isEmpty
        default: return true
        }
    }

    // MARK: writing

    public func data(pretty: Bool = true) -> Data {
        var s = ""
        write(&s, pretty ? 0 : nil)
        s += "\n"
        return Data(s.utf8)
    }

    private func write(_ s: inout String, _ depth: Int?) {
        func nl(_ d: Int?) { if let d { s += "\n" + String(repeating: "  ", count: d) } }
        switch self {
        case .null: s += "null"
        case .bool(let b): s += b ? "true" : "false"
        case .num(let n):
            if !n.isFinite { s += "null" }
            else if n == n.rounded() && abs(n) < 1e15 { s += String(Int(n)) }
            else { s += "\(n)" }
        case .str(let v): JSON.quote(v, &s)
        case .arr(let a):
            if a.isEmpty { s += "[]"; return }
            s += "["
            for (i, v) in a.enumerated() {
                if i > 0 { s += "," }
                nl(depth.map { $0 + 1 }); v.write(&s, depth.map { $0 + 1 })
            }
            nl(depth); s += "]"
        case .obj(let p):
            if p.isEmpty { s += "{}"; return }
            s += "{"
            for (i, e) in p.enumerated() {
                if i > 0 { s += "," }
                nl(depth.map { $0 + 1 }); JSON.quote(e.k, &s); s += depth == nil ? ":" : ": "
                e.v.write(&s, depth.map { $0 + 1 })
            }
            nl(depth); s += "}"
        }
    }

    private static func quote(_ v: String, _ s: inout String) {
        s += "\""
        for c in v.unicodeScalars {
            switch c {
            case "\"": s += "\\\""
            case "\\": s += "\\\\"
            case "\n": s += "\\n"
            case "\r": s += "\\r"
            case "\t": s += "\\t"
            case "\u{8}": s += "\\b"
            case "\u{c}": s += "\\f"
            default:
                if c.value < 0x20 { s += String(format: "\\u%04x", c.value) } else { s.unicodeScalars.append(c) }
            }
        }
        s += "\""
    }

    // MARK: reading

    public struct ParseError: Error { public let at: Int }

    public static func parse(_ data: Data) throws -> JSON {
        var p = Parser(b: [UInt8](data))
        p.space()
        let v = try p.value(0)
        p.space()
        if p.i != p.b.count { throw ParseError(at: p.i) }
        return v
    }

    private struct Parser {
        let b: [UInt8]
        var i = 0
        mutating func space() { while i < b.count, b[i] == 32 || b[i] == 10 || b[i] == 13 || b[i] == 9 { i += 1 } }
        mutating func eat(_ c: UInt8) throws { space(); guard i < b.count, b[i] == c else { throw ParseError(at: i) }; i += 1 }
        mutating func peek(_ c: UInt8) -> Bool { space(); if i < b.count, b[i] == c { i += 1; return true }; return false }
        mutating func word(_ w: String, _ v: JSON) throws -> JSON {
            for c in w.utf8 { guard i < b.count, b[i] == c else { throw ParseError(at: i) }; i += 1 }
            return v
        }
        mutating func value(_ depth: Int) throws -> JSON {
            space()
            guard i < b.count, depth < 200 else { throw ParseError(at: i) }
            switch b[i] {
            case UInt8(ascii: "{"):
                i += 1
                var p: [Pair] = []
                if peek(UInt8(ascii: "}")) { return .obj(p) }
                repeat {
                    space()
                    let k = try string()
                    try eat(UInt8(ascii: ":"))
                    p.append(Pair(k, try value(depth + 1)))
                } while peek(UInt8(ascii: ","))
                try eat(UInt8(ascii: "}"))
                return .obj(p)
            case UInt8(ascii: "["):
                i += 1
                var a: [JSON] = []
                if peek(UInt8(ascii: "]")) { return .arr(a) }
                repeat { a.append(try value(depth + 1)) } while peek(UInt8(ascii: ","))
                try eat(UInt8(ascii: "]"))
                return .arr(a)
            case UInt8(ascii: "\""): return .str(try string())
            case UInt8(ascii: "t"): return try word("true", .bool(true))
            case UInt8(ascii: "f"): return try word("false", .bool(false))
            case UInt8(ascii: "n"): return try word("null", .null)
            default:
                let start = i
                while i < b.count, "+-.eE0123456789".utf8.contains(b[i]) { i += 1 }
                guard let n = Double(String(decoding: b[start..<i], as: UTF8.self)) else { throw ParseError(at: start) }
                return .num(n)
            }
        }
        mutating func hex4() throws -> UInt32 {
            guard i + 4 <= b.count, let v = UInt32(String(decoding: b[i..<i + 4], as: UTF8.self), radix: 16) else { throw ParseError(at: i) }
            i += 4
            return v
        }
        mutating func string() throws -> String {
            guard i < b.count, b[i] == UInt8(ascii: "\"") else { throw ParseError(at: i) }
            i += 1
            var out: [UInt8] = []
            while i < b.count {
                let c = b[i]; i += 1
                if c == UInt8(ascii: "\"") { return String(decoding: out, as: UTF8.self) }
                if c != UInt8(ascii: "\\") { out.append(c); continue }
                guard i < b.count else { break }
                let e = b[i]; i += 1
                switch e {
                case UInt8(ascii: "n"): out.append(10)
                case UInt8(ascii: "r"): out.append(13)
                case UInt8(ascii: "t"): out.append(9)
                case UInt8(ascii: "b"): out.append(8)
                case UInt8(ascii: "f"): out.append(12)
                case UInt8(ascii: "u"):
                    var u = try hex4()
                    // A pair is joined only with a real second half; a lone half becomes U+FFFD.
                    if u >= 0xD800, u < 0xDC00, i + 6 <= b.count, b[i] == UInt8(ascii: "\\"), b[i + 1] == UInt8(ascii: "u") {
                        let back = i
                        i += 2
                        let lo = try hex4()
                        if (0xDC00...0xDFFF).contains(lo) { u = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00) } else { i = back }
                    }
                    out.append(contentsOf: String(Character(Unicode.Scalar(u) ?? "\u{FFFD}")).utf8)
                default: out.append(e)
                }
            }
            throw ParseError(at: i)
        }
    }
}
