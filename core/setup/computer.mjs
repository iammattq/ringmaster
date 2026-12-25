// The computer a project runs on (T961). The person names this computer once; the name is kept in the machine's settings
// (`computer`) and saved in each new project's .ringmaster/config.json, which goes with the repo. Set up on another
// computer, setup and the board then say where the project already runs, so it doesn't get two boards and two PMs.
// Anyone with the repo can read the name, so it is never the host name or another name on the person's network: what the
// push check (core/private-check.mjs) would refuse is refused here, when it is typed.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tailscaleArgs } from "../phone.mjs";
import { checker, hostNames, machineNames } from "../private-check.mjs";
import { shPath } from "./quote.mjs";

const MOST = 40;
/** A name as it may be saved: letters, numbers, spaces and a few marks, so never an address; else null. */
const nameOf = (v) => (typeof v === "string" && v.length <= MOST && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _'’()-]*$/u.test(v) ? v : null);
/** This computer's name in the machine's settings, or null before it has one. */
export const chosen = (machine) => nameOf(machine?.computer);

/** The names this computer's network knows it and its neighbours by: the host name, those in the machine's settings, and
 *  Tailscale's, when it answers. */
export async function networkNames(machine, host = os.hostname()) {
  const { cmd, args } = tailscaleArgs(machine?.tailscale, "status", "--json");
  const said = await new Promise((done) => execFile(cmd, args, { encoding: "utf8", timeout: 2000, maxBuffer: 16 << 20 }, (e, out) => done(e ? "" : out)));
  let nodes = [];
  try { const s = JSON.parse(said); nodes = [s.Self, ...Object.values(s.Peer ?? {})]; } catch {}
  const label = (s) => String(s ?? "").split(".")[0].toLowerCase();
  return [...new Set([...hostNames(machine), label(host), ...nodes.flatMap((n) => [label(n?.DNSName), label(n?.HostName)])].filter(Boolean))];
}

/** A name's words, however they are spaced or marked: "Sam's MacBook Pro" and sams-macbook-pro have the same three. */
const words = (s) => s.normalize("NFD").replace(/[\p{M}'’]/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether words of `name` spell `host`, however they are joined. */
function spells(name, host) {
  const said = words(name), h = words(host).join("");
  return said.some((_, i) => said.slice(i).some((_, n) => said.slice(i, i + n + 1).join("") === h));
}

/** Why `name` can't be this computer's, in words for the person, or "" when it can. `network`: networkNames'. */
export function nameProblem(name, machine, network) {
  if (!name) return "Give this computer a name";
  if (name.length > MOST) return `Keep the name to ${MOST} characters`;
  if (!nameOf(name)) return "Use letters, numbers, spaces and dashes only: a name, not an address";
  const hit = checker({ names: machineNames(machine), hosts: network })(name)[0];
  if (hit?.kind === "host" || network.some((h) => spells(name, h))) return `“${hit?.kind === "host" ? hit.found : name}” is a name on your network, and those stay out of the repo. Pick another`;
  // one word of a host name gives it away too: omen, for omen-laptop
  if (network.some((h) => words(h).includes(words(name).join("")))) return `“${name}” is part of a name on your network, and those stay out of the repo. Pick another`;
  return !hit ? "" : `“${name}” holds something Ringmaster keeps out of the repo. Pick another`;
}

/** A plain name to offer: what kind of computer it is, numbered when `used` (usedNames') has that one, and never a name on
 *  the network. */
export function suggestion(machine, network, { platform = process.platform, battery = hasBattery, used = [] } = {}) {
  const kind = platform === "darwin" ? "mac" : battery() ? "laptop" : "desktop";
  const taken = new Set(used.map((n) => n.toLowerCase()));
  return [kind, `${kind} 2`, `${kind} 3`, "main computer", "home base"].find((n) => !taken.has(n) && !nameProblem(n, machine, network)) ?? "";
}
const hasBattery = () => { try { return fs.readdirSync("/sys/class/power_supply").some((n) => n.startsWith("BAT")); } catch { return false; } };

/** The project config in `root`, or null when it has none, or not as a plain file of its own (a repo's files are anyone's). */
function config(root) {
  const dir = path.join(root, ".ringmaster"), file = path.join(dir, "config.json");
  try {
    if (!fs.lstatSync(dir).isDirectory()) return null;
    const s = fs.lstatSync(file);
    return s.isFile() && s.size <= 1e5 ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  } catch { return null; }
}

/** The computer the settings in the repo at `root` name, or null. */
export const recorded = (root) => nameOf(config(root)?.computer);

/** The computers named by the repos in `folder` and this machine's projects: with no name of its own yet, others' names. */
export function usedNames(machine, folder) {
  let inside = [];
  try { inside = fs.readdirSync(folder).map((f) => path.join(folder, f)); } catch {}
  const roots = [...(Array.isArray(machine?.projects) ? machine.projects : []), ...inside];
  return [...new Set(roots.filter((r) => typeof r === "string").map(recorded).filter(Boolean))];
}

/** Whether a name can be added to the settings in the repo at `root`: none yet, or a plain file of its own. */
export const canRecord = (root) => !fs.existsSync(path.join(root, ".ringmaster/config.json")) || config(root) !== null;

/** The name of the other computer the repo at `root` runs on, or null: no name saved, this computer's own name, or a
 *  project of this computer's already (`machine`: its settings). */
export function runsOn(root, machine) {
  const name = recorded(root), real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  if (!name || name.toLowerCase() === chosen(machine)?.toLowerCase()) return null;
  return (Array.isArray(machine?.projects) ? machine.projects : []).some((p) => real(p) === real(root)) ? null : name;
}

/** What commits a new project's settings, and only them, so another computer sees the name. */
export const commitCommand = (root, home = os.homedir()) =>
  `cd ${shPath(root, home)} && git add .ringmaster/config.json && git commit -m "Set up Ringmaster" .ringmaster/config.json`;
