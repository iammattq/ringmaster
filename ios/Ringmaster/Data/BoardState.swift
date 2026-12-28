import Foundation

// What the board's server sends, as Swift: core/types.d.ts is the source of these names. Only what the app reads is here;
// anything else in a reply is passed over, so a newer server doesn't stop an older app. Text that is one of a few words on
// the server (a stage, a holder) stays text here with its known values named, for the same reason.

/// `GET /api/state`, and the live socket's `state` message.
struct BoardState: Decodable, Equatable, Sendable {
    var project: Project
    var projects: [Project]
    var queue: Queue
    var answers: [String: String]
    var work: Work
    var todo: [Todo]
    var next: [Todo]
    /// When the server read it. An older one never replaces a newer one.
    var at: String
    var designer: String?
    var version: String?
    var release: String?
    var questions: [Question]?
    var watch: Watch?
    var progress: Progress?
    var releases: Releases?
    var ideas: [Idea]?
    var inReview: [InReviewCard]?
    var doneGroups: [DoneGroup]?
    var holders: [String: Holder]?
    var pm: PmVitals?
    var feedback: FeedbackCounts?
    /// Sent back as it is with an answer, so the server knows which wording was read.
    var cardRevs: [String: String]?
    var itemIdea: [String: String]?
    // T1003, the card and station sheets
    var cardIdea: [String: String]?
    var completed: Completed?
    var inbox: [String: InboxLine]?
    var workers: [String: Worker]?
    var landing: String?
    var landingProgress: LandingProgress?
    // T1105, the Flow map's two stations that not every project has
    var mapStations: MapStations?
    struct MapStations: Decodable, Equatable, Sendable { var checks: Bool?; var landing: Bool? }
    // T1002, the Flow map
    /// The usual minutes at each stage, from this project's own cards.
    var estimates: Estimates?
    /// What the PM did, newest first.
    var pmLog: [PmLogLine]?
    /// The server's `waiting`: what each member in progress waits on. (`waiting` here is what waits on the designer, Data/Waiting.swift.)
    var waits: [String: Wait]?
    // T1071, the sentence over the map and the Queued list. A board from before them sends neither.
    /// What is going on now, in a sentence (Product/NowLine.swift).
    var nowLine: NowLine?
    /// Each queued card's short title and what it waits for (Sheets/QueuedCards.swift).
    var queueCards: [String: QueueCard]?
    // T1076, the other stops' lists
    /// The cards' short titles (Sheets/StopCards.swift).
    var cardTitles: CardTitles?
    /// Until when each alarm's alerts are silenced, by its key (Data/Actions.swift). A board that can't silence sends none.
    var silences: [String: String]?
    // T1005, Metrics
    var metrics: ReleaseMetricsList?
    // T1029, the ideas' three groups
    var studies: [Study]?
    var studiesDecided: [Study]?
    var studiesArchived: [Study]?
    /// Which idea each look and decide is about. Only a board that takes Done sends it (T1027), so it says which board this is.
    var ideaItems: [String: String]?
    /// The ids a Drop deleted. Only a board whose Drop deletes sends it (T1028).
    var dropped: [String]?
    /// Those that went with one study's own Drop.
    var droppedAlone: [String]?
    /// The Drops going on, by idea.
    var drops: [String: Dropping]?
    struct Dropping: Decodable, Equatable, Sendable {
        /// The one study it is of; none: the whole idea.
        var study: String?
        /// Why it failed: nothing was deleted.
        var why: String?
    }
    // T1043, an idea's studies, its build guide and what is new to read
    /// The ideas joined to another: the idea each is on now. Only a board with the unread list, Rename and an answer by a
    /// study's name sends it (T1031).
    var joined: [String: String]?
    /// The cards' own chats in brief (core/types.d.ts CardChatBrief); what was said in one is read when it opens (T1077).
    var cardChats: [String: CardChat]?
    struct CardChat: Decodable, Equatable, Sendable {
        var lastAt: String?
        var unread: Bool?
        /// The card's first line, and its answer's.
        var title: String?
        var said: String?
        /// How many lines it has, whether the host still owes an answer, and whether it asks the PM first.
        var n: Int?
        var waiting: Bool?
        var asking: Bool?
        /// Who builds the card, how they are (working, idle, exited, none), and whether they are on it now.
        var member: String?
        var state: String?
        var onCard: Bool?
        /// The notes that wait for its next round, and whether the PM reviews it.
        var held: Int?
        var reviewing: Bool?
    }

