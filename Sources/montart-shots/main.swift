// Development only, never part of the app.
//   montart-shots icon <folder.iconset>
//   montart-shots play <project or video>...
//   montart-shots shots <work folder> <folder of still pictures>
//   montart-shots live <folder>    the opening and the bird as the app really draws them
// Draws the real views in a window that is never shown, on a made-up project.
import AVFoundation
import AppKit
import MontartCore
import RiveRuntime
import SwiftUI
@testable import MontartUI

// MARK: icon, the plain M

func icon(_ side: Int) -> Data {
    let ctx = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let k = CGFloat(side) / 100
    ctx.translateBy(x: 0, y: CGFloat(side)); ctx.scaleBy(x: k, y: -k)   // the drawing is 100 by 100, top down
    func rgb(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor { NSColor(hex: hex, a).cgColor }
    func round(_ r: CGRect, _ radius: CGFloat) -> CGPath { CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil) }
    ctx.saveGState()
    ctx.addPath(round(CGRect(x: 4, y: 4, width: 92, height: 92), 21)); ctx.clip()
    let gradient = CGGradient(colorsSpace: nil, colors: [rgb(0x3c3d4b), rgb(0x0e0e12)] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(gradient, start: CGPoint(x: 0, y: 4), end: CGPoint(x: 0, y: 96), options: [])
    ctx.restoreGState()
    ctx.addPath(round(CGRect(x: 4.5, y: 4.5, width: 91, height: 91), 20.5))
    ctx.setStrokeColor(rgb(0xffffff, 0.18)); ctx.setLineWidth(1); ctx.strokePath()
    ctx.setFillColor(rgb(0xffffff))
    for x in [22.0, 64.5] { ctx.addPath(round(CGRect(x: x, y: 27, width: 13.5, height: 46), 4.2)); ctx.fillPath() }
    let p = CGMutablePath()
    p.move(to: CGPoint(x: 40, y: 27)); p.addLine(to: CGPoint(x: 60, y: 27))
    p.addQuadCurve(to: CGPoint(x: 61.6, y: 29.8), control: CGPoint(x: 63.2, y: 27))
    p.addLine(to: CGPoint(x: 51.6, y: 47.4))
    p.addQuadCurve(to: CGPoint(x: 48.4, y: 47.4), control: CGPoint(x: 50, y: 50.2))
    p.addLine(to: CGPoint(x: 38.4, y: 29.8))
    p.addQuadCurve(to: CGPoint(x: 40, y: 27), control: CGPoint(x: 36.8, y: 27))
    p.closeSubpath()
    ctx.addPath(p); ctx.setFillColor(rgb(0xff6a5c)); ctx.fillPath()
    return NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
}

// MARK: a made-up film

func picture(_ url: URL) -> CGImage { NSImage(contentsOf: url)!.cgImage(forProposedRect: nil, context: nil, hints: nil)! }

/// Each still is held for `seconds`, slowly pushing in; the sound is short spoken-like bursts.
func film(_ url: URL, _ stills: [CGImage], seconds: Double) async throws {
    try? FileManager.default.removeItem(at: url)
    let size = CGSize(width: 1280, height: 720), fps: Int32 = 30, rate = 48000.0
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    let video = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height])
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: size.width, kCVPixelBufferHeightKey as String: size.height])
    let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000])
    video.expectsMediaDataInRealTime = true; audio.expectsMediaDataInRealTime = true   // or each waits for the other
    writer.add(video); writer.add(audio)
    writer.startWriting(); writer.startSession(atSourceTime: .zero)
    let frames = Int(Double(stills.count) * seconds * Double(fps))
    var format = AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
                                             mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
    var description: CMAudioFormatDescription?
    CMAudioFormatDescriptionCreate(allocator: nil, asbd: &format, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &description)
    let chunk = Int(rate) / Int(fps)
    var noise = SystemRandomNumberGenerator()
    for f in 0..<frames {
        while !video.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &buffer)
        CVPixelBufferLockBaseAddress(buffer!, [])
        let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer!), width: 1280, height: 720, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer!),
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
        let t = Double(f) / Double(fps), i = min(stills.count - 1, Int(t / seconds))
        let grow = 1 + 0.06 * (t / seconds - Double(i))
        ctx.draw(stills[i], in: CGRect(x: -(1280 * (grow - 1)) / 2, y: -(720 * (grow - 1)) / 2, width: 1280 * grow, height: 720 * grow))
        CVPixelBufferUnlockBaseAddress(buffer!, [])
        adaptor.append(buffer!, withPresentationTime: CMTime(value: Int64(f), timescale: fps))

        // Words of about a third of a second, with a longer pause every few.
        let samples: [Float] = (0..<chunk).map { n in
            let s = t + Double(n) / rate
            let speaking = s.truncatingRemainder(dividingBy: 0.45) < 0.32 && s.truncatingRemainder(dividingBy: 4.6) < 3.4
            let loud = speaking ? 0.12 + 0.3 * abs(sin(s * 2.3)) : 0.004
            return Float(loud * (sin(2 * .pi * 180 * s) * 0.6 + (Double(noise.next() % 1000) / 1000 - 0.5)))
        }
        var block: CMBlockBuffer?
        CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: chunk * 4, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: chunk * 4, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
        samples.withUnsafeBytes { _ = CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: $0.count) }
        var sample: CMSampleBuffer?
        CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: description!, sampleCount: chunk,
                                                            presentationTimeStamp: CMTime(value: Int64(f * chunk), timescale: CMTimeScale(rate)), packetDescriptions: nil, sampleBufferOut: &sample)
        while !audio.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(2)) }
        audio.append(sample!)
    }
    video.markAsFinished(); audio.markAsFinished()
    await writer.finishWriting()
    if writer.status != .completed { throw writer.error ?? EditError("the fixture could not be written") }
}

