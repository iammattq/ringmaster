import Foundation

/// What Ideas, For you and In-market send, each as the web board sends it (board/src/model.tsx, core/types.d.ts BoardAction).
enum Press: Encodable, Equatable, Sendable {
    /// One item's answer. `rev` is the wording that was on screen, so the board can tell if it changed since.
    struct Answered: Encodable, Equatable, Sendable { var id: String; var text: String; var rev: String?; var images: [String] = [] }
    enum Made: String, Sendable { case idea = "makeIdea", task = "makeTask", study = "makeStudy" }
    enum Mark: String, Sendable { case read = "question-read", archive = "question-archive", unarchive = "question-unarchive", putAway = "question-dismiss", dismiss, start, drop }

    case answer(Answered)
    /// A look and the decide it shows, in one.
    case answers([Answered])
    case idea(text: String, images: [String])
    /// Straight to Queued, for the project's usual worker.
    case task(text: String, images: [String])
    /// A question about the work, which is answered in For you.
    case ask(text: String, images: [String])
    case reply(to: String, text: String, images: [String])
    case make(Made, from: String, option: String?)
    case mark(Mark, String)
    case pickUp(String, cards: [String])
    /// The first words on a To do note pick it up.
    case talk(note: String, text: String, images: [String])
    case settle(idea: String, on: String, option: String)
    /// The only thing that ends an idea, and putting one away for later.
    case done(String)
    case park(String)
    /// Deletes the idea, or one of its studies: `confirm` is the key of the list that was shown (DropConfirm.swift).
    case drop(String, study: String?, confirm: String)
    /// Puts away a Drop that failed.
    case keep(String)
    case report(String, act: String, text: String?)
    case release(version: String, lines: [String])
    case keepAdding(version: String)

    /// Whether the board may want a touch of the designer's key for it (core/board/actions.mjs touchOf): an approval, or a
    /// card made for a named worker.
    var mayNeedKey: Bool {
        switch self {
        case .answer, .answers: true
        case let .make(made, _, option): made != .idea && option != nil
        default: false
        }
    }

    /// Whether the board takes it only from the designer's own page, which it knows by the open socket's key. Words and
    /// marks go without it, but only the designer starts a note that isn't sorted yet.
    var needsSocket: Bool { switch self { case .mark(.start, _): true; case .idea, .task, .ask, .reply, .mark: false; default: true } }

    /// The items it answers.
    var answered: [String] { switch self { case let .answer(a): [a.id]; case let .answers(all): all.map(\.id); default: [] } }

