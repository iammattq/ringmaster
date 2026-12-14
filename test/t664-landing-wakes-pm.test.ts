// T664 (D-landwake): a green landing that leaves a queued card startable, with a member free, rings the PM once (a
// held-merge bell line naming the landed cards, each startable card and its command), so the card starts without
// waiting for the PM's next turn. Nothing startable, or no free member: no ring (the digest only, as before). Run as the
// landing runner runs it (core/suite.mjs wakePm), against a scratch project; the round's own call is checked with a
// faked wake.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CORE, data, env, state, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** wakePm(landed) in a node of its own, as the runner calls it: whether it rang. */
function wake(landed: string[]) {
  const r = spawnSync("node", ["--input-type=module", "-e", `import { wakePm } from ${JSON.stringify(CORE + "/suite.mjs")}; process.stdout.write(String(wakePm(${JSON.stringify(landed)})));`], { env: env(), encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}
const rings = () => {
  const f = state + "/bell.jsonl";
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
};
const pool = (n: number) => write(data("settings.json"), { pool: n });
const board = (people: Record<string, unknown>[]) => write(data("team-status.json"), { updated: new Date().toISOString(), people, done: [] });
const taken = (...cards: Record<string, unknown>[]) => write(data("taken.json"), cards);
const queue = (...items: Record<string, unknown>[]) => write(data("next.json"), items);
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTouches: ${touches}\n`);
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "feature", ...extra });
const ONE_BUSY = [{ who: "PM" }, { who: "eng1", now: "T50: one" }];
const FULL = [{ who: "PM" }, { who: "eng1", now: "T50: one" }, { who: "eng2", now: "T51: two" }];
// T652 waits on T656 (both touch core/x.mjs), as the automatic Touches hold writes it
const overlapHeld = () => card("T652", { touches: ["core/x.mjs"], hold: { reason: "after T656, same core/x.mjs", at: ago(60), auto: { after: "T656", why: "touches" } } });

describe("a landing that frees a queued card rings the PM (T664)", () => {
  it("an overlap-held card freed by the landing, with a member free: one ring naming the landed card, the freed one and its command", () => {
    pool(2);
    board(ONE_BUSY);
    brief("T656", "core/x.mjs");
    taken({ id: "T656", text: "x", at: ago(120), tier: "H", finished: { at: ago(1) } });
    queue(overlapHeld());
    expect(wake(["T656"])).toBe("true");
    const r = rings();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "held-merge", id: "landing-wake" });
    expect(r[0].text).toContain("Landed T656 on main");
    expect(r[0].text).toContain("with eng2 free");
    expect(r[0].text).toContain("T652 (start it: ringmaster next take T652");
    // next.json and the queue states are the PM's: the check wrote nothing
    expect(JSON.parse(fs.readFileSync(data("next.json"), "utf8"))[0].hold.reason).toBe("after T656, same core/x.mjs");
    expect(fs.existsSync(data("metrics/queue-states.json"))).toBe(false);
  });

  it("a landing that frees nothing (the card it waits for still running) rings nothing", () => {
    pool(2);
    board(ONE_BUSY);
    brief("T656", "core/x.mjs");
    taken({ id: "T656", text: "x", at: ago(120), tier: "H" }, { id: "T600", text: "y", at: ago(200), finished: { at: ago(1) } });
    queue(overlapHeld());
    expect(wake(["T600"])).toBe("false");
    expect(rings()).toEqual([]);
  });

  it("an empty queue rings nothing", () => {
    pool(2);
    board(ONE_BUSY);
    expect(wake(["T600"])).toBe("false");
    expect(rings()).toEqual([]);
  });

  it("the pool full: a freed card rings nothing", () => {
    pool(2);
    board(FULL);
    brief("T656", "core/x.mjs");
    taken({ id: "T656", text: "x", at: ago(120), tier: "H", finished: { at: ago(1) } });
    queue(overlapHeld());
    expect(wake(["T656"])).toBe("false");
    expect(rings()).toEqual([]);
  });

  it("a --after hold whose blockers the landing finished rings, naming them and the take", () => {
    pool(2);
    board(ONE_BUSY);
    taken({ id: "T657", text: "x", at: ago(120), finished: { at: ago(1) } });
    queue(card("T660", { hold: { reason: "needs T657's code", after: ["T657"], at: ago(60) } }));
    expect(wake(["T657"])).toBe("true");
    const [r] = rings();
    expect(r.text).toContain("T660 (its blockers done (T657 merged");
    expect(r.text).toContain("ringmaster next take T660");
  });

  it("a --after hold whose blocker is still running rings nothing", () => {
    pool(2);
    board(ONE_BUSY);
    taken({ id: "T657", text: "x", at: ago(120) }, { id: "T600", text: "y", at: ago(200), finished: { at: ago(1) } });
    queue(card("T660", { hold: { reason: "needs T657's code", after: ["T657"], at: ago(60) } }));
    expect(wake(["T600"])).toBe("false");
    expect(rings()).toEqual([]);
  });

  it("one startable card with two members free names only the first member", () => {
    pool(3);
    board(ONE_BUSY);
    queue(card("T660"));
    expect(wake(["T600"])).toBe("true");
    expect(rings()[0].text).toContain("a queued card can start now, with eng2 free: T660");
  });

  it("two startable cards with three members free name only the first two members", () => {
    pool(4);
    board(ONE_BUSY);
    queue(card("T660"), card("T661"));
    expect(wake(["T600"])).toBe("true");
    expect(rings()[0].text).toContain("2 queued cards can start now, with eng2, eng3 free:");
  });

  it("two startable cards, one member free: one ring, naming only the card the member goes to", () => {
    pool(2);
    board(ONE_BUSY);
    brief("T656", "core/x.mjs");
    taken({ id: "T656", text: "x", at: ago(120), tier: "H", finished: { at: ago(1) } });
    queue(overlapHeld(), card("T661"));
    expect(wake(["T656"])).toBe("true");
    const r = rings();
    expect(r).toHaveLength(1);
    expect(r[0].text).toContain("a queued card can start now");
    expect(r[0].text).toContain("T652");
    expect(r[0].text).not.toContain("T661");
  });
});

// the round's own call, in this process as t517-landing.test.ts runs a round: a scratch project of its own
const own = fs.mkdtempSync(path.join(os.tmpdir(), "t664-"));
const proj = own + "/proj", ownState = own + "/state";
process.env.RINGMASTER_PROJECT = proj;
process.env.RINGMASTER_STATE = ownState;
process.env.RINGMASTER_CONFIG = own + "/machine.json";
fs.mkdirSync(proj + "/.ringmaster", { recursive: true });
fs.writeFileSync(proj + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
fs.writeFileSync(proj + "/.gitignore", ".ringmaster/\n");
const git = (...a: string[]) => execFileSync("git", ["-C", proj, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
execFileSync("git", ["init", "-q", "-b", "main", proj]);
git("add", "-A"); git("commit", "-qm", "start");
afterAll(() => fs.rmSync(own, { recursive: true, force: true }));
const S = await import("../core/suite.mjs");
function branch(b: string, code: string) {
  git("checkout", "-q", "-b", b, "main");
  fs.writeFileSync(`${proj}/${b}.txt`, `${code}\n`); git("add", "-A"); git("commit", "-qm", `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at: new Date().toISOString() };
}
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const green = () => ({ state: "green", code: 0, text: "" });
const quiet = () => {};

