import Foundation
import Observation
import Testing
import UserNotifications
@testable import Ringmaster

/// A board that says what the test wants and keeps what it was sent, in order.
private actor Stand: NotifySource {
    var sent: [String] = []
    var now: BoardState
    var fails: BoardError?
    var wait = 0.0
    var list = Phones(host: "", devices: [])
    init(_ now: BoardState) { self.now = now }
    func set(fails: BoardError? = nil, wait: Double = 0) { self.fails = fails; self.wait = wait }
    func set(_ phones: [Phones.Phone]) { list.devices = phones }

    func press(_ press: Press, id _: UUID, project: String) async throws -> BoardState? {
        try await Task.sleep(for: .seconds(wait))
        if let fails { throw fails }
        if case let .answer(a) = press { sent.append("\(project) \(a.id) \(a.text) \(a.rev ?? "-")") }
        return now
    }
    func silence(_ key: String, project: String) throws { if let fails { throw fails }; sent.append("\(project) silence \(key)") }
    func appPush(_ ask: AppPush) throws -> Bool {
        if let fails { throw fails }
        if case let .on(token, _, replaces) = ask { sent.append("on \(token) \(replaces.map { $0.joined(separator: ",") } ?? "as before")") } else { sent.append("off") }
        return true
    }
    func phones() -> Phones { list }
    func state(project: String?) throws -> BoardState { if let fails { throw fails }; return now }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.yield(.up) } }

    func hello() -> Hello { Hello(computer: "studio", projects: []) }
    func usage() throws -> Usage { throw BoardError.noAnswer }
    func flow(project: String, ids: [String]) throws -> FlowFeed { throw BoardError.noAnswer }
    func notes(_ slug: String, project: String) -> String? { nil }
    func send(_ action: BoardAction, id _: UUID, project: String) -> BoardState? { now }
    func dropAsk(_ id: String, study: String?, project: String) throws -> DropAsk { throw BoardError.noAnswer }
    func upload(_ data: Data, type: String, project: String) -> String { "" }
    func file(_ file: BoardFile, project: String) -> Data { Data() }
    func reports(project: String) -> [FeedbackReport] { [] }
    func quote(_ report: String, project: String) throws -> FeedbackQuote { throw BoardError.noAnswer }
}
/// iOS, as the test says it is.
@MainActor private final class Phone: Permission {
    var is_: Notices.Allowed, says: Notices.Allowed, asked = 0, registered = 0, unregistered = 0
    init(_ now: Notices.Allowed, says: Notices.Allowed = .yes) { is_ = now; self.says = says }
    func now() async -> Notices.Allowed { is_ }
    func ask() async -> Notices.Allowed { asked += 1; is_ = says; return says }
    func register() { registered += 1 }
    func unregister() { unregistered += 1 }
}

