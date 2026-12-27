import SwiftUI

/// The answers on their way to a study or a build guide, and why the last one didn't go. They outlive the row that was
/// pressed: the same study is in the chat's list, in the thread and in For you, and one press is enough for all three.
@Observable @MainActor
final class StudyDesk {
    private(set) var sending: Set<String> = []
    /// Why, and what its row said then: once the row says something else, the board has it, or it is about what is no more.
    private var refused: [String: (words: String, stood: String)] = [:]
    /// The study whose Refine box is to open with its page: Refine was pressed on its card of For you.
    var refine: String?
    static func key(_ idea: String, _ what: String, in project: String) -> String { "\(project)\n\(idea)#\(what)" }

    func refusal(at key: String, _ stands: String) -> String? { refused[key].flatMap { $0.stood == stands ? $0.words : nil } }
    /// Its row says something else now: should it say this again later, that is another time.
    func moved(_ key: String) { refused[key] = nil }

    /// True once the board has taken it. `stands` is what its row says as it is pressed. `page` is where one that needs a key is finished.
    func press(_ press: Press, at key: String, _ stands: String, idea: String, on board: Board, page: (URL) -> Void) async -> Bool {
        guard !sending.contains(key) else { return false }
        sending.insert(key); refused[key] = nil
        defer { sending.remove(key) }
        let why: String
        do {
            switch try await board.press(press, item: idea) {
            case .done: return true
            case .unsigned: why = "That wasn’t signed, so nothing was sent."
            case let .key(url): why = "This needs your key. Finish it on the board’s page in Safari."; page(url)
            }
        } catch { why = if case .stop = press { Self.stopWhy(error) } else { Self.why(error) } }
        refused[key] = (why, stands)
        AccessibilityNotification.Announcement(why).post()
        return false
    }
    /// The board's words, and that nothing came of the press.
    static func why(_ error: Error) -> String {
        switch error as? BoardError {
        case let .refused(words) where !words.isEmpty: words.replacing(/[.\s]+$/, with: "") + ". Nothing changed."
        case .noAnswer: "The board didn’t answer, so it may have this already. Look before you press it again."
        case .offline: "This phone is offline. Nothing changed: try again."
        default: "The board didn’t take it. Nothing changed: try again."
        }
    }
    private static func stopWhy(_ error: Error) -> String { if case let .refused(words) = error as? BoardError, !words.isEmpty { words } else { "The board didn’t take it. Try again." } }
}

/// A Refine's box: what to change, in words, with pictures where the board takes them. `writing` says which box has the
/// keyboard, as another can take it before this one lets go.
private struct RefineBox: View {
    let draft: Draft, place: String, most: Int, files: Bool, busy: Bool
    @Binding var writing: String?
    let send: () -> Void
    @FocusState private var typing: Bool
    var body: some View {
        Composer(draft: draft, prompt: "What to change", most: most, busy: busy, files: files, send: send, typing: $typing)
            .onChange(of: typing) { if typing { writing = place } else if writing == place { writing = nil } }
            .onAppear { if !Launch.on("still") { typing = true } }
            .onDisappear { if writing == place { writing = nil } }
    }
}
private struct Refused: View {
    let words: String?
    var body: some View { if let words { Text(words).font(.inter(13)).foregroundStyle(Color.red).fixedSize(horizontal: false, vertical: true) } }
}
/// A page to open, at the end of its row's name.
private struct Opens: View {
    let name: String, icon: String?, about: String, go: () -> Void
    var body: some View {
        Button(action: go) { HStack(spacing: 5) { Text(name); if let icon { Icon(icon, 14) } }.font(.inter(14, .medium)).foregroundStyle(Color.link).frame(minWidth: 44, minHeight: 44, alignment: .trailing).contentShape(.rect) }
            .buttonStyle(.plain).padding(.vertical, -12).accessibilityLabel("\(name): \(about)")
    }
}

