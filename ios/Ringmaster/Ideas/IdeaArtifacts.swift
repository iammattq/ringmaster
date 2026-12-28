import Foundation

/// The board's rules for what an idea has to answer, with its words: its studies, its build guide, what is being made in its
/// chat, and what there is to read (board/src/ly1/shape/StudyAnswers.tsx, BuildGuide.tsx, Making.tsx, IdeasList.tsx).
/// ios/RingmasterTests/idea-artifacts.json holds the two together: a test on each side reads it.
struct StudyRow: Equatable, Identifiable {
    enum Button: String, Sendable {
        case open, approve, refine, proceed, change, discard
        var name: String { rawValue.capitalized }
    }
    var name: String, title: String, url: String?
    /// Its open look, which its answer goes on.
    var look: String?
    var given: Idea.Prototype.Verdict?
    var build: Idea.Build?
    /// Approved some other way than by an answer that still shows.
    var settled = false, making = false
    var run: Question.Making?
    /// In the board's order.
    var buttons: [Button] = []
    var id: String { name }

    /// How it stands, and why.
    var stands: String {
        if let run, run.isLive { return run.stands }
        if let how = given?.how { return ["approve": "Approved", "proceed": "Proceed", "refine": "Refine", "park": "Park", "drop": "Drop"][how] ?? how }
        return settled ? "Approved" : making ? (url == nil ? "Being made" : "Next round being made") : run?.state == "stopped" ? run?.stands ?? "" : ""
    }
    /// What it says of where it is, whole: another is one that moved.
    var state: String { stands + "\n" + because }
    var because: String {
        if let given { return given.words ?? "" }
        return !settled && run?.state == "stopped" ? run?.why ?? "" : ""
    }
    /// What its worker wrote with it, what it is, what came of its answer, and why that is final.
    var lines: [String] { [run?.isLive == false ? run?.note : nil, run?.kindLine, given == nil ? nil : build?.words, given?.locked].compactMap(\.self).filter { !$0.isEmpty } }
    /// What an answer goes on.
    var shown: Press.Shown { look.map { .look($0) } ?? .study(name) }
}

extension Idea {
    /// Its prototypes, the newest one last.
    var shown: [Prototype] { (prototypes ?? []) + [prototype].compactMap(\.self) }
    var isOver: Bool { dropped == true || state == "done" }
}
extension Idea.Build {
    var words: String { total == 0 ? "Tasks being written" : landed == total ? "Shipped, \(total) task\(total == 1 ? "" : "s")" : "Building \(landed) of \(total)" }
}

extension BoardState {
    /// The idea a link leads to: that one, the one it was joined to, or the one its To do note became.
    func idea(_ id: String) -> Idea? {
        ideas?.first { $0.id == id } ?? joined?[id].flatMap { to in ideas?.first { $0.id == to } } ?? ideas?.first { $0.note == id }
    }

