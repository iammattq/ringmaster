import SwiftUI

@main
struct RingmasterApp: App {
    @UIApplicationDelegateAdaptor private var notices: NoticeDelegate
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
            .task { if UIApplication.shared.isProtectedDataAvailable { OldKey.remove() } }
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
    /// The Build map's dashed lines, from a held card to the one it waits for: on until switched off.
    var dependencyLines = UserDefaults.standard.object(forKey: "dependencyLines") == nil || UserDefaults.standard.bool(forKey: "dependencyLines") { didSet { UserDefaults.standard.set(dependencyLines, forKey: "dependencyLines") } }

    nonisolated static let kept = "board.address"

    /// The tapped notification whose item is still to be shown, until its board is open and has been read.
    private(set) var tapped: Notice?
    @ObservationIgnored private var showing: Task<Void, Never>?
    let notices = Notices.shared

    init() {
        Taps.shared.open = { [weak self] in self?.tapped = $0; self?.showTapped() }
        connect.opened = { [weak self] source, hello, address in self?.open(source, hello, address) }
        if Launch.text("board") == "sample" { sample() } else if let scanned = BoardAddress(Launch.text("scan")) { connect.start(scanned) } else if Launch.text("connect").isEmpty, let host = UserDefaults.standard.string(forKey: Self.kept), let address = BoardAddress(host) {
            connect.start(address, returning: true)
        }
    }

    func open(_ source: any BoardSource, _ hello: Hello, _ address: BoardAddress?) {
        if let address {
            // another board than before: that one is told to send this phone nothing more, as when leaving it
            if let was = UserDefaults.standard.string(forKey: Self.kept).flatMap({ BoardAddress($0) }), was.host != address.host { notices.leave(LiveSource(address: was)) }
            UserDefaults.standard.set(address.host, forKey: Self.kept)
        }
        let board = Board(source: source, hello: hello, address: address)
        board.removed = { [weak self] in self?.lost() }
        board.start()
        self.board?.stop()
        self.board = board
        Task { [notices, source = source as? any NotifySource] in await notices.open(source) }
        showTapped()
    }
    /// Reads the notification's project fresh, as what is on screen may be from before its item, then opens the item. A
    /// phone just unlocked may not reach the board yet, so it tries until it does, or until the designer goes elsewhere.
    private func showTapped() {
        showing?.cancel()
        guard let notice = tapped, let board else { return }
        if board.isSample { tapped = nil; return }
        showing = Task {
            var there = await board.turn(to: notice.project)
            while !there, !Task.isCancelled, board.project == notice.project {
                try? await Task.sleep(for: Self.again)
                if !Task.isCancelled, board.project == notice.project { there = await board.turn(to: notice.project) }
            }
            guard !Task.isCancelled, self.board === board else { return }
            tapped = nil
            if there, let state = board.state { nav.show(notice.id, in: state, now: board.now) }
        }
    }
    private static let again = Duration.seconds(2)
    func sample() {
        let state = SampleSource.state
        open(SampleSource(), Hello(version: state.version, release: state.release, computer: "studio", projects: state.projects.map { .init(name: $0.name) }), nil)
    }
    /// Off this board, and forget it and its approval.
    func leave() {
        if let address = board?.address {
            // the board is told, with the approval as it was
            notices.leave((try? Keychain().token(for: address.host)).map { LiveSource(address: address, signIn: AppSignIn(tokens: Leaving(token: $0))) })
            Keychain().forget(address.host)
        }
        UserDefaults.standard.removeObject(forKey: Self.kept)
        showing?.cancel(); tapped = nil
        board?.stop(); board = nil; nav.drop.keep(); connect.phase = .start; nav.home()
    }
    private func lost() {
        guard let address = board?.address else { return }
        showing?.cancel() // a tap waits for the next approval
        board?.stop(); board = nil; nav.drop.keep(); nav.home(); notices.lost()
        connect.address = address; connect.phase = .failed(.notApproved)
    }
}

/// An approval that is forgotten already, for the last word to its board.
private struct Leaving: TokenStore {
    let token: String
    func token(for _: String) -> String? { token }
    func keep(_: String, for _: String) {}
    func forget(_: String) {}
}