    /// Every field above, or it stays empty without a word (DataTests counts them).
    enum CodingKeys: String, CodingKey, CaseIterable {
        case project, projects, queue, answers, work, todo, next, at, designer, version, release, questions, watch, progress
        case releases, ideas, inReview, doneGroups, holders, pm, feedback, cardRevs, itemIdea, cardIdea, completed, inbox, workers
        case landing, landingProgress, mapStations, estimates, pmLog, metrics
        case nowLine, queueCards, cardTitles, silences
        case studies, studiesDecided, studiesArchived, ideaItems, dropped, droppedAlone, drops, joined, cardChats
        case waits = "waiting"
    }
}

struct Wait: Decodable, Equatable, Sendable {
    /// "blocked" stops its card; the others only wait.
    var kind: String
    var text: String
    var at: String?
    /// The harness's own words for a run that ran out (core/board/holder.mjs `limitHit`).
    var limitHit: Bool {
        text.contains(#/^Codex reports its [^.]*? limit is used up\b|\brun (?:then )?ended (?:without done|badly) \(exit [^)]*?(?:hit your usage limit|usage limit reached)/#.ignoresCase().wordBoundaryKind(.simple))
    }
}

struct Estimates: Decodable, Equatable, Sendable { var building: Double?; var review: Double?; var checks: Double?; var landing: Double?; var tiers: [String: Double]? }
struct PmLogLine: Decodable, Equatable, Sendable {
    var at: String
    var text: String
    var kind: String
    /// The board's name for its kind (board/src/ly1/PmLog.tsx PM_KINDS).
    var word: String {
        ["reviewing": "Reviewing", "back": "Sent back", "merged": "Merged", "waiting": "Waiting on the designer", "started": "Started", "released": "Released", "answered": "Answered"][kind] ?? "Status"
    }
}

/// The latest line of a member's inbox.
struct InboxLine: Decodable, Equatable, Sendable { var at: String; var kind: String; var text: String }
struct Worker: Decodable, Equatable, Sendable { var who: String; var model: String; var effort: String; var action: String? }
struct LandingProgress: Decodable, Equatable, Sendable { var cards: [String]; var at: String; var about: Double?; var step: String?; var stepAt: String?; var stepAbout: Double? }

struct Project: Decodable, Equatable, Hashable, Sendable, Identifiable {
    var name: String
    var waiting: Int?
    var blocked: Int?
    var working: Bool?
    var id: String { name }
}

struct Link: Decodable, Equatable, Sendable { var name: String; var url: String }

struct Queue: Decodable, Equatable, Sendable { var decide: [Decision]; var look: [Look]; var run: [Run]? }

struct Decision: Decodable, Equatable, Sendable, Identifiable {
    var id: String
    var title: String?
    var q: String
    var rec: String?
    var options: [String]?
    var branch: String?
    var link: String?
    var links: [Link]?
}

struct Look: Decodable, Equatable, Sendable, Identifiable {
    var id: String
    var title: String?
    var what: String
    var links: [Link]?
    var branch: String?
    var screenshot: String?
    var recording: String?
    /// The decide this look shows: the two are one item, answered together.
    var `for`: String?
    var link: String?
    /// What the screenshot is held against: a picture, or a page.
    var target: String?
    /// The target is a design the work copies, not what was there before.
    var reference: Bool?
    var noBefore: String?
    var phone: String?
    var still: String?
    var study: Bool?
    var rec: String?
    var options: [String]?
    var verifiedAt: String?
}

struct Run: Decodable, Equatable, Sendable, Identifiable {
    var id: String
    var title: String?
    var what: String
    var commands: [String]
    var options: [String]?
    var note: String?
    var links: [Link]?
    /// "permission": a member asks to run something, and its options allow or deny it.
    var auto: String?
    /// False: an alarm that can't be put away.
    var dismiss: Bool?
    var verify: String?
    var member: String?
    /// The report on Ringmaster it is for.
    var feedback: String?
}

struct Work: Decodable, Equatable, Sendable {
    struct Person: Decodable, Equatable, Sendable { var who: String; var now: String?; var since: String? }
    var people: [Person]
}

struct Todo: Decodable, Equatable, Sendable {
    struct Hold: Decodable, Equatable, Sendable {
        /// Set by the team's own rules, not by the PM: which card, and which rule.
        struct Auto: Decodable, Equatable, Sendable { var after: String; var why: String }
        var reason: String?
        var after: [String]?
        var at: String?
        var auto: Auto?
    }
    var at: String
    var text: String
    var id: String?
    var hold: Hold?
    var agent: String?
    var model: String?
    var effort: String?
}

struct Answer: Decodable, Equatable, Sendable {
    /// A build guide in it: which part of the text it is, counted as the web counts it, and the key of its words that
    /// Queue and Discard send. A board from before those buttons sends no key (T1030).
    struct Guide: Decodable, Equatable, Sendable { var title: String; var from: Int?; var to: Int?; var digest: String?; var queued: String?; var discarded: String? }
    var at: String
    var text: String
    var guide: Guide?
}

struct Question: Decodable, Equatable, Sendable, Identifiable {
    struct Turn: Decodable, Equatable, Sendable, Identifiable { var id: String; var text: String; var answer: Answer?; var at: String?; var images: [String]?; var model: String?; var activity: String?
        /// It asked for a card to be made: its reply is the card, not an answer.
        var makeIdea: String?; var makeTask: String?; var makeStudy: String?; var makeConcept: String?
    }
    /// What a discovery worker makes in the chat, or made (T1042).
    struct Making: Decodable, Equatable, Sendable, Identifiable {
        var id: String; var kind: String; var title: String
        /// Its study.
        var name: String
        var round: Int
        /// waiting, running, done or stopped
        var state: String
        var at: String; var startedAt: String?; var endedAt: String?
        /// How many are made already, when it waits for one of them.
        var full: Int?
        var why: String?; var url: String?; var note: String?
        /// The designer stopped it.
        var pressed: Bool?
    }
    /// A thread on one line of the chat (T869). The app only searches it.
    struct Side: Decodable, Equatable, Sendable { var id: String; var on: String; var by: String; var line: String; var turns: [Turn]?; var removed: String? }
    /// An answer's option that was pressed: it made a card, settled the idea, or sent its words to the PM ("tell", T1107), who
    /// answers it by `ref`.
    struct Pick: Decodable, Equatable, Sendable { var on: String; var option: String; var make: String; var card: String?; var writing: Bool?; var ref: String?; var answers: [Told]? }
    struct Told: Decodable, Equatable, Sendable { var at: String; var text: String }
    var id: String
    var at: String
    var text: String
    var answer: Answer?
    var thread: [Turn]?
    var done: String?
    var archived: String?
    var unarchived: String?
    /// When its answer was acted on or dismissed: it has left For you (T1048).
    var read: String?
    /// When it was last opened: nothing older is new, and its answer stays in For you.
    var opened: String?
    /// When it was last read before the designer's own newest message.
    var seen: String?
    var brainstorm: Bool?
    var images: [String]?
    var closed: String?
    /// The cards it was made into, and when each was asked for while it is written.
    var idea: String?
    var task: String?
    var study: String?
    var writing: String?
    var writingTask: String?
    var writingStudy: String?
    var picks: [Pick]?
    var model: String?
    /// What the model is doing while its first words wait; the socket says each change.
    var activity: String?
    /// Put away for good.
    var dismissed: String?
    var work: [Making]?
    /// A study or prototype is being made in it, or was, since the designer's last message (T1111).
    var studySince: Bool?
    var sides: [Side]?

