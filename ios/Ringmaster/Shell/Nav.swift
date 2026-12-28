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
        /// A card's sheet, open at its chat (T1077).
        case chat(String)
        var id: String {
            switch self { case .projects: "projects"; case .usage: "usage"; case .foryou: "foryou"; case .notices: "notices"; case .card(let id): "card:\(id)"; case .chat(let id): "chat:\(id)"; case .station(let name): "station:\(name)" }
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
            case let ("chat", id?): self = .chat(id)
            case let ("station", name?): self = .station(name.replacing("-", with: " "))
            default: return nil
            }
        }
    }
    var tab = AppTab(rawValue: Launch.text("tab").capitalized) ?? .product { didSet { cover() } }
    private(set) var page: Page = ["build": .build, "market": .market][Launch.text("page")] ?? .ideas
    var menu = Launch.on("menu") { didSet { cover() } }
    var sheet = Sheet(Launch.text("sheet")) { didSet { cover() } }
    /// For you is fanned out over the page. A card opened from it is a sheet on top, and closing that shows the cards again.
    var stack = Launch.on("stack")
    /// Where the For you button is on screen: the cards come out of it.
    var button: CGRect?
    /// A box on the page has the keyboard, or the search over the ideas does: the tab bar makes room for it.
    var typing = false { didSet { rise(typing && !oldValue) } }
    var searching = false { didSet { rise(searching && !oldValue) } }
    var keyboard: Bool { typing || searching }
    /// iOS's own keyboard is on its way in, or there.
    var shown = false { didSet { rise() } }
    /// The tab bar is away: from when the keyboard sets off, as iOS can take a while to bring it and the bar would leave a
    /// gap, until the box lets go of it.
    private(set) var up = false
    private func rise(_ began: Bool = false) {
        let now = keyboard && (up || shown); if now != up { up = now }
        if began { adding.holds = false } // not while one is only on its way out, as the window opens
    }
    /// The box that has it is on the page itself, not in a chat over it: For you and New leave, or they cover what is written.
    var boxed: Bool { searching || (typing && !over) }
    /// How tall the tab bar is: the list under a chat keeps its room while the keyboard has it away.
    var room: CGFloat = 0
    /// A chat's page is on screen, from the start of its slide in to the end of its slide out: the keyboard is the chat's, and
    /// the list under it makes no room for it.
    var over: Bool { chatPage != nil }
    /// Which one: a new chat can come in before the last has gone, and that one's keyboard isn't its own.
    var chatPage: UUID? { didSet { if chatPage != oldValue { typing = false } } }
    /// New was pressed: the box takes the keyboard as soon as its page has slid in, and puts this back.
    /// Whatever comes over the page before that takes it back.
    var asked = Launch.on("ask")
    /// Ideas (T1004, T1020) is its list. A chat is a page over it, while `chat` says so: that of `idea`, or a new one when
    /// there is none. Closing the page leaves `idea` as it was, so the page still says it on its way out.
    var chat = !Launch.text("idea").isEmpty || Launch.on("ask")
    var idea: String? = ["", "new"].contains(Launch.text("idea")) ? nil : Launch.text("idea")
    /// The line its chat opens at (IdeaThread.Line's id), and nothing once it is there: a search found it, or Read was pressed.
    var line: String? = Launch.text("line").isEmpty ? nil : Launch.text("line")
    /// The report open on In-market.
    var report: String? = Launch.text("report").isEmpty ? nil : Launch.text("report")
    /// What is being written and sent, what a chat's page leaves behind, and the card For you opens on.
    let desk = Desk()
    let talk = IdeaChat.Talk()
    let answers = StudyDesk()
    /// The Drop that is being asked about, from the list or a chat: the confirm is on whichever is on screen.
    let drop = DropAsking()
    /// Why the list is on screen and not what was asked for. Said until something else is opened.
    private(set) var said: String?
    /// The window New opens, except where New is the ideas' own.
    let adding = Adding()
    var item: String? = Launch.text("item").isEmpty ? nil : Launch.text("item")

    /// Tapping the switch is the only way between Ideas, Build and In-market: a swipe on the map belongs to the map.
    func turn(to page: Page) { if self.page == .ideas { said = nil }; withAnimation(.snappy(duration: 0.25)) { self.page = page } }
    func new() { line = nil; said = nil; menu = false; stack = false; adding.open = false; tab = .product; turn(to: .ideas); idea = nil; chat = true; asked = true }
    func open(idea: String, at line: String? = nil) { self.line = line; said = nil; menu = false; sheet = nil; stack = false; adding.open = false; tab = .product; self.idea = idea; chat = true; asked = false; turn(to: .ideas) }
    /// In-market with that report open, from its item in For you.
    func open(report id: String) { said = nil; menu = false; sheet = nil; stack = false; adding.open = false; chat = false; tab = .product; report = id; turn(to: .market) }
    /// An item of For you, in full.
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
        if s.wasDropped(id) { return gone(s.droppedSaid(id)) }
        let card = s.progress?.members?[id]?.first ?? id
        if CardInfo(card, in: s, now: now) != nil { openCard(card) } else { sheet = .foryou }
    }
    /// A tap on a card, or on a station of the map.
    func openCard(_ id: String) { sheet = .card(id) }
    func openStation(_ name: String) { sheet = .station(name) }
    /// A page is open over the list in a station's sheet: a card's, its chat over that, or a release's.
    var inStation = false
    /// The stations the map is without (T1105).
    var offMap: [String] = []
    /// A station has left the map: its list closes. What is being read or written over the list stays.
    func gone(station name: String) { if sheet == .station(name), !inStation { sheet = nil } }
    /// The page over a station's list closes. Whether the sheet closes with it: its station has left the map since.
    func closesStation() -> Bool {
        guard case .station(let name) = sheet, offMap.contains(name) else { return false }
        sheet = nil
        return true
    }
    func home() { menu = false; sheet = nil; stack = false; adding.leave(); report = nil; tab = .product; page = .ideas; toList() }
    /// Another project is open: a chat is one project's.
    func toList() { chat = false; idea = nil; said = nil }
    /// What was asked for was dropped: the list, and that in words.
    func gone(_ words: String) { home(); said = words; AccessibilityNotification.Announcement(words).post() }
    /// The open chat's idea was dropped elsewhere: the chat closes to the list and that in words, and what is over it stays.
    func left(_ words: String) { toList(); said = words; if !covered, page == .ideas { AccessibilityNotification.Announcement(words).post() } }
    /// Where someone is. A feature opens its chat only if it is as it was when they sent it: by then they may be doing something else.
    struct Spot: Equatable { let tab: AppTab, page: Page, menu: Bool, chat: Bool, idea: String?, report: String?, keyboard: Bool, over: Bool }
    var spot: Spot { Spot(tab: tab, page: page, menu: menu, chat: chat, idea: idea, report: report, keyboard: keyboard, over: sheet != nil || stack) }
    /// Something is over the page, or another tab is open: a box keeps its words, not the keyboard.
    var covered: Bool { tab != .product || menu || sheet != nil || adding.open }
    /// A picture, or what picks one, is open over the page (`covers`).
    var picture = false
    /// Ideas, its list or a chat, is what is on screen, with nothing over it. Its page stays mounted under all the others, and a
    /// system confirm from there would come up over them.
    var onIdeas: Bool { !covered && !stack && !picture && page == .ideas }
    private func cover() { if covered { asked = false } }
}

/// Says that a page's own picture or picker is over it.
private struct Covers: ViewModifier {
    @Environment(Session.self) private var session: Session?
    let on: Bool
    func body(content: Content) -> some View {
        content.onChange(of: on) { session?.nav.picture = on }.onDisappear { if on { session?.nav.picture = false } }
    }
}
extension View { func covers(_ on: Bool) -> some View { modifier(Covers(on: on)) } }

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
