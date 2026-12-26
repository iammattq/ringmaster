// @vitest-environment jsdom
// T948: a Knowledge document names its domain in its own header, and the project's knowledge/domains.json lists them
// (core/knowledge-docs.mjs); the daily check tells the PM of one that names none, or one that isn't there. On the board the
// documents are in a container for each domain: closed at first, its count on it, a domain
// with no document greyed with nothing to open. What you open is kept by project; with no domains it is one list, as T871's
// test has it. How they look, light and dark: board/e2e/t948.mjs, on the PC.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { domainProblems, run } from "../core/knowledge-check.mjs";
import { domainOf, parseDoc, readDocs, readDomains } from "../core/knowledge-docs.mjs";
import { withFields } from "../core/okf.mjs";
import { projectPaths } from "../core/paths.mjs";

/** The scratch folder: core/paths.mjs reads where the machine config is once, at import. */
const dir = await vi.hoisted(async () => {
  const [fs, os, path] = await Promise.all([import("node:fs"), import("node:os"), import("node:path")]);
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t948-"));
  Object.assign(process.env, { RINGMASTER_CONFIG: at + "/machine.json", RINGMASTER_STATE_ROOT: at + "/states", RINGMASTER_PROJECT: at + "/none" });
  for (const k of ["RINGMASTER_PROJECT_CONFIG", "RINGMASTER_PROJECT_CONFIG_ROOT"]) delete process.env[k];
  return at;
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
// reads: board/e2e/fixture
const DIR = path.join(import.meta.dirname, "../board/e2e/fixture/knowledge");
const STATE = JSON.parse(fs.readFileSync(path.join(DIR, "../ideas.json"), "utf8"));
const DOMAINS = [{ key: "mechanics", name: "Mechanics" }, { key: "platform", name: "Platform" }, { key: "audio", name: "Audio" }];
const IN: Record<string, string> = { levels: "mechanics", "light-and-mirrors": "mechanics", sound: "audio" }; // saving is in none
/** The fixture's documents, each with its header, as files: [slug, text]. */
const FILES = fs.readdirSync(DIR).sort().map(f => [f.slice(0, -3), fs.readFileSync(path.join(DIR, f), "utf8")] as const)
  .map(([slug, text]) => [slug, withFields(text, [["type", "rules"], ["domain", IN[slug] ?? ""]])] as const);
const documents = (): Any[] => FILES.map(([slug, text]) => parseDoc(text, slug));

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

let repo: string, n = 0;
const p = () => projectPaths(repo) as Any;
const put = (rel: string, v: unknown) => { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const LIST = ".ringmaster/knowledge/domains.json", DOCS = ".ringmaster/knowledge/documents/";
beforeEach(() => { repo = path.join(dir, `proj${++n}`); put(".ringmaster/config.json", { name: `proj${n}`, dataDir: ".ringmaster", knowledge: "private" }); });

describe("a document's domain", () => {
  it("is its header's, quoted or not; none for no header, no line, and a line that can't be read", () => {
    const of = (header: string) => domainOf(`---\ntype: rules\n${header}---\n# A\n`);
    expect([of("domain: audio\n"), of('domain: "audio" # sound\n'), of("domain:  audio \n")]).toEqual(["audio", "audio", "audio"]);
    for (const h of ["", "domain:\n", "domain: [audio]\n", "domain: @audio\n", "domain: audio\ndomain: art\n"]) expect(of(h), h).toBe("");
    expect(domainOf("# A\n\ndomain: audio\n")).toBe("");
  });
  it("comes with the document, one with an error too, and changes nothing else that is read of it", () => {
    const [slug, text] = FILES.find(([s]) => s === "sound")!;
    expect(parseDoc(text, slug)).toMatchObject({ domain: "audio", error: "" });
    expect({ ...parseDoc(text, slug), domain: "" }).toEqual(parseDoc(withFields(text, [["domain", ""]]), slug));
    const bad = parseDoc(text.replace("## Rules", "## Other"), slug);
    expect(bad.error).not.toBe(""); expect(bad.domain).toBe("audio");
  });
});

describe("the project's domains", () => {
  it("are its list's keys and names in its order, given with its documents; no list gives none", () => {
    for (const [slug, text] of FILES) put(`${DOCS}${slug}.md`, text);
    expect(readDocs(p())).not.toHaveProperty("domains");
    put(LIST, { domains: DOMAINS.map(d => ({ ...d, definition: "What it is." })) });
    const got = readDocs(p()) as Any;
    expect(got.domains).toEqual(DOMAINS);
    expect(Object.fromEntries(got.documents.map((d: Any) => [d.slug, d.domain]))).toEqual({ ...IN, saving: "" });
  });
  it.each([
    ["not JSON", "{", /isn't JSON/], ["no list", "{}", /no list/], ["null", "null", /no list/],
    ["a key that isn't one", { domains: [{ key: "A b", name: "A" }] }, /domain 1 /], ["no name", { domains: [DOMAINS[0], { key: "art", name: " " }] }, /domain 2 /],
    ["a key twice", { domains: [DOMAINS[0], DOMAINS[0]] }, /domain 2 /], ["an empty entry", { domains: [null] }, /domain 1 /], ["too big", " ".repeat(1 << 19), /can't be read/],
  ])("one that can't be read is no domains, and the documents are still listed: %s", (_, list, why) => {
    put(DOCS + "sound.md", FILES.find(([s]) => s === "sound")![1]); put(LIST, list);
    expect(readDomains(p())).toEqual({ domains: [], error: expect.stringMatching(why) });
    expect(readDocs(p())).toMatchObject({ ok: true, documents: [{ slug: "sound" }] });
    expect(domainProblems(p())).toEqual([{ file: LIST, why: expect.stringMatching(why) }]);
  });
  it("are never read through a link", () => {
    put("elsewhere/domains.json", { domains: DOMAINS }); fs.mkdirSync(path.join(repo, ".ringmaster/knowledge"));
    for (const link of [fs.symlinkSync, fs.linkSync]) {
      link(path.join(repo, "elsewhere/domains.json"), path.join(repo, LIST));
      expect(readDomains(p())).toEqual({ domains: [], error: expect.stringMatching(/isn't a plain file/) });
      fs.unlinkSync(path.join(repo, LIST));
    }
    fs.rmdirSync(path.join(repo, ".ringmaster/knowledge")); fs.symlinkSync(path.join(repo, "elsewhere"), path.join(repo, ".ringmaster/knowledge"));
    expect(readDomains(p())).toEqual({ domains: [], error: expect.stringMatching(/plain folder/) });
  });
});

describe("the daily check", () => {
  const day = 25 * 3600 * 1000, T0 = Date.parse("2026-12-24T10:00:00Z"), file = (slug: string) => `${DOCS}${slug}.md`;
  const told = () => { const f = path.join(repo, ".ringmaster/inbox/knowledge.jsonl"); return (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l).text as string) : []).filter(t => t.startsWith("Knowledge domains")); };
  beforeEach(() => { for (const [slug, text] of FILES) put(file(slug), text); fs.writeFileSync(p().queue, "{}"); });
  it("names a document with no domain and one whose domain isn't in the list, once, and again when that changes", () => {
    put(LIST, { domains: DOMAINS });
    put(file("sound"), withFields(FILES.find(([s]) => s === "sound")![1], [["domain", "noise"]]));
    expect(domainProblems(p())).toEqual([{ file: file("saving"), why: "it has no domain" }, { file: file("sound"), why: `its domain isn't in ${LIST}` }]);
    expect(() => run(repo, { now: T0 })).not.toThrow();
    expect(told()).toEqual([`Knowledge domains: 2 files to fix (nothing is blocked): ${file("saving")} (it has no domain), ${file("sound")} (its domain isn't in ${LIST})`]);
    run(repo, { now: T0 + day }); expect(told()).toHaveLength(1);
    put(file("sound"), FILES.find(([s]) => s === "sound")![1]);
    run(repo, { now: T0 + 2 * day }); expect(told()[1]).toMatch(/: 1 file to fix .*saving\.md \(it has no domain\)$/);
    put(file("saving"), withFields(FILES.find(([s]) => s === "saving")![1], [["domain", "platform"]]));
    run(repo, { now: T0 + 3 * day }); expect(told()).toHaveLength(2);
  });
  it("says nothing of a project with no list, until a document names a domain", () => {
    for (const [slug, text] of FILES) put(file(slug), withFields(text, [["domain", ""]]));
    run(repo, { now: T0 }); expect(domainProblems(p())).toEqual([]); expect(told()).toEqual([]);
    put(file("sound"), FILES.find(([s]) => s === "sound")![1]);
    expect(domainProblems(p())).toEqual([{ file: file("sound"), why: `its domain isn't in ${LIST}` }]);
  });
  it("never quotes a file, as another one's words could be behind it; a folder that can't be read is told, never taken as all well", () => {
    put(LIST, { domains: DOMAINS }); put("elsewhere/other.md", "---\ntype: rules\ndomain: private words\n---\n# Other\n");
    for (const [link, why] of [[fs.symlinkSync, "it has no domain"], [fs.linkSync, `its domain isn't in ${LIST}`]] as const) {
      fs.unlinkSync(path.join(repo, file("saving"))); link(path.join(repo, "elsewhere/other.md"), path.join(repo, file("saving")));
      expect(domainProblems(p())).toEqual([{ file: file("saving"), why }]);
    }
    fs.renameSync(path.join(repo, DOCS), path.join(repo, "elsewhere/documents")); fs.symlinkSync(path.join(repo, "elsewhere/documents"), path.join(repo, DOCS.slice(0, -1)));
    expect(domainProblems(p())).toEqual([{ file: DOCS.slice(0, -1), why: expect.stringMatching(/isn't a plain folder/) }]);
    expect(() => run(repo, { now: T0 })).toThrow(/plain folder/); expect(told()).toEqual([expect.stringMatching(/: 1 file to fix .*isn't a plain folder/)]);
  });
  it("names one that has another error too, and one with no header", () => {
    put(LIST, { domains: DOMAINS }); put(file("saving"), "# Saving\n");
    expect(domainProblems(p())).toEqual([{ file: file("saving"), why: "it has no domain" }]);
  });
});

it("the board draws what core reads: each document in the domain its header names", async () => {
  for (const [slug, text] of FILES) put(`${DOCS}${slug}.md`, text);
  put(LIST, { domains: DOMAINS });
  reply = JSON.parse(JSON.stringify(readDocs(p())));
  await load();
  for (const key of ["mechanics", "audio"]) await toggle(key);
  expect([rows("mechanics"), rows("audio")]).toEqual([["levels", "light-and-mirrors"], ["sound"]]);
  expect($('[data-domain="platform"]')!.dataset.empty).toBe("true");
});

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
