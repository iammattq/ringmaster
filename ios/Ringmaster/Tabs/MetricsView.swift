import SwiftUI

/// Metrics, as the web's (board/src/metrics/Metrics.tsx): each release's figures, or a month of days.
struct MetricsView: View {
    enum Side: String, CaseIterable { case releases = "Releases", month = "Month" }
    @Environment(Board.self) private var board
    @State private var side: Side = Launch.text("metrics") == "month" ? .month : .releases
    var body: some View {
        ScrollViewReader { page in
            TabPage(title: "Metrics") {
                Switch(all: Side.allCases, name: \.rawValue, picked: $side)
                if side == .month { MonthPage() } else if let state = board.state { ReleasesPage(state: state) } else { Text("Reading the board…").font(.inter(15)).foregroundStyle(Color.muted) }
            }
            .task { // a picture further down the page
                let at = Launch.text("at")
                if !at.isEmpty { try? await Task.sleep(for: .seconds(1)); page.scrollTo(at, anchor: .top) }
            }
        }
    }
}

extension String {
    /// A part's name as a launch argument can say it: "Latest release, v1.4.0" is latest-release-v1-4-0.
    var anchor: String { lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: "-") }
}

/// A part of the page: its name, what it is of, and its card.
struct Part<Content: View>: View {
    let title: String
    var aside = ""
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(.inter(14, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader)
                if !aside.isEmpty { Text(aside).font(.inter(13)).foregroundStyle(Color.faint) }
            }
            BrandCard { VStack(alignment: .leading, spacing: 18) { content } }
        }
        .monospacedDigit().id(title.anchor)
    }
}

/// Two columns of figures; one when the phone's text is large.
struct Pairs<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var type
    @ViewBuilder var content: Content
    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 16, alignment: .topLeading), count: type.isAccessibilitySize ? 1 : 2), alignment: .leading, spacing: 20) { content }
    }
}

/// A line of words in a card.
struct Note: View {
    let text: String
    var faint = false
    init(_ text: String, faint: Bool = false) { self.text = text; self.faint = faint }
    var body: some View { Text(text).font(.inter(faint ? 12 : 13)).foregroundStyle(faint ? Color.faint : .muted).fixedSize(horizontal: false, vertical: true) }
}

/// Done to main, read when its page opens: the project's own cards, by day and by release.
enum LandedRead: Equatable {
    case reading, failed, value(Landed)
    var value: Landed? { if case let .value(v) = self { v } else { nil } }
}
extension View {
    func readsLanded(_ into: Binding<LandedRead>, month: String? = nil) -> some View { modifier(ReadsLanded(into: into, month: month)) }
}
private struct ReadsLanded: ViewModifier {
    private struct Key: Equatable { let project: String, month: String?, on: Bool }
    @Binding var into: LandedRead
    let month: String?
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @State private var of: String?
    func body(content: Content) -> some View {
        content.task(id: Key(project: board.project, month: month, on: session.nav.tab == .metrics)) {
            guard session.nav.tab == .metrics else { return }
            let now = "\(board.project) \(month ?? "")"
            if of != now { into = .reading; of = now }
            do { let value = try await board.pages().landed(project: board.project, month: month); if !Task.isCancelled { into = .value(value) } } catch {
                if !Task.isCancelled, into.value == nil { into = .failed }
            }
        }
    }
}

// MARK: Releases

