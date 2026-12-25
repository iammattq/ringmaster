import SwiftUI

@main
struct RingmasterApp: App {
    @State private var session = Session()
    init() { Font.registerInter() }

    var body: some Scene {
        WindowGroup {
            Group {
                if let board = session.board { RootView().environment(board).id(ObjectIdentifier(board)) } else { ConnectView() }
            }
            .environment(session)
            .tint(.ink)
            .preferredColorScheme(Launch.text("look") == "dark" ? .dark : Launch.text("look") == "light" ? .light : session.theme.scheme)
            #if DEBUG
            .task { if !Launch.text("demo").isEmpty { await Demo.play(Launch.text("demo"), session) } }
            #endif
        }
    }
}

/// Which board this phone is on: none yet (Connect), the real one, or the sample.
@Observable @MainActor
final class Session {
    enum Theme: String, CaseIterable, Identifiable {
        case system = "System", light = "Light", dark = "Dark"
        var id: String { rawValue }
        var scheme: ColorScheme? { switch self { case .system: nil; case .light: .light; case .dark: .dark } }
    }
    private(set) var board: Board?
    let connect = Connect()
    let nav = Nav()
    var theme = Theme(rawValue: UserDefaults.standard.string(forKey: "theme") ?? "") ?? .system { didSet { UserDefaults.standard.set(theme.rawValue, forKey: "theme") } }

    private static let kept = "board.address"

    init() {
        connect.opened = { [weak self] source, hello, address in self?.open(source, hello, address) }
        if Launch.text("board") == "sample" { sample() } else if let scanned = BoardAddress(Launch.text("scan")) { connect.start(scanned) } else if Launch.text("connect").isEmpty, let host = UserDefaults.standard.string(forKey: Self.kept), let address = BoardAddress(host) {
            connect.start(address, returning: true)
        }
    }

    func open(_ source: any BoardSource, _ hello: Hello, _ address: BoardAddress?) {
        if let address { UserDefaults.standard.set(address.host, forKey: Self.kept) }
        let board = Board(source: source, hello: hello, address: address)
        board.removed = { [weak self] in self?.lost() }
        board.start()
        self.board?.stop()
        self.board = board
    }
    func sample() {
        let state = SampleSource.state
        open(SampleSource(), Hello(version: state.version, release: state.release, computer: "studio", projects: state.projects.map { .init(name: $0.name) }), nil)
    }
    /// Off this board, and forget it and its approval.
    func leave() {
        if let host = board?.address?.host { Keychain().forget(host) }
        UserDefaults.standard.removeObject(forKey: Self.kept)
        board?.stop(); board = nil; connect.phase = .start; nav.home()
    }
    private func lost() {
        guard let address = board?.address else { return }
        board?.stop(); board = nil; nav.home()
        connect.address = address; connect.phase = .failed(.notApproved)
    }
}
