import SwiftUI

/// A tapped card: its face, as the web board draws it; a tap on the face opens its details under it, and its chat is a page of the sheet.
struct CardSheet: View {
    static let short: CGFloat = 350
    @Environment(Board.self) private var board
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var opened: Bool
    @State private var way: CardHistory?
    @State private var noHistory = false
    private let grow: () -> Void
    private enum Page { case chat }
    @State private var path: [Page]
    init(id: String, opened: Bool = false, chat: Bool = false, grow: @escaping () -> Void = {}) { self.id = id; _opened = State(initialValue: opened); _path = State(initialValue: chat ? [.chat] : []); self.grow = grow }

    var body: some View {
        let close = { dismiss() } // the sheet's own: a page's would only go back
        NavigationStack(path: $path) {
            Sheet(title: id) {
                if let s = board.state, let card = CardInfo(id, in: s, now: board.now) {
                    let chat = CardChatRow(id: id, chat: s.cardChats?[id]) { path = [.chat]; grow() }
                    if opened { CardDetails(card: card, facts: facts(card, s), way: way, noHistory: noHistory, chat: chat, close: close) } else {
                        VStack(alignment: .leading, spacing: 12) {
                            Button { withAnimation(.snappy(duration: 0.25)) { opened = true }; grow() } label: { CardFace(card: card, more: true) }
                                .buttonStyle(.plain).accessibilityHint("Shows its details")
                            chat
                        }
                    }
                } else { Quiet("This card isn’t on the board any more.") }
            }
            .toolbar(.hidden, for: .navigationBar).containerBackground(Color.section, for: .navigation)
            .navigationDestination(for: Page.self) { _ in CardChatPage(id: id, close: close).containerBackground(Color.section, for: .navigation) }
        }
        #if DEBUG
        .task { if Launch.text("demo") == "card-chat" { try? await Task.sleep(for: .seconds(2.5)); path = [.chat]; grow() } }
        #endif
        .onEachRead(board) {
            do { way = try await board.source.flow(project: board.project, ids: [id]).cards[id]; noHistory = false } catch is CancellationError {} catch { noHistory = way == nil }
        }
    }
    private func facts(_ card: CardInfo, _ s: BoardState) -> [CardInfo.Fact] {
        let feed = way.map { FlowFeed(cards: [id: $0]) }
        return StationCards(s, feed: feed, now: board.now).row(of: card, in: s, now: board.now).map { $0.row.facts(at: $0.station, in: s, now: board.now) } ?? []
    }
}

extension View {
    /// Once now and again after the board has changed, one at a time: a busy board never cuts a slow read short.
    func onEachRead(_ board: Board, _ read: @escaping @MainActor () async -> Void) -> some View {
        task {
            var last: String?
            while !Task.isCancelled {
                if let at = board.state?.at, at != last { last = at; await read() }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }
}

struct Quiet: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.inter(15)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
}

/// The web's card: its number, idea and version, its title, where it is, and who has it.
struct CardFace: View {
    let card: CardInfo
    var more = false
    var body: some View {
        BrandCard {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 8) {
                        CardMark(card: card)
                        Text(card.id).font(.inter(13, .medium)).foregroundStyle(Color.ink).monospacedDigit()
                        Spacer(minLength: 8)
                        Text(card.idea ?? "quick task").font(.inter(12)).foregroundStyle(card.idea == nil ? Color.faint : .muted).lineLimit(1)
                        if let v = card.version { Pill(text: v) }
                    }
                    Text(card.title).font(.inter(17, .medium)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).multilineTextAlignment(.leading)
                    CardLines(card: card)
                }
                if more { Icon("chevron-right", 18).foregroundStyle(Color.faint) }
            }
        }
        .contentShape(.rect).accessibilityElement(children: .combine)
    }
}

/// The glyph of where a card is.
struct CardMark: View {
    let card: CardInfo
    var body: some View {
        switch card.place {
        case .done: Icon("st-done", 16).foregroundStyle(Color.good)
        case _ where card.stop?.tone == .red: Icon("st-blocked", 16).foregroundStyle(Color.red)
        case .queued: Icon("st-todo", 16).foregroundStyle(Color.muted)
        case .review(let you): if you { StatusRing(state: .waiting) } else { Icon("eye", 16).foregroundStyle(Color.muted) }
        case .started: Icon("st-idle", 16).foregroundStyle(Color.muted)
        }
    }
}

/// Where it is, then who has it now.
struct CardLines: View {
    let card: CardInfo
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let stop = card.stop, stop.tone == .red { line(Text("\(Text(stop.label).foregroundStyle(Color.red).font(.inter(14, .medium)))\(stop.why.isEmpty ? "" : " · \(stop.why)")")) } else if let l = card.line { line(words(l)) }
            if let h = card.holder { line(Text(h.text).foregroundStyle(h.red ? Color.red : .muted)) }
        }
    }
    private func words(_ l: CardLine) -> Text {
        guard let flag = l.flag, l.text.hasPrefix(flag) else { return Text(l.text).foregroundStyle(l.kind == .you ? Color.amber : .muted) }
        return Text("\(Text(flag).foregroundStyle(Color.info).font(.inter(14, .medium)))\(String(l.text.dropFirst(flag.count)))")
    }
    private func line(_ text: Text) -> some View { text.font(.inter(14)).foregroundStyle(Color.muted).lineLimit(3).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true) }
}

