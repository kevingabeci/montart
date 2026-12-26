// Draws story cards and speaks their words with the Mac's own voice, on this Mac only.
import AVFoundation
import AppKit
import MontartCore

struct Spoken: Sendable { var samples: [Float] = []; var words: [Word] = []; var seconds: Double { Double(samples.count) / 48000 } }

enum StoryRender {
    static let fps = 30

    // MARK: drawing

    /// One card at `t` seconds. `length` is how long the card lasts.
    static func draw(_ c: StoryCard, at t: Double, length: Double, size: CGSize, pictures: [String: CGImage], in ctx: CGContext) {
        let short = min(size.width, size.height)
        let colors = (c.back.count > 1 ? c.back : [c.back[0], c.back[0]]).map { NSColor(hexText: $0).cgColor }
        ctx.saveGState()
        ctx.clip(to: CGRect(origin: .zero, size: size))
        if let g = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: colors as CFArray, locations: [0, 1]) {
            ctx.drawLinearGradient(g, start: CGPoint(x: 0, y: size.height), end: CGPoint(x: size.width * 0.3, y: 0), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        }
        for item in c.items {
            let since = t - item.at
            if since < 0 { continue }
            let a = item.move == "none" ? 1 : min(1, since / 0.45), ease = 1 - pow(1 - a, 3), along = length > 0 ? min(1, t / length) : 0
            var alpha = 1.0, scale = 1.0, dx = item.dx * along * size.width, dy = -item.dy * along * size.height
            switch item.move {
            case "fade": alpha = ease
            case "pop": alpha = min(1, a * 3); scale = 0.5 + 0.5 * (1 + 2.7 * pow(a - 1, 3) + 1.7 * pow(a - 1, 2))
            case "rise": alpha = ease; dy -= (1 - ease) * size.height * 0.08
            case "left": alpha = min(1, a * 3); dx -= (1 - ease) * size.width * 0.5
            case "right": alpha = min(1, a * 3); dx += (1 - ease) * size.width * 0.5
            default: break
            }
            var center = CGPoint(x: item.x * size.width, y: (1 - item.y) * size.height)
            if !item.points.isEmpty {
                let xs = item.points.map { $0[0] }, ys = item.points.map { $0[1] }
                center = CGPoint(x: (xs.min()! + xs.max()!) / 2 * size.width, y: (1 - (ys.min()! + ys.max()!) / 2) * size.height)
            }
            ctx.saveGState()
            ctx.setAlpha(alpha)
            ctx.translateBy(x: center.x + dx, y: center.y + dy)
            if item.turn != 0 { ctx.rotate(by: -item.turn * along * .pi / 180) }
            ctx.scaleBy(x: scale, y: scale)
            let color = NSColor(hexText: item.color).cgColor
            let wide = CGFloat(item.w) * size.width, tall = CGFloat(item.h) * size.height
            var box = CGRect(x: -wide / 2, y: -tall / 2, width: wide, height: tall)
            // A bar grows along its long side, from the left or from the bottom.
            if item.move == "grow" { if box.width >= box.height { box.size.width *= ease } else { box.size.height *= ease } }
            func paint(_ path: CGPath) {
                ctx.addPath(path)
                if item.stroke > 0 { ctx.setStrokeColor(color); ctx.setLineWidth(item.stroke * short); ctx.setLineCap(.round); ctx.setLineJoin(.round); ctx.strokePath() }
                else { ctx.setFillColor(color); ctx.fillPath() }
            }
            switch item.kind {
            case "box":
                let r = min(box.width, box.height) / 2 * item.round
                paint(CGPath(roundedRect: box, cornerWidth: r, cornerHeight: r, transform: nil))
            case "circle":
                let d = item.w * size.width * (item.move == "grow" ? ease : 1)
                paint(CGPath(ellipseIn: CGRect(x: -d / 2, y: -d / 2, width: d, height: d), transform: nil))
            case "line", "shape":
                let pts = item.points.map { CGPoint(x: $0[0] * size.width - center.x, y: (1 - $0[1]) * size.height - center.y) }
                let p = CGMutablePath()
                p.move(to: pts[0])
                if item.kind == "line" && item.move == "grow" {
                    // The line draws itself.
                    var left = zip(pts, pts.dropFirst()).reduce(0) { $0 + hypot($1.1.x - $1.0.x, $1.1.y - $1.0.y) } * ease
                    for (a, b) in zip(pts, pts.dropFirst()) where left > 0 {
                        let l = hypot(b.x - a.x, b.y - a.y), k = l > 0 ? min(1, left / l) : 1
                        p.addLine(to: CGPoint(x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k)); left -= l
                    }
                } else { p.addLines(between: pts) }
                if item.kind == "shape" { p.closeSubpath() }
                paint(p)
            case "picture":
                if let image = pictures[item.file] {
                    let k = min(item.w * size.width / CGFloat(image.width), item.h * size.height / CGFloat(image.height))
                    let r = CGRect(x: -CGFloat(image.width) * k / 2, y: -CGFloat(image.height) * k / 2, width: CGFloat(image.width) * k, height: CGFloat(image.height) * k)
                    let round = min(r.width, r.height) / 2 * item.round
                    ctx.addPath(CGPath(roundedRect: r, cornerWidth: round, cornerHeight: round, transform: nil)); ctx.clip()
                    ctx.interpolationQuality = .high
                    ctx.draw(image, in: r)
                }
            default:
                let (s, rect) = letters(item, since: since, size: size)
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
                let wide = CGFloat(item.w) * size.width
                s.draw(with: CGRect(x: -wide / 2, y: -rect.height / 2, width: wide, height: rect.height), options: [.usesLineFragmentOrigin, .usesFontLeading])
                NSGraphicsContext.restoreGraphicsState()
            }
            ctx.restoreGState()
        }
        ctx.restoreGState()
    }

