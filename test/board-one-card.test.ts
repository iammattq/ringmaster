// One card per code (T127, D-pmCard, D-startedCard): a running code shows once, in In progress. Queued keeps only
// cards nobody has taken; a taken card a member carries is that member's card; one no member carries is In progress's own
// card (progress.alone); the PM's `now` drops the parts that lead with a code In progress already shows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { aloneOf, oneCard, pmLine } from "../core/board/onecard.mjs";
import { AloneCard } from "../board/src/ly1/faces";

// the strip's tooltip is a portal to document.body, which the server renderer has no use for: drawn as nothing here
vi.mock("../board/node_modules/react-dom", async (orig) => ({ ...(await orig<object>()), createPortal: () => null }));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "one-card-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const at = "2026-01-15T14:00:00.000Z";
const take = (id: string) => ({ id, text: `the ${id} task`, at });

describe("the PM's line (3)", () => {
  const shown = new Set(["B5", "B9"]);
  it("drops each part that leads with codes In progress shows", () => {
    expect(pmLine("Reviewing the onboarding pass; B5: checking eng2's numbers", shown)).toBe("Reviewing the onboarding pass");
    expect(pmLine("B5 · B9: both moving; Triage", shown)).toBe("Triage");
  });
  it("keeps a part with a code nobody shows, or with codes only partly shown", () => {
    expect(pmLine("B7: drafting the brief; B5: checking", shown)).toBe("B7: drafting the brief");
    expect(pmLine("B5 · B7: comparing", shown)).toBe("B5 · B7: comparing");
  });
  it("keeps a code named mid-sentence: only a part's leading codes count", () => {
    expect(pmLine("Reviewing B5's numbers", shown)).toBe("Reviewing B5's numbers");
  });
  it("is empty when every part is shown", () => {
    expect(pmLine("B5: checking; B9: briefed", shown)).toBe("");
  });
});

describe("the board's state with one card per code", () => {
  const state = (pm: string) => ({
    work: { people: [{ who: "PM", now: pm }, { who: "eng1", now: "B3: building it" }, { who: "eng2" }] },
    progress: { stages: { B3: { stage: "building" }, B9: { stage: "briefed" } }, started: [take("B3"), take("B9")], members: { eng1: ["B3"] } },
  });

  it("a taken card no member carries is In progress's own card (2); a carried one isn't", () => {
    expect(aloneOf(state("").progress).map(t => t.id)).toEqual(["B9"]);
    expect(oneCard(state("x")).progress.alone.map((t: { id: string }) => t.id)).toEqual(["B9"]);
  });

  it("the PM's now drops a member's code and an own card's code; nothing left clears it", () => {
    const people = (pm: string) => oneCard(state(pm)).work.people;
    expect(people("Triage; B3: reviewing eng1; B9: briefed")[0].now).toBe("Triage");
    expect(people("B3: reviewing eng1; B9: briefed")[0].now).toBe("");
    expect(people("Triage")[1]).toEqual({ who: "eng1", now: "B3: building it" }); // members untouched
  });

  it("is unchanged without progress, and the same taken twice", () => {
    const bare = { work: { people: [{ who: "PM", now: "B3: x" }] } };
    expect(oneCard(bare)).toBe(bare);
    const once = oneCard(state("Triage; B9: briefed"));
    expect(oneCard(once)).toEqual(once);
  });
});

describe("readState from the facts", () => {
  it("lists the uncarried taken card as alone, and trims the PM's now", () => {
    const repo = dir + "/proj";
    put(repo + "/.ringmaster/config.json", { name: "proj" });
    put(dir + "/machine.json", { projects: [repo] });
    put(repo + "/.ringmaster/team-status.json", {
      updated: at, done: [],
      people: [{ who: "PM", now: "Reviewing the onboarding pass; B3: checking eng1's numbers; B9: briefed" }, { who: "eng1", now: "B3: building it" }],
    });
    put(repo + "/.ringmaster/taken.json", [take("B3"), take("B9")]);
    const s = readState(repo);
    expect(s.progress.started.map((t: { id: string }) => t.id)).toEqual(["B3", "B9"]);
    expect(s.progress.alone.map((t: { id: string }) => t.id)).toEqual(["B9"]);
    expect(s.work.people.find((p: { who: string }) => p.who === "PM").now).toBe("Reviewing the onboarding pass");
  });
});

describe("the page", () => {
  it("an own card is a plain card with its stage strip", () => {
    const g = globalThis as { document?: unknown };
    g.document = { body: {} };
    let h: string;
    try { h = renderToStaticMarkup(createElement(AloneCard, { t: take("B9"), stage: { stage: "briefed" } as any, i: 2 })); }
    finally { delete g.document; }
    expect(h).toMatch(/^<article class="card" data-id="B9" data-alone="B9"/);
    expect(h).toContain("--i:2");
    expect(h).toContain('class="strip" data-stage="briefed"');
  });
});

