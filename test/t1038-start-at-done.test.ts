// T1038 (D-T1035hold): a card held on a file it shares with a running card can start once that card is done, stacked on its
// branch, and not only when it lands. Every place that names the start prints one command, and following it is refused nowhere.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, data, env, git, guard, read, repo, state, write } from "./helpers/harness";

type Item = { id: string; hold?: { reason: string; at: string; auto?: { after?: string; why: string; cards?: string[]; base?: string; lands?: boolean }; after?: string[]; stacked?: string[] } };
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: new Date(Date.now() - 6_000_000).toISOString(), category: "fix", ...extra });
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: x\n\nTouches: ${touches}\n\nDone = y\n\nStop if: z\n\nSettled: none\n`);
const node = (file: string, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/${file}`, ...a], { env: env(PM), cwd: repo, encoding: "utf8" }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const next = (...a: string[]) => node("next.mjs", ...a);
const start = (id: string, base = "") => node("tiers.mjs", "untaken", `feature/${id.toLowerCase()}-x`, `tasks/${id}-x.md`, ...(base ? ["--base", base] : []));
/** Runs a snippet importing the core as the check-in and the landing do; its last expression is printed as JSON. */
const run = (code: string) => { const r = spawnSync("node", ["--input-type=module", "-e", code], { env: env(PM), cwd: repo, encoding: "utf8" }); expect(r.status, r.stderr).toBe(0); return JSON.parse(r.stdout); };
/** Card `id` running on `branch`, made from `from`, its branch changing `files` and its brief naming them. */
const running = (id: string, branch: string, files: string[], { from = "main", tier = "V", member = "" } = {}) => {
  git("checkout", "-q", "-b", branch, from);
  for (const f of files) write(`${repo}/${f}`, `${id}\n`);
  git("add", "--", ...files); git("commit", "-q", "-m", `${id} step 1`); git("checkout", "-q", "main");
  if (from !== "main") git("config", `branch.${branch}.ringmasterBase`, from);
  brief(id, files.join(", "));
  write(data("taken.json"), [...read(data("taken.json")), card(id, { tier })]);
  fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", at: new Date().toISOString(), branch, codes: [id], ...(member ? { member } : {}) }) + "\n");
};
let clock = Date.now() - 600_000;
const say = (line: Record<string, unknown>) => { clock += 1000; fs.mkdirSync(data("inbox"), { recursive: true }); fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date(clock).toISOString(), ...line }) + "\n"); };
const done = (id: string, branch: string) => say({ kind: "done", text: `${id}: x`, branch });
const back = (branch: string) => say({ kind: "answer", back: true, text: "one more thing", branch });
/** The queue after `ringmaster next` brought its holds up to date. */
const hold = (id: string) => { expect(next().code).toBe(0); return (read(data("next.json")) as Item[]).find(x => x.id === id)?.hold; };

beforeEach(() => {
  write(`${repo}/.gitignore`, ".ringmaster/\n");
  git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "start");
  write(data("next.json"), []); write(data("taken.json"), []); write(data("metrics/events.jsonl"), "");
});

