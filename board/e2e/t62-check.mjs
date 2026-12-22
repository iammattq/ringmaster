#!/usr/bin/env node
// T62: the board never goes blank on the phone. At 402 px with touch, against the fixture server (fixture-server.mjs):
//   - an unknown project's reply ({ ok: false, error }, a 404) neither blanks a fresh page nor the board shown when a
//     switch lands on it: the cause found (an error reply stored as the state);
//   - a card that throws (?throw=T7, a Queued card, boundary.tsx) leaves its column's message, Reload and the error's first line; the
//     bar, Your work and the other columns stay; the error reaches /api/client-error with the page's version;
//   - a new version while a dialog is open shows the note and waits; closed, the page reloads onto the new one;
//   - a refused switch keeps the project shown: its address, its socket (a change still arrives), a note;
//   - a new version whose assets don't answer: no reload (the note), its Reload refused too, until they do.
// Each step checks the page isn't blank (#root holds text). Captures into <out>. Prints PASS or FAIL per check and exits
// 1 on any FAIL. Run it on the PC (browsers never run on the laptop):
//   node e2e/t62-check.mjs <base url> <out>
import { chromium } from 'playwright-core';
import { openAdd, closeAdd, isOpen } from './add-menu.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { show } from './flow-lib.mjs';

