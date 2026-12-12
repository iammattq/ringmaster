#!/usr/bin/env node
// The new shape's sample boards (T535, T506 step two), each a whole BoardState the fixture server serves by name
// (`?fixture=ideas`):
//   ideas.json        the grey-box prototype's sample (the T506 prototype, v7), word for word: its four Active ideas with
//                     their chats and tracks, two Parked, three Done, the kanban's T513-T523, v0.36.0 and v0.37.0, and
//                     Your work's four items. A game about light, wires, mixers and pools: invented, no real names.
//   ideas-empty.json  the states the prototype has none of: no ideas, empty columns, nothing in Your work
//   ideas-chat.json   the chat pane's states (T538): waiting on the first answer, 300 messages and events, a 2,000-character
//                     message with no spaces, a table and code, an image, a review running, back and capped, a concept
//                     draft, saving, saved, not saved and being written, a Parked idea, a shipped one, a dropped one
//   ideas-many.json   40 Active, 30 Parked, 200 Done, 25 cards a column, a 140-character title, a title with no spaces
// The ideas, cardIdea, inReview and doneGroups are written as the prototype words them (its status lines are invented;
// the live board's are core/board/ideas.mjs's); the rest of each state (questions, next, progress, queue, releases)
// agrees with them. Two things the prototype says both ways are kept as its kanban has them: T519 is a quick fix on its
// card (Q705's chat says it was attached to the idea), and v0.37.0 holds the two cards drawn in Done (the stack's card
// says "2 features, 1 fix").
// T549: the raw parts say the same ideas, so core/board/ideas.mjs reading them gives each idea's id, state, reason, cards
// and release, and the whole of cardIdea and itemIdea (test/t549-idea-minors.test.ts holds them to it). What no state
// carries, the ideas' marks (<data>/ideas.json), is under `ideaParts`. A Done idea's release is its shipped card's, so
// each has one: a card on a done line the prototype's Done column doesn't draw (its groups are written by hand), which
// keeps every drawn card's chip as the prototype has it.
// T570: who has each started card now (`holders`, core/board/holder.mjs holdersFor), from the state's progress and watch
// and what else the server reads that no state carries (`holderParts`: the done reports' times, the landing round, the
// held merges, the waits, prs.json); and each card's story (`stories`, by code: what GET /api/story answers, served by
// fixture-server.mjs, never read by the page from the state).
//   node board/e2e/fixture/ideas.mjs      rewrites the three files
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { autoPlan, cutRun, releaseState } from "../../../core/release.mjs";
import { holdersFor } from "../../../core/board/holder.mjs";
import { statusLine } from "../../../core/board/status-line.mjs";

const here = (f) => fileURLToPath(new URL(f, import.meta.url));
const base = JSON.parse(fs.readFileSync(here("./state.json"), "utf8"));

// the fixture's clock: the prototype's "Dec 6" look and "Dec 7" build are around it (the server shifts every time to now)
const NOW = "2026-12-07T15:00:00.000Z";
// how long Q718's review has run (its track row and its dialog both read it)
const Q718_RAN = 3;
const ago = (min) => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const dayAgo = (d) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString().slice(0, 10);
const totals = base.completed.releases[0].totals, decisions = { with: 0, against: 0, own: 0, none: 0 };

/** A whole state named `name`, from the sample's settings and what `o` gives. */
function board(name, o) {
  const lines = o.lines ?? [], tags = (o.tags ?? []).map(t => ({ tag: t.tag }));
  // the first open version is ready when anything has landed for it, so Your work has its Cut card
  let plan = autoPlan(lines, tags, []), cut = null;
  if (o.ready && plan[0]) { plan[0] = { ...plan[0], status: "ready" }; plan = autoPlan(lines, tags, plan); cut = cutRun(plan[0], lines, "/srv/" + name, [], "/home/sam", "0000000"); }
  const releases = releaseState(lines, tags, plan, "/srv/" + name);
  const people = o.people ?? [];
  const watch = { at: ago(1), people: Object.fromEntries(people.map(p => [p.who.split(" ")[0], { state: "active", lastSeen: ago(1), alive: true }])), runs: [], agents: [], builds: 0 };
  const hp = o.holderParts ?? {}, given = o.progress ?? { stages: {}, started: [], members: {} };
  // the done reports' times and the looks' are in the state's facts too, as the real board's progress has them (T559),
  // so the cards' status lines carry their ages
  const progress = { ...given, facts: { ...given.facts, ...hp.facts } };
  // In review's lines as the real board writes them (core/board/ideas.mjs): each card's status line, its age with it
  const inReview = (o.inReview ?? []).map(c => { const l = statusLine({ code: c.id }, { progress, next: o.next ?? [] }, Date.parse(NOW)); return l ? { ...c, line: l.text.replace(/\u00a0/g, " ") } : c; });
  return {
    pool: 4, recordedAt: NOW, at: NOW,
    project: { name, root: "/fixture-" + name },
    projects: [{ name, root: "/fixture-" + name, waiting: (o.queue?.look?.length ?? 0) + (o.queue?.decide?.length ?? 0), blocked: 0, working: people.length > 0 }],
    designer: base.designer, environments: base.environments,
    queue: { updated: ago(20), decide: o.queue?.decide ?? [], look: o.queue?.look ?? [], run: [...(o.queue?.run ?? []), ...(cut ? [cut] : [])] },
    answers: {},
    work: { updated: ago(6), people: [{ who: "PM", now: o.pm ?? "Nothing running", since: ago(35), next: [] }, ...people] },
    todo: o.todo ?? [], next: o.next ?? [], questions: o.questions ?? [],
    ...(o.studies ? { studies: o.studies, studiesDecided: o.studiesDecided ?? [], studiesArchived: [] } : {}),
    ids: { last: { T: o.lastT ?? 0, Q: o.lastQ ?? 0, F: lines.length }, queued: {}, done: Object.fromEntries(lines.map(l => [l.text, l.id])) },
    inbox: {}, watch,
    release: tags[0]?.tag ?? null, sync: base.sync, version: base.version, doorbell: base.doorbell,
    completed: {
      releases: (o.tags ?? []).map(t => ({ tag: t.tag, date: t.date, count: t.count, gapDays: t.gapDays ?? 5, totals, decisions })),
      lines, stats: { releases: tags.length, averageGapDays: 5, unreleased: lines.filter(l => !l.release).length, placed: lines.filter(l => l.release).length, total: lines.length },
      unreleasedTotals: totals, decisions: [], unreleasedDecisions: decisions,
    },
    releases, pmLog: o.pmLog ?? [],
    progress,
    holders: holdersFor({ ...hp, progress, watch }),
    stories: o.stories ?? {},
    categories: { list: base.categories.list, of: {}, open: [] },
    ideas: o.ideas ?? [], cardIdea: o.cardIdea ?? {}, itemIdea: o.itemIdea ?? {}, inReview, doneGroups: o.doneGroups ?? [],
    ideaParts: { marks: o.marks ?? {} },
  };
}
// (base: the sample board, read below, before anything here runs)
const line = (n, text, release) => ({ text, id: "F" + n, release: release ?? null, by: release ? "position" : "none" });
const write = (f, s) => fs.writeFileSync(here("./" + f), JSON.stringify(s, null, 1) + "\n");