const KINDS = [["shared files", "V", "src/rail.ts", "touches"], ["the harness line", "H", "core/ask.mjs", "H"]] as const;
describe.each(KINDS)("held on %s", (_, tier, file, why) => {
  beforeEach(() => {
    running("T3", "feature/t3-rail", [file], { tier });
    brief("T5", file);
    write(data("next.json"), [card("T5", { tier })]);
  });

  it("ready at the other card's done and not before; held again, as a new hold, when that one is sent back", () => {
    const held = hold("T5");
    expect(held).toMatchObject({ reason: `after T3, same ${file}`, auto: { after: "T3", why, cards: ["T3"] } });
    expect(held?.auto).not.toHaveProperty("base");
    done("T3", "feature/t3-rail");
    const ready = hold("T5");
    expect(ready).toMatchObject({ reason: held?.reason, at: held?.at, auto: { after: "T3", why, base: "feature/t3-rail" } });
    back("feature/t3-rail");
    const again = hold("T5");
    expect(again?.auto).not.toHaveProperty("base");
    expect(again?.at).not.toBe(ready?.at);
    done("T3", "feature/t3-rail");
    expect(hold("T5")?.auto?.base).toBe("feature/t3-rail");
  });

  it("not while a safety question on that card is open: a dispute with no answer, or a confirmed finding at its head", () => {
    done("T3", "feature/t3-rail");
    write(data("decisions.json"), { decide: [{ id: "D-T3security", title: "x" }], look: [], run: [] });
    expect(hold("T5")?.auto).not.toHaveProperty("base");
    const answer = (a: string) => write(data("decisions-answers.json"), { "D-T3security": a });
    answer("Require a fix");
    expect(hold("T5")?.auto).not.toHaveProperty("base");
    answer("Dismiss the finding");
    expect(hold("T5")?.auto?.base).toBe("feature/t3-rail");
    const head = git("rev-parse", "feature/t3-rail").trim();
    const verdict = (v: object) => write(`${state}/security-verdicts/${createHash("sha256").update(`feature/t3-rail:${head}`).digest("hex")}.json`, v);
    verdict({ verdict: "confirmed" });
    expect(hold("T5")?.auto).not.toHaveProperty("base");
    // cleared from the board: the ledger has the answer
    verdict({ verdict: "disputed", decide: "D-T3security" });
    write(data("decisions.json"), { decide: [], look: [], run: [] }); write(data("decisions-answers.json"), {});
    const filed = (a: string) => write(data("decided.md"), `# Decided\n\n## General\n- D-T3security · 2026-12-26 · Require a safety fix? — ${a}\n`);
    filed("Require a fix");
    expect(hold("T5")?.auto).not.toHaveProperty("base");
    filed("Dismiss the finding");
    expect(hold("T5")?.auto?.base).toBe("feature/t3-rail");
  });

  it("the list, the guard, the landing and the check-in print one command, and following it is refused nowhere", () => {
    done("T3", "feature/t3-rail");
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ name: "eng1", now: "" }, { name: "eng2", now: "" }], done: [] });
    const command = "start it stacked: ringmaster next take T5, then ringmaster team … --base feature/t3-rail";
    expect(next().out).toContain(command);
    const landing = run(`const { startable } = await import("${CORE}/suite.mjs"); console.log(JSON.stringify(startable({ members: () => ({ size: 2, free: ["eng2"], busy: [], since: {} }) })))`);
    expect(landing.cards).toEqual([{ id: "T5", how: expect.stringContaining(command) }]);
    const checkin = run(`const { canStart } = await import("${CORE}/checkin.mjs"); const { holdFacts } = await import("${CORE}/tiers.mjs"); console.log(JSON.stringify(canStart({ list: ${JSON.stringify(read(data("next.json")))}, ...holdFacts() })))`);
    expect(checkin).toEqual({ T5: `T5 can start: T3 is done; ${command}` });
    expect(guard({})).toContain(command);
    const take = next("take", "T5");
    expect(take.code, take.err).toBe(0);
    expect(take.err).toContain("Start it stacked: ringmaster team … --base feature/t3-rail");
    expect(start("T5").code).toBe(1); // a plain start is refused, so nothing may ask for one
    expect(start("T5", "feature/t3-rail")).toMatchObject({ code: 0, err: "" });
  });

  it("two unlanded cards: waits until one branch holds both, or one has landed", () => {
    const other = file.replace(/\w+\.(\w+)$/, "list.$1");
    running("T4", "feature/t4-list", [other], { tier });
    brief("T5", `${file}, ${other}`);
    done("T3", "feature/t3-rail");
    expect(hold("T5")).toMatchObject({ reason: `after T4, same ${other}`, auto: { cards: ["T3", "T4"] } });
    done("T4", "feature/t4-list");
    const both = hold("T5");
    expect(both?.auto).toMatchObject({ lands: true });
    expect(both?.auto).not.toHaveProperty("base");
    write(data("taken.json"), (read(data("taken.json")) as Item[]).map(t => (t.id === "T3" ? { ...t, finished: { at: "t", by: "merge" } } : t)));
    expect(hold("T5")?.auto).toMatchObject({ cards: ["T4"], base: "feature/t4-list" });
  });

  it("two, one stacked on the other: ready on the upper one's branch", () => {
    const other = file.replace(/\w+\.(\w+)$/, "list.$1");
    running("T4", "feature/t4-list", [other], { tier, from: "feature/t3-rail" });
    brief("T5", `${file}, ${other}`);
    done("T3", "feature/t3-rail"); done("T4", "feature/t4-list");
    expect(hold("T5")?.auto).toMatchObject({ cards: ["T3", "T4"], base: "feature/t4-list" });
    expect(next("take", "T5").code).toBe(0);
    expect(start("T5", "feature/t4-list")).toMatchObject({ code: 0, err: "" });
  });

  it("a hold the PM wrote is untouched", () => {
    const mine = { reason: "after the look", at: "2026-12-25T10:00:00.000Z", after: ["T3"] };
    write(data("next.json"), [card("T5", { tier, hold: mine })]);
    expect(hold("T5")).toEqual(mine);
    done("T3", "feature/t3-rail");
    expect(hold("T5")).toEqual(mine);
  });
});

