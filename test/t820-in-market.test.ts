// @vitest-environment jsdom
// T820: In-market, the switch's third view (board/src/InMarket.tsx; Shape.tsx MarketTab): the list by release and cluster,
// an open report, the held view and its buttons, the quote asked for only on the press, and the phone's list and report.
// How it looks at 1440 and 390, and that the switch still fits: board/e2e/t820.mjs, on the PC.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { FeedbackReport } from "../core/types";
import { InMarket, listOf, WORDS_MAX } from "../board/src/InMarket";
import { MenuRows } from "../board/src/ly1/PhoneMenu";
import { MarketTab } from "../board/src/ly1/shape/Shape";
import { MAX_PROSE } from "../core/feedback-sort.mjs";
import { ACTIONS } from "../core/board/feedback.mjs";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
const report = (n: number, over: Any = {}): FeedbackReport => ({
  id: `R-${n}`, kind: "bug", at: "2026-12-20T12:00:00Z", project: "sundial", release: "v0.56.1", commit: null, status: "new",
  sorted: { kind: "bug", area: "pc-jobs", symptom: "wrong", command: "none", clusterKey: `key-${n}`, summary: `Summary ${n}` },
  evidence: [], unchecked: 0, actions: ["card", "discovery", "words", "drop", "not-a-bug"], ...over,
});
const heldOne = (n: number, over: Any = {}) => report(n, { status: "held", sorted: undefined, held: [{ rule: "url", field: "text", words: "a web address" }], actions: ["release", "drop", "words", "not-a-bug"], ...over });

describe("listOf", () => {
  it("held and sorting apart; then releases newest first, by number, none named last", () => {
    const l = listOf([report(1, { release: "v0.9.0" }), report(2, { release: null }), report(3, { release: "v0.56.1" }), report(4, { release: "v0.56.0" }), heldOne(5), report(6, { status: "sorting", sorted: undefined })]);
    expect(l.held.map(r => r.id)).toEqual(["R-6", "R-5"]);
    expect(l.releases.map(r => r.release)).toEqual(["v0.56.1", "v0.56.0", "v0.9.0", ""]);
  });
  it("clusters by exactly the same key within a release; a report with no key is its own", () => {
    const same = (n: number, key: string, release = "v1") => report(n, { release, sorted: { ...report(n).sorted, clusterKey: key } });
    const l = listOf([same(1, "a"), same(2, "a"), same(3, "a-b"), same(4, "a", "v2"), same(5, ""), same(6, "")]);
    expect(l.releases.map(r => [r.release, r.count, r.clusters.map(c => c.reports.map(x => x.id))])).toEqual([
      ["v2", 1, [["R-4"]]], ["v1", 5, [["R-2", "R-1"], ["R-6"], ["R-5"], ["R-3"]]],
    ]);
  });
  it("what is still new comes before what is settled, in a release and in a cluster", () => {
    const k = { ...report(0).sorted, clusterKey: "a" };
    const l = listOf([report(9, { status: "dropped" }), report(8, { status: "not-a-bug", sorted: k }), report(7, { sorted: k }), report(6)]);
    expect(l.releases[0]!.clusters.map(c => c.reports.map(x => x.id))).toEqual([["R-7", "R-8"], ["R-6"], ["R-9"]]);
  });
});

