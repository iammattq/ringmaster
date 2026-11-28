#!/usr/bin/env node
// The PM's PreCompact hook (core/settings/pm-settings.json, T50): what the compaction's summary keeps, printed as the
// hook's output, which Claude Code adds to the summary's instructions. Every compaction of the PM hears it: the doorbell's
// at 200k (doorbell/hooks/compact.tsx), the engine's own, a typed /compact. Built from the data files at that moment
// (core/compact-steer.mjs). Only for the PM (RINGMASTER_PM=1, set by `ringmaster pm`). It also stamps the compaction's
// time and session in the state folder (T281, core/pm-compactions.mjs), so a Respond after it carries the whole thread.
import fs from "node:fs";
import path from "node:path";
import { BOARD, HANDOFF, INBOX, NAME, NEXT, PROJECT, QUEUE, STATE, rel } from "./paths.mjs";
import { readJson } from "./queue-lib.mjs";
import { recordedHead } from "./merge-heads.mjs";
import { steer } from "./compact-steer.mjs";
import { stampCompaction } from "./pm-compactions.mjs";

if (process.env.RINGMASTER_PM !== "1" || !PROJECT) process.exit(0);
let input = {};
try { input = JSON.parse(fs.readFileSync(0, "utf8")); } catch {}
try { stampCompaction(STATE, input?.session_id); } catch { /* the summary's steer still goes out */ }

/** Each member's latest inbox line, by name. */
function tails() {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(INBOX).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    try { out[f.slice(0, -6)] = JSON.parse(fs.readFileSync(path.join(INBOX, f), "utf8").trim().split("\n").pop()); } catch {}
  }
  return out;
}

const queue = readJson(QUEUE, null);
const next = readJson(NEXT, []);
let handoff = "";
try { handoff = fs.readFileSync(HANDOFF, "utf8"); } catch {}
process.stdout.write(steer({
  name: NAME,
  queue,
  work: readJson(BOARD, null),
  registry: readJson(STATE + "/sessions.json", {}).members ?? [],
  inbox: tails(),
  next: Array.isArray(next) ? next : [],
  handoff,
  headOf: (branch) => recordedHead(branch, queue ?? {}),
  rel,
  files: { queue: QUEUE, board: BOARD, next: NEXT, handoff: HANDOFF },
}) + "\n");
