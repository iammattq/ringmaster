#!/usr/bin/env node
// T285: the closed Ideas strip (T268) shows Questions too: under Ideas' lightbulb and count, Questions' icon and count,
// amber when a question has waited on the PM past 15 minutes; pressing it opens the rail and brings Questions' head into
// view, focus on its chevron. The same script makes the before (main's page) and the after, on the fixture server
// (fixture-server.mjs, FIXTURE_STATE: the sample with Q3 answered and Q4 waiting, 6 minutes old or 30 for "late"):
//   node e2e/t285-capture.mjs <out> <dist> [before|after]
//   closed-<theme>-<phase>.png        1440 x 900, the board as it opens, the rail closed; Q4 waiting 6 minutes
//   closed-late-<theme>-<phase>.png   the same, Q4 waiting 30 minutes (late)
//   strip-…-<phase>.png               each of those cropped to the strip (the rail's box and 16 px round it), at 2x
//   from-questions-<theme>.png        after only: the rail opened from Questions' button, at rest (main has no button)
//   from-questions-short-dark.png     after only: the same at 1440 x 600, where Questions' head starts below the window
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t285-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

// the sample, with the questions fixture's two (recorded at 15:00): Q3 answered; Q4 waiting since 14:54, or since 14:30
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const asked = JSON.parse(fs.readFileSync(path.join(here, 'fixture/questions.json'), 'utf8')).questions;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't285-'));
const stateFile = late => {
  const f = path.join(tmp, late ? 'late.json' : 'fresh.json');
  fs.writeFileSync(f, JSON.stringify({ ...raw, questions: asked.map(q => (q.answer || !late ? q : { ...q, at: '2026-01-15T14:30:00.000Z' })) }));
  return f;
};

const serve = late => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile(late) }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** A fresh fixture server, context and page, the rail closed (nothing stored); `act` gets the page. */
const fresh = async ({ w = 1440, h = 900, theme = 'dark', late = false }, act) => {
  const { srv, base } = await serve(late);
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    await p.mouse.move(w * 0.6, 40);
    await act(p);
  } finally { await ctx.close(); srv.kill(); }
};
const box = (p, sel) => p.evaluate(s => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; }, sel);
const focused = p => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);

const plain = {};
try {
  for (const theme of ['dark', 'light']) {
    for (const late of [false, true]) {
      const name = `closed${late ? '-late' : ''}-${theme}`;
      await fresh({ theme, late }, async p => {
        await p.screenshot({ path: `${out}/${name}-${phaseArg}.png` });
        const rail = await box(p, '#ideas-rail');
        if (rail) await p.screenshot({ path: `${out}/strip-${name}-${phaseArg}.png`, clip: { x: Math.max(0, rail.x - 16), y: Math.max(0, rail.y - 16), width: rail.w + 32, height: rail.h + 32 } });
        const q = await p.evaluate(() => {
          const btn = document.querySelector('#ideas-rail [data-rail-questions]');
          const badge = btn?.querySelector('[data-count-badge]');
          return btn && { name: btn.getAttribute('aria-label'), icon: !!btn.querySelector('[data-status="ask"]'), count: badge?.textContent, amber: badge?.classList.contains('you'), colour: getComputedStyle(badge).color, expand: document.querySelector('#ideas-rail button[aria-label^="Open Ideas"]')?.getAttribute('aria-label') };
        });
        const qb = await box(p, '#ideas-rail [data-rail-questions]'), lb = await box(p, '#ideas-rail .lucide-lightbulb');
        console.log(`${name}-${phaseArg}.png: rail ${JSON.stringify(rail)}, questions ${JSON.stringify(q)}, button ${JSON.stringify(qb)}`);
        must(!!q && q.icon && q.count === '2', `${name}: the strip shows Questions' icon and its count (2)`, q);
        if (!late) plain[theme] = q?.colour;
        const amber = await p.evaluate(() => { const s = document.createElement('span'); s.style.color = 'var(--rm-amber)'; document.querySelector('.rmb')?.append(s); const c = getComputedStyle(s).color; s.remove(); return c; });
        must(!!q && q.amber === late && (q.colour === amber) === late && (!late || q.colour !== plain[theme]), `${name}: the count is ${late ? 'amber (Q4 waited 30 minutes)' : 'not amber (Q4 waited 6 minutes)'}, by its colour`, { colour: q?.colour, amber, plain: plain[theme] });
        must(!!q && q.name === `Open Questions, 2 questions${late ? ', 1 late' : ''}` && q.expand === `Open Ideas, 2 ideas, 2 questions${late ? ', 1 late' : ''}`, `${name}: the buttons' names`, q && [q.name, q.expand]);
        must(!!qb && !!lb && !!rail && qb.y > lb.bottom && qb.x >= rail.x && qb.right <= rail.right, `${name}: Questions' button under Ideas' lightbulb, inside the strip's 2.5rem`, { rail, qb, lb });
      });
    }
    if (!after) continue;
    // pressed: the rail opens and, once the tracks have shifted, Questions' head comes into view, focus on its chevron
    await fresh({ theme }, async p => {
      await p.locator('#ideas-rail [data-rail-questions]').click(); await pause(1200);
      await p.mouse.move(1440 * 0.6, 40); await pause(300);
      await p.screenshot({ path: `${out}/from-questions-${theme}.png` });
      const head = await box(p, '[data-questions-head]'), state = await p.evaluate(() => document.querySelector('#ideas-rail')?.dataset.ideasRail);
      console.log(`from-questions-${theme}.png: ${state}, head ${JSON.stringify(head)}, focus ${await focused(p)}`);
      must(state === 'open' && head && head.y >= 52 && head.bottom <= 900, `pressed (${theme}): the rail opens with Questions' head in view`, head);
      must(await focused(p) === 'Collapse Questions', `pressed (${theme}): focus on Questions' chevron`, await focused(p));
    });
  }
  if (after) {
    // a short window, where Questions' head starts below it: scrolled to the top, under the bar
    await fresh({ h: 600 }, async p => {
      await p.locator('#ideas-rail [data-rail-questions]').click(); await pause(1500);
      await p.mouse.move(1440 * 0.6, 40); await pause(300);
      await p.screenshot({ path: `${out}/from-questions-short-dark.png` });
      const head = await box(p, '[data-questions-head]'), y = await p.evaluate(() => Math.round(scrollY)), max = await p.evaluate(() => Math.round(document.documentElement.scrollHeight - innerHeight));
      console.log(`from-questions-short-dark.png: head ${JSON.stringify(head)}, scrollY ${y} of ${max}`);
      must(y > 0 && head && head.y >= 52 && head.bottom <= 600 && (head.y <= 52 + 28 || y === max), 'short window: scrolled so Questions\' head sits under the bar (or the page ends)', { head, y, max });
    });
    // the expand button still opens without a scroll
    await fresh({ h: 600 }, async p => {
      await p.locator('#ideas-rail button[aria-label^="Open Ideas"]').click(); await pause(1500);
      must(await p.evaluate(() => scrollY) === 0 && await focused(p) === 'Fold Ideas', 'the expand button opens it as before: no scroll, focus on Fold Ideas', await focused(p));
    });
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t285-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