    static func letters(_ item: StoryItem, since: Double, size: CGSize) -> (NSAttributedString, CGRect) {
        var text = item.text
        if let n = item.count {
            let f = NumberFormatter()
            f.numberStyle = .decimal; f.locale = Locale(identifier: "en_US")
            f.maximumFractionDigits = n == n.rounded() ? 0 : 1
            let k = 1 - pow(1 - min(1, max(0, since) / 1.2), 3)
            text = text.replacingOccurrences(of: "{n}", with: f.string(from: NSNumber(value: k >= 1 ? n : n == n.rounded() ? (n * k).rounded() : n * k)) ?? "")
        }
        let p = NSMutableParagraphStyle()
        p.alignment = .center
        p.lineHeightMultiple = 0.95
        let s = NSMutableAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: item.size * min(size.width, size.height), weight: item.bold ? .heavy : .medium),
                                                                    .foregroundColor: NSColor(hexText: item.color), .paragraphStyle: p])
        if item.move == "type" {
            let shown = min(text.count, Int(since * 26) + 1)
            let from = text.index(text.startIndex, offsetBy: shown).utf16Offset(in: text)
            s.addAttribute(.foregroundColor, value: NSColor.clear, range: NSRange(location: from, length: s.length - from))
        }
        return (s, s.boundingRect(with: CGSize(width: item.w * size.width, height: 1e5), options: [.usesLineFragmentOrigin, .usesFontLeading]))
    }

    /// Text that would run off the picture, said plainly so the agent can mend it before anyone sees it.
    static func faults(_ s: Story) -> [String] {
        let size = CGSize(width: s.size.w, height: s.size.h)
        return s.cards.flatMap { c in
            c.items.filter { $0.kind == "text" }.compactMap { t in
                var whole = t; whole.move = "none"
                let b = letters(whole, since: 99, size: size).1
                let r = CGRect(x: t.x * size.width - b.width / 2, y: t.y * size.height - b.height / 2, width: b.width, height: b.height)
                return CGRect(origin: .zero, size: size).insetBy(dx: size.width * 0.02, dy: size.height * 0.02).contains(r) ? nil : "\(c.id): the text \"\(t.text.prefix(40))\" runs off the picture"
            }
        }
    }

    static func still(_ s: Story, _ c: StoryCard, at t: Double, length: Double, width: Int, pictures: [String: CGImage]) -> CGImage? {
        let size = CGSize(width: width, height: width * s.size.h / s.size.w)
        guard let ctx = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        draw(c, at: t, length: length, size: size, pictures: pictures, in: ctx)
        return ctx.makeImage()
    }

    /// About how long a card lasts before its words have been spoken.
    static func guess(_ c: StoryCard, voice: Bool = true) -> Double {
        let said = Double(c.say.split(separator: " ").count) / 2.3 + 0.6
        // A chosen length is the least a card lasts: its words are never cut short.
        if let h = c.hold { return voice && !blank(c.say) ? max(h, said) : h }
        return max(2, said, (c.items.map(\.at).max() ?? 0) + 1.2)
    }

    // MARK: voice

    static var voice: AVSpeechSynthesisVoice? {
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.hasPrefix("en") }
        return all.first { $0.quality == .premium } ?? all.first { $0.quality == .enhanced } ?? all.first { $0.name == "Samantha" } ?? AVSpeechSynthesisVoice(language: "en-US")
    }

    @MainActor static func speak(_ text: String) async throws -> Spoken {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return Spoken() }
        let u = AVSpeechUtterance(string: text)
        u.voice = voice
        let synth = AVSpeechSynthesizer(), box = VoiceBox(text)
        let done: Spoken = try await withCheckedThrowingContinuation { c in
            box.finish = { c.resume(with: $0) }
            synth.delegate = box
            synth.write(u) { box.add($0) }
            // A voice that never answers must not hold up the film for ever.
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { box.end(EditError("the Mac's voice did not answer")) }
        }
        withExtendedLifetime((synth, box)) {}
        return done
    }

    // MARK: the film

    /// Several jobs at a time, never more than ElevenLabs takes from one person.
    private static func each<T: Sendable>(_ jobs: [@Sendable () async throws -> T], done: @escaping @Sendable (Int) -> Void) async throws -> [T] {
        try await withThrowingTaskGroup(of: (Int, T).self) { group in
            var out = [T?](repeating: nil, count: jobs.count), next = 0, finished = 0
            func add() { if next < jobs.count { let n = next, job = jobs[n]; next += 1; group.addTask { (n, try await job()) } } }
            for _ in 0..<3 { add() }
            while let (n, v) = try await group.next() { out[n] = v; finished += 1; done(finished); add() }
            return out.map { $0! }
        }
    }

    /// Speaks, mixes and draws the film. The voice, music and effects are also kept apart beside it, so each has its own volume in the editor.
    @MainActor static func film(_ s: Story, shelf: SoundShelf, pictures: [String: CGImage], to url: URL, progress: @escaping @Sendable (Double) -> Void) async throws -> [Word] {
        if s.cards.isEmpty { throw EditError("there are no cards yet") }
        var spoken = [Spoken](repeating: Spoken(), count: s.cards.count)
        if s.voice && s.speaker == "mac" {
            for (i, c) in s.cards.enumerated() { try Task.checkCancellation(); spoken[i] = try await speak(c.say); progress(0.25 * Double(i + 1) / Double(s.cards.count)) }
        } else if s.voice {
            let speaker = s.speaker, count = Double(s.cards.count)
            // The same words twice are asked for once.
            var texts: [String] = []
            for c in s.cards where !blank(c.say) && !texts.contains(c.say) { texts.append(c.say) }
            let made = try await each(texts.map { t in { @Sendable in
                let v = try await shelf.voice(t, speaker: speaker)
                return Spoken(samples: try SoundShelf.samples(shelf.url(v.file)).l, words: v.words)
            } }) { n in progress(0.25 * Double(n) / count) }
            for (i, c) in s.cards.enumerated() { if let n = texts.firstIndex(of: c.say) { spoken[i] = made[n] } }
        }

        var words: [Word] = [], spans: [Span] = [], frame = 0
        for (i, c) in s.cards.enumerated() {
            let v = spoken[i], last = (c.items.map(\.at).max() ?? 0) + 1.2
            let seconds = max(c.hold ?? 0, v.seconds > 0 ? v.seconds + 0.45 : c.hold ?? max(guess(c), last), c.hold == nil ? min(last, 60) : 0)
            let count = max(15, Int((seconds * Double(fps)).rounded(.up))), at = Double(frame) / Double(fps) + 0.15
            words += v.words.map { Word(s: $0.s + at, e: $0.e + at, t: $0.t) }
            spans.append(Span(card: c, from: frame, count: count))
            frame += count
        }
        let total = frame, length = Double(total) / Double(fps)

        struct Want: Hashable { var text: String; var seconds: Double }
        var wants: [Want] = []
        if s.effects { for c in s.cards { for x in c.sounds { let w = Want(text: x.text, seconds: x.seconds); if !wants.contains(w) { wants.append(w) } } } }
        let found = try await each(wants.map { w in { @Sendable in shelf.url(try await shelf.effect(w.text, seconds: w.seconds)) } }) { n in progress(0.25 + 0.1 * Double(n) / Double(wants.count)) }
        let effects = Dictionary(uniqueKeysWithValues: zip(wants, found))
        let music = s.music.isEmpty ? nil : shelf.url(try await shelf.music(s.music, seconds: length))
        progress(0.4)
        try Task.checkCancellation()

        let plan = spans, spokenNow = spoken
        let job = Task.detached(priority: .userInitiated) {
            var placed: [(url: URL, at: Double, volume: Double)] = []
            if s.effects { for p in plan { for x in p.card.sounds { if let u = effects[Want(text: x.text, seconds: x.seconds)] { placed.append((u, Double(p.from) / Double(fps) + x.at, x.volume)) } } } }
            let mix = try Mix(count: total * 48000 / fps, voices: zip(plan, spokenNow).map { ($0.from * 48000 / fps + 7200, $1.samples) }, music: music, effects: placed)
            try Task.checkCancellation()
            let folder = Library.stemFolder(url)
            for (name, sound) in mix.layers { try Mix.write(sound, to: folder.appendingPathComponent(name + ".m4a")) }
            try await write(s, plan, total, mix.all, pictures, url, progress)
        }
        try await withTaskCancellationHandler { try await job.value } onCancel: { job.cancel() }
        return words
    }
    static func blank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    struct Span: Sendable { var card: StoryCard; var from: Int; var count: Int }

    private static func write(_ s: Story, _ spans: [Span], _ total: Int, _ sound: Mix.Sound, _ pictures: [String: CGImage], _ url: URL,
                              _ progress: @escaping (Double) -> Void) async throws {
        let w = s.size.w, h = s.size.h, size = CGSize(width: w, height: h)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let video = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 14_000_000]])
        let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: video, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h])
        let audio = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
        video.expectsMediaDataInRealTime = true; audio.expectsMediaDataInRealTime = true
        writer.add(video); writer.add(audio)
        guard writer.startWriting() else { throw writer.error ?? EditError("cannot write the film") }
        writer.startSession(atSourceTime: .zero)
        var format = AudioStreamBasicDescription(mSampleRate: 48000, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked,
                                                 mBytesPerPacket: 8, mFramesPerPacket: 1, mBytesPerFrame: 8, mChannelsPerFrame: 2, mBitsPerChannel: 32, mReserved: 0)
        var about: CMAudioFormatDescription?
        CMAudioFormatDescriptionCreate(allocator: nil, asbd: &format, layoutSize: 0, layout: nil, magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &about)
        let chunk = 48000 / fps
        func ready(_ i: AVAssetWriterInput) async throws {
            var waited = 0
            if Task.isCancelled { writer.cancelWriting(); throw CancellationError() }
            while !i.isReadyForMoreMediaData {
                if Task.isCancelled { writer.cancelWriting(); throw CancellationError() }
                waited += 1
                if waited > 10_000 || writer.status == .failed { throw writer.error ?? EditError("writing the film got stuck") }
                try await Task.sleep(for: .milliseconds(2))
            }
        }
        for (n, span) in spans.enumerated() {
            let length = Double(span.count) / Double(fps)
            for i in 0..<span.count {
                let f = span.from + i, t = Double(i) / Double(fps)
                try await ready(video)
                var made: CVPixelBuffer?
                guard let pool = pixels.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let px = made else { throw EditError("no room to draw the film") }
                CVPixelBufferLockBaseAddress(px, [])
                if let ctx = CGContext(data: CVPixelBufferGetBaseAddress(px), width: w, height: h, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(px),
                                       space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) {
                    autoreleasepool {
                        let k = min(1, t / 0.4), e = k * k * (3 - 2 * k)
                        func now() { draw(span.card, at: t, length: length, size: size, pictures: pictures, in: ctx) }
                        func before() { let b = spans[n - 1], l = Double(b.count) / Double(fps); draw(b.card, at: l, length: l, size: size, pictures: pictures, in: ctx) }
                        if n == 0 || k >= 1 || span.card.join == "cut" { now() }
                        else if span.card.join == "push" {
                            ctx.saveGState(); ctx.translateBy(x: -e * size.width, y: 0); before(); ctx.restoreGState()
                            ctx.translateBy(x: (1 - e) * size.width, y: 0); now()
                        } else if span.card.join == "wipe" {
                            before(); ctx.clip(to: CGRect(x: 0, y: 0, width: size.width * e, height: size.height)); now()
                        } else {
                            before(); ctx.setAlpha(e); ctx.beginTransparencyLayer(auxiliaryInfo: nil); now(); ctx.endTransparencyLayer()
                        }
                    }
                }
                CVPixelBufferUnlockBaseAddress(px, [])
                if !pixels.append(px, withPresentationTime: CMTime(value: Int64(f), timescale: Int32(fps))) { throw writer.error ?? EditError("writing the film failed") }
                try await ready(audio)
                var part = [Float](repeating: 0, count: chunk * 2)
                for k in 0..<chunk where f * chunk + k < sound.l.count { part[k * 2] = sound.l[f * chunk + k]; part[k * 2 + 1] = sound.r[f * chunk + k] }
                var block: CMBlockBuffer?, sample: CMSampleBuffer?
                CMBlockBufferCreateWithMemoryBlock(allocator: nil, memoryBlock: nil, blockLength: chunk * 8, blockAllocator: nil, customBlockSource: nil, offsetToData: 0, dataLength: chunk * 8, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
                _ = part.withUnsafeBytes { CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: chunk * 8) }
                CMAudioSampleBufferCreateReadyWithPacketDescriptions(allocator: nil, dataBuffer: block!, formatDescription: about!, sampleCount: chunk, presentationTimeStamp: CMTime(value: Int64(f * chunk), timescale: 48000), packetDescriptions: nil, sampleBufferOut: &sample)
                if !audio.append(sample!) { throw writer.error ?? EditError("writing the sound failed") }
                if f % 15 == 0 { progress(0.4 + 0.6 * Double(f) / Double(total)) }
            }
        }
        video.markAsFinished(); audio.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? EditError("writing the film failed") }
    }
}

