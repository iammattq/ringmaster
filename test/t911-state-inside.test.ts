// T911: the board's state files stay inside their folder: a project name that isn't one folder name is refused,
// and the board's alert files (core/board/notify.mjs) are never written through a link that leads outside.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-test-t911-")));
Object.assign(process.env, { RINGMASTER_STATE_ROOT: dir + "/states", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_USAGE_DIR: dir + "/usage", RINGMASTER_ASKER: "off", RINGMASTER_NOTIFY: "off" });
const { NAME, STATE, stateFor } = await import("../core/paths.mjs");
const { check, checkRepeats, silence } = await import("../core/board/notify.mjs");
const { start: serve } = await import("../core/board/server.mjs");
const { progressFor } = await import("../core/board/progress.mjs");
// @ts-expect-error: plain ES module
const { readDocs } = await import("../core/knowledge-docs.mjs");

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a project's state folder", () => {
  it.each([
    ["empty", ""], ["only spaces", "  \t"], ["the folder itself", "."], ["the folder above", ".."], ["a way out", "../x"],
    ["a folder in another", "a/b"], ["a full path", "/etc"], ["a backslash", "a\\b"], ["a NUL", "a\0b"],
  ])("is refused for a name that is %s", (_what, name) => {
    expect(() => stateFor(name)).toThrow(/project name/);
  });

  it("is refused for no name at all", () => {
    expect(() => stateFor(undefined as unknown as string)).toThrow(/project name/);
  });

  it("is the name's own folder in the state root otherwise, dots and spaces kept", () => {
    for (const name of ["game-a", "notes-b", "site.c", "..x", "my project"]) expect(stateFor(name)).toBe(`${dir}/states/${name}`);
  });

  it("is still this process's own for its own project", () => {
    expect(NAME).not.toBe("");
    expect(stateFor(NAME)).toBe(STATE);
  });
});

describe("a project with no name", () => {
  const data = dir + "/nameless", put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
  const progress = (name?: string) => progressFor({ name, inbox: data + "/inbox", tasks: data + "/tasks" } as any, {
    work: { people: [{ who: "eng4", now: "T6: other" }] }, queue: { decide: [], look: [] }, next: [], registry: [],
    taken: [{ id: "T6", text: "T6: other", at: "2026-12-01T10:00:00Z" }], git: { merges: () => [], head: () => "h1" },
  } as any).stages.T6;

  beforeEach(() => {
    put(data + "/inbox/eng4.jsonl", JSON.stringify({ kind: "done", text: "T6: landed" }) + "\n");
    // a pull request in the folder every nameless project used to share
    put(dir + "/states/_/prs.json", { "t6-x": { number: 9, head: "h1", codes: ["T6"], state: "open", opened: "2026-12-01T10:00:00Z" } });
    put(data + "/knowledge/documents/lamps.md", "# Lamps\n\n## Rules\n\n- **lamp-first** · A lamp lights first. From: D12.\n\n## Open\n\n- None.\n\n## Sources\n\n- docs/a.md: x\n");
    put(data + "/rule-changes.json", { "D-T6r": { doc: "lamps", id: "lamp-first", wording: "The lantern lights first.", was: "A lamp lights first.", codes: ["T6"], asked: "2026-12-01T10:00:00Z" } });
    put(data + "/decisions.json", { decide: [{ id: "D-T6r", asked: "2026-12-01T10:00:00Z" }], look: [] });
  });

  it("has its cards placed with no state records: none are another project's", () => {
    expect(progress()).toEqual({ stage: "review", who: "eng4" });
    expect(progress("")).toEqual({ stage: "review", who: "eng4" });
  });

  it("has its rule documents listed, and no kept change approved", () => {
    for (const name of [undefined, ""]) {
      const { ok, documents } = readDocs({ name, data });
      expect([ok, documents.map((d: any) => d.rules.map((r: any) => [r.name, r.status]))]).toEqual([true, [[["lamp-first", undefined]]]]);
    }
  });

  it("isn't one with a refused name: that still throws in both", () => {
    expect(() => progress("../x")).toThrow(/project name/);
    expect(() => readDocs({ name: "../x", data })).toThrow(/project name/);
  });
});

