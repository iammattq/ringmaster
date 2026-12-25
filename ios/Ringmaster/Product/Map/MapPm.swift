import SwiftUI

/// The PM's panel, opened from its stop on the map (board/src/ly1/PmPanel.tsx): how it is, its newest 20 lines and the
/// landing queue's. To read: Restart, Start, Watch and the agent picker stay on the board.
struct PmPanel: View {
    let state: BoardState
    let now: Date
    /// Its context against the board's cap: amber from 250k, red from 300k.
    private static let cap = 350_000.0

    /// The log's newest, or what the PM says it does now.
    static func lines(_ state: BoardState) -> [PmLogLine] { Array((state.pmLog ?? []).prefix(20)) }
    static func tokens(_ n: Double) -> String {
        n < 1000 ? String(Int(n)) : n < 999_500 ? "\(Int((n / 1000).rounded()))k" : (n / 1_000_000).formatted(.number.precision(.fractionLength(0...1)).locale(Locale(identifier: "en_US"))) + "M"
    }
    static func dollars(_ n: Double) -> String { n >= 100 ? "$\(Int(n.rounded()))" : "$" + String(format: "%.2f", n) }

    var body: some View {
        Sheet(title: "PM") {
            VStack(alignment: .leading, spacing: 20) {
                head(state.pm)
                if Self.lines(state).isEmpty { Text("Nothing in the PM’s log yet.").font(.inter(15)).foregroundStyle(Color.muted) } else {
                    VStack(alignment: .leading, spacing: 16) { ForEach(Array(Self.lines(state).enumerated()), id: \.offset) { line($1.word, $1.text, When.ago($1.at, now: now)) } }
                }
                if let landing = state.landing, !landing.isEmpty { line("CI queue", landing, "") }
            }
        }
        .tint(.ink).presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Color.section)
    }
    private func head(_ pm: PmVitals?) -> some View {
        HStack(spacing: 8) {
            Circle().fill(Tone(pm: pm).color).frame(width: 8, height: 8).accessibilityHidden(true)
            Text(PmVitals.caption(pm, now)).font(.inter(15, .medium)).foregroundStyle(Color.ink)
            Spacer(minLength: 8)
            if let n = pm?.tokens, n > 0 {
                Text("\(Self.tokens(n)) tokens").foregroundStyle(n >= 300_000 ? Color.red : n >= 250_000 ? .amber : .muted)
                    .accessibilityLabel("Its context is \(Self.tokens(n)) of \(Self.tokens(Self.cap)) tokens")
            }
            if let cost = pm?.cost { Text("About \(Self.dollars(cost))").foregroundStyle(Color.muted) }
        }
        .font(.inter(13)).monospacedDigit()
    }
    private func line(_ kind: String, _ text: String, _ age: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(text).font(.inter(15)).foregroundStyle(Color.ink)
            Text(age.isEmpty ? kind : "\(kind) · \(age)").font(.inter(13)).foregroundStyle(Color.muted)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The ring that runs out from the PM's stop while it works.
struct PmPulse: View {
    @State private var out = false
    var body: some View {
        // only its size and fade repeat: never a move the map makes as it appears, which would carry it off its stop
        Circle().stroke(Color.good, lineWidth: 2)
            .animation(.easeOut(duration: 2).repeatForever(autoreverses: false)) { $0.scaleEffect(out ? 1.6 : 1).opacity(out ? 0 : 0.7) }
            .geometryGroup()
            .onAppear { out = true }.allowsHitTesting(false).accessibilityHidden(true)
    }
}