// MARK: drawing off screen

@MainActor func render<V: View>(_ view: V, _ size: CGSize, to url: URL, settle: Double = 1.0) async throws {
    let window = NSWindow(contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: .darkAqua)
    let host = NSHostingView(rootView: view.frame(width: size.width, height: size.height).background(Color.black))
    window.contentView = host                 // never ordered in, so nothing appears on screen
    // Sleeping, not spinning a run loop: thumbnails arrive on the main queue.
    for _ in 0..<Int(settle * 10) { host.needsDisplay = true; host.layoutSubtreeIfNeeded(); host.displayIfNeeded(); try await Task.sleep(for: .milliseconds(100)) }
    host.layoutSubtreeIfNeeded()
    let rep = host.bitmapImageRepForCachingDisplay(in: host.bounds)!
    host.cacheDisplay(in: host.bounds, to: rep)
    try rep.representation(using: .png, properties: [:])!.write(to: url)
    window.contentView = nil
}

/// The bird and the opening are drawn by the graphics card, which `render` cannot see. This keeps a real
/// window underneath the desktop picture, where nobody sees it, and takes pictures of it while it plays.
@MainActor func live(_ out: URL) async throws {
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    NSApplication.shared.setActivationPolicy(.prohibited)
    // The call is gone from the newer SDK but still there on the Mac. An app may always picture its own windows.
    typealias Take = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    guard let symbol = dlsym(dlopen(nil, RTLD_NOW), "CGWindowListCreateImage") else { throw EditError("this Mac cannot picture a window") }
    let take = unsafeBitCast(symbol, to: Take.self)
    func film<V: View>(_ name: String, _ view: V, _ size: CGSize, _ times: [Double]) async throws {
        let window = NSWindow(contentRect: CGRect(origin: CGPoint(x: 40, y: 40), size: size), styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .darkAqua); window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: view.frame(width: size.width, height: size.height).background(Color(hex: 0x1f6f5c)))
        window.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)) - 1)
        window.ignoresMouseEvents = true
        window.orderBack(nil)
        // Hidden windows get no screen refresh, so the bird is stepped by hand, sixty frames a second.
        func birds(_ v: NSView) -> [RiveView] { ((v as? RiveView).map { [$0] } ?? []) + v.subviews.flatMap(birds) }
        try await Task.sleep(for: .milliseconds(400))
        var at = 0
        for t in times {
            while at < Int(t * 60) {
                at += 1
                for b in birds(window.contentView!) { b.advance(delta: 1 / 60); if at >= Int(t * 60) - 1 { b.draw() } }
            }
            try await Task.sleep(for: .milliseconds(80))
            guard let picture = take(.null, 8, UInt32(window.windowNumber), 1)?.takeRetainedValue() else { throw EditError("no picture of the window") }
            try NSBitmapImageRep(cgImage: picture).representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(String(format: "%@-%05.2f.png", name, t)))
        }
        window.orderOut(nil)
    }
    let model = Model(library: Library(root: out.appendingPathComponent("library")))
    let wide = CGSize(width: 1200, height: 750)
    // The green ground is what shows through the open beak.
    try await film("quick", OpeningView(quick: true) {}, wide, [0.3, 0.7, 1.2, 1.6, 2.1, 2.35, 2.5, 2.6, 2.7])
    try await film("full", OpeningView(quick: false) {}, wide, [2.3, 4.2, 5.0, 6.4])
    try await film("welcome", WelcomeView(model: model), wide, [0.5, 2.4])
    try await film("hungry", WelcomeView(model: model, hungry: true), wide, [1.2])
    try await film("busy", BrandView(size: 104, mascot: true, busy: true), CGSize(width: 160, height: 160), [1.0, 1.4])
}

