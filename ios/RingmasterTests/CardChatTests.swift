import Foundation
import Testing
@testable import Ringmaster

private typealias Brief = BoardState.CardChat
private typealias Line = CardThread.Line
private typealias Event = CardThread.Event

/// The web's own sample of card chats, read from the repo: both sides are tested on the same words.
private struct Fixture: Decodable {
    let briefs: [String: BoardState.CardChat], lines: [String: [CardThread.Line]], history: [String: [CardThread.Event]]
    static let web: Fixture = {
        let repo = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try! JSONDecoder().decode(Fixture.self, from: Data(contentsOf: repo.appending(path: "board/e2e/fixture/card-chats.json")))
    }()
    func thread(_ id: String) -> CardThread { CardThread(lines: lines[id] ?? [], history: history[id] ?? []) }
}
private func said(_ rows: [CardTalk.Row]) -> [CardTalk.Said] { rows.compactMap { if case let .said(s) = $0 { s } else { nil } } }
/// A row in a word: who said it, or what it is.
private func kind(_ row: CardTalk.Row) -> String {
    switch row { case let .said(s): s.who.rawValue; case let .event(_, e): "event:" + e.kind; case let .fold(n): "fold \(n)"; case let .mark(m): "mark " + m; case let .waiting(text, asking): asking ? "asking" : "waiting " + text }
}
private func rows(_ lines: [Line], _ brief: Brief? = nil, _ history: [Event] = [], streamed: String = "") -> [String] { CardTalk.rows(CardThread(lines: lines, history: history), brief, streamed: streamed).map(kind) }

/// test/board-card-chat.test.ts's cases, on the app's own rules (T1077).
struct CardThreadTests {
    private let web = Fixture.web

