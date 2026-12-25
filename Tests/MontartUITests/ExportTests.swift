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

    private func export(_ kind: ExportKind, _ ops: [JSON], crop: Double = 0.5, range: (from: Int, to: Int)? = nil) async throws -> (media: VersionMedia, result: ExportResult) {
        let m = try await source()
        var e = try Edit.fresh(base: "v1", fps: m.fps, frames: m.frames)
        for op in ops { e = try e.apply(op).edit }
        let out = Self.dir.appendingPathComponent("\(UUID()).mp4")
        let result = try await Exporter.run(BuildInput(edit: e, sources: ["v1": m]), kind: kind, range: range, crop: crop, to: out) { _ in }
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
}
