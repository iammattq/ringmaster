#!/usr/bin/env node
// `ringmaster eval` (T183, private/specs/T177-plan.md "The eval (M5)"): the frozen cards (eval/cards/<id>/card.json),
// each run by a scratch team (scratch.mjs) from its base with the designer's words as the idea, answered by the stub
// designer (stub.mjs), scored (score.mjs) and compared with the last eval. Never automatic: the release's Cut item
// offers it when core/ or playbook/ changed since the last eval.
//
//   ringmaster eval --version v0.17.0 [--cards T154,T164] [--runs 2] [--cap 25] [--timeout 120] [--keep] [--baseline]
//   (--baseline: this eval is the new baseline, compared with none; T461)
//   (--into, T461: the cards run replace theirs in the eval already written for that version; a card's own `cap` beats --cap)
//   [--model <m>] [--effort <e>] (T470: every card's members on that model and effort, over the card's own `model` and
//   `effort`; each run records what it was pinned to and what its replies ran on)
//
// The runs go round by round (T470): every card once, then every card again, so a round's total is known as it ends
// and the eval's spread across rounds is the replay's own noise.
//
// One card's run, on the laptop, one at a time:
//   1. the scratch project at the card's base, with the harness at HEAD of this checkout, and the PC when it answers
//      (T244: its heavy jobs go there, else to the laptop; the run records which, as `pc` and `heavy`)
//   2. the PM (`ringmaster pm`) in the run's own tmux server; a pane watcher accepts Claude's folder-trust dialog for
//      the PM and each member window team.sh opens there
//   3. once the PM's doorbell reads the bell (its offset file), the idea is queued under the card's number
//   4. the stub designer answers the queue until a done line names the card (or the PM closes it: a study), the run's
//      $ passes --cap, or --timeout
//      minutes pass
//   5. the hidden test on the scratch project's main; the send-backs, refusals, interventions, $ and minutes, and where
//      its heavy jobs ran
//   6. the logs kept under <eval root>/logs/<run>/, the scratch project removed
// Then <data>/metrics/eval-<version>.json, and the summary printed.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EVAL_ROOT, heavyJobs, queueIdea, scratchEnv, scratchPaths, setup, teardown } from "./scratch.mjs";
import { hiddenTest } from "./stub.mjs";
import { backs, dirsUnder, interventions, pmMeasures, teamMeasures, transcriptMeasures } from "./measure.mjs";
import { evalFile, evalRecord, lastEval, summaryText, whereText, writeEval } from "./score.mjs";
import { doneCode, transcriptDir } from "../stats.mjs";
import { parsePick } from "../board/actions.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CARDS = path.resolve(HERE, "../../eval/cards");
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };

const isDefault = (x) => typeof x === "string" && x.trim().toLowerCase() === "default";
/** A model/effort pin as the board takes it (T470): board/actions.mjs parsePick's normalised { model?, effort? }
 *  (trimmed, lower case, a Gemini model refused: the members are Claude), or { error } naming `where`
 *  ("--model/--effort", "card T154"). An explicit "default" is kept as null (it clears a card's pin, see pinOf); an
 *  omitted one is left out. */
export function pinFrom({ model, effort } = {}, where = "pin") {
  const p = parsePick({ model: model ?? undefined, effort: effort ?? undefined });
  if (p.error) return { error: `eval: ${where}: ${p.error}` };
  return {
    ...(p.model ? { model: p.model } : isDefault(model) ? { model: null } : {}),
    ...(p.effort ? { effort: p.effort } : isDefault(effort) ? { effort: null } : {}),
  };
}

/** The value after flag `k` in `args` (`d` when the flag isn't there); throws when the flag is last or followed by
 *  another flag, so a run never starts without an option the designer typed. */
export function argOf(args, k, d) {
  const i = args.indexOf(k);
  if (i < 0) return d;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`eval: ${k} needs a value`);
  return v;
}