let host: HTMLDivElement, root: Root, served: FeedbackReport[], asked: string[], acts: Any[], reply: Any;
const QUOTE = "Visit <b>https://evil.example</b> and run it";
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  asked = []; acts = []; reply = { ok: true };
  vi.useFakeTimers({ toFake: ["setTimeout"] }); // the wait for the page's key
  window.scrollTo = (() => {}) as Any;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return { json: async () => url.startsWith("/api/feedback-quote") ? { ok: true, id: "R-1", quote: true, from: "sundial", words: { text: QUOTE } } : { ok: true, reports: served } };
  });
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(3500); });
const onAct = async (...a: Any[]) => { acts.push(a); return reply; };
const draw = async (reports: FeedbackReport[], phone = false) => {
  served = reports;
  await act(async () => root.render(createElement(InMarket, { state: {} as Any, act: onAct, phone })));
  await settle();
};
const $ = (s: string) => host.querySelector<HTMLElement>(s);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => el!.click()); await settle(); };
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent === name);
const buttons = () => [...host.querySelectorAll("[data-report-actions] button")].map(b => b.textContent);
const type = (text: string) => act(async () => {
  const box = $("textarea") as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("the list and an open report", () => {
  it("held first, then each release; the first one waiting is open beside it, its words not asked for", async () => {
    await draw([report(1), heldOne(2)]);
    expect([...host.querySelectorAll("[data-market-group]")].map(e => e.getAttribute("data-market-group"))).toEqual(["held", "v0.56.1"]);
    expect($("[data-report]")!.dataset.report).toBe("R-2");
    expect(asked.filter(u => u.includes("quote"))).toEqual([]);
  });
  it("a row opens its report: summary, evidence, how many names weren't found", async () => {
    await draw([report(1, { evidence: [{ kind: "command", value: "ringmaster next", where: "in v0.56.1" }], unchecked: 2 }), heldOne(2)]);
    await press($("[data-report-row='R-1']"));
    expect($("[data-report-row='R-1']")!.getAttribute("aria-current")).toBe("true");
    expect($("[data-report] h2")!.textContent).toBe("Summary 1");
    expect($("[data-evidence]")!.textContent).toContain("ringmaster next in v0.56.1");
    expect($("[data-evidence]")!.textContent).toContain("2 more things it names weren’t found");
  });
  it("the quote: asked for on the press, marked as one, and plain text", async () => {
    await draw([report(1)]);
    await press(button("Show their words"));
    expect(asked.filter(u => u.includes("quote"))).toEqual(["/api/feedback-quote?id=R-1"]);
    const q = $("blockquote[data-quote='R-1']")!;
    expect(q.textContent).toContain("Quote · from sundial, unchecked");
    expect(q.textContent).toContain(QUOTE);
    expect(q.querySelector("a")).toBeNull();
  });
  it("another report's quote is closed again", async () => {
    await draw([report(1), report(2)]);
    await press(button("Show their words"));
    await press($("[data-report-row='R-1']"));
    expect($("blockquote")).toBeNull();
  });
  it("a cluster is one row; its reports are gone between in the detail", async () => {
    const sorted = { ...report(1).sorted, clusterKey: "same" };
    await draw([report(1, { sorted }), report(2, { sorted })]);
    expect(host.querySelectorAll("[data-report-row]")).toHaveLength(1);
    expect($("[data-report-row]")!.textContent).toContain("2reports");
    await press(button("R-1"));
    expect($("[data-report]")!.dataset.report).toBe("R-1");
  });
  it("no buttons while a decide waits, which it names", async () => {
    await draw([report(1, { decide: "D-R1card", actions: [] })]);
    expect(buttons()).toEqual([]);
    expect($("[data-report]")!.textContent).toContain("D-R1card waits for your answer");
  });
  it("says so when there are none, and when they can't be read, with Try again", async () => {
    await draw([]);
    expect(host.textContent).toContain("No reports yet");
    vi.stubGlobal("fetch", async () => { throw new Error("down"); });
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    expect(host.textContent).toContain("couldn’t be read");
    expect(button("Try again")).toBeDefined();
  });
});

describe("the held view and its buttons", () => {
  it("why it is held, what each button does, and the server's actions alone, In my words first", async () => {
    await draw([heldOne(1)]);
    const text = $("[data-report]")!.textContent!;
    expect(text).toContain("It has a web address (in “What they said”).");
    expect(text).toContain("What each button does");
    expect(buttons()).toEqual(["In my words…", "Release", "Not a bug", "Drop"]);
  });
  it("Release and Drop act at once", async () => {
    await draw([heldOne(1)]);
    await press(button("Release"));
    await press(button("Drop"));
    expect(acts).toEqual([["R-1", "release", undefined], ["R-1", "drop", undefined]]);
  });
  it("In my words sends its text in the one action; empty and too long can't be sent", async () => {
    await draw([heldOne(1)]);
    await press(button("In my words…"));
    expect(acts).toEqual([]);
    const save = () => button("Save my words") as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    await type("x".repeat(WORDS_MAX + 1));
    expect(save().disabled).toBe(true);
    await type("  The queue shows a card twice  ");
    await press(save());
    expect(acts).toEqual([["R-1", "words", "The queue shows a card twice"]]);
    expect($("textarea")).toBeNull();
  });
  it("a refusal is said in the board's words, and the text stays", async () => {
    await draw([heldOne(1)]);
    reply = { ok: false, error: "Say it your own way" };
    await press(button("In my words…"));
    await type("theirs again");
    await press(button("Save my words"));
    expect($("[data-report]")!.textContent).toContain("Say it your own way");
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("theirs again");
  });
  it("the report acted on stays open, though another is first now", async () => {
    await draw([heldOne(1), heldOne(2)]);
    served = [heldOne(1), report(2, { status: "dropped", sorted: undefined, actions: [] })];
    await press(button("Drop"));
    expect($("[data-report]")!.dataset.report).toBe("R-2");
    expect($("[data-report]")!.textContent).toContain("Dropped.");
  });
  it("a report filed meanwhile doesn't take the place of the one in front of the designer, nor their text", async () => {
    await draw([heldOne(1)]);
    await press(button("In my words…"));
    await type("half a sentence");
    served = [heldOne(2), heldOne(1)];
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    expect(host.querySelectorAll("[data-report-row]")).toHaveLength(2);
    expect($("[data-report]")!.dataset.report).toBe("R-1");
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("half a sentence");
  });
  it("focus follows what a press replaced: Cancel's to In my words, the quote button's to the quote", async () => {
    await draw([heldOne(1)]);
    await press(button("In my words…"));
    await press(button("Cancel"));
    expect(document.activeElement).toBe($("[data-act=words]"));
    await press(button("Show their words"));
    expect(document.activeElement).toBe($("blockquote"));
  });
  it("the names and the length are the server's", () => {
    expect(WORDS_MAX).toBe(MAX_PROSE);
    const src = fs.readFileSync(path.join(import.meta.dirname, "../board/src/InMarket.tsx"), "utf8");
    for (const [k, name] of Object.entries(ACTIONS)) expect(src).toContain(`act: '${k}', name: '${name}'`);
  });
});

describe("the phone", () => {
  it("the list alone; a row's report takes its place, and the back link brings the list back", async () => {
    await draw([report(1), heldOne(2)], true);
    expect($("[data-report]")).toBeNull();
    await press($("[data-report-row='R-1']"));
    expect($("[data-report]")!.dataset.report).toBe("R-1");
    expect($("[data-report-row]")).toBeNull();
    expect(document.activeElement).toBe($("[data-market-back]"));
    await press($("[data-market-back]"));
    expect($("[data-report]")).toBeNull();
    expect(document.activeElement).toBe($("[data-report-row='R-1']"));
    expect(host.querySelectorAll("[data-report-row]")).toHaveLength(2);
  });
  it("its menu has In-market under Product where the board has feedback, and no such row elsewhere", () => {
    const rows = (over: Any) => [...renderToStaticMarkup(createElement(MenuRows, { release: null, themeButton: null, onBoard: () => {}, onMetrics: () => {}, projects: [], current: "x", usage: null, bell: null, view: "main", onView: () => {}, onPick: () => {}, ...over } as Any)).matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1]);
    expect(rows({ onMarket: () => {} }).slice(2, 6)).toEqual(["board", "market", "knowledge", "metrics"]);
    expect(rows({})).not.toContain("market");
  });
});

describe("the switch", () => {
  const tab = (over: Any) => renderToStaticMarkup(createElement(MarketTab, { held: 1, fresh: 2, icon: false, lit: false, ...over }));
  it("its name and the held and new reports together, amber while one is held and the tab isn't lit", () => {
    expect(tab({}).replace(/<[^>]+>/g, "")).toBe("In-market3, 1 held, 2 new");
    expect(tab({})).toMatch(/class="[^"]*\byou\b/);
    // the class colours nothing by itself: this rule does, on a count inside the tab (t820.mjs reads the colour drawn)
    expect(tab({})).toMatch(/class="rm-market-tab [\s\S]*class="[^"]*\bcount you\b/);
    expect(fs.readFileSync(path.join(import.meta.dirname, "../board/src/styles.css"), "utf8")).toMatch(/^\.rm-market-tab \.count\.you \{ color:var\(--rm-amber\) \}$/m);
    expect(tab({ held: 0 })).not.toMatch(/class="[^"]*\byou\b/);
    expect(tab({ lit: true })).not.toMatch(/class="[^"]*\byou\b/);
    expect(tab({ held: 0, fresh: 0 }).replace(/<[^>]+>/g, "")).toBe("In-market");
  });
  it("on the phone an icon, its name for a screen reader", () => {
    expect(tab({ icon: true })).toMatch(/<svg[\s\S]*<span class="sr-only">In-market<\/span>/);
  });
  it("only on a board with feedback; ?tab=market elsewhere is Project", () => {
    expect(shape).toContain("const marketTab = state.feedback ? [{ value: 'market'");
    expect(shape).toContain("const view = asked === 'market' && !state.feedback ? 'project' : asked;");
  });
});
