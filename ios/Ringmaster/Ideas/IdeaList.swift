import SwiftUI

/// Where Ideas opens: Active, Parked and Done, with the questions nothing was made from and the old studies in one closed line
/// at the foot (IdeaRules.swift has the board's rules for all four). Search opens Done and that line.
struct IdeaList: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @FocusState private var searching: Bool
    @State private var query = Launch.text("search")
    @State private var opened = Set(Launch.text("open").split(separator: ",").compactMap { IdeaPlace(rawValue: String($0)) })
    @State private var all: Set<IdeaPlace> = []
    @State private var moved: [IdeaPlace: IdeaMoved] = [:]
    @State private var dropping: Idea?
    @State private var busy = false
    @State private var failed: String?
    @State private var naming: Idea?
    @State private var joining: Idea?
    /// Only what has something new to read: every chat in one list, whatever group it is in (T1031).
    @State private var onlyNew = Launch.on("unread")
    /// The row whose chat was opened from there: it stays while that chat is on screen.
    @State private var reading: Unread?
    /// What a search looks through, and what it found. Made for each state of the board, only while something is typed, and
    /// away from the main thread: it reads every message of every chat.
    @State private var index: (of: Source, all: IdeaIndex)?
    @State private var hits: [String: IdeaIndex.Hit]?

    private struct Source: Equatable { let ideas: [Idea]?, questions: [Question]?, studies: [[Study]?] }
    private struct Looking: Equatable { let query: String, source: Source? }
    private var looking: Looking {
        guard typed, let s = board.state else { return Looking(query: "", source: nil) }
        return Looking(query: query, source: Source(ideas: s.ideas, questions: s.questions, studies: [s.studies, s.studiesDecided, s.studiesArchived]))
    }
    private func look() async {
        guard let source = looking.source, let state = board.state else { index = nil; hits = nil; return }
        let words = query, had = index?.of == source ? index?.all : nil
        let (all, found) = await Task.detached(priority: .userInitiated) { let all = had ?? IdeaIndex(state); return (all, all.find(words)) }.value
        guard !Task.isCancelled else { return }
        index = (source, all); hits = found
    }

    /// What the lines a row leaves behind are read from: another project's ideas didn't move.
    private struct Seen: Equatable { let project: String?, ideas: [Idea] }
    /// The open chat: whether its idea is on the board, whether it was dropped, and whether it is a note that is still in To do.
    private struct Open: Equatable { let id: String, found: Bool, dropped: Bool, saved: Bool }
    /// The idea the open chat has shown: one that isn't on the board yet hasn't gone from it.
    @State private var seen: String?
    private var open: Open? {
        guard session.nav.chat, let id = session.nav.idea, let state = board.state else { return nil }
        return Open(id: id, found: IdeaChat.find(id, in: state) != nil, dropped: state.wasDropped(id), saved: state.todo.contains { $0.id == id })
    }
    /// The number the open chat's idea has of its own, once the To do note it was opened as is one: a Drop names that one.
    private var own: String? { session.nav.chat ? IdeaChat.find(session.nav.idea, in: board.state)?.idea.id : nil }
    private var typed: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        let groups = IdeaGroups(board.state?.ideas ?? [], hits: typed ? hits : nil, query), news = board.state?.unread ?? [], unread = onlyNew && !typed
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                search(short: !news.isEmpty || onlyNew)
                if !news.isEmpty || onlyNew {
                    Button("Unread · \(news.count)") { reading = nil; withAnimation(.snappy(duration: 0.25)) { onlyNew.toggle() } }.buttonStyle(BrandButton(kind: onlyNew ? .main : .outline)).monospacedDigit().lineLimit(1).fixedSize()
                        .accessibilityLabel("Unread, \(news.count)").accessibilityAddTraits(onlyNew ? .isSelected : [])
                }
                Button("New") { session.nav.new() }.buttonStyle(BrandButton()).accessibilityLabel("New idea")
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            // over the list, not in it: it is seen wherever the list is scrolled to
            if let line = failed ?? session.nav.said { Text(line).font(.inter(14)).foregroundStyle(failed == nil ? Color.ink : .red).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 6) }
            ScrollViewReader { scroll in
                List {
                    Group {
                        if unread {
                            ForEach(shown(news)) { one in
                                switch one.what {
                                case let .idea(i): row(i, unread: one)
                                case let .question(q): row(one.id, q.text, away: !q.answerWaits) { if q.answerWaits { session.nav.show(item: "answer-" + q.id, in: board.state) } else { openURL(board.page(q.id)) } }
                                case let .card(c): row(one.id, c.title ?? one.id, c.said ?? "", opens: "Opens the card’s chat") { session.nav.sheet = .chat(one.id) }
                                }
                            }
                            if news.isEmpty { Text("Nothing new to read.").font(.inter(15)).foregroundStyle(Color.muted).padding(.top, 14) }
                        } else {
                            ForEach(IdeaPlace.allCases, id: \.self) { place in
                                if place == .done, let none = groups.none { Text(none).font(.inter(15)).foregroundStyle(Color.muted).padding(.top, 14) }
                                group(place, groups[place]) { show($0, scroll) }
                            }
                        }
                        Color.clear.frame(height: (board.waiting.isEmpty && session.nav.desk.approvals.entries(in: board.project).isEmpty) || session.nav.searching ? 16 : 76).id("end").accessibilityHidden(true) // the last row clears For you and the approvals
                    }
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16)).listRowSeparator(.hidden).listRowBackground(Color.clear)
                }
                .listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 0)
                .scrollDismissesKeyboard(.immediately)
                .animation(typed ? nil : .snappy(duration: 0.25), value: unread ? [shown(news).map(\.id)] : IdeaPlace.allCases.map { groups[$0].map(\.id) })
                #if DEBUG
                .task { let to = Launch.text("scroll"); if !to.isEmpty { scroll.scrollTo(to, anchor: to == "end" ? .bottom : .top) } }
                #endif
            }
        }
        .onChange(of: query) { all = [] }
        .task(id: looking) { await look() }
        .onChange(of: onlyNew && session.nav.chat ? news.first { $0.id == session.nav.idea } : nil, initial: true) { _, now in if let now { reading = now } }
        .onChange(of: session.nav.chat) { if !session.nav.chat { withAnimation(.snappy(duration: 0.25)) { reading = nil } } }
        .renames($naming, on: board)
        .joins($joining, on: board)
        .onChange(of: Seen(project: board.state?.project.name, ideas: board.state?.ideas ?? [])) { was, now in
            guard was.project == now.project, let state = board.state else { moved = [:]; return }
            let moves = IdeaMoved.between(was.ideas, state).map { $0.joined(on: state) }
            // it was parked, done or dropped while its confirm waits under something: that Drop isn't asked about any more
            if let asked = session.nav.drop.target?.id, !session.nav.onIdeas, !session.nav.drop.sending, moves.contains(where: { $0.id == asked }) { session.nav.drop.keep() }
            guard let last = moves.last else { return }
            moved = IdeaMoved.lines(moved, and: moves)
            AccessibilityNotification.Announcement("\(last.name): \(last.words)").post()
        }
        .onChange(of: own, initial: true) { if let own, own != session.nav.idea { session.nav.idea = own } }
        .onChange(of: open, initial: true) {
            guard let open else { return }
            if open.found { seen = open.id } else if open.dropped || (seen == open.id && !open.saved) { leave(open.id) }
        }
        .confirmsDrop(session.nav.drop, on: board, here: session.nav.onIdeas && !session.nav.chat)
        .onChange(of: searching) { session.nav.searching = searching }
        .onChange(of: session.nav.chat || session.nav.page != .ideas || session.nav.covered) { _, away in if away { searching = false } }
        .onDisappear { session.nav.searching = false }
        #if DEBUG
        .task { if !Launch.text("search").isEmpty { searching = true } }
        .task { if !session.nav.chat, !Launch.text("rename").isEmpty { try? await Task.sleep(for: .seconds(1)); naming = board.state?.idea(Launch.text("rename")) } }
        .task { if !Launch.text("drop").isEmpty { try? await Task.sleep(for: .seconds(1)); await session.nav.drop.ask(Launch.text("drop"), on: board) } } // a chat, or the list, is on screen first
        #endif
        .confirmationDialog("Drop \(dropping?.id ?? "") from To do?", isPresented: Binding { dropping != nil } set: { if !$0 { dropping = nil } }, titleVisibility: .visible, presenting: dropping) { idea in
            Button("Drop", role: .destructive) { act(.mark(.drop, idea.id)) }
            Button("Keep", role: .cancel) {}
        }
    }

    private func search(short: Bool) -> some View {
        HStack(spacing: 8) {
            Icon("search", 17).foregroundStyle(Color.faint)
            TextField("", text: $query, prompt: Text(short ? "Search" : "Search, done and old ones too").foregroundStyle(Color.faint)).font(.inter(15)).foregroundStyle(Color.ink).focused($searching).autocorrectionDisabled().submitLabel(.search).accessibilityLabel("Search ideas, done and old ones too")
            if !query.isEmpty { Button { query = "" } label: { Icon("x", 16).foregroundStyle(Color.muted).frame(width: 36, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Clear the search") }
        }
        .padding(.leading, 12).padding(.trailing, 4).frame(minHeight: 44).background(Color.card, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line) }
    }

    @ViewBuilder private func group(_ place: IdeaPlace, _ ideas: [Idea], show: @escaping (IdeaMoved) -> Void) -> some View {
        let left = typed ? nil : moved[place], open = !place.folds || typed || opened.contains(place), short = place.folds && ideas.count > IdeaPlace.short && !all.contains(place)
        if !ideas.isEmpty || left != nil {
            head(place, ideas, open: open).id(place.rawValue).padding(.top, place.folds && !typed ? 0 : 10)
            if let left {
                HStack(spacing: 12) {
                    Text("\(Text(left.name).font(.inter(13, .medium)).foregroundStyle(Color.ink)): \(left.words)").font(.inter(13)).foregroundStyle(Color.muted).frame(maxWidth: .infinity, alignment: .leading)
                    if left.to != nil { Button("Show it") { show(left) }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minHeight: 44).contentShape(.rect) }
                }
                .frame(minHeight: 44)
            }
            if open {
                ForEach(ideas.prefix(short ? IdeaPlace.short : ideas.count)) { row($0) }
                if short { Button("Show all · \(ideas.count)") { all.insert(place) }.buttonStyle(BrandButton(kind: .outline)) }
            }
        }
    }
    @ViewBuilder private func head(_ place: IdeaPlace, _ ideas: [Idea], open: Bool) -> some View {
        let words = Text("\(place.name) · \(ideas.count)").font(.inter(13, .medium)).monospacedDigit().foregroundStyle(Color.muted)
        if place.folds, !typed, !ideas.isEmpty {
            Button { withAnimation(.snappy(duration: 0.25)) { opened.formSymmetricDifference([place]) } } label: {
                HStack(spacing: 8) {
                    if !open, ideas.contains(where: isUnread) { Circle().fill(Color.link).frame(width: 8, height: 8).accessibilityLabel("Not read yet") }
                    words
                    Icon("chevron-down", 14).foregroundStyle(Color.muted).rotationEffect(.degrees(open ? 180 : 0))
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityAddTraits(.isHeader).accessibilityValue(open ? "Open" : "Closed")
        } else { words.accessibilityAddTraits(.isHeader) }
    }
    /// Where the row that left is now.
    private func show(_ left: IdeaMoved, _ scroll: ScrollViewProxy) {
        guard let idea = board.state?.ideas?.first(where: { $0.id == left.to }) else { return }
        let place = idea.place
        withAnimation(.snappy(duration: 0.25)) {
            moved[left.from] = nil
            opened.insert(place)
            if IdeaGroups(board.state?.ideas ?? [])[place].firstIndex(where: { $0.id == idea.id }) ?? 0 >= IdeaPlace.short { all.insert(place) }
        }
        Task { withAnimation(.snappy(duration: 0.25)) { scroll.scrollTo(idea.id, anchor: .center) } } // once its row is there
    }
    /// Its idea was dropped: here, which the row's own line says, or on another screen. Or it has gone some other way: a note
    /// that was started, or picked up and dropped while the phone was away.
    private func leave(_ id: String) { if session.nav.drop.took == id { session.nav.toList() } else if let state = board.state { session.nav.left(state.wasDropped(id) ? state.droppedSaid(id) : "It’s no longer in Ideas") } }
    /// What is new to read, with the one that is being read.
    private func shown(_ news: [Unread]) -> [Unread] {
        guard let reading, session.nav.chat, !news.contains(where: { $0.id == reading.id }) else { return news }
        return (news + [reading]).sorted { $0.at == $1.at ? $0.id < $1.id : When.later($0.at, than: $1.at) }
    }
    /// A chat with something new that no idea has: a question, which opens in For you, or a card's own, in its sheet. `away`:
    /// the app has no page for it, so it opens on the board's. `opens`: what VoiceOver says it does.
    private func row(_ id: String, _ title: String, _ said: String = "", away: Bool = false, opens: String? = nil, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(id).font(.inter(12)).monospacedDigit().foregroundStyle(Color.faint)
                    if away { Icon("external-link", 13).foregroundStyle(Color.faint) }
                    Spacer(minLength: 0)
                    Circle().fill(Color.link).frame(width: 8, height: 8).accessibilityLabel("Not read yet")
                }
                Text(title).font(.inter(16, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).lineLimit(2)
                if !said.isEmpty { Text(said).font(.inter(13)).foregroundStyle(Color.muted).multilineTextAlignment(.leading).lineLimit(2) }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(14).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityHint(opens ?? (away ? "Opens on the board’s page" : "Opens in For you"))
        .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .id(id)
    }
    /// `unread`: it is in that list, so it says where it is and where it stands.
    private func row(_ i: Idea, unread: Unread? = nil) -> some View {
        let badge = unread == nil ? i.shownBadge : unread?.place, lines = unread == nil ? [i.line, i.still ?? ""] : [i.stand ?? ""], hit = typed ? hits?[i.id] : nil
        let open = session.nav.chat && session.nav.idea == i.id, dropping = session.nav.drop.stands(i.id, in: board.state), moves = dropping == nil ? board.state.map(i.moves) ?? IdeaMoves() : IdeaMoves()
        let first = moves.all.filter { $0 == .done || $0 == .start }, last = moves.all.filter { !first.contains($0) }.sorted { $0.ends && !$1.ends }
        return VStack(alignment: .leading, spacing: 0) {
            Button { session.nav.open(idea: i.id, at: hit?.line) } label: {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Text(i.number).font(.inter(12)).monospacedDigit().foregroundStyle(Color.faint)
                        Spacer(minLength: 0)
                        if let badge { Text(badge).font(.inter(12, i.you == true ? .medium : .regular)).foregroundStyle(i.you == true ? Color.amber : .muted) }
                        if isUnread(i) { Circle().fill(Color.link).frame(width: 8, height: 8).accessibilityLabel("Not read yet") }
                    }
                    Text(i.called).font(.inter(16, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).lineLimit(2)
                    ForEach(lines.filter { !$0.isEmpty }, id: \.self) { Text($0).font(.inter(13)).foregroundStyle(Color.muted).multilineTextAlignment(.leading).lineLimit(2) }
                    if let hit { matched(hit) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(14).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityAddTraits(open ? .isSelected : [])
            if let dropping { DropLine(id: i.id, says: dropping, on: board, drop: session.nav.drop, open: { session.nav.open(idea: i.id) }) { act($0) }.padding(.horizontal, 14).padding(.bottom, dropping.failed ? 4 : 14).disabled(busy) }
            if !moves.row.isEmpty { HStack(spacing: 4) { ForEach(moves.row, id: \.self) { move in Button(move.name) { go(move, i) }.font(.inter(14, .medium)).foregroundStyle(Color.ink).buttonStyle(.plain).padding(.horizontal, 10).frame(minHeight: 44).contentShape(.rect) } }.padding(.horizontal, 4).padding(.top, -6).disabled(busy) }
        }
        .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(open ? Color.ink : .line) }
        .contentShape(.contextMenuPreview, .rect(cornerRadius: 8))
        .contextMenu { if i.canRename(on: board.state) { Button("Rename") { naming = i } }; if i.canJoin(on: board.state) { Button("Join to another idea") { joining = i } }; ForEach(moves.all, id: \.self) { move in Button(move.name, role: move.ends ? .destructive : nil) { go(move, i) } } }
        .swipeActions(edge: .leading, allowsFullSwipe: first == [.done]) { ForEach(first, id: \.self) { swipe($0, i) } }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { ForEach(last, id: \.self) { swipe($0, i) } }
        .id(i.id)
    }
    private func isUnread(_ i: Idea) -> Bool { i.unread == true }
    /// What the search matched, when the row's own words don't say.
    @ViewBuilder private func matched(_ hit: IdeaIndex.Hit) -> some View {
        Group {
            if case let .message(m) = hit { Text("\(m.you ? "You" : "Answer"): \(m.before)\(Text(m.match).font(.inter(13, .semibold)).foregroundStyle(Color.ink))\(m.after)") } else if let words = hit.words { Text(words) }
        }
        .font(.inter(13)).foregroundStyle(Color.muted).multilineTextAlignment(.leading).lineLimit(3)
    }

    private func swipe(_ move: IdeaMove, _ i: Idea) -> some View {
        Button(move.name) { go(move, i) }.tint(move.ends ? .swipeEnds : move == .done ? .swipeGood : .swipeQuiet).disabled(busy)
    }
    private func go(_ move: IdeaMove, _ i: Idea) {
        if move == .drop { Task { await session.nav.drop.ask(i.id, on: board) } } else if move == .offToDo { dropping = i } else if let press = i.press(move) { act(press) }
    }
    private func act(_ press: Press) {
        busy = true; failed = nil
        Task { do { try await board.press(press) } catch { failed = "That didn’t go: \(Desk.why(error))" }; busy = false }
    }
}
