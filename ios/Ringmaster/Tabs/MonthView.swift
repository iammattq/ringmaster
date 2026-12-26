import Charts
import SwiftUI

// Month, as the web's (board/src/metrics/Month.tsx): the picked day, then a chart for each thing, all on the same days.
// A tap on any chart picks its day for all of them.

/// The web's chart colours, so a model is the same colour in both.
enum ChartColor {
    static let accent = Color.pair(0x2F6F8F, 0x7DB7D5)
    static let card = Color.pair(0x2F7D55, 0x7FD3A4)
    static let other = Color.pair(0x8A8F98, 0xA3A9B3)
    private static let blue = Color.pair(0x3B6FB6, 0x6F9FE0), purple = Color.pair(0x8A55B8, 0xB78AE0), teal = Color.pair(0x2A9A8F, 0x5CC8BC),
                       gold = Color.pair(0xC19A3A, 0xDFBD62), green = Color.pair(0x5F7D4A, 0x97B87E), orange = Color.pair(0xD0703A, 0xF0985F)
    static let second = teal
    static func model(_ family: String) -> Color { ["Opus": blue, "Fable": purple, "Sonnet": teal, "Haiku": gold, "Codex": green, "Gemini": orange][family] ?? other }
    static func project(_ i: Int) -> Color { let all = [blue, gold, teal, purple, orange, green]; return i < all.count ? all[i] : other }
}

struct MonthPage: View {
    @Environment(Board.self) private var board
    /// A calendar month ("2026-12"), or nil for the last 30 days.
    @State private var month: String?
    /// The first day with a record, and the computer's own today.
    @State private var span: (since: String, today: String)?
    @State private var landed = LandedRead.reading
    var body: some View {
        let day = LocalDay.of(board.now), landed = landed // read here, so a reply that comes before the month's isn't missed
        VStack(alignment: .leading, spacing: 20) {
            if let span {
                Menu {
                    Picker("Which days", selection: $month) {
                        Text("Last 30 days").tag(String?.none)
                        ForEach(LocalDay.months(from: span.today, to: span.since), id: \.self) { Text(LocalDay.month($0)).tag(String?.some($0)) }
                    }
                } label: {
                    HStack(spacing: 6) { Text(month.map(LocalDay.month) ?? "Last 30 days").font(.inter(15, .medium)); Icon("chevron-down", 14) }
                        .foregroundStyle(Color.ink).frame(minHeight: 44).contentShape(.rect)
                }
                .accessibilityLabel("Which days").padding(.vertical, -10)
            }
            // every project on the computer, so another project's page doesn't read it again
            Reading(tab: .metrics, of: month ?? day, waiting: "Reading the month…", failed: "The month couldn’t be read", read: { try await $0.month(month) }) { read in
                Group {
                    if read.days.contains(where: \.recorded) { MonthDays(month: read, landed: landed).id(read.end + (read.month ?? "")) } else {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("No daily rows yet.").font(.inter(16, .medium)).foregroundStyle(Color.ink)
                            Note("The board keeps a row per session, day and model from its scans on; the charts fill in as days are recorded, the trailing 30 days at a time.")
                        }
                    }
                }
                .onChange(of: read.end, initial: true) { if read.month == nil { span = read.since.map { ($0, read.end) } } }
            }
        }
        .readsLanded($landed, month: month)
    }
}

private struct MonthDays: View {
    let month: Month
    let landed: LandedRead
    @State private var picked: Int
    init(month: Month, landed: LandedRead) { self.month = month; self.landed = landed; _picked = State(initialValue: month.lastRecorded) }

    private var days: [Month.Day] { month.days }
    private var day: Month.Day { days[picked] }
    private var landings: [String: Landed.Sum] { Dictionary((landed.value?.days ?? []).compactMap { d in d.day.map { ($0, d) } }, uniquingKeysWith: { $1 }) }
    private var range: String { "\(LocalDay.short(days[0].day)) – \(LocalDay.short(days[days.count - 1].day))" }

