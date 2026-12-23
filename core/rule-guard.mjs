#!/usr/bin/env node
// The commit side of the rule check (T886): a commit that changes the words of a rule in a Knowledge document, with no
// question the designer approved for exactly those words, is refused, naming the rule and the question it needs. What
// counts is core/knowledge-docs.mjs's (ruleRefusals); `ringmaster merge` asks it of a branch.
//
// Git runs this before each commit (pre-commit), from the config of the repo that holds a project's data folder: it is
// `hook.ringmaster-rules` (a git config hook, git 2.54+; no hook file, so the repo's own hooks stay as they are; an older
// git skips it). In a data folder's own repo every commit is checked. Where the data folder is kept in the project's
// repo, only one on main: a member's branch is checked when it merges, so its commit passes before anything else is read
// (T891). `ringmaster commit` makes its commit without `git
// commit`, so it asks for the check itself (`tree`). `git commit --no-verify` skips the hook, as it does any.
//
//   node core/rule-guard.mjs                     the hook; exit 1 when it refuses
//   node core/rule-guard.mjs tree <base> <tree>  `ringmaster commit`'s: <tree> about to go onto <base> in the project's repo
//   node core/rule-guard.mjs install <project>   sets the hook for that project's data folder (idempotent)
//   node core/rule-guard.mjs install-all         the same for every project the machine config registers
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { docsBetween, docsDir, ruleRefusals, treeRules } from "./knowledge-docs.mjs";
import { MACHINE, MACHINE_FILE, PROJECT, projectPaths } from "./paths.mjs";
import { isMain } from "./queue-lib.mjs";

const HOOK = "hook.ringmaster-rules";
// a harness rolled back to a version without this file checks nothing, rather than stopping every commit
const COMMAND = 'f="${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current/core/rule-guard.mjs"; [ ! -f "$f" ] || node "$f"';

/** git in `cwd` as a command run there by hand would: a hook's own GIT_DIR and GIT_INDEX_FILE are for its repo only. */
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR)$/.test(k)));
const ask = (cwd, env, ...a) => { try { return execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
/** The same where git says "none" by exit 1 (an unborn branch, a detached HEAD): "" then; any other failure throws. */
const said = (cwd, ...a) => { try { return execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { if (e.status === 1) return ""; throw e; } };
const top = (cwd) => ask(cwd, clean, "rev-parse", "--show-toplevel");
const common = (cwd, env = clean) => ask(cwd, env, "rev-parse", "--path-format=absolute", "--git-common-dir");

/** Puts the hook in the config of the repo that holds `project`'s data folder; "" when it's in none, else that repo. A data
 *  folder whose repo isn't the project's or one kept inside the project's folder gets none: the project's config, a file
 *  in its repo, could name any. */
export function install(project) {
  const { data } = projectPaths(project);
  const repo = fs.existsSync(data) ? top(data) : "", store = repo && common(data);
  const inside = (f) => !path.relative(fs.realpathSync(project), fs.realpathSync(f)).startsWith("..");
  if (!repo || !store) return ""; // git doesn't say which repo: two failed answers would compare as the same one
  if (store !== common(project) && !(inside(repo) && inside(store))) return "";
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.event`, "pre-commit"], { env: clean });
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.command`, COMMAND], { env: clean });
  return repo;
}

/** Whether a commit off main in the repo whose git folder is `here` needs no check: the repo is a project's own, and holds
 *  no other project's data folder. When the machine config can't be read, a project's own is one whose main checkout, the
 *  folder its git folder is in, has a project's config and is in no other project's, as a data folder's always is (install). */
function mergesCheck(here) {
  let projects;
  try { projects = JSON.parse(fs.readFileSync(MACHINE_FILE, "utf8")).projects ?? []; }
  catch {
    const has = (at) => fs.existsSync(path.join(at, ".ringmaster", "config.json"));
    const above = (at) => { const up = path.dirname(at); return up !== at && (has(up) || above(up)); };
    const at = path.dirname(here);
    return common(at) === here && has(at) && !above(at);
  }
  const there = projects.filter(x => fs.existsSync(x)), others = there.filter(x => common(x) !== here);
  return others.length < there.length && !others.some(x => common(projectPaths(x).data) === here);
}

/** Why the commit being made in the repo at `cwd` is refused, a line a rule; [] when it isn't. */
export function commitRules(cwd = process.cwd()) {
  const here = common(cwd, process.env);
  if (!here) throw new Error("git doesn't say which repo this is");
  // a branch's commits, and a detached HEAD's, are checked when they merge: nothing wrong elsewhere stops one (T891)
  const main = said(cwd, "symbolic-ref", "-q", "HEAD") === "refs/heads/main";
  if (!main && mergesCheck(here)) return [];
  // the commit's own tree and what it goes onto; a git that can't say refuses the commit
  const head = said(cwd, "rev-parse", "-q", "--verify", "HEAD"), tree = said(cwd, "write-tree");
  const out = [];
  // read here, not from MACHINE: a machine config that can't be read refuses, rather than naming no project
  for (const project of JSON.parse(fs.readFileSync(MACHINE_FILE, "utf8")).projects ?? []) {
    if (!fs.existsSync(project)) continue;
    const p = projectPaths(project);
    for (const f of [project, p.data]) if (fs.existsSync(`${f}/.git`) && !common(f)) throw new Error(`git can't read the repo at ${f}`);
    if (common(project) === here) { if (main) out.push(...treeRules(p, head, tree, cwd)); continue; }
    if (!fs.existsSync(p.data) || common(p.data) !== here) continue;
    const dir = path.relative(top(p.data), path.join(fs.realpathSync(p.data), path.relative(p.data, docsDir(p)))).split(path.sep).join("/");
    const { before, after } = docsBetween(cwd, dir, head, tree);
    out.push(...ruleRefusals(p, before, after));
  }
  return out;
}

if (isMain(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "install") install(a ?? process.cwd());
  else if (cmd === "install-all") {
    for (const p of MACHINE.projects ?? []) {
      if (!fs.existsSync(p)) continue;
      try { const at = install(p); console.log(`rule check: ${p}: ${at ? `installed in ${at}` : "not installed (its data folder is in no repo, or in one outside the project's folder)"}`); }
      catch (e) { console.error(`rule check: ${p}: not installed (${e.message.split("\n")[0]})`); process.exitCode = 1; }
    }
  } else {
    let why;
    try { why = cmd === "tree" ? treeRules(projectPaths(PROJECT), a, b) : commitRules(); }
    catch (e) { why = [`the rules it changes couldn't be checked (${String(e.stderr || e.message).trim().split("\n")[0]})`]; }
    if (why.length) { console.error(`Commit refused (T886): ${why.join("\n  ")}`); process.exit(1); }
  }
}
