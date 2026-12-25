import SwiftUI

/// What is being written and sent: each item's half-written answer, and the press that can still be undone. It is kept
/// while the sheet is closed and while another project is open.
@Observable @MainActor
final class Desk {
    /// A press waits this long before it goes, as on the web.
    var hold = Duration.seconds(5)

    struct Held: Equatable, Identifiable { let id = UUID(); var item: String; var label: String; var press: Press; var project: String }
    /// What became of the last press, when there's something to say.
    struct Word: Equatable { var item: String; var text: String; /** The board's page that finishes it. */ var page: URL?; var project = "" }

    private(set) var held: Held?
    /// Pressed and on their way: their cards are out of the stack until the board answers. A slow one can still be going when the next goes.
    private(set) var going: [Held] = []
    /// Asking the board whether a press needs the key.
    private(set) var asking: String?
    var word: Word?
    /// The wording each open item was first shown in: an edit under an open card doesn't count as read.
    @ObservationIgnored private var revs: [String: String] = [:]
    @ObservationIgnored private var drafts: [String: Draft] = [:]
    @ObservationIgnored private var timer: Task<Void, Never>?

    func draft(_ item: String, in project: String) -> Draft {
        let key = project + "\n" + item
        if let have = drafts[key] { return have }
        let new = Draft(project: project)
        drafts[key] = new
        return new
    }

    func shown(_ ids: [String], _ board: Board) { for id in ids where revs[board.project + "\n" + id] == nil { revs[board.project + "\n" + id] = board.state?.cardRevs?[id] } }
    func closed() { revs = [:] }
    func rev(_ id: String, _ board: Board) -> String? { revs[board.project + "\n" + id] ?? board.state?.cardRevs?[id] }

    /// The press an item's answer is. None yet when it is a look whose decide is still to answer: the look's answer is
    /// kept, and the two go together.
    func answer(_ text: String, to id: String, of item: ForYouItem, images: [String], on board: Board) -> Press? {
        let mine = Press.Answered(id: id, text: text, rev: rev(id, board), images: images)
        guard case let .look(look, decide?) = item.ask else { return .answer(mine) }
        let first = draft(look.id, in: board.project)
        if let look = first.first { return .answers([look, mine]) }
        // work that needs more goes by itself: the decision comes back with the next look
        if Self.endsPair(text) { return .answers([mine]) }
        first.first = mine; shown([decide.id], board)
        return nil
    }

    /// "Needs work", alone or with words after a colon: the server's own rule (core/board/actions.mjs, endsPair).
    nonisolated static func endsPair(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).prefixMatch(of: /(?i)needs work(?::|$)/) != nil }

    /// The items still to answer: not the one just pressed.
    func left(_ board: Board) -> [ForYouItem] {
        let away = (going + [held].compactMap { $0 }).filter { $0.project == board.project }.map(\.item)
        return (board.state?.forYou ?? []).filter { !away.contains($0.id) }
    }

    /// A press on an item. The board is asked first whether it needs the designer's key: if it does, nothing is sent and
    /// the page that takes it is given back, to be opened in Safari. If it doesn't, it goes in five seconds unless undone.
    func press(_ press: Press, item: String, label: String, on board: Board) async -> URL? {
        guard asking == nil else { return nil }
        let project = board.project
        asking = item; word = nil
        defer { asking = nil }
        do {
            if let page = try await board.keyPage(press, item: item, project: project) {
                word = Word(item: item, text: "“\(label)” needs your key. Finish it on the board’s page in Safari.", page: page, project: project)
                return page
            }
        } catch {
            word = Word(item: item, text: "“\(label)” didn’t go: \(Self.why(error)) Answer again here.", project: project)
            return nil
        }
        await sendNow(board) // one at a time: the last one goes before this one waits
        let mine = Held(item: item, label: label, press: press, project: project)
        held = mine
        timer = Task { [weak self] in
            guard let hold = self?.hold else { return }
            try? await Task.sleep(for: hold)
            guard !Task.isCancelled, let self, self.held == mine else { return }
            self.timer = nil // sendNow stops a timer that is still waiting; this one is what sends, and stopping it would stop the request
            await self.sendNow(board)
        }
        return nil
    }

    /// A press that isn't held: an answer's buttons, a release after its own question, an alarm put away.
    func now(_ press: Press, item: String, label: String, on board: Board) async -> (sent: Bool, page: URL?) {
        guard asking == nil else { return (false, nil) }
        let project = board.project
        asking = item; word = nil
        defer { asking = nil }
        do {
            guard case let .key(page) = try await board.press(press, item: item, project: project) else { return (true, nil) }
            word = Word(item: item, text: "“\(label)” needs your key. Finish it on the board’s page in Safari.", page: page, project: project)
            return (false, page)
        } catch {
            word = Word(item: item, text: "“\(label)” didn’t go: \(Self.why(error))", project: project)
            return (false, nil)
        }
    }

    func undo() { timer?.cancel(); held = nil }

    /// Sends what is held, at once: the time is up, another press came, or the sheet or the app is closing.
    func sendNow(_ board: Board) async {
        timer?.cancel()
        guard let mine = held else { return }
        held = nil; going.append(mine)
        defer { going.removeAll { $0.id == mine.id } }
        do {
            // read again first: what was answered on the web meanwhile isn't answered twice, and nothing is sent blind
            guard let fresh = try await board.answers?.state(project: mine.project) else { return }
            guard let now = fresh.forYou.first(where: { $0.id == mine.item }) else {
                let paired = fresh.queue.look.contains { $0.for == mine.item && fresh.answers[$0.id] == nil } && fresh.answers[mine.item] == nil
                board.take(fresh, mine.project)
                word = Word(item: mine.item, text: "“\(mine.label)” not sent: \(mine.item.replacing(/^(answer|alarm)-/, with: "")) \(mine.item.hasPrefix("alarm-") ? "has cleared" : paired ? "now has a look with it" : "was answered elsewhere").", project: mine.project)
                return
            }
            // the look still waits, but the decide answered with it may not: that answer isn't replaced
            if let gone = mine.press.answered.first(where: { !now.answers.contains($0) }) {
                board.take(fresh, mine.project)
                draft(mine.item, in: mine.project).first = nil // the look is answered afresh, not with what was kept
                word = Word(item: mine.item, text: "“\(mine.label)” not sent: \(gone) \(fresh.answers[gone] == nil ? "changed on the board" : "was answered elsewhere"). Look again before you answer \(now.code).", project: mine.project)
                return
            }
            if case let .key(page) = try await board.press(mine.press, item: now.id, project: mine.project) {
                word = Word(item: mine.item, text: "“\(mine.label)” needs your key. Finish it on the board’s page in Safari.", page: page, project: mine.project)
                return
            }
            for id in Set(mine.press.answered + [mine.item]) { drafts[mine.project + "\n" + id] = nil }
        } catch {
            for id in Set(mine.press.answered + [mine.item]) { revs[mine.project + "\n" + id] = nil } // the next try is for the wording there now
            word = Word(item: mine.item, text: "“\(mine.label)” didn’t go: \(Self.why(error)) Answer again here.", project: mine.project)
        }
    }

    /// Why a press or an upload failed, in a sentence.
    static func why(_ error: Error) -> String {
        switch error as? BoardError {
        case let .refused(words): words.hasSuffix(".") ? words : words + "."
        case .phone: "this phone couldn’t read the app’s approval."
        case .offline: "this phone is offline."
        case .noAnswer: "the board didn’t answer, so look whether it has it."
        case .notApproved: "the board doesn’t know this phone any more."
        default: "the board can’t be reached."
        }
    }
}