const base = process.argv[2] ?? 'http://localhost:4791/';
const out = process.argv[3] ?? 'out/t62';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const api = (p, init) => fetch(new URL(p, base), init);
const post = (p, body) => api(p, { method: 'POST', body: JSON.stringify(body ?? {}) });
const results = [];
const check = (name, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(got)}`);
const pause = ms => new Promise(r => setTimeout(r, ms));
/** T292: the page out of view and back (another tab, the phone locked): a page in view and untouched may be being read,
 *  so a new version waits for this (or 10 min) before it reloads. */
const awayAndBack = p => p.evaluate(() => {
  for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
});
const GUARD = 'This part of the board hit an error.';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 (t62-check)' });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  const text = () => p.evaluate(() => document.getElementById('root')?.innerText.trim() ?? '');
  const notBlank = async name => { const t = await text(); check(`${name}: not blank`, t.length > 0, t.slice(0, 80)); return t; };
  const shot = name => p.screenshot({ path: path.join(out, name + '.png') });
  const go = async q => { await p.goto(new URL(q, base).href, { waitUntil: 'networkidle' }); if (q !== '?project=nope') await show(p, 'Kanban'); await pause(900); }; // an unknown project draws no board
  // the notices are cards in the bell's popover (T75; no bar): what's waiting (its data-notices), and the cards' text
  const bell = p.locator('[data-notify]').first(), bellButton = p.locator('[data-notify] > button').first();
  const pending = async () => (await bell.getAttribute('data-notices').catch(() => null)) ?? '';
  const openBell = async () => { await bellButton.tap(); await pause(800); };
  const closeBell = async () => { await p.keyboard.press('Escape'); await pause(600); };
  const noticeText = async () => { await openBell(); const t = await p.locator('[data-notice-list]').innerText().catch(() => ''); await closeBell(); return t; };

  // the cause: a reply that isn't a board
  { await go('?project=nope');
    // T541: before the first state the startup page (index.html's #rm-startup, T185) is the page and says the error;
    // #root stays empty until a state arrives
    const t = await p.evaluate(() => document.body.innerText.trim());
    check('a fresh page on an unknown project: not blank', t.length > 0, t.slice(0, 80));
    check('…says the server\'s error', t.includes('no such project'), t.slice(0, 120));
    await shot('unknown-project');
    await go('/');
    await p.evaluate(() => { const u = new URL(location.href); u.searchParams.set('project', 'nope'); history.pushState(null, '', u); window.dispatchEvent(new Event('rm-project')); });
    await pause(1200);
    const t2 = await notBlank('a switch onto an unknown project');
    const said = await noticeText();
    check('…keeps the board shown and says the error (a card in the bell)', t2.includes('sample-app') && (await pending()).split(' ').includes('error') && said.includes('no such project'), [t2.slice(0, 120), said]);
    check('…the address stays on the project shown', !new URL(p.url()).searchParams.has('project'), p.url());
    check('…and its socket: no reconnecting', !(await pending()).split(' ').includes('offline') && !said.includes('Reconnecting'), said);
    await post('/api/action', { kind: 'task', text: 'Still live after a refused switch' }); await pause(1200);
    check('…a change on the board still arrives', (await text()).includes('Still live after a refused switch'), null);
    check('…and that push clears the "no such project" card', !(await pending()).split(' ').includes('error'), await pending());
    await shot('switch-unknown'); }

  // a card that throws (T576: T7, a Queued card, Queued being the column Project view opens on; ?throw=<id>, Board.tsx
  // TapCard): its column's message; the rest stays
  { await go('?throw=T7');
    // the startup page fades out over the board once its ring's loop ends (handoff.ts): the picture waits it out
    check('…the startup page leaves', await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 10000 }).then(() => true, () => false), null);
    const t = await notBlank('a throwing card');
    const guard = p.locator('[data-guard="Queued"]');
    check('…its column shows the message with Reload', (await guard.count()) === 1 && (await guard.innerText()).includes(GUARD) && (await guard.getByRole('button', { name: 'Reload' }).count()) === 1, await guard.count());
    check('…and the error\'s first line', (await guard.count()) === 1 && (await guard.locator('[data-guard-error]').innerText()).includes('Forced render error on T7'), null);
    check('…the bar and Your work stay', t.includes('sample-app') && t.includes('Your work'), t.slice(0, 120));
    await shot('throwing-card');
    if (await p.getByRole('navigation', { name: 'Columns' }).count()) { await p.getByRole('navigation', { name: 'Columns' }).getByRole('button', { name: /^In progress/ }).first().click(); await pause(900); }
    check('…and In progress still shows its cards', (await p.locator('[data-guard]').count()) === 1 && await p.getByText('the settings page, grouped and searchable').first().isVisible(), await p.locator('[data-guard]').count());
    await shot('throwing-card-queued');
    await pause(500);
    const sent = await (await api('/__fixture/client-errors')).json();
    const r = sent.find(e => e.kind === 'render' && e.where === 'Queued');
    check('…the error reached /api/client-error with the page\'s version and the browser', !!r && /Forced render error on T7/.test(r.message) && !!r.version && /t62-check/.test(r.ua ?? ''), sent);
  }

  // a new version while a dialog is open: the note, no reload; closed, the reload onto the new version
  { await go('/');
    await p.evaluate(() => { window.__before = true; });
    await openAdd(p, 'task', l => l.tap({ timeout: 5000 })).catch(() => {});
    check('the + window is open on Task (T259; the Idea tab went with the old shape, T541)', await isOpen(p), null);
    await post('/__fixture/version', { version: 'c3d4e5f6a7' }); await pause(3000);
    await notBlank('a new version mid-dialog');
    check('…the bell holds the new version\'s card and the page waits', (await pending()).split(' ').includes('updated') && await p.evaluate(() => window.__before === true), await pending());
    await shot('version-mid-dialog');
    await closeAdd(p); await pause(4500);
    check('…closed, in view and untouched (being read): no reload (T292)', await p.evaluate(() => window.__before === true), null);
    await awayAndBack(p); await pause(3500);
    check('…away and back, the page reloads', await p.evaluate(() => window.__before !== true), null);
    await notBlank('after the reload');
    await shot('after-reload'); }

  // a new version whose assets aren't there: no reload until they are
  { await go('/');
    await p.evaluate(() => { window.__before = true; });
    await post('/__fixture/assets', { broken: true });
    await post('/__fixture/version', { version: 'd4e5f6a7b8' }); await pause(4500);
    check('a new version whose assets don\'t answer: no reload', await p.evaluate(() => window.__before === true), null);
    check('…the bell\'s card offers it instead', (await pending()).split(' ').includes('updated'), await pending());
    await openBell();
    const card = p.locator('[data-notice="updated"]');
    check('…the card says so, with Reload', (await card.count()) === 1 && (await card.innerText()).includes('The board has been updated'), null);
    if (await card.count()) { await card.getByRole('button', { name: 'Reload' }).tap(); await pause(1500); }
    check('…its Reload doesn\'t reload onto the missing assets', await p.evaluate(() => window.__before === true), null);
    check('…and says the new page isn\'t ready, the card kept', (await p.locator('[data-not-yet]').count()) === 1 && (await card.count()) === 1, null);
    await shot('version-card-not-yet');
    await closeBell();
    await notBlank('assets missing');
    await post('/__fixture/assets', { broken: false }); await pause(8000);
    check('…once they answer, in view and untouched: still no reload (T292)', await p.evaluate(() => window.__before === true), null);
    await awayAndBack(p); await pause(3500);
    check('…and away and back, the page reloads', await p.evaluate(() => window.__before !== true), null);
    await notBlank('after the assets came back'); }

  // the forced throw is the one error expected
  const unexpected = errors.filter(e => !/Forced render error/.test(e));
  if (unexpected.length) results.push('FAIL page errors: ' + [...new Set(unexpected)].join(' | '));
} finally { await b.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
