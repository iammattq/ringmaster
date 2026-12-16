// Only these labels cross from the launcher into BoardState. Never copy stream items or the session record.
import { branchCodes } from "./origins.mjs";
import { proc } from "../proc.mjs";

const actions = new Map(Object.entries({
  starting: "Starting", working: "Working", editing: "Editing", testing: "Running tests on PC", capture: "Capturing on PC",
  build: "Building on PC", offline: "PC down", waiting: "Awaiting an answer", ready: "Ready for review", blocked: "Blocked",
}));

/** Current work belongs to the slot's current assignment. An accepted finish belongs to the card even after reuse. */
export function workersFor(progress, sessions, watch, readActivity) {
  const workers = {};
  const add = (who, branch, rec, started) => {
    for (const code of branchCodes(branch)) {
      const stage = progress.stages?.[code];
      if (!stage || (stage.who && stage.who !== who)) continue;
      const building = stage.stage === "building";
      if (building ? started == null || !progress.members?.[who]?.includes(code) : !["review", "checks", "you", "landing"].includes(stage.stage)) continue;
      const event = readActivity(code);
      if (!event?.run || !actions.has(event.action)) continue;
      // The launcher can identify itself before Codex gives us a conversation to remember.
      // The slot can start its helper before sessions assign stamps the registry.
      const owned = building && event.who === who && event.branch === branch;
      const watched = watch?.people?.[who]?.alive;
      const liveHelper = owned && (!watched || event.at < started) && event.pid && event.start && proc.alive(event.pid, event.start);
      const launch = owned && (event.at >= started || liveHelper);
      const recorded = rec?.agent === "codex" && rec.branch === branch && rec.run === event.run && (!building || rec.at >= started);
      if (!launch && !recorded) continue;
      if (building) {
        if (!watched && !liveHelper && !["waiting", "blocked", "offline"].includes(event.action)) continue;
      } else if (event.action !== "ready") continue;
      const source = launch ? event : rec;
      const action = building && event.action === "ready" ? "starting" : event.action;
      workers[code] = { who, agent: "Codex", model: source.model, effort: source.effort, action: actions.get(action),
        ...(launch ? { launchedAt: event.at } : {}) };
    }
  };
  for (const { name, branch, started } of sessions.members ?? [])
    add(name, branch, sessions.last?.[name], started);
  for (const [who, records] of Object.entries(sessions.history ?? {}))
    for (const rec of records) if (rec.agent === "codex") add(who, rec.branch, rec);
  return workers;
}

/** Watch only. Keep the per-card log out of the pushed state. */
export function recentSteps(steps) {
  return (Array.isArray(steps) ? steps : []).slice(-15).reverse()
    .filter(s => typeof s?.at === "string" && typeof s.text === "string")
    .map(({ at, text }) => ({ at, text }));
}
