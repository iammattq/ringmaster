import SwiftUI
import Testing
import UIKit
@testable import Ringmaster

/// The input box's send button while there is nothing to send.
@MainActor
struct ComposerTests {
    /// How far apart two colours are, as WCAG counts it: 1 is the same, 21 is black on white.
    private func contrast(_ a: Color, _ b: Color, _ look: UIUserInterfaceStyle) -> Double {
        func light(_ color: Color) -> Double {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, alpha: CGFloat = 0
            UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: look)).getRed(&r, green: &g, blue: &b, alpha: &alpha)
            func linear(_ c: CGFloat) -> Double { c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
        let x = light(a), y = light(b)
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    @Test(arguments: [UIUserInterfaceStyle.light, .dark]) func theArrowThatCannotSendIsSeen(look: UIUserInterfaceStyle) {
        #expect(contrast(.onMainOff, .mainOff, look) >= 3)
    }
}
