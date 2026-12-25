import Foundation

// The sample board's month: made-up days, the same every time, so a picture only changes when the page does.

extension SamplePages {
    private static let lastDay = 24
    /// The 30 days to December 24, or the calendar month asked for as far as the sample goes.
    private static func window(_ month: String?) -> [String] {
        let all = (17...30).map { String(format: "2026-11-%02d", $0) } + (1...lastDay).map { String(format: "2026-12-%02d", $0) }
        guard let month else { return Array(all.suffix(30)) }
        let asked = all.filter { $0.hasPrefix(month) }, rest = month == "2026-11" ? (1...16).map { String(format: "2026-11-%02d", $0) } : []
        return rest + asked
    }
    /// A day's place in the sample, from November 17; nil before it.
    private static func place(_ day: String) -> Int? {
        guard let d = Int(day.suffix(2)) else { return nil }
        return day.hasPrefix("2026-12") ? d + 13 : d >= 17 ? d - 17 : nil
    }
    // 38 days from November 17: a quiet day or two, two dear ones
    private static let hours: [Double] = [7, 9.5, 8, 10.5, 3.2, 0, 9, 11, 12.5, 9, 7.5, 4.1, 6, 10, 12, 13.5, 9, 8.5, 3.6, 2, 9.5, 12, 14, 11, 10.5, 5.5, 6, 11.5, 13, 9.5, 12, 15.5, 8, 7, 12.5, 16, 14, 11.5]
    private static let finished = [3, 4, 2, 5, 1, 0, 4, 5, 6, 3, 3, 1, 2, 5, 3, 6, 4, 0, 2, 6, 7, 5, 4, 8, 1, 3, 6, 9, 7, 5, 6, 2, 4, 8, 10, 7, 6, 9]
    private static let landing: [Double?] = [nil, 64, 58, 71, nil, nil, 52, 61, 47, 55, 49, nil, 44, 51, 38, 46, 42, nil, 35, 41, 44, 33, 37, 29, nil, 34, 28, 36, 31, 27, 33, 25, 30, 26, 32, 24, 28, 22]
    private static let dear = [16: 1.9, 31: 1.75]
    /// Between 0 and 1, the same for the same two numbers.
    private static func noise(_ a: Int, _ b: Int) -> Double { let v = sin(Double(a) * 12.9898 + Double(b) * 78.233) * 43758.5453; return v - v.rounded(.down) }

