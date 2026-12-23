// The Knowledge documents (T859, T853's card 12): what is in force on one subject, split into rules. One markdown file
// a subject in <data>/knowledge/documents/, whatever the project's `knowledge` setting says of its concepts. The concept
// files beside that folder have another shape, which core/knowledge.mjs checks; they are never listed here.
//
// A document's shape (the first is T787's draft, "Review and landing"):
//
//   # Review and landing                        the subject
//   Draft (…), not in force. Written …          a line above the first ## that starts with "Draft" marks it a draft
//   ## Rules                                    needed
//   ### Review                                  a group of rules (none is fine); prose under it is the group's note
//   - **a-name** · **Ends 2027-01-01.** The rule in plain words. Study: <path>. From: D1, D2 (a note). Used: D3. In: <file>, <file>
//   ## Open                                     needed: a list, or "None"
//   - **A title.** What is not settled.
//   ## Sources                                  needed: a list, or "None"
//   - <path>: how far it can be trusted
//
// Of a rule, only its name and words are always there. From is the decisions it rests on, Used the decisions that
// applied it, In the files that carry it out. A rule with no From is one nobody decided (it comes from the code), so a
// From that can't be read is an error, never an empty list; so is anything else under these three headings that would be
// lost or read as something it isn't (a note after a group's rules, another kind of list). A document may have other sections; they aren't returned.
//
// A file that doesn't fit is listed with `error` and no rules, and the rest still list.
//
// A rule's words change only through a question the designer answers (T865). A rule is named by its document's slug and
// its bold name, which stays the same when the words change:
//   ask      a decide carries `rule: { doc, id, wording, card? }` (core/ask.mjs): checked here (ruleChange), shown in the
//            question (ruleWords), and kept in <data>/rule-changes.json (keepChange), { <decide id>: Change }, with a
//            record in the harness's state folder, outside every repo (rule-asked.json, { <decide id>: Asked })
//   answer   nothing is written: while a kept change's decide is approved (on the queue, or in the ledger once it left;
//            by the designer pressing one of its options on the board, one that starts with Merge or Yes, on a page
//            that showed this question; words they wrote instead, or an answer without the board page's stamp or the
//            question's revision, change nothing and warn the PM) and its card
//            hasn't landed, readDocs gives the rule `status` DECIDED and `next`, the wording to come
//   landing  the merge writes the wording into the document, the decide into its From (in place of the one it
//            supersedes) and a line into its Changes, then drops the kept change (landRules, called by core/merge.mjs).
//            One whose card landed before it could be written (not answered yet, or the write failed) is kept as
//            `landed`, and any later merge writes it
// The status is never in the file: a line's labels are still only the four below. landRules is the one writer here.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { SLUG, commitPrivate } from "./knowledge.mjs";
import { appendChange, changeLine } from "./concepts.mjs";
import { itemCodes } from "./board/origins.mjs";
import { readLedger } from "./ledger.mjs";
import { MACHINE, MACHINE_FILE, stateFor } from "./paths.mjs";
import { bellLines, boardBell } from "./pm-config.mjs";
import { machineNames, namesRegex } from "./private-check.mjs";
import { localIso, readJson, updateJson } from "./queue-lib.mjs";

/**
 * @typedef {{ id: string, note: string }} Decision
 * @typedef {{ name: string, group: string, text: string, ends: string, study: string, from: Decision[], used: Decision[], in: string[],
 *   status?: string, next?: { decision: string, wording: string, card: string } }} Rule
 * @typedef {{ slug: string, subject: string, draft: boolean, intro: string, error: string,
 *   groups: { name: string, note: string }[], rules: Rule[],
 *   open: { title: string, text: string }[], sources: { path: string, text: string }[] }} KnowledgeDoc
 * `slug` is the file's name without .md; `intro` the lines between the title and the first section; `ends` a date or "";
 * `error` "" when the file is well formed, else what is wrong with it. A rule's `status` and `next` are readDocs's, on a
 * rule whose new wording is decided and not live yet; parseDoc never gives them.
 * @typedef {{ doc: string, id: string, wording: string, was: string, asked: string, codes: string[], branch?: string,
 *   head?: string, supersedes?: string }} Change
 * A kept change: `id` the rule's name, `was` its words when asked, `asked` its decide's own stamp; the rest is its decide's, to read its answer and its
 * landing once it has left the queue.
 */

