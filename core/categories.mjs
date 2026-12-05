// The queued requests' categories (T213): every queued card gets one, set by the PM (`ringmaster next add --category`,
// `ringmaster next category <id> <name>`) or by the designer from the card's label on the board; it carries from next.json
// to taken.json and onto the merge's repair event, so the release snapshot counts per category (core/metrics.mjs). Not
// the done line's kind (feature/fix/breaking, for the release notes): the request's type, for the metrics.
//
// The starting set is here; a category added later (`ringmaster next category --new <name> "<meaning>"`) is kept in the
// data folder's categories.json as [{ name, meaning, at }], after these.
import { readJson, writeJson } from "./queue-lib.mjs";

/** The starting set, in the order they're offered. */
export const CATEGORIES = [
  { name: "feature", meaning: "new behaviour" },
  { name: "fix", meaning: "something broken" },
  { name: "polish", meaning: "a visual or motion refinement of something that works" },
  { name: "harness", meaning: "how the team and PM work: core, doorbell, playbook" },
  { name: "research", meaning: "a report, no code" },
];
/** What the metrics count a card with no category as (an older card); never a category itself. */
export const UNCATEGORISED = "uncategorised";
const NAME = /^[a-z][a-z0-9-]{1,23}$/;

/** The added categories' file in data folder `dataDir`. */
export const categoriesFile = (dataDir) => `${dataDir}/categories.json`;

/** Every category, the starting set then the added ones: [{ name, meaning }]. A broken file adds none. */
export function readCategories(dataDir) {
  const added = readJson(categoriesFile(dataDir), []);
  const more = (Array.isArray(added) ? added : []).filter(c => NAME.test(c?.name ?? "") && !CATEGORIES.some(d => d.name === c.name)).map(c => ({ name: c.name, meaning: String(c.meaning ?? "") }));
  return [...CATEGORIES, ...more];
}

/** The category in `list` that `name` names, whatever its case, or null. */
export function categoryNamed(list, name) {
  const n = String(name ?? "").trim().toLowerCase();
  return list.some(c => c.name === n) ? n : null;
}

/** The names, as a command's placeholder: "feature|fix|polish|harness|research". */
export const namesOf = (list) => list.map(c => c.name).join("|");

/** Adds category `name` meaning `meaning` to data folder `dataDir`. Throws on a name that isn't one (lower case, a word
 *  or words joined by "-") or is known already, or an empty meaning. Returns the new list. */
export function addCategory(dataDir, name, meaning) {
  const n = String(name ?? "").trim(), m = String(meaning ?? "").trim();
  const list = readCategories(dataDir);
  if (list.some(c => c.name === n.toLowerCase())) throw new Error(`${n.toLowerCase()} is a category already`);
  if (!NAME.test(n) || n === UNCATEGORISED) throw new Error(`a category is one lower-case word (or words joined by "-"), 2 to 24 characters, not ${JSON.stringify(n)}`);
  if (!m) throw new Error(`${n} needs its meaning: ringmaster next category --new ${n} "<what it covers>"`);
  const added = readJson(categoriesFile(dataDir), []);
  writeJson(categoriesFile(dataDir), [...(Array.isArray(added) ? added : []), { name: n, meaning: m, at: new Date().toISOString() }]);
  return readCategories(dataDir);
}

/** The board's guess at a card's category from its words (T465): set when the designer queues a card, so the PM's
 *  no-category check doesn't fire seconds later. The card carries `categoryBy: "board"` beside it, so the doorbell still
 *  rings its queue line (a category the PM or designer set reads as seen) and the PM can change it. Plain words, first
 *  match: research, harness, fix, polish; else feature. */
const GUESSES = [
  ["research", /^\s*study:|\b(study|research|investigate|explore|compare|assess|report on)\b/i],
  ["harness", /\b(harness|playbook|doorbell|stop guard|tool guard|pm\.md)\b/i],
  ["fix", /\b(fix|fixes|bug|broken|breaks|crash(es)?|wrong|fails?|failing|error|regression|doesn'?t work|isn'?t working)\b/i],
  ["polish", /\b(polish|tweak|align(ed|ment)?|spacing|padding|margin|colou?rs?|font|typography|animation|motion|smoother|nudge)\b/i],
];
export function guessCategory(text) {
  const t = String(text ?? "");
  return GUESSES.find(([, re]) => re.test(t))?.[0] ?? "feature";
}
