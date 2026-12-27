import SwiftUI

// The cards of every stop past Queued, by the web's rules (board/src/flow/StopList.tsx): a change there is a change here.
// Each has its number, its time, a short title and one status; the rest is on the card's own page.

/// The short titles the server gives cards (core/board/card-titles.mjs): `now`, those at a stop; `landed`, finished ones
/// whose number means one line alone.
struct CardTitles: Decodable, Equatable, Sendable { var now: [String: String]?; var landed: [String: String]? }
extension KeyedDecodingContainer {
    /// The state's `cardTitles` (its own decoder calls this one): titles that can't be read are none, and the rest of the state still loads.
    func decodeIfPresent(_: CardTitles.Type, forKey key: Key) throws -> CardTitles? { try? decode(CardTitles.self, forKey: key) }
}

/// That a card stopped, in a word or two, and since when (board/src/flow/model.ts stopped).
struct StopFlag: Equatable {
    var word: String
    var at: String?
    /// The whole of it: a block's own words, or what its holder says.
    var why: String?

    init?(_ id: String, at station: Int, member: String?, in s: BoardState) {
        let h = s.holders?[id], f = s.progress?.facts?[id], block = member.flatMap { s.waits?[$0] }
        // past Building a member's block shows on the one card the server gave it
        if let block, block.kind == "blocked", station == 1 || h?.red == true { self.init(word: block.limitHit ? "Usage limit" : "Blocked", at: block.at ?? h?.at, why: block.text) }
        else if let h, h.lead == "PM · landing failed", station != 1, !Self.fixed(f, since: h.at) { self.init(word: "Landing failed", at: h.at) }
        else if s.progress?.stages[id]?.checks?.state == "failed" { self.init(word: "Checks failed", at: f?.at ?? h?.at) }
        else if let h, h.red == true {
            // red while "building": the watchdog has heard nothing from its member since it was last seen
            let silent = h.lead == h.who + " building"
            self.init(word: silent ? "Gone silent" : "Stopped", at: silent ? station == 1 ? member.flatMap { s.watch?.people?[$0]?.lastSeen } : nil : h.at, why: silent ? nil : h.lead)
        } else { return nil }
    }
    init(word: String, at: String?, why: String? = nil) { self.word = word; self.at = at; self.why = why }
    private static func fixed(_ f: Progress.Facts?, since at: String?) -> Bool {
        guard let failed = at.flatMap(When.date) else { return false }
        return [f?.doneAt, f?.at].contains { $0.flatMap(When.date).map { $0 > failed } ?? false }
    }
}

extension QueuedWait {
    /// What a card waits for past Queued, by the kinds the sentence over the map counts, so the two can't disagree.
    private static let held: [String: QueuedWait] = [
        "you": .init(own: "Waits for you", .amber), "pc": .init(own: "Waits for the PC", .grey), "checks": .init(own: "Waits for checks", .grey),
        "pmLate": .init(own: "Waits for the PM", .grey), "other": .init(own: "On hold", .grey), "stop": .init(own: "Stopped", .red), "limit": .init(own: "Usage limit", .red),
    ]
    private static func say(_ words: String = "") -> QueuedWait { .init(words: words.isEmpty ? nil : words, said: words) }

    /// A card's one status from Building to Landing CI: that it stopped, what it waits for, else what is happening to it. None
    /// in the last four, where the version's head says it.
    static func status(_ row: StationRow, at station: Int, in s: BoardState) -> QueuedWait {
        let line = s.nowLine, id = row.card ?? row.id, kind = line?.waits?[id]
        if station > 4 { return say() }
        if let stop = row.stop { return .init(own: stop.word, .red) }
        // a question the PM has just got is work going on
        if station == 1 { return kind.flatMap { held[$0] } ?? say(row.step.map { "Step \($0)" } ?? "") }
        // nothing can land: a card that waits for that, or that is ready and has no wait of its own, says why
        let on = s.progress?.facts?[id]?.waiting?.on
        if station == 4, let landing = line?.landing, on == "paused" || on == "main" || (kind == "checks" && on != "checks") { return .init(own: landing == "paused" ? "Landing paused" : "Waits for a fix", .grey) }
        guard let kind else { return say() }
        if let wait = held[kind] { return wait }
        if kind == "pm" { return say("Being reviewed") }
        if station == 2 { return say("Reviewed") } // at work in Review: with the session that built it
        if station == 3 { return say("Checks running") }
        let round = s.landingProgress?.cards ?? []
        if round.contains(id) { return say("Landing now") }
        // of those that wait only for their turn, the first in the queue's own order
        return say(line?.turns?.first { line?.waits?[$0] == "work" && !round.contains($0) } == id ? "Next to land" : "")
    }
}

extension QueuedCard {
    /// A row of any stop. A landed line has its own words when its number isn't its alone, and no number when it names no card.
    init(_ row: StationRow, at station: Int, in s: BoardState, now: Date) {
        guard station > 0 else { self.init(row, in: s, now: now); return }
        let titles = row.landed == nil ? s.cardTitles?.now : s.cardTitles?.landed, known = row.card.flatMap { titles?[$0] } ?? ""
        let (time, said) = Self.time(row.since, now: now)
        self.init(id: row.id, number: row.card ?? (row.landed == nil ? row.id : ""), time: time, timeSaid: said, lead: "For",
                  title: known.isEmpty ? Self.start(row.text == row.id ? nil : row.text) : known, wait: .status(row, at: station, in: s), opens: row.card != nil || row.landed != nil)
    }
}

extension StationRow {
    /// Its card, with this line's own words: a number can have a line in two versions.
    var shown: CardInfo? {
        guard var card = info else { return nil }
        if landed != nil, let text { card.title = text }
        return card
    }
    /// What a card's row leaves out, on its page: where it is and since when, who has it, and the version it is in or planned for.
    func facts(at station: Int, in s: BoardState, now: Date) -> [CardInfo.Fact] {
        let time = QueuedCard.time(since, now: now).0
        guard landed == nil else { return [.init(name: "Release", value: landed ?? "")] }
        guard 1...5 ~= station else { return [] }
        let status = QueuedWait.status(self, at: station, in: s).said
        return [.init(name: "Where", value: [Station.names[station], status.isEmpty ? wait : status, time].filter { !$0.isEmpty }.joined(separator: " · "))]
            + (member.map { [.init(name: "With", value: $0)] } ?? [])
            // the card's own lines say why it stopped, where they know
            + (info?.stop?.tone == .red ? [] : stop?.why.map { [.init(name: "Why", value: $0)] } ?? [])
    }
}

/// A row the board holds no card for, a landed line or one that just merged: its words in full, where it is or its version,
/// and the History of the card it names.
struct LineDetails: View {
    let row: StationRow, title: String, facts: [CardInfo.Fact], way: CardHistory?, noHistory: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(title).font(.inter(22, .semibold)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            Rows { ForEach(facts) { FactRow(name: $0.name, value: $0.value) } }
            if row.card != nil { CardWay(way: way, noHistory: noHistory) }
        }
    }
}