/// One study with its answers: a row of the chat's list, where it was asked in the thread, or a card of For you.
struct StudyAnswer: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let idea: Idea, row: StudyRow
    /// Where this one is: the same study can be in two places at once.
    let place: String
    @Binding var writing: String?
    /// Its name and its link are said where it is already.
    var titled = true
    /// The board has taken the answer.
    var answered: () -> Void = {}
    @State private var refining = false

    private var nav: Nav { session.nav }
    private var key: String { StudyDesk.key(idea.id, row.name, in: board.project) }

    var body: some View {
        let draft = nav.desk.draft("\(idea.id)#refine-\(row.name)", in: board.project), can = Set(row.buttons), box = refining && can.contains(.refine)
        let busy = nav.answers.sending.contains(key) || nav.drop.stands(idea.id, in: board.state) != nil, ready = !busy && (!box || (draft.isReady && draft.words.utf16.count <= 2000))
        VStack(alignment: .leading, spacing: 8) {
            if titled {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(row.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    if can.contains(.open), let url = board.link(row.url) { Opens(name: "Open", icon: "external-link", about: row.title) { openURL(url) } }
                }
            }
            if !row.stands.isEmpty || !row.because.isEmpty || !row.lines.isEmpty || (titled && isFar) {
                VStack(alignment: .leading, spacing: 3) {
                    if !row.stands.isEmpty { Text(row.stands).font(.inter(14, .medium)).foregroundStyle(Color.ink) }
                    if !row.because.isEmpty { quiet(row.because, 14) }
                    ForEach(row.lines, id: \.self) { quiet($0) }
                    if titled, isFar { quiet("Its page opens on your computer only") }
                }
            }
            if titled ? !can.isDisjoint(with: [.approve, .refine, .proceed, .change, .discard]) : !can.isEmpty {
                Wrapping() {
                    if !titled, can.contains(.open), let url = board.link(row.url) { act(.open, .outline, false) { openURL(url) } }
                    if can.contains(.approve) { act(.approve, row.look == nil ? .outline : .main, !ready) { give(.approve, box ? draft : nil) } }
                    if can.contains(.refine) { act(.refine, .outline, busy) { refining.toggle() } }
                    if can.contains(.proceed) { act(.proceed, .outline, !ready) { give(.proceed, box ? draft : nil) } }
                    if can.contains(.change) { act(.change, .outline, busy) { Task { _ = await nav.answers.press(.change(idea.id), at: key, row.state, idea: idea.id, on: board) { openURL($0) } } } }
                    if can.contains(.discard) { act(.discard, .outline, busy) { refining = false; Task { await nav.drop.ask(idea.id, study: row.name, on: board) } } }
                }
            }
            Refused(words: nav.answers.refusal(at: key, row.state)) // over the box: under it, the keyboard is on it
            if box { RefineBox(draft: draft, place: place, most: 2000, files: true, busy: busy, writing: $writing) { give(.refine, draft) } }
        }
        .accessibilityElement(children: .contain).accessibilityLabel(row.title)
        .onChange(of: row.state) { nav.answers.moved(key) }
        .onAppear { if (Launch.text("refine") == row.name && place.hasPrefix("list-") == (Launch.text("list") == "open")) || nav.answers.refine == row.name { refining = true; nav.answers.refine = nil } }
    }
    /// It has a page, and not one a phone can reach.
    private var isFar: Bool { row.url != nil && board.link(row.url) == nil }
    private func quiet(_ s: String, _ size: CGFloat = 13) -> some View { Text(s).font(.inter(size)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
    private func act(_ b: StudyRow.Button, _ kind: BrandButton.Kind, _ off: Bool, _ go: @escaping () -> Void) -> some View {
        Button(b.name, action: go).buttonStyle(BrandButton(kind: kind)).disabled(off).opacity(off ? 0.5 : 1).accessibilityHint(row.title)
    }
    /// The words in an open box go with any of them. A shut one keeps its own.
    private func give(_ how: Press.Verdict, _ noted: Draft?) {
        let words = noted?.words ?? "", images = noted?.images ?? []
        Task {
            guard await nav.answers.press(.verdict(idea: idea.id, on: row.shown, how, text: words, images: images), at: key, row.state, idea: idea.id, on: board, page: { openURL($0) }) else { return }
            noted?.sent(words, images); refining = false
            answered()
        }
    }
}

/// A build guide: in the answer it is in, with its words, or as a row of the list, where they are a press away.
struct GuideAnswer: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let idea: Idea, chat: String, row: GuideRow
    let place: String
    @Binding var writing: String?
    /// To its words in the chat, from the list.
    var read: (() -> Void)?
    @State private var refining = false
    @State private var asking = false

    private var nav: Nav { session.nav }
    private var key: String { StudyDesk.key(idea.id, "guide-" + row.on, in: board.project) }

    var body: some View {
        let draft = nav.desk.draft("\(idea.id)#refine-guide", in: board.project), busy = nav.answers.sending.contains(key), can = Set(row.buttons)
        VStack(alignment: .leading, spacing: 10) {
            if read != nil || row.text.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Build guide").font(.inter(12, .medium)).foregroundStyle(Color.muted)
                        Text(row.guide.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    if can.contains(.read), let read { Opens(name: "Read", icon: nil, about: row.guide.title, go: read) }
                }
            } else { MarkdownText(row.text) }
            if !row.stands.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(row.stands).font(.inter(14, .medium)).foregroundStyle(Color.ink)
                    if let build = row.build { Text(build).font(.inter(14)).monospacedDigit().foregroundStyle(Color.muted) }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            if !row.cards.isEmpty { VStack(alignment: .leading, spacing: 0) { ForEach(Array(row.cards.enumerated()), id: \.offset) { n, card in if n > 0 { Color.line.frame(height: 1) }; line(card) } } }
            if can.contains(.queue) || can.contains(.refine) || can.contains(.discard) {
                Wrapping() {
                    if can.contains(.queue) { act(.queue, .main, busy) { send(.queue) } }
                    if can.contains(.refine) { act(.refine, .outline, busy) { refining.toggle() } }
                    if can.contains(.discard) { act(.discard, .outline, busy) { asking = true } }
                }
            }
            if row.elsewhere { Button("Answer it on the board") { openURL(board.page(idea.id)) }.font(.inter(14, .medium)).foregroundStyle(Color.link).buttonStyle(.plain).frame(minHeight: 44, alignment: .leading).contentShape(.rect) }
            Refused(words: nav.answers.refusal(at: key, row.state))
            if refining, can.contains(.refine) {
                RefineBox(draft: draft, place: place, most: 2000 - row.refine("").utf16.count, files: false, busy: busy, writing: $writing) {
                    let words = draft.words
                    Task { if await nav.answers.press(.reply(to: chat, text: row.refine(words), images: []), at: key, row.state, idea: idea.id, on: board, page: { openURL($0) }) { draft.sent(words, []); refining = false } }
                }
            }
        }
        .accessibilityElement(children: .contain).accessibilityLabel(row.guide.title)
        .onChange(of: row.state) { nav.answers.moved(key) }
        .alert("Discard this build guide?", isPresented: $asking) {
            Button("Discard", role: .destructive) { send(.discard) }
            Button("Keep", role: .cancel) {}
        } message: { Text("“\(row.guide.title)”") }
        .onAppear { if Launch.text("refine") == "guide", read == nil { refining = true } }
    }
    private func act(_ b: GuideRow.Button, _ kind: BrandButton.Kind, _ off: Bool, _ go: @escaping () -> Void) -> some View {
        Button(b.name, action: go).buttonStyle(BrandButton(kind: kind)).disabled(off).opacity(off ? 0.5 : 1).accessibilityHint(row.guide.title)
    }
    private func send(_ what: Press.Guide) {
        guard let digest = row.guide.digest else { return }
        Task { _ = await nav.answers.press(.guide(what, idea: idea.id, on: row.on, digest: digest), at: key, row.state, idea: idea.id, on: board) { openURL($0) } }
    }
    private func line(_ card: Idea.Item) -> some View {
        let there = board.state.flatMap { CardInfo(card.card, in: $0, now: board.now) } != nil
        return Button { nav.openCard(card.card) } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.text).font(.inter(14)).foregroundStyle(Color.ink)
                    if let line = card.line { Text(line).font(.inter(13)).foregroundStyle(Color.muted) }
                }
                .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if there { Icon("chevron-right", 14).foregroundStyle(Color.muted) }
            }
            .padding(.vertical, 6).frame(minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).disabled(!there)
    }
}

