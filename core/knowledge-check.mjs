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
// And every file of the project's knowledge folders against OKF (T939, core/okf.mjs okfProblems): a header that is missing,
// can't be read or has no type, an index.md or log.md with one, and a document whose Draft line and header `status`
// disagree. It refuses nothing either: the check-in puts one line in the PM's inbox (<data>/inbox/knowledge.jsonl) when
// files don't fit, and again only once which files or why has changed (okf-check.json in the harness's state folder).
//
// And each document's domain (T948): one with no `domain:` line in its header, or a key that isn't in the project's
// knowledge/domains.json, and a list there that can't be read. The PM is told as for OKF (its record: domain-check.json).
// A project with no list, whose documents name no domain, is left alone.
//
// The record, <data>/knowledge-check.json: { scanned: <iso>, uncovered: [ids], asked: { "<A> <B>": <iso> } }. A project
// with no documents is left alone: nothing is written.
//
//   node core/knowledge-check.mjs             this project: the decisions no document names, and the pairs. Writes nothing
//   node core/knowledge-check.mjs --dry-run   the same as a table, every registered project
//   node core/knowledge-check.mjs --okf       the files that don't fit OKF, every registered project. Writes nothing
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withAnswerLock } from "./answer-lock.mjs";
import { addNotice } from "./feedback.mjs";
import { bundlesOf } from "./knowledge.mjs";
import { docText, docsDir, domainsFile, parseDoc, plainText, readDocs, readDomains } from "./knowledge-docs.mjs";
import { isLookNote, isMergeLine, isUnknown, readLedger } from "./ledger.mjs";
import { OKF_VERSION, isReserved, okfProblems, readHeader, splitHeader } from "./okf.mjs";
import { MACHINE, PROJECT, projectPaths, stateFor } from "./paths.mjs";
import { isMain, readJson, stateFile, writeJson, writeState } from "./queue-lib.mjs";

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
  const p = projectPaths(root);
  try { tellOkf(p, now); } catch (e) { console.error(`knowledge check: OKF: ${e.message}`); }
  try { tellDomains(p, now); } catch (e) { console.error(`knowledge check: domains: ${e.message}`); }
  const fresh = (rec) => Date.parse(rec?.scanned) > now - DAY_MS;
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

/** Every .md file under `dir`, by its path there; a link, and a name that starts with a dot, is left out. A folder in it
 *  that can't be listed is given itself, so the check names it and goes on. */
function filesIn(dir, under = "") {
  let entries;
  try { if (!under && !fs.lstatSync(dir).isDirectory()) return []; entries = fs.readdirSync(path.join(dir, under), { withFileTypes: true }); }
  catch (e) { if (e.code === "ENOENT") return []; if (under) return [under]; throw e; }
  return entries.filter((e) => !e.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name)).flatMap((e) => {
    const rel = under ? `${under}/${e.name}` : e.name;
    return e.isDirectory() ? filesIn(dir, rel) : e.isFile() && e.name.endsWith(".md") ? [rel] : [];
  });
}

/** What is wrong with the file at `rel` in a bundle: okfProblems, and for a document (`docs`: the bundle holds them) a
 *  Draft line and a header status that disagree, as another OKF reader goes by the status (none is "stable"). */
export function fileProblems(rel, text, docs) {
  const out = okfProblems(rel, text), m = docs && /^documents\/([^/]+)\.md$/.exec(rel), { header } = splitHeader(text);
  if (!m || header === null || isReserved(m[1])) return out;
  const read = readHeader(header);
  if (read.long) return out;
  const draft = parseDoc(text, m[1]).draft, marked = read.fields.find((f) => f.key === "status")?.value === "draft";
  if (draft !== marked) out.push(draft ? "it has a Draft line, but its header has no status: draft" : "its header says status: draft, but it has no Draft line");
  return out;
}

/** The biggest file the OKF check reads, in bytes. */
const MAX_FILE = 1 << 20;
const NOT_OWN = "it isn't a plain file of its own (a link, or a second name for another file)";
/** Project `p`'s knowledge folders against OKF: [{ dir, files: how many, bad: [{ file, text, why: [line] }] }], those there
 *  are; `text` is null for a file that isn't read, as another one's words could be behind it, and for one that can't be
 *  read or checked: it is named with its reason, and the others are checked all the same. */
export const okf = (p) => bundlesOf(p).map(({ dir, parts }) => {
  const files = filesIn(dir), bad = files.map((file) => {
    try {
      const text = plainText(path.join(dir, file), { own: true, most: MAX_FILE });
      return { file, text, why: text === null ? [NOT_OWN] : fileProblems(file, text, parts.includes("documents")) };
    } catch (e) { return { file, text: null, why: [e.code === "ELOOP" ? NOT_OWN : `it can't be checked (${e.code ?? e.message})`] }; }
  }).filter((x) => x.why.length);
  return { dir, files: files.length, bad };
}).filter((b) => b.files);

