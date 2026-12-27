import SwiftUI

/// What GET /api/card-chat gives (core/types.d.ts CardChatLine, CardHistoryEntry): what was said in a card's chat, and what happened to the card.
struct CardThread: Decodable, Equatable, Sendable {
    /// `from`: "you", the card's "host", the "pm", or a "note" to who builds it.
    struct Line: Decodable, Equatable, Sendable {
        var at: String?; var from: String; var text: String?
        /// The host's: it couldn't answer; and the note it wrote for the builder, `scope` when that changes the brief.
        var failed: Bool?; var draft: String?; var scope: Bool?
        /// A note's: where it went, and to whom.
        var status: String?; var member: String?
        /// The number the card had when it was said: shown, never acted on.
        var was: String?
    }
    struct Event: Decodable, Equatable, Sendable { var at: String?; var kind: String; var text: String; var full: String?; var images: [String]?; var who: String?; var id: String? }
    var lines: [Line]
    var history: [Event] = []

    /// A board from before the app could ask for a card's chat (T1077) answers so, as it does for all the app can't do.
    static let tooOld = BoardError.refused("The app can’t do that. Open the board’s page instead")
}

/// The rules of a card's chat, the web's own (board/src/ly1/CardChat.tsx), tested on its test's cases.
enum CardTalk {
    typealias Brief = BoardState.CardChat
    static let most = 4000
    /// How much of the conversation a card was made from shows before its fold.
    static let shown = 2

    struct Said: Identifiable, Equatable {
        enum Who: String { case you = "You", host = "Host", pm = "PM", conclusion = "Conclusion" }
        var id: String; var who: Who; var text: String; var images: [String] = []
        /// The note this is, with where it went.
        var note: CardThread.Line?
    }
    enum Row: Identifiable, Equatable {
        case said(Said), event(Int, CardThread.Event), fold(Int), mark(String)
        /// The host's turn: what it has said so far, or that it asks the PM.
        case waiting(String, asking: Bool)
        var id: String { switch self { case let .said(s): s.id; case let .event(i, e): "event-\(i)-\(e.kind)"; case .fold: "fold"; case let .mark(m): "mark-" + m; case .waiting: "waiting" } }
    }

    private static func key(_ l: CardThread.Line, _ i: Int) -> String { "\(l.from)-\(i)-\(l.at ?? "")" }
    private static func blank(_ s: String?) -> Bool { s?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true }

    /// The thread, oldest first: the card's filed words, the conversation it was made from, then what was said and what
    /// happened, by time; and the host's turn while it is on its way. `brief`: as it was when the thread was read.
    static func rows(_ thread: CardThread, _ brief: Brief?, streamed: String = "", whole: Bool = false) -> [Row] {
        let said = thread.lines.enumerated().map { i, l in
            let failed = l.failed == true && blank(l.text)
            return (l.at, Row.said(Said(id: key(l, i), who: l.from == "host" ? .host : l.from == "pm" ? .pm : .you, text: failed ? "The host couldn’t answer this time. Send it again." : l.text ?? "", note: l.from == "note" ? l : nil)))
        }
        let events = thread.history.filter { $0.kind != "filed" && $0.kind != "talk" }.enumerated().map { ($1.at, Row.event($0, $1)) }
        // each in its own order; what has no time yet is now, so after everything that has
        func time(_ at: String?) -> String { at.flatMap { $0.isEmpty ? nil : $0 } ?? "\u{ffff}" }
        var rows: [Row] = [], a = 0, b = 0
        while a < said.count || b < events.count {
            if b >= events.count || (a < said.count && time(said[a].0) <= time(events[b].0)) { rows.append(said[a].1); a += 1 } else { rows.append(events[b].1); b += 1 }
        }
        let from = thread.history.filter { $0.kind == "talk" }
        if !from.isEmpty {
            var talk = from.enumerated().map { i, e in Row.said(Said(id: "talk-\(i)", who: e.who == "you" ? .you : e.who == "conclusion" ? .conclusion : .pm, text: e.full ?? e.text)) }
            if !whole, talk.count > shown + 1 { talk = talk.prefix(shown) + [.fold(talk.count - shown)] }
            rows = [.mark("From the conversation" + (from.first { !blank($0.id) }?.id.map { " " + $0 } ?? ""))] + talk + (rows.isEmpty ? [] : [.mark("This card")]) + rows
        }
        if let filed = thread.history.first(where: { $0.kind == "filed" }), !blank(filed.text) { rows.insert(.said(Said(id: "filed", who: .you, text: filed.text, images: filed.images ?? [])), at: 0) }
        // a note and the PM's words answer nothing, and nothing said under the card's old number is waited on
        let last = thread.lines.last { ($0.from == "you" || $0.from == "host") && $0.was == nil }
        if last?.from == "you", brief.map({ $0.waiting == true }) ?? true { rows.append(.waiting(brief?.asking == true ? "" : streamed, asking: brief?.asking == true)) }
        return rows
    }

