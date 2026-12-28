import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The one box: words, pictures, the camera and files, up to four at a time. A new idea, a reply and an answer's notes all
/// use it, and it sends nothing itself.
struct Composer: View {
    @Environment(Board.self) private var board
    @Bindable var draft: Draft
    let prompt: String
    var most = 4000
    /// Nothing can be sent now: an answer is on its way, or one is awaited.
    var busy = false
    var files = true
    /// Files can go with no words. The board takes that in a reply only: an answer and a new idea need some.
    var alone = false
    /// The send button's word, and the box's edge while it has the keyboard.
    var say = "Send"
    var edge = Color.ink
    /// The keyboard's look, where the box is on a ground that isn't the page's.
    var keys: ColorScheme?
    let send: () -> Void
    @FocusState.Binding var typing: Bool

    @Environment(\.self) private var around
    @State private var picking: Way?
    @State private var photos: [PhotosPickerItem] = []
    private enum Way: String, Identifiable { case photos, camera, files; var id: String { rawValue } }

    static func canSend(_ draft: Draft, most: Int, alone: Bool = false) -> Bool { !(alone ? draft.isEmpty : draft.words.isEmpty) && draft.isReady && draft.words.utf16.count <= most }

    var body: some View {
        let can = Self.canSend(draft, most: most, alone: alone) && !busy
        VStack(alignment: .leading, spacing: 8) {
            if let line { Text(line).font(.inter(13)).foregroundStyle(draft.refused != nil || over > 0 ? Color.red : .muted).fixedSize(horizontal: false, vertical: true) }
            VStack(alignment: .leading, spacing: 0) {
                if !draft.attached.isEmpty { strip }
                HStack(alignment: .bottom, spacing: 0) {
                    if files { add }
                    TextField("", text: $draft.text, prompt: Text(prompt).foregroundStyle(Color.faint.resolve(in: around)), axis: .vertical).font(.inter(16)).foregroundStyle(Color.ink.resolve(in: around)).tint(Color.ink.resolve(in: around))
                        .lineLimit(1...6).focused($typing).padding(.vertical, 12).padding(.leading, files ? 0 : 11).accessibilityLabel(prompt)
                        .environment(\.colorScheme, keys ?? around.colorScheme) // the keyboard takes it from the field
                    Button(action: send) { Icon("arrow-up", 20) }.buttonStyle(SendSquare()).disabled(!can).accessibilityLabel(say)
                }
            }
            .padding(3)
            .background(Color.card, in: .rect(cornerRadius: 14)).overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(typing ? edge : .lineStrong, lineWidth: typing ? 1.5 : 1) }
        }
        .photosPicker(isPresented: showing(.photos), selection: $photos, maxSelectionCount: max(1, Draft.most - draft.attached.count), matching: .images)
        .onChange(of: photos) { let picked = photos; photos = []; take(picked) }
        .fullScreenCover(isPresented: showing(.camera)) { Camera { shot in if let shot { take(shot) } }.ignoresSafeArea() }
        .covers(picking != nil)
        .fileImporter(isPresented: showing(.files), allowedContentTypes: Self.types, allowsMultipleSelection: true) { if case let .success(urls) = $0 { open(urls) } }
    }

    static let types: [UTType] = [.png, .jpeg, .webP, .heic, .svg, .plainText] + [UTType(filenameExtension: "md")].compactMap { $0 }
    private var over: Int { draft.words.utf16.count - most }
    private var line: String? {
        draft.refused ?? (over > 0 ? "\(over) over the \(most.formatted()) characters it can take." : draft.isSending ? "Waiting for the \(draft.attached.count == 1 ? "file" : "files") to get there." : !alone && !draft.attached.isEmpty && draft.words.isEmpty ? "Write something to go with \(draft.attached.count == 1 ? "it" : "them")." : nil)
    }
    private func showing(_ way: Way) -> Binding<Bool> { Binding { picking == way } set: { if !$0, picking == way { picking = nil } } }

    private var add: some View {
        Menu {
            Button("Photos") { picking = .photos }
            Button("Camera") { if Camera.allowed { picking = .camera } else { draft.refused = "Ringmaster can’t use the camera. Allow it in the phone’s Settings." } }
            Button("Files") { picking = .files }
        } label: { Icon("plus", 20).foregroundStyle(Color.muted).frame(width: 44, height: 44).contentShape(.rect) }
            .disabled(draft.full || busy).opacity(draft.full ? 0.35 : 1).accessibilityLabel("Add a picture or a file")
    }
    private var strip: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) { ForEach(draft.attached) { chip($0) } }.padding(.horizontal, 9).padding(.top, 9).padding(.bottom, 3)
        }
        .scrollIndicators(.hidden)
    }
    private func chip(_ a: Draft.Attached) -> some View {
        let failed = if case .failed = a.at { true } else { false }
        return Group {
            if let picture = a.picture { Image(uiImage: picture).resizable().scaledToFill() } else {
                VStack(spacing: 4) { if a.at == .sending { ProgressView().controlSize(.small).tint(.ink).frame(height: 18) } else { Icon("file", 18) }; Text(a.name).font(.inter(10)).lineLimit(1).truncationMode(.middle).padding(.horizontal, 4) }.foregroundStyle(Color.muted).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.component)
            }
        }
        .frame(width: 64, height: 64).opacity(a.at == .sending && a.picture != nil ? 0.45 : 1)
        .overlay { if a.at == .sending, a.picture != nil { ProgressView().tint(.ink) } }
        .clipShape(.rect(cornerRadius: 8)).overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(failed ? Color.red : .line, lineWidth: failed ? 1.5 : 1) }
        .overlay(alignment: .topTrailing) {
            Button { draft.remove(a.id) } label: { Icon("x", 12).foregroundStyle(Color.onMain).frame(width: 20, height: 20).background(Color.main, in: .circle).frame(width: 44, height: 44, alignment: .topTrailing).contentShape(.rect) }
                .buttonStyle(.plain).offset(x: 6, y: -6).accessibilityLabel("Remove \(a.name)")
        }
        .accessibilityElement(children: .contain).accessibilityLabel(a.name + (failed ? ", didn’t go" : a.at == .sending ? ", on its way" : ""))
    }

    private func take(_ picked: [PhotosPickerItem]) {
        guard !picked.isEmpty else { return }
        let draft = draft, source = board.answers, held = draft.hold(picked.indices.map { "Picture \($0 + 1)" })
        Task { for (id, item) in zip(held, picked) { await draft.fill(id, try? await item.loadTransferable(type: Data.self), to: source) } }
    }
    private func take(_ shot: UIImage) {
        let draft = draft, source = board.answers
        guard let id = draft.hold(["Photo"]).first else { return }
        Task { await draft.fill(id, shot.jpegData(compressionQuality: 0.95), to: source) }
    }
    private func open(_ urls: [URL]) {
        let draft = draft, source = board.answers
        for (id, url) in zip(draft.hold(urls.map(\.lastPathComponent)), urls) { let data = Self.read(url); Task { await draft.fill(id, data, to: source) } }
    }
    private static func read(_ url: URL) -> Data? {
        let mine = url.startAccessingSecurityScopedResource()
        defer { if mine { url.stopAccessingSecurityScopedResource() } }
        // the size first: a film picked by mistake isn't read whole
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size < 60 * 1024 * 1024 else { return nil }
        return try? Data(contentsOf: url)
    }
}

