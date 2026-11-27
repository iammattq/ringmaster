// A repeat alert's Silence (T187): the choices and when each ends. Pure and on its own, so the page imports it
// (board/src/api.ts, the dialog's buttons) without the server's modules; notify.mjs re-exports it for the alerts.
export const SILENCES = { "1h": "Silence 1 hour", "4h": "Silence 4 hours", tomorrow: "Silence until tomorrow" };
/** When a Silence choice ends: an hour, four, or 08:00 local next (tomorrow's, or today's before 08:00); null for another. */
export function silenceUntil(choice, now = Date.now()) {
  if (choice === "1h") return now + 60 * 60_000;
  if (choice === "4h") return now + 4 * 60 * 60_000;
  if (choice !== "tomorrow") return null;
  const d = new Date(now);
  d.setHours(8, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}
