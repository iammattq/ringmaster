import Foundation

/// Where everything is on the Flow map, in its own units (390 wide, whatever the phone): the phone's half of
/// board/src/flow/layout.ts, number for number, so the two maps are the same drawing. The view scales it.
enum MapLayout {
    static let ys: [CGFloat] = [52, 184, 454, 694, 934, 1174, 1288, 1402, 1516]
    static let size = CGSize(width: 390, height: ys[8] + 66)
    /// The line, and its stations' names beside it.
    static let line: CGFloat = 86, names: CGFloat = 157
    static let pm = CGPoint(x: 346, y: 52), pmName = CGPoint(x: 346, y: 92)
    /// Building's returns are listed here.
    static let returns = CGPoint(x: names, y: 291)
    /// Building to Landing CI fan out, a lane a card.
    static let fans = 1...4
    /// The most cards a station fans out; the rest are counted beside the fan.
    static let mostLanes = 14

    static func node(_ station: Int) -> CGPoint { CGPoint(x: line, y: ys[station]) }
    static func label(_ station: Int) -> CGPoint { CGPoint(x: names, y: ys[station] - 4) }
    /// The straight stretch of a station's outgoing line its cards fan out on.
    static func fan(_ station: Int) -> (a: CGFloat, b: CGFloat) { (ys[station] + 32, ys[station + 1] - 32) }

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
    private static func corners(_ station: Int, _ offset: CGFloat, split: Bool) -> [CGPoint] {
        let (a, b) = fan(station), d = abs(offset), from = node(station), to = node(station + 1)
        guard split else { return [from, to] }
        return [from, CGPoint(x: line, y: a), CGPoint(x: line + offset, y: a + d), CGPoint(x: line + offset, y: b - d), CGPoint(x: line, y: b), to]
    }
    /// A card's lane, `index` of `count`: Building's, where chips ride, or Review's to Landing CI's, where they rest.
    static func lane(_ station: Int, _ index: Int, of count: Int) -> Lane { station == 1 ? branch(index, of: count) : rest(station, index, of: count) }

    private static func branch(_ index: Int, of count: Int) -> Lane {
        let gap = gap(count), offset = (CGFloat(index) - CGFloat(count - 1) / 2) * gap, d = abs(offset)
        let (a, b) = fan(1), half = (b - a) / 2
        // the outer two start at their straight run's end, an inner one a little later, clear of the rail beside it
        let reach = half - (index == 0 || index == count - 1 ? 22 : 29)
        return Lane(points: corners(1, offset, split: true), at: CGPoint(x: line + offset, y: (a + b) / 2), offset: offset, inline: gap < beside, room: half - d - bend, span: max(2, reach - d))
    }
    private static func rest(_ station: Int, _ index: Int, of count: Int) -> Lane {
        let one = gap(count), rows = one < closest, gap = rows ? 76 / CGFloat(count - 1) : one
        let offset = (CGFloat(index) - CGFloat(count - 1) / 2) * gap, inline = gap < beside
        // the name after the chip counts in what's centred
        let shift: CGFloat = rows ? CGFloat(index % 2) * 55 - 35 : inline ? -9 : 0
        let (a, b) = fan(station), half = (b - a) / 2 - abs(offset)
        return Lane(points: corners(station, offset, split: count > 1), at: CGPoint(x: line + offset, y: (a + b) / 2 + shift), offset: offset, inline: inline, room: rows ? 0 : half - shift - bend)
    }
    /// "+3 more", for the cards past the lanes.
    static func more(_ station: Int) -> CGPoint { let (a, b) = fan(station); return CGPoint(x: line + 54, y: (a + b) / 2) }

    /// How wide a card's time is beside its chip, with the space around it; 0 where it doesn't fit.
    static func timeWidth(_ time: String, room: CGFloat) -> CGFloat {
        let least = CGFloat(time.count) * 3 + 4
        return time.isEmpty || least > room ? 0 : min(room, least + (time.hasSuffix("m") ? 5 : 2))
    }
    static func nameWidth(_ who: String) -> CGFloat { CGFloat(who.count) * 3.4 + 2 }

    /// The chips of a station that has no lanes: two rows of three under its name.
    static func chips(_ station: Int, _ n: Int) -> [CGPoint] {
        let l = label(station)
        return (0..<min(n, 6)).map { CGPoint(x: l.x + 16 + CGFloat($0 % 3) * 32, y: l.y + 32 + CGFloat($0 / 3) * 15) }
    }

    /// A corner's cut: a fork's is tighter than the line's own bends.
    static let fork: CGFloat = 9, turn: CGFloat = 14
}