    /// An idea's studies: those with a look up first, the rest in their own order. A board says what it takes by what it
    /// sends: `joined` came with an answer by the study's name, `dropped` with Discard. `chat`: its chat, where it has one.
    func studyRows(_ idea: Idea) -> [StudyRow] {
        let chat = questions?.first { $0.id == idea.id }, protos = idea.shown, itself = idea.id.hasPrefix("study:") ? String(idea.id.dropFirst(6)) : nil
        var own: Study?
        if idea.from == "study", let itself {
            let open = studies?.first { $0.name == itself }, proceeded = idea.prototype?.verdict?.how == "proceed"
            if idea.state == "parked" || (idea.state == "active" && idea.dropped != true && !proceeded) { own = open }
            if own == nil, idea.prototype == nil { own = open ?? ((studiesDecided ?? []) + (studiesArchived ?? [])).first { $0.name == itself } }
        }
        var names: [String] = []
        for name in (idea.studies ?? []).map(\.name) + protos.compactMap(\.study) + [own?.name].compactMap(\.self) where !names.contains(name) { names.append(name) }
        let over = idea.isOver, byName = joined != nil
        let rows = names.compactMap { name -> StudyRow? in
            let s = idea.studies?.first { $0.name == name }, p = protos.first { $0.study == name }
            let open = studies?.first { $0.name == name }, decided = studiesDecided?.first { $0.name == name }?.decided?.how
            // once the round a Refine asked for has ended, come or stopped, the page is there to answer again
            let run = chat?.newest(name), busy = s?.making == true || run?.isLive == true
            let past = run.map { !$0.isLive && p?.verdict?.how == "refine" && When.later($0.endedAt ?? $0.at, than: p?.verdict?.at) } ?? false
            let given = p?.look != nil || past ? nil : p?.verdict
            if given == nil, p?.look == nil, decided == "drop" { return nil }
            let takes = p?.look != nil || (byName && open != nil && !over && !busy && (given == nil || (given?.how == "refine" && given?.locked?.isEmpty == false)))
            let again = byName && !takes && p?.look == nil && idea.dropped != true && !busy && (given == nil || ["approve", "proceed"].contains(given?.how)) && (decided == "go" || (open != nil && over))
            // one with a task of its own, or the study the idea itself is while anything on it has one, isn't discarded
            let work = s?.tasks?.isEmpty == false || (idea.tasks?.isEmpty == false && ((p?.look != nil && p?.alone == nil) || itself == name))
            var row = StudyRow(name: name, title: p?.title ?? s?.title ?? own?.title ?? name, url: p?.url ?? s?.url ?? open?.url ?? own?.url, look: p?.look, given: given, build: p?.build)
            row.settled = given == nil && p?.look == nil && decided == "go"
            row.making = s?.making == true
            row.run = run
            if row.url != nil { row.buttons.append(.open) }
            if takes, byName { row.buttons.append(.approve) }
            if takes || again { row.buttons.append(.refine) }
            if row.look != nil, chat == nil || !byName { row.buttons.append(.proceed) } // all a look took before Approve
            if let given, given.older != true, given.locked == nil, given.reviewed == nil { row.buttons.append(.change) }
            if dropped != nil, !work, !over { row.buttons.append(.discard) }
            return row
        }
        return rows.filter { $0.look != nil } + rows.filter { $0.look == nil }
    }

    /// The study that look is of, with the idea it is on.
    func study(shownBy look: String) -> (idea: Idea, row: StudyRow)? {
        for idea in ideas ?? [] where idea.shown.contains(where: { $0.look == look }) { if let row = studyRows(idea).first(where: { $0.look == look }) { return (idea, row) } }
        return nil
    }
}

/// What an idea has to answer, in one list at the top of its chat.
struct AnswerList: Equatable {
    let guide: GuideRow?, studies: [StudyRow]
    init?(_ idea: Idea, in s: BoardState) {
        let chat = s.questions?.first { $0.id == idea.id }
        guide = chat.flatMap { q in q.newestGuide.flatMap { GuideRow(idea, q, on: $0, listed: true) } }
        studies = s.studyRows(idea)
        if guide == nil, studies.isEmpty { return nil }
    }
    var has: String { [guide == nil ? nil : "1 build guide", studies.isEmpty ? nil : studies.count == 1 ? "1 study" : "\(studies.count) studies"].compactMap(\.self).joined(separator: ", ") }
    var waits: Int { studies.count { $0.look != nil } + (guide.map { $0.guide.queued == nil ? 1 : 0 } ?? 0) }
}

/// A build guide, in the answer it is in or as a row of the list.
struct GuideRow: Equatable {
    enum Button: String, Sendable { case read, queue, refine, discard; var name: String { rawValue.capitalized } }
    let on: String, guide: Answer.Guide
    /// Its own words.
    let text: String
    let stands: String, build: String?, cards: [Idea.Item], buttons: [Button]
    /// A board from before its buttons takes its answer on its own page.
    let elsewhere: Bool
    var state: String { stands + "\n" + (build ?? "") }

    /// Nothing for one that was discarded.
    init?(_ idea: Idea, _ q: Question, on: String, listed: Bool) {
        let all = q.guides
        guard let its = all.first(where: { $0.on == on }), its.guide.discarded == nil else { return nil }
        self.on = on; guide = its.guide
        text = its.guide.words(in: its.text)
        let newest = q.newestGuide == on, last = all.last { $0.guide.queued != nil }?.on, queued = its.guide.queued != nil
        // the cards are the last queued one's: they stay on it, and on the list's one row
        let build = last == on || (listed && newest && !queued && last != nil) ? idea.guideBuild : nil
        stands = queued ? "Queued" : !newest ? "Replaced by a newer guide" : all.contains { $0.guide.queued != nil && $0.on != on } ? "Changed since it was queued" : ""
        self.build = stands.isEmpty ? nil : build.map { (queued ? "" : "The one queued: ") + $0.words }
        cards = build?.cards.map { idea.items(of: $0) } ?? []
        let over = idea.dropped == true && idea.state == "done", takes = its.guide.digest != nil
        elsewhere = !takes && newest && !queued && !over
        buttons = over ? [] : (listed ? [.read] : []) + (newest && !queued && takes ? [.queue] : []) + (newest ? [.refine] : []) + (!queued && takes ? [.discard] : [])
    }
    /// What its Refine sends: a message in the chat.
    func refine(_ words: String) -> String { "On the build guide “\(guide.title)”: \(words)" }
}

