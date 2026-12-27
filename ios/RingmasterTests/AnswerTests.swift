import Foundation
import Testing
import UIKit
import UniformTypeIdentifiers
@testable import Ringmaster

/// The board, as a server that keeps what it was sent. Nothing leaves the test: every request ends here.
private final class Wire: URLProtocol, @unchecked Sendable {
    struct Sent { var path: String; var query: String; var headers: [String: String]; var body: Data }
    nonisolated(unsafe) static var sent: [Sent] = []
    /// What each path answers; a path that isn't here times out.
    nonisolated(unsafe) static var replies: [String: (Int, String)] = [:]
    static let state = #"{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z"}"#
    static func start(touch: (Int, String)?, action: (Int, String) = (200, #"{"ok":true,"state":\#(state)}"#)) { sent = []; slow = 0; picture = nil; replies = ["/api/touch": touch, "/api/action": action, "/api/state": (200, state)].compactMapValues { $0 } }
    static var paths: [String] { sent.map(\.path) }
    /// How long `/api/action` takes, so that two can be on their way at once.
    nonisolated(unsafe) static var slow = 0.0
    /// The bytes for a path that isn't in `replies`: a picture's.
    nonisolated(unsafe) static var picture: Data?
    /// A board with two decides on it.
    static let waiting = state.replacing(#""decide":[]"#, with: #""decide":[{"id":"D-12","q":"How long?"},{"id":"D-13","q":"Which map?"}]"#)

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
        Self.sent.append(Sent(path: path, query: request.url!.query() ?? "", headers: request.allHTTPHeaderFields ?? [:], body: body))
        if let picture = Self.picture, !Self.replies.keys.contains(path) { answer(200, picture); return }
        guard let (status, reply) = Self.replies[path] else { client?.urlProtocol(self, didFailWithError: URLError(.timedOut)); return }
        if path == "/api/action", Self.slow > 0 { DispatchQueue.global().asyncAfter(deadline: .now() + Self.slow) { self.answer(status, reply) } } else { answer(status, reply) }
    }
    private func answer(_ status: Int, _ reply: String) { answer(status, Data(reply.utf8)) }
    private func answer(_ status: Int, _ reply: Data) {
        guard !stopped else { return }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: reply)
        client?.urlProtocolDidFinishLoading(self)
    }
    private var stopped = false
    override func stopLoading() { stopped = true }
}
private struct Known: SignIn {
    func authorize(_: inout URLRequest) async throws {}
    func pair(code _: String, at _: BoardAddress) async throws {}
}
private extension LiveSource { func hears(_ key: String?) { keys["Trailhead"] = key } }

private func same(_ a: Data, _ json: String) throws -> Bool {
    let x = try JSONSerialization.jsonObject(with: a) as? NSDictionary, y = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? NSDictionary
    return x != nil && x == y
}

/// Each press, and the body board/src sends for it (core/types.d.ts BoardAction).
private let bodies: [(Press, String)] = [
    (.answer(.init(id: "D-12", text: "30 days", rev: "r1")), #"{"kind":"answer","id":"D-12","text":"30 days","rev":"r1"}"#),
    (.answer(.init(id: "D-12", text: "Ask each time: only on data", rev: "r1", images: [".ringmaster/uploads/a.png"])), #"{"kind":"answer","id":"D-12","text":"Ask each time: only on data","rev":"r1","images":[".ringmaster/uploads/a.png"]}"#),
    (.answer(.init(id: "L-T39", text: "Good")), #"{"kind":"answer","id":"L-T39","text":"Good"}"#),
    (.answer(.init(id: "R-7", text: "Done")), #"{"kind":"answer","id":"R-7","text":"Done"}"#),
    (.answers([.init(id: "L-1", text: "Good", rev: "a"), .init(id: "D-1", text: "Merge", rev: "b")]), #"{"kind":"answers","answers":[{"id":"L-1","text":"Good","rev":"a"},{"id":"D-1","text":"Merge","rev":"b"}]}"#),
    (.tray([.init(id: "D-1", text: "Merge", rev: "b")]), #"{"kind":"answers","answers":[{"id":"D-1","text":"Merge","rev":"b"}],"tray":true}"#),
    (.idea(text: "Badges", images: []), #"{"kind":"question","text":"Badges","brainstorm":true}"#),
    (.idea(text: "Badges", images: ["a.png"]), #"{"kind":"question","text":"Badges","images":["a.png"],"brainstorm":true}"#),
    (.task(text: "Fix the map", images: []), #"{"kind":"task","text":"Fix the map"}"#),
    (.task(text: "Fix the map", images: ["a.png"]), #"{"kind":"task","text":"Fix the map","images":["a.png"]}"#),
    (.ask(text: "Why three?", images: ["a.png"]), #"{"kind":"question","text":"Why three?","images":["a.png"]}"#),
    (.reply(to: "Q14", text: "", images: ["a.png"]), #"{"kind":"question","text":"","images":["a.png"],"followUp":"Q14"}"#),
    (.reply(to: "Q14", text: "b. It ends at midnight", images: []), #"{"kind":"question","text":"b. It ends at midnight","followUp":"Q14"}"#),
    (.make(.idea, from: "Q16", option: nil), #"{"kind":"question","makeIdea":"Q16"}"#),
    (.make(.task, from: "Q16", option: "Task: Warn first"), #"{"kind":"question","makeTask":"Q16","option":"Task: Warn first"}"#),
    (.make(.study, from: "Q16", option: nil), #"{"kind":"question","makeStudy":"Q16"}"#),
    (.mark(.read, "Q14"), #"{"kind":"question-read","id":"Q14"}"#),
    (.mark(.archive, "Q16"), #"{"kind":"question-archive","id":"Q16"}"#),
    (.mark(.unarchive, "Q16"), #"{"kind":"question-unarchive","id":"Q16"}"#),
    (.mark(.putAway, "Q16"), #"{"kind":"question-dismiss","id":"Q16"}"#),
    (.mark(.dismiss, "W-1"), #"{"kind":"dismiss","id":"W-1"}"#),
    (.mark(.start, "T31"), #"{"kind":"start","id":"T31"}"#),
    (.mark(.drop, "T31"), #"{"kind":"drop","id":"T31"}"#),
    (.pickUp("T31", cards: []), #"{"kind":"idea-pickup","id":"T31"}"#),
    (.pickUp("Q14", cards: ["T1", "T2"]), #"{"kind":"idea-pickup","id":"Q14","cards":["T1","T2"]}"#),
    (.talk(note: "T31", text: "Start small", images: []), #"{"kind":"idea-pickup","id":"T31","text":"Start small"}"#),
    (.settle(idea: "Q14", on: "Q17", option: "Park: wait"), #"{"kind":"idea-option","id":"Q14","on":"Q17","option":"Park: wait"}"#),
    (.done("Q11"), #"{"kind":"idea-done","id":"Q11"}"#),
    (.park("Q9"), #"{"kind":"idea-park","id":"Q9","how":"later"}"#),
    (.drop("Q9", study: nil, confirm: "k9"), #"{"kind":"idea-drop","id":"Q9","confirm":"k9"}"#),
    (.drop("Q9", study: "report-fade", confirm: "k9"), #"{"kind":"idea-drop","id":"Q9","study":"report-fade","confirm":"k9"}"#),
    (.verdict(idea: "Q9", on: .look("L-T33"), .approve, text: "", images: []), #"{"kind":"idea-verdict","id":"Q9","look":"L-T33","verdict":"approve"}"#),
    (.verdict(idea: "Q9", on: .study("report-fade"), .refine, text: "Fade slower", images: ["a.png"]), #"{"kind":"idea-verdict","id":"Q9","study":"report-fade","verdict":"refine","text":"Fade slower","images":["a.png"]}"#),
    (.verdict(idea: "study:map-colours", on: .look("L-T40"), .proceed, text: "", images: []), #"{"kind":"idea-verdict","id":"study:map-colours","look":"L-T40","verdict":"proceed"}"#),
    (.change("Q9"), #"{"kind":"idea-change","id":"Q9"}"#),
    (.guide(.queue, idea: "Q9", on: "Q21", digest: "ab12"), #"{"kind":"guide-queue","id":"Q9","on":"Q21","digest":"ab12"}"#),
    (.guide(.discard, idea: "Q9", on: "Q21", digest: "ab12"), #"{"kind":"guide-discard","id":"Q9","on":"Q21","digest":"ab12"}"#),
    (.stop("W-3"), #"{"kind":"discovery-stop","id":"W-3"}"#),
    (.rename("Q9", title: "Trail reports"), #"{"kind":"idea-rename","id":"Q9","title":"Trail reports"}"#),
    (.rename("Q9", title: ""), #"{"kind":"idea-rename","id":"Q9","title":""}"#),
    (.keep("Q9"), #"{"kind":"idea-drop","id":"Q9","keep":true}"#),
    (.report("F-20", act: "card", text: nil), #"{"kind":"feedback","id":"F-20","act":"card"}"#),
    (.report("F-21", act: "words", text: "The map is slow"), #"{"kind":"feedback","id":"F-21","act":"words","text":"The map is slow"}"#),
    (.release(version: "v1.5.0", lines: ["One", "Two"]), #"{"kind":"release-go","version":"v1.5.0","lines":["One","Two"]}"#),
    (.keepAdding(version: "v1.5.0"), #"{"kind":"release-hold","version":"v1.5.0"}"#),
]

@MainActor @Suite(.serialized)
struct AnswerTests {
    private let address = BoardAddress("studio.example.ts.net")!
    private func live(key: String? = "k1") async -> Board {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [Wire.self]
        let source = LiveSource(address: address, signIn: Known(), session: URLSession(configuration: c))
        await source.hears(key)
        return Board(source: source, hello: Hello(computer: "studio", projects: [.init(name: "Trailhead")]), address: address)
    }
    private func sample() -> Board {
        let s = SampleSource.state, b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return b
    }
    private func item(_ code: String, _ board: Board) throws -> ForYouItem { try #require(board.state?.forYou.first { $0.code == code }) }

    // MARK: what is sent

    @Test(arguments: bodies.indices) func eachPressIsTheBodyTheWebSends(_ i: Int) async throws {
        let (press, json) = bodies[i]
        #expect(try same(JSONEncoder().encode(press), json))
        Wire.start(touch: (200, #"{"ok":true,"touch":false}"#))
        #expect(try await live().press(press) == .done)
        #expect(Wire.paths == (press.mayNeedKey ? ["/api/touch", "/api/action"] : ["/api/action"]))
        for sent in Wire.sent { #expect(try same(sent.body, json)); #expect(sent.query == "project=Trailhead"); #expect(sent.headers["Origin"] == nil) }
        #expect(Wire.sent.last?.headers["x-board-key"] == "k1")
    }

    /// What a Drop would delete is only read: nothing is pressed by asking.
    @Test func aDropAsksTheBoardWhatGoes() async throws {
        Wire.start(touch: nil); Wire.replies["/api/idea-drop"] = (200, #"{"ok":true,"id":"Q9","whole":false,"key":"k9","title":"Drop this study?","lines":["This deletes it."],"button":"Drop"}"#)
        let answers = try #require(try await live().answers)
        #expect(try await answers.dropAsk("Q9", study: "report-fade", project: "Trailhead") == DropAsk(key: "k9", title: "Drop this study?", lines: ["This deletes it."], button: "Drop"))
        #expect(Wire.paths == ["/api/idea-drop"] && Wire.sent[0].body.isEmpty)
        #expect(Set(Wire.sent[0].query.split(separator: "&")) == ["project=Trailhead", "id=Q9", "study=report-fade"])
        Wire.replies["/api/idea-drop"] = (409, #"{"ok":false,"error":"Q9 has a task in the works (T1)"}"#)
        await #expect(throws: BoardError.refused("Q9 has a task in the works (T1)")) { try await answers.dropAsk("Q9", study: nil, project: "Trailhead") }
    }

    // MARK: a press that needs the key

    @Test(arguments: [Press.answer(.init(id: "D-12", text: "30 days")), .answers([.init(id: "D-12", text: "30 days")]), .make(.task, from: "D-12", option: "Task: x")])
    func aPressThatNeedsTheKeyIsNeverSent(_ press: Press) async throws {
        Wire.start(touch: (200, #"{"ok":true,"touch":true}"#))
        let out = try await live().press(press, item: "D-12")
        #expect(out == .key(URL(string: "https://studio.example.ts.net/?project=Trailhead&open=D-12")!))
        #expect(Wire.paths == ["/api/touch"], "only the question went")
    }
    @Test(arguments: [(200, "{}"), (200, #"{"ok":true}"#), (500, "no"), (404, #"{"ok":false,"error":"not found"}"#), nil] as [(Int, String)?])
    func aCheckThatDoesNotAnswerSendsNothing(_ touch: (Int, String)?) async {
        Wire.start(touch: touch)
        await #expect(throws: (any Error).self) { try await live().press(.answer(.init(id: "D-12", text: "30 days"))) }
        #expect(!Wire.paths.contains("/api/action"))
    }
    @Test func aPressTheBoardWantsSignedAfterAllIsFinishedOnItsPage() async throws {
        Wire.start(touch: (200, #"{"ok":true,"touch":false}"#), action: (428, #"{"ok":false,"error":"This needs your key.","touch":true}"#))
        let out = try await live().press(.answer(.init(id: "D-12", text: "30 days")), item: "D-12")
        #expect(out == .key(URL(string: "https://studio.example.ts.net/?project=Trailhead&open=D-12")!))
        #expect(Wire.paths.count { $0 == "/api/action" } == 1)
    }
    @Test(arguments: [Press.answer(.init(id: "D-12", text: "30 days")), .done("Q11"), .park("Q9"), .mark(.start, "T-1")])
    func aPressWithoutTheSocketsKeyIsNotSent(_ press: Press) async {
        Wire.start(touch: (200, #"{"ok":true,"touch":false}"#))
        await #expect(throws: BoardError.refused("The board is reconnecting. Nothing was sent.")) { try await live(key: nil).press(press) }
        #expect(!Wire.paths.contains("/api/action"))
    }
    @Test func wordsGoWithoutTheSocketsKey() async throws {
        Wire.start(touch: nil)
        #expect(try await live(key: nil).press(.idea(text: "Badges", images: [])) == .done)
    }
    /// The board opens an item by its own number, never by the name the stack gives an answer or an alarm.
    @Test(arguments: [("answer-Q16", "Q16"), ("alarm-W-3", "W-3"), ("D-12", "D-12"), ("Q9", "Q9"), ("study:map-colours", "study:map-colours")]) func thePageOpensTheBoardsOwnNumber(_ item: String, _ open: String) {
        #expect(sample().page(item, project: "Trailhead").absoluteString.hasSuffix("/?project=Trailhead&open=\(open)"))
    }
    /// The desk is what For you presses: with the key wanted, nothing is held to be sent later either.
    @Test func theDeskGivesThePageAndHoldsNothing() async throws {
        Wire.start(touch: (200, #"{"ok":true,"touch":true}"#))
        let desk = Desk(), page = await desk.press(.answer(.init(id: "D-12", text: "30 days")), item: "D-12", label: "30 days", on: live())
        #expect(page?.absoluteString == "https://studio.example.ts.net/?project=Trailhead&open=D-12")
        #expect(desk.held == nil); #expect(desk.word?.page == page)
        #expect(Wire.paths == ["/api/touch"])
    }

    // MARK: the five seconds

    private func until(_ done: () -> Bool) async { for _ in 0..<60 where !done() { try? await Task.sleep(for: .milliseconds(50)) } }
    private func waiting() async throws -> Board {
        Wire.start(touch: (200, #"{"ok":true,"touch":false}"#)); Wire.replies["/api/state"] = (200, Wire.waiting)
        let board = await live(), state = try await board.answers?.state(project: "Trailhead")
        board.take(try #require(state), "Trailhead"); Wire.sent = []
        return board
    }
    @Test func theTimeRunningOutSendsTheAnswer() async throws {
        let board = try await waiting(), desk = Desk()
        desk.hold = .milliseconds(100)
        #expect(await desk.press(.answer(.init(id: "D-12", text: "30 days")), item: "D-12", label: "30 days", on: board) == nil)
        #expect(desk.held?.item == "D-12"); #expect(!Wire.paths.contains("/api/action"))
        await until { desk.held == nil && desk.going.isEmpty }
        #expect(Wire.paths == ["/api/touch", "/api/state", "/api/action"]); #expect(desk.word == nil)
    }
    /// The board's own check says so when the answer goes; nobody may be looking then, so it isn't shown to be signed.
    @Test func anAnswerThatComesToNeedTheKeyMeanwhileIsNotDone() async throws {
        let board = try await waiting(), desk = Desk()
        board.asks = { _, _ in Issue.record("nothing was to be shown"); return .no }
        Wire.replies["/api/action"] = (428, #"{"ok":false,"error":"This needs your key.","touch":true,"sign":{"payload":"{}","app":true,"allow":[]}}"#)
        _ = await desk.press(.answer(.init(id: "D-12", text: "30 days")), item: "D-12", label: "30 days", on: board)
        await desk.sendNow(board)
        #expect(Wire.paths == ["/api/touch", "/api/state", "/api/action"])
        #expect(desk.word?.page?.absoluteString == "https://studio.example.ts.net/?project=Trailhead&open=D-12")
    }
    /// The decide was answered on the web in the five seconds: the pair would write over it, so none of it goes.
    @Test(arguments: [false, true]) func aPairDoesNotReplaceAnAnswerGivenElsewhere(_ answered: Bool) async throws {
        let look = #"{"id":"L-1","what":"See it","for":"D-1"}"#, up = Wire.state.replacing(#""decide":[],"look":[]"#, with: #""decide":[{"id":"D-1","q":"Merge?"}],"look":[\#(look)]"#)
        Wire.start(touch: (200, #"{"ok":true,"touch":false}"#)); Wire.replies["/api/state"] = (200, up)
        let board = await live(), desk = Desk()
        board.take(try #require(try await board.answers?.state(project: "Trailhead")), "Trailhead"); Wire.sent = []
        let press = Press.answers([.init(id: "L-1", text: "Good"), .init(id: "D-1", text: "Yes")])
        desk.draft("L-1", in: "Trailhead").first = .init(id: "L-1", text: "Good")
        #expect(await desk.press(press, item: "L-1", label: "Yes", on: board) == nil)
        if answered { Wire.replies["/api/state"] = (200, up.replacing(#""answers":{}"#, with: #""answers":{"D-1":"No"}"#)) }
        await desk.sendNow(board)
        #expect(Wire.paths.contains("/api/action") != answered)
        #expect(desk.word?.text == (answered ? "“Yes” not sent: D-1 was answered elsewhere. Look again before you answer L-1." : nil))
        #expect(desk.draft("L-1", in: "Trailhead").first == nil)
    }
    /// A picture taken again keeps its path, so each showing reads it.
    @Test func aPictureIsReadEachTimeItIsShown() async throws {
        func square(_ side: CGFloat) -> Data { UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: { let f = UIGraphicsImageRendererFormat(); f.scale = 1; return f }()).pngData { $0.fill(CGRect(x: 0, y: 0, width: side, height: side)) } }
        Wire.start(touch: nil)
        let board = await live(), file = BoardFile(path: "shots/after.png", from: .item)
        for side in [8.0, 16] { Wire.picture = square(side); #expect(try await picture(file, board).size.width == side) }
    }
    @Test func twoOnTheirWayAreBothOutOfTheStack() async throws {
        let board = try await waiting(), desk = Desk()
        #expect(desk.left(board).map(\.id) == ["D-12", "D-13"])
        Wire.slow = 0.8; desk.hold = .milliseconds(50)
        for id in ["D-12", "D-13"] {
            _ = await desk.press(.answer(.init(id: id, text: "Yes")), item: id, label: "Yes", on: board)
            await until { desk.going.contains { $0.item == id } }
        }
        #expect(desk.going.map(\.item) == ["D-12", "D-13"]); #expect(desk.left(board).isEmpty)
        await until { desk.going.isEmpty }
        #expect(Wire.paths.count { $0 == "/api/action" } == 2); #expect(desk.word == nil)
    }
    /// Two presses before the board has answered, from the chat's list and from the same study's card in the thread: one is sent.
    @Test(arguments: [Press.guide(.queue, idea: "Q206", on: "Q207", digest: "d"), .verdict(idea: "Q206", on: .study("reef"), .approve, text: "", images: [])])
    func aStudyOrAGuidePressedTwiceIsSentOnce(_ press: Press) async throws {
        let board = try await waiting(), desk = StudyDesk(), key = StudyDesk.key("Q206", "reef", in: board.project)
        Wire.slow = 0.5
        async let first = desk.press(press, at: key, "", idea: "Q206", on: board) { _ in }
        await until { desk.sending.contains(key) }
        #expect(await desk.press(press, at: key, "", idea: "Q206", on: board) { _ in } == false)
        #expect(await first)
        #expect(Wire.paths.count { $0 == "/api/action" } == 1); #expect(desk.sending.isEmpty && desk.refusal(at: key, "") == nil)
    }
    /// The board counts UTF-16: a picture sign is two of it.
    @Test func aLengthIsCountedAsTheBoardDoes() {
        let draft = Draft(project: "Trailhead")
        draft.text = String(repeating: "🥾", count: 1001)
        #expect(!Composer.canSend(draft, most: 2000)); #expect(Composer.canSend(draft, most: 2002))
    }

    // MARK: files

    @Test func aPictureIsUploadedAsTheWebDoes() async throws {
        Wire.start(touch: nil); Wire.replies["/api/upload"] = (200, #"{"ok":true,"image":".ringmaster/uploads/a.png"}"#)
        let png = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).pngData { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }
        let draft = Draft(project: "Trailhead")
        await draft.add(png, name: "Picture 1", to: live().answers)
        #expect(draft.images == [".ringmaster/uploads/a.png"]); #expect(draft.isReady)
        #expect(Wire.sent.first?.path == "/api/upload"); #expect(Wire.sent.first?.headers["Content-Type"] == "image/png"); #expect(Wire.sent.first?.body == png)
    }
    @Test func aFileThatDidNotGetThereHoldsTheAnswer() async {
        Wire.start(touch: nil); Wire.replies["/api/upload"] = (400, #"{"ok":false,"error":"Too big"}"#)
        let draft = Draft(project: "Trailhead")
        draft.text = "Look at this"
        await draft.add(Data("words".utf8), name: "notes.txt", to: live().answers)
        #expect(!draft.isReady); #expect(!Composer.canSend(draft, most: 4000)); #expect(draft.refused == "notes.txt didn’t go: Too big.")
        draft.remove(draft.attached[0].id)
        #expect(Composer.canSend(draft, most: 4000))
    }
    @Test func sendWaitsForEveryFilePicked() async {
        let draft = Draft(project: "Trailhead"), source = sample().answers
        draft.text = "Look at these"
        let held = draft.hold(["1.txt", "2.txt", "3.txt"])
        await draft.fill(held[0], Data("one".utf8), to: source)
        #expect(!Composer.canSend(draft, most: 4000), "two are still being read")
        await draft.fill(held[1], nil, to: source)
        #expect(draft.refused == "2.txt couldn’t be read."); #expect(!Composer.canSend(draft, most: 4000))
        draft.remove(held[2]); await draft.fill(held[2], Data("three".utf8), to: source)
        #expect(draft.images.count == 1); #expect(draft.attached.count == 1, "one taken out doesn't come back"); #expect(Composer.canSend(draft, most: 4000))
    }
    @Test func filesAloneGoOnlyInAReply() async {
        let draft = Draft(project: "Trailhead")
        await draft.add(Data("words".utf8), name: "notes.txt", to: sample().answers)
        #expect(!Composer.canSend(draft, most: 4000)); #expect(Composer.canSend(draft, most: 4000, alone: true))
    }
    @Test func whatIsWrittenWhileItGoesStays() async {
        let draft = Draft(project: "Trailhead"), source = sample().answers
        draft.text = "Start small "; await draft.add(Data("a".utf8), name: "a.txt", to: source)
        let words = draft.words, images = draft.images
        draft.text = "Start small and then grow"; await draft.add(Data("b".utf8), name: "b.txt", to: source)
        draft.sent(words, images)
        #expect(draft.text == "and then grow"); #expect(draft.attached.map(\.name) == ["b.txt"])
        draft.sent(draft.words, draft.images); #expect(draft.isEmpty)
    }
    @Test func aHeldReportTakesNoWords() {
        #expect(!ForYouItem(id: "R-1held", ask: .run(Run(id: "R-1held", what: "A held report", commands: [], auto: "feedback"))).takesWords)
        #expect(ForYouItem(id: "R-7", ask: .run(Run(id: "R-7", what: "Sign in", commands: []))).takesWords)
    }
    @Test func whatTheBoardTakes() throws {
        #expect(Upload(Data("# Hi".utf8), name: "a.md")?.type == "text/markdown")
        #expect(Upload(Data("Hi".utf8), name: "a.txt")?.type == "text/plain")
        for name in ["a.log", "a.csv"] where UTType(filenameExtension: String(name.suffix(3)))?.conforms(to: .plainText) == true { #expect(Upload(Data("1,2".utf8), name: name)?.type == "text/plain") }
        #expect(Upload(Data("1,2".utf8), name: "a.log")?.type == "text/plain")
        #expect(Upload(Data([0, 1, 2]), name: "a.txt") == nil, "not text")
        #expect(Upload(Data(repeating: 65, count: Upload.mostText + 1), name: "a.txt") == nil)
        #expect(Upload(Data("not a picture".utf8), name: "a.png") == nil)
        let heic = try #require(Camera.drawn.heicData())
        let sent = try #require(Upload(heic, name: "IMG_1.HEIC"))
        #expect(sent.type == "image/jpeg"); #expect(Array(sent.data.prefix(2)) == [0xFF, 0xD8])
    }
    @Test func fourAtMost() async {
        let draft = Draft(project: "Trailhead"), board = sample()
        for i in 1...5 { await draft.add(Data("x".utf8), name: "\(i).txt", to: board.answers) }
        #expect(draft.images.count == 4); #expect(draft.refused == "Up to 4 at a time.")
    }

    // MARK: answering on the sample board

    @Test func aDecidesOptionsEachWithANote() async throws {
        for (i, words) in ["30 days: Tell people first", "Until I delete them: Tell people first", "Ask each time: Tell people first"].enumerated() {
            let board = sample(), desk = Desk(), d = try item("D-12", board)
            let press = try #require(desk.answer(Options.with(notes: "Tell people first", d.choices[i].sends), to: d.id, of: d, images: [], on: board))
            #expect(press.answered == ["D-12"])
            #expect(await desk.press(press, item: d.id, label: d.choices[i].label, on: board) == nil)
            #expect(board.state?.answers["D-12"] == nil, "it can still be undone"); #expect(!desk.left(board).contains { $0.id == d.id })
            await desk.sendNow(board)
            #expect(board.state?.answers["D-12"] == words)
        }
        #expect(try item("D-12", sample()).choices.map(\.recommended) == [true, false, false])
    }
    @Test func undoSendsNothing() async throws {
        let board = sample(), desk = Desk(), d = try item("D-12", board)
        _ = await desk.press(.answer(.init(id: d.id, text: "30 days")), item: d.id, label: "30 days", on: board)
        desk.undo(); await desk.sendNow(board)
        #expect(board.state?.answers["D-12"] == nil); #expect(desk.left(board).contains { $0.id == d.id })
    }
    @Test func aLookAndARun() async throws {
        let board = sample(), desk = Desk(), look = try item("L-T39", board), run = try item("R-7", board)
        #expect(look.choices.map(\.sends) == ["Good", "Needs work"]); #expect(run.choices.map(\.sends) == ["Done"])
        let work = try #require(desk.answer(Options.with(notes: "Too pale", "Needs work"), to: look.id, of: look, images: ["a.png"], on: board))
        #expect(work == .answer(.init(id: "L-T39", text: "Needs work: Too pale", rev: board.state?.cardRevs?["L-T39"], images: ["a.png"])))
        _ = await desk.press(work, item: look.id, label: "Needs work", on: board)
        // the next press sends the one before it
        _ = await desk.press(.answer(.init(id: run.id, text: "Done")), item: run.id, label: "Done", on: board)
        #expect(board.state?.answers["L-T39"] == "Needs work: Too pale"); #expect(board.state?.answers["R-7"] == nil)
        await desk.sendNow(board)
        #expect(board.state?.answers["R-7"] == "Done")
    }
    /// The option the PM recommends answers Good, but never one that sends the work back (board/src/items.tsx, choicesOf).
    @Test func aRecommendedNeedsWorkIsNotGood() {
        func sends(_ rec: String) -> [String] { ForYouItem.choices(Look(id: "L-1", what: "See it", rec: rec, options: ["Ship it", "Needs work", "Needs work: spacing"])).map(\.sends) }
        #expect(sends("Ship it") == ["Good", "Needs work", "Needs work: spacing"])
        for rec in ["Needs work", "Needs work: spacing"] { #expect(sends(rec) == ["Ship it", "Needs work", "Needs work: spacing"]) }
        #expect(ForYouItem.choices(Look(id: "L-1", what: "See it", rec: "Needs work", options: ["Needs work"]))[0].needsWords)
    }
    @Test func aLookAndItsDecideGoTogether() throws {
        let board = sample(), desk = Desk()
        let pair = ForYouItem(id: "L-1", ask: .look(Look(id: "L-1", what: "See it", for: "D-1"), for: Decision(id: "D-1", q: "Merge?")))
        #expect(desk.answer("Needs work: no", to: "L-1", of: pair, images: [], on: board) == .answers([.init(id: "L-1", text: "Needs work: no")]), "the decide waits for the next look")
        // the server's rule for what ends a pair, so both sides agree
        for (text, ends) in [("Needs work", true), (" needs work: no ", true), ("Needs work on spacing", false), ("It needs work", false)] { #expect(Desk.endsPair(text) == ends, "\(text)") }
        #expect(desk.answer("Needs work on spacing", to: "L-1", of: pair, images: [], on: board) == nil, "words of their own: the decide is still asked"); desk.draft("L-1", in: board.project).first = nil
        #expect(desk.answer("Good", to: "L-1", of: pair, images: [], on: board) == nil, "nothing goes yet")
        #expect(desk.answer("Yes", to: "D-1", of: pair, images: [], on: board) == .answers([.init(id: "L-1", text: "Good"), .init(id: "D-1", text: "Yes")]))
    }
    @Test func theStackIsWhatWaits() throws {
        let board = sample(), ids = try #require(board.state?.forYou.map(\.id))
        #expect(ids == board.waiting.map(\.id)); #expect(board.needsYou); #expect(Set(["D-12", "L-T39", "R-7", "answer-Q16"]).isSubset(of: ids))
    }
    /// Every press the sample can take leaves a board that still reads (a change made while the board is read stops the app).
    @Test func theSampleTakesEveryPress() async throws {
        let board = sample()
        for (press, _) in bodies where press.answered.isEmpty {
            if case .drop = press { continue } // it wants the key of the list as it is: DropTests
            switch press { case .verdict, .guide: continue; default: break } // what they answer isn't on this one: ArtifactTests
            #expect(try await board.press(press) == .done)
        }
        #expect(board.state?.ideas?.contains { $0.title == "Badges" } == true)
    }

    // MARK: words

    /// A line separator inside a quote once kept the reader on the same line for ever.
    @Test func aQuoteWithALineSeparatorIsRead() {
        #expect(MarkdownBlock.read("> a\u{2028}b\n  > c\n\nd") == [.quote("a\u{2028}b\nc"), .paragraph("d")])
    }
    @Test func optionsAtTheEndOfAnAnswer() {
        let r = Options.read("Two ways.\n\nOptions:\na. Task: Warn first\nb) Study: Compare\n\nEither is fine.")
        #expect(r == .init(body: "Two ways.", options: ["Task: Warn first", "Study: Compare"], after: "Either is fine."))
        #expect(Options.read("Options:\nb. Out of order").options.isEmpty)
        #expect(Options.does("**Park:** not now").does == .settle("park")); #expect(Options.does("It ends at midnight").does == .reply)
        #expect(Options.recommended("30 days, since it is rarely more", of: ["30 days", "Until I delete them"]) == "30 days")
        #expect(Options.recommended("Merge: a or b", of: ["Merge, now", "Merge, later"]) == nil, "never a guess between two")
    }

    // MARK: In-market

    @Test func reportsInTheWebsGroups() async {
        let all = await SampleReports().all
        func one(_ id: String, _ status: String, _ release: String?) -> FeedbackReport { FeedbackReport(id: id, kind: "bug", at: "2026-12-24T09:00:00.000Z", project: "Ledger", release: release, status: status, evidence: [], unchecked: 0, actions: []) }
        let m = Market(all + [one("F-3", "new", nil), one("F-4", "dropped", "v1.10.0"), one("F-5", "new", "v1.10.0"), one("F-30", "sorting", nil)])
        #expect(m.held.map(\.id) == ["F-30", "F-21"])
        #expect(m.releases.map(\.name) == ["v1.10.0", "v1.4.0", "No release named"])
        #expect(m.releases[0].clusters.map { $0.map(\.id) } == [["F-5"], ["F-4"]], "what is still new comes first")
        #expect(m.releases[1].clusters.map { $0.map(\.id) } == [["F-20", "F-19", "F-16"], ["F-18"], ["F-17"]])
        #expect(m.same(as: all.first { $0.id == "F-19" }!).count == 3)
    }
}
