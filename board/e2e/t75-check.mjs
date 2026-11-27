#!/usr/bin/env node
// T75's sample checks (T77 folded in): the bar under the header is gone; its notices are cards in the bell's popover
// with an X. At 1440 and 402, dark and light, on the sample preview (the sample build, served as static files) with
// ?notices (the PM on an older doorbell, the sync failing, the PM silent 2 hours, 7 builds running; the preview's own
// note is always there): no bar and no notice text on the page, the header's 52 px, no builds line in In progress (T102),
// the bell's red dot badge in the header (beside the theme, every tab; no "updated … ago" there now), the popover's first 3 cards above the switch with "+1 more" opening the 4th (none for builds
// running), an X dismissing one, kept through a reload, a changed doorbell version bringing it back, and the dot gone
// once all are dismissed. Shots into <out>; PASS/FAIL per check; exits non-zero on a FAIL or a page error.
// Run by t75-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't75-out');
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
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const TEXTS = ['more than 3', 'older doorbell', 'harness sync failed', "hasn't updated the board", "Preview: changes aren't saved"];
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const wrap = p.locator('[data-notify]').first(), button = p.locator('[data-notify] > button').first();
      const press = l => (phone ? l.tap() : l.click());
      const go = async q => { await p.goto(base + `?mode=${mode}${q}`, { waitUntil: 'networkidle' }); await pause(900); };
      const waiting = async () => ((await wrap.getAttribute('data-notices')) ?? '').split(' ').filter(Boolean);
      const open = async () => { await press(button); await pause(800); };
      const close = async () => { await p.keyboard.press('Escape'); await pause(600); };
      const cards = () => p.locator('[data-notice]');
      const keys = () => cards().evaluateAll(l => l.map(e => e.getAttribute('data-notice')));
      // the header's right end (the bell, the theme) down to the popover's foot, at the device's scale; the phone whole-width
      const shot = async name => {
        const m = await p.locator('[data-notify-menu]').boundingBox(), x = phone ? 0 : Math.max(0, viewport.width - 720);
        await p.screenshot({ path: `${out}/${tag}-${name}.png`, clip: { x, y: 0, width: viewport.width - x, height: Math.min(viewport.height, m.y + m.height + 32) } });
      };

      await go('&notices=1');
      const page = await p.evaluate(() => document.getElementById('root')?.innerText ?? '');
      check('no bar: none of the notices\' text on the page', TEXTS.every(t => !page.includes(t)), TEXTS.filter(t => page.includes(t)));
      check('…the header sits right on Your work (nothing between)', await p.evaluate(() => {
        const h = document.querySelector('header'), s = document.querySelector('section[aria-label="Your work"]');
        let n = h.nextElementSibling; while (n && !n.contains(s)) { if (n.innerText.trim()) return false; n = n.nextElementSibling; }
        return !!n;
      }));
      const hh = await p.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height));
      check(`the header is 52 px tall (44 before T77's padding): ${hh}`, hh === 52, hh);
      if (phone) { await press(p.getByRole('navigation', { name: 'Columns' }).getByText(/^In progress/).first()); await pause(900); }
      const builds = p.locator('section[aria-label="In progress"]').first();
      check('In progress has no builds-running line (T102: the head\'s count says it)', (await builds.locator('[data-builds]').count()) === 0 && !(await builds.innerText()).includes('builds running'));
      await p.screenshot({ path: `${out}/${tag}-builds.png`, clip: await builds.evaluate(e => { const r = e.getBoundingClientRect(); return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: Math.min(innerWidth - Math.max(0, r.x - 8), r.width + 16), height: Math.min(260, r.height + 16) }; }) });
      if (phone) { await press(p.getByRole('navigation', { name: 'Columns' }).getByText(/^Ideas/).first()); await pause(900); }
      const head = await p.locator('header').first().innerText();
      check('the header has no "updated … ago" and no status dot (D-T75completed)', !/updated .* ago/.test(head) && (await p.locator('header [title*="builds running"], header [title*="updated the board"]').count()) === 0, head);
      check('the bell is in the header, just left of the theme toggle (More on the phone)', await button.evaluate((e, phone) => {
        const next = document.querySelector(phone ? 'header button[aria-label="More"]' : 'header button[title="Light or dark"]').getBoundingClientRect(), b = e.getBoundingClientRect();
        return !!e.closest('header') && next.left >= b.right - 1 && next.left - b.right < 32;
      }, phone));
      check('the bell has a red dot badge, no number', (await p.locator('[data-notice-dot]').count()) === 1 && (await p.locator('[data-notice-dot]').innerText()) === '' && await p.locator('[data-notice-dot]').evaluate(e => {
        const c = getComputedStyle(e).backgroundColor, a = getComputedStyle(e.closest('.rmb') ?? document.body).getPropertyValue('--color-error').trim();
        const probe = document.createElement('span'); probe.style.color = a; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove();
        return c === want;
      }));
      check('four notices wait: the sync, the doorbell, the PM silent, the preview', JSON.stringify((await waiting()).sort()) === JSON.stringify(['doorbell', 'preview', 'stale', 'sync']), await waiting());
      check('the bell\'s name counts them', (await button.getAttribute('aria-label'))?.endsWith('· 4 unread notices'), await button.getAttribute('aria-label'));
      await p.screenshot({ path: `${out}/${tag}-dot.png`, clip: { x: 0, y: 0, width: viewport.width, height: (await p.locator('[data-stack]').first().boundingBox()).y + 80 } });

      await open();
      const menu = p.locator('[data-notify-menu]');
      check('the popover lists the first three cards, each with an X', JSON.stringify(await keys()) === JSON.stringify(['sync', 'doorbell', 'stale']) && (await p.locator('[data-notice] button[aria-label^="Dismiss: "]').count()) === 3, await keys());
      const more = p.locator('[data-notice-more]');
      check('…and "+1 more" under them', (await more.count()) === 1 && (await more.innerText()).trim() === '+1 more');
      check('…none for builds running', !(await menu.innerText()).includes('builds running'));
      // D-T75what: each card a solid fill (no gradient), brighter than the popover's own by luminance, in both modes
      const fill = await p.evaluate(() => {
        const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g = cv.getContext('2d', { willReadFrequently: true });
        const lum = c => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = c; g.fillRect(0, 0, 1, 1); const [r, gg, b] = g.getImageData(0, 0, 1, 1).data;
          const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
        const menu = getComputedStyle(document.querySelector('[data-notify-menu]')).backgroundColor;
        const cards = [...document.querySelectorAll('[data-notice]')].map(e => { const cs = getComputedStyle(e); return { image: cs.backgroundImage, bg: cs.backgroundColor, inner: [...e.querySelectorAll('*')].some(x => getComputedStyle(x).backgroundImage !== 'none') }; });
        return { menu, menuLum: lum(menu), cards: cards.map(c => ({ ...c, lum: lum(c.bg) })) };
      });
      check(`each card is one solid fill, no gradient (${fill.cards.map(c => c.bg).join(', ')})`, fill.cards.length === 3 && fill.cards.every(c => c.image === 'none' && !c.inner && c.bg !== 'rgba(0, 0, 0, 0)'), fill.cards);
      check(`…brighter than the popover (${fill.menu}, L ${fill.menuLum.toFixed(4)}; cards L ${fill.cards.map(c => c.lum.toFixed(4)).join(', ')})`, fill.cards.every(c => c.lum > fill.menuLum), fill);
      check('…the doorbell\'s text', (await p.locator('[data-notice="doorbell"]').innerText()).includes('The PM is on an older doorbell; restart the PM when convenient.'));
      check('…above the Notifications switch', await p.evaluate(() => {
        const l = document.querySelector('[data-notice-list]').getBoundingClientRect(), r = document.querySelector('[data-notify-row]').getBoundingClientRect();
        return l.bottom <= r.top;
      }));
      check('…all of it inside the window', await menu.evaluate(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), await menu.boundingBox());
      check('…nothing on the board paints over it', await p.evaluate(() => [...document.querySelectorAll('[data-notice], [data-notify-row]')].every(e => {
        const r = e.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-notify-menu]');
      })));
      await shot('popover');
      // the keyboard (T75 review): focus opens on the first X; Tab walks the three X, "+1 more" and the switch, the
      // popover open throughout; one more Tab leaves it, closed, focus back on the bell
      if (!phone) {
        await close(); await button.focus(); await p.keyboard.press('Enter'); await pause(800);
        const at = () => p.evaluate(() => { const a = document.activeElement; return a?.closest('[data-notice]') ? 'x:' + a.closest('[data-notice]').getAttribute('data-notice') : a?.hasAttribute('data-notice-more') ? 'more' : a?.closest('[data-notify-row]') ? 'switch' : a?.closest('[data-notify]') && a.tagName === 'BUTTON' ? 'bell' : a?.tagName ?? 'none'; });
        const walk = [await at()];
        for (let n = 0; n < 4; n++) { await p.keyboard.press('Tab'); await pause(150); walk.push(await at()); }
        check('Tab walks the X buttons, "+1 more" and the switch, the popover open', JSON.stringify(walk) === JSON.stringify(['x:sync', 'x:doorbell', 'x:stale', 'more', 'switch']) && (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 1, walk);
        await p.keyboard.press('Shift+Tab'); await pause(150);
        check('…Shift+Tab steps back', (await at()) === 'more', await at());
        await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await pause(700);
        check('…and Tab past the switch closes it, focus on the bell', (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 0 && (await at()) === 'bell', await at());
        await open();
      }
      await press(more); await pause(700);
      check('"+1 more" opens the fourth (the preview\'s note); it goes', JSON.stringify(await keys()) === JSON.stringify(['sync', 'doorbell', 'stale', 'preview']) && (await more.count()) === 0, await keys());
      check('…focus on its X', await p.evaluate(() => document.activeElement?.closest('[data-notice]')?.getAttribute('data-notice') === 'preview'));
      await shot('more');

      check('each X is named for its notice', (await p.locator('[data-notice="doorbell"] .notice-x').getAttribute('aria-label')) === 'Dismiss: The PM is on an older doorbell; restart the PM when convenient.');
      await press(p.locator('[data-notice="doorbell"] button[aria-label^="Dismiss: "]')); await pause(700);
      check('…focus moves to the next card\'s X', await p.evaluate(() => document.activeElement?.classList.contains('notice-x') && document.activeElement.closest('[data-notice]')?.getAttribute('data-notice') === 'stale'),
        await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)));
      check('X dismisses the doorbell\'s card; the others stay', JSON.stringify((await keys()).sort()) === JSON.stringify(['preview', 'stale', 'sync']), await keys());
      check('…the popover stays open', (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 1);
      await shot('dismissed');
      await close();
      await go('&notices=1');
      check('a reload keeps it dismissed', !(await waiting()).includes('doorbell'), await waiting());
      await go('&notices=2');
      check('a new doorbell version brings it back', (await waiting()).includes('doorbell'), await waiting());

      // Releases: the same bell in the same place, its cards there too
      if (phone) { await press(p.getByRole('button', { name: 'More' })); await pause(500); await press(p.getByRole('button', { name: /^Releases/ }).first()); }
      else await press(p.getByRole('tab', { name: /^Releases/ }).first());
      await pause(900);
      check('on Releases: the bell, its dot, in the header', (await p.locator('header [data-notify]').count()) === 1 && (await p.locator('[data-notice-dot]').count()) === 1 && (await p.locator('section[aria-label="Your work"]').count()) === 0);
      await p.screenshot({ path: `${out}/${tag}-completed.png`, clip: { x: 0, y: 0, width: viewport.width, height: Math.min(viewport.height, 400) } });
      await open();
      check('…its popover lists the cards', (await cards().count()) >= 3 && (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 1, await keys());
      check('…its foot names the release ("v0.3.0", T108)', (await p.locator('[data-notify-menu] [data-release]').innerText().catch(() => '')).trim() === 'v0.3.0', await p.locator('[data-notify-menu] [data-release]').count());
      await shot('completed-popover');
      await close();
      if (phone) {
        await press(p.getByRole('button', { name: 'More' })); await pause(500);
        check('the phone\'s More menu names the harness copy; the bell\'s popover doesn\'t', /^harness [0-9a-f]{7}$/.test((await p.locator('header [data-harness]').innerText().catch(() => '')).trim()) && (await p.locator('[data-notify-menu] [data-harness]').count()) === 0);
        await p.screenshot({ path: `${out}/${tag}-more-menu.png`, clip: { x: 0, y: 0, width: viewport.width, height: Math.min(viewport.height, 480) } });
        await press(p.getByRole('button', { name: 'More' })); await pause(400);
      }
      await go('&notices=2');

      await open();
      // the list stacks again each time it opens: dismiss what shows until none are left
      for (let n = 0; n < 8 && (await cards().count()) > 0; n++) { await press(cards().first().locator('button[aria-label^="Dismiss: "]')); await pause(500); }
      check('all dismissed: no cards, the switch stays', (await cards().count()) === 0 && (await p.locator('[data-notice-list]').count()) === 0 && (await p.locator('[data-notify-row]').count()) === 1);
      await shot('none');
      await close();
      check('…and the bell has no dot, its name as before', (await p.locator('[data-notice-dot]').count()) === 0 && /^Notifications: o(n|ff)$/.test((await button.getAttribute('aria-label')) ?? ''), await button.getAttribute('aria-label'));
      await ctx.close();
    }
  }
} finally {
  await b.close();
  server.close();
}
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
