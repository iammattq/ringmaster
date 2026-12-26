import SwiftUI

/// The approvals that wait for Face ID (T1034): a press that this phone's key signs isn't signed at once. It waits here, as
/// the very lines the board would have signed, and one Face ID signs all of them. The rules are those of the web board's
/// tray (board/src/stack/tray.ts): at most five lines, a project's own, and only in memory. Just before Face ID each question
/// is read again: one that changed or left the list goes out alone, with why, and the rest go. What is signed is exactly
/// the lines that were shown, and they are read once more after Face ID, before anything is sent.
@Observable @MainActor
final class Approvals {
    /// The lines one Face ID signs at most.
    static let most = 5

    /// One press: its answers as they are sent, and the lines they need signed. A look and its merge are two lines.
    struct Entry: Equatable, Identifiable {
        /// The For you item it was pressed on.
        var item: String
        var answers: [Press.Answered]
        var lines: [Signing.Line]
        /// The project the text is for, as it says itself.
        var folder: String
        /// What a permission prompt asks to run, whole, by its number: its title cuts it short.
        var commands: [String: [String]] = [:]
        var id: String { answers.map(\.id).joined(separator: " ") }
        /// The answers that go with it and need no signature: a “Not yet” beside its look, or a look beside its merge.
        var beside: [Press.Answered] { answers.filter { a in !lines.contains { $0.id == a.id } } }
        static func goes(_ a: Press.Answered) -> String { "Goes with it: “\(a.text)” on \(a.id)" }
        /// How many pictures go with one of its answers, in words; nil for none.
        func pictures(_ id: String?) -> String? {
            let n = answers.first { $0.id == id }?.images.count ?? 0
            return n == 0 ? nil : n == 1 ? "With 1 image" : "With \(n) images"
        }
        fileprivate var ids: Set<String> { Set(answers.map(\.id)) }
        fileprivate func shares(_ other: Entry) -> Bool { answers.contains { a in other.answers.contains { $0.id == a.id } } }
        /// For a note: its words and its question's title.
        fileprivate var named: String { lines.map { "“\($0.short)” on \($0.title ?? $0.id ?? "a card")" }.joined(separator: ", ") }
    }
    /// What is said of some answers, until it is put away or they have gone.
    private struct Note: Equatable {
        enum About {
            /// Ones it names, that went out of the list.
            case these
            /// A whole send that failed: only the ones that still wait in the list. It names none, so with those gone it would seem to be about the next send.
            case send
            /// Ones that didn't go in, which is over once they have; `busy`, also once the send they came during has ended.
            case full, busy
            var isOut: Bool { self == .full || self == .busy }
        }
        var ids: Set<String>, text: String, about = About.these
        /// From before the send that is on: what that says of the same answers takes its place.
        var old = false
    }
    private struct List: Equatable { var entries: [Entry] = []; var notes: [Note] = []; var sending = false; /** The sheet began to close before Face ID was asked. */ var closed = false }
    private var all: [String: List] = [:]
    /// Another one for each board opened: a press that was on its way in on the last board has nowhere to go.
    private(set) var turn = 0

