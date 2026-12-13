// The board's live pulse (core/types.d.ts, Live): what each person's worktree shows right now (last commit, branch,
// uncommitted files and the newest edit) and their session's context size and last move, from its Claude transcript,
// and what its Claude is doing (T348: Claude Code's own status, "busy" mid-turn, "shell" while a Bash call runs, "idle");
// and the PM's vitals for the header (T31).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stateFor, treeAt } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { liveSessions } from "../sessions.mjs";
import { lastContext } from "../transcript.mjs";
import { codexSlot } from "../card-note.mjs";
import { pmVitals } from "./pm.mjs";

const git = (tree, ...a) => { try { return execFileSync("git", ["-C", tree, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };

function tree(dir) {
  const head = git(dir, "log", "-1", "--format=%ct%x09%D%x09%s");
  if (head === null) return null;
  const [ct, refs, subject] = head.trim().split("\t");
  const dirty = (git(dir, "status", "--porcelain") ?? "").split("\n").filter(Boolean);
  let edited = 0;
  for (const l of dirty.slice(0, 40)) { try { edited = Math.max(edited, fs.statSync(`${dir}/${l.slice(3).replace(/^"|"$/g, "")}`).mtimeMs); } catch {} }
  return { commitAt: Number(ct) || 0, branch: (refs ?? "").replace(/^HEAD -> /, "").split(",")[0] || "detached", subject: subject ?? "", dirty: dirty.length, editedAt: Math.round(edited / 1000) };
}

/** The newest transcript for a folder: its context size (the last reply's) and when it last moved, in seconds. */
function session(dir) {
  const folder = os.homedir() + "/.claude/projects/" + dir.replace(/[^A-Za-z0-9]/g, "-");
  let newest = null;
  try { for (const f of fs.readdirSync(folder)) if (f.endsWith(".jsonl")) { const m = fs.statSync(`${folder}/${f}`).mtimeMs; if (!newest || m > newest.m) newest = { f: `${folder}/${f}`, m }; } } catch { return null; }
  if (!newest) return null;
  const tokens = lastContext(newest.f, 1_000_000);
  return { tokens, at: Math.round(newest.m / 1000) };
}

/** What the live Claude in a folder is doing (T348): Claude Code's ~/.claude/sessions/<pid>.json `status` ("busy",
 *  "shell", "idle"): any working one's (a newer idle Claude in the same folder, a `claude -p` by hand, never hides an
 *  older one mid-command), else the newest's; undefined with none or no status. A Bash call writes nothing to the
 *  transcript while it runs, so the transcript's last move can't tell a long command from an idle session; this can. */
function statusIn(dir, live) {
  const at = path.resolve(dir);
  const here = live.filter(x => path.resolve(x.cwd) === at && typeof x.status === "string").sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
  return (here.find(x => x.status === "busy" || x.status === "shell") ?? here[0])?.status;
}

/** A member on agy (T235): its conversation's transcript (core/agy-member.mjs, transcriptOf), from the project's own
 *  registry; else null. */
function agySession(rec, state = "", who = "") {
  if (!["agy", "codex"].includes(rec?.agent) || !rec.session) return null;
  // a Codex member (T645): its rollout, as its hooks last saw it (core/codex-member.mjs, STATE/codex/<name>.json)
  const cx = rec.agent === "codex" ? readJson(`${state}/codex/${who}.json`, {}) : null;
  if (cx && (cx.conversation !== rec.session || !cx.transcript)) return null;
  const f = cx ? cx.transcript : `${os.homedir()}/.gemini/antigravity-cli/brain/${rec.session}/.system_generated/logs/transcript_full.jsonl`;
  try { return { tokens: lastContext(f, 1_000_000), at: Math.round(fs.statSync(f).mtimeMs / 1000) }; } catch { return null; }
}

/** The pulse for a project (paths.mjs, projectPaths): its board's people with a `tree`, keyed by the tree path and by the
 *  person's tag, and the PM's vitals (core/board/pm.mjs). */
export function pulse(p) {
  const work = readJson(p.board, { people: [] });
  const last = readJson(`${stateFor(p.name)}/sessions.json`, {}).last ?? {};
  const live = { at: Math.round(Date.now() / 1000), trees: {}, sessions: {}, pm: pmVitals(p) };
  let claudes = [];
  try { claudes = liveSessions(); } catch {}
  for (const x of work.people ?? []) {
    if (!x.tree) continue;
    // keyed by the row's own `tree` (the page looks it up by that), read at its full path (T311: rows are relative)
    const dir = treeAt(x.tree, p.project);
    const t = tree(dir);
    if (t) live.trees[x.tree] = t;
    const who = x.who.split(" ")[0], rec = last[who];
    const agy = agySession(rec, stateFor(p.name), who);
    if (rec?.agent === "codex") {
      // A missing rollout must never substitute a previous Claude in this slot.
      if (t?.branch !== rec.branch) continue;
      const slot = codexSlot(p, who, rec, dir);
      if (slot || agy) live.sessions[who] = { ...(agy ?? { tokens: 0, at: Math.round(rec.at / 1000) }), ...(slot ? { status: "busy" } : {}) };
      continue;
    }
    const s = agy ?? session(dir);
    const status = agy ? undefined : statusIn(dir, claudes);
    if (s) live.sessions[x.who.split(" ")[0]] = status ? { ...s, status } : s;
  }
  return live;
}
