import SwiftUI

/// A queued card as the server sums it up (core/board/pool-why.mjs queueCards).
struct QueueCard: Decodable, Equatable, Sendable {
    /// `on`: next, ready, cards, version, you, place or other.
    struct Wait: Decodable, Equatable, Sendable { var on: String; var cards: [String]?; var version: String? }
    var title: String?
    var wait: Wait
}
extension KeyedDecodingContainer {
    /// The state's `queueCards` (its own decoder calls this one): a card that can't be read is as if it weren't sent, and the rest of the state still loads.
    func decodeIfPresent(_: [String: QueueCard].Type, forKey key: Key) throws -> [String: QueueCard]? {
        (try? decode([String: MaybeQueueCard].self, forKey: key))?.compactMapValues(\.value)
    }
}
private struct MaybeQueueCard: Decodable { let value: QueueCard?; init(from decoder: Decoder) { value = try? QueueCard(from: decoder) } }

/// What a queued card waits for, by the web's rules (board/src/flow/Queued.tsx waitOf): a change there is a change here.
/// Two tags at most, those furthest from done first, for they decide when it can start.
struct QueuedWait: Equatable, Sendable {
    /// Not started; being built; built and on its way in, or a version that is ready; the designer; stopped.
    enum Tone: Equatable, Sendable { case grey, blue, green, amber, red }
    struct Tag: Equatable, Sendable { var name: String; var tone: Tone; var said: String }
    var words: String?
    var tags: [Tag] = []
    /// The tags behind the "+".
    var more: [Tag] = []
    /// All of it in words.
    var said: String
}

extension QueuedWait {
    init(_ wait: QueueCard.Wait, in s: BoardState) {
        switch wait.on {
        case "next": self.init(words: "Starts next", said: "Starts next")
        case "ready": self.init(words: "Ready", said: "Ready")
        case "you": self.init(own: "Waits for you", .amber)
        case "place": self.init(own: "Waits its turn", .grey)
        default:
            let all = wait.on == "version" ? wait.version.map { [Self.version($0, in: s)] } ?? [] : Self.cards(wait.cards ?? [], in: s)
            // nothing named: "other", or a word that a newer board sends
            if all.isEmpty { self.init(own: "On hold", .grey) } else { self.init(words: "Waits for", tags: Array(all.prefix(2)), more: Array(all.dropFirst(2)), said: "Waits for " + all.map(\.said).joined(separator: "; ")) }
        }
    }
    init(own: String, _ tone: Tone) { self.init(tags: [Tag(name: own, tone: tone, said: own)], said: own) }

    /// How far a card waited for has come, least first. Any other stage is not started, and so is a card still in the queue.
    private static let way: [(stage: Stage, said: String)] = [(.building, "being built"), (.review, "in review"), (.checks, "in its PR checks"), (.you, "waiting for you"), (.landing, "landing")]
    private static func cards(_ ids: [String], in s: BoardState) -> [Tag] {
        ids.enumerated().map { i, id in
            let at = s.progress?.stages[id], queued = s.next.contains { $0.id == id }
            // an open ask makes the stage `you`, one in the middle of the work too
            let stage = at?.stage != .you || s.isBuilt(id) ? at?.stage : at?.who != nil ? .building : .queued
            let far = queued ? nil : way.firstIndex { $0.stage == stage }
            let said = far.map { way[$0].said } ?? (at == nil && !queued ? "not on the board" : at?.nobody == true ? "not started, nobody on it" : "not started")
            return (far: far ?? -1, i: i, tag: Tag(name: id, tone: far == nil ? .grey : far == 0 ? .blue : .green, said: "\(id), \(said)"))
        }
        .sorted { ($0.far, $0.i) < ($1.far, $1.i) }.map(\.tag)
    }
    private static func version(_ name: String, in s: BoardState) -> Tag {
        let full = name.wholeMatch(of: /v\d+\.\d+/) == nil ? name : name + ".0" // a hold may leave the last number out
        let out = s.completed?.releases?.contains { $0.tag == full } == true
        let ready = VersionPlan.pill(s.releases?.versions?.first { $0.version == full }, releasing: false) == "ready"
        return Tag(name: name, tone: out || ready ? .green : .grey, said: "\(name), \(out ? "released" : ready ? "ready to release" : "not ready to release")")
    }
}

