#!/usr/bin/env node
// Tool-call hooks. Wired in core/settings/pm-settings.json for the PM and in core/settings/team-settings.json for team
// sessions; reads the hook input on stdin.
//
// PreToolUse on Agent, PM only: in-process sub-agents are invisible to the designer, so the PM may start only read-only
// kinds (READ_ONLY), at most MAX_RUNNING at once. Build work goes to a visible team session (`ringmaster team`). Every
// spawn, and every sub-agent's end (SubagentStop), is logged to STATE/agents.jsonl; the watchdog puts the running ones
// in watch.json and the board shows them with their age.
//
// On an /ask turn (the doorbell's frame, ASK_FRAME), a background sub-agent is refused (T239, PM review v0.16.0, finding
// 1): the board keeps only the /ask turn's own reply, so an answer that comes on a later turn never reaches the designer.
//
// PreToolUse on SendMessage, PM only: no idle notices. The inbox (core/report.sh) and the watchdog say when a member
// finishes or stalls, so `notify_when_idle` only adds turns to the PM's context.
//
// PreToolUse on Bash, every session, every project (D260, T298): nothing heavy on the laptop, the designer's working
// machine, while the PC is up (D262), and the laptop's own runs one at a time.
// Refused while the PC is up, config or not, with the `ringmaster heavy <label> --kind … --on pc <command>` that runs it
// on the PC:
//   - every test run, touched files included (T298): `vitest`, `jest`, `node --test`, `bun|deno test`, a package script
//     or turbo task named for tests (`test`, `test:all`, `check:test`: scriptKind);
//   - builds: `pnpm|npm|yarn (run )?build[:x]`, `vite build`, `tsc -b|--build`, `next build`;
//   - headless browsers: `playwright` (but `install`), `chromium|chrome … --headless`, node/sh running an `e2e/` script
//     (the board's board/e2e/; not fixture-server.mjs, which only serves) or an `e2e/*.sh` run as the command itself,
//     node with playwright or puppeteer in the line.
// Refused, PC up or down: a browser script (any of the above) through `ringmaster heavy` as `--kind suite` or with no
// --kind (T336): it goes as `--kind capture`, the captures line, so short test runs don't queue behind it in the suites
// line. Likewise a repeat check (T359: a `for … in $(seq N)`, `{1..N}` or `1 2 3 …` loop around a test run, not a --shard loop) booked as a suite or
// with no --kind: it goes as `--kind repeat`, its own line of one, so it never holds a suite place a merge check needs.
// (A loop written another way, `while`, `until` or a script file, isn't spotted, nor one booked as a build or capture.) A member's `ringmaster heavy … --on pc` part is taken out whole before the rest is judged (heavyRuns), so the
// lines of a quoted script it runs aren't read as the laptop's.
// Refused unless it runs in the laptop's one slot (`ringmaster laptop <command>`, core/laptop.mjs, or inside any heavy
// wrapper, which takes the same slot on the laptop), so every session and project takes its turn (T298): typechecks and
// lint (`tsc`, `vue-tsc`, `svelte-check`, `eslint`, `biome`, `oxlint`, `stylelint`, `next lint`, a script or task named
// for them: `typecheck`, `check:types`, `lint`). A heavy wrapper inside `ringmaster laptop` is refused: it would wait
// behind its own slot. Plugin tests (`claude plugin test`) are test runs like any other, on the PC (Q417, replacing
// D266). While the PC is down or not set up (<state>/pc-down.json, heavy.mjs notePc), all of
// the above runs on the laptop, and all of it in that slot.
// In the PM's session (RINGMASTER_PM=1) also every test run (files or not), every typecheck (`tsc`, a `typecheck`
// script) and a suite through a wrapper (`ringmaster heavy --kind suite`), even on the PC and past
// the config's `allow`/`allowCwd` (no release exception): the member runs those (D261).
// Allowed: anything inside `ringmaster heavy … --on pc`, `claude plugin validate`, `pnpm install`. The config's
// `wholeSuite` adds to the list or loosens it:
//   "wholeSuite": {
//     "scripts":   ["test:all"],                 package scripts that always run the whole suite
//     "deny":      ["\\bnode\\s+\\S*tools/\\S*-view\\.mjs\\b"],  regexes: a part (between && ; | ||) that matches is refused
//     "wrappers":  { "heavy.sh": { "args": 1, "flags": ["--kind", "--on", "--out"] } },
//                                                commands that run another command after `args` words and these flags
//     "allow":     ["^cd /tmp/rel-main\\b"],     regexes: a whole command that matches is allowed
//     "allowPart": ["heavy\\.sh\\b.*\\s--on pc\\b"],  regexes: a part (between && ; | ||) that matches is allowed
//     "allowCwd":  ["/tmp/rel-main"]             folders (and below) where all of it is allowed
//   }
//
// PreToolUse on Bash, every session (T195, D-codexbudget): a bare `codex exec` / `codex e` is refused, naming
// `ringmaster codex <card> -- <args>`, which runs it on the card's budget (core/codex.mjs). The wrapper spawns codex
// itself, outside any Bash call, so only a hand-typed run meets this (bareCodex).
//
// PreToolUse on Bash, outside the PM's session (T195): a line that sets or exports RINGMASTER_PM is refused (setsPmEnv):
// it would pass `ringmaster codex go` and `ringmaster reviewed` off as the PM's.
//
// PreToolUse on Write/Edit/MultiEdit/NotebookEdit and Bash, in an agy member's session (RINGMASTER_AGY_NAME, T235): a
// write to .agents/ is refused (writesAgents, the call's cwd resolved): it holds the member's hooks (core/agy-member.mjs),
// which load these checks. A deterrent: the launcher's backstop kills a run whose hooks file changes.
//
// PreToolUse on Bash, members only (T428, D-donefix 4): `ringmaster done` (or core/done.mjs run by node) is refused
// (memberDone): it writes a Done line on the board, the PM's; a member reports with report.sh done. Only a run whose one argument is --help (or -h) passes.
//
// PreToolUse on Write/Edit/MultiEdit/NotebookEdit and Bash, members only (T518): a write to a brief (a .md at the top
// of the main checkout's tasks folder, by any path) is refused (writesBrief): the PM writes its lines, `Bench: close-pc`
// among them (heavy's closePcRefusal reads it there). Reports (tasks/reports/) and reading a brief stay allowed.
//
// PreToolUse on Bash, members only (T117): an unbounded wait is refused, `until …`/`while …` with `sleep`, or `tail -f`,
// unless it carries `timeout <n>` or the loop has its own deadline (unboundedWait). The refusal names the fix.
//
// PreToolUse on Bash, PM only (T48, D324): `git merge … <branch>` is refused if the branch has a recorded head (the newest decide
// or look naming it, kept by `ringmaster answer`: core/merge-heads.mjs) and has moved since. The message lists the new commits.
// Reviewed or not (T553): the refusal for a head built on the recorded one points at the review and `ringmaster merge`
// (no new ask, T548); a rewrite is re-posted.
// A branch with no recorded head merges, with a note on stderr. Read from the command line: the words after `merge` that aren't
// flags or flag values; a branch given as a variable or `$(…)` can't be read and isn't checked.
// The laptop and test-run checks read the commands a line runs (commandText, T120): quoted text and a heredoc's body are
// only carried, but `bash -c "…"`, `eval "…"`, a `$(…)` in double quotes and a heredoc a shell reads are run, and count.
// A deterrent, not a sandbox: a script file, or code that runs a suite itself (`node -e "execSync(…)"`), gets past it.
//
// PreToolUse on AskUserQuestion, PM only (T171): refused. The designer isn't watching the PM's window: a dialog there sat
// 75 minutes (a project's PM, 2026-11-25) while the doorbell queued answers it never saw. A question goes on the board:
// `ringmaster ask` (a decide) or a run item. Members' sessions aren't sent here (their questions go by report.sh).
//
// PreToolUse on Write, PM only (T101): a new brief (`<data>/tasks/<ID>-<slug>.md` that doesn't exist yet) is refused:
// briefs start from `ringmaster new-task`, which fills Settled from the ledger and catches a duplicate. Editing a brief
// new-task made is fine.
//
// PreToolUse on Bash, PM only (T221, T364): `ringmaster looks add`, `ask`, `withdraw` or `merge` piped into `tail` or `head`
// runs with the pipe cut off (fixInPlace, Claude Code's `updatedInput`): the pipeline's exit is tail's, so a refusal (exit 1,
// on stderr) read as success. Three looks (L-T201b, L-T203, L-T208) were refused unseen that way in v0.14.0. Inside a
// `$(…)` it is still refused (gatePipedToTail).
//
// PreToolUse on Bash, PM only (T245 finding 7, T364): `ringmaster ask`, `withdraw` or `merge` runs chained only as the last
// command of its line, one per line (`cd /x && ringmaster ask …`), so its refusal is the call's. A command after it, or a
// second one, is refused with the calls to send instead, one per call.
//
// PreToolUse on Bash, every session (T245): a `git push` onto main or master in another project's repository is refused
// (pushesOtherMain): that main is its own PM's to merge after review.
//
// PreToolUse on Bash, PM only (T101): a command that writes the board's team-status.json itself (writeFileSync and the
// like, `>` onto it, sed -i, tee, mv/cp onto it) is refused: `ringmaster done` adds a done line, `ringmaster status` sets
// a `now`. Reading it is fine. So is one that writes the release plan, releases.json (T286): `ringmaster release plan`
// changes it, a ready version's too. And one that writes the cards, next.json or taken.json (T562, writesCards): the
// `ringmaster next` commands change them, so a card's model stays the designer's pick on the board.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOARD, CONFIG, DATA, PROJECT, STATE, TASKS, TEAM, memberMarked } from "./paths.mjs";
export { memberMarked };
import { isMain } from "./queue-lib.mjs";
import { pcDown } from "./heavy.mjs";
import { recordedHead } from "./merge-heads.mjs";
import { turnPrompt } from "./transcript.mjs";
import { ASK_FRAME } from "./pm-asks.mjs";
import { refused } from "./metrics-events.mjs";
import { saveReview } from "./review-save.mjs";

/** Kinds the PM may start: read-only. `reviewer` (.claude/agents/reviewer.md) takes a model override for design reviews. */
export const READ_ONLY = ["Explore", "Plan", "claude-code-guide", "reviewer"];
/** Shell writes the reviewer may not make (it has Bash only to look). */
const WRITES = /(^|[;&|]\s*)(git\s+(commit|checkout|switch|reset|stash|push|merge|rebase|add|rm|mv|restore|clean)|rm|mv|cp|tee|touch|mkdir|pnpm|npm|node|python3?)\b|sed\s+-i|(^|[^0-9&>])>{1,2}\s*[^&\s]/;
export const MAX_RUNNING = 2;
/** Why the PM's AskUserQuestion is refused (T171). */
export const ASK_ON_BOARD = `Asks never go in the terminal: the designer isn't watching this window, and a dialog here stops the doorbell reaching you. Put the question on the board instead: ringmaster ask (a decide, with its options and your recommendation), or a run item for something the designer must do. Then carry on with other work; the answer rings the doorbell.`;
/** Why a background sub-agent is refused on an /ask turn (T239). */
export const ASK_FOREGROUND = "This is an /ask turn: the board keeps only this turn's reply, so a background sub-agent's answer, which comes on a later turn, never reaches the designer. Run it in the foreground (no run_in_background) and answer from its result in this turn.";
/** A sub-agent with no logged end is counted as running for this long at most. */
export const RUN_LIMIT_MS = 60 * 60_000;
const LOG = STATE + "/agents.jsonl";

function log(entry) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
}
/** The PM's sub-agents still running: spawns without a logged end, younger than RUN_LIMIT_MS. An end closes the oldest
 *  open spawn of its type (SubagentStop names the type, not the call). */
export function running(now = Date.now()) {
  let rows = [];
  try { rows = fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch {}
  const open = [];
  for (const r of rows) {
    if (r.event === "start") open.push(r);
    else if (r.event === "end") { const i = open.findIndex(o => !r.type || o.type === r.type); if (i >= 0) open.splice(i, 1); }
  }
  return open.filter(o => now - Date.parse(o.at) < RUN_LIMIT_MS);
}

const PM = ["pnpm", "npm", "yarn", "bun"];
/** Words a program may follow and still be the command: package runners and plain prefixes (`pnpm vitest`, `npx tsc`). */
const RUNNERS = ["pnpm", "npx", "exec", "yarn", "dlx", "bunx", "env", "time", "nice", "nohup"];
/** pnpm/npm/yarn flags that take a value (`pnpm -C board build`). */
const VALUE_FLAGS = ["-C", "--dir", "--filter", "-F", "--prefix", "--cwd", "--workspace"];
/** What each refusal is called, and the `ringmaster heavy --kind` that runs it on the PC. */
const KINDS = {
  suite: ["whole-suite test runs", "suite"],
  test: ["test runs, touched files included,", "suite"],
  build: ["builds", "build"],
  browser: ["headless browsers", "capture"],
  config: ["heavy runs", "suite|repeat|capture|bench|build"],
};

/** A shell's name, and a shell's flags before `-c` (short, long, `-o pipefail`). */
const SHELL = String.raw`(\S*\/)?(bash|sh|zsh|dash|ksh)`;
const FLAGS = String.raw`(\s+([-+][oO]\s+\S+|--[\w-]+|-[a-zA-Z]+))*`;
/** A shell that runs the quoted script after it: `bash -c '…'` (`-lc`, `--login -c`, `-o pipefail -c`, `-c -- '…'`), or `eval '…'`. */
const RUNS_SCRIPT = new RegExp(String.raw`(^|[\s;&|(])(${SHELL}${FLAGS}\s+-[a-zA-Z]*c(\s+--)?|eval)\s*$`);
const SHELL_WORD = new RegExp(String.raw`^${SHELL}$`);
/** Commands that run the command after them (with their own flags: `sudo -u x`, `nice -n 5`, `xargs -I{}`). */
const PREFIXES = /^(\S*\/)?(sudo|doas|env|nice|ionice|nohup|time|timeout|stdbuf|command|exec|xargs)$/;
/** A prefix flag that takes the next word (`-u x`, `-Hu x`, `--signal KILL`); not `-r`, `-0` or `--x=y`. */
const PREFIX_ARG = /^(-[a-zA-Z]*[ugnIkLPdaCDsUoeiE]|--(user|group|signal|kill-after|chdir|adjustment|max-args|max-lines|max-chars|max-procs|replace|delimiter|arg-file|unset|split-string|class))$/;
/** Does a flag of this prefix (its name) take the next word? sudo's own -p -h -r -t -T only after sudo (xargs -r takes
 *  none); after stdbuf, not an attached argument (`-oL`; `env -iC /tmp` and `xargs -oI {}` still take one). */
const takesArg = (f, prefix) =>
  !(prefix === "stdbuf" && /^-[ioe][A-Z0-9]+$/.test(f)) && (PREFIX_ARG.test(f) || (/^(sudo|doas)$/.test(prefix) && /^-[a-zA-Z]*[phrtT]$/.test(f)));

/**
 * Does this one command run a shell that reads its script from stdin (a pipe, a heredoc, a here-string)? A shell, after
 * any `X=y` and prefixes, whose flags carry no `-…c` (`bash`, `sh -s -- x`, `bash 2>&1`, `sudo -u x bash`); under
 * `xargs` a shell always counts, since xargs hands it stdin's words (`xargs sh -c`).
 */
function readsStdin(cmd) {
  const w = cmd.trim().split(/\s+/).filter(Boolean);
  let k = 0, prefixed = false, xargs = false, prefix = "";
  while (k < w.length && /^[A-Za-z_]\w*=/.test(w[k])) k++;
  for (; k < w.length && !SHELL_WORD.test(w[k]); k++) {
    if (PREFIXES.test(w[k])) { prefixed = true; xargs ||= /xargs$/.test(w[k]); prefix = w[k].split("/").pop(); continue; }
    // a prefix's flags and their arguments (`-u x`, `-n 5`, `-I {}`), `timeout 600`, `env X=y`
    if (prefixed && (/^-|^[\d.]+[smhd]?$|^[A-Za-z_]\w*=/.test(w[k]) || takesArg(w[k - 1], prefix))) continue;
    return false;
  }
  if (k >= w.length) return false;
  if (xargs) return true;
  const rest = w.slice(k + 1), end = rest.indexOf("--");
  return !(end < 0 ? rest : rest.slice(0, end)).some(x => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x));
}