    func entries(in project: String) -> [Entry] { all[project]?.entries ?? [] }
    func isSending(_ project: String) -> Bool { all[project]?.sending ?? false }
    /// What wasn't sent or didn't go in, until it is put away or has gone after all.
    func said(in project: String) -> Desk.Word? {
        guard let notes = all[project]?.notes, !notes.isEmpty else { return nil }
        return Desk.Word(item: "", text: notes.map(\.text).joined(separator: "\n"), project: project, waits: false)
    }
    /// All of that, read in a project: its own first. One of another project names it (`Desk.Word.said`), as a send can end after its project was left.
    func said(from here: String) -> [Desk.Word] { ([here] + all.keys.filter { $0 != here }.sorted()).compactMap { said(in: $0) } }
    private func note(_ text: String, _ ids: Set<String>, _ project: String, _ about: Note.About = .these) {
        var notes = all[project]?.notes ?? [], ids = ids
        for i in notes.indices where about.isOut ? notes[i].about.isOut : notes[i].old { notes[i].ids.subtract(ids) }
        notes.removeAll(where: \.ids.isEmpty)
        if let i = notes.firstIndex(where: { $0.text == text }) { ids.formUnion(notes.remove(at: i).ids) }
        all[project, default: List()].notes = notes + [Note(ids: ids, text: text, about: about)]
    }
    /// They have gone, or only gone in: what was said of them is over.
    private func settle(_ ids: Set<String>, _ project: String, _ which: (Note) -> Bool = { _ in true }) {
        guard var notes = all[project]?.notes else { return }
        for i in notes.indices where which(notes[i]) { notes[i].ids.subtract(ids) }
        all[project]?.notes = notes.filter { !$0.ids.isEmpty }
    }
    /// The list has changed: what was said of a whole send is over with the last one of it that waited.
    private func trim(_ project: String) {
        let waits = entries(in: project).reduce(into: Set()) { $0.formUnion($1.ids) }
        for i in all[project]?.notes.indices ?? 0..<0 where all[project]?.notes[i].about == .send { all[project]?.notes[i].ids.formIntersection(waits) }
        all[project]?.notes.removeAll(where: \.ids.isEmpty)
    }

    // MARK: what can still go

    /// The board's own words for a question that isn't the one that was read (core/board/press-touch.mjs).
    private static let refusal = "The question has changed since this page showed it: read it again, then answer"
    static let changed = "The question has changed since you pressed it: read it again, then answer"
    static let gone = "It already has an answer, or is off the list"
    private static let lost = "The board couldn’t be reached. Nothing was sent"
    private static let other = "The board asked this phone to sign something this list doesn’t show. Nothing was sent"
    private static let unheard = "The board didn’t answer, so these may or may not have gone. Send again: what went is taken out first"

    /// Why an entry can't go as it stands on the board now; nil when it can.
    static func why(_ e: Entry, on s: BoardState) -> String? {
        let on = Set(s.queue.decide.map(\.id) + s.queue.look.map(\.id) + (s.queue.run ?? []).map(\.id))
        if e.answers.contains(where: { s.answers[$0.id] != nil || !on.contains($0.id) }) { return gone }
        return e.answers.contains { $0.rev != s.cardRevs?[$0.id] } ? changed : nil
    }
    /// The same, as far as this phone knows. Not while they are sent, when their own answers show on the board.
    func stale(_ e: Entry, in s: BoardState) -> String? { isSending(s.project.name) ? nil : Self.why(e, on: s) }
    func stale(_ e: Entry, in board: Board) -> String? { board.state.flatMap { stale(e, in: $0) } }
    /// The ones that can still go: they have left For you, and each of their lines takes a place.
    func ready(in board: Board) -> [Entry] { entries(in: board.project).filter { stale($0, in: board) == nil } }
    func places(in board: Board) -> Int { ready(in: board).flatMap(\.lines).count }
    /// Whether an item of For you waits here and not there.
    func holds(_ item: String, in s: BoardState) -> Bool {
        entries(in: s.project.name).contains { e in (e.item == item || e.answers.contains { $0.id == item }) && stale(e, in: s) == nil }
    }

    /// How many wait, in words. None of them, when each one's question has changed.
    static func wait(_ n: Int) -> String { n == 0 ? "An approval can’t be sent as it is" : n == 1 ? "1 approval waits for Face ID" : "\(n) approvals wait for Face ID" }

    // MARK: in and out

