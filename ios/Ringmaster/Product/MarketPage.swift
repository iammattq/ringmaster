import SwiftUI

/// What came back from released versions: the reports other projects' PMs filed, by release, and what to do with each.
struct MarketPage: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    @State private var reports: [FeedbackReport]?
    @State private var failed = false

    /// Read again whenever the board changes, but only while this page is open.
    private struct Asked: Equatable { var project: String; var at: String?; var there: Bool }
    @State private var reading: Task<Void, Never>?
    @State private var again = false
    /// The reads by number: one that comes back after a later one says nothing.
    @State private var asked = 0
    @State private var read = 0
    /// The words being written for each report, kept while another is open.
    @State private var words: [String: String] = [:]

    var body: some View {
        let nav = session.nav, shown = nav.report.flatMap { id in reports?.first { $0.id == id } }
        ZStack {
            list.opacity(shown == nil ? 1 : 0).allowsHitTesting(shown == nil).accessibilityHidden(shown != nil)
            if let shown, let reports {
                ReportPage(report: shown, words: Binding { words[shown.id] ?? "" } set: { words[shown.id] = $0 }, others: Market(reports).same(as: shown), back: { nav.report = nil }, go: { nav.report = $0 }, act: act).id(shown.id).background(Color.canvas).transition(.move(edge: .trailing))
            }
        }
        .animation(.snappy(duration: 0.25), value: shown == nil)
        .background(Color.canvas)
        .onChange(of: board.project) { reports = nil; session.nav.report = nil; failed = false; words = [:] }
        .onChange(of: Asked(project: board.project, at: board.state?.at, there: session.nav.page == .market), initial: true) { if session.nav.page == .market { refresh() } }
    }

    private var list: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 26) {
                if let state = board.state, state.feedback == nil { said("Nothing comes back to this project: reports are kept with Ringmaster’s own.") }
                else if let reports {
                    let market = Market(reports)
                    if reports.isEmpty { said("No reports yet. Your projects’ PMs send bugs and wishes about Ringmaster here.") } else { said("Bugs and wishes about Ringmaster from your projects’ PMs.") }
                    if !market.held.isEmpty { section("Needs you first", "Your workers can’t see these until you say what should change.", market.held.map { [$0] }) }
                    ForEach(market.releases, id: \.name) { r in section(r.name, "\(r.count) \(r.count == 1 ? "report" : "reports")", r.clusters) }
                } else if failed {
                    said("The reports couldn’t be read.")
                    Button("Try again") { refresh() }.buttonStyle(BrandButton())
                } else { HStack(spacing: 10) { StatusRing(state: .working); said("Reading the reports…") } }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentMargins(.bottom, 76, for: .scrollContent)
    }
    private func said(_ s: String) -> some View { Text(s).font(.inter(15)).foregroundStyle(Color.muted) }
    private func section(_ name: String, _ note: String, _ clusters: [[FeedbackReport]]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(name).font(.inter(16, .medium)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                Text(note).font(.inter(13)).monospacedDigit().foregroundStyle(Color.muted).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(clusters, id: \.first?.id) { c in Button { session.nav.report = c[0].id } label: { MarketRow(reports: c) }.buttonStyle(.plain) }
        }
    }

    /// One read at a time: a change that comes during one is read after it, so a busy board never keeps the page waiting.
    private func refresh() {
        again = true
        guard reading == nil else { return }
        reading = Task { while again { again = false; await take() }; reading = nil }
    }
    private func take() async {
        guard board.state?.feedback != nil, let source = board.answers else { return }
        let project = board.project
        asked += 1
        let mine = asked, got = try? await source.reports(project: project)
        guard project == board.project, mine > read else { return }
        read = mine; failed = got == nil
        if let got { reports = got }
    }
    /// Does one, then reads the reports once more: what it did shows on the page that is open.
    private func act(_ id: String, _ act: String, _ text: String?, _ shown: String?) async -> String? {
        do { try await board.press(.report(id, act: act, text: text, shown: shown)); await take(); return nil } catch { return "That didn’t go: \(Desk.why(error))" }
    }
}

