import AVFoundation
import MontartCore
@testable import MontartUI
import XCTest

/// Makes a four second video (two seconds red, then blue on the left and green on the right, with a tone),
/// edits it, really exports it and looks at what came out.
final class ExportTests: XCTestCase {
    static let dir = FileManager.default.temporaryDirectory.appendingPathComponent("montart-export-\(UUID())")
    static let film = dir.appendingPathComponent("film.mp4")
    typealias RGB = (r: Int, g: Int, b: Int)

    override class func setUp() { try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) }
    override class func tearDown() { try? FileManager.default.removeItem(at: dir) }

    private func source() async throws -> VersionMedia {
        if !FileManager.default.fileExists(atPath: Self.film.path) { try await makeFilm(Self.film) }
        return try await VersionMedia.load(id: "v1", label: "Version 1", url: Self.film)
    }

    private func makeFilm(_ url: URL) async throws {
        let w = 640, h = 360
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let video = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h])
        let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
        let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 128_000])
        // Live inputs do not hold one track back to wait for the other.
        video.expectsMediaDataInRealTime = true; audio.expectsMediaDataInRealTime = true
        writer.add(video); writer.add(audio)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime: .zero)
        let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 2, interleaved: true)!
        for f in 0..<120 {
            var waited = 0
            while !video.isReadyForMoreMediaData || !audio.isReadyForMoreMediaData {
                waited += 1
                if waited > 2000 { throw EditError("the test film could not be written") }
                try await Task.sleep(for: .milliseconds(2))
            }
            var made: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &made)
            let px = made!
            CVPixelBufferLockBaseAddress(px, [])
            let base = CVPixelBufferGetBaseAddress(px)!.assumingMemoryBound(to: UInt8.self), row = CVPixelBufferGetBytesPerRow(px)
            for y in 0..<h { for x in 0..<w {
                let c: (UInt8, UInt8, UInt8) = f < 60 ? (20, 20, 220) : x < w / 2 ? (220, 20, 20) : (20, 220, 20)
                let p = base + y * row + x * 4
                p[0] = c.0; p[1] = c.1; p[2] = c.2; p[3] = 255
            } }
            CVPixelBufferUnlockBaseAddress(px, [])
            XCTAssertTrue(pixels.append(px, withPresentationTime: CMTime(value: Int64(f), timescale: 30)))
            let sound = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1600)!
            sound.frameLength = 1600
            for i in 0..<1600 {
                let s = Float(sin(Double(f * 1600 + i) * 2 * .pi * 440 / 48000)) * 0.1
                sound.floatChannelData![0][i * 2] = s; sound.floatChannelData![0][i * 2 + 1] = s
            }
            var buffer: CMSampleBuffer?
            var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 48000), presentationTimeStamp: CMTime(value: Int64(f * 1600), timescale: 48000), decodeTimeStamp: .invalid)
            CMSampleBufferCreate(allocator: nil, dataBuffer: nil, dataReady: false, makeDataReadyCallback: nil, refcon: nil, formatDescription: format.formatDescription,
                                 sampleCount: 1600, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 0, sampleSizeArray: nil, sampleBufferOut: &buffer)
            CMSampleBufferSetDataBufferFromAudioBufferList(buffer!, blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, bufferList: sound.audioBufferList)
            XCTAssertTrue(audio.append(buffer!))
        }
        video.markAsFinished(); audio.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status, .completed)
    }

    private func export(_ kind: ExportKind, _ ops: [JSON], crop: Double = 0.5, path: [Double]? = nil, options: ExportOptions = .init(), range: (from: Int, to: Int)? = nil, more: [String: VersionMedia] = [:]) async throws -> (media: VersionMedia, result: ExportResult) {
        let m = try await source()
        var e = try Edit.fresh(base: "v1", fps: m.fps, frames: m.frames)
        for op in ops { e = try e.apply(op).edit }
        let out = Self.dir.appendingPathComponent("\(UUID()).mp4")
        let result = try await Exporter.run(BuildInput(edit: e, sources: more.merging(["v1": m]) { $1 }), kind: kind, range: range, crop: crop, path: path, options: options, to: out) { _ in }
        return (try await VersionMedia.load(id: "o", label: "", url: out), result)
    }

    private func colour(_ m: VersionMedia, at t: Double, x: Double) async throws -> RGB {
        let g = AVAssetImageGenerator(asset: AVURLAsset(url: m.url))
        g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
        let image = try await g.image(at: CMTime(seconds: t, preferredTimescale: 600)).image
        let rep = NSBitmapImageRep(cgImage: image)
        let c = rep.colorAt(x: Int(Double(image.width) * x), y: image.height / 2)!.usingColorSpace(.sRGB)!
        return (Int(c.redComponent * 255), Int(c.greenComponent * 255), Int(c.blueComponent * 255))
    }
    private func loudness(_ m: VersionMedia) async throws -> Double? {
        let asset = AVURLAsset(url: m.url), reader = try AVAssetReader(asset: asset)
        let out = AVAssetReaderAudioMixOutput(audioTracks: try await asset.loadTracks(withMediaType: .audio), audioSettings: Exporter.pcm)
        reader.add(out); reader.startReading()
        var meter = Loudness()
        while let b = out.copyNextSampleBuffer() { meter.add(Analysis.floats(b)) }
        return meter.integrated
    }
    private func op(_ name: String, _ pairs: KeyValuePairs<String, JSON>) -> JSON { .obj([.init("op", .str(name))] + pairs.map { .init($0.key, $0.value) }) }

    func testCutsAndSpeedComeOutInTheFile() async throws {
        let (m, _) = try await export(.youtube, [op("split", ["at": .num(60)]), op("remove", ["from": .num(0), "to": .num(30)])])
        XCTAssertEqual(m.duration, 3, accuracy: 0.05)
        XCTAssertEqual(m.size, CGSize(width: 640, height: 360))
        let a = try await colour(m, at: 0.5, x: 0.2), b = try await colour(m, at: 1.5, x: 0.2)
        XCTAssertGreaterThan(a.r, 150); XCTAssertGreaterThan(b.b, 150)
        let loud = try await loudness(m)
        XCTAssertEqual(try XCTUnwrap(loud), -14, accuracy: 1)
    }

    func testDoubleSpeedHalvesTheClip() async throws {
        let (m, _) = try await export(.draft, [op("clip", ["clip": .str("k1"), "speed": .num(2)])])
        XCTAssertEqual(m.duration, 2, accuracy: 0.05)
        let a = try await colour(m, at: 0.5, x: 0.2), b = try await colour(m, at: 1.5, x: 0.2)
        XCTAssertGreaterThan(a.r, 150); XCTAssertGreaterThan(b.b, 150)
    }

    func testZoomFillsThePictureWithTheChosenSide() async throws {
        let zoom = JSON.object(["scale": .num(2), "x": .num(0), "y": .num(0.5)])
        let (m, _) = try await export(.draft, [op("clip", ["clip": .str("k1"), "zoom": zoom])])
        let right = try await colour(m, at: 3, x: 0.9)
        XCTAssertGreaterThan(right.b, 150, "the green side should be out of the picture")
        XCTAssertLessThan(right.g, 100)
    }

    func testAShortIsTallAndFollowsTheChosenSide() async throws {
        let (left, _) = try await export(.short, [], crop: 0.1, range: (from: 60, to: 120))
        XCTAssertEqual(left.size, CGSize(width: 1080, height: 1920))
        XCTAssertEqual(left.duration, 2, accuracy: 0.05)
        let (right, _) = try await export(.short, [], crop: 0.9, range: (from: 60, to: 120))
        let a = try await colour(left, at: 1, x: 0.5), b = try await colour(right, at: 1, x: 0.5)
        XCTAssertGreaterThan(a.b, 150); XCTAssertGreaterThan(b.g, 150)
    }

    func testAMutedLayerIsSilentAndSaysSo() async throws {
        let (m, r) = try await export(.draft, [op("layer", ["layer": .str("voice"), "mute": .bool(true)])])
        let loud = try await loudness(m)
        XCTAssertNil(loud)
        XCTAssertFalse(r.warnings.isEmpty)
    }

    /// A plain picture of one colour, as added media.
    private func still(_ hex: UInt32, _ id: String = "m1", alpha: Bool = false) async throws -> VersionMedia {
        let png = Self.dir.appendingPathComponent("\(UUID()).png"), film = png.deletingPathExtension().appendingPathExtension("mp4")
        let ctx = CGContext(data: nil, width: 640, height: 360, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.setFillColor(NSColor(hex: hex).cgColor)
        ctx.fill(CGRect(x: alpha ? 320 : 0, y: 0, width: 640, height: 360))
        try NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!.write(to: png)
        try await StillFilm.make(png, to: film)
        var m = try await VersionMedia.load(id: id, label: "Still", url: film)
        m.picture = png
        return m
    }

    func testAPictureGoesIntoTheFilmAndOverIt() async throws {
        let yellow = try await still(0xffff00)
        XCTAssertGreaterThanOrEqual(yellow.frames(at: 30), 1790)
        let (m, _) = try await export(.draft, [op("insert", ["at": .int(60), "src": .str("m1"), "out": .int(30)]),
                                               op("overlay", ["src": .str("m1"), "at": .int(0), "dur": .int(30), "w": .num(0.4), "x": .num(0.2)])], more: ["m1": yellow])
        XCTAssertEqual(m.duration, 5, accuracy: 0.05)
        let inside = try await colour(m, at: 2.5, x: 0.8), over = try await colour(m, at: 0.5, x: 0.2), beside = try await colour(m, at: 0.5, x: 0.8), after = try await colour(m, at: 1.5, x: 0.2)
        XCTAssertGreaterThan(inside.g, 150); XCTAssertLessThan(inside.b, 90)
        XCTAssertGreaterThan(over.g, 150); XCTAssertLessThan(beside.g, 90); XCTAssertLessThan(after.g, 90)
    }

    func testClearPartsOfAPictureShowTheFilm() async throws {
        let half = try await still(0xffff00, alpha: true)
        let (m, _) = try await export(.draft, [op("overlay", ["src": .str("m1"), "at": .int(0), "dur": .int(60)])], more: ["m1": half])
        let left = try await colour(m, at: 1, x: 0.2), right = try await colour(m, at: 1, x: 0.8)
        XCTAssertLessThan(left.g, 90); XCTAssertGreaterThan(right.g, 150)
    }

    func testAGreenScreenGoes() async throws {
        let green = try await still(0x00b140)
        let (m, _) = try await export(.draft, [op("overlay", ["src": .str("m1"), "at": .int(0), "dur": .int(60), "key": .object(["color": .str("#00b140")])])], more: ["m1": green])
        let c = try await colour(m, at: 1, x: 0.5)
        XCTAssertGreaterThan(c.r, 150); XCTAssertLessThan(c.g, 90)
    }

    func testADissolveShowsBothPicturesAndKeepsTheLength() async throws {
        // Red to blue and green: halfway through, both are there.
        let (m, _) = try await export(.draft, [op("split", ["at": .int(60)]), op("clip", ["clip": .str("k2"), "enter": .object(["type": .str("dissolve"), "dur": .int(30)])])])
        XCTAssertEqual(m.duration, 4, accuracy: 0.05)
        let before = try await colour(m, at: 1.8, x: 0.2), after = try await colour(m, at: 3.5, x: 0.2)
        XCTAssertGreaterThan(before.r, 150); XCTAssertGreaterThan(after.b, 150); XCTAssertLessThan(after.r, 90)
        // The clip before has no red left after its cut, so its film is cut in two places to give the join something to show.
        let (n, _) = try await export(.draft, [op("split", ["at": .int(30)]), op("split", ["at": .int(60)]), op("remove", ["from": .int(30), "to": .int(60)]),
                                               op("clip", ["clip": .str("k3"), "enter": .object(["type": .str("dissolve"), "dur": .int(30)])])])
        let mid = try await colour(n, at: 1.5, x: 0.2)
        XCTAssertGreaterThan(mid.r, 70); XCTAssertGreaterThan(mid.b, 70)
    }

    func testEveryJoinEndsOnTheNewPicture() async throws {
        for j in JOINS {
            let (m, _) = try await export(.draft, [op("split", ["at": .int(60)]), op("clip", ["clip": .str("k2"), "enter": .object(["type": .str(j), "dur": .int(12)])])])
            let c = try await colour(m, at: 2.6, x: 0.2)
            XCTAssertGreaterThan(c.b, 150, j); XCTAssertLessThan(c.r, 90, j)
        }
    }

    func testAHeldPictureStaysAndIsSilent() async throws {
        let (m, _) = try await export(.draft, [op("freeze", ["at": .int(30), "dur": .int(90)])])
        XCTAssertEqual(m.duration, 7, accuracy: 0.05)
        let c = try await colour(m, at: 3.5, x: 0.2)
        XCTAssertGreaterThan(c.r, 150)
        let peaks = await Analysis.peaks(m.url)
        XCTAssertLessThan(peaks[200..<350].max() ?? 1, 0.02); XCTAssertGreaterThan(peaks[450..<550].max() ?? 0, 0.05)
    }

    func testFlipAndSpotlight() async throws {
        let (m, _) = try await export(.draft, [op("clip", ["clip": .str("k1"), "flip": .bool(true)]),
                                               op("overlay", ["kind": .str("spot"), "at": .int(60), "dur": .int(60), "x": .num(0.8), "w": .num(0.3), "h": .num(0.9), "amount": .num(1)])])
        let left = try await colour(m, at: 3, x: 0.2), right = try await colour(m, at: 3, x: 0.8)
        XCTAssertLessThan(left.g, 60, "outside the light it is dark"); XCTAssertGreaterThan(right.b, 150, "the blue side is now on the right")
    }

    func testShapesSizesAndFormats() async throws {
        var o = ExportOptions(); o.shape = .square; o.side = 480; o.codec = .hevc
        let (m, _) = try await export(.custom, [], options: o)
        XCTAssertEqual(m.size, CGSize(width: 480, height: 480))
        o.shape = .portrait; o.codec = .prores
        let (p, r) = try await export(.custom, [], options: o)
        XCTAssertEqual(p.size, CGSize(width: 480, height: 600)); XCTAssertEqual(r.url.pathExtension, "mp4", "the caller names the file")
    }

    func testATallClipFollowsItsPathAndCanKeepTheWholePicture() async throws {
        var o = ExportOptions(); o.fit = .follow
        // Blue is on one side and green on the other in the second half; the path goes from one to the other.
        let path = (0..<120).map { $0 < 90 ? 0.1 : 0.9 }
        let (m, _) = try await export(.short, [], path: path, options: o)
        let a = try await colour(m, at: 2.5, x: 0.5), b = try await colour(m, at: 3.5, x: 0.5)
        XCTAssertGreaterThan(a.b, 150); XCTAssertGreaterThan(b.g, 150)
        o.fit = .soft
        let (w, _) = try await export(.short, [], options: o)
        let left = try await colour(w, at: 3, x: 0.1), right = try await colour(w, at: 3, x: 0.9)
        XCTAssertGreaterThan(left.b, 150); XCTAssertGreaterThan(right.g, 150)
    }

    func testAGIFAndSoundAlone() async throws {
        let m = try await source(), e = try Edit.fresh(base: "v1", fps: m.fps, frames: m.frames)
        let gif = Self.dir.appendingPathComponent("a.gif"), sound = Self.dir.appendingPathComponent("a.m4a"), input = BuildInput(edit: e, sources: ["v1": m])
        _ = try await Exporter.run(input, kind: .gif, range: (from: 0, to: 30), crop: 0.5, to: gif) { _ in }
        let images = try XCTUnwrap(CGImageSourceCreateWithURL(gif as CFURL, nil))
        XCTAssertEqual(CGImageSourceGetCount(images), 15)
        _ = try await Exporter.run(input, kind: .sound, range: nil, crop: 0.5, to: sound) { _ in }
        let asset = AVURLAsset(url: sound), video = try await asset.loadTracks(withMediaType: .video), length = try await asset.load(.duration).seconds
        XCTAssertTrue(video.isEmpty); XCTAssertEqual(length, 4, accuracy: 0.1)
    }

    func testCleaningKeepsTheLengthAndLeavesTheOriginal() async throws {
        let m = try await source()
        let before = try Data(contentsOf: m.url), out = try await Cleaner(root: Self.dir.appendingPathComponent("clean")).clean(m.url, 0.8)
        let length = try await AVURLAsset(url: out).load(.duration).seconds
        XCTAssertEqual(length, m.duration, accuracy: 0.03)
        XCTAssertEqual(try Data(contentsOf: m.url), before)
    }

    @MainActor func testAProjectFileCannotPointMontartAtAFile() async throws {
        let film = try await source().url, lib = Library(root: Self.dir.appendingPathComponent("lib-\(UUID())"))
        let model = Model(library: lib)
        await model.open(urls: [film])
        let p = try XCTUnwrap(model.project), other = Self.dir.appendingPathComponent("other-\(UUID()).mp4")
        try FileManager.default.copyItem(at: film, to: other)
        let m = try await lib.addMedia(other, to: p)
        let kept = await lib.loadMedia(p.store, project: p.ref.id)
        XCTAssertEqual(kept.found.map(\.id), [m.id])
        // The same words in another project, or a bookmark written into the file, open nothing.
        let elsewhere = await lib.loadMedia(p.store, project: "someone-elses")
        XCTAssertTrue(elsewhere.found.isEmpty)
        try p.store.write(.media, .object(["schema": .int(1), "items": .arr([.object(["id": .str("m1"), "name": .str("x"), "bookmark": .str(Bookmark.make(other)!)])])]))
        let planted = await lib.loadMedia(p.store, project: p.ref.id)
        XCTAssertTrue(planted.found.isEmpty)
    }
}
