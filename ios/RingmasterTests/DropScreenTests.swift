import SwiftUI
import Testing
@testable import Ringmaster

/// The sample's board, but it says what a Drop would delete only once it is let go: a slow answer lands when a test says.
actor SlowSource: AnswerSource {
    private let board = SampleSource()
    private var held: [CheckedContinuation<Void, Never>] = [], free = false
    /// The Drops that were sent.
    private(set) var drops = 0
    func letGo() { free = true; held.forEach { $0.resume() }; held = [] }

    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk {
        if !free { await withCheckedContinuation { held.append($0) } }
        return try await board.dropAsk(id, study: study, project: project)
    }
    func hello() async -> Hello { await board.hello() }
    /// The other projects have ideas too, with the same numbers.
    func state(project: String?) async -> BoardState {
        var s = await board.state(project: project)
        if s.project.name != SampleSource.state.project.name { s.ideas = SampleSource.state.ideas; s.questions = SampleSource.state.questions }
        return s
    }
    func usage() async -> Usage { await board.usage() }
    func flow(project: String, ids: [String]) async -> FlowFeed { await board.flow(project: project, ids: ids) }
    func notes(_ slug: String, project: String) async -> String? { await board.notes(slug, project: project) }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.yield(.up) } }
    func send(_ action: BoardAction, project: String) async throws -> BoardState { await board.send(action, project: project) }
    func touch(_ press: Press, project: String) async -> Touch { await board.touch(press, project: project) }
    func press(_ press: Press, signed: Signed?, project: String) async throws -> BoardState { if case .drop = press { drops += 1 }; return try await board.press(press, signed: signed, project: project) }
    func upload(_ data: Data, type: String, project: String) async throws -> String { try await board.upload(data, type: type, project: project) }
    func file(_ file: BoardFile, project: String) async throws -> Data { await board.file(file, project: project) }
    func reports(project: String) async throws -> [FeedbackReport] { await board.reports(project: project) }
    func quote(_ report: String, project: String) async throws -> FeedbackQuote { try await board.quote(report, project: project) }
}

/// The tests that put the real screen in a window: one at a time, or one's page takes the keyboard from another's.
@Suite(.serialized) struct ScreenTests {}

