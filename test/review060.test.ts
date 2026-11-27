// Fixes from the v0.6.0 PM review (T132, D-review060: findings 1-5 and 7), one describe per finding.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, config, data, dir, env, guard, repo, write } from "./helpers/harness";
// @ts-ignore
import { autoPlan, placeByMerge, readyPlan, releaseState } from "../core/release.mjs";
import { pmPcSetup, pc, page, pm, sync, sj } from "./helpers/pm-pc";

describe("(1) the PM's PATH follows the current release", () => {
  pmPcSetup();

  it("after a sync, `ringmaster` from the PM's PATH is the new release", { timeout: 120_000 }, () => {
    // a claude that records the PATH it was started with
    write(dir + "/bin/claude", `#!/bin/sh\nnode -e 'process.stdout.write(String(Date.now()))' > "$CLAUDE_AT"\nprintf %s "$PATH" > "${dir}/pm-path"\n`);
    fs.chmodSync(dir + "/bin/claude", 0o755);
    const on = pc();
    expect(pm(on).status).toBe(0);
    const first = sj().hash;
    const pmPath = fs.readFileSync(dir + "/pm-path", "utf8");
    const which = () => fs.realpathSync(execFileSync("sh", ["-c", "command -v ringmaster"], { env: { ...process.env, PATH: pmPath }, encoding: "utf8" }).trim());
    expect(which()).toBe(fs.realpathSync(`${dir}/h/releases/${first}/bin/ringmaster`));
    // main moves and a sync lands it: the same PATH now finds the new release's ringmaster
    page("page two");
    expect(sync(on).status).toBe(0);
    const second = sj().hash;
    expect(second).not.toBe(first);
    expect(fs.existsSync(`${dir}/h/releases/${first}/bin/ringmaster`)).toBe(true);
    expect(which()).toBe(fs.realpathSync(`${dir}/h/releases/${second}/bin/ringmaster`));
  });
});

describe("(3) new-task warns only about a code that is no card's", () => {
  const run = (...a: string[]) => spawnSync("node", [CORE + "/new-task.mjs", ...a], { env: env(), encoding: "utf8" });

  it("a queued card's code (briefed at hold time) gets no warning, though another taken card has no brief", () => {
    write(data("taken.json"), [{ id: "T56", text: "stale", at: "t" }]);
    write(data("next.json"), [{ id: "T122", text: "held", at: "t", hold: { reason: "after T119", at: "t", after: ["T119"] } }]);
    const r = run("T122", "held", "A held card");
    expect(r.status).toBe(0);
    expect(r.stderr).toBe("");
  });

  it("a code in neither the queue nor taken still warns", () => {
    write(data("taken.json"), [{ id: "T56", text: "stale", at: "t" }]);
    write(data("next.json"), [{ id: "T122", text: "held", at: "t" }]);
    const r = run("QC9", "slug", "A title");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("warning: QC9 isn't a queue code");
  });
});

describe("(2) the Stop guard's hold check skips a code joined by a dash", () => {
  const drift = (reason: string) => {
    write(data("taken.json"), [{ id: "T130", text: "a card", at: "t" }, { id: "T112", text: "b card", at: "t" }]);
    write(data("next.json"), [{ id: "T140", text: "held", at: "t", hold: { reason, at: "t" } }]);
    return guard({});
  };

  it("D-T130 and L-T112 in a reason aren't cards T130 and T112", () => {
    expect(drift("waits on the designer (D-T130, L-T112)")).not.toContain("names cards its --after doesn't list");
  });

  it("a bare T130 in a reason still has to be linked", () => {
    expect(drift("after T130 (D-T130)")).toContain("T140 names T130.");
  });
});

