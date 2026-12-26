import SwiftUI

/// Where Ideas opens: the ideas, active then parked, with the done ones a search away.
struct IdeaList: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @FocusState private var searching: Bool
    @State private var query = Launch.text("search")
    @State private var all = false
    @State private var dropping: Idea?
    @State private var busy = false
    @State private var failed: String?
    static let short = 20

    var body: some View {
        let ideas = board.state?.ideas ?? [], groups = Groups(ideas, query)
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                search
                Button("New") { session.nav.new() }.buttonStyle(BrandButton()).accessibilityLabel("New idea")
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    if let failed { Text(failed).font(.inter(14)).foregroundStyle(Color.red) }
                    if let none = groups.none { Text(none).font(.inter(15)).foregroundStyle(Color.muted).padding(.top, 8) }
                    group("Active", groups.active); group("Parked", groups.parked)
                    group("Done and dropped", groups.done, most: all ? nil : Self.short)
                    if groups.done.count > Self.short, !all { Button("Show all · \(groups.done.count)") { all = true }.buttonStyle(BrandButton(kind: .outline)) }
                }
                .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 24).frame(maxWidth: .infinity, alignment: .leading)
            }
            .contentMargins(.bottom, board.waiting.isEmpty || session.nav.searching ? 0 : 60, for: .scrollContent) // the last row clears For you
            .defaultScrollAnchor(Launch.text("scroll") == "end" ? .bottom : .top, for: .initialOffset)
            .scrollDismissesKeyboard(.immediately)
        }
        .onChange(of: query) { all = false }
        .onChange(of: searching) { session.nav.searching = searching }
        .onChange(of: session.nav.chat || session.nav.page != .ideas || session.nav.covered) { _, away in if away { searching = false } }
        .onDisappear { session.nav.searching = false }
        #if DEBUG
        .task { if !Launch.text("search").isEmpty { searching = true } }
        #endif
        .confirmationDialog("Drop \(dropping?.id ?? "") from To do?", isPresented: Binding { dropping != nil } set: { if !$0 { dropping = nil } }, titleVisibility: .visible, presenting: dropping) { idea in
            Button("Drop", role: .destructive) { act(.mark(.drop, idea.id)) }
            Button("Keep", role: .cancel) {}
        }
    }

    /// The list as the web groups it.
    struct Groups {
        let active: [Idea], parked: [Idea], done: [Idea], none: String?
        init(_ ideas: [Idea], _ query: String) {
            let words = query.lowercased().split(whereSeparator: \.isWhitespace)
            let found = ideas.filter { i in let text = [i.name, i.stand, i.title, i.reason].compactMap(\.self).joined(separator: " ").lowercased(); return words.allSatisfy { text.contains($0) } }
            let live = found.filter { $0.state == "active" }
            active = live.filter { $0.you == true } + live.filter { $0.you != true }
            parked = found.filter { $0.state == "parked" }
            done = words.isEmpty ? [] : found.filter { $0.state == "done" }
            none = ideas.isEmpty ? "No ideas yet. New starts one." : !(active + parked + done).isEmpty ? nil : words.isEmpty ? "Nothing active or parked. Search finds the done and dropped ones." : "Nothing matches “\(query.trimmingCharacters(in: .whitespaces))”."
        }
    }
    static func line(_ i: Idea) -> String {
        guard i.state != "active" else { return i.stand ?? "" }
        let doc = i.from == "study" ? nil : i.doc.map { ($0 as NSString).lastPathComponent }
        let quiet = [i.dropped == true ? i.reason.map { "Dropped: \($0)" } ?? "Dropped" : i.release.map { "Shipped \($0)" }, i.dropped == true ? nil : i.reason, doc].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
        return quiet.isEmpty ? i.stand ?? "" : quiet
    }
    static func canReview(_ i: Idea) -> Bool { i.build.map { $0.total > 0 ? $0.landed == $0.total : i.from == "study" } ?? false }

    private var search: some View {
        HStack(spacing: 8) {
            Icon("search", 17).foregroundStyle(Color.faint)
            TextField("", text: $query, prompt: Text("Search, done and dropped too").foregroundStyle(Color.faint)).font(.inter(15)).foregroundStyle(Color.ink).focused($searching).autocorrectionDisabled().submitLabel(.search).accessibilityLabel("Search ideas, done and dropped too")
            if !query.isEmpty { Button { query = "" } label: { Icon("x", 16).foregroundStyle(Color.muted).frame(width: 36, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Clear the search") }
        }
        .padding(.leading, 12).padding(.trailing, 4).frame(minHeight: 44).background(Color.card, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line) }
    }

    @ViewBuilder private func group(_ name: String, _ ideas: [Idea], most: Int? = nil) -> some View {
        if !ideas.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(name) · \(ideas.count)").font(.inter(13, .medium)).monospacedDigit().foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader)
                ForEach(ideas.prefix(most ?? ideas.count)) { row($0) }
            }
        }
    }
    private func row(_ i: Idea) -> some View {
        let open = session.nav.chat && session.nav.idea == i.id, line = Self.line(i)
        return VStack(alignment: .leading, spacing: 0) {
            Button { session.nav.open(idea: i.id) } label: {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Text(i.id).font(.inter(12)).monospacedDigit().foregroundStyle(Color.faint)
                        Spacer(minLength: 0)
                        if let badge = i.badge, !(badge == "Talking" && i.stand != nil), i.state == "active" { Text(badge).font(.inter(12, i.you == true ? .medium : .regular)).foregroundStyle(i.you == true ? Color.amber : .muted) }
                        if isUnread(i) { Circle().fill(Color.link).frame(width: 8, height: 8).accessibilityLabel("Not read yet") }
                    }
                    Text(i.name ?? i.title).font(.inter(16, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).lineLimit(2)
                    if !line.isEmpty { Text(line).font(.inter(13)).foregroundStyle(Color.muted).multilineTextAlignment(.leading).lineLimit(2) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(14).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityAddTraits(open ? .isSelected : [])
            let acts = actions(i)
            if !acts.isEmpty { HStack(spacing: 4) { ForEach(acts, id: \.0) { name, act in Button(name, action: act).font(.inter(14, .medium)).foregroundStyle(Color.ink).buttonStyle(.plain).padding(.horizontal, 10).frame(minHeight: 44).contentShape(.rect) } }.padding(.horizontal, 4).padding(.top, -6).disabled(busy) }
        }
        .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(open ? Color.ink : .line) }
    }
    private func isUnread(_ i: Idea) -> Bool { i.unread == true && board.state?.questions?.first { $0.id == i.id }?.read == nil }

    private func actions(_ i: Idea) -> [(String, () -> Void)] {
        if i.state == "active" { return Self.canReview(i) ? [("Reviewed", { act(Self.reviewed(i)) })] : [] }
        if i.state == "parked", i.from == "todo" { return [("Start", { act(.mark(.start, i.id)) }), ("Drop", { dropping = i })] + (i.of == nil ? [("Pick up", { act(.pickUp(i.id, cards: [])) })] : []) }
        return i.from == "study" ? [] : [("Pick up", { act(.pickUp(i.id, cards: [])) })]
    }
    static func reviewed(_ i: Idea) -> Press { .reviewed(idea: i.id, at: i.prototype?.verdict?.at ?? "", cards: i.build?.cards ?? [], key: UUID().uuidString.lowercased()) }
    private func act(_ press: Press) {
        busy = true; failed = nil
        Task { do { try await board.press(press) } catch { failed = "That didn’t go: \(Desk.why(error))" }; busy = false }
    }
}
