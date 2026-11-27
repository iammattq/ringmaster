// T239 (PM review v0.16.0): finding 2, `ringmaster ask` refuses a run item without `checked` (what is already installed
// or set up, and how the step was checked), shown to the designer on the end of its what; finding 6, a merge decide
// whose words claim reviews passed is read against the send-backs logged for its branch.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: string | object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const queue = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8"));
const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify(item)], { env: env(), encoding: "utf8", cwd: repo });
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t239b-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-q", "-b", "main");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(repo + "/README", "x");
  git("add", "-A"); git("commit", "-qm", "init");
  git("branch", "feature/t235-agy");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a run item needs checked (finding 2)", () => {
  const R = { kind: "run", id: "R-gemini-login", title: "Sign in to Gemini", what: "Run gemini and sign in.", commands: ["gemini"] };
  it("is refused without it, or with an empty one", () => {
    for (const checked of [undefined, " "]) {
      const r = ask({ ...R, checked });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('R-gemini-login not added: a run item needs "checked"');
      expect(queue().run).toEqual([]);
    }
  });
  it("with it, the designer reads it on the end of the item's what", () => {
    const r = ask({ ...R, checked: "gemini 0.9 is installed (which gemini); eng1 ran gemini --version  and its sign-in page opened" });
    expect(r.status, r.stderr).toBe(0);
    const [item] = queue().run;
    expect(item.what).toBe("Run gemini and sign in. Checked: gemini 0.9 is installed (which gemini); eng1 ran gemini --version and its sign-in page opened");
    expect(item.checked).toBe("gemini 0.9 is installed (which gemini); eng1 ran gemini --version and its sign-in page opened");
  });
});

describe("a merge decide's review claim (finding 6)", () => {
  const M = (rec: string) => ({ id: "D-T235m", title: "Merge: agy members fail closed (T235)", q: "Merge it?", rec, options: ["Merge", "One more round"], branch: "feature/t235-agy", kind: "fix", area: "harness", newBecause: "merge" });
  const back = (branch: string, at: string) => fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at, kind: "back", code: "T235", member: "eng1", branch }) + "\n");
  it("warns when the words claim two passes but a send-back is logged for the branch", () => {
    fs.mkdirSync(data("metrics"), { recursive: true });
    back("feature/t235-agy", "2026-11-26T19:02:00.000Z");
    back("feature/other", "2026-11-26T19:03:00.000Z");
    const r = ask(M("Merge: two reviews passed, suite green"));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`Warning: it says "two reviews passed", but 1 send-back is logged for this branch (2026-11-26 19:02): the logged rounds are "2 reviews: back, pass"`);
  });
  it("prints the logged rounds next to a claim the log doesn't contradict", () => {
    const r = ask(M("Merge: the review passed, suite green"));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`Logged for this branch: "1 review: pass"`);
    expect(r.stdout).toContain(`It says "the review passed"`);
    expect(r.stdout).not.toContain("Warning");
  });
  it("says nothing when the words claim no review", () => {
    const r = ask(M("Merge: suite green"));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/Logged for this branch|Warning/);
  });
});