    @Test func whoSaidWhat() {
        #expect(said(CardTalk.rows(CardThread(lines: web.lines["B3"]!), web.briefs["B3"])).map(\.who) == [.you, .host, .you, .host, .you, .pm])
    }
    @Test func aMessageWaitsForTheHost() {
        #expect(rows(web.lines["T6"]!, web.briefs["T6"]).last == "waiting ")
        #expect(rows(web.lines["T6"]!, web.briefs["T6"], streamed: "B5 is on its last").last == "waiting B5 is on its last")
        #expect(!rows(web.lines["B3"]!, web.briefs["B3"], streamed: "old words").contains { $0.hasPrefix("waiting") })
    }
    @Test func theHostAsksThePM() {
        #expect(rows([Line(at: "1", from: "you", text: "a")], Brief(waiting: true, asking: true), streamed: "Ask the PM: is it") == ["You", "asking"])
    }
    @Test func aNoteAfterTheMessageKeepsTheHostsTurn() {
        let l = [Line(at: "1", from: "you", text: "a"), Line(at: "2", from: "note", text: "n", status: "held")]
        #expect(rows(l, Brief(waiting: true)) == ["You", "You", "waiting "]); #expect(rows(l, Brief(waiting: false)) == ["You", "You"])
    }
    @Test func thePMsWordsKeepItToo() {
        let l = [Line(at: "1", from: "you", text: "where is it?"), Line(at: "2", from: "pm", text: "I'll look too")]
        #expect(rows(l, Brief(waiting: true), streamed: "It is on step 2") == ["You", "PM", "waiting It is on step 2"])
        #expect(rows(l).last == "waiting ") // no brief yet: the lines say it
    }
    @Test func aFailedAnswerSaysSo() {
        #expect(said(CardTalk.rows(CardThread(lines: [Line(at: "1", from: "you", text: "a"), Line(at: "2", from: "host", text: "", failed: true)]), nil)).last?.text == "The host couldn’t answer this time. Send it again.")
    }
    @Test func whatHappenedIsInItByTime() {
        let all = CardTalk.rows(web.thread("B3"), web.briefs["B3"])
        #expect(said(all).first?.text == "The settings page, grouped and searchable"); #expect(kind(all[0]) == "You")
        #expect(all.map(kind).filter { $0.hasPrefix("event") } == ["taken", "started", "question", "answer", "asked"].map { "event:" + $0 })
        #expect(all.map(kind).dropFirst().prefix(5).allSatisfy { $0.hasPrefix("event") }); #expect(kind(all.last!) == "PM")
        #expect(Set(all.map(\.id)).count == all.count)
    }
    @Test func whatHasNoTimeYetIsLast() {
        let l = [Line(at: "2026-12-05T10:00:00.000Z", from: "you", text: "a"), Line(at: "2026-12-05T10:01:00.000Z", from: "host", text: "b")]
        #expect(rows(l, nil, [Event(at: "2026-12-05T09:00:00.000Z", kind: "taken", text: ""), Event(at: "", kind: "asked", text: "Cream?")]) == ["event:taken", "You", "Host", "event:asked"])
    }
    @Test func theOldNumbersLinesAreOnlyShown() {
        let old = [Line(at: "1", from: "you", text: "a", was: "T9"), Line(at: "2", from: "host", text: "b", draft: "do x", was: "T9")]
        #expect(rows(old) == ["You", "Host"]); #expect(CardTalk.draft(old) == nil); #expect(rows([old[0]]) == ["You"])
        #expect(CardTalk.draft(old + [Line(at: "3", from: "host", text: "c", draft: "do y")])?.text == "do y")
    }
    @Test func theConversationItCameFromFolds() {
        #expect(CardTalk.rows(web.thread("T4"), web.briefs["T4"]).map(kind) == ["You", "mark From the conversation Q12", "You", "PM", "fold 2", "mark This card", "You", "Host", "You", "Host"])
        #expect(CardTalk.rows(web.thread("T4"), web.briefs["T4"], whole: true).map(kind) == ["You", "mark From the conversation Q12", "You", "PM", "You", "PM", "mark This card", "You", "Host", "You", "Host"])
        // the cut words give way to all of them, three show whole, and nothing after them needs no mark
        let talk = web.history["T4"]!.filter { $0.kind == "talk" }
        #expect(said(CardTalk.rows(web.thread("T4"), nil))[2].text == talk[1].full)
        #expect(rows([], nil, Array(talk.prefix(3))) == ["mark From the conversation Q12", "You", "PM", "You"])
    }
    @Test func aNoteSaysWhereItWent() {
        func went(_ status: String?, _ member: String? = nil, scope: Bool? = nil) -> String { CardTalk.went(Line(from: "note", scope: scope, status: status, member: member)) }
        #expect(went("sent", "eng1") == "Note to eng1 · Sent"); #expect(went("held", "eng3") == "Note to eng3 · Held for its next round")
        #expect(went("pm", "eng7") == "Note to eng7 · Sent to the PM"); #expect(went("card", scope: true) == "Note · On the card · Changes the brief"); #expect(went(nil) == "Note")
    }
}

struct CardDraftTests {
    private let web = Fixture.web

