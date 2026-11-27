// The laptop's notifications (T59): each new Your work item as a desktop notification through notify-send (app name
// Ringmaster, the board's icon). A repeat alert (T187) also offers Silence 1 hour, 4 hours and until tomorrow. Clicking it opens the board at the item (notify-send's default action, where the
// notification daemon offers actions; else the notification only shows). Off when notify-send is missing, or when
// RINGMASTER_NOTIFY is "off" (the tests' servers); per project, off while its `desktopNotify` is false (T108, desktopOn).
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson } from "../queue-lib.mjs";
import { SILENCES } from "./notify.mjs";

export const ICON = fileURLToPath(new URL("../../board/public/icon-192.png", import.meta.url));

/** notify-send's path when it is installed, else "". */
export function notifySendPath(cmd = "notify-send") {
  const r = spawnSync("sh", ["-c", 'command -v "$1"', "sh", cmd], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

/** Whether this notify-send takes --action (libnotify 0.7.10 on). */
export function takesActions(cmd) {
  const r = spawnSync(cmd, ["--help"], { encoding: "utf8", timeout: 3000 });
  return /--action/.test(String(r.stdout ?? "") + String(r.stderr ?? ""));
}

/** doctor's line for the laptop's notifications. */
export function desktopLine(path) {
  return path ? `notify    desktop notifications on (notify-send)` : `notify    desktop notifications off: notify-send isn't installed (libnotify)`;
}

/** notify-send's arguments for one notification. */
export function notifyArgs(n, { icon = ICON, actions = true } = {}) {
  // a repeat alert (T187, its `key`) offers its Silences beside Open
  const silences = actions && n.key ? Object.entries(SILENCES).map(([k, label]) => `--action=silence-${k}=${label}`) : [];
  return ["--app-name=Ringmaster", `--icon=${icon}`, ...(actions ? ["--action=default=Open the board"] : []), ...silences, "--", n.title, n.body];
}

/**
 * A sender for the board's notifier, or null when desktop notifications are off.
 * @param {{ cmd?: string, open?: (url: string) => void, run?: typeof spawn, silence?: (n: any, choice: string) => void }} [o]
 *   `silence`: a repeat alert's Silence action (T187), with the choice ("1h", "4h", "tomorrow")
 */
export function desktopSender({ cmd = process.env.RINGMASTER_NOTIFY === "off" ? "" : notifySendPath(), open = openUrl, run = spawn, silence = () => {} } = {}) {
  if (!cmd) return null;
  const actions = takesActions(cmd);
  /** @param {{ title: string, body: string, url: string }} n */
  return (n) => {
    const child = run(cmd, notifyArgs(n, { actions }), { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.on("data", (d) => (out += d));
    child.on("error", () => {});
    // with an action, notify-send waits for the click (or the close) and prints the action's name
    child.on("close", () => {
      const a = out.trim();
      if (a === "default") open(n.url);
      else if (a.startsWith("silence-") && n.key) silence(n, a.slice(8));
    });
  };
}

/** Whether a project's desktop notifications are on (T108): `desktopNotify` in its data folder's settings.json, written
 *  by the board's Notifications switch on the laptop; on unless it is false. Read at each send, so the switch counts at once. */
export function desktopOn(data) {
  const set = readJson(`${data}/settings.json`, {});
  return !(set && typeof set === "object" && set.desktopNotify === false);
}

function openUrl(url) {
  const c = spawn("xdg-open", [url], { stdio: "ignore", detached: true });
  c.on("error", () => {});
  c.unref();
}
