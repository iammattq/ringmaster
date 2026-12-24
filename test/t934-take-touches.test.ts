// T934 (PM review v0.69.0 A): a card whose brief's Touches name a harness path is on the harness line whatever its tier:
// its take is refused while the line has no room, and it counts there while it runs, its given tier kept. A take of a card
// with no brief is held with a reason naming the command that writes one.
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { ruleHold } from "../core/board/status-line.mjs";
// @ts-expect-error: plain ES module
import { limitOf } from "../core/checkin.mjs";
// @ts-expect-error: plain ES module
import { harnessTouches, startableHolds } from "../core/tiers.mjs";
import { CORE, PM, data, env, read, repo, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "fix", ...extra });
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: x\n\n${touches}\n\nDone = y\n\nStop if: z\n\nSettled: none\n`);
const take = (id: string, ...a: string[]) => { const r = spawnSync("node", [CORE + "/next.mjs", "take", id, ...a], { env: env(PM), cwd: repo, encoding: "utf8" }); return { code: r.status, err: r.stderr }; };
const queued = () => read(data("next.json"));

describe("a harness take of a card with no brief", () => {
  beforeEach(() => {
    write(data("taken.json"), [card("T1", { tier: "H" })]);
    write(data("next.json"), [card("T2")]);
    brief("T1", "Touches: core/other.mjs");
  });

  it("is refused and held, its reason naming new-task; with the brief written it is taken", () => {
    const r = take("T2", "--tier", "H");
    expect(r.code).toBe(1);
    expect(r.err).toContain("no brief yet");
    expect(r.err).toContain('ringmaster new-task T2 <slug> "<title>" --body <file>, then take it again');
    const { hold } = queued()[0];
    expect(hold).toMatchObject({ reason: expect.stringContaining("ringmaster new-task T2"), auto: { after: "T1", why: "H" } });
    // the board still says it in plain words, with no command
    expect(ruleHold(hold)?.text).toBe("Waits for T1: this card doesn't say which files it changes");
    brief("T2", "Touches: core/next.mjs");
    expect(take("T2", "--tier", "H").code).toBe(0);
  });

  it("names the code it is taken under", () => {
    expect(take("T2", "--as", "T5", "--tier", "H").err).toContain("ringmaster new-task T5 ");
  });

  it("says so too when it is the full line that holds it", () => {
    write(data("taken.json"), ["T11", "T12", "T13", "T14"].map(id => card(id, { tier: "H" })));
    const { err } = take("T2", "--tier", "H");
    expect(err).toContain('T2 has no brief yet either: write it with ringmaster new-task T2 <slug> "<title>" --body <file>');
    expect(err).toContain("four harness cards being built");
  });

  it("a brief with no Touches line keeps its own words", () => {
    brief("T2", "");
    const { err } = take("T2", "--tier", "H");
    expect(err).toContain("Held: after T1, no Touches line to show it's separate");
    expect(err).not.toContain("new-task");
  });
});

describe("a card of another tier whose Touches name a harness path", () => {
  const four = ["T11", "T12", "T13", "T14"];
  const running = (...cards: object[]) => write(data("taken.json"), cards);
  const queue = (extra: Record<string, unknown> = {}) => write(data("next.json"), [card("T2", extra)]);
  const tierOf = (id: string) => read(data("taken.json")).find((t: { id: string }) => t.id === id)?.tier;
  beforeEach(() => {
    running(...four.map(id => card(id, { tier: "H" })));
    for (const id of four) brief(id, `Touches: doorbell/${id}.sh`);
    queue();
  });

  it("taken as V while four H cards are being built: refused and held on the line, saying why, its V kept", () => {
    brief("T2", "Touches: core/ask.mjs, core/board/actions.mjs, board/src/a.tsx");
    const r = take("T2", "--tier", "V");
    expect(r.code).toBe(1);
    expect(r.err).toContain("T2's Touches name core/ask.mjs, core/board/actions.mjs: it's on the harness line whatever its tier.");
    expect(r.err).toContain("Held: after T11, four harness cards being built");
    expect(queued()[0]).toMatchObject({ id: "T2", tier: "V", hold: { auto: { after: "T11", why: "H" } } });
    // the hold lifts itself when the line has room, and the card is taken as V
    running(...four.slice(1).map(id => card(id, { tier: "H" })));
    const ok = take("T2");
    expect([ok.code, tierOf("T2")], ok.err).toEqual([0, "V"]);
  });

  it("the same with no --tier, with L, and for a small fix that names its file in a sentence", () => {
    brief("T2", "Touches: core/ask.mjs");
    for (const a of [[], ["--tier", "L"]]) { queue(); expect(take("T2", ...a).err).toContain("four harness cards being built"); }
    write(data("tasks/T2-x.md"), "The rim is grey. Done = it's white. Touches: core/ask.mjs\n");
    queue();
    expect(take("T2", "--tier", "S").err).toContain("four harness cards being built");
    running(card("T11", { tier: "H" }));
    expect([take("T2", "--tier", "S").code, tierOf("T2")]).toEqual([0, "S"]);
  });

  it("one that overlaps an unmerged H card is held after it, naming the file", () => {
    running(card("T11", { tier: "H" }));
    brief("T11", "Touches: core/ask.mjs"); brief("T2", "Touches: core/ask.mjs");
    expect(take("T2", "--tier", "V").err).toContain("Held: after T11, same core/ask.mjs");
  });

  it("with Touches only under board/src it is taken as V, with no word of the line", () => {
    brief("T2", "Touches: board/src/a.tsx, test/a.test.ts");
    const r = take("T2", "--tier", "V");
    expect([r.code, tierOf("T2")]).toEqual([0, "V"]);
    expect(r.err).not.toContain("harness line");
  });

  it("running as V it takes a place on the line and holds an H card on its file; running with no harness path, neither", () => {
    running(...four.slice(1).map(id => card(id, { tier: "H" })), card("T3", { tier: "V", at: ago(200) }));
    brief("T2", "Touches: core/next.mjs");
    brief("T3", "Touches: core/ask.mjs");
    expect(take("T2", "--tier", "H").err).toContain("Held: after T3, four harness cards being built");
    running(card("T3", { tier: "V" }));
    brief("T2", "Touches: core/ask.mjs"); queue();
    expect(take("T2", "--tier", "H").err).toContain("Held: after T3, same core/ask.mjs");
    running(...four.slice(1).map(id => card(id, { tier: "H" })), card("T3", { tier: "V" }));
    brief("T3", "Touches: board/src/a.tsx"); queue();
    expect(take("T2", "--tier", "H").code).toBe(0);
  });

  it("every way its Touches can name a harness path counts", () => {
    // a small fix's second Touches, a paragraph taken as V, a leading pattern (against the test repo's own files)
    const refused = (id: string, tier: string) => { queue(); return take(id, "--tier", tier).err; };
    write(data("tasks/T2-x.md"), "Touches: board/src/a.tsx\nDone = x\nTouches: core/ask.mjs\n");
    expect(refused("T2", "S")).toContain("T2's Touches name core/ask.mjs");
    write(data("tasks/T2-x.md"), "The rim is grey. Touches: core/ask.mjs\n");
    expect(refused("T2", "V")).toContain("T2's Touches name core/ask.mjs");
    const names = (p: string) => harnessTouches({ touches: [p] }).length;
    expect(["*/merge.mjs", "**/ask.mjs", "board/*.json", "test/*.ts", "board/**", "*/no-such-file.mjs"].map(names)).toEqual([1, 1, 1, 0, 0, 0]);
    brief("T2", "Touches: none\n\nTouches: core/ask.mjs");
    expect(refused("T2", "V")).toContain("T2's Touches name core/ask.mjs");
  });

  it("taken under another code with no brief yet, its old brief's files count", () => {
    brief("T2", "Touches: core/ask.mjs");
    expect(take("T2", "--as", "T5", "--tier", "V").err).toContain("T5's Touches name core/ask.mjs");
    running();
    expect(take("T2", "--as", "T5", "--tier", "V").code).toBe(0);
    expect(read(data("taken.json"))[0]).toMatchObject({ id: "T5", was: "T2", touches: ["core/ask.mjs"] });
  });

  it("a running H card with no brief still holds every other, whatever touches it carries", () => {
    running(card("T3", { tier: "H", touches: ["core/a.mjs"] })); brief("T2", "Touches: core/b.mjs");
    expect(take("T2", "--tier", "H").err).toContain("T3 has no Touches line to show it's separate");
  });

  it("the touches on the card itself are kept when it is taken, and count", () => {
    running(); queue({ touches: ["core/ask.mjs"] });
    brief("T2", "Touches: board/src/a.tsx");
    expect(take("T2", "--tier", "V").code).toBe(0);
    expect(read(data("taken.json"))[0].touches).toEqual(["core/ask.mjs"]);
    write(data("next.json"), [card("T3")]);
    brief("T3", "Touches: core/ask.mjs");
    expect(take("T3", "--tier", "H").err).toContain("Held: after T2, same core/ask.mjs");
  });

  it("a queued small fix ahead is read by its own tier, not as one with no Touches", () => {
    write(data("tasks/T2-x.md"), "The rim is grey. Touches: core/ask.mjs\n");
    // in a process of its own, which reads this test's briefs
    const js = `import(${JSON.stringify(CORE + "/tiers.mjs")}).then(m => console.log(m.harnessBlock("T3", { touches: [process.argv[1]], ahead: [{ id: "T2", tier: "S" }], taken: [], board: { people: [] }, inbox: {} })?.reason ?? ""))`;
    const at = (f: string) => { const r = spawnSync("node", ["-e", js, f], { env: env(PM), cwd: repo, encoding: "utf8" }); return r.stdout.trim() + r.stderr; };
    expect(at("core/next.mjs")).toBe("");
    expect(at("core/ask.mjs")).toBe("after T2, same core/ask.mjs");
  });

  it("next hold --after harness keeps its tier, and names it when there is room", () => {
    const hold = () => spawnSync("node", [CORE + "/next.mjs", "hold", "T2", "--after", "harness"], { env: env(PM), cwd: repo, encoding: "utf8" });
    brief("T2", "Touches: core/ask.mjs"); queue({ tier: "V" });
    expect([hold().status, queued()[0].tier]).toEqual([0, "V"]);
    running(); queue({ tier: "V" });
    expect(hold().stderr).toContain("ringmaster next take T2 --tier V");
  });

  it("a ready hold on it isn't called startable while the line has no room", () => {
    const held = (touches: string[]) => [card("T2", { tier: "V", touches, hold: { reason: "after T9", at: ago(50), after: ["T9"] } })];
    const facts = { taken: [card("T9", { closed: { why: "x", at: ago(10) } })] }, full = () => ({ reason: "full" });
    expect(startableHolds(held(["core/ask.mjs"]), facts, full)).toHaveLength(0);
    expect(startableHolds(held(["core/ask.mjs"]), facts, () => null)).toHaveLength(1);
    expect(startableHolds(held(["board/src/a.tsx"]), facts, full)).toHaveLength(1);
  });

  it("the idle alarm names the line as what holds it, so it isn't rung to start", () => {
    const limit = limitOf({ taken: four.map(id => card(id, { tier: "H" })), finished: new Set(), inbox: {} });
    expect(limit(card("T2", { tier: "V", touches: ["core/ask.mjs"] }))).toBe("after T11, four harness cards being built");
    expect(limit(card("T2", { tier: "V", touches: ["board/src/a.tsx"] }))).toBe("");
  });

  it("the hold lifts when the card with no tier it waits for is built, not only when it is merged", () => {
    running(...four.slice(1).map(id => card(id, { tier: "H" })), card("T3", { at: ago(200) }));
    brief("T3", "Touches: core/ask.mjs"); brief("T2", "Touches: core/next.mjs");
    expect(take("T2", "--tier", "V").err).toContain("Held: after T3, four harness cards being built");
    write(data("team-status.json"), { people: [{ who: "eng1", now: "T3: x" }] });
    write(data("inbox/eng1.jsonl"), JSON.stringify({ at: ago(1), kind: "done", text: "T3: built" }) + "\n");
    spawnSync("node", [CORE + "/next.mjs"], { env: env(PM), cwd: repo });
    expect(queued()[0].hold?.auto?.why).not.toBe("H");
  });
});