private extension BoardState {
    /// What is asked about the card follows finished work: something asked after its done, or an open look or a decide about its branch.
    func isBuilt(_ id: String) -> Bool {
        progress?.facts?[id]?.since != nil
            || queue.look.contains { answers[$0.id] == nil && Self.names(id, [$0.id, $0.title], $0.branch) }
            || queue.decide.contains { $0.branch?.isEmpty == false && answers[$0.id] == nil && Self.names(id, [$0.id, $0.title], $0.branch) }
    }
    /// board/src/ly1/shape/CardFace.tsx namesCard: the code stands whole in the id or the title, or is a part of the branch.
    static func names(_ id: String, _ words: [String?], _ branch: String?) -> Bool {
        words.contains { $0?.split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.contains { $0 == id } ?? false }
            || branch?.lowercased().split(whereSeparator: { "/_-".contains($0) }).contains { $0 == id.lowercased() } == true
    }
}

/// A card's four things in a stop's list: its number, how long it has been there, a short title and its one status.
struct QueuedCard: Equatable, Identifiable {
    let id: String
    /// None for a landed line that names no card.
    let number: String
    /// "2 h", and "2 hours" for VoiceOver.
    let time: String, timeSaid: String
    /// "Queued for", before the time in VoiceOver.
    let lead: String
    let title: String
    let wait: QueuedWait
    /// It has a sheet of its own.
    let opens: Bool
    var label: String { (number.isEmpty ? "" : "\(number), ") + title + (wait.said.isEmpty ? "" : ". \(wait.said)") }
}

extension QueuedCard {
    init(_ row: StationRow, in s: BoardState, now: Date) {
        id = row.id; number = row.id; opens = row.info != nil; lead = "Queued for"
        (time, timeSaid) = Self.time(row.since, now: now)
        let known = s.queueCards?[row.id], held = s.next.contains { $0.id == row.id && $0.hold != nil }
        title = known?.title.flatMap { $0.isEmpty ? nil : $0 } ?? Self.start(row.text == row.id ? nil : row.text)
        // taken, and no one on it, or taken up: the map has it here, but it isn't ready to start, as its caption says
        let taken = !s.next.contains { $0.id == row.id } && s.progress?.started?.contains { $0.id == row.id } == true
        wait = s.progress?.stages[row.id]?.nobody == true ? QueuedWait(words: "Nobody on it", said: "Not started: taken, and nobody is on it")
            : taken ? QueuedWait(words: "Taken up", said: "Taken up")
            : QueuedWait(known?.wait ?? .init(on: held ? "other" : "ready"), in: s)
    }

    /// One unit: minutes, then hours, then days.
    static func time(_ at: String?, now: Date) -> (String, String) {
        // a release's date is a day alone
        guard let at = at.flatMap({ When.date($0) ?? MapTime.date($0) }) else { return ("", "") }
        let m = max(0, Int(now.timeIntervalSince(at) / 60))
        let (n, short, long) = m < 60 ? (m, "min", "minute") : m < 24 * 60 ? (m / 60, "h", "hour") : (m / 1440, "d", "day")
        return ("\(n)\u{a0}\(short)", "\(n) \(long)\(n == 1 ? "" : "s")")
    }
    /// The start of a card's own words, on one line and without its number, cut at a word (Queued.tsx startOf).
    static func start(_ text: String?, most: Int = 90) -> String {
        let line = (text ?? "").split(whereSeparator: \.isNewline).lazy.map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }.first { !$0.isEmpty }?
            .replacing(/^[A-Z]{1,4}\d+[a-z]?:\s*/, with: "", maxReplacements: 1) ?? ""
        guard line.count > most else { return line.isEmpty ? "No title yet" : line }
        let cut = line.prefix(most + 1).lastIndex(of: " ").flatMap { $0 > line.startIndex ? line[..<$0] : nil } ?? line.prefix(most)
        return cut.replacing(/[\s,;:.(–—\-]+$/, with: "") + "…"
    }
}

