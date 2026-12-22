// T804, T806: answering from a For you card. A card's buttons are its full card's; a press waits 5 s in the page with
// Undo ("Sending in 5 s"), then goes once through the full card's own action, and the card after it comes to the
// front. Undo sends nothing; closing the stack sends at once; a swipe never presses; a look not yet opened opens its full
// card; a press whose card was answered elsewhere is dropped, and the bar says so. An Ask answer's card has its thread's
// actions, an alarm's card its Silence and Dismiss (Dismiss held the same). Checks the after build and shoots before
// (main) / after frames into $HEAVY_OUT, dark, each pair from one fixture, shot at the same point:
//   {desktop,phone}-decide-{before,after}     the open stack, D12 at the front
//   {desktop,phone}-answercard-{before,after} Q7 (an Ask answer with Options) at the front, nothing pressed yet
//   {desktop,phone}-pending-after             b pressed on D12: what was pressed, "Sending in 5 s", Undo
//   {desktop,phone}-sent-after                5 s on: D12 answered and gone, D13 at the front
//   desktop-dismiss-after                     Dismiss pressed on Q7, with its Undo
//   desktop-dropped-after                     a pressed on D12, then D12 answered on another screen (a real POST to the
//                                             board): the press dropped, unsent, and the bar says why
//   desktop-withdrawn-after                   a pressed on D12, then its card opened: the full card says it wasn't sent
//   desktop-alarm-{before,after}              the alarm W-eng4 at the front: after, with Silence and Dismiss
// Usage: node board/e2e/t804-capture.mjs <main's built board/dist> (board/e2e/t804-pc.sh builds both).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [base] = process.argv.slice(2);
// SHOTS: the frames to shoot, by name without .png (none given: all); every check runs either way
const only = process.env.SHOTS?.split(',');
const wanted = name => !only || only.includes(name.replace('.png', ''));
const out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });

const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
const ago = m => new Date(Date.parse(state.recordedAt) - m * 60_000).toISOString();
const alarms = state.watch.runs;
state.watch.runs = [];
state.queue.run = [];
state.questions = [{ id: 'Q7', at: ago(50), text: 'Should the settings page split into tabs?',
  answer: { at: ago(40), text: 'Split it: three tabs. The long page is past 2,000 px on a phone.\n\nOptions:\na. Split into three tabs\nb. Task: Split the settings page into tabs' } }];

