// T859: the Knowledge documents the board can list (core/knowledge-docs.mjs): a document split into its rules, sources
// and open questions; a draft; a badly formed file listed with its error beside the good ones; an empty folder; and the
// one address the board serves them from (GET /api/knowledge-docs), with concept files opening as before.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error: plain ES module
import { parseDoc, readDocs } from "../core/knowledge-docs.mjs";

const ROOT = path.resolve(__dirname, "..");
const GOOD = `# Lamps and lanterns

Written 2026-12-01 from the ledger.

## The domain

What gives light.

## Rules

### Lamps

Only where a level has lamps.

- **lamp-first** · A lamp lights before
  the lantern does. From: D12, D-T3m (replaced, but this half holds, still), B-Q8. Used: D-T9a. In: core/lamp.mjs, docs/lamps.md
- **from-the-code** · A lamp hums. In: core/hum.mjs

### Lanterns

- **oil-runs-out** · **Ends 2027-01-01.** Oil lasts a night. Study: docs/oil.md. From: L-T4.

## Open

- **Two lamps at once.** Nobody has said.
- Whether moths count.

## Replaced

- Candles (D1). Now lamp-first.

## Sources

- docs/lamps.md: current, except its last line.
- Concepts: none here.
`;
const DRAFT = GOOD.replace("# Lamps and lanterns", "# A draft on doors").replace("Written 2026", "Draft (a pilot), not in force. Written 2026");
const CONCEPT = "---\ntype: mechanic\n---\n\n# Light\n\n## What it is\n\nLight.\n\n## Why\n\nBecause.\n\n## Still open\n\n- Nothing.\n\n## Changes\n\n- 2026-12-01 · Q9 · created from the Brainstorm\n";

let dir: string, repo: string, data: string, child: ChildProcess | null = null, port = 0;
const put = (f: string, s: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const doc = (name: string, s: string) => put(path.join(data, "knowledge/documents", name), s);
const p = () => ({ data });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t859-"));
  repo = path.join(dir, "proj"); data = path.join(repo, ".ringmaster");
  put(path.join(data, "config.json"), JSON.stringify({ name: "proj", knowledge: "private" }));
});
afterEach(() => { child?.kill(); child = null; fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }); });

describe("a document split into its parts", () => {
  it("gives each rule its words, group, decisions, files and end date", () => {
    const d = parseDoc(GOOD, "lamps");
    expect(d).toMatchObject({ slug: "lamps", subject: "Lamps and lanterns", draft: false, intro: "Written 2026-12-01 from the ledger.", error: "" });
    expect(d.groups).toEqual([{ name: "Lamps", note: "Only where a level has lamps." }, { name: "Lanterns", note: "" }]);
    expect(d.rules).toEqual([
      { name: "lamp-first", group: "Lamps", text: "A lamp lights before the lantern does.", ends: "", study: "",
        from: [{ id: "D12", note: "" }, { id: "D-T3m", note: "replaced, but this half holds, still" }, { id: "B-Q8", note: "" }],
        used: [{ id: "D-T9a", note: "" }], in: ["core/lamp.mjs", "docs/lamps.md"] },
      // nobody decided it: no decisions, and no error
      { name: "from-the-code", group: "Lamps", text: "A lamp hums.", ends: "", study: "", from: [], used: [], in: ["core/hum.mjs"] },
      { name: "oil-runs-out", group: "Lanterns", text: "Oil lasts a night.", ends: "2027-01-01", study: "docs/oil.md", from: [{ id: "L-T4", note: "" }], used: [], in: [] },
    ]);
  });
  it("gives the open questions and the sources", () => {
    const d = parseDoc(GOOD, "lamps");
    expect(d.open).toEqual([{ title: "Two lamps at once.", text: "Nobody has said." }, { title: "", text: "Whether moths count." }]);
    expect(d.sources).toEqual([{ path: "docs/lamps.md", text: "current, except its last line." }, { path: "", text: "Concepts: none here." }]);
  });
  it("takes None for an empty list, Windows line ends, and a rule's indented second paragraph", () => {
    const d = parseDoc("# A\n\n## Rules\n\n- **a** · Words. In: x.mjs\n\n  From: D1\n\n## Open\n\nNone.\n\n## Sources\n\nNone\n".replace(/\n/g, "\r\n"), "a");
    expect(d).toMatchObject({ error: "", open: [], sources: [], groups: [] });
    expect(d.rules[0]).toMatchObject({ in: ["x.mjs"], from: [{ id: "D1", note: "" }] });
  });
  it("marks a draft by its line above the sections only", () => {
    expect(parseDoc(DRAFT, "doors")).toMatchObject({ draft: true, error: "", subject: "A draft on doors" });
    for (const line of ["Written today.\nDraft, not in force.", "Written today.\n\n**Draft**, not in force."]) expect(parseDoc(GOOD.replace("Written 2026-12-01 from the ledger.", line), "x")).toMatchObject({ draft: true, error: "" });
    expect(parseDoc(GOOD.replace("What gives light.", "Draft lines."), "x").draft).toBe(false);
  });
});

