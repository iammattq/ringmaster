import Foundation

/// The board's own rules for its ideas, with its words: which group one is in, the lines under its name, what a search finds
/// and what a row that left its group says (board/src/ly1/shape/IdeasList.tsx, ideaMoves.ts). ios/RingmasterTests/idea-places.json
/// holds the two together: a test on each side reads it.
enum IdeaPlace: String, CaseIterable, Sendable {
    case active, parked, done, line
    var name: String { switch self { case .active: "Active"; case .parked: "Parked"; case .done: "Done"; case .line: "Questions and old studies" } }
    /// Closed until it is opened or searched, and short until Show all.
    var folds: Bool { self == .done || self == .line }
    static let short = 20
}

extension Idea {
    var place: IdeaPlace { aside != nil ? .line : IdeaPlace(rawValue: state) ?? .done }
    var number: String { id.hasPrefix("study:") ? "Study" : id }
    var called: String { name ?? title }
    /// All that was made from it has landed. It stays in Active until Done is pressed.
    var isBuilt: Bool { build.map { $0.total > 0 && $0.landed == $0.total } ?? false }
    /// "Talking" says less than where it stands, so that line takes its place.
    var shownBadge: String? { state != "active" || (badge == "Talking" && stand != nil) ? nil : badge }
    /// Where an active one stands. Else why it is parked, how it ended, and its doc; where it stood only when there's none of those.
    var line: String {
        guard state != "active" else { return stand ?? "" }
        let end: String? = if state == "done", dropped == true { reason.map { "dropped: \($0)" } ?? "dropped" }
            else if state == "done", let release { cardsDone == true ? "shipped \(release)" : (["shipped \(release)"] + [reason].compactMap(\.self)).joined(separator: " · ") }
            else { reason }
        let quiet = [end, id.hasPrefix("study:") ? nil : doc.map { ($0 as NSString).lastPathComponent }].compactMap(\.self).filter { !$0.isEmpty }.joined(separator: " · ")
        return quiet.isEmpty ? stand ?? "" : quiet
    }
}

/// What can be done with an idea, in the board's words.
enum IdeaMove: String, Sendable {
    /// `offToDo` is a To do note's own Drop: it only takes the note off the list.
    case start, offToDo, pickUp, done, park, drop
    var name: String { switch self { case .start: "Start"; case .offToDo, .drop: "Drop"; case .pickUp: "Pick up"; case .done: "Done"; case .park: "Park" } }
    /// It deletes something, or takes it off a list.
    var ends: Bool { self == .drop || self == .offToDo }
}

/// The moves on an idea's row, and those behind it.
struct IdeaMoves {
    var row: [IdeaMove] = [], more: [IdeaMove] = []
    var all: [IdeaMove] { row + more.filter { !row.contains($0) } }
}

extension Idea {
    /// What can be done with it here. A board says what it takes by what it sends: `ideaItems` came with Done and
    /// a Park that asks no reason (T1027), `dropped` with a Drop that deletes (T1028). One with tasks has no Drop.
    func moves(on s: BoardState) -> IdeaMoves {
        let ends = s.ideaItems != nil, deletes = s.dropped != nil
        switch place {
        case .active: return ends ? IdeaMoves(row: isBuilt ? [.done] : [], more: [.done, .park] + (deletes && tasks?.isEmpty != false ? [.drop] : [])) : IdeaMoves()
        case .parked where from == "todo": return IdeaMoves(row: [.start, .offToDo] + (of == nil ? [.pickUp] : []))
        case .parked, .done: return IdeaMoves(row: (ends || from != "study") && !(deletes && dropped == true) ? [.pickUp] : [], more: ends && place == .parked ? [.done] : [])
        case .line: return IdeaMoves()
        }
    }
    /// What a move sends. Drop asks first, so it has none.
    func press(_ move: IdeaMove) -> Press? {
        switch move {
        case .start: .mark(.start, id)
        case .offToDo: .mark(.drop, id)
        case .pickUp: .pickUp(id, cards: shelved?.map(\.id) ?? [])
        case .done: .done(id)
        case .park: .park(id)
        case .drop: nil
        }
    }
}

