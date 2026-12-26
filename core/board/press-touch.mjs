// Which presses need a touch of the designer's key, and the board's half of asking for one (T803). The page sends its
// press; when it approves something and keys are registered, the server does nothing yet and sends back what to sign
// (`sign`); the page asks the browser for the passkey's signature and sends the press again with it (`a.signed`). The
// check keeps nothing in between: what was signed must be this very press, asked for in the last ten minutes, its one-time
// number never seen. A touch that failed goes again as `a.unsigned`, its reason: taken in the trial, refused after the
// project's cut-over. core/press-sign.mjs has the signature itself, and what every reader asks.
// The iPhone app signs with a key of its own (T1013). It gets no trial: signed, or finished on the board's page in Safari.
import { approves, lookApproves } from "../stack.mjs";
import { stampOf } from "../merge-heads.mjs";
import { FRESH_MS, KEYS_FILE, cardHash, challengeOf, enforced, keyOf, place, pressPayload, questionHash, spent, titleOf, verifySigned } from "../press-sign.mjs";
import { pressDigest } from "../knowledge-docs.mjs";
import { projectPaths } from "../paths.mjs";
import { readLedger } from "../ledger.mjs";
import { pressedOption, workerOf } from "./options.mjs";
import { createHash } from "node:crypto";

/** Answers that let something through on the review, safety and rounds questions, whatever their question's branch. */
const LETS_THROUGH = /^(one more round|merge with the gaps|merge as is|merge, dismissing|send it back|dismiss)\b/i;
/** Words read as what acts on them reads them (ledger.mjs answerOption): "Merge  as is" is Merge as is. */
const read = (words) => String(words ?? "").replace(/\s+/g, " ").trim();
export const letsThrough = (words) => LETS_THROUGH.test(read(words));
/** What a question's `touch` says an answer to it lets through (T1011), set when it is asked, never guessed from its words:
 *  who does a safety review, which only an answer naming a reviewer says (core/security-review.mjs designerDecide: "No, let
 *  Claude do it" is read as Claude), or a start past a worker's allowance, which all but No and Not now let through
 *  (core/agy-member.mjs answeredDecide). */
export const TOUCHES = ["reviewer", "allowance"];
const NOT_NOW = /^(no|not now)\b/i, REVIEWERS = /\b(claude|opus|sonnet|codex)\b/i;
const CHANGED = "The question has changed since this page showed it: read it again, then answer"; // stack/tray.ts knows it by these words
const ON_THE_PAGE = "This approval needs your key. Nothing was done: finish it on the board’s page in Safari";
/** Why a page says a press comes unsigned. */
export const UNSIGNED = ["cancelled", "no-prompt", "away", "changed"];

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

/** The line to sign for one answer, or null when it approves nothing. `cardOf(id)`: the open card a decide's id names. */
function lineOf(root, q, { id, words }, cardOf) {
  const find = (k) => (q[k] ?? []).find(x => x?.id === id);
  const line = (item, more = {}) => ({ id, title: titleOf(item), words, question: questionHash(item), ...(item.supersedes ? { supersedes: replacedBy(q, item, projectPaths(root).ledger) } : {}), ...more }), said = read(words);
  const run = find("run");
  if (run) return run.auto === "permission" && /^allow\b/i.test(said) ? line(run) : null;
  const look = find("look"), item = find("decide") ?? look;
  if (!item || !said) return null;
  const at = stampOf(item, q), merges = at ? { branch: at.branch, head: at.head } : {};
  if (item === look) return at && lookApproves(said) ? line(item, merges) : null;
  const option = pressedOption(item.options, words) ?? pressedOption(item.options, said), pick = option ? workerOf(option) : {};
  const card = pick.agent ? cardOf(id) : null;
  const approving = letsThrough(said) || (at || item.branch || item.rule) && approves(said, item, root) || item.rule && /^(merge|yes)\b/i.test(said)
    || item.touch === "reviewer" && REVIEWERS.test(said) || item.touch === "allowance" && !NOT_NOW.test(said);
  const rule = item.rule ? pressDigest(projectPaths(root), item, option) : "";
  return approving || pick.agent ? line(item, { ...merges, ...(card ? { card: cardHash(card) } : {}), ...(rule ? { rule } : {}) }) : null;
}

