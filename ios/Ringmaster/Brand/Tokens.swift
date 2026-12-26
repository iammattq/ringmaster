import CoreText
import SwiftUI

// The board's brand in SwiftUI. The colours are what the web board computes in its own theme, light and dark; the icons
// are its own (ios/tools/icons.mjs); the type is its Inter.

extension Color {
    static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        func c(_ v: UInt32) -> UIColor {
            UIColor(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
        }
        return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? c(dark) : c(light) })
    }
    /// The surfaces, darkest to lightest in dark: the page, a section on it, a card, a part of a card, a popover.
    static let canvas = pair(0xF2F0ED, 0x0E0D09)
    static let section = pair(0xF6F4F1, 0x1A1814)
    static let card = pair(0xFCFAF8, 0x24221D)
    static let component = pair(0xFCFAF8, 0x2D2A26)
    static let elevated = pair(0xFEFDFB, 0x35332E)
    static let line = pair(0xE5E3DE, 0x3D3A35)
    static let lineStrong = pair(0xD8D6D1, 0x4B4943)
    static let ink = pair(0x24221D, 0xFDF7EA)
    static let muted = pair(0x4B4943, 0xCEC6B5)
    static let faint = pair(0x605D56, 0xBBB5A9)
    /// The main button and the switch's selected tab, and the words on it.
    static let main = pair(0x0E0D09, 0xFEFDFB)
    static let onMain = pair(0xFEFDFB, 0x0E0D09)
    static let amber = pair(0x975D04, 0xF2AF48)
    static let red = pair(0x721C1C, 0xE6857E)
    static let good = pair(0x004F0D, 0x72B875)
    static let info = pair(0x004B6B, 0x2FB5D8)
    static let link = pair(0x3A4FC8, 0xA3B9FC)
    static let wordmark = pair(0x24221D, 0xF5E9CF)
    /// The same in both: For you's yellow and its words.
    static let sun = pair(0xF2AF48, 0xF2AF48)
    static let onYellow = pair(0x1A1408, 0x1A1408)
    /// The approvals button and its check: soft green, dark on light in both, as the web's (T1033).
    static let soft = pair(0xCDF0CD, 0x72B875)
    static let onSoft = pair(0x004F0D, 0x000A00)
    /// The outlined button's edge, from the left to the right.
    static let cobalt = pair(0x3A4FC8, 0x3A4FC8)
    static let cobaltDeep = pair(0x172075, 0x172075)
    /// Behind a swiped row's button, whose words the phone draws white in the dark too: the light side's own colours.
    static let swipeEnds = pair(0x721C1C, 0x721C1C)
    static let swipeGood = pair(0x004F0D, 0x004F0D)
    static let swipeQuiet = pair(0x4B4943, 0x4B4943)
    /// Behind the open tab's icon.
    static let pill = pair(0xE5E3DE, 0x2D2A26)
    /// The add button: cream in the dark, the board's pale blue in the light.
    static let cream = pair(0xDCE5F6, 0xF5E9CF)
}

extension Font {
    enum InterWeight: String, CaseIterable { case regular = "Inter-Regular", medium = "Inter-Medium", semibold = "Inter-SemiBold", bold = "Inter-Bold" }
    /// Inter, growing with the phone's text size as Apple's own styles do.
    static func inter(_ size: CGFloat, _ weight: InterWeight = .regular) -> Font { .custom(weight.rawValue, size: size, relativeTo: size < 13 ? .caption : size < 17 ? .subheadline : .title3) }
    static func registerInter() {
        for w in [400, 500, 600, 700] {
            guard let url = Bundle.main.url(forResource: "Inter-\(w)", withExtension: "ttf") else { assertionFailure("no Inter-\(w)"); continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }
}