extension Answer.Guide {
    /// What the answer says before it, and after it. All of it is before one from a board that doesn't say where it is.
    func around(in text: String) -> (before: String, after: String) {
        guard let from else { return (text, "") }
        let units = Array(text.utf16), start = min(max(from, 0), units.count), end = min(max(to ?? units.count, start), units.count)
        func part(_ u: ArraySlice<UInt16>) -> String { String(decoding: u, as: UTF16.self).trimmingCharacters(in: .whitespacesAndNewlines) }
        return (part(units[..<start]), part(units[end...]))
    }
    func words(in text: String) -> String {
        guard let from else { return "" }
        let units = Array(text.utf16), start = min(max(from, 0), units.count), end = min(max(to ?? units.count, start), units.count)
        return String(decoding: units[start..<end], as: UTF16.self)
    }
}

extension Idea.Item {
    /// The card it is of.
    var card: String { text.firstMatch(of: /^T\d+/).map { String($0.0) } ?? (open?.kind == "card" ? open?.id ?? "" : "") }
}
extension Idea {
    /// Where these of its cards are, by number, so one keeps its place when it starts.
    func items(of cards: [String]) -> [Item] {
        let all = ["Cards", "Build", "In review", "Done"].flatMap { track?[$0] ?? [] }.filter { $0.open?.kind != "release" }
        let kept = all.enumerated().filter { n, x in x.line != nil || !all.enumerated().contains { $0.offset != n && $0.element.text == x.text && $0.element.open == x.open } }.map(\.element)
        return kept.filter { cards.contains($0.card) }.enumerated()
            .sorted { (Int($0.element.card.dropFirst()) ?? 0, $0.offset) < (Int($1.element.card.dropFirst()) ?? 0, $1.offset) }.map(\.element)
    }
}

extension Question {
    /// Its messages, oldest first. Its own first one leads, but after a join the other chat's may be older.
    var turns: [Turn] {
        let thread = thread ?? [], first = Turn(id: id, text: text, answer: answer, at: at, images: images, model: model, activity: activity)
        let n = (thread.lastIndex { $0.at != nil && When.later(at, than: $0.at) } ?? -1) + 1
        return thread[..<n] + [first] + thread[n...]
    }
    var guides: [(on: String, guide: Answer.Guide, text: String)] { turns.compactMap { t in t.answer.flatMap { a in a.guide.map { (t.id, $0, a.text) } } } }
    /// The turn of the one that can be queued: the last not discarded.
    var newestGuide: String? { guides.last { $0.guide.discarded == nil }?.on }

    func newest(_ study: String) -> Making? { work?.last { $0.name == study } }
    /// Whether that run's page has its buttons in the chat where it ended: the newest ended one of its study.
    func isNewestEnded(_ run: Making) -> Bool { work?.last { $0.name == run.name && !$0.isLive }?.id == run.id }
    /// Its last message: a Make's reply is a card, not an answer.
    private var lastTurn: Turn? { turns.last { $0.makeIdea == nil && $0.makeTask == nil && $0.makeStudy == nil && $0.makeConcept == nil } }
    /// The PM's newest answer to words sent from here (T1107), while it is newer than the last message.
    var toldNews: Told? {
        (picks ?? []).flatMap { $0.answers ?? [] }.filter { When.later($0.at, than: lastTurn?.at) }.reduce(nil) { best, a in best == nil || When.later(a.at, than: best?.at) ? a : best }
    }
    /// The newest thing said in it: its last answer, or the PM's to words sent from here.
    var newestAnswer: Told? {
        let last = turns.last?.answer.map { Told(at: $0.at, text: $0.text) }
        guard let told = toldNews else { return last }
        return last.map { When.later($0.at, than: told.at) } == true ? last : told
    }
    /// When the newest thing to read in it came: an answer, or a page that was made.
    var newsAt: String {
        let answer = lastTurn?.answer?.at
        let made = work?.last { !$0.isLive && $0.pressed != true }?.endedAt
        return [answer, toldNews?.at, made].compactMap(\.self).reduce(nil) { When.later($1, than: $0) ? $1 : $0 } ?? at
    }
    /// Something in it is new to read, by the board's one rule (core/board/unread.mjs). The board marks an idea and a card's chat
    /// itself; this is for a question that no idea has.
    var isNew: Bool {
        guard dismissed == nil else { return false }
        if done == nil, archived == nil, unarchived == nil, [lastTurn?.answer?.at, toldNews?.at].contains(where: { at in at != nil && [read, opened].allSatisfy { $0 == nil || When.later(at, than: $0) } }) { return true }
        let looked = ["2026-12-26T22:00:00.000Z", read, opened, seen, done, closed, unarchived, idea == nil && task == nil && study == nil ? archived : nil] // a page from before that was never marked
        return work?.contains { run in !run.isLive && run.pressed != true && run.endedAt != nil && looked.allSatisfy { $0 == nil || When.later(run.endedAt, than: $0) } } == true
    }
}

