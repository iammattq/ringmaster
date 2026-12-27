// Save my files, on the board's Add a project (T1069): what a folder new to Git has in it that isn't saved, and one commit of
// exactly that. A press lists first; the next one saves only if nothing changed in between. Nothing of the person's is
// changed or staged by a list: Git works on an index of its own, in a temporary folder.
//
// The work runs in a node of its own (this file, started by itself), so the board answers meanwhile. No run goes through a
// shell, and none starts what the repo's own settings name: no hooks, and none of its filters (as tree-git.mjs, T973). What
// is in a file never leaves that process: only its name, its size and why it's pointed out.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checker, isBinary, SECRETS } from "../private-check.mjs";
import { isMain } from "../queue-lib.mjs";
import { kindOf } from "./folders.mjs";

const SELF = fileURLToPath(import.meta.url), RULES = fileURLToPath(new URL("../rule-guard.mjs", import.meta.url));
export const LARGE = 50e6, TOO_LARGE = 100 * 2 ** 20; // GitHub warns at 50 MB and refuses a file over 100 MiB
export const POINTS = 200;
const FOLDERS = 40; // the most a page is sent of each
export const TIMEOUT = 15 * 60_000;

/** Words for the person: every other error is only logged. `more` goes with them in the reply. */
export class Said extends Error { constructor(words, more = {}) { super(words); this.more = more; } }

/**
 * What saving would take in the project at `root`: { ok, seen, files, size, gone, folders: [{ folder, files, size }],
 * moreFolders?, points: [{ i, name, size, why, secret?, large?, tooLarge?, tracked? }], morePoints?, not: [{ name, why }] }, or { ok: false, error }.
 * `folders`: "" for the files that are in none. `points`: a secret one, and one too big for GitHub, is left out unless it is
 * taken by its `i`. `not`: what is never saved. With `press` ({ seen, take?, leave? }, `i`s of `points`) it saves that list:
 * { ok, saved: { files, gone, size, ignore? }, out: [name], ignored, still?: [name], not } (`ignore`: .gitignore was all there
 * was to save); files that changed since come back as a new list, with `changed`.
 */
export const saveFiles = (root, press, { env = process.env, log = console.error } = {}) =>
  apart(SELF, { root, press }, env, (why) => { log(`board: the files of ${path.basename(root)} weren't saved: ${why}`); return "Your files couldn’t be saved: the board’s log says why"; });

/** Runs `ask` in a node of its own, the file `self`: its reply. `words` logs why it failed and says it for the page; `heard` gets what a run
 *  that did reply had to say for the log. */
export function apart(self, ask, env, words, heard = () => {}) {
  return new Promise((done) => {
    const failed = (why) => done({ ok: false, error: words(why) });
    const child = spawn(process.execPath, [self, "run"], { env, stdio: ["pipe", "pipe", "pipe"], timeout: TIMEOUT });
    let out = "", err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
    child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-2000); });
    child.stdin.on("error", () => {}); // it ended before it read: "close" says so
    child.on("error", (e) => failed(e.message));
    child.on("close", (code, signal) => { try { const r = JSON.parse(out); if (err.trim()) heard(err.trim()); done(r); } catch { failed(err.trim().split("\n")[0] || `it ended with ${signal ?? code}`); } });
    child.stdin.end(JSON.stringify(ask));
  });
}

// ---- in that process, where waiting is fine

// Git gives and takes a path as bytes, so one is kept as latin1 here, a character a byte, and only shown as UTF-8.
export const bytes = (p) => Buffer.from(p, "latin1");
export const plain = (s) => s.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "\u{fffd}");
export const show = (p) => plain(bytes(p).toString("utf8"));

