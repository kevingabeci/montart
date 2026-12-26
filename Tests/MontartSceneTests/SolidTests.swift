import CoreText
import MontartCore
@testable import MontartScene
import XCTest
import simd

final class SolidTests: XCTestCase {
    private func make(_ kind: String, _ json: String, _ things: Things = Things(folder: nil)) throws -> Mesh {
        try Solid.make(kind, try JSON.parse(Data(json.utf8)), things)
    }
    /// Every edge between two places is walked once each way, and the surface holds room inside.
    private func closed(_ m: Mesh, _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        var place: [SIMD3<Int32>: [(SIMD3<Float>, Int)]] = [:], count = 0
        let scale = max(1e-6, (m.bounds.high - m.bounds.low).max())
        let ids = m.positions.map { p -> Int in
            // Places a rounding error apart are one place.
            let q = p / scale * 1e5, k = SIMD3<Int32>(Int32(q.x.rounded(.down)), Int32(q.y.rounded(.down)), Int32(q.z.rounded(.down)))
            for x: Int32 in -1...1 { for y: Int32 in -1...1 { for z: Int32 in -1...1 { for (o, i) in place[k &+ SIMD3(x, y, z)] ?? [] where simd_distance(p, o) < scale * 3e-6 { return i } } } }
            place[k, default: []].append((p, count)); count += 1
            return count - 1
        }
        var edges: [UInt64: Int] = [:]
        for t in stride(from: 0, to: m.triangles.count, by: 3) {
            let v = (0..<3).map { ids[Int(m.triangles[t + $0])] }
            if v[0] == v[1] || v[1] == v[2] || v[2] == v[0] { continue }
            for k in 0..<3 { let a = v[k], b = v[(k + 1) % 3]; edges[UInt64(min(a, b)) << 32 | UInt64(max(a, b)), default: 0] += a < b ? 1 : -1 }
        }
        XCTAssertEqual(edges.values.filter { $0 != 0 }.count, 0, "\(name) has open or doubled edges", file: file, line: line)
        XCTAssertGreaterThan(Solid.volume(m), 0, "\(name) is inside out", file: file, line: line)
        // Normals look the same way as the triangles.
        var against = 0, all = 0
        for t in stride(from: 0, to: m.triangles.count, by: 3) {
            let v = (0..<3).map { Int(m.triangles[t + $0]) }
            let f = simd_cross(m.positions[v[1]] - m.positions[v[0]], m.positions[v[2]] - m.positions[v[0]])
            if simd_length(f) < 1e-9 * scale * scale { continue }
            all += 1
            if simd_dot(f, m.normals[v[0]] + m.normals[v[1]] + m.normals[v[2]]) <= 0 { against += 1 }
        }
        XCTAssertLessThan(Double(against), Double(all) * 0.01, "\(name): \(against) of \(all) normals point the wrong way", file: file, line: line)
    }

