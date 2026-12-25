import SwiftUI

/// Four icons, no words, flat on the page. The one that is open is solid on a soft pill; an amber dot says something waits
/// on you, never how much. Each keeps its name for VoiceOver.
struct TabBar: View {
    @Binding var tab: AppTab
    let needsYou: Bool
    /// The room the phone keeps at its bottom edge, which the pills reach a little way into.
    let bottom: CGFloat

    var body: some View {
        HStack(spacing: 0) {
            ForEach(AppTab.allCases) { t in
                let on = t == tab, dot = Self.dot(on: t, needsYou: needsYou)
                Button { tab = t } label: {
                    icon(t, on)
                        .overlay(alignment: .topTrailing) { if dot { Circle().fill(Color.sun).frame(width: 9, height: 9).padding(2).background(on ? Color.pill : .canvas, in: .circle).offset(x: 6, y: -5) } }
                        .frame(width: 66, height: 41).background { if on { Capsule().fill(Color.pill) } }
                        .frame(maxWidth: .infinity, minHeight: 49).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(t.rawValue).accessibilityValue(dot ? "Something waits for you" : "").accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 31).padding(.top, 4).padding(.bottom, max(4, bottom - 12.5))
        .background(Color.canvas)
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isTabBar)
    }

    /// Everything that waits is on Product (its For you), so that is the only tab with a dot, open or not.
    static func dot(on tab: AppTab, needsYou: Bool) -> Bool { tab == .product && needsYou }

    @ViewBuilder private func icon(_ t: AppTab, _ on: Bool) -> some View {
        if on {
            ZStack { Icon(t.icon + "-solid", 23); if t != .metrics { Icon(t.icon + "-cut", 23).foregroundStyle(Color.pill) } }.foregroundStyle(Color.ink)
        } else { Icon(t.icon, 23).foregroundStyle(Color.faint) }
    }
}
