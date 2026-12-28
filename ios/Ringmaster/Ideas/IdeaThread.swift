import SwiftUI

/// A chat as it is read: what was said and what happened, in the order they came.
struct IdeaThread {
    struct Said: Identifiable, Equatable { var id: String; var you: Bool; var who: String; var text: String; var at: String?; var images: [String] = []; var guide: Answer.Guide?
        /// The options of an answer the chat has gone on from that were sent to the PM (T1107). The last answer's are on its buttons.
        var sent: [Question.Pick] = []
        /// The PM's own answer to words sent from here: its options, if it has any, stay as text.
        var told = false
    }
    enum Line: Identifiable, Equatable {
        /// `made`: a study made in the chat has come, or was stopped.
        case said(Said), event(Int, Idea.Event), made(Question.Making)
        var id: String { switch self { case let .said(s): s.id + (s.you ? "" : "-answer"); case let .event(n, _): "event-\(n)"; case let .made(r): "made-\(r.id)" } }
        var at: Date? { switch self { case let .said(s): s.at.flatMap(When.date); case let .event(_, e): When.date(e.at); case let .made(r): When.date(r.endedAt ?? r.at) } }
    }
    private(set) var lines: [Line]
    /// Who the last words wait on.
    let waitingFor: String?
    /// The answer that has the newest build guide, one taken out aside.
    var guide: String?
    /// The last answer's line, when the PM's answer to words sent from it comes after: its buttons go right under it, not at the foot.
    private(set) var buttons: String?

    init(_ q: Question, events: [Idea.Event] = []) {
        var said: [Line] = []
        func turn(_ id: String, _ text: String, _ at: String?, _ images: [String]?, _ answer: Answer?, _ model: String?) {
            said.append(.said(Said(id: id, you: true, who: "You", text: text, at: at, images: images ?? [])))
            if let answer { said.append(.said(Said(id: id, you: false, who: Question.name(model) ?? q.answerer, text: answer.text, at: answer.at, guide: answer.guide, sent: id == q.last.on ? [] : (q.picks ?? []).filter { $0.on == id && $0.make == "tell" }))) }
        }
        for t in q.turns { turn(t.id, t.text, t.at, t.images, t.answer, t.model) }
        // the PM's answers go in before the first words that came after them
        for pick in q.picks ?? [] { for (n, a) in (pick.answers ?? []).enumerated() {
            let line = Line.said(Said(id: "\(pick.ref ?? pick.on)-told-\(n + 1)", you: false, who: "The PM", text: a.text, at: a.at, told: true))
            said.insert(line, at: said.firstIndex { ($0.at ?? .distantPast) > (line.at ?? .distantPast) } ?? said.count)
        } }
        lines = Self.merge(said, events, (q.work ?? []).filter { !$0.isLive })
        if q.last.answer != nil, let own = lines.firstIndex(where: { $0.id == q.last.on + "-answer" }), lines[own...].contains(where: { if case let .said(s) = $0 { s.told } else { false } }) { buttons = lines[own].id }
        guide = q.newestGuide
        waitingFor = q.isWaiting ? q.answerer : nil
    }
    /// An idea with no chat of its own: its first words, and what happened to it.
    init(_ idea: Idea) {
        lines = Self.merge([.said(Said(id: idea.id, you: true, who: "You", text: idea.title, at: idea.from == "todo" ? nil : idea.at))], idea.events ?? [])
        waitingFor = nil
    }

    /// What was said keeps its order; an event goes before the first words that came after it.
    private static func merge(_ said: [Line], _ events: [Idea.Event], _ made: [Question.Making] = []) -> [Line] {
        var out: [Line] = [], rest = (events.enumerated().map { Line.event($0.offset, $0.element) } + made.map { .made($0) }).sorted { ($0.at ?? .distantPast) < ($1.at ?? .distantPast) }
        for line in said {
            if let at = line.at { while let next = rest.first, (next.at ?? .distantPast) < at { out.append(next); rest.removeFirst() } }
            out.append(line)
        }
        return out + rest
    }
    /// Where a look was last put up: its study's buttons are there.
    var asked: [String: String] { lines.reduce(into: [:]) { all, line in if case let .event(_, e) = line, e.open?.kind == "look", let look = e.open?.id { all[look] = line.id } } }

    /// How many lines a summary stands for: those up to its time. An answer not read yet stays in sight.
    func folded(by summary: Idea.Summary?, unread: Bool) -> Int {
        guard let upTo = summary.flatMap({ When.date($0.upTo) }) else { return 0 }
        let covered = (lines.lastIndex { $0.at.map { $0 <= upTo } ?? false } ?? -1) + 1
        let mine = lines.lastIndex { if case let .said(s) = $0 { s.you } else { false } } ?? 0
        return unread ? min(covered, mine) : covered
    }
}

extension Question {
    /// The model's short name, as the web says it.
    static func name(_ model: String?) -> String? {
        guard let model, !model.isEmpty else { return nil }
        return ["Opus", "Sonnet", "Haiku", "Fable"].first { model.lowercased().contains($0.lowercased()) } ?? model
    }
    /// What the chat says while its last words wait: that Opus is checking the answer (T1108), else who it waits on. `heard` is
    /// what the socket said last of each turn.
    func waiting(_ heard: [String: String]) -> String {
        let check = "Opus is checking this answer" // core/board/options.mjs CHECKING
        return (heard[last.on] ?? turns.last?.activity) == check ? check : "Waiting for \(answerer)…"
    }
    /// Who answers it: a model picked for the chat, else the one the board asks.
    var answerer: String { Self.name(turns.last?.model ?? model) ?? (brainstorm == true ? "Opus" : "Sonnet") }
}

