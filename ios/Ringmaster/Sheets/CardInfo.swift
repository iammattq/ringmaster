import Foundation

/// One card as its sheet shows it, gathered from the board: where it is, who has it and what it waits for.
struct CardInfo: Equatable {
    enum Place: Equatable { case queued(Todo), started, review(you: Bool), done(DoneGroup.Card, DoneGroup) }
    struct Now: Equatable { var text: String; var red: Bool }
    struct Fact: Equatable, Identifiable { var name: String; var value: String; var id: String { name } }
    /// Why it isn't moving: a block, a failed landing, a hold.
    struct Stop: Equatable { var label: String; var why: String; var tone: Tone; var at: String? }
    enum Tone: Equatable { case red, amber, hold }

    var id: String
    var title: String
    var place: Place
    var stage: Progress.At?
    var member: String?
    var line: CardLine?
    var holder: Now?
    var idea: String?
    var version: String?
    var stop: Stop?
    var facts: [Fact] = []
    var stats: Completed.Stats?

    /// Where the web looks for a card, in its order: In review, In progress, Queued, Done.
    init?(_ id: String, in s: BoardState, now: Date) {
        self.id = id
        let begun = s.progress?.started?.first { $0.id == id }, at = s.progress?.stages[id]
        if let c = s.inReview?.first(where: { $0.id == id }) { title = c.text; place = .review(you: c.you == true); member = c.who } else if let begun, at?.stage != .merged { title = begun.text; place = .started } else if let t = s.next.first(where: { $0.id == id }) { title = String(t.text.split(separator: "\n").first ?? ""); place = .queued(t) } else if let (c, g) = Self.done(id, s) { title = ShippedLine(c.text).text; place = .done(c, g) } else { return nil }
        stage = at
        member = at?.who ?? member ?? s.progress?.members?.first { $0.value.contains(id) }?.key
        let from = s.cardIdea?[id] ?? s.itemIdea?[id]
        idea = from.flatMap { key in s.ideas?.first { $0.id == key } }.map { $0.name ?? $0.title }
        version = s.releases?.targets?[id]
        line = CardLine.of(id, s, now: now)
        holder = s.holders?[id].map { Self.words($0, now) }
        switch place {
        case let .queued(t): stop = t.hold.map(Self.held)
        case let .done(c, g):
            version = nil
            let its = s.completed?.lines?.filter { $0.stats?.id == id } ?? []
            stats = (its.first { $0.release == g.version } ?? its.first)?.stats
            line = CardLine(kind: .done, lead: (c.at ?? stats?.to).flatMap(Self.day).map { "Merged \($0)" } ?? "Merged")
            holder = nil
        case .started, .review:
            stop = Self.stopped(id, s, member, now)
            if case .started = place { facts = Self.rows(id, s, member, begun, now) }
            if at?.nobody == true { line = CardLine(kind: .held, lead: "Not started · taken \(CardLine.since(begun?.at, now: now))"); member = nil }
        }
    }

    private static func done(_ id: String, _ s: BoardState) -> (DoneGroup.Card, DoneGroup)? {
        for g in s.doneGroups ?? [] { if let c = g.cards?.first(where: { $0.id == id }) { return (c, g) } }
        // shipped before the last version: its line is all the board still has of it
        if let l = s.completed?.lines?.first(where: { $0.stats?.id == id || ShippedLine.card($0.text) == id }) { return (.init(id: id, text: l.text), DoneGroup(version: l.release, status: "shipped", count: 0)) }
        return nil
    }

    /// The word beside its number in the details.
    var status: String {
        switch place {
        case .queued: "Queued"
        case .review(let you): you ? "Waiting on you" : "In review"
        case .done: "Done"
        case .started: stop?.tone == .red ? "Stopped" : stage?.nobody == true ? "Not started" : facts.first { $0.name == "Status" }?.value ?? "Started"
        }
    }

    /// Who has it now and for how long (core/board/holder.mjs holderWords); red past its usual time.
    static func words(_ h: Holder, _ now: Date) -> Now {
        guard let at = h.at.flatMap(When.date) else { return Now(text: h.lead, red: h.red == true) }
        let min = max(0, now.timeIntervalSince(at) / 60)
        let red = h.red == true || h.late.map { min > $0 } ?? false
        if h.kind == "landing", let of = h.of { return Now(text: "\(h.lead) \(Int(min))\u{a0}of\u{a0}\(of.formatted(.number.grouping(.never)))\u{a0}min", red: red) }
        return Now(text: "\(h.lead) · \(CardLine.span(min))", red: red)
    }

    private static func held(_ hold: Todo.Hold) -> Stop {
        if let rule = HoldRule(hold) { return Stop(label: rule.what, why: rule.why, tone: .hold) }
        let after = hold.after ?? []
        return Stop(label: after.isEmpty ? "Waiting" : "Waits for \(after.joined(separator: ", "))", why: hold.reason ?? "", tone: .hold)
    }

