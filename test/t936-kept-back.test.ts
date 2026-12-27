// T936 (PM review of v0.69.0, D-rev069 C): `ringmaster ask` keeps a merge question back when its branch is stacked on one
// whose own merge isn't approved, instead of refusing it. It is on no board, and goes up by itself once the base's merge is
// approved; if the base is answered anything else, or is gone, the PM's inbox says why and it never goes up.
// A made-up repo with a two-branch stack, the real commands.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEPT_INBOX } from "../core/kept-asks.mjs";
import { KEPT_INBOX as METRICS_KEPT_INBOX, inboxOf } from "../core/metrics.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PM: "1", RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp",
    RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks",
    RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}
let more: Record<string, string> = {};
const run = (script: string, ...args: string[]) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: { ...env(), ...more }, encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const ok = (r: ReturnType<typeof run>) => { expect(r.code, r.err + r.out).toBe(0); return r; };
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8"));
const up = () => [...queue().decide, ...queue().look].map((x: { id: string }) => x.id);
const setQueue = (q: object) => write(data("decisions.json"), { decide: [], look: [], run: [], ...q });
const answers = (a: Record<string, string>) => write(data("decisions-answers.json"), a);
/** What the PM's inbox holds, every file of it. */
const inbox = () => { try { return fs.readdirSync(data("inbox")).map(f => fs.readFileSync(data(`inbox/${f}`), "utf8")).join(""); } catch { return ""; } };

const BASE = "feature/t239-base", TOP = "feature/t238-top";
const head = (b: string) => git("rev-parse", "--short=10", b);
const baseDecide = (extra: object = {}) => ({ id: "D-T239m", title: "Merge: the base (T239)", q: "Merge?", rec: "Merge", options: ["Merge", "Don't merge", "Stop"], kind: "feature", branch: BASE, head: head(BASE), ...extra });
const baseLook = (extra: object = {}) => ({ id: "L-T239", title: "the base", what: "the base's row", branch: BASE, kind: "feature", verifiedAt: head(BASE), ...extra });
const topDecide = (extra: object = {}) => ({ id: "D-T238m", title: "Merge: the top row (T238)", q: "Merge the top row?", rec: "Merge", options: ["Merge", "Not yet"], kind: "feature", branch: TOP, newBecause: "new work", ...extra });
const ask = (item: object, ...more: string[]) => run("ask", JSON.stringify(item), ...more);
const other = { id: "D-y", title: "Pick the row colour", q: "Which?", options: ["A", "B"] };
/** The top's question asked while the base's own is open: kept back. */
function kept(q: object = { decide: [baseDecide()] }) {
  setQueue(q);
  const before = up(), r = ok(ask(topDecide()));
  expect(up()).toEqual(before);
  return r;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t936-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  commit("src/a.ts", "a\n", "start");
  git("checkout", "-qb", BASE);
  commit("src/base.ts", "base\n", "T239: the base");
  git("checkout", "-qb", TOP);
  commit("src/top.ts", "top\n", "T238: the top");
  git("checkout", "-q", "main");
  git("config", `branch.${TOP}.ringmasterBase`, BASE);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
  setQueue({});
  answers({});
  for (const f of ["top.png", "note.txt"]) write(path.join(repo, "shots", f), f);
});
afterEach(() => { more = {}; });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a merge question for a stacked card (T936)", () => {
  it("is kept back while its base's merge isn't approved, on no board", () => {
    const r = kept();
    expect(r.out).toContain("D-T238m kept back");
    expect(r.out).toContain(`${TOP} is stacked on ${BASE}`);
    expect(r.out).not.toContain("D-T238m added");
    expect(up()).toEqual(["D-T239m"]);
  });

  it("goes up when the base's decide is answered Merge", () => {
    kept();
    answers({ "D-T239m": "Merge" });
    const r = ok(run("merge", BASE, "D-T239m"));
    expect(r.err).toContain("D-T238m is on the board now");
    expect(up()).toEqual(["D-T238m"]);
    expect(queue().decide[0]).toMatchObject({ q: "Merge the top row?", branch: TOP, head: head(TOP) });
    expect(Date.parse(queue().decide[0].asked)).toBeGreaterThan(Date.now() - 60_000);
    expect(ok(run("show", "D-T238m")).err).toContain("a decide item");
  });

  it("goes up when the base's look alone is answered Good", () => {
    kept({ look: [baseLook()] });
    answers({ "L-T239": "Good" });
    ok(run("merge", BASE, "L-T239"));
    expect(up()).toEqual(["D-T238m"]);
  });

  it("goes up when its base lands with no question of its own (an S merge)", () => {
    kept({});
    write(data("taken.json"), [{ id: "T239", text: "card", at: "t", tier: "S" }]);
    ok(run("reviewed", BASE, head(BASE)));
    ok(run("merge", BASE, "--fix", "--area", "harness"));
    expect(up()).toEqual(["D-T238m"]);
  });

  for (const said of ["Don't merge", "Stop", "Merge later"]) it(`goes to the PM's inbox, never up, when the base is answered "${said}"`, () => {
    kept();
    answers({ "D-T239m": said });
    ok(run("answer", "D-T239m"));
    expect(up()).toEqual([]);
    expect(inbox()).toContain("D-T238m");
    expect(inbox()).toContain(`D-T239m was answered \\"${said}\\"`);
    expect(KEPT_INBOX).toBe(METRICS_KEPT_INBOX);
    expect(inboxOf(data("inbox"))).toEqual([]); // the harness's own lines: no member is called kept
    // and it is no longer waiting: a later approval of the base posts nothing
    setQueue({ decide: [baseDecide({ id: "D-T239m2" })] });
    answers({ "D-T239m2": "Merge" });
    ok(run("merge", BASE, "D-T239m2"));
    expect(up()).toEqual([]);
  });

  it("ringmaster show lists it as kept back", () => {
    kept();
    const r = ok(run("show", "D-T238m"));
    expect(JSON.parse(r.out)).toMatchObject({ id: "D-T238m", q: "Merge the top row?" });
    expect(r.err).toContain("D-T238m: kept back");
    expect(r.err).toContain(BASE);
  });
});

