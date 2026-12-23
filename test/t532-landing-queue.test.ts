// T532: the landing queue on its real seams (the pr-merge fixture: real core/suite.mjs `_land` and core/merge.mjs
// `--check`/`_ff`, heavy on the laptop, a stub gh over a local bare repo). The suite is a small script outside the repo
// (suite.mjs here): test/<n>.test.ts fails where the tested tree holds `breaks-<n>`, once `armed` exists (so the PR's own
// check, run before, passes), or while `flaky-<n>` counts down. Every test ends with each queued card landed, waiting on
// something named, or sent back with a ring (accounted).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
const remove = (file: string, msg: string) => { at(repo, "rm", "-q", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_PR_NO_WATCH: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const head = (ref: string) => at(repo, "rev-parse", ref);
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const entry = (branch: string) => held().find((h: { branch: string }) => h.branch === branch);
const landing = () => read(state + "/landing.json");
const log = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const rounds = () => log().filter(l => l.kind === "round");
const waitsOf = (branch: string) => log().filter(l => l.kind === "wait" && l.branch === branch).map(l => (l.on === "card" ? `card ${l.card}` : l.on));
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const incidents = () => (fs.existsSync(data("metrics/events.jsonl")) ? fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.kind === "incident") : []);
const onMain = (branch: string) => spawnSync("git", ["-C", repo, "merge-base", "--is-ancestor", head(branch), "main"]).status === 0;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function runnerDone() {
  for (let i = 0; i < 900; i++) {
    // The runner removes its lock on exit, including between an exists check and open.
    let l;
    try { l = read(state + "/landing.lock"); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
      throw e;
    }
    if (!l?.pid || !alive(l.pid)) return;
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error("the landing runner never ended");
}
/** One run of the landing queue's runner, as the check-in starts it. */
const landNow = () => { const r = run("suite", ["_land"]); expect(r.code, r.err).toBe(0); return r; };
const config = (more: object = {}) => put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: `node ${dir}/suite.mjs`, devRemote: DEV, suiteOncePerCard: false, landing: true, fingerprintIgnore: ["docs"], ...more });
/** Every PR's other check (checks/<n>.json), its "Test suite" status aside. */
const scanAll = (bucket: string) => { for (let n = 1; n <= 8; n++) put(`${dir}/checks/${n}.json`, [{ name: "Private-data scan", bucket, link: "https://x/scan" }]); };
const arm = () => put(dir + "/armed", "");

type Card = { branch: string; code: string; look: string };
const cards: Card[] = [];
/** A card: branch `feature/<code>-x` off `from` (main, or a base it's stacked on) with `files` added, its PR opened (its
 *  check green: the suite isn't armed yet), reviewed at its head, and a look on it answered Good. */
async function card(code: string, files: Record<string, string>, from = "main"): Promise<Card> {
  const branch = `feature/${code.toLowerCase()}-x`;
  at(repo, "checkout", "-qb", branch, from);
  for (const [f, body] of Object.entries(files)) commit(f, body, `${code} step 1: ${f}`);
  at(repo, "checkout", "-q", "main");
  if (from !== "main") at(repo, "config", `branch.${branch}.ringmasterBase`, from);
  await opened(branch);
  reviewed(branch);
  const c = { branch, code, look: `L-${code}` };
  cards.push(c);
  const looks = cards.map(x => ({ id: x.look, title: `${x.code}'s look (${x.code})`, what: "open it", kind: "feature", branch: x.branch, verifiedAt: head(x.branch).slice(0, 10) }));
  put(data("decisions.json"), { decide: [], look: looks, run: [] });
  put(data("decisions-answers.json"), Object.fromEntries(cards.map(x => [x.look, "Good"])));
  return c;
}
const reviewed = (branch: string) => { const f = state + "/reviewed.json"; put(f, { ...(fs.existsSync(f) ? read(f) : {}), [branch]: { head: head(branch), at: new Date().toISOString() } }); };
/** `pr open` on the branch, its background suite waited for. */
async function opened(branch: string) {
  const r = run("pr", ["open", branch]);
  expect(r.code, r.err).toBe(0);
  for (let i = 0; i < 300; i++) {
    const s = read(state + "/prs.json")[branch]?.suite;
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at [0-9a-f]{10}: |moved on)/m.test(fs.readFileSync(s.log, "utf8"))) { expect(s.state).toBe("green"); return; }
    await new Promise(res => setTimeout(res, 100));
  }
  throw new Error("the suite never ended");
}
/** Queues the cards in order on their Good (their PRs' checks pending, so no round takes one before the last is in);
 *  then the checks pass and the suite is armed. */
