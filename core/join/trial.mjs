// `node core/join/trial.mjs <computer id> [--new]`: tries out a computer that was added (T988). The board starts it after an
// approval and at "Check again", as a program of its own: it waits on SSH for minutes.
//   First the check every job gets. Then one tiny job of each kind, the way a real one goes there: the files up, the job as a
// project's login, its files back. A kind that doesn't work there gets no jobs until a later trial finds it does. What it
// found is kept for Settings, and how many run at once starts from the computer's threads and memory.
//   Nothing the computer says is shown: every reason here is one of ours.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { endToken } from "../heavy.mjs";
import { pressKeys } from "../press-sign.mjs";
import { isMain } from "../queue-lib.mjs";
import { approved } from "./approved.mjs";
import { computersDir } from "./ask.mjs";
import { loginFor } from "./computer.mjs";
import { NOT_STARTED, backLines, check, intoLines, jobScript, keepCheck, saveTrial, sshArgs, takeBack } from "./jobs.mjs";

const q = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
const WAIT_MS = Number(process.env.TRIAL_WAIT_MS || 120_000), PAUSE_MS = Math.min(5000, WAIT_MS / 10), JOB_S = 60;
const SLOT = "trial-0";

const FILES = {
  "trial.test.mjs": 'import { test } from "node:test";\nimport assert from "node:assert";\ntest("a test runs here", () => assert.equal(1 + 1, 2));\n',
  "build.mjs": 'import fs from "node:fs";\nfs.writeFileSync(process.env.HEAVY_OUT + "/built.txt", "built " + 6 * 7);\n',
  // what draws it is in the page's text, so one page proves both the picture and the graphics card
  "page.html": '<!doctype html><title>Trial</title><body style="background:#246"><p id="by"></p><script>const g = document.createElement("canvas").getContext("webgl"), i = g && g.getExtension("WEBGL_debug_renderer_info"); by.textContent = "drawn by [" + (g ? g.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : g.RENDERER) : "nothing") + "]";</script>\n',
  "capture.sh": `for b in chromium chromium-browser google-chrome-stable google-chrome; do command -v "$b" >/dev/null && break; b=; done
[ -n "$b" ] || exit 9
go() { "$b" --headless=new --no-first-run --ignore-gpu-blocklist --enable-gpu --use-angle=gl --user-data-dir="$TMPDIR/chrome" --window-size=400,300 "$@" "file://$PWD/page.html"; }
go --dump-dom > "$HEAVY_OUT/page.txt" 2>/dev/null && go --screenshot="$HEAVY_OUT/shot.png" >/dev/null 2>&1
`,
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const read = (f) => { try { return fs.readFileSync(f); } catch { return Buffer.alloc(0); } };
/** Each kind's tiny job: the command, and why it doesn't work there, or "", from its exit code and what came back. */
const JOBS = {
  suite: { cmd: ["node", "--test", "trial.test.mjs"], why: (code) => (code ? "a small test didn’t pass there" : "") },
  build: { cmd: ["node", "build.mjs"], why: (code, dir) => (code || String(read(dir + "/built.txt")) !== "built 42" ? "a small build’s file didn’t come back" : "") },
  capture: { cmd: ["bash", "capture.sh"], why: (code, dir) => {
    if (code === 9) return "Chrome or Chromium isn’t installed there for every user";
    const by = /drawn by \[([^\]]*)\]/.exec(String(read(dir + "/page.txt")))?.[1];
    if (code || !read(dir + "/shot.png").subarray(0, 8).equals(PNG) || !by) return "Chrome couldn’t take a picture there";
    return by === "nothing" || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(by) ? "Chrome doesn’t draw with a graphics card there" : "";
  } },
};
/** What a project's install needs, from its lock files: heavy's own INSTALL looks in the same places. */
function installs(root) {
  const in_ = (d) => ["pnpm-lock.yaml", "package-lock.json"].filter((f) => fs.existsSync(path.join(root, d, f)));
  let dirs = []; try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name); } catch {}
  return ["", ...dirs].flatMap(in_).map((f) => (f === "pnpm-lock.yaml" ? "pnpm" : "npm"));
}

