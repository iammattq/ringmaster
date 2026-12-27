#!/usr/bin/env node
// Every push is checked for private data (T306, D-T306: every push, every project, stops on a hit). Git runs this before
// each push (pre-push), from the repo's config: it is installed as `hook.ringmaster-push` (a git config hook, git 2.54+,
// as T86's commit hook is: no hook file, so a project's own hooks, and its core.hooksPath, are left as they are), so a
// push from a terminal by hand is checked too. A git below 2.54 runs no hooks from config: there it goes in as a hook
// file too, where the repo has no pre-push hook and no core.hooksPath of its own (install says when it can't). The
// tool guard (core/tool-guard.mjs) runs the same check on a session's `git push` before git runs, and `ringmaster release publish` on what it pushes (core/publish.mjs).
//
// What a push sends is each new commit (on the pushed refs, not on the remote: not under the remote's tracking refs and
// not the remote ref's own commit): its files as changed (each added line, and the path of a new or renamed file; a
// merge's own changes, its remerge diff), its message, its author and committer, and an annotated tag's message. Each is
// tested with core/private-check.mjs `checker`: private project names, keys and secrets, strangers' email addresses,
// the machine user's own home-folder paths (D-fakehome: made-up ones pass) and the machine's host names. The designer's own addresses and user names (from git's config) pass,
// and the project config's `pushAllow` lets a deliberate exception through. A hit refuses the whole push and names the
// commit, the file and line, and the kind, showing the line with any secret masked.
// A push to the project's private dev repository (config `devRemote`, T321: every merge goes there through a PR) may
// carry private names, home-folder paths and host names, and the whole history: there only keys, secrets and
// strangers' addresses are refused. The public repository's check is unchanged.
// What the designer let through when the board put a project on GitHub (T1075) stays let through on a push of that project
// to that repo, and nowhere else: passesFor, below.
//
//   node core/pre-push.mjs <remote> <url>        the hook (git gives it the refs on stdin); exit 1 on a hit; heavy's
//                                                push to the PC passes unchecked (pcPass, T310)
//   node core/pre-push.mjs install <repo>        sets the hook in that repo's config (idempotent)
//   node core/pre-push.mjs install-all           the same for every project the machine config registers
//   node core/pre-push.mjs guard <repo>          the tool guard's run: { remote, refs } on stdin, the hits as JSON
//   node core/pre-push.mjs scan <repo> [<ref>]   what the check finds in <ref>'s commits not on any remote (default
//                                                every local branch), counts by kind only
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MACHINE, findProject, projectPaths, stateFor, stateRoot } from "./paths.mjs";
import { isMain, writeJson } from "./queue-lib.mjs";
import { allowTest, checker, EMAIL, HOME_PATH, hostNames, machineNames, mask, namesRegex, ownIdentity, ownUsers, privateNames, SECRETS, TAILNET } from "./private-check.mjs";

const HOOK = "hook.ringmaster-push";
const COMMAND = 'node "${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current/core/pre-push.mjs"';
const ZERO = /^0+$/;
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "core.quotePath=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 << 20 });
const tryGit = (cwd, ...a) => { try { return git(cwd, ...a).trim(); } catch { return ""; } };

const FILE_MARK = "# ringmaster-push (T306)";
const FILE = `#!/bin/sh\n${FILE_MARK}: git below 2.54 runs no hooks from config, so the push check runs from this file\nexec ${COMMAND} "$@"\n`;
/** Whether this git runs hooks from config (2.54+). */
export function configHooks() {
  const [maj, min] = (/(\d+)\.(\d+)/.exec(execFileSync("git", ["--version"], { encoding: "utf8" })) ?? [0, 0, 0]).slice(1).map(Number);
  return maj > 2 || (maj === 2 && min >= 54);
}

/**
 * Puts the hook in `repo`'s config, shared by all its worktrees: { own, file, unchecked }. `own`: the pre-push hook file
 * the repo already had ("" when none), left as it is. On a git below 2.54, which runs no hooks from config, the same
 * command also goes in as a pre-push hook file (`file`) where the repo has none and no core.hooksPath; where it has
 * one, nothing is written and `unchecked` is true: a hand push isn't checked there (the tool guard still checks a
 * session's). On a newer git, a hook file of ours from before is taken out (the config hook runs instead).
 */
export function install(repo, hasConfigHooks = configHooks()) {
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.event`, "pre-push"]);
  execFileSync("git", ["-C", repo, "config", "--replace-all", `${HOOK}.command`, COMMAND]);
  const hooksPath = tryGit(repo, "config", "core.hooksPath");
  const dir = hooksPath ? path.resolve(tryGit(repo, "rev-parse", "--show-toplevel"), hooksPath) : tryGit(repo, "rev-parse", "--path-format=absolute", "--git-path", "hooks");
  const at = `${dir}/pre-push`;
  const ours = fs.existsSync(at) && fs.readFileSync(at, "utf8").includes(FILE_MARK);
  if (hasConfigHooks) {
    if (ours) fs.rmSync(at);
    return { own: ours || !fs.existsSync(at) ? "" : at, file: "", unchecked: false };
  }
  if (ours) return { own: "", file: at, unchecked: false };
  if (fs.existsSync(at) || hooksPath) return { own: fs.existsSync(at) ? at : "", file: "", unchecked: true, hooksPath };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(at, FILE, { mode: 0o755 });
  return { own: "", file: at, unchecked: false };
}

/** What install did, in a few words, for its callers' output. */
export function installNote(r) {
  if (r.unchecked) return `git below 2.54 runs no hooks from config, and the repo has its own ${r.own ? `pre-push hook (${r.own})` : `core.hooksPath (${r.hooksPath})`}, left as it is: a hand push isn't checked here (the tool guard still checks a session's)`;
  if (r.file) return `as a hook file (${r.file}), since git below 2.54 runs no hooks from config`;
  return r.own ? `beside the repo's own pre-push hook (${r.own}), which still runs` : "";
}

