// @vitest-environment jsdom
// T871: Product, Knowledge and Metrics at the top, and Knowledge itself. The whole board is drawn on a computer and on a
// phone: the three, and Product's own; every address the board has had still opens its screen; the phone menu's rows;
// Knowledge's list, a document's reader with its contents list, and the line of a rule nobody decided. The sizes, the
// scrolling and the marked section: board/e2e/t871-knowledge.spec.ts, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module
import { parseDoc } from "../core/knowledge-docs.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FIXTURE = path.join(import.meta.dirname, "../board/e2e/fixture");
// reads: board/e2e/fixture
const fixture = JSON.parse(fs.readFileSync(path.join(FIXTURE, "ideas.json"), "utf8"));
const fresh = (): Any[] => fs.readdirSync(path.join(FIXTURE, "knowledge")).sort().map(f => parseDoc(fs.readFileSync(path.join(FIXTURE, "knowledge", f), "utf8"), f.slice(0, -3)));
const market = { ...fixture, feedback: { held: 0, new: 0 } };

let phone = false, root: Root | undefined;
/** What the board answers for the documents, and each address asked. */
let answer: () => Promise<Response>, asked: string[] = [];
const docs = (documents: Any[]) => async () => new Response(JSON.stringify({ ok: true, documents }), { status: 200 });
let Board: (p: object) => never;
let menu: typeof import("../board/src/ly1/PhoneMenu");
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async (url: string) => { if (!String(url).startsWith("/api/knowledge-docs")) return new Response("{}", { status: 500 }); asked.push(String(url)); return answer(); },
  });
  // a phone answers max-width, a wide window min-width, and everyone asks for reduced motion: no wipe to wait for
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q) || (phone ? /max-width/.test(q) : /min-width/.test(q)), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board") as never);
  menu = await import("../board/src/ly1/PhoneMenu");
});
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
beforeEach(() => { localStorage.clear(); asked = []; answer = docs(fresh()); menu.slide.done = true; });
afterEach(async () => { await close(); phone = false; history.replaceState(null, "", "/"); });

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const settle = async (until: () => boolean) => { for (let i = 0; i < 60 && !until(); i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const press = (sel: string) => act(async () => $(sel)!.click());
async function load(search: string, state: Any = fixture) {
  await close();
  history.replaceState(null, "", "/" + search);
  const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Board, { board: api, state: structuredClone(state), live: null, dark: true, onTheme: () => {}, updated: false })));
  await act(async () => {});
}
const view = () => $("[data-shape]")!.dataset.view;
const top = () => $$('[data-top-tabs] [role="tab"]');
const lit = () => top().filter(b => b.getAttribute("aria-selected") === "true").map(b => b.textContent);
const names = () => $$('[data-view-switch] [role="tab"]').filter(t => !t.closest("[data-flow-switch]")).map(t => t.textContent);
/** To a screen, from the top on a computer and from the menu on a phone. */
const go = async (name: string, menuRow: string, to: string) => {
  if (phone) await press("[data-menu-button]");
  await act(async () => (phone ? $(`[data-menu-row="${menuRow}"]`) : top().find(b => b.textContent === name))!.click());
  await settle(() => view() === to);
  await act(async () => {});
};
const toKnowledge = () => go("Knowledge", "knowledge", "knowledge");
const toProduct = (to: string) => go("Product", "board", to);
const open = (slug: string) => press(`[data-doc-row="${slug}"] [data-opens]`);
const reader = () => $("[data-doc-reader]");
const rule = (name: string) => $(`[data-doc-rule="${name}"]`)!;
const DOC = "light-and-mirrors";

describe("the top, on a computer", () => {
  it("is Product, Knowledge and Metrics, one lit", async () => {
    await load("");
    expect(top().map(b => b.textContent)).toEqual(["Product", "Knowledge", "Metrics"]);
    expect(lit()).toEqual(["Product"]);
    await toKnowledge();
    expect(lit()).toEqual(["Knowledge"]);
    expect(document.title).toBe("ideas: Knowledge | Ringmaster");
    await go("Metrics", "metrics", "metrics");
    expect(lit()).toEqual(["Metrics"]);
  });
});

