import SwiftUI

/// For you, fanned out over the page: a card for each thing that waits, to answer where it lies. A tap on the front one
/// opens it in full (`ForYouStack`, in its sheet). The web board's stack at phone width (board/src/stack/CardStack.tsx).
struct ForYouCards: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scene
    @Environment(\.accessibilityReduceMotion) private var still
    /// The cards are out. They come from the button and go back to it.
    @State private var out = false
    @State private var front: String?
    /// Where the front card stood, so that the one after it is next.
    @State private var place = 0
    /// The card swiped off the front, on its way to the back; or coming up from below, on a swipe back.
    @State private var away: String?
    @State private var drag: CGFloat = 0
    /// A finger is on the cards. iOS can take a swipe away without ending it, and this goes back by itself.
    @GestureState private var pulling = false
    /// How tall the front card's words and buttons are, and the line about the last press.
    @State private var need: CGFloat = 0
    @State private var said: CGFloat = 0
    @AccessibilityFocusState private var heard: String?

    private static let behind = 4
    private var desk: Desk { session.nav.desk }
    private var nav: Nav { session.nav }

    var body: some View {
        let items = desk.cards(board), word = desk.line(in: board), unsent = desk.approvals.said(from: board.project), approvals = !desk.approvals.entries(in: board.project).isEmpty
        // the safe area is read outside: inside a view that ignores it, it is 0
        GeometryReader { safe in GeometryReader { g in
            let bar = nav.button ?? CGRect(x: 16, y: g.size.height - 12 - 48 - 53 - max(4, min(safe.safeAreaInsets.bottom, 40) - 12.5), width: 142, height: 48)
            let width = g.size.width - 32, room = bar.minY - 12 - safe.safeAreaInsets.top - 8 - (word == nil && unsent.isEmpty ? 0 : said + 12), backs = CGFloat(min(Self.behind, max(0, items.count - 1)))
            // the cards behind show less of themselves before the front one has to scroll
            let lift = backs == 0 ? 0 : min(36, max(12, (room - need) / backs)), most = room - lift * backs
            let height = max(0, min(most, max(g.size.height * 0.46, need)))
            ZStack(alignment: .topLeading) {
                Color.black.opacity(out ? 0.72 : 0).contentShape(.rect).onTapGesture { close() }.accessibilityHidden(true)
                VStack(spacing: 12) {
                    Spacer(minLength: 0)
                    deck(items, height, lift, fits: need <= most).frame(width: width, height: height)
                        .scaleEffect(out || still ? 1 : 0.88, anchor: UnitPoint(x: 24 / max(width, 1), y: 1 + 36 / max(height, 1))).offset(y: out || still ? 0 : 8)
                    if word != nil || !unsent.isEmpty {
                        VStack(spacing: 8) {
                            ForEach(unsent, id: \.project) { line in SaidLine(word: line) { desk.approvals.hush(line.project) } }
                            if let word { SaidLine(word: word) { desk.word = nil } }
                        }
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { said = $0 }.transition(.opacity)
                    }
                }
                .frame(width: width).padding(.leading, 16).padding(.bottom, g.size.height - bar.minY + 12)
                .compositingGroup().opacity(out ? 1 : 0)
                ForYouButton(count: desk.count(board), open: out || still ? width - (approvals ? 60 : 0) : bar.width, out: out) { close() }
                    .opacity(out || !still && desk.count(board) > 0 ? 1 : 0).offset(x: 16, y: bar.minY)
                if approvals { // gone at once when they start back: New stands there again
                    ApprovalsButton().opacity(out ? 1 : 0).animation(out ? move : nil, value: out).offset(x: 16 + width - 48, y: bar.minY).transition(.opacity)
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: .topLeading)
            .animation(move, value: items.map(\.id)).animation(move, value: desk.held).animation(move, value: word).animation(move, value: unsent).animation(move, value: approvals).animation(move, value: need)
        }
        .ignoresSafeArea() }
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal).accessibilityAction(.escape) { close() }
        .confirmsDrop(nav.drop, on: board, here: nav.stack && nav.sheet == nil) // a study's Discard
        .onAppear { if Launch.text("play").isEmpty { fan() } }
        .onDisappear { nav.fanned = false; desk.finish(board) }
        .onChange(of: out) { nav.fanned = out }
        .onChange(of: board.project) { was, _ in desk.seen(in: was); nav.stack = false }
        .onChange(of: pulling) { if !pulling, drag != 0 { withAnimation(move) { drag = 0 } } }
        .onChange(of: front) { if let i = items.firstIndex(where: { $0.id == front }) { place = i }; hear() }
        // the front one was answered, here or on the web: the next comes forward
        .onChange(of: items.map(\.id), initial: true) { _, ids in
            if let i = ids.firstIndex(where: { $0 == front }) { place = i }
            if let held = desk.held, !ids.contains(held.item) { Task { await desk.sendNow(board) } } // answered elsewhere: it is dropped, and said so
            if front.map({ !ids.contains($0) }) ?? true { withAnimation(move) { front = ids.isEmpty ? nil : ids[place % ids.count] } }
        }
        .onChange(of: scene) { if scene == .background { desk.finish(board) } }
        .onChange(of: nav.sheet) { was, now in if was == .approvals, now == nil { hear() }; if was == .foryou, now == nil { if let word = desk.word, word.page == nil, word.project == board.project { desk.word = nil }; hear() } }
        .onChange(of: desk.isDone(board) && nav.sheet == nil, initial: true) { _, done in if done { close() } }
        #if DEBUG
        .task { await play() }
        #endif
    }
    private var move: Animation? { still ? nil : .spring(duration: 0.38, bounce: 0.12) }

    private func fan() { withAnimation(still ? .easeOut(duration: 0.15) : move) { out = true }; hear() }
    /// Back into the button. What is held goes now.
    private func close() {
        guard out else { return }
        desk.seen(in: board.project)
        desk.finish(board)
        withAnimation(.easeOut(duration: still ? 0.15 : 0.22), completionCriteria: .logicallyComplete) { out = false } completion: { nav.stack = false }
    }

    // MARK: the cards

    private func deck(_ items: [ForYouItem], _ height: CGFloat, _ lift: CGFloat, fits: Bool) -> some View {
        let n = items.count, first = items.firstIndex { $0.id == front } ?? 0
        return ZStack {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                let depth = (i - first + n) % n, gone = away == item.id, d = gone ? 0 : CGFloat(min(depth, Self.behind))
                ForYouCard(item: item, front: depth == 0 || gone, fits: fits, held: held(item), off: desk.asking != nil, need: $need, press: { press($0, item) }, act: { hold($0, $1, item) }, undo: desk.undo, open: { open(item) })
                    .onTapGesture { depth == 0 ? open(item) : bring(item.id) }
                    .colorMultiply(Color(white: 1 - 0.12 * d * (out ? 1 : 0))) // not .brightness: it adds, and a dark card would go black
                    .scaleEffect(1 - 0.05 * d, anchor: .top)
                    .offset(y: (out || still ? -lift * d : 0) + (depth == 0 ? drag : 0) + (gone ? height * 0.36 : 0))
                    .opacity(gone || depth > Self.behind ? 0 : 1)
                    .zIndex(gone ? 1000 : Double(n - depth))
                    .accessibilityHidden(depth > 0).accessibilityFocused($heard, equals: item.id)
                    .transition(still ? .opacity : .offset(y: height * 0.36).combined(with: .opacity))
            }
        }
        .highPriorityGesture(swipe(items, height), isEnabled: fits) // over the buttons: a swipe never presses one
        .accessibilityElement(children: .contain)
        .accessibilityScrollAction { edge in if edge == .top || edge == .leading { turn(items, -1) } else { turn(items, 1) } }
        .background { Color.clear.accessibilityElement().accessibilityChildren { rest(items, first) }.accessibilitySortPriority(-1) }
    }
    /// The cards behind, for VoiceOver: each says what it is after the front one's buttons, and comes forward when pressed.
    private func rest(_ items: [ForYouItem], _ first: Int) -> some View {
        VStack { ForEach(items[first...].dropFirst() + items[..<first]) { item in Button("\(item.kind), \(item.code). \(item.title)") { bring(item.id) } } }
    }
    private func hear() { let id = front; Task { try? await Task.sleep(for: .milliseconds(450)); if nav.sheet == nil { heard = id } } }

    /// Down is the next one and up the one before, round and round.
    private func swipe(_ items: [ForYouItem], _ height: CGFloat) -> some Gesture {
        DragGesture(minimumDistance: 8)
            .updating($pulling) { _, on, _ in on = true }
            .onChanged { drag = items.count < 2 || $0.translation.height < 0 ? $0.translation.height * 0.3 : $0.translation.height }
            .onEnded { end in
                let y = end.translation.height
                if items.count > 1, abs(y) > min(64, height * 0.22) || abs(end.velocity.height) > 500 && abs(y) > 8 { turn(items, y > 0 ? 1 : -1) } else { withAnimation(move) { drag = 0 } }
            }
    }
    private func turn(_ items: [ForYouItem], _ by: Int) {
        guard items.count > 1, away == nil else { return withAnimation(move) { drag = 0 } }
        let i = items.firstIndex { $0.id == front } ?? 0, to = items[(i + by + items.count) % items.count].id
        guard !still else { drag = 0; front = to; return }
        if by > 0 {
            withAnimation(.easeIn(duration: 0.16), completionCriteria: .logicallyComplete) { away = front } completion: { withAnimation(move) { away = nil } }
            withAnimation(move) { front = to; drag = 0 }
        } else {
            away = to
            Task { try? await Task.sleep(for: .milliseconds(20)); withAnimation(move) { front = to; drag = 0; away = nil } }
        }
    }
    private func bring(_ id: String) { withAnimation(move) { front = id } }

    // MARK: pressing

    private func held(_ item: ForYouItem) -> Desk.Held? { desk.held.flatMap { $0.item == item.id && $0.project == board.project ? $0 : nil } }
    private func press(_ choice: ForYouItem.Choice, _ item: ForYouItem) {
        guard let press = desk.press(onCard: choice, of: item, on: board) else { return open(item) }
        hold(press, choice.label, item)
    }
    /// Held for its five seconds, then sent, as from the sheet. Words half written for the item are the sheet's to send.
    private func hold(_ press: Press, _ label: String, _ item: ForYouItem) {
        guard out, drag == 0 else { return }
        guard desk.draft(item.id, in: board.project).isEmpty else { return open(item) }
        Task {
            if let page = await desk.press(press, item: item.id, label: label, on: board) { return openURL(page) }
            if held(item) != nil { AccessibilityNotification.Announcement("“\(label)” goes in 5 seconds. Undo is on the card.").post() }
        }
    }
    /// A press that waits on this card isn't sent: it is answered in full. One on another card goes now.
    private func open(_ item: ForYouItem) {
        guard out, drag == 0 else { return }
        if !desk.open(item.id, on: board) { desk.finish(board) }
        nav.show(item: item.id)
    }
}

