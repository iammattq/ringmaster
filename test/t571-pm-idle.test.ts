// T571 (D-idlewait3): the PM can't sit on finished work or on a choice it offered. (a) The passed-PR alarm is the PM's
// alone (watch.json `pm`, no Not now), the Stop guard refuses every stop while one stands (stop_hook_active too), and the
// designer hears "The PM isn't responding" after 15 minutes with no PM turn. (b) A reply ending in an `Options:` block
// holds every stop until a decide names its thread or the PM settles it with why (`ringmaster ask --settled`).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { pmAlarmReason, pmIdleItem, standingPrAlarms, stuckPrItems } from "../core/pr.mjs";
// @ts-ignore
import { ASK_FRAME } from "../core/pm-asks.mjs";
// @ts-ignore
import { coveredBy, offered, readChoices, recordAsk, standing } from "../core/choices.mjs";
import { BIN, CORE, data, dir, env, guard, PM, read, repo, state, write } from "./helpers/harness";
import { memberTree } from "./helpers/member-tree";

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const BR = "t537-board-pills";
const prs = (passed = 40, over: Record<string, unknown> = {}) => ({
  [BR]: { number: 61, url: "https://github.com/o/n/pull/61", head: "abc1234", codes: ["T537"], state: "open", checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "abc1234", passedAt: ago(passed) }, ...over },
});
const empty = { decide: [], look: [], run: [] };
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const refusedRules = () => events().filter(e => e.kind === "refused").map(e => e.rule);
const OPTIONS = "I can do it either way.\n\nOptions:\nA. Merge T537 to T540 now\nB. Hold them for the release\nC. Send T538 back";

