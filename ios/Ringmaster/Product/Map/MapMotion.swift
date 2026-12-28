import SwiftUI

/// What is on its way on the map (board/src/flow/Trains.tsx): a build setting out or coming back, a card going from one
/// station to the next, and a chip whose lane moved. Times are seconds on the phone's clock, never the board's.
@MainActor final class MapMotion {
    private static let fade = 0.2, travel = 0.3, arrival = 0.62, longest = 3.7
    /// About 1.9 s from one station to the next, stopping at each; a longer way in shorter hops, under 4 s with its fades.
    nonisolated static func hop(_ hops: Int) -> Double { min(0.62 * 3, 3.7 / Double(max(1, hops))) }
    /// Cards that move at once set off this far apart, the last within 2 s.
    nonisolated static func beat(_ cards: Int) -> Double { min(0.25, 2 / Double(max(1, cards - 1))) }
    struct Moment: Equatable { var hop: Int, along: CGFloat, leaving: CGFloat, moving: CGFloat, here: CGFloat }
    /// `t` after it set off: the hop it is on, how far along it, and how much shows of the chip that leaves, the one that moves
    /// and the one that arrives, together never more than one. No hops (Reduce Motion): it fades out, then in.
    nonisolated static func moment(_ t: Double, _ hops: Int) -> Moment {
        func clamp(_ x: Double) -> CGFloat { CGFloat(min(1, max(0, x))) }
        let each = hops > 0 ? hop(hops) : 0.2, n = max(1, hops), out = clamp(t / 0.2), here = clamp((t - Double(n) * each) / 0.2)
        let hop = min(n - 1, max(0, Int((t / each).rounded(.down))))
        return Moment(hop: hop, along: MapCamera.smooth(CGFloat(t / each - Double(hop))), leaving: 1 - out, moving: hops > 0 ? out - here : 0, here: here)
    }

    /// A card between two stations.
    struct Trip {
        var from: MapScene.Place
        /// The stations it goes by, from the one it leaves to the one it goes to: they stay on the map until it is there.
        var way: [Int]
        var start: Double, hops: Int
        var to: Int { way.last! }
        /// Zoomed in, where the chips beside a station show.
        var near: Bool
        /// It goes on from where an earlier trip had it: no chip leaves.
        var rolling = false
        var origin: CGPoint
        /// Which way its chip points as it sets off, and the line it is on now.
        var turn: CGFloat = 0, on = 0
        var legs: [(line: MapPath, index: Int, from: CGFloat, size: CGFloat)] = []
        /// The lines moved under it: it eases over from where it was.
        var slip: (at: CGPoint, since: Double)?
        var end = CGPoint.zero
        var last: CGPoint?
    }
    struct Train { var backs = -1, start = -Double.infinity }

    private(set) var scene: MapScene?
    private(set) var trips: [String: Trip] = [:]
    private var trains: [String: Train] = [:], slid: [String: (at: CGPoint, since: Double)] = [:]
    private var ready = false, first = 0.0, until = 0.0

    /// Whether anything moves faster than time itself does.
    func busy(_ time: Double) -> Bool { time < until }
    private func wake(_ to: Double) { until = max(until, to) }

