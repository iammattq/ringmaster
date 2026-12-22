#!/usr/bin/env node
// The new shape beside its prototype (T535, T506 step two): for every frame, the prototype in that state and the
// board in the matching one on the `ideas` fixture (?fixture=ideas), at 1440×900 and 402×874, light and dark.
//   node e2e/shape-capture.mjs <out> [frame…]      (from board/, the page built; e2e/shape.sh runs it on the PC)
// Saves <frame>-<width>-<theme>-prototype.png and <frame>-<width>-<theme>-board.png. With no frame named, all of them.
//
// The prototype is the designer's file (private/specs/T506-prototype.html): never in this repo. It comes as a path in
// SHAPE_PROTOTYPE, or gzipped and base64'd in SHAPE_PROTOTYPE_B64 (how shape.sh sends it to the PC). It follows the
// system's colour scheme; the board takes ?mode=light|dark (as amber-check.mjs sets it).
//
// A frame is a pair: `prototype(page)` clicks the prototype to the state, `board(page)` the board. A frame with no
// `board` yet is one a later card fills in (S2: the shell, S3: the chat, S4: the track and dialogs, S5: the kanban);
// its prototype side is still saved, so the card that builds it has the reference to hand. A frame with `noBefore` is
// a state the prototype has none of (the board only), on the fixture it names (`fixture`). RECORDINGS are short videos
// by name (T538: the chat's), run with the frames or alone.
//
// The kanban's own pictures (T540, S5), asked for by name after the frames: `kanban` (all of them), or `pairs` (each
// column close up, the look card, the Done groups, 1024 wide), `states` (every state of
// KANBAN_STATES, or one by its name: board only), `member` (the member's card and dialog),
// `recordings` (the phone's swipe, the shipped group opening, Release… opening its dialog, a reorder in Queued) and
// `live` (a real state in SHAPE_STATE_B64, gzipped and base64'd, or SHAPE_STATE_FILE: step 11's check, never in git).
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { holdersFor } from '../../core/board/holder.mjs';
import { show } from './flow-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const pause = ms => new Promise(r => setTimeout(r, ms));
const SIZES_PHONE = { width: 402, height: 874 };

// --- the prototype's side: its own buttons, in its own words ---------------------------------------------------
const pView = v => async p => { await p.click(v === 'idea' ? '#vIdea' : '#vProject'); };
const pIdea = id => async p => { await p.click(`#ideas button.idea[data-id="${id}"]`); };
const pLists = async p => { await pView('idea')(p); const shut = p.locator('#ideas details:not([open]) > summary'); while (await shut.count()) await shut.first().click(); };
// a dialog: the first thing on screen that opens it; one nothing on screen opens (Dismiss) by the prototype's own call
const pDialog = (kind, idea) => async p => {
  if (idea) await pIdea(idea)(p);
  if (kind === 'park') return p.click('#park');
  const opener = p.locator(`[data-d="${kind}"]:visible`).first();
  if (await opener.count()) await opener.click();
  else await p.evaluate(k => globalThis.openDialog(k), kind);
};

// T568: the phone's prototype (private/specs/T506-phone-prototype.html; SHAPE_PHONE_PROTOTYPE or _B64, as the desktop's):
// its view switch and its two strips' tabs. A frame's `phone` drives it at 402; one with none keeps the desktop's there
const ppView = v => async p => { await p.click(v === 'idea' ? '#vIdea' : '#vProj'); await pause(900); };
const ppTab = (strip, name) => async p => { await p.locator(`[data-strip="${strip}"] button`).filter({ hasText: new RegExp(`^${name}`) }).first().click(); await pause(900); };
// (T573) the phone prototype's columns a frame's 402 half shows: it draws no dialogs, so a dialog's half is the screen
// the dialog opens from (Your work's pile, the chat's Park, the track's item, Done's Release…)
const ppIdeaCol = name => async p => { await ppView('idea')(p); await ppTab('ideaStrip', name)(p); };
const ppProjCol = name => async p => { await ppView('project')(p); await ppTab('projStrip', name)(p); };

// --- the board's side -------------------------------------------------------------------------------------------
/** How long a view's wipe takes, out and in (ProjectWipe's WIPE_MS twice), with room. */
const WIPE = 1500;
// the view's control: the switch (above the pills on the phone, under Your work on the desktop, T634), and Metrics in
// the desktop's bar (the bar's tabs before T634)
const viewControl = (p, v) => {
  const name = v === 'idea' ? 'Knowledge and Ideas' : v === 'metrics' ? 'Metrics' : 'Build and Deploy';
  return p.locator(`[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="tab"], [data-metrics-tab]`).filter({ hasText: new RegExp(`^${name}$`) }).first();
};
const bView = v => async p => {
  const on = await p.getAttribute('[data-shape]', 'data-view');
  if (on !== v) { await viewControl(p, v).click(); await p.waitForSelector(`[data-shape][data-view="${v}"]`); await pause(WIPE / 2 + 200); }
  if (v === 'project') await show(p, 'Kanban'); // T848: it opens on the Flow map; these frames are the kanban's
};
// a Parked or Done row is folded away until its section opens (T541: the homes frames pick a study or a Parked idea)
const bIdea = id => async p => {
  await bView('idea')(p);
  const row = p.locator(`[data-pane="ideas"] [data-id="${id}"] button`).first();
  if (!(await row.isVisible())) await bOpen('Parked', 'Done')(p);
  await row.click(); await pause(500);
};
/** Opens the Ideas list's folded sections. */
const bOpen = (...names) => async p => { for (const n of names) { const b = p.locator(`[data-pane="ideas"] button[aria-label="Expand ${n}"]`); if (await b.count()) await b.first().click(); } await pause(400); };
/** The phone's column, by its pill. */
const bPillColumn = title => async p => { await p.locator('[data-pills] nav button').filter({ hasText: title }).first().click(); await pause(700); };
const seq = (...fns) => async p => { for (const f of fns) await f(p); };
const PHONE = [{ width: 402, height: 874 }];
// the chat pane (T538): an idea's chat once it's drawn (on the phone the column in view is then Chat), New, and its parts
const bChat = id => async p => { await bIdea(id)(p); await p.waitForSelector(`[data-pane="chat"][data-idea="${id}"]`); };
const bNew = async p => { await bView('idea')(p); await p.click('[data-new-idea]'); await p.waitForSelector('[data-pane="chat"][data-chat="new"]'); };
const bType = text => async p => { const box = p.locator('[data-chat-composer] textarea'); await box.fill(text); await box.press('Enter'); };
const bPark = id => async p => { await bChat(id)(p); await p.click('[data-park]'); await p.waitForSelector('[data-park-dialog]'); };
const bJobs = id => async p => { await bChat(id)(p); await p.click('[data-start-job]'); await p.waitForSelector('[data-job]'); };
const then = seq;
// a state of the chat on the ideas-chat fixture: the board only (the prototype has none)
const state = (name, board, fixture = 'ideas-chat') => ({ name, board, fixture, noBefore: true });

// T539: the track, what opens from it, and Your work
const LIVE = (process.env.SHAPE_LIVE ?? '').split(',').filter(Boolean);
// a dialog in view (closed ones stay in the page, hidden)
const dialogUp = p => p.locator('[role="dialog"]:visible').first().waitFor();
const phone = p => (p.viewportSize()?.width ?? 1440) < 500;
// Where it is: the third pane on the desktop, the third column on the phone (its pill)
const bTrack = async (p, pane = '[data-pane="track"]') => { if (phone(p)) await p.locator('[role="tab"], [role="tablist"] button, nav button').filter({ hasText: /^Where it is/ }).first().click(); await p.waitForSelector(pane);
  // the phone's strip has come to rest on the column: its pane's left edge at the screen's
  if (phone(p)) await p.waitForFunction(sel => { const r = document.querySelector(sel)?.getBoundingClientRect(); return !!r && Math.abs(r.left) < 24; }, pane, { timeout: 5000 }).catch(() => {});
  // (T573) and the page at the strip's top, the pane just under the pinned pills, wherever the chat or the column's
  // memory left it (T568's live Q596 was left part-scrolled, Your work over half the track)
  if (phone(p)) { await p.evaluate(() => { const strip = document.querySelector('[data-strip]'), pills = document.querySelector('[data-pills]');
    if (strip && pills) window.scrollTo({ top: Math.max(0, strip.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(pills).top) || 0) - pills.offsetHeight), behavior: 'instant' }); }); await pause(300); }
  await pause(600); };
const bTrackOf = id => async p => { await bIdea(id)(p); await bTrack(p); };
// an item of the track in view, by its kind (and its stage)
const item = (kind, stage) => `${stage ? `[data-stage="${stage}"] ` : '[data-pane="track"] '}[data-track-item="${kind}"]`;
const bItem = (id, kind, stage) => async p => { await bTrackOf(id)(p); await p.locator(item(kind, stage)).first().click(); await dialogUp(p); };
// one of Your work's cards: on the phone's pile only the top one is in reach, so the pile is opened first (Show all)
const bStack = key => async p => {
  const card = p.locator(`[data-stack-card="${key}"]`).first();
  try { await card.click({ timeout: 1500 }); } catch { await p.getByRole('button', { name: /show all|all \d+/i }).first().click(); await pause(400); await card.click(); }
  await dialogUp(p);
  // T568: the page opens on Project (T537) and the tap shows the card's idea in Idea view (T539), so the panes behind
  // the dialog wipe from the kanban to the idea's; the frame waits for that wipe to end (no mask left on the panes)
  await p.waitForFunction(() => { const s = document.querySelector('[data-shape]'); return (!s || s.getAttribute('data-view') === s.getAttribute('data-want'))
    && [...document.querySelectorAll('.rm-wipe')].every(e => getComputedStyle(e).maskImage === 'none'); }, null, { timeout: 5000 });
};
const bLookConcepts = async p => { await bStack('L-T520')(p); await pause(500); await p.locator('[data-concepts]').scrollIntoViewIfNeeded(); };
const bConceptOverLook = async p => { await bLookConcepts(p); await p.locator('button[data-concept-open]').first().click(); await p.waitForSelector('[data-concept-dialog="ready"]'); };
// a long press on a touch screen: the item's words whole
const bHeld = (id, stage) => async p => { await bTrackOf(id)(p); await p.locator(item('card', stage)).first().dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true }); await pause(650); };

/** The frames by name: one per prototype screen and dialog. A frame with no `prototype` is the board's alone (a state the prototype
 *  has none of); `fixture` is its board (default `ideas`), `search` more of its address, `full` the whole page.
 *  @type {{ name: string, prototype?: Function, board?: Function, by?: string, fixture?: string, search?: string, full?: boolean }[]} */