@MainActor func shots(_ work: URL, _ stills: URL) async throws {
    let fm = FileManager.default
    try? fm.removeItem(at: work.appendingPathComponent("library"))
    try fm.createDirectory(at: work.appendingPathComponent("out"), withIntermediateDirectories: true)
    let out = work.appendingPathComponent("out"), size = CGSize(width: 1440, height: 900)
    let still = { (n: String) in picture(stills.appendingPathComponent(n)) }
    let names = try fm.contentsOfDirectory(atPath: stills.path).filter { $0.hasSuffix(".jpg") }.sorted()
    if names.count < 5 { throw CocoaError(.fileNoSuchFile, userInfo: [NSLocalizedDescriptionKey: "the folder needs at least five .jpg pictures"]) }

    let main = work.appendingPathComponent("Harbour Story.mp4"), second = work.appendingPathComponent("Harbour Story cut two.mp4")
    try await film(main, names.map(still), seconds: 5)
    try await film(second, [names[0], names[2], names[1], names[3], names[4]].map(still), seconds: 5)
    var others: [URL] = []
    for (n, name) in [("Devlog", names[2]), ("Tools Review", names[4])] {
        let u = work.appendingPathComponent("\(n).mp4")
        try await film(u, [still(name)], seconds: 2)
        others.append(u)
    }

    let model = Model(library: Library(root: work.appendingPathComponent("library")))
    try await render(RootView(model: model), size, to: out.appendingPathComponent("welcome.png"))
    await model.open(urls: others)
    await model.open(urls: [main])
    await model.open(urls: [second], asVersion: true)
    guard let project = model.project else { throw EditError(model.message ?? "the fixture project did not open") }
    model.view("v1")
    model.startEditingThisVersion()
    for p in model.projects { await model.loadPoster(p) }

    let book = project.book
    try book.create(version: "v1", at: 3.2, text: "The harbour shot can breathe a little longer.", fields: NoteFields(kind: .some("picture")))
    let loud = try book.create(version: "v1", at: 8.4, text: "Voice gets quiet here, bring it up.", fields: NoteFields(end: .some(10.5), kind: .some("voice"), action: .some("louder")))
    try book.create(version: "v1", at: 17.0, text: "Cut this pause.", fields: NoteFields(action: .some("remove")))
    try book.setStatus(try book.create(version: "v1", at: 22.0, text: "Ending lands well."), "fixed", version: "v2")
    let said = "so this is the harbour where the whole story begins and nobody expected what happened next because the boats never came back that winter".split(separator: " ")
    var t = 0.4, words: [Word] = []
    for (i, w) in said.enumerated() { words.append(Word(s: t, e: t + 0.3, t: String(w))); t += i % 7 == 6 ? 1.6 : 0.45 }
    try project.store.write(.words("v1"), wordsJSON(words))
    model.words["v1"] = words
    model.reloadNotes()
    model.edit(.object(["op": .str("split"), "at": .int(300)]))
    model.edit(.object(["op": .str("split"), "at": .int(450)]))
    try await Task.sleep(for: .seconds(1))
    await model.finishAnalysis()

    /// Puts the playhead at `frame` and fills what the player layer cannot give an off-screen drawing.
    func look(_ frame: Int) async throws {
        model.seek(frame)
        await model.refresh()
        guard let m = model.current else { return }
        // The finished picture, with what lies over it, as the player and the export show it.
        let built = try await Builder.build(model.buildInput(model.shown!))
        let g = AVAssetImageGenerator(asset: built.asset)
        g.videoComposition = built.video
        g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
        model.still = try await g.image(at: frameTime(frame, fps: model.fps)).image
        model.setGlow(Model.blur(CIImage(cgImage: model.still!)))
        for i in 0..<60 { await model.thumbs.prime(m.url, Double(i) * m.duration / 60) }
        for n in model.notes { await model.thumbs.prime(m.url, n.at) }
    }
    try await look(255)
    // The timeline asks for frames as it draws; draw once to ask, then again with them in hand.
    for pass in 0..<2 { try await render(RootView(model: model), size, to: out.appendingPathComponent("editor.png"), settle: pass == 0 ? 1.5 : 1.0) }
    model.selectedNote = loud; model.selectedClip = model.shown?.clips.dropFirst().first?.id; model.drawTick += 1
    try await render(RootView(model: model), size, to: out.appendingPathComponent("note.png"))
    model.selectedNote = nil; model.tab = .words
    try await render(RootView(model: model), size, to: out.appendingPathComponent("words.png"))
    model.tab = .sound
    try await render(RootView(model: model), size, to: out.appendingPathComponent("sound.png"))
    model.tab = .text
    model.addText("Winter, 1962", style: "title")
    try await look(270)
    try await render(RootView(model: model), size, to: out.appendingPathComponent("text.png"))
    try await render(RootView(model: model), CGSize(width: 1100, height: 700), to: out.appendingPathComponent("small.png"))
    // Layers: a picture in the corner, a ring, and a clip joined with a dissolve.
    model.tab = .media
    let added = await model.take([stills.appendingPathComponent(names[3]), others[0]])
    print("media added \(added), message \(model.message ?? "none")")
    if added.count == 2 {
        model.edit(.object(["op": .str("overlay"), "src": .str(added[0]), "at": .int(240), "dur": .int(120), "w": .num(0.3), "x": .num(0.8), "y": .num(0.25), "round": .num(0.2), "shadow": .bool(true), "move": .str("pop")]))
        model.edit(.object(["op": .str("overlay"), "kind": .str("ring"), "at": .int(260), "dur": .int(90), "x": .num(0.3), "y": .num(0.5), "w": .num(0.2), "h": .num(0.3)]))
        model.edit(.object(["op": .str("insert"), "at": .int(450), "src": .str(added[1]), "in": .int(0), "out": .int(45)]))
        if let c = model.shown?.placed.first(where: { $0.at == 450 }) { model.edit(.object(["op": .str("clip"), "clip": .str(c.clip.id), "enter": .object(["type": .str("dissolve"), "dur": .int(20)])])) }
        model.selectedClip = nil; model.selectedOverlay = model.shown?.overlays.first?.id
        try await look(290)
        for _ in 0..<2 { try await render(RootView(model: model), size, to: out.appendingPathComponent("layers.png"), settle: 1.2) }
        try await look(459)
        try await render(RootView(model: model), size, to: out.appendingPathComponent("dissolve.png"))
    }
    model.selectedOverlay = nil; model.tab = .text
    for style in ["pop", "karaoke", "glow"] {
        model.edit(.object(["op": .str("captions"), "on": .bool(true), "style": .str(style)]))
        try await look(50)
        try await render(RootView(model: model), size, to: out.appendingPathComponent("captions-\(style).png"))
    }
    for _ in 0..<6 { model.undo(-1) }
    model.tab = .notes
    model.toggleCompare("v2")
    try await Task.sleep(for: .seconds(1))
    let twin = AVAssetImageGenerator(asset: try movieAsset(second))
    model.stillOther = try await twin.image(at: CMTime(seconds: 9, preferredTimescale: 600)).image
    try await render(RootView(model: model), size, to: out.appendingPathComponent("compare.png"))
    model.wipe = true
    try await render(RootView(model: model), size, to: out.appendingPathComponent("wipe.png"))
    model.wipe = false
    model.toggleCompare()
    try await Task.sleep(for: .seconds(1))
    try await render(ExportSheet(model: model), CGSize(width: 500, height: 420), to: out.appendingPathComponent("export-sheet.png"))
    try await render(HelpSheet(model: model), CGSize(width: 980, height: 660), to: out.appendingPathComponent("help-sheet.png"))

    let target = out.appendingPathComponent("export.mp4")
    try? fm.removeItem(at: target)
    let started = Date()
    let result = await model.exportForTest(.draft, to: target)
    let exported = AVURLAsset(url: target)
    let length = try await exported.load(.duration).seconds
    let tracks = try await exported.load(.tracks).map(\.mediaType.rawValue).sorted()
    print("export: \(result == nil ? "FAILED \(model.message ?? "")" : "ok"), \(String(format: "%.2f", length))s of \(String(format: "%.2f", Double(model.total) / model.fps))s, tracks \(tracks), \(String(format: "%.1f", -started.timeIntervalSinceNow))s to make, warnings \(result?.warnings ?? [])")
    print("notes \(model.notes.count), clips \(model.shown?.clips.count ?? 0), words \(model.words["v1"]?.count ?? 0), peaks \(model.peaks.keys.sorted()), cuts \(model.cuts["v1"] ?? [])")
}

