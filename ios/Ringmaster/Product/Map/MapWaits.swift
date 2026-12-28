import Foundation

/// The dashed line from a held card to the one it waits on (board/src/flow/waits.ts). The phone's line runs straight down,
/// so it runs down the line's left side, past each station outside its last lane.
enum MapWaits {
    struct Corner: Equatable {
        var at: CGPoint
        /// Turned as the lanes' forks are.
        var tight = false
        /// Where the lane of the card waited on starts.
        var last = false
    }
    /// The straight bit on the card's own lane before the card.
    private static let before: CGFloat = 20

    /// How far from the line each of `n` dashed lines runs, one for each card waited on.
    static func asides(_ n: Int) -> [CGFloat] {
        let step = min(8, 16 / CGFloat(max(1, n - 1)))
        return (0..<n).map { 12 + CGFloat($0) * step }
    }

    /// From Queued to station `to` and on along lane `index` there, `aside` of the line; `lanes`: how many each station
    /// has. With no `index` (a card past its station's lanes) it ends at that station's ring.
    static func route(to: Int, index: Int?, lanes: [Int], aside: CGFloat, on map: MapLayout = .whole) -> [Corner] {
        func at(_ y: CGFloat, _ over: CGFloat) -> CGPoint {
            CGPoint(x: min(MapLayout.width - 3, max(3, MapLayout.line - over)), y: min(map.height - 3, max(3, y)))
        }
        var out = [Corner(at: at(map.ys[0], aside))]
        guard to >= 1 else { return out }
        for s in 1...to where map.has(s) {
            let count = max(1, lanes[s]), (a, b) = map.fan(s), over: CGFloat
            if s == to, let index, index < count {
                let gap = count > 1 ? map.lane(s, 1, of: count).offset - map.lane(s, 0, of: count).offset : .infinity
                over = min(aside, gap / 2) - map.lane(s, index, of: count).offset
            } else { over = abs(map.lane(s, 0, of: count).offset) + aside }
            out.append(Corner(at: at(map.ys[s], aside), last: s == to))
            let more = over - aside
            if abs(more) > 0.5 {
                let lead = tan(.pi / 8) * aside * (more < 0 ? -1 : 1), run = abs(more)
                out += [at(a - lead, aside), at(a - lead + run, over), at(b + lead - run, over), at(b + lead, aside)].map { Corner(at: $0, tight: true) }
            }
        }
        return out + [Corner(at: at(map.node(map.next(to)).y, aside))]
    }

    private static func size(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(b.x - a.x, b.y - a.y) }
    private struct Spot { var run: CGFloat = 0, gap = CGFloat.infinity, way = CGVector.zero }
    /// How far along a route a point is, how far off it, and which way the route goes there: by the lane's own part when the
    /// card is on its lane, by any part while it is on its way.
    private static func nearest(_ route: [Corner], _ p: CGPoint, _ aside: CGFloat) -> Spot {
        var best = Spot(), own = Spot(), run: CGFloat = 0, last = false
        for (c, d) in zip(route, route.dropFirst()) {
            let n = size(c.at, d.at)
            last = last || c.last
            guard n > 0 else { continue }
            let way = CGVector(dx: (d.at.x - c.at.x) / n, dy: (d.at.y - c.at.y) / n)
            let t = min(n, max(0, (p.x - c.at.x) * way.dx + (p.y - c.at.y) * way.dy)), gap = hypot(c.at.x + way.dx * t - p.x, c.at.y + way.dy * t - p.y)
            if gap < best.gap - 1e-6 { best = Spot(run: run + t, gap: gap, way: way) }
            if last, gap < own.gap - 1e-6 { own = Spot(run: run + t, gap: gap, way: way) }
            run += n
        }
        return own.gap < aside + 1 ? own : best
    }
    private static func part(_ route: [Corner], _ from: CGFloat, _ to: CGFloat) -> [Corner] {
        var out: [Corner] = [], run: CGFloat = 0
        for (c, d) in zip(route, route.dropFirst()) {
            let n = size(c.at, d.at)
            func at(_ r: CGFloat) -> CGPoint { CGPoint(x: c.at.x + (d.at.x - c.at.x) * (r - run) / n, y: c.at.y + (d.at.y - c.at.y) * (r - run) / n) }
            if n > 0, from <= run + n, to >= run {
                if out.isEmpty { out.append(Corner(at: at(max(from, run)), tight: true)) }
                out.append(to <= run + n ? Corner(at: at(to), tight: true) : d)
            }
            run += n
        }
        return out
    }