/** ssh there: { code, out }, killed after `secs`. `input` ends its stdin; without one it stays open, as a job's must. */
function reach(to, script, { secs = 30, input, onOut } = {}) {
  return new Promise((done) => {
    const c = spawn(process.env.HEAVY_SSH || "ssh", [...to, "bash -c " + q(script)], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "", code = null, back = null;
    const t = setTimeout(() => c.kill("SIGKILL"), secs * 1000);
    c.stdin.on("error", () => {});
    if (input) c.stdin.end(input);
    if (onOut) back = onOut(c.stdout).catch(() => { c.kill("SIGKILL"); return null; });
    else c.stdout.on("data", (d) => { if ((out += d).length > 64 << 10) c.kill("SIGKILL"); });
    c.on("error", () => {});
    c.on("close", async (n) => { clearTimeout(t); code = n; done({ code, out, back: await back }); });
  });
}

/** Tries `computer`, one that is approved: true once its findings are kept, false when its check failed. */
export async function tryOut(computer, { dir = computersDir(), fresh = false } = {}) {
  const login = loginFor(computer.projects[0]), until = Date.now() + WAIT_MS;
  let got = check(computer, login, { dir });
  // just approved: it is still making the logins and starting its server
  while (fresh && got.state !== "ok" && Date.now() < until) {
    await new Promise((r) => setTimeout(r, PAUSE_MS));
    got = check(computer, login, { dir });
  }
  if (got.state !== "ok") return false;
  const to = sshArgs(computer, login, dir), lost = () => { keepCheck(computer.id, { state: "failed", why: "it stopped answering while it was tried out" }, { dir }); return false; };
  const facts = await reach(to, `echo "threads $(nproc)"; echo "memory $(( ($(getconf _PHYS_PAGES) * $(getconf PAGE_SIZE) + (1 << 29)) >> 30 ))"; for t in node git npm pnpm; do ! command -v $t >/dev/null || echo "has $t"; done`);
  const number = (k) => Number(new RegExp(`^${k} (\\d{1,5})$`, "m").exec(facts.out)?.[1] ?? 0), has = (t) => facts.out.split("\n").includes(`has ${t}`);
  const threads = number("threads"), memory = number("memory");
  if (facts.code !== 0 || !threads || !memory) return lost();
  // every project needs its tools there, installed for every user: a project's login finds nothing in a person's home
  const missing = [...new Set(["node", "git", ...computer.projects.flatMap((p) => installs(p.root))])].filter((t) => !has(t)).map((t) => ({ node: "Node", git: "Git" })[t] ?? t);
  const kinds = {}, local = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-trial-"));
  try {
    fs.mkdirSync(local + "/tree");
    for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(`${local}/tree/${name}`, text);
    const tar = spawnSync("tar", ["-cf", "-", "-C", local + "/tree", "."], { maxBuffer: 1 << 20 }).stdout;
    for (const [kind, job] of Object.entries(JOBS)) {
      if (missing.length) { kinds[kind] = { ok: false, why: `${missing.join(" and ")} ${missing.length > 1 ? "aren’t" : "isn’t"} installed there for every user` }; continue; }
      const token = endToken(), into = `${local}/${kind}`;
      fs.mkdirSync(into);
      const up = await reach(to, intoLines(token), { input: tar });
      if (up.code !== 0) return lost();
      const ran = await reach(to, jobScript({ slot: SLOT, cmd: job.cmd, out: "out", limit: JOB_S, token, install: "true" }), { secs: JOB_S + 30 });
      if (ran.code === 255) return lost();
      await reach(to, backLines(SLOT, "out"), { onOut: (s) => takeBack(s, into, { bytes: 8 << 20, files: 10 }) });
      const why = NOT_STARTED[ran.code] ?? job.why(ran.code ?? 1, into); // no code: it was stopped here
      kinds[kind] = why ? { ok: false, why } : { ok: true };
    }
  } finally { fs.rmSync(local, { recursive: true, force: true }); }
  saveTrial(computer.id, { at: new Date().toISOString(), threads, memory, kinds }, dir);
  return true;
}

if (isMain(import.meta.url)) {
  const [id, how] = process.argv.slice(2), computer = approved(pressKeys()).find((c) => c.ok && c.id === id);
  if (!computer) { console.error("trial: no approved computer has that id"); process.exit(1); }
  await tryOut(computer, { fresh: how === "--new" });
}
