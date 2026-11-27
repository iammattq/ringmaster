// Members' questions and blockers with no answer yet (core/board/asks.mjs reads one inbox line): a member on a task (a
// `now` on the board), or any asked in the last day, so a long-finished member's last question doesn't nag for ever.
// The PM's Stop guard sends the PM back for them; the board's Restart PM is refused while there is one (T50).
import fs from "node:fs";
import path from "node:path";
import { askOf, latestLine } from "./board/asks.mjs";

/**
 * @param {{ inbox: string, board: string }} p a project's paths (paths.mjs)
 * @returns {{ who: string, kind: string, text: string, age: number }[]} age in minutes
 */
export function openAsks(p, now = Date.now()) {
  let people = [];
  try { people = JSON.parse(fs.readFileSync(p.board, "utf8")).people ?? []; } catch {}
  const onTask = new Set(people.filter(x => x.now).map(x => String(x.who).split(" ")[0]));
  const open = [];
  let files = [];
  try { files = fs.readdirSync(p.inbox).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files.sort()) {
    const who = f.slice(0, -6);
    let line = null;
    // a harness notice (a rebase notice, T65) answers nothing the member asked
    try { line = latestLine(fs.readFileSync(path.join(p.inbox, f), "utf8").trim().split("\n").slice(-20).map(l => JSON.parse(l))); } catch { continue; }
    const age = Math.max(0, Math.round((now - Date.parse(line?.at)) / 60000));
    if (!askOf(line, now) || !(onTask.has(who) || age < 24 * 60)) continue;
    open.push({ who, kind: line.kind, text: String(line.text ?? ""), age });
  }
  return open;
}
