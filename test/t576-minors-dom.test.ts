// @vitest-environment jsdom
// T576 (the T541 review's minors): the card dialog's head reads each word once (the no-idea chip is "quick task", not
// "quick fix" beside the category "fix"); a study's chat names it Study, not by its slug
// (4, the Park dialog's title, went with the dialog, T872). And the preview sample: one latest release on Metrics, and ideas in the Ideas pane.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { cardIdeaMarker } from "../board/src/ly1/shape/IdeaChip";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { sampleIdeas, sampleLanded, sampleMetrics, sampleVersions } from "../board/src/sample-data";
import { CATEGORIES } from "../core/categories.mjs";
import chat from "../board/e2e/fixture/ideas-chat.json";
import state from "../board/e2e/fixture/state.json";
import metrics from "../board/e2e/fixture/metrics.json";
import landed from "../board/e2e/fixture/landed-t525.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.body.innerHTML = ""; });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ideaOf = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
const m = new Proxy({}, { get: () => () => Promise.resolve(true) });
const value = (s: Any, id: string) => ({ state: s, m, idea: ideaOf(s, id), fresh: false, view: "idea", setView: () => {}, pickIdea: () => {},
  newIdea: () => {}, newTask: () => {}, open: () => {} }) as unknown as ShapeValue;
const draw = (v: ShapeValue, el: Any = createElement(IdeaChat)) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, el)));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
describe("3: the dialog head reads each word once", () => {
  it("a card with no idea says quick task, which repeats no category's name", async () => {
    await draw(value(chat, "Q925"), cardIdeaMarker({ cardIdea: {} }, ["T1"]).label);
    expect(host.textContent).toBe("quick task");
    const words = host.textContent!.split(/\s+/);
    for (const c of CATEGORIES) expect(words).not.toContain(c.name);
  });
});

describe("5: a study is named Study", () => {
  it("its number reads Study, not its slug", async () => {
    await draw(value(chat, "study:wire-colours"));
    expect($("[data-chat-label]")!.textContent).toBe("Feature · Study");
  });
});

describe("1: the sample's Metrics names one latest release", () => {
  const releases = (state as Any).completed.releases;
  it("the newest snapshot is the sample's newest tag, dated by it; one snapshot per tag", () => {
    const list = sampleMetrics(metrics as Any, releases);
    expect(list.map(s => s.version)).toEqual(["v0.1.0", "v0.2.0", "v0.3.0", "v0.3.1"]);
    expect(list.at(-1)!.version).toBe(releases[0].tag);
    expect(list.at(-1)!.to.slice(0, 10)).toBe(releases[0].date);
    expect(list.at(-2)!.to.slice(0, 10)).toBe(releases[1].date);
    // oldest first, as the snapshots are
    expect(list.map(s => s.to)).toEqual([...list.map(s => s.to)].sort());
  });
  it("done to main's releases take the same names, the rest left out", () => {
    const map = sampleVersions(metrics as Any, releases);
    const r = sampleLanded(landed as Any, map);
    expect(r.releases.map(x => x.version)).toEqual(["v0.1.0", "v0.2.0", "v0.3.0", "v0.3.1"]);
    expect(r.releases.at(-1)).toMatchObject({ ...(landed as Any).releases.find((x: Any) => x.version === "v0.11.0"), version: "v0.3.1" });
  });
});

describe("2: the sample builds ideas", () => {
  it("Active, Parked and Done ones, each Brainstorm's chat there, its cards the sample's own", () => {
    const { ideas, questions, cardIdea } = sampleIdeas();
    expect(ideas.map(i => i.state)).toEqual(["active", "active", "parked", "done", "done"]);
    for (const i of ideas) expect(questions.find(q => q.id === i.id)).toBeTruthy();
    const codes = new Set([...(state as Any).progress.started.map((c: Any) => c.id), ...(state as Any).completed.lines.map((l: Any) => l.stats?.id).filter(Boolean)]);
    for (const c of Object.keys(cardIdea)) expect(codes).toContain(c);
    // no ids the sample's other questions use (?questions, ?assess, t69)
    for (const q of questions) expect(Number(q.id.slice(1))).toBeGreaterThan(6);
    expect(ideas.find(i => i.state === "done" && !i.dropped)!.release).toBe(releases0());
  });
});
describe("2b: the sample's Active rows say their stage", () => {
  it("each Active idea has the word the server gives it (a Build row: Building), drawn in its row, no lone spinner", async () => {
    const { ideas } = sampleIdeas();
    const active = ideas.filter(i => i.state === "active");
    for (const i of active) expect(i.badge).toBe(i.track.Build?.length ? "Building" : "Talking");
    const s = { ...(chat as Any), ideas };
    await draw({ ...value(s, "Q20") } as ShapeValue, createElement(IdeasList));
    const rows = [...document.querySelectorAll<HTMLElement>("[data-ideas=active] [data-badge]")];
    expect(rows.map(r => r.textContent)).toEqual(["Building", "Building"]);
    expect(document.querySelector("[data-ideas=active] [data-starting]")).toBeNull();
  });
});
const releases0 = () => (state as Any).completed.releases[0].tag;
