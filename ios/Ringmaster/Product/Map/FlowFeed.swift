import Foundation

/// `GET /api/flow` (core/board/flow.mjs): what `/api/state` leaves out, each card's way so far. `id=` once per card asked
/// for; none asks for all. The map reads it for its returns, a card's sheet for its history.
struct FlowFeed: Decodable, Equatable, Sendable {
    struct Last: Decodable, Equatable, Sendable { var at: String; var outcome: String }
    var cards: [String: CardHistory]
    /// The latest landing round.
    var last: Last?
}

struct CardHistory: Decodable, Equatable, Sendable {
    /// Sent back; `notice` ("rebase") when it was only told to take main in.
    struct Back: Decodable, Equatable, Sendable { var at: String; var why: String?; var notice: String? }
    struct Queued: Decodable, Equatable, Sendable { var at: String; var state: String }
    struct Round: Decodable, Equatable, Sendable {
        struct Step: Decodable, Equatable, Sendable { var step: String?; var secs: Double; var verdict: String? }
        var at: String
        var outcome: String
        var queuedAt: String?
        var started: String?
        var roundAt: String?
        var runs: [Step]
        var culprit: Bool
    }
    var backs: [Back]
    var queue: [Queued]
    var rounds: [Round]
    /// In the landing queue since, while it waits there.
    var queuedAt: String?
}
