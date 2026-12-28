import Foundation

/// One step of a card's way, in the web's words and marks (board/src/flow/signals.ts).
struct WaySign: Equatable, Sendable {
    enum Kind: Equatable, Sendable { case go, wait, stop, back, link, exit, info
        var mark: String { switch self { case .go: "→"; case .wait: "Ⅱ"; case .stop: "!"; case .back: "↶"; case .link: "="; case .exit: "×"; case .info: "·" } } }
    var station: Int, kind: Kind, label: String, at: String?

    static let stations = ["Queued", "Building", "Review", "PR checks", "Landing CI", "Ready", "Release", "Deploy", "Prod"]
    var place: String { Self.stations[station] }

    init(_ station: Int, _ kind: Kind, _ label: String, _ at: String?) { self.station = station; self.kind = kind; self.label = label; self.at = at }

    /// Where a known step belongs; nil for words the board has no place for.
    init?(_ label: String, _ at: String?) {
        let ends = label.components(separatedBy: " → "), from = ends[0], to = ends.count > 1 ? ends[1] : nil
        if let to {
            if ["Free", "Blocked", "Startable"].contains(from) { self.init(0, to == "gone" ? .exit : to == "free" || to == "taken" ? .go : .wait, label, at); return }
        }
        guard let (station, kind) = Self.known[to.map { "Queue signal · " + $0 } ?? label] ?? (to == nil ? nil : (4, .wait)) else { return nil }
        self.init(station, kind, label, at)
    }

    /// The steps a card's way can hold; the web's list has others that only its map's context lines use.
    private static let known: [String: (Int, Kind)] = [
        "Queue · gone": (0, .exit), "Queue · free": (0, .go), "Queue · blocked": (0, .wait), "Queue · startable": (0, .wait), "Taken": (0, .go),
        "Conflict · automatic notice": (1, .stop),
        "Back · review": (2, .back), "Back · designer": (2, .back), "Back · pictures": (2, .back), "Back · unclassified": (2, .back), "Back · checks": (3, .back), "Back · conflict": (3, .back),
        "Queue signal · left": (4, .exit), "Queue signal · landed": (4, .go), "Queue signal · member": (4, .back),
        "Round · landed": (4, .go), "Round · landed after a flake": (4, .go), "Round · main red cleared on rerun": (4, .go), "Round · already passed": (4, .go),
        "Round · split": (4, .link), "Round · sent back": (4, .back), "Round · unrun": (4, .stop), "Round · main red": (4, .stop), "Round · paused": (4, .stop), "Round · nothing ready": (4, .wait),
        "Suite · green": (4, .go), "Suite · red": (4, .stop), "Suite · unrun": (4, .stop),
    ]
}

extension BoardState {
    /// The stations the Flow map leaves out: its project doesn't use them and no card is there.
    var leftOut: [Int] {
        let stops = unusedStations.isEmpty ? [] : Station.all(self, now: .now)
        return unusedStations.filter { stops[$0].cards.isEmpty }
    }
}

extension CardHistory {
    var isEmpty: Bool { queue.isEmpty && backs.isEmpty && rounds.isEmpty }
    /// "1 return", "2 returns"
    var returns: String { "\(backs.count) \(backs.count == 1 ? "return" : "returns")" }

    /// Its whole way, oldest first (board/src/flow/Signal.tsx historySignals). `without`: the stations its map leaves out. A
    /// return for failed checks was then from Review, as the card never was at PR checks; a round is proof it was at Landing CI.
    func way(without: [Int] = []) -> [WaySign] {
        var out: [WaySign] = []
        func add(_ label: String, _ at: String, _ station: Int, _ kind: WaySign.Kind, _ detail: String? = nil) {
            var sign = WaySign(label, at) ?? WaySign(station, kind, label, at)
            if let detail { sign.label += " · " + detail }
            if sign.station == 3, without.contains(3) { sign.station = 2 }
            out.append(sign)
        }
        var before = ""
        for q in queue {
            if !before.isEmpty, let sign = WaySign("\(before.prefix(1).uppercased() + before.dropFirst()) → \(q.state)", q.at) { out.append(sign) } else { add(q.state == "taken" ? "Taken" : "Queue · " + q.state, q.at, 0, .info) }
            before = q.state
        }
        for b in backs { add(b.notice != nil ? "Conflict · automatic notice" : "Back · " + (b.why ?? "unclassified"), b.at, 2, .back) }
        for r in rounds {
            if let at = r.queuedAt { add("Queued", at, 4, .wait) }
            if let at = r.roundAt { add("Round started", at, 4, .go) }
            for run in r.runs { add("Suite · " + (run.verdict ?? "unknown"), r.at, 4, .stop, [run.step, run.secs.formatted(.number.grouping(.never)) + "s"].compactMap(\.self).joined(separator: " · ")) }
            add("Round · " + (r.culprit ? "sent back" : r.outcome), r.at, 4, .stop)
        }
        let dated = out.map { ($0, $0.at.flatMap(When.date) ?? .distantPast) }.enumerated()
        return dated.sorted { $0.element.1 == $1.element.1 ? $0.offset < $1.offset : $0.element.1 < $1.element.1 }.map(\.element.0)
    }
}
