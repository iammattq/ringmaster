import Foundation
import Testing
@testable import Ringmaster

/// The sample board, with each press noted, held for a moment, and refused when asked to be.
private actor Spy: AnswerSource {
    private let sample = SampleSource()
    private(set) var pressed: [Press] = []
    let error: BoardError?
    init(_ error: BoardError? = nil) { self.error = error }
    func press(_ press: Press, signed: Signed?, project: String) async throws -> BoardState {
        pressed.append(press)
        try await Task.sleep(for: .milliseconds(60))
        if let error { throw error }
        return try await sample.press(press, signed: signed, project: project)
    }
    func touch(_ press: Press, project: String) async throws -> Touch { Touch(touch: false) }
    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk { try await sample.dropAsk(id, study: study, project: project) }
    func upload(_ data: Data, type: String, project: String) async throws -> String { "attachments/a.png" }
    func file(_ file: BoardFile, project: String) async throws -> Data { Data() }
    func reports(project: String) async throws -> [FeedbackReport] { [] }
    func quote(_ report: String, project: String) async throws -> FeedbackQuote { await sample.quote(report, project: project) }
    func hello() async throws -> Hello { try await sample.hello() }
    func state(project: String?) async throws -> BoardState { try await sample.state(project: project) }
    func usage() async throws -> Usage { try await sample.usage() }
    func flow(project: String, ids: [String]) async throws -> FlowFeed { try await sample.flow(project: project, ids: ids) }
    func notes(_ slug: String, project: String) async throws -> String? { nil }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.finish() } }
    func send(_ action: BoardAction, project: String) async throws -> BoardState { try await sample.send(action, project: project) }
}

/// New's window (T1022): the web's + window, for the phone.
@MainActor struct AddWindowTests {
    private let project = "Trailhead"
    private func board(_ error: BoardError? = nil) async throws -> (Board, Spy, Nav) {
        let spy = Spy(error), board = Board(source: spy, hello: try await spy.hello(), address: nil)
        #expect(board.project == project)
        return (board, spy, Nav())
    }
    private func draft(_ tab: Adding.Tab, _ nav: Nav) -> Draft { Adding.draft(.init(project: project, tab: tab), nav.desk) }

    @Test func newOpensTheWindowAndNotAChat() {
        let nav = Nav(), place = CGRect(x: 280, y: 700, width: 91, height: 48)
        nav.turn(to: .build); #expect(!nav.adding.open)
        nav.adding.press(from: place)
        #expect(nav.adding.open && nav.adding.from == place && nav.page == .build && !nav.chat && nav.covered)
        nav.home(); #expect(!nav.adding.open)
    }
    @Test func theTabs() {
        #expect(Adding.Tab.allCases.map(\.rawValue) == ["Feature", "Task", "Ask"])
        #expect(Adding.Tab.allCases.map(\.send) == ["Send", "Queue", "Ask"])
        #expect(Set(Adding.Tab.allCases.map(\.prompt)).count == 3 && Set(Adding.Tab.allCases.map(\.goes)).count == 3)
    }

    // MARK: the tab last used

    @Test func theTabLastUsedComesBackElseTask() throws {
        let store = try #require(UserDefaults(suiteName: "add-window-tests")); store.removePersistentDomain(forName: "add-window-tests")
        defer { store.removePersistentDomain(forName: "add-window-tests") }
        let adding = Adding(store: store), desk = Desk()
        #expect(adding.tab(in: project) == .task)
        adding.turn(to: .ask, in: project, desk)
        #expect(adding.tab(in: project) == .ask && adding.tab(in: "Ledger") == .task, "each project has its own")
        #expect(Adding(store: store).tab(in: project) == .ask, "also after the app was closed")
    }

    // MARK: the drafts

    @Test func eachDraftIsKeptApart() {
        let nav = Nav(), adding = Adding(store: nil), desk = nav.desk
        draft(.feature, nav).text = "Badges"; draft(.task, nav).text = "Fix the map"; draft(.ask, nav).text = "Why three?"
        for tab in [Adding.Tab.ask, .feature, .task] { adding.turn(to: tab, in: project, desk) }
        #expect([draft(.feature, nav).text, draft(.task, nav).text, draft(.ask, nav).text] == ["Badges", "Fix the map", "Why three?"])
        #expect(Adding.draft(.init(project: "Ledger", tab: .task), desk).isEmpty)
    }
    /// As on the web: you may type first, and then pick where it goes.
    @Test func wordsGoAlongToAnEmptyTab() async {
        let nav = Nav(), adding = Adding(store: nil)
        draft(.task, nav).text = "Fix the map"; await draft(.task, nav).add(Data("a note".utf8), name: "a.txt", to: Spy())
        #expect(draft(.task, nav).images == ["attachments/a.png"])
        adding.turn(to: .ask, in: project, nav.desk)
        #expect(draft(.task, nav).isEmpty && draft(.ask, nav).text == "Fix the map" && draft(.ask, nav).images == ["attachments/a.png"])
    }
    @Test func aFileOnItsWayStaysWhereItWasPicked() {
        let nav = Nav(), adding = Adding(store: nil)
        draft(.task, nav).text = "Fix the map"; _ = draft(.task, nav).hold(["Picture 1"])
        adding.turn(to: .ask, in: project, nav.desk)
        #expect(draft(.ask, nav).isEmpty && draft(.task, nav).text == "Fix the map")
    }

