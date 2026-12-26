// Draws a 3D scene by following light through it: reads what `scene3d` was given, lays it out for the
// graphics chip and gathers the samples (the tracing itself is in TraceShader.swift).
import CoreImage
import Foundation
import Metal
import MontartCore
import simd

public final class Tracer {
    typealias V = SIMD3<Float>

    // What the shader reads. Every field is four numbers wide, so both sides lay it out alike.
    struct Params {
        var eye = SIMD4<Float>(), right = SIMD4<Float>(), up = SIMD4<Float>(), forward = SIMD4<Float>()
        var size = SIMD4<UInt32>(), counts = SIMD4<UInt32>()
        var floor = SIMD4<Float>(), fog = SIMD4<Float>(), fogColor = SIMD4<Float>(), env = SIMD4<Float>()
        var backTop = SIMD4<Float>(), backBottom = SIMD4<Float>()
        var more = SIMD4<UInt32>()
    }
    struct Material {
        var color = SIMD4<Float>(0.6, 0.6, 0.6, 0), shine = SIMD4<Float>(0.5, 0, 0.05, 0), bend = SIMD4<Float>(1.5, 0.2, 0, 0)
        var glow = SIMD4<Float>(), sheen = SIMD4<Float>(), sub = SIMD4<Float>(0.05, 0, 0, 0.25), color2 = SIMD4<Float>(), bump = SIMD4<Float>(0, 0, 0.1, -1), extra = SIMD4<Float>(1, 1, 0, 0)
    }
    struct Instance {
        var r0 = SIMD4<Float>(), r1 = SIMD4<Float>(), r2 = SIMD4<Float>(), scale = SIMD4<Float>(), tint = SIMD4<Float>(1, 1, 1, 1)
        var positions: UInt64 = 0, normals: UInt64 = 0, uvs: UInt64 = 0, colors: UInt64 = 0, indices: UInt64 = 0
        var material: UInt32 = 0, flags: UInt32 = 0
    }
    struct Light { var at = SIMD4<Float>(), u = SIMD4<Float>(), v = SIMD4<Float>(), way = SIMD4<Float>(), glow = SIMD4<Float>(), pick = SIMD4<Float>() }
    struct Cloud { var low = SIMD4<Float>(), span = SIMD4<Float>(), color = SIMD4<Float>() }
    struct Finish { var size = SIMD4<UInt32>(), look = SIMD4<Float>() }

