#!/usr/bin/env node
// T44: release planning on the sample preview, against main's. AFTER is this branch's sample build, BEFORE main's; both
// served as static files and opened with ?unreleased=12 and ?unreleased=23 (main ignores it). At 1440 and 402, dark and
// light: Your work at 12 (the warning, with Not now) and at 23 (Not now still, T197; "Cut v0.4.0" beside it), its dialog open,
// Releases' Upcoming (planned versions, kind marks), and the version tag on the Queued T6 and In progress eng1 cards.
// PASS/FAIL per check (AFTER only); captures into <out>/<name>-<label>-<mode>-<after|before>.png.
// On the PC (a browser), through t44.sh:  node e2e/t44-check.mjs <out> <after dist> <before dist>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, afterDir, beforeDir] = process.argv.slice(2);
const out = path.resolve(outArg ?? 't44-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async (dist) => {
  dist = path.resolve(dist);
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const sites = { after: await serve(afterDir), before: await serve(beforeDir) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      for (const kind of ['after', 'before']) {
        const check = (n, ok, got) => { if (kind === 'after') results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`); };
        const shot = (name) => `${out}/${name}-${label}-${mode}-${kind}.png`;
        const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
        const p = await ctx.newPage();
        const errors = []; p.on('pageerror', e => errors.push(e.message));
        const open = async (q) => { await p.goto(sites[kind].base + `?mode=${mode}&${q}`, { waitUntil: 'networkidle' }); await pause(1300); await settled(p); };
        const tap = async (l) => { const r = await l.boundingBox(); const x = r.x + r.width / 2, y = r.y + r.height / 2; await (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); await pause(1100); await settled(p); };
        const stack = p.locator(`[data-stack="${phone ? 'pile' : 'row'}"]`);
        const first = async () => (phone ? stack.locator('[role="list"]').first().getAttribute('data-top') : stack.locator('[data-stack-card]').first().getAttribute('data-stack-card'));
        const warning = stack.locator('[data-stack-card="alarm-W-release"]').first();
        // amber, a warning not an alarm (D334): the glyph's status and colour against the board's amber
        const amber = async (scope) => scope.locator('svg.ic.st').first().evaluate(el => {
          const probe = document.createElement('span'); probe.style.color = 'var(--rm-amber)'; el.closest('.rmb')?.appendChild(probe);
          const want = getComputedStyle(probe).color; probe.remove();
          return { status: el.getAttribute('data-status'), color: getComputedStyle(el).color, want };
        });
        const isAmber = (g) => g.status === 'warning' && g.color === g.want;

        // ---- 12: the warning, dismissable ----
        await open('unreleased=12');
        await p.screenshot({ path: shot('yourwork-12') });
        check('at 12 the release warning leads Your work', (await first()) === 'alarm-W-release', await first());
        if (kind === 'after') {
          const face = await warning.innerText();
          check('…titled "12 features and fixes since v0.3.1", a warning card', /12 features and fixes since v0\.3\.1/.test(face) && /Warning/.test(face) && !/Alarm/.test(face), face);
          const g = await amber(warning);
          check('…its glyph the amber warning mark', isAmber(g), g);
          await warning.screenshot({ path: shot('warning-12-card') });
          await tap(warning.locator('[data-card-title]').first());
          const dlg = p.getByRole('dialog'), text = await dlg.innerText();
          check('…opens with what it means and a Not now', /v0\.4\.0/.test(text) && (await dlg.getByRole('button', { name: 'Not now' }).count()) === 1, text);
          const dg = await amber(dlg);
          check('…its head says Warning, in amber', /Warning/.test(text) && !/Needs you/.test(text) && isAmber(dg), { text: text.slice(0, 80), ...dg });
          await p.screenshot({ path: shot('warning-12-open') });
          await dlg.getByRole('button', { name: 'Not now' }).click(); await pause(1200); await settled(p);
          check('…and Not now hides it', (await stack.locator('[data-stack-card="alarm-W-release"]').count()) === 0);
        }

        // ---- 23: past 20, Not now still (T197); v0.4.0 ready, its Cut item in Your work ----
        await open('unreleased=23');
        await p.screenshot({ path: shot('yourwork-23') });
        check('at 23 the release warning leads Your work', (await first()) === 'alarm-W-release', await first());
        check('…with "Cut v0.4.0" in Your work', (await stack.locator('[data-stack-card="R-cut-v0.4.0"]').count()) === 1);
        if (kind === 'after') {
          const g = await amber(warning);
          check('…still the amber warning mark past 20', isAmber(g) && /Warning/.test(await warning.innerText()), g);
          await tap(warning.locator('[data-card-title]').first());
          const dlg = p.getByRole('dialog'), text = await dlg.innerText();
          check('…opens with a Not now and no "past 20" note (T197)', /23 features and fixes/.test(text) && !/stays until a release goes out/.test(text) && (await dlg.getByRole('button', { name: 'Not now' }).count()) === 1, text);
          const dg = await amber(dlg);
          check('…its head says Warning, in amber', /Warning/.test(text) && !/Needs you/.test(text) && isAmber(dg), { text: text.slice(0, 80), ...dg });
          await p.screenshot({ path: shot('warning-23-open') });
          await p.keyboard.press('Escape'); await pause(900); await settled(p);
          // the Cut item: its notes and the tag command, Done to say go
          if (!phone) await stack.getByRole('button', { name: /^Show all/ }).first().click().catch(() => {});
          await pause(900); await settled(p);
          const cut = stack.locator('[data-stack-card="R-cut-v0.4.0"]').first();
          // the phone's pile: swipe the top card on until the Cut item is on top
          if (phone) {
            const cdp = await ctx.newCDPSession(p);
            const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
            for (let i = 0; i < 8 && (await first()) !== 'R-cut-v0.4.0'; i++) {
              const r = await stack.locator(`[data-stack-card="${await first()}"]`).first().boundingBox(), x = r.x + r.width / 2, y = r.y + r.height / 2;
              await touch('touchStart', x, y); for (let s = 1; s <= 8; s++) { await touch('touchMove', x - 220 * s / 8, y + 2); await pause(16); } await pause(150); await touch('touchEnd', 0, 0); await pause(1200);
            }
          }
          await tap(cut.locator('[data-card-title]').first());
          const c = p.getByRole('dialog'), ct = await c.innerText();
          check('"Cut v0.4.0" opens with the notes, the tag command and Done', /Features:/.test(ct) && /tag -a v0\.4\.0 main/.test(ct) && /push origin v0\.4\.0/.test(ct) && (await c.getByRole('button', { name: 'Done' }).count()) === 1, ct);
          await p.screenshot({ path: shot('cut-open') });
          await p.keyboard.press('Escape'); await pause(900);
        }

        // ---- the version tags on cards ----
        await open('unreleased=12');
        if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); await settled(p); }
        // since T51 a held card (T6) sits in Queued's Waiting list, last, under a hairline
        const col = p.locator('section[aria-label="Queued"]').first();
        await col.screenshot({ path: shot('queued-column') });
        const order = await col.evaluate(c => [...c.querySelectorAll('[data-started-list], [role="list"][aria-label="Queued"], [data-waiting-list]')].map(e => e.matches('[data-started-list]') ? 'started' : e.matches('[data-waiting-list]') ? 'waiting' : 'queued'));
        check('Queued reads started, not started, then waiting (T51)', order.join() === 'started,queued,waiting', order);
        const t6 = p.getByRole('list', { name: 'Waiting' }).locator('[role="listitem"]', { hasText: 'T6' }).first();
        await t6.scrollIntoViewIfNeeded(); await pause(300);
        await t6.screenshot({ path: shot('card-queued-t6') });
        check('the waiting T6 card in Queued shows v0.4.0', (await t6.locator('.ver').allInnerTexts()).join() === 'v0.4.0', await t6.locator('.ver').allInnerTexts());
        if (phone) { await p.getByRole('button', { name: /^In progress/ }).tap(); await pause(900); await settled(p); }
        const eng1 = p.locator('section[aria-label="In progress"] article', { hasText: 'eng1' }).filter({ hasText: 'B3' }).first();
        await eng1.scrollIntoViewIfNeeded(); await pause(300);
        await eng1.screenshot({ path: shot('card-progress-eng1') });
        check('the In progress eng1 (B3) card shows v0.4.0', (await eng1.locator('.ver').allInnerTexts()).join() === 'v0.4.0', await eng1.locator('.ver').allInnerTexts());
        check('a card without a plan shows no tag', (await p.locator('section[aria-label="In progress"] article', { hasText: 'eng5' }).first().locator('.ver').count()) === 0);
        if (kind === 'after') {
          const fit = await t6.evaluate(c => { const m = c.querySelector('.meta'); return m.scrollWidth <= m.clientWidth + 1; });
          check("the tag fits the Queued card's top line", fit);
        }

        // ---- Releases: Upcoming by planned version ----
        await open('unreleased=12&tab=done');
        await p.screenshot({ path: shot('completed-12'), fullPage: true });
        if (kind === 'after') {
          const v = await p.locator('h4[data-version]').evaluateAll(hs => hs.map(h => h.getAttribute('data-version') + ' ' + h.textContent));
          check('Upcoming lists the planned versions v0.4.0 and v0.5.0', v.length === 2 && /^v0\.4\.0 v0\.4\.0planned· waits on B3, T6/.test(v[0]) && /^v0\.5\.0/.test(v[1]), v);
          const kinds = await p.locator('[data-kind]').evaluateAll(ks => ks.map(k => k.getAttribute('data-kind')));
          check(`…each of the 12 lines with its kind (${kinds.filter(k => k === 'fix').length} fixes)`, kinds.length === 12 && kinds.includes('fix') && kinds.includes('feature'), kinds);
          await open('unreleased=23&tab=done');
            await p.screenshot({ path: shot('completed-23'), fullPage: true });
          const v23 = await p.locator('h4[data-version]').evaluateAll(hs => hs.map(h => h.textContent));
          check('at 23: v0.4.0 ready to cut, then v0.5.0 and v0.6.0 planned; the breaking line marked', /ready to cut/.test(v23[0] ?? '') && v23.length === 3 && (await p.locator('[data-kind="breaking"]').count()) === 1, v23);
          check('no sideways scroll', await p.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth + 1));
        }
        check('no page errors', errors.length === 0, errors);
        await ctx.close();
      }
    }
  }
} finally { await b.close(); sites.after.server.close(); sites.before.server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
