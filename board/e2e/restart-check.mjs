#!/usr/bin/env node
// T50: Restart PM in the PM's vitals, on the sample preview (pnpm build:sample), on the PC. Desktop 1440 (the line, the
// button at its end) and phone 402 (the icon's popover, the button as a row under the line), dark and light:
//   - offered at red (?pm=red), and only then (T150): not at 188k with none, nor after two (?pm=working&compactions=2);
//   - D-T50what: the offer is the bare icon (no border or fill at rest or on hover), named "Restart PM", with a tooltip;
//     pressing it opens the confirmation ("Restart the PM?", Cancel / Restart); Cancel starts nothing, Restart runs the
//     preview's restart: on the phone "Waiting for the PM…", "Updating the handoff…", "Restarting…", then "PM restarted from its
//     handoff" (the fresh session's small context: no longer offered after); at 1440 the line's short words ("Waiting…",
//     "Handoff…", "Restarting…", "Restarted", D-T50words) with the full ones as title and name, the line never the icon;
//   - a refusal (?restartrefuse) says why in place, the button still there; a stopped restart (?restart=stopped) too;
//   - the button is no taller than the header's bar allows (28 px), outline, and the line stays at the centre at 1440.
// Shots: <out>/restart-<label>-<what>-<mode>.png. Logic and looks only: the live check on the real PM is the designer's.
// Every wait is bounded (a PC run hung here with nothing printed): page actions and reads time out at 15 s, a page load
// at 20 s, each page read in the page at 15 s, and a watchdog FAILs the run with the step it was on when nothing has moved
// for 90 s. Each step and each check prints as it happens.
//   sh -c 'cd board && pnpm build:sample && node e2e/restart-check.mjs <out>'
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 'restart-out');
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
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let at = 'start', dog = 0;
const finish = (code) => {
  clearTimeout(dog);
  fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
  console.log(`restart-check: ${results.filter(x => x.startsWith('PASS')).length} PASS, ${results.filter(x => x.startsWith('FAIL')).length} FAIL`);
  process.exit(code);
};
/** The step under way: printed, and the watchdog restarted on it. */
const step = (what) => {
  at = what;
  console.log(`… ${what}`);
  clearTimeout(dog);
  dog = setTimeout(() => { results.push(`FAIL hung for 90 s at: ${at}`); console.log(results.at(-1)); finish(1); }, 90_000);
};
/** A promise that FAILs with what it waited for when it takes longer than `ms`. */
const within = (ms, what, pr) => { let t; return Promise.race([pr, new Promise((_, no) => { t = setTimeout(() => no(new Error(`timed out after ${ms / 1000} s waiting for ${what}`)), ms); })]).finally(() => clearTimeout(t)); };
step('launching Chromium');
const b = await within(30_000, 'Chromium to launch', chromium.launch({ executablePath: exe, headless: true }));
try {

for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
  for (const mode of ['dark', 'light']) {
    const check = (n, ok, got) => { results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' — ' + JSON.stringify(got)}`); console.log(results.at(-1)); };
    step(`${label} ${mode}: a new page`);
    const ctx = await within(20_000, 'a browser context', b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) }));
    const p = await within(20_000, 'a new page', ctx.newPage()); p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(15_000);
    p.setDefaultNavigationTimeout(20_000);
    const tap = async (l) => { await l.scrollIntoViewIfNeeded(); const r = await l.boundingBox(); return phone ? p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2) : p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
    const icon = p.locator('header [data-pm-icon]').first();
    // where the restart lives: the line at the header's centre (desktop), or the popover's row (phone; and desktop when
    // a long why drops the line to the icon form)
    const ROW = '[data-pm-pop] [role="dialog"] .pm-pop-row', LINE = 'header [data-pm-centre] > [data-pm-vitals]';
    let scope = phone ? ROW : LINE;
    const button = { get l() { return p.locator(`${scope} .pm-restart button`); } }, note = { get l() { return p.locator(`${scope} .pm-restart-note`); } };
    const stepEl = { get l() { return p.locator(`${scope} .pm-restart-step`); } };
    // the confirmation (levain's ConfirmationModal, portalled to the page; it carries no dialog role, a levain gap)
    // T93: on the phone it is levain's BottomSheet, a dialog named for its title
    const modal = phone ? p.locator('[data-sheet][aria-label="Restart the PM?"]') : p.locator('h4', { hasText: 'Restart the PM?' });
    const modalButton = (name) => p.getByRole('button', { name, exact: true }).last();
    const form = () => within(15_000, 'the vitals form read in the page', p.evaluate(() => document.querySelector('header [data-pm-centre]')?.dataset.pmCentre));
    /** Where the restart shows now: the line, or the popover's row (the phone, and desktop once the line drops to the
     *  icon), opened again if it closed (it closes as the confirmation opens). */
    const follow = async () => {
      if (!phone && (await form()) !== 'icon') { scope = LINE; return; }
      scope = ROW;
      if (!(await p.locator(ROW).count()) && (await icon.count())) { await tap(icon); await pause(700); }
    };
    const open = async (q) => {
      step(`${label} ${mode}: ?${q}`);
      scope = phone ? ROW : LINE;
      await p.goto(`${base}?mode=${mode}&${q}`, { waitUntil: 'networkidle' }); await pause(900);
      if (phone && (await icon.count())) { await tap(icon); await pause(700); }
    };
    const shot = (what) => p.screenshot({ path: `${out}/restart-${label}-${what}-${mode}.png`, clip: { x: 0, y: 0, width: viewport.width, height: phone ? 170 : 56 } });

    await open('pm=working');
    check('not offered at 188k with no compactions', (await button.l.count()) === 0 && (await note.l.count()) === 0);

    // D-T50fit: on the desktop line the offer is an icon named "Restart PM", with a tooltip; the phone's row keeps the words
    const offer = async () => ({ n: await button.l.count(), text: (await button.l.innerText().catch(() => '')).trim(), name: await button.l.getAttribute('aria-label').catch(() => null) });
    const offered = (o) => o.n === 1 && o.name === 'Restart PM' && (phone ? o.text === 'Restart PM' : o.text === '');
    await open('pm=working&compactions=2');
    check('not offered after the second compaction under red (T150)', (await button.l.count()) === 0 && (await note.l.count()) === 0);
    await shot('two-compactions');

    await open('pm=red');
    const o3 = await offer();
    check('offered at red', offered(o3), o3);
    if (!phone) {
      const cost = await within(15_000, 'the line read', p.evaluate(() => { const l = document.querySelector('header [data-pm-centre] > [data-pm-vitals]'); return { cost: !!l?.querySelector('[data-pm-cost]'), title: l?.getAttribute('title') ?? '' }; }));
      check(`the line drops its cost while Restart shows; its title keeps it ("${cost.title}")`, !cost.cost && cost.title.includes('$148'), cost);
      await button.l.hover(); await pause(700);
      const tip = (await p.locator('[role="tooltip"][data-restart-tip]').innerText({ timeout: 2000 }).catch(() => '')).trim();
      check(`hovering the icon shows the tooltip "${tip}"`, tip === 'Restart PM');
      await p.mouse.move(5, 300); await pause(400);
      check('the tooltip goes when the pointer leaves', (await p.locator('[role="tooltip"][data-restart-tip]').count()) === 0);
    }
    if (!phone) {
      const c = await form();
      check('the line, with the button, stays the full line at 1440', c === 'line', c);
    }
    // D-T50what: the bare icon, no border, outline or fill, at rest and on hover
    const lookOf = () => within(15_000, "the icon's look", button.l.evaluate(e => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return { h: Math.round(r.height), bg: s.backgroundColor, border: s.borderTopWidth, outline: s.outlineStyle, shadow: s.boxShadow }; }));
    const bare = (l) => l.h <= 28 && parseFloat(l.border) === 0 && /rgba\(0, 0, 0, 0\)|transparent/.test(l.bg) && (l.outline === 'none' || l.outline === '') && l.shadow === 'none';
    const rest = await lookOf();
    check(`the bare icon at rest: no border, outline or fill (${JSON.stringify(rest)})`, bare(rest), rest);
    await shot('offer');
    if (!phone) {
      await button.l.hover(); await pause(700);
      const hover = await lookOf();
      check(`…and on hover (${JSON.stringify(hover)})`, bare(hover), hover);
      // tall enough for the tooltip under the icon
      await p.screenshot({ path: `${out}/restart-${label}-hover-${mode}.png`, clip: { x: 0, y: 0, width: viewport.width, height: 110 } });
      await p.mouse.move(5, 300); await pause(400);
    }
    // the whole page at red, as the designer sees it (1440 and 402)
    await p.screenshot({ path: `${out}/restart-${label}-red-page-${mode}.png` });
    step(`${label} ${mode}: the confirmation`);
    await tap(button.l); await pause(900);
    const dlg = await within(15_000, 'the confirmation read', p.evaluate(() => {
      const h = [...document.querySelectorAll('h4')].find(x => x.textContent?.includes('Restart the PM?')), box = h?.closest('.rounded-lg') ?? document.querySelector('[data-sheet][aria-label="Restart the PM?"]');
      return box ? { text: box.innerText.replace(/\s+/g, ' ').trim(), buttons: [...box.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean) } : null;
    }));
    check(`a press opens the confirmation: "${dlg?.text}"`, !!dlg && /Restart the PM\?/.test(dlg.text) && /writes its handoff/.test(dlg.text) && dlg.buttons.includes('Cancel') && dlg.buttons.includes('Restart'), dlg);
    await p.screenshot({ path: `${out}/restart-${label}-dialog-${mode}.png` });
    await tap(modalButton('Cancel')); await pause(900);
    await follow();
    check('Cancel closes it and starts nothing', (await modal.count()) === 0 && offered(await offer()) && (await stepEl.l.count()) === 0);
    step(`${label} ${mode}: Restart in the confirmation, and the restart's steps`);
    await tap(button.l); await pause(900);
    await tap(modalButton('Restart')); await pause(400);
    const seen = new Set(), forms = new Set();
    for (let i = 0; i < 40; i++) {
      // the line may drop to the icon form while a longer step shows (desktop): read the popover's row then
      if (!phone) forms.add(await form());
      await follow();
      const el = p.locator(`${scope} .pm-restart-step, ${scope} .pm-restart-note`).first();
      const t = (await el.innerText({ timeout: 1000 }).catch(() => '')).trim(), title = (await el.getAttribute('title', { timeout: 1000 }).catch(() => null)) ?? '';
      const key = title ? `${t} [${title}]` : t;
      if (t && !seen.has(key)) { seen.add(key); await shot('step-' + seen.size); }
      if (t.startsWith('PM restarted') || t === 'Restarted') break;
      await pause(250);
    }
    const steps = [...seen];
    if (!phone) check(`desktop: the vitals' form while the restart ran: ${[...forms].join(', ')} (the line at 1440 throughout)`, forms.size === 1 && forms.has('line'), [...forms]);
    // D-T50words: the desktop line shows the short words, the full ones in the title (and accessible name); the phone's
    // popover row shows the full words
    const want = phone ? ['Waiting for the PM…', 'Updating the handoff…', 'Restarting…', 'PM restarted from its handoff']
      : ['Waiting… [Waiting for the PM…]', 'Handoff… [Updating the handoff…]', 'Restarting…', 'Restarted [PM restarted from its handoff]'];
    check(`each step shows while it runs, then the outcome: ${steps.join(' → ')}`, want.every(s => steps.includes(s)), steps);

    await open('pm=red&restartrefuse');
    await tap(button.l); await pause(900); await tap(modalButton('Restart')); await pause(900);
    await follow();
    if (!phone) check(`desktop: the long why drops the line to the icon form, its row holds it (${await form()})`, (await form()) === 'icon');
    const why = (await note.l.innerText().catch(() => '')).trim();
    check(`a refusal says why in place, the button still there: "${why}"`, why.startsWith("Can't restart: eng3 asked the PM a question") && (await button.l.count()) === 1);
    await shot('refused');

    await open('pm=red&restart=stopped');
    await follow();
    const stopped = (await note.l.innerText().catch(() => '')).trim();
    check(`a stopped restart says why: "${stopped}"`, stopped.startsWith('Restart stopped: The handoff turn took over 5 minutes'));
    await shot('stopped');

    for (const step of ['waiting', 'handoff', 'restarting']) {
      await open(`pm=red&restart=${step}`);
      const t = (await stepEl.l.innerText().catch(() => '')).trim(), name = await stepEl.l.getAttribute('aria-label').catch(() => null);
      const full = { waiting: 'Waiting for the PM…', handoff: 'Updating the handoff…', restarting: 'Restarting…' }[step], short = { waiting: 'Waiting…', handoff: 'Handoff…', restarting: 'Restarting…' }[step];
      check(`?restart=${step}: "${t}"${name ? ` (named "${name}")` : ''}, a status in place of the offer`, (await button.l.count()) === 0 && (phone ? t === full : t === short && (name ?? t) === full), { t, name });
      if (!phone) check(`?restart=${step}: the line holds at 1440 (${await form()})`, (await form()) === 'line');
      // 402, beside T75's bell: the popover (its Restart row with the full words) inside the window, the bar not overflowing
      if (phone) {
        const fit = await within(15_000, 'the popover and the bar measured', p.evaluate(() => {
          const pop = document.querySelector('[data-pm-pop]')?.getBoundingClientRect(), bar = document.querySelector('header')?.firstElementChild;
          return { left: Math.round(pop?.left ?? -1), right: Math.round(pop?.right ?? 1e6), width: innerWidth, over: bar ? bar.scrollWidth > bar.clientWidth + 1 : true };
        }));
        check(`?restart=${step}: at 402 the popover is inside the window (${fit.left}–${fit.right} px of ${fit.width}), the bar doesn't overflow`, fit.left >= 0 && fit.right <= fit.width && !fit.over, fit);
      }
      await shot('at-' + step);
    }
    await within(15_000, 'the page to close', ctx.close());
  }
}
} catch (e) {
  results.push(`FAIL at ${at}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
  console.log(results.at(-1));
}
step('closing Chromium');
await within(15_000, 'Chromium to close', b.close()).catch(e => results.push(`FAIL ${e.message}`));
server.close();
if (errors.length) results.push(`FAIL page errors: ${errors.join(' | ')}`);
finish(results.some(x => x.startsWith('FAIL')) ? 1 : 0);