extension Question.Making {
    var isLive: Bool { state == "waiting" || state == "running" }
    private var kindName: String { kind == "research" ? "Research" : "Prototype" }
    /// "Prototype being made", "Round 2 stopped", "Research ready"
    var stands: String {
        (round > 1 ? "Round \(round)" : kindName) + " " + (state == "running" ? "being made" : state == "waiting" ? (full == nil ? "starting" : "waiting") : state == "done" ? "ready" : "stopped")
    }
    /// What its page is, for as long as it shows: nobody has checked research.
    var kindLine: String { kindName + (state == "done" ? " ready" : "") + (kind == "research" ? ", not checked" : "") + (round > 1 ? " · Round \(round)" : "") }
    /// What it waits for.
    var waits: String? {
        guard state == "waiting", let full, full > 0 else { return nil }
        let count = ["No", "One", "Two", "Three", "Four", "Five", "Six"]
        return "\(count.indices.contains(full) ? count[full] : "\(full)") \(full == 1 ? "is" : "are") being made already. This starts when one is done."
    }
}

/// One chat with something new to read: an idea's or a question's, or a card's own.
struct Unread: Equatable, Identifiable {
    enum What: Equatable { case idea(Idea), question(Question), card(BoardState.CardChat) }
    let id: String, at: String, what: What
    /// Where an idea is, since the list has every group's.
    var place: String? {
        guard case let .idea(i) = what else { return nil }
        return i.aside != nil ? IdeaPlace.line.name : i.state == "parked" ? "Parked" : i.state == "done" ? "Done" : i.badge
    }
}
extension BoardState {
    /// What is new to read, the newest first, by the board's one rule for the count, the dots and the notices.
    /// None on a board from before the list.
    var unread: [Unread] {
        guard joined != nil else { return [] }
        let chats = Dictionary((questions ?? []).map { ($0.id, $0) }) { a, _ in a }
        let ideas = (ideas ?? []).filter { $0.unread == true }.map { Unread(id: $0.id, at: chats[$0.id]?.newsAt ?? $0.at, what: .idea($0)) }
        let own = Set((self.ideas ?? []).map(\.id)), loose = (questions ?? []).filter { !own.contains($0.id) && $0.isNew }.map { Unread(id: $0.id, at: $0.newsAt, what: .question($0)) }
        let cards = (cardChats ?? [:]).filter { $0.value.unread == true }.map { Unread(id: $0.key, at: $0.value.lastAt ?? "", what: .card($0.value)) }
        return (ideas + loose + cards).sorted { $0.at == $1.at ? $0.id < $1.id : When.later($0.at, than: $1.at) }
    }
}

/// What a search looks through, made once for each state of the board, and what it finds (core/board/find.mjs): every word
/// typed must be there, and a number is that number alone.
struct IdeaIndex: Sendable {
    /// What matched, when the row's own words don't say.
    enum Hit: Equatable, Sendable {
        case title, task(String), study(String), message(Message)
        struct Message: Equatable, Sendable { var line: String; var you: Bool; var before: String; var match: String; var after: String }
        /// The line under the row.
        var words: String? {
            switch self {
            case .title: nil
            case let .task(id): "Task \(id)"
            case let .study(title): "Study · \(title)"
            case let .message(m): "\(m.you ? "You" : "Answer"): \(m.before)\(m.match)\(m.after)"
            }
        }
        /// The line of the chat to open at (IdeaThread.Line's id).
        var line: String? { if case let .message(m) = self { m.line } else { nil } }
    }
    private struct Said { let line: String, at: String, you: Bool, text: String, low: String }
    private struct One { let id: String, cards: [String], title: String, studies: [(title: String, low: String)], messages: [Said] }
    private let all: [One]

