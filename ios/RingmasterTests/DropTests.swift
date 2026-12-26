import Foundation
import Testing
@testable import Ringmaster

/// Drop: the board says what goes, the system's confirm asks, and the press carries what was shown.
@MainActor struct DropTests {
    private func sample() -> Board {
        let s = SampleSource.state, b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return b
    }
    private func idea(_ id: String, _ b: Board) -> Idea? { b.state?.ideas?.first { $0.id == id } }

    @Test func nothingGoesUntilTheConfirm() async throws {
        let board = sample(), asking = DropAsking()
        await asking.ask("Q9", on: board)
        let shown = try #require(asking.shown)
        #expect(shown.title == "Drop this idea?" && shown.key != nil && shown.words.contains("“How a trail report fades” (T33)") && shown.words.hasSuffix("This can’t be undone."))
        #expect(asking.stands("Q9", in: board.state) == nil, "the confirm says it")
        #expect(idea("Q9", board) != nil)
        asking.keep()
        #expect(asking.shown == nil && asking.target == nil && idea("Q9", board) != nil)
        await asking.ask("Q9", on: board)
        #expect(await asking.drop(try #require(asking.shown), on: board))
        #expect(idea("Q9", board) == nil && board.state?.wasDropped("Q9") == true && board.state?.wasDropped("L-T33") == true && asking.took == "Q9" && asking.target == nil)
    }
    /// It is asked again with what goes now, and the board's reason over it.
    @Test func aListThatChangedIsAskedAgain() async throws {
        let board = sample(), asking = DropAsking()
        await asking.ask("Q9", on: board)
        let old = try #require(asking.shown)
        try await board.press(.reply(to: "Q9", text: "And ice?", images: []))
        #expect(await !asking.drop(old, on: board))
        let now = try #require(asking.shown)
        #expect(idea("Q9", board) != nil && now.key != old.key && now.words.hasPrefix("Something on it changed since you were asked, so nothing was dropped: look at what goes now.\n\nThis deletes ") && asking.took == nil)
        #expect(await !asking.drop(Shown(target: .init(id: "Q14", project: "Trailhead"), title: "", words: "", key: "x"), on: board), "only what is asked about")
        #expect(await asking.drop(now, on: board))
        #expect(idea("Q9", board) == nil)
    }
    private typealias Shown = DropAsking.Shown
    /// The confirm lies over the list, so it names what it is about; a second Drop is asked about in the first's place.
    @Test func theConfirmNamesItsIdea() async throws {
        let board = sample(), asking = DropAsking()
        await asking.ask("Q9", on: board)
        #expect(asking.shown?.name == "Trail conditions from other hikers")
        asking.keep()
        async let one: Void = asking.ask("Q9", on: board)
        async let two: Void = asking.ask("Q14", on: board)
        _ = await (one, two)
        let shown = try #require(asking.shown)
        #expect(shown.target == asking.target && shown.name == idea(shown.target.id, board)?.called)
    }
    /// The same number in another project is another idea.
    @Test func anotherProjectsIdeaIsLeftAlone() async throws {
        let state = SampleSource.state, source = SlowSource(), asking = DropAsking()
        let board = Board(source: source, hello: await source.hello(), address: nil); board.take(state, state.project.name)
        var other = state; other.project.name = "Elsewhere"
        let slow = Task { await asking.ask("Q9", on: board) }
        while asking.target == nil { await Task.yield() }
        #expect(asking.shown == nil && asking.stands("Q9", in: board.state) != nil, "the board hasn't answered")
        #expect(asking.stands("Q9", in: other) == nil)
        await source.letGo()
        await slow.value
    }
    /// A Drop made on the web closes the chat; the tab, the page and the sheet someone is at stay.
    @Test func aDropMadeElsewhereLeavesYouWhereYouAre() {
        let nav = Nav(); nav.open(idea: "Q9"); nav.show(item: "D-12"); nav.tab = .settings
        nav.left("This idea was dropped")
        #expect(!nav.chat && nav.idea == nil && nav.said == "This idea was dropped" && nav.sheet == .foryou && nav.tab == .settings)
        nav.turn(to: .build); #expect(nav.said == nil)
        nav.left("This idea was dropped"); nav.turn(to: .ideas); #expect(nav.said != nil, "it is there when the list is")
        nav.open(idea: "Q14"); #expect(nav.said == nil)
    }
    @Test func oneWithTasksSaysWhyNot() async throws {
        let board = sample(), asking = DropAsking(), with = try #require(board.state?.ideas?.first { $0.place == .active && $0.tasks?.isEmpty == false })
        #expect(!with.moves(on: try #require(board.state)).all.contains(.drop))
        await asking.ask(with.id, on: board) // an answer's own "Drop:" still can
        let shown = try #require(asking.shown)
        #expect(shown.title == "It can’t be dropped" && shown.key == nil && shown.words.contains("so it can't be dropped: park it, or mark it Done."))
        #expect(await !asking.drop(shown, on: board))
        #expect(idea(with.id, board) != nil)
    }
    @Test func anAnswersDropAsksToo() {
        #expect(Options.isDrop(.settle(idea: "Q1", on: "Q1", option: "**Drop:** nobody hikes there")))
        #expect(!Options.isDrop(.settle(idea: "Q1", on: "Q1", option: "Park: wait")) && !Options.isDrop(.reply(to: "Q1", text: "a. Drop: no", images: [])))
    }
    @Test func oneTheBoardIsAtOrFailedAtSaysSo() {
        var s = SampleSource.state
        s.drops = ["Q9": .init(study: nil, why: nil), "Q7": .init(study: "gone", why: "A file is in use. "), "Q14": .init(study: nil, why: "It was busy")]
        #expect(s.dropState("Q9") == DropState(text: "Dropping…", failed: false, study: nil))
        #expect(s.dropState("Q7") == DropState(text: "Nothing was dropped. A file is in use.", failed: true, study: "gone"))
        #expect(s.dropState("Q14")?.text == "Nothing was dropped. It was busy." && s.dropState("Q8") == nil)
        s.drops = ["Q9": .init(study: "report-fade", why: nil), "Q7": .init(study: "gone", why: nil)]
        #expect(s.dropState("Q9")?.text == "Dropping the study “How a trail report fades”…" && s.dropState("Q7")?.text == "Dropping a study…")
    }
    /// core/board/drop-words.mjs has the same cases.
    @Test func aLinkToOneThatWasDroppedStaysOnTheList() {
        var s = SampleSource.state
        s.dropped = ["Q2", "T12", "study:reef", "T13"]; s.droppedAlone = ["T13"]
        for (id, was) in [("Q2", true), ("T12", true), ("L-T12", true), ("D-T12merge", true), ("D-Q2x", true), ("L-T123", false), ("T1", false), ("Q22", false), ("study:reef", true), ("L-study:reef", false)] { #expect(s.wasDropped(id) == was, "\(id)") }
        func after(_ id: String) -> Nav { let nav = Nav(); nav.open(idea: "Q14"); nav.show(id, in: s, now: .now); return nav }
        for (id, words) in [("Q2", "This idea was dropped"), ("L-T12", "This idea was dropped"), ("T13", "This study was dropped")] {
            let nav = after(id)
            #expect(nav.said == words && !nav.chat && nav.idea == nil && nav.sheet == nil && nav.page == .ideas && nav.tab == .product, "\(id)")
        }
        let nav = after("Q2"); nav.open(idea: "Q14")
        #expect(nav.said == nil)
        #expect(after("Q14").said == nil && after("Q14").idea == "Q14")
        s.dropped = nil // a board from before
        #expect(after("Q2").said == nil)
    }
}