describe("what a kept-back question waits for", () => {
  it("nothing else on the board releases it", () => {
    kept({ decide: [baseDecide(), { id: "D-x", title: "Pick the row colour", q: "Which?", options: ["A", "B"] }] });
    answers({ "D-x": "A" });
    ok(run("answer", "D-x"));
    expect(up()).toEqual(["D-T239m"]);
    // an approval that isn't given yet, and one the merge refuses
    expect(run("merge", BASE, "D-T239m").code).not.toBe(0);
    answers({ "D-T239m": "Don't merge" });
    expect(run("merge", BASE, "D-T239m").code).not.toBe(0);
    expect(up()).toEqual(["D-T239m"]);
    expect(ok(run("show", "D-T238m")).err).toContain("kept back");
  });

  it("a paired look's own verdict decides nothing: its decide does", () => {
    kept({ decide: [baseDecide()], look: [baseLook({ for: "D-T239m" })] });
    answers({ "L-T239": "Needs work: too tall" });
    ok(run("answer", "L-T239"));
    expect(ok(run("show", "D-T238m")).err).toContain("kept back");
    expect(inbox()).not.toContain("D-T238m");
  });

  it("a review's send-back question on the base approves nothing, whatever its answer", () => {
    const back = { id: "D-T239back", title: "Send the base back? (T239)", q: "Send it back?", options: ["Send it back", "Merge as is, gaps listed", "Stop"], sendBack: true };
    kept({ decide: [back], look: [baseLook({ for: "D-T239back", sendBack: true })] });
    answers({ "D-T239back": "Merge as is, gaps listed" });
    ok(run("answer", "D-T239back"));
    expect(up()).toEqual(["L-T239"]);
    expect(ok(run("show", "D-T238m")).err).toContain("kept back");
  });

  it("a newer question on the base keeps it waiting when the older one is cleared on a no", () => {
    kept({ decide: [baseDecide(), baseDecide({ id: "D-T239m2" })] });
    answers({ "D-T239m": "Not yet" });
    ok(run("answer", "D-T239m"));
    expect(inbox()).not.toContain("D-T238m");
    answers({ "D-T239m2": "Merge" });
    ok(run("merge", BASE, "D-T239m2"));
    expect(up()).toEqual(["D-T238m"]);
  });

  describe("a base whose question is withdrawn", () => {
    /** Moves the keeping and what the metrics log has back by `min` minutes. */
    const age = (min: number, only?: "log" | "kept") => {
      const back = (at: string) => new Date(Date.parse(at) - min * 60_000).toISOString();
      if (only !== "kept" && fs.existsSync(data("metrics/events.jsonl"))) write(data("metrics/events.jsonl"), fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n")
        .map(l => JSON.parse(l)).map(e => JSON.stringify({ ...e, at: back(e.at) })).join("\n") + "\n");
      if (only !== "log") write(data("kept-asks.json"), JSON.parse(fs.readFileSync(data("kept-asks.json"), "utf8")).map((e: { at: string }) => ({ ...e, at: back(e.at) })));
    };
    const withdrawn = () => { kept(); ok(run("withdraw", "D-T239m", "the base is dropped")); };

    it("and not asked again: two hours on, a pass sends it to the inbox with the reason, once", () => {
      withdrawn();
      age(119);
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
      expect(ok(run("show", "D-T238m")).err).toContain("kept back");
      age(2);
      ok(run("kept-asks"));
      ok(run("kept-asks"));
      expect(up()).toEqual([]);
      expect(inbox().match(/The merge question D-T238m/g)).toHaveLength(1);
      expect(inbox()).toMatch(/D-T239m, the merge of feature\/t239-base, .* was withdrawn at .* and not asked again/);
      expect(run("show", "D-T238m").code).toBe(1);
    });

    it("and not asked again: the next answer sends it there too", () => {
      withdrawn();
      age(121);
      setQueue({ decide: [other] });
      answers({ "D-y": "A" });
      ok(run("answer", "D-y"));
      expect(inbox()).toContain("The merge question D-T238m");
    });

    it("and asked again: it stays kept, however long that one waits, and goes up when it is approved", () => {
      withdrawn();
      setQueue({ decide: [baseDecide({ id: "D-T239m2" })] });
      age(600);
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
      answers({ "D-T239m2": "Merge" });
      ok(run("merge", BASE, "D-T239m2"));
      expect(up()).toEqual(["D-T238m"]);
    });

    it("long before this one was kept: the two hours start at the keeping", () => {
      setQueue({ decide: [baseDecide()] });
      ok(run("withdraw", "D-T239m", "to be asked again"));
      ok(ask(topDecide()));
      age(600, "log");
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
      age(121, "kept");
      ok(run("kept-asks"));
      expect(inbox()).toContain("The merge question D-T238m");
    });

    it("and sent back: it stays kept however long the rework takes, and goes up when the base is approved", () => {
      withdrawn();
      age(10);
      fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "back", code: "T239", member: "eng1", branch: BASE, why: "review" }) + "\n");
      ok(run("kept-asks"));
      age(6000);
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
      setQueue({ decide: [baseDecide({ id: "D-T239m2" })] });
      answers({ "D-T239m2": "Merge" });
      ok(run("merge", BASE, "D-T239m2"));
      expect(up()).toEqual(["D-T238m"]);
    });

    it("and sent back before that, not since: two hours on it goes to the inbox", () => {
      kept();
      fs.mkdirSync(data("metrics"), { recursive: true });
      fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at: new Date(Date.now() - 60_000).toISOString(), kind: "back", code: "T239", member: "eng1", branch: BASE, why: "review" }) + "\n");
      ok(run("withdraw", "D-T239m", "the base is dropped"));
      age(121);
      ok(run("kept-asks"));
      expect(inbox()).toContain("The merge question D-T238m");
    });

    it("and asked again but itself kept back: it waits with it, and goes with it", () => {
      withdrawn();
      const FIRST = "feature/t240-first";
      git("branch", FIRST, BASE);
      git("config", `branch.${BASE}.ringmasterBase`, FIRST);
      setQueue({ decide: [baseDecide({ id: "D-T240m", branch: FIRST })] });
      expect(ok(ask(baseDecide({ id: "D-T239m2", q: "Merge the base?", newBecause: "new work", options: ["Merge", "Not yet"] }))).out).toContain("D-T239m2 kept back");
      age(600);
      ok(run("kept-asks"));
      expect(inbox()).toBe("");
      answers({ "D-T240m": "Don't merge" });
      ok(run("answer", "D-T240m"));
      expect(inbox()).toContain("The merge question D-T239m2");
      expect(inbox()).toContain("The merge question D-T238m");
    });

    it("and its look, left up alone, is answered Good and cleared: nothing merges it, so it goes to the inbox too", () => {
      kept({ decide: [baseDecide()], look: [baseLook({ for: "D-T239m" })] });
      ok(run("withdraw", "D-T239m", "the base is dropped"));
      answers({ "L-T239": "Good" });
      ok(run("answer", "L-T239"));
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
      age(121);
      ok(run("kept-asks"));
      expect(up()).toEqual([]);
      expect(inbox()).toMatch(/L-T239, the merge of .* was cleared with nothing merged at .* and not asked again/);
    });

    it("when only its send-back question is withdrawn, nothing is dropped", () => {
      kept({ decide: [baseDecide({ id: "D-T239back", sendBack: true })] });
      ok(run("withdraw", "D-T239back", "not needed"));
      age(600);
      ok(run("kept-asks"));
      expect(inbox()).not.toContain("D-T238m");
    });
  });

  it("a pass lets it go when its base landed outside ringmaster merge", () => {
    kept({});
    git("merge", "-q", "--no-ff", "-m", "the base by hand", BASE);
    ok(run("kept-asks"));
    expect(up()).toEqual(["D-T238m"]);
  });

  it("every check-in starts a pass, and doesn't wait for it", async () => {
    kept({});
    git("merge", "-q", "--no-ff", "-m", "the base by hand", BASE);
    const out = ok(run("checkin")).out;
    expect(out).not.toContain("D-T238m");
    await expect.poll(up, { timeout: 15_000, interval: 100 }).toEqual(["D-T238m"]);
    await expect.poll(() => JSON.parse(fs.readFileSync(data("kept-asks.json"), "utf8")), { timeout: 5_000 }).toEqual([]);
    await expect.poll(() => fs.readFileSync(dir + "/state/kept-asks.log", "utf8"), { timeout: 5_000 }).toContain("D-T238m is on the board now");
  });

  it("one pass stops asking when its time is up: a slow one doesn't hold the merge for longer, and the rest stay kept", () => {
    const SIDE = "feature/t236-side";
    git("branch", SIDE, TOP);
    git("config", `branch.${SIDE}.ringmasterBase`, BASE);
    kept();
    ok(ask(topDecide({ id: "D-T236m", title: "Merge: the side row (T236)", q: "Merge the side row?", branch: SIDE })));
    const real = execFileSync("sh", ["-c", "command -v flock"], { encoding: "utf8" }).trim();
    write(dir + "/bin/flock", `#!/bin/sh\ngrep -q -- --kept /proc/$PPID/cmdline && exec sleep 40\nexec ${real} "$@"\n`);
    fs.chmodSync(dir + "/bin/flock", 0o755);
    more = { PATH: `${dir}/bin:${process.env.PATH}`, RINGMASTER_KEPT_PASS_MS: "3000" };
    answers({ "D-T239m": "Merge" });
    const from = Date.now(), r = ok(run("kept-asks"));
    expect(Date.now() - from).toBeLessThan(15_000);
    expect(r.err).toContain("D-T238m, a merge question kept back, couldn't be put up and stays kept");
    expect(r.err).not.toContain("D-T236m");
    more = {};
    ok(run("kept-asks"));
    expect(up()).toEqual(["D-T239m", "D-T238m", "D-T236m"]);
  });

  it("goes to the inbox with the one it is stacked on, when that one never goes up", () => {
    const LAST = "feature/t237-last";
    git("checkout", "-qb", LAST, TOP);
    commit("src/last.ts", "last\n", "T237: the last");
    git("checkout", "-q", "main");
    git("config", `branch.${LAST}.ringmasterBase`, TOP);
    kept();
    ok(ask(topDecide({ id: "D-T237m", title: "Merge: the last row (T237)", q: "Merge the last row?", branch: LAST })));
    answers({ "D-T239m": "Don't merge" });
    ok(run("answer", "D-T239m"));
    expect(up()).toEqual([]);
    expect(inbox().match(/The merge question D-T238m/g)).toHaveLength(1);
    expect(inbox().match(/The merge question D-T237m/g)).toHaveLength(1);
    expect(run("show", "D-T237m").code).toBe(1);
  });

  it("stays kept when the queue's lock can't be had, and goes up on the next answer", () => {
    kept();
    const real = execFileSync("sh", ["-c", "command -v flock"], { encoding: "utf8" }).trim();
    write(dir + "/bin/flock", `#!/bin/sh\ngrep -q -- --kept /proc/$PPID/cmdline && exit 1\nexec ${real} "$@"\n`);
    fs.chmodSync(dir + "/bin/flock", 0o755);
    more = { PATH: `${dir}/bin:${process.env.PATH}` };
    answers({ "D-T239m": "Merge" });
    expect(ok(run("merge", BASE, "D-T239m")).err).toContain("D-T238m, a merge question kept back, couldn't be put up and stays kept");
    expect(up()).toEqual([]);
    expect(inbox()).not.toContain("D-T238m");
    more = {};
    setQueue({ decide: [other] });
    answers({ "D-y": "A" });
    ok(run("answer", "D-y"));
    expect(up()).toEqual(["D-T238m"]);
  });

  it("goes to the inbox when its own branch moved", () => {
    kept();
    git("checkout", "-q", TOP);
    commit("src/top.ts", "top 2\n", "T238: more");
    git("checkout", "-q", "main");
    answers({ "D-T239m": "Merge" });
    ok(run("merge", BASE, "D-T239m"));
    expect(up()).toEqual([]);
    expect(inbox()).toMatch(/D-T238m.*moved/);
  });

  it("goes to the inbox when its base's branch was deleted unmerged", () => {
    kept({ decide: [baseDecide(), { id: "D-x", title: "Pick the row colour", q: "Which?", options: ["A", "B"] }] });
    git("branch", "-qD", BASE);
    answers({ "D-x": "A" });
    ok(run("answer", "D-x"));
    expect(up()).toEqual(["D-T239m"]);
    expect(inbox()).toMatch(/D-T238m.*no longer a branch/);
  });

  it("goes to the inbox when nothing records its base any more, and the base isn't in main", () => {
    kept();
    git("config", "--unset", `branch.${TOP}.ringmasterBase`);
    answers({ "D-T239m": "Don't merge" });
    ok(run("answer", "D-T239m"));
    expect(up()).toEqual([]);
    expect(inbox()).toContain("D-T238m");
  });

  it("goes to the inbox with ask's words when ask refuses it by then", () => {
    kept();
    // any of ask's own refusals does
    const file = data("kept-asks.json"), all = JSON.parse(fs.readFileSync(file, "utf8"));
    delete all[0].item.newBecause;
    write(file, all);
    answers({ "D-T239m": "Merge" });
    ok(run("merge", BASE, "D-T239m"));
    expect(up()).toEqual([]);
    expect(inbox()).toMatch(/D-T238m.*newBecause/);
  });
});

