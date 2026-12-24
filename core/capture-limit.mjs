// T745. Capture jobs share a card's round. Publication checks just the page being copied.
import fs from "node:fs";
import path from "node:path";
import { DATA, PROJECT, STATE } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { readLedger } from "./ledger.mjs";
import { readEvents } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { briefCodes, leadingCodes } from "./board/progress.mjs";

const canonical = id => id.replace(/^t(\d+)([a-z]?)$/i, (_, n, suffix) => "T" + n + suffix.toLowerCase());

function cardInfo(data, id) {
  // Keep this lookup independent of self-review: it imports tiers and pool,
  // which awaits card-chat (and hence previews and this module) during a pick.
  const tasks = path.join(data, "tasks");
  let file = null;
  try {
    const name = fs.readdirSync(tasks).find(n => n.startsWith(id + "-") && n.endsWith(".md"));
    if (name) file = path.join(tasks, name);
  } catch { /* A card can have no tasks folder yet. */ }
  const item = ["next.json", "taken.json"].flatMap(f => readJson(path.join(data, f), []))
    .find(c => c?.id === id);
  return { file, item };
}

export function captureCard({ card, branch, label, top }, data = DATA, state = STATE) {
  const fromBranch = branchCodes(branch)[0];
  const fromLabel = branchCodes(label)[0] || /(?:^|[^a-z0-9])(t\d+[a-z]?)(?![a-z0-9])/i.exec(label)?.[1];
  if (card !== undefined) {
    const id = canonical(card);
    for (const named of [fromBranch, fromLabel]) {
      if (named && canonical(named) !== id) throw new Error(`--card ${id} disagrees with ${named} in the branch or label`);
    }
    const { file, item } = cardInfo(data, id);
    if (!file && !item) throw new Error(`--card ${id}: unknown card`);
    return id;
  }
  if (fromBranch || fromLabel) return canonical(fromBranch || fromLabel);
  if (!top) return "";
  const person = readJson(path.join(data, "team-status.json"), {}).people?.find(p =>
    p.tree && path.resolve(PROJECT, p.tree) === top);
  if (!person) return "";
  const last = readJson(path.join(state, "sessions.json"), {}).last?.[person.who.split(" ")[0]];
  return briefCodes(last?.task, "")[0] || leadingCodes(person.now ?? "")[0] || "";
}

// The words of each send-back to `card` in `backs` (every card's events), oldest first. An event's words are on an inbox
// answer to its member on its branch, which names its cards since T907. The lines are taken newest first, each used once:
// one with cards gives its words to the newest event left of each, an older one to the newest event left of any card.
// A card gets the text all its cards share and its own held notes, never another card's (T922): reply puts the notes at
// the end of the text, and each card's on the line's cardNotes.
function backTexts(data, card, backs) {
  const texts = new Map(), seen = new Set();
  const cardOf = e => e.code || branchCodes(e.branch)[0], group = e => `${e.member} ${e.branch ?? ""}`;
  const mine = backs.filter(e => cardOf(e) === card);
  for (const { member, branch } of mine) {
    if (!member || !/^[\w.-]+$/.test(member) || seen.has(group({ member, branch }))) continue;
    seen.add(group({ member, branch }));
    let lines = "";
    try { lines = fs.readFileSync(path.join(data, "inbox", member + ".jsonl"), "utf8"); } catch {}
    const answers = lines.split("\n").flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } })
      .filter(m => m?.back && !m.notice && (m.branch ?? "") === (branch ?? ""));
    const left = backs.filter(e => group(e) === group({ member, branch }));
    const take = (is, text) => { const i = left.findLastIndex(is); if (i >= 0) texts.set(left.splice(i, 1)[0], text); };
    for (const { cards, text, cardNotes = {} } of answers.reverse()) {
      const shared = Object.values(cardNotes).reduce((n, notes) => n - notes.length, String(text ?? "").length);
      if (Array.isArray(cards)) for (const c of cards) take(e => cardOf(e) === c, String(text ?? "").slice(0, shared) + (cardNotes[c] ?? ""));
      else take(() => true, text);
    }
  }
  return mine.map(e => texts.get(e) ?? "");
}

const setting = text => /^Captures:[ \t]*(\d+)\b(?:[ \t]+\((D[\w-]+)\))?/im.exec(text);

