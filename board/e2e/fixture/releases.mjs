#!/usr/bin/env node
// The sample project's release plan (T44), worked out by core/release.mjs from fixture/state.json so the preview shows
// what a live board would: `base` for the sample as it is (its two unreleased lines planned into v0.4.0, with B3 in
// progress and T6 queued), and samples with more lines landed: `12` (the warning, dismissable, with Prep next release),
// `22` (past 20, Prep and Not now: T61, T197) and `23` (past 20; v0.4.0 is ready, so "Cut v0.4.0" is in Your work and
// there's no Prep, only Not now). Invented lines, no real names.
//   node board/e2e/fixture/releases.mjs      rewrites fixture/releases.json
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { autoPlan, cutRun, planInto, releaseState, warningRun } from "../../../core/release.mjs";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const state = JSON.parse(fs.readFileSync(here("./state.json"), "utf8"));
const tags = state.completed.releases.map(r => ({ tag: r.tag }));
// newest first, as `done` is
const MORE = [
  "Fix: an empty inbox says so instead of loading forever (B22)",
  "Fix: the invite email's link works on the first tap (B21)",
  "Billing: download any invoice as a PDF (B20)",
  "Breaking: the API's v1 webhooks are retired; v2 only (B19)",
  "Search filters remember the last ones used (B18)",
  "Fix: the date picker opens on the selected month (B17)",
  "Keyboard shortcuts for the inbox (B16)",
  "Fix: roles show for invited members before they accept (B15)",
  "Bulk archive in the inbox (B14)",
  "Team avatars in the switcher (B13)",
  "Fix: long workspace names no longer break the header (B12)",
  "Export the settings as JSON (B5)",
  "Notification preferences per channel (B11)",
  "Fix: search highlights whole words only (B10)",
  "Saved views for search results (B9)",
  "Fix: the onboarding checklist keeps its ticks after a reload (B8)",
  "Comments on invoices (B7)",
  "Fix: avatar crops keep the face centred (B6)",
  "Read receipts in the inbox (B4)",
  "Dark mode follows the system setting (B2)",
  "Fix: the session survives a laptop sleep (B1)",
];
const ids = { ...state.ids.done };
let n = Math.max(...Object.values(ids).map(f => Number(f.slice(1))));
const lineOf = (text) => { if (!ids[text]) ids[text] = "F" + ++n; return { text, id: ids[text], release: null, by: "none" }; };
// numbered oldest first, as the board numbers them
const extra = [...MORE].reverse().map(lineOf).reverse();

function sample(count, ready = count > 20) {
  const added = extra.slice(extra.length - (count - 2));
  const lines = [...added, ...state.completed.lines];
  // B3 (in progress) and T6 (queued) are planned into the first version, the lines after them
  let plan = autoPlan(lines, tags, [{ version: "", items: ["B3", "T6"], status: "planned" }]);
  let run = null;
  // past 20 the PM has made v0.4.0 ready: B3 and T6 moved on to the next version first (ready wants its lines landed)
  if (ready) {
    plan = planInto(lines, tags, plan, plan[1].version, ["B3", "T6"], undefined);
    plan[0] = { ...plan[0], status: "ready" };
    plan = autoPlan(lines, tags, plan);
    run = cutRun(plan[0], lines, "/srv/sample-app");
  }
  const releases = releaseState(lines, tags, plan, "/srv/sample-app");
  return { done: added.map(l => l.text), lines: added, ids: Object.fromEntries(added.map(l => [l.text, l.id])), releases, runs: [warningRun(releases, null), run].filter(Boolean) };
}

// T87: the designer's screenshot's case, fifteen long lines in one ready version (13 features, 2 fixes), as merge notes
// read: "PR #n merged: …", "T7: … (PR #29)", a fix with two tasks; Your work has its "Cut" item
const LONG = [
  "Fix: the caution colour is a true amber, apart from error, light and dark (PR #54, T36)",
  "Fix: stacked notifications show the one behind 10 px below the front again, and a row grows out of its card and back, words fading in as the box grows (PR #58, T39+T40)",
  "Saved searches: name one, pin it to the sidebar and share it with the team (T28)",
  "PR #46 merged: team config committed, private folders and the inbox ignored, five gaps written up",
  "PR #47 merged: three onboarding gaps written up (dark dialog contrast, paste-or-pick images, plain dialog)",
  "PR #48 merged: a sunken surface for the settings sidebar, with its gap written up (T29)",
  "PR #49 merged (T30): the client no longer needs Node types; CI typechecks it without them",
  "PR #50 merged: dialog stack, tooltip, progress ring and bar, caution hue gaps written up; popover hit twice",
  "PR #51 merged (T32): dark status colours now pass contrast on every surface and against a progress track",
  "PR #52 merged: stacked notifications drawn as a pile, the newest on top (T34)",
  "PR #53 merged: progress ring and progress bar for uploads, sizes and status tones, contrast-tested (T33)",
  "PR #55 merged: the theme is set up on <html> before the first paint, so call order no longer matters (T35)",
  "PR #56 merged: inbox rows can carry reply buttons; pressing one replies without opening or dragging the row (T37)",
  "PR #57 merged: live \"12m ago\" times on every comment in the board's format, turning amber past a threshold (T38)",
  "T41: the invoice table, its totals row pinned under the scroll, with a currency per line and a quiet tax note (PR #59)",
].reverse();
function long15() {
  const added = LONG.map(lineOf), lines = [...added, ...state.completed.lines];
  let plan = autoPlan(lines, tags, [{ version: "", items: [...LONG].reverse().map(t => /\(T(\d+)/.exec(t) ? "T" + /T(\d+)/.exec(t)[1] : ids[t]).filter(Boolean), status: "planned" }]);
  plan[0] = { ...plan[0], status: "ready" };
  const releases = releaseState(lines, tags, plan, "/srv/sample-app");
  return { done: added.map(l => l.text), lines: added, ids: Object.fromEntries(added.map(l => [l.text, l.id])), releases, runs: [warningRun(releases, null), cutRun(plan[0], lines, "/srv/sample-app")].filter(Boolean) };
}

const base = sample(2);
// T34's tab pill: only fixes unreleased (a patch), and nothing unreleased (the tab shows no count)
const released = state.completed.lines.filter(l => l.release !== null);
const fixOnly = ["Fix: the rim on a focused tab (B31)", "Fix: a long title no longer wraps under the badge (B30)", "Fix: the menu closes on a route change (B29)"].map(text => ({ text, release: null, by: "none" }));
const out = { base: base.releases, 12: sample(12), 22: sample(22, false), 23: sample(23), 15: long15(), fixes: releaseState([...fixOnly, ...released], tags, []), none: releaseState(released, tags, []) };
fs.writeFileSync(here("./releases.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`releases.json: base ${base.releases.count} unreleased; 12: ${out[12].releases.count} (${out[12].runs.length} item); 22: ${out[22].releases.count} (${out[22].runs.length} item); 23: ${out[23].releases.count} (${out[23].runs.length} items)`);
