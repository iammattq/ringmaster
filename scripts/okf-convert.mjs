#!/usr/bin/env node
// Makes a project's knowledge folders fit OKF (T939, core/okf.mjs): a header on each Knowledge document that has none
// (type: rules, its title, status: draft while its Draft line is there), the index.md at each folder's top, and no header
// on the release notes' index (releases/index.md: OKF keeps the name for a list, D-T939plan; only the header it was once
// written with comes off, T951). Nothing under a header is touched: each file's old bytes are compared with the end of its
// new ones, by hash, and its rules as the board reads them before and after. Any other file that doesn't fit is named and
// left alone.
//
//   node scripts/okf-convert.mjs [<checkout>…]            what it would change, as a table; writes nothing
//   node scripts/okf-convert.mjs --write <checkout>…      writes it; committing is yours
//
// A checkout is a project's main folder or a worktree of it (a branch for that project's PM); none: every registered one.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { bundlesOf, rootFile } from "../core/knowledge.mjs";
import { okf } from "../core/knowledge-check.mjs";
import { parseDoc, rulesChanged } from "../core/knowledge-docs.mjs";
import { headerText, okfProblems, splitHeader } from "../core/okf.mjs";
import { MACHINE, projectPaths } from "../core/paths.mjs";
import { isMain } from "../core/queue-lib.mjs";

const hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

/** Document `text` (slug `slug`) with its header: { text, was, now: its body's hash before and after, same: whether the
 *  body and everything the board reads are what they were }, or { error }. */
export function withHeader(text, slug) {
  const doc = parseDoc(text, slug);
  if (doc.error) return { error: `it can't be read as a document (${doc.error})` };
  if (splitHeader(text).header !== null || /^\uFEFF|\r/.test(text)) return { error: "it has a header already, or line ends this doesn't write" };
  const out = `${headerText([["type", "rules"], ["title", doc.subject], ["status", doc.draft ? "draft" : ""]])}\n${text}`;
  // what stands under the header and its blank line
  const under = splitHeader(out).body.slice(1), { words, broken } = rulesChanged({ [slug]: text }, { [slug]: out });
  return { text: out, was: hash(text), now: hash(under), same: under === text && !words.length && !broken.length && JSON.stringify(parseDoc(out, slug)) === JSON.stringify(doc) };
}

/** The header `ringmaster release` once wrote on the release notes' index, with the empty line under it. */
const INDEX_HEADER = /^---\ntype: release\n---\n\n?/;
/** The release notes' index `text` with no header, as withHeader gives it. Only INDEX_HEADER comes off: anything else
 *  between two --- lines may be the reader's words (T951), so the file is for a person to look at; so is one with bytes
 *  that aren't text, which writing it would change. */
export function withoutHeader(text) {
  if (!INDEX_HEADER.test(text)) return { error: "what is between its --- lines isn't the header this list was written with, so it may be words to keep: look at it by hand" };
  if (text.includes("\uFFFD")) return { error: "it has bytes that aren't text, which this would change: look at it by hand" };
  // `was` is of the file's own words from the list's heading on, not of what was kept
  const under = text.replace(INDEX_HEADER, ""), was = text.slice(text.search(/^# Releases$/m));
  return { text: under, was: hash(was), now: hash(under), off: true, same: under === was && !okfProblems("releases/index.md", under).length };
}

/** Why `file` can't be written from here, or "": its folder is outside the checkout `root`, or it has a second name (a
 *  hard link), which would be another file's words too. */
function notOurs(root, file) {
  let dir = path.dirname(file);
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const rel = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(dir)), st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return "its folder is outside the checkout";
  return st && (!st.isFile() || st.nlink !== 1) ? "it isn't a plain file of its own" : "";
}

/** Writes one file of a plan: a new one only where nothing is, another in one step, and only over the text it was read as. */
function put(root, { file, text, read }) {
  const why = notOurs(root, file);
  if (why) throw new Error(`${file}: ${why}`);
  if (read === undefined) return fs.writeFileSync(file, text, { flag: "wx" });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { flag: "wx", mode: fs.statSync(file).mode });
  if (fs.readFileSync(file, "utf8") !== read) { fs.unlinkSync(tmp); throw new Error(`${file} changed while it was being converted: run it again`); }
  fs.renameSync(tmp, file);
}

/** What converting project `p` changes: { files: [{ file, text, read?, was?, now?, off?, same }], left: [{ file, why }] }. */
export function plan(p) {
  const files = [], left = [];
  for (const b of okf(p)) {
    const root = rootFile(bundlesOf(p).find((x) => x.dir === b.dir));
    if (root) files.push({ ...root, same: !okfProblems("index.md", root.text).length });
    for (const { file: rel, text, why } of b.bad) {
      const file = path.join(b.dir, rel), slug = /^documents\/([^/]+)\.md$/.exec(rel)?.[1];
      const made = text === null ? { error: why.join("; ") } : rel === "releases/index.md" ? withoutHeader(text) : slug && splitHeader(text).header === null ? withHeader(text, slug) : { error: why.join("; ") };
      if (made.error) left.push({ file, why: made.error }); else files.push({ file, read: text, ...made });
    }
  }
  return { files, left };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2), write = args[0] === "--write", roots = write ? args.slice(1) : args;
  if (roots.some((r) => r.startsWith("-") || !fs.existsSync(r)) || (write && !roots.length)) {
    console.error("usage: node scripts/okf-convert.mjs [<checkout>…] | --write <checkout>…");
    process.exit(2);
  }
  const all = (roots.length ? roots.map((r) => path.resolve(r)) : MACHINE.projects ?? []).filter((r) => fs.existsSync(r)).map((root) => ({ root, p: projectPaths(root) }));
  console.log("| Project | File | Change | Body before | Body after |\n|---|---|---|---|---|");
  const left = [];
  for (const { root, p } of all) {
    // before anything in it is read
    const far = bundlesOf(p).map((b) => path.join(b.dir, "index.md")).find((f) => notOurs(root, f));
    if (far) { console.error(`${p.name}: nothing written: ${far}: ${notOurs(root, far)}`); process.exitCode = 1; continue; }
    const made = plan(p), other = made.files.map((f) => ({ f, why: notOurs(root, f.file) })).filter((x) => x.why), odd = made.files.filter((f) => !f.same);
    if (odd.length) { console.error(`${p.name}: nothing written: ${odd.map((f) => path.relative(root, f.file)).join(", ")} wouldn't read the same`); process.exitCode = 1; continue; }
    if (other.length) { console.error(`${p.name}: nothing written: ${other.map(({ f, why }) => `${f.file}: ${why}`).join("; ")}`); process.exitCode = 1; continue; }
    if (!made.files.length) console.log(`| ${p.name} | none | | | |`);
    for (const f of made.files) {
      if (write) put(root, f);
      console.log(`| ${p.name} | ${path.relative(root, f.file)} | ${f.off ? "header taken off" : f.was ? "header added" : "new index"} | ${f.was ?? ""} | ${f.now ?? ""} |`);
    }
    left.push(...made.left.map((x) => `${p.name}: left as it is: ${path.relative(root, x.file)}: ${x.why}`));
  }
  if (left.length) console.log(`\n${left.join("\n")}`);
}
