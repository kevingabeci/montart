// ChatGPT as Montazhier. The person signs Montart in to their own ChatGPT plan through OpenAI's flow for open
// source apps (developers.openai.com/siwc/token-sharing-open-source), and Codex on this Mac does the work with it.
// Codex gets a home of its own here, so the person's Codex settings, tools and sign-in are neither used nor changed.
import AppKit
import CryptoKit
import Foundation
import MontartCore

@MainActor final class ChatGPT: Assistant {
    override var id: String { "chatgpt" }
    override var name: String { "ChatGPT" }
    override var missing: String { "Install Codex from OpenAI, then open Montart again." }
    override var usage: URL? { URL(string: "https://chatgpt.com/settings/usage") }
    override var account: Int { login.turn }
    private(set) var login: ChatGPTLogin
    private var task: Task<Void, Never>?
    /// Shown once after the first sign-in, as OpenAI asks.
    @Published var greeting = false
    /// Tests and the development tool put their own here.
    var launch: (() async throws -> CodexTalk.Launch)?

    nonisolated static func find() -> String? { Assistant.find(["/opt/homebrew/bin/codex", "/usr/local/bin/codex", "~/.local/bin/codex", "~/.npm-global/bin/codex", "~/.bun/bin/codex", "~/.volta/bin/codex"]) }

    override init(root: URL) {
        login = ChatGPTLogin(folder: root.appendingPathComponent("ChatGPT"))
        super.init(root: root)
    }
    override func refresh() async {
        if Agent.boxed || Self.find() == nil { status = .missing; return }
        status = login.signedIn ? .on(login.email) : .out
        detail = login.signedIn ? "Using ChatGPT plan" : ""
    }
    override var actions: [Action] {
        switch status {
        case .on: return [Action(id: "Sign Out") { [weak self] in self?.signOut() }]
        case .out: return [Action(id: "Continue with ChatGPT", solid: true) { [weak self] in self?.signIn() }]
        default: return []
        }
    }
    private func signIn() {
        if signing { return }
        signing = true; trouble = nil
        let first = login.client == nil
        task = Task {
            do {
                try await login.signIn { url in await MainActor.run { _ = NSWorkspace.shared.open(url) } }
                greeting = first
                changed()
            } catch is CancellationError {} catch { trouble = error.localizedDescription }
            signing = false; task = nil
            await refresh()
        }
    }
    private func signOut() {
        trouble = nil
        Task {
            if await !login.signOut() { trouble = "Montart forgot the sign-in, but could not tell OpenAI. To be sure, disconnect Montart in ChatGPT's settings." }
            changed()
            await refresh()
        }
    }
    override func cancel() { task?.cancel() }

    override func talk() throws -> Talk {
        if let launch { return CodexTalk(launch) }
        guard let codex = Self.find() else { throw EditError("Codex is not on this Mac. Install it, then ask again") }
        if !login.signedIn { throw EditError("Connect ChatGPT under Accounts, then ask again") }
        let login = login, home = root.appendingPathComponent("ChatGPT/Codex")
        return CodexTalk {
            let token = try await login.token(), model = try await login.model(token)
            try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let plan = "model_providers.openai_chatgpt_plan"
            return .init(path: codex, model: model, key: token, env: ["CODEX_HOME": home.path, "ACCESS_TOKEN": token],
                         settings: ["model_provider=\"openai_chatgpt_plan\"", "\(plan).name=\"ChatGPT plan\"", "\(plan).base_url=\"\(ChatGPTLogin.api)\"", "\(plan).env_key=\"ACCESS_TOKEN\"",
                                    "\(plan).wire_api=\"responses\"", "\(plan).requires_openai_auth=false", "\(plan).supports_websockets=false"])
        }
    }
}

/// The sign-in itself: one browser visit, then tokens kept in a file only this person can read.
final class ChatGPTLogin: @unchecked Sendable {
    static let api = "https://api.openai.com/v1"
    static let home = "https://auth.openai.com"
    static let scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    typealias Fetch = @Sendable (URLRequest) async throws -> (Data, Int)
    /// Tests answer for OpenAI here.
    var fetch: Fetch = { r in let (d, a) = try await URLSession.shared.data(for: r); return (d, (a as? HTTPURLResponse)?.statusCode ?? 0) }
    private let folder: URL
    private let lock = NSLock()
    private var kept: JSON
    private var renewing: Task<String, Error>?