for (const narrow of [false, true]) describe(narrow ? "on a phone" : "on a computer", () => {
  beforeEach(() => { phone = narrow; });

  it("Product holds Ideas and Build and Deploy, and In-market where the board has feedback; Knowledge and Metrics have no switch", async () => {
    await load("");
    expect(names()).toEqual(["Ideas", "Build and Deploy"]);
    await load("", market);
    expect(names()).toEqual(["Ideas", "Build and Deploy", "In-market"]);
    for (const tab of ["knowledge", "metrics"]) { await load("?tab=" + tab, market); expect(names()).toEqual([]); }
  });

  const idea = fixture.ideas.find((i: Any) => i.state === "active").id as string, item = fixture.queue.decide[0].id as string, look = fixture.queue.look[0].id as string;
  // every address the board writes or has written (no address has a #hash), and what it opens
  const LINKS: [string, string, Any?][] = [
    ["", "project"], ["?tab=project", "project"], ["?tab=work", "project"], ["?tab=done", "project"],
    [`?project=ideas&open=${item}`, "idea"], [`?project=ideas&open=${look}`, "project"], ["?project=ideas&open=eng1", "project"], // a decide opens its idea
    [`?idea=${idea}`, "project"],
    ["?tab=idea", "idea"], [`?tab=idea&idea=${idea}`, "idea"],
    ["?tab=market", "market", market], ["?tab=market", "project"],
    ["?tab=metrics", "metrics"], ["?tab=metrics&metrics=month", "metrics"],
    ["?tab=knowledge", "knowledge"],
  ];
  it("every old link opens the screen it did", async () => {
    for (const [search, to, state] of LINKS) {
      await load(search, state);
      await settle(() => view() === to); // a decide moves to its idea just after the first draw
      await act(() => new Promise(r => setTimeout(r, 50))); // and the screen stays there
      expect([search, view()]).toEqual([search, to]);
      if (!narrow) expect([search, lit()]).toEqual([search, [to === "metrics" ? "Metrics" : to === "knowledge" ? "Knowledge" : "Product"]]);
    }
    await load(`?tab=idea&idea=${idea}`);
    expect($("section[data-pane=chat]")!.dataset.idea).toBe(idea);
  });

  it("a notification's tap on work with no feature opens over Build and Deploy, from Knowledge as from Metrics", async () => {
    for (const tab of ["knowledge", "metrics"]) {
      await load("?tab=" + tab);
      expect(view()).toBe(tab);
      await act(async () => { window.dispatchEvent(new CustomEvent("rm-open", { detail: fixture.queue.run[0].id })); });
      await settle(() => view() === "project");
      expect([tab, view()]).toEqual([tab, "project"]);
    }
  });

  it("Knowledge opens on its documents, each with how much it holds; a draft says so, and a file that can't be read", async () => {
    await load("?tab=knowledge");
    expect(asked).toEqual(["/api/knowledge-docs?project=ideas"]);
    expect($$("[data-doc-row]").map(r => r.dataset.docRow)).toEqual(["levels", DOC, "saving", "sound"]);
    const words = (slug: string) => $(`[data-doc-row="${slug}"]`)!.textContent;
    expect(words(DOC)).toContain("Light and mirrors");
    expect(words(DOC)).toContain("15 rules");
    expect(words(DOC)).toContain("3 open questions");
    expect(words(DOC)).not.toContain("draft");
    expect(words("levels")).toContain("A draft, not in force yet");
    expect(words("levels")).toContain("1 open question");
    expect(words("sound")).not.toContain("open question");
    expect(words("saving")).toContain("This one can’t be read");
    expect(reader()).toBeNull();
  });

  it("a document opens in its reader: its rules by group, then what is open", async () => {
    await load("?tab=knowledge");
    await open(DOC);
    expect(reader()!.dataset.docReader).toBe(DOC);
    expect(reader()!.textContent).toContain("How a beam travels through a level");
    expect(reader()!.textContent).toContain("15 rules, from 13 of your decisions");
    expect([...reader()!.querySelectorAll("[data-doc-section]")].map(h => h.textContent)).toEqual(["The beam", "Mirrors", "Lamps", "Hints", "Open questions"]);
    expect(rule("one-source").textContent).toContain("A level has one source of light.");
    expect(rule("free-hints").textContent).toContain("Ends March 1, 2027");
    expect(reader()!.textContent).toContain("Two filters one after the other");
    // the list stays beside it on a computer, the open one marked; on a phone the reader takes its place
    expect($(`[data-doc-row="${DOC}"]`)?.getAttribute("aria-current") ?? null).toBe(narrow ? null : "true");
  });

  it("a rule nobody decided says it is from the code; one with a decision doesn't", async () => {
    await load("?tab=knowledge");
    await open(DOC);
    const said = $$("[data-doc-rule]").filter(r => r.textContent!.includes("From the code, not decided by you")).map(r => r.dataset.docRule);
    expect(said).toEqual(["redraw-each-turn", "eight-bounces", "hint-once"]);
  });

  it("a rule whose new words are decided shows them, not live yet", async () => {
    const all = fresh();
    Object.assign(all.find(d => d.slug === DOC).rules[1], { status: "decided, not live yet", next: { decision: "D-T99fade", wording: "A beam fades after twenty tiles.", card: "T99" } });
    answer = docs(all);
    await load("?tab=knowledge");
    await open(DOC);
    expect(rule("straight-lines").textContent).toContain("Decided, not live yet: A beam fades after twenty tiles.");
    expect(rule("straight-lines").textContent).toContain("It never fades with distance."); // what is true now stays
    expect($$("[data-rule-next]")).toHaveLength(1);
  });

  it("the contents list names the sections, marks the one in view, and a press goes to it", async () => {
    await load("?tab=knowledge");
    await open(DOC);
    if (narrow) {
      expect($("[data-outline]")).toBeNull(); // behind Contents
      await act(async () => $$('[data-doc-tabs] [role="tab"]').find(t => t.textContent === "Contents")!.click());
    } else expect($("[data-doc-tabs]")).toBeNull();
    expect($$("[data-outline] button").map(b => b.textContent)).toEqual(["The beam", "Mirrors", "Lamps", "Hints", "Open questions"]);
    expect($$("[data-outline] [aria-current]").map(b => b.textContent)).toEqual(["The beam"]);
    await act(async () => $$("[data-outline] button")[2]!.click());
    await settle(() => document.activeElement?.textContent === "Lamps");
    expect(document.activeElement!.tagName).toBe("H3");
    if (narrow) expect($("[data-outline]")).toBeNull(); // back to the text
    else expect($$("[data-outline] [aria-current]").map(b => b.textContent)).toEqual(["Lamps"]);
  });

  it("closing it gives the list back, with the focus on its row; Product and back keeps it open", async () => {
    await load("?tab=idea");
    await toKnowledge();
    await settle(() => !!$("[data-doc-row]"));
    await open(DOC);
    await toProduct("idea");
    expect(reader()).toBeNull();
    await toKnowledge();
    await settle(() => !!reader());
    expect(reader()!.dataset.docReader).toBe(DOC);
    await press(narrow ? "[data-doc-back]" : "[data-doc-close]");
    await settle(() => !reader());
    expect($$("[data-doc-row]")).toHaveLength(4);
    expect(document.activeElement).toBe($(`[data-doc-row="${DOC}"] [data-opens]`));
  });

  it("a file that can't be read opens to what is wrong with it", async () => {
    await load("?tab=knowledge");
    await open("saving");
    expect(reader()!.textContent).toContain("it needs the section ## Sources");
    expect($$("[data-doc-rule], [data-outline], [data-doc-tabs]")).toHaveLength(0);
  });

  it("coming back to the window reads the documents again, the open one in place; a miss keeps them", async () => {
    await load("?tab=knowledge");
    await settle(() => !!$("[data-doc-row]"));
    await open(DOC);
    const back = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); await new Promise(r => setTimeout(r, 25)); });
    const page = $(".rm-doc-page");
    const later = fresh();
    later.find(d => d.slug === DOC).rules[0].text = "A rule with new words.";
    answer = docs(later);
    await back();
    expect(reader()!.textContent).toContain("A rule with new words.");
    expect($(".rm-doc-page")).toBe(page);
    answer = async () => new Response("{}", { status: 500 });
    await back();
    expect(asked.length).toBe(3);
    expect(reader()!.textContent).toContain("A rule with new words.");
  });

  it("no documents, and a board that doesn't answer, say so; Try again asks again", async () => {
    answer = docs([]);
    await load("?tab=knowledge");
    expect($("[data-knowledge]")!.textContent).toContain("No documents yet.");
    answer = async () => new Response("{}", { status: 500 });
    await load("?tab=knowledge");
    expect($("[data-knowledge]")!.textContent).toContain("The documents couldn’t be read.");
    answer = docs(fresh());
    await act(async () => $$("[data-knowledge] button").find(b => b.textContent === "Try again")!.click());
    await settle(() => !!$("[data-doc-row]"));
    expect($$("[data-doc-row]")).toHaveLength(4);
  });
});

describe("the phone's menu", () => {
  it("has Product, Knowledge and Metrics as rows; Knowledge opens it and closes the menu", async () => {
    phone = true;
    await load("");
    await press("[data-menu-button]");
    const rows = $$("[data-menu-row]").map(r => r.dataset.menuRow);
    expect(rows.slice(rows.indexOf("board"), rows.indexOf("usage"))).toEqual(["board", "knowledge", "metrics"]);
    expect($('[data-menu-row="board"]')!.textContent).toBe("Product");
    expect($('[data-menu-row="knowledge"]')!.textContent).toBe("Knowledge");
    await press(`[data-menu-row="knowledge"]`);
    await settle(() => view() === "knowledge");
    expect($("[data-menu-button]")!.getAttribute("aria-expanded")).toBe("false");
  });
});
