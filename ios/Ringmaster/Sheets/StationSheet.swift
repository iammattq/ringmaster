import SwiftUI

/// A tapped station of the Flow map: every card at it with its way so far, or the versions it holds. A card opens over the
/// list, which stays where it was.
struct StationSheet: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session: Session?
    let name: String
    @State private var feed: FlowFeed?
    @State private var noHistory = false
    private enum Page: Equatable { case row(StationRow, name: String), release(ReleaseView) }
    @State private var page: Page?

    var body: some View {
        ZStack {
            Sheet(title: name) { if let i = WaySign.stations.firstIndex(of: name), let s = board.state { Holds(station: i, state: s, held: StationCards(s, feed: feed, now: board.now), feed: feed, release: { if let v = ReleaseView(s.releases) { show(.release(v)) } }) { show(.row($0, name: $1)) } } else { Quiet("The board has no station by this name.") } }
                .accessibilityHidden(page != nil)
            if let page {
                Sheet(title: title(page)) {
                    VStack(alignment: .leading, spacing: 16) {
                        Button { show(nil) } label: { HStack(spacing: 4) { Icon("chevron-right", 16).rotationEffect(.degrees(180)); Text(name).font(.inter(15)) }.foregroundStyle(Color.muted).frame(minHeight: 44).contentShape(.rect) }
                            .buttonStyle(.plain).accessibilityLabel("Back to \(name)")
                        switch page {
                        case .row(let row, _): if let s = board.state { StopPage(was: row, state: s, held: StationCards(s, feed: feed, now: board.now), feed: feed, noHistory: noHistory) { show(nil) } }
                        case .release(let v): ReleasePage(view: v) { show(nil) }
                        }
                    }
                }
                .background(Color.section).transition(.move(edge: .trailing))
            }
        }
        .onChange(of: page != nil, initial: true) { session?.nav.inStation = page != nil }.onDisappear { session?.nav.inStation = false }
        .onEachRead(board) {
            if Launch.on("release"), page == nil, let v = ReleaseView(board.state?.releases) { page = .release(v) }
            do { feed = try await board.source.flow(project: board.project, ids: []); noHistory = false } catch is CancellationError {} catch { noHistory = feed == nil }
        }
    }
    private func title(_ page: Page) -> String { switch page { case .row(_, let name): name; case .release(let v): "Release \(v.version)" } }
    private func show(_ next: Page?) { if next == nil, session?.nav.closesStation() == true { return }; withAnimation(.snappy(duration: 0.28)) { page = next } }
}

