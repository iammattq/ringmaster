import Foundation
import Testing
@testable import Ringmaster

// Every number and word here came out of the web's own code (board/src/flow/) on the same input.

private func near(_ a: CGFloat, _ b: CGFloat, _ by: CGFloat = 0.01) -> Bool { abs(a - b) <= by }
private func near(_ a: CGPoint, _ x: CGFloat, _ y: CGFloat, _ by: CGFloat = 0.01) -> Bool { near(a.x, x, by) && near(a.y, y, by) }
private func near(_ a: [CGPoint], _ b: [(CGFloat, CGFloat)], _ by: CGFloat = 0.01) -> Bool { a.count == b.count && zip(a, b).allSatisfy { near($0, $1.0, $1.1, by) } }

struct MapLayoutTests {
    @Test func buildingsLanes() {
        let one = MapLayout.lane(1, 0, of: 3), close = MapLayout.lane(1, 2, of: 8)
        #expect(near(one.at, 64, 319) && one.offset == -22 && one.span == 59 && !one.inline)
        #expect(near(one.points, [(86, 184), (86, 216), (64, 238), (64, 400), (86, 422), (86, 454)]))
        #expect(near(close.offset, -20.571) && near(close.span, 53.429) && close.inline)
    }
    @Test func restingLanes() {
        let one = MapLayout.lane(2, 0, of: 1), two = MapLayout.lane(2, 1, of: 2), six = MapLayout.lane(3, 4, of: 6), last = MapLayout.lane(2, 13, of: 14)
        #expect(one.points.count == 2 && near(one.at, 86, 574) && one.room == 80)
        #expect(two.offset == 11 && two.room == 69 && near(two.points, [(86, 454), (86, 486), (97, 497), (97, 651), (86, 662), (86, 694)]))
        #expect(near(six.at, 114.8, 814) && near(six.room, 51.2) && !six.inline)
        #expect(near(last.at, 124, 594) && last.room == 0 && last.inline, "fourteen rest in two rows")
    }
    @Test func placesBesideTheLine() {
        #expect(near(MapLayout.more(2), 140, 574))
        #expect(near(MapLayout.chips(0, 5), [(173, 80), (205, 80), (237, 80), (173, 95), (205, 95)]))
        #expect(MapLayout.chips(0, 9).count == 6)
        #expect(MapLayout.timeWidth("8m", room: 60) == 15 && MapLayout.timeWidth("2h 5m", room: 18) == 0 && MapLayout.timeWidth("3d 4h", room: 90) == 21)
    }
}

struct MapWaitTests {
    private let route = MapWaits.route(to: 1, index: 0, lanes: [4, 3, 0, 0, 0, 0, 0, 0, 0], aside: 12)
    @Test func besideEachOther() {
        #expect(MapWaits.asides(1) == [12])
        #expect(zip(MapWaits.asides(4), [12, 17.333, 22.667, 28]).allSatisfy { near($0, $1) })
    }
    @Test func pastEachStation() {
        #expect(near(route.map(\.at), [(74, 52), (74, 184), (74, 211.029), (53, 232.029), (53, 405.971), (74, 426.971), (74, 454)]))
        #expect(route.map(\.last) == [false, true, false, false, false, false, false])
        let far = MapWaits.route(to: 3, index: nil, lanes: [4, 3, 2, 1, 0, 0, 0, 0, 0], aside: 12)
        #expect(near(far.map(\.at), [(74, 52), (74, 184), (74, 211.029), (52, 233.029), (52, 404.971), (74, 426.971), (74, 454), (74, 481.029), (63, 492.029), (63, 655.971), (74, 666.971), (74, 694), (74, 934)]))
    }
    @Test func fromTheCardWaitedOnBackToTheHeldOne() {
        let line = MapWaits.line(route, aside: 12, from: CGPoint(x: 86, y: 52), end: CGPoint(x: 64, y: 300))
        #expect(line.count == 1)
        #expect(near(line[0].map(\.at), [(64, 300), (64, 280), (53, 269), (53, 232), (74, 211), (74, 184), (74, 64), (86, 52)], 0.1))
    }
    @Test func zoomedInItStartsAtItsChip() {
        let line = MapWaits.line(route, aside: 12, from: CGPoint(x: 173, y: 80), end: CGPoint(x: 64, y: 300), near: 1, spot: CGPoint(x: 205, y: 80), spots: MapLayout.chips(0, 4))
        #expect(line.count == 2)
        #expect(near(line[0].last!.at, 94, 72, 0.1) && near(line[1].map(\.at), [(173, 74), (205, 72), (94, 72)], 0.1), "two pieces that meet")
    }
}