/// Really plays projects or videos, muted, and says whether time moved and a picture came out.
@MainActor func play(_ urls: [URL]) async throws -> Bool {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("montart-play-\(UUID())")
    defer { try? FileManager.default.removeItem(at: root) }
    let model = Model(library: Library(root: root))
    model.toggleMute()
    var good = true
    for url in urls {
        await model.open(urls: [url])
        let started = Date()
        model.play()
        var at = 0.0
        while -started.timeIntervalSinceNow < 8, at < 1 { try await Task.sleep(for: .milliseconds(100)); at = model.player.currentTime().seconds }
        let wait = -started.timeIntervalSinceNow
        let item = model.player.currentItem
        let picture = item?.outputs.compactMap { $0 as? AVPlayerItemVideoOutput }.first?.copyPixelBuffer(forItemTime: item!.currentTime(), itemTimeForDisplay: nil) != nil
        let ok = at >= 1 && picture
        good = good && ok
        print("\(ok ? "plays" : "FAILS") \(url.lastPathComponent): one second after \(String(format: "%.1f", wait))s, at \(at), picture \(picture), status \(item?.status.rawValue ?? -1), waiting \(model.player.reasonForWaitingToPlay?.rawValue ?? "no"), error \(item?.error.map { "\($0)" } ?? "none"), \(model.message ?? "")")
        model.pause()
    }
    return good
}

