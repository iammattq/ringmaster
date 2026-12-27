import SwiftUI

/// What a Drop would delete, in the board's words, and the key of that list: a Drop carries it, so the board can tell when
/// something was added since (core/board/idea-drop.mjs).
/// `button`: the board's word for it, Drop or Discard; none from an older board.
struct DropAsk: Decodable, Equatable, Sendable { var key: String; var title: String; var lines: [String]; var button: String? }

/// A Drop from an idea's row, its chat or an answer's option: it asks the board what goes, says it in the system's confirm, and
/// asks again when the board says that changed.
@Observable @MainActor
final class DropAsking {
    struct Target: Equatable { let id: String; var study: String?; let project: String }
    struct Shown: Equatable { let target: Target; /** The idea's own: the board's words don't name it, and the confirm lies over its row. */ var name = ""; let title: String, words: String; /** None: it can't be dropped, and the words say why. */ let key: String?; var button: String? }
    /// The idea it is about, from the press until it is dropped or kept.
    private(set) var target: Target?
    private(set) var sending = false
    var shown: Shown?
    /// The idea a Drop from here was sent for: its chat closes without a word on why.
    private(set) var took: String?
    /// What stands in for an idea's moves while the board is asked, is at it, or has failed at it.
    func stands(_ id: String, in s: BoardState?) -> DropState? {
        if let target, target.id == id, target.project == s?.project.name, shown == nil { return DropState(text: sending ? "Dropping…" : "Looking at what goes with it…", failed: false, study: target.study) }
        return s?.dropState(id)
    }

    func ask(_ id: String, study: String? = nil, on board: Board) async {
        let t = Target(id: id, study: study, project: board.project), waits = sending
        while sending { try? await Task.sleep(for: .milliseconds(50)) } // one at a time: this one is asked about once that one has gone
        if waits, shown != nil { return } // that one is asked about again, with why
        if board.project != t.project { return }
        target = t; shown = nil
        await look(t, board)
    }
    func keep() { target = nil; shown = nil }
    /// Drops what was shown. True once the board has taken it.
    @discardableResult func drop(_ s: Shown, on board: Board) async -> Bool {
        guard target == s.target, !sending, let key = s.key else { return false }
        sending = true; shown = nil; took = s.target.study == nil ? s.target.id : nil
        defer { sending = false }
        do {
            try await board.press(.drop(s.target.id, study: s.target.study, confirm: key), project: s.target.project)
            target = nil
            return true
        } catch {
            took = nil
            var why = "The board didn’t take it, so nothing was dropped: try again."
            if case let .refused(words) = error as? BoardError, !words.isEmpty { why = words }
            try? await Task.sleep(for: .milliseconds(400)) // the first confirm has closed: the system shows one at a time
            // what goes may be another list now: it is asked again with that one
            await look(s.target, board, refused: why)
            return false
        }
    }
    private func look(_ t: Target, _ board: Board, refused: String? = nil) async {
        let name = board.state?.ideas?.first { $0.id == t.id }?.called ?? ""
        var next: Shown
        do {
            guard let answers = board.answers else { return keep() }
            let ask = try await answers.dropAsk(t.id, study: t.study, project: t.project)
            next = Shown(target: t, name: name, title: ask.title, words: ([refused.map(Self.sentence)].compactMap(\.self) + ask.lines).joined(separator: "\n\n"), key: ask.key, button: ask.button)
        } catch { next = Shown(target: t, name: name, title: "It can’t be dropped", words: Self.sentence(Desk.why(error)), key: nil) }
        guard target == t else { return }
        // another project is open, or a Drop that seemed to fail had gone
        if board.project != t.project || board.state?.wasDropped(t.id) == true { return keep() }
        shown = next
    }
    private static func sentence(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() + (s.last.map { ".!?".contains($0) } == true ? "" : ".") }
}

extension View {
    /// The system's confirm for `asking`, on the page that is `here`: on screen, with nothing over it. Until then it waits. It never
    /// asks about another project's idea: opening one ends it (ProductView).
    func confirmsDrop(_ asking: DropAsking, on board: Board, here: Bool) -> some View {
        alert(asking.shown?.title ?? "", isPresented: Binding { here && asking.shown?.target.project == board.project } set: { _ in }, presenting: asking.shown) { s in
            if s.key != nil {
                Button(s.button ?? (s.target.study == nil ? "Drop" : "Discard"), role: .destructive) { asking.shown = nil; Task { await asking.drop(s, on: board) } }
                Button("Keep", role: .cancel) { asking.keep() }
            } else { Button("Close", role: .cancel) { asking.keep() } }
        } message: { s in Text(s.name.isEmpty ? s.words : "“\(s.name)”\n\n\(s.words)") }
    }
}

/// A Drop the board is still at, or one that failed with nothing deleted: said until it is tried again or kept.
struct DropState: Equatable {
    let text: String, failed: Bool
    /// The one study it was of; none: the whole idea.
    let study: String?
}
/// That, with what can be done about one that failed. `open`: on the list one study's is seen to in the idea's own chat.
struct DropLine: View {
    let id: String, says: DropState, board: Board, drop: DropAsking
    var open: (() -> Void)?
    let press: (Press) -> Void
    init(id: String, says: DropState, on board: Board, drop: DropAsking, open: (() -> Void)? = nil, press: @escaping (Press) -> Void) { self.id = id; self.says = says; self.board = board; self.drop = drop; self.open = open; self.press = press }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(says.text).font(.inter(13)).foregroundStyle(says.failed ? Color.ink : .muted).fixedSize(horizontal: false, vertical: true)
            if says.failed {
                HStack(spacing: 20) {
                    if says.study != nil, let open { act("Open it", open) } else { act("Drop again") { Task { await drop.ask(id, study: says.study, on: board) } } }
                    act("Keep") { press(.keep(id)) }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    private func act(_ name: String, _ go: @escaping () -> Void) -> some View { Button(name, action: go).font(.inter(14, .medium)).foregroundStyle(Color.ink).buttonStyle(.plain).frame(minHeight: 44).contentShape(.rect) }
}
extension BoardState {
    func dropState(_ id: String) -> DropState? {
        guard let d = drops?[id] else { return nil }
        if let why = d.why {
            let words = why.replacing(/[.\s]+$/, with: "")
            return DropState(text: "Nothing was dropped. \(words).", failed: true, study: d.study)
        }
        let title = d.study.flatMap { s in ideas?.first { $0.id == id }?.studies?.first { $0.name == s }?.title }
        return DropState(text: title.map { "Dropping the study “\($0)”…" } ?? (d.study == nil ? "Dropping…" : "Dropping a study…"), failed: false, study: d.study)
    }
    /// Whether `id` is of something that was dropped: an idea's, a message's or a card's number, or a look's or a decide's by its
    /// name (L-T12 is card T12's). core/board/drop-words.mjs
    func wasDropped(_ id: String) -> Bool { Self.names(dropped, id) }
    /// What a link to it says.
    func droppedSaid(_ id: String) -> String { Self.names(droppedAlone, id) ? "This study was dropped" : "This idea was dropped" }
    private static func names(_ gone: [String]?, _ id: String) -> Bool {
        let bare = id.replacing(/^[A-Z]+-/, with: "")
        return (gone ?? []).contains { d in d == id || (bare != id && d.wholeMatch(of: /[A-Z]+[0-9]+[a-z]?/) != nil && bare.hasPrefix(d) && bare.dropFirst(d.count).first?.isNumber != true) }
    }
}