struct MapCameraTests {
    private let room = CGRect(x: 0, y: 0, width: 390, height: 700)
    private func held(_ x: CGFloat, _ y: CGFloat, _ scale: CGFloat, from now: MapCamera? = nil) -> MapCamera { MapCamera(x: x, y: y, scale: scale).bound(room, from: now) }
    @Test func theLeastShowsTheWholeMap() {
        #expect(near(MapCamera.least(room), 0.442, 0.001))
        #expect(MapCamera.least(CGRect(x: 0, y: 0, width: 390, height: 300)) == 0.3)
    }
    @Test func aPinchKeepsWhatIsUnderIt() {
        let p = CGPoint(x: 120, y: 300), a = MapCamera(x: -10, y: -40, scale: 1.2), b = a.pinched(at: p, to: 2, room)
        #expect(near(a.onMap(p), b.onMap(p).x, b.onMap(p).y))
        #expect(a.pinched(at: p, to: 9, room).scale == 4 && near(a.pinched(at: p, to: 0.1, room).scale, 0.442, 0.001))
    }
    @Test func theLineStaysInView() {
        #expect(held(0, 0, 1) == MapCamera())
        #expect(held(200, 0, 1) == MapCamera(x: 155, y: 0, scale: 1))
        #expect(held(0, -3000, 1) == MapCamera(x: 0, y: -1192, scale: 1))
        #expect(held(-900, -900, 2) == MapCamera(x: -156, y: -900, scale: 2))
        #expect(held(-900, -900, 2, from: .init(x: -100, y: -900, scale: 2)) == MapCamera(x: -156, y: -900, scale: 2))
        #expect(held(-500, 0, 2, from: .init(x: 0, y: 0, scale: 2)) == MapCamera(x: -370, y: 0, scale: 2), "along the top row, to the PM")
    }
    @Test(arguments: [(1.0, 0.0, 0.0, 0.0), (1.3, 0.074, 0, 0), (1.4, 0.5, 0, 0), (1.65, 1, 0.5, 0), (2.4, 1, 1, 0.5), (4, 1, 1, 1)])
    func whatShowsAtAScale(_ scale: Double, _ items: Double, _ names: Double, _ detail: Double) {
        let c = MapCamera(scale: scale)
        #expect(near(c.items, items, 0.001) && near(c.names, names, 0.001) && near(c.detail, detail, 0.001))
    }
    @Test func theDots() {
        let whole = MapCamera(x: 3, y: 4, scale: 1).grid(unit: 1), out = MapCamera(x: 3, y: 4, scale: 0.4).grid(unit: 1)
        #expect(whole.gap == 16 && near(whole.at, 11, 12))
        #expect(near(out.gap, 12.8) && near(out.at, 6.2, 7.2))
    }
}

