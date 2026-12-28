import Foundation

/// Where the board comes from. Everything on screen reads through this, so the sample and the real board can't differ
/// in anything but their data.
protocol BoardSource: Sendable {
    func hello() async throws -> Hello
    func state(project: String?) async throws -> BoardState
    func usage() async throws -> Usage
    /// Each card's way so far; no ids is every card.
    func flow(project: String, ids: [String]) async throws -> FlowFeed
    /// A release's notes ("releases/v1.4.0") or a saved page of Knowledge, as Markdown; nil when there are none by that name.
    func notes(_ slug: String, project: String) async throws -> String?
    /// The live socket, for as long as it is read: it reconnects by itself.
    func live(project: String) -> AsyncStream<LiveEvent>
    /// Does a press, and answers with the board after it; nil when it is done and the board couldn't be read. The board does an
    /// `id` once, however often it comes.
    func send(_ action: BoardAction, id: UUID, project: String) async throws -> BoardState?
}
extension BoardSource {
    func send(_ action: BoardAction, project: String) async throws -> BoardState? { try await send(action, id: UUID(), project: project) }
}

enum LiveEvent: Equatable, Sendable {
    case up
    case down
    case message(LiveMessage)
    /// This phone was removed from the approved ones: it connects again from the start.
    case removed
    /// The project isn't on the board any more; these are.
    case gone([String])
}

/// Why the board didn't answer, in the words a person can act on (Connect's failure screens are made from these).
enum BoardError: Error, Equatable {
    /// The phone itself has no connection.
    case offline
    /// No computer has this name on the private network, or the phone isn't on it.
    case noSuchComputer
    /// The computer has the name but didn't answer.
    case noAnswer
    /// The computer answered and Ringmaster didn't.
    case notRunning
    /// Something answered that isn't a board.
    case notRingmaster
    /// The board doesn't let this phone in yet.
    case notApproved
    /// The board said no, with its own words.
    case refused(String)
    /// This phone couldn't read or keep the app's approval. The board has said nothing.
    case phone(String)
}
