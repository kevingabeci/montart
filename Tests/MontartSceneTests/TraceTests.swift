import AppKit
import CoreImage
import MontartCore
@testable import MontartScene
import XCTest
import simd

/// Things that stand in for a simulation: one of each kind it can hand over.
private final class Stand: Simulation {
    var hits: [(t: Double, force: Double, body: Int)] { [] }
    var cloud: Volume?, dots: [SIMD4<Float>] = [], bodies: [Pose] = [], surface: Mesh?
    func volume(at t: Double) -> Volume? { cloud }
    func points(at t: Double) -> [SIMD4<Float>] { dots }
    func poses(at t: Double) -> [Pose] { bodies }
    func mesh(at t: Double) -> Mesh? { surface }
}

final class TraceTests: XCTestCase {
    private static let tracer = try! Tracer()
    private static let context = CIContext(options: [.workingColorSpace: Painter.space, .workingFormat: CIFormat.RGBAf, .cacheIntermediates: false])

    private struct Shot {
        let w: Int, h: Int, v: [Float]
        /// The value shown at a part of the picture, averaged over a small square.
        func at(_ x: Double, _ y: Double, _ half: Int = 2) -> SIMD4<Float> {
            var sum = SIMD4<Float>.zero, n: Float = 0
            let cx = Int(x * Double(w - 1)), cy = Int(y * Double(h - 1))
            for j in max(0, cy - half)...min(h - 1, cy + half) { for i in max(0, cx - half)...min(w - 1, cx + half) { let k = (j * w + i) * 4; sum += SIMD4(v[k], v[k + 1], v[k + 2], v[k + 3]); n += 1 } }
            return sum / n
        }
        func light(_ x: Double, _ y: Double, _ half: Int = 2) -> Float { let s = at(x, y, half).x; return s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
    }
    private func things(_ top: String = "") throws -> Things {
        try SceneFilm(script: "film({});\n\(top)\ndraw(t => {});").things
    }
    private func shot(_ scene: String, _ things: Things? = nil, _ w: Int = 64, _ h: Int = 64, pass: Int = 0, passes: Int = 1) throws -> Shot {
        let i = try Self.tracer.draw(try JSON.parse(Data(scene.utf8)), things ?? Things(folder: nil), size: CGSize(width: w, height: h), pass: pass, passes: passes)
        var v = [Float](repeating: 0, count: w * h * 4)
        v.withUnsafeMutableBytes { Self.context.render(i, toBitmap: $0.baseAddress!, rowBytes: w * 16, bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .RGBAf, colorSpace: Painter.space) }
        return Shot(w: w, h: h, v: v)
    }
    private let front = "\"camera\":{\"at\":[0,0,4],\"look\":[0,0,0],\"fov\":35},\"look\":\"plain\",\"smooth\":false"

    func testAWhiteBallInAWhiteSkyStaysWhite() throws {
        let balls = try things("mesh.sphere({ r: 1, segments: 96 });")
        func ball(_ material: String, _ samples: Int = 144) throws -> [Float] {
            let s = try shot("{\(front),\"sky\":{\"color\":\"#ffffff\",\"strength\":0.5},\"samples\":\(samples),\"bounces\":12,\"objects\":[{\"mesh\":0,\"material\":\(material)}]}", balls)
            XCTAssertEqual(s.light(0.03, 0.03), 0.5, accuracy: 0.004)
            // The middle, half way out and near the rim.
            return [s.light(0.5, 0.5, 5), s.light(0.72, 0.5, 3), s.light(0.5, 0.16, 1)].map { $0 / 0.5 }
        }
        for (name, material, within) in [
            ("rough white", "{\"color\":\"#ffffff\",\"rough\":1}", Float(0.02)), ("satin white", "{\"color\":\"#ffffff\",\"rough\":0.4}", 0.02),
            ("coated white", "{\"color\":\"#ffffff\",\"rough\":0.7,\"coat\":1}", 0.03),
            ("mirror", "{\"color\":\"#ffffff\",\"metal\":1,\"rough\":0}", 0.02), ("rough metal", "{\"color\":\"#ffffff\",\"metal\":1,\"rough\":0.6}", 0.03),
            ("roughest metal", "{\"color\":\"#ffffff\",\"metal\":1,\"rough\":1}", 0.04),
            ("glass", "{\"color\":\"#ffffff\",\"glass\":1,\"rough\":0}", 0.02), ("frosted glass", "{\"color\":\"#ffffff\",\"glass\":1,\"rough\":0.35}", 0.05),
            ("scattering white", "{\"color\":\"#ffffff\",\"sub\":1,\"subDepth\":0.4,\"ior\":1}", 0.04),
        ] {
            let got = try ball(material)
            print("SAY furnace \(name): \(got.map { String(format: "%.3f", $0) })")
            for g in got { XCTAssertEqual(g, 1, accuracy: within, name) }
        }
    }