/// One card: what it is, its line, and the answers its sheet offers.
private struct ForYouCard: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.openURL) private var openURL
    let item: ForYouItem
    let front: Bool
    /// Everything on it shows at once. Else it scrolls, and the cards behind are a tap away.
    let fits: Bool
    let held: Desk.Held?
    let off: Bool
    @Binding var need: CGFloat
    let press: (ForYouItem.Choice) -> Void
    let act: (Press, String) -> Void
    let undo: () -> Void
    let open: () -> Void
    @State private var words: CGFloat = 0
    @State private var hint: CGFloat = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    head
                    if let held { waits(held) } else { answers }
                    if case let .look(_, decide?) = item.ask { pinned(decide) }
                }
                .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 12).frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { words = $0; measure() }
            }
            .scrollDisabled(fits).scrollBounceBehavior(.basedOnSize)
            Text("Tap the card for more").font(.inter(13)).foregroundStyle(Color.faint).padding(.horizontal, 20).padding(.top, 4).padding(.bottom, 16)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { hint = $0; measure() }.accessibilityHidden(true)
        }
        .opacity(front ? 1 : 0).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.card, in: .rect(cornerRadius: 12)).overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.line) }
        .clipShape(.rect(cornerRadius: 12)).shadow(color: .black.opacity(0.25), radius: 12, y: 4).contentShape(.rect)
        .onChange(of: front) { measure() }
        .accessibilityElement(children: .contain)
    }
    private func measure() { if front, words > 0, hint > 0 { need = (words + hint).rounded(.up) } }

    private var head: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) { Text(item.kind).font(.inter(12, .semibold)).foregroundStyle(Color.amber); Text(item.code).font(.inter(12)).foregroundStyle(Color.muted) }
            Text(item.title).font(.inter(18, .medium)).foregroundStyle(Color.ink).lineSpacing(2).lineLimit(4).fixedSize(horizontal: false, vertical: true)
            if !item.line.isEmpty { Text(MarkdownText.inline(item.line, 14)).foregroundStyle(Color.muted).lineSpacing(3).lineLimit(4).fixedSize(horizontal: false, vertical: true) }
        }
        .accessibilityElement(children: .combine).accessibilityAddTraits([.isHeader, .isButton]).accessibilityHint("Opens it in full").accessibilityAction { open() }
    }

    @ViewBuilder private var answers: some View {
        switch item.ask {
        case .decide: Lettered(choices: item.choices, off: off, words: true, press: press)
        case let .look(l, _):
            if l.options?.isEmpty == false {
                Lettered(choices: item.choices, off: off, words: true, press: press)
                if !item.choices.contains(where: \.needsWords) { needsWork }
            } else {
                HStack(spacing: 10) { Button("Good") { press(item.choices[0]) }.buttonStyle(BrandButton(wide: true)).disabled(off); needsWork }
            }
        case let .run(r):
            // said before the press that also runs it
            if let verify = r.verify { Text("Done also runs \(Text(verify).font(.system(size: 13, design: .monospaced)))").font(.inter(13)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
            if r.options?.isEmpty == false { Lettered(choices: item.choices, off: off, words: true, press: press) } else { Button(item.choices[0].label) { press(item.choices[0]) }.buttonStyle(BrandButton(wide: true)).disabled(off) }
        case let .answer(q):
            AnswerActions(question: q, off: off, act: act)
            if q.made == nil, !q.isWaiting { Button("Reply", action: open).buttonStyle(BrandButton(kind: .quiet, wide: true)).disabled(off) }
        case let .alarm(r): if r.dismiss != false { Button("Dismiss") { act(.mark(.dismiss, r.id), "Dismiss") }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(off) }
        case let .prototype(look, idea): if let row = board.state?.study(shownBy: look.id)?.row { study(row, idea) }
        // answered in full only
        case .release: EmptyView()
        }
    }
    /// A study's own answers. Refine is written in full.
    private func study(_ row: StudyRow, _ idea: Idea) -> some View {
        let busy = off || session.nav.drop.stands(idea.id, in: board.state) != nil || session.nav.answers.sending.contains(StudyDesk.key(idea.id, row.name, in: board.project))
        return Wrapping() {
            if row.buttons.contains(.open), let url = board.link(row.url) { Button("Open") { openURL(url) }.buttonStyle(BrandButton(kind: .outline)) }
            if row.buttons.contains(.approve) { Button("Approve") { act(.verdict(idea: idea.id, on: row.shown, .approve, text: "", images: []), "Approve") }.buttonStyle(BrandButton()).disabled(busy) }
            if row.buttons.contains(.refine) { Button("Refine") { session.nav.answers.refine = row.name; open() }.buttonStyle(BrandButton(kind: .outline)).disabled(busy) }
            if row.buttons.contains(.proceed) { Button("Proceed") { act(.verdict(idea: idea.id, on: row.shown, .proceed, text: "", images: []), "Proceed") }.buttonStyle(BrandButton(kind: row.buttons.contains(.approve) ? .outline : .main)).disabled(busy) }
            if row.buttons.contains(.discard) { Button("Discard") { Task { await session.nav.drop.ask(idea.id, study: row.name, on: board) } }.buttonStyle(BrandButton(kind: .outline)).disabled(busy) }
        }
    }
    private var needsWork: some View { Button("Needs work") { press(.needsWork) }.buttonStyle(BrandButton(kind: .outline, wide: true)).disabled(off) }

    /// The decide a look goes with: both are answered in the sheet.
    private func pinned(_ d: Decision) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Color.line.frame(height: 1).padding(.bottom, 8)
            HStack(spacing: 8) { Text("Decide").font(.inter(12, .semibold)).foregroundStyle(Color.amber); Text(d.id).font(.inter(12)).foregroundStyle(Color.muted) }
            Text(d.title ?? d.q).font(.inter(14)).foregroundStyle(Color.ink).lineLimit(2)
        }
        .accessibilityElement(children: .combine)
    }

    private func waits(_ held: Desk.Held) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            TimelineView(.periodic(from: held.from, by: 1)) { t in
                VStack(alignment: .leading, spacing: 4) {
                    Text("“\(held.label)”").font(.inter(16, .medium)).foregroundStyle(Color.ink).lineLimit(2)
                    Text("Sending in \(held.left(at: t.date)) s").font(.inter(13)).monospacedDigit().foregroundStyle(Color.muted)
                }
                .accessibilityElement(children: .combine)
            }
            Button("Undo", action: undo).buttonStyle(BrandButton(kind: .outline, wide: true))
        }
    }
}

