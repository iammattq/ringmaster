// A study's look goes up at the member's first done (T436, D-T262fixes fix 2): a card whose study page was published
// after its last look (or that has no look yet) is waiting on the designer's eyes or ears, so a review send-back
// (`ringmaster reply --back --why review`) is refused until the look is up, unless it names what stops the page being
// seen or heard (`--blocks "<what>"`: a crash, a page that doesn't load).
//
// What the files say, and what they don't:
//   the page   the previews folder's .studies.json (core/previews.mjs, T399): `ringmaster previews publish --card <ID>
//              --study` records { project, card, study: true, at } per page, `at` rewritten at every publish. Only a page
//              marked study counts: a site or game preview published for a non-study card keeps review-first.
//              Only the latest publish's time is kept, and a page published without --card (or before T399) names no card, so it can't be matched.
//   the look   a study look (or any look) on the card: open ones in decisions.json (`asked`, stamped by looks add), answered
//              ones on the metrics log (events.jsonl `answered`, id L…, with the look's `asked` and its card's `code`).
//              The card of an open look is found as `ringmaster answer` finds it for that log line (codeOf below), its
//              paired decide's (`for`) when it names none itself.
import fs from "node:fs";
import path from "node:path";
import { STUDIES_FILE, previewUrl } from "./previews.mjs";
import { eventsFile } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { finalCodes, leadingCodes } from "./board/progress.mjs";
import { taskIds } from "./stats.mjs";

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fb; } };
const time = (s) => { const t = Date.parse(s ?? ""); return Number.isNaN(t) ? null : t; };

/** The card a look is about, as core/answer.mjs's codeOf reads it for the metrics log: its branch's first code, else its
 *  title's (leading, then final parenthetical), else its id's; never its own id. Null for none. */
export function lookCode(it) {
  const title = String(it?.title ?? "");
  return [...branchCodes(it?.branch), ...leadingCodes(title), ...finalCodes(title), ...taskIds(it?.id ?? "")].find(c => c !== it?.id) ?? null;
}

/** The card's newest published study page in this project: { name, at } (at in ms), or null. */
export function studyPage(code, { project, dir }) {
  const m = readJson(path.join(dir, STUDIES_FILE), {});
  if (!code || !m || typeof m !== "object") return null;
  let best = null;
  for (const [name, rec] of Object.entries(m)) {
    if (!rec || rec.study !== true || rec.card !== code || rec.project !== project || rec.source) continue;
    const at = time(rec.at);
    if (at !== null && (!best || at > best.at)) best = { name, at };
  }
  return best;
}

/** When the card's newest look was posted (ms), from the open queue and the answered looks on the metrics log, or null. */
export function lastLook(code, { looks = [], decides = [], events = [] }) {
  let best = null;
  const see = (at) => { const t = time(at); if (t !== null && (best === null || t > best)) best = t; };
  const list = (x) => (Array.isArray(x) ? x : []);
  for (const l of list(looks)) {
    if (!l || typeof l !== "object") continue;
    const pair = l.for ? list(decides).find(d => d?.id === l.for) : undefined;
    if ((lookCode(l) ?? (pair ? lookCode(pair) : null)) === code) see(l.asked);
  }
  for (const e of events) if (e?.kind === "answered" && /^L/.test(String(e.id)) && e.code === code) see(e.asked);
  return best;
}

export const readEvents = (data) => { try { return fs.readFileSync(eventsFile(data), "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

/** The page a refusal wants shown (T887), by name: its file in the previews folder, and the address a look's link takes. */
export const pageAt = (name, dir) => ({ file: path.join(dir, name, "index.html"), url: previewUrl(name) });

/** The id a card's next look takes (T887): L-<card>, then L-<card>-b, -c, … past the ones on the queue or answered before.
 *  The dash keeps it the card's: L-T251b reads as card T251b (lookCode), whose look wouldn't lift T251's refusal. */
export function nextLookId(code, { looks = [], events = [] } = {}) {
  const used = new Set([...(Array.isArray(looks) ? looks : []).map(l => l?.id), ...events.filter(e => e?.kind === "answered").map(e => e.id)]);
  const ids = ["", ..."bcdefghijklmnopqrstuvwxyz"].map(x => `L-${code}${x && "-" + x}`);
  return ids.find(id => !used.has(id)) ?? `${ids[0]}-${used.size}`;
}

/** Whether a review send-back on `code` must wait for the study look: { page, published, look, file, url, id, open } (ms;
 *  look null when the card has none) when its study page is newer than its last look, else null. What to post (T887): the
 *  page's `file` and `url`, the look's `id`, and `open`, the card's looks still on the queue, which show the older page. */
export function lookFirst(code, { project, dir, looks, decides, events }) {
  const page = studyPage(code, { project, dir });
  if (!page) return null;
  const look = lastLook(code, { looks, decides, events });
  if (look !== null && look >= page.at) return null;
  const open = (Array.isArray(looks) ? looks : []).filter(l => l?.id && lastLook(code, { looks: [l], decides }) !== null).map(l => l.id);
  return { page: page.name, published: page.at, look, ...pageAt(page.name, dir), id: nextLookId(code, { looks, events }), open };
}