/** What a Submit has to have signed: one line for each answer that approves something, [] when none does. */
export const touchLines = (root, q, answers, cardOf) => answers.flatMap(x => lineOf(root, q, x, cardOf) ?? []);

/**
 * Whether the press may be taken now. `lines`: what it approves (touchLines, or a new card's own); `changed`: the page showed
 * another question than the queue has; the tray's (`a.tray`, T1011) is then refused whole, in the trial too: up to five would
 * go with no touch, one of them unread. One of
 *   { go: true, signed? | unsigned?, lines? }   take it, with its checked signature, or why it has none and what it approves
 *                                       (not when that changed since: the designer read something else)
 *   { sign }                            ask the page for a touch: { payload, challenge, rpId, allow, trial }
 *   { error }                           refused, in plain words
 * `app`: the board's address, for a press from the iPhone app. Its own key alone signs there, and a page's passkey on a page.
 * Then { sign } is { payload, app: true, allow }, and { error, page: true } says the board's page can still take it.
 */
export function touch({ keys, project, a, lines, changed = false, origin, app = "", rows, now = Date.now() }) {
  if (a.tray && changed) return { error: CHANGED };
  if (!lines.length || keys.state === "none") return { go: true };
  if (keys.state !== "ok") return { error: `The board can't check approvals: ${keys.why}. Nothing was done` };
  /** Why `a.signed` isn't this press's, "" when it is. */
  const wrong = () => {
    const v = verifySigned(a.signed, keys), age = v.ok ? now - Date.parse(v.payload.at) : NaN;
    if (!v.ok) return v.why;
    if (v.key.board !== (app || undefined)) return "another kind of key signed it, or another board's";
    if (v.payload.project !== place(project)) return "it was signed for another project";
    if (!(age >= -60_000 && age <= FRESH_MS)) return "it was signed too long ago";
    if (spent(rows, v.payload.nonce)) return "its one-time number was used before";
    return JSON.stringify(v.payload.items) === JSON.stringify(lines) ? "" : "something else was signed";
  };
  const ask = () => pressPayload({ project, items: lines, at: new Date(now).toISOString() });
  if (app) {
    const mine = keys.keys.filter(k => k.board === app);
    if (!mine.length) return { error: ON_THE_PAGE, page: true };
    if (changed) return { error: CHANGED }; // read again in the app: its page in Safari would only say the same
    if (!a.signed) return { sign: { payload: ask(), app: true, allow: mine.map(k => k.id) } };
    const why = wrong();
    if (why) return { error: `The board didn't take this phone's signature: ${why}. Nothing was done: press it again` };
    const { payload, id, signature } = a.signed;
    return { go: true, signed: { payload, id, kind: "app", signature } };
  }
  // confirming is the touch itself (press-open.mjs): it never goes without one
  const must = a.kind === "confirm" || enforced(keys, project, now);
  const without = (unsigned, error) => (must ? { error } : { go: true, unsigned, ...(changed ? {} : { lines }) });
  if (changed) return without("changed", CHANGED);
  if (a.signed) {
    if (!wrong()) {
      const { payload, id, authenticatorData, clientDataJSON, signature } = a.signed;
      return { go: true, signed: { payload, id, authenticatorData, clientDataJSON, signature } };
    }
  } else if (UNSIGNED.includes(a.unsigned)) return without(a.unsigned, "This approval needs a touch of your security key or your phone's passkey, and it didn't get one. Nothing was done: press it again");
  const passkeys = keys.keys.filter(k => k.kind === undefined), mine = passkeys.filter(k => k.origin === origin);
  if (!mine.length) return without("address", `No key is registered for ${origin || "this address"}: ${passkeys.length ? `open the board at ${[...new Set(passkeys.map(k => k.origin))].join(" or ")} to approve` : "make a passkey on the board's page of keys to approve here"}`);
  const payload = ask();
  return { sign: { payload, challenge: challengeOf(payload), rpId: mine[0].rpId, allow: mine.map(k => k.id), trial: !must } };
}

