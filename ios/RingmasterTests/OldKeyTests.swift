import Foundation
import Security
import Testing
@testable import Ringmaster

/// The key an earlier version made goes once (T1087).
struct OldKeyTests {
    private let kept = UserDefaults(suiteName: "old-key.\(UUID())")!
    private let press = Data("ringmaster.press.tower.example.ts.net".utf8), other = Data("something.else".utf8)

    @Test func itGoesOnceAndNothingElseDoes() {
        var asked = 0, deleted: [Data] = []
        for _ in 1...2 { OldKey.remove(kept, find: { asked += 1; return (errSecSuccess, [press, other]) }, delete: { deleted.append($0); return errSecSuccess }) }
        #expect(asked == 1 && deleted == [press])
    }
    @Test func aPhoneWithoutOneIsAskedOnce() {
        var asked = 0
        for _ in 1...2 { OldKey.remove(kept, find: { asked += 1; return (errSecItemNotFound, []) }, delete: { _ in Issue.record("nothing to delete"); return errSecSuccess }) }
        #expect(asked == 1)
    }
    @Test(arguments: [(errSecInteractionNotAllowed, errSecSuccess), (errSecSuccess, errSecInteractionNotAllowed)])
    func whatDidntWorkIsTriedAtTheNextStart(finding: OSStatus, deleting: OSStatus) {
        OldKey.remove(kept, find: { (finding, finding == errSecSuccess ? [press] : []) }, delete: { _ in deleting })
        var deleted: [Data] = []
        OldKey.remove(kept, find: { (errSecSuccess, [press]) }, delete: { deleted.append($0); return errSecSuccess })
        #expect(deleted == [press])
    }
}