/// The send arrow on its square. It has colours of its own for when it can't send: `.plain` fades a disabled button, and
/// the arrow was lost in its square.
private struct SendSquare: ButtonStyle {
    @Environment(\.isEnabled) private var on
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(on ? Color.onMain : .onMainOff).frame(width: 36, height: 36).background(on ? Color.main : .mainOff, in: .rect(cornerRadius: 8))
            .opacity(configuration.isPressed ? 0.75 : 1).frame(width: 44, height: 44).contentShape(.rect)
    }
}

/// The phone's camera, for one photo. A simulator has none, so there it gives a drawn picture at once.
struct Camera: UIViewControllerRepresentable {
    @Environment(\.dismiss) private var dismiss
    let took: (UIImage?) -> Void

    static var allowed: Bool { ![.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .video)) }

    func makeCoordinator() -> Taker { Taker { image in took(image); dismiss() } }
    func makeUIViewController(context: Context) -> UIViewController {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            let taker = context.coordinator
            Task { @MainActor in taker.done(Self.drawn) }
            return UIViewController()
        }
        let camera = UIImagePickerController()
        camera.sourceType = .camera; camera.delegate = context.coordinator
        return camera
    }
    func updateUIViewController(_: UIViewController, context _: Context) {}

    static var drawn: UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 600, height: 800)).image { c in
            UIColor(red: 0.62, green: 0.75, blue: 0.85, alpha: 1).setFill(); c.fill(CGRect(x: 0, y: 0, width: 600, height: 800))
            UIColor(red: 0.29, green: 0.39, blue: 0.3, alpha: 1).setFill()
            let hill = UIBezierPath(); hill.move(to: CGPoint(x: 0, y: 560)); hill.addLine(to: CGPoint(x: 260, y: 300)); hill.addLine(to: CGPoint(x: 420, y: 480)); hill.addLine(to: CGPoint(x: 600, y: 380)); hill.addLine(to: CGPoint(x: 600, y: 800)); hill.addLine(to: CGPoint(x: 0, y: 800)); hill.fill()
        }
    }

    final class Taker: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }
        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) { done(info[.originalImage] as? UIImage) }
        func imagePickerControllerDidCancel(_: UIImagePickerController) { done(nil) }
    }
}
