#!/usr/bin/env node
// T268: on a computer Ideas (its questions too) folds into a narrow rail at the kanban's left, closed by default; its
// expand button opens it into today's column, whose fold button folds it back (levain's shift on the grid, contentIn on
// the contents; none under reduced motion). Open or closed is kept per browser. The phone opens on Queued (D-T268start).
// The same script makes the before (main's page) and the after, on the fixture server (fixture-server.mjs):
//   node e2e/t268-capture.mjs <out> <dist> [before|after]
//   closed-desktop-<theme>-<phase>.png   1440 x 900, the board as it opens (before: main's three columns)
//   open-desktop-<theme>-<phase>.png     1440 x 900, the rail opened (before: main's board, which has no rail)
//   phone-<theme>-<phase>.png            402 x 874, the phone as it opens (before: on Ideas; after: on Queued)
//   opening-desktop-dark-<ms>.png        after: frames of the opening, 0 to 300 ms
//   motion-desktop-dark.webm             after: open, fold, open, at real pace
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t268-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg) }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** A fresh fixture server, context and page; `act` gets the page, the server's base and a state reader. */
const fresh = async ({ w = 1440, h = 900, theme = 'dark', reduce = false, video }, act) => {
  const phone = w < 600;
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, reducedMotion: reduce ? 'reduce' : 'no-preference',
    ...(video ? { recordVideo: { dir: video, size: { width: w, height: h } } } : {}), ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  const state = async () => (await (await fetch(base + 'api/state')).json());
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    if (!phone) await p.mouse.move(w * 0.6, 40);
    await act(p, { base, state });
  } finally { await ctx.close(); srv.kill(); }
};
const ids = l => (l ?? []).map(x => x.id);
/** The kanban's tracks: the rail's (or main's Ideas column's), Queued's and In progress's widths. */
const tracks = p => p.evaluate(() => {
  const w = s => Math.round(document.querySelector(s)?.getBoundingClientRect().width ?? 0);
  return { rail: w('#ideas-rail') || w('section[aria-label="Ideas"][data-column]'), queued: w('section[aria-label="Queued"][data-column]'), progress: w('section[aria-label="In progress"][data-column]'), state: document.querySelector('#ideas-rail')?.dataset.ideasRail ?? 'none' };
});
const expand = p => p.locator('button[aria-label^="Open Ideas"]');
const fold = p => p.getByRole('button', { name: 'Fold Ideas' });
const focused = p => p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
const drag = async (p, from, to) => { await p.mouse.move(from.x, from.y); await p.mouse.down(); for (let i = 1; i <= 25; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 25, from.y + (to.y - from.y) * i / 25); await pause(16); } await pause(200); await p.mouse.up(); await pause(1100); };
const centre = async loc => { const bb = await loc.boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };

