import Foundation
import Testing
@testable import Ringmaster

private final class Here {}
/// Where the web board puts the sample's ideas and some more, and what each row says there: test/t1029-ios-ideas.test.ts reads
/// the same file off the web's own list.
private struct Expected: Decodable {
    struct Row: Decodable, Equatable { let id: String, number: String, name: String, badge: String?, line: String, still: String?, row: [String], menu: [String] }
    struct Find: Decodable { let words: String, ids: [String] }
    let ideas: [Idea], studies: [Study], places: [String: [Row]], finds: [Find]
    static let all: Expected = {
        let url = Bundle(for: Here.self).url(forResource: "idea-places", withExtension: "json")!
        return try! JSONDecoder().decode(Expected.self, from: Data(contentsOf: url))
    }()
    /// The sample's board with this file's ideas on it too.
    static let state: BoardState = {
        var s = SampleSource.state
        s.ideas = (s.ideas ?? []) + all.ideas; s.studies = (s.studies ?? []) + all.studies
        return s
    }()
}

/// Ideas in three groups and one closed line, by the board's rules (T1029).
@MainActor struct IdeaStatesTests {
    @Test func everyIdeaIsWhereTheWebBoardHasIt() {
        let groups = IdeaGroups(Expected.state.ideas ?? [])
        for place in IdeaPlace.allCases {
            let web = Expected.all.places[place.rawValue] ?? [], app = groups[place]
            #expect(app.map(\.id) == web.map(\.id), "\(place)")
            for (i, row) in zip(app, web) {
                #expect([i.number, i.called, i.shownBadge, i.line, i.still] == [row.number, row.name, row.badge, row.line, row.still], "\(i.id)")
                let moves = i.moves(on: Expected.state)
                #expect([moves.row, moves.more].map { $0.map(\.name) } == [row.row, row.menu], "\(i.id)")
            }
        }
        #expect(IdeaPlace.allCases.flatMap { groups[$0] }.count == Expected.state.ideas?.count, "every idea is in one of them")
    }
    @Test func theSearchFindsWhatTheWebsDoes() {
        let s = Expected.state, index = IdeaIndex(s)
        for find in Expected.all.finds {
            let groups = IdeaGroups(s.ideas ?? [], hits: index.find(find.words), find.words)
            #expect(Set(IdeaPlace.allCases.flatMap { groups[$0] }.map(\.id)) == Set(find.ids), "\(find.words)")
            #expect((groups.none != nil) == find.ids.isEmpty, "\(find.words)")
        }
        #expect(IdeaGroups(s.ideas ?? [], hits: index.find(" nothing like it "), " nothing like it ").none == "Nothing matches “nothing like it”.")
    }
    @Test func whatAnEmptyListSays() {
        let done = Idea(id: "Q1", title: "Friends", state: "done", at: "")
        #expect(IdeaGroups([]).none == "No ideas yet. New starts one.")
        #expect(IdeaGroups([done]).none == "Nothing active or parked.")
    }
    /// A board from before Done, or before the Drop that deletes, is offered only what it takes.
    @Test func anOlderBoardIsOfferedWhatItTakes() throws {
        func names(_ id: String, _ s: BoardState) throws -> [[String]] { let m = try #require(s.ideas?.first { $0.id == id }).moves(on: s); return [m.row, m.more].map { $0.map(\.name) } }
        var old = Expected.state
        old.dropped = nil // T1027's
        #expect(try names("Q9", old) == [[], ["Done", "Park"]] && names("Q3", old) == [["Pick up"], []] && names("Q7", old) == [["Pick up"], ["Done"]])
        old.ideaItems = nil
        #expect(try names("Q9", old) == [[], []] && names("Q8", old) == [[], []] && names("Q7", old) == [["Pick up"], []])
        #expect(try names("study:reef", old) == [[], []] && names("T31", old) == [["Start", "Drop", "Pick up"], []])
    }
    @Test func aMoveIsThePressTheBoardTakes() {
        let i = idea("Q7", "parked") { $0.shelved = [.init(id: "T9")] }
        #expect(i.press(.pickUp) == .pickUp("Q7", cards: ["T9"]) && i.press(.done) == .done("Q7") && i.press(.park) == .park("Q7"))
        #expect(i.press(.start) == .mark(.start, "Q7") && i.press(.offToDo) == .mark(.drop, "Q7") && i.press(.drop) == nil, "a Drop asks first")
    }
    /// A build guide is queued on the board's page: the link is under the newest one that wasn't taken out (T1030).
    @Test func theNewestGuideHasTheLinkToTheBoard() throws {
        var q = try #require(Expected.state.questions?.first { $0.id == "Q9" })
        #expect(q.thread?.last?.answer?.guide?.title == "Trail reports that fade" && IdeaThread(q).guide == "Q21")
        q.answer?.guide = .init(title: "The first one", queued: q.at)
        #expect(IdeaThread(q).guide == "Q21")
        q.thread?[0].answer?.guide?.discarded = q.at
        #expect(IdeaThread(q).guide == "Q9")
        q.answer?.guide = nil
        #expect(IdeaThread(q).guide == nil)
    }
    @Test func whatAChatSaysOfOnePutAway() {
        #expect(IdeaChat.resting(idea("Q1", "active")) == nil && IdeaChat.resting(idea("Q1", "done") { $0.aside = "question" }) == nil)
        #expect(IdeaChat.resting(idea("Q1", "parked")) == "Parked" && IdeaChat.resting(idea("T1", "parked") { $0.of = "Q1"; $0.reason = "Later" }) == "Parked: Later · a card of Q1")
        #expect(IdeaChat.resting(idea("Q1", "done")) == "Done" && IdeaChat.resting(idea("Q1", "done") { $0.release = "v1.4.0"; $0.cardsDone = true }) == "Shipped in v1.4.0")
        #expect(IdeaChat.resting(idea("Q1", "done") { $0.dropped = true; $0.reason = "Too much" }) == "Dropped: Too much")
    }
    @Test func thePressesMoveAnIdeaBetweenTheGroups() async throws {
        let s = SampleSource.state, board = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        board.take(s, s.project.name)
        for (press, place) in [(Press.done("Q8"), IdeaPlace.done), (.pickUp("Q8", cards: []), .active), (.park("Q8"), .parked), (.reply(to: "Q14", text: "On", images: []), .active)] {
            try await board.press(press)
            let id = if case .reply = press { "Q14" } else { "Q8" }
            #expect(board.state?.ideas?.first { $0.id == id }?.place == place)
        }
    }
    @Test func anOptionSettlesOnlyAnIdeaThatIsNotDone() {
        let q = Question(id: "Q1", at: "", text: "Friends", brainstorm: true)
        func press(_ option: String, _ i: Idea) -> Press { OptionButtons.press(0, option, of: q, canMake: true, idea: i) }
        #expect(press("Park: wait", idea("Q1", "active")) == .settle(idea: "Q1", on: "Q1", option: "Park: wait"))
        #expect(press("Park: wait", idea("Q1", "parked")) == .reply(to: "Q1", text: "a. Park: wait", images: []))
        #expect(press("Drop: no", idea("Q1", "done")) == .reply(to: "Q1", text: "a. Drop: no", images: []))
    }
    @Test func aTaskOptionIsAReplyInAnIdeasChat() {
        func press(_ option: String, brainstorm: Bool?) -> Press { OptionButtons.press(0, option, of: Question(id: "Q1", at: "", text: "Friends", brainstorm: brainstorm), canMake: true, idea: nil) }
        #expect(press("Task: badges", brainstorm: true) == .reply(to: "Q1", text: "a. Task: badges", images: []))
        #expect(press("Study: badges", brainstorm: true) == .make(.study, from: "Q1", option: "Study: badges"))
        #expect(press("Task: badges", brainstorm: nil) == .make(.task, from: "Q1", option: "Task: badges"))
    }
    // MARK: Tell the PM (T1107)

    private let words = "Tell the PM: T7: the button says “Go  offline”, **not** a_b"
    private func told(_ answers: [Question.Told]? = nil, thread: [Question.Turn]? = nil, brainstorm: Bool? = nil) -> Question {
        Question(id: "Q1", at: "2027-01-05T09:00:00.000Z", text: "The offline button", answer: Answer(at: "2027-01-05T09:01:00.000Z", text: "It can.\n\nOptions:\na. Leave a note\nb. \(words)"), thread: thread, read: "2027-01-05T09:02:00.000Z", brainstorm: brainstorm,
                 picks: [.init(on: "Q1", option: words, make: "tell", ref: "Q1b", answers: answers)])
    }
    @Test func tellThePMSendsItsOwnWordsFromAnyChat() {
        #expect(Options.does(words).does == .tell); #expect(Options.does(words).words == "T7: the button says “Go  offline”, **not** a_b", "as they stand")
        #expect(Options.does("Ask the PM: is it soon?").does == .reply)
        let sends = Press.settle(idea: "Q1", on: "Q1", option: words)
        for i in [nil, idea("Q1", "active"), idea("Q1", "parked"), idea("Q1", "done")] {
            #expect(OptionButtons.press(1, words, of: Question(id: "Q1", at: "", text: "Friends", brainstorm: i == nil ? nil : true), canMake: false, idea: i) == sends)
        }
    }
    @Test func theSampleKeepsWhatWasSentAndTheIdeaGoesOn() async throws {
        let s = SampleSource.state, board = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        board.take(s, s.project.name)
        let on = try #require(s.questions?.first { $0.id == "Q14" }).last.on
        try await board.press(.settle(idea: "Q14", on: on, option: words))
        let pick = try #require(board.state?.questions?.first { $0.id == "Q14" }?.picks?.last)
        #expect(pick.make == "tell" && pick.on == on && pick.option == words && pick.answers == nil)
        #expect(board.state?.ideas?.first { $0.id == "Q14" }?.state == "active")
    }
    @Test func sentWordsSayWhereTheyStand() {
        #expect(ToldWords.stands(nil) == "Tell the PM")
        #expect(ToldWords.stands(told().picks?.first) == "Sent to the PM, not answered yet")
        #expect(ToldWords.stands(told([.init(at: "2027-01-05T09:09:00.000Z", text: "Done")]).picks?.first) == "Sent to the PM")
    }
    @Test func thePMsAnswerComesIntoTheChatAndForYou() {
        let answer = Question.Told(at: "2027-01-05T09:09:00.000Z", text: "T7 says it now.\n\nOptions:\na. Fine")
        #expect(!told().answerWaits && !told().isNew, "a press leaves For you")
        let q = told([answer])
        #expect(q.answerWaits && q.isNew && q.newestAnswer == answer && q.newsAt == answer.at)
        #expect(ForYouItem(id: "answer-Q1", ask: .answer(q)).line == "The PM: T7 says it now.")
        let lines = IdeaThread(q).lines
        #expect(lines.map(\.id) == ["Q1", "Q1-answer", "Q1b-told-1-answer"]); #expect(IdeaThread(q).buttons == "Q1-answer"); #expect(IdeaThread(told()).buttons == nil)
        guard case let .said(last)? = lines.last else { Issue.record("no answer"); return }
        #expect(last.who == "The PM" && last.told && last.text == answer.text)
        var idea = q; idea.brainstorm = true
        #expect(!idea.answerWaits, "an idea's is on Ideas")
    }
    @Test func anAnswerToOlderWordsStandsWhereItCame() {
        let on = Question.Turn(id: "Q2", text: "And the map?", answer: Answer(at: "2027-01-05T10:01:00.000Z", text: "It stays."), at: "2027-01-05T10:00:00.000Z")
        let q = told([.init(at: "2027-01-05T09:30:00.000Z", text: "First."), .init(at: "2027-01-05T10:30:00.000Z", text: "Second.")], thread: [on]), thread = IdeaThread(q)
        #expect(thread.lines.map(\.id) == ["Q1", "Q1-answer", "Q1b-told-1-answer", "Q2", "Q2-answer", "Q1b-told-2-answer"])
        guard case let .said(first) = thread.lines[1] else { Issue.record("no answer"); return }
        #expect(first.sent == q.picks, "the answer it was sent from still says so")
        #expect(q.newestAnswer?.text == "Second.")
        var waits = told([.init(at: "2027-01-05T10:30:00.000Z", text: "Late.")], thread: [.init(id: "Q2", text: "And the map?", at: "2027-01-05T10:00:00.000Z")]); waits.read = nil
        #expect(IdeaThread(waits).lines.last?.id == "Q1b-told-1-answer" && IdeaThread(waits).waitingFor != nil)
    }
    @Test func aWaitingChatSaysWhenOpusChecksItsAnswer() {
        let check = "Opus is checking this answer"
        var q = Question(id: "Q1", at: "2027-01-05T09:00:00.000Z", text: "Which lamp?", model: "sonnet")
        #expect(q.waiting([:]) == "Waiting for Sonnet…")
        #expect(q.waiting(["Q1": "reading lamp.md", "Q9": check]) == "Waiting for Sonnet…")
        #expect(q.waiting(["Q1": check]) == check)
        q.activity = check // opened while it is checked
        #expect(q.waiting([:]) == check && q.waiting(["Q1": ""]) == "Waiting for Sonnet…")
        q.answer = Answer(at: "2027-01-05T09:01:00.000Z", text: "Brass."); q.thread = [.init(id: "Q2", text: "And then?", activity: check)]
        #expect(q.waiting(["Q1": "writing"]) == check)
    }
    private func idea(_ id: String, _ state: String, _ change: (inout Idea) -> Void = { _ in }) -> Idea { var i = Idea(id: id, title: "Idea \(id)", state: state, at: ""); change(&i); return i }
    @Test func aRowThatLeavesItsGroupSaysWhereItWent() {
        var now = SampleSource.state
        now.next = [Todo(at: "", text: "Badges", id: "T3")]; now.dropped = ["Q4"]
        let was = [idea("Q1", "active"), idea("Q2", "active"), idea("Q3", "done"), idea("Q4", "active"), idea("T3", "parked"), idea("T5", "parked") { $0.from = "todo" }, idea("T6", "parked"), idea("study:reef", "parked") { $0.cards = ["T9"] }, idea("Q7", "active"), idea("Q8", "done") { $0.aside = "question" }, idea("Q9", "active")]
        now.ideas = [idea("Q1", "done"), idea("Q2", "parked"), idea("Q3", "active"), idea("Q6", "active") { $0.note = "T6" }, idea("Q7", "active") { $0.cards = ["T9"] }, idea("Q8", "active"), idea("Q9", "done") { $0.dropped = true }]
        let moves = IdeaMoved.between(was, now)
        #expect(moves.map { "\($0.id) \($0.from) \($0.words) \($0.to ?? "-")" } == [
            "Q1 active now in Done Q1", "Q2 active now in Parked Q2", "Q3 done back in Active Q3", "Q4 active dropped -", "T3 parked now in Queued -", "T5 parked off To do -",
            "T6 parked back in Active Q6", "study:reef parked now on “Idea Q7” Q7", "Q8 line now in Active Q8", "Q9 active dropped, in Done Q9"])
        let lines = IdeaMoved.lines([:], and: moves)
        #expect(lines[.active]?.id == "Q9" && lines[.parked]?.id == "study:reef")
        // it is back: its line goes, and the group it came from now says so
        let back = IdeaMoved.lines(lines, and: [IdeaMoved(id: "Q9", from: .done, name: "Idea Q9", words: "back in Active", to: "Q9")])
        #expect(back[.active] == nil && back[.done]?.words == "back in Active" && back[.parked] != nil)
    }
}
