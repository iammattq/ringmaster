// T1089: the map says "ready" only for cards nobody has taken up, and a worker with a name of its own (not eng<n>) shows
// in Building while its session is open. On 2026-12-27 one project's Queued said "6 ready" with nothing to start: four
// cards' workers had been closed, a named worker was on the fifth, and the sixth was the PM's own.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { progression, withNamed } from "../core/board/progress.mjs";
import { setNow, setPark } from "../core/status.mjs";
import { readState } from "../core/board/state.mjs";
import { captionLines, stations } from "../board/src/flow/model";
import { closedCard } from "../board/src/flow/StopList";
import type { BoardState } from "../board/src/api";

const at = "2026-12-20T10:00:00.000Z", T0 = Date.parse(at), iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const session = (more: object = {}) => ({ name: "tide-pump", task: "/x/tasks/T7-pump.md", branch: "feature/t7-pump", tree: "/team/tide-pump", started: T0, ...more });
const facts = (more: object = {}) => ({
  next: [], taken: [{ id: "T7", text: "Pump", at }], people: [{ who: "PM" }, { who: "eng1" }] as object[], registry: [session()] as object[],
  inbox: {}, queue: { decide: [], look: [] }, briefs: { T7: "# T7: The pump\n\n## Steps\n1. a\n2. b\n3. c\n" }, merges: [], now: T0 + 40 * 60_000, ...more,
});
const at7 = (more: object = {}) => progression(facts(more) as never).stages.T7;
const line = (kind: string, text: string, min: number, more: object = {}) => ({ kind, text, at: iso(min), ...more });

