#!/usr/bin/env node
// The Knowledge documents against the ledger (T865), once a day from the check-in (core/checkin.mjs). It only reports: it
// refuses nothing, and no merge reads it. No model reads anything here, so both checks go by what the files say:
//
// - Uncovered: a decision that still holds and whose ID is nowhere in any document (its rules, or its lists of what it
//   replaced and what adds no rule). A merge's own line, a look's notes, an unknown answer and a superseded decision
//   aren't rules, so they're left out. Listed in the record below, and by `node core/knowledge-check.mjs`; never an item.
// - Disagreeing: a rule rests on decision A (its From), and
//     the ledger says A was replaced by B, or
//     B answered the same question (the same title) differently and neither replaces the other,
//   and the rule doesn't name B. An ID with a note in brackets beside it ("D339 (replaced, but it still holds)") was
//   read by whoever wrote the rule, so it's settled; so is a rule whose new wording is decided already. Two decisions
//   that disagree in meaning alone, under other titles, aren't found: that takes a reader.
//   Each pair is one question in the designer's For you, asked once ever, at most PER_DAY a day.
//
// The record, <data>/knowledge-check.json: { scanned: <iso>, uncovered: [ids], asked: { "<A> <B>": <iso> } }. A project
// with no documents is left alone: nothing is written.
//
//   node core/knowledge-check.mjs             this project: the decisions no document names, and the pairs. Writes nothing
//   node core/knowledge-check.mjs --dry-run   the same as a table, every registered project
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withAnswerLock } from "./answer-lock.mjs";
import { docText, readDocs } from "./knowledge-docs.mjs";
import { isLookNote, isMergeLine, isUnknown, readLedger } from "./ledger.mjs";
import { MACHINE, PROJECT, projectPaths } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

const DAY_MS = 24 * 3600 * 1000;
/** The most questions one day's check puts up; the rest wait for the next day's. */
export const PER_DAY = 3;
const recordFile = (p) => path.join(p.data, "knowledge-check.json");

