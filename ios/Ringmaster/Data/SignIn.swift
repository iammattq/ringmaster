import Foundation

// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// SIGN-IN SEAM (T1000)
//
// The board lets in browsers it has approved, by a cookie, and has no way in for an app yet. T1000 adds one. This file is
// all the app knows of it: LiveSource passes every request and the socket's own through `authorize`, and Connect gives
// the scanned code to `pair`. T1000 replaces `NotSignedIn` with the real one (its token in the Keychain) in
// `LiveSource.signIn`, and nothing else has to change.
//
// The app never pretends to be a browser: no made-up Origin, no cookie taken from Safari.
// ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
protocol SignIn: Sendable {
    /// Adds what says "this phone is approved" to a request.
    func authorize(_ request: inout URLRequest) async throws
    /// Trades a one-time code for this phone's approval.
    func pair(code: String, at address: BoardAddress) async throws
}

struct NotSignedIn: SignIn {
    func authorize(_ request: inout URLRequest) async throws {}
    func pair(code: String, at address: BoardAddress) async throws { throw BoardError.notApproved }
}
