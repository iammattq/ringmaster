import Foundation
import Testing
@testable import Ringmaster

/// A board that answers each request in turn and keeps what it was sent. Nothing leaves the test.
private final class Door: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var replies: [(Int, String)] = []
    nonisolated(unsafe) static var sent: [(request: URLRequest, body: String)] = []
    static func session(_ replies: (Int, String)...) -> URLSession {
        Self.replies = replies; sent = []
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [Door.self]
        return URLSession(configuration: c)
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
        Self.sent.append((request, String(decoding: body, as: UTF8.self)))
        guard !Self.replies.isEmpty else { client?.urlProtocol(self, didFailWithError: URLError(.timedOut)); return }
        let (status, reply) = Self.replies.removeFirst()
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
/// The Keychain, in memory.
private final class Pocket: TokenStore, @unchecked Sendable {
    var kept: [String: String]
    var locked = false
    init(_ kept: [String: String] = [:]) { self.kept = kept }
    func token(for host: String) throws -> String? { if locked { throw BoardError.refused("locked") }; return kept[host] }
    func keep(_ token: String, for host: String) throws { kept[host] = token }
    func forget(_ host: String) { kept[host] = nil }
}
private extension LiveSource {
    func opens(_ project: String, key: String?, wait: Double = 12) { shown = project; keys[project] = key; keyWait = wait }
    func brings(_ key: String, to project: String) { keys[project] = key }
}

@Suite(.serialized)
struct SignInTests {
    private let mine = String(repeating: "a", count: 43), new = String(repeating: "b", count: 43)
    private let address = BoardAddress("https://studio.example.ts.net/pair#ab12")!
    private let hello = (200, #"{"computer":"studio","projects":[{"name":"Trailhead"}]}"#), no = (403, #"{"ok":false,"unpaired":true}"#)
    private let state = #"{"ok":true,"state":{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z"}}"#
    private let dead = (409, #"{"ok":false,"error":"the page's key is out of date"}"#)

    private func header(_ url: String, _ tokens: Pocket) async throws -> String? {
        var r = URLRequest(url: URL(string: url)!)
        try await AppSignIn(tokens: tokens).authorize(&r)
        #expect(r.value(forHTTPHeaderField: "Cookie") == nil && r.value(forHTTPHeaderField: "Origin") == nil)
        return r.value(forHTTPHeaderField: AppSignIn.header)
    }

    // MARK: where the token goes

    @Test(arguments: ["https://studio.example.ts.net/api/state", "wss://studio.example.ts.net/api/live?project=Trailhead"])
    func theTokenGoesToItsOwnBoard(_ url: String) async throws { #expect(try await header(url, Pocket(["studio.example.ts.net": mine])) == mine) }

    @Test(arguments: ["https://other.example.ts.net/api/state", "https://studio.example.ts.net.evil.test/api/state", "http://studio.example.ts.net/api/state", "ws://studio.example.ts.net/api/live", "https://studio.example.ts.net:8443/api/state", "https://studio.example.ts.net@evil.test/api/state"])
    func theTokenGoesNowhereElse(_ url: String) async throws { #expect(try await header(url, Pocket(["studio.example.ts.net": mine])) == nil) }

    @Test func aPhoneThatCannotReadItsTokenSendsNothing() async {
        let tokens = Pocket(); tokens.locked = true
        let source = LiveSource(address: address, signIn: AppSignIn(tokens: tokens), session: Door.session(hello))
        await #expect(throws: BoardError.refused("locked")) { try await source.hello() }
        #expect(Door.sent.isEmpty, "a locked phone doesn't look like a removed one, and its code isn't used up")
    }

    // MARK: pairing

    @Test func aCodeIsTradedForATokenThatIsKeptAndUsed() async throws {
        let tokens = Pocket(), session = Door.session(no, (200, #"{"ok":true,"token":"\#(new)"}"#), hello)
        let got = try await LiveSource(address: address, signIn: AppSignIn(tokens: tokens, session: session), session: session).hello()
        #expect(got.computer == "studio")
        #expect(tokens.kept == ["studio.example.ts.net": new])
        #expect(Door.sent.map { $0.request.url!.path() } == ["/api/hello", "/api/pair", "/api/hello"])
        let asked = try #require(JSONSerialization.jsonObject(with: Data(Door.sent[1].body.utf8)) as? NSDictionary)
        #expect(asked == ["code": "ab12", "app": true])
        #expect(Door.sent.map { $0.request.value(forHTTPHeaderField: AppSignIn.header) } == [nil, nil, new])
    }
    @Test func aUsedCodeIsNotTriedAgain() async throws {
        let tokens = Pocket(), session = Door.session(no, (200, #"{"ok":true,"token":"\#(new)"}"#), hello, no)
        let source = LiveSource(address: address, signIn: AppSignIn(tokens: tokens, session: session), session: session)
        _ = try await source.hello()
        await #expect(throws: BoardError.notApproved, "removed on the computer since: not a wrong code") { try await source.hello() }
        #expect(Door.sent.map { $0.request.url!.path() } == ["/api/hello", "/api/pair", "/api/hello", "/api/hello"])
    }
    @Test func pairingAgainShowsTheOldApprovalSoItIsReplaced() async throws {
        let tokens = Pocket(["studio.example.ts.net": mine]), session = Door.session((200, #"{"ok":true,"token":"\#(new)"}"#))
        try await AppSignIn(tokens: tokens, session: session).pair(code: "ab12", at: address)
        #expect(Door.sent[0].request.value(forHTTPHeaderField: AppSignIn.header) == mine)
        #expect(tokens.kept == ["studio.example.ts.net": new])
    }
    @Test func aCodeTheBoardRefusesIsSaidInItsWords() async {
        let tokens = Pocket(), session = Door.session((403, #"{"ok":false,"unpaired":true,"error":"That code is too old."}"#))
        await #expect(throws: BoardError.refused("That code is too old.")) { try await AppSignIn(tokens: tokens, session: session).pair(code: "ab12", at: address) }
        #expect(tokens.kept.isEmpty)
    }
    @Test(arguments: [#"{"ok":true}"#, #"{"ok":true,"token":""}"#, #"{"ok":true,"token":"a b"}"#])
    func aBoardThatGivesNoTokenIsTooOld(_ reply: String) async {
        let tokens = Pocket(), session = Door.session((200, reply))
        await #expect(throws: BoardError.refused("Ringmaster on studio is too old for this app. Update it, then scan a new code.")) { try await AppSignIn(tokens: tokens, session: session).pair(code: "ab12", at: address) }
        #expect(tokens.kept.isEmpty)
    }

    // MARK: a key that died with its socket

    private func board(_ session: URLSession) -> LiveSource { LiveSource(address: address, signIn: AppSignIn(tokens: Pocket()), session: session) }
    private func sent(_ name: String) -> [String?] { Door.sent.map { $0.request.value(forHTTPHeaderField: name) } }

    @Test func aPressGoesAgainWithTheNextSocketsKey() async throws {
        let source = board(Door.session(dead, (200, state)))
        await source.opens("Trailhead", key: "k1")
        async let pressed = source.press(.mark(.start, "T31"), signed: nil, project: "Trailhead")
        while Door.sent.isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        try await Task.sleep(for: .milliseconds(200))
        #expect(Door.sent.count == 1, "it waits: the dead key isn't tried again")
        await source.brings("k2", to: "Trailhead")
        #expect(try await pressed.project.name == "Trailhead")
        #expect(sent("x-board-key") == ["k1", "k2"])
        #expect(sent("x-board-key-wait") == ["1", nil])
        #expect(Set(sent("x-board-press")).count == 1, "one press, however often it is sent")
    }
    @Test func withNoNewKeyNothingIsSentAgain() async {
        let source = board(Door.session(dead, (200, state)))
        await source.opens("Trailhead", key: "k1", wait: 0.3)
        await #expect(throws: BoardError.refused("The board is reconnecting. Nothing was sent.")) { try await source.press(.mark(.start, "T31"), signed: nil, project: "Trailhead") }
        #expect(Door.sent.count == 1)
    }
    @Test func wordsGoWithoutANewKeyAsThePageSendsThem() async throws {
        let source = board(Door.session(dead, (200, state)))
        await source.opens("Trailhead", key: "k1", wait: 0.3)
        _ = try await source.press(.mark(.archive, "Q14"), signed: nil, project: "Trailhead")
        #expect(sent("x-board-key-wait") == ["1", nil])
        #expect(Set(sent("x-board-press")).count == 1)
    }
    @Test func aPressForAProjectNoLongerShownDoesNotWait() async throws {
        let source = board(Door.session((200, state)))
        await source.brings("k1", to: "Trailhead")
        await source.opens("Harbor", key: "h1")
        _ = try await source.press(.mark(.start, "T31"), signed: nil, project: "Trailhead")
        #expect(sent("x-board-key") == ["k1"], "its own project's key")
        #expect(sent("x-board-key-wait") == [nil])
    }
}

/// Not approved yet is a step to do. Approved once and then removed is a failure, and says so.
@MainActor struct NotApprovedTests {
    private func shown(_ tokens: Pocket) throws -> ConnectFailure {
        let connect = Connect()
        connect.tokens = tokens; connect.address = BoardAddress("studio.example.ts.net"); connect.phase = .failed(.notApproved)
        return try #require(connect.failure)
    }
    @Test func theFirstTimeItIsTheNextStep() throws {
        let f = try shown(Pocket())
        #expect(f.next && f.scan && f.title == "Approve the app on studio" && f.command == "ringmaster phone")
        #expect(f.cause.contains("Safari") && !f.blocked.contains("phone"))
    }
    @Test func removedIsSaidAsRemoved() throws {
        let f = try shown(Pocket(["studio.example.ts.net": "t"]))
        #expect(!f.next && f.scan && f.title == "The app was removed on studio")
    }
}
