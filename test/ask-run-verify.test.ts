// T434 (another project's T262, fix 5): R-T261-publish's command named another session's /tmp scratchpad, which only the
// laptop can reach, and the designer was remote. `ringmaster ask` refuses a run item whose commands name a session's
// scratch folder unless it says why with `notCheckable`, and takes an optional `verify` (one command line).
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
const ask = (item: object) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify({ kind: "run", ...item })], { env: env(), encoding: "utf8", cwd: repo });
const runs = () => JSON.parse(fs.readFileSync(data("decisions.json"), "utf8")).run ?? [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t434-ask-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["-C", repo, "init", "-q", "-b", "main"]);
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], run: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const R = (extra: Record<string, unknown> = {}) => ({ id: "R-pub", title: "Publish the study", what: "Publish it.", checked: "eng5 built the bundle", ...extra });
const PAD = "/tmp/claude-1000/-home-mq-Projects-demo/0b1c/scratchpad/study-t261";

describe("ask: a run item naming a session's scratch folder (T434)", () => {
  const scratch = [
    `ringmaster previews publish t250-ending-study ${PAD} --card T261`,
    `cd "/tmp/ringmaster/demo/eng5/out" && ls`,
    `cp ~/work/scratchpad/x.png .`,
    `ls /tmp/claude-1000/*/scratchpad/study`,
    `ls /tmp/claude-1000/-home-mq-Projects-demo/*/scratchpad/x`,
  ];
  for (const cmd of scratch) {
    it(`refuses: ${cmd}`, () => {
      const r = ask(R({ commands: ["echo first", cmd] }));
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/^R-pub not added: its commands name \S+, a session's scratch folder/);
      expect(r.stderr).toMatch(/remote/);
      expect(r.stderr).toMatch(/"notCheckable"/);
      expect(runs()).toEqual([]);
    });
  }
  it("takes it with notCheckable, kept on the item", () => {
    const r = ask(R({ commands: [`ringmaster previews publish x ${PAD}`], notCheckable: "the designer is at the laptop" }));
    expect(r.status).toBe(0);
    expect(runs()[0]).toMatchObject({ id: "R-pub", notCheckable: "the designer is at the laptop" });
  });
  it("leaves other /tmp paths and plain commands alone", () => {
    expect(ask(R({ id: "R-a", commands: ["ls /tmp/other", "echo claude-1000 scratchpad"] })).status).toBe(0);
    // a glob names no session's folder: R-macq lists the designer's own Mac's scratch folders
    expect(ask(R({ id: "R-macq", commands: ['echo "$TMPDIR"; ls -d /tmp/claude-* "${TMPDIR}"claude-* 2>/dev/null'] })).status).toBe(0);
    expect(runs().map((x: { id: string }) => x.id)).toEqual(["R-a", "R-macq"]);
  });
  it("an empty notCheckable is refused", () => {
    const r = ask(R({ commands: [`ls ${PAD}`], notCheckable: " " }));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/"notCheckable" is one line/);
  });
});

describe("ask: a run item's verify (T434)", () => {
  it("is kept, trimmed", () => {
    const r = ask(R({ commands: ["ringmaster previews publish x study"], verify: "  test -f study/game.js  " }));
    expect(r.status).toBe(0);
    expect(runs()[0].verify).toBe("test -f study/game.js");
  });
  it("is optional: a run item without one is added as before", () => {
    expect(ask(R({ commands: ["echo hi"] })).status).toBe(0);
    expect(runs()[0]).not.toHaveProperty("verify");
  });
  for (const verify of ["", "   ", "a\nb", 3]) {
    it(`refuses ${JSON.stringify(verify)}`, () => {
      const r = ask(R({ verify }));
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/"verify" is one shell command line/);
      expect(runs()).toEqual([]);
    });
  }
});
