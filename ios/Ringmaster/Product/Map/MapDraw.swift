import SwiftUI

/// Draws one frame of the map (board/src/flow/Flow.tsx and Trains.tsx, the phone's sizes), in the map's own units.
@MainActor struct MapDraw {
    let scene: MapScene, motion: MapMotion, camera: MapCamera
    let landing: LandingProgress?, pm: PmVitals?
    let now: Date, time: Double
    /// Settings' Dependency lines: off, the dashed lines are left out and nothing else changes.
    let lines: Bool
    nonisolated static let ring: CGFloat = 15

    /// Where each card's chip is now, for the lines to it.
    private func chip(_ p: MapScene.Place, _ moving: [String: CGPoint]) -> CGPoint {
        if let at = moving[p.card.id] { return at }
        let node = scene.map.node(p.station)
        if p.run != nil { return motion.seat(p, time, now)?.at ?? node }
        guard let spot = p.spot else { return node }
        return CGPoint(x: node.x + (spot.x - node.x) * camera.items, y: node.y + (spot.y - node.y) * camera.items)
    }

    /// `unit`: points to a map unit, with the camera at 1.
    func draw(_ base: GraphicsContext, _ size: CGSize, unit: CGFloat) {
        dots(base, size, unit)
        var g = base
        g.scaleBy(x: unit, y: unit); g.translateBy(x: camera.x, y: camera.y); g.scaleBy(x: camera.scale, y: camera.scale)
        let moving = motion.moving(time, now), at = Dictionary(moving.map { ($0.card.id, $0.at) }, uniquingKeysWith: { a, _ in a })
        rails(g)
        if lines { waits(g, at, unit) }
        for card in scene.seated[1].cards { lane(g, scene.places[card.id]) }
        for i in scene.stops.indices {
            let shows = scene.map.shows(i)
            if shows == 1 { station(g, i) } else if shows > 0 { var g = g; g.opacity = shows; g.drawLayer { station($0, i) } }
        }
        self.pm(g)
        for m in moving { travel(g, m) }
        returns(g)
    }

    private func dots(_ g: GraphicsContext, _ size: CGSize, _ unit: CGFloat) {
        let grid = camera.grid(unit: unit), gap = grid.gap * unit
        var p = Path()
        for x in stride(from: (grid.at.x * unit).truncatingRemainder(dividingBy: gap) - gap, to: size.width + gap, by: gap) {
            for y in stride(from: (grid.at.y * unit).truncatingRemainder(dividingBy: gap) - gap, to: size.height + gap, by: gap) { p.addEllipse(in: CGRect(x: x - 0.75, y: y - 0.75, width: 1.5, height: 1.5)) }
        }
        g.fill(p, with: .color(.muted.opacity(0.25)))
    }

    // MARK: Lines

    private func rails(_ g: GraphicsContext) {
        for (i, lines) in scene.lines.enumerated() {
            let style = StrokeStyle(lineWidth: (scene.dense(i) ? 5 : 6) * camera.thin, lineCap: .round, lineJoin: .round, dash: i == 7 ? [1, 17] : [])
            for (j, line) in lines.enumerated() {
                let card = j < scene.seated[i].cards.count ? scene.seated[i].cards[j] : nil
                g.stroke(line.path, with: .color((card.map { $0.failed ? .stop : i == 1 ? .good : scene.stops[i].rest } ?? scene.railTone(i)).color), style: style)
            }
        }
    }
    private func waits(_ g: GraphicsContext, _ moving: [String: CGPoint], _ unit: CGFloat) {
        guard !scene.waits.isEmpty else { return }
        var g = g
        // cut where it would cross a station's name or words
        var gaps = Path()
        for i in scene.stops.indices where scene.map.has(i) {
            let l = scene.map.label(i)
            if camera.detail < 1 {
                for (text, y) in [(name(scene.stops[i].name), l.y)] + caption(i).enumerated().map({ ($1, l.y + 18 + CGFloat($0) * leading) }) {
                    let s = g.resolve(text).measure(in: CGSize(width: 400, height: 40)); gaps.addRect(CGRect(x: l.x - 4, y: y - s.height * 0.8 - 1, width: s.width + 8, height: s.height + 2))
                }
            }
            if camera.detail > 0 {
                let s = g.resolve(compact(scene.stops[i].name)).measure(in: CGSize(width: 400, height: 40)), n = scene.map.node(i)
                gaps.addRect(CGRect(x: n.x + 1, y: n.y + 29 - s.height * 0.8 - 1, width: s.width + 8, height: s.height + 2))
            }
        }
        g.clip(to: gaps, options: .inverse)
        let wide = 1 / (unit * camera.scale) // as thin on the screen at any zoom
        for w in scene.waits {
            guard let from = scene.places[w.from], let to = scene.places[w.to] else { continue }
            for piece in MapWaits.line(w.route, aside: w.aside, from: chip(from, moving), end: chip(to, moving), near: camera.items, spot: from.spot, spots: scene.queued) where piece.count > 1 {
                g.stroke(MapPath(piece).path, with: .color(w.rule ? .info : .red), style: StrokeStyle(lineWidth: 1.5 * wide, dash: [5 * wide, 4 * wide]))
            }
        }
    }