private struct Holds: View {
    @Environment(Board.self) private var board
    let station: Int, state: BoardState, held: StationCards, feed: FlowFeed?
    let release: () -> Void
    /// A row, and its page's title.
    let open: (StationRow, String) -> Void
    private var plan: VersionPlan { held.plan }
    private var rows: [StationRow] { held.rows[station] }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if station != 8 || plan.live != nil { Text(VersionPlan.cards(rows.count)).font(.inter(14)).foregroundStyle(Color.muted).padding(.bottom, -12) }
            switch station {
            case 5:
                if rows.isEmpty, plan.later.isEmpty { Quiet("No cards here.") }
                list(nil)
                ForEach(plan.later, id: \.version) { planned($0) }
            case 6: if let next = plan.next { planned(next, isNext: true) } else { Quiet("Nothing to release.") }
            case 7:
                if plan.waiting.isEmpty { Quiet("Nothing to deploy.") }
                ForEach(plan.waiting, id: \.tag) { t in
                    VStack(alignment: .leading, spacing: 12) { TagHead(tag: t, pill: "tagged" + (t.date.flatMap(CardInfo.day).map { " " + $0 } ?? "")); Fold("Release notes") { VersionNotes(version: t.tag) }; list(t.tag) }
                }
            case 8: prod
            default:
                if station == 4 { landing }
                if rows.isEmpty { Quiet("No cards here.") } else { list(nil) }
            }
        }
    }

    @ViewBuilder private func list(_ version: String?) -> some View {
        let some = rows.filter { $0.version == version }
        if !some.isEmpty { cards(some) }
    }
    private func cards(_ rows: [StationRow]) -> some View {
        let cards = rows.map { QueuedCard($0, at: station, in: state, now: board.now) }
        return QueuedList(cards: cards) { id in if let row = rows.first(where: { $0.id == id }) { open(row, row.card ?? (row.landed == nil ? id : "Finished work")) } }
    }
    @ViewBuilder private var landing: some View {
        if let words = state.landing { Quiet(words) }
        if let last = feed?.last { WayLine(sign: WaySign(4, .info, last.outcome, last.at)) }
    }
    private func planned(_ g: DoneGroup, isNext: Bool = false) -> some View {
        let v = state.releases?.versions?.first { $0.version == g.version }
        let releasing = v?.go != nil || (isNext && state.releases?.cut?.go != nil)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    VersionHead(name: g.version ?? "", pill: VersionPlan.pill(v, releasing: releasing))
                    Text(VersionPlan.cards(g.count)).font(.inter(14)).foregroundStyle(Color.muted)
                }
                Spacer(minLength: 8)
                if isNext { Button("Release…", action: release).buttonStyle(GoButton()).disabled(releasing || state.releases?.cut == nil) }
            }
            list(g.version)
        }
    }
    @ViewBuilder private var prod: some View {
        if let live = plan.live {
            VStack(alignment: .leading, spacing: 16) {
                TagHead(tag: live, pill: "deployed " + (live.deploy?.deployedAt.flatMap(CardInfo.day) ?? ""))
                VersionNotes(version: live.tag)
                if !live.lines.isEmpty { Fold(VersionPlan.cards(live.lines.count), open: Launch.on("lines")) { list(live.tag) } }
            }
        } else { Quiet(plan.deploy != nil ? "Nothing deployed yet." : "Which version is in production isn’t recorded: this project has no deploy command.") }
        if !plan.past.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text("Past versions").font(.inter(16, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                ForEach(plan.past, id: \.tag) { t in
                    Fold([t.tag, VersionPlan.cards(t.lines.count), t.deploy?.deployedAt.flatMap(CardInfo.day).map { "deployed \($0)" } ?? t.date.flatMap(CardInfo.day).map { "tagged \($0)" }].compactMap(\.self).joined(separator: " · ")) {
                        if let h = t.heading { Quiet(h) }
                        if plan.deploy?.next?.version == t.tag { DeployActions(version: t.tag) }
                        Fold("Release notes") { VersionNotes(version: t.tag) }
                        if !t.lines.isEmpty { cards(StationCards.rows(of: t, in: state, now: board.now)) }
                    }
                }
            }
        }
    }
}

struct VersionHead: View {
    let name: String, pill: String
    var body: some View {
        HStack(spacing: 10) { Text(name).font(.inter(20, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader); Pill(text: pill) }
    }
}

/// A tagged version: its number, when, what it is about, and where its deploy stands.
private struct TagHead: View {
    let tag: VersionPlan.Tag, pill: String
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            VersionHead(name: tag.tag, pill: pill)
            if let h = tag.heading { Text(h).font(.inter(15)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true) }
            Text(VersionPlan.cards(tag.lines.count)).font(.inter(14)).foregroundStyle(Color.muted)
            DeployActions(version: tag.tag).padding(.top, 8)
        }
    }
}

struct DeployLine: View {
    let words: Releases.Deploy.At.Words
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if words.tone == .done { Icon("check", 14) }
            Text(words.text).font(.inter(14)).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(words.tone == .done ? Color.good : words.tone == .failed ? .red : .muted)
    }
}

