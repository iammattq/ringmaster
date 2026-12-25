import Foundation

// Metrics' words and sums, the web's own (board/src/metrics/model.ts, landed-data.ts, month-data.ts).

enum Say {
    static let notRecorded = "not recorded yet"
    /// `fixed` without the zeros at its end.
    static func trim(_ n: Double, _ places: Int) -> String {
        var out = fixed(n, places)
        if out.contains(".") { while out.hasSuffix("0") { out.removeLast() }; if out.hasSuffix(".") { out.removeLast() } }
        return out == "-0" ? "0" : out
    }
    /// The web's toFixed: an exact half goes up (10.25 is 10.3), where Swift's own goes to the even digit.
    static func fixed(_ n: Double, _ places: Int) -> String {
        let p = pow(10, Double(places)), x = n * p, half = (-x).addingProduct(n, p) == 0 && abs(x - x.rounded(.towardZero)) == 0.5
        return String(format: "%.\(places)f", half ? x.rounded() / p : n)
    }
    /// "22 min", "2 h 19 min", "3 h"
    static func minutes(_ m: Double) -> String {
        let r = Int(m.rounded()), h = r / 60, left = r % 60
        return r < 60 ? "\(r)\u{a0}min" : left > 0 ? "\(h)\u{a0}h \(left)\u{a0}min" : "\(h)\u{a0}h"
    }
    static func rounds(_ r: Double) -> String { "\(hours(r))\u{a0}\(r == 1 ? "round" : "rounds")" }
    static func money(_ v: Double) -> String { "$" + (v >= 100 ? Int(v.rounded()).formatted(.number.locale(.init(identifier: "en_CA"))) : fixed(v, v < 10 ? 2 : 1)) }
    static func tokens(_ v: Double) -> String {
        v >= 1e9 ? fixed(v / 1e9, 2) + "B" : v >= 1e7 ? "\(Int((v / 1e6).rounded()))M" : v >= 1e6 ? fixed(v / 1e6, 1) + "M" : v >= 1e3 ? "\(Int((v / 1e3).rounded()))k" : "\(Int(v.rounded()))"
    }
    static func hours(_ v: Double) -> String { trim((v * 10).rounded() / 10, 1) }
    static func context(_ c: [Double?]) -> String {
        func k(_ v: Double) -> String { v >= 1e6 ? trim(v / 1e6, 1) + "M" : trim(v / 1e3, 1) + "k" }
        guard let from = c.first ?? nil else { return "" }
        return (c.count > 1 ? c[1] : nil).map { "\(k(from))–\(k($0))" } ?? k(from) + "+"
    }
}

/// A day as the board names it: "2026-12-24", the computer's own local day.
enum LocalDay {
    static func date(_ day: String) -> Date? {
        let p = day.split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? Calendar(identifier: .gregorian).date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) : nil
    }
    static func of(_ date: Date) -> String { let c = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date); return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!) }
    static func short(_ day: String) -> String { date(day)?.formatted(.dateTime.month(.abbreviated).day()) ?? day }
    static func long(_ day: String) -> String { date(day)?.formatted(.dateTime.weekday(.abbreviated).month(.abbreviated).day()) ?? day }
    static func month(_ month: String) -> String { date(month + "-01")?.formatted(.dateTime.month(.wide).year()) ?? month }
    /// Each calendar month from this day's back to the first one with a record.
    static func months(from today: String, to since: String?) -> [String] {
        let stop = String((since ?? today).prefix(7)), p = today.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return [] }
        var out: [String] = [], (y, m) = (p[0], p[1])
        while out.count < 120 { let v = String(format: "%04d-%02d", y, m); if v < stop { break }; out.append(v); m -= 1; if m == 0 { m = 12; y -= 1 } }
        return out
    }
}

/// One of a release's figures: its value, what changed since the release before, and its line across them all.
struct Figure: Identifiable, Equatable {
    enum Mark: String { case better, worse, flat }
    struct Point: Equatable { let version: String, value: Double?, hollow: Bool }
    let id: String, label: String, value: String?, change: String, mark: Mark?, up: Bool, points: [Point], said: String

