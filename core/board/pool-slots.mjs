// Slot files and process probes use the project paths fixed at module load.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROJECT, stateFor } from "../paths.mjs";
import { isMain } from "../queue-lib.mjs";
import { poolNames } from "../pool.mjs";
import { entries, probe } from "../sessions.mjs";
import { branchCodes } from "./origins.mjs";
import { briefCodes, leadingCodes } from "./progress.mjs";
import { waitOf } from "./waiting.mjs";

function running(size) {
  const pool = poolNames(size);
  return Object.fromEntries(entries().filter(e => pool.includes(e.name)).map(e => {
    const s = probe(e);
    return [e.name, Boolean(s.claude || s.pending)];
  }));
}

function readSlots(p, size, facts) {
  if (p.project === PROJECT) return workerStatuses(size, running(size), facts);
  const env = { ...process.env, RINGMASTER_PROJECT: p.project, RINGMASTER_STATE: stateFor(p.name) };
  const live = JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), String(size)],
    { env, encoding: "utf8", timeout: 2000 }));
  // Unregistered workers are absent. Reject malformed probe results rather
  // than presenting them as an empty pool.
  const pool = poolNames(size);
  if (!live || typeof live !== "object" || Array.isArray(live) ||
      Object.entries(live).some(([who, active]) => !pool.includes(who) || typeof active !== "boolean")) return null;
  return workerStatuses(size, live, facts);
}

// Cache misses and failures alike so a burst of reads can't keep spawning
// a broken child. A pool resize takes effect on the next read.
const cache = new Map();
const TTL_MS = 3000;

export function poolSlots(p, size, facts) {
  const hit = cache.get(p.project);
  if (hit?.size === size && hit.until > Date.now()) return hit.slots;
  let slots;
  try { slots = readSlots(p, size, facts); }
  catch { slots = null; } // The rest of the board still works without the count.
  cache.set(p.project, { size, slots, until: Date.now() + TTL_MS });
  return slots;
}

if (isMain(import.meta.url)) console.log(JSON.stringify(running(Number(process.argv[2]))));

// One assignment per pool member, even for a bundle. A reused slot's current
// brief takes precedence over the previous card and the PM's saved summary.
export function workerStatuses(size, live, { sessions = {}, progress = {}, inReview = [], people = [], inbox = {}, watch, open = [], waiting = {}, workers = {} }) {
  const rows = poolNames(size).map(who => {
    const person = people.find(p => p.who.split(" ")[0] === who) ?? { who };
    const reg = sessions.members?.find(e => e.name === who);
    const w = watch?.people?.[who];
    const active = live[who] ?? w?.alive;
    const stages = progress.stages ?? {};
    const assigned = [...briefCodes(reg?.task), ...branchCodes(reg?.branch)];
    const current = [...assigned, ...(progress.members?.[who] ?? [])];
    const owned = Object.keys(stages).filter(id => stages[id].who === who);
    const building = id => stages[id]?.stage === "building" && (!stages[id].who || stages[id].who === who);
    const review = inReview.find(c => c.who === who && current.includes(c.id)) ?? inReview.find(c => c.who === who);
    // A launch can precede the board update. Don't attach the old task to
    // the new process, or let a stale watchdog pulse resurrect an exited run.
    const launching = active && assigned[0] && !stages[assigned[0]];
    const code = launching ? assigned[0] : current.find(building) || owned.find(building)
      || (active && current[0]) || review?.id || undefined;
    const card = progress.started?.find(c => c.id === code) ?? inReview.find(c => c.id === code);
    const lead = leadingCodes(person.now)[0];
    const fallback = lead && lead !== code ? "" : lead ? person.now.slice(lead.length).replace(/^[\s:·–—-]+/, "") : person.now;
    const title = card?.text || fallback;
    const row = (status, reason) => ({ who, status, ...(code && { code, title }), ...(reason && { reason }) });
    if (active && stages[code]?.stage === "merged") return row("finishing");
    // Closing a session leaves its inbox intact. Only a current assignment
    // or a live run can still be waiting for an answer.
    const line = (!code && !active) || Date.parse(inbox[who]?.at) < reg?.started ? null : inbox[who];
    const wait = waitOf({ person: { ...person, now: person.now || code || who }, line, w, codes: code ? [code] : [], open });
    if (wait?.kind === "question" || wait?.kind === "blocked") {
      return row("blocked", (wait.to === "you" ? "Designer" : "PM") + " · " + wait.text);
    }
    const reviewing = code && !building(code) && inReview.some(c => c.id === code);
    const done = line?.kind === "done" || workers[code]?.action === "Ready for review";
    if (reviewing && (stages[code]?.stage !== "you" || done)) return row("in review");
    if (wait?.kind === "you") return row("blocked", "Designer · " + wait.text);
    const action = workers[code]?.action;
    if (action === "Blocked" || action === "Awaiting an answer") return row("blocked", "PM · " + (action === "Blocked" ? "Needs help" : action));
    if (wait?.kind === "pc") return row("waiting", (wait.to ?? "PC") + " · " + wait.text);
    if (wait?.kind === "project" || (wait?.kind === "parked" && !w?.parkGone?.length)) return row("waiting", wait.text);
    if (waiting[who]?.kind === "parked" && waiting[who].id) return row("waiting", waiting[who].text);
    if (["Running tests on PC", "Capturing on PC", "Building on PC", "PC down"].includes(action)) return row("waiting", action);
    if (reviewing) return row("in review");
    if (active) return row("working");
    if (code && building(code)) return row("stopped");
    return { who, status: "free" };
  });
  const busy = rows.filter(r => r.status !== "free").length;
  return { busy, free: rows.length - busy, rows };
}
