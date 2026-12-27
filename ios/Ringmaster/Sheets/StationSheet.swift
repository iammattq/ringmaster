import SwiftUI

/// A tapped station of the Flow map: every card at it with its way so far, or the versions it holds. A card opens over the
/// list, which stays where it was.
struct StationSheet: View {
    @Environment(Board.self) private var board
    let name: String
    @State private var feed: FlowFeed?
    @State private var noHistory = false
    private enum Page: Equatable { case card(String), release(ReleaseView) }
    @State private var page: Page?

    var body: some View {
        ZStack {
            Sheet(title: name) { if let i = WaySign.stations.firstIndex(of: name), let s = board.state { Holds(station: i, state: s, held: StationCards(s, feed: feed, now: board.now), feed: feed, noHistory: noHistory, release: { if let v = ReleaseView(s.releases) { show(.release(v)) } }) { show(.card($0)) } } else { Quiet("The board has no station by this name.") } }
                .accessibilityHidden(page != nil)
            if let page {
                Sheet(title: title(page)) {
                    VStack(alignment: .leading, spacing: 16) {
                        Button { show(nil) } label: { HStack(spacing: 4) { Icon("chevron-right", 16).rotationEffect(.degrees(180)); Text(name).font(.inter(15)) }.foregroundStyle(Color.muted).frame(minHeight: 44).contentShape(.rect) }
                            .buttonStyle(.plain).accessibilityLabel("Back to \(name)")
                        switch page {
                        case .card(let id): if let info = board.state.flatMap({ CardInfo(id, in: $0, now: board.now) }) { CardDetails(card: info, way: feed?.cards[id], noHistory: noHistory) { show(nil) } } else { Quiet("This card isn’t on the board any more.") }
                        case .release(let v): ReleasePage(view: v) { show(nil) }
                        }
                    }
                }
                .background(Color.section).transition(.move(edge: .trailing))
            }
        }
        .onEachRead(board) {
            if Launch.on("release"), page == nil, let v = ReleaseView(board.state?.releases) { page = .release(v) }
            do { feed = try await board.source.flow(project: board.project, ids: []); noHistory = false } catch is CancellationError {} catch { noHistory = feed == nil }
        }
    }
    private func title(_ page: Page) -> String { switch page { case .card(let id): id; case .release(let v): "Release \(v.version)" } }
    private func show(_ next: Page?) { withAnimation(.snappy(duration: 0.28)) { page = next } }
}

private struct Holds: View {
    @Environment(Board.self) private var board
    let station: Int, state: BoardState, held: StationCards, feed: FlowFeed?, noHistory: Bool
    let release: () -> Void
    let open: (String) -> Void
    private var plan: VersionPlan { held.plan }
    private var rows: [StationRow] { held.rows[station] }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if station != 8 || plan.live != nil { Text(VersionPlan.cards(rows.count)).font(.inter(14)).foregroundStyle(Color.muted).padding(.bottom, -12) }
            // the queue's cards have no history here: each one's own sheet has it
            if noHistory, station != 0 { Quiet("History unavailable") }
            switch station {
            case 0: if rows.isEmpty { Quiet("No cards here.") } else { QueuedList(cards: rows.map { QueuedCard($0, in: state, now: board.now) }, open: open) }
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
        if !some.isEmpty { StationList(rows: some, feed: feed, state: state, open: open) }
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
                if !live.lines.isEmpty { Fold(VersionPlan.cards(live.lines.count)) { list(live.tag) } }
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
                        if !t.lines.isEmpty { StationList(rows: StationCards.rows(of: t), feed: feed, state: state, open: open) }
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

private struct StationList: View {
    let rows: [StationRow], feed: FlowFeed?, state: BoardState
    let open: (String) -> Void
    @Environment(Board.self) private var board
    var body: some View { Rows { ForEach(rows) { row($0) } } }
    private func row(_ r: StationRow) -> some View {
        let opens = r.card.flatMap { r.info ?? CardInfo($0, in: state, now: board.now) } != nil, way = r.card.flatMap { feed?.cards[$0] }
        return VStack(alignment: .leading, spacing: 0) {
            Button { if let id = r.card { open(id) } } label: {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 5) {
                        if r.card != nil || !r.age.isEmpty {
                            HStack(spacing: 8) {
                                if let id = r.card { Text(id).font(.inter(13, .medium)).foregroundStyle(Color.ink) }
                                Text([r.member, r.age].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")).font(.inter(13)).foregroundStyle(Color.muted)
                            }
                            .monospacedDigit()
                        }
                        Text(r.title).font(.inter(16)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                        if let c = r.info, c.line != nil || c.stop?.tone == .red { CardLines(card: c) } else if !r.wait.isEmpty { Text(r.wait).font(.inter(14)).foregroundStyle(Color.muted) }
                    }
                    Spacer(minLength: 0)
                    if opens { Icon("chevron-right", 16).foregroundStyle(Color.faint) }
                }
                .padding(.horizontal, 14).padding(.vertical, 12).contentShape(.rect)
            }
            .buttonStyle(.plain).disabled(!opens).accessibilityElement(children: .combine).accessibilityHint(opens ? "Shows its details" : "")
            if let way, !way.isEmpty { Fold("History · \(way.returns)", open: Launch.on("history")) { WayLines(way: way) }.padding(.horizontal, 14).padding(.top, -10).padding(.bottom, 2) }
        }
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
    let way: CardHistory
    var body: some View { VStack(alignment: .leading, spacing: 8) { ForEach(Array(way.way.enumerated()), id: \.offset) { WayLine(sign: $0.element) } } }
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
