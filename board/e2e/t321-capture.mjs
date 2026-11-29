#!/usr/bin/env node
// T321: a merge card's PR (its number and checks on the card, its link in the opened card) and Releases' counts of PRs
// and releases for today, this week and this month. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build
// to show), its sample state with PRs added (D12, the phone's front card, about a branch (its blocks dropped: a merge decide blocks no build) whose PR passed, L7's failed; completed.prs), the same
// frames before (main's build: it ignores them) and after (this branch's):
//   node e2e/t321-capture.mjs <out> <dist> [before|after]
//   work-<w>-<theme>-<phase>.png       the board as it opens (Your work: D12's and L7's cards)
//   decide-<w>-<theme>-<phase>.png     D12 opened
//   releases-<w>-<theme>-<phase>.png   Releases (?tab=done), its top
// 1440 x 900 (2x) and 402 x 874 (3x, a phone), dark and light, reduced motion. After only, PASS/FAIL checks. Exits
// non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t321-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't321-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const PR41 = { branch: 'feat/primary-colour', number: 41, url: 'https://github.com/sample/app-dev/pull/41', state: 'open', checks: 'pass', title: 'T12: the primary button colour' };
const PR42 = { branch: 'feat/onboarding', number: 42, url: 'https://github.com/sample/app-dev/pull/42', state: 'open', checks: 'fail', title: 'T7: onboarding, second pass' };
s.queue = { ...s.queue, decide: s.queue.decide.map(d => (d.id === 'D12' ? { ...d, branch: PR41.branch, pr: PR41, blocks: undefined } : d)), look: s.queue.look.map(l => (l.id === 'L7' ? { ...l, pr: PR42 } : l)) };
s.watch = { ...s.watch, runs: [] };
s.completed = { ...s.completed, prs: {
  counts: [{ label: 'Today', opened: 3, merged: 2, releases: 0 }, { label: 'This week', opened: 14, merged: 12, releases: 1 }, { label: 'This month', opened: 52, merged: 47, releases: 4 }],
  recent: [PR42, PR41, { branch: 'feat/t9-cards', number: 40, url: 'https://github.com/sample/app-dev/pull/40', state: 'merged', checks: 'pass', title: 'T9: card spacing' }, { branch: 'fix/t11', number: 39, url: 'https://github.com/sample/app-dev/pull/39', state: 'merged', checks: 'pass', title: 'T11: the empty state' }],
} };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
const { srv, base } = await serve();
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 402]) {
    const { w, h, scale, phone } = SIZES[size], name = `${size}-${theme}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const open = async (q = '') => {
      await p.goto(`${base}?mode=${theme}${q}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
    };
    try {
      await open();
      await p.screenshot({ path: `${out}/work-${name}-${phaseArg}.png` });
      const d12 = p.locator('[data-pr="41"]').first(), l7 = p.locator('[data-pr="42"]').first();
      must((await d12.count()) === 1 && (await d12.isVisible()) && (await d12.innerText()).includes('PR #41 · checks passed'), `${name}: D12's card says "PR #41 · checks passed"`);
      must((await l7.count()) === 1 && (await l7.getAttribute('data-pr-checks')) === 'fail' && (await l7.innerText()).includes('checks failed'), `${name}: L7's card says its checks failed`);

      await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'D12' }))); await pause(1200);
      await p.evaluate(() => document.activeElement?.blur?.()); await pause(200);
      await p.screenshot({ path: `${out}/decide-${name}-${phaseArg}.png` });
      const link = p.getByRole('dialog').getByRole('link', { name: 'Open PR #41' });
      must((await link.count()) === 1 && (await link.getAttribute('href')) === PR41.url, `${name}: the opened D12 links its PR`);

      await open('&tab=done');
      await p.screenshot({ path: `${out}/releases-${name}-${phaseArg}.png` });
      const block = p.locator('[data-pr-counts]');
      const text = (await block.count()) ? await block.innerText() : '';
      must(/Today\s+3\s+2\s+0/.test(text) && /This week\s+14\s+12\s+1/.test(text) && /This month\s+52\s+47\s+4/.test(text), `${name}: Releases counts PRs and releases for today, this week and this month`, text.slice(0, 200));
      must((await block.getByRole('link').count()) === 4, `${name}: …with the last PRs linked`);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      must(!wide, `${name}: the page doesn't scroll sideways`);
    } finally { await ctx.close(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { srv.kill(); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t321-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
