import SwiftUI

// What Settings reads beside the board's state (core/types.d.ts), and the web's words for it
// (board/src/settings/Settings.tsx and Computers.tsx, board/src/Keys.tsx).

/// GET /api/devices: the phones approved to open the board.
struct Phones: Decodable, Equatable, Sendable {
    struct Phone: Decodable, Equatable, Sendable, Identifiable {
        var id: String
        var name: String
        var added: String
        var seen: String
        /// The one that asked.
        var here: Bool
        // T1006: only sent when they are true
        /// It is this app, not a browser.
        var app: Bool?
        /// It asked for notifications.
        var notify: Bool?
        /// A browser whose notifications come from the app on its phone.
        var inApp: Bool?
        /// The browsers this app's stand in for; only on the row of the one that asked.
        var replaces: [String]?
    }
    /// The board's own Tailscale address; "" when it has none.
    var host: String
    /// The board's computer can send the app's notifications.
    var appleKey: Bool?
    var devices: [Phone]
}

extension Phones.Phone {
    var title: String { name + (here ? " (this one)" : "") }
    func line(now: Date) -> String { "Approved \(Self.on(added, now)) · Last here \(Self.on(seen, now))" }
    /// Its notifications, as the web says them (board/src/settings/Settings.tsx `notifies`); nil for a browser without any.
    func notices(appleKey: Bool) -> String? {
        if app != true { return notify != true ? nil : inApp == true ? "Its notifications come from the app" : "Notifications on" }
        return notify != true ? "Notifications off" : appleKey ? "Notifications on" : "Notifications on, but this computer has no Apple key to send them with"
    }
    /// "today", or "on 12 Dec".
    private static func on(_ iso: String, _ now: Date) -> String {
        guard let date = When.date(iso) else { return "at a time that can’t be read" }
        return Calendar.current.isDate(date, inSameDayAs: now) ? "today" : "on " + date.formatted(.dateTime.day().month(.abbreviated))
    }
}

/// GET /api/computers: the ones that run this one's jobs, and what adding another needs first.
struct Computers: Decodable, Equatable, Sendable {
    struct Check: Decodable, Equatable, Sendable, Identifiable {
        struct Fix: Decodable, Equatable, Sendable { var say: String; var run: String }
        /// tailscale, phone or passkey.
        var id: String
        var ok: Bool
        var why: String?
        /// What puts it right, when it isn't that check's usual way.
        var fix: Fix?
    }
    /// The board's own computer, and its Tailscale address ("" when it has none).
    var computer: String
    var host: String
    var checks: [Check]
    var computers: [Computer]
    var ready: Bool { checks.allSatisfy(\.ok) }
}

struct Computer: Decodable, Equatable, Sendable, Identifiable {
    struct Job: Decodable, Equatable, Sendable { var line: String; var project: String? }
    var id: String
    var name: String
    /// Set up by hand, before Add a computer.
    var old: Bool?
    /// ready, busy, off, unreachable or unknown; for one approved on the board, also trying, failed, unchecked, unapproved or unused.
    var state: String
    /// Why its check failed.
    var why: String?
    var jobs: [Job]
    var projects: [String]
}

extension Computer {
    var icon: String { id == "mac" ? "page-monitor" : "page-server" }
    /// Its state in a word.
    var word: String { switch state { case "ready": "Ready"; case "busy": "Busy"; case "off": "Off"; case "unreachable": "Can’t be reached"; case "trying": "Trying it out"; case "failed": "Check failed"; case "unchecked": "Not checked"; case "unused": "No jobs"; case "unapproved": "Not approved"; default: "Not known" } }
    var color: Color { switch state { case "ready": .good; case "busy", "trying": .info; default: .muted } }
    var about: String {
        let now = switch state {
        case "ready": "It answers, and nothing is running on it."
        case "busy": "It’s running a job now."
        case "off": "Its network says it isn’t there: it’s off or asleep."
        case "unreachable": "It doesn’t answer. It may be off, or on another network."
        case "trying": "Ringmaster checks it and runs a small job of each kind there. That takes a few minutes at most."
        case "failed": "\(why.map { "What’s wrong: \($0). " } ?? "")It gets no jobs until a check passes. Check it again in Settings on the board."
        case "unchecked": "You approved it, but it hasn’t been tried out yet. It gets no jobs before that."
        case "unused": "You approved it, but it gets no jobs: for now, Ringmaster only sends them to an added computer with Linux."
        case "unapproved": "Its approval doesn’t match a key saved here now, so it gets no jobs. Paste the line there again to approve it."
        default: "It’s reached through another computer, so only a job can tell whether it answers."
        }
        return now + (old == true ? " It was set up the old way, by hand, and keeps working as it is." : "")
    }
    var running: String { jobs.first.map { $0.line + (jobs.count > 1 ? ", and \(jobs.count - 1) more" : "") } ?? "Nothing running" }
    var uses: String { [old == true ? "Set up the old way" : nil, projects.isEmpty ? "No projects" : projects.joined(separator: ", ")].compactMap { $0 }.joined(separator: " · ") }
    var unused: String { "No project uses it yet." + (id == "mac" ? " It builds iOS apps, for projects whose settings have one." : "") }
}

