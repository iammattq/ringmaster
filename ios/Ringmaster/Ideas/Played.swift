#if DEBUG
import SwiftUI

/// What the pictures and recordings press, since nothing can press the Mac's simulator: `-fill note|box` writes in the box
/// (box: with a picture, a camera shot and a file too), `-press <n>` answers with that choice, `-demo answer` answers a
/// decide, a look and a run. An answer goes through what a finger would press; words and files go straight in the draft,
/// past the keyboard, the + menu and iOS's pickers.
@MainActor
enum Played {
    static func fill(_ draft: Draft, _ words: String, files: Bool, _ board: Board) async {
        draft.text = words
        guard files, let source = board.answers else { return }
        if let map = try? await source.file(BoardFile(path: "sample/map-after.png", from: .item), project: board.project) { await draft.add(map, name: "Map", to: source) }
        if let shot = Camera.drawn.jpegData(compressionQuality: 0.95) { await draft.add(shot, name: "Photo", to: source) }
        await draft.add(Data("Ridge path, 24 December\nThe line is hard to see on snow.\n".utf8), name: "notes.txt", to: source)
    }

    static func stack(_ desk: Desk, _ board: Board, on: () -> String?, press: (ForYouItem.Choice, ForYouItem) -> Void) async {
        func now() -> (ForYouItem, Draft)? { desk.left(board).first { $0.id == on() }.map { ($0, desk.draft($0.id, in: board.project)) } }
        func choose(_ i: Int) { if let (item, _) = now(), item.choices.indices.contains(i) { press(item.choices[i], item) } }
        if Launch.text("demo") == "answer" {
            await wait(3.6)
            if let (_, d) = now() { await fill(d, "Tell people before it happens.", files: false, board) }
            await wait(1); choose(0); await wait(2)
            choose(0); await wait(1.6)
            if let (_, d) = now() { await fill(d, "The dashed line is hard to see on snow.", files: true, board) }
            await wait(1.4); choose(1); await wait(2.2)
            choose(0); await wait(1)
            return
        }
        if Launch.text("demo") == "sign-in" { await wait(2); choose(0); await wait(7.5); choose(0); return }
        if let (_, d) = now(), !Launch.text("fill").isEmpty { await fill(d, "The dashed line is hard to see on snow.", files: Launch.text("fill") == "box", board) }
        if let i = Int(Launch.text("press")) { choose(i) }
    }
    private static func wait(_ s: Double) async { try? await Task.sleep(for: .seconds(s)) }
}
#endif