    init(folder: URL) {
        self.folder = folder
        kept = (try? readSmall(folder.appendingPathComponent("login.json"))).flatMap { try? JSON.parse($0) } ?? .obj([])
    }
    private func value(_ k: String) -> String? { lock.withLock { kept[k]?.string } }
    var client: String? { value("client_id") }
    var email: String { value("email") ?? "Connected" }
    var signedIn: Bool { value("refresh_token") != nil }
    var turn: Int { lock.withLock { kept["turn"]?.intValue ?? 0 } }

    private func keep(_ change: (inout JSON) -> Void) throws {
        try lock.withLock {
            change(&kept)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let to = folder.appendingPathComponent("login.json"), new = folder.appendingPathComponent("login.new")
            try? FileManager.default.removeItem(at: new)
            // Made with its permissions, never open to others even for a moment.
            guard FileManager.default.createFile(atPath: new.path, contents: kept.data(), attributes: [.posixPermissions: 0o600]) else { throw EditError("the sign-in could not be saved") }
            if rename(new.path, to.path) != 0 { throw EditError("the sign-in could not be saved") }
        }
    }
    private func forget() throws { try keep { for k in ["access_token", "refresh_token", "expires"] { $0[k] = .null } } }

    static func random() -> String { code(Data((0..<32).map { _ in UInt8.random(in: 0...255) })) }
    static func code(_ d: Data) -> String { d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "") }
    private static func form(_ f: [(String, String)]) -> Data {
        var c = CharacterSet.alphanumerics; c.insert(charactersIn: "-._~")
        return Data(f.map { "\($0.0)=\($0.1.addingPercentEncoding(withAllowedCharacters: c)!)" }.joined(separator: "&").utf8)
    }
    private func post(_ url: String, _ f: [(String, String)]) async throws -> (JSON?, Int) {
        var r = URLRequest(url: URL(string: url)!)
        r.httpMethod = "POST"; r.httpBody = Self.form(f); r.timeoutInterval = 30
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let (d, code) = try await fetch(r)
        return (try? JSON.parse(d), code)
    }

    func signIn(open: @Sendable (URL) async -> Void) async throws {
        if lock.withLock({ kept["host"]?.string }) == nil { try keep { $0["host"] = .str("urn:uuid:" + UUID().uuidString.lowercased()) } }
        let door = try Callback(), verifier = Self.random(), state = Self.random(), nonce = Self.random(), back = "http://127.0.0.1:\(door.port)/auth/callback"
        defer { door.close() }
        let known = client
        var q = [("client_id", known ?? "dynamic_agent_client"), ("ext_agent_host_id", value("host")!), ("response_type", "code"), ("redirect_uri", back), ("scope", Self.scope), ("resource", Self.api),
                 ("state", state), ("nonce", nonce), ("code_challenge_method", "S256"), ("code_challenge", Self.code(Data(SHA256.hash(data: Data(verifier.utf8)))))]
        if known == nil { q.append(("agent_name_hint", "Montart")) }
        await open(URL(string: Self.home + "/api/accounts/authorize?" + String(decoding: Self.form(q), as: UTF8.self))!)
        let got = try await door.wait(state: state)
        if got["error"] == "access_denied" { throw EditError("The sign-in was not allowed in the browser.") }
        guard let code = got["code"] else { throw EditError("The sign-in did not finish. Try again.") }
        guard let id = got["client_id"] ?? known, known == nil || id == known else { throw EditError("The sign-in came back for another app. Try again.") }
        let (j, status) = try await post(Self.home + "/api/accounts/oauth/token", [("grant_type", "authorization_code"), ("client_id", id), ("code", code), ("code_verifier", verifier), ("redirect_uri", back), ("resource", Self.api)])
        guard status == 200, let j, let access = j["access_token"]?.string, let refresh = j["refresh_token"]?.string else { throw EditError("OpenAI did not accept the sign-in. Try again.") }
        // The ID token came straight from OpenAI over TLS, which stands in for checking its signature (OpenID Connect Core 3.1.3.7).
        guard let who = Self.claims(j["id_token"]?.string ?? ""), who["nonce"]?.string == nonce, who["iss"]?.string?.hasPrefix(Self.home) == true,
              who["aud"]?.string == id || who["aud"]?.array?.contains(where: { $0.string == id }) == true, (who["exp"]?.double ?? 0) > Date().timeIntervalSince1970 else { throw EditError("The sign-in could not be checked. Try again.") }
        if let s = j["scope"]?.string, !s.contains("chatgpt.tokens.use.direct") { throw EditError("This ChatGPT account does not let apps use its plan.") }
        try keep {
            $0["client_id"] = .str(id); $0["email"] = .str(who["email"]?.string ?? "Connected"); $0["turn"] = .int(($0["turn"]?.intValue ?? 0) + 1)
            Self.put(j, access, refresh, &$0)
        }
    }
    private static func put(_ j: JSON, _ access: String, _ refresh: String, _ to: inout JSON) {
        to["access_token"] = .str(access); to["refresh_token"] = .str(refresh)
        to["expires"] = .num(Date().timeIntervalSince1970 + (j["expires_in"]?.double ?? 3600))
    }
    static func claims(_ token: String) -> JSON? {
        let p = token.split(separator: ".")
        guard p.count == 3 else { return nil }
        var s = p[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while s.count % 4 != 0 { s += "=" }
        return Data(base64Encoded: s).flatMap { try? JSON.parse($0) }
    }

    /// A token good for at least ten more minutes. Renewed by one request at a time, because each renewal ends the one before.
    func token() async throws -> String {
        let t: Task<String, Error>? = lock.withLock {
            if let a = kept["access_token"]?.string, (kept["expires"]?.double ?? 0) - Date().timeIntervalSince1970 > 600 { return Task { a } }
            if let renewing { return renewing }
            guard let r = kept["refresh_token"]?.string, let c = kept["client_id"]?.string else { return nil }
            let t = Task.detached { [self] in
                defer { lock.withLock { renewing = nil } }
                return try await renew(r, c)
            }
            renewing = t
            return t
        }
        guard let t else { throw SignedOut() }
        return try await t.value
    }
    struct SignedOut: Error {}
    private func renew(_ r: String, _ c: String) async throws -> String {
        let (j, status) = try await post(Self.home + "/api/accounts/oauth/token", [("grant_type", "refresh_token"), ("client_id", c), ("refresh_token", r), ("resource", Self.api)])
        if status == 200, let j, let a = j["access_token"]?.string {
            // Kept only if nobody signed in again meanwhile.
            var mine = false
            try keep { if $0["refresh_token"]?.string == r { mine = true; Self.put(j, a, j["refresh_token"]?.string ?? r, &$0) } }
            if !mine { throw SignedOut() }
            return a
        }
        let why = j?["error"]?.string ?? j?["error"]?["code"]?.string ?? ""
        if ["invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired", "refresh_token_invalidated", "refresh_token_reused"].contains(why) { if value("refresh_token") == r { try forget() }; throw SignedOut() }
        throw EditError("OpenAI could not be reached to renew the sign-in. Try again in a minute")
    }

    /// The first model this plan offers.
    func model(_ token: String) async throws -> String {
        var r = URLRequest(url: URL(string: Self.api + "/models")!)
        r.timeoutInterval = 30
        r.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let (d, code) = try await fetch(r)
        if code == 401 { throw SignedOut() }
        let j = try? JSON.parse(d), all = j?["models"]?.array ?? j?["data"]?.array ?? []
        guard code == 200, let m = all.first(where: { $0["visibility"]?.string == "list" }), let s = m["slug"]?.string ?? m["id"]?.string else { throw EditError("ChatGPT did not say which models this plan has. Try again in a minute") }
        return s
    }

    /// True when OpenAI confirmed it. The tokens are forgotten here either way.
    func signOut() async -> Bool {
        // A renewal under way finishes first, so that what it brings is ended too and cannot come back afterwards.
        while let t = lock.withLock({ renewing }) { _ = try? await t.value; await Task.yield() }
        guard let r = value("refresh_token"), let c = client else { return true }
        try? forget()
        var done = false
        if let (d, _) = try? await fetch(URLRequest(url: URL(string: Self.home + "/.well-known/openid-configuration")!)), let at = (try? JSON.parse(d))?["revocation_endpoint"]?.string,
           at.hasPrefix(Self.home + "/"), let (_, code) = try? await post(at, [("token", r), ("token_type_hint", "refresh_token"), ("client_id", c)]) { done = code == 200 }
        return done
    }
}

