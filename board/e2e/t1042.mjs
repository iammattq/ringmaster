#!/usr/bin/env node
// T1042's presses, pictures and clip, on the real board server (core/board/server.mjs) over a scratch project of made-up ideas:
// what a discovery worker makes in a chat, being made, arrived, waiting for a place, and stopped at its hour.
//   node board/e2e/t1042.mjs [--shots making-390-dark,…] [--no-clip] [--no-check]      (board/dist built: board/e2e/t1042-pc.sh)
// Pictures (HEAVY_OUT): <scene>-<width>-<mode>.png and asked-1440.mp4. No worker's box can be made on the PC and no model is
// called: the chat's answers are a stand-in's, the runs in the pictures are written by hand (each with a `sleep` for its
// process), and for what is started here a stand-in `bwrap` makes the page. The keeper, the board and the page are the real ones.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { proc } from '../../core/proc.mjs';

const has = f => process.argv.includes(f), tree = path.resolve(import.meta.dirname, '../..'), out = process.env.HEAVY_OUT;
const only = has('--shots') ? process.argv[process.argv.indexOf('--shots') + 1].split(',') : null;
const SCENES = { making: 'Q10', arrived: 'Q20', waiting: 'Q30', hour: 'Q40' };
const PICTURES = Object.keys(SCENES).flatMap(s => [1440, 390].flatMap(w => ['light', 'dark'].map(m => `${s}-${w}-${m}`)));
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1042-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews'), stateDir = path.join(dir, 'state');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8')), runs = () => read('discovery.json').runs;
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));

// each idea's chat: [who, words]… ; its runs come after the message they were asked in
const IDEAS = [
  { id: 'Q10', name: 'Lanterns that drift', turns: [['Could the lanterns drift with the wind?', 'Yes. A slow drift reads best, a second or two behind the wind.'], ['Mock that up so I can see it.', 'I’ll have three paths drawn beside each other, so the calm one is easy to pick.\n\nI’ve started a prototype: “Lantern drift: three paths”. It arrives here when it’s ready, and you can go on talking meanwhile.'], ['Do they light up one by one at dusk?', 'They can. One every few seconds from the harbour mouth inwards would carry the eye along.']] },
  { id: 'Q20', name: 'How a tide is shown', turns: [['How do other games show that the tide is turning?', 'Mostly with sound and a line of foam. It’s worth a proper look.'], ['Look into it and write it up for me.', 'I’ll have it cover games with a coast you walk along.\n\nI’ve started research: “How games show a turning tide”. It arrives here when it’s ready, and you can go on talking meanwhile.']] },
  { id: 'Q30', name: 'Bridges that sing', turns: [['Should a bridge hum when a cart crosses?', 'A low note, once per crossing.'], ['Make something I can press to hear it.', 'I’ll have it play the note for a light and a heavy cart.\n\nI’ve put a prototype in line: “A bridge you can hear”. Three are being made already, so it starts when one is done. It arrives here when it’s ready, and you can go on talking meanwhile.']] },
  { id: 'Q40', name: 'Moths round the lamp', turns: [['Moths should gather round a lit lamp.', 'How many before it’s too busy is best seen.'], ['Show me a few versions.', 'I’ll have it show three, seven and twelve.\n\nI’ve started a prototype: “Moths: how many”. It arrives here when it’s ready, and you can go on talking meanwhile.']] },
  { id: 'Q50', name: 'Boats that rock', turns: [['Do the boats rock?', 'Gently, yes.']] },
  { id: 'Q55', name: 'Gulls at the quay', turns: [['Gulls could land on the posts.', 'One or two at a time.']] },
  { id: 'Q60', name: 'Snow that settles', turns: [['Snow should settle on the roofs.', 'It can settle for a minute, then melt.']] },
];
const ASKED = { Q10: 10, Q20: 41, Q30: 2, Q40: 65 }, sleeps = []; // how many minutes ago each was asked for
const process_ = () => { const c = spawn('sleep', ['900'], { stdio: 'ignore', detached: true }); sleeps.push(c.pid); return { pid: c.pid, start: proc.start(c.pid) }; };
const RUNS = [
  ['Q50', 'prototype', 'Boats at anchor', { state: 'running', startedAt: ago(31) }], ['Q55', 'prototype', 'Gulls on the posts', { state: 'running', startedAt: ago(12) }],
  ['Q10', 'prototype', 'Lantern drift: three paths', { state: 'running', startedAt: ago(9) }],
  ['Q20', 'research', 'How games show a turning tide', { state: 'done', startedAt: ago(40), endedAt: ago(4), page: true, note: 'Foam and sound come first in all six games; a clock comes last' }],
  ['Q30', 'prototype', 'A bridge you can hear', { state: 'waiting', full: 3 }],
  ['Q40', 'prototype', 'Moths: how many', { state: 'stopped', startedAt: ago(64), endedAt: ago(4), page: true, why: 'It reached its hour. This is what it had by then.' }],
].map(([idea, kind, title, { page, ...more }], n) => { const piece = title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name = `proj-${idea.toLowerCase()}-${piece}`; return { id: `W${n + 1}`, idea, ask: idea === 'Q50' || idea === 'Q55' ? idea : `${idea.slice(0, 2)}1`, kind, title, words: 'Show me.', piece, name, round: 1, at: ago(ASKED[idea] ?? 41), ...(page ? { url: `http://localhost:4790/${name}/` } : process_()), ...more }; });
const turnId = (i, n) => (n ? `${i.id.slice(0, 2)}${n}` : i.id), all = IDEAS.flatMap((i, k) => i.turns.map(([you, agent], n) => ({ i, n, id: turnId(i, n), you, agent })));