export const NEEDED = ["Rules", "Open", "Sources"];
/** A decision's ID in the ledger: D349, D-T84merge, B-Q865, L-T517. */
const DECISION = /^(?:D\d+|[A-Z]{1,3}-[A-Za-z0-9][A-Za-z0-9-]*)$/;
const LABEL = /\s(Study|From|Used|In):\s/;
/** A label written some other way ("from:", "**From**:", "From :"), and a decision's ID anywhere in a line. */
const STRAY = /\b(?:study|from|used|in)\b[\s*_`]*:/i;
const NAMED = /(?<![\w-])(?:D-[A-Za-z0-9]+|D\d+|B-Q\d+|L-T\d+)(?!\w)/;
/** One file: no spaces, but for a note in brackets. */
const FILE = /^\S+(?:\s+\(.*\))?$/;
/** A line that starts something of its own, so it never continues the item above: a heading, another kind of list. */
const STARTS = /^(?:#|\+\s|\d+[.)]\s)/;

export const docsDir = (p) => path.join(p.data, "knowledge", "documents");

/** Splits at the commas outside brackets: a decision's note may have its own. */
function commas(s) {
  const out = [""];
  let depth = 0;
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (c === "," && !depth) out.push(""); else out[out.length - 1] += c;
  }
  return out.map(x => x.trim());
}

/** The list items and the other paragraphs of `lines` ([{ n, text }]), a wrapped line joined to what it continues (and
 *  an indented one after a blank line to its item, as Markdown reads it): [{ n, to, item, text }], `to` its last line. */
function blocks(lines) {
  const out = [];
  let open = false;
  for (const { n, text } of lines) {
    const t = text.trim();
    if (!t) { open = false; continue; }
    const item = /^[-*]\s+/.test(text);
    if (item) out.push({ n, to: n, item, text: t.replace(/^[-*]\s+/, "") });
    else if (!STARTS.test(text) && (open || (/^\s/.test(text) && out.at(-1)?.item))) { out.at(-1).text += ` ${t}`; out.at(-1).to = n; }
    else out.push({ n, to: n, item, text: t });
    open = true;
  }
  return out;
}

/** One rule's line: { rule, problems }. */
function ruleOf(text, group) {
  const problems = [];
  const m = /^\*\*([a-z0-9][a-z0-9-]*)\*\*\s+·\s+(.*)$/.exec(text);
  if (!m) return { rule: null, problems: ["isn't a rule (- **a-name** · its words. From: … In: …)"] };
  const [words, ...rest] = ` ${m[2]} `.split(LABEL);
  const fields = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i] in fields) problems.push(`has ${rest[i]}: twice`);
    fields[rest[i]] = rest[i + 1].trim().replace(/\.$/, "");
  }
  const stray = STRAY.exec([words, ...Object.values(fields)].join(" "));
  if (stray) problems.push(`has a "${stray[0]}" that can't be read as a label`);
  const decisions = (label) => (label in fields ? commas(fields[label]) : []).map(s => {
    const d = /^(\S+)(?:\s+\((.*)\))?$/.exec(s);
    if (d && DECISION.test(d[1])) return { id: d[1], note: d[2] ?? "" };
    problems.push(`has "${s}" in ${label}:, which isn't a decision's ID`);
    return null;
  }).filter(Boolean);
  const ends = /^\*\*Ends (\d{4}-\d{2}-\d{2})\.?\*\*\s*/.exec(words.trim());
  const rule = {
    name: m[1], group, text: words.trim().slice(ends?.[0].length ?? 0), ends: ends?.[1] ?? "", study: fields.Study ?? "",
    from: decisions("From"), used: decisions("Used"), in: "In" in fields ? commas(fields.In) : [],
  };
  if (!rule.text) problems.push("has no words");
  for (const f of [...rule.in, ...("Study" in fields ? [rule.study] : [])]) if (!FILE.test(f)) problems.push(`has "${f}" where a file's path belongs`);
  const loose = "From" in fields ? null : NAMED.exec(text);
  if (loose) problems.push(`names ${loose[0]} but has no From:`);
  if (!("From" in fields) && !("In" in fields)) problems.push("has neither From: nor In:, so nothing says where it comes from");
  return { rule, problems };
}

