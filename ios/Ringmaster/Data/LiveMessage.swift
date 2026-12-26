import Foundation

/// One message of the board's live socket (core/types.d.ts LiveMessage).
enum LiveMessage: Decodable, Equatable, Sendable {
    /// Sent back with every press (`x-board-key`): only a connection the board has open knows it.
    case key(String)
    case state(BoardState)
    /// Every few seconds: the PM's vitals, fresh. The rest of the pulse is read by the card that shows it.
    case pulse(pm: PmVitals?)
    case cardChatDelta(id: String, text: String)
    /// A kind this version doesn't know: passed over.
    case unknown(String)

    private enum Keys: String, CodingKey { case type, key, state, live, id, text }
    private struct Live: Decodable { var pm: PmVitals? }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .type) {
        case "key": self = .key(try c.decode(String.self, forKey: .key))
        case "state": self = .state(try c.decode(BoardState.self, forKey: .state))
        case "pulse": self = .pulse(pm: try c.decode(Live.self, forKey: .live).pm)
        case "card-chat-delta": self = .cardChatDelta(id: try c.decode(String.self, forKey: .id), text: try c.decode(String.self, forKey: .text))
        case let other: self = .unknown(other)
        }
    }
}

/// A press, as `POST /api/action` takes it (core/types.d.ts BoardAction). Each card that adds a press adds its own here.
enum BoardAction: Encodable, Equatable, Sendable {
    case answer(id: String, text: String, rev: String?)
    /// A new idea: its first line starts a chat.
    case idea(text: String)
    // T1003, the card and station sheets
    /// `lines` are the ones its page showed, word for word: the board refuses a go for others.
    case releaseGo(version: String, lines: [String])
    /// Keep adding: the version, by its number in the plan, stays open for more work.
    case releaseHold(version: String)
    /// `command` is the one the confirm showed.
    case deployGo(version: String, command: String)
    case nudge(id: String)
    /// Park: out of the queue, back among the ideas.
    case unqueue(id: String)
    /// What Ideas, For you and In-market send (Actions.swift), with this phone's signature when it needs one.
    case press(Press, Signed? = nil)

    private enum Keys: String, CodingKey { case kind, id, text, rev, brainstorm, version, lines, command, signed }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case let .answer(id, text, rev):
            try c.encode("answer", forKey: .kind); try c.encode(id, forKey: .id); try c.encode(text, forKey: .text); try c.encodeIfPresent(rev, forKey: .rev)
        case let .press(press, signed): try press.encode(to: encoder); try c.encodeIfPresent(signed, forKey: .signed)
        case let .idea(text):
            try c.encode("question", forKey: .kind); try c.encode(text, forKey: .text); try c.encode(true, forKey: .brainstorm)
        case let .releaseGo(version, lines):
            try c.encode("release-go", forKey: .kind); try c.encode(version, forKey: .version); try c.encode(lines, forKey: .lines)
        case let .releaseHold(version): try c.encode("release-hold", forKey: .kind); try c.encode(version, forKey: .version)
        case let .deployGo(version, command):
            try c.encode("deploy-go", forKey: .kind); try c.encode(version, forKey: .version); try c.encode(command, forKey: .command)
        case let .nudge(id): try c.encode("nudge", forKey: .kind); try c.encode(id, forKey: .id)
        case let .unqueue(id): try c.encode("unqueue", forKey: .kind); try c.encode(id, forKey: .id)
        }
    }
}
