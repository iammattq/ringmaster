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
// Read-only: nothing here writes. A file that doesn't fit is listed with `error` and no rules, and the rest still list.
import fs from "node:fs";
import path from "node:path";
import { SLUG } from "./knowledge.mjs";

/**
 * @typedef {{ id: string, note: string }} Decision
 * @typedef {{ name: string, group: string, text: string, ends: string, study: string, from: Decision[], used: Decision[], in: string[] }} Rule
 * @typedef {{ slug: string, subject: string, draft: boolean, intro: string, error: string,
 *   groups: { name: string, note: string }[], rules: Rule[],
 *   open: { title: string, text: string }[], sources: { path: string, text: string }[] }} KnowledgeDoc
 * `slug` is the file's name without .md; `intro` the lines between the title and the first section; `ends` a date or "";
 * `error` "" when the file is well formed, else what is wrong with it.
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
 *  an indented one after a blank line to its item, as Markdown reads it): [{ n, item, text }]. */
function blocks(lines) {
  const out = [];
  let open = false;
  for (const { n, text } of lines) {
    const t = text.trim();
    if (!t) { open = false; continue; }
    const item = /^[-*]\s+/.test(text);
    if (item) out.push({ n, item, text: t.replace(/^[-*]\s+/, "") });
    else if (!STARTS.test(text) && (open || (/^\s/.test(text) && out.at(-1)?.item))) out.at(-1).text += ` ${t}`;
    else out.push({ n, item, text: t });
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
  return { ok: true, documents: documents.sort((a, b) => a.subject.localeCompare(b.subject) || a.slug.localeCompare(b.slug)) };
}
