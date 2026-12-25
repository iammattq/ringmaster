// T962 (PM review v0.71.0 A): a take of a card with no brief is refused whatever its tier, naming new-task: T954 and T955
// were taken as V before their briefs were written, and nothing said their files overlapped a running card's. And team
// refuses a fresh start whose Touches name a file a running card changes, the branches it is stacked on left out.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, data, dir, env, git, read, repo, teamEnv, write } from "./helpers/harness";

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

describe("a team start beside running cards", () => {
  /** Card `id` running on `branch`, made from `from` and stacked on it when that isn't main; its branch changes `files`. */
  const running = (id: string, branch: string, files: string[], from = "main") => {
    git("checkout", "-q", "-b", branch, from);
    for (const f of files) write(`${repo}/${f}`, `${id}\n`);
    if (files.length) { git("add", "--", ...files); git("commit", "-q", "-m", `${id} step 1`); }
    git("checkout", "-q", "main");
    if (from !== "main") git("config", `branch.${branch}.ringmasterBase`, from);
    write(data("taken.json"), [...read(data("taken.json")), card(id, { tier: "V" })]);
    fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", at: new Date().toISOString(), branch, codes: [id] }) + "\n");
  };
  const start = (branch: string, tasks: string[], base = "", extra: Record<string, string> = {}) => {
    const r = spawnSync("node", [CORE + "/tiers.mjs", "untaken", branch, ...tasks, ...(base ? ["--base", base] : [])], { env: { ...env(PM), ...extra }, cwd: repo, encoding: "utf8" });
    return { code: r.status, err: r.stderr };
  };
  const T5 = ["tasks/T5-x.md"];
  beforeEach(() => {
    write(`${repo}/.gitignore`, ".ringmaster/\n");
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "start");
    write(data("next.json"), []);
    write(data("taken.json"), [card("T5", { tier: "V" })]);
    write(data("metrics/events.jsonl"), "");
  });

  it("refused on a file the running card's branch changes, or its brief names, naming the card, the file and both ways on", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    brief("T3", "src/later.ts");
    for (const file of ["src/rail.ts", "src/later.ts"]) {
      brief("T5", `src/mine.ts, ${file}`);
      expect(start("feature/t5-x", T5)).toEqual({ code: 1, err: `ringmaster team: T5's Touches overlap running work: T3 (feature/t3-rail) on ${file}. Nothing started: stack it with --base feature/t3-rail once T3 is done, or run this again once T3 lands\n` });
    }
  });

  it("starts when the Touches are disjoint, when the card on the file has finished or hasn't started, and when it has no Touches", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    brief("T5", "src/mine.ts, src/");
    // a folder counts too, against the files changed in it
    expect(start("feature/t5-x", T5).err).toContain("on src/rail.ts");
    brief("T5", "src/mine.ts");
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
    brief("T5", "src/rail.ts");
    const [five, three] = read(data("taken.json"));
    write(data("taken.json"), [five, { ...three, finished: { at: "t", by: "merge" } }]);
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
    write(data("taken.json"), [five, card("T4", { tier: "V", touches: ["src/rail.ts"] })]);
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
    write(data("taken.json"), [five, three]);
    write(data("tasks/T5-x.md"), "# T5: x\n");
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
  });

  it("stacked: its base and what that is stacked on are left out; another card on the same base isn't", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    running("T4", "feature/t4-list", ["src/list.ts"], "feature/t3-rail");
    brief("T5", "src/rail.ts, src/list.ts");
    // T4's branch holds T3's, so it is the one base that holds both
    expect(start("feature/t5-x", T5).err).toMatch(/T3 \(feature\/t3-rail\) on src\/rail\.ts and T4 \(feature\/t4-list\) on src\/list\.ts\. Nothing started: stack it with --base feature\/t4-list once T4 is done, or run this again once T3 and T4 land/);
    expect(start("feature/t5-x", T5, "feature/t4-list")).toEqual({ code: 0, err: "" });
    // on T3, T4 is a sibling
    const beside = start("feature/t5-x", T5, "feature/t3-rail");
    expect(beside.code).toBe(1);
    expect(beside.err).toContain("overlap running work: T4 (feature/t4-list) on src/list.ts. Nothing started: stack it with --base feature/t4-list");
    // and a sibling whose files are its own doesn't stop it
    brief("T5", "src/rail.ts");
    expect(start("feature/t5-x", T5, "feature/t3-rail")).toEqual({ code: 0, err: "" });
  });

  it("a running card that is done can be stacked on now", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    brief("T5", "src/rail.ts");
    write(data("inbox/eng1.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "done", text: "T3: the rail", branch: "feature/t3-rail" }) + "\n");
    expect(start("feature/t5-x", T5).err).toContain("Nothing started: stack it with --base feature/t3-rail, or run this again once T3 lands");
  });

  it("two running cards on unrelated branches: no one base holds both, so it waits for them to land", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    running("T4", "feature/t4-list", ["src/list.ts"]);
    brief("T5", "src/rail.ts, src/list.ts");
    expect(start("feature/t5-x", T5).err).toMatch(/Nothing started: run this again once T3 and T4 land\n$/);
  });

  it("a branch already running its card opens again, and a card stacked on it doesn't stop it", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    git("branch", "feature/t5-x");
    running("T6", "feature/t6-on-five", ["src/six.ts"], "feature/t5-x");
    brief("T5", "src/six.ts");
    git("commit", "-q", "--allow-empty", "-m", "main moves");
    expect(start("feature/t5-x", T5).err).toContain("T6 (feature/t6-on-five)"); // t5's branch has nothing main hasn't: no live base
    git("checkout", "-q", "feature/t5-x"); git("commit", "-q", "--allow-empty", "-m", "T5 step 1"); git("checkout", "-q", "main");
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
    brief("T5", "src/rail.ts");
    expect(start("feature/t5-x", T5).code).toBe(1);
    fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ kind: "launched", at: new Date().toISOString(), branch: "feature/t5-x", codes: ["T5"] }) + "\n");
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
  });

  it("an S card's paragraph counts by its own Touches, filed or not", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    write(data("taken.json"), [...read(data("taken.json")).slice(1), card("T5", { tier: "S" })]);
    expect(start("fix/t5-x", ["T5: the rim is white. Done = it is. Touches: src/rail.ts"]).err).toContain("T3 (feature/t3-rail) on src/rail.ts");
    expect(start("fix/t5-x", ["T5: the rim is white. Done = it is. Touches: src/rim.ts"])).toEqual({ code: 0, err: "" });
  });

  it("a batch: a card already on the branch doesn't let a new one past, and one on another branch only skips its own", () => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    running("T5", "fix/small", ["src/five.ts"]);
    const batch = (six: string) => ["T5: a. Done = b. Touches: src/five.ts, src/rail.ts", `T6: a. Done = b. Touches: ${six}`];
    write(data("taken.json"), [card("T5", { tier: "S" }), card("T6", { tier: "S" }), ...read(data("taken.json")).filter((t: { id: string }) => t.id === "T3")]);
    // T5 runs on fix/small already, so only T6 is checked, and named
    expect(start("fix/small", batch("src/rail.ts")).err).toContain("T6's Touches overlap running work: T3 (feature/t3-rail) on src/rail.ts.");
    expect(start("fix/small", batch("src/six.ts"))).toEqual({ code: 0, err: "" });
    // on a new branch: T5's own old branch doesn't stop T5, but does stop T6
    write(data("taken.json"), read(data("taken.json")).filter((t: { id: string }) => t.id !== "T3"));
    expect(start("fix/again", batch("src/six.ts"))).toEqual({ code: 0, err: "" });
    expect(start("fix/again", batch("src/five.ts")).err).toContain("T6's Touches overlap running work: T5 (fix/small) on src/five.ts.");
  });

  it("one brief naming two cards: checked beside the branch only one of them runs on", () => {
    running("T5", "feature/t5-old", ["src/five.ts"]);
    write(data("taken.json"), [card("T5", { tier: "S" }), card("T6", { tier: "S" })]);
    write(data("tasks/T5-T6-fixes.md"), "# T5, T6: fixes\n\nDone = both. Touches: src/five.ts\n");
    expect(start("fix/t5-t6", ["tasks/T5-T6-fixes.md"]).err).toContain("T5+T6's Touches overlap running work: T5 (feature/t5-old) on src/five.ts.");
  });

  it("a launch's stamp keeps the Touches of a brief kept outside tasks/, and later starts read them; an unstamped launch counts by its brief in tasks/", () => {
    running("T6", "fix/t6-rim", []); // its launched event has no touches, as before T962
    write(data("taken.json"), [card("T5", { tier: "V" }), card("T6", { tier: "S" })]);
    brief("T5", "src/rail.ts");
    write(`${repo}/notes/T6-rim.md`, "# T6: the rim\n\nWhite. Done = it is. Touches: src/rail.ts, src/rim.ts\n");
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
    brief("T6", "src/rail.ts");
    expect(start("feature/t5-x", T5).err).toContain("T6 (fix/t6-rim) on src/rail.ts");
    fs.rmSync(data("tasks/T6-x.md"));
    const stamp = (tasks: string[]) => spawnSync("node", [CORE + "/stamps.mjs", "launch", JSON.stringify({ tasks, branch: "fix/t6-rim", member: "eng1", agent: "claude", tier: "S" })], { env: env(PM), cwd: repo, encoding: "utf8" });
    const last = () => JSON.parse(fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").at(-1) ?? "");
    stamp(["notes/T6-rim.md"]);
    expect(last()).toMatchObject({ kind: "launched", codes: ["T6"], touches: ["src/rail.ts", "src/rim.ts"] });
    expect(start("feature/t5-x", T5).err).toContain("T6 (fix/t6-rim) on src/rail.ts");
    // a resume whose brief is gone names no files: the launch before it still stands
    stamp(["notes/gone.md"]);
    expect(last()).not.toHaveProperty("touches");
    expect(start("feature/t5-x", T5).err).toContain("T6 (fix/t6-rim) on src/rail.ts");
  });

  it.each([["diff"], ["for-each-ref"]])("git %s failing refuses the start: it can't say nothing overlaps", (cmd) => {
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    brief("T5", "src/mine.ts");
    const real = spawnSync("bash", ["-c", "type -P git"], { encoding: "utf8" }).stdout.trim();
    write(`${dir}/fake/git`, `#!/bin/sh\n[ "$3" = ${cmd} ] && { echo "fatal: broken" >&2; exit 128; }\nexec ${real} "$@"\n`);
    fs.chmodSync(`${dir}/fake/git`, 0o755);
    expect(start("feature/t5-x", T5, "", { PATH: `${dir}/fake:${process.env.PATH}` })).toEqual({ code: 1, err: expect.stringContaining(`git ${cmd} failed (fatal: broken), so what is running beside the card can't be checked: nothing started`) });
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
  });

  it("a taken.json that can't be read refuses the start; none at all is nothing running", () => {
    brief("T5", "src/rail.ts");
    for (const [bad, why] of [["[{", "isn't JSON"], ["{}", "isn't a list"]]) {
      fs.writeFileSync(data("taken.json"), bad);
      expect(start("feature/t5-x", T5)).toEqual({ code: 1, err: expect.stringContaining(`taken.json ${why}, so what is running beside the card can't be checked: nothing started. Repair it`) });
    }
    fs.rmSync(data("taken.json"));
    expect(start("feature/t5-x", T5)).toEqual({ code: 0, err: "" });
  });

  it("ringmaster team itself: refused before a worktree is made, and started with --base on that card's branch", () => {
    write(`${dir}/machine.json`, { terminal: "/bin/true" });
    running("T3", "feature/t3-rail", ["src/rail.ts"]);
    brief("T5", "src/rail.ts");
    const team = (...a: string[]) => spawnSync("bash", [CORE + "/team.sh", "eng9", "feature/t5-x", T5[0], ...a], { env: teamEnv(), cwd: repo, encoding: "utf8" });
    const no = team();
    expect([no.status, no.stderr]).toEqual([1, expect.stringContaining("T5's Touches overlap running work: T3 (feature/t3-rail) on src/rail.ts")]);
    expect([git("branch", "--list", "feature/t5-x"), fs.existsSync(`${repo}-team/eng9`)]).toEqual(["", false]);
    const yes = team("--base", "feature/t3-rail");
    expect(yes.status, yes.stderr).toBe(0);
    expect(yes.stderr).toContain("feature/t5-x stacked on feature/t3-rail");
  });
});