async function queue(...cs: Card[]) {
  scanAll("pending");
  for (const c of cs) { const r = run("merge", [c.branch, c.look]); expect(r.code, `${r.out}\n${r.err}`).toBe(0); }
  await runnerDone();
  expect(held().map((h: { branch: string }) => h.branch)).toEqual(cs.map(c => c.branch));
  scanAll("pass");
  arm();
  // the queue's log from here: the rounds that found the cards' checks still running say nothing these tests look at
  fs.rmSync(state + "/landing-rounds.jsonl", { force: true });
}
/** Each card the test queued: landed (on main, off the queue), sent back (rung to the PM by name) or waiting on
 *  something named (its `waiting`, a card's code with it). Returns what each one is. */
function accounted(...cs: Card[]) {
  return Object.fromEntries(cs.map(c => {
    const h = entry(c.branch);
    if (!h) { expect(onMain(c.branch), `${c.code} left the queue without landing`).toBe(true); return [c.code, "landed"]; }
    if (h.back) { expect(bell().some(b => b.text.includes(`${c.code} (${c.look}) didn't land`)), `${c.code} sent back with no ring`).toBe(true); return [c.code, "back"]; }
    expect(h.waiting?.on, `${c.code} waits on nothing named`).toMatch(/^(card|main|laptop|checks|reviewer|member)$/);
    if (h.waiting.on === "card") expect(h.waiting.card).toMatch(/^T\d+/);
    return [c.code, h.waiting.on === "card" ? `waits on ${h.waiting.card}` : `waits on ${h.waiting.on}`];
  }));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t532-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  cards.length = 0;
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  put(dir + "/suite.mjs", `import fs from "node:fs";
const D = ${JSON.stringify("DIR")}.replace("DIR", ${JSON.stringify(dir)});
const files = process.argv.slice(2).length ? process.argv.slice(2) : ["test/x.test.ts", "test/y.test.ts"];
const armed = fs.existsSync(D + "/armed"), failed = [];
for (const f of files) {
  const n = f.replace(/^test\\//, "").replace(/\\.test\\.ts$/, "");
  let bad = armed && fs.existsSync("breaks-" + n);
  const fl = D + "/flaky-" + n;
  if (armed && !bad && fs.existsSync(fl) && Number(fs.readFileSync(fl, "utf8")) > 0) { fs.writeFileSync(fl, String(Number(fs.readFileSync(fl, "utf8")) - 1)); bad = true; }
  console.log(bad ? " FAIL  " + f + " > it" : " ✓ " + f + " (1 test)");
  if (bad) failed.push(f);
}
if (failed.length) { console.log(" Test Files  " + failed.length + " failed | " + (files.length - failed.length) + " passed"); process.exit(1); }
`);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  config();
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", {});
});
afterEach(async () => { await runnerDone(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }, 70_000);

describe("confirmed landing flakes (T724)", () => {
  const reason = "x passed on the branch and the docs change cannot reach it";
  const retry = (id: string, why = reason) => run("suite", ["requeue", id, "--flake", why], { RINGMASTER_PM: "1" });

  it("lands a one-card flake on the rerun", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "notes.txt": "docs" });
    await queue(a);
    put(dir + "/flaky-x", "1");
    landNow();
    expect(rounds()[0]).toMatchObject({ outcome: "landed after a flake", flake: ["test/x.test.ts"],
      runs: [{ step: "whole suite" }, { step: "rerun" }] });
    expect(accounted(a)).toEqual({ T50: "landed" });
  });

  it("retries the same approved head after a failed rerun", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "notes.txt": "docs" });
    await queue(a);
    expect(retry(a.code)).toMatchObject({ code: 1, err: expect.stringContaining("isn't sent back") });
    put(dir + "/flaky-x", "2");
    landNow();
    const before = entry(a.branch);
    expect(before.back.head).toBe(head(a.branch));
    const saved = fs.readFileSync(state + "/held-merges.json", "utf8");
    expect(run("suite", ["requeue", a.code, "--flake", reason])).toMatchObject({
      code: 2, err: expect.stringContaining("Only the PM"),
    });
    expect(fs.readFileSync(state + "/held-merges.json", "utf8")).toBe(saved);
    expect(retry(a.code, " ").code).toBe(2);
    expect(retry(a.code).code).toBe(0);
    expect(entry(a.branch).back).toBeUndefined();
    expect(entry(a.branch)).toMatchObject({ at: before.at, answers: before.answers, args: before.args, id: a.look });
    expect(log().filter(l => l.kind === "requeue")).toMatchObject([{ code: a.code, branch: a.branch, head: before.back.head, why: reason }]);
    landNow();
    expect(rounds().map(l => l.outcome)).toEqual(["sent back", "landed"]);
    expect(head(a.branch)).toBe(before.back.head);
    expect(accounted(a)).toEqual({ T50: "landed" });
  });

  it("leaves conflicts and moved heads sent back", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "app.txt": "branch" });
    const b = await card("T51", { "breaks-x": "" });
    commit("app.txt", "main", "main moves");
    await queue(a, b);
    landNow();
    const before = held();
    expect(retry(a.look)).toMatchObject({ code: 1, err: expect.stringContaining("conflict") });
    at(repo, "checkout", "-q", b.branch);
    remove("breaks-x", "fix");
    at(repo, "checkout", "-q", "main");
    expect(retry(b.code)).toMatchObject({ code: 1, err: expect.stringContaining("head moved") });
    expect(held()).toEqual(before);
    expect(log().some(l => l.kind === "requeue")).toBe(false);
  });
});