/// A Drop as it is on screen: Product, in a window.
extension ScreenTests { @MainActor struct DropScreenTests {
    @MainActor struct Screen {
        let board: Board, source: SlowSource, nav: Nav, window: UIWindow
        /// The system's confirm, while it is up.
        var confirm: UIAlertController? {
            var at = window.rootViewController
            while let up = at?.presentedViewController { if let a = up as? UIAlertController, !a.isBeingDismissed { return a }; at = up }
            return nil
        }
    }
    private func shown(_ then: (Screen) async throws -> Void) async throws {
        let source = SlowSource(), board = Board(source: source, hello: await source.hello(), address: nil), taps = Taps.shared.open, session = Session()
        Taps.shared.open = taps // another suite's may be waiting for one
        board.take(await source.state(project: board.project), board.project)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first), window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: ProductView().environment(board).environment(session)); window.makeKeyAndVisible()
        defer { window.rootViewController?.dismiss(animated: false); window.isHidden = true; board.stop() }
        try await then(Screen(board: board, source: source, nav: session.nav, window: window))
    }
    private func until(_ done: () -> Bool) async throws { for _ in 0..<100 where !done() { try await Task.sleep(for: .milliseconds(50)) } }

    /// The board makes the note an idea with a number of its own, and that is the number a Drop names.
    private func pickedUp(_ s: Screen) async throws -> String {
        s.nav.open(idea: "T31")
        try await until { s.nav.over }
        try await s.board.press(.talk(note: "T31", text: "Every peak on the route", images: []))
        let own = try #require(s.board.state?.ideas?.first { $0.note == "T31" }).id
        try await until { s.nav.idea == own }
        #expect(own != "T31" && s.nav.chat && IdeaChat.find(s.nav.idea, in: s.board.state)?.idea.id == own, "its chat is still open")
        return own
    }
    @Test func aPickedUpNoteDroppedHereClosesItsChat() async throws {
        try await shown { s in
            let own = try await pickedUp(s)
            await s.source.letGo()
            await s.nav.drop.ask(own, on: s.board)
            #expect(await s.nav.drop.drop(try #require(s.nav.drop.shown), on: s.board))
            try await until { !s.nav.chat }
            #expect(!s.nav.chat && s.nav.idea == nil && s.nav.said == nil, "no New idea page, and nothing to explain")
        }
    }
    @Test func aPickedUpNoteDroppedElsewhereSaysSo() async throws {
        try await shown { s in
            let own = try await pickedUp(s)
            var now = try #require(s.board.state)
            now.ideas?.removeAll { $0.id == own }; now.questions?.removeAll { $0.id == own }; now.dropped = (now.dropped ?? []) + [own]
            s.board.take(now, s.board.project)
            try await until { !s.nav.chat }
            #expect(!s.nav.chat && s.nav.idea == nil && s.nav.said == "This idea was dropped")
        }
    }

    /// The phone was away for both: the note is in neither Ideas nor To do, and nothing says which idea it was.
    @Test func aNoteThatHasGoneClosesItsChat() async throws {
        try await shown { s in
            s.nav.open(idea: "T31")
            try await until { s.nav.over }
            var now = try #require(s.board.state)
            now.ideas?.removeAll { $0.id == "T31" }; s.board.take(now, s.board.project)
            try await Task.sleep(for: .milliseconds(500))
            #expect(s.nav.chat && s.nav.idea == "T31", "it is in To do yet")
            now.todo.removeAll { $0.id == "T31" }; now.dropped = (now.dropped ?? []) + ["Q90"]; s.board.take(now, s.board.project)
            try await until { !s.nav.chat }
            #expect(!s.nav.chat && s.nav.idea == nil && s.nav.said == "It’s no longer in Ideas")
        }
    }
    @Test func oneTheBoardHasNotSaidYetStaysOpen() async throws {
        try await shown { s in
            s.nav.open(idea: "Q90")
            try await Task.sleep(for: .seconds(1))
            #expect(s.nav.chat && s.nav.idea == "Q90")
        }
    }

    /// A project change ends the ask, before the board has answered or after: nothing asks there, nor back here.
    @Test(arguments: [false, true], [false, true]) func anotherProjectEndsTheAsk(answered: Bool, inAChat: Bool) async throws {
        try await shown { s in
            let home = s.board.project, other = try #require(s.board.projects.first { $0.name != home }).name
            let asking = Task { await s.nav.drop.ask("Q9", on: s.board) }
            try await until { s.nav.drop.target != nil }
            s.nav.menu = true
            try await Task.sleep(for: .milliseconds(400))
            if answered { await s.source.letGo(); await asking.value; #expect(s.nav.drop.shown != nil) }
            #expect(await s.board.turn(to: other))
            s.nav.menu = false
            if inAChat { s.nav.open(idea: "Q9"); try await until { s.nav.over } }
            #expect(IdeaChat.find("Q9", in: s.board.state) != nil, "the same number is there")
            if !answered { await s.source.letGo(); await asking.value }
            try await Task.sleep(for: .seconds(1))
            #expect(s.confirm == nil && s.nav.drop.shown == nil && s.nav.drop.target == nil, "nothing asks in \(other)")
            #expect(await s.board.turn(to: home))
            try await Task.sleep(for: .seconds(1))
            #expect(s.confirm == nil && s.nav.drop.shown == nil, "nor back in \(home)")
            #expect(await s.source.drops == 0)
        }
    }
    @Test func parkingItEndsTheAsk() async throws {
        try await shown { s in
            try await Task.sleep(for: .milliseconds(700)) // the list is there: what moved is told from it
            s.nav.stack = true
            await s.source.letGo(); await s.nav.drop.ask("Q9", on: s.board)
            #expect(s.nav.drop.shown != nil)
            try await s.board.press(.park("Q9"))
            try await until { s.nav.drop.shown == nil }
            s.nav.stack = false
            try await Task.sleep(for: .seconds(1))
            #expect(s.confirm == nil && s.nav.drop.target == nil)
        }
    }

    enum Over: String, CaseIterable { case settings, build, menu, sheet, cards, add, picture }
    private func put(_ over: Over, _ nav: Nav, away: Bool = false) {
        switch over {
        case .settings: nav.tab = away ? .product : .settings
        case .build: nav.turn(to: away ? .ideas : .build)
        case .menu: nav.menu = !away
        case .sheet: nav.sheet = away ? nil : .usage
        case .cards: nav.stack = !away
        case .add: nav.adding.open = !away
        case .picture: nav.picture = !away
        }
    }
    /// The answer comes after someone has gone on to something else: the confirm waits until Ideas is back on screen.
    @Test(arguments: Over.allCases, [false, true]) func theConfirmWaitsForIdeas(_ over: Over, inAChat: Bool) async throws {
        if inAChat ? over == .build : over == .picture { return } // a chat lies over the switch, and only a chat has pictures
        try await shown { s in
            if inAChat { s.nav.open(idea: "Q9"); try await until { s.nav.over } }
            try await Task.sleep(for: .milliseconds(700)) // it has slid in
            let asking = Task { await s.nav.drop.ask("Q9", on: s.board) }
            try await until { s.nav.drop.target != nil }
            put(over, s.nav)
            try await Task.sleep(for: .milliseconds(700))
            await s.source.letGo(); await asking.value
            #expect(s.nav.drop.shown != nil, "the board has answered")
            try await Task.sleep(for: .seconds(1))
            #expect(s.confirm == nil, "nothing over \(over.rawValue)")
            put(over, s.nav, away: true)
            try await until { s.confirm != nil }
            #expect(s.confirm?.title == "Drop this idea?", "it asks once Ideas is back")
        }
    }
} }
