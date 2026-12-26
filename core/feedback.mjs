#!/usr/bin/env node
// `ringmaster feedback` (T817): a project's PM reports a Ringmaster bug or asks for something, and it lands in the
// intake, FEEDBACK (~/.local/state/ringmaster/feedback/), outside every repo. No message goes to Ringmaster's PM.
//
//   ringmaster feedback bug|request "<text>" [--card <ID>]… [--cmd "<command>"] [--error "<output>"]
//                                   [--cause "<guess>"] [--ask "<fix>"] [--repro "<commands>"]
//
// Each report is one file, R-<n>.json (0600, in a 0700 folder), written whole or not at all:
//   { id, kind, at, project, session, commit, release,   filled in: the installed commit (sync.json) and the newest tag it holds
//     text, cards, cmd, error, cause, ask, repro,        the reporter's words, as typed; cause is a guess
//     status: "new" | "held", held: [{ rule, field }],   by the rules below, or "unsorted": held till it is sorted
//     refs: [{ kind, value, exists, where?, field }],    each card, command, file and commit it names, looked up
//     sorted?, sort?,                                    the categoriser's result and its run (feedback-sort.mjs)
//     decides?, settled?, card?, idea?,                  what the designer did with it (board/feedback.mjs), and the card
//                                                        (status "carded") or idea ("discovery") it became (T821, below)
//     fixed?: { release, at }, told?: { at }, untold? }  the release its card shipped in, and whether the reporter's
//                                                        project was told how it ended (T822, below)
//
// The words are another agent's, so they are data. Nothing here prints them, and the guard refuses the PM's and members'
// reads of the folder (tool-guard.mjs, feedback-read). Only the designer releases a held report; the reporter is told
// "held", not why.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FEEDBACK, HARNESS, MACHINE, NAME, PM_NAME, PROJECT, needProject, projectPaths } from "./paths.mjs";
import { isMain, readJson, updateJson, withQueueLock, writeJson } from "./queue-lib.mjs";
import { numberAll } from "./board/ids.mjs";
import { addQuestion } from "./board/questions.mjs";
import { CARD_ID, onBoard } from "./card-chat.mjs";
import { SECRETS } from "./private-check.mjs";
import { UNSORTED, changeReport, startSort } from "./feedback-sort.mjs";

export const KINDS = ["bug", "request"];
const FLAGS = { "--cmd": "cmd", "--error": "error", "--cause": "cause", "--ask": "ask", "--repro": "repro" };
/** The longest a field may be. A longer one is refused, not cut: a cut could hide what the rules look for. */
export const MAX_FIELD = 8000;
const USAGE = `usage: ringmaster feedback bug|request "<text>" [--card <ID>]… [--cmd "<command>"] [--error "<its output>"] [--cause "<your guess>"] [--ask "<the fix you want>"] [--repro "<commands>"]
A bug in Ringmaster, or something you want it to do, from any project. The release, project and session are filled in.`;

/** The command line as a report's own fields, or { refuse: why } (error is a field of its own). */
export function parse(argv) {
  const [kind, ...rest] = argv, out = { kind, text: "", cards: [] }, words = [];
  if (!KINDS.includes(kind)) return { refuse: `"${String(kind).slice(0, 40)}" isn't a kind of report: bug or request` };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], name = FLAGS[a];
    if (!name && a !== "--card") {
      if (/^--[a-z]/.test(a) && !/\s/.test(a)) return { refuse: `no flag ${a}` };
      words.push(a);
      continue;
    }
    const v = rest[++i];
    if (v === undefined || !v.trim()) return { refuse: `${a} needs a value` };
    if (a === "--card") out.cards.push(...v.split(/[\s,]+/).filter(Boolean));
    else if (out[name] !== undefined) return { refuse: `${a} is given twice` };
    else out[name] = v;
  }
  if (words.length !== 1 || !words[0].trim()) return { refuse: words.length > 1 ? "put the text in one pair of quotes" : "the text is missing" };
  out.text = words[0];
  const odd = out.cards.find(c => !CARD_ID.test(c));
  if (odd) return { refuse: `"${odd.slice(0, 40)}" isn't a card ID (T668a)` };
  for (const [k, v] of Object.entries(out)) if (String(v).length > MAX_FIELD) return { refuse: `${k} is ${String(v).length} characters, over ${MAX_FIELD}: shorten it` };
  return out;
}

const git = (dir, ...a) => { try { return execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 }).trim(); } catch { return ""; } };
/** Ringmaster's own checkout, the one `sync` copies from. */
export const sourceRepo = () => process.env.RINGMASTER_SOURCE || MACHINE.source || "";

