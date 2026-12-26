import SwiftUI

/// Asked once, after this phone is on its board: whether it wants the notifications here, and which browser is on this
/// same phone. iOS's own question comes only after Turn on.
struct NoticesSheet: View {
    /// As tall as what it says: the browsers are there only when there are some.
    static var short: CGFloat { let n = CGFloat(min(Notices.shared.browsers.count, 3)); return n == 0 ? 280 : 390 + 64 * n }
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.dismiss) private var dismiss
    /// nil until one is pressed: what the board knew of this phone stays as it is.
    @State private var picked: [String]?
    @State private var asking = false

    var body: some View {
        let notices = session.notices, ticked = picked ?? notices.replaced
        Sheet(title: "Notifications") {
            VStack(alignment: .leading, spacing: 20) {
                Text("See what waits for you on the Lock Screen, and answer it there. They come straight from \(board.hello.computer).").font(.inter(15)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
                if !notices.browsers.isEmpty { SamePhone(browsers: notices.browsers, ticked: ticked) { id in picked = ticked.contains(id) ? ticked.filter { $0 != id } : ticked + [id] } }
                VStack(spacing: 8) {
                    Button("Turn on") { asking = true; Task { await notices.turn(true, replacing: picked); dismiss() } }.buttonStyle(BrandButton(wide: true)).disabled(asking)
                    Button("Not now") { dismiss() }.buttonStyle(BrandButton(kind: .quiet, wide: true))
                }
                Note("You can change this in Settings.")
            }
        }
    }
}

/// The approved browsers that get notifications too: the one on this phone is ticked, so that each comes once.
struct SamePhone: View {
    @Environment(Board.self) private var board
    let browsers: [Phones.Phone]
    let ticked: [String]
    let press: (String) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Rows(name: "Also on this phone?") {
                ForEach(browsers) { browser in
                    let on = ticked.contains(browser.id)
                    Button { press(browser.id) } label: {
                        Row(title: browser.name, line: browser.line(now: board.now)) { Icon(on ? "st-done" : "st-todo", 20).foregroundStyle(on ? Color.good : .faint) }.contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            Note("Tick the browser that is on this phone, so that a notification doesn’t come twice.")
        }
    }
}
