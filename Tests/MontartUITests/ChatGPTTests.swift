import Foundation
import MontartCore
@testable import MontartUI
import XCTest

/// The sign-in against a stand-in for OpenAI, and the talk against a stand-in for Codex. Nothing here goes online.
final class ChatGPTTests: XCTestCase {
    private var dir: URL!
    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("mt-\(UUID().uuidString.prefix(8))")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    override func tearDown() { try? FileManager.default.removeItem(at: dir) }

    private final class OpenAI: @unchecked Sendable {
        let lock = NSLock()
        var asked: [[String: String]] = [], nonce = "", renew = (200, #"{"access_token":"a2","refresh_token":"r2","expires_in":3600}"#), life = 3600
        func answer(_ r: URLRequest) -> (Data, Int) {
            lock.withLock {
                let path = r.url!.path
                if path.hasSuffix("/models") { return (Data(#"{"models":[{"slug":"hidden","visibility":"hide"},{"slug":"best","visibility":"list"}]}"#.utf8), r.value(forHTTPHeaderField: "Authorization") == "Bearer a1" ? 200 : 401) }
                if path.contains("openid-configuration") { return (Data(#"{"revocation_endpoint":"https://auth.openai.com/revoke"}"#.utf8), 200) }
                var c = URLComponents(); c.percentEncodedQuery = String(decoding: r.httpBody ?? Data(), as: UTF8.self)
                let f = Dictionary(uniqueKeysWithValues: (c.queryItems ?? []).map { ($0.name, $0.value ?? "") })
                asked.append(f)
                if path == "/revoke" { return (Data(), 200) }
                if f["grant_type"] == "refresh_token" { return (Data(renew.1.utf8), renew.0) }
                let who = ChatGPTLogin.code(Data(#"{"iss":"https://auth.openai.com","aud":"app1","nonce":"\#(nonce)","exp":4102444800,"email":"someone@example.com"}"#.utf8))
                return (Data(#"{"access_token":"a1","refresh_token":"r1","id_token":"x.\#(who).y","expires_in":\#(life),"scope":"openid chatgpt.tokens.use.direct"}"#.utf8), 200)
            }
        }
    }
    private func login(_ o: OpenAI) -> ChatGPTLogin { let l = ChatGPTLogin(folder: dir.appendingPathComponent("ChatGPT")); l.fetch = { o.answer($0) }; return l }
    /// The person's browser: reads what it was asked, then comes back to the address it was given.
    private func browse(_ o: OpenAI, _ u: URL, wrongNonce: Bool = false, client: String? = "app1", _ check: ([String: String]) -> Void = { _ in }) async {
        let q = Dictionary(uniqueKeysWithValues: URLComponents(url: u, resolvingAgainstBaseURL: false)!.queryItems!.map { ($0.name, $0.value ?? "") })
        check(q)
        o.lock.withLock { o.nonce = wrongNonce ? "other" : q["nonce"]! }
        let back = q["redirect_uri"]!, state = q["state"]!
        Task {
            // Someone else knocking first must change nothing.
            _ = try? await URLSession.shared.data(from: URL(string: back + "?code=evil&state=guess")!)
            _ = try? await URLSession.shared.data(from: URL(string: back + "?code=c1&state=\(state)" + (client.map { "&client_id=\($0)" } ?? ""))!)
        }
    }

    func testSigningInOnceRenewingAndSigningOut() async throws {
        let o = OpenAI(), l = login(o)
        XCTAssertFalse(l.signedIn)
        var first: [String: String] = [:]
        try await l.signIn { u in await browse(o, u) { first = $0 } }
        XCTAssertEqual(first["client_id"], "dynamic_agent_client"); XCTAssertEqual(first["agent_name_hint"], "Montart"); XCTAssertEqual(first["code_challenge_method"], "S256")
        XCTAssertTrue(first["redirect_uri"]!.hasPrefix("http://127.0.0.1:")); XCTAssertTrue(first["ext_agent_host_id"]!.hasPrefix("urn:uuid:"))
        XCTAssertEqual(o.asked.count, 1, "the wrong knock was not exchanged")
        XCTAssertEqual(o.asked[0]["code"], "c1"); XCTAssertEqual(o.asked[0]["client_id"], "app1"); XCTAssertEqual(o.asked[0]["redirect_uri"], first["redirect_uri"])
        XCTAssertEqual(l.email, "someone@example.com"); XCTAssertEqual(l.turn, 1)
        let file = dir.appendingPathComponent("ChatGPT/login.json").path
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: file)[.posixPermissions] as? Int, 0o600)
        var t = try await l.token()
        XCTAssertEqual(t, "a1")
        let m = try await l.model(t)
        XCTAssertEqual(m, "best")
        // Signed in again it uses the name it was given, and an answer for another app is refused.
        try await l.signIn { u in await browse(o, u, client: nil) { XCTAssertEqual($0["client_id"], "app1"); XCTAssertNil($0["agent_name_hint"]) } }
        XCTAssertEqual(l.turn, 2)
        do { try await l.signIn { u in await browse(o, u, client: "app2") }; XCTFail("another app") } catch { XCTAssertTrue(error.localizedDescription.contains("another app")) }
        do { try await l.signIn { u in await browse(o, u, wrongNonce: true) }; XCTFail("not checked") } catch { XCTAssertTrue(error.localizedDescription.contains("could not be checked")) }
        // Nearly over: many ask at once, one renewal is made, and the new one is kept.
        o.life = 60
        try await l.signIn { u in await browse(o, u) }
        o.asked = []
        let all = try await withThrowingTaskGroup(of: String.self) { g in for _ in 0..<8 { g.addTask { try await l.token() } }; return try await g.reduce(into: [String]()) { $0.append($1) } }
        XCTAssertEqual(Set(all), ["a2"]); XCTAssertEqual(o.asked.count, 1)
        t = try await login(o).token()
        XCTAssertEqual(t, "a2", "read back from the file")
        let done = await l.signOut()
        XCTAssertTrue(done); XCTAssertEqual(o.asked.last?["token"], "r2"); XCTAssertFalse(l.signedIn); XCTAssertFalse(login(o).signedIn); XCTAssertEqual(l.client, "app1")
    }
    func testSigningOutDuringARenewalSticks() async throws {
        let o = OpenAI(), l = login(o)
        o.life = 60
        try await l.signIn { u in await browse(o, u) }
        l.fetch = { r in if r.url!.path.hasSuffix("/token") { try await Task.sleep(for: .milliseconds(300)) }; return o.answer(r) }
        async let t = try? l.token()
        try await Task.sleep(for: .milliseconds(100))
        let done = await l.signOut()
        _ = await t
        XCTAssertTrue(done); XCTAssertEqual(o.asked.last?["token"], "r2", "the renewed one is the one ended")
        XCTAssertFalse(l.signedIn); XCTAssertFalse(login(o).signedIn)
    }
    func testAnEndedSignInAsksAgainButAFailedRequestDoesNot() async throws {
        let o = OpenAI(), l = login(o)
        o.life = 60
        try await l.signIn { u in await browse(o, u) }
        o.renew = (503, "")
        do { _ = try await l.token(); XCTFail("no token") } catch { XCTAssertFalse(error is ChatGPTLogin.SignedOut) }
        XCTAssertTrue(l.signedIn)
        o.renew = (400, #"{"error":"refresh_token_expired"}"#)
        do { _ = try await l.token(); XCTFail("no token") } catch { XCTAssertTrue(error is ChatGPTLogin.SignedOut) }
        XCTAssertFalse(l.signedIn)
    }

    /// A shell script that answers as Codex does, and writes down what it was started with and sent.
    private func codex(_ turn: String) throws -> String {
        let f = dir.appendingPathComponent("codex")
        try """
        #!/bin/sh
        echo "$@" >> "\(dir.path)/args"
        while read -r l; do
          printf '%s\\n' "$l" >> "\(dir.path)/sent"
          id=$(printf '%s\\n' "$l" | sed -E 's/^\\{"id":([0-9]+).*/\\1/')
          case "$l" in
            *'"method":"initialize"'*) echo "{\\"id\\":$id,\\"result\\":{}}";;
            *'"method":"thread/start"'*) echo "{\\"id\\":$id,\\"result\\":{\\"thread\\":{\\"id\\":\\"0199a213-81c0-7800-8aa1-bbab2a035a53\\"}}}";;
            *'"method":"thread/resume"'*) case "$l" in *0199a213*) echo "{\\"id\\":$id,\\"result\\":{\\"thread\\":{\\"id\\":\\"0199a213-81c0-7800-8aa1-bbab2a035a53\\"}}}";; *) echo "{\\"id\\":$id,\\"error\\":{\\"message\\":\\"no thread\\"}}";; esac;;
            *'"method":"turn/start"'*) echo "{\\"id\\":$id,\\"result\\":{\\"turn\\":{\\"id\\":\\"t\\"}}}"
              echo '{"id":"q1","method":"item/commandExecution/requestApproval","params":{}}'
              \(turn);;
          esac
        done
        """.write(to: f, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: f.path)
        return f.path
    }
    private func note(_ method: String, _ rest: String) -> String { "echo '{\"method\":\"\(method)\",\"params\":{\"threadId\":\"0199a213-81c0-7800-8aa1-bbab2a035a53\",\(rest)}}'" }
    @MainActor private func model(_ path: String, key: @escaping () -> String = { "k" }) async -> (Model, Agent) {
        let m = Model(library: Library(root: dir.appendingPathComponent("lib")))
        let c = m.accounts.assistants.compactMap { $0 as? ChatGPT }[0]
        c.launch = { .init(path: path, model: "best", key: key(), env: [:], settings: []) }
        m.accounts.choose("chatgpt")
        m.newStory()
        return (m, m.agent)
    }
    @MainActor private func ask(_ a: Agent, _ t: String) async throws {
        a.ask(t)
        for _ in 0..<500 where a.busy { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertFalse(a.busy)
        if a.busy { a.stop() }
    }

    @MainActor func testATalkWithCodex() async throws {
        let path = try codex([note("item/agentMessage/delta", #""delta":"Do""#), note("item/completed", #""item":{"type":"agentMessage","text":"Done."}"#), note("turn/completed", #""turn":{"status":"completed"}"#)].joined(separator: "; "))
        var key = "k1"
        let (m, a) = await model(path) { key }
        try await ask(a, "Make it")
        XCTAssertEqual(a.lines.map(\.text), ["Make it", "Done."]); XCTAssertEqual(a.lines.last?.kind, .helper)
        try await ask(a, "More")
        func read(_ n: String) throws -> String { try String(contentsOf: dir.appendingPathComponent(n), encoding: .utf8) }
        var args = try read("args").split(separator: "\n")
        XCTAssertEqual(args.count, 1, "one program for the whole talk")
        for s in ["features.shell_tool=false", "web_search=\"disabled\"", "mcp_servers.montart.command="] { XCTAssertTrue(args[0].contains(s), s) }
        XCTAssertTrue(try read("sent").contains("\"id\":\"q1\",\"error\""), "leave to run a command is refused")
        // A renewed sign-in starts Codex again and the talk goes on.
        key = "k2"
        try await ask(a, "And more")
        args = try read("args").split(separator: "\n")
        XCTAssertEqual(args.count, 2); XCTAssertTrue(try read("sent").contains("thread/resume")); XCTAssertEqual(a.lines.last?.text, "Done.")
        // Another assistant or account does not go on with this talk.
        let id = m.draftStory!.id
        a.quit()
        let kept = try JSON.parse(Data(contentsOf: dir.appendingPathComponent("lib/Chats/\(id).json")))
        XCTAssertEqual(kept["assistant"]?.string, "chatgpt"); XCTAssertNotNil(kept["session"]?.string)
    }
    @MainActor func testTroublesAreSaidPlainly() async throws {
        let (m, a) = await model(try codex(note("turn/completed", #""turn":{"status":"failed","error":{"message":"x","codexErrorInfo":"usageLimitExceeded"}}"#)))
        try await ask(a, "Go")
        XCTAssertEqual(a.lines.last?.kind, .trouble); XCTAssertTrue((a.lines.last?.text ?? "").contains("reached its limit"))
        a.quit()
        _ = try codex("exit 3")
        try await ask(a, "Go")
        XCTAssertEqual(a.lines.last?.kind, .trouble); XCTAssertTrue((a.lines.last?.text ?? "").contains("stopped"), (a.lines.last?.text ?? ""))
        XCTAssertNotNil(m.draftStory)
    }
}
