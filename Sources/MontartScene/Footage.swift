// Work on filmed pictures for a script: following things in them, holding them steady, cutting people out,
// taking away a coloured screen, colour tables, and small shaders of the script's own.
import Accelerate
import AVFoundation
import CoreImage
import Metal
import MontartCore
import Vision

enum Footage {
    /// Follows something through a video. Gives [seconds, x, y, w, h, angle] for every picture, in the video's own pixels.
    static func follow(_ kind: String, _ a: JSON, _ things: Things) throws -> [[Double]] {
        let url = try things.file(a.words("src")), reel = try Reel(url)
        let from = a.number("from", 0, 0...36000), to = min(reel.seconds, a.number("to", min(reel.seconds, from + 120), 0...36000))
        guard to > from else { throw EditError("track.\(kind): from must come before to") }
        if (to - from) / reel.step > 20_000 { throw EditError("track.\(kind): that is too long a stretch; give from and to") }
        var out: [[Double]] = [], t = from
        guard let first = try reel.picture(at: from) else { throw EditError("that video has no picture there") }
        let size = first.extent.size
        switch kind {
        case "point", "box":
            let w = a.number("w", a.number("size", max(size.width, size.height) * 0.06), 8...8192), h = a.number("h", w, 8...8192), x = a.number("x", size.width / 2), y = a.number("y", size.height / 2)
            var seen = VNDetectedObjectObservation(boundingBox: CGRect(x: (x - w / 2) / size.width, y: 1 - (y + h / 2) / size.height, width: w / size.width, height: h / size.height))
            guard CGRect(x: 0, y: 0, width: 1, height: 1).intersects(seen.boundingBox) else { throw EditError("track.\(kind): that place is outside the video, which is \(Int(size.width)) by \(Int(size.height))") }
            let handler = VNSequenceRequestHandler()
            var lost = 0
            while t < to {
                try autoreleasepool {
                    guard let i = try reel.picture(at: t) else { return }
                    let r = VNTrackObjectRequest(detectedObjectObservation: seen)
                    r.trackingLevel = .accurate
                    try? handler.perform([r], on: i)
                    if let o = r.results?.first as? VNDetectedObjectObservation, o.confidence > 0.25 { seen = o; lost = 0 } else { lost += 1 }
                    // Lost for half a second is lost for good; until then it is where it was last.
                    if Double(lost) * reel.step > 0.5 { t = to; return }
                    let b = seen.boundingBox
                    out.append([t, b.midX * size.width, (1 - b.midY) * size.height, b.width * size.width, b.height * size.height, 0])
                }
                t += reel.step
            }
        case "face", "person":
            var last: CGRect?
            while t < to {
                try autoreleasepool {
                    guard let i = try reel.picture(at: t) else { return }
                    var found: [(CGRect, Double)] = []
                    let h = VNImageRequestHandler(ciImage: i)
                    if kind == "face" { let r = VNDetectFaceRectanglesRequest(); try? h.perform([r]); found = (r.results ?? []).map { ($0.boundingBox, $0.roll.map { -$0.doubleValue * 180 / .pi } ?? 0) } }
                    else { let r = VNDetectHumanRectanglesRequest(); r.upperBodyOnly = a.flag("upper"); try? h.perform([r]); found = (r.results ?? []).map { ($0.boundingBox, 0) } }
                    // The one that was followed before, or at first the largest.
                    let best = found.max { p, q in
                        func worth(_ b: CGRect) -> Double { last.map { -hypot(b.midX - $0.midX, b.midY - $0.midY) } ?? b.width * b.height }
                        return worth(p.0) < worth(q.0)
                    }
                    if let (b, q) = best { last = b; out.append([t, b.midX * size.width, (1 - b.midY) * size.height, b.width * size.width, b.height * size.height, q]) }
                }
                t += reel.step * 2
            }
            if out.isEmpty { throw EditError("track.\(kind): nobody was found in that video") }
            out = smooth(out, a.number("calm", 0.25, 0...3))
        case "shake":
            // How far each picture moved from the one before; the script takes away what is not meant.
            let shifts = try Shift()
            var x = 0.0, y = 0.0
            while t < to {
                try autoreleasepool {
                    guard let i = try reel.picture(at: t) else { return }
                    let m = shifts.next(i)
                    x += m.x; y += m.y
                    out.append([t, x, y, 0, 0, 0])
                }
                t += reel.step
            }
            let calm = smooth(out, a.number("calm", 0.8, 0.05...10))
            out = zip(out, calm).map { [$0[0], $1[1] - $0[1], $1[2] - $0[2], 0, 0, 0] }
        default: throw EditError("track can follow point, box, face, person and shake")
        }
        return out
    }
    /// An even mean over `seconds` to both sides.
    private static func smooth(_ v: [[Double]], _ seconds: Double) -> [[Double]] {
        v.indices.map { i in
            var sum = [0.0, 0, 0, 0, 0], n = 0.0
            var j = i; while j >= 0, v[i][0] - v[j][0] <= seconds { let w = 1 - (v[i][0] - v[j][0]) / (seconds + 0.001); for k in 0..<5 { sum[k] += v[j][k + 1] * w }; n += w; j -= 1 }
            j = i + 1; while j < v.count, v[j][0] - v[i][0] <= seconds { let w = 1 - (v[j][0] - v[i][0]) / (seconds + 0.001); for k in 0..<5 { sum[k] += v[j][k + 1] * w }; n += w; j += 1 }
            return [v[i][0]] + sum.map { $0 / n }
        }
    }