/** The frozen cards, by id (all of eval/cards/ when `ids` is empty); a card's `model` or `effort` must be usable. */
export function loadCards(ids = [], dir = CARDS) {
  const all = fs.readdirSync(dir).filter(d => fs.existsSync(`${dir}/${d}/card.json`)).sort();
  const pick = ids.length ? ids : all;
  for (const id of pick) if (!all.includes(id)) throw new Error(`eval: no frozen card ${id} (eval/cards/ has ${all.join(", ")})`);
  return pick.map(id => {
    const c = readJson(`${dir}/${id}/card.json`), p = pinFrom(c, `card ${c.id}`);
    if (p.error) throw new Error(p.error);
    const { model, effort, ...rest } = c;
    return { ...rest, ...p, file: `${dir}/${id}/card.json` };
  });
}

/** The model and effort a card's members are pinned to (T470): --model/--effort (`over`) beat the card's own fields,
 *  an explicit default (null in `over`) clearing the card's; null where neither gives one (the card's tier and the PM
 *  decide, as on a real board). */
export const pinOf = (card, over = {}) => ({
  model: "model" in over ? over.model : card.model ?? null,
  effort: "effort" in over ? over.effort : card.effort ?? null,
});

/** Whether the board's done lines name `code` (the merge's done line, "… (T154, D3, eng1)"). */
export const doneFor = (board, code) => (board?.done ?? []).some(l => doneCode(l) === code);

/** Whether the PM closed `code` (`next close`, taken.json): how a study ends, with its report and no merge (T461). */
/** The run's cap in $: the card's own (T461: a study reads more than a fix), else --cap. */
export const capOf = (card, cap) => card.cap ?? cap;

export const closedFor = (taken, code) => (Array.isArray(taken) ? taken : []).some(t => t?.id === code && t.closed);

/**
 * The whole eval: every card `runs` times through `runCard` (the real one below, a fake in tests), one at a time, then
 * the record against the last eval, written to `metricsDir`. Returns { record, file }.
 */
export async function evaluate({ cards, runs = 2, version, metricsDir, runCard, harness = null, baseline = false, into = false, pin = null, say = () => {} }) {
  const results = [];
  // `into` (T461): the eval already written for `version` keeps every other card's runs; the cards run now replace
  // theirs (each run carrying its own harness when it differs from the record's), and a baseline stays one
  const had = into ? readJson(evalFile(metricsDir, version), null) : null;
  if (into && !had) throw new Error(`--into: no eval written for ${version} yet`);
  const ids = new Set(cards.map(c => c.id));
  if (had) for (const [id, c] of Object.entries(had.cards ?? {})) if (!ids.has(id)) for (const r of c.runs ?? []) results.push({ card: id, ...r });
  for (let n = 1; n <= runs; n++) {
    let round = 0;
    for (const card of cards) {
      say(`eval: ${card.id} run ${n} of ${runs}`);
      const r = await runCard(card, n);
      say(`eval: ${card.id} run ${n}: hidden test ${r.pass ? "passed" : "failed"}, $${r.usd ?? "?"}, ${r.minutes} min, ${whereText(r)}${r.ended && r.ended !== "done" ? ` (stopped: ${r.ended})` : ""}`);
      results.push({ card: card.id, n, ...(had && harness !== had.harness ? { harness } : {}), ...r });
      round += r.usd ?? 0;
    }
    if (runs > 1) say(`eval: round ${n} of ${runs}: $${Math.round(round * 100) / 100}`);
  }
  const record = evalRecord({ version, harness: had?.harness ?? harness, runs: results, last: lastEval(metricsDir, version), baseline: baseline || !!had?.baseline, pin: pin ?? had?.pin ?? null });
  return { record, file: writeEval(metricsDir, record) };
}

