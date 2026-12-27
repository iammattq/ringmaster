import SwiftUI

/// What waits on the designer, one card at a time: read it, answer it, and the next is there. A swipe looks at the others.
struct ForYouStack: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @State private var on: String??
    var body: some View {
        // where it opens is settled once the board is read and before the row of cards is laid out: a row scrolled as it appears stays on its first
        Group { if let on { Cards(at: on) } else { Color.section } }
            .onChange(of: board.state != nil, initial: true) {
                guard on == nil, board.state != nil else { return }
                let asked = session.nav.item
                session.nav.desk.open(asked, on: board)
                let items = session.nav.desk.left(board)
                session.nav.item = nil
                on = .some((items.first { $0.id == asked || $0.code == asked } ?? items.first)?.id)
            }
    }
}

private struct Cards: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scene
    @State var at: String?
    /// Where the open card stood, so that the one after it is next.
    @State private var place = 0
    /// The answers opened here, each question's with the message it answers: they are read once the sheet closes. One that came
    /// since, to a reply, wasn't opened.
    @State private var opened: [String: String] = [:]
    @FocusState private var typing: Bool

    private var desk: Desk { session.nav.desk }
    private var list: Approvals { desk.approvals }

    var body: some View {
        let items = desk.left(board), now = items.first { $0.id == at } ?? items.first
        VStack(spacing: 0) {
            head(items, now)
            if items.isEmpty { empty } else {
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) { ForEach(items) { item in ItemCard(item: item, press: { press($0, item) }, now: { send($0, item, $1) }).containerRelativeFrame(.horizontal) } }.scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging).scrollPosition(id: $at).scrollIndicators(.hidden)
            }
            foot(now)
        }
        .background(Color.section)
        .confirmsDrop(session.nav.drop, on: board, here: session.nav.sheet == .foryou) // a study's Discard
        .onAppear { if let i = items.firstIndex(where: { $0.id == at }) { place = i }; see(now) }
        #if DEBUG
        .task { await Played.stack(desk, board, on: { at }, press: press) }
        #endif
        // a notification tapped while it is open
        .onChange(of: session.nav.item) { _, asked in
            guard let asked else { return }
            session.nav.item = nil
            desk.open(asked, on: board)
            if let item = desk.left(board).first(where: { $0.id == asked || $0.code == asked }) { at = item.id }
        }
        .onChange(of: at) { typing = false; if let i = items.firstIndex(where: { $0.id == at }) { place = i }; see(items.first { $0.id == at }) }
        .onChange(of: items.map(\.id)) { _, ids in if at.map({ !ids.contains($0) }) ?? true { at = ids.isEmpty ? nil : ids[min(place, ids.count - 1)] } }
        // away from the app, not just behind Control Center or the app switcher, where Undo is still to come back to
        .onChange(of: scene) { if scene == .background { desk.finish(board) } }
        .onDisappear {
            desk.closed(); desk.seen(in: board.project); desk.finish(board)
            desk.read(opened, on: board)
        }
    }

    private func see(_ item: ForYouItem?) {
        guard let item else { return }
        switch item.ask {
        case let .look(look, decide): desk.opened(look: look.id, in: board.project); desk.shown([look.id] + (decide.map { [$0.id] } ?? []), board)
        case let .answer(q): opened[q.id] = q.last.on
        default: desk.shown([item.id], board)
        }
    }

    private func head(_ items: [ForYouItem], _ now: ForYouItem?) -> some View {
        HStack(spacing: 10) {
            Text("For you").font(.inter(18, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
            if items.count > 1, let i = items.firstIndex(where: { $0.id == now?.id }) { Text("\(i + 1) of \(items.count)").font(.inter(14)).monospacedDigit().foregroundStyle(Color.muted) }
            Spacer()
            Button { dismiss() } label: { Icon("x", 20).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close")
        }
        .padding(.leading, 20).padding(.trailing, 8).padding(.top, 16).padding(.bottom, 4)
    }
    private var empty: some View {
        VStack(spacing: 14) {
            Icon("st-done", 30).foregroundStyle(Color.good)
            Text(list.entries(in: board.project).isEmpty ? "Nothing waits for you." : "Nothing else waits for you.").font(.inter(17, .medium)).foregroundStyle(Color.ink)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: the box, and what became of the last press

    @ViewBuilder private func foot(_ item: ForYouItem?) -> some View {
        VStack(spacing: 10) {
            if let word = desk.line(in: board) { SaidLine(word: word) { desk.word = nil } }
            ForEach(list.said(from: board.project), id: \.project) { line in SaidLine(word: line) { list.hush(line.project) } }
            if let held = desk.held, held.project == board.project { line("“\(held.label)” goes in a moment", "Undo") { at = held.item; desk.undo() } }
            if !list.entries(in: board.project).isEmpty { line(Approvals.wait(list.places(in: board)), "Open") { session.nav.sheet = .approvals } }
            if let item, item.takesWords, let box = AnswerBox(item, desk, board) {
                Composer(draft: box.draft, prompt: box.prompt, busy: desk.asking != nil || box.waits, files: box.files, alone: box.alone, send: { words(item, box) }, typing: $typing).id(box.key)
            }
        }
        .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 10)
        .animation(.snappy(duration: 0.2), value: desk.held).animation(.snappy(duration: 0.2), value: desk.word).animation(.snappy(duration: 0.2), value: list.entries(in: board.project))
    }
    private func line(_ text: String, _ name: String, _ go: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Text(text).font(.inter(14)).foregroundStyle(Color.ink).lineLimit(2)
            Spacer(minLength: 0)
            Button(name, action: go).font(.inter(14, .semibold)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minWidth: 52, minHeight: 44).contentShape(.rect)
        }
        .padding(.leading, 14).padding(.trailing, 6).background(Color.elevated, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Color.line) }
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    // MARK: pressing

    private func press(_ choice: ForYouItem.Choice, _ item: ForYouItem) { hold(desk.press(for: choice, of: item, on: board), choice.label, item) }
    /// The box's own Send: the words are the answer.
    private func words(_ item: ForYouItem, _ box: AnswerBox) {
        if case let .answer(q) = item.ask {
            let words = box.draft.words, images = box.draft.images
            return send(.reply(to: q.id, text: words, images: images), item, "Your reply") { box.draft.sent(words, images) }
        }
        hold(desk.press(for: box.draft.words, in: box, of: item, on: board), "Your answer", item)
    }
    private func hold(_ press: Press?, _ label: String, _ item: ForYouItem) {
        typing = false
        guard let press else { return }
        Task { if let page = await desk.press(press, item: item.id, label: label, on: board) { openURL(page) } }
    }
    private func send(_ press: Press, _ item: ForYouItem, _ label: String) { send(press, item, label) {} }
    private func send(_ press: Press, _ item: ForYouItem, _ label: String, then: @escaping () -> Void) {
        typing = false
        Task { let r = await desk.now(press, item: item.id, label: label, on: board); if let page = r.page { openURL(page) } else if r.sent { then() } }
    }
}

/// Which draft the box writes, and what it asks for. None on a card that takes no words.
@MainActor struct AnswerBox {
    let id: String, draft: Draft, prompt: String
    var files = true, waits = false, alone = false
    var key: String { draft.project + id }
    init?(_ item: ForYouItem, _ desk: Desk, _ board: Board) {
        func at(_ id: String) -> Draft { desk.draft(id, in: board.project) }
        switch item.ask {
        case let .decide(d): id = d.id; draft = at(d.id); prompt = "Or answer in your own words"
        case let .look(l, d):
            let first = at(l.id)
            if let d, first.first != nil { id = d.id; draft = at(d.id); prompt = "Or answer in your own words" } else { id = l.id; draft = first; prompt = "Or say what you see" }
        case let .run(r):
            id = r.id; draft = at(r.id); files = r.auto != "permission"
            prompt = r.auto == "permission" ? "Notes, or deny in your own words" : "Or say what happened"
        case let .answer(q) where q.made == nil: id = item.id; draft = at(item.id); alone = true; waits = q.isWaiting; prompt = q.isWaiting ? "Waiting for \(q.answerer)…" : "Respond…"
        default: return nil
        }
    }
}

/// What became of the last press, with the page that finishes it when it needs the key.
struct SaidLine: View {
    let word: Desk.Word
    /// It went: nothing to mend, so no red edge.
    var good = false
    /// Opens what still has the words.
    var again: (() -> Void)?
    let close: () -> Void
    @Environment(Board.self) private var board
    @Environment(\.openURL) private var openURL
    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                Text(word.said(in: board.project)).font(.inter(14)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                if word.page != nil || again != nil {
                    VStack(alignment: .leading, spacing: 20) { // so that neither takes the other's taps
                        if let page = word.page { link("Open the board") { openURL(page) } }
                        if let again { link("Open New", again) }
                    }
                }
            }
            .padding(.vertical, 12)
            Spacer(minLength: 0)
            Button(action: close) { Icon("x", 16).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close this message")
        }
        .padding(.leading, 14).background(Color.elevated, in: .rect(cornerRadius: 10)).overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(good ? Color.lineStrong : word.page == nil ? .red : .amber) }
    }
    /// As tall as its line, and 44 to the touch.
    private func link(_ text: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Text(text).font(.inter(14, .semibold)).foregroundStyle(Color.link).frame(minWidth: 44, minHeight: 44, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain).padding(.vertical, -10)
    }
}