/// The reports in the web's groups (board/src/InMarket.tsx): held first, then by release, the same thing from others as one.
struct Market {
    struct Release { var name: String; var clusters: [[FeedbackReport]]; var count: Int { clusters.reduce(0) { $0 + $1.count } } }
    let held: [FeedbackReport]
    let releases: [Release]
    static let noRelease = "No version named"

    init(_ all: [FeedbackReport]) {
        held = all.filter(\.isHeld).sorted { $0.number > $1.number }
        var by: [String: [String: [FeedbackReport]]] = [:]
        for r in all where !r.isHeld { by[r.release ?? "", default: [:]][r.cluster, default: []].append(r) }
        releases = by.map { name, clusters in
            let sorted = clusters.values.map { $0.sorted { a, b in a.isNew != b.isNew ? a.isNew : a.number > b.number } }
            return Release(name: name.isEmpty ? Self.noRelease : name, clusters: sorted.sorted { a, b in
                a[0].isNew != b[0].isNew ? a[0].isNew : a.count != b.count ? a.count > b.count : a.map(\.number).max()! > b.map(\.number).max()!
            })
        }
        .sorted { a, b in a.name == Self.noRelease ? false : b.name == Self.noRelease ? true : a.name.compare(b.name, options: .numeric) == .orderedDescending }
    }
    func same(as r: FeedbackReport) -> [FeedbackReport] { releases.lazy.flatMap(\.clusters).first { $0.contains { $0.id == r.id } } ?? [r] }
}

extension FeedbackReport {
    var isNew: Bool { status == "new" }
    var isHeld: Bool { status == "held" || status == "sorting" }
    var number: Int { Int(id.dropFirst(2)) ?? 0 }
    var cluster: String { sorted?.clusterKey.flatMap { $0.isEmpty ? nil : $0 } ?? id }
    /// Its first line: who wants what. A board from before v0.83.0 doesn't say it.
    var first: String { who ?? "\(project)’s PM \(kind == "request" ? "asked for a change to" : "reported a problem with") Ringmaster" }
    /// Its row's words: the summary, or that first line. The page is about Ringmaster.
    var title: String { sorted?.summary ?? first.replacing(/\ (to|with) Ringmaster$/, with: "") }
    /// What became of it, on its row: nothing for one that still waits, since its section says so.
    var stateLine: String {
        if decide != nil { return "A question about it waits in For you" }
        if let card { return "Task \(card)" }
        return ["sorting": "Its summary is being written", "new": "New", "dropped": "Dismissed", "not-a-bug": "Not a bug", "discovery": "Saved as an idea", "carded": "A task now"][status] ?? ""
    }
    var area: String { (sorted?.area ?? "").replacing("-", with: " ") }
    /// What tells two apart that have no summary yet, as on their items.
    var dayTime: String { When.date(at)?.formatted(.dateTime.month(.abbreviated).day().hour().minute()) ?? "" }
    var day: String { When.date(at)?.formatted(.dateTime.month(.abbreviated).day()) ?? "" }

    /// What is behind More, in the web's order and words (board/src/InMarket.tsx).
    struct Act: Equatable { var act: String; var name: String; var does: String }
    var more: [Act] {
        // a rule kept its words from being sent to the summary writer: this press sends them, so it says that
        let ruled = held?.contains { $0.rule != "sorter" && $0.rule != "unsorted" } == true
        return [
            ruled ? Act(act: "release", name: "Write its summary anyway", does: "Sends its words, with what was found in them, to the summary writer.")
                : Act(act: "release", name: "Try the summary again", does: "Its short summary is written again. Your workers can see it if that works."),
            Act(act: "discovery", name: "Save as an idea", does: "Starts an idea from the summary, to talk through first."),
            Act(act: "not-a-bug", name: "Not a bug", does: "It works as it should. Puts it away."),
        ].filter { actions.contains($0.act) }
    }
    static let fields: [(key: String, name: String)] = [("text", "What they said"), ("cmd", "Command"), ("error", "Error"), ("cause", "Their guess at the cause"), ("ask", "What they ask for"), ("repro", "Steps")]
}

