#!/usr/bin/env node
// T618: the PM's Watch on the phone with Open in Termius. The same script makes the before (main's page) and the after,
// on the fixture server (fixture-server.mjs) with the sample's PM listed hidden, its screen (GET /api/screen) answered
// with the attach command and the laptop's SSH on or off (invented names):
//   node e2e/t618-capture.mjs <out> <dist> [before|after]
//   watch-402-<theme>-<ssh>-<phase>.png   the phone (402 x 874, 3x), Watch open on the PM; <ssh> on or off
//   watch-1440-dark-on-<phase>.png         the laptop's (localhost) Watch on the PM with SSH on: unchanged, no Termius row
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t618-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't618-'));
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({ ...raw, pm: { state: 'working', since: Date.now() - 4 * 60_000, tokens: 120_000, cost: 3.4 }, hidden: ['PM'] }));
const SCREEN = '\x1b[1mPM\x1b[0m reviewing the onboarding pass\n> ';
const ATTACH = 'tmux -L ringmaster-pm-sample attach -t pm-sample';
const sshOf = on => ({ on, via: on ? 'tailscale' : null, user: 'sam', host: 'laptop.example-tail.ts.net' });

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, port }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--host-resolver-rules=MAP laptop.example-tail.ts.net 127.0.0.1'] });

/** Watch open on the PM: on the phone the page is at the tailnet name (so it isn't the laptop), on the laptop at localhost. */
const shot = async ({ phone, theme, on }) => {
  const [w, h, scale] = phone ? [402, 874, 3] : [1440, 900, 2];
  const name = `watch-${w}-${theme}-${on ? 'on' : 'off'}`;
  const { srv, port } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: phone, hasTouch: phone, colorScheme: theme, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.route('**/api/screen?*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 160, at: new Date(Date.now() - 1000).toISOString(), attach: ATTACH, ssh: sshOf(on) }) }));
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`http://${phone ? 'laptop.example-tail.ts.net' : 'localhost'}:${port}/?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1000);
    const btn = p.locator('[data-pm-log] [data-watch-button]');
    await btn.scrollIntoViewIfNeeded(); await btn.click(); await pause(900);
    await p.screenshot({ path: `${out}/${name}-${phaseArg}.png` });
    const g = await p.evaluate(() => {
      const open = document.querySelector('[data-termius-open]');
      const cmd = document.querySelector('[data-termius-attach]');
      return {
        row: document.querySelector('[data-termius]')?.getAttribute('data-termius') ?? null,
        href: (open?.closest('a') ?? open)?.getAttribute('href') ?? null, open: open?.textContent ?? null,
        attach: cmd?.textContent ?? null, copy: document.querySelector('[data-termius-copy]')?.textContent ?? null,
        warning: document.querySelector('[data-termius-warning]')?.textContent ?? null,
        off: document.querySelector('[data-termius=off]')?.textContent ?? null,
        sideways: document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll('[role="dialog"] *')].some(e => e.getBoundingClientRect().right > innerWidth + 1),
        terminal: !!document.querySelector('[data-open-terminal]'),
        // the command on one line, Copy beside it (their middles within 4 px)
        oneLine: cmd ? cmd.getBoundingClientRect().height < 2 * parseFloat(getComputedStyle(cmd).lineHeight || '20') : null,
        beside: (() => { const c = cmd?.getBoundingClientRect(), k = document.querySelector('[data-termius-copy]')?.getBoundingClientRect(); return c && k ? Math.abs((c.top + c.bottom) / 2 - (k.top + k.bottom) / 2) <= 4 && k.left >= c.right : null; })(),
      };
    });
    console.log(`${name}-${phaseArg}.png: ${JSON.stringify(g)}`);
    if (!phone) must(g.row === null && g.terminal, `${name}: the laptop's Watch is unchanged (Open terminal, no Termius row)`, g);
    else if (on) {
      must(g.row === 'on' && g.open === 'Open in Termius' && g.href === 'ssh://' + 'sam' + '@' + ['laptop', 'example-tail', 'ts', 'net'].join('.'), `${name}: Open in Termius, ssh://user@host`, g);
      must(g.attach === ATTACH && g.copy === 'Copy' && /closing Termius ends the PM/.test(g.warning ?? ''), `${name}: the attach command, Copy and the warning`, g);
      must(g.oneLine === true && g.beside === true, `${name}: the command unbroken on one line, Copy beside it`, g);
    } else must(g.row === 'off' && g.href === null && /sudo tailscale set --ssh/.test(g.off ?? ''), `${name}: one line on turning SSH on, no button`, g);
    must(!g.sideways, `${name}: nothing runs off the side`, g);
  } finally { await ctx.close(); srv.kill(); }
};

try {
  for (const theme of ['dark', 'light']) for (const on of [true, false]) await shot({ phone: true, theme, on });
  await shot({ phone: false, theme: 'dark', on: true });
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t618-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
