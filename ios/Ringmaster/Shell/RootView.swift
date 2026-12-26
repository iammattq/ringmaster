import SwiftUI

/// The app on a board: the four tabs, their bar, and the menu behind them on the left.
struct RootView: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var scene
    @Environment(\.accessibilityReduceMotion) private var still
    private let width: CGFloat = 318

    var body: some View {
        @Bindable var nav = session.nav
        GeometryReader { g in ZStack(alignment: .leading) {
            SideMenu().frame(width: width).accessibilityHidden(!nav.menu)
                .opacity(nav.keyboard ? 0 : 1) // or it shows through the keyboard's glass
            tabs(nav, g.safeAreaInsets)
                .accessibilityHidden(nav.menu)
                .overlay { if nav.menu { Color.black.opacity(0.35).ignoresSafeArea().onTapGesture { nav.menu = false }.accessibilityLabel("Close the menu").accessibilityAddTraits(.isButton) } }
                .clipShape(.rect(cornerRadius: nav.menu ? 40 : 0))
                .ignoresSafeArea(nav.tab == .product && (nav.over || nav.adding.holds) ? .all : .container) // the chat makes room for its keyboard itself, or the list under it is cut there; so does the add window
                .offset(x: nav.menu ? width : 0)
                .gesture(DragGesture().onEnded { if $0.translation.width < -50 { nav.menu = false } }, isEnabled: nav.menu)
        } }
        .background(Color.section.ignoresSafeArea())
        .ignoresSafeArea(nav.adding.holds ? .keyboard : [], edges: .bottom) // the add window's keyboard moves only the window
        // at the keyboard's own pace, so the page moves once
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in withAnimation(still ? nil : .interpolatingSpring(mass: 3, stiffness: 1000, damping: 500)) { nav.shown = true } }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in nav.shown = false }
        .accessibilityHidden(nav.stack || nav.adding.open)
        .overlay { if nav.stack { ForYouCards() } }
        .animation(still ? nil : .spring(duration: 0.38, bounce: 0.06), value: nav.menu)
        // a press that went by itself, with For you closed since or another project open, has nowhere else to be said
        .overlay(alignment: .bottom) {
            VStack(spacing: 8) {
                if !nav.stack, nav.sheet == nil {
                    ForEach(nav.desk.approvals.said(from: board.project), id: \.project) { said in SaidLine(word: said) { nav.desk.approvals.hush(said.project) }.transition(.opacity) }
                    if let word = nav.desk.line(in: board), word.loose { SaidLine(word: word) { nav.desk.word = nil }.transition(.opacity) }
                    if !nav.adding.open {
                        ForEach(nav.adding.failures) { f in
                            SaidLine(word: f.word, again: { nav.adding.again(f.key.tab, f.key.project, board) }) { nav.adding.dismiss(f.key) }.transition(.opacity)
                        }
                        if let said = nav.adding.said { SaidLine(word: said, good: true) { nav.adding.said = nil }.transition(.opacity) }
                    }
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 53 + 12 + 48 + 12)
            .animation(.snappy(duration: 0.2), value: nav.desk.approvals.said(from: board.project)).animation(.snappy(duration: 0.2), value: nav.desk.word).animation(.snappy(duration: 0.2), value: nav.adding.said).animation(.snappy(duration: 0.2), value: nav.adding.failures)
        }
        .overlay { if nav.adding.open { AddWindow() } }
        .task(id: nav.adding.open || nav.stack || nav.sheet != nil ? nil : nav.adding.said) { // its time starts when it can be read
            if !nav.adding.open, !nav.stack, nav.sheet == nil, let said = nav.adding.said, (try? await Task.sleep(for: .seconds(8))) != nil, nav.adding.said == said { nav.adding.said = nil }
        }
        .sheet(item: $nav.sheet) { BoardSheet(kind: $0) }
        // it didn't go: For you opens at it, whatever is open, and says why
        .onChange(of: nav.desk.failure(in: board)) { _, failed in if let failed { nav.show(item: failed.item) } }
        .onChange(of: nav.desk.approvals.said(from: board.project)) { was, said in for word in said where !was.contains(word) { AccessibilityNotification.Announcement(word.said(in: board.project)).post() } }
        .onChange(of: board.state?.forYou.map(\.id)) { nav.desk.settle(board) }
        .task(id: nav.desk.word) {
            let desk = nav.desk
            if let word = desk.word, word.page == nil, !word.failed, (try? await Task.sleep(for: .seconds(8))) != nil, desk.word == word, nav.sheet == nil { desk.word = nil }
        }
        // iOS stops a socket in the background; a fresh start reads the board again at once
        .onChange(of: scene) { old, new in
            if new == .background { board.stop() } else if new == .active, old != .active, !board.isListening { board.start() }
            if new == .active, old != .active { Task { await session.notices.check() } }
        }
        .task(id: session.notices.shouldAsk) { await askAboutNotices() }
        #if DEBUG
        .task { await ForYouCards.only(board); await Approvals.play(session.nav.desk, board) }
        #endif
    }

    /// Once, soon after this phone is on its board, and never over something else.
    private func askAboutNotices() async {
        guard session.notices.shouldAsk, Launch.text("demo").isEmpty else { return }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1.5))
            if Task.isCancelled { return }
            if board.state != nil, session.nav.sheet == nil, !session.nav.stack, !session.nav.adding.open, !session.nav.menu, !session.nav.keyboard, session.tapped == nil { break }
        }
        session.notices.askedNow()
        session.nav.sheet = .notices
    }

    /// The page is drawn to the phone's edges, so that the whole of it slides aside; the room those edges keep is given back inside.
    private func tabs(_ nav: Nav, _ edges: EdgeInsets) -> some View {
        @Bindable var nav = nav
        return VStack(spacing: 0) {
            Kept(all: AppTab.allCases, selected: nav.tab) { tab in
                switch tab {
                case .product: ProductView()
                case .knowledge: KnowledgeView()
                case .metrics: MetricsView()
                case .settings: SettingsView()
                }
            }
            if !nav.up {
                TabBar(tab: $nav.tab, needsYou: board.needsYou, bottom: min(edges.bottom, 40)) // never the keyboard's height
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { if edges.bottom <= 40 { nav.room = $0 } }
                    .transition(.identity) // gone at once, or it rides up on the keyboard
            }
        }
        .safeAreaPadding(.top, edges.top)
        .background { Color.canvas.ignoresSafeArea() }
    }
}