    func testALitPlaneHasTheBrightnessWorkedOutByHand() throws {
        let albedo = Solid.linear(.str("#bcbcbc"))!.x
        func plane(_ light: String) throws -> Float {
            try shot("{\"camera\":{\"at\":[0,3,2],\"look\":[0,0,0]},\"look\":\"plain\",\"smooth\":false,\"sky\":\"#000000\",\"samples\":64,\"floor\":{\"color\":\"#bcbcbc\",\"rough\":1,\"ior\":1},\"lights\":[\(light)]}").light(0.5, 0.5)
        }
        let sun = try plane("{\"kind\":\"sun\",\"height\":60,\"turn\":0,\"strength\":1}")
        XCTAssertEqual(sun, albedo * 0.866, accuracy: albedo * 0.015)
        // Strength 1 lights a white surface at the place looked at to white, whatever lamp it is.
        let panel = try plane("{\"kind\":\"panel\",\"at\":[0,4,0],\"size\":1,\"strength\":1}")
        let ball = try plane("{\"kind\":\"ball\",\"at\":[0,3,0],\"size\":0.3,\"strength\":0.5}")
        let spot = try plane("{\"kind\":\"spot\",\"at\":[0,3,0],\"size\":50,\"strength\":1}")
        print("SAY lit plane: sun \(sun / albedo) panel \(panel / albedo) ball \(ball / albedo) spot \(spot / albedo)")
        XCTAssertEqual(panel / albedo, 1, accuracy: 0.03); XCTAssertEqual(ball / albedo, 0.5, accuracy: 0.02); XCTAssertEqual(spot / albedo, 1, accuracy: 0.03)
        // A plane under an even sky is as bright as its colour.
        let sky = try shot("{\"camera\":{\"at\":[0,3,2],\"look\":[0,0,0]},\"look\":\"plain\",\"smooth\":false,\"sky\":\"#ffffff\",\"samples\":128,\"floor\":{\"color\":\"#bcbcbc\",\"rough\":1,\"ior\":1}}").light(0.5, 0.5)
        XCTAssertEqual(sky / albedo, 1, accuracy: 0.02)
    }

    func testTheSameQuestionGetsTheSamePictureAndTheShutterAsksAnew() throws {
        let t = try things("mesh.torus({}); mesh.box({ size: 0.4 });")
        let scene = "{\"samples\":8,\"floor\":\"walnut\",\"objects\":[{\"mesh\":0,\"material\":\"gold\",\"at\":[0,0.2,0]},{\"mesh\":1,\"material\":\"glass\",\"at\":[0.7,0.2,0.4]}]}"
        let a = try shot(scene, t), b = try shot(scene, t)
        XCTAssertEqual(a.v, b.v)
        XCTAssertNotEqual(a.v, try shot(scene, t, pass: 1, passes: 2).v)
    }

    func testDenoisingBringsAFewSamplesCloseToMany() throws {
        let t = try things("mesh.sphere({ r: 0.5 });")
        let scene = { (n: Int, smooth: Bool) in "{\"samples\":\(n),\"smooth\":\(smooth),\"camera\":{\"at\":[0,1,3],\"look\":[0,0.3,0]},\"sky\":{\"studio\":true},\"floor\":{\"pattern\":{\"kind\":\"checker\",\"color\":\"#203060\",\"size\":0.4}},\"objects\":[{\"mesh\":0,\"at\":[0,0.5,0],\"material\":\"clay\"}]}" }
        let truth = try shot(scene(512, false), t, 160, 100), noisy = try shot(scene(6, false), t, 160, 100), clean = try shot(scene(6, true), t, 160, 100)
        func off(_ s: Shot) -> Float { var sum: Float = 0; for i in s.v.indices where i % 4 < 3 { sum += abs(s.v[i] - truth.v[i]) }; return sum / Float(s.v.count) }
        print("SAY denoise: error \(off(noisy)) to \(off(clean))")
        XCTAssertLessThan(off(clean), off(noisy) * 0.7)
    }

