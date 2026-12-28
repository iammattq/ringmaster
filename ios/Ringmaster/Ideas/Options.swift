import Foundation

/// The lettered options at the end of an answer, and which option a recommendation names: the web's own rules
/// (core/board/options.mjs, core/board/rec.mjs), so the same words read the same here.
enum Options {
    struct Read: Equatable { var body: String; var options: [String]; var after: String }

    static func letter(_ i: Int) -> String { String(UnicodeScalar(UInt8(97 + i))) }

    /// The last "Options:" line, then up to four lines lettered in order. What follows them stays as text.
    static func read(_ text: String) -> Read {
        let lines = text.components(separatedBy: "\n")
        guard let head = lines.lastIndex(where: { $0.wholeMatch(of: /(?i)\s*(?:\*\*|__)?options:(?:\*\*|__)?\s*/) != nil }) else { return Read(body: text, options: [], after: "") }
        var options: [String] = [], i = head + 1
        while i < lines.count, options.count < 4 {
            let line = lines[i].trimmingCharacters(in: .whitespaces)
            if !line.isEmpty {
                guard let m = line.wholeMatch(of: /(?i)([a-d])[.)]\s+(\S.*)/), m.1.lowercased() == letter(options.count) else { break }
                options.append(String(m.2))
            }
            i += 1
        }
        guard !options.isEmpty else { return Read(body: text, options: [], after: "") }
        return Read(body: lines[..<head].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines), options: options,
                    after: lines[i...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines))
    }

    enum Does: Equatable { case reply, make(Press.Made), settle(String), tell }
    static func isDrop(_ press: Press) -> Bool { if case let .settle(_, _, option) = press { does(option).does == .settle("drop") } else { false } }
    /// What an option does when it is pressed: "Task:", "Study:" and "Idea:" make a card of it, "Park:" and "Drop:"
    /// settle the idea, "Tell the PM:" sends its words to the PM as they stand (T1107), and any other is a reply. "Decided:" is offered no more (T1027): on an old answer it is Done, as on the board.
    static func does(_ option: String) -> (does: Does, words: String) {
        guard let m = option.wholeMatch(of: /(?is)\s*(?:\*\*|__)?(task|study|idea|park|drop|decided|tell\s+the\s+pm)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(\S.*?)\s*/) else { return (.reply, option.trimmingCharacters(in: .whitespacesAndNewlines)) }
        let words = String(m.2)
        switch m.1.lowercased() {
        case "task": return (.make(.task), words)
        case "study": return (.make(.study), words)
        case "idea": return (.make(.idea), words)
        case let tell where tell.hasPrefix("tell"): return (.tell, words)
        case let settles: return (.settle(settles), words)
        }
    }

    /// The worker an option names at its end, "[worker: codex gpt-6.3-astra]", as the board reads it (core/board/options.mjs
    /// workerOf, then actions.mjs parsePick). Empty when it names none that the board runs.
    static func worker(_ option: String) -> [String: String] {
        guard let m = option.firstMatch(of: /(?i)\[worker:\s*([^\]]*)\][\s.!?,;:]*$/) else { return [:] }
        let named = m.1.split(whereSeparator: \.isWhitespace).map { $0.lowercased() }
        guard (1...2).contains(named.count), let agent = ["claude": "claude", "codex": "codex", "gemini": "agy", "agy": "agy"][named[0]] else { return [:] }
        return named.count == 2 && named[1] != "default" ? ["agent": agent, "model": named[1]] : ["agent": agent]
    }

    private static func plain(_ s: String) -> String {
        s.lowercased().replacing(/[^a-z0-9']+/, with: " ").trimmingCharacters(in: .whitespaces)
    }
    /// The words before the first comma, stop, colon, bracket or spaced dash.
    private static func lead(_ s: String) -> String { plain(s.firstMatch(of: #/[,.:;(·]| [-–—] /#).map { String(s[..<$0.range.lowerBound]) } ?? s) }

    /// The option the PM's recommendation names, or none: never a guess between two.
    static func recommended(_ rec: String?, of options: [String]) -> String? {
        let r = plain(rec ?? "")
        guard !r.isEmpty else { return nil }
        let all = options.map { (option: $0, words: plain($0), lead: lead($0)) }.filter { !$0.words.isEmpty }
        if let same = all.first(where: { $0.words.firstMatch(of: /^(as recommended|the pm's recommendation)\b/) != nil }) { return same.option }
        // the first of the longest, as the web's sort keeps them
        if let long = all.filter({ r == $0.words || r.hasPrefix($0.words + " ") }).reduce(nil as (option: String, words: String, lead: String)?, { best, x in best.map { $0.words.count >= x.words.count } == true ? best : x }) { return long.option }
        let sharing = all.filter { !$0.lead.isEmpty && $0.lead == lead(rec ?? "") }
        if sharing.count == 1 { return sharing[0].option }
        if sharing.count > 1 { return nil }
        let inside = all.compactMap { x in " \(r) ".range(of: " \(x.words) ").map { (at: " \(r) ".distance(from: " \(r) ".startIndex, to: $0.lowerBound), x: x) } }
        return inside.min { $0.at != $1.at ? $0.at < $1.at : $0.x.words.count > $1.x.words.count }?.x.option
    }

    /// An option pressed with words in the box: both go, as the web sends them.
    static func with(notes: String, _ word: String) -> String { notes.isEmpty ? word : "\(word): \(notes)" }
}