    var body: some View {
        let landings = landings, projects = month.projects
        VStack(alignment: .leading, spacing: 28) {
            DayPanel(month: month, landed: landed, landing: landings[day.day], projects: projects, range: range, picked: $picked)
            sessions
            tokens
            cost
            context
            perHour
            if month.cards != nil { finished(projects); toMain(landings); cardCost }
            Note("\(month.month.map(LocalDay.month) ?? "The trailing 30 days"), \(LocalDay.short(days[0].day)) to \(LocalDay.short(days[days.count - 1].day)), from this computer’s daily rows\(month.since.map { " (kept since \(LocalDay.short($0)))" } ?? ""). Tap a chart to pick a day.", faint: true)
        }
    }

    private func chart<Marks: ChartContent>(_ title: String, top: Double, value: String, format: @escaping (Double) -> String, legend: [Legend.Item] = [], note: String, also: String = "", @ChartContentBuilder marks: @escaping () -> Marks) -> some View {
        DayChart(title: title, days: days.map(\.day), picked: $picked, top: top, value: value, format: format, legend: legend, note: note, also: also, marks: marks)
    }
    private func whole(_ v: Double) -> String { Say.trim(v.rounded(), 0) }
    private func dollars(_ v: Double) -> String { "$" + whole(v) }
    private func most(_ of: (Month.Day) -> Double) -> Double { days.map(of).max() ?? 0 }