/// The list as the board groups it.
struct IdeaGroups {
    let rows: [IdeaPlace: [Idea]], none: String?
    init(_ ideas: [Idea], studies: [Study] = [], _ query: String = "") {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace)
        let found = words.isEmpty ? ideas : ideas.filter { i in
            let its = studies.filter { s in s.card.map { i.cards?.contains($0) == true } ?? false }
            let text = ([i.name, i.stand, i.title, i.reason] + its.flatMap { [$0.title, $0.note] }).compactMap(\.self).joined(separator: " ").lowercased()
            return words.allSatisfy { text.contains($0) }
        }
        var rows = Dictionary(grouping: found, by: \.place)
        if let active = rows[.active] { rows[.active] = active.filter { $0.you == true } + active.filter { $0.you != true } }
        self.rows = rows
        none = ideas.isEmpty ? "No ideas yet. New starts one."
            : words.isEmpty ? (rows[.active] == nil && rows[.parked] == nil ? "Nothing active or parked." : nil)
            : found.isEmpty ? "Nothing matches “\(query.trimmingCharacters(in: .whitespacesAndNewlines))”." : nil
    }
    subscript(_ place: IdeaPlace) -> [Idea] { rows[place] ?? [] }
}

/// A row that left its group: its name, where it is now in words, and the idea its link shows (none: it is no row any more).
struct IdeaMoved: Equatable {
    let id: String, from: IdeaPlace, name: String, words: String
    var to: String?

    private static func called(_ i: Idea) -> String { i.name ?? (i.title.count > 60 ? i.title.prefix(59).trimmingCharacters(in: .whitespaces) + "…" : i.title) }
    private static func went(_ from: IdeaPlace, _ i: Idea) -> String {
        switch i.place {
        case .active: from == .line ? "now in Active" : "back in Active"
        case .parked: "now in Parked"
        case .done: i.dropped == true ? "dropped, in Done" : "now in Done"
        case .line: "now in \(IdeaPlace.line.name)"
        }
    }
    /// What moved between two states of one board. A row that is gone was dropped, or is the idea it became (a picked-up note)
    /// or joined (a study's page), a card in Queued, or off To do.
    static func between(_ was: [Idea], _ now: BoardState) -> [IdeaMoved] {
        let ideas = now.ideas ?? [], byID = Dictionary(ideas.map { ($0.id, $0) }) { a, _ in a }
        return was.compactMap { o in
            let from = o.place
            func moved(_ words: String, _ to: String? = nil) -> IdeaMoved { IdeaMoved(id: o.id, from: from, name: called(o), words: words, to: to) }
            if let same = byID[o.id] { return same.place == from ? nil : moved(went(from, same), o.id) }
            if now.dropped?.contains(o.id) == true { return moved("dropped") }
            if let became = ideas.first(where: { $0.note == o.id }) { return became.place == from ? nil : moved(went(from, became), became.id) }
            if let joined = ideas.first(where: { i in o.cards?.contains { i.cards?.contains($0) == true } == true }) { return moved("now on “\(called(joined))”", joined.id) }
            return moved(now.next.contains { $0.id == o.id } ? "now in Queued" : o.from == "todo" ? "off To do" : "no longer in Ideas")
        }
    }
    /// Each group's line: the last row that left it, until another does, or that row moves again.
    static func lines(_ lines: [IdeaPlace: IdeaMoved], and moves: [IdeaMoved]) -> [IdeaPlace: IdeaMoved] {
        let ids = Set(moves.map(\.id))
        return lines.filter { !ids.contains($0.value.id) && !($0.value.to.map(ids.contains) ?? false) }.merging(moves.map { ($0.from, $0) }) { $1 }
    }
}

extension BoardState {
    var everyStudy: [Study] { (studies ?? []) + (studiesDecided ?? []) + (studiesArchived ?? []) }
}
