import { describe, expect, it, onTestFinished, vi } from "vitest";
import { formatSpan as span } from "../board/node_modules/@levain/ui-react";
import { contextFill, dollars, forceWords, PM_STATE, pmOf, restartView, tokenTone, tokens } from "../board/src/vitals";
import type { BoardState, Live, PmVitals } from "../core/types";

// The PM's vitals in the header (T31, D273, D274): words and glyphs per state, the tokens' format and thresholds, and
// which reading wins, the state's or the pulse's.
describe("the PM's vitals", () => {
  it("each state has its glyph and word: working turns, idle is still, waiting on you is amber", () => {
    expect(PM_STATE.working).toEqual({ status: "active", word: "working" });
    expect(PM_STATE.idle).toEqual({ status: "idle", word: "idle" });
    expect(PM_STATE.waiting).toEqual({ status: "you", word: "waiting on you" });
  });
  it("says tokens as 142k, 1.2M", () => {
    expect(tokens(800)).toBe("800");
    expect(tokens(142_400)).toBe("142k");
    expect(tokens(999_400)).toBe("999k");
    expect(tokens(999_600)).toBe("1M");
    expect(tokens(1_240_000)).toBe("1.2M");
  });
  it("is plain below 250k, amber from 250k, red from 300k (T63)", () => {
    expect(tokenTone(0)).toBeNull();
    expect(tokenTone(249_999)).toBeNull();
    expect(tokenTone(250_000)).toBe("amber");
    expect(tokenTone(299_999)).toBe("amber");
    expect(tokenTone(300_000)).toBe("red");
    expect(tokenTone(600_000)).toBe("red");
  });
  it("fills against the 350k cap, full past it (T63)", () => {
    expect(contextFill(0)).toBe(0);
    expect(contextFill(175_000)).toBe(0.5);
    expect(contextFill(328_000)).toBeCloseTo(0.937);
    expect(contextFill(350_000)).toBe(1);
    expect(contextFill(500_000)).toBe(1);
    expect(contextFill(600_000)).toBe(1);
  });
  it("says the cost in dollars and cents, whole dollars from $100 (D303)", () => {
    expect(dollars(0)).toBe("$0.00");
    expect(dollars(3.2)).toBe("$3.20");
    expect(dollars(99.994)).toBe("$99.99");
    expect(dollars(148.3)).toBe("$148");
  });
  it("the timer is the board's age format, counting up from `since`", () => {
    expect(span(0)).toBe("0s");
    expect(span(45)).toBe("45s");
    expect(span(4 * 60 + 12)).toBe("4m");
    expect(span(3 * 3600 + 20 * 60)).toBe("3h 20m");
    expect(span(NaN)).toBe("");
  });
  it("takes the newer reading: the pulse's once it arrives, the state's before (or when the pulse is older)", () => {
    const at = "2026-11-23T12:00:00.000Z", t = Date.parse(at) / 1000;
    const a: PmVitals = { state: "idle", since: 1, tokens: 1 }, b: PmVitals = { state: "working", since: 2, tokens: 2 };
    const state = { at, pm: a } as BoardState;
    expect(pmOf(state, null)).toBe(a);
    expect(pmOf(state, { at: t + 3, trees: {}, pm: b } as Live)).toBe(b);
    expect(pmOf(state, { at: t + 3, trees: {}, pm: null } as Live)).toBeNull();
    expect(pmOf(state, { at: t - 30, trees: {}, pm: b } as Live)).toBe(a);
    expect(pmOf(state, { at: t + 3, trees: {} } as Live)).toBe(a);
    expect(pmOf({ at } as BoardState, null)).toBeNull();
  });
});

describe("Restart PM in the vitals (T50, D327)", () => {
  const now = Date.parse("2026-11-23T12:00:00Z"), ago = (ms: number) => new Date(now - ms).toISOString();
  const pm = (o: Partial<PmVitals> = {}): PmVitals => ({ state: "idle", since: 1, tokens: 200_000, cost: 1, ...o });
  it("T150: offered at red (300k, T63) and over, only; compactions never offer it", () => {
    expect(restartView(pm(), now)).toBeNull();
    for (const compactions of [0, 1, 2, 5]) expect(restartView(pm({ tokens: 299_999, compactions }), now)).toBeNull();
    expect(restartView(pm({ compactions: 2 }), now)).toBeNull();
    expect(restartView(pm({ tokens: null, compactions: 5 }), now)).toBeNull();
    expect(restartView(pm({ tokens: 300_000 }), now)).toEqual({ kind: "offer" });
    expect(restartView(pm({ tokens: 540_000, compactions: 2 }), now)).toEqual({ kind: "offer" });
  });
  it("each running step's words; stale after a minute without a beat; the outcome for two minutes", () => {
    const r = (step: string, age: number, why?: string) => pm({ restart: { at: ago(age + 5000), updated: ago(age), step: step as never, ...(why ? { why } : {}) } });
    // the full words (the popover's row, the button's title and name) and the line's short ones (D-T50words)
    expect(restartView(r("asked", 1000), now)).toEqual({ kind: "running", text: "Waiting for the PM…", short: "Waiting…" });
    expect(restartView(r("waiting", 1000), now)).toEqual({ kind: "running", text: "Waiting for the PM…", short: "Waiting…" });
    expect(restartView(r("handoff", 1000), now)).toEqual({ kind: "running", text: "Updating the handoff…", short: "Handoff…" });
    expect(restartView(r("restarting", 1000), now)).toEqual({ kind: "running", text: "Restarting…", short: "Restarting…" });
    expect(restartView(r("handoff", 61_000), now)).toEqual({ kind: "stopped", why: "Nothing heard from the PM's doorbell for a minute" });
    expect(restartView(r("asked", 61_000), now)).toEqual({ kind: "stopped", why: "The PM's doorbell didn't pick it up" });
    expect(restartView(r("done", 60_000), now)).toEqual({ kind: "done" });
    expect(restartView(r("stopped", 60_000, "slow"), now)).toEqual({ kind: "stopped", why: "slow" });
    // past two minutes the outcome goes: offered again only if still red
    expect(restartView(r("done", 130_000), now)).toBeNull();
    expect(restartView({ ...r("stopped", 130_000, "slow"), tokens: 400_000 }, now)).toEqual({ kind: "offer" });
  });
});