/// Waits on this Mac only for the browser to come back from the sign-in.
final class Callback: @unchecked Sendable {
    private let fd: Int32
    let port: UInt16
    private let lock = NSLock()
    private var closed = false
    init() throws {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        self.fd = fd
        var a = sockaddr_in()
        a.sin_family = sa_family_t(AF_INET); a.sin_addr.s_addr = inet_addr("127.0.0.1"); a.sin_port = 0
        var size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafeMutablePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { p in bind(fd, p, size) == 0 && listen(fd, 8) == 0 && getsockname(fd, p, &size) == 0 } }
        port = UInt16(bigEndian: a.sin_port)
        if fd < 0 || !ok { Darwin.close(fd); throw EditError("Montart could not wait for the browser. Try again.") }
        _ = fcntl(fd, F_SETFL, O_NONBLOCK)
    }
    func close() { lock.withLock { if !closed { closed = true; Darwin.close(fd) } } }
    /// Only an answer with the right state counts; anything else that knocks is ignored.
    func wait(state: String, seconds: Double = 300) async throws -> [String: String] {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            try await Task.sleep(for: .milliseconds(100))
            let c = accept(fd, nil, nil)
            if c < 0 { continue }
            if let q = Self.read(c), q["state"] == state {
                Self.answer(c, "200 OK", q["code"] != nil ? "Montart is connected. You can close this page." : "Montart was not connected. You can close this page.")
                return q
            }
            Self.answer(c, "404 Not Found", "Nothing here.")
        }
        throw EditError("The sign-in took too long. Try again.")
    }
    private static func read(_ c: Int32) -> [String: String]? {
        _ = fcntl(c, F_SETFL, 0)
        var wait = timeval(tv_sec: 2, tv_usec: 0)
        setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        var all = Data(), b = [UInt8](repeating: 0, count: 8192)
        while all.count < 65536, all.range(of: Data("\r\n".utf8)) == nil { let n = recv(c, &b, b.count, 0); if n <= 0 { break }; all.append(contentsOf: b[0..<n]) }
        let line = String(decoding: all, as: UTF8.self).split(separator: "\r\n", maxSplits: 1).first?.split(separator: " ") ?? []
        guard line.count > 1, line[0] == "GET", let u = URLComponents(string: "http://127.0.0.1" + line[1]), u.path == "/auth/callback" else { return nil }
        return Dictionary((u.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }
    }
    private static func answer(_ c: Int32, _ status: String, _ text: String) {
        var on: Int32 = 1
        setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &on, 4)
        let page = "<!doctype html><meta charset=utf-8><title>Montart</title><body style=\"font:17px -apple-system;background:#111;color:#eee;display:grid;place-items:center;height:90vh\">\(text)"
        let d = Array("HTTP/1.1 \(status)\r\nContent-Type: text/html\r\nContent-Length: \(page.utf8.count)\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n\(page)".utf8)
        _ = send(c, d, d.count, 0)
        Darwin.close(c)
    }
}

