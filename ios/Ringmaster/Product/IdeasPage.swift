import SwiftUI

/// Two panels to swipe between: the ideas, and the chat of one. It opens on the chat, with nothing picked.
struct IdeasPage: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @FocusState private var typing: Bool
    @FocusState private var searching: Bool

    var body: some View {
        @Bindable var nav = session.nav
        ScrollView(.horizontal) {
            HStack(spacing: 0) {
                IdeaList(searching: $searching).containerRelativeFrame(.horizontal).id(Nav.Panel.list).accessibilityHidden(nav.panel != .list)
                IdeaChat(typing: $typing).containerRelativeFrame(.horizontal).id(Nav.Panel.chat).accessibilityHidden(nav.panel != .chat)
            }
            .scrollTargetLayout()
        }
        .scrollTargetBehavior(.paging).scrollIndicators(.hidden).defaultScrollAnchor(nav.panel == .list ? .leading : .trailing, for: .initialOffset)
        .scrollPosition(id: Binding { nav.panel } set: { if let p = $0 { nav.panel = p } })
        .background(Color.canvas)
        .onChange(of: typing || searching) { nav.typing = typing || searching }
        .onChange(of: nav.asked, initial: true) { if nav.asked { nav.asked = false; Task { typing = true } } } // once the box is on screen
        .onDisappear { nav.typing = false }
        // the box keeps its words, not the keyboard, when another page, panel or tab is opened
        .onChange(of: nav.panel) { if nav.panel == .list { typing = false } else { searching = false } }
        .onChange(of: nav.page) { if nav.page != .ideas { rest() } }.onChange(of: nav.tab) { if nav.tab != .product { rest() } }
        .onChange(of: nav.menu) { if nav.menu { rest() } }.onChange(of: nav.sheet) { if nav.sheet != nil { rest() } }
    }
    private func rest() { typing = false; searching = false }
}

/// The For you stack at rest: its top card's first line, and the edges of the ones behind.
struct ForYouPeek: View {
    let first: Waiting
    let count: Int
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Icon("st-stack", 20).foregroundStyle(Color.amber)
                VStack(alignment: .leading, spacing: 4) {
                    Text("For you").font(.inter(12, .medium)).foregroundStyle(Color.amber)
                    Text(first.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                }
                Spacer(minLength: 0)
                Text("\(count)").font(.inter(12, .semibold)).monospacedDigit().foregroundStyle(Color.onYellow).frame(minWidth: 24, minHeight: 24).background(Color.sun, in: .capsule)
            }
            .padding(.horizontal, 16).frame(minHeight: 68)
            .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.amber, lineWidth: 1.5) }
            .background(alignment: .top) { if count > 1 { edge(1) } }.background(alignment: .top) { if count > 2 { edge(2) } }.padding(.top, 14).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityLabel("For you, \(count) waiting. First: \(first.title)")
    }
    private func edge(_ i: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 8).fill(Color.card).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.amber.opacity(0.6 / i), lineWidth: 1.5) }.frame(height: 40).padding(.horizontal, 10 * i).offset(y: -7 * i)
    }
}