// ---- ideas.json: the prototype's sample ----
// T539: the sample's review and concepts, as their Brainstorms carry them (BoardReview, BoardConcept), a saved concept's
// file (concepts.json: fixture-server.mjs serves each at /api/knowledge), and the look's concept change as its diff
const REVIEW = `**Verdict: build the fade, per tile.**

Three ways to make distance cost something were on the table:

1. **Light fades along a wire** (10% per tile). Adds one rule the player can see; pools become the way to carry light far.
2. **Wires cost more per tile.** A number, not a rule: the short route is still always right.
3. **Mixers need full-strength light.** Punishes without explaining.

The first is the only one that changes what the player does. The risk is tuning: at 10% a twelve-tile run arrives at 28%, which reads as broken unless the wire shows it.

- Show strength on the wire itself, not in a tooltip.
- Pools refill at full strength, or they are still pointless.
- Leave bridges out of it for now.`;
const concept = (title, what, why, open, changes) => `---\ntype: mechanic\n---\n# ${title}\n\n## What it is\n${what}\n\n## Why\n${why}\n\n## Still open\n${open}\n\n## Changes\n${changes}\n`;
const CONCEPT_FILES = {
  "light-fading": concept("Light fading", "Light loses 10% of its strength for each tile it travels along a wire. A pool takes light in at whatever strength arrives and gives it out at full strength.",
    "Nothing made distance cost anything, so a pool beside a far mixer was never worth building. Fading makes the long route a choice.", "- Whether bridges fade too (Q718).\n- How a wire shows its strength at a glance.", "- 2026-12-06: first written, from Q712."),
  mixers: concept("Mixers", "A mixer takes two inputs and gives their blend. When an input runs dry it stalls gently: it slows over two seconds and shows which input is dry.",
    "A mixer that stopped dead read as a bug. The player could not tell which input had failed.", "- Whether a stalled mixer keeps its colour.", "- 2026-12-07: stalls gently and names the dry input (Q715).\n- 2026-12-01: mixers take one input each side (Q650)."),
  pools: concept("Pools", "A pool stores light and gives it out at full strength. Its glow grows with how full it is, and is brighter on dark tiles.",
    "A pool has to be found at a glance from across the level.", "- None.", "- 2026-12-04: the glow scales with how full it is (Q705).\n- 2026-11-28: first written (Q640)."),
};
const LOOK_DIFF = `diff --git a/knowledge/light-fading.md b/knowledge/light-fading.md
index 3f1c2aa..9be01d4 100644
--- a/knowledge/light-fading.md
+++ b/knowledge/light-fading.md
@@ -4,7 +4,7 @@ type: mechanic
 # Light fading
 
 ## What it is
-Light loses 10% of its strength for each tile it travels along a wire. A pool takes light in at whatever strength arrives and gives it out at full strength.
+Light loses 10% of its strength for each tile it travels along a wire, down to a floor of 20%: it never goes out. A pool takes light in at whatever strength arrives and gives it out at full strength.
 
 ## Why
 Nothing made distance cost anything, so a pool beside a far mixer was never worth building. Fading makes the long route a choice.
@@ -12,3 +12,4 @@ Nothing made distance cost anything, so a pool beside a far mixer was never worth
 ## Still open
 - Whether bridges fade too (Q718).
 - How a wire shows its strength at a glance.
+- Whether the 20% floor should be lower on the hard levels.
`;
const saved = (id, slug, min) => ({ id, at: ago(min), slug, draft: { at: ago(min - 1), text: CONCEPT_FILES[slug] }, save: { slug, at: ago(min - 2), saved: { at: ago(min - 2), rel: `knowledge/${slug}.md` } } });
const open = (kind, id) => ({ kind, id });
const idea = (o) => ({ from: "brainstorm", state: "active", cards: [], messages: 0, track: {}, events: [], ...o });
/** The Brainstorm and the mark behind a Parked or Done idea (T549): archived when Done, marked when parked or dropped. */
const behind = (i) => ({
  question: { id: i.id, at: i.at, brainstorm: true, text: i.title, answer: { at: i.at, text: "Two options, and the trade between them." },
    ...(i.cards.length ? { tasks: i.cards } : {}), ...(i.state === "done" && !i.dropped ? { archived: i.at } : {}) },
  mark: i.state === "parked" ? { parked: { at: i.at, reason: i.reason } } : i.dropped ? { dropped: { at: i.at, reason: i.reason } } : null,
});
const marksOf = (ideas) => Object.fromEntries(ideas.map(i => [i.id, behind(i).mark]).filter(([, m]) => m));
const proto = {
  ideas: [
    idea({ id: "Q712", title: "Pools feel pointless on short routes", badge: "Look needs you", you: true, at: ago(5), cards: ["T520"], messages: 7,
      track: {
        Talk: [{ text: "This chat", line: "7 messages" }],
        Review: [{ text: "Fable review", line: "done · $0.84", open: open("review", "Q712-R1") }],
        Concept: [{ text: "light-fading.md", line: "saved", open: open("concept", "Q712-C1") }],
        Cards: [{ text: "T520 · Light fades 10% per tile", open: open("card", "T520") }],
        Build: [{ text: "T520", line: "built by eng2 · 22 min", open: open("card", "T520") }],
        "In review": [{ text: "T520 · your look", line: "waiting on you", open: open("look", "L-T520"), you: true }],
      },
      events: [
        { at: ago(1380), text: "Fable review · $0.84", open: open("review", "Q712-R1") },
        { at: ago(1370), text: "Concept saved: light-fading.md", open: open("concept", "Q712-C1") },
        { at: ago(1360), text: "T520 queued · @light-fading", open: open("card", "T520") },
        { at: ago(1350), text: "Went with the rec on T520: fade per tile, not per wire. Reply to change it." },
        { at: ago(5), text: "T520 is ready for a look", open: open("look", "L-T520"), you: true },
      ] }),
    idea({ id: "Q715", title: "Mixer stalls feel unfair", badge: "Building", at: ago(4), cards: ["T522", "T523"], messages: 5,
      track: {
        Talk: [{ text: "This chat", line: "5 messages" }],
        Concept: [{ text: "mixers.md", line: "updated", open: open("concept", "Q715-C1") }],
        Cards: [{ text: "T522 · Show the dry input", open: open("card", "T522") }, { text: "T523 · Gentle stall", line: "queued", open: open("card", "T523") }],
        Build: [{ text: "T522", line: "eng1 · writing tests · 4 min ago", open: open("card", "T522") }],
      },
      events: [
        { at: ago(300), text: "Concept saved: mixers.md (updated)", open: open("concept", "Q715-C1") },
        { at: ago(290), text: "T522, T523 queued · @mixers", open: open("card", "T522") },
        { at: ago(60), text: "eng1 took T522", open: open("card", "T522") },
      ] }),
    idea({ id: "Q705", title: "Pool glow reads at a glance", badge: "Shipped v0.36.0 · playing it", at: ago(120), cards: ["T510"], messages: 5, release: "v0.36.0",
      track: {
        Talk: [{ text: "This chat", line: "5 messages" }],
        Concept: [{ text: "pools.md", line: "updated", open: open("concept", "Q705-C1") }],
        Cards: [{ text: "T510 · Pool glow", open: open("card", "T510") }],
        Build: [{ text: "T519 · fainter on dark tiles", line: "quick fix · in review", open: open("card", "T519") }],
        Done: [{ text: "v0.36.0", line: "shipped Dec 4", open: open("release", "v0.36.0") }],
      },
      events: [
        { at: ago(4400), text: "T510 shipped in v0.36.0", open: open("card", "T510") },
        { at: ago(120), text: "Quick fix T519 attached to this idea", open: open("card", "T519") },
      ] }),
    idea({ id: "Q718", title: "Bridges and fading", badge: "Fable review running", at: ago(Q718_RAN), messages: 3,
      // T560: the row's age from the review's own start (the board words it again as it draws, as the dialog does)
      track: { Talk: [{ text: "This chat", line: "3 messages" }], Review: [{ text: "Fable review", line: `running · ${Q718_RAN} min`, open: open("review", "Q718-R1") }] },
      events: [{ at: ago(Q718_RAN), text: "Fable review running · cap $2.00", open: open("review", "Q718-R1") }] }),
    idea({ id: "Q701", title: "Co-op mode", state: "parked", reason: "waits for netcode", doc: "knowledge/co-op.md", at: ago(8 * 1440), messages: 6 }),
    idea({ id: "Q690", title: "Weather affecting light", state: "parked", reason: "after the light rework", doc: "knowledge/weather.md", at: ago(15 * 1440), messages: 4 }),
    idea({ id: "Q650", title: "Mixers take one input", state: "done", release: "v0.36.0", cards: ["T506"], doc: "knowledge/mixers.md", at: ago(3 * 1440), messages: 8 }),
    idea({ id: "Q662", title: "Day/night cycle", state: "done", dropped: true, reason: "too slow to read", at: ago(6 * 1440), messages: 5 }),
    idea({ id: "Q640", title: "Pools store light", state: "done", release: "v0.35.0", cards: ["T501"], doc: "knowledge/pools.md", at: ago(9 * 1440), messages: 7 }),
  ],
  cardIdea: { T520: "Q712", T522: "Q715", T523: "Q715", T510: "Q705", T506: "Q650", T501: "Q640" },
  // the look is T520's (Q712's card); the decide names Q715 itself
  itemIdea: { "L-T520": "Q712", "D-Q715colour": "Q715" },
  questions: [
    { id: "Q712", at: ago(1400), brainstorm: true, tasks: ["T520"], text: "Pools feel pointless. On short routes I just wire the mixer straight to the source.",
      answer: { at: ago(1399), text: "Nothing makes distance cost anything. Fading light over long wires is the only option that adds a rule rather than a number." },
      reviews: [{ id: "Q712-R1", at: ago(1384), cap: 4, answer: { at: ago(1380), text: REVIEW, model: "claude-fable-5-2", cost: 0.84, ms: 214000 } }],
      // saved, as its event says (T573): a saved concept is its event, so the chat offers no Save above it
      concepts: [saved("Q712-C1", "light-fading", 1372)] },
    { id: "Q715", at: ago(320), brainstorm: true, tasks: ["T522", "T523"], text: "When a mixer stalls I can't tell why.",
      answer: { at: ago(319), text: "Two parts: show which input ran dry, and stall gently instead of stopping dead." }, concepts: [saved("Q715-C1", "mixers", 302)] },
    { id: "Q705", at: ago(7200), brainstorm: true, tasks: ["T510"], text: "Pools are hard to spot from far away.",
      answer: { at: ago(7199), text: "A soft glow scaled by how full the pool is." },
      thread: [{ id: "Q717", at: ago(125), text: "Glow is too faint on dark tiles." }], concepts: [saved("Q705-C1", "pools", 7100)] },
    { id: "Q718", at: ago(6), brainstorm: true, text: "Should bridges fade too, now that wires do?",
      answer: { at: ago(5), text: "It doubles the tuning. Worth a review before deciding." }, reviews: [{ id: "Q718-R1", at: ago(Q718_RAN), cap: 2, running: true }] },
  ],
  next: [
    { id: "T518", at: ago(200), text: "Bridge tile snaps wrong on rotate", category: "fix" },
    { id: "T523", at: ago(290), text: "Gentle stall", category: "feature", hold: { reason: "waits for T522", at: ago(290), after: ["T522"] } },
  ],
  progress: {
    stages: { T518: { stage: "queued" }, T523: { stage: "queued" }, T522: { stage: "building", who: "eng1" }, T516: { stage: "building", who: "eng3" },
      T520: { stage: "you", who: "eng2" }, T514: { stage: "review", who: "eng4" }, T519: { stage: "review", who: "eng2" }, T517: { stage: "checks", who: "eng4" } },
    started: [
      { id: "T522", text: "Show the dry input", at: ago(60) }, { id: "T516", text: "Faster level load", at: ago(45) },
      { id: "T520", text: "Light fades 10% per tile", at: ago(400) }, { id: "T514", text: "Save slot naming", at: ago(380) },
      { id: "T519", text: "Pool glow brightness", at: ago(110) }, { id: "T517", text: "Wire hover hint", at: ago(500) },
    ],
    members: { eng1: ["T522"], eng3: ["T516"], eng2: ["T520", "T519"], eng4: ["T514", "T517"] },
    facts: { T522: { last: { text: "writing tests", at: ago(4) } }, T516: { last: { text: "profiling", at: ago(1) } } },
  },
  inReview: [
    { id: "T520", text: "Light fades 10% per tile", line: "Look · waiting on you", who: "eng2", you: true },
    { id: "T514", text: "Save slot naming", line: "Reviewer reading · round 1", who: "eng4" },
    { id: "T519", text: "Pool glow brightness", line: "Tests on the PC · 212 of 640", who: "eng2" },
    { id: "T517", text: "Wire hover hint", line: "Merging · rebased on main", who: "eng4" },
  ],
  doneGroups: [
    { version: "v0.37.0", status: "planned", count: 2, cards: [{ id: "T515", text: "Mixer input colours", at: ago(1440) }, { id: "T513", text: "Faster undo", at: ago(2880) }] },
    { version: "v0.36.0", status: "shipped", at: dayAgo(3), count: 6, notes: "knowledge/releases/v0.36.0.md",
      cards: [{ id: "T512", text: "Mixers take one input" }, { id: "T511", text: "Mixer input slots snap" }, { id: "T510", text: "Pool glow" }, { id: "T509", text: "Wire colours by strength" },
        { id: "T508", text: "Source tiles pulse" }, { id: "T507", text: "Level select remembers the last level" }].map(c => ({ ...c, at: ago(4 * 1440) })) },
  ],
  queue: {
    look: [{ id: "L-T520", title: "T520 · Light fades 10% per tile", what: "Light loses 10% for each tile it travels along a wire; pools refill at full strength. Play the short route and the long one.", branch: "t520-light-fades",
      concepts: [{ file: "knowledge/light-fading.md", card: "T520", status: "updated", words: "", diff: LOOK_DIFF }, { file: "knowledge/pools.md", card: "T520", status: "unchanged", words: "pools refill at full strength, as written" }] }],
    decide: [{ id: "D-Q715colour", title: "Should a stalled mixer keep its colour?", q: "When a mixer stalls, should it keep showing its last colour, or go grey?", rec: "Keep its colour", options: ["Keep its colour", "Go grey"] }],
    run: [{ id: "R-T519cap", title: "T519 tests hit their spending limit", what: "T519's tests on the PC stopped at their spending limit. Rerun with a higher limit?", commands: [] }],
  },
  people: [
    { who: "eng1", now: "T522: Show the dry input", since: ago(60), next: [], tree: "~/ideas-team/eng1" },
    { who: "eng2", now: "T519: Pool glow brightness, in review", since: ago(110), next: [], tree: "~/ideas-team/eng2" },
    { who: "eng3", now: "T516: Faster level load", since: ago(45), next: [], tree: "~/ideas-team/eng3" },
    { who: "eng4", now: "T517: Wire hover hint, merging", since: ago(500), next: [], tree: "~/ideas-team/eng4" },
  ],
  pm: "Reviewing T514; T517 is merging",
  // T570: T514 and T519 reported done 8 and 14 minutes ago, T520's look was asked 20 minutes ago, T517 is in the landing
  // round (its suite 4 minutes in, about 9)
  holderParts: {
    facts: { T514: { doneAt: ago(8) }, T519: { doneAt: ago(14) }, T520: { item: { kind: "look", at: ago(20) } }, T517: { doneAt: ago(30), at: ago(12) } },
    landing: { state: "running", cards: ["T517"], at: ago(4), about: 9 * 60 },
  },
  stories: {
    T514: [
      { at: ago(8), text: "Reported done: save slots take a name, kept with the save", by: "member" },
      { at: ago(22), text: "T514 step 2: the rename dialog", by: "member" },
      { at: ago(61), text: "T514 step 1: names stored with the save", by: "member" },
      { at: ago(95), text: "PM sent it back to eng4: an empty name must keep the old one", by: "pm" },
      { at: ago(110), text: "Review: send back (T514-review.md)", by: "pm" },
      { at: ago(150), text: "Reported done: save slots take a name", by: "member" },
      { at: ago(380), text: "eng4 started", by: "member" },
      { at: ago(381), text: "Taken", by: "harness" },
    ],
    T519: [
      { at: ago(14), text: "Reported done: the glow scales with how full the pool is", by: "member" },
      { at: ago(40), text: "T519 step 1: glow brightness from the pool's level", by: "member" },
      { at: ago(110), text: "eng2 started", by: "member" },
    ],
    T517: [
      { at: ago(4), text: "Tests started on the PC", by: "harness" },
      { at: ago(9), text: "Checks passed", by: "harness" },
      { at: ago(12), text: "Review: PASS, no defects (T517-review.md)", by: "pm" },
      { at: ago(30), text: "PR #41 opened", by: "harness" },
      { at: ago(31), text: "Reported done: a hint on hover names the wire's strength", by: "member" },
      { at: ago(500), text: "eng4 started", by: "member" },
    ],
  },
  pmLog: [{ at: ago(5), text: "Asked the designer L-T520: T520 · Light fades 10% per tile", kind: "waiting" }, { at: ago(60), text: "Started T522: Show the dry input", kind: "started" }],
  lines: [
    line(12, "Mixer input colours (T515)"), line(11, "Faster undo (T513)"),
    line(10, "v0.36.0 released: mixers and pool glow", "v0.36.0"), line(9, "Mixers take one input (T512)", "v0.36.0"), line(8, "Mixer input slots snap (T511)", "v0.36.0"), { ...line(7, "Pool glow (T510)", "v0.36.0"), stats: { ...base.completed.lines.find(l => l.stats).stats, id: "T510", members: ["eng2"], from: ago(5 * 1440), to: ago(4 * 1440 + 1300), at: ago(4 * 1440 + 1300) } },
    line(6, "Wire colours by strength (T509)", "v0.36.0"), line(5, "Source tiles pulse (T508)", "v0.36.0"), line(4, "Level select remembers the last level (T507)", "v0.36.0"),
    // Q650's card (T549): shipped in v0.36.0, off the Done column the prototype draws
    line(13, "Mixers take one input: the first pass (T506)", "v0.36.0"),
    line(3, "v0.35.0 released: pools", "v0.35.0"), line(2, "Pools store light (T501)", "v0.35.0"), line(1, "Pools drain when a wire is cut (T502)", "v0.35.0"),
  ],
  tags: [{ tag: "v0.36.0", date: dayAgo(3), count: 7 }, { tag: "v0.35.0", date: dayAgo(9), count: 2 }],
  ready: true, lastT: 523, lastQ: 718,
};
const quiet = proto.ideas.filter(i => i.state !== "active");
proto.questions.push(...quiet.map(i => behind(i).question));
proto.marks = marksOf(quiet);
write("ideas.json", board("ideas", proto));
write("concepts.json", CONCEPT_FILES);

