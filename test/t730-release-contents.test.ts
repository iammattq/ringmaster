import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { inTagOf, placeByMerge, releaseState } from "../core/release.mjs";
import { gitFor } from "../core/board/completed.mjs";
import { releaseView } from "../board/src/release-lists";
import { countLine } from "../board/src/Release";

const plan = [
  { version: "v0.2.0", status: "ready", items: ["T3"] },
  { version: "v0.3.0", status: "planned", items: ["T2", "T4", "T5"] },
];
const lines = ["Newer (T4)", "Fix: target (T3)", "Early (T2)", "Unplanned (T1)"].map(text => ({ text, release: null }));
const log = lines.map((l, i) => ({ hash: "abcd"[i]!.repeat(40), subject: "Merge " + l.text }));
const tags = [{ tag: "v0.1.0" }];

describe("T730 release contents", () => {
  it("includes later-plan and unplanned work through the target, keeping raw confirmation text", () => {
    const state = releaseState([...lines, { text: "Older (T0)", release: "v0.1.0" }], tags, plan, ".", log);
    expect(state.cut!.command).toContain("tag -a v0.2.0 bbbbbbbbbbbb");
    expect(state.cut!.lines.map(l => l.version)).toEqual(["v0.2.0", "v0.3.0", null]);
    const view = releaseView(state)!;
    expect(view.raw).toEqual(lines.slice(1).map(l => l.text));
    expect(view.groups.flatMap(g => g.lines)).toMatchObject([
      { codes: ["T3"] }, { codes: ["T1"], plannedFor: null }, { codes: ["T2"], plannedFor: "v0.3.0" },
    ]);
    expect(view.groups.map(g => g.label)).toEqual(["Fixes", "Additional features"]);
    expect(view.count).toBe(3);
    expect(countLine(view)).toBe("2 features, 1 fix since v0.1.0");
    expect(state.versions[1]!.pending).toEqual(["T5"]);
  });

  it("a direct T7 follow-up cannot move T7 out of its original tag", () => {
    const history = [
      { hash: "b".repeat(40), subject: "T7: follow-up" },
      { hash: "a".repeat(40), subject: "Merge original (T7)" },
    ];
    const original = (hash: string) => hash === history[1]!.hash;
    const text = "Original (T7)";
    const placed = placeByMerge([{ text, release: null }], history, (h: string) => original(h) ? "v0.1.0" : null);
    expect(placed[0].release).toBe("v0.1.0");
    expect(inTagOf({ version: "v0.1.0", items: [] }, {}, history, original)(text)).toBe(true);
    const state = releaseState([...lines, ...placed], tags, plan, ".", [...log, ...history]);
    expect(state.cut!.lines.map(l => l.text)).not.toContain(text);
  });

  it("recognizes a direct card prefix but ignores a passing mention in a newer subject", () => {
    const direct = [log[0], { hash: "e".repeat(40), subject: "Documentation after T2" },
      log[1], { hash: "f".repeat(40), subject: "T2: early" }];
    expect(releaseState(lines, tags, plan, ".", direct).cut!.lines.map(l => l.text))
      .toEqual(["Fix: target (T3)", "Early (T2)"]);
  });

  it("keeps a clean cut unchanged when the next version lands after it", () => {
    const state = releaseState(lines.slice(0, 2), tags, plan, ".", log);
    expect(state.cut!.lines).toEqual(state.versions[0]!.lines);
    expect(releaseView(state)).toMatchObject({ count: 1, raw: ["Fix: target (T3)"] });
  });

  it("counts and clears a merged card missing from Done but keeps direct work in progress", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "t730-"));
    const data = path.join(repo, ".ringmaster");
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...args]);
    const put = (file: string, value: unknown) => fs.writeFileSync(path.join(data, file), JSON.stringify(value));
    try {
      fs.mkdirSync(data);
      put("config.json", { name: "t730" });
      // Keep the open T1 line above the release marker. Below it, Completed would
      // independently place T1 in this tag by position on the next plan pass.
      const done = [lines[3]!, ...lines.slice(0, 3)];
      put("team-status.json", { people: [], done: done.map(l => l.text) });
      put("decisions.json", { decide: [], look: [], run: [] });
      put("releases.json", [plan[0], { ...plan[1], items: ["T1", ...plan[1]!.items, "T6"] }]);
      git("init", "-q", "-b", "main");
      const commit = (subject: string) => git("commit", "-q", "--allow-empty", "-m", subject);
      commit("Merge old (T8)");
      git("tag", "v0.1.0");
      commit("T1: direct");
      commit("T6: step 1");
      git("checkout", "-q", "-b", "feature/t5");
      commit("T5: implementation");
      git("checkout", "-q", "main");
      git("merge", "-q", "--no-ff", "-m", "Merge missing (T5, D-T5m)", "feature/t5");
      commit("T5: polish");
      commit("Merge early (T2)");
      commit("Merge target (T3)");
      commit("Merge newer (T4)");
      commit("Merge too late (T9)");
      const state = releaseState(lines, tags, plan, repo, gitFor(repo).mainLog());
      const view = releaseView(state)!;
      expect(view.count).toBe(5);
      expect(view.raw).toEqual(["Fix: target (T3)", "Early (T2)", "Unplanned (T1)", "T5: polish", "T6: step 1"]);
      expect(view.groups.flatMap(g => g.lines)).toContainEqual({ text: "Polish", codes: ["T5"], plannedFor: "v0.3.0" });
      expect(state.lines).toHaveLength(lines.length);
      git("tag", "v0.2.0", "HEAD~2");
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("RINGMASTER_")));
      execFileSync(process.execPath, [path.resolve(__dirname, "../core/release.mjs"), "tagged", "v0.2.0"], {
        cwd: repo, env: { ...env, RINGMASTER_PROJECT: repo, RINGMASTER_CONFIG: repo + "/machine.json",
          RINGMASTER_STATE: repo + "/state", RINGMASTER_CLAUDE_PROJECTS: repo + "/claude" },
      });
      expect(JSON.parse(fs.readFileSync(path.join(data, "releases.json"), "utf8"))).toMatchObject([
        { status: "tagged", items: ["T3"] }, { status: "planned", items: ["T1", "T4", "T6"] },
      ]);
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
  });
});
