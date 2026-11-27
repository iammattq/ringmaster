#!/usr/bin/env node
// T52: the stage strips in colour, and their tooltip, on the sample project (its fixture has a card at every stage).
// On the PC, through t52.sh: node e2e/t52-check.mjs <out> <after dist> <main dist>
//   - each stage's colour on Queued and In progress cards, desktop 1440 and phone 402, dark and light: the word and
//     every filled pip in the stage's token (Queued, Briefed neutral; Building the accent; Review info; For you amber;
//     Merged success), one colour per strip, the four colours told apart; each word's contrast against what it lies on
//   - the tooltip: after a 300 ms hover (not before), at once on keyboard focus, on a tap at 402 without opening the
//     card (a tap elsewhere on the card still opens it); its six rows, the current one marked and coloured, Building's
//     step, the stage's line; closes on leave, a tap outside and Escape; inside the window
//   - captures: Queued and In progress, main's strips beside these, each theme and width; the tooltip open
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't52-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = process.argv[4] && path.resolve(process.argv[4]);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = main ? await serve(main) : null;
const contrast = [];

// every strip on the page: its stage, its word's and filled pips' colours, the token it should take, and the word's
// contrast against the first opaque background behind it
const strips = p => p.evaluate(() => {
  const rgb = c => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = c => { const [r, g, b] = rgb(c).slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const behind = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (rgb(c).length === 3 || rgb(c)[3] === 1) return c; } return 'rgb(255, 255, 255)'; };
  const probe = v => { const e = document.createElement('i'); e.style.color = v; document.querySelector('.rmb').append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
  const want = { queued: probe('var(--color-text-muted)'), briefed: probe('var(--color-text-muted)'), building: probe('var(--color-border-focus)'), review: probe('var(--color-info-fg)'), you: probe('var(--rm-amber)'), merged: probe('var(--color-success-fg)') };
  return [...document.querySelectorAll('button.strip')].filter(s => s.getClientRects().length).map(s => {
    const w = s.querySelector('.word'), card = s.closest('[data-id], article');
    const region = s.closest('[role="region"][aria-label], section[aria-label]')?.getAttribute('aria-label') ?? '';
    return {
      col: region, stage: s.dataset.stage, word: w.textContent, where: card?.getAttribute('data-id') ?? card?.innerText.split('\n')[0] ?? '?',
      colour: getComputedStyle(w).color, pips: [...s.querySelectorAll('.pips i[data-on], .pips i[data-at]')].map(i => getComputedStyle(i).backgroundColor),
      // since T56 a light started card has the cards' fill, so For you's word takes its amber there too
      want: want[s.dataset.stage], wordWant: want[s.dataset.stage], ratio: ratio(getComputedStyle(w).color, behind(s)), bg: behind(s),
    };
  });
});
const tipNow = p => p.evaluate(() => {
  const t = document.querySelector('[role="tooltip"].stage-tip');
  if (!t) return null;
  const r = t.getBoundingClientRect(), now = t.querySelector('li[aria-current]');
  return {
    rows: [...t.querySelectorAll('li')].map(l => l.textContent), now: now?.textContent, nowColour: now && getComputedStyle(now).color,
    line: t.querySelector('p')?.textContent, opacity: +getComputedStyle(t).opacity, bg: getComputedStyle(t).backgroundColor,
    inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
  };
});
const dialogs = p => p.getByRole('dialog').count();

