// T887: the refusals and alarms the v0.58–v0.62 PM review found (D-rev062, card 1). One describe per step of the brief.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { captureLimit, namedPictures } from "../core/capture-limit.mjs";
import { fixInPlace, gatePipedToTail } from "../core/tool-guard.mjs";
import { runGuard } from "../core/agy-member.mjs";
import { areaFor } from "../core/merge.mjs";
import { codeOf } from "../core/answer.mjs";
import { stuckPrItems } from "../core/pr.mjs";
import { areaOf, inferArea, inferAreaOf } from "../core/fix-area.mjs";
import { isCard, memberOn } from "../core/back-branch.mjs";
import { CORE, PM, ROOT, data, dir, env, git, guard, read, repo, state, write } from "./helpers/harness";

const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const preTool = (command: string) => ({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd: repo });

describe("1: refusals are logged only from a real hook run", () => {
  const push = "pnpm exec vitest run";
  const run = (extra: Record<string, string>) => spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(preTool(push)), env: env({ RINGMASTER_SLOT: "eng2", RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
  it("a script that runs the guard, even with a hook's input, is still refused but logs nothing", () => {
    expect(run({ RINGMASTER_HOOK: "" }).stdout).toContain('"deny"');
    expect(events()).toEqual([]);
    expect(run({ RINGMASTER_HOOK: "1" }).stdout).toContain('"deny"');
    expect(events().map(e => e.kind)).toEqual(["refused"]);
  });
  it("every settings file's guard command sets the marker, and so does the agy and Codex hooks' run", () => {
    for (const who of ["pm", "team", "asker"]) {
      const commands = Object.values(read(`${ROOT}/core/settings/${who}-settings.json`).hooks).flat().flatMap((m: any) => m.hooks).map((h: any) => h.command).filter((c: string) => c.includes("tool-guard.mjs"));
      expect(commands.length, who).toBeGreaterThan(0);
      for (const c of commands) expect(c, who).toMatch(/^RINGMASTER_HOOK=1 node /);
    }
    const e = env({ RINGMASTER_PM: "1", RINGMASTER_PC: "pc" }); delete e.RINGMASTER_HOOK;
    expect(runGuard(preTool(push), e)?.hookSpecificOutput?.permissionDecision).toBe("deny");
    expect(events().map(x => x.kind)).toEqual(["refused"]);
  });
});

const CHANGES = [
  `ringmaster next hold T1 "waiting"`, "ringmaster next take T1 eng2", "ringmaster next add '{}'", "ringmaster next unhold T1", "ringmaster next category T1 fix",
  "ringmaster reply eng2 --back --why 'x'", "ringmaster merge feature/x D1", "ringmaster team eng2 T1", "ringmaster say T1 'hi'", "ringmaster answer D1", "ringmaster withdraw D1 'x'",
  "ringmaster reviewed feature/x abc", "ringmaster pr open feature/x", "ringmaster security-review T1 --verdict abc clear 'x'", "ringmaster done 'x' T1", `ringmaster status '{"now":"x"}'`,
  "ringmaster ask '{}'", "ringmaster looks add '{}'", "ringmaster looks edit L1 --what 'x'", "node core/looks.mjs edit L1 --title 'x'", "ringmaster next --tier H take T1", "ringmaster land T1 --direct", "ringmaster review-ask T1 r.md", "ringmaster new-task T1 x", "ringmaster previews publish t1 out",
  "ringmaster suite pause 'x'", "ringmaster suite requeue T1 --flake 'x'", "ringmaster release plan v1 T1", "ringmaster release plan", "node core/card-chat.mjs say T1 'hi'", "node core/review-gate.mjs T1 r.md", "ringmaster release tagged v1", "ringmaster commit 'x' a.md", "ringmaster close eng2", "ringmaster sync", "ringmaster feedback bug 'x'", "ringmaster previews backfill --write", "ringmaster concept save p s", "ringmaster sessions sweep", "ringmaster stats backfill", "ringmaster team prune", "ringmaster release deployed v1", "ringmaster release deploy v1 --dry", "ringmaster looks --capture a.png add '{}'", "node core/reply.mjs eng2 'x'", "timeout 60 ringmaster pr open feature/x", "S=/tmp/s ringmaster say T1 'x'",
];
describe("2: a pipe never hides a state-changing command's refusal", () => {
  it("the refusal and the PM's playbook both say to run it bare", () => {
    expect(fixInPlace("ringmaster team sync | tail").deny).toMatch(/so ringmaster's own is hidden .* Run it bare\./);
    expect(fixInPlace("ringmaster merge f D1 | tail").deny).not.toContain("output is short");
    expect(fs.readFileSync(CORE + "/../playbook/PM.md", "utf8")).toContain("Run a ringmaster command that changes state bare, never piped into tail, head or grep.");
  });
  it.each(CHANGES)("%s into tail, head or grep is refused with the bare command", (c) => {
    for (const into of ["tail -3", "head -5", "grep -v note"]) {
      const f = fixInPlace(`${c} 2>&1 | ${into}`);
      expect(f.deny, into).toContain(`exit code is ${into.split(" ")[0]}'s`);
      expect(f.command).toBe(`${c} 2>&1`);
      expect(fixInPlace(f.command!)).toEqual({});
    }
    expect(gatePipedToTail(`x=$(${c} | tail -1)`)).toBe("tail");
  });
  it("sees the filter past a wrapper, and on the line after the |", () => {
    for (const into of ["| command tail", "| timeout 5 /usr/bin/head -2", "| tail>out.log", "| 2>/dev/null tail -2", "|\n  tail -3", "2>&1 |\n\n grep x"]) {
      const f = fixInPlace(`ringmaster next take T1 ${into}`);
      expect(f.deny, into).toContain("Don't pipe ringmaster next take into");
      expect(f.command, into).toBe(`ringmaster next take T1${into.startsWith("2") ? " 2>&1" : ""}`);
      expect(gatePipedToTail(`ringmaster next take T1 ${into}`), into).not.toBe("");
    }
    expect(fixInPlace("git log |\n  tail -3\nringmaster next take T1")).toEqual({});
  });
  it("leaves reads, help and other commands' pipes alone", () => {
    for (const c of ["ringmaster next", "ringmaster next list", "ringmaster next category", "ringmaster status", "ringmaster team", "ringmaster team pick", "ringmaster pr status", "ringmaster security-review --tally",
      "ringmaster previews", "ringmaster suite status", "ringmaster suite log --days 2", "ringmaster release status", "ringmaster release help", "ringmaster team prune --dry", "ringmaster sync --dry", "ringmaster previews backfill", "ringmaster sessions list", "ringmaster stats fast", "ringmaster stats backfill --dry", "ringmaster feedback", "node core/card-chat.mjs sheet T1", "ringmaster release publish v1 --dry", "ringmaster review-ask T1 r.md --dry-run",
      "ringmaster reviewed --help", "ringmaster looks check", "cat core/merge.mjs", "git log --grep 'ringmaster say x'", "echo 'ringmaster say T1 x'"]) expect(fixInPlace(`${c} | tail -3`), c).toEqual({});
  });
  it("a lone & ends the pipeline: what follows it isn't what the gate is piped into", () => {
    expect(gatePipedToTail("ringmaster say T1 x & git log | tail")).toBe("");
    expect(gatePipedToTail("ringmaster say T1 x |& tail")).toBe("tail");
    expect(gatePipedToTail("ringmaster say T1 x 2>&1 | tail")).toBe("tail");
  });
});

describe("3: a call is refused with the call to send, never rewritten", () => {
  // every gate-chain case: a pipe, a ; before, a command after, two gates, the background, a group, a script, a subshell
  const CASES = [
    `cd /x; ringmaster ask d`, `ringmaster ask d | tail -1`, `ringmaster ask d; ls`, `ringmaster withdraw D1 x && ringmaster merge f D2`, `ringmaster merge f D1 &`,
    `{ cd /x; ringmaster merge f D1; }`, `if true; then ringmaster ask d; fi`, `for i in 1 2; do ringmaster ask $i; done`, `bash -c "ringmaster ask x; ls"`, `(cd /x; ringmaster merge f D1) | tail -1`,
    `x=$(ringmaster ask d | tail -1)`, `ringmaster ask d & ringmaster withdraw D1 x | tail -1`, `cat > /tmp/d.json <<'EOF'\n{}\nEOF\nringmaster ask "$(cat /tmp/d.json)"`,
  ];
  it.each(CASES)("%s", (c) => {
    const f = fixInPlace(c);
    expect(f.deny).toMatch(/Send th(is call|ese \d calls) instead/);
    expect(f.calls!.length).toBeGreaterThan(0);
    for (const k of f.calls!) { expect(f.deny).toContain(k); expect(fixInPlace(k), k).toEqual({}); }
    const out = JSON.parse(execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify(preTool(c)), env: env(PM), encoding: "utf8" })).hookSpecificOutput;
    expect(out).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: expect.stringContaining(f.calls![0]) });
    expect(out.updatedInput).toBeUndefined();
    expect(events().map(e => e.rule)).toEqual(["gate-chain"]);
  });
  it("one it can't take apart exactly is still refused, with no made-up call", () => {
    const f = fixInPlace(`bash -c "ringmaster ask \\"$X\\" | tail"`);
    expect(f.deny).toMatch(/Run it bare/);
    expect(f.calls).toEqual([]);
  });
});

