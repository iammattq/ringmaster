import SwiftUI

/// The project's documents by domain, each to read in a sheet, and its release notes.
struct KnowledgeView: View {
    enum Reader: Identifiable, Equatable { case document(Document), notes(String); var id: String { switch self { case .document(let d): d.slug; case .notes(let v): "releases/" + v } } }
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @FocusState private var typing: Bool
    @State private var search = ""
    /// The domains you opened, kept on this phone for each project. The sample starts with one open.
    @State private var open: Set<String> = []
    @State private var reader: Reader?
    @State private var older = false

    var body: some View {
        // read here too: what only the read's own content asks for isn't followed until that content shows, and it shows late
        let _ = (open, search, older)
        TabPage(title: "Knowledge") {
            Reading(tab: .knowledge, of: board.project, waiting: "Reading the documents…", failed: "The documents couldn’t be read.", every: .seconds(30), read: { [project = board.project] in try await $0.documents(project: project) }) { all in
                if all.documents.isEmpty, all.domains?.isEmpty ?? true {
                    Text("No documents yet. Each one will say how a part of this project works today, in plain rules.").font(.inter(15)).foregroundStyle(Color.muted)
                } else {
                    field
                    list(all)
                }
                if search.isEmpty { releases }
            }
        }
        .sheet(item: $reader) { reader in
            Group { switch reader { case .document(let doc): DocReader(doc: doc); case .notes(let version): NotesReader(version: version) } }
                .tint(.ink).presentationDetents([.large]).presentationDragIndicator(.visible).presentationBackground(Color.section)
        }
        .onChange(of: board.project, initial: true) { search = ""; reader = nil; older = false; open = kept }
        .task {
            // a picture opens one without a press
            let wanted = Launch.text("read")
            guard !wanted.isEmpty else { return }
            if wanted.hasPrefix("v") { reader = .notes(wanted) } else if let doc = try? await board.pages().documents(project: board.project).documents.first(where: { $0.slug == wanted }) { reader = .document(doc) }
        }
    }

    private var releases: some View {
        Reading(tab: .knowledge, of: board.project, waiting: "Reading the release notes…", failed: "The release notes couldn’t be read.", every: .seconds(30), read: { [project = board.project] in try await $0.releases(project: project) }) { all in
            if !all.isEmpty {
                Rows(name: "Release notes") {
                    ForEach(older ? all : Array(all.prefix(Self.few)), id: \.version) { release in press(.notes(release.version)) { Row(title: release.version, line: release.line) { Icon("chevron-right", 16) } } }
                    if !older, all.count > Self.few { Button { withAnimation(.snappy(duration: 0.25)) { older = true } } label: { Row(title: "Older releases") { Text("\(all.count - Self.few)").monospacedDigit() }.contentShape(.rect) }.buttonStyle(.plain) }
                }
            }
        }
    }
    /// The releases shown before Older releases is pressed.
    private static let few = 5

