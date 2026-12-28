import SwiftUI

extension BoardState {
    func count(at stages: Stage...) -> Int { progress?.stages.values.count { stages.contains($0.stage) } ?? 0 }
    /// PR checks and Landing CI, where the project doesn't use them (T1105); an older server doesn't say, and then all show.
    var unusedStations: [Int] { [(3, mapStations?.checks), (4, mapStations?.landing)].compactMap { $1 == false ? $0 : nil } }
}

/// How a station, a line or a card is doing, in the Flow map's four colours.
enum Tone: Sendable {
    case good, late, stop, idle
    var color: Color { switch self { case .good: .good; case .late: .amber; case .stop: .red; case .idle: .faint } }
}

/// One stop of the Flow map: what is there, how it is doing and its line of words (board/src/flow/model.ts, rule for rule).
struct Station: Equatable {
    var name: String
    /// What the map draws there, stopped ones first when there are more than its lanes.
    var cards: [MapCard]
    /// Everything there, for its details: a card two versions name has a row in both.
    var rows: [MapCard]
    var tone: Tone
    /// The tone of its cards that haven't stopped.
    var rest: Tone
    var caption: String
    /// How many; Prod's is the version that is out.
    var count: String

    /// A caption on the map, broken between its parts so that a line keeps clear of the PM's stop (model.ts captionLines).
    static func captionLines(_ caption: String, most: Int = 33) -> [String] {
        caption.split(separator: " · ").reduce(into: []) { lines, part in
            if let last = lines.last, last.count + 3 + part.count <= most { lines[lines.count - 1] = last + " · " + part } else { lines.append(String(part)) }
        }
    }
    static let names = ["Queued", "Building", "Review", "PR checks", "Landing CI", "Ready", "Release", "Deploy", "Prod"]
    /// The minutes past which a station's oldest card makes it late.
    static let limits = [80.1, 30.6, 33.4, 33.4, 8.9, 137.7, .infinity, .infinity, .infinity]
    private static let landing = "Landing failed", checks = "PR checks failed"

    /// The cards that have chips, in order. In Queued, those held on a card and the ones they wait on come first.
    static func chips(_ cards: [MapCard], at station: Int) -> [MapCard] {
        let shown = cards.filter { !$0.plain }
        guard station == 0 else { return shown }
        let waited = Set(shown.flatMap(\.waitsOn)), first = { (c: MapCard) in !c.waitsOn.isEmpty || waited.contains(c.id) }
        return shown.filter(first) + shown.filter { !first($0) }
    }
    /// The cards on a station's lanes, Building to Landing CI: Building fans out all of its own, the others up to the most
    /// there are lanes for, and `more` counts the rest.
    static func seated(_ cards: [MapCard], at station: Int) -> (cards: [MapCard], more: Int) {
        let most = station == 1 ? Int.max : MapLayout.mostLanes
        return (Array(cards.prefix(most)), max(0, cards.count - most))
    }

    /// "40s", "8m", "2h 5m", "3d 4h"
    static func elapsed(_ minutes: Double) -> String {
        guard minutes.isFinite else { return "" }
        let m = Int(minutes)
        return minutes < 1 ? "\(Int(minutes * 60))s" : m < 60 ? "\(m)m" : m < 1440 ? "\(m / 60)h \(m % 60)m" : "\(m / 1440)d \(m / 60 % 24)h"
    }

    /// Landing CI's line: a running round's step says its time left, or how far over its usual time it is.
    static func landingCaption(_ round: LandingProgress?, queued: Int, now: Date) -> String {
        var words = [round == nil ? "Ready" : "Running"]
        if let round, let usual = round.stepAbout, usual > 0, let at = MapTime.date(round.stepAt) {
            let left = usual - now.timeIntervalSince(at), minutes = max(1, Int((abs(left) / 60).rounded()))
            words.append(left < 0 ? "\(minutes) min over" : "about \(minutes) min left")
        }
        return (words + ["\(queued) queued"]).joined(separator: " · ")
    }

