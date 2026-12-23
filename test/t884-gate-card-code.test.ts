// T884 (D-gatecode): a card's code comes from its look or decide id when its branch has none, so the version gate holds
// it. One project, 2026-12-23: T870 planned in v0.89.0, v0.88.0 untagged, its Good on L-T870 queued
// fix/extractor-link-buildings and a landing round took it. Here: the ids (core/version-gate.mjs idCode), the resolver
// (core/suite.mjs cardCodes), the gate over a plan that names looks, and rounds of the landing queue.
// `ringmaster merge`'s side is in test/pr-merge.test.ts's T884 tests.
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

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const commit = (f: string, body: string, msg: string) => { fs.writeFileSync(path.join(repo, f), body); git("add", f); git("commit", "-qm", msg); };
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");

const S = await import("../core/suite.mjs");
const { idCode, sureCode, waitsFor } = await import("../core/version-gate.mjs");
const { names } = await import("../core/release.mjs");
const { doneLine } = await import("../core/merge.mjs");

const BRANCH = "fix/extractor-link-buildings";
const put = (f: string, v: unknown) => fs.writeFileSync(`${data}/${f}`, JSON.stringify(v));
const launched = (branch: string, ...codes: string[]) => { fs.mkdirSync(data + "/metrics", { recursive: true }); fs.appendFileSync(data + "/metrics/events.jsonl", JSON.stringify({ at: new Date().toISOString(), kind: "launched", codes, branch }) + "\n"); };
const plan = (...items: string[]) => put("releases.json", [{ version: "v0.88.0", items: ["T856"], status: "ready" }, { version: "v0.89.0", items, status: "planned" }]);
const card = (branch: string, id: string | null, more: object = {}) => {
  git("checkout", "-q", "-B", branch, "main");
  commit(`${branch.replace(/\W/g, "-")}.txt`, "x\n", "the change");
  git("checkout", "-q", "main");
  return { branch, id, args: id ? [branch, id, "--expect", "Good"] : [branch], at: new Date().toISOString(), ...more };
};
const queue = (...cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => JSON.parse(fs.readFileSync(state + "/held-merges.json", "utf8"));
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);

