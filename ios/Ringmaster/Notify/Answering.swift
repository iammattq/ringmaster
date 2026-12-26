import Foundation

/// A notification's button, done without opening the app. A decide's or a look's is sent only for the wording the
/// notification showed (a run has no revision, here or on the web), and none that needs the designer's key; whatever stops it is said in a sentence.
enum Answering {
    /// iOS gives a button about half a minute.
    static let most = Duration.seconds(24)

    /// The board didn't answer in time: it may have it all the same.
    static let unsure = sentence(Desk.why(BoardError.noAnswer))
    /// Over the reason, in the notification that says it.
    static func heading(_ why: String, _ title: String) -> String { (why == unsure ? "Maybe not sent: " : "Not sent: ") + title }

    /// nil when the board has it, else why it wasn't done.
    static func send(_ notice: Notice, _ button: String, words: String?, to source: any NotifySource, within most: Duration = most) async -> String? {
        let press: Notice.Press
        do {
            guard let known = try notice.press(button, words: words) else { return "This app doesn’t know that button. Open it to answer." }
            press = known
        } catch { return "Say what should change, or open it to answer." }
        return await withTaskGroup(of: String?.self) { group in
            group.addTask { await send(press, notice, source) }
            group.addTask { try? await Task.sleep(for: most); return unsure }
            defer { group.cancelAll() }
            return await group.next()!
        }
    }

    private static func send(_ press: Notice.Press, _ notice: Notice, _ source: any NotifySource) async -> String? {
        do {
            switch press {
            case let .silence(key): try await source.silence(key, project: notice.project)
            case let .answer(answer):
                // the board takes an answer from a phone it has a socket with, so one is open while this goes
                let socket = Task { for await _ in source.live(project: notice.project) {} }
                defer { socket.cancel() }
                if let why = stale(answer, try await source.state(project: notice.project)) { return why }
                let press = Press.answer(answer)
                if try await source.touch(press, project: notice.project).touch { throw NeedsKey() } // it is signed in the app, where it can be read
                _ = try await source.press(press, signed: nil, project: notice.project)
            }
            return nil
        } catch is NeedsKey { return "It needs your key. Open it to finish." } catch { return sentence(Desk.why(error)) }
    }

    /// Why an answer isn't for what the board shows now.
    static func stale(_ answer: Press.Answered, _ state: BoardState) -> String? {
        guard let item = state.forYou.first(where: { $0.answers.contains(answer.id) }) else { return "It doesn’t wait for an answer any more." }
        if case .prototype = item.ask { return "Its idea takes the answer. Open it there." }
        // a look and its decide are answered together: one of them alone only when it sends the work back
        if item.answers.count > 1, item.id != answer.id || !Desk.endsPair(answer.text) { return "There’s more to it now. Open it to answer." }
        return state.cardRevs?[answer.id] == answer.rev ? nil : "It changed since. Open it to answer."
    }
    private static func sentence(_ words: String) -> String { words.prefix(1).uppercased() + words.dropFirst() }
}