    /// Fewer merged cards than this isn't compared.
    static let small = 3
    static let key = ["askToMain", "followUps", "doneToMain", "minutes", "breakages"]

    private struct Spec {
        let id: String, label: String, path: String
        /// The smallest change that means something; nil for a figure with no good direction. For the rest, down is good.
        let flat: Double?
        let read: (ReleaseMetrics) -> Double?
        let say: (Double) -> String
    }
    private static let specs = [
        Spec(id: "askToMain", label: "ask to main (median)", path: "askToMain.medianMin", flat: 15, read: { $0.askToMain?.medianMin }, say: Say.minutes),
        Spec(id: "followUps", label: "cards from reviews", path: "followUps.share", flat: 0.05, read: { $0.followUps?.share }, say: { "\(Int(($0 * 100).rounded()))%" }),
        Spec(id: "doneToMain", label: "done to main (median)", path: "doneToMain.minutes", flat: 5, read: { _ in nil }, say: Say.minutes),
        Spec(id: "minutes", label: "your minutes per card", path: "perCard.minutes", flat: 0.25, read: { $0.perCard.minutes }, say: { Say.trim($0, 1) }),
        Spec(id: "breakages", label: "breakages per card", path: "perCard.breakages", flat: 0.05, read: { $0.perCard.breakages }, say: { Say.trim($0, 2) }),
        Spec(id: "usd", label: "$ per card", path: "perCard.usd", flat: 0.5, read: { $0.perCard.usd }, say: { "$" + Say.fixed($0, 2) }),
        Spec(id: "merged", label: "merged cards", path: "cards.merged", flat: nil, read: { $0.cards.merged }, say: { Say.trim($0, 0) }),
        Spec(id: "cardsPerDay", label: "cards per day", path: "cardsPerDay", flat: nil, read: { $0.cardsPerDay }, say: { Say.trim($0, 1) }),
        Spec(id: "pmTurns", label: "PM turns per card", path: "perCard.pmTurns", flat: 2, read: { $0.perCard.pmTurns }, say: { Say.trim($0, 1) }),
        Spec(id: "tokens", label: "tokens per card", path: "perCard.tokens.total", flat: 1e6, read: { $0.perCard.tokens?.total }, say: { $0 >= 1e6 ? Say.trim($0 / 1e6, 1) + "M" : Say.tokens($0) }),
        Spec(id: "suite", label: "average test run (min)", path: "suite.avgSecs", flat: 10, read: { $0.suite?.avgSecs }, say: { Say.fixed($0 / 60, 1) }),
    ]

    /// The latest release's figures. Done to main isn't in the snapshots: it comes from the project's landed cards.
    static func all(_ list: [ReleaseMetrics], landed: [Landed.Sum]) -> [Figure] {
        guard let now = list.last else { return [] }
        let before = list.dropLast().last
        return specs.map { spec in
            let read: (ReleaseMetrics) -> Double? = spec.id != "doneToMain" ? spec.read : { r in landed.first { $0.version == r.version }.flatMap { $0.recorded ? $0.minutes : nil } }
            let points = list.map { Point(version: $0.version, value: read($0), hollow: isSmall($0)) }
            let value = read(now), then = before.flatMap(read)
            var change = "", mark: Mark?, by = 0.0
            if value != nil { // with none, "not recorded yet" is said once, in its place
                if let before {
                    if let value, let then, now.cards.merged != nil, before.cards.merged != nil {
                        by = ((value - then) * 1e4).rounded() / 1e4 // as the web: 0.25 − 0.2 is a change of 0.05, not a hair under it
                        let shown = spec.say(abs(by)), none = shown == spec.say(0)
                        if isSmall(now) || isSmall(before) { change = "under \(small) cards, not compared" } else {
                            change = none ? "no change since \(before.version)" : "\(by > 0 ? "+" : "−")\(shown) since \(before.version)"
                            let partial = [now, before].contains { $0.partial.contains { $0 == spec.path || spec.path.hasPrefix($0 + ".") } }
                            if let flat = spec.flat, !partial { mark = abs(by) < flat || none ? .flat : by < 0 ? .better : .worse }
                        }
                    } else { change = now.cards.merged == nil ? Say.notRecorded : "\(before.version) \(Say.notRecorded)" }
                } else { change = "no earlier release" }
            }
            return Figure(id: spec.id, label: spec.label, value: value.map(spec.say), change: change, mark: mark, up: by > 0, points: points,
                          said: points.map { "\($0.version) \($0.value.map(spec.say) ?? "unknown")" }.joined(separator: ", "))
        }
    }
    static func isSmall(_ r: ReleaseMetrics) -> Bool { r.cards.merged.map { $0 < Double(small) } ?? false }
}