/** A document's text, split. `slug` names it when it has no title. Returns a KnowledgeDoc; never throws. */
export function parseDoc(text, slug = "") {
  const problems = [], at = (n, why) => problems.push(`line ${n} ${why}`);
  const lines = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n").map((t, i) => ({ n: i + 1, text: t }));
  for (const l of lines) if (l.text.includes("<!--")) at(l.n, "has an HTML comment, which would be read as text");
  const head = [], sections = [];
  for (const l of lines) {
    const h = /^##\s+(.+?)\s*$/.exec(l.text);
    if (h) sections.push({ n: l.n, name: h[1], lines: [] });
    else (sections.at(-1)?.lines ?? head).push(l);
  }
  const title = head.findIndex(l => /^#\s+\S/.test(l.text));
  const subject = title < 0 ? "" : head[title].text.replace(/^#\s+/, "").trim();
  if (!subject) problems.push("it needs a # title, its subject");
  const intro = blocks(head.slice(title + 1)).map(b => b.text).join("\n\n");
  const named = (name) => sections.filter(s => s.name.toLowerCase() === name.toLowerCase());
  for (const name of NEEDED) {
    const n = named(name).length;
    if (n !== 1) problems.push(n ? `it has ## ${name} ${n} times` : `it needs the section ## ${name}`);
  }

  const groups = [], rules = [];
  let group = "";
  let run = [];
  const flush = () => {
    const note = [];
    let ruled = false;
    for (const b of blocks(run)) {
      if (!b.item) {
        if (ruled) at(b.n, "comes after a rule but isn't one (a group's note goes above its rules)");
        else if (STARTS.test(b.text) || /^[-*]\s/.test(b.text) || STRAY.test(b.text)) at(b.n, "isn't a rule or a group's note");
        note.push(b.text); continue;
      }
      ruled = true;
      const { rule, problems: bad } = ruleOf(b.text, group);
      for (const why of bad) at(b.n, rule ? `(${rule.name}) ${why}` : why);
      if (!rule) continue;
      if (rules.some(r => r.name === rule.name)) at(b.n, `names a second rule ${rule.name}`);
      rules.push(rule);
    }
    if (group || note.length) groups.push({ name: group, note: note.join("\n\n") });
    run = [];
  };
  for (const l of named("Rules")[0]?.lines ?? []) {
    const h = /^###\s+(.+?)\s*$/.exec(l.text);
    if (h) { flush(); group = h[1]; } else run.push(l);
  }
  flush();
  if (named("Rules").length && !rules.length) problems.push("it has no rules under ## Rules");

  const list = (name) => blocks(named(name)[0]?.lines ?? []).filter(b => {
    if (!b.item && !/^none\.?$/i.test(b.text)) at(b.n, `(## ${name}) isn't a list item`);
    return b.item;
  });
  const open = list("Open").map(b => {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(b.text);
    return m ? { title: m[1], text: m[2] } : { title: "", text: b.text };
  });
  const sources = list("Sources").map(b => {
    const m = /^(\S*[/.]\S*?):\s+(.*)$/.exec(b.text);
    return m ? { path: m[1], text: m[2] } : { path: "", text: b.text };
  });
  const doc = { slug, subject: subject || slug, draft: head.slice(title + 1).some(l => /^[*_>\s]*draft\b/i.test(l.text)), intro, error: problems.join("; "), groups, rules, open, sources };
  return doc.error ? { ...doc, groups: [], rules: [], open: [], sources: [] } : doc;
}

/** A plain file's text, checked and read through one open file, so a link put in its place meanwhile isn't followed.
 *  Throws ELOOP for a link; null for a folder or a pipe. */
function plainText(file) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try { return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd, "utf8") : null; } finally { fs.closeSync(fd); }
}
const NOT_PLAIN = "it isn't a plain file (a link or a folder)";
/** A file that can't be read as a document at all. */
const unread = (slug, error) => ({ ...parseDoc("", slug), error });

/**
 * Project `p`'s documents by subject: { ok: true, documents: KnowledgeDoc[] }, none when it has no folder yet; or
 * { ok: false, error } when the folder can't be listed. A link is never followed: a linked folder isn't read, and a
 * linked file is listed with its error.
 */
export function readDocs(p) {
  const dir = docsDir(p);
  let names;
  try {
    for (const d of [path.dirname(dir), dir]) if (!fs.lstatSync(d).isDirectory()) return { ok: false, error: `${path.relative(p.data, d)} isn't a plain folder` };
    names = fs.readdirSync(dir).filter(n => n.endsWith(".md") && !n.startsWith("."));
  } catch (e) {
    return e.code === "ENOENT" ? { ok: true, documents: [] } : { ok: false, error: `the documents folder can't be read (${e.code ?? e.message})` };
  }
  const documents = names.map(name => {
    const slug = name.slice(0, -3), file = path.join(dir, name);
    if (!SLUG.test(slug)) return unread(slug, "its file name must be lower-case letters, digits and hyphens");
    try {
      const text = plainText(file);
      return text === null ? unread(slug, NOT_PLAIN) : parseDoc(text, slug);
    } catch (e) { return unread(slug, e.code === "ELOOP" ? NOT_PLAIN : `it can't be read (${e.code ?? e.message})`); }
  });
  const decided = decidedChanges(p);
  for (const d of documents) for (const r of d.rules) {
    const c = decided.find(x => x.doc === d.slug && x.id === r.name);
    if (c) Object.assign(r, { status: DECIDED, next: { decision: c.decision, wording: c.wording, card: c.codes[0] ?? "" } });
  }
  return { ok: true, documents: documents.sort((a, b) => a.subject.localeCompare(b.subject) || a.slug.localeCompare(b.slug)) };
}

/** Whether an option changes the rule: it starts with Merge or Yes. Never the option the question recommends, as a merge's
 *  approval may be (core/stack.mjs approves): that option may be to keep the rule as it is. Asked of the option the
 *  designer pressed, never of words they wrote: "Yes, but drop the last sentence" isn't a yes to the wording shown. */
