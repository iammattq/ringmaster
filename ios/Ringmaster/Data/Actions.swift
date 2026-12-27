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
    /// What waited for Face ID, all in one (Product/Approvals.swift): the board refuses all of it when one of its questions changed.
    case tray([Answered])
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
    /// An answer on one of an idea's studies: on its look, or by the study's name with none up. Words and pictures go with it.
    case verdict(idea: String, on: Shown, Verdict, text: String, images: [String])
    enum Shown: Equatable, Sendable { case look(String), study(String) }
    enum Verdict: String, Sendable { case approve, refine, proceed }
    /// Takes back the newest answer on an idea's studies.
    case change(String)
    /// The build guide of turn `on`, its words as they were shown named by `digest`: another wording is refused.
    case guide(Guide, idea: String, on: String, digest: String)
    enum Guide: String, Sendable { case queue = "guide-queue", discard = "guide-discard" }
    /// Stops what a discovery worker is making, by its run.
    case stop(String)
    /// The designer's title for a chat; none gives the naming back to the agent.
    case rename(String, title: String)
    /// Makes two ideas one, and takes the newest join of an idea back.
    case join(String, into: String)
    case unjoin(String)
    /// Puts away a Drop that failed.
    case keep(String)
    /// A message in a card's chat, for its host; and the note its host wrote, for who builds the card. `scope`: it changes the brief.
    case cardChat(String, text: String)
    case cardNote(String, text: String, scope: Bool)
    case report(String, act: String, text: String?)
    case release(version: String, lines: [String])
    case keepAdding(version: String)

    /// Whether the board may want a touch of the designer's key for it (core/board/actions.mjs touchOf): an approval, or a
    /// card made for a named worker.
    var mayNeedKey: Bool {
        switch self {
        case .answer, .answers, .tray: true
        case let .make(made, _, option): made != .idea && option != nil
        default: false
        }
    }

    /// Whether the board takes it only from the designer's own page, which it knows by the open socket's key. Words and
    /// marks go without it, but only the designer starts a note that isn't sorted yet.
    var needsSocket: Bool { switch self { case .mark(.start, _): true; case .idea, .task, .ask, .reply, .mark, .cardChat, .cardNote: false; default: true } }

    /// The items it answers.
    var answered: [String] { answers.map(\.id) }
    var answers: [Answered] { switch self { case let .answer(a): [a]; case let .answers(all), let .tray(all): all; default: [] } }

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
        case let .tray(all): try c.encode("answers", forKey: "kind"); try c.encode(all, forKey: "answers"); try c.encode(true, forKey: "tray")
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
        case let .verdict(idea, on, how, text, images):
            try words("idea-verdict", text, images); try c.encode(idea, forKey: "id"); try c.encode(how.rawValue, forKey: "verdict")
            switch on { case let .look(id): try c.encode(id, forKey: "look"); case let .study(name): try c.encode(name, forKey: "study") }
        case let .change(id): try c.encode("idea-change", forKey: "kind"); try c.encode(id, forKey: "id")
        case let .guide(what, idea, on, digest):
            try c.encode(what.rawValue, forKey: "kind"); try c.encode(idea, forKey: "id"); try c.encode(on, forKey: "on"); try c.encode(digest, forKey: "digest")
        case let .stop(run): try c.encode("discovery-stop", forKey: "kind"); try c.encode(run, forKey: "id")
        case let .rename(id, title): try c.encode("idea-rename", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode(title, forKey: "title")
        case let .join(id, into): try c.encode("idea-join", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode(into, forKey: "into")
        case let .unjoin(id): try c.encode("idea-unjoin", forKey: "kind"); try c.encode(id, forKey: "id")
        case let .keep(id): try c.encode("idea-drop", forKey: "kind"); try c.encode(id, forKey: "id"); try c.encode(true, forKey: "keep")
        case let .cardChat(id, text): try words("card-chat", text, []); try c.encode(id, forKey: "id")
        case let .cardNote(id, text, scope): try words("card-note", text, []); try c.encode(id, forKey: "id"); try c.encode(scope, forKey: "scope")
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

/// How long an alarm's hourly alerts stop for, as the board counts it (core/board/silence.mjs). The alarm stays.
enum Silence: String, CaseIterable, Sendable {
    case hour = "1h", four = "4h", tomorrow, off
    static let choices = [Silence.hour, .four, .tomorrow]
    var label: String { switch self { case .hour: "Silence 1 hour"; case .four: "Silence 4 hours"; case .tomorrow: "Silence until tomorrow"; case .off: "Unsilence" } }
    /// The name the board keeps an alarm's silence by.
    static func key(_ alarm: Run) -> String { "Alarm:" + alarm.id }
    /// Whether this alarm can be silenced: the PM's own guard never is, as on the web, nor any on a board that can't.
    static func can(_ alarm: Run, on s: BoardState?) -> Bool { s?.silences != nil && alarm.auto != "pm-guard" }
    /// Until when, as the web writes it (board/src/ly1/SilenceActions.tsx): "16:15", or "tomorrow 08:00" when it isn't today.
    static func word(_ until: String, now: Date, in calendar: Calendar = .current) -> String {
        guard let end = When.date(until) else { return "" }
        let t = calendar.dateComponents([.hour, .minute], from: end), time = String(format: "%02d:%02d", t.hour ?? 0, t.minute ?? 0)
        return calendar.isDate(end, inSameDayAs: now) ? time : "tomorrow " + time
    }
}

/// The board did nothing with a press, because it needs the designer's key.
struct NeedsKey: Error {}

/// The calls beside `BoardSource`'s own that answering needs. Both sources have them.
protocol AnswerSource: BoardSource {
    /// Whether the board wants the designer's key for this press, and what this app's is to sign. Nothing is done by asking.
    func touch(_ press: Press, project: String) async throws -> Touch
    /// `signed`: this phone's signature for it, when it needed one.
    func press(_ press: Press, signed: Signed?, project: String) async throws -> BoardState
    /// What a Drop of this idea, or of one study of it, would delete now. Fails with why when it can't be dropped.
    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk
    /// Keeps a picture or a text with the project, and gives the path an answer names it by.
    func upload(_ data: Data, type: String, project: String) async throws -> String
    func file(_ file: BoardFile, project: String) async throws -> Data
    func reports(project: String) async throws -> [FeedbackReport]
    func quote(_ report: String, project: String) async throws -> FeedbackQuote
    /// Stops the hourly alerts of what has this key, or lets them come again. Until when; nil once they come again.
    func silence(_ key: String, _ how: Silence, project: String) async throws -> String?
    /// What was said in a card's chat, and what happened to the card.
    func cardChat(_ id: String, project: String) async throws -> CardThread
}
extension AnswerSource {
    func cardChat(_: String, project _: String) async throws -> CardThread { throw CardThread.tooOld }
    func silence(_: String, _: Silence, project _: String) async throws -> String? { throw BoardError.refused("This board can’t silence alerts.") }
}

/// A picture the board holds: one a queue item names, or one that was sent with words.
struct BoardFile: Hashable, Sendable {
    enum From: String, Sendable { case item = "/api/file", attachment = "/api/attachment" }
    var path: String
    var from: From
}

extension LiveSource: AnswerSource {
    private struct Said: Decodable { var image: String?; var reports: [FeedbackReport]?; var until: String? }

    func ask(_ path: String, _ query: [String: String], project: String, body: Data? = nil, type: String = "application/json", keyed: Bool = false, timeout: Double = 20) async throws -> (Data, HTTPURLResponse) {
        let items = [URLQueryItem(name: "project", value: project)] + query.map { URLQueryItem(name: $0.key, value: $0.value) }
        var request = URLRequest(url: address.url(path, items), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        if let body { request.httpMethod = "POST"; request.httpBody = body; request.setValue(type, forHTTPHeaderField: "content-type") }
        if keyed, let key = keys[project] { request.setValue(key, forHTTPHeaderField: "x-board-key") }
        try await signIn.authorize(&request)
        return try await reply(to: request)
    }

    /// Fails unless the board says yes or no: a press that may need the key is never sent on a guess.
    func touch(_ press: Press, project: String) async throws -> Touch {
        let (data, http) = try await ask("/api/touch", [:], project: project, body: JSONEncoder().encode(press))
        return try Self.read(data, http)
    }
    func press(_ press: Press, signed: Signed?, project: String) async throws -> BoardState {
        if press.needsSocket { _ = try await newKey(project, not: nil, within: 5) } // the first socket may still be opening
        return try await send(.press(press, signed), project: project)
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
    func cardChat(_ id: String, project: String) async throws -> CardThread {
        let (data, http) = try await ask("/api/card-chat", ["id": id], project: project)
        return try Self.read(data, http)
    }
    func silence(_ key: String, _ how: Silence, project: String) async throws -> String? {
        let (data, http) = try await ask("/api/silence", [:], project: project, body: JSONEncoder().encode(["key": key, "for": how.rawValue]))
        let said: Said = try Self.read(data, http)
        return said.until
    }
}

extension Board {
    enum Outcome: Equatable {
        case done
        /// Nothing was sent: the board's page at this address takes it, with the key.
        case key(URL)
        /// Nothing was sent: the designer closed what this phone was to sign.
        case unsigned
    }

    /// Does a press. When the board wants the designer's key for it, this phone's own signs it, once what it signs was shown
    /// and Face ID asked; without a key of its own nothing is sent, and the answer is the page to open in Safari. A failed
    /// check sends nothing either. It goes to the project that was open when it was pressed.
    @discardableResult
    func press(_ press: Press, item: String? = nil, project: String? = nil) async throws -> Outcome {
        let project = project ?? self.project
        switch try await need(press, item: item, project: project) {
        case .none: return try await send(press, signed: nil, item: item, project: project)
        case let .page(page): return .key(page)
        case let .sign(signing):
            switch await ask(signing) {
            case let .signed(signed): return try await send(press, signed: signed, item: item, project: project)
            case .no: return .unsigned
            case .page: return .key(page(item, project: project))
            }
        }
    }
    /// Sends a press that was asked about, with its signature if it needed one.
    func send(_ press: Press, signed: Signed?, item: String?, project: String) async throws -> Outcome {
        guard let source = answers else { throw BoardError.refused("This board can’t take answers.") }
        // it may have come to need the key since it was asked about: the board did nothing with it
        do { take(try await source.press(press, signed: signed, project: project), project) } catch is NeedsKey { return .key(page(item, project: project)) }
        return .done
    }
    /// The board's own page, open on an item by the number the board knows it by: Safari has the designer's passkey.
    func page(_ item: String?, project: String? = nil) -> URL {
        let at = address ?? Self.sampleAddress
        return at.url("/", [URLQueryItem(name: "project", value: project ?? self.project)] + (item.map { [URLQueryItem(name: "open", value: ForYouItem.code($0))] } ?? []))
    }
    var answers: (any AnswerSource)? { source as? any AnswerSource }
}
