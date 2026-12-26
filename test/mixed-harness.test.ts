// T678. One machine, one fake PC and two scratch projects. Deliberately reuse
// names, job labels and card IDs. No provider login or real board.
import { execFileSync, fork, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { expect, it, vi } from "vitest";
import { pmConfigOf, resolveWorkerHarness } from "../core/pm-config.mjs";
import { rowsScanner } from "../core/board/usage-days.mjs";
import { localDate, machine } from "../core/board/usage-collect.mjs";
import { CORE, dir, lines, read, repo, write } from "./helpers/agy-member";
import { cenv, fakePc, git } from "./helpers/codex-member";

const client = __dirname + "/helpers/mixed-worker.cjs";
const text = (f: string) => fs.readFileSync(f, "utf8");
const linesOfLog = (slot: string) => fs.existsSync(slot + ".log") ? text(slot + ".log") : "";
const stateOf = (name: string) => dir + "/states/" + name;

function boardRequest(board: ChildProcess, request: object | string) {
  return new Promise<unknown[]>((resolve, reject) => {
    board.once("message", resolve);
    board.once("exit", code => reject(new Error("Board exited before replying, code " + code)));
    board.send(request);
  });
}

function project(name: string, model: string, workerHarness: string, jobs: [string, string][], offset: number) {
  const root = dir + "/" + name, dataDir = root + "/.ringmaster", state = stateOf(name);
  if (root !== repo) {
    git(dir, "init", "-q", "-b", "main", root);
    write(root + "/.gitignore", ".ringmaster/\n");
    git(root, "add", ".");
    git(root, "commit", "-qm", "start");
  }
  const pm = { harness: "claude", model };
  write(dataDir + "/settings.json", { pm, workerHarness });
  write(dataDir + "/config.json", { name, dataDir: ".ringmaster", pool: jobs.length });
  expect(pmConfigOf(dataDir, {})).toEqual(pm);
  const workers = jobs.map(([job, cardAgent], i) => {
    const member = "eng" + (i + 1), id = "T" + (234 + i);
    const { agent, source } = resolveWorkerHarness({ dataDir, machine: {}, cardAgent });
    expect(source).toBe(cardAgent ? "card" : workerHarness === "pm" ? "pm" : "setting");
    expect(agent).toBe(i === 0 ? "claude" : "codex");
    const session = name + "-" + member, tree = root + "-team/" + member;
    const branch = "feature/" + id.toLowerCase() + "-" + job + (name === "trial" ? "-trial" : ""), task = "tasks/" + id + "-" + job + ".md";
    if (!fs.existsSync(tree)) git(root, "worktree", "add", "-q", "-b", branch, tree, "main");
    write(dataDir + "/" + task, "# " + id + ": " + (job === "x" ? "Export CSV" : job) + "\n");
    write(tree + "/job.sh", `test "$HEAVY_MACHINE" = pc || exit 1\necho result-${session}\n`);
    git(tree, "add", "job.sh");
    git(tree, "commit", "-qm", job);
    const log = dir + "/clients/" + session;
    fs.mkdirSync(log, { recursive: true });
    return { name, root, state, member, tree, branch, task, id, agent, session, log, input: 10000 + offset + i };
  });
  write(dataDir + "/taken.json", workers.map(({ id }) => ({ id })));
  write(dataDir + "/team-status.json", { people: workers.map(w => ({ who: w.member + " (eng)", now: w.id + " started" })), done: [] });
  fs.mkdirSync(dataDir + "/inbox", { recursive: true });
  write(state + "/sessions.json", { members: workers.map(w => ({ name: w.member, tree: w.tree, slot: true })), last: {} });
  return workers;
}

it("isolates five concurrent workers across mixed slots and projects", async () => {
  const workers = [...project("proj", "opus", "pm", [["docs", ""], ["x", "codex"], ["calendar", "codex"]], 100),
    ...project("trial", "sonnet", "codex", [["docs", "claude"], ["x", ""]], 200)];
  const now = Date.now(), home = dir + "/home";
  const env = cenv({ ...fakePc(), RINGMASTER_STATE_ROOT: dir + "/states", FAKE_TIME: new Date(now).toISOString(), FAKE_CORE: CORE });
  const active: ChildProcess[] = [];
  const runs: Promise<unknown>[] = [];
  let board: ChildProcess | undefined;
  try {
    // Register in order, as separate slot assignments. No worker can leave its
    // first turn until every slot is live and all five notes have been sent.
    for (const w of workers) {
      const { state, member, tree, branch, task, session, log } = w;
      const cmd = w.agent === "claude" ? ["node", client] : ["node", CORE + "/codex-member.mjs", "run",
        "--name", member, "--branch", branch, "--task", task, "--", "DO: touch worked.txt"];
      const slot = state + "/slots/" + member;
      const slotEnv = { ...env, RINGMASTER_PROJECT: w.root, RINGMASTER_STATE: state,
        FAKE_DIR: log, FAKE_SESSION: session, FAKE_INPUT: String(w.input), FAKE_MIXED: "1",
        FAKE_MODE: "heavy", FAKE_HEAVY: "ringmaster heavy mixed --kind suite --on pc sh job.sh",
        // The resumed client has a fresh in-memory list of edits. Finish with the first turn's file.
        FAKE_FILES: "worked.txt", FAKE_MESSAGE: w.id + ": " + task };
      execFileSync("node", [CORE + "/slots.mjs", "assign", member, tree, branch, task, session, "", "--", ...cmd],
        { cwd: tree, env: slotEnv });
      const child = spawn("bash", [CORE + "/slot.sh", state + "/slots", member, session, w.root],
        { cwd: tree, env: slotEnv, detached: true });
      active.push(child);
      let output = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", d => output += d);
      runs.push(once(child, "close"));
      await vi.waitFor(() => {
        expect(linesOfLog(slot), output).not.toContain(" exit ");
        expect(child.exitCode, output).toBeNull();
        expect(fs.existsSync(log + "/ready") && read(state + "/sessions.json").last[member]?.session === session, output).toBe(true);
      }, { timeout: 12000 });
    }
    // One board process stays rooted in proj. Trial must resolve via stateFor.
    board = fork(__dirname + "/helpers/mixed-board.mjs", [], { execArgv: [], cwd: repo, env: { ...env, RINGMASTER_STATE: stateOf("proj") } });
    const deliveries = await boardRequest(board, workers.map(({ root, id, session }) => ({ root, id, session })));
    expect(deliveries).toHaveLength(workers.length);
    for (const [i, w] of workers.entries()) {
      const note = lines(w.root + "/.ringmaster/inbox/" + w.member + ".jsonl").find(l => l.cardNote);
      expect(note).toMatchObject({ branch: read(w.state + "/sessions.json").last[w.member].branch });
      expect(deliveries[i]).toMatchObject({ error: "", input: w.input, state: { member: w.member, state: "working", onCard: true } });
    }
    for (const w of workers) write(w.log + "/go", "");
    await vi.waitFor(() => {
      for (const w of workers) expect(linesOfLog(w.state + "/slots/" + w.member), w.session).toContain(" exit ");
    }, { timeout: 60000 });
    const threads = await boardRequest(board, "threads");
    expect(threads).toHaveLength(workers.length);
    for (const [i, w] of workers.entries()) {
      const { log, member, session, agent } = w;
      expect(linesOfLog(w.state + "/slots/" + member), session).toMatch(/ exit 0\s*$/);
      const claude = agent === "claude";
      const notes = claude ? text(log + "/notes") : lines(log + "/codex-hooks.jsonl")
        .map(h => h.o.hookSpecificOutput?.additionalContext ?? h.o.reason ?? "").join("\n");
      const result = text(log + (claude ? "/result" : "/heavy-seen.txt"));
      expect(notes.match(/note-\w+-eng\d+/g), session).toEqual(["note-" + session]);
      expect(result.match(/result-\w+-eng\d+/g), session).toEqual(["result-" + session]);
      expect(threads[i]).toMatchObject([{ text: "note-" + session, member, status: "sent" }]);
      if (!claude) {
        const turns = lines(log + "/codex-args.jsonl");
        expect(turns).toHaveLength(2);
        expect(turns[1].args.at(-2)).toBe(session);
        expect(result).toContain("Exit 0");
        expect(lines(w.root + "/.ringmaster/inbox/" + member + ".jsonl").at(-1)).toMatchObject({ kind: "done", branch: w.branch });
      }
    }

    const days = dir + "/days";
    const scanner = rowsScanner({ projects: [workers[0], workers.at(-1)!], stateOf, dir: days,
      m: machine({ home, env: { RINGMASTER_STATE_ROOT: env.RINGMASTER_STATE_ROOT } }) });
    await scanner.scan(now);
    await scanner.scan(now);
    const rows = read(days + "/" + localDate(now) + ".json").rows;
    expect(rows).toHaveLength(workers.length);
    for (const { name, member, session, agent, input } of workers) {
      expect(rows.find(r => r.session === session), session).toMatchObject({
        project: name, member, session, agent, replies: 1, tokens: { input: input - 9000, cacheRead: 9000, output: 10 },
      });
    }
  } finally {
    board?.kill();
    // slot.sh keeps waiting for work. Stop each private loop and its polling child.
    for (const child of active) if (child.pid && child.exitCode === null) process.kill(-child.pid, "SIGTERM");
    await Promise.all(runs);
    // Both repositories, their worktrees and all machine state are under dir.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 });
    for (const w of workers) expect(fs.existsSync(w.tree) || fs.existsSync(w.root)).toBe(false);
  }
}, 100000);
