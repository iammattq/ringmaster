// T1085: a merge question on a board with a key saved, before Merge is pressed and just after, and a clip of it going. The
// checks on what a press sends and on what still asks for the key are t983.mjs's. On the PC, through t1085-pc.sh.
//   node board/e2e/t1085.mjs             merge-<390|1440>-{asked,pressed-after}.png and merge-390.mp4 into HEAVY_OUT
//   node board/e2e/t1085.mjs <root>      merge-<390|1440>-pressed-before.png, from main's built tree at <root>
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const main = process.argv[2], root = path.resolve(main ?? new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms)), tmp = fs.realpathSync(fs.mkdtempSync('/tmp/t1085-'));
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k) && k !== 'INVOCATION_ID'));
const boards = [];

/** A board of its own for each picture, so a press in one is never seen in another. */
async function board(name) {
  const dir = path.join(tmp, name), proj = `${dir}/lantern`, data = `${proj}/.ringmaster`, at = new Date(Date.now() - 600_000).toISOString();
  put(`${data}/config.json`, { name: 'lantern' });
  put(`${data}/decisions.json`, { decide: [{ id: 'D-T4m', title: 'Merge the lamp’s new shade?', q: 'The shade no longer flickers when the wind changes. It passed its review, and every test passes.', rec: 'Merge', options: ['Merge', 'Hold'], branch: 'feature/t4-shade', head: '0123456789abcdef0123456789abcdef01234567', asked: at }], look: [], run: [] });
  put(`${data}/team-status.json`, { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
  put(`${data}/next.json`, [{ id: 'T9', text: 'Try the wider wick', at }]); // a project with none opens on Ideas (T960)
  put(`${data}/todo.json`, []);
  put(`${dir}/machine.json`, { designer: 'Sam', projects: [proj] });
  const srv = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, `${dir}/etc/press-keys.json`], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: dir, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_CLAUDE_SESSIONS: `${dir}/sessions`, RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off' } });
  boards.push(srv);
  const url = await new Promise((ok, no) => { let t = ''; srv.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); }); srv.once('exit', c => no(new Error(`board exited ${c}`))); });
  // a key counts at the address it was made at, so it is saved once the port is known
  put(`${dir}/etc/press-keys.json`, { keys: [{ id: crypto.randomBytes(16).toString('base64url'), name: 'USB key', origin: url, alg: -7, publicKey: crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') }] });
  fs.chmodSync(`${dir}/etc`, 0o755); fs.chmodSync(`${dir}/etc/press-keys.json`, 0o644);
  return { url, answer: () => { try { return JSON.parse(fs.readFileSync(`${data}/decisions-answers.json`, 'utf8'))['D-T4m']; } catch { return undefined; } } };
}

const browser = await chromium.launch({ executablePath });
async function open(name, width, motion) {
  const b = await board(name), phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: phone, hasTouch: phone, reducedMotion: motion ? 'no-preference' : 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
  await p.goto(`${b.url}/?mode=light`); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await pause(1200);
  const tap = l => (phone ? l.tap() : l.click());
  await tap(p.locator('.fy-bar')); await pause(900);
  const card = p.locator('.fy-deck-card[data-depth="0"]');
  assert.ok((await card.innerText()).includes('Merge the lamp’s new shade?'));
  return { ...b, p, press: () => tap(card.locator('button.fy-more-opt[data-letter="a"]')) };
}
const gone = async s => { for (const end = Date.now() + 10_000; s.answer() !== 'Merge';) { assert.ok(Date.now() < end, 'the merge never went'); await pause(100); } };

/** Records the page while `act` runs (as t1045.mjs). */
async function clip(s, name, act) {
  const at = path.join(tmp, name + '-frames'), got = [], cdp = await s.p.context().newCDPSession(s.p); fs.mkdirSync(at);
  cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(got.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); got.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1000); await act(); await pause(1500); await cdp.send('Page.stopScreencast');
  const end = got.at(-1)[1] + 1;
  fs.writeFileSync(`${at}/list`, got.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.01, (got[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${got.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', `${out}/${name}.mp4`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr ?? String(r.error));
}

try {
  for (const width of [390, 1440]) {
    const s = await open(`w${width}`, width), shot = n => s.p.screenshot({ path: `${out}/merge-${width}-${n}.png`, animations: 'disabled', caret: 'hide' });
    if (!main) await shot('asked');
    await s.press(); await pause(1200);
    await shot(`pressed-${main ? 'before' : 'after'}`);
    if (main) { await pause(7000); assert.equal(s.answer(), undefined); console.log(`ok   ${width}, before: Merge pressed, and it waits for the key`); }
    else { await gone(s); console.log(`ok   ${width}, after: Merge pressed once, and it goes`); }
    await s.p.context().close();
  }
  if (!main) { const s = await open('clip', 390, true); await clip(s, 'merge-390', async () => { await s.press(); await gone(s); }); console.log('ok   the clip'); }
} catch (e) {
  process.exitCode = 1; console.error('FAIL', e.stack);
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${out}/fail-${i}.png` }).catch(() => {});
} finally {
  await browser.close();
  for (const s of boards) { s.removeAllListeners('exit'); s.kill(); }
  await pause(500); fs.rmSync(tmp, { recursive: true, force: true });
}
