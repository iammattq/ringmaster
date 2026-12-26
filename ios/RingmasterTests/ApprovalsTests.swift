import SwiftUI
import Testing
@testable import Ringmaster

/// The approvals that wait for one Face ID (T1034): the rules of the web board's tray, and what is signed and sent.
@MainActor struct ApprovalsTests {
    fileprivate static func board(_ keys: PhoneKeys = PhoneKeys()) async throws -> (Board, Asking) {
        let source = Asking(nil), board = Board(source: source, hello: try await source.hello(), address: BoardAddress("studio.example.ts.net")!)
        await source.write()
        await source.now(Self.asks())
        board.keys = keys; board.asks = { _, _ in Issue.record("nothing is signed at once"); return .no }
        board.open("Trailhead"); _ = await board.turn(to: "Trailhead")
        return (board, source)
    }
    /// D-1 to D-7 and L-1 wait, each at its first wording but for the ones named.
    fileprivate nonisolated static func asks(changed: Set<String> = [], gone: Set<String> = []) -> @Sendable (inout BoardState) -> Void {
        { s in
            let ids = (1...7).map { "D-\($0)" }
            s.queue.decide = ids.filter { !gone.contains($0) }.map { Decision(id: $0, title: "Question \($0)", q: "Which?", rec: "Merge", options: ["Merge", "Not yet"]) }
            s.queue.look = [Look(id: "L-1", what: "New colours")]
            s.cardRevs = Dictionary(uniqueKeysWithValues: (ids + ["L-1"]).map { ($0, changed.contains($0) ? "new" : "old") })
        }
    }
    private func board(_ keys: PhoneKeys = PhoneKeys()) async throws -> (Board, Asking) { try await Self.board(keys) }
    private func entry(_ ids: String...) -> Approvals.Entry { Self.entry(ids) }
    fileprivate static func entry(_ ids: [String]) -> Approvals.Entry {
        .init(item: ids[0], answers: ids.map { .init(id: $0, text: $0.hasPrefix("L") ? "Good" : "Merge", rev: "old") },
              lines: ids.map { .init(id: $0, title: "A question", words: $0.hasPrefix("L") ? "Good" : "Merge", question: "q") }, folder: "Trailhead")
    }
    private func ids(_ list: [Approvals.Entry]) -> [String] { list.map(\.id) }

    // MARK: the list

