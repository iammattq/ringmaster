// Publish a release to the project's public repository (T304, D-T304; through a release PR since T309, D-T309flow):
// `ringmaster release publish <v> [--dry] [--finish]`.
//
// The public copy carries none of the private history (D221): each release goes up as one new commit on top of the
// public main, holding exactly the tag commit's tracked tree (git archive of the tag, extracted into a fresh clone of the
// public main; the commit's tree is checked to be the tag's own), authored and committed as the config's `publicAuthor`.
// It never goes to main directly (T309): it is pushed to the branch `release/<v>` and a PR to main is opened with the
// notes as its body; GitHub Actions runs the suite and a private-data scan on it (.github/workflows/release-check.yml; the scan is private-data-scan.yml, T486),
// and, when the version holds it, a new Mac user's install (.github/workflows/mac-install.yml, T398); main takes
// changes only through a PR whose checks passed. Each run does the next stage:
//
//   no PR yet          the snapshot, checked, pushed to release/<v>; the PR opened; an older version's PR still open
//                      (its checks failed) closed, naming this version
//   PR open, pending   nothing ("still running"); the check-in tells the PM when they finish (core/checkin.mjs)
//   PR open, failed    nothing merged or tagged: the failed checks returned to say
//   PR open, passed    merged (`gh pr merge --merge`, a merge commit by the public author, at the head that passed), then:
//   PR merged          the version tagged on the public repo at the merge commit (the notes as its message), and its
//                      GitHub release made with the notes
//   tag there          only the release, when it's missing; with both there, nothing
//   PR closed unmerged refused: the version stays unpublished, its fix goes out in the next one
// `--finish` does the same but never opens a PR. All through the `gh` CLI and its own sign-in (no token is read here).
// When main already holds the tag's tree there's nothing for a PR to bring: the tag goes on main's head.
//
// A version older than one the public repo has (a newer version tag there) is refused: the public code never goes back.
// Before anything is pushed, the snapshot (paths, text, binary bytes, link targets) and the notes are checked for private
// project names (the T249 check, core/private-check.mjs), and what the push sends by every push's check (T306): a hit
// stops the publish and names the file and line. The private names never leave the laptop; CI's scan is the generic one.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { projectPaths } from "./paths.mjs";
import { findNames, isBinary } from "./private-check.mjs";
import { addressOf, checkPush, optionsFor } from "./pre-push.mjs";

/** "owner/name" for a GitHub URL (https, ssh:// or git@ form, with or without .git); else the URL as given. */
export function ghRepo(url) {
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url));
  return m ? `${m[1]}/${m[2]}` : String(url);
}

/** Where the path `p` leads (T996): every link on the way followed, for what isn't there yet too, and each folder in the
 *  letters it has on disk (a Mac finds it by others). */
export const led = (p) => { try { return fs.realpathSync.native(p); } catch { return p === path.dirname(p) ? p : path.join(led(path.dirname(p)), path.basename(p)); } };
/**
 * What's wrong with a config's `publicRepo`, "" for nothing (T996): it comes with a cloned repo and goes to git and gh, where
 * one starting with "-" is an option and "ext::<command>" runs a command. So it's a GitHub owner/name, a repo's https or
 * ssh address, or a folder's full path; not a folder in the project at `root`, whose own hooks a push there would run.
 */
