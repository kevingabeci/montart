// Records the screen or a window, with the microphone, the Mac's own sound and the camera, and opens it as a film.
// macOS itself asks what may be recorded; Montart sees only what is picked there. Everything is written to this Mac.
import AppKit
import AVFoundation
import MontartCore
import ScreenCaptureKit
import SwiftUI

/// One file being written at a steady rate. All of it runs on the recorder's queue.
private final class Tape {
    let url: URL
    private let writer: AVAssetWriter
    private let picture: AVAssetWriterInput?, sound: AVAssetWriterInput?
    private let pixels: AVAssetWriterInputPixelBufferAdaptor?
    private var last: CVPixelBuffer?, count: Int64 = 0
    static let rate: Int32 = 30

    init(_ url: URL, size: CGSize?, sound withSound: Bool) throws {
        self.url = url
        writer = try AVAssetWriter(outputURL: url, fileType: size == nil ? .m4a : .mp4)
        // A recording cut short by a crash can still be opened.
        if size != nil { writer.movieFragmentInterval = CMTime(seconds: 5, preferredTimescale: 600) }
        if let size {
            let p = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height,
                AVVideoColorPropertiesKey: [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2],
                AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: Int(size.width * size.height * 30 * 0.12), AVVideoExpectedSourceFrameRateKey: Self.rate]])
            p.expectsMediaDataInRealTime = true
            pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: p, sourcePixelBufferAttributes: nil)
            writer.add(p); picture = p
        } else { picture = nil; pixels = nil }
        if withSound {
            let s = AVAssetWriterInput(mediaType: .audio, outputSettings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: 192_000])
            s.expectsMediaDataInRealTime = true
            writer.add(s); sound = s
        } else { sound = nil }
        guard writer.startWriting() else { throw writer.error ?? EditError("the recording cannot be written") }
        writer.startSession(atSourceTime: .zero)
    }
    func see(_ b: CVPixelBuffer) { last = b }
    /// Writes the newest picture for every frame due by now: a still screen sends nothing, but a film needs all its frames.
    func tick(_ now: Double) {
        guard let picture, let pixels, let last else { return }
        while Double(count) / Double(Self.rate) <= now, picture.isReadyForMoreMediaData {
            if !pixels.append(last, withPresentationTime: CMTime(value: count, timescale: Self.rate)) { return }
            count += 1
        }
    }
    func hear(_ b: CMSampleBuffer, at t: CMTime) {
        guard let sound, sound.isReadyForMoreMediaData, t >= .zero else { return }
        var times = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: t, decodeTimeStamp: .invalid), out: CMSampleBuffer?
        times.duration = CMTime(value: 1, timescale: Int32(CMAudioFormatDescriptionGetStreamBasicDescription(CMSampleBufferGetFormatDescription(b)!)?.pointee.mSampleRate ?? 48000))
        CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: b, sampleTimingEntryCount: 1, sampleTimingArray: &times, sampleBufferOut: &out)
        if let out { sound.append(out) }
    }
    func close() async -> URL? {
        picture?.markAsFinished(); sound?.markAsFinished()
        await writer.finishWriting()
        return writer.status == .completed && (picture == nil || count > 0) ? url : nil
    }
}

@MainActor final class Recorder: NSObject, ObservableObject {
    @Published var on = false
    @Published var seconds = 0
    @Published var trouble: String?
    @Published var microphone = true
    @Published var macSound = false
    @Published var camera = false
    @Published var zooms = true
    var done: ((_ screen: URL, _ camera: URL?, _ mac: URL?, _ clicks: [Click]) async -> Void)?

    private let queue = DispatchQueue(label: "montart.recorder", qos: .userInteractive)
    private var stream: SCStream?, session: AVCaptureSession?, watcher: Any?, item: NSStatusItem?, clock: Timer?
    private var clicks: [Click] = []
    private var frame = CGRect.zero
    // Only touched on the queue.
    nonisolated(unsafe) private var film: Tape?, face: Tape?, system: Tape?, began: CMTime?, timer: DispatchSourceTimer?, late = 0.0

    /// Asks macOS to show its own picker; recording starts with what is chosen there.
    func choose() async {
        trouble = nil
        if microphone, !(await AVCaptureDevice.requestAccess(for: .audio)) { trouble = "Montart may not use the microphone. Allow it in System Settings, Privacy and Security."; return }
        if camera, !(await AVCaptureDevice.requestAccess(for: .video)) { trouble = "Montart may not use the camera. Allow it in System Settings, Privacy and Security."; return }
        let picker = SCContentSharingPicker.shared
        var c = SCContentSharingPickerConfiguration()
        c.allowedPickerModes = [.singleWindow, .singleDisplay, .singleApplication]
        c.excludedBundleIDs = [Bundle.main.bundleIdentifier ?? ""]
        picker.defaultConfiguration = c
        picker.add(self); picker.isActive = true; picker.present()
    }
    private func leavePicker() { SCContentSharingPicker.shared.remove(self); SCContentSharingPicker.shared.isActive = false }