it("on a done card's branch, not while a card under it is sent back", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]); running("T4", "feature/t4-list", ["src/list.ts"], { from: "feature/t3-rail" });
  brief("T5", "src/list.ts");
  write(data("next.json"), [card("T5", { tier: "V" })]);
  done("T3", "feature/t3-rail"); done("T4", "feature/t4-list");
  expect(hold("T5")?.auto).toMatchObject({ cards: ["T4"], base: "feature/t4-list" });
  back("feature/t3-rail");
  const held = hold("T5");
  expect(held).toMatchObject({ reason: "after T3, T4 is stacked on it", auto: { after: "T3", cards: ["T4"] } });
  expect(held?.auto).not.toHaveProperty("base");
  expect(next().out).not.toContain("ringmaster next take T5");
  done("T3", "feature/t3-rail");
  expect(hold("T5")?.auto?.base).toBe("feature/t4-list");
});

it("a harness hold on a running card taken with no tier is worked out again: ready once that card is done", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]);
  write(data("taken.json"), (read(data("taken.json")) as (Item & { tier?: string })[]).map(({ tier: _, ...t }) => t));
  brief("T5", "src/rail.ts");
  write(data("next.json"), [card("T5", { tier: "H", hold: { reason: "after T3, one harness card at a time", at: "2026-12-25T10:00:00.000Z", auto: { after: "T3", why: "H" } } })]);
  expect(hold("T5")).toMatchObject({ reason: "after T3, same src/rail.ts", auto: { cards: ["T3"] } });
  done("T3", "feature/t3-rail");
  expect(hold("T5")?.auto?.base).toBe("feature/t3-rail");
});

