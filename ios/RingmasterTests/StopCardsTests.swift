import Foundation
import Testing
@testable import Ringmaster

private let now = When.date("2026-12-24T14:40:00.000Z")!
private func ago(_ minutes: Double) -> String { now.addingTimeInterval(-minutes * 60).ISO8601Format() }
private let asked = "please look at this one again, it has been bothering me for days and I would like the lamp to dim slowly when it gets dark outside, not all at once"
private func at(_ stage: String, _ who: String? = nil, step: Int? = nil, of steps: Int? = nil, outside: Bool? = nil, checks: String? = nil) -> Ringmaster.Progress.At {
    .init(stage: Stage(rawValue: stage), who: who, step: step, steps: steps, outside: outside, checks: checks.map { .init(state: $0) })
}
private func holder(_ kind: String, _ who: String, _ lead: String, _ minutes: Double, red: Bool? = nil) -> Holder { Holder(kind: kind, who: who, lead: lead, at: ago(minutes), red: red) }
/// The board of the web's own test (test/t1064-stop-lists.test.ts), so the two are held to the same words. All made up.
private let s: BoardState = {
    var s = SampleSource.state
    s.next = []; s.answers = [:]; s.inReview = []; s.inbox = [:]; s.watch = nil; s.queue = Queue(decide: [], look: [])
    let ids = ["T21", "T22", "T23", "T24", "T25", "T31", "T32", "T33", "T34", "T41", "T42", "T43", "T51", "T52", "T53", "T54"]
    s.progress = .init(stages: [
        "T21": at("building", "eng1", step: 2, of: 5), "T22": at("building", "eng2"), "T23": at("building", "eng3", step: 1, of: 3), "T24": at("building", "eng4"), "T25": at("building", "eng5"),
        "T31": at("review", "eng1"), "T32": at("you", "eng1"), "T33": at("review", "eng2"), "T34": at("review", "a session", outside: true),
        "T41": at("checks", checks: "running"), "T42": at("checks", checks: "failed"), "T43": at("checks", checks: "passed"),
        "T51": at("landing"), "T52": at("landing"), "T53": at("landing"), "T54": at("landing"),
    ], started: ids.map { .init(id: $0, text: "\($0): \(asked)", at: ago(300)) }, members: ["eng1": ["T21"], "eng2": ["T22"], "eng3": ["T23"], "eng4": ["T24"], "eng5": ["T25"]])
    s.waits = ["eng4": .init(kind: "blocked", text: "the sample folder is gone and nothing can be read", at: ago(8)), "eng5": .init(kind: "blocked", text: "its run ended badly (exit 1: usage limit reached)", at: ago(9))]
    s.holders = ["T21": holder("member", "eng1", "eng1 building", 50), "T51": holder("landing", "landing", "Landing · suite", 4), "T52": holder("landing", "landing", "In landing queue", 10),
                 "T53": holder("landing", "landing", "In landing queue", 20), "T54": holder("pm", "PM", "PM · landing failed", 30)]
    s.landingProgress = .init(cards: ["T51"], at: ago(4), step: "whole suite", stepAt: ago(3))
    s.nowLine = NowLine(text: "", waits: ["T21": "work", "T22": "work", "T23": "pc", "T24": "stop", "T25": "limit", "T31": "pm", "T32": "you", "T33": "pmLate", "T34": "work", "T41": "work", "T42": "stop", "T43": "pm",
                                         "T51": "work", "T52": "work", "T53": "work", "T54": "stop"], turns: ["T51", "T53", "T52"])
    s.cardTitles = .init(now: ["T21": "A lamp that dims at dusk"], landed: ["T61": "The door knows who knocks", "T91": "The grid has its own colour"])
    s.doneGroups = [
        .init(version: nil, status: "none", count: 2, cards: [.init(id: "T61", text: asked, at: ago(400)), .init(text: "A line with no number", at: ago(500))]),
        .init(version: "v2.4.0", status: "planned", count: 5, cards: [.init(id: "T71", text: asked, at: ago(600)), .init(id: "T72", text: asked, at: ago(700))]),
        .init(version: "v2.5.0", status: "planned", count: 1, cards: [.init(id: "T65", text: asked, at: ago(800))]),
    ]
    s.completed = .init(releases: [.init(tag: "v2.3.0", date: ago(1500)), .init(tag: "v2.2.0", date: ago(4500)), .init(tag: "v2.1.0", date: ago(9000))],
                        lines: [("v2.3.0", "\(asked) (T81)"), ("v2.3.0", "\(asked) (T82)"), ("v2.2.0", "\(asked) (T91)"), ("v2.2.0", "A lamp nobody numbered"), ("v2.1.0", "\(asked) (T92)"), ("v2.1.0", "A shade nobody numbered")]
                            .enumerated().map { .init(text: $1.1, id: "F\($0)", release: $1.0) })
    s.releases?.deploy = .init(next: .init(version: "v2.3.0", command: "sample deploy"), versions: ["v2.2.0": .init(deployedAt: ago(4000)), "v2.1.0": .init(deployedAt: ago(8000))])
    return s
}()
private func cards(_ station: Int, _ b: BoardState = s) -> [QueuedCard] { StationCards(b, feed: nil, now: now).rows[station].map { QueuedCard($0, at: station, in: b, now: now) } }
/// Each card's status at a stop; a tag with its colour.
private func said(_ station: Int, _ b: BoardState = s) -> [String: String] {
    Dictionary(uniqueKeysWithValues: cards(station, b).map { c in
        #expect(c.wait.said == (c.wait.words ?? "") + c.wait.tags.map(\.name).joined() && c.wait.more.isEmpty)
        return (c.number, c.wait.tags.first.map { "\($0.name) \($0.tone)" } ?? c.wait.said)
    })
}

