import SwiftUI

/// What is being written and sent: each item's half-written answer, and the press that can still be undone. It is kept
/// while the sheet is closed and while another project is open.
@Observable @MainActor
final class Desk {
    /// A press waits this long before it goes, as on the web.
    var hold = Duration.seconds(5)

    struct Held: Equatable, Identifiable {
        let id = UUID(); var item: String; var label: String; var press: Press; var project: String; /** When it was pressed, and when it goes. */ var from = Date.now, at = Date.now
        /// The whole seconds left, as the web counts them: from five down to one.
        func left(at now: Date) -> Int { max(1, Int((at.timeIntervalSince(now) - 0.01).rounded(.up))) }
    }
    /// What became of the last press, when there's something to say.
    struct Word: Equatable {
        var item: String; var text: String; /** The board's page that finishes it. */ var page: URL?; var project = ""
        /// It didn't go, and its item still waits: For you opens there.
        var failed = false
        /// It is about an item that waits: once that is answered, there is nothing left to say.
        var waits = true
        /// Nobody has seen it yet: the press was on its way by itself, and For you may be closed or another project open.
        var loose = false
        /// The line, read in a project: from another one it names its own.
        func said(in here: String) -> String { (here == project ? "" : "In \(project): ") + text + (failed ? here == project ? " Answer again here." : " Answer again there." : "") }
    }

    /// What waits for Face ID instead of going.
    let approvals = Approvals()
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
    /// It didn't go: the next try is for the wording there now. When the board said no, a look's answer kept for the two to go
    /// together isn't sent again either: it was for the look as it was, and would be refused each time.
    private func reread(_ press: Press, _ item: String, _ project: String, after error: Error) {
        for key in Set(press.answered + [item]).map({ project + "\n" + $0 }) {
            revs[key] = nil
            if case BoardError.refused = error { drafts[key]?.first = nil }
        }
    }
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

    /// The press a choice is, with the words and files in the item's box. None while it waits for words, for a file, or for
    /// the decide that goes with it.
    func press(for choice: ForYouItem.Choice, of item: ForYouItem, on board: Board) -> Press? {
        guard let box = AnswerBox(item, self, board), !choice.needsWords || !box.draft.words.isEmpty else { return nil }
        return press(for: Options.with(notes: box.draft.words, choice.sends), in: box, of: item, on: board)
    }
    func press(for text: String, in box: AnswerBox, of item: ForYouItem, on board: Board) -> Press? {
        guard box.draft.isReady, box.draft.words.count <= 4000 else { return nil }
        return answer(text, to: box.id, of: item, images: box.draft.images, on: board)
    }

    /// The looks opened in full since the app started.
    @ObservationIgnored private var looked: Set<String> = []
    func opened(look id: String, in project: String) { looked.insert(project + "\n" + id) }
    /// The press a choice is on the item's card in the stack. None when the item has to be opened for it, as on the web: it
    /// needs words, something is written already, the look wasn't opened yet, or a decide goes with it.
    func press(onCard choice: ForYouItem.Choice, of item: ForYouItem, on board: Board) -> Press? {
        if case let .look(look, decide) = item.ask, decide != nil || !looked.contains(board.project + "\n" + look.id) { return nil }
        guard !choice.needsWords, draft(item.id, in: board.project).isEmpty else { return nil }
        return press(for: choice, of: item, on: board)
    }