/// What an idea has to answer, in one list: how many there are and how many wait, and each with its buttons once it is open.
struct AnswerListView: View {
    let idea: Idea, chat: String?, list: AnswerList
    @Binding var open: Bool
    @Binding var writing: String?
    /// About the most of the page it takes when it is open; it scrolls in itself past that, and not for the sake of a last few points. None: it is part of what scrolls.
    var most: CGFloat?
    var read: (String) -> Void = { _ in }
    @State private var tall: CGFloat = 0
    @State private var at = ScrollPosition()
    @State private var room: CGFloat = 0
    /// Where each row ends in the list, and the ones that end below what shows of it.
    @State private var ends: [String: CGFloat] = [:]
    @State private var under: Set<String> = []
    @State private var moved = false
    /// It is scrolled past its own end.
    @State private var past = false
    private var hidden: Bool { !moved && writing.map { past || under.contains($0) } == true }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 8) {
                    Text(list.has).font(.inter(14, .medium)).foregroundStyle(Color.ink)
                    if list.waits > 0 { Text("\(list.waits) to answer").font(.inter(14)).monospacedDigit().foregroundStyle(Color.amber) }
                    Spacer(minLength: 0)
                    Icon("chevron-down", 16).foregroundStyle(Color.muted).rotationEffect(.degrees(open ? 180 : 0))
                }
                .padding(.horizontal, 16).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityValue(open ? "Open" : "Shut").accessibilityHint("What there is to answer on this idea")
            if open {
                if let most {
                    ScrollView { rows.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tall = $0 }.coordinateSpace(.named("answers")) }
                        .scrollPosition($at)
                        .frame(height: tall == 0 || tall > most + (writing == nil ? 60 : 0) ? most : tall).scrollDismissesKeyboard(.interactively)
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
                        .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > max(0, $0.contentSize.height - $0.containerSize.height) + 1 } action: { past = $1 }
                        // An open box stays whole over the keyboard. iOS scrolls its caret alone into view, when it likes and at times past the
                        // list's end. So it is put right for as long as it is not, until the reader moves the list. A point off every
                        // other time: SwiftUI drops a scroll to where it last sent the list, though iOS has moved it since.
                        .task(id: hidden) {
                            for n in 0..<40 where hidden && !Task.isCancelled {
                                if let writing, let end = ends[writing] { at.scrollTo(y: max(0, end - room - CGFloat(n % 2))) }
                                try? await Task.sleep(for: .milliseconds(50))
                            }
                        }
                        .onScrollPhaseChange { _, now in if now == .interacting { moved = true } }
                        .onChange(of: writing) { moved = false }.onChange(of: tall) { moved = false }
                } else { rows }
            }
            Color.line.frame(height: 1)
        }
        .background(Color.canvas)
    }
    private var rows: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let chat, let guide = list.guide { row("list-guide") { GuideAnswer(idea: idea, chat: chat, row: guide, place: "list-guide", writing: $writing) { read(guide.on + "-answer") } } }
            ForEach(list.studies) { s in row("list-" + s.name) { StudyAnswer(idea: idea, row: s, place: "list-" + s.name, writing: $writing) } }
        }
    }
    private func row(_ id: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(spacing: 0) { Color.line.frame(height: 1); content().padding(.horizontal, 16).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading) }
            .onGeometryChange(for: Bool.self) { row in row.bounds(of: .scrollView).map { row.size.height - $0.maxY > 1 } ?? false } action: { if $0 { under.insert(id) } else { under.remove(id) } }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named("answers")).maxY } action: { ends[id] = $0 }
    }
}