export const FRAMES = [
  // the two screens (S1: the bare frame; S2 the shell, S3 the chat, S4 the track, S5 the kanban)
  { name: 'project', prototype: pView('project'), phone: ppView('project'), board: bView('project') },
  { name: 'idea', prototype: pView('idea'), phone: ppView('idea'), board: bView('idea') },
  // the idea view on each Active idea of the sample: talking with a review, a decide waiting, building, a look waiting
  { name: 'idea-q712', prototype: pIdea('Q712'), phone: async p => { await ppView('idea')(p); await ppTab('ideaStrip', 'Chat')(p); }, board: bIdea('Q712') },
  { name: 'idea-q715', prototype: pIdea('Q715'), board: bIdea('Q715') },
  { name: 'idea-q705', prototype: pIdea('Q705'), board: bIdea('Q705') },
  { name: 'idea-q718', prototype: pIdea('Q718'), board: bIdea('Q718') },
  // the Ideas list with Parked and Done open (closed until asked for in the prototype; its rows there open nothing)
  { name: 'ideas-lists', prototype: pLists, phone: ppView('idea'), board: seq(bView('idea'), bOpen('Parked', 'Done')), full: true },
  // T537: the list's states. The prototype has none of them: the board's side only (noBefore)
  { name: 'list-none', noBefore: true, fixture: 'ideas-empty', board: bView('idea') },
  { name: 'list-empty-section', noBefore: true, board: bView('idea'), tweak: s => { s.ideas = s.ideas.filter(i => i.state !== 'parked'); } },
  { name: 'list-many', noBefore: true, fixture: 'ideas-many', full: true, board: seq(bView('idea'), bOpen('Done')) },
  { name: 'list-long', noBefore: true, fixture: 'ideas-many', board: seq(bView('idea'), bOpen('Parked')) },
  { name: 'list-starting', noBefore: true, board: bView('idea'),
    tweak: s => { s.ideas.unshift({ id: 'Q720', title: 'Wires should hum when they carry light', state: 'active', at: s.ideas[0].at, from: 'brainstorm', cards: [], messages: 1, track: {}, events: [] }); } },
  { name: 'list-error', noBefore: true, query: '&throw=Ideas', board: bView('idea') },
  // T537: narrower desktops, Idea view (the track is under 250 px between 768 and 900: the report's proposal)
  { name: 'idea-1024', prototype: pIdea('Q712'), board: bIdea('Q712'), sizes: [{ width: 1024, height: 768 }] },
  { name: 'idea-800', prototype: pIdea('Q712'), board: bIdea('Q712'), sizes: [{ width: 800, height: 768 }] },
  // T537: the phone's columns. The prototype stacks the panes at 402 (its content is the pair)
  { name: 'phone-ideas', prototype: pView('idea'), phone: ppView('idea'), board: bView('idea'), sizes: PHONE },
  { name: 'phone-chat', prototype: pIdea('Q712'), phone: async p => { await ppView('idea')(p); await ppTab('ideaStrip', 'Chat')(p); }, board: bIdea('Q712'), sizes: PHONE },
  { name: 'phone-track', prototype: pIdea('Q712'), phone: async p => { await ppView('idea')(p); await ppTab('ideaStrip', 'Where it is')(p); }, board: seq(bIdea('Q712'), bPillColumn('Where it is')), sizes: PHONE },
  { name: 'phone-in-review', prototype: pView('project'), phone: async p => { await ppView('project')(p); await ppTab('projStrip', 'In review')(p); }, board: seq(bView('project'), bPillColumn('In review')), sizes: PHONE },
  // T541 review: Metrics' Pull requests (the Releases page's table before), in the tiles' figures; the fixture holds no PRs
  { name: 'metrics-prs', noBefore: true,
    tweak: s => { s.completed.prs = { counts: [{ label: 'Today', opened: 2, merged: 1, releases: 0 }, { label: 'This week', opened: 9, merged: 7, releases: 1 }, { label: 'This month', opened: 31, merged: 26, releases: 4 }],
      recent: [{ branch: 't575', number: 214, url: 'https://example.invalid/pr/214', state: 'open', checks: 'fail', title: 'T575: the board shows a card on the heading of the idea it came from' },
        { branch: 't568', number: 213, url: 'https://example.invalid/pr/213', state: 'merged', checks: 'pass', title: 'T568: the new board, all six parts together' },
        { branch: 't571', number: 212, url: 'https://example.invalid/pr/212', state: 'open', checks: 'pending', title: 'T571: finished work or a choice I offered' }] }; },
    board: async p => {
      if (await p.locator('[data-menu-button]').isVisible()) { await p.click('[data-menu-button]'); await pause(700); await p.click('[data-menu-row="metrics"]'); await pause(WIPE); }
      else await bView('metrics')(p);
      await p.locator('[data-pr-counts]').scrollIntoViewIfNeeded(); await pause(300);
    } },
  { name: 'phone-metrics', noBefore: true, board: async p => { await p.click('[data-menu-button]'); await pause(700); await p.click('[data-menu-row="metrics"]'); await pause(WIPE); }, sizes: PHONE },
  // the dialogs: the board's side is each pane card's to fill in
  { name: 'dialog-park', prototype: pDialog('park', 'Q712'), phone: ppIdeaCol('Chat'), board: bPark('Q712') },
  // left over from an earlier round of the prototype (T538's brief): the board has no Dismiss dialog
  { name: 'dialog-dismiss', prototype: pDialog('dismiss', 'Q712'), by: 'nobody: not in step two' },
  { name: 'dialog-look', prototype: pDialog('look'), phone: ppView('idea'), board: bStack('L-T520') },
  { name: 'dialog-decide', prototype: pDialog('decide'), phone: ppView('idea'), board: bStack('D-Q715colour') },
  // T560: as the prototype has them. Its run opens over Project (a quick fix has no idea to show); its concept is
  // light-fading.md saved (the chat's "Concept saved", the file in the dialog): the sample's own since T573, its track
  // row "saved" too (the prototype's row still says draft)
  { name: 'dialog-run', prototype: pDialog('run'), phone: ppView('idea'), board: seq(bView('project'), bStack('R-T519cap')) },
  { name: 'dialog-concept', prototype: pDialog('concept', 'Q712'), phone: ppIdeaCol('Where it is'), board: async p => { await bItem('Q712', 'concept')(p); await p.waitForSelector('[data-concept-dialog="ready"]'); } },
  { name: 'dialog-review', prototype: pDialog('review', 'Q712'), phone: ppIdeaCol('Where it is'), board: bItem('Q712', 'review') },
  { name: 'dialog-card', prototype: pDialog('card', 'Q712'), phone: ppIdeaCol('Where it is'), board: bItem('Q712', 'card', 'Cards') },
  // T540: Release… on Done's planned group opens the Release dialog (the one Your work's Cut card opens)
  { name: 'dialog-cut', prototype: pDialog('cut'), phone: ppProjCol('Done'), board: async p => { await bView('project')(p); await bPill(p, 'Done'); await p.click('[data-release-open]'); await pause(1200); } },
  // the chat pane's states (T538), each on the ideas-chat fixture
  state('chat-new', bNew),
  state('chat-new-waiting', then(bNew, bType('Mirrors could split a beam in two'))),
  state('chat-waiting', bChat('Q930')),
  state('chat-long', bChat('Q929')),
  state('chat-long-up', then(bChat('Q929'), bType('So what is light, in one line?'), async p => {
    await pause(1800);
    // read back up the thread: "Newest ↓" on the desktop (the pane scrolls), the page on the phone
    await p.evaluate(() => { const b = document.querySelector('[data-chat-scroll]'); if (b.scrollHeight > b.clientHeight + 1) b.scrollTop -= 900; else window.scrollBy(0, -900); });
    // and an answer arrives meanwhile: it doesn't pull the reader down
    await pause(400);
    await p.evaluate(() => fetch('/__fixture/answer', { method: 'POST', body: JSON.stringify({ project: 'ideas-chat', id: 'Q929', text: 'Then light is the budget, and the tiles spend it.' }) }));
    await pause(800);
  })),
  state('chat-nospace', then(bChat('Q928'), async p => {
    // the long word's own bubble in view (the thread opens on the answer under it)
    await p.evaluate(() => { const all = document.querySelectorAll('[data-pane="chat"] [data-message="you"]'); all[all.length - 1]?.scrollIntoView({ block: 'start' }); });
    await pause(300);
  })),
  state('chat-table', then(bChat('Q928'), async p => { await p.evaluate(() => document.querySelector('[data-chat-scroll] table')?.scrollIntoView({ block: 'center' })); })),
  state('chat-image', bChat('Q927')),
  state('chat-review-running', bChat('Q926')),
  state('chat-review-back', bChat('Q925')),
  state('chat-review-capped', bChat('Q924')),
  state('chat-jobs', bJobs('Q925')),
  state('chat-jobs-running', bJobs('Q926')),
  state('chat-jobs-raise', then(bJobs('Q924'), async p => { await p.click('[data-job="raise"]'); await p.waitForSelector('[data-chat-raise]'); })),
  state('chat-concept-draft', bChat('Q923')),
  // T558: a long file name, set through Edit: the Save button keeps to the pane
  state('chat-concept-long', then(bChat('Q923'), async p => {
    const pane = '[data-pane="chat"]';
    await p.locator(`${pane} [data-concept-edit-toggle]`).first().click();
    await p.locator(`${pane} input[aria-label="File name"]`).first().fill('how-the-wire-hum-rises-with-the-strength-of-its-light');
    await p.locator(`${pane} [data-concept-edit-toggle]`).first().click();
    // the pane's end on both sides (T558 review): Save with Edit below it, above the composer
    await p.evaluate(() => { const b = document.querySelector('[data-chat-scroll]'); if (b.scrollHeight > b.clientHeight + 1) b.scrollTop = b.scrollHeight; else window.scrollTo(0, document.documentElement.scrollHeight); }); await pause(400);
  })),
  state('chat-concept-saving', bChat('Q922')),
  state('chat-concept-saved', bChat('Q921')),
  state('chat-concept-failed', bChat('Q920')),
  state('chat-concept-writing', bChat('Q919')),
  // a send the network lost: the words are back in the box
  state('chat-lost-send', then(bChat('Q925'), async p => { await p.route(u => u.pathname === '/api/action', r => r.abort()); }, bType('And if the bridge is diagonal?'), async p => { await pause(1500); })),
  state('chat-draft', then(bChat('Q925'), async p => { await p.locator('[data-chat-composer] textarea').fill('A draft kept for this idea while I look at another'); }, bChat('Q924'), bChat('Q925'))),
  state('chat-parked', bChat('Q910')),
  state('chat-done-shipped', bChat('Q909')),
  state('chat-done-dropped', bChat('Q908')),
  state('chat-none', bView('idea'), 'ideas-empty'),
  state('chat-park-drop', then(bPark('Q925'), async p => { await p.locator('[data-park-dialog]').getByText('No (Done, dropped)').click(); await p.fill('[data-park-dialog] input[type="text"], [data-park-why]', 'too fiddly to tune'); })),
  // T541 (D-T541homes2): what the old board did, now in the idea's chat. (a) Use as conclusion under a response, and Park's
  // Decided (Done) with the conclusion prefilled; (b) a study's bar, open and decided, Needs work's box; (c) Drop on a
  // Parked idea's bar, opening Park's No alone
  state('homes-a-conclusion', then(bChat('Q925'), async p => { await p.locator('[data-pick-mark]').first().scrollIntoViewIfNeeded(); })),
  state('homes-a-decided', then(bPark('Q925'), async p => { await p.locator('[data-park-dialog]').getByText('Decided (Done)').click(); await pause(400); })),
  state('homes-b-study-open', bChat('study:wire-colours')),
  state('homes-b-study-needs-work', then(bChat('study:wire-colours'), async p => { await p.click('[data-study-outcome="needs-work"]'); await p.locator('[data-study-box] textarea').fill('Palette C too, and B a shade warmer'); })),
  state('homes-b-study-drop', then(bChat('study:wire-colours'), async p => { await p.click('[data-study-outcome="drop"]'); await p.waitForSelector('[data-park-dialog="drop"]'); await pause(500); })),
  state('homes-b-study-decided', bChat('study:pool-shapes')),
  state('homes-c-parked', bChat('Q910')),
  state('homes-c-drop', then(bChat('Q910'), async p => { await p.click('[data-drop]'); await p.waitForSelector('[data-park-dialog="drop"]'); await p.fill('[data-park-why]', 'netcode is years off'); await pause(400); })),
  // T541 (D-T464): a card's category in its dialog's markers, its menu open (the kanban's face leaves it to the dialog)
  { name: 'dialog-category', noBefore: true, scale: 2, board: async p => { await bView('project')(p); await pause(600); await p.locator('[data-id="T518"]').first().click(); await dialogUp(p); await pause(900); await p.click('[data-dialog-category] button'); await pause(500); } },
  // T539: the track on each sample idea (the phone's side is its column), and its states the prototype has none of
  { name: 'track-q712', prototype: pIdea('Q712'), phone: ppIdeaCol('Where it is'), board: bTrackOf('Q712') },
  { name: 'track-q715', prototype: pIdea('Q715'), phone: ppIdeaCol('Where it is'), board: bTrackOf('Q715') },
  { name: 'track-q705', prototype: pIdea('Q705'), phone: ppIdeaCol('Where it is'), board: bTrackOf('Q705') },
  { name: 'track-q718', prototype: pIdea('Q718'), phone: ppIdeaCol('Where it is'), board: bTrackOf('Q718') },
  { name: 'track-new', fixture: 'ideas-track', board: bTrackOf('Q801') },
  { name: 'track-many', fixture: 'ideas-track', board: bTrackOf('Q804'), full: true },
  { name: 'track-long', fixture: 'ideas-track', board: bTrackOf('Q805') },
  { name: 'track-long-held', fixture: 'ideas-track', board: bHeld('Q805', 'Cards') },
  { name: 'track-parked', fixture: 'ideas-track', board: bTrackOf('Q802') },
  { name: 'track-done', fixture: 'ideas-track', board: bTrackOf('Q803') },
  { name: 'track-none', fixture: 'ideas-empty', board: async p => { await bView('idea')(p); await bTrack(p); } },
  { name: 'track-throws', search: '&throw=track', board: async p => { await bView('idea')(p); await bTrack(p, '[data-guard]'); } },
  // the dialogs' other states: a review running and one stopped; a concept saved, one whose file isn't there, a draft; a done card
  { name: 'review-running', board: bItem('Q718', 'review') },
  { name: 'review-stopped', fixture: 'ideas-track', board: bItem('Q802', 'review') },
  { name: 'concept-saved', board: bItem('Q715', 'concept') },
  // T560: a saved concept whose file isn't there (Q802's netcode.md); its draft row (co-op.md) opens the draft
  { name: 'concept-missing', fixture: 'ideas-track', board: async p => { await bTrackOf('Q802')(p); await p.locator(item('concept')).nth(1).click(); await p.waitForSelector('[data-concept-dialog="missing"]'); } },
  { name: 'concept-draft', fixture: 'ideas-track', board: async p => { await bTrackOf('Q802')(p); await p.locator(item('concept')).nth(2).click(); await p.waitForSelector('[data-concept-dialog="draft"]'); } },
  { name: 'card-queued', board: async p => { await bTrackOf('Q715')(p); await p.locator(item('card', 'Cards')).nth(1).click(); await dialogUp(p); } },
  { name: 'card-done', board: bItem('Q705', 'card', 'Cards') },
  // the look's Concepts as Was and Now, and the concept opened over the look from its chip
  { name: 'look-concepts', board: bLookConcepts },
  { name: 'concept-over-look', board: bConceptOverLook },
  // the look from the track's item, and a review from the chat's Open: the same router
  { name: 'look-from-track', board: bItem('Q712', 'look', 'In review') },
  { name: 'open-from-chat', board: async p => { await bIdea('Q712')(p); await p.locator('[data-pane="chat"] button', { hasText: /^Open$/ }).first().click(); await dialogUp(p); } },
  // a stack card tapped from Project view: its idea's view behind its dialog, the bar as it was
  { name: 'stack-from-project', board: async p => { await bView('project')(p); await pause(600); await bStack('L-T520')(p); await pause(1400); } },
  // the same steps and Escape: the board after the look closes (the recording's last second)
  { name: 'stack-from-project-closed', board: async p => { await bView('project')(p); await pause(600); await bStack('L-T520')(p); await pause(1400); await p.keyboard.press('Escape'); await pause(900); } },
  // T539 step 12: the real board's state under the `ideas-many` fixture's name (t539-live-pc.sh puts it there; never
  // in git), SHAPE_LIVE its ideas to show: the first's track and its release opened, the second's track
  ...(LIVE.length ? [
    { name: 'live-track', fixture: 'ideas-many', board: bTrackOf(LIVE[0]) },
    { name: 'live-release', fixture: 'ideas-many', board: async p => { await bTrackOf(LIVE[0])(p); await p.locator(item('release')).first().click(); await dialogUp(p); } },
    { name: 'live-track-2', fixture: 'ideas-many', board: bTrackOf(LIVE[1] ?? LIVE[0]) },
  ] : []),
];

