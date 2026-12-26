import Foundation

/// A notification from the board, as core/board/apns.mjs `appPayload` makes it: the item it is about, and what each of its
/// buttons sends.
struct Notice: Equatable, Sendable {
    var project: String
    var id: String
    /// A repeat alert's own key: what Silence stops.
    var key: String?
    /// What each answer button sends, by the button's id.
    var say: [String: String] = [:]
    /// The wording it asked in.
    var rev: String?
    /// "Decide · D-12", or with the project first.
    var title = ""

    enum Press: Equatable { case answer(Ringmaster.Press.Answered), silence(key: String) }
    enum Miss: Error { case words }

    /// What a button does, with the words typed into it.
    func press(_ button: String, words: String? = nil) throws -> Press? {
        if button == "silence" { return key.map { .silence(key: $0) } }
        guard var text = say[button] else { return nil }
        if let words {
            let typed = words.trimmingCharacters(in: .whitespacesAndNewlines)
            if typed.isEmpty { throw Miss.words }
            text += ": " + typed
        }
        return .answer(.init(id: id, text: text, rev: rev))
    }
}

extension Notice {
    init?(_ info: [AnyHashable: Any], title: String = "") {
        guard let project = info["project"] as? String, let id = info["id"] as? String, !project.isEmpty, !id.isEmpty else { return nil }
        self.init(project: project, id: id, key: info["key"] as? String, say: info["say"] as? [String: String] ?? [:], rev: info["rev"] as? String, title: title)
    }
    /// What a tap needs, for a notification the app itself puts up.
    var info: [String: String] { ["project": project, "id": id] }
}
