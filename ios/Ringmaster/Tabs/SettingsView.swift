import SwiftUI

/// Settings, as the web's (board/src/settings/): the phones and computers, then the keys and projects, then what the app
/// keeps on this phone. It only shows them: a change is made on the board's page, in Safari.
struct SettingsView: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @State private var leaving = false
    @State private var shown: Computer?

    var body: some View {
        ScrollViewReader { page in
            TabPage(title: "Settings") {
                PhonesGroup()
                ComputersGroup(shown: $shown)
                KeysGroup()
                ProjectsGroup()
                NoticesGroup()
                app
            }
            .task { // a picture further down the page, or of one computer
                let at = Launch.text("at"), wanted = Launch.text("computer")
                if !wanted.isEmpty { shown = try? await board.pages().computers().computers.first { $0.id == wanted } }
                if !at.isEmpty { try? await Task.sleep(for: .seconds(1)); page.scrollTo(at, anchor: .top) }
            }
        }
        .sheet(item: $shown) { ComputerSheet(computer: $0).tint(.ink).presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Color.section) }
        .confirmationDialog("Disconnect from \(board.hello.computer)?", isPresented: $leaving, titleVisibility: .visible) { Button("Disconnect", role: .destructive) { session.leave() } } message: { Text("The app forgets the address, its approval and this phone’s key, so connecting again takes a new code. The computer’s Settings lists this phone until you remove it there.") }
    }

    @ViewBuilder private var app: some View {
        @Bindable var session = session
        SettingsGroup(name: "This app") {
            Rows {
                Row(title: board.hello.computer, line: board.address?.host ?? "Sample data, on this phone only") {
                    HStack(spacing: 6) { Icon(board.offline ? "st-blocked" : "st-done", 15); Text(board.offline ? "Offline" : "Connected") }.foregroundStyle(board.offline ? Color.amber : .good)
                }
                Button { if board.isSample { session.leave() } else { leaving = true } } label: {
                    Row(title: board.isSample ? "Connect to your computer" : "Connect to another computer", line: board.isSample ? "" : "Or look around with sample data") { Icon("chevron-right", 16) }.contentShape(.rect)
                }
                .buttonStyle(.plain)
                Row(title: "Theme") {
                    Menu { Picker("Theme", selection: $session.theme) { ForEach(Session.Theme.allCases) { Text($0.rawValue).tag($0) } } } label: { HStack(spacing: 4) { Text(session.theme.rawValue); Icon("chevron-down", 14) }.frame(height: 44).contentShape(.rect) }
                        .accessibilityLabel("Theme").accessibilityValue(session.theme.rawValue)
                }
                Row(title: "Ringmaster on \(board.hello.computer)") { Text(board.hello.release ?? "Unknown") }
            }
        }
        if let tops = board.usage?.tops(now: board.now), !tops.isEmpty {
            SettingsGroup(name: "Usage") { Rows { ForEach(tops) { top in
                Row(title: top.name, line: top.limit.resetsAt.flatMap { When.left($0, now: board.now) }.map { "Resets in " + $0 } ?? "") {
                    HStack(spacing: 10) { Text(Header.percent(top.limit.percent)).monospacedDigit().foregroundStyle(top.limit.percent >= 0.9 ? Color.red : .muted); UsageRing(used: top.limit.percent, size: 22) }
                }
            } } }
        }
    }
}

// MARK: The groups

private struct PhonesGroup: View {
    @Environment(Board.self) private var board
    var body: some View {
        let now = board.now // read here: inside the read's content, a state that comes later doesn't reach the rows
        SettingsGroup(name: "Phones", lead: "Each phone is approved once, with a code from this board’s computer. A removed one can’t open the board or get its notifications.") {
            Reading(tab: .settings, of: "phones", waiting: "Looking for phones…", failed: "The phones couldn’t be read.", every: .seconds(30), gap: 12, read: { try await $0.phones() }) { all in
                if all.devices.isEmpty { Text("No phone is approved yet.").font(.inter(15)).foregroundStyle(Color.muted) } else {
                    Rows { ForEach(all.devices) { phone in Entry(icon: "page-smartphone", title: phone.title, lines: [phone.line(now: now)] + [phone.notices(appleKey: all.appleKey == true)].compactMap { $0 }) } }
                }
                VStack(alignment: .leading, spacing: 8) {
                    Note("To connect a phone, run this on the board’s computer, then scan the code it shows:")
                    CommandLine("ringmaster phone")
                    if !all.host.isEmpty { Note("Its address there is https://\(all.host)") }
                }
            }
            OnTheBoard(title: "Remove a phone", line: "On the board, under Settings")
        }
    }
}

