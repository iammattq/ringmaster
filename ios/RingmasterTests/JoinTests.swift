import Foundation
import Testing
@testable import Ringmaster

/// Two ideas made one and taken back, by the web's own rules (board/src/ly1/shape/JoinPicker.tsx, test/t1031-find-ideas.test.ts).
@MainActor
struct JoinTests {
    private func idea(_ id: String, _ title: String, name: String? = nil, from: String = "brainstorm", dropped: Bool? = nil) -> Idea {
        var i = Idea(id: id, title: title, state: "active", at: "2026-12-24T14:00:00.000Z", name: name, from: from)
        i.dropped = dropped
        return i
    }
    private var state: BoardState {
        var s = SampleSource.state
        s.ideas = [idea("Q9", "Share a hike with someone"), idea("Q12", "Which map", name: "Offline map"), idea("Q120", "A louder bell"), idea("T31", "Badges for peaks", from: "todo"), idea("T32", "A widget", from: "todo"), idea("Q3", "Race a friend", dropped: true), idea("Q4", "Going now")]
        s.drops = ["Q4": .init()]; s.joined = [:]
        return s
    }
    private func board(_ s: BoardState = SampleSource.state) -> Board {
        let b = Board(source: SampleSource(), hello: Hello(computer: "studio", projects: s.projects.map { .init(name: $0.name) }), address: nil)
        b.take(s, s.project.name)
        return b
    }

    @Test(arguments: [
        ("Q9", "", ["Q12", "Q120", "T31", "T32"]), ("Q9", "MAP", ["Q12"]), ("Q9", "which offline", ["Q12"]), ("Q9", "q12", ["Q12"]), ("Q9", "12", ["Q12"]), ("Q9", "race", []), ("Q9", "zebra", []),
        ("T31", "", ["Q9", "Q12", "Q120"]),
    ]) func whatAnIdeaCanBeJoinedTo(_ id: String, _ typed: String, _ found: [String]) throws {
        let s = state
        #expect(s.joinable(try #require(s.idea(id)), typed).map(\.id) == found)
    }
    @Test func aDroppedOneIsNotJoinedNorIsAnyOnAnOlderBoard() throws {
        var s = state
        #expect(try ["Q9", "T31", "Q3", "Q4"].map { try #require(s.idea($0)).canJoin(on: s) } == [true, true, false, false])
        s.joined = nil
        #expect(!(try #require(s.idea("Q9")).canJoin(on: s)))
    }
    @Test func undoIsOnTheNewestJoinOnlyWhileTheBoardAllowsIt() {
        var i = idea("Q9", "Share a hike")
        let first = Idea.Event(at: "1", text: "You joined “A” (Q1) to this", join: "Q1"), last = Idea.Event(at: "2", text: "You joined “B” (Q2) to this", join: "Q2"), again = Idea.Event(at: "1", text: "B, before", join: "Q2")
        i.joins = [.init(id: "Q1", at: "1"), .init(id: "Q2", at: "2", undo: true)]
        #expect([first, last, again, .init(at: "2", text: "Something else")].map(i.canUndo) == [false, true, false, false])
        i.joins = [.init(id: "Q1", at: "1"), .init(id: "Q2", at: "2")]
        #expect(!i.canUndo(last))
    }
    @Test func theBoardGetsWhatTheWebSends() throws {
        func json(_ p: Press) throws -> NSDictionary? { try JSONSerialization.jsonObject(with: JSONEncoder().encode(p)) as? NSDictionary }
        #expect(try json(.join("Q9", into: "Q12")) == ["kind": "idea-join", "id": "Q9", "into": "Q12"])
        #expect(try json(.unjoin("Q12")) == ["kind": "idea-unjoin", "id": "Q12"])
        #expect(Press.join("Q9", into: "Q12").needsSocket && Press.unjoin("Q12").needsSocket)
    }
    @Test func aRowThatWasJoinedSaysWhereItIs() throws {
        var s = state
        let was = try #require(s.ideas)
        s.ideas?.removeAll { $0.id == "Q9" }; s.joined = ["Q9": "Q12"]
        let moved = try #require(IdeaMoved.between(was, s).first).joined(on: s)
        #expect(moved.words == "now on “Offline map”"); #expect(moved.to == "Q12")
        s.joined = [:]
        #expect(try #require(IdeaMoved.between(was, s).first).joined(on: s).words == "no longer in Ideas")
    }

    @Test func twoAreJoinedAndTakenBack() async throws {
        let board = board(), desk = Desk(), was = try #require(board.state)
        desk.draft("idea-Q9", in: board.project).text = "Half written"
        #expect(try await board.press(.join("Q9", into: "Q14"), item: "Q9") == .done)
        await desk.joined([try #require(was.idea("Q9")), try #require(was.idea("Q14"))], on: board)
        let now = try #require(board.state), one = try #require(now.idea("Q9"))
        #expect(one.id == "Q14"); #expect(now.ideas?.count == (was.ideas?.count ?? 0) - 1)
        #expect(desk.draft("idea-Q14", in: board.project).text == "Half written"); #expect(desk.draft("idea-Q9", in: board.project).text.isEmpty)
        let line = try #require(one.events?.last)
        #expect(line.text == "You joined “Trail conditions from other hikers” (Q9) to this"); #expect(one.canUndo(line))
        #expect(IdeaChat.find("Q9", in: now)?.chat?.thread?.contains { $0.id == "Q9" } == true, "its words are in the one that is left")
        #expect(try await board.press(.unjoin("Q14"), item: "Q14") == .done)
        #expect(Set(board.state?.ideas?.map(\.id) ?? []) == Set(was.ideas?.map(\.id) ?? [])); #expect(board.state?.idea("Q9")?.id == "Q9")
        #expect(IdeaChat.find("Q14", in: board.state)?.chat == IdeaChat.find("Q14", in: was)?.chat)
    }
    /// The box goes along with its files, and a chat picked up from a To do note keeps its box by the note's number, whichever of the two it is.
    @Test(arguments: ["Q9", "Q14"]) func aHalfWrittenReplyGoesAlong(noted: String) async throws {
        var s = SampleSource.state
        let i = try #require(s.ideas?.firstIndex { $0.id == noted })
        s.ideas?[i].note = "T90"
        let board = board(s), desk = Desk(), two = try ["Q9", "Q14"].map { try #require(s.idea($0)) }
        func box(_ idea: Idea) -> Draft { IdeaChat.Talk.draft(IdeaChat.Talk.key(idea, in: board.project), desk) }
        box(two[0]).text = "Half written"; await box(two[0]).add(Data("notes".utf8), name: "notes.txt", to: SampleSource())
        s.ideas?.removeAll { $0.id == "Q9" }; s.joined = ["Q9": "Q14"]; board.take(s, s.project.name)
        await desk.joined(two, on: board)
        let left = box(two[1])
        #expect(left.text == "Half written" && left.attached.map(\.name) == ["notes.txt"] && box(two[0]).isEmpty)
    }
    /// Why it didn't go stands alone in the sheet, so it reads as a sentence.
    @Test func aFailedJoinIsASentence() {
        #expect([BoardError.offline, .notRunning, .refused("no idea Q99 on this board")].map { DropAsking.sentence(Desk.why($0)) }
            == ["This phone is offline.", "The board can’t be reached.", "No idea Q99 on this board."])
    }
    /// A refusal is the board's own words.
    @Test func aRefusedJoinSaysTheBoardsWords() async throws {
        await #expect(throws: BoardError.refused("no idea Q99 on this board")) { try await board().press(.join("Q9", into: "Q99")) }
    }
}
