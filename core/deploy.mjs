// Deploy from the tag (T216, D-lgnotes, D-T216how): a release's deploy runs in a temporary worktree checked out
// (detached) at the tag, never in the main checkout, so it ships exactly the tagged commit however far main has moved.
//
//   1. `git worktree add --detach <SCRATCH>/deploy-<tag>-XXXX <tag>`
//   2. copy in: each `deployCopyIn` path (files git doesn't hold, e.g. ".vercel") from the main checkout; a missing one
//      fails the deploy before it runs
//   3. the config's `install` when `deployInstall` is true
//   4. each `deployCopyBack` path's state in the worktree (there or not, and its hash), then the deploy command
//      ({tag}/{version} filled in), from the worktree's root
//   5. copy back, on success only, what the deploy wrote: a `deployCopyBack` path it created or changed is copied into
//      the main checkout; one that was there and it removed is removed there; one it left alone is left alone (main's
//      copy may have moved on since the tag). A copy-back error doesn't undo the deploy: it's said, and the rest go on
//   6. the worktree is removed, whatever happened
// Every step says what it did on `log` (stderr), so the deploy's output says what was copied. Nothing here throws for
// a deploy that fails: the result is { ok, why }, for the caller to stamp.
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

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

/**
 * Runs `cmd` (already filled in) in a worktree of `root` at `tag`, under `scratch`; returns { ok, why?, copiedIn,
 * copiedBack, removed, notBack: [{ path, why }], dir }. `ok` is the deploy's: a copy-back error after a good deploy
 * leaves it true, with the path in notBack.
 */
export function deployFromTag({ root, tag, cmd, scratch, copyIn = [], copyBack = [], install = null, log = (s) => console.error(s) }) {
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