const says = (option) => /^\W*(?:merge|yes)\b/i.test(String(option ?? ""));
/** What the board says of a rule whose new wording the designer approved and whose card hasn't landed. */
export const DECIDED = "Decided, not live yet";
const changesFile = (p) => path.join(p.data, "rule-changes.json");
/** What is trusted of each kept change, { <decide id>: { digest, question, landed?, failed?, wrote?, refused? } }: its
 *  digest and its question's as they were asked, and what the landings mark on it (landRules). In the state folder, so an
 *  edit of rule-changes.json, which may be in the project's repo, is seen for one (stateOf) and marks nothing. */
const askedFile = (p) => path.join(stateFor(p.name), "rule-asked.json");
const digestOf = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
/** A change's digest: all that ask kept of it. */
const askedDigest = ({ doc, id, wording, was, asked, codes, branch, head, supersedes }) => digestOf(doc, id, wording, was, asked, codes, branch, head, supersedes);
/** Its question's: all the designer reads and presses, and the rule it says it changes. */
const questionDigest = ({ title, q, rec, options, rule }) => digestOf(title, q, rec, options, rule);
/** Whether change `a` replaces `b`: it says so, and both are to the same rule. */
const replaces = (a, b) => a.supersedes === b.decision && a.doc === b.doc && a.id === b.id;
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** A rule's words whole, as they stand after its name: an end date is part of them. */
const wordsOf = (r) => (r.ends ? `**Ends ${r.ends}.** ${r.text}` : r.text);

/**
 * Document `text` (slug `doc`) with rule `id`'s words replaced by `wording`, `decision` in its From (in place of
 * `supersedes`, when it names that), and nothing else of the rule changed. Throws, saying why, when the document can't be
 * read, has no such rule, or the wording wouldn't read back as it was given (a "From:" or an "In:" inside it, say).
 */