describe("a worker with its own name is in Building while its session is open", () => {
  it("at its start, saying who has it, as a pool worker's card does", () => {
    expect(at7()).toEqual({ stage: "building", who: "tide-pump", steps: 3 });
    expect(at7({ registry: [session({ name: "eng1", slot: true })], people: [{ who: "eng1", now: "T7: The pump" }] })).toEqual({ stage: "building", who: "eng1", steps: 3 });
    expect(progression(facts() as never).members).toEqual({ "tide-pump": ["T7"] });
  });
  it("with its later progress, and out of it at its done; a send-back brings it back", () => {
    const step = line("progress", "T7 step 2: the valve", 5), done = line("done", "T7: landed", 9);
    const p = progression(facts({ inbox: { "tide-pump": [step] } }) as never);
    expect(p.stages.T7).toEqual({ stage: "building", who: "tide-pump", step: 2, steps: 3, stepAt: iso(5) });
    expect(p.facts.T7.last).toEqual({ text: "T7 step 2: the valve", at: iso(5) });
    expect(at7({ inbox: { "tide-pump": [step, done] } })).toEqual({ stage: "review", who: "tide-pump" });
    expect(at7({ inbox: { "tide-pump": [step, done, line("answer", "T7: the seal leaks", 12, { back: true })] } }).stage).toBe("building");
  });
  it("paused by the designer: it stays where it stands, with their words, and isn't read as having nobody on it", () => {
    const paused = { at: iso(4), why: "frame rate first" }, taken = [{ ...(facts() as { taken: object[] }).taken[0], paused }];
    expect(at7({ taken })).toEqual({ stage: "building", who: "tide-pump", steps: 3, paused });
    expect(at7({ taken, registry: [], had: () => true, people: [] })).toEqual({ stage: "briefed", paused });
  });
  it("closed before its done: nobody on it after the 30 minutes, taken up before; a row left behind doesn't hold it", () => {
    const row = { who: "tide-pump", now: "T7: The pump", since: at }, gone = { registry: [], had: () => true };
    for (const people of [[], [row]]) {
      expect(at7({ ...gone, people })).toEqual({ stage: "briefed", nobody: true });
      expect(at7({ ...gone, people, now: T0 + 5 * 60_000 })).toEqual({ stage: "briefed" });
      expect(at7({ ...gone, people, inbox: { "tide-pump": [line("progress", "T7 step 1: x", 3)] } })).toEqual({ stage: "briefed", nobody: true });
    }
    // a done is still a done
    expect(at7({ ...gone, people: [row], inbox: { "tide-pump": [line("done", "T7: landed", 9)] } }).stage).toBe("review");
  });
  it("a row for a name no session was ever opened for, and a pool worker's, stay as they were", () => {
    expect(at7({ registry: [], people: [{ who: "lev (interface)", now: "T7: The pump" }] })).toMatchObject({ stage: "building", who: "lev" });
    expect(at7({ registry: [], had: () => true, people: [{ who: "eng1", now: "T7: The pump" }] })).toMatchObject({ stage: "building", who: "eng1" });
    // a pool worker's Building is its now alone: none, and its brief only says whose it is
    for (const slot of [true, undefined]) expect(at7({ registry: [session({ name: "eng1", slot })] })).toEqual({ stage: "briefed", who: "eng1" });
  });
  it("in a slot of its own (SLOT=1): in Building until its Claude has ended", () => {
    expect(at7({ registry: [session({ slot: true })] })).toMatchObject({ stage: "building", who: "tide-pump" });
    // ended before its done: as a closed window, though the slot's entry stays
    const row = { who: "tide-pump", now: "T7: The pump", since: at }, ended = { registry: [session({ slot: true, exited: T0 + 60_000 })], had: () => true };
    for (const people of [[], [row]]) for (const ls of [[], [line("progress", "T7 step 1: x", 3)]]) {
      expect(at7({ ...ended, people, inbox: { "tide-pump": ls } })).toEqual({ stage: "briefed", nobody: true });
    }
    // a pool worker's ended slot still names its card, as before
    expect(at7({ registry: [session({ name: "eng1", slot: true, exited: T0 + 60_000 })] })).toEqual({ stage: "briefed", who: "eng1" });
  });
  it("withNamed: its line from its brief, its own words kept, the same when run again", () => {
    const more = { say: (codes: string[], commit?: string) => codes.join(" · ") + ": The pump" + (commit ? " — " + commit : "") };
    const want = [{ who: "PM" }, { who: "tide-pump", tree: "/team/tide-pump", now: "T7: The pump", since: at }];
    const once = withNamed([{ who: "PM" }], [session()], more);
    expect(once).toEqual(want);
    expect(withNamed(once, [session()], more)).toEqual(want);
    expect(withNamed([{ who: "tide-pump", now: "T7: the valve", since: "s" }], [session()], more)).toEqual([{ who: "tide-pump", now: "T7: the valve", since: "s" }]);
    expect(withNamed([], [session({ task: "-" })], more)).toEqual([]);
    // its latest commit since it started goes on its line; a done takes the line off, a send-back brings it back
    const old = line("progress", "add the gate", -9, { commit: "a1" }), commit = line("progress", "add the valve", 5, { commit: "b2" }), done = line("done", "T7: landed", 9);
    const words = (...lines: object[]) => withNamed([], [session()], { ...more, inbox: () => lines })[0];
    expect(words(old).now).toBe("T7: The pump");
    expect(words(old, commit, line("progress", "T7 step 2: x", 6)).now).toBe("T7: The pump — add the valve");
    expect(words(commit, done)).toEqual({ who: "tide-pump", tree: "/team/tide-pump" });
    expect(words(line("done", "T3: landed", -5)).now).toBe("T7: The pump");
    expect(words(commit, done, line("answer", "T7: the seal leaks", 12, { back: true })).now).toBe("T7: The pump — add the valve");
    const people = [{ who: "tide-pump", now: "T7: x", since: "s", next: ["T9"] }];
    expect(withNamed(people, [], { had: () => true })).toEqual([{ who: "tide-pump", next: ["T9"] }]);
    expect(people[0]).toHaveProperty("now");
  });
});

describe("ringmaster status on a worker with its own name", () => {
  const pool = (open: string[]) => ({ size: 4, team: "/team", open });
  it("parks one whose session is open, and still refuses a name nobody has", () => {
    const b = { people: [{ who: "PM" }, { who: "eng1" }] as Record<string, unknown>[] };
    expect(setPark(b, "tide-pmup", "waits", pool(["tide-pump"]))).toBe(false);
    expect(setNow(b, "tide-pmup", "T7: x", "t", pool(["tide-pump"]))).toBe(false);
    expect(setPark(b, "tide", "waits", pool(["tide-pump"]))).toBe(false);
    expect(setPark(b, "tide-pump", "waits", pool([]))).toBe(false);
    expect(b.people).toHaveLength(2);
    expect(setPark(b, "tide-pump", "waits for the seal", pool(["tide-pump"]))).toBe(true);
    expect(b.people[2]).toEqual({ who: "tide-pump", tree: "/team/tide-pump", park: "waits for the seal", parkSince: expect.any(String) });
  });
  it("a parked one is in Building, as a parked pool worker is; once closed it isn't", () => {
    const people = [{ who: "tide-pump", park: "waits for the seal" }];
    expect(at7({ people })).toEqual(at7({ people: [{ ...people[0], now: "T7: The pump" }] }));
    expect(at7({ people }).stage).toBe("building");
    expect(at7({ people, registry: [], had: () => true })).toEqual({ stage: "briefed", nobody: true });
  });
});

