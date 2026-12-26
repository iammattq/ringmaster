import SwiftUI

/// A document to read: its rules by group, then what is still open, with a contents list when it has more than one part.
struct DocReader: View {
    private enum Side: String, CaseIterable { case read = "Read", contents = "Contents" }
    struct Section: Identifiable, Equatable { let id: Int, title: String, note: String, rules: [Document.Rule], open: [Document.Question] }
    let doc: Document
    @State private var side = Side.read
    var body: some View {
        let sections = Self.sections(doc)
        ScrollViewReader { page in
            Sheet(title: doc.subject) { VStack(alignment: .leading, spacing: 16) {
                if !doc.intro.isEmpty { MarkdownText(doc.intro) }
                if doc.error.isEmpty {
                    VStack(alignment: .leading, spacing: 20) {
                        Text(Self.line(doc)).font(.inter(14)).foregroundStyle(Color.muted)
                        if sections.count > 1 { Switch(all: Side.allCases, name: \.rawValue, picked: $side) }
                        if side == .read { ForEach(sections) { section($0).id($0.id) } } else {
                            Rows { ForEach(sections) { s in
                                Button { side = .read; Task { page.scrollTo(s.id, anchor: .top) } } label: {
                                    Row(title: s.title) { Text("\(s.rules.count + s.open.count)").monospacedDigit() }.contentShape(.rect)
                                }
                                .buttonStyle(.plain)
                            } }
                        }
                    }
                } else { Text("This document can’t be read. What is wrong with its file: \(doc.error).").font(.inter(15)).foregroundStyle(Color.ink) }
            } }
        }
    }

    private func section(_ s: Section) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(s.title).font(.inter(17, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            if !s.note.isEmpty { Text(s.note).font(.inter(14)).foregroundStyle(Color.muted) }
            ForEach(Array(s.rules.enumerated()), id: \.offset) { _, rule in
                item {
                    MarkdownText(rule.text)
                    if let next = rule.next { small("Decided, not live yet: \(next.wording)") }
                    if let ends = KnowledgeView.day(rule.ends) { small("Ends \(ends)") }
                    if rule.from.isEmpty { small("From the code, not decided by you") }
                }
            }
            ForEach(Array(s.open.enumerated()), id: \.offset) { _, question in item { MarkdownText("**\(question.title)** \(question.text)") } }
        }
        .padding(.top, 4)
    }
    private func item(@ViewBuilder _ content: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("•").font(.inter(15)).foregroundStyle(Color.muted).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 6) { content() }
        }
    }
    private func small(_ text: String) -> some View { Text(text).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }

    static func sections(_ doc: Document) -> [Section] {
        var out: [Section] = []
        var said: Set<String> = []
        for name in [""] + doc.groups.map(\.name) where said.insert(name).inserted {
            let rules = doc.rules.filter { $0.group == name }, note = doc.groups.first { $0.name == name }?.note ?? ""
            if !rules.isEmpty || !note.isEmpty { out.append(.init(id: out.count, title: name.isEmpty ? "Rules" : name, note: note, rules: rules, open: [])) }
        }
        if !doc.open.isEmpty { out.append(.init(id: out.count, title: "Open questions", note: "", rules: [], open: doc.open)) }
        return out
    }
    static func line(_ doc: Document) -> String {
        let decisions = Set(doc.rules.flatMap { $0.from.map(\.id) }).count
        return (doc.draft ? "A draft, not in force yet. " : "") + plural(doc.rules.count, "rule") + (decisions > 0 ? ", from \(decisions) of your decisions." : ".")
    }
}

/// What a release changed, in its own notes.
struct NotesReader: View {
    private enum Notes { case reading, got(String), none, failed(BoardError) }
    let version: String
    @Environment(Board.self) private var board
    @State private var notes = Notes.reading
    @State private var tries = 0
    var body: some View {
        Sheet(title: version) {
            switch notes {
            case .reading: quiet("Reading the release notes…")
            case .got(let text): MarkdownText(text)
            case .none: quiet("\(version) has no release notes.")
            case .failed(let why):
                VStack(alignment: .leading, spacing: 12) {
                    quiet("The release notes couldn’t be read. \(ConnectFailure(why, computer: board.hello.computer).title).")
                    Button("Try again") { notes = .reading; tries += 1 }.buttonStyle(BrandButton(kind: .outline))
                }
            }
        }
        .task(id: tries) {
            do { notes = try await board.source.notes("releases/" + version, project: board.project).map { .got(Self.body($0)) } ?? .none } catch { if !Task.isCancelled { notes = .failed(error as? BoardError ?? .noAnswer) } }
        }
    }
    private func quiet(_ text: String) -> some View { Text(text).font(.inter(15)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
    /// The notes without their front matter and their own title, which the sheet already says.
    static func body(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n").replacing(#/\A---\n(?s:.*?)\n---\n/#, with: "").replacing(#/\A\s*#\s[^\n]*\n/#, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// Two or three sides of one page, as Product's switch looks.
struct Switch<Value: Hashable>: View {
    let all: [Value]
    let name: (Value) -> String
    @Binding var picked: Value
    @Namespace private var lit
    var body: some View {
        HStack(spacing: 2) {
            ForEach(all, id: \.self) { value in
                Button { withAnimation(.snappy(duration: 0.25)) { picked = value } } label: {
                    Text(name(value)).font(.inter(13, .medium)).foregroundStyle(picked == value ? Color.onMain : .ink).padding(.horizontal, 13).frame(minHeight: 32)
                        .background { if picked == value { RoundedRectangle(cornerRadius: 7).fill(Color.main).matchedGeometryEffect(id: "lit", in: lit) } }
                        .contentShape(.rect.inset(by: -6))
                }
                .buttonStyle(.plain).accessibilityAddTraits(picked == value ? .isSelected : [])
            }
        }
        .padding(4).background(Color.component, in: .rect(cornerRadius: 10))
    }
}
