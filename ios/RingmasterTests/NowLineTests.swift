import Foundation
import Testing
@testable import Ringmaster

private func plain(_ text: String) -> String { text.replacing("\u{a0}", with: " ") }

struct NowLineTests {
    @Test func whatNeedsYou() {
        #expect([0, 1, 3].map { plain(NowLine.ending($0, old: false)) } == ["Nothing needs you.", "One thing needs you.", "3 things need you."])
    }
    /// What was asked then still waits: only "Nothing" is about the time it was read.
    @Test func oldDataIsInThePast() {
        #expect([0, 1, 3].map { plain(NowLine.ending($0, old: true)) } == ["Nothing needed you then.", "One thing needs you.", "3 things need you."])
    }
    @Test func theServersOwnLookIsOld() throws {
        let at = "2026-12-24T14:40:00.000Z", now = try #require(When.date(at))
        #expect(!NowLine(text: "Work is moving.").isOld(at: at, now: now))
        #expect(!NowLine(text: "Work is moving.", seen: "2026-12-24T14:25:01.000Z").isOld(at: at, now: now))
        #expect(NowLine(text: "Can’t tell.", seen: "2026-12-24T14:25:00.000Z").isOld(at: at, now: now))
        #expect(NowLine(text: "Can’t tell.", seen: at, blind: "2026-12-24T14:10:00Z").isOld(at: at, now: now))
    }
    /// The server stops looking and sends nothing more: the last state gets old on the phone. A phone whose clock is behind goes by the state's time.
    @Test func itGetsOldWithNoNewState() throws {
        let at = "2026-12-24T14:40:00.000Z", then = try #require(When.date(at)), line = NowLine(text: "Work is moving.", seen: "2026-12-24T14:38:00.000Z")
        #expect(!line.isOld(at: at, now: then + 12 * 60) && line.isOld(at: at, now: then + 13 * 60))
        #expect(!line.isOld(at: at, now: then - 3600) && NowLine(text: "Can’t tell.", seen: "2026-12-24T14:20:00.000Z").isOld(at: at, now: then - 3600))
        var s = SampleSource.state
        s.queue = Queue(decide: [], look: []); s.questions = nil; s.releases = nil; s.watch = nil; s.at = at; s.nowLine = line
        #expect(NowLine.said(s, offline: false, now: then).map { plain($0.ending) } == "Nothing needs you.")
        #expect(NowLine.said(s, offline: false, now: then + 3600).map { plain($0.ending) } == "Nothing needed you then.")
    }
    /// Counted as For you counts, in the same state.
    @Test func overTheMap() throws {
        var s = SampleSource.state
        let now = try #require(When.date(s.at))
        #expect(NowLine.said(s, offline: false, now: now).map { [$0.text, plain($0.ending)] } == ["Work is moving: things are being built, reviewed and tested.", "\(s.waiting.count) things need you."] && s.waiting.count == 6)
        s.queue = Queue(decide: s.queue.decide.filter { $0.id == "D-14" }, look: []); s.questions = nil; s.releases = nil; s.watch = nil
        #expect(s.waiting.map(\.id) == ["D-14"] && NowLine.said(s, offline: false, now: now).map { plain($0.ending) } == "One thing needs you." && NowLine.said(s, offline: false, now: now)?.opens == true)
        s.queue.decide = []
        #expect(s.waiting.isEmpty && NowLine.said(s, offline: false, now: now).map { plain($0.ending) } == "Nothing needs you." && NowLine.said(s, offline: false, now: now)?.opens == false)
        #expect(NowLine.said(s, offline: true, now: now).map { plain($0.ending) } == "Nothing needed you then.")
        s.nowLine?.text = ""
        #expect(NowLine.said(s, offline: false, now: now) == nil)
        s.nowLine = nil
        #expect(NowLine.said(s, offline: false, now: now) == nil && NowLine.said(s, offline: true, now: now) == nil)
    }
    @Test func readFromTheBoard() throws {
        let line = try JSONDecoder().decode(NowLine.self, from: Data(#"{"text":"Work is moving.","seen":"2026-12-24T14:40:00.000Z","kind":"moving"}"#.utf8))
        #expect(line == NowLine(text: "Work is moving.", seen: "2026-12-24T14:40:00.000Z"))
        #expect(try state(#"{"text":"Work is moving.","seen":"2026-12-24T14:40:00.000Z"}"#).nowLine == line)
    }
    /// A sentence that can't be read is no sentence: the rest of the state still loads.
    @Test(arguments: ["{}", #"{"text":null}"#, #"{"text":7}"#, #"{"text":"Work is moving.","seen":1767276000}"#, #"{"text":"Work is moving.","blind":{}}"#, "null", #""Work is moving.""#, "[]"])
    func anOddSentenceIsNone(_ odd: String) throws {
        let s = try state(odd), now = try #require(When.date(s.at))
        #expect(s.nowLine == nil && NowLine.said(s, offline: false, now: now) == nil && s.project.name == "Trailhead" && s.next.map(\.id) == ["T20"])
    }
    private func state(_ line: String) throws -> BoardState {
        try JSONDecoder().decode(BoardState.self, from: Data(#"{"nowLine":\#(line),"project":{"name":"Trailhead"},"projects":[],"queue":{"decide":[],"look":[]},"answers":{},"work":{"people":[]},"todo":[],"next":[{"at":"2026-12-24T12:00:00.000Z","text":"Its own words","id":"T20"}],"at":"2026-12-24T14:40:00.000Z"}"#.utf8))
    }
    /// The server writes `seen` with its computer's own offset.
    @Test func aTimeWithAnOffset() throws {
        let at = try #require(When.date("2026-01-01T14:00:00.000Z"))
        for iso in ["2026-01-01T09:00:00-05:00", "2026-01-01T09:00:00.000-05:00", "2026-01-01T19:30:00+05:30", "2026-01-01T14:00:00Z"] { #expect(When.date(iso) == at, "\(iso)") }
        let line = NowLine(text: "Work is moving.", seen: "2026-01-01T09:00:00-05:00")
        #expect(!line.isOld(at: "2026-01-01T14:14:59.000Z", now: at) && line.isOld(at: "2026-01-01T14:15:00.000Z", now: at))
    }
}
