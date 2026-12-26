import SwiftUI

enum AppTab: String, CaseIterable, Identifiable {
    case product = "Product", knowledge = "Knowledge", metrics = "Metrics", settings = "Settings"
    var id: String { rawValue }
    var icon: String { switch self { case .product: "package"; case .knowledge: "book-open"; case .metrics: "chart-column"; case .settings: "settings" } }
}

enum Page: String, CaseIterable, Identifiable {
    case ideas = "Ideas", build = "Build", market = "In-market"
    var id: String { rawValue }
}

/// What is on screen, in one place, so that a launch argument or a recording can set any of it.
@Observable @MainActor
final class Nav {
    enum Sheet: Identifiable, Equatable {
        case projects, usage, foryou, notices, card(String), station(String)
        var id: String {
            switch self { case .projects: "projects"; case .usage: "usage"; case .foryou: "foryou"; case .notices: "notices"; case .card(let id): "card:\(id)"; case .station(let name): "station:\(name)" }
        }
        /// As a launch argument says it: "usage", "card:T42", "station:PR-checks".
        init?(_ text: String) {
            let parts = text.split(separator: ":", maxSplits: 1).map(String.init)
            switch (parts.first, parts.count > 1 ? parts[1] : nil) {
            case ("projects", nil): self = .projects
            case ("usage", nil): self = .usage
            case ("foryou", nil): self = .foryou
            case ("notices", nil): self = .notices
            case let ("card", id?): self = .card(id)
            case let ("station", name?): self = .station(name.replacing("-", with: " "))
            default: return nil
            }
        }
    }
    var tab = AppTab(rawValue: Launch.text("tab").capitalized) ?? .product
    private(set) var page: Page = ["build": .build, "market": .market][Launch.text("page")] ?? .ideas
    var menu = Launch.on("menu")
    var sheet = Sheet(Launch.text("sheet"))
    /// For you is fanned out over the page. A card opened from it is a sheet on top, and closing that shows the cards again.
    var stack = Launch.on("stack")
    /// Where the For you button is on screen: the cards come out of it.
    var button: CGRect?
    /// The box on Ideas has the keyboard: the tab bar makes room for it.
    var typing = false
    /// New was pressed: the box takes the keyboard as soon as it is there, and puts this back.
    var asked = Launch.on("ask")
    /// Ideas (T1004): what is being written and sent, which panel is on screen, the idea whose chat is open (none: a new
    /// one), and the card For you opens on.
    enum Panel: String { case list, chat }
    let desk = Desk()
    var panel = Panel(rawValue: Launch.text("panel")) ?? .chat
    var idea: String? = Launch.text("idea").isEmpty ? nil : Launch.text("idea")
    var item: String? = Launch.text("item").isEmpty ? nil : Launch.text("item")

    /// Tapping the switch is the only way between Ideas, Build and In-market: a swipe on the map belongs to the map.
    func turn(to page: Page) { withAnimation(.snappy(duration: 0.25)) { self.page = page } }
    func new() { menu = false; stack = false; tab = .product; turn(to: .ideas); idea = nil; panel = .chat; asked = true }
    func open(idea: String) { menu = false; sheet = nil; stack = false; tab = .product; self.idea = idea; withAnimation(.snappy(duration: 0.3)) { panel = .chat }; turn(to: .ideas) }
    func show(item: String) { self.item = item; sheet = .foryou }
    /// A tapped notification's item, by the board's number for it: what waits in For you, or the card it is about, or the
    /// one that the member it names has. An answer goes by the number of the message it is to, so its thread is looked for:
    /// the one in For you, or the idea's own chat. Anything else is answered already, and For you says what is left.
    func show(_ id: String, in s: BoardState, now: Date) {
        menu = false
        if let item = s.forYou.first(where: { $0.code == id || $0.answers.contains(id) }) { return show(item: item.id) }
        if let thread = s.questions?.first(where: { $0.id == id || $0.thread?.contains { $0.id == id } == true }) {
            if let item = s.forYou.first(where: { $0.code == thread.id }) { return show(item: item.id) }
            return open(idea: thread.id)
        }
        let card = s.progress?.members?[id]?.first ?? id
        if CardInfo(card, in: s, now: now) != nil { openCard(card) } else { sheet = .foryou }
    }
    /// A tap on a card, or on a station of the map.
    func openCard(_ id: String) { sheet = .card(id) }
    func openStation(_ name: String) { sheet = .station(name) }
    func home() { menu = false; sheet = nil; stack = false; tab = .product; page = .ideas; idea = nil; panel = .chat }
}

/// Shows one of several screens and keeps the ones already seen, so each is as it was left (a scroll, a half-typed word).
struct Kept<Value: Hashable, Content: View>: View {
    let all: [Value]
    let selected: Value
    @ViewBuilder let content: (Value) -> Content
    @State private var seen: Set<Value> = []
    var body: some View {
        ZStack {
            ForEach(all.filter { $0 == selected || seen.contains($0) }, id: \.self) { value in
                content(value).opacity(value == selected ? 1 : 0).allowsHitTesting(value == selected).accessibilityHidden(value != selected)
            }
        }
        .onChange(of: selected, initial: true) { seen.insert(selected) }
    }
}