    /// The host's note for who builds the card, while nothing was said since but by the PM. `id` is its answer's.
    struct Draft: Equatable { var id: String; var text: String; var scope: Bool }
    static func draft(_ lines: [CardThread.Line]) -> Draft? {
        guard let i = lines.lastIndex(where: { $0.from != "pm" }), case let l = lines[i], l.from == "host", l.was == nil, let text = l.draft, !blank(text) else { return nil }
        return Draft(id: key(l, i), text: text, scope: l.scope == true)
    }

    /// Its member has stopped: idle at its prompt, or gone.
    static func stopped(_ b: Brief?) -> Bool { b?.state == "idle" || b?.state == "exited" }
    /// What a draft's button says, and where the note goes when that isn't the builder at once.
    static func button(_ b: Brief?) -> (send: String, says: String?) {
        if b?.reviewing == true { return ("Send note", "Goes to the PM: its review is running") }
        if b?.state == nil || b?.state == "none" { return ("Add to card", nil) }
        return ("Send note", stopped(b) ? "Waits for its next round" : nil)
    }
    static func label(_ b: Brief?) -> String { b?.member.map { "Note for \($0)" } ?? (button(b).send == "Add to card" ? "Note for the card" : "Note for the builder") }
    /// Wake and Stop are the board's: what its page can do now for this card's member.
    static func canStop(_ b: Brief?) -> Bool { b?.member != nil && b?.onCard == true && (b?.state == "working" || b?.state == "idle") }
    static func canWake(_ b: Brief?) -> Bool { b?.member != nil && stopped(b) && b?.reviewing != true }
    /// The notes that wait, said while its member has stopped.
    static func held(_ b: Brief?) -> String? {
        guard stopped(b), let n = b?.held, n > 0 else { return nil }
        return (n == 1 ? "1 note" : "\(n) notes") + " held for \(b?.member ?? "the builder")’s next round"
    }
    static func went(_ note: CardThread.Line) -> String {
        let words = ["sent": "Sent", "held": "Held for its next round", "cancelled": "Cancelled by a stop", "card": "On the card", "pm": "Sent to the PM"]
        return ["Note" + (note.member.map { " to " + $0 } ?? ""), note.status.map { words[$0] ?? $0 }, note.scope == true ? "Changes the brief" : nil].compactMap(\.self).joined(separator: " · ")
    }
    static func word(_ kind: String) -> String {
        ["filed": "Filed", "taken": "Taken into work", "decide": "You decided", "look": "Your look", "asked": "Asked you", "started": "Started", "question": "Question", "done": "Done", "rebased": "Rebased",
         "blocked": "Blocked", "answer": "PM answered", "back": "Sent back", "merged": "Merged", "finished": "Finished", "closed": "Closed", "talk": "Talk"][kind] ?? kind
    }
}

/// What a card's chat sends, so nothing goes twice: a message no one confirmed is looked for on the thread, and a note goes
/// only while the host's draft is still the open one there, whichever side sent it.
@MainActor enum CardSend {
    typealias Key = IdeaChat.Key
    static func key(_ id: String, in project: String) -> Key { Key(project: project, id: "card-" + id) }
    static func key(_ id: String, _ draft: CardTalk.Draft, in project: String) -> Key { Key(project: project, id: "card-\(id)-note-\(draft.id)") }
    static func draft(_ key: Key, _ desk: Desk) -> Draft { desk.draft(key.id, in: key.project) }
    static let unsure = "The board didn’t answer, so it may have this already. Look before you send it again."
    static let lost = "The board didn’t answer, and that note isn’t in the chat, so it may not have gone. Ask for it again if you need it."
    /// The chat was closed: what was said of the words in its box goes only when they have.
    static func left(_ key: Key, _ nav: Nav) { if !nav.talk.sending.contains(key), draft(key, nav.desk).isEmpty { nav.talk.notes[key] = nil } }