/** Answers Claude's folder-trust dialog in any pane of the tmux server `sock`; returns the panes' screens. */
export function watchPanes(sock) {
  const tm = (...a) => execFileSync("tmux", ["-L", sock, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const screens = {};
  let panes = [];
  try { panes = tm("list-panes", "-a", "-F", "#{pane_id} #{window_name}").trim().split("\n").filter(Boolean); } catch { return screens; }
  for (const row of panes) {
    const [id, ...name] = row.split(" ");
    let s = "";
    try { s = tm("capture-pane", "-p", "-t", id); } catch { continue; }
    screens[`${id} ${name.join(" ")}`] = s;
    if (/Yes, I trust this folder/.test(s)) {
      const on = s.split("\n").find(l => l.includes("❯")) ?? "";
      try { if (!/Yes, I trust/.test(on)) tm("send-keys", "-t", id, "Down"); tm("send-keys", "-t", id, "Enter"); } catch {}
    }
  }
  return screens;
}

/**
 * One real run of `card` (the n-th): the scratch team from set-up to teardown, as the file's head says. `cap` in $,
 * `timeout` in minutes. `pcOn()`: whether the PC answers now (heavy's probe; asked once per run, before set-up).
 * Returns { pass, backs, refusals, interventions, usd, minutes, ended, pc, heavy, pin, pm, members, logs }: `pin` the
 * members' { model, effort } (pinOf: `pin` the --model/--effort given, over the card's own): `pc` "on" or "off" (was the PC
 * the team's), `heavy` { pc, laptop } the heavy jobs that ran on each. For tests: `install` false skips the scratch
 * project's install, and `pmCommand` replaces `ringmaster pm` in the PM's window.
 */
export async function runCard(card, n, { source, harnessSource = source, realMachine, realData, pcOn = () => false, cap = 25, timeout = 120, keep = false, root = EVAL_ROOT(), say = () => {}, install = true, pmCommand = "ringmaster pm", pin: over = {} }) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13);
  const name = `rmeval-${card.id}-${n}`;
  const run = `${root}/${card.id}-${n}-${stamp}`;
  const logs = `${root}/logs/${path.basename(run)}`;
  fs.mkdirSync(logs, { recursive: true });
  const t0 = Date.now(), from = new Date(t0).toISOString();
  const s = scratchPaths(run);
  const minutes = () => Math.round((Date.now() - t0) / 6000) / 10;
  let stub = null, ended = "done", screens = {}, pc = "off";
  const pin = pinOf(card, over);
  try {
    let on = false;
    try { on = !!pcOn(); } catch {}
    pc = setup({ root: run, card, name, source, harnessSource, realMachine, pcOn: on, realData, install }).pc;
    say(`eval: ${name}: heavy jobs go to the ${pc === "on" ? "PC" : "laptop (the PC isn't answering)"}`);
    const env = scratchEnv(run);
    say(`eval: ${name}: the scratch project is at ${s.proj}; the PM starts in tmux -L ${s.sock}`);
    execFileSync("tmux", ["-L", s.sock, "-f", "/dev/null", "new-session", "-d", "-x", "200", "-y", "50", "-s", name, "-n", "pm", "-c", s.proj, pmCommand], { env, stdio: "ignore" });
    // the PM is listening once its doorbell has read the bell up to now (its offset file)
    while (!fs.existsSync(`${s.state}/bell-offset.json`)) {
      screens = watchPanes(s.sock);
      if (Date.now() - t0 > 5 * 60_000) throw new Error(`eval: ${name}: the PM's doorbell didn't start within 5 minutes`);
      await sleep(2000);
    }
    queueIdea(run, card, undefined, pin);
    say(`eval: ${name}: ${card.id} queued${pin.model || pin.effort ? ` (members pinned: ${[pin.model, pin.effort].filter(Boolean).join(", ")})` : ""}`);
    const out = fs.openSync(`${logs}/stub.out`, "a");
    stub = spawn(process.execPath, [`${HERE}/stub.mjs`, run, card.file], { env, stdio: ["ignore", out, out] });
    for (let i = 0; ; i++) {
      screens = watchPanes(s.sock);
      if (doneFor(readJson(`${s.data}/team-status.json`, {}), card.id) || closedFor(readJson(`${s.data}/taken.json`, []), card.id)) break;
      if (Date.now() - t0 > timeout * 60_000) { ended = "timeout"; break; }
      if (i % 6 === 0) {
        // a session with no known price counts nothing, so the cap still holds on the sessions priced
        const { known } = transcriptMeasures([], { from, to: new Date().toISOString(), dirs: dirsUnder(run) });
        if (known > capOf(card, cap)) { ended = `cap: $${known} past $${capOf(card, cap)}`; break; }
      }
      await sleep(5000);
    }
    say(`eval: ${name}: ${ended === "done" ? "merged" : `stopped (${ended})`} after ${minutes()} min`);
  } catch (e) {
    ended = `error: ${e?.message ?? e}`;
  } finally {
    stub?.kill();
    try { execFileSync("tmux", ["-L", s.sock, "kill-server"], { stdio: "ignore" }); } catch {}
  }
  let result;
  try {
    const wall = minutes();
    const to = new Date().toISOString();
    const hidden = ended === "done" ? hiddenTest(s.proj, "main", card) : { pass: false, out: `not run: ${ended}` };
    const m = transcriptMeasures([], { from, to, dirs: dirsUnder(run) });
    const pmDir = transcriptDir(s.proj), dirs = dirsUnder(run);
    const pm = pmMeasures(pmDir, { from, to }), members = teamMeasures(dirs.filter(d => d !== pmDir), { from, to });
    result = { pass: hidden.pass, backs: backs(s.data, card.id), refusals: m.refusals, interventions: interventions(s.stubLog), usd: m.usd, minutes: wall, ended, pc, heavy: heavyJobs(run), pin, pm, members, logs };
    // what to look at afterwards: the stub's answers, the hidden test, the last screens, the scratch board's files
    for (const f of [s.stubLog, `${s.data}/team-status.json`, `${s.data}/taken.json`, `${s.data}/decisions.json`, `${s.data}/decided.md`, `${s.data}/metrics/events.jsonl`, `${s.state}/heavy-times.jsonl`]) if (fs.existsSync(f)) fs.copyFileSync(f, `${logs}/${path.basename(f)}`);
    fs.writeFileSync(`${logs}/hidden.txt`, hidden.out);
    fs.writeFileSync(`${logs}/screens.txt`, Object.entries(screens).map(([k, v]) => `== ${k}\n${v}`).join("\n"));
    fs.writeFileSync(`${logs}/result.json`, JSON.stringify(result, null, 2) + "\n");
  } finally {
    teardown(run, { keep });
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k, d) => { try { return argOf(args, k, d); } catch (e) { console.error(e.message); process.exit(2); } };
  if (args.includes("-h") || args.includes("--help")) {
    console.log("ringmaster eval --version <v> [--cards T154,T164] [--runs 2] [--cap 25] [--timeout 120] [--model <m>] [--effort <e>] [--keep] [--baseline] [--into]: runs the frozen cards with scratch teams and writes <data>/metrics/eval-<version>.json");
    process.exit(0);
  }
  const { findProject, MACHINE_FILE, projectPaths } = await import("../paths.mjs");
  const source = process.env.RINGMASTER_PROJECT || findProject();
  if (!source) { console.error("ringmaster eval: run it in the harness's own project"); process.exit(1); }
  const p = projectPaths(source);
  const harness = execFileSync("git", ["-C", source, "rev-parse", "--short=10", "HEAD"], { encoding: "utf8" }).trim();
  const version = opt("--version");
  if (!version) { console.error("ringmaster eval: give --version <v>, the version being cut (the file is eval-<v>.json)"); process.exit(1); }
  const cards = loadCards((opt("--cards", "") || "").split(",").filter(Boolean));
  const pin = pinFrom({ model: opt("--model"), effort: opt("--effort") }, "--model/--effort");
  if (pin.error) { console.error(pin.error); process.exit(2); }
  const { probePc } = await import("../heavy.mjs");
  const pcOn = () => { const pc = probePc(); return !!(pc.reachable && pc.provisioned); };
  const o = { source, realMachine: readJson(MACHINE_FILE, {}), realData: p.data, pcOn, cap: Number(opt("--cap", 25)), timeout: Number(opt("--timeout", 120)), keep: args.includes("--keep"), pin, say: console.log };
  const { record, file } = await evaluate({ cards, runs: Number(opt("--runs", 2)), version, harness, baseline: args.includes("--baseline"), into: args.includes("--into"), pin: Object.keys(pin).length ? pin : null, metricsDir: `${p.data}/metrics`, runCard: (c, n) => runCard(c, n, o), say: console.log });
  console.log(summaryText(record));
  console.log(`ringmaster eval: ${file}`);
}
