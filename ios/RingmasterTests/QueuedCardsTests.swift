import Foundation
import Testing
@testable import Ringmaster

private let now = When.date("2026-12-24T14:40:00.000Z")!
private typealias Tone = QueuedWait.Tone
private func at(_ stage: String, who: String? = nil, nobody: Bool? = nil) -> Ringmaster.Progress.At { .init(stage: Stage(rawValue: stage), who: who, nobody: nobody) }
/// The board of the web's own test (test/t1059-queue-list.test.ts), so the two are held to the same words. All made up.
private let s: BoardState = {
    var s = SampleSource.state
    s.next = []; s.answers = [:]; s.queueCards = nil
    s.queue = Queue(decide: [], look: [Look(id: "L-T6", what: "A sample")])
    s.progress = Ringmaster.Progress(stages: ["T1": at("queued"), "T2": at("briefed", nobody: true), "T3": at("building", who: "eng1"), "T4": at("review"), "T5": at("checks"), "T6": at("you"), "T7": at("landing"), "T8": at("briefed")])
    s.releases?.versions = [.init(version: "v0.2.0", status: "planned"), .init(version: "v0.3.0", status: "ready"), .init(version: "v0.4.0", status: "ready", mac: .init(state: "failed"))]
    s.completed?.releases = [.init(tag: "v0.1.0")]
    return s
}()
private func waits(_ ids: String..., in board: BoardState = s) -> QueuedWait { QueuedWait(.init(on: "cards", cards: ids), in: board) }
private func todo(_ id: String?, _ text: String = "", hold: Todo.Hold? = nil) -> Todo { Todo(at: "2026-12-24T12:00:00.000Z", text: text, id: id, hold: hold) }