describe("the record", () => {
  const lifts = () => fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "auto-hold").map(({ at: _, ...e }) => e);
  const land = (id: string, how: object = { finished: { at: "t", by: "merge" } }) => write(data("taken.json"), (read(data("taken.json")) as Item[]).map(t => (t.id === id ? { ...t, ...how } : t)));
  beforeEach(() => { running("T3", "feature/t3-rail", ["src/rail.ts"]); brief("T5", "src/rail.ts"); write(data("next.json"), [card("T5", { tier: "V" })]); hold("T5"); });

  it("a hold that lifts at done is logged once, not again when that card lands", () => {
    expect(lifts()).toEqual([]);
    done("T3", "feature/t3-rail");
    hold("T5"); hold("T5");
    land("T3"); hold("T5");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T5", after: ["T3"], file: "src/rail.ts", lifted: "done" }]);
  });
  it("one that lifts only as the card lands says landing; one whose card was dropped, nothing", () => {
    land("T3"); hold("T5");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T5", after: ["T3"], file: "src/rail.ts", lifted: "landing" }]);
    running("T4", "feature/t4-rail", ["src/rail.ts"]);
    expect(hold("T5")?.auto?.cards).toEqual(["T4"]);
    land("T4", { closed: { at: "t" } }); hold("T5");
    expect(lifts()).toHaveLength(1);
  });
  it("the card it waited for lands while the other is done: landing", () => {
    running("T4", "feature/t4-list", ["src/list.ts"]); brief("T5", "src/rail.ts, src/list.ts");
    done("T4", "feature/t4-list"); hold("T5");
    land("T3");
    expect(hold("T5")?.auto?.base).toBe("feature/t4-list");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T5", after: ["T3", "T4"], file: "src/rail.ts", lifted: "landing" }]);
  });
  it("a card queued when the other was already done: done, once", () => {
    done("T3", "feature/t3-rail");
    brief("T6", "src/rail.ts");
    write(data("next.json"), [card("T6", { tier: "V" })]);
    hold("T6"); hold("T6");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T6", after: ["T3"], file: "src/rail.ts", lifted: "done" }]);
  });
  it("a run that finds the queue busy writes no hold and logs none; the next one logs it once", () => {
    done("T3", "feature/t3-rail");
    write(`${state}/busy/flock`, "#!/bin/sh\nexit 75\n"); fs.chmodSync(`${state}/busy/flock`, 0o755); // as flock ends when its wait is over
    const e = env(PM), r = spawnSync("node", [`${CORE}/next.mjs`], { env: { ...e, PATH: `${state}/busy:${e.PATH ?? process.env.PATH}` }, cwd: repo, encoding: "utf8" });
    expect(r.stderr).toContain("The queue is busy");
    expect(lifts()).toEqual([]);
    hold("T5"); hold("T5");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T5", after: ["T3"], file: "src/rail.ts", lifted: "done" }]);
  });
  it("two done on branches apart, then one lands: landing", () => {
    running("T4", "feature/t4-list", ["src/list.ts"]); brief("T5", "src/rail.ts, src/list.ts");
    done("T3", "feature/t3-rail"); done("T4", "feature/t4-list");
    expect(hold("T5")?.auto?.lands).toBe(true);
    land("T3");
    expect(hold("T5")?.auto?.base).toBe("feature/t4-list");
    expect(lifts()).toEqual([{ kind: "auto-hold", code: "T5", after: ["T3", "T4"], file: "src/rail.ts", lifted: "landing" }]);
  });
});