// ---- ideas-empty.json ----
write("ideas-empty.json", board("ideas-empty", {}));

// ---- ideas-many.json ----
const A = ["Pools", "Wires", "Mixers", "Bridges", "Sources", "Prisms", "Mirrors", "Filters", "Gates", "Lenses"];
const B = ["feel pointless on short routes", "are hard to read at a glance", "stall without saying why", "need a cost for distance", "should fade over long runs",
  "look the same when full or empty", "fight each other on tight maps", "take too long to place", "hide what feeds them", "want a clearer colour"];
const title = (n) => `${A[n % 10]} ${B[Math.floor(n / 10) % 10]}${n >= 100 ? `, take ${Math.floor(n / 100) + 1}` : ""}`;
const LONG = "Light that has travelled a long way along a wire must arrive dimmer, so that a pool built beside a far mixer finally pays for itself in play"; // 140 characters
const SOLID = "Supercalifragilisticexpialidocious_mixer_input_colour_overflow_case"; // no spaces
if (LONG.length !== 140) throw new Error(`the long title is ${LONG.length} characters, not 140`);
const BADGES = [["Look needs you", true], ["Decide needs you", true], ["Fable review running"], ["Building"], ["In review"], ["Queued"], ["Talking"], ["Shipped v0.36.0 · fix open"]];
let t = 1000;
const cardText = (n) => (n === 1 ? LONG : n === 2 ? SOLID : `${title(n)}: step ${n % 4 + 1}`);
const cards = (n, col) => Array.from({ length: 25 }, (_, k) => ({ id: "T" + ++t, text: cardText(k + (col === 0 ? 0 : 5)), n: k }));
const queued = cards(25, 0), build = cards(25, 1), review = cards(25, 2), planned = cards(25, 3), shipped = cards(25, 4);
const active = Array.from({ length: 40 }, (_, n) => {
  const [badge, you] = BADGES[n % BADGES.length];
  const own = [queued[n], build[n], review[n]].filter(Boolean).filter((_, k) => (n + k) % 2 === 0).map(c => c.id);
  return idea({ id: "Q" + (900 - n), title: n === 0 ? LONG : n === 1 ? SOLID : title(n), badge, ...(you ? { you: true } : {}), at: ago(5 + n * 37), cards: own, messages: 2 + n % 9,
    track: { Talk: [{ text: "This chat", line: `${2 + n % 9} messages` }], ...(own.length ? { Cards: own.map(c => ({ text: c, open: open("card", c) })) } : {}) },
    events: own.map((c, k) => ({ at: ago(4 + n * 37 - k), text: `${c} queued`, open: open("card", c) })) });
});
const parked = Array.from({ length: 30 }, (_, n) => idea({ id: "Q" + (800 - n), title: n === 0 ? SOLID : n === 1 ? LONG : title(n + 40), state: "parked",
  reason: ["waits for netcode", "after the light rework", "not this year", "needs a level to test it on"][n % 4], ...(n % 3 === 0 ? { doc: `knowledge/note-${n}.md` } : {}), at: ago((3 + n) * 1440), messages: 1 + n % 6 }));