    // MARK: sending

    /// board/src/model.tsx addTask and ask, with no worker picked.
    @Test func taskAndAskAreTheWebsOwnJSON() throws {
        func same(_ press: Press, _ json: String) throws -> Bool {
            try JSONSerialization.jsonObject(with: JSONEncoder().encode(press)) as? NSDictionary == JSONSerialization.jsonObject(with: Data(json.utf8)) as? NSDictionary
        }
        #expect(try same(Adding.Tab.task.press("Fix the map", []), #"{"kind":"task","text":"Fix the map"}"#))
        #expect(try same(Adding.Tab.task.press("Fix the map", ["a.png", "b.jpg"]), #"{"kind":"task","text":"Fix the map","images":["a.png","b.jpg"]}"#))
        #expect(try same(Adding.Tab.ask.press("Why three?", []), #"{"kind":"question","text":"Why three?"}"#))
        #expect(try same(Adding.Tab.ask.press("Why three?", ["a.png"]), #"{"kind":"question","text":"Why three?","images":["a.png"]}"#))
        #expect(try same(Adding.Tab.feature.press("Badges", []), #"{"kind":"question","text":"Badges","brainstorm":true}"#))
    }
    @Test(arguments: Adding.Tab.allCases) func aDoubleTapSendsOnce(_ tab: Adding.Tab) async throws {
        let (board, spy, nav) = try await board()
        draft(tab, nav).text = "  Fix the map "
        let first = nav.adding.send(tab, nav, board), second = nav.adding.send(tab, nav, board)
        #expect(first != nil && second == nil)
        try await Task.sleep(for: .milliseconds(20))
        #expect(nav.adding.send(tab, nav, board) == nil, "nor while it is on its way")
        await first?.value
        #expect(await spy.pressed == [tab.press("Fix the map", [])])
        #expect(draft(tab, nav).isEmpty && nav.adding.sending.isEmpty)
        #expect(nav.adding.send(tab, nav, board) == nil, "nothing is left to send")
    }
    @Test func aTaskAndAQuestionSayWhereTheyWent() async throws {
        let (board, _, nav) = try await board()
        for tab in [Adding.Tab.task, .ask] {
            draft(tab, nav).text = "Fix the map"
            await nav.adding.send(tab, nav, board)?.value
            #expect(nav.adding.said?.text == tab.went && nav.adding.failures.isEmpty && !nav.chat)
        }
        #expect(board.state?.next.last?.text == "Fix the map" && board.state?.questions?.last?.text == "Fix the map" && board.state?.questions?.last?.brainstorm != true)
    }
    @Test func aFeatureOpensItsChat() async throws {
        let (board, _, nav) = try await board()
        nav.turn(to: .build); draft(.feature, nav).text = "Badges"
        await nav.adding.send(.feature, nav, board)?.value
        #expect(nav.chat && nav.page == .ideas && nav.idea == board.state?.questions?.last?.id && nav.adding.said == nil)
    }
    @Test func aFeatureDoesNotPushAsideWhatWasOpenedMeanwhile() async throws {
        let (board, _, nav) = try await board()
        draft(.feature, nav).text = "Badges"
        let sent = nav.adding.send(.feature, nav, board)
        nav.sheet = .usage; await sent?.value
        #expect(nav.sheet == .usage && !nav.chat && nav.adding.said?.text == "Started. It’s in Ideas.")
    }
    @Test func aFeatureStaysOutOfTheWayOfWhoeverWentElsewhere() async throws {
        for go in [{ $0.tab = .knowledge }, { $0.turn(to: .market) }, { $0.menu = true }, { $0.searching = true }, { $0.report = "FB-1" }] as [(Nav) -> Void] {
            let (board, _, nav) = try await board()
            nav.turn(to: .build); draft(.feature, nav).text = "Badges"
            let sent = nav.adding.send(.feature, nav, board)
            go(nav); let there = nav.spot; await sent?.value
            #expect(nav.spot == there && !nav.chat && nav.adding.said?.text == "Started. It’s in Ideas.")
        }
    }
    @Test func aFeatureSentFromTheSideMenuOpensItsChatToo() async throws {
        let (board, _, nav) = try await board()
        nav.open(idea: "Q1"); nav.menu = true; draft(.feature, nav).text = "Badges"
        await nav.adding.send(.feature, nav, board)?.value
        #expect(nav.chat && !nav.menu && nav.idea != "Q1" && nav.idea == board.state?.questions?.last?.id)
    }
    @Test func whatWasSaidOfAFailureGoesWithItsWordsAndWithTheBoard() async throws {
        let (board, _, nav) = try await board(.offline), key = Adding.Key(project: project, tab: .task)
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        nav.adding.left(key, nav.desk); #expect(nav.adding.notes[key] != nil, "the words are still there")
        draft(.task, nav).text = ""
        nav.adding.left(key, nav.desk); #expect(nav.adding.notes[key] == nil && nav.adding.failures.isEmpty)
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        nav.home(); #expect(nav.adding.failures.isEmpty && nav.adding.notes.isEmpty)
    }
    @Test func aFailureStandsUntilItIsDismissedOrSentAgain() async throws {
        let (bad, _, nav) = try await board(.offline), (good, _, _) = try await board()
        for tab in [Adding.Tab.feature, .task] { draft(tab, nav).text = "Fix the map"; await nav.adding.send(tab, nav, bad)?.value }
        #expect(nav.adding.failures.map(\.key.tab) == [.feature, .task], "one failure doesn't take another's line")
        #expect(nav.adding.failures.first?.word.text.hasPrefix("Your feature wasn’t sent") == true)
        draft(.ask, nav).text = "Why three?"
        await nav.adding.send(.ask, nav, good)?.value
        #expect(nav.adding.said?.text == Adding.Tab.ask.went && nav.adding.failures.count == 2, "nor does what went")
        nav.adding.press(from: nil); #expect(nav.adding.failures.count == 2, "nor opening New")
        nav.adding.dismiss(.init(project: project, tab: .feature)); #expect(nav.adding.failures.map(\.key.tab) == [.task])
        await nav.adding.send(.task, nav, good)?.value
        #expect(nav.adding.failures.isEmpty && draft(.feature, nav).text == "Fix the map")
    }
    @Test(arguments: [BoardError.offline, nil], [Adding.Tab.feature, .task]) func aSendFromABoardThatWasLeftSaysNothing(_ error: BoardError?, _ tab: Adding.Tab) async throws {
        let (board, _, nav) = try await board(error)
        draft(tab, nav).text = "Fix the map"
        let sent = nav.adding.send(tab, nav, board)
        nav.home(); await sent?.value
        #expect(nav.adding.said == nil && nav.adding.failures.isEmpty && nav.adding.notes.isEmpty && !nav.chat && nav.adding.sending.isEmpty)
        #expect(draft(tab, nav).isEmpty == (error == nil), "the words that didn't go are still there")
    }
    @Test func theWordsLeaveTheirBoxOnlyOnceTheWindowHasGone() async throws {
        let (board, _, nav) = try await board()
        draft(.task, nav).text = "Fix the map"
        let sent = nav.adding.send(.task, nav, board); nav.adding.leaving = true
        try await Task.sleep(for: .milliseconds(200)); #expect(draft(.task, nav).text == "Fix the map")
        nav.adding.press(from: nil) // on its way back, New opens it again
        #expect(nav.adding.open && !nav.adding.leaving)
        await sent?.value; #expect(draft(.task, nav).isEmpty)
    }
    /// The page under the window stands still for its keyboard, and makes room again for that of a box of its own.
    @Test func thePageHoldsStill() async throws {
        let (_, _, nav) = try await board()
        #expect(!nav.adding.holds)
        nav.adding.press(from: nil); nav.shown = true; #expect(nav.adding.holds && !nav.up && !nav.boxed)
        nav.adding.open = false; nav.shown = false; #expect(nav.adding.holds, "its last edge goes after the window")
        nav.typing = true; #expect(!nav.adding.holds)
        nav.typing = false; nav.adding.press(from: nil); nav.adding.open = false
        nav.searching = true; #expect(!nav.adding.holds)
        nav.shown = true; nav.adding.press(from: nil); nav.shown = false; nav.searching = false // pressed with a page's keyboard up, which goes
        #expect(nav.adding.holds)
    }
    @Test(arguments: [BoardError.offline, .noAnswer, .refused("The board is full")]) func aFailureKeepsTheWordsAndSaysWhy(_ error: BoardError) async throws {
        let (board, spy, nav) = try await board(error), key = Adding.Key(project: project, tab: .task)
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(draft(.task, nav).text == "Fix the map" && nav.adding.failures.map(\.key) == [key] && nav.adding.said == nil && nav.adding.notes[key] != nil)
        #expect(nav.desk.word == nil && nav.sheet == nil, "For you stays shut")
        nav.adding.turn(to: .ask, in: project, nav.desk)
        #expect(draft(.task, nav).text == "Fix the map", "the words stay with what was said of them")
        nav.adding.again(.task, project, board)
        #expect(nav.adding.open && nav.adding.tab(in: project) == .task && nav.adding.from == nil)
        #expect(await spy.pressed.count == 1, "nothing is sent again by itself")
    }
    @Test func nothingGoesOverTheBoardsLimitOrWithNoWords() async throws {
        let (board, spy, nav) = try await board()
        draft(.task, nav).text = String(repeating: "a", count: 2001); #expect(nav.adding.send(.task, nav, board) == nil)
        draft(.ask, nav).text = "  \n"; #expect(nav.adding.send(.ask, nav, board) == nil)
        #expect(await spy.pressed.isEmpty)
    }
}