it("suite log: conflicts told per 100 landings, main's and a base's, over its days, and what to do above 30", () => {
  const at = new Date().toISOString(), old = new Date(Date.now() - 20 * 86_400_000).toISOString();
  write(`${state}/landing-rounds.jsonl`, JSON.stringify({ kind: "round", at, outcome: "landed", cards: Array.from({ length: 10 }, (_, i) => ({ code: `T${i}`, branch: `b${i}` })), runs: [] }) + "\n");
  const told = (...e: object[]) => write(data("metrics/events.jsonl"), e.map(x => JSON.stringify({ at, ...x })).join("\n") + "\n");
  const main = { kind: "back", why: "conflict", notice: "rebase" }, base = { kind: "base-conflict", code: "T5" };
  told(main, main, base, { kind: "back", why: "bug" }, { ...main, at: old });
  expect(node("suite.mjs", "log").out).toMatch(/^Conflicts told per 100 landings: 30 \(main moved 2, a card's base moved 1; 10 landed\)$/m);
  told(main, main, base, base);
  expect(node("suite.mjs", "log").out).toMatch(/^Conflicts told per 100 landings: 40 \(main moved 2, a card's base moved 2; 10 landed\): above 30: put the holds back$/m);
});

it("a card on the harness line sharing a file with one off it: both must be done, on one branch", () => {
  running("T3", "feature/t3-ask", ["core/ask.mjs"], { tier: "H" });
  running("T4", "feature/t4-rail", ["src/rail.ts"]);
  brief("T5", "core/ask.mjs, src/rail.ts");
  write(data("next.json"), [card("T5", { tier: "H" })]);
  done("T3", "feature/t3-ask");
  expect(hold("T5")).toMatchObject({ reason: "after T4, same src/rail.ts", auto: { why: "H", cards: ["T3", "T4"] } });
  // the take and the hold on the line say the same: a start on T3's branch would be refused for T4's file
  const held = next("hold", "T5", "--after", "harness");
  expect(held.code, held.err).toBe(0);
  expect(next("take", "T5").code).toBe(1);
  expect(start("T5", "feature/t3-ask").code).toBe(1);
});

// on the line T4 changes nothing in the folder, so only the folder both name can hold T5
it.each([["on the line", "H", "core/board/", "core/other.mjs"], ["off it", "V", "docs/", "docs/rail.ts"]])("a done card shares a file, and one being built %s names the same folder: no start is printed, and none is accepted", (_, tier, folder, file) => {
  running("T3", "feature/t3-previews", ["core/previews.mjs"], { tier: "H" });
  running("T4", "feature/t4-board", [file], { tier });
  brief("T4", folder);
  brief("T5", `core/previews.mjs, ${folder}`);
  write(data("next.json"), [card("T5", { tier: "H" })]);
  done("T3", "feature/t3-previews");
  expect(hold("T5")?.auto).toMatchObject({ after: "T4", cards: ["T3", "T4"] });
  for (const said of [next().out, guard({})]) expect(said).not.toContain("ringmaster next take T5");
  expect(next("take", "T5").code).toBe(1);
  expect(start("T5", "feature/t3-previews").code).toBe(1);
});

it("a card the PM held after a done one it shares a harness file with: its take names the branch to start on", () => {
  running("T3", "feature/t3-ask", ["core/ask.mjs"], { tier: "H" });
  brief("T5", "core/ask.mjs");
  write(data("next.json"), [card("T5", { tier: "H", hold: { reason: "after T3", at: "2026-12-25T10:00:00.000Z", after: ["T3"] } })]);
  done("T3", "feature/t3-ask");
  const take = next("take", "T5");
  expect(take.code, take.err).toBe(0);
  expect(take.err).toContain("Start it stacked: ringmaster team … --base feature/t3-ask");
});

it("a ready card that shares a file with one the PM held, or with one that has no hold, comes after it", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]);
  brief("T5", "src/rail.ts, src/list.ts"); brief("T6", "src/list.ts");
  const theirs = card("T6", { tier: "V", hold: { reason: "after T3", at: "2026-12-25T10:00:00.000Z", after: ["T3"] } });
  write(data("next.json"), [card("T5", { tier: "V" }), theirs]);
  done("T3", "feature/t3-rail");
  for (const said of [next().out, guard({})]) {
    expect(said).toContain("ringmaster next take T6, then");
    expect(said).not.toContain("ringmaster next take T5");
  }
  const T5 = (read(data("next.json")) as Item[])[0];
  expect(T5.hold?.auto?.base).toBe("feature/t3-rail");
  const named = (list: object[], opts = "") => run(`const { canStart } = await import("${CORE}/checkin.mjs"); const { holdFacts } = await import("${CORE}/tiers.mjs"); console.log(JSON.stringify(Object.keys(canStart({ list: ${JSON.stringify(list)}, ${opts} ...holdFacts() }))))`);
  expect(named([T5])).toEqual(["T5"]);
  expect(named([T5, card("T6")])).toEqual([]);
  expect(named([T5], `free: [${JSON.stringify(card("T6"))}],`)).toEqual([]);
});

it("the idle alarm counts a ready card as one that can start, not as held by a real limit", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]);
  brief("T5", "src/rail.ts");
  write(data("next.json"), [card("T5", { tier: "V" }), card("T6", { tier: "V", hold: { reason: "after D-T6x", at: "2026-12-25T10:00:00.000Z" } }), card("T7", { tier: "V", hold: { reason: "waits for the walk", at: "2026-12-25T10:00:00.000Z" } })]);
  done("T3", "feature/t3-rail"); hold("T5");
  const list = read(data("next.json")) as Item[];
  const alarm = (l: Item[]) => run(`const { queueAlerts } = await import("${CORE}/checkin.mjs"); const { holdFacts } = await import("${CORE}/tiers.mjs"); const now = Date.now(); const { lines, waits } = queueAlerts({ now, list: ${JSON.stringify(l)}, idleSince: { eng1: now - 3e6, eng2: now - 3e6 }, facts: holdFacts(), limit: () => "a limit" }); console.log(JSON.stringify({ lines, waits }))`);
  expect(alarm(list)).toEqual({ waits: "", lines: [expect.stringContaining("T5 · after T3, same src/rail.ts · T3 ")] });
  expect(alarm(list.slice(0, 1))).toEqual({ waits: "", lines: [] }); // the Stop check asks for it
  expect(alarm(list.slice(2)).waits).toContain("every waiting card is held by a real limit");
});

