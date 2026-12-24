// T917 (D-rev067, finding 5): the "Finished work is waiting on nobody" alarm stays down for a card stacked on an unmerged
// card that waits on the designer: an open decide or look about the base. On 2026-12-23 the PM posted 6 wait-only
// questions to quiet it. The base is the one `ringmaster team --base` records in git config (core/notices.mjs liveBase).
import { describe, expect, it } from "vitest";
// @ts-ignore
import { standingPrAlarms, stuckPrItems } from "../core/pr.mjs";
import { data, git, guard, PM, read, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const BASE = "feature/t873-knowledge-passage", TOP = "feature/t874-send-from-reader";
const pr = (code: string, head: string) => ({ number: 1, url: "u", head, codes: [code], state: "open", checks: { state: "pass", failed: [], pending: [], at: ago(1), head, passedAt: ago(60) } });
const empty = { decide: [], look: [], run: [] };

describe("a stacked card whose base waits on the designer (T917)", () => {
  type Opts = { base?: string; given?: Record<string, string>; prs?: Record<string, unknown> };
  const alarms = (queue: object, { base = BASE, given = {}, prs = { [TOP]: pr("T874", "bbb") } }: Opts = {}) =>
    stuckPrItems(prs, queue, Date.now(), { given, stackedOn: (b: string) => (b === TOP ? base : "") }).map((i: { branch: string }) => i.branch);

  it("is quiet while a decide or a look about the base is open: by its branch, or with none, by its card", () => {
    expect(alarms({ decide: [{ id: "D-T873m", title: "Merge it?", branch: BASE }] })).toEqual([]);
    expect(alarms({ look: [{ id: "L-T873", what: "Open it", branch: BASE }] })).toEqual([]);
    expect(alarms({ decide: [{ id: "D-T873security298a6757e0", title: "Is this finding real?" }] })).toEqual([]);
    expect(alarms({ look: [{ id: "L9", for: "T873" }] })).toEqual([]);
    expect(alarms({ decide: [{ id: "D9", title: "One more round? (T873)" }] })).toEqual([]);
    // the codes the base's own PR carries count, not only its branch name's
    expect(alarms({ decide: [{ id: "D-T900m" }] }, { prs: { [TOP]: pr("T874", "bbb"), [BASE]: { ...pr("T900", "aaa"), state: "closed" } } })).toEqual([]);
  });

  it("stands when nothing about the base is open", () => {
    expect(alarms(empty)).toEqual([TOP]);
    // answered: the designer has had their say, so the next step is the PM's
    expect(alarms({ decide: [{ id: "D-T873m", branch: BASE }] }, { given: { "D-T873m": "Merge" } })).toEqual([TOP]);
    // a run item asks no go; another card's decide, or a code that only starts the same, isn't the base's
    expect(alarms({ run: [{ id: "R-T873x", title: "T873", branch: BASE }] })).toEqual([TOP]);
    expect(alarms({ decide: [{ id: "D-T885m", title: "After T873", branch: "feature/t885-x" }] })).toEqual([TOP]);
    expect(alarms({ decide: [{ id: "D-T8730m", title: "T8730" }] })).toEqual([TOP]);
    // another stacked card's wait-only question names the base in its title, but it is about that card
    expect(alarms({ decide: [{ id: "D-T899wait", title: "T899 waits for T873" }] })).toEqual([TOP]);
  });

  it("stands for a card with no unmerged base, and the base's own alarm is unchanged", () => {
    expect(alarms({ decide: [{ id: "D-T873m", branch: BASE }] }, { base: "" })).toEqual([TOP]);
    expect(alarms(empty, { prs: { [TOP]: pr("T874", "bbb"), [BASE]: pr("T873", "aaa") } })).toEqual([TOP, BASE]);
  });

  it("the standing alarms read the base's own codes though the base has no alarm, as the watchdog does", () => {
    const prs = { [TOP]: pr("T874", "bbb"), [BASE]: { ...pr("T900", "aaa"), state: "closed" } };
    const standing = (queue: object) => standingPrAlarms([{ branch: TOP }], prs, queue, Date.now(), { given: {}, stackedOn: () => BASE }).map((i: { branch: string }) => i.branch);
    expect(standing({ decide: [{ id: "D-T900m" }] })).toEqual([]);
    expect(standing({ decide: [{ id: "D-T873m" }] })).toEqual([TOP]);
  });

  it("the Stop guard reads the base from git: quiet while its merge is asked, back once it is answered or in main", () => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "start");
    git("checkout", "-q", "-b", BASE);
    git("commit", "-q", "--allow-empty", "-m", "T873: the base");
    git("checkout", "-q", "-b", TOP);
    git("commit", "-q", "--allow-empty", "-m", "T874: on top");
    git("config", `branch.${TOP}.ringmasterBase`, BASE);
    git("checkout", "-q", "main");
    expect(read(data("decisions.json")).decide, repo).toEqual([]);
    const prs = { [TOP]: pr("T874", git("rev-parse", TOP).trim()) };
    write(state + "/prs.json", prs);
    write(data("watch.json"), { runs: [], pm: [{ id: `W-pr-${TOP}`, branch: TOP, codes: ["T874"], since: ago(30) }] });
    const stop = () => guard({ stop_hook_active: true }, PM).includes(`Finished work is waiting on nobody: T874 (${TOP})`);
    expect(stop()).toBe(true);
    write(data("decisions.json"), { ...empty, decide: [{ id: "D-T873m", q: "Merge it?", branch: BASE, head: git("rev-parse", BASE).trim() }] });
    expect(stop()).toBe(false);
    write(data("decisions-answers.json"), { "D-T873m": "Merge" });
    expect(stop()).toBe(true);
    write(data("decisions-answers.json"), {});
    git("merge", "-q", "--no-ff", "-m", "Merge the base", BASE);
    expect(stop()).toBe(true);
  });
});
