import SwiftUI

/// The header, the same on every tab: the menu, the project, and the usage rings. Flat on the page.
struct Header: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    var body: some View {
        let nav = session.nav, tops = board.usage?.tops(now: board.now) ?? []
        HStack(spacing: 0) {
            Button { nav.menu = true } label: { Icon("menu", 22).frame(width: 44, height: 44).contentShape(.rect) }.accessibilityLabel("Menu")
            Rectangle().fill(Color.lineStrong).frame(width: 1, height: 22)
            Button { nav.sheet = .projects } label: {
                HStack(spacing: 8) {
                    if let mark = board.othersMark { StatusRing(state: mark, size: 17) }
                    Text(board.project).font(.inter(16, .semibold)).lineLimit(1)
                    Icon("chevron-down", 16).foregroundStyle(Color.muted)
                }
                .padding(.horizontal, 13).frame(height: 44).contentShape(.rect)
            }
            .accessibilityLabel("Project, \(board.project)").accessibilityValue(board.othersMark == .waiting ? "Another project waits for you" : "")
            Spacer(minLength: 8)
            if !tops.isEmpty {
                Button { nav.sheet = .usage } label: { HStack(spacing: 6) { ForEach(tops) { UsageRing(used: $0.limit.percent, size: 19) } }.padding(.horizontal, 4).frame(height: 44).contentShape(.rect) }
                    .accessibilityLabel("Usage: " + tops.map { "\($0.name) \(Self.percent($0.limit.percent))" }.joined(separator: ", "))
            }
        }
        .foregroundStyle(Color.ink).buttonStyle(.plain).padding(.leading, 8).padding(.trailing, 12)
    }
    static func percent(_ p: Double) -> String { "\(Int((p * 100).rounded()))%" }
}

/// Said under the header, and under a chat's own bar, which has no header.
struct OfflineLine: View {
    @Environment(Board.self) private var board
    var body: some View { if board.offline { Text("Offline, reconnecting…").font(.inter(13)).foregroundStyle(Color.amber).padding(.horizontal, 20) } }
}

/// The header with what a page puts under it (Product's switch), on the page's own ground; the page stops under it.
struct Bar<Under: View>: ViewModifier {
    @Environment(Board.self) private var board
    @ViewBuilder let under: Under
    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Header()
                OfflineLine()
                under
            }
            .padding(.bottom, 8).frame(maxWidth: .infinity, alignment: .leading).background { Color.canvas.ignoresSafeArea() }
        }
        .scrollEdgeEffectHidden(true, for: .top)
    }
}
extension View {
    func bar(@ViewBuilder _ under: () -> some View = { EmptyView() }) -> some View { modifier(Bar(under: under)) }
}

/// A page of cards under the header: Knowledge, Metrics and Settings.
struct TabPage<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text(title).font(.inter(22, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                content
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24).frame(maxWidth: .infinity, alignment: .leading)
        }
        .bar().background(Color.canvas)
    }
}

/// A page the app doesn't have yet, on a real board: said plainly, never filled with sample data.
struct NotYet: View {
    let what: String
    var body: some View {
        BrandCard {
            VStack(alignment: .leading, spacing: 6) {
                Text("Not in the app yet").font(.inter(16, .medium)).foregroundStyle(Color.ink)
                Text(what).font(.inter(14)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