// The whole board drawn on the server, from the sample's facts (the fixture, through oneCard as the server does): a few
// browser globals stand in; the document only after the board's modules load (sonner styles the page at import)
describe("the board drawn", () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, "../board/e2e/fixture/state.json"), "utf8"));
  const noop = () => {};
  const media = { matches: false };
  let Ly1Board: (p: object) => unknown;
  beforeAll(async () => {
    Object.assign(globalThis, { window: globalThis, addEventListener: noop, removeEventListener: noop, location: { search: "", href: "http://x/", pathname: "/" },
      matchMedia: () => ({ matches: media.matches, addEventListener: noop, removeEventListener: noop }),
      localStorage: { getItem: () => null, setItem: noop, removeItem: noop } });
    ({ Ly1Board } = await import("../board/src/ly1/Board"));
    Object.assign(globalThis, { document: { body: {}, documentElement: { classList: { contains: () => false } }, addEventListener: noop, removeEventListener: noop } });
  });
  afterAll(() => { for (const k of ["window", "addEventListener", "removeEventListener", "location", "matchMedia", "localStorage", "document"]) delete (globalThis as Record<string, unknown>)[k]; });

  const draw = (state: unknown, phone = false) => {
    media.matches = phone;
    const board = new Proxy({}, { get: () => async () => ({}) });
    return renderToStaticMarkup(createElement(Ly1Board, { board, state, live: null, dark: true, onTheme: noop, updated: false }));
  };
  /** A column's markup: from its section to the next column's (the PM's strip is a section inside In progress, T137). */
  const column = (h: string, name: string) => { const i = h.indexOf(`aria-label="${name}" data-column`); expect(i).toBeGreaterThan(-1); const next = /<section [^>]*data-column[ =>]/g; next.lastIndex = i + 1; const j = next.exec(h)?.index ?? -1; return h.slice(i, j < 0 ? undefined : j); };
  const ids = (h: string) => [...h.matchAll(/data-id="([^"]+)"/g)].map(m => m[1]);
  const taken = fixture.progress.started.map((t: { id: string }) => t.id) as string[];

  it("Queued draws no taken card (1)", () => {
    const q = ids(column(draw(oneCard(fixture)), "Queued"));
    expect(q).toEqual(expect.arrayContaining(["T7", "T8", "T6", "T9"]));
    expect(q.filter(id => taken.includes(id))).toEqual([]);
    expect(column(draw(oneCard(fixture)), "Queued")).not.toMatch(/data-started|fold-row|connectors/);
  });

  it("each code is drawn once; B9, which no member carries, as its own card after the members' (2)", () => {
    const h = draw(oneCard(fixture)), all = [...ids(column(h, "Queued")), ...ids(column(h, "In progress"))].filter(id => /^B\d/.test(id));
    expect(new Set(all).size).toBe(all.length);
    const prog = column(h, "In progress"), cards = ids(prog);
    expect(cards.at(-1)).toBe("B9");
    expect(prog.match(/data-alone="([^"]+)"/g)).toEqual(['data-alone="B9"']);
    // each member's code once, on its card: B3 and B4 both on eng1's (its id is the first, B3)
    for (const c of ["B3", "B5", "B6", "B8"]) expect(cards.filter(x => x === c)).toHaveLength(1);
    expect(prog).toContain("B4");
  });

  it("no PM card: the PM's strip tops In progress, its last 5 lines oldest first, the newest last as in a chat (L-T137b), each with its kind (T137)", () => {
    const h = draw(oneCard(fixture)), prog = column(h, "In progress");
    expect(prog).not.toMatch(/aria-label="PM:/);
    expect(prog).not.toMatch(/\+ PM/);
    const at = prog.indexOf('aria-label="PM statuses" data-pm-log');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(prog.indexOf("data-id="));
    const kinds = [...prog.matchAll(/<li data-kind="([a-z]+)"/g)].map(m => m[1]);
    expect(kinds).toEqual(fixture.pmLog.map((l: { kind: string }) => l.kind).reverse());
    expect(prog).toContain(fixture.pmLog[0].text.slice(0, 20));
    // the vitals' head is in the strip, not the header
    expect(prog).toContain("data-pm-head");
    expect(h.slice(0, h.indexOf('data-column'))).not.toMatch(/data-pm-vitals|data-pm-centre|data-pm-icon/);
  });

  it("an empty log shows the PM's now alone; past 5 lines, only the newest 5 (T137)", () => {
    const strip = (st: unknown) => { const p = column(draw(oneCard(st)), "In progress"); return p.slice(p.indexOf("data-pm-log"), p.indexOf("</section>", p.indexOf("data-pm-log"))); };
    const people = fixture.work.people.map((p: { who: string }) => p.who === "PM" ? { ...p, now: "Tidying the handoff" } : p);
    const empty = strip({ ...fixture, pmLog: [], work: { ...fixture.work, people } });
    expect([...empty.matchAll(/<li data-kind="([a-z]+)"/g)].map(m => m[1])).toEqual(["other"]);
    expect(empty).toContain("Tidying the handoff");
    const seven = Array.from({ length: 7 }, (_, i) => ({ at: fixture.pmLog[0].at, text: `line ${i}`, kind: "other" }));
    expect((strip({ ...fixture, pmLog: seven }).match(/<li data-kind=/g) ?? []).length).toBe(5);
  });

  it("In progress counts an own card: 7 / 8 in the sample, on the head and the phone's pill", () => {
    expect(column(draw(oneCard(fixture)), "In progress")).toMatch(/data-count-badge="[^"]*"[^>]*>7<\/span><span class="of"> \/ 8/);
    const phone = draw(oneCard(fixture), true), at = phone.indexOf('data-pill="In progress"');
    expect(at).toBeGreaterThan(-1);
    expect(phone.slice(at, phone.indexOf("</button>", at))).toMatch(/data-count-badge="[^"]*"[^>]*>7<\/span><span class="of"> \/ 8/);
  });
});
