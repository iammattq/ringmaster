import UserNotifications

/// The buttons a notification can have. iOS wants every set of them before one arrives, with titles that never change, so
/// a decide's options are numbered in the notification's words and its category says which numbers have a button
/// ("choice.1.3"). core/board/apns.mjs picks the category: only answers that need no key ever get a button.
enum Buttons {
    static let most = 4
    static let repeats = "repeat"

    static var all: Set<UNNotificationCategory> {
        let choices = sets(most).map { category("choice", $0.map { (String($0), "Answer \($0)") }) }
        let yesno = sets(2).map { category("yesno", $0.map { (String($0), $0 == 1 ? "Yes" : "No") }) }
        let looks = [["good", "work"], ["good"], ["work"]].map { UNNotificationCategory(identifier: (["look"] + $0).joined(separator: "."), actions: $0.map { $0 == "good" ? answer("good", "Good") : needsWork }, intentIdentifiers: []) }
        let silence = UNNotificationAction(identifier: "silence", title: "Silence 1 hour") // sends no answer, so a locked phone may
        return Set(choices + yesno + looks + [category("run", [("done", "Done")]), UNNotificationCategory(identifier: repeats, actions: [silence], intentIdentifiers: [])])
    }

    /// Every choice of some of the numbers 1 to `n`.
    private static func sets(_ n: Int) -> [[Int]] { (1..<(1 << n)).map { mask in (1...n).filter { mask & (1 << ($0 - 1)) != 0 } } }
    private static func category(_ name: String, _ buttons: [(id: String, title: String)]) -> UNNotificationCategory {
        UNNotificationCategory(identifier: ([name] + buttons.map(\.id)).joined(separator: "."), actions: buttons.map { answer($0.id, $0.title) }, intentIdentifiers: [])
    }
    /// An answer is the designer's: iOS asks for the face or the passcode first.
    private static func answer(_ id: String, _ title: String) -> UNNotificationAction { UNNotificationAction(identifier: id, title: title, options: .authenticationRequired) }
    private static var needsWork: UNNotificationAction {
        UNTextInputNotificationAction(identifier: "work", title: "Needs work", options: .authenticationRequired, textInputButtonTitle: "Send", textInputPlaceholder: "What should change?")
    }
}
