import Foundation

/// One line of a station's sheet: a card there, or a line of the version it holds.
struct StationRow: Equatable, Identifiable {
    var id: String
    /// The card it names, whether or not the board still holds it.
    var card: String?
    /// Its own words, which its short title comes from when the server gives it none.
    var text: String?
    /// When it came here, or stopped; a landed line's is when it merged, was tagged or was deployed.
    var since: String?
    var member: String?
    var info: CardInfo?
    var stop: StopFlag?
    /// In Building: how far its member has got, "2 of 5".
    var step: String?
    /// What it waits for, on a board that sends no `nowLine`.
    var wait = ""
    /// A landed line's version in words: "Planned for v1.5.0". None: the card isn't done.
    var landed: String?
    var version: String?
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
            let card = id, id = id ?? "Queued \(active[0].count + 1)"
            guard seen.insert(id).inserted else { return }
            let at = stages[id], h = s.holders?[id], f = s.progress?.facts?[id], way = feed?.cards[id]
            let i = fallback == 0 ? 0 : at.map { Self.place($0.stage) ?? fallback } ?? fallback
            let info = CardInfo(id, in: s, now: now)
            let member = at?.who ?? (s.progress?.members ?? [:]).sorted { $0.key < $1.key }.first { $0.value.contains(id) }?.key
            // a stopped card counts from its stop
            let stop = i == 0 ? nil : StopFlag(id, at: i, member: member, in: s)
            let since = stop != nil ? stop?.at : [taken, h?.at ?? at?.since ?? taken, f?.doneAt ?? h?.at, f?.doneAt ?? f?.at ?? h?.at, way?.queuedAt ?? h?.at, nil][i]
            let wait = switch i { case 2: at?.stage == .you ? "Waiting for you" : "Waiting for PM"; case 3: "Checking"; case 4: "Waiting for landing"; case 5: "Awaiting release"; default: "" }
            let step = i == 1 ? at?.step.flatMap { n in at?.steps.flatMap { n > 0 && $0 > 0 ? "\(n) of \($0)" : nil } } : nil
            active[i].append(StationRow(id: id, card: card, text: text, since: since, member: member, info: info, stop: stop, step: step, wait: wait))
        }
        s.next.forEach { add($0.id, $0.text, 0, $0.at) }
        started.forEach { add($0.id, $0.text, 1, $0.at) }
        s.inReview?.forEach { add($0.id, $0.text, 2) }
        // a member's card, or one in the landing round, that no list names yet
        for id in (s.progress?.members ?? [:]).sorted(by: { $0.key < $1.key }).flatMap(\.value) where stages[id]?.stage == .building { add(id, nil, 1) }
        s.landingProgress?.cards.forEach { add($0, nil, 4) }

        func line(_ i: Int, _ raw: String, _ id: String?, _ version: String?, _ landed: String, _ at: String?) {
            guard !VersionPlan.isSummary(raw) else { return }
            let card = id ?? ShippedLine.card(raw)
            let text = ShippedLine(raw).text
            lines[i].append(StationRow(id: Self.id(card, text, after: lines[i].filter { $0.version == version }), card: card, text: text, since: at, info: card.flatMap { CardInfo($0, in: s, now: now) }, landed: landed, version: version))
        }
        for g in s.doneGroups ?? [] where g.status == "none" { g.cards?.forEach { line(5, $0.text, $0.id, nil, "Not in a release yet", $0.at) } }
        for (i, g) in [(6, plan.next)] + plan.later.map({ (5, Optional($0)) }) { if let g { g.cards?.forEach { line(i, $0.text, $0.id, g.version, "Planned for \(g.version ?? "")", $0.at) } } }
        for t in plan.waiting { t.lines.forEach { line(7, $0.text, nil, t.tag, t.words, t.date) } }
        if let t = plan.live { t.lines.forEach { line(8, $0.text, nil, t.tag, t.words, t.deploy?.deployedAt) } }
        // with more than the map has lanes for, the stopped ones come first, as on the map
        for i in 1...4 where active[i].count > MapLayout.mostLanes { active[i] = active[i].filter { $0.stop != nil } + active[i].filter { $0.stop == nil } }
        // a member's card that just merged has no line yet
        rows = active.enumerated().map { i, cards in cards.filter { c in !lines[i].contains { $0.card == c.id } } + lines[i] }
    }

    /// The lines of a version from before the one in production.
    static func rows(of t: VersionPlan.Tag, in s: BoardState, now: Date) -> [StationRow] {
        t.lines.reduce(into: []) { rows, l in
            let card = ShippedLine.card(l.text), text = ShippedLine(l.text).text
            rows.append(StationRow(id: id(card, text, after: rows), card: card, text: text, info: card.flatMap { CardInfo($0, in: s, now: now) }, landed: t.words, version: t.tag))
        }
    }
    /// A landed line is known by its card and its words, so its open page stays its own when others land or it goes into a
    /// version. The same line twice in one version is told apart by which came first.
    private static func id(_ card: String?, _ text: String, after rows: [StationRow]) -> String {
        let id = (card ?? "") + " " + text, same = rows.filter { $0.card == card && $0.text == text }.count
        return same == 0 ? id : id + " \(same + 1)"
    }
    /// The first row of a card, with its station.
    func row(_ card: String, in s: BoardState, now: Date) -> (station: Int, row: StationRow)? { row(StationRow(id: card, card: card), in: s, now: now) }
    /// The row of a card's own sheet: a finished one's is the line its title is from, as a number can have a line in two versions.
    func row(of card: CardInfo, in s: BoardState, now: Date) -> (station: Int, row: StationRow)? {
        guard case let .done(line, group) = card.place else { return row(card.id, in: s, now: now) }
        return row(StationRow(id: Self.id(card.id, ShippedLine(line.text).text, after: []), card: card.id, version: group.version), in: s, now: now)
    }
    /// Where a row is now: itself, in the version it was in or another, or the first of its card.
    func row(_ was: StationRow, in s: BoardState, now: Date) -> (station: Int, row: StationRow)? {
        let all = rows.enumerated().flatMap { i, rows in rows.map { (station: i, row: $0) } } + plan.past.flatMap { Self.rows(of: $0, in: s, now: now) }.map { (station: 8, row: $0) }
        return all.first { $0.row.id == was.id && $0.row.version == was.version } ?? all.first { $0.row.id == was.id } ?? was.card.flatMap { card in all.first { $0.row.card == card } }
    }
    static func place(_ stage: Stage) -> Int? {
        switch stage { case .queued, .briefed: 0; case .building: 1; case .review, .you: 2; case .checks: 3; case .landing: 4; case .merged: 5; default: nil }
    }
}

extension VersionPlan.Tag {
    /// Which version a landed line is in, and what came of it (board/src/flow/StopList.tsx landedIn).
    var words: String {
        if let day = deploy?.deployedAt.flatMap(CardInfo.day) { return "In \(tag), deployed \(day)" }
        return "In \(tag)" + (date.flatMap(CardInfo.day).map { ", tagged \($0)" } ?? "")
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
