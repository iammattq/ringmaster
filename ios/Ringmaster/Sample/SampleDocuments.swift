import Foundation

// Trailhead's documents, made up: one of each thing a document can have.
extension SamplePages {
    static let documents = Documents(documents: [
        Document(slug: "routes", subject: "How a route is drawn", draft: false, intro: "", error: "",
                 groups: [.init(name: "The line", note: "What you see on the map."), .init(name: "Long hikes", note: "")],
                 rules: [
                    rule("one-line", "", "A hike has **one** route, however many days it takes.", from: ["D-12"]),
                    rule("colour", "The line", "The route is a solid line, 4 points wide, in the map’s own accent.", from: ["D-12"]),
                    rule("planned", "The line", "A part you planned and haven’t walked is dashed.", from: ["D-31"], next: "A part you planned and haven’t walked is lighter, not dashed."),
                    rule("gaps", "The line", "Where the phone lost its signal, the two ends are joined with dots:\n\n- up to 200 m, without a word\n- over that, with “No signal here”", from: ["D-14"]),
                    rule("points", "Long hikes", "A route keeps one point for every 10 m. The rest are dropped when the hike is saved."),
                    rule("winter", "Long hikes", "Closed winter paths are drawn grey.", from: ["D-40"], ends: "2027-03-31"),
                 ],
                 open: [.init(title: "Two people on one hike.", text: "Is it one route or two, when they split up for an hour?")], domain: "reach"),
        Document(slug: "offline", subject: "Offline maps", draft: true, intro: "", error: "", groups: [],
                 rules: [rule("size", "", "A saved area is at most 500 MB.", from: ["D-44"]), rule("age", "", "It’s refreshed on Wi-Fi once it’s 30 days old.", from: ["D-44"])],
                 open: [.init(title: "Storage.", text: "What goes first when the phone is full?"), .init(title: "Names.", text: "Does a saved area get a name by itself?")], domain: "reach"),
        Document(slug: "colours", subject: "Map colours", draft: false, intro: "", error: "“Contrast” is in the file twice", groups: [], rules: [], open: [], domain: "reach"),
        Document(slug: "hike", subject: "What counts as a hike", draft: false, intro: "", error: "", groups: [],
                 rules: [rule("start", "", "A hike starts when you press Start, never by itself.", from: ["D-3"]), rule("short", "", "Under 200 m it isn’t saved.", from: ["D-3"])], open: [], domain: "progression"),
        Document(slug: "undo", subject: "Editing and undo", draft: false, intro: "", error: "", groups: [],
                 rules: [rule("keep", "", "A deleted hike can be put back for 30 days.", from: ["D-37"])], open: [], domain: "progression"),
        Document(slug: "sharing", subject: "What is shared, and with whom", draft: false, intro: "", error: "", groups: [],
                 rules: [rule("off", "", "Nothing is shared until you share it.", from: ["D-8"]), rule("home", "", "The first and last 300 m are left out of a shared route.", from: ["D-9"])], open: [], domain: "team"),
        Document(slug: "cut", subject: "How a release is cut", draft: false, intro: "", error: "", groups: [],
                 rules: [rule("day", "", "A release goes out on a weekday, before noon.", from: ["D-20"])], open: [], domain: "release"),
    ], domains: [.init(key: "reach", name: "Maps"), .init(key: "progression", name: "Hikes"), .init(key: "team", name: "Accounts"), .init(key: "release", name: "Releases"), .init(key: "cost", name: "What it costs")])

    private static func rule(_ name: String, _ group: String, _ text: String, from: [String] = [], ends: String = "", next: String? = nil) -> Document.Rule {
        .init(name: name, group: group, text: text, ends: ends, from: from.map { .init(id: $0) }, next: next.map { .init(wording: $0) })
    }
}
