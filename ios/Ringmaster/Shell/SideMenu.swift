import SwiftUI

/// Behind the page, on the left: the projects, your ideas and New.
struct SideMenu: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) { Icon("logo", 22).foregroundStyle(Color.wordmark); Wordmark(height: 28) }.padding(.horizontal, 20).frame(height: 52)
            ScrollView {
                VStack(alignment: .leading, spacing: 2) {
                    heading("Projects")
                    ProjectRows(open: session.nav.menu)
                    heading("My ideas").padding(.top, 18)
                    let ideas = (board.state?.ideas ?? []).filter { $0.state != "done" }
                    if ideas.isEmpty { Text("None yet").font(.inter(14)).foregroundStyle(Color.faint).padding(.horizontal, 12) }
                    ForEach(ideas) { idea in
                        Button { session.nav.open(idea: idea.id) } label: { row(idea) }.buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 8).padding(.bottom, 80)
            }
        }
        .overlay(alignment: .bottomLeading) { NewButton().padding(.horizontal, 20).padding(.bottom, 12) }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
    private func row(_ idea: Idea) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(idea.name ?? idea.title).font(.inter(16)).foregroundStyle(Color.ink).lineLimit(1)
                Text([idea.badge ?? idea.state.capitalized, When.ago(idea.at, now: board.now)].filter { !$0.isEmpty }.joined(separator: " · ")).font(.inter(12)).foregroundStyle(Color.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
            if idea.you == true || idea.unread == true { Circle().fill(Color.amber).frame(width: 8, height: 8).accessibilityLabel("Waiting for you") }
        }
        .padding(.horizontal, 12).frame(minHeight: 56).contentShape(.rect)
    }
    private func heading(_ s: String) -> some View { Text(s).font(.inter(13, .medium)).foregroundStyle(Color.muted).padding(.horizontal, 12).frame(height: 36).accessibilityAddTraits(.isHeader) }
}

/// The projects, the last opened first (T1113), in the order they had when the list opened: no row moves while it is
/// read, pressed or on its way out. The menu is never taken off the screen, so it says when it is open.
struct ProjectRows: View {
    @Environment(Board.self) private var board
    var open = true
    @State private var order: [String]?
    var body: some View {
        VStack(spacing: 2) { ForEach(board.projects(in: order ?? board.order)) { ProjectRow(project: $0) } }
            .onAppear { if order == nil { order = board.order } }
            .onChange(of: open) { if open { order = board.order } }
            .animation(nil, value: order) // in place at once, not sliding there as the menu opens
    }
}

/// A project and where it stands, in the menu and in the switcher's sheet.
struct ProjectRow: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    let project: Project
    var body: some View {
        let here = project.name == board.project
        Button { board.open(project.name); session.nav.menu = false; session.nav.sheet = nil } label: {
            HStack(spacing: 12) {
                StatusRing(state: mark(here), size: 18)
                VStack(alignment: .leading, spacing: 3) {
                    Text(project.name).font(.inter(16, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                    Text(line(here)).font(.inter(12)).foregroundStyle(Color.muted)
                }
                Spacer(minLength: 0)
                if here { Icon("check", 18).foregroundStyle(Color.ink) }
            }
            .padding(.horizontal, 12).frame(minHeight: 56).background(here ? Color.card : .clear, in: .rect(cornerRadius: 8)).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(here ? .isSelected : [])
    }
    /// The burst is for the projects you aren't looking at: what waits in this one is on the page.
    private func mark(_ here: Bool) -> StatusRing.State { !here && (project.waiting ?? 0 > 0 || project.blocked ?? 0 > 0) ? .waiting : project.working == true ? .working : .idle }
    private func line(_ here: Bool) -> String {
        if here, let building = board.state?.count(at: .building), building > 0 { return "\(building) building" }
        if let n = project.waiting, n > 0 { return "\(n) waiting for you" }
        if let n = project.blocked, n > 0 { return "\(n) blocked" }
        return project.working == true ? "Working" : "Nothing running"
    }
}
