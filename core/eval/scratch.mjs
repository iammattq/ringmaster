// The eval's scratch project (T183): one frozen card's team, apart from the designer's. Under <root>:
//   proj/          the project: a repo holding only the card's base and its history (fetched by hash, so the fix that
//                  came after is nowhere in it), its own config (name rmeval-…, pool 1, data folder private/, team
//                  ../team) committed on main; its only remote is origin.git beside it
//   origin.git     a bare repo: `ringmaster commit` and merges push here, never to the designer's repo
//   team/          the member's worktree (the config's teamDir)
//   state/         RINGMASTER_STATE
//   harness/       RINGMASTER_HARNESS: current -> releases/<ref>, the harness under test (git archive of the source)
//   machine.json   RINGMASTER_CONFIG: the machine's config with this project as its only project, team windows opened
//                  by term.sh in the run's own tmux server, no workspace. The PC (pc, pcInfo, pcLockDir) is kept (T244,
//                  D-T183pc): when it answers the stand-in team takes screenshots and runs full suites there with
//                  `ringmaster heavy … --on pc`, as a real team does. When it's off, state/pc-down.json is seeded as
//                  heavy's own probe would leave it, so the team sees the real "PC down" state (the check-in says so,
//                  the tool guard allows the work on the laptop, heavy runs it there) and does the same work on the
//                  laptop, as members may while the PC is down (D262).
// Heavy jobs take the machine's real slot locks (HEAVY_LOCK_DIR kept, the PC's pcLockDir kept), so a replay never runs
// past the PC's or the laptop's slots beside real members' jobs; heavy's times go to state/heavy-times.jsonl, which
// the runner reads for where the jobs ran.
// The designer's board, watchdog and timer read the real machine config, so they never see this project; the bell lines
// go to proj/private/bell.jsonl because machine.json registers it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localIso } from "../queue-lib.mjs";

export const EVAL_ROOT = () => process.env.RINGMASTER_EVAL_ROOT || os.homedir() + "/.local/share/ringmaster-eval";
/** The harness parts a scratch harness is made of (what the PM, its doorbell and the members run). */
export const PARTS = ["core", "bin", "playbook", "doorbell", "mailbox"];
export const INSTALL = "pnpm install --frozen-lockfile --prefer-offline --silent && cd board && pnpm install --frozen-lockfile --prefer-offline --silent";

const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2) + "\n"); };

/** The paths of a scratch project at `root`. */
export function scratchPaths(root) {
  return {
    root, proj: `${root}/proj`, team: `${root}/team`, state: `${root}/state`, harness: `${root}/harness`,
    machine: `${root}/machine.json`, origin: `${root}/origin.git`, term: `${root}/term.sh`, stubLog: `${root}/stub.jsonl`, data: `${root}/proj/private`,
    sock: `rmeval-${path.basename(root)}`,
  };
}

/** The environment every process of the scratch team runs with (the runner's, the PM's, the members', the stub's): none
 *  of the designer's RINGMASTER_/CLAUDE/HEAVY_ settings but HEAVY_LOCK_DIR, the machine's slot locks. */
export function scratchEnv(root, base = process.env) {
  const s = scratchPaths(root), e = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("CLAUDE") && (!k.startsWith("HEAVY_") || k === "HEAVY_LOCK_DIR")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: s.proj, RINGMASTER_CONFIG: s.machine, RINGMASTER_STATE: s.state, RINGMASTER_HARNESS: s.harness, RINGMASTER_NO_SYNC: "1", PATH: `${s.harness}/current/bin:${e.PATH ?? ""}` };
}

/** The opener team.sh runs for a window (the machine config's `terminal`): a window in the run's tmux server. */
export const termScript = (sock) => `#!/usr/bin/env bash
# The eval's team windows (T183): ringmaster team runs this as the machine's terminal; each window is a tmux window.
exec tmux -L ${sock} new-window -d -c "$PWD" -- "$@"
`;

/**
 * Makes the scratch project for `card` (eval/cards/<id>/card.json) at `root`, from `source` (the repo holding the
 * card's base) with the harness at `ref` of `harnessSource`. `realMachine`: the machine's config to copy. `pcOn`: the PC
 * answers (and is provisioned); else the scratch state starts with the PC down (pc-down.json). Either way the machine's
 * pc, pcInfo and pcLockDir are kept. `realData`: the designer's data folder, for the card's images. `install`: false skips the dependency install (tests).
 */
