import SwiftUI
import UIKit

/// The board's Flow map (board/src/flow/): each card on its way from Queued to Prod, moving as the board changes. Drag it
/// any way, pinch to zoom; its words come in as it grows. It fills the page under the switch, at any iPhone's width.
struct FlowMap: View {
    let state: BoardState
    let now: Date
    var onCard: (String) -> Void = { _ in }
    var onStation: (String) -> Void = { _ in }
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var motion = MapMotion()
    @State private var scene: MapScene?
    @State private var camera = MapCamera(scale: CGFloat(Double(Launch.text("zoom")) ?? 1))
    @State private var busy = false
    @State private var glide: Task<Void, Never>?
    /// The cards' ways so far, once read; `read` when it has answered or can't.
    @State private var feed: FlowFeed?
    @State private var read = false
    @State private var offline = false
    /// Counts up when the map is due another look. The timers only count: a task keeps the board it began with, so the look
    /// itself is taken by the view, which has the newest.
    @State private var beat = 0
    /// A recording has gone on from the state that stood in (Map/MapDemo.swift).
    @State private var moved = false
    @State private var panel = Launch.text("pm") == "open"
    /// What floats over the map's bottom: For you and New.
    private static let floats: CGFloat = 76

    /// The sample can stand in for a busier day (`-map busy`), for pictures.
    private static let stand = MapSample.state(Launch.text("map"))
    private var shown: BoardState { board.isSample && !moved ? Self.stand ?? state : state }
    private var seen: Bool { Self.seen(session.nav, phase) }
    /// A tab or page left is kept behind the one on screen (Kept): only the map in front of an open app reads, counts and moves.
    static func seen(_ nav: Nav, _ phase: ScenePhase) -> Bool { nav.tab == .product && nav.page == .build && phase == .active }

