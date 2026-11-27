#!/usr/bin/env node
// T118: nothing drags on the phone; the desktop keeps its drag. On the PC, through t118.sh:
//   node e2e/t118-check.mjs <out> <dist> [<main's dist>]
// On the sample build (<dist>): at 390 px with touch, no card has a grip, a long press lifts nothing (and a long press
// carried to the screen's edge shows no cue and moves nothing), a tap still opens a card, and Queue on an idea queues
// it; at 1440 with a mouse, an idea dragged into Queued is queued. Captures at 390, light and dark, of Ideas and Queued
// on this build and on main's (<main's dist>), each pair side by side in <out>/compare-<page>-<mode>.png.
// T93 rebase: on this build, a card on each page opened as its bottom sheet, with no grips (<out>/t118-sheet-<page>-<mode>.png).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't118-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample');
const mainDist = process.argv[4] ? path.resolve(process.argv[4]) : null;
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = async root => {
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`);
const STILL = '.rmb .rm-ring { animation: none !important; }';
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
const ids = (p, name) => p.getByRole('list', { name, exact: true }).locator('[role="listitem"] [data-id]').evaluateAll(es => es.map(e => e.getAttribute('data-id')));
const centre = async l => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
const pill = (p, name) => p.getByRole('navigation', { name: 'Columns' }).getByRole('button', { name: new RegExp('^' + name) });

const b = await chromium.launch({ executablePath: exe, headless: true });
const after = await serve(dist), before = mainDist ? await serve(mainDist) : null;
try {
  // ---- the phone: logic ----
  {
    const ctx = await b.newContext(PHONE), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`phone: ${e.message}`));
    await p.goto(after.base + '?mode=light', { waitUntil: 'networkidle' }); await pause(1200);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const ideas0 = await ids(p, 'Ideas'), queued0 = await ids(p, 'Queued');
    check(`phone: Ideas and Queued are lists of cards (${ideas0.length} ideas, ${queued0.length} queued)`, ideas0.length >= 2 && queued0.length >= 1);
    check('phone: no card has a grip (Ideas page)', (await p.locator('[data-sortable-handle]').count()) === 0);
    await pill(p, 'Queued').tap(); await pause(1000);
    check('phone: no card has a grip (Queued page)', (await p.locator('[data-sortable-handle]').count()) === 0);
    check('phone: no item is a sortable item', (await p.locator('[aria-roledescription="sortable item"]').count()) === 0);
    await pill(p, 'Ideas').tap(); await pause(1000);

    // a long press on an idea: nothing lifts, no placeholder opens, nothing moves
    const first = p.getByRole('list', { name: 'Ideas', exact: true }).locator('[role="listitem"]').first(), a = await centre(first);
    await touch('touchStart', a.x, a.y); await pause(700);
    await touch('touchMove', a.x + 6, a.y + 4); await pause(400);
    const held = await p.locator('[data-held]').count(), gap = await p.locator('[data-sortable-placeholder]').count();
    await p.screenshot({ path: `${out}/phone-long-press.png` });
    await touch('touchEnd', 0, 0); await pause(900);
    if (await p.getByRole('dialog').count()) { results.push('NOTE phone: the long press ended in a tap (a dialog opened); closed it'); await p.keyboard.press('Escape'); await pause(800); }
    check(`phone: a long press lifts nothing (held ${held}, placeholder ${gap})`, held === 0 && gap === 0);
    check('phone: …and moves nothing', JSON.stringify(await ids(p, 'Ideas')) === JSON.stringify(ideas0), await ids(p, 'Ideas'));

    // a long press carried to the right edge and held there (the old held-card paging): no cue, no lift, nothing moves
    await p.evaluate(() => scrollTo(0, 0)); await pill(p, 'Ideas').tap(); await pause(900);
    const c = await centre(p.getByRole('list', { name: 'Ideas', exact: true }).locator('[role="listitem"]').first());
    await touch('touchStart', c.x, c.y); await pause(600);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', c.x + (380 - c.x) * i / 10, c.y); await pause(16); }
    await pause(400);
    const cue = await p.locator('[data-page-cue]').count(), held2 = await p.locator('[data-held]').count();
    await pause(1200); await touch('touchEnd', 0, 0); await pause(1000);
    check(`phone: a long press held at the screen's edge shows no cue and lifts nothing (cue ${cue}, held ${held2})`, cue === 0 && held2 === 0);
    check('phone: …and Ideas and Queued are as they were', JSON.stringify(await ids(p, 'Ideas')) === JSON.stringify(ideas0) && JSON.stringify(await ids(p, 'Queued')) === JSON.stringify(queued0), { ideas: await ids(p, 'Ideas'), queued: await ids(p, 'Queued') });

    // a swipe still pages
    await p.evaluate(() => scrollTo(0, 0)); await pill(p, 'Ideas').tap(); await pause(900);
    const pg = await p.getByRole('region', { name: 'Ideas', exact: true }).boundingBox();
    await touch('touchStart', 300, pg.y + 60); for (let i = 1; i <= 10; i++) { await touch('touchMove', 300 - i * 25, pg.y + 62); await pause(16); } await touch('touchEnd', 0, 0); await pause(1000);
    check('phone: a swipe still pages to Queued', (await p.getByRole('region', { name: 'Queued', exact: true }).boundingBox()).x < 60);
    await pill(p, 'Ideas').tap(); await pause(900);

    // a tap still opens a card
    await p.getByRole('list', { name: 'Ideas', exact: true }).locator('[role="listitem"]').first().locator('[data-card-title]').tap(); await pause(900);
    check('phone: a tap on an idea opens its dialog', (await p.getByRole('dialog').count()) === 1);
    await p.keyboard.press('Escape'); await pause(900);

    // Queue on an idea queues it
    const id = (await ids(p, 'Ideas'))[0];
    await p.getByRole('list', { name: 'Ideas', exact: true }).locator('[role="listitem"]').first().getByRole('button', { name: 'Queue', exact: true }).tap(); await pause(1200);
    const ideas1 = await ids(p, 'Ideas'), queued1 = await ids(p, 'Queued');
    check(`phone: Queue on ${id} queues it`, !ideas1.includes(id) && queued1.includes(id), { ideas: ideas1, queued: queued1 });
    await ctx.close();
  }

  // ---- the desktop: drag still moves a card ----
  {
    const ctx = await b.newContext(DESK), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`desktop: ${e.message}`));
    await p.goto(after.base + '?mode=light', { waitUntil: 'networkidle' }); await pause(1200);
    const ideas = p.getByRole('list', { name: 'Ideas', exact: true }), queued = p.getByRole('list', { name: 'Queued', exact: true });
    check('desktop: the cards are sortable items', (await ideas.locator('[aria-roledescription="sortable item"]').count()) >= 2);
    const id = (await ids(p, 'Ideas'))[0];
    const from = await centre(ideas.locator('[role="listitem"]').first()), tb = await queued.locator('[role="listitem"]').first().boundingBox();
    const to = { x: tb.x + tb.width / 2, y: tb.y + 6 };
    await p.mouse.move(from.x, from.y); await p.mouse.down();
    for (let i = 1; i <= 25; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 25, from.y + (to.y - from.y) * i / 25); await pause(16); }
    await pause(200); await p.mouse.up(); await pause(1200);
    const q = await ids(p, 'Queued');
    check(`desktop: ${id} dragged into Queued is queued`, q.includes(id) && !(await ids(p, 'Ideas')).includes(id), q);
    await ctx.close();
  }

  // ---- captures at 390, light and dark, of Ideas and Queued: this build and main's, side by side ----
  for (const mode of ['light', 'dark']) {
    for (const page of ['Ideas', 'Queued']) {
      const shots = [];
      for (const [tag, srv] of [['main', before], ['t118', after]]) {
        if (!srv) continue;
        const ctx = await b.newContext(PHONE), p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${tag} ${page} ${mode}: ${e.message}`));
        await p.goto(srv.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1200);
        await pill(p, page).tap(); await pause(1000);
        // the column's top under the pinned pills
        await p.getByRole('region', { name: page, exact: true }).evaluate(e => scrollTo(0, Math.max(0, e.getBoundingClientRect().top + scrollY - 140))); await pause(600);
        const grips = await p.getByRole('region', { name: page, exact: true }).locator('[data-sortable-handle]').count();
        results.push(`NOTE ${tag} ${page} ${mode}: ${grips} grips`);
        const file = `${out}/${tag}-${page.toLowerCase()}-${mode}.png`;
        await p.screenshot({ path: file }); shots.push([tag, file]);
        if (tag === 't118') {
          // T93's bottom sheet over the column: a card's dialog opens as levain's sheet, and the page under it has no grips
          await p.getByRole('region', { name: page, exact: true }).locator('[role="listitem"] [data-card-title]').first().tap(); await pause(1200);
          const sheet = await p.locator('[role="dialog"][data-sheet]').count(), grips = await p.locator('[data-sortable-handle]').count();
          check(`phone ${page} ${mode}: a card opens as a bottom sheet (${sheet}) over a page with no grips (${grips})`, sheet === 1 && grips === 0);
          await p.screenshot({ path: `${out}/t118-sheet-${page.toLowerCase()}-${mode}.png` });
        }
        await ctx.close();
      }
      if (shots.length === 2) {
        const ctx = await b.newContext({ viewport: { width: 2 * 390 + 48, height: 844 + 40 }, deviceScaleFactor: 2 }), p = await ctx.newPage();
        const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
        await p.setContent(`<body style="margin:0;background:#888;font:14px sans-serif;display:flex;gap:16px;padding:8px 16px">${shots.map(([t, f]) =>
          `<figure style="margin:0"><figcaption style="height:24px">${t}</figcaption><img src="${img(f)}" style="width:390px;height:844px;display:block"></figure>`).join('')}</body>`);
        await p.screenshot({ path: `${out}/compare-${page.toLowerCase()}-${mode}.png` });
        await ctx.close();
      }
    }
  }
} finally { await b.close(); after.server.close(); before?.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
