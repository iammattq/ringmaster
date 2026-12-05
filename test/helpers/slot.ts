// The setup shared by the slot tests (test/slot*.test.ts, T335 split slot.test.ts in three): a scratch folder per test
// (the beforeEach below; `dir`, `repo`, `state`, `slots` and `bin` are live bindings to it), a stub claude on PATH that
// records how it was run and waits for the test to let it exit, and ways to start core/slot.sh loops.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";

export const ROOT = path.resolve(__dirname, "../..");
export const CORE = ROOT + "/core";
export let dir: string, repo: string, state: string, slots: string, bin: string;
export const loops: ChildProcess[] = [];

export function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, PATH: `${bin}:${process.env.PATH}`, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", SESSIONS_SEES: "1", ...extra };
}
export const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
export const json = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
export const slots_ = (...a: string[]) => spawnSync("node", [CORE + "/slots.mjs", ...a], { env: env(), encoding: "utf8" });
export async function until(ok: () => boolean, what: string, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (ok()) return;
  const peek = (f: string) => { try { return fs.readFileSync(f, "utf8"); } catch { return "(none)"; } };
  throw new Error(`timed out waiting for ${what}\nterm.out: ${peek(dir + "/term.out")}\nslots: ${peek(slots + "/eng1.log")} ${fs.existsSync(slots) ? fs.readdirSync(slots).join(" ") : ""}`);
}
/** Starts a slot loop as its window would. */
export function loop(name: string, ...extra: string[]) { return loopFrom(CORE, {}, name, ...extra); }
export function loopFrom(core: string, more: Record<string, string>, name: string, ...extra: string[]) {
  const out = fs.openSync(`${dir}/${name}.out`, "a");
  const p = spawn("bash", [core + "/slot.sh", slots, name, `proj-${name}`, repo, ...extra], { env: env({ SLOT_CHECK_S: "1", CLAUDE_CODE_X: "inherited from the launcher", ...more }), stdio: ["ignore", out, out] });
  loops.push(p);
  return p;
}
export const runs = () => { try { return fs.readFileSync(dir + "/runs", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "slot-test-"));
  repo = dir + "/proj"; state = dir + "/state"; slots = state + "/slots"; bin = dir + "/bin";
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 2 });
  fs.mkdirSync(dir + "/wt/eng1", { recursive: true });
  // the stub claude: records its pid, folder, arguments and environment, then waits until the test lets it go
  put(bin + "/claude", `#!/usr/bin/env bash\nFD9=$([ -e /proc/$$/fd/9 ] && echo open || echo closed) node -e 'const e=process.env;console.log(JSON.stringify({pid:+process.argv[1],cwd:process.cwd(),args:process.argv.slice(2).join(" "),slot:e.RINGMASTER_SLOT||"",claudeEnv:e.CLAUDE_CODE_X||"",fd9:e.FD9}))' $$ "$@" >> ${dir}/runs\nwhile [ ! -f ${dir}/release-$$ ]; do sleep 0.05; done\nexit 7\n`);
  fs.chmodSync(bin + "/claude", 0o755);
});
afterEach(() => {
  for (const p of loops.splice(0)) p.kill("SIGKILL");
  spawnSync("pkill", ["-f", dir + "/bin/claude"]);
  fs.rmSync(dir, { recursive: true, force: true });
});