struct SaidView: View {
    let said: IdeaThread.Said
    /// The build guide in it, as its own card where it stands in the answer.
    var guide: AnyView?
    var body: some View {
        if said.you {
            VStack(alignment: .trailing, spacing: 8) {
                if !said.images.isEmpty { Shots(shots: Shot.sent(said.images), small: true) }
                if !said.text.isEmpty { Text(said.text).font(.inter(15)).lineSpacing(4).foregroundStyle(Color.ink).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 10).background(Color.component, in: .rect(cornerRadius: 14)).overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.line) } }
            }
            .padding(.leading, 44).frame(maxWidth: .infinity, alignment: .trailing).accessibilityElement(children: .contain).accessibilityLabel("You")
        } else {
            let around = guide == nil ? nil : said.guide?.around(in: said.text), read = said.told ? Options.Read(body: said.text, options: [], after: "") : Options.read(around?.after ?? said.text)
            VStack(alignment: .leading, spacing: 8) {
                Text(said.who).font(.inter(12, .medium)).foregroundStyle(Color.muted)
                if let before = around?.before, !before.isEmpty { MarkdownText(before) }
                if let guide { guide.padding(.vertical, 4) }
                if !read.body.isEmpty { MarkdownText(read.body) }
                if !read.after.isEmpty { MarkdownText(read.after) }
                ForEach(Array(said.sent.enumerated()), id: \.offset) { _, pick in ToldWords(option: pick.option, pick: pick).padding(12).frame(maxWidth: .infinity, alignment: .leading).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) } }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// What "Tell the PM:" sends, whole and as it stands, never read as Markdown: these are the words the PM gets (T1107).
struct ToldWords: View {
    let option: String
    var pick: Question.Pick?
    static func stands(_ pick: Question.Pick?) -> String { pick.map { $0.answers?.isEmpty == false ? "Sent to the PM" : "Sent to the PM, not answered yet" } ?? "Tell the PM" }
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(Self.stands(pick)).font(.inter(12, .medium)).foregroundStyle(Color.muted)
                if pick != nil { Icon("check", 13).foregroundStyle(Color.good) }
            }
            Text(verbatim: Options.does(option).words).font(.inter(15)).foregroundStyle(Color.ink)
        }
        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
    }
}

/// An answer's options, each doing what its first word says: a card made of it, the idea settled, or a reply.
struct OptionButtons: View {
    let question: Question
    let options: [String]
    /// Task, Study and Idea options make a card here. Elsewhere they are replies, and so is Task in an idea's chat:
    /// its work is queued from its build guide.
    var canMake: Bool
    /// The idea that Park and Drop settle.
    var idea: Idea?
    let off: Bool
    let press: (Press, String) -> Void

    static func press(_ i: Int, _ option: String, of q: Question, canMake: Bool, idea: Idea?) -> Press {
        let does = Options.does(option).does, last = q.last.on
        switch does {
        case let .make(made) where canMake && !(made == .task && q.brainstorm == true): return .make(made, from: q.brainstorm == true ? last : q.id, option: option)
        case let .settle(how): if let idea, idea.place != .done, !(how == "park" && idea.state == "parked") { return .settle(idea: idea.id, on: last, option: option) }
        case .tell: return .settle(idea: q.id, on: last, option: option) // in any chat, an idea's or not
        default: break
        }
        return .reply(to: q.id, text: "\(Options.letter(i)). \(option)", images: [])
    }

    var body: some View {
        let writing = question.writing ?? question.writingTask ?? question.writingStudy
        VStack(spacing: 8) {
            ForEach(Array(options.enumerated()), id: \.offset) { i, option in
                let pick = question.picks?.first { $0.on == question.last.on && $0.option == option }, picked = pick != nil, tells = Options.does(option).does == .tell
                let act = Self.press(i, option, of: question, canMake: canMake, idea: idea)
                let makes = if case .make = act { true } else { false }
                let face = HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(Options.letter(i)).font(.inter(13, .semibold)).foregroundStyle(Color.muted).frame(width: 24, height: 24).background(Color.component, in: .rect(cornerRadius: 6))
                    if tells { ToldWords(option: option, pick: pick) } else { Text(MarkdownText.inline(option, 15)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true) }
                    Spacer(minLength: 0)
                    if picked, !tells { Icon("check", 16).foregroundStyle(Color.good) }
                }
                .padding(.horizontal, 12).padding(.vertical, 11).frame(minHeight: 48).contentShape(.rect)
                .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.lineStrong) }
                // words that were sent stay to be read: a button that is off would fade them
                if tells, picked { face.accessibilityElement(children: .combine) } else {
                    Button { press(act, "\(Options.letter(i)). \(option)") } label: { face }
                        .buttonStyle(.plain).disabled(off || picked || (makes && writing != nil)).opacity(off || (makes && writing != nil) ? 0.5 : 1).accessibilityValue(picked ? "Picked" : "")
                }
            }
        }
    }
}
