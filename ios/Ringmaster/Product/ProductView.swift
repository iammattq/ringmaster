import SwiftUI

struct ProductView: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    var body: some View {
        let nav = session.nav
        Group {
            if let state = board.state {
                Kept(all: Page.allCases, selected: nav.page) { page in
                    switch page {
                    case .ideas: IdeasPage()
                    case .build: FlowMap(state: state, now: board.now, onCard: nav.openCard, onStation: nav.openStation)
                    case .market: MarketPage()
                    }
                }
                // Ideas has the box and the stack in this place
                .overlay(alignment: .bottom) { if nav.page != .ideas { floating(nav).transition(.opacity) } }
            } else { waiting }
        }
        .bar { if !nav.typing { TabSwitch(page: nav.page, feedback: board.state?.feedback) { nav.turn(to: $0) }.padding(.horizontal, 16) } }
        .background { Color.canvas.ignoresSafeArea() }
    }

    private func floating(_ nav: Nav) -> some View {
        GlassEffectContainer {
            HStack {
                if !board.waiting.isEmpty { ForYouButton(count: board.waiting.count) { nav.sheet = .foryou } }
                Spacer()
                NewButton { nav.new() }
            }
        }
        .padding(.horizontal, 16).padding(.bottom, 12)
    }

    private var waiting: some View {
        VStack(spacing: 14) {
            if let failure = board.failure {
                let words = ConnectFailure(failure, computer: board.hello.computer)
                Text(words.title).font(.inter(18, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.center)
                Text(words.cause).font(.inter(14)).foregroundStyle(Color.muted).multilineTextAlignment(.center)
                Button("Try again") { board.start() }.buttonStyle(BrandButton())
            } else { StatusRing(state: .working, size: 24).accessibilityLabel("Loading the board") }
        }
        .padding(32).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
