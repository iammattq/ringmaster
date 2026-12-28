import SwiftUI

/// The switch under the header, and the only way between the three. In-market is its icon and count, the count amber
/// while a report is held.
struct TabSwitch: View {
    let page: Page
    let feedback: FeedbackCounts?
    let turn: (Page) -> Void
    @Namespace private var lit
    var body: some View {
        HStack(spacing: 2) {
            ForEach(Page.allCases) { p in
                Button { turn(p) } label: {
                    Group {
                        if p == .market {
                            HStack(spacing: 5) {
                                Icon("inbox", 16)
                                if count > 0 { Text("\(count)").monospacedDigit().foregroundStyle(page == p ? Color.onMain : held > 0 ? .amber : .muted) }
                            }
                        } else { Text(p.rawValue) }
                    }
                    .font(.inter(13, .medium)).foregroundStyle(page == p ? Color.onMain : .ink)
                    .padding(.horizontal, 13).frame(minHeight: 32)
                    .background { if page == p { RoundedRectangle(cornerRadius: 7).fill(Color.main).matchedGeometryEffect(id: "lit", in: lit) } }
                    .contentShape(.rect.inset(by: -6))
                }
                .buttonStyle(.plain).accessibilityLabel(p.rawValue).accessibilityValue(p == .market && count > 0 ? "\(count) \(count == 1 ? "report" : "reports") to look at" : "")
                .accessibilityAddTraits(page == p ? .isSelected : [])
            }
        }
        .padding(4).background(Color.section, in: .rect(cornerRadius: 10))
    }
    private var held: Int { feedback?.held ?? 0 }
    private var count: Int { held + (feedback?.new ?? 0) }
}