export function withWording(text, doc, { id, wording, decision, supersedes }) {
  const was = parseDoc(text, doc);
  if (was.error) throw new Error(`the document ${doc} can't be read (${was.error})`);
  if (!was.rules.some(r => r.name === id)) throw new Error(`the document ${doc} has no rule ${id}`);
  const want = oneLine(wording);
  if (!want) throw new Error("the rule's new wording is empty");
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "", eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
  const start = lines.findIndex(l => /^##\s+rules\s*$/i.test(l)) + 1;
  const after = lines.slice(start).findIndex(l => /^##\s/.test(l));
  const section = lines.slice(start, after < 0 ? undefined : start + after).map((t, i) => ({ n: start + i, text: t }));
  const b = blocks(section).find(x => x.item && x.text.startsWith(`**${id}**`));
  const [, name, rest] = /^(\*\*[a-z0-9-]+\*\*\s+·\s+)(.*)$/.exec(b.text);
  const [, ...parts] = ` ${rest} `.split(LABEL);
  const fields = {};
  for (let i = 0; i < parts.length; i += 2) fields[parts[i]] = parts[i + 1].trim().replace(/\.$/, "");
  const from = (fields.From ? commas(fields.From) : []).filter(d => ![decision, supersedes].includes(d.split(/\s/)[0]));
  fields.From = [...from, decision].join(", ");
  const tail = ["Study", "From", "Used", "In"].filter(k => fields[k]).map(k => `${k}: ${fields[k]}${k === "In" ? "" : "."}`).join(" ");
  lines.splice(b.n, b.to - b.n + 1, `- ${name}${want} ${tail}`);
  const out = lines.join("\n"), now = parseDoc(out, doc), rule = now.rules.find(r => r.name === id);
  if (now.error || !rule || wordsOf(rule) !== want || now.rules.length !== was.rules.length) throw new Error(`the new wording of ${id} can't go in ${doc} as it is${now.error ? ` (${now.error})` : ": part of it would be read as a label (Study:, From:, Used:, In:) or an end date"}`);
  return bom + out.replaceAll("\n", eol);
}

/** Document `slug`'s text, or an Error saying why not; a link is never followed. */
export function docText(p, slug) {
  if (!SLUG.test(String(slug ?? ""))) throw new Error(`${JSON.stringify(slug)} isn't a document's name (its file in knowledge/documents, without .md)`);
  const dir = docsDir(p);
  let text;
  try {
    for (const d of [path.dirname(dir), dir]) if (!fs.lstatSync(d).isDirectory()) throw new Error(`${path.relative(p.data, d)} isn't a plain folder`);
    text = plainText(path.join(dir, `${slug}.md`));
  } catch (e) {
    throw new Error(e.code === "ENOENT" ? `there is no document ${slug} in ${path.relative(p.project ?? p.data, dir)}` : e.code === "ELOOP" ? `the document ${slug}: ${NOT_PLAIN}` : e.message);
  }
  if (text === null) throw new Error(`the document ${slug}: ${NOT_PLAIN}`);
  return text;
}

/** The kept changes, each with its decide's id as `decision` and the landings' marks on it, which are the state folder's
 *  alone; [] for none or an unreadable file. */
function readChanges(p) {
  const all = readJson(changesFile(p), {}), asked = readJson(askedFile(p), null) ?? {};
  return Object.entries(all && typeof all === "object" && !Array.isArray(all) ? all : {})
    .filter(([, c]) => c && typeof c.doc === "string" && typeof c.id === "string" && typeof c.wording === "string")
    .map(([decision, c]) => {
      const { landed, failed, wrote, refused } = asked[decision] ?? {};
      return { ...c, codes: [].concat(c.codes ?? []), decision, landed, failed, wrote, refused };
    });
}

/** The board's answer lines for this project, whole, as a change may wait weeks for its card: from the one bell the board
 *  writes for it (core/pm-config.mjs boardBell), never a bell.jsonl the project's repo may hold. One naming another
 *  project (a checkout of the same name shares the state folder's) is left out; one naming none stays, so it still counts
 *  as the newest answer, and approves nothing (unapproved). Throws when any of it can't be read. */
function presses(p) {
  const file = boardBell({ project: p.project, data: p.data, state: stateFor(p.name), machine: MACHINE_FILE });
  return bellLines(file).filter(b => b?.kind === "answer" && (b.project == null || b.project === path.resolve(p.project))).map(b => {
    const at = Date.parse(b.at);
    if (Number.isNaN(at)) throw new Error(`an answer to ${b.id} in ${file} has no time`);
    return { ...b, text: String(b.text ?? "").trim(), at };
  });
}

/** Why bell line `b` approves no rule change; "" when it does: the board page's stamp on it (`designer`, as the security
 *  review's named reviewer needs, core/security-review.mjs designerDecide), on an option of the question that starts with
 *  Merge or Yes (`option`, core/board/actions.mjs pressed: whole, or with notes after ": "), for this project, and with
 *  the revision of the question the page showed (its `cardDigest`, there only when the page sent one), which hasn't
 *  changed since (`decideChanged`). */
function unapproved(p, b) {
  if (!b?.text) return "it has no answer from the board";
  if (b.designer !== true) return "its answer has no stamp from the board page, so it may not be the designer's";
  if (typeof b.option !== "string" || !b.option) return `"${oneLine(b.text).slice(0, 120)}" is the designer's own words, not one of the question's options`;
  if (b.project !== path.resolve(p.project)) return "its answer doesn't say it is for this project";
  if (b.decideChanged) return "the question changed after the page showed it to the designer";
  if (!b.cardDigest) return "its answer doesn't say which version of the question the page showed (the card its id names wasn't open, or the page is from before an update)";
  return says(b.option) ? "" : `the designer pressed "${oneLine(b.option)}"`;
}

/** Where kept change `c`'s question stands: { state, answer, why, no, altered, unread }. "asked": on the queue with no
 *  approval; "decided": approved, on the queue (a merge waits there until it lands) or in the ledger; "": withdrawn,
 *  turned down, superseded or cleared on an answer that approves nothing. Approved is the newest answer on the board since
 *  this very question was asked, when it is a stamped press of a yes (unapproved, whose reason is `why`); words the PM
 *  gives `ringmaster answer` never are. As for the security review, a line written into the bell by hand isn't caught.
 *  `no`: a plain no. `altered`: the kept change isn't the one the question was asked with, so nothing approves it.
 *  `unread`: the board's answers can't be read whole, so a later no can't be ruled out: "asked" until they can. */
function stateOf(p, c, { queue, answers, ledger, asked, pressed }) {
  const over = { state: "", answer: "" };
  const item = [].concat(queue?.decide ?? []).find(d => d?.id === c.decision);
  const e = item ? null : ledger().filter(x => x.id === c.decision).pop();
  if (!item && (!e || e.supersededBy || e.look)) return over;
  const altered = (why) => ({ ...over, altered: true, why });
  if (asked[c.decision]?.digest !== askedDigest(c)) return altered("the change kept in rule-changes.json isn't the one its question was asked with");
  // the id is on another question now
  if (!c.asked || (item && item.asked !== c.asked)) return over;
  if (item && asked[c.decision].question !== questionDigest(item)) return altered("the question on the queue isn't as it was asked");
  const answer = String((item ? answers?.[c.decision] : e.answer) ?? "").trim();
  if (item && !answer) return { state: "asked", answer };
  const since = Date.parse(c.asked);
  let press = null, unread = "";
  try { press = pressed().filter(b => b.id === c.decision && b.at >= since).reduce((a, b) => (!a || b.at >= a.at ? b : a), null); }
  catch (err) { unread = `the board's answers can't be read whole (${err.message})`; }
  if (unread && (item || says(answer))) return { state: "asked", answer, unread: true, why: unread };
  const why = unread || unapproved(p, press) || (item && answer !== press.text ? "the answer on the queue isn't the one last pressed on the board" : "")
    || (!item && !says(answer) ? `the ledger has its answer as "${oneLine(answer).slice(0, 120)}"` : "");
  if (!why) return { state: "decided", answer: press.text };
  return { state: item ? "asked" : "", answer, why, no: press?.designer === true && !!press.option && !says(press.option) };
}
/** Each kept change with where it stands ({ ...Change, decision, state, answer }). */
function standing(p) {
  const kept = readChanges(p);
  if (!kept.length) return [];
  let entries, bell;
  const at = { pressed: () => (bell ??= presses(p)), asked: readJson(askedFile(p), null) ?? {}, queue: readJson(path.join(p.data, "decisions.json"), {}), answers: readJson(path.join(p.data, "decisions-answers.json"), {}),
    ledger: () => (entries ??= readLedger(path.join(p.data, "decided.md")).flatMap(s => s.entries)) };
  const all = kept.map(c => ({ ...c, ...stateOf(p, c, at) }));
  // one replaced by a decided change to the same rule is over, whether or not the ledger says so yet
  return all.map(c => (all.some(x => x.state === "decided" && replaces(x, c)) ? { ...c, state: "", altered: false } : c));
}
const decidedChanges = (p) => standing(p).filter(c => c.state === "decided");

/**
 * Decide `item`'s rule change (its `rule`), checked, as a Change to keep (its `asked` is keepChange's). Throws, saying why not: a rule that isn't there,
 * a wording the document can't hold or has already, no card to carry it (its branch's, its title's, or `rule.card`),
 * another change to the same rule still open (unless `item` supersedes it), or an id that carried other words before: a
 * page still showing those could approve these.
 */
export function ruleChange(p, item) {
  const r = item.rule;
  if (!r || typeof r !== "object" || Array.isArray(r) || ["doc", "id", "wording"].some(k => typeof r[k] !== "string" || !r[k].trim())) throw new Error('"rule" is { "doc": "<document>", "id": "<rule\'s name>", "wording": "<its new words>" }');
  if (r.card !== undefined && !/^[A-Z]{1,4}\d+[a-z]?$/.test(String(r.card))) throw new Error(`"rule.card" is the card that carries the change (T900), not ${JSON.stringify(r.card)}`);
  const wording = oneLine(r.wording), text = docText(p, r.doc);
  withWording(text, r.doc, { id: r.id, wording, decision: item.id, supersedes: item.supersedes });
  const now = parseDoc(text, r.doc).rules.find(x => x.name === r.id), was = wordsOf(now);
  if (was === wording) throw new Error(`the rule ${r.id} reads that already`);
  const before = readChanges(p).find(c => c.decision === item.id);
  if (now.from.some(d => d.id === item.id) || (before && (before.doc !== r.doc || before.id !== r.id || before.wording !== wording))) throw new Error(`${item.id} was asked before with other words: give this one a new id, so an old page's answer can't approve it`);
  const open = standing(p).find(c => c.state && c.decision !== item.id && c.decision !== item.supersedes && c.doc === r.doc && c.id === r.id);
  if (open) throw new Error(`${open.decision} already changes the rule ${r.id} (${open.state === "decided" ? "decided, not live yet" : open.unread ? open.why : "not answered yet"}): ${open.state === "decided" ? `add "supersedes": "${open.decision}" if this replaces it, or ask once it is live` : "withdraw it first, or wait for its answer"}`);
  if (![].concat(item.options ?? []).some(says)) throw new Error('only pressing an option that starts with "Merge" or "Yes" changes the rule, and the question has none: name one of them so');
  if (leaks(p, [item.id, r.id, wording, r.card, ...itemCodes(item)].join(" "))) throw new Error("the new wording (or the question's id) names a private project, and this project's documents are public: say it in other words");
  const codes = r.card ? [r.card] : itemCodes(item);
  if (!codes.length) throw new Error('nothing says which card carries the change, so nothing would write it in: end the title with the card, "(T900)", or add "card": "T900" to "rule"');
  // with no branch the first of its cards to land writes it in, so it names one
  if (!item.branch && codes.length > 1) throw new Error(`the question names more than one card (${codes.join(", ")}), and the change goes live with one: add "card": "${codes.at(-1)}" to "rule", or whichever carries it`);
  return { doc: r.doc, id: r.id, wording, was, codes,
    ...Object.fromEntries(["branch", "head", "supersedes"].filter(k => item[k] !== undefined).map(k => [k, item[k]])) };
}

/** What the question says of `change`, for the designer to read. */
export function ruleWords(p, change) {
  const { subject } = parseDoc(docText(p, change.doc), change.doc);
  return `This changes a rule in “${subject}”.\nNew wording: ${change.wording}\nIt reads now: ${change.was}`;
}

/** Keeps `change` for decide `item`, once it's on the queue: under its id, with its `asked`, so only an answer to this very
 *  question counts; `landed` is taken over from the question it replaces, when its card is the same one. With no change,
 *  what an earlier question with the same id left can no longer be approved. Ones that are over stay, so their id is
 *  never used again for other words (ruleChange). Its record goes in the state folder first: a change with none, or with
 *  another's digest, is approved by nothing. */
export function keepChange(p, item, change) {
  if (!change && !readChanges(p).some(c => c.decision === item.id)) return;
  const landed = !!change && readChanges(p).some(c => c.landed && (c.decision === item.id || replaces(change, c)) && c.codes.some(x => change.codes.includes(x)));
  const kept = change ? { ...change, asked: item.asked } : { ...readJson(changesFile(p), {})[item.id], asked: "" };
  for (const [file, value] of [[askedFile(p), { digest: askedDigest(kept), question: questionDigest(item), ...(landed && { landed }) }], [changesFile(p), kept]]) {
    const r = updateJson(file, {}, (all) => ({ ...all, [item.id]: value }));
    if (r.error) throw new Error(r.error);
  }
}

/** What the PM is told when `c`'s question got an answer that doesn't approve it. */
const notChanged = (c) => `rules: warning: ${c.id} in ${c.doc} isn't changed by ${c.decision}: ${c.why || "it has no answer from the board"}. ${c.unread
  ? "Once they can be, the next merge tries again"
  : "Only pressing one of its options that starts with Merge or Yes changes the rule: ask again, with a new id, if it should change"}`;

/** The warning for decide `id`, just cleared with an answer (core/answer.mjs); "" when it carried no change, approved it,
 *  or was a plain no. */
export function answerWarning(p, id) {
  const c = standing(p).find(x => x.decision === id);
  return c && c.state !== "decided" && c.why && !c.no ? notChanged(c) : "";
}

/** Whether the data folder is kept in the project's own repo: not in its own, and not ignored, unless git tracks documents
 *  there all the same (added before the ignore line, or by force). */
const inProject = (p) => {
  const top = p.project && git(p.data, "rev-parse", "--show-toplevel");
  if (!top || fs.realpathSync(top) !== fs.realpathSync(p.project)) return false;
  const dir = path.relative(p.project, docsDir(p));
  return git(p.project, "check-ignore", "-q", "--", dir) === null || git(p.project, "ls-files", "--", dir) !== "";
};
/** Whether `words` would put another project's private name in a public repo: the check a branch's own files pass before
 *  their merge never sees these (core/concepts.mjs mergeChanges has the same one). */
const leaks = (p, words) => !!p.config?.publicRepo && inProject(p)
  && !!namesRegex(machineNames(MACHINE).filter(n => n !== String(p.name ?? p.config?.name ?? "").toLowerCase()))?.test(words);

const git = (cwd, ...args) => { try { return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };

/**
 * The merge's step for the documents, beside the concepts' (core/concepts.mjs mergeChanges): each decided change this
 * landing carries is written into its document and its kept change dropped. A change whose decide names a branch is
 * carried by that decide's merge (`id`), or by any other once main has its head (a branch stacked on it that merged first,
 * an earlier question on the same branch, a write that failed);
 * one with no branch, by the landing of the card it names (`codes`). One marked `landed` (its card landed while it wasn't
 * answered yet, or its write failed) is carried by any merge.
 *
 * Where it goes: the data folder's own repo, a commit there. A data folder kept in the project's repo: folded into the
 * merge commit while no remote has it and the document had no other change waiting; after a queue landing (`at`), or once pushed, the file is left changed for the
 * PM's next `ringmaster commit`, as decided.md is, so main never gets a commit of its own for it.
 *
 * Returns the lines to print. Never throws: a change it can't write keeps its mark and is named.
 */
export function landRules(p, { id = "", codes = [], at = "", date = localIso().slice(0, 10) } = {}) {
  const out = [];
  try {
    const all = standing(p), mine = all.find(c => c.decision === id && c.state !== "decided");
    if (mine) out.push(notChanged(mine));
    const carried = (c) => !!c.landed || c.decision === id
      || (c.branch ? !!c.head && git(p.project, "merge-base", "--is-ancestor", c.head, "main") !== null : c.codes.some(x => codes.includes(x)));
    const marks = {};
    for (const c of all.filter(c => (c.state || c.altered) && c !== mine && carried(c))) {
      if (c.altered) {
        // said once: it is over, and stays only so its id isn't used again
        if (!c.refused) { marks[c.decision] = { refused: true }; out.push(notChanged(c)); }
        continue;
      }
      if (c.state === "asked") {
        if (c.landed && !c.unread) continue;
        marks[c.decision] = { landed: true };
        if (c.why && !c.no) out.push(notChanged(c));
        continue;
      }
      try { out.push(...landRule(p, c, { codes, at, date })); }
      catch (e) {
        const failed = String(e.stderr || e.message).trim().split("\n").pop();
        marks[c.decision] = { landed: true, failed, ...(e.wrote && { wrote: e.wrote }) };
        out.push(`rules: warning: ${c.id} in ${c.doc} ${c.failed === failed ? "still " : ""}isn't written: ${failed}. It stays "${DECIDED}"; the next merge tries again`);
      }
    }
    if (Object.keys(marks).length) {
      const r = updateJson(askedFile(p), {}, (now) => ({ ...now, ...Object.fromEntries(Object.entries(marks).map(([k, m]) => [k, { ...now?.[k], ...m }])) }));
      if (r.error) out.push(`rules: warning: ${r.error}: ${Object.keys(marks).join(", ")} may not be tried again`);
    }
  } catch (e) { out.push(`rules: warning: the documents weren't checked: ${e.message}`); }
  return out;
}

const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** Writes one decided change; an error thrown once the document was written carries its hash (`wrote`), when nothing else
 *  waited in it, so the next try knows the file as its own and commits it. */
function landRule(p, c, { codes, at, date }) {
  const out = [], file = path.join(docsDir(p), `${c.doc}.md`), text = docText(p, c.doc);
  const rule = parseDoc(text, c.doc).rules.find(r => r.name === c.id);
  // written by an earlier try whose commit failed: only the commit is left
  const there = !!rule && wordsOf(rule) === c.wording && rule.from.some(d => d.id === c.decision);
  // all that this adds to the document: the words, the decide in From, and the Changes line
  if (leaks(p, [c.decision, c.id, c.wording, ...c.codes, ...codes].join(" "))) throw new Error("its new wording (or its question's id) names a private project, and this project's documents are public: ask again in other words");
  // only a document that is as its repo's HEAD has it is committed here: anything else waiting in it isn't this change's
  const top = git(p.data, "rev-parse", "--show-toplevel"), rel = top && path.relative(top, fs.realpathSync(file));
  const clean = (!!top && git(top, "cat-file", "-e", `HEAD:${rel}`) !== null && git(top, "diff", "--quiet", "HEAD", "--", rel) !== null)
    || (there && !!c.wrote && hash(file) === c.wrote);
  if (!there) {
    const next = withWording(text, c.doc, c), card = c.codes.find(x => codes.includes(x)) ?? c.codes[0];
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, appendChange(next, changeLine(date, card, `${c.id}: new wording (${c.decision})`)), { flag: "wx", mode: 0o600 });
    fs.chmodSync(tmp, fs.statSync(file).mode & 0o777);
    fs.renameSync(tmp, file);
    if (rule && wordsOf(rule) !== c.was) out.push(`rules: warning: ${c.id} had changed since ${c.decision} was asked; it now has the wording the designer approved. It read: ${wordsOf(rule)}`);
  }
  let where;
  try { where = commitDoc(p, file, `Rule ${c.id} (${c.doc}): the wording of ${c.decision}`, { clean, at }); }
  catch (e) { throw Object.assign(e, clean && { wrote: hash(file) }); }
  const over = [c.decision, ...readChanges(p).filter(x => replaces(c, x)).map(x => x.decision)];
  const drop = (f) => updateJson(f, {}, (all) => Object.fromEntries(Object.entries(all ?? {}).filter(([k]) => !over.includes(k))));
  const r = drop(changesFile(p));
  if (r.error) throw new Error(r.error);
  try { drop(askedFile(p)); } catch { /* a record with no change approves nothing */ }
  out.push(`rules: ${c.id} in ${c.doc} is live: ${c.wording} (${c.decision}; ${where})`);
  const notes = /^[^:]*:\s*(\S.*)$/s.exec(c.answer)?.[1];
  if (notes) out.push(`rules: ${c.decision} was answered with notes ("${oneLine(notes).slice(0, 120)}"): if they change the wording, ask again with it`);
  return out;
}

/** Commits document `file` where it's kept, or leaves it for the PM's next commit: what happened, in words. `clean`: it
 *  had no other change waiting; `at`: the landing queue's commit, never amended. */
function commitDoc(p, file, msg, { clean, at }) {
  const top = git(p.data, "rev-parse", "--show-toplevel");
  if (!top) return "the data folder isn't in a repo";
  if (fs.realpathSync(top) !== fs.realpathSync(p.project)) {
    if (!clean) return `${path.relative(p.data, file)} had other changes waiting, so it isn't committed: read it, then commit it in the data folder`;
    const commit = commitPrivate(p, file, msg);
    return commit ? `commit ${commit} in the data folder` : "already committed in the data folder";
  }
  const rel = path.relative(p.project, file), LEFT = `${rel} is changed: commit it with your next ringmaster commit`;
  if (!inProject(p)) return "git ignores the data folder";
  const merge = git(p.project, "rev-parse", "-q", "--verify", "HEAD^2"), remote = git(p.project, "branch", "-r", "--contains", "HEAD");
  if (!clean || at || !merge || remote !== "") return LEFT;
  try {
    execFileSync("git", ["-C", p.project, "add", "--", rel], { stdio: ["ignore", "ignore", "pipe"] });
    execFileSync("git", ["-C", p.project, "commit", "-q", "--amend", "--no-edit", "--no-verify", "--", rel], { stdio: ["ignore", "ignore", "pipe"] });
    return "in the merge commit";
  } catch { return LEFT; }
}