try {
  for (const theme of ['dark', 'light']) {
    // the desktop as it opens, then with the rail opened (main: its board, twice: it has no rail)
    await fresh({ theme }, async p => {
      const t = await tracks(p);
      await p.screenshot({ path: `${out}/closed-desktop-${theme}-${phaseArg}.png` });
      console.log(`closed-desktop-${theme}-${phaseArg}.png: ${JSON.stringify(t)}`);
      must(t.state === 'closed' && t.rail <= 48, `desktop ${theme}: opens with Ideas folded to a rail`, t);
      must(t.queued > 500 && t.progress > t.queued, `desktop ${theme}: Queued and In progress share the width (In progress the wider, as before)`, t);
      if (after) {
        await expand(p).click(); await pause(800);
        await p.mouse.move(1440 * 0.6, 40); await pause(300);
      }
      const o = await tracks(p);
      await p.screenshot({ path: `${out}/open-desktop-${theme}-${phaseArg}.png` });
      console.log(`open-desktop-${theme}-${phaseArg}.png: ${JSON.stringify(o)}`);
      must(o.state === 'open' && o.rail > 300 && Math.abs(o.rail - o.queued) <= 2, `desktop ${theme}: open, the rail is today's Ideas column (as wide as Queued)`, o);
    });
    // the phone as it opens
    await fresh({ w: 402, h: 874, theme }, async p => {
      await p.screenshot({ path: `${out}/phone-${theme}-${phaseArg}.png` });
      const cur = await p.evaluate(() => document.querySelector('[aria-current="true"]')?.textContent?.trim());
      console.log(`phone-${theme}-${phaseArg}.png: current pill ${cur}`);
      must(/^Queued/.test(cur ?? ''), `phone ${theme}: opens on Queued (D-T268start)`, cur);
      must(await p.locator('#ideas-rail').count() === 0 && await p.locator('section[aria-label="Ideas"][data-column]').count() === 1, `phone ${theme}: no rail; Ideas is still a column`);
    });
  }

  if (after) {
    // the opening's frames, then open, fold and open again at real pace on video
    const vdir = path.join(out, 'video-tmp');
    await fresh({ video: vdir }, async p => {
      // the widths are sampled in the page, every frame for 400 ms from the press (a screenshot between samples takes
      // longer than the motion); the frames' shots are taken on a second opening, each after its own press and wait
      const sample = p.evaluate(() => new Promise(res => {
        const rail = document.querySelector('#ideas-rail'), w = [];
        const go = () => rail.querySelector('button[aria-label^="Open Ideas"]').click();
        const t0 = performance.now();
        const tick = () => { w.push(Math.round(rail.getBoundingClientRect().width)); performance.now() - t0 < 400 ? requestAnimationFrame(tick) : res(w); };
        go(); requestAnimationFrame(tick);
      }));
      const widths = await sample;
      await pause(500);
      const end = (await tracks(p)).rail;
      console.log(`opening widths (each frame for 400 ms, then at rest): ${widths.join(', ')}, ${end}`);
      must(widths.some(x => x > 60 && x < end - 20), 'the rail opens with a motion (a width between closed and open on the way)', { widths, end });
      must(await focused(p) === 'Fold Ideas', 'focus moves to the fold button on open', await focused(p));
      must(await fold(p).getAttribute('aria-expanded') === 'true', 'the fold button says expanded');
      await pause(600);
      await fold(p).click(); await pause(800);
      must((await tracks(p)).state === 'closed', 'Fold Ideas folds it back');
      must(/^Open Ideas/.test(await focused(p) ?? ''), 'focus returns to the expand button on close', await focused(p));
      must(await expand(p).getAttribute('aria-expanded') === 'false', 'the expand button says collapsed');
      await pause(600);
      await expand(p).click(); await pause(1200);
    });
    // the opening's frames: each its own fresh press, shot after its delay (the shot itself is too slow to chain)
    for (const ms of [0, 60, 120, 180, 260]) {
      await fresh({}, async p => {
        await p.evaluate(d => new Promise(res => { document.querySelector('button[aria-label^="Open Ideas"]').click(); setTimeout(res, d); }), ms);
        await p.screenshot({ path: `${out}/opening-desktop-dark-${String(ms).padStart(3, '0')}.png` });
      });
    }
    const webm = fs.existsSync(vdir) && fs.readdirSync(vdir).find(f => f.endsWith('.webm'));
    if (webm) fs.renameSync(path.join(vdir, webm), path.join(out, 'motion-desktop-dark.webm'));
    fs.rmSync(vdir, { recursive: true, force: true });

    // the keyboard; kept per browser across a reload
    await fresh({}, async p => {
      await expand(p).focus(); await p.keyboard.press('Enter'); await pause(800);
      must((await tracks(p)).state === 'open' && await focused(p) === 'Fold Ideas', 'Enter on the expand button opens it, focus on Fold Ideas');
      await p.reload({ waitUntil: 'networkidle' }); await pause(1500);
      must((await tracks(p)).state === 'open', 'open is remembered across a reload');
      await fold(p).focus(); await p.keyboard.press('Space'); await pause(800);
      await p.reload({ waitUntil: 'networkidle' }); await pause(1500);
      must((await tracks(p)).state === 'closed', 'closed is remembered across a reload');
    });

    // reduced motion: no motion, straight to open
    await fresh({ reduce: true }, async p => {
      await expand(p).click(); await pause(40);
      const t = await tracks(p);
      must(t.state === 'open' && t.rail > 300, 'reduced motion: the rail is open at once, no motion', t);
    });

    // drag: with the rail open, an idea into Queued and back; closed, nothing drags into the rail
    await fresh({ h: 1800 }, async (p, { state }) => {
      await expand(p).click(); await pause(800);
      const card = id => p.locator('[role="listitem"]', { hasText: id }).first();
      const t7 = await card('T7').boundingBox();
      await drag(p, await centre(card('T5')), { x: t7.x + t7.width / 2, y: t7.y + 6 });
      let s = await state();
      must(ids(s.next).includes('T5') && !ids(s.todo).includes('T5'), 'rail open: an idea dragged into Queued queues it', { todo: ids(s.todo), next: ids(s.next) });
      await drag(p, await centre(card('T5')), await centre(p.getByRole('list', { name: 'Ideas' })));
      s = await state();
      must(ids(s.todo).includes('T5') && !ids(s.next).includes('T5'), 'rail open: dragged back into Ideas, it\'s an idea again', { todo: ids(s.todo), next: ids(s.next) });
      await fold(p).click(); await pause(800);
      const before = JSON.stringify([ids(s.todo), ids(s.next)]);
      await drag(p, await centre(card('T7')), await centre(p.locator('#ideas-rail')));
      s = await state();
      must(JSON.stringify([ids(s.todo), ids(s.next)]) === before, 'rail closed: a Queued card dropped on the rail stays in Queued', { todo: ids(s.todo), next: ids(s.next) });
    });
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); }
console.log(`t268-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
