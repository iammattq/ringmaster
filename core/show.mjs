#!/usr/bin/env node
// `ringmaster show <id>` (T168): one item on the designer's queue (decisions.json) as JSON, of any kind (decide, look,
// run, or any other list the file holds), found whatever the file's shape: lists under any key, or a list at the top.
// Its answer, if the designer has given one, is said on stderr, so stdout stays the item alone.
import { ANSWERS, QUEUE, needProject } from "./paths.mjs";
import { isMain, readJson } from "./queue-lib.mjs";

/** The item with `id` in queue `q` and the key of the list it's in ("" for a list at the top), or null. */
export function findItem(q, id) {
  const lists = Array.isArray(q) ? [["", q]] : Object.entries(q ?? {}).filter(([, v]) => Array.isArray(v));
  for (const [kind, list] of lists) {
    const item = list.find(x => x && typeof x === "object" && x.id === id);
    if (item) return { kind, item };
  }
  return null;
}

if (isMain(import.meta.url)) {
  const id = process.argv[2];
  if (!id || id.startsWith("-")) { console.error("usage: ringmaster show <id>"); process.exit(2); }
  needProject();
  const q = readJson(QUEUE, null);
  if (!q) { console.error(`ringmaster show: can't read ${QUEUE}`); process.exit(1); }
  const found = findItem(q, id);
  if (!found) { console.error(`ringmaster show: ${id} isn't on the queue`); process.exit(1); }
  console.log(JSON.stringify(found.item, null, 2));
  const said = readJson(ANSWERS, {})?.[id];
  console.error(`${id}: a ${found.kind || "queue"} item; ${said ? `the designer's answer: "${String(said).replace(/\s+/g, " ").trim()}"` : "no answer yet"}`);
}
