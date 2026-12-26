// Turns the clicks made during a screen recording into slow zooms, so that small things on a large screen can be read.
import Foundation

public struct Click: Equatable, Codable { public var t: Double; public var x: Double; public var y: Double     // seconds; 0 to 1 from the top left
    public init(t: Double, x: Double, y: Double) { self.t = t; self.x = x; self.y = y } }

public struct Closeup: Equatable { public var from: Double, until: Double, x: Double, y: Double }

public enum Clicks {
    /// Clicks near each other in time share one close-up. Those far apart on the screen are left wide, since no close-up shows both.
    public static func closeups(_ clicks: [Click], length: Double) -> [Closeup] {
        var groups: [[Click]] = []
        for c in clicks.sorted(by: { $0.t < $1.t }) where c.t < length && (0...1).contains(c.x) && (0...1).contains(c.y) {
            if let last = groups.last?.last, c.t - last.t < 3.2 { groups[groups.count - 1].append(c) } else { groups.append([c]) }
        }
        return groups.compactMap { g in
            let xs = g.map(\.x), ys = g.map(\.y), from = max(0, g[0].t - 0.9), until = min(length, g[g.count - 1].t + 2)
            if xs.max()! - xs.min()! > 0.5 || ys.max()! - ys.min()! > 0.5 || until - from < 1.8 { return nil }
            return Closeup(from: from, until: until, x: (xs.max()! + xs.min()!) / 2, y: (ys.max()! + ys.min()!) / 2)
        }
    }
    /// The edits that make them: the film is cut where a close-up begins, stands and ends.
    public static func ops(_ list: [Closeup], on edit: Edit, scale: Double = 1.7) throws -> [JSON] {
        var e = edit, out: [JSON] = []
        func run(_ o: JSON) throws { e = try e.apply(o).edit; out.append(o) }
        func cut(_ f: Int) throws { if f > 0, f < e.total, !e.placed.contains(where: { $0.at == f }) { try run(.object(["op": .str("split"), "at": .int(f)])) } }
        func at(_ f: Int) -> String? { e.placed.first { $0.at == f }?.clip.id }
        let move = Int((0.7 * e.fps).rounded())
        for c in list {
            let a = Int((c.from * e.fps).rounded()), b = min(e.total, Int((c.until * e.fps).rounded()))
            if b - a < move * 2 + 2 { continue }
            for f in [a, a + move, b - move, b] { try cut(f) }
            let near = JSON.object(["scale": .num(scale), "x": .num(c.x), "y": .num(c.y)]), wide = JSON.object(["scale": .num(1), "x": .num(c.x), "y": .num(c.y)])
            guard let one = at(a), let two = at(a + move), let three = at(b - move) else { continue }
            try run(.object(["op": .str("clip"), "clip": .str(one), "zoom": wide, "zoomTo": near]))
            try run(.object(["op": .str("clip"), "clip": .str(two), "zoom": near]))
            try run(.object(["op": .str("clip"), "clip": .str(three), "zoom": near, "zoomTo": wide]))
        }
        return out
    }
}
