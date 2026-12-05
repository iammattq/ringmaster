#!/usr/bin/env node
// The designer approves each review send-back (T462, D-reviewgate A), in a project whose .ringmaster/config.json says
// `"reviewApproval": true` (absent = off; on for one project only for now).
//
//   ringmaster review-ask <card> <review file>   posts the decide "<card>: send back?" (id D-<card>sb<n>, the n-th for
//        the card) whose body is the review's blocking findings, with the options "Send it back: <fixes in brief>",
//        "Merge as is, gaps listed" and "Stop", rec the first. It goes through `ringmaster ask` (core/ask.mjs), so every
//        check a decide gets applies: a finding in the team's own words is refused there; put it in plain words in the
//        file and ask again. Its feature is "<card> review", so ask's turned-down check (T202) weighs only this card's
//        earlier answers: after a Stop on it, `--meets "<D-id>: <how>"` (passed through) says how this round differs.
//   ringmaster review-ask --dry-run              each registered project and whether its send-backs would wait on the designer
//
// The review file is the reviewer's answer (playbook/reviewer.md): its "Defects:" list are the blocking findings, each
// "- <where>: <what is wrong> → <what to do>"; the "→" parts make the option's brief. A file with no Defects: list
// stands whole as the findings. "Defects: none" or "Verdict: pass" is refused: nothing to send back.
// The designer reads the findings, so (T462 round 2) each one's leading location ("core/x.mjs:12:", "board.png:") is
// dropped, and a finding or fix that still names code (a path or file name, file:line, a camelCase or snake_case name, a
// call, a flag, backticks: codeIn) is refused, naming the line, for the PM to rewrite in the file. The card is given as
// its code ("t90" reads T90; anything else is refused), and the title carries its plain name from its brief's heading.
//
// The gate (core/reply.mjs): with the switch on, `ringmaster reply --back` with --why review (the default) or pictures
// is refused unless the card's latest send-back decide is answered "Send it back…" and no send-back has used it yet.
// The answer is read where it stands: on the board (decisions-answers.json, the item still on the queue) or in the
// ledger (decided.md) once `ringmaster answer` has taken it. A use is the `approval` on the back event (the metrics log,
// T179), so one approval covers one send-back, and a refused send-back records nothing, so the send-back count moves only
// on an approved one. --why conflict (a rebase), checks (tests red) and designer (the designer's own Needs work) are not
// review judgments and aren't gated (the PM, 2026-12-05).
// "Merge as is, gaps listed" leaves the card for its normal merge decide, with the gaps listed; "Stop" closes nothing by
// itself: like any answer but the board's routine words, both reach the PM (doorbell/hooks/routine.ts acts on none of them).
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ANSWERS, CONFIG, DATA, LEDGER, MACHINE, PROJECT, QUEUE, needProject, projectPaths } from "./paths.mjs";
import { readLedger } from "./ledger.mjs";
import { isMain, readJson } from "./queue-lib.mjs";
import { readEvents } from "./metrics-events.mjs";
import { CARD_ID, briefOf } from "./card-chat.mjs";

/** The send-back kinds the designer approves: the reviewer's findings, on the code or on the pictures. */
export const GATED_WHY = ["review", "pictures"];
export const SEND = "Send it back", MERGE_AS_IS = "Merge as is, gaps listed", STOP = "Stop";

/** Whether a project's config turns the gate on. */
export const gateOn = (config) => config?.reviewApproval === true;

/** A send-back decide's id for `card`'s `n`-th one, and the n it carries (null when `id` isn't one of `card`'s). */
export const decideId = (card, n) => `D-${card}sb${n}`;
const nOf = (card, id) => { const m = new RegExp(`^D-${card.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}sb(\\d+)$`).exec(String(id ?? "")); return m ? Number(m[1]) : null; };

/** `card`'s send-back decides, oldest first: { id, n, answer } — answer is the designer's words ("" when not answered),
 *  from the ledger once answered there, else the board's answer to the open item. */
export function sendBackDecides(card, { queue = {}, answers = {}, ledger = [] } = {}) {
  const found = new Map();
  for (const s of ledger) for (const e of s.entries ?? []) { const n = nOf(card, e.id); if (n !== null) found.set(e.id, { id: e.id, n, answer: String(e.answer ?? "") }); }
  for (const d of Array.isArray(queue?.decide) ? queue.decide : []) {
    const n = nOf(card, d?.id);
    if (n !== null && !found.has(d.id)) found.set(d.id, { id: d.id, n, answer: String(answers?.[d.id] ?? "").trim() });
  }
  return [...found.values()].sort((a, b) => a.n - b.n);
}

/** The send-back decide ids the PM's send-backs have used (the back events' `approval`). */
export const usedApprovals = (events = []) => new Set(events.filter(e => e?.kind === "back" && e.approval).map(e => e.approval));

/**
 * Whether a send-back on `card` may go: { ok: true, id } names the approval it uses; { ok: false, why } says why not, in
 * the words reply prints. `why` is the send-back's --why (review when none): only GATED_WHY are gated.
 */
