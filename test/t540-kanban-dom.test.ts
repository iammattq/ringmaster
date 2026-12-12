// @vitest-environment jsdom
// T540: the kanban's four columns (Queued, In progress, In review, Done by release). Which column a card is in from its
// stage; the cards waiting on the designer first, their line a button that opens the look itself; a member on two cards
// is two cards; Done's groups (planned, none, shipped, no release ever); the heads' counts.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, type ReactNode } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { EMPTY, KanbanPartsContext, building, cautionWords, doneKey, kanbanColumns, mergedLine, namesCard, progressCards, reviewOrder, unreleased, waitsOn, type KanbanParts, type TapCardProps } from "../board/src/ly1/shape/Kanban";
import { TicketFace, agentOf, rank } from "../board/src/ly1/faces";

// the done line's dialog, down to the id it is given: the dialog grows from the card whose id is the same (levain's
// StatusCardDialog morphs from morphId(id)), so the test below reads the id and nothing else of it
vi.mock("../board/src/DoneLine", async original => ({
  ...(await original<Record<string, unknown>>()),
  DoneLineDialog: ({ id, open }: { id?: string; open: boolean }) => createElement("div", { "data-done-dialog": id ?? "", "data-open": String(open) }),
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type S = Record<string, any>;
/** The prototype's sample board (board/e2e/fixture/ideas.json): a whole state, a copy each time. */
const sample = (): S => JSON.parse(fs.readFileSync(path.resolve("board/e2e/fixture/ideas.json"), "utf8"));
const opened: unknown[] = [], members: string[] = [], watched: string[] = [];
const TapCard = ({ id, onOpen, label, children }: TapCardProps) => createElement("div", { "data-card": id, "aria-label": label, onClick: onOpen }, children);
const agentsOf = (state: S) => state.work.people.filter((p: S) => p.who !== "PM").map((p: S) => agentOf(p as never, state as never, null)).sort((a: never, b: never) => rank(a) - rank(b));
const parts = (state: S): KanbanParts => ({
  queued: createElement("div", { "data-queued-body": "" }), strip: createElement("div", { "data-strip": "" }),
  agents: agentsOf(state), openAgent: null, setOpenAgent: who => members.push(who), watch: () => undefined, watchCard: code => watched.push(code),
  target: id => (id ? state.releases?.targets?.[id] : undefined),
  poolButton: null, marks: null, chat: {} as never, TapCard,
});
const items = (state: S) => [...state.queue.decide.map((d: S) => ({ kind: "decide", id: d.id, d })), ...state.queue.look.map((l: S) => ({ kind: "look", id: l.id, l }))];
async function draw(state: S, over: S = {}) {
  const value = { state, m: { items: items(state), cut: {}, deployGo: () => Promise.resolve(true), ...over }, idea: state.ideas[0], view: "project", setView: () => {}, pickIdea: () => {}, open: (t: unknown) => opened.push(t) } as unknown as ShapeValue;
  const cols = kanbanColumns(state as never);
  await act(async () => root.render(createElement(ShapeContext.Provider, { value }, createElement(KanbanPartsContext.Provider, { value: parts(state) },
    ...cols.map(c => createElement("section", { key: c.title, "data-col": c.title }, c.body as ReactNode))))));
  return cols;
}
const col = (title: string) => host.querySelector(`[data-col="${title}"]`) as HTMLElement;
const cardsIn = (title: string) => [...col(title).querySelectorAll("[data-card]")].map(c => c.getAttribute("data-card"));

describe("which column a card is in", () => {
  /** A state with one card at `stage`, as the board's state builds it (core/board/ideas.mjs gives In review's cards). */
  const at = (stage: S | null) => {
    const progress = { stages: stage ? { T1: stage } : {}, started: stage && stage.stage !== "queued" ? [{ id: "T1", text: "a card", at: "2026-12-06T10:00:00.000Z" }] : [], members: {}, facts: {} };
    const next = stage?.stage === "queued" ? [{ id: "T1", at: "2026-12-06T10:00:00.000Z", text: "a card" }] : [];
    const state = { next, progress, ...ideasOf({ next, progress }, Date.parse("2026-12-06T12:00:00.000Z")) };
    return { queued: state.next.map(c => c.id), progress: building(state as never).map(c => c.id), review: reviewOrder(state as never).map(c => c.id) };
  };
  it("each stage: queued, building, then In review from its member's done to the merge", () => {
    expect(at({ stage: "queued" })).toEqual({ queued: ["T1"], progress: [], review: [] });
    expect(at({ stage: "building", who: "eng1" })).toEqual({ queued: [], progress: ["T1"], review: [] });
    for (const stage of ["review", "checks", "you"]) expect(at({ stage, who: "eng1" }), stage).toEqual({ queued: [], progress: [], review: ["T1"] });
  });
  it("a send-back returns it to In progress; a merged card is in neither", () => {
    expect(at({ stage: "building", who: "eng1", since: "2026-12-06T11:00:00.000Z" })).toEqual({ queued: [], progress: ["T1"], review: [] });
    expect(at(null)).toEqual({ queued: [], progress: [], review: [] });
  });
  it("the cards waiting on the designer come first, each group in the state's order", () => {
    const inReview = [{ id: "T1", text: "a" }, { id: "T2", text: "b", you: true }, { id: "T3", text: "c" }, { id: "T4", text: "d", you: true }];
    expect(reviewOrder({ inReview } as never).map(c => c.id)).toEqual(["T2", "T4", "T1", "T3"]);
    expect(reviewOrder({} as never)).toEqual([]);
  });
});

describe("the heads", () => {
  it("Queued's cards, In progress's cards being built over the pool, In review's (amber while one waits), Done's unreleased", () => {
    const state = sample();
    const cols = kanbanColumns(state as never);
    expect(cols.map(c => `${c.title} ${c.count}`)).toEqual(["Queued 2", "In progress 2", "In review 4", "Done 2"]);
    expect(cols[0].glyph).toBe("queued");
    expect(cols[1]).toMatchObject({ pool: 4 });
    expect(cols[2]).toMatchObject({ you: true, glyph: "you" });
    expect(cols[3].glyph).toBe("done");
    const calm = { ...state, inReview: state.inReview.filter((c: S) => !c.you) };
    expect(kanbanColumns(calm as never)[2]).toMatchObject({ count: 3, glyph: "idle", you: false });
  });
  it("Done counts every planned version's cards and the ones no version holds, never the shipped", () => {
    expect(unreleased({ doneGroups: [{ version: "v2", status: "planned", count: 3, cards: [] }, { version: "v3", status: "planned", count: 0, cards: [] }, { version: "v1", status: "shipped", count: 9, cards: [] }, { version: null, status: "none", count: 2, cards: [] }] } as never)).toBe(5);
    expect(unreleased({} as never)).toBe(0);
  });
});

describe("In progress", () => {
  it("one card per card being built, each its member's; a tap opens the member", async () => {
    const state = sample();
    members.length = 0;
    await draw(state);
    expect(cardsIn("In progress").sort()).toEqual(["T516", "T522"]);
    expect(col("In progress").querySelector("[data-strip]")).not.toBeNull();
    const t522 = col("In progress").querySelector('[data-card="T522"]') as HTMLElement;
    expect(t522.querySelector("[data-kanban-face]")).not.toBeNull();
    expect(t522.querySelector("button.cat")?.getAttribute("data-idea")).toBe("Q715");
    expect(col("In progress").querySelector('[data-card="T516"]')?.textContent).toContain("quick task");
    await act(async () => t522.click());
    expect(members).toEqual(["eng1"]);
  });
  it("a member on two cards is two cards; the member's dialog grows from the first", () => {
    const state = sample();
    state.progress.stages.T516.who = "eng1";
    state.work.people = state.work.people.filter((p: S) => p.who !== "eng3");
    const cards = progressCards(state as never, agentsOf(state));
    const mine = cards.filter(c => c.kind === "card" && c.a?.who === "eng1");
    expect(mine.map(c => c.key)).toEqual(["T522", "T516"]);
    expect(mine.map(c => c.kind === "card" && c.first)).toEqual([true, false]);
    // the members whose cards are all in review have no card here (theirs are In review's)
    expect(cards.map(c => c.key)).toEqual(["T522", "T516"]);
  });
  it("a member with no card being built and none in review keeps a card; a started card nobody carries is drawn alone", () => {
    const state = sample();
    state.work.people.push({ who: "helper", now: "Reading the save code", since: state.at, next: [] });
    state.progress.started.push({ id: "T530", text: "A card with no member", at: state.at });
    const cards = progressCards(state as never, agentsOf(state));
    expect(cards.find(c => c.key === "helper")?.kind).toBe("member");
    expect(cards.at(-1)).toMatchObject({ kind: "card", key: "T530", first: false });
    expect(cards.at(-1)).not.toHaveProperty("a");
  });
  it("nobody at work: the empty line", async () => {
    const state = sample();
    const review = new Set(state.inReview.map((c: S) => c.id));
    state.progress.started = state.progress.started.filter((c: S) => review.has(c.id));
    state.work.people = state.work.people.filter((p: S) => !["eng1", "eng3"].includes(p.who));
    const cols = await draw(state);
    expect(cols[1].count).toBe(0);
    expect(col("In progress").querySelector("[data-empty-line]")?.textContent).toBe(EMPTY.progress);
  });
});

describe("In review", () => {
  it("the cards waiting on the designer first, amber, their line a button that opens the look itself", async () => {
    const state = sample();
    opened.length = 0;
    await draw(state);
    expect([...col("In review").querySelectorAll("[data-review-card]")].map(c => c.getAttribute("data-review-card"))).toEqual(["T520", "T514", "T519", "T517"]);
    const you = col("In review").querySelector('[data-review-card="T520"]') as HTMLElement;
    expect(you.className).toBe("kb-you");
    expect(col("In review").querySelector('[data-review-card="T514"]')?.className).toBe("");
    const line = you.querySelector("button[data-you-line]") as HTMLButtonElement;
    expect(line.getAttribute("data-you-line")).toBe("look");
    expect(line.textContent).toContain("Look · waiting on you");
    await act(async () => line.click());
    // the line opens the look and nothing else: the card under it doesn't open too
    expect(opened).toEqual([{ kind: "look", id: "L-T520" }]);
    await act(async () => (you.querySelector("[data-card]") as HTMLElement).click());
    expect(opened.at(-1)).toEqual({ kind: "card", id: "T520" });
    expect(col("In review").querySelector('[data-review-card="T514"] [data-review-glyph]')).not.toBeNull();
    expect(you.querySelector("button.cat")?.getAttribute("data-idea")).toBe("Q712");
  });
  it("a look or decide names a card by its id, its title or its branch; a decide before a look", () => {
    expect(namesCard({ id: "L-T520" }, "T520")).toBe(true);
    expect(namesCard({ id: "L-x", title: "T520 · Light fades" }, "T520")).toBe(true);
    // the code as a whole word, as core/board/progress.mjs namesCode has it: "D-T520how" names no card
    expect(namesCard({ id: "L-x", title: "T5201 other" }, "T520")).toBe(false);
    expect(namesCard({ id: "D-T520how" }, "T520")).toBe(false);
    expect(namesCard({ id: "L-x", branch: "t520-light-fades" }, "T520")).toBe(true);
    expect(namesCard({ id: "L-x", branch: "t5200-other" }, "T520")).toBe(false);
    const its = [{ kind: "look", id: "L-T520", l: { id: "L-T520" } }, { kind: "decide", id: "D-fade", d: { id: "D-fade", title: "T520: fade per tile or per wire?" } }, { kind: "run", id: "R-T520", r: { id: "R-T520" } }];
    expect(waitsOn(its as never, "T520")).toEqual({ kind: "decide", id: "D-fade" });
    expect(waitsOn(its.slice(0, 1) as never, "T520")).toEqual({ kind: "look", id: "L-T520" });
    expect(waitsOn(its as never, "T521")).toBeUndefined();
  });
  it("a card waiting with no item in Your work keeps its amber line, as plain words", async () => {
    const state = sample();
    state.queue.look = [];
    await draw(state);
    const line = col("In review").querySelector('[data-review-card="T520"] [data-you-line]') as HTMLElement;
    expect(line.tagName).toBe("P");
  });
  it("the landing queue's line leads the column; nothing in review: the empty line", async () => {
    const state = sample();
    state.landing = "Landing: T517 tested · 6 of about 11 min";
    await draw(state);
    expect(col("In review").firstElementChild?.getAttribute("data-landing-strip")).toBe("");
    expect(col("In review").querySelector("[data-landing-strip]")?.textContent).toContain("Landing: T517 tested");
    expect(col("In progress").querySelector("[data-landing-strip]")).toBeNull();
    const none = sample();
    none.inReview = [];
    await draw(none);
    expect(col("In review").querySelector("[data-empty-line]")?.textContent).toBe(EMPTY.review);
    expect(col("In review").querySelector("[data-landing-strip]")).toBeNull();
  });
});

describe("In review's lines and their ages (T559)", () => {
  it("every In review card's status line ends in its age, as the real board's do (the fixture's facts carry the times)", async () => {
    const state = sample();
    for (const c of state.inReview) expect(c.line).toMatch(/ · \d+ (min|h|d)$/);
    await draw(state);
    for (const id of ["T514", "T519", "T517"]) {
      const age = col("In review").querySelector(`[data-review-card="${id}"] [data-status-line] .status-age`);
      expect(age?.textContent, id).toMatch(/^· \d/);
    }
  });
  it("one gap before the age: the space is the words' last (a narrow no-break space a cut drops), the line has no flex gap (the glyph keeps a margin)", async () => {
    const state = sample();
    await draw(state);
    const you = col("In review").querySelector('[data-review-card="T520"] [data-you-line]') as HTMLElement;
    const [lead, age] = [you.querySelector(".status-lead")!, you.querySelector(".status-age")!];
    expect(lead.textContent).toBe("Look · waiting on you\u202f");
    expect(age.textContent).toMatch(/^· \d/);
    // the holder's line joins the same way
    const holder = col("In review").querySelector('[data-review-card="T514"] [data-holder]') as HTMLElement;
    expect(holder.querySelector(".status-lead")!.textContent).toMatch(/\u202f$/);
    expect(holder.querySelector(".status-age")!.textContent).toMatch(/^· \d/);
    const css = fs.readFileSync(path.resolve("board/src/ly1/shape/kanban.css"), "utf8");
    const rule = /\.rmb \.kb-you-line \{([^}]*)\}/.exec(css)![1];
    expect(rule).not.toMatch(/(^|;)\s*gap\s*:/);
    expect(/\.rmb \.kb-you-line \.ic \{([^}]*)\}/.exec(css)![1]).toMatch(/margin-right:\s*0\.25rem/);
    // the age's own small lead (board.css), so a cut with no slack still has a gap
    const board = fs.readFileSync(path.resolve("board/src/ly1/board.css"), "utf8");
    expect(/\.rmb \.status-line \.status-age \{([^}]*)\}/.exec(board)![1]).toMatch(/padding-left:\s*0\.12em/);
  });
});

