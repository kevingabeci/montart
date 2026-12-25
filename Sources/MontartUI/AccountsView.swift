// The logo in the corner, and who Montazhier and ElevenLabs are signed in as.
import SwiftUI

/// The plain M, drawn from the same shapes as the app's icon.
struct LogoMark: View {
    var size: CGFloat = 20
    var body: some View {
        Canvas { ctx, s in
            let k = s.width / 56
            func p(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: (x - 22) * k, y: (y - 27) * k + (s.height - 46 * k) / 2) }
            for x in [22.0, 64.5] { ctx.fill(Path(roundedRect: CGRect(origin: p(x, 27), size: CGSize(width: 13.5 * k, height: 46 * k)), cornerRadius: 4.2 * k), with: .color(.white)) }
            var t = Path()
            t.move(to: p(40, 27)); t.addLine(to: p(60, 27)); t.addQuadCurve(to: p(61.6, 29.8), control: p(63.2, 27)); t.addLine(to: p(51.6, 47.4))
            t.addQuadCurve(to: p(48.4, 47.4), control: p(50, 50.2)); t.addLine(to: p(38.4, 29.8)); t.addQuadCurve(to: p(40, 27), control: p(36.8, 27)); t.closeSubpath()
            ctx.fill(t, with: .color(.coral))
        }
        .frame(width: size, height: size).accessibilityHidden(true)
    }
}

/// Logo, name and the accounts button, at the left of every top bar.
struct Wordmark: View {
    @ObservedObject var model: Model
    var body: some View {
        HStack(spacing: 8) {
            LogoMark(size: 19)
            Text("Montart").font(.system(size: 15, weight: .bold))
            IconButton(symbol: "person.crop.circle", label: "Accounts") { model.showAccounts = true }
        }
        .padding(.leading, 82)
    }
}

