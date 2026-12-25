import SwiftUI

/// For you, floating: the board's yellow, as Liquid Glass.
struct ForYouButton: View {
    let count: Int
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 9) {
                Icon("st-stack", 19)
                Text("For you").font(.inter(15, .semibold))
                Text("\(count)").font(.inter(12, .semibold)).monospacedDigit().frame(minWidth: 24, minHeight: 24).background(Color.onYellow.opacity(0.16), in: .capsule)
            }
            .foregroundStyle(Color.onYellow).padding(.leading, 15).padding(.trailing, 12).frame(height: 48).contentShape(.capsule)
        }
        .buttonStyle(.plain).glassEffect(.regular.tint(.sun).interactive(), in: .capsule).accessibilityLabel("For you, \(count) waiting")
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
