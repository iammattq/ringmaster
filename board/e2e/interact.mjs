#!/usr/bin/env node
// Every board interaction in a real browser, against the fixture server (fixture-server.mjs), checked through
// /api/state, on the board's one shape (T541: Project view, where it opens): Queued by keyboard and drag, a waiting
// card's snap-back and reorder, Nudge (T51), Park from a queued card's dialog; New task in the + window, the
// 2,000-character cap, its images (T23: paste, the picker, the limits, ×, the bell's paths, the card's dialog); the
// designer's stack (D240, compact cards D241): decides answered in their dialogs, look and run items; the retry after a
// 503; drafts surviving a reload; the reload rules on a new harness version (UP1); the phone layout below md; the project
// switcher on the real data layer (LY4: a pick loads the other project's state and socket in place), and one registered
// project's name as plain text.
// Prints PASS or FAIL per check and exits 1 on any FAIL. Run it on the PC (see README).
//   node e2e/interact.mjs http://localhost:4791/
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { openAdd, closeAdd, isOpen, sendOf, TRIGGER } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const base = process.argv[2] ?? 'http://localhost:4791/';
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const api = async (p, init) => (await fetch(new URL(p, base), init));
const state = async () => (await api('/api/state')).json();
const ids = list => list.map(t => t.id);
const results = [];
const check = (name, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(got)}`);
const pause = ms => new Promise(r => setTimeout(r, ms));
/** T292: the page out of view and back (another tab, the phone locked): a page in view and untouched may be being read,
 *  so a new version waits for this (or 10 min) before it reloads. */
const awayAndBack = p => p.evaluate(() => {
  for (const v of ['hidden', 'visible']) { Object.defineProperty(document, 'visibilityState', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
});

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 1800 } });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(base, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
  const card = id => p.locator('[role="listitem"]', { hasText: id }).first();
  const centre = async loc => { const bb = await loc.boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };

  const draftOf = () => p.evaluate(() => Object.entries(localStorage).filter(([k]) => /D13|L7|R4/.test(k)).map(([, v]) => v));

  // Project view (T541: the board's only shape; it opens there): Queued is the kanban's first column, today's sections and drag
  const openCard = async id => { await card(id).locator('[data-card-title]').click(); await pause(900); };
  // New task, in the + window (T482's Task tab; T541: the + offers Task and Ask, an idea starts from New)
  const task = () => p.locator('[data-add-form="task"]');
  const box = () => p.locator('#add-task-text');
  const queueTask = async text => { await openAdd(p, 'task'); await box().fill(text); await sendOf(p, 'task').click(); await pause(1100); };
  const drag = async (from, to) => { await p.mouse.move(from.x, from.y); await p.mouse.down(); for (let i = 1; i <= 25; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 25, from.y + (to.y - from.y) * i / 25); await pause(16); } await pause(200); await p.mouse.up(); await pause(1100); };
  const at = (list, id) => ids(list).indexOf(id);

  // keyboard in Queued: T9 up past T6 among the held ones (each of Queued's lists, New, Briefed and the held ones,
  // reorders among its own cards only: T136, model.tsx moveOf)
  const held = async () => ids((await state()).next.filter(x => x.hold));
  { await card('T9').focus(); await p.keyboard.press('Space'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Space'); await pause(900);
    check('keyboard moves T9 before T6 among the held cards', JSON.stringify(await held()) === '["T9","T6"]', await held()); }

  // T51: a waiting card (T9) dragged above the separator snaps back: no hold cleared, no move out of the waiting group
  { const a = await centre(card('T9')), t = await card('T7').boundingBox(), before = JSON.stringify((await state()).next);
    await drag(a, { x: t.x + t.width / 2, y: t.y + 6 });
    const n = (await state()).next;
    check('a waiting card dragged above the separator changes nothing (hold kept)', JSON.stringify(n) === before && !!n.find(x => x.id === 'T9').hold, ids(n));
    const y = async id => (await card(id).boundingBox()).y;
    check('…and it sits below T7 and T8 still', (await y('T9')) > (await y('T7')) && (await y('T9')) > (await y('T8')), null); }
  // T51: a waiting card dragged under its sibling reorders among the waiting
  { const a = await centre(card('T9')), t = await card('T6').boundingBox();
    await drag(a, { x: t.x + t.width / 2, y: t.y + t.height - 6 });
    check('waiting cards reorder among themselves by a drag (T9 back under T6)', JSON.stringify(await held()) === '["T6","T9"]', ids((await state()).next));
    check('…and no dialog opens after the drag', (await p.getByRole('dialog').count()) === 0, null); }

  // T51: Nudge clears the hold and lands the card at the top of the ready group
  { await openCard('T9');
    await p.getByRole('dialog').getByRole('button', { name: 'Nudge' }).click(); await pause(1100);
    const n = (await state()).next, y = async id => (await card(id).boundingBox()).y;
    check('a nudged waiting card loses its hold and moves to the top of Queued', n[0].id === 'T9' && !n[0].hold && (await y('T9')) < (await y('T7')), ids(n)); }

  // Park on a queued card's dialog (T541: was "Back to Later"): off Queued, back among the ideas as a Parked one
  { await openCard('T8');
    await p.getByRole('dialog').getByRole('button', { name: 'Park', exact: true }).click(); await pause(1100);
    const s = await state();
    check("a queued card's Park takes it off Queued, back to the ideas", ids(s.todo).includes('T8') && !ids(s.next).includes('T8'), { todo: ids(s.todo), next: ids(s.next) }); }

  // a 503 while the server updates: the page tries once more and the action lands (Park on T7)
  { await api('/__fixture/fail-next', { method: 'POST' });
    await openCard('T7');
    await p.getByRole('dialog').getByRole('button', { name: 'Park', exact: true }).click(); await pause(1800);
    check('a 503 is retried once and the action lands', !ids((await state()).next).includes('T7'), ids((await state()).next)); }

  // New task: Queue puts it at the end of Queued; the 2,000-character cap; Escape closes
  { await queueTask('A task queued by the test');
    const n = (await state()).next, made = n.at(-1);
    check('New task (the + window) queues a numbered card at the end of Queued', made?.text === 'A task queued by the test' && !!made.id && (await card(made.id).count()) === 1, ids(n));
    await openAdd(p, 'task');
    await box().fill('x'.repeat(2001)); await p.keyboard.press('Control+Enter'); await pause(700);
    // levain's ChatInput keeps Queue enabled past the cap (levain-ds PR #57): the words say so and a press (Ctrl+Enter
    // above, then Queue itself) queues nothing
    await sendOf(p, 'task').click().catch(() => {}); await pause(700);
    { const said = await task().innerText(), none = !(await state()).next.some(t => t.text.length > 2000);
      check('a task over 2,000 characters says so, and neither Ctrl+Enter nor Queue queues it', said.includes('2,001 characters; the most is 2,000') && none, { said: said.slice(0, 200), none }); }
    await box().fill(''); await closeAdd(p); await pause(400);
    check('Escape closes the window, back to its button', !(await isOpen(p)) && await p.locator(TRIGGER).isVisible(), null); }

  // a task's images (T23, D257): paste and Add image attach (up to 4); a fifth, a 6 MB file and a GIF are refused in
  // plain words; × removes; Queue saves the text and the paths and rings with them; the card's dialog shows them, each
  // opening in a new tab. The server refuses too.
  { // a real PNG, drawn in the page
    const png = Buffer.from(await p.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 320, height: 200 }); const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('shot', 100, 115); const b = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }));
    const pasteInto = async (bytes, type, name) => p.evaluate(({ bytes, type, name }) => {
      const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], name, { type }));
      document.querySelector('#add-task-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, { bytes: [...bytes], type, name });
    const thumbs = (at = task()) => at.getByRole('list', { name: 'Images' }).locator('img');
    const alertText = async () => (await task().getByRole('alert').count()) ? (await task().getByRole('alert').innerText()) : '';
    await openAdd(p, 'task');
    await box().fill('The header wraps on narrow screens');
    await pasteInto(png, 'image/png', 'a.png'); await pause(800);
    check('a paste attaches the image as a thumbnail', (await thumbs().count()) === 1 && (await thumbs().first().evaluate(i => i.naturalWidth)) > 0, await thumbs().count());
    await task().locator('input[type="file"]').setInputFiles([{ name: 'b.png', mimeType: 'image/png', buffer: png }, { name: 'c.png', mimeType: 'image/png', buffer: png }]); await pause(1000);
    check('Add image (the picker) attaches, several at once', (await thumbs().count()) === 3, await thumbs().count());
    await task().locator('input[type="file"]').setInputFiles([{ name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]) }]); await pause(800);
    check('a 6 MB image is refused, saying so', (await alertText()) === 'That image is 6 MB; the most is 5 MB' && (await thumbs().count()) === 3, await alertText());
    await pasteInto(Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), 'image/gif', 'x.gif'); await pause(600);
    check('a GIF is refused, saying so', /^That's a GIF: images can be PNG, JPEG, WebP or SVG/.test(await alertText()) && (await thumbs().count()) === 3, await alertText());
    await pasteInto(png, 'image/png', 'd.png'); await pause(800);
    check('a fourth attaches; then Add image is off', (await thumbs().count()) === 4 && await task().getByRole('button', { name: 'Add image' }).isDisabled(), await thumbs().count());
    await pasteInto(png, 'image/png', 'e.png'); await pause(600);
    check('a fifth is refused, saying so', (await alertText()) === 'A task holds 4 images at most' && (await thumbs().count()) === 4, await alertText());
    await task().getByRole('button', { name: 'Remove image 4' }).click(); await pause(300);
    await task().getByRole('button', { name: 'Remove image 3' }).click(); await pause(300);
    check('× removes an image', (await thumbs().count()) === 2, await thumbs().count());
    await sendOf(p, 'task').click(); await pause(1200);
    const added = (await state()).next.find(t => t.text === 'The header wraps on narrow screens');
    check('Queue saves the text and the two images\' paths', added?.images?.length === 2 && added.images.every(i => /^attachments\/[a-z0-9-]+\.png$/.test(i)), added);
    const files = await Promise.all((added?.images ?? []).map(async i => (await api('/api/attachment?path=' + encodeURIComponent(i))).status));
    check('…and the files are kept, under attachments/', files.length === 2 && files.every(c => c === 200), files);
    const rung = (await (await api('/__fixture/bells')).json()).find(b => b.id === added?.id);
    check('queueing rings the doorbell with the images\' paths', rung?.kind === 'next' && rung.images?.length === 2 && rung.images.every(i => i.startsWith('/') && i.endsWith('.png')), rung);
    await openCard(added.id);
    const d = p.getByRole('dialog');
    // the queued card's dialog shows its images twice: under its details (Thumbs, Board.tsx:437) and on its filed words,
    // the chat's first bubble (CardChat.tsx:84 firstWords, QuestionThread.tsx:203): each list holds the two
    const lists = d.getByRole('list', { name: 'Images' });
    const each = await lists.evaluateAll(ls => ls.map(l => [...l.querySelectorAll('img')].filter(i => i.naturalWidth > 0).length));
    check("the card's dialog shows the two images", each.length >= 1 && each.every(n => n === 2),
      { dialogs: await d.count(), lists: await d.getByRole('list', { name: 'Images' }).count(), imgs: await thumbs(d).evaluateAll(is => is.map(i => i.getAttribute('src'))) });
    check('a thumbnail opens in a new tab', (await d.locator('a[data-thumb]').first().getAttribute('target')) === '_blank', null);
    await p.keyboard.press('Escape'); await pause(900);
    // the server's own limits, past the page
    const up = (body, type) => p.evaluate(async ({ body, type }) => { const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(body) }); return [r.status, (await r.json()).error]; }, { body: [...body], type });
    check('the server refuses a GIF sent as a PNG', JSON.stringify(await up(Buffer.from('GIF89a\x01\x00', 'latin1'), 'image/png')) === JSON.stringify([400, "That's a GIF: images can be PNG, JPEG, WebP or SVG"]), null);
    const big = await p.evaluate(async () => { const b = new Uint8Array(6 * 1024 * 1024); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]); const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'image/png' }, body: b }); return [r.status, (await r.json()).error]; });
    check('the server refuses 6 MB', big[0] === 413 && big[1] === 'That image is 6 MB; the most is 5 MB', big);
    const five = await p.evaluate(async png => { const out = []; for (let i = 0; i < 5; i++) out.push((await (await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(png) })).json()).image); return out; }, [...png]);
    const addFive = await (await api('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'task', text: 'five', images: five }) })).json();
    check('the server refuses a fifth image on a task', addFive.ok === false && /holds 4 images at most$/.test(addFive.error ?? '') && !addFive.state.next.some(t => t.text === 'five'), addFive.error);
    const made = await (await api('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'task', text: 'made up', images: ['attachments/none.png'] }) })).json();
    check('…and an image it doesn\'t keep', made.ok === false, made.error); }

  // a stack card is compact (D241): no answers on it; a tap opens it, and the recommended answer is filled in its dialog
  { check('a stack card carries no answer buttons', (await p.locator('[data-stack-card] button').count()) === 0, null);
    await p.locator('[data-stack-card="D13"] [data-card-title]').click(); await pause(900);
    const rec = p.getByRole('dialog').locator('[data-letter-buttons]').getByRole('button', { name: /: Comfortable$/ }); // T238: lettered
    check('the dialog fills the recommended answer', await rec.evaluate(b => getComputedStyle(b).backgroundColor !== getComputedStyle(b.parentElement).backgroundColor), null);
    await p.getByRole('dialog').locator('textarea').fill('after the switcher'); await pause(200);
    await rec.click(); await pause(1200);
    check('a decide is answered from its dialog, its notes going with the option (D268)', (await state()).answers.D13 === 'Comfortable: after the switcher', (await state()).answers);
    check('…and the draft is cleared', (await draftOf()).length === 0, await draftOf()); }

  // a decide answered from its dialog; the card collapses out
  { await p.getByText('Primary button colour').first().click(); await pause(900);
    check('decide dialog opens', await p.getByRole('dialog').isVisible(), null);
    await p.getByRole('dialog').locator('[data-letter-buttons]').getByRole('button', { name: /: Teal$/ }).click(); await pause(1200);
    check('decide answered', (await state()).answers.D12 === 'Teal', (await state()).answers);
    check('…and its card is gone', (await p.getByText('Primary button colour').count()) === 0, null); }

  // the look's dialog: its After image, loaded through /api/file
  { await p.getByText('Onboarding, second pass').first().click(); await pause(1200);
    // T242 (items.tsx:53-57): the screenshot is the look's one After thumbnail; its target opens from it in the viewer
    const w = await p.getByRole('dialog').locator('img').evaluateAll(els => els.map(e => e.naturalWidth));
    check('look dialog shows its After image (the target opens from it)', w.length === 1 && w[0] > 0, w);
    await p.keyboard.press('Escape'); await pause(900); }

  // a run answered Done
  { await p.getByText('Rotate the staging key').first().click(); await pause(900);
    check('run dialog lists its commands', (await p.getByRole('dialog').locator('code').count()) === 2, null);
    await p.getByRole('dialog').locator('textarea').fill('took two tries'); await pause(200);
    await p.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click(); await pause(1100);
    check('a run\'s Done with notes sends "Done: <notes>" (D268)', (await state()).answers.R4 === 'Done: took two tries', (await state()).answers);
    check('…and its draft is cleared', (await draftOf()).length === 0, await draftOf()); }

  // a draft survives a reload
  { await p.getByText('Onboarding, second pass').first().click(); await pause(900);
    await p.getByRole('dialog').locator('textarea').fill('Keep this while the page reloads');
    await p.reload({ waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
    await p.getByText('Onboarding, second pass').first().click(); await pause(900);
    check('a comment draft survives a reload', (await p.getByRole('dialog').locator('textarea').inputValue()) === 'Keep this while the page reloads', null);
    // …and a look's Good takes that draft with it (D268)
    await p.getByRole('dialog').getByRole('button', { name: 'Good', exact: true }).click(); await pause(1200);
    check('a look\'s Good with notes sends "Good: <notes>"', (await state()).answers.L7 === 'Good: Keep this while the page reloads', (await state()).answers);
    check('…and its draft is cleared', (await draftOf()).length === 0, await draftOf()); }

  // UP1: a new version while the designer is typing shows a note; once quiet, the page reloads
  { await p.evaluate(() => { window.__before = true; });
    await openAdd(p, 'task');
    await box().fill('half-written');
    await api('/__fixture/version', { method: 'POST', body: JSON.stringify({ version: 'b2c3d4e5f6' }) }); await pause(2600);
    // the note is a card in the bell's popover (T75): the bell lists it as waiting
    const waiting = (await p.locator('[data-notify]').first().getAttribute('data-notices')) ?? '';
    check('a new version mid-typing puts its card in the bell and waits', waiting.split(' ').includes('updated') && (await p.evaluate(() => window.__before === true)), waiting);
    await box().fill(''); await closeAdd(p); await pause(3500);
    check('…quiet, but in view and untouched (being read): no reload (T292)', await p.evaluate(() => window.__before === true), null);
    await awayAndBack(p); await pause(3500);
    check('…and reloads once the page has been away and back', await p.evaluate(() => window.__before !== true), null); }

  // below md the board is the phone layout: column pills, and the real lists
  { await p.reload({ waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(700);
    await p.setViewportSize({ width: 390, height: 844 }); await pause(900);
    // T109: each pill is an icon and a count, named "Queued, 7"
    // T541: Project view's four columns on the phone's strip
    const names = await p.getByRole('navigation', { name: 'Columns' }).getByRole('button').evaluateAll(bs => bs.map(b => (b.getAttribute('aria-label') ?? b.textContent).replace(/\s+/g, ' ').trim()));
    check('a phone-width window shows the phone layout: Queued, In progress, In review and Done pills with counts', await p.getByRole('navigation', { name: 'Columns' }).isVisible() && /^Queued, \d+/.test(names[0] ?? '') && /^In progress, /.test(names[1] ?? '') && /^In review, \d+/.test(names[2] ?? '') && /^Done, \d+/.test(names[3] ?? ''), names);
    await p.setViewportSize({ width: 1440, height: 900 }); await pause(900);
    check('…and a wide one the desktop columns again', (await p.getByRole('navigation', { name: 'Columns' }).count()) === 0, null); }

  // the project switcher (LY4) on the served page: a pick loads the other project's state and socket in place, and an
  // action lands on the project shown; one registered project leaves the name plain text
  { await p.goto(base, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
    await p.evaluate(() => { window.__stay = true; });
    const button = p.locator('header .switcher-button').first();
    await button.click(); await pause(900);
    await p.getByRole('listbox', { name: 'Project' }).getByRole('option', { name: /sample-site/ }).click(); await pause(1500);
    check('a pick shows sample-site\'s board in place (?project=sample-site, no reload)', new URL(p.url()).searchParams.get('project') === 'sample-site'
      && (await button.innerText()).trim() === 'sample-site' && (await p.getByText('Customer quotes on the home page').count()) > 0 && await p.evaluate(() => window.__stay === true));
    await queueTask('Queued on the site');
    const site = await (await api('/api/state?project=sample-site')).json();
    check('…and an action there lands on sample-site, not the project left', site.next.some(t => t.text === 'Queued on the site') && !(await state()).next.some(t => t.text === 'Queued on the site'), ids(site.next));
    await api('/__fixture/solo', { method: 'POST' });
    await p.goto(base, { waitUntil: 'networkidle' }); await show(p, 'Kanban'); await pause(800);
    check('one registered project: the name is plain text, no button', (await p.locator('header .switcher-button').count()) === 0 && (await p.locator('header').first().innerText()).includes('sample-app')); }

  if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
} catch (e) { results.push('FAIL stopped: ' + String(e.message ?? e).split('\n')[0]); // the checks so far still print
} finally { await b.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
