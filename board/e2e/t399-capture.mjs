#!/usr/bin/env node
// T399: Studies under Brainstorms in the Ideas column. On the fixture server with e2e/t339-questions.json's threads and
// e2e/t399-studies.json's six studies (t399-pc.sh builds the state), at 1440 x 900 (2x, mouse) and 390 x 844 (3x,
// touch), dark and light, reduced motion, the same script before (main) and after:
//   1440-<mode>-rail-<tag>.png      the closed Ideas strip (T268), after with Studies' button under Brainstorms';
//   <size>-<mode>-column-<tag>.png  the first column open, Brainstorms' head at the top of the view (390: pinned at y 340 in both), Studies under it;
//   <size>-<mode>-studies-<tag>.png after only: Studies' head at the top of the view, its six cards.
// After only, PASS or FAIL each: the rail button (its label, under Brainstorms'), and that it opens the rail onto
// Studies' head; the list under Brainstorms in the same column; its six cards newest first, each Study with its project
// when known and its title; each a link to its page in a new tab, and a press opens that page in a new tab.
//   node e2e/t399-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t399-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const here = path.dirname(new URL(import.meta.url).pathname);
const STUDIES = JSON.parse(fs.readFileSync(path.join(here, 't399-studies.json'), 'utf8')).studies;
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      // a study's page, opened in its new tab, answered here (the tailnet isn't reachable from the PC)
      await ctx.route('https://studio.example-tail.ts.net/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>study</title><p>study</p>' }));
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const list = name => p.locator(`section[aria-label="${name}"]`).first();
      const toHead = async name => { await list(name).locator('header').first().evaluate((e, m) => { e.style.scrollMarginTop = m; e.scrollIntoView({ block: 'start' }); }, phone ? '120px' : '80px'); await pause(400); };

      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        const rb = p.locator('[data-rail-studies]');
        if (after) check(`the closed strip: Studies' button under Brainstorms' (${await rb.getAttribute('aria-label').catch(() => 'none')})`,
          (await rb.getAttribute('aria-label').catch(() => '')) === 'Open Studies, 6 studies'
          && await rb.evaluate(e => !!e.previousElementSibling?.hasAttribute('data-rail-brainstorms')).catch(() => false));
        await p.screenshot({ path: `${out}/${at}-rail-${tag}.png` });
        if (after) {
          // the rail button opens the rail onto Studies' head, focus on its chevron
          await rb.click(); await pause(900);
          const head = await list('Studies').locator('header').first().boundingBox().catch(() => null);
          check(`Studies' button opens the rail, Studies' head in view (${head ? Math.round(head.y) : 'none'}), focus on its chevron`,
            (await p.locator('#ideas-rail').getAttribute('data-ideas-rail')) === 'open' && !!head && head.y >= 0 && head.y < h
            && (await p.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Collapse Studies');
        } else if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await list('Brainstorms').waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await list('Brainstorms').count())) {
        await p.screenshot({ path: `${out}/${at}-nobrainstorms-${tag}.png`, fullPage: true });
        results.push(`FAIL ${tag} ${at}: no Brainstorms list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue;
      }
      if (phone) {
        // the phone's column frame: Brainstorms' head pinned at the same y in before and after (main has nothing below
        // Brainstorms, so its page ends there), Studies under it in the after (T399 review 1)
        // 340: main's page ends with the head at ~335, so both reach it; the after then shows Brainstorms' cards and Studies' head
        const PIN = 340;
        for (let i = 0; i < 3; i++) {
          await list('Brainstorms').locator('header').first().evaluate((e, pin) => { e.style.scrollMarginTop = pin + 'px'; e.scrollIntoView({ block: 'start', inline: 'nearest' }); }, PIN);
          await pause(400);
        }
        const hy = (await list('Brainstorms').locator('header').first().boundingBox())?.y ?? -1;
        check(`the phone column: Brainstorms' head at y ${PIN} (${Math.round(hy)})`, Math.abs(hy - PIN) < 2);
        if (after) { const sh = await list('Studies').locator('header').first().boundingBox().catch(() => null); check(`the phone column: Studies' head in view (${sh ? Math.round(sh.y) : 'none'})`, !!sh && sh.y > hy && sh.y + sh.height <= h); }
      } else await toHead('Brainstorms');
      await p.screenshot({ path: `${out}/${at}-column-${tag}.png` });
      if (after) {
        const [bb, sb] = [await list('Brainstorms').boundingBox(), await list('Studies').boundingBox()];
        check('Studies sits under Brainstorms, in the same column', !!bb && !!sb && sb.y >= bb.y + bb.height - 1 && Math.abs(sb.x - bb.x) < 2);
        check(`Studies' head: its glyph, name and count (${(await list('Studies').locator('header').first().textContent())?.trim()})`,
          (await list('Studies').locator('header [data-studies-icon]').count()) === 1 && /Studies\s*6/.test((await list('Studies').locator('header').first().textContent()) ?? ''));
        const cards = await list('Studies').locator('[role="listitem"] a').evaluateAll(es => es.map(e => ({
          href: e.getAttribute('href'), target: e.getAttribute('target'), rel: e.getAttribute('rel'),
          title: e.querySelector('[data-card-title]')?.textContent, project: e.querySelector('[data-study-project]')?.textContent ?? '', glyph: !!e.querySelector('[data-studies-icon]'),
          lead: e.querySelector('.lead')?.textContent })));
        check(`six cards, newest first (${cards.map(c => c.title).join(' | ')})`, cards.map(c => c.title).join('|') === STUDIES.map(s => s.title).join('|'));
        check('each card: Study with its glyph, its project and card when recorded', cards.length === 6 && cards.every((c, i) => c.glyph && c.lead === 'Study' && c.project === (STUDIES[i].project ? `${STUDIES[i].project} ${STUDIES[i].card}` : '')));
        check('each card links its page in a new tab', cards.length === 6 && cards.every((c, i) => c.href === STUDIES[i].url && c.target === '_blank' && c.rel === 'noreferrer'));
        await toHead('Studies');
        await p.screenshot({ path: `${out}/${at}-studies-${tag}.png` });
        // a press opens the page in a new tab
        const card = list('Studies').locator('[role="listitem"] a').first();
        const [tab] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), phone ? card.tap() : card.click()]);
        check(`a press opens its page in a new tab (${tab ? tab.url() : 'none'})`, !!tab && tab.url() === STUDIES[0].url && p.url().startsWith(base));
        await tab?.close();
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