    func testEverySolidIsClosedAndFacesOutward() throws {
        let shapes: [(String, String)] = [
            ("box", "{}"), ("box", "{\"size\":[2,0.4,1],\"bevel\":0.1}"), ("box", "{\"bevel\":0}"), ("box", "{\"bevel\":0.5}"), ("slab", "{}"),
            ("sphere", "{}"), ("icosphere", "{\"detail\":2}"), ("icosphere", "{\"detail\":1,\"faceted\":true}"), ("capsule", "{}"),
            ("cylinder", "{}"), ("cylinder", "{\"bevel\":0}"), ("cone", "{}"), ("cone", "{\"top\":0.2}"), ("torus", "{}"),
            ("lathe", "{\"profile\":[[0,0],[0.5,0],[0.6,1],[0.55,1],[0.45,0.1],[0,0.1]]}"), ("lathe", "{\"profile\":[[0,1],[0.4,0.5],[0,0]]}"),
            ("extrude", "{\"points\":[[0,0],[2,0],[2,2],[0,2]],\"holes\":[[[0.4,0.4],[0.9,0.4],[0.9,0.9]],[[1.1,1.1],[1.6,1.1],[1.6,1.6],[1.1,1.6]]],\"bevel\":0.05}"),
            ("extrude", "{\"d\":\"M50 0L61 35H98L68 57L79 91L50 70L21 91L32 57L2 35H39Z\",\"size\":1,\"depth\":0.2}"),
            ("extrude", "{\"d\":\"M0 0h100v100h-100zM20 20h60v60h-60zM40 40h20v20h-20z\",\"bevel\":0}"),
            ("text", "{\"text\":\"ABgo4&@8\"}"), ("text", "{\"text\":\"Qe\",\"font\":\"serif\",\"bevel\":0.02}"),
            ("tube", "{\"path\":[[0,0,0],[1,0,0],[1,1,0],[1,1,1]],\"r\":0.1,\"taper\":0.3}"), ("tube", "{\"path\":[[1,0,0],[0,0,1],[-1,0,0],[0,0,-1]],\"closed\":true}"),
            ("helix", "{}"), ("gear", "{}"), ("terrain", "{\"segments\":24}"),
            ("box", "{\"bend\":90,\"size\":[2,0.2,0.4]}"), ("box", "{\"twist\":120,\"size\":[0.4,2,0.4]}"), ("cylinder", "{\"taper\":0.4}"), ("icosphere", "{\"noise\":0.1}"),
            ("join", "{\"parts\":[]}"), ("blob", "{\"detail\":40,\"parts\":[{\"shape\":\"ball\",\"r\":0.5},{\"shape\":\"ball\",\"at\":[0.55,0.2,0],\"r\":0.3},{\"shape\":\"box\",\"at\":[0,-0.3,0],\"size\":[1.2,0.2,0.6]},{\"shape\":\"cylinder\",\"r\":0.2,\"h\":2,\"op\":\"cut\",\"smooth\":0.02}]}"),
            ("blob", "{\"detail\":40,\"parts\":[{\"shape\":\"box\",\"size\":1},{\"shape\":\"ball\",\"r\":0.65,\"op\":\"keep\"},{\"shape\":\"torus\",\"r\":0.6,\"op\":\"cut\"},{\"shape\":\"capsule\",\"from\":[-1,0,0],\"to\":[1,0,0],\"r\":0.15}],\"rough\":0.02}"),
        ]
        let things = Things(folder: nil)
        things.meshes = [try make("box", "{}"), try make("sphere", "{\"segments\":16}")]
        for (kind, json) in shapes {
            var json = json
            if kind == "join" { json = "{\"parts\":[{\"mesh\":0},{\"mesh\":1,\"at\":[2,0,0],\"scale\":[-1,1,1],\"color\":\"#ff0000\"}]}" }
            closed(try make(kind, json, things), "\(kind) \(json.prefix(60))")
        }
    }

    func testSizesAreAsAsked() throws {
        let b = try make("box", "{\"size\":[2,1,4],\"bevel\":0.1,\"at\":[0,5,0]}").bounds
        XCTAssertLessThan(simd_distance(b.low, SIMD3(-1, 4.5, -2)), 1e-5); XCTAssertLessThan(simd_distance(b.high, SIMD3(1, 5.5, 2)), 1e-5)
        XCTAssertEqual(Solid.volume(try make("sphere", "{\"r\":1,\"segments\":128}")), 4.18879, accuracy: 0.01)
        XCTAssertEqual(Solid.volume(try make("cylinder", "{\"r\":1,\"h\":2,\"bevel\":0,\"segments\":256}")), 6.2832, accuracy: 0.01)
        let c = try make("cone", "{\"r\":0.5,\"h\":1,\"bevel\":0.05,\"foot\":true}").bounds
        XCTAssertEqual(c.low.y, 0, accuracy: 1e-6); XCTAssertEqual(c.high.y, 1, accuracy: 1e-4)
        // A square with a square hole, four parts of a square metre less one, a tenth deep.
        XCTAssertEqual(Solid.volume(try make("extrude", "{\"points\":[[0,0],[2,0],[2,2],[0,2]],\"holes\":[[[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5]]],\"depth\":0.1,\"bevel\":0}")), 0.3, accuracy: 1e-4)
        let bent = try make("box", "{\"size\":[3.14159,0.1,0.2],\"bend\":180,\"bevel\":0}").bounds
        XCTAssertEqual(bent.high.x - bent.low.x, 2.1, accuracy: 0.05)
        let t = try make("text", "{\"text\":\"HI\",\"size\":2}").bounds
        // The thin strokes of a heavy serif stay open: the front of an O covers its ring and not its middle.
        let o = try make("text", "{\"text\":\"GOLDEN\",\"font\":\"serif\",\"weight\":900,\"depth\":0.2}")
        var front: Float = 0, outline: Float = 0
        for k in stride(from: 0, to: o.triangles.count, by: 3) {
            let v = (0..<3).map { o.positions[Int(o.triangles[k + $0])] }
            if v.allSatisfy({ abs($0.z - 0.1) < 1e-5 }) { front += abs(simd_cross(v[1] - v[0], v[2] - v[0]).z) / 2 }
        }
        for l in Type.set("GOLDEN", .object(["size": .num(200), "font": .str("serif"), "weight": .num(900)])).letters {
            let rings = Solid.regions(Solid.flatten(CTFontCreatePathForGlyph(l.font, l.glyph, nil)!.normalized(using: .winding), steps: 8))
            for r in rings { outline += (Solid.area(r.outer) + r.holes.reduce(0) { $0 + Solid.area($1) }) / 40000 }
        }
        XCTAssertGreaterThan(front, outline * 0.75); XCTAssertLessThan(front, outline * 1.01)
        XCTAssertEqual(t.high.y - t.low.y, 1.41, accuracy: 0.1); XCTAssertEqual(t.high.x + t.low.x, 0, accuracy: 1e-4)
    }

