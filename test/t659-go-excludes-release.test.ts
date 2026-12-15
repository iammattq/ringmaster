// T659: a card that waited in the landing queue for an earlier version's release (T658's `release` wait line) doesn't
// count those minutes in go to main: suite.mjs releaseMins, summary()'s go to main, and the board's fastLane split
// (core/board/landed.mjs). The minutes stay in summary's waited.release.
process.env.TZ = "America/Toronto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t659-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_STATE = dir + "/state/p";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const { releaseMins, summary } = await import("../core/suite.mjs");
const { goTimes, releaseTimes, withGo, landedDays } = await import("../core/board/landed.mjs");

const M = 60_000;
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 6, h, m)).toISOString(); // Dec 6, Toronto's daytime
const NOW = Date.parse(at(23, 30));
const wait = (branch: string, on: string, since: string, code = "T1") => ({ at: since, kind: "wait", code, branch, on, since });
const landed = (when: string, cards: { code: string; branch: string; queuedAt: string }[]) => ({ at: when, kind: "round", started: when, cards, outcome: "landed", runs: [] });
const goOf = (lines: object[]) => summary(lines, { days: 1, now: NOW, goLimit: null }).all.goToMain.median;

describe("releaseMins: a card's minutes waiting for an earlier release, between two times", () => {
  const lines = [
    wait("b1", "pc", at(14)),
    wait("b1", "release", at(14, 10)),
    wait("b1", "pc", at(15, 10)),
    wait("b1", "landed", at(15, 20)),
    wait("b2", "release", at(14), "T2"),
  ];
  it("from its since to the next wait line, by branch or by code; another card's ignored", () => {
    expect(releaseMins(lines, "b1", at(14), at(16))).toBe(60);
    expect(releaseMins(lines, "T1", at(14), at(16))).toBe(60);
    expect(releaseMins(lines, "b1", Date.parse(at(14)), Date.parse(at(16)))).toBe(60);
  });
  it("clipped to the span; none outside it; none when no release wait", () => {
    expect(releaseMins(lines, "b1", at(14, 40), at(16))).toBe(30);
    expect(releaseMins(lines, "b1", at(16), at(17))).toBe(0);
    expect(releaseMins([wait("b3", "pc", at(14))], "b3", at(14), at(16))).toBe(0);
  });
  it("an open release wait (no later line) runs to the span's end", () => {
    expect(releaseMins(lines, "b2", at(14), at(14, 45))).toBe(45);
  });
});

describe("summary(): go to main leaves out the release waits", () => {
  const base = [wait("b1", "pc", at(14)), wait("b1", "landed", at(17))];
  const card = [{ code: "T1", branch: "b1", queuedAt: at(14) }];
  it("a card with none is unchanged", () => {
    expect(goOf([...base, landed(at(17), card)])).toBe(180);
  });
  it("a release wait of N minutes between go and landing takes N off", () => {
    const lines = [wait("b1", "pc", at(14)), wait("b1", "release", at(14, 30)), wait("b1", "pc", at(16, 30)), wait("b1", "landed", at(17)), landed(at(17), card)];
    const s = summary(lines, { days: 1, now: NOW, goLimit: null });
    expect(s.all.goToMain.median).toBe(60);
    // the time isn't lost: it shows as waited.release
    expect(s.all.waited.release).toBe(120);
  });
  it("two release waits on one card both come off", () => {
    const lines = [
      wait("b1", "release", at(14)), wait("b1", "pc", at(14, 20)),
      wait("b1", "release", at(15)), wait("b1", "pc", at(15, 40)),
      wait("b1", "landed", at(17)), landed(at(17), card),
    ];
    expect(goOf(lines)).toBe(180 - 20 - 40);
  });
  it("a release wait outside the go-to-landing span is ignored", () => {
    // an earlier queuing of the same branch, ended before this go
    const lines = [wait("b1", "release", at(10)), wait("b1", "left", at(11)), ...base, landed(at(17), card)];
    expect(goOf(lines)).toBe(180);
  });
  it("each card in a batch takes off only its own", () => {
    const lines = [
      wait("b1", "pc", at(14)), wait("b2", "release", at(14), "T2"), wait("b2", "pc", at(16), "T2"),
      landed(at(17), [...card, { code: "T2", branch: "b2", queuedAt: at(14) }]),
    ];
    expect(summary(lines, { days: 1, now: NOW, goLimit: null }).days.at(-1).goToMain).toEqual({ median: 120, slowestTenth: 180 });
  });
});

describe("landed.mjs: the fastLane split's go to main leaves them out", () => {
  const row = (code: string, done: string, merged: string) => ({ code, done, merged, doneToMergedMs: Date.parse(merged) - Date.parse(done), rounds: 1 });
  const lines = [
    wait("b1", "release", at(14)), wait("b1", "pc", at(15)), wait("b1", "landed", at(16)),
    wait("b2", "pc", at(14), "T2"), wait("b2", "landed", at(16), "T2"),
    landed(at(16), [{ code: "T1", branch: "b1", queuedAt: at(14) }, { code: "T2", branch: "b2", queuedAt: at(14) }]),
  ];
  it("releaseTimes: each landed card's release minutes after its go", () => {
    expect(releaseTimes(lines)).toEqual({ T1: 60, T2: 0 });
  });
  it("goToMain subtracts them; doneToGo and done to main don't", () => {
    const one = (code: string) => landedDays(withGo([row(code, at(13), at(16))], goTimes(lines), releaseTimes(lines)), ["2026-12-06"], "2026-12-01T00:00:00Z")[0];
    expect(one("T1").split).toMatchObject({ measured: 1, doneToGo: 60, goToMain: 60 });
    expect(one("T1").minutes).toBe(180);
    expect(one("T2").split).toMatchObject({ measured: 1, doneToGo: 60, goToMain: 120 });
  });
  it("withGo with no release map leaves go to main as it was", () => {
    const d = landedDays(withGo([row("T1", at(13), at(16))], goTimes(lines)), ["2026-12-06"], "2026-12-01T00:00:00Z")[0];
    expect(d.split.goToMain).toBe(120);
  });
});