/// One talk with `codex app-server`, over its own JSON messages.
@MainActor final class CodexTalk: Talk {
    struct Launch { var path: String; var model: String?; var key: String; var env: [String: String]; var settings: [String] }
    private let launch: () async throws -> Launch
    private var program: LineProgram?
    private var setup: TalkSetup?
    private var heard: (TalkEvent) -> Void = { _ in }
    private var key = "", thread: String?
    private var waiting: [Int: (JSON?, JSON?) -> Void] = [:]
    private var last = 0, over = false
    private var job: Task<Void, Never>?
    init(_ launch: @escaping () async throws -> Launch) { self.launch = launch }

    /// What is switched off, so that the only thing it can do is use Montart's tools.
    static let quiet = ["shell_tool", "unified_exec", "apps", "plugins", "hooks", "multi_agent", "goals", "image_generation", "view_image", "browser_use", "browser_use_external", "in_app_browser", "computer_use", "memories", "tool_suggest", "sleep_tool"]
        .map { "features.\($0)=false" } + ["agents.enabled=false", "web_search=\"disabled\"", "project_doc_max_bytes=0", "skills.bundled.enabled=false"]

    var running: Bool { !over }
    func start(_ s: TalkSetup, _ heard: @escaping @MainActor (TalkEvent) -> Void) throws { setup = s; self.heard = heard; thread = s.session }

