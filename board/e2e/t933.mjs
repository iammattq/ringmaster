// T933: does a tap reach a handler, for every button (and every row drawn as one) in a prototype's look dialog and in a
// chat with that look's amber line (its Open leads to that dialog) and the prototype's card. Run from board/ on the PC
// (t933-pc.sh). Each control is tapped where it's drawn, at 390 and 1440, dark, with its React handler swapped for a log
// just before, so nothing changes between taps. The thread's arrows leave once followed, so theirs are real presses:
//   reached   the handler ran          no handler   drawn like a button, nothing to run
//   covered   something else is on top  inert       its part of the page is out of use
//   read only an option with no handler that isn't drawn as a button either: no border shows
// `--before` (FIXTURE_DIST: the base's build) prints the same list and fails on nothing. Pictures, <frame>-<width>-{before,after}.png:
//   question  the look's dialog, as a notification opens it        chat   its idea's chat, from an older answer's options
//   pressed   the look's card, after a was pressed in the dialog (none before: the press did nothing)
//   older     the phone's chat, from that older answer         amber  the computer's chat, at its newest
// `--list`: the lists alone, no pictures. `--only=<frame>,<frame>`: those pictures alone, no lists.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT;
if (!out) throw new Error('HEAVY_OUT: where the pictures go (ringmaster heavy --kind capture sets it)');
const before = process.argv.includes('--before'), list = process.argv.includes('--list'), only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), side = before ? 'before' : 'after';
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
state.project.name = state.projects[0].name = 'sample-app';
const at = m => new Date(Date.parse(state.recordedAt) - m * 60_000).toISOString();
const ID = 'Q925', LOOK = 'L-T931', STUDY = 'http://localhost:4790/bridges/';
const OPTIONS = ['Use both new bridges, after one more round on the short one', 'Use the long bridge and keep the old short one', 'Use the short bridge as it is and keep the old long one', 'Keep both old bridges'];
const options = list => `\n\nOptions:\n${list.map((o, i) => `${'abcd'[i]}. ${o}`).join('\n')}`;
const q = state.questions.find(x => x.id === ID);
delete q.reviews; delete q.jobs; delete q.conclusion;
q.answer.text = `A bridge can count as one tile or two.${options(['Count it as one tile', 'Count it as two tiles'])}`;
q.thread = [{ id: 'Q1200', at: at(40), followUp: ID, brainstorm: true, text: 'Bridges, then?', answer: { at: at(39), text: `The new pair is on the study page beside the old one.${options(['Show them on a busy map', 'Show them on a phone', 'Task: Draw the short bridge again with a flatter arch'])}` } }];
state.queue.look = [{ id: LOOK, title: 'The new bridges, beside the old pair', what: 'The **long bridge** is ready. The short one still reads as a wall at its small size.', link: STUDY, study: true, asked: at(20), options: OPTIONS, rec: OPTIONS[0] }];
Object.assign(state.ideas.find(i => i.id === ID), { events: [{ at: at(20), text: 'Look asked: The new bridges, beside the old pair', open: { kind: 'look', id: LOOK }, you: true }], name: 'Bridges', stand: 'Two bridges to look at', prototype: { study: 'bridges', title: 'The new bridges, beside the old pair', url: STUDY, look: LOOK } });

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t933-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));
const serve = async () => {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return { server, url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0] };
};
const FRAMES = { question: [`tab=idea&idea=Q930&open=${LOOK}`, '[role=dialog]:has([data-dialog-actions])'], chat: [`tab=idea&idea=${ID}`, `[data-pane="chat"][data-idea="${ID}"], [data-chat-foot]`] };
const bad = [];
// what each is known to hold, so a control that is missing, off or drawn plain by mistake fails too: [all, off, read only]
const HOLDS = { question: [7, 0, 0], chat: [18, 1, 2] };

