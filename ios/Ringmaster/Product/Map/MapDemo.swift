#if DEBUG
import SwiftUI

/// The map's recordings, on the sample board (`-demo map-move`, `-demo map-pinch`, `-demo map-come` with `-map neither`): each does what a new state or a hand
/// does, through the same calls. It prints how often the map drew while it ran.
@MainActor enum MapDemo {
    /// Each frame, and whether anything moved after it: the wait for the next one counts only then.
    private static var drawn: [(at: Double, moving: Bool)] = []
    /// The pinch's rest.
    private static var rest = 0.0...0.0
    static var on: Bool { Launch.text("demo").hasPrefix("map-") }
    static func drew(_ moving: Bool) { if on { drawn.append((Date.now.timeIntervalSinceReferenceDate, moving || Launch.text("demo") == "map-pinch")) } }

    static func play(state: BoardState, show: (BoardState) -> Void, pinch: (CGFloat) -> Void) async {
        guard on else { return }
        try? await Task.sleep(for: .seconds(3.8))
        drawn = []
        if Launch.text("demo") == "map-lines" { return pinch(1.8) } // away from where the map opens
        if Launch.text("demo") == "map-pinch" {
            let start = Date.now, from = start.timeIntervalSinceReferenceDate
            rest = from + 3.4...from + 5.1
            while true { // in to 2.8, a rest, then back out
                let t = Date.now.timeIntervalSince(start), u = MapCamera.smooth(t < 4.5 ? t / 3.5 : (8 - t) / 3)
                pinch(1 + 1.8 * u)
                if t > 8 { break }
                try? await Task.sleep(for: .milliseconds(8))
            }
        } else if Launch.text("demo") == "map-come" {
            var next = state // to a station the project doesn't use, and on
            next.progress?.stages["T41"]?.stage = .checks
            drew(true); show(next)
            try? await Task.sleep(for: .seconds(3.4))
            next.progress?.stages["T41"]?.stage = .merged
            drew(true); show(next)
            try? await Task.sleep(for: .seconds(3.6))
        } else {
            var next = state
            next.progress?.stages["T44"]?.stage = .review
            next.holders?["T44"] = Holder(kind: "pm", who: "PM", lead: "Reviewing", at: state.at)
            drew(true); show(next) // how long it takes to set off counts too
            try? await Task.sleep(for: .seconds(3.2))
            next.progress?.stages["T40"]?.stage = .landing
            next.progress?.stages["T43"]?.stage = .merged
            drew(true); show(next)
            try? await Task.sleep(for: .seconds(4))
        }
        let gaps = zip(drawn, drawn.dropFirst()).filter { $0.moving && !rest.overlaps($0.at...$1.at) }.map { $1.at - $0.at }.sorted(), sum = gaps.reduce(0, +)
        if !gaps.isEmpty {
            print("FPS \(Int((Double(gaps.count) / sum).rounded())) drawn \(drawn.count), 95% within \(Int(gaps[gaps.count * 95 / 100] * 1000)) ms, longest \(Int(gaps.last! * 1000)) ms"); fflush(stdout)
        }
    }
}
#endif