private struct ReleasesPage: View {
    let state: BoardState
    @State private var landed = LandedRead.reading
    private var list: [ReleaseMetrics] { state.metrics?.all ?? [] }
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            if let done = state.completed { shipping(done); if let prs = done.prs { requests(prs) } }
            if let latest = list.last { release(latest) } else { Note("No release has metrics yet. Each release writes them when it’s tagged.") }
        }
        .readsLanded($landed)
    }

    @ViewBuilder private func shipping(_ done: Completed) -> some View {
        if let stats = done.stats {
            let last = done.releases?.first
            Part(title: "Shipping", aside: [last?.tag, last?.date.map { LocalDay.short(String($0.prefix(10))) }].compactMap { $0 }.joined(separator: " · ")) {
                Pairs {
                    number("\(stats.releases)", "releases so far")
                    number(stats.averageGapDays.map { Say.fixed($0, 1) + " d" } ?? "–", "between releases, on average")
                    number("\(stats.unreleased)", "done, not released yet")
                }
                if let c = done.unreleasedDecisions { Note((last.map { "Since \($0.tag): " } ?? "") + ReleaseWords.decisions(c)) }
            }
        }
    }

    private func requests(_ prs: PullRequests) -> some View {
        Part(title: "Pull requests") {
            Pairs { ForEach(prs.counts, id: \.label) { c in number("\(c.merged)", "merged \(c.label.lowercased())", "\(c.opened) opened · \(plural(c.releases, "release"))") } }
            if !prs.recent.isEmpty {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(prs.recent, id: \.branch) { p in
                        if let url = URL(string: p.url), url.scheme == "https" { SwiftUI.Link(destination: url) { request(p) }.accessibilityHint("Opens the pull request in the browser") } else { request(p) }
                    }
                }
            }
        }
    }
    private func request(_ p: PullRequests.Request) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(p.title ?? p.branch).font(.inter(15)).foregroundStyle(Color.ink)
            HStack(spacing: 5) {
                Text("#\(String(p.number))").foregroundStyle(Color.link)
                Text(ReleaseWords.checks(p)).foregroundStyle(p.state == "open" && p.checks == "fail" ? Color.amber : .faint)
            }
            .font(.inter(13))
        }
        .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
    }

    @ViewBuilder private func release(_ latest: ReleaseMetrics) -> some View {
        let figures = Figure.all(list, landed: landed.value?.releases ?? []), few = Figure.isSmall(latest)
        Part(title: "Latest release, \(latest.version)", aside: [latest.to.flatMap(When.date).map(Self.day), few ? "under \(Figure.small) cards" : nil].compactMap { $0 }.joined(separator: " · ")) {
            if let lead = figures.first { FigureView(figure: lead, lead: true) }
            Pairs { ForEach(figures.dropFirst().filter { Figure.key.contains($0.id) }) { FigureView(figure: $0, empty: $0.id == "doneToMain" ? empty : nil) } }
            VStack(alignment: .leading, spacing: 8) {
                if let read = landed.value {
                    Note("Done to main in \(latest.version): \(ReleaseWords.landed(read.releases.first { $0.version == latest.version }))")
                    Note(ReleaseWords.waiting(read.waiting))
                }
                Note(ReleaseWords.ask(latest))
                Note(ReleaseWords.followUps(latest))
            }
        }
        Part(title: "Supporting figures", aside: latest.version) {
            Pairs { ForEach(figures.filter { !Figure.key.contains($0.id) }) { FigureView(figure: $0) } }
            Note("Trends across \(plural(list.count, "release")), \(list[0].version) to \(latest.version). A dashed line crosses releases the data couldn’t fill; a hollow point is a release under \(Figure.small) cards.", faint: true)
            if let evals = state.evals { Note(ReleaseWords.replay(evals)) }
        }
        Part(title: "Breakages", aside: latest.version) {
            ForEach(ReleaseWords.areas(latest), id: \.name) { area in
                VStack(alignment: .leading, spacing: 4) {
                    Text(area.name).font(.inter(15, .medium)).foregroundStyle(Color.ink)
                    Note(area.line)
                    ForEach(area.items, id: \.self) { Text($0).font(.inter(14)).foregroundStyle(Color.ink).padding(.top, 2) }
                }
                .accessibilityElement(children: .combine)
            }
        }
        Part(title: "Your answers against the PM’s rec", aside: latest.version) {
            split("Merges", latest.ledger.merge)
            split("Choices", latest.ledger.choice)
            Legend(items: Self.parts.map { .init(name: $0.said, color: $0.color, shape: .dot) })
            Note(ReleaseWords.waits(latest))
        }
    }
    private var empty: String? { switch landed { case .reading: "reading…"; case .failed: "couldn’t be read"; case .value: nil } }

    private static let parts: [(said: String, word: String, color: Color, of: KeyPath<ReleaseMetrics.Split, Int>)] = [
        ("with the PM’s rec", "with", .link, \.with), ("against the PM’s rec", "against", .amber, \.against), ("your own words", "own", .faint, \.own),
    ]
    private func split(_ name: String, _ s: ReleaseMetrics.Split?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(name).font(.inter(15, .medium)).foregroundStyle(Color.ink)
                Spacer()
                Note(s.map { s in Self.parts.map { "\(s[keyPath: $0.of]) \($0.word)" }.joined(separator: " · ") } ?? "–")
            }
            Mix(bands: Self.parts.map { .init(name: $0.word, value: Double(s?[keyPath: $0.of] ?? 0), color: $0.color) }, height: 8)
        }
        .accessibilityElement(children: .combine)
    }
    private func number(_ value: String, _ label: String, _ also: String = "") -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(value).font(.inter(24, .semibold)).foregroundStyle(Color.ink)
            Note(label)
            if !also.isEmpty { Note(also, faint: true) }
        }
        .accessibilityElement(children: .combine)
    }
    private static func day(_ date: Date) -> String { date.formatted(.dateTime.month(.abbreviated).day()) }
}

