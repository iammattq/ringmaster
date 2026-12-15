import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { remoteBenchStatus } from "../core/heavy.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as benches from "../core/bench-later.mjs";

let dir: string, file: string;
const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
const speak = vi.fn(() => "");
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t735-"));
  file = path.join(dir, "bench.json");
  fs.writeFileSync(file, JSON.stringify({
    id: "bench", card: "T735", label: "fps", project: "", state: "waiting",
    queuedAt: new Date().toISOString(), code: path.join(dir, "bench/core"), cmd: ["measure"],
  }));
  fs.utimesSync(file, 0, 0);
  speak.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

it("a tick alone tells the card when its waiter and copied core disappeared", () => {
  benches.recoverBenches({ dir, runs: () => false, speak });
  expect({ state: read().state, lines: speak.mock.calls.length }).toEqual({ state: "failed", lines: 1 });
});

function update(extra: object) {
  fs.writeFileSync(file, JSON.stringify({ ...read(), ...extra }));
  fs.utimesSync(file, 0, 0);
}
function copy() {
  fs.mkdirSync(read().code, { recursive: true });
  for (const name of ["bench-later.mjs", "heavy.mjs"]) fs.writeFileSync(path.join(read().code, name), "");
}
function board(closed = false) {
  fs.mkdirSync(path.join(dir, ".ringmaster"));
  fs.writeFileSync(path.join(dir, ".ringmaster/taken.json"), JSON.stringify([{ id: "T735", closed }]));
  update({ project: dir, branch: "gone" });
}
const lines = (name: string) => fs.readFileSync(path.join(dir, ".ringmaster", name), "utf8").trim().split("\n").map(s => JSON.parse(s));

it.each(["branch", "closed", "claim"])("posts the lost %s once with the command and an inbox line", reason => {
  copy();
  board(reason === "closed");
  if (reason === "claim") fs.mkdirSync(path.join(dir, "bench.log"));
  for (let i = 0; i < 2; i++) benches.recoverBenches({ dir, runs: () => false });
  expect(read().state).toBe("failed");
  const chat = lines("card-chats/T735.jsonl");
  expect(chat).toHaveLength(1);
  expect(chat[0].text).toContain(reason);
  expect(chat[0].text).toContain("ringmaster heavy fps --kind bench --later --card T735 measure");
  expect(lines("inbox/bench.jsonl")).toHaveLength(1);
});

it("two overlapping scans hand off once and leave a sleeping waiter alone", () => {
  copy();
  const start = vi.fn();
  const scan = () => benches.recoverBenches({ dir, start, runs: () => false });
  benches.recoverBenches({ dir, start, runs: () => { scan(); return false; } });
  expect(start.mock.calls).toEqual([[file]]);
  update({});
  benches.recoverBenches({ dir, start, runs: () => true });
  expect(start).toHaveBeenCalledTimes(1);
  expect(read().state).toBe("waiting");
  // Power loss during handoff must expire like an initial launch.
  scan();
  expect(start).toHaveBeenCalledTimes(2);
  scan();
  expect(start).toHaveBeenCalledTimes(2);
});

it("reports a waiter that disappears after three restarts once", () => {
  copy();
  const start = vi.fn();
  for (let tick = 1; tick <= 5; tick++) {
    fs.utimesSync(file, 0, 0);
    benches.recoverBenches({ dir, start, speak, runs: () => false });
    expect(read().restarts).toBe(Math.min(tick, 3));
    expect(read().state).toBe(tick <= 3 ? "waiting" : "failed");
  }
  expect(start).toHaveBeenCalledTimes(3);
  expect(speak).toHaveBeenCalledTimes(1);
  expect(read().posted).toContain("lost: the waiter disappeared after 3 restarts");
});

async function interruptRetry(code: number) {
  const timer = vi.spyOn(globalThis, "setTimeout");
  try {
    const run = async (_rec: unknown, result: string) => {
      fs.writeFileSync(result + ".dispatch", JSON.stringify({ token: "old" }));
      fs.writeFileSync(result, JSON.stringify({ ran: false, pcDown: code === 75 }));
      timer.mockImplementationOnce(() => { throw new Error("power off during retry delay"); });
      return { code, output: "" };
    };
    await expect(benches.waiter(file, { run, speak })).rejects.toThrow("power off during retry delay");
  } finally { timer.mockRestore(); }
  fs.utimesSync(file, 0, 0);
}

it("three restarts with completed probes leave a healthy waiter eligible for another restart", async () => {
  copy();
  update({ recoverable: true });
  const start = vi.fn(), probe = vi.fn();
  const scan = () => benches.recoverBenches({ dir, start, speak, probe, runs: () => false });
  for (let i = 0; i < 3; i++) {
    scan();
    expect(read().restarts).toBe(1);
    await interruptRetry(75);
    expect(read().restarts).toBe(0);
    expect(fs.existsSync(file.replace(/\.json$/, ".result.json.dispatch"))).toBe(false);
  }
  scan();
  expect(start).toHaveBeenCalledTimes(4);
  expect(probe).not.toHaveBeenCalled();
  expect(speak).not.toHaveBeenCalled();
  expect(read().state).toBe("waiting");
});

