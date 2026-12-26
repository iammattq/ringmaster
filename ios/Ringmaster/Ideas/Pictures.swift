import AVKit
import SwiftUI

/// A picture or a recording with its name, as a look shows them.
struct Shot: Identifiable, Hashable {
    var label: String; var file: BoardFile
    var id: String { label + file.path }
    var ext: String { (file.path as NSString).pathExtension.lowercased() }
    var isRecording: Bool { ["mp4", "mov", "webm"].contains(ext) }
    /// Drawn or played by the phone itself. The others open on the board's page.
    var plays: Bool { ["mp4", "mov"].contains(ext) }
    var isDrawn: Bool { ["png", "jpg", "jpeg", "webp", "avif", "heic", "gif"].contains(ext) }

    /// A path the board can read, from what an item says: never a page.
    static func path(_ s: String?) -> String? {
        guard let s, !s.isEmpty, !s.lowercased().hasPrefix("http") else { return nil }
        guard ["png", "jpg", "jpeg", "webp", "gif", "avif", "svg", "mp4", "mov", "webm"].contains((s as NSString).pathExtension.lowercased()) else { return nil }
        return s.hasPrefix("file://") ? (URL(string: s)?.path ?? s) : s
    }
    static func of(_ look: Look) -> [Shot] {
        let against = look.reference == true ? "Reference" : look.noBefore == nil ? "Before" : "Target"
        let named = [("After", look.screenshot), ("Phone", look.phone), ("Still", look.still), (against, look.target), ("Recording", look.recording)]
        return unique(named.compactMap { name, at in path(at).map { Shot(label: name, file: .init(path: $0, from: .item)) } } + of(look.links))
    }
    static func of(_ links: [Link]?) -> [Shot] { (links ?? []).compactMap { l in path(l.url).map { Shot(label: l.name, file: .init(path: $0, from: .item)) } } }
    static func sent(_ images: [String]?) -> [Shot] { (images ?? []).map { Shot(label: "Attached", file: .init(path: $0, from: .attachment)) } }
    private static func unique(_ all: [Shot]) -> [Shot] { var seen: Set<String> = []; return all.filter { seen.insert($0.file.path).inserted } }
}

/// Reads a picture from the board, each time it is shown: one taken again keeps its path, and a look is never approved
/// from the picture before it.
@MainActor
func picture(_ file: BoardFile, _ board: Board) async throws -> UIImage {
    guard let source = board.answers else { throw BoardError.notRunning }
    let data = try await source.file(file, project: board.project)
    guard let image = await Task.detached(operation: { UIImage(data: data)?.preparingForDisplay() }).value else { throw BoardError.notRingmaster }
    return image
}

/// An item's pictures in a row, the first the largest; a tap opens them full screen to compare.
struct Shots: View {
    @Environment(Board.self) private var board
    @Environment(\.openURL) private var openURL
    let shots: [Shot]
    var item: String?
    var small = false
    @State private var open: Shot?
    var body: some View {
        let wide = shots.count == 1 && !small
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 10) {
                ForEach(shots) { shot in
                    Button { if shot.isDrawn || shot.plays { open = shot } else { openURL(board.page(item)) } } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            Thumb(shot: shot, rev: item.flatMap { board.state?.cardRevs?[$0] }).frame(height: small ? 88 : wide ? 230 : 200).clipShape(.rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Color.line) }
                            if !small { Text(shot.label).font(.inter(12, .medium)).foregroundStyle(Color.muted) }
                        }
                    }
                    .buttonStyle(.plain).accessibilityLabel(shot.isRecording ? "Play \(shot.label)" : "Open \(shot.label)")
                }
            }
        }
        .scrollIndicators(.hidden).scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .fullScreenCover(item: $open) { PictureViewer(shots: shots.filter { $0.isDrawn || $0.plays }, at: $0.id) }
        .covers(open != nil)
    }
}

private struct Thumb: View {
    @Environment(Board.self) private var board
    let shot: Shot
    /// The item's wording: read again when the item changes while it is open.
    let rev: String?
    @State private var image: UIImage?
    @State private var failed = false
    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit() } else {
                VStack(spacing: 8) {
                    if shot.isDrawn, !failed { ProgressView().tint(.muted) } else { Icon(shot.isRecording ? "play" : "file", 22); Text(failed ? "Couldn’t be read" : shot.isRecording ? "Play" : "On the board").font(.inter(12)) }
                }
                .foregroundStyle(Color.muted).frame(maxHeight: .infinity).frame(width: 130).background(Color.component)
            }
        }
        .task(id: [shot.id, rev]) {
            guard shot.isDrawn else { return }
            do { image = try await picture(shot.file, board); failed = false } catch { if !Task.isCancelled { image = nil; failed = true } }
        }
    }
}