describe("Restart anyway in the vitals (T172)", () => {
  const now = Date.parse("2026-11-25T15:00:00Z"), ago = (ms: number) => new Date(now - ms).toISOString();
  const stuck = { why: "prompt" as const, since: now - 7 * 60_000, what: 'a question: "Deploy which build?"', dialog: true, handoffAt: now - 90 * 60_000 };
  const pm = (o: Partial<PmVitals> = {}): PmVitals => ({ state: "waiting", since: 1, tokens: 120_000, cost: 1, ...o });
  it("a stuck PM is offered Restart anyway, at any context, red included", () => {
    expect(restartView(pm({ stuck }), now)).toEqual({ kind: "stuck", stuck });
    expect(restartView(pm({ stuck, tokens: 400_000 }), now)).toEqual({ kind: "stuck", stuck });
  });
  it("the board's steps; stale is the board's silence; done says a fresh PM opened; a stop keeps the offer while still stuck", () => {
    const r = (step: string, age: number, o: object = {}) => pm({ restart: { at: ago(age + 5000), updated: ago(age), step: step as never, forced: true, ...o } });
    expect(restartView(r("ending", 1000), now)).toEqual({ kind: "running", text: "Ending the stuck PM…", short: "Ending…" });
    expect(restartView(r("opening", 1000), now)).toEqual({ kind: "running", text: "Opening a fresh PM…", short: "Opening…" });
    expect(restartView(r("opening", 61_000), now)).toEqual({ kind: "stopped", why: "Nothing heard from the board for a minute" });
    expect(restartView(r("done", 1000), now)).toEqual({ kind: "done", forced: true });
    expect(restartView({ ...r("stopped", 1000, { why: "no window" }), stuck }, now)).toEqual({ kind: "stopped", why: "no window" });
    expect(restartView({ ...r("stopped", 130_000, { why: "no window" }), stuck }, now)).toEqual({ kind: "stuck", stuck });
  });
  it("between PMs the line reads not running", () => {
    expect(PM_STATE.down.word).toBe("not running");
  });
  // the clock fixed at 15:00 local (T327): a run just after midnight read the handoff, 90 minutes back, as yesterday's
  it("the confirmation's words: why, what happens, what is lost", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 15, 0));
    onTestFinished(() => { vi.useRealTimers(); });
    const at = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const w = forceWords({ ...stuck, since: Date.now() - 7 * 60_000, handoffAt: Date.now() - 90 * 60_000 });
    expect(w.why).toBe(`The PM has been stuck at a question in its window since ${at(Date.now() - 7 * 60_000)} ("Deploy which build?"), so Restart PM can't reach it.`);
    expect(w.what).toBe("The board ends the PM's Claude and opens a fresh PM in a new window. It starts from its handoff and the board files; your answers, questions and cards waiting there ring in it.");
    expect(w.lost).toBe(`Lost: the open question, what the doorbell had queued behind it, and anything it did since its handoff was written at ${at(Date.now() - 90 * 60_000)}.`);
    const p = forceWords({ why: "prompt", since: Date.now(), what: "rm -rf build", dialog: false, handoffAt: null });
    expect(p.why).toContain("stuck at a permission prompt in its window since");
    expect(p.why).toContain("(rm -rf build)");
    expect(p.lost).toBe("Lost: the open prompt, what the doorbell had queued behind it, and everything it did: it has no handoff.");
    const u = forceWords({ why: "unpicked", since: Date.now(), what: "", dialog: false, handoffAt: null });
    expect(u.why).toMatch(/^Restart PM was pressed at \d\d:\d\d, but the PM's doorbell never picked it up, so it can't restart itself\.$/);
    expect(u.lost).toBe("Lost: everything it did: it has no handoff.");
    // a handoff from another day names the day
    expect(forceWords({ ...stuck, handoffAt: Date.parse("2026-11-20T13:20:00") }).lost).toContain("written at 20 Nov 13:20.");
  });
  // just after local midnight (T358): what was minutes ago is yesterday's and names its day; what is today's doesn't
  it("at 00:05 local, a stuck spell and a handoff from before midnight name yesterday; one from 00:01 is a bare time", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 26, 0, 5));
    onTestFinished(() => { vi.useRealTimers(); });
    const w = forceWords({ ...stuck, since: Date.now() - 7 * 60_000, handoffAt: Date.now() - 90 * 60_000 });
    expect(w.why).toContain("in its window since 25 Nov 23:58 (");
    expect(w.lost).toContain("since its handoff was written at 25 Nov 22:35.");
    const today = forceWords({ ...stuck, since: new Date(2026, 10, 26, 0, 1).getTime(), handoffAt: new Date(2026, 10, 26, 0, 0).getTime() });
    expect(today.why).toContain("in its window since 00:01 (");
    expect(today.lost).toContain("since its handoff was written at 00:00.");
  });
});
