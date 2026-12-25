import SwiftUI

/// Launch arguments (`simctl launch <udid> <id> -board sample -tab product -page build`), which iOS puts in UserDefaults, so
/// a picture or a recording never has to press its way to a screen. A release build reads none.
enum Launch {
    static func text(_ key: String) -> String {
        #if DEBUG
        UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)[key] as? String ?? ""
        #else
        ""
        #endif
    }
    static func on(_ key: String) -> Bool { text(key) == "yes" }
}