/// One figure: its value, its change since the release before, and its line across them.
private struct FigureView: View {
    let figure: Figure
    var lead = false
    /// What it says without a value.
    var empty: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let value = figure.value { Text(value).font(.inter(lead ? 32 : 24, .semibold)).foregroundStyle(Color.ink) } else { Text(empty ?? Say.notRecorded).font(.inter(14)).foregroundStyle(Color.faint).frame(minHeight: 29) }
            Note(figure.label)
            if let mark = figure.mark { change(mark) } else if !figure.change.isEmpty { Note(figure.change, faint: true) }
            Spark(points: figure.points).frame(height: 28).padding(.top, 6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(figure.label)
        .accessibilityValue([figure.value ?? empty ?? Say.notRecorded, figure.mark?.rawValue, figure.change].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ") + ". Across releases: \(figure.said)")
    }
    private func change(_ mark: Figure.Mark) -> some View {
        let (ink, ground): (Color, Color) = switch mark {
        case .better: (.good, .pair(0xCDF0CD, 0x000A00))
        case .worse: (.red, .pair(0xFFD6D1, 0x170000))
        case .flat: (.muted, .section)
        }
        // the arrow follows the value and the word says whether that is good, so the colour never says it alone
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 4) {
                Image(systemName: mark == .flat ? "arrow.right" : figure.up ? "arrow.up" : "arrow.down").font(.system(size: 10, weight: .bold))
                Text(mark.rawValue).font(.inter(12, .medium)).padding(.horizontal, 6).padding(.vertical, 1).background(ground, in: .rect(cornerRadius: 4))
            }
            Text(figure.change).font(.inter(12)).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(ink)
    }
}

/// A figure's line across releases: dashed over one that has no value (from an edge, level with the nearest), hollow for one with few cards.
private struct Spark: View {
    let points: [Figure.Point]
    var body: some View {
        Canvas { context, size in
            let known = points.enumerated().filter { $0.element.value != nil }
            let inset = 4.0, step = points.count > 1 ? (min(size.width, 170) - inset * 2) / Double(points.count - 1) : 0
            let broken = StrokeStyle(lineWidth: 1.25, lineCap: .round, dash: [2, 2.5])
            func dashed(_ from: Int, _ to: Int, _ y: Double) {
                guard from < to else { return }
                var line = Path(); line.move(to: CGPoint(x: inset + Double(from) * step, y: y)); line.addLine(to: CGPoint(x: inset + Double(to) * step, y: y))
                context.stroke(line, with: .color(.muted.opacity(0.7)), style: broken)
            }
            guard let low = known.compactMap(\.element.value).min(), let high = known.compactMap(\.element.value).max() else { return dashed(0, points.count - 1, size.height / 2) }
            let at = known.map { i, p in CGPoint(x: inset + Double(i) * step, y: high == low ? size.height / 2 : size.height - inset - (p.value! - low) / (high - low) * (size.height - inset * 2)) }
            for k in at.indices.dropFirst() {
                var line = Path(); line.move(to: at[k - 1]); line.addLine(to: at[k])
                let gap = known[k].offset - known[k - 1].offset > 1
                context.stroke(line, with: .color(.muted.opacity(gap ? 0.7 : 1)), style: gap ? broken : StrokeStyle(lineWidth: 1.25, lineCap: .round))
            }
            dashed(0, known[0].offset, at[0].y); dashed(known.last!.offset, points.count - 1, at.last!.y)
            for k in at.indices {
                let last = k == at.count - 1, r = last ? 3.5 : 2.5, dot = Path(ellipseIn: CGRect(x: at[k].x - r, y: at[k].y - r, width: r * 2, height: r * 2)), color: Color = last ? .link : .muted
                context.fill(dot, with: .color(known[k].element.hollow ? .card : color))
                if known[k].element.hollow { context.stroke(dot, with: .color(color), lineWidth: 1.25) }
            }
        }
        .accessibilityHidden(true)
    }
}

