import Foundation

/// The sample board in the states a map can be in: "busy", "stopped" and "fold" (map-states.json, each laid over
/// sample-state.json; one `on` another changes only what it names, and null takes that out), for the tests and pictures.
enum MapSample {
    static func state(_ name: String) -> BoardState? {
        func read(_ file: String) -> [String: Any]? {
            Bundle.main.url(forResource: file, withExtension: "json").flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
        func change(_ old: [String: Any], _ new: [String: Any]) -> [String: Any] {
            new.reduce(into: old) { all, one in
                if let parts = one.value as? [String: Any], let was = all[one.key] as? [String: Any] { all[one.key] = change(was, parts) } else { all[one.key] = one.value is NSNull ? nil : one.value }
            }
        }
        guard let base = read("sample-state"), let states = read("map-states") as? [String: [String: Any]], var over = states[name] else { return nil }
        if let on = over.removeValue(forKey: "on") as? String { over = change(states[on] ?? [:], over) }
        guard let data = try? JSONSerialization.data(withJSONObject: base.merging(over) { $1 }) else { return nil }
        return try? JSONDecoder().decode(BoardState.self, from: data)
    }
}
