// The sample board's phones, computers and keys: all made up.
extension SamplePages {
    static let phones = Phones(host: "studio.example.ts.net", appleKey: true, devices: [
        .init(id: "p1", name: "iPhone app", added: "2026-12-24T08:12:00.000Z", seen: "2026-12-24T13:40:00.000Z", here: true, app: true, notify: true),
        .init(id: "p3", name: "iPhone", added: "2026-12-20T09:30:00.000Z", seen: "2026-12-24T11:05:00.000Z", here: false, notify: true, inApp: true),
        .init(id: "p2", name: "Old iPhone", added: "2026-11-02T10:00:00.000Z", seen: "2026-12-12T18:20:00.000Z", here: false),
    ])
    static let computers = Computers(computer: "studio", host: "studio.example.ts.net",
        checks: [.init(id: "tailscale", ok: true), .init(id: "phone", ok: true), .init(id: "passkey", ok: false, why: "No passkey is saved yet")],
        computers: [
            Computer(id: "pc", name: "PC", old: true, state: "busy", jobs: [.init(line: "tests, about 2 min left", project: "Trailhead"), .init(line: "captures, next in line", project: "Ledger")], projects: ["Trailhead", "Ledger"]),
            Computer(id: "mac", name: "Mac", state: "ready", jobs: [], projects: ["Fieldnotes"]),
        ])
    /// `mine`: how far this phone's own key has come, as `-key` says (SampleKeys).
    static func keys(_ mine: String) -> Keys {
        var all = keys
        let its = Keys.Key(id: SampleKeys.key.id, name: "iPhone app", origin: "https://studio.example.ts.net", code: SampleKeys.key.code, app: true)
        if mine == "waiting" { all.waiting.append(its) } else if !mine.isEmpty { all.keys.append(its) }
        return all
    }
    static let keys = Keys(state: "ok",
        keys: [.init(id: "k1", name: "USB key", origin: "http://localhost:4777", code: "4F7A 20C1 9B3E D586")],
        waiting: [.init(id: "k2", name: "iPhone", origin: "https://studio.example.ts.net", code: "9E0C 63D8 A17F 2B44")],
        open: [.init(key: "a1", id: "D-T14", title: "Merge the offline map", words: "Merge", why: "no key was saved then", pressed: true, branch: "feature/t14-offline-map")])
}