    /// The graphics chip's side of one shape.
    private final class Shape {
        let positions, normals, uvs, colors, indices: MTLBuffer
        let painted: Bool
        var tree: MTLAccelerationStructure?
        let triangles: Int
        init(_ m: Mesh, _ device: MTLDevice) throws {
            func packed(_ a: [V]) -> [Float] { var out = [Float](); out.reserveCapacity(a.count * 3); for v in a { out.append(v.x); out.append(v.y); out.append(v.z) }; return out }
            func buffer<T>(_ a: [T]) throws -> MTLBuffer {
                guard let b = a.withUnsafeBytes({ device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared) }) else { throw EditError("there is no room for that 3D shape") }
                return b
            }
            let n = m.positions.count
            positions = try buffer(packed(m.positions))
            normals = try buffer(packed(m.normals.count == n ? m.normals : [V](repeating: V(0, 1, 0), count: n)))
            uvs = try buffer(m.uvs.count == n ? m.uvs : [SIMD2<Float>](repeating: .zero, count: n))
            painted = m.colors.count == n
            colors = try buffer(painted ? packed(m.colors) : [1, 1, 1])
            indices = try buffer(m.triangles)
            triangles = m.triangles.count / 3
        }
        var buffers: [MTLResource] { [positions, normals, uvs, colors, indices] }
    }

    private struct Chip {
        let device: MTLDevice, queue: MTLCommandQueue
        let library: MTLLibrary
        let resolve, smooth, smoke, finish: MTLComputePipelineState
        let energy, glass: MTLBuffer
    }
    private static var made: Chip?
    private static let lock = NSLock()
    /// The programs are compiled once for the whole app.
    private static func chip() throws -> Chip {
        lock.lock(); defer { lock.unlock() }
        if let made { return made }
        guard let device = MTLCreateSystemDefaultDevice(), device.supportsRaytracing, let queue = device.makeCommandQueue() else { throw EditError("this Mac cannot trace rays") }
        let options = MTLCompileOptions()
        options.fastMathEnabled = true
        let library = try device.makeLibrary(source: TRACE_SHADER, options: options)
        func pipe(_ n: String) throws -> MTLComputePipelineState {
            guard let f = library.makeFunction(name: n) else { throw EditError("the tracer is incomplete") }
            return try device.makeComputePipelineState(function: f)
        }
        guard let energy = device.makeBuffer(length: 1024 * 8, options: .storageModeShared), let glass = device.makeBuffer(length: 2048 * 4, options: .storageModeShared),
              let c = queue.makeCommandBuffer(), let e = c.makeComputeCommandEncoder() else { throw EditError("this Mac cannot trace rays") }
        e.setComputePipelineState(try pipe("measureEnergy"))
        e.setBuffer(energy, offset: 0, index: 0); e.setBuffer(glass, offset: 0, index: 1)
        e.dispatchThreads(MTLSize(width: 32, height: 32, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
        e.endEncoding(); c.commit(); c.waitUntilCompleted()
        if let error = c.error { throw EditError("the graphics chip stopped: \(error.localizedDescription)") }
        let chip = Chip(device: device, queue: queue, library: library, resolve: try pipe("resolve"), smooth: try pipe("smoothOut"), smoke: try pipe("smoothSmoke"), finish: try pipe("finishPicture"), energy: energy, glass: glass)
        made = chip
        return chip
    }

    private static var programs: [Int: MTLComputePipelineState] = [:]
    /// The tracing program with just what this scene uses: cloud, fog, scattering, glass, patterns, shadow catcher.
    private static func program(_ uses: [Bool], _ chip: Chip) throws -> MTLComputePipelineState {
        lock.lock(); defer { lock.unlock() }
        let key = uses.enumerated().reduce(0) { $0 | ($1.element ? 1 << $1.offset : 0) }
        if let p = programs[key] { return p }
        let values = MTLFunctionConstantValues()
        for (i, var on) in uses.enumerated() { values.setConstantValue(&on, type: .bool, index: i) }
        let p = try chip.device.makeComputePipelineState(function: try chip.library.makeFunction(name: "traceRays", constantValues: values))
        programs[key] = p
        return p
    }

    private let chip: Chip
    private var shapes: [Int: Shape] = [:]
    private var shapesOf: ObjectIdentifier?
    private var pictures: [String: MTLTexture] = [:]
    private var skies: [String: Sky] = [:]
    private var room: (pixels: Int, sums: MTLBuffer, a: MTLBuffer, b: MTLBuffer, guides: MTLBuffer, smoke: MTLBuffer, smoke2: MTLBuffer, out: MTLBuffer)?
    private var ball: Shape?
    private lazy var blank: MTLTexture = texture(width: 1, height: 1, [0, 0, 0, 1])
    private lazy var noCloud: MTLTexture = volumeTexture(1, 1, 1, [0, 0])!

    public init() throws { chip = try Self.chip() }

    // MARK: the scene as laid out

    private struct Scene {
        var materials: [Material] = [], keys: [String: Int] = [:]
        var instances: [Instance] = [], shapes: [Shape] = [], trees: [MTLAccelerationStructureInstanceDescriptor] = []
        var used: [ObjectIdentifier: Int] = [:], unique: [Shape] = []
        var pictures: [MTLTexture] = [], pictureIndex: [String: Int] = [:]
        var clouds: [Cloud] = [], cloudTextures: [MTLTexture] = []
        var lights: [Light] = [], weights: [Float] = []
        var glassy = false
        var triangles = 0
    }

    private func shape(_ id: Int, _ things: Things) throws -> Shape? {
        guard things.meshes.indices.contains(id) else { throw EditError("that is not a shape made with mesh.*") }
        if let s = shapes[id] { return s }
        let m = things.meshes[id]
        if m.triangles.isEmpty { return nil }
        let s = try Shape(m, chip.device)
        shapes[id] = s
        return s
    }
    private func unitBall() throws -> Shape {
        if let ball { return ball }
        let s = try Shape(Solid.icosphere(1, 2), chip.device)
        ball = s
        return s
    }

    private func put(_ s: Shape, _ world: simd_float4x4, _ material: Int, _ tint: V, _ scene: inout Scene) throws {
        if scene.instances.count >= 250_000 { throw EditError("too many things in one 3D scene") }
        for c in [world.columns.0, world.columns.1, world.columns.2, world.columns.3] where !(c.x.isFinite && c.y.isFinite && c.z.isFinite) { return }
        let inverse = world.inverse.transpose
        var i = Instance()
        i.r0 = inverse.columns.0; i.r1 = inverse.columns.1; i.r2 = inverse.columns.2
        if !(i.r0.x.isFinite && i.r1.y.isFinite && i.r2.z.isFinite && i.r0.w.isFinite) { return }
        func long(_ c: SIMD4<Float>) -> Float { simd_length(V(c.x, c.y, c.z)) }
        i.scale = SIMD4(long(world.columns.0), long(world.columns.1), long(world.columns.2), 0)
        i.tint = SIMD4(tint, 1)
        i.positions = s.positions.gpuAddress; i.normals = s.normals.gpuAddress; i.uvs = s.uvs.gpuAddress; i.colors = s.colors.gpuAddress; i.indices = s.indices.gpuAddress
        i.material = UInt32(material); i.flags = s.painted ? 1 : 0
        let key = ObjectIdentifier(s)
        let at = scene.used[key] ?? { scene.used[key] = scene.unique.count; scene.unique.append(s); return scene.unique.count - 1 }()
        var d = MTLAccelerationStructureInstanceDescriptor()
        let c = world.columns
        d.transformationMatrix.columns.0 = MTLPackedFloat3Make(c.0.x, c.0.y, c.0.z)
        d.transformationMatrix.columns.1 = MTLPackedFloat3Make(c.1.x, c.1.y, c.1.z)
        d.transformationMatrix.columns.2 = MTLPackedFloat3Make(c.2.x, c.2.y, c.2.z)
        d.transformationMatrix.columns.3 = MTLPackedFloat3Make(c.3.x, c.3.y, c.3.z)
        d.accelerationStructureIndex = UInt32(at); d.mask = 0xff; d.options = .opaque
        scene.instances.append(i); scene.trees.append(d)
        scene.triangles += s.triangles
    }

    // MARK: materials

    private static let presets: JSON = (try? JSON.parse(Data(#"""
    {"gold":{"color":"#ffdb93","metal":1,"rough":0.18},"brushed-gold":{"color":"#ffdb93","metal":1,"rough":0.32,"brush":0.8},
    "rose-gold":{"color":"#f6c7b6","metal":1,"rough":0.2},"silver":{"color":"#f9f7f1","metal":1,"rough":0.12},
    "copper":{"color":"#f9c8b0","metal":1,"rough":0.22},"brass":{"color":"#f0dc9e","metal":1,"rough":0.28},"bronze":{"color":"#c99a6b","metal":1,"rough":0.35},
    "aluminium":{"color":"#f0f1f2","metal":1,"rough":0.3},"steel":{"color":"#c6c7c9","metal":1,"rough":0.22},"brushed-steel":{"color":"#cfd0d2","metal":1,"rough":0.34,"brush":0.85},
    "chrome":{"color":"#e8eaec","metal":1,"rough":0.03},"mirror":{"color":"#f4f4f4","metal":1,"rough":0},"iron":{"color":"#8e8a86","metal":1,"rough":0.48,"bump":{"kind":"noise","height":0.002,"size":0.03}},
    "titanium":{"color":"#bdb6ae","metal":1,"rough":0.35},"black-metal":{"color":"#3a3a3e","metal":1,"rough":0.3},"hammered-gold":{"color":"#ffdb93","metal":1,"rough":0.16,"bump":{"kind":"hammered","height":0.012,"size":0.09}},
    "plastic":{"color":"#d9d9d9","rough":0.4},"glossy-plastic":{"color":"#d9d9d9","rough":0.12},"rubber":{"color":"#202022","rough":0.75},"matte":{"color":"#cccccc","rough":1},
    "clay":{"color":"#c9a48c","rough":0.9},"chalk":{"color":"#ecebe6","rough":1,"bump":{"kind":"noise","height":0.002,"size":0.02}},
    "porcelain":{"color":"#f3f1ec","rough":0.35,"coat":1,"coatRough":0.03},"ceramic":{"color":"#2f6f8f","rough":0.45,"coat":1,"coatRough":0.05},
    "car-paint":{"color":"#b0101c","metal":0.6,"rough":0.35,"coat":1,"coatRough":0.02},"piano-black":{"color":"#0a0a0c","rough":0.3,"coat":1,"coatRough":0.015},
    "carbon":{"color":"#17181a","rough":0.35,"coat":0.8,"pattern":{"kind":"checker","color":"#2c2e31","size":0.02}},
    "glass":{"color":"#ffffff","glass":1,"rough":0,"ior":1.5},"frosted-glass":{"color":"#ffffff","glass":1,"rough":0.35,"ior":1.5},
    "tinted-glass":{"color":"#7fc8b8","glass":1,"rough":0,"depth":0.3},"water":{"color":"#d8f0f4","glass":1,"rough":0,"ior":1.333,"depth":1},
    "ice":{"color":"#dcf2fa","glass":1,"rough":0.14,"ior":1.31,"depth":0.5,"bump":{"kind":"noise","height":0.01,"size":0.15}},
    "diamond":{"color":"#ffffff","glass":1,"rough":0,"ior":2.42},"emerald":{"color":"#2fbf7a","glass":1,"rough":0.02,"ior":1.57,"depth":0.15},
    "ruby":{"color":"#d01f3c","glass":1,"rough":0.02,"ior":1.76,"depth":0.15},"sapphire":{"color":"#2650d8","glass":1,"rough":0.02,"ior":1.77,"depth":0.15},"amber":{"color":"#e8941c","glass":1,"rough":0.05,"ior":1.54,"depth":0.2},
    "soap-bubble":{"color":"#ffffff","glass":1,"rough":0,"ior":1.02,"film":420},"oil-slick":{"color":"#141418","rough":0.1,"film":520,"metal":0.7},
    "pearl":{"color":"#f1ece6","rough":0.25,"film":320,"coat":1,"coatRough":0.08},
    "wax":{"color":"#f0e2c4","rough":0.4,"sub":0.9,"subDepth":0.06},"skin":{"color":"#d99a7e","rough":0.48,"sub":0.6,"subDepth":0.02,"bump":{"kind":"noise","height":0.001,"size":0.012}},
    "jade":{"color":"#5fae7a","rough":0.12,"sub":0.85,"subDepth":0.05,"pattern":{"kind":"noise","color":"#2e7a52","size":0.2}},
    "milk":{"color":"#f6f4ee","rough":0.2,"sub":1,"subDepth":0.04},
    "marble":{"color":"#ece9e4","rough":0.12,"coat":0.5,"coatRough":0.03,"pattern":{"kind":"marble","color":"#6d6f74","size":0.45}},
    "black-marble":{"color":"#101114","rough":0.1,"coat":0.6,"coatRough":0.02,"pattern":{"kind":"marble","color":"#c9bfae","size":0.45}},
    "wood":{"color":"#b98553","rough":0.45,"coat":0.3,"coatRough":0.15,"pattern":{"kind":"wood","color":"#7a4a26","size":0.35}},
    "walnut":{"color":"#6b4630","rough":0.4,"coat":0.4,"coatRough":0.12,"pattern":{"kind":"wood","color":"#2f1c12","size":0.3}},
    "oak":{"color":"#c9a474","rough":0.5,"coat":0.2,"pattern":{"kind":"wood","color":"#96703f","size":0.3}},
    "concrete":{"color":"#9b9893","rough":0.85,"pattern":{"kind":"noise","color":"#7c7a76","size":0.2},"bump":{"kind":"noise","height":0.006,"size":0.04}},
    "velvet":{"color":"#4a0d1e","rough":0.9,"sheen":{"amount":0.8,"color":"#e0607e"}},"fabric":{"color":"#8c8f98","rough":0.9,"sheen":{"amount":0.4,"color":"#ffffff"},"bump":{"kind":"checker","height":0.0012,"size":0.006}},
    "leather":{"color":"#5a3220","rough":0.45,"coat":0.2,"bump":{"kind":"hammered","height":0.003,"size":0.018}},"paper":{"color":"#f2efe8","rough":0.95,"bump":{"kind":"noise","height":0.001,"size":0.008}},
    "scratched-metal":{"color":"#bfc1c4","metal":1,"rough":0.2,"pattern":{"kind":"scratches","color":"#e8e8ea","size":0.3},"bump":{"kind":"scratches","height":0.001,"size":0.3}},
    "neon":{"color":"#000000","rough":0.5,"glow":{"color":"#ff3d81","strength":5}},"lamp":{"color":"#000000","glow":{"color":"#ffe2b8","strength":8}},
    "checker":{"color":"#e8e8e8","rough":0.6,"pattern":{"kind":"checker","color":"#222222","size":0.25}},"stripes":{"color":"#f0f0f0","rough":0.5,"pattern":{"kind":"stripes","color":"#d8342c","size":0.12}},
    "dots":{"color":"#f0f0f0","rough":0.5,"pattern":{"kind":"dots","color":"#1b4dd8","size":0.15}},
    "shadow":{"shadowOnly":true}}
    """#.utf8))) ?? .object([:])

    private static let patterns = ["checker": 1, "stripes": 2, "noise": 3, "wood": 4, "marble": 5, "scratches": 6, "dots": 7]
    private static let bumps = ["noise": 1, "brushed": 2, "scratches": 3, "checker": 4, "hammered": 5, "ripples": 6]

    /// A material as the script names or describes it, over the one below it.
    private static func described(_ j: JSON?, _ depth: Int = 0) throws -> JSON {
        guard let j, !j.isNull else { return .object([:]) }
        if let name = j.string {
            if name.hasPrefix("#") { return .object(["color": .str(name), "rough": .num(0.6)]) }
            guard let p = presets[name] else { throw EditError("there is no material called \(name.prefix(40))") }
            return p
        }
        if j.array != nil { return .object(["color": j, "rough": .num(0.6)]) }
        var base: JSON = .object([:])
        if let like = j["like"], depth < 3 { base = try described(like, depth + 1) }
        for p in j.pairs ?? [] where p.k != "like" { base[p.k] = p.v }
        return base
    }

    private func material(_ j: JSON?, color: JSON?, _ things: Things, _ scene: inout Scene) throws -> Int {
        var d = try Self.described(j)
        if let color, !color.isNull { d["color"] = color }
        // A lamp or neon given a colour shines in it.
        if let own = (color?.isNull == false ? color : j?["color"]), j?["glow"] == nil, let g = d["glow"], g["color"] != nil {
            d["glow"] = .object(["color": own, "strength": .num(g.number("strength", 1))]); d["color"] = .str("#000000")
        }
        let key = String(decoding: d.data(pretty: false), as: UTF8.self)
        if let i = scene.keys[key] { return i }
        if scene.materials.count >= 1000 { throw EditError("too many materials in one 3D scene") }
        var m = Material()
        func f(_ k: String, _ v: Float, _ r: ClosedRange<Double> = 0...1) -> Float { Float(d.number(k, Double(v), r)) }
        let base = d["color"].flatMap(Solid.linear) ?? V(0.6, 0.6, 0.6)
        m.color = SIMD4(base, f("metal", 0))
        let glass = d["glass"]?.boolValue == true ? 1 : f("glass", 0)
        m.shine = SIMD4(f("rough", 0.5), f("coat", 0), f("coatRough", 0.05), glass)
        let ior = Float(d.number("bend", d.number("ior", 1.5, 1...4), 1...4))
        m.bend = SIMD4(ior, f("depth", 0.2, 0.0001...1000), f("film", 0, 0...3000), d.flag("oneSided") || d["twoSided"]?.boolValue == false ? 1 : 0)
        if let g = d["glow"], !g.isNull {
            let strength = Float(g.double.map { min(10000, max(0, $0)) } ?? g.number("strength", 1, 0...10000))
            m.glow = SIMD4((g["color"].flatMap(Solid.linear) ?? base) * strength, 0)
        }
        if let s = d["sheen"], !s.isNull {
            m.glow.w = Float(s.double.map { min(1, max(0, $0)) } ?? s.number("amount", 0.5, 0...1))
            m.sheen = SIMD4(s["color"].flatMap(Solid.linear) ?? V(1, 1, 1), 0)
        }
        m.sheen.w = f("sub", 0)
        m.sub = SIMD4(f("subDepth", 0.05, 0.0005...100), f("brush", 0), 0, 0.25)
        if let p = d["pattern"], !p.isNull {
            let name = p.string ?? p.words("kind", "noise")
            guard let kind = Self.patterns[name] else { throw EditError("there is no pattern called \(name.prefix(30))") }
            m.sub.z = Float(kind); m.sub.w = Float(p.number("size", d.number("size", 0.25, 0.0001...1000), 0.0001...1000))
            let second = p["color"].flatMap(Solid.linear) ?? d["color2"].flatMap(Solid.linear) ?? base * 0.25
            m.color2 = SIMD4(second, Float(p.number("strength", 1, 0...1)))
        }
        if let b = d["bump"], !b.isNull {
            let name = b.string ?? b.words("kind", "noise")
            guard let kind = Self.bumps[name] else { throw EditError("there is no bump called \(name.prefix(30))") }
            let size = Float(b.number("size", 0.1, 0.0001...1000))
            m.bump = SIMD4(Float(kind), Float(b.number("height", Double(size) * 0.05, -10...10)), size, -1)
        }
        if let name = d["image"]?.string {
            if scene.pictureIndex[name] == nil {
                if scene.pictures.count >= 16 { throw EditError("one 3D scene takes up to 16 different pictures") }
                scene.pictureIndex[name] = scene.pictures.count
                scene.pictures.append(try picture(name, things))
            }
            m.bump.w = Float(scene.pictureIndex[name]!)
            if d["color"] == nil { m.color = SIMD4(1, 1, 1, m.color.w) }
            let r = d.numbers("repeat"), k = d["repeat"]?.double
            m.extra = SIMD4(Float(r.first ?? k ?? 1), Float(r.count > 1 ? r[1] : r.first ?? k ?? 1), 0, 0)
        }
        m.extra.z = d.flag("shadowOnly") ? 1 : 0
        if glass > 0 { scene.glassy = true }
        scene.materials.append(m); scene.keys[key] = scene.materials.count - 1
        return scene.materials.count - 1
    }

    // MARK: pictures and skies

    private func texture(width: Int, height: Int, _ pixels: [Float]) -> MTLTexture {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba32Float, width: width, height: height, mipmapped: false)
        d.usage = .shaderRead
        let t = chip.device.makeTexture(descriptor: d)!
        pixels.withUnsafeBytes { t.replace(region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0, withBytes: $0.baseAddress!, bytesPerRow: width * 16) }
        return t
    }
    private func volumeTexture(_ w: Int, _ h: Int, _ d: Int, _ pixels: [Float]) -> MTLTexture? {
        let desc = MTLTextureDescriptor()
        desc.textureType = .type3D; desc.pixelFormat = .rg32Float; desc.width = w; desc.height = h; desc.depth = d; desc.usage = .shaderRead
        guard let t = chip.device.makeTexture(descriptor: desc) else { return nil }
        pixels.withUnsafeBytes { t.replace(region: MTLRegionMake3D(0, 0, 0, w, h, d), mipmapLevel: 0, slice: 0, withBytes: $0.baseAddress!, bytesPerRow: w * 8, bytesPerImage: w * h * 8) }
        return t
    }
    /// A picture file as linear numbers, brought to at most `most` wide. Rows run from the top.
    private func pixels(_ name: String, _ things: Things, most: Int) throws -> (w: Int, h: Int, data: [Float]) {
        let url = try things.file(name)
        let bad = EditError("\(name.prefix(80)) is not a picture")
        if url.pathExtension.lowercased() == "hdr" {
            guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size < 200_000_000, let p = Self.radiance(try Data(contentsOf: url)) else { throw bad }
            return Self.smaller(p, most)
        }
        guard var i = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]), i.extent.width >= 1, i.extent.width < 100_000, i.extent.height < 100_000 else { throw bad }
        let k = min(1, Double(most) / max(i.extent.width, i.extent.height))
        if k < 1 { i = i.transformed(by: CGAffineTransform(scaleX: k, y: k), highQualityDownsample: true) }
        i = i.transformed(by: CGAffineTransform(translationX: -i.extent.minX, y: -i.extent.minY))
        let w = max(1, Int(i.extent.width)), h = max(1, Int(i.extent.height))
        var data = [Float](repeating: 0, count: w * h * 4)
        let linear = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!
        let context = CIContext(options: [.workingColorSpace: linear, .workingFormat: CIFormat.RGBAf, .cacheIntermediates: false])
        data.withUnsafeMutableBytes { context.render(i, toBitmap: $0.baseAddress!, rowBytes: w * 16, bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .RGBAf, colorSpace: linear) }
        return (w, h, data.map { $0.isFinite ? min(1e5, max(0, $0)) : 0 })
    }
    private func picture(_ name: String, _ things: Things) throws -> MTLTexture {
        if let t = pictures[name] { return t }
        let p = try pixels(name, things, most: 4096)
        let t = texture(width: p.w, height: p.h, p.data)
        pictures[name] = t
        return t
    }
    /// The Radiance .hdr format: a line or two of words, then each row packed with a shared power of two.
    static func radiance(_ d: Data) -> (w: Int, h: Int, data: [Float])? {
        let b = [UInt8](d)
        var at = 0
        func line() -> String? {
            guard at < b.count, let end = b[at...].firstIndex(of: 10), end - at < 1000 else { return nil }
            defer { at = end + 1 }
            return String(decoding: b[at..<end], as: UTF8.self)
        }
        guard line()?.hasPrefix("#?") == true else { return nil }
        for _ in 0..<100 { guard let l = line() else { return nil }; if l.isEmpty { break } }
        guard let f = line()?.split(separator: " "), f.count == 4, f[0] == "-Y", f[2] == "+X", let h = Int(f[1]), let w = Int(f[3]), (1...16384).contains(w), (1...8192).contains(h) else { return nil }
        var out = [Float](repeating: 0, count: w * h * 4)
        var row = [UInt8](repeating: 0, count: w * 4)
        for y in 0..<h {
            if at + 4 <= b.count, b[at] == 2, b[at + 1] == 2, b[at + 2] < 128, w >= 8 {
                at += 4
                for c in 0..<4 {
                    var x = 0
                    while x < w {
                        guard at < b.count else { return nil }
                        var n = Int(b[at]); at += 1
                        if n > 128 { n -= 128; guard at < b.count, x + n <= w else { return nil }; for _ in 0..<n { row[x * 4 + c] = b[at]; x += 1 }; at += 1 }
                        else { guard n > 0, at + n <= b.count, x + n <= w else { return nil }; for _ in 0..<n { row[x * 4 + c] = b[at]; x += 1; at += 1 } }
                    }
                }
            } else {
                guard at + w * 4 <= b.count else { return nil }
                for i in 0..<w * 4 { row[i] = b[at + i] }
                at += w * 4
            }
            for x in 0..<w {
                let e = row[x * 4 + 3], k: Float = e == 0 ? 0 : pow(2, Float(Int(e) - 136))
                for c in 0..<3 { out[(y * w + x) * 4 + c] = min(1e5, Float(row[x * 4 + c]) * k) }
                out[(y * w + x) * 4 + 3] = 1
            }
        }
        return (w, h, out)
    }
    private static func smaller(_ p: (w: Int, h: Int, data: [Float]), _ most: Int) -> (w: Int, h: Int, data: [Float]) {
        let k = (p.w + most - 1) / most
        if k <= 1 { return p }
        let w = max(1, p.w / k), h = max(1, p.h / k)
        var out = [Float](repeating: 0, count: w * h * 4)
        for y in 0..<h { for x in 0..<w { for j in 0..<k { for i in 0..<k { for c in 0..<4 {
            out[(y * w + x) * 4 + c] += p.data[(min(p.h - 1, y * k + j) * p.w + min(p.w - 1, x * k + i)) * 4 + c] / Float(k * k)
        } } } } }
        return (w, h, out)
    }

    /// The sky all round as a picture, with the tables that find its bright parts.
    private struct Sky { let map: MTLTexture, marginal: MTLBuffer, conditional: MTLBuffer, w: Int, h: Int, weight: Float }

    private static func direction(_ turn: Double, _ height: Double) -> V {
        let a = Float(turn * .pi / 180), e = Float(height * .pi / 180)
        return V(sin(a) * cos(e), sin(e), cos(a) * cos(e))
    }

    private func sky(_ j: JSON, _ things: Things) throws -> Sky {
        let key = String(decoding: j.data(pretty: false), as: UTF8.self)
        if let s = skies[key] { return s }
        var w = 512, h = 256
        var data: [Float]
        let strength = Float(j.number("strength", 1, 0...1000))
        /// Every direction of the map, coloured by a rule.
        func paint(_ f: (V) -> V) -> [Float] {
            var out = [Float](repeating: 1, count: w * h * 4)
            var sines = [SIMD2<Float>](repeating: .zero, count: w)
            for x in 0..<w { let a = (Float(x) + 0.5) / Float(w) * 2 * .pi - .pi; sines[x] = SIMD2(sin(a), -cos(a)) }
            for y in 0..<h {
                let e = (Float(y) + 0.5) / Float(h) * .pi, s = sin(e), c = cos(e)
                for x in 0..<w {
                    let v = f(V(s * sines[x].x, c, s * sines[x].y)), i = (y * w + x) * 4
                    out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z
                }
            }
            return out
        }
        func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let k = min(1, max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k) }
        if let name = j["image"]?.string {
            var p = try pixels(name, things, most: 1024)
            let turn = j.number("turn", 0, -36000...36000) / 360
            let shift = ((Int((turn * Double(p.w)).rounded()) % p.w) + p.w) % p.w
            if shift != 0 || strength != 1 {
                let old = p.data
                for y in 0..<p.h { for x in 0..<p.w { for c in 0..<3 { p.data[(y * p.w + x) * 4 + c] = old[(y * p.w + (x + shift) % p.w) * 4 + c] * strength } } }
            }
            w = p.w; h = p.h; data = p.data
        } else if j.flag("studio") {
            let turn = j.number("turn", 0, -36000...36000)
            // The lamps of a studio as soft-edged shapes on a dim room: where each is, how wide and tall, how bright.
            let boxes: [(V, Float, Float, V)] = [
                (Self.direction(turn - 48, 38), 30, 22, V(5.2, 5.0, 4.8)), (Self.direction(turn + 142, 18), 7, 42, V(3.6, 3.9, 4.4)),
                (Self.direction(turn + 68, 8), 22, 30, V(0.75, 0.78, 0.85)), (Self.direction(turn + 5, 84), 34, 34, V(1.5, 1.5, 1.5)),
                (Self.direction(turn - 122, 12), 5, 36, V(2.2, 2.0, 1.8)),
            ]
            let axes = boxes.map { b -> (V, V, V) in let r = simd_normalize(simd_cross(abs(b.0.y) > 0.99 ? V(0, 0, 1) : V(0, 1, 0), b.0)); return (b.0, r, simd_cross(b.0, r)) }
            data = paint { d in
                var c = simd_mix(V(0.055, 0.052, 0.05), V(0.17, 0.175, 0.19), V(repeating: smooth(-0.35, 0.5, d.y)))
                for (i, b) in boxes.enumerated() {
                    let (n, r, u) = axes[i], z = simd_dot(d, n)
                    if z <= 0.1 { continue }
                    let x = atan(simd_dot(d, r) / z) * 180 / .pi, y = atan(simd_dot(d, u) / z) * 180 / .pi
                    let k = (1 - smooth(b.1 * 0.7, b.1, abs(x))) * (1 - smooth(b.2 * 0.7, b.2, abs(y)))
                    // A lamp is brightest in its middle.
                    c += b.3 * k * (1 - 0.35 * min(1, (x * x) / (b.1 * b.1) + (y * y) / (b.2 * b.2)))
                }
                return c * strength
            }
        } else if j["sun"] != nil || j["top"] != nil || j["bottom"] != nil {
            let low = j["sun"].map { Float(min(1, max(0, $0.number("height", 35, -10...90) / 30))) } ?? 1
            let top = j["top"].flatMap(Solid.linear) ?? simd_mix(V(0.09, 0.11, 0.25), V(0.14, 0.3, 0.68), V(repeating: low))
            let bottom = j["bottom"].flatMap(Solid.linear) ?? V(0.14, 0.12, 0.1) * (0.3 + 0.7 * low)
            let horizon = j["sun"] != nil ? simd_mix(V(0.75, 0.34, 0.16), V(0.62, 0.7, 0.82), V(repeating: low)) : (top + bottom) / 2
            data = paint { d in
                let c = d.y >= 0 ? simd_mix(horizon, top, V(repeating: pow(d.y, 0.55))) : simd_mix(horizon, bottom, V(repeating: smooth(0, 0.25, -d.y)))
                return c * strength
            }
        } else {
            let c = (j.string != nil || j.array != nil ? Solid.linear(j) : j["color"].flatMap(Solid.linear)) ?? .zero
            w = 16; h = 8
            data = paint { _ in c * strength }
        }
        // The chance of each part of the map follows its light.
        var marginal = [Float](repeating: 0, count: h + 1), conditional = [Float](repeating: 0, count: h * (w + 1))
        var total: Float = 0, mean: Float = 0, area: Float = 0
        data.withUnsafeBufferPointer { d in conditional.withUnsafeMutableBufferPointer { c in
            for y in 0..<h {
                let s = sin((Float(y) + 0.5) / Float(h) * .pi)
                var sum: Float = 0
                for x in 0..<w {
                    let i = (y * w + x) * 4
                    let l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
                    mean += l * s; area += s
                    sum += (l * s + 1e-7)
                    c[y * (w + 1) + x + 1] = sum
                }
                for x in 1...w { c[y * (w + 1) + x] /= sum }
                c[y * (w + 1) + w] = 1
                total += sum
                marginal[y + 1] = total
            }
        } }
        for y in 1...h { marginal[y] /= total }
        marginal[h] = 1
        let s = Sky(map: texture(width: w, height: h, data),
                    marginal: chip.device.makeBuffer(bytes: marginal, length: marginal.count * 4, options: .storageModeShared)!,
                    conditional: chip.device.makeBuffer(bytes: conditional, length: conditional.count * 4, options: .storageModeShared)!,
                    w: w, h: h, weight: mean / max(1e-9, area))
        if skies.count > 8 { skies = [:] }
        skies[key] = s
        return s
    }

    // MARK: lights

    private func light(_ j: JSON, look: V, _ scene: inout Scene) throws {
        if scene.lights.count >= 32 { throw EditError("one 3D scene takes up to 32 lights") }
        let kind = j.words("kind", "panel")
        let strength = Float(j.number("strength", 1, 0...100000))
        var color = j["color"].flatMap(Solid.linear) ?? V(1, 1, 1)
        let limit = V(repeating: 1e5)
        let target = simd_clamp(j.vector("look", look), -limit, limit)
        var at = simd_clamp(j.vector("at", V(-2, 3, 2)), -limit, limit)
        var l = Light()
        if simd_distance(at, target) < 1e-4 { at = target + V(0, 1, 0) }
        let way = simd_normalize(target - at), d2 = simd_length_squared(target - at)
        var radiance: Float = 0
        switch kind {
        case "sun":
            let toSun = j["turn"] != nil || j["height"] != nil ? Self.direction(j.number("turn", -40, -36000...36000), j.number("height", 45, -90...90)) : -way
            let half = Float(j.number("size", 1.5, 0.05...90)) * .pi / 360, c = cos(half)
            l.way = SIMD4(toSun, j.flag("seen", true) ? 1 : 0)
            l.at.w = 2
            radiance = strength / (2 * max(1e-7, 1 - c))
            l.glow = SIMD4(color * radiance, c)
        case "ball", "spot":
            let r = Float(j.number(kind == "spot" ? "radius" : "size", kind == "spot" ? 0.05 : 0.2, 0.001...1000))
            l.at = SIMD4(at, kind == "ball" ? 1 : 3)
            l.u.w = r
            l.way = SIMD4(way, j.flag("seen") ? 1 : 0)
            radiance = strength * d2 / (r * r)
            l.glow = SIMD4(color * radiance, 0)
            let outer = Float(j.number("size", 40, 1...170)) * .pi / 360, soft = Float(j.number("soft", 0.3, 0...1))
            l.pick.z = cos(outer * (1 - soft * 0.9) * 0.999); l.pick.w = cos(outer)
        case "panel":
            let s = j.numbers("size")
            let w = Float(min(1000, max(0.001, s.first ?? j.number("size", 1)))), h = Float(min(1000, max(0.001, s.count > 1 ? s[1] : Double(w))))
            let right = simd_normalize(simd_cross(way, abs(way.y) > 0.999 ? V(0, 0, 1) : V(0, 1, 0))), up = simd_cross(right, way)
            let roll = Float(j.number("roll", 0, -360...360)) * .pi / 180
            l.at = SIMD4(at, 0)
            l.u = SIMD4((right * cos(roll) + up * sin(roll)) * w / 2, 0)
            l.v = SIMD4((up * cos(roll) - right * sin(roll)) * h / 2, 0)
            l.way = SIMD4(way, j.flag("seen") ? 1 : 0)
            radiance = strength * (.pi * d2 + w * h) / (w * h)
            l.glow = SIMD4(color * radiance, 0)
        default: throw EditError("there is no light called \(kind.prefix(30)): panel, ball, sun or spot")
        }
        if strength <= 0 { return }
        color *= strength
        scene.lights.append(l)
        scene.weights.append(max(0.001, 0.2126 * color.x + 0.7152 * color.y + 0.0722 * color.z))
    }

    // MARK: things

    private func place(_ a: JSON) -> simd_float4x4 {
        let limit = V(repeating: 1e5)
        var scale = simd_clamp(a.vector("scale", .one), -limit, limit)
        for i in 0..<3 where abs(scale[i]) < 1e-5 { scale[i] = 1e-5 }
        return Solid.transform(simd_clamp(a.vector("at", .zero), -limit, limit), Solid.turning(a), scale)
    }
    private static func reference(_ j: JSON, _ key: String) -> Int? {
        var v = j[key]
        for _ in 0..<3 { if let w = v?[key] { v = w } else { break } }
        return v?.intValue
    }

    private func object(_ given: JSON, _ parent: simd_float4x4, _ inherited: JSON?, _ things: Things, _ scene: inout Scene, _ depth: Int) throws {
        if depth > 8 { return }
        var o = given
        // `{ sim: thing.at(t) }` means the same as `thing.at(t)`.
        if let s = o["sim"], s.pairs != nil { o["sim"] = s["sim"]; if o["t"] == nil { o["t"] = s["t"] } }
        let world = parent * place(o)
        let skin = o["material"] ?? inherited
        let tint: JSON? = o["color"]
        func use(_ m: JSON?, _ color: JSON?) throws -> Int { try material(m, color: color, things, &scene) }
        if o["sim"] != nil {
            guard let id = o["sim"]?.intValue, things.sims.indices.contains(id) else { throw EditError("no such simulation") }
            try simulated(things.sims[id], o, world, skin, things, &scene)
        } else if let scatter = o["scatter"], scatter.pairs != nil, let id = Self.reference(o, "mesh") {
            // Many copies of one shape strewn over another.
            guard let on = scatter["on"], let s = try shape(id, things) else { throw EditError("scatter needs on: a shape to strew over") }
            let m = try use(skin, tint)
            let colors = (scatter["colors"]?.array ?? []).compactMap(Solid.linear)
            for spot in Solid.strewn(scatter, on: try Solid.mesh(on, things)) {
                let c = colors.isEmpty ? V.one : colors[Int(Solid.hash(Int32(spot.index), 9, 9) * Float(colors.count)) % colors.count]
                try put(s, world * Solid.transform(spot.at, spot.turn, V(repeating: spot.scale)), m, c, &scene)
            }
        } else if let id = Self.reference(o, "mesh"), let s = try shape(id, things) {
            if let copies = o["copies"]?.array {
                if copies.count > 100_000 { throw EditError("up to 100,000 copies of one object") }
                let m = try use(skin, tint)
                for c in copies { try put(s, world * place(c), c["color"] != nil || c["material"] != nil ? try use(c["material"] ?? skin, c["color"] ?? tint) : m, .one, &scene) }
            } else { try put(s, world, try use(skin, tint), .one, &scene) }
        }
        for child in (o["objects"]?.array ?? []).prefix(100_000) { try object(child, world, skin, things, &scene, depth + 1) }
    }

    private func simulated(_ sim: Simulation, _ o: JSON, _ world: simd_float4x4, _ skin: JSON?, _ things: Things, _ scene: inout Scene) throws {
        let t = o.number("t", 0, -1e6...1e6)
        let color = o["color"]
        // Bodies: body i gets pose i.
        let list = o["meshes"]?.array ?? o["mesh"].map { [$0] } ?? []
        if !list.isEmpty {
            let ids = try list.map { j -> Int in
                var v = j
                for _ in 0..<3 { if let w = v["mesh"] { v = w } else { break } }
                guard let i = v.intValue else { throw EditError("a simulation's mesh is a shape made with mesh.*") }
                return i
            }
            let skins = o["materials"]?.array ?? [], colors = o["colors"]?.array ?? []
            for (i, p) in sim.poses(at: t).prefix(100_000).enumerated() {
                guard let s = try shape(ids[i % ids.count], things) else { continue }
                let m = try material(skins.isEmpty ? skin : skins[i % skins.count], color: colors.isEmpty ? color : colors[i % colors.count], things, &scene)
                try put(s, world * Solid.transform(p.at, p.turn, p.scale), m, .one, &scene)
            }
        }
        // One picture of it: the shapes given for its bodies, or else its own surface, or else its points.
        let surface = list.isEmpty ? sim.mesh(at: t) : nil
        if let m = surface, !m.triangles.isEmpty {
            if m.triangles.count / 3 > 2_000_000 || !m.triangles.allSatisfy({ $0 < m.positions.count }) { throw EditError("that simulated surface cannot be drawn") }
            let s = try Shape(m, chip.device)
            try put(s, world, try material(skin, color: color, things, &scene), .one, &scene)
        }
        let points = list.isEmpty && surface == nil ? sim.points(at: t) : []
        if !points.isEmpty {
            // Sparks and the like bring colours of their own, unless told otherwise.
            let own = skin == nil && (color == nil || color!.isNull) && o["colors"] == nil ? (sim as? ColoredSimulation)?.colors(at: t) ?? [] : []
            let s = try unitBall(), m = try material(own.isEmpty ? skin : .object(["color": .str("#000000"), "glow": .object(["color": .str("#ffffff"), "strength": .num(o.number("glow", 2, 0...1000))])]), color: own.isEmpty ? color : nil, things, &scene)
            let grow = Float(o.number("size", 1, 0...1000))
            let tints = (o["colors"]?.array ?? []).compactMap(Solid.linear)
            for (i, p) in points.prefix(200_000).enumerated() where p.w * grow > 0 && p.x.isFinite && p.y.isFinite && p.z.isFinite {
                let r = p.w * grow
                try put(s, world * simd_float4x4(SIMD4(r, 0, 0, 0), SIMD4(0, r, 0, 0), SIMD4(0, 0, r, 0), SIMD4(p.x, p.y, p.z, 1)), m, i < own.count ? V(own[i].x, own[i].y, own[i].z) * own[i].w : tints.isEmpty ? .one : tints[i % tints.count], &scene)
            }
        }
        if let v = sim.volume(at: t) {
            if scene.clouds.count >= 4 { throw EditError("one 3D scene takes up to 4 clouds") }
            let w = Int(v.size.x), h = Int(v.size.y), d = Int(v.size.z)
            guard w > 0, h > 0, d > 0, w <= 512, h <= 512, d <= 512, w * h * d <= 16_000_000, v.density.count >= w * h * d, v.cell > 0, v.cell.isFinite else { throw EditError("that cloud cannot be drawn") }
            var data = [Float](repeating: 0, count: w * h * d * 2)
            let hot = v.heat.count >= w * h * d
            data.withUnsafeMutableBufferPointer { out in for i in 0..<w * h * d {
                let a = v.density[i], b = hot ? v.heat[i] : 0
                out[i * 2] = a.isFinite && a > 0 ? a : 0; out[i * 2 + 1] = b.isFinite && b > 0 ? min(b, 4) : 0
            } }
            guard let tex = volumeTexture(w, h, d, data) else { throw EditError("there is no room for that cloud") }
            // A cloud keeps upright: it is moved and sized, not turned.
            let grow = simd_length(V(world.columns.0.x, world.columns.0.y, world.columns.0.z))
            let low = world * SIMD4(v.low, 1)
            var c = Cloud()
            c.low = SIMD4(low.x, low.y, low.z, Float(o.number("density", 10, 0...10000)) / max(1e-4, grow))
            c.span = SIMD4(V(Float(w), Float(h), Float(d)) * v.cell * grow, v.cell * grow)
            c.color = SIMD4(color.flatMap(Solid.linear) ?? V(0.8, 0.8, 0.8), Float(o.number("fire", (sim as? SmokeSim)?.burns == false ? 0 : 1, 0...1000)))
            scene.clouds.append(c); scene.cloudTextures.append(tex)
        }
    }

    // MARK: drawing

    /// `scene` is what the script gave `scene3d`. `pass` counts the moments of the shutter, so each takes other samples; the painter averages them.
    public func draw(_ json: JSON, _ things: Things, size: CGSize, pass: Int, passes: Int) throws -> CIImage {
        let width = max(2, min(8192, Int(size.width.rounded()))), height = max(2, min(8192, Int(size.height.rounded())))
        if width * height > 9_000_000 { throw EditError("a 3D picture can be up to 4K large") }
        // Shapes belong to one film.
        if shapesOf != ObjectIdentifier(things) { shapes = [:]; pictures = [:]; skies = [:]; shapesOf = ObjectIdentifier(things) }
        var scene = Scene()

        // The camera.
        let cam = json["camera"] ?? .object([:])
        let limit = V(repeating: 1e5)
        let eye = simd_clamp(cam.vector("at", V(0, 1.2, 4)), -limit, limit)
        var target = simd_clamp(cam.vector("look", V(0, 0.4, 0)), -limit, limit)
        if simd_distance(eye, target) < 1e-4 { target = eye - V(0, 0, 1) }
        let forward = simd_normalize(target - eye)
        var right = simd_cross(forward, V(0, 1, 0))
        right = simd_length(right) < 1e-4 ? V(1, 0, 0) : simd_normalize(right)
        var up = simd_cross(right, forward)
        let roll = Float(cam.number("roll", 0, -3600...3600)) * .pi / 180
        (right, up) = (right * cos(roll) - up * sin(roll), up * cos(roll) + right * sin(roll))
        let flat = cam["flat"]?.double.map { Float(min(1e5, max(1e-3, $0.isFinite ? $0 : 1))) }
        let half = flat.map { $0 / 2 } ?? tan(Float(cam.number("fov", 35, 1...170)) * .pi / 360)
        var focus = Float(cam.number("focus", Double(simd_distance(eye, target)), 0.001...100000))
        if cam["focus"]?.array != nil { focus = max(0.001, simd_dot(cam.vector("focus", target) - eye, forward)) }
        var p = Params()
        p.eye = SIMD4(eye, half)
        p.right = SIMD4(right, flat == nil ? Float(cam.number("aperture", 0, 0...100)) : 0)
        p.up = SIMD4(up, focus)
        p.forward = SIMD4(forward, flat == nil ? 0 : 1)

        // Sky and lights.
        var skyJSON = json["sky"] ?? .object(["studio": .bool(true)])
        if skyJSON.isNull { skyJSON = .str("#000000") }
        let sky = try sky(skyJSON, things)
        for l in (json["lights"]?.array ?? []) { try light(l, look: target, &scene) }
        if let s = skyJSON["sun"] {
            let low = Float(min(1, max(0, s.number("height", 35, -10...90) / 30)))
            var sun = JSON.object(["kind": .str("sun"), "turn": .num(s.number("turn", -40, -36000...36000)), "height": .num(s.number("height", 35, -10...90)), "strength": .num(s.number("strength", 2, 0...1000)), "size": .num(s.number("size", 1.2, 0.05...90))])
            let c = simd_mix(V(1, 0.55, 0.25), V(1, 0.93, 0.82), V(repeating: low))
            sun["color"] = s["color"] ?? .arr([c.x, c.y, c.z].map { .num(Double(pow($0, 1 / 2.2))) })
            try light(sun, look: target, &scene)
        }
        // What the camera sees behind the things.
        var seen = skyJSON["seen"]
        if seen == nil, skyJSON.flag("studio") { seen = .object(["top": .str("#303036"), "bottom": .str("#101013")]) }
        if let seen, !seen.isNull {
            let top = Solid.linear(seen) ?? seen["top"].flatMap(Solid.linear) ?? .zero
            p.backTop = SIMD4(top, 1); p.backBottom = SIMD4(Solid.linear(seen) ?? seen["bottom"].flatMap(Solid.linear) ?? top, 0)
        }

        // Things.
        for o in (json["objects"]?.array ?? []).prefix(100_000) { try object(o, matrix_identity_float4x4, nil, things, &scene, 0) }
        var flags: UInt32 = json.flag("clear") ? 1 : 0
        if let f = json["floor"], !f.isNull, f.boolValue != false {
            let options = f.pairs != nil ? f : .object([:])
            var look = options
            look["y"] = nil; look["reach"] = nil
            let m = try material(f.pairs != nil ? (look.pairs?.isEmpty == true ? nil : look) : f, color: nil, things, &scene)
            flags |= 2
            p.floor = SIMD4(Float(options.number("y", 0, -1e5...1e5)), Float(options.number("reach", Double(max(12, simd_distance(eye, target) * 8)), 0.1...1e6)), Float(m), 0)
        }
        if scene.glassy { flags |= 4 }
        if let fog = json["fog"], !fog.isNull {
            p.fog = SIMD4(Float(fog.double.map { min(100, max(0, $0)) } ?? fog.number("density", 0.05, 0...100)), Float(fog.number("reach", 60, 0.1...10000)), 0, 0)
            p.fogColor = SIMD4(fog["color"].flatMap(Solid.linear) ?? V(0.8, 0.82, 0.85), 0)
        }
        // Nothing at all still needs something to point a tree at.
        if scene.instances.isEmpty {
            let far = simd_float4x4(SIMD4(1e-3, 0, 0, 0), SIMD4(0, 1e-3, 0, 0), SIMD4(0, 0, 1e-3, 0), SIMD4(0, -1e7, 0, 1))
            try put(try unitBall(), far, try material(nil, color: nil, things, &scene), .one, &scene)
        }
        if scene.materials.isEmpty { _ = try material(nil, color: nil, things, &scene) }
        if scene.triangles > 300_000_000 { throw EditError("that 3D scene is too heavy") }

        // How often each light is asked.
        let skyWeight = sky.weight
        var total = skyWeight + scene.weights.reduce(0, +)
        var shares = [skyWeight] + scene.weights
        if total > 0 {
            let least = 0.15 * total / Float(shares.count)
            shares = shares.enumerated().map { $0.offset == 0 && skyWeight <= 0 ? 0 : max($0.element, least) }
            total = shares.reduce(0, +)
        }
        var running = total > 0 ? shares[0] / total : 0
        p.env = SIMD4(running, Float(sky.w), Float(sky.h), 1)
        for i in scene.lights.indices {
            let share = shares[i + 1] / total
            running += share
            scene.lights[i].pick.x = share; scene.lights[i].pick.y = running
        }

        // Sampling.
        let samples = Int(json.number("samples", 64, 1...4096))
        let each = max(1, (samples + max(1, passes) - 1) / max(1, passes))
        let bounces = UInt32(json.number("bounces", 6, 0...32))
        p.size = SIMD4(UInt32(width), UInt32(height), UInt32(pass * each), 0)
        p.counts = SIMD4(UInt32(truncatingIfNeeded: Int(json.number("seed", 1, -1e9...1e9))), UInt32(scene.lights.count), bounces, flags)
        p.more = SIMD4(UInt32(scene.clouds.count), 0, 0, 0)

        var finish = Finish()
        let look = json.words("look", "film")
        if look != "film" && look != "plain" { throw EditError("look is 'film' or 'plain'") }
        finish.size = SIMD4(UInt32(width), UInt32(height), UInt32(each), (flags & 1) | (look == "film" ? 2 : 0))
        finish.look = SIMD4(pow(2, Float(json.number("exposure", 0, -20...20))), 2 * half / Float(height) / (flat == nil ? 1 : max(1e-3, simd_distance(eye, target))), 0, 0)

        return try render(&p, finish, scene, sky, width: width, height: height, samples: each, smooth: json.flag("smooth", true))
    }

    private func render(_ p: inout Params, _ finish: Finish, _ scene: Scene, _ sky: Sky, width: Int, height: Int, samples: Int, smooth: Bool) throws -> CIImage {
        let device = chip.device, pixels = width * height
        let stopped = { (e: Error) in EditError("the graphics chip stopped: \(e.localizedDescription)") }
        func buffer(_ n: Int, _ options: MTLResourceOptions = .storageModePrivate) throws -> MTLBuffer {
            guard let b = device.makeBuffer(length: max(16, n), options: options) else { throw EditError("there is no room for the picture") }
            return b
        }
        if room?.pixels != pixels { room = (pixels, try buffer(pixels * 112), try buffer(pixels * 16), try buffer(pixels * 16), try buffer(pixels * 48), try buffer(pixels * 16), try buffer(pixels * 16), try buffer(pixels * 8, .storageModeShared)) }
        let (_, sums, a, b, guides, smokeA, smokeB, out) = room!

        // Trees of boxes that find what a ray hits: one for each new shape, one over all of them.
        var builds: [(MTLAccelerationStructure, MTLAccelerationStructureDescriptor, MTLBuffer)] = []
        func tree(_ d: MTLAccelerationStructureDescriptor) throws -> MTLAccelerationStructure {
            let s = device.accelerationStructureSizes(descriptor: d)
            guard let t = device.makeAccelerationStructure(size: s.accelerationStructureSize) else { throw EditError("there is no room for the 3D scene") }
            builds.append((t, d, try buffer(s.buildScratchBufferSize)))
            return t
        }
        for s in scene.unique where s.tree == nil {
            let g = MTLAccelerationStructureTriangleGeometryDescriptor()
            g.vertexBuffer = s.positions; g.vertexStride = 12; g.vertexFormat = .float3
            g.indexBuffer = s.indices; g.indexType = .uint32; g.triangleCount = s.triangles; g.opaque = true
            let d = MTLPrimitiveAccelerationStructureDescriptor()
            d.geometryDescriptors = [g]
            s.tree = try tree(d)
        }
        guard let first = chip.queue.makeCommandBuffer() else { throw EditError("the graphics chip stopped") }
        if !builds.isEmpty {
            guard let e = first.makeAccelerationStructureCommandEncoder() else { throw EditError("the graphics chip stopped") }
            for (t, d, scratch) in builds { e.build(accelerationStructure: t, descriptor: d, scratchBuffer: scratch, scratchBufferOffset: 0) }
            e.endEncoding()
        }
        builds = []
        let top = MTLInstanceAccelerationStructureDescriptor()
        let descriptors = scene.trees.withUnsafeBytes { device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared) }
        top.instanceDescriptorBuffer = descriptors
        top.instanceCount = scene.trees.count
        top.instancedAccelerationStructures = scene.unique.compactMap(\.tree)
        let world = try tree(top)
        guard let e = first.makeAccelerationStructureCommandEncoder() else { throw EditError("the graphics chip stopped") }
        e.build(accelerationStructure: world, descriptor: top, scratchBuffer: builds[0].2, scratchBufferOffset: 0)
        e.endEncoding()

        let materials = scene.materials.withUnsafeBytes { device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared) }
        let instances = scene.instances.withUnsafeBytes { device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared) }
        var lights = scene.lights.isEmpty ? [Light()] : scene.lights
        var clouds = scene.clouds + [Cloud](repeating: Cloud(), count: 4 - scene.clouds.count)
        var textures = scene.pictures + [MTLTexture](repeating: blank, count: 16 - scene.pictures.count)
        textures.insert(sky.map, at: 0)
        textures += scene.cloudTextures + [MTLTexture](repeating: noCloud, count: 4 - scene.cloudTextures.count)
        var resources: [MTLResource] = scene.unique.flatMap { $0.buffers + ($0.tree.map { [$0 as MTLResource] } ?? []) }
        resources.append(world)

        if let z = first.makeBlitCommandEncoder() { z.fill(buffer: sums, range: 0..<pixels * 112, value: 0); z.endEncoding() }
        first.commit()
        var sent = [first]

        let program = try Self.program([!scene.clouds.isEmpty, p.fog.x > 0, scene.materials.contains { $0.sheen.w > 0 }, scene.glassy,
                                        scene.materials.contains { $0.sub.z > 0 || $0.bump.x > 0 || $0.bump.w >= 0 }, scene.materials.contains { $0.extra.z > 0 }], chip)
        // The work goes in small pieces, so the screen of the Mac stays quick.
        let atOnce = scene.clouds.isEmpty ? 1_600_000 : 500_000
        let rows = max(8, min(height, atOnce / width)), perPiece = max(1, atOnce / (width * rows))
        let start = p.size.z
        var done = 0
        while done < samples {
            let n = min(perPiece, samples - done)
            var from = 0
            while from < height {
                let high = min(rows, height - from)
                p.size.z = start + UInt32(done); p.size.w = UInt32(n); p.more.y = UInt32(from)
                p.env.w = done == 0 ? 1 : 0
                guard let c = chip.queue.makeCommandBuffer(), let e = c.makeComputeCommandEncoder() else { throw EditError("the graphics chip stopped") }
                e.setComputePipelineState(program)
                e.setBytes(&p, length: MemoryLayout<Params>.stride, index: 0)
                e.setBuffer(materials, offset: 0, index: 1); e.setBuffer(instances, offset: 0, index: 2)
                e.setBytes(&lights, length: MemoryLayout<Light>.stride * lights.count, index: 3)
                e.setBuffer(sky.marginal, offset: 0, index: 4); e.setBuffer(sky.conditional, offset: 0, index: 5)
                e.setBuffer(chip.energy, offset: 0, index: 6); e.setBuffer(chip.glass, offset: 0, index: 7)
                e.setBytes(&clouds, length: MemoryLayout<Cloud>.stride * 4, index: 8)
                e.setAccelerationStructure(world, bufferIndex: 9)
                e.setBuffer(sums, offset: 0, index: 10)
                e.setTextures(textures, range: 0..<textures.count)
                e.useResources(resources, usage: .read)
                e.dispatchThreads(MTLSize(width: width, height: high, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
                e.endEncoding()
                c.commit()
                sent.append(c)
                from += high
            }
            done += n
        }

        // Clean the noise, then make the picture.
        guard let last = chip.queue.makeCommandBuffer(), let c = last.makeComputeCommandEncoder() else { throw EditError("the graphics chip stopped") }
        var f = finish
        func run(_ pipe: MTLComputePipelineState, _ buffers: [MTLBuffer], stride: Int32? = nil) {
            c.setComputePipelineState(pipe)
            c.setBytes(&f, length: MemoryLayout<Finish>.stride, index: 0)
            var at = 1
            if var s = stride { c.setBytes(&s, length: 4, index: 1); at = 2 }
            for b in buffers { c.setBuffer(b, offset: 0, index: at); at += 1 }
            c.dispatchThreads(MTLSize(width: width, height: height, depth: 1), threadsPerThreadgroup: MTLSize(width: 8, height: 8, depth: 1))
            c.memoryBarrier(scope: .buffers)
        }
        run(chip.resolve, [sums, a, guides, smokeA])
        var now = a, next = b
        if smooth { for s: Int32 in [1, 2, 4, 8] { run(chip.smooth, [now, next, guides], stride: s); swap(&now, &next) } }
        var haze = smokeA, haze2 = smokeB
        if smooth, !scene.clouds.isEmpty { for s: Int32 in [1, 2, 4] { run(chip.smoke, [haze, haze2], stride: s); swap(&haze, &haze2) } }
        run(chip.finish, [now, guides, sums, haze, out])
        c.endEncoding()
        last.commit()
        last.waitUntilCompleted()
        sent.append(last)
        for c in sent { if let error = c.error { room = nil; shapes = [:]; ball = nil; throw stopped(error) } }
        let data = Data(bytes: out.contents(), count: pixels * 8)
        return CIImage(bitmapData: data, bytesPerRow: width * 8, size: CGSize(width: width, height: height), format: .RGBAh, colorSpace: Painter.space)
    }

    // MARK: what a script can write

    public static let guide = """
    scene3d({ ... }) inside draw(): a 3D picture, path traced. Metres, y up, angles in degrees, colours '#rrggbb'.
    x, y, w, h: where it lies in the film (default: the whole picture).
    camera { at [0,1.2,4], look [0,.4,0], fov 35 (top to bottom), roll, aperture 0 (lens radius, blurs what is out of focus),
             focus (metres, or a point [x,y,z]; default: look), flat: height in metres (no perspective) }
    sky (default { studio: true }): '#rrggbb' | { top, bottom, strength } | { studio: true, strength, turn }
        | { sun: { turn, height, strength 2, size }, top, bottom, strength } | { image: 'room.hdr'|'x.jpg', turn, strength }
        Add seen: '#rrggbb' or { top, bottom } to change only what the camera sees behind.
    lights [{ kind 'panel'|'ball'|'sun'|'spot', at, look (default: camera look), color, strength 1, seen }]
        strength 1 lights a white surface at `look` to white, whatever the size or distance.
        size: panel 1 or [w,h] (soft light, soft shadows); ball radius .2; sun degrees 1.5 (or turn, height);
        spot cone degrees 40 (radius .05, soft .3).
    objects [{ mesh: m or ...m, at, turn [x,y,z], quat, scale, material, color, copies [{ at, turn, scale, color }],
               objects [children], scatter: { on: mesh, count, seed, size [lo,hi], colors } }]
        A simulation: { ...thing.at(t), material, mesh or meshes [...] for bodies, size and glow for points, density/fire for smoke }.
    floor: colour, material name or { color|like, rough, ..., y 0, reach }: endless ground fading at the horizon.
    fog: density or { density .05, color, reach 60 }.
    clear true: transparent where nothing is, for laying over film (material 'shadow' still catches shadows).
    samples 64, bounces 6, exposure 0 (stops), look 'film' | 'plain', smooth true (denoise), seed.
    material: a name, a colour, or { like: name, color, metal 0..1, rough 0..1, coat, coatRough, glass 0..1, bend 1.5 (ior),
        depth (metres of glass to reach the colour), glow n or { strength, color }, sheen { amount, color },
        film nm (thin film colours), sub 0..1 (light scattered inside), subDepth, brush 0..1, image 'x.jpg', repeat [u,v],
        pattern 'checker'|'stripes'|'noise'|'wood'|'marble'|'scratches'|'dots' or { kind, color, size, strength },
        bump 'noise'|'brushed'|'scratches'|'checker'|'hammered'|'ripples' or { kind, height, size }, oneSided, shadowOnly }
    Names: gold brushed-gold hammered-gold rose-gold silver copper brass bronze aluminium steel brushed-steel chrome mirror
        iron titanium black-metal scratched-metal plastic glossy-plastic rubber matte clay chalk porcelain ceramic car-paint
        piano-black carbon glass frosted-glass tinted-glass water ice diamond emerald ruby sapphire amber soap-bubble
        oil-slick pearl wax skin jade milk marble black-marble wood walnut oak concrete velvet fabric leather paper neon
        lamp checker stripes dots shadow
    Examples:
      scene3d({ camera: { at: [2,1.4,3], look: [0,.5,0], aperture: .03 }, floor: 'walnut',
                objects: [{ ...cup, at: [0,0,0], material: 'porcelain' }, { ...ball, at: [.7,.2,.3], material: 'gold' }] });
      scene3d({ clear: true, sky: { sun: { turn: 30, height: 25 } }, floor: 'shadow',
                objects: [{ ...title, turn: [0, 20*Math.sin(t), 0], material: { like: 'glass', color: '#9fd8ff' } }] });
    """
}
