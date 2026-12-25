// Who does the thinking for Montazhier, the helper in the side panel. Each assistant is a program on this
// Mac that Montart starts out of sight and talks to; it reaches back through the tools in AgentTools.
import Foundation
import MontartCore

/// What an assistant says while it works.
enum TalkEvent {
    /// The talk can be picked up again later under this name.
    case session(String)
    case typing(String)
    case said(String)
    case finished
    case failed(TalkTrouble)
    /// The program is gone; the text is the last it wrote about why.
    case ended(String)
}
enum TalkTrouble {
    case lostChat, signedOut, limit
    case other(String)
}

/// How Montart starts the program: what to tell it, which talk to go on with, and how it reaches the tools.
struct TalkSetup {
    var brief: String
    var session: String?
    var bridge: String
    var socket: String
    var home: URL
}

@MainActor protocol Talk: AnyObject {
    var running: Bool { get }
    func start(_ s: TalkSetup, _ heard: @escaping @MainActor (TalkEvent) -> Void) throws
    func say(_ text: String) throws
    func stop()
}

/// One assistant and its sign-in. Subclasses fill it in.
@MainActor public class Assistant: ObservableObject {
    enum Status: Equatable { case looking, missing, out, unsure, on(String) }
    struct Action: Identifiable { var id: String; var solid = false; var run: @MainActor () -> Void }
    let root: URL
    init(root: URL) { self.root = root }
    @Published var status = Status.looking
    @Published var detail = ""
    @Published var signing = false
    @Published var trouble: String?
    var changed: () -> Void = {}
    var id: String { "" }
    var name: String { "" }
    var missing: String { "" }
    /// Where the person sees what they have used, if there is such a page.
    var usage: URL? { nil }
    /// A talk goes on only under the sign-in it began with.
    var account: Int { 0 }
    var actions: [Action] { [] }
    func refresh() async {}
    func cancel() {}
    func talk() throws -> Talk { throw EditError("this assistant cannot talk") }

    /// The ones this copy of Montart has, the first being the one it starts with.
    static func all(_ root: URL) -> [Assistant] {
        #if LOCAL_ASSISTANTS
        return localAssistants(root) + [ChatGPT(root: root)]
        #else
        return [ChatGPT(root: root)]
        #endif
    }
    /// The first of these files that is there and can be started.
    nonisolated static func find(_ places: [String]) -> String? {
        let home = NSHomeDirectory()
        return places.map { $0.replacingOccurrences(of: "~", with: home) }.first { FileManager.default.isExecutableFile(atPath: $0) }
    }
}

/// A program that reads and writes one JSON message per line.
final class LineProgram: @unchecked Sendable {
    private let process = Process(), into = Pipe(), out = Pipe(), err = Pipe()
    var running: Bool { process.isRunning }
    /// `heard` and `ended` are called on the main thread, in order.
    func start(_ path: String, _ args: [String], env: [String: String], at home: URL, heard: @escaping @MainActor ([JSON]) -> Void, ended: @escaping @MainActor (String) -> Void) throws {
        process.executableURL = URL(fileURLWithPath: path)
        process.currentDirectoryURL = home
        process.arguments = args
        process.environment = ProcessInfo.processInfo.environment.merging(env) { $1 }
        process.standardInput = into; process.standardOutput = out; process.standardError = err
        signal(SIGPIPE, SIG_IGN)
        let reader = LineReader(), trouble = LineReader()
        out.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil; return }
            let found = reader.add(d).compactMap { try? JSON.parse($0) }
            if !found.isEmpty { DispatchQueue.main.async { MainActor.assumeIsolated { heard(found) } } }
        }
        err.fileHandleForReading.readabilityHandler = { h in
            let d = h.availableData
            if d.isEmpty { h.readabilityHandler = nil } else { trouble.keep(d) }
        }
        process.terminationHandler = { _ in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { MainActor.assumeIsolated { ended(trouble.text) } }
        }
        try process.run()
    }
    func write(_ j: JSON) throws { try into.fileHandleForWriting.write(contentsOf: Data((j.line + "\n").utf8)) }
    func stop() { if process.isRunning { process.terminate() } }
}