    /// Only the people in a picture.
    static func person(_ i: CIImage) -> CIImage {
        let r = VNGeneratePersonSegmentationRequest()
        r.qualityLevel = .accurate; r.outputPixelFormat = kCVPixelFormatType_OneComponent8
        try? VNImageRequestHandler(ciImage: i).perform([r])
        guard let b = r.results?.first?.pixelBuffer else { return CIImage(color: .clear).cropped(to: i.extent) }
        let m = CIImage(cvPixelBuffer: b, options: [.colorSpace: NSNull()])
        let mask = m.transformed(by: CGAffineTransform(scaleX: i.extent.width / m.extent.width, y: i.extent.height / m.extent.height)).transformed(by: CGAffineTransform(translationX: i.extent.minX, y: i.extent.minY))
        return i.applyingFilter("CIBlendWithRedMask", parameters: [kCIInputMaskImageKey: mask, kCIInputBackgroundImageKey: CIImage.empty()])
    }
    /// Takes one colour away, and its shine off what stays.
    static func key(_ i: CIImage, _ c: CGColor, _ range: Double) -> CIImage {
        guard let k = c.components, k.count >= 3 else { return i }
        let n = 32, r = Float(max(0.02, min(1, range))) * 0.6
        func tone(_ r: Float, _ g: Float, _ b: Float) -> (Float, Float) { (-0.169 * r - 0.331 * g + 0.5 * b, 0.5 * r - 0.419 * g - 0.081 * b) }
        let goal = tone(Float(k[0]), Float(k[1]), Float(k[2])), main = k[1] >= k[2] ? 1 : 2
        var cube = [Float](repeating: 0, count: n * n * n * 4), at = 0
        for z in 0..<n { for y in 0..<n { for x in 0..<n {
            var v = [Float(x), Float(y), Float(z)].map { $0 / Float(n - 1) }
            let q = tone(v[0], v[1], v[2]), d = hypot(q.0 - goal.0, q.1 - goal.1), a = max(0, min(1, (d - r * 0.6) / (r * 0.5)))
            let other = max(v[0], v[main == 1 ? 2 : 1]); if v[main] > other { v[main] = other + (v[main] - other) * 0.15 }
            for j in 0..<3 { cube[at + j] = v[j] * a }; cube[at + 3] = a; at += 4
        } } }
        return i.applyingFilter("CIColorCube", parameters: ["inputCubeDimension": n, "inputCubeData": cube.withUnsafeBufferPointer { Data(buffer: $0) }])
    }

    /// A colour table in the .cube form every grading program writes.
    static func table(_ url: URL) throws -> (n: Int, data: Data) {
        let text = String(decoding: try readSmall(url, limit: 20_000_000), as: UTF8.self)
        var n = 0, low = [Float](repeating: 0, count: 3), high = [Float](repeating: 1, count: 3), v: [Float] = []
        for l in text.split(whereSeparator: \.isNewline) {
            let p = l.split(separator: " ", omittingEmptySubsequences: true)
            guard let f = p.first, !f.hasPrefix("#") else { continue }
            if f == "LUT_3D_SIZE" { n = p.count > 1 ? Int(p[1]) ?? 0 : 0 }
            else if f == "LUT_1D_SIZE" { throw EditError("that colour table is a single curve; a 3D .cube is needed") }
            else if f == "DOMAIN_MIN", p.count == 4 { low = p.dropFirst().map { Float($0) ?? 0 } }
            else if f == "DOMAIN_MAX", p.count == 4 { high = p.dropFirst().map { Float($0) ?? 1 } }
            else if p.count == 3, let r = Float(p[0]), let g = Float(p[1]), let b = Float(p[2]) { v += [r, g, b, 1] }
        }
        guard (2...128).contains(n), v.count == n * n * n * 4, v.allSatisfy(\.isFinite), low == [0, 0, 0], high == [1, 1, 1] else { throw EditError("\(url.lastPathComponent.prefix(60)) is not a colour table Montart can read") }
        return (n, v.withUnsafeBufferPointer { Data(buffer: $0) })
    }

