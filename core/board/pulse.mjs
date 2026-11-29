// The board's live pulse (core/types.d.ts, Live): what each person's worktree shows right now (last commit, branch,
// uncommitted files and the newest edit) and their session's context size and last move, from its Claude transcript;
// and the PM's vitals for the header (T31).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { stateFor, treeAt } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { lastContext } from "../transcript.mjs";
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

/** A member on agy (T235): its conversation's transcript (core/agy-member.mjs, transcriptOf), from the project's own
 *  registry; else null. */
function agySession(rec) {
  if (rec?.agent !== "agy" || !rec.session) return null;
  const f = `${os.homedir()}/.gemini/antigravity-cli/brain/${rec.session}/.system_generated/logs/transcript_full.jsonl`;
  try { return { tokens: lastContext(f, 1_000_000), at: Math.round(fs.statSync(f).mtimeMs / 1000) }; } catch { return null; }
}

/** The pulse for a project (paths.mjs, projectPaths): its board's people with a `tree`, keyed by the tree path and by the
 *  person's tag, and the PM's vitals (core/board/pm.mjs). */
export function pulse(p) {
  const work = readJson(p.board, { people: [] });
  const last = readJson(`${stateFor(p.name)}/sessions.json`, {}).last ?? {};
  const live = { at: Math.round(Date.now() / 1000), trees: {}, sessions: {}, pm: pmVitals(p) };
  for (const x of work.people ?? []) {
    if (!x.tree) continue;
    // keyed by the row's own `tree` (the page looks it up by that), read at its full path (T311: rows are relative)
    const dir = treeAt(x.tree, p.project);
    const t = tree(dir);
    if (t) live.trees[x.tree] = t;
    const s = agySession(last[x.who.split(" ")[0]]) ?? session(dir);
    if (s) live.sessions[x.who.split(" ")[0]] = s;
  }
  return live;
}