/// A row's own page: its card's details with what the row leaves out, or a landed line's words in full.
private struct StopPage: View {
    let was: StationRow, state: BoardState, held: StationCards, feed: FlowFeed?, noHistory: Bool
    let close: () -> Void
    @Environment(Board.self) private var board
    /// The card whose chat is open, over its page: closing it is back here.
    @State private var chat: String?
    var body: some View { page.sheet(isPresented: Binding { chat != nil } set: { if !$0 { chat = nil } }) { if let chat { talk(chat) } } }
    private func talk(_ id: String) -> some View {
        NavigationStack { CardChatPage(id: id) { chat = nil }.containerBackground(Color.section, for: .navigation) }
            .tint(.ink).presentationDragIndicator(.visible).presentationBackground(Color.section)
    }
    @ViewBuilder private var page: some View {
        // a card that has moved on since is found at its new stop
        let at = held.row(was, in: state, now: board.now), facts = at.map { $0.row.facts(at: $0.station, in: state, now: board.now) } ?? []
        if let card = at?.row.shown ?? was.card.flatMap({ CardInfo($0, in: state, now: board.now) }) { CardDetails(card: card, facts: facts, way: feed?.cards[card.id], noHistory: noHistory, chat: CardChatRow(id: card.id, chat: state.cardChats?[card.id]) { chat = card.id }, close: close) }
        else if let at { LineDetails(row: at.row, title: at.row.text ?? QueuedCard(at.row, at: at.station, in: state, now: board.now).title, facts: facts, way: at.row.card.flatMap { feed?.cards[$0] }, noHistory: noHistory) }
        else { Quiet("This card isn’t on the board any more.") }
    }
}

/// Words that open what is under them.
struct Fold<Content: View>: View {
    let title: String
    @State private var open: Bool
    @ViewBuilder let content: Content
    init(_ title: String, open: Bool = false, @ViewBuilder content: () -> Content) { self.title = title; _open = State(initialValue: open); self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button { withAnimation(.snappy(duration: 0.2)) { open.toggle() } } label: {
                HStack(spacing: 6) { Text(title).font(.inter(14)).multilineTextAlignment(.leading); Icon("chevron-down", 14).rotationEffect(.degrees(open ? 180 : 0)) }.foregroundStyle(Color.muted).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityValue(open ? "Open" : "Closed")
            if open { VStack(alignment: .leading, spacing: 12) { content }.padding(.bottom, 12) }
        }
    }
}

struct WayLines: View {
    @Environment(Board.self) private var board
    let way: CardHistory
    var body: some View { VStack(alignment: .leading, spacing: 8) { ForEach(Array(way.way(without: board.state?.leftOut ?? []).enumerated()), id: \.offset) { WayLine(sign: $0.element) } } }
}

/// "→ Building · Taken · Dec 24 at 10:32 AM"
struct WayLine: View {
    let sign: WaySign
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(sign.kind.mark).font(.inter(14, .medium)).foregroundStyle(color).frame(width: 16).accessibilityHidden(true)
            Text(["\(sign.place) · \(sign.label)", sign.at.flatMap(When.date)?.formatted(.dateTime.month(.abbreviated).day().hour().minute())].compactMap(\.self).joined(separator: " · "))
                .font(.inter(14)).foregroundStyle(Color.muted).monospacedDigit().fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
    private var color: Color { switch sign.kind { case .go: .good; case .stop, .back: .red; case .wait: .amber; default: .muted } }
}

/// What a version brought, from its notes file.
struct VersionNotes: View {
    private enum Got: Equatable { case loading, none, failed(String), text(String) }
    @Environment(Board.self) private var board
    let version: String
    @State private var got = Got.loading
    var body: some View {
        Group {
            switch got {
            case .loading: Quiet("Reading the release notes…")
            case .none: Quiet("\(version) has no release notes.")
            case .failed(let why): Quiet("The release notes couldn’t be read: \(why).")
            case .text(let text): MarkdownText(text)
            }
        }
        .task(id: version) {
            got = .loading
            do { got = try await board.source.notes("releases/" + version, project: board.project).map { .text(Self.body($0)) } ?? .none } catch is CancellationError {} catch BoardError.refused(let why) { got = .failed(why) } catch { got = .failed("the board didn’t answer") }
        }
    }
    /// Without the file's own header and its first heading: the sheet names the version already.
    static func body(_ file: String) -> String {
        file.replacing(/^---\n[\s\S]*?\n---\n*/, with: "", maxReplacements: 1).replacing(/^\s*# .*\n+/, with: "", maxReplacements: 1)
    }
}
