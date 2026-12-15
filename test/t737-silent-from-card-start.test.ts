import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { expect, it } from "vitest";
import { CORE, data, dir, env, read, state, write } from "./helpers/harness";
import { fakeClaude } from "./helpers/fake-claude";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);

it("counts a live member's silence from assignment until the current transcript takes over", () => {
  const tree = dir + "/eng1";
  const date = ago(859).toISOString();
  execFileSync("git", ["init", "-q", "-b", "work", tree]);
  execFileSync("git", ["-C", tree, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"],
    { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  // Stand in for the live process independently of the transcript lookup.
  const worker = spawn(fakeClaude(dir), ["60"], { cwd: tree, stdio: "ignore" });
  try {
    write(state + "/slots/eng1.run.json", { branch: "work", cmd: ["node", CORE + "/codex-member.mjs"] });
    const tick = (minutes: number, park = "") => {
      write(data("team-status.json"), { people: [{ who: "eng1", tree, now: "T737: work", since: ago(minutes).toISOString(), park }] });
      execFileSync("node", [CORE + "/watchdog.mjs"], { env: env() });
      const w = read(data("watch.json"));
      return [w.people.eng1.state, w.runs.find((r: { id: string }) => r.id === "W-eng1")?.title];
    };
    expect(tick(1)).toEqual(["active", undefined]);
    expect(tick(12)).toEqual(["quiet", undefined]);
    expect(tick(16)).toEqual(["silent", "eng1 silent 16 min: check its window"]);
    expect(tick(16, "held")).toEqual(["parked", undefined]);

    const transcript = dir + "/live.jsonl";
    write(transcript, "{}\n");
    fs.utimesSync(transcript, ago(2), ago(2));
    write(state + "/codex/eng1.json", { conversation: "live", transcript });
    write(state + "/sessions.json", { members: [], last: { eng1: { branch: "work", agent: "codex", session: "live" } } });
    expect(tick(30)).toEqual(["active", undefined]);
  } finally {
    worker.kill();
  }
});
