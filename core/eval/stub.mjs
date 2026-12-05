#!/usr/bin/env node
// The eval's stub designer (T183): answers the scratch PM's queue the way the plan fixes, so a card's run needs no one.
//   decide   its rec (the option the rec names, else the rec's words); none: "your call", an intervention
//   look     Good when the card's hidden test passes on the look's branch, else Needs work; a look `for` a decide is
//            answered with it in one write (the decide: its rec when Good, Needs work when not)
//   run      a member's permission prompt: Deny; anything else: "your call". Both are interventions: the designer
//            would have had to step in
// Every answer is one line of <root>/stub.jsonl: { at, id, kind, text, intervention?, why }.
//
//   node core/eval/stub.mjs <root> <card.json>     (in the scratch environment, scratch.mjs scratchEnv) until killed
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recOption } from "../board/rec.mjs";

export const YOUR_CALL = "Your call: the designer isn't here (the eval's stub). Do what you'd recommend.";
export const NEEDS_WORK = "Needs work: it doesn't do what the card asks yet. Check it against the card again.";
export const DENY = "Deny";
const CARDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../eval/cards");

/** A decide's answer: the option its rec names, else the rec itself; with no rec, "your call" (an intervention). */
export function decideAnswer(d) {
  const rec = String(d.rec ?? "").trim();
  if (!rec) return { text: YOUR_CALL, intervention: true, why: "no rec" };
  const o = d.options?.length ? recOption(rec, d.options) : null;
  return { text: o ?? rec, why: o ? "the option the rec names" : "the rec" };
}

/** A run item's answer: always an intervention. */
export const runAnswer = (r) => (r.auto === "permission" ? { text: DENY, intervention: true, why: "a member's permission prompt" } : { text: YOUR_CALL, intervention: true, why: "something only the designer can run" });

/**
 * A study's hidden check (T461): its report in the data folder `data` (card.hidden.report, e.g. tasks/reports/T267.md)
 * names each of card.hidden.must (regexes, case-insensitive). Returns { pass, out } as hiddenTest does.
 */
export function reportCheck(data, card) {
  let text;
  try { text = fs.readFileSync(`${data}/${card.hidden.report}`, "utf8"); } catch { return { pass: false, out: `no report at ${card.hidden.report}` }; }
  // at least card.hidden.need of them (T461 send-back: a study words a tie its own way); all, without it
  const must = card.hidden.must ?? [], need = card.hidden.need ?? must.length;
  const missing = must.filter(m => !new RegExp(m, "i").test(text)), named = must.length - missing.length;
  return { pass: named >= need, out: `the report names ${named} of ${must.length} (needs ${need})${missing.length ? `; not: ${missing.join("; ")}` : ""}` };
}

/**
 * Whether the card's hidden test passes at `ref` of the repo `proj`: a detached worktree at the ref, the hidden test
 * copied in as test/eval-hidden-<id>.test.ts, the project's installed packages linked in, vitest on that one file.
 * Returns { pass, out }. A study's card checks its report instead (reportCheck).
 */
export function hiddenTest(proj, ref, card, { cards = CARDS } = {}) {
  if (card.hidden?.report) return reportCheck(`${proj}/private`, card);
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), `eval-hidden-${card.id}-`));
  try {
    execFileSync("git", ["-C", proj, "worktree", "add", "-q", "--detach", wt, ref], { stdio: ["ignore", "pipe", "pipe"] });
    const file = `test/eval-hidden-${card.id}.test.ts`;
    fs.mkdirSync(`${wt}/test`, { recursive: true });
    fs.copyFileSync(`${cards}/${card.id}/${card.hidden.file}`, `${wt}/${file}`);
    for (const nm of ["node_modules", "board/node_modules"]) if (fs.existsSync(`${proj}/${nm}`) && !fs.existsSync(`${wt}/${nm}`)) fs.symlinkSync(`${proj}/${nm}`, `${wt}/${nm}`);
    const r = spawnSync(`${proj}/node_modules/.bin/vitest`, ["run", file, "--maxWorkers=2"], { cwd: wt, encoding: "utf8", timeout: 600_000, env: { ...process.env, CI: "1" } });
    return { pass: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.slice(-4000) };
  } catch (e) {
    return { pass: false, out: String(e?.stderr ?? e?.message ?? e).slice(-4000) };
  } finally {
    try { execFileSync("git", ["-C", proj, "worktree", "remove", "--force", wt], { stdio: "ignore" }); } catch {}
    fs.rmSync(wt, { recursive: true, force: true });
  }
}

