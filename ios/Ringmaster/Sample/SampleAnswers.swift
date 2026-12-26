import UIKit

/// The made-up board's side of answering. Everything stays in memory; `-touch yes` makes every approval want the key.
extension SampleSource: AnswerSource {
    func needsKey(_ press: Press, project: String) -> Bool { Launch.on("touch") }

    func press(_ press: Press, project: String) async -> BoardState {
        guard project == board.project.name else {
            var other = state(project: project)
            if case let .answer(a) = press { other.answers[a.id] = a.text }
            return other
        }
        let now = board.at
        switch press {
        case let .answer(a): board.answers[a.id] = a.text
        case let .answers(all): for a in all { board.answers[a.id] = a.text }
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
            question(to) { $0.thread = ($0.thread ?? []) + [.init(id: turn, text: text, answer: nil, at: now, images: images)]; $0.read = nil }
        case let .make(made, from, option):
            question(from) { q in
                switch made { case .idea: q.writing = now; case .task: q.writingTask = now; case .study: q.writingStudy = now }
                if let option { q.picks = (q.picks ?? []) + [.init(on: from, option: option, make: made.rawValue, writing: true)] }
            }
        case let .mark(mark, id):
            switch mark {
            case .read: question(id) { $0.read = now }
                idea(id) { $0.unread = false }
            case .archive: question(id) { $0.archived = now }
            case .unarchive: question(id) { $0.archived = nil; $0.unarchived = now }
            case .putAway: board.questions?.removeAll { $0.id == id }
            case .dismiss: board.watch?.runs?.removeAll { $0.id == id }
            case .start: let text = board.todo.first { $0.id == id }?.text ?? id; board.next.append(Todo(at: now, text: text, id: id)); board.ideas?.removeAll { $0.id == id }
            case .drop: idea(id) { $0.state = "done"; $0.dropped = true }
            }
        case let .pickUp(id, _): idea(id) { $0.state = "active"; $0.reason = nil }
        case let .talk(note, text, images):
            let id = next()
            board.questions?.append(Question(id: id, at: now, text: text, brainstorm: true, images: images))
            idea(note) { $0 = Idea(id: id, title: $0.title, state: "active", at: now, badge: "Talking", from: "brainstorm", note: note) }
        case let .settle(id, on, option):
            question(on) { $0.picks = ($0.picks ?? []) + [.init(on: on, option: option, make: "settle")] }
            let words = Options.does(option)
            if case let .settle(how) = words.does { idea(id) { $0.state = how == "park" ? "parked" : "done"; $0.dropped = how == "drop"; $0.reason = words.words } }
        case let .reviewed(id, _, _, _): idea(id) { $0.state = "done" }
        case let .report(id, act, text): board.feedback = await SampleReports.shared.did(id, act, text)
        case .release: board.releases?.cut = nil
        case .keepAdding: board.releases?.cut = nil
        }
        return board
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
