// Only these labels cross from the launcher into BoardState. Never copy stream items or the session record.
import { branchCodes } from "./origins.mjs";

const actions = new Map(Object.entries({
  working: "Working", editing: "Editing", testing: "Running tests on PC", capture: "Capturing on PC",
  build: "Building on PC", offline: "PC down", waiting: "Awaiting an answer", ready: "Ready for review", blocked: "Blocked",
}));

/** Current work belongs to the slot's current assignment. An accepted finish belongs to the card even after reuse. */
export function workersFor(progress, sessions, watch, readActivity) {
  const workers = {};
  const add = (who, rec, current) => {
    if (rec?.agent !== "codex" || !rec.run) return;
    for (const code of branchCodes(rec.branch)) {
      const stage = progress.stages?.[code];
      if (!stage || (stage.who && stage.who !== who)) continue;
      const building = stage.stage === "building";
      if (building ? !current || !progress.members?.[who]?.includes(code) : !["review", "checks", "you", "landing"].includes(stage.stage)) continue;
      const event = readActivity(code);
      if (event?.run !== rec.run || !actions.has(event.action) || building === (event.action === "ready")) continue;
      // Filed questions, blockers and PC outages outlive the launcher. In-flight work cannot.
      if (building && !["waiting", "blocked", "offline"].includes(event.action) && !watch?.people?.[who]?.alive) continue;
      workers[code] = { who, agent: "Codex", model: rec.model, effort: rec.effort, action: actions.get(event.action) };
    }
  };
  for (const { name, branch, started } of sessions.members ?? []) {
    const rec = sessions.last?.[name];
    if (rec && rec.branch === branch && rec.at >= started) add(name, rec, true);
  }
  for (const [who, records] of Object.entries(sessions.history ?? {}))
    for (const rec of records) add(who, rec, false);
  return workers;
}