    /// A new state. `ready`: the cards' ways so far are read, or can't be, so the builds can set out. `instant`: nothing
    /// moves; with `fades` (Reduce Motion) a card that changed station still fades out of one place and into the other.
    func take(_ new: MapScene, ready: Bool, near: Bool, instant: Bool, fades: Bool = false, now: Date, time: Double) {
        defer { scene = new; self.ready = ready }
        let old = scene
        if old == nil { first = time; wake(time + Self.arrival + 0.1) }
        if instant { slid = [:]; if !fades { trips = [:] } }
        // builds: each sets out along its lane once, and again when it is sent back
        for (k, card) in new.seated[1].cards.enumerated() {
            let backs = card.history?.backs.count ?? 0
            guard ready, trains[card.id]?.backs != backs else { continue }
            trains[card.id] = Train(backs: backs, start: instant ? -.infinity : time + Double(k) * 0.15)
            wake(time + Double(k) * 0.15 + 2.85 + 2.5)
        }
        trains = trains.filter { new.places[$0.key]?.station == 1 }
        guard let old, !instant || fades else { return }

        let going = trips
        trips = trips.filter { new.places[$0.key]?.station == $0.value.to }
        let moved = new.stops.flatMap(\.cards).compactMap { new.places[$0.id] }.filter { p in old.places[p.card.id].map { $0.station < p.station } ?? false }
        for (k, p) in moved.enumerated() {
            let id = p.card.id
            if !fades, var trip = going[id], !trip.legs.isEmpty {
                if let last = trip.last { // on from where it is, to its new station
                    let leg = trip.legs[trip.on], station = trip.way[trip.on], way = new.map.way(station, p.station)
                    trip = Trip(from: MapScene.Place(card: p.card, station: station, index: leg.index), way: way, start: time, hops: way.count - 1, near: near, rolling: true, origin: last, turn: heading(trip, time))
                } else { trip.way = new.map.way(trip.from.station, p.station); trip.hops = trip.way.count - 1 } // not set off yet: straight there
                trips[id] = trip; continue
            }
            let before = old.places[id]!, seat = before.chip(now), node = new.map.node(before.station), way = new.map.way(before.station, p.station)
            let origin = before.run != nil || near ? seat ?? node : node
            trips[id] = Trip(from: before, way: way, start: time + Double(k) * Self.beat(moved.count), hops: fades ? 0 : way.count - 1, near: near, origin: origin, turn: before.run == nil ? 0 : 90)
            // brought to its lane: it has set out already
            if p.station == 1 { trains[id] = Train(backs: p.card.history?.backs.count ?? 0) }
        }
        for id in trips.keys { plan(id, new, now, time, fresh: moved.contains { $0.card.id == id }) }
        if instant { return }
        // a chip whose lane moved goes over to it
        for (id, p) in new.places {
            guard trips[id] == nil, let was = old.places[id], was.station == p.station, let run = p.run, let before = was.run, run != before, let at = was.chip(now) else { continue }
            slid[id] = (at, time); wake(time + Self.travel + 0.05)
        }
    }

    /// Its lines: out of each station on its way, then the one it stops on. It leaves on its own and passes a station on the middle one.
    private func plan(_ id: String, _ scene: MapScene, _ now: Date, _ time: Double, fresh: Bool) {
        guard var trip = trips[id], let place = scene.places[id] else { return }
        trip.end = place.run != nil || trip.near ? place.chip(now) ?? scene.map.node(place.station) : scene.map.node(place.station)
        var ways = zip(trip.way, trip.way.dropFirst()).map { s, next in
            let last = scene.lines[s].count - 1; return (s, s == trip.from.station ? min(trip.from.index, last) : last / 2, next)
        }
        if place.run != nil { ways.append((trip.to, min(place.index, scene.lines[trip.to].count - 1), scene.map.next(trip.to))) }
        trip.legs = ways.enumerated().map { k, way in
            // a station that came after it set off: it goes on past it
            let own = scene.map.next(way.0) == way.2, lanes = max(1, scene.seated[way.0].cards.count)
            let line = own ? scene.lines[way.0][way.1] : MapPath(lane: MapLayout.fans.contains(way.0) ? scene.map.lane(way.0, way.1, of: lanes, to: way.2).points : [scene.map.node(way.0), scene.map.node(way.2)])
            let a = k == 0 ? line.nearest(to: trip.origin) : 0
            return (line, way.1, a, (k == trip.hops ? line.nearest(to: trip.end) : line.length) - a)
        }
        if !fresh, let last = trip.last { trip.slip = (last, time) }
        trips[id] = trip
        wake(trip.start + (trip.hops > 0 ? Double(trip.hops) * Self.hop(trip.hops) : Self.fade) + Self.fade + 0.05)
    }
    private func rail(_ trip: Trip, _ hop: Int, _ u: CGFloat) -> (at: CGPoint, on: Int) {
        let mine = hop == trip.hops - 1 ? Array(trip.legs[hop...]) : [trip.legs[hop]]
        var left = u * mine.reduce(0) { $0 + $1.size }, k = 0
        while k < mine.count - 1, left > mine[k].size { left -= mine[k].size; k += 1 }
        return (mine[k].line.point(at: mine[k].from + left), hop + k)
    }
    private func spot(_ trip: Trip, _ time: Double) -> CGPoint {
        let m = Self.moment(time - trip.start, trip.hops), p = rail(trip, m.hop, m.along).at, stop = rail(trip, trip.hops - 1, 1).at
        let off = m.hop == trip.hops - 1 ? MapCamera.smooth(2 * m.along - 1) : 0 // from the line to a chip beside it
        return CGPoint(x: p.x + (trip.end.x - stop.x) * off, y: p.y + (trip.end.y - stop.y) * off)
    }