// MARK: The parts both sides draw with

struct Band: Identifiable { let name: String, value: Double, color: Color; var said = ""; var id: String { name } }

/// Parts of one whole, a point of the card between them.
struct Mix: View {
    let bands: [Band]
    var height: CGFloat = 14
    var body: some View {
        GeometryReader { box in
            let some = bands.filter { $0.value > 0 }, all = some.reduce(0) { $0 + $1.value }, least = 3.0, room = max(0, box.size.width - Double(max(0, some.count - 1)) - least * Double(some.count))
            HStack(spacing: 1) { ForEach(some) { $0.color.frame(width: least + room * $0.value / all) } }
        }
        .frame(height: height).background(Color.line).clipShape(.rect(cornerRadius: height / 3)).accessibilityHidden(true)
    }
}

/// What each colour is, and the picked day's value beside it.
struct Legend: View {
    enum Shape { case square, dot, hollow, line, dash }
    struct Item { let name: String, color: Color; var shape = Shape.square; var value = "" }
    let items: [Item]
    var body: some View {
        Wrapping(spacing: 14, line: 6) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 5) {
                    Group {
                        switch item.shape {
                        case .square: RoundedRectangle(cornerRadius: 2).fill(item.color).frame(width: 9, height: 9)
                        case .dot: Circle().fill(item.color).frame(width: 8, height: 8)
                        case .hollow: Circle().strokeBorder(item.color, lineWidth: 1.5).frame(width: 8, height: 8)
                        case .line: item.color.frame(width: 13, height: 2)
                        case .dash: HStack(spacing: 2) { ForEach(0..<3, id: \.self) { _ in item.color.frame(width: 4, height: 1.5) } }
                        }
                    }
                    .accessibilityHidden(true)
                    Text(item.name).foregroundStyle(Color.muted)
                    if !item.value.isEmpty { Text(item.value).font(.inter(12, .semibold)).foregroundStyle(Color.ink) }
                }
                .font(.inter(12)).accessibilityElement(children: .combine)
            }
        }
    }
}

/// Items side by side, onto a new line when one is full.
struct Wrapping: Layout {
    var spacing: CGFloat = 8, line: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let all = place(subviews, proposal.width ?? .infinity)
        return CGSize(width: proposal.width ?? all.width, height: all.height)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, at) in zip(subviews, place(subviews, bounds.width).at) { view.place(at: CGPoint(x: bounds.minX + at.x, y: bounds.minY + at.y), proposal: .init(width: bounds.width, height: nil)) }
    }
    private func place(_ views: Subviews, _ width: CGFloat) -> (at: [CGPoint], width: CGFloat, height: CGFloat) {
        var at: [CGPoint] = [], x = 0.0, y = 0.0, tall = 0.0, wide = 0.0
        for view in views {
            let size = view.sizeThatFits(.init(width: width == .infinity ? nil : width, height: nil))
            if x > 0, x + size.width > width { x = 0; y += tall + line; tall = 0 }
            at.append(CGPoint(x: x, y: y)); wide = max(wide, x + size.width); x += size.width + spacing; tall = max(tall, size.height)
        }
        return (at, wide, y + tall)
    }
}
