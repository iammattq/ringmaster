// Put it on GitHub, on the board's Add a project (T1069): a new private repo for a project with no remote, and what is saved
// in it uploaded, through the `gh` that is signed in on this computer. It is looked at first; the press makes the repo and
// uploads the very commit that was looked at. Like a save (save.mjs) it runs in a node of its own.
//
// Nothing in the project's own settings has a say in where the upload goes or what runs: Git uploads from an empty folder
// of its own, which only borrows the project's objects, so the repo's hooks, sign-in helpers, address rewrites and ssh
// command aren't there to be read. The push check (T306, core/pre-push.mjs) runs from that folder too, on that commit and
// all before it, before the press and again at it. The names, addresses, paths and computers it finds are listed, and the
// press sends back those it lets through (T1075), which are kept for later pushes to that repo; a secret always stops it.
// None of what it finds goes in the log. Git asks gh for the sign-in itself: no token passes through here, and
// what could print one (a trace, gh's debug output) is off.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MACHINE, projectPaths, stateFor } from "../paths.mjs";
import { canPass, checkPush, everyFind, keepPassed, optionsFor, passedIn, passKey } from "../pre-push.mjs";
import { mask } from "../private-check.mjs";
import { isMain, readJson } from "../queue-lib.mjs";
import { installCommand, packageManager } from "./checks.mjs";
import { apart, LARGE, plain, POINTS, repoAt, Said, secretBytes, secretName, show, TIMEOUT, TOO_LARGE, walk, withConfig } from "./save.mjs";

const SELF = fileURLToPath(import.meta.url), HOST = "github.com";
const ASK = 60_000;
/** What an upload gets: up to a minute before this process is ended (save.mjs), so that Git never outlives it. */
const uploadTime = () => Math.max(ASK, Math.round(TIMEOUT - ASK - performance.now()));

/**
 * What putting the project at `root` on GitHub would do (GitHubLook, core/setup/folders.d.ts), or with `press` ({ name,
 * account, head, anyway? }, as that said them) does it (GitHubDone). It never uploads to a repo that was there before, and never to
 * one that isn't private. If the account or what is saved changed since, it does nothing and says how things are now.
 */
export const putOnGitHub = (root, press, { env = process.env, log = console.error } = {}) =>
  apart(SELF, { root, press }, env, (why) => { log(`board: ${path.basename(root)} isn't on GitHub: ${why}`); return "That couldn’t be done: the board’s log says why"; }, (said) => log(`board: putting ${path.basename(root)} on GitHub: ${said}`));

// ---- in that process, where waiting is fine

const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_TRACE.*|GIT_CURL_VERBOSE|GIT_REDACT_COOKIES|GH_(DEBUG|HOST|REPO|FORCE_TTY)|DEBUG|CLICOLOR_FORCE)$/.test(k)));
const GH = ENV.RINGMASTER_GH || "gh";
// Git runs this through its own sh, for github.com only. The text is always the same: which gh comes from the environment
const HELPER = '!"$RINGMASTER_GH" auth git-credential';
let asked = "", finds; // the project, and what the push check finds in a line: with its own name let through, once that is known
/** A line for the log, without what the push check would find in it: those are for the page alone. */
function note(text) {
  let line = plain(text);
  try {
    finds ??= everyFind(optionsFor(asked, MACHINE));
    for (const { found } of finds(line).filter((f) => !f.secret).sort((a, b) => b.found.length - a.found.length)) line = line.split(found).join("****");
    line = mask(line);
    if (finds(line).some((f) => f.secret)) line = "a line with what looks like a password was left out";
  } catch { line = "a line that couldn't be checked for private things was left out"; }
  console.error(line);
}

