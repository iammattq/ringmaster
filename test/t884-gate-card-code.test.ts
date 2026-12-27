// T884 (D-gatecode): a card's code comes from its look or decide id when its branch has none: the ids (core/id-code.mjs
// idCode, sureCode) and the resolver the landing queue names its cards by (core/suite.mjs cardCodes).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t884-"));
const repo = dir + "/proj", state = dir + "/state", data = repo + "/.ringmaster";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(data + "/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);

const S = await import("../core/suite.mjs");
const { idCode, sureCode } = await import("../core/id-code.mjs");

const BRANCH = "fix/extractor-link-buildings";
const put = (f: string, v: unknown) => fs.writeFileSync(`${data}/${f}`, JSON.stringify(v));
const launched = (branch: string, ...codes: string[]) => { fs.mkdirSync(data + "/metrics", { recursive: true }); fs.appendFileSync(data + "/metrics/events.jsonl", JSON.stringify({ at: new Date().toISOString(), kind: "launched", codes, branch }) + "\n"); };
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  for (const f of ["releases.json", "taken.json", "next.json", "metrics"]) fs.rmSync(`${data}/${f}`, { recursive: true, force: true });
});

describe("the code in a decide or look id (idCode)", () => {
  it("drops the round's or the merge's letters after the code", () => {
    for (const [id, code] of [["L-T870", "T870"], ["D-T870m", "T870"], ["D-T864plan", "T864"], ["L-T871b", "T871"], ["L-T89-A5", "T89"], ["D-HF9", "HF9"], ["Q-T100-merge", "T100"]]) expect(idCode(id), id).toBe(code);
  });
  it("keeps a letter that is part of a known card's code (one project's T668b)", () => {
    const known = new Set(["T668b", "T667a"]);
    expect(idCode("L-T668b", known)).toBe("T668b");
    expect(idCode("L-T667a4", known)).toBe("T667a");
    expect(idCode("L-T668c", known)).toBe("T668");
    expect(idCode("D-T864plan", new Set(["T864", "T864p"]))).toBe("T864");
  });
  it("reads a lower-case code only for a known card, so a word isn't one", () => {
    expect(idCode("L-t861", new Set(["T861"]))).toBe("T861");
    for (const id of ["L-t861", "D-pool5", "D-act3-icons-scope", "D-v031-push"]) expect(idCode(id), id).toBeNull();
  });
  it("isn't sure of a number with a letter after it that makes no known card (sureCode)", () => {
    for (const id of ["L-T668b", "D-T870m", "L-T667a4"]) expect(sureCode(id, new Set(["T668", "T870", "T667"])), id).toBeNull();
    for (const [id, code] of [["L-T668b", "T668b"], ["L-T870", "T870"], ["D-T864plan", "T864"], ["L-T89-A5", "T89"]]) expect(sureCode(id, new Set(["T668b"])), id).toBe(code);
    expect(sureCode("D-landbugs", new Set())).toBeNull();
  });
  it("is none for an id about something else, or none at all", () => {
    for (const id of ["D-landbugs", "D-land-before-T648", "D349", "D-F12", "", null]) expect(idCode(id), String(id)).toBeNull();
  });
});

describe("a queued card's codes (cardCodes)", () => {
  it("its recorded codes, else its branch's, else its id's, else the brief its branch was launched on", () => {
    launched(BRANCH, "T870");
    expect(S.cardCodes({ branch: "fix/t5-x", id: "L-T6", codes: ["T4"] })).toEqual(["T4"]);
    expect(S.cardCodes({ branch: "fix/t5-t7-x", id: "L-T6" })).toEqual(["T5", "T7"]);
    expect(S.cardCodes({ branch: BRANCH, id: "L-T6" })).toEqual(["T6"]);
    expect(S.cardCodes({ branch: BRANCH, id: "D-landbugs" })).toEqual(["T870"]);
    expect(S.cardCodes({ branch: "fix/other", id: "D-landbugs" })).toEqual([]);
    expect(S.codesOf({ branch: "fix/other", id: "D-landbugs" })).toEqual(["D-landbugs"]);
    expect(S.heldName({ branch: BRANCH, id: "L-T870" })).toBe("T870 (L-T870)");
    expect(S.heldName({ branch: "fix/other", id: "D-landbugs" })).toBe("fix/other (D-landbugs)");
  });
  it("a branch word that only looks like a code gives way to the id's known card", () => {
    put("taken.json", [{ id: "T900", text: "icons" }]);
    expect(S.cardCodes({ branch: "fix/act3-icons", id: "L-T900" })).toEqual(["T900"]);
    // nothing known either way: the branch's, as before
    expect(S.cardCodes({ branch: "fix/act3-icons", id: "D-icons" })).toEqual(["ACT3"]);
  });
  it("its decide's paired look names it, from its entry's names or, in an older entry, its answers", () => {
    put("taken.json", [{ id: "T870" }]);
    expect(S.codesOf({ branch: BRANCH, id: "D-linkfix", names: ["L-T870"] })).toEqual(["T870"]);
    expect(S.codesOf({ branch: BRANCH, id: "D-linkfix", answers: { "D-linkfix": "Merge", "L-T870": "Good" } })).toEqual(["T870"]);
  });
  it("a card the release plan alone names is known", () => {
    put("releases.json", [{ version: "v0.89.0", items: ["L-T870"], status: "planned" }]);
    expect(S.cardCodes({ branch: "fix/act3-icons", id: "D-T870m" })).toEqual(["ACT3"]);
    expect(S.cardCodes({ branch: "fix/act3-icons", id: "L-T870" })).toEqual(["T870"]);
  });
  it("T668b's look, T668b in no card list, is never kept as T668 (security review)", () => {
    const h = { branch: "fix/x", id: "L-T668b" };
    expect(S.cardCodes(h)).toEqual([]);
    launched("fix/x", "T668b");
    expect(S.cardCodes(h)).toEqual(["T668b"]);
  });
});
