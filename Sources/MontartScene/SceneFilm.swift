// A film written as a script: reads it once, then gives the picture at any moment and the sound of all of it.
import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import JavaScriptCore
import MontartCore

public final class SceneFilm {
    public let size: CGSize
    public let fps: Double
    public let seconds: Double
    public let tempo: Double
    public let cuts: [Double]
    /// The end runs into the beginning.
    public let loops: Bool
    public let markers: [(at: Double, label: String)]
    public let score: [JSON]
    /// What can be changed from outside: name, kind, value, low, high, list.
    public let params: JSON
    public let things: Things
    public var frames: Int { max(1, Int((seconds * fps).rounded())) }
    let background: JSON, shutter: Double, taps: Int
    private let js: JSContext
    private var painter: Painter?
    private var heard: (left: [Float], right: [Float])?

    /// `given` are values for the script's own settings. A film belongs to one thread at a time.
    public init(script: String, folder: URL? = nil, names: [String: URL] = [:], given: [String: JSON] = [:]) throws {
        if script.utf8.count > 2_000_000 { throw EditError("that script is too long") }
        let js = JSContext()!, things = Things(folder: folder, names: names)
        self.js = js; self.things = things
        var trouble: String?
        js.exceptionHandler = { _, e in
            let line = e?.objectForKeyedSubscript("line")?.toInt32() ?? 0
            trouble = "\(e?.toString() ?? "the script failed")\(line > 0 ? " (line \(line))" : "")"
        }
        /// Runs something of ours for the script; what goes wrong is thrown there, with its line.
        func ours<T>(_ f: () throws -> T, _ other: T) -> T {
            do { return try f() } catch {
                js.exception = JSValue(newErrorFromMessage: (error as? EditError)?.message ?? error.localizedDescription, in: js)
                return other
            }
        }
        func read(_ s: String) throws -> JSON { try JSON.parse(Data(s.utf8)) }
        let makeMesh: @convention(block) (String, String) -> Int = { [unowned things] kind, a in ours({
            if things.meshes.count >= 2000 { throw EditError("too many 3D shapes") }
            things.meshes.append(try Self.kept("mesh|\(kind)|\(a)", things) { try Solid.make(kind, try read(a), things) }); return things.meshes.count - 1
        }, -1) }
        let makeSim: @convention(block) (String, String) -> Int = { [unowned things] kind, a in ours({
            if things.sims.count >= 50 { throw EditError("too many simulations") }
            things.sims.append(try Self.kept("sim|\(kind)|\(a)", things) { try Sims.make(kind, try read(a), things) }); return things.sims.count - 1
        }, -1) }
        func sim(_ i: Int) throws -> Simulation { guard things.sims.indices.contains(i) else { throw EditError("no such simulation") }; return things.sims[i] }
        let poses: @convention(block) (Int, Double) -> String = { i, t in ours({
            "[" + (try sim(i)).poses(at: t).map { "{\"at\":[\($0.at.x),\($0.at.y),\($0.at.z)],\"quat\":[\($0.turn.imag.x),\($0.turn.imag.y),\($0.turn.imag.z),\($0.turn.real)],\"scale\":[\($0.scale.x),\($0.scale.y),\($0.scale.z)]}" }.joined(separator: ",") + "]"
        }, "[]") }
        let points: @convention(block) (Int, Double) -> String = { i, t in ours({ "[" + (try sim(i)).points(at: t).map { "[\($0.x),\($0.y),\($0.z),\($0.w)]" }.joined(separator: ",") + "]" }, "[]") }
        let hits: @convention(block) (Int) -> String = { i in ours({ "[" + (try sim(i)).hits.map { "{\"t\":\($0.t),\"force\":\($0.force),\"body\":\($0.body)}" }.joined(separator: ",") + "]" }, "[]") }
        let track: @convention(block) (String, String) -> String = { [unowned things] kind, a in ours({
            let all = try Self.kept("track|\(kind)|\(a)", things) { try Footage.follow(kind, try read(a), things) }
            return "[" + all.map { "[" + $0.map { "\($0)" }.joined(separator: ",") + "]" }.joined(separator: ",") + "]"
        }, "[[0,0,0,0,0,0]]") }
        let listen: @convention(block) (String) -> String = { [unowned things] a in ours({
            let all = try Self.kept("listen|\(a)", things) { try Listen.levels(try read(a), things) }
            return "[" + all.map { String(format: "%.4f", $0) }.joined(separator: ",") + "]"
        }, "[]") }
        let measure: @convention(block) (String, String) -> String = { s, a in ours({ let b = Type.box(s, try read(a)); return "{\"w\":\(b.width),\"h\":\(b.height)}" }, "{\"w\":0,\"h\":0}") }
        for (n, f) in [("__mesh", makeMesh), ("__sim", makeSim), ("__poses", poses), ("__points", points), ("__hits", hits), ("__track", track), ("__listen", listen), ("__measure", measure)] as [(String, Any)] { js.setObject(f, forKeyedSubscript: n as NSString) }
        // Nothing that differs from one day to the next.
        js.evaluateScript("delete globalThis.Date; delete globalThis.WebAssembly;")
        js.evaluateScript(PRELUDE); js.evaluateScript(KIT)
        if let trouble { throw EditError("Montart's own words are broken: \(trouble)") }
        if !given.isEmpty { js.evaluateScript("__given = \(String(decoding: JSON.obj(given.map { .init($0.key, $0.value) }).data(pretty: false), as: UTF8.self));") }
        // In a block of its own, so that a script may use our words, such as line or path, as names.
        js.evaluateScript("{ " + script + "\n}")
        if let trouble { throw EditError("The script: \(trouble)") }
        let about = try read(js.evaluateScript("__about()")?.toString() ?? "{}")
        let f = about["film"] ?? .object([:])
        guard about.flag("draws") else { throw EditError("The script has no draw(t => ...) in it") }
        let s = f.numbers("size")
        guard s.count == 2, (16...8192).contains(s[0]), (16...8192).contains(s[1]) else { throw EditError("The script: size is [width, height], up to 8192") }
        size = CGSize(width: (s[0] / 2).rounded() * 2, height: (s[1] / 2).rounded() * 2)
        fps = f.number("fps", 30, 1...120); seconds = f.number("length", 5, 0.05...3600); tempo = f.number("tempo", 120, 20...400)
        background = f["background"] ?? .str("#000000")
        shutter = f.number("shutter", 0, 0...1); taps = shutter > 0 ? Int(f.number("taps", 8, 1...64)) : 1
        loops = f.flag("loop")
        cuts = about.numbers("cuts").sorted()
        markers = (about["marks"]?.array ?? []).map { (at: $0.number("at", 0), label: $0.words("label")) }
        score = about["score"]?.array ?? []; params = about["params"] ?? .object([:])
        if score.count > 50_000 { throw EditError("The script: too many sounds") }
    }