    @Test func fiveCanWait() async throws {
        let (board, _) = try await board(), list = Approvals()
        for n in 1...5 { #expect(list.add(entry("D-\(n)"), on: board)) }
        #expect(!list.add(entry("D-6"), on: board) && list.places(in: board) == 5)
        #expect(list.said(in: "Trailhead")?.text == "Only 5 approvals can wait, so “Merge” on A question didn’t go in. Send them or take one out first.")
        list.take(entry("D-2"), in: "Trailhead")
        #expect(list.said(in: "Trailhead") != nil, "nothing but putting it away, or its going in, takes the line back")
        #expect(list.add(entry("D-6"), on: board) && list.said(in: "Trailhead") == nil)
        #expect(ids(list.entries(in: "Trailhead")) == ["D-1", "D-3", "D-4", "D-5", "D-6"])
    }
    @Test func aMergeWithItsPicturesIsTwo() async throws {
        let (board, _) = try await board(), list = Approvals()
        for n in 1...4 { list.add(entry("D-\(n)"), on: board) }
        #expect(!list.add(entry("L-1", "D-5"), on: board) && list.places(in: board) == 4)
        list.take(entry("D-1"), in: "Trailhead")
        #expect(list.add(entry("L-1", "D-5"), on: board) && list.places(in: board) == 5)
        let s = try #require(board.state)
        #expect(list.holds("L-1", in: s) && list.holds("D-5", in: s) && !list.holds("D-1", in: s))
    }
    @Test func theSameQuestionTakesItsFirstPressesPlace() async throws {
        let (board, _) = try await board(), list = Approvals()
        for n in 1...5 { list.add(entry("D-\(n)"), on: board) }
        var other = entry("D-2"); other.lines[0].words = "Merge as is"
        #expect(list.add(other, on: board) && list.places(in: board) == 5)
        #expect(list.entries(in: "Trailhead").filter { $0.id == "D-2" } == [other])
    }
    @Test func aChangedOneIsMarkedAndTakesNoPlace() async throws {
        let (board, source) = try await board(), list = Approvals()
        for n in 1...5 { list.add(entry("D-\(n)"), on: board) }
        await source.now(Self.asks(changed: ["D-1"], gone: ["D-2"])); _ = await board.turn(to: "Trailhead")
        #expect(list.stale(entry("D-1"), in: board) == Approvals.changed && list.stale(entry("D-2"), in: board) == Approvals.gone && list.stale(entry("D-3"), in: board) == nil)
        let state = try #require(board.state)
        #expect(list.places(in: board) == 3 && !list.holds("D-1", in: state), "it is back in For you")
        #expect(list.entries(in: "Trailhead").count == 5 && list.add(entry("D-6"), on: board) && list.add(entry("D-7"), on: board))
    }
    @Test func eachProjectHasItsOwnAndAnotherBoardHasNone() async throws {
        let (board, _) = try await board(), list = Approvals()
        list.add(entry("D-1"), on: board)
        #expect(list.entries(in: "Another").isEmpty)
        list.answered(["D-9"], in: "Trailhead"); #expect(list.entries(in: "Trailhead").count == 1)
        list.answered(["D-1"], in: "Trailhead"); #expect(list.entries(in: "Trailhead").isEmpty)
        list.add(entry("D-1"), on: board); list.empty(); #expect(list.entries(in: "Trailhead").isEmpty)
    }

    // MARK: sending

    @Test func oneFaceIDSignsExactlyTheLinesShown() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); list.add(entry("L-1", "D-2"), on: board)
        let shown = list.entries(in: "Trailhead").flatMap(\.lines), went = await list.send(board)
        #expect(ids(went) == ["D-1", "L-1 D-2"] && list.entries(in: "Trailhead").isEmpty && list.said(in: "Trailhead") == nil)
        #expect(keys.asked.count == 1)
        let sent = await source.sent, signed = try #require(sent.first?.signed), press = Press.tray((entry("D-1").answers + entry("L-1", "D-2").answers))
        #expect(sent.count == 1 && sent[0].press == press && keys.asked[0].message == PressKey.message(board: "https://studio.example.ts.net", payload: signed.payload))
        #expect(try Signing(.init(payload: signed.payload, allow: []), for: press, key: Shared.it.id, at: BoardAddress("studio.example.ts.net")!).lines == shown)
        #expect(board.state?.answers["D-1"] == "Merge" && board.state?.answers["L-1"] == "Good" && board.state?.answers["D-2"] == "Merge")
    }
    @Test func aChangedOneIsNotSentAndTheRestGo() async throws {
        let (board, source) = try await board(), list = Approvals()
        for n in 1...3 { list.add(entry("D-\(n)"), on: board) }
        await source.now(Self.asks(changed: ["D-2"], gone: ["D-3"])) // the phone hasn't heard
        #expect(ids(await list.send(board)) == ["D-1"])
        #expect(await source.sent.map(\.press) == [.tray(entry("D-1").answers)]); #expect(list.entries(in: "Trailhead").isEmpty)
        #expect(list.said(in: "Trailhead")?.text == "“Merge” on A question wasn’t sent. \(Approvals.changed).\n“Merge” on A question is out of the list. \(Approvals.gone).")
        list.hush("Trailhead"); #expect(list.said(in: "Trailhead") == nil)
    }
    @Test func oneThatChangesDuringFaceIDStopsThemAll() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board)
        keys.during = { await source.now(Self.asks(changed: ["D-2"])) }
        #expect(await list.send(board).isEmpty); #expect(await source.sent.isEmpty)
        #expect(ids(list.entries(in: "Trailhead")) == ["D-1"])
        #expect(list.said(in: "Trailhead")?.text == "“Merge” on A question wasn’t sent. \(Approvals.changed).\nThe rest wait: one Face ID signs the whole list, so send them again.")
    }
    @Test func aLineThatWasNotShownIsNeverSigned() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board)
        await source.write(title: "Another question")
        #expect(await list.send(board).isEmpty); #expect(await source.sent.isEmpty && keys.asked.isEmpty)
        #expect(list.entries(in: "Trailhead").isEmpty && list.said(in: "Trailhead")?.text == "“Merge” on A question wasn’t sent. \(Approvals.changed).", "its own line, and none of a whole send that would outlive it")
    }
    /// The very same lines, for another project than the sheet names.
    @Test func aTextForAnotherProjectIsNeverSigned() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        var other = entry("D-1"); other.folder = "Harbour"; list.add(other, on: board)
        #expect(await list.send(board).isEmpty); #expect(await source.sent.isEmpty && keys.asked.isEmpty)
        #expect(list.entries(in: "Trailhead").count == 1 && list.said(in: "Trailhead")?.text.contains("doesn’t show") == true)
    }
    @Test func closingFaceIDLeavesThemWaiting() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); keys.trouble = .cancelled
        #expect(await list.send(board).isEmpty); #expect(await source.sent.isEmpty)
        #expect(list.entries(in: "Trailhead").count == 1 && list.said(in: "Trailhead") == nil && !list.isSending("Trailhead"))
        keys.trouble = .failed("It is locked."); _ = await list.send(board)
        #expect(list.said(in: "Trailhead")?.text == "This phone couldn’t sign, so nothing was sent. It is locked. If Face ID was set up again, make a new key in Settings.")
    }
    @Test func whatTheBoardSaysIsSaidAndTheyStay() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board)
        await source.lose(.noAnswer); #expect(await list.send(board).isEmpty)
        #expect(list.said(in: "Trailhead")?.text == "The board couldn’t be reached. Nothing was sent." && keys.asked.isEmpty)
        await source.lose(nil); await source.refuse(BoardError.noAnswer); #expect(await list.send(board).isEmpty)
        #expect(list.said(in: "Trailhead")?.text.contains("may or may not have gone") == true)
        await source.refuse(BoardError.refused("The board didn't take this phone's signature: it was signed too long ago")); #expect(await list.send(board).isEmpty)
        #expect(list.said(in: "Trailhead")?.text == "The board didn't take this phone's signature: it was signed too long ago.")
        #expect(list.entries(in: "Trailhead").count == 1); #expect(await source.sent.isEmpty)
    }
    /// The board went away after it was read, and before Face ID: nothing can have gone, so it isn't said that it may have.
    @Test func aBoardThatIsLostBeforeFaceIDSentNothing() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); await source.whenAsked(nil, fails: .noAnswer)
        #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
        #expect(list.said(in: "Trailhead")?.text == "The board couldn’t be reached. Nothing was sent." && list.entries(in: "Trailhead").count == 1)
    }
    @Test func aListThatIsClosedMeanwhileAsksForNoFace() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); await source.whenAsked { await list.close() }
        #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
        #expect(list.entries(in: "Trailhead").count == 1 && list.said(in: "Trailhead") == nil)
        await source.whenAsked(nil); #expect(await list.send(board).count == 1)
    }
    /// Another project is opened before Face ID is up: it never comes up over that one, and the list waits in its own.
    @Test func anotherProjectOpenedMeanwhileAsksForNoFace() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        let other = try #require(board.projects.first { $0.name != "Trailhead" }?.name)
        list.add(entry("D-1"), on: board); await source.whenAsked { _ = await board.turn(to: other) }
        #expect(await list.send(board).isEmpty && keys.asked.isEmpty); #expect(await source.sent.isEmpty)
        #expect(board.project == other && list.entries(in: "Trailhead").count == 1 && !list.isSending("Trailhead") && list.said(from: other).isEmpty)
    }
    /// One that fails after its project was left is said where someone is, with the project's name, and put away there.
    @Test func whatWasNotSentIsSaidInAnyProject() async throws {
        let (board, source) = try await board(), list = Approvals()
        let other = try #require(board.projects.first { $0.name != "Trailhead" }?.name)
        list.add(entry("D-1"), on: board); await source.whenAsked({ _ = await board.turn(to: other) }, fails: .noAnswer)
        #expect(await list.send(board).isEmpty)
        #expect(list.said(from: other).map { $0.said(in: other) } == ["In Trailhead: The board couldn’t be reached. Nothing was sent."])
        #expect(list.said(from: "Trailhead").map { $0.said(in: "Trailhead") } == ["The board couldn’t be reached. Nothing was sent."])
        list.hush("Trailhead"); #expect(list.said(from: other).isEmpty)
    }
    /// What wasn't sent is said until it is put away or has gone: not until the next press, the next Take out or the next try.
    @Test func whatWasNotSentIsSaidUntilItHasGone() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board)
        await source.now(Self.asks(changed: ["D-2"])); #expect(await list.send(board).map(\.id) == ["D-1"])
        let said = "“Merge” on A question wasn’t sent. \(Approvals.changed)."
        #expect(list.said(in: "Trailhead")?.text == said)
        list.add(entry("D-3"), on: board); list.take(entry("D-3"), in: "Trailhead"); list.add(entry("D-4"), on: board)
        #expect(list.said(in: "Trailhead")?.text == said, "in and out")
        keys.trouble = .cancelled; _ = await list.send(board); keys.trouble = nil
        #expect(list.said(in: "Trailhead")?.text == said, "Face ID closed")
        #expect(await list.send(board).map(\.id) == ["D-4"]); #expect(list.said(in: "Trailhead")?.text == said, "another one went")
        var again = entry("D-2"); again.answers[0].rev = "new"
        list.add(again, on: board); #expect(list.said(in: "Trailhead")?.text == said, "it only waits again")
        #expect(await list.send(board).map(\.id) == ["D-2"]); #expect(list.said(in: "Trailhead") == nil)
    }
    /// The answer to a send was lost, and both had gone: what the next try finds takes the place of “Send again”.
    @Test func sendAgainGoesOnceItIsKnownThatTheyWent() async throws {
        let (board, source) = try await board(), list = Approvals()
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board)
        await source.refuse(BoardError.noAnswer); #expect(await list.send(board).isEmpty)
        #expect(list.said(in: "Trailhead")?.text.contains("Send again") == true)
        await source.now(Self.asks(gone: ["D-1", "D-2"])); #expect(await list.send(board).isEmpty)
        #expect(list.said(in: "Trailhead")?.text == "“Merge” on A question is out of the list. \(Approvals.gone).")
    }
    /// What is said of a whole send names none of them: it goes with the last one it is about that waited, sent or not.
    @Test(arguments: ["Nothing was sent", "may or may not have gone", "The rest wait"]) func aSendThatWorksEndsWhatWasSaidOfTheLast(_ words: String) async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        for n in 1...3 { list.add(entry("D-\(n)"), on: board) }
        switch words {
        case "Nothing was sent": await source.lose(.noAnswer)
        case "The rest wait": keys.during = { await source.now(Self.asks(changed: ["D-3"])) }
        default: await source.refuse(BoardError.noAnswer)
        }
        #expect(await list.send(board).isEmpty); #expect(list.said(in: "Trailhead")?.text.contains(words) == true)
        await source.lose(nil); await source.refuse(nil); keys.during = nil
        list.take(entry("D-3"), in: "Trailhead"); list.take(entry("D-2"), in: "Trailhead")
        #expect(list.said(in: "Trailhead")?.text.contains(words) == true, "D-1 still waits")
        #expect(await list.send(board).map(\.id) == ["D-1"])
        let left = words == "The rest wait" ? "“Merge” on A question wasn’t sent. \(Approvals.changed)." : nil
        #expect(list.said(in: "Trailhead")?.text == left, "one that is named stays")
    }
    @Test func takingTheLastOneOutEndsWhatWasSaidOfTheSend() async throws {
        let (board, source) = try await board(), list = Approvals()
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board)
        await source.lose(.noAnswer); _ = await list.send(board)
        list.take(entry("D-2"), in: "Trailhead"); await source.lose(nil); await source.refuse(BoardError.noAnswer); _ = await list.send(board)
        #expect(list.said(in: "Trailhead")?.text.contains("Nothing was sent") == false, "only what the last send said")
        list.take(entry("D-1"), in: "Trailhead"); #expect(list.said(in: "Trailhead") == nil)
    }
    /// The ones it was about needn't all be sent: one goes out as its question changed, and a merge goes with its look's answer.
    @Test func aLineOfAWholeSendIsOnlyAboutWhatWaits() async throws {
        let (board, source) = try await board(), list = Approvals()
        func fail() async { await source.lose(.noAnswer); _ = await list.send(board); await source.lose(nil) }
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board); await fail()
        await source.now(Self.asks(changed: ["D-2"])); #expect(ids(await list.send(board)) == ["D-1"])
        #expect(list.said(in: "Trailhead")?.text == "“Merge” on A question wasn’t sent. \(Approvals.changed).")
        list.hush("Trailhead"); await source.now(Self.asks())
        list.add(entry("L-1", "D-3"), on: board); await fail(); #expect(list.said(in: "Trailhead") != nil)
        list.answered(["D-3"], in: "Trailhead"); #expect(list.entries(in: "Trailhead").isEmpty && list.said(in: "Trailhead") == nil)
        list.add(entry("L-1", "D-3"), on: board); await fail()
        list.add(entry("D-3"), on: board); #expect(ids(await list.send(board)) == ["D-3"] && list.said(in: "Trailhead") == nil, "pressed again without its look")
    }
    /// Another board is opened during a send that then fails: that one's list is its own, and is told nothing of it.
    @Test func aSendOnTheLastBoardSaysNothingOnTheNext() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals(), next = entry("D-2")
        for fails in [BoardError.noAnswer, nil] {
            list.empty(); list.add(entry("D-1"), on: board)
            await source.whenAsked({ await MainActor.run { list.empty(); _ = list.add(next, on: board) } }, fails: fails)
            #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
            #expect(list.said(from: "Trailhead").isEmpty && ids(list.entries(in: "Trailhead")) == ["D-2"])
        }
    }
    /// The same goes for an answer that needs no Face ID.
    @Test func anAnswerThatNeedsNoFaceTakesItsLineBack() async throws {
        let (board, source) = try await board(), list = Approvals()
        list.add(entry("D-1"), on: board); await source.now(Self.asks(changed: ["D-1"])); _ = await list.send(board)
        list.answered(["D-2"], in: "Trailhead"); #expect(list.said(in: "Trailhead") != nil)
        list.answered(["D-1"], in: "Trailhead"); #expect(list.said(in: "Trailhead") == nil)
    }
    @Test func aPressDuringASendLeavesWhatWasSaid() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals(), late = entry("D-3")
        list.add(entry("D-1"), on: board); list.add(entry("D-2"), on: board)
        await source.now(Self.asks(changed: ["D-2"])); await source.whenAsked { await MainActor.run {
            _ = list.add(late, on: board); _ = list.add(late, on: board)
            #expect(list.said(in: "Trailhead")?.text.components(separatedBy: "being sent").count == 2, "said once")
        } }
        #expect(await list.send(board).map(\.id) == ["D-1"])
        let said = try #require(list.said(in: "Trailhead")?.text)
        #expect(said == "“Merge” on A question wasn’t sent. \(Approvals.changed).", "the press that came during it can be made again now")
    }
    /// Its key was taken off the board since: nothing is signed, and they stay to be answered in Safari.
    @Test func withoutItsKeyNothingIsSent() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), list = Approvals()
        list.add(entry("D-1"), on: board); keys.has = nil
        #expect(await list.send(board).isEmpty); #expect(await source.sent.isEmpty)
        #expect(list.said(in: "Trailhead")?.text.contains("doesn’t take this phone’s key any more") == true)
    }

    // MARK: from For you

    @Test func anApprovalInForYouWaitsInsteadOfFaceID() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(keys), desk = Desk(), before = desk.count(board)
        #expect(await desk.press(.answer(.init(id: "D-1", text: "Merge", rev: "old")), item: "D-1", label: "Merge", on: board) == nil)
        #expect(desk.held == nil && desk.word == nil && desk.asking == nil && keys.asked.isEmpty); #expect(await source.sent.isEmpty)
        #expect(ids(desk.approvals.entries(in: "Trailhead")) == ["D-1"] && desk.count(board) == before - 1 && !desk.cards(board).contains { $0.id == "D-1" })
        await desk.approve(board)
        #expect(await source.sent.count == 1); #expect(desk.approvals.entries(in: "Trailhead").isEmpty && keys.asked.count == 1)
    }
    /// A look with its merge, from the page that shows both.
    @Test func aLookAndItsMergeWaitAsOne() async throws {
        let (board, _) = try await board(), desk = Desk()
        #expect(await desk.press(.answers(entry("L-1", "D-1").answers), item: "D-1", label: "Merge", on: board) == nil)
        #expect(desk.approvals.places(in: board) == 2 && desk.approvals.entries(in: "Trailhead").count == 1)
    }
    /// A look's Good is kept until its merge is pressed. The look changed in between: both are read again, and the next try goes in.
    @Test func aLookThatChangedBeforeItsMergeIsReadAgainToo() async throws {
        let (board, source) = try await board(), desk = Desk()
        func look(changed: Set<String>) async throws {
            await source.now { s in Self.asks(changed: changed)(&s); s.queue.look[0].for = "D-1" }
            board.take(try await source.state(project: "Trailhead"), "Trailhead")
        }
        try await look(changed: [])
        let item = try #require(board.state?.forYou.first { $0.id == "L-1" })
        func both() throws -> Press {
            #expect(desk.answer("Good", to: "L-1", of: item, images: [], on: board) == nil, "the look is asked again")
            return try #require(desk.answer("Merge", to: "D-1", of: item, images: [], on: board))
        }
        desk.shown(["L-1"], board)
        let first = try both()
        try await look(changed: ["L-1"]); await source.say("The question has changed since this page showed it: read it again, then answer")
        #expect(await desk.press(first, item: "L-1", label: "Merge", on: board) == nil)
        #expect(desk.word?.failed == true && desk.draft("L-1", in: "Trailhead").first == nil && desk.approvals.entries(in: "Trailhead").isEmpty)
        await source.say(nil); await source.whenAsked(nil, fails: .noAnswer)
        let again = try both()
        #expect(again == .answers([.init(id: "L-1", text: "Good", rev: "new"), .init(id: "D-1", text: "Merge", rev: "old")]))
        #expect(await desk.press(again, item: "L-1", label: "Merge", on: board) == nil)
        #expect(desk.draft("L-1", in: "Trailhead").first?.rev == "new", "a board that can't be reached said nothing about the look")
        await source.whenAsked(nil)
        #expect(await desk.press(again, item: "L-1", label: "Merge", on: board) == nil && desk.approvals.places(in: board) == 2)
        await desk.approve(board)
        #expect(await source.sent.map(\.press) == [.tray(again.answers)]); #expect(desk.word == nil)
    }
    /// All that is sent is on the list: an answer that needs no signature is told beside the one that does, and so are the pictures.
    @Test func whatGoesWithALineIsShown() async throws {
        let (board, source) = try await board(), desk = Desk()
        let good = Press.Answered(id: "L-1", text: "Good", rev: "old", images: ["a.png"]), merge = Press.Answered(id: "D-1", text: "Merge", rev: "old", images: ["b.png", "c.png"])
        var no = merge; no.text = "Not yet:\nafter  lunch"
        for (signed, other, line, beside) in [(good, no, "With 1 image", "With 2 images"), (merge, good, "With 2 images", "With 1 image")] {
            await source.only([signed.id]); desk.approvals.empty()
            _ = await desk.press(.answers([signed, other]), item: "L-1", label: other.text, on: board)
            let e = try #require(desk.approvals.entries(in: "Trailhead").first)
            #expect(e.lines.map(\.id) == [signed.id] && e.beside == [other] && e.pictures(signed.id) == line && e.pictures(other.id) == beside)
        }
        #expect(Approvals.Entry.goes(no) == "Goes with it: “Not yet:\nafter  lunch” on D-1")
        #expect(entry("L-1", "D-1").beside.isEmpty && entry("D-1").pictures("D-1") == nil)
    }
    @Test func takenOutItIsBackInForYouWithItsWords() async throws {
        let (board, _) = try await board(), desk = Desk()
        desk.draft("D-1", in: "Trailhead").text = "after lunch"
        _ = await desk.press(.answer(.init(id: "D-1", text: "Merge: after lunch", rev: "old")), item: "D-1", label: "Merge", on: board)
        let waits = try #require(desk.approvals.entries(in: "Trailhead").first)
        desk.approvals.take(waits, in: "Trailhead")
        #expect(desk.cards(board).contains { $0.id == "D-1" } && desk.draft("D-1", in: "Trailhead").words == "after lunch")
    }
    @Test func withNoKeySavedItFinishesInSafariAndNothingWaits() async throws {
        let keys = PhoneKeys(); keys.has = nil
        let (board, source) = try await board(keys), desk = Desk()
        #expect(await desk.press(.answer(.init(id: "D-1", text: "Merge", rev: "old")), item: "D-1", label: "Merge", on: board) == URL(string: "https://studio.example.ts.net/?project=Trailhead&open=D-1")!)
        #expect(desk.approvals.entries(in: "Trailhead").isEmpty && desk.word?.page != nil); #expect(await source.sent.isEmpty)
    }
    @Test func pressedAsAnotherProjectOpensItWaitsInItsOwn() async throws {
        let (board, source) = try await board(), desk = Desk()
        let other = try #require(board.projects.first { $0.name != "Trailhead" }?.name)
        await source.whenAsked { _ = await board.turn(to: other) }
        _ = await desk.press(.answer(.init(id: "D-1", text: "Merge", rev: "old")), item: "D-1", label: "Merge", on: board)
        #expect(board.project == other && ids(desk.approvals.entries(in: "Trailhead")) == ["D-1"] && desk.approvals.entries(in: other).isEmpty)
        _ = await board.turn(to: "Trailhead"); #expect(desk.approvals.places(in: board) == 1)
    }
    @Test func pressedAsAnotherBoardOpensItWaitsNowhere() async throws {
        let (board, source) = try await board(), desk = Desk()
        await source.whenAsked { await desk.approvals.empty() }
        _ = await desk.press(.answer(.init(id: "D-1", text: "Merge", rev: "old")), item: "D-1", label: "Merge", on: board)
        #expect(desk.approvals.entries(in: "Trailhead").isEmpty && desk.word?.item == "D-1")
        let other = try #require(board.projects.first { $0.name != "Trailhead" }?.name); _ = await board.turn(to: other)
        #expect(desk.line(in: board)?.loose == true && desk.word?.said(in: other) == "In Trailhead: “Merge” on D-1 wasn’t signed, so nothing was sent.")
        _ = await board.turn(to: "Trailhead"); desk.settle(board); #expect(desk.word != nil, "a project of the same name on the new board says nothing about it")
    }
    @Test func aPermissionPromptShowsWhatItRuns() async throws {
        let (board, source) = try await board(), desk = Desk()
        await source.now { s in s.queue.run = [Run(id: "P-1", what: "Run a command", commands: ["git push origin main"], auto: "permission")] }; _ = await board.turn(to: "Trailhead")
        _ = await desk.press(.answer(.init(id: "P-1", text: "Allow", rev: board.state?.cardRevs?["P-1"])), item: "P-1", label: "Allow", on: board)
        #expect(desk.approvals.entries(in: "Trailhead").first?.commands == ["P-1": ["git push origin main"]])
    }
}

