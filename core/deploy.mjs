// Deploy from the tag (T216, D-lgnotes, D-T216how): a release's deploy runs in a temporary worktree checked out
// (detached) at the tag, never in the main checkout, so it ships exactly the tagged commit however far main has moved.
//
//   1. `git worktree add --detach <SCRATCH>/deploy-<tag>-XXXX <tag>`
//   2. copy in: each `deployCopyIn` path (files git doesn't hold, e.g. ".vercel") from the main checkout; a missing one
//      fails the deploy before it runs
//   3. the config's `install` when `deployInstall` is true
//   4. each `deployCopyBack` path's state in the worktree (there or not, and its hash), then the deploy command
//      ({tag}/{version} filled in), from the worktree's root
//   5. stamp success immediately, then wait up to eight minutes for landing rounds before copying back.
//      On timeout still copy, leaving the commit to the PM. Only bring back what the deploy wrote: a `deployCopyBack` path it created or changed is copied into
//      the main checkout; one that was there and it removed is removed there; one it left alone is left alone (main's
//      copy may have moved on since the tag). A copy-back error doesn't undo the deploy: it's said, and the rest go on
//   6. commit changed tracked copies on main and push to the landing remote, if configured
//   7. the worktree is removed, whatever happened
// Every step says what it did on `log` (stderr), so the deploy's output says what was copied. Nothing here throws for
// a deploy that fails: the result is { ok, why }, for the caller to stamp.
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { projectPaths, STATE } from "./paths.mjs";
import { runnerLive, withHeld } from "./suite.mjs";
import { devOf } from "./pr.mjs";
import { bell } from "./board/actions.mjs";

/** A config path list: relative paths inside the repo, normalised. Throws on anything else: an absolute path, a "..",
 *  the repo itself (".", "./"), or anything in .git. */
export function pathList(v, key) {
  if (v == null) return [];
  if (!Array.isArray(v) || v.some(x => typeof x !== "string" || !x.trim())) throw new Error(`"${key}" in .ringmaster/config.json must be a list of paths`);
  return v.map(x => {
    const n = path.normalize(x).replace(/\/+$/, "");
    const segs = n.split("/");
    if (path.isAbsolute(x) || !n || n === "." || segs.includes("..")) throw new Error(`"${key}": ${x} must be a path inside the repo, not the repo itself`);
    if (segs[0] === ".git") throw new Error(`"${key}": ${x} is in .git`);
    return n;
  });
}

/** Whether `p` under `root` stays inside it once symlinks are followed: its nearest existing ancestor's real path. */
export function staysInside(root, p) {
  const top = fs.realpathSync(root);
  let at = path.dirname(path.join(root, p));
  while (!fs.existsSync(at)) at = path.dirname(at);
  const real = fs.realpathSync(at);
  return real === top || real.startsWith(top + path.sep);
}

/** A path's content hash (a file's bytes, a folder's names and contents, a link's target); null when it isn't there. */
export function hashOf(file) {
  let st;
  try { st = fs.lstatSync(file); } catch { return null; }
  const h = createHash("sha256");
  const walk = (f, s) => {
    if (s.isSymbolicLink()) h.update("l" + fs.readlinkSync(f) + "\0");
    else if (s.isDirectory()) { h.update("d\0"); for (const n of fs.readdirSync(f).sort()) { h.update(n + "\0"); walk(path.join(f, n), fs.lstatSync(path.join(f, n))); } }
    else if (s.isFile()) h.update("f").update(fs.readFileSync(f)).update("\0");
    else h.update("o" + s.mode + "\0");
  };
  walk(file, st);
  return h.digest("hex");
}

const sh = (cmd, cwd) => spawnSync("sh", ["-c", cmd], { cwd, stdio: ["ignore", "inherit", "inherit"] });
const exitOf = (r) => (r.status === null ? r.signal ?? r.error?.message : `exit ${r.status}`);
const msg = (e) => String(e?.stderr?.toString?.() || e?.message || e).trim();
/** Copies `from` over `to` without losing `to` on a failure: the copy goes to a temp name beside it, then is renamed into
 *  place; the old one is moved aside first and removed only once the new one is in place (put back if that fails). */
export function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const tag = `.ringmaster-${process.pid}-${Date.now().toString(36)}`, tmp = to + tag + ".new", old = to + tag + ".old";
  try { fs.cpSync(from, tmp, { recursive: true, verbatimSymlinks: true }); }
  catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  let had = false;
  try {
    if (fs.existsSync(to) || isLink(to)) { fs.renameSync(to, old); had = true; }
    fs.renameSync(tmp, to);
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    if (had) fs.renameSync(old, to);
    throw e;
  }
  if (had) fs.rmSync(old, { recursive: true, force: true });
}
const isLink = (f) => { try { return fs.lstatSync(f).isSymbolicLink(); } catch { return false; } };

