// The board's pull requests (T321): each merge card's PR (its link and checks, from STATE/prs.json by the card's
// branch, so the PM never writes it on the decide or look), and in Releases the counts of PRs opened and merged and of
// releases, today, this week (from Monday) and this month, in this machine's zone (the designer's), with the last few
// PRs. PRs counted from the metrics log's `pr` events (core/pr.mjs); releases from their tags' dates.
import fs from "node:fs";
import { readJson } from "../queue-lib.mjs";
import { eventsFile } from "../metrics-events.mjs";
import { checksWord } from "../pr.mjs";

const pad = (n) => String(n).padStart(2, "0");
/** A local date as YYYY-MM-DD. */
export const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * The counts for today, this week (Monday to now) and this month, local time: [{ label, opened, merged, releases }].
 * `events`: the log's lines ({ at, kind, action }); `releaseDays`: each release's day (YYYY-MM-DD, the tag's).
 */
export function prCounts(events, releaseDays, now = new Date()) {
  const today = localDay(now);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const periods = [
    { label: "Today", from: today },
    { label: "This week", from: localDay(monday) },
    { label: "This month", from: `${today.slice(0, 8)}01` },
  ];
  const days = (action) => events.filter(e => e?.kind === "pr" && e.action === action && e.at).map(e => localDay(new Date(e.at)));
  const opened = days("opened"), merged = days("merged"), released = releaseDays.filter(Boolean);
  const count = (list, from) => list.filter(d => d >= from && d <= today).length;
  return periods.map(p => ({ label: p.label, opened: count(opened, p.from), merged: count(merged, p.from), releases: count(released, p.from) }));
}

/** A PR record as the board shows it: { number, url, state, checks, title?, branch }. */
const shown = (branch, r) => ({ branch, number: r.number, url: r.url, state: r.state, checks: checksWord(r), ...(r.title ? { title: r.title } : {}) });

/** The Releases page's PR block, or null for a project with no dev repository and no PR ever logged. */
export function prsFor(p, stateDir, releaseDays, now = new Date()) {
  let events = [];
  try { events = fs.readFileSync(eventsFile(p.data), "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch {}
  const all = readJson(`${stateDir}/prs.json`, {}) ?? {};
  if (!p.config?.devRemote && !events.some(e => e.kind === "pr")) return null;
  const recent = Object.entries(all).filter(([, r]) => r?.number).sort((a, b) => String(b[1].opened ?? "").localeCompare(String(a[1].opened ?? ""))).slice(0, 5).map(([b, r]) => shown(b, r));
  return { counts: prCounts(events, releaseDays, now), recent };
}

/** The queue with each decide and look about a branch carrying its PR (`pr`), when the branch has one. */
export function withPrs(queue, stateDir) {
  const all = readJson(`${stateDir}/prs.json`, {}) ?? {};
  if (!Object.keys(all).length) return queue;
  const add = (i) => (i?.branch && all[i.branch]?.number ? { ...i, pr: shown(i.branch, all[i.branch]) } : i);
  return { ...queue, decide: (queue.decide ?? []).map(add), look: (queue.look ?? []).map(add) };
}
