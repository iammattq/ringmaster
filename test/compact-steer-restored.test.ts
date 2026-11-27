// T245 (item 7, T239's levers 1 and 3): the PM's compaction summary carries the line about Claude Code's restored files
// (no setting skips that restore), and the PM session leaves out the claude.ai connectors (Docs, Drive, Gmail, Calendar).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RESTORED, steer } from "../core/compact-steer.mjs";

const ROOT = path.resolve(__dirname, "..");
const d = {
  name: "proj", queue: null, work: null, registry: [], inbox: {}, next: [], handoff: "",
  headOf: () => "", rel: (p: string) => p, files: { queue: "q", board: "b", next: "n", handoff: "h" },
};

describe("the PM's compaction (T245)", () => {
  it("the summary's instructions keep the restored-files line, word for word", () => {
    const s = steer(d);
    expect(s).toContain(RESTORED);
    expect(RESTORED).toContain("may be stale: don't act on them; read a file again when the work needs it");
  });
  it("pm-settings turns the claude.ai connectors off for the PM's session only", () => {
    const pm = JSON.parse(fs.readFileSync(ROOT + "/core/settings/pm-settings.json", "utf8"));
    expect(pm.disableClaudeAiConnectors).toBe(true);
    const team = JSON.parse(fs.readFileSync(ROOT + "/core/settings/team-settings.json", "utf8"));
    expect(team.disableClaudeAiConnectors).toBeUndefined();
  });
});
