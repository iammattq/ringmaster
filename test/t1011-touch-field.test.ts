// T1011: who does a safety review and a start past a worker's allowance ask for the designer's key by the question's own
// `touch`, never by its words. A question asked without it gets no signature, and once the project requires signatures both
// commands that read such an answer refuse it.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { TOUCHES, touchLines } from "../core/board/press-touch.mjs";
import { pressPayload } from "../core/press-sign.mjs";
import { CORE, ROOT, config, data, dir, env, read, repo, write } from "./helpers/harness";
import { keyFile, passkey } from "./helpers/passkey";

const key = passkey();
const keyed = () => env({ NODE_OPTIONS: `--import ${ROOT}/test/helpers/press-keys-hook.mjs`, TEST_PRESS_KEYS: `${dir}/etc-ringmaster/press-keys.json` });
const call = (module: string, name: string, ...args: unknown[]) => {
  const r = spawnSync("node", [`${ROOT}/test/helpers/call.mjs`, `${CORE}/${module}.mjs`, name, JSON.stringify(args)], { env: keyed(), encoding: "utf8", cwd: repo });
  return r.status === 0 ? JSON.parse(r.stdout) : { threw: r.stderr };
};
const FLOOR = { id: "D-floor", title: "Go past the allowance floor?", q: "12% is left.", options: ["Yes, this once", "Not now"] };
const REV = { id: "D-T50rev", title: "Who reviews T50?", q: "Codex can't run: Claude's review instead?", options: ["Claude reviews it", "No, wait"] };
const linesOf = (item: object, id: string, words: string) => touchLines(repo, { decide: [item], look: [], run: [] }, [{ id, words }], () => null);

beforeEach(() => { config(); write(dir + "/machine.json", {}); write(data("decisions.json"), { decide: [], look: [], run: [] }); });

describe("which answers ask for the key", () => {
  it.each([[FLOOR, "allowance", "Yes, this once"], [REV, "reviewer", "Claude reviews it"]])("$id asks only with its field", (item, touch, yes) => {
    expect(linesOf(item, item.id, yes)).toEqual([]);
    expect(linesOf({ ...item, touch }, item.id, yes)).toMatchObject([{ id: item.id, title: item.title, words: yes }]);
    expect(linesOf({ ...item, touch: "other" }, item.id, yes)).toEqual([]);
    for (const no of [item.options[1], "No", "not now, thanks", ""]) expect(linesOf({ ...item, touch }, item.id, no)).toEqual([]);
  });
  it("a No that names a reviewer asks on a reviewer question, since it is read as that one", () => {
    expect(linesOf({ ...REV, touch: "reviewer" }, REV.id, "No, let Claude do it")).toHaveLength(1);
    expect(linesOf({ ...FLOOR, touch: "allowance" }, FLOOR.id, "No, not for Claude")).toEqual([]);
  });
  it("a reviewer question's answer that names nobody asks for nothing, since nobody reads one from it", () => {
    for (const words of ["Neither", "Hold", "Which is quicker?"]) expect(linesOf({ ...REV, touch: "reviewer" }, REV.id, words)).toEqual([]);
    expect(linesOf({ ...FLOOR, touch: "allowance" }, FLOOR.id, "Go to 97%")).toHaveLength(1);
  });
  it("words that only mention a reviewer or an allowance ask for nothing", () => {
    for (const [title, words] of [["Which review colour?", "The one Claude showed"], ["Show the allowance on the board?", "Yes"], ["How tall is the floor tile?", "24"], ["Read Codex's review now?", "Codex's first"]])
      expect(linesOf({ id: "D-x", title, q: "" }, "D-x", words)).toEqual([]);
  });
});

describe("the commands that read the answer, once signatures are required", () => {
  beforeEach(() => { keyFile(dir, { keys: [key.entry], cutover: { [repo]: "2026-01-01T00:00:00Z" } }); });
  /** The designer's press as the board takes it: signed when the question asks for the key, else not. */
  const press = (item: { id: string; title: string }, words: string) => {
    const items = linesOf(item, item.id, words);
    fs.appendFileSync(data("answer-presses.jsonl"), JSON.stringify({ at: new Date().toISOString(), press: randomUUID(), kind: "answer", ids: [item.id], status: "received", ...(items.length ? { signed: key.sign(pressPayload({ project: repo, items })) } : {}) }) + "\n");
  };
  it("a start past the allowance: refused without the field, taken with it", () => {
    const go = (item: typeof FLOOR) => {
      write(data("decisions.json"), { decide: [item], look: [], run: [] });
      write(data("decisions-answers.json"), { [item.id]: "Yes, this once" });
      press(item, "Yes, this once");
      return call("agy-member", "answeredDecide", item.id, { resets: new Date(Date.now() + 86_400_000).toISOString() });
    };
    expect(go(FLOOR).why).toContain("the designer's touch on D-floor doesn't check out: it isn't signed");
    expect(go({ ...FLOOR, touch: "allowance" } as typeof FLOOR)).toEqual({ answer: "Yes, this once" });
  });
  it("a named reviewer: refused without the field, taken with it", () => {
    write(data("decided.md"), `# Decided\n\n## Dock\n- ${REV.id} · 2026-12-24 · ${REV.title} — Claude reviews it\n`);
    fs.writeFileSync(data("bell.jsonl"), JSON.stringify({ at: "2026-12-24T10:00:00Z", kind: "answer", id: REV.id, text: "Claude reviews it", designer: true }) + "\n");
    const named = () => call("security-review", "designerDecide", REV.id, { codes: ["T50"], provider: "claude" });
    press(REV, "Claude reviews it");
    expect(named().threw).toContain("the designer's touch on D-T50rev doesn't check out: it isn't signed");
    press({ ...REV, touch: "reviewer" } as typeof REV, "Claude reviews it");
    expect(named()).toMatchObject({ words: "Claude reviews it" });
  });
});

describe("ringmaster ask", () => {
  const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify({ ...item, newBecause: "new" })], { env: env(), encoding: "utf8", cwd: repo });
  it("keeps a touch it knows on the question", () => {
    expect(TOUCHES).toEqual(["reviewer", "allowance"]);
    const r = ask({ ...REV, touch: "reviewer" });
    expect(r.status, r.stderr).toBe(0);
    expect(read(data("decisions.json")).decide).toMatchObject([{ id: REV.id, touch: "reviewer" }]);
  });
  it("refuses another, naming the two", () => {
    const r = ask({ ...REV, touch: "review" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`"touch" is "reviewer" or "allowance"`);
    expect(read(data("decisions.json")).decide).toEqual([]);
  });
});
