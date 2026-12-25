// The Knowledge documents (T859, T853's card 12): what is in force on one subject, split into rules. One markdown file
// a subject in <data>/knowledge/documents/, whatever the project's `knowledge` setting says of its concepts. The concept
// files beside that folder have another shape, which core/knowledge.mjs checks; they are never listed here.
//
// A document's shape (the first is T787's draft, "Review and landing"):
//
//   ---
//   type: rules                                 the header OKF asks for (T939, core/okf.mjs): between two --- lines at the
//   title: "Review and landing"                 file's top; the text in quotes. Other keys may be there, and nothing
//   status: draft                               here reads them. The status is there while the Draft line is
//   domain: landing                             the key of the domain it belongs to (T948, below)
//   ---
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
// The project's domains (T948), which the board groups its documents under, are <data>/knowledge/domains.json, in the order
// they are shown: { "domains": [{ "key": "landing", "name": "Review and landing", … }] }. The other keys there (definition,
// belongs, notBelongs, examples) are for whoever places a document. Moving a document is one edit, of its own `domain:` line.
// One with no such line, or a key that isn't in the list, is still listed, and the daily check tells the PM
// (core/knowledge-check.mjs). A project with no list has one plain list of documents.
//
// A file that doesn't fit is listed with `error` and no rules, and the rest still list. `index.md` and `log.md` are OKF's
// contents list and log, never documents: they aren't listed, and rules put in one count as gone (docsBetween).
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
// The status is never in the file: a line's labels are still only the four below. landRules is the one writer here: a
// merge runs it and so does the board, on a press (T873), so it holds a lock of its own from its first read to its last write.
//
// A change of wording only (T873, D-T886m): the asker found that a task made from the rule asks for other words, not
// another rule. Its question comes up in For you with the old and the new words (askWording, core/board/actions.mjs
// settleSort) and its Yes is checked as any other here, but nothing has to land: the press itself has landRules write it,
// and its Changes line keeps the words it replaced.
//
// A rule's words changed any other way are refused (T886): a branch's by `ringmaster merge` (branchRules), a commit's by
// git's pre-commit hook in the data folder's repo and by `ringmaster commit` (core/rule-guard.mjs). Only a rule's words
// count (its end date too), by its name: its From, Used, In and Study, a group's note, the intro and every other section
// may change, and so may a new rule or document be added. A rule that is gone (renamed, or its document deleted) counts
// as changed, else a rename would get round it; one moved whole into another document doesn't. What passes: wording the
// designer approved, while its change is kept and, once written, from the state folder's rule-live.json
// ({ "<doc>/<rule>": Live }, the last wording landRules wrote and the committed words it is for), as the document may be
// committed later.
//
// Both kept approvals, a change waiting for its card and rule-live.json's, are files any program can write. What stands
// behind them is the designer's press: the board puts a digest of the document, the rule and its old and new words on its
// bell line (T895, pressDigest), and an approval counts only for the words its press has. A press with no digest, an
// ordinary merge's say, approves no rule change. The bell can be written by hand too, so the press must also be signed by
// the designer's key (T803, core/press-sign.mjs): logged in the trial, refused once the project's cut-over has passed.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { SLUG, commitPrivate } from "./knowledge.mjs";
import { appendChange, changeLine } from "./concepts.mjs";
import { itemCodes } from "./board/origins.mjs";
import { readLedger } from "./ledger.mjs";
import { isReserved, readHeader, splitHeader } from "./okf.mjs";
import { MACHINE, MACHINE_FILE, stateFor } from "./paths.mjs";
import { bellLines, boardBell } from "./pm-config.mjs";
import { checkPress } from "./press-sign.mjs";
import { machineNames, namesRegex } from "./private-check.mjs";
import { localIso, readJson, updateJson } from "./queue-lib.mjs";

/**
 * @typedef {{ id: string, note: string }} Decision
 * @typedef {{ name: string, group: string, text: string, ends: string, study: string, from: Decision[], used: Decision[], in: string[],
 *   status?: string, next?: { decision: string, wording: string, card: string } }} Rule
 * @typedef {{ slug: string, subject: string, domain: string, draft: boolean, intro: string, error: string,
 *   groups: { name: string, note: string }[], rules: Rule[],
 *   open: { title: string, text: string }[], sources: { path: string, text: string }[] }} KnowledgeDoc
 * `slug` is the file's name without .md; `domain` its header's (domainOf); `intro` the lines between the title and the first section; `ends` a date or "";
 * `error` "" when the file is well formed, else what is wrong with it. A rule's `status` and `next` are readDocs's, on a
 * rule whose new wording is decided and not live yet; parseDoc never gives them.
 * @typedef {{ doc: string, id: string, wording: string, was: string, asked: string, codes: string[], branch?: string,
 *   head?: string, supersedes?: string, wordingOnly?: boolean }} Change
 * A kept change: `id` the rule's name, `was` its words when asked, `asked` its decide's own stamp; the rest is its decide's, to read its answer and its
 * landing once it has left the queue. `wordingOnly`: its Yes writes it in at once (askWording's alone).
 * @typedef {{ doc: string, rule: string, subject: string, words: string, link: string }} Passage
 * A rule as a task, a question or an idea made from it keeps it (T873): its document's slug, its name, the document's
 * subject, its words then, and the board's address that opens at it.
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
  const ends = /^\*\*Ends\s+(\d{4}-\d{2}-\d{2})\.?\*\*\s*/.exec(words.trim());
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