    @Test func openOnlyWhileItIsTheNewest() {
        #expect(CardTalk.draft(web.lines["T4"]!)?.scope == true); #expect(CardTalk.draft(web.lines["T4"]!)?.text.contains("filter by release") == true)
        #expect(CardTalk.draft(web.lines["B6"]!)?.scope == false); #expect(CardTalk.draft(web.lines["B3"]!) == nil); #expect(CardTalk.draft([]) == nil)
        #expect(CardTalk.draft([Line(at: "1", from: "you", text: "a"), Line(at: "2", from: "host", text: "b", draft: "do x"), Line(at: "3", from: "pm", text: "seen")])?.text == "do x")
        #expect(CardTalk.draft([Line(at: "2", from: "host", text: "b", draft: " \n")]) == nil)
    }
    @Test func theButtonByWhoBuildsIt() {
        func says(_ b: Brief?) -> [String?] { let b = CardTalk.button(b); return [b.send, b.says] }
        #expect(says(Brief(state: "working")) == ["Send note", nil]); #expect(says(nil) == ["Add to card", nil]); #expect(says(Brief(state: "none")) == ["Add to card", nil])
        for state in ["idle", "exited"] { #expect(says(Brief(state: state)) == ["Send note", "Waits for its next round"]) }
        #expect(says(Brief(state: "idle", reviewing: true)) == ["Send note", "Goes to the PM: its review is running"])
        #expect([Brief(member: "eng1", state: "working"), Brief(state: "none"), Brief(state: "working")].map(CardTalk.label) == ["Note for eng1", "Note for the card", "Note for the builder"])
    }
    @Test func whatTheBoardsPageCanDoForItsMember() {
        func stop(_ state: String, _ on: Bool = true) -> Bool { CardTalk.canStop(Brief(member: "eng1", state: state, onCard: on)) }
        #expect(stop("working") && stop("idle") && !stop("working", false) && !stop("exited") && !CardTalk.canStop(Brief(state: "none")) && !CardTalk.canStop(nil))
        #expect(CardTalk.canWake(web.briefs["B6"]) && !CardTalk.canWake(web.briefs["B8"]) && !CardTalk.canWake(web.briefs["B3"]) && !CardTalk.canWake(nil))
    }
    @Test func theNotesThatWait() {
        #expect(CardTalk.held(web.briefs["B6"]) == "1 note held for eng3’s next round"); #expect(CardTalk.held(Brief(member: "eng3", state: "exited", held: 2)) == "2 notes held for eng3’s next round")
        #expect(CardTalk.held(Brief(member: "eng1", state: "working", held: 2)) == nil && CardTalk.held(web.briefs["B8"]) == nil && CardTalk.held(nil) == nil)
    }
}

/// How a card's chat reaches the phone.
@MainActor struct CardChatDataTests {
    private func board(_ s: BoardState = SampleSource.state) -> Board {
        let b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return b
    }
    @Test func theSamplesChatsAreWhatItsStateSays() async throws {
        let s = SampleSource.state, source = SampleSource()
        #expect(Set(SampleChats.threads.keys) == Set(try #require(s.cardChats).keys))
        for (id, brief) in try #require(s.cardChats) {
            let thread = try await source.cardChat(id, project: s.project.name)
            #expect(brief.n == thread.lines.count, "\(id)"); #expect(brief.lastAt == thread.lines.last?.at, "\(id)"); #expect((brief.held ?? 0) == thread.lines.filter { $0.status == "held" }.count, "\(id)")
        }
        #expect(try await source.cardChat("T46", project: s.project.name).lines.isEmpty)
    }
    @Test func aBoardFromBeforeSaysItIsOld() {
        #expect(CardThread.tooOld == .refused("The app can’t do that. Open the board’s page instead"))
        #expect(Nav.Sheet("chat:T44") == .chat("T44") && Nav.Sheet("chat") == nil)
    }
    @Test func theStreamedWordsStayUntilTheNextAnswerStarts() {
        let b = board()
        func at(_ n: Int, _ waiting: Bool, _ minute: Int) { var s = SampleSource.state; s.at = "2026-12-24T15:0\(minute):00.000Z"; s.cardChats?["T44"]?.n = n; s.cardChats?["T44"]?.waiting = waiting; b.take(s, s.project.name) }
        at(3, true, 1); b.hear(.message(.cardChatDelta(id: "T44", text: "It is")), b.project); b.hear(.message(.cardChatDelta(id: "T44", text: "It is on step 2")), b.project)
        #expect(b.streams["T44"] == "It is on step 2")
        at(3, true, 2); #expect(b.streams["T44"] == "It is on step 2")
        at(4, false, 3); #expect(b.streams["T44"] == "It is on step 2") // its line may not have been read yet
        at(5, true, 4); #expect(b.streams["T44"] == nil)
    }
}

