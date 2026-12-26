import SwiftUI

// What Knowledge, Metrics and Settings read beside the board's state: each a GET of its own, read when its page opens.

protocol PagesSource: Sendable {
    func documents(project: String) async throws -> Documents
    /// Every release that has notes, newest first.
    func releases(project: String) async throws -> [ReleaseNotes]
    /// The 30 days up to the computer's own today, or the calendar month ("2026-12").
    func month(_ month: String?) async throws -> Month
    func landed(project: String, month: String?) async throws -> Landed
    func phones() async throws -> Phones
    func computers() async throws -> Computers
    func keys(project: String) async throws -> Keys
    /// Offers this phone's key to the board. It only waits there: it counts once it is saved on the board's computer, as root.
    func offer(_ key: PressKey, project: String) async throws -> Keys
}

extension LiveSource: PagesSource {
    func documents(project: String) async throws -> Documents { try await get("/api/knowledge-docs", project: project) }
    func releases(project: String) async throws -> [ReleaseNotes] { ReleaseNotes.read(try await notes("releases/index", project: project) ?? "") }
    func month(_ month: String?) async throws -> Month { try await get("/api/month", query: Self.window(month)) }
    func landed(project: String, month: String?) async throws -> Landed { try await get("/api/landed", project: project, query: Self.window(month)) }
    func phones() async throws -> Phones { try await get("/api/devices") }
    func computers() async throws -> Computers { try await get("/api/computers") }
    func keys(project: String) async throws -> Keys { try await get("/api/press-keys", project: project) }
    func offer(_ key: PressKey, project: String) async throws -> Keys {
        struct Offer: Encodable { let id: String, publicKey: String, name = "iPhone app", alg = -7 } // -7: ES256
        let (data, http) = try await ask("/api/press-keys", [:], project: project, body: JSONEncoder().encode(Offer(id: key.id, publicKey: key.publicKey)))
        return try Self.read(data, http)
    }
    /// No `end`: the board then ends on its own day, which a phone in another time zone may not share.
    static func window(_ month: String?) -> [URLQueryItem] { month.map { [.init(name: "month", value: $0)] } ?? [] }
}

extension SampleSource: PagesSource {
    func documents(project: String) -> Documents { project == SamplePages.project ? SamplePages.documents : Documents(documents: []) }
    func releases(project: String) -> [ReleaseNotes] {
        project == SamplePages.project ? ReleaseNotes.read("# Releases\n\n- [v1.4.0](v1.4.0.md) · December 23, 2026 · 2 features, 1 fix\n- [v1.3.0](v1.3.0.md) · December 15, 2026 · 1 feature, 1 fix\n") : []
    }
    func month(_ month: String?) -> Month { SamplePages.month(month) }
    func landed(project: String, month: String?) -> Landed { SamplePages.landed(project, month) }
    func phones() -> Phones { SamplePages.phones }
    func computers() -> Computers { SamplePages.computers }
    func keys(project: String) -> Keys { SamplePages.keys(Launch.text("key")) }
    func offer(_ key: PressKey, project: String) -> Keys { SamplePages.keys("waiting") }
}

extension Board {
    func pages() throws -> any PagesSource {
        guard let pages = source as? any PagesSource else { throw BoardError.notRingmaster }
        return pages
    }
}

// MARK: Knowledge

/// A release in the board's list of notes (core/release-notes.mjs): "- [v1.4.0](v1.4.0.md) · December 23, 2026 · 2 features, 1 fix".
struct ReleaseNotes: Equatable, Sendable {
    let version: String, line: String
    static func read(_ index: String) -> [ReleaseNotes] {
        index.split(whereSeparator: \.isNewline).compactMap { $0.wholeMatch(of: #/-\s+\[([^\]]+)\]\([^)]*\)(?:\s*·\s*(.*?))?\s*/#).map { .init(version: String($0.1), line: String($0.2 ?? "")) } }
    }
}

struct Documents: Decodable, Equatable, Sendable {
    struct Domain: Decodable, Equatable, Sendable { var key: String; var name: String }
    var documents: [Document]
    /// The project's own list, in its order; nil when it has none.
    var domains: [Domain]?
}

struct Document: Decodable, Equatable, Sendable, Identifiable {
    struct Group: Decodable, Equatable, Sendable { var name: String; var note: String }
    struct Rule: Decodable, Equatable, Sendable {
        struct From: Decodable, Equatable, Sendable { var id: String }
        struct Next: Decodable, Equatable, Sendable { var wording: String }
        var name: String
        var group: String
        var text: String
        /// The day it stops ("2027-03-01"); "" when it doesn't.
        var ends: String
        /// The decisions it rests on: none for a rule that comes from the code.
        var from: [From]
        /// Its new wording, decided and not live yet.
        var next: Next?
    }
    struct Question: Decodable, Equatable, Sendable { var title: String; var text: String }
    var slug: String
    var subject: String
    var draft: Bool
    var intro: String
    /// What is wrong with its file when it can't be read; "" else.
    var error: String
    var groups: [Group]
    var rules: [Rule]
    var open: [Question]
    var domain: String?
    var id: String { slug }
}

// MARK: Reading a page

/// A page's own read: it says that it's reading or why it couldn't, and keeps what it has when a later read misses.
/// It reads only while its tab is the open one and the app isn't in the background.
struct Reading<Value: Sendable, Content: View>: View {
    let tab: AppTab
    /// What the read is about: another one starts from nothing.
    let of: String
    let waiting: String
    let failed: String
    var every: Duration?
    /// Between the parts of what it shows.
    var gap: CGFloat = 22
    let read: @MainActor (any PagesSource) async throws -> Value
    @ViewBuilder let content: (Value) -> Content

    private struct Key: Equatable { let of: String, tries: Int, on: Bool }
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scene
    @State private var got: (of: String, value: Value)?
    @State private var miss: (of: String, error: BoardError)?
    @State private var tries = 0

    private var on: Bool { session.nav.tab == tab && scene != .background }

    var body: some View {
        // a stack, not a group: a group would give the task to each of its parts, and read once for every one
        VStack(alignment: .leading, spacing: gap) {
            if let got, got.of == of { content(got.value) } else if let miss, miss.of == of {
                BrandCard {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(failed).font(.inter(16, .medium)).foregroundStyle(Color.ink)
                        Text(ConnectFailure(miss.error, computer: board.hello.computer).title + ".").font(.inter(14)).foregroundStyle(Color.muted)
                        Button("Try again") { self.miss = nil; tries += 1 }.buttonStyle(BrandButton(kind: .outline))
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            } else { Text(waiting).font(.inter(15)).foregroundStyle(Color.muted) }
        }
        .task(id: Key(of: of, tries: tries, on: on)) {
            guard on else { return }
            repeat {
                do { let value = try await read(board.pages()); if Task.isCancelled { return }; got = (of, value); miss = nil } catch {
                    if Task.isCancelled { return }
                    miss = (of, error as? BoardError ?? .noAnswer)
                }
                guard let every else { return }
                try? await Task.sleep(for: every)
            } while !Task.isCancelled
        }
    }
}