struct StopStatusTests {
    @Test func inBuilding() {
        let want = ["T21": "Step 2 of 5", "T22": "", "T23": "Waits for the PC grey", "T24": "Blocked red", "T25": "Usage limit red"]
        #expect(said(1) == want)
        var b = s
        b.nowLine?.waits?["T21"] = "pm" // a question the PM has just got is no wait
        #expect(said(1, b) == want)
    }
    @Test func pastBuilding() {
        #expect(said(2) == ["T31": "Being reviewed", "T32": "Waits for you amber", "T33": "Waits for the PM grey", "T34": "Reviewed"])
        #expect(said(3) == ["T41": "Checks running", "T42": "Checks failed red", "T43": "Being reviewed"])
        #expect(said(4) == ["T51": "Landing now", "T52": "", "T53": "Next to land", "T54": "Landing failed red"])
    }
    /// Landing CI with what the server's nowLine makes of these cards (core/board/now-line.mjs).
    private func landing(_ facts: [String: String], _ line: NowLine, round: [String] = []) -> BoardState {
        var b = s
        let ids = Array((line.waits ?? [:]).keys)
        b.progress = .init(stages: ids.reduce(into: [:]) { $0[$1] = at("landing") }, facts: facts.mapValues { .init(waiting: .init(on: $0)) }, started: ids.map { .init(id: $0, text: asked, at: ago(300)) })
        b.holders = [:]; b.waits = [:]; b.nowLine = line
        b.landingProgress = round.isEmpty ? nil : .init(cards: round, at: ago(4))
        return b
    }
    @Test(arguments: [("paused", "paused", "Landing paused"), ("failing", "main", "Waits for a fix")]) func whenNothingCanLand(landing why: String, on: String, words: String) {
        let b = landing(["T53": on, "T52": "card", "T55": "checks"], NowLine(text: "", waits: ["T53": "other", "T52": "other", "T55": "checks", "T56": "checks"], turns: ["T53", "T52", "T55", "T56"], landing: why))
        #expect(said(4, b) == ["T53": "\(words) grey", "T52": "On hold grey", "T55": "Waits for checks grey", "T56": "\(words) grey"])
    }
    @Test func theNextToLandIsTheServersFirst() {
        func next(_ turns: [String]) -> [String: String] { said(4, landing(["T1": "pc", "T2": "pc"], NowLine(text: "", waits: ["T3": "work", "T1": "work", "T2": "work"], turns: turns), round: ["T3"])) }
        #expect(next(["T3", "T1", "T2"]) == ["T3": "Landing now", "T1": "Next to land", "T2": ""])
        #expect(next(["T3", "T2", "T1"]) == ["T3": "Landing now", "T1": "", "T2": "Next to land"])
    }
    @Test func anOlderBoardStillSaysWhatStopped() {
        var b = s
        b.nowLine = nil; b.cardTitles = nil
        #expect(said(3, b) == ["T41": "", "T42": "Checks failed red", "T43": ""])
    }
    @Test func aStoppedCardCountsFromItsStop() {
        var b = s
        b.watch = .init(people: ["eng2": .init(state: "idle", lastSeen: ago(70)), "eng3": .init(state: "idle", lastSeen: ago(70))])
        b.holders?["T22"] = holder("member", "eng2", "eng2 building", 90, red: true); b.holders?["T23"] = holder("member", "eng3", "eng3 · run lost", 20, red: true)
        #expect(Dictionary(uniqueKeysWithValues: cards(1, b).map { ($0.id, $0.timeSaid) }) == ["T21": "50 minutes", "T22": "1 hour", "T23": "20 minutes", "T24": "8 minutes", "T25": "9 minutes"])
        #expect(said(1, b)["T22"] == "Gone silent red" && said(1, b)["T23"] == "Stopped red")
        // sent back by the landing, and someone has been on it since
        b.progress?.facts = ["T54": .init(doneAt: ago(10))]
        #expect(cards(4, b).first { $0.id == "T54" }.map { $0.wait.said } == "Stopped") // its wait's kind, not its holder's
    }
    /// The state still loads with titles that can't be read.
    @Test(arguments: ["null", "[]", #"{"now":7}"#]) func oddTitlesAreNone(_ odd: String) throws {
        let b = try JSONDecoder().decode(BoardState.self, from: Data(#"{"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z","cardTitles":\#(odd)}"#.utf8))
        #expect(b.cardTitles == nil && b.project.name == "Trailhead")
    }
}

struct StopCardTests {
    @Test func itsFourThings() throws {
        let all = cards(1)
        #expect(all[0].label == "T21, A lamp that dims at dusk. Step 2 of 5" && all[0].time == "50\u{a0}min" && all[0].opens)
        #expect(all[1].title.hasPrefix("please look at this one again, ") && all[1].title.hasSuffix("…") && !all[1].label.hasSuffix(". ") && all[1].label.hasPrefix("T22, please"))
        #expect(all[2].label.hasSuffix(". Waits for the PC"))
        #expect(all.allSatisfy { !$0.label.contains("eng") })
    }
    @Test func theLastFourStopsHaveNoStatus() {
        #expect((5...8).allSatisfy { cards($0).allSatisfy { $0.wait.said.isEmpty && $0.opens } })
        #expect(cards(5).map(\.number) == ["T61", "", "T65"] && cards(5)[0].title == "The door knows who knocks" && cards(5)[0].time == "6\u{a0}h" && cards(5)[1].label == "A line with no number")
        #expect(cards(6).map(\.number) == ["T71", "T72"] && cards(7).map(\.number) == ["T81", "T82"] && cards(8).map(\.number) == ["T91", ""])
        let past = StationCards(s, feed: nil, now: now).plan.past.flatMap { StationCards.rows(of: $0, in: s, now: now) }.map { QueuedCard($0, at: 8, in: s, now: now) }
        #expect(past.last?.label == "A shade nobody numbered" && past.last?.time == "" && past.last?.number == "")
    }
    /// What the old rows showed: on the card's page.
    @Test func whatTheRowLeavesOut() throws {
        let held = StationCards(s, feed: nil, now: now)
        func facts(_ id: String) throws -> [String] { let at = try #require(held.row(id, in: s, now: now)); return at.row.facts(at: at.station, in: s, now: now).map { "\($0.name): \($0.value.replacing("\u{a0}", with: " "))" } }
        #expect(try facts("T21") == ["Where: Building · Step 2 of 5 · 50 min", "With: eng1"])
        #expect(try facts("T24") == ["Where: Building · Blocked · 8 min", "With: eng4", "Why: the sample folder is gone and nothing can be read"])
        #expect(try facts("T41") == ["Where: PR checks · Checks running"] && facts("T61") == ["Release: Not in a release yet"] && facts("T71") == ["Release: Planned for v2.4.0"])
        #expect(try facts("T81") == ["Release: In v2.3.0, tagged Dec 23"] && facts("T91") == ["Release: In v2.2.0, deployed Dec 21"])
        #expect(try #require(held.row("T22", in: s, now: now)).row.info?.title.hasSuffix("not all at once") == true) // the whole request
        var old = s
        old.nowLine = nil
        #expect(StationCards(old, feed: nil, now: now).row("T43", in: old, now: now)?.row.facts(at: 3, in: old, now: now).first?.value == "PR checks · Checking")
    }
    /// A number with a line in two versions: each row's page has its own words.
    @Test func twoLinesOfOneCard() throws {
        var b = s
        b.doneGroups = [.init(version: nil, status: "none", count: 1, cards: [.init(id: "T61", text: "First go (T61)")]), .init(version: "v2.4.0", status: "planned", count: 1, cards: [.init(id: "T61", text: "Its later fix (T61)")])]
        b.cardTitles?.landed = [:]
        let held = StationCards(b, feed: nil, now: now), rows = held.rows[5] + held.rows[6]
        #expect(Set(rows.map(\.id)).count == 2 && rows.map { $0.shown?.title } == ["First go", "Its later fix"] && rows.map(\.landed) == ["Not in a release yet", "Planned for v2.4.0"])
    }
    /// Its page stays its own while other cards land and when it goes into a version, whatever its place in the list is by then.
    @Test func anOpenLineIsFollowed() throws {
        func done(_ v: String?, _ ids: [String]) -> DoneGroup { .init(version: v, status: v == nil ? "none" : "planned", count: ids.count, cards: ids.map { .init(id: $0.isEmpty ? nil : $0, text: "Words of \($0)") }) }
        var b = s
        b.doneGroups = [done(nil, ["T61", ""]), done("v2.5.0", ["T65"])]
        let before = StationCards(b, feed: nil, now: now), was = before.rows[5] + before.rows[6]
        b.doneGroups = [done(nil, ["T66", "T67"]), done("v2.4.0", ["T65", "T61", ""])]
        let held = StationCards(b, feed: nil, now: now), found = was.map { held.row($0, in: b, now: now) }
        #expect(found.map { $0?.row.card } == ["T61", nil, "T65"] && found.allSatisfy { $0?.station == 6 && $0?.row.landed == "Planned for v2.4.0" })
    }
    /// A card that just merged has no line yet, and one only a member's list names no words: both open, with what the old rows said.
    @Test func aCardTheBoardHasNoLineFor() throws {
        var b = s
        b.progress?.stages["T21"] = at("merged", "eng1"); b.progress?.stages["T26"] = at("building", "eng6", step: 1, of: 2)
        b.progress?.members?["eng6"] = ["T26"]; b.cardTitles?.now?["T26"] = "A quieter door"
        let ready = try #require(cards(5, b).first), named = try #require(cards(1, b).first { $0.number == "T26" }), held = StationCards(b, feed: nil, now: now)
        #expect(ready.number == "T21" && ready.title == "A lamp that dims at dusk" && ready.opens && named.title == "A quieter door" && named.opens)
        #expect(try #require(held.row("T21", in: b, now: now)).row.facts(at: 5, in: b, now: now).map(\.name) == ["Where", "With"])
    }
    /// A card's own sheet says the version of the line its title is from: one that shipped, with a later line no version holds,
    /// and the other way round.
    @Test func itsSheetSaysItsTitlesVersion() throws {
        func group(_ v: String?, _ status: String, _ text: String) -> DoneGroup { .init(version: v, status: status, count: 1, cards: [.init(id: "T61", text: text + " (T61)")]) }
        func said(_ b: BoardState) throws -> [String] {
            let card = try #require(CardInfo("T61", in: b, now: now)), at = try #require(StationCards(b, feed: nil, now: now).row(of: card, in: b, now: now))
            return [card.title] + at.row.facts(at: at.station, in: b, now: now).map(\.value)
        }
        var b = s
        b.completed?.lines?.append(.init(text: "First go (T61)", id: "F61", release: "v2.3.0"))
        b.doneGroups = [group("v2.3.0", "shipped", "First go"), group(nil, "none", "Its later fix")]
        let tag = try #require(StationCards(b, feed: nil, now: now).plan.waiting.first { $0.tag == "v2.3.0" })
        #expect(try said(b) == ["First go", tag.words])
        b.doneGroups = [group("v2.4.0", "planned", "Its later fix"), group(nil, "none", "A third go")]
        #expect(try said(b) == ["Its later fix", "Planned for v2.4.0"])
        // the same words in two versions: the one the title is from
        b.doneGroups = [group("v2.3.0", "shipped", "First go"), group(nil, "none", "First go")]
        #expect(try said(b) == ["First go", tag.words])
    }
    /// Past the map's lanes, the stopped cards come first, each part in its own order; with as many as it has lanes, none moves.
    @Test(arguments: [(14, false), (15, true)]) func stoppedOnesFirstPastTheLanes(_ count: Int, _ first: Bool) {
        var b = s
        let ids = (0..<count).map { "T\(200 + $0)" }, bad = ["T205", "T213"], well = ids.filter { !bad.contains($0) }
        b.progress = .init(stages: Dictionary(uniqueKeysWithValues: ids.map { ($0, at("checks", checks: bad.contains($0) ? "failed" : "running")) }),
                           started: ids.map { .init(id: $0, text: asked, at: ago(300)) }, members: [:])
        #expect(cards(3, b).map(\.number) == (first ? bad + well : ids))
        #expect(Station.all(b, now: now)[3].cards.map(\.id) == (first ? bad + well : ids)) // the map's own order
    }
}
