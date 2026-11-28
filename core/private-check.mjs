// The private-names check (T249, T304): the public copy names no project but levain and ringmaster. The names are
// every project the machine config registers (its config name, its folder's name and its PM's name without "pm-") and
// the machine config's `privateNames` (kept there, off the public repo). `ringmaster release publish` runs it on the
// snapshot and the notes before anything is pushed; one function, `findNames`, for any other check to call.
import fs from "node:fs";
import path from "node:path";
import { projectPaths } from "./paths.mjs";

/** Names that may appear in public (T249). */
export const ALLOWED = /levain|ringmaster/i;

/** The private names to look for: each project's name, its folder's name and its PM's name without "pm-" (`projects`:
 *  [{ name, project, pmName }], as projectPaths gives them), and `extra`; those ALLOWED left out, each once. */
export function privateNames(projects = [], extra = []) {
  const all = [...projects.flatMap(p => [p.name, p.project ? path.basename(p.project) : "", String(p.pmName ?? "").replace(/^pm-/, "")]), ...extra];
  return [...new Set(all.map(n => String(n ?? "").trim().toLowerCase()).filter(n => n && !ALLOWED.test(n)))];
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** One regex for the names, any case, words joined by "-", "_", ".", a space or nothing ("sample-game", "sample game",
 *  "SampleGame"); null for no names. */
export function namesRegex(names) {
  const parts = names.map(n => n.split(/[-_ .]+/).filter(Boolean).map(esc).join("[-_ .]?")).filter(Boolean);
  return parts.length ? new RegExp(parts.join("|"), "i") : null;
}

/** Whether a file's contents are binary: a NUL in its first 8 KB. */
export const isBinary = (buf) => buf.subarray(0, 8192).includes(0);
/** Each private name in folder `dir`'s files (not .git): in a path; on a line of a text file; anywhere in a binary
 *  file's raw bytes (read as latin1, so text in a PNG chunk or EXIF counts); in a link's target; and in `notes`.
 *  [{ file, line, text }], line 0 for a path, a binary file or a link. */
export function findNames(dir, names, notes = "") {
  const re = namesRegex(names), hits = [];
  if (!re) return hits;
  const scan = (file, text) => text.split("\n").forEach((l, i) => { if (re.test(l)) hits.push({ file, line: i + 1, text: l.trim().slice(0, 160) }); });
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = rel ? `${rel}/${e.name}` : e.name;
      if (f === ".git") continue;
      if (re.test(e.name)) hits.push({ file: f, line: 0, text: "(its path)" });
      if (e.isDirectory()) { walk(f); continue; }
      if (e.isSymbolicLink()) {
        const to = fs.readlinkSync(path.join(dir, f));
        if (re.test(to)) hits.push({ file: f, line: 0, text: `(its link target: ${to.slice(0, 160)})` });
        continue;
      }
      if (!e.isFile()) continue;
      const buf = fs.readFileSync(path.join(dir, f));
      if (!isBinary(buf)) { scan(f, buf.toString("utf8")); continue; }
      const m = re.exec(buf.toString("latin1"));
      if (m) hits.push({ file: f, line: 0, text: `(binary: "${m[0]}" at byte ${m.index})` });
    }
  };
  walk("");
  scan("(the release notes)", notes);
  return hits;
}

/** The private names for machine config `machine` ({ projects?: string[], privateNames?: string[] }). */
export const machineNames = (machine) => privateNames((machine?.projects ?? []).map(d => projectPaths(d)), machine?.privateNames ?? []);
