import Foundation
import Testing
@testable import Ringmaster

/// A board on a bad line: it takes a press once by its ID, as the real one does (core/board/actions.mjs applyOnce), and what
/// comes back of each is up to the test. Nothing leaves the test: every request ends here.
private final class Line: URLProtocol, @unchecked Sendable {
    enum How { case ok, unread, status(Int), refused, lost(URLError.Code, taken: Bool) }
    /// What becomes of each press and each read, in turn; past the last one the line is good.
    nonisolated(unsafe) static var presses: [How] = [], reads: [How] = []
    nonisolated(unsafe) static var sent: [(id: String, body: String)] = [], cards: [String] = [], asked = 0
    nonisolated(unsafe) private static var known: [String: String] = [:]
    static var ids: [String] { sent.map(\.id) }
    static func start(_ presses: [How], reads: [How] = []) -> URLSession {
        Self.presses = presses; Self.reads = reads; sent = []; cards = []; asked = 0; known = [:]
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [Line.self]
        return URLSession(configuration: c)
    }

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let project = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "project" }?.value ?? ""
        func state() -> String {
            let next = Self.cards.enumerated().map { #"{"at":"2026-12-28T10:08:00.000Z","text":"\#($1)","id":"T\#($0 + 1)"}"# }.joined(separator: ",")
            return #"{"project":{"name":"\#(project)"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[\#(next)],"at":"2026-12-28T10:08:00.000Z"}"#
        }
        guard request.httpMethod == "POST" else {
            Self.asked += 1
            switch Self.reads.isEmpty ? .ok : Self.reads.removeFirst() {
            case let .lost(code, _): return fail(code)
            case let .status(code): return answer(code, "")
            default: return answer(200, state())
            }
        }
        let id = request.value(forHTTPHeaderField: "x-board-press") ?? "", body = Self.read(request)
        Self.sent.append((id, String(decoding: body, as: UTF8.self)))
        func take() -> String? {
            if let was = Self.known[id] { return was == Self.sent.last!.body ? nil : "This was sent with another press's ID, so nothing was done: send it again" }
            Self.known[id] = Self.sent.last!.body
            Self.cards.append((try? JSONSerialization.jsonObject(with: body) as? [String: Any])?["text"] as? String ?? "?")
            return nil
        }
        switch Self.presses.isEmpty ? .ok : Self.presses.removeFirst() {
        case .ok: if let no = take() { answer(400, #"{"ok":false,"error":"\#(no)"}"#) } else { answer(200, #"{"ok":true,"state":\#(state())}"#) }
        case .unread: _ = take(); answer(200, #"{"ok":true,"state":{"new":"shape"}}"#)
        case .refused: answer(400, #"{"ok":false,"error":"The board is full"}"#)
        case let .status(code): answer(code, "")
        case let .lost(code, taken): if taken { _ = take() }; fail(code)
        }
    }
    private static func read(_ request: URLRequest) -> Data {
        var body = request.httpBody ?? Data()
        guard let stream = request.httpBodyStream else { return body }
        stream.open(); defer { stream.close() }
        var part = [UInt8](repeating: 0, count: 4096)
        while case let n = stream.read(&part, maxLength: part.count), n > 0 { body.append(contentsOf: part[..<n]) }
        return body
    }
    private func fail(_ code: URLError.Code) { client?.urlProtocol(self, didFailWithError: URLError(code)) }
    private func answer(_ status: Int, _ body: String) {
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
private struct Known: SignIn {
    func authorize(_: inout URLRequest) async throws {}
    func pair(code _: String, at _: BoardAddress) async throws {}
}

private extension LiveSource { func tries(for seconds: Double) { tryAgain = seconds } }

/// A press whose reply was lost (T1114): the designer's task was on the board, twice, and the app said to look.
@Suite(.serialized) @MainActor
struct LostReplyTests {
    private let address = BoardAddress("https://studio.example.ts.net/")!
    private let unsure = "Your task may be on the board already: it didn’t answer. Look before you send it again."
    /// `tries`: how long a press is tried again for, in seconds.
    private func board(_ session: URLSession, _ project: String = "Trailhead", tries: Double = 6) async throws -> Board {
        let store = try #require(UserDefaults(suiteName: "lost-reply.\(UUID())")), source = LiveSource(address: address, signIn: Known(), session: session)
        await source.tries(for: tries)
        return Board(source: source, hello: Hello(computer: "studio", projects: [.init(name: project)]), address: address, store: store)
    }
    private func draft(_ tab: Adding.Tab, _ nav: Nav, _ project: String = "Trailhead") -> Draft { Adding.draft(.init(project: project, tab: tab), nav.desk) }
    private func went(_ nav: Nav) -> Bool { nav.adding.said?.text == Adding.Tab.task.went && nav.adding.failures.isEmpty && nav.adding.notes.isEmpty && draft(.task, nav).isEmpty }
    private func says(_ nav: Nav, _ start: String) -> Bool { nav.adding.failures.count == 1 && nav.adding.failures[0].word.text.hasPrefix(start) }
    private func soon(_ ok: () -> Bool) async -> Bool {
        for _ in 0..<250 where !ok() { try? await Task.sleep(for: .milliseconds(20)) }
        return ok()
    }
    private static let gone = URLError.Code.networkConnectionLost

    @Test func aReplyLostOnItsWayIsAskedForAgain() async throws {
        let board = try await board(Line.start([.lost(.networkConnectionLost, taken: true)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav), "\(nav.adding.failures.map(\.word.text))")
        #expect(Line.ids.count == 2 && Set(Line.ids).count == 1 && Line.cards == ["Fix the map"])
        #expect(board.state?.next.map(\.text) == ["Fix the map"])
    }
    @Test func anOkStaysAnOkWhenTheBoardCannotBeRead() async throws {
        let board = try await board(Line.start([.unread], reads: [.lost(.networkConnectionLost, taken: false)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav), "\(nav.adding.failures.map(\.word.text))")
        #expect(Line.ids.count == 1 && Line.cards == ["Fix the map"])
    }
    @Test func aBoardThatCouldNotBeReadAfterAnOkIsReadLater() async throws {
        let board = try await board(Line.start([.unread], reads: [.lost(Self.gone, taken: false), .status(503)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav))
        #expect(await soon { board.state?.next.map(\.text) == ["Fix the map"] })
        #expect(Line.ids.count == 1)
    }
    @Test func aPressThatNeverGotThereIsTriedAgainToo() async throws {
        let board = try await board(Line.start([.lost(.cannotConnectToHost, taken: false), .status(503)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav) && Line.ids.count == 3 && Set(Line.ids).count == 1 && Line.cards.count == 1)
    }

    @Test func offlineIsNotTriedAgain() async throws {
        let board = try await board(Line.start([.lost(.notConnectedToInternet, taken: false)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, "Your task wasn’t sent: ") && Line.ids.count == 1 && draft(.task, nav).text == "Fix the map")
    }
    @Test func aTimeoutIsNotTriedAgainByItself() async throws {
        let board = try await board(Line.start([.lost(.timedOut, taken: true)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, unsure) && Line.ids.count == 1 && draft(.task, nav).text == "Fix the map")
    }
    @Test func theTriesStopAtTheLimit() async throws {
        let board = try await board(Line.start(Array(repeating: .lost(Self.gone, taken: true), count: 40)), tries: 1), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, unsure) && draft(.task, nav).text == "Fix the map")
        #expect((2...3).contains(Line.ids.count) && Set(Line.ids).count == 1 && Line.cards.count == 1, "\(Line.ids.count) tries")
        #expect(await LiveSource(address: address, signIn: Known()).tryAgain == 6, "the page's PRESS_AGAIN_MS")
    }
    /// The first try may have got there: what became of the last one doesn't say that it didn't.
    @Test(arguments: [Line.How.lost(.notConnectedToInternet, taken: false), .lost(.cannotConnectToHost, taken: false), .status(503)])
    fileprivate func aLostReplyIsNeverSaidNotToBeSent(_ last: Line.How) async throws {
        let board = try await board(Line.start([.lost(Self.gone, taken: true)] + Array(repeating: last, count: 40)), tries: 0.3), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, unsure), "\(nav.adding.failures.map(\.word.text))")
    }

    @Test func theSameWordsSentAgainAreTheSamePress() async throws {
        let board = try await board(Line.start(Array(repeating: .lost(.timedOut, taken: true), count: 5))), nav = Nav()
        draft(.task, nav).text = "Fix the map"; await draft(.task, nav).add(Data("a note".utf8), name: "a.txt", to: Spy())
        for _ in 0..<5 { await nav.adding.send(.task, nav, board)?.value; #expect(says(nav, unsure)) }
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav), "\(nav.adding.failures.map(\.word.text))")
        #expect(Line.ids.count == 6 && Set(Line.ids).count == 1 && Line.cards == ["Fix the map"])
        #expect(Set(Line.sent.map(\.body)).count == 1, "the board refuses an ID that comes with other text")
        // it is there now, so the same words are meant again
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(Set(Line.ids).count == 2 && Line.cards.count == 2)
    }
    enum Change: CaseIterable { case words, pictures, tab, project }
    @Test(arguments: Change.allCases) func anythingElseIsAnotherPress(_ change: Change) async throws {
        let session = Line.start([.lost(.timedOut, taken: true)]), nav = Nav()
        let here = try await board(session), there = try await board(session, "Lantern")
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, here)?.value
        switch change {
        case .words: draft(.task, nav).text = "Fix the map today"; await nav.adding.send(.task, nav, here)?.value
        case .pictures: await draft(.task, nav).add(Data("a note".utf8), name: "a.txt", to: Spy()); await nav.adding.send(.task, nav, here)?.value
        case .tab: draft(.ask, nav).text = "Fix the map"; await nav.adding.send(.ask, nav, here)?.value
        case .project: draft(.task, nav, "Lantern").text = "Fix the map"; await nav.adding.send(.task, nav, there)?.value
        }
        #expect(Line.ids.count == 2 && Set(Line.ids).count == 2 && Line.cards.count == 2)
    }
    /// The board says the same "no" again to an ID it said it to.
    @Test func aRefusedPressIsSentAgainAsAnother() async throws {
        let board = try await board(Line.start([.refused])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, "Your task wasn’t sent: "))
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav) && Set(Line.ids).count == 2)
    }
    @Test func wordsTakenOutAndWrittenAgainAreMeantAgain() async throws {
        let board = try await board(Line.start([.lost(.timedOut, taken: true)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        draft(.task, nav).text = ""; nav.adding.left(.init(project: "Trailhead", tab: .task), nav.desk)
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(went(nav) && Set(Line.ids).count == 2 && Line.cards.count == 2)
    }

    @Test func theBoardIsReadAfterAPressNoOneAnswered() async throws {
        let board = try await board(Line.start([.lost(.timedOut, taken: true), .lost(.timedOut, taken: true)], reads: [.lost(Self.gone, taken: false)])), nav = Nav()
        draft(.task, nav).text = "Fix the map"
        await nav.adding.send(.task, nav, board)?.value
        #expect(says(nav, unsure))
        #expect(await soon { board.state?.next.map(\.text) == ["Fix the map"] })
        await #expect(throws: BoardError.noAnswer) { try await board.send(.idea(text: "Badges")) }
        #expect(await soon { board.state?.next.map(\.text) == ["Fix the map", "Badges"] })
    }
}