/** How many lines a document's header takes, { lines, why }: none, with the reason, for one that can't be read or that has
 *  a ## line, as rules between two --- lines are still rules, never a header nobody reads. */
function headerOf(text) {
  const { header, lines } = splitHeader(text), why = header === null ? "" : /^##/m.test(header) ? "it has a ## line" : readHeader(header).problems[0] ?? "";
  return { lines: why ? 0 : lines, why };
}

/** The key of the domain a document's header puts it in, as written: "" for none, for a line that can't be read, and for two. */
export function domainOf(text) {
  const [f, twice] = readHeader(splitHeader(text).header).fields.filter(x => x.key === "domain");
  return f && !f.bad && !twice ? (f.value ?? "").trim() : "";
}

/** A document's text, split. `slug` names it when it has no title. Returns a KnowledgeDoc; never throws. `loose`: one that
 *  doesn't fit still gives the rules that can be read in it (for a comparison, never to show). */
export function parseDoc(text, slug = "", { loose = false } = {}) {
  const problems = [], at = (n, why) => problems.push(`line ${n} ${why}`);
  const plain = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r/g, "");
  const lines = plain.split("\n").map((t, i) => ({ n: i + 1, text: t })).slice(headerOf(plain).lines);
  if (headerOf(plain).why) at(1, `starts a header that can't be told from the text under it: ${headerOf(plain).why}`);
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
  const doc = { slug, subject: subject || slug, domain: domainOf(plain), draft: head.slice(title + 1).some(l => /^[*_>\s]*draft\b/i.test(l.text)), intro, error: problems.join("; "), groups, rules, open, sources };
  return doc.error && !loose ? { ...doc, groups: [], rules: [], open: [], sources: [] } : doc;
}

/** A plain file's text, checked and read through one open file, so a link put in its place meanwhile isn't followed.
 *  Throws ELOOP for a link; null for a folder or a pipe, and with `own` for a file that has a second name. One over `most`
 *  bytes throws, unread. */
export function plainText(file, { own = false, most = Infinity } = {}) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const at = fs.fstatSync(fd);
    if (!at.isFile() || own && at.nlink !== 1) return null;
    if (at.size > most) throw new Error(`it is over ${most} bytes`);
    return fs.readFileSync(fd, "utf8");
  } finally { fs.closeSync(fd); }
}
const NOT_PLAIN = "it isn't a plain file (a link or a folder)";
/** A file that can't be read as a document at all. */
const unread = (slug, error) => ({ ...parseDoc("", slug), error });

export const domainsFile = (p) => path.join(p.data, "knowledge", "domains.json");
/** The most bytes a project's domain list may have. */
const MAX_DOMAINS = 1 << 18;
/** Project `p`'s domains in their list's order: { domains: [{ key, name }], error }. No file is no domains and no error; one
 *  that can't be read, or isn't well formed, is no domains and why. Never throws. A link in place of the list or of its folder is never followed, as for readDocs. */
export function readDomains(p) {
  const no = (error) => ({ domains: [], error });
  let list;
  try {
    if (!fs.lstatSync(path.dirname(domainsFile(p))).isDirectory()) return no("its folder isn't a plain folder");
    const text = plainText(domainsFile(p), { own: true, most: MAX_DOMAINS });
    if (text === null) return no(NOT_PLAIN);
    list = JSON.parse(text)?.domains;
  } catch (e) {
    if (e.code === "ENOENT") return no("");
    return no(e.code === "ELOOP" ? NOT_PLAIN : e instanceof SyntaxError ? "it isn't JSON" : `it can't be read (${e.code ?? e.message})`);
  }
  if (!Array.isArray(list)) return no("it has no list of domains");
  const domains = list.map(d => ({ key: d?.key, name: typeof d?.name === "string" ? d.name.trim() : "" }));
  const bad = domains.findIndex((d, i) => typeof d.key !== "string" || !SLUG.test(d.key) || !d.name || domains.findIndex(x => x.key === d.key) !== i);
  return bad < 0 ? { domains, error: "" } : no(`domain ${bad + 1} in it needs a name, and a key of its own in lower-case letters, digits and hyphens`);
}

/**
 * Project `p`'s documents by subject: { ok: true, documents: KnowledgeDoc[], domains? }, none when it has no folder yet,
 * and `domains` (readDomains) only when it has some; or { ok: false, error } when the folder can't be listed. A link is never followed: a linked folder isn't read, and a
 * linked file is listed with its error.
 */
