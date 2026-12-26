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
                Text("\(count)").font(.inter(12, .semibold)).monospacedDigit().contentTransition(.numericText()).frame(minWidth: 24, minHeight: 24).background(Color.onYellow.opacity(0.16), in: .capsule)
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

/// New, floating: the add button's cream, as Liquid Glass.
struct NewButton: View {
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 7) { Icon("plus", 18); Text("New").font(.inter(15, .semibold)) }
                .foregroundStyle(Color.onYellow).padding(.leading, 15).padding(.trailing, 19).frame(height: 48).contentShape(.capsule)
        }
        .buttonStyle(.plain).glassEffect(.regular.tint(.cream).interactive(), in: .capsule)
    }
}