/// Asks the real Montazhier for something on a throwaway project, and prints what it did. Uses the person's own plan.
@MainActor func ask(_ video: URL, _ prompts: [String], out: URL) async throws {
    let root = out.appendingPathComponent("library")
    let model = Model(library: Library(root: root))
    model.clipsRoot = out.appendingPathComponent("clips")
    model.agent.bridge = Bundle.main.executablePath
    await useCodex(model)
    model.toggleMute()
    await model.open(urls: [video])
    if let w = parseWords((try? JSON.parse(Data(contentsOf: video.appendingPathExtension("words.json")))) ?? nil) { model.words["v1"] = w }
    await model.finishAnalysis()
    model.side = true; model.tab = .helper
    for p in prompts {
        if p == "check:" {
            let started = Date(), found = try await model.checkFilm()
            print(found.map { "\(clockText(Double($0.from) / model.fps)) to \(clockText(Double($0.to) / model.fps)) \($0.text)" }.joined(separator: "\n"))
            print("\(found.count) found in \(Int(-started.timeIntervalSinceNow))s"); continue
        }
        if p.hasPrefix("note:") { model.draft = String(p.dropFirst(5)); model.submitNote(); print("wrote a note"); continue }
        let from = model.agent.lines.count, started = Date()
        model.agent.ask(p)
        while model.agent.busy, -started.timeIntervalSinceNow < 240 { try await Task.sleep(for: .milliseconds(200)) }
        for l in model.agent.lines.dropFirst(from) { print("[\(l.kind)] \(l.text)") }
        print("took \(Int(-started.timeIntervalSinceNow))s, still busy \(model.agent.busy)")
    }
    print(model.filmFacts(model.state!.edit))
    print("rules: \(model.style.rules.map(\.text))")
    let g = AVAssetImageGenerator(asset: model.player.currentItem!.asset)
    g.videoComposition = model.player.currentItem!.videoComposition
    model.still = try await g.image(at: CMTime(seconds: 1, preferredTimescale: 600)).image
    model.setGlow(Model.blur(CIImage(cgImage: model.still!)))
    try await render(RootView(model: model), CGSize(width: 1440, height: 900), to: out.appendingPathComponent("helper.png"), settle: 1.5)
    model.agent.quit()
}

