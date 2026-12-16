// Both sides compute their own cut from the same plan and history.
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const [out, tree, phase] = process.argv.slice(2);
const { releaseState } = await import(path.join(tree, 'core/release.mjs'));
const state = JSON.parse(fs.readFileSync(new URL('./fixture/ideas.json', import.meta.url)));
const lines = ['Mixer input colours (T515)', 'Saved colour palettes (T514)', 'Palette previews (T512)', 'Faster undo (T513)']
  .map(text => ({ text, release: null }));
const log = lines.map(({ text }, i) => ({ hash: 'abcd'[i].repeat(40), subject: 'Merge ' + text }));
state.releases = releaseState(lines, [{ tag: 'v0.36.0' }], [
  { version: 'v0.37.0', items: ['T513', 'T515'], status: 'ready' },
  { version: 'v0.38.0', items: ['T512', 'T514'], status: 'planned' },
], '/srv/ideas', log);
const file = path.resolve(out, phase + '.json');
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn('node', [path.join(tree, 'board/e2e/fixture-server.mjs')], {
  env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt }, stdio: ['ignore', 'pipe', 'inherit'],
});
let browser;
try {
  const url = await new Promise((resolve, reject) => {
    server.stdout.on('data', chunk => {
      const port = /localhost:(\d+)/.exec(chunk);
      if (port) resolve('http://127.0.0.1:' + port[1]);
    });
    server.on('exit', code => reject(new Error('Fixture exited ' + code)));
  });
  const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
  browser = await chromium.launch({ executablePath });
  for (const [width, height, theme] of [[402, 874, 'light'], [1440, 900, 'dark']]) {
    const phone = width === 402;
    const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme,
      ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
    await page.clock.setFixedTime(new Date(state.recordedAt));
    await page.goto(url + '/?mode=' + theme, { waitUntil: 'networkidle' });
    if (await page.locator('[data-shape]').getAttribute('data-view') !== 'project') {
      await page.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Project$/ }).first().click();
    }
    if (phone) await page.locator('[data-pills] nav button').filter({ hasText: 'Done' }).first().click();
    await page.locator('[data-release="v0.37.0"] [data-release-open]').click();
    await page.locator('[data-release-command]').waitFor();
    await page.waitForTimeout(900);
    const after = phase === 'after';
    assert.equal(await page.locator('[data-release-line]').count(), after ? 4 : 2);
    assert.deepEqual(await page.locator('[data-planned-for]').allTextContents(), after ? Array(2).fill('planned for v0.38.0') : []);
    const name = 'dialog-' + width + '-' + theme + '-' + phase + '.png';
    await page.screenshot({ path: path.join(out, name) });
    console.log(name, await page.locator('[data-release-line]').allTextContents());
    await page.close();
  }
} finally {
  server.kill();
  await browser?.close();
}