/** Git's address for a config's repository: "owner/name" on GitHub in full (T996), anything else as it is. */
export const addressOf = (repo) => (/^\w[\w-]*\/[\w.][\w.-]*$/.test(repo) ? `https://github.com/${repo}` : repo);
/** A repository URL as host/path ("https://github.com/a/b.git", "git@github.com:a/b", "ssh://git@github.com/a/b", "a/b" →
 *  "github.com/a/b"); a folder as itself, trailing slash and .git off. */
export const repoKey = (u) => {
  const s = addressOf(String(u ?? "").trim());
  const m = s.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i) ?? s.match(/^(?:[^@/\s]+@)?([^/:\s]+):(?!\/\/)(.+)$/);
  const k = m && !s.startsWith("file://") ? `${m[1].toLowerCase()}/${m[2]}` : s.replace(/^file:\/\//, "");
  return k.replace(/\/+$/, "").replace(/\.git$/, "");
};

/** Whether `remote` (a remote's name or URL, as git gives the hook) is one of `repo`'s own configured remotes, and not
 *  the project's public repository (`publicRepo`): a push there is public, so its own names don't pass. */
export function ownRemote(repo, remote, publicRepo = "") {
  const targets = remoteTargets(repo, remote);
  const pub = publicRepo ? repoKey(publicRepo) : "";
  return targets.length > 0 && !targets.some(u => pub && repoKey(u) === pub);
}

/** The URLs a push to `remote` (a remote's name or URL) goes to, when it is one of `repo`'s own remotes: a named
 *  remote's url and pushurl entries, else the URL itself when a remote has it; [] for anything else. */
function remoteTargets(repo, remote) {
  if (!remote) return [];
  const named = [...tryGit(repo, "config", "--get-all", `remote.${remote}.url`).split("\n"), ...tryGit(repo, "config", "--get-all", `remote.${remote}.pushurl`).split("\n")].filter(Boolean);
  const urls = tryGit(repo, "config", "--get-regexp", "^remote\\..*\\.(push)?url$").split("\n").map(l => l.split(" ").slice(1).join(" ")).filter(Boolean);
  return named.length ? named : urls.some(u => repoKey(u) === repoKey(remote)) ? [remote] : [];
}

/** Whether a push to `remote` goes only to the project's private dev repository (`devRemote`, T321): one of `repo`'s own
 *  remotes, every URL it pushes to being that repository (and none the public one). */
export function devPush(repo, remote, devRemote = "", publicRepo = "") {
  const dev = typeof devRemote === "string" && devRemote.trim() ? repoKey(devRemote) : "";
  const targets = remoteTargets(repo, remote);
  return !!dev && targets.length > 0 && targets.every(u => repoKey(u) === dev) && !(publicRepo && dev === repoKey(publicRepo));
}

/** A project's own names (`p`: projectPaths'): its name, folder name and PM name, and its config's `allowNames`. */
const ownNames = (p) => new Set([...privateNames([p]), ...(Array.isArray(p.config?.allowNames) ? p.config.allowNames : []).map(n => String(n).trim().toLowerCase())]);

/** The check's options for `repo`: the machine's private names and hosts, the designer's addresses and names, and the
 *  project's `pushAllow`. A push to one of the repo's own remotes (`remote`, D-T306own) may name its own project: its
 *  name, folder name and PM name, and its config's `allowNames`. `extra`: more of each ({ emails, users, allow }). */
export function optionsFor(repo, machine = MACHINE, extra = {}, remote = "") {
  const id = ownIdentity(repo);
  const p = projectPaths(findProject(repo)), config = p.config ?? {};
  // the private dev repository (T321) holds the whole history: only keys, secrets and strangers' addresses are refused
  // there; private names, home-folder paths and host names pass
  const dev = devPush(repo, remote, config.devRemote, config.publicRepo);
  const mine = ownRemote(repo, remote, config.publicRepo) ? ownNames(p) : new Set();
  return {
    ...(dev ? { tailnet: false } : {}),
    names: dev ? [] : machineNames(machine).filter(n => !mine.has(n)), hosts: dev ? [] : hostNames(machine), homeUsers: dev ? [] : ownUsers(),
    emails: [...id.emails, ...(extra.emails ?? [])], users: [...id.users, ...(extra.users ?? [])],
    allow: [...(Array.isArray(config.pushAllow) ? config.pushAllow : []), ...(extra.allow ?? [])],
  };
}

/** The commits a push of `refs` ([{ localSha, remoteSha }], git's pre-push lines) to `remote` sends: those of the local
 *  shas not under the remote's tracking refs (when `remote` names one) nor the remote shas already here. */