describe("4: everything wrong with an ask or a look is said in one refusal", () => {
  const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  const DECIDE = { id: "D-T1a", title: "Which colour for the header?", q: "Two colours fit: which one?", rec: "Blue", options: ["Blue", "Red"], newBecause: "no colour is settled" };
  it("a decide with three faults names all three, and adds nothing", () => {
    const r = run("ask", JSON.stringify({ ...DECIDE, q: undefined, link: "nowhere", branch: "feature/none" }));
    expect(r.status).toBe(1);
    for (const w of ["things to fix", "a decide item needs q", "link should be", '"kind"']) expect(r.stderr).toContain(w);
    expect(read(data("decisions.json")).decide ?? []).toEqual([]);
  });
  it("lists the nearest settled decisions only when the missing line is the reason", () => {
    const missing = run("ask", JSON.stringify({ ...DECIDE, newBecause: undefined }));
    expect([missing.status, missing.stdout]).toEqual([1, expect.stringMatching(/Nearest settled decisions|No settled decision near it/)]);
    expect(missing.stderr).toContain('neither "supersedes" nor "newBecause"');
    const other = run("ask", JSON.stringify({ ...DECIDE, link: "nowhere" }));
    expect(other.status).toBe(1);
    expect(other.stdout + other.stderr).not.toMatch(/ettled decision/);
    expect(other.stderr).toContain("link should be");
  });
  it("a decide's faults and its look's come together", () => {
    const r = run("ask", JSON.stringify({ ...DECIDE, link: "nowhere" }), "--look", JSON.stringify({ id: "L-T1", title: "The header", what: "The new header", branch: "feature/none", screenshot: "gone.png", target: "gone-before.png" }));
    expect(r.status).toBe(1);
    for (const w of ["link should be", "branch feature/none not found", "screenshot gone.png not found", 'no file at "gone-before.png"', '"kind"']) expect(r.stderr).toContain(w);
  });
  it("looks add names every fault too", () => {
    const r = run("looks", "add", JSON.stringify({ id: "L-T1", title: "The header", what: "The new header", branch: "feature/none", screenshot: "gone.png", target: "gone-before.png" }));
    expect(r.status).toBe(1);
    for (const w of ["branch feature/none not found", "screenshot gone.png not found", 'no file at "gone-before.png"', '"kind"']) expect(r.stderr).toContain(w);
  });
});