    /// Make a study is there: not while one is being made, nor once one was, until the designer writes again.
    var offersStudy: Bool { studySince != true }
    /// The one a Make a study is refused for, while it is being made: the last since the designer's last message, as the board
    /// picks it (core/board/questions.mjs, studiedSince, standingRuns and studyAsk). A later round is an older study's, and one
    /// that stopped with nothing to show doesn't count.
    var studyBeingMade: Making? {
        guard studySince == true else { return nil }
        let said = turns.last?.at
        return work?.last { ($0.isLive || $0.url != nil || $0.state == "done") && $0.round <= 1 && !When.later(said, than: $0.at) }.flatMap { $0.isLive ? $0 : nil }
    }
    /// Nothing is made from it any more: the board refuses a press for that first.
    var isShut: Bool { archived != nil || closed != nil || dismissed != nil || made != nil }
}

struct Watch: Decodable, Equatable, Sendable {
    struct Person: Decodable, Equatable, Sendable { var state: String; var lastSeen: String?; var alive: Bool?; var job: String?; var parked: String? }
    var runs: [Run]?
    var people: [String: Person]?
}

struct Stage: RawRepresentable, Decodable, Hashable, Sendable {
    var rawValue: String
    static let queued = Stage(rawValue: "queued"), briefed = Stage(rawValue: "briefed"), building = Stage(rawValue: "building"), review = Stage(rawValue: "review")
    static let checks = Stage(rawValue: "checks"), you = Stage(rawValue: "you"), landing = Stage(rawValue: "landing"), merged = Stage(rawValue: "merged")
}

struct Progress: Decodable, Equatable, Sendable {
    struct At: Decodable, Equatable, Sendable {
        var stage: Stage; var who: String?; var step: Int?; var steps: Int?
        /// When it was sent back to be built again.
        var since: String?
        /// Taken from the queue with no one on it yet.
        var nobody: Bool?
        /// Built outside the pool.
        var outside: Bool?
        var checks: Checks?
    }
    struct Checks: Decodable, Equatable, Sendable { var state: String; var failed: [String]?; var pending: [String]?; var pr: Int? }
    /// What is known of where a card is, for its line.
    struct Facts: Decodable, Equatable, Sendable {
        struct Last: Decodable, Equatable, Sendable { var at: String; var text: String }
        struct Item: Decodable, Equatable, Sendable { var kind: String; var at: String? }
        struct Waits: Decodable, Equatable, Sendable { var on: String? }
        var last: Last?
        var doneAt: String?
        var reviewed: String?
        var round: Int?
        var at: String?
        var since: String?
        var suite: String?
        var item: Item?
        var running: String?
        var waiting: Waits?
    }
    struct Started: Decodable, Equatable, Sendable { var id: String; var text: String; var at: String?; var tier: String? }
    var stages: [String: At]
    var facts: [String: Facts]?
    var started: [Started]?
    /// The cards each member carries.
    var members: [String: [String]]?
}

struct Releases: Decodable, Equatable, Sendable {
    /// `kind`: breaking, feature or fix. `version`: the one it is planned for.
    struct Line: Decodable, Equatable, Sendable { var text: String; var id: String?; var kind: String?; var version: String? }
    struct MacCheck: Decodable, Equatable, Sendable { var state: String }
    /// The next release as it would be made now.
    struct Cut: Decodable, Equatable, Sendable {
        var version: String; var status: String; var go: String?; var mac: MacCheck?
        /// Its number in the plan, which Keep adding names: landing work can change the one it gets.
        var planned: String?
        var lines: [Line]?
        /// Planned work that hasn't landed, and the version it moves on to.
        var moved: [String]?
        var to: String?
        /// What the PM runs to tag it.
        var command: String?
    }
    /// A version not tagged yet: `go` when it was released, `held` when it was kept open.
    struct Planned: Decodable, Equatable, Sendable { var version: String; var status: String; var go: String?; var held: String?; var mac: MacCheck? }
    struct Deploy: Decodable, Equatable, Sendable {
        struct Next: Decodable, Equatable, Sendable { var version: String; var command: String }
        struct Failed: Decodable, Equatable, Sendable { var at: String; var why: String }
        struct At: Decodable, Equatable, Sendable { var deploying: String?; var deployedAt: String?; var deployFailed: Failed? }
        /// The newest tag, the one Deploy deploys.
        var next: Next?
        var versions: [String: At]
    }
    var latest: String?
    var count: Int
    var lines: [Line]?
    var cut: Cut?
    /// The version each card is planned for.
    var targets: [String: String]?
    var versions: [Planned]?
    /// Null when the project has no deploy command.
    var deploy: Deploy?
}

struct Idea: Decodable, Equatable, Sendable, Identifiable {
    var id: String
    var title: String
    var state: String
    var at: String
    var badge: String?
    var you: Bool?
    var name: String?
    var stand: String?
    var unread: Bool?
    var prototype: Prototype?
    /// Its other ones that have a look up or an answer.
    var prototypes: [Prototype]?
    struct Prototype: Decodable, Equatable, Sendable {
        struct Verdict: Decodable, Equatable, Sendable {
            struct Reviewed: Decodable, Equatable, Sendable { var at: String? }
            /// approve, proceed, refine, park or drop
            var how: String?; var at: String?; var words: String?
            /// Why it can't be changed any more.
            var locked: String?
            var reviewed: Reviewed?
            /// Another was given since: Change takes back that one.
            var older: Bool?
        }
        /// The look that shows it, when it's up.
        var look: String?; var verdict: Verdict?
        var study: String?; var title: String?; var url: String?
        /// The cards that only this one is on.
        var alone: [String]?
        var build: Build?
    }
    struct Opens: Decodable, Equatable, Sendable { var kind: String; var id: String }
    struct Event: Decodable, Equatable, Sendable { var at: String; var text: String; var open: Opens?; var you: Bool?
        /// The look, decide or study ("study:<name>") these are the designer's words on.
        var item: String?
        /// What was joined to the idea then, by its id.
        var join: String?
    }
    /// A line of what came of it, by stage ("Cards", "Build", "In review", "Done").
    struct Item: Decodable, Equatable, Sendable { var text: String; var line: String?; var open: Opens?; var you: Bool? }
    struct Needs: Decodable, Equatable, Sendable { var kind: String; var id: String; var title: String }
    struct Summary: Decodable, Equatable, Sendable {
        struct Decided: Decodable, Equatable, Sendable { var what: String }
        /// It covers the chat up to `upTo`.
        var upTo: String; var text: String; var decisions: [Decided]?
    }
    struct Build: Decodable, Equatable, Sendable { var landed: Int; var total: Int; var cards: [String]? }
    /// brainstorm, question, todo or study
    var from: String?
    /// Why it is parked, dropped or done.
    var reason: String?
    var release: String?
    var dropped: Bool?
    var cardsDone: Bool?
    /// The idea that made this To do note.
    var of: String?
    /// The To do note this idea was picked up from.
    var note: String?
    var doc: String?
    var events: [Event]?
    var needs: Needs?
    var summary: Summary?
    var build: Build?
    /// The tasks its queued build guides set going, none written yet at first.
    var guideBuild: Build?
    var track: [String: [Item]]?
    /// The name is the designer's own.
    var renamed: Bool?
    /// What still goes on under a parked or a done one, in the board's words.
    var still: String?
    /// question or study: it is in the closed line at the list's foot, not in a group.
    var aside: String?
    var cards: [String]?
    /// Those of its cards that are work in the app: with any, it has no Drop.
    var tasks: [String]?
    var studies: [Study]?
    /// What was joined to it, oldest first; `undo` on the last while it can still be taken back.
    var joins: [Join]?
    struct Join: Decodable, Equatable, Sendable { var id: String; var at: String; var undo: Bool? }
    /// The cards its Park took out of Queued, offered back at Pick up.
    var shelved: [Shelved]?
    struct Shelved: Decodable, Equatable, Sendable { var id: String }
}
/// A study's page, on the board's lists or on its idea.
struct Study: Decodable, Equatable, Sendable {
    struct Decided: Decodable, Equatable, Sendable { var how: String; var words: String? }
    var name: String; var title: String; var note: String?; var card: String?
    var url: String?
    /// go or drop
    var decided: Decided?
    // on its idea only
    /// Those of its cards that are work in the app: with any, it isn't discarded.
    var tasks: [String]?
    var making: Bool?
}

struct InReviewCard: Decodable, Equatable, Sendable, Identifiable { var id: String; var text: String; var line: String?; var who: String?; var you: Bool? }

struct DoneGroup: Decodable, Equatable, Sendable {
    var version: String?
    var status: String
    var at: String?
    var count: Int
    struct Card: Decodable, Equatable, Sendable { var id: String?; var text: String; var at: String? }
    var cards: [Card]?
}

/// What is finished: each release's date, and each card's line with what it took.
struct Completed: Decodable, Equatable, Sendable {
    struct Release: Decodable, Equatable, Sendable { var tag: String; var date: String? }
    /// `id` is the line's own number ("F12"); its card is `stats.id`, or the code its text ends with.
    struct Line: Decodable, Equatable, Sendable { var text: String; var id: String?; var release: String?; var stats: Stats? }
    /// Its time at work, its tokens and what they cost, from the members' own records.
    struct Stats: Decodable, Equatable, Sendable {
        struct Tokens: Decodable, Equatable, Sendable { var input: Double; var output: Double; var cacheWrite: Double?; var cacheRead: Double?; var fresh: Double?; var sum: Double { input + output + (cacheWrite ?? 0) + (cacheRead ?? 0) } }
        struct Model: Decodable, Equatable, Sendable { var tokens: Tokens?; var cost: Double? }
        var id: String?
        var members: [String]?
        var sessions: Int?
        var from: String?
        var to: String?
        var wallMs: Double?
        var activeMs: Double?
        var tokens: Tokens?
        var models: [String: Model]?
        var cost: Double?
        var source: String?
        var pricesAt: String?
        var note: String?
    }
    var releases: [Release]?
    var lines: [Line]?
    // T1005, Metrics
    var stats: Shipped?
    var unreleasedDecisions: DecisionCounts?
    var prs: PullRequests?
}

struct Holder: Decodable, Equatable, Sendable {
    var kind: String; var who: String; var lead: String; var at: String?
    /// The minutes after which it is late, and the usual minutes of a landing.
    var late: Double?
    var of: Double?
    var red: Bool?
}

struct PmVitals: Decodable, Equatable, Sendable { var state: String; var since: Double; var tokens: Double?; var cost: Double? }

struct FeedbackCounts: Decodable, Equatable, Sendable { var held: Int; var new: Int }

/// `GET /api/feedback`: what other projects' PMs filed. Checked fields only, never the reporter's words.
struct FeedbackReport: Decodable, Equatable, Sendable, Identifiable {
    struct Held: Decodable, Equatable, Sendable { var rule: String; var field: String; var words: String }
    struct Sorted: Decodable, Equatable, Sendable { var kind: String; var area: String; var clusterKey: String?; var summary: String; var ask: String?; var causeGuess: String?; var by: String? }
    struct Evidence: Decodable, Equatable, Sendable { var kind: String; var value: String; var where_: String?; private enum CodingKeys: String, CodingKey { case kind, value, where_ = "where" } }
    var id: String
    var kind: String
    var at: String
    var project: String
    var release: String?
    var status: String
    var held: [Held]?
    var sorted: Sorted?
    var failed: String?
    var evidence: [Evidence]
    var unchecked: Int
    /// The decide waiting on it.
    var decide: String?
    var actions: [String]
    /// Who wants what and where it stands, in the board's own sentences. A board from before v0.83.0 sends neither.
    var who: String?
    var says: String?
    /// The card it became.
    var card: String?
    var commit: String?
}

/// `GET /api/feedback-quote`: the reporter's own words, by field. Shown as a quote, kept nowhere.
struct FeedbackQuote: Decodable, Equatable, Sendable { var id: String; var from: String; var words: [String: String] }

/// `GET /api/hello`: what this Ringmaster is, before any project is chosen.
struct Hello: Decodable, Equatable, Sendable {
    struct Named: Decodable, Equatable, Sendable { var name: String; var pmRunning: Bool? }
    var version: String?
    var release: String?
    var computer: String
    var projects: [Named]
}

/// `GET /api/usage`: each agent's use against its limits; an agent the computer doesn't have is null.
struct Usage: Decodable, Equatable, Sendable {
    struct Limit: Decodable, Equatable, Sendable { var title: String; var percent: Double; var resetsAt: String? }
    struct Record: Decodable, Equatable, Sendable { var name: String; var limits: [Limit] }
    var claude: Record?
    var codex: Record?
    var gemini: Record?

