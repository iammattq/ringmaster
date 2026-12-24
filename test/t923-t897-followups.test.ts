// T923: the three minor points T897's last safety round left open. A resume keeps its card when the brief it was given,
// a path with a space, is gone from the branch; a field's label inside a Touches list drops no path after it; the overlap
// holds read every Touches of a full brief, while a harness brief still needs a line of its own.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { checkTouches } from "../core/brief-checks.mjs";
import { parseTouches } from "../core/tiers.mjs";
import { CORE, PM, data, env, git, read, repo, write } from "./helpers/harness";

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const card = (id: string, extra: Record<string, unknown> = {}) => ({ id, text: `card ${id}`, at: ago(100), category: "harness", ...extra });
const run = (f: string, ...a: string[]) => spawnSync("node", [CORE + "/" + f, ...a], { env: env(PM), cwd: repo, encoding: "utf8" });

describe("a resume keeps its card (finding 1)", () => {
  beforeEach(() => {
    write(data("taken.json"), [card("T7", { tier: "S" }), card("T9", { tier: "L" })]);
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "x");
  });
  const commit = (m: string) => { git("add", "-A", "--", ".", ":!.ringmaster"); git("commit", "-q", "-m", m); git("checkout", "-q", "main"); };
  const codes = (task: string, resume: boolean) => {
    const r = run("stamps.mjs", "launch", JSON.stringify({ member: "lev", branch: "fix/t7-small", tasks: [task], resume }));
    expect(r.stderr).toBe("");
    return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "launched").at(-1).codes;
  };

  it.each(["docs/T9-fix rim.md", "docs/T9-fix rim", "docs/T7 notes/T9-x.md"])("%s, deleted or emptied on its branch, still names T9", (task) => {
    git("checkout", "-q", "-b", "fix/t7-small"); write(`${repo}/${task}`, "# T9: x\n"); commit("brief");
    expect(codes(task, false)).toEqual(["T9"]);
    git("checkout", "-q", "fix/t7-small"); fs.writeFileSync(`${repo}/${task}`, ""); commit("emptied");
    expect(codes(task, true)).toEqual(["T9"]);
    git("checkout", "-q", "fix/t7-small"); git("rm", "-q", task); git("commit", "-q", "-m", "gone"); git("checkout", "-q", "main");
    expect(codes(task, true)).toEqual(["T9"]);
  });

  it("a paragraph is still read as one, whatever path it ends with; a resume's keeps the launch before it", () => {
    git("branch", "fix/t7-small");
    for (const t of ["Fix the layout described in docs/T9-example.md", "Fix what broke on feature/T9-rim"]) for (const resume of [false, true]) expect(codes(t, resume), t).toEqual(["T7"]);
    expect(codes("The rim is grey. Done = it's white. Touches: docs/T9-rim.md", false)).toEqual(["T7"]);
    expect(codes("T7: the rim, as in docs/T9-rim.md", false)).toEqual(["T7"]);
    expect(codes("Fix the rim\nas in docs/T9-rim.md", false)).toEqual(["T7"]);
    expect(codes("docs/T9-x.md", false)).toEqual(["T9"]);
    expect(codes("Carry on with the rim", true)).toEqual(["T9"]);
    expect(codes("Carry on with the rim", false)).toEqual(["T7"]);
  });
});

