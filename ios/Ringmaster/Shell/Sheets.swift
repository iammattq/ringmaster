import SwiftUI

struct BoardSheet: View {
    @Environment(Board.self) private var board
    let kind: Nav.Sheet
    @State private var detent: PresentationDetent
    @State private var opened: PresentationDetent
    init(kind: Nav.Sheet) { self.kind = kind; _detent = State(initialValue: Self.first(kind)); _opened = State(initialValue: Self.first(kind)) }
    private static func first(_ kind: Nav.Sheet) -> PresentationDetent {
        switch kind { case .projects, .usage: .height(320); case .notices: .height(NoticesSheet.short); case .card: Launch.on("details") ? .large : .height(CardSheet.short); case .approvals: .medium; case .foryou, .station, .chat: .large }
    }
    private var detents: Set<PresentationDetent> { [opened, .large] }
    var body: some View {
        Group {
            switch kind {
            case .projects: Sheet(title: "Projects") { VStack(spacing: 2) { ForEach(board.projects) { ProjectRow(project: $0) } }.padding(.horizontal, -8) }
            case .usage: Sheet(title: "Usage") { VStack(spacing: 0) { ForEach(board.usage?.tops(now: board.now) ?? []) { usage($0) } } }
            case .foryou: ForYouStack()
            case .approvals: ApprovalsSheet()
            case .notices: NoticesSheet()
            case .card(let id): CardSheet(id: id, opened: Launch.on("details")) { detent = .large }
            case .chat(let id): CardSheet(id: id, chat: true)
            case .station(let name): StationSheet(name: name)
            }
        }
        .tint(.ink)
        .presentationDetents(detents, selection: $detent).presentationDragIndicator(.visible).presentationBackground(Color.section)
    }
    private func usage(_ top: Usage.Top) -> some View {
        HStack(spacing: 14) {
            UsageRing(used: top.limit.percent, size: 30)
            VStack(alignment: .leading, spacing: 3) {
                Text(top.name).font(.inter(16, .medium)).foregroundStyle(Color.ink)
                if let left = top.limit.resetsAt.flatMap({ When.left($0, now: board.now) }) { Text("Resets in \(left)").font(.inter(13)).foregroundStyle(Color.muted) }
            }
            Spacer()
            Text("\(Header.percent(top.limit.percent)) · \(top.limit.title)").font(.inter(14)).monospacedDigit().foregroundStyle(top.limit.percent >= 0.9 ? Color.red : .muted)
        }
        .frame(minHeight: 64).accessibilityElement(children: .combine)
    }
}

/// A sheet's name, its way out and what is in it.
struct Sheet<Content: View>: View {
    let title: String
    @ViewBuilder var content: Content
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(title).font(.inter(18, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { dismiss() } label: { Icon("x", 20).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close")
            }
            .padding(.leading, 20).padding(.trailing, 8).padding(.top, 16)
            ScrollView { content.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 24).frame(maxWidth: .infinity, alignment: .leading) }.scrollBounceBehavior(.basedOnSize)
        }
    }
}