    func say(_ text: String) throws {
        job = Task {
            do {
                let l = try await launch()
                if over { return }
                // A renewed sign-in reaches Codex only by starting it again; the talk itself goes on.
                if program?.running != true || l.key != key { try begin(l) } else { ask(text); return }
                call("initialize", .object(["clientInfo": .object(["name": .str("Montart"), "title": .str("Montart"), "version": .str("1.0")])])) { [weak self] _, wrong in
                    guard let self else { return }
                    if let wrong { self.fail(wrong); return }
                    try? self.program?.write(.object(["method": .str("initialized")]))
                    self.open(l, text)
                }
            } catch is ChatGPTLogin.SignedOut { heard(.failed(.signedOut)) }
            catch is CancellationError {}
            catch { if !over { heard(.failed(.other(error.localizedDescription))) } }
        }
    }
    private func begin(_ l: Launch) throws {
        guard let setup else { return }
        let old = program
        program = nil; waiting = [:]; old?.stop()
        func text(_ s: String) -> String { JSON.str(s).line }
        let mine = "mcp_servers.montart"
        let all = l.settings + Self.quiet + ["\(mine).command=\(text(setup.bridge))", "\(mine).args=[\"--mcp\",\(text(setup.socket))]", "\(mine).default_tools_approval_mode=\"approve\"", "\(mine).tool_timeout_sec=1200", "\(mine).required=true"]
        let p = LineProgram()
        // Codex from npm is a script that needs node beside it.
        let path = [URL(fileURLWithPath: l.path).deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].joined(separator: ":")
        try p.start(l.path, ["app-server", "--listen", "stdio://"] + all.flatMap { ["-c", $0] }, env: l.env.merging(["PATH": path]) { $1 }, at: setup.home,
                    heard: { [weak self, weak p] js in if let self, let p, p === self.program { for j in js { self.take(j) } } },
                    ended: { [weak self, weak p] why in if let self, let p, p === self.program { self.over = true; self.heard(.ended(why)) } })
        program = p; key = l.key
    }
    private func open(_ l: Launch, _ text: String) {
        guard let setup else { return }
        var o = JSON.object(["cwd": .str(setup.home.path), "approvalPolicy": .str("never"), "sandbox": .str("read-only"), "baseInstructions": .str(setup.brief)])
        if let m = l.model { o["model"] = .str(m) }
        if let thread { o["threadId"] = .str(thread) }
        let again = thread != nil
        call(again ? "thread/resume" : "thread/start", o) { [weak self] r, wrong in
            guard let self else { return }
            guard let id = r?["thread"]?["id"]?.string else {
                if again { self.thread = nil; self.heard(.failed(.lostChat)) } else { self.fail(wrong) }
                return
            }
            self.thread = id
            self.heard(.session(id))
            self.ask(text)
        }
    }
    private func ask(_ text: String) {
        call("turn/start", .object(["threadId": .str(thread ?? ""), "input": .arr([.object(["type": .str("text"), "text": .str(text)])])])) { [weak self] r, wrong in
            if let wrong { self?.fail(wrong) }
        }
    }
    private func fail(_ wrong: JSON?) { heard(.failed(.other(wrong?["message"]?.string ?? "Codex could not start. Try again"))) }
    private func call(_ method: String, _ params: JSON, _ then: @escaping (JSON?, JSON?) -> Void) {
        last += 1
        waiting[last] = then
        do { try program?.write(.object(["id": .int(last), "method": .str(method), "params": params])) } catch { waiting[last] = nil; fail(nil) }
    }
    private func take(_ j: JSON) {
        guard let method = j["method"]?.string else {
            if let id = j["id"]?.intValue { waiting.removeValue(forKey: id)?(j["result"], j["error"]) }
            return
        }
        if let id = j["id"] {
            // Codex asks for leave to do something that is not one of Montart's tools.
            try? program?.write(.object(["id": id, "error": .object(["code": .int(-32601), "message": .str("not allowed in Montart")])]))
            return
        }
        let p = j["params"]
        guard p?["threadId"]?.string == thread else { return }
        switch method {
        case "item/agentMessage/delta": if let t = p?["delta"]?.string { heard(.typing(t)) }
        case "item/completed": if p?["item"]?["type"]?.string == "agentMessage", let t = p?["item"]?["text"]?.string, !t.isEmpty { heard(.said(t)) }
        case "turn/completed":
            let t = p?["turn"], e = t?["error"]
            if t?["status"]?.string != "failed" { heard(.finished); return }
            switch e?["codexErrorInfo"]?.string {
            case "unauthorized": heard(.failed(.signedOut))
            case "usageLimitExceeded": heard(.failed(.limit))
            default: heard(.failed(.other(e?["message"]?.string ?? "")))
            }
        default: break
        }
    }
    func stop() { over = true; job?.cancel(); waiting = [:]; program?.stop() }
}
