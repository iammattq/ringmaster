// A cheap mark for a repo's refs (T880): the board asks git the same questions every few seconds, and each git run stops
// its one thread. The answers only change when a ref does, and git writes a ref by renaming a new file into place, so
// the files say whether to ask again: a branch's own (its commit), and the others' marks (inode, size, times).
import fs from "node:fs";
import path from "node:path";

const markOf = (f) => { try { const s = fs.statSync(f, { bigint: true }); return `${s.ino}.${s.size}.${s.mtimeNs}.${s.ctimeNs}`; } catch { return "-"; } };

/** A file's mark, "-" when it isn't there. Its change time (ctime) is in it: a file written over with its old time put
 *  back still reads as changed. */
export const fileMark = markOf;

/** The mark of `branches`, main or master, the tags and HEAD in the repo at `root`; null when they can't be read as files
 *  (a linked worktree, another ref format, a branch that points at another, no main or master), and then the caller asks
 *  git each time. */
export function refStamp(root, branches = []) {
  const dir = path.join(root, ".git");
  try { if (!fs.statSync(dir).isDirectory() || fs.existsSync(path.join(dir, "reftable"))) return null; } catch { return null; }
  // a name git reads some other way (a hash, HEAD~1, origin/x, refs/heads/x) has no file under refs/heads: its own name is
  // no mark, so there's no stamp for it; one that would leave the folder is no branch at all
  const names = [...new Set([...branches.filter(Boolean).map(String), "main", "master"])];
  if (names.some(b => b.startsWith("/") || b.split("/").includes(".."))) return null;
  const heads = new Map(names.map(b => { try { return [b, fs.readFileSync(path.join(dir, "refs/heads", b), "utf8").trim()]; } catch { return [b, packed(dir).has(b) ? "packed" : ""]; } }));
  if (names.some(b => heads.get(b).startsWith("ref:") || (!heads.get(b) && b !== "main" && b !== "master"))) return null;
  if (!heads.get("main") && !heads.get("master")) return null;
  return [...names.map(b => `${b}=${heads.get(b)}`), ...["refs/tags", "packed-refs", "HEAD"].map(f => markOf(path.join(dir, f)))].join(" ");
}

const packs = new Map();
/** The branch names in packed-refs, read again when the file changes. */
function packed(dir) {
  const f = path.join(dir, "packed-refs"), mark = markOf(f), had = packs.get(dir);
  if (had?.mark === mark) return had.names;
  let names = new Set();
  try { names = new Set([...fs.readFileSync(f, "utf8").matchAll(/^[0-9a-f]+ refs\/heads\/(.+)$/gm)].map(m => m[1])); } catch {}
  packs.set(dir, { mark, names });
  return names;
}