/// What the web's dialog says of a card: its state, why it's stopped or held, who has it, and what it took.
struct CardDetails: View {
    let card: CardInfo
    /// Where it is, who has it, and its version: what its row in a stop's list leaves out.
    var facts: [CardInfo.Fact] = []
    var way: CardHistory?
    /// Its history couldn’t be read, which isn’t the same as having none.
    var noHistory = false
    /// What opens its chat.
    var chat: CardChatRow?
    var close: () -> Void = {}
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 8) { CardMark(card: card); Text(card.status).font(.inter(14, .medium)).foregroundStyle(Color.muted) }
                Text(card.title).font(.inter(22, .semibold)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                HStack(spacing: 8) { Pill(text: card.idea ?? "quick task"); if let v = card.version { Pill(text: v) } }
                if case .queued = card.place {} else { CardLines(card: card) }
            }
            if let stop = card.stop, stop.tone != .red { StopBox(stop: stop) }
            chat
            if case let .queued(t) = card.place { queued(t) }
            if !facts.isEmpty { Rows { ForEach(facts) { FactRow(name: $0.name, value: $0.value) } } }
            if !card.facts.isEmpty { Rows { ForEach(card.facts) { FactRow(name: $0.name, value: $0.value) } } }
            if case .done = card.place { if let s = card.stats { StatsList(stats: s) } else { Quiet("No time or cost was kept for this card.") } }
            CardWay(way: way, noHistory: noHistory)
        }
    }
    @ViewBuilder private func queued(_ t: Todo) -> some View {
        let rest = t.text.split(separator: "\n", omittingEmptySubsequences: false).dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !rest.isEmpty { Quiet(rest) }
        Rows { FactRow(name: "Queued", value: CardInfo.day(t.at) ?? t.at); if let pick = t.pick { FactRow(name: "Worker", value: pick) } }
        QueuedActions(id: card.id, close: close)
    }
}

/// What happened to a card, stop by stop.
struct CardWay: View {
    let way: CardHistory?, noHistory: Bool
    var body: some View {
        if let way, !way.isEmpty {
            VStack(alignment: .leading, spacing: 10) { Text("History · \(way.returns)").font(.inter(14, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader); WayLines(way: way) }
        } else if noHistory { Quiet("History unavailable") }
    }
}

struct StopBox: View {
    let stop: CardInfo.Stop
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(stop.label).font(.inter(14, .semibold)).foregroundStyle(stop.tone == .red ? Color.red : stop.tone == .amber ? .amber : .info)
            if !stop.why.isEmpty { Text(stop.why).font(.inter(15)).foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Color.component, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .accessibilityElement(children: .combine)
    }
}

struct FactRow: View {
    let name: String, value: String
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(name).font(.inter(14)).foregroundStyle(Color.muted)
            Spacer(minLength: 0)
            Text(value).font(.inter(14)).foregroundStyle(Color.ink).monospacedDigit().multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14).padding(.vertical, 11).accessibilityElement(children: .combine)
    }
}

/// What a finished card took (board/src/DoneLine.tsx StatsBody).
struct StatsList: View {
    typealias Stats = Completed.Stats
    let stats: Stats
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Rows {
                if let ms = stats.wallMs { FactRow(name: "Time", value: Stats.duration(ms) + (span.map { ", \($0)" } ?? "")) }
                if let ms = stats.activeMs { FactRow(name: "Active", value: Stats.duration(ms)) }
                FactRow(name: "Cost", value: stats.cost.map(Stats.money) ?? "Unknown")
            }
            if let t = stats.tokens {
                Rows(name: "Tokens") {
                    FactRow(name: "Input", value: Stats.count(t.input)); FactRow(name: "Output", value: Stats.count(t.output))
                    FactRow(name: "Cache write", value: Stats.count(t.cacheWrite ?? 0)); FactRow(name: "Cache read", value: Stats.count(t.cacheRead ?? 0))
                    FactRow(name: "Total", value: Stats.count(t.sum))
                }
            }
            if let models = stats.models, !models.isEmpty {
                Rows(name: models.count == 1 ? "Model" : "Models") {
                    ForEach(models.sorted { $0.key < $1.key }, id: \.key) { id, m in
                        FactRow(name: Stats.model(id), value: [m.tokens.map { "\(Stats.count($0.sum)) tokens" }, m.cost.map(Stats.money) ?? "no price"].compactMap(\.self).joined(separator: " · "))
                    }
                }
            }
            if !foot.isEmpty { Text(foot).font(.inter(13)).foregroundStyle(Color.faint).fixedSize(horizontal: false, vertical: true) }
        }
    }
    private var span: String? {
        guard let a = stats.from.flatMap(When.date), let b = stats.to.flatMap(When.date) else { return nil }
        let f = Date.FormatStyle.dateTime.month(.abbreviated).day().hour().minute()
        return "\(a.formatted(f)) to \(b.formatted(Calendar.current.isDate(a, inSameDayAs: b) ? .dateTime.hour().minute() : f))"
    }
    private var foot: String {
        [stats.members.map { $0.joined(separator: ", ") }, stats.sessions.map { "\($0) \($0 == 1 ? "session" : "sessions")" }, stats.source.map { $0 == "backfill" ? "backfilled" : "kept at done" },
         stats.pricesAt.flatMap(CardInfo.day).map { "estimated at the prices of \($0)" + (stats.cost == nil ? "; a model without a price leaves the cost unknown" : "") + (stats.note.map { "; \($0)" } ?? "") }].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

extension Todo {
    /// Who the designer picked for it: "Opus 5.5 · high".
    var pick: String? {
        let words = [model.map(Completed.Stats.model) ?? agent, effort].compactMap(\.self).filter { !$0.isEmpty }
        return words.isEmpty ? nil : words.joined(separator: " · ")
    }
}
