// @vitest-environment jsdom
// T820: In-market, the switch's third view (board/src/InMarket.tsx; Shape.tsx MarketTab): the list by release and cluster,
// an open report, the held view and its buttons, when the quote is asked for, and the phone's list and report. T1083: in plain
// words, its two choices first and the rest behind More.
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
  id: `R-${n}`, kind: "bug", at: "2026-12-20T12:00:00Z", project: "sundial", who: "Sundial's PM reported a problem with Ringmaster", release: "v0.56.1", commit: null, status: "new",
  sorted: { kind: "bug", area: "pc-jobs", symptom: "wrong", command: "none", clusterKey: `key-${n}`, summary: `Summary ${n}` },
  evidence: [], unchecked: 0, actions: ["task", "card", "discovery", "words", "drop", "not-a-bug"], ...over,
});
const heldOne = (n: number, over: Any = {}) => report(n, { status: "held", sorted: undefined, held: [{ rule: "url", field: "text", words: "a web address" }], says: "Your workers can't see it yet, because it has a web address in it.", actions: ["task", "release", "drop", "words", "not-a-bug"], ...over });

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
  await settle(); // an open report's words are asked for once the list is in, with a wait of their own
};
const $ = (s: string) => host.querySelector<HTMLElement>(s);
const press = async (el: HTMLElement | null | undefined) => { await act(async () => el!.click()); await settle(); };
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent === name);
/** More's rows, once pressed (the menu is drawn at the page's end). */
const more = async () => { await press($("[data-act=more]")); return [...document.querySelectorAll<HTMLElement>("[data-more]")]; };
const names = (rows: HTMLElement[]) => rows.map(e => e.firstChild!.textContent);
const pick = async (act: string) => { const rows = await more(); await press(rows.find(e => e.dataset.more === act)!.closest("button")); };
const buttons = () => [...host.querySelectorAll("[data-report-actions] button")].map(b => b.textContent);
const type = (text: string) => act(async () => {
  const box = $("textarea") as HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("the list and an open report", () => {
  it("held first, then each release; the first one waiting is open beside it, and its words alone asked for", async () => {
    await draw([report(1), heldOne(2)]);
    expect([...host.querySelectorAll("[data-market-group]")].map(e => e.getAttribute("data-market-group"))).toEqual(["held", "v0.56.1"]);
    expect($("[data-report]")!.dataset.report).toBe("R-2");
    expect(asked.filter(u => u.includes("quote"))).toEqual(["/api/feedback-quote?id=R-2"]);
  });
  it("says what these are, and why some come first", async () => {
    await draw([report(1), heldOne(2)]);
    expect($("[data-market-what]")!.textContent).toBe("Bugs and wishes about Ringmaster from your projects’ PMs.");
    expect($("[data-market-group=held]")!.textContent).toContain("Needs you first");
    expect($("[data-market-group=held]")!.textContent).toContain("Your workers can’t see these until you say what should change.");
  });
  it("a row says who wants what where there is no summary, and never the report's number", async () => {
    await draw([report(1), heldOne(2)]);
    expect($("[data-report-row='R-2'] .rm-market-title")!.textContent).toBe("Sundial's PM reported a problem");
    expect($("[data-report-row='R-2']")!.textContent, "the time tells two from one project apart").toMatch(/[A-Z][a-z]{2} \d+, \d+:\d\d [AP]M/);
    expect($("[data-report-row='R-1'] .rm-market-title")!.textContent).toBe("Summary 1");
    for (const e of host.querySelectorAll("[data-report-row]")) expect(e.textContent).not.toMatch(/R-\d/);
  });
  it("a row opens its report: summary, evidence, how many names weren't found", async () => {
    await draw([report(1, { evidence: [{ kind: "command", value: "ringmaster next", where: "in v0.56.1" }], unchecked: 2 }), heldOne(2)]);
    await press($("[data-report-row='R-1']"));
    expect($("[data-report-row='R-1']")!.getAttribute("aria-current")).toBe("true");
    expect($("[data-report] h2")!.textContent).toBe("Sundial's PM reported a problem with Ringmaster");
    expect($("[data-summary]")!.textContent).toBe("Summary 1");
    expect(asked.filter(u => u.includes("R-1"))).toEqual([]);
    expect(($("[data-details]") as HTMLDetailsElement).open).toBe(false);
    expect($("[data-details]")!.contains($("[data-evidence]"))).toBe(true);
    expect($("[data-evidence]")!.textContent).toContain("ringmaster next in v0.56.1");
    expect($("[data-evidence]")!.textContent).toContain("2 more things it names weren’t found");
  });
  it("the quote: asked for on the press, marked as one, and plain text", async () => {
    await draw([report(1)]);
    await press(button("Show their words"));
    expect(asked.filter(u => u.includes("quote"))).toEqual(["/api/feedback-quote?id=R-1"]);
    const q = $("blockquote[data-quote='R-1']")!;
    expect(q.textContent).toContain("Quote · from sundial. Only you can see this.");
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
    expect($("[data-report-row]")!.textContent).toContain("2 reports");
    await press($("[aria-label='Report 2 of 2, from sundial']"));
    expect($("[data-report]")!.dataset.report).toBe("R-1");
  });
  it("no buttons while a decide waits, which it names", async () => {
    await draw([report(1, { decide: "D-R1card", says: "A question about it waits in For you.", actions: [] })]);
    expect(buttons()).toEqual([]);
    expect($("[data-report]")!.textContent).toContain("A question about it waits in For you.");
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
  // the brief's words: none of them outside Details and More
  const OURS = /\b(held|sorting|sorter|evidence|cluster|checks?|unchecked|discovery|R-\d+)\b/i;
  const said = (e: HTMLElement) => { const c = e.cloneNode(true) as HTMLElement; c.querySelector("[data-details]")?.remove(); return c.textContent!; };
  it("who wants what, then why it waits, with their words already there and focus left alone", async () => {
    await draw([heldOne(1)]);
    const text = $("[data-report]")!.textContent!;
    expect(text.indexOf("Sundial's PM reported a problem with Ringmaster")).toBeLessThan(text.indexOf("Your workers can't see it yet, because it has a web address in it."));
    expect($("blockquote[data-quote='R-1']")!.textContent).toContain(QUOTE);
    expect(document.activeElement).toBe(document.body);
    expect($("[data-details]")!.textContent).toContain("a web address (in “What they said”)");
  });
  it("none of our own words on the page outside Details and More", async () => {
    await draw([heldOne(1), report(2), report(3, { status: "sorting", sorted: undefined, says: "Its summary is being written." }), report(4, { status: "discovery", says: "Saved as an idea.", actions: [] })]);
    for (const id of ["R-1", "R-2", "R-3", "R-4"]) {
      await press($(`[data-report-row='${id}']`));
      expect(said(host)).not.toMatch(OURS);
    }
  });
  it("two choices first, the rest behind More with what each does, and the server's actions alone", async () => {
    await draw([heldOne(1)]);
    expect(buttons()).toEqual(["Make it a task", "Dismiss", "More"]);
    const rows = await more();
    expect(names(rows)).toEqual(["Write its summary anyway", "Not a bug"]);
    for (const e of rows) expect(e.lastChild!.textContent!.length).toBeGreaterThan(20);
    await draw([heldOne(1, { actions: ["drop"] })]);
    expect(buttons()).toEqual(["Dismiss"]);
  });
  it("one whose summary only failed is tried again, by that name; a summary can be saved as an idea", async () => {
    await draw([heldOne(1, { held: [{ rule: "sorter", field: "", words: "no summary" }] })]);
    expect(names(await more())).toEqual(["Try the summary again", "Not a bug"]);
    await draw([report(2)]);
    await press($("[data-act=more]"));
    expect(names(await more())).toEqual(["Save as an idea", "Not a bug"]);
  });
  it("Dismiss and More's choices act at once", async () => {
    await draw([heldOne(1)]);
    await pick("release");
    await press(button("Dismiss"));
    expect(acts).toEqual([["R-1", "release", undefined, undefined], ["R-1", "drop", undefined, undefined]]);
  });
  it("Make it a task sends the designer's sentence in one press; empty and too long can't be sent", async () => {
    await draw([heldOne(1)]);
    const task = () => button("Make it a task") as HTMLButtonElement;
    expect($("label")!.textContent!.trim()).toBe("What should change? In your words");
    expect(task().disabled).toBe(true);
    await type("x".repeat(WORDS_MAX + 1));
    expect(task().disabled).toBe(true);
    await type("  The queue shows a card twice  ");
    await press(task());
    expect(acts).toEqual([["R-1", "task", "The queue shows a card twice", undefined]]);
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("");
  });
  it("with a summary it takes no typing, and sends the summary that was read", async () => {
    await draw([report(1)]);
    expect($("textarea")).toBeNull();
    await press(button("Make it a task"));
    expect(acts).toEqual([["R-1", "task", undefined, "Summary 1"]]);
  });
  it("a refusal is said in the board's words, and the text stays", async () => {
    await draw([heldOne(1)]);
    reply = { ok: false, error: "Say it your own way" };
    await type("theirs again");
    await press(button("Make it a task"));
    expect($("[data-report]")!.textContent).toContain("Say it your own way");
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("theirs again");
  });
  it("the report acted on stays open, though another is first now", async () => {
    await draw([heldOne(1), heldOne(2)]);
    served = [heldOne(1), report(2, { status: "dropped", sorted: undefined, says: "You dismissed it.", actions: [] })];
    await press(button("Dismiss"));
    expect($("[data-report]")!.dataset.report).toBe("R-2");
    expect($("[data-says]")!.textContent).toBe("You dismissed it.");
  });
  it("a report filed meanwhile doesn't take the place of the one in front of the designer, nor their text", async () => {
    await draw([heldOne(1)]);
    await type("half a sentence");
    served = [heldOne(2), heldOne(1)];
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    expect(host.querySelectorAll("[data-report-row]")).toHaveLength(2);
    expect($("[data-report]")!.dataset.report).toBe("R-1");
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("half a sentence");
  });
  it("a summary that comes in while they write leaves their sentence, which is what goes", async () => {
    await draw([heldOne(1)]);
    await type("Say it once");
    served = [report(1)];
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    expect($("[data-report]")!.textContent).toContain("Summary 1");
    expect(($("textarea") as HTMLTextAreaElement).value).toBe("Say it once");
    await press(button("Make it a task"));
    expect(acts).toEqual([["R-1", "task", "Say it once", undefined]]);
    // sent, or taken out again, it is the summary's page
    expect($("textarea")).toBeNull();
  });
  it("a box emptied to start over stays until they leave it, though a summary came in", async () => {
    await draw([heldOne(1)]);
    await act(async () => $("textarea")!.focus());
    await type("Say it once");
    served = [report(1)];
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    await type("");
    expect($("textarea")).not.toBeNull();
    expect((button("Make it a task") as HTMLButtonElement).disabled).toBe(true);
    await type("Say it better");
    await type("");
    await act(async () => $("textarea")!.blur());
    expect($("textarea")).toBeNull();
    await press(button("Make it a task"));
    expect(acts).toEqual([["R-1", "task", undefined, "Summary 1"]]);
  });
  it("the press that leaves an emptied box lands: the box goes, and the buttons move, only after it", async () => {
    await draw([heldOne(1)]);
    await act(async () => $("textarea")!.focus());
    await type("Say it once");
    served = [report(1)];
    await act(async () => root.render(createElement(InMarket, { state: { n: 2 } as Any, act: onAct, phone: false })));
    await settle();
    await type("");
    const dismiss = button("Dismiss")!, mouse = (e: string) => act(async () => { dismiss.dispatchEvent(new MouseEvent(e, { bubbles: true })); });
    await mouse("mousedown");
    await act(async () => $("textarea")!.blur());
    expect($("textarea")).not.toBeNull();
    await mouse("mouseup");
    await mouse("click");
    await settle();
    expect(acts).toEqual([["R-1", "drop", undefined, undefined]]);
    expect($("textarea")).toBeNull();
  });
  it("opens on the report its For you item asks for, and again when asked again", async () => {
    served = [heldOne(3), heldOne(2), heldOne(1)];
    const page = (asked: Any) => act(async () => root.render(createElement(InMarket, { state: {} as Any, act: onAct, phone: false, asked })));
    await page({ id: "R-1" }); await settle();
    expect($("[data-report]")!.dataset.report).toBe("R-1");
    await press($('[data-report-row="R-2"]'));
    expect($("[data-report]")!.dataset.report).toBe("R-2");
    await page({ id: "R-1" }); await settle();
    expect($("[data-report]")!.dataset.report).toBe("R-1");
  });
  it("focus follows what a press replaced: the quote button's to the quote", async () => {
    await draw([report(1)]);
    await press(button("Show their words"));
    expect(document.activeElement).toBe($("blockquote"));
  });
  it("the names and the length are the server's", () => {
    expect(WORDS_MAX).toBe(MAX_PROSE);
    const src = fs.readFileSync(path.join(import.meta.dirname, "../board/src/InMarket.tsx"), "utf8");
    expect(src).toContain(`const TASK = '${ACTIONS.task}', DISMISS = '${ACTIONS.drop}';`);
    for (const k of ["release", "discovery", "not-a-bug"] as const) expect(src).toContain(`act: '${k}', name: '${ACTIONS[k]}'`);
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
    expect(tab({}).replace(/<[^>]+>/g, "")).toBe("In-market3, 3 reports to look at");
    expect(tab({ fresh: 0 }).replace(/<[^>]+>/g, "")).toBe("In-market1, 1 report to look at");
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
