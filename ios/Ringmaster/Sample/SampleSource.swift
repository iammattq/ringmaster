import Foundation

/// A made-up board (a hiking log called Trailhead) from this app's own files: what the tests and pictures are made on,
/// and what Connect's "Look around with sample data" opens. Nothing leaves the phone. A press changes only what is in memory.
actor SampleSource: BoardSource {
    var board: BoardState
    /// The cards' chats, which the state says only the end of.
    var chats = SampleChats.threads
    /// Who hears what a card's host says as it writes it.
    private(set) var hears: AsyncStream<LiveEvent>.Continuation?
    private func hear(_ c: AsyncStream<LiveEvent>.Continuation) { hears = c }
    init(_ board: BoardState = SampleSource.state) { self.board = board }

    static let state: BoardState = {
        guard let url = Bundle.main.url(forResource: "sample-state", withExtension: "json"), let data = try? Data(contentsOf: url) else { fatalError("the app has no sample-state.json") }
        do { return shown(try JSONDecoder().decode(BoardState.self, from: data)) } catch { fatalError("sample-state.json: \(error)") }
    }()
    /// `-study look`: a study of Q9 is up to look at, too.
    private static func shown(_ state: BoardState) -> BoardState {
        var s = state
        #if DEBUG
        if Launch.text("study") == "look", let i = s.ideas?.firstIndex(where: { $0.id == "Q9" }) {
            s.queue.look.insert(Look(id: "L-21", title: "A report with a photo", what: "A hiker can put one photo on a report. It fades with it.", link: "https://example.com/report-photo", study: true), at: 0)
            s.ideas?[i].prototype = .init(look: "L-21", study: "report-photo", title: "A report with a photo", url: "https://example.com/report-photo")
        }
        #endif
        return s
    }

    func hello() -> Hello { Hello(version: board.version, release: board.release, computer: "studio", projects: board.projects.map { .init(name: $0.name, pmRunning: true) }) }
    func usage() -> Usage {
        Usage(claude: .init(name: "Claude", limits: [.init(title: "Weekly", percent: 0.58, resetsAt: "2026-12-28T05:00:00.000Z")]),
              codex: .init(name: "Codex", limits: [.init(title: "Weekly", percent: 0.31, resetsAt: "2026-12-27T05:00:00.000Z")]),
              gemini: .init(name: "Gemini", limits: [.init(title: "Session", percent: 0.92, resetsAt: "2026-12-24T15:21:30.000Z")]))
    }
    func flow(project: String, ids: [String]) -> FlowFeed {
        guard project == board.project.name else { return FlowFeed(cards: [:]) }
        return FlowFeed(cards: ids.isEmpty ? Self.way.cards : Self.way.cards.filter { ids.contains($0.key) }, last: Self.way.last)
    }
    func notes(_ slug: String, project: String) -> String? { project == board.project.name ? Self.notes[slug] : nil }
    /// The other two projects are quiet: they have no cards of their own.
    func state(project: String?) -> BoardState {
        guard let project, project != board.project.name, let other = board.projects.first(where: { $0.name == project }) else { return board }
        return BoardState(project: other, projects: board.projects, queue: Queue(decide: other.waiting ?? 0 > 0 ? [Decision(id: "D-3", title: "Which notes go in the export?", q: "All of them, or only the starred ones.")] : [], look: []),
                          answers: [:], work: Work(people: []), todo: [], next: [], at: board.at, release: board.release)
    }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { c in c.yield(.up); if project == Self.state.project.name { Task { await hear(c) } } } }
    func send(_ action: BoardAction, id _: UUID, project: String) -> BoardState? {
        guard project == board.project.name else { return state(project: project) }
        switch action {
        case let .answer(id, text, _): board.answers[id] = text
        case let .idea(text): board.ideas?.insert(Idea(id: "Q\(20 + (board.ideas?.count ?? 0))", title: text, state: "active", at: board.at, badge: "Talking"), at: 0)
        // T1003. `now` is read first: Swift stops the app when a line reads the board while it changes it.
        case let .releaseGo(version, _):
            let now = board.at
            board.releases?.cut?.go = now
            if let i = board.releases?.versions?.firstIndex(where: { $0.version == version }) { board.releases?.versions?[i].go = now }
        case let .releaseHold(version):
            let now = board.at
            board.releases?.cut?.status = "planned"
            if let i = board.releases?.versions?.firstIndex(where: { $0.version == version }) { board.releases?.versions?[i].status = "planned"; board.releases?.versions?[i].held = now }
        case let .deployGo(version, _):
            let now = board.at
            board.releases?.deploy?.versions[version, default: .init()].deploying = now
        case let .nudge(id):
            if let i = board.next.firstIndex(where: { $0.id == id }) { var t = board.next.remove(at: i); t.hold = nil; board.next.insert(t, at: 0) }
        case let .unqueue(id):
            if let i = board.next.firstIndex(where: { $0.id == id }) { var t = board.next.remove(at: i); t.hold = nil; board.todo.append(t); board.progress?.stages[id] = nil }
        default: break
        }
        return board
    }
}

extension SampleSource {
    fileprivate static let way: FlowFeed = {
        typealias Card = CardHistory
        func taken(_ at: String) -> Card.Queued { .init(at: "2026-12-\(at):00.000Z", state: "taken") }
        func landed(_ day: String, _ queued: String, _ started: String, _ at: String, _ secs: Double) -> Card.Round {
            .init(at: "2026-12-\(day)T\(at):00.000Z", outcome: "landed", queuedAt: "2026-12-\(day)T\(queued):00.000Z", started: "2026-12-\(day)T\(started):00.000Z", roundAt: "2026-12-\(day)T\(started):00.000Z", runs: [.init(step: "whole suite", secs: secs, verdict: "green")], culprit: false)
        }
        return FlowFeed(cards: [
            "T42": Card(backs: [], queue: [taken("24T14:32")], rounds: []),
            "T44": Card(backs: [], queue: [taken("24T14:34")], rounds: []),
            "T45": Card(backs: [.init(at: "2026-12-24T14:36:00.000Z", why: "review")], queue: [taken("24T11:05")], rounds: []),
            "T39": Card(backs: [], queue: [taken("24T12:10")], rounds: []),
            "T41": Card(backs: [.init(at: "2026-12-24T13:20:00.000Z", why: nil, notice: "rebase")], queue: [taken("24T11:30")], rounds: []),
            "T40": Card(backs: [], queue: [taken("24T10:15")], rounds: []),
            "T38": Card(backs: [], queue: [taken("22T09:00")], rounds: [landed("22", "15:02", "15:06", "15:13", 388)]),
            "T37": Card(backs: [.init(at: "2026-12-22T12:40:00.000Z", why: "pictures")], queue: [taken("22T10:20")], rounds: [landed("22", "16:30", "16:31", "16:39", 402)]),
        ], last: .init(at: "2026-12-22T16:39:00.000Z", outcome: "landed"))
    }()

    fileprivate static let notes = [
        "releases/v1.4.0": """
        # v1.4.0

        ## Features

        - The forecast is for the time you set off, not for now. (T38)
        - A deleted hike can be put back for 30 days. (T37)

        ## Fixes

        - Place names on the map are larger. (T35)
        """,
        "releases/v1.3.0": """
        # v1.3.0

        ## Features

        - Maps for the places you pick are kept on the phone, so a trail opens without a signal. (T29)

        ## Fixes

        - A long trail’s name no longer hides its length. (T30)
        """,
    ]
}
