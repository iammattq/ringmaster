// @vitest-environment jsdom
// T948: Knowledge's documents in a container for each domain the board gives: closed at first, its count on it, a domain
// with no document greyed with nothing to open. What you open is kept by project; with no domains it is one list, as T871's
// test has it. How they look, light and dark: board/e2e/t948.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module
import { parseDoc } from "../core/knowledge-docs.mjs";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const DIR = path.join(import.meta.dirname, "../board/e2e/fixture/knowledge");
const STATE = JSON.parse(fs.readFileSync(path.join(DIR, "../ideas.json"), "utf8"));
const DOMAINS = [{ key: "mechanics", name: "Mechanics" }, { key: "platform", name: "Platform" }, { key: "audio", name: "Audio" }];
const IN: Record<string, string> = { levels: "mechanics", "light-and-mirrors": "mechanics", sound: "audio" }; // saving is in none
const documents = (): Any[] => fs.readdirSync(DIR).sort().map(f => parseDoc(fs.readFileSync(path.join(DIR, f), "utf8"), f.slice(0, -3))).map(d => ({ ...d, domain: IN[d.slug] }));

let reply: Any, root: Root | undefined, K: typeof import("../board/src/Knowledge"), D: typeof import("../board/src/KnowledgeDomains");
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response(JSON.stringify(reply), { status: 200 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, scrollTo: noop, getAnimations: () => [] });
  K = await import("../board/src/Knowledge");
  D = await import("../board/src/KnowledgeDomains");
});
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const close = async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); };
let doc: string | null = null;
const draw = (phone: boolean, project: string) => root!.render(createElement(K.Knowledge as Any, { key: project, project, phone, doc, onDoc: (s: string | null) => { doc = s; draw(phone, project); }, at: { current: 0 }, rule: null, onRule: () => {}, sending: { state: STATE, send: async () => ({ ok: true }), see: () => {} } }));
async function load(phone = false, project = "ideas") { await close(); root = createRoot(document.body.appendChild(document.createElement("div"))); await act(async () => draw(phone, project)); await act(async () => {}); }
const settle = async (until: () => boolean) => { for (let i = 0; i < 60 && !until(); i++) await act(() => new Promise(r => setTimeout(r, 25))); };
const press = (sel: string) => act(async () => $(sel)!.click());
const head = (key: string) => $(`[data-domain="${key}"] [data-domain-head]`);
const toggle = async (key: string) => { const was = head(key)!.getAttribute("aria-expanded"); await press(`[data-domain="${key}"] [data-domain-head]`); await settle(() => was === "false" || !$(`#domain-${key}`)); };
const rows = (key: string) => $$(`[data-domain="${key}"] [data-doc-row]`).map(r => r.dataset.docRow);
beforeEach(() => { localStorage.clear(); doc = null; reply = { ok: true, documents: documents(), domains: DOMAINS }; });
afterEach(close);

for (const phone of [false, true]) describe(phone ? "on a phone" : "on a computer", () => {
  it("a container for each domain, in the project's order, closed, with its count", async () => {
    await load(phone);
    expect($$("[data-domain]").map(d => [d.dataset.domain, d.querySelector("h2")!.textContent])).toEqual([["mechanics", "Mechanics2, 2 documents"], ["platform", "Platform0, 0 documents"], ["audio", "Audio1, 1 document"]]);
    expect($$("[data-domain-head]").map(b => b.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect($$("[data-domain] [data-doc-row]")).toEqual([]);
  });

  it("one with no document is there with nothing to press; a document in no domain is under them, never hidden", async () => {
    await load(phone);
    expect($('[data-domain="platform"]')!.dataset.empty).toBe("true");
    expect(head("platform")).toBeNull();
    expect($$("[data-doc-row]").map(r => r.dataset.docRow)).toEqual(["saving"]);
    reply.documents.find((d: Any) => d.slug === "sound").domain = "gone";
    await load(phone);
    expect($$("[data-doc-row]").map(r => r.dataset.docRow)).toEqual(["saving", "sound"]);
  });

  it("opens and closes at its head, on its own; what is open is kept for that project alone", async () => {
    await load(phone);
    await toggle("mechanics");
    expect(rows("mechanics")).toEqual(["levels", "light-and-mirrors"]);
    expect(rows("audio")).toEqual([]);
    await load(phone);
    expect(rows("mechanics")).toHaveLength(2);
    await load(phone, "other");
    expect(rows("mechanics")).toEqual([]);
    await load(phone);
    await toggle("mechanics");
    expect(rows("mechanics")).toEqual([]);
    await load(phone);
    expect(rows("mechanics")).toEqual([]);
  });

  it("a document opened by a link has its domain open; closing it puts the focus on its card", async () => {
    doc = "sound";
    await load(phone);
    expect($("[data-doc-reader]")!.dataset.docReader).toBe("sound");
    await press(phone ? "[data-doc-back]" : "[data-doc-close]");
    await settle(() => !$("[data-doc-reader]"));
    expect(rows("audio")).toEqual(["sound"]);
    expect(document.activeElement).toBe($('[data-doc-row="sound"] [data-opens]'));
  });
});

it("with its domain closed beside the reader, closing the document puts the focus on the domain's head", async () => {
  doc = "sound";
  await load();
  await toggle("audio");
  expect(rows("audio")).toEqual([]);
  await press("[data-doc-close]");
  await settle(() => !$("[data-doc-reader]"));
  expect(document.activeElement).toBe(head("audio"));
});

it("a domain closed beside its open document stays closed as you come back to the tab", async () => {
  doc = "sound";
  await load();
  await toggle("audio");
  await load();
  expect($("[data-doc-reader]")).not.toBeNull();
  expect(rows("audio")).toEqual([]);
  await press("[data-doc-close]"); // and opening it afresh opens the domain again
  doc = "sound";
  await load();
  expect(rows("audio")).toEqual(["sound"]);
  await press("[data-doc-close]");
});

it("storage that holds something else, or none, opens nothing and breaks nothing", async () => {
  for (const bad of ["{", "7", '{"mechanics":true}', "[1]"]) { localStorage.setItem("ringmaster:domains:ideas", bad); await load(); expect($$('[aria-expanded="true"]')).toEqual([]); }
});

it("with no domains the documents are one list", async () => {
  for (const domains of [undefined, []]) { reply.domains = domains; await load(); expect($$("[data-domain]")).toEqual([]); expect($$("[data-doc-row]")).toHaveLength(4); }
});

it("every domain has its own icon and colour within its project; an unknown one has the plain pair", () => {
  const sets = [["board", "look", "conversation", "team", "landing", "release", "machine", "cost", "reach"], ["mechanics", "economy", "progression", "art", "audio", "tech", "platform", "harness"]];
  expect(Object.keys(D.LOOKS).sort()).toEqual(sets.flat().sort());
  for (const keys of sets) {
    expect(new Set(keys.map(k => D.lookOf(k).Icon)).size).toBe(keys.length);
    expect(new Set(keys.map(k => D.lookOf(k).color)).size).toBe(keys.length);
  }
  for (const k of ["nothing", "constructor", "toString"]) expect(D.lookOf(k).color).toBe("grey");
});
