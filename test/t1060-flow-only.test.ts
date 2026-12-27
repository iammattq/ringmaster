// @vitest-environment jsdom
// T1060: Build and Deploy is the Flow map alone. What the columns had that nothing else did is on the map, in a card's
// window or in the PM's panel: drawn here on the whole board, from the ideas sample.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cautionWords } from "../board/src/flow/ReleaseCount";

type S = Record<string, any>;
const noop = () => {};
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const click = (el: Element, x = 0, y = 0) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y })); });
const $ = <T extends HTMLElement>(q: string, at: ParentNode = document) => at.querySelector<T>(q);
const $$ = (q: string, at: ParentNode = document) => [...at.querySelectorAll<HTMLElement>(q)];
const dialog = () => $$('[role="dialog"]').at(-1);

let close = async () => {};
afterEach(async () => { await close(); close = async () => {}; vi.restoreAllMocks(); vi.unstubAllGlobals(); history.replaceState(null, "", "/"); });

/** The ideas sample's board, `change`d, on Build and Deploy. */
async function board(change: (s: S) => void = noop, { phone = false, search = "?tab=project" } = {}) {
  (globalThis as S).IS_REACT_ACT_ENVIRONMENT = true;
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  vi.stubGlobal("ResizeObserver", Observer); vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
  // Reduce Motion, so what opens and shuts does so at once
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") || (phone && q.includes("max-width")), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  window.scrollTo = noop as never;
  Element.prototype.scrollIntoView = noop;
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  localStorage.clear();
  history.replaceState(null, "", "/" + search);
  const { Ly1Board } = await import("../board/src/ly1/Board") as unknown as { Ly1Board: (p: object) => never };
  const state: S = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
  change(state);
  const api = new Proxy({ switching: null } as S, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  const draw = () => act(async () => root.render(createElement(Ly1Board, { board: api, state: { ...state }, live: null, dark: false, onTheme: noop, updated: false })));
  await draw();
  return { state, draw };
}
const station = (n: number) => click($(`[data-station="${n}"]`)!);
const details = () => $(".flow-panel")!;

describe("the workers, in the PM's panel", () => {
  const rows = [
    { who: "eng1", status: "working", code: "T522", title: "Show the dry input" }, { who: "eng2", status: "blocked", code: "T520", reason: "Designer · Look L-T520" },
    { who: "eng3", status: "finishing" }, { who: "eng4", status: "free" },
  ];
  const panel = async (poolSlots: unknown, more: S = {}, phone = false) => {
    await board(s => Object.assign(s, { poolSlots, poolWhy: "1 card waits on you (Q-7)", ...more }), { phone });
    await click($("[data-pm-stop]")!);
    return $("[data-pm-panel]")!;
  };

  it.each([["a computer", false], ["the phone", true]])("the count and why some are free are there without a press, under the settings' row; a press opens each busy one: %s", async (_, phone) => {
    const el = await panel({ busy: 3, free: 1, rows }, {}, phone);
    const line = $<HTMLButtonElement>("button[data-pool-line]", el)!;
    expect(line.textContent).toBe("3 busy · 1 free: 1 card waits on you (Q-7)");
    expect($("[data-pool-row]", el)!.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const list = document.getElementById(line.getAttribute("aria-controls")!)!;
    expect([line.getAttribute("aria-expanded"), list.hidden]).toEqual(["false", true]);
    await click(line);
    expect([line.getAttribute("aria-expanded"), list.hidden]).toEqual(["true", false]);
    expect($$("li", list).map(l => l.textContent)).toEqual([
      "eng1 · workingT522 · Show the dry input", "eng2 · blockedT520Designer · Look L-T520", "eng3 · finishing", "1 free"]);
    await click(line);
    expect(list.hidden).toBe(true);
  });

  it("a worker with no card is a press that opens Watch on it, when it can be watched; one with a card isn't (its window has Watch)", async () => {
    const el = await panel({ busy: 3, free: 1, rows }, { hidden: ["eng1", "eng3"] });
    await click($("button[data-pool-line]", el)!);
    expect($$("li button", el).map(b => b.getAttribute("aria-label"))).toEqual(["eng3, finishing. Watch eng3"]);
    await click($("li button", el)!);
    expect(dialog()!.textContent).toContain("eng3");
  });

  it.each([["eng2", 1], ["eng3", 2]])("a worker with no card, or on a card no one holds, is a press: Watch, or its own window when it can't be watched (%s)", async (who, i) => {
    const el = await panel({ busy: 3, free: 1, rows }, { hidden: ["eng1"], holders: {} });
    await click($("button[data-pool-line]", el)!);
    expect($$("li button", el).map(b => b.getAttribute("aria-label"))).toEqual(["eng1, working. Watch eng1", "eng2, blocked. Open its details", "eng3, finishing. Open its details"]);
    await click($$("li button", el)[i]);
    await wait(50);
    expect($$('[role="dialog"]').some(d => !d.contains(el) && !el.contains(d) && d.textContent!.includes(who))).toBe(true);
  });

  it("says so when the count failed; an older state, with none, has no line", async () => {
    expect($("[data-pool-line]", await panel(null))!.textContent).toBe("Worker count unavailable");
    await close();
    expect($("[data-pool-line]", await panel(undefined))).toBeNull();
  });
});

describe("the release warning, on the map's count (T635)", () => {
  const what = "11 done lines haven't shipped since v0.36.0. The PM plans v0.37.0 (2 of them); it asks you to cut it when it's ready.";
  const warn = (s: S) => { s.releases.count = 11; s.releases.warning = { title: "t", what }; };
  const count = (v: string) => $(`[data-version="${v}"] [data-release-count]`, details());

  it("none at 10: the count alone", async () => {
    await board(s => { s.releases.count = 10; });
    await station(6);
    expect(count("v0.37.0")!.textContent).toBe("2 cards");
    expect(count("v0.37.0")!.hasAttribute("data-caution")).toBe(false);
    expect($("[data-release-caution]")).toBeNull();
  });

  it("past 10: Release's count is amber with a glyph, whose press says why and again hides it", async () => {
    await board(warn);
    await station(6);
    expect(count("v0.37.0")!.hasAttribute("data-caution")).toBe(true);
    const icon = $("[data-release-caution]", count("v0.37.0")!)!;
    expect(icon.getAttribute("aria-label")).toBe(`Release warning: ${what}`);
    await click(icon);
    const tip = $("[data-release-caution-tip]")!;
    expect([tip.getAttribute("role"), tip.textContent, icon.getAttribute("aria-describedby")]).toEqual(["tooltip", what, tip.id]);
    await click(icon);
    await wait(400);
    expect($("[data-release-caution-tip]")).toBeNull();
  });

  it("on the first planned version only; with none planned, on Merged's cards in no version", async () => {
    const loose = { version: null, status: "none", count: 11, cards: [{ id: "T600", text: "A line no version holds" }] };
    await board(s => { warn(s); s.doneGroups.splice(1, 0, { version: "v0.38.0", status: "planned", count: 0, cards: [] }, loose); });
    await station(5);
    expect(count("v0.38.0")!.textContent).toBe("0 cards");
    expect($("[data-release-caution]", details())).toBeNull();
    await close();
    await board(s => { warn(s); s.doneGroups = [loose, ...s.doneGroups.filter((g: S) => g.status === "shipped")]; });
    await station(5);
    expect(count("none")!.textContent).toBe("11 cards");
    expect(count("none")!.hasAttribute("data-caution")).toBe(true);
    expect($('[data-version="none"] [data-row="T600"]')).not.toBeNull();
  });

  it("its words give the group's own number when it holds fewer, unless they already name it", () => {
    const g = (version: string | null, count: number) => ({ version, status: version ? "planned" as const : "none" as const, count, cards: [] });
    const ready = "11 done lines haven't shipped since v0.36.0. v0.37.0 is ready.";
    const held = "11 done lines haven't shipped since v0.36.0. You're keeping v0.37.0 open (2 of them): new work joins it.";
    expect(cautionWords(ready, g("v0.37.0", 2), 11)).toBe(ready + " v0.37.0 holds 2 of them.");
    expect(cautionWords(ready, g("v0.37.0", 11), 11)).toBe(ready);
    expect(cautionWords(what, g("v0.37.0", 2), 11)).toBe(what);
    expect(cautionWords(held, g("v0.37.0", 2), 11)).toBe(held);
    expect(cautionWords("w", g(null, 3), 11)).toBe("w 3 of them aren't in a release yet.");
  });
});

describe("the map's details", () => {
  it("a version's Mac check: its mark while it runs, and why in its hover words", async () => {
    const pill = () => $("[data-release-pill]", details())!;
    await board(s => { s.releases.versions[0].mac = { state: "running", sha: "a", url: "u", at: s.at }; });
    await station(6);
    expect([pill().textContent, pill().title, !!pill().firstElementChild]).toEqual(["Mac check", "Its Mac check is running", true]);
    await close();
    await board(s => { s.releases.versions[0].mac = { state: "failed", sha: "a", url: "u", at: s.at }; });
    await station(6);
    expect([pill().textContent, pill().title, !!pill().firstElementChild]).toEqual(["Mac check failed", "Its Mac check failed: the PM fixes it before the tag", false]);
  });

  it("says how many more cards a version holds than are listed", async () => {
    await board();
    await station(6);
    expect($("[data-more]")).toBeNull();
    await close();
    await board(s => { s.doneGroups[0].count = 52; });
    await station(6);
    expect($("[data-more]", details())!.textContent).toBe("and 50 more");
  });

  it.each([["a computer", false], ["the phone", true]])("a press or Enter on a row opens its card's window, a card past the ten the map draws too: %s", async (_, phone) => {
    const late = Array.from({ length: 12 }, (_, i) => ({ id: "T" + (601 + i), text: "Late card " + (i + 1), at: "2026-12-05T15:00:00.000Z" }));
    await board(s => {
      Object.assign(s.doneGroups[0], { count: 12, cards: late });
      s.completed.lines.push(...late.map(c => ({ id: "F" + c.id.slice(1), text: `${c.text} (${c.id})` })));
    }, { phone });
    const windows = () => $$('[role="dialog"]').filter(d => d.textContent!.includes("Late card 12"));
    await station(6);
    expect($('[data-chip="T612"]')).toBeNull();
    const row = $('[data-row="T612"]', details())!;
    expect([row.tagName, row.getAttribute("aria-label")]).toEqual(["BUTTON", "T612, Late card 12"]);
    // a real button's own click on Enter: jsdom has none
    const key = (k: string) => act(async () => { if (k === "Enter") (document.activeElement as HTMLElement).click(); else document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
    for (const press of [() => click($(".queue-title", row)!), () => key("Enter")]) {
      await press();
      await wait(50);
      expect(windows()).toHaveLength(1);
      await key("Escape");
      await wait(400);
      expect(windows()).toHaveLength(0);
      expect(document.activeElement).toBe(row);
    }
  });

  it("two landed lines with one card's number each open their own; one that only names a card doesn't take its number", async () => {
    await board(s => {
      s.doneGroups[0].cards = [{ id: "T700", text: "The first go (T700)" }, { id: "T700", text: "Its later fix (T700)" }, { id: "T701", text: "The card itself" }];
      const stats = (id: string) => ({ ...s.completed.lines.find((l: S) => l.stats).stats, id });
      s.completed.lines.unshift({ id: "F900", text: "Its later fix (T700)", stats: stats("T700") }, { id: "F899", text: "The first go (T700)", stats: stats("T700") },
        { id: "F898", text: "Tidied after it (T701)" }, { id: "F897", text: "The card itself", stats: stats("T701") });
    });
    await station(6);
    const rows = $$("[data-row]", details());
    for (const [words, id] of [["The first go", "F899"], ["Its later fix", "F900"], ["The card itself", "F897"]]) {
      await click(rows.find(r => r.textContent!.includes(words))!);
      await wait(50);
      expect($$('[role="dialog"]').map(d => d.textContent).join(" ")).toContain(id);
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      await wait(400);
    }
  });

  it("a number used again: the card at work opens, not its old landed line", async () => {
    await board(s => {
      s.progress.stages.T522 = { stage: "queued", nobody: true }; s.holders = {};
      s.completed.lines.unshift({ id: "F900", text: "What it was before (T522)", stats: { ...s.completed.lines.find((l: S) => l.stats).stats, id: "T522" } });
    });
    await station(0);
    await click($('[data-row="T522"]', details())!);
    await wait(50);
    const words = $$('[role="dialog"]').map(d => d.textContent).join(" ");
    expect(words).toContain("Not started");
    expect(words).not.toContain("F900");
  });

  it("a card taken with nobody on it says so in Queued's details, and opens", async () => {
    await board(s => { s.progress.stages.T522 = { stage: "queued", nobody: true }; s.holders = {}; });
    await station(0);
    const row = $('[data-row="T522"]', details())!;
    expect(row.textContent).toContain("Nobody on it");
    expect(row.getAttribute("aria-label")).toContain("Not started: taken, and nobody is on it");
    await click(row);
    await wait(50);
    expect($$('[role="dialog"]').some(d => d.textContent!.includes("Not started"))).toBe(true);
  });

  const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await wait(400); };
  it("a line with no card opens its own window too, with its whole words and the version it is in (T1064)", async () => {
    const words = "A line with no number, which says at some length what it changed and why that was worth doing before the rest of it";
    await board(s => { s.doneGroups[0].cards.push({ text: words }, { text: "Words no landed line has" }); s.completed.lines.unshift({ id: "F950", text: words, release: null }); });
    await station(6);
    const version = $("[data-version]", details())!.dataset.version!;
    for (const [start, whole] of [["A line with no number", words], ["Words no landed line has", "Words no landed line has"]] as const) {
      await click($$("[data-row]", details()).find(r => r.textContent!.includes(start))!);
      await wait(50);
      expect(dialog()!.textContent).toContain(whole);
      expect($("[data-landed-in]", dialog())!.textContent).toBe("Planned for " + version);
      await escape();
    }
  });

  it("a card's window has what its row leaves out: who has it, what goes on, the whole request (T1064)", async () => {
    const asked = "T522: The whole of what was asked for, in the designer's own words, down to the very last of them";
    const now = () => $("[data-card-now]", dialog())!.textContent!;
    // with its member in Building
    await board(s => { s.progress.started.find((t: S) => t.id === "T522").text = asked; });
    await station(1);
    await click($('[data-row="T522"]', details())!);
    await wait(50);
    expect(now()).toMatch(/^T522Building/);
    expect(now()).toContain("Request" + asked);
    await close();
    // in Review with no member's window, and one that only the landing round names
    await board(s => {
      s.progress.started.find((t: S) => t.id === "T522").text = asked;
      s.progress.members = {}; s.work.people = [];
      s.progress.stages.T522 = { stage: "review", who: "eng1" };
      s.holders = { T522: { kind: "pm", who: "PM", lead: "PM reviewing", at: s.at } };
      s.landingProgress = { cards: ["T999"], at: s.at };
    });
    await station(2);
    await click($('[data-row="T522"]', details())!);
    await wait(50);
    expect(dialog()!.textContent).toContain(asked);
    expect(now()).toMatch(/^T522Review.*Witheng1NowPM reviewing/);
    await escape();
    await station(4);
    await click($('[data-row="T999"]', details())!);
    await wait(50);
    expect(now()).toMatch(/^T999Landing CI/);
    expect(dialog()!.textContent).toMatch(/T999Landing(?! CI).*No title yet/);
  });

  it("Landing CI: the round's step, its clock and its bar; the whole line in plain words when no round runs", async () => {
    const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    await board(s => { s.landing = "Landing T517: whole suite"; s.landingProgress = { cards: ["T517"], at: at(4), step: "whole suite", stepAt: at(3), stepAbout: 400 }; });
    await station(4);
    expect($(".landing-timer", details())!.textContent).toMatch(/^Landing: T517 · 4:0\d · about 6:40/);
    expect($('.landing-timer [data-part="track"]', details())).not.toBeNull();
    await close();
    await board(s => { s.landing = "Landing paused: freeze until Monday"; });
    await station(4);
    expect($("[data-landing]", details())!.textContent).toBe("Landing paused: freeze until Monday");
    expect($(".landing-timer")).toBeNull();
  });
});

describe("Watch, in a card's window", () => {
  it.each([["a computer", false], ["the phone", true]])("who has the card, for how long, and the button that opens Watch on it: %s", async (_, phone) => {
    await board(noop, { phone, search: "?open=eng1" });
    await wait(50);
    const row = $('[data-card-watch="T522"]')!;
    expect(row.textContent).toMatch(/^eng1 building\s· .*Watch$/);
    await click($("button", row)!);
    expect(dialog()!.textContent).toContain("T522");
    expect($('[data-watch-card="T522"]', dialog())!.dataset.watchShows).toBe("story"); // eng1 isn't running hidden here
  });

  it("not in the window of one no one holds", async () => {
    await board(s => { s.holders = {}; }, { search: "?open=eng1" });
    await wait(50);
    expect(dialog()!.textContent).toContain("T522");
    expect($("[data-card-watch]")).toBeNull();
  });
});

describe("a project with no task (T960)", () => {
  it.each([["a computer", false], ["the phone", true]])("Build and Deploy says what it will show, with no map: %s", async (_, phone) => {
    await board(s => {
      Object.assign(s, { next: [], inReview: [], doneGroups: [], progress: { stages: {}, started: [], members: {} } });
      s.completed = { ...s.completed, lines: [], releases: [] };
    }, { phone });
    expect($("[data-no-tasks]")!.textContent).toBe("No tasks yet. Once there is one, a map here shows where each task is, from the queue to production.PM · Not running");
    expect($(".rm-flow")).toBeNull();
    expect($("[data-column-head]")).toBeNull();
    // the PM's stop is on the map, so their panel opens from here: Start the PM and the workers are in it
    const pm = $("[data-pm-open]")!;
    expect(pm.textContent).toBe("PM · Not running");
    await click(pm);
    expect($("[data-pm-panel]")!.textContent).toContain("Start the PM");
    expect($("[data-pm-panel] [data-pool-row]")).not.toBeNull();
  });
});

describe("the map alone", () => {
  it.each([["a computer", false], ["the phone", true]])("Build and Deploy is the map, with no second pair of tabs: %s", async (_, phone) => {
    await board(noop, { phone });
    expect($(".rm-flow .flow-map")).not.toBeNull();
    expect($(".rm-shell")).toBeNull();
    const names = $$('[role="tab"], [role="radio"]').map(t => t.textContent ?? "");
    expect(names.filter(n => /flow|column/i.test(n))).toEqual([]);
  });

  it.each(["?tab=project", "?tab=project&view=columns"])("an address from before opens the map: %s", async search => {
    await board(noop, { search });
    expect($(".rm-flow .flow-map")).not.toBeNull();
  });

  it("a map that throws says so in its own place; the bar, For you and Ideas keep working", async () => {
    vi.resetModules(); // the board reads ?throw= from the address once, as it loads
    vi.spyOn(console, "error").mockImplementation(noop);
    await board(noop, { search: "?tab=project&throw=map" });
    expect($(".rm-flow")).toBeNull();
    expect(document.body.textContent).toContain("Forced render error on map");
    expect($(".fy-bar")).not.toBeNull();
    const ideas = $$('[data-view-switch] button, [data-view-switch] [role="tab"]').find(b => b.textContent?.startsWith("Ideas"))!;
    await click(ideas);
    for (let i = 0; i < 50 && !$('[data-pane="ideas"]'); i++) await wait(20); // the fade between the two
    expect($('[data-shell="idea"] [data-pane="ideas"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain("Forced render error on map");
  });
});
