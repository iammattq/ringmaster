import SwiftUI
import Testing
@testable import Ringmaster

/// Ideas is its list, and a chat is a page over it (T1020).
extension ScreenTests { @MainActor struct IdeasStartTests {
    @Test func startsOnTheList() {
        let nav = Nav()
        #expect(nav.page == .ideas && !nav.chat && nav.idea == nil)
    }
    @Test func homeIsTheList() {
        let nav = Nav()
        nav.open(idea: "Q14"); nav.turn(to: .build); nav.tab = .settings; nav.home()
        #expect(nav.tab == .product && nav.page == .ideas && !nav.chat && nav.idea == nil)
    }
    @Test func newOpensAnEmptyChatWithTheKeyboard() {
        let nav = Nav()
        nav.open(idea: "Q14"); nav.new()
        #expect(nav.chat && nav.idea == nil && nav.asked)
        nav.home(); nav.turn(to: .build); nav.menu = true; nav.new()
        #expect(nav.chat && nav.page == .ideas && !nav.menu)
    }
    @Test func anIdeaOpensItsChatFromAnywhere() {
        let nav = Nav()
        nav.tab = .metrics; nav.sheet = .foryou; nav.open(idea: "Q11")
        #expect(nav.tab == .product && nav.page == .ideas && nav.chat && nav.idea == "Q11" && nav.sheet == nil)
    }
    /// A notification opens For you, and "Open the idea" there opens the chat: with it closed, the page under it is the list.
    @Test func anIdeaOpenedFromANotificationHasTheListBehindIt() {
        let nav = Nav(), state = SampleSource.state
        nav.turn(to: .build)
        nav.show("Q16", in: state, now: .now)
        #expect(nav.sheet == .foryou && !nav.chat)
        nav.open(idea: "Q16")
        #expect(nav.chat && nav.idea == "Q16")
        nav.chat = false // what the back button and the edge swipe set
        #expect(nav.page == .ideas && nav.tab == .product && nav.sheet == nil)
    }
    @Test func goingToTheListClosesTheChat() {
        let nav = Nav()
        nav.open(idea: "Q14"); nav.toList()
        #expect(!nav.chat && nav.idea == nil)
    }
    /// "The board didn't answer. Look before you send it again": going back to look must not take that away.
    @Test func whatWasSaidOfWordsStaysWhileTheyDo() {
        let nav = Nav(), key = IdeaChat.Key(project: "Trailhead", id: "new"), draft = IdeaChat.Talk.draft(key, nav.desk)
        draft.text = "The snow line"; nav.talk.notes[key] = "It may have this already."
        nav.talk.left(key, nav.desk)
        #expect(nav.talk.notes[key] != nil && IdeaChat.Talk.draft(key, nav.desk).text == "The snow line")
        draft.text = ""; nav.talk.left(key, nav.desk)
        #expect(nav.talk.notes[key] == nil)
    }
    /// The words went out under the note's number. The list opens the idea under its new one, and finds them and what was said.
    @Test func aPickedUpNoteKeepsItsWordsAndWhatWasSaidOfThem() throws {
        let nav = Nav(), project = "Trailhead"
        var state = SampleSource.state
        func key() throws -> IdeaChat.Key { IdeaChat.Talk.key(try #require(IdeaChat.find(nav.idea, in: state)).idea, in: project) }
        state.ideas = [Idea(id: "T31", title: "The snow line", state: "parked", at: state.at, from: "todo")]
        nav.open(idea: "T31")
        let was = try key()
        IdeaChat.Talk.draft(was, nav.desk).text = "Every route"; nav.talk.sending.insert(was); nav.talk.notes[was] = "It may have this already."
        state.ideas = [Idea(id: "Q20", title: "The snow line", state: "active", at: state.at, from: "brainstorm", note: "T31")]
        for id in ["T31", "Q20"] {
            nav.open(idea: id)
            #expect(try key() == was)
        }
        nav.talk.sending.remove(was); nav.talk.left(try key(), nav.desk)
        #expect(nav.talk.notes[try key()] != nil, "for as long as the words stand")
        IdeaChat.Talk.draft(try key(), nav.desk).text = ""; nav.talk.left(try key(), nav.desk)
        #expect(nav.talk.notes[try key()] == nil)
        #expect(IdeaChat.Talk.key(state.ideas?.first, in: "Another") != was)
    }
    @Test func nothingIsSaidOfAnIdeaThatIsGone() {
        let nav = Nav(), project = "Trailhead"
        var state = SampleSource.state
        func said() -> String? { nav.talk.notes[IdeaChat.Talk.key(IdeaChat.find(nav.idea, in: state)?.idea, in: project)] }
        nav.talk.notes[.init(project: project, id: "Q14")] = "That wasn’t sent."
        nav.open(idea: "Q14")
        #expect(said() == "That wasn’t sent.")
        state.ideas = []; state.questions = []
        #expect(IdeaChat.find(nav.idea, in: state) == nil && said() == nil)
    }
    /// New pressed and left before its box had the keyboard: the next idea doesn't get it.
    @Test func anIdeaOpensWithoutTheKeyboard() {
        let nav = Nav()
        nav.new(); nav.chat = false; nav.open(idea: "Q14")
        #expect(!nav.asked)
    }
    /// For you and New leave for a box on the page itself, not for a chat's, which slides over them.
    @Test func forYouLeavesForABoxOnThePageOnly() {
        let nav = Nav()
        #expect(!nav.boxed)
        nav.typing = true; #expect(nav.boxed)
        nav.chatPage = UUID(); #expect(!nav.boxed)
        nav.typing = false; nav.searching = true; #expect(nav.boxed)
    }
    /// The tab bar goes with the keyboard, not before it, and is back once the box lets go. Whichever iOS says first.
    @Test func theTabBarLeavesWithTheKeyboard() {
        let nav = Nav()
        nav.typing = true; #expect(!nav.up, "no keyboard yet")
        nav.shown = true; #expect(nav.up)
        nav.shown = false; #expect(nav.up, "a swipe back that is let go brings it again")
        nav.typing = false; #expect(!nav.up)
        nav.shown = true; #expect(!nav.up, "a sheet's keyboard")
        nav.searching = true; #expect(nav.up)
        nav.searching = false; #expect(!nav.up)
    }
    /// The real screen, in a window.
    private func shown(_ then: (Board, Nav) async throws -> Void) async throws {
        let source = SampleSource(), board = Board(source: source, hello: await source.hello(), address: nil), taps = Taps.shared.open, session = Session()
        Taps.shared.open = taps // a new session hears the notifications: another suite's may be waiting for one
        board.take(await source.state(project: board.project), board.project)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first), window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ProductView().environment(board).environment(session)); window.makeKeyAndVisible()
        defer { window.isHidden = true; board.stop() }
        try await then(board, session.nav)
    }
    private func until(_ done: () -> Bool) async throws { for _ in 0..<100 where !done() { try await Task.sleep(for: .milliseconds(50)) } }
    /// Does `then` as a page starts to slide in, and not a moment later: it is in within a quarter of a second, and a busy Mac takes longer to come back to a test.
    private func asItComes(_ nav: Nav, _ then: @escaping @MainActor @Sendable () -> Void) async {
        await withCheckedContinuation { c in withObservationTracking { _ = nav.over } onChange: { MainActor.assumeIsolated(then); c.resume() } }
    }
    /// It is the page that hears of the other project.
    @Test func anotherProjectLandsOnTheList() async throws {
        try await shown { board, nav in
            let other = try #require(board.projects.first { $0.name != board.project }).name
            nav.open(idea: "Q14")
            try await until { nav.over }
            #expect(nav.chat && nav.over, "the chat is on screen")
            #expect(await board.turn(to: other))
            try await until { !nav.over }
            #expect(!nav.chat && nav.idea == nil && !nav.over)
        }
    }
    /// New, and another tab before its page has slid in: the keyboard was asked for, but not over that tab, nor on the way back.
    @Test func newThenAnotherTabKeepsTheKeyboardAway() async throws {
        try await shown { _, nav in
            nav.new()
            await asItComes(nav) {
                #expect(nav.asked && !nav.typing, "still sliding in")
                nav.tab = .settings
            }
            try await Task.sleep(for: .seconds(2))
            #expect(!nav.typing && !nav.asked)
            nav.tab = .product
            try await Task.sleep(for: .milliseconds(500))
            #expect(nav.chat && !nav.typing)
        }
    }
    @Test func aSheetOverNewKeepsTheKeyboardAway() {
        let nav = Nav()
        nav.new(); nav.show(item: "T42"); nav.sheet = nil
        #expect(nav.chat && !nav.asked)
        nav.menu = true; nav.new()
        #expect(nav.asked, "New in the menu closes it")
    }
    /// Back with the keyboard up, and another idea before that chat has gone.
    @Test func aNewChatStartsWithoutTheLastOnesKeyboard() {
        let nav = Nav()
        nav.chatPage = UUID(); nav.shown = true; nav.typing = true
        #expect(nav.up)
        nav.chatPage = UUID()
        #expect(!nav.typing && !nav.up)
    }
    /// The page on its way out must not say that no chat is there.
    @Test func newWhileTheLastChatSlidesOutIsOverTheList() async throws {
        try await shown { _, nav in
            nav.open(idea: "Q14")
            try await until { nav.over }
            try await Task.sleep(for: .seconds(1))
            nav.chat = false
            try await Task.sleep(for: .milliseconds(150))
            nav.new()
            try await Task.sleep(for: .seconds(2))
            #expect(nav.chat && nav.over)
            #expect(!nav.asked && nav.typing, "the new page's box took the keyboard, not the last one's")
            nav.chat = false
            try await until { !nav.over }
            #expect(!nav.over)
        }
    }
    @Test func leavingWhileItIsSentKeepsItSending() {
        let nav = Nav(), key = IdeaChat.Key(project: "Trailhead", id: "Q14")
        nav.talk.sending.insert(key); nav.talk.notes[key] = "On its way"
        nav.talk.left(key, nav.desk)
        #expect(nav.talk.sending.contains(key) && nav.talk.notes[key] != nil)
    }
    @Test func aLaunchArgumentOpensEither() {
        func nav(_ arguments: [String: String]) -> Nav {
            let was = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
            UserDefaults.standard.setVolatileDomain(was.merging(arguments) { $1 }, forName: UserDefaults.argumentDomain)
            defer { UserDefaults.standard.setVolatileDomain(was, forName: UserDefaults.argumentDomain) }
            return Nav()
        }
        #expect(!nav([:]).chat)
        let empty = nav(["idea": "new"]); #expect(empty.chat && empty.idea == nil && !empty.asked)
        let asked = nav(["ask": "yes"]); #expect(asked.chat && asked.idea == nil && asked.asked)
        let open = nav(["idea": "Q14"]); #expect(open.chat && open.idea == "Q14")
    }
} }
