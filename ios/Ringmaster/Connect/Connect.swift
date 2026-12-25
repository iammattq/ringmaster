import Foundation
import Observation

/// Finding the board: the address, then four checks. One request answers them all; each is shown as it is known.
@Observable @MainActor
final class Connect {
    enum Phase: Equatable { case start, checking(Int), connected, failed(BoardError), empty }
    var phase = Phase.start
    var address: BoardAddress?
    private(set) var found: Hello?
    @ObservationIgnored var opened: (any BoardSource, Hello, BoardAddress?) -> Void = { _, _, _ in }
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var source: (any BoardSource)?
    @ObservationIgnored private var returning = false
    @ObservationIgnored var tokens: any TokenStore = Keychain()
    private var known: Bool { address.flatMap { try? tokens.token(for: $0.host) } != nil }

    init() {
        // for the pictures: `-connect start`, `-connect checks`, `-connect failed`, `-connect approve`
        let shown = Launch.text("connect")
        guard !shown.isEmpty, shown != "start" else { return }
        address = BoardAddress("studio.example.ts.net")
        phase = shown == "failed" ? .failed(.noAnswer) : shown == "approve" ? .failed(.notApproved) : .checking(2)
        found = Hello(release: "v0.64.0", computer: "studio", projects: [])
    }

    var computer: String { found?.computer ?? address?.computer ?? "your computer" }
    var failure: ConnectFailure? {
        switch phase { case .failed(let e): ConnectFailure(e, computer: computer, known: known); case .empty: .noProjects(computer); default: nil }
    }

    /// `returning`: an address this phone has used before, which opens its board without another press.
    func start(_ address: BoardAddress, source given: (any BoardSource)? = nil, returning: Bool = false) {
        task?.cancel()
        let source = given ?? LiveSource(address: address)
        self.address = address; self.source = source; self.returning = returning; found = nil; phase = .checking(0)
        task = Task {
            do {
                let hello = try await source.hello()
                try Task.checkCancellation()
                found = hello
                if hello.projects.isEmpty { phase = .empty; return }
                if returning { opened(source, hello, address); return }
                for n in 1...3 { phase = .checking(n); try await Task.sleep(for: .seconds(0.35)) }
                phase = .connected
            } catch let e as BoardError { if !Task.isCancelled { phase = .failed(e) } } catch {}
        }
    }
    func again() { if let address { start(address, source: source, returning: returning) } }
    func open() { if let source, let found { opened(source, found, address) } }
    func cancel() { task?.cancel(); phase = .start }
}