describe("(a) the passed-PR alarm is the PM's", () => {
  it("carries branch, codes and since, and no Not now; a branch in the landing queue raises none", () => {
    const [item] = stuckPrItems(prs(40), empty, Date.now());
    expect(item).toMatchObject({ branch: BR, codes: ["T537"] });
    expect(item.snooze).toBeUndefined();
    expect(Date.parse(item.since)).toBeCloseTo(Date.now() - 10 * 60_000, -4);
    expect(stuckPrItems(prs(40), empty, Date.now(), { landing: new Set([BR]) })).toEqual([]);
  });

  it("standingPrAlarms re-reads each alarm's PR at the stop: a decide naming it or a closed PR clears it", () => {
    const alarms = stuckPrItems(prs(40), empty, Date.now());
    expect(standingPrAlarms(alarms, prs(40), empty).map((i: { branch: string }) => i.branch)).toEqual([BR]);
    expect(standingPrAlarms(alarms, prs(40), { ...empty, decide: [{ id: "D-T537m", branch: BR }] })).toEqual([]);
    expect(standingPrAlarms(alarms, prs(40), { ...empty, decide: [{ id: "D-T537plan", q: "Hold T537 until its base merges?" }] })).toEqual([]);
    expect(standingPrAlarms(alarms, prs(40, { state: "closed" }), empty)).toEqual([]);
    expect(standingPrAlarms([], prs(40), empty)).toEqual([]);
    // the reason names the card, the branch and every way out
    const why = pmAlarmReason(standingPrAlarms(alarms, prs(40), empty));
    expect(why).toContain(`T537 (${BR})`);
    expect(why).toContain("D-T537plan");
    expect(why).toContain("ringmaster pr close");
    expect(why).toContain("A note on the card doesn't clear this");
  });

  it("pmIdleItem: none under 15 minutes from the later of the PM's last turn and the alarm; then one, keyed by that turn", () => {
    const alarms = [{ branch: BR, codes: ["T537"], since: ago(30) }, { branch: "t538-x", codes: ["T538"], since: ago(20) }];
    expect(pmIdleItem([], { end: ago(60) })).toBeNull();
    expect(pmIdleItem(alarms, { end: ago(10) })).toBeNull();
    const turn = { end: ago(16) };
    const item = pmIdleItem(alarms, turn);
    expect(item).toMatchObject({ id: "W-pm-idle", title: "The PM isn't responding", cards: ["T537", "T538"], snooze: `pm idle ${turn.end}`, auto: "watchdog" });
    expect(item.what).toContain("T537, T538");
    expect(item.what).toContain("16 minutes");
    // a turn long ago: the count starts at the first alarm, not the turn
    expect(pmIdleItem([{ branch: BR, codes: ["T537"], since: ago(10) }], { end: ago(120) })).toBeNull();
    // the next turn's end moves the key (a new spell), and clears it until 15 more minutes pass
    expect(pmIdleItem(alarms, { end: ago(1) })).toBeNull();
  });

  const waits = (mins: number, over = {}) => [{ id: "W-eng1", who: "eng1 (T9)", since: ago(mins), ...over }];
  it("pmIdleItem on a member's or a slot's alarm (T1096): 15 minutes with no turn ended and none under way since it was raised", () => {
    const died = { end: ago(90) };
    const item = pmIdleItem([], died, Date.now(), { alarms: waits(16) });
    expect(item).toMatchObject({ id: "W-pm-idle", title: "The PM isn't responding", snooze: `pm idle ${died.end}` });
    expect(item.what).toContain("eng1 (T9)");
    expect(item.what).not.toContain("Finished work");
    expect(pmIdleItem([], died, Date.now(), { alarms: waits(14) })).toBeNull();
    // the middle of a long turn
    expect(pmIdleItem([], died, Date.now(), { alarms: waits(60), busy: true })).toBeNull();
    // it died in one: 15 minutes from the last sign of it
    expect(pmIdleItem([], died, Date.now(), { alarms: waits(60), seen: ago(10) })).toBeNull();
    expect(pmIdleItem([], died, Date.now(), { alarms: waits(60), seen: ago(16) })).not.toBeNull();
    // a turn ended since: the stop check told it
    expect(pmIdleItem([], { end: ago(50) }, Date.now(), { alarms: waits(60) })).toBeNull();
    // finished work beside it: both named
    const both = pmIdleItem([{ branch: BR, codes: ["T537"], since: ago(30) }], died, Date.now(), { alarms: waits(20) });
    expect(both.what).toMatch(/T537.*eng1 \(T9\)/);
  });

  it("the tick raises it for a silent member, never for the laptop, /tmp or blind (T1096)", () => {
    const old = (id: string, title = id) => ({ id, title, what: "w", commands: [], auto: "watchdog", since: ago(40) });
    const tick = (pm: object[], more = {}) => {
      write(data("watch.json"), { at: "x", people: {}, runs: [], pm, slots: [], ...more });
      const r = spawnSync("node", [CORE + "/watchdog.mjs", "--dry"], { env: env({ HEAVY_LOCK_DIR: state + "/locks", RINGMASTER_TMP_USAGE: "99,100" }), encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return JSON.parse(r.stdout) as { runs: { id: string; what: string }[]; pm?: { id: string; since?: string }[]; pmSeen?: string };
    };
    write(state + "/pm-turn.json", { start: ago(95), end: ago(90) });
    write(data("team-status.json"), { people: [{ who: "eng1", tree: memberTree(repo, path.join(dir, "eng1"), 40), now: "T9: a task" }] });
    // up for the first time (an older version kept no time for it): the count starts now
    let w = tick([]);
    expect(w.pm?.map(r => r.id)).toContain("W-eng1");
    expect(w.runs).toEqual([]);
    // stood 40 minutes, its first sight kept
    const eng1 = old("W-eng1", "eng1 silent 20 min: check its window");
    w = tick([eng1]);
    expect(w.pm?.find(r => r.id === "W-eng1")?.since).toBe(eng1.since);
    expect(w.runs.map(r => r.id)).toEqual(["W-pm-idle"]);
    expect(w.runs[0].what).toContain("eng1");
    // the PM was mid-turn at a tick 5 minutes ago
    expect(tick([eng1], { pmSeen: ago(5) }).runs).toEqual([]);
    // it ended a turn after the alarm
    write(state + "/pm-turn.json", { start: ago(35), end: ago(30) });
    expect(tick([eng1]).runs).toEqual([]);
    // the machine's own alone
    write(state + "/pm-turn.json", { start: ago(95), end: ago(90) });
    write(data("team-status.json"), { people: [] });
    expect(tick([old("W-tmp"), old("W-laptop-load"), old("W-blind")]).runs).toEqual([]);
  });

  it("the watchdog tick puts W-pr in watch.json's pm and W-pm-idle on the designer's runs after 15 quiet minutes", () => {
    const tick = () => {
      const r = spawnSync("node", [CORE + "/watchdog.mjs", "--dry"], { env: env({ HEAVY_LOCK_DIR: state + "/locks" }), encoding: "utf8" });
      expect(r.status, r.stderr).toBe(0);
      return JSON.parse(r.stdout) as { runs: { id: string; cards?: string[] }[]; pm?: { id: string }[] };
    };
    write(state + "/prs.json", prs(60));
    write(state + "/pm-turn.json", { start: ago(40), end: ago(35) });
    let w = tick();
    expect(w.pm?.map(x => x.id)).toEqual([`W-pr-${BR}`]);
    expect(w.runs.some(x => x.id.startsWith("W-pr-"))).toBe(false);
    expect(w.runs.find(x => x.id === "W-pm-idle")?.cards).toEqual(["T537"]);
    write(state + "/pm-turn.json", { start: ago(3), end: ago(2) });
    w = tick();
    expect(w.pm?.length).toBe(1);
    expect(w.runs.some(x => x.id === "W-pm-idle")).toBe(false);
    // a branch in the landing queue (held-merges.json): neither
    write(state + "/held-merges.json", [{ branch: BR }]);
    w = tick();
    expect(w.pm ?? []).toEqual([]);
  });

  it("the check-in rings the PM's own alarms (watch.json pm) like the designer's runs", () => {
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { env: env(), encoding: "utf8" }).stdout.trim();
    checkin();
    write(data("watch.json"), { runs: [], pm: [{ id: `W-pr-${BR}`, title: "T537: checks passed over 30 min ago, nothing on the designer's board" }] });
    expect(checkin("--ring")).toContain("new: alarm: T537: checks passed over 30 min ago, nothing on the designer's board");
  });

  it("a Hold or Not yet the designer answered on the branch's decide keeps it cleared until the head moves (send-back 1)", () => {
    const at = (m: number) => ({ kind: "answered", answered: ago(m) });
    // abc1234 was made 50 minutes ago; def5678 (below) 38, passing 35 ago
    const made: Record<string, number> = { abc1234: Date.now() - 50 * 60_000, def5678: Date.now() - 38 * 60_000 };
    const headAt = (sha: string) => made[sha] ?? null;
    const held = (answered: unknown[], p = prs(40), at2 = headAt) => stuckPrItems(p, empty, Date.now(), { answered, headAt: at2 });
    // answered after the head passed, not approving: by branch, or a branchless decide by its card code
    expect(held([{ ...at(5), id: "D-T537m", branch: BR, code: "T537", approved: false }])).toEqual([]);
    expect(held([{ ...at(5), id: "D-T537plan", code: "T537", approved: false }])).toEqual([]);
    expect(held([{ ...at(5), id: "L9", branch: BR, code: "T537", approved: false }])).toEqual([]);
    // with no head on the answer, an unknown head time leaves the alarm standing
    expect(held([{ ...at(5), id: "D-T537plan", code: "T537", approved: false }], prs(40), () => null)).toHaveLength(1);
    expect(held([{ ...at(5), id: "D-T537plan", code: "T537", approved: false }], prs(40, { head: "9unknown", checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "9unknown", passedAt: ago(40) } }))).toHaveLength(1);
    // an approved answer leaves the merge to do; one before this head passed, another branch, or another card count for nothing
    expect(held([{ ...at(5), id: "D-T537m", branch: BR, code: "T537", approved: true }])).toHaveLength(1);
    expect(held([{ ...at(45), id: "D-T537m", branch: BR, code: "T537", approved: false }])).toHaveLength(1);
    expect(held([{ ...at(5), id: "D-T538m", branch: "t538-other", code: "T537", approved: false }])).toHaveLength(1);
    expect(held([{ ...at(5), id: "D-T538plan", code: "T538", approved: false }])).toHaveLength(1);
    // the head moved: new commits passed after the answer, or the answer was to another head
    expect(held([{ ...at(5), id: "D-T537m", branch: BR, code: "T537", head: "0ld0ld0", approved: false }])).toHaveLength(1);
    expect(held([{ ...at(5), id: "D-T537m", branch: BR, code: "T537", head: "abc1234", approved: false }])).toEqual([]);
    const moved = prs(35, { head: "def5678", checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "def5678", passedAt: ago(35) } });
    expect(held([{ ...at(50), id: "D-T537m", branch: BR, code: "T537", approved: false }], moved)).toHaveLength(1);
    // a branchless Hold answered on the old head (between abc1234's time and def5678's pass) holds the old head only
    expect(held([{ ...at(37), id: "D-T537plan", code: "T537", approved: false }])).toEqual([]);
    expect(held([{ ...at(37), id: "D-T537plan", code: "T537", approved: false }], moved)).toHaveLength(1);
    // the head's time alone: an answer after the pass but before the head was made (clocks apart) holds nothing
    expect(held([{ ...at(37), id: "D-T537plan", code: "T537", approved: false }], moved, (sha: string) => sha === "def5678" ? Date.now() - 20 * 60_000 : null)).toHaveLength(1);
    // one answered after def5678 was made and passed holds it
    expect(held([{ ...at(5), id: "D-T537plan", code: "T537", approved: false }], moved)).toEqual([]);
    // T605: answered is the designer's board time; the hold is timed by its clearing (cleared), as before T605
    expect(held([{ ...at(45), cleared: ago(5), id: "D-T537m", branch: BR, code: "T537", approved: false }])).toEqual([]);
    expect(held([{ ...at(5), cleared: ago(45), id: "D-T537m", branch: BR, code: "T537", approved: false }])).toHaveLength(1);
  });

  it("the Stop guard refuses every stop while it stands, stop_hook_active too, until a decide names the branch", () => {
    write(state + "/prs.json", prs(60));
    write(data("watch.json"), { runs: [], pm: stuckPrItems(prs(60), empty, Date.now()) });
    expect(guard({})).toContain(`Finished work is waiting on nobody: T537 (${BR})`);
    const again = guard({ stop_hook_active: true });
    expect(again).toContain(`T537 (${BR})`);
    expect(refusedRules().filter(r => r === "pr-passed-idle").length).toBe(2);
    // a `ringmaster say` note changes nothing the check reads
    write(data("notes.jsonl"), JSON.stringify({ at: ago(0), who: "PM", text: "T537: waiting on purpose, your choice in Q760" }) + "\n");
    expect(guard({ stop_hook_active: true })).toContain(`T537 (${BR})`);
    write(data("decisions.json"), { ...empty, decide: [{ id: "D-T537m", q: "Merge T537?", branch: BR, head: "abc1234" }] });
    expect(guard({ stop_hook_active: true })).toBe("");
    expect(guard({})).not.toContain("Finished work is waiting on nobody");
    // the designer answers Not yet; `ringmaster answer` takes the decide off the queue, and the alarm stays cleared
    const r = spawnSync(BIN, ["answer", "D-T537m", "Not yet: hold it for the release"], { env: env(PM), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(events().find(e => e.kind === "answered" && e.id === "D-T537m")).toMatchObject({ branch: BR, head: "abc1234", approved: false });
    expect(guard({ stop_hook_active: true })).toBe("");
    // the head moves and passes again: the Hold was for abc1234, so the alarm is back
    write(state + "/prs.json", prs(60, { head: "def5678", checks: { state: "pass", failed: [], pending: [], at: ago(1), head: "def5678", passedAt: ago(35) } }));
    expect(guard({ stop_hook_active: true })).toContain(`T537 (${BR})`);
  });
});

describe("(b) a choice offered in a reply's Options", () => {
  const ask = (id: string, at: string) => ({ at, kind: "ask", id, thread: "Q755", text: "Are T537 to T540 going in?" });
  const reply = (id: string, at: string, text = OPTIONS) => ({ at, kind: "reply", id, text });

  it("offered: an asker reply with Options is a choice naming its thread; an informational reply is none", () => {
    const asker = [ask("Q760", ago(30)), reply("Q760", ago(29)), ask("Q761", ago(20)), reply("Q761", ago(19), "Done: T537 merged. Nothing waits on you.")];
    const all = offered({ asker, questions: [{ id: "Q760", followUp: "Q755", text: "x", at: ago(30) }] });
    expect(all.map((c: { id: string }) => c.id)).toEqual(["Q760"]);
    expect(all[0].refs).toEqual(["Q760", "Q755"]);
    expect(all[0].options).toEqual(["Merge T537 to T540 now", "Hold them for the release", "Send T538 back"]);
    // the word "options" in a sentence, or a list with no head, is not a choice
    expect(offered({ asker: [reply("Q9", ago(1), "Your options are to merge or hold.\na. merge\nb. hold")] })).toEqual([]);
  });

  it("covered by a decide naming the thread as a whole word, or a pick in a later follow-up; Q7600 doesn't cover Q760", () => {
    const [c] = offered({ asker: [reply("Q760", ago(29))] });
    expect(coveredBy(c, { decide: [{ id: "D-T537m", newBecause: "your Q760 choice" }] })).toEqual({ by: "decide", item: "D-T537m" });
    expect(coveredBy(c, { decide: [{ id: "D-x", q: "Q7600?" }] })).toBeNull();
    expect(coveredBy(c, empty, [{ id: "Q762", followUp: "Q760", at: ago(5), text: "b" }])).toEqual({ by: "designer", item: "Q762" });
    expect(coveredBy(c, empty, [{ id: "Q762", followUp: "Q760", at: ago(5), text: "a, b and c all feel heavy" }])).toBeNull();
    // standing: before `since` or settled never counts
    expect(standing([c], { since: Date.now() }).open).toEqual([]);
    expect(standing([c], { settled: { Q760: { at: ago(0) } } }).open).toEqual([]);
    // a settle older than the choice (a newer Options reply on the same thread) doesn't cover it
    expect(standing([c], { settled: { Q760: { at: ago(60) } } }).open.length).toBe(1);
    expect(standing([c], {}).open.length).toBe(1);
  });

  it("recordAsk keeps an /ask answer with options; a second stop in the same turn replaces it", () => {
    const t0 = Date.now() - 60_000;
    expect(recordAsk(state, OPTIONS, t0 + 1000, t0)).toBe(true);
    expect(readChoices(state).asks.length).toBe(1);
    expect(recordAsk(state, "Never mind, it's merged.", t0 + 2000, t0)).toBe(false);
    expect(readChoices(state).asks).toEqual([]);
    expect(recordAsk(state, OPTIONS, t0 + 3000, t0)).toBe(true);
    // matched to the board question the doorbell answered with the same text; a terminal /ask keeps ask-HHMM
    const at = new Date(t0 + 3000).toISOString();
    const [c] = offered({ asks: readChoices(state).asks, answers: { Q770: { at, text: OPTIONS } } });
    expect(c.id).toBe("Q770");
    expect(offered({ asks: readChoices(state).asks })[0].id).toBe(`ask-${at.slice(11, 16).replace(":", "")}`);
  });

  it("the Stop guard refuses every stop until a decide names Q760; covered, it stays settled", () => {
    guard({}); // the first run sets choices.json's since
    const since = read(state + "/choices.json").since;
    write(data("asker-asks.jsonl"), [ask("Q760", since), reply("Q760", since)].map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(guard({})).toContain("your reply to the asker on Q760 (a. Merge T537 to T540 now / b. Hold them for the release / c. Send T538 back)");
    expect(guard({ stop_hook_active: true })).toContain("Q760");
    expect(refusedRules()).toContain("choice-open");
    write(data("decisions.json"), { ...empty, decide: [{ id: "D-T537go", q: "Merge T537 to T540?", newBecause: "your choice in Q760" }] });
    expect(guard({ stop_hook_active: true })).toBe("");
    expect(read(state + "/choices.json").settled.Q760).toMatchObject({ by: "decide", why: "covered by D-T537go" });
    write(data("decisions.json"), empty);
    expect(guard({ stop_hook_active: true })).toBe("");
  });

  it("an /ask turn records its Options and refuses nothing; the next turn is refused until `ask --settled`", () => {
    guard({});
    const t = data("../t.jsonl");
    fs.writeFileSync(t, [JSON.stringify({ type: "user", message: { role: "user", content: `${ASK_FRAME}\n\nAre we done?` }, timestamp: ago(0) }), JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: OPTIONS }] }, timestamp: ago(0) })].join("\n") + "\n");
    expect(guard({ transcript_path: t, last_assistant_message: OPTIONS })).not.toContain("choice");
    const asks = read(state + "/choices.json").asks;
    expect(asks.length).toBe(1);
    expect(guard({})).toContain("ringmaster ask --settled");
    const bad = spawnSync(BIN, ["ask", "--settled", "Q999", "no longer needed"], { env: env(PM), encoding: "utf8" });
    expect(bad.status).toBe(1);
    const id = offered({ asks })[0].id;
    execFileSync(BIN, ["ask", "--settled", id, "the designer answered by voice"], { env: env(PM), encoding: "utf8" });
    expect(guard({ stop_hook_active: true })).toBe("");
  });

  it("ask --settled: needs a why, and an id that was offered", () => {
    write(data("asker-asks.jsonl"), JSON.stringify(reply("Q760", ago(0))) + "\n");
    expect(spawnSync(BIN, ["ask", "--settled", "Q760"], { env: env(PM), encoding: "utf8" }).status).toBe(2);
    const bad = spawnSync(BIN, ["ask", "--settled", "Q761", "x"], { env: env(PM), encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("isn't a choice you offered");
    const ok = spawnSync(BIN, ["ask", "--settled", "Q760", "T537 merged on its own"], { env: env(PM), encoding: "utf8" });
    expect(ok.status, ok.stderr).toBe(0);
    expect(read(state + "/choices.json").settled.Q760).toMatchObject({ why: "T537 merged on its own", by: "pm" });
  });
});