    func testClearLeavesNothingWhereNothingIsAndAShadowIsStillCaught() throws {
        let t = try things("mesh.sphere({ r: 0.5 });")
        let s = try shot("{\"clear\":true,\"samples\":64,\"floor\":\"shadow\",\"sky\":\"#404040\",\"lights\":[{\"kind\":\"sun\",\"turn\":0,\"height\":80,\"strength\":2}],\"camera\":{\"at\":[0,2,3],\"look\":[0,0.2,0]},\"objects\":[{\"mesh\":0,\"at\":[0,0.7,0]}]}", t, 96, 96)
        XCTAssertEqual(s.at(0.03, 0.03).w, 0, accuracy: 0.01)
        XCTAssertEqual(s.at(0.5, 0.33, 3).w, 1, accuracy: 0.01)
        // Under the ball the floor takes light away and nothing else.
        let under = s.at(0.5, 0.68, 2)
        XCTAssertGreaterThan(under.w, 0.3); XCTAssertLessThan(under.x, 0.05)
        XCTAssertLessThan(s.at(0.08, 0.9).w, 0.15)
        // Laid over a film, the film shows where the scene is clear, and a smaller scene stays in its box.
        let film = try SceneFilm(script: "film({ size: [160, 160], background: '#ff0000' }); const b = mesh.box({ size: 1 }); draw(t => scene3d({ x: 40, y: 40, w: 80, h: 80, clear: true, samples: 8, camera: { at: [0, 0, 3], look: [0, 0, 0] }, objects: [{ ...b, material: 'rubber' }] }));").image(at: 0)
        XCTAssertGreaterThan(pixel(film, 0.02, 0.02).r, 250); XCTAssertLessThan(pixel(film, 0.02, 0.02).g, 3)
        XCTAssertLessThan(pixel(film, 0.25, 0.25).r, 90); XCTAssertGreaterThan(pixel(film, 0.75, 0.75).r, 250)
    }

    func testTheApertureBlursWhatIsOutOfFocus() throws {
        let t = try things("mesh.box({ size: [4, 4, 0.1], bevel: 0 });")
        let scene = { (aperture: Double, focus: Double) in "{\"samples\":32,\"sky\":\"#ffffff\",\"camera\":{\"at\":[0,0,4],\"look\":[0,0,0],\"aperture\":\(aperture),\"focus\":\(focus)},\"objects\":[{\"mesh\":0,\"material\":{\"rough\":1,\"pattern\":{\"kind\":\"checker\",\"color\":\"#000000\",\"size\":0.25}}}]}" }
        func edges(_ s: Shot) -> Float { var sum: Float = 0; for i in 1..<s.w - 1 { sum += abs(s.v[(s.h / 2 * s.w + i) * 4] - s.v[(s.h / 2 * s.w + i - 1) * 4]) * abs(s.v[(s.h / 2 * s.w + i) * 4] - s.v[(s.h / 2 * s.w + i - 1) * 4]) }; return sum }
        let sharp = edges(try shot(scene(0, 4), t, 96, 96)), held = edges(try shot(scene(0.15, 3.95), t, 96, 96)), soft = edges(try shot(scene(0.15, 1.5), t, 96, 96))
        XCTAssertGreaterThan(held, sharp * 0.6); XCTAssertLessThan(soft, sharp * 0.3)
    }