    /// "Needs work", alone or with words after a colon: the server's own rule (core/board/actions.mjs, endsPair).
    nonisolated static func endsPair(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).prefixMatch(of: /(?i)needs work(?::|$)/) != nil }

    /// The cards in the stack: one that can still be undone keeps its place.
    func cards(_ board: Board) -> [ForYouItem] { waiting(board, but: going) }
    /// The items still to answer: not the one just pressed.
    func left(_ board: Board) -> [ForYouItem] { waiting(board, but: going + [held].compactMap { $0 }) }
    /// How many For you says wait: an approval that waits for Face ID has left it, until it is taken out or can't go.
    func count(_ board: Board) -> Int { board.state.map { s in s.waiting.count { !approvals.holds($0.id, in: s) } } ?? 0 }
    /// Nothing waits, nothing is on its way and nothing is left to say here: the stack closes.
    func isDone(_ board: Board) -> Bool { board.state != nil && cards(board).isEmpty && held == nil && asking == nil && going.isEmpty && word?.project != board.project && approvals.said(in: board.project) == nil }
    private func waiting(_ board: Board, but away: [Held]) -> [ForYouItem] {
        let away = away.filter { $0.project == board.project }.map(\.item)
        guard let s = board.state else { return [] }
        return s.forYou.filter { !away.contains($0.id) && !approvals.holds($0.id, in: s) && !reading.contains(board.project + "\n" + $0.id) }
    }

    /// Answers read in the sheet, on their way to being marked so: out of the stack at once, so none is pressed as it goes.
    private var reading: Set<String> = []
    func read(_ questions: Set<String>, on board: Board) {
        let project = board.project
        for id in questions where board.state?.questions?.first(where: { $0.id == id })?.answerWaits == true {
            let item = "answer-" + id, key = project + "\n" + item
            guard held?.item != item, checking?.item != item else { continue } // a press on it settles it
            reading.insert(key)
            Task { _ = try? await board.press(.mark(.read, id), project: project); reading.remove(key) }
        }
    }

    /// The press that didn't go in the project that is open, until For you has shown it.
    func failure(in board: Board) -> Word? { word.flatMap { $0.failed && $0.loose && $0.project == board.project && board.state != nil ? $0 : nil } }
    /// The line about the last press, where it is to be read: its own project, or any while nobody has seen it.
    func line(in board: Board) -> Word? { word.flatMap { $0.project == board.project || $0.loose ? $0 : nil } }
    /// For you closes: its line was there to read. One about another project stays until it is put away.
    func seen(in project: String) { if word?.project == project { word?.loose = false } }
    /// The board was read again: a line about an item that no longer waits goes, as when it was finished in Safari.
    func settle(_ board: Board) {
        guard let word, word.waits, word.project == board.project, let items = board.state?.forYou else { return }
        if !items.contains(where: { $0.id == word.item || $0.answers.contains(word.item) }) { self.word = nil }
    }
    private func needsKey(_ label: String, _ item: String, _ page: URL, _ project: String) -> Word {
        Word(item: item, text: "“\(label)” on \(ForYouItem.code(item)) needs your key. Finish it on the board’s page in Safari.", page: page, project: project, loose: true)
    }
    private func unsigned(_ label: String, _ item: String, _ project: String) -> Word {
        Word(item: item, text: "“\(label)” on \(ForYouItem.code(item)) wasn’t signed, so nothing was sent.", project: project)
    }
    private func didNotGo(_ label: String, _ item: String, _ error: Error, _ project: String) -> Word {
        Word(item: item, text: "“\(label)” on \(ForYouItem.code(item)) didn’t go: \(Self.why(error))", project: project, failed: true, loose: true)
    }

    /// A press on an item. The board is asked first whether it needs the designer's key. If it doesn't, it goes in five
    /// seconds unless undone. If it does, it waits with the other approvals for one Face ID (Product/Approvals.swift); with no
    /// key of this phone's own that the board has saved, nothing is sent and the page that takes it is given back, to be opened in Safari.
    func press(_ press: Press, item: String, label: String, on board: Board) async -> URL? {
        guard asking == nil else { return nil }
        let project = board.project
        asking = item; word = nil; checking = Checking(item: item, label: label)
        defer { asking = nil; checking = nil }
        let turn = approvals.turn, runs = commands(press, board) // another project may be open once the board has answered
        do {
            let need = try await board.need(press, item: item, project: project)
            if checking?.then == .drop { return nil }
            switch need {
            case .none: break
            case let .page(page): word = needsKey(label, item, page, project); return page
            case let .sign(signing): wait(.init(item: item, answers: press.answers, lines: signing.lines, folder: signing.project, commands: runs), label, board, project, turn); return nil
            }
        } catch {
            if checking?.then == .drop { return nil }
            reread(press, item, project, after: error)
            word = didNotGo(label, item, error, project)
            return nil
        }
        await sendNow(board) // one at a time: the last one goes before this one waits
        if checking?.then == .drop { return nil }
        let from = Date.now, mine = Held(item: item, label: label, press: press, project: project, from: from, at: from + hold / .seconds(1))
        held = mine
        if checking?.then == .send { await sendNow(board); return nil }
        timer = Task { [weak self] in
            guard let hold = self?.hold else { return }
            try? await Task.sleep(for: hold)
            guard !Task.isCancelled, let self, self.held == mine else { return }
            self.timer = nil // sendNow stops a timer that is still waiting; this one is what sends, and stopping it would stop the request
            await self.sendNow(board)
        }
        return nil
    }

    /// An approval goes in with the others that wait for Face ID, or it is said why it can't. Its words stay in its box, for
    /// when it is taken out; a look's answer kept for its merge doesn't, as the look may be another by then.
    private func wait(_ e: Approvals.Entry, _ label: String, _ board: Board, _ project: String, _ turn: Int) {
        guard turn == approvals.turn else { // another board was opened meanwhile: said there too, whatever its projects are called
            word = unsigned(label, e.item, project); word?.loose = true; word?.waits = false
            return
        }
        guard approvals.add(e, on: board, in: project) else { return }
        draft(e.item, in: project).first = nil
        let here = board.project == project
        AccessibilityNotification.Announcement("“\(label)” waits for Face ID\(here ? ". \(approvals.places(in: board)) of \(Approvals.most)" : " in \(project)").").post()
    }
    /// What the permission prompts among them ask to run.
    private func commands(_ press: Press, _ board: Board) -> [String: [String]] {
        let asked = (board.state?.queue.run ?? []).filter { r in r.auto == "permission" && !r.commands.isEmpty && press.answers.contains { $0.id == r.id } }
        return Dictionary(asked.map { ($0.id, $0.commands) }) { $1 }
    }
    /// One Face ID for all that waits. What went has no half-written answer left to keep.
    func approve(_ board: Board) async {
        let project = board.project
        let went = await approvals.send(board)
        for e in went { for id in Set(e.answers.map(\.id) + [e.item]) { drafts[project + "\n" + id] = nil } }
        if !went.isEmpty { let n = went.flatMap(\.lines).count; AccessibilityNotification.Announcement(n == 1 ? "The approval was sent" : "\(n) approvals were sent").post() }
    }

    /// A press that isn't held: an answer's buttons, a release after its own question, an alarm put away.
    func now(_ press: Press, item: String, label: String, on board: Board) async -> (sent: Bool, page: URL?) {
        guard asking == nil else { return (false, nil) }
        let project = board.project
        asking = item; word = nil
        let waits = board.state?.forYou.contains { $0.id == item } == true
        defer { asking = nil }
        do {
            switch try await board.press(press, item: item, project: project) {
            case .done: return (true, nil)
            case .unsigned: word = unsigned(label, item, project); word?.waits = waits; return (false, nil)
            case let .key(page): word = needsKey(label, item, page, project); word?.waits = waits; word?.loose = false; return (false, page)
            }
        } catch {
            word = Word(item: item, text: "“\(label)” didn’t go: \(Self.why(error))", project: project, waits: waits)
            return (false, nil)
        }
    }

    func undo() { timer?.cancel(); held = nil }

    /// A press the board is still being asked about: closing For you sends it as soon as it can go, and opening its card drops it.
    private struct Checking { enum Then { case hold, send, drop }; var item: String, label: String, then = Then.hold }
    @ObservationIgnored private var checking: Checking?
    /// Takes an item's press back, held or still being asked about. Its label, when there was one.
    func takeBack(_ item: String, in project: String) -> String? {
        if let held, held.item == item, held.project == project { undo(); return held.label }
        guard let mine = checking, mine.item == item else { return nil }
        checking?.then = .drop
        return mine.label
    }
    /// An item is opened to be answered in full: its press goes no further, and it says so. Whether there was one.
    @discardableResult func open(_ asked: String?, on board: Board) -> Bool {
        guard let asked, let item = board.state?.forYou.first(where: { $0.id == asked || $0.code == asked }), let label = takeBack(item.id, in: board.project) else { return false }
        word = Word(item: item.id, text: "“\(label)” wasn’t sent. Answer it here.", project: board.project)
        return true
    }