describe("5: a done is refused while its captures are older than the branch's last page change", () => {
  let tree: string;
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  const commit = (file: string, s: number, msg: string) => {
    write(`${tree}/${file}`, msg);
    execFileSync("git", ["-C", tree, "add", "-A"]);
    execFileSync("git", ["-C", tree, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", msg], { env: { ...process.env, GIT_AUTHOR_DATE: at(s).toISOString(), GIT_COMMITTER_DATE: at(s).toISOString() } });
  };
  const shot = (name: string, s: number) => { write(data(`tasks/reports/T7/${name}`), "x"); fs.utimesSync(data(`tasks/reports/T7/${name}`), at(s), at(s)); };
  const done = () => spawnSync("node", [CORE + "/self-review.mjs", "done", "t7-the-thing", "T7 landed", tree], { env: env(), encoding: "utf8", cwd: tree });
  beforeEach(() => {
    tree = repo + "-t7";
    fs.rmSync(tree, { recursive: true, force: true });
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "x");
    git("worktree", "add", "-q", tree, "-b", "t7-the-thing");
    write(data("tasks/T7-the-thing.md"), "# T7: the thing\n");
    write(data("tasks/reports/T7.md"), "# T7\n\n## Self-review\nAll three yes.\n");
  });
  it.each(["board/src/Card.tsx", "site/app/page.tsx"])("a later commit to %s: names the frames to retake, not the before frames or newer ones", (file) => {
    commit(file, 100, "T7: the card is taller");
    shot("card-dark-after.png", 50); shot("card-dark-before.png", 50); shot("round2/card-light-after.png", 60); shot("card-light-after.png", 200);
    const r = done();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("2 of T7's captures");
    expect(r.stderr).toContain(`which touches ${file}`);
    expect(r.stderr).toContain("Retake: card-dark-after.png, round2/card-light-after.png.");
    shot("card-dark-after.png", 150); shot("round2/card-light-after.png", 150);
    expect([done().status, done().stderr]).toEqual([0, ""]);
  });
  it("passes when what came later is a capture script or a core file, and with no captures at all", () => {
    commit("board/src/Card.tsx", 100, "T7: the card");
    expect(done().status).toBe(0);
    shot("card-after.png", 150);
    commit("board/e2e/t7.mjs", 200, "T7: its capture script");
    commit("site/capture.mjs", 205, "T7: the site's capture script");
    commit("core/x.mjs", 210, "T7: a core file");
    expect([done().status, done().stderr]).toEqual([0, ""]);
  });
  it("an S card and a paragraph brief, which need no Self-review section, are checked for it too", () => {
    commit("board/src/Card.tsx", 100, "T7: the card"); shot("card-after.png", 50);
    fs.rmSync(data("tasks/reports/T7.md"));
    write(data("taken.json"), JSON.stringify([{ id: "T7", tier: "S", branch: "t7-the-thing" }]));
    expect([done().status, done().stderr]).toEqual([1, expect.stringContaining("Retake: card-after.png.")]);
    fs.rmSync(data("taken.json")); fs.rmSync(data("tasks/T7-the-thing.md"));
    expect([done().status, done().stderr]).toEqual([1, expect.stringContaining("Retake: card-after.png.")]);
    shot("card-after.png", 150);
    expect(done().status).toBe(0);
  });
  it("a captures folder that links elsewhere isn't read", () => {
    commit("board/src/Card.tsx", 100, "T7: the card");
    write(state + "/elsewhere/private-name.png", "x"); fs.utimesSync(state + "/elsewhere/private-name.png", at(50), at(50));
    fs.mkdirSync(data("tasks/reports"), { recursive: true });
    fs.symlinkSync(state + "/elsewhere", data("tasks/reports/T7"));
    expect([done().status, done().stderr]).toEqual([0, ""]);
    fs.rmSync(data("tasks/reports/T7")); shot("card-after.png", 150);
    fs.symlinkSync(state + "/elsewhere", data("tasks/reports/T7/linked"));
    expect([done().status, done().stderr]).toEqual([0, ""]);
    fs.rmSync(data("tasks/reports"), { recursive: true });
    write(state + "/outside/T7.md", "# T7\n\n## Self-review\nAll three yes.\n"); write(state + "/outside/T7/private-name.png", "x"); fs.utimesSync(state + "/outside/T7/private-name.png", at(50), at(50));
    fs.symlinkSync(state + "/outside", data("tasks/reports"));
    expect([done().status, done().stderr]).toEqual([1, expect.stringContaining("T7 has no report at ")]);
  });
  it("a page file with an accent in its name counts", () => {
    commit("board/src/café.tsx", 100, "T7: the café card"); shot("card-after.png", 50);
    expect(done().stderr).toContain("which touches board/src/café.tsx");
  });
  it("a git that can't read the branch is said, never read as no page change", () => {
    commit("board/src/Card.tsx", 100, "T7: the card"); shot("card-after.png", 50);
    execFileSync("git", ["-C", tree, "symbolic-ref", "HEAD", "refs/heads/gone"]);
    expect(done().stderr).toMatch(/done refused: T7's captures can't be checked against the branch's page changes: git log: /);
  });
  it("the dry run says it too", () => {
    commit("board/src/Card.tsx", 100, "T7: the card"); shot("card-after.png", 50);
    expect(execFileSync("node", [CORE + "/self-review.mjs", "check", "T7", tree], { env: env(), encoding: "utf8" })).toMatch(/^refuse: 1 of T7's captures/);
  });
});

describe("6: a send-back that names its frames sets the next round's allowance", () => {
  const limit = (text: string) => {
    write(data("metrics/events.jsonl"), JSON.stringify({ kind: "back", branch: "t7-x", code: "T7", member: "eng4" }) + "\n");
    write(data("inbox/eng4.jsonl"), JSON.stringify({ kind: "answer", branch: "t7-x", back: true, text }) + "\n");
    return captureLimit("T7", data("")).limit;
  };
  const files = (n: number) => Array.from({ length: n }, (_, i) => `frame-${i}-after.png`).join(", ");
  it("counts the different files named, or the frames it says to take, when that is more than 8", () => {
    expect(limit(`Retake ${files(12)}. Start with frame-0-after.png`)).toBe(12);
    expect(limit("The ring is off. Retake all 11 after pictures at the new head")).toBe(11);
    expect(limit(`Retake ${files(3)}`)).toBe(8);
    expect(limit("Redo the landing")).toBe(8);
    expect(limit(`Captures: 4\nRetake ${files(12)}`)).toBe(4);
  });
  it("other ways to say retake N frames count too", () => {
    for (const t of ["Don't forget to retake all 12 frames", "12 frames need retaking", "Retaking 12 frames is all that's left", "Here are the 12 frames to retake", "The 12 after pictures of the menu must be reshot", "All 12 frames should be retaken"]) expect([t, limit(t)]).toEqual([t, 12]);
    for (const t of ["12 frames don't need retaking", "The 12 frames need not be retaken", "12 frames pass, the header needs retaking", "12 frames pass and the header needs retaking", "All 12 frames are wrong"]) expect([t, namedPictures(t)]).toEqual([t, 0]);
  });
  it("a width, a time, a passed count or a number past 48 isn't an allowance, and never blocks the count", () => {
    for (const t of ["the 402 frames sit at different scrolls", "the current 200 ms frames are opaque", "all 24 pictures pass", "Retake the header; the other 40 frames passed", "Retake the header, the other 40 frames passed", "retake the 390 captures"]) expect([t, namedPictures(t)]).toEqual([t, 0]);
    expect(limit(`Retake ${files(60)}`)).toBe(48);
  });
  it("what it says not to take doesn't count, and what it says to take after that does", () => {
    for (const t of ["Do not retake 48 frames", "You should not retake 48 frames", "You mustn't retake 20 frames", "You need not redo 12 pictures", "don't re-take all 24 pictures", "No need to retake the 30 captures", `Never redo ${files(12)}`, "Fix it without retaking 20 frames"]) expect([t, namedPictures(t)]).toEqual([t, 0]);
    expect(limit("Do not retake 48 frames")).toBe(8);
    expect(limit("You should not retake 48 frames")).toBe(8);
    expect(limit(`Don't retake ${files(20)}. Retake 11 frames of the menu`)).toBe(11);
    expect(limit("Don't retake the 40 frames of the card but retake 12 pictures of the menu")).toBe(12);
    expect(limit("Don't just retake 12 frames: fix the ring first")).toBe(12);
  });
});

/** The scratch project as a repo whose main has bin/ringmaster (its own code is then the harness's) or doesn't. */
function project(own = true) {
  git("init", "-q", "-b", "main");
  write(repo + "/.gitignore", ".ringmaster/\n");
  write(repo + (own ? "/bin/ringmaster" : "/app.txt"), "x");
  git("add", "-A"); git("commit", "-qm", "start");
}
/** `branch` off `from`, one commit changing `files`; main checked out after. */
function branch(name: string, files: string[], msg: string, from = "main") {
  git("checkout", "-q", "-b", name, from);
  for (const f of files) write(`${repo}/${f}`, msg);
  git("add", "-A"); git("commit", "-qm", msg);
  git("checkout", "-q", "main");
}

describe("7: a fix with no area takes it from what its branch changed", () => {
  it("board, harness or project by its files; another repo's code is always the project's", () => {
    const area = (own: boolean, ...f: string[]) => areaOf(f, own)?.area;
    expect(area(true, "board/src/a.tsx", "test/a.test.ts")).toBe("board");
    expect(area(true, "core/a.mjs", "bin/ringmaster", "board/src/a.tsx")).toBe("harness");
    expect(area(true, "playbook/PM.md")).toBe("harness");
    expect(area(true, "test/a.test.ts")).toBe("harness");
    expect(area(true, "site/app/page.tsx")).toBe("project");
    expect(area(false, "core/engine.ts", "board/tiles.ts")).toBe("project");
    expect(areaOf([], true)).toBeNull();
  });
  it("reads the branch against its base, not its base's changes, and once merged, its merge", () => {
    project();
    branch("feature/t1-a", ["core/a.mjs", "core/b.mjs"], "T1: a");
    branch("feature/t2-b", ["board/src/b.tsx"], "T2: b", "feature/t1-a");
    git("config", "branch.feature/t2-b.ringmasterBase", "feature/t1-a");
    expect(inferArea("feature/t1-a", repo)).toEqual({ area: "harness", why: "area: harness, inferred from feature/t1-a's changes against main (2 of 2 changed files)" });
    expect(inferArea("feature/t2-b", repo)?.area).toBe("board");
    expect(inferArea("feature/none", repo)).toBeNull();
    git("merge", "-q", "--no-ff", "-m", "Merge feature/t1-a: a (T1)", "feature/t1-a");
    expect(inferArea("feature/t1-a", repo)).toMatchObject({ area: "harness", why: expect.stringContaining("'s merge ") });
    expect(inferAreaOf("T1", repo)?.area).toBe("harness");
    expect(inferAreaOf("T9", repo)).toBeNull();
  });
  const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(PM), encoding: "utf8", cwd: repo });
  it("ask puts the area on a fix decide and says so; one given stands", () => {
    project();
    branch("feature/t3-c", ["board/src/c.tsx"], "T3: c");
    const d = { id: "D-T3m", title: "Merge the taller card (T3)", q: "It passed review.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t3-c", kind: "fix", newBecause: "new" };
    const r = run("ask", JSON.stringify(d));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`area: board, inferred from feature/t3-c's changes against main (1 of 1 changed file); "area" overrides it`);
    const given = run("ask", JSON.stringify({ ...d, id: "D-T3n", area: "project" }));
    expect(given.stdout).not.toContain("inferred");
    expect(read(data("decisions.json")).decide.filter((x: any) => /^D-T3/.test(x.id)).map((x: any) => x.area)).toEqual(["board", "project"]);
  });
  it("looks add does the same for a fix look", () => {
    project();
    branch("feature/t3-c", ["board/src/c.tsx"], "T3: c");
    write(repo + "/shots/c-after.png", "after"); write(repo + "/shots/c-before.png", "before");
    const r = run("looks", "add", JSON.stringify({ id: "L-T3", title: "The taller card", what: "The card", branch: "feature/t3-c", kind: "fix", target: "shots/c-before.png" }), "--capture", "shots/c-after.png");
    expect(r.stdout).toContain("area: board, inferred from feature/t3-c's changes");
    expect(r.stderr).not.toContain("area");
  });
  it("merge: flag, then the item, then its look, then the branch; with nothing to read it is still refused", () => {
    const infer = () => ({ area: "board", why: "area: board, inferred from x" });
    expect(areaFor("fix", { area: "harness" }, { area: "project" }, undefined, infer)).toEqual({ area: "harness" });
    expect(areaFor("fix", {}, undefined, { area: "project" }, infer)).toEqual({ area: "project" });
    expect(areaFor("fix", {}, {}, undefined, infer)).toEqual({ area: "board", inferred: "area: board, inferred from x" });
    expect(areaFor("feature", {}, {}, undefined, infer)).toEqual({});
    expect(() => areaFor("fix", {}, {})).toThrow("a fix needs its area");
  });
  it("done reads its card's commit on main, and is refused as before with none", () => {
    project();
    write(data("team-status.json"), { people: [{ who: "PM" }], done: [] });
    write(repo + "/board/src/d.tsx", "d"); git("add", "-A"); git("commit", "-qm", "Merge t4-d: the card is taller (T4)");
    const r = run("done", "--fix", "The card is taller (T4)");
    expect(r.stdout).toMatch(/area: board, inferred from T4's commit [0-9a-f]{8} on main[\s\S]*repair logged \(board\)/);
    expect(run("done", "--fix", "The rim (T9)").stderr).toContain("a fix needs its area");
  });
});

describe("8: reviewed prints the safety review's exact commands", () => {
  const TREE = () => repo + "-t5";
  const reviewed = () => spawnSync("node", [CORE + "/reviewed.mjs", "t5-card", git("rev-parse", "t5-card").trim()], { env: env(PM), encoding: "utf8", cwd: repo });
  function card(file: string) {
    project();
    write(data("taken.json"), [{ id: "T5", tier: "H", agent: "claude", text: "x", at: "t" }]);
    branch("t5-card", [file], "T5: x");
    git("worktree", "add", "-q", TREE(), "t5-card");
  }
  it("on an H card that needs one: the review, then the verdict, at the whole sha", () => {
    card("core/tool-guard.mjs");
    const r = reviewed(), sha = git("rev-parse", "t5-card").trim();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`  cd ${TREE()} && ringmaster security-review T5\n  cd ${TREE()} && ringmaster security-review T5 --verdict ${sha} "<clear, confirmed or disputed>" "<why>"`);
  });
  it("prints none when the branch needs no safety review", () => {
    card("board/src/x.tsx");
    expect(reviewed().stdout).toContain("reviewed: t5-card at ");
    expect(reviewed().stdout).not.toContain("security-review");
  });
});