describe("the kept questions' file (T936 security review)", () => {
  const edit = (fn: (e: any) => void) => { const all = JSON.parse(fs.readFileSync(data("kept-asks.json"), "utf8")); fn(all[0]); write(data("kept-asks.json"), all); };
  const runItem = { kind: "run", id: "D-T238m", title: "Run it", what: "Run it.", checked: "a dry run", commands: ["true"], branch: TOP, verify: "touch /tmp/x" };

  for (const [what, change] of [
    ["a run item", (e: any) => { e.item = runItem; }],
    ["a command the board would run", (e: any) => { e.item.verify = "true"; }],
    ["another question", (e: any) => { e.item.id = "D-other"; }],
    ["another branch's", (e: any) => { e.item.branch = BASE; }],
  ] as const) it(`${what} put in it never goes up`, () => {
    kept();
    edit(change);
    answers({ "D-T239m": "Merge" });
    ok(run("merge", BASE, "D-T239m"));
    expect(queue()).toMatchObject({ decide: [], look: [], run: [] });
    expect(inbox()).toContain("D-T238m");
  });

  for (const where of ["outside the project", "elsewhere in the data folder"]) it(`a link to a file ${where} in its place is never read: nothing goes up, shows or is asked over it`, () => {
    kept();
    const real = where.startsWith("outside") ? dir + "/planted.json" : data("planted.json"), link = data("kept-asks.json");
    fs.renameSync(link, real);
    fs.symlinkSync(real, link);
    const was = fs.readFileSync(real, "utf8"), r = run("show", "D-T238m");
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toContain("kept-asks.json is a link");
    answers({ "D-T239m": "Merge" });
    expect(ok(run("merge", BASE, "D-T239m")).err).toContain("The merge questions kept back weren't checked");
    expect(up()).toEqual([]);
    expect(inbox()).not.toContain("D-T238m");
    expect(fs.readFileSync(real, "utf8")).toBe(was);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("an inbox file that is a link out of the project is never written, and the question stays kept", () => {
    kept();
    write(dir + "/outside", "mine\n");
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.symlinkSync(dir + "/outside", data("inbox/kept.jsonl"));
    answers({ "D-T239m": "Stop" });
    expect(ok(run("answer", "D-T239m")).err).toContain("D-T238m, a merge question kept back, wasn't checked");
    expect(fs.readFileSync(dir + "/outside", "utf8")).toBe("mine\n");
    expect(ok(run("show", "D-T238m")).err).toContain("kept back");
    // the next answer of any kind says it, once the link is gone
    fs.rmSync(data("inbox/kept.jsonl"));
    setQueue({ decide: [other] });
    answers({ "D-y": "A" });
    ok(run("answer", "D-y"));
    expect(inbox()).toContain(`D-T239m was answered \\"Stop\\"`);
    expect(run("show", "D-T238m").code).toBe(1);
  });
});

describe("while the queue changes under it (T936 security review)", () => {
  /** Asks `item` with the answer lock held, makes `change` under that lock once ask waits for it, then lets go. */
  const askDuring = (item: object, change: () => void, ...more: string[]) => during(["ask", JSON.stringify(item), ...more], change);
  /** The same for any script; `inner`: the ask that waits is one it started. */
  async function during([script, ...args]: string[], change: () => void, inner = false) {
    const go = dir + "/go", held = dir + "/held";
    const holder = spawn("flock", [data("."), "sh", "-c", `touch ${held}; while [ ! -e ${go} ]; do sleep 0.05; done`]);
    const until = async (when: () => boolean) => { for (let i = 0; i < 400 && !when(); i++) await new Promise(r => setTimeout(r, 50)); expect(when()).toBe(true); };
    await until(() => fs.existsSync(held));
    const child = spawn("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), cwd: repo });
    let err = "", code: number | null | undefined;
    child.stderr.on("data", d => { err += d; });
    child.on("close", c => { code = c; });
    // ask's own flock waits on the folder, or (without the lock) it has ended already
    const flocks = (pid: string) => spawnSync("pgrep", ["-P", pid, "flock"]).status === 0;
    const waiting = () => inner ? spawnSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).some(flocks) : flocks(String(child.pid));
    await until(() => code !== undefined || waiting());
    change();
    fs.writeFileSync(go, "");
    await until(() => code !== undefined);
    holder.kill();
    return { code, err };
  }
  it("a question put up meanwhile stays", async () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Merge" });
    const r = await askDuring(topDecide(), () => setQueue({ decide: [baseDecide(), other] }));
    expect(r.code, r.err).toBe(0);
    expect(up()).toEqual(["D-T239m", "D-y", "D-T238m"]);
  });

  /** A commit landing on the top's branch, nothing checked out. */
  const land = () => git("update-ref", `refs/heads/${TOP}`, git("commit-tree", `${TOP}^{tree}`, "-p", TOP, "-m", "T238: one more"));

  for (const [how, more] of [["asked", () => []], ["asked again from the kept file", () => ["--kept", git("rev-parse", TOP)]]] as const) it(`a commit that lands between the checks and the posting keeps it off the board: ${how}`, async () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Merge" });
    const was = head(TOP), r = await askDuring(topDecide(), land, ...more());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D-T238m not added: ${TOP} moved from ${was} to ${head(TOP)} since it was checked`);
    expect(up()).toEqual(["D-T239m"]);
  });

  it("a kept question asked at any commit but its own is refused", () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Merge" });
    const was = git("rev-parse", TOP);
    land();
    for (const at of [[was], [was.slice(0, 10)], []]) {
      const r = ask(topDecide(), "--kept", ...at);
      expect(r.code).toBe(1);
      expect(r.err).toContain("since it was checked");
    }
    expect(up()).toEqual(["D-T239m"]);
  });

  it("a commit that lands while it is being kept sends it to the inbox: it is kept at the commit that was checked", async () => {
    setQueue({ decide: [baseDecide()] });
    const was = head(TOP), r = await askDuring(topDecide(), land);
    expect(r.code, r.err).toBe(0);
    expect(inbox()).toContain(`D-T238m, kept back`);
    expect(inbox()).toContain(`${TOP} moved from ${was} to ${head(TOP)}`);
    expect(run("show", "D-T238m").code).toBe(1);
  });

  it("ask itself takes the one it puts up off the kept ones, so a pass that dies after it can't put it up twice", () => {
    kept();
    answers({ "D-T239m": "Merge" });
    ok(ask(topDecide(), "--kept", git("rev-parse", TOP)));
    expect(up()).toContain("D-T238m");
    expect(JSON.parse(fs.readFileSync(data("kept-asks.json"), "utf8"))).toEqual([]);
  });

  it("one asked again while a pass is putting it up: the newer stays kept, goes up next, and the inbox says nothing", async () => {
    kept();
    answers({ "D-T239m": "Merge" });
    const file = data("kept-asks.json"), newer = (e: { item: object }) => ({ ...e, at: new Date().toISOString(), item: { ...e.item, q: "Merge the top row, reworded?" } });
    const r = await during(["kept-asks"], () => write(file, JSON.parse(fs.readFileSync(file, "utf8")).map(newer)), true);
    expect(r.err).toContain("D-T238m was asked again, or went up and was answered, while it was being put up");
    expect(up()).toEqual(["D-T239m"]);
    expect(inbox()).toBe("");
    ok(run("kept-asks"));
    expect(queue().decide[1]).toMatchObject({ id: "D-T238m", q: "Merge the top row, reworded?" });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual([]);
  });

  it("an approval taken back meanwhile keeps it off the board", async () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Merge" });
    const r = await askDuring(topDecide(), () => answers({ "D-T239m": "Don't merge" }));
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D-T238m not added: ${TOP} is stacked on ${BASE}`);
    expect(up()).toEqual(["D-T239m"]);
  });
});

