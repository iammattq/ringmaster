// T202 (finding 1 of the v0.13.0 PM review): the word mark the designer turned down came back three times (T186 → T189
// → T199). When `ringmaster ask` or `looks add` shows a settled decision on the same feature that the designer answered
// against the PM's rec (another option, None, Stop or another round), the new item is refused unless it says how it
// differs from what was rejected: "meets": "D-xxx: <how>", shown in the item's body.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { meetsNote, nearest, record, turnedDown, turnedDownNear } from "../core/ledger.mjs";
import { meetLook } from "../core/looks.mjs";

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
const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(item)], { env: env(), encoding: "utf8", cwd: repo });
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8"));

/** The ledger as it stood before T199's ask: D-T189pick turned the PM's rec down ("Stop the word mark for now"). */
function seed() {
  record({ id: "D-T189pick", date: "2026-11-25", title: "Codex word marks: a direction?", answer: "Stop the word mark for now", rec: "None: change direction. Try an upright, built or unjoined mark (not a connected script)", bucket: "against" }, "Word mark", undefined, ledger());
  record({ id: "D-T186pick2", date: "2026-11-25", title: "Word mark: pick one of six", answer: "None: another round", rec: "B3 Damion", bucket: "own" }, "Word mark", undefined, ledger());
  record({ id: "D-T190m", date: "2026-11-25", title: "Merge: word mark startup page edges", answer: "Merge", rec: "Merge", bucket: "with" }, "Word mark", undefined, ledger());
  record({ id: "D-T186pick3", date: "2026-11-25", title: "Word mark: pick one of the scripts", answer: "A2 Sofia. This is the best one", rec: "A3 Borel", bucket: "against" }, "Word mark", undefined, ledger());
  record({ id: "D-x", date: "2026-11-25", title: "Codex word marks for the docs", answer: "No", rec: "Yes", bucket: "against" }, "Docs", undefined, ledger());
}
const T199 = { id: "D-T199pick", feature: "Word mark", title: "Codex word marks: which one to refine?", q: "Five Codex word marks: which one?", rec: "1 Amelia's hand", options: ["1", "2"], newBecause: "a new round" };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t202m-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  seed();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("turned-down answers (T202)", () => {
  it("are those against the rec, and None, Stop or another round in the designer's own words; not with, superseded or on another feature", () => {
    const near = nearest("Codex word marks: which one to refine?", 5, ledger(), () => true);
    expect(turnedDownNear(near, "word mark").map(n => n.entry.id).sort()).toEqual(["D-T186pick2", "D-T189pick"]);
    expect(turnedDownNear(near, undefined)).toEqual([]);
    expect(turnedDown({ id: "D1", answer: "Stop here", bucket: "against", supersededBy: "D2" })).toBe(false);
    expect(turnedDown({ id: "D1", answer: "See question for refs", bucket: "own" })).toBe(false);
  });

  it("go by the answer's words, not its bucket: another option than the rec isn't a turn-down (D-T186pick3)", () => {
    expect(turnedDown({ id: "D-T186pick3", answer: "A2 Sofia. This is the best one", bucket: "against" })).toBe(false);
    expect(turnedDown({ id: "D1", answer: "No", bucket: "against" })).toBe(false);
    expect(turnedDown({ id: "D-T186pick2", answer: "None: another round", bucket: "own" })).toBe(true);
    expect(turnedDown({ id: "D2", answer: "stop here", bucket: "with" })).toBe(true);
    expect(turnedDown({ id: "D3", answer: "Another round, warmer", bucket: "against" })).toBe(true);
    const near = nearest("Word mark: pick one of the scripts", 5, ledger(), () => true);
    expect(near.map(n => n.entry.id)).toContain("D-T186pick3");
    expect(turnedDownNear(near, "Word mark").map(n => n.entry.id)).not.toContain("D-T186pick3");
  });

  it("meetsNote names each turned-down line the item must meet, and builds the note from a meets per line", () => {
    const down = turnedDownNear(nearest("Codex word marks: a direction? pick one", 5, ledger(), () => true), "Word mark");
    expect(() => meetsNote("D1", undefined, down)).toThrow(/D1 not added: the designer turned down your recommendation[\s\S]*D-T189pick[\s\S]*"meets": "D-/);
    expect(() => meetsNote("D1", "D-T189pick: upright, not joined", down)).toThrow(/D-T186pick2/);
    expect(meetsNote("D1", ["D-T189pick: upright, not joined", "D-T186pick2: none of B3's swash"], down)).toBe("(Meets D-T189pick: upright, not joined) (Meets D-T186pick2: none of B3's swash)");
    expect(meetsNote("D1", undefined, [])).toBe("");
  });
});

describe("ringmaster ask with a turned-down answer near it (T202)", () => {
  it("refuses T199's ask without meets, naming D-T189pick, and adds nothing", () => {
    const r = ask(T199);
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain("Nearest settled"); // it says newBecause: the list isn't why (T887)
    expect(r.stderr).toMatch(/D-T199pick not added: the designer turned down your recommendation[\s\S]*D-T189pick · 2026-11-25 · Codex word marks: a direction\? — Stop the word mark for now/);
    expect(queue().decide).toEqual([]);
  });

  it("adds it with a meets for each, shown at the end of its question", () => {
    const meets = ["D-T189pick: five upright, built marks; no connected script", "D-T186pick2: none of round 2's six"];
    const r = ask({ ...T199, meets });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const [d] = queue().decide;
    expect(d.meets).toEqual(meets);
    expect(d.q).toBe("Five Codex word marks: which one?\n\n(Meets D-T189pick: five upright, built marks; no connected script) (Meets D-T186pick2: none of round 2's six)");
  });

  it("a 'None: another round' pick gates the next pick on its feature, naming it", () => {
    const r = ask({ ...T199, meets: "D-T189pick: upright, built" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/D-T199pick not added[\s\S]*D-T186pick2 · 2026-11-25 · Word mark: pick one of six — None: another round/);
  });

  it("a merge decide (with a branch) never needs meets: its 'One more round' is the designer asking for it", () => {
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "a"]);
    execFileSync("git", ["-C", repo, "branch", "feature/t199-marks"]);
    const head = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    record({ id: "D-T199m", date: "2026-11-25", title: "Merge the Codex word marks with the gaps?", answer: "One more round", rec: "Merge with the gaps", bucket: "against" }, "Word mark", undefined, ledger());
    const r = ask({ id: "D-T199m2", feature: "Word mark", title: "Merge the Codex word marks with the gaps?", q: "Merge the word marks?", options: ["Merge with the gaps", "One more round", "Stop"], rec: "Merge with the gaps", newBecause: "round 4 landed", branch: "feature/t199-marks", head, kind: "feature" });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(queue().decide[0].q).toBe("Merge the word marks?");
  });

  it("asks on another feature, or with none, as before", () => {
    expect(ask({ ...T199, id: "D2", feature: "Board" }).status).toBe(0);
    expect(ask({ ...T199, id: "D3", feature: undefined }).status).toBe(0);
  });
});

