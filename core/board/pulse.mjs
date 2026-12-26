// The board's live pulse (core/types.d.ts, Live): what each person's worktree shows right now (last commit, branch,
// uncommitted files and the newest edit) and their session's context size and last move, from its Claude transcript,
// and what its Claude is doing (T348: Claude Code's own status, "busy" mid-turn, "shell" while a Bash call runs, "idle");
// and the PM's vitals for the header (T31).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stateFor, treeAt } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { liveSessions } from "../sessions.mjs";
import { lastContext } from "../transcript.mjs";
import { treesLater } from "../tree-git.mjs";
import { codexSlot } from "../card-note.mjs";
import { pmVitals } from "./pm.mjs";

/** Each worktree's last commit as last read: { oid, ct, subject }. Asked again only when its head moves. */
const heads = new Map();
/** The path a `status --porcelain=v2` line names. */
const pathOf = (l) => (l[0] === "?" ? l.slice(2) : l.split(" ").slice(l[0] === "1" ? 8 : l[0] === "2" ? 9 : 10).join(" ").split("\t")[0]).replace(/^"|"$/g, "");

/** A worktree as git has it now, or null. `git` runs it without stopping the board (T880) and with none of the repo's own
 *  commands (core/tree-git.mjs, T973). */
async function tree(dir, git) {
  const out = await git(dir, "status", "--porcelain=v2", "--branch", "--no-ahead-behind");
  if (out === null) return null;
  const lines = out.split("\n").filter(Boolean), said = (k) => lines.find(l => l.startsWith(`# branch.${k} `))?.slice(k.length + 10) ?? "";
  const oid = said("oid"), branch = said("head");
  let head = heads.get(dir);
  if (head?.oid !== oid) {
    const log = await git(dir, "log", "-1", "--format=%ct%x09%s", oid);
    if (log === null) return null;
    const [ct, ...subject] = log.trim().split("\t");
    heads.set(dir, head = { oid, ct: Number(ct) || 0, subject: subject.join("\t") });
  }
  const dirty = lines.filter(l => !l.startsWith("#"));
  let edited = 0;
  for (const l of dirty.slice(0, 40)) { try { edited = Math.max(edited, fs.statSync(`${dir}/${pathOf(l)}`).mtimeMs); } catch {} }
  return { commitAt: head.ct, branch: branch === "(detached)" ? "HEAD" : branch, subject: head.subject, dirty: dirty.length, editedAt: Math.round(edited / 1000) };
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
 *  person's tag, and the PM's vitals (core/board/pm.mjs). One worktree at a time, so a big pool doesn't start a git each
 *  at once on a busy laptop. */
export async function pulse(p) {
  const work = readJson(p.board, { people: [] });
  const last = readJson(`${stateFor(p.name)}/sessions.json`, {}).last ?? {};
  const live = { trees: {}, sessions: {} };
  let claudes = [];
  try { claudes = liveSessions(); } catch {}
  const rows = (work.people ?? []).filter(x => x.tree);
  const trees = rows.length ? await treesLater(p.project) : null;
  for (const x of rows) {
    // keyed by the row's own `tree` (the page looks it up by that), read at its full path (T311: rows are relative)
    const dir = treeAt(x.tree, p.project);
    // a folder that isn't this project's worktree shows nothing here, its session included (T973)
    if (trees && !trees.has(dir) && fs.existsSync(dir)) continue;
    const t = trees && await tree(dir, trees.git);
    if (t) live.trees[x.tree] = t;
    const who = x.who.split(" ")[0], rec = last[who];
    const agy = agySession(rec, stateFor(p.name), who);
    if (rec?.agent === "codex") {
      // A missing rollout must never substitute a previous Claude in this slot.
      if (t?.branch !== rec.branch) continue;
      const slot = codexSlot(p, who, rec, dir);
      if (slot || agy) live.sessions[who] = { ...(agy ?? { at: Math.round(rec.at / 1000) }), ...(slot ? { status: "busy" } : {}) };
      continue;
    }
    const s = agy ?? session(dir);
    const status = agy ? undefined : statusIn(dir, claudes);
    if (s) live.sessions[x.who.split(" ")[0]] = status ? { ...s, status } : s;
  }
  // the time and the PM's vitals together, once every tree has answered: the page takes these vitals over the board's own
  // only when this time isn't older (board/src/vitals.ts)
  return { at: Math.round(Date.now() / 1000), ...live, pm: pmVitals(p) };
}