// submodule.recurse: it starts a second Git in a repo inside this one, by that repo's own settings
const ELSEWHERE = "Its Git files aren’t in the usual place, so Ringmaster can’t save in it";
const OFF = [["core.fsmonitor", "false"], ["core.hooksPath", "/dev/null"], ["core.splitIndex", "false"], ["core.safecrlf", "false"], ["submodule.recurse", "false"], ["user.useConfigOnly", "true"]];
/** `env` with settings for Git, [[key, value]], that go over every file's; and without what points Git at another repo. */
export function withConfig(env, pairs) {
  const all = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|REFERENCE_BACKEND)$/.test(k)));
  let n = Number(all.GIT_CONFIG_COUNT) || 0;
  for (const [k, v] of pairs) { all[`GIT_CONFIG_KEY_${n}`] = k; all[`GIT_CONFIG_VALUE_${n++}`] = v; }
  return { ...all, GIT_CONFIG_COUNT: String(n) };
}
/** Git in the project at `root`, by its own .git and folder whatever its settings say: (args, { input?, index?, may? }) → { out, err, code },
 *  latin1. It throws on a code other than 0 and `may`. The filters and hooks that the repo's own settings name are off; the person's own stay. `git.filters`: those filters' names. `git.env`: what turns them off,
 *  for another program that runs Git there. */
