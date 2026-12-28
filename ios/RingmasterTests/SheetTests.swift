import Foundation
import Testing
@testable import Ringmaster

private let s = SampleSource.state
private let now = When.date("2026-12-24T14:40:00.000Z")!
/// The words with plain spaces, as they read.
private func plain(_ text: String?) -> String? { text?.replacing("\u{a0}", with: " ") }
private func card(_ id: String, _ board: BoardState = s) throws -> CardInfo { try #require(CardInfo(id, in: board, now: now)) }
private func json<T: Decodable>(_ text: String, as _: T.Type = T.self) throws -> T { try JSONDecoder().decode(T.self, from: Data(text.utf8)) }

struct SheetLaunchTests {
    @Test func named() {
        #expect(Nav.Sheet("usage") == .usage && Nav.Sheet("card:T42") == .card("T42") && Nav.Sheet("station:PR checks") == .station("PR checks") && Nav.Sheet("station:PR-checks") == .station("PR checks"))
        #expect(Nav.Sheet("") == nil && Nav.Sheet("card") == nil && Nav.Sheet("card:") == nil && Nav.Sheet("confetti") == nil)
    }
}

struct CardLineTests {
    @Test func spans() {
        #expect([0, 4.9, 60, 80, 600, 660, 2880].map { plain(CardLine.span($0)) } == ["0 min", "4 min", "1 h", "1 h 20 min", "10 h", "11 h", "2 d"])
    }
    @Test func clauses() {
        #expect(CardLine.clause("T5 step 2: the face, its tests (both themes)") == "step 2: the face")
        #expect(CardLine.clause("T5, T6: both at once") == "both at once")
        #expect(CardLine.clause("measuring first") == "measuring first")
    }
    @Test func everyPlace() throws {
        func line(_ id: String) -> String? { plain(CardLine.of(id, s, now: now)?.text) }
        #expect(line("T42") == "eng1 · step 3: writing the tests · 4 min ago")
        #expect(line("T45") == "eng3 · sent back · 4 min ago")
        #expect(line("T39") == "Look · waiting on you · 11 min")
        #expect(line("T41") == "Waiting for review · 9 min")
        #expect(line("T40") == "Tests on the PC · running · 14 min")
        #expect(line("T47") == "Waiting: after T42 lands · 28 h")
        #expect(line("T46") == nil && line("T38") == nil)
    }
    @Test func noWordForAWhile() {
        var old = s
        old.progress?.facts?["T42"]?.last?.at = "2026-12-24T13:20:00.000Z"
        #expect(plain(CardLine.of("T42", old, now: now)?.text) == "eng1 · no word for 1 h 20 min · step 3: writing the tests")
    }
    @Test func checksAndLanding() {
        var b = s
        func line(_ stage: Ringmaster.Progress.At, _ fact: Ringmaster.Progress.Facts) -> String? {
            b.progress?.stages["T40"] = stage; b.progress?.facts?["T40"] = fact
            return CardLine.of("T40", b, now: now)?.text
        }
        #expect(line(.init(stage: .checks, checks: .init(state: "failed", failed: ["Test suite", "links"])), .init()) == "Tests failed (and links)")
        #expect(line(.init(stage: .checks, checks: .init(state: "failed", failed: ["links"])), .init()) == "Checks failed: links")
        #expect(line(.init(stage: .checks, checks: .init(state: "running", pending: ["links"])), .init(suite: "none")) == "Checks running: links")
        #expect(line(.init(stage: .landing), .init(running: "rerun")) == "Approved · landing · rerunning failed tests")
        #expect(line(.init(stage: .landing), .init(waiting: .init(on: "reviewer"))) == "Approved · landing · waits for review")
        #expect(line(.init(stage: .landing), .init()) == "Approved · landing")
    }
    @Test func theTeamsRules() {
        #expect(HoldRule(.init(reason: "after T907, 4 harness cards being built", auto: .init(after: "T907", why: "H")))?.text == "Waits for a place: 4 Ringmaster cards run at once")
        #expect(HoldRule(.init(reason: "after T907, four harness cards being built", auto: .init(after: "T907", why: "H")))?.why == "4 Ringmaster cards run at once")
        #expect(HoldRule(.init(reason: "same core/a.mjs as T907", after: ["T907"]))?.text == "Waits for T907: both change core/a.mjs")
        #expect(HoldRule(.init(reason: "same core/a.mjs and bin/b as T907 and T908; stack on its branch", after: ["T907", "T908"]))?.text == "Waits for T907, T908: all change core/a.mjs and bin/b; stack on its branch")
        #expect(HoldRule(.init(reason: "same core/a.mjs as T907, and it needs its words", after: ["T907"])) == nil)
        #expect(HoldRule(.init(reason: "same idea as T907", after: ["T907"])) == nil)
        #expect(HoldRule(.init(reason: "after T42 lands")) == nil)
    }
}

struct CardInfoTests {
    @Test func building() throws {
        let c = try card("T42")
        #expect(c.place == .started && c.title == "Save a route while offline" && c.member == "eng1" && c.version == "v1.5.0" && c.stop == nil)
        #expect(c.status == "Working" && c.idea == nil)
        #expect(plain(c.holder?.text) == "Writing the tests · 8 min" && c.holder?.red == false)
        #expect(c.facts.first { $0.name == "Step" }?.value == "3 of 5")
        #expect(plain(c.facts.first { $0.name == "Last seen" }?.value) == "just now")
        #expect(plain(c.facts.first { $0.name == "On it" }?.value) == "8 min")
    }
    @Test func inReviewLandedAndQueued() throws {
        #expect(try card("T39").place == .review(you: true) && card("T41").status == "In review")
        #expect(try card("T41").idea == "Hike with friends, live")
        let done = try card("T38")
        #expect(done.title == "The forecast is for the time you set off")
        #expect(done.status == "Done" && done.line?.text == "Merged Dec 22" && done.stats?.cost == 11.42 && done.holder == nil)
        #expect(try card("T37").stats == nil)
        let held = try card("T47")
        #expect(held.status == "Queued" && held.stop == .init(label: "Waiting", why: "after T42 lands", tone: .hold))
        #expect(CardInfo("T999", in: s, now: now) == nil)
    }
    @Test func whyItStopped() throws {
        var b = s
        b.inbox?["eng1"] = .init(at: "2026-12-24T14:30:00.000Z", kind: "blocked", text: "T42: the map tiles need a key")
        #expect(plain(try card("T42", b).stop?.why) == "10 min ago: T42: the map tiles need a key")
        #expect(try card("T42", b).status == "Stopped")
        b.inbox?["eng1"]?.text = "waiting on the answer to Q3, as D12 and D-T783 say"
        #expect(try card("T42", b).stop?.label == "Blocked")
        b.inbox?["eng1"]?.text = "T50: something else"
        #expect(try card("T42", b).stop == nil)
        b.progress?.stages["T40"]?.checks = .init(state: "failed", failed: ["links"])
        #expect(try card("T40", b).stop?.label == "PR checks failed")
        b.holders?["T44"] = .init(kind: "member", who: "eng2", lead: "eng2 building", red: true)
        #expect(try card("T44", b).stop?.label == "eng2 silent")
    }
    @Test func holders() {
        #expect(plain(CardInfo.words(.init(kind: "landing", who: "CI", lead: "Landing", at: "2026-12-24T14:35:00.000Z", of: 6), now).text) == "Landing 5 of 6 min")
        #expect(CardInfo.words(.init(kind: "pm", who: "PM", lead: "Reviewing", at: "2026-12-24T14:00:00.000Z", late: 30), now).red)
        #expect(CardInfo.words(.init(kind: "pm", who: "PM", lead: "Reviewing"), now) == .init(text: "Reviewing", red: false))
    }
    @Test func whatItTook() {
        typealias S = Completed.Stats
        #expect([40_000, 2_100_000, 7_800_000].map(S.duration) == ["40s", "35m", "2h 10m"])
        #expect([0.04, 8.29, 12.4].map(S.money) == ["$0.04", "$8.29", "$12"])
        #expect(S.count(1_234_567) == "1,234,567" && S.model("claude-opus-5-5") == "Opus 5.5" && S.model("gpt-6") == "gpt-6")
    }
    @Test func aServersOwnFields() throws {
        let t: Todo = try json(#"{"at":"2026-12-23T09:00:00.000Z","text":"A\nMore","id":"T1","hold":{"reason":"after T2, 4 harness cards being built","after":["T2"],"at":"x","auto":{"after":"T2","why":"H"}},"agent":"claude","model":"claude-opus-5-6","effort":"high"}"#)
        #expect(t.hold?.auto == .init(after: "T2", why: "H") && t.pick == "Opus 5.6 · high")
        let h: Holder = try json(#"{"kind":"landing","who":"CI","lead":"Landing","at":"2026-12-24T14:35:00.000Z","of":6,"late":12.5}"#)
        #expect(h.of == 6 && h.late == 12.5)
    }
}

struct VersionPlanTests {
    @Test func linesInPlainWords() {
        #expect(ShippedLine("Fix: the map keeps its zoom (T34)") == .init("the map keeps its zoom (T34)"))
        #expect(ShippedLine("PR #21 merged (T20): larger text; ").text == "Larger text" && ShippedLine("T7: a, b (PR #28, T22+T23)").text == "A, b")
        #expect(ShippedLine("a, b (T22+T23, D12)").codes == ["T22", "T23"] && ShippedLine("Quiet (PR #46)").codes == ["PR #46"])
        #expect(ShippedLine.card("After T9, the map (D4, T12)") == "T12" && ShippedLine.card("No card") == nil)
    }
    @Test func whichVersionIsWhere() {
        let p = VersionPlan(s)
        #expect(p.next?.version == "v1.5.0" && p.later.map(\.version) == ["v1.6.0"])
        #expect(p.waiting.map(\.tag) == ["v1.4.0"] && p.live?.tag == "v1.3.0" && p.past.map(\.tag) == ["v1.2.0"])
        #expect(p.waiting.first?.heading == "The right forecast, and hikes you can put back" && p.waiting.first?.lines.count == 3)
    }
    @Test func withoutADeployCommandTheNewestWaits() {
        var b = s
        b.releases?.deploy = nil
        let p = VersionPlan(b)
        #expect(p.waiting.map(\.tag) == ["v1.4.0"] && p.live == nil && p.past.count == 2)
    }
    /// An older version put back over a newer one is the live one.
    @Test func theLatestDeployIsLive() {
        var b = s
        b.releases?.deploy?.versions["v1.2.0"]?.deployedAt = "2026-12-20T10:00:00.000Z"
        #expect(VersionPlan(b).live?.tag == "v1.2.0" && VersionPlan(b).waiting.map(\.tag) == ["v1.4.0"] && VersionPlan(b).past.map(\.tag) == ["v1.3.0"])
    }
    @Test func pills() {
        func pill(_ status: String, _ mac: String? = nil, _ releasing: Bool = false) -> String { VersionPlan.pill(.init(version: "v1", status: status, mac: mac.map { .init(state: $0) }), releasing: releasing) }
        #expect([pill("planned"), pill("ready"), pill("ready", "running"), pill("ready", "lost"), pill("ready", "passed"), pill("ready", nil, true)] == ["planned", "ready", "Mac check", "Mac check lost", "ready", "releasing"])
        #expect(VersionPlan.pill(nil, releasing: false) == "planned")
    }
    @Test func deployWords() {
        typealias At = Releases.Deploy.At
        #expect(At(deploying: "x", deployFailed: .init(at: "x", why: "no")).words?.tone == .busy)
        #expect(At(deployedAt: "2026-12-16", deployFailed: .init(at: "x", why: "no key")).words == .init(tone: .failed, text: "Deploy failed: no key"))
        #expect(At(deployedAt: "2026-12-16").words?.text == "Deployed Dec 16" && At().words == nil)
    }
    @Test func aNotesFilesBody() {
        #expect(VersionNotes.body("---\ntype: release\n---\n\n# v1.4.0\n\n## Fixes\n- One\n") == "## Fixes\n- One\n")
        #expect(VersionNotes.body("## Fixes\n") == "## Fixes\n")
    }
}

struct StationCardsTests {
    private let held = StationCards(s, feed: nil, now: now)
    @Test func eachStationsRows() {
        #expect(held.rows.map(\.count) == [4, 3, 2, 1, 0, 1, 1, 3, 2])
        #expect(held.rows[2].map(\.card) == ["T39", "T41"] && held.rows[5].map(\.card) == ["T34"] && held.rows[8].map(\.card) == ["T29", "T30"])
    }
    @Test func theirWords() {
        func time(_ row: StationRow?) -> String { plain(QueuedCard.time(row?.since, now: now).0) ?? "" }
        #expect(time(held.rows[1].first { $0.card == "T42" }) == "8 min")
        #expect(held.rows[6].first?.landed == "Planned for v1.5.0" && held.rows[7].first?.landed == "In v1.4.0, tagged Dec 23" && held.rows[8].first?.landed == "In v1.3.0, deployed Dec 16")
        #expect(time(held.rows[7].first) == "1 d") // the tag's date is a day alone
    }
    /// A done line's own number is never taken for its card.
    @Test func everyShippedRowOpens() throws {
        #expect(s.completed?.lines?.allSatisfy { $0.id?.hasPrefix("F") ?? true } == true)
        for row in held.rows[7] + held.rows[8] + held.plan.past.flatMap({ StationCards.rows(of: $0, in: s, now: now) }) { #expect(try CardInfo(#require(row.card), in: s, now: now) != nil) }
    }
    /// A finished card the last version doesn't hold still opens.
    @Test func anOldCardOpens() throws { #expect(try card("T28").title == "Hikes sorted by month" && card("T28").status == "Done") }
    @Test func aCardJustMergedIsReady() {
        var b = s
        b.progress?.stages["T40"] = .init(stage: .merged)
        #expect(StationCards(b, feed: nil, now: now).rows[5].map(\.id).first == "T40")
    }
}

/// What a tap on the Flow map opens (ProductView hands its taps to Nav).
@MainActor struct MapToSheetTests {
    private let stops = Station.all(s, now: now), nav = Nav()
    @Test func everyStationHasItsSheet() {
        #expect(stops.map(\.name) == WaySign.stations && stops.count == StationCards(s, feed: nil, now: now).rows.count)
        for stop in stops { nav.openStation(stop.name); #expect(nav.sheet == .station(stop.name)) }
        // PR checks leaves the map: its list closes, but not a card's page open over it, or another station's
        nav.openStation("PR checks"); nav.inStation = true; nav.gone(station: "PR checks")
        #expect(nav.sheet == .station("PR checks"))
        // back from the page is the list while the station is there, and the map once it isn't
        #expect(!nav.closesStation() && nav.sheet == .station("PR checks"))
        nav.offMap = ["PR checks"]
        #expect(nav.closesStation() && nav.sheet == nil)
        nav.offMap = []; nav.openStation("PR checks")
        nav.inStation = false; nav.gone(station: "Landing CI")
        #expect(nav.sheet == .station("PR checks"))
        nav.gone(station: "PR checks")
        #expect(nav.sheet == nil)
    }
    @Test func everyCardHasItsSheet() {
        let cards = stops.flatMap { ($0.cards + $0.rows).filter { !$0.plain } }
        #expect(Set(cards.map(\.id)).isSuperset(of: ["T46", "T42", "T39", "T40", "T34", "T36", "T38", "T29"]))
        for card in cards { nav.openCard(card.id); #expect(nav.sheet == .card(card.id) && CardInfo(card.id, in: s, now: now) != nil, "\(card.id)") }
    }
}

struct CardWayTests {
    @Test func aWholeWay() throws {
        let h: CardHistory = try json(#"{"backs":[{"at":"2026-12-22T12:40:00.000Z","why":"checks"},{"at":"2026-12-22T12:50:00.000Z","notice":"rebase"}],"queue":[{"at":"2026-12-22T10:00:00.000Z","state":"blocked"},{"at":"2026-12-22T10:20:00.000Z","state":"taken"}],"rounds":[{"at":"2026-12-22T16:39:00.000Z","outcome":"landed","queuedAt":"2026-12-22T16:30:00.000Z","started":null,"roundAt":"2026-12-22T16:31:00.000Z","runs":[{"step":"whole suite","secs":402,"verdict":"green"}],"culprit":false}]}"#)
        #expect(h.way().map { "\($0.kind.mark) \($0.place) · \($0.label)" } == [
            "Ⅱ Queued · Queue · blocked", "→ Queued · Blocked → taken", "↶ PR checks · Back · checks", "! Building · Conflict · automatic notice",
            "Ⅱ Landing CI · Queued", "→ Landing CI · Round started", "→ Landing CI · Suite · green · whole suite · 402s", "→ Landing CI · Round · landed"])
        #expect(h.returns == "2 returns")
    }
    /// T1105: in a project whose map has no PR checks, failed checks send a card back from Review; a round was at Landing CI.
    @Test func withoutThoseItsMapLeavesOut() throws {
        let h: CardHistory = try json(#"{"backs":[{"at":"2026-12-22T12:40:00.000Z","why":"checks"}],"queue":[],"rounds":[{"at":"2026-12-22T16:39:00.000Z","outcome":"landed","runs":[],"culprit":false}]}"#)
        #expect(h.way(without: [3, 4]).map { "\($0.place) · \($0.label)" } == ["Review · Back · checks", "Landing CI · Round · landed"])
        #expect(h.way(without: [4]).first?.place == "PR checks")
    }
    @Test func sentBackByALanding() throws {
        let h: CardHistory = try json(#"{"backs":[],"queue":[{"at":"2026-12-22T10:00:00.000Z","state":"taken"}],"rounds":[{"at":"2026-12-22T16:39:00.000Z","outcome":"culprit found","runs":[],"culprit":true}]}"#)
        #expect(h.way().map { "\($0.place) · \($0.label)" } == ["Queued · Taken", "Landing CI · Round · sent back"] && h.way().last?.kind == .back)
    }
}

struct ReleaseFieldsTests {
    @Test func aServersOwnReleases() throws {
        let r: Releases = try json(#"{"latest":"v1","count":1,"lines":[{"text":"A","kind":"feature","version":null}],"versions":[{"version":"v2","status":"ready","lines":[],"pending":[],"go":"x","mac":{"state":"passed","sha":"a","url":"b","at":"c"}}],"nextKind":"minor","targets":{},"next":"v2","deploy":{"next":null,"versions":{"v1":{"deployFailed":{"at":"x","why":"y"}}}},"cut":{"version":"v2","planned":"v2","status":"ready","lines":[{"text":"A","kind":"feature","version":"v2"}],"moved":["T1"],"to":null,"command":"c"}}"#)
        #expect(r.versions?.first?.go == "x" && r.deploy?.next == nil && r.deploy?.versions["v1"]?.deployFailed?.why == "y" && r.cut?.lines?.count == 1 && r.cut?.command == "c")
        let g: DoneGroup = try json(#"{"version":null,"status":"none","cards":[{"text":"No card"}],"count":1}"#)
        #expect(g.cards?.first?.id == nil)
    }
}

struct ReleaseViewTests {
    private let view = ReleaseView(s.releases)!
    @Test func whatItShips() {
        #expect(view.version == "v1.5.0" && view.kind == "minor" && view.counts == "1 feature, 1 fix since v1.4.0")
        #expect(view.groups.map(\.label) == ["Features", "Additional fixes"] && view.groups.first?.lines == [.init(text: "Larger buttons on the summit card", codes: ["T36"])])
        #expect(view.moved == ["T42", "T39"] && view.to == "v1.6.0" && ReleaseView(nil) == nil)
    }
    @Test func kinds() { #expect(ReleaseView.kind("v2.0.0", after: "v1.9.1") == "major" && ReleaseView.kind("v1.9.2", after: "v1.9.1") == "patch" && ReleaseView.kind("v0.1.0", after: nil) == "minor") }
    /// It stays as it was opened: more landing asks for another look, the same lines in another order don't.
    @Test func moreHasLanded() {
        var r = s.releases!
        #expect(!view.isOlder(than: view))
        r.cut?.lines?.reverse()
        #expect(!view.isOlder(than: ReleaseView(r)))
        r.cut?.lines?.append(.init(text: "One more (T50)"))
        #expect(view.isOlder(than: ReleaseView(r)))
        r.cut?.planned = "v1.6.0"
        #expect(!view.isOlder(than: ReleaseView(r)) && !view.isOlder(than: nil))
    }
    @Test func itsPhase() {
        var r = s.releases!
        #expect(view.phase(r) == .ready)
        r.cut?.go = "x"
        #expect(view.phase(r) == .releasing)
        r.cut = nil; r.latest = "v1.5.0"
        #expect(view.phase(r) == .released)
        #expect(ReleaseView.releasing(.init(state: "running")).contains("Mac check") && ReleaseView.releasing(nil) == "the PM is tagging it")
    }
}

struct SheetPressTests {
    /// The web board's own bodies (core/types.d.ts BoardAction).
    @Test func bodies() throws {
        func body(_ a: BoardAction) throws -> NSDictionary { try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(a)) as? NSDictionary) }
        #expect(try body(.releaseGo(version: "v1", lines: ["A", "B"])) == ["kind": "release-go", "version": "v1", "lines": ["A", "B"]])
        #expect(try body(.releaseHold(version: "v1")) == ["kind": "release-hold", "version": "v1"])
        #expect(try body(.deployGo(version: "v1", command: "c")) == ["kind": "deploy-go", "version": "v1", "command": "c"])
        #expect(try body(.nudge(id: "T1")) == ["kind": "nudge", "id": "T1"] && body(.unqueue(id: "T1")) == ["kind": "unqueue", "id": "T1"])
    }
    @MainActor private func board() async throws -> Board {
        let source = SampleSource(), b = Board(source: source, hello: await source.hello(), address: nil)
        b.take(try await source.state(project: b.project), b.project)
        return b
    }
    @Test @MainActor func releaseThenItIsReleasing() async throws {
        let b = try await board(), v = try #require(ReleaseView(b.state?.releases))
        #expect(await b.press(.releaseGo(version: v.version, lines: v.raw)) == nil)
        #expect(v.phase(b.state?.releases) == .releasing)
    }
    @Test @MainActor func keepAddingLeavesItOpen() async throws {
        let b = try await board()
        #expect(await b.press(.releaseHold(version: "v1.5.0")) == nil)
        #expect(VersionPlan.pill(b.state?.releases?.versions?.first, releasing: false) == "planned")
    }
    @Test @MainActor func deployThenItIsDeploying() async throws {
        let b = try await board()
        #expect(await b.press(.deployGo(version: "v1.4.0", command: "ringmaster release deploy v1.4.0")) == nil)
        #expect(b.state?.releases?.deploy?.versions["v1.4.0"]?.words?.tone == .busy)
    }
    @Test @MainActor func nudgeAndPark() async throws {
        let b = try await board()
        #expect(await b.press(.nudge(id: "T47")) == nil && b.state?.next.first?.id == "T47" && b.state?.next.first?.hold == nil)
        #expect(await b.press(.unqueue(id: "T47")) == nil && b.state?.next.contains { $0.id == "T47" } == false)
    }
    /// A board that says no is quoted; one that didn't answer may have taken it.
    @Test @MainActor func whatWentWrong() async throws {
        func said(_ e: BoardError) async throws -> String? {
            let b = Board(source: NoSource(error: e), hello: .init(computer: "studio", projects: [.init(name: "trailhead")]), address: nil)
            return await b.press(.nudge(id: "T1"))
        }
        #expect(try await said(.refused("v1.5.0 changed since you opened it")) == "v1.5.0 changed since you opened it")
        #expect(try await said(.noAnswer)?.contains("may have this already") == true)
        #expect(try await said(.offline) == "That wasn’t sent. Try again.")
    }
}

private struct NoSource: BoardSource {
    let error: BoardError
    func hello() throws -> Hello { throw error }
    func state(project: String?) throws -> BoardState { throw error }
    func usage() throws -> Usage { throw error }
    func flow(project: String, ids: [String]) throws -> FlowFeed { throw error }
    func notes(_ slug: String, project: String) throws -> String? { throw error }
    func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.finish() } }
    func send(_ action: BoardAction, id _: UUID, project: String) throws -> BoardState? { throw error }
}
