import Foundation

/// Where the map is and how large, in map units: a pinch and a drag change it and nothing else does (board/src/flow/camera.ts).
struct MapCamera: Equatable, Sendable {
    var x: CGFloat = 0, y: CGFloat = 0, scale: CGFloat = 1

    /// What of the screen the map has, in map units: less what floats over its bottom.
    typealias Room = CGRect
    static let most: CGFloat = 4
    /// How far inside the screen the line, or the top row's rings, are held.
    private static let inside: CGFloat = 16

    /// The least scale: the whole map on the screen.
    static func least(_ room: Room, _ height: CGFloat = MapLayout.whole.height) -> CGFloat { min(0.6, max(0.3, room.height / height)) }

    /// To `scale`, with the point of the map under `at` staying under it.
    func zoomed(at p: CGPoint, to scale: CGFloat) -> MapCamera {
        let k = scale / self.scale
        return MapCamera(x: p.x - (p.x - x) * k, y: p.y - (p.y - y) * k, scale: scale)
    }
    /// The same within the scales there are; one already past an end stays there until it's changed.
    func pinched(at p: CGPoint, to scale: CGFloat, _ room: Room, _ height: CGFloat = MapLayout.whole.height) -> MapCamera {
        zoomed(at: p, to: min(max(Self.most, self.scale), max(min(Self.least(room, height), self.scale), scale)))
    }

    /// Keeps the middle of the screen over the map, and the line in view or else the top row: past the line's end sideways
    /// the map stops going down, and below the top row it stops going sideways. From where it is `now`, it is never pulled
    /// back in under the hand.
    func bound(_ room: Room, from now: MapCamera? = nil, _ height: CGFloat = MapLayout.whole.height) -> MapCamera {
        guard room.width > 0, room.height > 0 else { return self }
        let pad: CGFloat = 40, half = room.width / 2 / scale, line = MapLayout.line, i = Self.inside
        let right = min(MapLayout.width - pad, max(line + half - i / scale, MapLayout.pm.x + 34 - half))
        func hold(_ axis: KeyPath<MapCamera, CGFloat>, _ most: CGFloat, _ middle: CGFloat) -> CGFloat {
            let over = { (c: MapCamera) in (middle - c[keyPath: axis]) / c.scale }, was = now.map(over) ?? pad, here = over(self)
            let to = min(max(most, was), max(min(pad, was), here))
            return to == here ? self[keyPath: axis] : middle - to * scale
        }
        var to = MapCamera(x: hold(\.x, right, room.midX), y: hold(\.y, height - pad, room.midY), scale: scale)
        func ends(_ c: MapCamera) -> CGPoint { CGPoint(x: room.minX + i - line * c.scale, y: room.minY + i - MapLayout.pm.y * c.scale) }
        let end = ends(self)
        if to.x >= end.x || to.y >= end.y { return to }
        let onLine = now.map { $0.x >= ends($0).x } ?? false, onTop = now.map { $0.y >= ends($0).y } ?? false
        if onLine == onTop ? end.x - to.x <= end.y - to.y : onLine { to.x = end.x } else { to.y = end.y }
        return to
    }

    // MARK: What shows at a scale

    /// Each 0 to 1 over a short stretch of it: numbered chips for cars, who works on each card, and each card's time.
    var items: CGFloat { Self.fade(scale, 1.25, 1.55) }
    var names: CGFloat { Self.fade(scale, 1.5, 1.8) }
    var detail: CGFloat { Self.fade(scale, 2.2, 2.6) }
    /// Names and lines grow slower than the map.
    var type: CGFloat { pow(max(1, scale), -0.6) }
    var thin: CGFloat { pow(max(1, scale), -0.8) }
    private static func fade(_ s: CGFloat, _ from: CGFloat, _ to: CGFloat) -> CGFloat { smooth((s - from) / (to - from)) }
    static func smooth(_ x: CGFloat) -> CGFloat { let u = min(1, max(0, x)); return u * u * (3 - 2 * u) }

    /// The dots behind it: how far apart, and where one is. Further out there are fewer, never nearer than 12 points.
    func grid(unit: CGFloat) -> (gap: CGFloat, at: CGPoint) {
        var step: CGFloat = 16
        while step * scale * unit < 12 { step *= 2 }
        return (step * scale, CGPoint(x: x + 8 * scale, y: y + 8 * scale))
    }
    func onMap(_ p: CGPoint) -> CGPoint { CGPoint(x: (p.x - x) / scale, y: (p.y - y) / scale) }
}
