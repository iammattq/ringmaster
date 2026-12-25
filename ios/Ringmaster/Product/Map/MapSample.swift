import Foundation

/// The sample board in the states a map can be in: "busy", "stopped" and "fold" (map-states.json, each laid over sample-state.json), for the tests and pictures.
enum MapSample {
    static func state(_ name: String) -> BoardState? {
        func read(_ file: String) -> [String: Any]? {
            Bundle.main.url(forResource: file, withExtension: "json").flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
        guard let base = read("sample-state"), let over = read("map-states")?[name] as? [String: Any],
              let data = try? JSONSerialization.data(withJSONObject: base.merging(over) { $1 }) else { return nil }
        return try? JSONDecoder().decode(BoardState.self, from: data)
    }
}