    /// A new state never moves a card back on its lane: it keeps the place it had, unless it was sent back or moved on.
    static func carry(_ before: [Station]?, _ stops: [Station], now: Date) -> [Station] {
        guard let before else { return stops }
        var out = stops
        for i in 1...3 {
            let was = Dictionary(before[i].cards.compactMap { c in c.ride.map { (c.id, $0) } }, uniquingKeysWith: { a, _ in a })
            for k in out[i].cards.indices {
                guard let old = was[out[i].cards[k].id], let ride = out[i].cards[k].ride, i != 1 || old.since == ride.since else { continue }
                out[i].cards[k].ride?.floor = old.place(now)
            }
        }
        return out
    }

    /// Why a card is stopped and since when: what turns its station red. A question, a hold and a slow suite stop nothing;
    /// nor does a landing's send-back once someone is on it.
    private static func stopped(_ i: Int, _ member: String?, _ h: Holder?, _ wait: Wait?, checks: String?, _ f: Progress.Facts?, seen: String?) -> (reason: String, at: String?)? {
        if let wait, wait.kind == "blocked" { return ((member ?? "") + (wait.limitHit ? " stopped · hit its usage limit" : " blocked · " + wait.text), wait.at ?? h?.at) }
        if let h, h.lead == "PM · landing failed", i != 1 {
            let failed = MapTime.date(h.at)
            let since = [f?.doneAt, f?.at].contains { at in if let at = MapTime.date(at), let failed { at > failed } else { false } }
            if !since { return (landing, h.at) }
        }
        if checks == "failed" { return (Self.checks, f?.at ?? h?.at) }
        guard let h, h.red == true else { return nil }
        // red while "building": the watchdog has heard nothing from its member since `seen`
        return h.lead == h.who + " building" ? (h.who + " silent", seen) : (h.lead, h.at)
    }