    /// Beside its row, a line passes no other chip: over the first row or under the second (`way`), each chip's at its own
    /// height, and past all the chips (`end`) before it turns off.
    static func row(_ spot: CGPoint, _ spots: [CGPoint], side: CGFloat) -> (way: CGFloat, high: CGFloat, end: CGFloat) {
        let passed = spots.count { $0.y == spot.y && ($0.x - spot.x) * side > 0 }
        return (spot.y > MapLayout.whole.chips(0, 1)[0].y ? 1 : -1, 1 + CGFloat(passed), side * (spots.map { $0.x * side }.max() ?? 0) + side * 21)
    }
    /// From one of Queued's chips to its route, zoomed in: beside its row, then straight on or up or down to it, the
    /// shorter; by the station's ring if neither meets it. `run`: where along the route it comes in.
    private static func wayOut(_ spot: CGPoint, _ spots: [CGPoint], _ route: [Corner], _ aside: CGFloat) -> (points: [CGPoint], run: CGFloat) {
        let node = MapLayout.whole.node(0), name: [CGFloat] = [MapLayout.names, MapLayout.names + 150]
        var best: (points: [CGPoint], run: CGFloat, size: CGFloat)?, ring = best
        for side: CGFloat in [1, -1] {
            let row = row(spot, spots, side: side), y = spot.y + (6 + row.high) * row.way, past = name[side > 0 ? 1 : 0] + side * 5
            let end = side * max(row.end * side, past * side) + side * (aside - 12), start = CGPoint(x: spot.x, y: y), corner = CGPoint(x: end, y: y)
            let tries = [(start, CGVector(dx: side, dy: 0), [start]), (corner, CGVector(dx: 0, dy: -1), [start, corner]), (corner, CGVector(dx: 0, dy: 1), [start, corner])]
            for (from, way, via) in tries {
                var run: CGFloat = 0
                for (c, d) in zip(route, route.dropFirst()).prefix(2) {
                    let n = size(c.at, d.at)
                    guard n > 0 else { continue }
                    let u = CGVector(dx: (d.at.x - c.at.x) / n, dy: (d.at.y - c.at.y) / n), turn = way.dx * u.dy - way.dy * u.dx
                    if abs(turn) > 1e-6 {
                        let far = ((c.at.x - from.x) * u.dy - (c.at.y - from.y) * u.dx) / turn, t = ((c.at.x - from.x) * way.dy - (c.at.y - from.y) * way.dx) / turn
                        let length = far + abs(via.last!.x - start.x)
                        if far > 0, t >= 0, t <= n, way.dx * u.dx + way.dy * u.dy > -0.01, best.map({ $0.size > length }) ?? true { best = (via, run + t, length) }
                    }
                    run += n
                }
            }
            let around = abs(end - start.x) + abs(end - node.x)
            if ring.map({ around < $0.size }) ?? true { ring = ([start, corner, CGPoint(x: end, y: node.y)], aside, around) }
        }
        let way = best ?? ring!
        return (way.points, way.run)
    }

    /// A held card's line, drawn from the card it waits on (`end`) back to it (`from`), so the lines of two that wait on
    /// the same card are one, dash on dash. On the full map it ends at Queued's ring; `near`, 0 to 1, is how far zoomed in
    /// to Queued's chips it is: then a second piece goes from its own chip, at `spot`, to meet the first.
    static func line(_ route: [Corner], aside: CGFloat, from: CGPoint, end: CGPoint, near: CGFloat = 0, spot: CGPoint? = nil, spots: [CGPoint] = []) -> [[Corner]] {
        let node = MapLayout.whole.node(0), close = nearest(route, end, aside), stop = close.run - close.gap - before
        var start = aside, lead = [Corner(at: from)], own: [Corner] = []
        let chip = near > 0 ? spot : nil
        if let chip {
            let out = wayOut(chip, spots, route, aside), edge = CGPoint(x: from.x, y: from.y + 6 * row(chip, spots, side: 1).way * near)
            lead = ([edge] + out.points.map { CGPoint(x: node.x + ($0.x - node.x) * near, y: node.y + ($0.y - node.y) * near) }).map { Corner(at: $0, tight: true) }
            start += (out.run - start) * near
        }
        var rest = [Corner(at: end)]
        if stop > start {
            rest = part(route, start, stop) + [Corner(at: CGPoint(x: end.x - close.way.dx * before, y: end.y - close.way.dy * before), tight: true)] + rest
            if chip != nil {
                // the pieces meet on the last straight run before the route, clear of its bend
                let p = lead.last!.at, q = rest[0].at, k = max(0.5, 1 - 20 / max(1, size(p, q)))
                let seam = Corner(at: CGPoint(x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k))
                own = lead + [seam]
                lead = [seam]
            }
        }
        return [Array((lead + rest).reversed()), own].filter { !$0.isEmpty }.map { piece in
            piece.enumerated().filter { i, c in i == 0 || i == piece.count - 1 || size(c.at, piece[i - 1].at) > 0.2 }.map(\.element)
        }
    }
}