private func board(_ queue: String, answers: String = "{}", revs: String = #"{"D1":"r1","L1":"l1"}"#) throws -> BoardState {
    try JSONDecoder().decode(BoardState.self, from: Data(#"{"project":{"name":"Trailhead"},"projects":[],"queue":\#(queue),"answers":\#(answers),"work":{"people":[]},"todo":[],"next":[],"at":"2026-12-24T14:40:00.000Z","cardRevs":\#(revs),"progress":{"stages":{},"members":{"eng4":["T8"]},"started":[{"id":"T8","text":"Offline map","at":"2026-12-24T10:00:00.000Z"}]}}"#.utf8))
}
private let one = #"{"decide":[{"id":"D1","q":"Which?","options":["Blue","Red"]}],"look":[{"id":"L1","what":"x"}]}"#

struct ButtonTests {
    /// The categories core/board/apns.mjs `buttons` can name.
    @Test func hasASetForEveryAnswer() {
        let all = Dictionary(uniqueKeysWithValues: Buttons.all.map { ($0.identifier, $0.actions) })
        #expect(all.count == 15 + 3 + 3 + 1 + 1)
        #expect(all["choice.1.3"]?.map(\.title) == ["Answer 1", "Answer 3"])
        #expect(all["choice.1.2.3.4"]?.map(\.identifier) == ["1", "2", "3", "4"])
        #expect(all["yesno.1.2"]?.map(\.title) == ["Yes", "No"])
        #expect(all["yesno.2"]?.map(\.title) == ["No"])
        #expect(all["look.good.work"]?.map(\.title) == ["Good", "Needs work"])
        #expect(all["look.work"]?.first is UNTextInputNotificationAction)
        #expect(all["run.done"]?.map(\.identifier) == ["done"])
        #expect(all["repeat"]?.map(\.title) == ["Silence 1 hour"])
        // an answer asks for the face or the passcode first; silencing doesn't
        for (id, actions) in all { #expect(actions.allSatisfy { $0.options.contains(.authenticationRequired) } == (id != "repeat"), "\(id)") }
    }

    @Test func readsANotification() throws {
        let n = try #require(Notice(["aps": ["alert": ["title": "x"]], "project": "Trailhead", "id": "D1", "say": ["1": "Blue"], "rev": "r1"], title: "Decide · D1"))
        #expect(n == Notice(project: "Trailhead", id: "D1", say: ["1": "Blue"], rev: "r1", title: "Decide · D1"))
        #expect(try n.press("1") == .answer(.init(id: "D1", text: "Blue", rev: "r1")))
        #expect(try n.press("2") == nil)
        #expect(try n.press("silence") == nil)
        #expect(Notice(["id": "D1"]) == nil)
        #expect(Notice(n.info, title: n.title) == Notice(project: "Trailhead", id: "D1", title: "Decide · D1"))
        let look = Notice(project: "Trailhead", id: "L1", say: ["work": "Needs work"], rev: "l1")
        #expect(try look.press("work", words: " bigger map ") == .answer(.init(id: "L1", text: "Needs work: bigger map", rev: "l1")))
        #expect(throws: Notice.Miss.self) { try look.press("work", words: "  ") }
        #expect(try Notice(project: "Trailhead", id: "W1", key: "Alarm:W1").press("silence") == .silence(key: "Alarm:W1"))
    }

    @Test func saysItToTheBoardAsItTakesIt() throws {
        func json(_ ask: AppPush) throws -> NSDictionary? { try JSONSerialization.jsonObject(with: JSONEncoder().encode(ask)) as? NSDictionary }
        #expect(try json(.on(token: "ab", sandbox: true, replaces: ["w"])) == ["token": "ab", "sandbox": true, "replaces": ["w"]])
        #expect(try json(.on(token: "ab", sandbox: false, replaces: nil)) == ["token": "ab", "sandbox": false])
        #expect(try json(.off) == ["off": true])
    }
}

struct AnsweringTests {
    private let notice = Notice(project: "Trailhead", id: "D1", say: ["1": "Blue"], rev: "r1", title: "Decide · D1")

    @Test func sendsAnAnswer() async throws {
        let stand = Stand(try board(one))
        #expect(await Answering.send(notice, "1", words: nil, to: stand) == nil)
        #expect(await stand.sent == ["Trailhead D1 Blue r1"])
    }
    @Test func sendsNeedsWorkWithItsWords() async throws {
        let stand = Stand(try board(one)), look = Notice(project: "Trailhead", id: "L1", say: ["work": "Needs work"], rev: "l1")
        #expect(await Answering.send(look, "work", words: "Bigger", to: stand) == nil)
        #expect(await stand.sent.last == "Trailhead L1 Needs work: Bigger l1")
        #expect(await Answering.send(look, "work", words: "", to: stand) == "Say what should change, or open it to answer.")
    }
    @Test(arguments: [
        (one, "{\"D1\":\"Red\"}", "r1", "It doesn’t wait for an answer any more."),
        (#"{"decide":[],"look":[]}"#, "{}", "r1", "It doesn’t wait for an answer any more."),
        (one, "{}", "r0", "It changed since. Open it to answer."),
        (#"{"decide":[{"id":"D1","q":"Which?"}],"look":[{"id":"L1","what":"x","for":"D1"}]}"#, "{}", "r1", "There’s more to it now. Open it to answer."),
    ]) func neverAnswersWhatIsNotThereAnyMore(_ queue: String, _ answers: String, _ rev: String, _ why: String) async throws {
        let stand = Stand(try board(queue, answers: answers))
        var asked = notice; asked.rev = rev
        #expect(await Answering.send(asked, "1", words: nil, to: stand) == why)
        #expect(await stand.sent.isEmpty)
    }
    @Test func aLookSendsTheWorkBackThoughADecideCameWithIt() async throws {
        let stand = Stand(try board(#"{"decide":[{"id":"D1","q":"Which?"}],"look":[{"id":"L1","what":"x","for":"D1"}]}"#))
        let look = Notice(project: "Trailhead", id: "L1", say: ["good": "Good", "work": "Needs work"], rev: "l1")
        #expect(await Answering.send(look, "good", words: nil, to: stand) == "There’s more to it now. Open it to answer.")
        #expect(await Answering.send(look, "work", words: "Bigger", to: stand) == nil)
    }
    /// From the lock screen too: a board from before T1085 says what to do, and has nothing (T1087).
    @Test func aBoardThatStillWantsAKeyNeedsAnUpdate() async throws {
        let stand = Stand(try board(one)); await stand.set(fails: .refused("Ringmaster on studio needs an update first, so nothing was sent"))
        #expect(await Answering.send(notice, "1", words: nil, to: stand) == "Ringmaster on studio needs an update first, so nothing was sent.")
        #expect(await stand.sent.isEmpty)
    }
    @Test func saysWhyItDidNotGo() async throws {
        let stand = Stand(try board(one)); await stand.set(fails: .offline)
        #expect(await Answering.send(notice, "1", words: nil, to: stand) == "This phone is offline.")
        await stand.set(wait: 5)
        #expect(await Answering.send(notice, "1", words: nil, to: stand, within: .milliseconds(200)) == "The board didn’t answer, so look whether it has it.")
        #expect(Answering.heading("The board didn’t answer, so look whether it has it.", "Look · L1") == "Maybe not sent: Look · L1")
        #expect(Answering.heading("This phone is offline.", "Look · L1") == "Not sent: Look · L1")
    }
    @Test func silencesARepeat() async throws {
        let stand = Stand(try board(one))
        #expect(await Answering.send(Notice(project: "Trailhead", id: "W1", key: "Alarm:W1"), "silence", words: nil, to: stand) == nil)
        #expect(await stand.sent == ["Trailhead silence Alarm:W1"])
    }
}

@MainActor
struct NoticesTests {
    private let store = { let s = UserDefaults(suiteName: "notices-\(UUID())")!; return s }()
    private let address = Data([0xAB, 0x01])
    private let mine = Phones.Phone(id: "a", name: "iPhone app", added: "", seen: "", here: true, app: true)
    private let safari = Phones.Phone(id: "w", name: "iPhone", added: "", seen: "", here: false, notify: true)
    private func stand() throws -> Stand { Stand(try board(one)) }

    @Test func asksOnceAndTellsTheBoard() async throws {
        let stand = try stand(), phone = Phone(.notAsked), notices = Notices(store: store, permission: phone)
        #expect(!notices.shouldAsk, "not before this phone is on a board")
        await stand.set([mine, safari, .init(id: "v", name: "Laptop", added: "", seen: "", here: false)])
        await notices.open(stand)
        #expect(notices.shouldAsk && phone.asked == 0)
        #expect(notices.browsers.map(\.id) == ["w"])
        await notices.turn(true, replacing: ["w"])
        #expect(phone.asked == 1 && phone.registered == 1 && !notices.shouldAsk)
        #expect(await stand.sent.isEmpty, "there is no address yet")
        notices.registered(address)
        await notices.check()
        #expect(await stand.sent.first == "on ab01 w")
        #expect(notices.on && notices.key == true && notices.failure == nil)
        // the next opening says the address again, and leaves the browsers as they are
        let again = Notices(store: store, permission: phone)
        #expect(again.on)
        await again.open(stand); again.registered(address); await again.check()
        #expect(await stand.sent.last == "on ab01 as before")
    }
    /// SwiftUI asks, and draws a tick, only when it hears of the change.
    @Test func whatAViewShowsIsHeardOf() async throws {
        final class Heard: @unchecked Sendable { var yes = false }
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes)), ask = Heard(), tick = Heard()
        withObservationTracking { _ = notices.shouldAsk } onChange: { ask.yes = true }
        await notices.open(stand)
        #expect(ask.yes && notices.shouldAsk)
        withObservationTracking { _ = notices.replaced } onChange: { tick.yes = true }
        await notices.tick("w") // nothing goes to the board yet, so only the tick itself can say it
        #expect(tick.yes && notices.replaced == ["w"])
    }
    @Test func aRefusalIsNotAskedAgain() async throws {
        let stand = try stand(), phone = Phone(.notAsked, says: .no), notices = Notices(store: store, permission: phone)
        await notices.open(stand); await notices.turn(true)
        #expect(!notices.on && notices.allowed == .no && !notices.shouldAsk && phone.registered == 0)
        #expect(await stand.sent.isEmpty)
    }
    @Test func offInIOSIsOffAtTheBoard() async throws {
        let stand = try stand(), phone = Phone(.yes), notices = Notices(store: store, permission: phone)
        await notices.open(stand); await notices.turn(true); notices.registered(address); await notices.check()
        phone.is_ = .no
        await notices.check()
        #expect(await stand.sent.last == "off")
        let count = await stand.sent.count
        await notices.check()
        #expect(await stand.sent.count == count, "said once")
        phone.is_ = .yes
        await notices.check()
        #expect(await stand.sent.last == "on ab01 as before", "and on again by itself")
    }
    @Test func turnsOffAndTicks() async throws {
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes))
        var app = mine; app.notify = true; app.replaces = ["w"]
        await notices.open(stand); await notices.turn(true); notices.registered(address); await notices.check()
        for _ in 0..<200 { if await stand.sent.count > 1 { break }; try await Task.sleep(for: .milliseconds(10)) } // `registered` says it by itself, and may be the later of the two
        await notices.tick("w")
        #expect(await stand.sent.last == "on ab01 w")
        await stand.set([app, safari]); await notices.check()
        #expect(notices.replaced == ["w"])
        await notices.tick("w")
        #expect(await stand.sent.last == "on ab01 ")
        await notices.turn(false)
        #expect(await stand.sent.last == "off")
        #expect(!notices.on)
    }
    @Test func aBoardThatWasNotToldIsToldLater() async throws {
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes))
        await notices.open(stand); notices.registered(address)
        await stand.set(fails: .offline); await notices.turn(true, replacing: ["w"])
        #expect(notices.failure == "The board wasn’t told: this phone is offline.")
        await stand.set(); await notices.check()
        #expect(await stand.sent == ["on ab01 w"])
        #expect(notices.failure == nil)
    }
    /// Settings says so only once the board can send here.
    @Test func arrivesOnlyWithAnAddressTheBoardHas() async throws {
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes))
        await stand.set([mine, safari])
        store.set(true, forKey: "notices.on")
        let opened = Notices(store: store, permission: Phone(.yes))
        await opened.open(stand)
        #expect(opened.on && !opened.arrive && opened.browsers.map(\.id) == ["w"], "no address yet, and the browsers are there")
        opened.registered(address); await opened.check()
        #expect(opened.arrive)
        await stand.set(fails: .noAnswer); await opened.check()
        #expect(!opened.arrive)
        #expect(!notices.arrive)
    }
    /// The board may have taken an address whose reply never came, so turning off is said to it.
    @Test func offIsSaidAfterALostReply() async throws {
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes))
        await notices.open(stand); notices.registered(address)
        await stand.set(fails: .noAnswer); await notices.turn(true)
        await stand.set(); await notices.turn(false)
        #expect(await stand.sent.last == "off")
    }
    /// A phone that is asked again (the app was installed anew) keeps the browsers it had ticked, unless one is pressed.
    @Test func turningOnWithoutATickLeavesTheBrowsers() async throws {
        let stand = try stand(), notices = Notices(store: store, permission: Phone(.yes))
        await notices.open(stand); notices.registered(address); await notices.turn(true, replacing: nil)
        #expect(await stand.sent.last == "on ab01 as before")
    }
    @Test func leavingTellsTheBoardAndForgets() async throws {
        let stand = try stand(), phone = Phone(.yes), notices = Notices(store: store, permission: phone)
        await notices.open(stand); await notices.turn(true); notices.registered(address); await notices.check()
        notices.leave(stand)
        #expect(phone.unregistered == 1, "Apple tells a board that didn't hear")
        for _ in 0..<50 where await stand.sent.last != "off" { try await Task.sleep(for: .milliseconds(20)) }
        #expect(await stand.sent.last == "off")
        #expect(!notices.on && !notices.shouldAsk)
        #expect(!Notices(store: store, permission: Phone(.yes)).on)
    }
}

