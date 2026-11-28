#!/usr/bin/env node
// Every board interaction in a real browser, against the fixture server (fixture-server.mjs), checked through
// /api/state: To do and Queued (a note dragged into Queued, back by touch, Queued by keyboard); park, edit, Start, Drop
// and Queue from a note's dialog, the 2,000-character cap; a to-do's images (T23: paste, the picker, the limits, ×, the
// card's "2 images", the bell's paths); the designer's stack (D240, compact cards D241): decides answered
// in their dialogs, look and run items; Releases' filter; the retry after a 503; drafts surviving a reload; the reload rules
// on a new harness version (UP1); the phone layout below md; the project switcher on the real data layer (LY4: a pick
// loads the other project's state and socket in place), and one registered project's name as plain text.
// Prints PASS or FAIL per check and exits 1 on any FAIL. Run it on the PC (see README).
//   node e2e/interact.mjs http://localhost:4791/
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { openAdd, closeAdd, isOpen, sendOf, TRIGGER } from './add-menu.mjs';
import { openRail } from './rail.mjs';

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
openRail(b); // T268: Ideas' column open on desktop, as these checks read it
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 1800 } });
  const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.goto(base, { waitUntil: 'networkidle' }); await pause(800);
  const card = id => p.locator('[role="listitem"]', { hasText: id }).first();
  const centre = async loc => { const bb = await loc.boundingBox(); return { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 }; };

  const draftOf = () => p.evaluate(() => Object.entries(localStorage).filter(([k]) => /D13|L7|R4/.test(k)).map(([, v]) => v));

  // To do is a column of notes (D240); the designer's work is the stack above
  const openNote = async id => { await card(id).locator('[data-card-title]').click(); await pause(900); };
  // New idea, in the add menu (T259; was T23's + and its Add idea dialog): the idea, then Add
  const idea = () => p.locator('[data-fab-level="idea"]');
  const park = async text => { await openAdd(p, 'idea'); await idea().getByLabel('Idea', { exact: true }).fill(text); await sendOf(p, 'idea').click(); await pause(1100); };
  const drag = async (from, to) => { await p.mouse.move(from.x, from.y); await p.mouse.down(); for (let i = 1; i <= 25; i++) { await p.mouse.move(from.x + (to.x - from.x) * i / 25, from.y + (to.y - from.y) * i / 25); await pause(16); } await pause(200); await p.mouse.up(); await pause(1100); };

  // drag a note (T5) from To do into Queued, before T7 (the first ready card: T6 and T9 wait under the separator, T51)
  { const a = await centre(card('T5')), t = await card('T7').boundingBox();
    await drag(a, { x: t.x + t.width / 2, y: t.y + 6 });
    check('a note dragged into Queued queues it before T7', JSON.stringify(ids((await state()).next)) === '["T6","T5","T7","T8","T9"]', ids((await state()).next));
    check('…and no dialog opens after the drag', (await p.getByRole('dialog').count()) === 0, null); }

  // keyboard in Queued: T7 up past T5
  { await card('T7').focus(); await p.keyboard.press('Space'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('Space'); await pause(900);
    check('keyboard moves T7 before T5 in Queued', JSON.stringify(ids((await state()).next)) === '["T6","T7","T5","T8","T9"]', ids((await state()).next)); }

  // T51: a waiting card (T9) dragged above the separator snaps back: no hold cleared, no move out of the waiting group
  { const a = await centre(card('T9')), t = await card('T7').boundingBox(), before = JSON.stringify((await state()).next);
    await drag(a, { x: t.x + t.width / 2, y: t.y + 6 });
    const n = (await state()).next;
    check('a waiting card dragged above the separator changes nothing (hold kept)', JSON.stringify(n) === before && !!n.find(x => x.id === 'T9').hold, ids(n));
    const y = async id => (await card(id).boundingBox()).y;
    check('…and it sits below T5 and T7 still', (await y('T9')) > (await y('T5')) && (await y('T9')) > (await y('T7')), null); }
  // T51: a waiting card dragged under its sibling reorders among the waiting
  { const a = await centre(card('T6')), t = await card('T9').boundingBox();
    await drag(a, { x: t.x + t.width / 2, y: t.y + t.height - 6 });
    check('waiting cards reorder among themselves', JSON.stringify(ids((await state()).next.filter(x => x.hold))) === '["T9","T6"]', ids((await state()).next)); }

  // T51: Nudge clears the hold and lands the card at the top of the ready group
  { await card('T9').locator('[data-card-title]').click(); await pause(900);
    await p.getByRole('dialog').getByRole('button', { name: 'Nudge' }).click(); await pause(1100);
    const n = (await state()).next, y = async id => (await card(id).boundingBox()).y;
    check('a nudged waiting card loses its hold and moves to the top of Queued', n[0].id === 'T9' && !n[0].hold && (await y('T9')) < (await y('T7')), ids(n)); }

  // touch: hold T5 in Queued, drag it back into To do
  { const cdp = await p.context().newCDPSession(p);
    const a = await centre(card('T5')), t = await centre(p.getByRole('list', { name: 'Ideas' }));
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', a.x, a.y); await pause(320);
    for (let i = 1; i <= 20; i++) { await touch('touchMove', a.x + (t.x - a.x) * i / 20, a.y + (t.y - a.y) * i / 20); await pause(20); }
    await pause(150); await touch('touchEnd', t.x, t.y); await pause(1100);
    const s = await state();
    check('touch drag unqueues T5 back to Ideas', ids(s.todo).includes('T5') && !ids(s.next).includes('T5'), { todo: ids(s.todo), next: ids(s.next) }); }

  // park with the +; a note's dialog: edit, Start, Drop, Queue
  { await park('A line parked by the test');
    const parked = (await state()).todo.find(t => t.text === 'A line parked by the test');
    check('New idea (the add menu) saves on Add a numbered idea, at the top of Ideas', !!parked?.id && (await p.getByRole('list', { name: 'Ideas' }).locator('[data-card-title]').first().innerText()) === 'A line parked by the test', parked);
    await openNote(parked.id);
    check('a tap opens the note into its dialog', await p.getByRole('dialog').isVisible(), null);
    await p.getByRole('dialog').getByLabel('Idea', { exact: true }).fill('An edited line');
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await pause(1000);
    check('editing the note saves it on close (the edit action)', (await state()).todo.find(t => t.id === parked.id)?.text === 'An edited line', (await state()).todo);
    await openNote(parked.id);
    await p.getByRole('dialog').getByRole('button', { name: 'Start' }).click(); await pause(900);
    check('Start hands the idea to the PM: it leaves Ideas', !ids((await state()).todo).includes(parked.id), ids((await state()).todo));
    await park('A second parked line');
    const second = (await state()).todo.find(t => t.text === 'A second parked line');
    await openNote(second.id);
    await p.getByRole('dialog').getByRole('button', { name: 'Drop' }).click(); await pause(900);
    check('Drop removes it', !ids((await state()).todo).includes(second.id), ids((await state()).todo));
    await openAdd(p, 'idea');
    await idea().getByLabel('Idea', { exact: true }).fill('x'.repeat(2001)); await p.keyboard.press('Control+Enter'); await pause(700);
    check('an idea over 2,000 characters says so, Add is off, and nothing is added', (await idea().innerText()).includes('2,001 characters; the most is 2,000') && await idea().getByRole('button', { name: 'Add', exact: true }).isDisabled() && !(await state()).todo.some(t => t.text.length > 2000), null);
    await idea().getByLabel('Idea', { exact: true }).fill(''); await closeAdd(p); await pause(400);
    check('Escape steps back to the list, then closes the menu, back to its button', !(await isOpen(p)) && await p.locator(TRIGGER).isVisible(), null);
    const top = (await state()).todo.at(-1).id;
    await openNote(top);
    await p.getByRole('dialog').getByRole('button', { name: 'Queue', exact: true }).click(); await pause(1100);
    check("the dialog's Queue queues the note", ids((await state()).next).at(-1) === top, ids((await state()).next)); }

  // a to-do's images (T23, D257): paste and Add image attach (up to 4); a fifth, a 6 MB file and a GIF are refused in
  // plain words; × removes; Add saves the text and the paths; the card says "2 images"; editing opens the same dialog
  // with them, each opening in a new tab; queueing rings with their paths; adding rings nothing. The server refuses too.
  { // a real PNG, drawn in the page
    const png = Buffer.from(await p.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 320, height: 200 }); const g = c.getContext('2d'); g.fillStyle = '#3a7'; g.fillRect(0, 0, 320, 200); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('shot', 100, 115); const b = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }));
    const pasteInto = async (bytes, type, name) => p.evaluate(({ bytes, type, name }) => {
      const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], name, { type }));
      document.querySelector('#add-todo-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, { bytes: [...bytes], type, name });
    const thumbs = () => idea().getByRole('list', { name: 'Images' }).locator('img');
    const alertText = async () => (await idea().getByRole('alert').count()) ? (await idea().getByRole('alert').innerText()) : '';
    const bellsBefore = (await (await api('/__fixture/bells')).json()).length;
    await openAdd(p, 'idea');
    await idea().getByLabel('Idea', { exact: true }).fill('The header wraps on narrow screens');
    await pasteInto(png, 'image/png', 'a.png'); await pause(800);
    check('a paste attaches the image as a thumbnail', (await thumbs().count()) === 1 && (await thumbs().first().evaluate(i => i.naturalWidth)) > 0, await thumbs().count());
    await idea().locator('input[type="file"]').setInputFiles([{ name: 'b.png', mimeType: 'image/png', buffer: png }, { name: 'c.png', mimeType: 'image/png', buffer: png }]); await pause(1000);
    check('Add image (the picker) attaches, several at once', (await thumbs().count()) === 3, await thumbs().count());
    await idea().locator('input[type="file"]').setInputFiles([{ name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]) }]); await pause(800);
    check('a 6 MB image is refused, saying so', (await alertText()) === 'That image is 6 MB; the most is 5 MB' && (await thumbs().count()) === 3, await alertText());
    await pasteInto(Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), 'image/gif', 'x.gif'); await pause(600);
    check('a GIF is refused, saying so', (await alertText()) === "That's a GIF: images can be PNG, JPEG, WebP or SVG" && (await thumbs().count()) === 3, await alertText());
    await pasteInto(png, 'image/png', 'd.png'); await pause(800);
    check('a fourth attaches; then Add image is off', (await thumbs().count()) === 4 && await idea().getByRole('button', { name: 'Add image' }).isDisabled(), await thumbs().count());
    await pasteInto(png, 'image/png', 'e.png'); await pause(600);
    check('a fifth is refused, saying so', (await alertText()) === 'An idea holds 4 images at most' && (await thumbs().count()) === 4, await alertText());
    await idea().getByRole('button', { name: 'Remove image 4' }).click(); await pause(300);
    await idea().getByRole('button', { name: 'Remove image 3' }).click(); await pause(300);
    check('× removes an image', (await thumbs().count()) === 2, await thumbs().count());
    await idea().getByRole('button', { name: 'Add', exact: true }).click(); await pause(1200);
    const added = (await state()).todo.find(t => t.text === 'The header wraps on narrow screens');
    check('Add saves the text and the two images\' paths', added?.images?.length === 2 && added.images.every(i => /^attachments\/[a-z0-9-]+\.png$/.test(i)), added);
    const files = await Promise.all((added?.images ?? []).map(async i => (await api('/api/attachment?path=' + encodeURIComponent(i))).status));
    check('…and the files are kept, under attachments/', files.length === 2 && files.every(c => c === 200), files);
    check('adding rings nothing', (await (await api('/__fixture/bells')).json()).length === bellsBefore, null);
    const cardEl = card(added.id);
    check('the card says "2 images"', (await cardEl.innerText()).includes('2 images'), await cardEl.innerText());
    await openNote(added.id);
    check('editing opens the same dialog, with the text and the two thumbnails', (await p.getByRole('dialog').getByLabel('Idea', { exact: true }).inputValue()) === added.text && (await thumbs().count()) === 2, await thumbs().count());
    check('a thumbnail opens in a new tab', (await p.getByRole('dialog').locator('a[data-thumb]').first().getAttribute('target')) === '_blank', null);
    await pasteInto(png, 'image/png', 'f.png'); await pause(800);
    await p.getByRole('dialog').getByRole('button', { name: 'Close' }).click(); await pause(1000);
    check('an image added while editing is saved on close', (await state()).todo.find(t => t.id === added.id)?.images?.length === 3, (await state()).todo.find(t => t.id === added.id));
    await openNote(added.id);
    await p.getByRole('dialog').getByRole('button', { name: 'Remove image 3' }).click(); await pause(300);
    await p.getByRole('dialog').getByRole('button', { name: 'Queue', exact: true }).click(); await pause(1200);
    const rung = (await (await api('/__fixture/bells')).json()).find(b => b.id === added.id);
    check('queueing rings the doorbell with the images\' paths', rung?.kind === 'next' && rung.images?.length === 2 && rung.images.every(i => i.startsWith('/') && i.endsWith('.png')), rung);
    // the server's own limits, past the page
    const up = (body, type) => p.evaluate(async ({ body, type }) => { const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(body) }); return [r.status, (await r.json()).error]; }, { body: [...body], type });
    check('the server refuses a GIF sent as a PNG', JSON.stringify(await up(Buffer.from('GIF89a\x01\x00', 'latin1'), 'image/png')) === JSON.stringify([400, "That's a GIF: images can be PNG, JPEG, WebP or SVG"]), null);
    const big = await p.evaluate(async () => { const b = new Uint8Array(6 * 1024 * 1024); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]); const r = await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'image/png' }, body: b }); return [r.status, (await r.json()).error]; });
    check('the server refuses 6 MB', big[0] === 413 && big[1] === 'That image is 6 MB; the most is 5 MB', big);
    const five = await p.evaluate(async png => { const out = []; for (let i = 0; i < 5; i++) out.push((await (await fetch('/api/upload', { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(png) })).json()).image); return out; }, [...png]);
    const addFive = await (await api('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'todo', text: 'five', images: five }) })).json();
    check('the server refuses a fifth image on a to-do', addFive.ok === false && addFive.error === 'A to-do holds 4 images at most' && !addFive.state.todo.some(t => t.text === 'five'), addFive.error);
    const made = await (await api('/api/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'todo', text: 'made up', images: ['attachments/none.png'] }) })).json();
    check('…and an image it doesn\'t keep', made.ok === false, made.error); }

  // a 503 while the server updates: the page tries once more and the action lands
  { const top = (await state()).todo.at(-1).id;
    await api('/__fixture/fail-next', { method: 'POST' });
    await openNote(top);
    await p.getByRole('dialog').getByRole('button', { name: 'Drop' }).click(); await pause(1800);
    check('a 503 is retried once and the action lands', !ids((await state()).todo).includes(top), ids((await state()).todo)); }

  // a stack card is compact (D241): no answers on it; a tap opens it, and the recommended answer is filled in its dialog
  { check('a stack card carries no answer buttons', (await p.locator('[data-stack-card] button').count()) === 0, null);
    await p.locator('[data-stack-card="D13"] [data-card-title]').click(); await pause(900);
    const rec = p.getByRole('dialog').getByRole('button', { name: 'Comfortable', exact: true });
    check('the dialog fills the recommended answer', await rec.evaluate(b => getComputedStyle(b).backgroundColor !== getComputedStyle(b.parentElement).backgroundColor), null);
    await p.getByRole('dialog').locator('textarea').fill('after the switcher'); await pause(200);
    await rec.click(); await pause(1200);
    check('a decide is answered from its dialog, its notes going with the option (D268)', (await state()).answers.D13 === 'Comfortable: after the switcher', (await state()).answers);
    check('…and the draft is cleared', (await draftOf()).length === 0, await draftOf()); }

  // a decide answered from its dialog; the card collapses out
  { await p.getByText('Primary button colour').first().click(); await pause(900);
    check('decide dialog opens', await p.getByRole('dialog').isVisible(), null);
    await p.getByRole('dialog').getByRole('button', { name: 'Teal', exact: true }).click(); await pause(1200);
    check('decide answered', (await state()).answers.D12 === 'Teal', (await state()).answers);
    check('…and its card is gone', (await p.getByText('Primary button colour').count()) === 0, null); }

  // the look's dialog: both images, loaded through /api/file
  { await p.getByText('Onboarding, second pass').first().click(); await pause(1200);
    const w = await p.getByRole('dialog').locator('img').evaluateAll(els => els.map(e => e.naturalWidth));
    check('look dialog shows both images', w.length === 2 && w.every(x => x > 0), w);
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
    await p.reload({ waitUntil: 'networkidle' }); await pause(800);
    await p.getByText('Onboarding, second pass').first().click(); await pause(900);
    check('a comment draft survives a reload', (await p.getByRole('dialog').locator('textarea').inputValue()) === 'Keep this while the page reloads', null);
    // …and a look's Good takes that draft with it (D268)
    await p.getByRole('dialog').getByRole('button', { name: 'Good', exact: true }).click(); await pause(1200);
    check('a look\'s Good with notes sends "Good: <notes>"', (await state()).answers.L7 === 'Good: Keep this while the page reloads', (await state()).answers);
    check('…and its draft is cleared', (await draftOf()).length === 0, await draftOf()); }

  // UP1: a new version while the designer is typing shows a note; once quiet, the page reloads
  { await p.evaluate(() => { window.__before = true; });
    await openAdd(p, 'idea');
    await idea().getByLabel('Idea', { exact: true }).fill('half-written');
    await api('/__fixture/version', { method: 'POST', body: JSON.stringify({ version: 'b2c3d4e5f6' }) }); await pause(2600);
    // the note is a card in the bell's popover (T75): the bell lists it as waiting
    const waiting = (await p.locator('[data-notify]').first().getAttribute('data-notices')) ?? '';
    check('a new version mid-typing puts its card in the bell and waits', waiting.split(' ').includes('updated') && (await p.evaluate(() => window.__before === true)), waiting);
    await idea().getByLabel('Idea', { exact: true }).fill(''); await closeAdd(p); await pause(3500);
    check('…quiet, but in view and untouched (being read): no reload (T292)', await p.evaluate(() => window.__before === true), null);
    await awayAndBack(p); await pause(3500);
    check('…and reloads once the page has been away and back', await p.evaluate(() => window.__before !== true), null); }

  // Releases: upcoming by default, earlier releases behind the filter
  { await p.getByRole('tab', { name: 'Releases' }).click(); await pause(700);
    check('Releases shows upcoming first', await p.getByText('Not released yet', { exact: true }).isVisible(), null);
    await p.getByText(/Earlier releases/).click(); await pause(700);
    check('…and earlier releases on the filter', await p.getByText('v0.3.1').first().isVisible(), null); }

  // below md the board is the phone layout: column pills, and the real lists
  // (T109: from the work board, a fresh load: the Releases page has no pills on a phone)
  { await p.reload({ waitUntil: 'networkidle' }); await pause(700);
    await p.setViewportSize({ width: 390, height: 844 }); await pause(900);
    // T109: each pill is an icon and a count, named "Queued, 7"
    const names = await p.getByRole('navigation', { name: 'Columns' }).getByRole('button').evaluateAll(bs => bs.map(b => b.getAttribute('data-pill') + ':' + b.textContent.replace(/\s+/g, ' ').trim()));
    check('a phone-width window shows the phone layout: Ideas, Queued and In progress pills with counts', await p.getByRole('navigation', { name: 'Columns' }).isVisible() && /^Ideas:Ideas, \d+$/.test(names[0] ?? '') && /^Queued:Queued, \d+$/.test(names[1] ?? '') && /^In progress:In progress, /.test(names[2] ?? ''), names);
    await p.setViewportSize({ width: 1440, height: 900 }); await pause(900);
    check('…and a wide one the desktop columns again', (await p.getByRole('navigation', { name: 'Columns' }).count()) === 0, null); }

  // the project switcher (LY4) on the served page: a pick loads the other project's state and socket in place, and an
  // action lands on the project shown; one registered project leaves the name plain text
  { await p.goto(base, { waitUntil: 'networkidle' }); await pause(800);
    await p.evaluate(() => { window.__stay = true; });
    const button = p.locator('header .switcher-button').first();
    await button.click(); await pause(900);
    await p.getByRole('listbox', { name: 'Project' }).getByRole('option', { name: /sample-site/ }).click(); await pause(1500);
    check('a pick shows sample-site\'s board in place (?project=sample-site, no reload)', new URL(p.url()).searchParams.get('project') === 'sample-site'
      && (await button.innerText()).trim() === 'sample-site' && (await p.getByText('Customer quotes on the home page').count()) > 0 && await p.evaluate(() => window.__stay === true));
    await park('Parked on the site');
    const site = await (await api('/api/state?project=sample-site')).json();
    check('…and an action there lands on sample-site, not the project left', site.todo.some(t => t.text === 'Parked on the site') && !(await state()).todo.some(t => t.text === 'Parked on the site'), ids(site.todo));
    await api('/__fixture/solo', { method: 'POST' });
    await p.goto(base, { waitUntil: 'networkidle' }); await pause(800);
    check('one registered project: the name is plain text, no button', (await p.locator('header .switcher-button').count()) === 0 && (await p.locator('header').first().innerText()).includes('sample-app')); }

  if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
} finally { await b.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