/// One item in full.
struct ItemCard: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let item: ForYouItem
    let press: (ForYouItem.Choice) -> Void
    let now: (Press, String) -> Void
    @State private var releasing = false
    /// A study's Refine box has the keyboard.
    @State private var writing: String?

    private var draft: Draft { session.nav.desk.draft(item.id, in: board.project) }
    private var busy: Bool { session.nav.desk.asking != nil }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 8) { Text(item.kind).font(.inter(12, .semibold)).foregroundStyle(Color.amber); Text(item.code).font(.inter(12)).foregroundStyle(Color.muted) }
                    Text(item.title).font(.inter(20, .medium)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                }
                switch item.ask {
                case let .decide(d): decide(d)
                case let .look(l, d): if let d, let first = draft.first { second(d, first) } else { look(l, d) }
                case let .prototype(l, idea): prototype(l, idea)
                case let .run(r): run(r)
                case let .release(cut, waits): release(cut, waits)
                case let .answer(q): answer(q)
                case let .alarm(r): alarm(r)
                }
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 20).frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
    }

    // MARK: decide

    @ViewBuilder private func decide(_ d: Decision) -> some View {
        let choices = ForYouItem.choices(d), shots = Shot.of(d.links)
        if d.title != nil { MarkdownText(d.q) }
        if !shots.isEmpty { Shots(shots: shots, item: d.id) }
        links(d.links, d.link)
        recommends(d.rec, choices)
        Lettered(choices: choices, off: !ready(d.id), words: written(d.id), press: press)
    }
    @ViewBuilder private func second(_ d: Decision, _ first: Press.Answered) -> some View {
        Button { draft.first = nil } label: { HStack(spacing: 8) { Icon("chevron-left", 16); Text("Back to the look") } }.buttonStyle(BrandButton(kind: .outline))
        Text("The look: “\(first.text)”. It goes with your answer to this.").font(.inter(14)).foregroundStyle(Color.muted)
        if let title = d.title { Text(title).font(.inter(17, .medium)).foregroundStyle(Color.ink) }
        decide(d)
    }

    // MARK: look

    @ViewBuilder private func look(_ l: Look, _ d: Decision?) -> some View {
        let choices = ForYouItem.choices(l), own = l.options?.isEmpty == false
        seen(l)
        recommends(l.rec, choices)
        if own {
            Lettered(choices: choices, off: !ready(l.id), words: written(l.id), press: press)
            if choices.contains(where: { $0.recommended && $0.sends == "Good" }) { Text("The recommended option answers Good.").font(.inter(13)).foregroundStyle(Color.muted) }
            // whatever its options are, a look can be sent back
            if !choices.contains(where: \.needsWords) {
                VStack(alignment: .leading, spacing: 8) { needsWork(l.id); if !written(l.id) || d != nil { workNote(l.id, d) } }
            }
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    Button("Good") { press(choices[0]) }.buttonStyle(BrandButton(wide: true)).disabled(!ready(l.id))
                    needsWork(l.id)
                }
                workNote(l.id, d)
            }
        }
        if d != nil { Text("Then the decision it shows. The two go together.").font(.inter(13)).foregroundStyle(Color.muted) }
    }
    private func needsWork(_ id: String) -> some View {
        Button("Needs work") { press(.needsWork) }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(!ready(id) || !written(id)).opacity(written(id) ? 1 : 0.45)
    }
    private func workNote(_ id: String, _ d: Decision?) -> some View {
        Text(!written(id) ? "Write what needs work first." : d == nil ? "Your words go with either." : "Needs work goes alone. The decision comes back with the next look.").font(.inter(13)).foregroundStyle(Color.muted)
    }
    /// `linked`: with its own link. A study's is its Open.
    @ViewBuilder private func seen(_ l: Look, linked: Bool = true) -> some View {
        let shots = Shot.of(l)
        if l.title != nil { MarkdownText(l.what) }
        if !shots.isEmpty { Shots(shots: shots, item: l.id) }
        if let none = l.noBefore, !none.isEmpty { Text("No before: \(none)").font(.inter(13)).foregroundStyle(Color.muted) }
        links(l.links, linked ? l.link : nil, study: l.study == true, target: Shot.path(l.target) == nil ? l.target : nil, reference: l.reference == true)
        if let at = l.verifiedAt { Text("Checked\(l.branch.map { " on \($0)" } ?? "") at \(at.prefix(7))").font(.inter(13)).foregroundStyle(Color.muted) }
    }
    /// A study's own answers, as in its chat: they go at once, and Change in the chat takes one back.
    @ViewBuilder private func prototype(_ l: Look, _ idea: Idea) -> some View {
        let row = board.state?.study(shownBy: l.id)?.row
        seen(l, linked: row.flatMap { board.link($0.url) } == nil)
        if let row {
            StudyAnswer(idea: idea, row: row, place: "foryou-" + l.id, writing: $writing, titled: false)
            if let dropping = session.nav.drop.stands(idea.id, in: board.state) { DropLine(id: idea.id, says: dropping, on: board, drop: session.nav.drop) { now($0, "Keep") } }
        } else { Button("Answer it on the board") { openURL(board.page(l.id)) }.buttonStyle(BrandButton(wide: true)) }
        Button("Open “\(idea.called)”") { session.nav.open(idea: idea.id) }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).multilineTextAlignment(.leading).frame(minHeight: 44, alignment: .leading).contentShape(.rect)
    }

    // MARK: run and alarm

    @ViewBuilder private func run(_ r: Run) -> some View {
        let choices = ForYouItem.choices(r), own = r.options?.isEmpty == false
        if r.title != nil { MarkdownText(r.what) }
        if let note = r.note { Text(note).font(.inter(14)).foregroundStyle(Color.muted) }
        links(r.links, nil)
        Commands(commands: r.commands, lead: r.auto == "permission" || own ? nil : "In a terminal, run \(r.commands.count > 1 ? "these in order" : "this"):")
        if own { Lettered(choices: choices, off: !ready(r.id), words: written(r.id), press: press) } else { Button(choices[0].label) { press(choices[0]) }.buttonStyle(BrandButton(wide: true)).disabled(!ready(r.id)) }
        if let verify = r.verify { Text("Done also runs \(Text(verify).font(.system(size: 13, design: .monospaced)))").font(.inter(13)).foregroundStyle(Color.muted) }
    }
    @ViewBuilder private func alarm(_ r: Run) -> some View {
        if r.title != nil { MarkdownText(r.what) }
        if let note = r.note { Text(note).font(.inter(14)).foregroundStyle(Color.muted) }
        Commands(commands: r.commands, lead: nil)
        AlarmActions(alarm: r, off: busy, act: now)
    }

    // MARK: release

    @ViewBuilder private func release(_ cut: Releases.Cut, _ waits: String) -> some View {
        Text(waits).font(.inter(15)).foregroundStyle(Color.ink)
        if let lines = cut.lines, !lines.isEmpty { MarkdownText(lines.map { "- " + $0.text }.joined(separator: "\n")) }
        Button("Release \(cut.version)") { releasing = true }.buttonStyle(BrandButton(wide: true)).disabled(busy)
            .confirmationDialog("Release \(cut.version) now?", isPresented: $releasing, titleVisibility: .visible) { Button("Release") { now(.release(version: cut.version, lines: (cut.lines ?? []).map(\.text)), "Release") } }
        if let planned = cut.planned { Button("Keep adding") { now(.keepAdding(version: planned), "Keep adding") }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(busy) }
    }

    // MARK: answer

    @ViewBuilder private func answer(_ q: Question) -> some View {
        ForEach(IdeaThread(q).lines) { line in
            // the first is the card's title already
            if case let .said(s) = line, s.id != q.id || !s.you { SaidView(said: s) }
        }
        AnswerActions(question: q, off: busy, act: now)
    }

    // MARK: parts

    private func ready(_ id: String) -> Bool { let d = session.nav.desk.draft(id, in: board.project); return !busy && d.isReady && d.words.utf16.count <= 4000 }
    private func written(_ id: String) -> Bool { !session.nav.desk.draft(id, in: board.project).words.isEmpty }
    @ViewBuilder private func recommends(_ rec: String?, _ choices: [ForYouItem.Choice]) -> some View {
        if let more = ForYouItem.more(rec, choices) { Text("PM recommends: \(more)").font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
    }
    @ViewBuilder private func links(_ links: [Link]?, _ one: String?, study: Bool = false, target: String? = nil, reference: Bool = false) -> some View {
        let all = (links ?? []) + (one.map { [Link(name: study ? "Open the study" : "Open it", url: $0)] } ?? []) + (target.map { [Link(name: reference ? "Reference" : "Target", url: $0)] } ?? [])
        let web = all.filter { Shot.path($0.url) == nil && $0.url.lowercased().hasPrefix("http") }
        if !web.isEmpty { VStack(alignment: .leading, spacing: 8) { Links(links: web) } }
    }
}

