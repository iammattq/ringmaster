// T882, the laptop's side: a member's scratch folder and the loose files it made in /tmp go at done, at close or at a
// later sweep, never while its card runs, an item points there or a process uses them (core/scratch.mjs). Sessions are
// faked through SESSIONS_PROBE, and every path points into a scratch folder.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { linuxBackend } from "../core/proc.mjs";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, state: string, team: string, tmp: string, scratch: string;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const json = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", stdio: "pipe" }).trim();
const env = (extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: tmp,
    RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/projects", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: dir + "/systemctl", ...extra };
};
const cli = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/sessions.mjs", ...args], { env: env(extra), encoding: "utf8" });
/** An export of core/scratch.mjs, called with JSON arguments. */
const call = (fn: string, ...a: unknown[]) => {
  const r = spawnSync("node", ["--input-type=module", "-e", `const s = await import(${JSON.stringify(CORE + "/scratch.mjs")}); const r = s.${fn}(...${JSON.stringify(a)}); console.log(JSON.stringify(r instanceof Set ? [...r] : r ?? null));`], { env: env(), encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
};
const sweep = () => { const r = cli(["sweep"]); expect(r.status, r.stderr).toBe(0); };
const taken = (...t: object[]) => put(repo + "/docs/taken.json", t);
const done = (name: string) => { fs.mkdirSync(repo + "/docs/inbox", { recursive: true }); fs.appendFileSync(`${repo}/docs/inbox/${name}.jsonl`, JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "done" }) + "\n"); };
const events = (e: string) => { try { return fs.readFileSync(state + "/agents.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.event === e); } catch { return []; } };
const CLOSED = { id: "T9", at: "2026-01-01T00:00:00Z", closed: "2026-01-02T00:00:00Z" }, RUNNING = { id: "T9", at: "2026-01-01T00:00:00Z" };

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "t882-laptop-")));
  repo = dir + "/proj"; team = dir + "/proj-team"; state = dir + "/state"; tmp = dir + "/tmp"; scratch = tmp + "/ringmaster/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs" });
  put(repo + "/docs/taken.json", []);
  put(repo + "/docs/team-status.json", { updated: "x", people: [], done: [] });
  put(dir + "/systemctl", "#!/bin/sh\necho inactive\n"); fs.chmodSync(dir + "/systemctl", 0o755);
  git(dir, "init", "-q", "-b", "main", repo); git(repo, "commit", "-q", "--allow-empty", "-m", "x");
  git(repo, "worktree", "add", "-q", "-b", "feature/t9-thing", team + "/eng1");
  // a slot opened an hour ago, free now
  put(state + "/sessions.json", { members: [{ name: "eng1", unit: "u1", tree: team + "/eng1", branch: "feature/t9-thing", task: "docs/tasks/T9-x.md", started: Date.now() - 3600_000, slot: true }] });
  put(dir + "/probe.json", { eng1: { unit: true, claude: null } });
  put(scratch + "/eng1/shot.png", "x".repeat(5000));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a member's scratch folder", () => {
  it("stays while its card is running or in Review, and goes at the first sweep after it is merged or closed", () => {
    taken(RUNNING); done("eng1");
    sweep();
    expect(fs.existsSync(scratch + "/eng1/shot.png")).toBe(true);
    expect(call("scratchKept", "eng1")).toBe("T9 isn't merged or closed");
    taken(CLOSED);
    sweep();
    expect(fs.existsSync(scratch + "/eng1")).toBe(false);
    expect(events("scratch-gone")).toMatchObject([{ name: "eng1", path: scratch + "/eng1" }]);
    // merged on main counts the same, with nothing written on the card
    taken(RUNNING); put(scratch + "/eng1/shot.png", "x");
    git(team + "/eng1", "commit", "-q", "--allow-empty", "-m", "work");
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge t9-thing: a thing (T9)", "feature/t9-thing");
    sweep();
    expect(fs.existsSync(scratch + "/eng1")).toBe(false);
  });

  it("a filling /tmp takes old scratch, but not that of a card in Review or one an open look points into", () => {
    const full = () => { execFileSync("find", [scratch, "-exec", "touch", "-d", "2 days ago", "{}", "+"]); return JSON.parse(cli(["sweep"], { RINGMASTER_TMP_USAGE: "90,100" }).stdout).tmp.gone.map((g: { path: string }) => g.path); };
    put(scratch + "/other/a.png", "x"); put(scratch + "/looked/a.png", "x");
    put(repo + "/docs/decisions.json", { decide: [], run: [], look: [{ id: "L1", title: "a study", what: `file://${scratch}/looked/a.png` }] });
    taken(RUNNING); done("eng1");
    expect(full()).toEqual([scratch + "/other"]);
    expect(fs.existsSync(scratch + "/eng1/shot.png") && fs.existsSync(scratch + "/looked/a.png")).toBe(true);
  });

  it("goes at the member's close when the card is finished, stays when it isn't", () => {
    taken(RUNNING);
    expect(cli(["close", "eng1"]).status).toBe(0);
    expect(fs.existsSync(scratch + "/eng1")).toBe(true);
    taken(CLOSED);
    expect(cli(["close", "eng1"]).stdout).toContain(`removed ${scratch}/eng1`);
    expect(fs.existsSync(scratch + "/eng1")).toBe(false);
  });

  it("a close with no card on record: an earlier task's done frees nothing, this one's does", () => {
    git(team + "/eng1", "checkout", "-q", "-b", "chore");
    put(state + "/sessions.json", { members: [{ name: "eng1", unit: "u1", tree: team + "/eng1", branch: "chore", task: "-", started: Date.now() - 3600_000 }] });
    const reg = fs.readFileSync(state + "/sessions.json", "utf8");
    put(repo + "/docs/inbox/eng1.jsonl", JSON.stringify({ at: new Date(Date.now() - 7200_000).toISOString(), kind: "done", text: "done" }) + "\n");
    expect(cli(["close", "eng1"]).status).toBe(0); // off the registry now
    sweep();
    expect(fs.existsSync(scratch + "/eng1/shot.png")).toBe(true);
    put(state + "/sessions.json", reg); done("eng1");
    expect(cli(["close", "eng1"]).stdout).toContain(`removed ${scratch}/eng1`);
  });

  it("at done: a task with no card goes at once, though its agent is still up; a card's own done keeps it for Review", () => {
    git(team + "/eng1", "checkout", "-q", "-b", "chore");
    expect(call("dropScratch", "eng1", { atDone: true })).toEqual({ kept: "no card and no done on record" });
    // an earlier session's done says nothing of this one's task
    put(repo + "/docs/inbox/eng1.jsonl", JSON.stringify({ at: new Date(Date.now() - 7200_000).toISOString(), kind: "done", text: "done" }) + "\n");
    expect(call("dropScratch", "eng1", { atDone: true })).toEqual({ kept: "no card and no done on record" });
    done("eng1");
    put(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: linuxBackend().info(process.pid)!.start, cwd: team + "/eng1", status: "busy" });
    expect(call("dropScratch", "eng1")).toEqual({ kept: "its agent is running" });
    expect(call("dropScratch", "eng1", { atDone: true })).toMatchObject({ gone: scratch + "/eng1" });
    git(team + "/eng1", "checkout", "-q", "feature/t9-thing");
    put(scratch + "/eng1/a", "x"); taken(RUNNING);
    expect(call("dropScratch", "eng1", { atDone: true })).toEqual({ kept: "T9 isn't merged or closed" });
  });

  it("stays while an open item points into it or asks about its card, a process uses it, or its next task is starting", async () => {
    taken(CLOSED);
    const kept = () => call("dropScratch", "eng1", { dry: true }).kept ?? "";
    put(repo + "/docs/decisions.json", { decide: [], look: [{ id: "L1", title: "a study", what: `${scratch}/eng1/shot.png` }], run: [] });
    expect(kept()).toBe("an open item on the board points into it");
    put(repo + "/docs/decisions.json", { decide: [], look: [{ id: "L2", title: "T9: how it looks", branch: "feature/t9-thing" }], run: [] });
    expect(kept()).toContain("L2 (a look) is open on the queue");
    put(repo + "/docs/decisions.json", { decide: [], look: [], run: [] });
    expect(kept()).toBe("");
    const using = async (cmd: string[], cwd = dir) => {
      const c = spawn(cmd[0], cmd.slice(1), { cwd, stdio: "ignore" });
      try { await new Promise((r) => setTimeout(r, 150)); return kept().replace(/\d+/, "N"); } finally { c.kill(); }
    };
    expect(await using(["sleep", "30"], scratch + "/eng1")).toBe("process N is in it");
    expect(await using(["tail", "-f", scratch + "/eng1/shot.png"])).toBe("a process has a file of it open");
    expect(await using(["bash", "-c", `sleep 30; : ${scratch}/eng1/later`])).toBe("process N names it");
    // another member's folder that starts the same isn't this one
    expect(await using(["bash", "-c", `sleep 30; : ${scratch}/eng10/later`])).toBe("");
    const reg = json(state + "/sessions.json"); reg.members[0].started = Date.now(); put(state + "/sessions.json", reg);
    expect(kept()).toBe("its task is starting");
  }, 20_000);

  it("stays when the cards can't be read, or a card of its isn't on record as finished", () => {
    done("eng1");
    expect(call("scratchKept", "eng1")).toBe("T9 isn't merged or closed"); // on no list at all
    put(repo + "/docs/taken.json", "not json");
    expect(call("scratchKept", "eng1")).toContain("taken.json can't be read");
    fs.rmSync(repo + "/docs/taken.json");
    expect(call("scratchKept", "eng1")).toContain("taken.json can't be read");
    taken(CLOSED); put(repo + "/docs/decisions.json", "{ half");
    expect(call("scratchKept", "eng1")).toContain("decisions.json can't be read");
    sweep();
    expect(fs.existsSync(scratch + "/eng1/shot.png")).toBe(true);
  });

  it("a link anywhere above it stops the removal, and a test with no stand-in for /tmp removes nothing", () => {
    taken(CLOSED);
    fs.renameSync(tmp + "/ringmaster", dir + "/elsewhere"); fs.symlinkSync(dir + "/elsewhere", tmp + "/ringmaster");
    expect(call("dropScratch", "eng1").kept).toContain("isn't a real folder of this user's");
    sweep();
    expect(fs.existsSync(dir + "/elsewhere/proj/eng1/shot.png")).toBe(true);
    // a project's name that would lead out of the folder
    fs.rmSync(tmp + "/ringmaster"); fs.renameSync(dir + "/elsewhere", tmp + "/ringmaster");
    put(repo + "/.ringmaster/config.json", { name: "../../away", dataDir: "docs" }); put(dir + "/away/eng1/a", "x");
    expect(call("dropScratch", "eng1").kept).toContain("isn't right in");
    // no stand-in, /tmp named outright, or by a link to it; the folder it asks about is made for this, under a name of its own
    const mine = path.basename(dir), real = `/tmp/ringmaster/${mine}`;
    put(repo + "/.ringmaster/config.json", { name: mine, dataDir: "docs" });
    fs.symlinkSync("/tmp", dir + "/also-tmp");
    try {
      put(real + "/eng1/a", "x");
      for (const RINGMASTER_TMP of ["", "/tmp", "/tmp/../tmp/", dir + "/also-tmp"]) {
        const r = spawnSync("node", ["--input-type=module", "-e", `const s = await import(${JSON.stringify(CORE + "/scratch.mjs")}); console.log(JSON.stringify([s.tidyScratch({ dry: true }), s.dropScratch("eng1", { dry: true })]));`], { env: env({ RINGMASTER_TMP }), encoding: "utf8" });
        expect([RINGMASTER_TMP, r.stdout.trim(), r.stderr]).toEqual([RINGMASTER_TMP, '[[],{"kept":"a test without a temp folder of its own"}]', ""]);
      }
    } finally { fs.rmSync(real, { recursive: true, force: true }); }
  });

  it("touches no folder that isn't a member's, and nothing where the machine's processes can't be seen", () => {
    taken(CLOSED); put(scratch + "/study/a", "x");
    expect(cli(["sweep"], { SESSIONS_SEES: "0" }).status).toBe(0);
    expect(fs.existsSync(scratch + "/eng1")).toBe(true);
    sweep();
    expect([fs.existsSync(scratch + "/study/a"), fs.existsSync(scratch + "/eng1")]).toEqual([true, false]);
  });
});

