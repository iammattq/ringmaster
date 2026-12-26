// T1068: a search on Add a project that finds a folder that can be added and two that can't, on the real board server with a
// home of its own. Run from board/ on the PC, with the board of the checkout at <root> built:
//   node e2e/t1068.mjs <before|after> <root>
// Frames in $HEAVY_OUT: search-<width>-<mode>-<before|after>.png.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [side, root] = process.argv.slice(2), out = process.env.HEAVY_OUT;
assert.ok(['before', 'after'].includes(side) && root && out, 'before or after, and the checkout, with HEAVY_OUT');
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1068-')), home = `${tmp}/home`, P = `${home}/Projects`;
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k))), HOME: home, GIT_CONFIG_GLOBAL: `${tmp}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_CONFIG: `${tmp}/machine.json`, RINGMASTER_HARNESS: `${tmp}/h`,
  RINGMASTER_STATE_ROOT: `${tmp}/state`, RINGMASTER_CLAUDE_SESSIONS: `${tmp}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${tmp}/usage` };
let server, browser;
try {
  const git = (at, ...a) => execFileSync('git', ['-C', at, ...a], { env, stdio: 'pipe' });
  for (const d of ['pottery-shop', 'field-notes', 'glaze-recipes', 'old-glaze-tests']) fs.mkdirSync(`${P}/${d}`, { recursive: true });
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Sam\n\temail = sam@example.com\n');
  // no Tailscale to ask: the PC's own network stays out of it
  fs.writeFileSync(env.RINGMASTER_CONFIG, JSON.stringify({ designer: 'Sam', computer: 'studio', tailscale: { cli: `${tmp}/none` }, projects: [] }));
  for (const d of ['pottery-shop', 'field-notes']) { git(`${P}/${d}`, 'init', '-q', '-b', 'main'); git(`${P}/${d}`, 'commit', '-q', '--allow-empty', '-m', 'first'); }
  git(`${P}/pottery-shop`, 'worktree', 'add', '-q', `${P}/pottery-glaze-page`, '-b', 'glaze-page');
  fs.chmodSync(`${P}/old-glaze-tests`, 0o555);

  server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', c => no(new Error(`board exited ${c} ${t}`)));
  });
  browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
  await Promise.all([1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m])).map(async ([width, mode]) => {
    const phone = width < 500, ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
    const p = await ctx.newPage();
    p.setDefaultTimeout(20_000);
    p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
    await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator('.welcome-add button').click();
    await p.locator('.add-project-list button').first().waitFor();
    assert.equal(await p.locator('.add-project-list li').count(), 3, 'with nothing typed, only those that can be added');
    await p.getByLabel('Find a folder').fill('glaze');
    const m = await p.evaluate(() => {
      const s = document.querySelector('.add-project'), box = e => e.getBoundingClientRect();
      return { dark: document.documentElement.classList.contains('dark'), wide: s.scrollWidth - innerWidth, foot: box(s.querySelector('footer')).top, last: box([...s.querySelectorAll('.add-project-list li')].at(-1)).bottom,
        can: [...s.querySelectorAll('.add-project-list button .name')].map(e => e.firstChild.textContent), cant: [...s.querySelectorAll('.add-project-list.cant li')].map(e => e.innerText.replace(/\s*\n\s*/g, ' | ')),
        cut: [...s.querySelectorAll('.add-project-list.cant small')].some(e => e.scrollWidth > e.clientWidth), press: s.querySelectorAll('.add-project-list.cant :is(button, a)').length };
    });
    console.log(side, width, mode, JSON.stringify(m));
    assert.equal(m.dark, mode === 'dark');
    assert.ok(m.wide <= 0 && m.last <= m.foot, 'nothing runs off the side or under the foot');
    assert.deepEqual(m.can, ['glaze-recipes']);
    assert.deepEqual(m.cant, side === 'before' ? [] : ['old-glaze-tests | You can’t write in it', 'pottery-glaze-page | It’s another copy of a repo you have elsewhere']);
    assert.ok(!m.cut && !m.press, 'each reason is whole, and no row can be pressed');
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/search-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
    await ctx.close();
  }));
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  if (server && server.exitCode === null && server.signalCode === null) { server.removeAllListeners('exit'); await new Promise(r => { server.once('exit', r); server.kill(); }); }
  if (fs.existsSync(`${P}/old-glaze-tests`)) fs.chmodSync(`${P}/old-glaze-tests`, 0o755);
  fs.rmSync(tmp, { recursive: true, force: true });
}
