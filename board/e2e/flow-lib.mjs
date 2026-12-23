// What the Flow map's browser checks share: a sample board by stage, and the free camera's gestures (T823).
import fs from 'node:fs';
import assert from 'node:assert/strict';

const words = ['Compare board layouts', 'Inventory project specs', 'Assign team members', 'Build the Flow view'];
/** cards: [stage, who, holder]. No `who`: nobody works on it, or only the PM has it. */
export function board(cards) {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  s.project.name = 'sample-app';
  const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
  s.progress = { started: [], stages: {}, members: {} };
  s.holders = {};
  s.inReview = [];
  s.landing = null;
  for (const [i, [stage, who, held]] of cards.entries()) {
    const id = 'T' + (779 + i), at = ago(2 + i * 3);
    s.progress.started.push({ id, text: words[i] ?? 'Sample card ' + (i + 1), at });
    s.progress.stages[id] = { stage, ...(who && { who }), ...(stage === 'building' && { step: i % 4, steps: 4 }), ...(stage === 'checks' && { checks: { state: 'running' } }) };
    if (who) s.progress.members[who] = [id];
    if (stage !== 'building') s.inReview.push({ id, text: s.progress.started.at(-1).text, ...(held === 'you' && { you: true }) });
    s.holders[id] = held === 'pm' ? { kind: 'pm', who: 'PM', lead: 'PM reviewing', at } : held === 'you' ? { kind: 'you', who: 'you', lead: 'Waiting on you', at }
      : { kind: 'member', who, lead: who + ' working', at };
  }
  return s;
}

/** Build and Deploy's Kanban or Flow, by its tab, whichever the build opens on (T848: Flow; before it, the Kanban). On a
 *  build before the tabs (T845) it presses the one button if the other is up; with no such button (an older build, Knowledge
 *  and Ideas, Metrics) it changes nothing. */
export async function show(p, name) {
  await p.waitForSelector('[data-shape]', { state: 'attached', timeout: 15000 });
  const now = () => p.evaluate(() => (document.querySelector('.flow-map')?.checkVisibility() ? 'Flow' : 'Kanban'));
  if (!await p.locator('[data-flow-switch]').count() || await now() === name) return;
  await p.locator('[data-flow-switch]').evaluate((e, name) => ([...e.querySelectorAll('[role="tab"]')].find(t => t.textContent === name) ?? e).click(), name);
  await p.waitForFunction(name => (document.querySelector('.flow-map')?.checkVisibility() ? 'Flow' : 'Kanban') === name, name);
}

/** The world's transform as drawn. */
export const viewOf = p => p.locator('.flow-map > svg > g').evaluate(g => {
  const [x, y, scale] = g.getAttribute('transform').match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
  return { x, y, scale };
});
/** The map's own keys: + and - a step, Home the whole map. Flow has no buttons for them (T839). */
export async function key(p, name) {
  await p.locator('.flow-map > svg').evaluate(e => e.focus({ preventScroll: true }));
  await p.keyboard.press(name);
}
export const ringOf = async (p, i) => {
  const r = await p.locator(`[data-station="${i}"] .ring`).boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
};
/** A trackpad's pinch about the pointer: ctrl and the wheel, `amount` 100 for each e times in. */
export async function pinchWheel(p, amount, most = 40) {
  await p.keyboard.down('Control');
  for (let left = Math.round(amount); left;) {
    const d = Math.max(-most, Math.min(most, left));
    await p.mouse.wheel(0, -d);
    left -= d;
  }
  await p.keyboard.up('Control');
  await p.waitForTimeout(300);
}
/** Until the map stands still: an ease still running on a busy computer changes the scale a zoom counts from. */
async function settled(p) {
  for (let i = 0, last; i < 30; i++) {
    const now = JSON.stringify(await viewOf(p));
    if (now === last) return;
    last = now;
    await p.waitForTimeout(100);
  }
}
/** Zooms to `scale` at a station, then drags it to the middle of the map you see. */
export async function look(p, station, scale) {
  await settled(p);
  await p.locator(`[data-station="${station}"] .ring`).evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  // T831: no page to scroll, so one off the phone's canvas is dragged onto it (a build before that has just scrolled there)
  const [, y] = await ringOf(p, station), { height } = p.viewportSize();
  if (y < 180 || y > height - 120) await centre(p, p.locator(`[data-station="${station}"] .ring`));
  await p.mouse.move(...await ringOf(p, station));
  await settled(p);
  await pinchWheel(p, 100 * Math.log(scale / (await viewOf(p)).scale));
  await centre(p, p.locator(`[data-station="${station}"] .ring`));
  const got = (await viewOf(p)).scale;
  assert.ok(Math.abs(got / scale - 1) < .03, `at ${got} times, not ${scale}`);
}
/** What a drag by `to` moves the map: the hand's way less the wobble a tap is allowed (T831: it never catches up on it). */
export const dragged = (to, slop) => to.map(n => n * (1 - slop / Math.hypot(...to)));
/** The middle of what you see of the map. */
const middle = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map > svg').getBoundingClientRect(), { top } = document.querySelector('.flow-map').getBoundingClientRect();
  const floating = document.querySelector('[data-stack="floating"] .fy-bar')?.getBoundingClientRect().top ?? innerHeight;
  return [(map.left + map.right) / 2, (Math.max(map.top, top) + Math.min(map.bottom, innerHeight, floating)) / 2];
});
/** Moves the map by so many px with the mouse, a drag or more (T844: a wheel only zooms). */
export async function pan(p, dx, dy) {
  const [mx, my] = await middle(p), step = v => Math.max(-150, Math.min(150, v));
  while (Math.hypot(dx, dy) > .5) {
    const [x, y] = [step(dx), step(dy)], hand = 1 + 3 / Math.hypot(x, y); // and the wobble a click is allowed
    await p.mouse.move(mx, my);
    await p.mouse.down();
    await p.mouse.move(mx + x * hand, my + y * hand);
    await p.mouse.up();
    dx -= x;
    dy -= y;
  }
  await p.mouse.move(5, 5);
  await p.waitForTimeout(400);
}
/** Drags a part of the zoomed map to the middle of what you see of it. */
export async function centre(p, part) {
  const [mx, my] = await middle(p), b = await part.boundingBox();
  await pan(p, mx - b.x - b.width / 2, my - b.y - b.height / 2);
}
/** A click on a station: its details open, the map stays. */
export async function details(p, station) {
  const before = await viewOf(p);
  await p.locator(`[data-station="${station}"] .ring`).evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await p.waitForSelector('.flow-panel');
  await p.waitForTimeout(300);
  assert.deepEqual(await viewOf(p), before, 'the panel moved the map');
}
/** A press on a card holds its face open (T828), and one on the face opens its details. The page has one finger or a mouse. */
export async function openCard(p, spot, phone) {
  await (phone ? spot.tap() : spot.click());
  const face = p.locator('[data-flow-pinned]');
  await face.waitFor({ timeout: 3000 });
  await (phone ? face.tap() : face.click());
}