describe("Done, by release", () => {
  const group = (v: string) => col("Done").querySelector(`[data-release="${v}"]`) as HTMLElement;
  it("the first version, ready (T636): its pill, Release… (the Release dialog), its merged cards", async () => {
    const state = sample();
    opened.length = 0;
    await draw(state);
    const g = group("v0.37.0");
    expect(g.getAttribute("data-release-status")).toBe("ready");
    expect(g.querySelector("h3")?.textContent).toBe("v0.37.0");
    expect(g.querySelector("[data-release-pill]")?.textContent).toBe("ready");
    expect([...g.querySelectorAll("[data-kanban-face]")].length).toBe(2);
    expect(g.textContent).toContain("Merged");
    const release = g.querySelector("[data-release-open]") as HTMLButtonElement;
    expect(release.textContent).toBe("Release…");
    expect(release.disabled).toBe(false);
    await act(async () => release.click());
    expect(opened).toEqual([{ kind: "release", id: "v0.37.0" }]);
  });
  it("the last shipped version: its day, its count and notes, its cards folded until asked for; Older releases", async () => {
    await draw(sample());
    const g = group("v0.36.0");
    expect(g.querySelector("[data-release-pill]")?.textContent).toMatch(/^shipped Dec\.? 4$/);
    expect(g.querySelector("[data-release-count]")?.textContent).toBe("6 cards · release notes");
    expect(g.querySelector("[data-release-notes]")?.getAttribute("href")).toContain("releases");
    expect(g.querySelector("[data-release-open]")).toBeNull();
    expect(g.querySelector("[data-kanban-face]")).toBeNull();
    const chevron = g.querySelector("button[aria-controls]") as HTMLButtonElement;
    expect(chevron.getAttribute("aria-expanded")).toBe("false");
    await act(async () => chevron.click());
    expect([...g.querySelectorAll("[data-kanban-face]")].length).toBe(6);
    expect(col("Done").querySelector("[data-older] a")?.textContent).toBe("Older releases");
    // what isn't released yet is drawn first
    expect([...col("Done").querySelectorAll("[data-release]")].map(x => x.getAttribute("data-release"))).toEqual(["v0.37.0", "v0.36.0"]);
  });
  it("Release… is on the first planned version only, and off while it is releasing or with nothing to cut", async () => {
    const state = sample();
    state.doneGroups.splice(1, 0, { version: "v0.38.0", status: "planned", count: 0, cards: [] }, { version: null, status: "none", count: 1, cards: [{ text: "A line no version holds" }] });
    // the state's order is planned, shipped, none: the column draws the unreleased ones first
    state.doneGroups.push(state.doneGroups.splice(2, 1)[0]);
    await draw(state);
    expect([...col("Done").querySelectorAll("[data-release]")].map(x => x.getAttribute("data-release"))).toEqual(["v0.37.0", "v0.38.0", "none", "v0.36.0"]);
    expect(col("Done").querySelectorAll("[data-release-open]").length).toBe(1);
    expect(group("v0.38.0").querySelector("[data-empty-line]")?.textContent).toBe("Nothing merged for it yet.");
    expect(group("v0.38.0").querySelector("[data-release-pill]")?.textContent).toBe("planned");
    expect(group("none").querySelector("h3")?.textContent).toBe("Not in a release yet");
    expect(group("none").querySelector("[data-release-pill]")).toBeNull();
    expect(group("none").querySelector("[data-release-open]")).toBeNull();
    const going = sample();
    going.releases.versions[0].go = going.at;
    await draw(going);
    expect(group("v0.37.0").getAttribute("data-release-status")).toBe("releasing");
    expect(group("v0.37.0").querySelector("[data-release-pill]")?.textContent).toBe("releasing");
    expect((group("v0.37.0").querySelector("[data-release-open]") as HTMLButtonElement).disabled).toBe(true);
    await draw(sample(), { cut: null });
    expect((group("v0.37.0").querySelector("[data-release-open]") as HTMLButtonElement).disabled).toBe(true);
  });
  it("a ready version's pill reads ready, its Mac check while that runs or once it's down (T636: the Cut card's job); Release… cuts it", async () => {
    const pill = () => group("v0.37.0").querySelector("[data-release-pill]")?.textContent;
    const status = () => group("v0.37.0").getAttribute("data-release-status");
    const at = (v: object) => { const st = sample(); Object.assign(st.releases.versions[0], v); return st; };
    await draw(at({ status: "ready" }));
    expect([pill(), status()]).toEqual(["ready", "ready"]);
    opened.length = 0;
    const release = group("v0.37.0").querySelector("[data-release-open]") as HTMLButtonElement;
    expect(release.disabled).toBe(false);
    await act(async () => release.click());
    expect(opened).toEqual([{ kind: "release", id: "v0.37.0" }]);
    await draw(at({ status: "ready", mac: { state: "passed", sha: "abc", url: "u", at: "t" } }));
    expect(pill()).toBe("ready");
    await draw(at({ status: "ready", mac: { state: "running", sha: "abc", url: "u", at: "t" } }));
    expect([pill(), status()]).toEqual(["Mac check", "mac-check"]);
    expect(group("v0.37.0").querySelector("[data-release-pill] [data-thinking]")).not.toBeNull();
    await draw(at({ status: "ready", mac: { state: "failed", sha: "abc", url: "u", at: "t" } }));
    expect([pill(), status()]).toEqual(["Mac check failed", "mac-failed"]);
    await draw(at({ status: "ready", mac: { state: "lost", sha: "abc", url: "u", at: "t" } }));
    expect(pill()).toBe("Mac check lost");
    // the go wins: releasing
    await draw(at({ status: "ready", go: "g", mac: { state: "running", sha: "abc", url: "u", at: "t" } }));
    expect([pill(), status()]).toEqual(["releasing", "releasing"]);
  });
  it("a planned version's count (T635): plain under the caution, no icon", async () => {
    await draw(sample());
    const count = group("v0.37.0").querySelector("[data-release-count]") as HTMLElement;
    expect(count.textContent).toBe("2 cards");
    expect(count.hasAttribute("data-caution")).toBe(false);
    // on its own line under the head, as the shipped box's: the head stays T629's (version, pill, Release…)
    expect(count.matches("header + p.kb-group-line.kb-count")).toBe(true);
    expect(group("v0.37.0").querySelector("header [data-release-count]")).toBeNull();
    expect(col("Done").querySelector("[data-release-caution]")).toBeNull();
    expect(col("Done").querySelector("[data-release-prep]")).toBeNull();
    // the shipped box keeps its own line, and no count in its head
    expect(group("v0.36.0").querySelector("header [data-release-count]")).toBeNull();
  });
  it("past 10 unreleased lines (T635): the count turns amber with the caution glyph; its tooltip carries the warning's words; no Prep next release on the box (D-T635prep)", async () => {
    const state = sample();
    const what = "11 done lines haven't shipped since v0.36.0. The PM plans v0.37.0 (2 of them); it asks you to cut it when it's ready.";
    state.releases.warning = { title: "11 features and fixes since v0.36.0", what, prep: { version: "v0.37.0", count: 2 } };
    await draw(state);
    const g = group("v0.37.0");
    const count = g.querySelector("[data-release-count]") as HTMLElement;
    expect(count.matches("header + p.kb-count")).toBe(true);
    expect(count.hasAttribute("data-caution")).toBe(true);
    expect(count.textContent).toBe("2 cards");
    const icon = count.querySelector("button[data-release-caution]") as HTMLButtonElement;
    expect(icon.getAttribute("aria-label")).toBe(`Release warning: ${what}`);
    expect(icon.querySelector('[data-status="warning"]')).not.toBeNull();
    // Release… stays on the version's line (T629)
    expect(g.querySelector("header [data-release-open]")).not.toBeNull();
    // a tap (or a key) on the glyph shows the words; again hides them
    expect(document.querySelector("[data-release-caution-tip]")).toBeNull();
    await act(async () => icon.click());
    const tip = document.querySelector("[data-release-caution-tip]") as HTMLElement;
    expect(tip.getAttribute("role")).toBe("tooltip");
    expect(tip.textContent).toBe(what);
    expect(icon.getAttribute("aria-describedby")).toBe(tip.id);
    await act(async () => icon.click());
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    expect(document.querySelector("[data-release-caution-tip]")).toBeNull();
    // no Prep next release on the box, asked or not (the designer dropped it, D-T635prep)
    expect(g.querySelector("[data-release-prep], [data-prep-asked]")).toBeNull();
    expect(g.textContent).not.toContain("Prep");
    state.releases.warning.prep.asked = "2026-12-12T10:00:00.000Z";
    await draw(state);
    expect(group("v0.37.0").querySelector("[data-release-prep], [data-prep-asked]")).toBeNull();
    expect(group("v0.37.0").querySelector("[data-release-caution]")).not.toBeNull();
  });
  it("the caution is on the first planned version only; with none planned, on the lines no version holds (T635)", async () => {
    const state = sample();
    state.releases.warning = { title: "t", what: "w" };
    state.doneGroups.splice(1, 0, { version: "v0.38.0", status: "planned", count: 0, cards: [] }, { version: null, status: "none", count: 11, cards: [{ text: "A line no version holds" }] });
    await draw(state);
    expect([...col("Done").querySelectorAll("[data-release-caution]")].map(b => b.closest("[data-release]")!.getAttribute("data-release"))).toEqual(["v0.37.0"]);
    expect(group("v0.38.0").querySelector("[data-release-count]")?.textContent).toBe("0 cards");
    expect(group("none").querySelector("[data-release-count]")).toBeNull();
    state.doneGroups = state.doneGroups.filter((g: S) => g.status !== "planned");
    await draw(state);
    expect(group("none").querySelector("[data-release-count]")?.textContent).toBe("11 cards");
    expect(group("none").querySelector("[data-release-count]")?.hasAttribute("data-caution")).toBe(true);
  });
  it("the caution's words give the box's own number when the plan holds fewer than the unreleased lines (T635)", async () => {
    const state = sample();
    // a wording that doesn't name the box's count (a version ready): the box's number is added
    const what = "11 done lines haven't shipped since v0.36.0. v0.37.0 is ready: \"Cut v0.37.0\" in Your work tags it on your go.";
    state.releases.count = 11;
    state.releases.warning = { title: "t", what };
    await draw(state);
    const icon = group("v0.37.0").querySelector("[data-release-caution]") as HTMLButtonElement;
    expect(icon.getAttribute("aria-label")).toBe(`Release warning: ${what} v0.37.0 holds 2 of them.`);
    // the plans wording already names it: one number, the warning's words alone (review 2)
    const plans = "11 done lines haven't shipped since v0.36.0. The PM plans v0.37.0 (2 of them); it asks you to cut it when it's ready.";
    state.releases.warning = { title: "t", what: plans };
    await draw(state);
    const tipped = group("v0.37.0").querySelector("[data-release-caution]") as HTMLButtonElement;
    expect(tipped.getAttribute("aria-label")).toBe(`Release warning: ${plans}`);
    await act(async () => tipped.click());
    expect(document.querySelector("[data-release-caution-tip]")?.textContent).toBe(plans);
    await act(async () => tipped.click());
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    const held = "11 done lines haven't shipped since v0.36.0. You're keeping v0.37.0 open (2 of them): new work joins it; release it from Releases when you choose.";
    expect(cautionWords(held, { version: "v0.37.0", status: "planned", count: 2, cards: [] }, 11)).toBe(held);
    // the same number: the warning's words alone
    expect(cautionWords(what, { version: "v0.37.0", status: "planned", count: 11, cards: [] }, 11)).toBe(what);
    expect(cautionWords("w", { version: null, status: "none", count: 3, cards: [] }, 11)).toBe("w 3 of them aren't in a release yet.");
  });
  it("no release ever: only what isn't in a release; nothing merged: the empty line names the last release", async () => {
    const never = sample();
    never.doneGroups = [{ version: null, status: "none", count: 2, cards: [{ id: "T515", text: "Mixer input colours" }, { id: "T513", text: "Faster undo" }] }];
    never.releases.latest = null;
    const cols = await draw(never);
    expect(cols[3].count).toBe(2);
    expect([...col("Done").querySelectorAll("[data-release]")].map(x => x.getAttribute("data-release"))).toEqual(["none"]);
    expect(col("Done").querySelector("[data-older]")).toBeNull();
    expect(col("Done").querySelector("[data-empty-line]")).toBeNull();
    const since = sample();
    since.doneGroups = since.doneGroups.filter((g: S) => g.status === "shipped");
    await draw(since);
    expect(col("Done").querySelector("[data-empty-line]")?.textContent).toBe("Nothing merged since v0.36.0.");
    expect(EMPTY.done(null)).toBe("Nothing merged yet.");
    const blank = sample();
    blank.doneGroups = [];
    blank.releases.latest = null;
    await draw(blank);
    expect(col("Done").textContent).toBe("Nothing merged yet.");
  });
  it("a deploy that failed says why, on the shipped group", async () => {
    const state = sample();
    state.releases.deploy = { next: { version: "v0.36.0", command: "ringmaster release deploy v0.36.0" }, versions: { "v0.36.0": { deployFailed: { at: state.at, why: "the upload timed out" } } } };
    await draw(state);
    expect(group("v0.36.0").querySelector('[data-deploy="v0.36.0"]')?.textContent).toContain("Deploy failed: the upload timed out");
  });
  it("a done card's line: its own day, else its stats' end, else Merged alone", () => {
    expect(mergedLine({ at: "2026-12-06T10:00:00.000Z" }, { text: "x" } as never)).toMatch(/^Merged Dec\.? 6$/);
    expect(mergedLine({}, { text: "x", stats: { to: "2026-12-05T10:00:00.000Z" } } as never)).toMatch(/^Merged Dec\.? 5$/);
    expect(mergedLine({}, { text: "x" } as never)).toBe("Merged");
  });
});