@MainActor
struct TapTests {
    @Test func opensTheItemOrTheCardItIsAbout() throws {
        let state = try board(one), now = Date.now
        func after(_ id: String) -> Nav { let nav = Nav(); nav.menu = true; nav.show(id, in: state, now: now); return nav }
        #expect(after("L1").sheet == .foryou && after("L1").item == "L1" && !after("L1").menu)
        #expect(after("D1").item == "D1")
        #expect(after("T8").sheet == .card("T8"))
        #expect(after("eng4").sheet == .card("T8"), "a member's alert opens the card it has")
        #expect(after("D9").sheet == .foryou && after("D9").item == nil)
    }
    /// An answer is announced by the number of the message it is to, which only its thread has.
    @Test func opensTheThreadAnAnswerIsIn() throws {
        var state = try board(one)
        let back = Answer(at: "2026-12-24T14:30:00.000Z", text: "Yes."), turn = { (id: String) in Question.Turn(id: id, text: "And in winter?", answer: back) }
        state.questions = [
            Question(id: "Q3", at: back.at, text: "How long is the loop?", answer: back, thread: [turn("Q13")]),
            Question(id: "Q4", at: back.at, text: "Dismissed already", answer: back, thread: [turn("Q14")], read: back.at),
            Question(id: "Q5", at: back.at, text: "A ferry timetable", answer: back, thread: [turn("Q15")], brainstorm: true),
        ]
        func after(_ id: String) -> Nav { let nav = Nav(); nav.show(id, in: state, now: .now); return nav }
        for id in ["Q3", "Q13"] { #expect(after(id).sheet == .foryou && after(id).item == "answer-Q3", "\(id)") }
        for (id, idea) in [("Q14", "Q4"), ("Q15", "Q5"), ("Q5", "Q5")] { #expect(after(id).sheet == nil && after(id).idea == idea && after(id).page == .ideas, "\(id)") }
    }
    /// The first read after a phone is unlocked often fails: what was on screen before isn't what was tapped.
    @Test func aTapWaitsForAReadThatWorks() async throws {
        let kept = UserDefaults.standard.string(forKey: Session.kept)
        defer { UserDefaults.standard.set(kept, forKey: Session.kept) }
        let stand = Stand(try board(one)), session = Session()
        session.open(stand, Hello(computer: "studio", projects: [.init(name: "Trailhead")]), try #require(BoardAddress("studio.example.ts.net")))
        let there = try #require(session.board)
        #expect(await there.turn(to: "Trailhead"))
        await stand.set(fails: .offline)
        #expect(await there.turn(to: "Trailhead") == false && there.state != nil)
        let notice = Notice(project: "Trailhead", id: "L1")
        Taps.shared.tapped(notice)
        try await Task.sleep(for: .seconds(0.5))
        #expect(session.tapped == notice && session.nav.sheet == nil)
        await stand.set()
        for _ in 0..<100 where session.tapped != nil { try await Task.sleep(for: .milliseconds(50)) }
        #expect(session.tapped == nil && session.nav.sheet == .foryou && session.nav.item == "L1")
        there.stop()
    }
    @Test func aTapThatStartsTheAppIsKept() {
        let taps = Taps(), notice = Notice(project: "Trailhead", id: "D1")
        var opened: [Notice] = []
        taps.tapped(notice)
        taps.open = { opened.append($0) }
        #expect(opened == [notice])
        taps.tapped(notice)
        #expect(opened.count == 2)
    }
}

struct PhoneRowTests {
    @Test func saysWhereTheirNotificationsAre() throws {
        let all = try JSONDecoder().decode(Phones.self, from: Data(#"{"ok":true,"host":"","appleKey":true,"devices":[{"id":"a","name":"iPhone app","added":"","seen":"","here":true,"app":true,"notify":true,"replaces":["b"]},{"id":"b","name":"iPhone","added":"","seen":"","here":false,"notify":true,"inApp":true},{"id":"c","name":"Tablet","added":"","seen":"","here":false},{"id":"d","name":"Laptop","added":"","seen":"","here":false,"notify":true},{"id":"e","name":"iPhone app","added":"","seen":"","here":false,"app":true}]}"#.utf8))
        #expect(all.devices.map { $0.notices(appleKey: all.appleKey == true) } == ["Notifications on", "Its notifications come from the app", nil, "Notifications on", "Notifications off"])
        #expect(all.devices[0].notices(appleKey: false) == "Notifications on, but this computer has no Apple key to send them with")
        #expect(all.devices[0].replaces == ["b"])
    }
}
