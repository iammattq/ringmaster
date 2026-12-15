// T657: a Codex worker's PC jobs through the trusted launcher (core/codex-member.mjs). The worker can't reach the
// network or write git objects, so `ringmaster heavy …` in its shell is a request: the PreToolUse hook checks it and
// records it, the turn ends, the launcher snapshots the worktree with core/codex-commit.mjs's trusted git calls, runs
// core/heavy.mjs (the real one) against a fake PC (an ssh stand-in running the "remote" side in a scratch home), and
// resumes the conversation with the exit code and the output. The codex stand-in and the scratch project are
// test/helpers/codex-member.ts's and test/helpers/agy-member.ts's. The same with the real Codex binary:
// test/codex-real.test.ts.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HEAVY_MAX, harnessCall, heavyMeaning, heavyRefusal } from "../core/codex-member.mjs";
import { changed, snapshotCommit, start } from "../core/codex-commit.mjs";
import { dir, inbox, lines, read, repo, state, tree, write } from "./helpers/agy-member";
import { fakePc, git, hook, run, runs } from "./helpers/codex-member";

const BR = "feature/t235-x";
const refs = () => git(repo, "for-each-ref", "--format=%(refname) %(objectname)");
/** A job script committed on the branch: it says where it ran and what the uncommitted worked.txt holds, then exits 3. */
function jobOnBranch() {
  write(tree + "/job.sh", 'echo "ran on $HEAVY_MACHINE"; echo "worked.txt: $(cat worked.txt 2>/dev/null || echo missing)"; exit 3\n');
  git(tree, "add", "job.sh");
  git(tree, "commit", "-qm", "job");
}
const jobDir = () => {
  const root = path.join(state, "codex/eng2.out");
  const entries = fs.readdirSync(root);
  expect(entries).toHaveLength(1);
  return path.join(root, entries[0]);
};
const heavyLog = () => lines(state + "/codex/eng2.log").filter(l => l.event === "heavy");

