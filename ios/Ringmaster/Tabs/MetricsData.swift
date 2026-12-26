import Foundation

// Metrics' numbers as the board sends them (core/types.d.ts). A release's snapshot was written when it was tagged, by
// whatever version was running then, so nearly every field may be missing: nil says "not recorded yet", never zero.

struct ReleaseMetrics: Decodable, Equatable, Sendable {
    struct Cards: Decodable, Equatable, Sendable { var merged: Double? }
    struct You: Decodable, Equatable, Sendable { var answerMedianMin: Double?; var approvalToMainMin: Double? }
    struct Split: Decodable, Equatable, Sendable { var with: Int; var against: Int; var own: Int }
    struct Ledger: Decodable, Equatable, Sendable { var merge: Split?; var choice: Split? }
    struct Breakage: Decodable, Equatable, Sendable { var repairs: Int?; var incidents: Int?; var items: [String]? }
    struct PerCard: Decodable, Equatable, Sendable {
        struct Tokens: Decodable, Equatable, Sendable { var total: Double }
        var usd: Double?; var minutes: Double?; var breakages: Double?; var pmTurns: Double?; var tokens: Tokens?
    }
    struct AskToMain: Decodable, Equatable, Sendable { var medianMin: Double?; var queueMin: Double?; var buildingMin: Double?; var landingMin: Double? }
    struct FollowUps: Decodable, Equatable, Sendable { var share: Double?; var count: Int; var of: Int }
    struct Suite: Decodable, Equatable, Sendable { var avgSecs: Double? }
    var version: String
    var to: String?
    /// The fields the data couldn't fill, by their dotted path.
    var partial: [String]
    var cards: Cards
    var you: You?
    var ledger: Ledger
    var breakages: [String: Breakage]
    var perCard: PerCard
    var cardsPerDay: Double?
    var askToMain: AskToMain?
    var followUps: FollowUps?
    var suite: Suite?
}

/// The releases' snapshots, oldest first. One this app can't read is left out: an old file never takes the board down.
struct ReleaseMetricsList: Decodable, Equatable, Sendable {
    private struct Maybe: Decodable { let value: ReleaseMetrics?; init(from decoder: Decoder) { value = try? ReleaseMetrics(from: decoder) } }
    var all: [ReleaseMetrics]
    init(_ all: [ReleaseMetrics]) { self.all = all }
    init(from decoder: Decoder) throws { all = try [Maybe](from: decoder).compactMap(\.value) }
}

/// The replay test: the newest one and the one it is measured against.
struct Evals: Decodable, Equatable, Sendable {
    struct Sum: Decodable, Equatable, Sendable { var version: String; var cards: [String]; var passed: Int; var usd: Double?; var pmTurns: Double?; var minutes: Double? }
    var latest: Sum
    var baseline: Sum
}

/// How many releases, how often, and how much is done and not in one yet.
struct Shipped: Decodable, Equatable, Sendable { var releases: Int; var averageGapDays: Double?; var unreleased: Int }
/// How your answers stood to the PM's rec: the option it named, another one, or your own words.
struct DecisionCounts: Decodable, Equatable, Sendable { var with: Int; var against: Int; var own: Int; var none: Int }
struct PullRequests: Decodable, Equatable, Sendable {
    struct Count: Decodable, Equatable, Sendable { var label: String; var opened: Int; var merged: Int; var releases: Int }
    struct Request: Decodable, Equatable, Sendable { var branch: String; var number: Int; var url: String; var state: String; var checks: String; var title: String? }
    var counts: [Count]
    var recent: [Request]
}

/// GET /api/month: the 30 days ending on one, or a calendar month, over every project on the computer.
struct Month: Decodable, Equatable, Sendable {
    struct Day: Decodable, Equatable, Sendable {
        struct NoProject: Decodable, Equatable, Sendable { var sessionHours: Double; var tokens: Double }
        struct TopCard: Decodable, Equatable, Sendable { var id: String; var cost: Double }
        var day: String
        /// There is a record of this day: without one its numbers are unknown, not zero.
        var recorded: Bool
        var sessionHours: Double
        var peak: Double
        var tokens: [String: Double]
        /// By model family; nil for one with no price.
        var cost: [String: Double?]
        var pmCost: Double
        var noProject: NoProject
        var unpriced: Int
        /// The bucket the median reply's context is in; no end above the last one.
        var ctxMedian: [Double?]?
        var pricedHours: Double
        var costPerHour: Double?
        var flagged: Bool
        var mainModel: String?
        var topCard: TopCard?
        var cards: [String: Int]?
    }
    struct Card: Decodable, Equatable, Sendable { var id: String; var project: String; var day: String; var cost: Double? }
    struct CardCost: Decodable, Equatable, Sendable { var median: Double?; var p90: Double?; var priced: Int; var unknown: Int }
    var end: String
    var days: [Day]
    var median: Double?
    var since: String?
    var month: String?
    var cards: [Card]?
    var cardCost: CardCost?
    var cardsSince: String?
}

/// GET /api/landed: from a card's done to its merge on main, by day and by release, for one project.
struct Landed: Decodable, Equatable, Sendable {
    struct Split: Decodable, Equatable, Sendable { var measured: Int?; var noGo: Int?; var badGo: Int?; var doneToGo: Double?; var goToMain: Double? }
    /// A day's cards or a release's: `day` or `version` says which.
    struct Sum: Decodable, Equatable, Sendable {
        var day: String?; var version: String?
        var recorded: Bool; var landed: Int; var measured: Int; var minutes: Double?; var rounds: Double?; var skipped: Int; var tenth: Double?; var split: Split?
    }
    struct Waiting: Decodable, Equatable, Sendable {
        struct Card: Decodable, Equatable, Sendable { var code: String; var on: String; var mins: Double }
        var limit: Double
        var cards: [Card]
    }
    var name: String
    var since: String?
    var baseline: Sum
    var days: [Sum]
    var releases: [Sum]
    var waiting: Waiting?
    /// The project's name with a capital, as the board writes it: "levain-ds" is "Levain-ds".
    var title: String { name.prefix(1).uppercased() + name.dropFirst() }
}
