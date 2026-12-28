import Foundation
import Observation

/// The board on screen: the newest state of the project that is open, kept fresh by the live socket.
@Observable @MainActor
final class Board {
    let source: any BoardSource
    let hello: Hello
    /// The address it was reached at; nil for the sample.
    let address: BoardAddress?
    private(set) var state: BoardState?
    private(set) var usage: Usage?
    /// Every project the board has, kept while another one loads.
    private(set) var projects: [Project]
    /// Down for long enough to say so.
    private(set) var offline = false
    /// Why there's nothing to show yet.
    private(set) var failure: BoardError?
    private(set) var project: String
    /// The projects opened on this phone, the newest first (T1113). A name the board no longer has stays: it may come back.
    private(set) var visited: [String]
    /// What a card's host has said so far of the answer it is writing, by card (T1077).
    private(set) var streams: [String: String] = [:]
    /// Told when the board no longer lets this phone in.
    @ObservationIgnored var removed: () -> Void = {}
    @ObservationIgnored private var work: [Task<Void, Never>] = []
    @ObservationIgnored private var dropped: Task<Void, Never>?
    @ObservationIgnored private var rereading: Task<Void, Never>?

    private static let last = "board.project", visits = "board.visited"
    @ObservationIgnored private let store: UserDefaults

    init(source: any BoardSource, hello: Hello, address: BoardAddress?, store: UserDefaults = .standard) {
        self.source = source; self.hello = hello; self.address = address; self.store = store
        // `-visited Fieldnotes,Ledger`: what the sample was on before, the newest first
        let visited = address == nil ? Launch.text("visited").split(separator: ",").map(String.init) : store.stringArray(forKey: Self.visits) ?? []
        let names = hello.projects.map(\.name), kept = address == nil ? visited.first : store.string(forKey: Self.last)
        project = kept.flatMap { names.contains($0) ? $0 : nil } ?? names.first ?? ""
        projects = names.map { Project(name: $0) }
        // the one an app from before the visits remembered was a visit too
        self.visited = kept.map { Self.first($0, visited) } ?? visited
    }

    var isSample: Bool { address == nil }
    /// The sample's day never moves on.
    var now: Date { isSample ? When.date(state?.at ?? "") ?? .now : .now }
    /// What waits on the designer in the project that is open.
    var waiting: [Waiting] { state?.waiting ?? [] }
    /// The tab bar's dot: something waits here, or in another project.
    var needsYou: Bool { !waiting.isEmpty || others.contains { $0.waiting ?? 0 > 0 } }
    private var others: [Project] { projects.filter { $0.name != project } }
    /// The mark beside the project's name sums up the other projects, as the web's does (board/src/others.ts).
    var othersMark: StatusRing.State? {
        others.isEmpty ? nil : others.contains { $0.waiting ?? 0 > 0 || $0.blocked ?? 0 > 0 } ? .waiting : others.contains { $0.working == true } ? .working : .idle
    }

    /// The projects' names as a list that opens now shows them: the open one, those opened before it, then the rest as the board has them.
    var order: [String] {
        let names = projects.map(\.name), been = Self.first(project, visited).filter(names.contains)
        return been + names.filter { !been.contains($0) }
    }
    /// The projects in an order taken earlier. One that has gone since is left out, and a new one comes last.
    func projects(in order: [String]) -> [Project] {
        order.compactMap { name in projects.first { $0.name == name } } + projects.filter { !order.contains($0.name) }
    }
    private static func first(_ name: String, _ names: [String]) -> [String] { [name] + names.filter { $0 != name } }

    func start() {
        stop()
        failure = nil
        let project = project
        work = [
            Task { await load(project) },
            Task { for await event in source.live(project: project) { hear(event, project) } },
            Task {
                while !Task.isCancelled {
                    if let fresh = try? await source.usage() { usage = fresh }
                    try? await Task.sleep(for: .seconds(60))
                }
            },
        ]
    }
    var isListening: Bool { !work.isEmpty }
    func stop() { work.forEach { $0.cancel() }; work = []; dropped?.cancel(); dropped = nil; rereading?.cancel(); rereading = nil; offline = false }

    func open(_ name: String) {
        guard name != project else { return }
        project = name; state = nil; failure = nil; streams = [:]
        start()
    }

    /// Opens a project and reads it now. Whether this read worked: what was there before may be too old to show.
    func turn(to name: String) async -> Bool {
        open(name)
        return await load(name) && project == name && state != nil
    }

    func send(_ action: BoardAction) async throws {
        let project = project
        try await pressed(project) { try await source.send(action, project: project) }
    }
    /// Shows the board after a press. One that is done with no board to show, or that no one answered, is read for: it may be there.
    func pressed(_ project: String, _ press: () async throws -> BoardState?) async throws {
        do { if let new = try await press() { take(new, project) } else { reread(project) } } catch BoardError.noAnswer { reread(project); throw BoardError.noAnswer }
    }
    /// Reads the board until it answers, for as long as this project is open: another one is read as it opens.
    private func reread(_ project: String) {
        guard project == self.project else { return }
        rereading?.cancel()
        rereading = Task { [weak self] in
            var wait = 0.5
            while !Task.isCancelled, let self, project == self.project, await !self.load(project) { try? await Task.sleep(for: .seconds(wait)); wait = min(wait * 2, 5) }
        }
    }

    /// Silences an alarm, or lets its alerts come again. The board's next state says so too; until then its reply does.
    func silence(_ key: String, _ how: Silence) async throws {
        guard let source = source as? any AnswerSource else { throw BoardError.refused("This board can’t silence alerts.") }
        let project = project, until = try await source.silence(key, how, project: project)
        if project == self.project { state?.silences?[key] = until }
    }

    /// Whether the board answered.
    @discardableResult private func load(_ project: String) async -> Bool {
        do { take(try await source.state(project: project), project); return true } catch let e as BoardError {
            if e == .notApproved { removed() } else if state == nil, project == self.project { failure = e }
        } catch {}
        return false
    }

    /// The newest state wins, whichever way it came: a slow load never puts an older board back.
    func take(_ new: BoardState, _ project: String) {
        guard project == self.project, new.project.name == project else { return }
        if let have = state, let a = When.date(have.at), let b = When.date(new.at), b < a { return }
        // the one that opened is the one to open next time, and the newest visit
        if state == nil {
            visited = Self.first(project, visited)
            if !isSample { store.set(project, forKey: Self.last); store.set(visited, forKey: Self.visits) }
        }
        // a new answer starts with no words; the last one's stay until its line in the chat takes their place
        for (id, chat) in new.cardChats ?? [:] where streams[id] != nil && chat.waiting == true {
            let was = state?.cardChats?[id]
            if was?.waiting != true || was?.n != chat.n { streams[id] = nil }
        }
        state = new; projects = new.projects; failure = nil
    }

    func hear(_ event: LiveEvent, _ project: String) {
        guard project == self.project else { return }
        switch event {
        case .up: dropped?.cancel(); dropped = nil; offline = false
        case .down:
            // a moment's drop isn't worth a word
            if dropped == nil { dropped = Task { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { offline = true } } }
        case .message(.state(let s)): take(s, project)
        case .message(.pulse(let vitals)): state?.pm = vitals
        case let .message(.cardChatDelta(id, text)): streams[id] = text
        case .message: break
        case .removed: removed()
        case .gone(let names):
            projects = names.map { Project(name: $0) }
            if let first = names.first { open(first) }
        }
    }
}