/// What an answer can become, in the sheet and on its card.
struct AnswerActions: View {
    let question: Question
    let off: Bool
    let act: (Press, String) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            let q = question, on = q.last.on
            if let made = q.made { Text("Made into \(made).").font(.inter(14)).foregroundStyle(Color.muted) }
            else if let text = q.last.answer?.text { OptionButtons(question: q, options: Options.read(text).options, canMake: true, idea: nil, off: off) { act($0, $1) }.id(on) }
            VStack(spacing: 10) {
                if q.made == nil, !q.isWaiting {
                    make(q.writing, "Save for later", .main) { act(.make(.idea, from: q.id, option: nil), "Save for later") }
                    HStack(spacing: 10) {
                        make(q.writingTask, "Make a task", .outline) { act(.make(.task, from: q.id, option: nil), "Make a task") }
                        make(q.writingStudy, "Make a study", .outline) { act(.make(.study, from: q.id, option: nil), "Make a study") }
                    }
                }
                HStack(spacing: 10) {
                    Button("Archive") { act(.mark(.archive, q.id), "Archive") }.buttonStyle(BrandButton(kind: .quiet, wide: true)).disabled(off)
                    Button("Dismiss") { act(.mark(.putAway, q.id), "Dismiss") }.buttonStyle(BrandButton(kind: .quiet, wide: true)).disabled(off)
                }
            }
        }
    }
    private func make(_ writing: String?, _ name: String, _ kind: BrandButton.Kind, _ go: @escaping () -> Void) -> some View {
        Button(writing == nil ? name : "Writing…", action: go).buttonStyle(BrandButton(kind: kind, wide: true)).disabled(writing != nil || off)
    }
}