/// The lines under the figures.
enum ReleaseWords {
    private static func part(_ m: Double?) -> String { m.map { $0 < 1 ? "<1\u{a0}min" : Say.minutes($0) } ?? "–" }
    private static func cards(_ n: Int) -> String { plural(n, "card") }

    static func ask(_ r: ReleaseMetrics) -> String {
        guard let a = r.askToMain, a.medianMin != nil else { return "From ask to main: \(Say.notRecorded)" }
        return "From ask to main: \(part(a.medianMin)) (median) · waiting in the queue \(part(a.queueMin)), building \(part(a.buildingMin)), done to merged \(part(a.landingMin)), each part its own median; time waiting on you or a release left out"
    }
    static func followUps(_ r: ReleaseMetrics) -> String {
        guard let f = r.followUps, let share = f.share else { return "Cards from reviews: \(Say.notRecorded)" }
        return "Cards from reviews: \(f.count) of \(f.of) (\(Int((share * 100).rounded()))%), queued as a follow-up to another card"
    }
    static func waits(_ r: ReleaseMetrics) -> String {
        func wait(_ m: Double?) -> String { m == nil ? Say.notRecorded : part(m) + " (median)" }
        return "Your answer time: \(wait(r.you?.answerMedianMin)) · from your go to main: \(wait(r.you?.approvalToMainMin))"
    }
    static func decisions(_ c: DecisionCounts) -> String {
        let none = c.none > 0 ? "\(c.none) with no rec on record" : ""
        if c.with + c.against + c.own == 0 { return "Decisions: \(none)" }
        return "Decisions: \(c.with) with the PM · \(c.against) against · \(c.own) your own" + (none.isEmpty ? "" : " · " + none)
    }
    static func checks(_ p: PullRequests.Request) -> String {
        p.state != "open" ? p.state : p.checks == "pass" ? "checks passed" : p.checks == "fail" ? "checks failed" : "checks running"
    }
    static func landed(_ s: Landed.Sum?) -> String {
        guard let s, s.recorded else { return "done to go, go to main and slowest tenth \(Say.notRecorded)" }
        guard s.measured > 0 else { return "no card with a done time landed: done to go, go to main and slowest tenth \(Say.notRecorded)" }
        let no = s.split?.noGo ?? 0, bad = s.split?.badGo ?? 0
        let left = [no > 0 ? "\(cards(no)) with no go time" : nil, bad > 0 ? "\(no > 0 ? "\(bad)" : cards(bad)) with no usable go time" : nil].compactMap { $0 }.joined(separator: " and ")
        let first = split(s).map { $0 + (left.isEmpty ? "" : " (\(left) left out)") }
            ?? (bad > 0 ? "done to go and go to main: no usable go time (\(bad == 1 ? "1 card’s go before its done or after its merge" : "\(bad) cards’ go before their done or after their merge")\(no > 0 ? ", \(cards(no)) with no go time" : ""))" : "done to go and go to main \(Say.notRecorded): no card here landed through the queue’s log")
        return first + " · " + (s.tenth.map { "slowest tenth \(Say.minutes($0))" } ?? "slowest tenth needs 5 cards (\(s.measured) so far)")
    }
    static func split(_ s: Landed.Sum) -> String? {
        guard let go = s.split?.doneToGo, let main = s.split?.goToMain else { return nil }
        return "done to go \(Say.minutes(go)) · go to main \(Say.minutes(main))"
    }
    private static let on = ["pc": "on the PC", "checks": "on its checks", "reviewer": "on its review", "member": "on its member’s fix"]
    static func waiting(_ w: Landed.Waiting?) -> String {
        guard let w else { return "Waiting now: not read" }
        let each = w.cards.map { [$0.code, Say.minutes($0.mins), on[$0.on] ?? "on " + $0.on].joined(separator: w.cards.count == 1 ? ", " : " ") }
        if each.isEmpty { return "Waiting now: none past the \(Say.minutes(w.limit)) limit" }
        return each.count == 1 ? "Waiting now: 1 card, \(each[0])" : "Waiting now: \(each.count) cards past the \(Say.minutes(w.limit)) limit: \(each.joined(separator: " · "))"
    }
    static func replay(_ e: Evals) -> String {
        let a = e.latest, b = e.baseline, alone = a.version == b.version
        func signed(_ by: Double, _ f: (Double) -> String) -> String { f(abs(by)) == f(0) ? "±0" : (by > 0 ? "+" : "−") + f(abs(by)) }
        func part(_ x: Double?, _ y: Double?, _ f: (Double) -> String, _ unit: String, _ label: String) -> String {
            guard let x else { return "\(label) not recorded" }
            return f(x) + unit + (alone || y == nil ? "" : " (\(signed(x - y!, f)))")
        }
        let one = { Say.trim($0, 1) }, whole = { Say.trim($0, 0) }
        return "Replay test \(a.version)\(alone ? " (the baseline)" : " against the baseline \(b.version)"): " + [
            "\(a.passed)/\(a.cards.count) pass" + (alone ? "" : " (\(signed(Double(a.passed - b.passed), whole)))"),
            part(a.usd, b.usd, { "$" + Say.fixed($0, 2) }, "", "$"), part(a.pmTurns, b.pmTurns, one, " PM turns", "PM turns"), part(a.minutes, b.minutes, one, " min", "min"),
        ].joined(separator: ", ")
    }
    /// Harness, board, then the project's own code (only when it has something), then the rest by name.
    static func areas(_ r: ReleaseMetrics) -> [(name: String, line: String, items: [String])] {
        let rank = ["harness": 0, "board": 1, "project": 2]
        func n(_ v: Int?, _ word: String) -> String { v.map { plural($0, word) } ?? "\(word)s \(Say.notRecorded)" }
        return r.breakages.filter { $0.key != "project" || $0.value.repairs ?? 0 > 0 || $0.value.incidents ?? 0 > 0 || !($0.value.items ?? []).isEmpty }
            .sorted { (rank[$0.key] ?? 3, $0.key) < (rank[$1.key] ?? 3, $1.key) }
            .map { (rank[$0.key] == nil ? $0.key : $0.key.capitalized, "\(n($0.value.repairs, "repair")) · \(n($0.value.incidents, "incident"))", $0.value.items ?? []) }
    }
}

