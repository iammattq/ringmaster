import UIKit

/// The made-up board's side of answering. Everything stays in memory; `-touch yes` makes every approval want the key (“Not yet” is none), and with
/// `-key saved` this phone's own can sign it.
extension SampleSource: AnswerSource {
    func touch(_ press: Press, project: String) -> Touch {
        guard Launch.on("touch") else { return Touch(touch: false) }
        let said: [Press.Answered] = switch press { case let .answer(a): [a]; case let .answers(all), let .tray(all): all; default: [] }
        if !said.isEmpty, said.allSatisfy({ $0.text == "Not yet" }) { return Touch(touch: false) }
        guard Launch.text("key") == "saved", !said.isEmpty else { return Touch(touch: true) }
        let items = said.filter { $0.text != "Not yet" }.map { a in
            let decide = board.queue.decide.first { $0.id == a.id }
            return ["id": a.id, "title": decide?.title ?? board.queue.look.first { $0.id == a.id }?.title ?? a.id, "words": a.text, "question": "0"].merging(decide?.branch.map { ["branch": $0, "head": "3f9c2ab71d"] } ?? [:]) { $1 }
        }
        let text = try? JSONSerialization.data(withJSONObject: ["v": 1, "project": project, "at": board.at, "nonce": "sample", "items": items])
        return Touch(touch: true, sign: text.map { .init(payload: String(decoding: $0, as: UTF8.self), allow: [SampleKeys.key.id]) })
    }

