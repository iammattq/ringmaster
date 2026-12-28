// What a press on the board lets through (T803), for the check that its question is still the one shown (actions.mjs
// changedSince), and the record of presses. And the board's half of a passkey made at /keys, which lets a new computer join.
import { approves, lookApproves } from "../stack.mjs";
import { stampOf } from "../merge-heads.mjs";
import { KEYS_FILE, keyOf } from "../press-sign.mjs";
import { ASKED_NO, ASKS_GO, REVIEWERS, readLedger } from "../ledger.mjs";
import { pressedOption, workerOf } from "./options.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Answers that let something through on the review, safety and rounds questions, whatever their question's branch. */
const LETS_THROUGH = /^(one more round|merge with the gaps|merge as is|merge, dismissing|send it back|dismiss)\b/i;
/** Words read as what acts on them reads them (ledger.mjs answerOption): "Merge  as is" is Merge as is. */
const read = (words) => String(words ?? "").replace(/\s+/g, " ").trim();
/** Every question the item replaces, its answer being read as theirs too (core/security-review.mjs answerTo): the one it
 *  names, the ones that one replaced, and so on; [] when it names none. Its own name is among them when an earlier question
 *  had it (T949): the ones before that are found through it. */
export function replacedBy(q, item, ledger) {
  if (!item?.supersedes) return [];
  const filed = readLedger(ledger).flatMap(s => s.entries), ids = new Set([String(item.supersedes)]);
  for (const id of ids) { // grows as it goes
    const on = (q.decide ?? []).find(d => d?.id === id)?.supersedes;
    for (const x of [...(on ? [String(on)] : []), ...filed.filter(e => e.supersededBy === id).map(e => e.id)]) ids.add(x);
  }
  return [...ids].sort();
}

/** A digest of a question as the designer read it, the parts a later change to the queue can't alter unseen. */
export const questionHash = (item) => createHash("sha256").update(JSON.stringify(["question", ...["id", "title", "q", "what", "rec", "options", "rule", "branch", "for", "asked", "commands", "member", "supersedes", "sendBack"].map(k => item?.[k] ?? null)])).digest("hex");

/** Whether the answer `words` on item `id` lets something through: a merge, a pick of a worker, an Allow, a rule's words,
 *  another round, a start past a worker's allowance or a reviewer by name. Those two are told by the tests their readers use
 *  (ledger.mjs ASKS_GO, REVIEWERS), as a question doesn't say what it is for: any answer that reader could take counts. */
export function letsThrough(root, q, { id, words }) {
  const find = (k) => (q[k] ?? []).find(x => x?.id === id), said = read(words);
  const run = find("run");
  if (run) return run.auto === "permission" && /^allow\b/i.test(said);
  const look = find("look"), item = find("decide") ?? look;
  if (!item || !said) return false;
  const at = stampOf(item, q);
  if (item === look) return !!at && lookApproves(said);
  const option = pressedOption(item.options, words) ?? pressedOption(item.options, said);
  const goes = [item.title ?? item.q, said].some(t => ASKS_GO.test(String(t ?? ""))) && !ASKED_NO.test(String(words)); // the words as sent: that reader takes "Not  now" as a go
  return goes || Object.values(REVIEWERS).some(name => name.test(said)) || LETS_THROUGH.test(said) || !!(at || item.branch || item.rule) && approves(said, item, root) || !!item.rule && /^(merge|yes)\b/i.test(said) || !!(option && workerOf(option).agent);
}

// ---- the record of presses ----

export const PRESSES = "answer-presses.jsonl";
const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
/** Adds a row to a project's press record: only to a plain file with this one name, as a link would keep it somewhere else.
 *  Rows from before T1085 can have a signature (`signed`) in them; nothing reads it. */
export function addPress(data, row) {
  fs.mkdirSync(data, { recursive: true });
  const fd = fs.openSync(path.join(data, PRESSES), O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o644);
  try {
    const s = fs.fstatSync(fd);
    if (!s.isFile()) throw new Error(`${PRESSES} isn't a plain file`);
    if (s.nlink !== 1) throw new Error(`${PRESSES} has another name too`);
    fs.appendFileSync(fd, JSON.stringify(row) + "\n");
  } finally { fs.closeSync(fd); }
}

// ---- registering a key: the page at /keys ----

/** How long a new key waits to be saved, and how many do. They are only shown: a key counts once root has saved it. */
const WAIT_MS = 60 * 60_000, MOST_WAITING = 5;
let waiting = [];
const plain = ({ id, name, origin, alg, publicKey, key }) => ({ id, name, origin, alg, publicKey: publicKey ?? key.export({ format: "der", type: "spki" }).toString("base64url") });
/** A key's code. The device that made it works out its own (board/src/passkey.ts codeOf), so one swapped here shows. */
const codeOf = (k) => createHash("sha256").update(`${k.id}.${k.publicKey}`).digest("hex").slice(0, 16).toUpperCase().match(/.{4}/g).join(" ");
/** Keeps a new key for the /keys page to show; "" or why not. `origin`: the address the page that made it is at. */
export function newKey(v, origin, now = Date.now()) {
  const k = { id: v?.id, name: String(v?.name ?? "").trim(), origin, alg: v?.alg, publicKey: v?.publicKey };
  if (!/^[\w .-]{1,40}$/.test(k.name)) return "Name the key with up to 40 letters, numbers, spaces, dots or dashes";
  const read = keyOf(k);
  if (typeof read === "string") return `That key can't be used: ${read}`;
  // one waiting is never swapped or pushed out: it may be ticked on the page already
  waiting = waiting.filter(x => now - x.at < WAIT_MS);
  const same = waiting.find(x => x.key.id === k.id);
  if (same) return same.key.publicKey === k.publicKey ? "" : "Another key waits under that id. Nothing was changed";
  if (waiting.length >= MOST_WAITING) return `${MOST_WAITING} keys wait to be saved already: save the ones you made, then restart the board to drop the rest`;
  waiting.push({ at: now, key: k });
  return "";
}
/** The command that saves `list` as the key file, whole: typed out in full, so nothing of Ringmaster's runs as root. */
export const saveCommand = (list) => `sudo install -d -m 755 -o root -g root /etc/ringmaster && sudo tee ${KEYS_FILE} >/dev/null <<'EOF' && sudo chmod 644 ${KEYS_FILE}
${JSON.stringify({ keys: list }, null, 1)}
EOF`;
/** What /keys shows: { state, why?, keys, waiting, command? }. The command saves the waiting keys whose codes are in `save`,
 *  the ones the designer ticked, and none otherwise: anything on this laptop can offer a key. */
export function keysShown(keys, save = [], now = Date.now()) {
  const saved = keys.state === "ok" ? keys.keys.map(plain) : [], show = (k) => ({ id: k.id, name: k.name, origin: k.origin, code: codeOf(k) });
  const fresh = waiting.filter(x => now - x.at < WAIT_MS && !saved.some(k => k.id === x.key.id)).map(x => x.key), ticked = fresh.filter(k => save.includes(codeOf(k)));
  return { state: keys.state, ...(keys.why ? { why: keys.why } : {}), keys: saved.map(show), waiting: fresh.map(show), ...(ticked.length && keys.state !== "bad" ? { command: saveCommand([...saved, ...ticked]) } : {}) };
}
