// The private-names check (T249, T304): the public copy names no project but levain and ringmaster. The names are
// every project the machine config registers (its config name, its folder's name and its PM's name without "pm-") and
// the machine config's `privateNames` (kept there, off the public repo). `ringmaster release publish` runs it on the
// snapshot and the notes before anything is pushed; one function, `findNames`, for any other check to call.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectPaths } from "./paths.mjs";

/** Names that may appear in public (T249). */
export const ALLOWED = /levain|ringmaster/i;

/** The private names to look for: each project's name, its folder's name and its PM's name without "pm-" (`projects`:
 *  [{ name, project, pmName }], as projectPaths gives them), and `extra`; those ALLOWED left out, each once. */
export function privateNames(projects = [], extra = []) {
  const all = [...projects.flatMap(p => [p.name, p.project ? path.basename(p.project) : "", String(p.pmName ?? "").replace(/^pm-/, "")]), ...extra];
  return [...new Set(all.map(n => String(n ?? "").trim().toLowerCase()).filter(n => n && !ALLOWED.test(n)))];
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** One regex for the names, any case, words joined by "-", "_", ".", a space or nothing ("sample-game", "sample game",
 *  "SampleGame"); null for no names. */
export function namesRegex(names) {
  const parts = names.map(n => n.split(/[-_ .]+/).filter(Boolean).map(esc).join("[-_ .]?")).filter(Boolean);
  return parts.length ? new RegExp(parts.join("|"), "i") : null;
}

/** Whether a file's contents are binary: a NUL in its first 8 KB. */
export const isBinary = (buf) => buf.subarray(0, 8192).includes(0);
/** Each private name in folder `dir`'s files (not .git): in a path; on a line of a text file; anywhere in a binary
 *  file's raw bytes (read as latin1, so text in a PNG chunk or EXIF counts); in a link's target; and in `notes`.
 *  [{ file, line, text }], line 0 for a path, a binary file or a link. */
export function findNames(dir, names, notes = "") {
  const re = namesRegex(names), hits = [];
  if (!re) return hits;
  const scan = (file, text) => text.split("\n").forEach((l, i) => { if (re.test(l)) hits.push({ file, line: i + 1, text: l.trim().slice(0, 160) }); });
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = rel ? `${rel}/${e.name}` : e.name;
      if (f === ".git") continue;
      if (re.test(e.name)) hits.push({ file: f, line: 0, text: "(its path)" });
      if (e.isDirectory()) { walk(f); continue; }
      if (e.isSymbolicLink()) {
        const to = fs.readlinkSync(path.join(dir, f));
        if (re.test(to)) hits.push({ file: f, line: 0, text: `(its link target: ${to.slice(0, 160)})` });
        continue;
      }
      if (!e.isFile()) continue;
      const buf = fs.readFileSync(path.join(dir, f));
      if (!isBinary(buf)) { scan(f, buf.toString("utf8")); continue; }
      const m = re.exec(buf.toString("latin1"));
      if (m) hits.push({ file: f, line: 0, text: `(binary: "${m[0]}" at byte ${m.index})` });
    }
  };
  walk("");
  scan("(the release notes)", notes);
  return hits;
}

/** The private names for machine config `machine` ({ projects?: string[], privateNames?: string[], publicWords?:
 *  string[] }): `publicWords` are plain words taken off the list (D-T306word: a PM's name that is also an English
 *  word, such as "wombat", leaves the list; "wombat-ai" stays). */
export const machineNames = (machine) => {
  const pub = new Set((Array.isArray(machine?.publicWords) ? machine.publicWords : []).map(w => String(w).trim().toLowerCase()));
  return privateNames((machine?.projects ?? []).map(d => projectPaths(d)), machine?.privateNames ?? []).filter(n => !pub.has(n));
};

// ---- Every push's check (T306, D-T306): the private names above plus keys and secrets, strangers' email addresses,
// paths in this machine's own user's home folder (/home/<user>/, /Users/<user>/; D-fakehome) and the machine config's host names. `checker` makes the test
// for one line of text; core/pre-push.mjs runs it on everything a push sends. A secret's value is never printed: `mask`
// hides it in the line a hit shows.

