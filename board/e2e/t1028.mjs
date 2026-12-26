#!/usr/bin/env node
// T1028's live check and pictures, on the real board server (core/board/server.mjs) over a scratch project of made-up ideas:
// a Drop asks, Keep keeps, one whose list changed asks again, and after it the whole data folder is searched for the idea; one
// study dropped alone; an idea with a task; a study that can't be stopped; a dropped idea's link; a link to a dropped study.
//   node board/e2e/t1028.mjs <this tree's built board/dist> [--shots row-390-dark,…] [--no-clip]    (board/e2e/t1028-pc.sh)
// Pictures (HEAVY_OUT): row, study, tasks, failed and link at 1440 and 390, light and dark, and drop-390.mp4.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const only = (process.argv[process.argv.indexOf('--shots') + 1] ?? '').split(','), picked = process.argv.includes('--shots'), noClip = process.argv.includes('--no-clip');
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1028-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));
const link = n => `http://localhost:4790/${n}/`;

// each idea: its chat, and its studies as [card, page, title, open look?]
const IDEAS = [
  { id: 'Q10', name: 'Lanterns that drift', stand: 'Three drift paths to try', text: 'Could the lanterns drift with the wind?', say: 'Yes: a slow drift reads best. Three paths would show it.', studies: [['T10', 'lantern-paths', 'Lantern drift: three paths', true], ['T11', 'lantern-glow', 'Lantern glow at dusk']] },
  { id: 'Q20', name: 'A tide that turns', stand: 'Two speeds, side by side', text: 'What if the tide turned every few minutes?', say: 'It works if the player can see it coming.', studies: [['T20', 'tide-speed', 'Tide: two speeds'], ['T21', 'tide-line', 'Where the tide line sits', true]] },
  { id: 'Q30', name: 'Bridges that sing', stand: 'Building', text: 'Should a bridge hum when a cart crosses?', say: 'A low note, once per crossing.', studies: [], task: 'T30' },
  { id: 'Q40', name: 'Moths round the lamp', stand: 'A study is being started', text: 'Moths should gather round a lit lamp.', say: 'A study could show how many before it is too busy.', studies: [], making: 'T40' },
  { id: 'Q50', name: 'Kites over the harbour', stand: 'Two sails compared', text: 'Kites over the harbour, one per boat?', say: 'One per boat is a lot of string. Try one per pier.', studies: [['T50', 'kite-sails', 'Kite sails: two shapes', true]] },
  { id: 'Q60', name: 'Snow that settles', stand: 'Settle for a minute, then melt', text: 'Snow should settle on the roofs.', say: 'It can settle for a minute, then melt.', studies: [['T60', 'snow-roofs', 'Snow on three roofs', true]] },
  { id: 'Q70', name: 'A market at night', stand: 'Stalls light up in turn', text: 'A night market, with stalls that light up in turn?', say: 'Lit in turn, the eye follows them down the street.', studies: [] },
];
const study = (card, title, id) => ({ id: card, text: `Study: ${title}`, category: 'research', at: ago(80), question: id, finished: { at: ago(40), by: 'done' } });
put(data('config.json'), { name: 'proj', asker: false });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
put(data('todo.json'), []);
put(data('next.json'), [{ id: 'T30', text: 'A bridge hums as a cart crosses', category: 'feature', at: ago(20), question: 'Q30' }]);
put(data('taken.json'), IDEAS.flatMap(i => [...i.studies.map(([card, , title]) => study(card, title, i.id)), ...(i.making ? [{ ...study(i.making, 'moths round one lamp', i.id), finished: undefined }] : [])]));
put(data('board-ids.json'), { last: { T: 100, Q: 400, F: 0, D: 0 }, queued: Object.fromEntries(read('taken.json').map((c, n) => [c.text, `Q${300 + n}`])), done: {} });
put(data('questions.json'), IDEAS.map((i, n) => ({ id: i.id, at: ago(90 - n), text: i.text, brainstorm: true, read: ago(0), studies: [...i.studies.map(s => s[0]), ...(i.making ? [i.making] : [])], ...(i.task ? { task: i.task } : {}) })));
put(data('question-answers.json'), Object.fromEntries(IDEAS.map((i, n) => [i.id, { at: ago(89 - n), text: i.say, name: i.name, stand: i.stand }])));
put(data('decided.md'), `# Decided\n\n- [Kites over the harbour] L-T50 · 2026-12-20 · [Kite sails: two shapes](${link('kite-sails')}) — Needs work: fewer strings\n`);
put(data('decisions.json'), { decide: [], run: [], look: IDEAS.flatMap(i => i.studies.filter(s => s[3]).map(([card, page, title]) => ({ id: `L-${card}`, title, what: 'Open it and say which way to go', link: link(page), study: true, asked: ago(30) }))) });
put(data('tasks/T50-kite-sails.md'), '# T50: Kite sails\n\nTarget: two shapes\n');
put(data('tasks/reports/T50.md'), '# T50\n\nTwo shapes, side by side.\n');
for (const i of IDEAS) for (const [, page, title] of i.studies) put(path.join(previews, page, 'index.html'), `<title>${title}</title>`);
put(path.join(previews, '.studies.json'), Object.fromEntries(IDEAS.flatMap(i => i.studies.map(([card, page]) => [page, { project: 'proj', at: ago(35), card, study: true }]))));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
spawnSync('git', ['init', '-q', '-b', 'main', repo]);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_NOTIFY: 'off', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await pause(150); } };