/// A stop's cards one under the other, each with its four things. A press opens the card's own sheet, which has the rest.
struct QueuedList: View {
    let cards: [QueuedCard]
    let open: (String) -> Void
    var body: some View {
        VStack(spacing: 8) {
            ForEach(cards) { card in
                Button { open(card.id) } label: { QueuedFace(card: card) }
                    .buttonStyle(.plain).disabled(!card.opens)
                    .accessibilityLabel(card.label).accessibilityValue(card.timeSaid.isEmpty ? "" : "\(card.lead) \(card.timeSaid)").accessibilityHint(card.opens ? "Shows its details" : "")
            }
        }
    }
}

private struct QueuedFace: View {
    let card: QueuedCard
    var body: some View {
        BrandCard(padding: 14) {
            VStack(alignment: .leading, spacing: 8) {
                // one line; where the words are larger, the wait has its own, and then its tags theirs
                if !(card.number + card.time + card.wait.said).isEmpty {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) { name; Spacer(minLength: 0); HStack(spacing: 6) { words; tags } }.frame(minHeight: 22) // as high with words alone as with a tag
                        VStack(alignment: .leading, spacing: 8) { name; HStack(spacing: 6) { words; tags } }
                        VStack(alignment: .leading, spacing: 8) { name; words; tags }
                    }
                }
                Text(card.title).font(.inter(16)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
            }
        }
        .contentShape(.rect)
    }
    private var name: some View {
        HStack(spacing: 8) {
            if !card.number.isEmpty { Text(card.number).font(.inter(13, .medium)).foregroundStyle(Color.ink) }
            Text(card.time).font(.inter(13)).foregroundStyle(Color.muted)
        }
        .monospacedDigit().lineLimit(1).fixedSize()
    }
    @ViewBuilder private var words: some View {
        if let words = card.wait.words { Text(words).font(.inter(13)).foregroundStyle(Color.muted).lineLimit(1).fixedSize() }
    }
    @ViewBuilder private var tags: some View {
        if !card.wait.tags.isEmpty {
            HStack(spacing: 4) {
                ForEach(card.wait.tags, id: \.name) { WaitTag(name: $0.name, tone: $0.tone) }
                if !card.wait.more.isEmpty { WaitTag(name: "+\(card.wait.more.count)", tone: .grey) }
            }
        }
    }
}

/// levain's Tag in the board's colours. The grey one has an outline: its ground alone is hardly seen on a card.
private struct WaitTag: View {
    let name: String, tone: QueuedWait.Tone
    var body: some View {
        Text(name).font(.inter(12, .medium)).monospacedDigit().foregroundStyle(ink).lineLimit(1).padding(.horizontal, 9).padding(.vertical, 3)
            .background(ground, in: .capsule).overlay { if tone == .grey { Capsule().strokeBorder(Color.line) } }.fixedSize()
    }
    private var ink: Color { switch tone { case .grey: .muted; case .blue: .info; case .green: .good; case .amber: .pair(0x8A5700, 0xD09945); case .red: .red } }
    private var ground: Color { switch tone { case .grey: .section; case .blue: .pair(0xB9EFFF, 0x000815); case .green: .pair(0xCDF0CD, 0x000A00); case .amber: .pair(0xFDE0B9, 0x120200); case .red: .pair(0xFFD6D1, 0x170000) } }
}
