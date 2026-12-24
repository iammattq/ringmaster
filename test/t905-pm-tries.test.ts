// T905: four fixes so the PM stops losing tries (the PM review after v0.65.0). One describe per item of the brief.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, data, dir, env, git, guard, read, repo, state, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const node = (script: string, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: env({ ...PM, HEAVY_LOCK_DIR: dir + "/locks" }), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout, err: r.stderr }; };
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}\n\nTouches: ${touches}\n`);

describe("1: reviewed names what the look will refuse", () => {
  const tree = () => repo + "-t5";
  const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
  const commit = (file: string, s: number, msg: string) => {
    write(`${tree()}/${file}`, msg);
    execFileSync("git", ["-C", tree(), "add", "-A"]);
    execFileSync("git", ["-C", tree(), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", msg], { env: { ...process.env, GIT_AUTHOR_DATE: at(s).toISOString(), GIT_COMMITTER_DATE: at(s).toISOString() } });
  };
  const shot = (name: string, s: number) => { const f = data(`tasks/reports/T5/${name}`); write(f, "x"); fs.utimesSync(f, at(s), at(s)); };
  const reviewed = () => node("reviewed", "t5-card", git("rev-parse", "t5-card").trim());
  beforeEach(() => {
    git("init", "-q", "-b", "main");
    write(repo + "/.gitignore", ".ringmaster/\n"); write(repo + "/bin/ringmaster", "x");
    git("add", "-A"); git("commit", "-qm", "start");
    git("worktree", "add", "-q", tree(), "-b", "t5-card");
    write(data("taken.json"), [{ id: "T5", tier: "H", agent: "claude", text: "x", at: "t" }]);
  });
  it("names the frames the look would refuse as too old, and records the review all the same", () => {
    commit("core/board/server.mjs", 10, "T5: the server");
    commit("board/src/Card.tsx", 100, "T5: the card is taller");
    shot("card-dark-after.png", 50); shot("card-dark-before.png", 50); shot("card-light-after.png", 200);
    const r = reviewed();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("reviewed: t5-card at ");
    expect(r.out).toContain("1 of T5's captures");
    expect(r.out).toContain("which touches board/src/Card.tsx, a file the page loads. Retake: card-dark-after.png.");
    expect(read(state + "/reviewed.json")["t5-card"].head).toBe(git("rev-parse", "t5-card").trim());
    shot("card-dark-after.png", 150);
    expect(reviewed().out).not.toContain("captures");
  });
  it("reads the branch when no worktree has it checked out", () => {
    commit("board/src/Card.tsx", 100, "T5: the card"); shot("card-after.png", 50);
    git("worktree", "remove", "--force", tree());
    expect(reviewed().out).toContain("Retake: card-after.png.");
  });
  it("holds them to looks add's own rule: a file the page loads outside board/, never site/ alone; elsewhere any commit", () => {
    commit("core/board/server.mjs", 10, "T5: the server"); shot("card-after.png", 50);
    commit("site/index.html", 100, "T5: the site");
    expect(reviewed().out).not.toContain("captures");
    commit("package.json", 110, "T5: the version");
    expect(reviewed().out).toContain("which touches package.json, a file the page loads. Retake: card-after.png.");
    execFileSync("git", ["-C", tree(), "rm", "-q", "core/board/server.mjs"]); commit("src/game.ts", 120, "T5: the game");
    expect(reviewed().out).toContain("older than t5-card's head commit. Retake: card-after.png.");
  });
  it("an S batch has no look, so nothing is said of its pictures", () => {
    write(data("taken.json"), [{ id: "T5", tier: "S", agent: "claude", text: "x", at: "t" }]);
    commit("board/src/Card.tsx", 100, "T5: the card"); shot("card-after.png", 50);
    expect(reviewed().out).not.toContain("captures");
  });
  it("says when the safety review at that head is missing, and nothing when none is needed", () => {
    commit("core/tool-guard.mjs", 100, "T5: the guard");
    const sha = git("rev-parse", "t5-card").trim(), r = reviewed();
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`no safety review is recorded at ${sha.slice(0, 10)}`);
    expect(r.out).toContain("ringmaster security-review T5\n");
  });
  it("says neither when neither is so", () => {
    commit("board/src/Card.tsx", 100, "T5: the card");
    expect(reviewed().out).not.toMatch(/captures|safety review/);
  });
});

describe("2: the PM never moves into the data folder", () => {
  const run = (command: string, extra: Record<string, string> = PM, cwd = repo, input = {}) => {
    const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command, ...input }, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecisionReason ?? "" : "";
  };
  // the data folder is private/ in the projects that lost tries
  beforeEach(() => { write(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "private" }); fs.mkdirSync(repo + "/private/tasks", { recursive: true }); });
  it("alone or chained, by any path to it: refused, naming git -C private and absolute paths", () => {
    for (const c of ["cd private", "cd private && git add -A && git commit -m x", "cd ./private/ && ls", `cd ${repo}/private; git status`, `cd ${repo} && cd private && git log`, `cd "private" && ls`, "ls && cd private", "pushd private", "if true; then cd private; fi", "cat > /tmp/x.md <<'EOF' &&\nx\nEOF\ncd private && ls", "cd private && ringmaster ask '{}'; ls", `cd "$PWD/private" && ls`, `cd core; cd \${PWD}/../private`]) {
      const why = run(c);
      expect(why, c).toContain("git -C private");
      expect(why, c).toContain(`${repo}/private`);
    }
  });
  it("a quoted path with a space, and one from $HOME, is read as the shell reads it", () => {
    const spaced = dir + "/my project";
    write(spaced + "/.ringmaster/config.json", { name: "proj", dataDir: "private" }); fs.mkdirSync(spaced + "/private", { recursive: true });
    for (const c of [`cd "${spaced}/private" && ls`, `cd ${spaced.replace(/ /g, "\\ ")}/private`]) expect(run(c, { ...PM, RINGMASTER_PROJECT: spaced }, spaced), c).toContain("git -C private");
    expect(run('cd "$HOME/private" && ls', { ...PM, HOME: repo })).toContain("git -C private");
  });
  it("a Codex PM's call is read from its own folder", () => {
    const why = (workdir: string) => run("cd ../private && ls", { ...PM, RINGMASTER_PM_HARNESS: "codex" }, repo, { workdir });
    fs.mkdirSync(repo + "/core/deep/private", { recursive: true }); fs.mkdirSync(repo + "/core/deep/x", { recursive: true });
    expect(why("core")).toContain("git -C private");
    expect(why("core/deep/x")).toBe("");
  });
  it("a folder of the same name elsewhere passes, also after a move the line doesn't show; a full path is still seen", () => {
    for (const c of ["mkdir -p /tmp/nx905/private && cd /tmp/nx905 && cd private", 'cd "$tmp" && cd private', "cd - && cd private", "cd && cd private"]) expect(run(c), c).toBe("");
    expect(run(`cd "$tmp" && cd ${repo}/private`)).toContain("git -C private");
  });
  it("a PM's sub-agent, whose shell goes back by itself, isn't refused", () => {
    const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", agent_id: "a1", tool_input: { command: "cd private && ls" }, cwd: repo }), env: env({ RINGMASTER_PC: "pc", ...PM }), encoding: "utf8" });
    expect(r.stdout).not.toContain("git -C private");
  });
  it("a shell already in it is told the way back", () => {
    const why = run("cd private && ls", PM, repo + "/private");
    expect(why).toContain(`It is there now: go back with cd ${repo}.`);
    expect(run("cd private && ls")).not.toContain("It is there now");
  });
  it("a move that leaves the shell where it was passes, as the refusal offers", () => {
    for (const c of [`(cd ${repo}/private && git status)`, "ls $(cd private && ls)", "bash -c 'cd private && ls'"]) expect(run(c), c).toBe("");
  });
  it("words that only mention it, another folder, and git -C private pass", () => {
    for (const c of ["git -C private status", `ls ${repo}/private`, `echo "cd private"`, "grep -rn 'cd private' core", "cat > /tmp/x.md <<'EOF'\ncd private && ls\nEOF", "cd core && ls", `cd ${repo} && git status`, "cd /tmp/private-notes && ls"]) expect(run(c), c).not.toContain("git -C private");
  });
  it("a member's cd isn't refused", () => {
    expect(run(`cd ${repo}/private && ls`, { RINGMASTER_SLOT: "eng2" })).toBe("");
  });
});

describe("3: --file and the usage of answer", () => {
  const DECIDE = { id: "D-T1a", title: "Which colour for the header?", q: "It's two colours: which one?", rec: "Blue", options: ["Blue", "Red"], newBecause: "no colour is settled" };
  const file = () => dir + "/item.json";
  const posted = () => { const q = read(data("decisions.json")); for (const k of ["decide", "look", "run"]) for (const x of q[k] ?? []) delete x.asked; return q; };
  it("ask: a file posts what the same JSON inline does", () => {
    const inline = node("ask", JSON.stringify(DECIDE)), one = posted();
    expect(inline.code, inline.err).toBe(0);
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    write(file(), DECIDE);
    const r = node("ask", "--file", file());
    expect([r.code, r.out]).toEqual([0, inline.out]);
    expect(posted()).toEqual(one);
    expect(one.decide).toHaveLength(1);
  });
  it("looks add: a file gives what the same JSON inline does, its refusals too", () => {
    const look = { id: "L-T1", title: "The header", what: "The new header", branch: "feature/none", screenshot: "gone.png", target: "gone-before.png" };
    write(file(), look);
    const inline = node("looks", "add", JSON.stringify(look)), r = node("looks", "add", "--file", file());
    expect(inline.err).toContain("branch feature/none not found");
    expect(r).toEqual(inline);
  });
  it.each([["ask", []], ["looks", ["add"]]])("%s: a file that isn't there, isn't JSON, or comes with inline JSON is named", (script, pre) => {
    const say = (...a: string[]) => node(script as string, ...pre as string[], ...a);
    expect(say("--file", dir + "/none.json")).toMatchObject({ code: 2, err: expect.stringContaining(`${dir}/none.json`) });
    write(file(), "{ not json");
    expect(say("--file", file())).toMatchObject({ code: 2, err: expect.stringMatching(/item\.json isn't valid JSON/) });
    expect(say("--file")).toMatchObject({ code: 2, err: expect.stringContaining("--file") });
    expect(say("{}", "--file", file())).toMatchObject({ code: 2, err: expect.stringContaining("not both") });
  });
  it("answer takes an answer that starts with a dash", () => {
    write(data("decisions.json"), { decide: [DECIDE], look: [], run: [] });
    const r = node("answer", "D-T1a", "-v2 is fine");
    expect(r.code, r.err).toBe(0);
    expect(read(data("decisions.json")).decide).toHaveLength(0);
  });
  it("answer with no id, an unknown flag or too many words prints its usage: what it clears, and --hold", () => {
    write(data("decisions.json"), { decide: [DECIDE], look: [], run: [] });
    for (const a of [[], ["--help"], ["--id", "D-T1a"], ["D-T1a", "Blue", "please"], ["--hold"]]) {
      const r = node("answer", ...a);
      expect(r.code, a.join(" ")).toBe(2);
      for (const w of ["usage: ringmaster answer <id>", "takes the item off the board", "decided.md", 'ringmaster answer --hold <id> "<why>"']) expect(r.err, a.join(" ")).toContain(w);
    }
    expect(read(data("decisions.json")).decide).toHaveLength(1);
  });
});

describe("4: the idle alarm rings only beside a card that can start", () => {
  const queued = (id: string, extra: object = {}) => ({ id, text: "y", at: ago(100), category: "feature", ...extra });
  // taken just now: one nobody is on for a while has an alarm of its own (T784)
  const taken = (...ids: string[]) => write(data("taken.json"), ids.map(id => ({ id, text: "x", at: ago(6), category: "feature", tier: "H" })));
  const hold = (reason: string, after: string[] = []) => ({ hold: { reason, at: ago(60), ...(after.length ? { after } : {}) } });
  const idle = () => {
    write(data("team-status.json"), { updated: new Date().toISOString(), done: [], people: [{ who: "PM" }, { who: "eng1" }, { who: "eng2" }] });
    write(state + "/queue-watch.json", { idleSince: { eng1: Date.now() - 25 * 60_000, eng2: Date.now() - 30 * 60_000 }, at: Date.now() });
  };
  const ring = () => { idle(); return node("checkin", "--ring").out; };
  const line = () => { idle(); return node("checkin").out; };
  const four = ["T30", "T31", "T32", "T33"];
  const startable = queued("T22", { tier: "V", ...hold("step 3 of 5") });
  beforeEach(() => { brief("T20", "core/next.mjs"); brief("T21", "core/next.mjs"); brief("T22", "board/src/b.tsx"); for (const id of four) brief(id, `doorbell/${id}.sh`); });

  it("quiet beside cards held by the harness room, an overlap, the designer's answer and a release, and says why in one line", () => {
    taken("T20", ...four);
    brief("T20", "core/next.mjs, board/src/c.tsx"); brief("T23", "bin/x"); brief("T24", "board/src/c.tsx");
    write(data("next.json"), [queued("T21", { tier: "H", ...hold("its file is busy", ["T20"]) }), queued("T23", { tier: "H", ...hold("the line is full", ["T30"]) }), queued("T24", { tier: "V", ...hold("after T20's change", ["T20"]) }),
      queued("T25", hold("waits for the designer on D-T25a")), queued("T26", hold("waits for v1.2.0"))]);
    expect(ring()).toBe("");
    const said = line().split("\n").filter(l => l.startsWith("idle: "));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^idle: eng1, eng2; every waiting card is held by a real limit: /);
    for (const w of ["T21", "T23", "four harness cards", "T24", "same board/src/c.tsx as T20"]) expect(said[0]).toContain(w);
    expect(line()).not.toContain("idle: ");
    expect(guard({})).not.toContain("idle while");
  });
  it("a done harness card is no limit: a card sharing its file can stack on it", () => {
    taken("T20"); brief("T24", "core/next.mjs");
    write(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(5), kind: "done", text: "T20: built", branch: "t20-work" }) + "\n");
    write(data("next.json"), [queued("T24", { tier: "H", ...hold("step 2 of 5") })]);
    expect(ring()).toContain("idle over 20 min");
    expect(guard({})).toContain("T24 (");
  });
  it("a card with no hold rings once a limit holds the rest, and not again as limits come and go", () => {
    taken("T20"); brief("T24", "core/next.mjs");
    const t24 = queued("T24", { tier: "V", ...hold("after T20's change", ["T20"]) }), t29 = queued("T29", { tier: "V" });
    idle();
    const again = () => node("checkin", "--ring").out; // the same members, idle since the same time
    write(data("next.json"), [t24, t29]);
    expect(again()).toContain("T29 · no hold");
    expect(again()).not.toContain("idle over 20 min");
    write(data("next.json"), [startable, t29]);
    expect(again()).toContain("T22 · step 3 of 5");
    write(data("next.json"), [startable, t24, t29]);
    expect(again()).not.toContain("idle over 20 min");
    write(data("next.json"), [t24, t29]);
    expect(again()).not.toContain("idle over 20 min");
  });
  it("rings with one startable card beside them", () => {
    taken("T20", ...four);
    write(data("next.json"), [queued("T21", { tier: "H", ...hold("its file is busy", ["T20"]) }), startable]);
    expect(ring()).toContain("alarm: eng1, eng2 idle over 20 min");
    const why = guard({});
    expect(why).toContain('T22 ("step 3 of 5": no --after)');
    expect(why).not.toContain("T21 (");
  });
  it("the Stop check leaves a card with no --after alone while a real limit holds it", () => {
    taken("T20");
    write(data("next.json"), [queued("T24", { tier: "V", ...hold("step 2 of 5") })]);
    brief("T24", "core/next.mjs");
    idle();
    expect(guard({})).not.toContain("idle while");
    taken();
    expect(guard({})).toContain('T24 ("step 2 of 5": no --after)');
  });
  it("a limit that ends rings: the running card finished, or the blocker's done that the card stacks on", () => {
    taken("T20");
    write(data("next.json"), [queued("T24", { tier: "V", ...hold("after T20's change", ["T20"]) })]);
    brief("T24", "core/next.mjs");
    expect(ring()).toBe("");
    write(data("inbox/eng5.jsonl"), JSON.stringify({ at: ago(5), kind: "done", text: "T20: built", branch: "t20-work" }) + "\n");
    expect(ring()).toContain("idle over 20 min");
  });
  it("a running card's stacked branch doesn't count its base's files", () => {
    const commit = (branch: string, from: string, f: string) => { git("checkout", "-q", "-b", branch, from); write(`${repo}/${f}`, branch); git("add", f); git("commit", "-qm", branch); };
    git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "start");
    commit("t40-base", "main", "core/base.mjs"); commit("t20-top", "t40-base", "core/top.mjs");
    git("config", "branch.t20-top.ringmasterBase", "t40-base"); git("checkout", "-q", "main");
    write(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", codes: ["T20"], member: "eng3", branch: "t20-top", at: ago(6) }) + "\n");
    taken("T20"); brief("T20", "docs/x.md"); idle();
    for (const [file, rings] of [["core/base.mjs", true], ["core/top.mjs", false]] as const) {
      brief("T24", file); write(data("next.json"), [queued("T24", { tier: "V", ...hold(`step 2, ${file}`) })]);
      expect(guard({}).includes("T24 ("), file).toBe(rings);
    }
  });
  it("two cards naming one folder, or two patterns, share no file: it rings", () => {
    // two harness patterns do hold a card: its take is refused for them (T934)
    for (const [theirs, mine] of [["core/", "core/"], ["core/**", "core/**"], ["board/src/*.ts", "board/src/*.css"]]) {
      taken("T20"); brief("T20", theirs); brief("T24", mine);
      write(data("next.json"), [queued("T24", { tier: "V", ...hold(`step 2 of 5, ${mine}`) })]);
      expect(ring()).toContain("idle over 20 min");
      expect(guard({})).toContain("T24 (");
    }
  });
  it("a card that waits only on another's code still rings", () => {
    taken("T20");
    write(data("next.json"), [queued("T22", { tier: "V", ...hold("needs T20's code", ["T20"]) })]);
    expect(ring()).toContain("idle over 20 min");
  });
});
