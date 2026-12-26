import Foundation

/// A version's way from planned to production (board/src/flow/model.ts versionsOf).
struct MapVersions {
    struct Tag: Equatable { var tag: String; var date: String?; var lines: [String]; var deploy: Releases.Deploy.At? }
    /// The one to cut, then the ones after it.
    var planned: [DoneGroup]
    /// The tags newer than the deployed one, newest first; with no deploy command, the newest tag.
    var waiting: [Tag]
    /// The version deployed last.
    var live: Tag?
    /// The project has a deploy command.
    var deploys: Bool

    init(_ state: BoardState) {
        let deploy = state.releases?.deploy, lines = state.completed?.lines ?? []
        let tags = (state.completed?.releases ?? []).map { r in
            let own = lines.filter { $0.release == r.tag }.map(\.text), summary = own.firstIndex(where: Self.isSummary)
            return Tag(tag: r.tag, date: r.date, lines: own.enumerated().filter { $0.offset != summary }.map(\.element), deploy: deploy?.versions[r.tag])
        }
        var newest: (at: Int, when: Date)?
        for (i, t) in tags.enumerated() { if let when = MapTime.date(t.deploy?.deployedAt), newest.map({ when > $0.when }) ?? true { newest = (i, when) } }
        planned = (state.doneGroups ?? []).filter { $0.status == "planned" }
        live = newest.map { tags[$0.at] }
        waiting = deploy == nil ? Array(tags.prefix(1)) : tags.prefix(newest?.at ?? tags.count).filter { MapTime.date($0.deploy?.deployedAt) == nil }
        deploys = deploy != nil
    }

    /// "v0.36.0 released: mixers and pool glow": the version's own line, never one of its cards.
    static func isSummary(_ text: String) -> Bool { text.prefixMatch(of: /v\d+(?:\.\d+)*\S*\s+released\b/.ignoresCase()) != nil }
    /// The card a done line merged: the first card in its last bracket that is no decision, idea or report.
    static func code(_ text: String) -> String? {
        guard let m = text.firstMatch(of: /\(([^()]*)\)[\s.]*$/) else { return nil }
        return m.1.matches(of: /\b[A-Z]{1,4}\d+[a-z]?\b/).map { String($0.output) }.first { $0.wholeMatch(of: /[DFQ]\d+/) == nil }
    }
    /// A done line in plain words, its references taken off (core/release-notes.mjs releaseLine).
    static func words(_ raw: String) -> String {
        let whole = raw.trimmingCharacters(in: .whitespaces)
        let t = whole.replacing(/^(Fix|Breaking):\s*/.ignoresCase(), with: "")
            .replacing(/^PR\s*#\d+\s+merged\b\s*(\([^)]*\))?\s*:?\s*/.ignoresCase(), with: "").replacing(/^[A-Z]{1,4}\d+[a-z]?\s*:\s*/, with: "")
            .replacing(/\s*\(((PR\s*#\d+|[A-Z]{1,4}\d+[a-z]?|[0-9a-f]{7,40})[\s,+&]*(and\s+)?)+\)\s*$/.ignoresCase(), with: "")
            .trimmingCharacters(in: .whitespaces).replacing(/[;,.]\s*$/, with: "")
        return t.isEmpty ? whole : t.prefix(1).uppercased() + t.dropFirst()
    }
}

enum MapTime {
    /// A server time, or a day alone ("2026-12-23"), which some lines have.
    static func date(_ s: String?) -> Date? { s.flatMap { When.date($0.count == 10 ? $0 + "T00:00:00Z" : $0) } }
    /// "Dec 23"
    static func day(_ s: String?) -> String { date(s.map { $0.count == 10 ? $0 + "T12:00:00Z" : $0 })?.formatted(.dateTime.month(.abbreviated).day()) ?? "" }
}
