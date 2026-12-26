#if DEBUG
import SwiftUI

/// `-demo <name>`: the app plays a recording by itself, since nothing can press the Mac's simulator. It sets the state a
/// press sets, inside the same animation, so what is seen is the app's own drawing; the timing is this script's.
@MainActor
enum Demo {
    static func play(_ name: String, _ session: Session) async {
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
        case "answer": await wait(15) // Ideas/Played.swift does the pressing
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
    private static func mark(_ s: String) { print("MARK \(s) \(Date().timeIntervalSince1970)"); fflush(stdout) }
    private static func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
}
#endif