/** The chat's recordings (T538): name, what moves, and where. `fn(page, run)`. */
const answerOn = (run, fixture, id, text) => fetch(`${run.base}/__fixture/answer`, { method: 'POST', body: JSON.stringify({ project: fixture, id, text }) });
const sendAndAnswer = async (p, run) => {
  await bChat('Q925')(p); await pause(600); await p.locator('[data-chat-composer] textarea').pressSequentially('And if the bridge is diagonal?', { delay: 25 }); await pause(300);
  await p.keyboard.press('Enter'); await pause(1800);
  await answerOn(run, 'ideas-chat', 'Q925', 'Still one tile: a diagonal crosses one square of the grid.'); await pause(1800);
};
export const RECORDINGS = [
  // a message sent and its answer arriving
  { name: 'chat-answer-1440-light-board', fixture: 'ideas-chat', fn: sendAndAnswer },
  { name: 'chat-answer-402-light-board', fixture: 'ideas-chat', size: PHONE[0], fn: sendAndAnswer },
  // a second idea picked, and a third
  { name: 'chat-pick-1440-light-board', fn: async p => { await bChat('Q712')(p); await pause(900); await bChat('Q715')(p); await pause(900); await bChat('Q718')(p); await pause(900); } },
  // Park through to the row in Parked
  { name: 'chat-park-1440-light-board', fn: async p => {
    await bPark('Q715')(p); await pause(700); await p.locator('[data-park-dialog] input').first().pressSequentially('waits for the mixer art', { delay: 25 }); await pause(400);
    await p.click('[data-park-go]'); await pause(2000);
  } },
  // the phone: Ideas → Chat → Where it is, the composer travelling with its column
  { name: 'chat-swipe-402-light-board', size: PHONE[0], fn: async p => {
    await bChat('Q712')(p); await pause(500);
    const to = k => p.evaluate(async k => {
      const strip = document.querySelector('[data-strip]'), from = strip.scrollLeft, end = k * strip.clientWidth, t0 = performance.now();
      strip.style.scrollSnapType = 'none';
      await new Promise(done => { const step = t => { const f = Math.min(1, (t - t0) / 900); strip.scrollLeft = from + (end - from) * (0.5 - Math.cos(Math.PI * f) / 2); f < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
      strip.style.scrollSnapType = '';
    }, k);
    await to(0); await pause(500); await to(1); await pause(700); await to(2); await pause(700); await to(1); await pause(500);
  } },  // T541 step 10: the motion table's other rows under Reduce Motion (the wipe's are below, with T537's)
  { name: 'wipe-metrics-reduced-1440-light-board', reduce: true, fn: async p => { await viewControl(p, 'metrics').click(); await pause(WIPE); await viewControl(p, 'idea').click(); await pause(WIPE); } },
  { name: 'pick-idea-reduced-1440-light-board', reduce: true, fn: async p => { await bView('idea')(p); for (const id of ['Q715', 'Q718', 'Q712']) { await p.click(`[data-pane="ideas"] [data-id="${id}"] button`); await pause(800); } } },
  { name: 'fold-reduced-1440-light-board', reduce: true, fn: async p => { await bView('idea')(p); await p.click('button[aria-label="Expand Parked"]'); await pause(700); await p.click('button[aria-label="Collapse Active"]'); await pause(700); await p.click('button[aria-label="Expand Active"]'); await pause(700); } },
  { name: 'item-to-dialog-reduced-1440-light-board', reduce: true, fn: async p => { await bItem('Q712', 'review')(p); await pause(1100); await p.keyboard.press('Escape'); await pause(800); await bView('project')(p); await pause(600); await bStack('L-T520')(p); await pause(1100); await p.keyboard.press('Escape'); await pause(800); } },
];
/** T539's recordings (name "recordings", or with every frame). */
const TRACK_RECORDINGS = [
  ['item-to-dialog-1440-light-board', async p => { await bItem('Q712', 'review')(p); await pause(1100); await p.keyboard.press('Escape'); await pause(800); await bItem('Q712', 'card', 'Cards')(p); await pause(1100); await p.keyboard.press('Escape'); await pause(800); }, {}],
  ['stack-from-project-1440-light-board', async p => { await bView('project')(p); await pause(600); await bStack('L-T520')(p); await pause(1400); await p.keyboard.press('Escape'); await pause(900); }, {}],
  ['concept-over-look-1440-light-board', async p => { await bConceptOverLook(p); await pause(1300); await p.keyboard.press('Escape'); await pause(800); await p.keyboard.press('Escape'); await pause(700); }, {}],
  ['phone-track-sheet-402-light-board', async p => { await bTrackOf('Q712')(p); await pause(900); await p.locator(item('review')).first().click(); await pause(1500); await p.keyboard.press('Escape'); await pause(800); }, { size: SIZES_PHONE }],
];

export const SIZES = [{ width: 1440, height: 900 }, { width: 402, height: 874 }];
/** T564's widths: the computer, the 1024 window (the columns at their narrowest) and the phone. */
const T564_SIZES = [{ width: 1440, height: 900 }, { width: 1024, height: 900 }, SIZES_PHONE];
export const THEMES = ['light', 'dark'];

/** The board's address for a fixture, in a theme. */
export const boardUrl = (base, theme, fixture = 'ideas') => `${base}/?fixture=${fixture}&mode=${theme}`;

/** The prototype file to open: SHAPE_PROTOTYPE (a path), or SHAPE_PROTOTYPE_B64 unpacked to a temp file. */
export function prototypeFile(env = process.env) {
  if (env.SHAPE_PROTOTYPE_B64) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shape-')), 'prototype.html');
    fs.writeFileSync(file, zlib.gunzipSync(Buffer.from(env.SHAPE_PROTOTYPE_B64, 'base64')));
    return file;
  }
  if (env.SHAPE_PROTOTYPE && fs.existsSync(env.SHAPE_PROTOTYPE)) return path.resolve(env.SHAPE_PROTOTYPE);
  return null;
}
/** Removes what prototypeFile unpacked (the designer's prototype, in a temp folder of its own), so no copy of it is
 *  left on the PC; a file given by its path (SHAPE_PROTOTYPE) is the designer's own and stays. */
export function forgetPrototype(file, env = process.env) {
  if (file && env.SHAPE_PROTOTYPE_B64) fs.rmSync(path.dirname(file), { recursive: true, force: true });
}

/** Start the fixture server on a free port; resolves to its address and a stop(). */
export function serve(stateFile) {
  return new Promise((resolve, reject) => {
    // with a state file (FIXTURE_STATE) the server's own project is that state: the kanban's states (T540) are served so
    const child = spawn(process.execPath, [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, PORT: '0', ...(stateFile ? { FIXTURE_STATE: stateFile } : {}) }, stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error("the fixture server didn't start")); }, 15000);
    child.stdout.on('data', d => {
      buf += d;
      const m = buf.match(/localhost:(\d+)/);
      if (m) { clearTimeout(timer); resolve({ base: `http://localhost:${m[1]}`, stop: () => child.kill() }); }
    });
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`the fixture server stopped (${code})`)); });
  });
}

