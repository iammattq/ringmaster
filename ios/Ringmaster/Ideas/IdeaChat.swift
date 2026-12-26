import SwiftUI

/// A page over the list, with the system's own bar and way back: "What's on your mind", or the chat of the idea that was picked.
struct IdeaChat: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @FocusState private var typing: Bool
    /// The page has slid in and isn't on its way out. A keyboard asked for before that comes in with it from the side, and
    /// holds back its bar; one asked for as it leaves is the next page's.
    @State private var here = false
    @State private var me = UUID()
    /// Whether the open idea had an answer not read when it opened: reading it doesn't fold it away.
    @State private var fresh = false

    /// Whose chat it is: an idea's, or "new".
    struct Key: Hashable { let project: String, id: String }
    /// What outlives the page: going back while something is on its way mustn't let it be sent twice, and what became of it
    /// is said when the chat is opened again. Words that may not have gone keep what was said of them for as long as they stand.
    @Observable @MainActor final class Talk {
        var sending: Set<Key> = []
        var notes: [Key: String] = [:]
        /// The ideas whose whole chat is shown, over their summary.
        var whole: Set<Key> = []
        /// A To do note picked up while its words were on their way has a new number by the time their fate is known. The note's
        /// own number goes with it, so its words, whether they are being sent and what was said of them stay together.
        static func key(_ idea: Idea?, in project: String) -> Key { Key(project: project, id: idea?.note ?? idea?.id ?? "new") }
        func left(_ key: Key, _ desk: Desk) { if !sending.contains(key), Self.draft(key, desk).isEmpty { notes[key] = nil } }
        static func draft(_ key: Key, _ desk: Desk) -> Draft { desk.draft("idea-" + key.id, in: key.project) }
    }

    private var nav: Nav { session.nav }
    private var talk: Talk { nav.talk }
    private func key(_ idea: Idea?) -> Key { Talk.key(idea, in: board.project) }

    /// The open idea and its chat: by its own number, or the To do note it was picked up from.
    static func find(_ id: String?, in state: BoardState?) -> (idea: Idea, chat: Question?)? {
        guard let id, let state else { return nil }
        let asked = state.questions?.first { $0.id == id }
        guard let idea = state.ideas?.first(where: { $0.id == id || $0.note == id }) ?? asked.map({ Idea(id: $0.id, title: $0.text, state: "active", at: $0.at, from: "brainstorm") }) else { return nil }
        return (idea, ["brainstorm", "question"].contains(idea.from ?? "brainstorm") ? state.questions?.first { $0.id == idea.id } : nil)
    }

    var body: some View {
        let open = Self.find(nav.idea, in: board.state), key = key(open?.idea), draft = Talk.draft(key, nav.desk)
        let sending = talk.sending.contains(key), title = open.map { $0.idea.name ?? $0.idea.title } ?? "New idea"
        VStack(spacing: 0) {
            OfflineLine().frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
            if let open { chat(open.idea, open.chat) } else { home }
            VStack(spacing: 10) {
                if let note = talk.notes[key] { Text(note).font(.inter(13)).foregroundStyle(Color.muted).frame(maxWidth: .infinity, alignment: .leading) }
                if let idea = open?.idea { bar(idea) }
                if let idea = open?.idea, let dropping = nav.drop.stands(idea.id, in: board.state) { DropLine(id: idea.id, says: dropping, on: board, drop: nav.drop) { act($0, "Keep", idea) }.disabled(sending) }
                if open.map({ ($0.chat != nil && !isGone($0.idea)) || canTalk($0.idea) }) ?? true {
                    let waits = open?.chat.flatMap { $0.isWaiting ? $0.answerer : nil }
                    Composer(draft: draft, prompt: open == nil ? "What’s on your mind?" : waits.map { "Waiting for \($0)…" } ?? "Respond…", most: open == nil ? 2000 : 4000, busy: sending || waits != nil, alone: open != nil, send: { send(open?.idea, open?.chat, draft) }, typing: $typing)
                }
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
        }
        #if DEBUG
        .task { if !Launch.text("fill").isEmpty, nav.sheet == nil { await Played.fill(draft, "Show where the snow starts on every route.", files: Launch.text("fill") == "box", board) } }
        #endif
        .background { Color.canvas.ignoresSafeArea() }
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) { Text(title).font(.inter(16, .medium)).foregroundStyle(Color.ink).lineLimit(1).accessibilityAddTraits(.isHeader) }
            if let open { ToolbarItemGroup(placement: .topBarTrailing) { acts(open.idea) } }
            if open != nil { ToolbarItem(placement: .topBarTrailing) { Button { nav.new() } label: { Text("New").font(.inter(15, .medium)) }.accessibilityLabel("New idea") } }
        }
        .toolbarBackground(Color.canvas, for: .navigationBar).toolbarBackgroundVisibility(.visible, for: .navigationBar)
        .onChange(of: typing) { if nav.chatPage == me { nav.typing = typing } }
        .background { Arrived { here = $0 } }
        .onChange(of: takes, initial: true) { if takes { nav.asked = false; Task { typing = !nav.covered } } } // once the box is on screen
        .onChange(of: nav.covered) { if nav.covered { typing = false } }
        .confirmsDrop(nav.drop, on: board, here: nav.onIdeas && nav.chat && nav.chatPage == me && nav.drop.target?.id == open?.idea.id) // never over another idea's chat: it waits for the list
        .onChange(of: key) { was, _ in talk.left(was, nav.desk) }
        .onAppear { nav.chatPage = me }
        .onDisappear { if nav.chatPage == me { nav.chatPage = nil }; talk.left(key, nav.desk) } // or another chat came while this one slid out
        .onChange(of: open?.idea.id, initial: true) { fresh = open?.idea.unread == true }
        .task(id: reading(open?.idea, open?.chat)) { if let id = reading(open?.idea, open?.chat) { _ = try? await board.press(.mark(.read, id)) } }
    }

    /// New asked for the keyboard, and this is the page to take it.
    private var takes: Bool { here && nav.asked && nav.chatPage == me && !nav.covered }

    /// The chat on screen whose last answer isn't marked read.
    private func reading(_ idea: Idea?, _ chat: Question?) -> String? {
        guard let idea, let chat, idea.unread == true, chat.read == nil, !chat.isWaiting, nav.chat, nav.page == .ideas, nav.tab == .product, nav.sheet == nil, !nav.menu else { return nil }
        return chat.id
    }

    private var home: some View {
        VStack(spacing: 18) {
            Icon("logo", 38).foregroundStyle(Color.wordmark)
            Text("Start anywhere.\nOne line is enough.").font(.inter(24, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.center).lineSpacing(4)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(.rect).onTapGesture { typing = false }
    }

    // MARK: the chat

    private func chat(_ idea: Idea, _ q: Question?) -> some View {
        var told = idea // what its line at the foot says isn't said again as its last event
        if let line = Self.resting(idea), let same = idea.events?.lastIndex(where: { $0.text == line }) { told.events?.remove(at: same) }
        let thread = q.map { IdeaThread($0, events: told.events ?? []) } ?? IdeaThread(told)
        let hidden = talk.whole.contains(key(idea)) ? 0 : thread.folded(by: idea.summary, unread: fresh || idea.unread == true)
        return ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if hidden > 0, let summary = idea.summary { fold(summary, idea, thread.lines.prefix(hidden), more: hidden < thread.lines.count) }
                ForEach(thread.lines.dropFirst(hidden)) { line in
                    switch line {
                    case let .said(s): SaidView(said: s)
                    case let .event(_, e): event(e)
                    }
                }
                if let who = thread.waitingFor { HStack(spacing: 9) { StatusRing(state: .working, size: 16); Text("Waiting for \(who)…").font(.inter(14)).foregroundStyle(Color.muted) }.accessibilityElement(children: .combine) }
                if let q, let text = q.last.answer?.text {
                    let shut = q.archived != nil || q.closed != nil || q.made != nil
                    OptionButtons(question: q, options: Options.read(text).options, canMake: (idea.state == "active" || idea.aside != nil) && !shut, idea: idea, off: talk.sending.contains(key(idea))) { press, label in
                        // a board whose Drop deletes asks first, here too
                        if Options.isDrop(press), board.state?.dropped != nil { go(.drop, idea) } else { act(press, label, idea) }
                    }
                }
                rest(idea)
            }
            .padding(.horizontal, 16).padding(.vertical, 18).frame(maxWidth: .infinity, alignment: .leading)
        }
        .defaultScrollAnchor(Launch.text("scroll") == "top" ? .top : .bottom, for: .initialOffset).defaultScrollAnchor(.bottom, for: .sizeChanges).defaultScrollAnchor(.top, for: .alignment)
        .scrollDismissesKeyboard(.interactively).id(idea.id)
    }
    private func fold(_ s: Idea.Summary, _ idea: Idea, _ older: ArraySlice<IdeaThread.Line>, more: Bool) -> some View {
        let n = older.count { if case .said = $0 { true } else { false } }
        return BrandCard {
            VStack(alignment: .leading, spacing: 14) {
                MarkdownText(s.text)
                if let decided = s.decisions, !decided.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Decided").font(.inter(13, .medium)).foregroundStyle(Color.muted)
                        ForEach(Array(decided.enumerated()), id: \.offset) { _, d in HStack(alignment: .firstTextBaseline, spacing: 8) { Icon("check", 13).foregroundStyle(Color.good); Text(d.what).font(.inter(14)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true) } }
                    }
                }
                HStack {
                    Text("\(n) \(n == 1 ? "message" : "messages") \(more ? "before this" : "so far")").font(.inter(13)).monospacedDigit().foregroundStyle(Color.muted)
                    Spacer(minLength: 0)
                    Button("Show the whole chat") { talk.whole.insert(key(idea)) }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minHeight: 44)
                }
            }
        }
    }
    @ViewBuilder private func event(_ e: Idea.Event) -> some View {
        let waits = e.open.flatMap { o in board.waiting.first { $0.id == o.id } }
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(e.you == true ? Color.amber : .lineStrong).frame(width: 6, height: 6)
            Text(e.text).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            if let waits { Button("Open") { nav.show(item: waits.id, in: board.state) }.font(.inter(13, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).contentShape(.rect.inset(by: -12)) }
        }
    }

    /// Where a parked or a done idea came to rest. One in the closed line isn't put away: it takes words like any other.
    static func resting(_ i: Idea) -> String? {
        let why = i.reason.map { ": \($0)" } ?? ""
        return switch i.place {
        case .parked: i.of.map { "Parked\(why) · a card of \($0)" } ?? "Parked\(why)"
        case .done: i.dropped == true ? "Dropped\(why)" : i.release.map { "Shipped in \($0)" } ?? "Done\(why)"
        case .active, .line: nil
        }
    }
    @ViewBuilder private func rest(_ idea: Idea) -> some View {
        if let line = Self.resting(idea) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) { ForEach([line, idea.still ?? ""].filter { !$0.isEmpty }, id: \.self) { Text($0).font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) } }
                Spacer(minLength: 0)
                if moves(idea).row.contains(.pickUp) { Button("Pick up") { go(.pickUp, idea) }.buttonStyle(BrandButton(kind: .outline)).disabled(talk.sending.contains(key(idea))) }
            }
        }
    }
    private func moves(_ idea: Idea) -> IdeaMoves { nav.drop.stands(idea.id, in: board.state) != nil ? IdeaMoves() : board.state.map(idea.moves) ?? IdeaMoves() }
    private func go(_ move: IdeaMove, _ idea: Idea) { if move == .drop { Task { await nav.drop.ask(idea.id, on: board) } } else if let press = idea.press(move) { act(press, move.name, idea) } }
    /// Its own moves: Done on an Active one, and the others behind "…".
    @ViewBuilder private func acts(_ idea: Idea) -> some View {
        let more = moves(idea).more, done = idea.state == "active" && more.contains(.done), rest = more.filter { !(done && $0 == .done) }
        Group {
            if done { Button { go(.done, idea) } label: { Text("Done").font(.inter(15, .medium)) } }
            if !rest.isEmpty { Menu { ForEach(rest, id: \.self) { move in Button(move.name, role: move.ends ? .destructive : nil) { go(move, idea) } } } label: { Image(systemName: "ellipsis") }.accessibilityLabel("More") }
        }
        .disabled(talk.sending.contains(key(idea)))
    }
    /// What the idea needs from you.
    @ViewBuilder private func bar(_ idea: Idea) -> some View {
        if idea.you == true, let needs = idea.needs, board.waiting.contains(where: { $0.id == needs.id }) || board.state?.queue.decide.contains(where: { $0.id == needs.id }) == true {
            let what = needs.kind == "look" ? "look" : "decide"
            Button { nav.show(item: needs.id, in: board.state) } label: {
                HStack(spacing: 10) {
                    Icon("st-stack", 18).foregroundStyle(Color.amber)
                    VStack(alignment: .leading, spacing: 2) { Text("\(what.capitalized) needs you").font(.inter(12, .medium)).foregroundStyle(Color.amber); Text(needs.title).font(.inter(14, .medium)).foregroundStyle(Color.ink).lineLimit(1) }
                    Spacer(minLength: 0)
                    Icon("chevron-right", 16).foregroundStyle(Color.muted)
                }
                .padding(.horizontal, 14).frame(minHeight: 56).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.amber) }.contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel("Open the \(what): \(needs.title)")
        }
    }

    // MARK: sending

    /// Dropped before a Drop deleted: it is only read.
    private func isGone(_ idea: Idea) -> Bool { idea.place == .done && idea.dropped == true && board.state?.dropped != nil }
    /// A To do note with no chat yet: the first words pick it up.
    private func canTalk(_ idea: Idea) -> Bool { idea.from == "todo" && idea.state == "parked" && idea.of == nil }
    static func says(_ idea: Idea?, _ chat: Question?, _ text: String, _ images: [String]) -> Press {
        guard let idea else { return .idea(text: text, images: images) }
        return chat.map { .reply(to: $0.id, text: text, images: images) } ?? .talk(note: idea.id, text: text, images: images)
    }
    private func send(_ idea: Idea?, _ chat: Question?, _ draft: Draft) {
        let words = draft.words, images = draft.images, project = board.project, key = key(idea), talk = talk
        talk.sending.insert(key); talk.notes[key] = nil
        Task {
            do {
                try await board.press(Self.says(idea, chat, words, images), project: project)
                draft.sent(words, images)
                if draft.isEmpty, self.key(Self.find(nav.idea, in: board.state)?.idea) == key { typing = false } // not another chat's
                // its chat opens on what was just sent, unless more is being written here or no new chat is on screen
                if idea == nil, nav.chat, nav.idea == nil, project == board.project {
                    let made = draft.isEmpty ? board.state?.questions?.last { $0.brainstorm == true && $0.text == words }?.id : nil
                    if let made { nav.idea = made } else { talk.notes[key] = "Started. It’s in Ideas." }
                }
            } catch BoardError.noAnswer {
                talk.notes[key] = "The board didn’t answer, so it may have this already. Look before you send it again."
            } catch { talk.notes[key] = "That wasn’t sent: \(Desk.why(error)) Your words are still here." }
            talk.sending.remove(key)
        }
    }
    private func act(_ press: Press, _ label: String, _ idea: Idea) {
        let key = key(idea), talk = talk
        talk.sending.insert(key); talk.notes[key] = nil
        Task {
            do {
                switch try await board.press(press, item: idea.id) {
                case .done: break
                case .unsigned: talk.notes[key] = "“\(label)” wasn’t signed, so nothing was sent."
                case let .key(page): talk.notes[key] = "“\(label)” needs your key. Finish it on the board’s page in Safari."; openURL(page)
                }
            } catch { talk.notes[key] = "“\(label)” didn’t go: \(Desk.why(error))" }
            talk.sending.remove(key)
        }
    }
}

/// Says when the page it is on has finished sliding in, and when it starts to leave: SwiftUI's onAppear and onDisappear are
/// for the other ends of the slide.
private struct Arrived: UIViewControllerRepresentable {
    let then: (Bool) -> Void
    final class Page: UIViewController {
        var then: (Bool) -> Void = { _ in }
        override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); then(true) }
        override func viewWillDisappear(_ animated: Bool) { super.viewWillDisappear(animated); then(false) }
    }
    func makeUIViewController(context: Context) -> Page { let p = Page(); p.then = then; p.view.isUserInteractionEnabled = false; return p }
    func updateUIViewController(_ p: Page, context: Context) { p.then = then }
}
