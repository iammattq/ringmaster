import SwiftUI

/// What the board says is going on now: one plain sentence, made by the server from the whole state (core/board/now-line.mjs)
/// and shown as it comes. What needs the designer is the app's own ending, from its own count.
struct NowLine: Decodable, Equatable, Sendable {
    var text: String
    /// When the server last saw the work move, and when it lost sight of it.
    var seen: String?
    var blind: String?
    // T1076, for the stops' lists (Sheets/StopCards.swift)
    /// What each card from Building to Landing CI waits for: work, pm, pmLate, pc, you, checks, other, stop or limit.
    var waits: [String: String]?
    /// The cards in the landing queue, in the order they are taken.
    var turns: [String]?
    /// Finished work can't go in: "paused" by somebody, or the project's own tests are "failing".
    var landing: String?

    /// The app says itself that the board is offline. The sentence is old too when the server has not seen the work for this
    /// long, by its own clock when it wrote it or by the phone's since (now-line.mjs `old`).
    static let old = 15.0 * 60
    func isOld(at: String, now: Date) -> Bool {
        let now = max(now, When.date(at) ?? now)
        return [seen, blind].contains { $0.flatMap(When.date).map { now.timeIntervalSince($0) >= Self.old } ?? false }
    }
    /// The line over the map: the sentence, its ending, and whether the ending opens For you. None for a board that sends no sentence.
    struct Said: Equatable { var text: String; var ending: String; var opens: Bool }
    static func said(_ s: BoardState, offline: Bool, now: Date) -> Said? {
        guard let line = s.nowLine, !line.text.isEmpty else { return nil }
        let count = s.waiting.count // what For you's button shows
        return Said(text: line.text, ending: ending(count, old: offline || line.isOld(at: s.at, now: now)), opens: count > 0)
    }
    /// "One thing needs you.", its words kept on one line.
    static func ending(_ count: Int, old: Bool) -> String {
        let words = switch count { case ...0: old ? "Nothing needed you then." : "Nothing needs you."; case 1: "One thing needs you."; default: "\(count) things need you." }
        return words.replacing(" ", with: "\u{a0}")
    }
}

extension KeyedDecodingContainer {
    /// The state's `nowLine` (its own decoder calls this one): a sentence that can't be read is no sentence, and the rest of the state still loads.
    func decodeIfPresent(_: NowLine.Type, forKey key: Key) throws -> NowLine? { try? decode(NowLine.self, forKey: key) }
}

/// The sentence over the Flow map, and after it what needs the designer: pressing that opens For you, as its button does.
struct NowSentence: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    let state: BoardState
    private struct Ending: TextAttribute {}

    var body: some View {
        if state.nowLine?.text.isEmpty == false {
            TimelineView(.periodic(from: .now, by: 30)) { _ in sentence } // it gets old with no new state coming
                .zIndex(1) // the press is taller than its words, and goes over the map's edge
        }
    }
    @ViewBuilder private var sentence: some View {
        if let line = NowLine.said(state, offline: board.offline, now: board.now) {
            let ending = line.ending
            Text("\(line.text) \(Text(ending).font(.inter(13, line.opens ? .medium : .regular)).foregroundStyle(line.opens ? Color.ink : .muted).customAttribute(Ending()))")
                .font(.inter(13)).foregroundStyle(Color.muted).monospacedDigit().fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(line.opens ? line.text : "\(line.text) \(ending)")
                .overlayPreferenceValue(Text.LayoutKey.self) { layouts in
                    GeometryReader { box in
                        if line.opens, let at = Self.place(layouts, box) {
                            Button { session.nav.stack = true } label: { Color.clear.frame(width: max(44, at.width), height: max(44, at.height)).contentShape(.rect) }
                                .buttonStyle(.plain).accessibilityLabel(ending).accessibilityHint("Opens For you").position(x: at.midX, y: at.midY)
                        }
                    }
                }
                // room for two lines, so the map stays where it is when the sentence gets shorter
                .frame(maxWidth: .infinity, minHeight: 40, alignment: .topLeading).padding(.horizontal, 16).padding(.top, 6)
                .dynamicTypeSize(...DynamicTypeSize.accessibility2) // the largest sizes would leave a small phone no map
        }
    }
    /// Where the ending was drawn.
    private static func place(_ layouts: Text.LayoutKey.Value, _ box: GeometryProxy) -> CGRect? {
        layouts.flatMap { text in
            let from = box[text.origin]
            return text.layout.flatMap { $0 }.filter { $0[Ending.self] != nil }.map { $0.typographicBounds.rect.offsetBy(dx: from.x, dy: from.y) }
        }
        .reduce(nil) { $0?.union($1) ?? $1 }
    }
}
