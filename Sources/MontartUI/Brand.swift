// The logo, mascot and opening, drawn by Rive from montart.riv. Views ask for `BrandView` or
// `OpeningView`; nothing else knows how they are drawn. Nothing is ever fetched from a network.
import AppKit
import RiveRuntime
import SwiftUI

/// One running copy of an artboard with its view model.
@MainActor final class BrandRive {
    /// Inside the app bundle; MONTART_RIV points at the file for tests and off-screen drawing.
    nonisolated static let data: Data? = {
        let file = ProcessInfo.processInfo.environment["MONTART_RIV"].map { URL(fileURLWithPath: $0) }
            ?? Bundle.main.url(forResource: "montart", withExtension: "riv")
        return file.flatMap { try? Data(contentsOf: $0) }
    }()

    let player: RiveViewModel
    private(set) var values: RiveDataBindingViewModel.Instance?

    init?(artboard: String, fit: RiveFit, data: Data? = BrandRive.data, before: (RiveDataBindingViewModel.Instance) -> Void = { _ in }) {
        guard let data, let file = try? RiveFile(data: data, loadCdn: false), file.artboardNames().contains(artboard) else { return nil }
        player = RiveViewModel(RiveModel(riveFile: file), stateMachineName: "Montart", fit: fit, autoPlay: false, artboardName: artboard)
        guard let model = player.riveModel else { return nil }
        model.enableAutoBind { [unowned self] in values = $0 }
        guard let values else { return nil }
        before(values)   // set before the state machine starts
        player.play()
    }

    func set(_ name: String, _ on: Bool) { values?.booleanProperty(fromPath: name)?.value = on }
    func set(_ name: String, _ number: Double) { values?.numberProperty(fromPath: name)?.value = Float(min(1, max(-1, number))) }
    func fire(_ name: String) { values?.triggerProperty(fromPath: name)?.trigger() }
}

private struct RiveSurface: NSViewRepresentable {
    let rive: BrandRive
    func makeNSView(context: Context) -> NSView {
        let view = rive.player.createRiveView()
        view.layer?.isOpaque = false
        return view
    }
    func updateNSView(_ view: NSView, context: Context) {}
}

/// The bird, or with `mascot` off the plain M. Kept off the film and the timeline while someone works.
struct BrandView: View {
    var size: CGFloat
    var mascot: Bool
    var busy = false
    var look = CGPoint.zero
    var wave = 0    // a new value plays the wave
    var cheer = 0   // a new value plays the cheer
    var gulp = 0    // a new value swallows what was dropped
    var hungry = false  // a video is held over the window
    var sleepy = false
    var awake = true    // off, it starts as the M and wakes up
    @State private var rive: BrandRive?

    var body: some View {
        ZStack {
            if let rive { RiveSurface(rive: rive) }
        }
        .frame(width: size, height: size * 10 / 8)
        .accessibilityElement()
        .accessibilityLabel(busy ? "Working" : "Montart")
        .onAppear {
            if rive == nil {
                rive = BrandRive(artboard: "Bird", fit: .contain) {
                    $0.booleanProperty(fromPath: "bird")?.value = mascot
                    $0.booleanProperty(fromPath: "busy")?.value = busy
                    $0.booleanProperty(fromPath: "hungry")?.value = hungry
                    $0.booleanProperty(fromPath: "awake")?.value = awake && mascot
                }
            } else {
                rive?.player.play()
            }
        }
        // A trigger sent before the first drawn frame would be lost.
        .task {
            try? await Task.sleep(for: .milliseconds(250))
            if Task.isCancelled { return }
            if cheer > 0 { rive?.fire("cheer") } else if wave > 0 { rive?.fire("wave") }
        }
        .onDisappear { rive?.player.pause() }
        .onChange(of: busy) { _, now in rive?.set("busy", now) }
        .onChange(of: wave) { _, _ in rive?.fire("wave") }
        .onChange(of: cheer) { _, _ in rive?.fire("cheer") }
        .onChange(of: gulp) { _, _ in rive?.fire("gulp") }
        .onChange(of: hungry) { _, now in rive?.set("hungry", now) }
        .onChange(of: sleepy) { _, now in rive?.set("sleepy", now) }
        .onChange(of: look) { _, p in
            rive?.set("lookX", Double(p.x))
            rive?.set("lookY", Double(p.y))
        }
    }
}

/// The opening, laid over the real window: a ball lands and becomes the M, the M wakes up
/// as the bird, and the camera flies in through its open beak.
struct OpeningView: View {
    let quick: Bool
    let done: () -> Void
    @State private var rive: BrandRive?
    @State private var monitor: Any?

    /// Which opening this launch gets: none with Reduce Motion, the long one only the first time.
    static func next(_ defaults: UserDefaults = .standard,
                     reduceMotion: Bool = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
                     available: Bool = BrandRive.data != nil) -> Bool? {
        if reduceMotion || !available { return nil }
        let seen = defaults.bool(forKey: "openingSeen")
        defaults.set(true, forKey: "openingSeen")
        return seen
    }

    var body: some View {
        ZStack {
            if let rive { RiveSurface(rive: rive) } else { Color.black }
            Color.white.opacity(0.001).onTapGesture { done() }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .onAppear {
            rive = BrandRive(artboard: "Opening", fit: .cover) { $0.booleanProperty(fromPath: "quick")?.value = quick }
            if rive == nil { done() }
            // Any key skips; keys with Command still reach the menus.
            monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
                if event.modifierFlags.contains(.command) { return event }
                done()
                return nil
            }
        }
        .onDisappear {
            if let monitor { NSEvent.removeMonitor(monitor) }
            monitor = nil
            rive?.player.pause()
        }
        .task {
            try? await Task.sleep(for: .seconds(quick ? 2.9 : 6.8))
            if !Task.isCancelled { done() }
        }
    }
}

/// What the built app can tell about itself without a window.
public enum SelfCheck {
    @MainActor public static func run() -> String {
        let art = ["Bird", "Opening"].allSatisfy { BrandRive(artboard: $0, fit: .contain) != nil }
        let sandbox = ProcessInfo.processInfo.environment["APP_SANDBOX_CONTAINER_ID"] != nil
        return "artwork \(art ? "ok" : "MISSING"), sandbox \(sandbox ? "on" : "OFF")"
    }
}