/// A new video from an idea, all the way to a film, with the real Montazhier.
@MainActor func make(_ prompts: [String], tall: Bool, out: URL) async throws {
    let model = Model(library: Library(root: out.appendingPathComponent("library")))
    model.clipsRoot = out.appendingPathComponent("clips")
    model.agent.bridge = Bundle.main.executablePath
    await useCodex(model)
    model.toggleMute()
    await model.accounts.refresh()
    print("credits left \(model.accounts.left ?? -1), voices \(model.accounts.voices.count)")
    model.newStory(tall: tall)
    for (n, p) in prompts.enumerated() {
        let from = model.agent.lines.count, started = Date()
        model.agent.ask(p)
        while model.agent.busy, -started.timeIntervalSinceNow < 400 { try await Task.sleep(for: .milliseconds(200)) }
        for l in model.agent.lines.dropFirst(from) { print("[\(l.kind)] \(l.text)") }
        print("took \(Int(-started.timeIntervalSinceNow))s, busy \(model.agent.busy)")
        if model.showStory { try await render(RootView(model: model), CGSize(width: 1440, height: 900), to: out.appendingPathComponent("cards\(n).png"), settle: 1.5) }
    }
    if model.showStory { let s = Date(); try await model.makeFilm(); print("made in \(Int(-s.timeIntervalSinceNow))s") }
    print("film \(clockText(Double(model.total) / model.fps)), versions \(model.project?.versions.map(\.url.path) ?? []), words \(model.words[model.viewing]?.count ?? 0), message \(model.message ?? "none")")
    print("layers \(model.layers), sounds made \(model.shelf.made), speaker \(model.draftStory?.story.speaker ?? ""), music \(model.draftStory?.story.music ?? "")")
    if model.project != nil {
        await model.finishAnalysis()
        for pr in try await model.checkFilm() { print("check: \(clockText(Double(pr.from) / model.fps)) \(pr.text)") }
        model.tab = .sound
        try await render(RootView(model: model), CGSize(width: 1440, height: 900), to: out.appendingPathComponent("editor.png"), settle: 2)
    }
    await model.accounts.refresh()
    print("credits left \(model.accounts.left ?? -1)")
    model.agent.quit()
}

