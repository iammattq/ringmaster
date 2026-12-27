import SwiftUI

/// Joins an idea to another (T1031): a list to search, from the chat's "…" and a row's long press. One press joins, since it can
/// be taken back. It stays open and says why when the board refuses. What a join does is core/board/idea-join.mjs's.
private struct Joins: ViewModifier {
    @Binding var idea: Idea?
    let board: Board
    func body(content: Content) -> some View {
        content.sheet(item: $idea) { JoinSheet(idea: $0) }.onChange(of: board.project) { idea = nil }
    }
}
extension View { func joins(_ idea: Binding<Idea?>, on board: Board) -> some View { modifier(Joins(idea: idea, board: board)) } }

private struct JoinSheet: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    let idea: Idea
    @State private var typed = Launch.text("search")
    @State private var why = ""
    @State private var sending = false

    var body: some View {
        let found = board.state?.joinable(idea, typed) ?? []
        NavigationStack {
            List {
                Section {
                    ForEach(found) { i in
                        Button { join(i) } label: {
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(i.called).font(.inter(16)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).lineLimit(2)
                                Spacer(minLength: 0)
                                Text(i.number).font(.inter(12)).monospacedDigit().foregroundStyle(Color.faint)
                            }
                            .frame(minHeight: 44).contentShape(.rect)
                        }
                        .buttonStyle(.plain).disabled(sending).accessibilityHint("Joins the two")
                    }
                    if found.isEmpty { Text("Nothing matches.").font(.inter(15)).foregroundStyle(Color.muted).frame(minHeight: 44) }
                } header: {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Join “\(idea.called)” to").foregroundStyle(Color.ink).lineLimit(2)
                        if why.isEmpty { Text("Both chats become one. You can undo it until something new is said.").foregroundStyle(Color.muted) } else { Text(why).foregroundStyle(Color.ink) }
                    }
                    .font(.inter(14)).textCase(nil).fixedSize(horizontal: false, vertical: true).padding(.bottom, 6)
                }
                .listRowBackground(Color.card)
            }
            .scrollContentBackground(.hidden).background(Color.section)
            .searchable(text: $typed, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search ideas").autocorrectionDisabled()
            .navigationTitle("Join to another idea").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(sending) } }
            .onChange(of: typed) { why = "" }
        }
        .interactiveDismissDisabled(sending)
    }
    private func join(_ into: Idea) {
        guard !sending else { return }
        sending = true; why = ""
        let project = board.project
        Task {
            do {
                guard case .done = try await board.press(.join(idea.id, into: into.id), item: idea.id) else { throw BoardError.refused("The join didn’t go through.") }
                dismiss()
                if board.project == project { await session.nav.desk.joined([idea, into], on: board) }
            } catch { why = DropAsking.sentence(Desk.why(error)); AccessibilityNotification.Announcement(why).post() }
            sending = false
        }
    }
}

extension Desk {
    /// What is half written in the chat that is gone, its files too, is in the one it was joined to, unless something is
    /// written there. A file still on its way gets there first.
    func joined(_ two: [Idea], on board: Board) async {
        let project = board.project
        for gone in two {
            guard let state = board.state, state.ideas?.contains(where: { $0.id == gone.id }) == false, let left = state.idea(gone.id) else { continue }
            let was = IdeaChat.Talk.draft(IdeaChat.Talk.key(gone, in: project), self), now = IdeaChat.Talk.draft(IdeaChat.Talk.key(left, in: project), self)
            while was.isSending { try? await Task.sleep(for: .milliseconds(200)) }
            was.carry(to: now)
        }
    }
}

// the web's rules (board/src/ly1/shape/JoinPicker.tsx)
extension Idea {
    /// Any but one that is dropped or on its way, on a board that joins.
    func canJoin(on s: BoardState?) -> Bool { s?.joined != nil && dropped != true && s?.drops?[id] == nil }
    /// Whether `e` says the join that can still be taken back.
    func canUndo(_ e: Event) -> Bool { joins?.last.map { $0.undo == true && $0.id == e.join && $0.at == e.at } ?? false }
}
extension BoardState {
    /// What `idea` can be joined to, by what is typed: the board's order.
    func joinable(_ idea: Idea, _ typed: String) -> [Idea] {
        let words = IdeaIndex.tokens(typed)
        return (ideas ?? []).filter { i in
            guard i.id != idea.id, i.canJoin(on: self), !(i.from == "todo" && idea.from == "todo") else { return false }
            let text = [i.name, i.title, i.id].compactMap(\.self).joined(separator: " ").lowercased()
            return words.allSatisfy { IdeaIndex.place(of: $0, in: text) != nil }
        }
    }
}
extension IdeaMoved {
    /// A row that went into another idea says which, where the board's own rule only knows that it is gone.
    func joined(on s: BoardState) -> IdeaMoved {
        guard to == nil, let at = s.joined?[id], let its = s.ideas?.first(where: { $0.id == at }) else { return self }
        return IdeaMoved(id: id, from: from, name: name, words: "now on “\(its.called)”", to: its.id)
    }
}