#if DEBUG
/// What the pictures and the clip press, since nothing can press the Mac's simulator: `-only <codes>` leaves those waiting,
/// `-front <code>` brings a card forward, `-tap <n>` presses its nth choice (`-tap refine`: a study’s Refine) (`-after <s>` seconds later; with `-touch yes` its
/// line shows and Safari stays closed; with `-fail yes` the stack closes and the press doesn't go), `-play stack` plays the clip,
/// `-play stays` opens the card at the front, closes it and leaves the stack as that leaves it.
extension ForYouCards {
    static func only(_ board: Board) async {
        let codes = Launch.text("only").split(separator: ",").map(String.init)
        for _ in 0..<40 where board.state == nil { await wait(0.1) }
        guard !codes.isEmpty, board.isSample, let source = board.answers, let all = board.state?.forYou else { return }
        // answered in the sample itself, so they stay away when it gives the whole board back after a press
        let others = all.filter { !codes.contains($0.code) }.map { Press.Answered(id: $0.id, text: "-") }
        guard var state = try? await source.press(.answers(others), signed: nil, project: board.project) else { return }
        for q in state.questions ?? [] where q.answerWaits && !codes.contains(q.id) { state = (try? await source.press(.mark(.putAway, q.id), signed: nil, project: board.project)) ?? state }
        board.take(state, board.project)
    }
    private func play() async {
        await Self.wait(0.6)
        if !Launch.text("front").isEmpty { front = card(Launch.text("front"))?.id }
        if let n = Int(Launch.text("tap")), let item = desk.cards(board).first(where: { $0.id == front }) {
            await Self.wait(0.3 + (Double(Launch.text("after")) ?? 0)); mark("tap")
            if Launch.on("touch"), let press = desk.press(onCard: item.choices[n], of: item, on: board) { _ = await desk.press(press, item: item.id, label: item.choices[n].label, on: board); return }
            press(item.choices[n], item)
            if Launch.on("fail") { desk.fails = .noAnswer; await Self.wait(0.3); close() }
        }
        // as its Refine does
        if Launch.text("tap") == "refine", let item = desk.cards(board).first(where: { $0.id == front }), case let .prototype(look, _) = item.ask { await Self.wait(0.5); nav.answers.refine = board.state?.study(shownBy: look.id)?.row.name; open(item) }
        if Launch.text("play") == "stays", let item = desk.cards(board).first(where: { $0.id == front }) { fan(); await Self.wait(0.8); open(item); await Self.wait(1.5); nav.sheet = nil; return }
        guard Launch.text("play") == "stack" else { return }
        await Self.wait(2.6); mark("start"); await Self.wait(0.5)
        fan(); await Self.wait(1.2)
        for by in [1, 1, 1, -1] { withAnimation(.linear(duration: 0.12)) { drag = CGFloat(by) * 50 }; await Self.wait(0.12); turn(desk.cards(board), by); await Self.wait(0.8) }
        guard let merge = card("D-14"), let look = card("L-T39") else { return }
        press(merge.choices[0], merge); await Self.wait(1.8)
        desk.undo(); await Self.wait(0.9)
        press(merge.choices[0], merge); await Self.wait(5.7)
        open(look); await Self.wait(1.8)
        nav.sheet = nil; await Self.wait(1.2)
        close(); await Self.wait(0.8); mark("end")
    }
    private func card(_ code: String) -> ForYouItem? { desk.cards(board).first { $0.code == code } }
    private func mark(_ s: String) { print("MARK \(s) \(Date().timeIntervalSince1970)"); fflush(stdout) }
    private static func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
}
#endif
