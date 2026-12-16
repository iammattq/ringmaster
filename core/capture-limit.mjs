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

// Each metrics event has a corresponding inbox answer carrying its text. Match
// newest first, consuming each answer once even for repeated returns to one member.
function backTexts(data, backs) {
  const inboxes = new Map();
  return backs.reverse().map(({ member, branch }) => {
    if (!member || !/^[\w.-]+$/.test(member)) return "";
    if (!inboxes.has(member)) {
      let lines = "";
      try { lines = fs.readFileSync(path.join(data, "inbox", member + ".jsonl"), "utf8"); } catch {}
      const answers = new Map();
      for (const line of lines.split("\n")) {
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (!m?.back || m.notice) continue;
        if (!answers.has(m.branch)) answers.set(m.branch, []);
        answers.get(m.branch).push(m.text);
      }
      inboxes.set(member, answers);
    }
    return inboxes.get(member).get(branch)?.pop() ?? "";
  }).reverse();
}

const setting = text => /^Captures:[ \t]*(\d+)\b(?:[ \t]+\((D[\w-]+)\))?/im.exec(text);

export function captureLimit(card, data = DATA) {
  if (!card) return { limit: 24, publishLimit: 24 };
  card = canonical(card);
  const { file, item } = cardInfo(data, card);
  const brief = file ? fs.readFileSync(file, "utf8") : "";
  const title = /^#[ \t]*(?:[a-z]{1,4}\d+[a-z]?:[ \t]*)?(.+)$/im.exec(brief)?.[1];
  if (["research", "study"].includes(item?.category) || /^Study:/i.test(title) || /^Study:/i.test(item?.text))
    return { study: true };
  const backs = readEvents(data).filter(e => e.kind === "back" && !e.notice && (e.code || branchCodes(e.branch)[0]) === card);
  const first = setting(brief);
  const limits = [Number(first?.[1] ?? 24), ...backTexts(data, backs).map(text => Number(setting(text)?.[1] ?? 8))];
  const max = Math.max(...limits);
  if (max > 48 && !(first?.[2] && max <= limits[0] &&
      readLedger(path.join(data, "decided.md")).some(s => s.entries.some(e => e.id === first[2])))) {
    throw new Error(`Captures: ${max} exceeds 48. The brief needs the designer's decision ID from the project ledger, e.g. Captures: ${max} (D-…)`);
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

export function startCapture(card, folder, state) {
  const { study, limit, round } = captureLimit(card);
  if (study) return () => "study: no picture limit";
  const before = card ? pictures(folder) : new Map();
  return (synced) => {
    const files = pictures(folder);
    if (!card) return checkPictures(files.size, limit);
    // Record each new or replaced picture. A later job can see deletions even
    // when the pruned folder belongs to a different job in the same round.
    const dir = path.join(state, "captures");
    fs.mkdirSync(dir, { recursive: true });
    const tally = path.join(dir, encodeURIComponent(card) + "-" + round + ".jsonl");
    // rsync --checksum replaces files by rename and can update timestamps alone
    // on unchanged files. A local job can instead overwrite an inode in place.
    const field = synced ? "ino" : "ctimeMs";
    const changed = [...files.keys()].filter(f => before.get(f)?.[field] !== files.get(f)[field]);
    const recreated = changed.filter(f => !before.has(f));
    fs.appendFileSync(tally, JSON.stringify({ added: changed, removed: recreated }) + "\n");
    const live = new Map();
    for (const line of fs.readFileSync(tally, "utf8").trim().split("\n")) {
      const { added, removed } = JSON.parse(line);
      for (const f of removed ?? []) live.delete(f);
      for (const f of added ?? []) live.set(f, (live.get(f) ?? 0) + 1);
    }
    const removed = [];
    let total = 0;
    for (const [f, count] of live) {
      if (fs.existsSync(f)) total += count;
      else removed.push(f);
    }
    if (removed.length) fs.appendFileSync(tally, JSON.stringify({ removed }) + "\n");
    return checkPictures(total, limit);
  };
}

/** Whether a card is a study (T400): its brief's title line, or its card's text, says study or studies. */
export const isStudy = ({ brief = "", card = "" } = {}) => {
  const title = String(brief).split("\n").find(l => /^\s*#/.test(l)) ?? "";
  return /\bstud(y|ies)\b/i.test(title) || /\bstud(y|ies)\b/i.test(String(card));
};
