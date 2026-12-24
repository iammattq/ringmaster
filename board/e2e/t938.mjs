// T938: the arrows beside the date on Metrics' Month, dark, on the fixture's 30 days. Frames into $HEAVY_OUT:
//   middle-{390,1440}-{before,after}   a day in the middle of the window
//   first-, last-{390,1440}-after      each end, its arrow disabled
//   pressed-{390,1440}-after           one press of the left arrow from the last day: the first chart's column moved too
// Checked too: every chart and the date follow a press, the date and medians share one line, nothing below moved, and on
// a phone each arrow takes a touch over 44 x 44 px.
// Usage: node e2e/t938.mjs <base's built dist> [picture…]   (from board/ on the PC; t938-pc.sh builds both)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const out = process.env.HEAVY_OUT, [base, ...only] = process.argv.slice(2);
const json = f => JSON.parse(fs.readFileSync(new URL('./fixture/' + f, import.meta.url)));
const state = { ...json('state.json'), metrics: json('metrics.json') }, month = json('month-t471.json'), landed = json('landed-t525.json');
const days = month.days.map(d => d.day), last = days.length - 1, middle = days.indexOf('2026-11-25');
const words = i => new Date(days[i] + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const errors = [], chartTop = {};
try {
  for (const [phase, dir] of [['before', base], ['after', 'dist']]) {
    const server = await preview({ configFile: false, build: { outDir: resolve(dir) }, preview: { host: '127.0.0.1', port: 0 } });
    for (const width of [390, 1440]) {
      const phone = width === 390;
      const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
      page.setDefaultTimeout(8000);
      page.on('pageerror', e => { errors.push(e.message); console.error(e); });
      await page.clock.setFixedTime(new Date(state.recordedAt));
      await page.routeWebSocket('**/api/live*', ws => ws.send(JSON.stringify({ type: 'state', state })));
      await page.route('**/api/**', r => r.fulfill({ json: { state, month, landed }[new URL(r.request().url()).pathname.split('/').at(-1)] ?? {} }));
      await page.goto(server.resolvedUrls.local[0] + '?mode=dark&tab=metrics&metrics=month', { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
      const charts = page.locator('[data-month] [role=group]').first(), date = page.locator('.month-day .date');
      const prev = page.getByRole('button', { name: 'Previous day' }), next = page.getByRole('button', { name: 'Next day' });
      const pick = async i => {
        await charts.press('Home');
        for (let n = 0; n < i; n++) await charts.press('ArrowRight');
        await charts.evaluate(el => { el.blur(); scrollTo(0, 0); });
        await page.waitForTimeout(300);
      };
      const shows = async i => {
        assert.equal((await date.locator('b').innerText()).trim(), words(i));
        const picked = await page.locator('[data-col][fill="var(--m-sel)"]').evaluateAll(els => els.map(e => e.dataset.col));
        assert.ok(picked.length > 3 && picked.every(d => d === days[i]), `${words(i)}: the charts show ${picked}`);
      };
      const shot = async frame => {
        const name = `${frame}-${width}-${phase}`;
        if (!only.length || only.includes(name)) await page.screenshot({ path: `${out}/${name}.png` });
      };
      await pick(middle); await shows(middle);
      const top = await page.locator('.model-chart').evaluate(e => e.getBoundingClientRect().top);
      if (phase === 'before') { chartTop[width] = top; await shot('middle'); await page.close(); continue; }
      assert.ok(Math.abs(top - chartTop[width]) < 1, `at ${width} the tiles moved by ${top - chartTop[width]}px`);
      await shot('middle');
      // every day of the window: the date line stays one line inside the page, and the arrows stay where they are
      const at = async () => date.evaluate(e => {
        const box = q => e.querySelector(q).getBoundingClientRect(), [l, d, r, m] = ['button[aria-label^=P]', 'b', 'button[aria-label^=N]', ':scope>span'].map(box);
        const mid = b => b.top + b.height / 2;
        return { left: l.left, right: r.left, gap: m.left - r.right, off: Math.max(...[l, r, m].map(b => Math.abs(mid(b) - mid(d)))), wide: document.documentElement.scrollWidth - innerWidth, lines: d.height };
      });
      await pick(0);
      const first = await at();
      for (let i = 0; i <= last; i++) {
        await shows(i);
        const here = await at();
        assert.ok(here.off < 1.5 && here.gap >= 8 && here.wide <= 0 && here.lines < 24, `${words(i)} at ${width}: ${JSON.stringify(here)}`);
        assert.ok(Math.abs(here.left - first.left) < 0.5 && Math.abs(here.right - first.right) < 0.5, `${words(i)} at ${width}: an arrow moved`);
        assert.deepEqual([await prev.isDisabled(), await next.isDisabled()], [i === 0, i === last]);
        if (i === 0) await shot('first');
        if (i < last) await (phone ? next.tap() : next.click());
      }
      console.log(width, 'the date line', JSON.stringify(first));
      // any date of the year fits the width the date keeps, so the arrows stay put in every month
      const [widest, room] = await date.locator('b').evaluate(b => {
        const probe = b.parentElement.appendChild(b.cloneNode());
        probe.style.cssText = 'min-width:0; position:absolute; white-space:nowrap';
        let most = 0;
        for (let n = 0; n < 7 * 366; n++) {
          probe.textContent = new Date(2026, 0, 1 + n, 12).toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
          most = Math.max(most, probe.getBoundingClientRect().width);
        }
        probe.remove();
        return [most, parseFloat(getComputedStyle(b).minWidth)];
      });
      console.log(width, 'the widest date', widest, 'of', room);
      assert.ok(widest <= room, `at ${width} a date is ${widest}px wide, over ${room}px`);
      await pick(last); await shot('last');
      if (phone) await pick(middle), console.log('touch areas', JSON.stringify(await Promise.all([prev, next].map(b => b.evaluate(e => {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = (dx, dy) => document.elementFromPoint(x + dx, y + dy)?.closest('button') === e;
        const reach = (dx, dy) => { let n = 0; while (n < 40 && hit(dx * (n + 0.5), dy * (n + 0.5))) n++; return n; };
        return { wide: reach(-1, 0) + reach(1, 0), tall: reach(0, -1) + reach(0, 1) };
      })).map(p => p.then(a => { assert.ok(a.wide >= 44 && a.tall >= 44, 'a touch area is ' + JSON.stringify(a)); return a; })))));
      await pick(last);
      await (phone ? prev.tap() : prev.click());
      await shows(last - 1);
      await page.waitForTimeout(300);
      const column = await page.locator('[data-chart=sessions] [data-col][fill="var(--m-sel)"]').boundingBox();
      assert.ok(column.y + column.height <= page.viewportSize().height, 'the first chart is under the fold');
      await shot('pressed');
      await page.close();
    }
    await server.close();
  }
  assert.deepEqual(errors, []);
  console.log('t938: all checks passed');
} finally { await browser.close(); }
