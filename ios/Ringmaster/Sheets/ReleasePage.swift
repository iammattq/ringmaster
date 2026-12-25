import SwiftUI

/// The next release: what it ships, then Release, which asks first (board/src/Release.tsx). Its list stays as it was opened.
struct ReleasePage: View {
    @Environment(Board.self) private var board
    let close: () -> Void
    @State private var view: ReleaseView
    init(view: ReleaseView, close: @escaping () -> Void) { _view = State(initialValue: view); self.close = close }

    var body: some View {
        let r = board.state?.releases, phase = view.phase(r), live = ReleaseView(r)
        VStack(alignment: .leading, spacing: 20) {
            Quiet("A \(view.kind) release: \(view.counts).")
            ForEach(Array(view.groups.enumerated()), id: \.offset) { group($0.element) }
            if !view.moved.isEmpty { Quiet("Not landed yet, so moving on to \(view.to ?? "the next version"): \(view.moved.joined(separator: ", ")).") }
            if !view.command.isEmpty { CommandFold(command: view.command) }
            if let eval = view.eval { Quiet(eval) }
            Quiet("When it’s tagged, its notes are saved to knowledge/releases/\(view.version).md. Deploy shows them.")
            if phase == .ready, view.isOlder(than: live), let live {
                VStack(alignment: .leading, spacing: 12) {
                    Text("More has landed for \(view.version) since you opened this.").font(.inter(15)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                    Button("Show what’s new") { view = live }.buttonStyle(BrandButton(kind: .outline))
                }
            } else { ReleaseActions(view: view, phase: phase, close: close).id(view.raw) }
        }
    }
    private func group(_ g: ReleaseView.Group) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) { Text(g.label).foregroundStyle(g.kind == "breaking" ? Color.amber : .ink); Text("\(g.lines.count)").foregroundStyle(Color.faint).monospacedDigit() }.font(.inter(14, .medium)).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            Rows { ForEach(Array(g.lines.enumerated()), id: \.offset) { line($0.element) } }
        }
    }
    private func line(_ l: ReleaseView.Line) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(l.text).font(.inter(15)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                if let v = l.plannedFor { Text("planned for \(v)").font(.inter(13)).foregroundStyle(Color.muted) }
            }
            Spacer(minLength: 0)
            Text(l.codes.joined(separator: " ")).font(.inter(13)).foregroundStyle(Color.faint).monospacedDigit()
        }
        .padding(.horizontal, 14).padding(.vertical, 11).accessibilityElement(children: .combine)
    }
}

private struct CommandFold: View {
    let command: String
    @State private var open = false
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 6) { Icon("chevron-down", 14).rotationEffect(.degrees(open ? 180 : 0)); Text(open ? "Hide the command" : "Show the command").font(.inter(14)) }.foregroundStyle(Color.muted).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain)
            if open { CommandText(command: command) }
        }
    }
}

struct CommandText: View {
    let command: String
    var body: some View {
        Text(command).font(.system(size: 13, design: .monospaced)).foregroundStyle(Color.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            .padding(12).frame(maxWidth: .infinity, alignment: .leading).background(Color.component, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
    }
}

/// The web's green Release and Deploy.
struct GoButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.inter(15, .medium)).foregroundStyle(Color.card).padding(.horizontal, 16).frame(minHeight: 44)
            .background(Color.good, in: .rect(cornerRadius: 8)).opacity(!enabled ? 0.5 : configuration.isPressed ? 0.75 : 1).contentShape(.rect)
    }
}

private struct ReleaseActions: View {
    @Environment(Board.self) private var board
    let view: ReleaseView, phase: ReleaseView.Phase
    let close: () -> Void
    @State private var asking = Launch.on("confirm")
    @State private var sending = false
    @State private var note: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            switch phase {
            case .ready where asking:
                Text("Release \(view.version)? This tags it.").font(.inter(15, .medium)).foregroundStyle(Color.ink)
                HStack(spacing: 8) {
                    Button("Release") { send(.releaseGo(version: view.version, lines: view.raw)) { asking = false } }.buttonStyle(GoButton())
                    Button("Cancel") { asking = false; note = nil }.buttonStyle(BrandButton(kind: .quiet))
                }
            case .ready:
                HStack(spacing: 8) {
                    Button("Release \(view.version)") { asking = true }.buttonStyle(GoButton())
                    Button("Keep adding") { send(.releaseHold(version: view.planned), then: close) }.buttonStyle(BrandButton(kind: .outline))
                }
                Text("The PM tags it, or keep it open: new work joins it.").font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            case .releasing: Busy("Releasing \(view.version)… \(ReleaseView.releasing(board.state?.releases?.cut?.mac)).")
            case .released:
                HStack(spacing: 6) { Icon("check", 16); Text("Released \(view.version)").font(.inter(15)) }.foregroundStyle(Color.good)
                DeployActions(version: view.version)
            }
            if let note { Quiet(note) }
        }
        .disabled(sending)
    }
    private func send(_ action: BoardAction, then: @escaping () -> Void) {
        sending = true; note = nil
        Task { note = await board.press(action); sending = false; if note == nil { then() } }
    }
}

struct Busy: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { HStack(alignment: .firstTextBaseline, spacing: 8) { StatusRing(state: .working).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }; Quiet(text) }.accessibilityElement(children: .combine) }
}

/// Where a tagged version's deploy stands and, on the newest one, Deploy, which asks first.
struct DeployActions: View {
    @Environment(Board.self) private var board
    let version: String
    @State private var asking = Launch.on("confirm")
    @State private var sending = false
    @State private var note: String?
    var body: some View {
        if let deploy = board.state?.releases?.deploy {
            let at = deploy.versions[version], words = at?.words, next = deploy.next?.version == version ? deploy.next : nil
            VStack(alignment: .leading, spacing: 10) {
                if words?.tone == .busy { Busy("Deploying \(version)… the PM is running it.") } else if let next, asking {
                    Text("Deploy \(version)? This runs:").font(.inter(15, .medium)).foregroundStyle(Color.ink)
                    CommandText(command: next.command)
                    HStack(spacing: 8) {
                        Button("Deploy") { send(next) }.buttonStyle(GoButton())
                        Button("Cancel") { asking = false; note = nil }.buttonStyle(BrandButton(kind: .quiet))
                    }
                } else {
                    if let words { DeployLine(words: words) }
                    if next != nil { Button(at?.deployedAt != nil ? "Deploy again" : "Deploy") { asking = true }.buttonStyle(GoButton()) }
                }
                if let note { Quiet(note) }
            }
            .disabled(sending)
        }
    }
    private func send(_ next: Releases.Deploy.Next) {
        sending = true; note = nil
        Task { note = await board.press(.deployGo(version: version, command: next.command)); sending = false; if note == nil { asking = false } }
    }
}

/// A queued card's two presses: start it next, or put it back under ideas.
struct QueuedActions: View {
    @Environment(Board.self) private var board
    let id: String
    let close: () -> Void
    @State private var sending = false
    @State private var note: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Button("Nudge") { send(.nudge(id: id)) }.buttonStyle(BrandButton()).accessibilityHint("Starts it next")
                Button("Park") { send(.unqueue(id: id)) }.buttonStyle(BrandButton(kind: .outline)).accessibilityHint("Takes it out of the queue")
            }
            if let note { Quiet(note) }
        }
        .disabled(sending)
    }
    private func send(_ action: BoardAction) {
        sending = true; note = nil
        Task { note = await board.press(action); sending = false; if note == nil { close() } }
    }
}
