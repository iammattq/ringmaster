#!/usr/bin/env node
// The new shape beside its prototype (T535, T506 step two): for every frame, the prototype in that state and the
// board in the matching one on the `ideas` fixture (?fixture=ideas), at 1440×900 and 402×874, light and dark.
//   node e2e/shape-capture.mjs <out> [frame…]      (from board/, the page built; e2e/shape.sh runs it on the PC)
// Saves <frame>-<width>-<theme>-prototype.png and <frame>-<width>-<theme>-board.png. With no frame named, all of them.
//
// The prototype is the designer's file (private/specs/T506-prototype.html): never in this repo. It comes as a path in
// SHAPE_PROTOTYPE, or gzipped and base64'd in SHAPE_PROTOTYPE_B64 (how shape.sh sends it to the PC). It follows the
// system's colour scheme; the board takes ?mode=light|dark.
//
// A frame is a pair: `prototype(page)` clicks the prototype to the state, `board(page)` the board. A frame with no
// `board` yet is one a later card fills in (S2: the shell, S3: the chat, S4: the track and dialogs);
// its prototype side is still saved, so the card that builds it has the reference to hand. A frame with `noBefore` is
// a state the prototype has none of (the board only), on the fixture it names (`fixture`). RECORDINGS are short videos
// by name (T538: the chat's), run with the frames or alone.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { details, mapUp } from './flow-lib.mjs';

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
  const name = v === 'idea' ? '(Knowledge and )?Ideas' : v === 'metrics' ? 'Metrics' : 'Build and Deploy';
  return p.locator(`[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="tab"], [data-top-tabs] [role="tab"], [data-metrics-tab]`).filter({ hasText: new RegExp(`^${name}$`) }).first();
};
const bView = v => async p => {
  const on = await p.getAttribute('[data-shape]', 'data-view');
  if (on !== v) { await viewControl(p, v).click(); await p.waitForSelector(`[data-shape][data-view="${v}"]`); await pause(WIPE / 2 + 200); }
  if (v === 'project') await mapUp(p);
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
  // the dialog wipe from the map to the idea's; the frame waits for that wipe to end (no mask left on the panes)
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
  // the two screens (S1: the bare frame; S2 the shell, S3 the chat, S4 the track)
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
  // T540: Release… in Release's details on the map opens the Release dialog (the one Your work's Cut card opens)
  { name: 'dialog-cut', prototype: pDialog('cut'), phone: ppProjCol('Done'), board: async p => { await bView('project')(p); await details(p, 6); await p.click('[data-release-open]'); await pause(1200); } },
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
  // T541 (D-T541homes2): a study's chat, open and decided, and a Parked idea's. The prototype's card and its verdicts are t872.mjs's
  state('homes-b-study-open', bChat('study:wire-colours')),
  state('homes-b-study-decided', bChat('study:pool-shapes')),
  state('homes-c-parked', bChat('Q910')),
  // T541 (D-T464): a card's category in its dialog's markers, its menu open (a card's face leaves it to the dialog)
  { name: 'dialog-category', noBefore: true, scale: 2, board: async p => { await bView('project')(p); await pause(600); await details(p, 0); await p.locator('.flow-panel [data-row="T518"]').click(); await dialogUp(p); await pause(900); await p.click('[data-dialog-category] button'); await pause(500); } },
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
    // with a state file (FIXTURE_STATE) the server's own project is that state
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

async function main() {
  const [out, ...names] = process.argv.slice(2);
  if (!out) { console.error('usage: node e2e/shape-capture.mjs <out> [frame…]\nframes: ' + FRAMES.map(f => f.name).join(', ') + '\nrecordings: recordings (T537\'s and T539\'s), ' + RECORDINGS.map(r => r.name).join(', ')); process.exit(2); }
  const unknown = names.filter(n => !FRAMES.some(f => f.name === n) && !RECORDINGS.some(r => r.name === n));
  if (unknown.length) { console.error(`no frame called ${unknown.join(', ')}. Frames: ${FRAMES.map(f => f.name).join(', ')}`); process.exit(2); }
  const frames = names.length ? FRAMES.filter(f => names.includes(f.name)) : FRAMES;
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