/** Where the bracket opened at s[i] (its `(`) closes: the index after it. Quoted text inside is skipped (`$(echo ")")`). */
function closing(s, i) {
  let depth = 0, k = i;
  while (k < s.length) {
    const c = s[k];
    if (c === "\\") { k += 2; continue; }
    if (c === "'") { const e = s.indexOf("'", k + 1); k = e < 0 ? s.length : e + 1; continue; }
    if (c === '"') { k++; while (k < s.length && s[k] !== '"') k += s[k] === "\\" ? 2 : 1; k++; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    k++;
    if (depth === 0) break;
  }
  return Math.min(k, s.length);
}

/**
 * The commands a shell line runs, without the text it only carries (T120: "tests" in a brief's heredoc, `grep vitest`'s
 * pattern and the `=>` of a `node -e` script were read as commands). A heredoc's body goes, and each quoted string
 * becomes the one word `Q`; what a shell would run stays, split off with `;`: a script a shell runs (`bash -c '…'`,
 * `eval "…"`), one a shell reads (a heredoc or here-string into `bash`, or quoted text, a heredoc or echo's words piped
 * into `| bash`), and a `$(…)` or backquote, quoted or not. Arithmetic `$((…))` is one word; line continuations join and
 * comments go; a heredoc's operator stays as the word `<<H`. With `subs` false, a `$(…)` or backquote is only the word
 * `Q` (its commands aren't spliced in): the line's own pipelines stay whole (T239: `ask "$(…)" | tail`).
 */
export function commandText(command, subs = true) {
  const s = String(command ?? "");
  let out = "", i = 0, docs = [];
  const segment = () => out.slice(Math.max(...[";", "&", "|", "\n", "("].map(c => out.lastIndexOf(c))) + 1);
  const script = (body) => ` ; ${commandText(body)} ; `;
  // a later command of this pipeline, from `from` on, is a shell reading stdin: quoted text hidden first (`-m "see | bash"`),
  // `|&` a pipe too, and a `|` ending a line goes on to the next
  const piped = (from) => s.slice(from).replace(/\\.|'[^']*'|"(\\.|[^"\\])*"/g, "Q").replace(/\|&?[ \t]*\n/g, "| ").split("\n")[0]
    .split(/;|&&|\|\|/)[0].split(/\|&?/).slice(1).some(p => readsStdin(p.split(/[)&<>]/)[0]));
  // quoted text at `from` (just past it) is a script: after `bash -c`/`eval`, a here-string into a shell, or piped into one
  const run = (from) => RUNS_SCRIPT.test(out) || (/<<<\s*$/.test(out) && readsStdin(segment().replace(/<<<\s*$/, ""))) || piped(from);
  while (i < s.length) {
    const c = s[i];
    if (c === "\\") { if (s[i + 1] === "\n") out += " "; else out += s.slice(i, i + 2); i += 2; continue; }
    if (c === "#" && (i === 0 || /\s|[;&|(]/.test(s[i - 1]))) { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (c === "\n" && docs.length) {
      out += "\n"; i++;
      for (const d of docs) {
        const body = [];
        while (i < s.length) {
          let e = s.indexOf("\n", i);
          if (e < 0) e = s.length;
          const line = s.slice(i, e);
          i = e + 1;
          if ((d.strip ? line.replace(/^\t+/, "") : line) === d.tag) break;
          body.push(line);
        }
        if (d.shell) out += commandText(body.join("\n")) + "\n";
      }
      docs = [];
      continue;
    }
    if (s.startsWith("$((", i)) { const k = closing(s, i + 1); out += "Q"; i = k; continue; }
    if (s.startsWith("$(", i)) { const k = closing(s, i + 1); out += "Q" + (subs ? script(s.slice(i + 2, k - 1)) : ""); i = k; continue; }
    if (c === "`") {
      let k = s.indexOf("`", i + 1);
      if (k < 0) k = s.length;
      out += "Q" + (subs ? script(s.slice(i + 1, k)) : ""); i = k + 1; continue;
    }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<" && s[i - 1] !== "<") {
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z_][\w.-]*))/.exec(s.slice(i));
      if (m) { docs.push({ strip: !!m[1], tag: m[2] ?? m[3] ?? m[4], shell: readsStdin(segment()) || piped(i + m[0].length) }); out += " <<H "; i += m[0].length; continue; }
    }
    // a pipe into a shell runs echo's or printf's words (`echo cd board | bash`)
    if (c === "|" && s[i + 1] !== "|" && s[i - 1] !== "|" && piped(i)) {
      const m = /^\s*(echo|printf)\b([\s\S]*)$/.exec(segment());
      if (m) out += script(m[2]);
    }
    if (c === "'") {
      let e = s.indexOf("'", i + 1);
      if (e < 0) e = s.length;
      out += run(e + 1) ? script(s.slice(i + 1, e)) : "Q";
      i = e + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1, body = "";
      const inner = [];
      while (j < s.length && s[j] !== '"') {
        if (s[j] === "\\") { body += s[j + 1] ?? ""; j += 2; continue; }
        if (s.startsWith("$((", j)) { const k = closing(s, j + 1); body += s.slice(j, k); j = k; continue; }
        if (s[j] === "$" && s[j + 1] === "(") { const k = closing(s, j + 1); inner.push(s.slice(j + 2, k - 1)); body += s.slice(j, k); j = k; continue; }
        if (s[j] === "`") {
          let k = s.indexOf("`", j + 1);
          if (k < 0) k = s.length;
          inner.push(s.slice(j + 1, k)); body += s.slice(j, k + 1); j = k + 1; continue;
        }
        body += s[j++];
      }
      out += run(j + 1) ? script(body) : "Q" + (subs ? inner.map(script).join("") : "");
      i = j + 1;
      continue;
    }
    out += c; i++;
  }
  return out;
}

/** The line's top-level parts outside quotes, as [start, end]: split at `&&`, `||`, `;`, `|` and newlines (T336). */
function topParts(s) {
  const parts = [];
  let a = 0, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && q !== "'") { i++; continue; }
    if (q) { if (c === q) q = ""; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    const n = (s.startsWith("&&", i) || s.startsWith("||", i)) ? 2 : (c === ";" || c === "|" || c === "\n") ? 1 : 0;
    if (n) { parts.push([a, i]); a = i + n; i += n - 1; }
  }
  parts.push([a, s.length]);
  return parts;
}

/** Each `ringmaster heavy <label> [--kind k] [--on m] [--out dir] [--limit min] [--timing why] <command…>` in a line, read from its raw text so a
 *  quoted script stays its command (`… --on pc sh -c "cd board && node e2e/x.mjs"`): { start, end } of its part, its
 *  kind and machine (null when not given) and the command it runs. Not one inside `ringmaster laptop` (that's refused
 *  as nested), nor one with a heredoc (its body is on the lines after: T336 doesn't read it). */
