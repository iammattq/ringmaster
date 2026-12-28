#if DEBUG
import SwiftUI

/// `-demo <name>`: the app plays a recording by itself, since nothing can press the Mac's simulator. It sets the state a
/// press sets, inside the same animation, so what is seen is the app's own drawing; the timing is this script's.
@MainActor
enum Demo {
    static func play(_ name: String, _ session: Session) async {
        if name.hasPrefix("tell") { return await tell(name, session) }
        if name.hasPrefix("study") { return await study(name, session) }
        if name == "held" || name == "map-lines" { await held(session); if name == "held" { return } }
        if await shown(name, session) { return }
        await wait(3.2) // the launch screen has faded by then
        mark("start")
        switch name {
        case "switch": for page in [Page.build, .ideas, .build] { session.nav.turn(to: page); await wait(1.4) }
        case "tabs": for tab in [AppTab.knowledge, .metrics, .settings, .product] { session.nav.tab = tab; await wait(1) }
        case "add": session.nav.adding.press(from: nil); repeat { await wait(0.2) } while session.nav.adding.open; await wait(0.8); session.nav.adding.press(from: nil); await wait(6)
        case "new": session.nav.new(); await wait(3)
        case "menu": session.nav.menu = true; await wait(1.8); session.nav.menu = false; await wait(0.8)
        case "projects": // T1113: with -visited, a row pressed in the sheet and in the menu, and each opened again
            guard let board = session.board else { return }
            let press = { (name: String) in board.open(name); session.nav.menu = false; session.nav.sheet = nil } // ProjectRow's
            session.nav.sheet = .projects; await wait(1.8); press("Ledger"); await wait(1.6); session.nav.sheet = .projects; await wait(1.8); session.nav.sheet = nil; await wait(1)
            session.nav.menu = true; await wait(1.6); press("Trailhead"); await wait(1.4); session.nav.menu = true; await wait(1.6)
        case "map-move", "map-pinch", "map-come": await wait(9) // Product/Map/MapDemo.swift plays them
        case "map-lines": // T1116: Product/Map/MapDemo.swift zooms in, then the lines are switched off in Settings, and on again
            await wait(2.4)
            for on in [false, true] { session.nav.tab = .settings; await wait(2.2); session.dependencyLines = on; await wait(1); session.nav.tab = .product; await wait(1.8) }
        case "ideas": await wait(1); session.nav.new(); await wait(2); session.nav.chat = false; await wait(1.2); session.nav.open(idea: "Q14"); await wait(1.6); session.nav.chat = false; await wait(1.4)
        case "card-chat": await wait(19) // Sheets/CardChat.swift writes, and sends the note
        case "answer": await wait(15) // Ideas/Played.swift does the pressing
        case "guide": // read, then queued: what its Queue sends
            guard let board = session.board, let idea = board.state?.ideas?.first(where: { $0.id == "Q9" }), let its = board.state?.questions?.first(where: { $0.id == "Q9" })?.guides.last, let digest = its.guide.digest else { return }
            await wait(1.6); _ = await session.nav.answers.press(.guide(.queue, idea: idea.id, on: its.on, digest: digest), at: StudyDesk.key(idea.id, "guide-" + its.on, in: board.project), "", on: board)
            await wait(1.8); withAnimation(.snappy(duration: 0.2)) { session.nav.talk.lists[IdeaChat.Talk.key(idea, in: board.project)] = true }; await wait(2.4)
        case "sign-in": // with `-scan <what the code says>`: tools/sign-in.sh
            for _ in 0..<80 where session.connect.phase != .connected { await wait(0.25) }
            await wait(1.4); session.connect.open(); await wait(2.4)
            session.nav.sheet = .foryou; await wait(14)
        default: break
        }
        mark("end")
    }
    /// A small change to a card, asked in an idea's chat (T1107): `tell-guide` as it was answered before, `tell` with its button, then
    /// `tell-sent` (pressed), `tell-answered`, `tell-none`, an answer with nothing to press, and `tell-check`, while Opus reads the answer (T1108).
    private static func tell(_ name: String, _ session: Session) async {
        while session.board?.state == nil { await wait(0.05) }
        guard let board = session.board, var state = board.state else { return }
        let words = "Tell the PM: On T42, the button on a route should say “Save for offline” instead of “Download”."
        let guide = "Yes. It is one label on T42, which is being built now. Here is the guide, on one page.\n\n"
        let answer = switch name {
        case "tell-guide": Answer(at: "2026-12-24T14:41:00.000Z", text: guide + "**The offline button’s words**\n\n**Goal**\n\nThe button on a route says what it does.\n\n**Done**\n\n- The button on a route says “Save for offline”, not “Download”.", guide: .init(title: "The offline button’s words", from: guide.utf16.count, digest: "7c1e40"))
        case "tell-none": Answer(at: "2026-12-24T14:41:00.000Z", text: "It is being built now: a route saves with its map, and opens with no signal. The button on a route is next. Its pictures come to For you when it is ready.")
        default: Answer(at: "2026-12-24T14:41:00.000Z", text: "Yes. It is one label on T42, which is being built now, so it can go in there.\n\nOptions:\na. " + words)
        }
        let asked = name == "tell-none" ? "Where is Save routes offline up to?" : "On Save routes offline, can the button say “Save for offline” instead of “Download”?"
        var chat = Question(id: "Q60", at: "2026-12-24T14:40:00.000Z", text: asked, answer: answer, brainstorm: name == "tell-none" ? nil : true)
        if name == "tell-check" { chat.answer = nil; chat.activity = "Opus is checking this answer" }
        if name == "tell-sent" || name == "tell-answered" {
            let its = Question.Told(at: "2026-12-24T14:52:00.000Z", text: "Done: on T42 the button says “Save for offline” now. You’ll see it in T42’s look.")
            chat.picks = [.init(on: "Q60", option: words, make: "tell", ref: "Q60a", answers: name == "tell-answered" ? [its] : nil)]
        }
        state.questions = (state.questions ?? []) + [chat]
        // a plain question's answer is read in For you: it has no row of its own
        if name == "tell-none" { board.take(state, board.project); session.nav.show(item: "Q60"); return }
        state.ideas = [Idea(id: "Q60", title: asked, state: "active", at: "2026-12-24T14:40:00.000Z", badge: "Talking", from: "brainstorm")] + (state.ideas ?? [])
        board.take(state, board.project)
        session.nav.turn(to: .ideas); session.nav.open(idea: "Q60")
    }
    /// The busy map with five held cards (T1116), each waiting for another: `held`, and `map-lines` plays on from it.
    private static func held(_ session: Session) async {
        while session.board?.state == nil { await wait(0.05) }
        guard let board = session.board, var state = MapSample.state("busy") else { return }
        state.next = [("T46", "Remind me to log a hike", "T40"), ("T47", "Import from a GPS watch", "T42"), ("T48", "Photos on the map", "T44"), ("T49", "Metric and imperial units", "T41"), ("T51", "Share a hike with a friend", "T43")].map { id, title, on in
            state.progress?.stages[id]?.stage = .queued
            return Todo(at: "2026-12-24T08:00:00.000Z", text: title, id: id, hold: .init(reason: "after \(on) lands", after: [on], at: "2026-12-24T08:10:00.000Z"))
        }
        board.take(state, board.project)
    }
    /// Q16's answer started a prototype (T1111): `study-making`, then `study-refused`, a Make a study pressed as it started, and
    /// `study-again`, once the prototype is made and the designer wrote and was answered.
    private static func study(_ name: String, _ session: Session) async {
        while session.board?.state == nil { await wait(0.05) }
        guard let board = session.board, var state = board.state, let i = state.questions?.firstIndex(where: { $0.id == "Q16" }) else { return }
        let again = name == "study-again"
        // as the board sends it, so that an app from before a field reads it too
        let chat = """
        {"id":"Q16","at":"2026-12-24T14:10:00.000Z","text":"Can two people edit one hike?",
         "answer":{"at":"2026-12-24T14:12:00.000Z","text":"Not today: the last save wins, so one person’s changes are lost.\\n\\nI’ve started a prototype of two people editing one hike, so you can see how it would feel. It will arrive in this chat."},
         \(again ? #""thread":[{"id":"Q17","at":"2026-12-24T14:34:00.000Z","text":"Would it work with no signal?","answer":{"at":"2026-12-24T14:35:00.000Z","text":"Yes. Each phone keeps its own changes, and they are put together once both have a signal. The prototype doesn’t show that part."}}],"# : #""studySince":true,"#)
         "work":[{"id":"DW-1","kind":"prototype","title":"Two people edit one hike","name":"two-people","round":1,"at":"2026-12-24T14:12:00.000Z","state":\(again ? #""done","endedAt":"2026-12-24T14:30:00.000Z","url":"https://example.com/two-people""# : #""running""#)}]}
        """
        guard let chat = try? JSONDecoder().decode(Question.self, from: Data(chat.utf8)) else { return print("the demo's chat can't be read") }
        state.questions?[i] = chat
        await (board.source as? SampleSource)?.stands(state); board.take(state, board.project)
        guard name == "study-refused", let item = state.forYou.first(where: { $0.code == "Q16" }) else { return }
        session.nav.desk.hold = .zero; session.nav.desk.fails = .refused("That study is being made already")
        await session.nav.desk.press(.make(.study, from: "Q16", option: nil), item: item.id, label: "Make a study", on: board)
        await wait(0.8); session.nav.show(item: item.id) // back at it: the sheet had gone on to the next
    }
    /// The states of the sentence and of the queue that the sample isn't in: put there at once and left, for a picture.
    private static func shown(_ name: String, _ session: Session) async -> Bool {
        guard ["now-long", "now-old", "now-server", "queue", "alarm", "alarm-silenced", "alarm-server", "joined", "report"].contains(name) else { return false }
        while session.board?.state == nil { await wait(0.05) }
        guard let board = session.board, var state = board.state else { return true }
        switch name {
        case "now-long": state.nowLine?.text = "Some work waits for your PC: another project's timing runs have it until about 12:45 pm on Wednesday."
        case "now-old": await wait(0.3); board.hear(.down, board.project) // with SETTLE=5: it says so 3 s later
        case "now-server": state.nowLine = nil; state.queueCards = nil; state.cardTitles = nil // a board from before them
        case "alarm", "alarm-silenced", "alarm-server":
            state.watch?.runs = [Run(id: "W-3", title: "eng2 has said nothing for an hour", what: "T44 has had no new commit since 1:38 PM. It may be stuck.", commands: [])]
            if name == "alarm-silenced" { state.silences = ["Alarm:W-3": "2026-12-24T18:40:00.000Z"] }
            if name == "alarm-server" { state.silences = nil } // a board that can't silence
        case "report": // a held one's item, as core/board/feedback.mjs writes it
            state.queue.run = [Run(id: "R-21held", title: "Fieldnotes's PM reported a problem with Ringmaster", what: "Sent Dec 24, 6:00 AM. Your workers can't see it until you've looked. Write what should change, leaving out links, file names, commands and card numbers, and press Make it a task. Or press Dismiss. Its own words are on its page in In-market.", commands: [], options: ["Make it a task", "Dismiss"], auto: "feedback", feedback: "F-21")]
        case "joined": // a real one, on the sample
            _ = try? await board.press(.join("Q9", into: "Q14")); return true
        default:
            state.queueCards?["T47"]?.wait = .init(on: "cards", cards: ["T39", "T42", "T48"])
            state.queueCards?["T48"]?.wait = .init(on: "cards", cards: ["T41", "T40"])
            state.queueCards?["T49"]?.wait = .init(on: "you")
            state.queueCards?["T46"]?.title = "Remind me to log a hike the day after, with the places I stopped at and the photos I took there"
        }
        if name != "now-old" { board.take(state, board.project) }
        if name.hasPrefix("alarm") { session.nav.item = "W-3" }
        if name == "report" { session.nav.item = "R-21held" }
        return true
    }
    private static func mark(_ s: String) { print("MARK \(s) \(Date().timeIntervalSince1970)"); fflush(stdout) }
    private static func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
}
private extension SampleSource {
    /// The sample reads this from now on.
    func stands(_ state: BoardState) { board = state }
}
#endif