    /// Slow things made for the script as it was a moment ago serve again when it asks for the same.
    private static var shelf: [(key: String, value: Any)] = []
    private static let shelfLock = NSLock()
    private static func kept<T>(_ key: String, _ things: Things, _ make: () throws -> T) throws -> T {
        let files = things.names.sorted { $0.key < $1.key }.map { n, u in "\(n)=\(u.path)=\(((try? FileManager.default.attributesOfItem(atPath: u.path))?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)" }.joined(separator: ";")
        let whole = "\(key)|\(things.folder?.path ?? "")|\(files)"
        shelfLock.lock()
        if let i = shelf.firstIndex(where: { $0.key == whole }), let v = shelf[i].value as? T { let x = shelf.remove(at: i); shelf.append(x); shelfLock.unlock(); return v }
        shelfLock.unlock()
        let v = try make()
        shelfLock.lock(); defer { shelfLock.unlock() }
        shelf.append((whole, v)); if shelf.count > 60 { shelf.removeFirst(shelf.count - 60) }
        return v
    }

    /// What the script draws at a moment.
    public func nodes(at t: Double) throws -> [JSON] {
        js.exception = nil
        var trouble: String?
        let before = js.exceptionHandler
        js.exceptionHandler = { _, e in trouble = "\(e?.toString() ?? "")\((e?.objectForKeyedSubscript("line")?.toInt32()).map { $0 > 0 ? " (line \($0))" : "" } ?? "")" }
        defer { js.exceptionHandler = before }
        let out = js.objectForKeyedSubscript("__frame")?.call(withArguments: [t])?.toString() ?? "[]"
        if let trouble { throw EditError("The script, at \(String(format: "%.2f", t))s: \(trouble)") }
        return try JSON.parse(Data(out.utf8)).array ?? []
    }

    /// The finished picture at a moment. `scale` makes it smaller for a quick look; `marks` gets what was drawn, for the checks.
    public func picture(at t: Double, scale: Double = 1, marks: ((Mark) -> Void)? = nil) throws -> CIImage {
        let p = try painter ?? Painter(); painter = p
        // The shutter opens at the frame and stays inside its shot.
        let next = cuts.first { $0 > t + 1e-6 } ?? .infinity, open = min(shutter / fps, next - t - 1e-4)
        var out: CIImage?
        for i in 0..<taps {
            let image = try p.paint(try nodes(at: t + open * Double(i) / Double(taps)), background: background, size: size, scale: scale, things: things, pass: i, passes: taps, marks: i == 0 ? marks : nil)
            // A running mean: each moment counts the same.
            out = try out.map { try p.settle(image.applyingFilter("CIMix", parameters: [kCIInputBackgroundImageKey: $0, "inputAmount": 1 / Double(i + 1)])) } ?? (taps > 1 ? try p.settle(image) : image)
        }
        return out!
    }
    public func image(at t: Double, scale: Double = 1) throws -> CGImage {
        let i = try picture(at: t, scale: scale)
        guard let cg = painter!.context.createCGImage(i, from: i.extent, format: .RGBA8, colorSpace: Painter.space) else { throw EditError("the picture could not be made") }
        return cg
    }
    public func jpeg(at t: Double, scale: Double = 1, quality: Double = 0.8) throws -> Data {
        let i = try picture(at: t, scale: scale)
        guard let d = painter!.context.jpegRepresentation(of: i, colorSpace: Painter.space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: quality]) else { throw EditError("the picture could not be made") }
        return d
    }
    /// Every value kept, for grading elsewhere.
    public func exr(at t: Double, to url: URL) throws {
        let i = try picture(at: t)
        try painter!.context.writeOpenEXRRepresentation(of: i, to: url)
    }
    public func write(_ image: CIImage, into buffer: CVPixelBuffer) { painter!.context.render(image, to: buffer, bounds: image.extent, colorSpace: Painter.space) }

    public func sound() throws -> (left: [Float], right: [Float]) {
        if let heard { return heard }
        let s = try Synth.render(score, seconds: seconds, tempo: tempo, things)
        heard = s
        return s
    }
}