    /// Sends what is in the box. The words leave it only once the board has them. `thread`: what was on screen.
    static func message(_ id: String, after thread: CardThread?, on board: Board, _ nav: Nav) async {
        let project = board.project, key = key(id, in: project), draft = draft(key, nav.desk), words = draft.words, talk = nav.talk
        func mine(_ t: CardThread?) -> Int { t?.lines.filter { $0.from == "you" && $0.text == words }.count ?? 0 }
        guard !words.isEmpty, talk.sending.insert(key).inserted else { return }
        defer { talk.sending.remove(key) }
        talk.notes[key] = nil
        do { try await press(.cardChat(id, text: words), id, board, project); draft.sent(words, []) } catch BoardError.noAnswer {
            if let thread, let now = try? await board.answers?.cardChat(id, project: project), mine(now) > mine(thread) { draft.sent(words, []) } else { talk.notes[key] = unsure }
        } catch { talk.notes[key] = "That wasn’t sent: \(Desk.why(error)) Your words are still here." }
    }
    /// Sends the host's note, as it reads in its box. Whether that box is done with.
    static func note(_ its: CardTalk.Draft, _ id: String, on board: Board, _ nav: Nav) async -> Bool {
        let project = board.project, key = key(id, its, in: project), draft = draft(key, nav.desk), words = draft.words, talk = nav.talk
        guard !words.isEmpty, talk.sending.insert(key).inserted else { return false }
        defer { talk.sending.remove(key) }
        talk.notes[key] = nil
        func lines() async throws -> [CardThread.Line] { guard let source = board.answers else { throw CardThread.tooOld }; return try await source.cardChat(id, project: project).lines }
        func open(_ lines: [CardThread.Line]) -> Bool { CardTalk.draft(lines)?.id == its.id }
        func mine(_ lines: [CardThread.Line]) -> Int { lines.filter { $0.from == "note" && $0.text == words }.count }
        let was: [CardThread.Line]
        do {
            was = try await lines()
            guard open(was) else { talk.notes[self.key(id, in: project)] = "The chat moved on since that note was written, so it wasn’t sent from here."; return true }
        } catch { talk.notes[key] = "That wasn’t sent: \(why(error))"; return false } // the board has been asked nothing yet
        do { try await press(.cardNote(id, text: words, scope: its.scope), id, board, project); return true } catch BoardError.noAnswer {
            // the note itself on the thread says that it went; a chat that only moved on doesn't
            if let now = try? await lines() {
                if mine(now) > mine(was) { return true }
                if !open(now) { talk.notes[self.key(id, in: project)] = lost; return true } // its box goes, so it is said by the other
            }
            talk.notes[key] = unsure
        } catch { talk.notes[key] = "That wasn’t sent: \(Desk.why(error))" }
        return false
    }
    private static func why(_ error: Error) -> String { error as? BoardError == .noAnswer ? "the board didn’t answer. Try again." : Desk.why(error) }
    private static func press(_ press: Press, _ id: String, _ board: Board, _ project: String) async throws {
        guard case .done = try await board.press(press, item: id, project: project) else { throw BoardError.refused("the board wants your key for it. Send it on the board’s page") }
    }
}

/// What opens a card's chat from its sheet.
struct CardChatRow: View {
    let id: String
    let chat: BoardState.CardChat?
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Icon("page-messages-square", 18).foregroundStyle(Color.muted)
                Text("Chat about \(id)\(chat?.n.map { $0 > 0 ? " (\($0))" : "" } ?? "")").font(.inter(15, .medium)).foregroundStyle(Color.ink).monospacedDigit().multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if chat?.unread == true { Circle().fill(Color.link).frame(width: 8, height: 8).accessibilityLabel("Not read yet") }
                Icon("chevron-right", 18).foregroundStyle(Color.faint)
            }
            .padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 52)
            .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }.contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityElement(children: .combine)
    }
}

