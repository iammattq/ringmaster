import Foundation
import Testing
@testable import Ringmaster

/// A board that answers from a list, and a sign-in that counts: no network.
private final class Fake: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var replies: [Result<(Int, String), URLError>] = []
    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        switch Self.replies.isEmpty ? .failure(URLError(.timedOut)) : Self.replies.removeFirst() {
        case let .success((status, body)):
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        case let .failure(e): client?.urlProtocol(self, didFailWithError: e)
        }
    }
    override func stopLoading() {}
}
private actor Paired: SignIn {
    private(set) var codes: [String] = []
    func authorize(_: inout URLRequest) async throws {}
    func pair(code: String, at _: BoardAddress) async throws { codes.append(code) }
}

@Suite(.serialized)
struct ConnectTests {
    private let address = BoardAddress("https://studio.example.ts.net/pair#ab12")!
    private let good = (200, #"{"computer":"studio","projects":[{"name":"Trailhead"}]}"#), no = (403, #"{"ok":false,"unpaired":true}"#)
    private func source(_ signIn: any SignIn, _ replies: [Result<(Int, String), URLError>]) -> LiveSource {
        Fake.replies = replies
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [Fake.self]
        return LiveSource(address: address, signIn: signIn, session: URLSession(configuration: c))
    }

    @Test func aScannedCodeOfAComputerThatIsNotThere() async {
        let paired = Paired()
        await #expect(throws: BoardError.noSuchComputer) { try await source(paired, [.failure(URLError(.cannotFindHost))]).hello() }
        #expect(await paired.codes.isEmpty, "the code is for a board that answered")
    }
    @Test func theCodePairsAPhoneTheBoardDoesNotKnow() async throws {
        let paired = Paired()
        let hello = try await source(paired, [.success(no), .success(good)]).hello()
        #expect(hello.computer == "studio")
        #expect(await paired.codes == ["ab12"])
    }
    @Test func aPhoneItKnowsNeedsNoCode() async throws {
        let paired = Paired()
        _ = try await source(paired, [.success(good)]).hello()
        #expect(await paired.codes.isEmpty)
    }
    @Test func untilThereIsASignIn() async {
        await #expect(throws: BoardError.notApproved) { try await source(NotSignedIn(), [.success(no)]).hello() }
    }
    @Test(arguments: [#"{"ok":true}"#, #"{"ok":true,"state":{"new":"shape"}}"#])
    func aPressThatWasDoneIsNotSentAgain(_ reply: String) async throws {
        let bare = #"{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z"}"#
        let state = try await source(NotSignedIn(), [.success((200, reply)), .success((200, bare))]).send(.idea(text: "Badges"), project: "Trailhead")
        #expect(state.project.name == "Trailhead")
        #expect(Fake.replies.isEmpty)
    }
}