export function setup({ root, card, name, source, harnessSource = source, ref = "HEAD", realMachine = {}, pcOn = false, realData = null, install = true }) {
  const s = scratchPaths(root);
  if (fs.existsSync(root)) throw new Error(`eval: ${root} exists already`);
  fs.mkdirSync(s.proj, { recursive: true });
  // the project: the base and its history only
  git(s.proj, "init", "-q", "-b", "main");
  git(s.proj, "fetch", "-q", "--no-tags", source, `${card.base}:refs/heads/eval-base`);
  git(s.proj, "checkout", "-q", "-B", "main", "eval-base");
  git(s.proj, "branch", "-q", "-D", "eval-base");
  git(s.proj, "config", "user.name", git(source, "config", "user.name"));
  git(s.proj, "config", "user.email", git(source, "config", "user.email"));
  writeJson(`${s.proj}/.ringmaster/config.json`, { name, dataDir: "private", pool: 1, teamDir: "../team", install: INSTALL });
  git(s.proj, "add", ".ringmaster/config.json");
  git(s.proj, "commit", "-q", "-m", `eval: the scratch project for ${card.id}`);
  // its own origin, a bare repo beside it: `ringmaster commit` pushes there, never to the designer's
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", s.origin]);
  git(s.proj, "remote", "add", "origin", s.origin);
  git(s.proj, "push", "-q", "origin", "main");
  // the harness under test
  const commit = git(harnessSource, "rev-parse", "--short=10", ref);
  const rel = `${s.harness}/releases/${commit}`;
  fs.mkdirSync(rel, { recursive: true });
  const parts = PARTS.filter(p => { try { git(harnessSource, "cat-file", "-e", `${ref}:${p}`); return true; } catch { return false; } });
  const tar = execFileSync("git", ["-C", harnessSource, "archive", ref, ...parts], { maxBuffer: 1 << 30 });
  execFileSync("tar", ["-x", "-C", rel], { input: tar });
  fs.symlinkSync(`releases/${commit}`, `${s.harness}/current`);
  // the machine
  const { projects: _p, workspace: _w, pc, pcInfo, pcLockDir, remoteHost: _rh, ...keep } = realMachine;
  const pcKept = pc ? { pc, ...(pcInfo ? { pcInfo } : {}), ...(pcLockDir ? { pcLockDir } : {}) } : {};
  // members in windows (T289): term.sh puts them in the run's own tmux server, which the clean-up ends; previews (a
  // study's page, a look's preview) in the run's own folder, never the designer's (T461)
  // `scratch`: what sets up the whole machine refuses to run here (ringmaster phone, T956)
  writeJson(s.machine, { ...keep, ...pcKept, scratch: true, source: harnessSource, terminal: s.term, memberWindows: "windows", projects: [s.proj], previewsDir: `${root}/previews` });
  fs.writeFileSync(s.term, termScript(s.sock), { mode: 0o755 });
  fs.mkdirSync(s.state, { recursive: true });
  // the PC off: down from the start, as heavy's first miss records it (heavy.mjs notePc); its next answer clears it
  if (pc && !pcOn) writeJson(`${s.state}/pc-down.json`, { since: localIso() });
  const env = scratchEnv(root);
  // the data folder is the project's private/: a repo of its own, never the project's (as the designer's is ignored)
  fs.appendFileSync(`${s.proj}/.git/info/exclude`, "/private/\n");
  execFileSync("node", [`${rel}/core/init.mjs`], { cwd: s.proj, env, stdio: ["ignore", "pipe", "pipe"] });
  // the designer's images for the card, where its text names them
  for (const im of card.images ?? []) if (realData && fs.existsSync(`${realData}/${im}`)) {
    fs.mkdirSync(path.dirname(`${s.data}/${im}`), { recursive: true });
    fs.copyFileSync(`${realData}/${im}`, `${s.data}/${im}`);
  }
  // the data folder is a repo of its own, as the designer's private notes are
  git(s.data, "init", "-q", "-b", "main");
  git(s.data, "add", "-A");
  git(s.data, "-c", `user.name=${git(source, "config", "user.name")}`, "-c", `user.email=${git(source, "config", "user.email")}`, "commit", "-q", "-m", "eval: the data folder");
  if (install) execFileSync("sh", ["-c", INSTALL], { cwd: s.proj, env, stdio: "ignore" });
  return { ...s, harnessCommit: commit, pc: pc && pcOn ? "on" : "off" };
}

/** Puts the card's idea on the scratch board as the designer did: a to-do with the card's number, then queued (the
 *  board's own action, in a process with the scratch environment, so its bell line rings the scratch PM). `pin`
 *  { model, effort } (T470) goes on the card as the designer's pick on New task does: `next take` carries it to
 *  taken.json and `ringmaster team` opens the member with it. */
export function queueIdea(root, card, at = new Date().toISOString(), pin = {}) {
  const s = scratchPaths(root);
  const todo = `${s.data}/todo.json`;
  let list = [];
  try { list = JSON.parse(fs.readFileSync(todo, "utf8")); } catch {}
  writeJson(todo, [...list, { at, text: card.idea, id: card.id, ...(card.images?.length ? { images: card.images } : {}), ...(pin.model ? { model: pin.model } : {}), ...(pin.effort ? { effort: pin.effort } : {}) }]);
  const js = 'const { apply } = await import(process.argv[1]); const why = apply(process.argv[2], { kind: "queue", id: process.argv[3] }); if (why) { console.error(why); process.exit(1); }';
  execFileSync("node", ["--input-type=module", "-e", js, `${s.harness}/current/core/board/actions.mjs`, s.proj, card.id], { env: scratchEnv(root), stdio: ["ignore", "pipe", "pipe"] });
}

/** Where the scratch team's heavy jobs ran, from heavy's times (state/heavy-times.jsonl): { pc, laptop } counts. */
export function heavyJobs(root) {
  const out = { pc: 0, laptop: 0 };
  let lines = [];
  try { lines = fs.readFileSync(`${scratchPaths(root).state}/heavy-times.jsonl`, "utf8").split("\n").filter(Boolean); } catch {}
  for (const l of lines) { try { const m = JSON.parse(l).machine; if (m in out) out[m]++; } catch {} }
  return out;
}

/** Ends the scratch team (its tmux server: the PM, the slot, the member) and removes its folders, worktrees first. */
export function teardown(root, { keep = false } = {}) {
  const s = scratchPaths(root);
  try { execFileSync("tmux", ["-L", s.sock, "kill-server"], { stdio: "ignore" }); } catch {}
  if (keep) return;
  try { for (const l of git(s.proj, "worktree", "list", "--porcelain").split("\n")) if (l.startsWith("worktree ") && l.slice(9) !== s.proj) git(s.proj, "worktree", "remove", "--force", l.slice(9)); } catch {}
  fs.rmSync(root, { recursive: true, force: true });
}