/// Gathers what the Mac's voice says, as 48 kHz sound with the time of each word.
private final class VoiceBox: NSObject, AVSpeechSynthesizerDelegate, @unchecked Sendable {
    var finish: ((Result<Spoken, Error>) -> Void)?
    private let text: String, lock = NSLock()
    private var out = Spoken(), marks: [(Double, NSRange)] = [], converter: AVAudioConverter?, rate = 22050.0, taken = 0.0
    private let target = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 48000, channels: 1, interleaved: false)!
    init(_ t: String) { text = t }

    func add(_ b: AVAudioBuffer) {
        guard let pcm = b as? AVAudioPCMBuffer else { return }
        if pcm.frameLength == 0 { end(nil); return }
        lock.lock(); defer { lock.unlock() }
        if converter == nil { converter = AVAudioConverter(from: pcm.format, to: target); rate = pcm.format.sampleRate }
        taken += Double(pcm.frameLength)
        guard let converter, let made = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: AVAudioFrameCount(Double(pcm.frameLength) * 48000 / rate) + 64) else { return }
        var given = false
        converter.convert(to: made, error: nil) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true; status.pointee = .haveData; return pcm
        }
        if let p = made.floatChannelData?[0] { out.samples += UnsafeBufferPointer(start: p, count: Int(made.frameLength)) }
    }
    /// The voice says which word is next as it hands over the sound, so what has arrived is when the word starts.
    func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString r: NSRange, utterance: AVSpeechUtterance) {
        lock.lock(); defer { lock.unlock() }
        marks.append((taken / rate, r))
    }
    func end(_ error: Error?) {
        lock.lock()
        guard let f = finish else { lock.unlock(); return }
        finish = nil
        let whole = text as NSString, length = Double(out.samples.count) / 48000
        let at = marks.filter { $0.0 <= length && $0.1.location + $0.1.length <= whole.length }.sorted { $0.0 < $1.0 }
        for (i, m) in at.enumerated() {
            // Take the full stop or comma that follows along with the word.
            var r = m.1
            while r.location + r.length < whole.length, ".,!?;:".contains(whole.substring(with: NSRange(location: r.location + r.length, length: 1))) { r.length += 1 }
            let next = i + 1 < at.count ? at[i + 1].0 : length
            let word = whole.substring(with: r).trimmingCharacters(in: .whitespacesAndNewlines)
            if !word.isEmpty { out.words.append(Word(s: m.0, e: max(m.0 + 0.05, min(next, m.0 + 1.2)), t: word)) }
        }
        let result = out
        lock.unlock()
        f(error.map { .failure($0) } ?? .success(result))
    }
}

extension NSColor { convenience init(hexText: String) { self.init(hex: UInt32(hexText.dropFirst(), radix: 16) ?? 0xffffff) } }