/// Shown the first time the app opens, and from the accounts button after that.
public struct AccountsView: View {
    @ObservedObject var model: Model
    @ObservedObject var accounts: Accounts
    let done: () -> Void
    public init(model: Model, accounts: Accounts, done: @escaping () -> Void) { self.model = model; self.accounts = accounts; self.done = done }
    public var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                LogoMark(size: 26)
                Text(accounts.welcomed ? "Accounts" : "Connect Your Accounts").font(.system(size: 20, weight: .semibold))
            }
            montazhier
                .sheet(isPresented: Binding(get: { accounts.chat?.greeting == true }, set: { if !$0 { accounts.chat?.greeting = false } })) { greeting }
            row("ElevenLabs", "Makes the voice, music and sound effects.", accounts.eleven, accounts.signing, accounts.left.map { "\($0.formatted()) credits left" } ?? "") {
                if accounts.eleven == .out { Button("Sign In") { accounts.signInEleven() }.buttonStyle(Chip(solid: true)) }
                else if accounts.eleven == .unsure { Button("Look Again") { Task { await accounts.refresh() } }.buttonStyle(Chip(on: true)) }
                else if accounts.eleven == .missing { Text("Install the ElevenLabs command line program, then open Montart again.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true) }
            }
            agents
            if let t = accounts.trouble ?? accounts.now.trouble { Text(t.prefix(1).uppercased() + t.dropFirst()).foregroundStyle(Color.yellow).fixedSize(horizontal: false, vertical: true) }
            HStack { Spacer(); Button(accounts.welcomed ? "Done" : "Continue") { accounts.seen(); done() }.buttonStyle(Chip(solid: true, height: 32)).keyboardShortcut(.defaultAction).disabled(accounts.busy) }
        }
        .font(.system(size: 13)).padding(24).frame(width: 480)
        .task { await accounts.refresh() }
        .onDisappear { accounts.cancel(); accounts.trouble = nil; for a in accounts.assistants { a.trouble = nil } }
    }
    private var greeting: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("You're using your ChatGPT plan").font(.system(size: 17, weight: .semibold))
            Text("What you ask Montazhier uses your ChatGPT plan. You can see and manage that in ChatGPT's settings.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
            HStack { Spacer(); Button("Got it") { accounts.chat?.greeting = false }.buttonStyle(Chip(solid: true)).keyboardShortcut(.defaultAction) }
        }
        .font(.system(size: 13)).padding(20).frame(width: 340)
    }
    /// The helper, and which of the assistants on this Mac it works through.
    private var montazhier: some View {
        let a = accounts.now
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Montazhier").font(.system(size: 15, weight: .semibold))
                Spacer()
                state(a.status)
            }
            Text("Edits your films and writes new ones.").foregroundStyle(Color.dim)
            if accounts.assistants.count > 1 {
                Picker("Works With", selection: Binding(get: { a.id }, set: { accounts.choose($0) })) { ForEach(accounts.assistants, id: \.id) { Text($0.name).tag($0.id) } }
                    .pickerStyle(.segmented).fixedSize().disabled(accounts.busy)
            }
            if case .on(let who) = a.status { Text(a.detail.isEmpty ? who : "\(who), \(a.detail)").textSelection(.enabled) }
            else if a.status == .missing { Text(a.missing).foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true) }
            if a.signing { waiting } else {
                HStack(spacing: 6) {
                    ForEach(a.actions) { x in Button(x.id) { x.run() }.buttonStyle(Chip(on: !x.solid, solid: x.solid)) }
                    if a.status == .unsure { Button("Look Again") { Task { await accounts.refresh() } }.buttonStyle(Chip(on: true)) }
                    if case .on = a.status, let u = a.usage { Link("Manage Usage", destination: u).foregroundStyle(Color.coral) }
                }.disabled(accounts.busy)
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
    }
    private var waiting: some View {
        HStack { ProgressView().controlSize(.small); Text("Finish signing in in your browser.").foregroundStyle(Color.dim); Spacer(); Button("Cancel") { accounts.cancel() }.buttonStyle(Chip(on: true)) }
    }
    @ViewBuilder private func state(_ s: Accounts.Status) -> some View {
        switch s {
        case .on: Label("Connected", systemImage: "checkmark").foregroundStyle(Color.green)
        case .looking: ProgressView().controlSize(.small)
        case .unsure: Text("Could Not Check").foregroundStyle(Color.yellow)
        case .out: Text("Not Connected").foregroundStyle(Color.yellow)
        case .missing: Text("Not Installed").foregroundStyle(Color.yellow)
        }
    }
    @State private var copied: String?
    private var agents: some View {
        VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { accounts.outside }, set: { accounts.letIn($0) })) {
                Text("Other Agents").font(.system(size: 15, weight: .semibold)).frame(maxWidth: .infinity, alignment: .leading)
            }.toggleStyle(.switch).tint(Color.coral)
            Text("Lets Claude Code, Codex or any agent on this Mac see and edit the film that is open.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
            if accounts.outside {
                Text("Copy the line for your agent, paste it in Terminal once, then start the agent.").foregroundStyle(Color.dim).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 6) {
                    ForEach([("Claude Code", "claude"), ("Codex", "codex")], id: \.1) { name, tool in
                        Button(copied == tool ? "Copied" : "Copy for \(name)") {
                            NSPasteboard.general.clearContents(); NSPasteboard.general.setString(Accounts.command(tool), forType: .string); copied = tool
                        }.buttonStyle(Chip(on: true))
                    }
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
    }
    private func row(_ name: String, _ what: String, _ status: Accounts.Status, _ signing: Bool, _ more: String, @ViewBuilder _ buttons: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(name).font(.system(size: 15, weight: .semibold))
                Spacer()
                state(status)
            }
            if case .on(let plan) = status { Text(more.isEmpty ? "\(plan) plan" : "\(plan) plan, \(more)") }
            else { Text(what).foregroundStyle(Color.dim) }
            if signing { waiting
            } else { HStack(spacing: 6) { buttons() }.disabled(accounts.busy) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
    }
}

/// One line on the first screen that says which accounts are in use.
struct AccountLine: View {
    @ObservedObject var model: Model
    @ObservedObject var accounts: Accounts
    var body: some View {
        Button { model.showAccounts = true } label: { Label(text, systemImage: "person.crop.circle") }.buttonStyle(Chip(height: 30)).help("Accounts")
    }
    private var text: String {
        var s = "Montazhier not connected"
        if case .on(let who) = accounts.now.status { s = "\(accounts.now.name): \(who)" } else if accounts.now.status == .looking { s = "Looking for your accounts" }
        if case .on = accounts.eleven { s += ", ElevenLabs connected" } else if accounts.eleven == .out || accounts.eleven == .missing { s += ", ElevenLabs not connected" }
        return s
    }
}