    /// The board's words (core/board/drop-words.mjs), and a key that is another once its chat or its studies are.
    func dropAsk(_ id: String, study: String?, project: String) throws -> DropAsk {
        guard project == board.project.name, let idea = board.ideas?.first(where: { $0.id == id }) else { throw BoardError.refused("no idea \(id) on this board") }
        if let tasks = idea.tasks, !tasks.isEmpty { throw BoardError.refused("\(id) has \(tasks.count == 1 ? "a task" : "tasks") in the works (\(tasks.joined(separator: ", "))), so it can't be dropped: park it, or mark it Done") }
        let studies = (idea.studies ?? []).filter { study == nil || $0.name == study }, chat = board.questions?.first { $0.id == id }, one = studies.count == 1
        let names = studies.map { "“\($0.title)”\($0.card.map { " (\($0))" } ?? "")" }.joined(separator: " and ")
        let parts = study == nil ? [chat == nil ? nil : "its chat", studies.isEmpty ? nil : "\(one ? "its study" : "its studies") \(names)", studies.isEmpty ? nil : one ? "its page" : "their pages"].compactMap(\.self) : ["the study \(names)", "its page"]
        let goes = parts.isEmpty ? "the note \(id)" : parts.count == 1 ? parts[0] : parts.dropLast().joined(separator: ", ") + " and " + parts[parts.count - 1]
        return DropAsk(key: "\(id) \(study ?? "") \(chat?.thread?.count ?? 0) \(studies.map(\.name))", title: study == nil ? "Drop this idea?" : "Discard this study?",
                       lines: ["This deletes \(goes).", "Decisions you answered stay on record, and so do the team’s notes on the work: briefs, reports and what members wrote. This can’t be undone."])
    }
    func press(_ press: Press, signed _: Signed?, project: String) async throws -> BoardState {
        guard project == board.project.name else {
            var other = state(project: project)
            if case let .answer(a) = press { other.answers[a.id] = a.text }
            return other
        }
        let now = board.at
        switch press {
        case let .answer(a): board.answers[a.id] = a.text
        case let .answers(all), let .tray(all): for a in all { board.answers[a.id] = a.text }
        case let .idea(text, images):
            let id = next()
            board.questions?.append(Question(id: id, at: now, text: text, brainstorm: true, images: images))
            board.ideas?.insert(Idea(id: id, title: text, state: "active", at: now, badge: "Talking", from: "brainstorm"), at: 0)
        case let .task(text, _):
            let id = "T\(60 + board.next.count)"
            board.next.append(Todo(at: now, text: text, id: id))
        case let .ask(text, images):
            let id = next()
            board.questions?.append(Question(id: id, at: now, text: text, images: images))
        case let .reply(to, text, images):
            let turn = next()
            question(to) { $0.thread = ($0.thread ?? []) + [.init(id: turn, text: text, answer: nil, at: now, images: images)]; $0.read = nil; $0.opened = nil }
            if let its = board.ideas?.first(where: { $0.id == to }), its.state != "active" { put(to, "active") } // writing in one brings it back
        case let .make(made, from, option):
            question(from) { q in
                switch made { case .idea: q.writing = now; case .task: q.writingTask = now; case .study: q.writingStudy = now }
                if let option { q.picks = (q.picks ?? []) + [.init(on: from, option: option, make: made.rawValue, writing: true)] }
            }
        case let .mark(mark, id):
            switch mark {
            case .read: question(id) { $0.opened = now }
                idea(id) { $0.unread = false }
                board.cardChats?[id]?.unread = nil
            case .archive: question(id) { $0.archived = now }
            case .unarchive: question(id) { $0.archived = nil; $0.unarchived = now }
            case .putAway: // an answer leaves For you and its thread stays; a question with none goes
                if board.questions?.first(where: { $0.id == id })?.answer != nil { question(id) { $0.read = now }; idea(id) { $0.unread = false } }
                else { board.questions?.removeAll { $0.id == id } }
            case .dismiss: board.watch?.runs?.removeAll { $0.id == id }
            case .start: let text = board.todo.first { $0.id == id }?.text ?? id; board.next.append(Todo(at: now, text: text, id: id)); board.ideas?.removeAll { $0.id == id }
            case .drop: idea(id) { $0.state = "done"; $0.dropped = true }
            }
        case let .pickUp(id, _): put(id, "active")
        case let .done(id): put(id, "done")
        case let .park(id): put(id, "parked")
        case let .drop(id, study, confirm):
            let ask = try dropAsk(id, study: study, project: project)
            guard ask.key == confirm else { throw BoardError.refused("Something on it changed since you were asked, so nothing was dropped: look at what goes now") }
            let gone = (board.ideas?.first { $0.id == id }?.studies ?? []).filter { study == nil || $0.name == study }
            board.studies?.removeAll { s in gone.contains { $0.name == s.name } }
            board.drops?[id] = nil
            if let study {
                idea(id) { $0.studies?.removeAll { $0.name == study } }
                board.dropped?.append(contentsOf: gone.compactMap(\.card)); board.droppedAlone?.append(contentsOf: gone.compactMap(\.card))
            } else {
                board.ideas?.removeAll { $0.id == id }; board.questions?.removeAll { $0.id == id }
                board.dropped?.append(contentsOf: [id] + gone.compactMap(\.card))
            }
        case let .keep(id): board.drops?[id] = nil
        case let .verdict(id, on, how, text, _):
            let row = board.ideas?.first { $0.id == id }.flatMap { i in board.studyRows(i).first { $0.shown == on } }
            guard let row else { throw BoardError.refused("That study isn’t open any more") }
            if let look = row.look { board.queue.look.removeAll { $0.id == look } }
            idea(id) { i in
                var given = i.shown.filter { $0.study != row.name }
                for n in given.indices where given[n].verdict != nil { given[n].verdict?.older = true }
                i.prototypes = given
                i.prototype = .init(look: nil, verdict: .init(how: how.rawValue, at: now, words: text.isEmpty ? nil : text), study: row.name, title: row.title, url: row.url)
                i.you = i.shown.contains { $0.look != nil } ? true : nil; if i.you == nil, i.badge == "Needs you" { i.badge = "Talking" }
            }
        case let .change(id): idea(id) { $0.prototype?.verdict = nil }
        case let .guide(what, id, on, digest):
            let guide = board.questions?.first { $0.id == id }?.guides.first { $0.on == on }?.guide
            guard guide?.digest == digest else { throw BoardError.refused("The guide changed since you read it") }
            question(on) { q in
                func mark(_ a: inout Answer?) { if what == .queue { a?.guide?.queued = now } else { a?.guide?.discarded = now; a?.text = "This build guide was discarded." } }
                if q.id == on { mark(&q.answer) } else if let n = q.thread?.firstIndex(where: { $0.id == on }) { mark(&q.thread![n].answer) }
            }
            if what == .queue { idea(id) { $0.guideBuild = .init(landed: 0, total: 0, cards: []); $0.badge = "Tasks being written" } }
        case let .stop(run):
            for n in (board.questions ?? []).indices { if let w = board.questions?[n].work?.firstIndex(where: { $0.id == run }) {
                board.questions?[n].work?[w].state = "stopped"; board.questions?[n].work?[w].endedAt = now; board.questions?[n].work?[w].pressed = true; board.questions?[n].work?[w].why = "You stopped it."
            } }
        case let .rename(id, title): idea(id) { $0.name = title.isEmpty ? $0.name : title; $0.renamed = title.isEmpty ? nil : true }
        case let .join(id, into):
            guard let a = board.ideas?.first(where: { $0.id == id }), let b = board.ideas?.first(where: { $0.id == into }) else { throw BoardError.refused("no idea \(into) on this board") }
            func chat(_ i: Idea) -> Question? { board.questions?.first { $0.id == i.id } }
            let (its, own) = chat(a) != nil && chat(b) == nil ? (b, a) : (a, b) // a chat stays one
            if let q = chat(its) {
                question(own.id) { $0.thread = (($0.thread ?? []) + [.init(id: q.id, text: q.text, answer: q.answer, at: q.at, images: q.images)] + (q.thread ?? [])).sorted { When.later($1.at, than: $0.at) } }
                board.questions?.removeAll { $0.id == q.id }
            }
            idea(own.id) { i in
                i.events = (i.events ?? []) + [.init(at: now, text: "You joined “\(its.called)” (\(its.number)) to this", you: true, join: its.id)]
                i.joins = (i.joins ?? []) + [.init(id: its.id, at: now, undo: true)]; i.summary = nil
                i.cards = (i.cards ?? []) + (its.cards ?? []); i.studies = (i.studies ?? []) + (its.studies ?? [])
            }
            board.ideas?.removeAll { $0.id == its.id }
            board.joined = (board.joined ?? [:]).mapValues { $0 == its.id ? own.id : $0 }.merging([its.id: own.id]) { $1 }
        case let .unjoin(id): // both as the sample opens with them
            guard let last = board.ideas?.first(where: { $0.id == id })?.joins?.last?.id else { throw BoardError.refused("nothing was joined to \(id)") }
            for one in [id, last] {
                let was = Self.state.ideas?.first { $0.id == one }, q = Self.state.questions?.first { $0.id == one }
                if let i = board.ideas?.firstIndex(where: { $0.id == one }), let was { board.ideas?[i] = was } else if let was { board.ideas?.append(was) }
                if let i = board.questions?.firstIndex(where: { $0.id == one }), let q { board.questions?[i] = q } else if let q { board.questions?.append(q) }
            }
            board.joined?[last] = nil
        case let .talk(note, text, images):
            let id = next()
            board.questions?.append(Question(id: id, at: now, text: text, brainstorm: true, images: images))
            idea(note) { was in
                guard note.hasPrefix("study:") else { was = Idea(id: id, title: was.title, state: "active", at: now, badge: "Talking", from: "brainstorm", note: note); return }
                let name = String(note.dropFirst(6)) // the study is its chat's from then, with what was answered on it
                (was.id, was.state, was.at, was.badge, was.from, was.note, was.reason) = (id, "active", now, "Talking", "brainstorm", note, nil)
                if was.studies == nil { was.studies = [.init(name: name, title: was.title)] }
            }
        case let .settle(id, on, option):
            question(on) { $0.picks = ($0.picks ?? []) + [.init(on: on, option: option, make: "settle")] }
            let words = Options.does(option)
            if case let .settle(how) = words.does { put(id, how == "park" ? "parked" : "done", words.words); idea(id) { $0.dropped = how == "drop" ? true : nil } }
        case let .cardChat(id, text):
            if board.cardChats?[id]?.waiting == true { throw BoardError.refused("The host is still on your last message") }
            say(id, .init(from: "you", text: text), waiting: true)
            Task { await answer(id, text) }
        case let .cardNote(id, text, scope):
            let b = board.cardChats?[id], goes = b?.reviewing == true ? "pm" : ["idle", "exited"].contains(b?.state) ? "held" : b?.state == "working" ? "sent" : "card"
            say(id, .init(from: "note", text: text, scope: scope ? true : nil, status: goes, member: b?.member), waiting: b?.waiting == true)
            if goes == "held" { board.cardChats?[id]?.held = (b?.held ?? 0) + 1 }
        case let .report(id, act, text): board.feedback = await SampleReports.shared.did(id, act, text)
        case .release: board.releases?.cut = nil
        case .keepAdding: board.releases?.cut = nil
        }
        return board
    }
    func cardChat(_ id: String, project: String) async throws -> CardThread { // async, or an async caller gets the protocol’s own
        if Launch.text("card-chat") == "old" { throw CardThread.tooOld }
        guard project == board.project.name else { return CardThread(lines: []) }
        return chats[id] ?? CardThread(lines: [], history: [.init(at: "2026-12-24T09:00:00.000Z", kind: "filed", text: board.next.first { $0.id == id }?.text ?? board.cardTitles?.now?[id] ?? id)])
    }
    /// A line in a card's chat, a second after the last thing that happened.
    private func say(_ id: String, _ line: CardThread.Line, waiting: Bool) {
        var line = line, thread = chats[id] ?? CardThread(lines: [])
        line.at = When.date(board.at).map { ($0 + 1).ISO8601Format(.init(includingFractionalSeconds: true)) } ?? board.at
        thread.lines.append(line); chats[id] = thread; board.at = line.at ?? board.at
        var brief = board.cardChats?[id] ?? .init()
        (brief.n, brief.lastAt, brief.waiting, brief.unread) = (thread.lines.count, line.at, waiting, nil)
        board.cardChats = (board.cardChats ?? [:]).merging([id: brief]) { $1 }
    }
    /// The host's answer, a word at a time as the board streams it, with a note when there is one to write.
    private func answer(_ id: String, _ text: String) async {
        let its = SampleChats.answer(to: text), words = its.said.split(separator: " ", omittingEmptySubsequences: false)
        try? await Task.sleep(for: .seconds(1.2))
        for n in stride(from: 2, through: words.count + 1, by: 2) {
            hears?.yield(.message(.cardChatDelta(id: id, text: words.prefix(n).joined(separator: " "))))
            try? await Task.sleep(for: .milliseconds(110))
        }
        say(id, .init(from: "host", text: its.said, draft: its.draft), waiting: false)
        hears?.yield(.message(.state(board)))
    }
    func silence(_ key: String, _ how: Silence, project: String) throws -> String? {
        guard project == board.project.name, let now = When.date(board.at) else { throw BoardError.refused("no such project") }
        let end: Date? = switch how {
        case .hour: now + 3600
        case .four: now + 4 * 3600
        case .tomorrow: Calendar.current.nextDate(after: now, matching: DateComponents(hour: 8, minute: 0), matchingPolicy: .nextTime)
        case .off: nil
        }
        board.silences?[key] = end?.ISO8601Format()
        return board.silences?[key]
    }
    /// An idea in another group, first there as the newest.
    private func put(_ id: String, _ state: String, _ reason: String? = nil) {
        guard let i = board.ideas?.firstIndex(where: { $0.id == id }), var its = board.ideas?.remove(at: i) else { return }
        its.state = state; its.reason = reason; its.aside = nil; its.dropped = nil; its.still = nil
        if its.badge == nil { its.badge = "Talking" }
        board.ideas?.insert(its, at: 0)
    }
    private func next() -> String { "Q\(20 + (board.questions ?? []).count + (board.questions ?? []).reduce(0) { $0 + ($1.thread?.count ?? 0) })" }
    private func idea(_ id: String, _ change: (inout Idea) -> Void) { if let i = board.ideas?.firstIndex(where: { $0.id == id }) { change(&board.ideas![i]) } }
    /// The thread with this turn in it.
    private func question(_ id: String, _ change: (inout Question) -> Void) {
        if let i = board.questions?.firstIndex(where: { q in q.id == id || q.thread?.contains { $0.id == id } == true }) { change(&board.questions![i]) }
    }