/// Whether something is broken or wished for, said as anyone would.
private struct KindTag: View {
    let kind: String
    var body: some View {
        let change = kind == "request"
        Text(change ? "Change" : "Problem").font(.inter(12, .medium)).foregroundStyle(change ? Color.info : .red).padding(.horizontal, 11).padding(.vertical, 4)
            .background(change ? Color.pair(0xB9EFFF, 0x000815) : .pair(0xFFD6D1, 0x170000), in: .capsule).fixedSize()
    }
}

struct MarketRow: View {
    let reports: [FeedbackReport]
    var body: some View {
        let r = reports[0], n = reports.count, froms = unique(reports.map(\.project)).joined(separator: ", ")
        let facts = [n > 1 ? "\(n) reports" : "", r.sorted == nil ? "" : "From \(froms)", n == 1 ? (r.sorted == nil ? r.dayTime : r.day) : ""] + unique(reports.map(\.stateLine))
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                Text(r.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Text(facts.filter { !$0.isEmpty }.joined(separator: " · ")).font(.inter(12)).monospacedDigit().foregroundStyle(Color.muted).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
            KindTag(kind: r.kind)
        }
        .padding(13).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .opacity(reports.contains { $0.isNew || $0.isHeld } ? 1 : 0.65).contentShape(.rect).accessibilityElement(children: .combine)
    }
    private func unique(_ all: [String]) -> [String] { var seen: Set<String> = []; return all.filter { seen.insert($0).inserted } }
}

