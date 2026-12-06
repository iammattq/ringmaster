#!/usr/bin/env node
// T508: Summarize to doc. On the fixture server with e2e/t508-questions.json's Brainstorms (t508-pc.sh builds the
// state: Q70 open, Q72 with a concept draft back, Q74 with one saved), at 1440 x 900 (2x, mouse) and 390 x 844 (3x,
// touch), dark and light, reduced motion, the same script and the same steps before (main) and after:
//   <size>-<mode>-foot-<tag>.png      Q70 open at its foot (after: Summarize to doc beside Archive and Dismiss)
//   <size>-<mode>-writing-<tag>.png   Summarize pressed (after: "Writing the concept…" in the thread, the button off)
//   <size>-<mode>-draft-<tag>.png     Q72: the draft back, its type as a caption (no frontmatter), Save and Edit
//   <size>-<mode>-edit-<tag>.png      Edit open, one line changed, the file name below
//   <size>-<mode>-saving-<tag>.png    Saved: "Saving to knowledge/weekly-digest-mail.md…" with the edited text
//   <size>-<mode>-saved-<tag>.png     Q74: "Saved: knowledge/recent-searches.md" and its link
// After only, PASS or FAIL each.
//   node e2e/t508-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t508-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const attr = (l, n) => l.first().getAttribute(n, { timeout: 2000 }).catch(() => null);
const EDITED = "- The sender: the board's own address";

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => { if (after) results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`); };
      const shot = name => p.screenshot({ path: `${out}/${at}-${name}-${tag}.png` });
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const storms = p.locator('section[data-brainstorms]').first();
      const dialog = p.getByRole('dialog').first();
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };
      const toEnd = async () => { await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest(); };
      const toRow = async el => { await el.first().evaluate(e => { const box = e.closest('[data-dialog-scroll]'); if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 24; }).catch(() => {}); await pause(300); await rest(); };
      const open = async id => {
        await closeAll();
        if (!phone) {
          const expand = p.locator('[aria-label^="Open Ideas"]');
          if (await expand.count()) { await expand.click(); await pause(900); }
        }
        const row = storms.locator(`[data-id="${id}"]`).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await press(row); await pause(900);
        const ok = (await dialog.count()) > 0;
        if (!ok) results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`);
        return ok;
      };
      const summarize = dialog.locator('[data-summarize]').first();
      const concept = dialog.locator('[data-message="concept"]').first();

      await storms.waitFor({ timeout: 20000 }).catch(() => {});
      // Q70: Summarize to doc, then the concept being written
      if (await open('Q70')) {
        await toEnd();
        await shot('foot');
        check(`Summarize to doc in the foot: ${await text(summarize)}`, (await text(summarize)) === 'Summarize to doc' && (await attr(summarize, 'data-summarize')) === 'ready');
        if (await summarize.count()) { await press(summarize); await pause(1200); }
        await toEnd();
        await shot('writing');
        check(`the concept being written: ${await text(concept)}`, (await attr(concept, 'data-concept')) === 'writing' && (await text(concept)) === 'Writing the concept…');
        check('Summarize off while it is written', (await attr(summarize, 'data-summarize')) === 'writing' && (await summarize.isDisabled({ timeout: 2000 }).catch(() => false)));
      }
      // Q72: the draft back; Edit one line; Save
      if (await open('Q72')) {
        if (await concept.count()) await toRow(concept); else await toEnd();
        await shot('draft');
        const body = await text(concept);
        check(`the draft: ${body.slice(0, 60)}`, (await attr(concept, 'data-concept')) === 'draft' && body.includes('Weekly digest mail') && !body.includes('type: tool') && !body.includes('---'));
        check(`its type as a caption: ${await attr(concept.locator('[data-concept-type]'), 'data-concept-type')}`, (await attr(concept.locator('[data-concept-type]'), 'data-concept-type')) === 'tool');
        const save = concept.locator('[data-concept-save]'), toggle = concept.locator('[data-concept-edit-toggle]');
        check(`Save: ${await text(save)}`, (await text(save)) === 'Save as knowledge/weekly-digest-mail.md');
        if (await toggle.count()) { await press(toggle); await pause(400); }
        const area = concept.locator('textarea').first();
        const was = await area.inputValue({ timeout: 2000 }).catch(() => '');
        if (was) await area.fill(was.replace('- The sender', EDITED)).catch(() => {});
        await pause(300);
        if (await area.count()) await toRow(area);
        await shot('edit');
        check('Edit shows the whole file, frontmatter included', was.startsWith('---\ntype: tool\n---\n\n# Weekly digest mail'));
        check(`the file name: ${await concept.locator('input').first().inputValue({ timeout: 2000 }).catch(() => '')}`, (await concept.locator('input').first().inputValue({ timeout: 2000 }).catch(() => '')) === 'weekly-digest-mail');
        if (await save.count()) { await press(save); await pause(1200); }
        if (await concept.count()) await toRow(concept);
        await shot('saving');
        check(`saving: ${(await text(concept)).slice(0, 60)}`, (await attr(concept, 'data-concept')) === 'saving' && (await text(concept)).startsWith('Saving to knowledge/weekly-digest-mail.md…'));
        check('the saved text has the edit', (await text(concept)).includes("The sender: the board's own address"));
      }
      // Q74: saved, with its link
      if (await open('Q74')) {
        if (await concept.count()) await toRow(concept); else await toEnd();
        await shot('saved');
        const link = concept.locator('[data-concept-link]');
        check(`saved: ${(await text(concept)).slice(0, 50)}`, (await attr(concept, 'data-concept')) === 'saved' && (await text(concept)).startsWith('Saved: knowledge/recent-searches.md'));
        const href = (await attr(link, 'href')) ?? '';
        check(`its link: ${href}`, /^\/api\/knowledge\?(project=[^&]+&)?slug=recent-searches$/.test(href) && (await text(link)) === 'knowledge/recent-searches.md');
        check('no Save on a saved one', (await concept.locator('[data-concept-save]').count()) === 0);
      }
      await closeAll();
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
