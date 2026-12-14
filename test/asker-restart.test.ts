import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answer, asksFile, LOCK_STALE_MS, sessionsFile, startAsker, sweepAskers } from "../core/asker.mjs";
import { projectPaths } from "../core/paths.mjs";
import { proc } from "../core/proc.mjs";
import { questionsFor } from "../core/board/questions.mjs";
import { savesFile } from "../core/knowledge.mjs";

let dir: string, p: ReturnType<typeof projectPaths>;
const job = { id: "Q1", thread: "Q1", text: "Why?" };
const fake = vi.fn((..._args: any[]) => ({ unref() {} }));
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t703-"));
  p = projectPaths(dir);
  fs.mkdirSync(p.data);
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
  vi.stubEnv("INVOCATION_ID", "board");
  fs.symlinkSync("/bin/ps", path.join(dir, "ps"));
  vi.stubEnv("PATH", dir);
  fake.mockClear();
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

it("moves the detached job to its own user scope with a safe unit name", async () => {
  fs.writeFileSync(path.join(dir, "systemd-run"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$0.args"\nfor file do :; done\n/bin/rm "$file"\n', { mode: 0o755 });
  const done = new Promise(resolve => {
    startAsker({ ...p, name: ".my app" }, { ...job, id: "Q1!" }, { spawn: (...args) => {
      if (args[0] === process.execPath) return fake(...args);
      const child = spawn(...args);
      child.on("close", resolve);
      return child;
    } });
  });
  expect(await done).toBe(0);
  expect(fake).not.toHaveBeenCalled();
  expect(fs.readFileSync(path.join(dir, "systemd-run.args"), "utf8").trim().split("\n")).toEqual([
    "--user", "--scope", "--unit", expect.stringMatching(/^ringmaster-_my_app-asker-Q1_-\d+$/),
    "--", process.execPath, expect.stringContaining("/asker.mjs"), "run", expect.stringContaining("/Q1!-"),
  ]);
});

it("falls back immediately when systemd-run exits 1 without a worker", async () => {
  fs.writeFileSync(path.join(dir, "systemd-run"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const file = startAsker(p, job, { spawn: (...args) => args[0] === "systemd-run" ? spawn(...args) : fake(...args) });
  await vi.waitFor(() => expect(fake).toHaveBeenCalledExactlyOnceWith(process.execPath,
    [expect.stringContaining("/asker.mjs"), "run", file], expect.objectContaining({ detached: true, stdio: "ignore" })));
  expect(fs.readFileSync(path.join(path.dirname(file), "asker.log"), "utf8")).toContain("Q1: systemd-run exited (1) without a pid, starting detached");
});

it("launches Node directly without systemd-run or outside the service", () => {
  startAsker(p, job, { spawn: fake });
  fs.writeFileSync(path.join(dir, "systemd-run"), "", { mode: 0o755 });
  vi.stubEnv("INVOCATION_ID", "");
  startAsker(p, job, { spawn: fake });
  for (const [bin, , opts] of fake.mock.calls) {
    expect(bin).toBe(process.execPath);
    expect(opts).toMatchObject({ detached: true, stdio: "ignore" });
  }
});

it.each(["SIGTERM", "SIGINT"] as const)("records the worker pid and leaves evidence on %s", async signal => {
  const file = startAsker(p, job, { spawn: fake });
  // Hold the thread so the real worker waits without calling Claude.
  fs.mkdirSync(path.join(path.dirname(file), "Q1.lock"));
  const [, args, opts] = fake.mock.calls[0];
  const child = spawn(process.execPath, args, opts);
  const done = new Promise(resolve => child.on("close", resolve));
  try {
    await vi.waitFor(() => expect(read(file).pid).toBe(child.pid), { timeout: 5000 });
    expect(read(file).start).toBe(proc.start(child.pid));
    child.kill(signal);
    expect(await done).toBe(signal === "SIGTERM" ? 143 : 130);
    expect(read(file).pid).toBe(child.pid);
    expect(fs.readFileSync(path.join(path.dirname(file), "asker.log"), "utf8")).toContain(`Q1: killed (${signal})`);
  } finally { child.kill("SIGKILL"); }
});

function leftover(extra = {}) {
  const file = startAsker(p, { ...job, ...extra }, { spawn: fake });
  const lock = path.join(path.dirname(file), "Q1.lock");
  fs.mkdirSync(lock);
  fake.mockClear();
  return { file, lock };
}
const gone = 2147483647;

it("retries a dead pid once, then fails the question and releases its lock", () => {
  const { file, lock } = leftover({ pid: gone, brainstorm: true });
  sweepAskers(p, { spawn: fake });
  expect(fs.existsSync(lock)).toBe(false);
  expect(read(file)).toEqual({ ...job, project: dir, retry: 1, brainstorm: true });
  sweepAskers(p, { spawn: fake });
  expect(fake).toHaveBeenCalledTimes(1);
  fs.mkdirSync(lock);
  fs.writeFileSync(file, JSON.stringify({ ...read(file), pid: gone }));
  sweepAskers(p, { spawn: fake });
  expect(fake).toHaveBeenCalledTimes(1);
  expect(read(p.questionAnswers).Q1).toMatchObject({ failed: true, text: "The answer was lost: ask again" });
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(lock)).toBe(false);
});

it("retries a reused pid and clears the previous worker's start time", () => {
  // Darwin needs ps on the isolated PATH to check the worker's start time.
  expect(spawnSync("ps", ["-p", String(process.pid)]).status).toBe(0);
  const { file } = leftover({ pid: process.pid, start: "1" });
  sweepAskers(p, { spawn: fake });
  expect(fake).toHaveBeenCalledTimes(1);
  expect(read(file)).toEqual({ ...job, project: dir, retry: 1 });
});

it("leaves a live pid alone even after a day", () => {
  const { file, lock } = leftover({ pid: process.pid, start: proc.start(process.pid) });
  sweepAskers(p, { spawn: fake, now: Date.now() + 90_000_000 });
  expect(fake).not.toHaveBeenCalled();
  expect(read(file).pid).toBe(process.pid);
  expect(fs.existsSync(lock)).toBe(true);
});

it("never replays an answer saved just before death or removes a sibling's lock", () => {
  const { file, lock } = leftover({ pid: gone, locked: false });
  fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: { text: "Saved" } }));
  sweepAskers(p, { spawn: fake });
  expect(fake).not.toHaveBeenCalled();
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(lock)).toBe(true);
  expect(read(p.questionAnswers).Q1.text).toBe("Saved");
});

