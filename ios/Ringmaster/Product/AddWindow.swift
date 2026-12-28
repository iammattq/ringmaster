import SwiftUI

/// The add window's tabs, drafts' names and sending: the web's + window (board/src/ly1/AddMenu.tsx), for the phone.
@Observable @MainActor
final class Adding {
    /// In the order they are shown.
    enum Tab: String, CaseIterable, Identifiable {
        case feature = "Feature", task = "Task", ask = "Ask"
        var id: String { rawValue }
        var prompt: String { switch self { case .feature: "What’s on your mind?"; case .task: "What’s the task?"; case .ask: "Ask about the work" } }
        /// Where it goes, in the web's words.
        var goes: String {
            switch self {
            case .feature: "It starts a chat with the PM about a possible feature, in Ideas."
            case .task: "It goes straight to Queued, for the PM to brief."
            case .ask: "Answered in For you, without acting on it. Past two turns, the thread becomes a feature, Active in Ideas."
            }
        }
        /// What it is called when it didn't go.
        var what: String { switch self { case .feature: "feature"; case .task: "task"; case .ask: "question" } }
        /// What its send button says.
        var send: String { switch self { case .feature: "Send"; case .task: "Queue"; case .ask: "Ask" } }
        var went: String { switch self { case .feature: "Started. It’s in Ideas."; case .task: "Queued, for the PM to brief."; case .ask: "Asked. The answer comes in For you." } }
        func press(_ text: String, _ images: [String]) -> Press {
            switch self { case .feature: .idea(text: text, images: images); case .task: .task(text: text, images: images); case .ask: .ask(text: text, images: images) }
        }
    }
    struct Key: Hashable { let project: String, tab: Tab }
    /// What didn't go, and the tab that still has its words.
    struct Failure: Equatable, Identifiable { let key: Key, word: Desk.Word; var id: Key { key } }

    static let most = 2000 // the board's own limit for a task and for a question
    var open = false
    /// It is on its way back into the button.
    var leaving = false
    /// The keyboard is the window's, so the page under it makes no room for it. It stays so when the window has gone, as the
    /// keyboard's last edge goes after it, until a box on a page takes the keyboard.
    var holds = false
    /// Where the New that was pressed is on screen: the window comes out of it, and goes back.
    private(set) var from: CGRect?
    /// On its way: it can't be sent again, though its words stay until the board has them.
    private(set) var sending: Set<Key> = []
    /// Why a tab's words are still there.
    private(set) var notes: [Key: String] = [:]
    /// What became of what was sent, said over the page: the window is closed by then.
    var said: Desk.Word?
    /// What didn't go: each stands until it is dismissed, its tab is sent again or its words are gone, whatever else is sent.
    private(set) var failures: [Failure] = []
    /// What was sent and isn't known to have arrived, with the ID it went by: the same words sent again go by it, so the board can't
    /// have them twice. Only for as long as they are in the box: written again later, they are meant again.
    @ObservationIgnored private var unanswered: [(key: Key, press: Press, id: UUID)] = []
    /// Goes up when a board is left: a send that was on its way to it then has nothing to say to the next.
    @ObservationIgnored private var visit = 0
    private var tabs: [String: Tab] = [:]
    @ObservationIgnored private let store: UserDefaults?
    /// `store` keeps each project's last tab when the app is closed.
    init(store: UserDefaults? = .standard) {
        self.store = store
        first = Tab(rawValue: Launch.text("add").capitalized)
        open = first != nil; holds = open
    }
    /// The tab a launch argument asks for.
    @ObservationIgnored private let first: Tab?

    /// The tab last used in a project, else Task.
    func tab(in project: String) -> Tab { tabs[project] ?? first ?? store?.string(forKey: Self.kept(project)).flatMap(Tab.init) ?? .task }
    private static func kept(_ project: String) -> String { "add-tab " + project }
    func press(from: CGRect?) { self.from = from; said = nil; leaving = false; holds = true; open = true }
    /// The board is left.
    func leave() { visit += 1; open = false; said = nil; failures = []; notes = [:] }
    func dismiss(_ key: Key) { failures.removeAll { $0.key == key } }

    /// Opens on the tab whose words didn't go. They are one project's, so that is opened too.
    func again(_ tab: Tab, _ project: String, _ board: Board) {
        if project != board.project { board.open(project) }
        keep(tab, project); press(from: nil) // the New it was sent from may be the menu's, which is shut
    }
    private func keep(_ tab: Tab, _ project: String) { tabs[project] = tab; store?.set(tab.rawValue, forKey: Self.kept(project)) }

    static func draft(_ key: Key, _ desk: Desk) -> Draft { desk.draft("add-" + key.tab.rawValue.lowercased(), in: key.project) }

