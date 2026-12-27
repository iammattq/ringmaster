import Foundation

/// One line of a station's sheet: a card there, or a line of the version it holds.
struct StationRow: Equatable, Identifiable {
    var id: String
    /// Its card, when it names one.
    var card: String?
    var title: String
    var member: String?
    var age = ""
    var info: CardInfo?
    /// What it waits for, when its card doesn't say.
    var wait = ""
    var version: String?
    /// In the queue: when it was put there, and its own words, which its short title comes from (QueuedCards.swift).
    var queuedAt: String?
    var text: String?
}

/// What each station of the Flow map holds (board/src/flow/model.ts stations): the map counts by the same rules.
struct StationCards: Equatable {
    /// By station: Queued to Prod.
    var rows: [[StationRow]] = Array(repeating: [], count: 9)
    let plan: VersionPlan

    init(_ s: BoardState, feed: FlowFeed?, now: Date) {
        plan = VersionPlan(s)
        let stages = s.progress?.stages ?? [:], started = s.progress?.started ?? []
        var seen = Set<String>()
        var active: [[StationRow]] = Array(repeating: [], count: 9), lines = active
        func add(_ id: String?, _ text: String?, _ fallback: Int, _ taken: String? = nil) {
            let id = id ?? "Queued \(active[0].count + 1)"
            guard seen.insert(id).inserted else { return }
            let at = stages[id], h = s.holders?[id], f = s.progress?.facts?[id], way = feed?.cards[id]
            let i = fallback == 0 ? 0 : at.map { Self.place($0.stage) ?? fallback } ?? fallback
            let info = CardInfo(id, in: s, now: now)
            let since = info?.stop?.at ?? [taken, h?.at ?? at?.since ?? taken, f?.doneAt ?? h?.at, f?.doneAt ?? f?.at ?? h?.at, way?.queuedAt ?? h?.at, nil][i]
            let wait = switch i { case 0: ""; case 1: "Building"; case 2: "Waiting for PM"; case 3: "Checking"; case 4: "Waiting for landing"; default: "Awaiting release" }
            active[i].append(StationRow(id: id, card: info == nil ? nil : id, title: info?.title ?? text ?? id, member: info?.member ?? at?.who, age: CardLine.since(since, now: now, ago: false), info: info, wait: wait, queuedAt: i == 0 ? taken : nil, text: i == 0 ? text : nil))
        }
        s.next.forEach { add($0.id, $0.text, 0, $0.at) }
        started.forEach { add($0.id, $0.text, 1, $0.at) }
        s.inReview?.forEach { add($0.id, $0.text, 2) }
        // a member's card, or one in the landing round, that no list names yet
        for id in (s.progress?.members ?? [:]).sorted(by: { $0.key < $1.key }).flatMap(\.value) where stages[id]?.stage == .building { add(id, nil, 1) }
        s.landingProgress?.cards.forEach { add($0, nil, 4) }

        func line(_ i: Int, _ raw: String, _ id: String?, _ version: String?, _ wait: String, _ at: String?) {
            guard !VersionPlan.isSummary(raw) else { return }
            let card = id ?? ShippedLine.card(raw)
            lines[i].append(StationRow(id: "\(i) \(version ?? "") \(lines[i].count)", card: card, title: ShippedLine(raw).text, age: CardLine.since(at, now: now, ago: false), wait: wait, version: version))
        }
        for g in s.doneGroups ?? [] where g.status == "none" { g.cards?.forEach { line(5, $0.text, $0.id, nil, "Awaiting release", $0.at) } }
        for (i, g) in [(6, plan.next)] + plan.later.map({ (5, Optional($0)) }) { if let g { g.cards?.forEach { line(i, $0.text, $0.id, g.version, "Planned for \(g.version ?? "")", $0.at) } } }
        for t in plan.waiting { t.lines.forEach { line(7, $0.text, nil, t.tag, "Tagged \(t.tag)" + (plan.deploy == nil ? "" : " · to deploy"), t.date) } }
        if let t = plan.live { let at = t.deploy?.deployedAt; t.lines.forEach { line(8, $0.text, nil, t.tag, "Deployed \(t.tag) · \(at.flatMap(CardInfo.day) ?? "")", at) } }
        // a member's card that just merged has no line yet
        rows = active.enumerated().map { i, cards in cards.filter { c in !lines[i].contains { $0.card == c.id } } + lines[i] }
    }

    /// The lines of a version from before the one in production.
    static func rows(of t: VersionPlan.Tag) -> [StationRow] {
        t.lines.enumerated().map { i, l in StationRow(id: "\(t.tag) \(i)", card: ShippedLine.card(l.text), title: ShippedLine(l.text).text) }
    }
    static func place(_ stage: Stage) -> Int? {
        switch stage { case .queued, .briefed: 0; case .building: 1; case .review, .you: 2; case .checks: 3; case .landing: 4; case .merged: 5; default: nil }
    }
}

extension Releases.Deploy.At {
    struct Words: Equatable { enum Tone: Equatable { case busy, failed, done }; var tone: Tone; var text: String }
    /// Where its deploy stands: a press outranks a failure, a failure an earlier deploy (board/src/Release.tsx deployWords).
    var words: Words? {
        if deploying != nil { return Words(tone: .busy, text: "Deploying…") }
        if let f = deployFailed { return Words(tone: .failed, text: "Deploy failed: \(f.why)") }
        return deployedAt.map { Words(tone: .done, text: "Deployed \(CardInfo.day($0) ?? $0)") }
    }
}
