import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acquire, benchLaterHours, closePcRefusal, dropTicket, inBenchHours, parseArgs, slotFiles, takeTicket, trySlot } from "../core/heavy.mjs";

let dir: string;
const slots = () => 2;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t727-"));
  vi.stubEnv("HEAVY_LOCK_DIR", dir);
  vi.stubEnv("HEAVY_LATER", "T727");
  vi.stubEnv("HEAVY_POLL_MS", "100");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(new Date(2026, 11, 14, 23, 30));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

it("lets a suite ticket arriving during the bench wait go first even with every slot free", async () => {
  const busy = trySlot("pc", slots(), "running");
  let started = false;
  const bench = acquire(["pc"], slots, "later", true).then((g) => {
    started = true;
    g.release();
  });
  const suite = takeTicket("pc");
  busy!.release();
  await vi.advanceTimersByTimeAsync(200);
  expect(started).toBe(false);
  const job = trySlot("pc", slots(), "suite", suite);
  expect(job).toBeTruthy();
  dropTicket("pc", suite);
  await vi.advanceTimersByTimeAsync(100);
  expect(started).toBe(false);
  job!.release();
  await vi.advanceTimersByTimeAsync(100);
  expect(started).toBe(true);
  await bench;
});

it("leaves the empty PC available until the opening minute, then takes every slot", async () => {
  vi.setSystemTime(new Date(2026, 11, 14, 22, 59, 59));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const bench = acquire(["pc"], slots, "later", true);
    await vi.advanceTimersByTimeAsync(900);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("23:00-06:00 local"));
    const job = trySlot("pc", slots(), "capture");
    expect(job).toBeTruthy();
    job!.release();
    await vi.advanceTimersByTimeAsync(100);
    const got = await bench;
    for (let i = 0; i < slots(); i++) expect(fs.readFileSync(slotFiles("pc", i).who, "utf8")).toContain("later (bench)");
    got.release();
  } finally { log.mockRestore(); }
});

it("uses local minutes on both sides of midnight and excludes the closing minute", () => {
  const at = (h: number, m: number) => new Date(2026, 11, 14, h, m);
  const hours = benchLaterHours();
  expect(hours).toBe("23:00-06:00");
  expect(inBenchHours(hours, at(23, 0))).toBe(true);
  expect(inBenchHours(hours, at(0, 0))).toBe(true);
  expect(inBenchHours(hours, at(5, 59))).toBe(true);
  expect(inBenchHours(hours, at(6, 0))).toBe(false);
  const custom = benchLaterHours("01:15-02:45");
  expect(inBenchHours(custom, at(1, 14))).toBe(false);
  expect(inBenchHours(custom, at(1, 15))).toBe(true);
  expect(inBenchHours(custom, at(2, 45))).toBe(false);
  expect(benchLaterHours("24:60-02:00")).toBe(hours);
  expect(benchLaterHours("03:00-03:00")).toBe(hours);
});

it("keeps --close-pc immediate outside the window even with a waiting ticket", async () => {
  vi.setSystemTime(new Date(2026, 11, 14, 12));
  const ticket = takeTicket("pc");
  const got = await acquire(["pc"], slots, "approved", true, { closePc: true });
  got.release();
  dropTicket("pc", ticket);
});

it("names the local window in usage and the member refusal", async () => {
  expect(() => parseArgs([])).toThrow("23:00-06:00 local");
  expect(await closePcRefusal({ kind: "bench" }, { member: true, later: "" })).toContain("23:00-06:00 local");
});
