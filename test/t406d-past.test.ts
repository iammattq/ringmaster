// T406 step 4: every past card with its outcome and why (core/board/state.mjs pastCards), read from the files already
// written: a merged card's decision and release (done lines, merges on main, decided.md, Completed's lines), a closed
// card's why (taken.json), an unqueued card's (unqueued.json). Served at GET /api/past, never in the board state.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAST_TITLE, PAST_WHY, pastCards } from "../core/board/state.mjs";

const at = (d: number) => `2026-11-${String(d).padStart(2, "0")}T10:00:00.000Z`;
const taken = [
  { id: "T10", text: "the search page", at: at(1), finished: { by: "merge", at: at(5) } },
  { id: "T11", text: "a rim that glows", at: at(1), closed: { why: "shipped inside T10's merge", at: at(6) } },
  { id: "T12", text: "a card closed with no why", at: at(1), closed: { why: "", at: at(7) } },
  { id: "T13", text: "merged before finished was written", at: at(1) },
  { id: "T14", text: "still being built", at: at(2) },
  { id: "T15", text: "merged on a look", at: at(1), finished: { by: "merge", at: at(8) } },
  { id: "T16", text: "finished, but nothing names it", at: at(1), finished: { by: "done", at: at(9) } },
  { id: "T17", text: "merged with no decision", at: at(1), finished: { by: "merge", at: at(3) } },
  { id: "T18", text: "taken, its done line all that names it", at: at(1) },
];
const unqueued = [
  { id: "T20", text: "dark mode for the bell", at: at(1), unqueued: { why: "a note on T10: added to its brief", at: at(4) } },
  { id: "T21", text: "left with no why", at: at(1), unqueued: { at: at(2) } },
  { id: "T14", text: "unqueued, then queued again and taken", at: at(1), unqueued: { why: "later", at: at(1) } },
  { id: "T22", text: "unqueued, then queued again", at: at(1), unqueued: { why: "later", at: at(3) } },
];
const next = [{ id: "T22", text: "unqueued, then queued again" }, { text: "a line not numbered yet" }];
const done = [
  "The search page (T10, D-T10m, eng1)",
  "Merged on a look (T15, L-T15, eng2)",
  "Merged with no decision (T17, eng3)",
  "Taken, done, nothing else written (T18, D-T18m, eng4)",
  "v0.2.0 released: 3 features",
  "An old card from before taken.json (T2, D40)",
];
const merges = [
  { subject: "Merge t13-old: merged before finished was written (T13, D-T13m)", at: at(4) },
  { subject: "Merge t10-search: the search page (T10, D-T10m)", at: at(5) },
];
const lines = [{ text: done[0], release: null }, { text: done[1], release: "v0.3.0" }, { text: done[2], release: null }, { text: done[5], release: "v0.1.0" }];
const decisions = [{ id: "D-T10m", title: "Merge: the search page (T10)" }, { id: "D-T13m", title: "Merge: the old one (T13)" }, { id: "D40", title: "Which rim?" }, { id: "D-T17m", title: "Merge: no decision named (T17)" }];
const past = pastCards({ taken, unqueued, next, done, merges, lines, decisions });
const card = (code: string) => past.find(c => c.code === code);

