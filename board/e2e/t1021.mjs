// T1021: on a phone, every message box's send button is drawn at 44 by 44, every other control in the chat or beside the
// box has a hit area of at least 44 by 44, and no two overlap. With a mouse the send button is the size it was: 20 px, 32 in an idea's chat.
// Run from board/ on the PC (t1021-pc.sh builds main's board and this one, and runs this on both):
//   node e2e/t1021.mjs <dist> <before|after> [--list] [--shots] [--only <scene or picture,…>]
// It fails (exit 1) on a build where one of those isn't so, or where a control a scene should show (EXPECT) isn't there. `--list` prints every control measured, for the report.
// `--shots` takes the pictures instead of checking, <frame>-{before,after}.png in HEAVY_OUT. At 390 by 844 with a touch
// pointer, light beside dark: add-390 (the + window on Task), idea-390 (an idea's chat with words typed), side-390 (a
// side thread), card-390 (a card's chat), rule-390 (sending from a rule), refine-390 (a prototype's Refine box), deck-390 (an
// answer's card in For you), concept-390 (a short saved concept, open), chips-390 (a member's sheet, its two
// cards' ideas). add-1440: the + window with a mouse. After
// alone: add-375 (375 by 667 less a 260 px keyboard) and states (greyed, ready, over the limit, loading).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { parseDoc } from '../../core/knowledge-docs.mjs';
import { show } from './flow-lib.mjs';

