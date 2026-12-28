import Foundation
import Security

/// Versions of this app before T1087 made a key of their own in the phone's chip, one for each board, to sign approvals.
/// Nothing asks for one now, so what is there is deleted once, quietly, at the first start.
enum OldKey {
    static let mark = "press-key-gone"
    static let tag = "ringmaster.press."

    /// Marked as done only when nothing is left; otherwise the next start tries again. Call it on an unlocked phone: while it is locked the keys don't show.
    static func remove(_ kept: UserDefaults = .standard, find: () -> (status: OSStatus, tags: [Data]) = tags, delete: (Data) -> OSStatus = delete) {
        guard !kept.bool(forKey: mark) else { return }
        let found = find()
        guard found.status == errSecSuccess || found.status == errSecItemNotFound else { return }
        let old = found.tags.filter { $0.starts(with: Data(tag.utf8)) }
        if old.map(delete).allSatisfy({ $0 == errSecSuccess || $0 == errSecItemNotFound }) { kept.set(true, forKey: mark) }
    }

    /// The names of all keys this app has: the board's is part of its key's, and the app may have forgotten that board since.
    private static func tags() -> (status: OSStatus, tags: [Data]) {
        var found: CFTypeRef?
        let status = SecItemCopyMatching([kSecClass: kSecClassKey, kSecReturnAttributes: true, kSecMatchLimit: kSecMatchLimitAll] as CFDictionary, &found)
        return (status, (found as? [[String: Any]] ?? []).compactMap { $0[kSecAttrApplicationTag as String] as? Data })
    }
    private static func delete(_ tag: Data) -> OSStatus { SecItemDelete([kSecClass: kSecClassKey, kSecAttrApplicationTag: tag] as CFDictionary) }
}