const MINUTE = 60_000;
const LANDING_WAIT = 8 * MINUTE;
const PUSH_TIMEOUT = MINUTE;

// A runner builds its tested tip before taking merge.lock for _ff. Never wait for
// that runner with the lock held. A busy merge.lock counts against the same limit.
function afterLanding(save, log) {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  const start = Date.now();
  let next = start;
  fs.mkdirSync(STATE, { recursive: true });
  while (Date.now() - start < LANDING_WAIT) {
    if (!runnerLive()) {
      const fd = fs.openSync(path.join(STATE, "merge.lock"), "a");
      try {
        const r = spawnSync("flock", ["-n", "-E", "75", "3"], { stdio: ["ignore", "ignore", "pipe", fd] });
        if (r.status !== 0 && r.status !== 75) throw r.error ?? new Error("could not lock main");
        // kickLanding publishes its runner under held.lock. Keep that lock from
        // the final check through copy, diff and commit so it sees a clean tree.
        if (r.status === 0 && withHeld(() => {
          if (runnerLive()) return false;
          save();
          return true;
        })) return;
      } finally { fs.closeSync(fd); }
    }
    if (Date.now() >= next) {
      log(`ringmaster release deploy: waiting for landing (${Math.floor((Date.now() - start) / MINUTE)} of ${LANDING_WAIT / MINUTE} minutes)`);
      next += MINUTE;
    }
    Atomics.wait(wait, 0, 0, 500);
  }
  const warning = runnerLive() ? " The current landing round will be refused on changed tracked copies until they are committed." : "";
  throw new Error(`timed out waiting for landing after ${LANDING_WAIT / MINUTE} minutes.${warning}`);
}

const quote = s => /^[\w./=-]+$/.test(s) ? s : "'" + s.replaceAll("'", "'\\''") + "'";
function saveCopies(root, tag, out, copyFiles, log) {
  const project = projectPaths(root);
  const git = (...args) => execFileSync("git", ["-C", root, "--literal-pathspecs", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: args[0] === "push" ? PUSH_TIMEOUT : undefined });
  const command = (...args) => ["git", "-C", root, ...args].map(quote).join(" ");
  let copied = false, committed = false, files = [], args, remote, remoteError;
  if (project.config.devRemote?.trim()) {
    try { remote = devOf(project.config, root).remote; }
    catch (e) { remoteError = e; }
  }

  const copiedPaths = () => [...out.copiedBack, ...out.removed];
  function prepare() {
    copied = true;
    copyFiles();
    const paths = copiedPaths();
    if (!paths.length) return;
    files = git("diff", "--no-renames", "--name-only", "-z", "HEAD", "--", ...paths).split("\0").filter(Boolean);
    args = ["--literal-pathspecs", "commit", "--only", "-m", `${tag} deployed: ${files.join(", ")}`, "--", ...files];
  }

  try {
    afterLanding(() => {
      prepare();
      if (!files.length) return;
      if (git("branch", "--show-current").trim() !== "main") throw new Error("the checkout is not on main");
      git(...args);
      committed = true;
    }, log);
    if (!committed) return;
    log(`ringmaster release deploy: committed ${tag} deployed: ${files.join(", ")}`);
    if (remoteError) throw remoteError;
    if (!remote) return;
    git("push", remote, "main");
    log(`ringmaster release deploy: pushed main to ${remote}`);
  } catch (e) {
    // Even a timeout or a broken flock must preserve the deployed records before cleanup.
    let why = msg(e);
    if (!copied) {
      try { prepare(); }
      catch (err) { why += ` Copy-back check failed: ${msg(err)}`; }
    }
    const names = files.length ? files : [...copiedPaths(), ...out.notBack.map(n => n.path)];
    if (!names.length) return;
    const state = committed ? "committed locally but not pushed" : files.length ? "uncommitted" : "possibly uncommitted";
    const retry = [];
    if (!committed && files.length) retry.push(command(...args));
    if (files.length && (remote || remoteError)) retry.push(command("push", remote || "dev", "main"));
    const text = `${tag} deployed. ${state}: ${names.join(", ")}. ${why}` +
      (files.length ? `\nAfter resolving the error, ${committed ? "" : "switch to main if needed, then "}run: ${retry.join(" && ")}`
        : `\nCheck which files need saving: ${command("--literal-pathspecs", "status", "--short", "--", ...names)}`);
    log(`ringmaster release deploy: ${text}`);
    try { bell(project, { kind: "held-merge", id: `deploy-${tag}`, text }); }
    catch (err) { log(`ringmaster release deploy: could not ring the PM: ${msg(err)}`); }
  }
}