/// A card's chat, a page of its sheet: the thread, what happened to the card in it, the host's note, and a box to write in.
struct CardChatPage: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let id: String
    let close: () -> Void
    /// What was read last, with the state's word on it from just before: the two never tell a different story on screen.
    @State private var read: (thread: CardThread, brief: BoardState.CardChat?)?
    @State private var failure: String?
    @State private var old = false
    @State private var asked = 0
    @State private var shown = 0
    @State private var whole = false
    /// The notes sent from here, until the thread that was read says so itself.
    @State private var gone: Set<String> = []
    @State private var place = ScrollPosition()
    /// How long the thread is, how much of it shows, and how much is under the page's end.
    private struct End: Equatable { let height: CGFloat, page: CGFloat, below: CGFloat }
    @FocusState private var typing: Bool
    /// The note's box has the keyboard: the reply box makes way for it.
    @State private var noting = false

    private var nav: Nav { session.nav }
    private var key: CardSend.Key { CardSend.key(id, in: board.project) }
    private var brief: BoardState.CardChat? { board.state?.cardChats?[id] }

    private var news: Bool { brief?.unread == true && read?.brief?.unread == true }
    private var note: CardTalk.Draft? { read.flatMap { CardTalk.draft($0.thread.lines) }.flatMap { gone.contains($0.id) ? nil : $0 } }

    var body: some View {
        VStack(spacing: 0) {
            OfflineLine().frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if old { needsUpdate } else if let read {
                        thread(read.thread, read.brief)
                        if let note { CardNoteBox(note: note, key: CardSend.key(id, note, in: board.project), brief: brief, writing: $noting) { send(note) }.id(note.id) }
                        if let failure { failed(failure) } // what was read before stays
                    } else if let failure { failed(failure) } else { Quiet("Loading the chat…") }
                }
                .padding(.horizontal, 20).padding(.vertical, 16).frame(maxWidth: .infinity, alignment: .leading)
            }
            .defaultScrollAnchor(Launch.text("scroll") == "top" ? .top : .bottom, for: .initialOffset).defaultScrollAnchor(.bottom, for: .sizeChanges).defaultScrollAnchor(.top, for: .alignment)
            // a thread that grows past the page, or a page the keyboard makes shorter, is followed, unless someone has scrolled up in it: the anchors above leave one alone that had room to spare
            .scrollPosition($place)
            .onScrollGeometryChange(for: End.self) { End(height: $0.contentSize.height, page: $0.visibleRect.height, below: $0.contentSize.height - $0.visibleRect.maxY) } action: { was, now in
                if read != nil, now.height > was.height || now.page < was.page, was.below < 60, now.below > 0 { place.scrollTo(edge: .bottom) }
            }
            .scrollDismissesKeyboard(.interactively).id(read == nil) // it opens at its end once there are words to be at the end of
            if !old, !noting { foot }
        }
        .navigationTitle("Chat about \(id)").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { Text("Chat about \(id)").font(.inter(16, .medium)).foregroundStyle(Color.ink).lineLimit(1).accessibilityAddTraits(.isHeader) }
            ToolbarItem(placement: .topBarTrailing) { more }
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
            ToolbarItem(placement: .topBarTrailing) { Button(action: close) { Image(systemName: "xmark") }.accessibilityLabel("Close") }
        }
        .onEachRead(board) { await load() }
        .onChange(of: board.offline) { if !board.offline { Task { await load() } } }
        .onChange(of: noting) { if noting { typing = false } }
        .onChange(of: nav.talk.notes[key]) { if let said = nav.talk.notes[key] { AccessibilityNotification.Announcement(said).post() } }
        // reading it clears its dot, here and on the board, once what is new is in what was read; one that didn't get there goes again with the next read
        .task(id: news ? shown : nil) { if news { _ = try? await board.press(.mark(.read, id)) } }
        .onDisappear { CardSend.left(key, nav) }
        #if DEBUG
        .task { await play() }
        #endif
    }

    /// What became of the last words, the notes that wait, and the box.
    private var foot: some View {
        let draft = CardSend.draft(key, nav.desk), waits = brief?.waiting == true
        return VStack(alignment: .leading, spacing: 10) {
            if let said = nav.talk.notes[key] { Text(said).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
            if let held = CardTalk.held(brief) { Text(held).font(.inter(13)).foregroundStyle(Color.amber).fixedSize(horizontal: false, vertical: true) }
            Composer(draft: draft, prompt: waits ? brief?.asking == true ? "The host is asking the PM…" : "The host is answering…" : "Ask, or say what should change", most: CardTalk.most,
                     busy: waits || nav.talk.sending.contains(key), files: false, send: send, typing: $typing)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
    }
    /// What only the board's page does.
    private var more: some View {
        Menu {
            let who = brief?.member ?? ""
            if CardTalk.canWake(brief) { Button("Wake \(who) on the board") { openURL(board.page(id)) } }
            if CardTalk.canStop(brief) { Button("Stop \(who) on the board") { openURL(board.page(id)) } }
            Button("Open on the board") { openURL(board.page(id)) }
        } label: { Image(systemName: "ellipsis") }.accessibilityLabel("More")
    }
    private func send() {
        Task {
            await CardSend.message(id, after: read?.thread, on: board, nav)
            if CardSend.draft(key, nav.desk).isEmpty { typing = false }
            await load()
        }
    }
    private func send(_ note: CardTalk.Draft) {
        Task {
            if await CardSend.note(note, id, on: board, nav) { gone.insert(note.id); noting = false }
            await load()
        }
    }
    #if DEBUG
    /// `-fill card` writes a message and leaves the keyboard up; `-demo card-chat` sends one (App/Demo.swift).
    private func play() async {
        guard Launch.text("fill") == "card" || Launch.text("demo") == "card-chat" else { return }
        while read == nil, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(100)) }
        try? await Task.sleep(for: .seconds(0.5)); typing = true
        let draft = CardSend.draft(key, nav.desk)
        guard Launch.text("demo") == "card-chat" else { draft.text = "Can it show the steepest part too?"; return }
        try? await Task.sleep(for: .seconds(0.8))
        for c in "Can it show the steepest part too?" { draft.text.append(c); try? await Task.sleep(for: .milliseconds(20)) }
        try? await Task.sleep(for: .seconds(0.6)); send()
        while note == nil, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(100)) }
        try? await Task.sleep(for: .seconds(1.6)); if let note { send(note) }
    }
    #endif

    private func load() async {
        guard let source = board.answers else { old = true; return }
        asked += 1
        let mine = asked, project = board.project, brief = brief
        do {
            let thread = try await source.cardChat(id, project: project)
            guard mine > shown, project == board.project else { return } // a slow read never puts an older chat back
            // VoiceOver hears an answer that comes while the chat is open
            if let was = read?.thread.lines.count, thread.lines.count > was, let new = thread.lines.last, ["host", "pm"].contains(new.from), let words = new.text, !words.isEmpty {
                AccessibilityNotification.Announcement((new.from == "pm" ? "PM: " : "Host: ") + words).post()
            }
            shown = mine; read = (thread, brief); failure = nil; old = false
        } catch {
            guard !Task.isCancelled, mine > shown, project == board.project else { return }
            if error as? BoardError == CardThread.tooOld { old = true } else { failure = Desk.why(error) }
        }
    }

    // MARK: the thread

    @ViewBuilder private func thread(_ thread: CardThread, _ brief: BoardState.CardChat?) -> some View {
        let rows = CardTalk.rows(thread, brief, streamed: board.streams[id] ?? "", whole: whole)
        if rows.isEmpty { Quiet("Nothing yet. Ask the host about \(id): it reads the card, its brief and how the work is going.") }
        ForEach(rows) { row in
            switch row {
            case let .said(s): said(s)
            case let .event(_, e): CardEventLine(event: e, now: board.now)
            case let .fold(n): Button("Show the whole conversation (\(n) more)") { whole = true }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minHeight: 44, alignment: .leading).contentShape(.rect)
            case let .mark(words): HStack(spacing: 10) { Color.line.frame(height: 1); Text(words).font(.inter(12)).foregroundStyle(Color.muted).multilineTextAlignment(.center).layoutPriority(1); Color.line.frame(height: 1) }
            case let .waiting(words, asking): waiting(words, asking)
            }
        }
    }
    @ViewBuilder private func said(_ s: CardTalk.Said) -> some View {
        if s.who == .you {
            VStack(alignment: .trailing, spacing: 6) {
                SaidView(said: .init(id: s.id, you: true, who: s.who.rawValue, text: s.text, images: s.images))
                if let note = s.note { Text(CardTalk.went(note)).font(.inter(12, .medium)).foregroundStyle(note.status == "held" ? Color.amber : .muted).multilineTextAlignment(.trailing) }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        } else { answer(s.who.rawValue, s.text) }
    }
    private func answer(_ who: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 8) { Text(who).font(.inter(12, .medium)).foregroundStyle(Color.muted); MarkdownText(text) }.frame(maxWidth: .infinity, alignment: .leading)
    }
    private func waiting(_ words: String, _ asking: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if !words.isEmpty { answer("Host", words) }
            HStack(spacing: 9) { StatusRing(state: .working, size: 16); Text(asking ? "Asking the PM…" : words.isEmpty ? "Waiting for the host…" : "Still writing…").font(.inter(14)).foregroundStyle(Color.muted) }.accessibilityElement(children: .combine)
        }
    }

    // MARK: when it can't be read

    private var needsUpdate: some View {
        VStack(alignment: .leading, spacing: 16) {
            Quiet("This board needs its update before a card’s chat opens here. It’s on the board’s page.")
            Button("Open \(id) on the board") { openURL(board.page(id)) }.buttonStyle(BrandButton(kind: .outline))
        }
    }
    private func failed(_ why: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Quiet("The chat didn’t load: \(why)")
            Button("Try again") { failure = nil; Task { await load() } }.buttonStyle(BrandButton(kind: .outline))
        }
    }
}