async function run(url, phase, width) {
  const phone = width === 390, after = phase === 'after';
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const errors = [], sent = [];
  page.on('pageerror', error => errors.push(error.message));
  // the actions sent, less the face-up reports (T252's "viewed", not an answer)
  page.on('request', r => { if (r.url().includes('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') sent.push(a); } });
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(state.recordedAt));
  // every card read but D12, D13 and Q7, so they lead the stack in that order
  await page.addInitScript(() => { try { localStorage.setItem('rm-foryou-read:sample-app', '["L7"]'); } catch {} });
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  const bar = page.locator('.fy-bar');
  const frontKey = () => page.locator('.fy-deck-card[data-depth="0"] [data-stack-card]').getAttribute('data-stack-card');
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  const shot = async frame => {
    const name = [phone ? 'phone' : 'desktop', frame, phase].join('-') + '.png';
    if (!wanted(name)) return;
    await page.screenshot({ path: path.join(out, name) });
    console.log(name);
  };
  const goTo = async key => {
    for (let i = 0; i < 10 && (await frontKey()) !== key; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(500); }
    assert.equal(await frontKey(), key);
  };
  await bar.click();
  await page.waitForTimeout(800);
  await goTo('D12');
  await shot('decide');
  // the Ask answer's card, before anything is pressed: both builds show the same stack
  await goTo('answer-Q7');
  await shot('answercard');
  if (after) {
    await goTo('D12');
    // a drag that starts on an option steps the stack, and presses nothing
    if (!phone) {
      const b = await front.locator('button.fy-more-opt').first().boundingBox();
      await page.mouse.move(b.x + 20, b.y + 10);
      await page.mouse.down();
      for (let dy = 10; dy <= 140; dy += 10) await page.mouse.move(b.x + 20, b.y + 10 + dy);
      await page.mouse.up();
      await page.waitForTimeout(700);
      assert.equal(await page.locator('[data-pending]').count(), 0, 'a drag presses nothing');
      await goTo('D12');
    }
    // b pressed: held, nothing sent; Undo withdraws it
    await front.locator('button.fy-more-opt[data-letter="b"]').click();
    await page.waitForTimeout(300);
    assert.match(await front.locator('[data-pending]').textContent(), /Ink.*Sending in 5 s.*Undo/);
    await shot('pending');
    await front.getByRole('button', { name: 'Undo' }).click();
    await page.waitForTimeout(5500);
    assert.equal(sent.length, 0, 'Undo sends nothing');
    assert.equal(await front.locator('button.fy-more-opt').count(), 2);
    // pressed again and left: it goes once, 5 s on, and the next card comes to the front
    await front.locator('button.fy-more-opt[data-letter="b"]').click();
    await page.waitForTimeout(4000);
    assert.equal(sent.length, 0);
    await page.waitForTimeout(2000);
    assert.deepEqual(sent.map(a => [a.kind, a.id, a.text]), [['answer', 'D12', 'Ink']]);
    await page.waitForTimeout(800);
    assert.equal(await frontKey(), 'D13', 'the next card comes to the front');
    // the pointer rests where b was pressed, now D13's row: a phone's row shows no hover for it; the desktop's is moved off
    const edge = l => front.locator(`button.fy-more-opt[data-letter="${l}"]`).evaluate(el => getComputedStyle(el).borderColor);
    if (phone) assert.equal(await edge('b'), await edge('a'), 'the tap leaves no hover on the next card');
    else { await page.mouse.move(width / 2, 200); await page.waitForTimeout(400); }
    await shot('sent');
    // a look not yet opened: its press opens the full card, nothing held
    await goTo('L7');
    await front.locator('button.fy-more-pick[data-pick="Good"], button.fy-more-opt').first().click();
    await page.waitForTimeout(800);
    assert.equal(await page.locator('[role="dialog"][data-state="open"], [role="dialog"]:not(.fy-floating)').count() > 0, true, 'the look opens');
    assert.equal(await page.locator('[data-pending]').count(), 0);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
  }
  if (after) {
    await goTo('answer-Q7');
    await front.getByRole('button', { name: 'Dismiss' }).click();
    await page.waitForTimeout(300);
    assert.match(await front.locator('[data-pending]').textContent(), /Dismiss.*Undo/);
    if (!phone) await shot('dismiss');
    // closing the stack sends it at once, once
    await page.keyboard.press('Escape');
    await page.waitForTimeout(800);
    assert.deepEqual(sent.slice(1).map(a => [a.kind, a.id]), [['question-dismiss', 'Q7']]);
    await page.waitForTimeout(5500);
    assert.equal(sent.length, 2, 'never twice');
  }
  assert.deepEqual(errors, []);
  await page.close();
}

const open = async (url, width = 1440) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: 'dark' });
  const errors = [], sent = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', r => { if (r.url().includes('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') sent.push(a); } });
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.addInitScript(() => { try { localStorage.setItem('rm-foryou-read:sample-app', '["L7"]'); } catch {} });
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await page.locator('.fy-bar').click();
  await page.waitForTimeout(800);
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  const frontKey = () => front.locator('[data-stack-card]').getAttribute('data-stack-card');
  const goTo = async key => {
    for (let i = 0; i < 10 && (await frontKey()) !== key; i++) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(500); }
    assert.equal(await frontKey(), key);
  };
  const shot = async name => { if (!wanted(name)) return; await page.screenshot({ path: path.join(out, name + '.png') }); console.log(name + '.png'); };
  return { page, errors, sent, front, frontKey, goTo, shot };
};

