import Foundation

/// A card's one line on where it is, in the web board's own words (core/board/status-line.mjs): a change there is a change here.
struct CardLine: Equatable, Sendable {
    enum Kind: Equatable, Sendable { case landing, held, building, review, checks, you, done }
    var kind: Kind
    var lead: String
    var age = ""
    /// The words a team rule's hold starts with, shown in the hold's colour.
    var flag: String?
    var text: String { age.isEmpty ? lead : "\(lead) · \(age)" }

    static let stale = 30.0
    private static let nb = "\u{a0}"

    /// "4 min", "2 h", "1 h 20 min", "3 d"
    static func span(_ minutes: Double) -> String {
        let m = max(0, Int(minutes)), h = m / 60
        if m < 60 { return "\(m)\(nb)min" }
        if h < 48 { return "\(h)\(nb)h" + (m % 60 > 0 && h < 10 ? "\(nb)\(m % 60)\(nb)min" : "") }
        return "\(h / 24)\(nb)d"
    }
    static func since(_ at: String?, now: Date, ago: Bool = true) -> String {
        guard let m = minutes(at, now) else { return "" }
        return ago && m < 1 ? "just\(nb)now" : span(m) + (ago ? "\(nb)ago" : "")
    }
    /// A release's date is a day alone: from its start in UTC, as the web counts it.
    private static func minutes(_ at: String?, _ now: Date) -> Double? {
        at.flatMap { When.date($0) ?? (try? Date($0, strategy: .iso8601.year().month().day())) }.map { now.timeIntervalSince($0) / 60 }
    }

    /// A progress line's first clause, without the card codes it starts with.
    static func clause(_ text: String) -> String {
        let rest = text.replacing(/^(?:\s*(?:[·,+&\/]|and)?\s*[A-Z]{1,4}\d+[a-z]?(?![A-Za-z0-9]))+\s*[:·\-]?\s*/, with: "")
        return String(rest.split(separator: /;\s|,\s|\s\(|\s—\s|\.\s/, maxSplits: 1, omittingEmptySubsequences: false).first ?? "").trimmingCharacters(in: .whitespaces)
    }

    static func of(_ id: String, _ s: BoardState, now: Date) -> CardLine? {
        let at = s.progress?.stages[id], fact = s.progress?.facts?[id] ?? .init()
        if at?.stage == .landing {
            let running = ["whole suite": "whole suite running", "rerun": "rerunning failed tests", "finding which card": "finding which card failed", "main alone": "testing main on its own", "landing": "merging into main"]
            let waits = ["main": "main tests failed", "reviewer": "waits for review", "member": "waits for a fix"]
            let more = fact.running.map { running[$0] } ?? fact.waiting?.on.flatMap { waits[$0] }
            return CardLine(kind: .landing, lead: ["Approved", "landing", more ?? nil].compactMap(\.self).joined(separator: " · "))
        }
        if let hold = s.next.first(where: { $0.id == id })?.hold {
            let age = since(hold.at, now: now, ago: false)
            if let rule = HoldRule(hold) { return CardLine(kind: .held, lead: rule.text, age: age, flag: rule.what) }
            let after = hold.after ?? []
            return CardLine(kind: .held, lead: "Waiting: " + (hold.reason.flatMap { $0.isEmpty ? nil : $0 } ?? (after.isEmpty ? "held" : "after " + after.joined(separator: ", "))), age: age)
        }
        guard let at else { return nil }
        let who = at.who ?? "PM"
        switch at.stage {
        case .building:
            guard let last = fact.last else {
                return CardLine(kind: .building, lead: "\(who) · \(at.since == nil ? "started" : "sent back")", age: since(at.since ?? s.progress?.started?.first { $0.id == id }?.at, now: now))
            }
            let what = clause(last.text)
            // stale: the age leads, so a cut takes the clause and never the time
            if let m = minutes(last.at, now), m > stale { return CardLine(kind: .building, lead: "\(who) · no word for \(span(m))" + (what.isEmpty ? "" : " · \(what)")) }
            return CardLine(kind: .building, lead: "\(who) · \(what.isEmpty ? "progress" : what)", age: since(last.at, now: now))
        case .review:
            if at.outside == true { return CardLine(kind: .review, lead: "\(who) · reviewed", age: since(fact.reviewed, now: now)) }
            if let done = fact.reviewed { return CardLine(kind: .review, lead: "Review\(fact.round.map { $0 > 0 ? " round \($0)" : "" } ?? "") finished", age: since(done, now: now)) }
            return CardLine(kind: .review, lead: "Waiting for review", age: since(fact.doneAt, now: now, ago: false))
        case .checks: return checks(at.checks ?? .init(state: "running"), fact, now)
        case .you: return CardLine(kind: .you, lead: "\(fact.item?.kind == "decide" ? "Decide" : "Look") · waiting on you", age: since(fact.item?.at, now: now, ago: false))
        default: return nil
        }
    }

    private static func checks(_ c: Progress.Checks, _ fact: Progress.Facts, _ now: Date) -> CardLine {
        let suite = "Test suite", ago = since(fact.at, now: now), run = since(fact.at, now: now, ago: false)
        func line(_ lead: String, _ age: String) -> CardLine { CardLine(kind: .checks, lead: lead, age: age) }
        if c.state == "running" {
            let pending = c.pending ?? []
            // the suite's own state on the PC first: GitHub's stays pending a while after the PC's run passed
            if fact.suite == "unrun" { return line("Tests not run: PC down", ago) }
            if fact.suite == "green" { return line("Tests passed on the PC · checks running", run) }
            if fact.suite == "running" || pending.isEmpty || pending.contains(suite) { return line("Tests on the PC · running", run) }
            return line("Checks running: " + pending.joined(separator: ", "), run)
        }
        if c.state == "passed" { return line("Tests passed", ago) }
        let failed = c.failed ?? [], other = failed.filter { $0 != suite }.joined(separator: ", ")
        return line(failed.contains(suite) || other.isEmpty ? "Tests failed" + (other.isEmpty ? "" : " (and \(other))") : "Checks failed: \(other)", ago)
    }
}

/// The team's rule that holds a queued card, when it is one: only so many are built at once, or two change the same files.
struct HoldRule: Equatable, Sendable {
    var what: String, why: String
    var on: [String] = []
    var text: String { "\(what): \(why)" }

