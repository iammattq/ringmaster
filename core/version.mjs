// Which harness version a piece of code runs from, and which is current. `ringmaster sync` puts each version in
// HARNESS/releases/<hash>/ and points HARNESS/current at it; code started from a release keeps running that release's
// files until it restarts, so it can tell when it has fallen behind.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HARNESS } from "./paths.mjs";

/** The release a module runs from (its `import.meta.url`), or null outside a harness copy (a checkout). */
export function ownVersion(metaUrl) {
  try { return /\/releases\/([^/]+)\//.exec(fs.realpathSync(fileURLToPath(metaUrl)))?.[1] ?? null; } catch { return null; }
}

/** The release HARNESS/current points at, or null. */
export function currentVersion(harness = HARNESS) {
  try { return path.basename(fs.readlinkSync(`${harness}/current`)); } catch { return null; }
}
