import Foundation

/// The next release as its page shows it (board/src/release-lists.ts releaseView): what the designer reads is what Release sends.
struct ReleaseView: Equatable, Sendable {
    struct Line: Equatable, Sendable { var text: String; var codes: [String]; var plannedFor: String? }
    struct Group: Equatable, Sendable { var label: String; var kind: String; var lines: [Line] }
    enum Phase: Equatable, Sendable { case ready, releasing, released }

    var version: String
    /// Its number in the plan, which the release can change.
    var planned: String
    /// The lines word for word: the server refuses a go for others.
    var raw: [String]
    var since: String?
    var kind: String
    /// Planned work first, then any other work in the tag, each by kind.
    var groups: [Group]
    var moved: [String]
    var to: String?
    var command: String
    var eval: String?

    init?(_ r: Releases?) {
        guard let r, let c = r.cut else { return nil }
        let lines = c.lines ?? []
        version = c.version; planned = c.planned ?? c.version; raw = lines.map(\.text); since = r.latest
        kind = Self.kind(c.version, after: r.latest); moved = c.moved ?? []; to = c.to; command = c.command ?? ""; eval = c.eval
        // the plan lists them newest first; a release reads oldest first
        groups = [true, false].flatMap { mine in
            [("breaking", "Breaking"), ("feature", "Features"), ("fix", "Fixes")].compactMap { kind, label in
                let some = lines.reversed().filter { ($0.version == c.version) == mine && ($0.kind ?? "feature") == kind }.map { l in
                    let said = ShippedLine(l.text)
                    return Line(text: said.text, codes: said.codes, plannedFor: mine ? nil : l.version)
                }
                return some.isEmpty ? nil : Group(label: mine ? label : "Additional " + label.lowercased(), kind: kind, lines: some)
            }
        }
    }

    /// "1 feature, 2 fixes since v1.4.0"
    var counts: String {
        let words = [("breaking", "breaking change", "breaking changes"), ("feature", "feature", "features"), ("fix", "fix", "fixes")].compactMap { kind, one, many in
            let n = groups.filter { $0.kind == kind }.reduce(0) { $0 + $1.lines.count }
            return n == 0 ? nil : "\(n) \(n == 1 ? one : many)"
        }
        return words.joined(separator: ", ") + (since.map { " since \($0)" } ?? "")
    }

    /// Whether more has landed since this one was opened: Release waits until it is read.
    func isOlder(than live: ReleaseView?) -> Bool {
        guard let live, live.planned == planned else { return false }
        return live.version != version || live.raw.sorted() != raw.sorted()
    }
    func phase(_ r: Releases?) -> Phase { r?.latest == version ? .released : r?.cut?.version == version && r?.cut?.go != nil ? .releasing : .ready }

    static func kind(_ version: String, after base: String?) -> String {
        func parts(_ v: String?) -> [Int] { (v?.firstMatch(of: /^v?(\d+)\.(\d+)\.(\d+)/)).map { [Int($0.1) ?? 0, Int($0.2) ?? 0, Int($0.3) ?? 0] } ?? [0, 0, 0] }
        let v = parts(version), b = parts(base)
        return v[0] != b[0] ? "major" : v[1] != b[1] ? "minor" : "patch"
    }
    /// What a released version is waiting on (core/board/release-words.mjs).
    static func releasing(_ mac: Releases.MacCheck?) -> String {
        switch mac?.state {
        case "running": "it’s waiting on its Mac check, then the PM tags it"
        case "failed": "its Mac check failed: the PM fixes it before tagging"
        case "lost": "its Mac check was lost: the PM fixes it before tagging"
        default: "the PM is tagging it"
        }
    }
}

extension Board {
    /// Does a press from a sheet; what to tell its presser when it didn't go through.
    func press(_ action: BoardAction) async -> String? {
        do { try await send(action); return nil } catch BoardError.refused(let why) { return why } catch BoardError.noAnswer { return "The board didn’t answer, so it may have this already. Check what it says here before you press again." } catch { return "That wasn’t sent. Try again." }
    }
}