describe("(4) the release plan drops shipped items; the warning and the dialog count one list", () => {
  const L = (text: string, release: string | null = null) => ({ text, release, by: release ? "position" : "none" });

  it("placeByMerge puts a hashless line in the first tag holding its card's newest merge", () => {
    const log = [{ hash: "c3", subject: "Merge t9: later (T9, D-T5)" }, { hash: "c2", subject: "Merge t5: the rim (T5, D-T5m)" }, { hash: "c1", subject: "start" }];
    const tagOf: Record<string, string | null> = { c2: "v0.5.0", c3: null };
    const out = placeByMerge([L("The rim (T5)"), L("Later (T9)"), L("Loose, no card"), L("Old (T1)", "v0.1.0")], log, (h: string) => tagOf[h] ?? null);
    expect(out.map((l: any) => l.release)).toEqual(["v0.5.0", null, null, "v0.1.0"]);
    expect(out[0].by).toBe("merge");
  });

  it("a planned version's shipped items drop out, so it can be ready; a planned-ahead item stays", () => {
    const lines = [L("New (T20)"), L("Fix: new (T21)"), L("Shipped (T10)", "v0.5.0"), L("Shipped too (T11)", "v0.5.0")];
    const plan = [{ version: "v0.6.0", items: ["T10", "T11", "T20", "T21"], status: "planned", waited: true }, { version: "v0.7.0", items: ["T10", "T30"], status: "planned" }];
    const s = releaseState(lines, [{ tag: "v0.5.0" }], plan);
    expect(s.versions[0]).toMatchObject({ version: "v0.6.0", pending: [] });
    expect(s.versions[0].lines.map((l: any) => l.text)).toEqual(["New (T20)", "Fix: new (T21)"]);
    expect(s.versions[1].pending).toEqual(["T30"]);
    expect(readyPlan(lines, plan, []).ready?.version).toBe("v0.6.0");
    expect(autoPlan(lines, [{ tag: "v0.5.0" }], plan).flatMap((v: any) => v.items)).toEqual(["T20", "T21", "T30"]);
    // the warning's count and the dialog's (the cut's lines) are the same lines
    expect(s.count).toBe(2);
    expect(s.cut?.lines.length).toBe(s.count);
  });

  it("a released line that only mentions a planned item (after T30, per D-T30) doesn't drop it", () => {
    const lines = [L("Stacked holds, after T30 (T25)", "v0.5.0"), L("Respond per D-T30 (T26, D-T30m)", "v0.5.0"), L("Lands (T31)")];
    const plan = [{ version: "v0.6.0", items: ["T30", "T31"], status: "planned", waited: true }];
    const s = releaseState(lines, [{ tag: "v0.5.0" }], plan);
    expect(s.versions[0].pending).toEqual(["T30"]);
    expect(readyPlan(lines, plan, []).ready).toBeFalsy();
    expect(autoPlan(lines, [{ tag: "v0.5.0" }], plan).flatMap((v: any) => v.items)).toEqual(["T30", "T31"]);
  });

  it("`ringmaster release`: a card whose merge is in a tag, its line above the release line, isn't planned again", () => {
    const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
    const merge = (id: string) => { g("checkout", "-q", "-b", `t-${id}`); g("commit", "-q", "--allow-empty", "-m", `${id} work`); g("checkout", "-q", "main"); g("merge", "-q", "--no-ff", `t-${id}`, "-m", `Merge t-${id}: work (${id}, D-${id})`); };
    g("init", "-q", "-b", "main");
    g("commit", "-q", "--allow-empty", "-m", "start");
    merge("T1"); merge("T2");
    g("tag", "v0.1.0");
    merge("T3");
    // T2 landed inside v0.1.0, but its done line sits above v0.1.0's release line
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [], done: ["Newest (T3)", "Fix: late line (T2)", "v0.1.0 released: 1 feature or fix", "Oldest (T1)"] });
    write(data("releases.json"), [{ version: "v0.1.0", items: ["T1"], status: "tagged" }, { version: "v0.2.0", items: ["T2", "T3"], status: "planned" }]);
    const run = (...a: string[]) => spawnSync("node", [CORE + "/release.mjs", ...a], { cwd: repo, env: env(), encoding: "utf8" });
    let r = run("status");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^1 unreleased since v0\.1\.0 \(next v0\.2\.0\)\nv0\.2\.0 planned: 1 done\n {2}\+ Newest \(T3\)\n?$/);
    r = run("plan");
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(fs.readFileSync(data("releases.json"), "utf8"))[1].items).toEqual(["T3"]);
  });
});