    // two charts, not one with two scales: hours and a count share no axis
    @ViewBuilder private var sessions: some View {
        let hours = Month.top(most(\.sessionHours)), peak = 2 * (Month.top(most(\.peak)) / 2).rounded(.up)
        chart("Session-hours", top: hours, value: day.recorded ? "\(Say.hours(day.sessionHours)) h" : "no record", format: whole, note: "Each session’s active 10-minute slots ÷ 6.") {
            ForEach(Array(days.enumerated()), id: \.offset) { i, d in if d.sessionHours > 0 { bar(i, 0, d.sessionHours, ChartColor.accent) } }
        }
        chart("Peak sessions", top: peak, value: day.recorded ? "\(whole(day.peak)) at once" : "no record", format: whole, note: "The most sessions replying in one 10-minute slot.") {
            ForEach(Array(days.enumerated()), id: \.offset) { i, d in if d.peak > 0 { bar(i, 0, d.peak, .ink) } }
        }
    }
    private var tokens: some View {
        let models = month.used(\.tokens), top = Month.top(most { $0.tokens.values.reduce(0, +) })
        return chart("Tokens by model", top: top, value: day.recorded ? Say.tokens(day.tokens.values.reduce(0, +)) : "no record", format: { $0 == 0 ? "0" : Say.tokens($0) },
                     legend: models.map { .init(name: $0, color: ChartColor.model($0), value: day.recorded ? Say.tokens(day.tokens[$0] ?? 0) : "") }, note: "Every token: input, output, cache writes and cache reads.") {
            stack(models, top: top, color: ChartColor.model) { d, m in d.tokens[m] ?? 0 }
        }
    }
    private var cost: some View {
        let priced: (Month.Day) -> [String: Double] = { $0.cost.compactMapValues { $0 } }
        let models = month.used(priced), top = Month.top(most { max($0.pmCost, $0.priced) })
        return chart("Cost by model", top: top, value: day.recorded ? Say.money(day.priced) : "no record", format: dollars,
                     legend: models.map { .init(name: $0, color: ChartColor.model($0), value: day.recorded ? Say.money((day.cost[$0] ?? nil) ?? 0) : "") } + [.init(name: "PM", color: .ink, shape: .line, value: day.recorded ? Say.money(day.pmCost) : "")],
                     note: "At API prices\(days.contains { $0.unpriced > 0 } ? "; Codex and Gemini have no price yet, so they’re in tokens only" : ""). The line is the PM’s share.") {
            stack(models, top: top, color: ChartColor.model) { d, m in (d.cost[m] ?? nil) ?? 0 }
            line("PM edge", .card, 3.5) { $0.recorded ? $0.pmCost : nil }
            line("PM", .ink, 1.5) { $0.recorded ? $0.pmCost : nil }
        }
    }
    private var context: some View {
        chart("Context per reply", top: Month.top(1.2 * most { $0.context ?? 0 }), value: day.ctxMedian.map(Say.context) ?? "no record", format: { $0 == 0 ? "0" : Say.context([$0, nil]).replacingOccurrences(of: "+", with: "") },
              note: "The median reply’s context size (input, cache reads and writes), by the bucket it falls in.") {
            ForEach(runs(\.context), id: \.i) { p in
                LineMark(x: .value("Day", Double(p.i) - 0.5), y: .value("Context", p.value), series: .value("Run", p.run)).foregroundStyle(ChartColor.accent).lineStyle(.init(lineWidth: 2))
                LineMark(x: .value("Day", Double(p.i) + 0.5), y: .value("Context", p.value), series: .value("Run", p.run)).foregroundStyle(ChartColor.accent).lineStyle(.init(lineWidth: 2))
            }
        }
    }
    private var perHour: some View {
        let top = Month.top(max(most { $0.perHour?.value ?? 0 }, (month.median ?? 0) * 1.6)), mine = day.perHour
        return chart("Cost per session-hour", top: top, value: mine.map { Say.money($0.value) + (day.flagged ? ", flagged" : $0.hollow ? ", under 5 h" : "") } ?? "none", format: dollars,
                     legend: [.init(name: "A day", color: ChartColor.accent, shape: .dot), .init(name: "Under 5 h", color: ChartColor.accent, shape: .hollow), .init(name: "Flagged", color: .red, shape: .dot)] + (month.median.map { [.init(name: Month.flag($0), color: .muted, shape: .dash)] } ?? []),
                     note: "Priced cost ÷ priced session-hours. Days under 5 session-hours are hollow and out of the median; a day above 1.5 times it is flagged.") {
            if let median = month.median { level("Median", median) }
            line("Cost", ChartColor.accent, 1.5) { $0.costPerHour }
            ForEach(Array(days.enumerated()), id: \.offset) { i, d in
                if let p = d.perHour { dot(Double(i), p.value, d.flagged ? .red : ChartColor.accent, size: d.flagged ? 8 : 6, hollow: p.hollow) }
            }
        }
    }
    private func finished(_ projects: [String]) -> some View {
        // an even top, so the half line is a whole card too
        let top = 2 * (Month.top(most { Double(($0.cards ?? [:]).values.reduce(0, +)) }) / 2).rounded(.up), count = month.finished(day)
        let from = month.cardsSince.map { $0 > days[0].day ? " Cards are recorded from \(LocalDay.short($0))." : "" } ?? " No card has been recorded as finished yet."
        return chart("Cards finished", top: top, value: count.map { plural($0, "card") } ?? "not recorded then", format: whole,
                     legend: projects.enumerated().map { .init(name: $1, color: ChartColor.project($0), value: count == nil ? "" : "\(day.cards?[$1] ?? 0)") },
                     note: "Cards marked finished, by the day they finished, every project on this computer; closed cards left out.\(from)") {
            stack(projects, top: top, color: { p in ChartColor.project(projects.firstIndex(of: p) ?? 99) }) { d, p in Double(d.cards?[p] ?? 0) }
        }
    }
    private func toMain(_ landings: [String: Landed.Sum]) -> some View {
        let minutes: (Month.Day) -> Double? = { landings[$0.day].flatMap { $0.recorded ? $0.minutes : nil } }
        let base = landed.value.flatMap { $0.baseline.recorded ? $0.baseline.minutes : nil }, baseDay = landed.value?.baseline.day ?? ""
        let note = switch landed {
        case .reading: "Reading done to main…"
        case .failed: "Done to main couldn’t be read; it’s asked again the next time Metrics opens."
        case .value(let v): "This project’s median minutes from each card’s first done to its merge on main, by the day it landed; a day with none breaks the line. Cards with no done time are left out." + from(v)
        }
        return chart("Done to main", top: Month.minutesTop(max(most { minutes($0) ?? 0 }, base ?? 0)), value: minutes(day).map(Say.minutes) ?? (landed.value == nil ? "" : "none"), format: { $0 >= 60 ? "\(Int(($0 / 60).rounded()))h" : "\(Int($0.rounded()))m" },
                     legend: [.init(name: "Median per day", color: ChartColor.accent, shape: .dot)] + (base.map { [.init(name: "Baseline \(LocalDay.short(baseDay)): \(Say.minutes($0))", color: .muted, shape: .dash)] } ?? []),
                     note: note, also: landed.value.map { ReleaseWords.waiting($0.waiting) + "." } ?? "") {
            if let base { level("Baseline", base) }
            line("Minutes", ChartColor.accent, 1.5, minutes)
            ForEach(Array(days.enumerated()), id: \.offset) { i, d in if let m = minutes(d) { dot(Double(i), m, ChartColor.accent) } }
        }
    }
    private func from(_ v: Landed) -> String {
        guard let first = v.days.first(where: \.recorded)?.day else { return v.since == nil ? " No card has been launched yet." : " Not recorded in these days: a day counts from the first whole day after the first card launched." }
        return first > days[0].day ? " Recorded from \(LocalDay.short(first)), the first whole day after the first card launched." : ""
    }
    private var cardCost: some View {
        struct Spot { let x: Double, cost: Double }
        let sum = month.cardCost, at = Dictionary(uniqueKeysWithValues: days.enumerated().map { ($1.day, $0) })
        var spots: [Spot] = []
        // a day's cards side by side across it, so two of one cost stay apart
        for (day, cards) in Dictionary(grouping: (month.cards ?? []).filter { $0.cost != nil }, by: \.day) {
            guard let i = at[day] else { continue }
            let wide = Double(min(5, cards.count) - 1) / 2
            for (k, card) in cards.enumerated() { spots.append(Spot(x: Double(i) + (Double(k % 5) - wide) * 0.14, cost: card.cost!)) }
        }
        let mine = month.cardCosts(day), unknown = sum?.unknown ?? 0
        return chart("Member cost per card", top: Month.top(max(spots.map(\.cost).max() ?? 0, sum?.p90 ?? 0)), value: "", format: dollars,
                     legend: [.init(name: "A card", color: ChartColor.card, shape: .dot)] + (sum?.median.map { [.init(name: "median \(Say.money($0))", color: .muted, shape: .dash)] } ?? []) + [.init(name: sum?.p90.map { "p90 \(Say.money($0))" } ?? "p90 needs 10 cards", color: .ink, shape: .line)],
                     note: "The card’s stats cost (members only, the PM left out), a dot on the day it finished.\(unknown > 0 ? " \(plural(unknown, "card")) without a cost \(unknown == 1 ? "is" : "are") counted in Cards finished, not drawn, and out of the median and p90." : "")",
                     also: mine.isEmpty ? "" : "\(LocalDay.short(day.day)): \(mine)") {
            if let median = sum?.median { level("Median", median) }
            if let p90 = sum?.p90 { RuleMark(y: .value("p90", p90)).foregroundStyle(Color.ink.opacity(0.6)).lineStyle(.init(lineWidth: 1)) }
            ForEach(Array(spots.enumerated()), id: \.offset) { _, s in
                PointMark(x: .value("Day", s.x), y: .value("Cost", s.cost)).symbolSize(24).foregroundStyle(ChartColor.card.opacity(0.75))
            }
        }
    }

