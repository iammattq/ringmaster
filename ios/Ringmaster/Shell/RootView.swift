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
                .opacity(nav.typing ? 0 : 1) // or it shows through the keyboard's glass
            tabs(nav, g.safeAreaInsets)
                .accessibilityHidden(nav.menu)
                .overlay { if nav.menu { Color.black.opacity(0.35).ignoresSafeArea().onTapGesture { nav.menu = false }.accessibilityLabel("Close the menu").accessibilityAddTraits(.isButton) } }
                .clipShape(.rect(cornerRadius: nav.menu ? 40 : 0)).ignoresSafeArea(.container)
                .offset(x: nav.menu ? width : 0)
                .gesture(DragGesture().onEnded { if $0.translation.width < -50 { nav.menu = false } }, isEnabled: nav.menu)
        } }
        .background(Color.section.ignoresSafeArea())
        .animation(still ? nil : .spring(duration: 0.38, bounce: 0.06), value: nav.menu)
        .sheet(item: $nav.sheet) { BoardSheet(kind: $0) }
        // iOS stops a socket in the background; a fresh start reads the board again at once
        .onChange(of: scene) { old, new in
            if new == .background { board.stop() } else if new == .active, old != .active, !board.isListening { board.start() }
        }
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
            if !nav.typing { TabBar(tab: $nav.tab, needsYou: board.needsYou, bottom: min(edges.bottom, 40)) } // never the keyboard's height
        }
        .safeAreaPadding(.top, edges.top)
        .background { Color.canvas.ignoresSafeArea() }
    }
}
