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
    enum Sheet: String, Identifiable { case projects, usage, foryou; var id: String { rawValue } }
    var tab = AppTab(rawValue: Launch.text("tab").capitalized) ?? .product
    private(set) var page: Page = ["build": .build, "market": .market][Launch.text("page")] ?? .ideas
    var menu = Launch.on("menu")
    var sheet = Sheet(rawValue: Launch.text("sheet"))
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
    func new() { menu = false; tab = .product; turn(to: .ideas); idea = nil; panel = .chat; asked = true }
    func open(idea: String) { menu = false; sheet = nil; tab = .product; self.idea = idea; withAnimation(.snappy(duration: 0.3)) { panel = .chat }; turn(to: .ideas) }
    func show(item: String) { self.item = item; sheet = .foryou }
    func home() { menu = false; sheet = nil; tab = .product; page = .ideas; idea = nil; panel = .chat }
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