    /// Puts a press in, or says why not. The same question pressed again takes its first press's place. One that can't go any
    /// more takes none of the places; which those are isn't known while another project is open, so then all of them count.
    @discardableResult func add(_ e: Entry, on board: Board, in its: String? = nil) -> Bool {
        let project = its ?? board.project, others = entries(in: project).filter { !$0.shares(e) }
        let used = others.filter { board.project != project || stale($0, in: board) == nil }.flatMap(\.lines).count + e.lines.count
        let why = isSending(project) ? "The approvals are being sent. Press it again in a moment."
            : used > Self.most ? "Only \(Self.most) approvals can wait, so \(e.named) didn’t go in. Send them or take one out first." : nil
        if let why { note(why, e.ids, project, isSending(project) ? .busy : .full); return false }
        all[project, default: List()].entries = others + [e]
        settle(e.ids, project) { $0.about.isOut }
        trim(project)
        return true
    }
    func take(_ e: Entry, in project: String) {
        guard !isSending(project) else { return }
        all[project]?.entries.removeAll { $0.id == e.id }
        trim(project)
    }
    /// Answered another way from here, as with “Not yet” on one whose question changed.
    func answered(_ ids: [String], in project: String) {
        if !isSending(project) { all[project]?.entries.removeAll { $0.answers.contains { ids.contains($0.id) } } }
        settle(Set(ids), project)
        trim(project)
    }
    func hush(_ project: String) { all[project]?.notes = [] }
    /// Another board is open: nothing pressed on the last one is sent to it.
    func empty() { all = [:]; turn += 1 }
    /// The sheet is closing, or shows another project's: Face ID isn't asked any more for a list nobody sees, whichever
    /// project's it was. One already asked goes on.
    func close() { for project in all.keys where isSending(project) { all[project]?.closed = true } }

    // MARK: sending

    /// Takes the ones that can't go any more out, each with its note. The ones left, and what is said of them when others went
    /// out too late for this Face ID.
    private func sift(_ project: String, _ of: [Entry], _ stale: (Entry) -> String?) -> (left: [Entry], rest: String?) {
        let out = of.compactMap { e in stale(e).map { (e, $0) } }, left = of.filter { e in !out.contains { $0.0.id == e.id } }
        guard !out.isEmpty else { return (left, nil) }
        all[project]?.entries.removeAll { e in out.contains { $0.0.id == e.id } }
        for (e, why) in out { note("\(e.named) \(why == Self.gone ? "is out of the list" : "wasn’t sent"). \(why).", e.ids, project) }
        return (left, "The rest wait: one Face ID signs the whole list, so send them again")
    }

