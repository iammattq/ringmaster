import Foundation
import Testing
@testable import Ringmaster

/// The board behind the stack's cards. Nothing leaves the test: every request ends here.
private final class CardWire: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var sent: [(path: String, body: Data)] = []
    nonisolated(unsafe) static var state = "", slowAction = 0.0, slowState = 0.0, broken = false, silence = ""
    /// Why the board says no to a press, and the state it has by then.
    nonisolated(unsafe) static var refusal: (words: String, state: String)?
    static var paths: [String] { sent.map(\.path) }
    static func board(_ answers: String = "{}") -> String {
        #"{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[{"id":"D-14","q":"Merge?","options":["Merge","Not yet"]},{"id":"D-15","q":"Which map?"}],"look":[]},"questions":[{"id":"Q16","at":"2026-12-24T14:10:00.000Z","text":"Can two people edit one hike?","answer":{"at":"2026-12-24T14:12:00.000Z","text":"Not today.\n\nOptions:\na. Task: Warn first"}}],"watch":{"at":"2026-12-24T14:40:00.000Z","people":{},"runs":[{"id":"W-1","what":"The tests stopped","commands":[]}],"builds":0},"silences":{},"answers":\#(answers),"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z"}"#
    }
    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var part = [UInt8](repeating: 0, count: 4096)
            while case let n = stream.read(&part, maxLength: part.count), n > 0 { body.append(contentsOf: part[..<n]) }
        }
        let path = request.url!.path()
        Self.sent.append((path, body))
        if path == "/api/action", let no = Self.refusal { Self.state = no.state; answer(400, #"{"ok":false,"error":"\#(no.words)"}"#); return }
        let reply = switch path {
        case "/api/action" where Self.broken: #"{"ok":false,"error":"The board is restarting"}"#
        case "/api/action": #"{"ok":true,"state":\#(Self.state)}"#
        case "/api/silence": Self.silence
        default: Self.state
        }
        let status = path == "/api/action" && Self.broken ? 500 : path == "/api/silence" && Self.silence.contains("error") ? 400 : 200, late = path == "/api/action" ? Self.slowAction : path == "/api/state" ? Self.slowState : 0
        if late > 0 { DispatchQueue.global().asyncAfter(deadline: .now() + late) { self.answer(status, reply) } } else { answer(status, reply) }
    }
    private func answer(_ status: Int, _ reply: String) {
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
private struct Known: SignIn {
    func authorize(_: inout URLRequest) async throws {}
    func pair(code _: String, at _: BoardAddress) async throws {}
}
private extension LiveSource { func hears(_ key: String) { keys["Trailhead"] = key } }
private func json(_ press: Press?) throws -> NSDictionary? { try press.flatMap { try JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) as? NSDictionary } }
private func json(_ text: String) throws -> NSDictionary? { try JSONSerialization.jsonObject(with: Data(text.utf8)) as? NSDictionary }

@MainActor @Suite(.serialized)
struct ForYouCardsTests {
    private func sample(_ change: (inout BoardState) -> Void = { _ in }) -> Board {
        var s = SampleSource.state
        change(&s)
        let b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return b
    }
    private func item(_ code: String, _ board: Board) throws -> ForYouItem { try #require(board.state?.forYou.first { $0.code == code }) }
    private func live() async throws -> Board {
        CardWire.sent = []; CardWire.state = CardWire.board(); CardWire.slowAction = 0; CardWire.broken = false; CardWire.refusal = nil
        let c = URLSessionConfiguration.ephemeral, address = BoardAddress("studio.example.ts.net")!
        c.protocolClasses = [CardWire.self]
        let source = LiveSource(address: address, signIn: Known(), session: URLSession(configuration: c))
        await source.hears("k1")
        let board = Board(source: source, hello: Hello(computer: "studio", projects: [.init(name: "Trailhead"), .init(name: "Ridge")]), address: address)
        board.take(try #require(try await board.answers?.state(project: "Trailhead")), "Trailhead"); CardWire.sent = []
        return board
    }

    // MARK: what a card's button is

    @Test(arguments: [
        ("D-14", "Merge", #"{"kind":"answer","id":"D-14","text":"Merge","rev":"0a1b2c"}"#),
        ("D-12", "Until I delete them", #"{"kind":"answer","id":"D-12","text":"Until I delete them","rev":"a1b2c3"}"#),
        ("L-T39", "Good", #"{"kind":"answer","id":"L-T39","text":"Good","rev":"070809"}"#),
        ("R-7", "Done", #"{"kind":"answer","id":"R-7","text":"Done"}"#),
    ]) func aCardSendsWhatTheSheetSends(_ code: String, _ label: String, _ body: String) throws {
        let board = sample(), desk = Desk(), item = try item(code, board), choice = try #require(item.choices.first { $0.label == label })
        desk.opened(look: "L-T39", in: board.project)
        let card = try json(desk.press(onCard: choice, of: item, on: board))
        #expect(card == (try json(body)))
        #expect(card == (try json(desk.press(for: choice, of: item, on: board))))
    }
    @Test func theCardOpensTheSheetForWhatItCannotAnswer() throws {
        let board = sample(), desk = Desk(), look = try item("L-T39", board), good = try #require(look.choices.first)
        #expect(desk.press(onCard: good, of: look, on: board) == nil, "not opened in full yet")
        desk.opened(look: "L-T39", in: "Another project")
        #expect(desk.press(onCard: good, of: look, on: board) == nil, "opened in another project only")
        desk.opened(look: "L-T39", in: board.project)
        #expect(desk.press(onCard: good, of: look, on: board) != nil)
        #expect(desk.press(onCard: .needsWork, of: look, on: board) == nil, "it needs words")
        let merge = try item("D-14", board)
        desk.draft(merge.id, in: board.project).text = "Only if it"
        #expect(desk.press(onCard: merge.choices[0], of: merge, on: board) == nil, "words are half written")
    }
    @Test func aLookWithItsDecideIsAnsweredInTheSheet() throws {
        let board = sample { $0.queue.look[0].for = "D-14" }, desk = Desk(), look = try item("L-T39", board)
        guard case .look(_, .some) = look.ask else { Issue.record("not a pair"); return }
        desk.opened(look: "L-T39", in: board.project)
        for choice in look.choices { #expect(desk.press(onCard: choice, of: look, on: board) == nil) }
        #expect(desk.draft("L-T39", in: board.project).first == nil, "and the card keeps nothing of it")
    }

    // MARK: the press on its way

    private func until(_ done: () -> Bool) async { for _ in 0..<60 where !done() { try? await Task.sleep(for: .milliseconds(50)) } }

    /// Merge, a look's Good and a worker's pick go as Needs work does: one press, one request, no page (T1087).
    @Test(arguments: ["Merge", "Not yet"]) func aCardsPressIsSentOnce(_ label: String) async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board), choice = try #require(merge.choices.first { $0.label == label })
        await desk.press(try #require(desk.press(onCard: choice, of: merge, on: board)), item: merge.id, label: label, on: board)
        #expect(desk.held?.item == "D-14"); #expect(CardWire.paths.isEmpty, "it can still be undone")
        await desk.finish(board)?.value
        #expect(CardWire.paths == ["/api/state", "/api/action"]); #expect(desk.held == nil && desk.word == nil)
    }
    /// VoiceOver hears of Undo as the seconds start, however slow the press before is to go, and not of a press that isn't taken.
    @Test func aSecondPressIsSaidBeforeTheFirstHasGone() async throws {
        let board = try await live(), desk = Desk(); var said: [String] = []
        func press(_ id: String) async { await desk.press(.answer(.init(id: id, text: "Yes")), item: id, label: "Yes", on: board) { said.append(id); #expect(desk.held?.item == id) } }
        CardWire.slowAction = 1
        await press("D-14"); #expect(said == ["D-14"])
        let second = Task { await press("D-15") }
        await until { CardWire.paths.contains("/api/action") }
        #expect(said == ["D-14", "D-15"]); #expect(desk.held?.item == "D-15"); #expect(desk.going.map(\.item) == ["D-14"], "the first is still on its way")
        await second.value; desk.undo()
        let asked = Task { await desk.now(.answer(.init(id: "D-14", text: "Yes")), item: "D-14", label: "Yes", on: board) }
        await until { desk.asking != nil }
        await press("D-15"); #expect(said.count == 2); #expect(desk.held == nil)
        _ = await asked.value
    }
    @Test func undoSendsNothingAndTheCardStays() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        desk.hold = .milliseconds(150)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        #expect(desk.held?.item == "D-14")
        #expect(desk.cards(board).map(\.code) .prefix(2) == ["D-14", "D-15"], "the card keeps its place while it can be undone")
        desk.undo(); try await Task.sleep(for: .milliseconds(400))
        #expect(!CardWire.paths.contains("/api/action")); #expect(desk.cards(board).first?.code == "D-14")
    }
    @Test(arguments: [false, true]) func aCardAnsweredElsewhereDropsItsPress(_ answered: Bool) async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        if answered { CardWire.state = CardWire.board(#"{"D-14":"Not yet"}"#) }
        await desk.sendNow(board)
        #expect(CardWire.paths.contains("/api/action") != answered); #expect(desk.held == nil)
    }

    /// An answer's and an alarm's buttons are held on a card and go at once from the sheet: the board gets the same either way.
    @Test(arguments: [
        ("Q16", Press.make(.idea, from: "Q16", option: nil)), ("Q16", .make(.task, from: "Q16", option: nil)), ("Q16", .make(.study, from: "Q16", option: nil)),
        ("Q16", .make(.task, from: "Q16", option: "Task: Warn first")), ("Q16", .mark(.archive, "Q16")), ("Q16", .mark(.putAway, "Q16")), ("W-1", .mark(.dismiss, "W-1")),
    ]) func aHeldButtonSendsWhatTheSheetSendsAtOnce(_ code: String, _ press: Press) async throws {
        let board = try await live(), item = try item(code, board), sheet = Desk(), card = Desk()
        #expect(await sheet.now(press, item: item.id, label: "x", on: board))
        let now = try #require(CardWire.sent.last { $0.path == "/api/action" }?.body)
        CardWire.sent = []
        await card.press(press, item: item.id, label: "x", on: board)
        #expect(!CardWire.paths.contains("/api/action"))
        await card.sendNow(board)
        #expect(CardWire.sent.last { $0.path == "/api/action" }?.body.isEmpty == false)
        #expect(try JSONSerialization.jsonObject(with: try #require(CardWire.sent.last { $0.path == "/api/action" }?.body)) as? NSDictionary == JSONSerialization.jsonObject(with: now) as? NSDictionary)
        #expect(card.word == nil)
    }

    // MARK: an alarm silenced

    @Test func anAlarmIsSilencedAndThenAlertsAgain() async throws {
        let board = try await live(), alarm = try #require(board.state?.watch?.runs?.first), key = Silence.key(alarm)
        #expect(key == "Alarm:W-1"); #expect(Silence.can(alarm, on: board.state))
        for (how, says) in zip(Silence.choices, ["1h", "4h", "tomorrow"]) {
            CardWire.silence = #"{"ok":true,"until":"2026-12-24T16:15:00.000Z"}"#
            try await board.silence(key, how)
            #expect(board.state?.silences == [key: "2026-12-24T16:15:00.000Z"], "the reply's own time, before the board's next state")
            #expect(try JSONSerialization.jsonObject(with: try #require(CardWire.sent.last?.body)) as? NSDictionary == ["key": "Alarm:W-1", "for": says])
        }
        CardWire.silence = #"{"ok":true,"until":null}"#
        try await board.silence(key, .off)
        #expect(board.state?.silences == [:]); #expect(CardWire.paths == Array(repeating: "/api/silence", count: 4))
        #expect(board.state?.watch?.runs?.count == 1, "the alarm stays")
    }
    @Test func aRefusedSilenceSaysTheBoardsWords() async throws {
        let board = try await live()
        CardWire.silence = #"{"ok":false,"error":"can't save it: the disk is full"}"#
        await #expect(throws: BoardError.refused("can't save it: the disk is full")) { try await board.silence("Alarm:W-1", .hour) }
        #expect(board.state?.silences == [:])
    }
    @Test func onlyAnAlarmOnABoardThatCanIsSilenced() async throws {
        var alarm = try #require(try await live().state?.watch?.runs?.first), old = SampleSource.state
        old.silences = nil
        #expect(Silence.can(alarm, on: SampleSource.state)); #expect(!Silence.can(alarm, on: old)); #expect(!Silence.can(alarm, on: nil))
        alarm.auto = "pm-guard"
        #expect(!Silence.can(alarm, on: SampleSource.state))
    }
    /// The words of board/src/ly1/SilenceActions.tsx and core/board/silence.mjs.
    @Test func aSilenceSaysUntilWhen() {
        var here = Calendar(identifier: .gregorian); here.timeZone = TimeZone(identifier: "Europe/London")!
        let now = When.date("2026-12-24T14:40:00Z")!
        #expect(Silence.word("2026-12-24T16:15:00.000Z", now: now, in: here) == "16:15")
        #expect(Silence.word("2026-12-25T08:00:00.000Z", now: now, in: here) == "tomorrow 08:00")
        #expect(Silence.choices.map(\.label) == ["Silence 1 hour", "Silence 4 hours", "Silence until tomorrow"]); #expect(Silence.off.label == "Unsilence")
    }
    @Test func theSampleKeepsASilence() async throws {
        let board = sample()
        try await board.silence("Alarm:W-1", .hour)
        #expect(board.state?.silences?["Alarm:W-1"].flatMap(When.date) == board.now + 3600)
        try await board.silence("Alarm:W-1", .off)
        #expect(board.state?.silences == [:])
    }

    // MARK: closing or opening while a press is held

    @Test func closingSendsItAtOnce() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        try await #require(desk.finish(board), "there is something to wait for").value
        #expect(CardWire.paths.count { $0 == "/api/action" } == 1); #expect(desk.held == nil); #expect(desk.word == nil)
    }
    @Test func openingItsCardDropsIt() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        #expect(desk.takeBack("D-15", in: board.project) == nil)
        #expect(desk.takeBack("D-14", in: board.project) == "Merge")
        #expect(!CardWire.paths.contains("/api/action")); #expect(desk.held == nil); #expect(desk.word == nil)
    }
    /// The stack waits for this before it opens the sheet with the reason.
    @Test func closingSaysWhenItDidNotGo() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        CardWire.broken = true
        await desk.finish(board)?.value
        #expect(desk.word?.item == "D-14"); #expect(desk.word?.text.contains("didn’t go") == true)
        #expect(desk.finish(board) == nil, "nothing is left to send")
    }

    // MARK: a press on its way when For you closes or the project changes

    /// A press past its five seconds, that the board will refuse.
    private func inFlight(_ desk: Desk, _ board: Board) async throws {
        let merge = try item("D-14", board)
        desk.hold = .milliseconds(20); CardWire.slowAction = 0.3; CardWire.broken = true
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        while !CardWire.paths.contains("/api/action") { try await Task.sleep(for: .milliseconds(5)) }
        #expect(desk.held == nil); #expect(desk.going.count == 1)
    }
    @Test func closingWhileItIsOnItsWayWaitsAndSaysItDidNotGo() async throws {
        let board = try await live(), desk = Desk()
        try await inFlight(desk, board)
        try await #require(desk.finish(board), "it is waited for, with time in the background").value
        #expect(desk.going.isEmpty); #expect(CardWire.paths.count { $0 == "/api/action" } == 1)
        #expect(desk.failure(in: board)?.item == "D-14", "the sheet opens there")
        #expect(desk.line(in: board)?.said(in: "Trailhead") == "“Merge” on D-14 didn’t go: The board is restarting. Answer again here.")
        desk.seen(in: "Trailhead")
        #expect(desk.failure(in: board) == nil, "and only once")
    }
    @Test func aFailureAfterAProjectSwitchNamesItsItemAndItsProject() async throws {
        let board = try await live(), desk = Desk()
        try await inFlight(desk, board)
        board.open("Ridge"); defer { board.stop() }
        await desk.finish(board)?.value
        #expect(desk.failure(in: board) == nil, "Ridge has no such item to open")
        #expect(desk.line(in: board)?.said(in: board.project) == "In Trailhead: “Merge” on D-14 didn’t go: The board is restarting. Answer again there.")
        desk.seen(in: "Ridge")
        #expect(desk.line(in: board) != nil, "it stays until it is put away")
    }

    // MARK: a study that is being made, or was made (T1111)

    /// Q16's chat as the board sends it with what a discovery worker makes there.
    private static func studied(_ state: String, kind: String = "research", since: Bool = true, at: String = "2026-12-24T14:20:00.000Z", round: Int = 1) -> String {
        CardWire.board().replacing(#"{"id":"Q16","#, with: #"{"id":"Q16",\#(since ? #""studySince":true,"# : "")"work":[{"id":"DW-1","kind":"\#(kind)","title":"Two people, one hike","name":"two-people","round":\#(round),"state":"\#(state)","at":"\#(at)"}],"#)
    }
    private static let making = "That study is being made already", made = "This chat already made “Two people, one hike”: write a new message in the chat to make another"
    /// Make a study pressed on Q16's card just as one was started, and refused.
    private func refused(_ words: String, _ after: String, _ desk: Desk, _ board: Board, _ press: Press = .make(.study, from: "Q16", option: nil)) async throws {
        let q = try item("Q16", board)
        CardWire.refusal = (words, after)
        await desk.press(press, item: q.id, label: "Make a study", on: board)
        await desk.finish(board)?.value
        CardWire.refusal = nil
    }

    @Test func makeAStudyIsOfferedUntilOneIsMadeAndAgainOnceTheDesignerWrites() async throws {
        let board = try await live()
        func offered(_ state: String) async throws -> Bool? { CardWire.state = state; return try await board.answers?.state(project: "Trailhead").questions?.first { $0.id == "Q16" }?.offersStudy }
        #expect(try await offered(CardWire.board()) == true, "none was made, or the board is too old to say")
        for state in ["waiting", "running", "done"] { #expect(try await offered(Self.studied(state)) == false) }
        #expect(try await offered(Self.studied("done", since: false)) == true, "the designer has written since")
        #expect(try await offered(Self.studied("stopped", since: false)) == true)
    }
    @Test(arguments: [("waiting", "research", "A study"), ("running", "research", "A study"), ("running", "prototype", "A prototype")])
    func aRefusedStudyThatIsBeingMadeSaysItWillArrive(_ state: String, _ kind: String, _ what: String) async throws {
        let board = try await live(), desk = Desk()
        try await refused(Self.making, Self.studied(state, kind: kind), desk, board)
        let word = try #require(desk.line(in: board))
        #expect(word.said(in: "Trailhead") == "\(what) is already being made from Q16. It will arrive in that chat.")
        #expect(word.said(in: "Ridge") == "In Trailhead: \(what) is already being made from Q16. It will arrive in that chat.")
        #expect(word.calm); #expect(desk.failure(in: board) == nil, "nothing waits: For you doesn't open at it")
        #expect(board.state?.questions?.first { $0.id == "Q16" }?.offersStudy == false, "and the button has gone")
    }
    @Test func aRefusedStudyIsSaidFromAnotherProject() async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board)
        CardWire.refusal = (Self.making, Self.studied("running"))
        await desk.press(.make(.study, from: "Q16", option: nil), item: q.id, label: "Make a study", on: board)
        board.open("Ridge"); defer { board.stop(); CardWire.refusal = nil }
        await desk.finish(board)?.value
        #expect(desk.line(in: board)?.said(in: board.project) == "In Trailhead: A study is already being made from Q16. It will arrive in that chat.")
    }
    @Test func aRefusedStudyThatWasMadeKeepsTheBoardsWords() async throws {
        let board = try await live(), desk = Desk()
        try await refused(Self.made, Self.studied("done"), desk, board)
        let word = try #require(desk.line(in: board)), line = "“Make a study” on Q16 didn’t go: \(Self.made)."
        #expect(word.said(in: "Trailhead") == line); #expect(word.said(in: "Ridge") == "In Trailhead: " + line)
        #expect(!word.calm); #expect(desk.failure(in: board)?.item == "answer-Q16", "For you opens at it, where a message can be written")
    }
    /// The sheet's own press, which goes at once.
    @Test func theSheetSaysTheSameOfARefusedStudy() async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board), press = Press.make(.study, from: "Q16", option: nil)
        defer { CardWire.refusal = nil }
        CardWire.refusal = (Self.making, Self.studied("running"))
        #expect(await desk.now(press, item: q.id, label: "Make a study", on: board) == false)
        #expect(desk.word?.said(in: "Trailhead") == "A study is already being made from Q16. It will arrive in that chat."); #expect(desk.word?.calm == true)
        CardWire.refusal = (Self.made, Self.studied("done"))
        #expect(await desk.now(press, item: q.id, label: "Make a study", on: board) == false)
        #expect(desk.word?.said(in: "Trailhead") == "“Make a study” didn’t go: \(Self.made)."); #expect(desk.word?.calm == false)
    }
    @Test func everyOtherPressThatDidNotGoIsAnsweredAgain() async throws {
        let board = try await live()
        func said(_ words: String, _ after: String, _ press: Press) async throws -> String? { let desk = Desk(); try await refused(words, after, desk, board, press); return desk.line(in: board)?.said(in: "Trailhead") }
        let study = Press.make(.study, from: "Q16", option: nil)
        #expect(try await said("Q16 is archived: unarchive it first", CardWire.board(), study) == "“Make a study” on Q16 didn’t go: Q16 is archived: unarchive it first. Answer again here.")
        #expect(try await said(Self.making, Self.studied("stopped", since: false), study) == "“Make a study” on Q16 didn’t go: That study is being made already. Answer again here.", "it stopped with nothing to show: another can be made")
        #expect(try await said("No", Self.studied("running"), .make(.study, from: "Q16", option: "Study: Compare ways")) == "“Make a study” on Q16 didn’t go: No. Answer again here.", "an option asks for its own study")
        #expect(try await said("No", Self.studied("running"), .make(.task, from: "Q16", option: nil)) == "“Make a study” on Q16 didn’t go: No. Answer again here.")
        // it never reached the board, which makes one meanwhile
        CardWire.state = Self.studied("running")
        let desk = Desk(), q = try item("Q16", board)
        desk.fails = .noAnswer
        await desk.press(study, item: q.id, label: "Make a study", on: board); await desk.finish(board)?.value
        #expect(desk.line(in: board)?.said(in: "Trailhead") == "“Make a study” on Q16 didn’t go: the board didn’t answer, so look whether it has it. Answer again here.")
    }
    /// A round of an older study, and one from before the designer's last message, aren't what the board refused for.
    @Test func onlyAFirstRoundSinceTheLastMessageIsTheOneBeingMade() async throws {
        let board = try await live(), desk = Desk()
        for after in [Self.studied("running", round: 2), Self.studied("running", at: "2026-12-24T14:00:00.000Z")] {
            try await refused(Self.made, after, desk, board)
            #expect(desk.word?.calm == false)
        }
    }

    /// Make a study pressed on the web takes the answer out of For you: the line is still said, and nothing opens.
    private static func gone(_ state: String) -> String { studied(state).replacing(#""work":[{"id":"DW-1""#, with: #""read":"2026-12-24T14:21:00.000Z","work":[{"id":"DW-1""#) }
    @Test(arguments: [false, true]) func aStudyAskedForElsewhereIsSaidThoughItsItemHasLeft(_ sheet: Bool) async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board), press = Press.make(.study, from: "Q16", option: nil)
        for (words, state, says) in [(Self.making, "running", "A study is already being made from Q16. It will arrive in that chat."), (Self.made, "done", "“Make a study”\(sheet ? "" : " on Q16") didn’t go: \(Self.made).")] {
            board.take(try #require(try JSONDecoder().decode(BoardState.self, from: Data(CardWire.board().utf8))), "Trailhead"); CardWire.state = CardWire.board()
            if sheet { CardWire.refusal = (words, Self.gone(state)); _ = await desk.now(press, item: q.id, label: "Make a study", on: board); CardWire.refusal = nil }
            else { try await refused(words, Self.gone(state), desk, board) }
            #expect(!desk.cards(board).contains { $0.code == "Q16" })
            desk.settle(board)
            #expect(desk.word?.said(in: "Trailhead") == says); #expect(desk.failure(in: board) == nil)
        }
    }
    /// Its item left while the press could still be undone: nothing is sent, and the line says why.
    @Test func aHeldStudyThatWasAskedForElsewhereSaysItWillArrive() async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board)
        await desk.press(.make(.study, from: "Q16", option: nil), item: q.id, label: "Make a study", on: board)
        CardWire.state = Self.gone("running")
        await desk.sendNow(board); desk.settle(board)
        #expect(!CardWire.paths.contains("/api/action"))
        #expect(desk.word?.said(in: "Trailhead") == "A study is already being made from Q16. It will arrive in that chat."); #expect(desk.word?.calm == true)
    }
    /// Two were asked for: the board refuses for the last, so its words stay though the first is still being made.
    @Test func theLastStudyAskedForIsTheOneRefusedFor() async throws {
        let board = try await live(), desk = Desk()
        let two = Self.studied("done").replacing(#""work":["#, with: #""work":[{"id":"DW-0","kind":"research","title":"First","name":"first","round":1,"state":"running","at":"2026-12-24T14:19:00.000Z"},"#)
        try await refused(Self.made, two, desk, board)
        #expect(desk.word?.said(in: "Trailhead") == "“Make a study” on Q16 didn’t go: \(Self.made)."); #expect(desk.word?.calm == false)
    }
    @Test func aStudyRefusedAsItsChatIsArchivedSaysSo() async throws {
        let board = try await live(), desk = Desk(), why = "Q16 is archived: unarchive it first"
        try await refused(why, Self.studied("running").replacing(#""studySince":true"#, with: #""archived":"2026-12-24T14:21:00.000Z","studySince":true"#), desk, board)
        #expect(desk.word?.text == "“Make a study” on Q16 didn’t go: \(why)."); #expect(desk.word?.calm == false)
    }
    /// The state read again comes late: what was said since stays.
    @Test func aNewerLineIsNotReplacedByALateOne() async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board)
        CardWire.refusal = (Self.making, Self.studied("running")); CardWire.slowState = 0.4; defer { CardWire.refusal = nil; CardWire.slowState = 0 }
        let asked = Task { await desk.now(.make(.study, from: "Q16", option: nil), item: q.id, label: "Make a study", on: board) }
        await until { CardWire.paths == ["/api/action", "/api/state"] }
        desk.word = .init(item: "D-14", text: "Newer", project: "Trailhead")
        _ = await asked.value
        #expect(desk.word?.text == "Newer")
    }

    // MARK: what is said, and when it goes

    @Test func aLineGoesOnceItsItemIsAnswered() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        CardWire.broken = true; await desk.finish(board)?.value
        #expect(desk.line(in: board)?.text == "“Merge” on D-14 didn’t go: The board is restarting.")
        desk.settle(board)
        #expect(desk.word != nil, "it still waits")
        var fresh = try #require(board.state)
        fresh.answers["D-14"] = "Merge"; board.take(fresh, board.project); desk.settle(board)
        #expect(desk.word == nil); #expect(!desk.isDone(board), "others wait")
        fresh.answers["D-15"] = "Yes"; fresh.questions = []; fresh.watch = nil; board.take(fresh, board.project)
        #expect(desk.isDone(board), "none are left: the stack closes")
    }
    @Test func theCountdownIsFiveToOne() {
        let from = Date(timeIntervalSinceReferenceDate: 800_000_000.3), held = Desk.Held(item: "D-14", label: "Merge", press: .mark(.dismiss, "x"), project: "Trailhead", from: from, at: from + 5)
        #expect((0...6).map { held.left(at: from + Double($0)) } == [5, 4, 3, 2, 1, 1, 1])
    }
    /// The sheet opened and closed (T1048): the answer is no longer new, and its card keeps its place.
    @Test func anAnswerReadInTheSheetStaysInTheStack() async throws {
        let board = try await live(), desk = Desk(), before = desk.cards(board).map(\.code)
        #expect(before.contains("Q16"))
        let on = try #require(board.state?.questions?.first { $0.id == "Q16" }).last.on
        CardWire.sent = []; desk.read(["Q16": on], on: board)
        #expect(desk.cards(board).map(\.code) == before)
        for _ in 0..<200 where CardWire.sent.isEmpty { try await Task.sleep(for: .milliseconds(5)) }
        #expect(CardWire.sent.count == 1)
        #expect(desk.cards(board).map(\.code) == before)
        var s = try #require(board.state)
        let i = try #require(s.questions?.firstIndex { $0.id == "Q16" })
        s.questions?[i].opened = "2099-01-01T00:00:00.000Z"; board.take(s, board.project)
        CardWire.sent = []; desk.read(["Q16": on], on: board); try await Task.sleep(for: .milliseconds(50))
        #expect(CardWire.sent.isEmpty, "opened already: nothing to say")
        #expect(desk.cards(board).map(\.code) == before)
    }
    /// Opened, replied to, and answered again with the sheet still open on another card (T1048): the new answer wasn't opened.
    @Test func anAnswerThatCameWhileTheSheetWasOpenStaysNew() async throws {
        let board = try await live(), desk = Desk()
        CardWire.sent = []; desk.read(["Q16": "Q15"], on: board); try await Task.sleep(for: .milliseconds(50))
        #expect(CardWire.sent.isEmpty)
        #expect(board.state?.questions?.first { $0.id == "Q16" }?.isNew == true)
        #expect(desk.cards(board).map(\.code).contains("Q16"))
    }
    @Test func aPressedAnswerIsNotMarkedReadUnderneath() async throws {
        let board = try await live(), desk = Desk(), q = try item("Q16", board), on = try #require(board.state?.questions?.first { $0.id == "Q16" }).last.on
        await desk.press(.mark(.archive, "Q16"), item: q.id, label: "Archive", on: board)
        CardWire.sent = []; desk.read(["Q16": on], on: board); try await Task.sleep(for: .milliseconds(50))
        #expect(CardWire.sent.isEmpty); #expect(desk.held?.item == q.id)
    }

    // MARK: what opens

    /// The notification's item is the one with a press waiting: the press is taken back, and the sheet opens there.
    @Test func openingTheItemWhosePressIsHeldTakesItBack() async throws {
        let board = try await live(), desk = Desk(), merge = try item("D-14", board)
        await desk.press(try #require(desk.press(onCard: merge.choices[0], of: merge, on: board)), item: merge.id, label: "Merge", on: board)
        #expect(!desk.open("D-15", on: board)); #expect(desk.held != nil, "another item's press is left alone")
        #expect(desk.open("D-14", on: board))
        #expect(desk.held == nil); #expect(desk.left(board).first?.code == "D-14")
        #expect(desk.word?.text == "“Merge” wasn’t sent. Answer it here."); #expect(!CardWire.paths.contains("/api/action"))
    }

    /// A tapped notification opens the sheet at its item; For you's button opens the stack.
    @Test func aNotificationOpensTheSheetAndNotTheStack() throws {
        let state = SampleSource.state, nav = Nav()
        nav.show("L-T39", in: state, now: .now)
        #expect(nav.sheet == .foryou); #expect(nav.item == state.forYou.first { $0.code == "L-T39" }?.id); #expect(!nav.stack)
    }
    @Test func goingElsewhereClosesTheStack() {
        let nav = Nav()
        nav.stack = true; nav.home()
        #expect(!nav.stack)
    }
}