extension Computers.Check {
    var title: String {
        guard !ok else { return switch id { case "tailscale": "Tailscale is on"; case "phone": "A phone is approved"; case "passkey": "A passkey is saved"; default: id } }
        return why ?? "Not right yet"
    }
    /// The one thing to do about it, and what to run for that.
    func todo(on computer: String, host: String) -> (say: String, run: String?)? {
        if ok { return nil }
        if id == "passkey" {
            return (host.isEmpty ? "Put Tailscale right first: the passkey is made for its address." : "On your phone, open https://\(host)/keys and add a key. That page then shows a command to run on \(computer).", nil)
        }
        if let fix { return ("Run this on \(computer). \(fix.say)", fix.run) }
        return (id == "phone" ? "Run this on \(computer), then scan the code it shows with your phone:" : "Run this on \(computer). It puts this right, or says what you have to do:", "ringmaster phone")
    }
}

/// GET /api/press-keys: the keys that sign what you approve, and what was approved without one.
struct Keys: Decodable, Equatable, Sendable {
    struct Key: Decodable, Equatable, Sendable, Identifiable { var id: String; var name: String; var origin: String; var code: String; /** An iPhone app's own (T1013). */ var app: Bool? }
    /// An approval no key signed that can still be acted on.
    struct Approval: Decodable, Equatable, Sendable {
        var key: String
        var id: String
        var title: String
        /// What was pressed.
        var words: String
        var why: String
        var pressed: Bool
        var branch: String?
    }
    /// none, bad or ok.
    var state: String
    var why: String?
    var keys: [Key]
    var waiting: [Key]
    var open: [Approval]
    var openError: String?
}

/// How far this phone's own key has come.
enum MyKey: Equatable {
    case none
    /// Made here, and the board shows it; `sent` false: the board has forgotten it, as it does after an hour.
    case waiting(PressKey, sent: Bool)
    case saved(PressKey)
    case changed
    /// The board has another key under this one's name for it.
    case other(PressKey)

    init(_ key: PressKey?, in all: Keys) {
        guard let key else { self = .none; return }
        let saved = all.keys.first { $0.id == key.id }, waits = all.waiting.first { $0.id == key.id }
        self = key.changed ? .changed : (saved ?? waits).map { $0.code != key.code } == true ? .other(key) : saved != nil ? .saved(key) : .waiting(key, sent: waits != nil)
    }
}

extension Keys.Key { func line(saved: Bool) -> String { "\(app == true ? "iPhone app, for " : "")\(origin) · code \(code) · \(saved ? "saved" : "not saved yet")" } }
extension Keys.Approval { var line: String { ["\(id) · “\(words)”", branch, pressed ? nil : why].compactMap { $0 }.joined(separator: " · ") } }

extension Project {
    /// What it's doing, for the list in Settings.
    var line: String {
        let parts = [waiting.flatMap { $0 > 0 ? "\($0) waiting for you" : nil }, blocked.flatMap { $0 > 0 ? "\($0) blocked" : nil }, working == true ? "Working now" : nil].compactMap { $0 }
        return parts.isEmpty ? "Nothing running" : parts.joined(separator: " · ")
    }
}