describe("(5) pick passes over a member whose last card can come back", () => {
  const pick = () => spawnSync("node", [CORE + "/pool.mjs", "pick"], { env: env({ SESSIONS_PROBE: dir + "/probe.json" }), encoding: "utf8" });
  const done = (name: string) => write(`${repo}/.ringmaster/inbox/${name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "x" }) + "\n");
  const people = (p: object[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people: p, done: [] });
  const setup = () => {
    config({ pool: 2 });
    write(dir + "/probe.json", {});
    done("eng1");
    people([{ who: "eng1", now: "T105: Respond on answers" }]);
    write(data("taken.json"), [{ id: "T105", text: "respond", at: "t", tier: "L" }]);
  };

  it("a card in review (done, not merged, not closed) keeps its member; merged or closed frees it", () => {
    setup();
    let r = pick();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("eng2");
    write(data("taken.json"), [{ id: "T105", text: "respond", at: "t", tier: "L", closed: { at: "t" } }]);
    expect(pick().stdout.trim()).toBe("eng1");
    write(data("taken.json"), [{ id: "T105", text: "respond", at: "t", tier: "L" }]);
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng1", now: "T105: Respond on answers" }], done: ["Respond on answers (T105, D-T105m)"] });
    expect(pick().stdout.trim()).toBe("eng1");
  });

  it("an open merge decide or look about its card keeps it, done or not", () => {
    setup();
    write(data("taken.json"), []);
    write(data("decisions.json"), { decide: [{ id: "D-T105m", title: "Merge: Respond on answers (T105)", q: "merge?" }], look: [], run: [] });
    expect(pick().stdout.trim()).toBe("eng2");
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T105", what: "look", branch: "feature/t105-respond" }], run: [] });
    expect(pick().stdout.trim()).toBe("eng2");
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    expect(pick().stdout.trim()).toBe("eng1");
  });

  it("when it's the only way to start anything, it is picked and pick says so", () => {
    setup();
    people([{ who: "eng1", now: "T105: Respond on answers" }, { who: "eng2", now: "T9 tune audio" }]);
    const r = pick();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("eng1");
    expect(r.stderr).toContain("picked eng1 though T105 is in review (done, not merged): no other member is free");
  });
});

describe("(7) the harness line's hold follows whichever H cards run", () => {
  const next = (...a: string[]) => spawnSync("node", [CORE + "/next.mjs", ...a], { env: env(), encoding: "utf8" });
  const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}\n\nTouches: ${touches}\n`);
  const holdOf = (id: string) => JSON.parse(fs.readFileSync(data("next.json"), "utf8")).find((x: any) => x.id === id)?.hold;
  const close = (id: string) => {
    const taken = JSON.parse(fs.readFileSync(data("taken.json"), "utf8"));
    write(data("taken.json"), taken.map((t: any) => (t.id === id ? { ...t, closed: { why: "x", at: "t" } } : t)));
  };
  const setup = () => {
    write(data("next.json"), ["T20", "T21", "T22", "T23", "T24"].map(id => ({ category: "feature", at: "t", text: `card ${id}`, id })));
    brief("T20", "doorbell/");
    brief("T21", "bin/");
    brief("T22", "core/next.mjs");
    brief("T23", "systemd/");
    brief("T24", "bin/ringmaster");
    expect(next("take", "T20", "--tier", "H").status).toBe(0);
    expect(next("take", "T21", "--tier", "H").status).toBe(0);
  };

  it("an automatic H hold re-words itself when the running pair changes, and lifts once the line has room", () => {
    setup();
    expect(next("take", "T22", "--tier", "H").status).toBe(1);
    expect(holdOf("T22")).toMatchObject({ reason: "after T20, two harness cards at a time", auto: { after: "T20", why: "H" } });
    // T20 finishes and T23 starts in its place before the next run: still two running; the hold follows them
    close("T20");
    const taken = JSON.parse(fs.readFileSync(data("taken.json"), "utf8"));
    write(data("taken.json"), [...taken, { id: "T23", text: "card T23", at: new Date().toISOString(), tier: "H" }]);
    expect(next().status).toBe(0);
    expect(holdOf("T22")).toMatchObject({ reason: "after T21, two harness cards at a time", auto: { after: "T21", why: "H" } });
    // T21 finishes: one H card runs and doesn't overlap: the next `next` run lifts the hold, and T22 can be taken
    close("T21");
    expect(next().status).toBe(0);
    expect(holdOf("T22")).toBeUndefined();
    expect(next("take", "T22", "--tier", "H").status).toBe(0);
  });

  it("with room for one but an overlap, it stays, naming the overlap", () => {
    setup();
    expect(next("take", "T24", "--tier", "H").status).toBe(1);
    close("T20");
    expect(next().status).toBe(0);
    expect(holdOf("T24")).toMatchObject({ reason: "after T21, same bin/ringmaster", auto: { after: "T21", why: "H" } });
  });

  it("`next hold <id> --after harness` writes that hold; refused when the line has room; a hand hold is never lifted", () => {
    setup();
    let r = next("hold", "T22", "--after", "harness");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Held: T22 on the harness line (after T20, two harness cards at a time)");
    expect(holdOf("T22")).toMatchObject({ auto: { after: "T20", why: "H" } });
    expect(next("hold", "T23", "--after", "harness,T20").status).toBe(2);
    expect(next("hold", "T23", "two harness cards running (T20, T21)", "--after", "T20,T21").status).toBe(0);
    close("T20");
    expect(next().status).toBe(0);
    expect(holdOf("T22")).toBeUndefined();
    // the hand hold stays as the PM wrote it (D-T116)
    expect(holdOf("T23")).toMatchObject({ reason: "two harness cards running (T20, T21)", after: ["T20", "T21"] });
    r = next("hold", "T24", "--after", "harness");
    expect(r.status).toBe(0); // T24 overlaps T21 (bin/)
    close("T21");
    r = next("hold", "T23", "--after", "harness");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("the harness line has room for T23 now");
  });

  it("the card it names, still running with no tier recorded, keeps it as before", () => {
    write(data("taken.json"), [{ id: "T87", text: "running", at: "t" }]);
    write(data("next.json"), [{ at: "t", text: "c", id: "T33", hold: { reason: "after T87, one harness card at a time", at: "t", auto: { after: "T87", why: "H" } } }]);
    expect(next().status).toBe(0);
    expect(holdOf("T33")).toMatchObject({ reason: "after T87, one harness card at a time", auto: { after: "T87" } });
    close("T87");
    expect(next().status).toBe(0);
    expect(holdOf("T33")).toBeUndefined();
  });
});