    /// Another tab. What is typed goes along to one that is empty, since you may type first and then pick where it goes; a tab
    /// with words of its own shows those.
    func turn(to tab: Tab, in project: String, _ desk: Desk) {
        let was = Key(project: project, tab: self.tab(in: project)), now = Key(project: project, tab: tab)
        guard was != now else { return }
        if !sending.contains(was), !sending.contains(now), notes[was] == nil { Self.draft(was, desk).carry(to: Self.draft(now, desk)); left(was, desk) }
        keep(tab, project)
    }

    /// Sends a tab's words, once, and closes the window. They leave its box when the board has them: if they don't get there, they
    /// are where they were.
    @discardableResult func send(_ tab: Tab, _ nav: Nav, _ board: Board) -> Task<Void, Never>? {
        let project = board.project, key = Key(project: project, tab: tab), draft = Self.draft(key, nav.desk), words = draft.words, images = draft.images, spot = nav.spot, visit = visit
        guard !sending.contains(key), Composer.canSend(draft, most: Self.most) else { return nil }
        let press = tab.press(words, images), id = unanswered.first { $0.key == key && $0.press == press }?.id ?? UUID()
        unanswered.removeAll { $0.id == id }; unanswered.append((key, press, id))
        sending.insert(key); notes[key] = nil; said = nil; dismiss(key)
        let time = LeavingTime() // the phone may be locked as soon as it is pressed
        return Task {
            defer { sending.remove(key); time.end() }
            do {
                #if DEBUG
                if Launch.on("fail") { throw BoardError.offline }
                #endif
                try await board.press(press, id: id, project: project)
                unanswered.removeAll { $0.key == key }
                time.end()
                while leaving { try? await Task.sleep(for: .milliseconds(20)) } // the window goes first, however fast the board is: words taken out of a box on its way out bring the keyboard back
                draft.sent(words, images)
                guard visit == self.visit else { return }
                if tab == .feature, project == board.project, !open, nav.spot == spot, let made = board.state?.questions?.last(where: { $0.brainstorm == true && $0.text == words })?.id { return nav.open(idea: made) }
                let word = Desk.Word(item: "", text: tab.went, project: project)
                said = word; tell(word)
            } catch BoardError.noAnswer {
                failed("may be on the board already: it didn’t answer. Look before you send it again.", key, visit)
            } catch {
                if case BoardError.refused = error { unanswered.removeAll { $0.id == id } } // answered: by its ID the board would only say so again
                failed("wasn’t sent: \(Desk.why(error))", key, visit)
            }
        }
    }
    private func failed(_ why: String, _ key: Key, _ visit: Int) {
        guard visit == self.visit else { return }
        let line = "Your \(key.tab.what) \(why)"
        notes[key] = line
        let word = Desk.Word(item: "", text: line + " The words are still in New.", project: key.project)
        dismiss(key); failures.append(Failure(key: key, word: word)); tell(word)
    }
    private func tell(_ word: Desk.Word) { AccessibilityNotification.Announcement(word.text).post() }
    /// A note stands for as long as the words it is about, and so does their ID.
    func left(_ key: Key, _ desk: Desk) { if !sending.contains(key), Self.draft(key, desk).isEmpty { notes[key] = nil; dismiss(key); unanswered.removeAll { $0.key == key } } }
}