    static func all(_ state: BoardState, feed: FlowFeed? = nil, now: Date) -> [Station] {
        var lists = names.map { _ in [MapCard]() }, rows = lists, seen = Set<String>()
        let stages = state.progress?.stages ?? [:], members = (state.progress?.members ?? [:]).sorted { $0.key < $1.key }
        let usual = state.estimates, round = state.landingProgress
        func age(_ at: String?) -> Double { MapTime.date(at).map { max(0, now.timeIntervalSince($0) / 60) } ?? .nan }
        func add(_ i: Int, _ card: MapCard) { if seen.insert(card.id).inserted { lists[i].append(card) } }

        func ride(_ id: String, _ i: Int, at: String?, tier: String?) -> MapCard.Ride? {
            let f = state.progress?.facts?[id]
            // with none on record it waits at the lane's start, never overdue
            let since = MapTime.date(f?.since ?? f?.doneAt ?? f?.at ?? f?.item?.at)
            switch i {
            case 1: return .init(since: MapTime.date(stages[id]?.since ?? at), usual: tier.flatMap { usual?.tiers?[$0] } ?? usual?.building ?? 15)
            case 2: return .init(since: since, usual: usual?.review ?? 15)
            case 3: return .init(since: since, usual: usual?.checks ?? 5)
            case 4: // its round's clock
                guard let round, round.cards.contains(id) else { return nil }
                return .init(since: MapTime.date(round.at), usual: round.about.flatMap { $0 > 0 ? $0 / 60 : nil } ?? usual?.landing ?? 4)
            default: return nil
            }
        }
        func active(_ given: String?, _ text: String?, at: String? = nil, tier: String? = nil, hold: Todo.Hold? = nil, _ fallback: Int) {
            let id = given ?? "Queued \(lists[0].count + 1)", s = stages[id], h = state.holders?[id], f = state.progress?.facts?[id], history = feed?.cards[id]
            let member = s?.who ?? members.first { $0.value.contains(id) }?.key
            let places: [Stage: Int] = [.queued: 0, .briefed: 0, .building: 1, .review: 2, .you: 2, .checks: 3, .landing: 4, .merged: 5]
            let i = fallback == 0 ? 0 : s.flatMap { places[$0.stage] } ?? fallback
            let since = [at, h?.at ?? s?.since ?? at, f?.doneAt ?? h?.at, f?.doneAt ?? f?.at ?? h?.at, history?.queuedAt ?? h?.at, nil][i]
            // past Building a member's block shows on the one card the server gave it
            let block = member.flatMap { state.waits?[$0] }, waiting = i == 1 ? block : nil
            let stop = stopped(i, member, h, waiting ?? (h?.red == true ? block : nil), checks: s?.checks?.state, f, seen: i == 1 ? member.flatMap { state.watch?.people?[$0]?.lastSeen } : nil)
            let rule = i == 0 ? RuleHold(hold) : nil // started, it's held no more
            let waitsOn = rule.map(\.on) ?? (i == 0 ? hold?.after ?? [] : [])
            // whoever has it now: the server names the builder on every card, also one that waits
            let yours = h.map { $0.kind == "you" } ?? (s?.stage == .you), outside = s?.outside == true
            let reason = i == 2 ? (s?.stage == .you ? "Waiting for you" : outside ? "With \(s?.who ?? "")" : "Waiting for PM") : ""
            add(i, MapCard(id: id, title: text.flatMap { $0.isEmpty ? nil : $0 } ?? id, member: member, who: i < 1 || i > 4 || yours ? nil : h?.kind == "pm" ? "PM" : member,
                           age: age(stop == nil ? since : stop?.at), failed: stop != nil, held: hold != nil, waitsOn: waitsOn, rule: rule != nil,
                           reason: stop?.reason ?? rule?.text ?? (waitsOn.isEmpty ? nil : "Waits for " + waitsOn.joined(separator: ", ")),
                           outside: i == 2 && s?.stage == .review && outside && h?.kind != "pm" && stop == nil, outsider: outside,
                           taken: i == 0 && fallback > 0 ? s?.nobody == true ? .nobody : .up : nil,
                           steps: i == 1 ? s?.step.flatMap { n in s?.steps.flatMap { n > 0 && $0 > 0 ? "step \(n) of \($0)" : nil } } : nil,
                           ride: ride(id, i, at: at, tier: tier), history: history,
                           wait: [hold?.reason, waiting?.text, h?.lead].compactMap(\.self).first { !$0.isEmpty } ?? reason))
        }
        for t in state.next { active(t.id, t.text, at: t.at, hold: t.hold, 0) }
        for t in state.progress?.started ?? [] { active(t.id, t.text, at: t.at, tier: t.tier, 1) }
        for t in state.inReview ?? [] { active(t.id, t.text, 2) }
        // stages also hold finished cards: only an assignment or the runner adds a missing one
        for id in members.flatMap(\.value) where !seen.contains(id) && stages[id]?.stage == .building { active(id, nil, 1) }
        for id in round?.cards ?? [] where !seen.contains(id) { active(id, nil, 4) }

        // landed lines no version holds and the versions after the next; the next; the tags to deploy; the one deployed
        var plain = 0
        func line(_ i: Int, _ raw: String, _ id: String?, _ version: String?, _ at: String?, failed: Bool = false) {
            if MapVersions.isSummary(raw) { return }
            let code = id ?? MapVersions.code(raw)
            if code == nil { plain += 1 }
            let card = MapCard(id: code ?? "Line \(plain)", title: MapVersions.words(raw), plain: code == nil, age: age(at), version: version, failed: failed, history: code.flatMap { feed?.cards[$0] })
            rows[i].append(card)
            add(i, card)
        }
        let v = MapVersions(state), groups = state.doneGroups ?? []
        for g in groups where g.status == "none" { for t in g.cards ?? [] { line(5, t.text, t.id, nil, t.at) } }
        for (n, g) in v.planned.enumerated() { for t in g.cards ?? [] { line(n == 0 ? 6 : 5, t.text, t.id, g.version, t.at) } }
        for t in v.waiting { for l in t.lines { line(7, l, nil, t.tag, t.date, failed: t.deploy?.deployFailed != nil) } }
        if let live = v.live { for l in live.lines { line(8, l, nil, live.tag, live.deploy?.deployedAt) } }

        let next = v.planned.first, later = v.planned.dropFirst().first
        let undeployed = v.waiting.first { $0.deploy?.deployFailed != nil }, paused = state.landing?.hasPrefix("Landing paused") == true
        return names.indices.map { i in
            var cards = lists[i]
            // a card a later version already holds waits for that version: it makes Ready no bottleneck
            func longest(_ of: [MapCard]) -> Double { of.filter { !$0.outside && (i != 5 || $0.version == nil) }.map(\.age).filter(\.isFinite).max() ?? -.infinity }
            // a station a card stopped counts from that card's stop, and draws it even past its lanes
            let bad = i < 5 ? cards.filter(\.failed) : [], well = i < 5 ? cards.filter { !$0.failed } : cards
            if !bad.isEmpty, cards.count > MapLayout.mostLanes { cards = bad + well }
            let oldest = longest(bad.isEmpty ? cards : bad), halted = i == 4 && paused
            let stop = halted || (i == 7 && undeployed != nil) || cards.contains(where: \.failed)
            let cause = (bad.first { $0.age == oldest } ?? bad.first)?.reason, broke = cause == landing || cause == checks ? "Failed" : "Blocked"
            // the last four hold versions, which can have no cards of their own
            let listed = i < 5 ? cards : cards.filter { c in !rows[i].contains { $0.id == c.id } } + rows[i]
            let holds = [5: later != nil, 6: next != nil, 7: !v.waiting.isEmpty, 8: v.live != nil][i] == true || !listed.isEmpty
            let word: String
            switch i {
            case 0:
                let held = cards.filter(\.held), frozen = held.count { $0.wait.localizedCaseInsensitiveContains("freeze") }
                // ready is only a card no one has taken up (model.ts): each part once, and they add up to the station's number
                let nobody = cards.count { $0.taken == .nobody }, up = cards.count { $0.taken == .up }
                word = [(cards.count - held.count - nobody - up, "ready"), (nobody, "nobody on it"), (up, "taken up"), (held.count - frozen, "held"), (frozen, "frozen")]
                    .filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
            case 1: word = stop ? broke : "In progress"
            case 2: word = stop ? broke : cards.contains { $0.wait.lowercased().starts(with: /waiting (on|for) you\b/) } ? "Waiting for you" : cards.allSatisfy(\.outside) ? "Reviewed" : "Waiting for PM"
            case 3: word = stop ? broke : "Checking"
            case 4: word = stop ? "\(paused ? "Paused" : broke) · \(cards.count) queued" : landingCaption(round, queued: cards.count, now: now)
            case 5: word = later.flatMap { g in listed.contains { $0.version == nil } ? nil : "\(g.version ?? "") · planned" } ?? "Landed"
            case 6: word = next.map { "\($0.version ?? "") · next" } ?? ""
            case 7: word = undeployed.map { $0.tag + " · failed" } ?? v.waiting.first.map { $0.tag + (v.deploys ? " · to deploy" : " · tagged") } ?? ""
            default: word = v.live.map { "Deployed " + MapTime.day($0.deploy?.deployedAt) } ?? (v.deploys ? "Not deployed yet" : "Not recorded")
            }
            let time = [1, 2, 3, 5].contains(i) ? elapsed(oldest) : ""
            return Station(name: names[i], cards: cards, rows: listed, tone: stop ? .stop : oldest > limits[i] ? .late : holds ? .good : .idle,
                           rest: halted ? .stop : i != 1 && longest(well) > limits[i] ? .late : .good,
                           caption: !holds && i != 4 && i != 8 ? "Idle" : time.isEmpty ? word : "\(word) · \(time)",
                           count: i == 7 ? "\(v.waiting.count)" : i == 8 ? v.live?.tag ?? (v.deploys ? "–" : "?") : "\(listed.count)")
        }
    }
}