/// Words and files on their way to one item.
@Observable @MainActor
final class Draft {
    struct Attached: Identifiable {
        enum At: Equatable { case sending, kept(String), failed(String) }
        let id = UUID(); let name: String; var picture: UIImage?; var at: At
    }
    static let most = 4
    let project: String
    var text = ""
    private(set) var attached: [Attached] = []
    /// Why the last file wasn't taken.
    var refused: String?
    /// The look's answer, kept while its decide is answered: the two go together.
    var first: Press.Answered?
    init(project: String) { self.project = project }

    var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// The paths of what the board has kept.
    var images: [String] { attached.compactMap { if case let .kept(path) = $0.at { path } else { nil } } }
    var isSending: Bool { attached.contains { $0.at == .sending } }
    var isEmpty: Bool { words.isEmpty && attached.isEmpty }
    /// Nothing goes while a file is on its way or didn't get there: it would arrive without it.
    var isReady: Bool { attached.allSatisfy { if case .kept = $0.at { true } else { false } } }
    var full: Bool { attached.count >= Self.most }

    /// Puts files in the box before they are read, all that were picked at once, so Send waits for every one of them.
    func hold(_ names: [String]) -> [UUID] {
        let room = max(0, Self.most - attached.count), new = names.prefix(room).map { Attached(name: $0, picture: nil, at: .sending) }
        refused = names.count > room ? "Up to \(Self.most) at a time." : nil
        attached += new
        return new.map(\.id)
    }
    /// What a held file holds: it goes to the board at once, as on the web, so pressing Send never waits on it. No data: it couldn't be read.
    func fill(_ id: UUID, _ data: Data?, to source: (any AnswerSource)?) async {
        guard let name = attached.first(where: { $0.id == id })?.name else { return } // taken out meanwhile
        guard let data else { remove(id); refused = "\(name) couldn’t be read."; return }
        guard let file = await Task.detached(operation: { Upload(data, name: name) }).value else {
            remove(id); refused = "\(name) can’t be sent. Pictures up to 5 MB and plain text up to 1 MB can."
            return
        }
        guard let i = attached.firstIndex(where: { $0.id == id }) else { return }
        attached[i].picture = file.picture
        do {
            guard let source else { throw BoardError.notRunning }
            set(id, .kept(try await source.upload(file.data, type: file.type, project: project)))
        } catch { if attached.contains(where: { $0.id == id }) { set(id, .failed(Desk.why(error))); refused = "\(name) didn’t go: \(Desk.why(error))" } }
    }
    func add(_ data: Data, name: String, to source: (any AnswerSource)?) async { if let id = hold([name]).first { await fill(id, data, to: source) } }
    func remove(_ id: UUID) { attached.removeAll { $0.id == id }; refused = nil }
    /// Takes out what was sent, and leaves what was written or added while it went.
    func sent(_ was: String, _ paths: [String]) {
        if words.hasPrefix(was) { text = String(words.dropFirst(was.count)).trimmingCharacters(in: .whitespacesAndNewlines) }
        attached.removeAll { if case let .kept(path) = $0.at { paths.contains(path) } else { false } }
        refused = nil
    }
    private func set(_ id: UUID, _ at: Attached.At) { if let i = attached.firstIndex(where: { $0.id == id }) { attached[i].at = at } }
}