// ---- registering a key: the page at /keys ----

/** How long a new key waits to be saved, and how many do. They are only shown: a key counts once root has saved it. */
const WAIT_MS = 60 * 60_000, MOST_WAITING = 5;
let waiting = [];
const plain = ({ id, name, kind, board, origin, alg, publicKey, key }) => ({ id, name, ...(kind ? { kind, board } : { origin }), alg, publicKey: publicKey ?? key.export({ format: "der", type: "spki" }).toString("base64url") });
/** A key's code. The device that made it works out its own (board/src/passkey.ts codeOf), so one swapped here shows. */
const codeOf = (k) => createHash("sha256").update(`${k.id}.${k.publicKey}`).digest("hex").slice(0, 16).toUpperCase().match(/.{4}/g).join(" ");
/** Keeps a new key for the /keys page to show; "" or why not. `from`: { origin }, the address the page that made it is at, or
 *  { app }, the board's address the iPhone app sent its own to. It is the app's because the app sent it, not because it says so. */
export function newKey(v, { origin, app }, now = Date.now()) {
  const k = { id: v?.id, name: String(v?.name ?? "").trim(), ...(app ? { kind: "app", board: app } : { origin }), alg: v?.alg, publicKey: v?.publicKey };
  if (!/^[\w .-]{1,40}$/.test(k.name)) return "Name the key with up to 40 letters, numbers, spaces, dots or dashes";
  const read = keyOf(k);
  if (typeof read === "string") return `That key can't be used: ${read}`;
  // one waiting is never swapped or pushed out: it may be ticked on the page already
  waiting = waiting.filter(x => now - x.at < WAIT_MS);
  const same = waiting.find(x => x.key.id === k.id);
  if (same) return same.key.publicKey === k.publicKey && same.key.board === k.board ? "" : "Another key waits under that id. Nothing was changed";
  if (waiting.length >= MOST_WAITING) return `${MOST_WAITING} keys wait to be saved already: save the ones you made, then restart the board to drop the rest`;
  waiting.push({ at: now, key: k });
  return "";
}
/** The command that saves `list` as the key file, whole: typed out in full, so nothing of Ringmaster's runs as root. */
export const saveCommand = (list, cutover = {}) => `sudo install -d -m 755 -o root -g root /etc/ringmaster && sudo tee ${KEYS_FILE} >/dev/null <<'EOF' && sudo chmod 644 ${KEYS_FILE}
${JSON.stringify({ keys: list, cutover }, null, 1)}
EOF`;
/** What /keys shows: { state, why?, keys, waiting, command? }. The command saves the waiting keys whose codes are in `save`,
 *  the ones the designer ticked, and none otherwise: anything on this laptop can offer a key. */
export function keysShown(keys, save = [], now = Date.now()) {
  const saved = keys.state === "ok" ? keys.keys.map(plain) : [], show = (k) => ({ id: k.id, name: k.name, origin: k.origin ?? k.board, ...(k.kind ? { app: true } : {}), code: codeOf(k) });
  const fresh = waiting.filter(x => now - x.at < WAIT_MS && !saved.some(k => k.id === x.key.id)).map(x => x.key), ticked = fresh.filter(k => save.includes(codeOf(k)));
  return { state: keys.state, ...(keys.why ? { why: keys.why } : {}), keys: saved.map(show), waiting: fresh.map(show), ...(ticked.length && keys.state !== "bad" ? { command: saveCommand([...saved, ...ticked], keys.cutover) } : {}) };
}
