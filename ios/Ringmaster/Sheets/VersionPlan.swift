import Foundation

/// A finished line in plain words, its card codes kept apart (core/release-notes.mjs releaseLine).
struct ShippedLine: Equatable, Sendable {
    var text: String
    var codes: [String]

    init(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var t = trimmed.replacing(/^(?i:Fix|Breaking):\s*/, with: "")
        var found: [String] = []
        for code in Self.cards(in: t) where !found.contains(code) { found.append(code) }
        if found.isEmpty, let pr = t.firstMatch(of: /(?i)PR\s*#(\d+)/) { found = ["PR #\(pr.1)"] }
        codes = found
        t = t.replacing(/^(?i:PR\s*#\d+\s+merged)\b\s*(?:\([^)]*\))?\s*:?\s*/, with: "").replacing(/^[A-Z]{1,4}\d+[a-z]?\s*:\s*/, with: "")
        // a closing bracket of nothing but references: "(T6)", "(PR #28, T22+T23)"
        t = t.replacing(/\s*\((?:(?i:PR\s*#\d+|[A-Z]{1,4}\d+[a-z]?|[0-9a-f]{7,40})[\s,+&]*(?:and\s+)?)+\)\s*$/, with: "")
        t = t.trimmingCharacters(in: .whitespaces).replacing(/[;,.]\s*$/, with: "")
        text = t.isEmpty ? trimmed : t.prefix(1).uppercased() + t.dropFirst()
    }

    /// Every card code in a text; D…, F… and Q… are decisions and questions.
    static func cards(in text: String) -> [String] {
        text.matches(of: /\b([A-Z]{1,4}\d+[a-z]?)\b/.wordBoundaryKind(.simple)).map { String($0.1) }.filter { $0.wholeMatch(of: /[DFQ]\d+/) == nil }
    }
    /// The card a finished line merged: the first code in its closing bracket.
    static func card(_ raw: String) -> String? {
        raw.firstMatch(of: /\(([^()]*)\)[\s.]*$/).flatMap { cards(in: String($0.1)).first }
    }
}

/// Each version on its way from planned to in production (board/src/flow/model.ts versionsOf).
struct VersionPlan: Equatable, Sendable {
    /// A tagged version: its summary line is its heading, the rest its lines.
    struct Tag: Equatable, Sendable { var tag: String; var date: String?; var heading: String?; var lines: [Completed.Line]; var deploy: Releases.Deploy.At? }

    var deploy: Releases.Deploy?
    /// The one to release next, and the planned ones after it.
    var next: DoneGroup?
    var later: [DoneGroup]
    /// Tagged and not deployed, newest first; with no deploy command, the newest tag.
    var waiting: [Tag]
    /// Deployed last.
    var live: Tag?
    var past: [Tag]

    init(_ s: BoardState) {
        deploy = s.releases?.deploy
        let lines = s.completed?.lines ?? [], states = deploy?.versions ?? [:]
        let tags = (s.completed?.releases ?? []).map { r in
            let own = lines.filter { $0.release == r.tag }, at = own.firstIndex { Self.isSummary($0.text) }
            let heading = at.map { own[$0].text.replacing(Self.summary, with: "").trimmingCharacters(in: .whitespaces) } ?? ""
            return Tag(tag: r.tag, date: r.date, heading: heading.isEmpty ? nil : heading.prefix(1).uppercased() + heading.dropFirst(),
                       lines: own.enumerated().filter { $0.offset != at }.map(\.element), deploy: states[r.tag])
        }
        let planned = (s.doneGroups ?? []).filter { $0.status == "planned" }
        next = planned.first; later = Array(planned.dropFirst())
        func when(_ t: Tag) -> Date? { t.deploy?.deployedAt.flatMap(When.date) }
        var best: Int?
        for (i, t) in tags.enumerated() { if let d = when(t), best.flatMap({ when(tags[$0]) }).map({ d > $0 }) ?? true { best = i } }
        live = best.map { tags[$0] }
        let waits = deploy == nil ? Array(tags.prefix(1)) : tags.prefix(best ?? tags.count).filter { when($0) == nil }
        waiting = waits
        past = tags.enumerated().filter { i, t in i != best && !waits.contains { $0.tag == t.tag } }.map(\.element)
    }

    /// "v1.4.0 released: …", the line a release writes for itself.
    private static var summary: Regex<Substring> { /(?i)^v\d+(?:\.\d+)*\S*\s+released\b[:\s\-]*/ }
    static func isSummary(_ text: String) -> Bool { text.firstMatch(of: summary) != nil }

    /// The word beside a planned version (board/src/flow/ReleaseCount.tsx pillOf).
    static func pill(_ v: Releases.Planned?, releasing: Bool) -> String {
        if releasing { return "releasing" }
        guard let v, v.status == "ready" else { return "planned" }
        switch v.mac?.state { case "running": return "Mac check"; case "failed": return "Mac check failed"; case "lost": return "Mac check lost"; default: return "ready" }
    }
    static func cards(_ n: Int) -> String { "\(n) \(n == 1 ? "card" : "cards")" }
}