    fileprivate func start(_ filter: SCContentFilter) async {
        leavePicker()
        if on { return }
        do {
            let folder = FileManager.default.urls(for: .moviesDirectory, in: .userDomainMask)[0].appendingPathComponent("Montart/Recordings")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd HH.mm.ss"
            let name = "Recording \(f.string(from: Date()))"
            frame = filter.contentRect
            let scale = Double(filter.pointPixelScale), most = min(1, 3840 / max(frame.width * scale, frame.height * scale))
            func even(_ x: Double) -> Double { max(2, (x * scale * most / 2).rounded(.down) * 2) }
            let size = CGSize(width: even(frame.width), height: even(frame.height))
            let set = SCStreamConfiguration()
            set.width = Int(size.width); set.height = Int(size.height)
            set.minimumFrameInterval = CMTime(value: 1, timescale: Tape.rate)
            set.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
            set.colorSpaceName = CGColorSpace.itur_709
            set.colorMatrix = CGDisplayStream.yCbCrMatrix_ITU_R_709_2
            set.queueDepth = 6; set.showsCursor = true
            set.capturesAudio = macSound; set.excludesCurrentProcessAudio = true
            set.sampleRate = 48000; set.channelCount = 2
            let film = try Tape(folder.appendingPathComponent("\(name).mp4"), size: size, sound: microphone)
            let system = macSound ? try Tape(folder.appendingPathComponent("\(name) sound.m4a"), size: nil, sound: true) : nil
            var face: Tape?
            if microphone || camera {
                let s = AVCaptureSession()
                s.beginConfiguration()
                if microphone, let d = AVCaptureDevice.default(for: .audio) {
                    let i = try AVCaptureDeviceInput(device: d), o = AVCaptureAudioDataOutput()
                    guard s.canAddInput(i), s.canAddOutput(o) else { throw EditError("the microphone is in use") }
                    s.addInput(i); s.addOutput(o); o.setSampleBufferDelegate(self, queue: queue)
                }
                if camera, let d = AVCaptureDevice.default(for: .video) {
                    let i = try AVCaptureDeviceInput(device: d), o = AVCaptureVideoDataOutput()
                    guard s.canAddInput(i), s.canAddOutput(o) else { throw EditError("the camera is in use") }
                    if s.canSetSessionPreset(.hd1280x720) { s.sessionPreset = .hd1280x720 }
                    s.addInput(i); s.addOutput(o); o.setSampleBufferDelegate(self, queue: queue)
                    let shape = CMVideoFormatDescriptionGetDimensions(d.activeFormat.formatDescription), wide = s.sessionPreset == .hd1280x720
                    o.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
                    face = try Tape(folder.appendingPathComponent("\(name) camera.mp4"), size: wide ? CGSize(width: 1280, height: 720) : CGSize(width: Int(shape.width), height: Int(shape.height)), sound: false)
                }
                s.commitConfiguration()
                session = s
            }
            let cam = face
            queue.sync { self.film = film; self.system = system; self.face = cam; self.began = nil }
            let stream = SCStream(filter: filter, configuration: set, delegate: self)
            try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
            if macSound { try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue) }
            if let session { let s = session; await Task.detached { s.startRunning() }.value }
            try await stream.startCapture()
            self.stream = stream
            clicks = []; seconds = 0; on = true
            // Montart steps aside; a small red dot in the menu bar stops the recording.
            NSApp.windows.filter { $0.isVisible && $0.canBecomeMain }.forEach { $0.miniaturize(nil) }
            let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
            item.button?.image = NSImage(systemSymbolName: "stop.circle.fill", accessibilityDescription: "Stop recording")
            item.button?.contentTintColor = .systemRed; item.button?.imagePosition = .imageLeading; item.button?.title = " 0:00"
            item.button?.target = self; item.button?.action = #selector(press)
            self.item = item
            watcher = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] _ in MainActor.assumeIsolated { self?.click() } }
            clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated {
                guard let self else { return }
                self.seconds += 1; self.item?.button?.title = " " + clockText(Double(self.seconds))
            } }
        } catch {
            trouble = "The recording could not start: \(error.localizedDescription)"
            session?.stopRunning(); session = nil
            queue.sync { film = nil; face = nil; system = nil }
        }
    }
    private func click() {
        guard let t = queue.sync(execute: { began.map { (CMClockGetTime(CMClockGetHostTimeClock()) - $0).seconds } }), frame.width > 0, let top = NSScreen.screens.first?.frame.maxY else { return }
        let p = NSEvent.mouseLocation, c = Click(t: t, x: (p.x - frame.minX) / frame.width, y: (top - p.y - frame.minY) / frame.height)
        if (0...1).contains(c.x), (0...1).contains(c.y) { clicks.append(c) }
    }
    @objc private func press() { Task { await stop() } }

    func stop() async {
        guard on else { return }
        on = false
        clock?.invalidate(); clock = nil
        if let watcher { NSEvent.removeMonitor(watcher) }
        watcher = nil
        if let item { NSStatusBar.system.removeStatusItem(item) }
        item = nil
        try? await stream?.stopCapture()
        stream = nil
        session?.stopRunning(); session = nil
        let (a, b, c) = queue.sync { () -> (Tape?, Tape?, Tape?) in
            timer?.cancel(); timer = nil
            defer { film = nil; face = nil; system = nil; began = nil }
            return (film, face, system)
        }
        let screen = await a?.close() ?? nil, cam = await b?.close() ?? nil, mac = await c?.close() ?? nil
        NSApp.windows.filter(\.isMiniaturized).forEach { $0.deminiaturize(nil) }
        NSApp.activate(ignoringOtherApps: true)
        guard let screen else { trouble = "Nothing was recorded."; return }
        await done?(screen, cam, mac, zooms ? clicks : [])
    }
}