/// What is being made in a chat, over its reply box: in view wherever the chat is scrolled.
struct MakingRows: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let idea: String, work: [Question.Making]
    var body: some View {
        BrandCard(padding: 0) {
            VStack(spacing: 0) { ForEach(Array(work.enumerated()), id: \.element.id) { n, run in if n > 0 { Color.line.frame(height: 1) }; row(run) } }
        }
    }
    private func row(_ run: Question.Making) -> some View {
        let key = StudyDesk.key(idea, "run-" + run.id, in: board.project), answers = session.nav.answers, off = answers.sending.contains(key)
        return HStack(spacing: 12) {
            StatusRing(state: run.state == "running" ? .working : .idle, size: 16)
            VStack(alignment: .leading, spacing: 2) {
                TimelineView(.periodic(from: .now, by: 30)) { _ in // it gets old with no new state coming
                    let since = run.state == "running" ? run.startedAt.map { Self.since($0, now: board.now) } ?? "" : ""
                    let stands = Text(run.stands).font(.inter(14, .medium)).foregroundStyle(Color.ink), age = Text(since).font(.inter(13)).monospacedDigit().foregroundStyle(Color.muted)
                    if since.isEmpty { stands } else { ViewThatFits(in: .horizontal) { HStack(alignment: .firstTextBaseline, spacing: 8) { stands; age }.lineLimit(1); VStack(alignment: .leading, spacing: 2) { stands; age } } }
                }
                Text(run.title).font(.inter(14)).foregroundStyle(Color.muted)
                if let waits = run.waits { Text(waits).font(.inter(13)).foregroundStyle(Color.muted) }
                Refused(words: answers.refusal(at: key, run.stands))
            }
            .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button("Stop") { Task { _ = await answers.press(.stop(run.id), at: key, run.stands, idea: idea, on: board) { openURL($0) } } }.buttonStyle(BrandButton(kind: .outline)).disabled(off).opacity(off ? 0.5 : 1).accessibilityLabel("Stop: \(run.title)")
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
    }
    static func since(_ at: String, now: Date) -> String { let ago = When.ago(at, now: now); return ago == "Now" ? "started just now" : ago.isEmpty ? "" : "started \(ago) ago" }
}

extension Board {
    /// A page the board links to, as this phone can open it: one of the board's own is at the board's address, and one on
    /// the computer alone has none.
    func link(_ url: String?) -> URL? {
        guard let url, !url.isEmpty else { return nil }
        if url.hasPrefix("/"), !url.hasPrefix("//") { return URL(string: url, relativeTo: page(nil))?.absoluteURL }
        return Links.web(url)
    }
}