/// What an alarm can be told, in the sheet and on its card: to go, or to stop alerting for a while and stay.
struct AlarmActions: View {
    @Environment(Board.self) private var board
    let alarm: Run
    let off: Bool
    let act: (Press, String) -> Void
    @State private var busy = false
    @State private var refused = ""
    var body: some View {
        let key = Silence.key(alarm), can = Silence.can(alarm, on: board.state), until = can ? board.state?.silences?[key] : nil
        if can || alarm.dismiss != false {
            VStack(alignment: .leading, spacing: 10) {
                if let until { Text("Alerts silenced until \(Silence.word(until, now: board.now))").font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
                HStack(spacing: 10) {
                    if until != nil { Button(Silence.off.label) { go(key, .off) }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(off || busy) }
                    else if can {
                        Menu { ForEach(Silence.choices, id: \.self) { how in Button(how.label) { go(key, how) } } } label: { HStack(spacing: 6) { Text("Silence"); Icon("chevron-down", 16) } }
                            .menuStyle(.button).menuOrder(.fixed).buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(off || busy).accessibilityLabel("Silence").accessibilityHint("Its alerts stop for a while. The alarm stays.")
                    }
                    if alarm.dismiss != false { Button("Dismiss") { act(.mark(.dismiss, alarm.id), "Dismiss") }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(off) }
                }
                if !refused.isEmpty { Text("Can’t silence: \(refused)").font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
            }
        }
    }
    private func go(_ key: String, _ how: Silence) {
        busy = true; refused = ""
        Task {
            do {
                try await board.silence(key, how)
                AccessibilityNotification.Announcement(board.state?.silences?[key].map { "Alerts silenced until \(Silence.word($0, now: board.now))" } ?? "Alerts come again").post()
            } catch { refused = Desk.why(error); AccessibilityNotification.Announcement("Can’t silence: \(refused)").post() }
            busy = false
        }
    }
}

/// Options in rows, each with its letter; the recommended one says so.
struct Lettered: View {
    let choices: [ForYouItem.Choice]
    let off: Bool
    /// Something is written: an option that is only "Needs work" waits for it.
    let words: Bool
    let press: (ForYouItem.Choice) -> Void
    var body: some View {
        VStack(spacing: 8) {
            ForEach(Array(choices.enumerated()), id: \.offset) { i, choice in
                let wait = choice.needsWords && !words
                Button { press(choice) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(Options.letter(i)).font(.inter(13, .semibold)).foregroundStyle(choice.recommended ? Color.onMain : .muted).frame(width: 24, height: 24).background(choice.recommended ? Color.main : .component, in: .rect(cornerRadius: 6))
                        VStack(alignment: .leading, spacing: 4) {
                            Text(MarkdownText.inline(choice.label, 16, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                            if choice.recommended { Text("Recommended").font(.inter(12, .medium)).foregroundStyle(Color.muted) }
                            if wait { Text("Write what needs work first.").font(.inter(12)).foregroundStyle(Color.muted) }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 12).frame(minHeight: 52).contentShape(.rect)
                    .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(choice.recommended ? Color.ink : .lineStrong) }
                }
                .buttonStyle(.plain).disabled(off || wait).opacity(off || wait ? 0.5 : 1)
            }
        }
    }
}

/// Commands to run on the computer, to read or to copy.
struct Commands: View {
    let commands: [String]
    let lead: String?
    @State private var copied: Int?
    var body: some View {
        if !commands.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if let lead { Text(lead).font(.inter(14)).foregroundStyle(Color.muted) }
                ForEach(Array(commands.enumerated()), id: \.offset) { i, command in
                    HStack(alignment: .top, spacing: 8) {
                        Text((commands.count > 1 ? "\(i + 1)  " : "") + command).font(.system(size: 13, design: .monospaced)).foregroundStyle(Color.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true).padding(.vertical, 13)
                        Spacer(minLength: 0)
                        copy(command, i, "Copy")
                    }
                    .padding(.leading, 12).background(Color.component, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
                }
                if commands.count > 1 {
                    Button(copied == -1 ? "Copied" : "Copy all") { put(commands.joined(separator: "\n"), -1) }.buttonStyle(BrandButton(kind: .outline))
                }
            }
        }
    }
    private func copy(_ text: String, _ i: Int, _ name: String) -> some View {
        Button { put(text, i) } label: { Icon(copied == i ? "check" : "copy", 17).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel(copied == i ? "Copied" : name)
    }
    private func put(_ text: String, _ i: Int) {
        UIPasteboard.general.string = text; copied = i
        Task { try? await Task.sleep(for: .seconds(2)); if copied == i { copied = nil } }
    }
}
