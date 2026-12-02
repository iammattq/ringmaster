#!/usr/bin/env node
// T400: studies, round 2. On the fixture server with e2e/t339-questions.json's threads and e2e/t400-studies.json's
// studies (six listed: three with a note, one kept inside a project; one archived) (t400-pc.sh builds the state), at
// 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script before (main) and after:
//   <size>-<mode>-studies-<tag>.png    Studies' head at the top of the view: its cards (after: notes under titles, the project's study)
//   <size>-<mode>-foot-<tag>.png       the list's foot at the bottom of the view (after: Archived · 1)
// After only (no before: main has none of it):
//   <size>-<mode>-menu-after.png       a card's menu open: New task, New brainstorm, New idea, Archive
//   <size>-<mode>-make-<noun>-after.png each of the three opening its add form, the study named and linked in the draft
//   <size>-<mode>-archived-after.png   a study archived: under Archived · 2, open, the archived card's menu showing Restore
//   <size>-<mode>-restored-after.png   restored: back in the list, Archived · 1
// After only, PASS or FAIL each of those.
//   node e2e/t400-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t400-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const here = path.dirname(new URL(import.meta.url).pathname);
const { studies: STUDIES, studiesArchived: ARCHIVED } = JSON.parse(fs.readFileSync(path.join(here, 't400-studies.json'), 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const FORMS = [['task', 'New task', 'add-task'], ['brainstorm', 'New brainstorm', 'add-brainstorm'], ['idea', 'New idea', 'add-todo']];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const list = p.locator('section[aria-label="Studies"]').first();
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(500); };
      const toHead = async () => { await list.locator('header').first().evaluate((e, m) => { e.style.scrollMarginTop = m; e.scrollIntoView({ block: 'start' }); }, phone ? '120px' : '80px'); await pause(400); };
      const toFoot = async () => { await list.evaluate(e => { e.style.scrollMarginBottom = '24px'; e.scrollIntoView({ block: 'end' }); }); await pause(400); };
      const titles = () => list.locator('[role="list"][aria-label="Studies"] [data-card-title]').allTextContents();
      const menuOf = name => list.locator(`[data-study-menu="${name}"]`);
      const item = words => p.getByRole('menuitem', { name: words, exact: true });
      // the pointer off every card (a hover shows a card's ⋯) before a frame of the list
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };

      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await list.waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await list.count())) { results.push(`FAIL ${tag} ${at}: no Studies list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue; }

      await toHead(); await rest();
      await p.screenshot({ path: `${out}/${at}-studies-${tag}.png` });
      await toFoot(); await rest();
      await p.screenshot({ path: `${out}/${at}-foot-${tag}.png` });
      if (!after) { await ctx.close(); continue; }

      // the list: titles newest first, notes under three, the project's study marked and opened through the board
      check(`six studies listed, newest first (${(await titles()).join(' | ')})`, (await titles()).join('|') === STUDIES.map(s => s.title).join('|'));
      const notes = await list.locator('[role="list"][aria-label="Studies"] [role="listitem"]').evaluateAll(es => es.map(e => e.querySelector('[data-study-note]')?.textContent ?? ''));
      check(`a note under each noted title, none on the others (${notes.filter(Boolean).length})`, notes.join('|') === STUDIES.map(s => s.note ?? '').join('|'));
      const ps = STUDIES.find(s => s.source);
      const pcard = list.locator(`[data-study="${ps.name}"]`);
      check(`the project's study: its project, opened through the board (${await pcard.locator('[data-study-link]').getAttribute('href').catch(() => 'none')})`,
        (await pcard.locator('[data-study-project]').textContent().catch(() => '')) === 'sample-game' && (await pcard.locator('[data-study-link]').getAttribute('href').catch(() => '')) === ps.url);
      const xs = await list.locator('[role="list"][aria-label="Studies"] [data-study-menu]').evaluateAll(es => es.map(e => Math.round(e.getBoundingClientRect().right)));
      check(`each card's ⋯ at the same x, whatever its time's width (${[...new Set(xs)].join(', ')})`, xs.length === STUDIES.length && new Set(xs).size === 1);
      check(`the foot: Archived · ${ARCHIVED.length}`, ((await list.locator('[data-archive="studies"] .archive-link').textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim() === `Archived · ${ARCHIVED.length}`);

      // a card's menu, then each make opening its form prefilled
      const first = STUDIES[0];
      await toHead();
      await press(menuOf(first.name));
      const labels = await p.locator('[role="menu"] [role="menuitem"]').allTextContents();
      check(`the menu: ${labels.join(', ')}`, labels.join('|') === 'New task|New brainstorm|New idea|Archive');
      await p.screenshot({ path: `${out}/${at}-menu-after.png` });
      await closeAll();
      for (const [noun, words, id] of FORMS) {
        await toHead();
        await press(menuOf(first.name));
        await item(words).click(); await pause(900);
        const v = await p.locator(`#${id}-text`).inputValue().catch(() => '');
        check(`${words} opens its form, the study named and linked (${JSON.stringify(v)})`, v.startsWith(`From the study “${first.title}” (${first.url})`));
        await p.screenshot({ path: `${out}/${at}-make-${noun}-after.png` });
        await closeAll();
      }

      // Archive: the card leaves the list, Archived · 2; open, its menu has Restore
      const two = STUDIES[1];
      await toHead();
      await press(menuOf(two.name));
      await item('Archive').click(); await pause(900);
      check(`Archive: ${two.title} leaves the list`, !(await titles()).includes(two.title));
      const link = list.locator('[data-archive="studies"] .archive-link');
      check(`Archived · ${ARCHIVED.length + 1}`, ((await link.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim() === `Archived · ${ARCHIVED.length + 1}`);
      await press(link);
      const archivedTitles = await list.locator('#studies-archive [data-card-title]').allTextContents();
      check(`open, the archived: ${archivedTitles.join(' | ')}`, archivedTitles.includes(two.title) && ARCHIVED.every(a => archivedTitles.includes(a.title)));
      await list.locator(`#studies-archive [data-study="${two.name}"]`).evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(400);
      await press(list.locator(`#studies-archive`).locator(`[data-study-menu="${two.name}"]`));
      const alabels = await p.locator('[role="menu"] [role="menuitem"]').allTextContents();
      check(`an archived card's menu ends with Restore (${alabels.join(', ')})`, alabels.at(-1) === 'Restore');
      await p.screenshot({ path: `${out}/${at}-archived-after.png` });
      await item('Restore').click(); await pause(900);
      check(`Restore: ${two.title} back in the list, in its place`, (await titles()).join('|') === STUDIES.map(s => s.title).join('|'));
      check(`Archived · ${ARCHIVED.length} again`, ((await link.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim().endsWith(`· ${ARCHIVED.length}`));
      await toHead(); await rest();
      await p.screenshot({ path: `${out}/${at}-restored-after.png` });
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