// a Done idea that shipped has the card that shipped it (T549): on a done line of its release, drawn in no column
const done = Array.from({ length: 200 }, (_, n) => idea({ id: "Q" + (700 - n), title: n === 0 ? LONG : title(n + 70), state: "done",
  ...(n % 5 === 4 ? { dropped: true, reason: ["too slow to read", "too fiddly", "the fix made it moot"][n % 3] } : { release: `v0.${36 - Math.floor(n / 12)}.0`, doc: `knowledge/concept-${n}.md`, cards: ["T" + ++t] }),
  at: ago((2 + n) * 1440), messages: 3 + n % 11 }));
const who = (k) => "eng" + (k % 4 + 1);
write("ideas-many.json", board("ideas-many", {
  ideas: [...active, ...parked, ...done],
  cardIdea: Object.fromEntries([...active, ...done].flatMap(i => i.cards.map(c => [c, i.id]))),
  // each look is its card's; the one decide names no card and no idea
  itemIdea: Object.fromEntries(review.filter((_, k) => k % 5 === 0).flatMap(c => { const of = active.find(i => i.cards.includes(c.id)); return of ? [["L-" + c.id, of.id]] : []; })),
  questions: [...active.map(i => ({ id: i.id, at: ago(2000), brainstorm: true, text: i.title, answer: { at: ago(1999), text: "Two options, and the trade between them." }, ...(i.cards.length ? { tasks: i.cards } : {}) })),
    ...[...parked, ...done].map(i => behind(i).question)],
  marks: marksOf([...parked, ...done]),
  next: queued.map((c, k) => ({ id: c.id, at: ago(600 - k), text: c.text, ...(k % 6 === 5 ? { hold: { reason: `waits for ${queued[k - 1].id}`, at: ago(600 - k), after: [queued[k - 1].id] } } : {}) })),
  progress: {
    stages: Object.fromEntries([...queued.map(c => [c.id, { stage: "queued" }]), ...build.map((c, k) => [c.id, { stage: "building", who: who(k) }]), ...review.map((c, k) => [c.id, { stage: k % 5 === 0 ? "you" : "review", who: who(k) }])]),
    started: [...build, ...review].map((c, k) => ({ id: c.id, text: c.text, at: ago(900 - k) })),
    members: Object.fromEntries([0, 1, 2, 3].map(m => ["eng" + (m + 1), [...build, ...review].filter((_, k) => k % 4 === m).map(c => c.id)])),
    facts: Object.fromEntries(review.map((c, k) => [c.id, k % 5 === 0 ? { item: { kind: "look", at: ago(10 + k) } } : { doneAt: ago(5 + k * 3) }])),
  },
  inReview: review.map((c, k) => ({ id: c.id, text: c.text, who: who(k), line: ["Look · waiting on you", "Reviewer reading · round 1", "Tests on the PC · 212 of 640", "Merging · rebased on main", "Reviewer reading · round 3"][k % 5], ...(k % 5 === 0 ? { you: true } : {}) })),
  doneGroups: [
    { version: "v0.37.0", status: "planned", count: 25, cards: planned.map((c, k) => ({ id: c.id, text: c.text, at: ago(1440 + k * 60) })) },
    { version: "v0.36.0", status: "shipped", at: dayAgo(3), count: 25, notes: "knowledge/releases/v0.36.0.md", cards: shipped.map((c, k) => ({ id: c.id, text: c.text, at: ago(4 * 1440 + k * 60) })) },
  ],
  queue: {
    look: review.filter((_, k) => k % 5 === 0).map(c => ({ id: "L-" + c.id, title: `${c.id} · ${c.text}`, what: "Play it and say.", branch: c.id.toLowerCase() })),
    decide: [{ id: "D-many", title: LONG, q: "Which way?", rec: "The first", options: ["The first", "The second"] }],
  },
  people: [0, 1, 2, 3].map(m => ({ who: "eng" + (m + 1), now: `${build[m].id}: ${build[m].text}`, since: ago(30 + m), next: [], tree: `~/ideas-team/eng${m + 1}` })),
  pm: "Reviewing five cards",
  lines: [...planned.map((c, k) => line(300 - k, `${c.text} (${c.id})`)), line(260, "v0.36.0 released: the light rework", "v0.36.0"), ...shipped.map((c, k) => line(259 - k, `${c.text} (${c.id})`, "v0.36.0")),
    ...done.filter(i => i.cards.length).map((i, k) => line(200 - k, `${i.title} (${i.cards[0]})`, i.release))],
  tags: [{ tag: "v0.36.0", date: dayAgo(3), count: 25 }],
  ready: true, lastT: t, lastQ: 900,
}));