export function publicRepoProblem(repo, root) {
  if (repo == null || repo === "") return "";
  const s = typeof repo === "string" ? repo.trim() : "";
  const not = (why) => `"publicRepo" in its .ringmaster/config.json ${why}`;
  if (path.isAbsolute(s)) {
    const under = (p, top) => (p + path.sep).startsWith(top + path.sep), at = path.resolve(s);
    // git follows a link before the ".." after it, so where one leads can't be told from its text; /proc/self/cwd is
    // whatever folder git runs in
    const bad = /\p{C}/u.test(s) || s.split("/").includes("..") || [at, led(at)].some((p) => /^\/(proc|dev)(\/|$)/.test(p) || under(p, root) || under(p, led(root)));
    if (bad) return not("isn't a folder outside the project");
    // nor in anything git checked out, such as a member's worktree: a repo among its files has hooks a push there runs
    for (let d = led(at); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, ".git"))) return not(`is a folder in ${d}, which Git checked out: its files could be a repo with commands of its own`);
      if (d === path.dirname(d)) return "";
    }
  }
  const url = /^(https?|ssh):\/\/(\w[^/@]*@)?[a-z0-9][\w.-]*(:\d+)?\/./i, scp = /^(\w[\w.-]*@)?[a-z0-9][\w.-]*:(?![:-]|\/\/)./i;
  return !/[\p{C}\s]/u.test(s) && (addressOf(s) !== s || url.test(s) || scp.test(s)) ? "" : not("isn't a GitHub owner/name or a repo's address");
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


/** The release branch a version's snapshot goes up on (T309). */
export const branchOf = (tag) => `release/${tag}`;

/**
 * A PR's checks as gh reports them (`gh pr checks <n> --json name,bucket,link`): { state: "pass" | "fail" | "pending",
 * failed: [{ name, link }], pending: string[] }. "pass" needs every one of `required` (default REQUIRED, the
 * workflow's job names and main's protection) reported and passed: one missing (not reported yet, or no checks at all:
 * gh says so and exits 1) or not passed yet is pending, and named in `pending`. Any check failed or cancelled fails; a
 * skipped one that isn't required passes.
 */
export const REQUIRED = ["Test suite", "Private-data scan"];
/** A release PR's third required check (T398, D-T398): mac-install.yml's job, a new Mac user's whole install on
 *  GitHub's Mac. Only a release's: the job runs on a public repository only, so a private repo's PR (core/pr.mjs, the
 *  dev repo) has it skipped, and only when the version holds the workflow. */
export const MAC_CHECK = "A new Mac user installs Ringmaster";
export const MAC_WORKFLOW = ".github/workflows/mac-install.yml";
/** Require the Mac install only when enabled and present in the tagged tree. */
export const releaseRequired = (root, tag, config = projectPaths(root).config) =>
  config.macCheck !== false && holdsMac(root, `refs/tags/${tag}`) ? [...REQUIRED, MAC_CHECK] : REQUIRED;

/* ---- the dev Mac run a Cut waits on (T511, D-macfix2) ----
 * `release ready` starts mac-install.yml on the private dev repo (workflow_dispatch, the one event it runs for there) at
 * the commit being released, pushed as release-prep/<v>; the Cut goes to the designer only once that run passed (the
 * check-in reads it, core/checkin.mjs). Records live in STATE/mac-runs.json: { <v>: { repo, branch, sha, at, id?, url?,
 * cut } }, `cut` the Cut run item to post on a pass. */
export const MAC_FILE = path.basename(MAC_WORKFLOW);
export const MAC_RUNS = "mac-runs.json";
/** The dev branch a version's Mac run goes on. */
export const prepBranch = (v) => `release-prep/${v}`;
/** Whether commit `sha` of repo `root` holds the Mac workflow (a version from before it has no Mac gate). */
export const holdsMac = (root, sha) => spawnSync("git", ["-C", root, "cat-file", "-e", `${sha}:${MAC_WORKFLOW}`]).status === 0;
const runUrl = (s) => /https:\/\/github\.com\/\S+\/actions\/runs\/(\d+)/.exec(String(s ?? ""));

/** A finished-or-not run's verdict, from `gh run view --json status,conclusion,url,jobs`: { state: pass | fail |
 *  pending, url, failed: "<job>: <step>" or "" }. A pass needs the job MAC_CHECK itself concluded success (T511 r1: a
 *  run whose job was skipped is a success with nothing tested). Otherwise the failed step is the first step that
 *  failed (else the first job that did, else MAC_CHECK's own conclusion, else the run's). */