describe("the landing round's wake (T664)", () => {
  it("a green round calls it once, with every landed code; a red one doesn't", async () => {
    fs.mkdirSync(ownState, { recursive: true });
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("a1", "T1"), branch("b1", "T2")]));
    const calls: string[][] = [];
    await S.round(quiet, { checkOf: ok, run: green, ff: (batch: { codes: string[] }[]) => ({ ok: true, landed: batch.flatMap(x => x.codes) }), wake: (l: string[]) => { calls.push(l); return true; } });
    expect(calls).toEqual([["T1", "T2"]]);
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("c1", "T3")]));
    const red = () => ({ state: "red", code: 1, text: " FAIL  test/x.test.ts > it\n Test Files  1 failed | 3 passed" });
    await S.round(quiet, { checkOf: ok, run: red, ff: () => ({ ok: true, landed: ["T3"] }), wake: (l: string[]) => { calls.push(l); return true; } });
    expect(calls).toEqual([["T1", "T2"]]);
  });

  it("a wake that throws doesn't undo the landing", async () => {
    fs.rmSync(ownState, { recursive: true, force: true });
    fs.mkdirSync(ownState, { recursive: true });
    fs.writeFileSync(ownState + "/held-merges.json", JSON.stringify([branch("d1", "T4")]));
    const said: string[] = [];
    await S.round((l: string) => said.push(l), { checkOf: ok, run: green, ff: () => ({ ok: true, landed: ["T4"] }), wake: () => { throw new Error("boom"); } });
    expect(JSON.parse(fs.readFileSync(ownState + "/landing.json", "utf8")).last.landed).toEqual(["T4"]);
    expect(said).toContain("landing: couldn't check the queue for a card to start: boom");
  });
});
