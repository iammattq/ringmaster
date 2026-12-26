import SwiftUI
import UserNotifications

/// Whether this phone gets the board's notifications: what iOS allows, what the designer chose here, and what the board
/// was last told.
@Observable @MainActor
final class Notices {
    static let shared = Notices()

    enum Allowed: Equatable { case notAsked, yes, no }
    private(set) var allowed = Allowed.notAsked
    /// The switch in Settings.
    private(set) var on: Bool { didSet { store.set(on, forKey: "notices.on") } }
    /// Whether the board's computer has an Apple key; nil until it has said.
    private(set) var key: Bool?
    /// Why they don't work, in a sentence.
    private(set) var failure: String?
    /// The approved phones and browsers, for the ones on this phone.
    private(set) var phones: Phones?
    private var asked: Bool { didSet { store.set(asked, forKey: "notices.asked") } }
    /// The board has this phone's address, or may have: true from the moment it is sent, as a reply can be lost.
    private var told: Bool { didSet { store.set(told, forKey: "notices.told") } }

    @ObservationIgnored private let store: UserDefaults
    @ObservationIgnored private let permission: any Permission
    // what a view shows hangs on these two, so SwiftUI has to hear of them
    private var board: (any NotifySource)?
    /// This phone's address at Apple, once iOS has given it.
    @ObservationIgnored private var token: String?
    /// The browsers just ticked, until the board has them.
    private var picked: [String]?
    /// One word to the board at a time, in the order they were said.
    @ObservationIgnored private var last: Task<Void, Never>?

    init(store: UserDefaults = .standard, permission: any Permission = ApplePermission()) {
        self.store = store; self.permission = permission
        on = store.bool(forKey: "notices.on"); asked = store.bool(forKey: "notices.asked"); told = store.bool(forKey: "notices.told")
    }

    /// iOS is asked for its permission only after this phone is on a board, and only once by itself.
    var shouldAsk: Bool { board != nil && !asked && !on }
    func askedNow() { asked = true }

    /// On, and the board can send to this phone as far as the app knows.
    var arrive: Bool { on && allowed == .yes && told && failure == nil }

    // MARK: the board

    func open(_ source: (any NotifySource)?) async {
        board = source; phones = nil; key = nil; failure = nil
        await check()
    }
    /// At each opening and each return to the app: iOS's own Settings may have changed, and so may this phone's address.
    func check() async {
        allowed = await permission.now()
        guard board != nil else { return }
        if on, allowed == .yes {
            permission.register(); await tell()
            if phones == nil { await look() } // nothing was told while Apple has given no address
        } else if told { await tell() } else { await look() }
    }
    @discardableResult private func look() async -> Bool {
        guard let board, let fresh = try? await board.phones() else { return false }
        phones = fresh
        return true
    }

    /// Off this board: it is told with the approval that is about to be forgotten, after what is on its way there. That can't
    /// be said again later, so this phone gives up its address too: a board that didn't hear hears it from Apple.
    func leave(_ source: (any NotifySource)?) {
        board = nil; phones = nil; key = nil; failure = nil; picked = nil
        if told, let source { let before = last; last = Task { await before?.value; _ = try? await source.appPush(.off) } }
        permission.unregister(); token = nil
        on = false; asked = false; told = false
    }
    /// The board let this phone go, and its address with it.
    func lost() { board = nil; phones = nil; key = nil; failure = nil; told = false }

    // MARK: the designer

    func turn(_ on: Bool, replacing browsers: [String]? = nil) async {
        if on {
            if allowed == .notAsked { allowed = await permission.ask() }
            asked = true
            guard allowed == .yes else { return }
            if let browsers { picked = browsers }
        }
        self.on = on; failure = nil
        if on { permission.register() }
        await tell()
    }
    /// The browsers on this phone, whose own notifications stop while the app's arrive.
    var replaced: [String] { picked ?? phones?.devices.first { $0.here }?.replaces ?? [] }
    func tick(_ browser: String) async {
        picked = replaced.contains(browser) ? replaced.filter { $0 != browser } : replaced + [browser]
        await tell()
    }
    /// The ones that can be ticked: they get notifications of their own, or did until this app took over.
    var browsers: [Phones.Phone] { phones?.devices.filter { $0.app != true && ($0.notify == true && $0.inApp != true || replaced.contains($0.id)) } ?? [] }

    // MARK: Apple

    func registered(_ token: Data) {
        let new = token.map { String(format: "%02x", $0) }.joined()
        guard new != self.token else { return }
        self.token = new
        Task { await tell() }
    }
    func failed(_ error: Error) { if on { failure = "Apple gave this phone no address for notifications: \(error.localizedDescription)" } }

    /// Tells the board how things are now. An address that isn't there yet comes to `registered`, which tells it then.
    private func tell() async {
        let before = last
        let mine = Task {
            await before?.value
            guard let board else { return }
            let want = on && allowed == .yes
            if want && token == nil || !want && !told { return }
            let picked = picked
            if want { told = true }
            do {
                let key = try await board.appPush(want ? .on(token: token!, sandbox: Self.sandbox, replaces: picked) : .off)
                guard self.board != nil else { return } // left meanwhile
                self.key = key; told = want; failure = nil
                if await look(), self.picked == picked { self.picked = nil } // the board's own list says it from here
            } catch { failure = "The board wasn’t told: \(Desk.why(error))" }
        }
        last = mine
        await mine.value
    }
    /// An app Xcode put on the phone has its address at Apple's test service; one from TestFlight or the store has a real one.
    private static var sandbox: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }
}

/// iOS's own part: its permission, and this phone's address at Apple.
@MainActor protocol Permission {
    func now() async -> Notices.Allowed
    /// iOS shows its question once, ever.
    func ask() async -> Notices.Allowed
    func register()
    /// Gives this phone's address up: Apple refuses what is sent there from then on.
    func unregister()
}
struct ApplePermission: Permission {
    nonisolated init() {}
    func now() async -> Notices.Allowed {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus { case .notDetermined: .notAsked; case .denied: .no; default: .yes }
    }
    func ask() async -> Notices.Allowed {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
        return await now()
    }
    func register() { UIApplication.shared.registerForRemoteNotifications() }
    func unregister() { UIApplication.shared.unregisterForRemoteNotifications() }
}