struct QueuedWaitTests {
    @Test(arguments: [
        ("T1", Tone.grey, "not started"), ("T8", .grey, "not started"), ("T2", .grey, "not started, nobody on it"), ("T3", .blue, "being built"),
        ("T4", .green, "in review"), ("T5", .green, "in its PR checks"), ("T6", .green, "waiting for you"), ("T7", .green, "landing"), ("T99", .grey, "not on the board"),
    ]) fileprivate func aCard(id: String, tone: Tone, said: String) {
        let w = waits(id)
        #expect(w.words == "Waits for" && w.tags == [.init(name: id, tone: tone, said: "\(id), \(said)")] && w.more.isEmpty && w.said == "Waits for \(id), \(said)")
    }
    @Test func aCardStillQueuedIsNotStarted() {
        var b = s
        b.next = ["T6", "T4", "T98"].map { todo($0) }
        let w = waits("T6", "T3", "T4", "T98", in: b)
        #expect((w.tags + w.more).map(\.name) == ["T6", "T4", "T98", "T3"] && (w.tags + w.more).map(\.tone) == [.grey, .grey, .grey, .blue])
        #expect(w.said == "Waits for T6, not started; T4, not started; T98, not started; T3, being built")
    }
    /// Any open ask makes the stage `you`: the tag is as far as the work.
    @Test func aCardWithAnOpenAsk() {
        let question = Decision(id: "D-T30plan", title: "T30: which way?", q: "Which way?"), merge = Decision(id: "D-T30", title: "Merge it?", q: "Merge it?", branch: "feature/t30-sample")
        let look = Look(id: "L-T30", title: "See it", what: "See it")
        func tag(_ decide: [Decision], _ looks: [Look] = [], who: String? = nil, since: String? = nil, answers: [String: String] = [:]) -> QueuedWait.Tag {
            var b = s
            b.queue = Queue(decide: decide, look: looks); b.answers = answers
            b.progress = Ringmaster.Progress(stages: ["T30": at("you", who: who)], facts: ["T30": .init(since: since)])
            return waits("T30", in: b).tags[0]
        }
        let built = QueuedWait.Tag(name: "T30", tone: .green, said: "T30, waiting for you"), working = QueuedWait.Tag(name: "T30", tone: .blue, said: "T30, being built")
        #expect(tag([], [look]) == built && tag([merge], who: "eng1") == built)
        #expect(tag([question], who: "eng1", since: "2026-12-24T14:00:00.000Z") == built)
        #expect(tag([question], who: "eng1") == working && tag([question], [look], who: "eng1", answers: ["L-T30": "Needs work"]) == working)
        #expect(tag([question]) == .init(name: "T30", tone: .grey, said: "T30, not started"))
        // T300's look is not T30's, and neither is its branch
        #expect(tag([Decision(id: "D-T300", q: "Merge it?", branch: "feature/t300-sample")], [Look(id: "L-T300", what: "See it")], who: "eng1") == working)
    }
    @Test func askedAboutWhileBuiltComesFirst() {
        var b = s
        b.queue = Queue(decide: [Decision(id: "D-T6plan", title: "T6: which way?", q: "Which way?")], look: [])
        b.progress?.stages["T6"] = at("you", who: "eng1")
        #expect(waits("T4", "T5", "T6", in: b).tags.map(\.name) == ["T6", "T4"])
    }
    @Test func twoTagsAndTheRestBehindThePlus() {
        let four = waits("T7", "T4", "T3", "T1"), three = waits("T6", "T5", "T99"), two = waits("T4", "T3")
        #expect(four.tags.map(\.name) == ["T1", "T3"] && four.more.map(\.name) == ["T4", "T7"])
        #expect(four.said == "Waits for T1, not started; T3, being built; T4, in review; T7, landing")
        #expect(three.tags.map(\.name) == ["T99", "T5"] && three.more.map(\.name) == ["T6"])
        #expect(two.tags.map(\.name) == ["T3", "T4"] && two.more.isEmpty)
        #expect(waits("T8", "T2", "T1").tags.map(\.name) == ["T8", "T2"]) // as far as each other: the hold's own order
    }
    @Test(arguments: [
        ("v0.2.0", Tone.grey, "not ready to release"), ("v0.3.0", .green, "ready to release"), ("v0.4.0", .grey, "not ready to release"), ("v0.1.0", .green, "released"),
        ("v9.9.9", .grey, "not ready to release"), ("v0.3", .green, "ready to release"), ("v0.1", .green, "released"),
    ]) fileprivate func aVersion(name: String, tone: Tone, said: String) {
        let w = QueuedWait(.init(on: "version", version: name), in: s)
        #expect(w.words == "Waits for" && w.tags == [.init(name: name, tone: tone, said: "\(name), \(said)")] && w.said == "Waits for \(name), \(said)")
    }
    @Test func amberIsForTheDesigner() {
        for (on, words, tone) in [("you", "Waits for you", Tone.amber), ("place", "Waits its turn", .grey), ("other", "On hold", .grey), ("something new", "On hold", .grey)] {
            let w = QueuedWait(.init(on: on), in: s)
            #expect(w.words == nil && w.tags == [.init(name: words, tone: tone, said: words)] && w.said == words)
        }
        for (on, words) in [("next", "Starts next"), ("ready", "Ready")] {
            let w = QueuedWait(.init(on: on), in: s)
            #expect(w.words == words && w.tags.isEmpty && w.said == words)
        }
    }
}

struct QueuedCardTests {
    private func cards(_ b: BoardState) -> [QueuedCard] { StationCards(b, feed: nil, now: now).rows[0].map { QueuedCard($0, in: b, now: now) } }