export function macVerdict(run) {
  if (!run || run.status !== "completed") return { state: "pending", url: run?.url ?? "", failed: "" };
  const jobs = run.jobs ?? [], mac = jobs.find(j => j?.name === MAC_CHECK);
  if (run.conclusion === "success" && mac?.conclusion === "success") return { state: "pass", url: run.url ?? "", failed: "" };
  const bad = (x) => x?.conclusion && !["success", "skipped", "neutral"].includes(x.conclusion);
  const job = jobs.find(bad), step = (job?.steps ?? []).find(bad);
  const failed = job ? (step ? `${job.name}: ${step.name}` : job.name)
    : mac ? `${MAC_CHECK}: ${mac.conclusion || "didn't finish"}` : run.conclusion === "success" ? `${MAC_CHECK}: not in the run` : `the run ${run.conclusion ?? "failed"}`;
  return { state: "fail", url: run.url ?? "", failed };
}

/** The dev Mac run record `rec` stands for, asked of GitHub: { state: pass | fail | pending, id, url, failed }. With no
 *  run id yet it's found by its branch and commit among the dispatched runs since `rec.at` (a dispatch shows up in the
 *  list a few seconds late); none yet is pending. Throws when gh fails. */
export function macRun(gh, rec, ms = 30000) {
  const call = (...a) => {
    const r = spawnSync(gh, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ms });
    if (r.error || r.status !== 0) throw new Error(`gh ${a.slice(0, 2).join(" ")} failed: ${r.error?.message ?? (r.stderr || r.stdout || "").trim().split("\n")[0]}`);
    return JSON.parse(r.stdout || "null");
  };
  let id = rec.id;
  if (!id) {
    const list = call("run", "list", "--repo", rec.repo, "--workflow", MAC_FILE, "--branch", rec.branch, "--event", "workflow_dispatch", "--json", "databaseId,headSha,createdAt,url", "--limit", "20") ?? [];
    // GitHub's clock and ours can differ a little: a minute's slack
    const since = Date.parse(rec.at) - 60000;
    id = list.filter(r => r.headSha === rec.sha && Date.parse(r.createdAt) >= since).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]?.databaseId;
    if (!id) return { state: "pending", id: null, url: "", failed: "" };
  }
  const run = call("run", "view", String(id), "--repo", rec.repo, "--json", "status,conclusion,url,jobs,headSha");
  // overlapping starts on one branch: a run that tested another commit is no verdict on this one (CodeRabbit on #137)
  if (run?.headSha && rec.sha && run.headSha !== rec.sha) return { state: "fail", id, url: run.url ?? "", failed: `the run ran at ${run.headSha.slice(0, 12)}, not ${rec.sha.slice(0, 12)}` };
  return { ...macVerdict(run), id };
}

/** T511 r1: a record still pending this long (minutes) is a stalled run, and one with no run found after MAC_FIND_MIN a
 *  lost dispatch: the check-in rings it and drops the record, and `ready` starts a new one. */
export const MAC_STALL_MIN = 75, MAC_FIND_MIN = 10;
/** Whether record `rec`, read as `r` (macRun's), is lost or stalled at `now` (ms). A record with no time is. */
/** Whether record `rec` is past MAC_STALL_MIN at `now`, whatever its run says: one gh can't read that long is lost. */
export const macExpired = (rec, now = Date.now()) => !((now - Date.parse(rec?.at)) / 60000 < MAC_STALL_MIN);
export function macLost(rec, r, now = Date.now()) {
  if (r?.state !== "pending") return false;
  const age = (now - Date.parse(rec?.at)) / 60000;
  return !(age < MAC_STALL_MIN) || (!r.id && !(age < MAC_FIND_MIN));
}
/** The dev branch record `rec`'s run went on (release-prep/<v>) deleted once its run settles (T511 r1). True when gh
 *  did it; a failure is left (the next run on the branch force-pushes it). */