const when = t => (t.n === 0 ? 90 : t.n === 1 ? ASKED[t.i.id] ?? 50 : 6);
put(data('config.json'), { name: 'proj' });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['todo', 'next', 'taken']) put(data(`${f}.json`), []);
put(data('categories.json'), [{ name: 'feature', meaning: 'something new' }, { name: 'research', meaning: 'finding out' }]);
put(data('decisions.json'), { decide: [], run: [], look: [] });
put(data('board-ids.json'), { last: { T: 100, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), all.map(t => ({ id: t.id, at: ago(when(t)), text: t.you, ...(t.n ? { followUp: t.i.id } : {}), brainstorm: true, read: ago(0) })));
put(data('question-answers.json'), Object.fromEntries(all.map(t => [t.id, { at: ago(when(t) - 0.4), text: t.agent, ...(t.n ? {} : { name: t.i.name, stand: 'Being talked through' }) }])));
put(data('discovery.json'), { n: RUNS.length, runs: RUNS });
const paged = RUNS.filter(r => r.url);
for (const r of paged) put(path.join(previews, r.name, 'index.html'), `<title>${r.title}</title><h1>${r.title}</h1>`);
put(path.join(previews, '.studies.json'), Object.fromEntries(paged.map(r => [r.name, { project: 'proj', idea: r.idea, study: true, at: r.endedAt, note: r.note, ...(r.kind === 'research' ? { research: true } : {}) }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(repo, 'README.md'), '# proj\n\nA small harbour town you walk through at dusk.\n');
put(path.join(dir, 'claude'), `#!/usr/bin/env node
let s = process.argv.join(' '); process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => setTimeout(() =>
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0, result: s.includes('The agent would start:') ? 'Asks: yes' : 'I’ll have it show a roof before, during and after the snow.\\n\\nStart a prototype: Snow that settles, then melts' })), 1200));
`, 0o755);
// what the keeper starts in place of a box: it says which process it is, makes the page after a few seconds, and ends as Claude does
put(path.join(dir, 'bin/bwrap'), `#!/usr/bin/env node
const fs = require('fs'), a = process.argv, i = a.indexOf('RINGMASTER_DISCOVERY_PAGE');
if (i < 0) process.exit(0);
fs.writeSync(3, JSON.stringify({ 'child-pid': process.pid })); console.log(JSON.stringify({ type: 'assistant' }));
setTimeout(() => { fs.writeFileSync(a[i + 1] + '/index.html', '<title>Snow that settles, then melts</title><h1>Snow</h1>');
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, result: 'Done.\\nNote: A minute of snow whitens every roof; it melts from the eaves up' })); }, 6000);
`, 0o755);
fs.copyFileSync(fs.realpathSync('/usr/bin/true'), path.join(dir, 'bin/claude')); // the keeper wants a program there, and nothing runs it
spawnSync('git', ['init', '-q', '-b', 'main', repo]);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_?CODE|INVOCATION_ID$)/.test(k))), PATH: `${dir}/bin:${process.env.PATH}`, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: stateDir, RINGMASTER_STATE_ROOT: stateDir, RINGMASTER_IDEAS_DIR: `${dir}/ideas`, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_CLAUDE: `${dir}/claude` };
const srv = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(tree, 'board/dist') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15_000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await pause(150); } };

