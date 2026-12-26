// What the parts of a scripted film give each other. Every part is made once, when the script is read,
// and is then only asked "how is it at this time": the same question always gets the same answer, in any order.
import CoreImage
import Foundation
import MontartCore
import simd

/// A surface of triangles. Y is up, a unit is a metre, triangles run counter-clockwise seen from outside.
public struct Mesh {
    public var positions: [SIMD3<Float>] = []
    public var normals: [SIMD3<Float>] = []
    public var uvs: [SIMD2<Float>] = []
    public var triangles: [UInt32] = []
    /// A colour for each point, linear and multiplied with the material, when there is one.
    public var colors: [SIMD3<Float>] = []
    public init() {}
    public var bounds: (low: SIMD3<Float>, high: SIMD3<Float>) {
        positions.reduce((SIMD3(repeating: .infinity), SIMD3(repeating: -.infinity))) { (simd_min($0.0, $1), simd_max($0.1, $1)) }
    }
}
public struct Pose: Equatable { public var at: SIMD3<Float>; public var turn: simd_quatf; public var scale: SIMD3<Float>
    public init(at: SIMD3<Float> = .zero, turn: simd_quatf = simd_quatf(ix: 0, iy: 0, iz: 0, r: 1), scale: SIMD3<Float> = .one) { self.at = at; self.turn = turn; self.scale = scale } }
/// Smoke and fire: how thick and how hot each cell is. Cells run x first, then y, then z.
public struct Volume { public var size: SIMD3<Int32>; public var low: SIMD3<Float>; public var cell: Float; public var density: [Float]; public var heat: [Float]
    public init(size: SIMD3<Int32>, low: SIMD3<Float>, cell: Float, density: [Float], heat: [Float]) { self.size = size; self.low = low; self.cell = cell; self.density = density; self.heat = heat } }

/// Something that moves by itself. Worked out in fixed steps from the start and kept, so any time can be asked for in any order.
public protocol Simulation: AnyObject {
    /// Bodies with a place of their own, in the order the script gave them.
    func poses(at t: Double) -> [Pose]
    /// Loose points: x, y, z and size.
    func points(at t: Double) -> [SIMD4<Float>]
    func mesh(at t: Double) -> Mesh?
    func volume(at t: Double) -> Volume?
    /// A flat simulation, as a picture that fills `size`.
    func picture(at t: Double, size: CGSize) -> CIImage?
    /// Moments something hit something: when, how hard 0 to 1, and which body.
    var hits: [(t: Double, force: Double, body: Int)] { get }
}
public extension Simulation {
    func poses(at t: Double) -> [Pose] { [] }
    func points(at t: Double) -> [SIMD4<Float>] { [] }
    func mesh(at t: Double) -> Mesh? { nil }
    func volume(at t: Double) -> Volume? { nil }
    func picture(at t: Double, size: CGSize) -> CIImage? { nil }
    var hits: [(t: Double, force: Double, body: Int)] { [] }
}

/// Everything a script made while it was read.
public final class Things {
    public internal(set) var meshes: [Mesh] = []
    public internal(set) var sims: [Simulation] = []
    /// Where the script's own files (pictures, models) are; nothing outside it can be read.
    public let folder: URL?
    /// Files the person gave, by the short names a script knows them by.
    public let names: [String: URL]
    public init(folder: URL?, names: [String: URL] = [:]) { self.folder = folder; self.names = names }
    public func file(_ name: String) throws -> URL {
        if let u = names[name], FileManager.default.fileExists(atPath: u.path) { return u }
        guard let folder, !name.isEmpty, let u = resolved(folder.appendingPathComponent(name), inside: folder), FileManager.default.fileExists(atPath: u.path) else { throw EditError("there is no file called \(name.prefix(80))" + (names.isEmpty ? "" : "; there are " + names.keys.sorted().prefix(20).joined(separator: ", "))) }
        return u
    }
}

/// One thing that was drawn, for the checks: what it is and where it stands, in pixels from the top left.
public struct Mark: Equatable {
    public var kind: String; public var text: String; public var box: CGRect; public var opacity: Double; public var size: Double
    /// True while it is on its way in or out, or marked `loose` by the script, so it may leave the picture or cross others.
    public var loose: Bool
    public init(kind: String, text: String = "", box: CGRect, opacity: Double = 1, size: Double = 0, loose: Bool = false) { self.kind = kind; self.text = text; self.box = box; self.opacity = opacity; self.size = size; self.loose = loose }
}

// Reading values a script gave, with what to use when they are missing or make no sense.
public extension JSON {
    func number(_ k: String, _ d: Double, _ r: ClosedRange<Double> = -1e9...1e9) -> Double { guard let v = self[k]?.double, v.isFinite else { return d }; return min(r.upperBound, max(r.lowerBound, v)) }
    func words(_ k: String, _ d: String = "") -> String { self[k]?.string ?? d }
    func flag(_ k: String, _ d: Bool = false) -> Bool { self[k]?.boolValue ?? d }
    func vector(_ k: String, _ d: SIMD3<Float>) -> SIMD3<Float> {
        if let n = self[k]?.double, n.isFinite { return SIMD3(repeating: Float(n)) }
        guard let a = self[k]?.array, a.count >= 3 else { return d }
        let v = a.prefix(3).map { Float($0.double ?? 0) }
        return v.allSatisfy(\.isFinite) ? SIMD3(v[0], v[1], v[2]) : d
    }
    func numbers(_ k: String) -> [Double] { (self[k]?.array ?? []).map { $0.double ?? 0 }.map { $0.isFinite ? $0 : 0 } }
}
