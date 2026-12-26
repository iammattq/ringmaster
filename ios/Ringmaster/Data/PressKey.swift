import CryptoKit
import Foundation
import LocalAuthentication
import Security

// This phone's own key for approvals (T1013). It is made in the iPhone's secure chip and never leaves it: the app can only
// ask the chip to sign, and the chip asks for Face ID each time. A board counts it once its owner has saved it there as root
// (core/press-sign.mjs), and only for the address it was made for. The board can't tell that the chip holds it or that Face
// ID was asked: it sees a signature by the saved key, no more.

/// The half of a key that the board gets.
struct PressKey: Equatable, Sendable {
    let id: String, publicKey: String
    /// Face ID was set up again since it was made, so the chip signs with it no more.
    var changed = false

    init(_ key: P256.Signing.PublicKey, changed: Bool = false) {
        let der = key.derRepresentation
        publicKey = der.base64url; id = Data(SHA256.hash(data: der)).base64url; self.changed = changed
    }
    /// What tells it from any other: worked out here, so that a key swapped on its way to the board shows (press-touch.mjs codeOf).
    var code: String {
        let hex = SHA256.hash(data: Data("\(id).\(publicKey)".utf8)).prefix(8).map { String(format: "%02X", $0) }
        return stride(from: 0, to: hex.count, by: 2).map { hex[$0] + hex[$0 + 1] }.joined(separator: " ")
    }
    /// What it signs for a press, as core/press-sign.mjs appMessage has it: nothing a passkey or another board's key signs is the same.
    static func message(board: String, payload: String) -> Data { Data("ringmaster.app-press.v1\n\(board)\n\(payload)".utf8) }
}

/// Why nothing was signed or made.
enum KeyTrouble: Error, Equatable {
    /// Face ID was closed, by the designer or by iOS: they can try again.
    case cancelled
    case failed(String)

    init(_ error: Error) {
        let e = error as NSError
        let gone = [LAError.userCancel, .appCancel, .systemCancel, .userFallback].map(\.rawValue)
        self = e.domain == LAErrorDomain && gone.contains(e.code) || e.domain == NSOSStatusErrorDomain && e.code == Int(errSecUserCanceled) ? .cancelled : .failed(e.localizedDescription)
    }
}

/// Where a phone's keys are, one for each board, by its host name.
protocol PressKeys: Sendable {
    /// nil when there is none, or none that can be read now.
    func key(for host: String) -> PressKey?
    /// Makes a key, in the place of the one before.
    func make(for host: String) throws -> PressKey
    func forget(_ host: String)
    /// Asks for Face ID, every time, and signs. `reason` is what iOS shows with it.
    func sign(_ message: Data, for host: String, reason: String) async throws -> Data
}

/// The phone's own: the secure chip, or in the simulator, which has none, a stand-in.
enum PhoneKeys {
    #if targetEnvironment(simulator)
    static let here: any PressKeys = StandInKeys()
    #else
    static let here: any PressKeys = ChipKeys()
    #endif
    /// Face ID can be used now, or why not.
    static func ready() throws {
        guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            throw KeyTrouble.failed("Face ID isn’t ready for this app. Set it up, or let Ringmaster use it, in iOS Settings.")
        }
    }
}

struct ChipKeys: PressKeys {
    private func item(_ host: String) -> [String: Any] {
        [kSecClass as String: kSecClassKey, kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave, kSecAttrApplicationTag as String: Data("ringmaster.press.\(host)".utf8)]
    }
    /// The faces and fingers the phone knows, as iOS sums them up.
    private var faces: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        return context.domainState.biometry.stateHash?.base64url ?? ""
    }
    private func find(_ host: String, _ context: LAContext? = nil) -> (key: SecKey, faces: String)? {
        var query = item(host).merging([kSecReturnRef as String: true, kSecReturnAttributes as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { $1 }
        if let context { query[kSecUseAuthenticationContext as String] = context }
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let has = found as? [String: Any], let ref = has[kSecValueRef as String] else { return nil }
        return (ref as! SecKey, has[kSecAttrLabel as String] as? String ?? "")
    }
    private func open(_ key: SecKey, changed: Bool) -> PressKey? {
        guard let key = SecKeyCopyPublicKey(key), let point = SecKeyCopyExternalRepresentation(key, nil) as Data? else { return nil }
        return (try? P256.Signing.PublicKey(x963Representation: point)).map { PressKey($0, changed: changed) }
    }

    func key(for host: String) -> PressKey? {
        guard let its = find(host) else { return nil }
        let now = faces
        return open(its.key, changed: !its.faces.isEmpty && !now.isEmpty && its.faces != now)
    }
    func make(for host: String) throws -> PressKey {
        try PhoneKeys.ready()
        // only while this phone is unlocked, never in a backup, and dead once a face or a finger is added or Face ID is reset
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], &error) else { throw Self.why(error) }
        let kept: [String: Any] = [kSecAttrIsPermanent as String: true, kSecAttrApplicationTag as String: Data("ringmaster.press.\(host)".utf8), kSecAttrLabel as String: faces, kSecAttrAccessControl as String: access]
        forget(host)
        guard let key = SecKeyCreateRandomKey([kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeySizeInBits as String: 256, kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave, kSecPrivateKeyAttrs as String: kept] as CFDictionary, &error) else { throw Self.why(error) }
        guard let made = open(key, changed: false) else { throw KeyTrouble.failed("The key can’t be read.") }
        return made
    }
    func forget(_ host: String) { SecItemDelete(item(host) as CFDictionary) }
    func sign(_ message: Data, for host: String, reason: String) async throws -> Data {
        // off the main thread: it waits there for Face ID
        try await Task.detached {
            let context = LAContext() // a new one each time, so one look at the phone never signs twice
            context.localizedReason = reason
            guard let key = find(host, context)?.key else { throw KeyTrouble.failed("This phone’s key is gone.") }
            var error: Unmanaged<CFError>?
            guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, message as CFData, &error) as Data? else { throw Self.why(error) }
            return signature
        }.value
    }
    private static func why(_ error: Unmanaged<CFError>?) -> KeyTrouble { error.map { KeyTrouble($0.takeRetainedValue() as Error) } ?? .failed("The iPhone doesn’t say why.") }
}

#if targetEnvironment(simulator)
/// The simulator has no secure chip: a key in the app's own settings, with the simulator's Face ID asked before it signs. It
/// is in no build for a phone.
struct StandInKeys: PressKeys {
    private func name(_ host: String) -> String { "press.stand-in.\(host)" }
    private func find(_ host: String) -> P256.Signing.PrivateKey? { UserDefaults.standard.data(forKey: name(host)).flatMap { try? .init(rawRepresentation: $0) } }
    func key(for host: String) -> PressKey? { find(host).map { PressKey($0.publicKey) } }
    func make(for host: String) throws -> PressKey {
        try PhoneKeys.ready()
        let key = P256.Signing.PrivateKey()
        UserDefaults.standard.set(key.rawRepresentation, forKey: name(host))
        return PressKey(key.publicKey)
    }
    func forget(_ host: String) { UserDefaults.standard.removeObject(forKey: name(host)) }
    func sign(_ message: Data, for host: String, reason: String) async throws -> Data {
        guard let key = find(host) else { throw KeyTrouble.failed("This phone’s key is gone.") }
        do { _ = try await LAContext().evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) } catch { throw KeyTrouble(error) }
        return try key.signature(for: message).derRepresentation
    }
}
#endif

extension Data {
    var base64url: String { base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "") }
}