    // MARK: Marks

    private func bar(_ i: Int, _ from: Double, _ to: Double, _ color: Color, gap: Bool = false) -> some ChartContent {
        RectangleMark(xStart: .value("Day", Double(i) - 0.36), xEnd: .value("Day", Double(i) + 0.36), yStart: .value("From", from), yEnd: .value("To", to))
            .offset(yStart: gap ? -1 : 0).foregroundStyle(color)
    }
    private struct Block { let i: Int, name: String, from: Double, to: Double }
    /// Each day's parts on top of one another, a point apart unless a part is too thin to give one up.
    private func stack(_ names: [String], top: Double, color: @escaping (String) -> Color, _ value: (Month.Day, String) -> Double) -> some ChartContent {
        var blocks: [Block] = []
        for (i, d) in days.enumerated() {
            var sum = 0.0
            for name in names { let v = value(d, name); if v > 0 { blocks.append(Block(i: i, name: name, from: sum, to: sum + v)); sum += v } }
        }
        return ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in bar(b.i, b.from, b.to, color(b.name), gap: b.from > 0 && (b.to - b.from) / top * DayChart<PointMark>.height > 3) }
    }
    private struct Step { let i: Int, run: Int, value: Double }
    /// The days that have a value; one without breaks the line.
    private func runs(_ value: (Month.Day) -> Double?) -> [Step] {
        var out: [Step] = [], run = 0
        for (i, d) in days.enumerated() { if let v = value(d) { out.append(Step(i: i, run: run, value: v)) } else { run += 1 } }
        return out
    }
    private func line(_ name: String, _ color: Color, _ width: CGFloat, _ value: (Month.Day) -> Double?) -> some ChartContent {
        ForEach(runs(value), id: \.i) { p in
            LineMark(x: .value("Day", Double(p.i)), y: .value(name, p.value), series: .value("Run", "\(name) \(p.run)")).foregroundStyle(color).lineStyle(.init(lineWidth: width, lineCap: .round, lineJoin: .round))
        }
    }
    private func level(_ name: String, _ value: Double) -> some ChartContent { RuleMark(y: .value(name, value)).foregroundStyle(Color.muted).lineStyle(.init(lineWidth: 1, dash: [3, 3])) }
    private func dot(_ x: Double, _ y: Double, _ color: Color, size: CGFloat = 6, hollow: Bool = false) -> some ChartContent {
        PointMark(x: .value("Day", x), y: .value("Value", y)).symbol {
            Circle().fill(hollow ? Color.card : color).strokeBorder(hollow ? color : .card, lineWidth: hollow ? 1.5 : 1).frame(width: size + (hollow ? 0 : 2), height: size + (hollow ? 0 : 2))
        }
    }
}

