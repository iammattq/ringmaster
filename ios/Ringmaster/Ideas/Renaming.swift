import SwiftUI

/// A chat's title, the designer's to write (T1031): it stands over what the agent calls it, and one they wrote can be given
/// back. The system's own box, from the chat's "…" and a row's long press. When the board has none of it, it opens again with
/// their words and why.
private struct Renames: ViewModifier {
    @Environment(\.openURL) private var openURL
    @Binding var idea: Idea?
    let board: Board
    @State private var title = ""
    @State private var why = ""
    @State private var again: String?

    func body(content: Content) -> some View {
        content
            .onChange(of: idea?.id, initial: true) {
                guard let idea else { return }
                if let words = again { title = words; again = nil } else { title = idea.titled; why = "" }
            }
            .onChange(of: title) { let most = Idea.fits(title); if most != title { title = most } }
            .alert("Rename", isPresented: Binding { idea != nil } set: { if !$0 { idea = nil } }, presenting: idea) { i in
                TextField("Title", text: $title).submitLabel(.done)
                Button("Rename") { save(i, title.trimmingCharacters(in: .whitespacesAndNewlines)) }.disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                if i.renamed == true { Button("Let the agent name it") { save(i, "") } }
                Button("Cancel", role: .cancel) {}
            } message: { _ in if !why.isEmpty { Text(why) } }
    }
    private func save(_ i: Idea, _ to: String) {
        let typed = title, project = board.project
        Task {
            var refused = "The title didn’t go through."
            do {
                switch try await board.press(.rename(i.id, title: to), item: i.id) {
                case .done: return
                case .unsigned: break
                case let .key(page): return openURL(page)
                }
            } catch BoardError.refused(let words) where !words.isEmpty { refused = words } catch {}
            try? await Task.sleep(for: .milliseconds(400)) // the first one has closed: the system shows one at a time
            guard board.project == project, idea == nil else { return }
            again = typed; why = refused; idea = i
        }
    }
}
extension View { func renames(_ idea: Binding<Idea?>, on board: Board) -> some View { modifier(Renames(idea: idea, board: board)) } }

extension Idea {
    /// The most the board takes, counted as it counts.
    static let titleMost = 60
    static func fits(_ title: String) -> String { var t = title; while t.utf16.count > titleMost { t.removeLast() }; return t }
    /// What the box starts with: its name, or the start of its first words.
    var titled: String { let whole = name ?? title; return whole.utf16.count > Self.titleMost ? Self.fits(String(whole.prefix(Self.titleMost - 1))).trimmingCharacters(in: .whitespacesAndNewlines) + "…" : whole }
    /// On every chat but a To do note, which has none, and a dropped one, which is only read.
    func canRename(on s: BoardState?) -> Bool { s?.joined != nil && from != "todo" && !(dropped == true && state == "done") }
}
