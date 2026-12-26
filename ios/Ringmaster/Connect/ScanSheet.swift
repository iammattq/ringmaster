import AVFoundation
import SwiftUI
import VisionKit

/// Apple's scanner, for the code `ringmaster phone` shows. The picture stays on the phone.
struct ScanSheet: View {
    let found: (BoardAddress) -> Void
    @State private var allowed: Bool?
    @State private var other = false
    var body: some View {
        Sheet(title: "Scan the code") {
            VStack(alignment: .leading, spacing: 12) {
                if !DataScannerViewController.isSupported { words("This phone can’t scan codes. Type the address instead.") } else if allowed == false {
                    words("Ringmaster may not use the camera. You can allow it in the phone’s Settings, or type the address instead.")
                } else if allowed == true {
                    Scanner { text in if let address = BoardAddress(text) { found(address) } else { other = true } }.frame(height: 380).clipShape(.rect(cornerRadius: 8))
                    words(other ? "That code isn’t Ringmaster’s. Run `ringmaster phone` on the computer to show the right one." : "To show the code, run `ringmaster phone` on the computer.")
                }
            }
        }
        .presentationBackground(Color.section)
        .task { if DataScannerViewController.isSupported { allowed = await AVCaptureDevice.requestAccess(for: .video) } }
    }
    private func words(_ s: LocalizedStringKey) -> some View { Text(s).font(.inter(15)).foregroundStyle(Color.muted).lineSpacing(3) }
}

private struct Scanner: UIViewControllerRepresentable {
    let read: (String) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(read) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }
    func updateUIViewController(_: DataScannerViewController, context _: Context) {}
    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator _: Coordinator) { scanner.stopScanning() }

    @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let read: (String) -> Void
        private var done = false // a code works once, so it's read once
        init(_ read: @escaping (String) -> Void) { self.read = read }
        func dataScanner(_: DataScannerViewController, didAdd items: [RecognizedItem], allItems _: [RecognizedItem]) {
            for case .barcode(let code) in items { if !done, let text = code.payloadStringValue { done = true; read(text); return } }
        }
    }
}