export function pushedCommits(repo, remote, refs) {
  const tips = refs.map(r => r.localSha).filter(s => s && !ZERO.test(s));
  if (!tips.length) return [];
  const have = refs.map(r => r.remoteSha).filter(s => s && !ZERO.test(s) && tryGit(repo, "cat-file", "-t", s) !== "");
  const named = remote && tryGit(repo, "config", "--get", `remote.${remote}.url`) ? [`--remotes=${remote}`] : [];
  const out = git(repo, "rev-list", "--topo-order", "--reverse", ...tips, "--not", ...have, ...named).trim();
  return out ? out.split("\n") : [];
}

/** Each place a commit's own text is: { file, line, text }, file "(message)", "(author)", "(committer)" or a path (line
 *  0 for the path itself). */
export function* commitTexts(repo, sha) {
  const [an, ae, cn, ce, body] = git(repo, "show", "-s", "--format=%an%x00%ae%x00%cn%x00%ce%x00%B", sha).split("\0");
  yield { file: "(author)", line: 0, text: `${an} <${ae}>` };
  if (cn !== an || ce !== ae) yield { file: "(committer)", line: 0, text: `${cn} <${ce}>` };
  const lines = (body ?? "").replace(/\n+$/, "").split("\n");
  for (let i = 0; i < lines.length; i++) yield { file: "(message)", line: i + 1, text: lines[i] };
  const show = (merges) => git(repo, "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "show", "--format=", merges, "-p", "-U0",
    "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", sha);
  // a merge's own changes: its remerge diff (git 2.36+); an older git, all it brings onto its first parent (more, not less)
  let patch;
  try { patch = show("--remerge-diff"); } catch { patch = show("--diff-merges=first-parent"); }
  yield* patchTexts(patch);
}

/** Each added line of a -U0 patch (a/ and b/ prefixes) and the path of each new, renamed or copied file: { file, line,
 *  text, binary? } (line 0 for a path; `binary` on a binary file's, whose lines aren't in the patch). */
export function* patchTexts(patch) {
  // a file's header runs from "diff --git" to its first @@: only there is "--- "/"+++ " a header (with -U0, an added
  // line "++ x" shows as "+++ x"). A new, renamed or copied file's path is checked once, from "+++ b/…", else "rename
  // to"/"copy to", else the "diff --git" line (a pure rename, an empty new file have no ---/+++ lines)
  let file = "", fresh = false, said = false, n = 0, head = false;
  // a path git quoted (one holding ", \ or a control character): "a/x\ty"
  const unq = (q) => q.startsWith('"') ? Buffer.from(q.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, e) => /^[0-7]{3}$/.test(e) ? String.fromCharCode(parseInt(e, 8)) : ({ a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" })[e] ?? e), "latin1").toString("utf8") : q;
  const gitPath = (rest) => {
    const q = /"b\/((?:[^"\\]|\\.)*)"$/.exec(rest);
    if (q) return unq(`"${q[1]}"`);
    const h = (rest.length - 1) / 2;
    return rest.startsWith("a/") && rest.slice(2, h) === rest.slice(h + 3) ? rest.slice(h + 3) : (/^a\/.+? b\/(.+)$/.exec(rest)?.[1] ?? "");
  };
  const plines = patch.split("\n");
  plines.push("diff --git (end)");
  for (const l of plines) {
    const next = /^diff --(?:git|cc|combined) /.test(l);
    if ((next || /^@@/.test(l)) && head && fresh && file && !said) { said = true; yield { file, line: 0, text: file }; }
    if (next) { file = l.startsWith("diff --git ") ? gitPath(l.slice(11)) : ""; fresh = false; said = false; head = true; continue; }
    if (head) {
      if (l.startsWith("--- ")) { fresh ||= l.replace(/\t$/, "") === "--- /dev/null"; continue; }
      if (l.startsWith("new file mode ")) { fresh = true; continue; }
      if (l.startsWith("rename to ") || l.startsWith("copy to ")) { file = unq(l.replace(/^(?:rename|copy) to /, "")); fresh = true; continue; }
      // git ends a ---/+++ line with a tab when the path has a space in it
      if (l.startsWith("+++ ")) { const v = l.slice(4).replace(/\t$/, ""); file = v === "/dev/null" ? "" : unq(v).replace(/^b\//, ""); continue; }
      const bin = /^Binary files (?:\S+|\/dev\/null) and b\/(.+) differ$/.exec(l);
      if (bin) { file = bin[1]; if (!said) { said = true; yield { file, line: 0, text: file, binary: true }; } continue; }
    }
    const h = /^@@+ .*\+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); head = false; continue; }
    if (!head && file && l.startsWith("+")) { yield { file, line: n, text: l.slice(1) }; n++; }
  }
}

// ---- What the designer let through for one repo (T1075, D-T1069stops). The board's Put it on GitHub (core/setup/github.mjs)
// lists what this check finds, and a press lets those values through, for a push of that project to the repo it made.