export function gitFor(root) {
  let env = { ...withConfig(process.env, OFF), GIT_DIR: path.join(root, ".git"), GIT_WORK_TREE: root, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none", LC_ALL: "C" };
  const git = (args, { input, index, may = [] } = {}) => {
    const r = spawnSync("git", ["--no-optional-locks", ...args], { cwd: root, env: index ? { ...env, GIT_INDEX_FILE: index } : env, input: input === undefined ? "" : bytes(input), encoding: "latin1", maxBuffer: 1 << 29 });
    if (r.error) throw new Error(`git ${args.find((a) => a[0] !== "-")}: ${r.error.message}`);
    if (r.status !== 0 && !may.includes(r.status)) throw new Error(`git ${args.find((a) => a[0] !== "-")}: ${show(r.stderr.trim().split("\n")[0]) || `it ended with ${r.signal ?? r.status}`}`);
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const set = git(["config", "-z", "--show-scope", "--name-only", "--get-regexp", "^(filter|hook|lfs|extensions)\\."], { may: [1] }).out.split("\0"), named = new Map();
  // it can keep the branches and their logs in another folder, where a link could take a write anywhere
  if (set.includes("extensions.refstorage") && !git(["config", "-z", "--get-all", "extensions.refstorage"]).out.split("\0").every((v) => /^(files|reftable)?$/i.test(v))) throw new Said(ELSEWHERE);
  for (let i = 0; i + 1 < set.length; i += 2) {
    if (/^(local|worktree)$/.test(set[i]) && /^lfs\.extension\./i.test(set[i + 1])) throw new Said("Its Git settings name a command for Git LFS to run, so Ringmaster won’t run Git there"); // the person's own LFS filter would run it
    const [, kind, name] = /^(filter|hook)\.(.*)\.[^.]*$/s.exec(set[i + 1]) ?? [];
    if (!kind || !/^(local|worktree)$/.test(set[i])) continue; // a name can be empty, and Git runs that one too
    if (Buffer.compare(Buffer.from(bytes(name).toString("utf8")), bytes(name))) throw new Said("Its Git settings name a filter or hook in a way Ringmaster can’t switch off, so it won’t run Git there");
    for (const [k, v] of kind === "hook" ? [["enabled", "false"]] : [["clean", ""], ["process", ""], ["required", "false"]]) named.set(`${kind}.${name}.${k}`, v);
  }
  git.filters = new Set([...named.keys()].filter((k) => k.startsWith("filter.")).map((k) => k.slice(7, k.lastIndexOf("."))));
  const own = { GIT_DIR: env.GIT_DIR, GIT_WORK_TREE: root };
  git.env = { ...withConfig(env, [...named].map(([k, v]) => [bytes(k).toString("utf8"), v])), GIT_OPTIONAL_LOCKS: "0" };
  env = { ...git.env, ...own };
  return git;
}

/** Whether what's at `f` (bytes), and all in it, is really there and no link to somewhere else that a write would land in. With `one`, nor a second name of a file: Git adds to a log where it is. */
function inPlace(f, one) {
  const is = fs.lstatSync(f, { throwIfNoEntry: false });
  if (!is || is.isFile()) return !is || !one || is.nlink === 1;
  return is.isDirectory() && fs.readdirSync(f, { encoding: "buffer" }).every((n) => inPlace(Buffer.concat([f, Buffer.from("/"), n]), one));
}

/** The project's repo, when files can be saved in it as it is: { git, root, dot, branch, head ("" before a first commit) }. */
export function repoAt(root) {
  const dot = path.join(root, ".git"), here = (f) => !!fs.lstatSync(path.join(dot, f), { throwIfNoEntry: false });
  const mine = (f) => { const is = fs.lstatSync(f, { throwIfNoEntry: false }); return is?.isDirectory() && (!process.getuid || is.uid === process.getuid()); };
  if (!mine(root) || !mine(dot) || kindOf(root) !== "repo" || here("commondir")
    || !["HEAD", "config", "config.worktree", "packed-refs", "refs", "reftable", "logs"].every((f) => inPlace(Buffer.from(path.join(dot, f)), f === "logs"))) throw new Said(ELSEWHERE);
  if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"].some(here)) throw new Said("Git is halfway through a merge or a rebase there. Finish that first");
  const git = gitFor(root), branch = git(["symbolic-ref", "-q", "HEAD"], { may: [1] }).out.trim();
  if (!branch.startsWith("refs/heads/")) throw new Said("Git isn’t on a branch there, so there’s nowhere to save to");
  if (git(["ls-files", "-u", "-z"]).out) throw new Said("Git is halfway through a merge or a rebase there. Finish that first");
  return { git, root, dot, branch, head: git(["rev-parse", "-q", "--verify", "HEAD^{commit}"], { may: [1] }).out.trim() };
}

// ---- what looks like a secret

const NAMED = [
  [/^(\.env(\..+)?|.+\.env|\.envrc)$/s, /\.(example|sample|template|dist|defaults?|schema)(\.|$)/, "its name says it holds passwords or keys"],
  [/^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$|\.(pem|key|p12|pfx|p8|ppk|jks|keystore|kdbx)$/s, null, "its name says it’s a private key"],
  [/^(credentials|\.?git-credentials|[._]netrc|\.pgpass|\.pypirc|\.htpasswd|\.dockercfg|kubeconfig|terraform\.tfstate(\.backup)?|.+\.tfvars)$/s, null, "its name says it holds passwords or keys"],
  [/^((.+[-_.])?credentials?|secrets?|client[-_]secrets?.*|service[-_]?account.*)\.(json|ya?ml|toml|ini|txt|csv|xml|properties)$/s, null, "its name says it holds passwords or keys"],
];
/** Why a file's name says that it's a secret, or "". */
export function secretName(name) {
  const base = path.posix.basename(name).toLowerCase();
  if (base === "config.json" && /(^|\/)\.docker\/config\.json$/i.test(name)) return NAMED[2][2];
  return NAMED.find(([is, not]) => is.test(base) && !not?.test(base))?.[2] ?? "";
}
const lineHits = checker({}), PIECE = 4096, OVER = 1024;
const ANY = SECRETS.map(([, re]) => new RegExp(re.source, re.flags.replace(/[gm]/g, "") + "m"));
/** The kind of key or password in `text`, or "". It is tried in blocks of whole lines first, which is quick; a very long line (a
 *  minified file) in pieces that overlap, since the patterns are slow on one. */
export function secretIn(text) {
  const test = (block) => (ANY.some((re) => re.test(block)) ? block.split("\n").flatMap(lineHits).find((h) => h.secret)?.kind ?? "" : "");
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + 65_536, text.length);
    if (end < text.length) end = text.lastIndexOf("\n", end) + 1;
    const block = end > at ? text.slice(at, end) : text.slice(at, (end = (text.indexOf("\n", at) + 1) || text.length));
    let short = "";
    for (const line of block.split(/(?<=\n)/)) {
      if (line.length <= PIECE) { short += line; continue; }
      for (let i = 0; i < line.length; i += PIECE - OVER) { const kind = test(line.slice(i, i + PIECE)); if (kind) return kind; }
    }
    const kind = test(short);
    if (kind) return kind;
    at = end;
  }
  return "";
}
/** Why the bytes of a file look like a secret's, or "". */
export function secretBytes(name, buf) {
  const wide = buf[0] === 0xff && buf[1] === 0xfe; // a text file from Windows
  if (!wide && isBinary(buf)) return "";
  const text = buf.toString(wide ? "utf16le" : "utf8"), kind = secretIn(text);
  if (kind) return `it has what looks like a ${/^secret/.test(kind) ? "password or key" : kind}`;
  return /(^|\/)\.npmrc$/i.test(name) && /^[^#;\n]*_(auth|password)\s*=\s*[^\s$]/m.test(text) ? "it has what looks like a password or key" : "";
}

// ---- the list

const stamp = (s) => `${s.mode} ${s.size} ${s.mtimeNs} ${s.ctimeNs} ${s.ino}`;
/** (path) → what is there, or undefined. A file or a link where a folder of its path should be: it isn't there, as Git sees it too. */
const statsIn = (root) => {
  const at = (p) => fs.lstatSync(Buffer.concat([Buffer.from(`${root}/`), bytes(p)]), { bigint: true, throwIfNoEntry: false }), folders = new Map([["", true]]);
  const isFolder = (d) => { if (!folders.has(d)) folders.set(d, isFolder(d.slice(0, Math.max(d.lastIndexOf("/"), 0))) && !!at(d)?.isDirectory()); return folders.get(d); };
  return (p) => (isFolder(p.slice(0, Math.max(p.lastIndexOf("/"), 0))) ? at(p) : undefined);
};
const under = (p, top) => p === top || p.startsWith(`${top}/`);

/** What is staged by hand in `index` (left out: the repo's own) and isn't as in `tree`: [{ p, was, mode, sha }], `mode` GONE for what `tree` has and it doesn't. */
const stagedIn = (git, tree, index) => {
  const out = git(["diff-index", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--ignore-submodules=dirty", "--diff-filter=ADMT", tree, "--"], { index }).out.split("\0"), all = [];
  for (let i = 0; i + 1 < out.length; i += 2) { const [was, mode, , sha] = out[i].slice(1).split(" "); all.push({ p: out[i + 1], was, mode, sha }); }
  return all;
};
const GONE = "000000", REPO = "160000";
const emptyTree = (git) => git(["hash-object", "-t", "tree", "--stdin"]).out.trim();

/** Everything in the repo that isn't saved: { items: [{ p, gone?, tracked?, size, stamp, why, secret, lfs? }], not: [{ name, why }], staged:
 *  Map of path → { p, mode, sha }, kept: the same in a list, seen }, in the order of their paths. `lfs`: the person's own Git LFS keeps what is in it, and Git a few lines. `staged`: by hand; `kept`: what of
 *  that isn't among the items, so a save leaves it staged, a file taken out of Git but not out of the folder too. `index` is the file for Git's index: it is left with what is saved now, and nothing else. */
export function walk({ git, root, dot, head }, index) {
  const names = (...a) => { const r = git(["ls-files", "-z", ...a], { index }); return { all: r.out.split("\0").filter(Boolean), err: r.err }; };
  if (head) {
    if (fs.existsSync(path.join(dot, "index"))) fs.copyFileSync(path.join(dot, "index"), index); // it knows which files are as saved, so they needn't be read
    git(["read-tree", "--reset", head], { index });
  } else git(["read-tree", "--empty"], { index });
  const others = names("-o", "--exclude-standard"), saved = new Set(names().all), found = new Set([...others.all, ...names("-m").all, ...names("-d").all]);
  for (const p of git(["ls-files", "-z"]).out.split("\0")) if (p && !saved.has(p)) found.add(p); // staged by hand, whatever .gitignore says
  const statOf = statsIn(root), byHand = stagedIn(git, head || emptyTree(git)), staged = new Map(byHand.filter((s) => s.mode !== GONE).map((s) => [s.p, s]));
  // with no index at all, everything would be
  const out = new Map(!fs.existsSync(path.join(dot, "index")) ? [] : byHand.filter((s) => { const is = s.mode === GONE && statOf(s.p); return is && (!is.isDirectory() || s.was === REPO); }).map((s) => [s.p, s]));
  const items = [], not = [], named = new Set(), repos = new Set(), filtered = new Set(), lfs = new Set(), changed = [];
  const hasLfs = git(["config", "-z", "--get-regexp", "^filter\\.lfs\\.(clean|process)$"], { may: [1] }).out.split("\0").some((l) => /\n./.test(l));
  if (git.filters.size || hasLfs) { // with its filter off a file would be saved as it is here, and the filter may be what encrypts it
    const said = git(["check-attr", "-z", "--stdin", "filter"], { index, input: [...found].map((p) => `${p}\0`).join("") }).out.split("\0");
    for (let i = 0; i + 2 < said.length; i += 3) if (git.filters.has(said[i + 2])) filtered.add(said[i]); else if (hasLfs && said[i + 2] === "lfs") lfs.add(said[i]);
  }
  const leave = (p, why) => { if (named.has(p)) return; named.add(p); not.push({ name: show(p), why }); };
  for (const m of others.err.matchAll(/could not open directory '(.+?)\/?': /g)) leave(m[1], "it can’t be read");
  // a repo kept without its files (a bare one) is only a folder to Git
  for (const p of found) if (/(^|\/)HEAD$/.test(p)) {
    const dir = p.slice(0, -5), has = (f) => statOf(dir ? `${dir}/${f}` : f)?.isDirectory();
    if (dir && has("objects") && has("refs")) repos.add(dir);
  }
  for (const dir of repos) leave(dir, "it’s a Git repo of its own");
  const top = fs.realpathSync(root);
  for (const p of [...found].sort()) {
    if (repos.size && [...repos].some((dir) => under(p, dir))) continue;
    if (out.has(p)) continue;
    const name = p.replace(/\/$/, ""), is = statOf(name), tracked = saved.has(p);
    if (is?.isDirectory()) {
      if (p.endsWith("/") || staged.get(p)?.mode === REPO || (tracked && git(["--literal-pathspecs", "ls-files", "-s", "--", p], { index }).out.startsWith(REPO))) leave(name, "it’s a Git repo of its own");
      else if (tracked && !staged.has(p)) items.push({ p, gone: true, tracked, size: 0, stamp: "gone" }); // a folder took the file's place
      continue;
    }
    if (!is) { if (tracked && !staged.has(p)) items.push({ p, gone: true, tracked, size: 0, stamp: "gone" }); continue; } // staged, it's the only copy of that
    const at = Buffer.concat([Buffer.from(`${root}/`), bytes(name)]);
    if (is.isSymbolicLink()) {
      let to;
      try { to = fs.realpathSync(at); } catch { to = path.resolve(path.dirname(at.toString()), fs.readlinkSync(at)); } // it leads to nothing
      if (!under(to, top)) { leave(name, "it’s a link to something outside this folder"); continue; }
      items.push({ p, tracked, size: 0, stamp: stamp(is) });
      continue;
    }
    if (!is.isFile()) continue;
    if (filtered.has(p)) { changed.push(name); continue; }
    const size = Number(is.size), item = { p, tracked, size, stamp: stamp(is), ...(lfs.has(p) && { lfs: true }) };
    let why = secretName(name), from;
    try {
      from = fs.openSync(at, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      if (size < LARGE) {
        const buf = fs.readFileSync(from);
        if (/\.key$/i.test(name) && buf.subarray(0, 2).toString() === "PK") why = ""; // a Keynote file
        why = secretBytes(name, buf) || why;
      }
    } catch { leave(name, "it can’t be read"); continue; } finally { if (from !== undefined) fs.closeSync(from); }
    items.push({ ...item, ...(why && { why, secret: true }) });
  }
  const leaveAll = (all, one, many) => { if (all.length > 5) not.push({ name: `${all.length.toLocaleString("en")} files`, why: many }); else for (const p of all) leave(p, one); };
  const own = (it) => `this repo has a command that changes ${it} first, such as encrypting ${it}, and Ringmaster doesn’t run that`;
  leaveAll(changed, own("it"), own("them"));
  for (const p of changed) named.add(p);
  const saves = new Set(items.map((i) => i.p)), kept = [...staged.values()].filter((s) => !saves.has(s.p)), alone = kept.map((s) => s.p).filter((p) => !named.has(p) && ![...repos].some((dir) => under(p, dir)));
  const lost = new Set(alone.filter((p) => { const is = statOf(p); return !is || (is.isDirectory() && staged.get(p).mode !== REPO); }));
  leaveAll([...lost], "it’s staged in Git, but it isn’t in the folder any more. It stays staged", "they’re staged in Git, but they aren’t in the folder any more. They stay staged");
  leaveAll(alone.filter((p) => !lost.has(p)), "Git has another version of it staged. That stays staged", "Git has other versions of them staged. Those stay staged");
  leaveAll([...out.keys()], "it’s staged to come out of Git, and stays in the folder. It stays staged", "they’re staged to come out of Git, and stay in the folder. They stay staged");
  const hash = crypto.createHash("sha256").update(`${head}\0`);
  for (const i of items) hash.update(`${i.p}\0${i.stamp}\0`);
  for (const n of not) hash.update(`${n.name}\0not\0`);
  return { items, not, staged, kept: [...kept, ...out.values()], seen: hash.digest("hex") };
}

// what Git LFS keeps isn't in Git, so its size there is no matter
const isLarge = (it) => it.size >= LARGE && !it.lfs, isTooLarge = (it) => it.size > TOO_LARGE && !it.lfs;
/** Whether a file is left out unless it is taken. One GitHub refuses can't be got out again by deleting it: it stays in what was saved before. */
const startsOut = (it) => !!it.secret || isTooLarge(it);

/** That, as the page is told it (saveFiles). */
function told({ items, not, seen }) {
  const by = new Map(), points = [];
  items.forEach((it, i) => {
    if (it.gone) return;
    const cut = it.p.indexOf("/"), folder = cut < 0 ? "" : show(it.p.slice(0, cut)), row = by.get(folder) ?? { folder, files: 0, size: 0 };
    row.files++; row.size += it.size;
    by.set(folder, row);
    const large = isLarge(it), tooLarge = isTooLarge(it);
    if (it.secret || large) points.push({ i, name: show(it.p), size: it.size, why: [it.why, tooLarge ? "it’s over 100 MB, the most GitHub takes. Saved, it would stop this project going on GitHub, even if deleted later" : large ? "it’s very big" : ""].filter(Boolean).join(", and "), ...(it.secret && { secret: true }), ...(large && { large }), ...(tooLarge && { tooLarge }), ...(it.tracked && { tracked: true }) });
  });
  points.sort((a, b) => !!b.large - !!a.large || a.i - b.i); // one that starts left out is, past the most shown too; a large one wouldn't be
  const more = points.slice(POINTS).filter((p) => p.secret || p.tooLarge);
  const files = items.filter((i) => !i.gone), folders = [...by.values()].sort((a, b) => b.size - a.size || b.files - a.files);
  return {
    ok: true, seen, files: files.length, size: files.reduce((n, i) => n + i.size, 0), gone: items.length - files.length,
    folders: folders.slice(0, FOLDERS), ...(folders.length > FOLDERS && { moreFolders: folders.length - FOLDERS }),
    points: points.slice(0, POINTS), ...(more.length && { morePoints: more.length, moreSize: more.reduce((n, p) => n + p.size, 0) }), not,
  };
}

// ---- saving it

/** A path as a line of the top .gitignore that means that file alone. A line can't hold a line break, so "?" stands for one. */
const ignoreLine = (p) => `/${p.replace(/[\\*?[]/g, "\\$&").replace(/[\n\r]/g, "?").replace(/ +$/, (s) => "\\ ".repeat(s.length))}`;
/** Adds lines to the folder's .gitignore; returns what puts it back as it was. */
function ignore(root, lines) {
  const file = path.join(root, ".gitignore"), is = fs.lstatSync(file, { throwIfNoEntry: false });
  if (is && (!is.isFile() || is.nlink > 1)) throw new Said("The folder’s .gitignore is a link, so Ringmaster won’t write in it. Move the files you’re leaving out somewhere else, then try again");
  const was = is ? fs.readFileSync(file) : null;
  const add = `${was?.length && was.at(-1) !== 10 ? "\n" : ""}# Left out when Ringmaster saved your files\n${lines.join("\n")}\n`;
  const to = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW | (is ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL), 0o644);
  const undo = () => { if (was) fs.truncateSync(file, was.length); else fs.rmSync(file, { force: true }); };
  try { fs.writeFileSync(to, bytes(add)); } catch (e) { undo(); throw e; } finally { fs.closeSync(to); } // a full disk can take half of it
  return undo;
}

/** Saves what `now` lists, but for what is left out, as one commit. */
function save(repo, index, now, { take, leave }) {
  const { git, root, dot, branch, head } = repo, ids = (a) => new Set(Array.isArray(a) ? a : []), taken = ids(take), left = ids(leave);
  const missing = ["AUTHOR", "COMMITTER"].some((w) => git(["var", `GIT_${w}_IDENT`], { may: [1, 128] }).code !== 0);
  if (missing) throw new Said("Git doesn’t know your name and email yet, and a save carries them. Run this with your own, then save again", { command: 'git config --global user.name "Your name" && git config --global user.email "you@example.com"' });
  const isOut = (it, i) => (startsOut(it) ? !taken.has(i) : isLarge(it) && left.has(i));
  const out = now.items.filter(isOut), going = now.items.filter((it, i) => !isOut(it, i));
  const put = (flags, list, to = index) => list.length && git(["update-index", ...flags, "-z", "--stdin"], { index: to, input: list.map((i) => `${i.p}\0`).join("") });
  const twice = out.filter((i) => now.staged.has(i.p)); // left out, it comes off what is staged: no loss, if that is what's in the folder
  if (twice.length) {
    const other = `${index}-out`;
    git(["read-tree", "--empty"], { index: other });
    put(["--add", "--info-only"], twice, other);
    const here = new Map(git(["ls-files", "-s", "-z"], { index: other }).out.split("\0").filter(Boolean).map((l) => [l.slice(l.indexOf("\t") + 1), l.split(" ")[1]]));
    const lost = twice.find((i) => here.get(i.p) !== now.staged.get(i.p).sha);
    if (lost) throw new Said(`Git has another version of ${show(lost.p)} staged, and leaving the file out would lose that one. Commit it or unstage it, then save again`);
  }
  put(["--force-remove"], going.filter((i) => i.gone));
  put(["--add", "--replace"], going.filter((i) => !i.gone));
  const moved = () => { throw new Said("", { changed: true }); };
  const statOf = statsIn(root), same = (it) => { const is = statOf(it.p); return it.gone ? !is || is.isDirectory() : !!is && stamp(is) === it.stamp; };
  if (!going.every(same)) moved();
  const lines = out.filter((i) => !i.tracked), own = (i) => i.p === ".gitignore"; // Git keeps following a file it has saved before, whatever .gitignore says
  const undo = lines.some((i) => !own(i)) ? ignore(root, lines.filter((i) => !own(i)).map((i) => ignoreLine(i.p))) : () => {};
  try {
    // one that leaves itself out works where it is, and stays out
    if (!out.some(own) && lines.some((i) => !own(i)) && git(["check-ignore", "-q", "./.gitignore"], { index, may: [1] }).code === 1) put(["--add"], [{ p: ".gitignore" }]);
    const shut = lines.length ? new Set(git(["check-ignore", "-z", "--stdin"], { index, input: lines.map((i) => `./${i.p}\0`).join(""), may: [1] }).out.split("\0")) : new Set(); // "./": a name can start as a pathspec's magic does
    const still = lines.filter((i) => !own(i) && !shut.has(`./${i.p}`)).map((i) => show(i.p)); // a .gitignore further in brings it back
    const kept = going.filter((i) => !i.gone), before = out.filter((i) => i.tracked).map((i) => show(i.p)), reply = { ok: true, saved: { files: kept.length, gone: going.length - kept.length, size: kept.reduce((n, i) => n + i.size, 0) }, out: out.map((i) => show(i.p)), ignored: lines.length > 0, ...(before.length && { before }), ...(still.length && { still }), not: now.not };
    const tree = git(["write-tree"], { index }).out.trim();
    if (tree === (head ? git(["rev-parse", `${head}^{tree}`]).out.trim() : emptyTree(git))) return reply;
    if (!going.length) reply.saved.ignore = true;
    // what `git commit` would have asked on main (T886)
    if (head && branch === "refs/heads/main") {
      const env = Object.fromEntries(Object.entries(git.env).filter(([k]) => !/^RINGMASTER_PROJECT/.test(k)));
      const r = spawnSync(process.execPath, [RULES, "tree", head, tree], { cwd: root, env: { ...env, RINGMASTER_PROJECT: root }, encoding: "utf8" });
      if (r.status !== 0) throw new Said("These files change a rule in the project’s Knowledge, which needs your answer first, so they weren’t saved");
    }
    const commit = git(["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Add my files"]).out.trim();
    if (now.kept.length) {
      git(["update-index", "-z", "--index-info"], { index, input: now.kept.map((s) => `${s.mode} ${s.sha} 0\t${s.p}\0`).join("") });
      const meant = new Set(now.kept.filter((s) => s.mode === GONE).map((s) => s.p));
      if (stagedIn(git, commit, index).some((s) => s.mode === GONE && !meant.has(s.p))) throw new Said("Something is staged in Git under a name that is a folder here now, or is in a folder that is a file or a link now. Commit it or unstage it, then save again");
    }
    land(repo, index, commit, now.indexWas, moved);
    return reply;
  } catch (e) { undo(); throw e; }
}
/** Puts the branch on `commit` and the index with it, holding the index's own lock as Git does. */
function land({ git, dot, head }, index, commit, was, moved) {
  const file = path.join(dot, "index"), lock = `${file}.lock`;
  let held;
  try { held = fs.openSync(lock, "wx", fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o644); }
  catch (e) { throw e.code === "EEXIST" ? new Said("Git is busy in this folder. Try again in a moment") : e; }
  let done = false;
  try {
    try { fs.writeFileSync(held, fs.readFileSync(index)); fs.fsyncSync(held); } finally { fs.closeSync(held); }
    if (indexStamp(dot) !== was) moved();
    if (git(["update-ref", "-m", "commit: Add my files", "HEAD", commit, head], { may: [1, 128] }).code !== 0) moved();
    fs.renameSync(lock, file);
    done = true;
  } finally { if (!done) fs.rmSync(lock, { force: true }); }
}
const indexStamp = (dot) => { const is = fs.lstatSync(path.join(dot, "index"), { bigint: true, throwIfNoEntry: false }); return is ? stamp(is) : ""; };

/** The reply to `ask` ({ root, press? }), in this process. */
function answer({ root, press }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-save-"));
  let n = 0;
  const look = () => { const repo = repoAt(root), index = path.join(tmp, `index-${n++}`), indexWas = indexStamp(repo.dot); return { repo, index, now: { ...walk(repo, index), indexWas } }; };
  try {
    const { repo, index, now } = look();
    if (!press) return told(now);
    if (press.seen !== now.seen) return { ...told(now), changed: true };
    try { return save(repo, index, now, press); } catch (e) {
      if (!(e instanceof Said && e.more.changed)) throw e;
      return { ...told(look().now), changed: true };
    }
  } catch (e) {
    if (!(e instanceof Said)) throw e;
    return { ok: false, error: e.message, ...e.more };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

if (isMain(import.meta.url) && process.argv[2] === "run") {
  try { process.stdout.write(JSON.stringify(answer(JSON.parse(fs.readFileSync(0, "utf8"))))); }
  catch (e) { console.error(String(e?.message ?? e).split("\n")[0]); process.exitCode = 1; }
}