describe("a field's label inside a Touches list (finding 3)", () => {
  it("keeps the paths after it, for the dry-run check too", () => {
    const t = "Touches: test/a.ts, Checks: core/heavy.mjs, core/merge.mjs\n";
    expect(parseTouches(t)).toEqual(["test/a.ts", "core/heavy.mjs", "core/merge.mjs"]);
    expect(checkTouches(t)).toEqual(["core/heavy.mjs", "core/merge.mjs"]);
    for (const l of ["; Checks:", ", **Checks:**", ", **Checks**:", " and Checks:", ", and Scope:"])
      expect(parseTouches(`Touches: test/a.ts${l} bin/ringmaster, core/merge.mjs`), l).toEqual(["test/a.ts", "bin/ringmaster", "core/merge.mjs"]);
    expect(parseTouches("Touches: test/a.ts. Not core/x.mjs; Checks: core/merge.mjs")).toEqual(["test/a.ts", "core/merge.mjs"]);
    expect(parseTouches("Touches:\n- test/a.ts, Checks: core/merge.mjs\n- Checks: core/heavy.mjs\n")).toEqual(["test/a.ts", "core/merge.mjs", "core/heavy.mjs"]);
  });

  it("the paths after a label don't stand in for the card's own, but the dry-run check reads them", () => {
    for (const t of ["Touches: the launcher; Read: docs/example.md", "Touches: the launcher, Checks: core/merge.mjs", "Touches: Checks: core/merge.mjs"]) expect(parseTouches(t), t).toEqual([]);
    expect(checkTouches("Touches: the launcher, Checks: core/merge.mjs")).toEqual(["core/merge.mjs"]);
  });

  it("a sentence on what is not touched is left out after a label too", () => {
    expect(parseTouches("Touches: test/a.ts; Notes: Not core/x.mjs, core/y.mjs")).toEqual(["test/a.ts"]);
    expect(parseTouches("Touches: test/a.ts, Notes: Not core/x.mjs, core/y.mjs. Also test/b.ts")).toEqual(["test/a.ts", "test/b.ts"]);
  });

  it("a field that isn't inside the list, a Done = and what is not touched still end it", () => {
    expect(parseTouches("Touches: test/a.ts, Checks: core/heavy.mjs. Done = core/merge.mjs refuses x")).toEqual(["test/a.ts", "core/heavy.mjs"]);
    for (const l of [". Checks:", " Checks:", ", Done =", ", Not:", ", **Not this:**", "; Not in scope:", ", Out of scope:", ", Exclusions:"])
      expect(parseTouches(`Touches: test/a.ts${l} core/merge.mjs`), l).toEqual(["test/a.ts"]);
  });
});

describe("the overlap holds read every Touches (finding 4)", () => {
  const brief = (id: string, target: string, touches: string) => write(data(`tasks/${id}-x.md`), `# ${id}: x\n\nTarget: ${target}\n\n${touches}\n\nDone = y\n\nStop if: z\n\nSettled: none\n`);
  const take = (id: string, tier: string) => run("next.mjs", "take", id, "--tier", tier);
  const both = ["repair the launcher. Touches: core/team.sh", "Touches: test/launcher.test.ts"] as const;
  beforeEach(() => {
    write(data("taken.json"), [card("T1", { tier: "H" })]);
    write(data("next.json"), [card("T2", { tier: "H" })]);
  });

  it("a running H brief's Touches in a sentence holds another H card on that file, as its own line does", () => {
    brief("T1", ...both);
    for (const f of ["core/team.sh", "test/launcher.test.ts"]) {
      brief("T2", "x", `Touches: ${f}`);
      const r = take("T2", "H");
      expect(r.status, f).not.toBe(0);
      expect(r.stderr).toContain(`same ${f}`);
    }
    brief("T2", "x", "Touches: core/other.mjs");
    const ok = take("T2", "H");
    expect(ok.status, ok.stderr).toBe(0);
  });

  it("so does the queued card's own", () => {
    brief("T1", "x", "Touches: core/team.sh"); brief("T2", ...both);
    expect(take("T2", "H").stderr).toContain("same core/team.sh");
    expect(read(data("next.json")).map((x: { id: string }) => x.id)).toEqual(["T2"]);
  });

  it("a harness brief with one only in a sentence, or an own line with no path, still shows nothing separate", () => {
    brief("T1", "x", "Touches: core/other.mjs");
    for (const own of ["", "Touches: the launcher"]) {
      brief("T2", both[0], own);
      expect(take("T2", "H").stderr).toContain("no Touches line to show it's separate");
    }
  });
});
