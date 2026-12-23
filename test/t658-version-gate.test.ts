// T658 (D-versiongate2): a card planned in a version waits to land while any earlier planned version is untagged. The
// rule (core/version-gate.mjs waitsFor), one round of the landing queue with v1 untagged (core/suite.mjs: the v2 card
// left out, a v1 card and an unplanned one landing; no stuck ring for the wait), the same round once v1 is tagged, and
// the words: the board's landing line, the card's holder line, and Metrics' "waiting now" leaving the wait out.
// The real seams (ringmaster merge, release tagged starting the runner, --direct, landing off) are in
// test/pr-merge.test.ts's T658 describe.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t658-"));
const repo = dir + "/proj", state = dir + "/state";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true", landingStuckMins: 1 }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const commit = (f: string, body: string, msg: string) => { fs.writeFileSync(path.join(repo, f), body); git("add", f); git("commit", "-qm", msg); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");

const S = await import("../core/suite.mjs");
const { waitsFor, gateWords } = await import("../core/version-gate.mjs");
const { landingLine, waitsWords } = await import("../core/landing-line.mjs");
const { holderOf } = await import("../core/board/holder.mjs");
const { waitingNow } = await import("../core/board/landed.mjs");

function card(b: string, code: string) {
  git("checkout", "-q", "-b", b, "main");
  commit(`${code}.txt`, `${code}\n`, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at: new Date().toISOString() };
}
const plan = (p: object[]) => fs.writeFileSync(repo + "/.ringmaster/releases.json", JSON.stringify(p));
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const green = () => ({ state: "green", code: 0, text: "" });
const quiet = () => {};

let n = 0;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
  n++;
});

describe("the rule (waitsFor)", () => {
  const p = [
    { version: "v0.50.0", items: ["T1"], status: "tagged" },
    { version: "v0.51.0", items: ["T2", "T3"], status: "ready" },
    { version: "v0.52.0", items: ["T4"], status: "planned" },
    { version: "v0.53.0", items: ["T5"], status: "planned" },
  ];
  it("a card in the oldest untagged version, a tagged one or none lands; a later one waits for every untagged version before it, oldest first", () => {
    expect(waitsFor(p, ["T2"])).toEqual([]);
    expect(waitsFor(p, ["T1"])).toEqual([]);
    expect(waitsFor(p, ["T9"])).toEqual([]);
    expect(waitsFor(p, ["T4"])).toEqual(["v0.51.0"]);
    expect(waitsFor(p, ["T5"])).toEqual(["v0.51.0", "v0.52.0"]);
    // a batch of codes: its earliest planned version is its own
    expect(waitsFor(p, ["T5", "T4"])).toEqual(["v0.51.0"]);
    expect(waitsFor([], ["T4"])).toEqual([]);
    expect(waitsFor(null, ["T4"])).toEqual([]);
  });
  it("in words", () => {
    expect(waitsWords(["v1"])).toBe("waits for v1 to be released");
    expect(waitsWords(["v1", "v2"])).toBe("waits for v1 and v2 to be released");
    expect(waitsWords(["v1", "v2", "v3"])).toBe("waits for v1, v2 and v3 to be released");
    expect(gateWords(p, ["T5"])).toBe("waits for v0.51.0 and v0.52.0 to be released");
    expect(gateWords(p, ["T2"])).toBe("");
  });
});

describe("a round of the landing queue with v1 untagged", () => {
  it("leaves the v2 card out of the batch; the v1 card and the unplanned card land; then, v1 tagged, the v2 card lands", async () => {
    const v1 = card(`v1-${n}`, "T1"), v2 = card(`v2-${n}`, "T2"), free = card(`free-${n}`, "T3");
    plan([{ version: "v1.0.0", items: ["T1"], status: "planned" }, { version: "v2.0.0", items: ["T2"], status: "planned" }]);
    fs.writeFileSync(repo + "/.ringmaster/taken.json", JSON.stringify([{ id: "T3" }])); // unplanned, but a card the board knows (T884)
    queue([v2, v1, free]);
    const checked: string[] = [], said: string[] = [];
    let landed: string[] = [];
    const checkOf = (h: { branch: string }) => { checked.push(h.branch); return ok(h); };
    const ff = (b: { codes: string[]; branch: string }[]) => { landed = b.flatMap(x => x.codes); for (const x of b) S.dropHeld(x.branch); return { ok: true, landed }; };
    await S.round((l: string) => said.push(l), { checkOf, run: green, ff });
    // never checked by the guard, never in the batch
    expect(checked).not.toContain(v2.branch);
    expect(landed).toEqual(["T1", "T3"]);
    expect(said.filter(l => /waits for/.test(l))).toEqual([expect.stringMatching(/^landing: .* waits for v1\.0\.0 to be released$/)]);
    expect(held()).toMatchObject([{ branch: v2.branch, waiting: { on: "release", versions: ["v1.0.0"] } }]);
    // the board's line and the card's line
    expect(landingLine({ state: "idle" }, held())).toBe("Landing: T2 waits for v1.0.0 to be released");
    expect(holderOf("T2", { stage: { stage: "landing" }, held: held() })).toMatchObject({ kind: "landing", lead: "Landing · waits for v1.0.0 to be released" });

    // the wait is never stuck: past landingStuckMins (1 min here) no ring, and Metrics' waiting-now leaves it out
    const later = Date.now() + 10 * 60_000;
    expect(S.ringStuck(later, 1)).toEqual([]);
    expect(bell()).toBe("");
    expect(waitingNow(held(), 1, later).cards).toEqual([]);

    // v1 tagged: the next round takes it, with no new answer
    plan([{ version: "v1.0.0", items: ["T1"], status: "tagged" }, { version: "v2.0.0", items: ["T2"], status: "planned" }]);
    landed = [];
    await S.round(quiet, { checkOf, run: green, ff });
    expect(landed).toEqual(["T2"]);
    expect(held()).toEqual([]);
  });

  it("a held card takes no place under the cap: the cards behind it still make the batch", async () => {
    plan([{ version: "v1.0.0", items: ["T1"], status: "planned" }, { version: "v2.0.0", items: ["T2"], status: "planned" }]);
    const v2 = card(`v2-${n}`, "T2"), a = card(`a-${n}`, "T4");
    queue([v2, a]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle", cap: 1 }));
    let landed: string[] = [];
    await S.round(quiet, { checkOf: ok, run: green, ff: (b: { codes: string[]; branch: string }[]) => { landed = b.flatMap(x => x.codes); for (const x of b) S.dropHeld(x.branch); return { ok: true, landed }; } });
    expect(landed).toEqual(["T4"]);
  });

  it("the line lists a held card beside the cards waiting for a round", () => {
    const q = [{ branch: "b1", codes: ["T2"], waiting: { on: "release", versions: ["v1.0.0"] } }, { branch: "b2", codes: ["T3"], waiting: { on: "checks" } }];
    expect(landingLine({ state: "idle" }, q)).toBe("Landing: T2 waits for v1.0.0 to be released · waiting: T3 waits for its PR's checks or the next round");
  });
});