    private func heading(_ trip: Trip, _ time: Double) -> CGFloat {
        let m = Self.moment(time - trip.start, trip.hops), to: CGFloat = scene?.places[trip.from.card.id]?.run == nil ? 0 : 90
        return trip.turn + (to - trip.turn) * (CGFloat(m.hop) + m.along) / CGFloat(max(1, trip.hops))
    }

    // MARK: Stations that come and go

    /// How long the line takes to open or close (board/src/flow/coming.ts).
    nonisolated static let opening = 0.46
    /// The stations the map is without, once it has one; while one comes or goes, those it was without and since when.
    private(set) var gone: [Int]?
    private var change: (from: [Int], start: Double)?
    private var unused: [Int] = []
    var changing: Bool { change != nil }

    /// Those its project doesn't use that have no card: at them, or on its way in, out or past.
    private func free(_ stops: [Station], _ time: Double) -> [Int] {
        unused.filter { i in stops[i].cards.isEmpty && !trips.values.contains { $0.way.contains(i) && Self.moment(time - $0.start, $0.hops).here < 1 } }
    }
    private func go(to next: [Int], atOnce: Bool, _ now: Date, _ time: Double) {
        for (id, trip) in trips where Self.moment(time - trip.start, trip.hops).here >= 1 { landed(id) } // before its line goes
        if !atOnce, let gone { change = (gone, time); wake(time + Self.opening + 0.05) } else { change = nil }
        gone = next
        if change == nil { lay(MapLayout(gone: next), now, time) }
    }
    /// Whether a state with these stops can be taken now. A station that a card needs comes first, and nothing else changes
    /// while the line opens or closes; another look is then `due`.
    func open(for stops: [Station], unused: [Int], atOnce: Bool, now: Date, time: Double) -> Bool {
        self.unused = unused
        if let change {
            guard atOnce || time - change.start >= Self.opening else { return false }
            self.change = nil; lay(MapLayout(gone: gone ?? []), now, time)
        }
        let free = free(stops, time)
        guard let gone else { self.gone = free; return true }
        let still = gone.filter(free.contains)
        if still != gone { go(to: still, atOnce: atOnce, now, time) }
        return change == nil
    }
    /// After a state was taken: the ones that nothing needs any more go. Whether any does.
    func close(atOnce: Bool, now: Date, time: Double) -> Bool {
        guard let scene, let gone, change == nil else { return false }
        let free = free(scene.stops, time)
        guard free != gone else { return false }
        go(to: free, atOnce: atOnce, now, time)
        return true
    }
    /// The map should be looked at again: the line has opened or closed, or the last card is out of a station that then goes.
    func due(_ time: Double) -> Bool {
        if let change { return time - change.start >= Self.opening }
        guard let scene, let gone else { return false }
        return free(scene.stops, time) != gone
    }
    /// The scene at `time`, with the line as far open as it is then.
    func scene(at time: Double, _ now: Date) -> MapScene? {
        if let change, let gone { lay(MapLayout(gone: gone, from: change.from, MapCamera.smooth(CGFloat((time - change.start) / Self.opening))), now, time) }
        return scene
    }
    /// Everything on another map: what is on its way moves with the station it is by.
    private func lay(_ map: MapLayout, _ now: Date, _ time: Double) {
        guard var new = scene, new.map != map else { return }
        let old = new.map, by = { (i: Int) in map.ys[i] - old.ys[i] }
        new.lay(map); scene = new
        for (id, var trip) in trips {
            let from = by(trip.from.station), at = trip.on < trip.way.count ? by(trip.way[trip.on]) : 0
            trip.from.run?.middle.y += from; trip.from.spot?.y += from; trip.origin.y += from
            trip.last?.y += at; trip.slip?.at.y += at
            trips[id] = trip
            plan(id, new, now, time, fresh: true)
        }
        for id in slid.keys { if let p = new.places[id] { slid[id]!.at.y += by(p.station) } }
    }

