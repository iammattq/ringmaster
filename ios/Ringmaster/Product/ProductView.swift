import SwiftUI

struct ProductView: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    var body: some View {
        @Bindable var nav = session.nav
        // the header, the switch and For you belong to the page: a chat slides over all of it, and back
        NavigationStack {
            pages(nav)
                .navigationTitle("Ideas").toolbarVisibility(.hidden, for: .navigationBar)
                .background { BackTitle(words: "Ideas") }
                .navigationDestination(isPresented: $nav.chat) { IdeaChat() }
        }
        .onChange(of: board.project) { nav.toList(); nav.drop.keep() } // what is asked about is that one's too
    }

    private func pages(_ nav: Nav) -> some View {
        Group {
            if let state = board.state {
                Kept(all: Page.allCases, selected: nav.page) { page in
                    switch page {
                    case .ideas: IdeaList()
                    case .build: FlowMap(state: state, now: board.now, onCard: nav.openCard, onStation: nav.openStation)
                    case .market: MarketPage()
                    }
                }
                .overlay(alignment: .bottom) { floating(nav).animation(.snappy(duration: 0.25), value: nav.boxed) }
            } else { waiting }
        }
        .bar { if !nav.searching { TabSwitch(page: nav.page, feedback: board.state?.feedback) { nav.turn(to: $0) }.padding(.horizontal, 16) } }
        // a chat's keyboard is not this page's, nor is the add window's: For you stays where it is while the chat slides over it and back
        .padding(.bottom, nav.over && nav.up ? nav.room : 0).ignoresSafeArea((nav.over || nav.adding.holds) && !nav.searching ? .all : [], edges: .bottom)
        .background { Color.canvas.ignoresSafeArea() }
    }

    private func floating(_ nav: Nav) -> some View {
        GlassEffectContainer {
            HStack {
                if !board.waiting.isEmpty, !nav.boxed { ForYouButton(count: board.waiting.count) { nav.stack = true } }
                Spacer()
                if nav.page != .ideas, !nav.boxed { NewButton() } // the ideas have their own, beside the search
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

/// The words beside the chevron on the page that is pushed over this one. iOS 26 leaves them out unless the item under the
/// pushed page names its own back button, which SwiftUI has no word for.
private struct BackTitle: UIViewControllerRepresentable {
    let words: String
    final class Finder: UIViewController {
        var words = ""
        override func didMove(toParent parent: UIViewController?) { super.didMove(toParent: parent); name() }
        override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); name() }
        func name() {
            var at = parent
            while let up = at?.parent, !(up is UINavigationController) { at = up }
            guard let at, at.parent is UINavigationController, at.navigationItem.backBarButtonItem?.title != words else { return }
            at.navigationItem.backBarButtonItem = UIBarButtonItem(title: words, style: .plain, target: nil, action: nil)
        }
    }
    func makeUIViewController(context: Context) -> Finder { let f = Finder(); f.words = words; f.view.isUserInteractionEnabled = false; return f }
    func updateUIViewController(_ f: Finder, context: Context) { f.name() }
}