/// The month's sums, and the picked day in words.
extension Month {
    static let families = ["Opus", "Fable", "Sonnet", "Haiku", "Codex", "Gemini", "Other"]
    /// Fewer priced session-hours than this give no cost for each.
    static let fewHours = 5.0

    func used(_ of: (Day) -> [String: Double]) -> [String] {
        let used = Set(days.flatMap { of($0).filter { $0.value > 0 }.keys })
        return Self.families.filter(used.contains) + used.subtracting(Self.families).sorted()
    }
    /// The projects with a finished card, the one with the most first.
    var projects: [String] {
        var totals: [String: Int] = [:]
        for d in days { for (p, n) in d.cards ?? [:] { totals[p, default: 0] += n } }
        return totals.sorted { $0.value == $1.value ? $0.key < $1.key : $0.value > $1.value }.map(\.key)
    }
    /// The day picked at first: the last with a record.
    var lastRecorded: Int { days.lastIndex(where: \.recorded) ?? days.count - 1 }
    /// Cards finished that day; nil before cards were recorded.
    func finished(_ d: Day) -> Int? { cardsSince.flatMap { d.day >= $0 ? d.cards?.values.reduce(0, +) : nil } }

    static func median(_ values: [Double?]) -> Double? {
        let v = values.compactMap { $0 }.sorted()
        return v.isEmpty ? nil : (v[(v.count - 1) / 2] + v[v.count / 2]) / 2
    }
    /// "+12%", "−8%", "At median"
    static func compare(_ value: Double?, _ median: Double?) -> String? {
        guard let value, let median else { return nil }
        if median == 0 { return value == 0 ? "At median" : "Above median" }
        let by = Int((100 * (value / median - 1)).rounded())
        return by == 0 ? "At median" : (by > 0 ? "+" : "−") + "\(abs(by))%"
    }
    /// A round top for a scale: 1, 2, 2.5 or 5 times a power of ten.
    static func top(_ most: Double) -> Double {
        guard most > 0 else { return 1 }
        let p = pow(10, floor(log10(most))), m = most / p
        return ([1, 2, 2.5, 5].first { m <= $0 } ?? 10) * p
    }
    static func minutesTop(_ most: Double) -> Double { most > 60 ? 120 * (most / 120).rounded(.up) : most > 50 ? 60 : top(max(1, most)) }
    static func flag(_ median: Double) -> String { "median \(Say.money(median)) · flag above \(Say.money(median * 1.5))" }

