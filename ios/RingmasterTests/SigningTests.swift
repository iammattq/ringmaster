import CryptoKit
import Foundation
import LocalAuthentication
import SwiftUI
import Testing
import UIKit
@testable import Ringmaster

private final class Here {}
/// One key and one signed text, which the board's own test holds too (test/t1013-app-key.test.ts).
struct Shared: Decodable {
    var seed: String, publicKey: String, id: String, code: String, board: String, payload: String, signature: String
    static let it = try! JSONDecoder().decode(Shared.self, from: Data(contentsOf: Bundle(for: Here.self).url(forResource: "press-key", withExtension: "json")!))
    var own: P256.Signing.PrivateKey { try! .init(rawRepresentation: Data(base64Encoded: seed)!) }
}
/// A phone's keys without a chip: what was asked of them is noted.
final class PhoneKeys: PressKeys, @unchecked Sendable {
    var has: PressKey?, asked: [(message: Data, reason: String)] = [], trouble: KeyTrouble?
    /// What happens while Face ID is asked.
    var during: (@Sendable () async -> Void)?
    init(changed: Bool = false) { has = PressKey(Shared.it.own.publicKey, changed: changed) }
    func key(for host: String) -> PressKey? { host == "studio.example.ts.net" ? has : nil }
    func make(for _: String) throws -> PressKey { has = PressKey(Shared.it.own.publicKey); return has! }
    func forget(_: String) { has = nil }
    func sign(_ message: Data, for _: String, reason: String) async throws -> Data {
        asked.append((message, reason)); await during?(); if let trouble { throw trouble }
        return try Shared.it.own.signature(for: message).derRepresentation
    }
}
/// The sample board, wanting the key for every answer, with the text to sign that the test gives it.
actor Asking: AnswerSource {
    private let sample = SampleSource()
    private(set) var sent: [(press: Press, signed: Signed?)] = []
    let sign: Touch.Sign?
    var refuses: Error?, no: String?, lost: BoardError?
    func lose(_ e: BoardError?) { lost = e }
    func say(_ no: String?) { self.no = no }
    init(_ sign: Touch.Sign?) { self.sign = sign }
    func refuse(_ e: Error?) { refuses = e }
    /// A press is held on its way until `go`.
    private var held = false, gone: CheckedContinuation<Void, Never>?
    var waiting: Bool { gone != nil }
    func wait() { held = true }
    func go() { held = false; gone?.resume(); gone = nil }
    /// What the board says is changed from the sample. With `writes` it writes the text to sign itself, from what was pressed.
    private var change: (@Sendable (inout BoardState) -> Void)?, writes = false, title = "A question"
    func now(_ change: @escaping @Sendable (inout BoardState) -> Void) { self.change = change }
    func write(title: String = "A question") { writes = true; self.title = title }
    /// Only these need a signature.
    private var signs: Set<String>?
    func only(_ ids: Set<String>?) { signs = ids }
    /// What happens while the board is asked whether a press needs the key, and how that fails.
    private var asking: (@Sendable () async -> Void)?, mute: BoardError?
    func whenAsked(_ does: (@Sendable () async -> Void)?, fails: BoardError? = nil) { asking = does; mute = fails }
    func touch(_ press: Press, project: String) async throws -> Touch {
        await asking?(); if let mute { throw mute }
        let said: [Press.Answered] = switch press { case let .answer(a): [a]; case let .answers(all), let .tray(all): all; default: [] }
        if writes, no == nil { return Touch(touch: true, sign: .init(payload: payload(said.filter { signs?.contains($0.id) ?? true }.map { #"{"id":"\#($0.id)","title":"\#(title)","words":"\#($0.text)","question":"q"}"# }.joined(separator: ",")), allow: [Shared.it.id])) }
        return Touch(touch: true, sign: no == nil ? sign : nil, refused: no)
    }
    func press(_ press: Press, signed: Signed?, project: String) async throws -> BoardState {
        if let refuses { throw refuses }
        if held { await withCheckedContinuation { gone = $0 } }
        sent.append((press, signed)); _ = try await sample.press(press, signed: signed, project: project)
        return try await state(project: project)
    }
    func dropAsk(_ id: String, study: String?, project: String) async throws -> DropAsk { try await sample.dropAsk(id, study: study, project: project) }
    func upload(_ data: Data, type: String, project: String) async throws -> String { "attachments/a.png" }
    func file(_ file: BoardFile, project: String) async throws -> Data { Data() }
    func reports(project: String) async throws -> [FeedbackReport] { [] }
    func quote(_ report: String, project: String) async throws -> FeedbackQuote { await sample.quote(report, project: project) }
    func hello() async throws -> Hello { await sample.hello() }
    func state(project: String?) async throws -> BoardState { if let lost { throw lost }; var s = await sample.state(project: project); change?(&s); return s }
    func usage() async throws -> Usage { await sample.usage() }
    func flow(project: String, ids: [String]) async throws -> FlowFeed { await sample.flow(project: project, ids: ids) }
    func notes(_ slug: String, project: String) async throws -> String? { nil }
    nonisolated func live(project: String) -> AsyncStream<LiveEvent> { AsyncStream { $0.finish() } }
    func send(_ action: BoardAction, project: String) async throws -> BoardState { await sample.send(action, project: project) }
}

func payload(_ items: String, _ more: String = "") -> String { #"{"v":1,"project":"/home/sam/Trailhead","at":"2026-12-24T14:40:00.000Z","nonce":"n1","items":[\#(items)]\#(more)}"# }
private let merge = #"{"id":"D-14","title":"Merge the faster trail search?","words":"Merge","question":"aa","branch":"feature/t14","head":"0123456789abcdef"}"#
private let good = #"{"id":"L-T39","title":"New trail map colours","words":"Good","question":"bb","branch":"feature/t39-map-colours","head":"89abcdef01234567","supersedes":["L-T38"]}"#
private let one = Press.answer(.init(id: "D-14", text: "Merge")), two = Press.answers([.init(id: "L-T39", text: "Good"), .init(id: "D-14", text: "Merge")])

/// Approvals signed with this phone's own key (T1013).
@MainActor struct SigningTests {
    private let at = BoardAddress("studio.example.ts.net")!
    private func signing(_ text: String, for press: Press) throws -> Signing { try Signing(.init(payload: text, allow: []), for: press, key: Shared.it.id, at: at) }
    private func board(_ text: String?, _ keys: PhoneKeys = PhoneKeys(), allow: [String] = [Shared.it.id]) async throws -> (Board, Asking) {
        let source = Asking(text.map { .init(payload: $0, allow: allow) }), board = Board(source: source, hello: try await source.hello(), address: at)
        board.keys = keys; board.asks = { _, _ in Issue.record("nothing was to be shown"); return .no }
        board.open("Trailhead"); _ = await board.turn(to: "Trailhead")
        return (board, source)
    }

    // MARK: the key

    @Test func theKeyItsCodeAndWhatItSignsAreTheBoardsOwn() throws {
        let it = Shared.it, key = PressKey(it.own.publicKey)
        #expect(key.publicKey == it.publicKey && key.id == it.id && key.code == it.code)
        let message = PressKey.message(board: it.board, payload: it.payload), der = it.signature.replacing("-", with: "+").replacing("_", with: "/"), padded = der + String(repeating: "=", count: (4 - der.count % 4) % 4)
        let signature = try P256.Signing.ECDSASignature(derRepresentation: #require(Data(base64Encoded: padded)))
        #expect(it.own.publicKey.isValidSignature(signature, for: message), "what the board checks is what this phone signs")
    }
    @Test func closingFaceIDIsNoFailure() {
        for code in [LAError.userCancel, .appCancel, .systemCancel] { #expect(KeyTrouble(LAError(code)) == .cancelled) }
        #expect(KeyTrouble(NSError(domain: NSOSStatusErrorDomain, code: Int(errSecUserCanceled))) == .cancelled)
        if case .cancelled = KeyTrouble(LAError(.biometryLockout)) { Issue.record("a locked Face ID can't sign") }
        if case .cancelled = KeyTrouble(NSError(domain: NSOSStatusErrorDomain, code: Int(errSecAuthFailed))) { Issue.record("a key that is dead can't sign") }
    }

    // MARK: what is signed

    @Test func everyApprovedLineIsShownInFull() throws {
        let long = String(repeating: "Merge with the gaps, and say so in the notes. ", count: 40) + "All of it.", its = try signing(payload(good + "," + merge), for: two)
        #expect(its.lines.map(\.words) == ["Good", "Merge"] && its.lines.map(\.title) == ["New trail map colours", "Merge the faster trail search?"])
        #expect(its.lines[0].more == ["Branch feature/t39-map-colours at 89abcdef", "Also answers L-T38"])
        #expect(its.reason == "Sign 2 approvals." && its.board == "https://studio.example.ts.net")
        #expect(try signing(payload(#"{"id":"D-14","title":"x","words":"\#(long)","question":"a"}"#), for: .answer(.init(id: "D-14", text: long))).lines[0].words == long)
        #expect(its.project == "Trailhead")
    }
    /// A card for a worker: the one the pressed option names, and nothing that could pass as an answer.
    @Test func aCardForAWorkerIsSignedAsThatAlone() throws {
        func make(_ line: String, _ option: String?, _ made: Press.Made = .task) throws -> Signing { try signing(payload(line), for: .make(made, from: "Q14", option: option)) }
        let astra = "Task: Draw it [worker: codex gpt-6.3-astra]", right = #"{"task":true,"words":"A card made from Q14","pick":{"agent":"codex","model":"gpt-6.3-astra"}}"#
        #expect(try make(right, astra).lines[0].more == ["For codex, gpt-6.3-astra"])
        #expect(try make(#"{"task":true,"words":"A card made from Q14","pick":{"agent":"agy"}}"#, "Study: Map it [Worker: Gemini].", .study).lines[0].more == ["For agy"])
        for wrong in [
            #"{"task":true,"id":"D-T1m","title":"x","words":"Merge","question":"aa","branch":"feature/t1","head":"0123456789abcdef"}"#, // a merge, marked as a card
            right.replacing(#""task":true"#, with: #""task":true,"id":"D-T1m""#), right.replacing(#""task":true"#, with: #""task":true,"branch":"feature/t1""#),
            right.replacing("A card made from Q14", with: "Merge"), right.replacing("from Q14", with: "from Q14 and merged"), right.replacing(#""task":true"#, with: #""task":false"#),
            right.replacing("codex", with: "claude"), right.replacing("gpt-6.3-astra", with: "gpt-6.3"), right.replacing(#""agent":"codex""#, with: #""agent":"codex","effort":"high""#),
            #"{"task":true,"words":"A card made from Q14"}"#, right + "," + right,
        ] { #expect(throws: BoardError.self, "\(wrong)") { try make(wrong, astra) } }
        for option in ["Task: Draw it", "Task: Draw it [worker: codex]", "Task: Draw it [worker: codx]", nil] { #expect(throws: BoardError.self, "\(option ?? "none")") { try make(right, option) } }
    }
    @Test func anOptionsWorkerIsReadAsTheBoardReadsIt() {
        for (option, worker) in [("Study: map the flows [worker: codex gpt-6.3-astra]", ["agent": "codex", "model": "gpt-6.3-astra"]), ("x [worker: gemini]", ["agent": "agy"]), ("x [WORKER: Claude Sonnet]!", ["agent": "claude", "model": "sonnet"]),
                                 ("x [worker: codex default]", ["agent": "codex"]), ("x [worker: codex] then more", [:]), ("x [worker: codx]", [:]), ("x [worker: codex a b]", [:]), ("x [worker: ]", [:]), ("x", [:])] { #expect(Options.worker(option) == worker, "\(option)") }
    }
    @Test(arguments: [
        payload(good), // another item than was pressed
        payload(merge.replacing(#""words":"Merge""#, with: #""words":"Merge as is""#)), // other words
        payload(merge + "," + good), payload(merge + "," + merge), // more than was pressed
        payload(merge.replacing(#""question""#, with: #""also":"x","question""#)), // a part this app can't show
        payload(merge, #","kind":"join""#), payload(""), payload(#"{"task":true,"words":"Merge"}"#), "{}", "no",
        payload(merge).replacing(#""v":1"#, with: #""v":2"#),
    ]) func aTextThatIsNotWhatWasPressedIsNeverSigned(_ text: String) async throws {
        let keys = PhoneKeys(), (board, source) = try await board(text, keys)
        await #expect(throws: BoardError.refused("The board asked this phone to sign something else than you pressed. Nothing was signed or sent.")) { try await board.press(one, item: "D-14") }
        #expect(keys.asked.isEmpty); #expect(await source.sent.isEmpty)
    }

    // MARK: a press that needs the key

    @Test(arguments: [(one, payload(merge)), (two, payload(good + "," + merge))]) func aPressIsSignedAndSentWithoutSafari(_ press: Press, _ text: String) async throws {
        let keys = PhoneKeys(), (board, source) = try await board(text, keys)
        var shown: [Signing] = []
        board.asks = { signing, sign in shown.append(signing); return (try? await sign()).map(Hand.signed) ?? .no }
        #expect(try await board.press(press, item: "D-14") == .done)
        #expect(shown.map(\.payload) == [text] && keys.asked.count == 1, "one Face ID for all of it")
        let sent = await source.sent, signed = try #require(sent.first?.signed)
        #expect(sent.count == 1 && sent[0].press == press && signed.payload == text && signed.id == Shared.it.id)
        #expect(keys.asked[0].message == PressKey.message(board: "https://studio.example.ts.net", payload: text))
        let body = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(BoardAction.press(press, signed))) as? [String: Any]), beside = body["signed"] as? [String: String]
        #expect(beside?["kind"] == "app" && beside?["payload"] == text && beside?["id"] == Shared.it.id && beside?["signature"]?.isEmpty == false && body["kind"] as? String == (press == one ? "answer" : "answers"))
    }
    @Test func closingItSendsNothing() async throws {
        let keys = PhoneKeys(), (board, source) = try await board(payload(merge), keys)
        board.asks = { _, _ in .no }
        #expect(try await board.press(one, item: "D-14") == .unsigned)
        board.asks = { _, _ in .page }
        #expect(try await board.press(one, item: "D-14") == .key(URL(string: "https://studio.example.ts.net/?project=Trailhead&open=D-14")!), "and Safari can still take it")
        #expect(keys.asked.isEmpty); #expect(await source.sent.isEmpty)
    }
    /// The app's key isn't made, isn't saved on this board, or is dead: today's way in Safari.
    @Test(arguments: ["none", "not saved", "changed", "an older board"]) func withoutItsOwnKeyItFinishesInSafari(_ why: String) async throws {
        let keys = PhoneKeys(changed: why == "changed"); if why == "none" { keys.has = nil }
        let (board, source) = try await board(why == "an older board" ? nil : payload(merge), keys, allow: why == "not saved" ? ["another"] : [Shared.it.id])
        #expect(try await board.press(one, item: "D-14") == .key(URL(string: "https://studio.example.ts.net/?project=Trailhead&open=D-14")!))
        #expect(await source.sent.isEmpty)
    }
    @Test func aBoardThatSaysMoreOrLessIsStillRead() throws {
        func read(_ json: String) throws -> Touch { try JSONDecoder().decode(Touch.self, from: Data(json.utf8)) }
        #expect(try read(#"{"ok":true,"touch":true,"sign":{"payload":"p","app":true,"allow":["a"]}}"#) == Touch(touch: true, sign: .init(payload: "p", allow: ["a"])))
        #expect(try read(#"{"ok":true,"touch":true,"sign":{"challenge":"c"}}"#) == Touch(touch: true))
        #expect(throws: (any Error).self) { try read(#"{"ok":true}"#) }
    }

    // MARK: from For you

    @Test func anAnswerThatIsNotSignedStays() async throws {
        let (board, source) = try await board(payload(merge)), desk = Desk()
        board.asks = { _, _ in .no }
        let out = await desk.now(one, item: "D-14", label: "Merge", on: board)
        #expect(!out.sent && out.page == nil && desk.word?.text == "“Merge” on D-14 wasn’t signed, so nothing was sent." && desk.word?.page == nil)
        #expect(desk.cards(board).contains { $0.id == "D-14" }); #expect(await source.sent.isEmpty)
    }
    /// Not in Safari, which would only say the same; and the next press is for the wording there now.
    @Test func aChangedQuestionIsReadAgainInTheApp() async throws {
        let (board, source) = try await board(payload(merge)), desk = Desk()
        var state = try #require(board.state)
        state.cardRevs = ["D-14": "old"]; board.take(state, board.project); desk.shown(["D-14"], board)
        state.cardRevs = ["D-14": "new"]; board.take(state, board.project)
        await source.say("The question has changed since this page showed it: read it again, then answer")
        #expect(desk.rev("D-14", board) == "old")
        #expect(await desk.press(one, item: "D-14", label: "Merge", on: board) == nil)
        #expect(desk.word?.text == "“Merge” on D-14 didn’t go: The question has changed since this page showed it: read it again, then answer." && desk.word?.page == nil)
        #expect(desk.rev("D-14", board) == "new"); #expect(await source.sent.isEmpty)
    }
    @Test func filesTypedAtTheEndAreNotItsWords() throws {
        #expect(try signing(payload(merge), for: .answer(.init(id: "D-14", text: "Merge\n Images: a.png\nImages: b.png\n"))).lines[0].words == "Merge")
        #expect(throws: BoardError.self) { try signing(payload(merge), for: .answer(.init(id: "D-14", text: "Merge\nImages: a.png\nbut not yet"))) }
    }

    // MARK: adding it in Settings

    @Test func settingsSaysHowFarTheKeyHasCome() {
        let key = PressKey(Shared.it.own.publicKey), shown = Keys.Key(id: key.id, name: "iPhone app", origin: "https://studio.example.ts.net", code: key.code, app: true)
        func all(saved: [Keys.Key] = [], waiting: [Keys.Key] = []) -> Keys { Keys(state: "ok", keys: saved, waiting: waiting, open: []) }
        #expect(MyKey(nil, in: all()) == .none)
        #expect(MyKey(key, in: all()) == .waiting(key, sent: false) && MyKey(key, in: all(waiting: [shown])) == .waiting(key, sent: true))
        #expect(MyKey(key, in: all(saved: [shown])) == .saved(key))
        #expect(MyKey(PressKey(Shared.it.own.publicKey, changed: true), in: all(saved: [shown])) == .changed)
        var swapped = shown; swapped.code = "0000 0000 0000 0000"
        #expect(MyKey(key, in: all(waiting: [swapped])) == .other(key) && MyKey(key, in: all(saved: [swapped])) == .other(key))
        #expect(shown.line(saved: false) == "iPhone app, for https://studio.example.ts.net · code \(key.code) · not saved yet")
    }
}

/// The sheet over a real window.
extension ScreenTests { @MainActor struct SignSheetTests {
    @MainActor private final class Said { var hand: Hand?, signed = 0 }
    @MainActor private struct Screen {
        let root: UIViewController, said = Said()
        /// The page it was pressed in, and the sheet over it or over the root.
        var page: UIViewController? { root.presentedViewController }
        var sheet: UIViewController? { var at = page; while let up = at?.presentedViewController { at = up }; return at is UIHostingController<AnyView> && at?.sheetPresentationController?.prefersGrabberVisible == true ? at : nil }
        var isUp: Bool { sheet?.isBeingPresented == false }
        func ask() throws {
            let signing = try Signing(.init(payload: Shared.it.payload, allow: []), for: .answers([.init(id: "D-T41", text: "Merge"), .init(id: "L-T42", text: "Good")]), key: Shared.it.id, at: BoardAddress("studio.example.ts.net")!)
            Task { said.hand = await SignSheet.ask(signing) { said.signed += 1; throw KeyTrouble.cancelled } }
        }
    }
    private func shown(_ root: UIViewController = UIViewController(), _ then: (Screen) async throws -> Void) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first), window = UIWindow(windowScene: scene)
        window.rootViewController = root; window.makeKeyAndVisible()
        defer { root.dismiss(animated: false); window.isHidden = true }
        try await then(Screen(root: root))
    }
    private func until(_ done: () -> Bool) async throws { for _ in 0..<100 where !done() { try await Task.sleep(for: .milliseconds(50)) } }

    @Test func aPressMadeWhileItsPageIsStillOpeningIsAskedOnce() async throws {
        try await shown { s in
            let page = UIViewController(); s.root.present(page, animated: true)
            #expect(page.isBeingPresented)
            try s.ask(); try await until { s.isUp }
            #expect(s.isUp && s.said.hand == nil, "it is up, and what it says is still waited for")
            page.dismiss(animated: false); try await until { s.said.hand != nil }
            #expect(s.said.hand == .no, "closed without signing")
        }
    }
    /// The page it is over is closed from under it, at once or sliding down, when it is up or still coming: it says so, or For
    /// you would wait for it for good.
    @Test(arguments: [(true, true), (true, false), (false, true), (false, false)]) func itEndsWhenThePageUnderItIsClosed(_ up: Bool, _ slides: Bool) async throws {
        try await shown { s in
            s.root.present(UIViewController(), animated: false); try await until { s.page?.isBeingPresented == false }
            try s.ask(); try await until { up ? s.isUp : s.sheet != nil }
            #expect(s.sheet != nil && s.said.hand == nil)
            s.root.dismiss(animated: slides); try await until { s.said.hand != nil }
            #expect(s.said.hand == .no); try await until { s.page == nil }; #expect(s.page == nil)
        }
    }
    /// The same in the app's own way: For you is a SwiftUI sheet, put away or swapped for another by what a notification opens.
    @Observable final class Over { struct Page: Identifiable { let id: String }; var page: Page? = Page(id: "a") }
    private struct Under: View { @Bindable var over: Over; var body: some View { Color.clear.sheet(item: $over.page) { Text($0.id) } } }
    @Test(arguments: [nil, "b"]) func itEndsWhenForYouIsPutAway(_ next: String?) async throws {
        let over = Over()
        try await shown(UIHostingController(rootView: Under(over: over))) { s in
            try await until { s.page?.isBeingPresented == false }
            try s.ask(); try await until { s.isUp }
            #expect(s.isUp && s.said.hand == nil)
            over.page = next.map(Over.Page.init); try await until { s.said.hand != nil }
            #expect(s.said.hand == .no)
        }
    }
} }
