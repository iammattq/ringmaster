import SwiftUI

/// What a press signs, word for word as it is signed, and Face ID to sign it (T1013). It comes over whatever is open: a chat, or
/// New. An approval of For you waits with the others instead (Product/Approvals.swift).
struct SignSheet: View {
    let signing: Signing
    let sign: () async throws -> Signed
    let done: (Hand) -> Void
    @State private var busy = false
    @State private var trouble: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(signing.lines.count == 1 ? "Sign this approval" : "Sign \(signing.lines.count) approvals").font(.inter(18, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                .padding(.horizontal, 20).padding(.top, 28)
            Text("In \(signing.project)").font(.inter(14)).foregroundStyle(Color.muted).lineLimit(1).truncationMode(.middle).padding(.horizontal, 20).padding(.top, 4)
            ScrollView {
                Rows { ForEach(Array(signing.lines.enumerated()), id: \.offset) { SignLine(line: $1) } }.padding(.horizontal, 20).padding(.vertical, 16)
            }
            .scrollBounceBehavior(.basedOnSize)
            VStack(spacing: 8) {
                if let trouble { Text(trouble).font(.inter(14)).foregroundStyle(Color.red).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 4) }
                Button(busy ? "Signing…" : "Sign with Face ID") { go() }.buttonStyle(BrandButton(wide: true))
                Button(trouble == nil ? "Not now" : "Finish in Safari") { done(trouble == nil ? .no : .page) }.buttonStyle(BrandButton(kind: .quiet, wide: true))
            }
            .disabled(busy).padding(.horizontal, 20).padding(.bottom, 12)
        }
        .background(Color.section).tint(.ink).interactiveDismissDisabled(busy)
    }
    private func go() {
        busy = true; trouble = nil
        Task {
            // signed, it stays busy till it is gone: a "Not now" meanwhile would come too late
            do { return done(.signed(try await sign())) } catch KeyTrouble.cancelled {} catch {
                let why = if case let KeyTrouble.failed(words) = error { words } else { error.localizedDescription }
                trouble = "This phone couldn’t sign it. \(why) If Face ID was set up again, make a new key in Settings."
                AccessibilityNotification.Announcement(trouble ?? "").post()
            }
            busy = false
        }
    }
}

/// One approval, word for word as it is signed: here, and where it waits for Face ID (Product/Approvals.swift).
struct SignLine: View {
    let line: Signing.Line
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let head = [line.id, line.title].compactMap(\.self).nonEmpty { Text(head.joined(separator: " · ")).font(.inter(14)).foregroundStyle(Color.muted) }
            Text(line.words).font(.inter(16, .medium)).foregroundStyle(Color.ink).textSelection(.enabled)
            ForEach(line.more, id: \.self) { Text($0).font(.inter(13)).foregroundStyle(Color.muted) }
        }
        .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).padding(14).accessibilityElement(children: .combine)
    }
}
private extension Array { var nonEmpty: Self? { isEmpty ? nil : self } }

extension SignSheet {
    /// Shows it over what is on screen, and waits. Whatever closes it but a signature is a no.
    @MainActor static func ask(_ signing: Signing, _ sign: @escaping () async throws -> Signed) async -> Hand {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState != .background }
        guard let root = scene?.keyWindow?.rootViewController else { return .no }
        var top = root
        for _ in 0..<40 { // what it was pressed in may still be opening or closing, and nothing can be shown over that yet
            top = root
            while let next = top.presentedViewController { top = next }
            if !top.isBeingDismissed, !top.isBeingPresented { break }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return await withCheckedContinuation { answer in
            let page = Page(rootView: AnyView(EmptyView()))
            page.closed = { answer.resume(returning: $0) }
            page.rootView = AnyView(SignSheet(signing: signing, sign: sign) { [weak page] hand in page?.close(hand) })
            page.view.backgroundColor = UIColor(Color.section)
            page.overrideUserInterfaceStyle = top.traitCollection.userInterfaceStyle // the app's own theme, not the phone's
            page.sheetPresentationController?.detents = signing.lines.count == 1 ? [.medium(), .large()] : [.large()]
            page.sheetPresentationController?.prefersGrabberVisible = true
            top.present(page, animated: true)
            if page.presentingViewController == nil { page.end() } // it couldn't come up: nobody would ever close it
        }
    }
    private final class Page: UIHostingController<AnyView> {
        var closed: ((Hand) -> Void)?
        private var hand = Hand.no, leaving = false
        func end() { closed?(hand); closed = nil }
        /// The first word is the one that counts.
        func close(_ hand: Hand) {
            guard !leaving else { return }
            leaving = true; self.hand = hand
            if !isBeingPresented { leave() } // else once it is up: iOS closes nothing that is still opening
        }
        /// Gone from the screen first: a page in Safari opens after it.
        private func leave() { dismiss(animated: true) { self.end() } }
        /// One that comes up after the page under it was closed would sign for nobody.
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            if closed == nil { dismiss(animated: false) } else if leaving { leave() }
        }
        override func viewDidDisappear(_ animated: Bool) {
            super.viewDidDisappear(animated)
            if isBeingDismissed || presentingViewController == nil { end() }
        }
    }
}