describe("two cards that conflict with each other, not with main (T532 step 1)", () => {
  it("the first lands; only then is the second sent back, with main holding the first", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "shared.txt": "a's\n" }), b = await card("T51", { "shared.txt": "b's\n" });
    await queue(a, b);
    const r = landNow();
    expect(r.out).toContain("T51 (L-T51) conflicts with T50 in shared.txt, not with main: it stays queued behind T50");
    expect(onMain(a.branch)).toBe(true);
    // sent back by the round after T50 landed: main holds T50, so merging main in is the fix
    expect(entry(b.branch).back.why).toMatch(/^it conflicts with main in shared\.txt: merge main into it/);
    expect(waitsOf(b.branch)).toEqual(["laptop", "card T50", "laptop", "member"]);
    expect(rounds().map(l => [l.outcome, l.deferred ?? []])).toEqual([["landed", [{ code: "T51", behind: "T50", files: ["shared.txt"] }]], ["sent back", []]]);
    expect(accounted(a, b)).toEqual({ T50: "landed", T51: "back" });
  });

  it("the first fails and is sent back; the second, untouched, lands on the next round", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "shared.txt": "a's\n", "breaks-x": "" }), b = await card("T51", { "shared.txt": "b's\n" });
    await queue(a, b);
    const bHead = head(b.branch);
    landNow();
    expect(entry(a.branch).back.why).toBe("1 test file failed (test/x.test.ts) with it on main; main alone passes");
    expect(onMain(b.branch)).toBe(true);
    expect(head(b.branch)).toBe(bHead);
    expect(rounds().map(l => l.outcome)).toEqual(["sent back", "landed"]);
    // T50 alone: its batch was one card, so main ran the failed file alone first, and passed
    expect(rounds()[0].runs.map((x: { step: string }) => x.step)).toEqual(["whole suite", "rerun", "main alone"]);
    expect(accounted(a, b)).toEqual({ T50: "back", T51: "landed" });
  });
});