    func testMarchingMakesTheSurfaceOfAField() {
        // A ball that runs out of the grid is closed at its edge; values are thickness, so inside is above.
        let n = 32, cell: Float = 0.1
        var v = [Float](repeating: 0, count: n * n * n)
        for z in 0..<n { for y in 0..<n { for x in 0..<n { v[x + n * (y + n * z)] = 1.2 - simd_length(SIMD3(Float(x), Float(y), Float(z)) * cell - SIMD3(1.55, 1.55, 1.55)) } } }
        let m = Marching.mesh(size: SIMD3(Int32(n), Int32(n), Int32(n)), low: .zero, cell: cell, level: 0, values: v)
        closed(m, "marched ball")
        XCTAssertEqual(Solid.volume(m), 7.238, accuracy: 0.1)
        closed(Marching.mesh(size: SIMD3(Int32(n), Int32(n), Int32(n)), low: .zero, cell: cell, level: -0.6, values: v), "cut by the grid")
        // Every kind of cube, with no order to it, still closes.
        var state: UInt32 = 7
        let chaos = (0..<8 * 8 * 8).map { _ -> Float in state = state &* 1664525 &+ 1013904223; return Float(state >> 8) / 16777216 }
        let c = Marching.mesh(size: SIMD3(8, 8, 8), low: .zero, cell: 1, level: 0.5, values: chaos)
        var edges: [UInt64: Int] = [:]
        for t in stride(from: 0, to: c.triangles.count, by: 3) { for k in 0..<3 { let a = c.triangles[t + k], b = c.triangles[t + (k + 1) % 3]; edges[UInt64(min(a, b)) << 32 | UInt64(max(a, b)), default: 0] += a < b ? 1 : -1 } }
        XCTAssertGreaterThan(edges.count, 500); XCTAssertEqual(edges.values.filter { $0 != 0 }.count, 0)
        XCTAssertTrue(Marching.mesh(size: SIMD3(1, 1, 1), low: .zero, cell: 1, level: 0, values: [1]).triangles.isEmpty)
    }

