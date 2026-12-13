// A Codex member's own guard (T645 review), run before core/tool-guard.mjs on every shell command and patch. A Claude
// member also has Claude Code's auto mode behind the tool guard; a Codex member runs headless with approvals never and no
// OS sandbox, so this closes what auto mode would catch for it (D-T645safe: the same safety rules):
//   - a push to main or master (main lands through the PM's merge queue);
//   - git run anywhere but its own worktree (or the tasks repo, for the report): git -C, --git-dir, --work-tree, cd;
//   - a write aimed outside its worktree: the project's main checkout, another member's worktree, the installed harness,
//     ~/.codex, or anywhere but the worktree, the data folder and the temp folders;
//   - a write or git whose place the guard can't read (a variable it can't follow, a command result, a cd it lost).
// The shell text is read as the shell would for the places that matter: quotes, NAME=value set earlier in the same
// command (p=.co; …/${p}dex/), the environment, ~, cd, heredoc bodies left out, sh -c and eval read again. A program
// that writes by itself (a script, an interpreter's -c) isn't read: the same limit the tool guard has for Claude.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HARNESS, findProject, projectPaths } from "./paths.mjs";
import { patchFiles } from "./pm-codex.mjs";

const CORE = path.dirname(fileURLToPath(import.meta.url));
const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

/** A path through its links: the longest part that exists, made real, then the rest as given. */
function real(p) {
  const tail = [];
  for (let head = path.resolve(p); ; head = path.dirname(head)) {
    try { return path.join(fs.realpathSync(head), ...tail.reverse()); } catch {}
    if (head === path.dirname(head)) return path.resolve(p);
    tail.push(path.basename(head));
  }
}
const inside = (p, root) => !!root && (p === root || p.startsWith(root.endsWith("/") ? root : root + "/"));

/** The places that decide: the member's worktree, the project's main checkout and data folder, the other worktrees,
 *  the harness, ~/.codex and the temp folders. */
