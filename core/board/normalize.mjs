// Reads the board file (team-status.json) and repairs, in memory only, the fields a hand edit gets wrong, so one bad
// field never takes the board down. The file is never rewritten. Each distinct problem is logged once.
import { readJson } from "../queue-lib.mjs";

const logged = new Set();
const note = (file, msg) => { const k = file + "|" + msg; if (!logged.has(k)) { logged.add(k); console.error(`board: ${file}: ${msg}`); } };

/** The board file as { people, done, ...rest }, with done a list of strings, each person with a string `who` and `next` a list. */
export function readBoard(file) {
  const raw = readJson(file, {});
  const b = { ...(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) };
  if (!Array.isArray(b.people)) b.people = [];
  if (!Array.isArray(b.done)) b.done = [];
  b.done = b.done.flatMap((d, i) => {
    if (typeof d === "string") return [d];
    if (d && typeof d.text === "string") { note(file, `done[${i}] is an object; using its text`); return [d.text]; }
    note(file, `done[${i}] isn't a string and has no text; dropped`);
    return [];
  });
  b.people = b.people.flatMap((p, i) => {
    if (!p || typeof p.who !== "string") { note(file, `people[${i}] has no string who; dropped`); return []; }
    if (p.next === undefined || Array.isArray(p.next)) return [p];
    const { next, ...rest } = p;
    if (typeof next === "string" && next.trim()) { note(file, `${p.who}: next is a string; made a one-item list`); return [{ ...rest, next: [next] }]; }
    note(file, `${p.who}: next isn't a list; dropped`);
    return [rest];
  });
  return b;
}