describe("two cards that are each fine and together change a Knowledge rule's words (T886)", () => {
  it("neither lands, the PM is rung with the rule, and the first lands once the second is out", { timeout: 180_000 }, async () => {
    const rel = ".ringmaster/knowledge/documents/lamps.md";
    const doc = (l3: string, first = "", last = "and dries.") => `# Lamps\n\nAbout lamps.\n\n## Rules\n\n### Light\n\n${first}A wick\nis cut\n${l3}\nand trimmed\n${last}\n\n- **lamp-first** · A lamp lights first. From: D12.\n\n## Open\n\nNone\n\n## Sources\n\n- docs/lamps.md: current.\n`;
    // the document is in the project's repo; the rest of the data folder isn't
    commit(".gitignore", ".ringmaster/*\n!.ringmaster/knowledge/\n", "The documents are kept here");
    commit(rel, doc("at dusk"), "A document");
    at(repo, "push", "-q", "dev", "main");
    const a = await card("T50", { [rel]: doc("at dusk", "- **wick-first** · ", "and dries. From: D12.") });
    const b = await card("T51", { [rel]: doc("at dawn") });
    await queue(a, b);
    const before = head("main");
    landNow();
    expect(head("main")).toBe(before);
    expect(rounds().at(-1)).toMatchObject({ outcome: "tested green but not landed", why: expect.stringContaining("feature/t51-x, merged after the others in its batch: the rule wick-first in lamps would read") });
    expect(bell().filter(x => x.text.includes("the rule wick-first in lamps would read"))).toHaveLength(1);
    put(state + "/held-merges.json", held().filter((h: { branch: string }) => h.branch !== b.branch));
    landNow();
    expect(accounted(a)).toEqual({ T50: "landed" });
    const r = run("merge", [b.branch, b.look]);
    expect(r.err).toContain('guard: feature/t51-x: the rule wick-first in lamps would read "A wick is cut at dawn and trimmed and dries."');
  });

  it("a batch git can't check is a stop that names the card, and nothing lands (T891)", { timeout: 180_000 }, async () => {
    const a = await card("T50", { "a.txt": "a" }), b = await card("T51", { "b.txt": "b" });
    await queue(a, b);
    const before = head("main"), real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    // git fails on what the batch's check alone asks: the tree a merge goes onto (<merge>^1), for the second card
    put(dir + "/bin/git", `#!/bin/sh\ncase "$*" in *ls-tree*"^1 "*) for x; do case "$x" in *"^1") on="$x";; esac; done; [ -e "${dir}/one" ] || echo "$on" > "${dir}/one"; if [ "$(cat "${dir}/one")" != "$on" ]; then echo "fatal: unable to read tree" >&2; exit 128; fi;; esac\nexec ${real} "$@"\n`);
    fs.chmodSync(dir + "/bin/git", 0o755);
    const r = run("suite", ["_land"], { PATH: `${dir}/bin:${process.env.PATH}` });
    expect(r.code, r.err).toBe(0);
    expect(head("main")).toBe(before);
    expect(rounds().at(-1)).toMatchObject({ outcome: "tested green but not landed", why: expect.stringContaining("feature/t51-x, merged after the others in its batch: the rules it changes couldn't be checked (fatal: unable to read tree)") });
    expect(rounds().at(-1).why).not.toContain("    at ");
    fs.rmSync(dir + "/bin/git");
    landNow();
    expect(accounted(a, b)).toEqual({ T50: "landed", T51: "landed" });
  });
});

