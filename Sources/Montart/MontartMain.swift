import MontartScene
import MontartUI
import SwiftUI

@main enum Start {
    /// `--check` proves, without opening anything, that the signed app can load Rive and its artwork
    /// and is inside its sandbox. The build script runs it.
    static func main() {
        if CommandLine.arguments.contains("--check") {
            MainActor.assumeIsolated { print(SelfCheck.run()) }
            exit(0)
        }
        if let i = CommandLine.arguments.firstIndex(of: "--mcp") {
            Bridge.run(CommandLine.arguments.indices.contains(i + 1) ? CommandLine.arguments[i + 1] : nil)
        }
        // The Studio's scripts run in a process of their own, which can be stopped.
        if CommandLine.arguments.contains("--scene") { SceneWorker.serve() }
        Montart.main()
    }
}

struct Montart: App {
    @NSApplicationDelegateAdaptor(Delegate.self) private var delegate
    var body: some Scene {
        Window("Montart", id: "main") {
            RootView(model: delegate.model, playsOpening: true)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1440, height: 900)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("Open...") { delegate.model.openPanel() }.keyboardShortcut("o")
                Button("Add Version...") { delegate.model.openPanel(asVersion: true) }.keyboardShortcut("o", modifiers: [.command, .shift])
                Button("Record...") { delegate.model.beginRecording() }.keyboardShortcut("r", modifiers: [.command, .shift])
                Button("Save This Frame...") { delegate.model.saveFrame() }
            }
        }
    }
}

@MainActor final class Delegate: NSObject, NSApplicationDelegate {
    let model = Model()
    private var monitor: Any?
    func applicationDidFinishLaunching(_ note: Notification) { monitor = Keys.install(model); model.accounts.start(); Task { await model.accounts.refresh() } }
    func applicationDidBecomeActive(_ note: Notification) { model.reload() }
    func application(_ app: NSApplication, open urls: [URL]) { Task { await model.open(urls: urls) } }
    func applicationWillTerminate(_ note: Notification) { model.agent.quit(); model.accounts.cancel() }
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
}
