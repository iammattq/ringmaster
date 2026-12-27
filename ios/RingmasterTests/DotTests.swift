import Foundation
import Testing
@testable import Ringmaster

/// The amber dot: something waits on the designer.
@MainActor
struct DotTests {
    private func quiet() -> BoardState {
        var s = SampleSource.state
        s.queue = Queue(decide: [], look: [], run: []); s.answers = [:]; s.questions = []; s.watch = nil; s.releases = nil
        s.projects = s.projects.map { Project(name: $0.name, waiting: 0) }
        return s
    }
    private func board(_ state: BoardState) -> Board {
        let b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: state.projects.map { .init(name: $0.name) }), address: nil)
        b.take(state, state.project.name)
        return b
    }

    @Test func nothingWaits() { #expect(!board(quiet()).needsYou) }
    @Test func aDecideUntilItIsAnswered() {
        var s = quiet()
        s.queue.decide = [Decision(id: "D-1", q: "Which?")]
        #expect(board(s).needsYou)
        s.answers["D-1"] = "The first"
        #expect(!board(s).needsYou)
    }
    @Test func aLookAndARun() {
        var s = quiet()
        s.queue.look = [Look(id: "L-1", what: "See it")]
        #expect(board(s).needsYou)
        s.queue.look = []; s.queue.run = [Run(id: "R-1", what: "Do it", commands: [])]
        #expect(board(s).needsYou)
    }
    @Test func aLookForADecideIsOneThing() {
        var s = quiet()
        s.queue.decide = [Decision(id: "D-1", q: "Which?")]
        s.queue.look = [Look(id: "L-1", what: "See it", for: "D-1")]
        #expect(s.waiting.map(\.id) == ["L-1"])
        s.answers["D-1"] = "Yes"
        #expect(s.waiting.map(\.id) == ["L-1"], "the look still waits by itself")
    }
    @Test func anIdeasPrototypeIsItsOwn() {
        var s = quiet()
        s.queue.decide = [Decision(id: "D-1", q: "Which?")]
        s.queue.look = [Look(id: "L-1", what: "See it", for: "D-1")]
        s.ideas = [Idea(id: "Q1", title: "Friends", state: "active", at: s.at, prototype: .init(look: "L-1"))]
        #expect(s.waiting.map(\.id) == ["D-1", "L-1"])
    }
    @Test func thePmsPulseReachesTheScreen() {
        let b = board(quiet())
        b.hear(.message(.pulse(pm: PmVitals(state: "idle", since: 1))), "Trailhead")
        #expect(b.state?.pm?.state == "idle")
    }
    @Test func theOtherProjectsStayWhileOneLoads() {
        let b = board(SampleSource.state)
        b.open("Ledger")
        #expect(b.state == nil && b.projects.count == 3)
        b.stop()
    }
    @Test func aProjectTakenOffTheComputer() {
        let b = board(SampleSource.state)
        b.hear(.gone(["Ledger", "Fieldnotes"]), "Trailhead")
        #expect(b.project == "Ledger" && b.projects.map(\.name) == ["Ledger", "Fieldnotes"])
        b.stop()
    }
    @Test func anAnswerUntilSomethingIsDoneWithIt() {
        var s = quiet()
        var q = Question(id: "Q1", at: s.at, text: "How big?")
        s.questions = [q]
        #expect(!board(s).needsYou, "still being answered")
        q.answer = Answer(at: s.at, text: "4 MB"); s.questions = [q]
        #expect(board(s).needsYou)
        q.opened = s.at; s.questions = [q]
        #expect(board(s).needsYou, "opening it is nothing done (T1048)")
        q.read = s.at; s.questions = [q]
        #expect(!board(s).needsYou)
    }
    @Test func aReleaseOnlyWhenACardWaitsForIt() {
        var s = quiet()
        s.releases = Releases(latest: "v1.4.0", count: 2, cut: .init(version: "v1.5.0", status: "ready"))
        #expect(!board(s).needsYou)
        s.next = [Todo(at: s.at, text: "Badges", id: "T9", hold: .init(reason: "waits for v1.5.0 to be released"))]
        #expect(s.waiting.map(\.id) == ["R-cut-v1.5.0"])
    }
    @Test func anotherProject() {
        var s = quiet()
        s.projects[2].waiting = 1
        #expect(board(s).needsYou)
        #expect(board(s).waiting.isEmpty)
    }
    @Test func onlyProductHasIt() {
        #expect(AppTab.allCases.filter { TabBar.dot(on: $0, needsYou: true) } == [.product])
        #expect(!AppTab.allCases.contains { TabBar.dot(on: $0, needsYou: false) })
    }
    @Test func anOlderBoardNeverReplacesANewerOne() {
        var old = quiet()
        let new = SampleSource.state
        old.at = "2026-12-24T14:39:59.000Z"
        let b = board(new)
        b.take(old, new.project.name)
        #expect(b.state == new)
    }
}
