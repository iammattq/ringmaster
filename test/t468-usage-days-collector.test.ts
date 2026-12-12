// T468 step 5: the collector scans the daily rows with the ring's days, once per days tick; a scan that throws is
// logged and leaves the ring's records as they were.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { collector, machine } from "../core/board/usage-collect.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-days-collector-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const NOW = new Date(2026, 11, 5, 15).getTime();
const base = { m: machine({ platform: "linux", env: {}, home: dir + "/empty-home" }), find: () => null, findGemini: () => null,
  readFile: async () => { throw new Error("ENOENT"); }, now: () => NOW, log: () => {}, limitsMs: 3_600_000, daysMs: 900_000 };

describe("the collector's daily rows", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("scans the rows once per days tick, with the collector's time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const rows = { scan: vi.fn(async () => ({ read: 0, wrote: 0 })) };
    const c = collector({ ...base, rows });
    await c.ready();
    expect(rows.scan).toHaveBeenCalledTimes(1);
    expect(rows.scan).toHaveBeenCalledWith(NOW);
    await vi.advanceTimersByTimeAsync(900_000);
    // The tick's ring scans do real file reads before the rows scan: fake timers don't wait for those (D-flake468, T584)
    await vi.waitFor(() => expect(rows.scan).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(899_000);
    expect(rows.scan).toHaveBeenCalledTimes(2);
    c.stop();
  });

  it("scans the rows only once the ring's own day scans are in", async () => {
    const seen: number[] = [];
    // eslint-disable-next-line prefer-const
    let c: ReturnType<typeof collector>;
    c = collector({ ...base, rows: { scan: async () => { const r = c.records(); seen.push(r.claude!.recentDays.length, r.codex!.recentDays.length); return { read: 0, wrote: 0 }; } } });
    await c.ready(); c.stop();
    expect(seen).toEqual([7, 7]);
  });

  it("a throwing scan is logged; the records' recentDays are as they'd be without it", async () => {
    const plain = collector(base);
    await plain.ready(); plain.stop();
    const log = vi.fn();
    const c = collector({ ...base, log, rows: { scan: async () => { throw new Error("boom"); } } });
    await c.ready(); c.stop();
    expect(log).toHaveBeenCalledWith("board: usage daily rows failed: boom");
    expect(c.records().claude!.recentDays).toEqual(plain.records().claude!.recentDays);
    expect(c.records().codex!.recentDays).toEqual(plain.records().codex!.recentDays);
    expect(c.records().claude!.recentDays).toHaveLength(7);
  });
});
