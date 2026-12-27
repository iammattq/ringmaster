// The short titles the Flow map's lists give their cards (T1064): each card's brief's own, by its code. A landed line has its
// card's title only while the number means that line alone: one that landed more than once, or is at work again, keeps the
// line's own words (StopList.tsx), so two rows never read the same and an old line never gets a newer card's title.
import fs from "node:fs";
import path from "node:path";
import { briefTitle } from "../pr.mjs";
import { finalCodes } from "./progress.mjs";

/** @import { CardTitles } from "./card-titles" */

const AT_WORK = new Set(["building", "review", "checks", "you", "landing"]);

/** Each landed card's title by its brief's path, read again when the file changes: hundreds, on every read of the state. */
const kept = new Map();
function titleIn(file) {
  try {
    const { mtimeMs } = fs.statSync(file), had = kept.get(file);
    if (had?.mtimeMs === mtimeMs) return had.title;
    const title = briefTitle(fs.readFileSync(file, "utf8"));
    kept.set(file, { mtimeMs, title });
    return title;
  } catch { return ""; }
}

/**
 * @param {string} tasks   the briefs' folder
 * @param {{ titles?: Record<string, string>, shown?: string[], lines?: { text: string }[], busy?: (string | undefined)[], stages?: Record<string, { stage: string }> }} f   `titles`: the
 *   cards the board follows (progressFor's), done ones too; `shown`: those a stop can list now; `lines`: every landed line; `busy`: the cards queued or at work now; `stages`:
 *   where each is, which has a finished card's follow-up too
 * @returns {CardTitles}
 */
export function cardTitles(tasks, { titles = {}, shown = [], lines = [], busy = [], stages = {} }) {
  const files = new Map(), times = new Map(), working = new Set([...busy, ...Object.keys(stages).filter(id => AT_WORK.has(stages[id].stage))]);
  try { for (const f of fs.readdirSync(tasks)) { const code = /^([A-Z]{1,4}\d+[a-z]?)-.*\.md$/.exec(f)?.[1]; if (code && !files.has(code)) files.set(code, f); } } catch {}
  for (const l of lines) { const code = finalCodes(l.text)[0]; if (code) times.set(code, (times.get(code) ?? 0) + 1); }
  const landed = [...times].filter(([code, n]) => n === 1 && !working.has(code) && files.has(code)).map(([code]) => [code, titleIn(path.join(tasks, files.get(code)))]);
  return { now: Object.fromEntries(shown.filter(id => titles[id]).map(id => [id, titles[id]])), landed: Object.fromEntries(landed.filter(([, title]) => title)) };
}
