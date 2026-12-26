import SwiftUI

/// The second panel, and where the app lands: "What's on your mind", or the chat of the idea that was picked.
struct IdeaChat: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @FocusState.Binding var typing: Bool
    @State private var sending = false
    @State private var note: String?
    /// The ideas whose whole chat is shown, over their summary.
    @State private var whole: Set<String> = []
    /// Whether the open idea had an answer not read when it opened: reading it doesn't fold it away.
    @State private var fresh = false

    private var nav: Nav { session.nav }

    /// The open idea and its chat: by its own number, or the To do note it was picked up from.
    static func find(_ id: String?, in state: BoardState?) -> (idea: Idea, chat: Question?)? {
        guard let id, let state else { return nil }
        let asked = state.questions?.first { $0.id == id }
        guard let idea = state.ideas?.first(where: { $0.id == id || $0.note == id }) ?? asked.map({ Idea(id: $0.id, title: $0.text, state: "active", at: $0.at, from: "brainstorm") }) else { return nil }
        return (idea, ["brainstorm", "question"].contains(idea.from ?? "brainstorm") ? state.questions?.first { $0.id == idea.id } : nil)
    }

    var body: some View {
        let open = Self.find(nav.idea, in: board.state), draft = nav.desk.draft("idea-" + (open?.idea.id ?? "new"), in: board.project)
        VStack(spacing: 0) {
            top(open?.idea)
            if let open { chat(open.idea, open.chat) } else { home }
            VStack(spacing: 10) {
                if open == nil, let first = board.waiting.first, !typing { ForYouPeek(first: first, count: board.waiting.count) { nav.stack = true }.opacity(nav.stack ? 0 : 1).animation(.easeOut(duration: 0.15), value: nav.stack).transition(.opacity) }
                if let note { Text(note).font(.inter(13)).foregroundStyle(Color.muted).frame(maxWidth: .infinity, alignment: .leading) }
                if let idea = open?.idea { bar(idea) }
                if open.map({ $0.chat != nil || canTalk($0.idea) }) ?? true {
                    let waits = open?.chat.flatMap { $0.isWaiting ? $0.answerer : nil }
                    Composer(draft: draft, prompt: open == nil ? "What’s on your mind?" : waits.map { "Waiting for \($0)…" } ?? "Respond…", most: open == nil ? 2000 : 4000, busy: sending || waits != nil, alone: open != nil, send: { send(open?.idea, open?.chat, draft) }, typing: $typing)
                }
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
        }
        .animation(.snappy(duration: 0.25), value: typing)
        #if DEBUG
        .task { if !Launch.text("fill").isEmpty, nav.sheet == nil { await Played.fill(draft, "Show where the snow starts on every route.", files: Launch.text("fill") == "box", board) } }
        #endif
        .onChange(of: nav.idea) { note = nil }
        .onChange(of: open?.idea.id, initial: true) { fresh = open?.idea.unread == true }
        .onChange(of: board.project) { nav.idea = nil; note = nil }
        .task(id: reading(open?.idea, open?.chat)) { if let id = reading(open?.idea, open?.chat) { _ = try? await board.press(.mark(.read, id)) } }
    }

    /// The chat on screen whose last answer isn't marked read.
    private func reading(_ idea: Idea?, _ chat: Question?) -> String? {
        guard let idea, let chat, idea.unread == true, chat.read == nil, !chat.isWaiting, nav.panel == .chat, nav.page == .ideas, nav.tab == .product, nav.sheet == nil, !nav.menu else { return nil }
        return chat.id
    }

    // MARK: the top

    private func top(_ idea: Idea?) -> some View {
        HStack(spacing: 4) {
            Button { typing = false; withAnimation(.snappy(duration: 0.3)) { nav.panel = .list } } label: { HStack(spacing: 7) { Icon("list", 19); if idea == nil { Text("Ideas").font(.inter(14, .medium)) } }.foregroundStyle(Color.muted).padding(.horizontal, 10).frame(minWidth: 44, minHeight: 44).contentShape(.rect) }
                .buttonStyle(.plain).accessibilityLabel("All ideas")
            if let idea {
                Text(idea.name ?? idea.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
                Button { nav.new() } label: { Text("New").font(.inter(14, .medium)).foregroundStyle(Color.ink).padding(.horizontal, 12).frame(minHeight: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("New idea")
            } else { Spacer(minLength: 0) }
        }
        .padding(.horizontal, 6)
        .overlay(alignment: .bottom) { if idea != nil { Color.line.frame(height: 1) } }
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
        let thread = q.map { IdeaThread($0, events: idea.events ?? []) } ?? IdeaThread(idea)
        let hidden = whole.contains(idea.id) ? 0 : thread.folded(by: idea.summary, unread: fresh || idea.unread == true)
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
                    OptionButtons(question: q, options: Options.read(text).options, canMake: idea.state != "parked" && !shut, idea: idea, off: sending) { press, label in act(press, label, idea.id) }
                }
                rest(idea)
            }
            .padding(.horizontal, 16).padding(.vertical, 18).frame(maxWidth: .infinity, alignment: .leading)
        }
        .defaultScrollAnchor(.bottom, for: .initialOffset).defaultScrollAnchor(.bottom, for: .sizeChanges).defaultScrollAnchor(.top, for: .alignment)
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
                    Button("Show the whole chat") { whole.insert(idea.id) }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minHeight: 44)
                }
            }
        }
    }
    @ViewBuilder private func event(_ e: Idea.Event) -> some View {
        let waits = e.open.flatMap { o in board.waiting.first { $0.id == o.id } }
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(e.you == true ? Color.amber : .lineStrong).frame(width: 6, height: 6)
            Text(e.text).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            if let waits { Button("Open") { nav.show(item: waits.id) }.font(.inter(13, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).contentShape(.rect.inset(by: -12)) }
        }
    }

    /// Where a parked or a done idea came to rest.
    static func resting(_ i: Idea) -> String? {
        switch i.state {
        case "parked": i.of.map { "Parked: \(i.reason ?? "no reason given") · a card of \($0)" } ?? "Parked" + (i.reason.map { ": \($0)" } ?? "")
        case "done" where i.cardsDone != true: i.dropped == true ? "Dropped" + (i.reason.map { ": \($0)" } ?? "") : i.release.map { "Shipped in \($0)" } ?? "Done" + (i.reason.map { ": \($0)" } ?? "")
        default: nil
        }
    }
    @ViewBuilder private func rest(_ idea: Idea) -> some View {
        if let line = Self.resting(idea) {
            HStack(spacing: 12) {
                Text(line).font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if idea.state == "parked", idea.from != "study", idea.of == nil { Button("Pick up") { act(.pickUp(idea.id, cards: []), "Pick up", idea.id) }.buttonStyle(BrandButton(kind: .outline)).disabled(sending) }
            }
        }
    }
    /// What the idea needs from you, and what lets you say it is done.
    @ViewBuilder private func bar(_ idea: Idea) -> some View {
        if idea.you == true, let needs = idea.needs, board.waiting.contains(where: { $0.id == needs.id }) || board.state?.queue.decide.contains(where: { $0.id == needs.id }) == true {
            let what = needs.kind == "look" ? "look" : "decide"
            Button { nav.show(item: needs.id) } label: {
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
        if idea.state == "active", IdeaList.canReview(idea) { Button("Reviewed") { act(IdeaList.reviewed(idea), "Reviewed", idea.id) }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(sending) }
    }

    // MARK: sending

    /// A To do note with no chat yet: the first words pick it up.
    private func canTalk(_ idea: Idea) -> Bool { idea.from == "todo" && idea.state == "parked" && idea.of == nil }
    static func says(_ idea: Idea?, _ chat: Question?, _ text: String, _ images: [String]) -> Press {
        guard let idea else { return .idea(text: text, images: images) }
        return chat.map { .reply(to: $0.id, text: text, images: images) } ?? .talk(note: idea.id, text: text, images: images)
    }
    private func send(_ idea: Idea?, _ chat: Question?, _ draft: Draft) {
        let words = draft.words, images = draft.images, project = board.project
        sending = true; note = nil
        Task {
            do {
                try await board.press(Self.says(idea, chat, words, images), project: project)
                draft.sent(words, images)
                if draft.isEmpty { typing = false }
                // its chat opens on what was just sent, unless more is being written here
                if idea == nil, nav.idea == nil, project == board.project, !draft.isEmpty { note = "Started. It’s in Ideas." }
                else if idea == nil, nav.idea == nil, project == board.project { nav.idea = board.state?.questions?.last { $0.brainstorm == true && $0.text == words }?.id; if nav.idea == nil { note = "Started. It’s in Ideas." } }
            } catch BoardError.noAnswer {
                note = "The board didn’t answer, so it may have this already. Look before you send it again."
            } catch { note = "That wasn’t sent: \(Desk.why(error)) Your words are still here." }
            sending = false
        }
    }
    private func act(_ press: Press, _ label: String, _ item: String) {
        sending = true; note = nil
        Task {
            do {
                if case let .key(page) = try await board.press(press, item: item) { note = "“\(label)” needs your key. Finish it on the board’s page in Safari."; openURL(page) }
            } catch { note = "“\(label)” didn’t go: \(Desk.why(error))" }
            sending = false
        }
    }
}
