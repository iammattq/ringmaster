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

/** The world's transform as drawn. */
export const viewOf = p => p.locator('.flow-map > svg > g').evaluate(g => {
  const [x, y, scale] = g.getAttribute('transform').match(/-?[\d.]+(?:e-?\d+)?/g).map(Number);
  return { x, y, scale };
});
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
/** Zooms to `scale` at a station, then swipes it to the middle of the map you see. */
export async function look(p, station, scale) {
  await p.locator(`[data-station="${station}"] .ring`).evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await p.mouse.move(...await ringOf(p, station));
  await pinchWheel(p, 100 * Math.log(scale / (await viewOf(p)).scale));
  await centre(p, p.locator(`[data-station="${station}"] .ring`));
  const got = (await viewOf(p)).scale;
  assert.ok(Math.abs(got / scale - 1) < .03, `at ${got} times, not ${scale}`);
}
/** Swipes a part of the zoomed map to the middle of what you see of it. */
export async function centre(p, part) {
  const [mx, my] = await p.evaluate(() => {
    const map = document.querySelector('.flow-map > svg').getBoundingClientRect(), bar = document.querySelector('.flow-bar').getBoundingClientRect();
    const floating = document.querySelector('[data-stack="floating"] .fy-bar')?.getBoundingClientRect().top ?? innerHeight;
    return [(map.left + map.right) / 2, (Math.max(map.top, bar.bottom) + Math.min(map.bottom, innerHeight, floating)) / 2];
  });
  await p.mouse.move(mx, my);
  const b = await part.boundingBox(), [x, y] = [b.x + b.width / 2, b.y + b.height / 2], step = v => Math.max(-80, Math.min(80, v));
  // never straight down: the browser calls that a mouse's wheel, whatever its size
  for (let dx = Math.round(x - mx) || 1, dy = Math.round(y - my); dx || dy;) {
    await p.mouse.wheel(step(dx), step(dy));
    dx -= step(dx);
    dy -= step(dy);
  }
  await p.mouse.move(5, 5);
  await p.waitForTimeout(400);
}
/** A click on a station: its details open, the map stays. */
export async function details(p, station) {
  const before = await viewOf(p);
  await p.locator(`[data-station="${station}"] .ring`).evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await p.waitForSelector('.flow-panel');
  await p.waitForTimeout(300);
  assert.deepEqual(await viewOf(p), before, 'the panel moved the map');
}