describe("past cards (T406 step 4)", () => {
  it("a merged card: its done line as its title, the decision its done line names (titled from decided.md), its release, finished's time", () => {
    expect(card("T10")).toEqual({ code: "T10", title: "The search page", outcome: "merged", at: at(5), decision: { id: "D-T10m", title: "Merge: the search page (T10)" } });
    expect(card("T15")).toMatchObject({ outcome: "merged", decision: { id: "L-T15" }, release: "v0.3.0" });
  });
  it("a card merged before `finished` existed: from the merge on main naming it, its time and decision", () => {
    expect(card("T13")).toEqual({ code: "T13", title: "merged before finished was written", outcome: "merged", at: at(4), decision: { id: "D-T13m", title: "Merge: the old one (T13)" } });
  });
  it("a merged card whose lines name no decision takes the merge decide that names it in decided.md", () => {
    expect(card("T17")).toMatchObject({ outcome: "merged", decision: { id: "D-T17m" } });
  });
  it("a taken card with no finished, close or merge, but a done line naming it: merged, from that line", () => {
    expect(card("T18")).toMatchObject({ outcome: "merged", title: "Taken, done, nothing else written", at: null, decision: { id: "D-T18m" } });
  });
  it("a card older than taken.json: merged, from its done line", () => {
    expect(card("T2")).toMatchObject({ outcome: "merged", title: "An old card from before taken.json", at: null, decision: { id: "D40", title: "Which rim?" }, release: "v0.1.0" });
  });
  it("a closed card, with its why; with none recorded, no why", () => {
    expect(card("T11")).toEqual({ code: "T11", title: "a rim that glows", outcome: "closed", at: at(6), why: "shipped inside T10's merge" });
    expect(card("T12")).toEqual({ code: "T12", title: "a card closed with no why", outcome: "closed", at: at(7) });
  });
  it("an unqueued card, with its why; with none recorded, no why; one taken later, or queued again (next.json), isn't unqueued", () => {
    expect(card("T20")).toEqual({ code: "T20", title: "dark mode for the bell", outcome: "unqueued", at: at(4), why: "a note on T10: added to its brief" });
    expect(card("T21")).toEqual({ code: "T21", title: "left with no why", outcome: "unqueued", at: at(2) });
    expect(card("T22")).toBeUndefined();
  });
  it("a card still in progress isn't listed; a finished one nothing names is unknown", () => {
    expect(card("T14")).toBeUndefined();
    expect(card("T16")).toEqual({ code: "T16", title: "finished, but nothing names it", outcome: "unknown", at: at(9) });
  });
  it("newest first, untimed last; one entry a code", () => {
    expect(past.map(c => c.code)).toEqual(["T16", "T15", "T12", "T11", "T10", "T13", "T20", "T17", "T21", "T18", "T2"]);
  });
  it("titles and whys are cut to their bounds, on one line", () => {
    const long = pastCards({ taken: [{ id: "T1", text: "word\n".repeat(200), at: at(1), closed: { why: "why ".repeat(200), at: at(2) } }] })[0]!;
    expect(long.title.length).toBe(PAST_TITLE);
    expect(long.title).not.toContain("\n");
    expect(long.title.endsWith("…")).toBe(true);
    expect(long.why!.length).toBe(PAST_WHY);
  });
});

// the server, as `ringmaster board` runs it (test/board.test.ts's harness)
const ROOT = path.resolve(__dirname, "..");
let dir: string, repo: string, child: ChildProcess | null = null, port = 0;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const get = (url: string) => new Promise<{ status: number; json: any }>((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path: url, headers: { host: `localhost:${port}` } }, res => {
    let t = ""; res.on("data", d => (t += d)); res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(t) }));
  }).on("error", reject);
});
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t406d-past-"));
  repo = dir + "/proj";
  put(repo + "/.ringmaster/config.json", { name: "proj" });
  put(data("team-status.json"), { updated: "x", people: [{ who: "PM" }], done });
  put(data("taken.json"), taken);
  put(data("next.json"), next);
  put(data("unqueued.json"), unqueued);
  put(data("decided.md"), "# Decided\n\n## Search\n\n- D-T10m · 2026-11-05 · Merge: the search page (T10) — Merge\n");
  put(dir + "/machine.json", { projects: [repo] });
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  await new Promise<void>((resolve, reject) => {
    child = spawn("node", [ROOT + "/core/board/server.mjs"], { stdio: ["ignore", "pipe", "inherit"], env: { ...e, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_STATE: dir + "/state", RINGMASTER_STATE_ROOT: dir + "/state", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: dir + "/dist", RINGMASTER_NOTIFY: "off", RINGMASTER_ASKER: "off" } });
    let out = "";
    child.stdout!.on("data", d => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) { port = Number(m[1]); resolve(); } });
    child.on("exit", code => reject(new Error("board exited " + code + ": " + out)));
  });
});
afterAll(() => { child?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("GET /api/past (T406 step 4)", () => {
  it("serves the project's past cards: merged with its decision, closed and unqueued with their whys", async () => {
    const r = await get("/api/past");
    expect(r.status).toBe(200);
    const of = (code: string) => r.json.past.find((c: { code: string }) => c.code === code);
    expect(of("T10")).toMatchObject({ outcome: "merged", decision: { id: "D-T10m", title: "Merge: the search page (T10)" } });
    expect(of("T11")).toMatchObject({ outcome: "closed", why: "shipped inside T10's merge" });
    expect(of("T20")).toMatchObject({ outcome: "unqueued", why: "a note on T10: added to its brief" });
    expect(of("T14")).toBeUndefined();
    expect(of("T22")).toBeUndefined();
    expect(of("T18")).toMatchObject({ outcome: "merged" });
  });
  it("the board state carries no past-card list", async () => {
    const s = (await get("/api/state")).json;
    expect(s.completed).toBeTruthy();
    expect(s.completed.past).toBeUndefined();
    expect(s.past).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain("a note on T10: added to its brief");
  });
  it("names no project it doesn't serve", async () => {
    expect((await get("/api/past?project=nope")).status).toBe(404);
  });
});