    @Test func inTheQueuesOrderWithItsWords() {
        var b = s
        b.progress?.started = []; b.next = ["T20", "T21", "T22"].map { todo($0, "Its own words") }
        b.queueCards = ["T20": .init(title: "Sample T20", wait: .init(on: "cards", cards: ["T7", "T4", "T3", "T1"])), "T21": .init(title: "Sample T21", wait: .init(on: "next")), "T22": .init(title: "Sample T22", wait: .init(on: "you"))]
        let all = cards(b)
        #expect(all.map(\.label) == ["T20, Sample T20. Waits for T1, not started; T3, being built; T4, in review; T7, landing", "T21, Sample T21. Starts next", "T22, Sample T22. Waits for you"])
        #expect(all.allSatisfy { $0.opens && $0.time == "2\u{a0}h" && $0.timeSaid == "2 hours" })
    }
    /// A board from before `queueCards`: its own words, and only whether it is held.
    @Test func withoutTheServersSum() {
        var b = s
        b.next = [todo("T20", "T20: Its own words\nand more"), todo("T21", "", hold: .init(reason: "later")), todo("T22", "T22")]
        #expect(cards(b).map(\.label) == ["T20, Its own words. Ready", "T21, No title yet. On hold", "T22, No title yet. Ready"])
        b.queueCards = ["T20": .init(title: "", wait: .init(on: "ready"))]
        #expect(cards(b).first?.title == "Its own words")
    }
    /// Taken, and nobody on it: not ready for anyone, whatever the server's sum says.
    @Test func takenWithNobodyOnIt() {
        var b = s
        b.next = []; b.progress?.started = [.init(id: "T2", text: "T2: Its own words", at: "2026-12-24T12:00:00.000Z")]
        for known in [nil, ["T2": QueueCard(title: nil, wait: .init(on: "cards", cards: ["T3"]))]] {
            b.queueCards = known
            #expect(cards(b).map(\.label) == ["T2, Its own words. Not started: taken, and nobody is on it"])
            #expect(cards(b).map(\.wait) == [.init(words: "Nobody on it", said: "Not started: taken, and nobody is on it")])
        }
    }
    /// Taken up: not ready to start either; a card in the queue still is (test/t1089-map-ready.test.ts).
    @Test func takenUp() {
        var b = s
        b.next = [todo("T8", "Its own words")]; b.progress?.started = [.init(id: "T8", text: "Its own words", at: "2026-12-24T12:00:00.000Z")]
        #expect(cards(b).map(\.label) == ["T8, Its own words. Ready"])
        b.next = []
        #expect(cards(b).map(\.wait) == [.init(words: "Taken up", said: "Taken up")])
    }
    /// A card that can't be read is as if it weren't sent: the others and the rest of the state still load.
    @Test(arguments: [#"{"title":"Odd"}"#, #"{"title":"Odd","wait":null}"#, #"{"title":"Odd","wait":{}}"#, #"{"title":7,"wait":{"on":"you"}}"#, #"{"title":"Odd","wait":{"on":"cards","cards":"T3"}}"#, "null", "7"])
    func anOddCardIsNotSent(_ odd: String) throws {
        let b = try state(#""queueCards":{"T20":\#(odd),"T21":{"title":"Sample T21","wait":{"on":"you"}}}"#)
        #expect(b.queueCards == ["T21": .init(title: "Sample T21", wait: .init(on: "you"))])
        #expect(cards(b).map(\.label) == ["T20, Its own words. Ready", "T21, Sample T21. Waits for you"])
    }
    @Test(arguments: ["null", "[]", "7"]) func anOddListIsNoList(_ odd: String) throws {
        #expect(try state(#""queueCards":\#(odd)"#).queueCards == nil)
    }
    private func state(_ field: String) throws -> BoardState {
        try JSONDecoder().decode(BoardState.self, from: Data(#"{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[{"at":"2026-12-24T12:00:00.000Z","text":"Its own words","id":"T20"},{"at":"2026-12-24T12:00:00.000Z","text":"Its own words","id":"T21"}],"at":"2026-12-24T14:40:00.000Z",\#(field)}"#.utf8))
    }
    @Test func theStartOfItsWords() {
        #expect(QueuedCard.start("\n  F12a:  Two   words \nmore") == "Two words" && QueuedCard.start(nil) == "No title yet" && QueuedCard.start("T5: ") == "No title yet")
        #expect(QueuedCard.start("one two, three", most: 10) == "one two…" && QueuedCard.start("one two", most: 7) == "one two" && QueuedCard.start("one two", most: 3) == "one…")
        #expect(QueuedCard.start("unbroken", most: 4) == "unbr…")
    }
    @Test func timeInOneUnit() {
        func time(_ minutes: Double) -> [String] { let t = QueuedCard.time(now.addingTimeInterval(-minutes * 60).ISO8601Format(), now: now); return [t.0.replacing("\u{a0}", with: " "), t.1] }
        #expect([-3, 1, 59, 60, 119, 1439, 1440, 4000].map(time) == [["0 min", "0 minutes"], ["1 min", "1 minute"], ["59 min", "59 minutes"], ["1 h", "1 hour"], ["1 h", "1 hour"], ["23 h", "23 hours"], ["1 d", "1 day"], ["2 d", "2 days"]])
        #expect(QueuedCard.time(nil, now: now) == ("", ""))
    }
    @Test func aCardWithNoNumberHasNoSheet() {
        var b = s
        b.next = [todo(nil, "A thought")]
        #expect(cards(b).map(\.opens) == [false] && cards(b).map(\.title) == ["A thought"])
    }
}