/**
 * Runs `cmd` (already filled in) in a worktree of `root` at `tag`, under `scratch`; returns { ok, why?, copiedIn,
 * copiedBack, removed, notBack: [{ path, why }], dir }. `ok` is the deploy's: a copy-back error after a good deploy
 * leaves it true, with the path in notBack.
 */
export function deployFromTag({ root, tag, cmd, scratch, copyIn = [], copyBack = [], install = null, onDeployed = () => {}, log = (s) => console.error(s) }) {
  const out = { ok: false, copiedIn: [], copiedBack: [], removed: [], notBack: [], dir: null };
  const fail = (why) => ({ ...out, why });
  let dir;
  try {
    fs.mkdirSync(scratch, { recursive: true });
    dir = out.dir = fs.mkdtempSync(path.join(scratch, `deploy-${tag}-`));
  } catch (e) { return fail(`couldn't make the deploy's folder in ${scratch}: ${msg(e)}`); }
  try {
    try { execFileSync("git", ["-C", root, "worktree", "add", "-q", "--detach", dir, `refs/tags/${tag}`], { stdio: ["ignore", "ignore", "pipe"] }); }
    catch (e) { return fail(`couldn't check out ${tag}: ${msg(e)}`); }
    let at;
    try { at = execFileSync("git", ["-C", dir, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); }
    catch (e) { return fail(`couldn't read the worktree's commit: ${msg(e)}`); }
    log(`ringmaster release deploy: ${tag} (${at}) checked out in ${dir}`);
    for (const p of copyIn) {
      if (!fs.existsSync(path.join(root, p))) return fail(`${p} isn't in the main checkout (deployCopyIn)`);
      if (!staysInside(root, p) || !staysInside(dir, p)) return fail(`${p} leads outside the repo through a link (deployCopyIn)`);
      try { copy(path.join(root, p), path.join(dir, p)); }
      catch (e) { return fail(`couldn't copy ${p} in (deployCopyIn): ${msg(e)}`); }
      out.copiedIn.push(p);
    }
    if (copyIn.length) log(`ringmaster release deploy: copied in from the main checkout: ${out.copiedIn.join(", ")}`);
    if (install) {
      log(`ringmaster release deploy: installing: ${install}`);
      const r = sh(install, dir);
      if (r.status !== 0) return fail(`the install failed (${exitOf(r)}): ${install}`);
    }
    // what the copy-back paths hold before the deploy, so only what it wrote comes back
    const before = new Map();
    for (const p of copyBack) {
      try { before.set(p, staysInside(dir, p) ? hashOf(path.join(dir, p)) : null); }
      catch (e) { return fail(`couldn't read ${p} before the deploy (deployCopyBack): ${msg(e)}`); }
    }
    log(`ringmaster release deploy: running: ${cmd}`);
    const r = sh(cmd, dir);
    if (r.status !== 0) {
      if (copyBack.length) log(`ringmaster release deploy: the deploy failed, so nothing was copied back (${copyBack.join(", ")})`);
      return fail(`the deploy command failed (${exitOf(r)}): ${cmd}`);
    }
    out.ok = true;
    try { onDeployed(); }
    catch (e) { log(`ringmaster release deploy: ${tag} deployed but recording it failed: ${msg(e)}`); }
    if (copyBack.length) saveCopies(root, tag, out, () => {
      for (const p of copyBack) {
        try {
          const from = path.join(dir, p), to = path.join(root, p);
          if (!staysInside(dir, p) || !staysInside(root, p)) throw new Error("it leads outside the repo through a link");
          const now = hashOf(from), was = before.get(p);
          if (now === was) continue;
          if (now !== null) { copy(from, to); out.copiedBack.push(p); }
          else if (fs.existsSync(to)) { fs.rmSync(to, { recursive: true, force: true }); out.removed.push(p); }
        } catch (e) { out.notBack.push({ path: p, why: msg(e) }); }
      }
    }, log);
    if (copyBack.length) {
      const said = [
        out.copiedBack.length && `copied ${out.copiedBack.join(", ")}`,
        out.removed.length && `removed ${out.removed.join(", ")} (the deploy removed it)`,
        out.notBack.length && `NOT brought back: ${out.notBack.map(n => `${n.path} (${n.why})`).join("; ")}`,
      ].filter(Boolean);
      log(`ringmaster release deploy: back in the main checkout: ${said.length ? said.join("; ") : `nothing (the deploy changed none of ${copyBack.join(", ")})`}`);
    }
    return out;
  } catch (e) {
    return out.ok ? out : fail(msg(e));
  } finally {
    try { execFileSync("git", ["-C", root, "worktree", "remove", "--force", dir], { stdio: "ignore" }); } catch { /* not added */ }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ }
    try { execFileSync("git", ["-C", root, "worktree", "prune"], { stdio: "ignore" }); } catch { /* nothing to prune */ }
  }
}