// a held press whose card is answered on another screen: dropped, never sent (it would overwrite that answer)
async function dropped(url) {
  const { page, errors, sent, front, frontKey, goTo, shot } = await open(url);
  await goTo('D12');
  await front.locator('button.fy-more-opt[data-letter="a"]').click();
  await page.waitForTimeout(300);
  await front.locator('[data-pending]').waitFor();
  // another screen answers D12: a real action on the board, which pushes the new state to this page
  const r = await (await fetch(url + '/api/action?project=sample-app', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id: 'D12', text: 'Ink' }) })).json();
  assert.equal(r.ok, true, 'the other screen\'s answer is saved');
  await page.waitForTimeout(1200);
  assert.match(await page.locator('[data-stack-note]').textContent(), /“a\. Teal” not sent: D12 was answered elsewhere/);
  assert.notEqual(await frontKey(), 'D12');
  await page.mouse.move(720, 200);
  await page.waitForTimeout(400);
  await shot('desktop-dropped-after');
  await page.waitForTimeout(5000);
  assert.deepEqual(sent, [], 'the dropped press never goes');
  assert.deepEqual(errors, []);
  await page.close();
}

// a held press, then its own card opened: the press is withdrawn and the full card says so
async function withdrawn(url) {
  const { page, errors, sent, front, goTo, shot } = await open(url);
  await goTo('D12');
  await front.locator('button.fy-more-opt[data-letter="a"]').click();
  await front.locator('[data-pending]').waitFor();
  await front.click({ position: { x: 40, y: 20 } });
  await page.waitForTimeout(1000);
  assert.match(await page.locator('[data-answer-failed]').textContent(), /“a\. Teal” wasn’t sent\. Answer it here\./);
  await shot('desktop-withdrawn-after');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(5500);
  assert.deepEqual(sent, [], 'withdrawn: nothing sent');
  assert.deepEqual(errors, []);
  await page.close();
}

// an alarm's card: after, with the full card's Silence and Dismiss; Dismiss held with Undo
async function alarm(url, phase) {
  const { page, errors, sent, front, goTo, shot } = await open(url);
  await goTo('alarm-W-eng4');
  await shot('desktop-alarm-' + phase);
  if (phase === 'after') {
    const acts = front.locator('[data-alarm-acts]');
    assert.ok(await acts.getByRole('button', { name: 'Dismiss' }).count() === 1);
    assert.ok(await acts.locator('[data-silence]').count() === 1, 'Silence on the card');
    await acts.getByRole('button', { name: 'Dismiss' }).click();
    await page.waitForTimeout(300);
    assert.match(await front.locator('[data-pending]').textContent(), /Dismiss.*Undo/);
    await front.getByRole('button', { name: 'Undo' }).click();
    await page.waitForTimeout(5500);
    assert.deepEqual(sent, [], 'Undo sends nothing');
  }
  assert.deepEqual(errors, []);
  await page.close();
}

const serve = async (file, dist, go) => {
  const server = spawn('node', ['board/e2e/fixture-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_DIST: dist } });
  try {
    const url = await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => {
        const port = /localhost:(\d+)/.exec(chunk);
        if (port) resolve('http://127.0.0.1:' + port[1]);
      });
      server.on('exit', reject);
    });
    await go(url);
  } finally { server.kill(); }
};

try {
  const file = path.resolve(out, 'state-t804.json');
  fs.writeFileSync(file, JSON.stringify(state));
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) await serve(file, dist, async url => {
    for (const width of [1440, 390]) {
      await fetch(url + '/__fixture/reset', { method: 'POST' });
      await run(url, phase, width);
    }
    if (phase === 'after') for (const f of [dropped, withdrawn]) { await fetch(url + '/__fixture/reset', { method: 'POST' }); await f(url); }
  });
  // the alarm's pair, from a fixture with W-eng4 back in it
  const alarmFile = path.resolve(out, 'state-t804-alarm.json');
  fs.writeFileSync(alarmFile, JSON.stringify({ ...state, watch: { ...state.watch, runs: alarms } }));
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) await serve(alarmFile, dist, url => alarm(url, phase));
} finally { await browser.close(); }