    func testModelFilesAreRead() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("solid-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let obj = "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n"
        try obj.write(to: folder.appendingPathComponent("a.obj"), atomically: true, encoding: .utf8)
        var stl = "solid t\n"
        let p = ["0 0 0", "1 0 0", "0 1 0", "0 0 1"]
        for f in [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]] { stl += "facet normal 0 0 0\nouter loop\n" + f.map { "vertex \(p[$0])\n" }.joined() + "endloop\nendfacet\n" }
        try stl.write(to: folder.appendingPathComponent("a.stl"), atomically: true, encoding: .utf8)
        var bin = Data()
        for v: Float in [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] { withUnsafeBytes(of: v.bitPattern) { bin.append(contentsOf: $0) } }
        for i: UInt16 in [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3] { withUnsafeBytes(of: i) { bin.append(contentsOf: $0) } }
        var json = """
        {"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0,"translation":[0,2,0],"scale":[2,2,2]}],
        "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],"materials":[{"pbrMetallicRoughness":{"baseColorFactor":[1,0,0,1]}}],
        "accessors":[{"bufferView":0,"componentType":5126,"count":4,"type":"VEC3"},{"bufferView":1,"componentType":5123,"count":12,"type":"SCALAR"}],
        "bufferViews":[{"buffer":0,"byteLength":48},{"buffer":0,"byteOffset":48,"byteLength":24}],"buffers":[{"byteLength":72}]}
        """
        while json.utf8.count % 4 != 0 { json += " " }
        var glb = Data("glTF".utf8)
        for w in [2, 12 + 8 + json.utf8.count + 8 + bin.count, json.utf8.count, 0x4E4F534A] { withUnsafeBytes(of: UInt32(w)) { glb.append(contentsOf: $0) } }
        glb.append(Data(json.utf8))
        for w in [bin.count, 0x004E4942] { withUnsafeBytes(of: UInt32(w)) { glb.append(contentsOf: $0) } }
        glb.append(bin)
        try glb.write(to: folder.appendingPathComponent("a.glb"))
        let things = Things(folder: folder)
        closed(try make("file", "{\"list\":[\"a.obj\"]}", things), "obj")
        closed(try make("file", "{\"name\":\"a.stl\"}", things), "stl")
        let g = try make("file", "{\"name\":\"a.glb\"}", things)
        closed(g, "glb")
        XCTAssertEqual(g.bounds.high.y, 4, accuracy: 1e-5); XCTAssertEqual(g.colors.first, SIMD3(1, 0, 0))
        XCTAssertEqual(try make("file", "{\"name\":\"a.glb\",\"fit\":1}", things).bounds.high.y, 0.5, accuracy: 1e-5)
        XCTAssertThrowsError(try make("file", "{\"name\":\"../../etc/hosts\"}", things))
    }

    func testBadValuesAreRefusedNotCrashedOn() throws {
        for (kind, json) in [("nothing", "{}"), ("lathe", "{}"), ("extrude", "{\"points\":[[1]]}"), ("extrude", "{\"d\":\"Q\"}"), ("tube", "{\"path\":[[0,0,0]]}"),
                             ("text", "{}"), ("blob", "{}"), ("join", "{\"parts\":[{\"mesh\":99}]}"), ("file", "{\"name\":\"x.obj\"}"), ("scatter", "{}")] {
            XCTAssertThrowsError(try make(kind, json), "\(kind) \(json)") { XCTAssertTrue($0 is EditError, "\($0)") }
        }
        for json in ["{\"size\":[-1,0,1e30],\"bevel\":-4,\"segments\":1e9}", "{\"size\":\"big\",\"at\":[1,2],\"turn\":\"x\",\"bend\":1e12}"] {
            for kind in ["box", "sphere", "torus", "plane", "cone", "helix", "gear"] { _ = try? make(kind, json) }
        }
        _ = try? make("extrude", "{\"points\":[[0,0],[1,1],[1,0],[0,1]],\"bevel\":1}")
    }

    func testAScriptMakesAndStrewsShapes() throws {
        let f = try SceneFilm(script: """
        const ground = mesh.terrain({ size: [4, 4], segments: 16, height: 0.3 });
        const stone = mesh.icosphere({ r: 0.05, detail: 1 });
        const many = mesh.scatter({ on: ground, what: stone, count: 40, seed: 3, size: [0.5, 1.5], colors: ['#ff0000', '#00ff00'] });
        const both = mesh.join(ground, many);
        const soft = mesh.twist({ ...mesh.box({ size: [0.3, 1, 0.3] }), angle: 90 });
        draw(t => {});
        """)
        XCTAssertEqual(f.things.meshes.count, 6)
        XCTAssertEqual(f.things.meshes[2].triangles.count, 40 * 80 * 3)
        XCTAssertEqual(f.things.meshes[3].colors.count, f.things.meshes[3].positions.count)
        XCTAssertGreaterThan(f.things.meshes[5].triangles.count, f.things.meshes[4].triangles.count)
    }
}
