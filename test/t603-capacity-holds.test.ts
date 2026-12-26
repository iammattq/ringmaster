// T603 (D-effq D): holds for a full pool, written by the harness. A queued card the Touches and H holds leave ready
// gets a free pool member in queue order; with none left it is held "no free member", automatically, by `ringmaster
// next` and the PM's stop check, and the run after a member frees lifts it. hold-ready and queued-no-reason stay quiet
// while no member can start the card; idle-beside-held is unchanged. Each change of a card's state goes on the metrics
// log. Run as the CLI and the hook run them, against a scratch project.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, PM, data, dir, env, guard, read, repo, write } from "./helpers/harness";
import { memberTree } from "./helpers/member-tree";
import { freeMinutes } from "../core/metrics-events.mjs";
import { freeMembers, isCapacityHold, queueState, refreshHolds } from "../core/tiers.mjs";

function next(args: string[] = []) {
  const r = spawnSync("node", [`${CORE}/next.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const refusedRules = () => events().filter(e => e.kind === "refused").map(e => e.rule);
const states = (code: string) => events().filter(e => e.kind === "queue-state" && e.code === code).map(e => e.state);
function board(people: Record<string, unknown>[]) {
  const b = read(data("team-status.json"));
  b.people = people;
  write(data("team-status.json"), b);
}
const pool = (n: number) => write(data("settings.json"), { pool: n });
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "feature", ...extra });
const queue = (...items: Record<string, unknown>[]) => write(data("next.json"), items);
const held = (id: string) => read(data("next.json")).find((x: { id: string }) => x.id === id)?.hold;
const BUSY = [{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2", now: "T51: two" }];

describe("the capacity hold (T603)", () => {
  it("every pool member busy: the ready card is held 'no free member', and queued-no-reason says nothing", () => {
    pool(2);
    board(BUSY);
    queue(card("T60"));
    const why = guard({});
    expect(why).not.toContain("waiting with no reason");
    expect(refusedRules()).not.toContain("queued-no-reason");
    expect(held("T60")).toMatchObject({ reason: "no free member (pool of 2, all busy)", pool: true, auto: { why: "pool" } });
    expect(states("T60")).toEqual(["startable"]);
    // next lists it as the harness's
    expect(next().out).toContain("held: no free member (pool of 2, all busy) (automatic)");
  });

  it("a member frees: the next run lifts the hold, and queued-no-reason asks for the card again", () => {
    pool(2);
    board(BUSY);
    queue(card("T60"));
    guard({});
    const at = held("T60").at;
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    expect(guard({})).toContain("1 queued card is waiting with no reason: T60");
    expect(held("T60")).toBeUndefined();
    expect(states("T60")).toEqual(["startable", "free"]);
    expect(at).toBeTruthy();
  });

  it("one member free, two ready cards: the first in queue order gets it, the second waits naming it", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    queue(card("T60"), card("T61"));
    const why = guard({});
    expect(why).toContain("1 queued card is waiting with no reason: T60.");
    expect(held("T60")).toBeUndefined();
    expect(held("T61")).toMatchObject({ reason: "no free member (pool of 2: the free one goes to T60, ahead of it)", auto: { why: "pool" } });
    expect(states("T60")).toEqual(["free"]);
    expect(states("T61")).toEqual(["startable"]);
  });

  it("a pool slot with no row is free (the team opens it); a parked member is busy", () => {
    pool(3);
    board([...BUSY]);
    queue(card("T60"));
    guard({});
    expect(held("T60")).toBeUndefined();
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2", park: "waiting on the designer" }]);
    guard({});
    expect(held("T60")?.reason).toBe("no free member (pool of 2, all busy)");
  });

  it("a member whose last report is done (its card in review) is free: team auto's pick takes it when no other is", () => {
    pool(2);
    board(BUSY);
    write(data("inbox/eng2.jsonl"), JSON.stringify({ at: ago(5), kind: "done", text: "T51 landed", hash: "abc12345", branch: "t51-x" }) + "\n");
    queue(card("T60"));
    expect(guard({})).toContain("waiting with no reason: T60");
    expect(held("T60")).toBeUndefined();
  });

  it("a hold the PM wrote is never touched, and takes no member from the count", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    queue(card("T59", { hold: { reason: "waits for v0.40.0", at: ago(10) } }), card("T60"));
    guard({});
    expect(held("T59")).toMatchObject({ reason: "waits for v0.40.0" });
    expect(held("T60")).toBeUndefined();
    expect(states("T59")).toEqual(["blocked"]);
  });

  it("team auto's own no-free-member hold (pool: true) is the harness's too: lifted once a member frees", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    queue(card("T60", { hold: { reason: "no free member to start it (pool of 2): eng1: busy; eng2: busy", at: ago(10), pool: true } }));
    expect(guard({})).toContain("waiting with no reason: T60");
    expect(held("T60")).toBeUndefined();
    // and while the pool is full, its words stand: not refused as the PM's own loose hold beside an idle member
    board(BUSY);
    queue(card("T60", { hold: { reason: "no free member to start it (pool of 2): eng1: busy; eng2: busy", at: ago(10), pool: true } }));
    const why = guard({});
    expect(why).not.toContain("waiting with no reason");
    expect(why).not.toContain("names no code it waits for");
    expect(held("T60")?.reason).toBe("no free member to start it (pool of 2): eng1: busy; eng2: busy");
  });

  it("idle-beside-held is unchanged: an idle member beside the PM's loose hold is still refused", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    queue(card("T60", { hold: { reason: "step 3 of 5", at: ago(10) } }));
    expect(guard({})).toContain("eng2 is idle while a held card names no code it waits for");
    expect(refusedRules()).toContain("idle-beside-held");
  });

  it("an unqueued card logs its state gone", () => {
    pool(2);
    board(BUSY);
    queue(card("T60"));
    next();
    expect(next(["unqueue", "T60", "not needed"]).code).toBe(0);
    expect(states("T60")).toEqual(["startable", "gone"]);
    // and only once: the next run doesn't log it gone again
    next();
    expect(states("T60")).toEqual(["startable", "gone"]);
  });

  it("free is team auto's pick's free: a done member with uncommitted work stays busy, so team auto's hold stands (review 1)", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    write(data("inbox/eng2.jsonl"), JSON.stringify({ at: ago(5), kind: "done", text: "T51 landed", hash: "abc12345", branch: "t51-x" }) + "\n");
    // its worktree (the project's team folder, ../proj-team/eng2) has a file it never committed
    const tree = memberTree(repo, `${dir}/proj-team/eng2`);
    fs.writeFileSync(`${tree}/left.txt`, "x");
    const words = "no free member to start it (pool of 2): eng1: busy; eng2: 1 uncommitted file";
    queue(card("T60", { hold: { reason: words, at: ago(10), pool: true } }));
    const why = guard({});
    expect(why).not.toContain("waiting with no reason");
    expect(refusedRules()).not.toContain("queued-no-reason");
    expect(held("T60")?.reason).toBe(words);
    expect(states("T60")).toEqual(["startable"]);
    // committed: free, and the hold lifts
    fs.rmSync(`${tree}/left.txt`);
    expect(guard({})).toContain("waiting with no reason: T60");
    expect(held("T60")).toBeUndefined();
  });

  it("taken under another code (--as): the queued code's free spell ends at the take, and it is logged gone once", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    queue(card("T60"));
    next();
    expect(states("T60")).toEqual(["free"]);
    write(data("tasks/T60-x.md"), "# T60: x\n");
    expect(next(["take", "T60", "--as", "T61"]).code).toBe(0);
    expect(states("T60")).toEqual(["free", "gone"]);
    next();
    expect(states("T60")).toEqual(["free", "gone"]);
    // the spell closed at the take: an hour on, it still counts only the seconds it stood
    const f = freeMinutes(events(), { until: Date.now() + 3_600_000 });
    expect(f.cards.T60 ?? 0).toBeLessThan(1);
    expect(events().find(e => e.kind === "started")?.code).toBe("T61");
  });

  it("a card held for want of a member is logged free from the member's done, not from the run that lifts it (review 1)", () => {
    pool(2);
    board(BUSY);
    queue(card("T60"));
    guard({});
    // held an hour ago (its hold's time, its startable on the log and kept)
    const list = read(data("next.json"));
    list[0].hold.at = ago(60);
    write(data("next.json"), list);
    write(data("metrics/queue-states.json"), { T60: { state: "startable", at: ago(60) } });
    const log = events().map(e => (e.code === "T60" ? { ...e, at: ago(60) } : e));
    fs.writeFileSync(data("metrics/events.jsonl"), log.map(e => JSON.stringify(e)).join("\n") + "\n");
    write(data("inbox/eng2.jsonl"), JSON.stringify({ at: ago(20), kind: "done", text: "T51 landed", hash: "abc12345", branch: "t51-x" }) + "\n");
    guard({});
    const free = events().find(e => e.kind === "queue-state" && e.code === "T60" && e.state === "free");
    expect(Math.abs(Date.parse(free.at) - Date.parse(ago(20)))).toBeLessThan(5_000);
    expect(freeMinutes(events()).cards.T60).toBeGreaterThanOrEqual(19.9);
  });
});

describe("hold-ready beside a full pool (T603)", () => {
  function setup() {
    write(data("taken.json"), [{ id: "T50", text: "the blocker", at: ago(120), category: "feature" }]);
    write(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(30), kind: "done", text: "T50 round 1 landed", hash: "abc12345", branch: "t50-board" }) + "\n");
    queue(card("T60", { hold: { reason: "after T50: stacks on its board", at: ago(60), after: ["T50"] } }));
  }
  it("quiet while no member is free to start it", () => {
    pool(2);
    board(BUSY);
    setup();
    expect(guard({})).not.toMatch(/ready, their blockers done|is ready, its blockers done|A held card is ready/);
    expect(refusedRules()).not.toContain("hold-ready");
  });
  it("quiet while the one free member goes to a ready card ahead of it", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    setup();
    const list = read(data("next.json"));
    queue(card("T58"), ...list);
    guard({});
    expect(refusedRules()).toContain("queued-no-reason");
    expect(refusedRules()).not.toContain("hold-ready");
  });
  it("refused as before with a member free for it", () => {
    pool(2);
    board([{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2" }]);
    setup();
    expect(guard({})).toContain("A held card is ready");
    expect(refusedRules()).toContain("hold-ready");
  });
});

describe("refreshHolds' capacity pass, in process (T603)", () => {
  const members = (free: string[], size = 3) => () => ({ size, free, busy: [] });
  let saved: Record<string, { state: string; at: string }> = {};
  const io = (log: Record<string, unknown>[], free: string[]) => ({ taken: [], board: { people: [] }, members: members(free), log: (e: Record<string, unknown>) => log.push(e), states: () => saved, saveStates: (m: typeof saved) => { saved = m; } });
  const kept = () => Object.fromEntries(Object.entries(saved).map(([c, v]) => [c, v.state]));
  it("gives the free members to the ready cards in queue order and logs each state change once", () => {
    saved = {};
    const log: Record<string, unknown>[] = [];
    const list: Record<string, any>[] = [{ id: "ZZ901", text: "a" }, { id: "ZZ902", text: "b" }, { id: "ZZ903", text: "c" }];
    expect(refreshHolds(list, io(log, ["eng2"]))).toBe(true);
    expect(kept()).toEqual({ ZZ901: "free", ZZ902: "startable", ZZ903: "startable" });
    expect(list[0].hold).toBeUndefined();
    expect(list[2].hold.reason).toBe("no free member (pool of 3: the free one goes to ZZ901, ahead of it)");
    expect(log).toEqual([{ kind: "queue-state", code: "ZZ901", state: "free" }, { kind: "queue-state", code: "ZZ902", state: "startable" }, { kind: "queue-state", code: "ZZ903", state: "startable" }]);
    // nothing new: nothing changes, nothing logged
    const at = list[1].hold.at;
    expect(refreshHolds(list, io(log, ["eng2"]))).toBe(false);
    expect(log).toHaveLength(3);
    // the words change (all busy now), the time stays: one wait
    refreshHolds(list, io(log, []));
    expect(list[1].hold).toMatchObject({ reason: "no free member (pool of 3, all busy)", at });
    expect(list[0].hold.reason).toBe("no free member (pool of 3, all busy)");
    expect(log.at(-1)).toEqual({ kind: "queue-state", code: "ZZ901", state: "startable" });
    // a card gone from the queue leaves the kept states
    refreshHolds(list.slice(1), io(log, []));
    expect(kept()).toEqual({ ZZ902: "startable", ZZ903: "startable" });
    // and its last state ends: gone (a take under another code, or any route off next.json)
    expect(log.at(-1)).toEqual({ kind: "queue-state", code: "ZZ901", state: "gone" });
  });

  it("dates a lifted capacity hold's free from its member's freeing, never before the hold nor after now", () => {
    const t = (min: number) => Date.now() - min * 60_000;
    const iso = (min: number) => new Date(t(min)).toISOString();
    // ZZ901's startable was logged 35 min ago (after its hold's time: team auto wrote it, a later run logged it)
    saved = { ZZ901: { state: "startable", at: iso(35) }, ZZ902: { state: "startable", at: iso(10) }, ZZ903: { state: "startable", at: iso(60) } };
    const log: Record<string, unknown>[] = [];
    const hold = (min: number) => ({ reason: "no free member (pool of 3, all busy)", at: new Date(t(min)).toISOString(), pool: true, auto: { why: "pool" } });
    const list: Record<string, any>[] = [{ id: "ZZ901", text: "a", hold: hold(60) }, { id: "ZZ902", text: "b", hold: hold(10) }, { id: "ZZ903", text: "c", hold: hold(60) }];
    // eng3 freed 30 min ago, eng2 40 min ago, eng4 with no time known: the earliest freed goes to the first card
    const members = () => ({ size: 3, free: ["eng3", "eng2", "eng4"], busy: [], since: { eng3: t(30), eng2: t(40) } });
    refreshHolds(list, { ...io(log, []), members });
    const at = (code: string) => log.find(e => e.code === code)?.at as string | undefined;
    // freed 40 min ago, but its startable went on the log 35 min ago: free from then, never before it
    expect(Math.abs(Date.parse(at("ZZ901")!) - t(35))).toBeLessThan(2_000);
    // held only 10 min: free from the hold's time, not the member's 30
    expect(Math.abs(Date.parse(at("ZZ902")!) - t(10))).toBeLessThan(2_000);
    // no time known: now (no at of its own: append dates it)
    expect(at("ZZ903")).toBeUndefined();
    expect(log.map(e => e.state)).toEqual(["free", "free", "free"]);
  });

  it("never asks for the members when no card is ready", () => {
    let asked = 0;
    saved = {};
    const list: Record<string, any>[] = [{ id: "ZZ901", text: "a", hold: { reason: "the designer's call", at: "t" } }];
    refreshHolds(list, { ...io([], []), members: () => { asked++; return { size: 1, free: [], busy: [] }; } });
    expect(asked).toBe(0);
    expect(kept()).toEqual({ ZZ901: "blocked" });
  });

  it("queueState tells the three states apart", () => {
    expect(queueState(undefined)).toBe("free");
    expect(queueState({ reason: "no free member", pool: true, auto: { why: "pool" } })).toBe("startable");
    expect(queueState({ reason: "after T1, four harness cards being built", auto: { after: "T1", why: "H" } })).toBe("startable");
    expect(queueState({ reason: "after T1, same core/x.mjs", auto: { after: "T1", why: "touches" } })).toBe("blocked");
    expect(queueState({ reason: "waits for D-T1", after: [] })).toBe("blocked");
    expect(isCapacityHold({ reason: "x", pool: true })).toBe(true);
    expect(isCapacityHold({ reason: "x", auto: { why: "touches" } })).toBe(false);
  });

  it("freeMembers: free by team auto's pick (whyNotFree), a park busy, an in-review member free, since from its done", () => {
    const board = { people: [{ who: "eng1", now: "T1: x" }, { who: "eng2" }, { who: "eng3", park: "waits" }, { who: "eng4", now: "T4: y" }, { who: "eng5" }, { who: "eng6" }] };
    const whys: Record<string, [string, string]> = {
      eng1: ["has a task on the board (T1: x) and no window", "has a task on the board (T1: x) and no window"],
      eng2: ["", ""],
      eng3: ["", ""],
      eng4: ["its last card can come back: T4 is in review (done, not merged)", ""],
      eng5: ["finished, but 2 uncommitted files in eng5", "finished, but 2 uncommitted files in eng5"],
      eng6: ["its last card can come back: T6 (a look) is open on the queue", "its question is unanswered"],
    };
    const why = (n: string, o: { review?: boolean } = {}) => whys[n][o.review === false ? 1 : 0];
    const inbox = { eng4: [{ at: "2026-12-12T05:00:00Z", kind: "done", text: "T4 landed" }, { at: "2026-12-12T05:10:00Z", kind: "answer", text: "ok" }], eng2: [{ at: "2026-12-12T04:00:00Z", kind: "progress", text: "step" }] };
    const m = freeMembers({ size: 6, board, why, inbox });
    expect(m.free).toEqual(["eng2", "eng4"]);
    expect(m.busy.map(([n]) => n)).toEqual(["eng1", "eng3", "eng5", "eng6"]);
    expect(m.busy[1]).toEqual(["eng3", "parked: waits"]);
    expect(m.since).toEqual({ eng4: Date.parse("2026-12-12T05:00:00Z") });
  });
});
