import Foundation

/// The board's address, from the code `ringmaster phone` shows (`https://<computer>.<network>.ts.net/pair#<code>`) or typed.
struct BoardAddress: Equatable, Sendable {
    let host: String
    /// The one-time code, when the address was scanned: never kept.
    var code: String?

    /// Only a host name over https: anything else (another scheme, a path to elsewhere, a user name, a port) isn't an address
    /// `ringmaster phone` gives.
    init?(_ text: String) {
        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !typed.isEmpty, let url = URLComponents(string: typed.contains("://") ? typed : "https://" + typed),
              url.scheme?.lowercased() == "https", url.user == nil, url.password == nil, url.port == nil, url.query == nil,
              let host = url.host?.lowercased(), host.contains("."), host.wholeMatch(of: /[a-z0-9]([a-z0-9.-]*[a-z0-9])?/) != nil,
              ["", "/", "/pair"].contains(url.path) else { return nil }
        self.host = host
        code = url.path == "/pair" ? url.fragment.flatMap { $0.isEmpty ? nil : $0 } : nil
    }

    /// "studio" for studio.example.ts.net, until the board says its own name
    var computer: String { String(host.prefix { $0 != "." }) }

    func url(_ path: String, _ query: [URLQueryItem] = [], socket: Bool = false) -> URL {
        var c = URLComponents()
        c.scheme = socket ? "wss" : "https"; c.host = host; c.path = path
        if !query.isEmpty { c.queryItems = query }
        return c.url!
    }
}
