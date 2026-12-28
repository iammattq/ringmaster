import Foundation

/// The real board, over the private network: the same calls the web page makes (board/src/api.ts, connection.ts).
actor LiveSource: BoardSource {
    nonisolated let address: BoardAddress
    let signIn: any SignIn
    let session: URLSession
    /// The key each project's socket last brought, which goes back with every press. One that died with its socket stays:
    /// the board says so, and the press waits for the next.
    var keys: [String: String] = [:]
    /// The project whose socket is read: the only one a new key can come for.
    var shown: String?

    init(address: BoardAddress, signIn: any SignIn = AppSignIn(), session: URLSession = LiveSource.plain) {
        self.address = address; self.signIn = signIn; self.session = session
    }

    /// Nothing kept on disk, no cookies, and no following the board to another address.
    static let plain: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil; c.urlCache = nil; c.timeoutIntervalForRequest = 20
        return URLSession(configuration: c, delegate: StayHere(), delegateQueue: nil)
    }()
    private final class StayHere: NSObject, URLSessionTaskDelegate {
        func urlSession(_: URLSession, task _: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse, newRequest _: URLRequest) async -> URLRequest? { nil }
    }

    /// A code works once: the address keeps it for as long as this source lives, so it is noted here once it's used.
    private var spent = false

    func hello() async throws -> Hello {
        // Connect waits this long, not a load's 20 seconds: a sleeping computer never answers
        do { return try await get("/api/hello", timeout: 10) } catch BoardError.notApproved where address.code != nil && !spent {
            // the board is there and doesn't know this phone: now the scanned code is worth something
            try await signIn.pair(code: address.code!, at: address)
            spent = true
            return try await get("/api/hello", timeout: 10)
        }
    }
    func state(project: String?) async throws -> BoardState { try await get("/api/state", project: project) }
    func usage() async throws -> Usage { try await get("/api/usage") }

    func flow(project: String, ids: [String]) async throws -> FlowFeed { try await get("/api/flow", project: project, query: ids.map { .init(name: "id", value: $0) }) }
    func notes(_ slug: String, project: String) async throws -> String? {
        let (data, http) = try await fetch("/api/knowledge", project: project, query: [.init(name: "slug", value: slug)])
        return try Self.text(data, http)
    }

    /// A read of the board. Each part of the app that reads more has its own calls, in an extension beside its types.
    func get<T: Decodable>(_ path: String, project: String? = nil, query: [URLQueryItem] = [], timeout: Double = 20) async throws -> T {
        let (data, http) = try await fetch(path, project: project, query: query, timeout: timeout)
        return try Self.read(data, http)
    }
    private func fetch(_ path: String, project: String?, query: [URLQueryItem], timeout: Double = 20) async throws -> (Data, HTTPURLResponse) {
        let named = project.map { [URLQueryItem(name: "project", value: $0)] } ?? []
        var request = URLRequest(url: address.url(path, named + query), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        try await signIn.authorize(&request)
        return try await reply(to: request)
    }

    func reply(to request: URLRequest) async throws -> (Data, HTTPURLResponse) { try await Self.reply(to: request, on: session) }
    static func reply(to request: URLRequest, on session: URLSession) async throws -> (Data, HTTPURLResponse) {
        do { return try await answer(to: request, on: session) } catch let e as URLError { throw why(e) }
    }
    private static func answer(to request: URLRequest, on session: URLSession) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw BoardError.notRingmaster }
        return (data, http)
    }

    /// What a failed connection most likely is.
    static func why(_ e: URLError) -> Error {
        switch e.code {
        case .cancelled: CancellationError()
        case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff: BoardError.offline
        case .cannotFindHost, .dnsLookupFailed: BoardError.noSuchComputer
        // the name leads somewhere that closes the door: the computer is there, its board isn't
        case .cannotConnectToHost: BoardError.notRunning
        case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot, .badServerResponse, .cannotParseResponse: BoardError.notRingmaster
        default: BoardError.noAnswer
        }
    }

    private struct Refusal: Decodable { var error: String?; var unpaired: Bool? }
    /// A page of plain text; nil when the board has none by that name.
    static func text(_ data: Data, _ http: HTTPURLResponse) throws -> String? {
        if http.statusCode == 404, (try? JSONDecoder().decode(Refusal.self, from: data))?.error != nil { return nil }
        if http.statusCode == 200, http.mimeType == "text/plain" { return String(decoding: data, as: UTF8.self) }
        let _: Refusal = try read(data, http)
        throw BoardError.notRingmaster
    }
    /// A reply, or why it isn't one: the board's own words when it has some.
    static func read<T: Decodable>(_ data: Data, _ http: HTTPURLResponse) throws -> T {
        let refusal = try? JSONDecoder().decode(Refusal.self, from: data)
        if http.statusCode == 403, refusal?.unpaired == true { throw BoardError.notApproved }
        // tailscale serve answers for a board that has stopped
        if [502, 503, 504].contains(http.statusCode) { throw BoardError.notRunning }
        guard http.statusCode == 200 else { throw refusal?.error.map(BoardError.refused) ?? BoardError.notRingmaster }
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw refusal?.error.map(BoardError.refused) ?? BoardError.notRingmaster }
    }

    // MARK: The live socket

    nonisolated func live(project: String) -> AsyncStream<LiveEvent> {
        AsyncStream { out in
            let task = Task { await self.listen(project, out); out.finish() }
            out.onTermination = { _ in task.cancel() }
        }
    }

    /// Reconnects after 0.5 s, doubling to 5 s, as the page does.
    private func listen(_ project: String, _ out: AsyncStream<LiveEvent>.Continuation) async {
        if Task.isCancelled { return } // another project's is already read
        shown = project
        var wait = 0.5
        while !Task.isCancelled {
            let up: Bool
            do { up = try await hear(project, out) } catch { up = false }
            if Task.isCancelled { return }
            out.yield(.down)
            // a socket that is refused doesn't say why, so ask
            do {
                let hello: Hello = try await get("/api/hello", timeout: 10), names = hello.projects.map(\.name)
                if !names.isEmpty, !names.contains(project) { out.yield(.gone(names)); return }
            } catch BoardError.notApproved { out.yield(.removed); return } catch {}
            if up { wait = 0.5 }
            try? await Task.sleep(for: .seconds(wait))
            wait = min(wait * 2, 5)
        }
    }

    /// One socket, until it closes or says nothing for 8 seconds (the board's pulse comes every few). Whether it ever spoke.
    private func hear(_ project: String, _ out: AsyncStream<LiveEvent>.Continuation) async throws -> Bool {
        var request = URLRequest(url: address.url("/api/live", [.init(name: "project", value: project)], socket: true), timeoutInterval: 20)
        try await signIn.authorize(&request)
        let socket = session.webSocketTask(with: request)
        socket.maximumMessageSize = 32 << 20 // a busy board's state passes Apple's 1 MB
        socket.resume()
        defer { socket.cancel(with: .goingAway, reason: nil) }
        var spoke = false
        while !Task.isCancelled {
            guard let raw = try? await Self.next(socket, within: 8) else { return spoke }
            let data: Data = switch raw { case let .data(d): d; case let .string(s): Data(s.utf8); @unknown default: Data() }
            if !spoke { spoke = true; out.yield(.up) }
            guard let message = try? JSONDecoder().decode(LiveMessage.self, from: data) else { continue }
            if case let .key(k) = message { keys[project] = k }
            out.yield(.message(message))
        }
        return spoke
    }

    private static func next(_ socket: URLSessionWebSocketTask, within seconds: Double) async throws -> URLSessionWebSocketTask.Message {
        let quiet = Task { try await Task.sleep(for: .seconds(seconds)); socket.cancel(with: .goingAway, reason: nil) }
        defer { quiet.cancel() }
        return try await withTaskCancellationHandler { try await socket.receive() } onCancel: { socket.cancel(with: .goingAway, reason: nil) }
    }

    // MARK: Presses

    /// How long a press waits for a new key: a silent socket noticed, a retry and the open. Shorter in the tests.
    var keyWait = 12.0
    /// The socket's key once it isn't `dead`; a press without one isn't sent.
    func newKey(_ project: String, not dead: String?, within seconds: Double) async throws -> String {
        let end = ContinuousClock.now + .seconds(seconds)
        while true {
            if let key = keys[project], key != dead { return key }
            if .now >= end { throw BoardError.refused("The board is reconnecting. Nothing was sent.") }
            try await Task.sleep(for: .milliseconds(100))
        }
    }

    /// How long a press is tried again for, from the first time it failed: the page's PRESS_AGAIN_MS. Shorter in the tests.
    var tryAgain = 6.0
    /// The failures that say the press never reached the board. After any other the board may have it.
    private static let unsent: Set<URLError.Code> = [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost,
        .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate, .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot]
    /// Those it isn't tried again after, as on the page (board/src/api.ts, reach): the phone is offline, or the request may still be running.
    private static let ends: Set<URLError.Code> = [.notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff, .timedOut, .cancelled]

    private struct Done: Decodable {
        var ok: Bool; var error: String?; var state: BoardState?
        enum Key: CodingKey { case ok, error, state }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Key.self)
            ok = try c.decode(Bool.self, forKey: .ok); error = try? c.decode(String.self, forKey: .error)
            state = try? c.decode(BoardState.self, forKey: .state) // one it can't read doesn't undo the press
        }
    }

    func send(_ action: BoardAction, id: UUID, project: String) async throws -> BoardState? {
        var request = URLRequest(url: address.url("/api/action", [.init(name: "project", value: project)]), timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        // one press, whatever is tried again: the board does it once
        request.setValue(id.uuidString.lowercased(), forHTTPHeaderField: "x-board-press")
        // "I can wait for a new key": the board then does nothing with a dead one and says 409
        if project == shown { request.setValue("1", forHTTPHeaderField: "x-board-key-wait") }
        let body = JSONEncoder()
        body.outputFormatting = .sortedKeys // the board knows a press again by its very text, and Swift's order changes from one time to the next
        request.httpBody = try body.encode(action)
        try await signIn.authorize(&request)
        var until: ContinuousClock.Instant?, wait = 0.25
        /// Waits for the next try. False when the time is up.
        func again() async throws -> Bool {
            let end = until ?? .now + .seconds(tryAgain)
            until = end
            guard .now + .seconds(wait) <= end else { return false }
            try await Task.sleep(for: .seconds(wait)); wait = min(wait * 2, 1)
            return true
        }
        /// A try's reply was lost, so the board may have the press, and a later try that doesn't get there can't say it wasn't sent.
        var lost = false
        func why(_ e: any Error) -> any Error {
            guard lost, let e = e as? BoardError, [.offline, .noSuchComputer, .notRunning, .notRingmaster].contains(e) else { return e }
            return BoardError.noAnswer
        }
        while true {
            let key = keys[project] // the newest: a socket that was opened again meanwhile brought another
            request.setValue(key, forHTTPHeaderField: "x-board-key")
            let data: Data, http: HTTPURLResponse
            do { (data, http) = try await Self.answer(to: request, on: session) } catch let e as URLError {
                if e.code != .cancelled, !Self.unsent.contains(e.code) { lost = true }
                if !Self.ends.contains(e.code), try await again() { continue }
                throw why(Self.why(e))
            }
            // the key died with its socket (a dropped link, a restarted board): again with the next one's, as the page does (T885)
            if http.statusCode == 409, request.value(forHTTPHeaderField: "x-board-key-wait") != nil {
                do { _ = try await newKey(project, not: key, within: keyWait) } catch let e as BoardError {
                    // no new key came: words and marks go without one, as the page sends them
                    guard case .press(let press) = action, !press.needsSocket else { throw e }
                }
                request.setValue(nil, forHTTPHeaderField: "x-board-key-wait")
                until = nil; lost = false // it said that it hasn't got it
                continue
            }
            // a board from before one press approved, which wants a key for it (T1087)
            if http.statusCode == 428 { throw BoardError.refused("Ringmaster on \(address.computer) needs an update first, so nothing was sent") }
            // the board restarting
            if [502, 503, 504].contains(http.statusCode), try await again() { continue }
            if let done = try? JSONDecoder().decode(Done.self, from: data) {
                // done, though the board couldn't be read again: never sent twice
                if done.ok {
                    if let state = done.state { return state }
                    return try? await state(project: project)
                }
                if let error = done.error, http.statusCode != 403 { throw BoardError.refused(error) }
            }
            do { let _: BoardState = try Self.read(data, http) } catch { throw why(error) }
            throw why(BoardError.notRingmaster)
        }
    }
}