/// Opens a throwaway project to agents from outside until the file `done` appears in the folder, then draws what they left.
@MainActor func door(_ video: URL, out: URL) async throws {
    let root = out.appendingPathComponent("library"), done = out.appendingPathComponent("done")
    let model = Model(library: Library(root: root))
    model.clipsRoot = out.appendingPathComponent("clips")
    model.toggleMute()
    await model.open(urls: [video])
    await model.finishAnalysis()
    model.accounts.letIn(true)
    print("open \(model.accounts.outside) \(model.accounts.trouble ?? "")"); fflush(stdout)
    let started = Date()
    while !FileManager.default.fileExists(atPath: done.path), -started.timeIntervalSinceNow < 420 { try await Task.sleep(for: .milliseconds(200)) }
    for h in model.state!.history { print("step by \(h.by): \(h.label)") }
    print(model.filmFacts(model.state!.edit))
    model.side = true; model.tab = .helper
    // Off screen the player draws nothing, so the picture under the playhead is put there as a still.
    let g = AVAssetImageGenerator(asset: model.player.currentItem!.asset)
    g.videoComposition = model.player.currentItem!.videoComposition
    model.still = try await g.image(at: CMTime(seconds: 1.6, preferredTimescale: 600)).image
    model.setGlow(Model.blur(CIImage(cgImage: model.still!)))
    try await render(RootView(model: model), CGSize(width: 1440, height: 900), to: out.appendingPathComponent("door.png"), settle: 1.5)
    try await render(AccountsView(model: model, accounts: model.accounts) {}, CGSize(width: 480, height: 640), to: out.appendingPathComponent("accounts.png"), settle: 3)
    model.accounts.letIn(false)
}

/// The screens before a film exists.
@MainActor func starts(_ out: URL) async throws {
    let model = Model(library: Library(root: out.appendingPathComponent("library")))
    try await render(RootView(model: model), CGSize(width: 1100, height: 720), to: out.appendingPathComponent("welcome.png"), settle: 1)
    await model.accounts.refresh()
    try await render(AccountsView(model: model, accounts: model.accounts) {}, CGSize(width: 480, height: 470), to: out.appendingPathComponent("accounts.png"), settle: 3)
    model.newStory()
    try await render(RootView(model: model), CGSize(width: 1100, height: 720), to: out.appendingPathComponent("new.png"), settle: 1)
}

/// With MONTART_CODEX=1 the helper runs on the Codex sign-in this Mac already has. For trying things out here only; the app never does this.
@MainActor func useCodex(_ model: Model) async {
    guard ProcessInfo.processInfo.environment["MONTART_CODEX"] == "1", let codex = ChatGPT.find(), let chat = model.accounts.assistants.compactMap({ $0 as? ChatGPT }).first else { return }
    let set = (try? String(contentsOfFile: NSHomeDirectory() + "/.codex/config.toml", encoding: .utf8)) ?? ""
    let others = Set(set.split(separator: "\n").filter { $0.hasPrefix("[mcp_servers.") }.compactMap { $0.dropFirst(13).split(whereSeparator: { ".]".contains($0) }).first })
    chat.launch = { .init(path: codex, model: nil, key: "", env: [:], settings: others.map { "mcp_servers.\($0).enabled=false" }) }
    model.accounts.choose("chatgpt")
}

/// The Studio's pages, with the scripts run by the Montart built beside this tool.
@MainActor func studio(_ out: URL) async throws {
    try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("studio-shots-\(UUID())")
    defer { try? FileManager.default.removeItem(at: root) }
    let model = Model(library: Library(root: root)), size = CGSize(width: 1440, height: 900)
    model.studio = Studio(model: model, program: URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().appendingPathComponent("Montart"))
    model.newScript()
    try await render(RootView(model: model), size, to: out.appendingPathComponent("studio-start.png"), settle: 6)
    model.studio.write("""
    film({ size: [1920, 1080], fps: 30, length: 4, tempo: 120, background: '#f3efe6' });
    // What can be changed without touching the script.
    const accent = color('accent', '#ff6a5c'), headline = words('headline', 'Made in Montart'), size = number('type_size', 190, 80, 300);
    cut(2); marker(1, 'The title lands');
    draw(t => {
      circle({ x: ramp(t, 0, 1, 300, 1500), y: 300, r: 180, fill: accent });
      text(headline, { y: 640, size: size, fill: '#1b1a18', reveal: { how: 'rise', by: 'letter', k: ramp(t, 0.2, 1.2, 0, 1, 'linear') } });
      line([330, 800], [1590, 800], { stroke: '#1b1a18', width: 10, trim: [0, ramp(t, 0.6, 1.6)] });
      if (t > 2) text('Off the edge it goes', { x: 1800, y: 940, size: 70, fill: '#8a857a' });
    });
    """)
    try await model.studio.read()
    model.studio.seek(2.5)
    _ = try await model.studio.check()
    try await Task.sleep(for: .seconds(1))
    for side in StudioView.Side.allCases {
        try await render(ZStack { Color.black; StudioView(model: model, studio: model.studio, agent: model.agent, side: side) }.foregroundStyle(Color(hex: 0xf4f4f5)).environment(\.colorScheme, .dark).tint(.coral),
                         size, to: out.appendingPathComponent("studio-\(side).png"), settle: 1.2)
    }
    model.studio.write("film({}); draw(t => circel({}));")
    try? await model.studio.read(); model.studio.look()
    try await Task.sleep(for: .seconds(1))
    try await render(RootView(model: model), size, to: out.appendingPathComponent("studio-mistake.png"))
}

