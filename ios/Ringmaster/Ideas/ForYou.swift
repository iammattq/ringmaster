import Foundation

/// One of the things that wait, with what it needs to be read and answered: `BoardState.waiting` says which and in what
/// order, this is the rest of each.
struct ForYouItem: Identifiable, Equatable {
    enum Ask: Equatable {
        case decide(Decision)
        /// With the decide it shows, when the two are answered together.
        case look(Look, for: Decision?)
        /// An idea's prototype takes one of four verdicts on its own card, not an answer from here (as on the web).
        case prototype(Look, idea: Idea)
        case run(Run)
        case release(Releases.Cut, waits: String)
        case answer(Question)
        case alarm(Run)
    }
    /// One button. `sends` is the answer's text, before any words from the box.
    struct Choice: Equatable, Identifiable {
        enum Words { case may, must, never }
        var label: String; var sends: String; var recommended = false
        /// Whether what is written goes with it: a report's Make it a task is those words, and its Dismiss takes none.
        var words = Words.may
        var id: String { label }
        /// "Needs work" alone says nothing anyone can act on.
        var needsWords: Bool { words == .must || sends.lowercased() == "needs work" }
        static let needsWork = Choice(label: "Needs work", sends: "Needs work")
    }

    let id: String
    let ask: Ask

    var kind: String {
        switch ask {
        case .decide: "Decide"
        case .look, .prototype: "Look"
        case .run: isReport ? "Report" : "Run"
        case .release: "Release"
        case .answer: "Answer"
        case let .alarm(r): r.id.hasPrefix("W-") ? "Warning" : "Alarm"
        }
    }
    /// The board's own number for it: D-12, L-T39, Q12.
    var code: String { Self.code(id) }
    /// The number it shows. A report's says nothing to the designer: it is under the report's own Details.
    var number: String { isReport ? "" : code }
    static func code(_ id: String) -> String { String(id.replacing(/^(answer|alarm)-/, with: "")) }
    /// The items an answer to this one may answer: itself, and the decide shown with a look.
    var answers: [String] { if case let .look(_, decide?) = ask { [id, decide.id] } else { [id] } }
    var title: String {
        switch ask {
        case let .decide(d): d.title ?? d.q
        case let .look(l, _), let .prototype(l, _): l.title ?? l.what
        case let .run(r), let .alarm(r): r.title ?? r.what
        case let .release(cut, _): "Release \(cut.version)"
        case let .answer(q): q.text
        }
    }

    /// The line under the title on its card: what it says, else how much there is to see.
    var line: String {
        func count(_ n: Int, _ what: String) -> String { n == 0 ? "" : "\(n) \(what)\(n == 1 ? "" : "s")" }
        switch ask {
        case let .decide(d): return d.title != nil ? d.q : count(choices.count, "option")
        case let .look(l, _), let .prototype(l, _): return l.title != nil ? l.what : count(Shot.of(l).count, "image")
        case let .run(r), let .alarm(r): return r.title != nil ? r.what : count(r.commands.count, "command")
        case let .release(_, waits): return waits
        case let .answer(q):
            let a = q.newestAnswer
            return (a != nil && a == q.toldNews ? "The PM: " : "") + (a?.text.split(separator: "\n").first.map(String.init) ?? "")
        }
    }

    var choices: [Choice] {
        switch ask {
        case let .decide(d): Self.choices(d)
        case let .look(l, _): Self.choices(l)
        case let .run(r): Self.choices(r)
        default: []
        }
    }
    static func choices(_ d: Decision) -> [Choice] { choices(d.options, d.rec, or: ["Yes", "No"]) }
    static func choices(_ l: Look) -> [Choice] {
        guard let own = l.options, !own.isEmpty else { return [Choice(label: "Good", sends: "Good"), .needsWork] }
        let rec = Options.recommended(l.rec, of: own)
        // the option the PM recommends answers Good, unless it is the one that sends the work back; the web sends the others in their own words
        return own.map { Choice(label: $0, sends: $0 == l.rec && !Desk.endsPair($0) ? "Good" : $0, recommended: $0 == rec) }
    }
    static func choices(_ r: Run) -> [Choice] {
        let all = choices(r.options, nil, or: ["Done"])
        return r.auto == "feedback" ? all.map { var c = $0; c.words = c.sends == Run.task ? .must : .never; return c } : all
    }
    private static func choices(_ options: [String]?, _ rec: String?, or none: [String]) -> [Choice] {
        let all = options.flatMap { $0.isEmpty ? nil : $0 } ?? none, named = Options.recommended(rec, of: all)
        return all.map { Choice(label: $0, sends: $0, recommended: $0 == named) }
    }
    /// The PM's recommendation in words, when it says more than the option it marks.
    static func more(_ rec: String?, _ choices: [Choice]) -> String? {
        guard let rec, !rec.isEmpty, !choices.contains(where: { $0.recommended && $0.label == rec }) else { return nil }
        return rec
    }
}

extension ForYouItem {
    /// A report on Ringmaster that waits for the designer's own sentence.
    var isReport: Bool { if case let .run(r) = ask { r.auto == "feedback" } else { false } }
    /// Whether it has the box. A report's sentence is its Make it a task: a board from before that has no use for one.
    var takesWords: Bool { !isReport || choices.contains { $0.words == .must } }
}

extension Run {
    /// The button of a report that takes the designer's words (core/board/feedback.mjs ACTIONS).
    static let task = "Make it a task"
}

extension BoardState {
    var forYou: [ForYouItem] {
        var paired: Set<String> = []
        let mine = Set(waiting.map(\.id))
        return waiting.compactMap { w in
            let ask: ForYouItem.Ask? = switch w.kind {
            case .decide: queue.decide.first { $0.id == w.id }.map { .decide($0) }
            case .look: queue.look.first { $0.id == w.id }.map { look in
                if let idea = ideas?.first(where: { $0.shown.contains { $0.look == look.id } }) { return .prototype(look, idea: idea) }
                // a decide that is an item by itself isn't this look's; one answered already isn't either
                let decide = look.for.flatMap { id in queue.decide.first { $0.id == id && answers[id] == nil && !mine.contains(id) && !paired.contains(id) } }
                if let decide { paired.insert(decide.id) }
                return .look(look, for: decide)
            }
            case .run where w.id.hasPrefix("R-cut-"): releases?.cut.map { .release($0, waits: w.title) }
            case .run: (queue.run ?? []).first { $0.id == w.id }.map { .run($0) }
            case .answer: (questions ?? []).first { "answer-" + $0.id == w.id }.map { .answer($0) }
            case .alarm: (watch?.runs ?? []).first { "alarm-" + $0.id == w.id }.map { .alarm($0) }
            }
            return ask.map { ForYouItem(id: w.id, ask: $0) }
        }
    }
}

extension Question {
    /// Its last answer, and the turn it is on.
    var last: (on: String, answer: Answer?) { turns.last.map { ($0.id, $0.answer) } ?? (id, answer) }
    var isWaiting: Bool { last.answer == nil }
    /// Made into a card already (a brainstorm never is: it goes on).
    var made: String? { brainstorm == true ? nil : task ?? study ?? idea }
}