/// A made-up board that loses its answer, or has the chat move on, when it is told to.
private actor Slippery: AnswerSource {
    var thread: CardThread, sent: [Press] = [], lose = false, takes = true, refuse: String?, other: CardThread.Line?
    init(_ lines: [CardThread.Line]) { thread = CardThread(lines: lines) }
    func set(lose: Bool, takes: Bool = true) { self.lose = lose; self.takes = takes }
    func refuse(_ words: String?) { refuse = words }
    /// Said by someone else just as the next press comes.
    func meanwhile(_ line: CardThread.Line) { other = line }
    func add(_ line: CardThread.Line) { thread.lines.append(line) }
    func cardChat(_: String, project _: String) async throws -> CardThread { thread }
    func press(_ press: Press, signed _: Signed?, project _: String) async throws -> BoardState {
        if let refuse { throw BoardError.refused(refuse) }
        sent.append(press)
        if let other { add(other); self.other = nil }
        if takes { switch press { case let .cardChat(_, text): add(.init(at: "9", from: "you", text: text)); case let .cardNote(_, text, _): add(.init(at: "9", from: "note", text: text, status: "sent")); default: break } }
        if lose { throw BoardError.noAnswer }
        return SampleSource.state
    }
    func touch(_: Press, project _: String) async throws -> Touch { Touch(touch: false) }
    func dropAsk(_: String, study _: String?, project _: String) async throws -> DropAsk { throw BoardError.noAnswer }
    func upload(_: Data, type _: String, project _: String) async throws -> String { "" }
    func reports(project _: String) async throws -> [FeedbackReport] { [] }
    func quote(_: String, project _: String) async throws -> FeedbackQuote { throw BoardError.noAnswer }
    func hello() async throws -> Hello { Hello(computer: "studio", projects: []) }
    func usage() async throws -> Usage { throw BoardError.noAnswer }
    func flow(project _: String, ids _: [String]) async throws -> FlowFeed { FlowFeed(cards: [:]) }
    func notes(_: String, project _: String) async throws -> String? { nil }
    func file(_: BoardFile, project _: String) async throws -> Data { Data() }
    func state(project _: String?) async throws -> BoardState { SampleSource.state }
    nonisolated func live(project _: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.finish() } }
    func send(_: BoardAction, project _: String) async throws -> BoardState { SampleSource.state }
}