    // MARK: Stations

    private func type(_ size: CGFloat, _ weight: Font.InterWeight = .regular) -> Font { .custom(weight.rawValue, fixedSize: size) }
    private func name(_ s: String) -> Text { Text(s).font(type(14 * camera.type, .medium)).tracking(-0.4).foregroundStyle(Color.ink) }
    private func compact(_ s: String) -> Text { Text(s).font(type(7.9 * camera.type, .medium)).tracking(-0.158 * camera.type).foregroundStyle(Color.ink) }
    func words(_ i: Int) -> String {
        let s = scene.stops[i]
        return i == 4 && s.caption.hasPrefix("Running") ? Station.landingCaption(landing, queued: s.cards.count, now: now) : scene.caption(i)
    }
    /// Its lines: Queued's alone can have two, beside the PM's stop.
    private func caption(_ i: Int) -> [Text] { (i == 0 ? Station.captionLines(words(i)) : [words(i)]).map { small($0, scene.stops[i].tone) } }
    private var leading: CGFloat { 10.5 * 1.25 * camera.type }
    private func small(_ s: String, _ tone: Tone) -> Text { Text(s).font(type(10.5 * camera.type)).foregroundStyle(tone == .idle ? .muted : tone.color) }

    /// Its ground, so no line runs into it, and its ring.
    private func node(_ g: GraphicsContext, _ c: CGPoint, _ color: Color, filled: Bool = false) {
        let r = Self.ring, box = CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)
        g.fill(Path(ellipseIn: box.insetBy(dx: -8, dy: -8)), with: .color(.canvas))
        if filled { g.fill(Path(ellipseIn: box), with: .color(color)) }
        g.stroke(Path(ellipseIn: box), with: .color(color), lineWidth: 4)
    }
    private func label(_ g: GraphicsContext, _ title: String, _ words: [Text], at l: CGPoint, compact c: CGPoint, middle: Bool = false) {
        if camera.detail < 1 {
            var g = g; g.opacity = 1 - camera.detail
            g.draw(name(title), at: l, anchor: middle ? .baselineCentre : .baselineLeading)
            for (j, words) in words.enumerated() { g.draw(words, at: CGPoint(x: l.x, y: l.y + 18 + CGFloat(j) * leading), anchor: middle ? .baselineCentre : .baselineLeading) }
        }
        if camera.detail > 0 {
            var g = g; g.opacity = camera.detail
            g.draw(compact(title), at: c, anchor: middle ? .baselineCentre : .baselineLeading)
        }
    }
    private func station(_ g: GraphicsContext, _ i: Int) {
        let s = scene.stops[i], c = scene.map.node(i)
        node(g, c, i == 8 ? .link : s.tone.color, filled: i == 8)
        if i == 8 {
            var p = Path(); p.move(to: CGPoint(x: 8, y: -5.5)); p.addLine(to: CGPoint(x: -3, y: 5.5)); p.addLine(to: CGPoint(x: -8, y: 0.5))
            g.stroke(p.applying(.init(translationX: c.x, y: c.y).scaledBy(x: Self.ring / 17, y: Self.ring / 17)), with: .color(.canvas), style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))
        } else { g.draw(Text(s.count).font(type(7 + 4.4 * camera.type, .medium)).foregroundStyle(Color.ink), at: c) }
        label(g, s.name, caption(i), at: scene.map.label(i), compact: CGPoint(x: c.x + 5, y: c.y + 29))
        if i > 1 { for card in scene.seated[i].cards { lane(g, scene.places[card.id]) } }
        guard camera.items > 0 else { return }
        if scene.seated[i].more > 0 {
            var g = g; g.opacity = camera.items
            g.draw(Text("+\(scene.seated[i].more) more").font(type(8.75)).foregroundStyle(Color.muted), at: scene.map.more(i), anchor: .leading)
        }
        if !MapLayout.fans.contains(i) {
            for card in Station.chips(s.cards, at: i).prefix(6) {
                guard let p = scene.places[card.id], p.station == i, let spot = p.spot else { continue }
                var g = g; g.opacity = camera.items * motion.arrived(card.id, time); g.translateBy(x: spot.x, y: spot.y)
                ticket(g, card, card.rule ? .info : card.waitsOn.isEmpty ? s.tone.color : .red, size: CGSize(width: 28, height: 12))
            }
        }
    }
    private func pm(_ g: GraphicsContext) {
        let tone = Tone(pm: pm), c = MapLayout.pm
        node(g, c, tone.color)
        label(g, "PM", [small(PmVitals.caption(pm, now), tone)], at: MapLayout.pmName, compact: CGPoint(x: c.x, y: c.y + 29), middle: true)
    }
    private func returns(_ g: GraphicsContext) {
        guard !scene.returns.isEmpty, camera.items < 1 else { return }
        var g = g; g.opacity = 1 - camera.items
        let at = MapLayout.returns
        g.draw(Text(scene.returns.contains { $0.history?.backs.last?.notice != nil } ? "Returns & notices" : "Sent back").font(type(12)).foregroundStyle(Color.muted), at: at, anchor: .baselineLeading)
        for (i, card) in scene.returns.prefix(4).enumerated() {
            let back = card.history?.backs.last
            g.draw(Text("\(card.id) · \(back?.notice != nil ? "auto rebase" : back?.why ?? "unclassified")").font(type(12)).foregroundStyle(Color.red), at: CGPoint(x: at.x, y: at.y + CGFloat(i + 1) * 22), anchor: .baselineLeading)
        }
    }

    // MARK: Cards

    /// A chip: its card's number in a box, filled when the card is over its usual time.
    private func ticket(_ g: GraphicsContext, _ card: MapCard, _ color: Color, filled: Bool = false, size: CGSize = CGSize(width: 30, height: 11)) {
        let box = Path(roundedRect: CGRect(x: -size.width / 2, y: -size.height / 2, width: size.width, height: size.height), cornerRadius: 2)
        g.fill(box, with: .color(filled ? color : .canvas)); g.stroke(box, with: .color(color), lineWidth: 0.9)
        g.draw(Text(card.id).font(type(6.1, .medium)).foregroundStyle(filled ? Color.canvas : .ink), at: .zero)
    }
    private func car(_ g: GraphicsContext, _ color: Color, dense: Bool) {
        let box = Path(roundedRect: CGRect(x: -12, y: dense ? -5 : -7, width: 24, height: dense ? 10 : 14), cornerRadius: 4)
        g.fill(box, with: .color(color)); g.stroke(box, with: .color(.canvas), lineWidth: dense ? 2 : 3)
    }
    /// A card on its lane: a car on the whole map; zoomed in its chip, then who has it, then its time.
    private func lane(_ base: GraphicsContext, _ place: MapScene.Place?) {
        guard let p = place, let run = p.run, let seat = motion.seat(p, time, now) else { return }
        let card = p.card, tone = seat.back ? .stop : scene.tone(p, now), over = tone == .late && !card.outsider, side = run.seat(card, now), shown = seat.opacity * motion.arrived(card.id, time)
        guard shown > 0 else { return }
        var g = base; g.translateBy(x: seat.at.x, y: seat.at.y); g.rotate(by: .degrees(seat.turn))
        func at(_ opacity: CGFloat, _ draw: (GraphicsContext) -> Void) { if opacity > 0 { var g = g; g.opacity = opacity * shown; draw(g) } }
        at(1 - camera.items) { car($0, tone.color, dense: scene.dense(p.station)) }
        at(camera.items) { ticket($0, card, tone.color, filled: over && !seat.back) }
        at(min(camera.items, camera.names)) { g in
            let words = run.inline ? card.who ?? "" : card.overChip, text = Text(words).font(type(5.25)).foregroundStyle(Color.muted)
            guard !words.isEmpty else { return }
            guard run.inline else { return g.draw(text, at: CGPoint(x: side.lean, y: -9)) }
            // before its chip it keeps clear of how often it was sent back
            let wide = MapLayout.nameWidth(words), x = side.before ? side.x : 16
            g.fill(Path(CGRect(x: x, y: -4, width: wide, height: 8)), with: .color(.canvas))
            g.draw(text, at: CGPoint(x: x + wide / 2, y: 0))
        }
        at(camera.detail) { g in
            let words = Station.elapsed(card.age), wide = MapLayout.timeWidth(words, room: side.room), x = side.before ? side.x - wide : side.x
            guard wide > 0 else { return }
            g.fill(Path(CGRect(x: x, y: -5, width: wide, height: 10)), with: .color(.canvas))
            g.draw(Text(words).font(type(4.8)).foregroundStyle(tone != .stop && card.late(now) ? Color.amber : .ink), at: CGPoint(x: x + wide / 2, y: 0))
        }
        if let backs = card.history?.backs.count, backs > 0, p.station == 1 {
            at(1) { g in
                var g = g; g.translateBy(x: -24, y: 0); g.rotate(by: .degrees(-90))
                g.fill(Path(ellipseIn: CGRect(x: -7, y: -7, width: 14, height: 14)), with: .color(.red))
                g.draw(Text("\(backs)").font(type(7.9, .medium)).foregroundStyle(Color.canvas), at: .zero)
            }
        }
    }
    /// A card between stations: its chip, larger and upright on the whole map so its number reads.
    private func travel(_ base: GraphicsContext, _ m: MapMotion.Moving) {
        if let left = m.leaving, let spot = left.place.chip(now) {
            var g = base; g.opacity = left.opacity * (left.place.run == nil ? camera.items : 1); g.translateBy(x: spot.x, y: spot.y)
            if left.place.run != nil { g.rotate(by: .degrees(90)) }
            let color = scene.tone(left.place, now).color
            if camera.items < 0.5, left.place.run != nil { car(g, color, dense: false) } else { ticket(g, left.place.card, color) }
        }
        guard m.opacity > 0 else { return }
        var g = base; g.opacity = m.opacity; g.translateBy(x: m.at.x, y: m.at.y); g.rotate(by: .degrees(m.turn * camera.items))
        let k = 1 + 0.6 * (1 - camera.items); g.scaleBy(x: k, y: k)
        ticket(g, m.card, m.tone.color, filled: m.tone == .late && !m.card.outsider)
    }
}

extension UnitPoint {
    /// Where words are placed by the line they stand on: Inter's is this far down its box.
    fileprivate static let baselineLeading = UnitPoint(x: 0, y: 0.8), baselineCentre = UnitPoint(x: 0.5, y: 0.8)
}

extension Tone {
    init(pm: PmVitals?) { self = ["working": .good, "waiting": .late][pm?.state ?? ""] ?? .idle }
}
extension PmVitals {
    /// "Working · 4m"; a board that knows of no PM has none running.
    static func caption(_ pm: PmVitals?, _ now: Date) -> String {
        guard let pm, pm.state != "down" else { return "Not running" }
        let time = Station.elapsed(max(0, now.timeIntervalSince1970 - pm.since / 1000) / 60)
        let word = pm.state == "waiting" ? "Waiting on you" : pm.state.prefix(1).uppercased() + pm.state.dropFirst()
        return "\(word) · \(time)"
    }
}