/** A send-back's round without a Captures: line, and the most a count read from its words can be (more is the designer's). */
const BACK = 8, MOST = 48;
/** Words that say not to take pictures, to the end of their sentence, line or "but" ("don't forget to retake" says to).
 *  After "avoid", "instead of" and the like only an article or two may come before the taking: "avoid flicker and retake 48
 *  frames" asks for them. What they rule out ends at a comma and an order to take too ("rather than retaking all 30, retake the 12"). */
const taking = (end = "") => String.raw`(?:(?:re-?)?(?:tak|shoot|captur)\w*|redo\w*|add\w*)\b.*?(?=[.;](?:\s|$)|\bbut\b${end}|$)`;
const THEN_TAKE = String.raw`|,\s*(?:(?:just|only|then|please|instead)\s+)*(?:(?:re-?)?(?:take|shoot|capture)|redo|add)\b`;
const NOT = String.raw`\b(?:not|never|cannot|(?:do|does|did|should|must|need|ca|wo|would|could)n['’]?t)\s+(?:to\s+)?`;
const NOT_TAKEN = new RegExp([
  String.raw`\b(?:(?:do|should|must|need)(?:\s+not|n['’]?t)|never|no need to|without)\s+(?!(?:just|only|forget|miss|skip|avoid|hesitate|stop|refrain)\b)(?:[a-z]+\s+){0,2}?${taking()}`,
  String.raw`(?:\b(?:instead of|rather than)|(?<!${NOT})\b(?:avoid|skip|stop|refrain from))\s+(?:(?:a|an|any|all|the|another|more|further|doing)\s+){0,2}${taking(THEN_TAKE)}`,
].map(w => `(?:${w})`).join("|"), "gim");
const TAKE_N = /\b(?:(?:re-?)?(?:take|taking|shoot|shooting|capture|capturing)|redo|redoing|add|adding)\b[^,.;\n\d]*\b(\d+)\s+(?:[a-z-]+\s+){0,2}(?:frames|pictures|captures|screenshots)\b/gi;
/** "12 frames of the menu need retaking", "the 12 frames to retake": a few words between, none a "not", "pass" or "but". */
const N_TO_TAKE = /\b(\d+)\s+(?:[a-z-]+\s+){0,2}(?:frames|pictures|captures|screenshots)\s+(?:(?!(?:not|no|never|but|and)\b|pass|\w+n['’]t\b)[\w-]+\s+){0,6}?(?:needs?|must|should|to)\s+(?:be\s+)?(?:re-?(?:tak|sho|captur)|redo)\w*/gi;
/** The pictures a send-back's own words ask for (T887): the different picture files it names, or the "N frames" it says to
 *  take. Only a number after a verb like retake, or before one ("12 frames need retaking"), counts ("the 402 frames" is a width, "all 24 pictures pass" a result), and
 *  one past 48 is left out: that needs a Captures: line with the designer's decision. What it says not to take ("do not
 *  retake 48 frames") is left out too, to the end of that sentence or its "but". */
export function namedPictures(text) {
  text = String(text).replace(NOT_TAKEN, "");
  const files = new Set([...text.matchAll(/[\w@./-]*\w\.(?:png|jpe?g|webp|gif)\b/gi)].map(m => path.basename(m[0]).toLowerCase()));
  const counts = [TAKE_N, N_TO_TAKE].flatMap(re => [...text.matchAll(re)]).map(m => Number(m[1]));
  return Math.max(0, Math.min(files.size, MOST), ...counts.filter(n => n <= MOST));
}

export function captureLimit(card, data = DATA) {
  if (!card) return { limit: 24, publishLimit: 24 };
  card = canonical(card);
  const { file, item } = cardInfo(data, card);
  const brief = file ? fs.readFileSync(file, "utf8") : "";
  const title = /^#[ \t]*(?:[a-z]{1,4}\d+[a-z]?:[ \t]*)?(.+)$/im.exec(brief)?.[1];
  if (["research", "study"].includes(item?.category) || /^Study:/i.test(title) || /^Study:/i.test(item?.text))
    return { study: true };
  const backs = readEvents(data).filter(e => e.kind === "back" && !e.notice);
  const first = setting(brief);
  const limits = [Number(first?.[1] ?? 24), ...backTexts(data, card, backs).map(text => Number(setting(text)?.[1] ?? Math.max(BACK, namedPictures(text))))];
  const max = Math.max(...limits);
  if (max > MOST && !(first?.[2] && max <= limits[0] &&
      readLedger(path.join(data, "decided.md")).some(s => s.entries.some(e => e.id === first[2])))) {
    throw new Error(`Captures: ${max} exceeds ${MOST}. The brief needs the designer's decision ID from the project ledger, e.g. Captures: ${max} (D-…)`);
  }
  return { card, round: limits.length, limit: limits.at(-1), publishLimit: limits.reduce((sum, n) => sum + n, 0) };
}

// No links. A preview also leaves out dotfiles. A reused capture folder can hold untouched
// files from a previous sync. Keep both the inode and change time to identify replacements.
export function pictures(folder, publishing = false, files = new Map()) {
  if (!fs.existsSync(folder)) return files;
  for (const e of fs.readdirSync(folder, { withFileTypes: true })) {
    if (publishing && e.name.startsWith(".")) continue;
    const f = path.join(folder, e.name);
    if (e.isDirectory()) pictures(f, publishing, files);
    else if (e.isFile() && /\.(png|jpe?g|webp|gif)$/i.test(e.name)) files.set(f, publishing ? true : fs.statSync(f));
  }
  return files;
}

export function checkPictures(n, limit) {
  const words = `${n} of ${limit} pictures`;
  if (n > limit) throw new Error(words + ": keep the frames the brief or the send-back names and delete the rest, then publish; a higher limit is the designer's");
  return words;
}

const byName = new Intl.Collator("en", { numeric: true }).compare;

// Past its limit a capture is still good (T774): a warning naming the pictures past it, never a failure. Every
// picture stays in the folder; publishing (checkPictures) is what refuses. `shots` holds each take in order, so a
// frame taken again counts again.
function countShots(shots, limit) {
  const words = `${shots.length} of ${limit} pictures`, n = shots.length - limit;
  if (n <= 0) return { words };
  const shown = f => { const rel = path.relative(process.cwd(), f); return rel.startsWith("..") ? f : rel; };
  // a frame taken again past the limit is the only copy of that frame: named, but not one to leave out
  const kept = new Set(shots.slice(0, limit)), past = [...new Set(shots.slice(limit))];
  const list = (say, files) => files.length ? ` ${say}: ${files.map(shown).join(", ")}.` : "";
  return {
    words: `${words}, ${n} over the limit`,
    warning: `${words}: ${n} over the limit of ${limit}. A warning only: every picture is kept in the folder.` +
      list("Past the limit, so leave them out of a look or study page (a higher limit is the designer's)", past.filter(f => !kept.has(f))) +
      list("Taken again, so counted again", past.filter(f => kept.has(f))),
  };
}

/** Starts a capture's count: the function to call when it ends, giving { words, warning? } (warning: over the limit). */
export function startCapture(card, folder, state) {
  const { study, limit, round } = captureLimit(card);
  if (study) return () => ({ words: "study: no picture limit" });
  const before = card ? pictures(folder) : new Map();
  return (synced) => {
    const files = pictures(folder);
    if (!card) return countShots([...files.keys()].sort(byName), limit);
    // Record each new or replaced picture. A later job can see deletions even
    // when the pruned folder belongs to a different job in the same round.
    const dir = path.join(state, "captures");
    fs.mkdirSync(dir, { recursive: true });
    const tally = path.join(dir, encodeURIComponent(card) + "-" + round + ".jsonl");
    // rsync --checksum replaces files by rename and can update timestamps alone
    // on unchanged files. A local job can instead overwrite an inode in place.
    const field = synced ? "ino" : "ctimeMs";
    const changed = [...files.keys()].filter(f => before.get(f)?.[field] !== files.get(f)[field]).sort(byName);
    const recreated = changed.filter(f => !before.has(f));
    fs.appendFileSync(tally, JSON.stringify({ added: changed, removed: recreated }) + "\n");
    let shots = [];
    for (const line of fs.readFileSync(tally, "utf8").trim().split("\n")) {
      const { added, removed } = JSON.parse(line);
      const gone = new Set(removed);
      shots = shots.filter(f => !gone.has(f)).concat(added ?? []);
    }
    const removed = [...new Set(shots)].filter(f => !fs.existsSync(f));
    if (removed.length) fs.appendFileSync(tally, JSON.stringify({ removed }) + "\n");
    return countShots(shots.filter(f => !removed.includes(f)), limit);
  };
}

/** Whether a card is a study (T400): its brief's title line, or its card's text, says study or studies. */
export const isStudy = ({ brief = "", card = "" } = {}) => {
  const title = String(brief).split("\n").find(l => /^\s*#/.test(l)) ?? "";
  return /\bstud(y|ies)\b/i.test(title) || /\bstud(y|ies)\b/i.test(String(card));
};