    func testEverySimulationCanBeSeen() throws {
        let t = try things("mesh.sphere({ r: 0.3 }); mesh.box({ size: 0.5 });")
        let cloud = Stand(), dots = Stand(), bodies = Stand(), surface = Stand()
        let n = 16
        cloud.cloud = Volume(size: SIMD3(Int32(n), Int32(n), Int32(n)), low: SIMD3(-0.8, -0.8, -0.8), cell: 0.1, density: (0..<n * n * n).map { _ in 1 }, heat: [Float](repeating: 0, count: n * n * n))
        dots.dots = [SIMD4(0, 0, 0, 0.5)]
        bodies.bodies = [Pose(at: SIMD3(-0.7, 0, 0)), Pose(at: SIMD3(0.7, 0, 0))]
        surface.surface = t.meshes[1]
        t.sims = [cloud, dots, bodies, surface]
        func look(_ object: String) throws -> Shot { try shot("{\(front),\"sky\":\"#ffffff\",\"samples\":32,\"objects\":[\(object)]}", t) }
        let smoke = try look("{\"sim\":0,\"t\":0,\"color\":\"#404040\",\"density\":6}")
        XCTAssertLessThan(smoke.light(0.5, 0.5), 0.5); XCTAssertGreaterThan(smoke.light(0.02, 0.02), 0.95)
        XCTAssertLessThan(try look("{\"sim\":1,\"t\":0,\"material\":\"rubber\"}").light(0.5, 0.5), 0.2)
        let two = try look("{\"sim\":{\"sim\":2,\"t\":0},\"mesh\":{\"mesh\":0},\"material\":\"rubber\"}")
        XCTAssertLessThan(two.light(0.22, 0.5), 0.2); XCTAssertLessThan(two.light(0.78, 0.5), 0.2); XCTAssertGreaterThan(two.light(0.5, 0.5), 0.9)
        XCTAssertLessThan(try look("{\"sim\":3,\"t\":0,\"material\":\"rubber\"}").light(0.5, 0.5), 0.2)
        // Fire gives light of its own.
        cloud.cloud!.heat = [Float](repeating: 0.8, count: n * n * n); cloud.cloud!.density = [Float](repeating: 0.1, count: n * n * n)
        let fire = try shot("{\(front),\"sky\":\"#000000\",\"samples\":16,\"objects\":[{\"sim\":0,\"t\":0}]}", t)
        XCTAssertGreaterThan(fire.at(0.5, 0.5).x, 0.5); XCTAssertGreaterThan(fire.at(0.5, 0.5).x, fire.at(0.5, 0.5).z)
    }

    func testSkiesPicturesModelsAndFogAllDraw() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("trace-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        // A sky with one bright square, as an .hdr file, and a picture red on top and blue below.
        var hdr = Data("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 16 +X 32\n".utf8)
        for y in 0..<16 { for x in 0..<32 { hdr.append(contentsOf: x >= 15 && x < 17 && y >= 7 && y < 9 ? [200, 20, 20, 131] : [20, 20, 60, 128]) } }
        try hdr.write(to: folder.appendingPathComponent("sky.hdr"))
        let c = CGContext(data: nil, width: 4, height: 4, bitsPerComponent: 8, bytesPerRow: 0, space: Painter.space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.setFillColor(CGColor(srgbRed: 1, green: 0, blue: 0, alpha: 1)); c.fill(CGRect(x: 0, y: 2, width: 4, height: 2))
        c.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: 4, height: 2))
        try NSBitmapImageRep(cgImage: c.makeImage()!).representation(using: .png, properties: [:])!.write(to: folder.appendingPathComponent("two.png"))
        let t = try SceneFilm(script: "film({}); mesh.plane({ size: 1.6, face: 'z' }); draw(t => {});", folder: folder).things
        let sky = try shot("{\"camera\":{\"at\":[0,0,4],\"look\":[0,0,0],\"fov\":60},\"look\":\"plain\",\"sky\":{\"image\":\"sky.hdr\"},\"samples\":4}", t)
        XCTAssertGreaterThan(sky.at(0.5, 0.5).x, 0.95); XCTAssertLessThan(sky.at(0.05, 0.05).x, 0.4); XCTAssertGreaterThan(sky.at(0.05, 0.05).z, 0.4)
        let picture = try shot("{\(front),\"sky\":\"#ffffff\",\"samples\":32,\"objects\":[{\"mesh\":0,\"material\":{\"image\":\"two.png\",\"rough\":1,\"ior\":1}}]}", t)
        XCTAssertGreaterThan(picture.at(0.5, 0.3).x, 0.9); XCTAssertLessThan(picture.at(0.5, 0.3).z, 0.1); XCTAssertGreaterThan(picture.at(0.5, 0.7).z, 0.9)
        let fogged = try shot("{\(front),\"sky\":\"#000000\",\"samples\":64,\"fog\":{\"density\":0.3,\"reach\":8},\"lights\":[{\"kind\":\"ball\",\"at\":[0,1,0],\"size\":0.1,\"strength\":2}]}", t)
        XCTAssertGreaterThan(fogged.at(0.5, 0.3, 6).x, 0.05)
        let gradient = try shot("{\(front),\"sky\":{\"top\":\"#0000ff\",\"bottom\":\"#ff0000\"},\"samples\":4}", t)
        XCTAssertGreaterThan(gradient.at(0.5, 0.02).z, gradient.at(0.5, 0.98).z)
        XCTAssertThrowsError(try shot("{\"sky\":{\"image\":\"no.hdr\"}}", t))
        // A drawing that fails half way leaves nothing broken behind.
        XCTAssertThrowsError(try shot("{\"objects\":[{\"mesh\":0},{\"mesh\":0,\"material\":\"nothing\"}]}", t))
        _ = try shot("{\"samples\":1,\"objects\":[{\"mesh\":0}]}", t, 16, 16)
        XCTAssertThrowsError(try shot("{\"objects\":[{\"mesh\":9}]}", t))
        XCTAssertThrowsError(try shot("{\"objects\":[{\"mesh\":0,\"material\":\"unobtainium\"}]}", t))
        XCTAssertThrowsError(try shot("{\"lights\":[{\"kind\":\"torch\"}]}", t))
        XCTAssertThrowsError(try shot("{\"objects\":[{\"sim\":4}]}", t))
        // Nonsense numbers are held to their limits.
        _ = try shot("{\"camera\":{\"at\":[0,0,0],\"look\":[0,0,0],\"fov\":-5},\"samples\":1,\"bounces\":1e9,\"exposure\":1e9,\"objects\":[{\"mesh\":0,\"scale\":0,\"at\":[1e30,0,0],\"copies\":[{}]}],\"lights\":[{\"at\":[0,0,0],\"look\":[0,0,0],\"size\":-1}]}", t)
        for name in ["gold", "brushed-steel", "glass", "frosted-glass", "wax", "jade", "marble", "wood", "velvet", "soap-bubble", "neon", "shadow", "concrete", "leather"] {
            _ = try shot("{\"samples\":1,\"objects\":[{\"mesh\":0,\"material\":\"\(name)\"}]}", t, 16, 16)
        }
    }