describe("9: a send-back takes a card's code in place of a member's name", () => {
  const last = { eng1: { branch: "feature/t5-x", task: "-" }, eng2: { branch: "fix/t6-t7", task: "-" }, eng3: { branch: "feature/t8-y", task: "-" }, eng4: { branch: "feature/t8-z", task: "-" }, eng5: { branch: "odd-name", task: "tasks/T9-odd.md" } };
  it("finds the one member on it, by branch or brief; none or several is refused", () => {
    expect(memberOn("T5", last)).toEqual({ who: "eng1", branch: "feature/t5-x" });
    expect(memberOn("T7", last)).toEqual({ who: "eng2", branch: "fix/t6-t7" });
    expect(memberOn("T9", last)).toEqual({ who: "eng5", branch: "odd-name" });
    expect(memberOn("T8", last).why).toContain("eng3 (feature/t8-y) and eng4 (feature/t8-z)");
    expect(memberOn("T1", last).why).toContain("no member's current work is T1");
    expect(["T5", "HF2", "T5a", "eng2", "t5", "asker"].map(isCard)).toEqual([true, true, true, false, false, false]);
  });
  const back = (who: string, ...more: string[]) => say("Make it taller", who, ...more);
  const say = (text: string, who: string, ...more: string[]) => spawnSync("node", [CORE + "/reply.mjs", "--back", "--why", "designer", ...more, who, text], { env: env(PM), encoding: "utf8", cwd: repo });
  const lines = (who: string) => { try { return fs.readFileSync(data(`inbox/${who}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  it("records it for that member and card, and says who", () => {
    write(state + "/sessions.json", { members: [], last });
    const r = back("T7");
    expect(r.stdout).toContain("T7 is eng2's card (fix/t6-t7): sending it to eng2");
    expect(lines("eng2")).toEqual([expect.objectContaining({ back: true, branch: "fix/t6-t7", text: "Make it taller" })]);
    expect(events().find(e => e.kind === "back")).toMatchObject({ code: "T7", member: "eng2" });
    for (const id of ["T8", "T1"]) { const no = back(id); expect([no.status, no.stderr]).toEqual([2, expect.stringContaining("name the member")]); }
    expect(lines("T8")).toEqual([]);
    const other = back("T5", "--branch", "fix/t6-t7");
    expect([other.status, other.stderr]).toEqual([2, expect.stringContaining("T5 is on feature/t5-x (eng1), not --branch fix/t6-t7")]);
    expect(lines("eng1")).toEqual([]);
    back("T5", "--branch", "feature/t5-x");
    expect(lines("eng1")).toEqual([expect.objectContaining({ back: true, branch: "feature/t5-x" })]);
  });
  it("text that starts with another card's code is refused, on the same branch too, and nothing is recorded", () => {
    write(state + "/sessions.json", { members: [], last });
    for (const [who, text, other] of [["T7", "T6: make it taller", "T6"], ["T5", "T6 round 2: make it taller", "T6"]]) {
      const r = say(text, who);
      expect([r.status, r.stdout, r.stderr]).toEqual([2, "", expect.stringContaining(`you named ${who}, but the text starts with ${other}`)]);
    }
    expect([lines("eng1"), lines("eng2"), events().filter(e => e.kind === "back")]).toEqual([[], [], []]);
    for (const t of ["T7: make it taller", "T6, T7: make them taller", "D349: as settled"]) say(t, "T7");
    expect(lines("eng2").length).toBe(3);
  });
  const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", "--back", ...a], { env: env(PM), encoding: "utf8", cwd: repo });
  it("the same with a member's name: by --branch, by its own branch or by its latest done", () => {
    write(state + "/sessions.json", { members: [], last });
    const refused = (r: ReturnType<typeof reply>, on: string, other: string) => expect([r.status, r.stderr]).toEqual([2, expect.stringMatching(new RegExp(`${on}.*but the text starts with ${other}.*Nothing recorded`))]);
    refused(reply("--why", "review", "--class", "requirement", "--branch", "feature/t5-x", "eng1", "T6: make it taller"), "feature/t5-x \\(T5\\)", "T6");
    refused(reply("--why", "designer", "--branch", "fix/t6-t7", "eng2", "T5: make it taller"), "fix/t6-t7 \\(T6, T7\\)", "T5");
    // no current branch is known: the latest done's
    write(data("inbox/eng7.jsonl"), JSON.stringify({ kind: "done", branch: "feature/t4-z", text: "T4 landed" }) + "\n");
    refused(reply("--why", "designer", "eng7", "T6: make it taller"), "feature/t4-z \\(T4\\)", "T6");
    // a branch with no code: the card its latest done names
    write(data("inbox/eng5.jsonl"), JSON.stringify({ kind: "done", branch: "odd-name", text: "T9 landed" }) + "\n");
    refused(reply("--why", "designer", "--branch", "odd-name", "eng5", "T6: make it taller"), "odd-name \\(T9\\)", "T6");
    expect([lines("eng1"), lines("eng2"), lines("eng5").length, lines("eng7").length, events().filter(e => e.kind === "back")]).toEqual([[], [], 1, 1, []]);
  });
  it("on a branch with no code, the card is its own latest done's, not a later one's on another branch", () => {
    write(state + "/sessions.json", { members: [], last: { eng5: { branch: "odd-name", task: "-" } } });
    write(data("inbox/eng5.jsonl"), [["odd-name", "T9 landed"], ["feature/t4-z", "T4 landed"]].map(([branch, text]) => JSON.stringify({ kind: "done", branch, text })).join("\n") + "\n");
    reply("--why", "designer", "--branch", "odd-name", "eng5", "T9: make it taller");
    expect(events().filter(e => e.kind === "back").map(e => e.code)).toEqual(["T9"]);
  });
  it("on a branch with two cards, the one the text starts with is the one sent back", () => {
    write(state + "/sessions.json", { members: [], last });
    for (const t of ["T7: make it taller", "make it taller"]) reply("--why", "designer", "--branch", "fix/t6-t7", "eng2", t);
    expect(events().filter(e => e.kind === "back").map(e => e.code)).toEqual(["T7", "T6"]);
  });
  it.each(["designer", "conflict", "pictures", "checks"])("--why %s drops --class and its value, so another card's code behind them is still seen", (why) => {
    write(state + "/sessions.json", { members: [], last });
    for (const a of [["T5", "--class", "requirement"], ["--class", "requirement", "T5"]]) {
      const r = reply("--why", why, ...a, "T6: make it taller");
      expect([r.status, r.stderr]).toEqual([2, expect.stringContaining("you named T5, but the text starts with T6")]);
    }
    expect(lines("eng1")).toEqual([]);
    reply("--why", why, "T5", "--class", "requirement", "T5: make it taller");
    expect(lines("eng1")).toEqual([expect.objectContaining({ back: true, text: "T5: make it taller" })]);
  });
});

describe("10: a study-first refusal names the page and the look it wants", () => {
  const previews = () => `${dir}/previews`, file = () => `${previews()}/t251-burst/index.html`, url = "http://localhost:4790/t251-burst/";
  const reply = () => spawnSync("node", [CORE + "/reply.mjs", "--back", "--why", "review", "--class", "requirement", "eng3", "fix the onsets"], { env: env(PM), encoding: "utf8", cwd: repo }).stderr;
  const look = (l: object) => spawnSync("node", [CORE + "/looks.mjs", "add", JSON.stringify({ title: "Bursts", what: "Hear them", study: true, ...l })], { env: env(PM), encoding: "utf8", cwd: repo });
  beforeEach(() => {
    write(`${dir}/machine.json`, { previewsDir: previews() });
    write(file(), "<h1>x</h1>");
    write(`${previews()}/.studies.json`, { "t251-burst": { project: "proj", card: "T251", study: true, at: "2026-12-04T19:47:00Z" } });
    write(state + "/sessions.json", { members: [], last: { eng3: { branch: "t251-burst", task: "-" } } });
    write(data("inbox/eng3.jsonl"), JSON.stringify({ at: "2026-12-04T19:53:00Z", kind: "done", text: "T251: six", branch: "t251-burst" }) + "\n");
  });
  it("reply --back: the page's file, its link and the look's id, in a call that posts it", () => {
    const said = reply();
    expect(said).toContain(`as L-T251, of ${file()}: ringmaster looks add '`);
    const json = JSON.parse(said.match(/looks add '(.*?)'/)![1]);
    expect(json).toMatchObject({ id: "L-T251", study: true, link: url });
    expect(look(json).status).toBe(0);
    expect(reply()).not.toContain("Post the study look first");
  });
  it("a republished page: the next id, and the look on the board that shows the older page", () => {
    write(data("decisions.json"), { decide: [], run: [], look: [{ id: "L-T251", title: "Bursts", study: true, link: url, asked: "2026-12-04T19:40:00Z" }] });
    write(data("metrics/events.jsonl"), JSON.stringify({ kind: "answered", id: "L-T251-b", code: "T251", asked: "2026-12-04T19:41:00Z" }) + "\n");
    const said = reply();
    expect(said).toMatch(/as L-T251-c, of .*L-T251 on the board shows the older page: ringmaster withdraw L-T251 '/);
    // posted as told, it is T251's look
    expect(look(JSON.parse(said.match(/looks add '(.*?)'/)![1])).status).toBe(0);
    expect(reply()).not.toContain("Post the study look first");
  });
  it("looks add: the card's own page when it's up, else the exact file it has to be", () => {
    for (const link of [undefined, "https://example.com/x/", "http://localhost:4790/not-there/"])
      expect(look({ id: "L-T251", link }).stderr, String(link)).toContain(`T251's study page is ${file()}, so L-T251's link is ${url}`);
    expect(look({ id: "L-T9", link: "http://localhost:4790/not-there/" }).stderr).toContain(`ringmaster previews publish not-there <folder> --card T9 --study makes ${previews()}/not-there/index.html`);
    expect(look({ id: "L-T9" }).stderr).toContain(`makes ${previews()}/t9-study/index.html, and L-T9's link is http://localhost:4790/t9-study/`);
  });
});

/** Cards on the queue and taken, their briefs' Touches, and a member's inbox, for steps 11 and 12. */
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const node = (script: string, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: env(PM), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}\n\nTouches: ${touches}\n`);
const taken = (...cards: object[]) => write(data("taken.json"), cards.map(c => ({ text: "x", at: ago(120), category: "feature", ...c })));
const queued = (id: string, extra: object = {}) => ({ id, text: "y", at: ago(100), category: "feature", ...extra });
const doneLine = (who: string, code: string, min: number) => write(data(`inbox/${who}.jsonl`), JSON.stringify({ at: ago(min), kind: "done", text: `${code}: built`, branch: `${code.toLowerCase()}-work` }) + "\n");
const firstHold = () => read(data("next.json"))[0].hold;

describe("11: one harness-room check for take, hold --after harness, the automatic hold and the guard", () => {
  const stacked = { reason: "after T20: builds on it", at: ago(60), after: ["T20"], stacked: ["T20"] };
  /** What each of the four says of queued card T21: true when it says there is room. */
  const says = (hold?: object) => {
    const queue = () => write(data("next.json"), [queued("T21", hold ? { hold, tier: "H" } : { tier: "H" })]);
    const takenBefore = read(data("taken.json"));
    queue(); const take = node("next", "take", "T21", "--tier", "H").code === 0; write(data("taken.json"), takenBefore);
    queue(); const h = node("next", "hold", "T21", "--after", "harness"); const line = /has room for T21 now/.test(h.err);
    expect(line || /on the harness line/.test(h.out)).toBe(true);
    queue(); fs.rmSync(state + "/ready-rung.json", { force: true });
    const said = guard({});
    return { take, line, guard: /queued card is waiting|held card is ready/.test(said) };
  };
  beforeEach(() => { brief("T20", "core/next.mjs"); brief("T21", "core/next.mjs"); doneLine("eng1", "T20", 30); });

  it("not stacked: all say no while the other card's files overlap, all say yes when they don't", () => {
    taken({ id: "T20", tier: "H" });
    expect(says()).toEqual({ take: false, line: false, guard: false });
    brief("T21", "doorbell/ring.sh");
    expect(says()).toEqual({ take: true, line: true, guard: true });
  });
  it("stacked on the overlapping card: all say yes; with four others being built, all say no", () => {
    taken({ id: "T20", tier: "H" });
    expect(says(stacked)).toEqual({ take: true, line: true, guard: true });
    taken({ id: "T20", tier: "H" }, ...["T30", "T31", "T32", "T33"].map(id => ({ id, tier: "H" })));
    for (const id of ["T30", "T31", "T32", "T33"]) brief(id, `doorbell/${id}.sh`);
    expect(says(stacked)).toEqual({ take: false, line: false, guard: false });
  });
  it("a refused take keeps what the card is stacked on, so it doesn't flip (T859), and the PM's hold comes back when the line has room", () => {
    const four = ["T30", "T31", "T32", "T33"].map(id => ({ id, tier: "H" }));
    for (const { id } of four) brief(id, `doorbell/${id}.sh`);
    taken({ id: "T20", tier: "H" }, ...four);
    write(data("next.json"), [queued("T21", { hold: stacked })]);
    expect(node("next", "take", "T21", "--tier", "H").err).toContain("Held: after T30, four harness cards being built");
    expect(firstHold()).toMatchObject({ auto: { why: "H" }, was: stacked });
    taken({ id: "T20", tier: "H" }, ...four.slice(1));
    expect(node("next").out).toContain("held: after T20: builds on it");
    expect(firstHold()).toEqual(stacked);
    expect(node("next", "take", "T21", "--tier", "H").code).toBe(0);
  });
  it("a card known to be H is held again when the line fills before it is taken", () => {
    taken({ id: "T20", tier: "H" });
    write(data("next.json"), [queued("T21", { tier: "H" })]);
    node("next");
    expect(firstHold()).toMatchObject({ reason: "after T20, same core/next.mjs", auto: { after: "T20", why: "H" } });
  });
  it("a card marked H is H for a take with no --tier too: refused with no room, recorded as H with it; a given tier wins", () => {
    taken({ id: "T20", tier: "H" });
    const queue = () => write(data("next.json"), [queued("T21", { tier: "H" })]);
    const t21 = () => read(data("taken.json")).find((t: any) => t.id === "T21")?.tier;
    queue();
    const no = node("next", "take", "T21").err;
    expect(no).toContain("T20"); expect(no).toContain("No --tier was given, so the H saved on T21");
    expect(node("next", "take", "T21", "--tier", "H").err).not.toContain("No --tier was given");
    expect([read(data("next.json")).length, t21()]).toEqual([1, undefined]);
    brief("T21", "doorbell/ring.sh"); queue();
    expect([node("next", "take", "T21").code, t21()]).toEqual([0, "H"]);
    brief("T21", "board/src/a.tsx"); queue();
    expect([node("next", "take", "T21", "--tier", "L").code, t21()]).toEqual([0, "L"]);
  });
});

describe("12: a hold that is ready rings once, until the hold changes", () => {
  const hold = (extra: object = {}) => ({ reason: "after T50: stacks on it", at: ago(60), after: ["T50"], stacked: ["T50"], ...extra });
  const ring = () => node("checkin", "--ring").out.split("\n").filter(l => / can start: /.test(l) && !l.startsWith("new: "));
  const back = (min: number) => fs.appendFileSync(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(min), kind: "answer", back: true, branch: "t50-work", text: "fix it" }) + "\n");
  const doneAgain = (min: number) => fs.appendFileSync(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(min), kind: "done", text: "T50: fixed", branch: "t50-work" }) + "\n");
  beforeEach(() => { taken({ id: "T50" }); write(data("next.json"), [queued("T60", { hold: hold() })]); });

  it("the check-in: at the done, not at a later done or at the merge; a new hold's own blocker rings", () => {
    node("checkin");
    doneLine("eng5", "T50", 30);
    expect(ring()).toEqual(["T60 can start: T50 is done (stack on t50-work)"]);
    back(25); ring();
    doneAgain(20);
    expect(ring()).toEqual([]);
    taken({ id: "T50", finished: { by: "merge", at: ago(10) } }, { id: "T51" });
    expect(ring()).toEqual([]);
    write(data("next.json"), [queued("T60", { hold: hold({ after: ["T51"], stacked: ["T51"], at: ago(9) }) })]);
    ring();
    doneLine("eng6", "T51", 5);
    expect(ring()).toEqual(["T60 can start: T51 is done (stack on t51-work)"]);
  });
  it("a hold written after its blocker was done doesn't ring at all", () => {
    doneLine("eng5", "T50", 30);
    write(data("next.json"), []);
    node("checkin");
    write(data("next.json"), [queued("T60", { hold: hold({ at: ago(5) }) })]);
    expect(ring()).toEqual([]);
  });
  it("the guard asks once per hold, the check-in doesn't repeat what it named, and a changed hold is asked about again", () => {
    node("checkin");
    doneLine("eng5", "T50", 30);
    expect(guard({})).toContain("A held card is ready");
    expect(guard({})).not.toContain("A held card is ready");
    expect(ring()).toEqual([]);
    expect(node("next").out).toMatch(/ready: T50 done at/);
    write(data("next.json"), [queued("T60", { hold: hold({ at: ago(50), reason: "after T50: its look" }) })]);
    expect(guard({})).toContain("A held card is ready");
  });
});

describe("13: the /tmp alarm rings again only past the next 5-point band", () => {
  const tick = (used: number) => { execFileSync("node", [CORE + "/watchdog.mjs"], { env: env({ RINGMASTER_TMP_USAGE: `${used},100` }) }); return read(data("watch.json")).runs.filter((r: { id: string }) => r.id === "W-tmp"); };
  const ring = () => node("checkin", "--ring").out.split("\n").filter(l => /^alarm: /.test(l));
  const notNow = async () => { const { runKey } = await import(CORE + "/queue-lib.mjs"); write(data("watch-dismissed.json"), read(data("watch.json")).runs.map(runKey)); };
  beforeEach(() => write(data("team-status.json"), { updated: new Date().toISOString(), people: [], done: [] }));

  it("after Not now at 83: quiet to 85, back at 86; answered again there, quiet to 90; forgotten once it clears", async () => {
    expect(tick(83)).toMatchObject([{ title: "/tmp is 83% full: clear some space", level: 83 }]);
    await notNow();
    expect(tick(84)).toEqual([]);
    expect(tick(81)).toEqual([]);
    expect(tick(85)).toEqual([]);
    expect(tick(86)).toHaveLength(1);
    await notNow();
    expect(tick(90)).toEqual([]);
    expect(tick(91)).toHaveLength(1);
    await notNow();
    tick(70);
    expect(tick(82)).toHaveLength(1);
  });
  it("the check-in rings it once per band, not at every title, and again after it cleared", () => {
    tick(70); node("checkin");
    tick(82); expect(ring()).toEqual([expect.stringMatching(/82% full/)]);
    for (const n of [83, 85, 84]) { tick(n); expect(ring(), String(n)).toEqual([]); }
    tick(86); expect(ring()).toEqual([expect.stringMatching(/86% full/)]);
    tick(88); expect(ring()).toEqual([]);
    tick(70); node("checkin");
    tick(82); expect(ring()).toEqual([expect.stringMatching(/82% full/)]);
  });
  it("an alarm with no level still rings at a new title", () => {
    write(data("watch.json"), { runs: [{ id: "R-x", title: "one" }] }); node("checkin");
    write(data("watch.json"), { runs: [{ id: "R-x", title: "two" }] });
    expect(ring()).toEqual(["alarm: two"]);
  });
});

describe("14: a Wait on a card's plan decide stops its passed-PR alarm", () => {
  const answered = () => events().filter(e => e.kind === "answered");
  const alarm = (e: object[]) => stuckPrItems({ "t842-x": { number: 1, head: "abc1234", codes: ["T842"], state: "open", checks: { state: "pass", head: "abc1234", passedAt: ago(60) } } },
    { decide: [], look: [], run: [] }, Date.now(), { answered: e, headAt: () => Date.now() - 90 * 60_000 }).length;
  const answer = (words: string) => {
    write(data("decisions.json"), { decide: [{ id: "D-T842plan", feature: "Flow map", title: "When does its look go up?", q: "q", asked: ago(5), rec: { option: "Wait: its look goes up after the cards below it land" } }], look: [], run: [] });
    expect(node("answer", "D-T842plan", words).code).toBe(0);
  };
  it("the answered event carries the card, so a Wait holds the alarm and a yes doesn't", () => {
    expect(alarm([])).toBe(1);
    answer("Wait: its look goes up after the cards below it land");
    expect(answered()).toMatchObject([{ id: "D-T842plan", code: "T842", approved: false }]);
    expect(alarm(answered())).toBe(0);
    expect(alarm(answered().map(e => ({ ...e, approved: true })))).toBe(1);
    expect(alarm(answered().map(e => ({ ...e, code: "T84" })))).toBe(1);
  });
  it("only a plan decide's id is read so, and a branch or title code still comes first", () => {
    expect(codeOf({ id: "D-T842plan2" })).toBe("T842");
    expect(codeOf({ id: "D-T818monitor" })).toBe(null);
    expect(codeOf({ id: "D-T842plan", title: "T900: the order" })).toBe("T900");
  });
});

describe("15: the startup context arrives whole", () => {
  const ctx = (source: string) => JSON.parse(execFileSync("node", [CORE + "/session-context.mjs"], { env: env(PM), input: JSON.stringify({ source, session_id: "s1" }), encoding: "utf8" })).hookSpecificOutput.additionalContext as string;
  const long = (n: number) => "word ".repeat(n).trim();
  it("under 10,000 characters with a big ledger, queue, to-do list and handoff, newest first, and says where the rest is", () => {
    const entry = (i: number) => `- D${i} · 2026-12-${String((i % 20) + 1).padStart(2, "0")} · Rim ${i}: ${long(60)} — answer${i} [rec: ${long(40)} · with]`;
    fs.writeFileSync(data("decided.md"), `# Decided\n\n## Mixer\n\n${Array.from({ length: 60 }, (_, i) => entry(i)).join("\n")}\n`);
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng1", now: "Mixer rim" }], done: [] });
    write(data("next.json"), Array.from({ length: 30 }, (_, i) => ({ id: `T${i + 1}`, category: "fix", at: "t", text: `card${i + 1} ${long(150)}` })));
    write(data("todo.json"), Array.from({ length: 30 }, (_, i) => ({ text: `todo${i + 1} ${long(60)}` })));
    fs.writeFileSync(data("PM-HANDOFF.md"), "Pick up T9 first.\n" + "a".repeat(30_000) + "TAILMARK");
    for (const source of ["startup", "compact"]) {
      const c = ctx(source);
      expect(c.length, source).toBeLessThanOrEqual(9_500);
      expect(c).toMatch(/\(\d+ more in \.ringmaster\/decided\.md: search it/);
      expect(c).toMatch(/\(\d+ more: ringmaster next lists them all, whole\)/);
      expect(c).toMatch(/\(\d+ more in \.ringmaster\/todo\.json\)/);
      expect(c).toContain("1. card1 ");
      expect(c).toContain("- todo30 ");
      expect(c).not.toContain("- todo1 ");
      expect(c).toMatch(/newest first:\n\[Mixer\] D59 · 2026-12-20 · Rim 59: .*… — answer59\n/);
      expect(c).not.toContain("D0 ·");
    }
    const c = ctx("startup");
    expect(c).toContain("Pick up T9 first.");
    expect(c).toContain("characters in all: read the whole of .ringmaster/PM-HANDOFF.md before anything else]");
    expect(c).not.toContain("TAILMARK");
  });
  it("small lists come whole, with nothing said to be left out", () => {
    write(data("next.json"), [{ id: "T1", category: "fix", at: "t", text: "fix the rim", hold: { reason: "after T50" } }]);
    write(data("todo.json"), [{ text: "one" }, { text: "two" }]);
    const c = ctx("startup");
    expect(c).toContain("1. fix the rim (held: after T50)");
    expect(c).toContain("- two\n- one");
    expect(c).not.toMatch(/\d+ more/);
  });
});