const chromiumPath = () => {
  const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
  if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
  return exe;
};

// every arrival and morph drawn (an endless one, a working ring, aside)
const settled = page => page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));

/**
 * A short recording of the board (or, with `prototype: true`, the prototype) at one size and theme: `fn(page)` does
 * the moving, and the video is saved as <out>/<name>.webm. For the wipe, the swipe and the dialogs (S2-S5).
 * @param {{ browser: import('playwright-core').Browser, out: string, base?: string, proto?: string|null }} run
 */
export async function record(run, name, fn, { size = SIZES[0], theme = 'light', prototype = false, fixture = 'ideas', reduce = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shape-video-'));
  const ctx = await run.browser.newContext({ viewport: size, colorScheme: theme, recordVideo: { dir, size }, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  await page.goto(prototype ? pathToFileURL(run.proto).href : fixture ? boardUrl(run.base, theme, fixture) : `${run.base}/?mode=${theme}`, { waitUntil: prototype ? 'load' : 'networkidle' });
  await pause(600);
  await fn(page);
  await pause(400);
  const video = page.video();
  await ctx.close(); // the video is whole only once its context has closed
  const to = path.join(run.out, `${name}.webm`);
  fs.copyFileSync(await video.path(), to);
  fs.rmSync(dir, { recursive: true, force: true });
  return to;
}

// --- T540: the kanban (Project view's four columns) ------------------------------------------------------------
const KCOLS = ['Queued', 'In progress', 'In review', 'Done'];
const isPhone = p => p.viewportSize().width < 500;
/** A column's container on a computer, by its head. */
/** The pointer moved to a spot with no card, link or button under it (a corner, the bar's middle), so no hover tint shows. */
async function restPointer(p) {
  const { width, height } = p.viewportSize();
  for (const [x, y] of [[2, height - 2], [width / 2, height - 2], [width - 2, height - 2], [width / 2, 26], [2, 26]]) {
    const free = await p.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return !!el && !el.closest('button, a, [role="button"], .card, input, select, textarea'); }, [x, y]);
    if (free) { await p.mouse.move(x, y); return; }
  }
  await p.mouse.move(width / 2, 26);
}
const bColumn = (p, title) => p.locator('.column').filter({ has: p.getByRole('heading', { name: title, exact: true }) }).first();
/** On the phone, the strip's pill for a column (nothing to do on a computer: all four are on the page). */
async function bPill(p, title) {
  if (!isPhone(p)) return;
  await p.click(`[data-pill="${title}"]`); // levain's ColumnStrip: a pill per column, by its key (Shape.tsx: the title)
  await pause(600);
}
const pColumn = (p, n) => p.locator(`#board .col:nth-child(${n + 1})`);

const copy = s => JSON.parse(JSON.stringify(s));
/**
 * The kanban's states (the brief's "States, each captured"), each made from one of the shape's sample boards
 * (fixture/ideas*.json: invented, no real names) and served as the fixture server's own project (FIXTURE_STATE).
 * `col`: the column the state is about (the phone's strip is swiped to it). `query`: more of the page's address.
 * `css`: a style the capture adds (the 170 px columns). `sizes`: the widths it is taken at (both, when not said);
 * `themes` the themes (both, when not said). `holders` (T570): who has each card, made again from the changed state and
 * what else the server reads (holder.mjs holdersFor's other parts). `act`: what the capture does on the page before the
 * picture (Watch opened on a card). `context`: more of the browser context's options (T574: a locale and time zone).
 * @type {Record<string, { from?: string, make?: (s: any, ago: (min: number) => string) => void, holders?: (s: any, ago: (min: number) => string) => object, act?: (p: any) => Promise<void>, context?: object, col?: string, query?: string, css?: string, sizes?: number[], themes?: string[] }>}
 */
export const KANBAN_STATES = {
  // each column empty
  'empty-queued': { col: 'Queued', make: s => { s.next = []; } },
  'empty-progress': { col: 'In progress', make: s => {
    const review = new Set(s.inReview.map(c => c.id));
    s.progress.started = s.progress.started.filter(c => review.has(c.id));
    for (const [id, st] of Object.entries(s.progress.stages)) if (st.stage === 'building') delete s.progress.stages[id];
    s.work.people = s.work.people.filter(p => !['eng1', 'eng3'].includes(p.who));
  } },
  'empty-review': { col: 'In review', make: s => {
    const review = new Set(s.inReview.map(c => c.id));
    s.inReview = []; s.queue.look = [];
    s.progress.started = s.progress.started.filter(c => !review.has(c.id));
    for (const id of review) delete s.progress.stages[id];
    s.work.people = s.work.people.filter(p => !['eng2', 'eng4'].includes(p.who));
  } },
  'empty-done': { col: 'Done', make: s => { s.doneGroups = s.doneGroups.filter(g => g.status === 'shipped'); } },
  // all four empty; 25 cards in each (with the 140-character title and the one with no spaces)
  'empty-all': { from: 'ideas-empty' },
  'many': { from: 'ideas-many' },
  'many-progress': { from: 'ideas-many', col: 'In progress', sizes: [402] },
  'many-review': { from: 'ideas-many', col: 'In review', sizes: [402] },
  'many-done': { from: 'ideas-many', col: 'Done', sizes: [402] },
  // the exceptions on one board: two cards waiting on the designer (a look and a decide), a held card (T523), a silent
  // member (eng3), tests failed (T519), the planned group with no cards yet (v0.38.0), a deploy that failed, the
  // landing queue's line, and cards with an idea, a version and a category
  'exceptions': { col: 'In review', make: exceptions },
  'exceptions-queued': { col: 'Queued', make: exceptions, sizes: [402] },
  'exceptions-progress': { col: 'In progress', make: exceptions, sizes: [402] },
  'exceptions-done': { col: 'Done', make: exceptions, sizes: [402] },
  // the deploy that failed, on the shipped group: scrolled to
  'exceptions-deploy': { col: 'Done', make: exceptions, scroll: '[data-deploy]' },
  // the same board with the columns at their narrowest, 170 px (a 1024 px window): the top line never wraps, the chip gives way first
  'narrow-170': { make: exceptions, viewports: [{ width: 1024, height: 900 }] },
  'releasing': { col: 'Done', make: (s, ago) => { s.releases.versions[0].go = ago(1); if (s.releases.cut) s.releases.cut.go = ago(1); } },
  'no-release-ever': { col: 'Done', make: s => {
    const cards = s.doneGroups.find(g => g.status === 'planned')?.cards ?? [];
    s.doneGroups = [{ version: null, status: 'none', count: cards.length, cards }];
    s.completed.lines = s.completed.lines.filter(l => !l.release).map(l => ({ ...l, release: null, by: 'none' }));
    s.completed.releases = []; s.release = null;
    s.releases = { ...s.releases, latest: null, versions: [], targets: {}, cut: null };
    s.queue.run = s.queue.run.filter(r => !r.cut && !/cut|release/i.test(r.id ?? ''));
  } },
  'throws': { col: 'In review', query: '&throw=kanban-In%20review' },
  // T570: who has each card now. One card in each holder state: eng1 building (T522), eng3 silent 45 minutes (T516, red),
  // a held card (T521), a look and a decide waiting on the designer (T520, T524), the PM reviewing (T514), checks
  // running (T519), the landing round (T517)
  // (1440 taken taller, so In review's five cards are all on it; the phone's In review scrolled to its end too)
  'holders': { col: 'In review', make: holderStates, holders: holderParts, viewports: [{ width: 1440, height: 1240 }, SIZES_PHONE] },
  'holders-review-end': { col: 'In review', make: holderStates, holders: holderParts, sizes: [402], scroll: '[data-review-card="T517"]' },
  'holders-progress': { col: 'In progress', make: holderStates, holders: holderParts, sizes: [402] },
  // Watch on a working card: its member's screen (eng1's, the fixture's, on T522); on a finished one: its story (T514)
  'holders-watch-screen': { col: 'In progress', make: holderStates, holders: holderParts, act: watchOn('T522') },
  'holders-watch-story': { col: 'In review', make: holderStates, holders: holderParts, act: watchOn('T514') },
  // the PM's form B for the designer's pick (T570): the holder's line in place of the status line on an In review card
  // (T514), beside A (`holders`, light); a capture's style only, not a setting
  // (T570 send-back 1: A and B like for like: the same sizes, T514 centred, the pointer off the cards; light and dark)
  'holders-a': { col: 'In review', make: holderStates, holders: holderParts, viewports: [{ width: 1440, height: 1240 }, SIZES_PHONE], center: '[data-review-card="T514"]' },
  'holders-b': { col: 'In review', make: holderStates, holders: holderParts, viewports: [{ width: 1440, height: 1240 }, SIZES_PHONE], center: '[data-review-card="T514"]',
    css: '[data-review-card="T514"] .status-line:not(.kb-holder) { display: none !important; }' },
  // the held card's line on the phone (T521), its reason cut with an ellipsis
  'holders-held': { col: 'In progress', make: holderStates, holders: holderParts, sizes: [402], center: '[data-id="T521"]' },
  // T574: the held member (eng5) has a card In review too (T525): its hold is on T521 only, T525 reads "PM reviewing"
  // (1440 shows both columns; the phone In review, T525 centred)
  't574-review': { col: 'In review', make: t574States, holders: t574Parts, themes: ['light'], viewports: [{ width: 1440, height: 1300 }, SIZES_PHONE], clear: true, center: '[data-review-card="T525"]' },
  // a stopped member (eng3 on T516): its age from its session's end (lastSeen, 3 h ago), not the card's start (6 h 40 min)
  't574-stopped': { col: 'In progress', make: t574States, holders: t574Parts, themes: ['light'], center: '[data-id="T516"]' },
  // Watch's story with 12-hour times ("Dec 6, 11:49 PM"): en-US in UTC, two lines pinned to Dec 6 (their times end in
  // +00:00, not Z, so the fixture server leaves them unshifted)
  't574-watch-story': { col: 'In review', make: t574States, holders: t574Parts, themes: ['light'], context: { locale: 'en-US', timezoneId: 'UTC' }, act: watchOn('T514') },
  // T559: the amber line's lead cut ("Look · waiting on y…") with one gap before its age, and In review's ages (T520 centred)
  't559-cut-lead': { col: 'In review', make: exceptions, themes: ['light'], viewports: [{ width: 1440, height: 1300 }, SIZES_PHONE], clear: true, center: '[data-review-card="T520"]' },
  // T559: a member building nothing (eng6, its only card T526 in review) asks the designer: the question on T526
  't559-review-question': { col: 'In review', make: t559States, holders: t559Parts, themes: ['light'], viewports: [{ width: 1440, height: 1300 }, SIZES_PHONE], clear: true, center: '[data-review-card="T526"]' },
  // T594: eng6's only card, T526, waits on the designer's look while eng6 asks the designer a question: where it shows
  't594-you-question': { col: 'In review', make: t594States, holders: t594Parts, themes: ['light'], viewports: [{ width: 1440, height: 1300 }, SIZES_PHONE], clear: true, center: '[data-review-card="T526"]' },
  // T564: the T540 recheck's three spots, each at 1440, 1024 and 402 (light). The stress frame: the four columns forced
  // to 170 px (T540's first narrow-170) at every width, its heads on one line; In review's amber lines whole (T520's look
  // and T514's decide); the PM strip's lines, two lines each
  't564-stress': { make: exceptions, themes: ['light'], viewports: T564_SIZES, css: 'main[data-shell="project"] div.grid.items-start.gap-sm { grid-template-columns: repeat(4, 170px) !important; }' },
  't564-you': { col: 'In review', make: exceptions, themes: ['light'], viewports: T564_SIZES, center: '[data-review-card="T520"]' },
  't564-strip': { col: 'In progress', make: exceptions, themes: ['light'], viewports: T564_SIZES, center: '[data-kanban-strip]' },
};
/** T594's board: T559's, with T526 waiting on the designer's look (stage you). */
function t594States(s, ago) {
  t559States(s, ago);
  s.progress.stages.T526 = { stage: 'you', who: 'eng6' };
  s.progress.facts.T526 = { item: { kind: 'look', at: ago(10) } };
  s.inReview = s.inReview.map(c => (c.id === 'T526' ? { ...c, line: 'Look · waiting on you', you: true } : c));
}
/** t559Parts, with T526's look. */
function t594Parts(s, ago) { const hp = t559Parts(s, ago); return { ...hp, facts: { ...hp.facts, T526: { item: { kind: 'look', at: ago(10) } } } }; }
/** T559's board: the holder states, with eng6 on one card, T526, in review and nothing building. */
function t559States(s, ago) {
  holderStates(s, ago);
  s.work.people.push({ who: 'eng6', now: 'T526: Quieter mixer clicks, in review', since: ago(40), next: [], tree: '~/ideas-team/eng6' });
  s.watch.people.eng6 = { state: 'active', lastSeen: ago(1), alive: true };
  s.progress.started.push({ id: 'T526', text: 'Quieter mixer clicks', at: ago(40) });
  s.progress.stages.T526 = { stage: 'review', who: 'eng6' };
  s.progress.members.eng6 = ['T526'];
  s.progress.facts.T526 = { doneAt: ago(15) };
  s.inReview.push({ id: 'T526', text: 'Quieter mixer clicks', line: 'Waiting for review · 15 min', who: 'eng6' });
}
/** holderParts, with eng6's question to the designer (6 minutes ago). */
function t559Parts(s, ago) { const hp = holderParts(s, ago); return { ...hp, facts: { ...hp.facts, T526: { doneAt: ago(15) } }, waiting: { ...hp.waiting, eng6: { kind: 'question', to: 'you', at: ago(6), text: 'Should the click fade or stop?' } } }; }
/** T574's board: the holder states, with eng5 (held on T521) owning an In review card (T525), eng3 stopped on T516, and
 *  T514's story's first lines on Dec 6 at 11:48 and 11:49 PM. */
function t574States(s, ago) {
  holderStates(s, ago);
  s.progress.started.push({ id: 'T525', text: 'Bridge glow on the map', at: ago(300) });
  s.progress.stages.T525 = { stage: 'review', who: 'eng5' };
  s.progress.members.eng5 = [...s.progress.members.eng5, 'T525'];
  s.inReview.push({ id: 'T525', text: 'Bridge glow on the map', line: 'Reviewer reading · round 1', who: 'eng5' });
  // eng3's last report 5 minutes before its session ended (as a member's last act usually is): the status line's
  // "no word for 3 h" and the holder's "stopped · 3 h" agree
  s.watch.people.eng3 = { state: 'stopped', lastSeen: ago(180), alive: false };
  s.progress.facts.T516 = { last: { text: 'profiling', at: ago(185) } };
  s.progress.started = s.progress.started.map(c => (c.id === 'T516' ? { ...c, at: ago(400) } : c));
  s.stories.T514 = s.stories.T514.map(l => (l.text === 'Taken' ? { ...l, at: '2026-12-06T23:48:00.000+00:00' } : l.text === 'eng4 started' ? { ...l, at: '2026-12-06T23:49:00.000+00:00' } : l));
}
/** holderParts, with T525's done. */
function t574Parts(s, ago) { const hp = holderParts(s, ago); return { ...hp, facts: { ...hp.facts, T525: { doneAt: ago(8) } } }; }
/** The holder states' board (T570): one card in each. */
function holderStates(s, ago) {
  // a third member, its card held by the PM; a decide on a fifth card in review
  s.work.people.push({ who: 'eng5', now: 'T521: Bridge glow', since: ago(90), next: [], tree: '~/ideas-team/eng5' });
  s.watch.people.eng5 = { state: 'active', lastSeen: ago(30), alive: true, parked: "waits for the designer's pick on the glow colours" };
  s.progress.started.push({ id: 'T521', text: 'Bridge glow', at: ago(90) }, { id: 'T524', text: 'Mixer stall sound', at: ago(200) });
  s.progress.stages.T521 = { stage: 'building', who: 'eng5' };
  s.progress.stages.T524 = { stage: 'you', who: 'eng1' };
  s.progress.members = { ...s.progress.members, eng5: ['T521'], eng1: [...(s.progress.members.eng1 ?? []), 'T524'] };
  s.inReview.splice(1, 0, { id: 'T524', text: 'Mixer stall sound', line: 'Decide · waiting on you', who: 'eng1', you: true });
  s.queue.decide.push({ id: 'D-T524', title: 'T524 · Should a stalled mixer hum or go quiet?', q: 'When a mixer stalls, should it keep a low hum or go quiet?', rec: 'A low hum', options: ['A low hum', 'Quiet'] });
  // eng3 silent 45 minutes: red
  s.watch.people.eng3 = { state: 'silent', lastSeen: ago(45), alive: true };
  s.progress.facts = { ...s.progress.facts, T516: { last: { text: 'profiling', at: ago(45) } } };
  // T524's decide (T510's line names it too); eng1 on T522 for 12 minutes
  s.progress.facts.T524 = { item: { kind: 'decide', at: ago(2) } };
  s.progress.started = s.progress.started.map(c => (c.id === 'T522' ? { ...c, at: ago(12) } : c));
  // T519's checks running
  s.progress.stages.T519 = { stage: 'checks', who: 'eng2', checks: { state: 'running' } };
  // every member runs hidden (Watch on their cards); eng1's screen is the capture's (watchOn)
  s.hidden = ['eng1', 'eng2', 'eng3', 'eng4', 'eng5'];
  s.stories.T524 = [{ at: ago(2), text: 'PM asked you: Should a stalled mixer hum or go quiet?', by: 'pm' }, { at: ago(3), text: 'Reported done: a stalled mixer hums', by: 'member' }];
}
/** What the server reads beside the state, for the holder states: the done reports, the asks, the landing round, T521's hold. */
function holderParts(s, ago) {
  return {
    facts: { T514: { doneAt: ago(5) }, T520: { item: { kind: 'look', at: ago(20) } }, T524: { item: { kind: 'decide', at: ago(2) } }, T519: { at: ago(3) } },
    landing: { state: 'running', cards: ['T517'], at: ago(4), about: 9 * 60 },
    waiting: { eng5: { kind: 'parked', text: s.watch.people.eng5.parked } },
    prs: { 't519-pool-glow': { state: 'open', codes: ['T519'], head: 'h', opened: ago(4), suite: { head: 'h', at: ago(3) } } },
  };
}
/** A terminal's screen for Watch's capture: eng1 at work on T522. */
const SCREEN = [
  '\x1b[1m> \x1b[0mT522 step 2: show which input ran dry',
  '', '\x1b[32m●\x1b[0m Read(board/src/mixer/Mixer.tsx)', '  ⎿  Read 214 lines', '',
  '\x1b[32m●\x1b[0m Update(board/src/mixer/Mixer.tsx)', '  ⎿  Updated with 12 additions and 3 removals', '',
  '\x1b[32m●\x1b[0m Bash(ringmaster heavy t522-t2 --kind suite --on pc pnpm exec vitest run test/mixer.test.ts)', '  ⎿  ✓ test/mixer.test.ts (9 tests) 412ms', '',
  '\x1b[33m✻\x1b[0m Writing the input\'s dry mark… \x1b[2m(esc to interrupt)\x1b[0m',
].join('\n');
/** Opens Watch on a card from its holder's line (the screen read, the fixture's, while it is open). */
function watchOn(code) { return async p => {
  await p.route('**/api/screen?*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 120, at: new Date(Date.now() - 1000).toISOString() }) }));
  await p.locator(`[data-id="${code}"] [data-holder]`).first().click();
  await p.waitForSelector(`[data-watch-card="${code}"]`);
  await pause(1200);
}; }
function exceptions(s, ago) {
  // the first queued card briefed: the first ready one, "Next up"
  s.progress.stages.T518 = { stage: 'briefed' };
  // a second card waiting on the designer: T514's decide
  s.inReview = s.inReview.map(c => (c.id === 'T514' ? { ...c, line: 'Decide · waiting on you', you: true } : c));
  s.progress.stages.T514 = { stage: 'you', who: 'eng4' };
  s.queue.decide.push({ id: 'D-T514', title: 'T514 · Should a renamed save slot keep its old name?', q: 'When a save slot is renamed, should the old name stay in its history?', rec: 'Keep it', options: ['Keep it', 'Drop it'] });
  s.progress.facts = { ...s.progress.facts, T520: { item: { kind: 'look', at: ago(20) } }, T514: { item: { kind: 'decide', at: ago(12) } },
    // tests failed
    T519: { suite: 'red', at: ago(3) }, T517: { reviewed: ago(9), round: 2 },
    // a member gone silent: no word for 42 minutes
    T516: { last: { text: 'profiling the level load', at: ago(42) } } };
  s.progress.stages.T519 = { stage: 'checks', who: 'eng2', checks: { state: 'failed', failed: ['Test suite'], pending: [] } };
  s.progress.stages.T517 = { stage: 'review', who: 'eng4' };
  s.watch.people.eng3 = { state: 'silent', lastSeen: ago(42), alive: true };
  // the member dialog's Codex and Allowance rows (they were lines on the member's card)
  s.watch.codex = { cards: { T522: { used: 1, budget: 3 } } };
  s.watch.people.eng1 = { ...s.watch.people.eng1, allowance: 'Allowance: 62% of the week left' };
  // an idea, a version and a category on one card
  s.categories.of = { T518: 'fix', T523: 'feature', T522: 'feature', T516: 'polish', T520: 'feature', T514: 'fix', T519: 'polish', T517: 'feature', T515: 'feature', T513: 'polish' };
  s.releases.targets = { ...s.releases.targets, T523: 'v0.38.0', T522: 'v0.37.0', T516: 'v0.37.0', T520: 'v0.37.0', T514: 'v0.37.0', T519: 'v0.37.0', T517: 'v0.37.0' };
  // the planned group with no cards yet (the state's order: planned versions, the shipped one)
  s.doneGroups.splice(1, 0, { version: 'v0.38.0', status: 'planned', count: 0, cards: [] });
  s.releases.deploy = { next: { version: 'v0.36.0', command: 'ringmaster release deploy v0.36.0' }, versions: { 'v0.36.0': { deployFailed: { at: ago(30), why: 'the upload timed out after 60 s' } } } };
  s.landing = 'Landing: T517 tested alone · 6 of about 11 min';
}

/**
 * No card half under the sticky bar (T594). On a computer the page at its top (the bar cuts nothing there; the 1440
 * frames are taken tall enough for In review's last card). On the phone, after the centring, the cards the bar cuts (on
 * the column in view): shown whole below the bar when the centred card still fits below them, else put under it with
 * the first card below them just under the bar (room added below the column so the page can scroll that far); again
 * until nothing is cut, as the pills pin or unpin with the scroll. The bar's end: the lowest bottom of the fixed boxes
 * and the pinned sticky ones at the page's top (the header, the phone's pills once pinned). SHAPE_NO_CLEAR=1 leaves the
 * centring alone (t594.sh's before).
 */
async function clearBar(p, center) {
  const at = await p.evaluate(([phone, center]) => {
    const steps = [];
    if (!phone) { steps.push(-window.scrollY); window.scrollTo({ top: 0, behavior: 'instant' }); return steps; }
    document.body.style.paddingBottom = '100vh';
    for (let k = 0; k < 4; k++) {
      const bar = Math.max(0, ...[...document.querySelectorAll('body *')].flatMap(el => {
        const cs = getComputedStyle(el), r = el.getBoundingClientRect();
        if (!(r.height > 0 && r.height < 200 && r.top < 150)) return [];
        if (cs.position === 'fixed') return [r.bottom];
        // a sticky box counts only where it is pinned (at its own top), not at its place in the flow
        return cs.position === 'sticky' && Math.abs(r.top - (parseFloat(cs.top) || 0)) < 1 ? [r.bottom] : [];
      }));
      const cards = [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect())
        .filter(r => r.height > 0 && r.right > 0 && r.left < window.innerWidth && r.bottom > bar);
      const cut = cards.filter(r => r.top < bar);
      if (!cut.length) break;
      const target = center ? document.querySelector(center)?.getBoundingClientRect() : null;
      const up = Math.min(...cut.map(r => r.top)) - bar - 12;
      const below = Math.max(...cut.map(r => r.bottom)), first = cards.filter(r => r.top >= below).sort((a, b) => a.top - b.top)[0];
      const by = !target || target.bottom - up <= window.innerHeight - 8 || !first ? up : first.top - bar - 12;
      steps.push(Math.round(by));
      window.scrollTo({ top: window.scrollY + by, behavior: 'instant' });
    }
    return steps;
  }, [isPhone(p), center ?? null]);
  console.log(`clear of the bar: ${JSON.stringify(at)}, y ${await p.evaluate(() => Math.round(window.scrollY))}`);
}

/** A kanban state's file, written to a temp folder: its sample board, changed by `make`. */
function stateFile(dir, name, st) {
  const s = copy(JSON.parse(fs.readFileSync(path.join(here, 'fixture', (st.from ?? 'ideas') + '.json'), 'utf8')));
  const ago = min => new Date(Date.parse(s.recordedAt) - min * 60_000).toISOString();
  st.make?.(s, ago);
  // the holder parts' facts are the state's too, as the real board's progress has them (T559: the status lines' ages)
  if (st.holders) { const hp = st.holders(s, ago); s.progress.facts = { ...s.progress.facts, ...hp.facts }; s.holders = holdersFor({ ...hp, progress: s.progress, watch: s.watch }); }
  const file = path.join(dir, name + '.json');
  fs.writeFileSync(file, JSON.stringify(s));
  return file;
}

/** The kanban's pictures the pairs above don't hold: `names` picks among "pairs", "states" (or one state by name),
 *  "member", "recordings" and "live"; none named, all of them (live only when SHAPE_STATE_B64 or SHAPE_STATE_FILE is given). */
export const KANBAN_SETS = ['pairs', 'states', 'member', 'recordings', 'live'];
async function kanban({ browser, out, proto, phoneProto, names, errors }) {
  const want = n => !names.length || names.includes(n);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kanban-states-'));
  let saved = 0;
  const shot = async (target, file) => { await target.screenshot({ path: path.join(out, file) }); saved++; };
  const open = async (ctx, url, label) => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', e => errors.push(`${label}: ${e.message}`));
    await page.goto(url, { waitUntil: 'networkidle' });
    return page;
  };
  const ctxOf = (size, theme, more = {}) => browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: size.width > 500 ? 1 : 2, ...more });
  const step = async (label, fn) => { try { await fn(); } catch (e) { errors.push(`${label}: ${String(e.message).split('\n')[0]}`); } };
  // each state's server lives only while its pictures are taken (T590): stopped on any way out, a thrown context's too
  const served = async (file, fn) => { const server = await serve(file); try { return await fn(server); } finally { server.stop(); } };
  // (T568: and past its startup screen, which the joined page keeps up longer: the 1440 column cuts caught it)
  const ready = async p => { await p.waitForSelector('[data-shape]', { timeout: 10000 }); await p.getByText('Connecting to your agents').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {}); await bView('project')(p); await pause(400); await settled(p); };

  try {
  // ---- the pairs: each column close up, the look card, the Done groups, 1024 wide ----
  if (want('pairs')) await served(stateFile(dir, 'pairs', { make: s => { s.progress.stages.T518 = { stage: 'briefed' }; } }), async server => {
    // (the prototype's board, with its first queued card briefed, so it is the first ready one and reads "Next up" as the prototype's does)
    const pairUrl = theme => `${server.base}/?mode=${theme}`;
    for (const size of [...SIZES, { width: 1024, height: 900 }]) for (const theme of THEMES) {
      const ctx = await ctxOf(size, theme), tag = `${size.width}-${theme}`, phone = size.width < 500;
      if (size.width === 1024) {
        if (proto) await step(`project ${tag} prototype`, async () => { const p = await ctx.newPage(); await p.goto(pathToFileURL(proto).href); await pView('project')(p); await pause(150); await shot(p, `project-${tag}-prototype.png`); await p.close(); });
        await step(`project ${tag} board`, async () => { const p = await open(ctx, pairUrl(theme), `project ${tag}`); await ready(p); await shot(p, `project-${tag}-board.png`); await p.close(); });
        await ctx.close();
        continue;
      }
      // (T573) at 402 the phone's prototype, a column at a time by its tab, when it is given
      if (phone && phoneProto) await step(`kanban ${tag} phone prototype`, async () => {
        const p = await ctx.newPage();
        await p.goto(pathToFileURL(phoneProto).href); await ppView('project')(p);
        for (const title of KCOLS) { await ppTab('projStrip', title)(p); await shot(p, `kanban-${title.toLowerCase().replace(/ /g, '-')}-${tag}-prototype.png`); }
        // the look card: the In review column's card waiting on you
        await ppTab('projStrip', 'In review')(p);
        await shot(p.locator('#projStrip .col:nth-child(3) .card').filter({ has: p.locator('.live.you') }).first(), `kanban-look-card-${tag}-prototype.png`);
        await p.close();
      });
      else if (proto) await step(`kanban ${tag} prototype`, async () => {
        const p = await ctx.newPage();
        await p.goto(pathToFileURL(proto).href); await pView('project')(p); await pause(150);
        for (const [n, title] of KCOLS.entries()) {
          const name = title.toLowerCase().replace(/ /g, '-');
          if (phone) { await pColumn(p, n).scrollIntoViewIfNeeded(); await pause(100); await shot(p, `kanban-${name}-${tag}-prototype.png`); }
          else await shot(pColumn(p, n), `kanban-${name}-${tag}-prototype.png`);
        }
        await shot(p.locator('#board .card.you').first(), `kanban-look-card-${tag}-prototype.png`);
        await p.close();
      });
      await step(`kanban ${tag} board`, async () => {
        const p = await open(ctx, pairUrl(theme), `kanban ${tag}`);
        await ready(p);
        for (const title of KCOLS) {
          const name = title.toLowerCase().replace(/ /g, '-');
          await bPill(p, title);
          await shot(phone ? p : bColumn(p, title), `kanban-${name}-${tag}-board.png`);
        }
        await bPill(p, 'In review');
        await shot(p.locator('[data-review-card="T520"]'), `kanban-look-card-${tag}-board.png`);
        // the shipped group opened (board only: the prototype's doesn't open)
        await bPill(p, 'Done');
        await p.click('[data-release="v0.36.0"] button[aria-controls]'); await pause(600); await settled(p);
        // clear of the sticky bar and of the click's hover (T559): the pointer to a spot no card or button is under,
        // the phone's group just below the bar, the computer's whole column from the page's top
        if (phone) {
          // room below the column, so the page can scroll the group up to the pills (the fixture's Done ends too soon)
          const at = await p.locator('[data-release="v0.36.0"]').evaluate(el => {
            document.body.style.paddingBottom = '100vh';
            // where the sticky pills end once pinned (as columnScroll.ts): their box before the scroll is their place in the flow
            const pills = document.querySelector('[data-pills]');
            const bar = pills ? (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight : 52;
            const to = window.scrollY + el.getBoundingClientRect().top - bar - 12;
            window.scrollTo({ top: to, behavior: 'instant' });
            return { bar: Math.round(bar), to: Math.round(to), y: Math.round(window.scrollY), group: Math.round(el.getBoundingClientRect().top) };
          });
          console.log(`done-open ${tag}: ${JSON.stringify(at)}`);
          await pause(300); await restPointer(p); await shot(p, `kanban-done-open-${tag}-board.png`);
        } else {
          await p.evaluate(() => window.scrollTo(0, 0)); await pause(200); await restPointer(p);
          const box = await bColumn(p, 'Done').boundingBox();
          // the fixed + (and anything else fixed) hidden: a full-page shot paints it at the viewport's place, over the
          // group's cards (T594)
          await p.evaluate(() => { for (const el of document.querySelectorAll('body *')) if (getComputedStyle(el).position === 'fixed') el.style.visibility = 'hidden'; });
          await p.screenshot({ path: path.join(out, `kanban-done-open-${tag}-board.png`), fullPage: true, clip: box }); saved++;
        }
        await p.close();
      });
      await ctx.close();
    }
  });

  // ---- every state (board only) ----
  const states = Object.entries(KANBAN_STATES).filter(([n]) => want('states') || names.includes(n));
  for (const [name, st] of states) await served(stateFile(dir, name, st), async server => {
    for (const size of st.viewports ?? SIZES.filter(z => !st.sizes || st.sizes.includes(z.width))) for (const theme of st.themes ?? THEMES) {
      const ctx = await ctxOf(size, theme, st.context), tag = `${size.width}-${theme}`;
      await step(`state ${name} ${tag}`, async () => {
        const p = await open(ctx, `${server.base}/?mode=${theme}${st.query ?? ''}`, `state ${name} ${tag}`);
        await ready(p);
        if (st.css) await p.addStyleTag({ content: st.css });
        if (st.col) await bPill(p, st.col);
        if (st.scroll) await p.locator(st.scroll).first().scrollIntoViewIfNeeded();
        if (st.center) await p.locator(st.center).first().evaluate(e => e.scrollIntoView({ block: 'center' }));
        if (st.clear && !process.env.SHAPE_NO_CLEAR) await clearBar(p, st.center);
        if (st.act) await st.act(p);
        // the pointer off the cards (a pill's press leaves it over one: hover greys it, T570 send-back 1)
        await p.mouse.move(1, 1);
        await pause(300);
        await shot(p, `state-${name}-${tag}-board.png`);
        await p.close();
      });
      await ctx.close();
    }
  });

  // ---- the member's dialog with its Codex and Allowance rows (they were lines on the old member card) ----
  if (want('member')) await served(stateFile(dir, 'member', { make: exceptions }), async server => {
    for (const size of SIZES) {
      const ctx = await ctxOf(size, 'light'), tag = `${size.width}-light`;
      await step(`member ${tag}`, async () => {
        const p = await open(ctx, `${server.base}/?mode=light`, `member ${tag}`);
        await ready(p); await bPill(p, 'In progress');
        await shot(isPhone(p) ? p : bColumn(p, 'In progress'), `member-card-${tag}-board.png`);
        await p.getByText('Show the dry input', { exact: true }).first().click();
        await p.waitForSelector('[data-allowance]'); await pause(700); await settled(p);
        await shot(p, `member-dialog-${tag}-board.png`);
        await p.close();
      });
      await ctx.close();
    }
  });

  // ---- recordings ----
  if (want('recordings')) await served(stateFile(dir, 'rec-many', { from: 'ideas-many' }), many => served(undefined, async plain => {
    const rec = async (name, fn, opts) => { const to = await record({ browser, out, base: opts.base, proto }, name, fn, { ...opts, fixture: opts.fixture ?? null }).catch(e => { errors.push(`recording ${name}: ${String(e.message).split('\n')[0]}`); return null; }); if (to) console.log(`recorded ${path.basename(to)}`); };
    // the phone: In progress scrolled deep, a swipe through all four columns and back: it returns to the same place
    await rec('kanban-swipe-402-light-board', async p => {
      await ready(p); await bPill(p, 'In progress');
      await p.mouse.move(200, 500); await p.mouse.wheel(0, 2400); await pause(900);
      // the strip's own scroller, moved a column at a time as a finger would
      const swipe = to => p.evaluate(n => { const el = [...document.querySelectorAll('*')].find(e => e.scrollWidth > e.clientWidth + 50 && /auto|scroll/.test(getComputedStyle(e).overflowX) && e.clientWidth > 300); el?.scrollTo({ left: n * el.clientWidth, behavior: 'smooth' }); return !!el; }, to);
      for (const n of [2, 3, 2, 1, 0, 1]) { if (!(await swipe(n))) throw new Error('no strip to swipe'); await pause(1100); }
      await pause(600);
    }, { size: SIZES[1], base: many.base });
    await rec('kanban-shipped-open-1440-light-board', async p => {
      await ready(p); await pause(500);
      await p.click('[data-release="v0.36.0"] button[aria-controls]'); await pause(1400);
      await p.click('[data-release="v0.36.0"] button[aria-controls]'); await pause(900);
    }, { size: SIZES[0], base: plain.base, fixture: 'ideas' });
    await rec('kanban-release-dialog-1440-light-board', async p => {
      await ready(p); await pause(500);
      await p.click('[data-release-open]'); await pause(2000);
      await p.keyboard.press('Escape'); await pause(900);
    }, { size: SIZES[0], base: plain.base, fixture: 'ideas' });
    await rec('kanban-release-dialog-402-light-board', async p => {
      await ready(p); await bPill(p, 'Done'); await pause(400);
      await p.click('[data-release-open]'); await pause(2000);
      await p.keyboard.press('Escape'); await pause(900);
    }, { size: SIZES[1], base: plain.base, fixture: 'ideas' });
    // a reorder in Queued at 1440: the third card dragged above the first, by hand
    await rec('kanban-reorder-1440-light-board', async p => {
      await ready(p); await pause(500);
      const cards = bColumn(p, 'Queued').locator('.card');
      const a = await cards.nth(0).boundingBox(), b = await cards.nth(2).boundingBox();
      if (!a || !b) throw new Error('no cards in Queued to drag');
      await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await pause(250);
      for (let i = 1; i <= 24; i++) { await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + (a.y - b.y - 12) * i / 24); await pause(30); }
      await pause(500); await p.mouse.up(); await pause(1200);
    }, { size: SIZES[0], base: many.base });
  }));

  // ---- step 11: a real board's state on this tree's page (SHAPE_STATE_B64: gzipped, base64'd; never in git) ----
  // the real state: SHAPE_STATE_B64 (gzipped, base64'd), or SHAPE_STATE_FILE (a JSON file: a state too big for the
  // environment, T541's D-dryall pass over every board project)
  const live = process.env.SHAPE_STATE_FILE ? fs.readFileSync(process.env.SHAPE_STATE_FILE, 'utf8') : process.env.SHAPE_STATE_B64 ? zlib.gunzipSync(Buffer.from(process.env.SHAPE_STATE_B64, 'base64')).toString() : null;
  if (live && want('live')) {
    const file = path.join(dir, 'live.json');
    // a real state has no recordedAt (the fixture server shifts its times from it): read as of now, so nothing moves
    fs.writeFileSync(file, JSON.stringify({ recordedAt: new Date().toISOString(), ...JSON.parse(live) }));
    await served(file, async server => {
    for (const size of SIZES) {
      const ctx = await ctxOf(size, 'light'), tag = `${size.width}-light`;
      await step(`live ${tag}`, async () => {
        const p = await open(ctx, `${server.base}/?mode=light`, `live ${tag}`);
        await ready(p);
        if (isPhone(p)) for (const title of KCOLS) { await bPill(p, title); await shot(p, `live-${title.toLowerCase().replace(/ /g, '-')}-${tag}-board.png`); }
        else { await shot(p, `live-project-${tag}-board.png`); await p.screenshot({ path: path.join(out, `live-project-${tag}-board-whole.png`), fullPage: true }); saved++; }
        // what the cards say, for the report: each one's number, title and line
        const said = await p.evaluate(() => [...document.querySelectorAll('[data-kanban-face]')].map(f => (f.closest('.card') ?? f.parentElement).textContent.replace(/\s+/g, ' ').trim().slice(0, 160)));
        fs.writeFileSync(path.join(out, `live-cards-${tag}.txt`), said.join('\n') + '\n');
        // Release… opens the dialog; it is closed, never pressed
        await bPill(p, 'Done');
        const release = p.locator('[data-release-open]:not([disabled])').first();
        if (await release.count()) { await release.click(); await pause(1400); await shot(p, `live-release-dialog-${tag}-board.png`); await p.keyboard.press('Escape'); await pause(700); }
        const pressedEarly = [];
        // a done card opens its stats
        const done = p.locator('[data-release] [data-kanban-face]').first();
        if (await done.count()) { await done.click(); await pause(1500); await shot(p, `live-done-card-${tag}-board.png`); await p.keyboard.press('Escape'); await pause(700); }
        // T541 step 12: a real look or decide waiting in Your work opens its dialog (opened and closed, never answered)
        const waiting = await p.locator('[data-stack-card^="L-"], [data-stack-card^="D-"]').first().getAttribute('data-stack-card', { timeout: 1500 }).catch(() => null);
        if (waiting) {
          const up = await bStack(waiting)(p).then(() => true, () => false);
          pressedEarly.push(`${up ? 'PASS' : 'FAIL'} Your work's ${waiting} opens its dialog`); if (!up) errors.push(`live ${tag}: ${waiting} didn't open`);
          if (up) { await pause(900); await shot(p, `live-stack-${waiting.toLowerCase()}-${tag}-board.png`); await p.keyboard.press('Escape'); await pause(800); }
        }
        // T568 step 3: the idea side on the same state. SHAPE_LIVE_IDEA (the round trip's idea) picked, its real reply
        // (SHAPE_LIVE_REPLY, a few of its words) in the chat; New; each opening item of SHAPE_LIVE's tracks opened
        const pressed = [...pressedEarly], ok = (n, v) => { pressed.push(`${v ? 'PASS' : 'FAIL'} ${n}`); if (!v) errors.push(`live ${tag}: ${n}`); };
        ok('Release… only on the first planned group', await p.locator('[data-release-status="planned"]').evaluateAll(g => g.every((x, i) => !!x.querySelector('[data-release-open]') === (i === 0))));
        const idea = process.env.SHAPE_LIVE_IDEA;
        if (idea) {
          await bChat(idea)(p); await pause(800);
          const chat = (await p.locator('[data-pane="chat"]').first().innerText()).replace(/\s+/g, ' ');
          ok(`${idea}: the real reply in its chat`, chat.includes(process.env.SHAPE_LIVE_REPLY ?? ''));
          await shot(p, `live-idea-${tag}-board.png`);
          await bNew(p); await pause(600);
          ok('New: a new chat, no idea picked', await p.locator('[data-pane="ideas"] [aria-current="true"]').count() === 0);
          await shot(p, `live-new-${tag}-board.png`);
        }
        for (const id of LIVE) {
          await bTrackOf(id)(p);
          await shot(p, `live-track-${id.toLowerCase()}-${tag}-board.png`);
          const opens = p.locator('[data-pane="track"] button[data-track-item]:not([data-track-item="chat"])');
          ok(`${id}'s track: ${await p.locator('[data-pane="track"] [data-track-item]').count()} items, ${await opens.count()} that open`, true);
          for (let n = 0; n < await opens.count(); n++) {
            const it = opens.nth(n), what = `${await it.getAttribute('data-track-item')} ${await it.getAttribute('data-id') ?? ''}`.trim();
            await it.scrollIntoViewIfNeeded(); await it.click();
            const up = await dialogUp(p).then(() => true, () => false);
            ok(`${id}'s ${what} opens its dialog`, up);
            if (up) { await pause(900); await shot(p, `live-${id.toLowerCase()}-${what.split(' ')[0]}-${n}-${tag}-board.png`); await p.keyboard.press('Escape'); await pause(800); }
          }
        }
        // T570: Watch on real cards (SHAPE_LIVE_WATCH) from their holder line; the screen read is the member's real one
        // when SHAPE_LIVE_SCREEN (base64) holds it. What each opened goes in live-watch-<code>-<tag>.txt
        const real = process.env.SHAPE_LIVE_SCREEN ? Buffer.from(process.env.SHAPE_LIVE_SCREEN, 'base64').toString() : SCREEN;
        if (process.env.SHAPE_LIVE_WATCH) await p.route('**/api/screen?*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: real, cols: 160, at: new Date().toISOString() }) }));
        for (const code of (process.env.SHAPE_LIVE_WATCH ?? '').split(',').filter(Boolean)) {
          if (isPhone(p)) await bPill(p, 'In progress');
          const line = p.locator(`[data-id="${code}"] [data-holder]`).first();
          if (!await line.count()) { ok(`${code}: a holder line to open Watch from`, false); continue; }
          await line.scrollIntoViewIfNeeded(); await line.click();
          const up = await p.waitForSelector(`[data-watch-card="${code}"]`, { timeout: 8000 }).then(() => true, () => false);
          ok(`${code}: Watch opens on the card`, up);
          if (!up) continue;
          await pause(2500);
          const said = (await p.locator(`[data-watch-card="${code}"]`).innerText()).trim();
          fs.writeFileSync(path.join(out, `live-watch-${code.toLowerCase()}-${tag}.txt`), said + '\n');
          await shot(p, `live-watch-${code.toLowerCase()}-${tag}-board.png`);
          await p.keyboard.press('Escape'); await pause(700);
        }
        fs.writeFileSync(path.join(out, `live-presses-${tag}.txt`), pressed.join('\n') + '\n');
        console.log(pressed.map(l => `${l} (${tag})`).join('\n'));
        await p.close();
      });
      await ctx.close();
    }
    });
  }
  } finally {
    // the states' scratch folder goes on any way out (T590)
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return saved;
}

async function main() {
  const [out, ...names] = process.argv.slice(2);
  if (!out) { console.error('usage: node e2e/shape-capture.mjs <out> [frame…]\nframes: ' + FRAMES.map(f => f.name).join(', ') + '\nrecordings: recordings (T537\'s, T539\'s and the kanban\'s), ' + RECORDINGS.map(r => r.name).join(', ')); process.exit(2); }
  // T540: "kanban" (or one of its sets, or a state's name) asks for the kanban's own pictures; no name at all, everything
  const kNames = names.filter(n => n === 'kanban' || KANBAN_SETS.includes(n) || n in KANBAN_STATES), kAll = kNames.includes('kanban');
  const fNames = names.filter(n => !kNames.includes(n));
  const unknown = fNames.filter(n => !FRAMES.some(f => f.name === n) && !RECORDINGS.some(r => r.name === n));
  if (unknown.length) { console.error(`no frame called ${unknown.join(', ')}. Frames: ${FRAMES.map(f => f.name).join(', ')}; the kanban's: kanban, ${KANBAN_SETS.join(', ')}, ${Object.keys(KANBAN_STATES).join(', ')}`); process.exit(2); }
  const frames = names.length ? FRAMES.filter(f => fNames.includes(f.name)) : FRAMES;
  const recordings = names.length ? RECORDINGS.filter(r => names.includes(r.name)) : RECORDINGS;
  fs.mkdirSync(out, { recursive: true });
  const proto = prototypeFile();
  const phoneEnv = { SHAPE_PROTOTYPE: process.env.SHAPE_PHONE_PROTOTYPE, SHAPE_PROTOTYPE_B64: process.env.SHAPE_PHONE_PROTOTYPE_B64 }, phoneProto = prototypeFile(phoneEnv);
  if (!proto) console.log("no prototype to open (SHAPE_PROTOTYPE or SHAPE_PROTOTYPE_B64): the board's side only");
  const errors = [];
  let saved = 0, server, browser;
  try {
    server = await serve();
    browser = await chromium.launch({ executablePath: chromiumPath(), headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
    // a frame is taken at the two sizes, or at its own (`sizes`: the narrower desktops, the phone alone)
    const sizes = [...SIZES, ...frames.flatMap(f => f.sizes ?? [])].filter((s, i, all) => all.findIndex(x => x.width === s.width) === i);
    for (const size of sizes) for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: size.width > 500 ? 1 : 2 });
      for (const f of frames.filter(f => (f.sizes ?? SIZES).some(s => s.width === size.width))) {
        const stem = path.join(out, `${f.name}-${size.width}-${theme}`);
        // at the phone's size, the phone's prototype when the frame drives it (T568)
        const onPhone = size.width < 500 && phoneProto && f.phone;
        // (T573) a whole-page frame's two halves are one size: the prototype's page kept open until the board's height
        // is known, then both taken at the taller of the two
        let protoPage = null, protoTall = 0;
        const protoShot = async (height) => {
          if (!protoPage) return;
          try {
            if (height) { await protoPage.setViewportSize({ width: size.width, height }); await pause(300); }
            await protoPage.screenshot({ path: `${stem}-prototype.png` });
            saved++;
          } catch (e) { errors.push(`${f.name} ${size.width} ${theme} prototype: ${String(e.message).split('\n')[0]}`); }
          await protoPage.close(); protoPage = null;
        };
        if (proto && f.prototype && !f.noBefore) {
          const page = await ctx.newPage();
          try {
            page.setDefaultTimeout(5000);
            await page.goto(pathToFileURL(onPhone ? phoneProto : proto).href, { waitUntil: 'load' });
            await (onPhone ? f.phone : f.prototype)(page);
            await pause(150);
            protoPage = page;
            if (f.full && f.board) protoTall = await page.evaluate(() => document.documentElement.scrollHeight);
            else await protoShot();
          } catch (e) { errors.push(`${f.name} ${size.width} ${theme} prototype: ${String(e.message).split('\n')[0]}`); await page.close(); protoPage = null; }
        }
        if (!f.board) continue;
        // a frame with its own `scale` (the desktop's dialog-category, T593) is taken in a context of that scale
        const fctx = f.scale && f.scale !== (size.width > 500 ? 1 : 2) ? await browser.newContext({ viewport: size, colorScheme: theme, deviceScaleFactor: f.scale }) : ctx;
        const page = await fctx.newPage();
        page.on('pageerror', e => errors.push(`${f.name} ${size.width} ${theme} board: ${e.message}`));
        page.setDefaultTimeout(8000);
        try {
          await fetch(`${server.base}/__fixture/reset`, { method: 'POST' }).catch(() => {});
          // a state the fixtures don't hold: the frame changes the state on its way to the page (`tweak`)
          if (f.tweak) await page.route('**/api/state**', async route => { const r = await route.fetch(); const s = await r.json(); f.tweak(s); await route.fulfill({ response: r, json: s }); });
          // and on the socket, which sends the state again
          if (f.tweak) await page.routeWebSocket('**/api/live**', ws => { const server = ws.connectToServer(); server.onMessage(m => { try { const d = JSON.parse(m); if (d.type === 'state' && d.state) { f.tweak(d.state); return ws.send(JSON.stringify(d)); } } catch {} ws.send(m); }); });
          // every frame starts from the list's own folds (an earlier frame's open Parked or Done is kept in the browser)
          await page.addInitScript(() => { try { for (const k of ['active', 'parked', 'done']) localStorage.removeItem('ringmaster:collapsed:ideas-' + k); } catch {} });
          await page.goto(boardUrl(server.base, theme, f.fixture) + (f.query ?? '') + (f.search ?? ''), { waitUntil: 'networkidle' });
          await page.waitForSelector('[data-shape]', { timeout: 10000 });
          // the board itself, not its loading screen (a frame that presses nothing would be shot too early)
          await page.waitForFunction(() => !document.body.innerText.includes('Connecting to your agents'), null, { timeout: 10000 });
          await pause(WIPE + 200); // the first wipe-in
          await f.board(page);
          await pause(400);
          await settled(page);
          // T539: the whole page: the window grown to the page's height, the frame's steps again (a resize moves the phone's
          // strip off its column; a full-page shot resizes too, and caught it mid-way), then a plain shot
          if (f.full) {
            const tall = Math.max(await page.evaluate(() => document.documentElement.scrollHeight), protoTall);
            await page.setViewportSize({ width: size.width, height: Math.max(size.height, tall) });
            await pause(500); await f.board(page); await pause(400); await settled(page);
            const taller = await page.evaluate(() => document.documentElement.scrollHeight);
            if (taller > Math.max(size.height, tall)) { await page.setViewportSize({ width: size.width, height: taller }); await pause(500); await f.board(page); await pause(400); }
          }
          // no hover left behind; and a whole-page shot has no pinned bar or + drawn mid-page over its rows
          await page.mouse.move(1, size.height - 1);
          if (f.full) await page.evaluate(() => { for (const el of document.querySelectorAll('body *')) { const pos = getComputedStyle(el).position; if (pos === 'fixed') el.style.visibility = 'hidden'; else if (pos === 'sticky') el.style.position = 'static'; } });
          await pause(300);
          await page.screenshot({ path: `${stem}-board.png` });
          saved++;
          if (protoPage) await protoShot(page.viewportSize().height);
        } catch (e) { errors.push(`${f.name} ${size.width} ${theme} board: ${String(e.message).split('\n')[0]}`); }
        await protoShot();
        await page.close();
        if (fctx !== ctx) await fctx.close();
      }
      await ctx.close();
    }
    // T537's recordings: the wipe both ways, a pick reversed mid-wipe, the same two under Reduce Motion, a second idea
    // picked, a section folding; on the phone the wipe both ways, and a swipe through the columns and back with Ideas
    // scrolled deep (it returns to the same place: the two scrolls are printed)
    if (!names.length || names.includes('recordings')) {
      const run = { browser, out, base: server.base, proto };
      const click = v => async p => { await viewControl(p, v).click(); };
      const bothWays = async p => { await click('idea')(p); await pause(WIPE); await click('project')(p); await pause(WIPE); };
      const reversed = async p => { await click('idea')(p); await pause(280); await click('project')(p); await pause(WIPE); await click('idea')(p); await pause(WIPE + 300); await click('project')(p); await pause(900); await click('idea')(p); await pause(WIPE); };
      const phone = { size: PHONE[0] };
      const toPage = n => p => p.evaluate(x => { const s = document.querySelector('[data-strip]'); s.scrollTo({ left: x * s.clientWidth, behavior: 'smooth' }); }, n);
      const recordings = [
        ['wipe-1440-light-board', bothWays, {}],
        ['wipe-1440-dark-board', bothWays, { theme: 'dark' }],
        ['wipe-reversed-1440-light-board', reversed, {}],
        ['wipe-reduced-1440-light-board', bothWays, { reduce: true }],
        ['wipe-reversed-reduced-1440-light-board', reversed, { reduce: true }],
        ['wipe-metrics-1440-light-board', async p => { await click('metrics')(p); await pause(WIPE); await click('idea')(p); await pause(WIPE); }, {}],
        ['pick-idea-1440-light-board', async p => { await bView('idea')(p); for (const id of ['Q715', 'Q718', 'Q712']) { await p.click(`[data-pane="ideas"] [data-id="${id}"] button`); await pause(800); } }, {}],
        ['fold-1440-light-board', async p => { await bView('idea')(p); await p.click('button[aria-label="Expand Parked"]'); await pause(700); await p.click('button[aria-label="Collapse Active"]'); await pause(700); await p.click('button[aria-label="Expand Active"]'); await pause(700); }, {}],
        ['wipe-402-light-board', bothWays, phone],
        ['wipe-402-dark-board', bothWays, { ...phone, theme: 'dark' }],
        ['wipe-scrolled-402-light-board', async p => { await p.evaluate(() => window.scrollTo(0, 600)); await pause(400); await bothWays(p); }, phone],
        ['swipe-402-light-board', async p => {
          await bView('idea')(p); await bOpen('Done')(p);
          const more = p.locator('.rm-idea-more button'); if (await more.count()) await more.click();
          await p.evaluate(() => window.scrollTo({ top: 1500, behavior: 'smooth' })); await pause(900);
          const before = await p.evaluate(() => window.scrollY);
          await toPage(1)(p); await pause(1200); await toPage(2)(p); await pause(1200); await toPage(1)(p); await pause(1200); await toPage(0)(p); await pause(1400);
          const after = await p.evaluate(() => window.scrollY);
          console.log(`swipe: Ideas scrolled to ${before}, back at ${after}${Math.abs(before - after) <= 1 ? '' : ' (MOVED)'}`);
        }, { ...phone, fixture: 'ideas-many' }],
      ];
      for (const [name, fn, opts] of recordings) {
        const to = await record(run, name, fn, opts).catch(e => { errors.push(`recording ${name}: ${String(e.message).split('\n')[0]}`); return null; });
        if (to) console.log(`recorded ${path.basename(to)}`);
      }
    }
    for (const r of recordings) {
      await fetch(`${server.base}/__fixture/reset`, { method: 'POST' }).catch(() => {});
      const run = { browser, out, base: server.base, proto };
      const to = await record(run, r.name, p => r.fn(p, run), { size: r.size, fixture: r.fixture, reduce: r.reduce }).catch(e => { errors.push(`${r.name}: ${String(e.message).split('\n')[0]}`); return null; });
      if (to) console.log(`recorded ${path.basename(to)}`);
    }
    // T539: an item growing into its dialog, a stack card tapped from Project view (the wipe behind the dialog), the
    // concept over a look, and on the phone the track's column and a sheet
    if (!names.length || names.includes('recordings')) for (const [name, fn, o] of TRACK_RECORDINGS) {
      const to = await record({ browser, out, base: server.base, proto }, name, fn, o).catch(e => { errors.push(`recording ${name}: ${String(e.message).split('\n')[0]}`); return null; });
      if (to) console.log(`recorded ${path.basename(to)}`);
    }
    if (!names.length || kNames.length) saved += await kanban({ browser, out, proto, phoneProto, names: !names.length || kAll ? [] : kNames, errors });
  } finally {
    // whatever happened (a server or browser that didn't start too), the unpacked prototype leaves the PC's /tmp
    await browser?.close();
    server?.stop();
    forgetPrototype(proto);
    forgetPrototype(phoneProto, phoneEnv);
  }
  const waiting = frames.filter(f => !f.board && !/^nobody/.test(f.by ?? ''));
  console.log(`${saved} pictures in ${out}: ${frames.length} frame${frames.length === 1 ? '' : 's'} × ${SIZES.map(s => s.width).join(' and ')} × ${THEMES.join(' and ')}`);
  if (waiting.length) console.log(`the board's side still to build: ${waiting.map(f => `${f.name} (${f.by})`).join(', ')}`);
  if (errors.length) { console.error(`FAIL\n  ${errors.join('\n  ')}`); process.exit(1); }
  console.log('PASS');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