    func upload(_ data: Data, type: String, project: String) async throws -> String {
        try await Task.sleep(for: .milliseconds(400))
        return "attachments/sample-\(UUID().uuidString.lowercased()).\(type.hasSuffix("png") ? "png" : type.hasPrefix("text") ? "txt" : "jpg")"
    }
    func reports(project: String) async -> [FeedbackReport] { project == board.project.name ? await SampleReports.shared.all : [] }
    func quote(_ report: String, project: String) -> FeedbackQuote {
        FeedbackQuote(id: report, from: "Ledger", words: ["text": "Turned the phone sideways on the ridge and the map went white. Had to close the app.", "repro": "Open a hike, rotate, rotate back."])
    }
    /// A map drawn here, in the old colours or the new ones: the app ships no picture of anything real.
    func file(_ file: BoardFile, project: String) -> Data {
        let old = file.path.contains("before"), size = file.path.contains("phone") ? CGSize(width: 390, height: 844) : CGSize(width: 800, height: 600)
        return UIGraphicsImageRenderer(size: size).pngData { c in
            func ink(_ v: UInt32) -> UIColor { UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1) }
            let w = size.width, h = size.height
            ink(old ? 0xDDDDD6 : 0xE6E9D2).setFill(); c.fill(CGRect(origin: .zero, size: size))
            for i in 0..<9 {
                let r = CGFloat(9 - i) * w * 0.055, ring = UIBezierPath(ovalIn: CGRect(x: w * 0.62 - r, y: h * 0.4 - r * 0.8, width: r * 2, height: r * 1.6))
                ink(old ? 0xC9C9C1 : 0xC4CCA6).setStroke(); ring.lineWidth = 2; ring.stroke()
            }
            func way(_ y: CGFloat, _ bend: CGFloat, _ color: UInt32, _ width: CGFloat, _ dash: [CGFloat]) {
                let p = UIBezierPath(); p.move(to: CGPoint(x: -20, y: h * y))
                p.addCurve(to: CGPoint(x: w + 20, y: h * (y - bend)), controlPoint1: CGPoint(x: w * 0.35, y: h * (y - bend * 1.8)), controlPoint2: CGPoint(x: w * 0.55, y: h * (y + bend)))
                p.lineWidth = width; p.lineCapStyle = .round; p.setLineDash(dash, count: dash.count, phase: 0); ink(color).setStroke(); p.stroke()
            }
            way(0.82, 0.2, old ? 0xA9A9A9 : 0x3D8FB8, 12, [])
            way(0.6, 0.35, old ? 0x8C8C8C : 0xB5701F, 9, [22, 16])
            ink(old ? 0x777777 : 0x7A3E0A).setFill(); UIBezierPath(ovalIn: CGRect(x: w * 0.62 - 11, y: h * 0.4 - 11, width: 22, height: 22)).fill()
        }
    }
}

