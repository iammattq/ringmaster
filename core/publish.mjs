// Publish a release to the project's public repository (T304, D-T304): `ringmaster release publish <v> [--dry]`.
//
// The public copy carries none of the private history (D221): each release goes up as one new commit on top of the
// public main, holding exactly the tag commit's tracked tree (git archive of the tag, extracted into a fresh clone of the
// public main; the commit's tree is checked to be the tag's own). It is authored and committed as the config's
// `publicAuthor`, tagged with the version (the same notes), and a GitHub release is made on that tag with the notes,
// through the `gh` CLI and its own sign-in (no token is read here).
//
// A version older than one the public repo has (a newer version tag there) is refused: the public code never goes back.
// Before anything is pushed, the snapshot (paths, text, binary bytes, link targets) and the notes are checked for private project names (the
// T249 check, core/private-check.mjs): a hit stops the publish and names the file and line.
//
// Run again for a version already published (its tag on the public repo and its GitHub release there) it does nothing;
// with the tag there and no release, it only makes the release.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findNames, isBinary } from "./private-check.mjs";

/** "owner/name" for a GitHub URL (https, ssh:// or git@ form, with or without .git); else the URL as given. */
export function ghRepo(url) {
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url));
  return m ? `${m[1]}/${m[2]}` : String(url);
}

const ver = (t) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(t)); return m ? m.slice(1).map(Number) : null; };
/** Whether version tag `a` is newer than `b` ("v0.10.0" > "v0.9.3"); false when either isn't a version. */
export function newer(a, b) {
  const x = ver(a), y = ver(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** "Name <email>" → { name, email }; throws on anything else. */
export function parseAuthor(s) {
  const m = /^\s*([^<>]+?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(String(s ?? ""));
  if (!m) throw new Error(`publicAuthor should read "Name <email>" (got ${JSON.stringify(s ?? null)})`);
  return { name: m[1], email: m[2] };
}

/**
 * Publish tag `tag` of repo `root` to public repo `repo` (see the header). Returns { did: string[], hits: [], binaries }
 * or, on a private name, { did, hits, binaries } with nothing pushed; `binaries`: the binary files new or changed since
 * the public head (also logged). Throws when gh isn't installed or signed in, the tag is missing, the public repo has a
 * newer version, or a git step fails.
 * @param {{ root: string, tag: string, repo: string, author: { name: string, email: string }, notes: string,
 *   names: string[], work: string, gh?: string, title?: string, dry?: boolean, log?: (s: string) => void }} o
 */
export function publish(o) {
  const { root, tag, repo, author, notes, names, work, gh = "gh", title = tag, dry = false, log = () => {} } = o;
  const did = [];
  const ghRun = (...a) => spawnSync(gh, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const id = { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email };
  const env = { ...process.env, ...id, GIT_TERMINAL_PROMPT: "0" };
  // no hooks, no signing, whatever the machine's git config says
  const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();

  if (!dry) {
    const auth = ghRun("auth", "status");
    if (auth.error) throw new Error(`gh isn't installed (${auth.error.message}): install the GitHub CLI and sign in with \`gh auth login\`, then publish again`);
    if (auth.status !== 0) throw new Error("gh isn't signed in to GitHub: the designer runs `gh auth login`, then publish again");
  }
  let tree;
  try { tree = git(root, "rev-parse", "--verify", "-q", `refs/tags/${tag}^{tree}`); } catch { throw new Error(`there's no tag ${tag} here: only a tagged version publishes`); }

  const remoteTag = git(root, "ls-remote", "--tags", repo, `refs/tags/${tag}`) !== "";
  const hasRelease = () => ghRun("release", "view", tag, "--repo", ghRepo(repo)).status === 0;
  if (remoteTag && !dry && hasRelease()) { log(`${tag} is already published to ${repo} (its tag and its release): nothing to do`); return { did, hits: [], binaries: [] }; }

  // the public code never goes back a version: a newer version tag there (on its head or anywhere) refuses this one
  if (!remoteTag) {
    const tags = git(root, "ls-remote", "--tags", repo).split("\n").map(l => l.split(/\s+/)).filter(([h, r]) => r && !r.endsWith("^{}"));
    const ahead = tags.map(([h, r]) => ({ h, t: r.replace(/^refs\/tags\//, "") })).filter(x => newer(x.t, tag));
    if (ahead.length) {
      const top = ahead.sort((a, b) => (newer(a.t, b.t) ? -1 : 1))[0].t;
      throw new Error(`the public repo already has ${top}, newer than ${tag}: the public code never goes back a version, so ${tag} isn't published`);
    }
  }

  // the snapshot: the tag's tracked tree, in a fresh clone of the public main
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const clone = path.join(work, "public");
  execFileSync("git", ["clone", "-q", "--no-tags", "--branch", "main", repo, clone], { env, stdio: ["ignore", "pipe", "pipe"] });
  const head = (() => { try { return git(clone, "rev-parse", "-q", "--verify", "HEAD"); } catch { return ""; } })();
  if (head) git(clone, "rm", "-r", "-q", "--ignore-unmatch", "--", ".");
  const tar = path.join(work, "snapshot.tar");
  git(root, "archive", "--format=tar", "-o", tar, `refs/tags/${tag}`);
  execFileSync("tar", ["-xf", tar, "-C", clone]);
  fs.rmSync(tar);
  git(clone, "add", "-A", "-f");
  const got = git(clone, "write-tree");
  if (got !== tree) throw new Error(`the snapshot isn't ${tag}'s tree (${got} for ${tree}): nothing pushed`);

  // binary files new or changed since the last public snapshot, named so someone can look at them (their bytes are
  // checked for names, but a picture can show a name the bytes don't hold)
  const changed = head ? git(clone, "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=AM", "HEAD") : git(clone, "ls-files");
  const binaries = changed.split("\n").filter(Boolean).filter(f => { try { return fs.lstatSync(path.join(clone, f)).isFile() && isBinary(fs.readFileSync(path.join(clone, f))); } catch { return false; } });
  if (binaries.length) log(`binary files new or changed since the last public snapshot (look at them): ${binaries.join(", ")}`);
  const hits = findNames(clone, names, notes);
  if (hits.length) return { did, hits, binaries };
  if (dry) { log(`${tag}: the snapshot is ${tag}'s tree and names no private project; nothing pushed (--dry)`); return { did, hits, binaries }; }

  if (!remoteTag) {
    const same = head && git(clone, "rev-parse", "HEAD^{tree}") === tree;
    if (!same) git(clone, "commit", "-q", "-m", `${title}\n\n${notes}`);
    git(clone, "tag", "-a", tag, "-m", `${tag}\n\n${notes}`);
    git(clone, "push", "-q", "--atomic", "origin", "HEAD:refs/heads/main", `refs/tags/${tag}:refs/tags/${tag}`);
    did.push(same ? `tagged the public main ${tag} (it already held ${tag}'s tree)` : `pushed ${tag}'s snapshot to the public main and tagged it ${tag}`);
  }
  if (!hasRelease()) {
    const nf = path.join(work, "notes.md");
    fs.writeFileSync(nf, notes + "\n");
    const r = ghRun("release", "create", tag, "--repo", ghRepo(repo), "--verify-tag", "--title", tag, "--notes-file", nf);
    if (r.status !== 0) throw new Error(`gh release create ${tag} failed: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
    did.push(`made the GitHub release ${tag}`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return { did, hits, binaries };
}
