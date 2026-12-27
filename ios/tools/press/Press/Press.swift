import XCTest

/// Presses the simulator for a script on the Mac (ios/tools/push.sh), which can't: notifications belong to iOS, not to the
/// app. One test that does what the files in PRESS_DIR say, `<n>.do` holding "<verb> <where> <words>", and answers each in
/// `<n>.done`: "ok", or what wasn't there. `where` is app or ios. It isn't part of the app, and nothing ships with it.
final class Press: XCTestCase {
    private let ios = XCUIApplication(bundleIdentifier: "com.apple.springboard"), app = XCUIApplication(bundleIdentifier: "dev.ringmasterai.app")
    private var met: Set<XCUIApplication> = [], trouble = "", shown: CGRect?

    func testPresses() throws {
        let dir = URL(filePath: try XCTUnwrap(ProcessInfo.processInfo.environment["PRESS_DIR"]))
        try Data().write(to: dir.appending(path: "ready"))
        for n in 1... {
            let ask = dir.appending(path: "\(n).do")
            while !FileManager.default.fileExists(atPath: ask.path()) { Thread.sleep(forTimeInterval: 0.1) }
            let said = try String(contentsOf: ask, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
            if said == "end" { return }
            let parts = said.split(separator: " ", maxSplits: 2).map(String.init)
            let answer = does(parts[0], parts.count > 1 && parts[1] == "app" ? app : ios, parts.count > 2 ? parts[2] : "", dir)
            try Data(answer.utf8).write(to: dir.appending(path: "\(n).done"), options: .atomic)
        }
    }

    private func does(_ verb: String, _ there: XCUIApplication, _ words: String, _ dir: URL) -> String {
        switch verb {
        case "tap", "see":
            // iOS's own screen takes seconds to read, so it is read once a try, and pressed by where the words are
            let until = Date.now + 30
            var found: CGRect?
            repeat { found = spot(words, there); if found == nil { Thread.sleep(forTimeInterval: 0.3) } } while found == nil && .now < until
            guard let found else { return "nothing says \(words)\(trouble)" }
            let at = there.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: found.midX, dy: found.midY))
            if verb == "tap" { at.tap() }
        case "in", "gone": // "A clip on each corner|Approve": the button of the row that is named so. gone: until that row has none
            let parts = words.split(separator: "|").map(String.init), until = Date.now + 30
            guard parts.count == 2 else { return "in <row>|<button>" }
            repeat {
                let at = spot(parts[1], there, button: true, of: parts[0])
                if verb == "gone", at == nil, trouble.isEmpty, spot(parts[0], there) != nil { return "ok" }
                if verb == "in", let at { there.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: at.midX, dy: at.midY)).tap(); return "ok" }
                Thread.sleep(forTimeInterval: 0.3)
            } while .now < until
            return verb == "in" ? "no \(parts[1]) in \(parts[0])\(trouble)" : "\(parts[0]) still has \(parts[1])\(trouble)"
        case "write": there.typeText(words) // into the field that has the keyboard
        case "none": if spot(words, there, button: true) != nil { return "there is a button \(words)" }
        case "enter": // opens the app from a notification without buttons. A made press on one that is folded does nothing on a simulator, so it is unfolded with iOS's View first, as open does
            func at(_ r: CGRect, _ dx: CGFloat = 0) -> XCUICoordinate { ios.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: r.midX + dx, dy: r.midY)) }
            for go in 1...4 {
                if let note = spot(words, ios) { at(note).press(forDuration: 0.02, thenDragTo: at(note, -120)); Thread.sleep(forTimeInterval: 1) }
                if let view = spot("View", ios, button: true) { at(view).tap(); Thread.sleep(forTimeInterval: 2) }
                if let note = spot(words, ios) { at(note).tap() }
                if app.wait(for: .runningForeground, timeout: 6) { return "ok" }
                XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton")); Thread.sleep(forTimeInterval: 2)
            }
            return "\(words) never opened the app\(trouble)"
        case "type": // into the field beside the Send that open found. iOS folds an opened notification up after some ten seconds, so it isn't looked for again
            guard let send = shown else { return "nothing was opened" }
            there.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: send.minX - 150, dy: send.midY)).tap(); Thread.sleep(forTimeInterval: 0.5)
            there.typeText(words)
        case "show": // scrolls until the words are well on the screen
            for _ in 1...10 {
                if let at = spot(words, there), at.midY < 560 { return "ok" }
                let from = there.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7)); from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: 0, dy: -250)))
                Thread.sleep(forTimeInterval: 1.5)
            }
            return "\(words) never came\(trouble)"
        case "swipe": // "left 170 Kites": the row that says it, by so many points, slowly: far enough to the right and the row's first action is done
            let parts = words.split(separator: " ", maxSplits: 2).map(String.init), far = (parts.count == 3 ? Double(parts[1]) ?? 0 : 0) * (parts[0] == "left" ? -1 : 1)
            let until = Date.now + 30
            var row: CGRect?
            while far != 0, row == nil, .now < until { row = spot(parts[2], there); if row == nil { Thread.sleep(forTimeInterval: 0.3) } }
            guard let at = row else { return "nothing says \(words)\(trouble)" }
            let from = there.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: far < 0 ? there.frame.width - 50 : 50, dy: at.midY))
            from.press(forDuration: 0.05, thenDragTo: from.withOffset(CGVector(dx: far, dy: 0)), withVelocity: 500, thenHoldForDuration: 0.1); Thread.sleep(forTimeInterval: 0.6)
        case "lock": XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        case "open": // "D-12, Answer 1": opens the notification that says the first to its buttons, by swiping it left and pressing iOS's View. Holding it does the same on a phone, but a made press only slides it on a simulator
            let (item, button) = { ($0[0], $0[1]) }(words.components(separatedBy: ", "))
            func at(_ r: CGRect, _ dx: CGFloat = 0) -> XCUICoordinate { there.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: r.midX + dx, dy: r.midY)) }
            for go in 1...4 {
                if let note = spot(item, there) { at(note).press(forDuration: 0.02, thenDragTo: at(note, -120)); Thread.sleep(forTimeInterval: 1) }
                if let view = spot("View", there, button: true) { at(view).tap(); Thread.sleep(forTimeInterval: 1.5) }
                // a button still below the screen is on its way up, with the keyboard when there is a field: pressing it there misses
                let until = Date.now + 6
                repeat { shown = spot(button, there, button: true).flatMap { $0.maxY <= there.frame.height ? $0 : nil } } while shown == nil && .now < until
                if shown != nil { NSLog("press: \(item) opened at try \(go)"); return "ok" }
                if go < 4 { XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton")); Thread.sleep(forTimeInterval: 2) }
            }
            return "\(button) never showed\(trouble)"
        case "home": XCUIDevice.shared.press(.home)
        case "shot": do { try XCUIScreen.main.screenshot().pngRepresentation.write(to: dir.appending(path: words)) } catch { return "\(error)" }
        case "tree": do { try Data(there.debugDescription.utf8).write(to: dir.appending(path: words)) } catch { return "\(error)" }
        default: return "no such verb: \(verb)"
        }
        return "ok"
    }

    /// Where a button of that whole name is, else the first thing that says the words. An app that XCTest didn't start gives
    /// its screen only once something in it has been asked for.
    private func spot(_ words: String, _ there: XCUIApplication, button: Bool = false, of row: String? = nil) -> CGRect? {
        if !met.contains(there) { _ = there.buttons.firstMatch.exists }
        let all: any XCUIElementSnapshot
        do { all = try there.snapshot(); met.insert(there); trouble = "" } catch { trouble = " (\(error))"; return nil }
        var named: CGRect?, says: CGRect?
        func look(_ e: any XCUIElementSnapshot, _ within: Bool) {
            if named != nil { return }
            let within = within || (e.elementType != .button && e.label == row)
            if within, !e.frame.isEmpty {
                if e.elementType == .button, e.label == words { named = e.frame } else if says == nil, e.label.contains(words) || (e.value as? String)?.contains(words) == true { says = e.frame }
            }
            e.children.forEach { look($0, within) }
        }
        look(all, row == nil)
        return named ?? (button ? nil : says)
    }
}
