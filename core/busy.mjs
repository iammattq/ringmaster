// Someone busy on purpose: the project's `busyFiles` (a glob on the file name, e.g. "/tmp/locks/heavy*.who"), lock
// files whose text starts with the name of whoever holds them. The watchdog doesn't flag them as silent, and the
// session clean-up doesn't close them.
import fs from "node:fs";
import path from "node:path";
import { CONFIG } from "./paths.mjs";

/** The files a glob names: `*` only in the file name. */
export function glob(pattern) {
  const dir = path.dirname(pattern), re = new RegExp("^" + path.basename(pattern).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
  try { return fs.readdirSync(dir).filter(f => re.test(f)).map(f => `${dir}/${f}`); } catch { return []; }
}

/** The busy files' texts, e.g. "eng1 suite (pid 1, since 10:00:00)". */
export function busyLabels() {
  return [CONFIG.busyFiles ?? []].flat().flatMap(glob).map(f => { try { return fs.readFileSync(f, "utf8").trim(); } catch { return ""; } }).filter(Boolean);
}

/** The label `name` holds, or null. */
export const busyFor = (name, labels = busyLabels()) => labels.find(l => l.split(/\s/)[0].toLowerCase() === name.toLowerCase()) ?? null;
