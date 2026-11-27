#!/usr/bin/env node
// The ledger's recs for decisions answered before T42 (core/ledger.mjs keeps a rec and its bucket on each line since):
// each line's item is found by its D number in a decisions.json's git history, and its last rec and options there give
// the bucket (bucketOf). A line with no rec found stays as it is: unbucketed.
//
//   ringmaster decisions backfill [--dry] [--from <repo>] [--file <path in the repo>] [--transcripts <dir>…]
//
// --from is the git repo holding the history (the data folder's, by default), --file the queue's path in it
// (decisions.json at the data folder's place in that repo, by default). --transcripts reads Claude Code transcript
// folders instead (a project whose queue is git-ignored has no history): the `ringmaster ask '<json>'` commands in
// them, the last ask per ID. --dry prints the counts without writing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BUCKETS, bucketOf, isUnknown, readLedger, recOption, recText, writeLedger } from "./ledger.mjs";
import { isMain } from "./queue-lib.mjs";

/** Each decide item's last rec and options in a file's git history, by ID: Map<id, { rec, options, title }>. */
export function recsFromHistory(repo, file) {
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 });
  const found = new Map();
  let commits = [];
  try { commits = git("log", "--format=%H", "--reverse", "--", file).split("\n").filter(Boolean); } catch { return found; }
  for (const c of commits) {
    let q;
    try { q = JSON.parse(git("show", `${c}:${file}`)); } catch { continue; }
    for (const item of q?.decide ?? []) if (item?.id && item.rec) found.set(item.id, { rec: item.rec, options: item.options, title: item.title ?? item.q });
  }
  return found;
}

/** The JSON of each `ringmaster ask '<json>'` (or `ask.mjs '<json>'`) in a shell command, unquoted ('\'' is a quote). */
export function askJsons(command) {
  const out = [];
  const re = /(?:ringmaster ask|ask\.mjs) '/g;
  for (let m; (m = re.exec(command));) {
    let i = m.index + m[0].length, text = "";
    for (; i < command.length; i++) {
      if (command[i] !== "'") { text += command[i]; continue; }
      if (command.startsWith("'\\''", i)) { text += "'"; i += 3; continue; }
      break;
    }
    if (i < command.length) out.push(text);
  }
  return out;
}

/** Each decide item's last ask in Claude Code transcripts (the folders' *.jsonl, by time), by ID: Map<id, { rec, options,
 *  title }>. Only Bash commands count. */
export function recsFromTranscripts(dirs) {
  const asks = [];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).map(f => path.join(dir, f)); } catch {}
    for (const f of files) for (const raw of fs.readFileSync(f, "utf8").split("\n")) {
      if (!raw.includes("ask")) continue;
      let line;
      try { line = JSON.parse(raw); } catch { continue; }
      const content = line?.message?.content;
      if (!Array.isArray(content)) continue;
      for (const b of content) {
        if (b?.type !== "tool_use" || b.name !== "Bash" || typeof b.input?.command !== "string") continue;
        for (const j of askJsons(b.input.command)) {
          try { const item = JSON.parse(j); if (item?.id && item.rec) asks.push({ at: line.timestamp ?? "", item }); } catch {}
        }
      }
    }
  }
  const found = new Map();
  for (const { item } of asks.sort((a, b) => a.at.localeCompare(b.at))) found.set(item.id, { rec: item.rec, options: item.options, title: item.title ?? item.q });
  return found;
}

/** Buckets the ledger's lines that have none from `recs`. Returns the sections (changed in place) and what happened:
 *  counts per bucket, the lines left unbucketed, the lines already bucketed, and the recs that named no option. */
export function backfill(sections, recs) {
  const counts = Object.fromEntries(BUCKETS.map(b => [b, 0]));
  const r = { counts, filled: [], unbucketed: [], already: 0, unnamed: [] };
  for (const s of sections) for (const e of s.entries) {
    if (isUnknown(e)) continue;
    if (e.bucket) { r.already++; continue; }
    const item = recs.get(e.id);
    if (!item) { r.unbucketed.push(e.id); continue; }
    const options = item.options?.length ? item.options : ["Yes", "No"];
    e.rec = recText(item.rec);
    e.bucket = bucketOf(item.rec, options, e.answer);
    counts[e.bucket]++;
    r.filled.push(e);
    if (!recOption(item.rec, options)) r.unnamed.push({ id: e.id, rec: e.rec, options });
  }
  return { sections, ...r };
}

async function main() {
  const P = await import("./paths.mjs");
  const [cmd, ...args] = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  if (cmd !== "backfill") { console.error("usage: ringmaster decisions backfill [--dry] [--from <repo>] [--file <path in the repo>] [--transcripts <dir>…]"); process.exit(2); }
  P.needProject();
  const dry = args.includes("--dry");
  const repo = path.resolve(opt("--from") ?? P.DATA);
  let top = repo;
  try { top = execFileSync("git", ["-C", repo, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  const file = opt("--file") ?? path.relative(top, P.QUEUE);
  const ti = args.indexOf("--transcripts"), dirs = ti >= 0 ? args.slice(ti + 1).filter(a => !a.startsWith("--")) : [];
  const recs = dirs.length ? recsFromTranscripts(dirs) : recsFromHistory(top, file);
  const r = backfill(readLedger(), recs);
  const total = r.filled.length + r.unbucketed.length + r.already;
  console.log(dirs.length ? `${recs.size} recs in the asks in ${dirs.length} transcript folder${dirs.length === 1 ? "" : "s"}.` : `${recs.size} recs in ${file}'s history (${top}).`);
  console.log(`${dry ? "Would bucket" : "Bucketed"} ${r.filled.length} of ${total} decisions: ${r.counts.with} with the PM · ${r.counts.against} against · ${r.counts.own} own.`);
  if (r.already) console.log(`${r.already} already had a bucket.`);
  console.log(`${r.unbucketed.length} unbucketed (no rec found)${r.unbucketed.length ? ": " + r.unbucketed.join(", ") : ""}.`);
  if (r.unnamed.length) console.log(`The rec named no option, so own (${r.unnamed.length}):\n${r.unnamed.map(u => `  ${u.id}: "${u.rec.slice(0, 80)}" | ${u.options.join(" / ")}`).join("\n")}`);
  if (!dry && r.filled.length) { writeLedger(r.sections); console.log(`Written to ${P.rel(P.LEDGER)}.`); }
}
if (isMain(import.meta.url)) main().catch(e => { console.error("decisions:", e.message); process.exit(1); });
