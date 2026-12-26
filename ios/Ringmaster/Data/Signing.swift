import Foundation

// What an approval asks this phone to sign, and the signing itself (T1013).

/// The board's answer about a press, before anything is done: whether it needs the designer's key, and what this app's is to
/// sign for it. Nothing to sign: the app's key isn't saved there, or the board is older than that. Safari takes it then.
struct Touch: Decodable, Equatable, Sendable {
    struct Sign: Decodable, Equatable, Sendable { var payload: String; /** The app keys the board has saved. */ var allow: [String] }
    var touch: Bool
    var sign: Sign?
    /// Why it can't be taken at all now, in Safari neither: its question changed, say.
    var refused: String?

    private enum Keys: CodingKey { case touch, sign, refused }
    init(touch: Bool, sign: Sign? = nil, refused: String? = nil) { self.touch = touch; self.sign = sign; self.refused = refused }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        touch = try c.decode(Bool.self, forKey: .touch); sign = try? c.decode(Sign.self, forKey: .sign); refused = try? c.decode(String.self, forKey: .refused)
    }
}

/// A press's signature, as the board takes it beside the press (core/types.d.ts).
struct Signed: Encodable, Equatable, Sendable {
    var payload: String, id: String, signature: String
    let kind = "app"
}

/// One text to sign: every approval in it, as the board wrote it down. One or several, all signed at once.
struct Signing: Equatable, Sendable {
    struct Line: Decodable, Equatable, Sendable {
        struct Pick: Decodable, Equatable, Sendable { var agent: String?; var model: String?; var effort: String? }
        var id: String?
        var title: String?
        /// What was pressed.
        var words: String
        /// A sum of the question's own words, which nobody can read: another one is another question.
        var question: String?
        var branch: String?
        var head: String?
        /// The questions this one took the place of: its answer is theirs too.
        var supersedes: [String]?
        var rule: String?
        /// A card made for a worker.
        var task: Bool?
        var pick: Pick?
    }
    let payload: String, board: String, host: String, key: String, /** Its folder on the computer, by name. */ project: String, lines: [Line]

    /// Only what was pressed is signed, and all of it can be shown: a line for something else, or with a part this app
    /// doesn't know, is refused.
    init(_ sign: Touch.Sign, for press: Press, key: String, at address: BoardAddress) throws {
        struct Text: Decodable { var v: Int; var project: String; var items: [Line] }
        let data = Data(sign.payload.utf8), raw = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        guard let raw, Set(raw.keys) == ["v", "project", "at", "nonce", "items"], let text = try? JSONDecoder().decode(Text.self, from: data), text.v == 1, !text.items.isEmpty,
              let items = raw["items"] as? [[String: Any]], items.allSatisfy({ Self.known.isSuperset(of: $0.keys) }), Self.are(text.items, items, of: press),
              let folder = text.project.split(separator: "/").last else {
            throw BoardError.refused("The board asked this phone to sign something else than you pressed. Nothing was signed or sent.")
        }
        payload = sign.payload; board = "https://\(address.host)"; host = address.host; self.key = key; project = String(folder); lines = text.items
    }
    /// `question` and `card` are sums of the question's and the card's words, which nobody can read.
    private static let known: Set = ["id", "title", "words", "question", "supersedes", "branch", "head", "card", "rule", "task", "pick"]
    private static func are(_ lines: [Line], _ raw: [[String: Any]], of press: Press) -> Bool {
        let said: [Press.Answered] = switch press { case let .answer(a): [a]; case let .answers(all), let .tray(all): all; default: [] }
        // a card for a worker says that alone, and names the worker of the option pressed: with an id it could pass as an answer
        if case let .make(_, _, option) = press {
            return lines.count == 1 && Set(raw[0].keys) == ["task", "words", "pick"] && lines[0].task == true && lines[0].words.wholeMatch(of: /A card made from [A-Za-z0-9-]+/) != nil
                && raw[0]["pick"] as? [String: String] == Options.worker(option ?? "")
        }
        return Set(lines.map(\.id)).count == lines.count && lines.allSatisfy { line in line.task == nil && said.contains { $0.id == line.id && read($0.text) == line.words } }
    }
    /// An answer's words as the board reads them (core/board/actions.mjs noImagesLine): files typed at its end aren't words.
    private static func read(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines).replacing(/(?:\n[ \t]*Images:[^\n]*)+$/, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// What iOS says while it asks for Face ID.
    var reason: String { lines.count == 1 ? "Sign “\(lines[0].short)”\(lines[0].id.map { " on \($0)" } ?? "")." : "Sign \(lines.count) approvals." }

    func signed(with keys: any PressKeys) async throws -> Signed {
        let signature = try await keys.sign(PressKey.message(board: board, payload: payload), for: host, reason: reason)
        return Signed(payload: payload, id: key, signature: signature.base64url)
    }
}

extension Signing.Line {
    var short: String { words.count > 60 ? words.prefix(60) + "…" : words }
    /// What else it lets happen, a line each.
    var more: [String] {
        [branch.map { "Branch \($0)" + (head.map { " at \($0.prefix(8))" } ?? "") },
         pick.flatMap { p in let w = [p.agent, p.model, p.effort].compactMap(\.self); return w.isEmpty ? nil : "For " + w.joined(separator: ", ") },
         rule != nil ? "It changes a rule the team works by" : nil,
         supersedes.flatMap { $0.isEmpty ? nil : "Also answers " + $0.joined(separator: ", ") }].compactMap(\.self)
    }
}

/// What came of showing it.
enum Hand: Equatable, Sendable { case signed(Signed), /** Closed: nothing is sent. */ no, /** To the board's page in Safari instead. */ page }

extension Board {
    enum Need: Equatable { case none, page(URL), sign(Signing) }
    /// What a press needs before it goes. Nothing is done by asking, and a failed check fails: it is never sent on a guess.
    func need(_ press: Press, item: String?, project: String) async throws -> Need {
        guard press.mayNeedKey, let source = answers else { return .none }
        let said = try await source.touch(press, project: project)
        guard said.touch else { return .none }
        if let why = said.refused { throw BoardError.refused(why) }
        let at = address ?? Self.sampleAddress
        guard let sign = said.sign, let key = keys.key(for: at.host), !key.changed, sign.allow.contains(key.id) else { return .page(page(item, project: project)) }
        return .sign(try Signing(sign, for: press, key: key.id, at: at))
    }
    /// Shows it, and signs it when the designer says so.
    func ask(_ signing: Signing) async -> Hand { await asks(signing) { [keys] in try await signing.signed(with: keys) } }
    static let sampleAddress = BoardAddress("studio.example.ts.net")!
}