describe("looks add with a turned-down answer near it (T202)", () => {
  const L = { id: "L-T189", feature: "Word mark", title: "Codex word marks", what: "Six connected upright scripts, a direction to pick" };
  it("meetLook refuses without meets and puts the note on the end of its what with one", () => {
    expect(() => meetLook(L, undefined, ledger())).toThrow(/L-T189 not added[\s\S]*D-T189pick/);
    const { look, down } = meetLook({ ...L, meets: ["D-T189pick: upright and built, not joined", "D-T186pick2: new letterforms"] }, undefined, ledger());
    expect(down.map(n => n.entry.id).sort()).toEqual(["D-T186pick2", "D-T189pick"]);
    expect(look.what).toBe("Six connected upright scripts, a direction to pick (Meets D-T189pick: upright and built, not joined) (Meets D-T186pick2: new letterforms)");
  });

  it("a look for a decide takes the decide's meets", () => {
    const meets = ["D-T189pick: upright and built", "D-T186pick2: new letterforms"];
    expect(meetLook(L, { id: "D-T199pick", meets }, ledger()).look.what).toContain("(Meets D-T189pick: upright and built)");
  });

  it("the CLI refuses with a non-zero exit before any other check", () => {
    const r = spawnSync("node", [`${CORE}/looks.mjs`, "add", JSON.stringify(L)], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/L-T189 not added: the designer turned down/);
  });
});