/// One chart on the month's days: its name and the picked day's value, what the colours are, the marks, its note.
private struct DayChart<Marks: ChartContent>: View {
    static var height: CGFloat { 130 }
    let title: String
    let days: [String]
    @Binding var picked: Int
    let top: Double
    let value: String
    let format: (Double) -> String
    let legend: [Legend.Item]
    let note: String
    let also: String
    @ChartContentBuilder let marks: () -> Marks

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.inter(14, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader)
            BrandCard(padding: 14) {
                VStack(alignment: .leading, spacing: 12) {
                    if !value.isEmpty {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(value).font(.inter(17, .semibold)).foregroundStyle(Color.ink)
                            Text(LocalDay.long(days[picked])).font(.inter(13)).foregroundStyle(Color.muted)
                        }
                    }
                    if !legend.isEmpty { Legend(items: legend) }
                    plot
                    if !also.isEmpty { Note(also) }
                    Note(note, faint: true)
                }
            }
        }
        .monospacedDigit().id(title.anchor)
    }
    private var plot: some View {
        Chart {
            RectangleMark(xStart: .value("Day", Double(picked) - 0.5), xEnd: .value("Day", Double(picked) + 0.5), yStart: .value("From", 0.0), yEnd: .value("To", top)).foregroundStyle(ChartColor.accent.opacity(0.18))
            marks()
        }
        .chartXScale(domain: -0.5...Double(days.count) - 0.5).chartYScale(domain: 0...top)
        .chartXAxis {
            AxisMarks(values: (days.count < 5 ? [0] : Array(stride(from: days.count - 4, through: 1, by: -7))).map(Double.init)) { mark in
                if let i = mark.as(Double.self) {
                    // a label starts at its day: with no width of its own it stands under the middle
                    AxisValueLabel { Text(LocalDay.short(days[Int(i)])).font(.inter(11)).foregroundStyle(Color.muted).fixedSize().frame(width: 1) }
                }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: [0, top / 2, top]) { mark in
                AxisGridLine().foregroundStyle(Color.line)
                // one width for every chart, so their days line up down the page
                AxisValueLabel { if let v = mark.as(Double.self) { Text(format(v)).font(.inter(11)).foregroundStyle(Color.muted).frame(width: 38, alignment: .trailing) } }
            }
        }
        .chartOverlay { chart in
            GeometryReader { box in
                Rectangle().fill(.clear).contentShape(.rect).onTapGesture { at in
                    guard let frame = chart.plotFrame.map({ box[$0] }), let x: Double = chart.value(atX: at.x - frame.minX) else { return }
                    picked = min(max(Int(x.rounded()), 0), days.count - 1)
                }
            }
        }
        .frame(height: Self.height + 22)
        .accessibilityElement(children: .ignore).accessibilityLabel("\(title), per day")
        .accessibilityValue([LocalDay.long(days[picked]), value].filter { !$0.isEmpty }.joined(separator: ": "))
        .accessibilityAdjustableAction { way in picked = min(max(picked + (way == .increment ? 1 : -1), 0), days.count - 1) }
    }
}

