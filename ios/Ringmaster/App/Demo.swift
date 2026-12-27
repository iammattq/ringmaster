#if DEBUG
import SwiftUI

/// `-demo <name>`: the app plays a recording by itself, since nothing can press the Mac's simulator. It sets the state a
/// press sets, inside the same animation, so what is seen is the app's own drawing; the timing is this script's.
@MainActor
enum Demo {
    static func play(_ name: String, _ session: Session) async {
        if await shown(name, session) { return }
        await wait(3.2) // the launch screen has faded by then
        mark("start")
        switch name {
        case "switch": for page in [Page.build, .ideas, .build] { session.nav.turn(to: page); await wait(1.4) }
        case "tabs": for tab in [AppTab.knowledge, .metrics, .settings, .product] { session.nav.tab = tab; await wait(1) }
        case "add": session.nav.adding.press(from: nil); repeat { await wait(0.2) } while session.nav.adding.open; await wait(0.8); session.nav.adding.press(from: nil); await wait(6)
        case "new": session.nav.new(); await wait(3)
        case "menu": session.nav.menu = true; await wait(1.8); session.nav.menu = false; await wait(0.8)
        case "map-move", "map-pinch": await wait(9) // Product/Map/MapDemo.swift plays them
        case "ideas": await wait(1); session.nav.new(); await wait(2); session.nav.chat = false; await wait(1.2); session.nav.open(idea: "Q14"); await wait(1.6); session.nav.chat = false; await wait(1.4)
        case "card-chat": await wait(19) // Sheets/CardChat.swift writes, and sends the note
        case "answer": await wait(15) // Ideas/Played.swift does the pressing
        case "guide": // read, then queued: what its Queue sends
            guard let board = session.board, let idea = board.state?.ideas?.first(where: { $0.id == "Q9" }), let its = board.state?.questions?.first(where: { $0.id == "Q9" })?.guides.last, let digest = its.guide.digest else { return }
            await wait(1.6); _ = await session.nav.answers.press(.guide(.queue, idea: idea.id, on: its.on, digest: digest), at: StudyDesk.key(idea.id, "guide-" + its.on, in: board.project), "", idea: idea.id, on: board) { _ in }
            await wait(1.8); withAnimation(.snappy(duration: 0.2)) { session.nav.talk.lists[IdeaChat.Talk.key(idea, in: board.project)] = true }; await wait(2.4)
        case "approve": // two pressed on their cards, one taken out, the other sent
            guard let board = session.board else { return }
            let desk = session.nav.desk
            await wait(0.6); await Approvals.press("D-14", desk, board); await wait(1.6); await Approvals.press("L-T39", desk, board); await wait(1.8)
            session.nav.sheet = .approvals; await wait(2)
            if let look = desk.approvals.entries(in: board.project).last { desk.approvals.take(look, in: board.project) }
            await wait(1.6); await desk.approve(board); await wait(2)
        case "sign-in": // with `-scan <what the code says>`: tools/sign-in.sh
            for _ in 0..<80 where session.connect.phase != .connected { await wait(0.25) }
            await wait(1.4); session.connect.open(); await wait(2.4)
            session.nav.sheet = .foryou; await wait(14)
        default: break
        }
        mark("end")
    }
    /// The states of the sentence and of the queue that the sample isn't in: put there at once and left, for a picture.
    private static func shown(_ name: String, _ session: Session) async -> Bool {
        guard ["now-long", "now-old", "now-server", "queue", "alarm", "alarm-silenced", "alarm-server", "joined"].contains(name) else { return false }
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
        case "joined": // a real one, on the sample
            _ = try? await board.press(.join("Q9", into: "Q14"), item: "Q9"); return true
        default:
            state.queueCards?["T47"]?.wait = .init(on: "cards", cards: ["T39", "T42", "T48"])
            state.queueCards?["T48"]?.wait = .init(on: "cards", cards: ["T41", "T40"])
            state.queueCards?["T49"]?.wait = .init(on: "you")
            state.queueCards?["T46"]?.title = "Remind me to log a hike the day after, with the places I stopped at and the photos I took there"
        }
        if name != "now-old" { board.take(state, board.project) }
        if name.hasPrefix("alarm") { session.nav.item = "W-3" }
        return true
    }
    private static func mark(_ s: String) { print("MARK \(s) \(Date().timeIntervalSince1970)"); fflush(stdout) }
    private static func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
}
#endif
