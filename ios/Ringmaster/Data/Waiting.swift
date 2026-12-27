import Foundation

/// One thing that waits on the designer, as the web's For you counts them.
struct Waiting: Equatable, Identifiable, Sendable {
    enum Kind: String, Sendable { case decide = "Decide", look = "Look", run = "Run", answer = "Answer", alarm = "Alarm" }
    var id: String
    var kind: Kind
    var title: String
}

extension BoardState {
    /// What waits, in the web's order (board/src/model.tsx `items`, pairs.ts `pairUp`, stack/waiting.ts): the release that is
    /// ready, then decides, looks and runs with no answer yet, the answers nothing was done with yet, and the watchdog's alarms. A look
    /// `for` an open decide is one item with it.
    var waiting: [Waiting] {
        let release = releaseItem
        let open = { (id: String) in answers[id] == nil }
        let decides = queue.decide.filter { open($0.id) }, looks = queue.look.filter { open($0.id) }
        // an idea's prototype is answered by itself (T872)
        let prototypes = Set((ideas ?? []).flatMap(\.shown).compactMap(\.look))
        var lookFor: [String: Look] = [:]
        for look in looks { if let d = look.for, !prototypes.contains(look.id), decides.contains(where: { $0.id == d }), lookFor[d] == nil { lookFor[d] = look } }
        let paired = Set(lookFor.values.map(\.id))

        var out: [Waiting] = []
        if let release, open(release.id) { out.append(release) }
        out += decides.map { d in
            lookFor[d.id].map { Waiting(id: $0.id, kind: .look, title: $0.title ?? $0.what) } ?? Waiting(id: d.id, kind: .decide, title: d.title ?? d.q)
        }
        out += looks.filter { !paired.contains($0.id) }.map { Waiting(id: $0.id, kind: .look, title: $0.title ?? $0.what) }
        out += (queue.run ?? []).filter { open($0.id) && $0.id != release?.id }.map { Waiting(id: $0.id, kind: .run, title: $0.title ?? $0.what) }
        out += (questions ?? []).filter(\.answerWaits).map { Waiting(id: "answer-" + $0.id, kind: .answer, title: $0.text) }
        out += (watch?.runs ?? []).map { Waiting(id: "alarm-" + $0.id, kind: .alarm, title: $0.title ?? $0.what) }
        return out
    }

    /// A release that is ready while a queued card waits for it to go out (core/board/release-item.mjs).
    private var releaseItem: Waiting? {
        guard let cut = releases?.cut, cut.status == "ready", cut.go == nil, cut.mac.map({ $0.state == "passed" }) ?? true else { return nil }
        let cards = next.filter { card in
            guard let hold = card.hold?.reason, let m = hold.firstMatch(of: /(?i)\bwaits? for (v\d+(?:\.\d+)+) to (?:be released|go public)\b/) else { return false }
            return String(m.1) == cut.version
        }.map { $0.id ?? $0.text }
        guard !cards.isEmpty else { return nil }
        return Waiting(id: "R-cut-" + cut.version, kind: .run, title: "Release \(cut.version): \(cards.joined(separator: ", ")) \(cards.count == 1 ? "waits" : "wait") on it")
    }
}

extension Question {
    /// Its last answer waits in For you, opened or not, by the board's rule (core/board/unread.mjs): nothing was done with it
    /// since it came, and the thread isn't put away.
    var answerWaits: Bool {
        guard brainstorm != true, let last = turns.last?.answer, done == nil, archived == nil, unarchived == nil, dismissed == nil else { return false }
        return read == nil || When.later(last.at, than: read)
    }
}