    /// Why a started card is stopped (board/src/flow/model.ts stopped, holder.mjs).
    static func stopped(_ id: String, _ s: BoardState, _ member: String?, _ now: Date) -> Stop? {
        let at = s.progress?.stages[id], h = s.holders?[id], f = s.progress?.facts?[id], said = member.flatMap { s.inbox?[$0] }
        func stop(_ label: String, _ since: String?, _ why: String? = nil) -> Stop {
            let ago = CardLine.since(since, now: now)
            return Stop(label: label, why: [ago, why ?? ""].filter { !$0.isEmpty }.joined(separator: why == nil ? "" : ": "), tone: .red, at: since)
        }
        // a member's line names its card; one that names none is about the card it is building
        if let said, said.kind == "blocked", at?.stage == .building || h?.red == true, said.names(id) {
            return Self.limit(said.text) ? stop("Stopped", said.at, "hit its usage limit") : stop("Blocked", said.at, said.text)
        }
        if h?.lead == "PM · landing failed", at?.stage != .building, ![f?.doneAt, f?.at].contains(where: { later($0, than: h?.at) }) { return stop("Landing failed", h?.at) }
        if at?.checks?.state == "failed" { return stop("PR checks failed", f?.at ?? h?.at) }
        if let h, h.red == true { return h.lead == "\(h.who) building" ? stop("\(h.who) silent", member.flatMap { s.watch?.people?[$0]?.lastSeen }) : stop(h.lead, h.at) }
        if let said, said.kind == "question", at?.stage == .building, said.names(id) { return Stop(label: "Waiting for the PM", why: "Asked \(CardLine.since(said.at, now: now)): \(said.text)", tone: .hold) }
        return nil
    }
    private static func later(_ a: String?, than b: String?) -> Bool {
        guard let a = a.flatMap(When.date), let b = b.flatMap(When.date) else { return false }
        return a > b
    }
    static func limit(_ text: String) -> Bool {
        text.contains(/(?i)^Codex reports its [^.]*? limit is used up\b|\brun (?:then )?ended (?:without done|badly) \(exit [^)]*?(?:hit your usage limit|usage limit reached)/)
    }

    /// What the web's dialog lists of the one who has it, as far as the board's state says it.
    private static func rows(_ id: String, _ s: BoardState, _ member: String?, _ begun: Progress.Started?, _ now: Date) -> [Fact] {
        guard let member else { return [] }
        let seen = s.watch?.people?[member], said = s.inbox?[member]?.names(id) == true ? s.inbox?[member] : nil, at = s.progress?.stages[id]
        var out: [Fact] = []
        func add(_ name: String, _ value: String?) { if let value, !value.isEmpty { out.append(Fact(name: name, value: value)) } }
        if let w = s.workers?[id] ?? s.workers?.values.first(where: { $0.who == member }) { add("Worker", "\(w.model) · \(w.effort) effort") }
        add("Status", said?.kind == "question" ? "Asked the PM \(CardLine.since(said?.at, now: now))" : seen?.parked.map { "Parked: \($0)" } ?? seen?.job ?? seen.map { $0.state == "active" ? "Working" : $0.state.prefix(1).uppercased() + $0.state.dropFirst() })
        add("Last seen", CardLine.since(seen?.lastSeen, now: now))
        if let step = at?.step, let steps = at?.steps { add("Step", "\(step) of \(steps)") }
        if let said, said.kind != "done", said.kind != "answer" { add("Latest", "\(said.kind), \(CardLine.since(said.at, now: now)): \(said.text)") }
        add("On it", CardLine.since(begun?.at ?? at?.since, now: now, ago: false))
        return out
    }

    /// "Dec 6"
    static func day(_ iso: String) -> String? {
        // a date alone is that day everywhere
        if iso.count == 10 { return (try? Date(iso, strategy: .iso8601.year().month().day())).map { $0.formatted(Date.FormatStyle(timeZone: .gmt).month(.abbreviated).day()) } }
        return When.date(iso)?.formatted(.dateTime.month(.abbreviated).day())
    }
}

extension InboxLine {
    /// Whether it is about this card: it names it, or names none. A question's or a decision's number ("Q3", "D-T783") is no card.
    func names(_ id: String) -> Bool {
        let codes = ShippedLine.cards(in: text.replacing(/\b[A-Z]-[A-Z]{1,4}\d+\w*/, with: ""))
        return codes.isEmpty || codes.contains(id)
    }
}

extension Completed.Stats {
    /// "2h 10m", "35m", "40s"
    static func duration(_ ms: Double) -> String {
        if ms < 59_500 { return "\(Int((ms / 1000).rounded()))s" }
        let m = Int((ms / 60_000).rounded())
        return m >= 60 ? "\(m / 60)h \(m % 60)m" : "\(m)m"
    }
    static func money(_ n: Double) -> String { n >= 10 ? "$\(Int(n.rounded()))" : "$" + n.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_CA"))) }
    static func count(_ n: Double) -> String { n.formatted(.number.precision(.fractionLength(0)).locale(Locale(identifier: "en_CA"))) }
    /// "claude-opus-5-5" → "Opus 5.5"
    static func model(_ id: String) -> String {
        guard let m = id.wholeMatch(of: /claude-([a-z]+)-(\d+)(?:-(\d+))?/) else { return id }
        return m.1.prefix(1).uppercased() + m.1.dropFirst() + " \(m.2)" + (m.3.map { ".\($0)" } ?? "")
    }
}