describe("Queued and the columns together", () => {
  it("Queued is the board's own body; the queue empty or not, the kanban adds nothing to it", async () => {
    await draw(sample());
    expect(col("Queued").querySelector("[data-queued-body]")).not.toBeNull();
    expect(col("Queued").children.length).toBe(1);
  });

  it("two merged lines with one card number (a card and its later fix) are two cards with their own keys", () => {
    const lines = [{ id: "T518", text: "The repair", release: null, by: "none" }, { id: "T518", text: "The first fix", release: null, by: "none" }];
    const state = { completed: { lines } } as never;
    const g = { version: "v0.39.0", status: "planned", count: 2, cards: [{ id: "T518", text: "The repair" }, { id: "T518", text: "The first fix" }] } as never;
    const later = { version: "v0.40.0", status: "planned", count: 1, cards: [{ id: "T518", text: "The repair" }] } as never;
    const keys = [doneKey(state, g, 0), doneKey(state, g, 1), doneKey(state, later, 0)];
    expect(new Set(keys).size).toBe(3);
  });
  it("a done card's dialog is given the card's own id, so it grows from that card", async () => {
    const state = sample();
    await draw(state);
    const card = col("Done").querySelector("[data-card]") as HTMLElement;
    expect(host.querySelector('[data-done-dialog][data-open="true"]')).toBeNull();
    await act(async () => card.click());
    const dialog = host.querySelector('[data-done-dialog][data-open="true"]') as HTMLElement;
    expect(dialog.getAttribute("data-done-dialog")).toBe(card.getAttribute("data-card"));
    expect(dialog.getAttribute("data-done-dialog")).toContain("@");
  });
  it("Queued's face: the number and the chip (or quick task), no category; Next up on the first ready card, a held card's reason", async () => {
    const state = sample();
    const [t518, t523] = state.next;
    const face = async (props: S) => {
      await act(async () => root.render(createElement("div", { "data-face": "" }, createElement(TicketFace, { state, ...props } as never))));
      return host.querySelector("[data-face]") as HTMLElement;
    };
    const quick = createElement("span", { className: "idea-none" }, "quick task");
    // the first ready card: "Next up"
    let f = await face({ t: t518, chip: quick, first: true, version: "v0.40.0" });
    expect(f.querySelector("[data-kanban-face]")).not.toBeNull();
    expect(f.textContent).toContain("T518");
    expect(f.textContent).toContain("quick task");
    expect(f.textContent).toContain("v0.40.0");
    expect(f.textContent).toContain("Next up");
    expect(f.textContent).toContain(t518.text);
    // the category is the dialog's, not the face's
    expect(f.textContent?.toLowerCase()).not.toContain("fix" + "es");
    expect(f.querySelector(".kb-meta .cat:not([data-idea])")).toBeNull();
    // a ready card that isn't first: no line
    f = await face({ t: t518, chip: quick });
    expect(f.textContent).not.toContain("Next up");
    // an idea's card: its chip
    f = await face({ t: t518, chip: createElement("button", { className: "cat", "data-idea": "Q712" }, "Bridges"), first: true });
    expect(f.querySelector(".kb-meta button.cat")?.getAttribute("data-idea")).toBe("Q712");
    // a held card: why it waits, never "Next up" (even first)
    f = await face({ t: t523, chip: quick, first: true });
    expect(f.textContent).toContain("T523");
    expect(f.textContent).not.toContain("Next up");
    expect(f.textContent).toMatch(/Wait/);
    expect(f.textContent).toContain("T522");
  });
});