export function readDocs(p) {
  const dir = docsDir(p);
  let names;
  try {
    for (const d of [path.dirname(dir), dir]) if (!fs.lstatSync(d).isDirectory()) return { ok: false, error: `${path.relative(p.data, d)} isn't a plain folder` };
    names = fs.readdirSync(dir).filter(n => n.endsWith(".md") && !n.startsWith(".") && !isReserved(n));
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
  const { domains } = readDomains(p);
  return { ok: true, documents: documents.sort((a, b) => a.subject.localeCompare(b.subject) || a.slug.localeCompare(b.slug)), ...(domains.length ? { domains } : {}) };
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
/** What it holds; {} for none, or for a project with no name, which has no state folder: nothing kept there is trusted. */
const askedIn = (p) => (p.name ? readJson(askedFile(p), null) : null) ?? {};
/** What an approval written there is for: these words of this rule becoming those, in this project. */
const liveDigest = (p, ...parts) => digestOf(fs.realpathSync(p.project), ...parts);
/** The wording landRules last wrote of each rule (T886), in the state folder too: { "<doc>/<rule>": Live }, a Live being
 *  { digest, decision, earlier? }. `digest` is also of the words its repo's HEAD had then, so it approves nothing for
 *  another rule of that name later. `earlier`, [{ decision, wording }]: the changes written since HEAD before this one,
 *  oldest first, when the document wasn't committed in between (T895). Any program can write that folder, so it approves
 *  nothing by itself: each decision must be a question the designer approved on the board, for those words (liveUnproven). */
const liveFile = (p) => path.join(stateFor(p.name), "rule-live.json");
const digestOf = (...parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
/** A change's digest: all that ask kept of it. */
const askedDigest = ({ doc, id, wording, was, asked, codes, branch, head, supersedes, wordingOnly }) => digestOf(doc, id, wording, was, asked, codes, branch, head, supersedes, ...(wordingOnly ? ["wording only"] : []));
/** Its question's: all the designer reads and presses, and the rule it says it changes. The board sends it with each
 *  question and records it with the press (T885, core/board/actions.mjs cardRevs and pressed). */
export const questionDigest = ({ title, q, rec, options, rule }) => digestOf(title, q, rec, options, rule);
/** Whether change `a` replaces `b`: it says so, and both are to the same rule. */
const replaces = (a, b) => a.supersedes === b.decision && a.doc === b.doc && a.id === b.id;
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** What a press on a rule change approves: these words of this rule becoming those (T895). */
const wordsDigest = (doc, id, was, now) => digestOf("rule words", doc, id, oneLine(was), oneLine(now));
/** The new and the old words, as a rule change's question ends with them. */
const bothWords = ({ wording, was }) => `New wording: ${wording}\nIt reads now: ${was}`;
/** wordsDigest for the designer's press of `option` on decide `item`, for its bell line (core/board/actions.mjs pressed);
 *  "" for a question on no rule, an option that isn't a Merge or Yes, or a kept change that isn't the one `item` shows. */
export function pressDigest(p, item, option) {
  if (!item?.rule || !says(option)) return "";
  const c = readChanges(p).find(x => x.decision === item.id);
  return c && c.doc === item.rule.doc && c.id === item.rule.id && oneLine(c.wording) === oneLine(item.rule.wording) && String(item.q ?? "").endsWith(`\n${bothWords(c)}`) ? wordsDigest(c.doc, c.id, c.was, c.wording) : "";
}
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
  const top = headerOf(lines.join("\n")).lines, start = lines.findIndex((l, i) => i >= top && /^##\s+rules\s*$/i.test(l)) + 1;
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
  return fileText(p, slug);
}
/** docText for a name that is known to be one: a document's, or one OKF reserves. */
function fileText(p, slug) {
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
  const all = readJson(changesFile(p), {}), asked = askedIn(p);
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
 *  Merge or Yes (`option`, core/board/actions.mjs pressed: whole, or with notes after ": "), for this project, on a page
 *  that showed `question`, the digest of the question as it was asked (T885: the press's own `question`, there only when
 *  the page sent one), which hadn't changed by the press (`decideChanged`). `question` null: its record is gone (a rule
 *  already written), so any version the page named counts.
 *  `words`: the wordsDigest of the change it must approve, which the press has to carry (T895). */
function unapproved(p, b, question, words) {
  if (!b?.text) return "it has no answer from the board";
  if (b.designer !== true) return "its answer has no stamp from the board page, so it may not be the designer's";
  if (typeof b.option !== "string" || !b.option) return `"${oneLine(b.text).slice(0, 120)}" is the designer's own words, not one of the question's options`;
  if (b.project !== path.resolve(p.project)) return "its answer doesn't say it is for this project";
  if (b.decideChanged) return "the question changed after the page showed it to the designer";
  if (!b.question) return "its answer doesn't say which version of the question the page showed (the page is from before an update)";
  if (question !== null && b.question !== question) return "the page showed the designer another version of the question than the one that was asked";
  if (!says(b.option)) return `the designer pressed "${oneLine(b.option)}"`;
  if (!b.ruleDigest) return "the designer's answer doesn't say it changes a rule's words";
  return b.ruleDigest === words ? "" : "the designer's answer was to other words, or to another rule (or to this one when it read otherwise)";
}

/** The designer's answer to question `id`, on the queue (`item`) or off it with ledger line `e`: { answer, press, unread, unsigned, why }.
 *  `why`: what keeps it from approving, "" when it does: the newest press since `since` must be a yes to `question` and to
 *  `words` (unapproved), and the queue or the ledger must have the same. `unread`: the board's answers can't be read whole.
 *  `unsigned`: all that holds, but the press has no good signature and the project's cut-over has passed (T803). */
function approval(p, id, { item, e, since = -Infinity, question, words }, { answers, pressed }) {
  const answer = String((item ? answers?.[id] : e.answer) ?? "").trim();
  let press = null, unread = "";
  try { press = pressed().filter(b => b.id === id && b.at >= since).reduce((a, b) => (!a || b.at >= a.at ? b : a), null); }
  catch (err) { unread = `the board's answers can't be read whole (${err.message})`; }
  const why = unread || unapproved(p, press, question, words) || (item && answer !== press.text ? "the answer on the queue isn't the one last pressed on the board" : "")
    || (!item && !says(answer) ? `the ledger has its answer as "${oneLine(answer).slice(0, 120)}"` : "");
  const touch = why ? null : checkPress("knowledge-docs", { project: p.project, data: p.data, state: stateFor(p.name) }, { id, words: press.text, rule: words, ...(item ? { item } : {}) });
  return { answer, press, unread, unsigned: touch?.ok === false, why: why || (touch?.ok === false ? touch.why : "") };
}

/** Why `live`, rule-live.json's for rule `id`'s words in `doc` going from `was` to `now`, doesn't count; "" when it does: each
 *  decision it names is a question the designer approved on the board for the words it changed (approval), on the queue or
 *  in the ledger, each pressed after the one before it. One superseded since still counts: its words were live by then, and what replaces it writes its own. */
function liveUnproven(p, live, { doc, id, was, now }, at) {
  let from = was, last = -Infinity;
  for (const { decision, wording } of [...[].concat(live.earlier ?? []).map(x => x ?? {}), { decision: live.decision, wording: now }]) {
    const item = [].concat(at.queue?.decide ?? []).find(d => d?.id === decision);
    const e = item ? null : at.ledger().filter(x => x.id === decision).pop();
    const { why, press } = !decision || (!item && (!e || e.look)) ? { why: "it is no question on the queue or in the ledger" }
      : approval(p, decision, { item, e, question: null, words: wordsDigest(doc, id, from, wording) }, at);
    if (why) return `the approval of ${oneLine(decision) || "no question"} kept for it doesn't count: ${why}`;
    if (press.at <= last) return `the approval of ${oneLine(decision)} kept for it doesn't count: the designer gave it before the one it follows`;
    from = wording;
    last = press.at;
  }
  return "";
}

/** Where kept change `c`'s question stands: { state, answer, why, no, altered, unread }. "asked": on the queue with no
 *  approval; "decided": approved, on the queue (a merge waits there until it lands) or in the ledger; "": withdrawn,
 *  turned down, superseded or cleared on an answer that approves nothing. Approved is the newest answer on the board since
 *  this very question was asked, when it is a stamped press of a yes (unapproved, whose reason is `why`); words the PM
 *  gives `ringmaster answer` never are. As for the security review, a line written into the bell by hand isn't caught.
 *  `no`: a plain no. `altered`: the kept change isn't the one the question was asked with, so nothing approves it.
 *  `unread`: the board's answers can't be read whole, so a later no can't be ruled out: "asked" until they can.
 *  `unsigned`: "asked" too, in the ledger or not, until the designer confirms it with a touch (T803). */
function stateOf(p, c, at) {
  const { queue, ledger, asked } = at;
  const over = { state: "", answer: "" };
  const item = [].concat(queue?.decide ?? []).find(d => d?.id === c.decision);
  const e = item ? null : ledger().filter(x => x.id === c.decision).pop();
  if (!item && (!e || e.supersededBy || e.look)) return over;
  const altered = (why) => ({ ...over, altered: true, why });
  if (asked[c.decision]?.digest !== askedDigest(c)) return altered("the change kept in rule-changes.json isn't the one its question was asked with");
  // the id is on another question now
  if (!c.asked || (item && item.asked !== c.asked)) return over;
  if (item && asked[c.decision].question !== questionDigest(item)) return altered("the question on the queue isn't as it was asked");
  if (item && !String(at.answers?.[c.decision] ?? "").trim()) return { state: "asked", answer: "" };
  const { answer, press, unread, unsigned, why } = approval(p, c.decision, { item, e, since: Date.parse(c.asked), question: asked[c.decision].question ?? "", words: wordsDigest(c.doc, c.id, c.was, c.wording) }, at);
  if (unread && (item || says(answer))) return { state: "asked", answer, unread: true, why: unread };
  if (unsigned) return { state: "asked", answer: press.text, unsigned, why };
  if (!why) return { state: "decided", answer: press.text };
  return { state: item ? "asked" : "", answer, why, no: press?.designer === true && !!press.option && !says(press.option) };
}
/** What a question's standing is read from; the ledger and the board's answers once each, when first asked for. */
function records(p) {
  let entries, bell;
  return { pressed: () => (bell ??= presses(p)), asked: askedIn(p), queue: readJson(path.join(p.data, "decisions.json"), {}), answers: readJson(path.join(p.data, "decisions-answers.json"), {}),
    ledger: () => (entries ??= readLedger(path.join(p.data, "decided.md")).flatMap(s => s.entries)) };
}
/** Each kept change with where it stands ({ ...Change, decision, state, answer }). */
function standing(p) {
  const kept = readChanges(p);
  if (!kept.length) return [];
  const at = records(p);
  const all = kept.map(c => ({ ...c, ...stateOf(p, c, at) }));
  // one replaced by a decided change to the same rule is over, whether or not the ledger says so yet
  return all.map(c => (all.some(x => x.state === "decided" && replaces(x, c)) ? { ...c, state: "", altered: false } : c));
}
/** The approved changes not written yet, one the cut-over refuses for want of a signature with them (core/board/press-open.mjs);
 *  `words`: the digest a touch on one signs. */
export const approvedChanges = (p) => standing(p).filter(c => c.state === "decided" || c.unsigned).map(c => ({ ...c, words: wordsDigest(c.doc, c.id, c.was, c.wording) }));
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
  if (open) throw new Error(`${open.decision} already changes the rule ${r.id} (${open.state === "decided" ? "decided, not live yet" : open.unread ? open.why : open.unsigned ? "approved without a touch" : "not answered yet"}): ${open.state === "decided" ? `add "supersedes": "${open.decision}" if this replaces it, or ask once it is live` : open.unsigned ? "the designer can confirm it on the board's page /keys" : "withdraw it first, or wait for its answer"}`);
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
  return `This changes a rule in “${subject}”.\n${bothWords(change)}`;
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

/** Puts `item`, a question on a rule's wording only, up as one whose Yes writes it in at once: its words shown, its change
 *  kept. Throws as ruleChange does, with nothing written, and when the rule no longer reads as `item.passage` has it: the
 *  new words were made from those, and would undo what changed since. The caller puts the item on the queue. */
export function askWording(p, item) {
  const change = { ...ruleChange(p, item), wordingOnly: true };
  // (the words this very change was read with, which its Yes is held to: a landing may have come between any earlier look and it)
  if (oneLine(change.was) !== item.passage.words) throw new Error("the rule has changed since you asked");
  const asked = { ...item, q: `${item.q}\n\n${ruleWords(p, change)}`, rule: { ...item.rule, wording: change.wording } };
  keepChange(p, asked, change);
  return asked;
}

/** The address the board's Knowledge view opens a rule at (T873; the reader reads it from T874 on). */
export const ruleLink = (p, doc, rule) => `/?${new URLSearchParams({ project: p.name, tab: "knowledge", doc, rule })}`;

/** The Passage of rule `rule` in document `doc`, as the document has it now. Throws, saying why not. */
export function passageAt(p, { doc, rule }) {
  const d = parseDoc(docText(p, doc), doc);
  if (d.error) throw new Error(`the document ${doc} can't be read (${d.error})`);
  const r = d.rules.find(x => x.name === rule);
  if (!r) throw new Error(`the document ${doc} has no rule ${rule}`);
  return { doc, rule, subject: d.subject, words: oneLine(wordsOf(r)), link: ruleLink(p, doc, rule) };
}

/** How a passage reads in a line's text, where it goes wherever the text does: to the PM, the asker, a card once taken
 *  (which keeps no other field) and its brief. */
export const passageText = (x) => `From the rule ${x.rule} in “${x.subject}” (knowledge/documents/${x.doc}.md, ${x.link}):\n“${x.words}”`;
const PASSAGE = /(?:^|\n\n)(From the rule [a-z0-9-]+ in “[^\n\r\u2028\u2029]*” \(knowledge\/documents\/[^\n\r\u2028\u2029]*\):\n“[^\n\r\u2028\u2029]*”)$/;
/** The passage at the end of a line's text, as passageText wrote it; "" for none. */
export const passageIn = (text) => PASSAGE.exec(String(text ?? "").trimEnd())?.[1] ?? "";
/** The text without it: what the designer typed. */
export const typedOf = (text) => { const t = String(text ?? "").trimEnd(), x = passageIn(t); return x ? t.slice(0, -x.length).trimEnd() : t; };

/**
 * What changed in the rules between two sets of documents ({ <slug>: its text, or null when it isn't there }, the same
 * slugs in both): { words: [{ doc, id, was, now }], broken: [{ doc, error }] }. `now` is "" for a rule that is gone.
 * `broken`: a document that could be read and no longer can, so none of its rules would be shown.
 */
export function rulesChanged(before, after) {
  const read = (docs) => Object.fromEntries(Object.entries(docs).map(([slug, text]) => {
    const doc = text == null ? null : parseDoc(text, slug, { loose: true }), rules = new Map();
    // a name given twice: all its words count, so a second one can't hide a change to the first
    for (const r of doc?.rules ?? []) rules.set(r.name, [...(rules.get(r.name) ?? []), oneLine(wordsOf(r))]);
    return [slug, { there: !!doc, error: doc?.error ?? "", rules: new Map([...rules].map(([k, v]) => [k, v.join(" / ")])) }];
  }));
  const a = read(before), b = read(after), words = [], broken = [];
  const moved = (from, id, was) => Object.entries(b).some(([slug, d]) => slug !== from && SLUG.test(slug) && !d.error && d.rules.get(id) === was && !a[slug]?.rules.has(id));
  for (const [doc, { there, error, rules }] of Object.entries(a)) {
    if (there && !error && b[doc]?.there && b[doc].error) broken.push({ doc, error: b[doc].error });
    for (const [id, was] of rules) {
      const now = b[doc]?.rules.get(id) ?? "";
      if (now !== was && !(now === "" && moved(doc, id, was))) words.push({ doc, id, was, now });
    }
  }
  return { words, broken };
}

/** Why project `p`'s documents can't go from `before` to `after` (rulesChanged's): a line for each rule whose words change
 *  with no approved question for exactly those words, old and new, naming the rule and the question it needs; [] when they can. */
export function ruleRefusals(p, before, after) {
  const { words, broken } = rulesChanged(before, after);
  const out = broken.map(b => `the document ${b.doc} couldn't be read after this (${b.error}), so none of its rules would be shown: fix it`);
  if (!words.length) return out;
  const kept = standing(p).filter(c => c.state), live = readJson(liveFile(p), null) ?? {};
  for (const { doc, id, was, now } of words) {
    const mine = kept.filter(c => c.doc === doc && c.id === id);
    const wrote = now && live[`${doc}/${id}`]?.digest === liveDigest(p, doc, id, was, now) ? live[`${doc}/${id}`] : null;
    const unproven = wrote && liveUnproven(p, wrote, { doc, id, was, now }, records(p));
    // an approval of these new words made when the rule read otherwise isn't one of this change (T895)
    const same = mine.filter(c => c.state === "decided" && c.wording === now), stale = same.find(c => oneLine(c.was) !== was);
    if (now && (same.some(c => oneLine(c.was) === was) || unproven === "")) continue;
    const open = stale ? null : mine.at(-1);
    const why = stale ? `${stale.decision} approved these words when the rule read "${oneLine(stale.was)}"`
      : !open ? `no answered question changes it${unproven ? ` (${unproven})` : ""}`
      : open.state === "decided" ? `${open.decision} approved other words: "${open.wording}"`
      : open.wording !== now ? `${open.decision}, not approved yet, asks for other words: "${open.wording}"`
      : `${open.decision} asks for it and isn't approved${open.why ? `: ${open.why}` : " yet"}`;
    const ask = `"rule": ${JSON.stringify({ doc, id, wording: now || "<words that say it no longer holds>" })}`;
    out.push(`the rule ${id} in ${doc} ${now ? `would read "${now}"` : "would be gone"} (it reads "${was}"), and ${why}. ${open
      ? `Leave the document as it is: once the designer approves ${open.decision}, the merge of its card writes its words in`
      : `Take the change out and ask the designer: ringmaster ask, a decide with ${ask}; the merge of its card then writes the words in${now ? "" : ". A rule keeps its name when its words change"}`}`);
  }
  return out;
}

/** The documents that differ between tree-ish `from` and `to` ("" for none) in the repo at `cwd`, whose
 *  documents are in its folder `dir`: { before, after }, as ruleRefusals takes them. Only a plain file is a document, as
 *  the board reads them (a link is none, whatever it points at; nor is an index.md or a
 *  log.md, so rules one held in `from` have to be in a document in `to`). Throws when git can't say. */
export function docsBetween(cwd, dir, from, to) {
  const run = (...a) => execFileSync("git", ["-C", cwd, "--literal-pathspecs", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  const [a, b] = [from, to].map((at) => at || run("hash-object", "-t", "tree", "/dev/null").trim());
  const raw = run("diff-tree", "-r", "--raw", "--no-abbrev", "--no-renames", "-z", a, b, "--", dir);
  const before = {}, after = {}, parts = raw.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const [modeA, modeB, a, b] = parts[i].slice(1).split(" "), rel = path.posix.relative(dir, parts[i + 1]);
    if (!rel.endsWith(".md") || rel.includes("/")) continue;
    const blob = (mode, sha) => (/^100/.test(mode) ? run("cat-file", "blob", sha) : null);
    before[rel.slice(0, -3)] = blob(modeA, a);
    after[rel.slice(0, -3)] = isReserved(rel) ? null : blob(modeB, b);
  }
  return { before, after };
}

/** What tree-ish `at` of the repo at `cwd` has at `file` and at each folder above it: { <path>: { mode, sha } }. `file` is a
 *  folder too unless `plain`. Throws when git can't say, or when one that is there is something else: a link (what is
 *  behind it can't be compared), or a file where a folder goes. */
function entries(cwd, at, file, plain = false) {
  const paths = file.split("/").map((_, i, all) => all.slice(0, i + 1).join("/"));
  const raw = execFileSync("git", ["-C", cwd, "--literal-pathspecs", "ls-tree", "-z", at, "--", ...paths], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const found = Object.fromEntries(raw.split("\0").filter(Boolean).map(l => { const [, mode, sha, name] = /^(\d+) \S+ (\S+)\t([\s\S]*)$/.exec(l); return [name, { mode, sha }]; }));
  const odd = paths.find(x => found[x] && !(plain && x === file ? /^100/ : /^040000$/).test(found[x].mode));
  if (odd) throw new Error(`${odd} is ${found[odd].mode === "120000" ? "a link" : "something else"} where a plain ${plain && odd === file ? "file" : "folder"} goes, so the documents can't be compared`);
  return found;
}

/**
 * Why commit or tree `to` can't go onto `from` ("" for none) in project `p`'s own repo, for the rules it changes there
 * (ruleRefusals's lines). `cwd` is a checkout of that repo. A document `from` lacks and `to` brings is compared with the
 * file on disk when there is one git doesn't track (added by force), which a merge would write over.
 *
 * The data folder is the one each side's own .ringmaster/config.json names. When `to` names another, its documents are the
 * ones `to` itself holds there, never what is on disk: a move brings every rule along unchanged, or is refused.
 */
export function treeRules(p, from, to, cwd = p.project) {
  const CONFIG = ".ringmaster/config.json", base = path.resolve(p.project);
  const dataAt = (at) => {
    const e = at && entries(cwd, at, CONFIG, true)[CONFIG];
    if (!e) return null;
    const text = execFileSync("git", ["-C", cwd, "cat-file", "blob", e.sha], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    let c;
    // a config that can't be read counts as an empty one, as core/paths.mjs reads it; one that comes in broken is refused
    try { c = JSON.parse(text) ?? {}; } catch { if (at === to) throw new Error(`${CONFIG} isn't JSON after this`); c = {}; }
    return path.resolve(base, c.dataDir || ".ringmaster");
  };
  const a = dataAt(from), was = a ?? p.data, now = dataAt(to) ?? (a ? path.resolve(base, ".ringmaster") : p.data);
  /** Its documents folder in the repo, "" when it's outside. */
  const inRepo = (data) => { const rel = path.relative(base, docsDir({ data })).split(path.sep).join("/"); return rel.startsWith("../") ? "" : rel; };
  const [old, dir] = [was, now].map(inRepo);
  if (old && from) entries(cwd, from, old);
  if (dir) entries(cwd, to, dir);
  const disk = docsDir({ data: was }), onDisk = (slug) => (fs.existsSync(path.join(disk, `${slug}.md`)) ? ((isReserved(slug) ? fileText : docText)({ ...p, data: was }, slug)) : null);
  if (was === now) {
    if (!dir) return [];
    const { before, after } = docsBetween(cwd, dir, from, to);
    for (const slug of Object.keys(before)) if (before[slug] === null && !git(cwd, "ls-files", "--", `${dir}/${slug}.md`)) before[slug] = onDisk(slug);
    return ruleRefusals(p, before, after);
  }
  const before = old && from ? docsBetween(cwd, old, from, "").before : {}, after = dir ? docsBetween(cwd, dir, "", to).after : {};
  // the documents in force, where git doesn't keep them in this repo: the folder `from` names, never the one `to` does
  if (!Object.keys(before).length && !fs.existsSync(was)) throw new Error(`the data folder moves from ${path.relative(base, was)}, which isn't there to compare its rules with`);
  for (const f of fs.existsSync(disk) ? fs.readdirSync(disk) : []) if (f.endsWith(".md")) before[f.slice(0, -3)] ??= onDisk(f.slice(0, -3));
  for (const slug of new Set([...Object.keys(before), ...Object.keys(after)])) { before[slug] ??= null; after[slug] ??= null; }
  return ruleRefusals(p, before, after);
}

/** treeRules for a branch's commit `sha`: what it changes since it left main. */
export const branchRules = (p, sha) => {
  const base = execFileSync("git", ["-C", p.project, "merge-base", "main", sha], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  return treeRules(p, base, sha);
};

/** What the PM is told when `c`'s question got an answer that doesn't approve it. */
const notChanged = (c) => `rules: warning: ${c.id} in ${c.doc} isn't changed by ${c.decision}: ${c.why || "it has no answer from the board"}. ${c.unread
  ? "Once they can be, the next merge tries again"
  : c.unsigned ? "The designer can confirm it with one touch on the board's page /keys; the next merge then writes it"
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

/** The lock on the documents couldn't be had in time: nothing was written. */
class RulesBusy extends Error {}
/** Runs `land` (synchronous) holding the lock on the data folder's documents and their kept changes, waiting `seconds` for
 *  it (long: commits are made inside). flock on an empty folder of its own, as the queue's (core/queue-lib.mjs
 *  withQueueLock). Always the innermost: nothing inside takes the answer lock or the queue's. */
function withRulesLock(p, seconds, land) {
  const lock = path.join(p.data, ".rules-lock");
  fs.mkdirSync(lock, { recursive: true });
  const fd = fs.openSync(lock, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    const got = spawnSync("flock", ["-w", String(seconds), "-E", "75", "3"], { stdio: ["ignore", "ignore", "ignore", fd] });
    if (got.status === 75) throw new RulesBusy();
    if (got.status !== 0) throw new Error("they couldn't be locked");
    return land();
  } finally { fs.closeSync(fd); }
}

/** Of the kept changes, what a landing carries (landRules says which), and `mine`: its own, when that isn't approved. */
function carriedBy(p, { id, only, codes }) {
  const all = standing(p), mine = all.find(c => c.decision === id && c.state !== "decided");
  const carried = (c) => only ? c.decision === id && c.wordingOnly === true : c.decision === id || (!!c.landed
    || (c.branch ? !!c.head && git(p.project, "merge-base", "--is-ancestor", c.head, "main") !== null : c.codes.some(x => codes.includes(x))));
  return { mine, changes: all.filter(c => (c.state || c.altered) && c !== mine && carried(c)) };
}

/**
 * The merge's step for the documents, beside the concepts' (core/concepts.mjs mergeChanges): each decided change this
 * landing carries is written into its document and its kept change dropped. A change whose decide names a branch is
 * carried by that decide's merge (`id`), or by any other once main has its head (a branch stacked on it that merged first,
 * an earlier question on the same branch, a write that failed);
 * one with no branch, by the landing of the card it names (`codes`). One marked `landed` (its card landed while it wasn't
 * answered yet, or its write failed) is carried by any merge. `only`: the change of decide `id` and no other (T873, the
 * press on a wording fix: no merge, so it carries nothing else), and only when it was kept as one of wording only.
 * `wrote` gets the decides whose change was written.
 *
 * Where it goes: the data folder's own repo, a commit there. A data folder kept in the project's repo: folded into the
 * merge commit while no remote has it and the document had no other change waiting; after a queue landing (`at`), or once pushed, the file is left changed for the
 * PM's next `ringmaster commit`, as decided.md is, so main never gets a commit of its own for it.
 *
 * One landing at a time (withRulesLock). When another one holds the documents for longer than `wait` seconds, nothing is
 * written and what this one carries is marked `landed`, as after a failed write, so the next merge writes it.
 *
 * Returns the lines to print. Never throws: a change it can't write keeps its mark and is named.
 */
export function landRules(p, { wait = 30, ...landing } = {}) {
  try { return withRulesLock(p, wait, () => landHeld(p, landing)); }
  catch (e) {
    if (!(e instanceof RulesBusy)) return [`rules: warning: the documents weren't checked: ${e.message}`];
    let late = [];
    try {
      late = carriedBy(p, { id: "", codes: [], ...landing }).changes.filter(c => !c.altered).map(c => c.decision);
      // (one the other landing has just written has no record any more, and gets none)
      const r = late.length ? updateJson(askedFile(p), {}, (now) => ({ ...now, ...Object.fromEntries(late.filter(k => now?.[k]).map(k => [k, { ...now[k], landed: true }])) })) : {};
      if (r.error) throw new Error(r.error);
    } catch (err) { return [`rules: warning: another landing has been writing the documents for ${wait} seconds, so nothing was written${late.length ? ` (${late.join(", ")})` : ""}, and it may not be tried again: ${err.message}`]; }
    return [`rules: warning: another landing has been writing the documents for ${wait} seconds, so nothing was written${late.length ? `: the next merge writes ${late.join(", ")}` : ""}`];
  }
}

/** landRules, once it holds the lock. */
function landHeld(p, { id = "", only = false, wrote = [], codes = [], at = "", date = localIso().slice(0, 10) }) {
  const out = [];
  try {
    const { mine, changes } = carriedBy(p, { id, only, codes });
    if (mine) out.push(notChanged(mine));
    const marks = {};
    for (const c of changes) {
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
      try { out.push(...landRule(p, c, { codes, at, date })); wrote.push(c.decision); }
      catch (e) {
        if (e.over) { out.push(`rules: warning: ${c.id} in ${c.doc} isn't written: ${e.message}`); continue; }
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

/** File `rel` as the HEAD of the repo at `top` has it, "" when it has none (or there is no repo, or no commit yet). Throws
 *  when git can't say, so that no answer never reads as no document (T895). */
function committedText(top, rel) {
  if (!top || git(top, "rev-parse", "-q", "--verify", "HEAD") === null) return "";
  const there = git(top, "--literal-pathspecs", "ls-tree", "HEAD", "--", rel);
  if (there === "") return "";
  try { return execFileSync("git", ["-C", top, "show", `HEAD:${rel}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }); }
  catch (e) { throw new Error(`git can't read what is committed of ${rel} (${String(e.stderr || e.message).trim().split("\n").pop()})`); }
}

/** Writes one decided change; an error thrown once the document was written carries its hash (`wrote`), when nothing else
 *  waited in it, so the next try knows the file as its own and commits it. One with `over` won't be tried again: a wording
 *  fix of a rule that has changed since it was asked, whose words would undo that change, or any change to a rule whose
 *  committed words are others since, which the designer's press doesn't cover; its kept change is dropped. */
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
  const over = [c.decision, ...readChanges(p).filter(x => replaces(c, x)).map(x => x.decision)];
  const drop = (f) => updateJson(f, {}, (all) => Object.fromEntries(Object.entries(all ?? {}).filter(([k]) => !over.includes(k))));
  const head = committedText(top, rel), had = head && parseDoc(head, c.doc, { loose: true }).rules.find(r => r.name === c.id);
  const key = `${c.doc}/${c.id}`, committed = had ? oneLine(wordsOf(had)) : "";
  // the approvals that lead from the committed words to these (rule-live.json's Live, T895): this one alone, when those are
  // its old words, or its new ones already; else with the changes written before it and never committed
  const kept = readJson(liveFile(p), null)?.[key], leadsTo = (words) => kept?.digest === liveDigest(p, c.doc, c.id, committed, oneLine(words));
  const alone = !had || [oneLine(c.was), oneLine(c.wording)].includes(committed);
  const chain = alone ? { decision: c.decision }
    : kept?.decision === c.decision && leadsTo(c.wording) ? { decision: c.decision, earlier: kept.earlier } // an earlier try kept it
    : leadsTo(c.was) ? { decision: c.decision, earlier: [...[].concat(kept.earlier ?? []), { decision: kept.decision, wording: c.was }] } : null;
  // none does: the check on that commit would refuse it (ruleRefusals), so it is neither written nor committed by a retry
  const gone = !alone && (!chain || !!liveUnproven(p, chain, { doc: c.doc, id: c.id, was: committed, now: oneLine(c.wording) }, records(p)));
  const moved = !!rule && wordsOf(rule) !== c.was;
  if (gone || (!there && c.wordingOnly && (!rule || moved))) {
    // with the ones it replaced: the designer chose it over them, so they mustn't come back
    const r = drop(changesFile(p));
    if (r.error) throw new Error(r.error);
    try { drop(askedFile(p)); } catch { /* a record with no change approves nothing */ }
    const why = !rule ? `it was taken out of the document since ${c.decision} was asked` : moved && !there ? `it has changed since ${c.decision} was asked` : `the words ${c.decision} was asked to change aren't the committed ones (put the document back as it is committed first)`;
    throw Object.assign(new Error(`${why}, and the new words were made from the old ones. Ask again if they should still change`), { over: true });
  }
  if (!there) {
    const next = withWording(text, c.doc, c), card = c.codes.find(x => codes.includes(x)) ?? c.codes[0];
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, appendChange(next, changeLine(date, card, `${c.id}: new wording (${c.decision})${c.wordingOnly && rule ? `. ${leaks(p, wordsOf(rule)) ? "Its old words named a private project, so they are left out here" : `It read: ${wordsOf(rule)}`}` : ""}`)), { flag: "wx", mode: 0o600 });
    fs.chmodSync(tmp, fs.statSync(file).mode & 0o777);
    fs.renameSync(tmp, file);
    if (moved) out.push(`rules: warning: ${c.id} had changed since ${c.decision} was asked; it now has the wording the designer approved. It read: ${wordsOf(rule)}`);
  }
  let where;
  try { where = commitDoc(p, file, `Rule ${c.id} (${c.doc}): the wording of ${c.decision}`, { clean, at }); }
  catch (e) { throw Object.assign(e, clean && { wrote: hash(file) }); }
  // the document may be committed later, by the PM: its kept change is gone by then, so this says the words are approved
  const live = updateJson(liveFile(p), {}, (all) => ({ ...all, [key]: { digest: liveDigest(p, c.doc, c.id, committed, c.wording), ...chain } }));
  if (live.error) throw new Error(live.error);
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
