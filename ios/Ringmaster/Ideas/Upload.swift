import UIKit
import UniformTypeIdentifiers

/// A picked file in a form the board takes: PNG, JPEG, WebP or SVG up to 5 MB, or plain text up to 1 MB. Any other picture
/// (an iPhone's HEIC, a photo over the limit) is drawn again as a JPEG that fits, which also leaves its location behind.
struct Upload: Sendable {
    let data: Data
    let type: String
    let picture: UIImage?
    static let mostPicture = 5 * 1024 * 1024, mostText = 1024 * 1024

    init?(_ data: Data, name: String) {
        let ext = (name as NSString).pathExtension.lowercased()
        let bytes = [UInt8](data.prefix(12)), fits = data.count <= Self.mostPicture
        let markdown = ["md", "markdown"].contains(ext)
        if markdown || UTType(filenameExtension: ext)?.conforms(to: .plainText) == true { // what the picker offers: a log or a table is plain text too
            guard data.count <= Self.mostText, !data.isEmpty, let text = String(data: data, encoding: .utf8), !text.contains("\0") else { return nil }
            self.init(data: data, type: markdown ? "text/markdown" : "text/plain", picture: nil)
        } else if ext == "svg" {
            guard fits, String(data: data, encoding: .utf8)?.contains("<svg") == true else { return nil }
            self.init(data: data, type: "image/svg+xml", picture: nil)
        } else {
            guard let image = UIImage(data: data) else { return nil }
            let small = image.preparingThumbnail(of: Self.fit(image.size, 240)) ?? image
            if fits, bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) { self.init(data: data, type: "image/png", picture: small) }
            else if fits, bytes.count == 12, bytes.starts(with: Array("RIFF".utf8)), bytes.suffix(4).elementsEqual(Array("WEBP".utf8)) { self.init(data: data, type: "image/webp", picture: small) }
            else { guard let jpeg = Self.jpeg(image) else { return nil }; self.init(data: jpeg, type: "image/jpeg", picture: small) }
        }
    }
    private init(data: Data, type: String, picture: UIImage?) { self.data = data; self.type = type; self.picture = picture }

    private static func fit(_ size: CGSize, _ side: CGFloat) -> CGSize {
        let k = min(1, side / max(size.width, size.height, 1))
        return CGSize(width: max(1, (size.width * k).rounded()), height: max(1, (size.height * k).rounded()))
    }
    private static func jpeg(_ image: UIImage) -> Data? {
        for side in [3000, 2000, 1200] as [CGFloat] {
            let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
            let size = fit(CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale), side)
            let data = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { UIColor.white.setFill(); $0.fill(CGRect(origin: .zero, size: size)); image.draw(in: CGRect(origin: .zero, size: size)) }
            if data.count <= mostPicture { return data }
        }
        return nil
    }
}