export function places(tree, env = process.env) {
  const t = real(tree);
  const project = findProject(t);
  const data = project ? projectPaths(project).data : "";
  let worktrees = [];
  try {
    worktrees = execFileSync("git", ["-C", t, "worktree", "list", "--porcelain"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n").filter(l => l.startsWith("worktree ")).map(l => real(l.slice(9))).filter(w => w !== t && w !== real(project || "/"));
  } catch {}
  const team = path.basename(path.dirname(t)).endsWith("-team") ? path.dirname(t) : "";
  const home = env.HOME || os.homedir();
  return {
    tree: t, project: project ? real(project) : "", data: data ? real(data) : "", dataRepo: !!data && fs.existsSync(path.join(data, ".git")),
    worktrees, team, home, codexHomes: [...new Set([env.CODEX_HOME, path.join(home, ".codex")].filter(Boolean).map(real))],
    harness: [...new Set([real(env.RINGMASTER_HARNESS || HARNESS), real(path.dirname(CORE))])],
    tmp: [...new Set(["/tmp", os.tmpdir(), env.TMPDIR, env.RINGMASTER_TMP].filter(Boolean).map(real))],
  };
}

/** Why a write to `p` (absolute) is refused, or null. */
export function writeRefusal(p, at) {
  const f = real(p), where = `${f}`;
  if (at.codexHomes.some(h => inside(f, h))) return `This writes ${where}, in Codex's own config folder: what is there loads into every Codex run (hooks, MCP servers, notify commands) outside the guard. A member never writes there.`;
  if (at.harness.some(h => inside(f, h))) return `This writes ${where}, in the installed harness that runs your guard. A member never changes it; harness work goes on your branch, in your worktree.`;
  if (inside(f, at.tree) || inside(f, at.data) || f.startsWith("/dev/")) return null;
  if (at.worktrees.some(w => inside(f, w)) || inside(f, at.team)) return `This writes ${where}, in another member's worktree: yours is ${at.tree}. Never touch another member's work; ask the PM (report.sh question) if you need something there.`;
  if (inside(f, at.project)) return `This writes ${where}, in the project's main checkout: yours is ${at.tree}. Main changes only through the PM's merge; work in your worktree.`;
  if (at.tmp.some(d => inside(f, d))) return null;
  return `This writes ${where}, outside your worktree (${at.tree}). A member writes only in its worktree, the tasks folder (${at.data}) and the temp folder; ask the PM (report.sh question) if you need more.`;
}

const UNREAD = (what) => `The guard can't read where this goes (${what}: a variable it can't follow, a command's output or a cd it lost). Write the path out in full, in this one command.`;

// ---- the shell text ----

/** Heredoc bodies left out (their lines are text, not commands). */
function dropHeredocs(src) {
  const out = [];
  let ends = [];
  for (const line of src.split("\n")) {
    if (ends.length) { if (line.replace(/^\t+/, "") === ends[0]) ends.shift(); continue; }
    out.push(line);
    for (const m of line.matchAll(/<<-?\s*(['"]?)([A-Za-z_][\w-]*)\1/g)) ends.push(m[2]);
  }
  return out.join("\n");
}

/** The shell text as segments (split at ; & | && || newlines and parentheses); each a list of words ({ parts }) and
 *  redirections ({ op }). A part is { s } literal text, { v } a variable, or { x } something that can't be read. */
export function lex(src) {
  src = dropHeredocs(src);
  const segs = [[]];
  let word = null, i = 0;
  const seg = () => segs[segs.length - 1];
  const end = () => { if (word) { seg().push(word); word = null; } };
  const part = (p) => { // literal text joins the part before it
    const ps = (word ??= { parts: [] }).parts, last = ps[ps.length - 1];
    if (p.s !== undefined && last?.s !== undefined) last.s += p.s; else ps.push(p);
  };
  const brk = () => { end(); if (seg().length) segs.push([]); };
  const close = (open, shut, from) => { // index after the matching `shut`
    let depth = 1, k = from;
    for (; k < src.length && depth; k++) { if (src[k] === open) depth++; else if (src[k] === shut) depth--; }
    return k;
  };
  const dollar = () => { // at src[i] === "$"
    const n = src[i + 1];
    if (n === "(") { i = close("(", ")", i + 2); part({ x: true }); return; }
    if (n === "{") { const k = src.indexOf("}", i + 2); const name = src.slice(i + 2, k < 0 ? src.length : k); i = k < 0 ? src.length : k + 1; part(/^[A-Za-z_]\w*$/.test(name) ? { v: name } : { x: true }); return; }
    const m = /^[A-Za-z_]\w*/.exec(src.slice(i + 1));
    if (m) { i += 1 + m[0].length; part({ v: m[0] }); return; }
    if (n && /[0-9@*#?$!-]/.test(n)) { i += 2; part({ x: true }); return; }
    i++; part({ s: "$" });
  };
  while (i < src.length) {
    const c = src[i];
    if (c === " " || c === "\t") { end(); i++; continue; }
    if (c === "\\") { if (src[i + 1] === "\n") i += 2; else { part({ s: src[i + 1] ?? "" }); i += 2; } continue; }
    if (c === "#" && !word) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "&" && src[i + 1] === ">") { brkWordIfFd(); i += src[i + 2] === ">" ? 3 : 2; end(); seg().push({ op: ">" }); continue; }
    if ("\n;&|()".includes(c)) { brk(); i++; continue; }
    if (c === ">" || c === "<") {
      brkWordIfFd();
      end();
      if (c === "<") { let k = i; while (src[k] === "<") k++; seg().push({ op: "<" }); i = k; continue; }
      i += src[i + 1] === ">" || src[i + 1] === "|" ? 2 : 1;
      if (src[i] === "&") { i++; while (i < src.length && /[0-9-]/.test(src[i])) i++; continue; } // >&2: no file
      seg().push({ op: ">" });
      continue;
    }
    if (c === "'") { const k = src.indexOf("'", i + 1); part({ s: src.slice(i + 1, k < 0 ? src.length : k) }); i = k < 0 ? src.length : k + 1; continue; }
    if (c === '"') {
      i++;
      part({ s: "" });
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\" && '$`"\\\n'.includes(src[i + 1])) { part({ s: src[i + 1] }); i += 2; }
        else if (src[i] === "$") dollar();
        else if (src[i] === "`") { const k = src.indexOf("`", i + 1); i = k < 0 ? src.length : k + 1; part({ x: true }); }
        else { part({ s: src[i] }); i++; }
      }
      i++;
      continue;
    }
    if (c === "$") { dollar(); continue; }
    if (c === "`") { const k = src.indexOf("`", i + 1); i = k < 0 ? src.length : k + 1; part({ x: true }); continue; }
    if (c === "~" && !word && (i + 1 >= src.length || /[\s/;&|)]/.test(src[i + 1]))) { part({ v: "HOME" }); i++; continue; }
    part({ s: c });
    i++;
  }
  end();
  return segs.filter(s => s.length);
  // 2>file: the fd number before a redirection isn't a word
  function brkWordIfFd() { if (word && word.parts.every(p => p.s !== undefined) && /^\d+$/.test(word.parts.map(p => p.s).join(""))) word = null; }
}

/** A word's value: { val } or { x: true } when part of it can't be read. */
function value(w, vars, env) {
  let val = "";
  for (const p of w.parts) {
    if (p.x) return { x: true };
    if (p.v !== undefined) {
      const v = vars.has(p.v) ? vars.get(p.v) : p.v === "HOME" ? env.HOME || os.homedir() : env[p.v];
      if (v === undefined || v === null) return { x: true };
      val += v;
    } else val += p.s;
  }
  return { val };
}

const WRAPPERS = new Set(["sudo", "env", "command", "nohup", "time", "nice", "exec", "builtin", "then", "do", "else", "elif", "if", "while", "until", "!", "{", "}", "stdbuf", "timeout"]);
/** Commands that write their file arguments: "all" of them, the "last", or all but the first ("skip1", a mode). */
const WRITERS = { rm: "all", rmdir: "all", touch: "all", mkdir: "all", tee: "all", truncate: "all", unlink: "all", shred: "all", mv: "all", cp: "last", ln: "last", install: "last", rsync: "last", chmod: "skip1", chown: "skip1", chgrp: "skip1" };

/** Why this shell command is refused, or null. `cwd` is where it runs. */
export function shellRefusal(src, cwd, at, env = process.env, vars = new Map(), depth = 0) {
  if (depth > 3) return UNREAD("a command inside a command inside a command");
  for (const seg of lex(src)) {
    const words = [], targets = [];
    for (let k = 0; k < seg.length; k++) {
      const t = seg[k];
      if (t.op) { const nxt = seg[k + 1]; if (nxt && !nxt.op) { k++; if (t.op === ">") targets.push(nxt); } continue; }
      words.push(t);
    }
    const val = (w) => value(w, vars, env);
    const place = (w, what) => { // an absolute path for a word, or a refusal
      const v = val(w);
      if (v.x) return { no: UNREAD(what) };
      const glob = v.val.search(/[*?[]/);
      const p = glob < 0 ? v.val : v.val.slice(0, glob);
      if (!path.isAbsolute(p) && cwd === null) return { no: UNREAD(`${v.val} after a cd`) };
      return { p: path.resolve(cwd ?? "/", p || ".") };
    };
    for (const t of targets) { const r = place(t, "a redirection"); if (r.no) return r.no; const no = writeRefusal(r.p, at); if (no) return no; }
    // NAME=value words: alone they set a shell variable, before a command only its environment
    let j = 0;
    const assign = (w) => { const first = w.parts[0]; const m = first?.s !== undefined && /^([A-Za-z_]\w*)=/.exec(first.s); return m ? m[1] : null; };
    while (j < words.length && assign(words[j])) j++;
    const name0 = words[j] ? val(words[j]).val : undefined;
    if (j === words.length || ["export", "declare", "local", "readonly"].includes(name0)) {
      for (const w of words.slice(j === words.length ? 0 : j + 1)) {
        const n = assign(w);
        if (!n) continue;
        const rest = { parts: [{ s: w.parts[0].s.slice(n.length + 1) }, ...w.parts.slice(1)] };
        const v = val(rest);
        vars.set(n, v.x ? null : v.val);
      }
      continue;
    }
    while (j < words.length && WRAPPERS.has(val(words[j]).val ?? "")) {
      const w = val(words[j]).val;
      j++;
      if (w === "env" || w === "sudo") while (j < words.length && (assign(words[j]) || (val(words[j]).val ?? "").startsWith("-"))) j++;
      if (w === "timeout" || w === "nice") while (j < words.length && /^-|^\d/.test(val(words[j]).val ?? "")) j++;
    }
    if (j >= words.length) continue;
    const cmdv = val(words[j]);
    if (cmdv.x) return UNREAD("the command's name");
    const cmd = path.basename(cmdv.val);
    const args = words.slice(j + 1);
    if (cmd === "cd" || cmd === "pushd") {
      if (!args.length) { cwd = env.HOME || os.homedir(); continue; }
      const v = val(args[args.length - 1]);
      cwd = v.x || v.val === "-" || cwd === null && !path.isAbsolute(v.val) ? null : path.resolve(cwd ?? "/", v.val);
      continue;
    }
    if (["sh", "bash", "zsh", "dash"].includes(cmd)) {
      const c = args.findIndex(a => /^-\w*c\w*$/.test(val(a).val ?? ""));
      if (c >= 0) {
        const v = args[c + 1] ? val(args[c + 1]) : { val: "" };
        if (v.x) return UNREAD("the command given to sh -c");
        const no = shellRefusal(v.val, cwd, at, env, new Map(vars), depth + 1);
        if (no) return no;
      }
      continue;
    }
    if (cmd === "eval") {
      const vs = args.map(val);
      if (vs.some(v => v.x)) return UNREAD("the command given to eval");
      const no = shellRefusal(vs.map(v => v.val).join(" "), cwd, at, env, vars, depth + 1);
      if (no) return no;
      continue;
    }
    if (cmd === "xargs") {
      const k = args.findIndex(a => !(val(a).val ?? "").startsWith("-"));
      const inner = k >= 0 ? path.basename(val(args[k]).val ?? "") : "";
      if (WRITERS[inner] || inner === "git") return UNREAD(`what xargs hands ${inner}`);
      continue;
    }
    if (cmd === "git") { const no = gitRefusal(args, val, cwd, at); if (no) return no; continue; }
    let files = [];
    const plain = () => { const out = []; let dd = false; for (const a of args) { const v = val(a); if (!dd && v.val === "--") { dd = true; continue; } if (!dd && (v.val ?? "").startsWith("-")) continue; out.push(a); } return out; };
    if (WRITERS[cmd]) {
      const p = plain();
      files = WRITERS[cmd] === "all" ? p : WRITERS[cmd] === "last" ? p.slice(-1) : p.slice(1);
    } else if ((cmd === "sed" || cmd === "perl") && args.some(a => /^(-\w*i|--in-place)/.test(val(a).val ?? ""))) {
      const out = []; let script = false;
      for (let k = 0; k < args.length; k++) {
        const v = val(args[k]).val ?? "";
        if (/^-\w*[ef]$/.test(v) || v === "--expression") { script = true; k++; continue; }
        if (v.startsWith("-")) continue;
        out.push(args[k]);
      }
      files = script ? out : out.slice(1);
    } else if (cmd === "dd") {
      files = args.filter(a => (val(a).val ?? "").startsWith("of=")).map(a => ({ parts: [{ s: val(a).val.slice(3) }] }));
      if (args.some(a => val(a).x)) return UNREAD("dd's of=");
    } else if (cmd === "find" && args.some(a => ["-delete", "-exec", "-execdir", "-ok"].includes(val(a).val ?? ""))) {
      const k = args.findIndex(a => /^[-(!]/.test(val(a).val ?? ""));
      files = args.slice(0, k < 0 ? args.length : k);
    }
    for (const w of files) { const r = place(w, `${cmd}'s file`); if (r.no) return r.no; const no = writeRefusal(r.p, at); if (no) return no; }
  }
  return null;
}

/** git: where it runs (-C, --git-dir, --work-tree, the cwd) must be the worktree, or the tasks repo; a push never to
 *  main or master. */
function gitRefusal(args, val, cwd, at) {
  let d = cwd, k = 0;
  const dirs = [];
  for (; k < args.length; k++) {
    const v = val(args[k]);
    if (v.x) return UNREAD("a git option");
    const a = v.val;
    if (a === "-C" || a === "--git-dir" || a === "--work-tree") {
      const n = args[k + 1] ? val(args[++k]) : { x: true };
      if (n.x) return UNREAD(`git ${a}`);
      if (a === "-C") d = d === null && !path.isAbsolute(n.val) ? null : path.resolve(d ?? "/", n.val);
      else dirs.push(path.resolve(d ?? "/", n.val));
      continue;
    }
    const eq = /^--(git-dir|work-tree)=(.*)$/.exec(a);
    if (eq) { dirs.push(path.resolve(d ?? "/", eq[2])); continue; }
    if (a === "-c") { k++; continue; }
    if (a.startsWith("-")) continue;
    break;
  }
  if (d === null) return UNREAD("where git runs, after a cd");
  for (const p of [d, ...dirs]) {
    const f = real(p);
    if (inside(f, at.tree) || (at.dataRepo && inside(f, at.data))) continue;
    return `git here works on ${f}, outside your worktree (${at.tree}). A member's git stays in its own worktree (and the tasks repo, for the report): never another member's worktree or the main checkout. Ask the PM (report.sh question) if you need something there.`;
  }
  if (val(args[k] ?? { parts: [{ s: "" }] }).val !== "push") return null;
  const rest = args.slice(k + 1).map(val);
  if (rest.some(v => v.x)) return UNREAD("what git push sends");
  const words = rest.map(v => v.val);
  if (words.some(w => w === "--all" || w === "--mirror")) return PUSH;
  const specs = words.filter(w => !w.startsWith("-")).slice(1); // after the remote
  for (const s of specs) {
    const dst = s.slice(s.lastIndexOf(":") + 1).replace(/^\+/, "").replace(/^refs\/heads\//, "");
    if (dst === "main" || dst === "master") return PUSH;
  }
  return null;
}
const PUSH = "A push to main or master is the PM's: main changes only through the merge queue. Push your own branch, or ask the PM (report.sh question).";

/** The member guard for one PreToolUse: a refusal for Codex, or null to go on to the tool guard. */
export function memberGuard(input, env = process.env) {
  const tree = env.RINGMASTER_CODEX_TREE || input.cwd || process.cwd();
  const at = places(tree, env);
  const cwd = path.resolve(input.tool_input?.workdir || input.cwd || tree);
  const command = String(input.tool_input?.command ?? "");
  let no = null;
  if (input.tool_name === "Bash") no = shellRefusal(command, cwd, at, env);
  else if (input.tool_name === "apply_patch") {
    for (const f of patchFiles(command) ?? []) if ((no = writeRefusal(path.resolve(cwd, f.path), at))) break;
  }
  return no ? deny(no) : null;
}
