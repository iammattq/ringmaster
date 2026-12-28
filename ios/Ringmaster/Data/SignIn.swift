import Foundation
import Security

// The board lets the app in by a token of its own (core/board/server.mjs `x-board-app`): `ringmaster phone`'s one-time code
// is traded for it once, and it goes in a header with every request after that. The app never pretends to be a browser: no
// made-up Origin, no cookie taken from Safari. That token lets it in, and lets it answer; a new computer joins on the board's page, with a key the app never has.
protocol SignIn: Sendable {
    /// Adds what says "this phone is approved" to a request.
    func authorize(_ request: inout URLRequest) async throws
    /// Trades a one-time code for this phone's approval.
    func pair(code: String, at address: BoardAddress) async throws
}

struct AppSignIn: SignIn {
    static let header = "x-board-app"
    var tokens: any TokenStore = Keychain()
    var session: URLSession = LiveSource.plain

    /// Each board's token goes to that board's own name over https and nowhere else, so a code that leads to another
    /// computer gets nothing.
    func authorize(_ request: inout URLRequest) async throws {
        guard let url = request.url, url.scheme == "https" || url.scheme == "wss", url.port == nil, let host = url.host()?.lowercased() else { return }
        if let token = try tokens.token(for: host) { request.setValue(token, forHTTPHeaderField: Self.header) }
    }

    func pair(code: String, at address: BoardAddress) async throws {
        struct Ask: Encodable { let code: String; let app = true }
        struct Paired: Decodable { var token: String?; var error: String? }
        var request = URLRequest(url: address.url("/api/pair"), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(Ask(code: code))
        try await authorize(&request) // approved here before: the board replaces that approval
        let (data, http) = try await LiveSource.reply(to: request, on: session)
        let paired = try? JSONDecoder().decode(Paired.self, from: data)
        if http.statusCode == 403, let words = paired?.error { throw BoardError.refused(words) } // a code that is wrong, old or used
        let _: Paired = try LiveSource.read(data, http)
        // a board from before the app takes the code and gives a browser's cookie, which is no use here
        guard let token = paired?.token, token.wholeMatch(of: /[A-Za-z0-9_-]{43}/) != nil else {
            throw BoardError.refused("Ringmaster on \(address.computer) is too old for this app. Update it, then scan a new code.")
        }
        try tokens.keep(token, for: address.host)
    }
}

/// Where each board's token is kept, by the board's host name.
protocol TokenStore: Sendable {
    /// nil when there is none. It throws when it can't tell, so a locked phone never looks like a removed one.
    func token(for host: String) throws -> String?
    func keep(_ token: String, for host: String) throws
    func forget(_ host: String)
}

/// The iOS Keychain. A token stays on this phone: in no backup, on no other device.
struct Keychain: TokenStore {
    private func item(_ host: String) -> [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "ringmaster.board", kSecAttrAccount: host] }

    func token(for host: String) throws -> String? {
        var found: CFTypeRef?
        let status = SecItemCopyMatching(item(host).merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 } as CFDictionary, &found)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = found as? Data else { throw BoardError.phone("It couldn’t be read from the Keychain (\(status)).") }
        return String(decoding: data, as: UTF8.self)
    }
    func keep(_ token: String, for host: String) throws {
        let value: [CFString: Any] = [kSecValueData: Data(token.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(item(host) as CFDictionary, value as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(item(host).merging(value) { $1 } as CFDictionary, nil) }
        guard status == errSecSuccess else { throw BoardError.phone("It couldn’t be saved in the Keychain (\(status)).") }
    }
    func forget(_ host: String) { SecItemDelete(item(host) as CFDictionary) }
}