describe("a conflict fix keeps its go (T720)", () => {
  const scan = (c: Card, bucket: string) => {
    const n = read(state + "/prs.json")[c.branch].number;
    put(dir + "/checks/" + n + ".json", [{ name: "Private-data scan", bucket, link: "https://x/scan" }]);
  };

  async function conflict(stacked: boolean, again = false) {
    const a = await card("T465", { "app.txt": "branch" });
    const stack = stacked ? [await card("T466", { "top.txt": "top" }, a.branch)] : [];
    const other = await card("T481", { "other.txt": "other" });
    commit("app.txt", "main", "main changes app");
    await queue(a, ...stack, other);
    scan(other, "pending");
    landNow();
    expect(entry(a.branch).back.why).toContain("conflicts with main in app.txt");
    at(repo, "checkout", "-q", a.branch);
    expect(spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "main"]).status).toBe(1);
    put(repo + "/app.txt", "resolved");
    at(repo, "add", "app.txt");
    at(repo, "commit", "-qm", "T465 merge main in");
    if (again) commit("other.txt", "fix", "T465 another change");
    at(repo, "checkout", "-q", "main");
    return { a, stack, other };
  }

  it("review and PR at A, main merged into B: rings once and holds the stack through review and PR refresh", { timeout: 180_000 }, async () => {
    const { a, stack } = await conflict(true);
    const old = entry(a.branch);
    expect(read(state + "/reviewed.json")[a.branch].head).toBe(old.back.head);
    expect(read(state + "/prs.json")[a.branch].head).toBe(old.back.head);
    landNow();
    expect(entry(a.branch)).toMatchObject({ q: old.q, waiting: { on: "reviewer" } });
    expect(entry(stack[0].branch).waiting.card).toBe(a.code);
    expect(run("reviewed", [a.branch, head(a.branch)], { RINGMASTER_PM: "1" }).code).toBe(0);
    expect(run("suite", ["status"]).out.split("\n")[0]).not.toContain("sent back");
    landNow();
    landNow();
    expect(entry(a.branch).q).toBe(old.q);
    expect(entry(stack[0].branch).waiting.card).toBe(a.code);
    const rings = bell().filter(b => b.text.includes(head(a.branch).slice(0, 10)));
    expect(rings).toHaveLength(1);
    expect(rings[0].text).toContain("ringmaster reviewed " + a.branch);
    expect(rings[0].text).toContain("ringmaster pr open " + a.branch);
  });

  for (const scenario of ["alone", "stacked", "review during run", "conflicts again"]) {
    it("rechecks the fix when checks pass during T481, " + scenario, { timeout: 180_000 }, async () => {
      const { a, stack, other } = await conflict(scenario === "stacked", scenario === "conflicts again");
      if (scenario !== "review during run") reviewed(a.branch);
      scan(a, "pending");
      await opened(a.branch);
      await runnerDone();
      landNow();
      if (scenario === "review during run") {
        expect(entry(a.branch).waiting.on).toBe("reviewer");
        const reviews = state + "/reviewed.json";
        const updated = { ...read(reviews), [a.branch]: { head: head(a.branch) } };
        fs.appendFileSync(dir + "/suite.mjs", `\nfs.writeFileSync(${JSON.stringify(reviews)}, ${JSON.stringify(JSON.stringify(updated))});\n`);
      } else {
        expect(entry(a.branch).waiting.on).toBe("checks");
        expect(entry(a.branch).back).toBeUndefined();
        expect(run("suite", ["status"]).out.split("\n")[0]).toContain("checks");
      }
      scan(other, "pass");
      // Only T481 can start. Its suite finishes the pending scan before the runner takes its next look.
      fs.appendFileSync(dir + "/suite.mjs", '\nfs.copyFileSync(D + "/checks/8.json", D + "/checks/1.json");\n');
      const start = rounds().length;
      landNow();
      const batch = rounds().slice(start).map(r => r.cards.map((c: Card) => c.code));
      expect(batch[0]).toEqual([other.code]);
      if (scenario === "conflicts again") {
        expect(entry(a.branch).back.head).toBe(head(a.branch));
        landNow();
        expect(bell().filter(b => b.text.includes("conflicts with main in other.txt"))).toHaveLength(1);
      } else {
        expect(batch[1]).toEqual([a, ...stack].map(c => c.code));
        expect(held()).toEqual([]);
        for (const c of [a, ...stack]) expect(onMain(c.branch)).toBe(true);
      }
    });
  }
});