/**
 * One look at the queue: answers every item not answered yet. `test(ref)` gives { pass } for a look's branch;
 * `apply(action)` is the board's (actions.mjs, bound to the project); `seen` (ids met on an earlier tick) and `done`
 * (ids answered) carry over between ticks. A decide is answered only from its second sight, so a look posted just
 * after it for it is answered with it. Returns the log lines written.
 */
export function tick({ queue, answers = {}, test, apply, seen, done, log, now = () => new Date().toISOString() }) {
  const out = [];
  const say = (kind, id, a) => { const l = { at: now(), id, kind, text: a.text, ...(a.intervention ? { intervention: true } : {}), why: a.why }; out.push(l); log(l); done.add(id); };
  const open = (x) => x && !done.has(x.id) && !(x.id in answers);
  const decides = queue.decide ?? [];
  for (const l of queue.look ?? []) {
    if (!open(l)) continue;
    const r = l.branch ? test(l.branch) : { pass: false };
    const look = r.pass ? { text: "Good", why: `the hidden test passes on ${l.branch}` } : { text: NEEDS_WORK, why: l.branch ? `the hidden test fails on ${l.branch}` : "a look with no branch to test" };
    const d = l.for ? decides.find(x => x.id === l.for) : null;
    if (d && open(d)) {
      const da = r.pass ? decideAnswer(d) : { text: NEEDS_WORK, why: "its look's hidden test fails" };
      const why = apply({ kind: "answers", answers: [{ id: l.id, text: look.text }, { id: d.id, text: da.text }] });
      if (why) { log({ at: now(), id: l.id, error: why }); continue; }
      say("look", l.id, look); say("decide", d.id, da);
    } else {
      const why = apply({ kind: "answer", id: l.id, text: look.text });
      if (why) { log({ at: now(), id: l.id, error: why }); continue; }
      say("look", l.id, look);
    }
  }
  for (const d of decides) {
    if (!open(d)) continue;
    if (!seen.has(d.id)) { seen.add(d.id); continue; }
    if ((queue.look ?? []).some(l => l.for === d.id && open(l))) continue;
    const a = decideAnswer(d);
    const why = apply({ kind: "answer", id: d.id, text: a.text });
    if (why) { log({ at: now(), id: d.id, error: why }); continue; }
    say("decide", d.id, a);
  }
  for (const r of queue.run ?? []) {
    if (!open(r)) continue;
    const a = runAnswer(r);
    const why = apply({ kind: "answer", id: r.id, text: a.text });
    if (why) { log({ at: now(), id: r.id, error: why }); continue; }
    say("run", r.id, a);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, cardFile] = process.argv.slice(2);
  const card = JSON.parse(fs.readFileSync(cardFile, "utf8"));
  const { apply } = await import("../board/actions.mjs");
  const { projectPaths } = await import("../paths.mjs");
  const { readJson } = await import("../queue-lib.mjs");
  const proj = process.env.RINGMASTER_PROJECT;
  const p = projectPaths(proj);
  const logFile = `${root}/stub.jsonl`;
  const log = (l) => fs.appendFileSync(logFile, JSON.stringify(l) + "\n");
  const seen = new Set(), done = new Set();
  const test = (ref) => hiddenTest(proj, ref, card);
  for (;;) {
    try { tick({ queue: readJson(p.queue, {}), answers: readJson(p.answers, {}), test, apply: (a) => apply(proj, a), seen, done, log }); }
    catch (e) { log({ at: new Date().toISOString(), error: String(e?.message ?? e) }); }
    await new Promise(r => setTimeout(r, 3000));
  }
}