    init(_ s: BoardState) {
        let chats = Dictionary((s.questions ?? []).map { ($0.id, $0) }) { a, _ in a }, pages = s.everyStudy
        all = (s.ideas ?? []).map { i in
            let cards = i.cards ?? []
            let its = pages.filter { p in p.card.map(cards.contains) == true || i.studies?.contains { $0.name == p.name } == true }
            return One(id: i.id, cards: cards, title: [i.name, i.stand, i.title, i.reason, i.id.hasPrefix("study:") ? nil : i.id].compactMap(\.self).joined(separator: " ").lowercased(),
                       studies: its.map { ($0.title, [$0.title, $0.note, $0.name].compactMap(\.self).joined(separator: " ").lowercased()) },
                       messages: chats[i.id].map(Self.messages) ?? [])
        }
    }
    /// A chat's messages, oldest first. One in a side thread is found at the line that thread is on.
    private static func messages(_ q: Question) -> [Said] {
        func said(_ t: Question.Turn, on line: String? = nil) -> [Said] {
            func one(_ key: String, _ n: String, _ at: String?, _ you: Bool, _ text: String) -> Said { let text = MarkdownBlock.plain(text); return Said(line: line ?? key, at: at ?? "", you: you, text: text, low: "\(n) \(text)".lowercased()) }
            return [one(t.id, t.id, t.at, true, t.text)] + (t.answer.flatMap { $0.text.isEmpty ? nil : one("\(t.id)-answer", "", $0.at, false, $0.text) }.map { [$0] } ?? [])
        }
        let own = [Question.Turn(id: q.id, text: q.text, answer: q.answer, at: q.at)] + (q.thread ?? [])
        let sides = (q.sides ?? []).filter { $0.removed == nil }.flatMap { s in (s.turns ?? []).flatMap { said($0, on: s.on + (s.by == "answer" ? "-answer" : "")) } }
        return (own.flatMap { said($0) } + sides).enumerated().sorted { ($0.element.at, $0.offset) < ($1.element.at, $1.offset) }.map(\.element)
    }

    /// The ideas it finds, each with what matched. None typed finds none.
    func find(_ query: String) -> [String: Hit] {
        let tokens = Self.tokens(query)
        guard !tokens.isEmpty else { return [:] }
        func holds(_ text: String) -> Bool { tokens.allSatisfy { Self.place(of: $0, in: text) != nil } }
        func hit(_ m: Said) -> Hit { let s = Self.snippet(m.text, tokens); return .message(.init(line: m.line, you: m.you, before: s.before, match: s.match, after: s.after)) }
        var out: [String: Hit] = [:]
        for i in all {
            if holds(i.title) { out[i.id] = .title; continue }
            if tokens.count == 1, let card = i.cards.first(where: { holds($0.lowercased()) }) { out[i.id] = .task(card); continue }
            if let study = i.studies.first(where: { holds($0.low) }) { out[i.id] = .study(study.title); continue }
            if let one = i.messages.last(where: { holds($0.low) }) { out[i.id] = hit(one); continue }
            // no one of them has every word: they may have them together
            let texts = [i.title] + i.studies.map(\.low) + i.messages.map(\.low)
            guard tokens.count > 1, tokens.allSatisfy({ t in texts.contains { Self.place(of: t, in: $0) != nil } }) else { continue }
            var most: (n: Int, said: Said?) = (0, nil)
            for m in i.messages { let n = tokens.count { Self.place(of: $0, in: m.low) != nil }; if n >= most.n { most = (n, m) } }
            out[i.id] = most.n > 0 ? most.said.map(hit) ?? .title : .title
        }
        return out
    }