it("preserves an uncertain dispatch during the retry delay after a dropped link", async () => {
  copy();
  update({ recoverable: true });
  await interruptRetry(76);
  const start = vi.fn(), probe = vi.fn(() => "live");
  benches.recoverBenches({ dir, start, speak, probe, runs: () => false });
  expect(probe).toHaveBeenCalledWith({ token: "old" });
  expect(start).not.toHaveBeenCalled();
  expect(read().posted).toContain("still live");
});

it.each([75, 76])("a reboot inside try two ignores the previous dispatch after exit %i", async code => {
  copy();
  update({ recoverable: true });
  vi.stubEnv("HEAVY_LATER_RETRY_MS", "1");
  const run = vi.fn(async (rec, result, _closes, notify) => {
    if (rec.tries === 1) {
      fs.writeFileSync(result + ".dispatch", JSON.stringify({ token: "old" }));
      fs.writeFileSync(result, JSON.stringify({ ran: false }));
      return { code, output: "" };
    }
    notify({ benchLine: true });
    throw new Error("power off");
  });
  await expect(benches.waiter(file, { run, speak })).rejects.toThrow("power off");
  fs.utimesSync(file, 0, 0);
  const start = vi.fn(), probe = vi.fn(() => "absent");
  benches.recoverBenches({ dir, start, speak, probe, runs: () => false });
  expect(probe).not.toHaveBeenCalled();
  expect(start).toHaveBeenCalledWith(file);
  expect(read().state).toBe("waiting");
});

it("an owner keeps the claim through a sleep even if the process scan misses it", async () => {
  copy();
  const start = vi.fn();
  const run = vi.fn(async () => {
    fs.utimesSync(file, 0, 0);
    benches.recoverBenches({ dir, start, runs: () => false });
    await benches.waiter(file, { speak, run: start });
    return { code: 2, output: "" };
  });
  await benches.waiter(file, { speak, run });
  expect(start).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(1);
});

it("after two missed nights the restarted owner stops on the third", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 14, 12));
  update({ queuedAt: new Date().toISOString(), recoverable: true });
  copy();
  const run = vi.fn(async (_rec, _result, closes, notify) => {
    notify({ benchLine: true });
    notify({ through: closes[1], paused: true });
    throw new Error("power off");
  });
  await expect(benches.waiter(file, { run, speak })).rejects.toThrow("power off");
  expect(read().benchLine).toBe(true);
  expect(read().closes).toHaveLength(1);
  vi.setSystemTime(read().closes[0] + 1);
  update({});
  const start = vi.fn();
  benches.recoverBenches({ dir, start, runs: () => false });
  expect(start).toHaveBeenCalledWith(file);
  expect(await benches.waiter(file, { run, speak })).toBe(1);
  expect(speak).toHaveBeenCalledTimes(3);
  expect(read().posted).toContain("missed 3 nights");
  expect(run).toHaveBeenCalledTimes(1);
});

it("posts a result from disk once even after a crash between append and rename", () => {
  board();
  fs.writeFileSync(path.join(dir, "bench.result.json"), JSON.stringify({ ran: true, code: 0 }));
  fs.writeFileSync(path.join(dir, "bench.log"), "60 fps\n");
  const start = vi.fn();
  benches.recoverBenches({ dir, start, runs: () => false });
  const [posted] = lines("card-chats/T735.jsonl");
  expect(posted.text).toContain("60 fps");
  update({ state: "waiting", pending: { ...posted, state: "posted" } });
  benches.recoverBenches({ dir, start, runs: () => false });
  expect(read().state).toBe("posted");
  expect(lines("card-chats/T735.jsonl")).toHaveLength(1);
  expect(start).not.toHaveBeenCalled();
});

it.each(["live", "unknown", "absent"])("never replays a dispatched run with %s PC status", status => {
  copy();
  const marker = { token: "abc", pc: "pc" };
  fs.writeFileSync(path.join(dir, "bench.result.json.dispatch"), JSON.stringify(marker));
  const probe = vi.fn(() => status), start = vi.fn();
  benches.recoverBenches({ dir, start, speak, probe, runs: () => false });
  expect(probe).toHaveBeenCalledWith(marker);
  expect(start).not.toHaveBeenCalled();
  expect(read().state).toBe("failed");
  expect(read().posted).toContain(status === "absent" ? "without a result" : "live");
});

it("the PC probe finds the script by its end token without matching itself", async () => {
  const ssh = path.join(dir, "ssh");
  fs.writeFileSync(ssh, '#!/bin/bash\nexec bash -c "${!#}"\n', { mode: 0o755 });
  vi.stubEnv("HEAVY_SSH", ssh);
  vi.stubEnv("RINGMASTER_PC", "stand-in");
  const marker = { pc: "stand-in", token: randomBytes(12).toString("hex") };
  const script = spawn("bash", ["-c", `echo ready; read -r; echo ${marker.token}`]);
  try {
    await once(script.stdout, "data");
    expect(remoteBenchStatus(marker)).toBe("live");
  } finally {
    const done = once(script, "close");
    script.stdin.end();
    await done;
  }
  expect(remoteBenchStatus(marker)).toBe("absent");
  expect(remoteBenchStatus({ ...marker, pc: "another" })).toBe("unknown");
});