    private struct Key: CodingKey, ExpressibleByStringLiteral {
        var stringValue: String; var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init(stringLiteral: String) { stringValue = stringLiteral }
        init?(intValue _: Int) { nil }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        func words(_ kind: String, _ text: String, _ images: [String]) throws {
            try c.encode(kind, forKey: "kind")
            if !text.isEmpty || kind == "question" { try c.encode(text, forKey: "text") }
            if !images.isEmpty { try c.encode(images, forKey: "images") }
        }
        switch self {
        case let .answer(a): try c.encode("answer", forKey: "kind"); try a.encode(to: encoder)
        case let .answers(all): try c.encode("answers", forKey: "kind"); try c.encode(all, forKey: "answers")
        case let .idea(text, images): try words("question", text, images); try c.encode(true, forKey: "brainstorm")
        case let .task(text, images): try words("task", text, images)
        case let .ask(text, images): try words("question", text, images)
        case let .reply(id, text, images): try words("question", text, images); try c.encode(id, forKey: "followUp")
        case let .make(made, from, option):
            try c.encode("question", forKey: "kind"); try c.encode(from, forKey: Key(stringValue: made.rawValue)); try c.encodeIfPresent(option, forKey: "option")
        case let .mark(mark, id): try c.encode(mark.rawValue, forKey: "kind"); try c.encode(id, forKey: "id")
        case let .pickUp(id, cards):
            try c.encode("idea-pickup", forKey: "kind"); try c.encode(id, forKey: "id"); if !cards.isEmpty { try c.encode(cards, forKey: "cards") }
        case let .talk(note, text, images): try words("idea-pickup", text, images); try c.encode(note, forKey: "id")
        case let .settle(idea, on, option):
            try c.encode("idea-option", forKey: "kind"); try c.encode(idea, forKey: "id"); try c.encode(on, forKey: "on"); try c.encode(option, forKey: "option")
        case let .done(id): try c.encode("idea-done", forKey: "kind"); try c.encode(id, forKey: "id")
        case let .park(id): try c.encode("idea-park", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode("later", forKey: "how")
        case let .drop(id, study, confirm):
            try c.encode("idea-drop", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encodeIfPresent(study, forKey: "study"); try c.encode(confirm, forKey: "confirm")
        case let .keep(id): try c.encode("idea-drop", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode(true, forKey: "keep")
        case let .report(id, act, text):
            try c.encode("feedback", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode(act, forKey: "act"); try c.encodeIfPresent(text, forKey: "text")
        case let .release(version, lines): try c.encode("release-go", forKey: "kind"); try c.encode(version, forKey: "version"); try c.encode(lines, forKey: "lines")
        case let .keepAdding(version): try c.encode("release-hold", forKey: "kind"); try c.encode(version, forKey: "version")
        }
    }
}
extension Press.Answered {
    private enum Keys: CodingKey { case id, text, rev, images }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(id, forKey: .id); try c.encode(text, forKey: .text); try c.encodeIfPresent(rev, forKey: .rev)
        if !images.isEmpty { try c.encode(images, forKey: .images) }
    }
}

/// The board did nothing with a press, because it needs the designer's key.
struct NeedsKey: Error {}

/// The calls beside `BoardSource`'s own that answering needs. Both sources have them.
protocol AnswerSource: BoardSource {
    /// Whether the board wants the designer's key for this press. Nothing is done by asking.
    func needsKey(_ press: Press, project: String) async throws -> Bool
    func press(_ press: Press, project: String) async throws -> BoardState
    /// What a Drop of this idea, or of one study of it, would delete now. Fails with why when it can't be dropped.
    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk
    /// Keeps a picture or a text with the project, and gives the path an answer names it by.
    func upload(_ data: Data, type: String, project: String) async throws -> String
    func file(_ file: BoardFile, project: String) async throws -> Data
    func reports(project: String) async throws -> [FeedbackReport]
    func quote(_ report: String, project: String) async throws -> FeedbackQuote
}

/// A picture the board holds: one a queue item names, or one that was sent with words.
struct BoardFile: Hashable, Sendable {
    enum From: String, Sendable { case item = "/api/file", attachment = "/api/attachment" }
    var path: String
    var from: From
}

extension LiveSource: AnswerSource {
    private struct Said: Decodable { var touch: Bool?; var image: String?; var reports: [FeedbackReport]? }

    private func ask(_ path: String, _ query: [String: String], project: String, body: Data? = nil, type: String = "application/json", keyed: Bool = false, timeout: Double = 20) async throws -> (Data, HTTPURLResponse) {
        let items = [URLQueryItem(name: "project", value: project)] + query.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = URLRequest(url: address.url(path, items), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        if let body { request.httpMethod = "POST"; request.httpBody = body; request.setValue(type, forHTTPHeaderField: "content-type") }
        if keyed, let key = keys[project] { request.setValue(key, forHTTPHeaderField: "x-board-key") }
        try await signIn.authorize(&request)
        return try await reply(to: request)
    }

    /// Fails unless the board says yes or no: a press that may need the key is never sent on a guess.
    func needsKey(_ press: Press, project: String) async throws -> Bool {
        let (data, http) = try await ask("/api/touch", [:], project: project, body: JSONEncoder().encode(press))
        let said: Said = try Self.read(data, http)
        guard let touch = said.touch else { throw BoardError.notRingmaster }
        return touch
    }
    func press(_ press: Press, project: String) async throws -> BoardState {
        if press.needsSocket { _ = try await newKey(project, not: nil, within: 5) } // the first socket may still be opening
        return try await send(.press(press), project: project)
    }
    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk {
        let (data, http) = try await ask("/api/idea-drop", ["id": id].merging(study.map { ["study": $0] } ?? [:]) { $1 }, project: project)
        return try Self.read(data, http)
    }
    func upload(_ data: Data, type: String, project: String) async throws -> String {
        let (reply, http) = try await ask("/api/upload", [:], project: project, body: data, type: type, timeout: 60)
        let said: Said = try Self.read(reply, http)
        guard let path = said.image else { throw BoardError.notRingmaster }
        return path
    }
    func file(_ file: BoardFile, project: String) async throws -> Data {
        let (data, http) = try await ask(file.from.rawValue, ["path": file.path], project: project, timeout: 60)
        guard http.statusCode == 200 else { let _: Said = try Self.read(data, http); throw BoardError.notRingmaster }
        return data
    }
    func reports(project: String) async throws -> [FeedbackReport] {
        let (data, http) = try await ask("/api/feedback", [:], project: project, keyed: true)
        let said: Said = try Self.read(data, http)
        return said.reports ?? []
    }
    func quote(_ report: String, project: String) async throws -> FeedbackQuote {
        let (data, http) = try await ask("/api/feedback-quote", ["id": report], project: project, keyed: true)
        return try Self.read(data, http)
    }
}

extension Board {
    enum Outcome: Equatable { case done; /** Nothing was sent: the board's page at this address takes it, with the key. */ case key(URL) }

    /// Does a press, unless the board wants the designer's key for it: then nothing is sent, and the answer is the page
    /// to open in Safari. A failed check sends nothing either. It goes to the project that was open when it was pressed.
    @discardableResult
    func press(_ press: Press, item: String? = nil, project: String? = nil) async throws -> Outcome {
        let project = project ?? self.project
        guard let source = source as? any AnswerSource else { throw BoardError.refused("This board can’t take answers.") }
        if press.mayNeedKey, let page = try await keyPage(press, item: item, project: project) { return .key(page) }
        // it may have come to need the key since it was asked about: the board did nothing with it
        do { take(try await source.press(press, project: project), project) } catch is NeedsKey { return .key(page(item, project: project)) }
        return .done
    }
    /// The page to finish a press on when it needs the key; nil when it doesn't.
    func keyPage(_ press: Press, item: String?, project: String) async throws -> URL? {
        guard press.mayNeedKey, let source = source as? any AnswerSource, try await source.needsKey(press, project: project) else { return nil }
        return page(item, project: project)
    }
    /// The board's own page, open on an item by the number the board knows it by. Safari has the key; the app never signs.
    func page(_ item: String?, project: String? = nil) -> URL {
        let at = address ?? BoardAddress("studio.example.ts.net")!
        return at.url("/", [URLQueryItem(name: "project", value: project ?? self.project)] + (item.map { [URLQueryItem(name: "open", value: ForYouItem.code($0))] } ?? []))
    }
    var answers: (any AnswerSource)? { source as? any AnswerSource }
}