// ---- ideas-chat.json: the chat pane's states (T538), one idea each, named for what it shows ----
{
  const say = (id, min, text, answer, more = {}) => ({ id, at: ago(min), brainstorm: true, text, ...(answer ? { answer: { at: ago(min - 1), text: answer } } : {}), ...more });
  const mk = (q, o = {}) => idea({ id: q.id, title: q.text.split("\n")[0].slice(0, 140), badge: "Talking", at: q.at, messages: 2 + 2 * (q.thread?.length ?? 0), track: { Talk: [{ text: "This chat", line: "messages" }] }, ...o });
  const review = (id, n, startMin, a) => ({ id: `${id}-R${n}`, at: ago(startMin), cap: 4, ...(a ? { answer: { at: ago(startMin - 6), model: "fable", ms: 360000, ...a } } : { running: true }) });
  const reviewEvents = (rs) => rs.flatMap(r => [{ at: r.at, text: "Fable review started", open: open("review", r.id) },
    ...(r.answer ? [{ at: r.answer.at, text: `Fable review back · $${r.answer.cost.toFixed(2)}`, open: open("review", r.id) }] : [])]);
  const DRAFT = "# Wire hum\n\nA wire hums while it carries light; the pitch rises with its strength.\n\n## Rules\n\n- Silent under 10%.\n- One voice a wire, mixed by distance from the camera.\n\n## Open\n\nWhether pools hum too.";
  const concept = (id, min, o = {}) => ({ id: `${id}-C1`, at: ago(min), draft: { at: ago(min - 1), text: DRAFT }, slug: "wire-hum", ...o });
  const TABLE = "Two ways to cost distance:\n\n| Way | Adds | Tuning |\n|---|---|---|\n| Fade per tile | a rule | one number |\n| Fade per wire | a number | one a wire |\n\nThe first is one line in the step:\n\n```js\nfor (const tile of wire.tiles) light *= 1 - FADE; // 10% a tile\nif (light < 0.1) light = 0;\n```\n\nGo with fade per tile.";
  // 300 messages and events: 120 turns (240 messages) and 60 events
  const longQ = say("Q929", 9000, "Everything about light, from the top", "Start with what light is for: it is the thing the player routes.", {
    thread: Array.from({ length: 119 }, (_, k) => ({ id: "Q" + (1000 + k), at: ago(8990 - k * 70), followUp: "Q929", brainstorm: true,
      text: ["And over a long wire?", "What about a pool beside the mixer?", "Does a bridge count as a tile?", "Say that again, shorter."][k % 4] + ` (${k + 2})`,
      answer: { at: ago(8989 - k * 70), text: ["It fades: 10% a tile, so a far mixer wants a pool.", "The pool refills at full strength, which is the point of it.", "Yes: a bridge is one tile, whatever it crosses.", "Distance costs light; pools buy it back."][k % 4] } })) });
  const longEvents = Array.from({ length: 60 }, (_, k) => ({ at: ago(8955 - k * 140), text: `T${600 + k} queued`, open: open("card", "T" + (600 + k)) }));
  const back = review("Q925", 1, 60, { text: "The fade rule holds. One risk: bridges double the tuning.", cost: 0.84 });
  const capped = [review("Q924", 1, 300, { text: "Fine as it stands.", cost: 3.9 }), review("Q924", 2, 200, { text: "Half read: the mixer rule is unclear on ties, and", cost: 4.12, stopped: "cap" })];
  const saved = concept("Q921", 50, { save: { slug: "wire-hum", at: ago(45), saved: { at: ago(44), rel: "knowledge/wire-hum.md" } } });
  const rows = [
    [say("Q930", 2, "Wires should hum when they carry light"), {}],
    [longQ, { messages: 240, events: longEvents }],
    [say("Q928", 30, "Pools" + "feelpointlessonshortroutes".repeat(77).slice(0, 1995), TABLE), {}],
    [say("Q927", 40, "The glow is too faint here, see the picture.", "On dark tiles the glow drops under the tile's own brightness. Scale it by the tile.", { images: ["attachments/chat-sample.jpg"] }), {}],
    [say("Q926", 10, "Should bridges fade too, now that wires do?", "It doubles the tuning. Worth a review before deciding.", { reviews: [review("Q926", 1, 3)] }), { badge: "Fable review running", events: reviewEvents([review("Q926", 1, 3)]) }],
    [say("Q925", 70, "Is the fade rule sound?", "I think so. A review would say for sure.", { reviews: [back], jobs: { spent: 0.84, limit: 10, left: 9.16 },
      thread: [{ id: "Q1200", at: ago(40), followUp: "Q925", brainstorm: true, text: "Bridges, then?", answer: { at: ago(39), text: "Count a bridge as one tile and the tuning stays one number." } }] }), { events: reviewEvents([back]) }],
    [say("Q924", 310, "Two reviews in, is the mixer rule ready?", "The first read says yes.", { reviews: capped, jobs: { spent: 9.52, limit: 10, left: 0.48 } }), { events: reviewEvents(capped) }],
    [say("Q923", 60, "Write the hum down", "Here is the shape of it: wires hum, pitch by strength.", { concepts: [concept("Q923", 20)] }), {}],
    [say("Q922", 61, "Write the hum down, and save it", "Wires hum, pitch by strength.", { concepts: [concept("Q922", 20, { save: { slug: "wire-hum", at: ago(1) } })] }), {}],
    [say("Q921", 62, "The hum, saved", "Wires hum, pitch by strength.", { concepts: [saved] }), { doc: "knowledge/wire-hum.md", events: [{ at: saved.save.saved.at, text: "Concept saved: wire-hum.md", open: open("concept", saved.id) }] }],
    [say("Q920", 63, "The hum, not saved", "Wires hum, pitch by strength.", { concepts: [concept("Q920", 20, { save: { slug: "wire-hum", at: ago(10), error: "knowledge/wire-hum.md changed on main since this draft. Open it and save again." } })] }), {}],
    [say("Q919", 64, "The hum, being written", "Wires hum, pitch by strength.", { concepts: [{ id: "Q919-C1", at: ago(1), writing: true }] }), {}],
    [say("Q910", 8 * 1440, "Co-op mode", "Two players on one grid needs netcode first: shared wires, one clock.",
      { thread: [{ id: "Q911", at: ago(8 * 1440 - 20), followUp: "Q910", brainstorm: true, text: "Park it until then.", answer: { at: ago(8 * 1440 - 21), text: "Parked. The summary is in co-op.md." } }] }),
      // its Park as the live board has it (core/board/ideas.mjs): the event, after the turn that asked for it (T558)
      { state: "parked", reason: "waits for netcode", doc: "knowledge/co-op.md", shelved: [{ id: "T530", text: "Second cursor" }], events: [{ at: ago(8 * 1440 - 22), text: "Parked: waits for netcode" }] }],
    [say("Q909", 9 * 1440, "Pools store light", "A pool fills while light passes and gives it back when the wire runs dry."), { state: "done", release: "v0.35.0", doc: "knowledge/pools.md",
      events: [{ at: ago(9 * 1440 - 60), text: "T501 queued", open: open("card", "T501") }, { at: ago(9 * 1440 - 600), text: "T501 shipped in v0.35.0", open: open("card", "T501") }] }],
    [say("Q908", 6 * 1440, "Day/night cycle", "It would halve what the player can read at night."), { state: "done", dropped: true, reason: "too slow to read", events: [{ at: ago(6 * 1440 - 30), text: "Dropped: too slow to read" }] }],
  ];
  // only an Active idea has a badge
  const quiet = ({ badge, ...i }) => (i.state === "active" ? { ...i, badge } : i);
  // T541 (D-T541homes2): an open study in its second round, one gone ahead, and a note saved for later, for the study's
  // bar and a Parked idea's Drop. Q925 gets a response of the designer's marked as its conclusion (Use as conclusion)
  const studyOpen = { name: "wire-colours", title: "Wire colours: three palettes", at: ago(3 * 1440), path: "/p/wire-colours/index.html", url: "/api/study?name=ideas-chat--wire-colours", note: "B reads best at night", round: 2 };
  const studyGone = { name: "pool-shapes", title: "Pool shapes, round or square", at: ago(12 * 1440), path: "/p/pool-shapes/index.html", url: "/api/study?name=ideas-chat--pool-shapes", decided: { how: "go", at: ago(11 * 1440), words: "round pools" } };
  const note = { id: "T640", at: ago(5 * 1440), text: "Mirror tiles that bounce light back" };
  const extra = [
    idea({ id: "study:wire-colours", title: studyOpen.title, from: "study", state: "parked", reason: studyOpen.note, at: studyOpen.at, doc: studyOpen.url }),
    idea({ id: "study:pool-shapes", title: studyGone.title, from: "study", state: "done", reason: "round pools", at: studyGone.decided.at, doc: studyGone.url }),
    idea({ id: note.id, title: note.text, from: "todo", state: "parked", reason: "saved for later", at: note.at }),
  ];
  const q925 = rows.find(([q]) => q.id === "Q925")[0];
  q925.conclusion = { text: q925.thread[0].text, at: ago(38), from: q925.thread[0].id };
  write("ideas-chat.json", board("ideas-chat", {
    ideas: [...rows.map(([q, o]) => quiet(mk(q, o))), ...extra],
    studies: [studyOpen], studiesDecided: [studyGone], todo: [note],
    questions: rows.map(([q]) => q), lastT: 660, lastQ: 1200,
    lines: [line(2, "Pools store light (T501)", "v0.35.0"), line(1, "v0.35.0 released: pools", "v0.35.0")], tags: [{ tag: "v0.35.0", date: dayAgo(9), count: 1 }],
  }));
}

