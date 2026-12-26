import Foundation

/// POST /api/app-push (core/types.d.ts AppPush): where this app's notifications go, or that it wants none.
enum AppPush: Encodable, Equatable, Sendable {
    /// `replaces`: the browsers on this phone, whose own stop while the app's arrive; nil leaves them as they were said before.
    case on(token: String, sandbox: Bool, replaces: [String]?)
    case off

    private enum Keys: CodingKey { case token, sandbox, replaces, off }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .on(token, sandbox, replaces): try c.encode(token, forKey: .token); try c.encode(sandbox, forKey: .sandbox); try c.encodeIfPresent(replaces, forKey: .replaces)
        case .off: try c.encode(true, forKey: .off)
        }
    }
}

/// What notifications ask of the board, beside answering.
protocol NotifySource: AnswerSource {
    /// Whether the board has an Apple key to send with.
    func appPush(_ ask: AppPush) async throws -> Bool
    /// Stops a repeat alert for an hour.
    func silence(_ key: String, project: String) async throws
    func phones() async throws -> Phones
}

extension LiveSource: NotifySource {
    private struct Said: Decodable { var ok: Bool; var key: Bool? }
    private func tell(_ path: String, _ body: some Encodable) async throws -> Said {
        var request = URLRequest(url: address.url(path), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(body)
        try await signIn.authorize(&request)
        let (data, http) = try await reply(to: request)
        return try Self.read(data, http)
    }
    func appPush(_ ask: AppPush) async throws -> Bool { try await tell("/api/app-push", ask).key == true }
    func silence(_ key: String, project: String) async throws { _ = try await tell("/api/silence", ["project": project, "key": key, "for": "1h"]) }
}
