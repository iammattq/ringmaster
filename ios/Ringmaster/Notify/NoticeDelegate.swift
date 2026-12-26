import SwiftUI
import UserNotifications

/// What iOS tells the app about its notifications, even one it starts in the background for a button.
final class NoticeDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.setNotificationCategories(Buttons.all)
        return true
    }
    func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { Notices.shared.registered(token) }
    func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) { Notices.shared.failed(error) }

    /// A notification that arrives while the app is open shows as it would outside it.
    func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) { done([.banner, .list, .sound]) }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let content = response.notification.request.content
        guard let notice = Notice(content.userInfo, title: content.title) else { done(); return }
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier { Taps.shared.tapped(notice); done(); return }
        let words = (response as? UNTextInputNotificationResponse)?.userText, button = response.actionIdentifier
        Task { @MainActor in
            if let why = await Self.answer(notice, button, words) { await Self.say(why, about: notice, center) }
            done()
        }
    }

    private static func answer(_ notice: Notice, _ button: String, _ words: String?) async -> String? {
        guard let host = UserDefaults.standard.string(forKey: Session.kept), let address = BoardAddress(host) else { return "This app isn’t connected to a computer any more." }
        return await Answering.send(notice, button, words: words, to: LiveSource(address: address))
    }
    /// The button's notification is gone, so what became of it takes its place: a tap opens the item.
    private static func say(_ why: String, about notice: Notice, _ center: UNUserNotificationCenter) async {
        let content = UNMutableNotificationContent()
        content.title = Answering.heading(why, notice.title); content.body = why; content.sound = .default
        content.threadIdentifier = notice.project; content.userInfo = notice.info
        try? await center.add(UNNotificationRequest(identifier: "\(notice.project):\(notice.id)", content: content, trigger: nil))
    }
}

/// A tapped notification, kept until there is a session to open its item: the tap may be what starts the app.
@MainActor
final class Taps {
    static let shared = Taps()
    private var waiting: Notice?
    var open: ((Notice) -> Void)? { didSet { if let waiting, let open { self.waiting = nil; open(waiting) } } }
    func tapped(_ notice: Notice) { if let open { open(notice) } else { waiting = notice } }
}