async function open(width, mode, id, tab = 'idea') {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  await p.goto(new URL(`?mode=${mode}&tab=${tab}&idea=${id}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' }); await pause(900);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(500); };
  const to = async n => { if (phone) await press(p.locator('[data-pills] button').nth(n)); }; // 0 the list, 1 the chat
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  return { p, phone, press, to, wide, close: () => ctx.close(), row: p.locator(`[data-ideas=active] [data-id="${id}"]`),
    rowDrop: async () => { await to(0); await press(p.locator(`[data-id="${id}"] [data-row-more]`)); await press(p.locator('[data-move=drop]')); await p.locator('.drop-row [data-drop-confirm]:not([aria-busy])').waitFor(); } };
}
/** The files under the data folder and the previews that name any of `words`, whole. */
const naming = (...words) => { const re = new RegExp(words.map(w => `(?<![A-Za-z0-9])${w}(?![0-9])`).join('|')); return [repo, previews, path.join(dir, 'state')].flatMap(d => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true, withFileTypes: true }) : []).filter(e => e.isFile() && !e.parentPath.includes('/.git'))
  .map(e => path.join(e.parentPath, e.name)).filter(f => re.test(f) || re.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(dir, f))).sort(); };
const failed = [];
const step = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };

try {
  await step('an idea dropped from its chat: Keep keeps it, a list that changed asks again, then it is gone from every file but the record', async () => {
    const s = await open(1440, 'light', 'Q50'), { p, press } = s, ask = async () => { await press(p.locator('[data-chat-more]')); await press(p.locator('[data-move=drop]')); await p.locator('[data-drop-yes]:enabled').waitFor(); };
    await ask();
    console.log('     the ask ·', (await p.locator('[data-drop-confirm]').innerText()).replace(/\n+/g, ' / '));
    await press(p.locator('[data-drop-no]')); assert.equal(await p.locator('[data-drop-ask]').count(), 0); assert.ok(read('questions.json').some(q => q.id === 'Q50'));
    await ask();
    put(data('todo.json'), [...read('todo.json'), { id: 'T55', text: 'Buy string', at: ago(0), question: 'Q50' }]); put(data('questions.json'), read('questions.json').map(q => (q.id === 'Q50' ? { ...q, idea: 'T55' } : q)));
    await press(p.locator('[data-drop-yes]')); await p.locator('[data-drop-refused]').waitFor();
    assert.ok(read('questions.json').some(q => q.id === 'Q50'), 'nothing dropped yet'); assert.match(await p.locator('[data-drop-confirm]').innerText(), /To do/);
    console.log('     changed ·', await p.locator('[data-drop-refused]').innerText());
    await press(p.locator('[data-drop-yes]:enabled'));
    await until('gone from the chats', () => !read('questions.json').some(q => q.id === 'Q50'));
    await p.locator('[data-was-dropped]').waitFor();
    const left = await until('the pages gone', () => !fs.existsSync(path.join(previews, 'kite-sails')) && naming('Q50', 'kite-sails', 'Kite', 'string'));
    console.log('     still named in ·', left.join(', '));
    assert.deepEqual(left.filter(f => !/decided\.md$|tasks\/T50-kite-sails\.md$|tasks\/reports\/T50\.md$|dropped\.jsonl$/.test(f)), []);
    console.log('     the record ·', fs.readFileSync(data('dropped.jsonl'), 'utf8').trim());
    await s.close();
  });
  await step('one study of an idea dropped alone: the idea and its other study stay', async () => {
    const s = await open(390, 'light', 'Q20'), { p, press } = s;
    await press(p.locator('[data-study-row="tide-speed"] [data-study-act=drop]')); await press(p.locator('[data-drop-yes]:enabled'));
    await until('its page gone', () => !fs.existsSync(path.join(previews, 'tide-speed')));
    await p.locator('[data-study-row="tide-speed"]').waitFor({ state: 'detached' });
    assert.ok(read('questions.json').some(q => q.id === 'Q20')); assert.ok(fs.existsSync(path.join(previews, 'tide-line'))); assert.equal(await p.locator('[data-prototype-card="tide-line"]').count(), 1);
    await s.close();
  });
  const cantStop = () => step('a study that nobody can be told to stop: the Drop says why, and nothing went', async () => {
    const s = await open(1440, 'light', 'Q40'), { p, press } = s, was = fs.readFileSync(data('questions.json'), 'utf8');
    await press(p.locator('[data-chat-more]')); await press(p.locator('[data-move=drop]')); await press(p.locator('[data-drop-yes]:enabled'));
    await p.locator('[data-drop-state=failed]').first().waitFor();
    console.log('     ', await p.locator('[data-drop-state=failed]').first().innerText());
    assert.equal(fs.readFileSync(data('questions.json'), 'utf8'), was);
    await s.close();
  });
  if (out) {
    const SCENES = {
      row: ['Q10', async s => s.rowDrop()],
      study: ['Q10', async s => { await s.press(s.p.locator('[data-study-row="lantern-glow"] [data-study-act=drop]')); await s.p.locator('[data-drop-yes]:enabled').waitFor(); await s.p.locator('[data-drop-ask]').scrollIntoViewIfNeeded(); }],
      tasks: ['Q30', async s => { await s.to(0); await s.press(s.p.locator('[data-id="Q30"] [data-row-more]')); assert.deepEqual(await s.p.locator('[data-move]').allInnerTexts(), ['Done', 'Park']); }],
      failed: ['Q40', async s => { await s.p.locator('[data-drop-state=failed]').first().waitFor(); }],
      link: ['Q50', async s => { await s.p.locator('[data-was-dropped]').waitFor(); }],
    };
    const shoot = async (...scenes) => { const left = scenes.flatMap(f => [1440, 390].flatMap(w => ['light', 'dark'].map(m => [f, w, m]))).filter(x => !picked || only.includes(x.join('-')));
    await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) { const [f, w, m] = x; await step(`picture ${x.join('-')}`, async () => {
      const s = await open(w, m, SCENES[f][0]); try { await SCENES[f][1](s); await pause(500); assert.ok(await s.wide() <= 0, 'no sideways scroll'); } finally { await s.p.screenshot({ path: `${out}/${f}-${w}-${m}-after.png` }); await s.close(); }
      if (w === 390) console.log('     ok width');
    }); } })); };
    await shoot('row', 'study', 'tasks', 'link');
    if (!noClip) await step('clip: Drop, Keep, Drop again, confirm', async () => {
      const s = await open(390, 'light', 'Q60'), { p } = s, at = path.join(dir, 'clip'), frames = []; fs.mkdirSync(at);
      await s.to(0); const cdp = await p.context().newCDPSession(p);
      cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(frames.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); frames.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
      await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1200);
      await s.rowDrop(); await pause(2500); await s.press(p.locator('[data-drop-no]')); await pause(1200);
      await s.rowDrop(); await pause(1500); await s.press(p.locator('[data-drop-yes]'));
      await p.locator('[data-ideas=active] [data-id="Q60"]').waitFor({ state: 'detached' }); await pause(2000);
      await cdp.send('Page.stopScreencast'); const end = Date.now() / 1000;
      fs.writeFileSync(`${at}/list`, frames.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.02, (frames[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
      const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/drop-390.mp4`], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr ?? String(r.error)); await s.close();
    });
    await cantStop(); await shoot('failed');
  } else await cantStop();
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