/// One thing that happened to the card, small and dated. One cut short opens to all of it.
struct CardEventLine: View {
    let event: CardThread.Event, now: Date
    @State private var open = false
    var body: some View {
        if let full = event.full {
            Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: { line(open ? full : event.text, more: !open).frame(minHeight: 44) }
                .buttonStyle(.plain).accessibilityHint(open ? "Shows less" : "Shows all of it")
        } else { line(event.text) }
    }
    private func line(_ text: String, more: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text("\(Text(CardTalk.word(event.kind)).font(.inter(13, .medium)).foregroundStyle(Color.ink)) \(text)\(more ? Text(" More").foregroundStyle(Color.link) : Text(""))").multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if let at = event.at, !at.isEmpty { Text(When.ago(at, now: now)).foregroundStyle(Color.faint).monospacedDigit().fixedSize() }
        }
        .font(.inter(13)).foregroundStyle(Color.muted).padding(.leading, 12).padding(.vertical, 2).overlay(alignment: .leading) { Color.line.frame(width: 2) }
        .contentShape(.rect).accessibilityElement(children: .combine)
    }
}

/// The host's note for who builds the card, to change and send.
private struct CardNoteBox: View {
    @Environment(Session.self) private var session
    @Environment(\.self) private var around
    let note: CardTalk.Draft, key: CardSend.Key, brief: BoardState.CardChat?
    @Binding var writing: Bool
    let send: () -> Void
    @FocusState private var typing: Bool