it("preserves a replacement thread lock taken over during board downtime", () => {
  const { lock } = leftover({ id: "Q2", pid: gone, locked: "old-directory" });
  sweepAskers(p, { spawn: fake });
  expect(fake).toHaveBeenCalledTimes(1);
  expect(fs.existsSync(lock)).toBe(true);
});

it("never turns the failure message into a queued task", () => {
  leftover({ pid: gone, retry: 1 });
  fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q1", makeTask: "Q0" }]));
  sweepAskers(p, { spawn: fake });
  expect(read(p.questionAnswers).Q1).toMatchObject({ failed: true, text: "" });
});

it("shows a failed concept as lost after the writing window", () => {
  leftover({ pid: gone, retry: 1 });
  const at = "2026-01-01T00:00:00Z";
  fs.writeFileSync(p.questions, JSON.stringify([
    { id: "Q0", text: "Which rim?", brainstorm: true, at },
    { id: "Q1", text: "Summarize Q0 to doc", makeConcept: "Q0", at },
  ]));
  sweepAskers(p, { spawn: fake });
  const later = Date.parse(at) + 86_400_000;
  expect(read(p.questionAnswers).Q1).toMatchObject({ failed: true, text: "" });
  expect(questionsFor(p, Date.parse(at))[0].concepts).toEqual([{ id: "Q1", at, writing: true }]);
  expect(questionsFor(p, later)[0].concepts).toEqual([{ id: "Q1", at, lost: true }]);

  // Earlier recovery records included a message. The failure flag still applies.
  fs.writeFileSync(p.questionAnswers, JSON.stringify({ Q1: { at, failed: true, text: "The answer was lost: ask again" } }));
  expect(questionsFor(p, later)[0].concepts).toEqual([{ id: "Q1", at, lost: true }]);
  fs.writeFileSync(savesFile(p), JSON.stringify({ Q1: { saved: at, text: "# Saved rim" } }));
  expect(questionsFor(p, later)[0].concepts[0]).toMatchObject({ draft: { text: "# Saved rim" }, save: { saved: at } });
});

it("waits for a legacy lock to go stale and fails a job older than a day without a retry", () => {
  const { file, lock } = leftover({ queued: new Date(Date.now() - 90_000_000).toISOString() });
  sweepAskers(p, { spawn: fake });
  expect(fs.existsSync(file)).toBe(true);
  sweepAskers(p, { spawn: fake, now: Date.now() + LOCK_STALE_MS + 1000 });
  expect(fake).not.toHaveBeenCalled();
  expect(read(p.questionAnswers).Q1.failed).toBe(true);
  expect(fs.existsSync(lock)).toBe(false);
  expect(fs.existsSync(file)).toBe(false);
});

it("resumes a legacy PM wait on the original session without asking twice", async () => {
  const { file } = leftover();
  const at = new Date().toISOString();
  fs.writeFileSync(sessionsFile(p), JSON.stringify({ Q1: { session: "kept", model: "opus", at } }));
  const lines = [{ kind: "ask", id: "Q1", at, text: "Which?" }, { kind: "reply", id: "Q1", at, text: "Blue" }].map(l => JSON.stringify(l)).join("\n");
  fs.writeFileSync(asksFile(p), lines);
  sweepAskers(p, { spawn: fake, now: Date.now() + LOCK_STALE_MS + 1000 });
  expect(fake).toHaveBeenCalledTimes(1);
  const call = vi.fn(async () => ({ ok: true, text: "Blue it is." }));
  await answer(p, read(file), { call });
  expect(call).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    resume: "kept", model: "opus", prompt: expect.stringContaining('The PM answers your question ("Which?"): Blue'),
  }));
  expect(fs.readFileSync(asksFile(p), "utf8")).toBe(lines);
  expect(read(p.questionAnswers).Q1.text).toBe("Blue it is.");
});

it("sweeps on writable board startup even without an open page", async () => {
  const { start } = await import("../core/board/server.mjs");
  vi.stubEnv("RINGMASTER_ASKER", "on");
  vi.stubEnv("RINGMASTER_NOTIFY", "off");
  const { file } = leftover({ pid: gone, retry: 1 });
  const board = (readOnly: boolean) => start({ project: dir, port: 0, readOnly });
  const preview = await board(true);
  await preview.close();
  expect(fs.existsSync(file)).toBe(true);
  const writable = await board(false);
  await writable.close();
  expect(read(p.questionAnswers).Q1.failed).toBe(true);
  expect(fs.existsSync(file)).toBe(false);
});