describe("a card stacked on another (T532 step 2)", () => {
  it("its base fails: only the base goes back; the stacked card waits through it, and both land after the fix", { timeout: 180_000 }, async () => {
    const a = await card("T50", { "base.txt": "base\n", "breaks-x": "" });
    const s = await card("T51", { "top.txt": "top\n" }, a.branch);
    await queue(a, s);
    landNow();
    // both fail alone (T51 holds T50's commits); main alone passes: T50 is the culprit, T51 waits behind it
    expect(entry(a.branch).back.why).toBe("1 test file failed (test/x.test.ts) with it on main; main alone passes");
    expect(entry(s.branch).back).toBeUndefined();
    expect(entry(s.branch).waiting).toMatchObject({ on: "card", card: "T50" });
    // the next round: merge's guard holds T51 (its base sent back): still queued, not dropped, no ring for it
    landNow();
    expect(entry(s.branch).waiting).toMatchObject({ on: "card", card: "T50" });
    expect(bell().filter(b => b.text.includes("T51"))).toEqual([]);
    expect(accounted(a, s)).toEqual({ T50: "back", T51: "waits on T50" });
    // the fix: built on the approved head, reviewed, its PR's check green: both land on their Goods
    at(repo, "checkout", "-q", a.branch);
    remove("breaks-x", "T50 review 1: the fix");
    at(repo, "checkout", "-q", "main");
    fs.rmSync(dir + "/armed");
    await opened(a.branch);
    arm();
    reviewed(a.branch);
    landNow();
    expect(onMain(a.branch)).toBe(true);
    expect(onMain(s.branch)).toBe(true);
    expect(accounted(a, s)).toEqual({ T50: "landed", T51: "landed" });
    expect(waitsOf(s.branch)).toEqual(["laptop", "card T50", "laptop", "landed"]);
  });

  it("its base conflicts with main: only the base goes back; the stacked card waits on it (not blamed), and both land after the fix", { timeout: 180_000 }, async () => {
    const a = await card("T50", { "app.txt": "a's\n" });
    const s = await card("T51", { "top.txt": "top\n" }, a.branch);
    // main moves under T50 after its PR passed: T50 conflicts with main, and T51 through T50's commits
    commit("app.txt", "main's\n", "main changes app.txt");
    await queue(a, s);
    const sHead = head(s.branch);
    const r = landNow();
    expect(entry(a.branch).back.why).toMatch(/^it conflicts with main in app\.txt: merge main into it/);
    expect(r.out).toContain("T51 (L-T51) holds T50 (L-T50)'s commits and conflicts through them: it waits for that card");
    expect(entry(s.branch).back).toBeUndefined();
    expect(entry(s.branch).waiting).toMatchObject({ on: "card", card: "T50" });
    // the next round: merge's guard holds T51 (its base sent back): still queued, no ring for it
    landNow();
    expect(entry(s.branch).waiting).toMatchObject({ on: "card", card: "T50" });
    expect(bell().filter(b => b.text.includes("T51"))).toEqual([]);
    expect(accounted(a, s)).toEqual({ T50: "back", T51: "waits on T50" });
    // T50's fix merges main in (the conflict resolved there, once); T51 is untouched and lands behind it
    at(repo, "checkout", "-q", a.branch);
    spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "main"]);
    put(path.join(repo, "app.txt"), "a's on main's\n");
    at(repo, "add", "app.txt");
    at(repo, "commit", "-qm", "T50 review 1: merge main in");
    at(repo, "checkout", "-q", "main");
    fs.rmSync(dir + "/armed");
    await opened(a.branch);
    arm();
    reviewed(a.branch);
    landNow();
    expect(head(s.branch)).toBe(sHead);
    expect(accounted(a, s)).toEqual({ T50: "landed", T51: "landed" });
  });

  it("a base's failure in a three-card batch sends back only the base; the other lands next", { timeout: 180_000 }, async () => {
    const a = await card("T50", { "base.txt": "base\n", "breaks-x": "" });
    const s = await card("T51", { "top.txt": "top\n" }, a.branch);
    const c = await card("T52", { "other.txt": "other\n" });
    await queue(a, s, c);
    landNow();
    const [first] = rounds();
    expect(first).toMatchObject({ outcome: "sent back", culprits: ["T50"] });
    expect(first.runs.map((x: { step: string }) => x.step)).toEqual(["whole suite", "rerun", "T50 alone", "T51 alone", "T52 alone"]);
    expect(bell().filter(b => /didn't land/.test(b.text)).map(b => b.id)).toEqual(["L-T50"]);
    expect(accounted(a, s, c)).toEqual({ T50: "back", T51: "waits on T50", T52: "landed" });
  });
});

