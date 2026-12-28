// T195 (the designer's addition): a look's "Needs work: <notes>" reaches the ledger (core/answer.mjs), and a later look on
// the same feature must say how it answers them (core/looks.mjs answerNotes); its Good closes them. ask prints them.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needsWork, readLedger, record, supersede } from "../core/ledger.mjs";
import { ledgerEntries } from "../core/metrics.mjs";
import { readDecisions } from "../core/board/completed.mjs";
import { answerNotes } from "../core/looks.mjs";

/** A feature's Needs-work lines no later look has answered, oldest first. */
const openNotes = (feature: string, file: string) => readLedger(file).filter((s: any) => s.feature.toLowerCase() === feature.toLowerCase()).flatMap((s: any) => s.entries).filter((e: any) => needsWork(e) && !e.supersededBy);

const CORE = path.resolve(__dirname, "..") + "/core";
let dir: string, repo: string;
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const ledger = () => data("decided.md");
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const run = (script: string, ...args: string[]) => spawnSync("node", [`${CORE}/${script}`, ...args], { env: env(), encoding: "utf8", cwd: repo });
const look = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: "The Instagram icon", what: "The share row's icons", ...extra });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t195n-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions-answers.json"), {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a look's notes in the ledger", () => {
  it("answer records a Needs-work look under its feature; a bare Good records nothing", () => {
    write(data("decisions.json"), { decide: [], look: [look("L-T186d", { feature: "Share row" }), look("L-T50", { feature: "Share row" })], run: [] });
    const r = run("answer.mjs", "L-T186d", "Needs work: These are bad rip offs of instagrams logo.");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("L-T186d recorded in .ringmaster/decided.md and cleared");
    const [s] = readLedger(ledger());
    expect(s.feature).toBe("Share row");
    expect(s.entries[0]).toMatchObject({ id: "L-T186d", title: "The Instagram icon", answer: "Needs work: These are bad rip offs of instagrams logo." });
    expect(run("answer.mjs", "L-T50", "Good").stdout).toContain("L-T50 cleared");
    expect(readLedger(ledger())[0].entries).toHaveLength(1);
  });

  it("a look with no feature goes under --feature, else General; Good with notes is recorded too", () => {
    write(data("decisions.json"), { decide: [], look: [look("L1"), look("L2")], run: [] });
    run("answer.mjs", "L1", "Needs work: too loud", "--feature", "Header");
    run("answer.mjs", "L2", "Good: but the gap is wide");
    expect(readLedger(ledger()).map(s => [s.feature, s.entries.map(e => e.id)])).toEqual([["Header", ["L1"]], ["General", ["L2"]]]);
    expect(openNotes("Header", ledger()).map(e => e.id)).toEqual(["L1"]);
    expect(openNotes("General", ledger())).toEqual([]);
  });

  it("a Good look that answered the notes closes them; a Needs-work one leaves them open", () => {
    record({ id: "L-T186d", date: "2026-11-25", title: "The Instagram icon", answer: "Needs work: rip offs" }, "Share row", undefined, ledger());
    write(data("decisions.json"), { decide: [], look: [look("L-T189", { feature: "Share row", answering: ["L-T186d"] }), look("L-T189b", { feature: "Share row", answering: ["L-T186d"] })], run: [] });
    run("answer.mjs", "L-T189", "Needs work: still close");
    expect(openNotes("Share row", ledger()).map(e => e.id)).toEqual(["L-T186d", "L-T189"]);
    const good = run("answer.mjs", "L-T189b", "Good");
    expect(good.stdout).toContain("L-T189b answered L-T186d: marked superseded by L-T189b");
    expect(openNotes("Share row", ledger()).map(e => e.id)).toEqual(["L-T189"]);
    expect(readLedger(ledger())[0].entries[0].supersededBy).toBe("L-T189b");
  });

  it("marks a look's line [look], which the Metrics counts and the completed list skip", () => {
    record({ id: "D1", date: "2026-11-25", title: "A decide", answer: "Yes" }, "Share row", undefined, ledger());
    write(data("decisions.json"), { decide: [], look: [look("L-T186d", { feature: "Share row" })], run: [] });
    run("answer.mjs", "L-T186d", "Needs work: rip offs");
    expect(fs.readFileSync(ledger(), "utf8")).toContain("- L-T186d · ");
    expect(fs.readFileSync(ledger(), "utf8")).toMatch(/L-T186d · \S+ · The Instagram icon — Needs work: rip offs \[look\]\n/);
    const [s] = readLedger(ledger());
    expect(s.entries.map(e => [e.id, !!e.look])).toEqual([["D1", false], ["L-T186d", true]]);
    expect(ledgerEntries(readLedger(ledger()), []).map(e => e.id)).toEqual(["D1"]);
    expect(readDecisions(ledger(), dir + "/no-bell").map(e => e.id)).toEqual(["D1"]);
    // superseded, it keeps its mark
    supersede(["L-T186d"], "L-T189", ledger());
    expect(readLedger(ledger())[0].entries[1]).toMatchObject({ look: true, supersededBy: "L-T189" });
    expect(openNotes("Share row", ledger())).toEqual([]);
  });

  it("supersede marks only lines still open", () => {
    record({ id: "L1", date: "2026-11-25", title: "t", answer: "Needs work: x" }, "A", undefined, ledger());
    expect(supersede(["L1", "L9"], "L2", ledger())).toEqual(["L1"]);
    expect(supersede(["L1"], "L3", ledger())).toEqual([]);
  });
});

describe("looks add reads the feature's open notes", () => {
  beforeEach(() => record({ id: "L-T186d", date: "2026-11-25", title: "The Instagram icon", answer: "Needs work: These are bad rip offs" }, "Share row", undefined, ledger()));

  it("refuses a look on the feature without answers, naming the notes", () => {
    expect(() => answerNotes(look("L-T189", { feature: "share row" }), ledger())).toThrow(/Needs-work notes on share row are still open:\n {2}L-T186d · 2026-11-25 · The Instagram icon — Needs work: These are bad rip offs\n.*"answers"/s);
  });

  it("takes answers: on the end of its what, and its answering ids", () => {
    const { look: l, open } = answerNotes(look("L-T189", { feature: "Share row", answers: "an original glyph, not the logo" }), ledger());
    expect(open.map(e => e.id)).toEqual(["L-T186d"]);
    expect(l.what).toBe("The share row's icons (Answers L-T186d: an original glyph, not the logo)");
    expect(l.answering).toEqual(["L-T186d"]);
  });

  it("passes a look on another feature, or with none, as it is", () => {
    const other = look("L9", { feature: "Header" });
    expect(answerNotes(other, ledger())).toEqual({ look: other, open: [] });
    expect(answerNotes(look("L10"), ledger()).open).toEqual([]);
  });
});

describe("ask prints the feature's open notes", () => {
  it("lists them beside the nearest decisions", () => {
    record({ id: "L-T186d", date: "2026-11-25", title: "The Instagram icon", answer: "Needs work: rip offs" }, "Share row", undefined, ledger());
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const r = run("ask.mjs", JSON.stringify({ id: "D1", feature: "Share row", title: "Which glyph", q: "Which glyph for Instagram?", newBecause: "new" }));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Needs-work notes on Share row, still open:\n  L-T186d · 2026-11-25 · The Instagram icon — Needs work: rip offs");
  });
});