/// New, opened: it grows out of the button that was pressed, in the button's own colour, as levain's FabMenu does on the web.
struct AddWindow: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.colorScheme) private var scheme
    @FocusState private var typing: Bool
    @AccessibilityFocusState private var heard: Adding.Tab?
    @Namespace private var lit
    /// It is grown: it starts as the button and ends as it.
    @State private var out = false
    @State private var need: CGFloat = 0
    @State private var drag: CGFloat = 0
    @GestureState private var pulling = false
    /// The lowest the window can stand: the page's bottom, or the keyboard's top.
    @State private var floor: CGFloat = .infinity
    /// Where that is now, also while the window is leaving and `floor` stands still.
    @State private var lowest: CGFloat = .infinity
    /// Each time it grows or leaves: the end of one that was overtaken does nothing.
    @State private var moves = 0

    private var nav: Nav { session.nav }
    private var adding: Adding { nav.adding }
    private static let row: CGFloat = 52

    var body: some View {
        ZStack {
            // read here at every step of the keyboard's way: the window rides up on it, and goes back into New by its own animation alone
            Color.clear.accessibilityHidden(true).onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { y in
                lowest = y
                if !adding.leaving { withAnimation(nil) { floor = y } }
            }
            stage.ignoresSafeArea(.keyboard, edges: .bottom)
        }
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal).accessibilityAction(.escape) { close() }
        .onChange(of: pulling) { if !pulling, drag != 0, !adding.leaving { withAnimation(grow) { drag = 0 } } }
        .onChange(of: nav.sheet) { if nav.sheet != nil { typing = false } } // a notification was tapped
        .onChange(of: board.project) { adding.open = false }
        .onChange(of: adding.leaving) { if !adding.leaving, adding.open { withAnimation(grow) { floor = lowest }; rise() } } // New was pressed on its way back
        .onDisappear { adding.leaving = false; for tab in Adding.Tab.allCases { adding.left(key(tab), nav.desk) } }
        #if DEBUG
        .task { await play() }
        #endif
    }
    private var stage: some View {
        GeometryReader { g in
            let all = g.frame(in: .global), bar = adding.from ?? CGRect(x: all.maxX - 16 - 91, y: all.maxY - 100.5, width: 91, height: 48)
            let gap = all.maxY - bar.maxY, foot = max(gap, all.maxY - floor + 12), most = max(120, g.size.height - foot - 8 - Self.row), fits = need <= most, big = out || still
            ZStack(alignment: .bottomLeading) {
                Color.black.opacity(out ? 0.45 : 0).ignoresSafeArea().contentShape(.rect).onTapGesture { close() }.allowsHitTesting(!adding.leaving).accessibilityHidden(true)
                window(width: g.size.width - 32, height: min(need, most), fits: fits)
                    .opacity(out ? 1 : 0).animation(still ? .easeOut(duration: 0.16) : out ? .easeOut(duration: 0.18).delay(0.1) : .easeOut(duration: 0.14), value: out)
                    .frame(width: big ? g.size.width - 32 : bar.width, height: big ? min(need, most) + Self.row : bar.height, alignment: .bottomTrailing)
                    .background(Color.cream)
                    .overlay(alignment: bar.midX < all.midX ? .bottomLeading : .bottomTrailing) { // the button's words stay where they were as it grows
                        if !still { NewButton.words.fixedSize().frame(width: bar.width, height: bar.height).opacity(out ? 0 : 1).animation(out ? .easeOut(duration: 0.1) : .easeOut(duration: 0.14).delay(0.1), value: out).accessibilityHidden(true) }
                    }
                    .clipShape(.rect(cornerRadius: big ? 12 : bar.height / 2))
                    .overlay { RoundedRectangle(cornerRadius: big ? 12 : bar.height / 2).strokeBorder(Color.lineStrong).opacity(out ? 1 : 0) }
                    .shadow(color: .black.opacity(out ? 0.28 : 0), radius: 18, y: 8)
                    .opacity(!still || out ? 1 : 0)
                    .offset(x: big ? 16 : bar.minX - all.minX, y: (big ? -foot : -gap) + drag)
                    .gesture(pull, isEnabled: fits && out).allowsHitTesting(!adding.leaving)
                if adding.leaving { // New is under it, and can't be reached until it has gone: a tap there opens it again
                    Color.clear.frame(width: bar.width, height: bar.height).contentShape(.rect).onTapGesture { adding.press(from: adding.from) }.offset(x: bar.minX - all.minX, y: -gap).accessibilityHidden(true)
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .bottomLeading)
        }
    }
    /// The web's: the size springs and settles, and the way back is short.
    private var grow: Animation { still ? .easeOut(duration: 0.16) : .spring(duration: 0.36, bounce: 0.1) }
    private func key(_ tab: Adding.Tab) -> Adding.Key { .init(project: board.project, tab: tab) }

    private func rise() {
        guard !out, !adding.leaving else { return }
        moves += 1; let mine = moves
        withAnimation(grow, completionCriteria: .logicallyComplete) { out = true } completion: {
            // grown first: asking for the keyboard holds everything still while it loads, and held the window half out of New
            guard mine == moves else { return }
            if Launch.text("add").isEmpty || Launch.on("keys") { typing = true }
            Task { try? await Task.sleep(for: .milliseconds(400)); if !typing, !adding.leaving { heard = adding.tab(in: board.project) } }
        }
    }
    private func close() {
        guard out, !adding.leaving else { return }
        adding.leaving = true; typing = false; moves += 1
        let mine = moves
        withAnimation(.easeOut(duration: still ? 0.16 : 0.26), completionCriteria: .logicallyComplete) { out = false; drag = 0 } completion: { if mine == moves, adding.leaving { adding.open = false } } // and `leaving` ends as it goes, below
    }
    private var pull: some Gesture {
        DragGesture(minimumDistance: 10)
            .updating($pulling) { _, on, _ in on = true }
            .onChanged { let y = $0.translation.height; drag = y > 0 ? y : y * 0.15 }
            .onEnded { if $0.translation.height > 90 || $0.velocity.height > 600 && $0.translation.height > 10 { close() } else { withAnimation(grow) { drag = 0 } } }
    }

    // MARK: what is in it

    private func window(width: CGFloat, height: CGFloat, fits: Bool) -> some View {
        let tab = adding.tab(in: board.project), key = key(tab), draft = Adding.draft(key, nav.desk), sending = adding.sending.contains(key)
        return VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    tabs(tab)
                    if let note = !sending ? adding.notes[key] : adding.leaving ? nil : "On its way…" { Text(note).font(.inter(13)).foregroundStyle(sending ? Color.muted : .red).fixedSize(horizontal: false, vertical: true) }
                    VStack(alignment: .leading, spacing: 8) {
                        Composer(draft: draft, prompt: tab.prompt, most: Adding.most, busy: sending, say: tab.send, edge: .addFocus(scheme), keys: scheme, send: { send(tab) }, typing: $typing)
                        Text(tab.goes).font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 4)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tall in
                    if out { withAnimation(still ? nil : .snappy(duration: 0.2)) { need = tall } } else { need = tall; rise() }
                }
            }
            .scrollDisabled(fits).scrollIndicators(fits ? .hidden : .automatic).frame(height: height)
            HStack {
                Spacer()
                Button(action: close) { Icon("x", 22).foregroundStyle(Color.muted).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close New")
            }
            .padding(.trailing, 6).frame(height: Self.row, alignment: .top)
        }
        .frame(width: width)
        .onChange(of: draft.isEmpty) { adding.left(key, nav.desk) }
        .environment(\.colorScheme, .light) // the fill is light in both looks, so what is on it is the light one's
    }

    private func tabs(_ on: Adding.Tab) -> some View {
        HStack(spacing: 0) {
            ForEach(Adding.Tab.allCases) { tab in
                if tab != .feature { Rectangle().fill(Color.line).frame(width: 1) }
                Button { withAnimation(still ? nil : .snappy(duration: 0.2)) { adding.turn(to: tab, in: board.project, nav.desk) } } label: {
                    Text(tab.rawValue).font(.inter(14, .medium)).foregroundStyle(tab == on ? Color.ink : .muted).lineLimit(1).minimumScaleFactor(0.7)
                        .padding(.horizontal, 4).frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(alignment: .bottom) { if tab == on { Rectangle().fill(Color.main).frame(height: 2).padding(.bottom, 1).matchedGeometryEffect(id: "lit", in: lit) } } // over the edge, which is drawn on top
                        .contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(tab == on ? .isSelected : []).accessibilityHint(tab.goes)
                .accessibilityFocused($heard, equals: tab)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .background(Color.card).clipShape(.rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .accessibilityElement(children: .contain).accessibilityLabel("What it is")
    }
    private func send(_ tab: Adding.Tab) { if out, adding.send(tab, nav, board) != nil { close() } }

    #if DEBUG
    /// `-add feature|task|ask`, with `-keys yes` for the keyboard and `-fill note|box` for words, which `-send yes` sends (`-fail yes`: it doesn't go); and `-demo add`.
    private func play() async {
        func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
        func type(_ words: String, _ tab: Adding.Tab) async { let draft = Adding.draft(key(tab), nav.desk); for c in words { draft.text.append(c); await wait(0.035) } }
        if Launch.text("demo") == "add" {
            await wait(1.1)
            if adding.said == nil, Adding.draft(key(.ask), nav.desk).isEmpty {
                withAnimation(still ? nil : .snappy(duration: 0.2)) { adding.turn(to: .ask, in: board.project, nav.desk) }
                await wait(0.7); await type("Show the snow line on every route", .ask); await wait(0.8); close()
            } else {
                await wait(0.4); withAnimation(still ? nil : .snappy(duration: 0.2)) { adding.turn(to: .task, in: board.project, nav.desk) }
                await wait(1.2); send(.task)
            }
        } else if !Launch.text("fill").isEmpty, !Launch.text("add").isEmpty {
            let tab = adding.tab(in: board.project)
            await Played.fill(Adding.draft(key(tab), nav.desk), "Show where the snow starts on every route.", files: Launch.text("fill") == "box", board)
            if Launch.on("send") { await wait(0.8); send(tab) }
        }
    }
    #endif
}

private extension Color {
    /// The box's edge while it has the keyboard: the web's, 4.5:1 on the fill, by the page's look: the window itself is always light.
    static func addFocus(_ look: ColorScheme) -> Color { look == .dark ? pair(0x716857, 0x716857) : pair(0x62666D, 0x62666D) }
}