/** Key and secret shapes: [kind, regex]; a regex's last group, when it has one, is the secret (else the whole match). */
export const SECRETS = [
  ["private key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["API key", /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ["Stripe key", /\b[rs]k_live_[0-9A-Za-z]{16,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["password in a URL", /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:([^\s@/]{3,})@/i],
  // .env style: an upper-case name that says secret, = a literal (not $X, ${X} or <X>)
  ["secret (.env)", /^\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)[A-Z0-9_]*\s*=\s*(["']?)([^\s"'$<{#][^\s"']{7,})\1\s*(?:#.*)?$/],
  // a quoted literal given to a key that says secret, in code, JSON or YAML
  ["secret", /["']?\b[A-Za-z0-9_]*(?:secret|token|password|passwd|passphrase|api_?key|access_?key|private_?key)["']?\s*[:=]\s*(["'])([^"'\s$<{]{8,})\1/i],
];
// a secret's value that is a placeholder, or too plain to be one (no digit and short), isn't a hit
// (x's, "changeme", a test's fake, plain words such as "current-password" or "--color-text")
const PLACEHOLDER = /^(?:x+|\*+|\.+|change[-_]?me|password|secret|redacted|your[-_]|<)|test|fake|mock|dummy|example|placeholder|sample/i;
const literal = (v) => !PLACEHOLDER.test(v) && !/^[-_.]*[a-z]+(?:[-_.]+[a-z]+)*$/i.test(v) && (/\d/.test(v) && /[A-Za-z]/.test(v) || v.length >= 16);

export const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g;
// not a person's address: a no-reply sender, git's ssh user, a reserved domain (RFC 2606), a file name ("logo@2x.png")
const NOT_PERSONAL = /^(?:no-?reply|do-?not-?reply|git)@|@users\.noreply\.github\.com$|@(?:[^@]+\.)?(?:example\.(?:com|org|net)|example|test|invalid|localhost)$|\.(?:png|jpe?g|gif|svg|webp|avif|ico|js|mjs|cjs|ts|tsx|jsx|css|json|md|html?|txt|ya?ml)$/i;
// a home folder: "/home/<user>" at the start of a path (not "components/home/Hero.tsx"), then "/" or the path's end; a
// hit only when <user> is one of `homeUsers` (D-fakehome: this machine's own user; made-up ones like /home/a pass)
export const HOME_PATH = /(?<![\w.~-])\/(?:home|Users)\/([A-Za-z0-9_-][A-Za-z0-9._-]*)(?=\/|[\s"'`),;:\]}]|$)(?<!\.(?:tsx?|jsx?|mjs|md|json|css|html?))/g;

/** This machine's own user names (D-fakehome): the login name and the last part of the home folder. */
export function ownUsers() {
  let login = "";
  try { login = os.userInfo().username; } catch {}
  return [...new Set([login, path.basename(os.homedir())].filter(u => u && u !== "/" && u !== "."))];
}
export const TAILNET = /\b[a-z0-9-]+\.tail[0-9a-f]+\.ts\.net\b/gi;

/** The machine config's host names (`pc`, `remoteHost`; a user@ and a :port taken off), each with its first label when
 *  it has dots ("box.lan" → "box.lan", "box"). */
export function hostNames(machine = {}) {
  const out = [];
  for (const v of [machine.pc, machine.remoteHost]) {
    const h = String(v ?? "").trim().replace(/^[^@]*@/, "").replace(/:\d+$/, "").toLowerCase();
    if (!h) continue;
    out.push(h);
    if (h.includes(".") && !/^[\d.]+$/.test(h)) out.push(h.split(".")[0]);
  }
  return [...new Set(out.filter(h => h.length >= 3))];
}

/** The designer's own addresses and names, read from git's config as `repo` sees it (every user.email and user.name,
 *  its own config, the global and the system's), never written here. */
export function ownIdentity(repo) {
  const get = (key) => { try { return execFileSync("git", ["-C", repo, "config", "--get-all", key], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n"); } catch { return []; } };
  const clean = (a) => [...new Set(a.map(s => s.trim()).filter(Boolean))];
  return { emails: clean(get("user.email")).map(s => s.toLowerCase()), users: clean(get("user.name")) };
}

/** A glob ("test/fixtures/**", "*.pem") as a regex for a path: `*` within a folder, `**` across folders. */
const globRe = (g) => new RegExp("^" + g.split(/(\*\*\/?|\*|\?)/).map(p => p === "**/" ? "(?:.*/)?" : p === "**" ? ".*" : p === "*" ? "[^/]*" : p === "?" ? "[^/]" : esc(p)).join("") + "$");

/** The project config's `pushAllow` as a test: (file, found) → true when an entry lets the hit through. An entry
 *  "/regex/flags" is tested on what was found (the email, path, name or host; a secret's kind); any other entry is a
 *  path glob, or a folder that covers everything under it. */
export function allowTest(entries = []) {
  const tests = (Array.isArray(entries) ? entries : []).map(String).filter(Boolean).map(e => {
    const m = /^\/(.+)\/([a-z]*)$/.exec(e);
    if (m) { const re = new RegExp(m[1], m[2]); return (_f, found) => re.test(found); }
    const g = e.replace(/^\.\//, ""), re = globRe(g), dir = g.replace(/\/+$/, "") + "/";
    return (f) => re.test(f) || f.startsWith(dir);
  });
  return (file, found) => tests.some(t => t(file, found));
}

/**
 * The test for one line: (text) → [{ kind, found, secret, at, end }] (found is what matched; for a secret, its kind, and
 * at/end place the value to mask). `o`: { names (private names), hosts, emails and users (the designer's own: their
 * addresses pass, and a GitHub no-reply address of one of their user names), homeUsers (the users whose home folder is
 * a hit: ownUsers(); none given, no home path is a hit), tailnet (false: a tailnet host name isn't a hit; T321's
 * private dev repository) }.
 */
export function checker(o = {}) {
  const nameRe = namesRegex(o.names ?? []);
  const own = new Set((o.emails ?? []).map(e => e.toLowerCase()));
  const users = (o.users ?? []).filter(u => /^[A-Za-z0-9-]+$/.test(u)).map(u => u.toLowerCase());
  const ownEmail = (e) => { const l = e.toLowerCase(); return own.has(l) || users.some(u => new RegExp(`^(?:\\d+\\+)?${esc(u)}@users\\.noreply\\.github\\.com$`).test(l)); };
  const homeUsers = new Set((o.homeUsers ?? []).map(u => String(u).toLowerCase()));
  const hostRe = (o.hosts ?? []).length ? new RegExp(`(?<![A-Za-z0-9-])(?:${o.hosts.map(esc).join("|")})(?![A-Za-z0-9-])`, "gi") : null;
  return (text) => {
    const out = [];
    for (const s of secretsIn(text)) {
      if (s.group && !literal(s.value) && s.kind !== "password in a URL") continue;
      // a URL's password to this machine's own service (a dev database), or a placeholder, isn't a hit
      if (s.kind === "password in a URL" && (PLACEHOLDER.test(s.value) || /@(?:localhost|127\.0\.0\.1|\[::1\])\b/.test(text.slice(s.index)))) continue;
      out.push({ kind: s.kind, found: s.kind, secret: true, at: s.at, end: s.end });
    }
    if (nameRe) { const m = nameRe.exec(text); if (m) out.push({ kind: "private name", found: m[0] }); }
    for (const m of text.matchAll(EMAIL)) if (!ownEmail(m[0]) && !NOT_PERSONAL.test(m[0])) out.push({ kind: "email", found: m[0] });
    for (const m of text.matchAll(HOME_PATH)) if (homeUsers.has(m[1].toLowerCase())) out.push({ kind: "home path", found: m[0] });
    if (o.tailnet !== false) for (const m of text.matchAll(TAILNET)) out.push({ kind: "host", found: m[0] });
    if (hostRe) for (const m of text.matchAll(hostRe)) if (!out.some(h => h.kind === "host" && h.found.toLowerCase().includes(m[0].toLowerCase()))) out.push({ kind: "host", found: m[0] });
    return out;
  };
}

/** Every secret-shaped value in `text`, each match of each shape: { kind, value, group (whether it is a group of the
 *  match), index (the match's), at, end (the value's) }. */
function* secretsIn(text) {
  for (const [kind, re] of SECRETS_G) for (const m of text.matchAll(re)) {
    const g = m.length > 1 ? m.length - 1 : 0, value = m[g] ?? "";
    if (!value) continue;
    const at = m.index + (g ? m[0].lastIndexOf(value) : 0);
    yield { kind, value, group: g > 0, index: m.index, at, end: at + value.length };
  }
}
const SECRETS_G = SECRETS.map(([k, re]) => [k, new RegExp(re.source, re.flags + "g")]);

/** `text` with every secret-shaped value hidden ("****"), whether or not it counted as a hit (a placeholder-looking
 *  value too, on a line shown for another hit), trimmed to 160 characters. */
export function mask(text) {
  let s = text;
  // overlapping values (one shape's value inside another's) as one span
  const spans = [];
  for (const f of [...secretsIn(text)].sort((a, b) => a.at - b.at)) {
    const last = spans.at(-1);
    if (last && f.at <= last.end) last.end = Math.max(last.end, f.end); else spans.push({ at: f.at, end: f.end });
  }
  for (const f of spans.reverse()) s = s.slice(0, f.at) + "****" + s.slice(f.end);
  s = s.trim();
  return s.length > 160 ? s.slice(0, 159) + "…" : s;
}
