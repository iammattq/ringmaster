import Foundation

/// Where everything is on the Flow map, in its own units (390 wide, whatever the phone): the phone's half of
/// board/src/flow/layout.ts, number for number, so the two maps are the same drawing. The view scales it.
/// A project that doesn't use PR checks or Landing CI has a line without them (T1105): a station keeps its number, and one
/// that is out stands where the next is.
struct MapLayout: Equatable, Sendable {
    static let width: CGFloat = 390
    /// From a station to the next.
    private static let gaps: [CGFloat] = [132, 270, 240, 240, 240, 114, 114, 114]
    /// How much of each station is there, 0 to 1: between the two only while it comes or goes.
    let share: [CGFloat], ys: [CGFloat]
    var height: CGFloat { ys[8] + 66 }

    /// `t` of the way from the map without `from` to the one without `gone`.
    init(gone: [Int] = [], from: [Int]? = nil, _ t: CGFloat = 1) {
        let share = (0..<9).map { i in
            let a: CGFloat = (from ?? gone).contains(i) ? 0 : 1, b: CGFloat = gone.contains(i) ? 0 : 1
            return a == b ? a : a + (b - a) * t
        }
        self.share = share
        ys = (0..<9).map { i in 52 + (0..<i).reduce(0) { $0 + Self.gaps[$1] * share[$1] } }
    }
    static let whole = MapLayout()

    /// On the line: a station that comes or goes has no card, so no line of its own, and the one before's goes on past it.
    func has(_ station: Int) -> Bool { share[station] == 1 }
    func next(_ station: Int) -> Int { (station + 1..<9).first(where: has) ?? 8 }
    func way(_ from: Int, _ to: Int) -> [Int] { (from...max(from, to)).filter { $0 == from || $0 == to || has($0) } }
    /// How much of a station's ring and words shows: the line is most of the way open first.
    func shows(_ station: Int) -> CGFloat { has(station) ? 1 : MapCamera.smooth(share[station] * 1.6 - 0.6) }

    /// The line, and its stations' names beside it.
    static let line: CGFloat = 86, names: CGFloat = 157
    static let pm = CGPoint(x: 346, y: 52), pmName = CGPoint(x: 346, y: 92)
    /// Building's returns are listed here.
    static let returns = CGPoint(x: names, y: 291)
    /// Building to Landing CI fan out, a lane a card.
    static let fans = 1...4
    /// The most cards a station fans out; the rest are counted beside the fan.
    static let mostLanes = 14

    func node(_ station: Int) -> CGPoint { CGPoint(x: Self.line, y: ys[station]) }
    func label(_ station: Int) -> CGPoint { CGPoint(x: Self.names, y: ys[station] - 4) }
    /// The straight stretch of a station's outgoing line its cards fan out on.
    func fan(_ station: Int) -> (a: CGFloat, b: CGFloat) { (ys[station] + 32, ys[station] + Self.gaps[station] - 32) }

    /// The least from one lane to the next with a chip's height between them; the least that also holds the name over a
    /// chip; how far a lane's time ends before its bend.
    private static let closest: CGFloat = 11.5, beside: CGFloat = 17.5, bend: CGFloat = 8
    private static func gap(_ count: Int) -> CGFloat { min(22, 96 / CGFloat(max(1, count - 1))) }

    struct Lane: Equatable {
        /// Its corners, from its station to the next.
        var points: [CGPoint]
        /// Where its chip rests (Building's: the middle of its ride).
        var at: CGPoint
        var offset: CGFloat
        /// The lanes are close: the name is on its own lane, after the chip.
        var inline: Bool
        /// The straight run after the chip's middle, for its time; none where the chips rest in two rows.
        var room: CGFloat
        /// Building's: how far its chip travels each side of the middle.
        var span: CGFloat = 0
    }
    private func corners(_ station: Int, _ offset: CGFloat, split: Bool, to end: Int?) -> [CGPoint] {
        let (a, b) = fan(station), d = abs(offset), from = node(station), to = node(end ?? next(station)), line = Self.line
        guard split else { return [from, to] }
        return [from, CGPoint(x: line, y: a), CGPoint(x: line + offset, y: a + d), CGPoint(x: line + offset, y: b - d), CGPoint(x: line, y: b), to]
    }
    /// A card's lane, `index` of `count`: Building's, where chips ride, or Review's to Landing CI's, where they rest.
    /// `to`: where it ends, for a card that goes on past the next station.
    func lane(_ station: Int, _ index: Int, of count: Int, to end: Int? = nil) -> Lane { station == 1 ? branch(index, of: count, to: end) : rest(station, index, of: count, to: end) }

    private func branch(_ index: Int, of count: Int, to end: Int?) -> Lane {
        let gap = Self.gap(count), offset = (CGFloat(index) - CGFloat(count - 1) / 2) * gap, d = abs(offset), line = Self.line
        let (a, b) = fan(1), half = (b - a) / 2
        // the outer two start at their straight run's end, an inner one a little later, clear of the rail beside it
        let reach = half - (index == 0 || index == count - 1 ? 22 : 29)
        return Lane(points: corners(1, offset, split: true, to: end), at: CGPoint(x: line + offset, y: (a + b) / 2), offset: offset, inline: gap < Self.beside, room: half - d - Self.bend, span: max(2, reach - d))
    }
    private func rest(_ station: Int, _ index: Int, of count: Int, to end: Int?) -> Lane {
        let one = Self.gap(count), rows = one < Self.closest, gap = rows ? 76 / CGFloat(count - 1) : one
        let offset = (CGFloat(index) - CGFloat(count - 1) / 2) * gap, inline = gap < Self.beside, line = Self.line
        // the name after the chip counts in what's centred
        let shift: CGFloat = rows ? CGFloat(index % 2) * 55 - 35 : inline ? -9 : 0
        let (a, b) = fan(station), half = (b - a) / 2 - abs(offset)
        return Lane(points: corners(station, offset, split: count > 1, to: end), at: CGPoint(x: line + offset, y: (a + b) / 2 + shift), offset: offset, inline: inline, room: rows ? 0 : half - shift - Self.bend)
    }
    /// "+3 more", for the cards past the lanes.
    func more(_ station: Int) -> CGPoint { let (a, b) = fan(station); return CGPoint(x: Self.line + 54, y: (a + b) / 2) }

    /// How wide a card's time is beside its chip, with the space around it; 0 where it doesn't fit.
    static func timeWidth(_ time: String, room: CGFloat) -> CGFloat {
        let least = CGFloat(time.count) * 3 + 4
        return time.isEmpty || least > room ? 0 : min(room, least + (time.hasSuffix("m") ? 5 : 2))
    }
    static func nameWidth(_ who: String) -> CGFloat { CGFloat(who.count) * 3.4 + 2 }

    /// The chips of a station that has no lanes: two rows of three under its name.
    func chips(_ station: Int, _ n: Int) -> [CGPoint] {
        let l = label(station)
        return (0..<min(n, 6)).map { CGPoint(x: l.x + 16 + CGFloat($0 % 3) * 32, y: l.y + 32 + CGFloat($0 / 3) * 15) }
    }

    /// A corner's cut: a fork's is tighter than the line's own bends.
    static let fork: CGFloat = 9, turn: CGFloat = 14
}
