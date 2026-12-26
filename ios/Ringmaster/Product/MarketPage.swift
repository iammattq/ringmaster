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
                    if reports.isEmpty { said("No reports yet. Other projects’ PMs file them with ringmaster feedback.") }
                    if !market.held.isEmpty { section("Held", "Nobody but you can read these.", market.held.map { [$0] }) }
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
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(name).font(.inter(16, .medium)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                Text(note).font(.inter(13)).monospacedDigit().foregroundStyle(Color.muted)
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
    private func act(_ id: String, _ act: String, _ text: String?) async -> String? {
        do { try await board.press(.report(id, act: act, text: text)); await take(); return nil } catch { return "That didn’t go: \(Desk.why(error))" }
    }
}

/// The reports in the web's groups (board/src/InMarket.tsx): held first, then by release, the same thing from others as one.
struct Market {
    struct Release { var name: String; var clusters: [[FeedbackReport]]; var count: Int { clusters.reduce(0) { $0 + $1.count } } }
    let held: [FeedbackReport]
    let releases: [Release]
    static let noRelease = "No release named"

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
    var stateLine: String {
        decide.map { "\($0) waits for your answer" } ?? ["sorting": "Being sorted", "held": "Held", "new": "New", "dropped": "Dropped", "not-a-bug": "Not a bug", "discovery": "In Discovery"][status] ?? status.capitalized
    }
    var title: String { sorted?.summary ?? (status == "held" ? "Held report" : status == "sorting" ? "Its summary is being written" : "No summary") }
    var area: String { (sorted?.area ?? "").replacing("-", with: " ") }
    var badge: Badge.Kind { status == "held" ? .held : status == "sorting" ? .sorting : kind == "request" ? .request : .bug }

    /// What can be done with one, in the web's order and words.
    static let acts: [(act: String, name: String, does: String)] = [
        ("card", "Queue as a card", "You get a decide: make it a card, or leave it."),
        ("words", "In my words", "You write the summary. The report counts as new, with your words in place of theirs."),
        ("release", "Release", "It is sorted like any other report. It is held again if its summary fails the checks."),
        ("discovery", "Send to Discovery", "It is marked for Discovery and settled here."),
        ("not-a-bug", "Not a bug", "It is settled: this works as it should."),
        ("drop", "Drop", "It is settled and nothing more is done with it."),
    ]
    static let fields: [(key: String, name: String)] = [("text", "What they said"), ("cmd", "Command"), ("error", "Error"), ("cause", "Their guess at the cause"), ("ask", "What they ask for"), ("repro", "Steps")]
}

struct MarketRow: View {
    let reports: [FeedbackReport]
    var body: some View {
        let r = reports[0], n = reports.count, froms = unique(reports.map(\.project)).joined(separator: ", "), states = unique(reports.map(\.stateLine)).joined(separator: " · ")
        HStack(alignment: .top, spacing: 14) {
            VStack(spacing: 2) {
                Text("\(n)").font(.inter(17, .medium)).monospacedDigit().foregroundStyle(Color.ink)
                Text(n == 1 ? "report" : "reports").font(.inter(12)).foregroundStyle(Color.faint)
            }
            .frame(minWidth: 46)
            VStack(alignment: .leading, spacing: 5) {
                Text(r.title).font(.inter(15, .medium)).foregroundStyle(Color.ink).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                Text([r.area, froms, n == 1 ? r.id : ""].filter { !$0.isEmpty }.joined(separator: " · ") + (states == "Held" ? "" : "   " + states)).font(.inter(12)).foregroundStyle(Color.muted).multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
            Badge(kind: r.badge)
        }
        .padding(13).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
        .opacity(reports.contains { $0.isNew || $0.isHeld } ? 1 : 0.65).contentShape(.rect).accessibilityElement(children: .combine)
    }
    private func unique(_ all: [String]) -> [String] { var seen: Set<String> = []; return all.filter { seen.insert($0).inserted } }
}

/// One report: what the board checked, what can be done with it, and the reporter's own words when they are asked for.
struct ReportPage: View {
    @Environment(Board.self) private var board
    @Environment(Session.self) private var session
    let report: FeedbackReport
    @Binding var words: String
    let others: [FeedbackReport]
    let back: () -> Void
    let go: (String) -> Void
    /// Gives back what went wrong, or nothing.
    let act: (String, String, String?) async -> String?
    @State private var quote: FeedbackQuote?
    @State private var reading = false
    @State private var unread = false
    @State private var writing = false
    @State private var busy = false
    @State private var error: String?
    @FocusState private var typing: Bool
    @State private var held = false
    static let mostWords = 300