    /// The pictures to look at; written only where there is a folder for them.
    func testBeautyPictures() throws {
        let out = URL(fileURLWithPath: "../out")
        guard FileManager.default.fileExists(atPath: out.path) else { return }
        for (name, script) in BEAUTY {
            let f = try SceneFilm(script: script)
            if name == "product" { _ = try f.image(at: 0) }
            let start = Date()
            let image = try f.image(at: 0)
            print("SAY \(name): \(image.width)x\(image.height) in \(String(format: "%.2f", Date().timeIntervalSince(start)))s")
            try NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.88])!.write(to: out.appendingPathComponent("\(name).jpg"))
        }
        // A column of smoke over a fire, standing in for the fluid simulation.
        let nx = 96, ny = 144, cell: Float = 0.015
        var density = [Float](repeating: 0, count: nx * ny * nx), heat = density
        for z in 0..<nx { for y in 0..<ny { for x in 0..<nx {
            let h = Float(y) / Float(ny), p = SIMD3<Float>(Float(x - nx / 2), Float(y), Float(z - nx / 2)) * cell
            let swirl = Solid.fbm(p * 5 + SIMD3(3, 1, 7), 5), fine = Solid.fbm(p * 13, 3)
            let r = simd_length(SIMD2(p.x - 0.18 * h * sin(p.y * 3.5), p.z)) / (0.13 + 0.42 * h)
            let body = max(0, 1.35 - r - (swirl - 0.35) * 2.4 - (fine - 0.5) * 0.8)
            density[x + nx * (y + ny * z)] = body * min(1, max(0, (h - 0.1) * 5)) * (1 - h * h)
            heat[x + nx * (y + ny * z)] = max(0, 1 - r * 1.1 - (swirl - 0.4) * 2) * max(0, 1 - h * 2.6) * 1.3
        } } }
        let cloud = Stand()
        cloud.cloud = Volume(size: SIMD3(Int32(nx), Int32(ny), Int32(nx)), low: SIMD3(-Float(nx) * cell / 2, 0, -Float(nx) * cell / 2), cell: cell, density: density, heat: heat)
        let t = try things("mesh.cylinder({ r: 0.42, h: 0.12, bevel: 0.03 }); mesh.torus({ r: 0.4, thick: 0.035 });")
        t.sims = [cloud]
        _ = try shot("{\"samples\":1}", t, 16, 16)
        let start = Date()
        let i = try Self.tracer.draw(try JSON.parse(Data("""
        {"camera":{"at":[0,1.1,4.2],"look":[0,0.95,0],"fov":34},"sky":{"top":"#33405c","bottom":"#141014","strength":0.9},"floor":{"color":"#2a2624","rough":0.5},
        "lights":[{"kind":"panel","at":[-3,3,1],"size":1,"strength":1.6,"color":"#bcd2ff"},{"kind":"ball","at":[0,0.35,0],"size":0.15,"strength":0.35,"color":"#ff8020"}],
        "objects":[{"mesh":0,"at":[0,0.06,0],"material":"black-metal"},{"mesh":1,"at":[0,0.13,0],"material":"copper"},{"sim":0,"t":0,"at":[0,0.1,0],"density":14,"color":"#b8b4b0","fire":1.2}]}
        """.utf8)), t, size: CGSize(width: 960, height: 540), pass: 0, passes: 1)
        let image = Self.context.createCGImage(i, from: i.extent, format: .RGBA8, colorSpace: Painter.space)!
        print("SAY plume: \(String(format: "%.2f", Date().timeIntervalSince(start)))s")
        try NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.88])!.write(to: out.appendingPathComponent("plume.jpg"))
    }
}