describe("the board's alert files", () => {
  const states = dir + "/states", away = dir + "/away", now = Date.now();
  const at = (name: string) => ({ name, root: `${dir}/${name}`, p: { project: `${dir}/${name}`, name, watch: "", dismissed: "" } });
  const item = { kind: "Run", id: "R1", key: "Run:R1", title: "The PC is down" };
  const read = (() => [item]) as any;
  /** The projects one look at each announced, by `check`. */
  const told = (...names: string[]) => { const out: string[] = []; check(names.map(at) as any, n => out.push(n.project), read); return out; };
  const kept = (f: string) => fs.existsSync(f) && fs.readFileSync(f, "utf8");
  /** check announces only what is new since the last look, so each project starts with an empty one. */
  const start = (name: string, folder = `${states}/${name}`) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(folder + "/notified.json", "[]\n"); };

  beforeEach(() => { for (const d of [states, away]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); } });

  it("are written in the project's folder, made when missing", () => {
    start("good");
    expect(told("good")).toEqual(["good"]);
    expect(JSON.parse(fs.readFileSync(states + "/good/notified.json", "utf8"))).toHaveLength(1);
    expect(silence("new", "k", now + 60_000, now)).toBe("");
    expect(JSON.parse(fs.readFileSync(states + "/new/repeat.json", "utf8")).silences).toEqual({ k: now + 60_000 });
    expect(fs.readdirSync(states + "/new")).toEqual(["repeat.json"]);
  });

  it("aren't written through a project folder that is a link leading outside", () => {
    start("linked", away); start("good");
    fs.symlinkSync(away, states + "/linked");
    expect(told("linked", "good")).toEqual(["good"]);
    expect(kept(away + "/notified.json")).toBe("[]\n");
    expect(silence("linked", "k", now + 60_000, now)).toMatch(/link/);
    expect(fs.readdirSync(away)).toEqual(["notified.json"]);
  });

  it("aren't written through a link whose .. comes after another link", () => {
    // read as text, pivot/../real is the project real in here; followed, it is away/real
    start("real"); fs.mkdirSync(away + "/in"); fs.mkdirSync(away + "/real");
    fs.symlinkSync(away + "/in", states + "/pivot");
    fs.symlinkSync("pivot/../real", states + "/linked");
    expect(silence("linked", "k", now + 60_000, now)).toMatch(/link/);
    expect(fs.readdirSync(away + "/real")).toEqual([]);
  });

  it("aren't written over a file that is a link leading outside, or to nothing", () => {
    start("good");
    fs.writeFileSync(away + "/mine.json", "{}");
    for (const to of [away + "/mine.json", away + "/none.json"]) {
      fs.symlinkSync(to, states + "/good/repeat.json");
      expect(silence("good", "k", now + 60_000, now)).toMatch(/link/);
      expect(fs.readlinkSync(states + "/good/repeat.json")).toBe(to);
      fs.rmSync(states + "/good/repeat.json");
    }
    expect(fs.readdirSync(away)).toEqual(["mine.json"]);
    expect(kept(away + "/mine.json")).toBe("{}");
  });

  it("aren't written through a link in the temporary file's place", () => {
    start("good");
    fs.writeFileSync(away + "/mine.json", "{}");
    fs.symlinkSync(away + "/mine.json", `${states}/good/repeat.json.${process.pid}.tmp`);
    expect(silence("good", "k", now + 60_000, now)).toBe("");
    expect(kept(away + "/mine.json")).toBe("{}");
    expect(fs.lstatSync(states + "/good/repeat.json").isFile()).toBe(true);
  });

  it("are written when the link stays inside, or the whole state root is one", () => {
    start("real");
    fs.symlinkSync("real", states + "/alias");
    expect(silence("alias", "k", now + 60_000, now)).toBe("");
    expect(kept(states + "/real/repeat.json")).toContain('"k"');
    fs.symlinkSync(states, dir + "/root-link");
    process.env.RINGMASTER_STATE_ROOT = dir + "/root-link";
    try { expect(silence("good", "k", now + 60_000, now)).toBe(""); } finally { process.env.RINGMASTER_STATE_ROOT = states; }
    expect(kept(states + "/good/repeat.json")).toContain('"k"');
  });

  it("skip only the project whose name is refused", () => {
    start("good"); start("x", dir + "/x");
    expect(told("../x", "good")).toEqual(["good"]);
    expect(kept(dir + "/x/notified.json")).toBe("[]\n");
    expect(silence("../x", "k", now + 60_000, now)).toMatch(/project name/);
    expect(() => checkRepeats([at("../x"), at("good")] as any, () => {}, now, read)).not.toThrow();
    expect(fs.readdirSync(dir + "/x")).toEqual(["notified.json"]);
    expect(kept(states + "/good/repeat.json")).toBeTruthy();
  });
});

describe("the board server", () => {
  /** How many file watchers a page opening the project `name` starts, and whether the page was dropped: the server's own
   *  handler, given a stand-in for the page's socket (nothing connects). */
  async function opened(name: string) {
    const root = `${dir}/served-${name.replace(/\W/g, "")}`;
    for (const d of [root + "/.ringmaster", dir + "/dist", dir + "/h"]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(root + "/.ringmaster/config.json", JSON.stringify({ name }));
    const made = vi.spyOn(http, "createServer");
    const s: any = await serve({ port: 0, dist: dir + "/dist", project: root } as any);
    const server = made.mock.results[0]!.value as http.Server;
    made.mockRestore();
    const watched = vi.spyOn(fs, "watch");
    let dropped = false;
    const page = Object.assign(new EventEmitter(), { write: (_b: unknown, cb?: () => void) => { cb?.(); return true; }, setNoDelay() {}, end() {}, destroy() { dropped = true; } });
    try {
      server.emit("upgrade", { url: `/api/live?project=${encodeURIComponent(name)}`, headers: { host: `localhost:${s.port}`, upgrade: "websocket", "sec-websocket-key": "test" } }, page);
      return { watchers: watched.mock.calls.length, dropped };
    } finally { watched.mockRestore(); page.emit("close"); await s.close(); }
  }

  it("starts no watchers for a project whose name is refused: nothing would stop them", async () => {
    const good = await opened("served");
    expect(good.dropped).toBe(false);
    expect(good.watchers).toBeGreaterThan(0);
    expect(await opened("../served")).toEqual({ watchers: 0, dropped: true });
  });
});