    static func tokens(_ query: String) -> [String] { query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init) }
    /// Where a word is in text of small letters, in UTF-16 units, as the web counts.
    static func place(of token: String, in text: String) -> Int? {
        let s = text as NSString, number = token.wholeMatch(of: /(?:[a-z]{1,2}-?)?[0-9]+/) != nil, bare = token.first?.isNumber == true
        var from = 0
        while from < s.length {
            let r = s.range(of: token, options: .literal, range: NSRange(location: from, length: s.length - from))
            guard r.location != NSNotFound else { return nil }
            func digit(_ c: unichar) -> Bool { (48...57).contains(c) }
            let before = r.location > 0 ? s.character(at: r.location - 1) : 32, end = r.location + r.length, after = end < s.length ? s.character(at: end) : 32
            if !number || !(digit(before) || (!bare && (97...122).contains(before)) || digit(after)) { return r.location }
            from = r.location + 1
        }
        return nil
    }
    /// The part of `text` round the first of the words in it, on one line.
    static func snippet(_ text: String, _ tokens: [String], room: Int = 90) -> (before: String, match: String, after: String) {
        let line = text.split(whereSeparator: \.isWhitespace).joined(separator: " "), s = line as NSString, low = line.lowercased()
        let first = tokens.compactMap { t in place(of: t, in: low).map { (at: $0, long: (t as NSString).length) } }.min { $0.at < $1.at } ?? (0, 0)
        // a little before the word, so it is read in its sentence, from the start of a word
        var from = max(0, first.at - 30)
        if from > 0 { let space = s.range(of: " ", range: NSRange(location: from, length: s.length - from)).location; from = min(first.at, space == NSNotFound ? first.at : space + 1) }
        let word = min(s.length, first.at + first.long), end = min(s.length, max(from + room, word))
        func part(_ a: Int, _ b: Int) -> String { s.substring(with: NSRange(location: min(a, b), length: max(0, b - a))) }
        return ((from > 0 ? "…" : "") + part(from, first.at), part(first.at, word), part(word, end) + (end < s.length ? "…" : ""))
    }
}

extension MarkdownBlock {
    /// The text as plain words: its marks dropped, a list's items and a table's cells set apart by dots (mdBlocks.ts plainText).
    static func plain(_ text: String) -> String {
        read(text).map { block in
            switch block {
            case .rule: ""
            case let .code(text): text
            case let .heading(_, text), let .paragraph(text), let .quote(text): unmarked(text)
            case let .list(items, _): unmarked(items.joined(separator: " · "))
            case let .table(head, rows): unmarked(([head] + rows).map { $0.joined(separator: " · ") }.joined(separator: " · "))
            }
        }
        .filter { !$0.isEmpty }.joined(separator: " ")
    }
    /// The web's own pattern for a line's marks (mdBlocks.ts INLINE), its look back kept to a length this one can have.
    private static let marks: NSRegularExpression = {
        let w = "[A-Za-z0-9_]", opens = #"(?<!W|(?<![*_][^\s*_./][^*_]{0,120}(?:\*{1,2}|_))/)"#
        let bold = [#"\*\*(?![\s/])[^*]+(?<!\s)\*\*(?!\.W)"#, #"__(?!\s)[^_]+(?<!\s)__(?!W|/|\.W)"#]
        let italic = [#"(?<!\*)\*(?![\s/.*])(?:[^*]+(?<!\s)\*(?![A-Za-z0-9_*]|\.W)|[^*\s]+(?<=W)\*(?=W))"#, #"_(?!\s)[^_]+(?<!\s)_(?!W|\.W)"#]
        func either(_ all: [String]) -> String { "(" + all.map { opens + $0 }.joined(separator: "|") + ")" }
        return try! NSRegularExpression(pattern: ["(`[^`]+`)", either(bold), either(italic), #"(\[[^\]]+\]\([^)\s]+\))"#].joined(separator: "|").replacingOccurrences(of: "W", with: w))
    }()
    private static func unmarked(_ text: String) -> String {
        guard text.contains(where: { "`*_[".contains($0) }) else { return text }
        let s = text as NSString, out = NSMutableString(string: text)
        for m in marks.matches(in: text, range: NSRange(location: 0, length: s.length)).reversed() {
            let t = s.substring(with: m.range) as NSString
            func cut(_ n: Int) -> String { t.substring(with: NSRange(location: n, length: t.length - 2 * n)) }
            let words = m.range(at: 1).location != NSNotFound ? cut(1) : m.range(at: 2).location != NSNotFound ? unmarked(cut(2)) : m.range(at: 3).location != NSNotFound ? unmarked(cut(1))
                : unmarked(t.substring(with: NSRange(location: 1, length: t.range(of: "](", options: .backwards).location - 1)))
            out.replaceCharacters(in: m.range, with: words)
        }
        return out as String
    }
}