it("a hold keeps its time while the card it names changes, so the check-in rings once", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]); running("T4", "feature/t4-list", ["src/list.ts"], { from: "feature/t3-rail" });
  brief("T5", "src/rail.ts, src/list.ts");
  write(data("next.json"), [card("T5", { tier: "V" })]);
  const first = hold("T5");
  done("T3", "feature/t3-rail");
  const second = hold("T5");
  expect([first?.reason, second?.reason]).toEqual(["after T3, same src/rail.ts", "after T4, same src/list.ts"]);
  done("T4", "feature/t4-list");
  expect([second?.at, hold("T5")?.at]).toEqual([first?.at, first?.at]);
});

it("of two ready cards that share a file, only the first is named: its start would hold the other", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]);
  for (const id of ["T5", "T6"]) brief(id, "src/rail.ts");
  write(data("next.json"), [card("T5", { tier: "V" }), card("T6", { tier: "V" })]);
  done("T3", "feature/t3-rail");
  const out = next().out;
  expect(out).toContain("ringmaster next take T5, then");
  expect(out).not.toContain("ringmaster next take T6");
  expect(out).toContain("another card that can start comes first");
});

it("one member free and two cards ready: the stop asks for the first alone, and for the second once a member is free for it", () => {
  running("T3", "feature/t3-rail", ["src/rail.ts"]); running("T4", "feature/t4-list", ["src/list.ts"]);
  brief("T5", "src/rail.ts"); brief("T6", "src/list.ts");
  write(data("next.json"), [card("T5", { tier: "V" }), card("T6", { tier: "V" })]);
  done("T3", "feature/t3-rail"); done("T4", "feature/t4-list");
  fs.renameSync(data("inbox/eng1.jsonl"), data("inbox/eng5.jsonl")); // reported by members outside the pool, so eng1 is busy with T50
  write(data("settings.json"), { pool: 2 });
  const board = (...now: string[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, ...now.map((n, i) => ({ who: `eng${i + 1}`, now: n }))], done: [] });
  board("T50: one", "");
  const first = guard({});
  expect(first).toContain("ringmaster next take T5, then");
  expect(first).not.toContain("ringmaster next take T6");
  // T5 not started: the one free member is still its, so T6 isn't named for that member, nor counted as asked
  expect(guard({})).not.toContain("ringmaster next take T6");
  expect(next("take", "T5").code).toBe(0);
  board("T50: one", "T5: two");
  expect(guard({})).not.toContain("ringmaster next take T6");
  board("", "T5: two");
  expect(guard({})).toContain("ringmaster next take T6, then");
  expect(next("take", "T6").code).toBe(0);
  expect(start("T6", "feature/t4-list")).toMatchObject({ code: 0, err: "" });
});

it("with four harness cards being built, no command printed is one the take refuses", () => {
  running("T3", "feature/t3-ask", ["core/ask.mjs"], { tier: "H" });
  done("T3", "feature/t3-ask");
  for (const n of [10, 11, 12, 13]) running(`T${n}`, `feature/t${n}-x`, [`core/f${n}.mjs`], { tier: "H" });
  brief("T5", "core/ask.mjs"); brief("T6", "core/ask.mjs"); brief("T7", "core/new.mjs");
  write(data("next.json"), [card("T5", { tier: "H" }), card("T6", { tier: "V" }), card("T7", { tier: "H" })]);
  const said = [next().out, guard({}), JSON.stringify(run(`const { startable } = await import("${CORE}/suite.mjs"); console.log(JSON.stringify(startable({ members: () => ({ size: 9, free: ["eng7", "eng8", "eng9"], busy: [], since: {} }) })))`))].join("\n");
  expect(said).not.toContain("ringmaster next take T");
  for (const id of ["T5", "T6", "T7"]) expect(next("take", id).code, id).toBe(1);
  // one of the four done: there is room for one, and it is taken as named
  done("T10", "feature/t10-x");
  // a card with no hold gets it before a ready one, whose take would then be refused
  const list = next().out;
  expect(list).toContain("another card that can start comes first");
  expect(list).not.toContain("ringmaster next take T5");
  write(data("next.json"), (read(data("next.json")) as Item[]).filter(x => x.id !== "T7"));
  expect(next().out).toContain("start it stacked: ringmaster next take T5, then ringmaster team … --base feature/t3-ask");
  const take = next("take", "T5");
  expect(take.code, take.err).toBe(0);
});