let arguments = CommandLine.arguments
if arguments.count == 3, arguments[1] == "starts" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in do { try await starts(URL(fileURLWithPath: arguments[2])); exit(0) } catch { print("failed: \(error)"); exit(1) } }
    app.run()
}
if arguments.count == 3, arguments[1] == "studio" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in do { try await studio(URL(fileURLWithPath: arguments[2])); exit(0) } catch { print("failed: \(error)"); exit(1) } }
    app.run()
}
if arguments.count == 4, arguments[1] == "door" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in do { try await door(URL(fileURLWithPath: arguments[2]), out: URL(fileURLWithPath: arguments[3])); exit(0) } catch { print("failed: \(error)"); exit(1) } }
    app.run()
}
if arguments.count >= 5, arguments[1] == "make" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in
        do { try await make(Array(arguments.dropFirst(4)), tall: arguments[3] == "tall", out: URL(fileURLWithPath: arguments[2])); exit(0) }
        catch { print("failed: \(error.localizedDescription)"); exit(1) }
    }
    app.run()
}
if let i = arguments.firstIndex(of: "--mcp") { Bridge.run(arguments.indices.contains(i + 1) ? arguments[i + 1] : nil) }
if arguments.count >= 5, arguments[1] == "ask" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in
        do { try await ask(URL(fileURLWithPath: arguments[2]), Array(arguments.dropFirst(4)), out: URL(fileURLWithPath: arguments[3])); exit(0) }
        catch { print("failed: \(error.localizedDescription)"); exit(1) }
    }
    app.run()
} else if arguments.count == 3, arguments[1] == "icon" {
    let folder = URL(fileURLWithPath: arguments[2])
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for points in [16, 32, 128, 256, 512] {
        try icon(points).write(to: folder.appendingPathComponent("icon_\(points)x\(points).png"))
        try icon(points * 2).write(to: folder.appendingPathComponent("icon_\(points)x\(points)@2x.png"))
    }
} else if arguments.count == 3, arguments[1] == "live" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in do { try await live(URL(fileURLWithPath: arguments[2])); exit(0) } catch { print("failed: \(error)"); exit(1) } }
    app.run()
} else if arguments.count == 4, arguments[1] == "shots" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)   // no Dock icon, never takes focus
    Task { @MainActor in
        do { try await shots(URL(fileURLWithPath: arguments[2]), URL(fileURLWithPath: arguments[3])); exit(0) }
        catch { print("failed: \(error.localizedDescription)"); exit(1) }
    }
    app.run()
} else if arguments.count >= 3, arguments[1] == "play" {
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in
        do { exit(try await play(arguments.dropFirst(2).map { URL(fileURLWithPath: $0) }) ? 0 : 1) }
        catch { print("failed: \(error.localizedDescription)"); exit(1) }
    }
    app.run()
} else {
    print("montart-shots icon <folder.iconset> | play <project or video>... | shots <work folder> <stills folder>")
    exit(2)
}