/** Every control in `scope`, tapped: [what it says, what came of it]. */
async function taps(p, scope, phone) {
  const n = await p.evaluate(scope => {
    const seen = [...document.querySelectorAll(`:is(${scope}) :is(button, a[href], textarea, input:not([type=file]), summary, [data-option-row] > div)`)].filter(e => !e.matches('.chat-jump') && e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 1);
    seen.forEach((e, i) => e.setAttribute('data-t933', i));
    return seen.length;
  }, scope);
  const list = [];
  for (let i = 0; i < n; i++) {
    const got = await p.evaluate(async i => {
      const el = document.querySelector(`[data-t933="${i}"]`);
      if (!el) return null;
      const says = `${el.tagName.toLowerCase()} ${(el.getAttribute('aria-label') ?? el.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 70)}`;
      el.scrollIntoView({ block: 'center' });
      await new Promise(r => setTimeout(r, 120));
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
      // its own handler, or the page's own doing for a link and a field; swapped for a log
      window.__ran = false;
      const key = Object.keys(el).find(k => k.startsWith('__reactProps$'));
      let props = el[key] ?? {};
      const native = el.matches('a[href], textarea, input, summary'), form = el.type === 'submit' && !!el.form;
      if (native || form) el.addEventListener('click', e => { window.__ran = true; e.preventDefault(); }, { once: true });
      // (kept through a redraw before the tap, which gives the element new props: the real handler would run, and New chat's leaves the chat)
      else if (props.onClick) Object.defineProperty(el, key, { configurable: true, get: () => (props.onClick ? { ...props, onClick: () => { window.__ran = true; } } : props), set: v => { props = v; window.__redrawn = (window.__redrawn ?? 0) + 1; } });
      const by = top && `${top.tagName.toLowerCase()}.${String(top.className?.baseVal ?? top.className).slice(0, 60)}`;
      return { says, x, y, has: native || form || !!props.onClick, plain: el.matches('[data-option-row] > div') && getComputedStyle(el).borderTopColor === 'rgba(0, 0, 0, 0)', off: !!el.disabled, inert: !!el.closest('[inert]'), over: el.contains(top) ? '' : `covered by ${by}` };
    }, i);
    if (!got) { list.push([`#${i}`, 'gone before its turn']); continue; }
    if (phone) await p.touchscreen.tap(got.x, got.y); else await p.mouse.click(got.x, got.y);
    await p.waitForTimeout(60);
    const ran = await p.evaluate(() => window.__ran);
    list.push([got.says, ran ? 'reached' : got.inert ? 'inert' : got.off ? 'disabled' : got.over || (got.has ? 'handler not run' : got.plain ? 'read only' : 'no handler')]);
  }
  console.log(`  ${side}: ${await p.evaluate(() => window.__redrawn ?? 0)} redraws of a control after its handler was swapped`);
  return list;
}