/** What is wrong with the domains of project `p`: [{ file, why }]. A list, or a folder of documents, that can't be read is
 *  all there is to say then. A document's own words are never in it, as another file's could be behind a second name. */
export function domainProblems(p) {
  const { domains, error } = readDomains(p), docs = readDocs(p), rel = (file) => path.relative(p.project, file), list = rel(domainsFile(p));
  if (error) return [{ file: list, why: error }];
  if (!docs.ok) return [{ file: rel(docsDir(p)), why: docs.error }];
  return docs.documents.filter((d) => (d.domain ? !domains.some((x) => x.key === d.domain) : domains.length))
    .map((d) => ({ file: rel(path.join(docsDir(p), `${d.slug}.md`)), why: d.domain ? `its domain isn't in ${list}` : "it has no domain" }));
}

const firstThree = (bad, line) => `${bad.slice(0, 3).map(line).join(", ")}${bad.length > 3 ? ", …" : ""}`;
/** The day's OKF line to the PM (above). */
const tellOkf = (p, now) => tell(p, now, "okf-check.json",
  () => okf(p).flatMap((b) => b.bad.map((x) => ({ file: path.relative(p.project, path.join(b.dir, x.file)), why: x.why }))),
  (bad) => `${bad.length} knowledge file${bad.length === 1 ? " doesn't" : "s don't"} fit OKF. Why: node ~/.local/share/ringmaster/current/core/knowledge-check.mjs --okf. ${firstThree(bad, (x) => x.file)}`);
/** And its line on domains. */
const tellDomains = (p, now) => tell(p, now, "domain-check.json", () => domainProblems(p),
  (bad) => `Knowledge domains: ${bad.length} file${bad.length === 1 ? "" : "s"} to fix (nothing is blocked): ${firstThree(bad, (x) => `${x.file} (${x.why})`)}`);

/** Puts one line in the PM's inbox on what `look` finds ([] for nothing), worded by `say`: looked for once a day, and told
 *  again only once it has changed. Both are kept in `record`, in the state folder. The line, or "" for none. */
function tell(p, now, record, look, say) {
  if (!p.name) return "";
  const state = stateFor(p.name), rec = readJson(stateFile(state, record), null) ?? {};
  if (Date.parse(rec.scanned) > now - DAY_MS) return "";
  const bad = look(), found = crypto.createHash("sha256").update(JSON.stringify(bad)).digest("hex").slice(0, 16), at = new Date(now).toISOString();
  const text = bad.length && found !== rec.told ? say(bad) : "";
  if (text) addNotice(path.join(p.inbox, "knowledge.jsonl"), { at, kind: "notice", text }, { again: true });
  writeState(state, record, { scanned: at, told: bad.length ? found : "" });
  return text;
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
  } else if (arg === "--okf") {
    const rows = (MACHINE.projects ?? []).map((root) => (fs.existsSync(root) ? { p: projectPaths(root), root } : { root }));
    console.log(`OKF ${OKF_VERSION}\n\n| Project | Folder | Files | Fit | Don't fit |\n|---|---|---|---|---|`);
    const bad = [];
    for (const { p, root } of rows) {
      const found = p ? okf(p) : [];
      if (!found.length) console.log(`| ${p?.name || path.basename(root)} | ${p ? "none" : "missing"} | 0 | 0 | 0 |`);
      for (const b of found) {
        const dir = path.relative(root, b.dir);
        console.log(`| ${p.name} | ${dir} | ${b.files} | ${b.files - b.bad.length} | ${b.bad.length} |`);
        bad.push(...b.bad.map((x) => `${p.name}: ${dir}/${x.file}: ${x.why.join("; ")}`));
      }
    }
    if (bad.length) console.log(`\n${bad.join("\n")}`);
  } else if (arg !== undefined || !PROJECT) {
    console.error("usage: node core/knowledge-check.mjs [--dry-run | --okf], in a project");
    process.exitCode = 2;
  } else {
    const r = check(projectPaths(PROJECT));
    if (r.error) console.log(r.error);
    else if (!r.documents.length) console.log("no documents in knowledge/documents yet");
    else {
      for (const d of r.unread) console.log(`can't read ${d.slug}: ${d.error}`);
      for (const x of domainProblems(projectPaths(PROJECT))) console.log(`domains: ${x.file}: ${x.why}`);
      console.log(`${r.uncovered.length} decisions no document names${r.uncovered.length ? ":" : ""}`);
      for (const e of r.uncovered) console.log(`  ${e.id} · ${e.date} · ${e.title}`);
      console.log(`${r.pairs.length} pairs that disagree${r.pairs.length ? ":" : ""}`);
      for (const x of r.pairs) console.log(`  ${pairLine(x)}`);
    }
  }
}