extension Recorder: SCContentSharingPickerObserver {
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) { Task { @MainActor in self.leavePicker() } }
    nonisolated func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) { Task { @MainActor in await self.start(filter) } }
    nonisolated func contentSharingPickerStartDidFailWithError(_ error: Error) { Task { @MainActor in self.trouble = error.localizedDescription; self.leavePicker() } }
}
extension Recorder: SCStreamDelegate, SCStreamOutput, AVCaptureAudioDataOutputSampleBufferDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {
    nonisolated func stream(_ stream: SCStream, didStopWithError error: Error) { Task { @MainActor in await self.stop() } }
    nonisolated func stream(_ stream: SCStream, didOutputSampleBuffer b: CMSampleBuffer, of type: SCStreamOutputType) {
        if type == .audio { if let began { system?.hear(b, at: CMSampleBufferGetPresentationTimeStamp(b) - began) }; return }
        guard type == .screen, let p = CMSampleBufferGetImageBuffer(b) else { return }
        film?.see(p)
        if began == nil {
            // The first picture is where time begins, for every file.
            began = CMClockGetTime(CMClockGetHostTimeClock())
            let t = DispatchSource.makeTimerSource(queue: queue)
            t.schedule(deadline: .now(), repeating: 1 / Double(Tape.rate), leeway: .milliseconds(2))
            t.setEventHandler { [weak self] in
                guard let self, let began = self.began else { return }
                let now = (CMClockGetTime(CMClockGetHostTimeClock()) - began).seconds
                self.film?.tick(now); self.face?.tick(now)
            }
            timer = t
            t.resume()
        }
    }
    nonisolated func captureOutput(_ output: AVCaptureOutput, didOutput b: CMSampleBuffer, from connection: AVCaptureConnection) {
        if output is AVCaptureVideoDataOutput { if let p = CMSampleBufferGetImageBuffer(b) { face?.see(p) }; return }
        guard let began else { return }
        film?.hear(b, at: CMSampleBufferGetPresentationTimeStamp(b) - began)
    }
}

extension Model {
    public func beginRecording() {
        recorder.done = { [weak self] screen, camera, mac, clicks in
            guard let self else { return }
            await self.open(urls: [screen])
            guard let base = self.project?.versions.last?.url, base.lastPathComponent == screen.lastPathComponent, let e = self.shown else { return }
            if let camera, let id = await self.take([camera]).first {
                self.edit(.object(["op": .str("overlay"), "src": .str(id), "at": .int(0), "dur": .int(e.total), "w": .num(0.2), "x": .num(0.875), "y": .num(0.82), "round": .num(0.35), "shadow": .bool(true), "flip": .bool(true)]))
            }
            if let mac {
                do { _ = try await self.addSound("fx", "", file: mac, at: 0, db: -6) } catch { self.say(error.localizedDescription) }
            }
            if let now = self.shown, let ops = try? Clicks.ops(Clicks.closeups(clicks, length: Double(now.total) / now.fps), on: now), !ops.isEmpty {
                self.edit(.object(["op": .str("many"), "label": .str("Zoomed in on the clicks"), "ops": .arr(ops)]))
            }
            self.seek(0)
        }
        sheet = .record
    }
}

struct RecordSheet: View {
    @ObservedObject var model: Model
    @ObservedObject var recorder: Recorder
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Record").font(.system(size: 18, weight: .semibold))
            Text("Choose a screen, a window or an app. Stop with the red button in the menu bar. The recording stays on this Mac.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
            Toggle("Microphone", isOn: $recorder.microphone)
            Toggle("Sound of the Mac", isOn: $recorder.macSound)
            Toggle("Camera in the Corner", isOn: $recorder.camera)
            Toggle("Zoom In Where You Click", isOn: $recorder.zooms)
            if let t = recorder.trouble { Text(t).foregroundStyle(Color.yellow).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Close") { model.sheet = nil }.keyboardShortcut(.cancelAction)
                Button("Choose and Record") { Task { await recorder.choose(); if recorder.trouble == nil { model.sheet = nil } } }.keyboardShortcut(.defaultAction).disabled(recorder.on)
            }
        }
        .toggleStyle(.checkbox).padding(22).frame(width: 420)
    }
}