const words = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** How this check's own questions are named; their answers are about the ledger, so they aren't compared themselves. */
const ASKED = "D-disagree-";
/** The option an answer picked: its words before any notes ("Yes: but only on Fridays" is "yes"). */
const picked = (e) => words(String(e.answer).split(/[:(]/)[0]);

/**
 * What the documents (`documents`, readDocs's; `texts`, each file's whole text) and the ledger's `entries` say of each
 * other: { uncovered: [entry], pairs: [{ a, b, doc, subject, rule, text, why: "replaced" | "same question" }] }, `a` the
 * decision the rule rests on, `b` the other. A pair several rules share is given once, for the first.
 */
export function compare(documents, texts, entries) {
  const named = new Set(texts.flatMap((t) => t.match(/[A-Za-z0-9][A-Za-z0-9-]*/g) ?? []));
  const real = entries.filter((e) => !isLookNote(e) && !isUnknown(e) && !e.id.startsWith(ASKED));
  const live = real.filter((e) => !e.supersededBy);
  const byId = new Map(real.map((e) => [e.id, e]));
  /** What replaced `e` in the end, or null. */
  const last = (e) => {
    const seen = new Set([e.id]);
    let at = byId.get(e.supersededBy);
    while (at?.supersededBy && !seen.has(at.id)) { seen.add(at.id); at = byId.get(at.supersededBy); }
    return at && at.id !== e.id ? at : null;
  };
  const pairs = [], seen = new Set();
  for (const d of documents) for (const r of d.rules) {
    if (r.status) continue;
    const inRule = new Set([...r.from, ...r.used].map((x) => x.id));
    for (const f of r.from) {
      const a = byId.get(f.id);
      if (!a || f.note) continue;
      const others = a.supersededBy ? [last(a)].filter(Boolean).map((b) => ({ b, why: "replaced" }))
        : live.filter((b) => b.id !== a.id && !isMergeLine(b) && words(b.title) === words(a.title) && picked(b) !== picked(a)).map((b) => ({ b, why: "same question" }));
      for (const { b, why } of others) {
        const key = [a.id, b.id].sort().join(" ");
        if (inRule.has(b.id) || seen.has(key)) continue;
        seen.add(key);
        pairs.push({ a, b, doc: d.slug, subject: d.subject, rule: r.name, text: r.text, why });
      }
    }
  }
  return { uncovered: live.filter((e) => !isMergeLine(e) && !named.has(e.id)), pairs };
}

const keyOf = (x) => [x.a.id, x.b.id].sort().join(" ");
/** One pair as a question for the designer. Its id holds no card's code, so the board ties it to no card. */
export function question(x, now = Date.now()) {
  const said = (e) => `${e.date}, “${e.title}”: ${e.answer.length > 300 ? `${e.answer.slice(0, 300)}…` : e.answer}`;
  const [first, second] = x.a.date <= x.b.date ? [x.a, x.b] : [x.b, x.a];
  return {
    id: `${ASKED}${crypto.createHash("sha256").update(keyOf(x)).digest("hex").slice(0, 8)}`,
    title: `Two of your decisions disagree: which holds for “${x.subject}”?`,
    q: `A rule in “${x.subject}” rests on ${x.a === first ? "the first" : "the second"}.\n\n1. ${said(first)}\n2. ${said(second)}\n\nThe rule reads: ${x.text}\n\n${x.why === "replaced" ? "The second is recorded as replacing the first, but the rule wasn't changed." : "They answer the same question, and neither is recorded as replacing the other."} Your answer changes nothing by itself: if the rule's words need to change, you get them to approve.`,
    options: ["The first", "The second", "Both hold"],
    // what the PM acts on; the designer reads the words above
    disagree: { decisions: [first.id, second.id], doc: x.doc, rule: x.rule },
    asked: new Date(now).toISOString(),
  };
}

/** Project `p` read and compared; writes nothing. { documents, unread: [document with an error], uncovered, pairs, error } */
export function check(p) {
  const { ok, documents = [], error = "" } = readDocs(p);
  // a file with an error still names decisions in its text, but one readDocs wouldn't open is never read here either
  const texts = documents.flatMap((d) => { try { return [docText(p, d.slug)]; } catch { return []; } });
  return { documents, unread: documents.filter((d) => d.error), error: ok ? "" : error, ...compare(documents, texts, readLedger(p.ledger).flatMap((s) => s.entries)) };
}

/**
 * The day's check of the project at `root`: its new pairs put on the designer's queue and the record written. At most
 * once a day (the record's `scanned`). Returns { skipped } or { uncovered, pairs, raised: [question] }.
 */
export function run(root, { now = Date.now() } = {}) {
  const p = projectPaths(root), fresh = (rec) => Date.parse(rec?.scanned) > now - DAY_MS;
  if (fresh(readJson(recordFile(p), null))) return { skipped: "checked today" };
  const r = check(p);
  if (r.error) throw new Error(r.error);
  if (!r.documents.length) return { skipped: "no documents" };
  return withAnswerLock(p.queue, () => {
    const rec = readJson(recordFile(p), {}) ?? {}, asked = { ...rec.asked };
    // another check-in was here first
    if (fresh(rec)) return { skipped: "checked today" };
    const q = readJson(p.queue, null);
    if (!q) throw new Error("the queue can't be read");
    const raised = r.pairs.filter((x) => !asked[keyOf(x)]).slice(0, PER_DAY).map((x) => {
      asked[keyOf(x)] = new Date(now).toISOString();
      return question(x, now);
    });
    // the queue first: a stop in between finds the item there tomorrow, by its id, and doesn't put it up twice
    const add = raised.filter((i) => !(q.decide ?? []).some((d) => d.id === i.id));
    if (add.length) writeJson(p.queue, { ...q, decide: [...(q.decide ?? []), ...add] });
    writeJson(recordFile(p), { scanned: new Date(now).toISOString(), uncovered: r.uncovered.map((e) => e.id), asked });
    return { uncovered: r.uncovered, pairs: r.pairs, raised: add };
  });
}

/** The dry run's rows over `projects` (roots). */
export const dryRun = (projects = MACHINE.projects ?? []) => projects.map((root) => {
  if (!fs.existsSync(root)) return { name: path.basename(root), missing: true };
  const p = projectPaths(root), r = check(p);
  return { name: p.name, documents: r.documents.length, unread: r.unread.length, decisions: readLedger(p.ledger).flatMap((s) => s.entries).length, uncovered: r.uncovered.length, pairs: r.pairs, error: r.error };
});

const pairLine = (x) => `${x.a.id} and ${x.b.id} (${x.why}): the rule ${x.rule} in ${x.doc}`;
if (isMain(import.meta.url)) {
  const [arg] = process.argv.slice(2);
  if (arg === "--dry-run") {
    const rows = dryRun();
    console.log("| Project | Documents read | With an error | Ledger lines | Uncovered decisions | Disagreeing pairs |\n|---|---|---|---|---|---|");
    for (const r of rows) console.log(r.missing ? `| ${r.name} | missing | | | | |` : `| ${r.name} | ${r.error || r.documents} | ${r.unread} | ${r.decisions} | ${r.documents ? r.uncovered : `none checked (${r.uncovered} would be, with no document)`} | ${r.pairs.length} |`);
    for (const r of rows) for (const x of r.pairs ?? []) console.log(`${r.name}: ${pairLine(x)}`);
  } else if (arg !== undefined || !PROJECT) {
    console.error("usage: node core/knowledge-check.mjs [--dry-run], in a project");
    process.exitCode = 2;
  } else {
    const r = check(projectPaths(PROJECT));
    if (r.error) console.log(r.error);
    else if (!r.documents.length) console.log("no documents in knowledge/documents yet");
    else {
      for (const d of r.unread) console.log(`can't read ${d.slug}: ${d.error}`);
      console.log(`${r.uncovered.length} decisions no document names${r.uncovered.length ? ":" : ""}`);
      for (const e of r.uncovered) console.log(`  ${e.id} · ${e.date} · ${e.title}`);
      console.log(`${r.pairs.length} pairs that disagree${r.pairs.length ? ":" : ""}`);
      for (const x of r.pairs) console.log(`  ${pairLine(x)}`);
    }
  }
}