    /// One Face ID for every line shown, and one press with all of it: the entries that went, none when nothing did. What isn't
    /// sent stays, with why.
    func send(_ board: Board) async -> [Entry] {
        let project = board.project, mine = turn // another board opened meanwhile has lists of its own
        guard !isSending(project), !entries(in: project).isEmpty, let source = board.answers else { return [] }
        all[project]?.sending = true; all[project]?.closed = false
        for i in all[project]?.notes.indices ?? 0..<0 { all[project]?.notes[i].old = true }
        defer { if turn == mine { all[project]?.sending = false; all[project]?.notes.removeAll { $0.about == .busy } } }
        func say(_ why: String) -> [Entry] {
            guard turn == mine else { return [] }
            let left = entries(in: project)
            guard !left.isEmpty else { return [] } // each one went out, and its own line says so
            note(why.replacing(/[.\s]+$/, with: "") + ".", left.reduce(into: []) { $0.formUnion($1.ids) }, project, .send)
            return []
        }
        func read() async -> BoardState? {
            guard let s = try? await source.state(project: project), turn == mine else { return nil }
            board.take(s, project)
            return s
        }

        guard let now = await read() else { return say(Self.lost) }
        let left = sift(project, entries(in: project)) { Self.why($0, on: now) }.left, lines = left.flatMap(\.lines)
        guard !left.isEmpty else { return [] }
        // one marked stale took no place, and can go after all: its branch is back where it was, say
        guard lines.count <= Self.most else { return say("One Face ID signs at most \(Self.most) approvals. Take \(lines.count - Self.most) out first") }
        let press = Press.tray(left.flatMap(\.answers))
        do {
            var signed: Signed?
            let need: Board.Need
            do { need = try await board.need(press, item: nil, project: project) } catch BoardError.noAnswer, BoardError.notRingmaster { return say(Self.lost) } // only asked, so nothing can have gone
            guard turn == mine, all[project]?.closed == false, board.project == project else { return [] } // Face ID never comes up over another project
            switch need {
            case .none: break
            case .page: return say("The board doesn’t take this phone’s key any more, so nothing was sent. Take one out to answer it in Safari, or see Settings")
            case let .sign(signing):
                guard signing.lines == lines, left.allSatisfy({ $0.folder == signing.project }) else {
                    return say(sift(project, left) { e in e.lines.allSatisfy(signing.lines.contains) ? nil : Self.changed }.rest ?? Self.other)
                }
                do { signed = try await signing.signed(with: board.keys) } catch KeyTrouble.cancelled { return [] } catch {
                    let why = if case let KeyTrouble.failed(words) = error { words } else { error.localizedDescription }
                    return say("This phone couldn’t sign, so nothing was sent. \(why) If Face ID was set up again, make a new key in Settings")
                }
            }
            let time = LeavingTime(); defer { time.end() } // signed: the app may be left now
            guard let after = await read() else { return say(Self.lost) }
            if let rest = sift(project, left, { Self.why($0, on: after) }).rest { return say(rest) }
            guard try await board.send(press, signed: signed, item: nil, project: project) == .done else { return say("The board asked for this phone’s key again. Nothing was sent") }
        } catch let BoardError.refused(words) {
            // one changed after the last look: the board refused them all, and only that one goes out
            guard words.hasPrefix(Self.refusal) else { return say(words) }
            guard let after = await read() else { return say(Self.changed) }
            return say(sift(project, left) { Self.why($0, on: after) }.rest ?? Self.changed)
        } catch BoardError.noAnswer, BoardError.notRingmaster { return say(Self.unheard) } catch { return say("Nothing was sent: \(Desk.why(error))") }
        guard turn == mine else { return left }
        all[project]?.entries.removeAll { e in left.contains { $0.id == e.id } }
        for e in left { settle(e.ids, project) }
        return left
    }
}

