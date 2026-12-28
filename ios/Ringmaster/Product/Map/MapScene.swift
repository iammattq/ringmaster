import SwiftUI

/// A line with its corners rounded, and where a point along it is.
struct MapPath: Sendable {
    let path: Path
    let length: CGFloat
    private let points: [CGPoint], runs: [CGFloat]

    init(_ corners: [CGPoint], cut: (Int) -> CGFloat) {
        var path = Path(), points = [corners[0]]
        path.move(to: corners[0])
        for i in corners.indices.dropFirst().dropLast() {
            let c = corners[i], size = cut(i)
            func toward(_ p: CGPoint) -> CGPoint {
                let k = min(0.45, size / max(0.001, hypot(p.x - c.x, p.y - c.y)))
                return CGPoint(x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k)
            }
            let a = toward(corners[i - 1]), b = toward(corners[i + 1])
            path.addLine(to: a); path.addQuadCurve(to: b, control: c)
            points += (0...6).map { n in
                let t = CGFloat(n) / 6, u = 1 - t
                return CGPoint(x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y)
            }
        }
        path.addLine(to: corners.last!); points.append(corners.last!)
        var runs: [CGFloat] = [0]
        for (a, b) in zip(points, points.dropFirst()) { runs.append(runs.last! + hypot(b.x - a.x, b.y - a.y)) }
        self.path = path; self.points = points; self.runs = runs; length = runs.last!
    }
    /// A station's line or one of its lanes.
    init(lane corners: [CGPoint]) { self.init(corners) { _ in MapLayout.fork } }
    init(_ corners: [MapWaits.Corner]) { self.init(corners.map(\.at)) { corners[$0].tight ? MapLayout.fork : MapLayout.turn } }

    func point(at d: CGFloat) -> CGPoint {
        guard let i = runs.firstIndex(where: { $0 >= d }), i > 0 else { return d <= 0 ? points[0] : points.last! }
        let n = runs[i] - runs[i - 1], t = n > 0 ? (d - runs[i - 1]) / n : 0, a = points[i - 1], b = points[i]
        return CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    }
    /// Which way it goes there, in degrees: 90 is down.
    func turn(at d: CGFloat) -> CGFloat { let a = point(at: d - 1), b = point(at: d + 1); return atan2(b.y - a.y, b.x - a.x) * 180 / .pi }
    /// How far along it the point nearest to `p` is.
    func nearest(to p: CGPoint) -> CGFloat {
        var best: (at: CGFloat, gap: CGFloat) = (0, .infinity)
        for i in points.indices.dropFirst() {
            let a = points[i - 1], b = points[i], n = runs[i] - runs[i - 1]
            guard n > 0 else { continue }
            let t = min(1, max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (n * n)))
            let gap = hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y)
            if gap < best.gap { best = (runs[i - 1] + n * t, gap) }
        }
        return best.at
    }
}

/// The stretch of its lane a card moves along: its middle, how far a chip goes each side of it, and the run each side for its time.
struct MapRun: Equatable, Sendable {
    var middle: CGPoint, span: CGFloat, inline: Bool, half: CGFloat