// MARK: The picked day

private struct DayPanel: View {
    let month: Month
    let landed: LandedRead
    let landing: Landed.Sum?
    let projects: [String]
    let range: String
    @Binding var picked: Int
    @State private var notes = false
    @Environment(\.dynamicTypeSize) private var type

    private var day: Month.Day { month.days[picked] }
    private static let none = "No record for this day"

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 0) {
                step("Previous day", "page-chevron-left", -1).disabled(picked == 0)
                Text(LocalDay.long(day.day)).font(.inter(16, .semibold)).foregroundStyle(Color.ink).frame(minWidth: 116)
                step("Next day", "chevron-right", 1).disabled(picked == month.days.count - 1)
                Spacer(minLength: 0)
            }
            .padding(.leading, -14).padding(.vertical, -6)
            Note("Chips compare the day with its daily median, \(range)", faint: true)
            BrandCard(padding: 14) {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Tokens by model").font(.inter(13, .semibold)).foregroundStyle(Color.ink)
                    if models.isEmpty { Note(day.recorded ? "no use" : Self.none) } else { mix(models, height: 16) }
                }
            }
            let recorded = month.days.filter(\.recorded)
            Tiles(one: type.isAccessibilitySize) {
                tile("Activity", "page-activity", day.recorded ? day.sessionHours : nil, "session-h", Month.median(recorded.map(\.sessionHours)), Say.hours, gap: Self.none) {
                    more("\(Say.trim(day.peak, 0)) peak sessions"); if let c = day.ctxMedian { more("\(Say.context(c)) context") }
                }
                tile("Output", "page-layers", month.finished(day).map(Double.init), month.finished(day) == 1 ? "card completed" : "cards completed", Month.median(month.days.map { month.finished($0).map(Double.init) }), { Say.trim($0, 1) },
                     gap: "Cards completed weren’t recorded then." + (month.cardsSince.map { " The first is on \(LocalDay.short($0))." } ?? "")) {
                    if cards.isEmpty { more("No cards finished") } else { mix(cards, height: 9) }
                }
            }
            Tiles(one: type.isAccessibilitySize) {
                tile("Spend", "page-coins", day.recorded ? day.priced : nil, "priced cost", Month.median(recorded.map(\.priced)), Say.money, gap: Self.none) {
                    more("PM \(Say.money(day.pmCost))")
                    if let words = day.perHourWords { Text(words).font(.inter(12, day.flagged ? .semibold : .regular)).foregroundStyle(day.flagged ? Color.red : .ink) }
                    if let words = day.unpricedWords { Note(words, faint: true) }
                }
                tile("Landing", "page-git-merge", landing.flatMap { $0.recorded ? $0.minutes : nil }, "done to main", Month.median((landed.value?.days ?? []).map { $0.recorded ? $0.minutes : nil }), Say.minutes, gap: gap) {
                    more("\(landed.value?.title ?? "") · \(landing?.landed ?? 0) landed" + (landing?.rounds.map { " · " + Say.rounds($0) } ?? ""))
                    if let go = landing?.split?.doneToGo, let main = landing?.split?.goToMain {
                        mix([Band(name: "Done to go", value: go, color: ChartColor.accent, said: Say.minutes(go)), Band(name: "Go to main", value: main, color: ChartColor.second, said: Say.minutes(main))], height: 9)
                        Note("Separate stage medians", faint: true)
                    }
                }
            }
            Button { withAnimation(.snappy(duration: 0.25)) { notes.toggle() } } label: {
                HStack(spacing: 6) { Text("Day notes").font(.inter(14, .medium)); Icon("chevron-down", 14).rotationEffect(.degrees(notes ? 180 : 0)) }.foregroundStyle(Color.link).frame(minHeight: 44).contentShape(.rect)
            }
            .buttonStyle(.plain).padding(.vertical, -8).accessibilityValue(notes ? "Open" : "Closed")
            if notes { VStack(alignment: .leading, spacing: 12) { ForEach(said, id: \.0) { name, words in VStack(alignment: .leading, spacing: 2) { Text(name).font(.inter(13, .semibold)).foregroundStyle(Color.ink); Note(words) } } } }
        }
        .monospacedDigit()
    }

    private var models: [Band] { month.used(\.tokens).filter { day.tokens[$0] ?? 0 > 0 }.map { Band(name: $0, value: day.tokens[$0]!, color: ChartColor.model($0), said: Say.tokens(day.tokens[$0]!)) } }
    private var cards: [Band] { projects.enumerated().compactMap { i, p in day.cards?[p].flatMap { $0 > 0 ? Band(name: p, value: Double($0), color: ChartColor.project(i), said: "\($0)") : nil } } }
    private var gap: String { switch landed { case .reading: "Reading done to main…"; case .failed: "Done to main couldn’t be read"; case .value(let v): "\(v.title): \(landing?.words ?? "done to main not recorded")" } }
    private var said: [(String, String)] {
        var all: [(String, String)] = []
        let activity = [day.recorded ? nil : Self.none, day.ctxMedian.map { Say.context($0) + " context" }, day.noProjectWords].compactMap { $0 }
        all.append(("Activity", activity.isEmpty ? "\(Say.trim(day.peak, 0)) peak · \(Say.hours(day.sessionHours)) session-h" : activity.joined(separator: " · ")))
        let costs = month.cardCosts(day)
        if !costs.isEmpty { all.append(("Member cost", costs)) }
        all.append(("Pricing", (day.unpricedWords.map { $0 + ". " } ?? "") + "Hourly cost uses priced hours only" + (month.median.map { " (\(Month.flag($0)))" } ?? "") + "."))
        if landed != .reading { all.append(("Landing", gap + "." + (landing?.split?.doneToGo == nil ? "" : " The two segments compare separate stage medians. They needn’t add up to the median time to main."))) }
        all.append(("Comparison", "Each chip compares the day with its daily median for \(range). If the window includes today, its figures are partial. Missing observations are left out."))
        return all
    }

    private func step(_ name: String, _ icon: String, _ by: Int) -> some View {
        Button { picked += by } label: { Icon(icon, 18).foregroundStyle(Color.ink).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(StepStyle()).accessibilityLabel(name)
    }
    private struct StepStyle: ButtonStyle {
        @Environment(\.isEnabled) private var on
        func makeBody(configuration: Configuration) -> some View { configuration.label.opacity(!on ? 0.3 : configuration.isPressed ? 0.6 : 1) }
    }
    private func mix(_ bands: [Band], height: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) { Mix(bands: bands, height: height); Legend(items: bands.map { .init(name: $0.name, color: $0.color, value: $0.said) }) }
    }
    private func more(_ words: String) -> some View { Text(words).font(.inter(12)).foregroundStyle(Color.ink) }
    private func tile<More: View>(_ name: String, _ icon: String, _ value: Double?, _ unit: String, _ median: Double?, _ format: (Double) -> String, gap: String, @ViewBuilder more: () -> More) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Icon(icon, 15).foregroundStyle(ChartColor.accent)
                Text(name).font(.inter(13, .semibold)).foregroundStyle(Color.ink)
                Spacer(minLength: 0)
                if let chip = Month.compare(value, median) { Pill(text: chip, color: chip == "At median" ? .faint : .info) }
            }
            if let value {
                Text(format(value)).font(.inter(24, .semibold)).foregroundStyle(Color.ink).padding(.top, 4)
                Note(unit + (median.map { " · median \(format($0))" } ?? ""), faint: true)
                Color.line.frame(height: 1).padding(.vertical, 6)
                VStack(alignment: .leading, spacing: 6) { more() }.fixedSize(horizontal: false, vertical: true)
            } else { Text("–").font(.inter(24, .semibold)).foregroundStyle(Color.faint).padding(.top, 4); Note(gap) }
            Spacer(minLength: 0)
        }
        .padding(12).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .accessibilityElement(children: .combine)
    }
}

/// Two tiles of one height side by side, or one above the other.
private struct Tiles<Content: View>: View {
    let one: Bool
    @ViewBuilder var content: Content
    var body: some View { if one { VStack(spacing: 10) { content } } else { HStack(alignment: .top, spacing: 10) { content }.fixedSize(horizontal: false, vertical: true) } }
}