/// The made-up reports, as they stand after each press.
actor SampleReports {
    static let shared = SampleReports()
    private(set) var all: [FeedbackReport] = {
        func one(_ id: String, _ kind: String, _ from: String, _ at: String, _ area: String, _ key: String, _ summary: String, ask: String? = nil, cause: String? = nil, evidence: [FeedbackReport.Evidence] = [], unchecked: Int = 0) -> FeedbackReport {
            FeedbackReport(id: id, kind: kind, at: at, project: from, release: "v1.4.0", status: "new", sorted: .init(kind: kind, area: area, clusterKey: key, summary: summary, ask: ask, causeGuess: cause), evidence: evidence, unchecked: unchecked, actions: ["card", "discovery", "not-a-bug", "drop"])
        }
        let rotate = "The map goes blank after rotating the phone"
        return [
            FeedbackReport(id: "F-21", kind: "bug", at: "2026-12-24T11:00:00.000Z", project: "Fieldnotes", release: "v1.4.0", status: "held", held: [.init(rule: "link", field: "text", words: "a link")], evidence: [], unchecked: 0, actions: ["words", "release", "drop"]),
            one("F-20", "bug", "Ledger", "2026-12-24T09:00:00.000Z", "map", "map-rotate", rotate, ask: "The map stays where it was when the phone turns.", cause: "The map is drawn before the page has its new size.", evidence: [.init(kind: "file", value: "map/view.ts", where_: "v1.4.0")], unchecked: 1),
            one("F-19", "bug", "Fieldnotes", "2026-12-23T18:00:00.000Z", "map", "map-rotate", rotate),
            one("F-16", "bug", "Fieldnotes", "2026-12-23T15:00:00.000Z", "map", "map-rotate", rotate),
            one("F-18", "request", "Ledger", "2026-12-23T12:00:00.000Z", "weather", "sunset", "Show sunset time beside the weather"),
            one("F-17", "bug", "Fieldnotes", "2026-12-23T10:00:00.000Z", "undo", "undo-time", "Undo message disappears too soon"),
        ]
    }()
    func did(_ id: String, _ act: String, _ text: String?) -> FeedbackCounts {
        if let i = all.firstIndex(where: { $0.id == id }) {
            switch act {
            case "card": all[i].decide = "D-13"; all[i].actions = []
            case "words": all[i].status = "new"; all[i].sorted = .init(kind: "bug", area: "", summary: text ?? "", by: "designer"); all[i].actions = ["card", "discovery", "not-a-bug", "drop"]
            case "release": all[i].status = "sorting"; all[i].actions = []
            default: all[i].status = ["discovery", "not-a-bug"].contains(act) ? act : "dropped"; all[i].actions = []
            }
        }
        return FeedbackCounts(held: all.count { $0.status == "held" }, new: all.count { $0.status == "new" })
    }
}

