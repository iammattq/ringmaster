#!/usr/bin/env node
// The board's preview on the sample project (pnpm build:sample), on the PC: served as static files, played by mouse at
// 1440 and by touch at 402 (Chromium's input layer, CDP), with PASS/FAIL per check: the project switcher (LY4) with
// Reduce Motion, the PM's vitals (T31) and strip (T137, T148: its icons' loop in WebKit too) in the PM's panel, and the
// switcher's morph in real time (<out>/morph-*). Logic only: the designer's iPhone is the real test.
//   sh -c 'cd board && pnpm build:sample && node e2e/sample-check.mjs <out>'
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mapUp, pmPanel } from './flow-lib.mjs';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 'sample-out');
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
const startup = page => page.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {}).then(() => mapUp(page));
/** The PM's panel, from the PM's stop on the map. */
const box = async l => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r }; };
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
    // on the map's bare ground, at the screen's left edge
    { const x = 12, y = viewport.height * .7; await (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); }
    await pause(800);
    // a ring that shows: the focused element's drawn focus ring (box-shadow), not only :focus-visible
    const ring = () => p.evaluate(() => !!document.activeElement && getComputedStyle(document.activeElement).boxShadow !== 'none');
    // a tap outside on something that takes no focus leaves focus where the tap was (the page), as menus do
    { const f = await focused(), shadow = await p.evaluate(() => getComputedStyle(document.activeElement).boxShadow);
      check(`after a pointer close no focus ring shows, an earlier keyboard close aside (focus on ${f}, its shadow ${shadow})`, ['button', 'BODY', 'svg'].includes(f) && !(await ring())); }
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
          for (const e of [m, ...m.querySelectorAll('[role="option"], [role="listbox"], .switcher-list')]) forms.add(getComputedStyle(e).transform);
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

  // the PM's strip (T137, T139; over T31, D303, D313): in the PM's panel, desktop and phone alike, straight on
  // the card (T808: no edge, ground or shadow of its own); its head "PM" with the state's glyph, word, timer, the context ring and the cost, the
  // head a button opening the PM's dialog; under it the sample's 5 log lines, newest first (T840), each with its kind's icon and
  // its age at the right. Nothing of the PM in the header. Restart PM shows only when offered (red,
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
  /** The strip's shape in the panel, and its lines. */
  const stripShape = (p) => p.evaluate(() => {
    const s = document.querySelector('[data-pm-log]'); if (!s) return null;
    const cs = getComputedStyle(s), r = s.getBoundingClientRect(), inner = r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
    const lines = [...s.querySelectorAll('.pm-lines > li')].map(li => { const t = li.querySelector('.pm-text').getBoundingClientRect(), a = li.querySelector('.pm-age')?.getBoundingClientRect(), i = li.querySelector('.pm-kind svg')?.getBoundingClientRect();
      return { kind: li.dataset.kind, icon: !!i && i.width > 0, ageRight: a ? Math.round(inner - a.right) : null, ageAfter: a ? a.left >= t.right - 1 : false, rows: Math.round(t.height / parseFloat(getComputedStyle(li.querySelector('.pm-text')).lineHeight)) }; });
    return { bg: cs.backgroundColor, border: cs.borderTopWidth, shadow: cs.boxShadow,
      over: [...s.querySelectorAll('.pm-head, .pm-lines')].some(e => e.scrollWidth > e.clientWidth + 1), lines, header: !!document.querySelector('header [data-pm-vitals], header [data-pm-icon], header [data-pm-centre]') };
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
    let on = s; while (on.parentElement && getComputedStyle(on).backgroundColor === 'rgba(0, 0, 0, 0)') on = on.parentElement;   // the card it lies on
    const card = getComputedStyle(on).backgroundColor, words = probe('--color-text-secondary');
    return [...s.querySelectorAll('.pm-lines > li')].map(li => { const icon = getComputedStyle(li.querySelector('.pm-kind svg')).color;
      return { kind: li.dataset.kind, icon, want: probe(TINTS[li.dataset.kind]), text: getComputedStyle(li.querySelector('.pm-text')).color, words, contrast: contrast(icon, card) }; });
  }, TINTS);
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) scene(async results => {
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): PM strip: ${n}`);
    const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    const tap = async (l) => { const r = await box(l); return phone ? p.touchscreen.tap(r.x, r.y) : p.mouse.click(r.x, r.y); };
    const go = async (q) => { await p.goto(`${base}?${q}`, { waitUntil: 'networkidle' }); await startup(p); await pause(900); await pmPanel(p); };
    for (const pm of ['working', 'idle', 'waiting', 'amber', 'red', 'unpriced', 'none']) {
      for (const mode of ['dark', 'light']) {
        await go(`mode=${mode}&pm=${pm}`);
        if (await p.locator('[data-pm-log]').count()) await p.locator('[data-pm-log]').first().screenshot({ path: `${out}/pm-${label}-${pm}-${mode}.png` });
        if (pm === 'working') { const w = await stripShape(p);
          check(`${mode}: straight on the card: no edge (${w?.border}), ground (${w?.bg}) or shadow (${w?.shadow}) of its own`,
            !!w && w.border === '0px' && w.bg === 'rgba(0, 0, 0, 0)' && w.shadow === 'none');
          const t = await tints(p);
          check(`${mode}: each icon in its kind's levain colour (${t.map(l => `${l.kind} ${l.icon}${l.icon === l.want ? '' : ' want ' + l.want}`).join('; ')}), each a different colour from the next, at least 3:1 on the card (${t.map(l => l.contrast).join(' ')}); the words keep theirs`,
            t.length === 5 && t.every(l => l.icon === l.want && l.text === l.words && l.contrast >= 3) && new Set(t.map(l => l.icon)).size === 5); }
      }
      const s = await stripShape(p);
      if (!s) { check(`${pm}: the strip is there`, false); continue; }
      if (pm === 'working') {
        check('nothing of the PM in the header', !s.header);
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
    const d = p.getByRole('dialog').and(p.locator(':not(:has([data-pm-panel]), [data-pm-panel])'));   // the panel is one itself
    await tap(p.locator(HEAD + ' .pm-open')); await pause(800);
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
    await pmPanel(p);
    const r = await p.evaluate(() => { const b = document.querySelector('[data-pm-head] .pm-restart-icon[data-offered]'); if (!b) return null;
      return { colour: getComputedStyle(b).color, turn: getComputedStyle(b.querySelector('.pm-restart-turn > .lucide')).animationName, rays: [...b.querySelectorAll('[data-restart-rays] .ray')].map(x => getComputedStyle(x).animationName + ' ' + getComputedStyle(x).opacity) }; });
    check(`Restart offered is red and still (${r?.colour}; turn ${r?.turn}; rays ${[...new Set(r?.rays ?? [])].join(', ')})`, !!r && red(r.colour) && r.turn === 'none' && r.rays.every(x => x === 'none 0'));
    const icons = await p.evaluate(() => [...document.querySelectorAll('[data-pm-log] .pm-kind, [data-pm-log] .pm-kind > .lucide')].map(e => getComputedStyle(e).animationName));
    check(`the log's icons don't move: no ease-in, no loop (${[...new Set(icons)].join(', ')}, ${icons.length} elements)`, icons.length === 10 && icons.every(x => x === 'none'));
    await p.goto(`${base}?mode=dark&pm=working&context`, { waitUntil: 'networkidle' }); await startup(p); await pause(900); await pmPanel(p);
    const timeOf = q => p.locator(q).first().evaluate(e => getComputedStyle(e).transitionDuration);
    const ring = await timeOf('[data-pm-head] [data-pm-tokens] [data-part="arc"]');
    // the warning is a card in For you, its bar with it
    await p.keyboard.press('Escape'); await pause(900); await p.locator('.fy-bar').tap(); await pause(900);
    const bar = await timeOf('[data-ctx-bar] [data-part="fill"]').catch(() => 'none drawn');
    check(`the ring and the warning's bar don't animate (ring ${ring}, bar ${bar})`, ring === '0s' && bar === '0s');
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
        await pmPanel(p);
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

  // the switcher's morph in real time: a recording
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
    s += await trace('switcher close by a tap outside', '[data-switcher-menu]', () => press(12, viewport.height * .7)); await pause(800);
    { const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} (logic only): switcher: ${n}`);
      const rows = closing.split('\n').slice(1).filter(l => /^\d+ \d/.test(l)).map(l => l.split(' ').map(Number));
      const w0 = rows[0]?.[3], at100 = rows.find(r => r[0] >= 100), gone = rows.find(r => r[5] === 0);
      check(`the close starts collapsing at once, with the rows leaving (width ${w0} → ${at100?.[3]} px at ${at100?.[0]} ms) and is gone by ${gone?.[0]} ms`, !!at100 && at100[3] < w0 - 20 && !!gone && gone[0] <= 300);
      check('…and after a tap outside, the button shows no focus ring', (await p.evaluate(() => getComputedStyle(document.activeElement).boxShadow)) === 'none'); }
    fs.writeFileSync(`${out}/morph-trace-${label}.txt`, s);
    await ctx.close();
  });

  const outs = await runScenes(scenes, Number(process.env.SAMPLE_PAGES) || 4);
  results.push(...outs.flat());
  if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
} finally { await b.close(); server.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
