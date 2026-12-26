import SwiftUI

/// For you, floating: the board's yellow, as Liquid Glass. The cards come out of it, and it is as wide as they are while they are out.
struct ForYouButton: View {
    let count: Int
    /// The width it has over the cards, and whether they are out.
    var open: CGFloat?
    var out = false
    let action: () -> Void
    @Environment(Session.self) private var session
    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                Icon("st-stack", 19)
                Text("For you").font(.inter(15, .semibold)).lineLimit(1).fixedSize()
                Text("\(max(1, count))").font(.inter(12, .semibold)).monospacedDigit().contentTransition(.numericText()).frame(minWidth: 24, minHeight: 24).background(Color.onYellow.opacity(0.16), in: .capsule)
                    .opacity(count == 0 ? 0 : 1) // the last one was answered, and it is on its way out: its 1 fades, and never turns into a 0
            }
            .foregroundStyle(Color.onYellow).padding(.leading, 15).padding(.trailing, 12).frame(width: open, height: 48, alignment: .leading)
            .overlay(alignment: .trailing) { Icon("chevron-down", 18).foregroundStyle(Color.onYellow).padding(.trailing, 12).opacity(out ? 1 : 0) }.contentShape(.capsule)
        }
        .buttonStyle(.plain).glassEffect(.regular.tint(.sun).interactive(), in: .capsule)
        .background(Color.sun.opacity(out ? 1 : 0), in: .capsule) // over the cards it is wide enough to lie on New, which would show through
        .accessibilityLabel(open == nil ? "For you, \(count) waiting" : "Close For you")
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { if open == nil { session.nav.button = $0 } }
    }
}

/// The approvals that wait for Face ID, floating between the two: soft green with a check, and nothing else. It is only there while some wait.
/// How it comes is for who places it to say: a transition of its own would grow from where it is laid out, not from where an offset puts it.
struct ApprovalsButton: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    var body: some View {
        Button { session.nav.sheet = .approvals } label: { Icon("check", 20).foregroundStyle(Color.onSoft).frame(width: 48, height: 48).contentShape(.circle) }
            .buttonStyle(.plain).glassEffect(.regular.tint(.soft).interactive(), in: .circle).glassEffectTransition(.materialize)
            .accessibilityLabel(Approvals.wait(session.nav.desk.approvals.places(in: board))).accessibilityHint("Opens the list")
    }
}

/// New, floating: the add button's cream, as Liquid Glass. The add window grows out of it, and it is not there meanwhile.
struct NewButton: View {
    @Environment(Session.self) private var session
    @State private var place: CGRect?
    var body: some View {
        let adding = session.nav.adding
        Button { adding.press(from: place) } label: { Self.words.opacity(adding.open ? 0 : 1).padding(.leading, 15).padding(.trailing, 19).frame(height: 48).contentShape(.capsule) }
            // the container it is in draws the glass, whatever the button's opacity
            .buttonStyle(.plain).glassEffect(adding.open ? .identity : .regular.tint(.cream).interactive(), in: .capsule).glassEffectTransition(.identity)
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { place = $0 }
    }
    static var words: some View { HStack(spacing: 7) { Icon("plus", 18); Text("New").font(.inter(15, .semibold)) }.foregroundStyle(Color.onYellow) }
}
