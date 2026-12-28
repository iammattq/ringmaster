import SwiftUI
import Testing
@testable import Ringmaster

// Every number and word here came out of the web's own code (board/src/flow/) on the same input.

private func near(_ a: CGFloat, _ b: CGFloat, _ by: CGFloat = 0.01) -> Bool { abs(a - b) <= by }
private func near(_ a: CGPoint, _ x: CGFloat, _ y: CGFloat, _ by: CGFloat = 0.01) -> Bool { near(a.x, x, by) && near(a.y, y, by) }
private func near(_ a: [CGPoint], _ b: [(CGFloat, CGFloat)], _ by: CGFloat = 0.01) -> Bool { a.count == b.count && zip(a, b).allSatisfy { near($0, $1.0, $1.1, by) } }

struct MapLayoutTests {
    @Test func buildingsLanes() {
        let one = MapLayout.whole.lane(1, 0, of: 3), close = MapLayout.whole.lane(1, 2, of: 8)
        #expect(near(one.at, 64, 319) && one.offset == -22 && one.span == 59 && !one.inline)
        #expect(near(one.points, [(86, 184), (86, 216), (64, 238), (64, 400), (86, 422), (86, 454)]))
        #expect(near(close.offset, -20.571) && near(close.span, 53.429) && close.inline)
    }
    @Test func restingLanes() {
        let one = MapLayout.whole.lane(2, 0, of: 1), two = MapLayout.whole.lane(2, 1, of: 2), six = MapLayout.whole.lane(3, 4, of: 6), last = MapLayout.whole.lane(2, 13, of: 14)
        #expect(one.points.count == 2 && near(one.at, 86, 574) && one.room == 80)
        #expect(two.offset == 11 && two.room == 69 && near(two.points, [(86, 454), (86, 486), (97, 497), (97, 651), (86, 662), (86, 694)]))
        #expect(near(six.at, 114.8, 814) && near(six.room, 51.2) && !six.inline)
        #expect(near(last.at, 124, 594) && last.room == 0 && last.inline, "fourteen rest in two rows")
    }
    @Test func placesBesideTheLine() {
        #expect(near(MapLayout.whole.more(2), 140, 574))
        #expect(near(MapLayout.whole.chips(0, 5), [(173, 80), (205, 80), (237, 80), (173, 95), (205, 95)]))
        #expect(MapLayout.whole.chips(0, 9).count == 6)
        #expect(MapLayout.timeWidth("8m", room: 60) == 15 && MapLayout.timeWidth("2h 5m", room: 18) == 0 && MapLayout.timeWidth("3d 4h", room: 90) == 21)
    }
}