/// What waits, in full, and the one button that sends it. It opens from the green button, and closes with the last one.
struct ApprovalsSheet: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    private var list: Approvals { session.nav.desk.approvals }

    var body: some View {
        let entries = list.entries(in: board.project), places = list.places(in: board), sending = list.isSending(board.project), said = list.said(from: board.project)
        let big = size.isAccessibilitySize, head = big ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 10))
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                head {
                    Text("Approvals").font(.inter(18, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader).layoutPriority(1)
                    Text("\(places) of \(Approvals.most) in \(entries.first?.folder ?? board.project)").font(.inter(14)).monospacedDigit().foregroundStyle(Color.muted)
                        .lineLimit(big ? nil : 1).truncationMode(.middle).accessibilityLabel("\(places) of \(Approvals.most) wait, in \(entries.first?.folder ?? board.project)")
                }
                Spacer()
                Button { list.close(); dismiss() } label: { Icon("x", 20).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close")
            }
            .padding(.leading, 20).padding(.trailing, 8).padding(.top, 16)
            ScrollView {
                Rows { ForEach(entries) { row($0) } }.disabled(sending).padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 16)
            }
            .scrollBounceBehavior(.basedOnSize)
            VStack(spacing: 10) {
                ForEach(said, id: \.project) { word in SaidLine(word: word) { list.hush(word.project) } }
                Button { Task { await session.nav.desk.approve(board) } } label: { Text(sending ? "Signing…" : Self.button(places, of: entries.flatMap(\.lines).count)).multilineTextAlignment(.center).padding(.vertical, 8) }
                    .buttonStyle(BrandButton(wide: true)).disabled(sending || places == 0).opacity(places == 0 ? 0.5 : 1)
            }
            .padding(.horizontal, 20).padding(.top, 10).padding(.bottom, 12)
        }
        .animation(.snappy(duration: 0.2), value: entries).animation(.snappy(duration: 0.2), value: said)
        .onChange(of: entries.isEmpty) { if entries.isEmpty { dismiss() } }
        .onChange(of: board.project) { list.close() } // it stays open when that one has approvals waiting too
        .onDisappear { list.close() } // half a second late: `Nav.sheet` stops it as the sheet starts down, let go of or by its X
    }
    static func button(_ ready: Int, of all: Int) -> String { all == 1 ? "Approve with Face ID" : ready == all ? "Approve all \(all) with Face ID" : "Approve \(ready) with Face ID" }

    private func row(_ e: Approvals.Entry) -> some View {
        let big = size.isAccessibilitySize, layout = big ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .top, spacing: 0))
        return layout {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(e.lines.enumerated()), id: \.offset) { _, line in
                    SignLine(line: line)
                    if let pictures = e.pictures(line.id) { faint(pictures) }
                    if let runs = line.id.flatMap({ e.commands[$0] }) {
                        ForEach(runs, id: \.self) { Text($0).font(.system(size: 13, design: .monospaced)).foregroundStyle(Color.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }.padding(.horizontal, 14).padding(.bottom, 10)
                    }
                }
                ForEach(e.beside, id: \.id) { a in
                    faint(Approvals.Entry.goes(a))
                    if let pictures = e.pictures(a.id) { faint(pictures) }
                }
                if let why = list.stale(e, in: board) { Text("\(why). This one won’t be sent.").font(.inter(13)).foregroundStyle(Color.red).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 14).padding(.bottom, 14) }
            }
            Button("Take out") { list.take(e, in: board.project) }.font(.inter(14, .semibold)).foregroundStyle(Color.link).buttonStyle(.plain)
                .frame(minWidth: 44, minHeight: 44).contentShape(.rect).padding(.horizontal, 14).padding(.bottom, big ? 6 : 0)
                .accessibilityLabel("Take out \((e.lines.map { "“\($0.short)” on \($0.id ?? "a card")" } + e.beside.map { "“\($0.text)” on \($0.id)" }).joined(separator: " and "))")
        }
    }
    /// What goes with a line and is not signed itself, whole, with its spaces and line breaks.
    private func faint(_ words: String) -> some View {
        Text(words).font(.inter(13)).foregroundStyle(Color.muted).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 14).padding(.bottom, 10)
    }
}

#if DEBUG
/// For the pictures and the clip, with `-touch yes -key saved`: `-approve <codes>` presses each one's first choice, `-pair <look>,<decide>`
/// answers a look with a picture and “Not yet” to its merge, `-changed <code>`
/// then puts another question under one of them, and `-send yes` sends the list.
extension Approvals {
    static func play(_ desk: Desk, _ board: Board) async {
        for code in Launch.text("approve").split(separator: ",").map(String.init) { await press(code, desk, board) }
        let pair = Launch.text("pair").split(separator: ",").map(String.init)
        if pair.count == 2 {
            let both: Press = .answers([.init(id: pair[0], text: "Good", rev: desk.rev(pair[0], board), images: ["attachments/a.png"]), .init(id: pair[1], text: "Not yet", rev: desk.rev(pair[1], board))])
            _ = await desk.press(both, item: pair[0], label: "Not yet", on: board)
        }
        if !Launch.text("changed").isEmpty, let sample = board.answers as? SampleSource { board.take(await sample.reword(Launch.text("changed")), board.project) }
        if Launch.on("send") { await desk.approve(board) }
    }
    static func press(_ code: String, _ desk: Desk, _ board: Board) async {
        guard let item = desk.cards(board).first(where: { $0.code == code }), let first = item.choices.first else { return }
        if case let .look(look, _) = item.ask { desk.opened(look: look.id, in: board.project) }
        guard let press = desk.press(onCard: first, of: item, on: board) else { return }
        _ = await desk.press(press, item: item.id, label: first.label, on: board)
    }
}
extension SampleSource {
    fileprivate func reword(_ id: String) -> BoardState { board.cardRevs?[id] = "another"; return board }
}
#endif
