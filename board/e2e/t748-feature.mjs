// Run from the root on the capture route. Supply output folder and base commit.
// With "preview" instead of a base, serve the branch build and printed URL.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';

const [folder, base] = process.argv.slice(2);
assert(folder && base, 't748-feature.mjs <out> <main SHA or preview>');
const out = path.resolve(folder), here = path.dirname(fileURLToPath(import.meta.url));
const board = path.dirname(here), now = '2026-12-07T15:00:00.000Z';
fs.mkdirSync(out, { recursive: true });
const fixture = JSON.parse(fs.readFileSync(path.join(here, 'fixture/ideas.json'), 'utf8'));
fixture.project.name = fixture.projects[0].name = 'sample-app';
fixture.pmConfig = { harness: 'codex' };
fixture.featureDefault = { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' };
fixture.questions.find(q => q.id === 'Q712').featurePick = fixture.featureDefault;
fixture.pm = { state: 'idle', since: Date.parse(now), tokens: null, cost: null, harness: 'codex' };
fixture.workerHarness = 'claude';
fixture.harnesses = { claude: true, agy: true, codex: true };
const state = path.join(out, 'fixture.json');
fs.writeFileSync(state, JSON.stringify(fixture));

function build(cwd) {
  for (const args of [['install', '--frozen-lockfile', '--silent'], ['build']])
    execFileSync('pnpm', args, { cwd, stdio: 'inherit' });
}
function serve(dist) {
  return spawn(process.execPath, [path.join(here, 'fixture-server.mjs')], {
    env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_NOW: now, FIXTURE_STATE: state, FIXTURE_PULSE_MS: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}
const frames = new Map();
async function capture(browser, dist, side) {
  const srv = serve(dist);
  try {
    const port = await new Promise((resolve, reject) => {
      srv.stdout.once('data', d => resolve(/localhost:(\d+)/.exec(String(d))?.[1]));
      srv.once('exit', () => reject(new Error('fixture server exited')));
    });
    assert(port);
    for (const [width, height] of [[402, 874], [1440, 900]]) {
      const phone = width === 402;
      const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'dark', isMobile: phone, hasTouch: phone });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.clock.setFixedTime(new Date(now));
      await page.goto(`http://localhost:${port}/?mode=dark`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-shape]');
      const press = async loc => { if (phone) await loc.tap(); else await loc.click(); await pause(600); };
      const shot = async name => {
        const key = `${name}-${width}-dark-${side}.png`;
        frames.set(key, await page.screenshot());
        console.log(key);
      };
      await pause(1200);
      await press(page.locator('[data-fab-trigger]'));
      await press(page.locator('[data-add-tabs]').getByRole('radio', { name: 'Feature', exact: true }));
      await page.locator('#add-feature-text').fill('A dark mode for the metrics page');
      await page.mouse.move(4, height - 4);
      await pause(500);
      const picker = page.locator('[data-feature-pick-trigger]');
      if (side === 'after') assert.match(await picker.innerText(), /PM · Codex · Astra 6.3 · High/);
      else assert.equal(await picker.count(), 0);
      await shot('feature');
      // The phone's Feature baseline also covers the picker and choice.
      if (phone && side === 'after') {
        await press(picker);
        await shot('picker');
        await press(page.locator('[data-pick-model="sonnet"]'));
        await page.keyboard.press('Escape');
        await pause(500);
        assert.match(await picker.innerText(), /Sonnet · High/);
        assert(await picker.isVisible());
        await shot('choice');
      } else if (!phone) {
        await press(page.locator('[data-fab-trigger]'));
        await press(page.locator('[data-view-switch]').getByRole('radio', { name: 'Features', exact: true }));
        await pause(1100);
        await press(page.locator('[data-pane="ideas"] [data-id="Q712"] button').first());
        await pause(900);
        const byline = page.locator('[data-pane="chat"] [data-message-id="Q712-answer"] p > span').first();
        assert.equal(await byline.innerText(), side === 'after' ? 'Codex · Astra 6.3' : 'Opus');
        await byline.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.mouse.move(4, height - 4);
        await pause(400);
        await shot('chat');
      }
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally { srv.kill(); }
}

build(board);
if (base === 'preview') {
  const server = serve(path.join(board, 'dist'));
  server.stdout.pipe(process.stdout);
  process.on('SIGTERM', () => server.kill());
} else {
  assert.match(base, /^[a-f0-9]{7,40}$/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't748-'));
  try {
    const tar = path.join(tmp, 'base.tar');
    execFileSync('git', ['archive', '--output', tar, base, 'board', 'core']);
    execFileSync('tar', ['xf', tar, '-C', tmp]);
    fs.symlinkSync(path.join(process.cwd(), 'node_modules'), path.join(tmp, 'node_modules'), 'dir');
    build(path.join(tmp, 'board'));
    // A self-contained demo for publication, using only the invented fixture.
    execFileSync('pnpm', ['run', 'build:demo'], { cwd: board, stdio: 'inherit' });
    const preview = path.join(board, 'dist-demo');
    fs.mkdirSync(path.join(preview, 'demo'), { recursive: true });
    fs.copyFileSync(state, path.join(preview, 'demo/state.json'));
    execFileSync('tar', ['czf', path.join(out, 'preview.tar.gz'), '-C', preview, '.']);
    const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const demo = serve(preview);
      try {
        const port = await new Promise(resolve => demo.stdout.once('data', d => resolve(/localhost:(\d+)/.exec(String(d))?.[1])));
        assert(port);
        const page = await browser.newPage();
        await page.goto(`http://localhost:${port}/?mode=dark`);
        await page.locator('[data-fab-trigger]').click();
        await page.locator('[data-add-tabs]').getByRole('radio', { name: 'Feature', exact: true }).click();
        assert.match(await page.locator('[data-feature-pick-trigger]').innerText(), /PM · Codex · Astra 6.3 · High/);
        await page.close();
        console.log('Preview picker verified');
      } finally { demo.kill(); }
      await capture(browser, path.join(tmp, 'board/dist'), 'before');
      await capture(browser, path.join(board, 'dist'), 'after');
      assert.equal(frames.size, 8);
      for (const [file, bytes] of frames) fs.writeFileSync(path.join(out, file), bytes);
    } finally { await browser.close(); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
