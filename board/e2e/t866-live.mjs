#!/usr/bin/env node
// T866's live round trip, on the real board server (core/board/server.mjs) over a scratch project with one active idea
// (Q1) and one dropped (Q2). Computer (1440, mouse) then phone (402, touch): Ideas opens on the box though Q1 has an
// answer to read; a first message sent there becomes an idea on disk, and its answer comes back into the open chat; This
// idea opens and its "This chat" closes it; Build and Deploy and back keeps the chat; a half-written message outlives a
// visit to Q1; a word of Q2's reason finds it. The answer is a stand-in's (RINGMASTER_CLAUDE), so no Claude runs. No pictures.
//   node board/e2e/t866-live.mjs <this tree's built board/dist>   (board/e2e/t866-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't866-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const ANSWER = 'Start with the shortest route.';
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['todo', 'next', 'taken']) put(data(f + '.json'), []);
put(data('ids.json'), { last: { T: 0, Q: 2, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), [
  { id: 'Q1', at: ago(50), text: 'Bridges look flat', brainstorm: true },
  { id: 'Q2', at: ago(90), text: 'Weather over the map', brainstorm: true }]);
put(data('question-answers.json'), { Q1: { at: ago(49), text: 'A shadow would lift them.' }, Q2: { at: ago(89), text: 'It hides the routes.' } });
put(data('ideas.json'), { Q2: { dropped: { at: ago(80), reason: 'fog hides the routes' } } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 500);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const width of [1440, 402]) {
    const phone = width === 402;
    const p = await b.newPage({ viewport: { width, height: phone ? 874 : 900 }, isMobile: phone, hasTouch: phone });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.goto(new URL('?tab=idea', base).href, { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached' });
    const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(900); };
    const list = async () => { if (phone) await press(p.locator('[data-pills] button').first()); };
    const box = p.locator('#idea-chat-new'), chat = id => p.locator(`[data-pane="chat"][data-idea="${id}"]`);
    await box.waitFor();
    assert.equal(await chat('Q1').count(), 0, `${width}: opens on the box, not on Q1`);

    const words = `Which route first? (${width})`;
    await box.fill(words);
    await press(p.getByRole('button', { name: 'Send', exact: true }));
    await p.locator('[data-pane="chat"]').getByText(ANSWER).waitFor({ timeout: 20000 });
    const kept = JSON.parse(fs.readFileSync(data('questions.json'), 'utf8')).find(q => q.text === words);
    const answer = JSON.parse(fs.readFileSync(data('question-answers.json'), 'utf8'))[kept?.id]?.text;
    console.log(width, 'sent', JSON.stringify(words), '· on disk:', JSON.stringify([kept?.id, kept?.brainstorm, answer]));
    assert.equal(answer, ANSWER);
    await chat(kept.id).waitFor();

    const panel = p.locator('[data-side-panel]');
    await press(p.locator('[data-this-idea]')); await panel.waitFor();
    await press(panel.getByText('This chat')); await panel.waitFor({ state: 'detached' });
    for (const name of ['Build and Deploy', 'Knowledge and Ideas']) await press(p.locator('[data-view-switch]').getByRole('tab', { name }));
    await chat(kept.id).waitFor();

    await list(); await press(p.locator('[data-new-idea]'));
    await box.fill('half a thou');
    await list(); await press(p.locator('[data-ideas] [data-id="Q1"] [data-opens]')); await chat('Q1').waitFor();
    await list(); await press(p.locator('[data-new-idea]'));
    assert.equal(await box.inputValue(), 'half a thou', `${width}: the half-written message is still there`);
    await box.fill('');

    await list();
    assert.equal(await p.locator('[data-ideas] [data-id="Q2"]').count(), 0, `${width}: a dropped idea isn't listed`);
    await p.locator('[data-ideas-search] input').fill('fog');
    const found = p.locator('[data-id="Q2"]').first(); await found.waitFor();
    console.log(width, 'search "fog":', JSON.stringify((await found.innerText()).replace(/\s+/g, ' ')));
    assert.match(await found.innerText(), /fog hides the routes/);
    await p.close();
  }
  console.log('live ok');
} finally {
  await b.close();
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