/** gh's API: { body, http } (http: 0 when it went well). Without gh, or with no sign-in, it throws what to do (`missing`). */
function api(tmp, ...args) {
  const r = spawnSync(GH, ["api", "--hostname", HOST, ...args], { cwd: tmp, env: { ...ENV, GH_HOST: HOST, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" }, input: "", encoding: "utf8", timeout: ASK, maxBuffer: 1 << 24 });
  if (r.error?.code === "ENOENT") {
    const pm = process.platform === "darwin" ? "brew" : packageManager((() => { try { return fs.readFileSync("/etc/os-release", "utf8"); } catch { return ""; } })());
    throw new Said("", { missing: { why: `GitHub’s own command, gh, isn’t on this computer.${pm ? "" : " Get it from cli.github.com, then sign in"}`, commands: [...(pm ? [installCommand(pm, pm === "pacman" ? "github-cli" : "gh")] : []), "gh auth login"] } });
  }
  const http = r.status === 0 ? 0 : Number(/\(HTTP (\d{3})\)/.exec(r.stderr ?? "")?.[1]) || -1;
  if (r.status === 4 || http === 401) throw new Said("", { missing: { why: "gh isn’t signed in to GitHub on this computer.", commands: ["gh auth login"] } });
  let body = null;
  try { body = JSON.parse(r.stdout); } catch {}
  if (http > 0) return { body, http };
  if (http || !body) { note(`gh ${args[0] === "-X" ? args[2] : args[0]}: ${r.error?.message ?? (r.stderr.trim().split("\n")[0] || "no answer it could read")}`); throw new Said("GitHub isn’t answering. Try again in a moment"); }
  return { body, http };
}

/** An empty repo in `tmp` that borrows the project's objects, for a git with none of the project's settings:
 *  (args, { input?, may?, timeout? }) → { out, err, code }, latin1. */
function borrow({ git, dot }, tmp) {
  if (git(["rev-parse", "--show-object-format"]).out.trim() !== "sha1") throw new Said("GitHub doesn’t take repos of this kind yet (SHA-256)");
  if (fs.existsSync(path.join(dot, "shallow"))) throw new Said("Only the latest part of its history is on this computer, so it can’t go to GitHub from here");
  const dir = path.join(tmp, "up.git");
  const env = {
    ...withConfig(ENV, [["core.hooksPath", "/dev/null"], ["core.fsmonitor", "false"], ["safe.bareRepository", "all"], ["http.followRedirects", "false"], ["credential.interactive", "false"], [`credential.https://${HOST}.helper`, ""], [`credential.https://${HOST}.helper`, HELPER]]),
    RINGMASTER_GH: GH, GIT_ALLOW_PROTOCOL: "https:ssh:file", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS_REQUIRE: "never", LC_ALL: "C",
  };
  const up = (args, { input = "", may = [], timeout } = {}) => {
    const r = spawnSync("git", args, { cwd: tmp, env: args[0] === "init" ? env : { ...env, GIT_DIR: dir }, input, encoding: "latin1", maxBuffer: 1 << 29, timeout });
    if ((r.error || r.status !== 0) && !may.includes("any")) throw new Error(`git ${args[0]}: ${r.error?.message ?? r.stderr.trim().split("\n")[0]}`);
    return { out: r.stdout ?? "", err: r.stderr ?? "", code: r.status ?? -1 };
  };
  up(["init", "-q", "--bare", "--object-format=sha1", "--template=", dir]);
  fs.mkdirSync(path.join(dir, "objects/info"), { recursive: true });
  fs.writeFileSync(path.join(dir, "objects/info/alternates"), `"${path.join(dot, "objects").replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"\n`);
  return Object.assign(up, { dir, env });
}

const PARTS = { "(author)": "A commit’s author", "(committer)": "Who made a commit", "(message)": "A commit’s message" };
/** What the push check finds in `head` and all before it, for a push to `address`. `stops`: what stops it for good, [{ name, why, commit, line?, n }], a
 *  row for each file and kind, and never the thing. `found`: what a press can let through, [{ kind, value, n, files, where }], each once however it's written, but for
 *  `passes` (passKeys), let through before. */
function stopped({ git, root }, up, head, address, passes) {
  // as the push will be once the project has the remote: its own name in its own repo is no secret
  Object.assign(process.env, withConfig(git.env, [["remote.origin.url", address]]));
  const options = optionsFor(root, MACHINE, {}, address);
  finds = everyFind(options);
  for (const k of Object.keys(process.env)) if (!(k in up.env)) delete process.env[k];
  Object.assign(process.env, up.env);
  const rows = new Map(), found = new Map();
  for (const h of checkPush(up.dir, "", [{ localRef: "HEAD", localSha: head, remoteRef: "", remoteSha: "0" }], options, passes)) {
    const part = Object.hasOwn(PARTS, h.file), at = { name: part ? PARTS[h.file] : mask(plain(h.file)), commit: h.commit, ...(h.line && !part && { line: h.line }) }, it = { kind: h.kind, value: h.found };
    if (canPass(it)) {
      const key = passKey(it), row = found.get(key) ?? { ...it, n: 0, in: new Set(), where: null };
      row.n++;
      // a file is the better example: it can be opened
      if (!row.where || (!part && !row.in.size)) row.where = at;
      if (!part) row.in.add(h.file);
      found.set(key, row);
      continue;
    }
    const key = `${h.file}\0${h.kind}`, row = rows.get(key);
    if (row) row.n++;
    else rows.set(key, { ...at, file: h.file, why: `has what looks like a ${/^secret/.test(h.kind) ? "password or key" : h.kind}`, n: 1 });
  }
  return { stops: [...rows.values()], found: [...found.values()].map(({ in: files, ...row }) => ({ ...row, files: files.size })) };
}

/** Calls `each` with every one of `files` ({ sha, size }) and its bytes. */
function readEach(up, files, each) {
  for (let i = 0; i < files.length;) {
    const some = [];
    for (let n = 0; i < files.length && n < 32e6; i++) { some.push(files[i]); n += files[i].size + 100; }
    const { out } = up(["cat-file", "--batch"], { input: some.map((f) => `${f.sha}\n`).join("") });
    let at = 0;
    for (const f of some) {
      at = out.indexOf("\n", at) + 1;
      each(f, Buffer.from(out.slice(at, at + f.size), "latin1"));
      at += f.size + 1;
    }
  }
}
// what Git LFS leaves in Git in place of a file
const POINTER = /^version https:\/\/(?:git-lfs|hawser)\.github\.com\/spec\/v1\n(?:ext-.*\n)*oid sha256:[0-9a-f]{64}\nsize (\d+)\n/;

/** Files saved in `head` or before it that look like a secret or are very big, or that Git LFS keeps: [{ name, size?, why, old?, tooLarge?, lfs? }].
 *  `old`: not in the folder as it's saved now. `skip`: names already told of. GitHub refuses an upload with one that is `tooLarge`, or `lfs` without what LFS
 *  keeps, which nothing here sends. */
function pointed(up, head, skip) {
  const now = up(["ls-tree", "-r", "-z", "-l", head]).out.split("\0").filter(Boolean).map((l) => /^(\d+) (\w+) (\w+) +(\d+|-)\t(.*)$/s.exec(l)).map(([, mode, type, sha, size, p]) => ({ p, sha, size: Number(size) || 0, file: type === "blob" && mode !== "120000" }));
  const why = new Map(now.filter((f) => f.file).map((f) => [f, secretName(f.p)])), read = now.filter((f) => f.file && f.size > 0 && f.size < LARGE);
  readEach(up, read, (f, buf) => why.set(f, secretBytes(f.p, buf) || why.get(f)));
  const points = [], big = (size) => (size > TOO_LARGE ? { size, tooLarge: true, why: "it’s too big for GitHub, which takes files up to 100 MB" } : { size, why: "it’s very big" });
  for (const f of now) if (f.file && f.size >= LARGE) points.push({ name: show(f.p), ...big(f.size) }); else if (why.get(f)) points.push({ name: show(f.p), size: f.size, why: why.get(f) });
  const here = new Set(now.map((f) => f.p)), shas = new Set(now.map((f) => f.sha));
  const old = new Set(up(["log", "-z", "--name-only", "--format=", "--no-renames", "--diff-filter=d", "--diff-merges=first-parent", head]).out.split("\0").map((p) => p.replace(/^\n/, "")).filter((p) => p && !here.has(p) && secretName(p)));
  for (const p of old) points.push({ name: show(p), why: secretName(p), old: true });
  const every = up(["rev-list", "--objects", head]).out, small = [], lfs = new Map();
  for (const l of up(["cat-file", "--batch-check=%(objecttype) %(objectsize) %(objectname) %(rest)"], { input: every }).out.split("\n")) {
    const [, size, sha, p] = /^blob (\d+) (\w+) (.*)$/.exec(l) ?? [];
    if (Number(size) > 100 && Number(size) < 1024) small.push({ p, sha, size: Number(size) });
    if (Number(size) >= LARGE && !shas.has(sha)) points.push({ name: show(p), ...big(Number(size)), old: true });
  }
  readEach(up, small, ({ p, sha }, buf) => {
    const size = POINTER.exec(buf.toString("latin1"))?.[1], old = !shas.has(sha);
    if (size && (!lfs.has(p) || !old)) lfs.set(p, { name: show(p), size: Number(size), lfs: true, why: "Git LFS keeps what’s in it", ...(old && { old }) });
  });
  points.push(...lfs.values());
  const stops = (p) => !!(p.tooLarge || p.lfs);
  return points.filter((p) => stops(p) || !skip.has(p.name)).sort((a, b) => stops(b) - stops(a));
}

/** A repo's name from a folder's. */
export const repoName = (folder) => folder.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").replace(/(\.(git|wiki))+$/i, "").slice(0, 100).replace(/^\.*$/, "") || "project";
const nameWrong = (name) => (typeof name !== "string" || !/^[\w.-]{1,100}$/.test(name) || /^\.+$|\.(git|wiki)$/i.test(name) ? "A repo’s name can have letters, numbers, dashes, dots and underscores, and no spaces" : "");
const address = (full) => `https://${HOST}/${full}`;

/** The repo made for this project by a press whose upload failed: { id, owner, name, root }, or null. */
const madeFile = (root) => path.join(stateFor(projectPaths(root).name), "github.json");
function madeFor(root, owner) {
  const m = readJson(madeFile(root), null);
  return m?.root === root && m.owner === owner && Number.isInteger(m.id) && !nameWrong(m.name) ? m : null;
}
/** Forgets a repo that is no longer the one made here, and what was let through for it. */
function forget({ root }) {
  fs.rmSync(madeFile(root), { force: true });
  keepPassed(root, "");
}

/** How things are: what the page is told (GitHubLook), and what an upload needs. `named`: the repo's name, when it was chosen. */
function look(root, tmp, named) {
  const repo = repoAt(root), { git, branch, head } = repo;
  if (git(["remote"]).out.trim()) return { told: { ok: true, remote: true } };
  const { body, http } = api(tmp, "user"), account = String(body?.login ?? "");
  if (http) throw new Said("GitHub isn’t answering. Try again in a moment");
  if (!/^[\w-]{1,100}$/.test(account)) throw new Error("gh didn't say whose account it is");
  const unsaved = walk(repo, path.join(tmp, "index")).items.length, made = madeFor(root, account), name = made?.name ?? named ?? repoName(path.basename(root));
  const told = { ok: true, account, name, branch: show(branch.slice(11)), head, unsaved, files: 0, stops: [], found: [], points: [], ...(made && { made: { name: `${account}/${name}`, url: address(`${account}/${name}`) } }) };
  if (!head) return { repo, told, made };
  const before = made ? passedIn(root, `${account}/${name}`) : [];
  const up = borrow(repo, tmp), { stops, found } = stopped(repo, up, head, address(`${account}/${name}`), new Set(before.map(passKey))), points = pointed(up, head, new Set(stops.map((s) => plain(s.file))));
  Object.assign(told, {
    files: up(["ls-tree", "-r", "-z", "--name-only", head]).out.split("\0").length - 1,
    stops: stops.slice(0, POINTS).map(({ file: _, ...s }) => s), ...(stops.length > POINTS && { moreStops: stops.length - POINTS }),
    found, // all of them: a press lets through only what was shown
    points: points.slice(0, POINTS), ...(points.length > POINTS && { morePoints: points.length - POINTS }), ...(points.some((p) => p.tooLarge) && { tooLarge: true }), ...(points.some((p) => p.lfs) && { lfs: true }),
  });
  return { repo, up, told, made, before };
}

/** Makes the repo: { id, owner, name, root }. One that GitHub didn't make just now, privately, in this account, is never used. */
function make(root, tmp, account, name) {
  const { body, http } = api(tmp, "-X", "POST", "user/repos", "-f", `name=${name}`, "-F", "private=true");
  const errors = JSON.stringify(body?.errors ?? "");
  if (http === 422 && /already exists/i.test(errors)) throw new Said(`${account} already has a repo called ${name} on GitHub, and nothing was uploaded to it. Pick another name`, { taken: true });
  if (http) {
    note(`gh user/repos: HTTP ${http}: ${body?.message ?? ""} ${errors}`);
    throw new Said(http === 403 || http === 404 ? "GitHub doesn’t let this sign-in make a repo. Run this, then try again" : http === 422 ? "GitHub didn’t take that name. Pick another" : "GitHub couldn’t make the repo. Try again in a moment", http === 403 || http === 404 ? { command: `gh auth refresh -h ${HOST} -s repo` } : {});
  }
  if (!Number.isInteger(body.id) || String(body.full_name).toLowerCase() !== `${account}/${name}`.toLowerCase()) throw new Error("GitHub answered with another repo than the one asked for");
  if (body.private !== true) throw new Said(`GitHub made ${body.full_name}, but not as a private repo, so nothing was uploaded. Its settings on GitHub are where to change or delete it`);
  const made = { id: body.id, owner: account, name: body.full_name.split("/")[1], root }, file = madeFile(root);
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(made), { mode: 0o600 }); } catch (e) { note(`the repo made on GitHub wasn't noted down: ${e.message}`); }
  return made;
}
/** That the repo made before is still the one: private, and this account's. */
function still(tmp, made) {
  const { body, http } = api(tmp, `repositories/${made.id}`), full = `${made.owner}/${made.name}`;
  if (http === 404) { forget(made); throw new Said(`${full} isn’t on GitHub any more. Try again to make a new one`, { forget: true }); }
  if (http) throw new Said("GitHub isn’t answering. Try again in a moment");
  if (body.id !== made.id || body.private !== true || String(body.full_name).toLowerCase() !== full.toLowerCase()) {
    forget(made);
    throw new Said(`${full} has changed on GitHub since it was made: it was renamed, or isn’t private. Nothing was uploaded. Try again to make a new one`, { forget: true });
  }
}

/** Makes the repo, or takes the one a press before this made, and uploads what was looked at. */
function put(root, tmp, { name, account, head, anyway = [] }) {
  const wrong = nameWrong(name);
  if (wrong) return { ok: false, error: wrong };
  const { repo, up, told, made, before } = look(root, tmp, name);
  if (told.remote || !told.head || told.account !== account || told.head !== head || told.stops.length || told.tooLarge || told.lfs) return { ...told, changed: true };
  // each thing found has to be one the page showed and sent back; a press that names anything else lets nothing through
  const yes = Array.isArray(anyway) && anyway.every(canPass) ? new Set(anyway.map(passKey)) : null;
  if (!yes || told.found.some((f) => !yes.has(passKey(f)))) return { ...told, changed: true };
  if (made) still(tmp, made);
  const it = made ?? make(root, tmp, account, name), full = `${it.owner}/${it.name}`, url = address(full), there = { made: { name: full, url } };
  // before the upload, so that a try after one that failed doesn't ask again
  try { keepPassed(root, full, [...before, ...told.found]); } catch (e) { note(`what was let through wasn't kept, so a later push stops for it: ${e.message}`); }
  const r = up(["push", "--porcelain", "--no-follow-tags", "--no-signed", "--recurse-submodules=no", `${url}.git`, `${head}:${repo.branch}`], { may: ["any"], timeout: uploadTime() });
  if (r.code !== 0) {
    const said = r.err.split("\n").filter((l) => /^(remote|error|fatal|ssh|!)\b|rejected/i.test(l)).slice(0, 8);
    note(`the upload to GitHub failed (${r.code}):`);
    for (const l of said) note(`  ${show(l)}`);
    if (/without [`'"]?workflow[`'"]? scope/i.test(r.err)) throw new Said(`${full} was made, but GitHub didn’t take the files: this sign-in can’t send GitHub Actions workflows, and there are some here. Run this, then try again`, { ...there, command: `gh auth refresh -h ${HOST} -s workflow` });
    if (/^remote:.*(push protection|cannot contain secrets)/im.test(r.err)) throw new Said(`${full} was made, but GitHub didn’t take the files: it found what looks like a password or key in them. The board’s log says where`, there);
    throw new Said(`${full} was made, but the upload didn’t finish: the board’s log says why`, there);
  }
  try {
    const { git, branch } = repo, short = branch.slice(11);
    // the way gh was told to talk to GitHub, so that later pushes use the sign-in the person set up
    const ssh = spawnSync(GH, ["config", "get", "git_protocol", "--host", HOST], { cwd: tmp, env: ENV, input: "", encoding: "utf8", timeout: ASK }).stdout?.trim() === "ssh";
    git(["update-ref", `refs/remotes/origin/${short}`, head]);
    git(["config", "--local", `branch.${short}.remote`, "origin"]);
    git(["config", "--local", `branch.${short}.merge`, branch]);
    // last: settings the folder keeps for once it has a remote (includeIf hasconfig) could name a hook that isn't turned off
    git(["remote", "add", "origin", ssh ? `git@${HOST}:${full}.git` : `${url}.git`]);
  } catch (e) {
    note(e.message);
    throw new Said(`Your files are at ${full}, but the folder here couldn’t be linked to it: the board’s log says why`, there);
  }
  fs.rmSync(madeFile(root), { force: true });
  return { ok: true, done: { name: full, url }, unsaved: told.unsaved };
}

/** The reply to `ask` ({ root, press? }), in this process. */
function answer({ root, press }) {
  asked = root;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-github-"));
  try { return press ? put(root, tmp, press) : look(root, tmp).told; } catch (e) {
    if (!(e instanceof Said)) throw e;
    return e.more.missing ? { ok: true, missing: e.more.missing } : { ok: false, error: e.message, ...e.more };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

if (isMain(import.meta.url) && process.argv[2] === "run") {
  try { process.stdout.write(JSON.stringify(answer(JSON.parse(fs.readFileSync(0, "utf8"))))); }
  catch (e) { note(String(e?.message ?? e).split("\n")[0]); process.exitCode = 1; }
}