// ---- ideas-track.json (T539): the track's states the sample has none of ----
// a brand-new idea; a Parked one with items; a Done one; 14 cards under Cards and Build; a 140-character card title
const many = Array.from({ length: 14 }, (_, k) => ({ id: "T" + (601 + k), text: `${title(k)}: step ${k % 4 + 1}` }));
write("ideas-track.json", board("ideas-track", {
  ideas: [
    idea({ id: "Q801", title: "Prisms split light by colour", badge: "Talking", at: ago(2), messages: 1 }),
    idea({ id: "Q804", title: "Wires need a cost for distance", badge: "Building", at: ago(9), cards: many.map(c => c.id), messages: 12,
      track: {
        Talk: [{ text: "This chat", line: "12 messages" }],
        Concept: [{ text: "mixers.md", line: "saved", open: open("concept", "knowledge/mixers.md") }],
        Cards: many.map((c, k) => ({ text: `${c.id} · ${c.text}`, ...(k >= 7 ? { line: "queued" } : {}), open: open("card", c.id) })),
        Build: many.slice(0, 7).map((c, k) => ({ text: c.id, line: `${who(k)} · ${["writing tests", "reading the brief", "fixing the review", "capturing"][k % 4]} · ${3 + k * 4} min ago`, open: open("card", c.id) })),
      } }),
    idea({ id: "Q805", title: LONG, badge: "Queued", at: ago(30), cards: ["T620", "T621"], messages: 4,
      track: {
        Talk: [{ text: "This chat", line: "4 messages" }],
        Cards: [{ text: `T620 · ${LONG}`, line: "queued", open: open("card", "T620") }, { text: `T621 · ${SOLID}`, line: "queued · waits for T620", open: open("card", "T621") }],
      } }),
    idea({ id: "Q802", title: "Co-op mode", state: "parked", reason: "waits for netcode", doc: "knowledge/co-op.md", at: ago(8 * 1440), cards: ["T630"], messages: 6,
      track: {
        Talk: [{ text: "This chat", line: "6 messages" }],
        Review: [{ text: "Fable review", line: "done · $1.20", open: open("review", "Q802-R1") }],
        // T560: each row opens its concept by id, as core/board/ideas.mjs builds them: a draft opens its draft, a saved
        // one its file (netcode.md's isn't there: the concept-missing frame)
        Concept: [{ text: "pools.md", line: "saved", open: open("concept", "knowledge/pools.md") }, { text: "netcode.md", line: "saved", open: open("concept", "Q802-C1") }, { text: "co-op.md", line: "draft", open: open("concept", "Q802-C2") }],
        Cards: [{ text: "T630 · Two cursors on one board", line: "shelved", open: open("card", "T630") }],
      } }),
    idea({ id: "Q803", title: "Mixers take one input", state: "done", release: "v0.36.0", doc: "knowledge/mixers.md", at: ago(3 * 1440), cards: ["T512"], messages: 8,
      track: {
        Talk: [{ text: "This chat", line: "8 messages" }],
        Concept: [{ text: "mixers.md", line: "saved", open: open("concept", "knowledge/mixers.md") }],
        Cards: [{ text: "T512 · Mixers take one input", open: open("card", "T512") }],
        Build: [{ text: "T512", line: "built by eng1 · 40 min", open: open("card", "T512") }],
        Done: [{ text: "v0.36.0", line: "shipped Dec 4", open: open("release", "v0.36.0") }],
      } }),
  ],
  cardIdea: { ...Object.fromEntries(many.map(c => [c.id, "Q804"])), T620: "Q805", T621: "Q805", T630: "Q802", T512: "Q803" },
  questions: [
    { id: "Q801", at: ago(2), brainstorm: true, text: "What if a prism split white light into its colours?" },
    { id: "Q802", at: ago(8 * 1440), brainstorm: true, text: "Two players on one board.", answer: { at: ago(8 * 1440 - 1), text: "It needs netcode first." },
      reviews: [{ id: "Q802-R1", at: ago(8 * 1440 - 5), cap: 2, answer: { at: ago(8 * 1440 - 9), text: "Stopped before it finished: the netcode question comes first.", cost: 1.2, ms: 400000, stopped: "time" } }],
      concepts: [{ id: "Q802-C1", at: ago(8 * 1440 - 12), slug: "netcode", draft: { at: ago(8 * 1440 - 13), text: "# Netcode\n\nTwo boards kept in step." }, save: { slug: "netcode", at: ago(8 * 1440 - 14), saved: { at: ago(8 * 1440 - 14), rel: "knowledge/netcode.md" } } },
        { id: "Q802-C2", at: ago(8 * 1440 - 20), slug: "co-op", draft: { at: ago(8 * 1440 - 21), text: "# Co-op mode\n\nTwo players share one board, each with a cursor of their own.\n\n## Why\n\nWaits for netcode." } }] },
    { id: "Q804", at: ago(600), brainstorm: true, text: "Wires are free, so nothing is ever far.", answer: { at: ago(599), text: "Fourteen small cards, in two rounds." } },
    { id: "Q805", at: ago(300), brainstorm: true, text: LONG, answer: { at: ago(299), text: "One card, and a second that waits for it." } },
  ],
  next: [...many.slice(7).map((c, k) => ({ id: c.id, at: ago(500 - k), text: c.text })), { id: "T620", at: ago(280), text: LONG }, { id: "T621", at: ago(279), text: SOLID, hold: { reason: "waits for T620", at: ago(279), after: ["T620"] } }],
  progress: {
    stages: Object.fromEntries([...many.slice(0, 7).map((c, k) => [c.id, { stage: "building", who: who(k) }]), ...many.slice(7).map(c => [c.id, { stage: "queued" }]), ["T620", { stage: "queued" }], ["T621", { stage: "queued" }]]),
    started: many.slice(0, 7).map((c, k) => ({ id: c.id, text: c.text, at: ago(400 - k) })),
    members: Object.fromEntries([0, 1, 2, 3].map(m => ["eng" + (m + 1), many.slice(0, 7).filter((_, k) => k % 4 === m).map(c => c.id)])),
  },
  people: [0, 1, 2, 3].map(m => ({ who: "eng" + (m + 1), now: `${many[m].id}: ${many[m].text}`, since: ago(30 + m), next: [], tree: `~/ideas-team/eng${m + 1}` })),
  pm: "Seven cards building",
  lines: [line(3, "v0.36.0 released: mixers", "v0.36.0"), { ...line(2, "Mixers take one input (T512)", "v0.36.0"), stats: { ...base.completed.lines.find(l => l.stats).stats, id: "T512", from: ago(5 * 1440), to: ago(4 * 1440 + 1400), at: ago(4 * 1440 + 1400) } }],
  tags: [{ tag: "v0.36.0", date: dayAgo(3), count: 1 }],
  lastT: 630, lastQ: 805,
}));