    var body: some View {
        let r = report, can = FeedbackReport.acts.filter { r.actions.contains($0.act) }, nav = session.nav
        ScrollViewReader { at in ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Button(action: back) { HStack(spacing: 6) { Icon("chevron-left", 18); Text("In-market").font(.inter(15, .medium)) }.foregroundStyle(Color.ink).frame(minHeight: 44).contentShape(.rect) }.buttonStyle(.plain).padding(.bottom, -14)
                VStack(alignment: .leading, spacing: 9) {
                    HStack(spacing: 10) { Badge(kind: r.badge); Text([r.id, r.area, r.release ?? "no release named"].filter { !$0.isEmpty }.joined(separator: " · ")).font(.inter(13)).foregroundStyle(Color.muted) }
                    Text(r.title).font(.inter(20, .medium)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                    Text("From \(r.project), \(When.date(r.at)?.formatted(.dateTime.month(.abbreviated).day()) ?? "").\(r.sorted.map { $0.by == "designer" ? " The summary is yours." : " The summary is the sorter’s, not their words." } ?? "")\(r.isHeld ? "" : " \(r.stateLine).")").font(.inter(13)).foregroundStyle(Color.muted).lineSpacing(3)
                    if others.count > 1 {
                        ScrollView(.horizontal) {
                            HStack(spacing: 6) { ForEach(others) { o in
                                Button(o.id) { go(o.id) }.font(.inter(13, .medium)).foregroundStyle(o.id == r.id ? Color.onMain : .ink).buttonStyle(.plain).padding(.horizontal, 12).frame(minHeight: 34).background(o.id == r.id ? Color.main : .component, in: .rect(cornerRadius: 7)).contentShape(.rect.inset(by: -5)).accessibilityAddTraits(o.id == r.id ? .isSelected : [])
                            } }.padding(.vertical, 5)
                        }
                        .scrollIndicators(.hidden).accessibilityLabel("The same report from others")
                    }
                }
                if r.status == "held" { part("Why it is held") {
                    if let held = r.held, !held.isEmpty { ForEach(Array(held.enumerated()), id: \.offset) { _, h in text("It has \(h.words)\(FeedbackReport.fields.first { $0.key == h.field }.map { " (in “\($0.name)”)" } ?? "").") } }
                    else { text("The reasons show once this page is connected.", .muted) }
                } }
                if let ask = r.sorted?.ask, !ask.isEmpty { part("Asks for") { text(ask) } }
                if let cause = r.sorted?.causeGuess, !cause.isEmpty { part("Likely cause (a guess)") { text(cause) } }
                if let failed = r.failed { part("Sorting") { text(failed) } }
                if !r.evidence.isEmpty || r.unchecked > 0 { part("Evidence, each checked by the board") {
                    ForEach(Array(r.evidence.enumerated()), id: \.offset) { _, e in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Icon("check", 13).foregroundStyle(Color.good)
                            Text("\(Text(e.kind).foregroundStyle(Color.muted))  \(Text(e.value).font(.system(size: 13, design: .monospaced)))  \(Text(e.where_ ?? "").foregroundStyle(Color.muted))").font(.inter(14)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if r.unchecked > 0 { text("\(r.unchecked) more \(r.unchecked == 1 ? "thing it names wasn’t" : "things it names weren’t") found.", .muted) }
                } }
                if r.status == "held", !can.isEmpty { part("What each button does") { ForEach(can, id: \.act) { a in Text("\(Text(a.name).font(.inter(14, .medium)))  \(Text(a.does).foregroundStyle(Color.muted))").font(.inter(14)).foregroundStyle(Color.ink).lineSpacing(3).fixedSize(horizontal: false, vertical: true) } } }
                if let error { text(error, .red) }
                if writing { mine.id("mine").onGeometryChange(for: CGFloat.self) { $0.size.height } action: { was, now in if now > was { keepUp(at) } } } else if !can.isEmpty { VStack(spacing: 10) { ForEach(Array(can.enumerated()), id: \.element.act) { i, a in
                    Button(a.name + (a.act == "words" ? "…" : "")) { if a.act == "words" { error = nil; writing = true; typing = true } else { press(a.act, nil) } }.buttonStyle(BrandButton(kind: i == 0 ? .main : .outline, wide: true)).disabled(busy)
                } } }
                theirs
            }
            .padding(.horizontal, 16).padding(.top, 2).frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentMargins(.bottom, typing ? 16 : 76, for: .scrollContent).scrollDismissesKeyboard(.interactively)
        // the keyboard brings the box into view, but not Save and Cancel under it; nor does the box as it grows
        .onScrollGeometryChange(for: CGFloat.self) { $0.contentInsets.bottom } action: { was, now in if now > was { keepUp(at) } }
        }
        .onChange(of: typing) { nav.typing = typing; held = typing }
        .onChange(of: nav.covered || nav.page != .market) { typing = false }
        .onDisappear { if held { nav.typing = false } } // `typing` may be back to false by now, unheard
    }

    private func keepUp(_ at: ScrollViewProxy) { if typing { withAnimation(.snappy(duration: 0.25)) { at.scrollTo("mine", anchor: .bottom) } } }
    private var mine: some View {
        let n = words.trimmingCharacters(in: .whitespacesAndNewlines).count
        return part("The report, in your words") {
            TextField("", text: $words, axis: .vertical).font(.inter(16)).foregroundStyle(Color.ink).lineLimit(4...8).focused($typing).padding(12).background(Color.card, in: .rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(typing ? Color.ink : .lineStrong) }.accessibilityLabel("The report, in your words")
            Text("Agents read this. No links, paths, commands or card IDs. \(n) of \(Self.mostWords).").font(.inter(13)).monospacedDigit().foregroundStyle(n > Self.mostWords ? Color.red : .muted)
            HStack(spacing: 10) {
                Button("Save my words") { press("words", words.trimmingCharacters(in: .whitespacesAndNewlines)) }.buttonStyle(BrandButton()).disabled(busy || n == 0 || n > Self.mostWords).opacity(n == 0 || n > Self.mostWords ? 0.45 : 1)
                Button("Cancel") { writing = false; error = nil }.buttonStyle(BrandButton(kind: .quiet)).disabled(busy)
            }
        }
    }
    /// Another agent's text, so it is plain: no links, no marks, and gone when the report closes.
    private var theirs: some View {
        part("Their words") {
            if let quote {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Quote · from \(quote.from), unchecked").font(.inter(13)).foregroundStyle(Color.muted)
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
    private func show() {
        reading = true; unread = false
        Task { do { guard let source = board.answers else { throw BoardError.notRunning }; quote = try await source.quote(report.id, project: board.project) } catch { unread = true }; reading = false }
    }
    private func press(_ how: String, _ text: String?) {
        busy = true; error = nil; typing = false
        Task { error = await act(report.id, how, text); if error == nil { writing = false; words = "" }; busy = false }
    }
    private func part<C: View>(_ name: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) { Text(name).font(.inter(13, .medium)).foregroundStyle(Color.muted).accessibilityAddTraits(.isHeader); content() }
    }
    private func text(_ s: String, _ color: Color = .ink) -> some View { Text(verbatim: s).font(.inter(15)).foregroundStyle(color).lineSpacing(3).fixedSize(horizontal: false, vertical: true) }
}