    struct Moving { var card: MapCard, tone: Tone, at: CGPoint, turn: CGFloat, opacity: CGFloat, leaving: (place: MapScene.Place, opacity: CGFloat)? }
    /// The cards between stations at `time`; one that has arrived is gone from here.
    func moving(_ time: Double, _ now: Date) -> [Moving] {
        guard let scene else { return [] }
        var out: [Moving] = []
        for (id, trip) in trips.sorted(by: { $0.key < $1.key }) {
            guard let place = scene.places[id], !trip.legs.isEmpty else { trips[id] = nil; continue }
            let m = Self.moment(time - trip.start, trip.hops)
            if m.here >= 1 { landed(id); continue }
            let left: (place: MapScene.Place, opacity: CGFloat)? = m.leaving > 0 && !trip.rolling ? (place: trip.from, opacity: m.leaving) : nil
            guard trip.hops > 0 else { out.append(Moving(card: place.card, tone: scene.tone(place, now), at: trip.end, turn: 0, opacity: 0, leaving: left)); continue }
            let since = trip.slip?.since ?? trip.start, over = trip.slip == nil ? Self.hop(trip.hops) / 2 : Self.fade
            let was = trip.slip?.at ?? trip.origin, begin = spot(trip, since), p = spot(trip, time), k = 1 - MapCamera.smooth(CGFloat((time - since) / over))
            let at = CGPoint(x: p.x + (was.x - begin.x) * k, y: p.y + (was.y - begin.y) * k)
            if trip.rolling || time > trip.start { trips[id]?.last = at; trips[id]?.on = rail(trip, m.hop, m.along).on }
            out.append(Moving(card: place.card, tone: scene.tone(place, now), at: at, turn: heading(trip, time),
                              opacity: trip.rolling ? 1 - m.here : m.moving, leaving: left))
        }
        return out
    }
    private func landed(_ id: String) { trips[id] = nil; trains[id]?.start = -.infinity }
    /// How much a card's own chip shows while it is still on its way there.
    func arrived(_ id: String, _ time: Double) -> CGFloat { trips[id].map { Self.moment(time - $0.start, $0.hops).here } ?? 1 }

    /// A card on its lane at `time`: where, which way it points, whether it is on its way back, and how much of it shows.
    func seat(_ p: MapScene.Place, _ time: Double, _ now: Date) -> (at: CGPoint, turn: CGFloat, back: Bool, opacity: CGFloat)? {
        guard let scene, let rest = p.chip(now) else { return nil }
        let id = p.card.id
        if p.station == 1, trips[id] == nil {
            guard ready else { return (rest, 90, false, time - first < Self.arrival ? 0 : 1) }
            if let train = trains[id], p.index < scene.lines[1].count {
                let line = scene.lines[1][p.index], t = time - train.start, back = 0.3 * 7.5, depart = train.backs > 0 ? back + 0.6 : 0
                let ride = 1.3 + 1.2 * (p.card.ride?.place(now) ?? 0)
                if t < depart + ride {
                    let home = train.backs > 0 && t < back, end = line.nearest(to: rest)
                    let d = home ? line.length * (1 - MapCamera.smooth(CGFloat(t / back))) : end * MapCamera.smooth(CGFloat((t - depart) / ride))
                    var turn = line.turn(at: d); if turn < -40 { turn += 180 } else if turn > 140 { turn -= 180 }
                    return (line.point(at: d), turn, home, min(1, max(0, (min(d, line.length - d) - 22) / 15)))
                }
            }
        }
        if let from = slid[id] {
            let k = MapCamera.smooth(CGFloat((time - from.since) / Self.travel))
            if k < 1 { return (CGPoint(x: from.at.x + (rest.x - from.at.x) * k, y: from.at.y + (rest.y - from.at.y) * k), 90, false, 1) }
            slid[id] = nil
        }
        return (rest, 90, false, 1)
    }
}