/** The kinds a press can let through. Any other, one added later too, stops an upload whatever was pressed. */
export const CAN_PASS = ["private name", "email", "home path", "host"];
/** One such value, as it is compared: without case, and a private name without what joins its words. */
export const passKey = ({ kind, value }) => `${kind}\0${(kind === "private name" ? value.replace(/[-_ .]/g, "") : value).toLowerCase()}`;
/** Whether `v` is a value of one of those kinds: { kind, value }. */
export const canPass = (v) => CAN_PASS.includes(v?.kind) && typeof v.value === "string" && v.value.trim() !== "";
/** "owner/name" in small letters for a GitHub repo's https or ssh address, "" for any other address. */
export const gitHubRepo = (url) => {
  const m = /^(?:https:\/\/(?:[^\s/@\\?#]*@)?github\.com(?::443)?\/|git@github\.com:\/?|ssh:\/\/git@github\.com(?::22)?\/)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url ?? ""));
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : "";
};
/** By the project's name alone: the board writes it and the hook git starts reads it, and RINGMASTER_STATE may move the state
 *  folder of either's own project. stateFor refuses a name that isn't one folder's. */
const passFile = (root) => { const { name } = projectPaths(root); stateFor(name); return `${stateRoot()}/${name}/github-allowed.json`; };
/** What was let through for the project at `root` in the GitHub repo `repo` ("owner/name"): [{ kind, value }]. None when the file isn't
 *  there, isn't this user's own, is for another project or repo, or has anything in it that can't be let through. */
export function passedIn(root, repo) {
  try {
    const file = passFile(root), s = fs.lstatSync(file), r = JSON.parse(fs.readFileSync(file, "utf8"));
    return s.isFile() && s.uid === process.getuid() && r.root === fs.realpathSync(root) && repo && r.repo === repo.toLowerCase() && r.allowed.every(canPass) ? r.allowed : [];
  } catch { return []; }
}
/** Keeps `allowed` as what is let through for that project in that repo, and nothing else; with none, nothing is. */
export function keepPassed(root, repo, allowed = []) {
  if (!allowed.length) return fs.rmSync(passFile(root), { force: true });
  writeJson(passFile(root), { root: fs.realpathSync(root), repo: repo.toLowerCase(), allowed: allowed.map(({ kind, value }) => ({ kind, value })) }, 0o600);
}
/** What a push from `repo` to `urls`, the addresses git really sends to, is let through with: passKeys, or undefined for none. Each has
 *  to be the one GitHub repo, and not the project's public copy. */
export function passesFor(repo, urls) {
  const to = new Set(urls.map(gitHubRepo)), [at] = to;
  if (to.size !== 1 || !at) return undefined;
  const root = findProject(repo), open = projectPaths(root).config.publicRepo;
  if (open && repoKey(open).toLowerCase() === `github.com/${at}`) return undefined;
  const allowed = passedIn(root, at);
  return allowed.length ? new Set(allowed.map(passKey)) : undefined;
}
/** The addresses a push to the remote named `remote` goes to, after git's own rewrites (insteadOf). */
const pushUrls = (repo, remote) => tryGit(repo, "remote", "get-url", "--push", "--all", remote).split("\n").filter(Boolean);

// a URL whose host is over before an address in it ("https://x.example/?to=", "http://host:3000/?to=", "http://[::1]:${PORT}/"), so the
// address isn't what signs in. A port is a number or what stands for one; without http, the host before it has a dot or is this computer
const PORT = String.raw`:(?:\d{1,5}|\$\{[^}\s]*\}|\$[A-Z_]+|\{\w+\}|<\w+>)[/?]`;
const HOST_OVER = new RegExp(String.raw`^(?:[^\s:/@]+@)?(?:\[[\da-f:.]+\]|[^\s:/@?#]+)(?:[/?#]|${PORT})`, "i");
const HOST_OVER_ELSE = new RegExp(String.raw`^(?:[^\s:/@]+@)?(?:(?:\[[\da-f:.]+\]|[^\s:/@?#]+)[/?#]|(?:\[[\da-f:.]+\]|localhost|[^\s:/@?#]+\.[^\s:/@?#]+)${PORT})`, "i");
const A_PORT = new RegExp(`^${PORT}`);
/** The part of `text` that signs in to a URL ({ at, end }), when the address at `at` is, or ends, its password ("://user:" or "://:" before
 *  it), is its user with a password after it ("://<address>:password@host"), or has a key where its user goes ("://<key>@host"). */
function signsIn(text, { at, end, found }) {
  const word = /\S*$/.exec(text.slice(Math.max(0, at - 1000), at))[0], i = word.lastIndexOf("://");
  if (i < 0) return;
  const rest = word.slice(i + 3), scheme = /[a-z][a-z\d+.-]*$/i.exec(word.slice(0, i))?.[0] ?? "", quote = word[i - scheme.length - 1];
  // the quote the URL is in ends it
  if (/["'`]/.test(quote ?? "") && rest.includes(quote)) return;
  if (!/[:/@?#]/.test(rest)) {
    let after = /^\S*/.exec(text.slice(end, end + 1000))[0];
    if (/["'`]/.test(quote ?? "")) after = after.split(quote)[0];
    if (after[0] === ":" && !A_PORT.test(after) && after.includes("@")) return { at: at - rest.length, end: end + after.lastIndexOf("@") };
  }
  if ((/^https?$/i.test(scheme) ? HOST_OVER : HOST_OVER_ELSE).test(rest)) return;
  const key = rest + found.split("@")[0];
  if (rest.includes(":") || (!/[/@]/.test(rest) && /^(?=.{12})(?=.*\d)(?=.*[a-z])|^[a-z\d]{20}/i.test(key))) return { at: at - rest.length, end };
}
// a key that says secret (SECRETS' names) and what gives it its value: ":", "=", ":=", "=>" or ": <type> =". An upper-case name with "=" may go on
// after that word, as in SECRETS' .env line
const KEYS = [/\b[a-z\d_]*(?:secret|token|password|passwd|passphrase|api_?key|access_?key|private_?key)(["']?)\s*(?::=|=>|:\s*[\w.<>[\]]+(?:\s*\|\s*[\w.<>[\]]+)*\s+=|[:=])\s*/gi,
  /\b[A-Z\d_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Z\d_]*()\s*=\s*/g];
// its value up to where the text ends: in quotes that aren't closed yet, or one bare word, which may have a quote in it
const VALUE = /^(?:(["'`])((?:\\.|(?!\1)[^\\])*\\?)|((?:[^\s"'`]\S*)?))$/;
/** The value ({ at, end }) of a key that says secret, when the address at `at` is, or ends, that value. */
function ownKey(text, { at, end }) {
  const before = text.slice(Math.max(0, at - 1000), at);
  for (const key of KEYS.flatMap(re => [...before.matchAll(re)])) {
    const m = VALUE.exec(before.slice(key.index + key[0].length));
    if (!m) continue;
    const [, quote, quoted, bare] = m, value = quoted ?? bare;
    // a sentence in quotes that goes on after the address
    if (quote ? /\s/.test(value) && text[end] !== quote : isOver(value, key, before, text.slice(end, end + 1000))) continue;
    return { at: at - value.length, end };
  }
}
/** Whether a bare value is over before the address after it: that is the next key's ("?token=x&email=<address>"), a string of its own
 *  (`token = sign("<address>")`, `"token":null,"email":"<address>"`), or after the quotes the key itself is in (`href="/?token=x"><address>`). */
function isOver(value, key, before, after) {
  if (/[&,;][\w.-]+[:=]$/.test(value)) return true;
  const own = /[([{,:=|?+!](["'`])[^"'`]*$/.exec(value)?.[1];
  if (own && /["'`]/.exec(/^\S*/.exec(after)[0])?.[0] === own) return true;
  const word = /\S*$/.exec(before.slice(0, key.index))[0];
  return !key[1] && ['"', "'", "`"].some(q => value.includes(q) && word.split(q).length % 2 === 0);
}
const inText = (text, re) => [...text.matchAll(re)].map(m => ({ found: m[0], at: m.index, end: m.index + m[0].length }));
const byPlace = (a, b) => a.at - b.at || b.end - a.end;
/** For places asked in the order they come in: the one of `spans` that each touches, if any. */
function touching(spans) {
  const s = [];
  for (const p of [...spans].sort(byPlace)) if (s.length && p.at < s.at(-1).end) s.at(-1).end = Math.max(s.at(-1).end, p.end); else s.push({ ...p });
  let k = 0;
  return (p) => { while (k < s.length && s[k].end <= p.at) k++; return s[k]?.at < p.end ? s[k] : undefined; };
}
/**
 * `checker` for a text whose finds can be let through one by one: every name and computer in it, where `checker` tells of
 * the first (the longest, where one is part of another: "sample-game" and not "sample"). An address that may be part of a
 * password (in a value shaped like a secret, where a URL has what signs in, or given to a key that says secret) is that secret, with what to hide of the
 * line (`hide`); nothing in a secret is told by itself. A line can be a whole file, so no place is compared with every other.
 */
export function everyFind(o) {
  const test = checker(o);
  const all = [...(o.names ?? []).map(n => ["private name", namesRegex([n])]), ...(o.hosts ?? []).map(h => ["host", new RegExp(`(?<![A-Za-z0-9-])${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9-])`)])]
    .filter(([, re]) => re).map(([kind, re]) => [kind, new RegExp(re.source, "gi")]);
  return (text) => {
    const first = test(text), secrets = first.filter(f => f.secret);
    if (secrets.length === first.length) return first;
    // `checker` doesn't tell where its finds are: each is where its own search has it, as one address can end in another
    const told = new Map(secrets.map(f => [f.kind, f])), key = (p) => `${p.kind}\0${p.found}`, plain = new Set(first.filter(f => !f.secret).map(key));
    const places = [...all.flatMap(([kind, re]) => inText(text, re).map(p => ({ kind, ...p }))),
      ...[["email", EMAIL], ["home path", HOME_PATH], ["host", TAILNET]].flatMap(([kind, re]) => inText(text, re).map(p => ({ kind, ...p }))).filter(p => plain.has(key(p)))];
    places.sort(byPlace);
    const out = new Map(secrets.map((f, i) => [i, f])), spans = secrets.map(({ at, end }) => ({ at, end }));
    const shaped = touching(SECRETS.flatMap(([kind, re]) => inText(text, new RegExp(re.source, re.flags + "g")).map(p => ({ kind, ...p }))));
    for (const p of places) {
      if (p.kind !== "email") continue;
      const shape = shaped(p)?.kind, url = shape ? p : signsIn(text, p), part = url ?? ownKey(text, p);
      if (!part) continue;
      const kind = shape ?? (url ? "password in a URL" : "secret");
      spans.push({ at: part.at, end: part.end });
      if (!told.has(kind)) { told.set(kind, { kind, found: kind, secret: true }); out.set(kind, told.get(kind)); }
      (told.get(kind).hide ??= new Set()).add(text.slice(part.at, part.end));
    }
    const secret = touching(spans), reach = {};
    for (const p of places) {
      const inside = reach[p.kind] >= p.end && !out.has(key(p));
      reach[p.kind] = Math.max(reach[p.kind] ?? 0, p.end);
      if (!inside && !secret(p)) out.set(key(p), { kind: p.kind, found: p.found });
    }
    return [...out.values()];
  };
}

/**
 * The hits in a push: [{ commit, file, line, kind, found, text }], text masked. `refs`: git's pre-push lines
 * ([{ localRef, localSha, remoteRef, remoteSha }]); `o`: optionsFor's; `passes`: passesFor's, and with it, even empty, each
 * line's every find is told (everyFind).
 */
export function checkPush(repo, remote, refs, o = optionsFor(repo, MACHINE, {}, remote), passes) {
  const test = passes ? everyFind(o) : checker(o), allowed = allowTest(o.allow);
  const passed = (f) => !!passes && !f.secret && canPass({ kind: f.kind, value: f.found }) && passes.has(passKey({ kind: f.kind, value: f.found }));
  const hits = [];
  const look = (commit, t) => {
    const finds = test(t.text).filter(f => !passed(f) && !allowed(t.file.startsWith("(") ? "" : t.file, f.found));
    const hidden = finds.flatMap(f => [...(f.hide ?? [])]).sort((a, b) => b.length - a.length).reduce((line, v) => line.split(v).join("****"), t.text);
    for (const f of finds) hits.push({ commit, file: t.file, line: t.line, kind: f.kind, found: f.secret ? "" : f.found, text: t.line === 0 && t.file === t.text ? "(its path)" : mask(hidden) });
  };
  for (const sha of pushedCommits(repo, remote, refs)) for (const t of commitTexts(repo, sha)) look(sha.slice(0, 9), t);
  // an annotated tag's own message
  for (const r of refs) {
    if (!r.localSha || ZERO.test(r.localSha) || tryGit(repo, "cat-file", "-t", r.localSha) !== "tag") continue;
    const body = tryGit(repo, "cat-file", "tag", r.localSha).split("\n\n").slice(1).join("\n\n");
    body.split("\n").forEach((text, i) => look(r.localRef.replace(/^refs\/tags\//, ""), { file: "(tag message)", line: i + 1, text }));
  }
  return hits;
}

// ---- The release's name check at the pull request (T505, D-v0361): what a branch brings onto main, checked for the
// private names `ringmaster release publish` refuses (machineNames: the same list, never sent off the laptop), by `pr
// open` before it pushes and by `ringmaster merge` before it merges, so a name is refused at its PR, not at release.
// Only in a project with a public copy (`publicRepo`, D-T505scope): the others never publish, so they skip it. The
// project's own names pass in its own repo, and `pushAllow` lets a deliberate exception through, as every push's check.

/** The name check's options for `repo`: { public, names: the machine's private names but the project's own, allow: its
 *  `pushAllow` }. Only a project that publishes a public copy (config `publicRepo`) is checked (D-T505scope): for any
 *  other, `public` is false and `names` empty, so nothing is refused and nothing logged. */
export function nameOptions(repo, machine = MACHINE) {
  const p = projectPaths(findProject(repo)), mine = ownNames(p);
  const pub = typeof p.config?.publicRepo === "string" && p.config.publicRepo.trim() !== "";
  return { public: pub, names: pub ? machineNames(machine).filter(n => !mine.has(n)) : [], allow: Array.isArray(p.config?.pushAllow) ? p.config.pushAllow : [] };
}

/**
 * Each private name `head` brings onto `base` (from their merge base): in an added line, a new or renamed file's path,
 * or a binary file's bytes (read as latin1, as the release's findNames reads them). [{ file, line, text, found }], line
 * 0 for a path or a binary file, as the release's hits. `o`: nameOptions'.
 */
export function branchNames(repo, head, { base = "main", ...o } = nameOptions(repo)) {
  const re = namesRegex(o.names ?? []), allowed = allowTest(o.allow);
  if (!re) return [];
  const from = git(repo, "merge-base", base, head).trim();
  const patch = git(repo, "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "diff", "-U0", "--no-color", "--no-ext-diff",
    "--src-prefix=a/", "--dst-prefix=b/", from, head);
  const hits = [];
  const hit = (file, line, text, found) => { if (!allowed(file, found)) hits.push({ file, line, text: text.trim().slice(0, 160), found }); };
  for (const t of patchTexts(patch)) {
    const m = re.exec(t.text);
    if (m) hit(t.file, t.line, t.line === 0 ? "(its path)" : t.text, m[0]);
    if (!t.binary) continue;
    let bytes = "";
    try { bytes = execFileSync("git", ["-C", repo, "cat-file", "blob", `${head}:${t.file}`], { maxBuffer: 256 << 20 }).toString("latin1"); } catch {}
    const b = re.exec(bytes);
    if (b) hit(t.file, 0, `(binary: "${b[0]}" at byte ${b.index})`, b[0]);
  }
  return hits;
}

/** The lines a name refusal prints (the release's words, T505): each hit as file:line, then what wasn't done and the
 *  fix. `what`: "<branch> not pushed, no PR opened or updated", say. */
export function namesRefusal(what, hits, max = 40) {
  const out = hits.slice(0, max).map(h => `${h.file}${h.line ? `:${h.line}` : ""}: ${h.text}`);
  if (hits.length > max) out.push(`… and ${hits.length - max} more`);
  out.push(`${what}: ${hits.length} mention${hits.length === 1 ? "" : "s"} of a private project (above; the release refuses these too, T505). Only levain and ringmaster may be named in public: put neutral words in its place ("a project", "one project's T292"), the fix for anything that publishes. "pushAllow" in .ringmaster/config.json (a path glob, or "/regex/" tested on the name found) lets a deliberate exception through here, but the release still refuses it`);
  return out.join("\n");
}

/** The lines a refusal prints: each hit (at most `max`), then what to do. */
export function report(hits, max = 40) {
  const kinds = {};
  for (const h of hits) kinds[h.kind] = (kinds[h.kind] ?? 0) + 1;
  const out = [`Push refused (T306): ${hits.length} private thing${hits.length === 1 ? "" : "s"} in what it sends (${Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(", ")}); nothing was sent.`];
  for (const h of hits.slice(0, max)) out.push(`  ${h.commit} ${h.file}${h.line ? `:${h.line}` : ""}: ${h.kind}${h.found ? ` "${h.found}"` : ""}: ${h.text}`);
  if (hits.length > max) out.push(`  … and ${hits.length - max} more`);
  out.push(`Take it out (amend or rebase the commit), or, for a deliberate exception, add a path glob or "/regex/" (tested on what was found) to "pushAllow" in .ringmaster/config.json. Only levain and ringmaster may be named.`);
  return out;
}

/**
 * The refs a `git push [<remote>] [<refspec>…]` run in `repo` would send, worked out from the local refs as git's own
 * pre-push lines would give them: { remote, refs }. No remote: the branch's pushRemote, remote.pushDefault, its remote,
 * else origin. No refspec: every branch (`all`), else the branch checked out, onto its upstream on that remote or its own
 * name; `tags` adds every tag. The remote side is the remote's tracking ref (a folder's own ref) when there is one,
 * else "0". A URL that isn't a named remote: { remote, refs: [], unknown: true } (left to the hook, which git tells).
 * A wildcard refspec, ":" (every matching branch), tags followed (`followTags`, or push.followTags), or no refspec
 * where remote.<name>.push, remote.<name>.mirror or push.default=matching decides: { remote, refs: [], unresolved: why }.
 */
export function refsOfPush(repo, remote, refspecs = [], f = {}) {
  const cur = tryGit(repo, "symbolic-ref", "-q", "HEAD");
  const short = cur.replace(/^refs\/heads\//, "");
  const cfg = (k) => tryGit(repo, "config", "--get", k);
  remote ||= (short && cfg(`branch.${short}.pushRemote`)) || cfg("remote.pushDefault") || (short && cfg(`branch.${short}.remote`)) || "origin";
  const named = cfg(`remote.${remote}.url`) !== "";
  // a remote given as a folder says what it has (ls-remote, local); a URL that isn't a named remote can't be known here
  const folder = !named && !/^[a-z][a-z0-9+.-]*:\/\/|^[^/]+:/i.test(remote) ? remote.replace(/^file:\/\//, "") : "";
  if (!named && !folder) return { remote, refs: [], unknown: true };
  // what these send can't be worked out here: refused, saying why (the push can be made without them)
  const wild = refspecs.find(r => r.includes("*"));
  if (wild) return { remote, refs: [], unresolved: `the refspec "${wild}" is a wildcard, and the guard doesn't work out what it matches: push the branches by name` };
  if (refspecs.some(r => /^\+?:$/.test(r))) return { remote, refs: [], unresolved: `the refspec ":" pushes every matching branch, and the guard doesn't work out which: push the branches by name` };
  if (!refspecs.length && !f.all) {
    const conf = cfg(`remote.${remote}.push`) ? `remote.${remote}.push in git's config` : cfg(`remote.${remote}.mirror`) === "true" ? `remote.${remote}.mirror in git's config` : cfg("push.default") === "matching" ? "push.default=matching in git's config" : "";
    if (conf) return { remote, refs: [], unresolved: `${conf} decides what a push with no refspec sends, and the guard doesn't work it out: push the branch by name (git push ${remote} <branch>)` };
  }
  const follow = f.followTags ?? cfg("push.followTags") === "true";
  if (follow) return { remote, refs: [], unresolved: `${f.followTags ? "--follow-tags" : "push.followTags in git's config"} pushes the tags it finds, and the guard doesn't work out which: push the tags by name (git push ${remote} <tag>)${f.followTags ? "" : ", with --no-follow-tags"}` };
  const listed = folder ? new Map(tryGit(repo, "ls-remote", folder).split("\n").filter(Boolean).map(l => l.split("\t").reverse())) : null;
  const theirs = (dst) => (listed ? listed.get(dst) : dst.startsWith("refs/heads/") && tryGit(repo, "rev-parse", "-q", "--verify", `refs/remotes/${remote}/${dst.slice(11)}`)) || "0";
  const full = (r) => (r === "HEAD" || r === "@" ? cur : tryGit(repo, "rev-parse", "--symbolic-full-name", r) || r);
  const refs = [];
  const add = (src, dst) => {
    const localSha = tryGit(repo, "rev-parse", "-q", "--verify", src);
    if (localSha) refs.push({ localRef: src, localSha, remoteRef: dst, remoteSha: theirs(dst) });
  };
  if (refspecs.length) {
    for (const r of refspecs) {
      const [s0, d0] = r.replace(/^\+/, "").split(":");
      if (!s0) continue; // ":<dst>", a delete, sends nothing (a bare ":" is refused above)
      const src = full(s0);
      const d = d0 === undefined ? (s0 === "HEAD" || s0 === "@" ? cur : src) : d0 === "HEAD" || d0 === "@" ? cur : d0;
      add(src, d.startsWith("refs/") ? d : (src.startsWith("refs/tags/") ? "refs/tags/" : "refs/heads/") + d);
    }
  } else if (f.all) {
    for (const b of tryGit(repo, "for-each-ref", "--format=%(refname)", "refs/heads").split("\n").filter(Boolean)) add(b, b);
  } else if (cur && !f.tags) {
    const up = cfg(`branch.${short}.remote`) === remote ? cfg(`branch.${short}.merge`) : "";
    add(cur, up || cur);
  }
  if (f.tags || f.mirror) for (const t of tryGit(repo, "for-each-ref", "--format=%(refname)", "refs/tags").split("\n").filter(Boolean)) add(t, t);
  // everything the folder has already counts as sent
  if (listed) for (const sha of new Set(listed.values())) refs.push({ localRef: "", localSha: "", remoteRef: "", remoteSha: sha });
  return { remote, refs };
}

/** heavy's push of its working snapshot to the PC (T310, D-T309: copies sent to the PC for test runs aren't checked).
 *  heavy sets this to the URL it pushes to; the pass holds only when git pushes to that same URL and its host is the
 *  machine config's own `pc` (not RINGMASTER_PC or a project's heavy.pc), so the variable alone sends nothing anywhere
 *  else. A project's own pre-push hook still runs on that push. */
export const PC_PUSH = "RINGMASTER_PC_PUSH";
export function pcPass(url, env = process.env, machine = MACHINE) {
  const pc = String(machine.pc ?? "").trim();
  // "<host>::<address>" is git's remote-helper form (it runs a git-remote-<host> found on PATH): never the PC's ssh push
  if (!pc || !url || env[PC_PUSH] !== url || url.includes("::")) return false;
  return /^([^/:\s]+):(?!\/\/|:)(.+)$/.exec(url)?.[1] === pc;
}

/** git's pre-push stdin as refs. */
export const parseRefs = (s) => String(s).split("\n").map(l => l.trim().split(/\s+/)).filter(w => w.length === 4)
  .map(([localRef, localSha, remoteRef, remoteSha]) => ({ localRef, localSha, remoteRef, remoteSha }));

if (isMain(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "install") { const note = installNote(install(a ?? process.cwd())); if (note) console.error(`pre-push: ${a ?? "."}: installed, ${note}`); }
  else if (cmd === "install-all") {
    for (const p of MACHINE.projects ?? []) {
      if (!fs.existsSync(p)) continue;
      // a project a hand push isn't checked in goes to stderr, so sync shows it
      try { const r = install(p), note = installNote(r); (r.unchecked ? console.error : console.log)(`pre-push: ${p}: installed${note ? `, ${note}` : ""}`); }
      catch (e) { console.error(`pre-push: ${p}: not installed (${e.message.split("\n")[0]})`); process.exitCode = 1; }
    }
  } else if (cmd === "guard") {
    // the tool guard's run (core/tool-guard.mjs, in a child so it has a time limit): { remote, refs } on stdin, the hits
    // as JSON on stdout
    const { remote, refs } = JSON.parse(fs.readFileSync(0, "utf8"));
    const repo = a ?? process.cwd();
    process.stdout.write(JSON.stringify(checkPush(repo, remote, refs, undefined, passesFor(repo, pushUrls(repo, remote)))));
  } else if (cmd === "scan") {
    const repo = a ?? process.cwd();
    const refs = (b ? [b] : tryGit(repo, "for-each-ref", "--format=%(refname)", "refs/heads").split("\n").filter(Boolean))
      .map(r => ({ localRef: r, localSha: tryGit(repo, "rev-parse", r), remoteRef: r, remoteSha: "0" }));
    const remotes = tryGit(repo, "remote").split("\n").filter(Boolean);
    // not on any remote: the tracking refs of every remote, as the "have" side
    const o = optionsFor(repo, MACHINE, {}, remotes.includes("origin") ? "origin" : remotes[0] ?? "");
    const have = remotes.flatMap(r => tryGit(repo, "for-each-ref", "--format=%(objectname)", `refs/remotes/${r}`).split("\n").filter(Boolean));
    const hits = checkPush(repo, "", [...refs, ...have.map(s => ({ localRef: "", localSha: "", remoteRef: "", remoteSha: s }))], o);
    const kinds = {};
    for (const h of hits) kinds[h.kind] = (kinds[h.kind] ?? 0) + 1;
    console.log(JSON.stringify({ repo, commits: pushedCommits(repo, "", [...refs, ...have.map(s => ({ remoteSha: s }))]).length, hits: hits.length, kinds }));
  } else {
    // the hook: never let an error of its own stop a push silently: say so, and refuse (a check that can't run is a fail)
    let hits;
    try {
      const refs = parseRefs(fs.readFileSync(0, "utf8"));
      if (pcPass(a)) process.exit(0);
      hits = checkPush(process.cwd(), cmd ?? "", refs, undefined, passesFor(process.cwd(), [a]));
    }
    catch (e) { console.error(`pre-push (T306): the private-data check couldn't run (${String(e.message).split("\n")[0]}); push refused.`); process.exit(1); }
    if (hits.length) { for (const l of report(hits)) console.error(l); process.exit(1); }
  }
}
