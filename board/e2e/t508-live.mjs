#!/usr/bin/env node
// T508 step 5: the live round trip's frames. The round trip ran on the laptop: this branch's board server on a snapshot
// copy of a project's live data with the asker on; its action API (the calls Summarize to doc and Save make) asked the
// Brainstorm's session for a concept, then saved it with one line edited, and `ringmaster concept save` (as the PM runs it
// on the concept bell) wrote it. The laptop allows no headless browser and the PC can't reach a laptop server, so the
// data was snapshotted at each stage. This script serves a snapshot with this branch's server (--read-only):
//   live-<name>-<size>-<mode>-draft.png    (draft) the concept back in the thread: its type, Save and Edit
//   live-<name>-<size>-<mode>-saving.png   (saving) Saved on the board, the PM not yet run: the edited line in it
//   live-<name>-<size>-<mode>-saved.png    (saved) "Saved: knowledge/<slug>.md" and its link
//   live-<name>-<size>-<mode>-opened.png   (saved) the link opened from the thread: the file, the edit in it
// at 1440 x 900 (2x) dark and 390 x 844 (3x, touch) light. PASS or FAIL each.
//   node e2e/t508-live.mjs <out> <dist> <snapshot> <draft|saving|saved> <project name> <brainstorm id> <slug> <edited words>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, snapArg, phase, name, id, slug, words] = process.argv.slice(2);
if (!outArg || !distArg || !snapArg || !['draft', 'saving', 'saved'].includes(phase) || !name || !id || !slug || !words) { console.error('usage: t508-live.mjs <out> <dist> <snapshot> <draft|saving|saved> <project name> <brainstorm id> <slug> <edited words>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(outArg), snap = path.resolve(snapArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't508-live-'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} live ${name} ${phase} ${n}`);
const text = async l => ((await l.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

const srv = spawn('node', [path.join(here, '../../core/board/server.mjs'), '--read-only', '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', name), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: path.join(snap, 'machine.json') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  for (const [size, w, h, scale, phone, mode] of [['1440', 1440, 900, 2, false, 'dark'], ['390', 390, 844, 3, true, 'light']]) {
    const at = `${size}-${mode}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    const shot = (n, page = p) => page.screenshot({ path: `${out}/live-${name}-${at}-${n}.png` });
    const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
    const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2000);
    if (!phone) { const expand = p.locator('[aria-label^="Open Ideas"]'); if (await expand.count()) { await expand.click(); await pause(900); } }
    const row = p.locator(`section[data-brainstorms] [data-id="${id}"]`).first();
    await row.waitFor({ timeout: 20000 }).catch(() => {});
    if (!(await row.count())) { check(`${at}: ${id} in Brainstorms`, false); await ctx.close(); continue; }
    await row.scrollIntoViewIfNeeded();
    await press(row); await pause(1200);
    const dialog = p.getByRole('dialog').first();
    const toRow = async el => { await el.first().evaluate(e => { const box = e.closest('[data-dialog-scroll]'); if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 24; }).catch(() => {}); await pause(300); await rest(); };
    const concept = dialog.locator('[data-message="concept"]').last();
    const state = await concept.getAttribute('data-concept', { timeout: 2000 }).catch(() => null);
    const label = await text(concept.locator('span.font-medium'));
    const body = await text(concept);
    await toRow(concept);
    if (phase === 'draft') {
      await shot('draft');
      check(`${at}: the draft back (${state}): ${label}`, state === 'draft');
      check(`${at}: its type as a caption, no frontmatter`, (await concept.locator('[data-concept-type]').count()) === 1 && !body.includes('---'));
      check(`${at}: Save: ${await text(concept.locator('[data-concept-save]'))}`, (await text(concept.locator('[data-concept-save]'))) === `Save as knowledge/${slug}.md`);
    } else if (phase === 'saving') {
      await shot('saving');
      check(`${at}: saving (${state}): ${label}`, state === 'saving' && label === `Saving to knowledge/${slug}.md…`);
      check(`${at}: the edited line in it`, body.includes(words));
    } else {
      const link = concept.locator('[data-concept-link]');
      await link.first().evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {}); await pause(300); await rest();
      await shot('saved');
      check(`${at}: saved (${state}): ${label}`, state === 'saved' && label === `Saved: knowledge/${slug}.md`);
      check(`${at}: its link: ${await text(link)}`, (await text(link)) === `knowledge/${slug}.md`);
      const [pop] = await Promise.all([ctx.waitForEvent('page', { timeout: 10000 }).catch(() => null), press(link)]);
      if (pop) {
        await pop.waitForLoadState('load').catch(() => {}); await pause(500);
        await shot('opened', pop);
        const file = (await pop.textContent('body').catch(() => '')) ?? '';
        check(`${at}: opened from the thread: ${pop.url().replace(base, '/')}`, pop.url().includes(`slug=${slug}`) && file.startsWith('---\ntype: ') && file.includes(words));
      } else check(`${at}: the link opened a page`, false);
    }
    await ctx.close();
  }
} finally { await b?.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length || !results.length ? 1 : 0);