/// T1105: the map of a project that uses neither PR checks nor Landing CI, one of them, or both (test/t1105-flow-layout.test.ts
/// has the same numbers).
struct MapStationsTests {
    private let checks = 3, landing = 4
    @Test func bothAreTheMapThereWas() {
        #expect(MapLayout.whole.ys == [52, 184, 454, 694, 934, 1174, 1288, 1402, 1516] && MapLayout.whole.height == 1582)
        #expect((0..<8).allSatisfy { MapLayout.whole.next($0) == $0 + 1 && MapLayout.whole.fan($0) == (MapLayout.whole.ys[$0] + 32, MapLayout.whole.ys[$0 + 1] - 32) })
    }
    @Test func theLineClosesUp() {
        let noChecks = MapLayout(gone: [checks]), noLanding = MapLayout(gone: [landing]), neither = MapLayout(gone: [checks, landing])
        #expect(noChecks.ys == [52, 184, 454, 694, 694, 934, 1048, 1162, 1276] && noChecks.height == 1342)
        #expect(noLanding.ys == [52, 184, 454, 694, 934, 934, 1048, 1162, 1276] && noLanding.height == 1342)
        #expect(neither.ys == [52, 184, 454, 694, 694, 694, 808, 922, 1036] && neither.height == 1102)
        #expect(noChecks.next(2) == 4 && noLanding.next(3) == 5 && neither.next(2) == 5 && neither.way(1, 6) == [1, 2, 5, 6])
        for map in [noChecks, noLanding, neither] {
            #expect(map.lane(2, 0, of: 1) == MapLayout.whole.lane(2, 0, of: 1) && map.lane(2, 1, of: 3) == MapLayout.whole.lane(2, 1, of: 3), "Review and before stay")
        }
    }
    @Test func onTheWayBetweenTwoMaps() {
        let from = MapLayout(gone: [], from: [checks], 0), half = MapLayout(gone: [], from: [checks], 0.5), to = MapLayout(gone: [], from: [checks], 1)
        #expect(from.ys == MapLayout(gone: [checks]).ys && to == .whole && half.ys[4] == 814 && half.ys[3] == 694)
        #expect(!half.has(checks) && half.next(2) == landing && from.shows(checks) == 0 && half.shows(checks) > 0 && half.shows(checks) < 1)
        #expect(half.lane(2, 0, of: 2).points.dropLast() == MapLayout.whole.lane(2, 0, of: 2).points.dropLast(), "Review's lanes stay as they are")
    }
    @Test func whatTheStateSays() throws {
        let busy = try #require(MapSample.state("busy")), no = try #require(MapSample.state("no-checks")), neither = try #require(MapSample.state("neither")), unused = try #require(MapSample.state("unused"))
        #expect(busy.unusedStations == [] && no.unusedStations == [checks] && neither.unusedStations == [checks, landing])
        #expect(unused.leftOut == [landing] && neither.leftOut == [checks, landing] && busy.leftOut == [], "a card at PR checks keeps it")
    }
    @Test func noTapNorDashedLineAtAHiddenOne() throws {
        let s = try #require(MapSample.state("neither")), now = When.date(s.at)!
        let map = MapScene(s, stops: Station.all(s, now: now), on: MapLayout(gone: s.unusedStations), now: now)
        #expect(map.lines[checks].isEmpty && map.lines[landing].isEmpty && map.lines[2].allSatisfy { $0.point(at: $0.length) == CGPoint(x: 86, y: 694) })
        #expect(map.hit(CGPoint(x: 86, y: 694), reach: 16, camera: MapCamera(), now: now) == .station("Ready"))
        let past = MapWaits.route(to: 2, index: nil, lanes: [2, 1, 1, 0, 0, 0, 0, 0, 0], aside: 12, on: map.map)
        #expect(past.last?.at == CGPoint(x: 74, y: 694))
        let whole = MapWaits.route(to: 4, index: nil, lanes: [2, 1, 1, 0, 1, 0, 0, 0, 0], aside: 12), short = MapWaits.route(to: 4, index: nil, lanes: [2, 1, 1, 0, 1, 0, 0, 0, 0], aside: 12, on: MapLayout(gone: [checks]))
        #expect(short.last?.at.y == 934 && whole.last?.at.y == 1174 && short.count < whole.count)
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
        let line = MapWaits.line(route, aside: 12, from: CGPoint(x: 173, y: 80), end: CGPoint(x: 64, y: 300), near: 1, spot: CGPoint(x: 205, y: 80), spots: MapLayout.whole.chips(0, 4))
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
    /// As FlowMap.take does: the line opens before the card sets off, and closes once it is out.
    @Test func aStationComesForItsCardAndGoesAfterIt() throws {
        let state = try #require(MapSample.state("neither")), now = try #require(When.date(state.at)), motion = MapMotion(), first = Station.all(state, now: now)
        func at(_ station: Int) throws -> [Station] {
            var stops = first
            let k = try #require(stops[2].cards.firstIndex { $0.id == "T41" })
            stops[station].cards.append(stops[2].cards.remove(at: k)); return stops
        }
        @discardableResult func take(_ stops: [Station], _ time: Double, atOnce: Bool = false, fades: Bool = false) -> Bool {
            guard motion.open(for: stops, unused: [3, 4], atOnce: atOnce, now: now, time: time) else { return false }
            motion.take(MapScene(state, stops: stops, on: MapLayout(gone: motion.gone!), now: now), ready: true, near: false, instant: atOnce, fades: fades, now: now, time: time)
            _ = motion.close(atOnce: atOnce, now: now, time: time); return true
        }
        #expect(take(first, 0) && motion.gone == [3, 4] && !motion.changing)
        let checks = try at(3), ready = try at(5)
        #expect(!take(checks, 10) && motion.changing && motion.gone == [4] && motion.trips.isEmpty, "the line opens first")
        #expect(abs(try #require(motion.scene(at: 10.23, now)).map.ys[5] - 814) < 0.01)
        #expect(!take(checks, 10.3) && !motion.due(10.3) && motion.due(10.47))
        #expect(take(checks, 10.5) && motion.trips["T41"]?.way == [2, 3] && motion.scene?.map == MapLayout(gone: [4]))
        #expect(motion.moving(13, now).isEmpty && !motion.due(13))
        #expect(take(ready, 20) && motion.trips["T41"]?.way == [3, 5] && !motion.changing && motion.gone == [4] && !motion.due(21), "it stays while the card leaves")
        #expect(motion.due(22.5) && take(ready, 22.5) && motion.changing && motion.gone == [3, 4])
        let ys = (0...10).compactMap { motion.scene(at: 22.5 + 0.046 * Double($0), now)?.map.ys[5] }
        #expect(ys == ys.sorted(by: >) && ys.first == 934 && ys.last == 694)
        #expect(take(ready, 23) && motion.scene?.map == MapLayout(gone: [3, 4]) && !motion.due(23))
        // Reduce Motion: there at once, and gone at once when the card has faded out of it
        #expect(take(first, 30) && take(checks, 40, atOnce: true, fades: true) && !motion.changing && motion.gone == [4])
        _ = motion.moving(41, now)
        #expect(take(ready, 50, atOnce: true, fades: true) && motion.gone == [4] && motion.due(50.5))
        #expect(take(ready, 50.5, atOnce: true, fades: true) && motion.gone == [3, 4] && !motion.changing)
        // off the screen nothing waits
        #expect(take(checks, 60, atOnce: true) && motion.gone == [4] && take(ready, 61, atOnce: true) && motion.gone == [3, 4])
    }
    @Test func aCardOnItsWayMovesWithTheLine() throws {
        let state = try #require(MapSample.state("neither")), now = try #require(When.date(state.at)), motion = MapMotion(), first = Station.all(state, now: now)
        func scene(_ stops: [Station]) -> MapScene { MapScene(state, stops: stops, on: MapLayout(gone: motion.gone!), now: now) }
        var gone = first
        let ready = try #require(first[5].cards.first)
        gone[5].cards.removeFirst(); gone[6].cards.append(ready)
        var asks = gone
        let k = try #require(asks[2].cards.firstIndex { $0.id == "T41" })
        asks[3].cards.append(asks[2].cards.remove(at: k))
        #expect(motion.open(for: first, unused: [3, 4], atOnce: false, now: now, time: 0))
        motion.take(scene(first), ready: true, near: false, instant: false, now: now, time: 0)
        #expect(motion.open(for: gone, unused: [3, 4], atOnce: false, now: now, time: 10))
        motion.take(scene(gone), ready: true, near: false, instant: false, now: now, time: 10)
        #expect(!motion.open(for: asks, unused: [3, 4], atOnce: false, now: now, time: 10.8))
        var ys: [CGFloat] = []
        for n in 0...60 { _ = motion.scene(at: 10.8 + Double(n) * 0.0167, now); ys += motion.moving(10.8 + Double(n) * 0.0167, now).map(\.at.y) }
        let steps = zip(ys, ys.dropFirst()).map { $1 - $0 }
        #expect(ys.count == 61 && steps.allSatisfy { $0 >= 0 && $0 < 20 }, "down with the line, without a jump: \(steps.max() ?? 0)")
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

/// Settings' Dependency lines (T1116).
@MainActor struct DependencyLinesTests {
    @Test func onUntilSwitchedOffAndKept() {
        let kept = UserDefaults.standard, key = "dependencyLines", was = kept.object(forKey: key), taps = Taps.shared.open
        defer { kept.set(was, forKey: key); Taps.shared.open = taps }
        kept.removeObject(forKey: key)
        let first = Session()
        #expect(first.dependencyLines, "nothing kept: on")
        first.dependencyLines = false
        #expect(!Session().dependencyLines, "still off after a new start")
        first.dependencyLines = true
        #expect(Session().dependencyLines)
    }

    /// The map as it is drawn, on a phone's width.
    private func picture(_ scene: MapScene, _ motion: MapMotion, _ state: BoardState, lines: Bool, zoom: CGFloat, now: Date, time: Double) throws -> Data {
        let size = CGSize(width: 402, height: 900)
        let map = Canvas { g, size in
            MapDraw(scene: scene, motion: motion, camera: MapCamera(scale: zoom), landing: state.landingProgress, pm: state.pm, now: now, time: time, lines: lines)
                .draw(g, size, unit: size.width / MapLayout.width)
        }
        let image = try #require(ImageRenderer(content: map.frame(width: size.width, height: size.height)).cgImage)
        return try #require(image.dataProvider?.data as Data?)
    }
    /// Off, it is the picture of the same scene with no dashed line in it: whole, zoomed in, and while a card moves.
    @Test(arguments: [1, 1.8, 2.6] as [CGFloat], [false, true]) func offLeavesOutTheLinesAlone(_ zoom: CGFloat, moving: Bool) throws {
        let state = try #require(MapSample.state("busy")), now = try #require(When.date(state.at)), motion = MapMotion()
        var stops = Station.all(state, now: now)
        let first = MapScene(state, stops: stops, now: now)
        motion.take(first, ready: true, near: zoom > 1, instant: false, now: now, time: 0)
        if moving { // the card that T48 waits for goes on to Review
            let k = try #require(stops[1].cards.firstIndex { $0.id == "T44" })
            stops[2].cards.append(stops[1].cards.remove(at: k))
            motion.take(MapScene(state, stops: stops, now: now), ready: true, near: zoom > 1, instant: false, now: now, time: 10)
        }
        let scene = try #require(motion.scene), time = moving ? 11.0 : 5
        #expect(scene.waits.count == 2 && motion.trips.isEmpty != moving)
        var bare = scene; bare.waits = []
        let on = try picture(scene, motion, state, lines: true, zoom: zoom, now: now, time: time), off = try picture(scene, motion, state, lines: false, zoom: zoom, now: now, time: time)
        let without = try picture(bare, motion, state, lines: true, zoom: zoom, now: now, time: time)
        #expect(on != without, "they are drawn with it on")
        #expect(off == without)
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
