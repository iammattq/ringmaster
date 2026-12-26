import SwiftUI

/// Before there is a board: T952's Connect, its four checks, and what to do when one fails.
struct ConnectView: View {
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scene
    @Environment(\.openURL) private var openURL
    @State private var typed = ""
    @State private var wrong = false
    @State private var scanning = false
    @State private var installing = false
    private var connect: Connect { session.connect }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) { Icon("logo", 22).foregroundStyle(Color.wordmark); Wordmark(height: 28) }.frame(height: 52)
            switch connect.phase {
            case .start: start
            case .checking(let n): checks(n)
            case .connected: checks(4)
            case .failed, .empty: if let failure = connect.failure { failed(failure) }
            }
        }
        .padding(.horizontal, 20).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Color.canvas)
        .animation(.easeOut(duration: 0.25), value: connect.phase)
        .sheet(isPresented: $scanning) { ScanSheet { scanning = false; connect.start($0) } }
        .sheet(isPresented: $installing) { InstallSheet { installing = false; session.sample() }.presentationDetents([.medium, .large]).presentationBackground(Color.section) }
        // back from Tailscale or from waking the computer: it tries again by itself
        .onChange(of: scene) { old, new in if new == .active, old != .active, case .failed = connect.phase, Launch.text("connect").isEmpty { connect.again() } }
    }

    private var start: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                title("Connect to your computer")
                Text("Ringmaster runs on your computer. This phone opens its board. Tailscale has to be on, on both.").font(.inter(16)).foregroundStyle(Color.muted).lineSpacing(3).padding(.bottom, 24)
                Button { scanning = true } label: { HStack(spacing: 10) { Icon("scan-qr-code", 20); Text("Scan the code") } }.buttonStyle(BrandButton(wide: true))
                Text("To show the code, run `ringmaster phone` on the computer.").font(.inter(13)).foregroundStyle(Color.muted).padding(.top, 10)
                Text("Or type the address").font(.inter(14, .medium)).foregroundStyle(Color.ink).padding(.top, 32).padding(.bottom, 8)
                TextField("", text: $typed, prompt: Text("your-computer.your-network.ts.net").foregroundStyle(Color.faint)).font(.inter(16)).foregroundStyle(Color.ink)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go).onSubmit(go).accessibilityLabel("Address")
                    .padding(.horizontal, 14).frame(minHeight: 48).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(wrong ? Color.red : .lineStrong) }
                    .onChange(of: typed) { wrong = false }
                if wrong { Text("That isn’t an address `ringmaster phone` gives. It looks like the example above.").font(.inter(13)).foregroundStyle(Color.red).padding(.top, 8) }
                Button("Connect", action: go).buttonStyle(BrandButton(kind: .outline, wide: true)).padding(.top, 10)
            }
        }
        .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) { Button("I haven’t installed Ringmaster yet") { installing = true }.buttonStyle(BrandButton(kind: .quiet, wide: true)).padding(.bottom, 8) }
        // the keyboard goes over the button at the bottom, not under it
        .ignoresSafeArea(.keyboard, edges: .bottom)
    }
    private func go() { if let address = BoardAddress(typed) { connect.start(address) } else { wrong = true } }

    private func checks(_ done: Int) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            title(done > 3 ? "Connected to \(connect.computer)" : "Connecting to \(connect.computer)")
            Rows { ForEach(steps, id: \.0) { i, was, doing, detail in
                CheckRow(mark: i < done ? .done : i == done ? .now : .later, title: i < done ? was : doing, line: i < done ? detail : "")
            } }
            Spacer()
            if done > 3 { Button("Open the board") { connect.open() }.buttonStyle(BrandButton(wide: true)).padding(.bottom, 8) } else { Button("Cancel") { connect.cancel() }.buttonStyle(BrandButton(kind: .quiet, wide: true)).padding(.bottom, 8) }
        }
    }
    /// Each check: what it is once done, while it runs, and its detail.
    private var steps: [(Int, String, String, String)] {
        let names = connect.found?.projects.map(\.name) ?? [], n = names.count
        return [(0, "Reached \(connect.computer)", "Reaching \(connect.computer)", connect.address?.host ?? ""),
                (1, "Ringmaster is running", "Asking for Ringmaster", connect.found?.release ?? ""),
                (2, "The app is approved", "Checking that it’s approved", ""),
                (3, "Found \(n) project\(n == 1 ? "" : "s")", "Looking for projects", names.formatted(.list(type: .and, width: .narrow)))]
    }

    private func failed(_ f: ConnectFailure) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                title(f.title)
                Text(f.lead).font(.inter(16)).foregroundStyle(Color.muted).lineSpacing(3).fixedSize(horizontal: false, vertical: true).padding(.bottom, 20)
                Rows {
                    ForEach(steps.prefix(f.passed), id: \.0) { _, was, _, detail in CheckRow(mark: .done, title: was, line: detail) }
                    CheckRow(mark: f.next ? .next : .stopped, title: f.blocked, line: f.passed == 0 ? connect.address?.host ?? "" : "")
                }
                BrandCard {
                    VStack(alignment: .leading, spacing: 6) {
                        part(f.next ? "Why" : "Likely cause", f.cause)
                        part(f.next ? "How" : "Fix", f.fix).padding(.top, 10)
                        if let command = f.command { CommandLine(command).padding(.top, 6) }
                    }
                }
                .padding(.top, 14)
            }
            .padding(.bottom, 16)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 8) {
                if f.scan { Button("Scan the code") { scanning = true }.buttonStyle(BrandButton(wide: true)) }
                else { Button("Try again") { connect.again() }.buttonStyle(BrandButton(wide: true)) }
                if f.tailscale { Button("Open Tailscale") { openURL(URL(string: "tailscale://")!) }.buttonStyle(BrandButton(kind: .outline, wide: true)) }
                Button("Use another address") { typed = connect.address?.host ?? ""; connect.cancel() }.buttonStyle(BrandButton(kind: .quiet, wide: true))
            }
            .padding(.vertical, 8).background(Color.canvas)
        }
    }
    private func part(_ name: String, _ words: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(name).font(.inter(14, .medium)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            Text(words).font(.inter(15)).foregroundStyle(Color.muted).lineSpacing(3).fixedSize(horizontal: false, vertical: true)
        }
    }
    private func title(_ s: String) -> some View { Text(s).font(.inter(26, .semibold)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).padding(.top, 20).padding(.bottom, 14).accessibilityAddTraits(.isHeader) }
}

