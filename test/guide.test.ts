// T416: on-demand PM playbook guides (`ringmaster guide <topic>`), trigger hints in next/checkin/pm-interactive,
// and pm-settings allow entry.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatBellLine } from "../core/pm-interactive.mjs";

const ROOT = path.resolve(__dirname, "..");
const BIN = path.join(ROOT, "bin", "ringmaster");
const CORE = path.join(ROOT, "core");
const TOPICS = ["board", "looks", "team", "review", "release", "recovery"] as const;

let dir: string, repo: string, state: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  }
  return {
    ...e,
    RINGMASTER_TMP: dir + "/tmp",
    RINGMASTER_TMP_USAGE: "0,100",
    RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions",
    RINGMASTER_CLAUDE_PROJECTS: dir + "/cp",
    SESSIONS_PROBE: dir + "/probe.json",
    SESSIONS_SYSTEMCTL: "false",
    RINGMASTER_PROJECT: repo,
    RINGMASTER_STATE: state,
    RINGMASTER_HARNESS: dir + "/h",
    RINGMASTER_CONFIG: dir + "/machine.json",
    ...extra,
  };
}

const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t416-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(state, { recursive: true });
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});

afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster guide CLI (T416)", () => {
  it("prints each valid topic file verbatim even from outside the Ringmaster checkout", () => {
    for (const topic of TOPICS) {
      const r = spawnSync(BIN, ["guide", topic], { cwd: repo, encoding: "utf8", env: env() });
      expect(r.status).toBe(0);
      const expected = fs.readFileSync(path.join(ROOT, "playbook", "pm", `${topic}.md`), "utf8");
      expect(r.stdout).toBe(expected);
      expect(r.stderr).toBe("");
    }
  });

  it("prints usage for no args, -h, and --help", () => {
    const usage = "Usage: ringmaster guide <board|looks|team|review|release|recovery>\n";
    for (const args of [["guide"], ["guide", "-h"], ["guide", "--help"]]) {
      const r = spawnSync(BIN, args, { cwd: repo, encoding: "utf8", env: env() });
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(usage);
    }
  });

  it("refuses unknown topics and extra arguments with exit 2", () => {
    const unknown = spawnSync(BIN, ["guide", "unknown"], { cwd: repo, encoding: "utf8", env: env() });
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("unknown guide topic unknown");

    const extra = spawnSync(BIN, ["guide", "board", "looks"], { cwd: repo, encoding: "utf8", env: env() });
    expect(extra.status).toBe(2);
    expect(extra.stderr).toContain("guide takes one topic");
  });

  it("allows ringmaster guide in pm-settings.json without prompting", () => {
    // reads: core/settings
    const settings = JSON.parse(fs.readFileSync(path.join(CORE, "settings", "pm-settings.json"), "utf8"));
    expect(settings.permissions.allow).toContain("Bash(ringmaster guide *)");
  });
});

describe("guide trigger hints (T416)", () => {
  it("next.mjs prints the looks guide hint on stderr only for tier V under RINGMASTER_PM=1", () => {
    write(data("categories.json"), { categories: [{ name: "feature", meaning: "new" }] });
    write(data("next.json"), [
      { id: "T1", text: "Visual tweak", category: "feature" },
      { id: "T2", text: "Logic fix", category: "feature" },
      { id: "T3", text: "Another visual", category: "feature" },
    ]);
    for (const id of ["T1", "T2", "T3"]) write(data(`tasks/${id}-x.md`), `# ${id}: x\n`);

    const vPm = spawnSync("node", [path.join(CORE, "next.mjs"), "take", "T1", "--tier", "V"], {
      cwd: repo, encoding: "utf8", env: env({ RINGMASTER_PM: "1" }),
    });
    expect(vPm.status).toBe(0);
    expect(vPm.stdout.trim()).toBe("Visual tweak");
    expect(vPm.stderr).toContain("For the visual brief and final preview: ringmaster guide looks");

    const lPm = spawnSync("node", [path.join(CORE, "next.mjs"), "take", "T2", "--tier", "L"], {
      cwd: repo, encoding: "utf8", env: env({ RINGMASTER_PM: "1" }),
    });
    expect(lPm.status).toBe(0);
    expect(lPm.stderr).not.toContain("ringmaster guide looks");

    const vNonPm = spawnSync("node", [path.join(CORE, "next.mjs"), "take", "T3", "--tier", "V"], {
      cwd: repo, encoding: "utf8", env: env(),
    });
    expect(vNonPm.status).toBe(0);
    expect(vNonPm.stderr).not.toContain("ringmaster guide looks");
  });

  it("pm-interactive.mjs includes the release guide hint on release-prep, release-go, and deploy-go", () => {
    expect(formatBellLine({ kind: "release-prep", version: "v0.4.0" })).toContain("See ringmaster guide release.");
    expect(formatBellLine({ kind: "release-go", version: "v0.4.0", command: "git tag -a v0.4.0 main -m v0.4.0" })).toContain("See ringmaster guide release.");
    expect(formatBellLine({ kind: "deploy-go", version: "v0.4.0", command: "ringmaster release deploy v0.4.0" })).toContain("See ringmaster guide release.");
  });

  it("checkin.mjs appends the recovery guide hint only on --ring, and none for a rebase", () => {
    const runCheckin = (args: string[] = []) =>
      spawnSync("node", [path.join(CORE, "checkin.mjs"), ...args], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();

    // initial snapshot
    runCheckin();

    // a rebased line asks for nothing
    const inboxDir = data("inbox");
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.appendFileSync(path.join(inboxDir, "eng2.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "rebased", text: "T1 rebased onto main" }) + "\n");
    const ringOut = runCheckin(["--ring"]).split("\n");
    expect(ringOut).toContain("new: eng2 rebased T1");
    expect(ringOut).not.toContain("ringmaster guide review");

    // PC down alarm triggers recovery hint on --ring, not on plain checkin
    write(data("watch.json"), { runs: [{ id: "W-pc", title: "PC down: unreachable" }] });
    const plainOut = runCheckin().split("\n");
    expect(plainOut).not.toContain("ringmaster guide recovery");

    write(data("watch.json"), { runs: [{ id: "W-lap", title: "Laptop pinned (load 9.0)" }] });
    const ringRecovery = runCheckin(["--ring"]).split("\n");
    expect(ringRecovery).toContain("ringmaster guide recovery");
  });
});
