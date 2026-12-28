import { fork } from "node:child_process";
import { once } from "node:events";
import { heavyE2E } from "./helpers/heavy-e2e";
import { MACHINE } from "../core/paths.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquire, dropTicket, laterNightCheck, takeTicket } from "../core/heavy.mjs";
import { waiter } from "../core/bench-later.mjs";

const at = (day: number, hour: number) => new Date(2026, 11, day, hour);
let root: string, file: string, said: string[];
const speak = (_paths: unknown, _id: string, text: string) => { said.push(text); return ""; };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(at(14, 12));
  vi.spyOn(console, "error").mockImplementation(() => {});
  // as on a machine, <state>/<project>/benches: whose turn it is reads the other projects' beside it
  root = fs.mkdtempSync(path.join(os.tmpdir(), "t731-"));
  file = path.join(root, "proj/benches/bench.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ card: "T731", label: "fps", project: "", state: "waiting", queuedAt: new Date().toISOString() }));
  vi.stubEnv("HEAVY_LATER", "T731");
  vi.stubEnv("HEAVY_LOCK_DIR", path.dirname(file));
  vi.stubEnv("HEAVY_LATER_RETRY_MS", "300000");
  said = [];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

function unreachable(result: string) {
  fs.writeFileSync(result, JSON.stringify({ ran: false, pcDown: true }));
  return { code: 75, output: "" };
}

function success(result: string) {
  fs.writeFileSync(result, JSON.stringify({ ran: true, code: 0, at: new Date().toISOString() }));
  return { code: 0, output: "60 fps" };
}

it("reports the unreachable PC at closing time and runs the next night", async () => {
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => {
    if (new Date() < at(15, 6)) return unreachable(result);
    // Once reachable, heavy waits inside acquisition until the next opening.
    await new Promise(resolve => setTimeout(resolve, +at(15, 23) - Date.now()));
    return success(result);
  } });
  await vi.advanceTimersByTimeAsync(18 * 3600_000);
  expect(said).toHaveLength(1);
  expect(JSON.parse(fs.readFileSync(file, "utf8")).state).toBe("waiting");
  await vi.advanceTimersByTimeAsync(17 * 3600_000);
  expect(await done).toBe(0);
  expect(said).toEqual([
    "Bench fps missed the night ending Dec 15 because the PC wasn't answering. Still queued for Dec 15 at 23:00 local.",
    "Bench fps: 60 fps, ran 0.0s, waited 2100 min",
  ]);
});

it("does not charge sleep to a PC that failed checks on either side of a 24 hour jump", async () => {
  let attempts = 0;
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => {
    if (++attempts <= 2) return unreachable(result);
    vi.setSystemTime(at(15, 23));
    return success(result);
  } });
  await vi.advanceTimersByTimeAsync(0);
  vi.setSystemTime(at(15, 12));
  await vi.advanceTimersByTimeAsync(600_000);
  expect(await done).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[0]).toContain("possibly because the laptop was asleep");
  expect(said[1]).toContain("60 fps");
});

it("stops after 24 hours of consecutive failed PC checks", async () => {
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => unreachable(result) });
  await vi.advanceTimersByTimeAsync(24 * 3600_000);
  expect(await done).toBe(1);
  expect(said).toHaveLength(2);
  expect(said[1]).toBe("Bench fps: didn't run: the PC failed every reachability check for 24 h. Last lines: none. Queue it again with ringmaster heavy fps --kind bench --later …");
});

it("does not count other 75s as downtime", async () => {
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) =>
    new Date() < at(15, 23) ? { code: 75, output: "" } : success(result) });
  await vi.advanceTimersByTimeAsync(35 * 3600_000);
  expect(await done).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[0]).not.toContain("PC");
});

type Notify = (event: { through: number, paused: boolean }) => void;
async function waitForSlot(_rec: unknown, result: string, closes: number[], notify: Notify) {
  const checkNight = laterNightCheck(closes, notify);
  try {
    const got = await acquire(["pc"], () => 1, "fps", true, { checkNight });
    got.release();
    return success(result);
  } catch (error) {
    if (!(error as { missed?: boolean }).missed) throw error;
    return { code: 75, output: "" };
  }
}

it("reports a whole night of queued jobs while still inside acquire, then runs the next night", async () => {
  vi.stubEnv("HEAVY_POLL_MS", "60000");
  vi.setSystemTime(at(14, 23));
  const ticket = takeTicket("pc");
  const done = waiter(file, { speak, run: waitForSlot });
  await vi.advanceTimersByTimeAsync(7 * 3600_000);
  expect(said).toEqual(["Bench fps missed the night ending Dec 15 while waiting for other jobs to finish. Still queued for Dec 15 at 23:00 local."]);
  dropTicket("pc", ticket);
  vi.setSystemTime(at(15, 23));
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await done).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[1]).toContain("60 fps");
});

it("catches up after sleep inside acquire and stops before taking a slot on night four", async () => {
  vi.stubEnv("HEAVY_POLL_MS", "1000");
  const done = waiter(file, { speak, run: waitForSlot });
  vi.setSystemTime(at(17, 23));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await done).toBe(1);
  expect(said).toHaveLength(3);
  expect(said.join(" ")).not.toContain("Still queued");
  expect(said[0]).toContain("ending Dec 15");
  expect(said[1]).toContain("ending Dec 16");
  expect(said[2]).toBe("Bench fps missed 3 nights ending Dec 17 while the waiter was paused, possibly because the laptop was asleep. Stopped waiting. Queue it again with ringmaster heavy fps --kind bench --later …");
  expect(JSON.parse(fs.readFileSync(file, "utf8")).state).toBe("failed");
});