private struct ComputersGroup: View {
    @Environment(Board.self) private var board
    @Binding var shown: Computer?
    var body: some View {
        SettingsGroup(name: "Computers", lead: "\(board.hello.computer) runs Ringmaster. Other computers run its jobs.") {
            Reading(tab: .settings, of: "computers", waiting: "Looking for computers…", failed: "The computers couldn’t be read.", every: .seconds(30), gap: 12, read: { try await $0.computers() }) { all in
                if !all.ready { checks(all) }
                if all.computers.isEmpty { Text("No other computer runs jobs yet.").font(.inter(15)).foregroundStyle(Color.muted) } else {
                    Rows { ForEach(all.computers) { c in
                        Button { shown = c } label: {
                            Entry(icon: c.icon, title: c.name, lines: [c.running, c.uses]) { HStack(spacing: 8) { Pill(text: c.word, color: c.color); Icon("chevron-right", 16) } }.contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    } }
                }
                OnTheBoard(title: "Add a computer", line: all.ready ? "On the board, under Settings" : "Once the three things above are right", on: all.ready)
            }
        }
    }
    private func checks(_ all: Computers) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Before you add a computer").font(.inter(14, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader)
            BrandCard { VStack(alignment: .leading, spacing: 16) { ForEach(all.checks) { check in
                HStack(alignment: .top, spacing: 12) {
                    Icon(check.ok ? "st-done" : "st-todo", 18).foregroundStyle(check.ok ? Color.good : .faint).accessibilityLabel(check.ok ? "Done" : "To do")
                    VStack(alignment: .leading, spacing: 6) {
                        Text(check.title).font(.inter(15)).foregroundStyle(Color.ink)
                        if let todo = check.todo(on: all.computer, host: all.host) { Note(todo.say); if let run = todo.run { CommandLine(run) } }
                    }
                }
            } } }
        }
    }
}

private struct KeysGroup: View {
    @Environment(Board.self) private var board
    /// What the board said when this phone's key was sent to it, until it is read again.
    @State private var said: Keys?
    var body: some View {
        SettingsGroup(name: "Keys", lead: "A key here signs what you approve: this app’s own, your phone’s passkey or a USB key.") {
            Reading(tab: .settings, of: board.project, waiting: "Looking for keys…", failed: "The keys couldn’t be read.", every: .seconds(30), gap: 12, read: { [project = board.project] in let all = try await $0.keys(project: project); said = nil; return all }) { read in
                let all = said ?? read
                if all.state == "bad" { Wrong("The saved keys can’t be trusted: \(all.why ?? "the board doesn’t say why")") }
                if all.keys.isEmpty, all.waiting.isEmpty, all.state != "bad" { Text("No key is saved yet.").font(.inter(15)).foregroundStyle(Color.muted) }
                if !all.keys.isEmpty { Rows { ForEach(all.keys) { Entry(icon: "page-key-round", title: $0.name, lines: [$0.line(saved: true)]) } } }
                if all.state != "bad" { ThisPhone(all: all) { said = $0 } }
                if !all.waiting.isEmpty { Rows(name: "Waiting to be saved") { ForEach(all.waiting) { Entry(icon: "page-key-round", title: $0.name, lines: [$0.line(saved: false)]) } } }
                if let error = all.openError { Wrong("What was approved without a touch can’t be read: \(error)") }
                if !all.open.isEmpty { Rows(name: "Approved without a touch") { ForEach(Array(all.open.enumerated()), id: \.offset) { Row(title: $1.title, line: $1.line) { EmptyView() } } } }
            }
            OnTheBoard(title: "Add, save or confirm with a key", line: "On the board’s keys page", path: "/keys", project: board.project)
        }
    }
}