    struct Top: Equatable, Identifiable { var name: String; var limit: Limit; var id: String { name } }
    /// Each agent's fullest limit, as the web's rings show it; one whose reset has passed since reads 0.
    func tops(now: Date) -> [Top] {
        [claude, codex, gemini].compactMap { record in
            guard let record else { return nil }
            let limits = record.limits.map { limit in
                guard let at = limit.resetsAt.flatMap(When.date), at <= now else { return limit }
                return Limit(title: limit.title, percent: 0, resetsAt: nil)
            }
            return limits.max { $0.percent < $1.percent }.map { Top(name: record.name, limit: $0) }
        }
    }
}

/// The server's times are ISO, with or without fractions of a second, in UTC or with the computer's own offset.
enum When {
    static func date(_ iso: String) -> Date? {
        (try? Date(iso, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ?? (try? Date(iso, strategy: .iso8601))
    }
    /// Whether `a` is after `b`; a time that is missing or unreadable is before every other.
    static func later(_ a: String?, than b: String?) -> Bool {
        guard let a, !a.isEmpty else { return false }
        if let b, a.utf8.count == b.utf8.count, a.hasSuffix("Z"), b.hasSuffix("Z") { return a > b } // the board's own: no need to read them
        return (date(a) ?? .distantPast) > (b.flatMap(date) ?? .distantPast)
    }
    /// "10 min", "2 h", "Yesterday", "Dec 18"
    static func ago(_ iso: String, now: Date) -> String {
        guard let d = date(iso) else { return "" }
        let mins = Int(now.timeIntervalSince(d) / 60)
        if mins < 1 { return "Now" }
        if mins < 60 { return "\(mins) min" }
        if mins < 24 * 60 { return "\(mins / 60) h" }
        if mins < 48 * 60 { return "Yesterday" }
        return d.formatted(.dateTime.month(.abbreviated).day())
    }
    /// "2d 3h", "2h 10m", "5m"
    static func left(_ iso: String, now: Date) -> String? {
        date(iso).flatMap { $0 > now ? span(now, $0) : nil }
    }
    static func span(_ from: Date, _ to: Date) -> String {
        let mins = max(1, Int(to.timeIntervalSince(from) / 60)), hours = mins / 60, days = hours / 24
        return days > 0 ? "\(days)d \(hours % 24)h" : hours > 0 ? "\(hours)h \(mins % 60)m" : "\(mins)m"
    }
}