    var body: some View {
        let draft = CardSend.draft(key, session.nav.desk), over = draft.words.utf16.count - CardTalk.most, sending = session.nav.talk.sending.contains(key), goes = CardTalk.button(brief), label = CardTalk.label(brief)
        let can = !draft.words.isEmpty && over <= 0 && !sending
        BrandCard {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(label).font(.inter(14, .medium)).foregroundStyle(Color.ink)
                    if note.scope { Text("Changes the brief: check the wording").font(.inter(13)).foregroundStyle(Color.amber).fixedSize(horizontal: false, vertical: true) }
                }
                TextField("", text: Bindable(draft).text, axis: .vertical).font(.inter(16)).foregroundStyle(Color.ink.resolve(in: around)).tint(Color.ink.resolve(in: around))
                    .lineLimit(2...10).focused($typing).padding(12).accessibilityLabel(label)
                    .background(Color.section, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(typing ? Color.ink : .lineStrong, lineWidth: typing ? 1.5 : 1) }
                if over > 0 { Text("\(over) over the \(CardTalk.most.formatted()) characters it can take.").font(.inter(13)).foregroundStyle(Color.red) }
                if let said = session.nav.talk.notes[key] { Text(said).font(.inter(13)).foregroundStyle(Color.red).fixedSize(horizontal: false, vertical: true) }
                VStack(alignment: .leading, spacing: 8) {
                    Button(sending ? "Sending…" : goes.send, action: send).buttonStyle(BrandButton()).disabled(!can).opacity(can ? 1 : 0.35)
                    if let says = goes.says { Text(says).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
                }
            }
        }
        .onAppear { if draft.isEmpty { draft.text = note.text } }
        .onChange(of: typing) { writing = typing }
        .onChange(of: session.nav.talk.notes[key]) { if let said = session.nav.talk.notes[key] { AccessibilityNotification.Announcement(said).post() } }
        .onDisappear { writing = false }
    }
}