export function approval(card, { why = "review", config = {}, queue, answers, ledger, events = [] } = {}) {
  if (!gateOn(config) || !GATED_WHY.includes(why)) return { ok: true, id: null };
  const refuse = (more) => ({ ok: false, why: `${card ?? "this card"}: the designer hasn't approved this send-back; run ringmaster review-ask ${card ?? "<card>"} <review file>. ${more} Nothing recorded.` });
  if (!card) return refuse("No card is known for it (its branch names no code): name it with --branch.");
  const all = sendBackDecides(card, { queue, answers, ledger });
  const latest = all.at(-1);
  if (!latest) return refuse(`No send-back decide is on record for ${card}.`);
  if (!latest.answer) return refuse(`${latest.id} isn't answered yet.`);
  if (!/^send it back\b/i.test(latest.answer)) return refuse(`${latest.id} was answered "${latest.answer.slice(0, 80)}", not "${SEND}…".`);
  if (usedApprovals(events).has(latest.id)) return refuse(`${latest.id}'s approval was used by an earlier send-back: each covers one.`);
  return { ok: true, id: latest.id };
}

/** The review's blocking findings: { findings: [what], fixes: [what to do] }, or { pass: true } for a review that sends
 *  nothing back. */
export function readReview(text) {
  const t = String(text ?? "").replace(/\r/g, "");
  const defects = /^\s*Defects:[ \t]*(.*)$/im.exec(t);
  if (defects && /^none\b/i.test(defects[1].trim())) return { pass: true };
  if (!defects && /^\s*Verdict:\s*pass\b/im.test(t)) return { pass: true };
  let items;
  if (defects) {
    items = [];
    for (const line of t.slice(defects.index + defects[0].length).split("\n")) {
      if (/^\s*[-*]\s+/.test(line)) items.push(line.replace(/^\s*[-*]\s+/, "").trim());
      else if (/^\s+\S/.test(line) && items.length) items[items.length - 1] += " " + line.trim();
      else if (line.trim() && !/^\s/.test(line)) break; // the next section (Pictures:, Checked:)
    }
    if (defects[1].trim()) items.unshift(defects[1].trim());
  } else items = [t.trim()].filter(Boolean);
  if (!items.length) return { pass: true };
  const split = items.map(i => { const [what, ...to] = i.split("→"); return { what: plain(what), to: plain(to.join("→")) }; });
  return { findings: split.map(x => (x.to ? `${x.what}. Fix: ${x.to}` : x.what)), fixes: split.map(x => x.to).filter(Boolean) };
}

/** A finding without the reviewer's leading location ("core/x.mjs:12: …", "board.png: …"): the designer reads words. */
const plain = (s) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim(), m = /^(\S+?):\s+/.exec(t);
  return (m && /[/\\]|\.\w{1,5}$|:\d+(?:[-–]\d+)?$/.test(m[1]) ? t.slice(m[0].length) : t).replace(/[\s,;.]+$/, "");
};
/** What in `s` is still code, not plain words, or "": a path or file name, file:line, a camelCase or snake_case name,
 *  a call, a flag or backticks. The designer can't act on those (T462 round 2); T223's word list catches only a few. */