async function run(frame, width) {
  const phone = width < 500, { server, url } = await serve(), [query, scope] = FRAMES[frame];
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage(), sent = [];
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', frame, width, e.message); process.exitCode = 1; });
    p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/action')) sent.push(r.postData()?.slice(0, 300)); });
    await p.clock.setFixedTime(new Date(state.recordedAt));
    const open = async () => { await p.goto(`${url}/?mode=dark&${query}`, { waitUntil: 'networkidle' }); await p.waitForSelector('#rm-startup', { state: 'detached' }); await p.locator(scope).first().waitFor(); await p.waitForTimeout(1000); };
    await open();
    if (frame === 'chat') await p.locator('[data-option-list]').first().evaluate(e => e.scrollIntoView({ block: 'start' }));
    await p.waitForTimeout(300);
    const shot = name => (list || (only && !only.includes(name)) ? null : p.screenshot({ path: `${out}/${name}-${width}-${side}.png`, animations: 'disabled', caret: 'hide' }));
    await shot(frame);
    if (frame === 'chat') {
      // what the first picture leaves out: the phone's older rows are under its header, the computer's amber line is below the view
      await p.locator(phone ? '[data-option-list]' : '[data-prototype-card]').first().evaluate(e => e.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(300);
      await shot(phone ? 'older' : 'amber');
    }
    if (only && !(frame === 'question' && only.includes('pressed'))) return;
    const tapped = await taps(p, scope, phone);
    console.log(`\n${side} ${frame} ${width}\n${tapped.map(([a, b]) => `  ${b.padEnd(16)} ${a}`).join('\n')}`);
    for (const [a, b] of tapped) if (b !== 'reached' && b !== 'disabled' && b !== 'read only') bad.push(`${frame} ${width}: ${a}: ${b}`);
    const held = [tapped.length, ...['disabled', 'read only'].map(k => tapped.filter(t => t[1] === k).length)];
    if (`${held}` !== `${HOLDS[frame]}`) bad.push(`${frame} ${width}: controls, off, read only: ${held}, not ${HOLDS[frame]}`);
    // and real presses, handlers as they are: what goes to the server
    const press = async (what, l) => { sent.length = 0; await l.scrollIntoViewIfNeeded(); await (phone ? l.tap() : l.click()); await p.waitForTimeout(900);
      console.log(`  ${side} ${frame} ${width}: a real press on ${what} sent ${sent.join(' ; ') || 'nothing'}`); return sent.length > 0; };
    // an option in the dialog: its card up with the words in its box, and Proceed in reach, sending both
    const option = async what => {
      const from = Date.now();
      await press(what, a);
      // main's dialog stays up, since the press does nothing there; this branch's has to go
      if (!before) { await p.locator(FRAMES.question[1]).waitFor({ state: 'detached' }); console.log(`  ${side} ${frame} ${width}: the dialog was gone within ${Date.now() - from} ms`); }
      const box = p.locator('[data-refine] textarea'), said = await box.count() ? await box.inputValue() : null, proceed = p.locator('[data-verdict="proceed"]');
      console.log(`  ${side} ${frame} ${width}: after ${what}, the card's box ${said === null ? "isn't open" : `holds "${said}"`}`);
      if (said !== OPTIONS[0]) { bad.push(`${frame} ${width}: ${what}: the card's box holds ${said}`); return; }
      if (frame === 'question') await shot('pressed');
      // in view where the page landed, with nothing over it: no scroll of the check's own first
      const seen = await proceed.evaluate(e => { const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e.contains(top) ? '' : `at ${Math.round(r.top)}-${Math.round(r.bottom)} of ${innerHeight}, under ${top?.tagName} ${String(top?.className).slice(0, 60)}`; });
      if (seen) bad.push(`${frame} ${width}: ${what}: Proceed is out of view: ${seen}`);
      await press('Proceed then', proceed);
      if (!sent.some(s => s.includes('"verdict":"proceed"') && s.includes(OPTIONS[0]))) bad.push(`${frame} ${width}: Proceed didn't send the option's words`);
    };
    const a = p.locator(`${FRAMES.question[1]} [data-option-row="a"] > *`), miss = what => bad.push(`${frame} ${width}: a real press on ${what} sent nothing`);
    await open();
    if (frame === 'chat') {
      const amber = p.locator('.chat-event[data-you] button');
      await (phone ? amber.tap() : amber.click()); await a.waitFor(); await p.waitForTimeout(600);
      await option('the amber card’s Open, then a');
      // the arrows: each one up from the older answer and from the newest, followed, and gone once there
      for (const [from, there] of [['the older answer', '[data-option-list]'], ['the newest', '[data-prototype-card]']]) {
        await open();
        await p.locator(there).first().evaluate(e => e.scrollIntoView({ block: 'center' }));
        await p.waitForTimeout(400);
        const jumps = await p.locator('.chat-jump:visible').allInnerTexts();
        if (!jumps.length) console.log(`  ${side} chat ${width}: no arrow up from ${from}`);
        for (const says of jumps) {
          const jump = p.locator('.chat-jump:visible', { hasText: says.trim() });
          if (!await jump.count()) { console.log(`  ${side} chat ${width}: ${says.trim()} left with the one before it`); continue; }
          await (phone ? jump.tap() : jump.click()); await p.waitForTimeout(900);
          const went = !await jump.count();
          console.log(`  ${side} chat ${width}: a real press on ${says.trim()}, from ${from}: ${went ? 'went there' : 'still up'}`);
          if (!went) bad.push(`chat ${width}: ${says.trim()} from ${from}: still up`);
        }
      }
      await open();
      if (!await press('the newest answer’s a', p.locator('[data-reply-options] [data-option-row="a"] > *'))) miss('the newest answer’s a');
    } else await option('a');
  } finally { await ctx.close(); server.kill(); }
}
try {
  // each has a server and a context of its own, so all four at once
  await Promise.all(Object.keys(FRAMES).flatMap(frame => [390, 1440].map(width => run(frame, width).catch(e => { process.exitCode = 1; console.error('FAILED', side, frame, width, e.message.split('\n').slice(0, 6).join(' | ')); }))));
  if (!before) assert.deepEqual(bad, [], 'every tap reaches its handler');
} finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