async function open(width, mode, id, { motion = false } = {}) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone, reducedMotion: motion ? 'no-preference' : 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  await ctx.route('http://localhost:4790/**', r => r.fulfill({ contentType: 'text/html', body: '<h1>A page</h1>' })); // the pages' own address: no server of ours there
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  await p.goto(new URL(`?mode=${mode}&tab=idea&idea=${id}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready); await pause(900);
  if (await p.locator('[data-guide-close]').count()) await p.locator('[data-guide-close]').click(); // the start guide, until it is closed once
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(400); };
  return { p, press, close: () => ctx.close(), wide: () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    send: async (text, slow) => { const box = p.locator('[data-chat-composer] textarea'); await until('the box is on', () => box.isEnabled()); await (slow ? box.pressSequentially(text, { delay: 45 }) : box.fill(text)); await press(p.getByRole('button', { name: 'Send', exact: true })); } };
}
const failed = [];
const step = async (name, f) => { const t = Date.now(); try { await f(); console.log('ok  ', name, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };
const making = p => p.locator('.chat-making'), page = p => p.locator('.chat-transcript [data-prototype-card]').last();
const SEEN = {
  making: async p => { await making(p).getByText('Prototype being made').waitFor(); await making(p).locator('[data-making-stop]').waitFor(); },
  arrived: async p => { await page(p).getByText('not checked').first().waitFor(); },
  waiting: async p => { await p.locator('[data-making-full]').waitFor(); },
  hour: async p => { await p.getByText('It reached its hour').first().waitFor(); },
};

try {
  if (out) {
    const left = PICTURES.filter(x => !only || only.includes(x));
    await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) await step(`picture ${x}`, async () => {
      const [f, w, m] = x.split('-'), s = await open(+w, m, SCENES[f]);
      try { await SEEN[f](s.p); await pause(300); assert.ok(await s.wide() <= 0, 'no sideways scroll'); } finally { await s.p.screenshot({ path: `${out}/${x}.png` }); await s.close(); }
    }); }));
  }
  if (out && !has('--no-clip')) await step('clip: asked for in words, until it arrives', async () => {
    const s = await open(1440, 'light', 'Q60', { motion: true }), { p } = s, at = path.join(dir, 'clip'), frames = []; fs.mkdirSync(at);
    const cdp = await p.context().newCDPSession(p);
    cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(frames.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); frames.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
    await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1200);
    await s.send('Can you mock that up, so I can see it?', true);
    await making(p).getByText('Prototype being made').waitFor({ timeout: 20_000 }); await page(p).locator('[data-verdict=approve]').waitFor({ timeout: 20_000 }); await pause(3500);
    await cdp.send('Page.stopScreencast'); const end = Date.now() / 1000;
    fs.writeFileSync(`${at}/list`, frames.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.02, (frames[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/asked-1440.mp4`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr ?? String(r.error)); await s.close();
  });
  if (!has('--no-check')) {
    await step('asked for in words, refined, then discarded, by its own buttons', async () => {
      const s = await open(1440, 'light', 'Q50'), { p, press } = s;
      try {
        await s.send('Mock up how far they rock.');
        const run = await until('it started', () => runs().find(r => r.idea === 'Q50' && r.title.startsWith('Snow')), 20_000);
        assert.match(await until('it says so', async () => { const t = await p.locator('.chat-transcript').innerText(); return /started a prototype/.test(t) && t; }), /go on talking meanwhile/);
        await until('its page', () => runs().find(r => r.id === run.id).url, 25_000);
        const mine = page(p); await mine.locator('[data-verdict=refine]').waitFor();
        await press(mine.locator('[data-verdict=refine]')); await mine.locator('[data-refine] textarea').fill('Less, and slower'); await press(mine.locator('[data-refine-send]'));
        await making(p).getByText('Round 2').first().waitFor(); const two = await until('round 2', () => runs().find(r => r.name === run.name && r.round === 2)); assert.equal(two.words, 'Less, and slower');
        await until('round 2 is here', () => runs().find(r => r.id === two.id).url, 25_000); await page(p).locator('[data-made-kind]', { hasText: 'ready · Round 2' }).waitFor(); // round 1's card, with a Discard of its own, stands until the page has it
        await press(page(p).locator('[data-verdict=drop]')); await press(p.locator('[data-drop-yes]:enabled'));
        await until('gone', () => !fs.existsSync(path.join(previews, run.name)) && !runs().some(r => r.name === run.name)); assert.ok(read('questions.json').some(q => q.id === 'Q50'), 'the idea stays');
      } catch (e) { if (out) await p.screenshot({ path: `${out}/last.png` }); throw e; } finally { await s.close(); }
    });
    await step('Stop, on the phone', async () => {
      const s = await open(390, 'dark', 'Q55'), { p, press } = s;
      try {
        await press(making(p).locator('[data-making-stop]')); await p.locator('.chat-transcript [data-made]').getByText('Prototype stopped').waitFor();
        assert.equal(await making(p).count(), 0); const r = runs().find(x => x.idea === 'Q55'); assert.equal(r.state, 'stopped'); console.log('     it says:', (await p.locator('.chat-transcript [data-made]').innerText()).replace(/\n+/g, ' / '));
      } finally { await s.close(); }
    });
  }
  if (failed.length) { process.exitCode = 1; for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => /(asker|discovery)[^/]*\.log$/.test(f))) console.error(fs.readFileSync(path.join(dir, f), 'utf8').slice(-1500)); } else console.log('all ok');
} finally { await b.close(); srv.kill(); for (const pid of sleeps) try { process.kill(pid); } catch {} fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