/// What was said about four of the made-up cards, in the board's own shape.
enum SampleChats {
    static func answer(to text: String) -> (said: String, draft: String?) {
        text.contains("steepest") ? ("Yes. The chart already has the slope between its points, so it can mark the steepest one. eng2 is on the chart now, so a note reaches it in time.", "Mark the steepest part on the chart, with its slope.")
            : ("This is sample data, so no one is here to answer. On your own board the card’s host does.", nil)
    }
    static let threads: [String: CardThread] = {
        do { return try JSONDecoder().decode([String: CardThread].self, from: Data(text.utf8)) } catch { fatalError("the sample's chats: \(error)") }
    }()
    private static let text = """
    {
      "T44": {
        "lines": [
          { "at": "2026-12-24T14:11:00.000Z", "from": "you", "text": "Does the chart count loops twice?" },
          { "at": "2026-12-24T14:12:00.000Z", "from": "host", "text": "Once: a loop is one hike, however many times it passes the start. The brief says it under **What counts**, and eng2 has a test for a hike with three loops." }
        ],
        "history": [
          { "at": "2026-12-23T11:00:00.000Z", "kind": "filed", "text": "Elevation profile on every hike" },
          { "at": "2026-12-24T13:50:00.000Z", "kind": "taken", "text": "" },
          { "at": "2026-12-24T14:00:00.000Z", "kind": "started", "text": "eng2" }
        ]
      },
      "T42": {
        "lines": [
          { "at": "2026-12-24T13:40:00.000Z", "from": "you", "text": "Where do saved routes go on the phone?" },
          { "at": "2026-12-24T13:40:07.000Z", "from": "host", "text": "In the app’s own storage, beside the offline maps. Removing the app removes them; a hike that was synced stays in the account." },
          { "at": "2026-12-24T13:52:00.000Z", "from": "pm", "text": "I’ll check in its review that a route survives an update of the app." },
          { "at": "2026-12-24T14:34:00.000Z", "from": "you", "text": "Show how much space a route takes before I save it." },
          { "at": "2026-12-24T14:35:00.000Z", "from": "host", "text": "That fits in the card: the save sheet already knows the size of the map tiles it needs.", "draft": "Show the size of a route on the save sheet, before it is saved: “Saves 14 MB”." }
        ],
        "history": [
          { "at": "2026-12-23T09:00:00.000Z", "kind": "filed", "text": "Save a route while offline" },
          { "at": "2026-12-23T16:00:00.000Z", "kind": "taken", "text": "" },
          { "at": "2026-12-24T13:20:00.000Z", "kind": "started", "text": "eng1" },
          { "at": "2026-12-24T14:05:00.000Z", "kind": "question", "text": "eng1: T42: keep the saved routes when someone signs out? The brief doesn’t say…", "full": "T42: keep the saved routes when someone signs out? The brief doesn’t say. Keeping them is simpler, and the next person on this phone would see them.", "who": "eng1" },
          { "at": "2026-12-24T14:09:00.000Z", "kind": "answer", "text": "to eng1: Remove them at sign-out, and say so on the button.", "who": "eng1" }
        ]
      },
      "T39": {
        "lines": [
          { "at": "2026-12-24T14:24:00.000Z", "from": "note", "text": "Lakes a little darker than rivers.", "status": "held", "member": "eng4" },
          { "at": "2026-12-24T14:32:00.000Z", "from": "you", "text": "Keep the dashed line for unmarked paths." },
          { "at": "2026-12-24T14:33:00.000Z", "from": "host", "text": "eng4 has stopped while the map waits for your look, so a note waits for its next round.", "draft": "Keep the dashed line for unmarked paths, in the new brown." }
        ],
        "history": [
          { "at": "2026-12-22T10:00:00.000Z", "kind": "filed", "text": "New trail map colours" },
          { "at": "2026-12-24T14:21:00.000Z", "kind": "done", "text": "eng4: T39: the new colours, in light and dark", "who": "eng4" }
        ]
      },
      "T47": {
        "lines": [
          { "at": "2026-12-24T09:00:00.000Z", "from": "you", "text": "Can it read heart rate too?" },
          { "at": "2026-12-24T09:00:06.000Z", "from": "host", "text": "The watch’s file has it. The card asks only for the track, so it would be more to build." },
          { "at": "2026-12-24T09:04:00.000Z", "from": "you", "text": "Add it. I look at it after every climb." },
          { "at": "2026-12-24T09:05:00.000Z", "from": "host", "text": "Then the card grows: the import keeps the heart rate, and the hike’s page shows it. No one is building it yet, so this goes on the card.", "draft": "The import keeps the heart rate too, and the hike’s page shows it under the elevation.", "scope": true }
        ],
        "history": [
          { "at": "2026-12-23T09:30:00.000Z", "kind": "filed", "text": "Import from a GPS watch" },
          { "at": "2026-12-23T09:20:00.000Z", "kind": "talk", "who": "you", "id": "Q7", "text": "I record most hikes on my watch. Could they come in here?" },
          { "at": "2026-12-23T09:21:00.000Z", "kind": "talk", "who": "pm", "id": "Q7", "text": "Yes: a watch saves a GPX file, and the log can already draw one." },
          { "at": "2026-12-23T09:28:00.000Z", "kind": "talk", "who": "you", "id": "Q7", "text": "Good. Make it a task." },
          { "at": "2026-12-23T09:29:00.000Z", "kind": "talk", "who": "pm", "id": "Q7", "text": "Made T47: import a hike from a GPS watch." },
          { "at": "2026-12-23T10:00:00.000Z", "kind": "decide", "text": "Hold T47 until T42 lands? Yes, hold it", "id": "D-12" }
        ]
      }
    }
    """
}