    static let guide = """
    Pictures and videos are used by the names given for them, such as m1 or f1. v1 is the open film itself.
    video('m1', { t: seconds, w, h, fit: 'cover', person: true }) keeps only the people, so that words can stand behind them: draw the video, then the words, then the video again with person.
    video or image with key: '#00b140', range: 0.4 takes away a green screen.
    At the top of the script, not in draw (each looks through the video once; give from and to for a long one):
      const p = track.point('m1', { x, y, size: 80, from: 0, to: 5 })   something seen in the video at `from`, given in the video's own pixels; track.box with w and h
      const f = track.face('m1')   track.person('m1')   the largest one, smoothed by calm: 0.25 seconds
      p.at(seconds) gives { x, y, w, h, turn, scale } in the video's pixels, scale being its size against the start. Put the video in a group and what follows it in the same group, both from the same middle.
      const s = track.shake('m1', { calm: 0.8 })   s.at(seconds) gives { x, y }: move the video by it, enlarged a little (scale 1.08), and it is steady
    on(p.at(t), size of the video, how it is drawn) turns a place in a video into a place in the film: const q = on(p.at(t), [3840, 2160], { x: W / 2, y: H / 2, w: W }); text('Here', { x: q.x, y: q.y - 120 })
    effects: { kind: 'lut', src: 'f1', amount: 1 } uses a .cube colour table on anything drawn.
    shader(code, { x, y, w, h, t, a: [4 numbers], b, c, d }) paints a rectangle by code in Metal's language (GLSL's vec2, vec3, vec4, mix, fract, smoothstep work) that has p (0..1 from the top left), size in pixels, t, a, b, c, d, noise(vec2), and ends in return vec4(r, g, b, 1.0);
    const m = listen('m2', { band: 'low' })   m.at(seconds) is how loud that part of a sound is, 0 to 1. Bands: all low mid high.
    """
}

/// How far a whole picture moved since the last one, by comparing the waves both are made of. Down is more, as in the film.
final class Shift {
    private let n = 256, fft: OpaquePointer, context = CIContext(options: [.workingColorSpace: NSNull()])
    private var before: ([Float], [Float])?
    private let window: [Float]
    init() throws {
        guard let f = vDSP_create_fftsetup(8, FFTRadix(kFFTRadix2)) else { throw EditError("there is no room to look at the video") }
        fft = f
        window = (0..<256).map { 0.5 - 0.5 * cos(2 * .pi * (Float($0) + 0.5) / 256) }
    }
    deinit { vDSP_destroy_fftsetup(fft) }
    private func turn(_ re: inout [Float], _ im: inout [Float], _ way: Int32) {
        re.withUnsafeMutableBufferPointer { r in im.withUnsafeMutableBufferPointer { m in
            var z = DSPSplitComplex(realp: r.baseAddress!, imagp: m.baseAddress!)
            vDSP_fft2d_zip(fft, &z, 1, 0, 8, 8, way)
        } }
    }
    func next(_ i: CIImage) -> (x: Double, y: Double) {
        // The middle of the picture, brought to 256 squares each way.
        let e = i.extent, side = min(e.width, e.height), k = Double(n) / side, all = n * n
        let square = i.transformed(by: CGAffineTransform(translationX: -(e.midX - side / 2), y: -(e.midY - side / 2)).concatenating(CGAffineTransform(scaleX: k, y: k)))
        var bytes = [Float](repeating: 0, count: all * 4)
        context.render(square, toBitmap: &bytes, rowBytes: n * 16, bounds: CGRect(x: 0, y: 0, width: n, height: n), format: .RGBAf, colorSpace: nil)
        var re = [Float](repeating: 0, count: all), im = re
        var mean: Float = 0
        for j in 0..<all { re[j] = bytes[j * 4] * 0.3 + bytes[j * 4 + 1] * 0.6 + bytes[j * 4 + 2] * 0.1; mean += re[j] }
        mean /= Float(all)
        for y in 0..<n { for x in 0..<n { re[y * n + x] = (re[y * n + x] - mean) * window[x] * window[y] } }
        turn(&re, &im, Int32(kFFTDirection_Forward))
        defer { before = (re, im) }
        guard let (br, bi) = before else { return (0, 0) }
        var cr = [Float](repeating: 0, count: all), ci = cr
        for j in 0..<all {
            let a = re[j] * br[j] + im[j] * bi[j], b = im[j] * br[j] - re[j] * bi[j], l = hypot(a, b)
            // Mostly the phase; a little of the strength keeps empty waves from shouting.
            let w = l > 1e-9 ? 1 / pow(l, 0.85) : 0
            cr[j] = a * w; ci[j] = b * w
        }
        turn(&cr, &ci, Int32(kFFTDirection_Inverse))
        guard let top = cr.indices.max(by: { cr[$0] < cr[$1] }), cr[top] > 0 else { return (0, 0) }
        let px = top % n, py = top / n
        func at(_ x: Int, _ y: Int) -> Double { Double(cr[((y + n) % n) * n + (x + n) % n]) }
        func between(_ a: Double, _ b: Double, _ c: Double) -> Double { let d = a - 2 * b + c; return abs(d) < 1e-12 ? 0 : max(-0.5, min(0.5, 0.5 * (a - c) / d)) }
        var dx = Double(px) + between(at(px - 1, py), at(px, py), at(px + 1, py)), dy = Double(py) + between(at(px, py - 1), at(px, py), at(px, py + 1))
        if dx > Double(n) / 2 { dx -= Double(n) }; if dy > Double(n) / 2 { dy -= Double(n) }
        // More than a fifth of the picture is a cut, not a shake.
        return hypot(dx, dy) > Double(n) / 5 ? (0, 0) : (dx / k, dy / k)
    }
}

