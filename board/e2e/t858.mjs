// T858: an idea's chat on every kind that isn't a study, light. Run from board/ on the PC (t858-pc.sh, which builds
// both). `--before` (FIXTURE_DIST: main's build) takes the before frames alone. Frames, each at 1440 and 390,
// {before,after}: parked (a Parked idea), made (a question made into a card), note (a To do note), option (a chat
// whose last answer offers Park); and, after alone, used (that option once pressed) with, on the phone, used-track (its
// Where it is, a pane of its own there). After its frame each is used: a message
// sent, the option pressed. Each has a fixture server of its own, so no frame shows what another did.
// `--shots option,used`: every frame is still used and checked, only these are photographed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const only = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1].split(',') : null;
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
const ago = min => new Date(Date.parse(state.recordedAt) - min * 60000).toISOString();
const PARK = 'Park: Waits for the new light model, so the hum is tuned once';
state.questions.push(
  { id: 'Q940', at: ago(300), text: 'Why does the light stop at a bridge?', archived: ago(280), task: 'T641', answer: { at: ago(298), text: 'A bridge is counted as an empty tile, so the light ends there. Counting it as wire fixes it.' } },
  { id: 'Q941', at: ago(60), brainstorm: true, text: 'Should each wire hum at its own pitch?', answer: { at: ago(58), text: 'It could: short wires high, long ones low. It depends on how bright a wire gets, which the new light model changes.' },
    thread: [{ id: 'Q1201', at: ago(20), followUp: 'Q941', brainstorm: true, text: 'Then let’s park this until that’s in.', answer: { at: ago(19), text: `The light model is in Queued, so this can wait for it.\n\nOptions:\na. ${PARK}` } }] });
state.next = [...(state.next ?? []), { id: 'T641', at: ago(280), text: 'Carry light over bridges', category: 'fix' }];
state.ideas.unshift(
  { id: 'Q941', from: 'brainstorm', state: 'active', title: 'Should each wire hum at its own pitch?', at: ago(19), badge: 'Talking', cards: [], messages: 4, track: { Talk: [{ text: 'This chat', line: 'messages' }] }, events: [] },
  { id: 'Q940', from: 'question', state: 'active', title: 'Why does the light stop at a bridge?', at: ago(280), badge: 'Queued', cards: ['T641'], messages: 2, track: { Talk: [{ text: 'This chat', line: 'messages' }] }, events: [{ at: ago(280), text: 'T641 queued' }] });

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const ONE = { parked: 'Q910', made: 'Q940', note: 'T640', option: 'Q941' };

/** One frame at one width, on a board and a page of its own: the pointer has been nowhere, so no row is hovered. */
async function run(width, name, id) {
  const phone = width === 390, file = `${out}/t858-${tag}-${width}-${name}.json`;
  const shoot = (p, frame) => (!only || only.includes(frame)) && p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt } });
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: 'light' });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  const press = l => (phone ? l.tap() : l.click());
  const box = p.locator('[data-chat-composer] textarea'), chat = p.locator('[data-pane="chat"][data-idea]');
  try {
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.goto(`${url}/?mode=light&tab=idea&idea=${id}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await p.waitForTimeout(1500);
    await shoot(p, name);
    if (before) return;
    assert.equal(await box.count(), 1, `${width} ${name}: a reply box`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width} ${name}: nothing runs off the side`);
    if (name === 'option') {
      const row = p.locator('[data-makes="park"] button');
      console.log(width, 'the Park row as photographed', JSON.stringify(await row.evaluate(e => ({ hover: e.matches(':hover'), focus: e === document.activeElement, border: getComputedStyle(e).borderColor, fill: getComputedStyle(e).backgroundColor }))));
      assert.equal(await row.evaluate(e => e.matches(':hover') || e === document.activeElement), false, `${width}: its resting style`);
      await press(row);
      await p.locator('[data-pick="park"]').waitFor();
      assert.match(await p.locator('[data-chat-rest]').innerText(), /^Parked: Waits for the new light model/);
      assert.match(await p.locator('[data-pick="park"]').innerText(), /Parked/);
      assert.equal(await box.count(), 1, `${width}: still a box once parked`);
      assert.equal(await p.locator('[data-makes="park"]').count(), 0, `${width}: never pressed twice`);
      if (!phone) await p.mouse.move(0, 0);
      await p.waitForTimeout(800); await shoot(p, 'used');
      // Where it is: the long reason in its head, two lines at most, inside the pane, the title whole
      if (phone) { await p.locator('[data-pill]').nth(2).tap(); await p.waitForTimeout(1200); }
      const head = p.locator('[data-column-head]:has(.track-note)');
      const at = await head.evaluate(h => {
        const box = e => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height }; };
        const title = h.querySelector('h2'), note = h.querySelector('.track-note');
        return { head: box(h), pane: box(h.closest('[data-column]')), note: box(note), title: box(title), line: parseFloat(getComputedStyle(note).lineHeight), whole: title.scrollWidth <= title.clientWidth, cut: note.scrollHeight > note.clientHeight, tip: note.title, wide: innerWidth };
      });
      console.log(width, 'Where it is', JSON.stringify(at));
      assert.ok(at.note.right <= at.head.right + 0.5 && at.note.right <= at.pane.right && at.note.right <= at.wide, `${width}: the reason ends inside the pane`);
      assert.ok(at.note.left >= at.title.right, `${width}: beside the title, not over it`);
      assert.ok(at.whole, `${width}: the title whole`);
      assert.ok(at.note.height <= at.line * 2 + 1 && at.note.top >= at.pane.top && at.note.bottom <= at.head.bottom + 0.5, `${width}: two lines at most, inside the head`);
      assert.equal(at.tip, 'Parked: Waits for the new light model, so the hum is tuned once');
      if (phone) await shoot(p, 'used-track');
      return;
    }
    await box.fill('Is it still worth it?'); await box.press('Enter');
    await chat.getByText('Is it still worth it?').first().waitFor(); await p.waitForTimeout(800);
    const now = await chat.getAttribute('data-idea'), how = await chat.getAttribute('data-chat');
    if (name === 'note') { assert.notEqual(now, id); assert.equal(how, 'active'); assert.ok((await chat.innerText()).includes('Mirror tiles')); }
    else { assert.equal(now, id); assert.equal(how, name === 'parked' ? 'parked' : 'active'); }
    console.log(tag, width, name, `${id} → ${now}, ${how}`);
  } finally { await context.close(); server.kill(); }
}
try {
  const done = await Promise.allSettled([1440, 390].map(async width => { for (const [name, id] of Object.entries(ONE)) if (!before || !only || only.includes(name)) await run(width, name, id); }));
  for (const d of done) if (d.status === 'rejected') throw d.reason;
  console.log(`t858 ${tag}: ok`);
} finally { await browser.close(); }
