// The surface of a field, by marching cubes: liquid, blobs and every shape cut out of another.
import Foundation
import simd

public enum Marching {
    /// The surface where `values` cross `level`. Cells run x first, then y, then z; `size` counts the values along each side,
    /// `low` is where the first one stands and `cell` how far apart they are. Inside is where a value is above the level,
    /// as with how thick a liquid is (hand a distance field over with its sign turned and level 0).
    /// With `closed` the outside of the grid counts as empty, so the surface never has a hole at the edge.
    public static func mesh(size: SIMD3<Int32>, low: SIMD3<Float>, cell: Float, level: Float, values: [Float], closed: Bool = true) -> Mesh {
        let nx = Int(size.x), ny = Int(size.y), nz = Int(size.z)
        var out = Mesh()
        guard nx > 1, ny > 1, nz > 1, nx <= 1024, ny <= 1024, nz <= 1024, values.count >= nx * ny * nz, cell > 0, cell.isFinite, level.isFinite else { return out }
        // One empty layer round the grid closes the surface.
        let pad = closed ? 1 : 0, gx = nx + 2 * pad, gy = ny + 2 * pad, gz = nz + 2 * pad
        if gx * gy * gz > 40_000_000 { return out }
        let empty = level - max(1e-6, abs(level))
        var field = [Float](repeating: empty, count: gx * gy * gz)
        values.withUnsafeBufferPointer { v in field.withUnsafeMutableBufferPointer { f in
            for z in 0..<nz { for y in 0..<ny {
                var from = nx * (y + ny * z), to = pad + gx * (y + pad + gy * (z + pad))
                for _ in 0..<nx { let a = v[from]; f[to] = a.isFinite ? a : empty; from += 1; to += 1 }
            } }
        } }
        let start = low - SIMD3<Float>(repeating: Float(pad) * cell)
        let table = cases
        // Which point of the mesh already stands on each edge: three edges start at every corner of the grid.
        var made = [Int32](repeating: -1, count: field.count * 3)
        let step = [1, gx, gx * gy]
        field.withUnsafeBufferPointer { f in made.withUnsafeMutableBufferPointer { made in
            func slope(_ x: Int, _ y: Int, _ z: Int) -> SIMD3<Float> {
                let i = x + gx * (y + gy * z)
                return SIMD3((x + 1 < gx ? f[i + 1] : empty) - (x > 0 ? f[i - 1] : empty),
                             (y + 1 < gy ? f[i + gx] : empty) - (y > 0 ? f[i - gx] : empty),
                             (z + 1 < gz ? f[i + gx * gy] : empty) - (z > 0 ? f[i - gx * gy] : empty))
            }
            var corner = [Int](repeating: 0, count: 8)
            for c in 0..<8 { corner[c] = (c & 1) + (c >> 1 & 1) * gx + (c >> 2 & 1) * gx * gy }
            var ids = [Int32](repeating: 0, count: 12)
            for z in 0..<gz - 1 { for y in 0..<gy - 1 {
                var base = gx * (y + gy * z)
                for x in 0..<gx - 1 {
                    var mask = 0
                    if f[base] > level { mask = 1 }
                    if f[base + corner[1]] > level { mask |= 2 }
                    if f[base + corner[2]] > level { mask |= 4 }
                    if f[base + corner[3]] > level { mask |= 8 }
                    if f[base + corner[4]] > level { mask |= 16 }
                    if f[base + corner[5]] > level { mask |= 32 }
                    if f[base + corner[6]] > level { mask |= 64 }
                    if f[base + corner[7]] > level { mask |= 128 }
                    if mask != 0 && mask != 255 {
                        let t = table[mask]
                        for e in t.edges {
                            let (c, axis) = edges[Int(e)]
                            let i = base + corner[c], j = i + step[axis], key = i * 3 + axis
                            if made[key] < 0 {
                                let a = f[i], b = f[j]
                                // Never quite on a corner, so no triangle is empty.
                                let k = min(0.999, max(0.001, (level - a) / (b - a)))
                                let px = x + (c & 1), py = y + (c >> 1 & 1), pz = z + (c >> 2 & 1)
                                var at = SIMD3<Float>(Float(px), Float(py), Float(pz))
                                at[axis] += k
                                let g = slope(px, py, pz), h = slope(px + (axis == 0 ? 1 : 0), py + (axis == 1 ? 1 : 0), pz + (axis == 2 ? 1 : 0))
                                let n = -(g + (h - g) * k), l = simd_length(n)
                                made[key] = Int32(out.positions.count)
                                out.positions.append(start + at * cell)
                                out.normals.append(l > 1e-12 ? n / l : SIMD3(0, 1, 0))
                                out.uvs.append(SIMD2(at.x + at.z, at.y) * cell)
                            }
                            ids[Int(e)] = made[key]
                        }
                        for e in t.triangles { out.triangles.append(UInt32(ids[Int(e)])) }
                    }
                    base += 1
                }
            } }
        } }
        return out
    }

    /// The twelve edges of a cube: the corner each starts at and the way it runs. Corner bits are x, y, z.
    private static let edges: [(Int, Int)] = [(0, 0), (2, 0), (4, 0), (6, 0), (0, 1), (1, 1), (4, 1), (5, 1), (0, 2), (1, 2), (2, 2), (3, 2)]

    /// The 256 ways a surface can pass through a cube, worked out rather than typed in: on every face the crossings are
    /// joined so that inside corners stay apart, and the joins are chained into rings. Two cubes that share a face
    /// see the same corners, so they join it the same way and no crack can open.
    private static let cases: [(edges: [UInt8], triangles: [UInt8])] = {
        // The corners of each face, counter-clockwise seen from outside the cube.
        let faces = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]
        func edge(_ a: Int, _ b: Int) -> Int { let lo = min(a, b), axis = (a ^ b) == 1 ? 0 : (a ^ b) == 2 ? 1 : 2; return edges.firstIndex { $0.0 == lo && $0.1 == axis }! }
        return (0..<256).map { mask in
            var next = [Int: Int]()
            for f in faces {
                for k in 0..<4 where mask >> f[k] & 1 == 1 && mask >> f[(k + 3) % 4] & 1 == 0 {
                    // A run of inside corners starts here: join where it ends to where it starts.
                    var j = k
                    while mask >> f[(j + 1) % 4] & 1 == 1 { j = (j + 1) % 4 }
                    next[edge(f[j], f[(j + 1) % 4])] = edge(f[(k + 3) % 4], f[k])
                }
            }
            var used: [UInt8] = [], tris: [UInt8] = []
            while let first = next.keys.min() {
                var ring = [first], at = next.removeValue(forKey: first)!
                while at != first { ring.append(at); at = next.removeValue(forKey: at)! }
                used += ring.map { UInt8($0) }
                for i in 1..<ring.count - 1 { tris += [UInt8(ring[0]), UInt8(ring[i + 1]), UInt8(ring[i])] }
            }
            return (used, tris)
        }
    }()
}