    var body: some View {
        GeometryReader { box in
            let unit = box.size.width / MapLayout.size.width, room = CGRect(x: 0, y: 0, width: MapLayout.size.width, height: max(1, (box.size.height - Self.floats) / max(unit, 0.01)))
            TimelineView(.animation(minimumInterval: busy ? nil : 1, paused: !seen)) { tick in
                Canvas { g, size in
                    guard let scene else { return }
                    #if DEBUG
                    MapDemo.drew(motion.busy(tick.date.timeIntervalSinceReferenceDate))
                    #endif
                    MapDraw(scene: scene, motion: motion, camera: camera, landing: shown.landingProgress, pm: shown.pm, now: board.now, time: tick.date.timeIntervalSinceReferenceDate)
                        .draw(g, size, unit: unit)
                }
            }
            .contentShape(Rectangle())
            .gesture(MapDrag { by in stop(); camera = MapCamera(x: camera.x + by.x / unit, y: camera.y + by.y / unit, scale: camera.scale).bound(room, from: camera) }
                ended: { fling(CGPoint(x: $0.x / unit, y: $0.y / unit), room) })
            .gesture(MapPinch { by, at in
                stop(); camera = camera.pinched(at: CGPoint(x: at.x / unit, y: at.y / unit), to: camera.scale * by, room).bound(room, from: camera)
            })
            .onTapGesture { tap(camera.onMap(CGPoint(x: $0.x / unit, y: $0.y / unit)), reach: 16 / (unit * camera.scale)) }
            .accessibilityChildren { spoken }
            .overlay(alignment: .topLeading) {
                if shown.pm?.state == "working", !still, seen {
                    let r = MapDraw.ring * unit * camera.scale, c = CGPoint(x: (camera.x + MapLayout.pm.x * camera.scale) * unit, y: (camera.y + MapLayout.pm.y * camera.scale) * unit)
                    PmPulse().frame(width: 2 * r, height: 2 * r).offset(x: c.x - r, y: c.y - r)
                }
            }
            .overlay(alignment: .topLeading) {
                if offline { Text("History unavailable").font(.custom(Font.InterWeight.regular.rawValue, fixedSize: 10)).foregroundStyle(Color.muted).padding(.horizontal, 4).background(Color.canvas).padding(8) }
            }
            .clipped()
            #if DEBUG
            .task {
                await MapDemo.play(state: shown, show: { moved = true; board.take($0, board.project) }) { to in
                    camera = camera.pinched(at: CGPoint(x: MapLayout.line, y: 300), to: to, room).bound(room, from: camera)
                }
            }
            #endif
            .onChange(of: room, initial: true) {
                // a picture's station, in the middle of the map
                if let i = Int(Launch.text("station")), MapLayout.ys.indices.contains(i) {
                    camera.x = room.midX - MapLayout.line * camera.scale; camera.y = room.midY - MapLayout.ys[i] * camera.scale
                }
                camera = camera.bound(room)
            }
        }
        .background(Color.canvas)
        .onChange(of: state, initial: true) { take() }
        .sheet(isPresented: $panel) { PmPanel(state: shown, now: board.now) }
        .onChange(of: beat) { take() }
        // again at once when a card moves on or comes back, as the web does: its history has changed too
        .task(id: FlowReading(shown, project: board.project, seen: seen)) {
            let ids = FlowReading.ids(shown)
            while seen, !Task.isCancelled {
                let new = try? await board.source.flow(project: board.project, ids: ids)
                if Task.isCancelled { return }
                if let new { feed = new }
                offline = new == nil
                if !read { read = true }
                beat += 1
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .onChange(of: board.project) { feed = nil; read = false; scene = nil; motion = MapMotion() }
        // the ages and colours that only time changes
        .task(id: seen) { while seen, !Task.isCancelled { try? await Task.sleep(for: .seconds(10)); beat += 1 } }
        // one watch over the moves, however many looks are taken while they run
        .task(id: busy && seen) {
            guard busy, seen else { return }
            while motion.busy(Date.now.timeIntervalSinceReferenceDate) { do { try await Task.sleep(for: .milliseconds(100)) } catch { return } }
            busy = false
        }
    }

    private func take() {
        let state = shown, now = board.now, time = Date.now.timeIntervalSinceReferenceDate
        let new = MapScene(state, stops: Station.carry(scene?.stops, Station.all(state, feed: feed, now: now), now: now), now: now)
        motion.take(new, ready: read, near: camera.items > 0.5, instant: still || !seen, fades: still && seen, now: now, time: time)
        scene = new; busy = motion.busy(time)
    }

    // MARK: The hand

    private func stop() { glide?.cancel(); glide = nil }
    /// It runs on a little after the finger, as a scroll does.
    private func fling(_ speed: CGPoint, _ room: MapCamera.Room) {
        guard !still, hypot(speed.x, speed.y) > 80 else { return }
        glide = Task {
            var v = speed, last = Date.now
            while !Task.isCancelled, hypot(v.x, v.y) > 12 {
                try? await Task.sleep(for: .milliseconds(8))
                if Task.isCancelled { return }
                let t = Date.now, dt = CGFloat(t.timeIntervalSince(last)), k = exp(-dt / 0.2); last = t
                camera = MapCamera(x: camera.x + v.x * dt, y: camera.y + v.y * dt, scale: camera.scale).bound(room, from: camera)
                v = CGPoint(x: v.x * k, y: v.y * k)
            }
            if !Task.isCancelled { glide = nil }
        }
    }
    private func tap(_ p: CGPoint, reach: CGFloat) {
        if glide != nil { return stop() } // it holds a map that is still running on
        switch scene?.hit(p, reach: reach, camera: camera, now: board.now) {
        case .card(let id): onCard(id)
        case .station(let name): onStation(name)
        case .pm: panel = true
        case nil: break
        }
    }

    @ViewBuilder private var spoken: some View {
        if let scene {
            Button("PM, \(PmVitals.caption(shown.pm, board.now))") { panel = true }
            ForEach(scene.stops.indices, id: \.self) { i in
                let s = scene.stops[i]
                Button("\(s.name), \(s.count), \(scene.caption(i))") { onStation(s.name) }
                ForEach(s.cards.filter { !$0.plain }) { card in Button(card.spoken) { onCard(card.id) } }
            }
        }
    }
}

/// What the cards' ways so far were read for: when it changes they are read again (Flow.tsx, useFeed).
struct FlowReading: Equatable {
    var project: String, seen: Bool, ids: [String], stages: [String], landing: String?
    init(_ state: BoardState, project: String, seen: Bool) {
        self.project = project; self.seen = seen; ids = Self.ids(state); landing = state.landing
        stages = ids.map { id in let at = state.progress?.stages[id]; return "\(at?.stage.rawValue ?? "") \(at?.since ?? "")" }
    }
    /// The cards that are on the map.
    static func ids(_ state: BoardState) -> [String] {
        var all = state.next.compactMap(\.id)
        all += (state.progress?.started ?? []).map(\.id)
        all += (state.progress?.members ?? [:]).values.flatMap { $0 }
        all += (state.inReview ?? []).map(\.id)
        all += (state.doneGroups ?? []).flatMap { ($0.cards ?? []).compactMap(\.id) }
        all += state.landingProgress?.cards ?? []
        return Set(all).subtracting([""]).sorted()
    }
}

/// The map's drag, on its own so that it goes on under a pinch: each move since the last, then the speed it was let go at.
private struct MapDrag: UIGestureRecognizerRepresentable {
    let moved: (CGPoint) -> Void
    let ended: (CGPoint) -> Void
    init(moved: @escaping (CGPoint) -> Void, ended: @escaping (CGPoint) -> Void) { self.moved = moved; self.ended = ended }
    func makeCoordinator(converter: CoordinateSpaceConverter) -> Together { Together() }
    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let r = UIPanGestureRecognizer(); r.maximumNumberOfTouches = 2; r.delegate = context.coordinator; return r
    }
    func handleUIGestureRecognizerAction(_ r: UIPanGestureRecognizer, context: Context) {
        switch r.state {
        case .began, .changed: moved(r.translation(in: r.view)); r.setTranslation(.zero, in: r.view)
        case .ended: ended(r.velocity(in: r.view))
        default: break
        }
    }
}
/// Its pinch: how much larger since the last move, and where between the fingers.
private struct MapPinch: UIGestureRecognizerRepresentable {
    let moved: (CGFloat, CGPoint) -> Void
    init(moved: @escaping (CGFloat, CGPoint) -> Void) { self.moved = moved }
    func makeCoordinator(converter: CoordinateSpaceConverter) -> Together { Together() }
    func makeUIGestureRecognizer(context: Context) -> UIPinchGestureRecognizer { let r = UIPinchGestureRecognizer(); r.delegate = context.coordinator; return r }
    func handleUIGestureRecognizerAction(_ r: UIPinchGestureRecognizer, context: Context) {
        guard r.state == .began || r.state == .changed, r.numberOfTouches > 1 else { return }
        moved(r.scale, context.converter.localLocation); r.scale = 1
    }
}
private final class Together: NSObject, UIGestureRecognizerDelegate {
    func gestureRecognizer(_ a: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith b: UIGestureRecognizer) -> Bool { a.view === b.view }
}