describe("loose files in /tmp", () => {
  /** The member's transcript: each call [command, start, end (null: none), how it went]. */
  const transcript = (calls: [string, number, number | null, ("background" | "failed")?][], branch = "feature/t9-thing") => put(`${dir}/projects/${(team + "/eng1").replace(/[^A-Za-z0-9]/g, "-")}/s1.jsonl`,
    calls.flatMap(([command, a, b, how], i) => [
      { type: "assistant", timestamp: new Date(a).toISOString(), gitBranch: branch, message: { content: [{ type: "tool_use", id: "t" + i, name: "Bash", input: { command, ...(how === "background" ? { run_in_background: true } : {}) } }] } },
      ...(b ? [{ type: "user", timestamp: new Date(b).toISOString(), gitBranch: branch, message: { content: [{ type: "tool_result", tool_use_id: "t" + i, content: "", ...(how === "failed" ? { is_error: true } : {}) }] } }] : []),
    ]).map((l) => JSON.stringify(l)).join("\n") + "\n");
  const names = () => (json(state + "/tmp-files.json") ?? []).map((f: { path: string }) => path.basename(f.path)).sort();

  it("are the member's when its command names the file and the file was made while that command ran", () => {
    const now = Date.now();
    for (const f of ["x.png", "read.txt", "theirs.log", "lines-123", "playwright-abc", "bg.log", "given.png", "failed.log", "going.log", "found.txt"]) put(`${tmp}/${f}`, "x");
    put(tmp + "/bench/out.json", "x");
    transcript([
      [`python3 shot.py > ${tmp}/x.png; ls ${tmp}/playwright-abc; node a.mjs --out ${tmp}/bench/out.json; node b.mjs ${tmp}/given.png; stat ${tmp}/bench`, now - 500, now + 500],
      [`cat ${tmp}/read.txt`, now - 60_000, now - 50_000], // named, but made later by something else
      [`node lines.mjs # writes ${tmp}/lines-$$`, now - 500, now + 500], // only the start of a name
      // it proves nothing in the background, when it failed, before it has an answer, or when it only reads
      [`serve > ${tmp}/bg.log`, now - 500, now + 500, "background"],
      [`false > ${tmp}/failed.log`, now - 500, now + 500, "failed"],
      [`slow > ${tmp}/going.log`, now - 500, null],
      [`grep -o ${tmp}/found.txt list`, now - 500, now + 500],
    ]);
    call("noteLoose", "eng1");
    // a folder, and a file the command names but doesn't write by itself, stay nobody's
    expect(names()).toEqual(["x.png"]);
    expect(json(state + "/tmp-files.json")[0]).toMatchObject({ name: "eng1", codes: ["T9"] });
    call("noteLoose", "eng1"); // a second time adds none
    expect(names().length).toBe(1);
  });

  it("go once the card is merged or closed; one in use, written to since or replaced stays", async () => {
    const now = Date.now(), all = ["a.png", "used.log", "later.txt", "other.txt"];
    for (const f of all) put(`${tmp}/${f}`, "x");
    transcript([[all.map((f) => `touch ${tmp}/${f}`).join("; "), now - 500, now + 500]]);
    taken(RUNNING);
    expect(cli(["close", "eng1"]).status).toBe(0);
    expect(names()).toEqual([...all].sort());
    sweep();
    expect(all.every((f) => fs.existsSync(`${tmp}/${f}`))).toBe(true);
    taken(CLOSED);
    await new Promise((r) => setTimeout(r, 50));
    fs.appendFileSync(tmp + "/later.txt", "more");
    put(tmp + "/new", "y"); fs.renameSync(tmp + "/new", tmp + "/other.txt");
    const c = spawn("tail", ["-f", tmp + "/used.log"], { stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 150));
      sweep();
      expect(all.filter((f) => fs.existsSync(`${tmp}/${f}`))).toEqual(["used.log", "later.txt", "other.txt"]);
      expect(names()).toEqual(["later.txt", "used.log"]);
      expect(events("tmp-file-gone")).toMatchObject([{ name: "eng1", path: tmp + "/a.png", why: "T9 is finished" }]);
    } finally { c.kill(); }
  }, 20_000);

  it("only a file the command writes, its name read whole", () => {
    const w = (c: string) => call("writtenIn", c).sort();
    expect(w(`a > ${tmp}/x.png; b >> "${tmp}/w.ts" | tee -a ${tmp}/t.log; c 2>${tmp}/e.log; curl -s -o ${tmp}/o.bin --out=${tmp}/q; touch ${tmp}/u ${tmp}/v; cp a/b ${tmp}/copy`)).toEqual(["copy", "e.log", "o.bin", "q", "t.log", "u", "v", "w.ts", "x.png"]);
    expect(w(`cat ${tmp}/x; grep -o ${tmp}/g list; ps -o ${tmp}/p; ls ${tmp}/y > /dev/null; cp ${tmp}/z here; rm ${tmp}/r; a > ${tmp}/d/e; b > ${tmp}/lines-$$; c > ${tmp}/v-\${n}; d > /other${tmp}/no; e > $HOME${tmp}/no2`)).toEqual([]);
  });
});