/// This phone's own key (T1013): made here, saved on the board's computer. The phone shows the key's code as it worked it out
/// itself, to be held against the one on the board's page before it is ticked there.
private struct ThisPhone: View {
    @Environment(Board.self) private var board
    let all: Keys
    let said: (Keys) -> Void
    @State private var busy = false
    @State private var trouble: String?
    @State private var asking = false

    var body: some View {
        let host = (board.address ?? Board.sampleAddress).host
        VStack(alignment: .leading, spacing: 12) {
            switch MyKey(board.keys.key(for: host), in: all) {
            case .none:
                Rows { button("Add this phone’s key to your board", "Then you sign approvals here with Face ID, without Safari") { make(host) } }
            case let .waiting(key, sent):
                Rows(name: "This phone’s key") {
                    Entry(icon: "page-key-round", title: "Code \(key.code)", lines: [sent ? "Not saved yet" : "Not saved yet, and the board doesn’t show it any more"])
                    if !sent { button("Send it to the board again", "") { Task { await send(key) } } }
                }
                if sent { Note("On \(board.hello.computer), open the board’s keys page. Tick the key with this very code, then run the command it shows.") }
            case let .saved(key):
                Rows(name: "This phone’s key") {
                    Entry(icon: "page-key-round", title: "Signs with Face ID", lines: ["Code \(key.code)"])
                    button("Make a new key", "If this one stopped signing") { asking = true }
                }
            case .changed:
                Rows(name: "This phone’s key") {
                    Entry(icon: "page-key-round", title: "It doesn’t sign any more", lines: ["Face ID changed since it was made. Until a new one is saved, approvals finish in Safari."])
                    button("Make a new key", "") { make(host) }
                }
            case let .other(key): Wrong("The board shows another key in the place of this phone’s, whose code is \(key.code). Don’t save it.")
            }
            if let trouble { Wrong(trouble) }
        }
        .confirmationDialog("Make a new key?", isPresented: $asking, titleVisibility: .visible) { Button("Make a new key") { make(host) } } message: { Text("This phone’s key now is deleted. Approvals finish in Safari until you save the new one on \(board.hello.computer).") }
    }
    private func button(_ title: String, _ line: String, _ does: @escaping () -> Void) -> some View {
        Button(action: does) { Row(title: title, line: board.isSample ? "Not with sample data" : line) { if busy { ProgressView() } else { Icon("plus", 16) } }.contentShape(.rect) }.buttonStyle(.plain).disabled(busy || board.isSample).opacity(board.isSample ? 0.55 : 1)
    }
    private func make(_ host: String) {
        trouble = nil
        do { let key = try board.keys.make(for: host); Task { await send(key) } } catch {
            trouble = if case let KeyTrouble.failed(words) = error { "No key was made. \(words)" } else { "No key was made." }
        }
    }
    /// The key stays on the phone when the board doesn't take it: it can be sent again.
    private func send(_ key: PressKey) async {
        busy = true; trouble = nil
        do { said(try await board.pages().offer(key, project: board.project)) } catch { trouble = "The board didn’t take this phone’s key: \(Desk.why(error))" }
        busy = false
    }
}