describe("ringmaster init on a project set up before (T936)", () => {
  // no suite here: a repo that brings a command of its own is asked about first (T975), and these are about its .gitignore
  beforeEach(() => write(data("config.json"), { name: "proj", dataDir: ".ringmaster" }));

  it("adds the files it lacks to its .gitignore once, and leaves the rest as it was", () => {
    const file = data(".gitignore"), old = "# ours\ndecisions.json\ninbox/";
    write(file, old);
    expect(ok(run("init")).out).toContain("kept-asks.json");
    expect(fs.readFileSync(file, "utf8")).toBe(`${old}\nkept-asks.json\ncard-reads.json\nidea-joins.json\n`);
    ok(run("init"));
    expect(fs.readFileSync(file, "utf8")).toBe(`${old}\nkept-asks.json\ncard-reads.json\nidea-joins.json\n`);
  });

  it("a new project's has it once", () => {
    ok(run("init"));
    expect(fs.readFileSync(data(".gitignore"), "utf8").match(/^(kept-asks|card-reads|idea-joins)\.json$/gm)).toHaveLength(3);
  });
});

describe("keeping it", () => {
  it("a kept questions' file that is a link out of the project is never written: ask refuses", () => {
    setQueue({ decide: [baseDecide()] });
    write(dir + "/outside.json", "[]\n");
    fs.symlinkSync(dir + "/outside.json", data("kept-asks.json"));
    const r = ask(topDecide());
    expect(r.code).toBe(1);
    expect(r.err).toContain("couldn't be kept back");
    expect(fs.readFileSync(dir + "/outside.json", "utf8")).toBe("[]\n");
    expect(fs.lstatSync(data("kept-asks.json")).isSymbolicLink()).toBe(true);
  });

  it("still refuses what ask refuses, and keeps nothing", () => {
    setQueue({ decide: [baseDecide()] });
    const r = ask(topDecide({ newBecause: undefined, kind: undefined }));
    expect(r.code).toBe(1);
    expect(r.err).toContain('needs "kind"');
    expect(run("show", "D-T238m").code).toBe(1);
  });

  it("refuses when the base's open question is already answered no", () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Don't merge" });
    const r = ask(topDecide());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D-T238m not added: ${TOP} is stacked on ${BASE}, which isn't in main: sent back`);
  });

  it("refuses when the base's merge was turned down and cleared, until the base is asked again", () => {
    setQueue({ decide: [baseDecide()] });
    answers({ "D-T239m": "Don't merge" });
    ok(run("answer", "D-T239m"));
    const r = ask(topDecide());
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D-T238m not added: ${TOP} is stacked on ${BASE}`);
    kept({ decide: [baseDecide({ id: "D-T239m2" })] });
  });

  it("asked again, the newer one takes its place; asked once the base is approved, it goes straight up", () => {
    kept();
    ok(ask(topDecide({ id: "D-T238m2", q: "Merge the top row now?" })));
    expect(run("show", "D-T238m").code).toBe(1);
    expect(JSON.parse(ok(run("show", "D-T238m2")).out).q).toBe("Merge the top row now?");
    answers({ "D-T239m": "Merge" });
    ok(ask(topDecide()));
    expect(up()).toEqual(["D-T239m", "D-T238m"]);
    expect(run("show", "D-T238m2").code).toBe(1);
  });

  it("keeps its look with it, and both go up together", () => {
    setQueue({ decide: [baseDecide()] });
    const look = JSON.stringify({ id: "L-T238", what: "the top's row", noBefore: "a new row", target: "shots/note.txt" });
    ok(ask(topDecide(), "--look", look, "--capture", "shots/top.png"));
    expect(up()).toEqual(["D-T239m"]);
    answers({ "D-T239m": "Merge" });
    ok(run("merge", BASE, "D-T239m"));
    expect(up()).toEqual(["D-T238m", "L-T238"]);
    expect(queue().look[0]).toMatchObject({ for: "D-T238m", branch: TOP, screenshot: "shots/top.png" });
  });

  it("a bad look is refused with it, the stack not named: that part only waits", () => {
    setQueue({ decide: [baseDecide()] });
    const r = ask(topDecide(), "--look", JSON.stringify({ id: "L-T238", what: "the top's row" }), "--capture", "shots/none.png");
    expect(r.code).toBe(1);
    expect(r.err).toContain("L-T238 not added");
    expect(r.err).not.toContain("stacked on");
    expect(run("show", "D-T238m").code).toBe(1);
  });
});
