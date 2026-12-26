import AppKit
import CoreImage
import MontartCore
@testable import MontartScene
import simd
import XCTest

final class SimTests: XCTestCase {
    private let things = Things(folder: nil)
    private let context = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!])
    private func sim(_ kind: String, _ json: String) throws -> Simulation { try Sims.make(kind, try JSON.parse(Data(json.utf8)), things) }

    // MARK: physics

    func testADroppedBallLandsWhenPhysicsSaysAndBouncesToTheRightHeight() throws {
        let s = try sim("bodies", #"{"seconds":2,"bodies":[{"shape":"ball","r":0.1,"at":[0,1.1,0],"bounce":0.8}]}"#)
        let first = try XCTUnwrap(s.hits.first)
        XCTAssertEqual(first.t, (2 / 9.81).squareRoot(), accuracy: 1.0 / 240)
        var peak: Float = 0
        for i in 0..<120 { peak = max(peak, s.poses(at: first.t + Double(i) * 0.005)[0].at.y) }
        print("SAY ball: lands \(first.t) (0.4515), bounce gap \(peak - 0.1) (0.64), hits \(s.hits.map { ($0.t * 1000).rounded() / 1000 })")
        XCTAssertEqual(peak - 0.1, 0.64, accuracy: 0.025)
        // Every hit is a moment the ball is at the floor.
        for h in s.hits { XCTAssertEqual(s.poses(at: h.t)[0].at.y, 0.1, accuracy: 0.03, "hit at \(h.t)") }
    }
    func testMomentumIsKeptInACollision() throws {
        let s = try sim("bodies", #"{"seconds":1,"gravity":0,"floor":false,"bodies":[{"shape":"box","size":[0.3,0.3,0.3],"at":[-1,0,0],"velocity":[3,0,0],"mass":1},{"shape":"ball","r":0.2,"at":[0,0.08,0.05],"mass":3}]}"#) as! RigidSim
        let before = s.momentum(at: 0.05), after = s.momentum(at: 0.9)
        print("SAY momentum \(before) then \(after)")
        XCTAssertLessThan(simd_distance(before, after), 0.01 * simd_length(before))
        XCTAssertGreaterThan(s.poses(at: 0.9)[1].at.x, 0.1)
    }
    func testAStackOfFiveBoxesStandsStill() throws {
        let boxes = (0..<5).map { "{\"size\":[0.4,0.4,0.4],\"at\":[0,\(0.2 + Double($0) * 0.4),0]}" }.joined(separator: ",")
        let s = try sim("bodies", "{\"seconds\":3,\"bodies\":[\(boxes)]}")
        let a = s.poses(at: 0), b = s.poses(at: 3)
        let moved = zip(a, b).map { simd_distance($0.at, $1.at) }.max()!
        print("SAY stack moved \(moved) m in 3 s")
        XCTAssertLessThan(moved, 0.01)
    }
    func testAPendulumSwingsAtItsPeriod() throws {
        let q = 8.0 * Double.pi / 180
        let s = try sim("bodies", "{\"seconds\":6,\"floor\":false,\"bodies\":[{\"shape\":\"ball\",\"r\":0.05,\"at\":[\(sin(q)),\(2 - cos(q)),0]}],\"joints\":[{\"a\":0,\"at\":[0,2,0]}]}")
        var crossings: [Double] = [], last = s.poses(at: 0)[0].at.x
        for i in 1...600 { let t = Double(i) * 0.01, x = s.poses(at: t)[0].at.x; if last > 0 && x <= 0 { crossings.append(t - 0.01 * Double(x / (x - last))) }; last = x }
        let period = (crossings.last! - crossings[0]) / Double(crossings.count - 1)
        print("SAY pendulum period \(period) (2.0093), length now \(simd_distance(s.poses(at: 6)[0].at, SIMD3(0, 2, 0)))")
        XCTAssertEqual(period, 2.0093, accuracy: 0.02)
    }
    func testAHingeOnlyTurnsAboutItsAxisAndAChainHolds() throws {
        let s = try sim("bodies", #"{"seconds":2,"floor":false,"bodies":[{"size":[1,0.05,0.4],"at":[0.5,2,0]}],"joints":[{"type":"hinge","a":0,"at":[0,2,0],"axis":[0,0,1]}],"chains":[{"from":[2,2,0],"to":[3,2,0],"links":10}]}"#)
        let p = s.poses(at: 0.5)[0]
        XCTAssertEqual(p.at.z, 0, accuracy: 0.01); XCTAssertLessThan(p.at.y, 1.8)
        XCTAssertEqual(simd_distance(p.at, SIMD3(0, 2, 0)), 0.5, accuracy: 0.02)
        let q = s.poses(at: 0.6)
        for i in 2...10 { XCTAssertEqual(simd_distance(q[i].at, q[i - 1].at), 0.1, accuracy: 0.035, "link \(i)") }
    }
    func testAnyOrderGivesTheSameAnswer() throws {
        let options = #"{"seconds":3,"dominoes":[{"path":[[-1,0],[0,0.3],[1,0]],"count":12}],"bodies":[{"shape":"cylinder","r":0.15,"h":0.3,"at":[0.3,1.5,0.1],"turn":[30,0,20]}]}"#
        let a = try sim("bodies", options), b = try sim("bodies", options)
        _ = a.poses(at: 2.9)
        let back = a.poses(at: 0.7)
        XCTAssertEqual(back, b.poses(at: 0.7)); XCTAssertEqual(a.poses(at: 2.9), b.poses(at: 2.9))
        for kind in ["cloth", "rope", "soft", "grass", "particles", "flock", "web", "swarm"] {
            let x = try sim(kind, #"{"seconds":1,"count":60,"cells":12}"#), y = try sim(kind, #"{"seconds":1,"count":60,"cells":12}"#)
            _ = x.points(at: 0.9); _ = x.picture(at: 0.9, size: CGSize(width: 64, height: 36))
            XCTAssertEqual(x.points(at: 0.4), y.points(at: 0.4), kind)
            XCTAssertEqual(x.mesh(at: 0.4)?.positions, y.mesh(at: 0.4)?.positions, kind)
            if let p = x.picture(at: 0.4, size: CGSize(width: 64, height: 36)) { XCTAssertEqual(bytes(p), bytes(y.picture(at: 0.4, size: CGSize(width: 64, height: 36))!), kind) }
        }
    }
    func testClothHangsFromItsPinsWithoutStretching() throws {
        let c = try sim("cloth", #"{"seconds":2.5,"cells":24,"size":[1.6,1.2],"at":[0,2,0],"pins":"corners","wind":[0,0,3]}"#) as! ClothSim
        let start = c.points(at: 0)
        var worst: Float = 0
        for t in [0.5, 1.0, 1.7, 2.5] { worst = max(worst, c.stretch(at: t)) }
        print("SAY cloth worst stretch \(worst * 100) percent")
        XCTAssertLessThan(worst, 0.1)
        XCTAssertEqual(c.points(at: 2.5)[0], start[0])
        XCTAssertLessThan(c.points(at: 2.5).map(\.y).min()!, start.map(\.y).min()! + 0.3)
    }
    func testSmokeRisesAndKeepsItsMass() throws {
        let s = try sim("smoke", #"{"seconds":2.5,"res":32,"size":[1,2,1],"fade":0,"emitters":[{"to":0.6,"r":0.14}]}"#)
        func measure(_ t: Double) -> (mass: Float, high: Float) {
            let v = s.volume(at: t)!
            var mass: Float = 0, high: Float = 0
            for (i, d) in v.density.enumerated() { mass += d; high += d * (Float(i / Int(v.size.x) % Int(v.size.y)) + 0.5) * v.cell }
            return (mass, high / max(mass, 1e-9))
        }
        let a = measure(0.7), b = measure(2.4)
        print("SAY smoke mass \(a.mass) then \(b.mass), height \(a.high) then \(b.high)")
        XCTAssertGreaterThan(a.mass, 10); XCTAssertEqual(b.mass, a.mass, accuracy: a.mass * 0.03); XCTAssertGreaterThan(b.high, a.high + 0.2)
        _ = s.volume(at: 0.2)
        XCTAssertEqual(s.volume(at: 0.7)!.density, try sim("smoke", #"{"seconds":2.5,"res":32,"size":[1,2,1],"fade":0,"emitters":[{"to":0.6,"r":0.14}]}"#).volume(at: 0.7)!.density)
    }
    private func volume(_ m: Mesh) -> Float {
        var v: Float = 0
        for i in stride(from: 0, to: m.triangles.count, by: 3) { v += simd_dot(m.positions[Int(m.triangles[i])], simd_cross(m.positions[Int(m.triangles[i + 1])], m.positions[Int(m.triangles[i + 2])])) / 6 }
        return v
    }
    func testWaterKeepsItsVolume() throws {
        let s = try sim("water", #"{"seconds":2.5,"res":24,"size":[1.2,0.9,0.6]}"#)
        let block: Float = 0.48 * 0.648 * 0.6
        let v = [0, 0.4, 1, 2.4].map { volume(s.mesh(at: $0)!) }
        print("SAY water block \(block) m3, skin \(v), points \(s.points(at: 0).count)")
        XCTAssertEqual(v[0], block, accuracy: block * 0.15)
        for x in v { XCTAssertEqual(x, v[0], accuracy: v[0] * 0.1) }
        for p in s.points(at: 2.4) { XCTAssertTrue(abs(p.x) <= 0.66 && p.y >= -0.05 && p.y < 1) }
        XCTAssertEqual(s.mesh(at: 0.4)!.positions, try sim("water", #"{"seconds":2.5,"res":24,"size":[1.2,0.9,0.6]}"#).mesh(at: 0.4)!.positions)
    }
    func testBadValuesSaySoAndNeverCrash() throws {
        for (kind, j) in [("bodies", "{}"), ("bodies", #"{"bodies":[{"shape":"egg"}]}"#), ("bodies", #"{"joints":[{"a":5}],"bodies":[{}]}"#), ("cloth", #"{"pins":"nose"}"#),
                          ("smoke", #"{"res":128,"size":[5,5,5],"seconds":120}"#), ("reaction", #"{"look":"x"}"#), ("nothing", "{}"), ("bodies", #"{"bodies":[{"shape":{"mesh":9}}]}"#)] {
            XCTAssertThrowsError(try sim(kind, j), "\(kind) \(j)") { XCTAssertTrue($0 is EditError, "\($0)") }
        }
        let s = try sim("bodies", #"{"seconds":1e99,"bodies":[{"r":-4,"size":[0,0,0],"mass":0,"at":[1e300,1,0],"velocity":"fast"}]}"#)
        XCTAssertTrue(s.poses(at: .nan)[0].at.x.isFinite); XCTAssertTrue(s.poses(at: -5)[0].at.y.isFinite)
        _ = try sim("confetti", #"{"w":-1,"bursts":[{"count":1e12}]}"#).picture(at: 1e9, size: CGSize(width: 0, height: 0))
        _ = try sim("swarm", #"{"word":"","count":50,"seconds":0.1}"#.replacingOccurrences(of: "\"\"", with: "\"O\"")).picture(at: 3, size: CGSize(width: 40, height: 40))
    }

    // MARK: looking

    private func bytes(_ i: CIImage) -> [UInt8] {
        let w = Int(i.extent.width), h = Int(i.extent.height)
        var b = [UInt8](repeating: 0, count: w * h * 4)
        context.render(i, toBitmap: &b, rowBytes: w * 4, bounds: i.extent, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
        return b
    }
    private func save(_ name: String, _ columns: Int, _ frames: [CGImage]) {
        guard FileManager.default.fileExists(atPath: "../out"), let first = frames.first else { return }
        let w = first.width, h = first.height, rows = (frames.count + columns - 1) / columns
        let c = CGContext(data: nil, width: w * columns, height: h * rows, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.setFillColor(CGColor(gray: 0.3, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w * columns, height: h * rows))
        for (i, f) in frames.enumerated() { c.draw(f, in: CGRect(x: i % columns * w, y: (rows - 1 - i / columns) * h, width: w - 2, height: h - 2)) }
        try? NSBitmapImageRep(cgImage: c.makeImage()!).representation(using: .jpeg, properties: [.compressionFactor: 0.72])!.write(to: URL(fileURLWithPath: "../out/\(name).jpg"))
    }
    private func flat(_ kind: String, _ json: String, _ times: [Double], _ ground: (CGFloat, CGFloat, CGFloat) = (0.035, 0.04, 0.07)) throws -> [CGImage] {
        let s = try sim(kind, json), size = CGSize(width: 480, height: 270)
        return try times.map { t in
            let i = try XCTUnwrap(s.picture(at: t, size: size), kind)
            XCTAssertEqual(i.extent.size, size, kind)
            let b = bytes(i)
            var seen = 0, bad = 0
            for k in stride(from: 0, to: b.count, by: 4) { if b[k + 3] > 8 { seen += 1 }; if max(b[k], b[k + 1], b[k + 2]) > UInt8(min(255, Int(b[k + 3]) + 3)) { bad += 1 } }
            XCTAssertGreaterThan(seen, 100, "\(kind) at \(t) is empty"); XCTAssertLessThan(seen, 480 * 270 * 995 / 1000, "\(kind) has no clear ground")
            XCTAssertLessThan(bad, 500, "\(kind) is not premultiplied")
            let back = CIImage(color: CIColor(red: ground.0, green: ground.1, blue: ground.2, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)!).cropped(to: i.extent)
            return context.createCGImage(i.composited(over: back), from: i.extent)!
        }
    }
    func testFlatKindsDrawOnClearGround() throws {
        var a: [CGImage] = []
        a += try flat("confetti", #"{"seconds":4,"bursts":[{"t":0.1,"at":[960,900],"count":260}]}"#, [0.25, 0.7, 1.8])
        a += try flat("fireworks", #"{"seconds":5}"#, [1.5, 2.5, 3.3])
        a += try flat("sparks", #"{"seconds":3,"floor":980,"emitters":[{"at":[960,560],"rate":400,"spread":60}]}"#, [0.5, 1.2, 2])
        a += try flat("snow", #"{"seconds":3}"#, [0.1, 1, 2])
        a += try flat("rain", #"{"seconds":3}"#, [0.5, 1, 1.5])
        save("flat1", 3, a)
        var b: [CGImage] = []
        b += try flat("ink", #"{"seconds":6}"#, [1, 2.8, 5])
        b += try flat("reaction", #"{"seconds":8,"word":"MONTART","speed":0.5}"#, [0.1, 2, 7])
        b += try flat("reaction", ##"{"seconds":8,"look":"mitosis","speed":2,"spots":30,"colors":["#1a0b22","#c2416b","#ffe3b0"]}"##, [1, 4, 7.5].map { $0 }).map { $0 }
        b += try flat("strings", #"{"seconds":4}"#, [0.25, 0.75, 2.4])
        b += try flat("web", #"{"seconds":4}"#, [0.45, 0.8, 2.6])
        b += try flat("swarm", #"{"seconds":6,"word":"HELLO","scatter":4}"#, [0.6, 3.5, 4.4])
        save("flat2", 3, b)
    }

    /// A plain shaded view of triangles, to see that the motion reads.
    private func view(_ meshes: [Mesh], dots: [SIMD4<Float>] = [], colors: [SIMD4<Float>] = [], eye: SIMD3<Float>, look: SIMD3<Float>) -> CGImage {
        let w = 480, h = 320
        let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.setFillColor(CGColor(srgbRed: 0.09, green: 0.1, blue: 0.13, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let f = simd_normalize(look - eye), r = simd_normalize(simd_cross(f, SIMD3(0, 1, 0))), u = simd_cross(r, f), lens = Float(h) * 1.5
        func project(_ p: SIMD3<Float>) -> (CGPoint, Float) {
            let d = p - eye, z = max(0.05, simd_dot(d, f))
            return (CGPoint(x: CGFloat(Float(w) / 2 + simd_dot(d, r) / z * lens), y: CGFloat(Float(h) / 2 + simd_dot(d, u) / z * lens)), z)
        }
        // The floor as a grid.
        c.setStrokeColor(CGColor(gray: 0.35, alpha: 0.5)); c.setLineWidth(0.6)
        for i in -8...8 {
            let k = Float(i) * 0.5
            for (a, b) in [(SIMD3<Float>(k, 0, -4), SIMD3<Float>(k, 0, 4)), (SIMD3<Float>(-4, 0, k), SIMD3<Float>(4, 0, k))] { c.move(to: project(a).0); c.addLine(to: project(b).0); c.strokePath() }
        }
        var faces: [(Float, [CGPoint], CGColor)] = []
        for m in meshes {
            for i in stride(from: 0, to: m.triangles.count, by: 3) {
                let t = [Int(m.triangles[i]), Int(m.triangles[i + 1]), Int(m.triangles[i + 2])], p = t.map { project(m.positions[$0]) }
                var n = t.reduce(SIMD3<Float>.zero) { $0 + m.normals[$1] }
                n = simd_normalize(n + SIMD3(0, 1e-6, 0))
                if simd_dot(n, f) > 0 { n = -n }
                let light = 0.3 + 0.7 * max(0, simd_dot(n, simd_normalize(SIMD3(0.4, 0.8, 0.5))))
                let base = m.colors.isEmpty ? SIMD3<Float>(0.6, 0.6, 0.6) : m.colors[t[0]]
                let col = SIMD3(pow(base.x, 1 / 2.2), pow(base.y, 1 / 2.2), pow(base.z, 1 / 2.2)) * light
                faces.append(((p[0].1 + p[1].1 + p[2].1) / 3, p.map(\.0), CGColor(srgbRed: CGFloat(col.x), green: CGFloat(col.y), blue: CGFloat(col.z), alpha: 1)))
            }
        }
        for face in faces.sorted(by: { $0.0 > $1.0 }) {
            c.setFillColor(face.2); c.setStrokeColor(face.2); c.setLineWidth(0.5)
            c.addLines(between: face.1); c.closePath(); c.drawPath(using: .fillStroke)
        }
        for (i, d) in dots.enumerated() {
            let p = project(SIMD3(d.x, d.y, d.z)), rad = CGFloat(max(0.7, d.w / p.1 * lens))
            let k = colors.isEmpty ? SIMD4<Float>(0.4, 0.75, 1, 1) : colors[i]
            c.setFillColor(CGColor(srgbRed: CGFloat(pow(k.x, 1 / 2.2)), green: CGFloat(pow(k.y, 1 / 2.2)), blue: CGFloat(pow(k.z, 1 / 2.2)), alpha: CGFloat(k.w)))
            c.fillEllipse(in: CGRect(x: p.0.x - rad, y: p.0.y - rad, width: rad * 2, height: rad * 2))
        }
        return c.makeImage()!
    }
    private func shots(_ kind: String, _ json: String, _ times: [Double], _ eye: SIMD3<Float>, _ look: SIMD3<Float>) throws -> [CGImage] {
        let s = try sim(kind, json)
        return times.map { t in
            if let m = s.mesh(at: t) { return view([m], eye: eye, look: look) }
            return view([], dots: s.points(at: t), colors: (s as? ColoredSimulation)?.colors(at: t) ?? [], eye: eye, look: look)
        }
    }
    func testSolidKindsMoveAsTheyShould() throws {
        var a: [CGImage] = []
        a += try shots("bodies", #"{"seconds":4,"dominoes":[{"path":[[-1.6,-0.4],[-0.4,0.3],[0.6,-0.2],[1.6,0.3]],"count":16,"size":[0.06,0.36,0.18]}]}"#, [0.4, 1.3, 2.6, 4], SIMD3(0.4, 2.2, 3.4), SIMD3(0, 0.1, 0))
        let tower = (0..<9).map { i in "{\"size\":[0.3,0.3,0.3],\"at\":[\(Double(i % 3) * 0.31 - 0.31),\(0.15 + Double(i / 3) * 0.3),0]}" }.joined(separator: ",")
        a += try shots("bodies", "{\"seconds\":1.4,\"bodies\":[\(tower),{\"shape\":\"ball\",\"r\":0.22,\"at\":[-2.5,0.6,0],\"velocity\":[7,1,0],\"mass\":80},{\"shape\":\"cylinder\",\"r\":0.2,\"h\":0.4,\"at\":[0.9,1.5,0.4],\"turn\":[40,0,30]},{\"shape\":\"capsule\",\"r\":0.1,\"h\":0.4,\"at\":[-0.9,1.6,0.3],\"turn\":[0,0,60]}]}", [0, 0.4, 0.8, 1.35], SIMD3(0, 1.6, 4.2), SIMD3(0, 0.5, 0))
        let glass = try sim("shatter", #"{"seconds":1.4,"size":[1.4,0.9,0.06],"at":[0,0.75,0],"break":0.3,"point":[0.2,0.85,0.03],"push":[0,0,2.5],"pieces":22}"#)
        XCTAssertEqual((glass as! PiecedSimulation).pieces.count, glass.poses(at: 0).count)
        XCTAssertEqual(volume(glass.mesh(at: 0)!), 1.4 * 0.9 * 0.06, accuracy: 0.002)
        XCTAssertEqual(glass.hits.first!.t, 0.3, accuracy: 0.01)
        a += [0.2, 0.45, 0.65, 1.35].map { view([glass.mesh(at: $0)!], eye: SIMD3(1.4, 1.3, 2.6), look: SIMD3(0, 0.5, 0.2)) }
        a += try shots("bodies", #"{"seconds":2,"chains":[{"from":[-1,1.8,0],"to":[0.3,1.8,0],"links":14}],"bodies":[{"size":[0.9,0.06,0.5],"at":[0.9,1.2,0]},{"shape":"ball","r":0.15,"at":[1.2,2,0]}],"joints":[{"type":"hinge","a":0,"at":[0.9,1.2,0],"axis":[0,0,1]}]}"#, [0, 0.45, 0.75, 1.6], SIMD3(0, 1.5, 4), SIMD3(0, 1, 0))
        save("solid1", 4, a)
        var b: [CGImage] = []
        b += try shots("cloth", #"{"seconds":2,"cells":22,"pins":"corners","wind":[1,0,2.5]}"#, [0, 0.4, 0.9, 1.8], SIMD3(2, 2, 3.5), SIMD3(0, 1.6, 0))
        b += try shots("cloth", ##"{"seconds":2,"cells":22,"plane":"table","size":[1.8,1.8],"at":[0,1.5,0],"balls":[{"at":[0,0.6,0],"r":0.5}],"color":"#3f8fd0"}"##, [0.2, 0.5, 0.9, 1.9], SIMD3(1.6, 1.9, 3), SIMD3(0, 0.6, 0))
        b += try shots("soft", #"{"seconds":2,"blobs":[{"at":[-0.3,1.2,0]},{"at":[0.15,2,0],"r":0.25},{"at":[0.6,1,0.1],"r":0.2,"velocity":[-1,0,0]}]}"#, [0.3, 0.52, 0.62, 1.9], SIMD3(0.5, 1.2, 3.6), SIMD3(0, 0.6, 0))
        b += try shots("rope", #"{"seconds":2,"from":[-1,1.8,0],"to":[1,1.8,0],"length":2.8,"r":0.03,"balls":[{"at":[-2,0.8,0],"r":0.3,"keys":[[0,[0,0.7,-1.5]],[1.6,[0,0.9,1.5]]]}]}"#, [0, 0.5, 0.9, 1.6], SIMD3(1.5, 1.5, 3.5), SIMD3(0, 0.9, 0))
        b += try shots("grass", #"{"seconds":2,"count":250,"area":[2,1.2],"length":0.4}"#, [0, 0.6, 1.1, 1.7], SIMD3(0, 0.9, 2.4), SIMD3(0, 0.2, 0))
        save("solid2", 4, b)
    }
    func testLooseKindsAndFluidsRead() throws {
        var a: [CGImage] = []
        a += try shots("particles", #"{"seconds":3,"floor":0,"max":2500,"emitters":[{"at":[0,0.1,0],"rate":700,"speed":4,"spread":18,"life":1.6,"size":0.02}]}"#, [0.3, 0.8, 1.4, 2.5], SIMD3(0, 1.2, 3.6), SIMD3(0, 0.7, 0))
        a += try shots("particles", #"{"seconds":3,"max":1500,"curl":1,"gravity":0,"emitters":[{"at":[0,1,0],"rate":3000,"spread":180,"speed":1,"life":4,"to":0.5,"size":0.018}],"attract":{"word":"HI","height":1.1,"from":0.8,"at":[0,1,0]}}"#, [0.3, 0.8, 1.6, 2.8], SIMD3(0, 1, 3.4), SIMD3(0, 1, 0))
        a += try shots("flock", #"{"seconds":4,"count":160}"#, [0, 1, 2.2, 3.8], SIMD3(0, 3, 9), SIMD3(0, 2, 0))
        a += try shots("water", #"{"seconds":2.5,"res":28,"size":[1.2,0.9,0.6]}"#, [0, 0.3, 0.6, 2], SIMD3(0.6, 1.1, 2.3), SIMD3(0, 0.3, 0))
        a += try shots("water", #"{"seconds":2.5,"res":28,"size":[1,1,0.7],"pour":{"at":[-0.25,0.9,0],"velocity":[0.6,-1,0],"r":0.07,"to":1.6},"balls":[{"at":[0.1,0.18,0],"r":0.17}]}"#, [0.3, 0.6, 1.2, 2.4], SIMD3(0.4, 1.1, 2.3), SIMD3(0, 0.35, 0))
        save("loose", 4, a)
        var b: [CGImage] = []
        for (kind, json) in [("smoke", #"{"seconds":3,"res":56,"size":[1.4,2.2,1]}"#), ("fire", #"{"seconds":3,"res":56}"#)] {
            let s = try sim(kind, json)
            b += [0.4, 1, 1.8, 2.8].map { front(s.volume(at: $0)!, fire: kind == "fire") }
        }
        save("smoke", 4, b)
    }
    /// The smoke seen from the front: what is in each line of sight added up.
    private func front(_ v: Volume, fire: Bool) -> CGImage {
        let w = Int(v.size.x), h = Int(v.size.y), d = Int(v.size.z)
        var p = [UInt8](repeating: 255, count: w * h * 4)
        for y in 0..<h {
            for x in 0..<w {
                var through: Float = 1, light: Float = 0, warm = SIMD3<Float>.zero
                for z in stride(from: d - 1, through: 0, by: -1) {
                    let i = (z * h + y) * w + x, a = 1 - exp(-v.density[i] * v.cell * 14), q = v.heat[i]
                    light = light * (1 - a) + a * 0.8; through *= 1 - a
                    if fire { warm += SIMD3(1.0, 0.45, 0.12) * pow(q, 2) * v.cell * 9 + SIMD3(0.4, 0.35, 0.2) * pow(q, 5) * v.cell * 9 }
                }
                let c = SIMD3<Float>(repeating: light) + SIMD3(0.04, 0.05, 0.08) * through + warm
                let o = ((h - 1 - y) * w + x) * 4
                for k in 0..<3 { p[o + k] = UInt8(min(1, c[k]) * 255) }
            }
        }
        let small = CIImage(bitmapData: Data(p), bytesPerRow: w * 4, size: CGSize(width: w, height: h), format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!)
        let big = small.transformed(by: CGAffineTransform(scaleX: 5, y: 5))
        return context.createCGImage(big, from: big.extent)!
    }
}