    private var field: some View {
        HStack(spacing: 10) {
            Icon("search", 18).foregroundStyle(Color.muted)
            TextField("", text: $search, prompt: Text("Search the documents").foregroundStyle(Color.faint)).font(.inter(16)).foregroundStyle(Color.ink).accessibilityLabel("Search the documents")
                .focused($typing).submitLabel(.done).onChange(of: typing) { session.nav.typing = typing }.onChange(of: session.nav.tab) { typing = false }.onChange(of: session.nav.menu) { if session.nav.menu { typing = false } }
        }
        .padding(.horizontal, 14).frame(height: 48).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.lineStrong) }
    }

    @ViewBuilder private func list(_ all: Documents) -> some View {
        let domains = all.domains ?? [], known = Set(domains.map(\.key))
        let found = all.documents.filter { search.isEmpty || $0.subject.localizedCaseInsensitiveContains(search) }
        let rest = found.filter { !known.contains($0.domain ?? "") }
        if found.isEmpty, !search.isEmpty { Text("No document has “\(search)” in its name.").font(.inter(15)).foregroundStyle(Color.muted) }
        if !domains.isEmpty {
            VStack(spacing: 10) { ForEach(domains, id: \.key) { domain in
                let docs = found.filter { $0.domain == domain.key }
                if search.isEmpty || !docs.isEmpty { box(domain, docs) }
            } }
        }
        if !rest.isEmpty { Rows(name: domains.isEmpty ? "Documents · \(rest.count)" : "In no domain") { ForEach(rest) { doc in press(.document(doc)) { row(doc) } } } }
    }

    private func box(_ domain: Documents.Domain, _ docs: [Document]) -> some View {
        let isOpen = !docs.isEmpty && (open.contains(domain.key) || !search.isEmpty), look = DomainLook(domain.key)
        return BrandCard(padding: 0) {
            VStack(spacing: 0) {
                Button { withAnimation(.snappy(duration: 0.25)) { if open.remove(domain.key) == nil { open.insert(domain.key) } }; keep() } label: {
                    HStack(spacing: 12) {
                        Icon("page-" + look.icon, 18).foregroundStyle(docs.isEmpty ? Color.faint : look.color)
                        Text(domain.name).font(.inter(16, .medium)).foregroundStyle(docs.isEmpty ? Color.faint : .ink)
                        Spacer()
                        Text("\(docs.count)").font(.inter(14)).monospacedDigit().foregroundStyle(docs.isEmpty ? Color.faint : .muted)
                        Icon("chevron-down", 16).foregroundStyle(Color.muted).rotationEffect(.degrees(isOpen ? 0 : -90)).opacity(docs.isEmpty ? 0 : 1)
                    }
                    .padding(.horizontal, 14).frame(minHeight: 52).contentShape(.rect)
                }
                .buttonStyle(.plain).disabled(docs.isEmpty).accessibilityLabel("\(domain.name), \(plural(docs.count, "document"))").accessibilityValue(docs.isEmpty ? "" : isOpen ? "Open" : "Closed")
                if isOpen { ForEach(docs) { doc in Color.line.frame(height: 1).padding(.leading, 44); press(.document(doc)) { row(doc).padding(.leading, 30) } } }
            }
        }
    }
    private func row(_ doc: Document) -> some View {
        let line = !doc.error.isEmpty ? "This one can’t be read" : [doc.draft ? "A draft, not in force yet" : nil, plural(doc.rules.count, "rule"), doc.open.isEmpty ? nil : plural(doc.open.count, "open question")].compactMap { $0 }.joined(separator: " · ")
        return Row(title: doc.subject, line: line) { Icon("chevron-right", 16) }
    }
    private func press(_ to: Reader, @ViewBuilder _ label: () -> some View) -> some View {
        Button { typing = false; reader = to } label: { label().contentShape(.rect) }.buttonStyle(.plain)
    }

    private var key: String { "knowledge.open." + board.project }
    private var kept: Set<String> { board.isSample ? ["reach"] : Set(UserDefaults.standard.stringArray(forKey: key) ?? []) }
    private func keep() { if !board.isSample { UserDefaults.standard.set(open.sorted(), forKey: key) } }
    static func day(_ text: String) -> String? { (text.count == 10 ? LocalDay.date(text) : When.date(text))?.formatted(.dateTime.day().month(.wide).year()) }
}

func plural(_ n: Int, _ one: String) -> String { "\(n) \(one)\(n == 1 ? "" : "s")" }

/// Each domain's icon and colour, by its key: the web's (board/src/KnowledgeDomains.tsx).
struct DomainLook: Equatable {
    let icon: String, color: Color
    init(_ key: String) {
        (icon, color) = switch key {
        case "board": ("layout-dashboard", Self.indigo)
        case "look", "art": ("palette", Self.purple)
        case "conversation": ("messages-square", Self.rose)
        case "team": ("users", Self.terracotta)
        case "landing": ("git-merge", Self.green)
        case "release": ("tag", Self.teal)
        case "machine": ("cpu", Self.grey)
        case "cost": ("chart-column", Self.olive)
        case "reach": ("globe", Self.blue)
        case "mechanics": ("factory", Self.terracotta)
        case "economy": ("gem", Self.olive)
        case "progression": ("flag", Self.indigo)
        case "audio": ("music", Self.rose)
        case "tech": ("gauge", Self.teal)
        case "platform": ("monitor-smartphone", Self.blue)
        case "harness": ("wrench", Self.grey)
        default: ("file-text", Self.grey)
        }
    }
    private static let indigo = Color.link, blue = Color.pair(0x1E83B9, 0x4CA8E0), terracotta = Color.pair(0xB4603B, 0xDC845F), purple = Color.pair(0x9363AC, 0xB987D3),
                       grey = Color.pair(0x4B4943, 0xCEC6B5), teal = Color.pair(0x006760, 0x2E918A), green = Color.pair(0x206928, 0x4D9352), olive = Color.pair(0x535405, 0xAAA558), rose = Color.pair(0xA46274, 0xCA8699)
}