/// One report: who wants what, what they said, and the two things to do with it. The rest is behind More and Details.
struct ReportPage: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    let report: FeedbackReport
    @Binding var words: String
    let others: [FeedbackReport]
    let back: () -> Void
    let go: (String) -> Void
    /// What to do, the designer's words, and the summary they were shown. Gives back what went wrong, or nothing.
    let act: (String, String, String?, String?) async -> String?
    @State private var quote: FeedbackQuote?
    @State private var reading = false
    @State private var unread = false
    @State private var busy = false
    @State private var error: String?
    @State private var details = false
    @FocusState private var typing: Bool
    @State private var held = false
    static let mostWords = 300

    /// With no summary to read, what they said is the page: it comes by itself.
    private var asks: Bool { report.sorted == nil && !report.actions.isEmpty }

    var body: some View {
        let r = report, nav = session.nav
        ScrollViewReader { at in ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Button(action: back) { HStack(spacing: 6) { Icon("chevron-left", 18); Text("In-market").font(.inter(15, .medium)) }.foregroundStyle(Color.ink).frame(minHeight: 44).contentShape(.rect) }.buttonStyle(.plain).padding(.bottom, -14)
                VStack(alignment: .leading, spacing: 9) {
                    Text(r.first).font(.inter(20, .medium)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    if let s = r.sorted { text(s.summary) }
                    if let says = r.says, !says.isEmpty { text(says, .muted) }
                    if others.count > 1 { mates }
                }
                theirs
                if let error { text(error, .red) }
                if !r.actions.isEmpty { choices.id("mine").onGeometryChange(for: CGFloat.self) { $0.size.height } action: { was, now in if now > was { keepUp(at) } } }
                facts.id("end")
            }
            .padding(.horizontal, 16).padding(.top, 2).frame(maxWidth: .infinity, alignment: .leading)
        }
        .task { if Launch.text("scroll") == "end" { try? await Task.sleep(for: .seconds(1)); at.scrollTo("end", anchor: .bottom) } }
        .contentMargins(.bottom, typing ? 16 : 76, for: .scrollContent).scrollDismissesKeyboard(.interactively)
        // the keyboard brings the box into view, but not the buttons under it; nor does the box as it grows
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentInsets.bottom } action: { was, now in if now > was { keepUp(at) } }
        }
        .onChange(of: typing) { nav.typing = typing; held = typing }
        .onChange(of: nav.covered || nav.page != .market) { typing = false }
        .onChange(of: asks, initial: true) { if asks, quote == nil, !reading { show() } }
        .onChange(of: r.says) { if let says = r.says, !says.isEmpty { AccessibilityNotification.Announcement(says).post() } }
        .onDisappear { if held { nav.typing = false } } // `typing` may be back to false by now, unheard
    }

    private func keepUp(_ at: ScrollViewProxy) { if typing { withAnimation(.snappy(duration: 0.25)) { at.scrollTo("mine", anchor: .bottom) } } }

    /// The same thing from others, to go between.
    private var mates: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(others.count) reports of this").font(.inter(13)).foregroundStyle(Color.muted)
            ScrollView(.horizontal) {
                HStack(spacing: 6) { ForEach(Array(others.enumerated()), id: \.element.id) { i, o in
                    Button("\(i + 1)") { go(o.id) }.font(.inter(13, .medium)).foregroundStyle(o.id == report.id ? Color.onMain : .ink).buttonStyle(.plain).frame(minWidth: 38, minHeight: 34).background(o.id == report.id ? Color.main : .component, in: .rect(cornerRadius: 7)).contentShape(.rect.inset(by: -5))
                        .accessibilityLabel("Report \(i + 1) of \(others.count), from \(o.project)").accessibilityAddTraits(o.id == report.id ? .isSelected : [])
                } }.padding(.vertical, 5)
            }
            .scrollIndicators(.hidden).accessibilityLabel("The same thing from others")
        }
    }

    /// Make it a task and Dismiss, and the rest behind More. With a summary the task is that summary; without one it is the
    /// designer's own sentence, since the report's words are kept from their workers. A summary that comes in while they write
    /// changes nothing: their sentence stays, and is what goes. The box stays
    /// too while they are in it, so one emptied to start over isn't taken away.
    private var choices: some View {
        let mine = words.trimmingCharacters(in: .whitespacesAndNewlines), n = mine.count, summary = words.isEmpty && !typing ? report.sorted?.summary : nil, off = summary == nil && (n == 0 || n > Self.mostWords), more = report.more
        func can(_ act: String) -> Bool { report.actions.contains(act) }
        return VStack(alignment: .leading, spacing: 12) {
            if summary == nil, can("task") {
                part("What should change? In your words") {
                    TextField("", text: $words, axis: .vertical).font(.inter(16)).foregroundStyle(Color.ink).lineLimit(3...8).focused($typing).padding(12).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(typing ? Color.ink : .lineStrong) }.disabled(busy).accessibilityLabel("What should change? In your words")
                    Text("Your workers read this. Leave out links, file names, commands and card numbers.\(n > Self.mostWords - 60 ? " \(n) of \(Self.mostWords) characters." : "")").font(.inter(13)).monospacedDigit().foregroundStyle(n > Self.mostWords ? Color.red : .muted).fixedSize(horizontal: false, vertical: true)
                }
            }
            Wrapping() {
                if can("task") { Button(Run.task) { press("task", summary == nil ? mine : nil, summary) }.buttonStyle(BrandButton()).disabled(busy || off).compositingGroup().opacity(off ? 0.5 : 1) } // as one: faded apart, its words fade twice
                if can("drop") { Button("Dismiss") { press("drop") }.buttonStyle(BrandButton(kind: .outline)).disabled(busy) }
                if !more.isEmpty {
                    Menu { ForEach(more, id: \.act) { a in Button { press(a.act) } label: { Text(a.name); Text(a.does) } } } label: { HStack(spacing: 6) { Text("More"); Icon("chevron-down", 16) } }
                        .menuStyle(.button).menuOrder(.fixed).buttonStyle(BrandButton(kind: .quiet)).disabled(busy).accessibilityLabel("More")
                }
            }
        }
    }

    /// Another agent's text, so it is plain: no links, no marks, and gone when the report closes.
    private var theirs: some View {
        part("Their words") {
            if let quote {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Quote · from \(quote.from). Only you can see this.").font(.inter(13)).foregroundStyle(Color.muted)
                    ForEach(FeedbackReport.fields.filter { quote.words[$0.key]?.isEmpty == false }, id: \.key) { f in
                        VStack(alignment: .leading, spacing: 3) { Text(f.name).font(.inter(12)).foregroundStyle(Color.faint); Text(verbatim: quote.words[f.key] ?? "").font(.inter(14)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true) }
                    }
                }
                .padding(.leading, 14).overlay(alignment: .leading) { Color.lineStrong.frame(width: 2) }
            } else {
                if unread { text("Their words couldn’t be read. Try again.", .red) }
                Button(reading ? "Reading…" : "Show their words") { show() }.buttonStyle(BrandButton(kind: .outline)).disabled(reading)
            }
        }
    }

    /// What only someone who works on Ringmaster needs, closed: its number, where it came from, what the board looked up.
    private var facts: some View {
        let r = report
        return DisclosureGroup(isExpanded: $details) {
            VStack(alignment: .leading, spacing: 14) {
                fact("Report", "\(r.id), \(r.dayTime)")
                fact("Version", [r.release ?? "not named", r.commit ?? ""].filter { !$0.isEmpty }.joined(separator: " "))
                if !r.area.isEmpty { fact("Area", r.area) }
                if let ask = r.sorted?.ask, !ask.isEmpty { fact("Asks for", ask) }
                if let cause = r.sorted?.causeGuess, !cause.isEmpty { fact("Likely cause (a guess)", cause) }
                ForEach(Array((r.held ?? []).enumerated()), id: \.offset) { _, h in fact("Held for", h.words + (FeedbackReport.fields.first { $0.key == h.field }.map { " (in “\($0.name)”)" } ?? "")) }
                if let failed = r.failed { fact("Summary check", failed) }
                if !r.evidence.isEmpty || r.unchecked > 0 { part("What it names") {
                    ForEach(Array(r.evidence.enumerated()), id: \.offset) { _, e in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Icon("check", 13).foregroundStyle(Color.good).accessibilityLabel("Found")
                            Text("\(Text(e.kind).foregroundStyle(Color.muted))  \(Text(e.value).font(.system(size: 13, design: .monospaced)))  \(Text(e.where_ ?? "").foregroundStyle(Color.muted))").font(.inter(14)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if r.unchecked > 0 { text("\(r.unchecked) more \(r.unchecked == 1 ? "thing it names wasn’t" : "things it names weren’t") found.", .muted) }
                } }
            }
            .padding(.top, 4).frame(maxWidth: .infinity, alignment: .leading)
        } label: { Text("Details").font(.inter(15, .medium)).foregroundStyle(Color.muted).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(.rect) }
            .tint(Color.muted)
    }
    private func fact(_ name: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 3) { Text(name).font(.inter(12)).foregroundStyle(Color.faint); Text(verbatim: value).font(.inter(14)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true) }.accessibilityElement(children: .combine)
    }

    private func show() {
        reading = true; unread = false
        Task { do { guard let source = board.answers else { throw BoardError.notRunning }; quote = try await source.quote(report.id, project: board.project) } catch { unread = true }; reading = false }
    }
    private func press(_ how: String, _ text: String? = nil, _ shown: String? = nil) {
        busy = true; error = nil; typing = false
        Task { error = await act(report.id, how, text, shown); if error == nil { words = "" }; busy = false }
    }
    private func part<C: View>(_ name: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) { Text(name).font(.inter(13, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader); content() }
    }
    private func text(_ s: String, _ color: Color = .ink) -> some View { Text(verbatim: s).font(.inter(15)).foregroundStyle(color).lineSpacing(3).fixedSize(horizontal: false, vertical: true) }
}