private let BEAUTY: [(String, String)] = [
    ("letters", """
    film({ size: [960, 540] });
    const a = mesh.text({ text: 'GOLDEN R&B 8', size: .6, weight: 900, font: 'serif', depth: .1 });
    const b = mesh.text({ text: 'Quick Bagel 40%', size: .6, weight: 700, depth: .1 });
    draw(t => scene3d({ camera: { at: [0, 0, 7], look: [0, 0, 0], fov: 30 }, sky: { studio: true },
      objects: [ { ...a, at: [0, .45, 0], material: 'gold' }, { ...b, at: [0, -.45, 0], material: 'porcelain' } ] }));
    """),
    ("product", """
    film({ size: [960, 540] });
    const body = mesh.lathe({ profile: [[0,0],[.34,0],[.36,.02],[.36,.78],[.34,.86],[.2,.94],[.14,.96],[.14,1.02],[0,1.02]] });
    const cap = mesh.cylinder({ r: .16, h: .2, bevel: .015 });
    const band = mesh.cylinder({ r: .364, h: .3, bevel: .004 });
    const jar = mesh.lathe({ profile: [[0,0],[.3,0],[.33,.03],[.33,.26],[.31,.29],[0,.29]] });
    const lid = mesh.cylinder({ r: .335, h: .1, bevel: .02 });
    const ball = mesh.sphere({ r: .14 });
    draw(t => scene3d({ camera: { at: [.5, 1.05, 3.6], look: [.05, .48, 0], fov: 28, aperture: .012 }, sky: { studio: true },
      floor: { color: '#17171a', rough: .18 },
      objects: [ { ...body, material: { like: 'car-paint', color: '#0e3b43' } }, { ...band, at: [0,.42,0], material: 'brushed-gold' }, { ...cap, at: [0,1.1,0], material: 'gold' },
                 { ...jar, at: [.72,0,.18], material: 'porcelain' }, { ...lid, at: [.72,.34,.18], material: 'brushed-gold' }, { ...ball, at: [-.6,.14,.35], material: 'chrome' } ] }));
    """),
    ("gold", """
    film({ size: [960, 540] });
    const word = mesh.text({ text: 'GOLDEN', size: 1, weight: 900, font: 'serif', depth: .24, bevel: .022, foot: true });
    const small = mesh.text({ text: 'HOUR', size: .34, weight: 800, depth: .1, spacing: .5, foot: true });
    draw(t => scene3d({ camera: { at: [-1.5, 1.35, 5.6], look: [0, .34, .2], fov: 32, aperture: .018 }, sky: { studio: true, turn: 10, strength: 1.1 },
      floor: { color: '#0b0b0d', rough: .32 },
      lights: [{ kind: 'panel', at: [2.5, 2.2, 2.5], size: [2, .5], strength: .8, color: '#ffd9a8' }, { kind: 'panel', at: [-3, 1.5, -1.5], size: [.4, 2], strength: 1.2, color: '#9fc0ff' }],
      objects: [ { ...word, material: 'gold' }, { ...small, at: [0, 0, 1.0], material: 'silver' } ] }));
    """),
    ("glass", """
    film({ size: [960, 540] });
    const wine = mesh.lathe({ profile: [[0,0],[.28,0],[.28,.015],[.05,.04],[.025,.07],[.025,.42],[.06,.46],[.22,.56],[.27,.7],[.25,.88],[.235,.88],[.255,.7],[.2,.58],[.05,.49],[0,.485]], segments: 128 });
    const tumbler = mesh.lathe({ profile: [[0,0],[.22,0],[.235,.015],[.265,.5],[.25,.5],[.222,.07],[0,.065]] });
    const orb = mesh.sphere({ r: .24, segments: 96 });
    const cube = mesh.box({ size: .3, bevel: .045, round: 5 });
    const pear = mesh.sphere({ r: .17 });
    const straw = mesh.tube({ path: [[0,0,0],[.12,.75,0]], r: .012 });
    draw(t => scene3d({ camera: { at: [0, 1.15, 2.9], look: [0, .34, 0], fov: 32, aperture: .014 },
      sky: { sun: { turn: -55, height: 34, strength: 1.7, size: 4 }, strength: .7 }, floor: { like: 'oak', pattern: { kind: 'wood', color: '#8a5f36', size: .5 } }, bounces: 8,
      objects: [ { ...wine, at: [-.42,0,0], material: 'glass' }, { ...tumbler, at: [.14,0,.22], material: 'water' }, { ...orb, at: [.66,.24,-.05], material: 'glass' },
                 { ...cube, at: [.55,.15,.55], turn: [0,32,0], material: 'emerald' }, { ...pear, at: [-.12,.17,-.45], material: { color: '#c0261c', rough: .25, coat: 1 } }, { ...straw, at: [.1,.06,.22], material: 'brushed-gold' } ] }));
    """),
    ("blob", """
    film({ size: [960, 540] });
    const goo = mesh.blob({ smooth: .3, detail: 160, parts: [
      { shape: 'ball', at: [0,.55,0], r: .5, color: '#ff5a36' }, { shape: 'ball', at: [.5,.95,.1], r: .24, color: '#ffb000' }, { shape: 'ball', at: [-.52,.32,.2], r: .26, color: '#d81e5b' },
      { shape: 'capsule', from: [-.2,.1,0], to: [.35,.1,.3], r: .14, color: '#ff5a36' }, { shape: 'ball', at: [.1,1.3,0], r: .11, color: '#ffd000' },
      { shape: 'ball', at: [.3,.6,.55], r: .2, op: 'cut', smooth: .08 } ] });
    const drop = mesh.icosphere({ r: .1, detail: 4 });
    const pot = mesh.blob({ detail: 130, parts: [{ shape: 'box', at: [0,.3,0], size: .6, r: .08 }, { shape: 'ball', at: [0,.3,0], r: .38, op: 'keep', smooth: .02 }, { shape: 'ball', at: [0,.62,0], r: .26, op: 'cut', smooth: .03 }, { shape: 'torus', at: [0,.3,0], r: .42, thick: .05, op: 'cut', smooth: .02 }] });
    draw(t => scene3d({ camera: { at: [.3, 1.2, 3.8], look: [.12, .58, 0], fov: 32, aperture: .02 }, sky: { studio: true, turn: -15 }, floor: { color: '#e9e2d8', rough: .55 },
      lights: [{ kind: 'panel', at: [-2,3,1.5], size: 1.4, strength: .9 }],
      objects: [ { ...goo, material: { like: 'glossy-plastic', color: '#ffffff', coat: 1 } }, { ...pot, at: [1.15,0,-.3], turn: [0,30,0], material: 'jade' },
                 { ...drop, at: [-.95,.1,.35], material: 'wax', color: '#ffd9a0' } ] }));
    """),
    ("focus", """
    film({ size: [960, 540] });
    const ball = mesh.sphere({ r: .2 }), ring = mesh.torus({ r: .2, thick: .075 }), block = mesh.box({ size: .34, bevel: .03 }), cone = mesh.cone({ r: .2, h: .45 }), gear = mesh.gear({ r: .24, depth: .09 }), coil = mesh.helix({ r: .16, h: .42, thick: .035 });
    const pill = mesh.capsule({ r: .13, h: .24 });
    draw(t => scene3d({ camera: { at: [-1.5, 1, 2.5], look: [.1, .2, -.25], fov: 34, aperture: .075, focus: [0, .22, 0] },
      sky: { top: '#7f9fd0', bottom: '#40342c', strength: .9 }, floor: 'marble',
      lights: [{ kind: 'panel', at: [-2.5, 2.5, 1.5], size: 1.5, strength: 1.3, color: '#fff1e0' }, { kind: 'ball', at: [1.5, 1.4, -2.2], size: .12, strength: 1.5, color: '#ffb060', seen: true }],
      objects: [ { ...ball, at: [0,.2,0], material: 'copper' }, { ...ring, at: [-.55,.075,.5], material: 'gold' }, { ...block, at: [.6,.17,-.35], turn: [0,25,0], material: { color: '#1d6fb8', rough: .2 } },
                 { ...cone, at: [1.05,.225,-.95], material: 'ceramic' }, { ...gear, at: [-.7,.045,-.45], turn: [-90,0,20], material: 'brushed-steel' }, { ...coil, at: [.35,.21,.62], material: 'silver' },
                 { ...pill, at: [-.15,.25,-1.1], material: { color: '#d8342c', rough: .3 } }, { ...ball, at: [1.3,.2,-2], material: 'rubber' }, { ...block, at: [-1.2,.17,-1.7], turn: [0,-20,0], material: 'wood' },
                 { ...ball, at: [.45,.1,-2.6], scale: .5, material: { glow: { color: '#40d0ff', strength: 3 } } }, { ...ball, at: [2.1,.12,-2.9], scale: .6, material: { glow: { color: '#ff4080', strength: 3 } } } ] }));
    """),
    ("swatches", """
    film({ size: [960, 540] });
    const ball = mesh.sphere({ r: .4, segments: 96 });
    const names = ['gold','brushed-steel','copper','hammered-gold','chrome','car-paint','porcelain','rubber', 'glass','frosted-glass','ruby','amber','soap-bubble','pearl','oil-slick','wax',
                   'jade','skin','marble','black-marble','walnut','concrete','velvet','leather', 'carbon','scratched-metal','stripes','checker','ice','neon','milk','iron'];
    draw(t => scene3d({ camera: { at: [0, 6.2, 9.5], look: [0, .1, .1], fov: 34 }, sky: { studio: true, strength: 1.15, turn: 8 }, floor: '#4a4a50',
      objects: names.map((n, i) => ({ ...ball, at: [(i % 8 - 3.5) * .95, .4, (Math.floor(i / 8) - 1.5) * 1.05], material: n })) }));
    """),
    ("land", """
    film({ size: [960, 540] });
    const land = mesh.terrain({ size: [14, 14], height: 1.5, segments: 200, grain: 4, seed: 3, ridged: true });
    const dark = mesh.icosphere({ r: .09, detail: 2, noise: { amount: .03, scale: 9 } });
    const stones = mesh.scatter({ on: land, what: dark, count: 700, size: [.3, 1.1], above: .6 });
    const flag = mesh.cloth({ size: [.9, .55], face: 'z', wave: { height: .07, count: 1.5 } });
    const pole = mesh.cylinder({ r: .02, h: 1.6, foot: true });
    draw(t => scene3d({ camera: { at: [0, 2.6, 6.4], look: [0, .9, 0], fov: 38 }, sky: { sun: { turn: 75, height: 14, strength: 2.5 }, strength: .8 }, fog: { density: .025, color: '#c8d0dc', reach: 30 },
      objects: [ { ...land, at: [0,-.9,0], material: { color: '#6b5a48', rough: .9, pattern: { kind: 'noise', color: '#46542f', size: .9 } } }, { ...stones, at: [0,-.9,0], material: 'concrete' },
                 { ...pole, at: [1.5,0,1], material: 'steel' }, { ...flag, at: [1.97,1.3,1], material: { color: '#c8321e', rough: .8 } } ] }));
    """),
]