    /// The day's costliest cards and those without a cost.
    func cardCosts(_ d: Day) -> String {
        let mine = (cards ?? []).filter { $0.day == d.day }, priced = mine.compactMap { c in c.cost.map { (c.id, $0) } }.sorted { $0.1 > $1.1 }
        let more = priced.count - 6, unknown = mine.count - priced.count
        return [priced.isEmpty ? nil : priced.prefix(6).map { "\($0.0) \(Say.money($0.1))" }.joined(separator: ", ") + (more > 0 ? ", \(more) more" : ""),
                unknown > 0 ? "\(unknown) without a cost" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

extension Month.Day {
    var priced: Double { cost.values.reduce(0) { $0 + ($1 ?? 0) } }
    var perHour: (value: Double, hollow: Bool)? { costPerHour.map { ($0, false) } ?? (recorded && pricedHours > 0 ? (priced / pricedHours, true) : nil) }
    var context: Double? { ctxMedian?.first ?? nil }
    var perHourWords: String? {
        if let costPerHour {
            let why = [mainModel, topCard.map { "\($0.id) \(Say.money($0.cost))" }].compactMap { $0 }.joined(separator: ", ")
            return "\(Say.money(costPerHour))/session-h" + (flagged ? " · flagged" + (why.isEmpty ? "" : ": " + why) : "")
        }
        return pricedHours > 0 || sessionHours > 0 ? "under 5 priced session-h: out of cost per session-h" : nil
    }
    var noProjectWords: String? {
        noProject.sessionHours > 0 || noProject.tokens > 0 ? "no project: \(Say.hours(noProject.sessionHours)) session-h, \(Say.tokens(noProject.tokens)) tokens" : nil
    }
    var unpricedWords: String? { unpriced > 0 ? "\(unpriced) unpriced \(unpriced == 1 ? "reply" : "replies"), out of cost" : nil }
}

extension Landed.Sum {
    /// The day in words, for its notes.
    var words: String {
        if !recorded { return "done to main not recorded" }
        if landed == 0 { return "none landed on main" }
        let left = skipped > 0 ? " (\(skipped) skipped, no done time)" : ""
        guard let minutes, let rounds else { return "\(landed) landed on main\(left)" }
        let bad = split?.badGo ?? 0
        let go = ReleaseWords.split(self).map { $0 + (bad > 0 ? " (\(bad) with no usable go time left out)" : "") }
            ?? (split?.measured == 0 && measured > 0 ? (bad > 0 ? "no usable go time" : "done to go not recorded yet") : nil)
        return (["done to main \(Say.minutes(minutes))", Say.rounds(rounds), "\(landed) landed\(left)", go] + [tenth.map { "slowest tenth \(Say.minutes($0))" }]).compactMap { $0 }.joined(separator: " · ")
    }
}
