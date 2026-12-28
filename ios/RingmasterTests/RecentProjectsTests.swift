import Foundation
import Testing
@testable import Ringmaster

/// The projects opened last come first in the sheet and in the menu (T1113).
@MainActor struct RecentProjectsTests {
    private let names = ["Trailhead", "Ledger", "Fieldnotes", "Ridge"]
    private let store = UserDefaults(suiteName: "recent-projects-\(UUID())")!
    private let mine = BoardAddress("studio.example.ts.net")

    private func board(_ names: [String]? = nil, sample: Bool = false, source: any BoardSource = SampleSource()) -> Board {
        Board(source: source, hello: Hello(computer: "studio", projects: (names ?? self.names).map { .init(name: $0) }), address: sample ? nil : mine, store: store)
    }
    private func state(_ name: String, of names: [String]? = nil) -> BoardState {
        var s = SampleSource.state
        s.project = Project(name: name); s.projects = (names ?? self.names).map { Project(name: $0) }
        return s
    }
    /// Pressed, and its board arrived.
    private func visit(_ name: String, _ board: Board) { board.open(name); board.stop(); board.take(state(name), name) }
    private func shown(_ board: Board) -> [String] { board.projects(in: board.order).map(\.name) }

    @Test func theNewestIsFirstAndTheRestKeepTheBoardsOrder() {
        let b = board()
        #expect(shown(b) == names, "nothing opened yet: the board's own order")
        visit("Trailhead", b); visit("Fieldnotes", b)
        #expect(shown(b) == ["Fieldnotes", "Trailhead", "Ledger", "Ridge"])
        visit("Ridge", b); visit("Trailhead", b)
        #expect(shown(b) == ["Trailhead", "Ridge", "Fieldnotes", "Ledger"], "once each")
        #expect(b.projects.map(\.name) == names, "Settings lists them as the board does")
    }
    @Test func isThereAfterANewStart() {
        let b = board(); visit("Ledger", b); visit("Ridge", b)
        let again = board()
        #expect(again.project == "Ridge" && shown(again) == ["Ridge", "Ledger", "Trailhead", "Fieldnotes"])
    }
    @Test func theOneRememberedBeforeTheUpdateCounts() {
        store.set("Fieldnotes", forKey: "board.project")
        let b = board()
        #expect(b.visited == ["Fieldnotes"] && shown(b) == ["Fieldnotes", "Trailhead", "Ledger", "Ridge"])
        visit("Ledger", b)
        #expect(shown(b) == ["Ledger", "Fieldnotes", "Trailhead", "Ridge"])
    }
    @Test func aNameTheBoardNoLongerHasIsSkipped() {
        let b = board(); visit("Ledger", b); visit("Ridge", b)
        let without = ["Trailhead", "Ledger", "Fieldnotes"], again = board(without)
        #expect(again.project == "Trailhead" && shown(again) == ["Trailhead", "Ledger", "Fieldnotes"])
        again.take(state("Trailhead", of: without), "Trailhead")
        #expect(shown(again) == ["Trailhead", "Ledger", "Fieldnotes"])
        #expect(shown(board()) == ["Trailhead", "Ridge", "Ledger", "Fieldnotes"], "back on the board, it is where it was")
    }
    @Test func oneThatFailedToLoadDoesNotCount() async {
        let b = board(source: Down()); b.take(state("Trailhead"), "Trailhead")
        #expect(await b.turn(to: "Ridge") == false && b.failure != nil)
        #expect(b.visited == ["Trailhead"] && store.stringArray(forKey: "board.visited") == ["Trailhead"] && store.string(forKey: "board.project") == "Trailhead")
        #expect(shown(b).first == "Ridge", "it is the one that is open, so it is first while it is")
        visit("Ledger", b)
        #expect(shown(b) == ["Ledger", "Trailhead", "Fieldnotes", "Ridge"])
    }
    @Test func theSampleWritesNothing() {
        let b = board(sample: true); visit("Trailhead", b); visit("Ledger", b)
        #expect(shown(b) == ["Ledger", "Trailhead", "Fieldnotes", "Ridge"])
        #expect(store.object(forKey: "board.visited") == nil && store.object(forKey: "board.project") == nil)
    }
    /// What an open list does: it keeps the order it opened with, whatever arrives.
    @Test func anOpenListKeepsItsOrder() {
        let b = board(); visit("Trailhead", b); visit("Fieldnotes", b)
        let order = b.order
        visit("Ridge", b)
        #expect(b.projects(in: order).map(\.name) == order, "one of its rows was pressed")
        var fresh = state("Ridge", of: ["New", "Ridge", "Fieldnotes", "Trailhead"])
        fresh.projects[1].waiting = 2
        b.take(fresh, "Ridge")
        #expect(b.projects(in: order).map(\.name) == ["Fieldnotes", "Trailhead", "Ridge", "New"], "one has gone, a new one is last, and the others are where they were")
        #expect(b.projects(in: order)[2].waiting == 2, "each row says what is so now")
    }
}

/// A board that can't be reached.
private struct Down: BoardSource {
    func hello() async throws -> Hello { throw BoardError.offline }
    func state(project: String?) async throws -> BoardState { throw BoardError.offline }
    func usage() async throws -> Usage { throw BoardError.offline }
    func flow(project: String, ids: [String]) async throws -> FlowFeed { throw BoardError.offline }
    func notes(_ slug: String, project: String) async throws -> String? { throw BoardError.offline }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.finish() } }
    func send(_ action: BoardAction, id _: UUID, project: String) async throws -> BoardState? { throw BoardError.offline }
}
