import Foundation
import Testing
@testable import Ringmaster

private func decode<T: Decodable>(_ json: String, as _: T.Type = T.self) throws -> T { try JSONDecoder().decode(T.self, from: Data(json.utf8)) }
private func http(_ status: Int) -> HTTPURLResponse { HTTPURLResponse(url: URL(string: "https://studio.example.ts.net")!, statusCode: status, httpVersion: nil, headerFields: nil)! }
private func read(_ status: Int, _ body: String) throws -> Hello { try LiveSource.read(Data(body.utf8), http(status)) }

/// The least the board ever sends: a new project with nothing in it.
private let bare = #"{"project":{"name":"Trailhead","root":"/s"},"projects":[{"name":"Trailhead","root":"/s"}],"queue":{"updated":"","decide":[],"look":[],"run":[]},"answers":{},"work":{"updated":"","people":[],"done":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z"}"#

struct StateTests {
    @Test func readsAWholeBoard() {
        let s = SampleSource.state
        #expect(s.project.name == "Trailhead")
        #expect(s.projects.count == 3)
        #expect(s.queue.decide.first?.options?.count == 3)
        #expect(s.next.count { $0.hold != nil } == 1)
        #expect(s.progress?.stages["T42"] == .init(stage: .building, who: "eng1", step: 3, steps: 5))
        #expect(s.releases?.latest == "v1.4.0")
        #expect(s.pm?.state == "working")
    }
    @Test func readsAnEmptyBoard() throws {
        let s: BoardState = try decode(bare)
        #expect(s.waiting.isEmpty)
        #expect(s.progress == nil && s.releases == nil && s.ideas == nil)
    }
    /// A field its keys leave out would stay empty on a real board and stop nothing else.
    @Test func itsKeysNameEveryField() throws {
        #expect(Mirror(reflecting: SampleSource.state).children.count == BoardState.CodingKeys.allCases.count)
        #expect(MapSample.state("stopped")?.waits == ["eng2": Wait(kind: "blocked", text: "needs the map key", at: "2026-12-24T14:30:00.000Z")])
    }
    @Test func aStageItDoesNotKnowIsStillRead() throws {
        let p: Ringmaster.Progress = try decode(#"{"stages":{"T1":{"stage":"polishing"}}}"#)
        #expect(p.stages["T1"]?.stage.rawValue == "polishing")
    }
    @Test func timesWithAndWithoutFractions() {
        #expect(When.date("2026-12-24T14:40:00.500Z") != nil)
        #expect(When.date("2026-12-24T14:40:00Z") != nil)
        #expect(When.date("yesterday") == nil)
    }
}

struct LiveMessageTests {
    @Test func key() throws { #expect(try decode(#"{"type":"key","key":"k1"}"#) == LiveMessage.key("k1")) }
    @Test func state() throws {
        guard case let .state(s) = try decode(#"{"type":"state","state":\#(bare)}"#, as: LiveMessage.self) else { Issue.record("not a state"); return }
        #expect(s.project.name == "Trailhead")
    }
    @Test func pulse() throws {
        #expect(try decode(#"{"type":"pulse","live":{"at":"x","pm":{"state":"idle","since":1798122660000,"tokens":1}}}"#) == LiveMessage.pulse(pm: PmVitals(state: "idle", since: 1_798_122_660_000, tokens: 1)))
        #expect(try decode(#"{"type":"pulse","live":{"at":"x","pm":null}}"#) == LiveMessage.pulse(pm: nil))
    }
    @Test func cardChat() throws { #expect(try decode(#"{"type":"card-chat-delta","id":"T1","text":"Yes"}"#) == LiveMessage.cardChatDelta(id: "T1", text: "Yes")) }
    @Test func aNewKindIsPassedOver() throws { #expect(try decode(#"{"type":"confetti","much":true}"#) == LiveMessage.unknown("confetti")) }
}

struct AddressTests {
    @Test func theCodeOnTheComputer() {
        let a = BoardAddress("https://studio.example.ts.net/pair#ab12")
        #expect(a?.host == "studio.example.ts.net" && a?.code == "ab12" && a?.computer == "studio")
    }
    @Test func typed() {
        #expect(BoardAddress("  Studio.example.ts.net ")?.host == "studio.example.ts.net")
        #expect(BoardAddress("studio.example.ts.net")?.code == nil)
        #expect(BoardAddress("studio.example.ts.net")?.url("/api/live", [.init(name: "project", value: "My app")], socket: true).absoluteString == "wss://studio.example.ts.net/api/live?project=My%20app")
    }
    @Test(arguments: ["", "studio", "http://studio.example.ts.net", "https://me:pw" + "@" + "studio.example.ts.net", "https://studio.example.ts.net:8080", "https://studio.example.ts.net/elsewhere", "https://studio.example.ts.net/pair?x=1", "javascript:alert(1)", "two words.com"])
    func notAnAddress(_ text: String) { #expect(BoardAddress(text) == nil) }
}

struct ReplyTests {
    @Test func aGoodOne() throws { #expect(try read(200, #"{"computer":"studio","projects":[]}"#).computer == "studio") }
    @Test func notApproved() { #expect(throws: BoardError.notApproved) { try read(403, #"{"ok":false,"unpaired":true,"error":"pair first"}"#) } }
    @Test func theBoardsOwnWords() { #expect(throws: BoardError.refused("No such project")) { try read(404, #"{"ok":false,"error":"No such project"}"#) } }
    @Test func stopped() { #expect(throws: BoardError.notRunning) { try read(502, "") } }
    @Test func somethingElse() { #expect(throws: BoardError.notRingmaster) { try read(200, "<html>Welcome to nginx</html>") } }
    @Test(arguments: [(URLError.Code.notConnectedToInternet, BoardError.offline), (.cannotFindHost, .noSuchComputer), (.timedOut, .noAnswer), (.cannotConnectToHost, .notRunning), (.serverCertificateUntrusted, .notRingmaster)])
    func noReply(_ code: URLError.Code, _ why: BoardError) { #expect(LiveSource.why(URLError(code)) as? BoardError == why) }
    @Test func releaseNotes() throws {
        func text(_ status: Int, _ body: String, _ type: String) throws -> String? {
            try LiveSource.text(Data(body.utf8), HTTPURLResponse(url: URL(string: "https://studio.example.ts.net")!, statusCode: status, httpVersion: nil, headerFields: ["content-type": type])!)
        }
        #expect(try text(200, "# v1.4.0", "text/plain; charset=utf-8") == "# v1.4.0")
        #expect(try text(404, #"{"ok":false,"error":"no such concept or release notes"}"#, "application/json") == nil)
        #expect(throws: BoardError.notRingmaster) { try text(200, "<html></html>", "text/html") }
        #expect(throws: BoardError.notRunning) { try text(502, "", "text/plain") }
    }
    @Test func aPressAsTheServerReadsIt() throws {
        let sent = try JSONSerialization.jsonObject(with: JSONEncoder().encode(BoardAction.answer(id: "D-1", text: "Yes", rev: "r1"))) as? [String: String]
        #expect(sent == ["kind": "answer", "id": "D-1", "text": "Yes", "rev": "r1"])
    }
}

struct FailureWordsTests {
    private let all: [BoardError] = [.offline, .noSuchComputer, .noAnswer, .notRunning, .notRingmaster, .notApproved, .refused("The code has run out."), .phone("It couldn’t be read.")]
    @Test func eachSaysWhatAndWhatToDo() {
        for f in all.map({ ConnectFailure($0, computer: "studio") }) { #expect(!f.title.isEmpty && !f.cause.isEmpty && !f.fix.isEmpty && f.passed < 4) }
        #expect(Set(all.map { ConnectFailure($0, computer: "studio").title }).count == all.count)
    }
    @Test func asleep() {
        let f = ConnectFailure(.noAnswer, computer: "studio")
        #expect(f.title == "studio isn’t answering" && f.passed == 0 && f.tailscale)
    }
    @Test func theBoardsReasonIsShown() { #expect(ConnectFailure(.refused("The code has run out."), computer: "studio").cause == "The code has run out.") }
}