describe("a broken main pauses the queue (T532 steps 3 and 4)", () => {
  const paused = () => {
    expect(landing().mainRed).toMatchObject({ files: ["test/x.test.ts"], fp: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(incidents().filter(e => e.type === "main-red")).toHaveLength(1);
    expect(bell().filter(b => /^Main fails test\/x\.test\.ts on its own/.test(b.text))).toHaveLength(1);
  };
  for (const n of [1, 3]) {
    it(`${n === 1 ? "one card" : "three cards"}: none sent back, one incident, one ring; paused through a board commit, on again once main's code changes`, { timeout: 180_000 }, async () => {
      const cs: Card[] = [];
      for (let i = 0; i < n; i++) cs.push(await card(`T${50 + i}`, { [`c${i}.txt`]: `${i}\n` }));
      // main breaks after the cards' PRs passed (a --direct land, say)
      commit("breaks-x", "", "a direct land that breaks test x");
      await queue(...cs);
      landNow();
      expect(held().map((h: { back?: object }) => h.back)).toEqual(cs.map(() => undefined));
      paused();
      const [first] = rounds();
      expect(first.outcome).toBe("main red");
      expect(first.runs.map((x: { step: string }) => x.step)).toEqual(["whole suite", "rerun", ...(n > 1 ? cs.map(c => `${c.code} alone`) : []), "main alone", "main alone again"]);
      expect(Object.values(accounted(...cs))).toEqual(cs.map(() => "waits on main"));
      // the next check-in: no round, nothing rung again; only main's failed file reruns once (option b), still red, so
      // the pause and its fingerprint stay (a red rerun isn't logged: the "paused" line once)
      const runs = () => rounds().flatMap(l => l.runs ?? []).length;
      const reruns = () => (fs.existsSync(state + "/heavy-times.jsonl") ? fs.readFileSync(state + "/heavy-times.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []).filter(t => t.label === "landing main paused");
      const before = runs(), fp = landing().mainRed.fp;
      landNow();
      expect(runs()).toBe(before);
      expect(reruns()).toHaveLength(1);
      expect(reruns()[0].cmd).toContain("test/x.test.ts");
      expect(landing().mainRed.fp).toBe(fp);
      paused();
      // a board-only commit on main: still paused
      commit("docs/notes.md", "notes\n", "board: notes");
      const r = run("suite", ["status"]);
      expect(r.out).toContain(`Landing paused: main fails test/x.test.ts · ${n} card${n === 1 ? " waits" : "s wait"}`);
      landNow();
      expect(runs()).toBe(before);
      // the board commit leaves the fingerprint: the check-in reruns the file again, red again
      expect(reruns()).toHaveLength(2);
      expect(rounds().filter(l => l.outcome === "paused")).toHaveLength(1);
      paused();
      // main's code fixed (the designer's --direct): the pause drops and the queue lands by itself
      remove("breaks-x", "the fix, landed direct");
      landNow();
      expect(landing().mainRed).toBeUndefined();
      expect(Object.values(accounted(...cs))).toEqual(cs.map(() => "landed"));
    });
  }

  it("a flake on main's own check doesn't pause: the card is sent back", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "breaks-x": "" });
    await queue(a);
    put(dir + "/flaky-x", "1");
    landNow();
    expect(landing().mainRed).toBeUndefined();
    expect(rounds()[0].runs.map((x: { step: string }) => x.step)).toEqual(["whole suite", "rerun", "main alone", "main alone again"]);
    expect(accounted(a)).toEqual({ T50: "back" });
    expect(incidents().filter(e => e.type === "main-red")).toEqual([]);
  });

  it("a red on main that heals by itself (a clock-bound test) clears on a check-in's rerun of the files, no --direct", { timeout: 120_000 }, async () => {
    const a = await card("T50", { "a.txt": "a\n" });
    await queue(a);
    // test x fails on any tree for five runs: the round's four (whole suite, rerun, main alone twice), then one check-in's
    put(dir + "/flaky-x", "5");
    landNow();
    expect(rounds()[0].outcome).toBe("main red");
    paused();
    // the next check-in reruns main's failed file once: still red, still paused, the same fingerprint kept
    const fp = landing().mainRed.fp;
    landNow();
    expect(fs.readFileSync(dir + "/flaky-x", "utf8")).toBe("0");
    expect(landing().mainRed?.fp).toBe(fp);
    expect(accounted(a)).toEqual({ T50: "waits on main" });
    // the one after: main passes it now, so the pause clears (logged with the files) and the round lands the card
    landNow();
    expect(landing().mainRed).toBeUndefined();
    const cleared = rounds().find(l => l.outcome === "main red cleared on rerun");
    expect(cleared?.why).toMatch(/^main passes test\/x\.test\.ts on its own now/);
    expect(cleared?.runs).toEqual([expect.objectContaining({ step: "main paused", verdict: "green" })]);
    expect(accounted(a)).toEqual({ T50: "landed" });
    expect(bell().filter(b => /didn't land/.test(b.text))).toEqual([]);
  });
});

describe("the runner's exit (T532 step 6)", () => {
  it("a card queued after the runner's last round read the queue is run by that runner, not left for the check-in", { timeout: 120_000 }, async () => {
    process.env.RINGMASTER_PROJECT = repo;
    process.env.RINGMASTER_STATE = state;
    process.env.RINGMASTER_CONFIG = dir + "/machine.json";
    const a = await card("T50", { "a.txt": "a\n" }), b = await card("T51", { "b.txt": "b\n" });
    const S = await import("../core/suite.mjs");
    // T50 waits on its checks; as the round checks it, T51's go queues it (after the round read the queue)
    S.holdMerge({ branch: a.branch, id: a.look, args: [a.branch, a.look], codes: ["T50"] });
    const checked: string[] = [];
    let go = true;
    const checkOf = (h: { branch: string }) => {
      checked.push(h.branch);
      if (h.branch === a.branch) {
        if (go) { go = false; S.holdMerge({ branch: b.branch, id: b.look, args: [b.branch, b.look], codes: ["T51"] }); }
        return { pending: true, why: "guard: checks still to pass" };
      }
      return { ok: true, sha: head(h.branch), msg: `Merge ${h.branch}` };
    };
    const landed: string[] = [];
    await S.land(() => {}, { checkOf, run: () => ({ state: "green", code: 0, text: "" }), ff: (batch: { branch: string; codes: string[] }[]) => { for (const x of batch) S.dropHeld(x.branch); landed.push(...batch.flatMap(x => x.codes)); return { ok: true, landed: batch.flatMap(x => x.codes) }; } });
    // the round that read [T50] ends with nothing ready; its last look finds T51 and runs another round, which lands it;
    // the one after finds only T50, still waiting, and nothing new: the runner ends
    expect(checked).toEqual([a.branch, a.branch, b.branch, a.branch]);
    expect(landed).toEqual(["T51"]);
    expect(fs.existsSync(state + "/landing.lock")).toBe(false);
    // nothing new queued: the runner ends after one look
    checked.length = 0;
    await S.land(() => {}, { checkOf: (h: { branch: string }) => { checked.push(h.branch); return { pending: true, why: "guard: checks still to pass" }; } });
    expect(checked).toEqual([a.branch]);
    expect(S.unseen()).toBe(false);
  });
});