describe("who has the card now (T570)", () => {
  const T = Date.parse("2026-12-07T15:00:00.000Z"), ago = (min: number) => new Date(T - min * 60_000).toISOString();
  beforeEach(() => { vi.useFakeTimers({ now: T, toFake: ["Date", "setInterval", "clearInterval"] }); watched.length = 0; opened.length = 0; });
  afterEach(() => { vi.useRealTimers(); });
  const holder = (code: string) => host.querySelector(`[data-card="${code}"] [data-holder], [data-alone="${code}"] [data-holder]`) as HTMLElement | null;
  it("a second line under the status line on In progress and In review cards, red past its usual time; none in Queued or Done", async () => {
    const state = sample();
    state.holders = {
      T522: { kind: "member", who: "eng1", lead: "eng1 building", at: ago(12) },
      T516: { kind: "member", who: "eng3", lead: "eng3 building", at: ago(45), red: true },
      T514: { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(25), late: 20 },
      T519: { kind: "landing", who: "landing", lead: "Landing · suite", at: ago(4), of: 9, late: 18 },
      T518: { kind: "pm", who: "PM", lead: "never drawn", at: ago(1) },
    };
    await draw(state);
    expect(holder("T522")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("eng1 building · 12 min");
    expect(holder("T522")!.hasAttribute("data-red")).toBe(false);
    expect(holder("T516")!.hasAttribute("data-red")).toBe(true);
    expect(holder("T514")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("PM reviewing · 25 min");
    expect(holder("T514")!.hasAttribute("data-red")).toBe(true);
    expect(holder("T519")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("Landing · suite 4 of 9 min");
    // under T510's line, not in its place
    const t514 = host.querySelector('[data-card="T514"]')!;
    expect(t514.querySelectorAll(".status-line").length).toBe(2);
    expect(t514.querySelector(".status-line:last-child")).toBe(holder("T514"));
    expect(col("Queued").querySelector("[data-holder]")).toBeNull();
    expect(col("Done").querySelector("[data-holder]")).toBeNull();
  });
  it("the age counts on and the line turns red when it passes its usual time", async () => {
    const state = sample();
    state.holders = { T514: { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(15), late: 20 } };
    await draw(state);
    expect(holder("T514")!.hasAttribute("data-red")).toBe(false);
    await act(async () => { vi.setSystemTime(T + 6 * 60_000); vi.advanceTimersByTime(30_000); });
    expect(holder("T514")!.textContent!.replace(/[\u00a0\u202f]/g, " ")).toBe("PM reviewing · 21 min");
    expect(holder("T514")!.hasAttribute("data-red")).toBe(true);
  });
  it("a tap on it opens Watch on the card, not the card", async () => {
    const state = sample();
    state.holders = { T514: { kind: "pm", who: "PM", lead: "PM reviewing", at: ago(5), late: 20 } };
    await draw(state);
    await act(async () => holder("T514")!.click());
    expect(watched).toEqual(["T514"]);
    expect(opened).toEqual([]);
  });
  it("a card no one holds has no line", async () => {
    const state = sample();
    delete state.holders;
    await draw(state);
    expect(host.querySelector("[data-holder]")).toBeNull();
  });
});