    static func month(_ month: String?) -> Month {
        let names = window(month)
        var cards: [Month.Card] = []
        var days = names.map { name -> Month.Day in
            guard let i = place(name), hours[i] > 0 else {
                return .init(day: name, recorded: false, sessionHours: 0, peak: 0, tokens: [:], cost: [:], pmCost: 0, noProject: .init(sessionHours: 0, tokens: 0), unpriced: 0, pricedHours: 0, flagged: false, cards: place(name) == nil ? nil : [:])
            }
            let h = hours[i], base = h * 4.1e6 * (0.85 + 0.3 * noise(i, 1))
            var tokens = ["Opus": base * 0.62, "Sonnet": base * (0.2 + 0.08 * noise(i, 2)), "Haiku": base * 0.06]
            if i % 5 == 2 { tokens["Fable"] = base * 0.16 }
            let codex = i % 4 == 1
            if codex { tokens["Codex"] = base * 0.11 }
            let rate = 1.1 * (0.85 + 0.3 * noise(i, 3)) * (dear[i] ?? 1), spend = h * rate
            let share = ["Opus": 0.72, "Sonnet": 0.2, "Haiku": 0.02, "Fable": 0.18]
            var cost: [String: Double?] = [:]
            for m in tokens.keys { cost[m] = .some(share[m].map { $0 * spend }) }
            let priced = cost.values.reduce(0) { $0 + ($1 ?? 0) }
            let n = finished[i], ledger = n / 4, field = i % 3 == 0 && n > 2 ? 1 : 0
            var top: Month.Day.TopCard?
            for k in 0..<n {
                let project = k < ledger ? "Ledger" : k < ledger + field ? "Fieldnotes" : "Trailhead", c = 0.6 + 2.6 * noise(i, 10 + k) + (noise(i, 40 + k) > 0.9 ? 4 : 0)
                let card = Month.Card(id: "\(project == "Trailhead" ? "T" : project == "Ledger" ? "L" : "F")\(i * 2 + k)", project: project, day: name, cost: (i + k) % 17 == 5 ? nil : (c * 100).rounded() / 100)
                cards.append(card)
                if let cost = card.cost, cost > top?.cost ?? 0 { top = .init(id: card.id, cost: cost) }
            }
            let done = ["Trailhead": n - ledger - field, "Ledger": ledger, "Fieldnotes": field].filter { $0.value > 0 }
            return .init(day: name, recorded: true, sessionHours: h, peak: (h / 3.2).rounded(.up), tokens: tokens, cost: cost, pmCost: priced * (0.24 + 0.1 * noise(i, 4)), noProject: .init(sessionHours: i % 6 == 0 ? 0.5 : 0, tokens: i % 6 == 0 ? 4.2e5 : 0),
                         unpriced: codex ? 40 + i : 0, ctxMedian: i < 9 ? [150_000, 200_000] : i < 22 ? [100_000, 150_000] : [70000, 100_000], pricedHours: h, costPerHour: h >= Month.fewHours ? priced / h : nil, flagged: false, mainModel: "Opus", topCard: top, cards: done)
        }
        let median = Month.median(days.map(\.costPerHour)), costs = cards.compactMap(\.cost).sorted()
        for i in days.indices { days[i].flagged = (days[i].costPerHour ?? 0) > (median ?? 0) * 1.5 }
        return Month(end: names.last ?? "2026-12-24", days: days, median: median, since: "2026-11-17", month: month, cards: cards,
                     cardCost: .init(median: Month.median(costs), p90: costs.count < 10 ? nil : costs[Int(Double(costs.count - 1) * 0.9)], priced: costs.count, unknown: cards.count - costs.count), cardsSince: "2026-11-17")
    }

    /// Trailhead's cards from done to main; the other two have landed none.
    static func landed(_ project: String, _ month: String?) -> Landed {
        let mine = project == Self.project
        func day(_ name: String) -> Landed.Sum {
            guard mine, let i = place(name), i > 0 else { return .init(day: name, recorded: false, landed: 0, measured: 0, skipped: 0) }
            guard let m = landing[i] else { return .init(day: name, recorded: true, landed: 0, measured: 0, skipped: 0) }
            let n = max(1, finished[i] - finished[i] / 4)
            return .init(day: name, recorded: true, landed: n, measured: n, minutes: m, rounds: i % 3 == 0 ? 2 : 1.5, skipped: 0, tenth: n < 5 ? nil : m * 2.6, split: .init(noGo: 0, badGo: 0, doneToGo: (m * 0.6).rounded(), goToMain: (m * 0.35).rounded()))
        }
        func release(_ version: String, _ m: Double?, _ n: Int) -> Landed.Sum {
            .init(version: version, recorded: m != nil, landed: n, measured: m == nil ? 0 : n, minutes: m, rounds: m == nil ? nil : 1.5, skipped: 0, tenth: n < 5 ? nil : m.map { $0 * 2.6 }, split: m.map { .init(noGo: 1, badGo: 0, doneToGo: ($0 * 0.6).rounded(), goToMain: ($0 * 0.35).rounded()) })
        }
        return Landed(name: project, since: mine ? "2026-11-17T09:00:00.000Z" : nil, baseline: day("2026-12-06"), days: window(month).map(day),
                      releases: mine ? [release("v1.0.0", nil, 14), release("v1.1.0", 58, 11), release("v1.2.0", 45, 2), release("v1.3.0", 37, 16), release("v1.4.0", 29, 20)] : [],
                      waiting: .init(limit: 60, cards: mine ? [.init(code: "T41", on: "checks", mins: 74)] : []))
    }
}