    init(_ station: Int, _ index: Int, of count: Int, on map: MapLayout) {
        let own = map.lane(station, index, of: count)
        if station == 1 { middle = own.at; span = own.span; inline = own.inline; half = own.room; return }
        // chips resting in two rows have no run: they stay in their rows
        guard own.room > 0 else { middle = own.at; span = 0; inline = own.inline; half = 0; return }
        let only = map.lane(station, 0, of: 1), off = abs(own.offset), (a, b) = map.fan(station)
        middle = CGPoint(x: own.at.x, y: only.at.y); span = max(2, (b - a) / 2 - off - 22); inline = own.inline; half = only.room - off
    }
    /// A card's place on it: how far below the middle its chip is; its name and time go on its roomier side, `x` and on
    /// (`before`: back from `x`), in `room`. `lean`: how far the words over its chip keep clear of the lane beside it.
    func seat(_ card: MapCard, _ now: Date) -> (at: CGFloat, before: Bool, room: CGFloat, x: CGFloat, lean: CGFloat) {
        let at = span * (2 * CGFloat(card.ride?.place(now) ?? 0) - 1), before = at > 0
        let near: CGFloat = before && card.history?.backs.isEmpty == false ? 32 : 16, name = inline ? card.who.map(MapLayout.nameWidth) ?? 0 : 0
        let over = inline ? 0 : max(0, CGFloat(card.overChip.count) * 2.5 / 2 - 15)
        return (at, before, max(0, half + abs(at) - near - name), before ? -near - name : near + name, card.steps != nil && over > 0 ? -over * at / span : 0)
    }
}

extension MapCard {
    /// "eng1 · step 3 of 5"
    var overChip: String { [who, steps].compactMap(\.self).joined(separator: " · ") }
}

/// All that a state puts on the map, worked out once for it: the lines, and where each card is.
struct MapScene: Sendable {
    struct Place: Sendable {
        var card: MapCard
        var station: Int, index: Int
        /// On a lane.
        var run: MapRun?
        /// Beside its station; none past the chips there are places for.
        var spot: CGPoint?
        func chip(_ now: Date) -> CGPoint? { run.map { CGPoint(x: $0.middle.x, y: $0.middle.y + $0.seat(card, now).at) } ?? spot }
    }
    struct Wait: Sendable { var from: String, to: String, rule: Bool, aside: CGFloat, route: [MapWaits.Corner] }

    var stops: [Station]
    /// Where everything is: without the stations its project doesn't use.
    private(set) var map = MapLayout.whole
    /// Each station's lines to the next: a lane a card, or the one line.
    var lines: [[MapPath]] = []
    /// The cards on them, and how many more there are.
    var seated: [(cards: [MapCard], more: Int)] = []
    var places: [String: Place] = [:]
    var waits: [Wait] = []
    var queued: [CGPoint] = []
    var returns: [MapCard]
    /// Prod's words: the version it holds and how long ago it went out.
    var prod: String?

    init(_ state: BoardState, stops: [Station], on map: MapLayout = .whole, now: Date) {
        self.stops = stops
        returns = stops[1].cards.filter { $0.history?.backs.isEmpty == false }
        seated = stops.enumerated().map { i, s in MapLayout.fans.contains(i) ? Station.seated(s.cards, at: i) : ([], 0) }
        if let live = MapVersions(state).live, let at = MapTime.date(live.deploy?.deployedAt) {
            prod = "\(live.tag) · deployed \(Station.elapsed(max(0, now.timeIntervalSince(at) / 60)).split(separator: " ")[0])"
        }
        lay(map)
    }
    /// The same cards on another map: a station came or went, or is on its way.
    mutating func lay(_ map: MapLayout) {
        self.map = map
        places = [:]
        lines = (0..<8).map { [seated] i in
            let n = max(1, seated[i].cards.count)
            guard map.has(i) else { return [] }
            guard MapLayout.fans.contains(i) else { return [MapPath(lane: [map.node(i), map.node(map.next(i))])] }
            return (0..<n).map { MapPath(lane: map.lane(i, $0, of: n).points) }
        }
        var order: [Place] = []
        for (i, s) in stops.enumerated() {
            let chips = Station.chips(s.cards, at: i), fan = MapLayout.fans.contains(i), spots = fan ? [] : map.chips(i, chips.count), n = seated[i].cards.count
            for (k, card) in chips.enumerated() {
                order.append(Place(card: card, station: i, index: k, run: fan && k < n ? MapRun(i, k, of: n, on: map) : nil, spot: k < spots.count ? spots[k] : nil))
            }
        }
        for p in order { places[p.card.id] = p }
        queued = order.filter { $0.station == 0 }.compactMap(\.spot)
        // the line that goes farthest is the farthest out, and those to lanes side by side go in the lanes' order: none crosses another
        let pairs = order.flatMap { p in p.card.waitsOn.compactMap { id in places[id].flatMap { MapLayout.fans.contains($0.station) ? (from: p, to: $0) : nil } } }
        var ways: [(key: String, to: Place)] = []
        for (from, to) in pairs where !ways.contains(where: { $0.key == "\(to.card.id) \(from.card.rule)" }) { ways.append(("\(to.card.id) \(from.card.rule)", to)) }
        ways.sort { ($0.to.station, -$0.to.index) < ($1.to.station, -$1.to.index) }
        let apart = MapWaits.asides(ways.count), counts = seated.enumerated().map { i, s in MapLayout.fans.contains(i) ? s.cards.count : stops[i].cards.count }
        waits = pairs.compactMap { from, to in
            guard let k = ways.firstIndex(where: { $0.key == "\(to.card.id) \(from.card.rule)" }) else { return nil }
            return Wait(from: from.card.id, to: to.card.id, rule: from.card.rule, aside: apart[k], route: MapWaits.route(to: to.station, index: to.index, lanes: counts, aside: apart[k], on: map))
        }
    }