/// The list on screen.
extension ScreenTests { @MainActor struct ApprovalsSheetTests {
    private struct Page: View {
        @Environment(Session.self) private var session
        var body: some View { @Bindable var nav = session.nav; Color.canvas.sheet(item: $nav.sheet) { BoardSheet(kind: $0) } }
    }
    private func until(_ done: () -> Bool) async throws { for _ in 0..<100 where !done() { try await Task.sleep(for: .milliseconds(50)) } }

    private func shown(_ then: (Board, Asking, PhoneKeys, Session, UIViewController) async throws -> Void) async throws {
        let keys = PhoneKeys(), (board, source) = try await ApprovalsTests.board(keys), taps = Taps.shared.open, session = Session()
        Taps.shared.open = taps // another suite's may be waiting for one
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first), window = UIWindow(windowScene: scene)
        let root = UIHostingController(rootView: Page().environment(board).environment(session))
        window.rootViewController = root; window.makeKeyAndVisible()
        defer { root.dismiss(animated: false); window.isHidden = true }
        session.nav.desk.approvals.add(ApprovalsTests.entry(["D-1"]), on: board); session.nav.sheet = .approvals
        try await until { root.presentedViewController?.isBeingPresented == false }
        try await then(board, source, keys, session, root)
    }
    /// What VoiceOver would press, by its label. SwiftUI says nothing of its buttons until something like it is on.
    private func button(_ label: String, in view: UIView) async throws -> NSObject {
        typealias Switch = @convention(c) (Int32) -> Void
        let lib = dlopen((ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? "") + "/usr/lib/libAccessibility.dylib", RTLD_NOW)
        unsafeBitCast(try #require(dlsym(lib, "_AXSSetAutomationEnabled")), to: Switch.self)(1)
        func find(_ at: NSObject) -> NSObject? {
            if at.accessibilityLabel == label, at.accessibilityTraits.contains(.button) { return at }
            let n = at.accessibilityElementCount(), inside = n == NSNotFound ? [] : (0..<n).compactMap { at.accessibilityElement(at: $0) as? NSObject }
            for one in inside + ((at as? UIView)?.subviews ?? []) { if let found = find(one) { return found } }
            return nil
        }
        try await until { find(view) != nil }
        return try #require(find(view))
    }

    /// Another project opens before Face ID is up, as from a notification: the sheet goes, and nothing is signed over that one.
    @Test func anotherProjectOpenedClosesTheListThatWasSent() async throws {
        try await shown { board, source, keys, session, _ in
            let list = session.nav.desk.approvals, other = try #require(board.projects.first { $0.name != "Trailhead" }?.name)
            // open there and back again, so that it is the opening that stopped it, not where the board stands when Face ID is due
            await source.whenAsked { _ = await board.turn(to: other); try? await Task.sleep(for: .seconds(1.5)); _ = await board.turn(to: "Trailhead") }
            #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
            #expect(session.nav.sheet == nil && list.entries(in: "Trailhead").count == 1 && list.said(in: "Trailhead") == nil)
        }
    }
    /// The same when that one has approvals waiting too, so that the sheet stays open and shows those.
    @Test func anotherProjectWithItsOwnListStopsTheSendToo() async throws {
        try await shown { board, source, keys, session, _ in
            let list = session.nav.desk.approvals, other = try #require(board.projects.first { $0.name != "Trailhead" }?.name)
            list.add(ApprovalsTests.entry(["D-2"]), on: board, in: other)
            await source.whenAsked { _ = await board.turn(to: other); try? await Task.sleep(for: .seconds(0.5)); _ = await board.turn(to: "Trailhead") }
            #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
            #expect(session.nav.sheet == .approvals && list.entries(in: "Trailhead").count == 1 && list.entries(in: other).count == 1)
        }
    }
    /// The board answers while the sheet slides away, closed with its X, or by another sheet that takes its place.
    @Test(arguments: [true, false]) func aSheetOnItsWayOutAsksForNoFace(_ x: Bool) async throws {
        try await shown { board, source, keys, session, root in
            let list = session.nav.desk.approvals, sheet = try #require(root.presentedViewController), close = try await button("Close", in: sheet.view)
            await source.whenAsked { await MainActor.run {
                if x { #expect(close.accessibilityActivate()) } else { session.nav.sheet = .usage }
            }; try? await Task.sleep(for: .milliseconds(100)); await MainActor.run { #expect(sheet.viewIfLoaded?.window != nil, "it is still on screen") } }
            #expect(await list.send(board).isEmpty && keys.asked.isEmpty)
            try await until { session.nav.sheet != .approvals }
            #expect(session.nav.sheet == (x ? nil : .usage) && list.entries(in: "Trailhead").count == 1 && list.said(in: "Trailhead") == nil)
        }
    }
} }