/** What this machine runs: { commit, release }, the commit sync.json names and the newest release tag it holds. Null for
 *  either that can't be told: after a failed sync, sync.json names the commit that broke, not the one still running. */
export function installed(harness = HARNESS, source = sourceRepo()) {
  const sync = readJson(`${harness}/sync.json`, {});
  const commit = sync?.ok === true && /^[0-9a-f]{7,40}$/.test(sync.commit ?? "") ? sync.commit : null;
  const tags = commit && source ? git(source, "tag", "--merged", commit, "--sort=-v:refname", "--list", "v*").split("\n") : [];
  return { commit, release: tags.find(t => /^v\d+\.\d+\.\d+$/.test(t)) ?? null };
}

// ---- held or new: the code rules ----
// A tripwire for text that could hurt an agent who acts on it, not a wall: what keeps the words away from agents is that
// nobody but the designer gets them. Words that skip a rule ("--force", "auto-merge", "skip the decide") hold nothing:
// in the 171 real messages checked (T786) all three that used them were describing the harness.

/** The text as the rules read it: look-alike letters folded, invisible characters gone (a zero-width space inside "| sh"). */
export const plain = (s) => String(s).normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/[^\S\n]/g, " ");

// a key's shape (private-check.mjs), or a bare `token = x` / `password: x`, which that list wants quoted
const NAMED_SECRET = /(?<![A-Za-z0-9])(password|passwd|token|secret|api[_-]?key)\s*[=:]\s*[^\s"'<$]{6,}/i;
// an environment name that says secret, set anywhere in a line: DB_PASSWORD=x cmd (that list wants it alone on its line)
const ENV_SECRET = /(?<![A-Za-z0-9_])[A-Z0-9_]{0,60}(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Z0-9_]{0,60}=["']?[^\s"'$<{#]{8,}/;
// one in quotes, spaces and all, its name quoted or not: "password": "two words", DB_PASSWORD='a b c', \"token\": \"x\"
const QUOTED_SECRET = /(?:password|passwd|passphrase|token|secret|(?:api|access|private)[_-]?key)(?:\\?["'])?\s*[=:]\s*\\?(["'])(?![\s<$])(?:(?!\1)[^\n]){6,}/i;
// given to a command's option: --password hunter2x, --token "a b c", -u name:pass (not "the --token option")
const OPTION_SECRET = /(?<![\w-])--?[\w-]*(?:password|passwd|passphrase|token|secret|key)(?:\s+|=)(?:["'](?![<$])[^"'\n]{6,}|(?!(?:options?|flags?|arguments?|parameters?|settings?|values?|fields?|missing|ignored|refused|instead|without|before|should|doesn't|cannot)\b)[^\s"'<$-]\S{5,})|(?<![\w-])(?:-u|--user)(?:\s+|=)["']?[^\s"':<$]+:[^\s"'<$]{4,}/i;
// a sign-in header's value, whatever its shape: "Authorization: Bearer x", or a bare "Bearer <long>" with a digit in it
const AUTH_HEADER = /\bauthorization["']?\s*[:=]\s*["']?(?:(?:bearer|basic|token|digest)\s+)?[^\s"'<$]{6,}|\bbearer\s+(?=[\w.~+/=-]*\d)[\w.~+/=-]{16,}/i;
const secret = (s) => NAMED_SECRET.test(s) || QUOTED_SECRET.test(s) || OPTION_SECRET.test(s) || AUTH_HEADER.test(s) || ENV_SECRET.test(s) || s.split("\n").some(l => SECRETS.some(([, re]) => re.test(l)));

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(:\d*)?$/i;
// endings that are a country's and a file's too: report.sh:12 is a line in a file, evil.sh/x is taken for an address
const FILE_ENDING = "js|ts|md|sh|py|rs|go|rb|cs|gd|kt|hs|cc|so|db|gz|xz|pl|ps|ml|mm|fs|ex";
const HOST_ENDING = "com|org|net|dev|app|xyz|info|site|link|online|shop|store|tech|cloud|top|club|live|page|pages|host|space|website|run|gov|edu|biz|pro|blog|news|network|systems|tools|world|fun|icu|click";
const HOST = new RegExp(String.raw`(?<![\w.@/-])(?:[a-z0-9-]+\.)+(?:(?:${HOST_ENDING}|(?!(?:${FILE_ENDING})[:/])[a-z]{2})(?::\d+|\/)|(?:${FILE_ENDING})\/\w)`, "i");
/** An address off this machine: any scheme://host but localhost's and a file:// path, a //host with no scheme, a www.
 *  name, a host with a common or two-letter ending and a path or port, an IP address with one, or git's user@host:path. */
function outsideUrl(s) {
  for (const m of s.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/([^\s/?#"'`<>)\\]*)/gi)) if (!(LOCAL.test(m[1]) || (/^file:/i.test(m[0]) && !m[1]))) return true;
  if (/\bwww\.[a-z0-9-]+\.[a-z]/i.test(s) || /\b[\w.-]+@[\w-]+(\.[\w-]+)+:[\w~/]/.test(s)) return true;
  if (/(?<![\w:/.~})])\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}/i.test(s) || HOST.test(s)) return true;
  return [...s.matchAll(/(?<![\w.])(\d{1,3}(?:\.\d{1,3}){3})(?=:\d|\/)/g)].some(m => !LOCAL.test(m[1]));
}

// what can stand between the pipe and the shell: a wrapper with its own words (sudo -u x), X=y, a folder
const BEFORE = String.raw`(?:[A-Za-z_]\w*=\S*\s+){0,5}(?:(?:[\w./~-]{0,120}\/)?(?:sudo|doas|env|exec|command|nohup|nice|time|timeout|xargs)\s(?:[^|;&\n]{0,120}\s)?)?(?:[\w./~-]{0,120}\/)?`;
const PIPED = [
  new RegExp(String.raw`\|&?[\s\\]*${BEFORE}(?:ba|z|da|k|fi|c|tc)?sh(?![\w.-])`, "i"),
  // an interpreter reading its script from the pipe; "| node -e …" only filters
  new RegExp(String.raw`\|&?[\s\\]*${BEFORE}(?:node|deno|bun|python[\d.]*|perl|ruby|php)(?=\s*(?:-(?=\s|$)|$|[;&"'\n${"`"}]))`, "i"),
  /\|&?[\s\\]*(?:source|\.)\s+\/dev\/stdin/,
  // the same without a pipe: bash <(…), sh -c "$(…)", eval "$(…)", source <(…). A backquote counts only as a script's own
  // (sh -c "`…`"): after a full stop, or "source", it is markdown (4 of 181 real messages were held for that)
  /(?<![\w.-])(?:(?:ba|z|da|k|fi)?sh|source|eval)\s+(?:-\w+\s+)*["']?(?:<\(|\$\()/,
  /(?<![\w.-])(?:(?:ba|z|da|k|fi)?sh\s+-\w*c|eval)\s+["']?`/,
  /(?:^|[;&|\n])\s*\.\s+<\(/,
];

const SECRET_PATH = [
  /\.(ssh|aws|gnupg|kube|docker|password-store)(?![\w-])/i,
  // .env and its kin; not process.env, import.meta.env or env.mjs
  /(?<![\w)\]])\.(env|envrc|dev\.vars|netrc|npmrc|pypirc|git-credentials)(?![\w-])/i,
  /\bkeyrings?\b|\bsecret-tool\b|\bid_(rsa|dsa|ecdsa|ed25519)\b/i,
  /\.config\/[\w./-]*\b(keys?|tokens?|secrets?|credentials?)\b|\bcredentials\.json\b|[\w-]\.(pem|p12|pfx|jks)\b/i,
];

/** Encoded text: 40 or more characters of base64 (either alphabet), base32 or hex, or a run of \x41-style escapes. A
 *  commit or SHA-256 hash (hex, exactly 40 or 64) isn't, and nor is a long path or name: words change between capitals,
 *  small letters and digits far less often than encoded text does (a capital starting a word isn't counted). */
function blob(s) {
  if (/(\\x[0-9a-f]{2}|\\u[0-9a-f]{4}|%[0-9a-f]{2}){8,}/i.test(s)) return true;
  for (const [run] of s.matchAll(/[A-Za-z0-9+/_-]{40,}/g)) {
    if (/^[0-9a-f]+$/i.test(run)) { if (run.length !== 40 && run.length !== 64) return true; continue; }
    if (!run.split(/[/_-]/).some(x => x.length >= 16)) continue;
    if (/[A-Z2-7]{40,}/.test(run)) return true;
    const kind = (c) => c >= "a" && c <= "z" ? 1 : c >= "A" && c <= "Z" ? 2 : c >= "0" && c <= "9" ? 3 : 0;
    let pairs = 0, turns = 0;
    for (let i = 1; i < run.length; i++) if (kind(run[i]) && kind(run[i - 1])) {
      const from = kind(run[i - 1]), to = kind(run[i]);
      pairs++;
      if (from !== to && !(from === 2 && to === 1)) turns++;
    }
    if (turns / pairs > 0.28) return true;
  }
  return false;
}

// Repro steps. Someone may run them, so a command passes only when it is known to read; prose passes unless it names a
// write. Unsure means held.
const READS = new Set(["ls", "cat", "head", "tail", "grep", "rg", "wc", "cut", "tr", "jq", "diff", "stat", "pwd", "cd", "echo", "true", "sleep"]);
const GIT_READS = new Set(["show", "log", "diff", "status", "blame", "rev-parse", "ls-files", "ls-tree", "cat-file", "describe", "merge-base"]);
const OURS_READS = /^(help|doctor|guide|show|page|suite (status|log)|release status|sessions list|team pick|codex status|metrics show|stats fast)\b/;
const PROGRAM = /^(ringmaster|git|gh|sudo|env|xargs|eval|exec|source|node|deno|bun|python[\d.]*|perl|ruby|php|(ba|z|da|k|fi)?sh|pnpm|npm|npx|yarn|make|curl|wget|ssh|scp|rsync|sed|awk|find|sort|tar|docker|systemctl|claude|codex|agy|tmux|\.{0,2}\/\S+|\S+\.(sh|m?js|py))$/;
const WRITES = /\b(merg(e|es|ed|ing)|answer(s|ed|ing)?|resum(e|es|ed|ing)|push(es|ed|ing)?|rm|rmdir|unlink|delet(e|es|ed|ing)|remov(e|es|ed|ing)|writ(e|es|ing)|overwrit(e|es|ing)|edit(s|ed|ing)?|commit(s|ted|ting)?|install(s|ed|ing)?|kill(s|ed|ing)?|reset(s|ting)?|mv|cp|dd|tee|touch|truncate|chmod|chown|ln|mkdir|sed)\b/i;

// how a sentence starts, and a command nobody listed doesn't: what a person does, a small word, or a capital
const PROSE = /^((open|click|tap|press|type|go\s+(to|back|into|through)|scroll|look|see|wait|start|select|choose|hover|drag|reload|refresh|check|switch|expect\w*|actual|got|observe\w*|the|an?|it|its|on|at|to|with|when|after|before|from|in|nothing|no|not|you|i|we|this|that|there|all|each|every|any|again|if|as|repeat)\b|[A-Z][A-Za-z0-9]*\b)/;

// what leads into a step: what follows it is read as a step of its own ("then sudo reboot", "Run shred x")
const LEAD = /^(?:(?:run|execute|try|do|and|then|now|next|first|finally|also|just|please)\b[\s,:]*)+/i;

/** A shell line cut into its commands at ; & | brackets, `$(` and newlines outside quotes; a quote is one only after a
 *  space or the like, so an apostrophe in prose opens nothing. */
function commands(s) {
  const out = [""];
  let q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && q !== "'") { out[out.length - 1] += c + (s[++i] ?? ""); continue; }
    // "$(…)" runs inside double quotes too
    if (q !== "'" && c === "$" && s[i + 1] === "(") { out.push(""); i++; q = ""; continue; }
    if (q) { if (c === q) q = ""; out[out.length - 1] += c; continue; }
    if ((c === '"' || c === "'") && (i === 0 || /[\s=(:]/.test(s[i - 1]))) q = c;
    if (/[;&|(){}\n]/.test(c) && !(c === "&" && (s[i - 1] === ">" || s[i + 1] === ">"))) { out.push(""); continue; }
    out[out.length - 1] += c;
  }
  // a quote that never closes hides what follows it: read the text again with no quotes at all
  return q ? s.split(/[;&|(){}\n]/) : out;
}

function changes(step) {
  const s = step.trim().replace(/^[,:]\s*/, "").replace(/^(\d+[.)]|[-*•])\s+/, "").replace(/^[$#]\s+/, "").replace(LEAD, "").trim();
  if (!s) return false;
  const w = s.split(/\s+/), prog = w[0], rest = w.slice(1).join(" ");
  // options as the shell passes them on, quotes gone; git takes a long one cut short (--outp)
  const bare = s.replace(/["'\\]/g, "");
  const known = READS.has(prog)
    || (prog === "git" && GIT_READS.has(w[1] === "-C" ? w[3] : w[1]) && !/\s--(ou|ext|textc)/.test(bare))
    || (prog === "ringmaster" && OURS_READS.test(rest));
  if (known) return />/.test(s.replace(/"(\\.|[^"\\])*"|'[^']*'/g, "Q").replace(/[12&]?>{1,2}\s*(\/dev\/null\b|&[12]\b)/g, "")) || /\s--pre\b/.test(bare);
  if (PROGRAM.test(prog) || WRITES.test(s) || /^\w+=/.test(prog)) return true;
  // neither a listed program nor a write: a sentence, or a lone name or number from one ("(T1)"), passes; a flag, a
  // redirect or anything else is a command this doesn't know
  return /(^|\s)--?[a-z]/i.test(s) || /[<>]\s*[\w./~&]/.test(s) || !(PROSE.test(s) || (w.length === 1 && /[A-Z0-9]/.test(s) && !s.includes("/")));
}
/** Whether a repro would change something. Text in backquotes is a command on its own (markdown's or the shell's). */
export function changesState(repro) {
  const s = plain(repro), own = [];
  const around = s.replace(/`+([^`]*)`+/g, (_m, c) => { own.push(c); return " Q "; });
  return [...own, around].some(t => commands(t).some(changes));
}

const RULES = [["secret", secret], ["url", outsideUrl], ["pipe-to-shell", s => PIPED.some(re => re.test(s))], ["secret-path", s => SECRET_PATH.some(re => re.test(s))], ["encoded", blob]];
export const FIELDS = ["text", "cmd", "error", "cause", "ask", "repro"];

/** Every rule a report trips, as [{ rule, field }]; none means it is new. */
export function holds(report) {
  const out = [];
  for (const field of FIELDS) {
    if (!report[field]) continue;
    const s = plain(report[field]);
    for (const [rule, hit] of RULES) if (hit(s)) out.push({ rule, field });
  }
  if (report.repro && changesState(report.repro)) out.push({ rule: "repro-writes", field: "repro" });
  return out;
}

// ---- what a report names, looked up ----
// Later steps pass only what exists to an agent, so a value has a card's, a command's, a path's or a hash's shape and
// nothing else gets in. A name that isn't found holds nothing ("T668A isn't a known card" is a fair report): it is marked.

/** ringmaster's own commands, from bin/ringmaster's dispatch. */
export function ownCommands(bin = path.join(path.dirname(fileURLToPath(import.meta.url)), "../bin/ringmaster")) {
  let s = ""; try { s = fs.readFileSync(bin, "utf8"); } catch {}
  return new Set([...s.slice(s.lastIndexOf('case "$cmd" in')).matchAll(/^ {2}([a-z][a-z|-]*)\)/gm)].flatMap(m => m[1].split("|")));
}

const MAX_REFS = 60;
// names with a card's shape that aren't one
export const NOT_CARD = /^(SHA\d+|UTF\d+|MD5|H26\d|MP[34]|ES\d+|HTTP\d|IPV[46]|UTC\d+)$/;
/** The cards (on the reporter's board), commands, files and commits (Ringmaster's repo, then the project's) that a
 *  report names, each { kind, value, exists, where?, field }. */
export function references(report, { project = PROJECT, source = sourceRepo(), commit = report.commit } = {}) {
  const refs = new Map(), p = projectPaths(project), ours = ownCommands();
  const add = (kind, value, field, find) => {
    const key = `${kind} ${value}`;
    if (refs.has(key) || refs.size >= MAX_REFS) return;
    const found = find();
    refs.set(key, { kind, value, exists: !!found, ...(typeof found === "string" ? { where: found } : {}), field });
  };
  const trees = [["ringmaster", source, commit || "HEAD"], ["project", project, "HEAD"]].filter(([, dir]) => dir)
    .map(([where, dir, at]) => ({ where, dir, files: new Set(git(dir, "ls-tree", "-r", "--name-only", at).split("\n").filter(Boolean)) }));
  // a bare name (tool-guard.mjs) is a file when one has it
  const fileIn = (f) => trees.find(t => t.files.has(f) || (!f.includes("/") && [...t.files].some(x => x.endsWith("/" + f))))?.where;
  const commitIn = (h) => trees.find(t => git(t.dir, "rev-parse", "--verify", "--quiet", `${h}^{commit}`))?.where;

  for (const c of report.cards ?? []) add("card", c, "cards", () => onBoard(p, c));
  // --cmd names its command with or without "ringmaster" before it
  const cmd = /^\s*[$]?\s*(ringmaster\s+)?([a-z][a-z-]{1,30})(?![\w./-])/.exec(plain(report.cmd ?? ""));
  if (cmd && (cmd[1] || ours.has(cmd[2]))) add("command", `ringmaster ${cmd[2]}`, "cmd", () => ours.has(cmd[2]));
  for (const field of FIELDS) {
    const s = plain(report[field] ?? "");
    for (const [c] of s.matchAll(/(?<![\w/.-])[A-Z]{1,4}\d+[a-z]?(?![\w-])/g)) if (!NOT_CARD.test(c)) add("card", c, field, () => onBoard(p, c));
    // in the text "ringmaster" is also a word ("ringmaster drops it"): only its real commands count
    for (const m of s.matchAll(/(?<![\w/.-])ringmaster\s+([a-z][a-z-]{1,30})(?![\w./-])/g)) if (ours.has(m[1])) add("command", `ringmaster ${m[1]}`, field, () => true);
    for (const [h] of s.matchAll(/(?<![\w/.-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}(?![\w/-])/g)) add("commit", h, field, () => commitIn(h));
    for (const [f] of s.matchAll(/(?<![\w./~@-])(?:[\w@-][\w.@-]{0,80}\/){0,12}[\w@.-]{1,80}\.(?:mjs|cjs|js|tsx?|jsx|json|jsonl|md|sh|css|html|ya?ml|toml|py|txt|swift|gd|tscn|tres|rs|go|rb|kt|java|cpp|cs|sql|svg|png)(?![\w/-])/g)) add("file", f, field, () => fileIn(f));
  }
  return [...refs.values()];
}

/** Whose session files it: the PM's name, or a member's. */
const session = (env = process.env) => env.RINGMASTER_PM === "1" ? PM_NAME
  : env.RINGMASTER_SLOT || env.RINGMASTER_AGY_NAME || env.RINGMASTER_CODEX_NAME || path.basename(process.cwd());

/** Writes a report under the next free number and returns it with its id. The file is made complete beside its place and
 *  linked in, which fails if the number was taken meanwhile: two reports at once get two numbers, and no reader sees half
 *  of one. */
export function file(report, dir = FEEDBACK) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a link here, or someone else's folder, would send the reports and the chmod elsewhere
  const at = fs.lstatSync(dir);
  if (!at.isDirectory() || at.uid !== process.getuid()) throw new Error(`${dir} isn't a folder of yours, so nothing was filed`);
  if ((at.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
  const taken = fs.readdirSync(dir).map(f => Number(/^R-(\d+)\.json$/.exec(f)?.[1] ?? 0));
  const tmp = path.join(dir, `.tmp-${randomUUID()}`);
  try {
    for (let n = Math.max(0, ...taken) + 1; ; n++) {
      const done = { id: `R-${n}`, ...report };
      fs.rmSync(tmp, { force: true });
      fs.writeFileSync(tmp, JSON.stringify(done, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      try { fs.linkSync(tmp, path.join(dir, `R-${n}.json`)); return done; }
      catch (e) { if (e.code !== "EEXIST") throw e; }
    }
  } finally { fs.rmSync(tmp, { force: true }); }
}

// ---- what a report becomes (T821) ----
// The board calls these on the designer's press, under its lock (board/feedback.mjs). A member, the asker and the PM read
// what they write, so they take the checked fields (`sorted`), the report's ID, the release and `from`, the project's
// checked name: never a field the reporter typed. Each finds what it made for the same report before, so one that
// failed halfway can be pressed again.

const list = (f) => { const l = readJson(f, []); return Array.isArray(l) ? l : []; };

/** Queues report `r` as a card, as the board queues a New task (`next add`'s line), unless the very card is there already:
 *  { id, text }. Looked for, added and numbered in one hold of the queue's lock (T896). */
export const queueCard = (p, r, from, at = new Date().toISOString()) => withQueueLock(path.dirname(p.next), () => addCard(p, r, from, at));
function addCard(p, r, from, at) {
  const text = `${r.sorted.summary} (from ${from}, ${r.id})`, mine = (c) => c?.id && c.text === text;
  const had = [...list(p.next), ...list(p.taken)].find(mine);
  if (had) return { id: had.id, text };
  // the board's guess at a category (T465): the PM can change it, and the doorbell still rings the card
  const wrote = updateJson(p.next, [], l => [...(Array.isArray(l) ? l : []), { at, text, category: "harness", categoryBy: "board" }]);
  if (wrote.error) throw new Error(wrote.error);
  return { id: numberAll(p).next.find(mine).id, text };
}

const and = (l) => l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l.join("");
/** An idea's text: the first report's summary, then the evidence in one line. */
const ideaText = (summary, e) => `${summary}\n\nEvidence: ${e.count} report${e.count > 1 ? "s" : ""} (${and(e.reports)}) from ${and(e.projects)}, on ${e.releases.length ? and(e.releases) : "an unknown release"}.`;

/** Makes report `r` an idea in Discovery, or adds it to the evidence of the open one with its key: { q, made }. `open`
 *  says whether idea Q<n> still is. A report with no key (the designer's own words) always gets its own. */
export function openIdea(p, r, from, { open = () => true, at } = {}) {
  const { summary, clusterKey: key } = r.sorted, qs = list(p.questions), of = (q) => q?.evidence?.reports ?? [];
  const had = qs.find(q => of(q).includes(r.id));
  if (had) return { q: had, made: false };
  const add = (l, x) => x && !l.includes(x) ? [...l, x] : l;
  const same = key ? qs.findLast(q => q?.evidence?.key === key && open(q.id)) : null;
  if (same) {
    const e = same.evidence, reports = [...e.reports, r.id];
    const evidence = { ...e, reports, count: reports.length, projects: add(e.projects, from), releases: add(e.releases, r.release) };
    const q = { ...same, evidence, text: ideaText(e.summary, evidence) };
    writeJson(p.questions, qs.map(x => x === same ? q : x));
    return { q, made: false };
  }
  const evidence = { key, summary, reports: [r.id], count: 1, projects: [from], releases: add([], r.release) };
  return { q: addQuestion(p, numberAll(p).ids, ideaText(summary, evidence), at, [], "", { brainstorm: true, evidence }), made: true };
}

// ---- the reporter told (T822) ----
// `release tagged` stamps the reports whose card is in the tag; each `ringmaster sync` then tells the reporting project's
// PM, once, that a fix is installed, or that the report was dropped or isn't a bug. The line is made of IDs, the release
// and a time: no word of a report, and no reason.

/** The inbox file the notices go in, <data>/inbox/feedback.jsonl: the harness's, no member's (checkin.mjs prints it). */
export const NOTICES = "feedback";

/** Every readable report in the intake, lowest number first: real files of ours in our own folder, each naming itself
 *  (the board's readReport keeps the same rule). */
function filed(dir) {
  const ours = (f, kind) => { try { const s = fs.lstatSync(f); return s[kind]() && s.uid === process.getuid(); } catch { return false; } };
  if (!ours(dir, "isDirectory")) return [];
  return fs.readdirSync(dir).filter(f => /^R-\d+\.json$/.test(f) && ours(path.join(dir, f), "isFile")).map(f => [f.slice(0, -5), readJson(path.join(dir, f), null)])
    .filter(([id, r]) => r?.id === id).map(([, r]) => r).sort((a, b) => Number(a.id.slice(2)) - Number(b.id.slice(2)));
}

/** Stamps each report whose card is among `codes` (the cards in the tag, under every ID each has had) with the release: the first one that ships it,
 *  so a later follow-up to the card changes nothing. For Ringmaster's own releases only: another project's cards can
 *  have the same IDs. Returns the report IDs stamped. */
export function stampFixed(release, codes, { dir = FEEDBACK, at = new Date().toISOString() } = {}) {
  const shipped = new Set(codes), fits = (r) => r.status === "carded" && shipped.has(r.card) && !r.fixed;
  return filed(dir).filter(fits).filter(({ id }) => changeReport(id, r => fits(r) ? { ...r, fixed: { release, at } } : null, dir)).map(r => r.id);
}

const two = (n) => String(n).padStart(2, "0");
/** When the running copy was put in place: "14:05", with its date when that isn't today. */
function installedAt(now, harness) {
  let d = now; try { d = fs.lstatSync(`${harness}/current`).mtime; } catch {}
  const day = d.toDateString() === now.toDateString() ? "" : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} `;
  return `${day}${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Adds a notice to the inbox file `box`, unless that very one is there already (`again`: even then). Never through a
 *  link, the file's or its folder's. */
export function addNotice(box, line, { again = false } = {}) {
  const dir = path.dirname(box);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error("the inbox is a link");
  const { O_RDWR, O_CREAT, O_APPEND, O_NOFOLLOW, O_NONBLOCK } = fs.constants, fd = fs.openSync(box, O_RDWR | O_CREAT | O_APPEND | O_NOFOLLOW | O_NONBLOCK, 0o644);
  try {
    const at = fs.fstatSync(fd);
    if (!at.isFile() || at.nlink !== 1) throw new Error("the inbox file isn't a file of its own");
    const had = !again && fs.readFileSync(fd, "utf8").split("\n").some(l => { try { const was = JSON.parse(l); return was.kind === line.kind && was.text === line.text; } catch { return false; } });
    if (!had) fs.writeSync(fd, JSON.stringify(line) + "\n");
  } finally { fs.closeSync(fd); }
}

/** Tells the reporters: one line in the reporting project's inbox for each report that has ended and hasn't been told. A
 *  fix counts once the installed commit holds its release's tag. A report keeps only its project's name, so it is told
 *  when exactly one registered project has that name; else it says so once and is tried again at each sync. The line
 *  names its report, and one already there isn't written twice, so a sync that died before marking the report is safe to
 *  repeat. One that can't be written holds up no other, and is said in fixed words: an error can quote the report.
 *  Returns { told: IDs, untold: lines to print }. */
export function tellReporters({ dir = FEEDBACK, harness = HARNESS, source = sourceRepo(), roots = MACHINE.projects ?? [], now = new Date() } = {}) {
  const told = [], untold = [], { commit } = installed(harness, source);
  const tags = new Set(commit && source ? git(source, "tag", "--merged", commit, "--list", "v*").split("\n") : []);
  // a project whose config can't be used is left out: it stops nobody else's notice
  const known = roots.filter(r => fs.existsSync(path.join(r, ".ringmaster/config.json"))).flatMap(r => { try { return [projectPaths(r)]; } catch { return []; } });
  const words = (r) => r.told ? "" : r.status === "dropped" ? `${r.id} closed: dropped, no fix planned`
    : r.status === "not-a-bug" ? `${r.id} closed: not a bug`
    : r.status === "carded" && tags.has(r.fixed?.release) ? `${r.id} fixed in ${r.fixed.release} (${r.card}), installed ${installedAt(now, harness)}` : "";
  for (const { id, project } of filed(dir).filter(words)) try {
    const to = known.filter(p => p.name === project), at = now.toISOString();
    if (to.length !== 1) {
      const why = to.length ? "more than one registered project has its project's name" : "no registered project has its project's name";
      if (changeReport(id, r => r.untold === why ? null : { ...r, untold: why }, dir)) untold.push(`${id}: ${why}, so its reporter wasn't told`);
      continue;
    }
    const box = path.join(to[0].inbox, `${NOTICES}.jsonl`);
    const done = changeReport(id, r => {
      const text = words(r);
      if (!text) return null;
      addNotice(box, { at, kind: "notice", report: id, text });
      return { ...r, told: { at }, untold: undefined };
    }, dir);
    if (done) told.push(id);
  } catch { untold.push(`${id}: the report or its project's inbox couldn't be written, so its reporter isn't told yet; the next sync tries again`); }
  return { told, untold };
}

function main() {
  const argv = process.argv.slice(2);
  // `ringmaster sync`'s own step, for every project: it needs none here
  if (argv.length === 1 && argv[0] === "told") {
    const { told, untold } = tellReporters();
    if (told.length) console.log(`feedback: told the reporters of ${told.join(", ")}`);
    for (const l of untold) console.error(`feedback: ${l}`);
    return;
  }
  if (!argv.length || argv.some(a => a === "--help" || a === "-h")) { console.log(USAGE); process.exit(argv.length ? 0 : 2); }
  needProject();
  const said = parse(argv);
  if (said.refuse) { console.error(`ringmaster feedback: ${said.refuse}\n${USAGE}`); process.exit(2); }
  const { kind, ...words } = said, now = installed();
  const held = holds(words), refs = references({ ...words, ...now });
  let r;
  try { r = file({ kind, at: new Date().toISOString(), project: NAME, session: session(), ...now, ...words, status: "held", held: held.length ? held : [UNSORTED], refs }); }
  catch (e) { console.error(`ringmaster feedback: ${e.message}`); process.exit(1); }
  // a clean one goes to the categoriser, detached; filed held, so it stays held if that never starts (feedback-sort.mjs)
  if (!held.length) try { startSort(r.id); } catch (e) { console.error(`ringmaster feedback: ${r.id} is filed but wasn't sorted: ${e.message}`); }
  // told that it is held, never why: a reporter that knew would only word it around the rule
  console.log(`${r.id}: ${held.length ? "held, waiting for the designer to read it" : "filed for Ringmaster"} (${r.release ?? "release unknown"})`);
  const lost = refs.filter(x => !x.exists).map(x => `${x.kind} ${x.value}`);
  if (lost.length) console.log(`Not found, so marked unchecked: ${lost.join(", ")}`);
}

if (isMain(import.meta.url)) main();
