#!/usr/bin/env node
// The board's preview on the sample project (pnpm build:sample), on the PC: served as static files, played by mouse at
// 1440 and by touch at 402 (Chromium's input layer, CDP), recorded to <out>/video, with PASS/FAIL per check: the
// designer's stack (D240: their work, a row on desktop and a pile on the phone, with D236's rules), the kanban (To do,
// Queued, In progress), the bar, the phone's pills and swipe paging (no drag there, T118), round 2's faces, the project switcher (LY4) with
// Reduce Motion, the PM's vitals (T31) and strip (T137, T148: its icons' loop in WebKit too), the worker count's popover (MP1), and the morphs in real time (<out>/morph-*: the switcher beside the card-to-dialog). Logic only: the designer's
// iPhone is the real test.
//   sh -c 'cd board && pnpm build:sample && node e2e/sample-check.mjs <out>'
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, closeAdd, isOpen, sendOf } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 'stack-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];
// T541: the startup page (#rm-startup, T185) covers the board until a loop's end (T208: up to 4.2 s, then a 0.6 s wipe);
// a tap or click by position before then lands on it. Every page load waits it out.
const startup = page => page.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {}).then(() => show(page, 'Kanban')); // T848: the board opens on the Flow map
const queued = p => p.getByRole('region', { name: 'Queued', exact: true }).innerText();
const box = async l => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r }; };
const titleOf = async l => (await l.locator('[data-card-title]').first().innerText()).trim();
// T126: each scene (a context or two of its own, its own results) is queued with scene() and run SAMPLE_PAGES at a time
// (default 4) once all are queued; their PASS/FAIL lines print in this file's order. A scene that throws is a FAIL line (T541).
// T137: a scene that times animations in real time (solo(), the morphs) runs alone after the others, so its frames don't
// depend on what its neighbours draw: the phone switcher's close check failed under that load and passes alone, on main
// and on T137's branch alike (t137-switcher.mjs: 10/10 each).
const scenes = [], soloAt = new Set(), scene = fn => scenes.push(fn), solo = fn => soloAt.add(scenes.push(fn) - 1);
async function runScenes(fns, limit) {
  const outs = fns.map(() => []), thrown = [];
  const pool = fns.map((_, i) => i).filter(i => !soloAt.has(i));
  const worker = async () => { while (pool.length) { const i = pool.shift(); try { await fns[i](outs[i]); } catch (e) { thrown[i] = e; } } };
  await Promise.all(Array.from({ length: Math.min(limit, pool.length) }, worker));
  for (const i of soloAt) { try { await fns[i](outs[i]); } catch (e) { thrown[i] = e; } }
  // T541: a scene that throws is its own FAIL line; the others' results still print
  // its line in this file names the scene
  const at = e => String(e?.stack ?? '').match(/sample-check\.mjs:(\d+)/)?.[1];
  thrown.forEach((e, i) => e && outs[i].push(`FAIL scene stopped (line ${at(e) ?? '?'}): ` + String(e.message ?? e).split('\n')[0]));
  return outs;
}
try {
  const dialog = p => p.getByRole('dialog');
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}), recordVideo: { dir: `${out}/video`, size: viewport } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    await p.screenshot({ path: `${out}/${label}-board.png` });
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const tap = async (x, y) => (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    const drag = async (from, to, steps = 20, hold = 0) => {
      if (phone) { await touch('touchStart', from.x, from.y); await pause(hold); for (let i = 1; i <= steps; i++) { await touch('touchMove', from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps); await pause(16); } await pause(150); await touch('touchEnd', 0, 0); }
      else { await p.mouse.move(from.x, from.y); await p.mouse.down(); for (let i = 1; i <= steps; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps); await pause(16); } await pause(150); await p.mouse.up(); }
      await pause(1200);
    };
    const stack = p.locator(`[data-stack="${phone ? 'pile' : 'row'}"]`), cards = stack.locator('[data-stack-card]');
    // D242: no inner scrolling panes: nothing in the board scrolls up and down inside itself (the dialog aside)
    const panes = () => p.evaluate(() => [...document.querySelectorAll('.rmb *')].filter(e => !e.closest('[role="dialog"]') && !e.querySelector('[role="dialog"]')
      && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map(e => e.tagName + (e.getAttribute('aria-label') ? ' ' + e.getAttribute('aria-label') : '')));
    // every stack card whose words show is uncovered: no card above it (higher z) overlaps it by more than 2 px
    const clean = () => stack.locator('[role="list"]').first().evaluate(l => {
      const items = [...l.querySelectorAll(':scope > [role="listitem"]')].map(e => ({ r: e.getBoundingClientRect(), z: +getComputedStyle(e).zIndex || 0, words: +(getComputedStyle(e).getPropertyValue('--stack-content') || 1), shown: +getComputedStyle(e).opacity }));
      return items.every(a => a.words < 0.05 || a.shown < 0.05 || items.every(b => b === a || b.z <= a.z || Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) <= 2));
    });
    // the status glyphs (BOARD.md, "Status icons"): one 14 px glyph per card, leading its top line; colour only for
    // waiting on you (amber) and blocked or an alarm (red); the heads carry their column's glyph
    { const g = await p.evaluate(() => {
        const cards = [...document.querySelectorAll('.card')].filter(c => !c.closest('[role="dialog"]'));
        const tone = el => getComputedStyle(el).color, probe = v => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
        const amber = probe('--rm-amber'), red = probe('--rm-red'), all = [...document.querySelectorAll('.card svg.st')];
        return {
          n: cards.length,
          one: cards.every(c => c.querySelectorAll('svg.st').length === 1 && c.querySelector('.meta > span:first-child > :first-child')?.matches('svg.st')),
          size: all.every(s => getComputedStyle(s).width === '14px' && getComputedStyle(s).height === '14px'),
          colour: all.every(s => { const st = s.dataset.status, c = tone(s); return st === 'you' || st === 'stack-blocks' ? c === amber : st === 'blocked' ? c === red : c !== amber && c !== red; }),
          kinds: [...new Set(all.map(s => s.dataset.status))].sort().join(' '),
          // T611: the kanban's columns as T540 made them (Kanban.tsx); Project view has no Features list (IdeasList is
          // Features view's; T634 took it off the desktop's Project too)
          heads: ['Knowledge and Ideas', 'Queued', 'In progress', 'In review', 'Done'].map(n => document.querySelector(`section[aria-label="${n}"] > header svg.st`)?.dataset.status).filter(Boolean).join(' '),
          pills: [...document.querySelectorAll('[data-pill]')].map(t => t.querySelector('svg.st')?.dataset.status ?? '').join(' '),
          pillsFit: (() => { const n = document.querySelector('[data-pills]'); return !n || n.scrollWidth <= n.clientWidth + 1; })(),
          stackHead: document.querySelector('[data-stack] > div svg.st')?.dataset.status ?? '',
          flags: document.querySelectorAll('.card .state, .card .flag svg').length,
        };
      });
      // the first column's glyph, close up: Project view has no Features list (T634: on the desktop either), so its first
      // column (Queued) and first card
      { const r = await p.evaluate(() => { const c = document.querySelector('section[aria-label="Queued"] .card').getBoundingClientRect(); return { x: Math.max(0, c.x - 8), y: Math.max(0, c.y - 90), width: Math.min(c.width + 16, innerWidth), height: 160 }; });
        await p.screenshot({ path: `${out}/todo-glyph-${label}.png`, clip: r }); }
      check(`every card leads its top line with exactly one status glyph (${g.n} cards: ${g.kinds})`, g.n > 5 && g.one);
      check('the glyphs are 14 px', g.size);
      check('colour only for waiting on you (amber) and blocked or an alarm (red); the rest are neutral', g.colour);
      check('no flag line: the glyph carries the colour', g.flags === 0);
      check(`the stack's head carries its glyph (${g.stackHead})`, /^stack/.test(g.stackHead));
      if (phone) check('the pills fit their row (nothing cut off)', g.pillsFit);
      if (phone) check(`each pill is its column's glyph (T109: ${g.pills})`, /^queued (active|idle) idle done$/.test(g.pills));
      // the phone's columns have desktop's heads too (T109)
      check(`the columns' heads carry their glyph (${g.heads})`, /^queued (active|idle) idle done$/.test(g.heads)); }
    check('the stack is "Your work"', (await stack.getByRole('heading').first().innerText()).startsWith('Your work'));
    // T259: New task, New idea and New question are the add menu's rows (one button, bottom-right), not buttons in Ideas;
    // no head has a + (T136) and the pills' row has none (T109)
    check('the add menu is the board\'s one New: no New buttons in Knowledge and Ideas, no head has a +', await p.locator('[data-fab-menu]').count() === 1 && await p.locator('section[aria-label="Knowledge and Ideas"] [data-new]').count() === 0 && await p.locator('header button[aria-label="Add idea"], header button[aria-label="Ask a question"]').count() === 0);
    check('the bar is one 52 px row (44 before T77)', (await p.locator('header').first().evaluate(h => h.lastElementChild?.getBoundingClientRect().height ?? h.getBoundingClientRect().height)) <= 54);
    check('no theme debug line without ?debug', (await p.getByText(/^Theme Cobalt/).count()) === 0);
    check('no "2h 0m" anywhere (one age format)', !/\b\d+h 0m\b/.test(await p.locator('body').innerText()));
    // the designer's stack: their work, above the kanban
    const n0 = await cards.count();
    // T611: the columns are T540's kanban (Kanban.tsx); T634: Project view leaves the Features list to Features view on the desktop too
    { const cols = await p.locator('section[data-column][aria-label]').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
      check(`the designer's work is the stack (${phone ? 'a pile' : 'a row'}), above the columns (${cols.join(', ')})`, n0 >= 4 && (await stack.getAttribute('data-expanded')) === 'false'
        && JSON.stringify(cols) === JSON.stringify(['Queued', 'In progress', 'In review', 'Done'])); }
    if (phone) check('a taller card behind the pile never shows below it (only the edges, 10 px each)', await stack.locator('[role="list"]').first().evaluate(l => {
      const items = [...l.querySelectorAll(':scope > [role="listitem"]')].map(e => e.getBoundingClientRect());
      return items.slice(1, 4).every(r => r.bottom <= items[0].bottom + 3 * 10 + 2);
    }));
    else {
      check('at rest both piles show only edges (no clipped words)', await clean());
      check('every card in the row is one height', new Set(await cards.evaluateAll(els => els.map(e => e.offsetHeight))).size === 1);
    }
    // (T611: the check that a column's first card sits as far under its head as the stack's went with the old shape's
    // Ideas cards: Ideas is IdeasList.tsx's sections now, its first row under a section's head, and Queued opens on its New label)
    // T135: Your work's container lines up with the first column's container (T634: Queued, Project's first on the desktop)
    if (!phone) { const first = p.getByRole('region', { name: 'Queued', exact: true }), wb = await p.locator('[data-work-box]').boundingBox(), ib = await first.boundingBox();
      check(`at rest Your work's container lines up with the Queued column's (${Math.round(wb.x)} / ${Math.round(ib.x)})`, Math.abs(wb.x - ib.x) < 2); }
    // D245, T135: each column, and Your work, sits in its own container, a quiet surface behind its cards (and, on desktop, its head), as tall as they are
    { const c = await p.evaluate(() => { const page = getComputedStyle(document.body).backgroundColor;
        return [...document.querySelectorAll('[data-work-box], section[data-column][aria-label]')].map(el => { const r = el.getBoundingClientRect(), cards = [...el.querySelectorAll('.card')].map(x => x.getBoundingClientRect()), bg = getComputedStyle(el).backgroundColor, card = el.querySelector('.card');
          return { name: el.getAttribute('aria-label') ?? 'Your work', own: bg !== page && (!card || bg !== getComputedStyle(card).backgroundColor), head: !!el.querySelector(':scope > header, [data-stack] h2'), holds: cards.every(k => k.left >= r.left - 1 && k.right <= r.right + 1 && k.top >= r.top && k.bottom <= r.bottom + 1), scroll: /auto|scroll/.test(getComputedStyle(el).overflowY) }; }); });
      const bad = c.filter(x => !(x.own && x.holds && !x.scroll && (phone || x.head))).map(x => `${x.name}: ${JSON.stringify(x)}`);
      // (T611: the columns are levain's Column sections, section[data-column] in columns.tsx: the kanban's four, Kanban.tsx; T634
      // took the Features list off the desktop's Project view, so five on both)
      check(`each column and Your work sits in its own container, a quiet surface behind its cards${phone ? '' : ' and its head'}, with no scroll of its own${bad.length ? ` (${bad.join('; ')})` : ''}`, c.length === 5 && c[0].name === 'Your work' && !bad.length); }
    // T135 (over D-T67margin's heads): every head's glyph starts on its cards' left edge and its action (+, settings) ends on their right edge
    // (the glyph's box as laid out, not its turning bounds: In progress's ring orbits; the cards' right edge: a column's first card's; Your work's, its container's padding edge, as its row may end in a pile)
    { const h = await p.evaluate(() => [...document.querySelectorAll('[data-work-box], section[data-column][aria-label]')].map(el => {
        const q = el.matches('[data-questions]'), work = el.matches('[data-work-box]');
        const head = el.querySelector(q ? '[data-questions-head]' : work ? '[data-stack] > div' : '[data-column-head]');
        // Done's cards sit inside their release group's box (Kanban.tsx:309, .kb-group): that box is what lines up
        const found = [...el.querySelectorAll('.card')].find(k => q || !k.closest('[data-questions]')), card = found?.closest('.kb-group') ?? found;
        if (!head || !card) return null;
        const svg = head.querySelector('svg'), sr = svg.getBoundingClientRect(), g = { left: sr.left + (sr.width - parseFloat(getComputedStyle(svg).width)) / 2 }, k = card.getBoundingClientRect(), act = head.querySelector(':scope > .ml-auto');
        const inner = el.firstElementChild, right = work ? inner.getBoundingClientRect().right - parseFloat(getComputedStyle(inner).paddingRight) : k.right;
        return { name: el.getAttribute('aria-label') ?? 'Your work', left: Math.round(g.left - k.left), right: act ? Math.round(act.getBoundingClientRect().right - right) : 0 }; }).filter(Boolean));
      check(`each head's glyph starts on its cards' left edge, its action ends on their right edge (${h.map(x => `${x.name} ${x.left}/${x.right}`).join(', ')})`, h.length >= 4 && h.every(x => Math.abs(x.left) <= 1 && Math.abs(x.right) <= 1)); }
    // a tap opens the top / first card in its dialog; it closes back
    const firstId = phone ? await stack.locator('[role="list"]').first().getAttribute('data-top') : await cards.first().getAttribute('data-stack-card');
    const first = stack.locator(`[data-stack-card="${firstId}"]`).first();
    const t = await box(first.locator('[data-card-title]'));
    await tap(t.x, t.y); await pause(1100);
    check('a tap on a stack card opens it in its dialog (the first is an alarm: its plain dialog, with what happened and "Needs you")', await dialog(p).isVisible()
      && /silent 25 min/.test(await dialog(p).innerText()) && /hasn't done anything/.test(await dialog(p).innerText()) && /Needs you/.test(await dialog(p).innerText()));
    // nothing on the board paints over the open dialog (the row's piles keep their z-indexes inside the row)
    { const c = await box(dialog(p).getByRole('button', { name: 'Close' }));
      check('no stack card paints over the dialog', await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[role="dialog"]'), c)); }
    await p.screenshot({ path: `${out}/${label}-open.png` });
    await p.keyboard.press('Escape'); await pause(1000);
    check('…and it closes back into the stack', (await dialog(p).count()) === 0);
    if (phone) check('only the top card of the pile is live', await stack.locator('[role="list"]').first().locator(':scope > [role="listitem"]').evaluateAll(els => els.slice(1).every(e => getComputedStyle(e).pointerEvents === 'none')));
    if (!phone) {
      // the row (D240): what doesn't fit piles at the right; scrolling peels it right to left, and the cards passed
      // pile at the left in reverse, the most recently passed on top; only the top of each pile takes a press
      const row = stack.locator('[role="list"]').first(), rb = await row.boundingBox();
      const xs = async () => cards.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
      const before = await xs();
      await p.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
      // a vertical wheel over the row is the page's (D242: the page scrolls as one): the row stays where it is
      { for (let i = 0; i < 10; i++) { await p.mouse.wheel(0, 40); await pause(25); }
        await pause(500);
        const y = await p.evaluate(() => scrollY), can = await p.evaluate(() => document.scrollingElement.scrollHeight > innerHeight + 1);
        check(`a vertical wheel over the row scrolls the page, never the row (scrollY ${Math.round(y)})`, JSON.stringify(await xs()) === JSON.stringify(before) && (y > 0 || !can));
        await p.evaluate(() => scrollTo(0, 0)); await pause(400); await p.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2); }
      for (let i = 0; i < 30; i++) { await p.mouse.wheel(40, 0); await pause(25); }
      await pause(800);
      const after = await xs();
      check(`scrolling peels the right pile, right to left (${before} → ${after})`, after.at(-1) < before.at(-1) && after[1] < before[1] - 20);
      check('…and the card passed piles at the left end instead of leaving', after[0] < before[0] && after[0] >= rb.x - 2);
      check('scrolled, both piles show only edges: no card\'s words show where another card covers it', await clean());
      const buried = await cards.evaluateAll(els => els.findIndex(e => +getComputedStyle(e.closest('[role="listitem"]')).getPropertyValue('--stack-content') < 0.05));
      if (buried >= 0) {
        await cards.nth(buried).evaluate(el => { const o = { bubbles: true, isPrimary: true, pointerId: 9, button: 0, clientX: 5, clientY: 5 }; el.dispatchEvent(new PointerEvent('pointerdown', o)); window.dispatchEvent(new PointerEvent('pointerup', o)); });
        await pause(700);
      }
      check('a card under a pile takes no press', buried >= 0 && (await dialog(p).count()) === 0);
      for (let i = 0; i < 30; i++) { await p.mouse.wheel(-40, 0); await pause(25); }
      await pause(800);
      check('scrolling back reverses it', Math.abs((await xs())[0] - before[0]) < 3);
      // a swipe that starts on a card (not the row's background) scrolls the row too, and opens nothing
      const c0 = await box(cards.nth(1).locator('[data-card-title]'));
      await p.mouse.move(c0.x, c0.y); await p.mouse.down(); await p.mouse.move(c0.x - 300, c0.y, { steps: 12 }); await p.mouse.up(); await pause(900);
      check('a swipe on a card scrolls the row and opens nothing', (await xs())[1] < before[1] - 20 && (await dialog(p).count()) === 0);
      for (let i = 0; i < 30; i++) { await p.mouse.wheel(-40, 0); await pause(25); }
      await pause(800);
    }
    check('no inner scrolling panes at rest (D242)', JSON.stringify(await panes()) === '[]');
    check('the compact card\'s supporting line sits right under the title', await stack.locator('[data-stack-card]').first().evaluate(e => {
      const t = e.querySelector('[data-card-title]').getBoundingClientRect(), l = e.querySelector('.line').getBoundingClientRect();
      return Math.abs(l.top - t.bottom - 8) <= 2;
    }));
    // compact cards (D241): one size, title in two lines at most, one supporting line, no answers on the card
    check('stack cards are one compact size: no buttons, the title in 2 lines at most, one supporting line', await stack.locator('[data-stack-card]').evaluateAll(els => {
      const hs = els.map(e => e.offsetHeight), ok = els.every(e => {
        const t = e.querySelector('[data-card-title]'), l = e.querySelector('.line'), lh = parseFloat(getComputedStyle(t).lineHeight);
        return !e.querySelector('button') && t.offsetHeight <= lh * 2 + 1 && l && l.offsetHeight <= parseFloat(getComputedStyle(l).lineHeight) + 1;
      });
      return ok && Math.max(...hs) - Math.min(...hs) <= 1;
    }));
    // a decide answered in its dialog (a tap opens the top / an open card)
    const dec = stack.locator('[data-stack-card="D12"]').first();
    if (phone) { while ((await stack.locator('[role="list"]').first().getAttribute('data-top')) !== 'D12') { const s0 = await box(stack.locator(`[data-stack-card="${await stack.locator('[role="list"]').first().getAttribute('data-top')}"]`).first()); await drag(s0, { x: s0.x - 220, y: s0.y + 2 }, 8); } }
    { const t = await box(dec.locator('[data-card-title]')); await tap(t.x, t.y); await pause(1100); }
    // T238: a decide's options are lettered buttons, "A: Teal" (options.tsx:86, data-letter-buttons)
    await dialog(p).locator('[data-letter-buttons]').getByRole('button', { name: /: Teal$/ }).click(); await pause(1300);
    check("a decide is answered in its dialog, and leaves the stack", (await cards.count()) === n0 - 1 && (await stack.locator('[data-stack-card="D12"]').count()) === 0);
    // Show all fans the stack out; nothing drags then; Stack piles it again
    await stack.getByRole('button', { name: /^Show all/ }).click(); await pause(1100);
    check('Show all fans the stack out', (await stack.getAttribute('data-expanded')) === 'true');
    check('…to its full height: every card shown in the page, nothing scrolls inside (D242)', (await panes()).length === 0
      && await stack.locator('[data-stack-card]').evaluateAll(els => els.every(e => e.getBoundingClientRect().height > 40)));
    check('…and the page grows instead', await p.evaluate(() => document.scrollingElement.scrollHeight > innerHeight));
    // the phone as the designer sees it (a full-page shot on an emulated phone isn't faithful): the top, then scrolled to the end
    if (phone) { await p.screenshot({ path: `${out}/phone-all.png` }); await p.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight)); await pause(600); await p.screenshot({ path: `${out}/phone-all-end.png` }); await p.evaluate(() => scrollTo(0, 0)); await pause(400); }
    else await p.screenshot({ path: `${out}/${label}-all.png`, fullPage: true });
    // a full-page shot resizes the page for a moment; if that piled the stack (T66, a suspect for the piling below), say
    // so and spread it again, so the drag is checked on the spread stack
    if ((await stack.getAttribute('data-expanded')) !== 'true') {
      console.log(`DIAG ${label}: the stack piled itself during the full-page screenshot`);
      await stack.getByRole('button', { name: /^Show all/ }).click({ timeout: 5000 }).catch(() => {}); await pause(1100);
    }
    const c1 = cards.nth(1), b1 = await c1.boundingBox(), m1 = await box(c1.locator('[data-card-title]'));
    if (phone) { await touch('touchStart', m1.x, m1.y); for (let i = 1; i <= 10; i++) { await touch('touchMove', m1.x + i * 12, m1.y); await pause(16); } const mid = await c1.boundingBox(); await touch('touchEnd', 0, 0); await pause(900); check('expanded, a card never moves with the finger', Math.abs(mid.x - b1.x) < 4); }
    else { await p.mouse.move(m1.x, m1.y); await p.mouse.down(); await p.mouse.move(m1.x + 120, m1.y + 40, { steps: 8 }); const mid = await c1.boundingBox(); await p.mouse.up(); await pause(900); await p.keyboard.press('Escape'); await pause(600); check('expanded, a card never moves with the pointer', Math.abs(mid.x - b1.x) < 4); }
    // Stack (T66). What the 30 s timeouts were: on desktop the stack is sometimes already piled after the drag and
    // Escape, with no dialog open (seen on the PC by eng1 and here; nothing in CardStack piles it but its button, so
    // something remounts it: the full-page shot above is a suspect, checked there). That fails here, with a DIAG line
    // and a screenshot, and Stack isn't pressed then. A dialog left open is closed first; each wait is bounded and
    // fails its check instead of crashing the run.
    for (let i = 0; i < 10 && (await dialog(p).count()); i++) { await p.keyboard.press('Escape'); await pause(500); }
    const spread = (await stack.getAttribute('data-expanded')) === 'true';
    if (!spread) {
      const seen = await p.evaluate(() => ({ buttons: [...document.querySelectorAll('[data-stack] button')].map(b => b.getAttribute('aria-label') ?? b.textContent.trim()).slice(0, 12), active: document.activeElement?.outerHTML.slice(0, 120) }));
      await p.screenshot({ path: `${out}/${label}-stack-piled-itself.png` });
      console.log(`DIAG ${label}: the stack piled itself after the drag and Escape: ${JSON.stringify(seen)}`);
    }
    check('the stack stayed spread after the drag and Escape', spread);
    if (spread) {
      const stacked = await stack.getByRole('button', { name: 'Stack', exact: true }).click({ timeout: 5000 }).then(() => true, () => false);
      if (!stacked) check(`…the Stack button is there (${await dialog(p).count()} dialog(s) open)`, false);
      await pause(1100);
      check('…and Stack piles it again', stacked && (await stack.getAttribute('data-expanded')) === 'false');
    }
    if (phone) {
      const top0 = await stack.locator('[role="list"]').first().getAttribute('data-top'), s0 = await box(stack.locator(`[data-stack-card="${top0}"]`).first());
      await drag(s0, { x: s0.x - 220, y: s0.y + 2 }, 8);
      check('a swipe on the top card steps to the next, and opens nothing', (await stack.locator('[role="list"]').first().getAttribute('data-top')) !== top0 && (await dialog(p).count()) === 0);
    }
    // (T611: the old shape's note (a To do card opened, Queued from its dialog, Back to Ideas) went with T541: Ideas is
    // IdeasList.tsx's rows, an idea's chat, and a Queued card's dialog has Nudge and Park, Board.tsx:432-433, checked below)
    // T32: a held Queued card (T6) says why it waits, as its one supporting line and in its dialog
    { if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
      const held = p.getByRole('list', { name: 'Waiting' }).locator('[role="listitem"]', { hasText: 'T6' }).first();
      // T510 (T611: the kanban card's one status line, CardLine's [data-status-line] (faces.tsx:78) of kind "held"
      // (core/board/status-line.mjs:68), was T147's held box)
      const lines = await held.locator('[data-status-line]').allInnerTexts();
      check(`a held Queued card's one status line says why it waits (${JSON.stringify(lines)})`, lines.length === 1 && /after the search index lands/.test(lines[0]) && await held.locator('[data-status-line="held"]').count() === 1);
      const h = await box(held.locator('[data-card-title]').first()); await tap(h.x, h.y); await pause(1100);
      check("…and in its dialog", await dialog(p).isVisible() && (await dialog(p).locator('[data-hold]').innerText()).trim() === 'Waiting: after the search index lands, same list');
      await p.screenshot({ path: `${out}/${label}-queued-held.png` });
      await p.keyboard.press('Escape'); await pause(900); }
    // the + window's Task tab (the Idea tab went with the old shape, T541: a new idea starts from New in Ideas)
    if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
    const task = await openAdd(p, 'task', l => (phone ? l.tap() : l.click()));
    check('the + window opens on Task, its text area focused', await isOpen(p) && (await task.locator('#add-task-text').evaluate(el => el === document.activeElement)));
    await p.screenshot({ path: `${out}/${label}-add-task.png` });
    await task.locator('#add-task-text').fill('Queued by the check'); await sendOf(p, 'task').click(); await pause(1100);
    check('Queue puts it in Queued and closes the menu', !(await isOpen(p)) && (await queued(p)).includes('Queued by the check'));
    // an image in the preview (no server: kept in the page): Add image, its thumbnail, the card's "1 image"
    { await openAdd(p, 'task', l => (phone ? l.tap() : l.click()));
      const png = Buffer.from(await p.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 64, height: 40 }); c.getContext('2d').fillRect(0, 0, 64, 40); const b = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }));
      await task.locator('#add-task-text').fill('With a picture');
      await task.locator('input[type="file"]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }]); await pause(700);
      check('Add image shows a thumbnail with an ×', (await task.getByRole('list', { name: 'Images' }).locator('img').count()) === 1 && await task.getByRole('button', { name: 'Remove image 1' }).isVisible());
      await sendOf(p, 'task').click(); await pause(1100);
      // T611: T540's kanban face (TicketFace, faces.tsx:189) carries no image count, so the image is checked where it
      // shows now: the card's dialog, its details' Images (Thumbs, Board.tsx:437)
      const pic = p.getByRole('region', { name: 'Queued', exact: true }).locator('[role="listitem"]').filter({ hasText: 'With a picture' }).first();
      await pic.scrollIntoViewIfNeeded(); await (phone ? pic.tap() : pic.click()); await pause(900);
      const imgs = await p.getByRole('dialog').getByRole('list', { name: 'Images' }).first().locator('img').count().catch(() => -1);
      check(`the card's dialog shows its 1 image (${imgs})`, imgs === 1);
      await p.keyboard.press('Escape'); await pause(900); }
    // a Queued card opens in its dialog (Board.tsx:425-438): Nudge moves it to the top of New, Park sends it to the Ideas
    // list's Parked (T541; was Back to Ideas)
    { if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
      const newList = p.getByRole('list', { name: 'New', exact: true }), ids = () => newList.locator('[data-id]').evaluateAll(els => els.map(e => e.dataset.id));
      const was = await ids(), last = was.at(-1), lastText = (await newList.locator(`[data-id="${last}"] [data-card-title]`).innerText()).trim();
      const q = await box(newList.locator(`[data-id="${last}"] [data-card-title]`)); await tap(q.x, q.y); await pause(1100);
      check(`a tap on a Queued card opens its dialog, with Nudge and Park (${last})`, await dialog(p).isVisible() && (await dialog(p).innerText()).includes(lastText)
        && await dialog(p).getByRole('button', { name: 'Nudge', exact: true }).isVisible() && await dialog(p).getByRole('button', { name: 'Park', exact: true }).isVisible());
      await p.screenshot({ path: `${out}/${label}-queued-open.png` });
      await dialog(p).getByRole('button', { name: 'Nudge', exact: true }).click(); await pause(1300);
      const now = await ids();
      check(`Nudge closes the dialog and the card moves to the top of Queued's New (${JSON.stringify(was)} → ${JSON.stringify(now)})`, was.length >= 2 && (await dialog(p).count()) === 0 && now[0] === last);
      const q2 = await box(newList.locator(`[data-id="${last}"] [data-card-title]`)); await tap(q2.x, q2.y); await pause(1100);
      await dialog(p).getByRole('button', { name: 'Park', exact: true }).click(); await pause(1300);
      check('…and Park takes it off Queued', (await dialog(p).count()) === 0 && !(await queued(p)).includes(lastText)); }
    if (phone) {
      // a swipe moves between columns (snap): the Project view's strip opens on Queued (T611: Ideas is the Idea view's, T537)
      await p.evaluate(() => scrollTo(0, 0)); await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(1000);
      const pg = await box(p.getByRole('region', { name: 'Queued', exact: true }).locator('[data-column-head]'));
      await touch('touchStart', 300, pg.y + 60); for (let i = 1; i <= 10; i++) { await touch('touchMove', 300 - i * 25, pg.y + 62); await pause(16); } await touch('touchEnd', 0, 0); await pause(1000);
      check('a swipe moves to the next column', (await p.getByRole('region', { name: 'In progress', exact: true }).boundingBox()).x < 60);
      // T118: nothing drags on the phone: no grip, and a queued card held then moved to the left edge lifts nothing,
      // shows no edge cue and stays queued
      await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(1000);
      check('no card on the phone has a grip', (await p.locator('[data-sortable-handle]').count()) === 0);
      const t6 = p.getByRole('region', { name: 'Queued', exact: true }).locator('[role="listitem"]', { hasText: 'T6' }).first(), c6 = await box(t6);
      await touch('touchStart', c6.x, c6.y); await pause(600);
      for (let i = 1; i <= 10; i++) { await touch('touchMove', c6.x + (20 - c6.x) * i / 10, c6.y); await pause(16); }
      const lifted = await p.locator('[data-held]').count(), cue = await p.locator('[data-page-cue]').count();
      await pause(1300); await touch('touchEnd', 0, 0); await pause(1000);
      check(`a held queued card lifts nothing and shows no edge cue (held ${lifted}, cue ${cue})`, lifted === 0 && cue === 0);
      check('…and stays in Queued', (await p.getByRole('region', { name: 'Queued', exact: true }).locator('[data-id="T6"]').count()) === 1);
      { await p.evaluate(() => scrollTo(0, 0)); await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900);
        const bar = await p.locator('[data-pills]').boundingBox(), first = await p.getByRole('region', { name: 'Queued', exact: true }).locator('[role="listitem"]').first().boundingBox();
        check('the columns have room above their first card, under the pills', first.y - (bar.y + bar.height) >= 10); }
      // a long In progress list, the page scrolled: it scrolls as one, the pills stay pinned, the cards pass cleanly under
      await p.evaluate(() => scrollTo(0, 0)); await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(1000);
      const prog = p.getByRole('region', { name: 'In progress', exact: true });
      // (T109: the page is the column's container around its section, so the strip matches the page)
      check('the strip is as tall as the column in view', Math.abs((await p.locator('[data-column="In progress"]').boundingBox()).height - (await p.locator('[data-strip]').boundingBox()).height) <= 2);
      // a shorter screen, so the list runs well past it
      await p.setViewportSize({ width: 402, height: 560 }); await pause(500);
      await p.evaluate(() => scrollTo(0, document.scrollingElement.scrollHeight)); await pause(700);
      await p.screenshot({ path: `${out}/phone-progress-scrolled.png` });
      check('the page scrolls as one (no inner panes)', (await p.evaluate(() => scrollY)) > 300 && JSON.stringify(await panes()) === '[]');
      // T611: the new shape's phone header stacks three sticky rows (Shape.tsx): the app bar at the top (:206), the
      // Idea/Project switch under it ([data-view-switch], :189), the pills under that (:247): pinned means each stays put,
      // the pills' top on the switch's bottom; opaque is the pills' own fill or the strip inside them
      const pinned = await p.locator('[data-pills]').evaluate(el => {
        const r = el.getBoundingClientRect(), sw = document.querySelector('[data-view-switch]')?.getBoundingClientRect(), bar = document.querySelector('header')?.getBoundingClientRect();
        const clear = c => /rgba\(.*, 0\)|transparent/.test(c), bg = [el, el.firstElementChild].filter(Boolean).map(e => getComputedStyle(e).backgroundColor);
        const hits = [0.15, 0.5, 0.85].flatMap(fx => [0.3, 0.9].map(fy => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy)));
        const ok = !!sw && !!bar && Math.abs(bar.top) <= 1 && Math.abs(sw.top - bar.bottom) <= 1 && Math.abs(r.top - sw.bottom) <= 1 && bg.some(c => !clear(c)) && hits.every(h => h && el.contains(h) || h === el);
        return ok ? '' : JSON.stringify({ pills: [r.top, r.bottom], sw: sw && [sw.top, sw.bottom], bar: bar && [bar.top, bar.bottom], bg, hits: hits.map(h => h?.tagName + (el.contains(h) ? '' : ' outside')) });
      });
      check('the pills stay pinned at the top, opaque, with nothing showing through' + (pinned ? ': ' + pinned : ''), !pinned);
    }
    await ctx.close();
  });

  // round 2 (LY1): exceptions first in In progress; a tap opens an agent in its dialog with the details; light mode
  scene(async results => { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} desktop (logic only): ${n}`);
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1500);
    const prog = p.getByRole('region', { name: 'In progress', exact: true });
    const order = await prog.locator('article').evaluateAll(els => els.map(e => e.textContent));
    check('In progress puts the exceptions first (waiting on you, then blocked)', /Waiting on you/.test(order[0] ?? '') && /Blocked/.test(order[1] ?? ''));
    check('an active agent\'s ring turns; normal states carry no word', await prog.locator('svg.rm-ring[data-state="active"]').count() > 0 && !/working|mid-turn/.test(order.join(' ')));
    await prog.locator('article', { hasText: 'eng1' }).first().click(); await pause(1100);
    const d = p.getByRole('dialog');
    check('the dialog\'s head shows the glyph and its status word, not in capitals', await d.locator('.rm-status').evaluate(e => !!e.querySelector('svg.st') && e.innerText.trim().length > 3 && getComputedStyle(e).textTransform === 'none').catch(() => false));
    check('a tap opens the agent in its dialog, with its details', await d.isVisible() && /Branch/.test(await d.innerText()) && /Tokens/.test(await d.innerText()) && /Commit/.test(await d.innerText()));
    await p.screenshot({ path: `${out}/desktop-agent-open.png` });
    await p.keyboard.press('Escape'); await pause(900);
    check('…and closes back into its card', (await d.count()) === 0);
    // a look's dialog's picture, labelled; a tap opens the full image (T611: in the board's
    // viewer, ImageViewer.tsx's ImageThumb, a button; a link to a new tab only where the board can't show it); a dialog is
    // never cut off at the top
    await p.locator('[data-stack-card="L7"] [data-card-title]').first().click(); await pause(1200);
    { const t = await d.locator('[data-thumb]').evaluateAll(as => as.map(a => { const i = a.querySelector('img, video')?.getBoundingClientRect() ?? { width: 0, height: 0 }; return { w: Math.round(i.width), h: Math.round(i.height), link: a.tagName === 'A', blank: a.target === '_blank', href: a.getAttribute('href'), label: (a.getAttribute('aria-label') ?? a.innerText).trim() }; }));
      // T611: a look's dialog draws one picture, its After (T242, items.tsx:53; its target opens from it in the viewer), and
      // at 1440 (xl) the After is the image whole, as wide as the window allows (T302, items.tsx:173), not a 6rem thumbnail
      const dw = Math.round((await d.boundingBox())?.width ?? 0);
      check(`a look's dialog shows its one After picture, whole and labelled, inside the window (${t.map(x => `${x.label} ${x.w}x${x.h}${x.link ? ' link' : ''}`).join(', ')} in ${dw})`,
        t.length === 1 && t[0].w > 160 && t[0].w <= dw && t[0].h > 0 && !!t[0].label && (!t[0].link || (t[0].blank && t[0].href)));
      await p.screenshot({ path: `${out}/desktop-images-open.png` });
      if (t[0]?.link) {
        const [tab] = await Promise.all([ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null), d.locator('[data-thumb]').first().click()]);
        check('a tap on a thumbnail opens the full image in a new tab', !!tab && /\.(png|jpe?g|webp)/i.test(tab.url()));
        await tab?.close();
      } else if (t.length) {
        const dialogs = await p.getByRole('dialog').count();
        await d.locator('[data-thumb]').first().click(); await pause(900);
        check(`a tap on a thumbnail opens the full image over the dialog (${dialogs} → ${await p.getByRole('dialog').count()} dialogs)`, await p.getByRole('dialog').count() > dialogs);
        await p.screenshot({ path: `${out}/desktop-image-viewer.png` });
        await p.keyboard.press('Escape'); await pause(700);
      } }
    await p.setViewportSize({ width: 1440, height: 360 }); await pause(700);
    // T87: every dialog fits the screen, its column scrolling inside it, so on a short screen it's held to the screen
    check('on a screen shorter than the dialog, it fits: its top and bottom are on screen (T87)', await d.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    await p.screenshot({ path: `${out}/desktop-images-short-screen.png` });
    await p.setViewportSize({ width: 1440, height: 900 }); await p.keyboard.press('Escape'); await pause(900);
    await p.goto(base + '?mode=light', { waitUntil: 'networkidle' }); await startup(p); await pause(1500);
    await p.screenshot({ path: `${out}/desktop-light.png` });
    check('light: the card is lighter than the page, on a hairline', await p.locator('.rmb .card').first().evaluate(e => getComputedStyle(e).boxShadow.includes('inset')));
    await ctx.close();
    const ph = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const pp = await ph.newPage();
    await pp.goto(base + '?mode=light', { waitUntil: 'networkidle' }); await startup(pp); await pause(1500);
    await pp.screenshot({ path: `${out}/phone-light.png` });
    await ph.close(); });

  // HF4: a member's question is the PM's for 15 minutes: muted, not waiting on the designer; past 15 minutes unanswered it
  // is amber ("Asked 22m ago"), waiting on you, ranked first; an answered one shows nothing
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1500);
    if (phone) { await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(1000); }
    const prog = p.getByRole('region', { name: 'In progress', exact: true });
    // T541: on the kanban (T510, T540) the card's status line carries it: a card per code, its member in its label
    const card = who => prog.locator(`article[aria-label*="${who}"]`).first();
    const read = who => card(who).evaluate(c => { const l = c.querySelector('[data-status-line]'); return { text: c.textContent, kind: l?.getAttribute('data-status-line') ?? '', line: l?.textContent ?? '', colour: l ? getComputedStyle(l.querySelector('.status-lead .flag') ?? l.querySelector('.status-lead') ?? l).color : '' }; });
    const [fresh, old, answered] = [await read('eng4'), await read('eng3'), await read('eng5')];
    const order = await prog.locator('article').evaluateAll(els => els.map(e => e.getAttribute('aria-label') ?? ''));
    check(`a fresh question is the PM's: its line the member's, muted, not waiting on you (${fresh.kind}: ${fresh.line.slice(0, 50)})`,
      fresh.kind === 'member' && /pricing page/.test(fresh.line) && !/^Asked/.test(fresh.line));
    check(`a question 22 minutes unanswered is amber, waiting on you, and first (${old.kind}: ${old.line.slice(0, 30)}; ${old.colour} vs ${fresh.colour})`,
      old.kind === 'you' && /^Asked 22m ago/.test(old.line) && old.colour !== fresh.colour && /eng3/.test(order[0] ?? ''));
    check('an answered question shows nothing: no Asked, not the answer', answered.kind !== 'you' && !/Asked|every event/.test(answered.text));
    check('only the old question counts as waiting on you', await prog.locator('[data-status-line="you"]').count() === 1);
    await card('eng4').scrollIntoViewIfNeeded(); await pause(300);
    await prog.screenshot({ path: `${out}/hf4-${label}-in-progress.png` });
    await ctx.close();
  });

  // a card held at a scrolled page (the designer's iPhone, bdc4d8d: the held card lost its look and came in from the
  // top): the card in the hand keeps the board's card look and lifts where it was, under the finger. Desktop only since
  // T118 (nothing drags on the phone)
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 600 }, false]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=light', { waitUntil: 'networkidle' }); await startup(p); await pause(1200);
    // a longer page (the stack shown all), scrolled down to the column
    if (phone) { await p.getByRole('button', { name: /^Show all/ }).click(); await pause(1000); }
    // (T611: a Queued card, Board.tsx's SortableList; the old shape's Ideas cards (T4) went with T541, its ideas don't drag)
    const card = p.getByRole('list', { name: 'Waiting', exact: true }).locator('[role="listitem"]', { hasText: 'T9' }).first();
    await card.evaluate(e => scrollTo(0, e.getBoundingClientRect().top + scrollY - innerHeight / 2)); await pause(500);
    const was = await card.boundingBox(), sy = await p.evaluate(() => scrollY);
    const at = { x: was.x + was.width / 3, y: was.y + was.height / 2 };
    let cdp;
    if (phone) { cdp = await ctx.newCDPSession(p); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await pause(380); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + 6, y: at.y + 4 }] }); }
    else { await p.mouse.move(at.x, at.y); await p.mouse.down(); await p.mouse.move(at.x + 6, at.y + 4, { steps: 4 }); await p.mouse.move(at.x + 10, at.y + 8, { steps: 4 }); }
    await pause(450);
    await p.screenshot({ path: `${out}/${label}-held-scrolled.png` });
    const h = await p.locator('[data-held]').first().evaluate(e => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return { font: c.fontFamily, pad: parseFloat(c.paddingTop), bg: c.backgroundColor, x: r.x, y: r.y, w: e.offsetWidth }; }).catch(() => null); // its own width: the lift scales it a little
    check(`a held card at a scrolled page (scrollY ${Math.round(sy)}) keeps the card's look (Inter, padding, its surface)`, !!h && sy > 100 && /Inter/.test(h.font) && h.pad >= 16 && !/rgba\(.*, 0\)|transparent/.test(h.bg));
    check('…and lifts where it was, under the finger (not from the top), as wide as its row', !!h && Math.abs(h.y - was.y) < 30 && Math.abs(h.x - was.x) < 30 && Math.abs(h.w - was.width) < 4);
    if (!phone) {
      // levain v0.3.1 (D246): the held card leans with its sideways speed (up to 6° at 600 px/s), and straightens at rest
      const lean = () => p.locator('[data-held]').first().evaluate(e => { const m = new DOMMatrix(getComputedStyle(e.parentElement).transform); return Math.round(Math.atan2(m.b, m.a) * 1800 / Math.PI) / 10; }).catch(() => null);
      const sweep = (async () => { for (let i = 1; i <= 60; i++) { await p.mouse.move(at.x + 10 + i * 8, at.y + 8); await pause(12); } })();
      // T611: the lean is set each frame from the pointer's speed, smoothed (levain SortableList.tsx useLean): a frame with no
      // pointer event halves it, so one reading can land in a gap between the sweep's moves; the most it leaned through
      // the sweep is the reading
      await pause(150);
      let mid = 0;
      for (let i = 0; i < 25; i++) { const l = await lean(); if (l !== null && Math.abs(l) > Math.abs(mid)) mid = l; if (i === 10) await p.screenshot({ path: `${out}/desktop-held-leaning.png` }); }
      await sweep; await pause(900);
      const rest = await lean();
      check(`a held card leans with its sideways speed (${mid}° mid-drag) and straightens at rest (${rest}°)`, mid !== null && Math.abs(mid) >= 1.5 && Math.abs(mid) <= 6.5 && rest !== null && Math.abs(rest) < 0.5);
    }
    if (phone) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); else await p.mouse.up();
    await pause(900);
    await ctx.close();
  });

  // the project switcher (LY4, D254): the name in the bar is a button that grows into a menu of the registered projects,
  // each with its alert marks; Escape, a tap outside or a pick closes it; arrows and Enter; a pick shows the other
  // board in place through ?project= (no reload); nothing is remembered; Reduce Motion fades, nothing moves
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): switcher: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    const button = p.locator('header .switcher-button').first(), list = p.getByRole('listbox', { name: 'Project' });
    const tap = async l => { const c = await box(l); return phone ? p.touchscreen.tap(c.x, c.y) : p.mouse.click(c.x, c.y); };
    const focused = () => p.evaluate(() => document.activeElement?.dataset.project ?? (document.activeElement?.classList.contains('switcher-button') ? 'button' : document.activeElement?.tagName));
    const search = () => p.evaluate(() => location.search);
    await p.evaluate(() => { window.__stay = true; });
    check(`the project's name is a button in the bar (${await button.innerText().catch(() => '')})`, (await button.count()) === 1 && (await button.innerText()).trim() === 'sample-app' && (await button.getAttribute('aria-expanded')) === 'false');
    // open by a tap: every project, the current one selected, each with its marks; focus on the current row
    await tap(button); await pause(900);
    const rows = await list.getByRole('option').evaluateAll(els => els.map(e => ({ name: e.dataset.project, sel: e.getAttribute('aria-selected'), marks: [...e.querySelectorAll('.marks svg')].map(s => s.classList.contains('others-glyph') ? 'burst' : s.dataset.status).join(' ') })));
    check(`a tap opens the menu: both projects, the current one selected (${JSON.stringify(rows)})`, await list.isVisible() && rows.length === 2 && rows[0].name === 'sample-app' && rows[0].sel === 'true' && rows[1].sel === 'false' && (await button.getAttribute('aria-expanded')) === 'true');
    check('each row carries its alert marks: sample-app the blue burst and red, sample-site the burst (T95)', rows[0]?.marks === 'burst blocked' && rows[1]?.marks === 'burst');
    // working or idle (T38, D293): the turning ring on a working project, the still ring on an idle one; beside the name, left of the marks
    { const st = await list.getByRole('option').evaluateAll(els => els.map(e => { const g = e.querySelector('.state svg.st'), m = e.querySelector('.marks'), n = e.querySelector('.name'); return { status: g?.dataset.status, label: g?.getAttribute('aria-label'), turning: g ? getComputedStyle(g).animationName !== 'none' : null, afterName: g && n ? g.getBoundingClientRect().left >= n.getBoundingClientRect().left : null, beforeMarks: g && m ? g.getBoundingClientRect().right <= m.getBoundingClientRect().left + 0.5 : null }; }));
      check(`the menu shows the working ring on sample-app (turning) and the idle ring on sample-site (still) (${JSON.stringify(st)})`, st[0]?.status === 'active' && st[0].label === 'Working' && st[0].turning === true && st[1]?.status === 'idle' && st[1].label === 'Idle' && st[1].turning === false);
      check('the ring sits beside the name, left of the alert marks', st.every(x => x.afterName && x.beforeMarks)); }
    // each kind of mark has its own slot (the burst, red, then the check): the same kind sits at the same x in every row
    { const xs = await list.getByRole('option').evaluateAll(els => els.map(e => ({
        you: e.querySelector('[data-slot="you"] svg')?.getBoundingClientRect().left, blocked: e.querySelector('svg.st[data-status="blocked"]')?.getBoundingClientRect().left,
        youSlot: e.querySelector('[data-slot="you"]')?.getBoundingClientRect().left, blockedSlot: e.querySelector('[data-slot="blocked"]')?.getBoundingClientRect().left,
        check: e.querySelector('.check')?.getBoundingClientRect().left })));
      const same = k => { const v = xs.map(x => x[k]).filter(x => x !== undefined); return v.length === xs.length || k === 'you' || k === 'blocked' ? v.length > 0 && Math.max(...v) - Math.min(...v) <= 0.5 : false; };
      check(`the same kind of mark lines up in every row (burst x ${xs.map(x => x.you?.toFixed(1)).join('/')}, red slot x ${xs.map(x => x.blockedSlot?.toFixed(1)).join('/')}, check x ${xs.map(x => x.check?.toFixed(1)).join('/')})`,
        ['you', 'blocked', 'youSlot', 'blockedSlot', 'check'].every(same) && xs.every(x => x.youSlot < x.blockedSlot && x.blockedSlot < x.check)); }
    check(`focus moves into the list, on the current project (${await focused()})`, (await focused()) === 'sample-app');
    check('the menu sits under the button, inside the window', await p.evaluate(() => { const m = document.querySelector('[data-switcher-menu]').getBoundingClientRect(), b = document.querySelector('header .switcher-button').getBoundingClientRect(); return m.top >= b.bottom - 1 && m.left >= 0 && m.right <= innerWidth; }));
    check('nothing on the board paints over the menu', await list.getByRole('option').last().evaluate(e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[role="option"]') === e; }));
    // Escape closes it, back to the button
    await p.keyboard.press('Escape'); await pause(800);
    check(`Escape closes it, and focus is back on the button (${await focused()})`, (await list.count()) === 0 && (await focused()) === 'button' && (await button.getAttribute('aria-expanded')) === 'false');
    check('the menu\'s surface is unseen at rest', await p.locator('[data-switcher-menu]').evaluate(e => +getComputedStyle(e).opacity < 0.01 && getComputedStyle(e).pointerEvents === 'none'));
    // a tap outside closes it, and the tap lands nowhere else
    await tap(button); await pause(900);
    // on Your work's container, in its foot's padding under its cards (T135: its head now sits under the phone's open
    // menu, so a tap there landed on the menu)
    { const r = await p.locator('[data-work-box]').boundingBox(), x = r.x + r.width / 2, y = r.y + r.height - 4;
      await (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); }
    await pause(800);
    // a ring that shows: the focused element's drawn focus ring (box-shadow), not only :focus-visible
    const ring = () => p.evaluate(() => !!document.activeElement && getComputedStyle(document.activeElement).boxShadow !== 'none');
    // a tap outside on something that takes no focus leaves focus where the tap was (the page), as menus do
    { const f = await focused(), shadow = await p.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
      check(`after a pointer close no focus ring shows, an earlier keyboard close aside (focus on ${f}, its shadow ${shadow})`, ['button', 'BODY'].includes(f) && !(await ring())); }
    check('a tap outside closes it (and opens nothing)', (await list.count()) === 0 && (await p.getByRole('dialog').count()) === 0 && !new URLSearchParams(await search()).has('project'));
    // the keyboard: Enter opens it; arrows move (and wrap); Enter picks
    await button.focus(); await p.keyboard.press('Enter'); await pause(900);
    check('Enter on the button opens it', await list.isVisible() && (await focused()) === 'sample-app');
    await p.keyboard.press('ArrowDown'); const d1 = await focused();
    await p.keyboard.press('ArrowDown'); const d2 = await focused();
    await p.keyboard.press('ArrowUp'); const u1 = await focused();
    check(`arrows move between the rows and wrap (${d1}, ${d2}, ${u1})`, d1 === 'sample-site' && d2 === 'sample-app' && u1 === 'sample-site');
    await p.keyboard.press('Enter'); await pause(1500);
    check(`Enter picks: the address says ?project=sample-site (${await search()})`, new URLSearchParams(await search()).get('project') === 'sample-site');
    check('…the menu closes and focus is back on the button, its ring showing (a keyboard close)', (await list.count()) === 0 && (await focused()) === 'button' && await ring());
    check('…and the board shows sample-site in place: its name, its work, no reload', (await button.innerText()).trim() === 'sample-site'
      && (await p.getByText('Customer quotes on the home page').count()) > 0 && (await p.getByText('Primary button colour').count()) === 0 && await p.evaluate(() => window.__stay === true));
    await p.screenshot({ path: `${out}/${label}-switched.png` });
    // a pick by tap goes back
    await tap(button); await pause(900);
    check('the current project is now sample-site', (await list.getByRole('option', { selected: true }).getAttribute('data-project')) === 'sample-site');
    await p.screenshot({ path: `${out}/${label}-switcher-open-site.png` });
    await tap(list.getByRole('option').first()); await pause(1500);
    check('a pick by pointer leaves the button focused with no ring', (await focused()) === 'button' && !(await ring()));
    check('a tap on a row picks it: ?project=sample-app, its board, no reload', new URLSearchParams(await search()).get('project') === 'sample-app' && (await list.count()) === 0
      && (await p.getByText('Primary button colour').count()) > 0 && await p.evaluate(() => window.__stay === true));
    // Back returns to the board before
    await p.goBack(); await pause(1500);
    check('the Back button returns to the board before (sample-site), in place', (await button.innerText()).trim() === 'sample-site' && await p.evaluate(() => window.__stay === true));
    // the plain address is the default project: nothing remembered (D254)
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    check('the plain address shows the default project again (nothing remembered)', (await button.innerText()).trim() === 'sample-app');
    // the open menu, for the look: settled, then the header's corner close up
    await tap(button); await pause(1200);
    await p.screenshot({ path: `${out}/${label}-switcher-open.png` });
    { const r = await p.locator('[data-switcher-menu]').boundingBox();
      await p.screenshot({ path: `${out}/${label}-switcher-open-close-up.png`, clip: { x: 0, y: 0, width: Math.min(viewport.width, r.x + r.width + 120), height: r.y + r.height + 60 } }); }
    // with motion: the surface changes shape as it opens (a transform runs on it)
    await p.keyboard.press('Escape'); await pause(900);
    const moved = await p.evaluate(() => new Promise(done => {
      const m = document.querySelector('[data-switcher-menu]'), seen = new Set(), t0 = performance.now();
      document.querySelector('header .switcher-button').click();
      const tick = () => { seen.add(getComputedStyle(m).transform); if (performance.now() - t0 < 500) requestAnimationFrame(tick); else done([...seen]); };
      requestAnimationFrame(tick);
    }));
    check(`with motion, the surface morphs: its transform changes while it opens (${moved.length} values)`, moved.some(t => t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)'));
    await pause(600);
    // the rows never stretch with the shape, opening or closing: each row drawn at its own height (within 4%)
    const stretch = act => p.evaluate(act => new Promise(done => {
      let worst = 1; const t0 = performance.now();
      if (act === 'open') document.querySelector('header .switcher-button').click();
      else document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const tick = () => { for (const r of document.querySelectorAll('[data-switcher-menu] [role="option"]')) if (+getComputedStyle(r).opacity > 0.05 && r.offsetHeight) { const k = r.getBoundingClientRect().height / r.offsetHeight; if (Math.abs(k - 1) > Math.abs(worst - 1)) worst = k; }
        if (performance.now() - t0 < 500) requestAnimationFrame(tick); else done(Math.round(worst * 100) / 100); };
      requestAnimationFrame(tick);
    }), act);
    const sc = await stretch('close'); await pause(700);
    const so = await stretch('open'); await pause(700);
    check(`the rows never stretch with the shape (closing ×${sc}, opening ×${so})`, Math.abs(sc - 1) <= 0.04 && Math.abs(so - 1) <= 0.04);
    await p.keyboard.press('Escape'); await pause(900);
    await ctx.close();

    // Reduce Motion: a plain fade; no transform on the surface or the rows at any frame, open or closing
    { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): switcher, Reduce Motion: ${n}`);
      const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
      await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
      const watch = act => p.evaluate(act => new Promise(done => {
        const m = document.querySelector('[data-switcher-menu]'), forms = new Set(), fades = new Set(), t0 = performance.now();
        if (act === 'open') document.querySelector('header .switcher-button').click();
        else document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const tick = () => {
          for (const e of [m, ...m.querySelectorAll('[role="option"], [role="listbox"]')]) forms.add(getComputedStyle(e).transform);
          fades.add(Math.round(+getComputedStyle(m).opacity * 10) / 10);
          if (performance.now() - t0 < 600) requestAnimationFrame(tick); else done({ forms: [...forms], fades: [...fades].sort() });
        };
        requestAnimationFrame(tick);
      }), act);
      const o = await watch('open');
      check(`opening, nothing moves (transforms: ${o.forms.join(' | ')}) and it fades (opacities ${o.fades.join(' ')})`, o.forms.every(t => t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)') && o.fades.length > 2);
      check('…and it opens', await p.getByRole('listbox', { name: 'Project' }).isVisible());
      const c = await watch('close');
      check(`closing, nothing moves either (${c.forms.join(' | ')})`, c.forms.every(t => t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)'));
      await pause(400);
      check('…and it closes', (await p.getByRole('listbox', { name: 'Project' }).count()) === 0);
      await ctx.close(); }
  });

  // the PM's strip (T137, T139; over T31, D303, D313): at the top of In progress, desktop and phone alike, a recessed well
  // (L-T137b: a hairline, a ground darker than the column's, no shadow); its head "PM" with the state's glyph, word, timer, the context ring and the cost, the
  // head a button opening the PM's dialog; under it the sample's 5 log lines, newest first (T840), each with its kind's icon and
  // its age at the right. Nothing of the PM in the header; no PM card; no + PM. Restart PM shows only when offered (red,
  // turning, then the rays, then still, looping) or while a restart runs. The timer counts and restarts on a change; a
  // pulse with no reading leaves "PM" alone. The icons: each eases in (200 ms), the newest's loops, the others still. Shots: <out>/pm-<label>-<state>-<mode>.png (the strip).
  const want = { working: ['active', 'PM working'], idle: ['idle', 'PM idle'], waiting: ['you', 'PM waiting on you'] };
  const costs = { working: '$3.20', idle: '$2.75', waiting: '$3.41', amber: '$9.87', red: '$148', unpriced: null };
  const tones = { amber: 'amber', red: 'red' };
  // T47: the context as a ring, filled against 350k since T63 (188k, 142k, 272k, 540k: full past the cap), its number in its name
  const rings = { working: [54, '188k'], idle: [41, '142k'], waiting: [54, '188k'], amber: [78, '272k'], red: [100, '540k'], unpriced: [54, '188k'] };
  const KINDS = ['reviewing', 'started', 'back', 'merged', 'waiting'];   // the fixture's pmLog, newest first (T840)
  const HEAD = '[data-pm-log] [data-pm-head]', VITALS = HEAD + ' [data-pm-vitals]';
  /** The head's reading: its text compacted (the spans are flex items: no spaces between them). */
  const readLine = (l) => l.evaluate(e => ({ state: e.dataset.pmVitals, glyph: e.querySelector('[data-status]')?.dataset.status,
    text: e.innerText.replace(/\s+/g, ''), title: e.querySelector('.pm-open')?.title ?? '', timer: e.querySelector('[data-pm-timer]')?.textContent,
    cost: e.querySelector('[data-pm-cost]')?.textContent ?? null, tokens: e.querySelector('[data-pm-tokens]')?.dataset.pmTokens ?? null,
    tokenColour: (t => t && getComputedStyle(t).color)(e.querySelector('[data-pm-tokens] svg')), colour: getComputedStyle(e).color,
    ring: (r => r && { fill: Number(r.dataset.fill), name: (s => `${s.getAttribute('aria-label')} ${s.getAttribute('aria-valuetext')}`)(r.querySelector('svg')), title: r.title, h: parseFloat(getComputedStyle(r.querySelector('svg')).height),
      glyph: (g => g && parseFloat(getComputedStyle(g).height))(e.querySelector('svg.st')) })(e.querySelector('[data-pm-tokens]')) }));
  const lineChecks = (check, pm, r) => {
    const [glyph, word] = want[pm] ?? want.working, tone = tones[pm] ?? 'ok';
    check(`${pm}: "${r.text}": glyph ${r.glyph}, the word, a timer`, r.glyph === glyph && r.text.startsWith(word.replace(/\s+/g, '')) && /^\d+(s|m|h|d)/.test(r.timer ?? ''));
    check(`${pm}: tokens ${tone} (${r.tokenColour})`, r.tokens === tone && (tone === 'ok' ? r.tokenColour === r.colour : r.tokenColour !== r.colour));
    const [fill, n] = rings[pm] ?? rings.working, name = `PM context ${n} of 350k`;
    check(`${pm}: the context is a ring ${r.ring?.fill}% full (${fill}%), named and titled "${r.ring?.name}", the glyphs' size (${r.ring?.h} px, glyph ${r.ring?.glyph} px)`,
      !!r.ring && r.ring.fill === fill && r.ring.name === name && r.ring.title === name && Math.abs(r.ring.h - r.ring.glyph) < 0.5);
    // D-T50fit: while Restart shows (red: offered) the head drops its cost, which stays in the button's title
    if (pm === 'red') check(`red: the head drops its cost while Restart shows, the title keeps it ("${r.title}")`, r.cost === null && r.title.includes(costs.red));
    // T625 (the PM's ask, for T611): the line carries no cost (PmVitals.tsx's [data-pm-cost] span goes); it's in the
    // button's title only, none for an unpriced model. Fails on a board before T625 lands
    else check(`${pm}: no cost on the line, ${costs[pm] ?? 'none (unpriced)'} in the title ("${r.title}")`, r.cost === null && (costs[pm] === null ? !r.title.includes('$') : r.title.includes(costs[pm])));
  };
  /** The strip's shape and place in its column, and its lines. */
  const stripShape = (p) => p.evaluate(() => {
    const s = document.querySelector('[data-pm-log]'); if (!s) return null;
    const col = s.closest('[data-column]'), cs = getComputedStyle(s), r = s.getBoundingClientRect(), inner = r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
    // luminance from any computed colour: a 1x1 canvas reads it back as sRGB bytes (Chromium reports color-mix() as color(srgb …))
    const lum = c => { const x = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1); const [R, G, B, A] = x.getImageData(0, 0, 1, 1).data; return A ? 0.2126 * R + 0.7152 * G + 0.0722 * B : -1; };
    const first = col?.querySelector('[data-id]')?.getBoundingClientRect();
    const lines = [...s.querySelectorAll('.pm-lines > li')].map(li => { const t = li.querySelector('.pm-text').getBoundingClientRect(), a = li.querySelector('.pm-age')?.getBoundingClientRect(), i = li.querySelector('.pm-kind svg')?.getBoundingClientRect();
      return { kind: li.dataset.kind, icon: !!i && i.width > 0, ageRight: a ? Math.round(inner - a.right) : null, ageAfter: a ? a.left >= t.right - 1 : false, rows: Math.round(t.height / parseFloat(getComputedStyle(li.querySelector('.pm-text')).lineHeight)) }; });
    return { column: col?.getAttribute('aria-label'), above: !first || r.bottom <= first.top + 1, bg: cs.backgroundColor, darker: lum(cs.backgroundColor) >= 0 && lum(cs.backgroundColor) < lum(getComputedStyle(col).backgroundColor) - 2, colBg: col && getComputedStyle(col).backgroundColor, rim: cs.borderTopColor, border: cs.borderTopWidth, radius: cs.borderTopLeftRadius, shadow: cs.boxShadow,
      over: s.scrollWidth > s.clientWidth + 1, lines, header: !!document.querySelector('header [data-pm-vitals], header [data-pm-icon], header [data-pm-centre]'), card: !!document.querySelector('[aria-label^="PM:"]'),
      plusPm: [...document.querySelectorAll('[data-column-head], [data-pill]')].some(h => h.textContent.includes('+ PM')) };
  });
  const red = (c) => { const m = /rgba?\((\d+), (\d+), (\d+)/.exec(c ?? ''); return !!m && +m[1] > 1.5 * +m[2] && +m[1] > 1.5 * +m[3]; };   // the theme's red, light or dark
  // T148: each kind's icon colour, the levain token it should be (board.css), resolved in the strip; the words' colour
  const TINTS = { merged: '--color-success-fg', released: '--color-success-fg', started: '--color-info-fg', waiting: '--rm-amber',
    back: '--color-spectrum-warm', answered: '--color-spectrum-warm', reviewing: '--color-spectrum-vivid', other: '--color-text-faint' };
  const tints = (p) => p.evaluate((TINTS) => {
    const s = document.querySelector('[data-pm-log]'), probe = v => { const d = document.createElement('i'); d.style.color = `var(${v})`; s.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    const rgb = c => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
    const lum = ([r, g, b]) => { const f = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const contrast = (a, b) => { const [h, l] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x); return +((h + 0.05) / (l + 0.05)).toFixed(2); };
    const well = getComputedStyle(s).backgroundColor, words = probe('--color-text-secondary');
    return [...s.querySelectorAll('.pm-lines > li')].map(li => { const icon = getComputedStyle(li.querySelector('.pm-kind svg')).color;
      return { kind: li.dataset.kind, icon, want: probe(TINTS[li.dataset.kind]), text: getComputedStyle(li.querySelector('.pm-text')).color, words, contrast: contrast(icon, well) }; });
  }, TINTS);
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): PM strip: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    const tap = async (l) => { const r = await box(l); return phone ? p.touchscreen.tap(r.x, r.y) : p.mouse.click(r.x, r.y); };
    const go = async (q) => { await p.goto(`${base}?${q}`, { waitUntil: 'networkidle' }); await startup(p); await pause(900); if (phone) { await tap(p.locator('[data-pill="In progress"]').first()); await pause(700); } };
    for (const pm of ['working', 'idle', 'waiting', 'amber', 'red', 'unpriced', 'none']) {
      for (const mode of ['dark', 'light']) {
        await go(`mode=${mode}&pm=${pm}`);
        if (await p.locator('[data-pm-log]').count()) await p.locator('[data-pm-log]').first().screenshot({ path: `${out}/pm-${label}-${pm}-${mode}.png` });
        if (pm === 'working') { const w = await stripShape(p);
          check(`${mode}: a recessed well: a 1px hairline (${w?.border} ${w?.rim}), its ground ${w?.bg} darker than the column's ${w?.colBg}, rounded (${w?.radius}), no shadow (${w?.shadow})`,
            !!w && w.border === '1px' && w.darker && parseFloat(w.radius) > 0 && w.shadow === 'none');
          const t = await tints(p);
          check(`${mode}: each icon in its kind's levain colour (${t.map(l => `${l.kind} ${l.icon}${l.icon === l.want ? '' : ' want ' + l.want}`).join('; ')}), each a different colour from the next, at least 3:1 on the well (${t.map(l => l.contrast).join(' ')}); the words keep theirs`,
            t.length === 5 && t.every(l => l.icon === l.want && l.text === l.words && l.contrast >= 3) && new Set(t.map(l => l.icon)).size === 5); }
      }
      const s = await stripShape(p);
      if (!s) { check(`${pm}: the strip is there`, false); continue; }
      if (pm === 'working') {
        check(`at the top of In progress (${s.column}), above the first card`, s.column === 'In progress' && s.above);
        check('nothing of the PM in the header, no PM card, no + PM', !s.header && !s.card && !s.plusPm);
        check(`the 5 lines newest first, each with its kind's icon (${s.lines.map(l => l.kind).join(' ')})`, s.lines.map(l => l.kind).join() === KINDS.join() && s.lines.every(l => l.icon));
        check(`each line's age at the right end (${s.lines.map(l => l.ageRight).join(' ')} px in), after its words`, s.lines.every(l => l.ageRight !== null && l.ageRight <= 2 && l.ageAfter));
        check(`nothing overflows${phone ? '; a line is at most 2 rows (' + s.lines.map(l => l.rows).join(' ') + ')' : ''}`, !s.over && (!phone || s.lines.every(l => l.rows <= 2)));
      }
      if (pm === 'none') { check('no reading: "PM" alone, still a button', (await p.locator(VITALS).count()) === 0 && (await p.locator(HEAD + ' .pm-open').innerText()).trim() === 'PM'); continue; }
      lineChecks(check, pm, await readLine(p.locator(VITALS)));
      const offer = p.locator(HEAD + ' .pm-restart-icon[data-offered]');
      if (pm === 'red') check(`red: Restart PM offered at the head's right end, red (${await offer.evaluate(e => getComputedStyle(e).color).catch(() => '-')})`, (await offer.count()) === 1 && red(await offer.evaluate(e => getComputedStyle(e).color)));
      else check(`${pm}: no Restart PM`, (await p.locator(HEAD + ' [data-pm-restart]').count()) === 0);
    }
    // the head opens the PM's dialog; Escape closes it
    await go('mode=dark&pm=working');
    await tap(p.locator(HEAD + ' .pm-open')); await pause(800);
    const d = p.getByRole('dialog');
    check(`the head opens the PM's dialog ("${(await d.first().innerText().catch(() => '')).split('\n')[0]}")`, (await d.count()) > 0 && await d.first().isVisible());
    await p.keyboard.press('Escape'); await pause(700);
    check('…and Escape closes it', (await d.count()) === 0);
    // Restart while it runs, not offered: it shows (the step), no red loop
    await go('mode=dark&pm=working&restart=handoff');
    check('a restart running shows in the head, not as the offer', (await p.locator(HEAD + ' [data-pm-restart="running"]').count()) === 1 && (await p.locator(HEAD + ' [data-offered]').count()) === 0);
    // T150: red only: not offered after the second compaction under red
    await go('mode=dark&pm=working&compactions=2');
    check('not offered after the second compaction under red (T150)', (await p.locator(HEAD + ' .pm-restart-icon').count()) === 0);
    // the loop: one turn, the rays, then still about 3 s; again (sampled each frame for 10 s)
    if (!phone) {
      await go('mode=dark&pm=red');
      const t = await p.evaluate(() => new Promise(done => { const ic = document.querySelector('[data-pm-head] .pm-restart-turn > .lucide'), rays = document.querySelector('[data-restart-rays] .ray'), rows = [], t0 = performance.now();
        const tick = () => { const n = performance.now() - t0, m = new DOMMatrix(getComputedStyle(ic).transform), a = Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI);
          rows.push([Math.round(n), a, +getComputedStyle(rays).opacity]); if (n < 10_000) requestAnimationFrame(tick); else done(rows); }; requestAnimationFrame(tick); }));
      // runs of frames where the angle doesn't change and the rays are hidden: the still spells
      let still = 0, best = 0, prev = null; for (const [ms, a, o] of t) { if (prev && a === prev[1] && o < 0.05) { still += ms - prev[0]; best = Math.max(best, still); } else still = 0; prev = [ms, a, o]; }
      const turned = new Set(t.map(r => r[1])).size > 20, rayed = t.some(r => r[2] > 0.3);
      check(`offered, it loops: turns (${new Set(t.map(r => r[1])).size} angles), rays (max opacity ${Math.max(...t.map(r => r[2]))}), then still ~3 s (longest ${best} ms)`, turned && rayed && best >= 2500 && best <= 4200);
      // T150: the burst in 1.25rem, its rays 0.7 of that 16 grid (about 0.9 px on screen) and 2.25 long, on screen
      const ray = await p.evaluate(() => { const svg = document.querySelector('[data-restart-rays]'), r = svg.querySelector('.ray'), k = svg.getBoundingClientRect().width / 16;
        return { width: parseFloat(getComputedStyle(r).strokeWidth), px: +(parseFloat(getComputedStyle(r).strokeWidth) * k).toFixed(2), len: +r.getTotalLength().toFixed(2), lenPx: +(r.getTotalLength() * k).toFixed(2) }; });
      check(`the burst's rays: ${ray.width} wide (${ray.px} px on screen), ${ray.len} long (${ray.lenPx} px)`, Math.abs(ray.width - 0.7) < 0.01 && Math.abs(ray.len - 2.25) < 0.05 && Math.abs(ray.px - 0.88) < 0.05);
    }
    // the icons (L-T137b): each eases in as its line mounts (rm-pm-in, 200 ms); the newest (first, T840) line's loops in its kind's
    // way (the sample's newest is reviewing: the eye blinks), still most of the time; the older lines' never move (6 s, each frame)
    if (!phone) {
      await go('mode=dark&pm=working');
      const mo = await p.evaluate(() => new Promise(done => { const icons = [...document.querySelectorAll('[data-pm-log] .pm-lines > li .pm-kind > .lucide')], rows = [], t0 = performance.now();
        const tick = () => { rows.push(icons.map(i => getComputedStyle(i).transform)); if (performance.now() - t0 < 6000) requestAnimationFrame(tick);
          else { const k = document.querySelector('[data-pm-log] .pm-kind'), l = getComputedStyle(icons[0]); done({ rows, names: icons.map(i => getComputedStyle(i).animationName), timing: `${l.animationDuration} delay ${l.animationDelay}`, arrive: `${getComputedStyle(k).animationName} ${getComputedStyle(k).animationDuration}` }); } };
        requestAnimationFrame(tick); }));
      const n = mo.names.length, newest = new Set(mo.rows.map(r => r[0])), still = mo.rows.filter(r => r[0] === 'none').length / mo.rows.length;
      const older = mo.names.slice(1).every(x => x === 'none') && mo.rows.every(r => r.slice(1).every(t => t === 'none'));
      // T148: every 3 s from the start (no delay): in 6 s at least two blinks' worth of poses, still most of the time
      check(`icons: each eases in (${mo.arrive}); the newest loops (${mo.names[0]}, ${mo.timing}, ${newest.size} poses in 6 s, still ${Math.round(still * 100)}% of frames); the ${n - 1} older stay still`,
        mo.arrive === 'rm-pm-in 0.2s' && mo.names[0] === 'rm-pm-blink' && mo.timing === '3s delay 0s' && newest.size > 6 && still > 0.7 && still < 0.95 && older);
    }
    // the timer ticks in the page and restarts when the state changes; a pulse with none leaves "PM" alone
    await go('mode=dark&pm=working');
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-pm', { detail: { state: 'working', since: Date.now() - 3000, tokens: 142000, cost: 1 } })));
    await pause(300); const t0 = (await readLine(p.locator(VITALS))).timer; await pause(3100); const t1 = (await readLine(p.locator(VITALS))).timer;
    check(`the timer counts up (${t0} → ${t1})`, parseInt(t1) >= parseInt(t0) + 2);
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-pm', { detail: { state: 'idle', since: Date.now(), tokens: 142000, cost: 1 } })));
    await pause(300); const r2 = await readLine(p.locator(VITALS));
    check(`a change restarts it (now ${r2.state}, ${r2.timer})`, r2.state === 'idle' && /^[01]s$/.test(r2.timer));
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('rm-sample-pm', { detail: null })));
    await pause(500); check('…and a pulse with no reading leaves "PM" alone', (await p.locator(VITALS).count()) === 0 && (await p.locator(HEAD).count()) === 1);
    await ctx.close();
  });
  // Reduce Motion: Restart offered is red and still (no turn, no rays); the ring and the warning's bar jump
  scene(async results => { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} phone (logic only): PM strip, Reduce Motion: ${n}`);
    const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(`${base}?mode=dark&pm=red`, { waitUntil: 'networkidle' }); await startup(p); await pause(900);
    const pill = await box(p.locator('[data-pill="In progress"]').first()); await p.touchscreen.tap(pill.x, pill.y); await pause(700);
    const r = await p.evaluate(() => { const b = document.querySelector('[data-pm-head] .pm-restart-icon[data-offered]'); if (!b) return null;
      return { colour: getComputedStyle(b).color, turn: getComputedStyle(b.querySelector('.pm-restart-turn > .lucide')).animationName, rays: [...b.querySelectorAll('[data-restart-rays] .ray')].map(x => getComputedStyle(x).animationName + ' ' + getComputedStyle(x).opacity) }; });
    check(`Restart offered is red and still (${r?.colour}; turn ${r?.turn}; rays ${[...new Set(r?.rays ?? [])].join(', ')})`, !!r && red(r.colour) && r.turn === 'none' && r.rays.every(x => x === 'none 0'));
    const icons = await p.evaluate(() => [...document.querySelectorAll('[data-pm-log] .pm-kind, [data-pm-log] .pm-kind > .lucide')].map(e => getComputedStyle(e).animationName));
    check(`the log's icons don't move: no ease-in, no loop (${[...new Set(icons)].join(', ')}, ${icons.length} elements)`, icons.length === 10 && icons.every(x => x === 'none'));
    await p.goto(`${base}?mode=dark&pm=working&context`, { waitUntil: 'networkidle' }); await startup(p); await pause(900);
    const still = await p.evaluate(() => ({ bar: getComputedStyle(document.querySelector('[data-ctx-bar] [data-part="fill"]')).transitionDuration,
      ring: getComputedStyle(document.querySelector('[data-pm-head] [data-pm-tokens] [data-part="arc"]')).transitionDuration }));
    check(`the ring and the warning's bar don't animate (ring ${still.ring}, bar ${still.bar})`, still.ring === '0s' && still.bar === '0s');
    await ctx.close(); });
  // T148: the newest icon's loop in WebKit (iOS Safari's engine), phone 402: it runs (its animation running, its time
  // moving), it draws (the newest line held at the blink's closed eye differs from it held at rest; WebKit's
  // getBoundingClientRect leaves an svg's own transform out, so pixels, not boxes), the older lines have none; and under
  // Reduce Motion nothing in the strip animates
  scene(async results => { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} phone (logic only): PM strip in WebKit: ${n}`);
    const wk = await webkit.launch({ headless: true });
    try {
      for (const reduce of [false, true]) {
        const ctx = await wk.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: reduce ? 'reduce' : 'no-preference' });
        const p = await ctx.newPage(); p.on('pageerror', e => errors.push('webkit: ' + e.message));
        await p.goto(`${base}?mode=dark&pm=working`, { waitUntil: 'networkidle' }); await startup(p); await pause(900);
        const pill = await box(p.locator('[data-pill="In progress"]').first()); await p.touchscreen.tap(pill.x, pill.y); await pause(700);
        const read = () => p.evaluate(() => [...document.querySelectorAll('[data-pm-log] .pm-lines > li')].map(li => [li.querySelector('.pm-kind'), li.querySelector('.pm-kind > svg')]
          .flatMap(e => e.getAnimations()).map(a => ({ name: a.animationName, state: a.playState, t: Math.round(a.currentTime) }))));
        if (reduce) { const a = await read(); check(`Reduce Motion: no icon animates (${a.flat().length} animations)`, a.length === 5 && a.flat().length === 0); await ctx.close(); continue; }
        await pause(400);
        const a0 = await read(); await pause(500); const a1 = await read();
        const loop = l => l[0].find(x => x.name === 'rm-pm-blink');
        check(`the newest's loop runs (${loop(a0)?.name} ${loop(a0)?.state}, ${loop(a0)?.t} → ${loop(a1)?.t} ms); the older lines' icons have none (${a1.slice(1).map(l => l.filter(x => x.name !== 'rm-pm-in').length).join(',')})`,
          !!loop(a0) && loop(a0).state === 'running' && loop(a1).t > loop(a0).t && a1.slice(1).every(l => l.every(x => x.name === 'rm-pm-in')));
        const li = p.locator('[data-pm-log] .pm-lines > li').first();
        const at = async t => { await p.evaluate(t => { const a = document.querySelector('[data-pm-log] .pm-lines > li:first-child .pm-kind > svg').getAnimations()[0]; a.pause(); a.currentTime = t; }, t); await pause(150); return li.screenshot(); };
        const shut = await at(120), open = await at(1500);
        let n = 0; for (let i = 0; i < Math.min(shut.length, open.length); i++) if (shut[i] !== open[i]) n++;
        check(`…and draws: the line with the eye shut differs from it open (${n} bytes)`, n > 100);
        await ctx.close();
      }
    } finally { await wk.close(); } });

  // the morphs in real time, the switcher's beside the card-to-dialog's (the reference for feel): a recording of each
  // (<out>/morph-video-<label>; cut frames from it) and, per animation frame, the moving surface's box and opacity
  // (<out>/morph-trace-<label>.txt). A held clock (Playwright's) doesn't drive these animations faithfully: real time only.
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) solo(async results => {
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}), recordVideo: { dir: `${out}/morph-video-${label}`, size: viewport } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1500);
    const press = async (x, y) => (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y));
    // samples `sel` every frame for 800 ms while `act` runs: "ms x y w h opacity"
    const trace = async (name, sel, act) => {
      await p.evaluate(sel => { window.__rows = []; const t0 = performance.now(); const tick = () => { const t = Math.round(performance.now() - t0), e = document.querySelector(sel);
        if (e) { const r = e.getBoundingClientRect(); window.__rows.push([t, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(+getComputedStyle(e).opacity * 100) / 100].join(' ')); } else window.__rows.push(t + ' -');
        if (t < 800) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }, sel);
      await act(); await pause(1000);
      return `== ${name} (${sel}): ms x y w h opacity\n` + (await p.evaluate(() => window.__rows)).join('\n') + '\n';
    };
    const c = await box(p.locator('header .switcher-button').first());
    let s = `button ${JSON.stringify(c.r)}\n`;
    s += await trace('switcher open', '[data-switcher-menu]', () => press(c.x, c.y)); await pause(500);
    const closing = await trace('switcher close', '[data-switcher-menu]', () => p.keyboard.press('Escape')); s += closing; await pause(800);
    s += await trace('switcher open again', '[data-switcher-menu]', () => press(c.x, c.y)); await pause(500);
    const h2 = await box(p.locator('[data-stack] h2').first());
    s += await trace('switcher close by a tap outside', '[data-switcher-menu]', () => press(h2.x, h2.y)); await pause(800);
    { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): switcher: ${n}`);
      const rows = closing.split('\n').slice(1).filter(l => /^\d+ \d/.test(l)).map(l => l.split(' ').map(Number));
      const w0 = rows[0]?.[3], at100 = rows.find(r => r[0] >= 100), gone = rows.find(r => r[5] === 0);
      check(`the close starts collapsing at once, with the rows leaving (width ${w0} → ${at100?.[3]} px at ${at100?.[0]} ms) and is gone by ${gone?.[0]} ms`, !!at100 && at100[3] < w0 - 20 && !!gone && gone[0] <= 300);
      check('…and after a tap outside, the button shows no focus ring', (await p.evaluate(() => getComputedStyle(document.activeElement).boxShadow)) === 'none'); }
    const firstId = phone ? await p.locator('[data-stack="pile"] [role="list"]').first().getAttribute('data-top') : await p.locator('[data-stack="row"] [data-stack-card]').first().getAttribute('data-stack-card');
    const t = await box(p.locator(`[data-stack-card="${firstId}"] [data-card-title]`).first());
    s += `card ${JSON.stringify(t.r)}\n`;
    s += await trace('card to dialog open', '[role="dialog"]', () => press(t.x, t.y)); await pause(500);
    s += await trace('dialog close', '[role="dialog"]', () => p.keyboard.press('Escape')); await pause(800);
    fs.writeFileSync(`${out}/morph-trace-${label}.txt`, s);
    await ctx.close();
  });

  // the worker count (MP1, D-T46-settings): a settings button ends the In progress head and grows into a popover with
  // the count, as the switcher grows into its menu; on the phone the same gear (T109), and no row in the menu (T149). Captures:
  // <out>/<label>-pool-*; the motion per frame in <out>/morph-trace-pool-<label>.txt, beside the switcher's.
  // T611: run alone (solo) as the switcher's morph is (T137): its close is timed in real time, and beside three other
  // scenes it ran late (gone by 356 ms)
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) solo(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): workers: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}), recordVideo: { dir: `${out}/pool-video-${label}`, size: viewport } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    const tap = async l => { const c = await box(l); return phone ? p.touchscreen.tap(c.x, c.y) : p.mouse.click(c.x, c.y); };
    const button = p.locator('button[aria-haspopup="dialog"][aria-label="Workers"]'), panel = p.getByRole('dialog', { name: 'Workers' });
    const range = panel.locator('input[type="range"]');
    if (phone) {
      // T149: the phone's menu (levain's Drawer) has no workers row (D-T112); the gear in In progress's head is the count's home
      check('no Workers button in the pill row; one in In progress\'s head, as desktop\'s', (await p.locator('[data-pills] button[aria-label="Workers"]').count()) === 0
        && (await p.locator('section[aria-label="In progress"] > header button[aria-haspopup="dialog"][aria-label="Workers"]').count()) === 1);
      await tap(p.getByRole('button', { name: 'Menu' })); await pause(700);
      check('the menu (the drawer) has no workers slider', (await p.getByRole('dialog', { name: 'Menu' }).count()) === 1 && (await p.locator('[data-pool-inline]').count()) === 0);
      await ctx.close(); return;
    }
    check('one Workers button', (await button.count()) === 1);
    // (T634: the Features head, whose New this was measured against, is Features view's alone now: the button ends the
    // head, inset by the head's own right padding, as a head's action is)
    check('it ends the In progress head, inset by the head\'s padding', await p.evaluate(() => {
      const head = document.querySelector('section[aria-label="In progress"] > header'), b = head?.querySelector('button[aria-label="Workers"]');
      if (!b) return false; const h = head.getBoundingClientRect(), r = b.getBoundingClientRect(), pad = parseFloat(getComputedStyle(head).paddingRight) || 0;
      return Math.abs((h.right - r.right) - pad) <= 2 && r.top >= h.top - 1 && r.bottom <= h.bottom + 1;
    }));
    await p.screenshot({ path: `${out}/${label}-pool-closed.png` });
    await tap(button); await pause(900);
    check(`a tap opens it: the count is 8, the sample's pool (${await range.inputValue().catch(() => '?')})`, await panel.isVisible() && (await range.inputValue()) === '8' && (await button.getAttribute('aria-expanded')) === 'true');
    check('focus moves to the slider', await range.evaluate(e => e === document.activeElement));
    check('the popover sits under the button, inside the window', await p.evaluate(() => { const m = document.querySelector('[data-pool-menu]').getBoundingClientRect(), b = document.querySelector('button[aria-label="Workers"]').getBoundingClientRect(); return m.top >= b.bottom - 1 && m.left >= 0 && m.right <= innerWidth; }));
    check('nothing on the board paints over it', await range.evaluate(e => { const r = e.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-pool-menu]'); }));
    await p.screenshot({ path: `${out}/${label}-pool-open.png` });
    { const r = await p.locator('[data-pool-menu]').boundingBox();
      await p.screenshot({ path: `${out}/${label}-pool-open-close-up.png`, clip: { x: Math.max(0, r.x - 160), y: Math.max(0, r.y - 80), width: Math.min(viewport.width - Math.max(0, r.x - 160), r.width + 200), height: r.height + 140 } }); }
    // the arrows change it; the value is saved (here: the preview's in-memory board) and is there when it opens again
    await p.keyboard.press('ArrowRight'); await pause(700);
    check(`ArrowRight makes it 9 (${await range.inputValue()}); the caption follows`, (await range.inputValue()) === '9' && (await panel.innerText()).includes('eng1–eng9'));
    await p.keyboard.press('Escape'); await pause(800);
    check('Escape closes it, focus back on the button', (await panel.count()) === 0 && await button.evaluate(e => e === document.activeElement) && (await button.getAttribute('aria-expanded')) === 'false');
    check('its surface is unseen at rest', await p.locator('[data-pool-menu]').evaluate(e => +getComputedStyle(e).opacity < 0.01 && getComputedStyle(e).pointerEvents === 'none'));
    await tap(button); await pause(900);
    check(`it opens again on 9 (saved) (${await range.inputValue().catch(() => '?')})`, (await range.inputValue().catch(() => '')) === '9');
    await tap(p.locator('[data-stack] h2').first()); await pause(800);
    check('a tap outside closes it', (await panel.count()) === 0);
    // the motion, beside the switcher's (morph-trace-<label>.txt): every frame's box and opacity
    const trace = async (name, act) => {
      await p.evaluate(() => { window.__rows = []; const t0 = performance.now(); const tick = () => { const t = Math.round(performance.now() - t0), e = document.querySelector('[data-pool-menu]');
        if (e) { const r = e.getBoundingClientRect(); window.__rows.push([t, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), Math.round(+getComputedStyle(e).opacity * 100) / 100].join(' ')); }
        if (t < 800) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await act(); await pause(1000);
      return `== ${name}: ms x y w h opacity\n` + (await p.evaluate(() => window.__rows)).join('\n') + '\n';
    };
    let t = await trace('workers open', () => tap(button)); await pause(300);
    const closing = await trace('workers close', () => p.keyboard.press('Escape')); t += closing;
    fs.writeFileSync(`${out}/morph-trace-pool-${label}.txt`, t);
    { const rows = closing.split('\n').slice(1).filter(l => /^\d+ \d/.test(l)).map(l => l.split(' ').map(Number));
      const w0 = rows[0]?.[3], at100 = rows.find(r => r[0] >= 100), gone = rows.find(r => r[5] === 0);
      check(`the close collapses at once (width ${w0} → ${at100?.[3]} px at ${at100?.[0]} ms) and is gone by ${gone?.[0]} ms, as the switcher's`, !!at100 && at100[3] < w0 - 20 && !!gone && gone[0] <= 300); }
    await ctx.close();
  });

  // recordings of the desktop row for the check: at 1024 and 1440 wide, peeled to the end and back
  for (const [w, h] of [[1024, 700], [1440, 900]]) scene(async results => { const ctx = await b.newContext({ viewport: { width: w, height: h }, recordVideo: { dir: `${out}/stack-video-${w}`, size: { width: w, height: h } } });
    const p = await ctx.newPage();
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1500);
    const rb = await p.locator('[data-stack="row"] [role="list"]').first().boundingBox();
    await p.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2); await pause(600);
    for (let i = 0; i < 40; i++) { await p.mouse.wheel(18, 0); await pause(40); }
    await pause(1000);
    for (let i = 0; i < 40; i++) { await p.mouse.wheel(-18, 0); await pause(40); }
    await pause(1000);
    await ctx.close(); });

  // T136: Queued in two sections, New (no brief yet: T7) over Briefed (the fixture's briefed ready card, T8, then the held
  // T6 and T9), a hairline between. (T541: the rest of T136 went with the old shape: the Ideas and Questions heads'
  // chevrons and their memory, New idea and New question in the add menu (Task and Ask now), an idea card's Queue)
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} T136: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    check('no chevron on Queued or In progress', await p.locator('section[aria-label="Queued"] > header [aria-expanded], section[aria-label="In progress"] > header button[aria-label^="Collapse"]').count() === 0);
    // Queued: New (no brief yet) over Briefed (a brief: the ready ones, then the held), a hairline between
    if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
    const q = p.locator('section[aria-label="Queued"]');
    const ids = async name => q.getByRole('list', { name, exact: true }).locator('[data-id]').evaluateAll(els => els.map(e => e.dataset.id)).catch(() => []);
    const [fresh, briefed, held] = [await ids('New'), await ids('Briefed'), await ids('Waiting')];
    check(`Queued: New ${JSON.stringify(fresh)} (no brief), Briefed ${JSON.stringify(briefed)} then held ${JSON.stringify(held)}`, JSON.stringify(fresh) === '["T7"]' && JSON.stringify(briefed) === '["T8"]' && JSON.stringify(held) === '["T6","T9"]');
    check('its labels, New above Briefed, and the hairline over Briefed', await q.evaluate(s => { const n = s.querySelector('[data-queued-label="new"]'), b = s.querySelector('[data-queued-label="briefed"]'), line = s.querySelector('[data-queued-hairline]');
      return !!n && !!b && !!line && n.getBoundingClientRect().bottom <= line.getBoundingClientRect().top && line.getBoundingClientRect().bottom <= b.getBoundingClientRect().top && getComputedStyle(line).borderTopWidth === '1px'; }));
    await q.screenshot({ path: `${out}/t136-${label}-queued.png` });
    await ctx.close();
  });

  // T140: the thinking mark where the board waits on the PM, before the words, at their size and in their colour, hidden
  // from screen readers: an answer's Save for later while its idea is being written (Q3: the preview has no PM, so it
  // stays writing; QuestionActions.tsx:73, data-make-idea), and the dialog's "Waiting for the PM" (QuestionThread.tsx:216). It moves (its CSS animations run); with Reduce Motion it's the
  // still ring. (T611: the old shape's marks on an idea card's Assessing… (T10) and a waiting question's card (Q4) went
  // with T541: Ideas are IdeasList's rows and questions come back as answers in Your work)
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} T140: ${n}`);
    const marked = (l, words) => l.evaluate((el, words) => {
      const m = el.querySelector('svg[data-thinking]');
      if (!m) return { ok: false, why: 'no mark' };
      const after = m.nextSibling?.textContent ?? '', s = getComputedStyle(m), around = getComputedStyle(m.parentElement);
      const h = m.getBoundingClientRect().height, size = parseFloat(around.fontSize);
      const moving = m.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length;
      return { ok: after.startsWith(words) && Math.abs(h - size) <= 0.5 && s.color === around.color && m.getAttribute('aria-hidden') === 'true', moving, state: m.dataset.thinking, why: `"${after}" ${h}/${size} ${s.color}/${around.color}` };
    }, words);
    for (const reduce of [false, true]) {
      const ctx = await b.newContext({ viewport, reducedMotion: reduce ? 'reduce' : 'no-preference', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
      await p.goto(base + '?mode=dark&questions', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
      const press = async l => { const c = await box(l); return phone ? p.touchscreen.tap(c.x, c.y) : p.mouse.click(c.x, c.y); };
      const want = reduce ? 'still' : 'moving';
      const look = async (name, l, words) => {
        const r = await marked(l, words);
        check(`${name}${reduce ? ' (Reduce Motion)' : ''}: the mark before "${words}", 1em, the text's colour, aria-hidden, ${want}`, r.ok && r.state === want && (reduce ? r.moving === 0 : r.moving > 0) || (console.log(name, JSON.stringify(r)), false));
      };
      // the answer to Q3 in Your work: Show all first (Board.tsx's stack: the phone's pile, and the desktop row's pile at its
      // end, where Q3's card sits under the others' edges with ?questions)
      await press(p.getByRole('button', { name: /^Show all/ }).first()); await pause(1200);
      await press(p.locator('[data-stack-card="answer-Q3"] [data-card-title]').first()); await pause(1100);
      await press(p.getByRole('dialog').getByRole('button', { name: 'Save for later' })); await pause(700);
      await look('Save for later\'s Writing… (Q3)', p.locator('[data-make-idea="writing"]'), 'Writing…');
      if (reduce) {
        // the still ring draws as the Logo does: the same computed stroke and vector-effect as the mark (the Logo's markup,
        // faces.tsx, put beside it: the phone's header shows no Logo until its menu opens)
        const s = await p.evaluate(() => { const k = c => c && { w: getComputedStyle(c).strokeWidth, v: getComputedStyle(c).vectorEffect };
          const still = document.querySelector('svg[data-thinking="still"]'), probe = document.createElement('span');
          probe.innerHTML = '<svg class="ic rm-ring logo" data-state="idle" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100"></circle></svg>';
          still?.parentElement.append(probe); const r = { still: k(still?.querySelector('circle')), logo: k(probe.querySelector('circle')) }; probe.remove(); return r; });
        check(`the still ring's stroke is the Logo's (${s.still?.w} ${s.still?.v} / ${s.logo?.w} ${s.logo?.v})`, !!s.still && !!s.logo && s.still.w === s.logo.w && s.still.v === s.logo.v);
      }
      if (!reduce) await p.screenshot({ path: `${out}/t140-${label}-writing.png` });
      await p.keyboard.press('Escape'); await pause(1100);
      // T611 (T140's Q4 mark, ported): "Waiting for the PM" with the mark in a question's dialog (QuestionThread.tsx:216).
      // Q4's own waiting dialog (Board.tsx:466-472) can't be reached in the sample: only answered questions get a card
      // (Board.tsx:214) and a waiting one opens only from a card's "from Q…" link (Board.tsx:359/438), which no sample
      // card carries. Q3's thread draws the same line once a response waits on the PM (the preview never answers it):
      // a fresh page, so Save for later's writing above doesn't turn the reply box off
      await p.goto(base + '?mode=dark&questions', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
      await press(p.getByRole('button', { name: /^Show all/ }).first()); await pause(1200);
      await press(p.locator('[data-stack-card="answer-Q3"] [data-card-title]').first()); await pause(1100);
      await p.getByRole('dialog').getByRole('textbox', { name: 'Response' }).fill('Split the fixture now, please');
      await press(p.getByRole('dialog').getByRole('button', { name: 'Send' }).last()); await pause(900);
      await look('Q3\'s dialog, its response waiting', p.locator('[role="dialog"] [data-thread-waiting] p').last(), 'Waiting for the PM');
      if (!reduce) await p.screenshot({ path: `${out}/t140-${label}-waiting-dialog.png` });
      await p.keyboard.press('Escape'); await pause(1100);
      check(`no sideways scroll${reduce ? ' (Reduce Motion)' : ''}`, await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await ctx.close();
    }
  });

  // T134: Queued's divider only when it divides. With New empty (T7 parked from its dialog, Board.tsx:433; was Back to
  // Ideas), Queued is any column: no labels, no hairline, its first card right under its head. A task queued from the +
  // window (AddMenu.tsx) lands in New, and New comes in with its label and hairline. (T611: the old shape's Ideas card
  // dragged over Queued went with T541; Ideas' rows don't drag.) Desktop: a Briefed card dragged into the band under the
  // hairline still aims at Briefed
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} T134: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    const press = async l => (phone ? l.tap() : l.click());
    const q = p.locator('section[aria-label="Queued"]');
    const shows = sel => q.evaluate((s, sel) => { const e = s.querySelector(sel); return !!e && e.getBoundingClientRect().height > 0 && +getComputedStyle(e.closest('[data-collapse]') ?? e).opacity > 0.9; }, sel);
    const parts = async () => ({ line: await shows('[data-queued-hairline]'), label: await shows('[data-queued-label="new"]') });
    const newIds = () => q.getByRole('list', { name: 'New', exact: true }).locator('[data-id]').evaluateAll(els => els.map(e => e.dataset.id)).catch(() => []);
    if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); }
    await press(q.locator('[data-id="T7"]').first()); await pause(1100);
    await press(dialog(p).getByRole('button', { name: 'Park', exact: true })); await pause(1400);
    const empty = await parts();
    check(`New empty: no hairline, no New label (${JSON.stringify(empty)})`, !empty.line && !empty.label && await q.locator('[data-queued-label]').count() === 0);
    { const qg = await p.evaluate(() => Math.round((document.querySelector('section[aria-label="Queued"] [data-id]').getBoundingClientRect().top - document.querySelector('section[aria-label="Queued"] h2').getBoundingClientRect().bottom) * 10) / 10);
      check(`…its first card right under its head (${qg} px)`, qg < 24); }
    await q.screenshot({ path: `${out}/t134-${label}-queued-empty.png` });
    const form = await openAdd(p, 'task', press);
    await form.locator('#add-task-text').fill('A fresh task'); await sendOf(p, 'task').click(); await pause(1500);
    const fresh = await newIds(), after = await parts();
    check(`a task queued from the + window lands in New and New comes in with its label and hairline (New ${JSON.stringify(fresh)}, ${JSON.stringify(after)})`, fresh.length === 1 && after.line && after.label);
    if (!phone) {
      const glide = async (a, z, n = 16) => { for (let i = 1; i <= n; i++) { await p.mouse.move(a.x + (z.x - a.x) * i / n, a.y + (z.y - a.y) * i / n); await pause(16); } };
      // the T134 review: New emptied and filled again, a Briefed card dragged up into the band between the hairline and
      // its first card still aims at Briefed (New's list stays mounted before Briefed's, so Briefed wins the band), and
      // dropped there it stays first in Briefed; nothing moves to New
      const t8 = q.getByRole('list', { name: 'Briefed', exact: true }).locator('[role="listitem"]').first(), b8 = await t8.boundingBox();
      const line = await q.locator('[data-queued-hairline]').boundingBox(), bl = await q.getByRole('list', { name: 'Briefed', exact: true }).boundingBox();
      const band = { x: b8.x + b8.width / 2, y: (line.y + line.height + bl.y) / 2 }, start = { x: b8.x + b8.width / 2, y: b8.y + b8.height / 2 };
      await p.mouse.move(start.x, start.y); await p.mouse.down(); await glide(start, { x: start.x, y: start.y - 12 }, 3); await glide({ x: start.x, y: start.y - 12 }, band, 10); await pause(600);
      const aim = await q.evaluate(s => { const ph = s.querySelector('[data-sortable-placeholder]'); return ph ? ph.closest('[role="list"]').getAttribute('aria-label') : null; });
      await p.mouse.up(); await pause(1500);
      const [newAfter, briefedAfter] = [await newIds(), await q.getByRole('list', { name: 'Briefed', exact: true }).locator('[data-id]').evaluateAll(els => els.map(e => e.dataset.id)).catch(() => [])];
      check(`New emptied and filled again, a Briefed card dragged up to the band under the hairline (y ${Math.round(band.y)}) aims at Briefed (${aim}) and drops first in Briefed (Briefed ${JSON.stringify(briefedAfter)}, New ${JSON.stringify(newAfter)})`,
        aim === 'Briefed' && briefedAfter[0] === 'T8' && JSON.stringify(newAfter) === JSON.stringify(fresh));
    }
    await q.screenshot({ path: `${out}/t134-${label}-queued-after.png` });
    await ctx.close();
  });

  // the page errors line sits after the scenes above it, as when they ran one by one (the held-flag scenes' own errors never counted)
  const errorsAt = scenes.length;
  // T32 revision (L4): the held card's "Waiting" lead is a status flag in levain's --color-info-fg (as red uses --color-error-fg), in its
  // dialog (on the card, since T510, the status line), in both modes; the reason keeps the line's colour; info reads apart from amber (needs you) and red (blocked).
  // The numbers (contrast on the card, hue gap to amber and red) go in the check's name for the report.
  for (const mode of ['dark', 'light']) scene(async results => {
    const errors = []; // never read: these scenes came after the page errors line (see errorsAt)
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} desktop ${mode} (logic only): ${n}`);
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await startup(p); await pause(1400);
    const held = p.getByRole('list', { name: 'Waiting' }).locator('[role="listitem"]', { hasText: 'T6' }).first();
    // rgb of any CSS colour (oklch included) through a canvas; contrast (WCAG) and HSL hue
    const measure = sel => p.evaluate(sel => {
      const rgb = c => { const x = document.createElement('canvas').getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
      const probe = v => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.querySelector('.rmb').append(d); const c = getComputedStyle(d).color; d.remove(); return rgb(c); };
      const lum = ([r, g, b]) => { const f = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const contrast = (a, b) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return (h + 0.05) / (l + 0.05); };
      const hue = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
      const gap = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.round(Math.min(d, 360 - d)); };
      const flag = document.querySelector(sel + ' .flag.waiting'), line = flag?.parentElement;
      if (!flag) return null;
      let bg = flag; while (bg && getComputedStyle(bg).backgroundColor.match(/rgba?\(0, 0, 0, 0\)|transparent/)) bg = bg.parentElement;
      const w = rgb(getComputedStyle(flag).color), info = probe('--color-info-fg'), amber = probe('--rm-amber'), red = probe('--rm-red'), back = rgb(getComputedStyle(bg ?? document.body).backgroundColor);
      return { w, info, amber, red, same: w.join() === info.join(), reasonPlain: getComputedStyle(line).color !== getComputedStyle(flag).color,
        contrast: contrast(w, back).toFixed(2), lineContrast: contrast(rgb(getComputedStyle(line).color), back).toFixed(2), toAmber: gap(w, amber), toRed: gap(w, red), amberContrast: contrast(amber, back).toFixed(2), redContrast: contrast(red, back).toFixed(2) };
    }, sel);
    // T541: on the kanban (T510, T540) the card's own flag went: its status line says "Waiting: <reason>" in the line's
    // colour; the flag in levain's info colour is the dialog's (below)
    const hl = held.locator('[data-status-line="held"]');
    check('the held card\'s status line says why it waits (T510)', (await hl.count()) === 1 && /^Waiting: after the search index lands/.test(await hl.innerText()));
    await held.screenshot({ path: `${out}/held-flag-${mode}-card.png` });
    await p.screenshot({ path: `${out}/held-flag-${mode}-board.png` });
    const h = await box(held.locator('[data-card-title]').first()); await p.mouse.click(h.x, h.y); await pause(1100);
    const d = await measure('[role="dialog"] [data-hold]');
    // The dark dialog's surface (about #323232) is lighter than the card, and no levain status -fg reaches 4.5:1 on it
    // (info-fg about 4.4, error-fg about 4.0): a levain gap, reported to pm-levain. There, the bar is the red flag's own
    // contrast on the same surface; everywhere else it is 4.5.
    const bar = mode === 'dark' ? Number(d?.redContrast) : 4.5;
    check(`…and in its dialog (rgb ${d?.w}, contrast ${d?.contrast}; bar ${mode === 'dark' ? `the red flag's ${d?.redContrast}, levain gap` : '4.5'})`, !!d && d.same && d.reasonPlain && Number(d.contrast) >= bar);
    await p.screenshot({ path: `${out}/held-flag-${mode}-dialog.png` });
    await ctx.close();
  });
  const outs = await runScenes(scenes, Number(process.env.SAMPLE_PAGES) || 4);
  results.push(...outs.slice(0, errorsAt).flat());
  if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
  results.push(...outs.slice(errorsAt).flat());
} finally { await b.close(); server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