/** One round, every guard check and run passing; what landed (branches) and what it said. */
async function round() {
  const landed: string[] = [], said: string[] = [];
  await S.round((l: string) => said.push(l), {
    checkOf: (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` }),
    run: () => ({ state: "green", code: 0, text: "" }),
    ff: (b: { branch: string }[]) => { for (const x of b) { landed.push(x.branch); S.dropHeld(x.branch); } return { ok: true, landed }; },
    wake: () => {},
  });
  return { landed, said };
}

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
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
});

describe("the gate over a plan that names a look or decide", () => {
  it("the item stands for its card, whichever round of the look is queued; T87 isn't T870", () => {
    const p = [{ version: "v1", items: ["T1"], status: "ready" }, { version: "v2", items: ["L-T870", "L-T871b", "D-queue"], status: "planned" }];
    expect(waitsFor(p, ["T870"])).toEqual(["v1"]);
    expect(waitsFor(p, ["T871"])).toEqual(["v1"]);
    expect(waitsFor(p, ["D-queue"])).toEqual(["v1"]);
    expect(waitsFor(p, ["T87"])).toEqual([]);
  });
  it("T668b's look isn't T668's: each card waits for its own version (security review)", () => {
    const p = [{ version: "v1", items: ["T1"], status: "ready" }, { version: "v2", items: ["L-T668b"], status: "planned" }, { version: "v3", items: ["T668"], status: "planned" }];
    const known = new Set(["T668", "T668b"]);
    expect(waitsFor(p, ["T668b"], known)).toEqual(["v1"]);
    expect(waitsFor(p, ["T668"], known)).toEqual(["v1", "v2"]);
    put("releases.json", p);
    put("taken.json", [{ id: "T668" }, { id: "T668b" }]);
    expect(S.gateOf({ branch: "fix/x", id: "D-T668m" })).toEqual(["v1", "v2"]);
    expect(S.gateOf({ branch: "fix/y", id: "L-T668b" })).toEqual(["v1"]);
  });
  it("T668b's look, T668b in no card list, is never kept as T668, and waits for its own version (security review)", () => {
    put("releases.json", [{ version: "v1", items: ["T668"], status: "ready" }, { version: "v2", items: ["L-T668b"], status: "planned" }]);
    const h = { branch: "fix/x", id: "L-T668b" };
    expect(S.cardCodes(h)).toEqual([]);
    expect(S.gateOf(h)).toEqual(["v1"]);
    // the same once another queued card has the code, or its own brief does
    queue({ branch: "fix/y", id: null, args: [], codes: ["T668b"] });
    expect(S.gateOf(h)).toEqual(["v1"]);
    launched("fix/x", "T668b");
    expect(S.cardCodes(h)).toEqual(["T668b"]);
    expect(S.gateOf(h)).toEqual(["v1"]);
  });
  it("T668 goes by its own item, not by an earlier L-T668b that no card list knows (security review)", () => {
    const p = [{ version: "v1", items: ["L-T668b"], status: "ready" }, { version: "v2", items: ["T668"], status: "planned" }];
    expect(waitsFor(p, ["T668"])).toEqual(["v1"]);
    // nor does it outrank the card's decide, planned by its own name
    put("releases.json", [p[0], { ...p[1], items: ["D-linkfix"] }]);
    expect(S.gateOf({ branch: "fix/t668-link", id: "D-linkfix" })).toEqual(["v1"]);
    // an id that is surely the card's still counts as its item: the first of the two decides, so v1 never waits on itself
    p[0].items = ["L-T668"];
    expect(waitsFor(p, ["T668"])).toEqual([]);
  });
  it("a second look (L-T871b) still waits as T871's, with no number kept for it", () => {
    plan("T871");
    const h = { branch: BRANCH, id: "L-T871b" };
    expect(S.cardCodes(h)).toEqual([]);
    expect(S.gateOf(h)).toEqual(["v0.88.0"]);
    expect(S.uncodedWords(h)).toBe("");
  });
  it("a queued card's own suffixed code counts as known, with no card list (security review)", () => {
    put("releases.json", [{ version: "v1", items: ["T1"], status: "ready" }, { version: "v2", items: ["L-T668b"], status: "planned" }, { version: "v3", items: ["T668"], status: "planned" }]);
    const b = { branch: "fix/x", id: null, args: [], codes: ["T668b"] }, a = { branch: "fix/y", id: null, args: [], codes: ["T668"] };
    expect(S.gateOf(b)).toEqual(["v1"]);
    // and for the other queued cards: the item is T668b's for them all
    queue(a, b);
    expect(S.gateOf(a)).toEqual(["v1", "v2"]);
  });
  it("a branch's code the plan doesn't hold never hides its look's card; one it does hold decides (security review)", () => {
    put("taken.json", [{ id: "T10" }, { id: "T870" }]);
    plan("T870");
    expect(S.gateOf({ branch: "fix/t10-link", id: "L-T870" })).toEqual(["v0.88.0"]);
    put("releases.json", [{ version: "v1", items: ["T10"], status: "ready" }, { version: "v2", items: ["T870"], status: "planned" }]);
    expect(S.gateOf({ branch: "fix/t10-link", id: "L-T870" })).toEqual([]);
    put("releases.json", [{ version: "v1", items: ["T870"], status: "ready" }, { version: "v2", items: ["T10"], status: "planned" }]);
    expect(S.gateOf({ branch: "fix/t10-link", id: "L-T870" })).toEqual(["v1"]);
  });
  it("a card known only by its decide's paired look waits (security review)", () => {
    put("taken.json", [{ id: "T870" }]);
    const h = { branch: BRANCH, id: "D-linkfix", names: ["L-T870"] };
    for (const item of ["T870", "L-T870"]) { plan(item); expect(S.gateOf(h), item).toEqual(["v0.88.0"]); }
    expect(S.codesOf(h)).toEqual(["T870"]);
    // an entry queued before this change has the look in its answers alone
    expect(S.gateOf({ branch: BRANCH, id: "D-linkfix", answers: { "D-linkfix": "Merge", "L-T870": "Good" } })).toEqual(["v0.88.0"]);
  });
  it("a code the entry's recorded ones left out still holds it once the plan names it (security review)", () => {
    put("taken.json", [{ id: "T900" }]);
    S.holdMerge({ branch: "fix/act3-icons", id: "L-T900", args: [], codes: ["T900"], names: ["ACT3"] });
    plan("T5");
    expect(S.gateOf(held()[0])).toEqual([]);
    plan("ACT3");
    expect(S.gateOf(held()[0])).toEqual(["v0.88.0"]);
  });
  it("a fix the review dropped from a batch, its brief's still, doesn't hold the rest (security review)", () => {
    put("taken.json", [{ id: "T1" }, { id: "T2" }]);
    plan("T2");
    launched("fix/two-fixes", "T1", "T2");
    expect(S.gateOf({ branch: "fix/two-fixes", id: null, codes: ["T1"] })).toEqual([]);
  });
  it("a card planned by its decide waits, though its brief gives it a code (security review)", () => {
    plan("D-linkfix");
    launched(BRANCH, "T870");
    const h = { branch: BRANCH, id: "D-linkfix" };
    expect(S.codesOf(h)).toEqual(["T870"]);
    expect(S.gateOf(h)).toEqual(["v0.88.0"]);
    expect(S.gateOf({ ...h, codes: ["T870"] })).toEqual(["v0.88.0"]);
    expect(S.uncodedWords(h)).toBe("");
  });
});

describe("a round of the landing queue", () => {
  it.each([["the card", "T870"], ["its look, as one PM wrote it", "L-T870"]])("T870, its branch with no code, waits for v0.88.0 with the plan naming %s", async (_, item) => {
    plan(item);
    put("taken.json", [{ id: "T870", text: "link" }]);
    queue(card(BRANCH, "L-T870"));
    const r = await round();
    expect(r.landed).toEqual([]);
    expect(r.said).toEqual(["landing: T870 (L-T870) waits for v0.88.0 to be released"]);
    expect(held()).toMatchObject([{ branch: BRANCH, waiting: { on: "release", versions: ["v0.88.0"] } }]);
    expect(bell()).toEqual([]);
  });

  it("a card known only by its brief waits too", async () => {
    plan("T870");
    launched(BRANCH, "T870");
    queue(card(BRANCH, "D-linkfix"));
    expect((await round()).landed).toEqual([]);
    expect(held()[0].waiting).toMatchObject({ on: "release", versions: ["v0.88.0"] });
  });

  it("a card with no code warns and rings the PM once, over rounds and a second go", async () => {
    plan("T870");
    const c = card("fix/no-number", "D-landbugs");
    queue(c);
    // its PR's checks still run, so it stays queued over both rounds
    const said: string[] = [];
    const pending = () => S.round((l: string) => said.push(l), { checkOf: () => ({ pending: true, why: "guard: checks still to pass" }), wake: () => {} });
    await pending();
    await pending();
    S.holdMerge({ branch: c.branch, id: c.id, args: c.args });
    await pending();
    const warned = said.filter(l => /no card number/.test(l));
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("landing: warning: fix/no-number (D-landbugs) has no card number");
    expect(bell()).toHaveLength(1);
    expect(bell()[0]).toMatchObject({ kind: "held-merge", id: "D-landbugs", text: expect.stringContaining("fix/no-number (D-landbugs) has no card number") });
  });

  // each entry as its merge queues it: the codes it recorded, its decide's or look's title; then whether its done line ticks the item
  it.each([
    ["no code", "fix/no-number", "D-landbugs", undefined, "Land bugs", "D-landbugs", false],
    ["no code and no id", "chore/tidy", null, undefined, undefined, "chore/tidy", false],
    ["an unknown code in its branch", "fix/act3-icons", "D-icons", ["ACT3"], "Icons", "ACT3", true],
    ["an unknown code in its title", "fix/icons", "D-icons", ["T903"], "T903: Icons", "T903", true],
    ["an unknown code only in its look's id", "fix/icons", "L-T901", ["T901"], "Icons", "T901", false],
    ["an unknown code and a letter only in its look's id", "fix/icons", "L-T901b", undefined, "Icons", "L-T901b", false],
    ["an unknown code only in its brief", "fix/icons", "D-icons", undefined, "Icons", "T902", false],
    ["an S card's unknown code", "fix/t904-icons", null, ["T904"], undefined, "T904", true],
  ])("with %s, planning what the warning says holds the card; it says to unplan it only when its done line won't tick it", async (what, branch, id, codes, title, item, ticked) => {
    plan("T870");
    if (/brief/.test(what)) launched(branch, "T902");
    const c = card(branch, id, { ...(codes ? { codes } : {}), ...(title ? { item: { title } } : {}) }), words = S.uncodedWords(c);
    if (id) expect(names(item, { id: "x", text: doneLine({ id, title }, branch, "eng3", undefined, "feature") })).toBe(ticked);
    expect(words.split("If it belongs to a later version, ")[1]).toBe(`run ringmaster release plan <that version> ${item}`
      + (ticked ? "" : `, then ringmaster release unplan <that version> ${item} once it lands, or that version keeps waiting on it`));
    plan("T870", item);
    queue(c);
    expect((await round()).landed).toEqual([]);
    expect(held()[0].waiting).toMatchObject({ on: "release", versions: ["v0.88.0"] });
    expect(bell()).toEqual([]);
  });

  it("a code no plan or card list knows warns, naming it; a taken card, a planned id and a version bump don't", async () => {
    plan("T870", "D-planned");
    put("taken.json", [{ id: "T9", text: "nine" }]);
    queue(card("fix/act3-icons", "D-icons"), card("fix/t9-x", "L-T9"), card("fix/by-id", "D-planned"), card("release/v0.88.0", "D-v088"));
    const r = await round();
    expect(bell().map((b: { id: string }) => b.id)).toEqual(["D-icons"]);
    expect(bell()[0].text).toContain("ACT3 (D-icons) has no card number the release plan or the card list knows");
    expect(r.landed).not.toContain("fix/by-id");
  });
});
