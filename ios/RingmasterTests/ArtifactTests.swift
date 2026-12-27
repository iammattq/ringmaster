import Foundation
import Testing
@testable import Ringmaster

private final class Here {}
/// Made-up boards, and what the web board says of their ideas: test/t1043-ios-artifacts.test.ts reads the same file off the
/// web's own components.
private struct Case: Decodable, CustomTestStringConvertible, Sendable {
    struct Row: Decodable, Equatable { let name: String, title: String, url: String?, stands: String, because: String, lines: [String], buttons: [String] }
    struct Guide: Decodable, Equatable { let title: String, stands: String, build: String, cards: [String], buttons: [String] }
    struct List: Decodable, Equatable { let has: String, waits: String, guide: Guide?, studies: [Row] }
    struct InChat: Decodable { let on: String, words: String, stands: String?, build: String?, cards: [String]?, buttons: [String]?, discarded: String? }
    struct Made: Decodable, Equatable { let id: String, stands: String, title: String, waits: String }
    struct Says: Decodable { let list: List?, guides: [InChat], making: [Made], answered: [String] }
    struct Hit: Decodable, Equatable { let words: String?, line: String? }
    struct Find: Decodable { let words: String, ideas: [String: Hit] }
    let name: String, ideas: [Idea], questions: [Question], studies: [Study], studiesDecided: [Study], cardChats: [String: BoardState.CardChat]?
    let says: [String: Says], unread: [String], waits: [String], finds: [Find]?
    var testDescription: String { name }

