import Foundation
import Testing
@testable import Ringmaster

struct MarkdownTests {
    @Test func readsEveryBlockInOrder() {
        let text = """
        # v1.4.0 ##

        A line
        that wraps.

        - one
          and more
        - two

        3. three
        4) four
        > said
        > twice

        | a | b |
        |---|:-:|
        | 1 \\| 2 |
        ---
        ```sh
        # not a heading
        ```
        """
        #expect(MarkdownBlock.read(text) == [
            .heading(1, "v1.4.0"), .paragraph("A line\nthat wraps."), .list(["one and more", "two"], start: nil), .list(["three", "four"], start: 3),
            .quote("said\ntwice"), .table(["a", "b"], [["1 | 2", ""]]), .rule, .code("# not a heading"),
        ])
    }

    // a line separator once kept the quote's loop on the same line for ever
    @Test(.timeLimit(.minutes(1))) func readsAQuoteWithALineSeparator() {
        #expect(MarkdownBlock.read("> one\u{2028}two\n> three\n\nafter") == [.quote("one\u{2028}two\nthree"), .paragraph("after")])
    }

    @Test func aPathKeepsItsStarsAndUnderscores() {
        func plain(_ text: String) -> String { String(MarkdownText.inline(text, 15).characters) }
        #expect(plain("**Good** and *so* is `a_b`") == "Good and so is a_b")
        #expect(plain("src/*.ts, test/*.ts") == "src/*.ts, test/*.ts")
        #expect(plain("T825_LIVE_B64 in __init__.py") == "T825_LIVE_B64 in __init__.py")
        #expect(plain("**Good**/**Needs work**") == "Good/Needs work")
    }
    @Test func onlyWebLinksOpen() {
        let links = MarkdownText.inline("[a](https://example.com) [b](docs/x.md) [c](javascript:x)", 15).runs.compactMap(\.link)
        #expect(links.map(\.absoluteString) == ["https://example.com"])
    }
}

