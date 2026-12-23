// A fix's area read from what its branch changed (T887), for a fix decide, look, merge or done line that doesn't say one
// (metrics-events.mjs AREAS). In Ringmaster's own repo: board/ is board; core/, bin/, playbook/, doorbell/, scripts/ and
// the tests are harness; anything else (its site) is project. Any other repo's code is all project, a folder named core/
// too. A branch that changes both board and harness code is the one with more files, board when they're level; its tests
// and scripts count only when it changes neither.
import { spawnSync } from "node:child_process";
import { PROJECT } from "./paths.mjs";
import { baseOf, inMain } from "./notices.mjs";

const git = (root, ...a) => { const r = spawnSync("git", ["-C", root, ...a], { encoding: "utf8", maxBuffer: 1 << 26 }); return r.status === 0 ? r.stdout.trim() : ""; };
const names = (root, ...a) => git(root, "diff", "--name-only", ...a, "--").split("\n").filter(Boolean);

/** The area of `files`, and how many of them say so: { area, n, of }, or null with none. `own`: they're Ringmaster's. */
export function areaOf(files, own) {
  if (!files.length) return null;
  const n = (re) => files.filter(f => re.test(f)).length, all = (area, count) => ({ area, n: count, of: files.length });
  if (!own) return all("project", files.length);
  const board = n(/^board\//), harness = n(/^(core|bin|playbook)\//);
  if (board || harness) return board >= harness ? all("board", board) : all("harness", harness);
  const rest = n(/^(doorbell|scripts|test|vitest)\b/);
  return rest ? all("harness", rest) : all("project", files.length);
}
const read = (root, at, files, from) => {
  const a = areaOf(files, Boolean(git(root, "cat-file", "-t", `${at}:bin/ringmaster`)));
  return a && { area: a.area, why: `area: ${a.area}, inferred from ${from} (${a.n} of ${a.of} changed file${a.of === 1 ? "" : "s"})` };
};

/** `branch`'s area: { area, why } from its changes against its base (the branch it's stacked on, else main), or, once
 *  it is in main, from the merge that brought it in; null when git shows no change. */
export function inferArea(branch, root = PROJECT) {
  const head = branch ? git(root, "rev-parse", "--verify", "--quiet", `${branch}^{commit}`) : "";
  if (!head) return null;
  const on = baseOf(branch, root);
  const base = on && git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${on}`) && !inMain(on, "main", root) ? on : "main";
  const mine = read(root, head, names(root, `${base}...${head}`), `${branch}'s changes against ${base}`);
  if (mine) return mine;
  const merge = git(root, "log", "main", "--first-parent", "--merges", "-300", "--format=%H %P").split("\n").map(l => l.split(" ")).find(p => p.slice(2).includes(head))?.[0];
  return merge ? read(root, merge, names(root, `${merge}^1`, merge), `${branch}'s merge ${merge.slice(0, 8)}`) : null;
}

/** The same for a done line, by its card's code: the newest commit on main whose subject names it, else null. */
export function inferAreaOf(code, root = PROJECT) {
  if (!code) return null;
  const named = new RegExp(`(?<![A-Za-z0-9])${code}(?![A-Za-z0-9])`, "i");
  const sha = git(root, "log", "main", "--first-parent", "-500", "--format=%H %s").split("\n").find(l => named.test(l.slice(41)))?.slice(0, 40);
  return sha ? read(root, sha, names(root, `${sha}^1`, sha), `${code}'s commit ${sha.slice(0, 8)} on main`) : null;
}