    static let all: [Case] = {
        struct File: Decodable { let cases: [Case] }
        let url = Bundle(for: Here.self).url(forResource: "idea-artifacts", withExtension: "json")!
        return try! JSONDecoder().decode(File.self, from: Data(contentsOf: url)).cases
    }()
    static func named(_ start: String) throws -> Case { try #require(all.first { $0.name.hasPrefix(start) }) }
    /// The sample's board with only this case's ideas on it.
    var state: BoardState {
        var s = SampleSource.state
        s.ideas = ideas; s.questions = questions; s.studies = studies; s.studiesDecided = studiesDecided; s.studiesArchived = []; s.cardChats = cardChats; s.joined = [:]; s.dropped = []
        return s
    }
}
private func line(_ i: Idea.Item) -> String { i.line.map { "\(i.text) · \($0)" } ?? i.text }

/// What an idea has to answer, by the board's rules (T1043).
@MainActor struct ArtifactTests {
    @Test(arguments: Case.all) fileprivate func theListSaysWhatTheWebsDoes(_ c: Case) throws {
        let s = c.state
        for idea in c.ideas {
            let app = AnswerList(idea, in: s).map { list in
                Case.List(has: list.has, waits: list.waits > 0 ? "\(list.waits) to answer" : "",
                          guide: list.guide.map { .init(title: $0.guide.title, stands: $0.stands, build: $0.build ?? "", cards: $0.cards.map(line), buttons: $0.buttons.map(\.name)) },
                          studies: list.studies.map { .init(name: $0.name, title: $0.title, url: $0.url, stands: $0.stands, because: $0.because, lines: $0.lines, buttons: $0.buttons.map(\.name)) })
            }
            #expect(app == c.says[idea.id]?.list, "\(idea.id)")
        }
    }
    @Test(arguments: Case.all) fileprivate func theChatSaysWhatTheWebsDoes(_ c: Case) throws {
        for idea in c.ideas {
            guard let q = c.questions.first(where: { $0.id == idea.id }), let web = c.says[idea.id] else { continue }
            #expect(q.guides.map(\.on) == web.guides.map(\.on))
            for g in web.guides {
                let app = GuideRow(idea, q, on: g.on, listed: false)
                #expect((app == nil) == (g.discarded != nil))
                guard let app else { continue }
                #expect(app.text == g.words && app.stands == g.stands && (app.build ?? "") == g.build && app.cards.map(line) == g.cards && app.buttons.map(\.name) == g.buttons, "\(g.on)")
            }
            let work = q.work ?? []
            #expect(work.filter(\.isLive).map { Case.Made(id: $0.id, stands: $0.stands, title: $0.title, waits: $0.waits ?? "") } == web.making)
            #expect(work.filter { !$0.isLive && q.isNewestEnded($0) }.map(\.id) == web.answered)
        }
    }
    @Test(arguments: Case.all) fileprivate func whatIsNewToReadIsTheWebs(_ c: Case) { #expect(c.state.unread.map(\.id) == c.unread) }
    /// The answers in For you, opened or not (T1048).
    @Test(arguments: Case.all) fileprivate func theAnswersInForYouAreTheWebs(_ c: Case) { #expect(c.state.waiting.filter { $0.kind == .answer }.map(\.id) == c.waits.map { "answer-" + $0 }) }
    @Test func aSearchFindsWhatTheWebsDoesAndSaysWhere() throws {
        let c = try Case.named("a search"), index = IdeaIndex(c.state)
        for find in c.finds ?? [] { #expect(index.find(find.words).mapValues { Case.Hit(words: $0.words, line: $0.line) } == find.ideas, "\(find.words)") }
        #expect(index.find("  ").isEmpty)
    }

    /// A board from before these buttons is offered only what it takes.
    @Test func anOlderBoardIsOfferedWhatItTakes() throws {
        var s = try Case.named("a look").state
        func names(_ study: String) throws -> [String] { try #require(s.studyRows(s.ideas![0]).first { $0.name == study }).buttons.map(\.name) }
        #expect(try names("trail-tiles") == ["Open", "Approve", "Refine", "Discard"])
        #expect(try names("trail-list") == ["Open", "Approve", "Refine"])
        s.joined = nil
        #expect(try names("trail-tiles") == ["Open", "Discard"], "its name isn't taken as an answer")
        #expect(try names("trail-list") == ["Open", "Refine", "Proceed"], "a look took Proceed before Approve")
        s.dropped = nil
        #expect(try names("trail-tiles") == ["Open"]); #expect(s.unread.isEmpty)
        let c = try Case.named("a guide to queue"), q = c.questions[0]
        #expect(try #require(GuideRow(c.ideas[0], q, on: "Q207", listed: true)).elsewhere == false)
        var old = q
        old.thread?[0].answer?.guide?.digest = nil
        let row = try #require(GuideRow(c.ideas[0], old, on: "Q207", listed: true))
        #expect(row.elsewhere && row.buttons == [.read, .refine], "Queue is on its page")
    }
    @Test func anIdeaJoinedToAnotherOpensThatOne() throws {
        var s = try Case.named("what is new").state
        s.joined = ["Q300": "Q220"]
        #expect(s.idea("Q300")?.id == "Q220" && s.idea("Q221")?.id == "Q221" && s.idea("Q301") == nil)
        s.ideas?[1].note = "T300"
        #expect(s.idea("T300")?.id == "Q221", "a To do note that was picked up")
    }
    /// An answer in For you waits by the board's rule: a newer one than the last thing done with it. Opening it is nothing done.
    @Test func aNewerAnswerWaitsAgain() {
        var q = Question(id: "Q1", at: "2026-12-27T09:00:00.000Z", text: "Why?", answer: Answer(at: "2026-12-27T09:10:00.000Z", text: "So."))
        #expect(q.answerWaits && q.isNew)
        q.opened = "2026-12-27T09:20:00.000Z"
        #expect(q.answerWaits && !q.isNew, "opened, it stays and is no longer new")
        q.read = "2026-12-27T09:20:00.000Z"
        #expect(!q.answerWaits)
        q.answer?.at = "2026-12-27T10:00:00+00:30" // 09:30 in UTC
        #expect(q.answerWaits && q.isNew)
        q.dismissed = q.at
        #expect(!q.answerWaits)
    }

    /// The board's queue is held by something else for a moment: nothing was taken, so nothing written is thrown away.
    @Test func aBusyBoardSaysSoAndCanBeAskedAgain() async throws {
        let c = try Case.named("a look"), source = Spy(.refused("The queue is busy, try again")), b = Board(source: source, hello: try await source.hello(), address: nil), desk = StudyDesk()
        b.take(c.state, c.state.project.name)
        let idea = c.ideas[0].id, row = try #require(c.state.studyRows(c.ideas[0]).first), key = StudyDesk.key(idea, row.name, in: b.project)
        for n in 1...2 {
            #expect(await desk.press(.verdict(idea: idea, on: row.shown, .refine, text: "Bigger", images: []), at: key, row.state, idea: idea, on: b, page: { _ in }) == false, "its box keeps the words until this is true")
            #expect(desk.refusal(at: key, row.state) == "The queue is busy, try again. Nothing changed." && desk.sending.isEmpty)
            #expect(await source.pressed.count == n)
        }
        var other = row; other.given = .init(how: "approve") // the board had it, and only its reply was lost
        #expect(desk.refusal(at: key, other.state) == nil && desk.refusal(at: key, row.state) != nil)
        desk.moved(key); #expect(desk.refusal(at: key, row.state) == nil, "changed back later, it is open with nothing said")
    }
    @Test func aTitleIsAsLongAsTheBoardTakes() throws {
        var idea = Idea(id: "Q1", title: String(repeating: "Trail ", count: 20), state: "active", at: "", from: "brainstorm")
        #expect(idea.titled.utf16.count <= 60 && idea.titled.hasSuffix("…"))
        idea.name = "Trails"
        #expect(idea.titled == "Trails" && Idea.fits(String(repeating: "🥾", count: 40)).utf16.count == 60)
        var s = SampleSource.state
        #expect(idea.canRename(on: s))
        idea.state = "done"; idea.dropped = true
        #expect(!idea.canRename(on: s), "it is only read")
        idea.dropped = nil; idea.from = "todo"
        #expect(!idea.canRename(on: s), "a note has no chat")
        idea.from = "brainstorm"; s.joined = nil
        #expect(!idea.canRename(on: s), "a board from before it")
    }
    @Test func aNewNameShowsAndIsGivenBack() async throws {
        let b = board(try Case.named("a look")), id = try #require(b.state?.ideas?.first?.id)
        try await b.press(.rename(id, title: "Mine"))
        #expect(b.state?.idea(id)?.name == "Mine" && b.state?.idea(id)?.renamed == true)
        try await b.press(.rename(id, title: ""))
        #expect(b.state?.idea(id)?.renamed != true)
    }
    /// What was made in the chat is in the order it came, and a look's buttons are where it was last put up.
    @Test func whatWasMadeIsALineOfTheChat() {
        func run(_ id: String, _ state: String, _ ended: String?) -> Question.Making { .init(id: id, kind: "prototype", title: id, name: id, round: 1, state: state, at: "2026-12-27T09:01:00.000Z", endedAt: ended) }
        var q = Question(id: "Q1", at: "2026-12-27T09:00:00.000Z", text: "Draw it.", answer: Answer(at: "2026-12-27T09:01:00.000Z", text: "It's being made."))
        q.thread = [.init(id: "Q2", text: "And the list?", at: "2026-12-27T09:20:00.000Z")]
        q.work = [run("W1", "done", "2026-12-27T09:10:00.000Z"), run("W2", "running", nil), run("W3", "stopped", "2026-12-27T09:30:00.000Z")]
        let look = Idea.Event(at: "2026-12-27T09:05:00.000Z", text: "Up for you to look at", open: .init(kind: "look", id: "L-1"))
        let thread = IdeaThread(q, events: [look, { var again = look; again.at = "2026-12-27T09:25:00.000Z"; return again }()])
        #expect(thread.lines.map(\.id) == ["Q1", "Q1-answer", "event-0", "made-W1", "Q2", "event-1", "made-W3"], "one being made is over the reply box")
        #expect(thread.asked == ["L-1": "event-1"])
    }
    @Test func aGuideIsTakenOutOfWhatIsSaidAroundIt() {
        let text = "Here 🗺️ it is.\n\n**The map**\n\nPick one:\na) Yes", start = text.utf16.count - "**The map**\n\nPick one:\na) Yes".utf16.count
        var guide = Answer.Guide(title: "The map", from: start, to: start + "**The map**".utf16.count)
        #expect([guide.around(in: text).before, guide.around(in: text).after] == ["Here 🗺️ it is.", "Pick one:\na) Yes"])
        guide.to = nil
        #expect([guide.around(in: text).before, guide.around(in: text).after] == ["Here 🗺️ it is.", ""])
        guide.from = 9999
        #expect([guide.around(in: text).before, guide.around(in: text).after] == [text, ""], "a place past its end takes nothing out")
    }

    // MARK: pressing them on the made-up board

    private func board(_ c: Case) -> Board {
        let b = Board(source: SampleSource(c.state), hello: Hello(computer: "studio", projects: [.init(name: "Trailhead")]), address: nil)
        b.take(c.state, c.state.project.name)
        return b
    }
    @Test func anAnswerShowsOnItsRow() async throws {
        let c = try Case.named("a look"), b = board(c)
        func row(_ name: String) throws -> StudyRow { let s = try #require(b.state); return try #require(s.studyRows(s.ideas![0]).first { $0.name == name }) }
        try await b.press(.verdict(idea: "Q201", on: row("trail-list").shown, .approve, text: "", images: []))
        #expect(try row("trail-list").stands == "Approved" && row("trail-list").buttons.contains(.change))
        try await b.press(.verdict(idea: "Q201", on: row("trail-tiles").shown, .refine, text: "Bigger", images: []))
        #expect(try row("trail-tiles").stands == "Refine" && row("trail-tiles").because == "Bigger")
        #expect(try !row("trail-list").buttons.contains(.change), "Change takes back the newest")
        try await b.press(.change("Q201"))
        #expect(try row("trail-tiles").stands == "")
        await #expect(throws: BoardError.self) { try await b.press(.verdict(idea: "Q201", on: .study("nothing"), .approve, text: "", images: [])) }
    }
    /// A study with no chat has a box, and its first words start one with the study in it.
    @Test(arguments: ["a study with no chat", "a study with no chat and no look"]) func theFirstWordsToAStudyStartItsChat(_ name: String) async throws {
        let c = try #require(Case.all.first { $0.name == name }), b = board(c), idea = c.ideas[0]
        var old = c.state, gone = idea
        old.joined = nil; gone.dropped = true
        #expect(IdeaChat.canTalk(idea, on: c.state) && !IdeaChat.canTalk(idea, on: old) && !IdeaChat.canTalk(gone, on: c.state))
        try await b.press(IdeaChat.says(idea, nil, "Try it wider", []))
        let s = try #require(b.state), its = try #require(s.idea(idea.id)), study = String(idea.id.dropFirst(6))
        #expect(its.id != idea.id && s.questions?.first { $0.id == its.id }?.text == "Try it wider" && s.studyRows(its).map(\.name) == [study])
    }
    @Test func aGuideIsQueuedOnceAndNotWithOtherWords() async throws {
        let c = try Case.named("a guide to queue"), b = board(c)
        await #expect(throws: BoardError.self) { try await b.press(.guide(.queue, idea: "Q206", on: "Q207", digest: "old")) }
        try await b.press(.guide(.queue, idea: "Q206", on: "Q207", digest: "d-Trai"))
        let s = try #require(b.state), row = try #require(AnswerList(s.ideas![0], in: s)?.guide)
        #expect(row.stands == "Queued" && row.build == "Tasks being written" && row.buttons == [.read, .refine])
    }
}