export function dropPrepBranch(gh, rec, ms = 30000) {
  if (!rec?.repo || !rec?.branch) return false;
  const r = spawnSync(gh, ["api", "-X", "DELETE", `repos/${rec.repo}/git/refs/heads/${rec.branch}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ms });
  return !r.error && r.status === 0;
}

/**
 * Start mac-install.yml on dev repo `dev` ({ repo: "owner/name", remote }, pr.mjs's devOf) at commit `sha` of `root`
 * for version `v`: gh's sign-in checked, the commit pushed to release-prep/<v>, the workflow dispatched there, and its
 * run looked for a few times (`waitMs` between). Returns the record for STATE/mac-runs.json (without `cut`). Throws in
 * plain words when gh isn't signed in or a step fails.
 */
export function startMacRun({ root, dev, v, sha, gh = "gh", tries = 5, waitMs = 3000, pushMs = 120000, now = () => new Date().toISOString() }) {
  const auth = spawnSync(gh, ["auth", "status"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 });
  if (auth.error || auth.status !== 0) throw new Error(`gh isn't signed in (gh auth status: ${(auth.error?.message ?? (auth.stderr || auth.stdout || "").trim().split("\n")[0]) || "failed"}): run gh auth login, then ringmaster release ready ${v} again; no Cut was posted`);
  const branch = prepBranch(v), at = now();
  // never a prompt, never a hang: ready, the merge's release plan and the board's Release all wait on it (CodeRabbit on #137)
  const p = spawnSync("git", ["-C", root, "push", "-q", dev.remote, `+${sha}:refs/heads/${branch}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: pushMs, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (p.error || p.status !== 0) throw new Error(`git push ${dev.remote} ${branch} ${p.error?.code === "ETIMEDOUT" ? `timed out after ${Math.round(pushMs / 1000)} s` : `failed: ${(p.error?.message ?? (p.stderr || p.stdout || "")).trim()}`}; no Cut was posted`);
  const d = spawnSync(gh, ["workflow", "run", MAC_FILE, "--repo", dev.repo, "--ref", branch], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
  if (d.error || d.status !== 0) throw new Error(`gh workflow run ${MAC_FILE} on ${dev.repo} failed: ${(d.error?.message ?? (d.stderr || d.stdout || "").trim().split("\n")[0])}; no Cut was posted`);
  const rec = { repo: dev.repo, branch, sha, at };
  // newer gh prints the run's address; else it's found in the run list
  const m = runUrl(d.stdout) ?? runUrl(d.stderr);
  if (m) return { ...rec, id: Number(m[1]), url: m[0] };
  for (let i = 0; i < tries; i++) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    try { const r = macRun(gh, rec); if (r.id) return { ...rec, id: r.id, url: r.url }; } catch {}
  }
  return rec;
}

/** Recheck the shared budget before each read. A spawn timeout of 0 would wait forever. */
export function ghTimeout(ms, deadline = Infinity) {
  const left = Math.floor(deadline - Date.now());
  if (left < 1) throw new Error("check-in GitHub budget exhausted");
  return Math.min(ms, left);
}

/** A PR's checks, asked of GitHub. `ms`, gh's time limit: the check-in's reads pass a short one (T486 round 3). */
export function prChecks(gh, repo, pr, required = REQUIRED, ms = 30000, options) {
  const r = spawnSync(gh, ["pr", "checks", String(pr), "--repo", ghRepo(repo), "--json", "name,bucket,link"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ghTimeout(ms, options?.deadline) });
  if (r.error) throw new Error(`gh pr checks ${pr} failed (${r.error.message})`);
  let list = null;
  try { list = JSON.parse(r.stdout || "null"); } catch {}
  if (!Array.isArray(list)) {
    if (/no checks reported/i.test(r.stderr ?? "")) list = [];
    else throw new Error(`gh pr checks ${pr} failed: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
  }
  // Even an optional pending or failed job normally blocks a PR. Ignore only the disabled release check.
  if (options?.macCheck === false) {
    list = list.filter(c => c.name !== MAC_CHECK);
    required = required.filter(name => name !== MAC_CHECK);
  }
  if (options?.names?.length) {
    // gh pr checks mixes check runs and commit statuses. Replace only opted-in names
    // with the latest commit statuses for this exact head, even after Actions was disabled.
    const names = new Set(options.names);
    list = list.filter(c => !names.has(c.name));
    const statuses = spawnSync(gh, ["api", "--paginate", "--slurp", `repos/${ghRepo(repo)}/commits/${options.head}/status?per_page=100`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ghTimeout(ms, options?.deadline) });
    if (statuses.status !== 0) throw new Error(`couldn't read commit statuses for ${options.head} (${statuses.error?.message ?? statuses.stderr.trim()})`);
    for (const page of JSON.parse(statuses.stdout)) {
      for (const s of page.statuses) {
        if (!names.has(s.context)) continue;
        const bucket = s.state === "success" ? "pass" : ["error", "failure"].includes(s.state) ? "fail" : "pending";
        list.push({ name: s.context, bucket, link: s.target_url });
      }
    }
  }
  return checksState(list, required);
}

// A rerun can finish between polls. GitHub gives the new job a different link,
// even under the same workflow run. Row order is not part of the result.
export function publicResult(checks) {
  const failed = checks.failed.map(f => f.name).sort();
  const jobs = checks.failed.map(f => JSON.stringify([f.name, f.link])).sort();
  return { state: checks.state, failed, jobs };
}

/** prChecks's verdict on gh's list (T486). A name can have more than one run: "Private-data scan" runs from main's own
 *  workflow (pull_request_target) and from the PR's release-check.yml (which the PR can edit), and "Test suite" is the
 *  PC's status beside a skipped job. A required name passes only when every run of it that ran passed, and at least one
 *  did: a PR's run edited into a trivial pass never outvotes main's run failing or still going. A skipped run ran
 *  nothing and counts for neither side (the private repo's skipped "Test suite" job). A check named CodeRabbit is
 *  dropped first: advisory since T515, its run stuck queued held one project's PR for hours (T610). */
export function checksState(list, required = REQUIRED) {
  // CodeRabbit is advisory (T515): its check, in any bucket, never holds or fails a landing (T610, D-crgate)
  list = list.filter(c => String(c.name ?? "").trim().toLowerCase() !== "coderabbit");
  const failed = list.filter(c => c.bucket === "fail" || c.bucket === "cancel").map(c => ({ name: c.name, link: c.link ?? "" }));
  const pending = [...new Set(list.filter(c => c.bucket === "pending").map(c => c.name))];
  for (const n of required) {
    const ran = list.filter(c => c.name === n && c.bucket !== "skipping");
    if (!pending.includes(n) && !(ran.length && ran.every(c => c.bucket === "pass"))) pending.push(n);
  }
  return { state: failed.length ? "fail" : pending.length ? "pending" : "pass", failed, pending };
}

/**
 * Publish tag `tag` of repo `root` to public repo `repo` (see the header): one stage a run, each run picking up where the
 * last stopped. Returns { did: string[], hits: [], binaries, stage, pr?, checks? }; `stage`: "published" (tag and
 * release there), "opened" (the release PR is open, its checks to come), "pending" or "failed" (the PR's checks), or
 * "checked" (--dry). On a private name { did, hits, binaries } with nothing pushed; `binaries`: the binary files new or
 * changed since the public head (also logged). Throws when gh isn't installed or signed in, the tag is missing, the
 * public repo has a newer version, the version's PR was closed unmerged, `finish` finds no PR, or a git or gh step fails.
 * @param {{ root: string, tag: string, repo: string, author: { name: string, email: string }, notes: string,
 *   names: string[], work: string, gh?: string, title?: string, dry?: boolean, finish?: boolean,
 *   log?: (s: string) => void, check?: object }} o
 */
export function publish(o) {
  const wrong = publicRepoProblem(o.repo, o.root);
  if (wrong) throw new Error(`${wrong}: nothing was published`);
  const repo = addressOf(o.repo.trim());
  const { root, tag, author, notes, names, work, gh = "gh", title = tag, dry = false, finish = false, log = () => {} } = o;
  const did = [], R = ghRepo(repo), branch = branchOf(tag);
  const ghRun = (...a) => spawnSync(gh, a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 });
  const ghOk = (what, ...a) => {
    const r = ghRun(...a);
    if (r.status !== 0) throw new Error(`gh ${what} failed: ${(r.stderr || r.stdout || "").trim().split("\n")[0]}`);
    return r.stdout.trim();
  };
  const id = { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email };
  const env = { ...process.env, ...id, GIT_TERMINAL_PROMPT: "0" };
  // no hooks, no signing, whatever the machine's git config says
  const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
  // every push's check (T306): what a push sends (new commits' changes, messages and authors, a tag's message), every
  // private name included (no own-name pass for the public copy), the public author's address passing
  const check = () => o.check ?? optionsFor(root, undefined, { emails: [author.email], users: [author.name] });
  const asHits = (sent) => sent.map(h => ({ file: h.file, line: h.line, text: `${h.kind}${h.found ? ` "${h.found}"` : ""}: ${h.text}` }));
  const notesFile = () => { fs.mkdirSync(work, { recursive: true }); const f = path.join(work, "notes.md"); fs.writeFileSync(f, notes + "\n"); return f; };
  const done = (stage, extra = {}) => { fs.rmSync(work, { recursive: true, force: true }); return { did, hits: [], binaries: [], stage, ...extra }; };
  const freshClone = () => {
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true });
    const clone = path.resolve(work, "public");
    // from the empty folder: clone takes a folder here named like the address ("git@github.com:o/r") over the address
    execFileSync("git", ["clone", "-q", "--no-tags", "--branch", "main", "--", repo, clone], { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    return clone;
  };

  if (!dry) {
    const auth = ghRun("auth", "status");
    if (auth.error) throw new Error(`gh isn't installed (${auth.error.message}): install the GitHub CLI and sign in with \`gh auth login\`, then publish again`);
    if (auth.status !== 0) throw new Error("gh isn't signed in to GitHub: the designer runs `gh auth login`, then publish again");
  }
  let tree;
  try { tree = git(root, "rev-parse", "--verify", "-q", `refs/tags/${tag}^{tree}`); } catch { throw new Error(`there's no tag ${tag} here: only a tagged version publishes`); }
  // the release PR's required checks: the Mac install's too when the version has its workflow (T398)
  const config = projectPaths(root).config;
  const required = releaseRequired(root, tag, config);

  const remoteTag = git(root, "ls-remote", "--tags", "--", repo, `refs/tags/${tag}`) !== "";
  const hasRelease = () => ghRun("release", "view", tag, "--repo", R).status === 0;
  const makeRelease = () => {
    if (hasRelease()) return;
    ghOk(`release create ${tag}`, "release", "create", tag, "--repo", R, "--verify-tag", "--title", tag, "--notes-file", notesFile());
    did.push(`made the GitHub release ${tag}`);
  };
  if (remoteTag && !dry) {
    if (hasRelease()) { log(`${tag} is already published to ${repo} (its tag and its release): nothing to do`); return done("published"); }
    makeRelease();
    return done("published");
  }

  // the public code never goes back a version: a newer version tag there (on its head or anywhere) refuses this one
  if (!remoteTag) {
    const tags = git(root, "ls-remote", "--tags", "--", repo).split("\n").map(l => l.split(/\s+/)).filter(([h, r]) => r && !r.endsWith("^{}"));
    const ahead = tags.map(([h, r]) => ({ h, t: r.replace(/^refs\/tags\//, "") })).filter(x => newer(x.t, tag));
    if (ahead.length) {
      const top = ahead.sort((a, b) => (newer(a.t, b.t) ? -1 : 1))[0].t;
      throw new Error(`the public repo already has ${top}, newer than ${tag}: the public code never goes back a version, so ${tag} isn't published`);
    }
  }

  // the tag on the public repo, at `commit` (the merged PR's merge commit, or main's head when it already held the
  // tree), checked as every push is, then its release; only on the version's own tree (main moved under the merge, or
  // a hand push, and it isn't the version any more)
  const tagAt = (commit, why) => {
    const clone = freshClone();
    if (spawnSync("git", ["-C", clone, "cat-file", "-e", `${commit}^{commit}`]).status !== 0) git(clone, "fetch", "-q", "origin", commit);
    const at = git(clone, "rev-parse", `${commit}^{tree}`);
    if (at !== tree) throw new Error(`${commit.slice(0, 10)} on the public main doesn't hold ${tag}'s tree (${at.slice(0, 10)} for ${tree.slice(0, 10)}; main moved, or something was pushed by hand): ${tag} isn't tagged or released there; look at the public main, the fix goes out in the next version`);
    git(clone, "tag", "-a", tag, commit, "-m", `${tag}\n\n${notes}`);
    const sent = checkPush(clone, "origin", [{ localRef: `refs/tags/${tag}`, localSha: git(clone, "rev-parse", `refs/tags/${tag}`), remoteRef: `refs/tags/${tag}`, remoteSha: "0" }], check());
    if (sent.length) return { did, hits: asHits(sent), binaries: [] };
    git(clone, "push", "-q", "origin", `refs/tags/${tag}:refs/tags/${tag}`);
    did.push(why);
    makeRelease();
    return done("published");
  };

  // the version's release PR (T309), when there is one: the newest for its branch
  let pr = null;
  if (!dry) {
    const list = JSON.parse(ghOk("pr list", "pr", "list", "--repo", R, "--head", branch, "--base", "main", "--state", "all", "--json", "number,state,url,headRefOid,mergeCommit") || "[]");
    pr = list.sort((a, b) => b.number - a.number)[0] ?? null;
  }
  if (pr?.state === "MERGED") return tagAt(pr.mergeCommit?.oid, `tagged ${tag} on the public main at PR #${pr.number}'s merge`);
  if (pr?.state === "CLOSED") throw new Error(`${tag}'s release PR #${pr.number} was closed without merging (${pr.url}): ${tag} isn't published; its fix goes out in the next version`);
  if (pr?.state === "OPEN") {
    const checks = prChecks(gh, repo, pr.number, required, undefined, { macCheck: config.macCheck });
    if (checks.state === "pending") { log(`${tag}: PR #${pr.number}'s checks are still running (${pr.url})`); return done("pending", { pr, checks }); }
    if (checks.state === "fail") return done("failed", { pr, checks });
    // only the version's own tree is merged: the branch's head (the one the checks passed on) holds the tag's tree
    const clone = freshClone();
    git(clone, "fetch", "-q", "origin", `refs/heads/${branch}`);
    const got = git(clone, "rev-parse", "FETCH_HEAD"), at = git(clone, "rev-parse", "FETCH_HEAD^{tree}");
    if (got !== pr.headRefOid || at !== tree) throw new Error(`${branch}'s head ${(pr.headRefOid ?? "").slice(0, 10)} isn't ${tag}'s snapshot (its tree ${at.slice(0, 10)} for ${tree.slice(0, 10)}; something was pushed to it by hand): nothing merged; close PR #${pr.number} (${pr.url}), and ${tag}'s fix goes out in the next version`);
    // and main hasn't moved since the branch was cut from it: a merge would bring main's new commits too, so main's tree
    // wouldn't be the version's (tagAt refuses that too, but only after the merge)
    if (spawnSync("git", ["-C", clone, "merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"]).status !== 0) throw new Error(`the public main moved since ${branch} was cut from it (main ${git(clone, "rev-parse", "--short=10", "HEAD")} isn't in ${branch}'s history): nothing merged, as the merge wouldn't be ${tag}'s tree; look at the public main, close PR #${pr.number} (${pr.url}), and ${tag} goes out in the next version`);
    // green: merge it as a merge commit, the public author its author, only at the head the checks passed on
    ghOk(`pr merge ${pr.number}`, "pr", "merge", String(pr.number), "--repo", R, "--merge", "--match-head-commit", pr.headRefOid,
      "--author-email", author.email, "--subject", title, "--body-file", notesFile());
    did.push(`merged ${tag}'s release PR #${pr.number} into the public main (its checks passed)`);
    const merged = JSON.parse(ghOk(`pr view ${pr.number}`, "pr", "view", String(pr.number), "--repo", R, "--json", "state,mergeCommit"));
    if (merged.state !== "MERGED" || !merged.mergeCommit?.oid) throw new Error(`PR #${pr.number} reads ${merged.state} after the merge: publish ${tag} again to tag it once it's merged`);
    return tagAt(merged.mergeCommit.oid, `tagged ${tag} on the public main at the merge`);
  }
  if (finish) throw new Error(`${tag} has no release PR on ${R} yet: \`ringmaster release publish ${tag}\` opens it`);

  // the snapshot: the tag's tracked tree, in a fresh clone of the public main
  const clone = freshClone();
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

  // main already holds the tree: nothing for a PR to bring, so the tag goes on main's head
  const same = head && git(clone, "rev-parse", "HEAD^{tree}") === tree;
  if (!same) git(clone, "commit", "-q", "-m", `${title}\n\n${notes}`);
  git(clone, "tag", "-a", tag, "-m", `${tag}\n\n${notes}`);
  const sent = checkPush(clone, "origin", [
    { localRef: "HEAD", localSha: git(clone, "rev-parse", "HEAD"), remoteRef: same ? `refs/tags/${tag}` : `refs/heads/${branch}`, remoteSha: head || "0" },
    { localRef: `refs/tags/${tag}`, localSha: git(clone, "rev-parse", `refs/tags/${tag}`), remoteRef: `refs/tags/${tag}`, remoteSha: "0" },
  ], check());
  if (sent.length) return { did, hits: asHits(sent), binaries };
  if (dry) { log(`${tag}: the snapshot is ${tag}'s tree and holds no private data; nothing pushed (--dry)`); fs.rmSync(work, { recursive: true, force: true }); return { did, hits, binaries, stage: "checked" }; }
  if (same) return { ...tagAt(head, `tagged the public main ${tag} (it already held ${tag}'s tree)`), binaries };

  // the release branch (ours alone: a rerun before its PR replaces it), then the PR to main with the notes
  git(clone, "push", "-q", "--force", "origin", `HEAD:refs/heads/${branch}`);
  did.push(`pushed ${tag}'s snapshot to ${branch} on the public repo`);
  const url = ghOk(`pr create for ${tag}`, "pr", "create", "--repo", R, "--base", "main", "--head", branch, "--title", title, "--body-file", notesFile()).split("\n").pop();
  did.push(`opened ${tag}'s release PR to main: ${url}`);
  const opened = JSON.parse(ghOk("pr list", "pr", "list", "--repo", R, "--head", branch, "--base", "main", "--state", "open", "--json", "number,state,url,headRefOid") || "[]")[0] ?? { url };
  // an older version's PR still open (its checks failed) is superseded by this one: closed, saying so
  const open = JSON.parse(ghOk("pr list", "pr", "list", "--repo", R, "--base", "main", "--state", "open", "--json", "number,headRefName") || "[]");
  for (const p of open) {
    const v = /^release\/(v\d+\.\d+\.\d+)$/.exec(p.headRefName ?? "")?.[1];
    if (!v || !newer(tag, v)) continue;
    ghOk(`pr close ${p.number}`, "pr", "close", String(p.number), "--repo", R, "--delete-branch", "--comment", `Superseded by ${tag} (${url}): ${v} isn't published; its fixes go out in ${tag}.`);
    did.push(`closed ${v}'s release PR #${p.number}: superseded by ${tag}`);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return { did, hits, binaries, stage: "opened", pr: opened };
}