#if DEBUG
    /// What the next press runs into, for the picture of one that didn't go.
    @ObservationIgnored var fails: BoardError?
#endif

    /// Sends what is held, at once: the time is up, another press came, or the sheet or the app is closing.
    func sendNow(_ board: Board) async {
        timer?.cancel()
        guard let mine = held else { return }
        held = nil
        await send(mine, board)
    }
    private func send(_ mine: Held, _ board: Board) async {
        going.append(mine)
        defer { going.removeAll { $0.id == mine.id } }
        do {
            #if DEBUG
            if let fails { throw fails }
            #endif
            // read again first: what was answered on the web meanwhile isn't answered twice, and nothing is sent blind
            guard let fresh = try await board.answers?.state(project: mine.project) else { return }
            guard let now = fresh.forYou.first(where: { $0.id == mine.item }) else {
                let paired = fresh.queue.look.contains { $0.for == mine.item && fresh.answers[$0.id] == nil } && fresh.answers[mine.item] == nil
                board.take(fresh, mine.project)
                word = Word(item: mine.item, text: "“\(mine.label)” not sent: \(mine.item.replacing(/^(answer|alarm)-/, with: "")) \(mine.item.hasPrefix("alarm-") ? "has cleared" : paired ? "now has a look with it" : "was answered elsewhere").", project: mine.project, waits: false, loose: true)
                return
            }
            // the look still waits, but the decide answered with it may not: that answer isn't replaced
            if let gone = mine.press.answered.first(where: { !now.answers.contains($0) }) {
                board.take(fresh, mine.project)
                draft(mine.item, in: mine.project).first = nil // the look is answered afresh, not with what was kept
                word = Word(item: mine.item, text: "“\(mine.label)” not sent: \(gone) \(fresh.answers[gone] == nil ? "changed on the board" : "was answered elsewhere"). Look again before you answer \(now.code).", project: mine.project, loose: true)
                return
            }
            // nobody may be looking any more, so one that has come to need the key since is only said, not shown to be signed
            if case let .key(page) = try await board.send(mine.press, signed: nil, item: now.id, project: mine.project) {
                word = needsKey(mine.label, mine.item, page, mine.project)
                return
            }
            approvals.answered(mine.press.answered, in: mine.project)
            for id in Set(mine.press.answered + [mine.item]) { drafts[mine.project + "\n" + id] = nil }
        } catch {
            reread(mine.press, mine.item, mine.project, after: error)
            word = didNotGo(mine.label, mine.item, error, mine.project)
        }
    }

    /// Sends what is held now that For you or the app is closing, and sees what is on its way to its end, with the time iOS
    /// gives an app that is leaving. None when nothing is.
    @discardableResult func finish(_ board: Board) -> Task<Void, Never>? {
        guard held != nil || checking != nil || !going.isEmpty else { return nil }
        if checking?.then == .hold { checking?.then = .send }
        let time = LeavingTime()
        return Task {
            await sendNow(board)
            while checking != nil || !going.isEmpty { try? await Task.sleep(for: .milliseconds(50)) }
            time.end()
        }
    }
    /// Why a press or an upload failed, in a sentence.
    nonisolated static func why(_ error: Error) -> String {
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

/// The time iOS gives an app that is leaving, given back once: when the press has gone, or when iOS calls it in.
@MainActor final class LeavingTime {
    private var id = UIBackgroundTaskIdentifier.invalid
    init() { id = UIApplication.shared.beginBackgroundTask { self.end() } }
    func end() { if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid } }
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
    /// Moves everything to a box that is empty. Not while a file is on its way: it lands in the box it was picked for.
    func carry(to other: Draft) {
        guard !isEmpty, other.isEmpty, !isSending else { return }
        other.text = text; other.attached = attached; other.refused = refused
        text = ""; attached = []; refused = nil
    }
    /// Takes out what was sent, and leaves what was written or added while it went.
    func sent(_ was: String, _ paths: [String]) {
        if words.hasPrefix(was) { text = String(words.dropFirst(was.count)).trimmingCharacters(in: .whitespacesAndNewlines) }
        attached.removeAll { if case let .kept(path) = $0.at { paths.contains(path) } else { false } }
        refused = nil
    }
    private func set(_ id: UUID, _ at: Attached.At) { if let i = attached.firstIndex(where: { $0.id == id }) { attached[i].at = at } }
}
