import CryptoKit
import Foundation

/// The made-up board's key for this phone, so its pictures and tests need no chip and no Face ID. `-key waiting|saved|changed`
/// is how far it has come; without it the sample has none.
struct SampleKeys: PressKeys {
    var state = Launch.text("key")
    private static let own = try! P256.Signing.PrivateKey(rawRepresentation: Data(repeating: 7, count: 32))
    static let key = PressKey(own.publicKey)

    func key(for _: String) -> PressKey? { state.isEmpty ? nil : PressKey(Self.own.publicKey, changed: state == "changed") }
    func make(for _: String) -> PressKey { Self.key }
    func forget(_: String) {}
    func sign(_ message: Data, for _: String, reason _: String) async throws -> Data { try Self.own.signature(for: message).derRepresentation }
}