@MainActor struct CardSendTests {
    private let asked = [Line(at: "1", from: "you", text: "a"), Line(at: "2", from: "host", text: "b", draft: "do x", scope: true)]
    private func open(_ lines: [Line]) -> (Slippery, Board, Nav) {
        let source = Slippery(lines), s = SampleSource.state
        let b = Board(source: source, hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return (source, b, Nav())
    }
    private func write(_ words: String, _ b: Board, _ nav: Nav) -> (Draft, CardSend.Key) { let key = CardSend.key("T44", in: b.project), d = CardSend.draft(key, nav.desk); d.text = words; return (d, key) }

    @Test func theBoardGetsWhatTheWebSends() throws {
        func json(_ p: Press) throws -> NSDictionary? { try JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as? NSDictionary }
        #expect(try json(.cardChat("T44", text: "Is it done?")) == ["kind": "card-chat", "id": "T44", "text": "Is it done?"])
        #expect(try json(.cardNote("T44", text: "do x", scope: true)) == ["kind": "card-note", "id": "T44", "text": "do x", "scope": true])
        for p in [Press.cardChat("T44", text: "a"), .cardNote("T44", text: "a", scope: false)] { #expect(!p.needsSocket && !p.mayNeedKey) }
    }
    @Test func aMessageLeavesTheBoxOnceTheBoardHasIt() async {
        let (source, b, nav) = open(asked), (d, key) = write(" Is it done? ", b, nav)
        await CardSend.message("T44", after: CardThread(lines: asked), on: b, nav)
        #expect(d.isEmpty && nav.talk.notes[key] == nil && nav.talk.sending.isEmpty); #expect(await source.sent == [.cardChat("T44", text: "Is it done?")])
    }
    @Test func oneThatFailedIsStillInTheBox() async {
        let (source, b, nav) = open(asked), (d, key) = write("Is it done?", b, nav)
        await source.refuse("The host is still on your last message")
        await CardSend.message("T44", after: CardThread(lines: asked), on: b, nav)
        #expect(d.text == "Is it done?"); #expect(nav.talk.notes[key] == "That wasn’t sent: The host is still on your last message. Your words are still here.")
        await source.refuse(nil); await source.set(lose: true, takes: false)
        await CardSend.message("T44", after: CardThread(lines: asked), on: b, nav)
        #expect(d.text == "Is it done?"); #expect(nav.talk.notes[key] == CardSend.unsure)
    }
    @Test func aLostReplyIsLookedForOnTheThread() async {
        let (source, b, nav) = open(asked), (d, key) = write("a", b, nav) // the same words as an older message
        await source.set(lose: true)
        await CardSend.message("T44", after: CardThread(lines: asked), on: b, nav)
        #expect(d.isEmpty && nav.talk.notes[key] == nil)
    }
    @Test func aNoteGoesOnce() async throws {
        let (source, b, nav) = open(asked), its = try #require(CardTalk.draft(asked)), key = CardSend.key("T44", its, in: b.project)
        CardSend.draft(key, nav.desk).text = "do x, today"
        async let first = CardSend.note(its, "T44", on: b, nav), second = CardSend.note(its, "T44", on: b, nav)
        let both = await [first, second]
        #expect(both.contains(true)); #expect(await source.sent == [.cardNote("T44", text: "do x, today", scope: true)])
        #expect(await CardSend.note(its, "T44", on: b, nav)); #expect(await source.sent.count == 1) // the thread has it now
    }
    @Test func aNoteSentOnTheBoardIsNotSentHere() async throws {
        let (source, b, nav) = open(asked), its = try #require(CardTalk.draft(asked)), key = CardSend.key("T44", its, in: b.project)
        CardSend.draft(key, nav.desk).text = "do x"; await source.add(.init(at: "3", from: "note", text: "do x", status: "sent"))
        #expect(await CardSend.note(its, "T44", on: b, nav)); #expect(await source.sent.isEmpty)
        #expect(nav.talk.notes[CardSend.key("T44", in: b.project)]?.hasPrefix("The chat moved on") == true)
    }
    @Test func aNoteWithALostReplyIsLookedFor() async throws {
        let its = try #require(CardTalk.draft(asked))
        for takes in [true, false] {
            let (source, b, nav) = open(asked), key = CardSend.key("T44", its, in: b.project)
            CardSend.draft(key, nav.desk).text = "do x"; await source.set(lose: true, takes: takes)
            #expect(await CardSend.note(its, "T44", on: b, nav) == takes); #expect((nav.talk.notes[key] == CardSend.unsure) == !takes)
        }
    }
    @Test func aNoteThatDidNotGoIsNeverTakenForSent() async throws {
        let (source, b, nav) = open(asked), its = try #require(CardTalk.draft(asked)), key = CardSend.key("T44", its, in: b.project)
        CardSend.draft(key, nav.desk).text = "do x"; await source.set(lose: true, takes: false); await source.meanwhile(.init(at: "3", from: "you", text: "and y?"))
        #expect(await CardSend.note(its, "T44", on: b, nav)); #expect(nav.talk.notes[CardSend.key("T44", in: b.project)] == CardSend.lost)
    }
    @Test func whatWasSaidOfTheWordsStaysWithThem() async {
        let (source, b, nav) = open(asked), (d, key) = write("Is it done?", b, nav)
        await source.set(lose: true, takes: false); await CardSend.message("T44", after: CardThread(lines: asked), on: b, nav)
        CardSend.left(key, nav); #expect(nav.talk.notes[key] == CardSend.unsure)
        d.text = ""; CardSend.left(key, nav); #expect(nav.talk.notes[key] == nil)
    }
    @Test func theSamplesNoteSaysWhereItWent() async throws {
        let s = SampleSource.state, source = SampleSource()
        for (id, goes) in [("T42", "sent"), ("T39", "held"), ("T47", "card")] {
            let now = try await source.press(.cardNote(id, text: "do x", scope: false), signed: nil, project: s.project.name)
            #expect(try await source.cardChat(id, project: s.project.name).lines.last?.status == goes, "\(id)"); #expect(now.cardChats?[id]?.held == (id == "T39" ? 2 : 0))
        }
    }
}