@MainActor struct MapSeenTests {
    @Test func onlyInFrontOfAnOpenApp() {
        let nav = Nav()
        nav.tab = .product; nav.turn(to: .build)
        #expect(FlowMap.seen(nav, .active))
        #expect(!FlowMap.seen(nav, .inactive) && !FlowMap.seen(nav, .background))
        for tab in AppTab.allCases where tab != .product { nav.tab = tab; #expect(!FlowMap.seen(nav, .active), "\(tab) is in front of it") }
        nav.tab = .product
        for page in Page.allCases where page != .build { nav.turn(to: page); #expect(!FlowMap.seen(nav, .active)) }
    }
}

struct MapStateTests {
    private func stops(_ name: String) throws -> [Station] {
        let s = try #require(MapSample.state(name)); return Station.all(s, now: When.date(s.at)!)
    }
    @Test func theSampleBoard() {
        var state = SampleSource.state
        state.completed = nil; state.doneGroups = nil; state.releases = nil // no release yet
        let s = Station.all(state, now: When.date(state.at)!)
        #expect(s.map(\.name) == ["Queued", "Building", "Review", "PR checks", "Landing CI", "Ready", "Release", "Deploy", "Prod"])
        #expect(s.map(\.count) == ["4", "3", "2", "1", "0", "0", "0", "0", "?"])
        #expect(s.map(\.caption) == ["3 ready · 1 held", "In progress · 8m", "Waiting for PM · 19m", "Checking · 14m", "Ready · 0 queued", "Idle", "Idle", "Idle", "Not recorded"])
        #expect(s.map(\.tone) == [.late, .good, .good, .good, .idle, .idle, .idle, .idle, .idle])
    }
    @Test func aBusyOne() throws {
        let s = try stops("busy")
        #expect(s.map(\.count) == ["4", "3", "2", "1", "2", "1", "2", "1", "v1.3.0"])
        #expect(s.map(\.caption) == ["2 ready · 2 held", "In progress · 38m", "Waiting for PM · 11m", "Checking · 20m", "Running · about 2 min left · 2 queued", "Landed · 1h 20m", "v1.5.0 · next", "v1.4.0 · to deploy", "Deployed Dec 20"])
        #expect(s.map(\.tone) == [.late, .late, .good, .good, .good, .good, .good, .good, .good])
        #expect(s[0].cards.map(\.waitsOn) == [[], ["T42"], ["T44"], []])
        #expect(s[0].cards.map(\.rule) == [false, false, true, false])
        #expect(s[0].cards[2].reason == "Waits for T44: both change map/; stack on its branch")
        #expect(Station.chips(s[0].cards, at: 0).map(\.id) == ["T47", "T48", "T46", "T49"])
    }
    /// The real case's shape (test/t1089-map-ready.test.ts has it for the web), with made-up cards.
    @Test func takenIsNotReady() throws {
        let s = try stops("taken")
        #expect(s[0].caption == "4 nobody on it · 1 taken up" && s[0].count == "5")
        #expect(s[1].cards.map(\.id) == ["T57"] && s[1].cards.first?.member == "trail-signs")
        #expect(!s.prefix(2).contains { $0.caption.localizedCaseInsensitiveContains("ready") })
    }
    @Test func queuedsPartsAddUp() throws {
        var s = try #require(MapSample.state("taken"))
        let now = When.date(s.at)!, all = s.progress?.started
        func queued() -> Station { Station.all(s, now: now)[0] }
        s.next = [Todo(at: s.at, text: "a", id: "T60"), Todo(at: s.at, text: "b", id: "T61", hold: .init(reason: "waits for T60")), Todo(at: s.at, text: "c", id: "T62", hold: .init(reason: "Freeze week"))]
        #expect(queued().caption == "1 ready · 4 nobody on it · 1 taken up · 1 held · 1 frozen" && queued().count == "8")
        #expect(Station.captionLines(queued().caption) == ["1 ready · 4 nobody on it", "1 taken up · 1 held · 1 frozen"])
        s.progress?.started = []
        #expect(queued().caption == "1 ready · 1 held · 1 frozen")
        s.next = [s.next[0]]
        #expect(queued().caption == "1 ready")
        s.next = []; s.progress?.started = all?.filter { $0.id == "T55" }
        #expect(queued().caption == "1 taken up")
        s.progress?.started = []
        #expect(queued().caption == "Idle" && Station.captionLines("Idle") == ["Idle"])
    }
    @Test func stopped() throws {
        let s = try stops("stopped")
        #expect(s.map(\.tone) == [.late, .stop, .good, .stop, .stop, .good, .good, .stop, .good])
        #expect([1, 3, 4, 7].map { s[$0].caption } == ["Blocked · 10m", "Failed · 4m", "Paused · 2 queued", "v1.4.0 · failed"])
        #expect(s[1].rest == .good && s[4].rest == .stop)
        #expect(s[1].cards.first(where: \.failed)?.reason == "eng2 blocked · needs the map key")
        #expect(s[4].cards.map(\.failed) == [true, false] && s[4].cards[0].who == "PM")
    }
    @Test func aMembersBlockIsTheServersOwn() throws {
        var s = try #require(MapSample.state("busy"))
        let now = When.date(s.at)!, id = try #require(Station.all(s, now: now)[1].cards.first { $0.member != nil }), member = try #require(id.member)
        func card() throws -> MapCard { try #require(Station.all(s, now: now)[1].cards.first { $0.id == id.id }) }
        s.waits = [member: Wait(kind: "blocked", text: "needs a key", at: "2026-12-24T14:30:00.000Z")]
        #expect(try card().failed && card().reason == "\(member) blocked · needs a key" && card().age == 10, "whatever its holder says")
        s.waits = [member: Wait(kind: "blocked", text: "Codex reports its weekly limit is used up.")]
        #expect(try card().reason == "\(member) stopped · hit its usage limit")
        s.waits = [member: Wait(kind: "blocked", text: "the run ended badly (exit 1: You've hit your usage limit)")]
        #expect(try card().reason == "\(member) stopped · hit its usage limit")
        s.waits = [member: Wait(kind: "blocked", text: "eng9 says the usage limit is used up")]
        #expect(try card().reason?.contains(" blocked · ") == true, "a limit in a member's own words is a block like any other")
        s.waits = [member: Wait(kind: "question", text: "which key?")]
        #expect(try !card().failed && card().wait == "which key?")
    }
    @Test func pastBuildingABlockIsOnlyOnTheCardTheServerGaveIt() throws {
        var s = try #require(MapSample.state("busy"))
        let now = When.date(s.at)!, card = try #require(Station.all(s, now: now)[2].cards.first { $0.member != nil }), member = try #require(card.member)
        func again() throws -> MapCard { try #require(Station.all(s, now: now)[2].cards.first { $0.id == card.id }) }
        s.waits = [member: Wait(kind: "blocked", text: "needs a key")]
        #expect(try !again().failed, "its holder isn't red: the block is another card's")
        s.holders = [card.id: Holder(kind: "member", who: member, lead: "\(member) blocked", red: true)]
        #expect(try again().failed && again().reason == "\(member) blocked · needs a key")
    }
    @Test func pastFourteenLanesTheRestAreCounted() throws {
        let review = try stops("fold")[2], seated = Station.seated(review.cards, at: 2)
        #expect(review.count == "17" && review.caption == "Waiting for PM · 30m")
        #expect(seated.cards.count == 14 && seated.more == 3 && seated.cards.last?.id == "T71")
        #expect(Station.seated(review.cards, at: 1).more == 0, "Building fans out all of its own")
    }
    @Test func placesOnALane() throws {
        let state = try #require(MapSample.state("busy")), now = When.date(state.at)!, s = Station.all(state, now: now)
        let at = s[1].cards.compactMap { $0.ride?.place(now) } + s[4].cards.compactMap { $0.ride?.place(now) }
        #expect(zip(at, [0.949, 0.329, 0.226, 0.424, 0.424]).allSatisfy { abs($0 - $1) < 0.001 } && at.count == 5)
        #expect(s[1].cards.map { $0.tone(on: .late, now) } == [.late, .good, .good])
        #expect(MapCard.Ride(since: nil, usual: 5).place(now) == 0)
    }
    @Test func whatATapOpens() throws {
        func scene(_ name: String) throws -> (MapScene, Date) {
            let s = try #require(MapSample.state(name)), now = When.date(s.at)!; return (MapScene(s, stops: Station.all(s, now: now), now: now), now)
        }
        let (map, now) = try scene("busy"), whole = MapCamera(), near = MapCamera(scale: 2.6)
        func tap(_ x: CGFloat, _ y: CGFloat) -> MapScene.Hit? { map.hit(CGPoint(x: x, y: y), reach: 16, camera: whole, now: now) }
        let t44 = try #require(map.places["T44"]?.chip(now)), t46 = try #require(map.places["T46"]?.chip(now))
        #expect(tap(t44.x + 3, t44.y + 14) == .card("T44"), "a finger's reach, past its car")
        #expect(tap(86, 184) == .station("Building") && tap(200, 1516) == .station("Prod"))
        #expect(tap(86, 380) == .station("Building"), "a line between its cards")
        #expect(tap(346, 52) == .pm && tap(300, 760) == nil)
        #expect(tap(t46.x, t46.y) != .card("T46"), "chips beside a station come with the zoom")
        #expect(map.hit(t46, reach: 6, camera: near, now: now) == .card("T46"))
        let (fold, at) = try scene("fold")
        #expect(fold.hit(CGPoint(x: 160, y: 574), reach: 6, camera: near, now: at) == .station("Review"), "its count of more")
    }
    /// Flow.tsx, useFeed: the cards on the map, read again when one of them moves on or is sent back.
    @Test func whatTheHistoryIsReadFor() throws {
        var state = try #require(MapSample.state("busy"))
        func reading() -> FlowReading { FlowReading(state, project: "Trailhead", seen: true) }
        let before = reading()
        #expect(before.ids == before.ids.sorted() && Set(before.ids).isSuperset(of: ["T42", "T44", "T45", "T46", "T47"]) && !before.ids.contains(""))
        state.at = "2026-12-23T12:00:00.000Z"; state.pm = nil
        #expect(reading() == before, "a state that moves no card reads nothing again")
        state.progress?.stages["T44"]?.stage = .review
        let moved = reading()
        #expect(moved != before)
        state.progress?.stages["T44"]?.since = "2026-12-23T11:59:00.000Z"
        #expect(reading() != moved)
    }
    @Test func aCardNeverSlidesBack() throws {
        var state = try #require(MapSample.state("busy"))
        let now = When.date(state.at)!, before = Station.all(state, now: now)
        state.estimates?.building = 60
        let after = Station.carry(before, Station.all(state, now: now), now: now)
        #expect(try abs(#require(after[1].cards[0].ride?.place(now)) - 0.949) < 0.001)
        state.progress?.stages["T42"]?.since = "2026-12-24T14:39:00.000Z" // sent back
        let sent = Station.carry(before, Station.all(state, now: now), now: now)
        #expect(try #require(sent[1].cards[0].ride?.place(now)) < 0.1)
    }
}

/// Trains.tsx's times and its rules for a card on its way.
@MainActor struct MapMotionTests {
    @Test func times() {
        #expect(zip([1, 2, 3, 8].map { MapMotion.hop($0) }, [1.86, 1.85, 3.7 / 3, 3.7 / 8]).allSatisfy { abs($0 - $1) < 1e-9 })
        #expect([1, 2, 9, 21].map { MapMotion.beat($0) } == [0.25, 0.25, 0.25, 0.1])
        let start = MapMotion.moment(0, 1), half = MapMotion.moment(0.93, 1), end = MapMotion.moment(2.06, 1)
        #expect(start == .init(hop: 0, along: 0, leaving: 1, moving: 0, here: 0))
        #expect(abs(half.along - 0.5) < 0.001 && half.moving == 1 && half.leaving == 0 && half.here == 0)
        #expect(end.here > 0.999 && end.moving < 0.001)
        #expect(MapMotion.moment(0.1, 0).moving == 0, "Reduce Motion: it fades out, then in")
    }

    private func scene(_ moves: [String: Int] = [:]) throws -> (MapScene, Date) {
        let state = try #require(MapSample.state("busy")), now = try #require(When.date(state.at))
        var stops = Station.all(state, now: now)
        for (id, to) in moves {
            let from = try #require(stops.firstIndex { $0.cards.contains { $0.id == id } }), k = try #require(stops[from].cards.firstIndex { $0.id == id })
            stops[to].cards.append(stops[from].cards.remove(at: k))
        }
        return (MapScene(state, stops: stops, now: now), now)
    }
    private func start() throws -> (MapMotion, Date) {
        let (first, now) = try scene(), motion = MapMotion()
        motion.take(first, ready: true, near: false, instant: false, now: now, time: 0)
        #expect(motion.trips.isEmpty, "the first state only appears")
        return (motion, now)
    }
    @Test func aCardGoesToItsNextStation() throws {
        let (motion, now) = try start(), (next, _) = try scene(["T44": 2])
        motion.take(next, ready: true, near: false, instant: false, now: now, time: 10)
        #expect(motion.trips["T44"]?.hops == 1 && motion.trips.count == 1 && motion.busy(11))
        let ys = (1...8).compactMap { motion.moving(10 + 0.2 * Double($0), now).first?.at.y }
        #expect(ys == ys.sorted() && ys.count == 8, "down the line, never back")
        #expect(motion.arrived("T44", 11) == 0)
        #expect(motion.moving(12.2, now).isEmpty && motion.arrived("T44", 12.2) == 1)
    }
    @Test func movedAgainItGoesOnFromWhereItIs() throws {
        let (motion, now) = try start(), (second, _) = try scene(["T44": 2]), (third, _) = try scene(["T44": 3])
        motion.take(second, ready: true, near: false, instant: false, now: now, time: 10)
        let was = try #require(motion.moving(11, now).first?.at)
        motion.take(third, ready: true, near: false, instant: false, now: now, time: 11)
        let on = try #require(motion.moving(11, now).first)
        #expect(motion.trips["T44"]?.rolling == true && motion.trips["T44"]?.to == 3)
        #expect(hypot(on.at.x - was.x, on.at.y - was.y) < 0.5 && on.opacity == 1 && on.leaving == nil)
    }
    @Test func offScreenNothingMoves() throws {
        let (motion, now) = try start(), (next, _) = try scene(["T44": 2])
        motion.take(next, ready: true, near: false, instant: true, now: now, time: 10)
        #expect(motion.trips.isEmpty && motion.arrived("T44", 10) == 1)
    }
    @Test func reduceMotionFadesFromPlaceToPlace() throws {
        let (motion, now) = try start(), (next, _) = try scene(["T44": 3])
        motion.take(next, ready: true, near: false, instant: true, fades: true, now: now, time: 10)
        let first = try #require(motion.moving(10.1, now).first), then = try #require(motion.moving(10.3, now).first)
        #expect(motion.busy(10.3) && first.at == then.at && first.opacity == 0 && then.opacity == 0, "nothing goes along the line")
        #expect(abs((first.leaving?.opacity ?? 0) - 0.5) < 0.001 && first.leaving?.place.station == 1 && then.leaving == nil)
        motion.take(next, ready: true, near: false, instant: true, fades: true, now: now, time: 10.3)
        #expect(motion.arrived("T44", 10.1) == 0 && abs(motion.arrived("T44", 10.3) - 0.5) < 0.001, "another state doesn't end it")
        #expect(motion.moving(10.5, now).isEmpty && motion.arrived("T44", 10.5) == 1)
    }
    /// It was brought to its lane, so the next state doesn't send it out from the station again.
    @Test func aCardTakenFromTheQueueSetsOutOnce() throws {
        let (motion, now) = try start(), (next, _) = try scene(["T47": 1]), place = try #require(next.places["T47"])
        motion.take(next, ready: true, near: false, instant: false, now: now, time: 10)
        #expect(motion.trips["T47"]?.to == 1 && motion.moving(13, now).isEmpty)
        let there = try #require(motion.seat(place, 13, now)?.at)
        motion.take(next, ready: true, near: false, instant: false, now: now, time: 20)
        let still = try #require(motion.seat(place, 20.2, now)?.at)
        #expect(there == still && there == place.chip(now))
    }
}

@MainActor struct PmPanelTests {
    @Test func itsNumbers() {
        #expect([999, 84_000, 1_200_000, 1_000_000].map { PmPanel.tokens($0) } == ["999", "84k", "1.2M", "1M"])
        #expect([3.2, 148.4].map { PmPanel.dollars($0) } == ["$3.20", "$148"])
    }
    @Test func itsNewestTwentyLines() throws {
        var state = try #require(MapSample.state("busy"))
        #expect(PmPanel.lines(state).first?.word == "Reviewing" && PmPanel.lines(state).count == 5)
        state.pmLog = (0..<25).map { PmLogLine(at: "", text: "\($0)", kind: "other") }
        #expect(PmPanel.lines(state).count == 20 && PmPanel.lines(state)[0].word == "Status")
    }
    @Test func withNoPm() {
        #expect(PmVitals.caption(nil, .now) == "Not running" && Tone(pm: nil) == .idle)
    }
    @Test func itsWords() {
        let now = Date(timeIntervalSince1970: 600)
        #expect(["working", "waiting", "idle", "down"].map { PmVitals.caption(PmVitals(state: $0, since: 360_000), now) } == ["Working · 4m", "Waiting on you · 4m", "Idle · 4m", "Not running"])
    }
}