describe("a badly formed file", () => {
  const errorOf = (from: string, to: string) => { const d = parseDoc(GOOD.replace(from, to), "x"); if (d.error) expect(d.rules).toEqual([]); return d.error; };
  it.each([
    ["no title", "# Lamps and lanterns", "Lamps", /needs a # title/],
    ["a missing section", "## Sources", "## Pages", /needs the section ## Sources/],
    ["a section twice", "## Replaced", "## Open", /has ## Open 2 times/],
    ["a list item that is no rule", "- **from-the-code** · A lamp hums.", "- A lamp hums.", /line 17 isn't a rule/],
    ["a second rule of one name", "**from-the-code**", "**lamp-first**", /line 17 names a second rule lamp-first/],
    ["a rule from nowhere", " In: core/hum.mjs", "", /\(from-the-code\) has neither From: nor In:/],
    ["a rule with no words", "A lamp hums. ", "", /\(from-the-code\) has no words/],
    ["a decision that isn't one", "From: L-T4.", "From: the PM.", /"the PM" in From:, which isn't a decision's ID/],
    ["an empty From", "From: L-T4.", "From:", /has "" in From:/],
    ["a label twice", "From: L-T4.", "From: L-T4. From: D2.", /has From: twice/],
    // else it would read as a rule nobody decided
    ["a From it can't read", "A lamp hums. In:", "A lamp hums. from: D3. In:", /has a "from:" that can't be read/],
    ["a From in bold", "A lamp hums. In:", "A lamp hums. **From**: D3. In:", /has a "From\*\*:" that can't be read/],
    ["a From with no colon", "A lamp hums. In:", "A lamp hums. From D3. In:", /\(from-the-code\) names D3 but has no From:/],
    ["a From cut off from its rule", "In: core/hum.mjs", "In: core/hum.mjs\n\nFrom: D3", /line 19 comes after a rule but isn't one/],
    ["a label inside the words", "A lamp hums. In:", "A lamp shows In: the dark, humming. From:", /has "the dark" where a file's path belongs/],
    ["words after the files", "In: core/hum.mjs", "In: core/hum.mjs. **But** not on Fridays.", /where a file's path belongs/],
    ["words after the study", "Study: docs/oil.md.", "Study: docs/oil.md. Not on Fridays.", /where a file's path belongs/],
    ["another kind of list", "- **from-the-code**", "1. **from-the-code**", /line 17 comes after a rule but isn't one/],
    ["an indented first rule", "- **oil-runs-out**", "  - **oil-runs-out**", /line 21 isn't a rule or a group's note/],
    ["a heading it can't read", "In: core/hum.mjs", "In: core/hum.mjs\n###More", /line 18 comes after a rule/],
    ["a commented-out rule", "- **from-the-code**", "<!-- -->\n- **from-the-code**", /line 17 has an HTML comment/],
    ["a question that starts with None", "- Whether moths count.", "\nNone of these block, but who owns it?", /\(## Open\) isn't a list item/],
    ["prose where a list belongs", "- Whether moths count.", "\nMoths?", /\(## Open\) isn't a list item/],
  ])("says so: %s", (_, from, to, why) => expect(errorOf(from, to)).toMatch(why));
});

describe("the folder", () => {
  it("lists by subject, a bad file beside the good ones with its error", () => {
    doc("lamps.md", GOOD); doc("doors.md", DRAFT); doc("bad.md", "# Bridges\n\nnothing\n"); doc("concept.md", CONCEPT);
    doc("Two Words.md", GOOD); doc("notes.txt", "x"); fs.mkdirSync(path.join(data, "knowledge/documents/dir.md"));
    fs.symlinkSync(path.join(data, "config.json"), path.join(data, "knowledge/documents/link.md"));
    const { ok, documents } = readDocs(p());
    expect(ok).toBe(true);
    expect(documents.map((d: any) => [d.slug, d.subject, d.rules.length, !!d.error])).toEqual([
      ["doors", "A draft on doors", 3, false], ["bad", "Bridges", 0, true], ["dir", "dir", 0, true], ["lamps", "Lamps and lanterns", 3, false],
      ["concept", "Light", 0, true], ["link", "link", 0, true], ["Two Words", "Two Words", 0, true],
    ]);
    const why = (slug: string) => documents.find((d: any) => d.slug === slug).error;
    expect(why("link")).toMatch(/isn't a plain file/);
    expect(why("Two Words")).toMatch(/file name must be/);
  });
  it("lists nothing when it is empty or not there, and never a concept beside it", () => {
    expect(readDocs(p())).toEqual({ ok: true, documents: [] });
    put(path.join(data, "knowledge/light.md"), CONCEPT);
    expect(readDocs(p())).toEqual({ ok: true, documents: [] });
    fs.mkdirSync(path.join(data, "knowledge/documents"));
    expect(readDocs(p())).toEqual({ ok: true, documents: [] });
  });
  it("doesn't follow a linked folder", () => {
    put(path.join(dir, "elsewhere/lamps.md"), GOOD);
    fs.mkdirSync(path.join(data, "knowledge"));
    fs.symlinkSync(path.join(dir, "elsewhere"), path.join(data, "knowledge/documents"));
    expect(readDocs(p())).toEqual({ ok: false, error: "knowledge/documents isn't a plain folder" });
    fs.rmSync(path.join(data, "knowledge"), { recursive: true });
    put(path.join(dir, "elsewhere/documents/lamps.md"), GOOD);
    fs.symlinkSync(path.join(dir, "elsewhere"), path.join(data, "knowledge"));
    expect(readDocs(p())).toEqual({ ok: false, error: "knowledge isn't a plain folder" });
  });
});

describe("GET /api/knowledge-docs", () => {
  beforeEach(async () => {
    put(path.join(dir, "machine.json"), JSON.stringify({ designer: "Sam", projects: [repo] }));
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
    await new Promise<void>((resolve, reject) => {
      child = spawn("node", [ROOT + "/core/board/server.mjs", "--read-only"], { stdio: ["ignore", "pipe", "inherit"], env: { ...e,
        RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state",
        RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_NOTIFY: "off" } });
      let out = "";
      child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
      child.on("exit", code => reject(new Error(`board exited ${code}: ${out}`)));
    });
  });
  const get = (url: string, headers: Record<string, string> = {}) => new Promise<{ status: number; text: string }>((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: url, headers: { host: `localhost:${port}`, ...headers } }, res => {
      let text = ""; res.on("data", d => text += d); res.on("end", () => resolve({ status: res.statusCode!, text }));
    }).on("error", reject);
  });

  it("returns the list and every document's parts from one address; a bad file doesn't break it", async () => {
    doc("lamps.md", GOOD); doc("doors.md", DRAFT); doc("bad.md", "# Bridges\n");
    const r = await get("/api/knowledge-docs?project=proj");
    expect(r.status).toBe(200);
    const { ok, documents } = JSON.parse(r.text);
    expect(ok).toBe(true);
    expect(documents.map((d: any) => [d.subject, d.draft, d.rules.length, d.open.length, d.sources.length])).toEqual([["A draft on doors", true, 3, 2, 2], ["Bridges", false, 0, 0, 0], ["Lamps and lanterns", false, 3, 2, 2]]);
    expect(documents[1].error).toMatch(/needs the section ## Rules/);
  });
  it("is empty with no folder, and refuses another site and an unknown project", async () => {
    expect(JSON.parse((await get("/api/knowledge-docs?project=proj")).text)).toEqual({ ok: true, documents: [] });
    expect((await get("/api/knowledge-docs?project=proj", { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await get("/api/knowledge-docs?project=nope")).status).toBe(404);
  });
  it("leaves concept files opening as before, and opens no document as one", async () => {
    put(path.join(data, "knowledge/light.md"), CONCEPT); doc("lamps.md", GOOD);
    expect(await get("/api/knowledge?project=proj&slug=light")).toEqual({ status: 200, text: CONCEPT });
    for (const slug of ["lamps", "documents", "documents/lamps"]) expect((await get(`/api/knowledge?project=proj&slug=${encodeURIComponent(slug)}`)).status).toBe(404);
  });
});
