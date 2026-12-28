import Foundation

/// A card on the Flow map (board/src/flow/model.ts Card).
struct MapCard: Equatable, Identifiable, Sendable {
    var id: String
    var title: String
    /// A done line that names no card: counted, with no chip.
    var plain = false
    var member: String?
    /// Who has it, over its chip: PM while the PM does, no one while it waits on you, else its member.
    var who: String?
    /// Minutes it has been here (a stopped one: since it stopped); not a number where nothing says.
    var age = Double.nan
    var version: String?
    var failed = false
    var held = false
    /// The cards its hold waits for: a line to each one still on its way.
    var waitsOn: [String] = []
    /// A team rule holds it: the hold's own colour, never red.
    var rule = false
    /// Why it stopped, or what it waits for.
    var reason: String?
    /// Reviewed and built outside the pool: Review's word, time and tone leave it out.
    var outside = false
    /// Built outside the pool, at any stage: late only past half again its usual time.
    var outsider = false
    /// Taken from the queue and still at Queued, so not ready to start: no one is on it, or it is taken up.
    var taken: Taken?
    enum Taken: Sendable { case nobody, up }
    /// "step 2 of 5", once its member has reported one.
    var steps: String?
    var ride: Ride?
    var history: CardHistory?
    var wait = ""

    /// What places a card on its lane: when it came there, the stage's usual minutes, and the least it has already shown.
    struct Ride: Equatable, Sendable {
        var since: Date?
        var usual: Double
        var floor = 0.0

        /// How far along its lane, 0 to 0.95: 85% at the usual time, then creeping, so time alone never brings it to the
        /// next station.
        func place(_ now: Date) -> Double {
            let x = max(0, since.map { now.timeIntervalSince($0) / 60 / usual } ?? 0)
            return max(x <= 1 ? 1.2 * x - 0.35 * x * x : 0.85 + 0.1 * (1 - exp(-5 * (x - 1))), floor)
        }
        func overdue(_ now: Date, times: Double = 1) -> Bool { since.map { now.timeIntervalSince($0) > times * usual * 60 } ?? false }
    }

    /// Longer here than its stage usually takes.
    func late(_ now: Date) -> Bool { !failed && !outside && ride?.overdue(now, times: outsider ? 1.5 : 1) == true }
    /// Its colour on a lane, `line` its station's.
    func tone(on line: Tone, _ now: Date) -> Tone { failed || line == .stop ? .stop : outsider ? line : late(now) ? .late : .good }

    /// What VoiceOver says.
    var spoken: String { ([id] + [who, steps].compactMap(\.self)).joined(separator: ", ") + ": " + title + (reason.map { ". " + $0 } ?? "") }
}

/// The hold a team rule put on a queued card, in its words (core/board/status-line.mjs ruleHold); nil for any other hold.
struct RuleHold: Equatable {
    var text: String
    /// The cards it waits for; none for the limit on how many are built at once.
    var on: [String] = []

    init?(_ hold: Todo.Hold?) {
        guard let hold else { return nil }
        let reason = hold.reason ?? ""
        if let auto = hold.auto {
            guard auto.why == "H" || auto.why == "touches" else { return nil }
            let after = auto.after, words = reason.replacing("after \(after), ", with: "", maxReplacements: 1)
            if let full = words.wholeMatch(of: /(\w+) harness cards? being built/) {
                let numbers = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"]
                text = "Waits for a place: \(numbers.firstIndex(of: String(full.1)).map(String.init) ?? String(full.1)) Ringmaster cards run at once"
            } else if words.hasPrefix("same ") {
                text = "Waits for \(after): both change \(words.dropFirst(5))"; on = [after]
            } else if words.contains("no Touches line") {
                text = "Waits for \(after): \(words.hasPrefix(after) ? after : "this card") doesn't say which files it changes"; on = [after]
            } else { return nil }
            return
        }
        // the PM's own words, where every card it waits for is one they name
        let path = #"(?:[\w@.*-]+(?:/[\w@.*-]*)+|[\w@-]+(?:\.[\w-]+)+)"#, list = "(?:, and |, | and )", card = #"[A-Z]{1,4}\d+[a-z]?"#
        let after = hold.after ?? []
        guard let same = try? Regex<(Substring, Substring, Substring, Substring?)>("^same (\(path)(?:\(list)\(path))*) as (\(card)(?:\(list)\(card))*)(; stack on its branch|, in the landing queue)?$"),
              let said = reason.wholeMatch(of: same), !after.isEmpty else { return nil }
        let named = said.output.2.split(separator: #/, and |, | and /#).map(String.init)
        guard after.allSatisfy(named.contains) else { return nil }
        text = "Waits for \(after.joined(separator: ", ")): \(after.count > 1 ? "all" : "both") change \(said.output.1)\(said.output.3 ?? "")"
        on = after
    }
}