const [dist, side] = process.argv.slice(2), flag = f => process.argv.includes(f);
if (!dist || !['before', 'after'].includes(side)) { console.error('usage: t1021.mjs <dist> <before|after> [--list] [--shots] [--only <scene or picture,…>]'); process.exit(2); }
const only = flag('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const out = flag('--shots') ? process.env.HEAVY_OUT ?? fs.mkdtempSync('/tmp/t1021-shots-') : null;
const MIN = 44, NEAR = 0.5; // a hair for the browser's rounding
const read = f => JSON.parse(fs.readFileSync(`e2e/fixture/${f}.json`, 'utf8')), pause = ms => new Promise(r => setTimeout(r, ms));
const WORDS = 'Split the settings page into tabs: account, billing, team', PICTURE = 'e2e/fixture/screenshot.jpg';

/* ---- the boards: the sample project's (with card chats), one with only a question answered, the ideas', Knowledge's ---- */
const ago = (s, min) => new Date(Date.parse(s.recordedAt) - min * 60000).toISOString();
const stock = { ...read('state'), cardChats: read('card-chats').briefs };
const OPTIONS = 'Two ways.\n\nOptions:\na. Keep one page and add a search\nb. Split it into tabs\nc. Task: Split the settings page into tabs';
const asked = { ...read('state'), queue: { decide: [], look: [], run: [] }, watch: { ...read('state').watch, runs: [] }, questions: [{ id: 'Q9500', at: ago(stock, 20), text: 'How should the settings page grow?', answer: { at: ago(stock, 19), text: OPTIONS } }] };
// a question a task was made from, its thread long enough to scroll
const made = { ...asked, questions: [{ ...asked.questions[0], id: 'Q9600', task: 'T4', thread: Array.from({ length: 8 }, (_, i) => ({ id: `Q96${i + 1}0`, at: ago(stock, 18 - i), text: `And part ${i + 1}?`, answer: { at: ago(stock, 17.5 - i), text: 'It moves to its own tab. '.repeat(12) } })) }] };
const ideas = read('ideas-chat');
ideas.project.name = ideas.projects[0].name = 'sample-app';
const talk = id => ideas.questions.find(q => q.id === id);
ideas.questions.push({ id: 'Q941', at: ago(ideas, 60), brainstorm: true, text: 'Should each wire hum at its own pitch?', answer: { at: ago(ideas, 58), text: OPTIONS.replace(/settings page/g, 'hum') } });
ideas.ideas.unshift({ id: 'Q941', from: 'brainstorm', state: 'active', title: 'Should each wire hum at its own pitch?', at: ago(ideas, 58), badge: 'Talking', cards: [], messages: 2, track: {}, events: [] });
const line = talk('Q925').answer.text.split('\n').find(l => l.trim()).replace(/[*_`#]/g, '').trim();
talk('Q925').sides = [{ id: 'Q1301', at: ago(ideas, 20), on: 'Q925', by: 'answer', line, turns: [
  { id: 'Q1302', at: ago(ideas, 20), text: 'Does that hold for bridges too?', answer: { at: ago(ideas, 19), text: 'Mostly. A bridge crosses other wires, so it fades one step later than the wire under it, or the crossing reads as a gap.' } }] }];
// an idea with a prototype to look at: its verdict's buttons are in the chat
ideas.ideas.find(i => i.id === 'Q924').prototype = { study: 'hum', title: 'Wires that hum', url: 'https://example.com/hum/', look: 'L-hum' };
ideas.queue.look.unshift({ id: 'L-hum', title: 'Wires that hum', what: 'The same map, **two ways**.', link: 'https://example.com/hum/', study: true, asked: ago(ideas, 30) });
// a board of its own for the rarer states, so the pictures' board stays as it was: a verdict that asks why; an idea folded
// under its summary, with a look that needs the designer; a saved concept; a side thread brought back
const more = structuredClone(ideas), moreTalk = id => more.questions.find(q => q.id === id);
const idea = id => more.ideas.find(i => i.id === id);
idea('Q927').prototype = { study: 'hush', title: 'Wires that hush', url: 'https://example.com/hush/', verdict: { how: 'drop', at: ago(ideas, 5), asks: 'why' } };
Object.assign(idea('Q928'), { you: true, unread: false, needs: { kind: 'look', id: 'L-fold', title: 'The map with fewer wires' }, summary: { at: ago(ideas, 1), upTo: ideas.recordedAt, text: 'The map can lose half its wires.', decisions: [{ what: 'Keep the trunk lines' }], topics: [] } });
more.queue.look.push({ id: 'L-fold', title: 'The map with fewer wires', what: 'The map, thinned.', link: 'https://example.com/fewer/', asked: ago(ideas, 4) });
moreTalk('Q922').concepts[0].save.saved = ago(ideas, 2);
// the settings member's two cards, each from an idea of its own: two chips in its sheet's head, beside the category
const chips = { ...stock, ideas: [['Q801', 'Settings people can find again'], ['Q802', 'Search that knows every label']].map(([id, title]) => ({ id, from: 'brainstorm', state: 'active', title, at: ago(stock, 90), badge: 'Building', cards: [], messages: 0, track: {}, events: [] })), cardIdea: { B3: 'Q801', B4: 'Q802' } };
moreTalk('Q941').sides = [{ id: 'Q1401', at: ago(ideas, 50), on: 'Q941', by: 'answer', line: 'Two ways.', back: { at: ago(ideas, 40), text: 'Tabs read faster on a phone.' }, turns: [{ id: 'Q1402', at: ago(ideas, 50), text: 'Which is quicker?', answer: { at: ago(ideas, 49), text: 'Tabs.' } }] }];
const DOC = 'light-and-mirrors', RULE = 'fixed-mirrors', shelf = read('ideas');
const documents = fs.readdirSync('e2e/fixture/knowledge').sort().map(f => parseDoc(fs.readFileSync(`e2e/fixture/knowledge/${f}`, 'utf8'), f.slice(0, -3)));

const tmp = fs.mkdtempSync('/tmp/t1021-'), servers = [];
async function serve(name, state) {
  const file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_DIST: dist, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return { url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0], now: state.recordedAt };
}
const [STOCK, ASKED, MADE, IDEAS, MORE, SHELF, CHIPS] = await Promise.all([serve('stock', stock), serve('asked', asked), serve('made', made), serve('ideas', ideas), serve('more', more), serve('shelf', shelf), serve('chips', chips)]);

/* ---- each box, and how a hand gets to it ---- */
const addOn = tab => async s => {
  await s.press(s.p.locator('[data-fab-trigger]')); await pause(500);
  await s.press(s.p.locator('[data-add-tabs]').getByRole('radio', { name: tab, exact: true }));
};
const picture = async (s, root, n = 1) => { for (let i = 0; i < n; i++) { await s.p.locator(`${root} input[type=file]`).setInputFiles(PICTURE); await s.p.locator(`${root} button[aria-label^="Remove"]`).nth(i).waitFor(); } await pause(400); };
const openCard = async (s, id) => {
  const { p } = s, c = p.locator(`[data-id="${id}"][data-open-on-tap], [data-id="${id}"][role="button"]`).first();
  await show(p, 'Kanban'); await pause(500);
  if (s.touch) for (const pill of ['Queued', 'In progress']) { const b = await c.boundingBox(); if (b && b.x >= 0 && b.x < s.width) break; await s.press(p.getByRole('button', { name: new RegExp('^' + pill) }).first()); await pause(500); }
  await c.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(200);
  const at = { position: { x: 24, y: 16 } }; await (s.touch ? c.tap(at) : c.click(at)); await pause(1000);
};
const cardChat = id => async s => { await openCard(s, id); const b = s.p.locator('[data-card-chat-open]'); if (await b.count()) await s.press(b); await s.p.locator('[data-card-chat-foot]').waitFor(); await pause(700); };
// a card made from a conversation: four turns of it, folded after two
const folded = async s => {
  const at = ago(stock, 300), talk = ['The settings page is hard to search.', 'Group it, then add a search.', 'By area?', 'Yes, by area.'].map((text, i) => ({ at, kind: 'talk', who: i % 2 ? 'pm' : 'you', id: 'Q12', text }));
  await s.p.route('**/api/card-chat?*', async r => { const res = await r.fetch(), was = await res.json(); await r.fulfill({ response: res, json: { ...was, history: [...was.history, ...talk] } }); });
  await cardChat('B3')(s); await s.p.locator('[data-talk-fold]').waitFor();
};
// a saved concept, short enough not to scroll its dialog
const concept = async s => {
  await s.p.route('**/api/knowledge?*', r => r.fulfill({ contentType: 'text/markdown; charset=utf-8', body: '# Wire hum\n\nA wire hums while it carries light.\n' }));
  await s.press(s.p.locator('.chat-open[aria-label^="Open: Concept saved"]')); await pause(700);
  await s.p.locator('[data-concept-dialog="ready"]').waitFor();
};
const deck = async s => { await s.press(s.p.locator('.fy-bar')); await s.p.locator('.fy-deck-card[data-depth="0"] [data-question-foot]').waitFor(); await pause(700); };
const question = async s => { await deck(s); const c = s.p.locator('.fy-deck-card[data-depth="0"]'), at = { position: { x: 40, y: 20 } }; await (s.touch ? c.tap(at) : c.click(at)); await s.p.locator('[role=dialog] [data-question-foot]').waitFor(); await pause(700); };
// up from the newest, as a hand does it
const scrolledUp = s => s.p.evaluate(() => { let e = document.querySelector('[role=dialog] [data-message]'); while (e && !(/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight)) e = e.parentElement; e.dispatchEvent(new Event('wheel')); e.scrollTop = e.scrollHeight / 3; }).then(() => pause(700));
const refine = async s => { await s.press(s.p.locator('[data-verdict="refine"]')); await s.p.locator('[data-refine] textarea').fill(WORDS); };
const sideThread = async s => { await s.press(s.p.locator('[data-side-open="Q1301"]')); await s.p.locator('#side-reply').waitFor(); await pause(600); };
const pickRule = async s => {
  await s.press(s.p.locator(`[data-doc-row="${DOC}"] [data-opens]`)); await s.p.locator('[data-doc-reader]').waitFor();
  const spot = () => s.p.evaluate(rule => { const li = document.querySelector(`[data-doc-rule="${rule}"]`), r = document.createRange(); li.scrollIntoView({ block: 'center' });
    const n = document.createTreeWalker(li, NodeFilter.SHOW_TEXT).nextNode(), at = i => { r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); }, a = at(0), z = at(Math.min(n.data.length, 34) - 1);
    return { x: a.left + 1, y: a.top + a.height / 2, x2: z.right - 1, y2: z.top + z.height / 2 }; }, RULE);
  await spot(); await pause(300); const a = await spot();
  if (s.touch) await s.p.touchscreen.tap(a.x + 30, a.y); else { await s.p.mouse.move(a.x, a.y); await s.p.mouse.down(); await s.p.mouse.move(a.x2, a.y2, { steps: 6 }); await s.p.mouse.up(); }
  await pause(500);
};
const rule = async s => { await pickRule(s); await s.press(s.touch ? s.p.locator('.rm-doc-foot button', { hasText: /^Task$/ }) : s.p.locator('[role=menuitem]', { hasText: /^Task$/ })); await s.p.locator('[data-rule-box] textarea').waitFor(); };
const chat = (id, then, board = IDEAS) => [board, `&tab=idea&idea=${id}`, async s => { await s.p.locator('.chat-pane').waitFor(); await then?.(s); }];
const CHAT = '.chat-pane, .chat-foot';
// scene: [board, address, steps, where its controls are, its box (none: a scene with no box of its own), the send button's size with a mouse]
const SCENES = {
  'add-feature': [STOCK, '&tab=project', async s => { await addOn('Feature')(s); await picture(s, '[data-add-form="feature"]'); }, '[data-fab-menu]', '#add-feature-text', 20],
  'add-task': [STOCK, '&tab=project', async s => { await addOn('Task')(s); await picture(s, '[data-add-form="task"]', 3); }, '[data-fab-menu]', '#add-task-text', 20],
  'add-ask': [STOCK, '&tab=project', addOn('Ask'), '[data-fab-menu]', '#add-question-text', 20],
  'add-model': [STOCK, '&tab=project', async s => { await addOn('Task')(s); await s.press(s.p.locator('[data-task-pick-trigger]')); await s.p.locator('[data-task-pick-popover]').waitFor(); }, '[data-task-pick-popover]'],
  'idea-new': [...chat('Q941', s => s.press(s.p.locator('[data-new-chat]'))), CHAT, '#idea-chat-new', 32],
  idea: [...chat('Q941', s => picture(s, '[data-chat-composer]', 3)), CHAT, '[data-chat-composer] textarea', 32],
  'idea-chips': [...chat('Q941', s => picture(s, '[data-chat-composer]')), CHAT],
  'idea-model': [...chat('Q941', async s => { await s.press(s.p.locator('[data-model-picker]')); await s.p.locator('[data-model-menu]').waitFor(); }), '[data-model-menu]'],
  'idea-more': [...chat('Q941', async s => { await s.press(s.p.locator('[data-chat-more]')); await s.p.locator('.chat-jobs').waitFor(); }), '.chat-jobs'],
  'idea-parked': [...chat('Q910'), CHAT, '[data-chat-composer] textarea', 32],
  'idea-note': [...chat('T640'), CHAT],
  study: [...chat('study:wire-colours'), CHAT],
  'idea-look': [...chat('Q924'), CHAT],
  'idea-refine': [...chat('Q924', async s => { await refine(s); await picture(s, '[data-refine]'); }), '[data-prototype-card]'],
  'idea-why': [...chat('Q927', s => s.p.locator('[data-verdict-why] input').fill('Too quiet'), MORE), CHAT],
  'study-drop': [...chat('study:wire-colours', async s => { await s.press(s.p.locator('[data-study-drop]')); await s.p.locator('[data-study-drop-why] input').fill('Too many colours'); }), CHAT],
  'idea-raise': [...chat('Q924', async s => { await s.press(s.p.locator('[data-chat-more]')); await s.press(s.p.locator('[data-job="raise"]')); await s.p.locator('[data-chat-raise]').waitFor(); }), '.chat-jobs'],
  'idea-concept': [...chat('Q923', s => s.press(s.p.locator('[data-concept-edit-toggle]'))), CHAT],
  'idea-saved': [...chat('Q922', null, MORE), CHAT],
  'idea-fold': [...chat('Q928', null, MORE), CHAT],
  'idea-brought': [...chat('Q941', null, MORE), CHAT],
  // scrolled up: the ways to a side thread, and the thread's arrows
  'idea-long': [...chat('Q925', async s => { await s.p.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, document.documentElement.scrollHeight / 2); }); await pause(700); }), CHAT + ', .chat-jumps'],
  'concept-open': [...chat('Q921', concept), '[data-concept-dialog]'],
  side: [...chat('Q925', sideThread), '[data-side-panel]', '#side-reply', 20],
  question: [ASKED, '&tab=project', async s => { await question(s); await picture(s, '[data-question-foot]'); }, '[role=dialog]', '[data-question-foot] textarea', 20],
  'question-chips': [ASKED, '&tab=project', async s => { await question(s); await picture(s, '[data-question-foot]'); }, '[data-question-foot]'],
  'question-made': [MADE, '&tab=project', async s => { await question(s); await scrolledUp(s); }, '[role=dialog]'],
  deck: [ASKED, '&tab=project', deck, '.fy-deck-card[data-depth="0"]'],
  'deck-made': [MADE, '&tab=project', deck, '.fy-deck-card[data-depth="0"]'],
  'card-closed': [STOCK, '&tab=project', s => openCard(s, 'B3'), '[role=dialog]'],
  card: [STOCK, '&tab=project', cardChat('B3'), '[role=dialog]', '[data-card-chat-foot] textarea', 20],
  'card-ideas': [CHIPS, '&tab=project', s => openCard(s, 'B3'), '[role=dialog]'],
  'card-fold': [STOCK, '&tab=project', folded, '[role=dialog]'],
  'card-note': [STOCK, '&tab=project', cardChat('B6'), '[role=dialog]', '[data-card-chat-foot] textarea', 20],
  'card-stop': [STOCK, '&tab=project', async s => { await cardChat('B3')(s); await s.press(s.p.locator('[data-card-stop]')); }, '[data-card-chat-foot]', '[data-card-chat-input]', 20],
  'rule-picked': [SHELF, '&tab=knowledge', pickRule, '.rm-doc-foot'],
  rule: [SHELF, '&tab=knowledge', rule, '[data-rule-box]', '[data-rule-box] textarea', 20],
};

// what each scene must show, by the start of its name: one that isn't drawn, or a scene that opened on something else, fails
const HEAD = ['New chat', 'This idea'], FOOT = ['Add image', 'Model: '], LETTERS = ['Reply with option a', 'Reply with option b', 'Make a task (option c)'], TABS = ['Feature', 'Task', 'Ask', 'Close Add'], MAKES = ['Save for later', 'Make a task', 'Make a study', 'Archive', 'Dismiss'];
const EXPECT = {
  'add-feature': [...TABS, 'View Image 1', 'Remove image 1', 'Add image', 'Model and effort'],
  'add-task': [...TABS, 'View Image 3', 'Remove image 3', 'Add image or video', 'Model and effort'],
  'add-ask': [...TABS, 'Add image'],
  'add-model': ['Project default', 'Default', 'Opus', 'Low', 'Max'],
  'idea-new': ['Add image'],
  idea: [...HEAD, 'More', ...LETTERS, 'View Image 3', 'Remove image 3', ...FOOT],
  'idea-brought': ['Open the side thread'],
  'idea-chips': [...HEAD, ...LETTERS, 'Remove image 1', ...FOOT],
  'idea-model': ['Opus', 'Sonnet', 'Fable'],
  'idea-more': ['Fable review', 'Summarize to doc'],
  'idea-parked': [...HEAD, 'Pick up', ...FOOT],
  'idea-note': [...HEAD, 'Pick up', 'Add image'],
  study: [...HEAD, 'More', 'Open the prototype', 'Drop'],
  'idea-look': [...HEAD, 'Open: ', 'Open the prototype', 'Proceed', 'Refine', 'Park', 'Drop', ...FOOT],
  'idea-refine': ['Open the prototype', 'View Image 1', 'Remove image 1', 'Add image', 'Send', 'Proceed', 'Refine', 'Park', 'Drop'],
  'idea-why': ['Open the prototype', 'INPUT', 'Save', 'Change'],
  'study-drop': ['Open the prototype', 'INPUT', 'Drop it', 'Drop'],
  'idea-raise': ['Raise to $', 'Not now'],
  'idea-concept': ['File name', 'Save as knowledge/', 'Done editing'],
  'idea-saved': ['knowledge/wire-hum.md'],
  'idea-fold': ['Show the whole chat', 'Open the look', ...FOOT],
  'idea-long': [...HEAD, 'Side thread: ', 'Open: ', ...FOOT],
  'concept-open': ['Open the file'],
  side: ['Close', 'Bring back', 'Remove'],
  question: ['Close', ...LETTERS, ...MAKES, 'Top of reply', 'View Image 1', 'Remove image 1', 'Add image'],
  'question-chips': [...LETTERS, ...MAKES, 'Remove image 1', 'Add image'],
  'question-made': ['Close', 'Newest', 'Save for later', 'Make a study', 'Archive', 'Dismiss', 'task T4'],
  deck: [...LETTERS, ...MAKES, 'Reply'],
  'deck-made': ['Save for later', 'Make a study', 'Archive', 'Dismiss', 'task T4'],
  'card-closed': ['Category: ', 'Close', 'Chat about B3'],
  card: ['Category: ', 'Close', 'Stop eng1'],
  'card-ideas': ['Q801: ', 'Q802: ', 'Category: ', 'Close', 'Chat about B3'],
  'card-fold': ['Category: ', 'Close', 'Show the whole conversation', 'Stop eng1'],
  'card-note': ['Close', 'Send note', 'Wake', 'Stop eng3'],
  'card-stop': ['Stop eng1', 'Cancel'],
  'rule-picked': ['Task', 'Ask', 'Idea', 'Close'],
  rule: ['Never mind'],
};

/* ---- the page's side of it: every control in `roots`, where a press on it lands ---- */
function measure(roots, field) {
  const PRESS = 'button, a[href], summary, select, input:not([type=file]):not([type=hidden]), [role=button], [role=tab], [role=radio], [role=menuitem], [role=menuitemradio]';
  const box = e => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  // its own box, joined by what its ::before and ::after add round it
  const hit = e => {
    const h = box(e), c = getComputedStyle(e), base = box(e), num = v => parseFloat(v) || 0;
    if (c.position === 'static' || c.overflowX !== 'visible') return h;
    for (const q of ['::before', '::after']) {
      const s = getComputedStyle(e, q);
      if (s.content === 'none' || s.content === 'normal' || s.position !== 'absolute' || s.pointerEvents === 'none') continue;
      const l = base.l + num(c.borderLeftWidth) + num(s.left), t = base.t + num(c.borderTopWidth) + num(s.top);
      h.l = Math.min(h.l, l); h.t = Math.min(h.t, t); h.r = Math.max(h.r, l + num(s.width)); h.b = Math.max(h.b, t + num(s.height));
    }
    return h;
  };
  const size = h => [h.r - h.l, h.b - h.t].map(n => Math.round(n * 10) / 10);
  const seen = e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('[inert]') && e.getBoundingClientRect().width > 2;
  // a word in a sentence (a link in a reply) takes the line's height, as anywhere on the web
  const inWords = e => e.matches('a') && !!e.closest('.type-prose, p, li p');
  const all = [...new Set(roots.split(', ').flatMap(r => [...document.querySelectorAll(r)]).flatMap(r => [...(r.matches(PRESS) ? [r] : []), ...r.querySelectorAll(PRESS + ', textarea')]))].filter(e => seen(e) && !inWords(e));
  const area = field && document.querySelector(field), text = area?.matches('textarea') ? area : area?.querySelector('textarea') ?? area?.closest('textarea');
  const send = text?.parentElement.querySelector(':scope > textarea + div button');
  const name = e => (e === send ? 'SEND ' : '') + (e.getAttribute('aria-label') || e.textContent.trim() || e.tagName).replace(/\s+/g, ' ').slice(0, 60);
  // what moves together: a pair in two of these (a message under the pinned box) is for the press to say, not the numbers
  const layer = e => { for (let a = e.parentElement; a; a = a.parentElement) { const c = getComputedStyle(a); if (/fixed|sticky/.test(c.position) || /auto|scroll/.test(c.overflowY)) return a; } return document.body; };
  const at = all.map(e => ({ e, h: hit(e), layer: layer(e) })), overlaps = [];
  at.forEach((a, i) => at.slice(i + 1).forEach(b => {
    // a picture's × sits on its picture: the press says each keeps its 44
    const own = [[a, b], [b, a]].some(([x, y]) => /^Remove /.test(x.e.getAttribute('aria-label') ?? '') && x.e.closest('li') && x.e.closest('li') === y.e.closest('li'));
    if (a.layer !== b.layer || a.e.contains(b.e) || b.e.contains(a.e) || own) return;
    const w = Math.min(a.h.r, b.h.r) - Math.max(a.h.l, b.h.l), h = Math.min(a.h.b, b.h.b) - Math.max(a.h.t, b.h.t);
    if (w > 0.5 && h > 0.5) overlaps.push(`${name(a.e)} and ${name(b.e)}, by ${w.toFixed(1)} by ${h.toFixed(1)}`);
  }));
  dispatchEvent(new Event('wheel')); // (the idea's chat holds its end until a hand scrolls it)
  const controls = at.filter(x => !x.e.matches('textarea')).map(({ e, h }) => {
    const mine = (x, y) => { const p = document.elementFromPoint(x, y); return !!p && (p === e || p.closest(PRESS) === e); };
    let b, cx, cy;
    // the thread's floating arrows come and go over its rows as it scrolls: out of the way of a row, measured themselves
    for (const j of document.querySelectorAll('.chat-jumps')) j.style.visibility = j.contains(e) ? '' : 'hidden';
    // (in the middle of its scroller, or wherever its foot isn't over it)
    for (const block of ['center', 'start', 'end']) { e.scrollIntoView({ block, behavior: 'instant' }); b = box(e); cx = (b.l + b.r) / 2; cy = (b.t + b.b) / 2; if (mine(cx, cy)) break; }
    const off = e.disabled || getComputedStyle(e).pointerEvents === 'none';
    // how far from its middle a press still lands on it, half a pixel at a time
    const reach = (dx, dy) => { let n = 0; while (n < 400 && mine(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n += 0.5; return n; };
    return { name: name(e), send: e === send, off, drawn: size(b), hit: size(h), press: off ? null : [reach(-1, 0) + reach(1, 0), reach(0, -1) + reach(0, 1)] };
  });
  // the send button in its box: inside it, under the words, clear of the count
  let place = null;
  if (send) {
    const s = box(send), t = box(text), b = box(text.parentElement), count = send.closest('div').firstElementChild, c = count.contains(send) ? null : box(count), icon = box(send.querySelector('svg'));
    place = { inside: s.l >= b.l && s.t >= b.t && s.r <= b.r && s.b <= b.b, clear: s.t >= t.b - 0.5 && (!c || c.r <= s.l), icon: size(icon), middle: [(icon.l + icon.r - s.l - s.r) / 2, (icon.t + icon.b - s.t - s.b) / 2].map(n => Math.round(n * 10) / 10) };
  }
  return { controls, overlaps, place, wide: document.documentElement.scrollWidth - innerWidth };
}

/* ---- the run ---- */
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
let failed = 0, mouse = 0; // (mouse: how many of them are a size with a mouse, which must be right on both builds)
const fail = (where, why) => { failed++; if (where.endsWith(', mouse')) mouse++; console.log(`FAIL ${side} ${where}: ${why}`); };
async function open(name, { touch = true, width = touch ? 390 : 1440, height = touch ? 844 : 900, mode = 'light', words } = {}) {
  const [board, query, steps, , field] = SCENES[name];
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: touch, hasTouch: touch });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  const where = touch ? name : `${name}, mouse`;
  p.on('pageerror', e => fail(where, `page error: ${e.message}`));
  // (one React caught: what it drew is gone)
  p.on('console', m => { if (m.type() === 'error' && /React error/.test(m.text())) fail(where, m.text().slice(0, 200)); });
  await p.route('**/api/knowledge-docs*', r => r.fulfill({ json: { ok: true, documents } }));
  await p.clock.setFixedTime(new Date(board.now));
  await p.goto(`${board.url}/?mode=${mode}${query}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await pause(900);
  const s = { p, touch, width, press: async l => { await (touch ? l.tap() : l.click()); await pause(700); }, close: () => ctx.close() };
  try {
    await steps(s);
    // with no words the send button is off, and a press goes through it
    if (field && words !== '') { const f = p.locator(field).first(); await ((await f.evaluate(e => e.tagName)) === 'TEXTAREA' ? f : f.locator('textarea')).fill(words ?? WORDS); }
    await pause(400);
  } catch (e) { await ctx.close(); throw e; }
  return s;
}
const px = a => a.map(n => Math.round(n * 10) / 10).join(' × '), under = a => a.some(n => n < MIN - NEAR);
async function onTouch(name) {
  const s = await open(name), [, , , roots, field] = SCENES[name];
  try {
    const { controls, overlaps, place, wide } = await s.p.evaluate(`(${measure})(${JSON.stringify(roots)}, ${JSON.stringify(field ?? null)})`);
    if (flag('--list')) for (const c of controls) console.log(`LIST ${side} | ${name} | ${c.name} | ${px(c.drawn)} | ${px(c.hit)} | ${c.press ? px(c.press) : 'off'}`);
    for (const want of EXPECT[name]) if (!controls.some(c => c.name.startsWith(want))) fail(name, `${want.trim()} isn't there to measure`);
    if (field) {
      const send = controls.find(c => c.send);
      if (!send) fail(name, 'no send button found');
      else {
        if (under(send.drawn)) fail(name, `the send button is drawn ${px(send.drawn)}`);
        if (!place.inside) fail(name, 'the send button runs out of its box');
        if (!place.clear) fail(name, 'the send button covers the words or the count');
        if (place.middle.some(n => Math.abs(n) > 1)) fail(name, `the arrow is off the button's middle (${place.middle})`);
        if (flag('--list')) console.log(`LIST ${side} | ${name} | (its arrow) | ${px(place.icon)}`);
      }
    }
    for (const c of controls) if (under(c.press ?? c.hit)) fail(name, `${c.name} takes a press in ${px(c.press ?? c.hit)} (drawn ${px(c.drawn)})`);
    for (const o of overlaps) fail(name, `overlap: ${o}`);
    if (wide > 0) fail(name, `the page runs ${wide} px off the side`);
  } finally { await s.close(); }
}
async function onMouse(name) {
  const [, , , roots, field, was] = SCENES[name], s = await open(name, { touch: false });
  try {
    const { controls } = await s.p.evaluate(`(${measure})(${JSON.stringify(roots)}, ${JSON.stringify(field)})`), send = controls.find(c => c.send);
    if (flag('--list')) console.log(`LIST ${side} | ${name}, mouse | ${send?.name} | ${send ? px(send.drawn) : 'none'}`);
    if (!send || send.drawn.some(n => Math.abs(n - was) > NEAR)) fail(`${name}, mouse`, `the send button is drawn ${send ? px(send.drawn) : 'nowhere'}, not ${was} × ${was}`);
  } finally { await s.close(); }
}
// the box grows with its words, to its own most, the button still in it; a 375 by 667 phone with its keyboard up shows both
const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long message`).join('\n');
const EXTRA = {
  async 'the box grows'() {
    const s = await open('add-task', { words: '' });
    try {
      const f = s.p.locator('#add-task-text'), h = () => f.evaluate(e => e.offsetHeight), one = await h();
      await f.fill('One line\nTwo lines\nThree lines'); await pause(200); const three = await h();
      await f.fill(LONG); await pause(200); const most = await h();
      if (!(one < three && three < most)) fail('the box grows', `${one}, ${three}, ${most}`);
      const { place } = await s.p.evaluate(`(${measure})('[data-fab-menu]', '#add-task-text')`);
      if (!place.inside || !place.clear) fail('the box grows', `the send button with a full box: ${JSON.stringify(place)}`);
    } finally { await s.close(); }
  },
  async 'a small phone with the keyboard up'() {
    for (const tab of ['add-feature', 'add-task', 'add-ask']) for (const words of [WORDS, LONG]) {
      const s = await open(tab, { width: 375, height: 667, words });
      try {
        await s.p.locator(SCENES[tab][4]).focus(); await s.p.setViewportSize({ width: 375, height: 667 - 260 }); await pause(600);
        const r = await s.p.evaluate(f => { const t = document.querySelector(f), b = t.parentElement.getBoundingClientRect(), s = t.nextElementSibling.querySelector('button').getBoundingClientRect(), at = document.elementFromPoint(s.x + s.width / 2, s.y + s.height / 2); return { top: b.top, bottom: b.bottom, high: innerHeight, up: t.nextElementSibling.contains(at) }; }, SCENES[tab][4]);
        if (r.top < 0 || r.bottom > r.high || !r.up) fail(`${tab}, 375 by 407`, JSON.stringify(r));
      } finally { await s.close(); }
    }
  },
};

/* ---- the pictures ---- */
SCENES['shot-add'] = [STOCK, '&tab=project', addOn('Task'), '[data-fab-menu]', '#add-task-text'];
SCENES['shot-idea'] = [...chat('Q941'), CHAT, '[data-chat-composer] textarea'];
SCENES['shot-refine'] = [...chat('Q924', async s => { await refine(s); await s.p.evaluate(() => { dispatchEvent(new Event('wheel')); document.querySelector('[data-refine-send]').scrollIntoView({ block: 'center', behavior: 'instant' }); }); }, MORE), CHAT];
const PNG = { animations: 'disabled', caret: 'hide' };
const snap = async s => { if (!s.touch) await s.p.mouse.move(2, 2); await pause(400); return s.p.screenshot(PNG); };
/** Pictures on one sheet, `across` to a row, each under its name. */
async function sheet(name, cells, across, width) {
  const p = await browser.newPage({ viewport: { width: across * width + (across + 1) * 16, height: 700 }, deviceScaleFactor: 2 });
  await p.setContent(`<body style="margin:16px;font:14px sans-serif;display:grid;grid-template-columns:repeat(${across},${width}px);gap:16px;align-items:start">${cells.map(([n, d]) => `<figure style="margin:0"><figcaption style="margin-bottom:6px">${n}</figcaption><img style="width:100%;outline:1px solid #bbb" src="data:image/png;base64,${d.toString('base64')}"></figure>`).join('')}`);
  await p.screenshot({ path: `${out}/${name}-${side}.png`, fullPage: true }); await p.close();
}
const SHOTS = [
  ...[['add', 'shot-add'], ['idea', 'shot-idea'], ['side', 'side'], ['card', 'card'], ['rule', 'rule'], ['refine', 'shot-refine'], ['deck', 'deck'], ['concept', 'concept-open'], ['chips', 'card-ideas']].map(([frame, scene]) => [`${frame}-390`, async () => {
    const cells = [];
    for (const mode of ['light', 'dark']) { const s = await open(scene, { mode }); try { cells.push([mode, await snap(s)]); } finally { await s.close(); } }
    await sheet(`${frame}-390`, cells, 2, 390);
  }]),
  ['add-1440', async () => { const s = await open('shot-add', { touch: false }); try { fs.writeFileSync(`${out}/add-1440-${side}.png`, await snap(s)); } finally { await s.close(); } }],
  ...(side === 'before' ? [] : [
    ['add-375', async () => { const s = await open('shot-add', { width: 375, height: 667 }); try { await s.p.locator('#add-task-text').focus(); await s.p.setViewportSize({ width: 375, height: 407 }); await pause(600); fs.writeFileSync(`${out}/add-375-after.png`, await snap(s)); } finally { await s.close(); } }],
    ['states', async () => {
      const cells = [];
      for (const mode of ['light', 'dark']) for (const state of ['greyed', 'ready', 'over the limit', 'loading']) {
        const s = await open('shot-add', { mode, words: state === 'greyed' ? '' : state === 'over the limit' ? 'Too long. '.repeat(320) : WORDS });
        // no board box asks ChatInput for its loading look, so its spinner stands in for the arrow here
        if (state === 'loading') await s.p.evaluate(() => { const b = document.querySelector('#add-task-text + div button'); b.disabled = true; b.querySelector('svg').innerHTML = '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>'; });
        cells.push([`${mode}, ${state}`, await s.p.locator('[data-add-form="task"]').screenshot(PNG)]);
        await s.close();
      }
      await sheet('states', cells, 4, 342);
    }],
  ]),
];

const each = (list, n, f) => { const left = [...list]; return Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { fail(String(Array.isArray(x) ? x[0] : x), e.message.split('\n').slice(0, 6).join(' | ')); } })); };
try {
  if (flag('--shots')) await each(SHOTS.filter(([n]) => !only || only.includes(n)), 1, ([, f]) => f());
  else {
    const names = Object.keys(SCENES).filter(n => EXPECT[n] && (!only || only.includes(n)));
    await each([...names.map(n => [n, () => onTouch(n)]), ...names.filter(n => SCENES[n][5]).map(n => [`${n}, mouse`, () => onMouse(n)]), ...(only ? [] : Object.entries(EXTRA))], 4, ([, f]) => f());
    console.log(failed ? `${side}: ${failed} failed` : `${side}: every send button is 44 by 44 on a touch screen, no hit area is smaller, none overlap`);
    const sized = names.filter(n => SCENES[n][5]).length;
    if (sized) console.log(`${side}: with a mouse, ${mouse ? `${mouse} failed` : `the send button is the size it was (20 px, 32 in an idea's chat) in all ${sized} boxes`}`);
  }
} finally { await browser.close(); for (const s of servers) s.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exitCode = failed ? 1 : 0;