struct PictureViewer: View {
    @Environment(\.dismiss) private var dismiss
    let shots: [Shot]
    @State var at: String
    var body: some View {
        TabView(selection: $at) { ForEach(shots) { shot in Group { if shot.plays { Recording(shot: shot) } else { Full(shot: shot) } }.tag(shot.id) } }
            .tabViewStyle(.page(indexDisplayMode: .never)).ignoresSafeArea().background(Color.black.ignoresSafeArea())
            .overlay(alignment: .top) {
                HStack {
                    Text(shots.first { $0.id == at }?.label ?? "").font(.inter(16, .semibold))
                    if shots.count > 1 { Text("\((shots.firstIndex { $0.id == at } ?? 0) + 1) of \(shots.count)").font(.inter(14)).monospacedDigit().opacity(0.75) }
                    Spacer()
                    Button { dismiss() } label: { Icon("x", 22).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("Close")
                }
                .foregroundStyle(.white).padding(.leading, 20).padding(.trailing, 8).background(Color.black.opacity(0.55).ignoresSafeArea())
            }
            .environment(\.colorScheme, .dark)
    }
}

private struct Full: View {
    @Environment(Board.self) private var board
    let shot: Shot
    @State private var image: UIImage?
    @State private var failed = false
    var body: some View {
        Group { if let image { Zooming(image: image) } else if failed { Text("This picture couldn’t be read.").font(.inter(15)).foregroundStyle(.white) } else { ProgressView().tint(.white) } }
            .frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityElement().accessibilityLabel(shot.label).accessibilityAddTraits(.isImage)
            .task { do { image = try await picture(shot.file, board) } catch { failed = !Task.isCancelled } }
    }
}

/// Pinch and double tap, as Photos does them.
private struct Zooming: UIViewRepresentable {
    let image: UIImage
    func makeCoordinator() -> Keeper { Keeper() }
    func makeUIView(context: Context) -> UIScrollView {
        let scroll = UIScrollView(), view = context.coordinator.view
        view.image = image; view.contentMode = .scaleAspectFit; view.frame = scroll.bounds; view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        scroll.addSubview(view)
        scroll.maximumZoomScale = 6; scroll.delegate = context.coordinator; scroll.showsVerticalScrollIndicator = false; scroll.showsHorizontalScrollIndicator = false; scroll.contentInsetAdjustmentBehavior = .never
        let twice = UITapGestureRecognizer(target: context.coordinator, action: #selector(Keeper.twice(_:))); twice.numberOfTapsRequired = 2
        scroll.addGestureRecognizer(twice)
        return scroll
    }
    func updateUIView(_: UIScrollView, context _: Context) {}
    final class Keeper: NSObject, UIScrollViewDelegate {
        let view = UIImageView()
        func viewForZooming(in _: UIScrollView) -> UIView? { view }
        @objc func twice(_ tap: UITapGestureRecognizer) {
            guard let scroll = tap.view as? UIScrollView else { return }
            if scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: true) } else {
                let at = tap.location(in: view), size = CGSize(width: scroll.bounds.width / 3, height: scroll.bounds.height / 3)
                scroll.zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
            }
        }
    }
}

/// A recording is read whole and played from a file of its own, which goes when it closes.
private struct Recording: View {
    @Environment(Board.self) private var board
    let shot: Shot
    @State private var player: AVPlayer?
    @State private var file: URL?
    @State private var failed = false
    var body: some View {
        Group { if let player { VideoPlayer(player: player) } else if failed { Text("This recording couldn’t be read.").font(.inter(15)).foregroundStyle(.white) } else { ProgressView().tint(.white) } }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .task {
                guard player == nil, let source = board.answers else { return }
                do {
                    let data = try await source.file(shot.file, project: board.project), at = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString + "." + shot.ext)
                    try data.write(to: at, options: .completeFileProtection)
                    file = at; player = AVPlayer(url: at); player?.play()
                } catch { failed = !Task.isCancelled }
            }
            .onDisappear { player?.pause(); player = nil; if let file { try? FileManager.default.removeItem(at: file) }; file = nil }
    }
}

/// An item's links: only web pages open, in Safari. One to this computer itself can't be reached from a phone.
struct Links: View {
    @Environment(\.openURL) private var openURL
    let links: [Link]
    var body: some View {
        ForEach(Array(links.enumerated()), id: \.offset) { _, link in
            if let url = Self.web(link.url) {
                Button { openURL(url) } label: { HStack(spacing: 8) { Icon("external-link", 16); Text(link.name).lineLimit(1) } }.buttonStyle(BrandButton(kind: .outline))
            } else if link.url.lowercased().hasPrefix("http") {
                HStack(spacing: 8) { Icon("external-link", 16); Text("\(link.name): opens on your computer only") }.font(.inter(14)).foregroundStyle(Color.muted)
            }
        }
    }
    static func web(_ s: String) -> URL? {
        guard let url = URL(string: s), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host()?.lowercased(), !["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"].contains(host) else { return nil }
        return url
    }
}