struct KnowledgeTests {
    @Test func readsTheDocuments() throws {
        let json = #"""
        {"documents":[
        {"slug":"look","subject":"The look","draft":true,"date":"2026-12-24","intro":"What it is.","error":"","domain":"look","file":"look.md","groups":[{"name":"Rules","note":"In a group."},{"name":"Empty","note":""}],
         "rules":[{"name":"one","group":"","text":"First.","ends":"","from":[{"id":"D-1","title":"One?","answer":"Yes"}],"next":null},{"name":"two","group":"Rules","text":"Second.","ends":"2027-03-01","from":[],"next":{"wording":"Later.","from":[]}}],
         "open":[{"title":"Which?","text":"A or B."}]},
        {"slug":"bad","subject":"bad","draft":false,"intro":"","error":"No title","groups":[],"rules":[],"open":[],"domain":null}],"domains":[{"key":"look","name":"Look"}]}
        """#
        let all = try JSONDecoder().decode(Documents.self, from: Data(json.utf8)), doc = all.documents[0]
        #expect(all.domains?.map(\.name) == ["Look"])
        #expect(all.documents[1].error == "No title")
        #expect(DocReader.line(doc) == "A draft, not in force yet. 2 rules, from 1 of your decisions.")
        // the rules in no group come first, and a group of the same name keeps its own
        let parts = DocReader.sections(doc)
        #expect(parts.map(\.title) == ["Rules", "Rules", "Open questions"])
        #expect(parts.map(\.note) == ["", "In a group.", ""])
        #expect(parts[1].rules.first?.next?.wording == "Later.")
        #expect(try JSONDecoder().decode(Documents.self, from: Data(#"{"documents":[],"domains":null}"#.utf8)).domains == nil)
    }
    @MainActor @Test func endsARuleOnItsOwnDay() {
        #expect(KnowledgeView.day("2027-03-01") == "March 1, 2027")
        #expect(KnowledgeView.day("") == nil)
    }
    @Test func readsEveryReleaseWithNotes() {
        let all = ReleaseNotes.read("# Releases\n\n- [v1.4.0](v1.4.0.md) · December 23, 2026 · 2 features, 1 fix\n- [v0.9.0](v0.9.0.md)\nNot one of them\n")
        #expect(all == [.init(version: "v1.4.0", line: "December 23, 2026 · 2 features, 1 fix"), .init(version: "v0.9.0", line: "")])
        #expect(ReleaseNotes.read("") == [])
    }
}

struct MetricsTests {
    private var state: BoardState { SampleSource.state }

    /// Every field the page reads, as the board sends it, and an old snapshot with next to nothing in it.
    @Test func readsReleasesAsTheBoardSendsThem() throws {
        let done = try #require(state.completed)
        #expect(done.stats == Shipped(releases: 5, averageGapDays: 8.3, unreleased: 4))
        #expect(done.unreleasedDecisions == DecisionCounts(with: 6, against: 1, own: 2, none: 0))
        #expect(done.prs?.counts.map(\.merged) == [2, 9, 36])
        #expect(done.prs?.recent.map(ReleaseWords.checks) == ["checks running", "checks failed", "merged"])
        #expect(state.metrics?.all.map(\.version) == ["v1.0.0", "v1.1.0", "v1.2.0", "v1.3.0", "v1.4.0"])
        #expect(state.evals?.latest.passed == 4)
        let odd = try JSONDecoder().decode(ReleaseMetricsList.self, from: Data(#"[{"version":"v0.1.0"},{"version":"v0.2.0","to":null,"partial":["ledger"],"cards":{"merged":null},"ledger":{"merge":null,"choice":null},"breakages":{},"perCard":{"usd":null}}]"#.utf8))
        #expect(odd.all.map(\.version) == ["v0.2.0"])
    }

    @Test func marksAChangeOnlyWhenItMeansSomething() throws {
        let all = try #require(state.metrics?.all)
        let landed = SamplePages.landed(SamplePages.project, nil).releases
        let now = Dictionary(uniqueKeysWithValues: Figure.all(all, landed: landed).map { ($0.id, $0) })
        #expect(now["askToMain"]?.value == "4\u{a0}h 11\u{a0}min")
        #expect(now["askToMain"]?.mark == .better)
        #expect(now["askToMain"]?.change == "−1\u{a0}h 11\u{a0}min since v1.3.0")
        #expect(now["followUps"]?.mark == .worse)
        #expect(now["minutes"]?.mark == .flat)
        #expect(now["merged"]?.mark == nil) // no good direction
        // 0.25 − 0.2 is just under 0.05 in a computer's sums: still a change of 0.05
        var before = all[3], after = all[4]
        before.perCard.breakages = 0.2; after.perCard.breakages = 0.25
        #expect(Figure.all([before, after], landed: []).first { $0.id == "breakages" }?.mark == .worse)
        #expect(now["doneToMain"]?.value == "29\u{a0}min")
        // v1.2.0 has 2 cards: said, not compared
        let small = Figure.all(Array(all.prefix(3)), landed: landed)
        #expect(small.first?.change == "under 3 cards, not compared")
        #expect(small.first?.points.map(\.hollow) == [false, false, true])
        // one that isn't recorded says so once, and is no zero
        let first = Figure.all(Array(all.prefix(1)), landed: [])
        #expect(first.first?.value == nil)
        #expect(first.first?.change == "")
        #expect(first.first { $0.id == "usd" }?.change == "no earlier release")
    }

    @Test func saysWhatIsUnderTheFigures() throws {
        let latest = try #require(state.metrics?.all.last), landed = SamplePages.landed(SamplePages.project, nil)
        #expect(ReleaseWords.followUps(latest) == "Cards from reviews: 7 of 20 (35%), queued as a follow-up to another card")
        #expect(ReleaseWords.waits(latest) == "Your answer time: 9\u{a0}min (median) · from your go to main: 18\u{a0}min (median)")
        #expect(ReleaseWords.landed(landed.releases.last) == "done to go 17\u{a0}min · go to main 10\u{a0}min (1 card with no go time left out) · slowest tenth 1\u{a0}h 15\u{a0}min")
        #expect(ReleaseWords.waiting(landed.waiting) == "Waiting now: 1 card, T41, 1\u{a0}h 14\u{a0}min, on its checks")
        #expect(ReleaseWords.replay(try #require(state.evals)) == "Replay test v1.4.0 against the baseline v1.2.0: 4/5 pass (+1), $12.40 (−$1.10), 96 PM turns (−8), 70 min (+4)")
        #expect(ReleaseWords.areas(latest).map(\.name) == ["Harness", "Board", "Project"])
    }

    @Test func readsAMonthAsTheBoardSendsIt() throws {
        let json = #"""
        {"end":"2026-12-24","median":5,"since":"2026-11-06","month":"2026-12","cards":[{"id":"T1","project":"Trailhead","day":"2026-12-24","cost":2.45},{"id":"T2","project":"Trailhead","day":"2026-12-24","cost":null}],
        "cardCost":{"median":2.45,"p90":null,"priced":1,"unknown":1},"cardsSince":"2026-12-24","days":[
        {"day":"2026-12-23","recorded":false,"sessionHours":0,"peak":0,"tokens":{},"cost":{},"pmCost":0,"memberCost":0,"noProject":{"sessionHours":0,"tokens":0},"unpriced":0,"ctxMedian":null,"pricedHours":0,"costPerHour":null,"flagged":false},
        {"day":"2026-12-24","recorded":true,"sessionHours":10.67,"peak":7,"tokens":{"Opus":688311915,"Codex":100},"cost":{"Opus":85.5,"Codex":null},"pmCost":8.3,"memberCost":77,"noProject":{"sessionHours":0.5,"tokens":420000},"unpriced":1,"ctxMedian":[1000000,null],"pricedHours":10.67,"costPerHour":8.01,"flagged":true,"mainModel":"Opus","topCard":{"id":"T1","cost":2.45},"cards":{"Trailhead":2}}]}
        """#
        let month = try JSONDecoder().decode(Month.self, from: Data(json.utf8)), day = month.days[1]
        #expect(month.lastRecorded == 1)
        #expect(month.used(\.tokens) == ["Opus", "Codex"])
        #expect(day.priced == 85.5)
        #expect(day.perHourWords == "$8.01/session-h · flagged: Opus, T1 $2.45")
        #expect(day.ctxMedian.map(Say.context) == "1M+")
        #expect(day.unpricedWords == "1 unpriced reply, out of cost")
        #expect(day.noProjectWords == "no project: 0.5 session-h, 420k tokens")
        #expect(month.cardCosts(day) == "T1 $2.45 · 1 without a cost")
        #expect(month.finished(day) == 2)
        #expect(month.finished(month.days[0]) == nil) // before cards were recorded: unknown, not none
        let landed = try JSONDecoder().decode(Landed.self, from: Data(#"{"name":"trailhead","today":"2026-12-24","since":null,"baseline":{"day":"2026-12-06","recorded":false,"landed":0,"measured":0,"minutes":null,"rounds":null,"skipped":0,"tenth":null,"split":{"measured":0,"noGo":0,"doneToGo":null,"goToMain":null}},"days":[{"day":"2026-12-24","recorded":true,"landed":3,"measured":2,"minutes":21,"rounds":1,"skipped":1,"tenth":null,"split":{"measured":2,"noGo":0,"badGo":0,"doneToGo":12,"goToMain":9}}],"releases":[],"waiting":null}"#.utf8))
        #expect(landed.days[0].words == "done to main 21\u{a0}min · 1\u{a0}round · 3 landed (1 skipped, no done time) · done to go 12\u{a0}min · go to main 9\u{a0}min")
    }

    /// What is left out or not known is said, in the web's words.
    @Test func saysWhatALandedTimeLeavesOut() throws {
        func sum(_ split: String) throws -> Landed.Sum { try JSONDecoder().decode(Landed.Sum.self, from: Data(#"{"recorded":true,"landed":3,"measured":3,"minutes":21,"rounds":2,"skipped":0,"tenth":null,"split":\#(split)}"#.utf8)) }
        let day = "done to main 21\u{a0}min · 2\u{a0}rounds · 3 landed · "
        #expect(try sum(#"{"measured":2,"noGo":0,"badGo":1,"doneToGo":12,"goToMain":9}"#).words == day + "done to go 12\u{a0}min · go to main 9\u{a0}min (1 with no usable go time left out)")
        let bad = try sum(#"{"measured":0,"noGo":1,"badGo":2,"doneToGo":null,"goToMain":null}"#), none = try sum(#"{"measured":0,"noGo":3,"doneToGo":null,"goToMain":null}"#)
        #expect(bad.words == day + "no usable go time")
        #expect(none.words == day + "done to go not recorded yet")
        #expect(ReleaseWords.landed(bad) == "done to go and go to main: no usable go time (2 cards’ go before their done or after their merge, 1 card with no go time) · slowest tenth needs 5 cards (3 so far)")
    }

    @Test func roundsAsTheWebDoes() {
        #expect([10.25, 0.125, 2.5, 1.005, 1.45, 3, 0].map { Say.fixed($0, 1) } == ["10.3", "0.1", "2.5", "1.0", "1.4", "3.0", "0.0"])
        #expect([2.5, 1000, -0.4].map { Say.trim($0, 0) } == ["3", "1000", "0"])
        #expect([10.25, 1.45, 12].map(Say.hours) == ["10.3", "1.5", "12"])
        #expect(Say.fixed(1.005, 2) == "1.00")
    }

    @Test func roundsAScaleAndComparesADay() {
        #expect(SampleSource.state.completed?.releases?.first?.date.map(LocalDay.short) == "Dec 23") // the board sends a day, with no time
        #expect([0, 0.8, 7, 24, 61].map(Month.top) == [1, 1, 10, 25, 100])
        #expect([40.0, 58, 61, 250].map(Month.minutesTop) == [50, 60, 120, 360])
        #expect(Month.median([3, nil, 1, 2]) == 2)
        #expect(Month.compare(12, 10) == "+20%")
        #expect(Month.compare(9, 10) == "−10%")
        #expect(Month.compare(10, 10) == "At median")
        #expect(Month.compare(nil, 10) == nil)
        #expect(LocalDay.months(from: "2026-12-24", to: "2026-10-30") == ["2026-12", "2026-11", "2026-10"])
    }

    @Test func asksForTheBoardsOwnLastDays() {
        #expect(LiveSource.window(nil).isEmpty) // no day of the phone's
        #expect(LiveSource.window("2026-11") == [URLQueryItem(name: "month", value: "2026-11")])
    }

    /// The sample's days hold together: what a picture shows adds up.
    @Test func samplesAMonth() {
        let month = SamplePages.month(nil)
        #expect(month.days.count == 30)
        #expect(month.days.last?.day == "2026-12-24")
        #expect(month.days.filter(\.flagged).map(\.day) == ["2026-12-03", "2026-12-18"])
        #expect(month.projects.first == "Trailhead")
        #expect(month.cards?.count == month.days.compactMap { month.finished($0) }.reduce(0, +))
        #expect(SamplePages.month("2026-11").days.count == 30)
    }
}

struct SettingsTests {
    private func read<T: Decodable>(_ json: String) throws -> T { try JSONDecoder().decode(T.self, from: Data(json.utf8)) }

    @Test func readsThePhones() throws {
        let all: Phones = try read(#"{"ok":true,"host":"tower.example.ts.net","devices":[{"id":"a","name":"iPhone","added":"2026-12-24T12:00:00.000Z","seen":"2026-12-24T12:30:00.000Z","here":true},{"id":"b","name":"Tablet","added":"2026-11-02T12:00:00.000Z","seen":"2026-12-12T12:00:00.000Z","here":false}]}"#)
        let now = try #require(When.date("2026-12-24T13:00:00.000Z"))
        #expect(all.host == "tower.example.ts.net")
        #expect(all.devices.map(\.title) == ["iPhone (this one)", "Tablet"])
        #expect(all.devices[0].line(now: now) == "Approved today · Last here today")
        let line = all.devices[1].line(now: now) // the phone's own order of day and month
        #expect(line.hasPrefix("Approved on ") && line.contains("Nov") && line.contains("Last here on ") && line.contains("Dec"))
    }

    @Test func readsTheComputers() throws {
        let all: Computers = try read(#"{"ok":true,"computer":"tower","host":"tower.example.ts.net","checks":[{"id":"tailscale","ok":false,"why":"Tailscale is off","fix":{"say":"It asks for your password.","run":"sudo tailscale up"}},{"id":"phone","ok":false,"why":"No phone is approved"},{"id":"passkey","ok":false,"why":"No passkey is saved"}],"computers":[{"id":"pc","name":"PC","old":true,"state":"busy","jobs":[{"line":"tests","project":"Ledger"},{"line":"build"},{"line":"captures"}],"projects":["Ledger","Trailhead"]},{"id":"mac","name":"Mac","state":"a later board’s word","jobs":[],"projects":[]}]}"#)
        #expect(!all.ready)
        let todo = all.checks.map { $0.todo(on: all.computer, host: all.host) }
        #expect(todo.map { $0?.run } == ["sudo tailscale up", "ringmaster phone", nil])
        #expect(todo[0]?.say == "Run this on tower. It asks for your password.")
        #expect(todo[2]?.say.contains("https://tower.example.ts.net/keys") == true)
        #expect(all.checks[2].todo(on: "tower", host: "")?.say == "Put Tailscale right first: the passkey is made for its address.")
        let pc = all.computers[0], mac = all.computers[1]
        #expect(pc.word == "Busy")
        #expect(pc.running == "tests, and 2 more")
        #expect(pc.uses == "Set up the old way · Ledger, Trailhead")
        #expect(pc.about.hasSuffix("keeps working as it is."))
        #expect(mac.word == "Not known")
        #expect(mac.running == "Nothing running")
        #expect(mac.uses == "No projects")
        #expect(mac.unused.contains("iOS apps"))
        // approved on the board (T987)
        let added: [Computer] = try read(#"[{"id":"n1","name":"workshop","state":"unchecked","jobs":[],"projects":["Ledger"]},{"id":"n2","name":"attic","state":"unapproved","jobs":[],"projects":[]},{"id":"n3","name":"loft","state":"failed","why":"its firewall rules are gone","jobs":[],"projects":[]},{"id":"n4","name":"air","state":"unused","jobs":[],"projects":[]}]"#)
        #expect(added.map(\.word) == ["Not checked", "Not approved", "Check failed", "No jobs"])
        #expect(added.allSatisfy { $0.about.contains("gets no jobs") })
        #expect(added[2].about.hasPrefix("What’s wrong: its firewall rules are gone. "))
    }

    /// A board from before T1085 also sends the approvals no key signed, and may still have the key an earlier app made: neither is shown.
    @Test func readsTheKeys() throws {
        let all: Keys = try read(#"{"state":"bad","why":"anyone can write its file","keys":[{"id":"a","name":"iPhone app","origin":"https://tower.example.ts.net","code":"EF56","app":true},{"id":"u","name":"USB key","origin":"http://localhost:4777","code":"CD34"}],"waiting":[{"id":"k","name":"iPhone","origin":"https://tower.example.ts.net","code":"AB12"}],"command":"sudo save","open":[{"key":"x","id":"D-T9","title":"Merge it","words":"Merge","why":"pressed with no key","pressed":false}]}"#)
        #expect(all.state == "bad" && all.why == "anyone can write its file")
        #expect(all.saved.map { $0.line(saved: true) } == ["http://localhost:4777 · code CD34 · saved"])
        #expect(all.toSave.map { $0.line(saved: false) } == ["https://tower.example.ts.net · code AB12 · not saved yet"])
        let none: Keys = try read(#"{"state":"none","keys":[],"waiting":[]}"#)
        #expect(none.saved.isEmpty && none.toSave.isEmpty)
    }

    @Test func saysWhatAProjectIsDoing() {
        #expect(Project(name: "a", waiting: 2, blocked: 1, working: true).line == "2 waiting for you · 1 blocked · Working now")
        #expect(Project(name: "a", waiting: 0).line == "Nothing running")
    }

    /// Where Safari goes: the board's own pages, with the project named.
    @Test func opensTheBoardsPages() throws {
        let address = try #require(BoardAddress("tower.example.ts.net"))
        #expect(address.url("/keys", [.init(name: "project", value: "Field notes")]).absoluteString == "https://tower.example.ts.net/keys?project=Field%20notes")
        #expect(address.url("/").absoluteString == "https://tower.example.ts.net/")
    }
}
