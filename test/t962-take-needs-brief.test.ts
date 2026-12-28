// T962 (PM review v0.71.0 A): a take of a card with no brief is refused whatever its tier, naming new-task: its
// member would have nothing to build from.
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, data, env, read, repo, write } from "./helpers/harness";

const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: new Date(Date.now() - 6_000_000).toISOString(), category: "fix", ...extra });
const brief = (id: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: x\n\nTouches: ${touches}\n\nDone = y\n\nStop if: z\n\nSettled: none\n`);
const take = (...a: string[]) => { const r = spawnSync("node", [CORE + "/next.mjs", "take", ...a], { env: env(PM), cwd: repo, encoding: "utf8" }); return { code: r.status, err: r.stderr }; };
const ids = (file: string) => read(data(file)).map((t: { id: string }) => t.id);

describe("a take of a card with no brief", () => {
  beforeEach(() => { write(data("taken.json"), []); write(data("next.json"), [card("T2")]); });

  it.each([["V"], ["L"], ["H"], [""]])("tier %s: refused naming new-task, the card left queued as it was; with its brief it is taken", (tier) => {
    const flags = tier ? ["--tier", tier] : [];
    const r = take("T2", ...flags);
    expect(r.code).toBe(1);
    expect(r.err).toContain('T2 has no brief yet: write it with ringmaster new-task T2 <slug> "<title>" --body <file>, then take it again');
    expect([ids("next.json"), ids("taken.json")]).toEqual([["T2"], []]);
    expect(read(data("next.json"))[0]).not.toHaveProperty("hold");
    brief("T2", "src/a.ts");
    const ok = take("T2", ...flags);
    expect(ok.code, ok.err).toBe(0);
    expect([ids("next.json"), ids("taken.json")]).toEqual([[], ["T2"]]);
  });

  it("another card's brief isn't its own", () => {
    brief("T20", "src/a.ts");
    expect(take("T2", "--tier", "V").code).toBe(1);
  });

  it("renamed with --as: its old brief will do, but an H card needs one under the new code", () => {
    expect(take("T2", "--as", "T5", "--tier", "V").err).toContain("ringmaster new-task T5 ");
    brief("T2", "core/ask.mjs");
    const h = take("T2", "--as", "T5", "--tier", "H");
    expect([h.code, h.err]).toEqual([1, expect.stringContaining("ringmaster new-task T5 ")]);
    const v = take("T2", "--as", "T5", "--tier", "V");
    expect([v.code, ids("taken.json")], v.err).toEqual([0, ["T5"]]);
  });

  it("an S card goes with none, told how team files its paragraph; with one, nothing is said", () => {
    write(data("next.json"), [card("T2"), card("T3")]);
    const r = take("T2", "--tier", "S");
    expect([r.code, r.err]).toEqual([0, expect.stringContaining('T2 has no brief yet: give ringmaster team a short file or a paragraph starting "T2: …"')]);
    brief("T3", "src/a.ts");
    const b = take("T3", "--tier", "S");
    expect([b.code, b.err]).toEqual([0, expect.not.stringContaining("no brief yet")]);
  });
});