    init?(_ hold: Todo.Hold) {
        let reason = hold.reason ?? ""
        if let auto = hold.auto {
            guard auto.why == "H" || auto.why == "touches" else { return nil }
            let words = reason.replacing("after \(auto.after), ", with: "", maxReplacements: 1)
            if let full = words.wholeMatch(of: /(\w+) harness cards? being built/) {
                let names = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"], n = String(full.1)
                self.init(what: "Waits for a place", why: "\(names.firstIndex(of: n).map(String.init) ?? n) Ringmaster cards run at once")
            } else if words.hasPrefix("same ") {
                self.init(what: "Waits for \(auto.after)", why: "both change \(words.dropFirst(5))", on: [auto.after])
            } else if words.contains("no Touches line") {
                self.init(what: "Waits for \(auto.after)", why: "\(words.hasPrefix(auto.after) ? auto.after : "this card") doesn’t say which files it changes", on: [auto.after])
            } else { return nil }
            return
        }
        let on = hold.after ?? []
        guard !on.isEmpty, let said = reason.wholeMatch(of: Self.same) else { return nil }
        let named = String(said.output.2).split(separator: #/, and |, | and /#).map(String.init)
        guard on.allSatisfy(named.contains) else { return nil }
        self.init(what: "Waits for \(on.joined(separator: ", "))", why: "\(on.count > 1 ? "all" : "both") change \(said.output.1)\(said.output.3 ?? "")", on: on)
    }
    private init(what: String, why: String, on: [String] = []) { self.what = what; self.why = why; self.on = on }

    /// The PM's own words for the same files: "same core/a.mjs as T907". Any other ending may mean more than files.
    private static var same: Regex<(Substring, Substring, Substring, Substring?)> {
        /same ((?:(?:[\w@.*\-]+(?:\/[\w@.*\-]*)+|[\w@\-]+(?:\.[\w\-]+)+)(?:, and |, | and )?)+) as ([A-Z]{1,4}\d+[a-z]?(?:(?:, and |, | and )[A-Z]{1,4}\d+[a-z]?)*)(; stack on its branch|, in the landing queue)?/
    }
}