private struct ProjectsGroup: View {
    @Environment(Board.self) private var board
    var body: some View {
        SettingsGroup(name: "Projects", lead: "What \(board.hello.computer) works on. Tap one to open it.") {
            Rows { ForEach(board.projects) { project in
                let here = project.name == board.project
                Button { board.open(project.name) } label: {
                    Entry(icon: "page-folder", title: project.name, lines: [project.line]) { if here { HStack(spacing: 6) { Text("Open"); Icon("check", 16) } } }.contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(here ? .isSelected : [])
            } }
            OnTheBoard(title: "Add a project", line: "On the board", project: board.project)
        }
    }
}

/// This app's own notifications: the switch, where they come from, and the browsers on this phone they stand in for.
private struct NoticesGroup: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    var body: some View {
        let notices = session.notices, blocked = notices.allowed == .no
        SettingsGroup(name: "Notifications", lead: "What waits for you, on the Lock Screen of this phone. What needs no key can be answered there.") {
            Rows {
                Row(title: "On this phone", line: line(notices)) {
                    Toggle("Notifications", isOn: Binding { notices.on && !blocked && !board.isSample } set: { on in Task { await notices.turn(on) } })
                        .labelsHidden().tint(.cobalt).disabled(board.isSample || blocked)
                }
                if blocked, !board.isSample {
                    Button { if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) } } label: { Row(title: "Open iOS Settings") { Icon("page-external-link", 16) }.contentShape(.rect) }.buttonStyle(.plain)
                }
            }
            if let failure = notices.failure { Wrong(failure) }
            if notices.on, !blocked, !board.isSample, !notices.browsers.isEmpty {
                SamePhone(browsers: notices.browsers, ticked: notices.replaced) { id in Task { await notices.tick(id) } }
            }
        }
    }
    private func line(_ notices: Notices) -> String {
        let computer = board.hello.computer
        if board.isSample { return "Not with sample data" }
        if notices.allowed == .no { return "Off for Ringmaster in iOS Settings" }
        if !notices.on { return "Off" }
        if !notices.arrive { return "On, but \(computer) can’t reach this phone yet" }
        return notices.key == false ? "On, but \(computer) has no Apple key to send them with" : "Straight from \(computer)"
    }
}

/// One computer: what it's doing and whose jobs it runs.
struct ComputerSheet: View {
    let computer: Computer
    var body: some View {
        Sheet(title: computer.name) {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) { Pill(text: computer.word, color: computer.color); Text(computer.about).font(.inter(15)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
                if computer.jobs.isEmpty { none("Running now", "Nothing is running.") } else {
                    Rows(name: "Running now") { ForEach(Array(computer.jobs.enumerated()), id: \.offset) { Row(title: $1.line, line: $1.project ?? "") { EmptyView() } } }
                }
                if computer.projects.isEmpty { none("Projects", computer.unused) } else { Rows(name: "Projects") { ForEach(computer.projects, id: \.self) { Row(title: $0) { EmptyView() } } } }
            }
        }
    }
    private func none(_ name: String, _ words: String) -> some View { Rows(name: name) { Note(words).padding(14).frame(maxWidth: .infinity, alignment: .leading) } }
}

// MARK: Their parts

/// A group's name, what it is, and what's in it.
private struct SettingsGroup<Content: View>: View {
    let name: String
    var lead = ""
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(name).font(.inter(17, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                if !lead.isEmpty { Text(lead).font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
            }
            content
        }
        .padding(.bottom, 10).id(name.anchor)
    }
}

/// A row with an icon before its words.
private struct Entry<End: View>: View {
    let icon: String, title: String, lines: [String]
    @ViewBuilder var end: End
    init(icon: String, title: String, lines: [String], @ViewBuilder end: () -> End = { EmptyView() }) { self.icon = icon; self.title = title; self.lines = lines; self.end = end() }
    var body: some View {
        HStack(spacing: 12) {
            Icon(icon, 18).foregroundStyle(Color.muted)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.inter(15)).foregroundStyle(Color.ink)
                ForEach(lines, id: \.self) { Text($0).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 0)
            end.font(.inter(14)).foregroundStyle(Color.muted)
        }
        .padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 60)
    }
}

/// What the app leaves to the board's page: it opens there, in Safari. The sample has no board to open.
private struct OnTheBoard: View {
    @Environment(Board.self) private var board
    let title: String, line: String
    var on = true, path = "/", project: String?
    var body: some View {
        Rows {
            if on, let address = board.address {
                SwiftUI.Link(destination: address.url(path, project.map { [.init(name: "project", value: $0)] } ?? [])) { row.contentShape(.rect) }.accessibilityHint("Opens Safari")
            } else { row.opacity(0.55) }
        }
    }
    private var row: some View { Row(title: title, line: on && board.isSample ? "Not with sample data" : line) { Icon("page-external-link", 16) } }
}

private struct Wrong: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { BrandCard { Text(text).font(.inter(14)).foregroundStyle(Color.red).fixedSize(horizontal: false, vertical: true) } }
}