export function codeIn(s) {
  const t = String(s ?? "").replace(/\b(?:macOS|iPadOS|iOS)\b/g, "");
  const m = /`[^`]*`?|(?:^|\s)\/?[\w.-]+(?:\/[\w.-]+){2,}|\b[\w.-]+\/[\w.-]+\.\w{1,5}\b|\b[\w-]+\.(?:mjs|cjs|jsx?|tsx?|json|md|css|scss|html|sh|py|ya?ml|png|svg|jpe?g)\b|\b[A-Za-z][\w.-]*:\d+\b|\b[a-z]{2,}[A-Z]\w*|\b[A-Za-z0-9]+_[A-Za-z0-9_]+\b|\b\w+\(\)|(?:^|\s)--[a-z][\w-]*/.exec(t);
  return m ? m[0].trim() : "";
}
/** The first finding or fix still in code words: { line, code }, or null. */
export function notPlain({ findings = [], fixes = [] }) {
  for (const line of [...findings, ...fixes]) { const code = codeIn(line); if (code) return { line, code }; }
  return null;
}

/** `s` cut to `n` characters at a word boundary, "…" marking the cut. */
const brief = (s, n) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1), sp = cut.lastIndexOf(" ");
  return (sp > n / 2 ? cut.slice(0, sp) : cut).replace(/[\s,;:.]+$/, "") + "…";
};
/** A card given as "t90" or "T90" in the form the board's codes take ("T90", "T57m"), or "" when it isn't one. */
export const cardCode = (s) => { const c = String(s ?? "").replace(/^[a-z]+/, x => x.toUpperCase()); return CARD_ID.test(c) ? c : ""; };
/** The card's name in plain words, from its brief's heading ("# T90: the fold" reads "the fold"), or "". */
export function cardName(p, card) {
  const h = /^#\s+(.+)$/m.exec(briefOf(p, card)?.text ?? "")?.[1] ?? "";
  return brief(h.replace(/^(?:[A-Z]{1,4}\d+[a-z]?(?:\s*[,+&]\s*)?)+\s*[:.-]\s*/, "").trim(), 60);
}

/** The decide `ringmaster ask` takes for `card`'s `n`-th send-back. */
export function askItem(card, n, { findings, fixes }, name = "") {
  const send = `${SEND}: ${brief((fixes.length ? fixes : findings).join("; ").replace(/\s+/g, " "), 160)}`;
  return {
    id: decideId(card, n), feature: `${card} review`, title: `${card}${name ? ` ${name}` : ""}: send back?`,
    q: `The review of ${card} wants it sent back for:\n${findings.map(f => `- ${f}`).join("\n")}\n\n"${SEND}" sends it to the engineer to fix these; "${MERGE_AS_IS}" puts it up for merge with these gaps named; "${STOP}" stops here and I come back to you.`,
    options: [send, MERGE_AS_IS, STOP], rec: send,
    newBecause: `review round ${n} on ${card}: you approve each send-back (D-reviewgate)`,
  };
}

/** Each registered project with the gate's state, read from its own config; a folder that's gone is listed as missing. */
export function dryRun(projects = MACHINE.projects ?? []) {
  return projects.map(p => { if (!fs.existsSync(p)) return { project: p, name: path.basename(p), missing: true, gated: false }; const P = projectPaths(p); return { project: p, name: P.name, gated: gateOn(P.config) }; });
}

/** The gate's verdict in this project, from its files: none read when the switch is off or the send-back isn't gated. */
export const approvalHere = (card, why) => (!gateOn(CONFIG) || !GATED_WHY.includes(why) ? { ok: true, id: null }
  : approval(card, { why, config: CONFIG, queue: readJson(QUEUE, {}), answers: readJson(ANSWERS, {}), ledger: readLedger(LEDGER), events: readEvents(DATA) }));

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--dry-run") {
    const rows = dryRun();
    for (const r of rows) console.log(`${r.missing ? "missing" : r.gated ? "gates  " : "off    "} ${r.name}  ${r.project}`);
    console.log(rows.some(r => r.gated) ? `Send-backs wait on the designer in: ${rows.filter(r => r.gated).map(r => r.name).join(", ")}.` : "No registered project gates its send-backs.");
    process.exit(0);
  }
  needProject();
  const mi = args.indexOf("--meets");
  const meets = mi >= 0 ? args.splice(mi, 2)[1] : undefined;
  const [given, file] = args, card = cardCode(given);
  if (given && !card) { console.error(`ringmaster review-ask: "${given}" isn't a card's code (T90, T57m)`); process.exit(2); }
  if (!card || !file || args.length > 2) { console.error('usage: ringmaster review-ask <card> <review file> [--meets "<D-id>: <how>"]  |  ringmaster review-ask --dry-run'); process.exit(2); }
  if (!gateOn(CONFIG)) console.log(`Note: this project's send-backs don't wait on the designer ("reviewApproval" is off in .ringmaster/config.json); asking anyway.`);
  let text;
  try { text = fs.readFileSync(path.resolve(file), "utf8"); } catch (e) { console.error(`ringmaster review-ask: can't read ${file} (${e.code ?? e.message})`); process.exit(1); }
  const review = readReview(text);
  if (review.pass) { console.error(`ringmaster review-ask: ${file} passes the work (Defects: none, or Verdict: pass): nothing to send back. Put it up for merge instead.`); process.exit(1); }
  const code = notPlain(review);
  if (code) { console.error(`ringmaster review-ask: the designer reads these findings, and one still says "${code.code}", which is code, not plain words:\n  ${code.line}\nRewrite it in ${file} as what the designer would see or notice (what goes wrong, and what the fix does), then ask again. Nothing asked.`); process.exit(1); }
  const before = sendBackDecides(card, { queue: readJson(QUEUE, {}), answers: readJson(ANSWERS, {}), ledger: readLedger(LEDGER) });
  const open = before.find(d => !d.answer);
  if (open) { console.error(`ringmaster review-ask: ${open.id} is still waiting on the designer for ${card}: withdraw it (ringmaster withdraw ${open.id}) or wait for its answer.`); process.exit(1); }
  const item = askItem(card, (before.at(-1)?.n ?? 0) + 1, review, cardName(projectPaths(PROJECT), card));
  if (meets) item.meets = meets;
  const r = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), "ask.mjs"), JSON.stringify(item)], { stdio: "inherit" });
  if (r.status === 0) console.log(`When the designer answers "${SEND}…", run ringmaster reply --back <member> "<the fixes>": that answer covers one send-back. "${MERGE_AS_IS}": post the card's merge decide with the gaps named. "${STOP}": the card waits for what the designer says next.`);
  process.exit(r.status ?? 1);
}