try {
  for (const mode of ['dark', 'light']) {
    for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}`);
      const open = async base => {
        const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
        // T33's and T52's checks look at the started cards open (T57 folds them by default; t57-check.mjs checks the fold)
        await ctx.addInitScript(() => { try { localStorage.setItem('rm-started-open', '1'); } catch {} });
        const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
        await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
        return { ctx, p };
      };
      // the columns, after and (when given) main's, each captured on its own
      const shoot = async (p, who) => {
        const shots = {};
        for (const col of ['Queued', 'In progress']) {
          if (phone) { await p.getByRole('button', { name: new RegExp('^' + col) }).first().tap(); await pause(900); }
          const region = p.getByRole('region', { name: col, exact: true });
          const f = `${out}/${label}-${mode}-${col === 'Queued' ? 'queued' : 'progress'}-${who}.png`;
          await region.screenshot({ path: f }); shots[col] = f;
        }
        return shots;
      };
      const { ctx, p } = await open(A.base);
      // every column is in the page (the phone pages through them), so one pass reads them all
      const s = await strips(p);
      const seen = [...new Set(s.map(x => x.stage))].sort();
      check(`every stage shows (${seen.join(', ')})`, ['briefed', 'building', 'merged', 'queued', 'review', 'you'].every(x => seen.includes(x)));
      for (const x of s) {
        const one = x.pips.every(c => c === x.want) || ['queued', 'briefed'].includes(x.stage);
        check(`${x.where} in ${x.col}: ${x.word} in its colour (${x.colour}, pips ${[...new Set(x.pips)].join(' ')}; want ${x.wordWant}, pips ${x.want})`, x.colour === x.wordWant && one && x.pips.length > 0);
        contrast.push(`${label} ${mode} ${x.col} ${x.where} ${x.word}: ${x.ratio.toFixed(2)}:1 (${x.colour} on ${x.bg})`);
        check(`…its word at ${x.ratio.toFixed(2)}:1 against ${x.bg}`, x.ratio >= 4.5);
      }
      const hues = Object.fromEntries(s.map(x => [x.stage, x.want]));
      check(`Building, Review, For you and Merged told apart (${['building', 'review', 'you', 'merged'].map(k => hues[k]).join(', ')})`, new Set(['building', 'review', 'you', 'merged'].map(k => hues[k])).size === 4);
      const ours = await shoot(p, 'after');

      if (!phone) {
        // hover: not before 300 ms, then the six rows
        const queued = p.getByRole('region', { name: 'Queued', exact: true });
        const b3 = queued.locator('[data-started="B3"] .strip');
        await p.mouse.move(2, 2); await b3.scrollIntoViewIfNeeded(); await b3.hover(); await pause(150);
        check('no tooltip 150 ms into a hover', (await tipNow(p)) === null);
        await pause(350);
        const t = await tipNow(p);
        check(`after 300 ms, the tooltip: ${t && t.rows.join(' / ')} — ${t?.line}`, !!t && t.rows.length === 6 && t.now === 'Building · step 2 of 4' && t.line === 'A member is building it' && t.inside);
        check(`…its current row in Building's colour (${t?.nowColour})`, !!t && t.nowColour === hues.building);
        await p.screenshot({ path: `${out}/${label}-${mode}-tip-hover.png`, clip: await p.evaluate(() => { const r = document.querySelector('.stage-tip').getBoundingClientRect(), s = document.querySelector('[data-started="B3"]').getBoundingClientRect(); const x = Math.min(r.left, s.left) - 16, y = Math.min(r.top, s.top) - 16; return { x, y, width: Math.max(r.right, s.right) + 16 - x, height: Math.max(r.bottom, s.bottom) + 16 - y }; }) });
        await p.mouse.move(2, 2); await pause(300);
        check('moving off closes it', (await tipNow(p)) === null);
        // a mouse click on the strip shows it at once and opens nothing
        await b3.click(); await pause(200);
        check('a click on the strip shows it at once, and opens no dialog', (await tipNow(p)) !== null && (await dialogs(p)) === 0);
        await p.mouse.move(2, 2); await pause(300);
        // keyboard: Tab from the card to its strip shows it at once; Escape closes it
        await queued.locator('[data-started="B5"]').focus(); await p.keyboard.press('Tab'); await pause(120);
        const f = await tipNow(p);
        check(`Tab onto B5's strip shows it at once (${f?.now}; ${f?.line})`, !!f && f.now === 'Review' && f.line === 'Done; the PM is reviewing it' && (await p.evaluate(() => document.activeElement?.classList.contains('strip'))));
        await p.screenshot({ path: `${out}/${label}-${mode}-tip-focus.png` });
        await p.keyboard.press('Escape'); await pause(250);
        check('Escape closes it, focus stays on the strip, no dialog', (await tipNow(p)) === null && (await dialogs(p)) === 0 && (await p.evaluate(() => document.activeElement?.classList.contains('strip'))));
      } else {
        // the phone: a tap on the strip shows it and doesn't open the card
        // from the top, at rest (T57: the column is a row taller, so earlier steps can leave the page mid-scroll)
        await p.evaluate(() => scrollTo(0, 0)); await pause(300);
        await p.getByRole('button', { name: /^Queued/ }).first().tap(); await pause(900);
        const queued = p.getByRole('region', { name: 'Queued', exact: true });
        const b6 = queued.locator('[data-started="B6"]');
        await b6.scrollIntoViewIfNeeded(); await pause(300);
        await b6.locator('.strip').tap(); await pause(300);
        const t = await tipNow(p);
        check(`a tap on B6's strip shows the tooltip (${t?.now}; ${t?.line}), inside the window`, !!t && t.now === 'For you' && t.line === 'Waiting on you: a look or a merge' && t.inside);
        check('…and doesn\'t open the card', (await dialogs(p)) === 0);
        await p.screenshot({ path: `${out}/${label}-${mode}-tip-tap.png` });
        // a tap elsewhere on the card closes it and opens the card, as today
        await b6.locator('.title').tap(); await pause(1100);
        check(`a tap elsewhere on the card opens it (${await dialogs(p)} dialog) and closes the tooltip`, (await dialogs(p)) === 1 && (await tipNow(p)) === null);
        await p.keyboard.press('Escape'); await pause(1000);
        // a tap outside the card closes it; so does Escape
        await b6.scrollIntoViewIfNeeded(); await pause(300);
        await b6.locator('.strip').tap(); await pause(300);
        const shown = (await tipNow(p)) !== null;
        await p.getByRole('region', { name: 'Queued', exact: true }).locator('.col-head').first().tap({ timeout: 2000 }).catch(() => p.touchscreen.tap(200, 40)); await pause(300);
        check('a tap outside closes it', shown && (await tipNow(p)) === null && (await dialogs(p)) === 0);
        await b6.scrollIntoViewIfNeeded(); await pause(300);
        await b6.locator('.strip').tap(); await pause(300); await p.keyboard.press('Escape'); await pause(300);
        check('Escape closes it', (await tipNow(p)) === null);
      }
      await ctx.close();

      // main's columns, for the side-by-side
      if (M) {
        const m = await open(M.base);
        const theirs = await shoot(m.p, 'main');
        await m.ctx.close();
        for (const col of ['Queued', 'In progress']) {
          const pg = await b.newPage({ viewport: { width: 400, height: 400 } });
          const img = f => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
          await pg.setContent(`<body style="margin:0;background:${mode === 'dark' ? '#0d0d0d' : '#f2f2f2'};font:12px system-ui;color:${mode === 'dark' ? '#cdcdcd' : '#494949'}"><div style="display:flex;gap:24px;padding:16px;align-items:flex-start">
            <figure style="margin:0"><figcaption>main</figcaption><img src="${img(theirs[col])}" style="width:${phone ? 402 : 'auto'}px"></figure>
            <figure style="margin:0"><figcaption>T52</figcaption><img src="${img(ours[col])}" style="width:${phone ? 402 : 'auto'}px"></figure></div></body>`);
          await pg.screenshot({ path: `${out}/${label}-${mode}-${col === 'Queued' ? 'queued' : 'progress'}-beside-main.png`, fullPage: true });
          await pg.close();
        }
      }
    }
  }
  // reduced motion: the tooltip fades only (no travel)
  {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    // T33's and T52's checks look at the started cards open (T57 folds them by default; t57-check.mjs checks the fold)
    await ctx.addInitScript(() => { try { localStorage.setItem('rm-started-open', '1'); } catch {} });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(A.base + '?mode=dark', { waitUntil: 'networkidle' }); await pause(1000);
    await p.locator('[data-started="B3"]').focus(); await p.keyboard.press('Tab'); await pause(30);
    const tr = await p.evaluate(() => getComputedStyle(document.querySelector('.stage-tip')).transform);
    results.push(`${tr === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(tr) ? 'PASS' : 'FAIL'} desktop reduced motion: the tooltip fades in where it is, no travel (${tr} 30 ms in)`);
    await ctx.close();
  }
} finally { await b.close(); A.server.close(); M?.server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/contrast.txt`, contrast.join('\n') + '\n');
console.log(results.join('\n'));
console.log('\ncontrast (word against what it lies on):\n' + contrast.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