/// Paint made by code of the script's own, on the graphics card.
final class Shaders {
    private let device: MTLDevice, queue: MTLCommandQueue
    private var made: [String: MTLComputePipelineState] = [:]
    init() throws {
        guard let d = MTLCreateSystemDefaultDevice(), let q = d.makeCommandQueue() else { throw EditError("this Mac has no graphics card for shaders") }
        device = d; queue = q
    }
    func paint(_ body: String, width: Int, height: Int, t: Double, _ values: [[Double]]) throws -> CIImage {
        guard body.utf8.count < 20_000 else { throw EditError("that shader is too long") }
        // The compiler's own orders could take in any file of this Mac and show it in a mistake. There are three spellings
        // of # and a line can be split to hide one. The body also has to stay inside its function.
        if ["#", "%:", "??", "\\", "_Pragma"].contains(where: body.contains) { throw EditError("a shader cannot use #, %:, ?? or a backslash: write plain code only") }
        var depth = 0
        for c in body.utf8 { if c == 123 { depth += 1 } else if c == 125 { depth -= 1 }; if depth < 0 { break } }
        guard depth == 0 else { throw EditError("the shader's brackets { } do not match") }
        if made[body] == nil {
            let source = """
            #include <metal_stdlib>
            using namespace metal;
            #define vec2 float2
            #define vec3 float3
            #define vec4 float4
            #define mat2 float2x2
            #define mat3 float3x3
            #define mod fmod
            static float hash(float2 p) { p = fract(p * float2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
            static float noise(float2 p) { float2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y); }
            struct In { float4 a, b, c, d; float2 size; float t; };
            static float4 made(float2 p, float2 size, float t, float4 a, float4 b, float4 c, float4 d) {
            {
            #line 1
            \(body)
            }
            }
            kernel void run(device half4* out [[buffer(1)]], constant In& v [[buffer(0)]], uint2 at [[thread_position_in_grid]]) {
              float4 k = made((float2(at) + 0.5) / v.size, v.size, v.t, v.a, v.b, v.c, v.d);
              k = select(k, float4(0), isnan(k) || isinf(k));
              float s = saturate(k.a);
              out[at.y * uint(v.size.x) + at.x] = half4(half3(saturate(k.rgb) * s), half(s));
            }
            """
            do { made[body] = try device.makeComputePipelineState(function: try device.makeLibrary(source: source, options: nil).makeFunction(name: "run")!) }
            catch {
                let first = error.localizedDescription.split(separator: "\n").first { $0.contains("error:") }.map { $0.replacingOccurrences(of: "program_source:", with: "line ") } ?? "it cannot be read"
                throw EditError("the shader has a mistake: \(first.prefix(300))")
            }
        }
        var v: [Float] = []
        for four in values { for i in 0..<4 { v.append(i < four.count ? Float(four[i]) : 0) } }
        v += [Float(width), Float(height), Float(t), 0]
        guard let pipe = made[body], let out = device.makeBuffer(length: width * height * 8, options: .storageModeShared), let work = queue.makeCommandBuffer(), let e = work.makeComputeCommandEncoder() else { throw EditError("there is no room for the picture") }
        e.setComputePipelineState(pipe); e.setBuffer(out, offset: 0, index: 1); e.setBytes(&v, length: v.count * 4, index: 0)
        e.dispatchThreads(MTLSize(width: width, height: height, depth: 1), threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        e.endEncoding(); work.commit(); work.waitUntilCompleted()
        if let x = work.error { throw EditError("the shader could not be drawn: \(x.localizedDescription)") }
        return CIImage(bitmapData: Data(bytes: out.contents(), count: out.length), bytesPerRow: width * 8, size: CGSize(width: width, height: height), format: .RGBAh, colorSpace: Painter.space)
    }
}
