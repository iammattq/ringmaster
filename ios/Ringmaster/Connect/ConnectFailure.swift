import Foundation

/// A failed check in words: how far it got, the likely cause and the fix, as T952 drew them.
struct ConnectFailure: Equatable {
    /// How many of the four checks passed before it.
    let passed: Int
    let title: String
    let lead: String
    /// The check that stopped, said as it is.
    let blocked: String
    let cause: String
    let fix: String
    /// What to run on the computer.
    var command: String?
    var tailscale = false

    init(_ error: BoardError, computer: String) {
        switch error {
        case .offline:
            self.init(0, "This phone is offline", "It has no connection at all.", "No connection", "Airplane mode is on, or there’s no signal or Wi-Fi here.", "Get this phone online, then try again.")
        case .noSuchComputer:
            self.init(0, "This phone can’t find \(computer)", "Nothing it can reach has that name.", "No computer has this name",
                      "Tailscale is off or signed out on this phone, or the address has a typing mistake.", "Open Tailscale and turn it on. If it’s on, check the address: this prints it on the computer.", "ringmaster phone", tailscale: true)
        case .noAnswer:
            self.init(0, "\(computer) isn’t answering", "This phone knows the computer, but it didn’t reply.", "\(computer) didn’t answer",
                      "\(computer) is asleep, turned off or offline.", "Wake \(computer). Work there stops while it sleeps, so keep it plugged in and set it not to sleep. If it’s awake, check that Tailscale is on, on both.", tailscale: true)
        case .notRunning:
            self.init(1, "Ringmaster has stopped on \(computer)", "The computer is on. Its board isn’t.", "Ringmaster isn’t running",
                      "The board stopped, or didn’t start after \(computer) restarted. Your projects and what’s waiting on you are safe.", "On \(computer), run this. It finds what stopped and asks before starting it.", "ringmaster setup --doctor")
        case .notRingmaster:
            self.init(1, "\(computer) is on, but Ringmaster isn’t answering", "The computer replied. What’s at this address isn’t Ringmaster’s board.", "Ringmaster isn’t answering",
                      "Ringmaster isn’t installed on \(computer), or this address belongs to something else.", "On the computer that runs Ringmaster, this prints the right address.", "ringmaster phone")
        case .notApproved:
            self.init(2, "\(computer) hasn’t approved this phone", "Ringmaster is there. It lets in only the phones you approve.", "This phone isn’t approved",
                      "The app is new, and Ringmaster can’t approve it yet. The board in Safari works as before.", "Open the board in Safari for now.")
        case .refused(let words):
            self.init(2, "\(computer) didn’t let this phone in", "Ringmaster answered with a reason.", "Not let in", words, "Try again, or connect with a new code.", "ringmaster phone")
        }
    }
    private init(_ passed: Int, _ title: String, _ lead: String, _ blocked: String, _ cause: String, _ fix: String, _ command: String? = nil, tailscale: Bool = false) {
        self.passed = passed; self.title = title; self.lead = lead; self.blocked = blocked; self.cause = cause; self.fix = fix; self.command = command; self.tailscale = tailscale
    }
    /// The board is there and has no project: nothing to open.
    static func noProjects(_ computer: String) -> ConnectFailure {
        ConnectFailure(3, "\(computer) has no projects yet", "Ringmaster is there, with nothing in it.", "No projects yet", "No project has been added on \(computer).", "Add one on the board, on \(computer).")
    }
}