    /// The lanes are close, so their lines and cars are thinner.
    func dense(_ i: Int) -> Bool { let n = seated[i].cards.count; return n > 0 && (n > 6 || map.lane(i, 0, of: n).inline) }
    func caption(_ i: Int) -> String { i == 8 ? prod ?? stops[i].caption : stops[i].caption }
    /// The line's own colour out of a station that has no lanes.
    func railTone(_ i: Int) -> Tone { i == 1 ? .idle : stops[i == 7 ? 8 : i == 2 ? map.next(2) : i].tone }
    func tone(_ p: Place, _ now: Date) -> Tone { p.run == nil ? stops[p.station].tone : p.card.tone(on: p.station == 1 ? .good : stops[p.station].rest, now) }

    enum Hit: Equatable { case card(String), station(String), pm }
    /// What a tap at `p` opens: the nearest card in `reach`, its size or a finger's; then a station by its ring, its name or
    /// its count of more; the PM; and last a station by its lines, between its cards.
    func hit(_ p: CGPoint, reach: CGFloat, camera: MapCamera, now: Date) -> Hit? {
        func inside(_ c: CGPoint, _ half: CGSize) -> Bool { abs(c.x - p.x) <= half.width && abs(c.y - p.y) <= half.height }
        func far(_ c: CGPoint) -> CGFloat { hypot(c.x - p.x, c.y - p.y) }
        let card = places.values.filter { $0.run != nil || camera.items > 0.5 }.compactMap { q in q.chip(now).map { (id: q.card.id, at: $0) } }
            .filter { inside($0.at, CGSize(width: max(reach, 15), height: max(reach, 6))) }.min { far($0.at) < far($1.at) }
        if let card { return .card(card.id) }
        let ring = max(reach, MapDraw.ring + 4), square = CGSize(width: ring, height: ring)
        if let i = stops.indices.first(where: { i in
            guard map.has(i) else { return false }
            let l = map.label(i), more = map.more(min(max(i, 1), 4))
            return inside(map.node(i), square) || camera.detail < 1 && CGRect(x: l.x - 4, y: l.y - 16, width: 180, height: 44).contains(p)
                || seated[i].more > 0 && camera.items > 0.5 && CGRect(x: more.x - 4, y: more.y - 10, width: 50, height: 20).contains(p)
        }) { return .station(stops[i].name) }
        if inside(MapLayout.pm, CGSize(width: ring + 10, height: ring + 10)) { return .pm }
        return MapLayout.fans.last { i in lines[i].contains { far($0.point(at: $0.nearest(to: p))) <= reach } }.map { .station(stops[$0].name) }
    }
}