describe("the board's state", () => {
  let dir: string, root: string;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
  const old = process.env.RINGMASTER_STATE_ROOT;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1089-")); root = dir + "/harbour";
    process.env.RINGMASTER_STATE_ROOT = dir + "/state";
    put(root + "/.ringmaster/config.json", { name: "harbour", dataDir: ".ringmaster", pool: 1 });
    put(root + "/.ringmaster/next.json", []);
    put(root + "/.ringmaster/taken.json", [{ id: "T7", text: "Pump", at: new Date(Date.now() - 40 * 60_000).toISOString() }]);
    put(root + "/.ringmaster/tasks/T7-pump.md", "# T7: The pump\n");
  });
  afterEach(() => { if (old === undefined) delete process.env.RINGMASTER_STATE_ROOT; else process.env.RINGMASTER_STATE_ROOT = old; fs.rmSync(dir, { recursive: true, force: true }); });
  const look = (people: object[], sessions: object) => {
    put(root + "/.ringmaster/team-status.json", { updated: at, people, done: [] });
    put(dir + "/state/harbour/sessions.json", sessions);
    const s = readState(root, { readOnly: true });
    return { stage: s.progress.stages.T7, waiting: s.waiting?.["tide-pump"] ?? null };
  };
  const opened = (event = "session-open") => put(dir + "/state/harbour/agents.jsonl", JSON.stringify({ at, event, name: "tide-pump" }) + "\n");
  const last = { "tide-pump": { session: "s", branch: "feature/t7-pump", task: "/x/tasks/T7-pump.md", at: T0 } };

  it("has the named worker on its card, says what it is parked on, and drops it with its session", () => {
    opened();
    expect(look([{ who: "PM" }], { members: [session()], last }).stage).toEqual({ stage: "building", who: "tide-pump" });
    const parked = look([{ who: "PM" }, { who: "tide-pump", park: "waits for the seal" }], { members: [session()], last });
    expect(parked).toEqual({ stage: { stage: "building", who: "tide-pump" }, waiting: { kind: "parked", text: "waits for the seal" } });
    expect(look([{ who: "PM" }, { who: "tide-pump", now: "T7: The pump", park: "waits for the seal" }], { members: [], last })).toEqual({ stage: { stage: "briefed", nobody: true }, waiting: null });
  });
  it("says its latest commit on the team list, as a pool worker's line does", () => {
    put(root + "/.ringmaster/team-status.json", { updated: at, people: [{ who: "PM" }], done: [] });
    put(dir + "/state/harbour/sessions.json", { members: [session()], last });
    const line = () => readState(root, { readOnly: true }).work.people.find((p: { who: string }) => p.who === "tide-pump");
    expect(line()).toMatchObject({ now: "T7: The pump" });
    put(root + "/.ringmaster/inbox/tide-pump.jsonl", JSON.stringify({ at: iso(5), kind: "progress", text: "T7: add the valve", commit: "b2" }) + "\n");
    expect(line()).toMatchObject({ now: "T7: The pump — add the valve" });
  });
  it("leaves the row of one whose window was opened untracked: its start is in `last`, but the registry never had it", () => {
    const row = [{ who: "PM" }, { who: "tide-pump", now: "T7: The pump" }];
    expect(look(row, { members: [], last }).stage).toEqual({ stage: "building", who: "tide-pump" });
    for (const event of ["session-open", "slot-open"]) {
      opened(event);
      expect(look(row, { members: [], last }).stage).toEqual({ stage: "briefed", nobody: true });
    }
  });
});