export function heavyRuns(command) {
  const s = String(command ?? ""), runs = [];
  for (const [start, end] of topParts(s)) {
    const part = s.slice(start, end);
    if (part.includes("<<")) continue;
    const toks = [...part.matchAll(/"(\\.|[^"\\])*"|'[^']*'|\S+/g)];
    const r = toks.findIndex((t, i) => /(^|\/)ringmaster$/.test(t[0]) && toks[i + 1]?.[0] === "heavy");
    if (r < 0 || toks.slice(0, r).some((t, i) => /(^|\/)ringmaster$/.test(t[0]) && toks[i + 1]?.[0] === "laptop")) continue;
    const o = { kind: null, on: null, out: null, limit: null, timing: null };
    let i = r + 3;
    // every flag heavy takes (parseArgs), --timing too (T496), and its switches (T516), so none is read as the command
    for (;;) {
      const f = toks[i]?.[0];
      if (f === "--later" || f === "--close-pc") { o[f === "--later" ? "later" : "closePc"] = true; i++; continue; }
      if (!["--kind", "--on", "--out", "--limit", "--timing", "--card"].includes(f)) break;
      o[f.slice(2)] = toks[i + 1]?.[0] ?? null; i += 2;
    }
    const bare = (v) => v?.replace(/^["']|["']$/g, "") ?? null;
    // `head`: the line up to the label, as typed (`HEAVY_COMMIT=main bin/ringmaster heavy t58`); `out` as typed
    const label = toks[r + 2];
    if (toks[i] && label) runs.push({ start, end, kind: bare(o.kind), on: bare(o.on), out: o.out, limit: o.limit, timing: o.timing, later: !!o.later, closePc: !!o.closePc, card: bare(o.card), head: part.slice(0, label.index + label[0].length).trim(), cmd: part.slice(toks[i].index).trim() });
  }
  return runs;
}

/** A repeat check (T359): a `for <v> in $(seq [a] N)`, `for <v> in {a..N}` or `for <v> in 1 2 3 …` (three numbers or more) loop, read from the raw text (it's usually
 *  inside `sh -c '…'`), whose text runs a test (vitest, jest, node --test, a package script named for tests). Not a
 *  shard loop (`for s in {1..3}; do vitest run --shard=$s/3; done`): that's one whole suite in parts. Loops written
 *  another way (`while`, `until`, a script file) aren't spotted, nor one booked as a build or capture. */
const REPEAT_LOOP = /\bfor\s+\w+\s+in\s+(\\?\$\(\s*seq\s+(\d+\s+){0,2}\d+\s*\)|\{\d+\.\.\d+\}|\d+(\s+\d+){2,}\s*;)/;
const RUNS_TEST = /\b(vitest|jest)\b|\bnode\s+--test\b|\b(pnpm|npm|yarn|bun)\s+(run\s+)?test(:\S*)?\b|\bbun\s+test\b/;
export const repeatCheck = (cmd = "") => REPEAT_LOOP.test(cmd) && RUNS_TEST.test(cmd) && !/--shard\b/.test(cmd);

/** A package script's or turbo task's name read as what it runs (T298): a test run when a `:`/`-` part of it is test,
 *  tests or spec (`test`, `test:all`, `check:test`); a typecheck or lint when one is typecheck, types, tsc or lint
 *  (`typecheck`, `check:types`, `lint`). Else "". */
export const scriptKind = (name = "") => {
  const parts = name.split(/[:\-_.]/);
  return parts.some(p => /^(tests?|spec)$/.test(p)) ? "test" : parts.some(p => /^(typecheck|types|tsc|lint|eslint)$/.test(p)) ? "check" : "";
};
/** A plugin test: `claude plugin test`. A test run like any other: on the PC (Q417, replacing D266; heavy puts the PC's
 *  ~/.local/bin, where its Claude Code is, on the job's PATH). */
const PLUGIN_TEST = /(^|[\s;&|(])claude\s+plugin\s+test\b/;

/** Why a shell command must not run as it is on the laptop under `rules` (the config's `wholeSuite`, which may be
 *  absent): { kind, why }, or null if it may. Each `&&`/`;`/`|` part is judged on its own. Kinds: "pm" (D261), "suite" |
 *  "build" | "browser" | "config" (heavy, for the PC), "test" (a test run, files or not: the PC, T298) and "slot" (the
 *  laptop's one slot: `ringmaster laptop <command>`, T298). */
export function laptopRefusal(command, cwd = "", rules = CONFIG.wholeSuite ?? {}, isPm = false, pcUp = !pcDown()) {
  // `ringmaster heavy … --on pc` runs it on the designer's PC (D219): always allowed; without --on pc, the command it
  // runs is judged
  rules = { ...rules, wrappers: { ...(rules.wrappers ?? {}), heavy: { args: 1, flags: ["--kind", "--on", "--out", "--limit", "--timing", "--card"], switches: ["--later", "--close-pc"] } }, allowPart: [...(rules.allowPart ?? []), "\\bringmaster\\s+heavy\\b.*\\s--on\\s+pc\\b", "\\bringmaster\\s+heavy\\b.*\\s--later\\b"] };
  const re = list => (list ?? []).map(r => new RegExp(r));
  // the config's allow and allowCwd loosen everything but the PM's rules (D261: no release exception)
  const allowed = (rules.allowCwd ?? []).some(d => cwd === d || cwd.startsWith(d.replace(/\/$/, "") + "/")) || re(rules.allow).some(r => r.test(command));
  if (allowed && !isPm) return null;
  // a browser script through ringmaster heavy is booked as a capture, never a suite or no kind (T336, D-tests): it would
  // hold one of the PC's suite places for 5 to 30 minutes and a short test run would queue behind it (T332, R1). The
  // PM's suite through heavy has its own refusal below.
  const runs = heavyRuns(command);
  for (const h of runs) {
    if ((h.kind && h.kind !== "suite") || (isPm && h.kind === "suite")) continue;
    // each piece of the job's command, so a browser after a test run counts (`sh -c "npx vitest run; node e2e/x.mjs"`)
    const inner = [h.cmd, ...commandText(h.cmd).split(/&&|\|\||;|\||\n/)].map(c => laptopRefusal(c, cwd, {}, false, true)).find(x => x?.kind === "browser");
    if (!inner) continue;
    // the same line booked as a capture; with the PC down no --on pc (heavy refuses it: "asked for the pc, but …")
    const on = h.on === "laptop" ? " --on laptop" : pcUp ? " --on pc" : "";
    const fix = `${h.head} --kind capture${on}${h.out ? ` --out ${h.out}` : ""}${h.limit ? ` --limit ${h.limit}` : ""}${h.timing ? ` --timing ${h.timing}` : ""} ${h.cmd}`;
    return { kind: "booking", why: inner.why, fix, booked: h.kind ?? "", pcUp };
  }
  // a repeat check through ringmaster heavy is booked as a repeat, never a suite or no kind (T359): on Nov 30 the
  // 20-times loops held suite places and 5 merge checks in a row went red (T356)
  if (!isPm) for (const h of runs) {
    if ((h.kind && h.kind !== "suite") || !repeatCheck(h.cmd)) continue;
    const on = h.on === "laptop" ? " --on laptop" : pcUp ? " --on pc" : "";
    const fix = `${h.head} --kind repeat${on}${h.out ? ` --out ${h.out}` : ""}${h.limit ? ` --limit ${h.limit}` : ""}${h.timing ? ` --timing ${h.timing}` : ""} ${h.cmd}`;
    return { kind: "repeat", fix, booked: h.kind ?? "", pcUp };
  }
  // a member's `ringmaster heavy … --on pc` (or a --later bench, T516) runs on the PC: take it out whole, so a quoted script's lines aren't judged
  // as the laptop's (`sh -c "cd board && node e2e/x.mjs"` was refused as a browser on the laptop)
  if (!isPm) for (const h of [...runs].reverse()) if (h.on === "pc" || h.later) command = command.slice(0, h.start) + " true " + command.slice(h.end);
  const allowPart = re(rules.allowPart), deny = re(rules.deny), scripts = rules.scripts ?? [], wrappers = rules.wrappers ?? {};
  // the commands only (commandText): quoted text and heredoc bodies aren't run; each line, and each `&&`/`;`/`|` part, on its own
  for (const part of commandText(command).split(/&&|\|\||;|\||\n/)) {
    // a quoted argument is one word (`heavy.sh "pm release" …` reads `heavy.sh Q …`)
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).filter(w => !/^[A-Z_]+=/.test(w));
    const files = (from) => words.slice(from).filter(w => !w.startsWith("-"));
    // `ringmaster laptop <command>` (T298) and any heavy wrapper take the laptop's one slot when they run there
    let slotted = false;
    const r = words.findIndex((w, i) => /(^|\/)ringmaster$/.test(w) && words[i + 1] === "laptop");
    if (r >= 0) {
      words.splice(0, r + 2); slotted = true;
      // a heavy wrapper inside it would wait for the slot ringmaster laptop already holds (T298 review)
      // `ringmaster heavy`, or a config wrapper as the command: not a word that merely says heavy (`eslint src/heavy`)
      const named = (x, n) => x === n || x.endsWith("/" + n);
      const inner = words.findIndex((x, i) => x === "heavy" && /(^|\/)ringmaster$/.test(words[i - 1] ?? "")) >= 0 ? "ringmaster heavy"
        : Object.keys(wrappers).find(n => named(words[0] ?? "", n));
      if (inner) return { kind: "nested", why: inner };
    }
    // only commands, not arguments (`grep vitest package.json` is fine); a wrapper's command counts
    let wrappedKind = "";
    for (const [name, w] of Object.entries(wrappers)) {
      const h = words.findIndex(x => x === name || x.endsWith("/" + name));
      if (h < 0) continue;
      slotted = true;
      words.splice(0, h + 1 + (w.args ?? 0));
      // flags take a value; switches (heavy's --later and --close-pc, T516) don't
      for (;;) {
        if ((w.switches ?? []).includes(words[0])) { words.splice(0, 1); continue; }
        if (!(w.flags ?? []).includes(words[0])) break;
        if (words[0] === "--kind") wrappedKind = words[1];
        words.splice(0, 2);
      }
    }
    /** Where the program `name` (a regex on the word) is the command, after any runners; -1 if it isn't. */
    const at = (name) => words.findIndex((w, i) => name.test(w) && (i === 0 || RUNNERS.includes(words[i - 1]) || words[i - 2] === "timeout"));
    const no = (kind, why) => ({ kind, why });
    const pkg = PM.includes(words[0]);
    // the package script a pnpm/npm/yarn/bun call runs, past its flags and `run`
    let s = 1;
    while (pkg && words[s]?.startsWith("-")) s += VALUE_FLAGS.includes(words[s]) ? 2 : 1;
    const run = pkg && words[s] === "run";
    if (run) s++;
    // npm's and pnpm's short names for `test` (`npm t`, `npm tst`, `pnpm t`); `npm run t` runs a script named t
    const script = !pkg ? "" : !run && ((words[0] === "npm" && ["t", "tst"].includes(words[s])) || (words[0] === "pnpm" && words[s] === "t")) ? "test" : words[s] ?? "";

    // the PM runs no tests and no typecheck at all, not even on the PC: the member does and reports (D261)
    if (isPm) {
      if (wrappedKind === "suite") return no("pm", "a suite through ringmaster heavy");
      if (/^test(:|$)/.test(script) || at(/(^|\/)(vitest|jest)$/) >= 0) return no("pm", "a test run");
      if (/^typecheck(:|$)/.test(script) || at(/(^|\/)tsc$/) >= 0) return no("pm", "a typecheck");
    }
    if (allowed || allowPart.some(r => r.test(part))) continue;

    // what the part runs: heavy (a whole suite, a build, a browser, the config's deny), a test run, a typecheck or lint
    let heavy = null, test = "", check = "";
    const listed = scripts.find(x => pkg && words.includes(x));
    if (listed) heavy = no("suite", listed);
    else if (script === "test" && files(s + 1).length === 0) heavy = no("suite", `${words[0]} ${words.slice(1, s + 1).join(" ")} with no files`);
    for (const [name, r] of [["vitest", /(^|\/)vitest$/], ["jest", /(^|\/)jest$/]]) {
      const v = at(r);
      if (v < 0) continue;
      const rest = words[v + 1] === "run" ? v + 2 : v + 1;
      if (files(rest).length === 0) heavy ??= no("suite", `${name} with no files`);
      else test ||= `${name} ${files(rest).join(" ")}`;
    }
    if (/^build(:|$)/.test(script)) heavy ??= no("build", `${words[0]} ${script}`);
    for (const [name, r] of [["vite", /(^|\/)vite$/], ["next", /(^|\/)next$/]]) {
      const v = at(r);
      if (v >= 0 && words[v + 1] === "build") heavy ??= no("build", `${name} build`);
      if (name === "next" && v >= 0 && words[v + 1] === "lint") check ||= "next lint";
    }
    const t = at(/(^|\/)tsc$/);
    if (t >= 0 && words.slice(t + 1).some(w => w === "-b" || w === "--build")) heavy ??= no("build", "tsc --build");
    else if (t >= 0 && !words.slice(t + 1).some(w => ["--version", "-v", "--help", "-h", "--init", "--showConfig"].includes(w))) check ||= "tsc";

    const p = at(/(^|\/)playwright$/);
    if (p >= 0 && !["install", "install-deps", "--version", "-V", "--help", "-h"].includes(words[p + 1] ?? "")) heavy ??= no("browser", "playwright");
    const b = at(/(^|\/)(chromium(-browser)?|(google-)?chrome(-stable)?)$/);
    if (b >= 0 && words.some(w => w.startsWith("--headless"))) heavy ??= no("browser", `${words[b]} --headless`);
    // the program past plain prefixes (`env T75_QUICK=1 sh board/e2e/t75.sh`, T336); a browser script run as the
    // command itself (`board/e2e/t58.sh out`)
    const lead = words.find(w => !["env", "time", "nice", "nohup"].includes(w) && !/^\w+=/.test(w)) ?? "";
    // not browsers (T336 review 2): fixture-server.mjs only serves; the board's suite.sh is the harness's vitest suite (a
    // whole suite) and its preview.sh a build
    const e2eScript = (w, ext) => new RegExp(String.raw`(^|\/)e2e\/[^/]+\.(${ext})$`).test(w) && !/(^|\/)fixture-server\.m?js$/.test(w);
    const plain = (w) => /(^|\/)e2e\/(suite|preview)\.sh$/.test(w);
    const p2 = plain(lead) ? lead : /^(sh|bash)$/.test(lead) ? words.find(plain) : undefined;
    if (p2) heavy ??= p2.endsWith("suite.sh") ? no("suite", `${p2} (the vitest suite)`) : no("build", p2);
    if (e2eScript(lead, "sh") && !plain(lead)) heavy ??= no("browser", lead);
    if (/^(node|tsx|bun|deno|sh|bash)$/.test(lead)) {
      const e2e = words.find(w => e2eScript(w, "m?js|ts|sh") && !plain(w));
      if (e2e) heavy ??= no("browser", e2e);
      // a script it reads (`-e '…'`, a heredoc or stdin) is code, not text: its own words count
      const code = words.some(w => /^(-e|-p|--eval|--print|<<H|-)$/.test(w));
      if (/\b(playwright|puppeteer)\b/.test(code ? command : part)) heavy ??= no("browser", `${lead} with playwright`);
    }
    const d = deny.findIndex(r => r.test(part));
    if (d >= 0) heavy ??= no("config", `the config's wholeSuite.deny: ${rules.deny[d]}`);

    // test runs with files or a runner of their own (T298): `node --test`, `bun test`, `deno test`, a test script or task
    if (/^(node|tsx)$/.test(words[0] ?? "") && words.some(w => /^--test(=|$)/.test(w))) test ||= `${words[0]} --test`;
    if (/^(bun|deno)$/.test(words[0] ?? "") && words[1] === "test") test ||= `${words[0]} test`;
    const tu = at(/(^|\/)turbo$/), tasks = tu < 0 ? [] : files(words[tu + 1] === "run" ? tu + 2 : tu + 1);
    for (const [name, kind] of [[script, scriptKind(script)], ...tasks.map(x => [x, scriptKind(x)])]) {
      if (kind === "test") test ||= `${tu >= 0 && name !== script ? "turbo " : words[0] + " "}${name}`;
      if (kind === "check") check ||= `${tu >= 0 && name !== script ? "turbo " : words[0] + " "}${name}`;
    }
    // typecheckers and linters by name (T298)
    const c = at(/(^|\/)(vue-tsc|svelte-check|eslint|biome|oxlint|stylelint)$/);
    if (c >= 0 && !["--version", "-v", "--help", "-h"].includes(words[c + 1] ?? "")) check ||= words[c].split("/").pop();
    // a plugin test: `claude plugin test` (a test script that runs it is a test script already)
    if (PLUGIN_TEST.test(part)) test ||= "claude plugin test";

    // the PC is down or not set up (D262): all of it runs on the laptop, one at a time in its slot
    if (!pcUp) {
      const what = heavy?.why || test || check;
      if (what && !slotted) return no("slot", `${what}, with the PC down`);
      continue;
    }
    if (heavy) return heavy;
    if (test) return no("test", test);
    if (check && !slotted) return no("slot", check);
  }
  return null;
}

/**
 * A wait in a member's shell that may never end (T117): `until …`/`while …` with a `sleep` in it, or `tail -f`/`-F`/
 * `--follow`. On T87 two `until grep '^done' …log; do sleep …; done` loops waited for hours on a run that had long ended.
 * Bounded, and allowed: a command that carries `timeout <n>`, or a loop with its own deadline ($SECONDS, `date +%s`, or a
 * counter it steps: `i=$((i+1))`, `((i++))`, `let i++`). Returns what was found ("an until loop with sleep", "tail -f"),
 * or "" if the command is bounded.
 */
export function unboundedWait(command) {
  const c = String(command ?? "");
  if (/(^|[\s;&|(])timeout\s+(-{1,2}[\w-]+(=\S+)?\s+(\S+\s+)?)*\d+(\.\d+)?[smhd]?\s/.test(c)) return "";
  const tail = /(^|[\s;&|(])tail\s+([^;&|\n]*\s)?(-[a-zA-Z]*[fF][a-zA-Z]*|--follow(=\S+)?)(\s|$)/.test(c);
  // a sleep counts only in a loop's body, between its do and done (a loop in `bash -c '…'` included)
  const loop = [...c.matchAll(/(^|[\s;&|('"])(until|while)\s[\s\S]*?[\s;]do\s([\s\S]*?)[\s;]done(?=$|[\s;&|)'"])/g)]
    .find((m) => /(^|[\s;&|(])sleep\s/.test(m[3]));
  const sleeps = !!loop;
  if (!tail && !sleeps) return "";
  const deadline = /\bSECONDS\b|date\s+\+%s|\w+=\$\(\(\s*\w+\s*[-+]|\(\(\s*(\w+\s*(\+\+|--|[-+]=)|(\+\+|--)\s*\w+)|\blet\s+\w+/.test(c);
  if (sleeps && !tail && deadline) return "";
  return tail ? "tail -f" : `an ${loop[2]} loop with sleep`.replace("an while", "a while");
}

/** codex's own flags that take the next word (`codex -c k=v exec`, `codex -m o3 e`). */
const CODEX_VALUE_FLAGS = ["-c", "--config", "-m", "--model", "-p", "--profile", "-C", "--cd", "-s", "--sandbox", "-a", "--ask-for-approval", "-i", "--image", "--enable", "--disable", "--add-dir", "--local-provider"];
/** Whether a shell line runs `codex exec` (or `codex e`) itself, outside `ringmaster codex` (T195): codex as a part's
 *  command (after runners and prefixes: `npx @openai/codex exec`, `timeout 600 codex exec`), past its own flags. */
export function bareCodex(command) {
  for (const part of commandText(command).split(/&&|\|\||;|\||\n/)) {
    // a subshell's or group's opening "(" / "{" isn't part of the command it runs: "(codex exec x)", "{ codex exec x; }"
    const words = (part.replace(/^[\s({]+/, "").match(/"[^"]*"|'[^']*'|\S+/g) ?? []).filter(w => !/^[A-Z_]+=/.test(w));
    const c = words.findIndex((w, i) => /(^|\/)codex$/.test(w) && (i === 0 || RUNNERS.includes(words[i - 1]) || PREFIXES.test(words[i - 1]) || words[i - 2] === "timeout"));
    if (c < 0) continue;
    let i = c + 1;
    while (i < words.length && words[i].startsWith("-")) i += CODEX_VALUE_FLAGS.includes(words[i]) ? 2 : 1;
    if (words[i] === "exec" || words[i] === "e") return true;
  }
  return false;
}

/** Whether a shell line sets or exports RINGMASTER_PM (T195): it marks the PM's session, which `codex go` and `reviewed`
 *  trust, so outside the PM's session a line that sets it (`RINGMASTER_PM=1 ringmaster codex go T5`, `export
 *  RINGMASTER_PM=1`, `env RINGMASTER_PM=1 …`) is refused. Read from the commands the line runs (commandText): a quoted
 *  mention (`grep 'RINGMASTER_PM=1'`) passes, and so does reading it (`$RINGMASTER_PM`). */
/** A line running `ringmaster done` (or node on core/done.mjs), not for its --help (T428): the PM's command. */
export function memberDone(command) {
  const text = commandText(command);
  // each run's arguments, up to the end of its command; only a run whose one argument is --help/-h is exempt (T428 round 1)
  // (a redirection like `2>&1` or `> f` is no argument)
  const runs = /(?:(?:^|[\s;&|(`])(?:\S*\/)?ringmaster\s+done|\bnode\s+(?:\S*\/)?core\/done\.mjs)(?![\w.-])((?:[^;&|)`\n]|>&)*)/g;
  for (const m of text.matchAll(runs)) if (!/^\s*(-h|--help)\s*$/.test(m[1].replace(/\d*(>>?|<)&?\s*\S*/g, " "))) return true;
  return false;
}

export function setsPmEnv(command) {
  const text = commandText(command);
  return /(^|[^\w$])RINGMASTER_PM\s*\+?=/.test(text) || /\b(export|declare|typeset|readonly)\b[^;&|\n]*\bRINGMASTER_PM\b/.test(text);
}

/** Merge flags that take a value as the next word (`-m msg`; `--message=msg` is one word and needs no skipping). */
const MERGE_VALUE_FLAGS = ["-m", "--message", "-F", "--file", "-s", "--strategy", "-X", "--strategy-option", "-S", "--gpg-sign"];
/** The branches (or other refs) a command merges: one list per `git merge` in it. `--abort`, `--continue` and `--quit` merge nothing. */
export function mergeBranches(command) {
  const out = [];
  for (const part of command.split(/&&|\|\||;|\|/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^(["'])(.*)\1$/, "$2"));
    const g = words.findIndex(w => w === "git" || w.endsWith("/git"));
    if (g < 0) continue;
    let i = g + 1;
    while (i < words.length && words[i].startsWith("-")) i += ["-C", "-c", "--git-dir", "--work-tree"].includes(words[i]) ? 2 : 1;
    if (words[i] !== "merge") continue;
    const refs = [];
    for (i++; i < words.length; i++) {
      const w = words[i];
      if (["--abort", "--continue", "--quit"].includes(w)) { refs.length = 0; break; }
      if (w.startsWith("-")) { if (MERGE_VALUE_FLAGS.includes(w)) i++; continue; }
      if (!/[$`]/.test(w)) refs.push(w);
    }
    out.push(...refs);
  }
  return out;
}

/** What the PM's `git merge` must not do: { deny } naming the commits the branch gained since its recorded head, or { note }
 *  for a branch with none recorded; null if all is as recorded. A moved head is denied reviewed or not (T553): a raw
 *  `git merge` checks no answer, no PR gate and no landing queue, so the reviewed fix that keeps the designer's answer
 *  (T548, D-T548what) goes through `ringmaster merge`. The words follow merge's: built on the recorded head, review it
 *  and `ringmaster merge` (no new ask); a rewrite (the recorded head no longer under it) is re-posted. */
export function mergeCheck(command, cwd = "") {
  const at = cwd || PROJECT, git = (...a) => { try { return execFileSync("git", ["-C", at, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
  const notes = [];
  for (const branch of mergeBranches(command)) {
    const head = git("rev-parse", "--verify", "--quiet", `${branch}^{commit}`);
    if (!head) continue;
    const seen = recordedHead(branch);
    if (!seen) { notes.push(`no recorded head for ${branch}`); continue; }
    if (seen.length >= 7 && head.startsWith(seen)) continue;
    // a recorded head under 7 characters matches nothing, as in merge
    const builtOn = seen.length >= 7 && spawnSync("git", ["-C", at, "merge-base", "--is-ancestor", seen, head], { stdio: "ignore" }).status === 0;
    const short = head.slice(0, 10);
    const gained = git("log", "--oneline", `${seen}..${head}`);
    const moved = `${branch} has moved since its head was recorded`;
    if (builtOn) return { deny: `${moved} (new commits since ${seen}:\n${gained}).\nIt builds on the approved head, so the answer stands once the reviewer passes the fix: review it, ringmaster reviewed ${branch} ${short}, then ringmaster merge ${branch} <id> (no new ask). A raw git merge checks no answer, PR or landing queue.` };
    return { deny: `${moved} (it no longer contains ${seen}: rewritten or reset; it is at ${short}${gained ? `, with:\n${gained}` : ""}).\nReview, re-post the decide or look (or re-stamp with ringmaster ask / looks add), and merge again.` };
  }
  return notes.length ? { note: notes.join("\n") } : null;
}

/** A path naming the `.agents/` folder, where an agy member's hooks live (T235). */
const AGENTS_DIR = /(^|[\s"'=:\/(])\.agents(\/|[\s"')]|$)/;
const AGENTS_WRITES = /\b(chmod|chown|ln|truncate|dd|perl|install|rsync|unlink|rmdir|ed|ex|vi|vim|nano)\b/;
/** Whether a tool call writes the `.agents/` folder (an agy member's hooks, T235): a Write or Edit of a file in it, or a
 *  shell command that names it and writes (as the reviewer's WRITES reads a write, plus chmod, ln and the like). Reading
 *  it is fine. */
export function writesAgents(tool, input = {}) {
  // the folder the call runs in: a command run from inside .agents/ writes it with a bare file name
  const cwd = typeof input.cwd === "string" && input.cwd ? path.resolve(input.cwd) : "";
  const inside = /(^|\/)\.agents(\/|$)/.test(cwd);
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") {
    const f = String(input.file_path ?? input.notebook_path ?? "");
    return AGENTS_DIR.test(f) || /(^|\/)\.agents(\/|$)/.test(cwd ? path.resolve(cwd, f) : f);
  }
  if (tool !== "Bash") return false;
  const c = String(input.command ?? "");
  return (inside || AGENTS_DIR.test(c)) && (WRITES.test(c) || AGENTS_WRITES.test(c));
}

/** A brief's file name: the task's code, then its slug (T101-pm-slip-guards.md, CO1a-core-carve-out.md). */
const BRIEF = /^[A-Z]+\d[A-Za-z0-9]*-[^/]+\.md$/;
const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
/** Whether a Write to `file` (from `cwd`) would create a brief by hand: a new file named like one, in the tasks folder. */
export function handBrief(file, cwd = PROJECT, tasks = TASKS) {
  if (!file || !tasks) return false;
  const f = path.resolve(cwd || PROJECT, file);
  return BRIEF.test(path.basename(f)) && real(path.dirname(f)) === real(tasks) && !fs.existsSync(f);
}

/** Whether `file` (from `cwd`) is a brief: a .md file at the top of the tasks folder (not reports/ or reviews/ below it),
 *  named there (through a linked folder too) or reached by a symlink from anywhere, whatever the link is called (T528). */
export function isBrief(file, cwd = PROJECT, tasks = TASKS) {
  if (!file || !tasks) return false;
  const f = path.resolve(cwd || PROJECT || "/", expandHome(file) || file), t = real(tasks);
  if (/\.md$/i.test(f) && real(path.dirname(f)) === t) return true;
  const r = real(f); // the file a link points at; a path that isn't there yet is itself
  return /\.md$/i.test(r) && path.dirname(r) === t;
}
/** Shell commands that write every file they name; that write their last one (the destination); that write with -i. */
const WRITE_ALL = new Set(["tee", "touch", "truncate", "rm", "unlink", "shred", "mv", "sponge", "ed", "ex", "vi", "vim", "nano"]);
const WRITE_LAST = new Set(["cp", "install", "rsync", "ln"]);
const WRITE_IN_PLACE = new Set(["sed", "perl", "gawk", "awk"]);
const GIT_WRITES = new Set(["checkout", "restore", "rm", "mv", "apply", "stash", "reset"]);
/** In-code writes (node -e, python -c): a brief named anywhere in the same command counts. */
const CODE_WRITES = /\b(writeFileSync|writeFile|appendFileSync|appendFile|renameSync|copyFileSync|rmSync|unlinkSync|createWriteStream|write_text|open\([^)]*["'][wa]\+?["'])/;
/**
 * The brief a member's tool call would write (T518, so it can't give itself `Bench: close-pc`, heavy's closePcRefusal),
 * or "": a Write/Edit/MultiEdit/NotebookEdit of one, or a shell line that writes one, by any path, absolute or relative
 * (the call's cwd, a `cd <dir>` earlier in the line, a `git -C <dir>`). A shell write is a `>`/`>>` onto it, tee, sed -i,
 * mv/rm/touch/truncate, cp/install/rsync/ln onto it, a git checkout/restore/rm/mv of it, or in-code writes in a line
 * naming it. A symlink that points at one counts as it (T528: any name for a file tool; in a shell line, a link named
 * `*.md`). Reading one is fine, and reports (`tasks/reports/`) aren't briefs. A deterrent, not a sandbox: a script
 * file or a path built at run time gets past it. A line naming no `.md` costs nothing.
 */
export function writesBrief(tool, input = {}, tasks = TASKS) {
  if (!tasks) return "";
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  if (FILE_TOOLS.includes(tool) || tool === "NotebookEdit") {
    const f = String(input.file_path ?? input.notebook_path ?? "");
    return isBrief(f, cwd, tasks) ? f : "";
  }
  if (tool !== "Bash") return "";
  const line = String(input.command ?? "");
  if (!/\.md\b/i.test(line)) return "";
  return briefInLine(line, cwd, tasks, 0);
}
/** Splits a shell line into its commands at ; & | and newlines outside quotes. */
function shellParts(line) {
  const out = [];
  let cur = "", q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && q !== "'") { cur += c + (line[i + 1] ?? ""); i++; continue; }
    if (q) { if (c === q) q = ""; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === ";" || c === "&" || c === "|" || c === "\n") { if (c === "&" && line[i - 1] === ">") { cur += c; continue; } if (c === "&" && line[i + 1] === ">") { cur += c; continue; } out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
const INTERPRETERS = /^(node|python3?|perl|ruby|deno|bun|tsx)$/;
const MULTILINE_STRINGS = /'''[\s\S]*?'''|"""[\s\S]*?"""|`[^`]*\n[^`]*`/g;
/** A line with its heredoc bodies taken out: { line, scripts } where scripts are the bodies a shell or an interpreter
 *  reads (the others, a `cat <<EOF > notes.md` report's text, are only data). */
function heredocs(line) {
  const scripts = [];
  const lines = line.split("\n"), out = [];
  for (let k = 0; k < lines.length; k++) {
    const head = lines[k];
    out.push(head);
    // Several heredocs on one line (`cmd <<A <<B`) take their bodies one after another.
    for (const m of head.matchAll(/<<-?\s*(["']?)([A-Za-z_][\w-]*)\1/g)) {
      const end = lines.findIndex((l, n) => n > k && l.trim() === m[2]);
      const stop = end < 0 ? lines.length : end;
      const body = lines.slice(k + 1, stop).join("\n");
      const reader = (head.slice(0, m.index).split(/[;&|(]/).pop() ?? "").trim().split(/\s+/).map(x => path.basename(x));
      if (reader.some(x => SHELL_WORD.test(x))) scripts.push({ shell: true, body });
      else if (reader.some(x => INTERPRETERS.test(x))) scripts.push({ shell: false, body });
      k = stop;
    }
  }
  return { line: out.join("\n"), scripts };
}
function briefInLine(text, cwd, tasks, depth) {
  const { line, scripts } = heredocs(text);
  let dir = cwd;
  const strip = (w) => w.replace(/^(["'])([\s\S]*)\1$/, "$2");
  const brief = (x, at) => x && isBrief(x.replace(/^of=/, ""), at, tasks) ? x.replace(/^of=/, "") : "";
  // a multi-line string ('''…''', """…""", a `…` over lines) is text being written, a handoff naming its brief: data, not a target
  const codeBrief = (code, at) => CODE_WRITES.test(code) ? (code.replace(MULTILINE_STRINGS, "''").match(/[^\s"'`=;&|()<>,]+\.md\b/gi) ?? []).map(x => brief(x, at)).find(Boolean) ?? "" : "";
  for (const raw of shellParts(line)) {
    const part = raw.trim().replace(/^[({\s]+|[)}\s]+$/g, "");
    if (!part) continue;
    const w = (part.match(/"(\\.|[^"\\])*"|'[^']*'|\S+/g) ?? []).map(strip).filter(x => !/^[A-Za-z_]+=/.test(x));
    if (w[0] === "cd" && w[1]) { const d = expandHome(w[1]); if (d) dir = path.resolve(dir, d); continue; }
    // a script a shell or eval runs: its own commands, from here
    const s = w.findIndex((x, k) => (SHELL_WORD.test(x) && w.slice(k + 1).some(y => /^-[a-zA-Z]*c$/.test(y))) || x === "eval");
    if (s >= 0 && depth < 3) {
      const at = w[s] === "eval" ? s + 1 : w.findIndex((y, k) => k > s && /^-[a-zA-Z]*c$/.test(y)) + 1;
      const b = w[at] ? briefInLine(w[at], dir, tasks, depth + 1) : "";
      if (b) return b;
    }
    // a redirect onto it (`> f`, `>>f`, `2> f`, `&> f`), quoted text that isn't its target only carried
    const bare = part.replace(/(>\|?\s*)?("(\\.|[^"\\])*"|'[^']*')/g, (m, pre) => pre ? m : "Q");
    for (const m of bare.matchAll(/(?:^|[^<>&0-9=-])(?:[0-9]|&)?>{1,2}\|?\s*(["']?)([^\s"';&|<>)]+)\1/g)) if (brief(m[2], dir)) return brief(m[2], dir);
    const args = w.filter(x => !/^[<>&0-9]*[<>]/.test(x));
    let i = 0;
    while (i < args.length && ["sudo", "env", "nice", "nohup", "time", "command", "builtin", "exec"].includes(path.basename(args[i]))) i++;
    const prog = path.basename(args[i] ?? "");
    const rest = args.slice(i + 1).filter(x => !x.startsWith("-") || x.startsWith("of="));
    const first = (xs, at = dir) => xs.map(x => brief(x, at)).find(Boolean) ?? "";
    if (WRITE_ALL.has(prog) || prog === "dd") { const b = first(rest); if (b) return b; }
    if (WRITE_LAST.has(prog) && rest.length > 1 && brief(rest.at(-1), dir)) return brief(rest.at(-1), dir);
    if (WRITE_IN_PLACE.has(prog) && args.slice(i + 1).some(x => /^-[A-Za-z]*i/.test(x) || x.startsWith("--in-place"))) { const b = first(rest); if (b) return b; }
    if (prog === "git") {
      let at = dir, j = i + 1;
      while (j < args.length && args[j].startsWith("-")) { if (args[j] === "-C") at = path.resolve(at, expandHome(args[j + 1] ?? "") || "."); j += ["-C", "-c", "--git-dir", "--work-tree"].includes(args[j]) ? 2 : 1; }
      if (GIT_WRITES.has(args[j])) { const b = first(args.slice(j + 1).filter(x => !x.startsWith("-")), at); if (b) return b; }
    }
    if (INTERPRETERS.test(prog)) { const b = codeBrief(part, dir); if (b) return b; }
  }
  for (const sc of scripts) {
    const b = sc.shell ? (depth < 3 ? briefInLine(sc.body, dir, tasks, depth + 1) : "") : codeBrief(sc.body, dir);
    if (b) return b;
  }
  return "";
}

/** Whether a shell command writes the board file (`name`, team-status.json) itself rather than through ringmaster. */
export function writesBoard(command, name = path.basename(BOARD || "team-status.json")) {
  const n = name.replace(/[.]/g, "\\.");
  if (!new RegExp(n).test(command)) return false;
  return /\b(writeFileSync|writeFile|writeJson|appendFileSync|renameSync|copyFileSync)\b|\bsed\s+(-\w*\s+)*-i|\btee\b|\bsponge\b/.test(command)
    || new RegExp(`(>{1,2}|\\b(mv|cp)\\b[^;&|]*)\\s*["']?[^\\s"';&|]*${n}["']?\\s*($|[;&|)<\n])`).test(command);
}

/** Whether a shell command writes the cards, next.json or taken.json, itself (T562): a node/python write that names the
 *  file, or sed -i, tee, sponge, a redirect, mv or cp with the file as its target. Stricter than writesBoard about which
 *  file a tee or sed -i writes, so reading the cards through a pipe into tee elsewhere passes. */
export function writesCards(command) {
  for (const name of ["next.json", "taken.json"]) {
    const n = name.replace(/[.]/g, "\\.");
    if (!new RegExp(n).test(command)) continue;
    // a script's write call whose target is the file: its path literal ('…/next.json', R+'next.json') or a name bound to it
    const lit = `["'\`][^"'\`\\s]*\\b${n}["'\`]`;
    const names = [...command.matchAll(new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*=\\s*(?:[\\w.$]+\\s*\\+\\s*)?${lit}`, "g"))].map(m => m[1]);
    const target = `(?:[\\w.$]+\\s*\\+\\s*)?${lit}` + names.map(v => `|${v.replace(/[$]/g, "\\$")}\\b`).join("");
    if (new RegExp(`\\b(writeFileSync|writeFile|writeJson|appendFileSync|outputFile)\\(\\s*(${target})|\\b(renameSync|copyFileSync|rename|copyFile)\\([^,()]*,\\s*(${target})|\\bopen\\(\\s*(${target})\\s*,\\s*["'][wa]|Path\\(\\s*(${target})\\s*\\)\\.write_`).test(command)) return name;
    // the file as a shell word of its own (not the end of some quoted text), then the end of the command
    const word = `(?:"[^"\\s]*\\b${n}"|'[^'\\s]*\\b${n}'|[^\\s"';&|<>()]*\\b${n})(?=\\s*($|[;&|)<>\\n#]|\\d>))`;
    if (new RegExp(`(\\bsed\\s+(-\\w*\\s+)*(-\\w*i|--in-place)\\b|\\bperl\\s+(-\\w*\\s+)*-\\w*i|\\btee\\b|\\bsponge\\b)[^;&|\\n]*\\s${word}`).test(command)) return name;
    if (new RegExp(`(>{1,2}|\\b(mv|cp)\\b[^;&|\\n]*\\s)\\s*${word}`).test(command)) return name;
  }
  return "";
}
/** A post to the board's /api/action that carries a model on a task: the designer's New task, by hand (T562). A first
 *  warning only (T566): the board server refuses a model without the page's key whatever the shape (a body from a
 *  file, a script file, a split URL), so this reads the plain shapes, /api/./action too. */
export function postsPick(command) {
  return /\/api\/(\.\/)*action\b/.test(command) && /\b(curl|wget|fetch|https?|request)\b/.test(command)
    && /\btask\b/.test(command) && /["'\\]*model["'\\]*\s*[:=]/.test(command);
}
/** A shell command that opens the board's live socket or sends its page key (T566): the one way left to a task with a
 *  model, since the key comes only over /api/live. It must name a live target (localhost, 127.0.0.1, a host:port or a
 *  ws:// URL) and either a request naming x-board-key or a WebSocket client naming api/live. A command whose every
 *  segment (split on ; && || | and newlines, outside quotes) starts with git, gh, ringmaster, grep or rg only mentions
 *  them (a commit message, a say, a search) and goes through. A target held outside the command ($BOARD, a script
 *  file) isn't seen: the board server refuses a keyless model anyway. */
const MENTIONS = /^\s*(git|gh|ringmaster|grep|rg)\b/;
const LIVE_TARGET = /\bwss?:\/\/|\b(localhost|127\.0\.0\.1)\b|\b[a-z0-9-]+(\.[a-z0-9-]+)*:\d{2,5}\b/i;
/** A command line's segments: split on ; & | and newlines outside single and double quotes. */
function segments(command) {
  const out = [];
  let cur = "", q = "";
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (q) { if (c === q) q = ""; else if (c === "\\" && q === '"') { cur += c + (command[++i] ?? ""); continue; } cur += c; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === "\\") { cur += c + (command[++i] ?? ""); continue; }
    if (c === ";" || c === "&" || c === "|" || c === "\n") { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out.filter(x => x.trim());
}
export function takesBoardKey(command) {
  if (segments(command).every(x => MENTIONS.test(x)) || !LIVE_TARGET.test(command)) return false;
  return (/x-board-key/i.test(command) && /\b(curl|wget|fetch|https?|request|xh|httpie)\b/.test(command))
    || (/api\/(\.\/)*live\b/.test(command) && /\bwss?:|\bWebSocket\b|\bwebsocat\b|\bwscat\b|\bwebsockets?\b|\bupgrade\b|sec-websocket/i.test(command));
}
export const PICK_BY_POST = `Don't post a task with a model to the board's /api/action: that is the designer's New task, and a card's model (Fable above all) is the designer's pick on the board (D-T562fable). ringmaster next add "<text>" [--model opus|sonnet|haiku] queues a card; ask the designer on the board for Fable.`;
export const BOARD_KEY = `Don't open the board's live socket or send its page key (x-board-key) from a shell: the key is the board page's proof that New task's model is the designer's pick (T566, D-T562fable). ringmaster next add "<text>" [--model opus|sonnet|haiku] queues a card; ask the designer on the board for Fable.`;
export const CARDS_BY_HAND = `Don't write next.json or taken.json by hand (a card's model is the designer's pick on the board, D-T562fable): ringmaster next add|take|hold|unhold|category|close|unqueue changes the queue and the taken cards. Reading them is fine.`;

/** The PM's refusals for a hand write of the board file and of the release plan: a shell write's, and a file tool's
 *  with REPAIR added (T345). */
export const BOARD_BY_HAND = `Don't write team-status.json by hand (a hand edit put objects in done and broke release tagged): ringmaster done --fix|--feature|--breaking "<line>" adds a done line of that kind, ringmaster status '{"<name>":"<now>"}' sets a now (--park <name> "<why>" parks a member). Reading it is fine.`;
export const RELEASES_BY_HAND = `Don't write releases.json by hand: ringmaster release plan <v> <items…> [--notes "…"] puts work in a version, a ready one too (its Cut item in Your work is replaced), and ringmaster release ready|tagged <v> moves one on. Reading it is fine.`;
export const REPAIR = "A repair no command does goes to the designer as a run item with the exact command.";
const FILE_TOOLS = ["Edit", "Write", "MultiEdit"];
/** Which of the two files a file tool call (Edit, Write, MultiEdit) writes (T345): "board" for the board file, by its
 *  basename as writesBoard reads it; "releases" for releases.json in the data folder; "cards" for next.json or
 *  taken.json there (T562); "" for anything else. */
export function editsBoardFile(tool, file, cwd = PROJECT, board = BOARD, data = DATA) {
  if (!FILE_TOOLS.includes(tool) || !file) return "";
  const f = path.resolve(cwd || PROJECT || "/", file);
  if (path.basename(f) === path.basename(board || "team-status.json")) return "board";
  if (path.basename(f) === "releases.json" && data && real(path.dirname(f)) === real(data)) return "releases";
  if ((path.basename(f) === "next.json" || path.basename(f) === "taken.json") && data && real(path.dirname(f)) === real(data)) return "cards";
  return "";
}

/** The bodies of a line's outermost `$(…)` and backquotes (not arithmetic `$((…))`), each a command line of its own.
 *  Single-quoted text is skipped; inside double quotes an apostrophe is only a character (T245: `echo "it's"; out=$(ask … | tail)`
 *  had hidden the substitution behind a quote that never opened), while a `$(…)` there still runs. */
function substitutions(s) {
  const out = [];
  let dq = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === '"') { dq = !dq; continue; }
    if (s[i] === "'" && !dq) { const e = s.indexOf("'", i + 1); i = e < 0 ? s.length : e; continue; }
    if (s.startsWith("$((", i)) { i = closing(s, i + 1) - 1; continue; }
    if (s.startsWith("$(", i)) { const k = closing(s, i + 1); out.push(s.slice(i + 2, k - 1)); i = k - 1; continue; }
    if (s[i] === "`") { let k = s.indexOf("`", i + 1); if (k < 0) k = s.length; out.push(s.slice(i + 1, k)); i = k; }
  }
  return out;
}

/** A pipeline stage that runs the look gate or ask: `ringmaster looks add`, `ringmaster ask`, or their core scripts. */
const GATE = /(^|\s)(\S*ringmaster\s+(looks\s+add|ask)|node\s+\S*(looks\.mjs\s+add|ask\.mjs))(\s|$)/;
/** What the PM's command pipes `looks add` or `ask` into: "tail" or "head" (a later stage of the same pipeline), or "".
 *  T239 (PM review v0.16.0, finding 9): a `$(…)` in the line is one word, so `ask "$(cat d.json)" | tail` stays one
 *  pipeline, and each `$(…)` or backquote is then checked as a command of its own (`out=$(ringmaster ask '…' | tail)`);
 *  a stage asking for `--help` (or `-h`) adds nothing, so its help may go into head. */
export function gatePipedToTail(command) {
  const line = String(command);
  for (const body of substitutions(line)) { const into = gatePipedToTail(body); if (into) return into; }
  for (const list of commandText(line, false).split(/&&|\|\||;|\n/)) {
    const stages = list.split("|");
    const at = stages.findIndex(s => GATE.test(s) && !/(^|\s)(--help|-h)(\s|$)/.test(s));
    if (at < 0) continue;
    const into = stages.slice(at + 1).map(s => s.replace(/^&/, "").trim().split(/\s+/)[0]?.split("/").pop()).find(w => w === "tail" || w === "head");
    if (into) return into;
  }
  return "";
}

/** A command that answers the designer or merges: `ringmaster ask`, `withdraw` or `merge` (or their core scripts). */
const ONE_PER_CALL = /(^|\s)(\S*ringmaster\s+(ask|withdraw|merge)|node\s+\S*\b(ask|withdraw|merge)\.mjs)(\s|$)/;
/**
 * T245 (PM review v0.17.0, finding 7): the `ask`, `withdraw` or `merge` a PM line chains with another command (`&&`, `;`,
 * `||`, a new line), or "". A refusal inside a chain was missed ("harness card" in D-T183run), and auto mode denied a
 * chained withdraw + merge as destructive. Read from the commands the line runs, with each `$(…)` one word (commandText),
 * so `ringmaster ask "$(cat d.json)"` is one command; a pipe is gatePipedToTail's.
 */
export function chainedGate(command) {
  const parts = commandText(String(command ?? ""), false).split(/&&|\|\||;|\n/).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return "";
  const gate = parts.find(p => ONE_PER_CALL.test(p) && !HELP.test(p));
  return gate ? gate.match(ONE_PER_CALL)[3] ?? gate.match(ONE_PER_CALL)[4] : "";
}
const HELP = /(^|\s)(--help|-h)(\s|$)/;

/**
 * T364: a line's top-level commands, read from its raw text, as { start, end, stages: [[start, end], …], bg (ended by a
 * lone `&`), sep (what ended it: "&&", "||", ";", "\n", "&", or "" for the last) }. Split at `&&`, `||`, `;`, a lone `&` and new lines outside quotes, `$(…)`, backquotes and `( … )`; a
 * heredoc's body stays with its command; the stages split at `|` and `|&`. Positions index `s`, so a command can be cut
 * out of the line as typed.
 */
export function lineCommands(s) {
  const parts = [], docs = [];
  let a = 0, sa = 0, stages = [];
  const endPart = (i, n, bg = false) => { stages.push([sa, i]); parts.push({ start: a, end: i, stages, bg, sep: s.slice(i, i + n) }); a = sa = i + n; stages = []; };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (c === "'") { const e = s.indexOf("'", i + 1); i = e < 0 ? s.length : e; continue; }
    if (c === '"') {
      let k = i + 1;
      while (k < s.length && s[k] !== '"') {
        if (s[k] === "\\") k += 2;
        else if (s.startsWith("$(", k)) k = closing(s, k + 1);
        else if (s[k] === "`") { const e = s.indexOf("`", k + 1); k = e < 0 ? s.length : e + 1; }
        else k++;
      }
      i = k;
      continue;
    }
    if (s.startsWith("$(", i)) { i = closing(s, i + 1) - 1; continue; }
    if (c === "(") { i = closing(s, i) - 1; continue; }
    if (c === "`") { const e = s.indexOf("`", i + 1); i = e < 0 ? s.length : e; continue; }
    if (c === "#" && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) { while (i + 1 < s.length && s[i + 1] !== "\n") i++; continue; }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<") {
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z_][\w.-]*))/.exec(s.slice(i));
      if (m) { docs.push({ strip: !!m[1], tag: m[2] ?? m[3] ?? m[4] }); i += m[0].length - 1; }
      continue;
    }
    if (c === "\n" && docs.length) {
      // the bodies follow this line: the command ends after the last one's closing tag
      let k = i + 1;
      for (const d of docs) {
        while (k < s.length) {
          let e = s.indexOf("\n", k);
          if (e < 0) e = s.length;
          const line = s.slice(k, e);
          k = e + 1;
          if ((d.strip ? line.replace(/^\t+/, "") : line) === d.tag) break;
        }
      }
      docs.length = 0;
      const end = Math.min(k - 1, s.length);
      endPart(end, 1);
      i = end;
      continue;
    }
    if (s.startsWith("&&", i) || s.startsWith("||", i)) { endPart(i, 2); i++; continue; }
    if (c === ";" || c === "\n") { endPart(i, 1); continue; }
    if (c === "|") { const n = s[i + 1] === "&" ? 2 : 1; stages.push([sa, i]); sa = i + n; i += n - 1; continue; }
    if (c === "&" && !/[<>]/.test(s[i - 1] ?? "") && s[i + 1] !== ">") { endPart(i, 1, true); continue; }
  }
  endPart(s.length, 0);
  return parts.filter(p => commandText(s.slice(p.start, p.end), false).trim());
}

/** What a pipeline stage pipes into may only read and trim the output (T364): these, as a stage's first word. */
const TRIMS = new Set(["tail", "head", "grep", "cat"]);
/** The gate a command runs, as its ringmaster word ("ask", "merge", "looks add"), or "". */
const gateWord = (t) => { const m = t.match(ONE_PER_CALL); if (m) return m[3] ?? m[4]; const g = t.match(GATE); return g ? (/looks/.test(g[0]) ? "looks add" : "ask") : ""; };

/**
 * T364 (T356's count over four days: `ask` chained 32 times, `ask`/`looks add` piped into tail or head 16, `merge` chained
 * 9, withdraw chained 2): the PM's line as it can run, in place of a refusal over its form. Returns {} when there is nothing
 * to fix, { command, note } to run instead (Claude Code's PreToolUse `updatedInput`: the call goes on with the new command,
 * and auto mode still judges it), or { deny } when it can't run as sent.
 * - `ask`, `looks add`, `withdraw` or `merge` piped into tail or head (and grep or cat): the pipe is cut, so the command's
 *   own exit, and a refusal, is the call's. One inside a `$(…)` or backquote is still refused (gatePipedToTail): its output
 *   is the point there.
 * - A chain whose one gate is its last command runs, the gate's exit and output being the call's (T364 review 1):
 *   before `ask`, any command, each joined by && (a heredoc's closing new line counts); before `merge`
 *   or `withdraw`, only setup (a cd, a plain variable, a heredoc written to a file), each joined by &&.
 * - Still refused, with the calls to send instead (each joined by &&, each passing as sent): a chain that breaks those
 *   rules, a gate with a command after it (`… && ringmaster next hold …`: that command's output follows a refusal and `;`
 *   or `||` hides it), or two gates in one line (each refusal must be seen before the next runs; auto mode denies a
 *   chained withdraw and merge as destructive). A gate in a line with a { …; } group or an if/for/while/case body, in
 *   the background, or inside a script or subshell chain is refused plainly.
 */
export function fixInPlace(command) {
  const s = String(command ?? "");
  if (!/ringmaster|\.mjs/.test(s)) return {};
  let line = s;
  const cut = [];
  for (const p of lineCommands(s).reverse()) {
    const words = p.stages.map(([a, b]) => commandText(s.slice(a, b), false).trim());
    const g = words.findIndex(w => (GATE.test(w) || ONE_PER_CALL.test(w)) && !HELP.test(w));
    if (g < 0 || g === words.length - 1) continue;
    const into = words.slice(g + 1).map(w => w.replace(/^&/, "").trim().split(/\s+/)[0]?.split("/").pop() ?? "");
    if (!into.every(w => TRIMS.has(w)) || !into.some(w => w === "tail" || w === "head")) continue;
    const [from, to] = [p.stages[g][1], p.stages.at(-1)[1]];
    cut.unshift(s.slice(from, to).trim());
    line = line.slice(0, from).trimEnd() + line.slice(to);
  }
  const piped = gatePipedToTail(line);
  // what is left can't be cut off: a pipe inside a `$(…)` or backquote, or through a stage that does more than trim (tee)
  if (piped) return { deny: `Don't pipe ringmaster looks add or ringmaster ask into ${piped}: the pipeline's exit code is ${piped}'s, so a refusal (exit 1, its reason on stderr) reads as success. L-T201b, L-T203 and L-T208 were refused unseen that way. The guard cuts a plain pipe into ${piped} off itself, but not this one (inside a $(…) or backquote, or through another command). Run it bare, in a call of its own: its output is short.` };

  const parts = lineCommands(line);
  const texts = parts.map(p => line.slice(p.start, p.end));
  // a gate a part runs inside a script (`bash -c "ringmaster ask …; ls"`) can't be cut out of the line: refused as before
  const inner = texts.map(chainedGate).find(Boolean);
  if (inner) return { deny: `Run ringmaster ${inner} on its own, one per call, not chained with another command inside a script (bash -c, eval): a refusal inside a chain goes unseen ("harness card" in D-T183run). Send it as a call of its own.` };
  const gates = texts.map((t, i) => { const c = commandText(t, false); const m = !HELP.test(c) && c.match(ONE_PER_CALL); return m ? [m[3] ?? m[4], i] : null; }).filter(Boolean);
  // a gate inside a `{ …; }` group or an if/for/while body: the split above can't name calls that run, so refuse it plainly
  const compound = gates.length && texts.find(t => /^\s*(\{|\}|if|then|else|elif|fi|for|while|until|do|done|case|esac)(\s|$)/.test(t));
  if (compound) return { deny: `Run ringmaster ${gates[0][0]} in a call without a { …; } group or an if, for, while or case body: a refusal in one goes unseen ("harness card" in D-T183run). Send it as a plain call of its own (a cd and variables before it, joined by &&, are fine).` };
  const bg = gates.find(([, i]) => parts[i].bg);
  if (bg) return { deny: `Run ringmaster ${bg[0]} in the foreground, without the &: in the background its refusal (exit 1, on stderr) is never seen.` };
  const fixed = () => line === s ? {} : { command: line.trim(), note: `The tool guard ran this without ${cut.map(c => `"${c}"`).join(" and ")} (T364): a pipe after ringmaster ${gateWord(commandText(line, false)) || "ask"} makes the pipeline's exit the last stage's, so a refusal would read as success. Its output is short; run it bare next time.` };
  // setup: a `cd`, a plain assignment (`S=/tmp/x`, no `$(…)`), or (heredoc) a cat that writes a heredoc to a file
  const setup = (i) => { const c = commandText(texts[i], false).trim(); return /^cd(\s+\S+)?$/.test(c) || (/^(export\s+)?[A-Za-z_]\w*=\S*$/.test(c) && !/\$\(|`/.test(texts[i])); };
  const heredoc = (i) => /^\s*cat\s+(>\s*\S+\s+<<-?\s*\S+|<<-?\s*\S+\s+>\s*\S+)\s*\n/.test(texts[i]);
  if (!gates.length) return fixed();
  const prep = (i) => setup(i) || heredoc(i);
  // a heredoc's closing line can only end in a new line, and that counts as &&
  const joined = (i) => parts[i].sep === "&&" || (heredoc(i) && parts[i].sep === "\n");
  const join = (ix) => ix.map((i, k) => texts[i].trim() + (k === ix.length - 1 ? "" : heredoc(i) ? "\n" : " && ")).join("");
  const wordAt = new Map(gates.map(([w, i]) => [i, w]));
  // the calls to send instead, each joined by && so each passes as sent: every call ends at a gate, and what follows the
  // last gate is a call of its own. A later call starts with the line's earlier `cd`s and plain assignments (`S=/tmp/x`): a
  // shell variable doesn't outlive its call. Before a merge or withdraw, what isn't setup goes first, in a call of its own.
  const calls = [];
  let from = 0;
  const call = (to) => {
    const carried = [...Array(from).keys()].filter(setup), seg = [...Array(to + 1 - from).keys()].map(k => from + k);
    const pre = seg.slice(0, -1);
    if (["merge", "withdraw"].includes(wordAt.get(to)) && pre.some(i => !prep(i))) calls.push(join([...carried, ...pre]), join([...carried, ...pre.filter(prep), to]));
    else calls.push(join([...carried, ...seg]));
    from = to + 1;
  };
  for (const [, i] of gates) call(i);
  if (from < parts.length) call(parts.length - 1);
  const list = calls.length === 1 ? `this call instead:\n\n${calls[0]}` : `these ${calls.length} calls instead, in order, each once the one before it worked:\n\n${calls.map((c, k) => `Call ${k + 1}:\n${c}`).join("\n\n")}`;
  if (gates.length === 1 && gates[0][1] === parts.length - 1) {
    const [word, at] = gates[0];
    const before = [...Array(at).keys()];
    // ask: anything may come before it, each joined by &&, so the ask is posted only once it worked: a `git push; ringmaster
    // ask` was posted after a failed push, and a failed `cd /x;` posts it on the wrong project's board (T364 reviews 1, 2).
    // ask only posts an item for the designer, which can be withdrawn, and its output and exit are the call's, so its own
    // refusal is seen. merge and withdraw change what can't be taken back: before them only setup, each joined by &&, so
    // a failed cd never merges from the wrong tree and nothing that changes state runs ahead of them unseen.
    if (word === "ask") {
      if (before.every(joined)) return fixed();
      return { deny: `Join each command before ringmaster ask to the next with && (T364): with ; or a new line the ask is posted even when the command before it failed (a failed cd posts it on the wrong project's board). Send ${list}` };
    }
    if (before.every(i => prep(i) && joined(i))) return fixed();
    return { deny: `Before ringmaster ${word}, only a cd, variables or a heredoc written to a file, each joined by && (T364): with ; a failed cd still runs it, and a command that changes something must be seen working first. Send ${list}` };
  }
  const names = [...new Set(gates.map(([w]) => `ringmaster ${w}`))].join(" and ");
  const why = gates.length > 1 ? "two in one call: each refusal must be seen before the next runs, and auto mode denies a chained withdraw and merge as destructive"
    : "a command after it hides its refusal (D-T183run): with ; or || it runs anyway, and its output comes last";
  return { deny: `${names} must be the last command of its call, one per call (${why}). Send ${list}` };
}

/** The git options before a subcommand that take the next word. */
const GIT_VALUE_OPTS = ["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"];
const PUSH_VALUE_FLAGS = ["-o", "--push-option", "--repo", "--receive-pack", "--exec"];
// git's own commands (an alias can't shadow one), so a line's `git <word>` needs an alias lookup only for another word
const GIT_COMMANDS = new Set(("add am annotate apply archive bisect blame branch bundle cat-file check-ignore checkout cherry cherry-pick clean clone " +
  "commit commit-tree config count-objects describe diff diff-files diff-index diff-tree difftool fetch for-each-ref format-patch fsck gc grep " +
  "hash-object help init log ls-files ls-remote ls-tree maintenance merge merge-base merge-file mergetool mv name-rev notes pull push range-diff " +
  "read-tree rebase reflog remote repack replace reset restore rev-list rev-parse revert rm shortlog show show-ref sparse-checkout stash status " +
  "submodule switch symbolic-ref tag update-index update-ref var verify-commit version whatchanged worktree write-tree").split(" "));
const words = (part) => (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(w => w.replace(/^(["'])(.*)\1$/, "$2"));
const gitAt = (dir, ...a) => { try { return execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
/** A repository's shared git folder (worktrees of one repo share it), or "" outside one. */
const commonDir = (dir) => { const d = gitAt(dir, "rev-parse", "--path-format=absolute", "--git-common-dir"); return d ? real(d) : ""; };

/** A remote given as a folder (`../levain-ds`, `/x`, `~/x`, `file:///x`) rather than a name or a network URL. */
const remotePath = (r) => /^(\.{1,2}|~)(\/|$)|^\//.test(r) ? r : r.startsWith("file://") ? r.slice(7) : "";
/** A network URL (`https://host/a/b`, `ssh://git@host/a/b`, scp-style `git@host:a/b`) as host/path, or "". */
const urlKey = (r) => {
  const m = r.match(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i) ?? r.match(/^(?:[^@/\s]+@)?([^/:\s]+):(?!\/\/)(.+)$/);
  return m && !r.startsWith("file://") ? `${m[1].toLowerCase()}/${m[2].replace(/^\/+|\/+$/g, "").replace(/\.git$/, "")}` : "";
};
/** `$HOME` and `${HOME}` and a leading `~` in a cd's folder; a folder still holding `$` or a backtick is unknown (""). */
const expandHome = (d) => { const h = process.env.HOME ?? "~"; const e = d.replace(/\$\{HOME\}|\$HOME\b/g, h).replace(/^~(?=\/|$)/, h); return /[$`]/.test(e) ? "" : e; };

/**
 * T245 (added after the v0.17.0 review: T201's Cobalt Warm went straight onto levain's main, past pm-levain's review): the
 * repository other than `project`'s that a line's `git push` puts a ref onto `main` or `master` in (its folder or URL), or "".
 * The repository is the push's remote when that is a folder or URL (given in the line, or a named remote's URL), else the
 * call's cwd after any `cd <dir>` earlier in the line (a `( … )` subshell's cd ends with it) and the push's own `git -C <dir>`.
 * A URL, or a bare repository's folder, is another repository's unless it is one of the project's own remotes; a folder
 * with a work tree that isn't the project's is always another's. A push onto main is a refspec whose
 * destination is main or master (`X:main`, `+X:refs/heads/main`, a bare `main`), or no refspec while that repository has
 * main checked out. The config's `publicRepo` (T257, the project's public copy) counts as one of the project's own remotes.
 * `--all` and `--mirror` count too. A line with no "push" in it costs nothing (no git call).
 */
/** Each `git push` in a line, in order: { at (the folder it runs in), args (its words after the flags' values), all
 *  (`--all` or `--mirror`), mirror, tags, followTags (`--follow-tags`; `--no-follow-tags` false), repoFlag (`--repo`),
 *  noVerify }. The folder follows any `cd <dir>` earlier in the line (a `( … )` subshell's cd ends with it) and the
 *  push's own `git -C <dir>`. A git alias that pushes (`git p`, alias.p = push) is { at, alias, unresolved: why }: what it
 *  sends isn't worked out here. A line with no "git" in it costs nothing (no git call); an alias is looked up only for
 *  a word that isn't one of git's own commands. */
export function pushCalls(command, cwd = "", project = PROJECT) {
  const line = String(command ?? "");
  const calls = [];
  if (!/\bgit\b/.test(line)) return calls;
  let dir = cwd || project;
  const outer = [];
  for (const raw of line.split(/&&|\|\||;|\n|\|/)) {
    let part = raw.trim();
    while (part.startsWith("(")) { outer.push(dir); part = part.slice(1).trim(); }
    const closes = (part.match(/\)\s*$/) ? part.match(/\)+\s*$/)[0].trim().length : 0);
    part = part.replace(/\)+\s*$/, "").trim();
    (() => {
      const w = words(part);
      if (w[0] === "cd" && w[1]) { const d = expandHome(w[1]); if (d) dir = path.resolve(dir, d); return; }
      const g = w.findIndex(x => x === "git" || x.endsWith("/git"));
      if (g < 0) return;
      let at = dir, i = g + 1;
      // config given on the line (-c, --config-env, GIT_CONFIG_* in the environment) can make an alias, or change what a
      // push sends: a push or an unknown word with any is refused
      // anywhere in the line (an earlier `export GIT_CONFIG_COUNT=…;` too); GIT_DIR/GIT_WORK_TREE, --git-dir and
      // --work-tree point git at another repository than the one the guard checks
      let conf = (/\b(?:GIT_CONFIG\w*|GIT_DIR|GIT_WORK_TREE)=/.exec(line) ?? [""])[0];
      while (i < w.length && w[i].startsWith("-")) {
        if (w[i] === "-C") at = path.resolve(at, expandHome(w[i + 1] ?? "") || ".");
        if (/^--(?:git-dir|work-tree)(?:=|$)/.test(w[i])) conf ||= w[i];
        if (w[i] === "-c" || w[i] === "--config-env") conf ||= `${w[i]} ${w[i + 1] ?? ""}`;
        if (w[i].startsWith("--config-env=") || /^-c./.test(w[i])) conf ||= w[i];
        i += GIT_VALUE_OPTS.includes(w[i]) ? 2 : 1;
      }
      if (conf && w[i] && (w[i] === "push" || !GIT_COMMANDS.has(w[i]))) {
        calls.push({ at, unresolved: `"${conf}" on the line sets git config or points git at another repository, which can change what "git ${w[i]}" pushes, and the guard can't work that out: run it without (git push <remote> <branch>, from the repository's folder)` });
        return;
      }
      if (w[i] !== "push") {
        if (!w[i] || GIT_COMMANDS.has(w[i])) return;
        const alias = gitAt(at, "config", "--get", `alias.${w[i]}`);
        if (/\bpush\b/.test(alias)) calls.push({ at, alias: w[i], unresolved: `"git ${w[i]}" is a git alias that pushes (${alias.slice(0, 80)}), and the guard can't tell what it sends: run git push itself` });
        return;
      }
      const c = { at, args: [], all: false, mirror: false, tags: false, followTags: undefined, repoFlag: "", noVerify: false };
      for (i++; i < w.length; i++) {
        if (w[i] === "--all" || w[i] === "--branches" || w[i] === "--mirror") { c.all = true; c.mirror ||= w[i] === "--mirror"; continue; }
        if (w[i] === "--tags") { c.tags = true; continue; }
        if (w[i] === "--follow-tags" || w[i] === "--no-follow-tags") { c.followTags = w[i] === "--follow-tags"; continue; }
        if (w[i] === "--no-verify") { c.noVerify = true; continue; }
        if (w[i].startsWith("--repo=")) { c.repoFlag = w[i].slice(7); continue; }
        if (w[i].startsWith("-")) { if (w[i] === "--repo") c.repoFlag = w[i + 1] ?? ""; if (PUSH_VALUE_FLAGS.includes(w[i])) i++; continue; }
        c.args.push(w[i]);
      }
      calls.push(c);
    })();
    for (let c = 0; c < closes && outer.length; c++) dir = outer.pop();
  }
  return calls;
}

export function pushesOtherMain(command, cwd = "", project = PROJECT, publicRepo = CONFIG.publicRepo) {
  const calls = pushCalls(command, cwd, project).filter(c => !c.unresolved);
  if (!calls.length) return "";
  const own = commonDir(project);
  // the project's own remotes, each as host/path or a real folder: a push to one of them is the project's own business
  let ownRemotes;
  const remoteKey = (r, base) => urlKey(r) || (remotePath(r) ? real(path.resolve(base, expandHome(remotePath(r)) || ".")) : "");
  const ownRemote = (key) => (ownRemotes ??= new Set([...gitAt(project, "remote", "-v").split("\n").map(l => l.split(/\s+/)[1] ?? ""), publicRepo ?? ""].map(r => remoteKey(r, project)).filter(Boolean))).has(key);
  for (const { at, args, all, repoFlag } of calls) {
    const found = (() => {
      const refspecs = repoFlag ? args : args.slice(1);
      // a destination of HEAD or @ (`git push origin HEAD`) is the branch checked out where the push runs, as with no refspec
      let head;
      const checkedOut = () => (head ??= gitAt(at, "symbolic-ref", "--short", "HEAD"));
      const dest = (r) => { const d = r.replace(/^\+/, "").split(":").at(-1); return d === "HEAD" || d === "@" ? checkedOut() : d; };
      const onMain = all || (refspecs.length
        ? refspecs.some(r => /^(refs\/heads\/)?(main|master)$/.test(dest(r)))
        : /^(main|master)$/.test(checkedOut()));
      if (!onMain) return "";
      const remote = repoFlag || args[0];
      const target = remote && !remotePath(remote) && !urlKey(remote) ? gitAt(at, "remote", "get-url", remote) : remote;
      if (target && remotePath(target)) {
        const there = remoteKey(target, at), theirs = commonDir(there);
        // a folder with a work tree is another project's checkout; a bare one is the project's own when it is one of its remotes
        if (!theirs || theirs === own) return "";
        return gitAt(there, "rev-parse", "--is-bare-repository") === "true" && ownRemote(there) ? "" : there;
      }
      if (target && urlKey(target)) return ownRemote(urlKey(target)) ? "" : target;
      const theirs = commonDir(at);
      return theirs && theirs !== own ? at : "";
    })();
    if (found) return found;
  }
  return "";
}

/** The private-data check's time on one line's pushes (T306): below the hook's own limits (Claude's 60s, an agy
 *  member's 30s), so a slow check is refused here, saying why, rather than cut off by the hook's limit (which lets the
 *  push through). */
export const PUSH_CHECK_MS = 20_000;
const PRE_PUSH = path.join(path.dirname(new URL(import.meta.url).pathname), "pre-push.mjs");

/**
 * T306: the private data a line's `git push`es would send (core/pre-push.mjs, the check git's pre-push hook runs, so a
 * session hears it before git runs, `--no-verify` or not): the refs each push names, worked out here from the line and
 * the local refs (the remote's tracking refs stand for what it has). [{ at, hits }] for each push with hits, and
 * [{ at, refuse }] for each the guard can't check: a git alias that pushes, a wildcard refspec, --follow-tags, a check
 * that fails or runs past `budget` ms. A push to a URL that isn't a named remote is left to the hook, which git tells.
 */
export async function pushPrivateHits(command, cwd = "", project = PROJECT, budget = PUSH_CHECK_MS) {
  const calls = pushCalls(command, cwd, project);
  if (!calls.length) return [];
  const pp = await import("./pre-push.mjs");
  const out = [];
  const start = Date.now();
  for (const c of calls) {
    if (c.unresolved) { out.push({ at: c.at, refuse: c.unresolved }); continue; }
    let r;
    try { r = pp.refsOfPush(c.at, c.repoFlag || c.args[0] || "", c.repoFlag ? c.args : c.args.slice(1), c); }
    catch (e) { out.push({ at: c.at, refuse: `the guard couldn't work out what it sends (${String(e.message).split("\n")[0]})` }); continue; }
    if (r.unresolved) { out.push({ at: c.at, refuse: r.unresolved }); continue; }
    if (r.unknown) continue;
    // in a child, so the check has a time limit of its own
    const left = budget - (Date.now() - start);
    const run = left > 0 ? spawnSync(process.execPath, [PRE_PUSH, "guard", c.at], { input: JSON.stringify({ remote: r.remote, refs: r.refs }), encoding: "utf8", timeout: left, maxBuffer: 256 << 20 }) : { error: { code: "ETIMEDOUT" } };
    if (run.error?.code === "ETIMEDOUT" || (run.signal && run.status === null)) {
      out.push({ at: c.at, refuse: `the private-data check didn't finish within ${Math.round(budget / 1000)}s (a long run of unpushed commits), so the guard can't let it through: push fewer commits at a time, or ask the designer to push from a terminal, where git's pre-push hook checks it with no time limit` });
      continue;
    }
    let hits;
    try { if (run.error || run.status !== 0) throw new Error(String(run.error?.message ?? run.stderr ?? "").trim().split("\n").at(-1) || `exit ${run.status}`); hits = JSON.parse(run.stdout); }
    catch (e) { out.push({ at: c.at, refuse: `the private-data check couldn't run (${String(e.message).split("\n")[0]})` }); continue; }
    if (hits.length) out.push({ at: c.at, hits });
  }
  return out;
}

/* ---------------- the asker (T339): the board's read-only question session ---------------- */

/** The tools the asker may call (its --tools; anything else is refused should one reach it). No Bash (T339 review 2): a
 *  shell parser kept leaking, so what it needed git for comes in its prompt (asker.mjs gitContext). */
const ASKER_TOOLS = new Set(["Read", "Grep", "Glob"]);
/** Secrets a project folder can hold (a `.env`, a key): refused even under the two folders. The settings' Read() deny
 *  lines are the second wall. */
const ASKER_SECRETS = /(^|\/)(\.env(\.[^/]*)?|\.envrc|\.dev\.vars(\.[^/]*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|\.?credentials(\.json)?|service-account[^/]*\.json|id_(rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*\.(pem|key|p12|pfx|keystore|jks))$/i;
/** A Grep glob the asker may give (T339 review 3): rg's -g overrides its ignore rules, so a glob could reach a gitignored
 *  `.env` or `credentials.json`. Only source and prose by extension (`*.md`, `**\/*.ts`, `core/**\/*.{ts,mjs}`); for JSON,
 *  YAML and the like, Grep's `type` (rg --type) filters without overriding the ignores. */
const ASKER_GLOB = /^([\w-]+\/)*(\*\*\/)?\*\.(\{(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|css|scss|html|svg|vue|svelte)(,(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|css|scss|html|svg|vue|svelte))*\}|md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|css|scss|html|svg|vue|svelte)$/;
export const ASKER_DENY = (what) => `You are the board's asker: you answer the designer's question by reading the project and its data folder, and nothing else (${what}). Answer from what you can read; if the PM alone knows something, reply with one line: Ask the PM: <question>.`;
/** A path as it lands on disk: resolved against `cwd`, its longest existing part through fs.realpathSync (symlinks
 *  followed, `..` gone), the rest appended. */
export function realPath(p, cwd = process.cwd()) {
  let at = path.resolve(cwd, p);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(at), ...rest); } catch {}
    const up = path.dirname(at);
    if (up === at) return path.join(at, ...rest);
    rest.unshift(path.basename(at));
    at = up;
  }
}
/** The folders the asker may read: RINGMASTER_ASKER_ROOTS (asker.mjs askerEnv: the project, its data folder and the
 *  previews folder, T399),
 *  real paths. None set, none allowed. */
export const askerRoots = (env = process.env) => String(env.RINGMASTER_ASKER_ROOTS ?? "").split("\n").filter(Boolean).map(r => realPath(r));
/** The paths a Read, Grep or Glob call reaches: its file_path or path, and a Glob pattern's folder part (up to its first
 *  wildcard). A Grep or Glob with no path would search the asker's own folder: it names one instead. */
function askerPaths(tool, input) {
  if (tool === "Read") return [input.file_path];
  const pat = String((tool === "Glob" ? input.pattern : input.glob) ?? "");
  const wild = pat.search(/[*?[{]/);
  // an absolute Glob pattern names its folder itself; else the call's path does
  const out = tool === "Glob" && pat.startsWith("/") ? [pat.slice(0, wild < 0 ? pat.length : wild) || "/", ...(input.path ? [input.path] : [])] : [input.path];
  return out;
}
/** Why the asker's tool call is refused (T339, RINGMASTER_ASKER=1), or null: Read, Grep and Glob only, only under the
 *  project and its data folder (after symlinks), never a secret there. */
export function askerDenies(tool, input = {}, { env = process.env, cwd = process.cwd() } = {}) {
  if (!ASKER_TOOLS.has(tool)) return ASKER_DENY(tool);
  // `..` anywhere in a pattern or glob (`{..,.}/.ssh/*` too) climbs out
  for (const [name, v] of [["pattern", tool === "Glob" ? input.pattern : ""], ["glob", input.glob]])
    if (String(v ?? "").includes("..")) return ASKER_DENY(`a ${name} with .. in it`);
  if (tool === "Grep" && input.glob !== undefined && input.glob !== null && input.glob !== "" && !ASKER_GLOB.test(String(input.glob)))
    return ASKER_DENY(`the glob ${input.glob}: give a source or prose extension (*.md, **/*.ts), or Grep's type for json and the like`);
  const roots = askerRoots(env);
  for (const p of askerPaths(tool, input)) {
    if (p === undefined || p === null || p === "") return ASKER_DENY(`${tool} needs a path under the project or its data folder`);
    const real = realPath(String(p).replace(/^~(?=\/|$)/, os.homedir()), cwd);
    if (!roots.some(r => real === r || real.startsWith(r + path.sep))) return ASKER_DENY(`${p} is outside the project, its data folder and the studies' folder`);
    if (ASKER_SECRETS.test(real)) return ASKER_DENY(`${p}: a secret, never read`);
  }
  return null;
}


/** Whose session a member's tool call is (T376, the refused event's `who`): the asker; an agy member or a slot by name;
 *  else the team folder its cwd is in (<team>/<name>/…); else its folder's name. */
export function whoseSession(cwd = "", env = process.env, team = TEAM) {
  if (env.RINGMASTER_ASKER === "1") return "asker";
  if (env.RINGMASTER_AGY_NAME) return env.RINGMASTER_AGY_NAME;
  if (env.RINGMASTER_SLOT) return env.RINGMASTER_SLOT;
  const c = path.resolve(cwd || process.cwd());
  if (team && c.startsWith(path.resolve(team) + "/")) return c.slice(path.resolve(team).length + 1).split("/")[0];
  return path.basename(c) || null;
}

async function main() {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, "utf8") || "{}"); } catch {}
  const isPm = process.env.RINGMASTER_PM === "1";
  // each refusal names its rule (T376, REFUSAL_RULES): one refused event on the metrics log, after the refusal is out
  const deny = (rule, reason) => {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
    refused(DATA, isPm ? "pm" : "member", isPm ? "pm" : whoseSession(input.cwd), rule);
  };

  if (input.hook_event_name === "SubagentStop") {
    if (isPm) log({ event: "end", type: input.agent_type ?? "" });
    // a reviewer's hand-back goes to its card's -review.md by itself (T588); a failure is one log line
    if (isPm && DATA) saveReview(input, TASKS, why => log({ event: "review-save-failed", why }));
    return;
  }
  const t = input.tool_input ?? {};
  // the asker (T339): reads only, before every other check
  if (process.env.RINGMASTER_ASKER === "1" && input.hook_event_name !== "SubagentStop") {
    const why = askerDenies(String(input.tool_name ?? ""), t, { cwd: input.cwd || process.cwd() });
    if (why) return deny("asker-tools", why);
  }
  if (input.tool_name === "Agent" && isPm) {
    const type = t.subagent_type || "general-purpose";
    if (t.run_in_background && turnPrompt(input.transcript_path).includes(ASK_FRAME))
      return deny("ask-background", ASK_FOREGROUND);
    if (!READ_ONLY.includes(type)) return deny("agent-not-read-only", `The PM starts only read-only sub-agents (${READ_ONLY.join(", ")}). Build, study and review work that edits files goes to a visible team session: ringmaster team <name> <branch> <brief>.`);
    const now = running();
    if (now.length >= MAX_RUNNING) return deny("agents-max", `${now.length} sub-agents are running already (${now.map(r => r.description).join("; ")}); the PM runs at most ${MAX_RUNNING}. Wait for one to finish.`);
    log({ event: "start", type, description: t.description ?? "" });
    return;
  }
  if (input.tool_name === "AskUserQuestion" && isPm) return deny("ask-in-terminal", ASK_ON_BOARD);
  if (input.tool_name === "SendMessage" && isPm && t.notify_when_idle) {
    return deny("idle-notice", "No idle notices for the PM: members report done, blocked and questions themselves (core/report.sh), and the watchdog flags anyone silent. Send it again without notify_when_idle.");
  }
  // Inside a reviewer sub-agent (when the hook input names it): Bash only to look.
  if (input.tool_name === "Bash" && input.agent_type === "reviewer" && WRITES.test(String(t.command ?? ""))) {
    return deny("reviewer-writes", "The reviewer is read-only: Bash only to look (git log/diff/show, ls, cat). Put what you'd change in your findings.");
  }
  if (input.tool_name === "Write" && isPm && handBrief(String(t.file_path ?? ""), input.cwd ?? "")) {
    return deny("brief-by-hand", `A new brief starts from ringmaster new-task <ID> <slug> "<title>" [feature…] (it fills Settled from the ledger and refuses a duplicate), not a Write. Run it, then edit the file it prints.`);
  }
  if (input.tool_name === "Bash" && isPm && writesBoard(String(t.command ?? ""))) return deny("board-by-hand", BOARD_BY_HAND);
  if (input.tool_name === "Bash" && isPm && writesBoard(String(t.command ?? ""), "releases.json")) return deny("releases-by-hand", RELEASES_BY_HAND);
  if (input.tool_name === "Bash" && isPm && writesCards(String(t.command ?? ""))) return deny("cards-by-hand", CARDS_BY_HAND);
  // the PM's and every member's (T566): the board server refuses a model without the page's key anyway
  if (input.tool_name === "Bash" && postsPick(String(t.command ?? ""))) return deny("pick-by-post", PICK_BY_POST);
  if (input.tool_name === "Bash" && takesBoardKey(String(t.command ?? ""))) return deny("board-key", BOARD_KEY);
  if (isPm) {
    const which = editsBoardFile(input.tool_name, String(t.file_path ?? ""), input.cwd ?? "");
    const rule = { board: "board-by-hand", releases: "releases-by-hand", cards: "cards-by-hand" }[which];
    if (rule) return deny(rule, `${{ board: BOARD_BY_HAND, releases: RELEASES_BY_HAND, cards: CARDS_BY_HAND }[which]}\n${REPAIR}`);
  }
  // T364: the PM's line as it can run (a pipe into tail cut off), else refused with the calls to send instead
  let fixed = null;
  if (input.tool_name === "Bash" && isPm) {
    const f = fixInPlace(String(t.command ?? ""));
    if (f.deny) return deny("gate-chain", f.deny);
    if (f.command) { fixed = f; t.command = f.command; }
  }
  if (input.tool_name === "Bash") {
    const other = pushesOtherMain(String(t.command ?? ""), input.cwd ?? "");
    if (other) return deny("push-other-main", `Don't push onto main in another project's repository (${other}): its main is its own PM's to merge, after its review (T201's Cobalt Warm went straight onto levain's main). Push your own branch there if you need to, never main, and send it to that project's PM (SendMessage to pm-<project>) to review and merge.`);
  }
  if (input.tool_name === "Bash") {
    // T306: every push's private-data check, before git runs (git's pre-push hook runs it again)
    const found = await pushPrivateHits(String(t.command ?? ""), input.cwd ?? "");
    if (found.length) {
      const { report } = await import("./pre-push.mjs");
      return deny("push-private", found.map(f => f.hits ? report(f.hits, 20).join("\n") : `Push refused (T306): ${f.refuse}; nothing was pushed.`).join("\n") + "\nDon't push with --no-verify to get past it.");
    }
  }
  if (input.tool_name === "Bash" && isPm) {
    const m = mergeCheck(String(t.command ?? ""), input.cwd ?? "");
    if (m?.deny) return deny("merge-moved", m.deny);
    if (m?.note) console.error(m.note);
  }
  if (input.tool_name === "Bash" && bareCodex(String(t.command ?? ""))) {
    return deny("bare-codex", `Codex runs only through the harness, on the card's budget (3 runs at medium unless its brief says; the second waits for the designer's pick): ringmaster codex <card> -- <codex exec args>, e.g. ringmaster codex T195 -- "explore three layouts for the card". ringmaster codex status <card> shows what's left.`);
  }
  // an agy member only (its hooks set RINGMASTER_AGY_NAME): a Claude member's .agents/ is no one's business here
  if (!isPm && process.env.RINGMASTER_AGY_NAME && writesAgents(input.tool_name, t)) {
    return deny("agents-folder", "The .agents/ folder holds the harness's hooks for this session (the guard, the PM's notes, the context cap): a member doesn't change it. Read it if you need to; ask the PM (report.sh question) if a hook is in your way.");
  }
  if (input.tool_name === "Bash" && !isPm && setsPmEnv(String(t.command ?? ""))) {
    return deny("sets-pm-env", "RINGMASTER_PM marks the PM's session; only the PM's own session has it. A member doesn't set it: what it gates (ringmaster codex go, ringmaster reviewed) is the PM's to run. Ask the PM (report.sh question).");
  }
  // T518: a member's own brief is the PM's (its `Bench: close-pc` line lets the member close the PC, heavy's closePcRefusal)
  if (!isPm && process.env.RINGMASTER_ASKER !== "1" && memberMarked(input.cwd)) {
    let brief = "";
    try { brief = writesBrief(String(input.tool_name ?? ""), { ...t, cwd: input.cwd }); } catch { /* a line it can't parse passes: a deterrent, never a crash that skips the rules below */ }
    if (brief) return deny("member-brief", `A brief is the PM's to change (${brief}): its lines (Settled, Touches, Bench: close-pc) are what the PM and the designer agreed. Reading it is fine, and your report goes in the tasks folder's reports/. If the brief is wrong or in your way, ask the PM (report.sh question).`);
  }
  if (input.tool_name === "Bash" && !isPm && process.env.RINGMASTER_ASKER !== "1" && memberMarked(input.cwd) && memberDone(String(t.command ?? ""))) {
    return deny("member-done", `ringmaster done is the PM's: it writes a line on the board's Done list (two members told to run it wrote stray lines, T428). Report your work with ${process.env.RINGMASTER_HARNESS || "~/.local/share/ringmaster"}/current/core/report.sh done "<what landed>", then send the PM the one line it prints.`);
  }
  if (input.tool_name === "Bash" && !isPm) {
    const w = unboundedWait(String(t.command ?? ""));
    if (w) return deny("unbounded-wait", `An unbounded wait (${w}) never ends if what it waits for never comes: T87 left two such loops waiting for hours on a run that had ended. Give it a deadline: timeout 900 bash -c 'until …; do sleep 10; done' (or tail -f under timeout). For a heavy job, run ringmaster heavy itself: its own wait returns when the job ends.`);
  }
  if (input.tool_name === "Bash") {
    const no = laptopRefusal(String(t.command ?? ""), input.cwd ?? "", undefined, isPm);
    if (no?.kind === "pm") return deny("pm-runs-checks", `The PM runs no tests and no typecheck (${no.why}): the member runs it on the PC and reports (D261). Read the member's report.`);
    if (no?.kind === "nested") return deny("laptop-nested", `ringmaster laptop already holds the laptop's one slot, so a ${no.why} inside it waits for that slot behind itself, up to 30 minutes (T298): run the ${no.why} line on its own.`);
    if (no?.kind === "booking") {
      const was = no.booked === "suite" ? "As --kind suite it holds one of the PC's suite places, and short test runs queue behind it for 5 to 30 minutes."
        : "With no --kind it runs as a plain job, outside the captures line (cap 4) where browser work waits its turn.";
      const down = no.pcUp ? "" : " The PC is down, so it runs on the laptop now; the kind still books it as a capture.";
      return deny("browser-as-suite", `A browser script (${no.why}) goes to the PC's captures line (T336): run ${no.fix} instead. ${was}${down}`);
    }
    if (no?.kind === "repeat") {
      const was = no.booked === "suite" ? "As --kind suite it holds one of the PC's suite places for its whole run, and the merge checks queue or time out behind it (T356)."
        : "With no --kind it runs as a plain job, outside the repeat line where repeat checks wait their turn.";
      const down = no.pcUp ? "" : " The PC is down, so it runs on the laptop now; the kind still books it as a repeat.";
      return deny("repeat-as-suite", `A repeat check (a loop running a test again and again) goes to the PC's repeat line, one at a time (T359): run ${no.fix} instead. ${was}${down}`);
    }
    if (no?.kind === "slot") return deny("laptop-slot", `The laptop runs this one at a time, in its one slot shared by every session and project (${no.why}; T298): run it as ringmaster laptop <the same command>. It waits its turn and says so.`);
    if (no) {
      const [what, kind] = KINDS[no.kind];
      return deny(no.kind === "config" ? "config-deny" : `${no.kind}-on-laptop`, `No ${what} on the laptop while the PC is up (${no.why}): run it on the designer's PC with ringmaster heavy <label> --kind ${kind} --on pc <command>, the same command, your uncommitted changes included.`);
    }
  }
  // every check passed on the fixed line: run it in place of the one sent (no permissionDecision, so auto mode still judges it)
  if (fixed) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput: { ...t }, additionalContext: fixed.note } }));
}

if (isMain(import.meta.url)) main();