struct CheckRow: View {
    enum Mark { case done, now, later, next, stopped }
    let mark: Mark, title: String, line: String
    var body: some View {
        HStack(spacing: 14) {
            switch mark {
            case .done: Icon("st-done", 20).foregroundStyle(Color.good)
            case .now: StatusRing(state: .working, size: 20)
            case .later: Icon("st-todo", 20).foregroundStyle(Color.faint)
            case .next: Icon("st-todo", 20).foregroundStyle(Color.amber)
            case .stopped: Icon("st-blocked", 20).foregroundStyle(Color.red)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.inter(16)).foregroundStyle(mark == .later ? Color.muted : .ink)
                if !line.isEmpty { Text(line).font(.inter(13)).foregroundStyle(Color.muted).lineLimit(1).truncationMode(.middle) }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 10).frame(minHeight: 64).accessibilityElement(children: .combine)
        .accessibilityValue(mark == .done ? "Done" : mark == .now ? "Checking" : mark == .later ? "Not yet" : mark == .next ? "Next step" : "Failed")
    }
}

/// A command to run on the computer, with a way to copy it.
struct CommandLine: View {
    let command: String
    @State private var copied = false
    init(_ command: String) { self.command = command }
    var body: some View {
        HStack(spacing: 8) {
            Text(command).font(.system(size: 14, design: .monospaced)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button { UIPasteboard.general.string = command; copied = true } label: { Icon(copied ? "check" : "copy", 18).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }
                .buttonStyle(.plain).accessibilityLabel(copied ? "Copied" : "Copy")
        }
        .padding(.leading, 12).background(Color.section, in: .rect(cornerRadius: 8))
    }
}

/// Install it first, or look at what it is with a made-up board.
struct InstallSheet: View {
    let look: () -> Void
    var body: some View {
        Sheet(title: "Install it on your computer first") {
            VStack(alignment: .leading, spacing: 12) {
                Text("Ringmaster runs on a computer. Its site says how to install it. Then this shows how to connect:").font(.inter(15)).foregroundStyle(Color.muted).lineSpacing(3)
                CommandLine("ringmaster phone")
                Text("No computer near? A made-up board shows what the app does.").font(.inter(15)).foregroundStyle(Color.muted).lineSpacing(3).padding(.top, 12)
                Button("Look around with sample data", action: look).buttonStyle(BrandButton(kind: .outline, wide: true))
            }
        }
    }
}