describe("Queued's caption on the map", () => {
  const now = T0 + 60 * 60_000, words = (n: number) => `T${n}`;
  const taken = (from: number, n: number, nobody?: boolean) => Array.from({ length: n }, (_, k) => ({ id: words(from + k), text: "Taken", at, nobody }));
  const map = ({ next = [], cards = [], members = {} as Record<string, string[]>, stages = {} }: { next?: object[]; cards?: { id: string; nobody?: boolean }[]; members?: Record<string, string[]>; stages?: object } = {}) =>
    stations({ next, taken: [], releases: null, tags: [], doneGroups: [], inReview: [],
      progress: { stages: { ...Object.fromEntries(cards.map(c => [c.id, { stage: "briefed", ...(c.nobody ? { nobody: true } : {}) }])), ...stages }, facts: {}, started: cards, members } } as unknown as BoardState, undefined, now);
  const sum = (caption: string) => (caption.match(/\d+/g) ?? []).reduce((n, x) => n + +x, 0);

  it("the real case's shape: nobody on four, one taken up, the named worker's in Building, and ready nowhere", () => {
    const p = progression({ next: [], taken: [1, 2, 3, 4, 7, 8].map(n => ({ id: words(n), text: "A card", at })), people: [{ who: "PM", now: "T8: tide-pump on T7" }],
      registry: [session()], had: () => true, inbox: {}, queue: { decide: [], look: [] }, briefs: {}, merges: [], now } as never);
    const stops = stations({ next: [], taken: [], releases: null, tags: [], doneGroups: [], inReview: [], progress: p } as unknown as BoardState, undefined, now);
    expect(stops[0]).toMatchObject({ caption: "4 nobody on it · 1 taken up", count: "5" });
    expect(stops[1].cards.map(c => [c.id, c.member])).toEqual([["T7", "tide-pump"]]);
    expect(JSON.stringify(stops.slice(0, 2))).not.toMatch(/ready/i);
  });
  it("a queued card with no hold is ready; held and frozen as before; the parts add up to the number", () => {
    const free = { id: "T20", text: "a", at }, held = { id: "T21", text: "b", at, hold: { reason: "waits for T20" } }, frozen = { id: "T22", text: "c", at, hold: { reason: "Freeze week" } };
    expect(map({ next: [free] })[0]).toMatchObject({ caption: "1 ready", count: "1" });
    expect(map({ next: [held, frozen] })[0].caption).toBe("1 held · 1 frozen");
    expect(map({ cards: taken(1, 1) })[0].caption).toBe("1 taken up");
    expect(map()[0].caption).toBe("Idle");
    const all = map({ next: [free, held, frozen], cards: [...taken(1, 4, true), ...taken(8, 2)] })[0];
    expect(all.caption).toBe("1 ready · 4 nobody on it · 2 taken up · 1 held · 1 frozen");
    expect(sum(all.caption)).toBe(+all.count);
  });
  it("breaks between its parts, two lines at most below a hundred of each", () => {
    expect(captionLines("4 nobody on it · 1 taken up")).toEqual(["4 nobody on it · 1 taken up"]);
    expect(captionLines("1 ready · 4 nobody on it · 2 taken up · 1 held · 1 frozen")).toEqual(["1 ready · 4 nobody on it", "2 taken up · 1 held · 1 frozen"]);
    const parts = ["99 ready", "99 nobody on it", "99 taken up", "99 held", "99 frozen"];
    for (let bits = 1; bits < 32; bits++) {
      const caption = parts.filter((_, i) => bits >> i & 1).join(" · "), lines = captionLines(caption);
      expect(lines.length, caption).toBeLessThanOrEqual(2);
      expect(lines.join(" · ")).toBe(caption);
    }
  });
});

describe("Queued's list says what its caption counts", () => {
  const item = { id: "T20", text: "A lamp", at };
  const state = (over: object, stage?: object) => ({ next: [], taken: [], releases: null, tags: [], doneGroups: [], inReview: [],
    progress: { stages: stage ? { T20: stage } : {}, facts: {}, started: stage ? [item] : [], members: {} }, ...over }) as unknown as BoardState;
  const tag = (s: BoardState) => { const stop = stations(s, undefined, T0 + 60 * 60_000)[0], { wait } = closedCard(s, stop.cards[0]); return [stop.caption, wait.words, wait.said]; };
  it.each([
    ["in the queue with no hold", state({ next: [item] }), ["1 ready", "Ready", "Ready"]],
    ["taken, and nobody on it", state({}, { stage: "briefed", nobody: true }), ["1 nobody on it", "Nobody on it", "Not started: taken, and nobody is on it"]],
    ["taken up", state({}, { stage: "briefed" }), ["1 taken up", "Taken up", "Taken up"]],
  ])("a card %s", (_, s, said) => { expect(tag(s)).toEqual(said); });
});