describe("the request", () => {
  it.each([
    "ls ~/.config/ringmaster",
    "cat bin/ringmaster",
    "rg x core/tiers.mjs; ls ~/.config/ringmaster; ls core/settings",
  ])("ignores a path named ringmaster at the end of a shell segment: %s", command => {
    expect(harnessCall(command)).toBeNull();
  });

  it("ringmaster heavy, alone and in plain words, is a request; HEAVY_COMMIT, CAPDIR and the forwarded variables may lead it", () => {
    expect(harnessCall("ringmaster heavy t1 --kind suite --on pc pnpm exec vitest run test/a.test.ts")).toEqual({ heavy: { args: ["t1", "--kind", "suite", "--on", "pc", "pnpm", "exec", "vitest", "run", "test/a.test.ts"], env: {} } });
    expect(harnessCall("HEAVY_COMMIT=main ~/.local/share/ringmaster/current/bin/ringmaster heavy cap --kind capture --on pc --out shots sh -c 'node cap.mjs'")).toEqual({ heavy: { args: ["cap", "--kind", "capture", "--on", "pc", "--out", "shots", "sh", "-c", "node cap.mjs"], env: { HEAVY_COMMIT: "main" } } });
    expect(harnessCall("cd sub && ringmaster heavy t --on pc ls").bad).toMatch(/alone, as the whole command/);
    expect(harnessCall("ringmaster heavy t --on pc ls > out.txt").bad).toMatch(/No redirections/);
    expect(harnessCall("ringmaster heavy t --on pc $CMD").bad).toMatch(/plainly/);
    expect(harnessCall("SSH_AUTH_SOCK=x ringmaster heavy t --on pc ls").bad).toMatch(/SSH_AUTH_SOCK=x before ringmaster heavy isn't taken/);
    // a word that merely says heavy isn't a request
    expect(harnessCall("ls heavy")).toBeNull();
  });

  it("runs on the PC only, and files come back only into the worktree or the scratch folder (a link out is followed)", () => {
    const at = { tree: fs.realpathSync(tree), scratch: dir + "/scratch" };
    const ok = (args: string[], env = {}) => heavyRefusal({ args, env }, { tree: at.tree, scratch: at.scratch });
    expect(ok(["t", "--kind", "suite", "--on", "pc", "ls"])).toBeNull();
    expect(ok(["t", "--kind", "suite", "ls"])).toMatch(/on the PC only \(--on pc\)/);
    expect(ok(["t", "--on", "laptop", "ls"])).toMatch(/on the PC only/);
    expect(ok(["t", "--kind", "bench", "--later", "ls"])).toMatch(/--later bench isn't open/);
    expect(ok(["t", "--kind", "bench", "--on", "pc", "--out", "bench-out", "ls"])).toMatch(/a bench isn't open to a Codex worker/);
    expect(ok(["t", "--on", "pc"])).toMatch(/no command/);
    expect(ok(["t", "--kind", "capture", "--on", "pc", "--out", "shots", "ls"])).toBeNull();
    expect(ok(["t", "--kind", "capture", "--on", "pc", "--out", at.scratch + "/shots", "ls"])).toBeNull();
    expect(ok(["t", "--kind", "capture", "--on", "pc", "--out", dir + "/elsewhere", "ls"])).toMatch(/outside your worktree and scratch folder/);
    expect(ok(["t", "--on", "pc", "ls"], { CAPDIR: dir + "/elsewhere" })).toMatch(/outside your worktree/);
    expect(ok(["t", "--on", "pc", "node", "x", path.join(process.env.HOME || "", ".cache/pm-out/run1")])).toMatch(/outside your worktree/);
    fs.symlinkSync(dir, tree + "/out-link");
    expect(ok(["t", "--kind", "capture", "--on", "pc", "--out", "out-link/shots", "ls"])).toMatch(/files come back to .*out-link\/shots \(.*\/shots\), outside your worktree/);
    expect(ok(["t", "--on", "pc", "ls"], { HEAVY_COMMIT: "--output=x" })).toMatch(/isn't a commit or branch name/);
    expect(heavyMeaning(75)).toMatch(/report\.sh blocked/);
  });

  it("the hook records one request per turn and denies the shell; then a second, a finish or a laptop run is refused; none past the cap", () => {
    const sh = (command: string, extra: Record<string, string> = {}) => hook("PreToolUse", { tool_name: "Bash", tool_input: { command } }, { RINGMASTER_CODEX_RUN: "r1", RINGMASTER_CODEX_TREE: fs.realpathSync(tree), ...extra }).hookSpecificOutput;
    const laptop = sh("ringmaster heavy t --kind suite --on laptop sh job.sh");
    expect(laptop.permissionDecision).toBe("deny");
    expect(laptop.permissionDecisionReason).toMatch(/^Not run: a Codex worker's job runs on the PC only/);
    expect(fs.existsSync(state + "/codex/eng2.heavy.json")).toBe(false);
    const asked = sh("ringmaster heavy t --kind suite --on pc sh job.sh");
    expect(asked.permissionDecision).toBe("deny");
    expect(asked.permissionDecisionReason).toMatch(/^PC job recorded \(the shell didn't run it\)\. End your turn now/);
    expect(JSON.parse(fs.readFileSync(state + "/codex/eng2.heavy.json", "utf8"))).toMatchObject({ run: "r1", args: ["t", "--kind", "suite", "--on", "pc", "sh", "job.sh"], env: {}, cwd: tree });
    expect(sh("ringmaster heavy t2 --kind suite --on pc sh job.sh").permissionDecisionReason).toMatch(/One PC job per turn/);
    expect(sh("codex-finish <<'FINISH'\nmessage: T235 x\nfiles:\nfinish.txt\nFINISH").permissionDecisionReason).toMatch(/You've asked for a PC job in this run: end your turn first/);
    // the Stop hook lets the turn end for it
    expect(hook("Stop", {}, { RINGMASTER_CODEX_RUN: "r1", RINGMASTER_CODEX_SINCE: new Date(Date.now() - 1000).toISOString(), RINGMASTER_CODEX_SEEN: "0" })).toEqual({});
    // a new run with none left
    expect(sh("ringmaster heavy t --kind suite --on pc sh job.sh", { RINGMASTER_CODEX_RUN: "r2", RINGMASTER_CODEX_HEAVY_LEFT: "0" }).permissionDecisionReason).toMatch(new RegExp(`That's ${HEAVY_MAX} PC jobs in this run`));
  });
});

describe("the snapshot", () => {
  it("the worktree as it is (a change, a new file, a deletion) as a commit on no ref, the index untouched", () => {
    Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
    write(tree + "/keep.txt", "v1\n"); write(tree + "/gone.txt", "x\n");
    git(tree, "add", "."); git(tree, "commit", "-qm", "two files");
    write(tree + "/keep.txt", "v2\n"); fs.rmSync(tree + "/gone.txt"); write(tree + "/new/added.txt", "new\n");
    const at = start(tree, BR, repo) as any;
    const before = refs(), status = git(tree, "status", "--porcelain");
    const index = () => fs.readFileSync(git(tree, "rev-parse", "--absolute-git-dir") + "/index").toString("base64"), index0 = index();
    const snap = snapshotCommit(at);
    expect(index()).toBe(index0); // not even the stat cache: its git status takes no optional locks
    expect(snap.dirty).toBe(true);
    expect(git(repo, "rev-parse", `${snap.commit}^`)).toBe(at.head);
    expect(git(repo, "show", `${snap.commit}:keep.txt`)).toBe("v2");
    expect(git(repo, "show", `${snap.commit}:new/added.txt`)).toBe("new");
    expect(git(repo, "ls-tree", "--name-only", snap.commit)).not.toMatch(/gone\.txt/);
    expect(refs()).toBe(before);
    expect(git(tree, "status", "--porcelain")).toBe(status);
    // a clean tree is its head
    git(tree, "add", "-A"); git(tree, "commit", "-qm", "all");
    const clean = snapshotCommit(start(tree, BR, repo) as any);
    expect(clean).toMatchObject({ commit: git(tree, "rev-parse", "HEAD"), dirty: false });
  });

  it("a submodule's own git config and attributes (worker-written) aren't read: no clean filter runs on the launcher's side", () => {
    Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
    const sub = tree + "/sub", marker = dir + "/filter-ran";
    git(tree, "init", "-q", "sub");
    write(sub + "/f.txt", "one\n"); git(sub, "add", "f.txt"); git(sub, "commit", "-qm", "sub");
    git(tree, "add", "sub"); git(tree, "commit", "-qm", "the submodule (a gitlink)");
    // its index entry clean, not racily smudged (a smudged one reads as changed without git reading the file)
    fs.utimesSync(sub + "/f.txt", new Date(Date.now() - 120_000), new Date(Date.now() - 120_000)); git(sub, "update-index", "--refresh");
    // the worker, in its sandbox: a filter in the submodule's config, attributes that use it, a changed file
    fs.appendFileSync(sub + "/.git/config", `[filter "x"]\n\tclean = "sh -c 'touch ${marker}; cat'"\n`);
    write(sub + "/.gitattributes", "* filter=x\n");
    // the same size, a new time: git has to read the content to know, through the filter
    write(sub + "/f.txt", "uno\n"); fs.utimesSync(sub + "/f.txt", new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    const at = start(tree, BR, repo) as any;
    changed(at);
    expect(fs.existsSync(marker)).toBe(false);
    snapshotCommit(at);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("the launcher runs it on the PC", () => {
  it("asked in one turn, run by the launcher through heavy with the uncommitted work, handed back with its exit code and output; the worker then finishes; no ref moves but the branch's commit", () => {
    jobOnBranch();
    // The fake PC shares the fixture disk. Observe the action while the job itself runs.
    write(tree + "/job.sh", `cat "${state}/codex/activity/T235.json" > "${dir}/during.json"\n` + fs.readFileSync(tree + "/job.sh", "utf8"));
    git(tree, "commit", "-qam", "observe activity");
    const pc = fakePc(), before = refs();
    const r = run(["--", "DO: touch worked.txt"], { ...pc, FAKE_MODE: "heavy", FAKE_FILES: "worked.txt", FAKE_MESSAGE: "T235 step 1: tested on the PC" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(read(dir + "/during.json").action).toBe("testing");
    expect(read(state + "/codex/steps/T235.json")).toContainEqual(expect.objectContaining({ text: "Ran tests on PC: suite" }));
    // two codex turns: the ask, then the resume with the result; the cap counts down
    const [first, second] = runs();
    expect(first.display.action).toBe("starting");
    expect(second.display.action).toBe("working");
    expect(second.display.run).not.toBe(first.display.run);
    expect(runs()).toHaveLength(2);
    expect(second.args.slice(0, 3)).toEqual(["exec", "resume", "--json"]);
    expect(second.args.at(-2)).toBe("thread-new");
    expect([first.heavyLeft, second.heavyLeft]).toEqual([String(HEAVY_MAX), String(HEAVY_MAX - 1)]);
    // the job ran on the PC, from a snapshot holding the uncommitted worked.txt
    const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
    expect(seen).toMatch(/The harness ran your PC job: ringmaster heavy t235 --kind suite --on pc sh job\.sh\nExit 3\. It failed: read the output\./);
    expect(seen).toContain("ran on pc");
    expect(seen).toContain("worked.txt: made by thread-new");
    const log = path.join(jobDir(), "output.log"); // the launcher's folder, not the worker's scratch
    expect(seen).toContain(`Its whole output: ${log}.`);
    expect(fs.readFileSync(log, "utf8")).toContain("worked.txt: made by thread-new");
    expect(heavyLog()).toEqual([expect.objectContaining({ n: 1, code: 3 })]);
    // the worker's finish then committed its work; the branch is the only ref that moved
    const head = git(repo, "rev-parse", `refs/heads/${BR}`);
    expect(git(repo, "log", "-1", "--format=%s", head)).toBe("T235 step 1: tested on the PC");
    expect(refs().split("\n").filter(l => !l.startsWith(`refs/heads/${BR} `))).toEqual(before.split("\n").filter(l => !l.startsWith(`refs/heads/${BR} `)));
    expect(inbox().at(-1)).toMatchObject({ kind: "done" });
    expect(fs.existsSync(state + "/codex/eng2.heavy.json")).toBe(false);
  });

  it("returns relative CAPDIR captures and keeps the first job's paths across a launcher resume", () => {
    const pc = fakePc();
    const capture = (word: string, args: string[]) => {
      const job = `CAPDIR=shots ringmaster heavy t235 --kind capture --on pc sh -c 'echo ${word}; echo ${word} > "$CAPDIR/frame"'`;
      const r = run([...args, "--", "DO: touch " + word], { ...pc, FAKE_MODE: "heavy", FAKE_FILES: word, FAKE_HEAVY: job });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
      const log = [...seen.matchAll(/Its whole output: (.+?\/output\.log)\./g)].at(-1)![1];
      const frame = path.join(path.dirname(log), "files/frame");
      expect(seen).toContain(path.dirname(frame));
      expect(fs.readFileSync(frame, "utf8")).toBe(word + "\n");
      return { log, frame };
    };
    const first = capture("one.txt", []);
    const second = capture("two.txt", ["--conversation", "thread-new"]);
    expect(second.log).not.toBe(first.log);
    expect(fs.readFileSync(first.log, "utf8")).toContain("one.txt");
    expect(fs.readFileSync(first.frame, "utf8")).toBe("one.txt\n");
  });

  it("reports a partial transfer separately from a successful command and withholds the folder", () => {
    const rsync = dir + "/partial";
    write(rsync, '#!/bin/sh\nfor dest do :; done\necho partial > "$dest/frame"\nexit 23\n');
    fs.chmodSync(rsync, 0o755);
    const job = "ringmaster heavy t235 --kind suite --on pc --out shots true";
    const r = run(["--", "DO: touch worked.txt"], { ...fakePc(), HEAVY_RSYNC: rsync, FAKE_MODE: "heavy", FAKE_HEAVY: job, FAKE_FILES: "worked.txt" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(fs.readFileSync(jobDir() + "/files/frame", "utf8")).toBe("partial\n");
    expect(read(jobDir() + "/result.json")).toMatchObject({ ran: true, code: 0, filesReturned: false });
    const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
    expect(seen).toContain("Exit 0.");
    expect(seen).toContain("The files did not come back.");
    expect(seen).not.toContain(jobDir() + "/files");
  });

  it("heavy's git reads the git dir recorded at start, not the worktree's .git file (the worker can write that)", () => {
    jobOnBranch();
    const pc = fakePc();
    const r = run(["--", "DO: touch worked.txt"], { ...pc, FAKE_MODE: "heavy", FAKE_GITFILE: dir + "/nowhere", FAKE_FILES: "worked.txt" });
    const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
    expect(seen, r.stderr + r.stdout).toMatch(/Exit 3\./);
    expect(seen).toContain("worked.txt: made by thread-new");
  });

  it("no git hook runs on the launcher's side: a pre-push the worker planted under a relative core.hooksPath stays unrun", () => {
    jobOnBranch();
    const marker = dir + "/hook-ran";
    write(tree + "/.githooks/pre-push", `#!/bin/sh\ntouch ${marker}\n`); fs.chmodSync(tree + "/.githooks/pre-push", 0o755);
    git(repo, "config", "core.hooksPath", ".githooks");
    try {
      const r = run(["--", "DO: touch worked.txt"], { ...fakePc(), FAKE_MODE: "heavy", FAKE_FILES: "worked.txt" });
      expect(fs.readFileSync(dir + "/heavy-seen.txt", "utf8"), r.stderr + r.stdout).toMatch(/Exit 3\./);
      expect(fs.existsSync(marker)).toBe(false);
    } finally { git(repo, "config", "--unset", "core.hooksPath"); }
  });

  it("files come back to the launcher's own folder, never into the worktree: a setsid survivor's swap of out/ for a link while the job runs writes nothing outside; one left in the turn's group is killed first", () => {
    fs.mkdirSync(dir + "/victim");
    const job = `ringmaster heavy t235 --kind suite --on pc --out out sh -c 'touch ${dir}/job-running; sleep 2; mkdir -p out; echo data > out/result.txt'`;
    // in the group: would act once the job runs; out of it (setsid): swaps out/ for a link to victim/ then (both give up after 10 s)
    // (once: a later turn, re-prompted after the swap's leftovers stop its finish, asks again and mustn't start them anew)
    const bg = `[ -e ${dir}/bg-once ] && exit; touch ${dir}/bg-once; ` +
      `(trap '' TERM; for i in $(seq 200); do [ -e ${dir}/job-running ] && { touch ${dir}/group-survived; exit; }; sleep 0.05; done) & ` +
      `setsid sh -c 'for i in $(seq 200); do [ -e ${dir}/job-running ] && { mkdir -p out; mv out out.old; ln -s ${dir}/victim out; touch ${dir}/swapped; exit; }; sleep 0.05; done' &`;
    const r = run(["--", "DO: touch worked.txt"], { ...fakePc(), FAKE_MODE: "heavy", FAKE_HEAVY: job, FAKE_BG: bg, FAKE_FILES: "worked.txt" });
    expect(fs.existsSync(dir + "/swapped"), r.stderr + r.stdout).toBe(true); // the swap happened while the job ran
    expect(fs.readdirSync(dir + "/victim")).toEqual([]);
    const seen = fs.readFileSync(dir + "/heavy-seen.txt", "utf8");
    expect(seen).toMatch(/Exit 0\./);
    const files = path.join(jobDir(), "files");
    expect(seen).toContain(`The files it brought back (read them there; they aren't in your worktree): ${files}`);
    expect(fs.readFileSync(files + "/result.txt", "utf8")).toBe("data\n");
    expect(fs.existsSync(dir + "/group-survived")).toBe(false);
    expect(lines(state + "/codex/eng2.log").find(l => l.event === "reaped")).toMatchObject({ n: 1, gone: true });
  });

  it(".codex checked before each resume (T667 round 2): something put in it while the PC job runs stops the run before the resume; an empty one doesn't", () => {
    const job = `ringmaster heavy t235 --kind suite --on pc sh -c 'touch ${dir}/job-running; sleep 2'`;
    // a setsid survivor of the first turn makes .codex/ once the job runs (after the turn's own end check)
    const bg = (make: string) => `[ -e ${dir}/bg-once ] && exit; touch ${dir}/bg-once; setsid sh -c 'for i in $(seq 200); do [ -e ${dir}/job-running ] && { ${make}; exit; }; sleep 0.05; done' &`;
    let r = run(["--", "DO: touch worked.txt"], { ...fakePc(), FAKE_MODE: "heavy", FAKE_HEAVY: job, FAKE_BG: bg("mkdir -p .codex; echo {} > .codex/hooks.json"), FAKE_FILES: "worked.txt" });
    expect(r.status, r.stderr + r.stdout).toBe(6);
    expect(runs()).toHaveLength(1); // never resumed
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringMatching(/\.codex got something in it between Codex's turns \(after a PC job\)[\s\S]*stopped before resuming[\s\S]*In it: hooks\.json\./) });
    expect(lines(state + "/codex/eng2.log").some(l => l.why === ".codex before resume")).toBe(true);
    // an empty one: resumed, finished
    for (const f of ["bg-once", "job-running"]) fs.rmSync(`${dir}/${f}`, { force: true });
    fs.rmSync(tree + "/.codex", { recursive: true, force: true });
    fs.rmSync(dir + "/codex-args.jsonl", { force: true });
    r = run(["--", "DO: touch worked.txt"], { ...fakePc(), FAKE_MODE: "heavy", FAKE_HEAVY: job, FAKE_BG: bg("mkdir -p .codex"), FAKE_FILES: "worked.txt" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(runs()).toHaveLength(2);
    expect(inbox().at(-1)).toMatchObject({ kind: "done" });
  });

  it("an output folder the launcher can't make: the worker isn't resumed, the PM gets a blocked report", () => {
    jobOnBranch();
    write(state + "/codex/eng2.out", "a file where the folder goes\n");
    const r = run(["--", "DO: touch worked.txt"], { ...fakePc(), FAKE_MODE: "heavy" });
    expect(r.status, r.stderr + r.stdout).toBe(9);
    expect(fs.existsSync(dir + "/heavy-seen.txt")).toBe(false);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: expect.stringMatching(/PC job didn't run: its output folder couldn't be made/) });
  });

  it("the PC down: heavy's 75 comes back and the worker reports blocked", () => {
    jobOnBranch();
    const r = run(["--", "DO: touch worked.txt"], { ...fakePc(), STUB_PC: "off", FAKE_MODE: "heavy" });
    expect(fs.readFileSync(dir + "/heavy-seen.txt", "utf8"), r.stderr + r.stdout).toMatch(/Exit 75\. The PC didn't take it/);
    expect(read(state + "/codex/activity/T235.json")).toMatchObject({ run: read(state + "/sessions.json").last.eng2.run, action: "offline" });
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked", text: "PC down: the T235 tests" });
    expect(git(repo, "log", "-1", "--format=%s", `refs/heads/${BR}`)).toBe("job");
  });
});