it("only posts the result when the first run finishes after closing", async () => {
  vi.setSystemTime(at(15, 5));
  expect(await waiter(file, { speak, run: async (_rec: unknown, result: string) => {
    vi.setSystemTime(at(15, 7));
    return success(result);
  } })).toBe(0);
  expect(said).toEqual(["Bench fps: 60 fps, ran 0.0s, waited 1140 min"]);
});

it("posts one final line when the 24 hour outage coincides with closing", async () => {
  vi.setSystemTime(at(14, 6));
  const rec = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...rec, queuedAt: new Date().toISOString() }));
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => unreachable(result) });
  await vi.advanceTimersByTimeAsync(24 * 3600_000);
  expect(await done).toBe(1);
  expect(said).toEqual(["Bench fps missed the night ending Dec 15 because the PC failed every reachability check for 24 h. Stopped waiting. Queue it again with ringmaster heavy fps --kind bench --later …"]);
});

it("receives the child's closing notice before the result even if it arrives twice", async () => {
  const dir = path.dirname(file);
  const rec = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...rec, cwd: dir, code: dir, cmd: ["bench"] }));
  fs.writeFileSync(path.join(dir, "heavy.mjs"), `
    import fs from "node:fs";
    const [through] = process.env.HEAVY_LATER_CLOSES.split(",").map(Number);
    process.send({ through, paused: false });
    process.send({ through, paused: false });
    fs.writeFileSync(process.env.HEAVY_RESULT, JSON.stringify({ ran: true, code: 0, at: "${at(15, 23).toISOString()}" }));
    console.log("60 fps");
  `);
  expect(await waiter(file, { speak })).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[0]).toContain("ending Dec 15 while waiting for other jobs");
  expect(said[1]).toContain("60 fps");
});

it.each([75, 76])("does not call a long second attempt ending with %i a sleeping laptop", async code => {
  vi.setSystemTime(at(15, 5));
  const done = waiter(file, { speak, run: async (rec: { tries: number }, result: string) => {
    if (rec.tries === 1) return unreachable(result);
    if (rec.tries === 2) {
      expect(new Date().getHours()).toBe(5);
      vi.setSystemTime(at(15, 7));
      return { code, output: "" };
    }
    vi.setSystemTime(at(15, 23));
    return success(result);
  } });
  await vi.advanceTimersByTimeAsync(600_000);
  expect(await done).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[0]).not.toMatch(/paused|asleep/);
  if (code === 76) expect(said[0]).toContain("the link to the PC dropped");
});

it("keeps the reason when the PC answers the confirming probe at closing", async () => {
  vi.setSystemTime(at(14, 6));
  const rec = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...rec, queuedAt: new Date().toISOString() }));
  const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => {
    if (new Date() < at(15, 6)) return unreachable(result);
    vi.setSystemTime(at(15, 23));
    return success(result);
  } });
  await vi.advanceTimersByTimeAsync(24 * 3600_000);
  expect(await done).toBe(0);
  expect(said).toHaveLength(2);
  expect(said[0]).toContain("because the PC wasn't answering");
});

it("names a daytime window and its next opening", async () => {
  const previous = MACHINE.benchLaterHours;
  MACHINE.benchLaterHours = "09:00-17:00";
  try {
    const done = waiter(file, { speak, run: async (_rec: unknown, result: string) => {
      if (new Date() < at(14, 17)) return unreachable(result);
      vi.setSystemTime(at(15, 9));
      return success(result);
    } });
    await vi.advanceTimersByTimeAsync(5 * 3600_000);
    expect(await done).toBe(0);
    expect(said[0]).toBe("Bench fps missed the window ending Dec 14 because the PC wasn't answering. Still queued for Dec 15 at 09:00 local.");
  } finally {
    if (previous === undefined) delete MACHINE.benchLaterHours;
    else MACHINE.benchLaterHours = previous;
  }
});

describe("the real heavy process", () => {
  const h = heavyE2E();
  const args = ["fps", "--kind", "bench", "--on", "pc", "bash", "job.sh"];
  it("records a failed PC probe for a later benchmark and exits 75", () => {
    const result = h.paths().dir + "/result.json";
    const run = h.heavy(args, { HEAVY_LATER: "T731", HEAVY_RESULT: result, STUB_PC: "off" });
    expect(run.code).toBe(75);
    expect(JSON.parse(fs.readFileSync(result, "utf8"))).toMatchObject({ ran: false, pcDown: true });
  });

  it("sends the expired closes over IPC and exits 75 before running", async () => {
    const { dir, laptop } = h.paths();
    const result = dir + "/result.json";
    const env = h.env({ HEAVY_LATER: "T731", HEAVY_LATER_CLOSES: "1,2,3", HEAVY_RESULT: result });
    const child = fork(path.resolve(__dirname, "../core/heavy.mjs"), args, { cwd: laptop, env, execArgv: [], timeout: 10_000 });
    const messages: unknown[] = [];
    child.on("message", message => messages.push(message));
    const [code] = await once(child, "close");
    expect(code).toBe(75);
    expect(messages).toEqual([{ benchLine: true }, { through: expect.any(Number), paused: false }]);
    expect(JSON.parse(fs.readFileSync(result, "utf8"))).toEqual({ ran: false, why: "missed the last benchmark night" });
  });
});
