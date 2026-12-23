// T901: this branch's checks in the browser, at 1440 (t901.mjs has the board, the pages and the gestures).
export async function checks({ pairs, open, mine, check, shoot, arrange, take, drop, kept, windowOf, ringOf, viewOf, key, clashes, assert, ready, WIDE, CORNER, put }) {
  const near = (a, b, most, what) => { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); assert.ok(d <= most, `${what}: ${d.toFixed(1)} px off (${a.map(Math.round)} for ${b.map(Math.round)})`); };
  const at = async (p, stop, to, what) => near(await ringOf(p, stop), await windowOf(p, to), 1, what);
  const size = p => p.locator('.flow-map > svg').getAttribute('viewBox');
  const box = (p, part) => p.locator(part).first().evaluate(e => { const { left, top, right, bottom } = e.getBoundingClientRect(); return { left, top, right, bottom }; });
  const meet = (a, b) => Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
  /** Drags the map by its ground, `dx` and `dy` px. */
  const pan = async (p, dx, dy) => { await p.mouse.move(700, 700); await p.mouse.down(); await p.mouse.move(700 + dx, 700 + dy, { steps: 6 }); await p.mouse.up(); await p.mouse.move(5, 5); await p.waitForTimeout(300); };
  /** The grid's dots under the whole canvas. */
  const covered = async (p, what) => { const g = await box(p, '.flow-grid'), m = await box(p, '.flow-map > svg'); assert.ok(g.left <= m.left && g.top <= m.top && g.right >= m.right && g.bottom >= m.bottom, 'no grid under the canvas ' + what); };

  /** Stations six steps apart, by name. */
  const CLOSE = { 'Deploy by Prod': { 7: [200, 488] }, 'Prod under Queued': { 8: [104, 408] }, 'Release by Deploy': { 6: [456, 488] }, 'Review by Building': { 2: [416, 152] },
    'three in a row': { 6: [296, 488], 7: [200, 488] }, 'four in a row': { 5: [392, 488], 6: [296, 488], 7: [200, 488] }, 'Release over Deploy': { 6: [360, 392] },
    'Ready under Landing CI': { 5: [1464, 440] }, 'Ready by Landing CI': { 5: [1368, 344] } };
  const [paired, corner, moved, wide, zoomed, ...close] = await Promise.all([pairs(mine, 'after'), open(mine), open(mine), open(mine, WIDE), open(mine, WIDE), ...Object.values(CLOSE).map(m => open(mine, put(m)))]);

  await check('a station goes past the old edge and stays there, the map as wide as it needs', async () => {
    assert.deepEqual((await kept(paired.p))[4], [2008, 344]);
    await at(paired.p, 4, [2008, 344], 'Landing CI let go');
    assert.equal(await size(paired.p), '0 0 2104 620');
  });

  await check('saved maps open as they were saved: an older one, the close ones and the wide one', async () => {
    near(...paired.loaded, 1, 'Deploy on the older map');
    const maps = [...Object.entries(CLOSE).map(([n, m], i) => [n, close[i], put(m)]), ['the wide map', wide, WIDE]];
    for (const [n, p, places] of maps) for (const [i, to] of places.entries()) await at(p, i, to, `${n}, station ${i}`);
  });

  await check('two stations at 96 are taken', async () => {
    assert.equal(paired.said, 'Drag a station to move it');
    assert.deepEqual((await kept(paired.near))[7], [200, 488]);
  });

  await check('the names of close stations lie on no other and on no ring, as drawn, with Prod\'s longest caption', async () => {
    const all = await Promise.all(close.map(async (p, i) => {
      await p.locator('[data-station="8"] .caption').evaluate(e => { e.textContent = 'v0.57.0 · deployed 59m'; });
      return [Object.keys(CLOSE)[i], await clashes(p)];
    }));
    console.log('   widest text ' + Math.max(...all.map(([, c]) => c.widest)) + ' units of the 150 a name is given');
    assert.deepEqual(all.filter(([, c]) => c.bad.length).map(([n, c]) => n + ': ' + c.bad.join(', ')), []);
  });

  await check('the camera reaches the far corner while Arrange is on, the grid with it, and is back over the map after', async () => {
    assert.equal(await size(corner), '0 0 1560 620');
    await arrange(corner);
    await covered(corner, 'at first');
    for (let i = 1; i <= 4; i++) await pan(corner, -500, -350);
    const [x, y] = await windowOf(corner, CORNER);
    assert.ok(x > 0 && x < 1440 && y > 110 && y < 900, `the far corner is at ${x}, ${y}`);
    await covered(corner, 'in the far corner');
    await arrange(corner); // off
    await corner.waitForTimeout(500);
    const [l, t] = await windowOf(corner, [0, 0]), [r, b] = await windowOf(corner, [1560, 620]);
    assert.ok(l < 720 && r > 720 && t < 480 && b > 400, `the map is at ${[l, t, r, b].map(Math.round)}`);
    await arrange(corner);
    await key(corner, '-');
    await corner.waitForTimeout(500);
    await covered(corner, 'zoomed out');
  });

  await check('a drag takes Landing CI to the far corner, and it is there after a reload', async () => {
    await arrange(moved);
    await key(moved, '-');
    await moved.waitForTimeout(500);
    const [x, y] = await windowOf(moved, [2184, 976]);
    await pan(moved, 720 - x, 470 - y);
    await take(moved, 4, CORNER);
    await at(moved, 4, CORNER, 'Landing CI in hand');
    assert.equal(await size(moved), '0 0 1560 620', 'the canvas changed under the hand');
    await drop(moved);
    await at(moved, 4, CORNER, 'Landing CI let go');
    assert.equal(await size(moved), '0 0 3000 1740');
    await moved.reload({ waitUntil: 'networkidle' });
    await ready(moved);
    assert.deepEqual((await kept(moved))[4], CORNER);
    await at(moved, 4, CORNER, 'Landing CI after a reload');
    assert.deepEqual(await viewOf(moved), { x: 0, y: 0, scale: 1 });
  });

  await check('a composition of the whole field shows whole, clear of the For you bar, its names apart', async () => {
    const map = await box(wide, '.flow-map'), bar = await box(wide, '.fy-bar');
    for (let i = 0; i < 9; i++) {
      const r = await box(wide, `[data-station="${i}"] .ring`);
      assert.ok(r.left > map.left && r.right < map.right && r.top > map.top && r.bottom < map.bottom && !meet(r, bar), `station ${i} is off the canvas or under the bar`);
    }
    assert.deepEqual((await clashes(wide)).bad, []);
    await shoot(wide, 'wide-1440');
  });

  await check('+ goes to stations as large as on the map that comes, then to their cards', async () => {
    const ring = async p => { const r = await box(p, '[data-station="1"] .ring'); return [r.right - r.left, 0]; };
    await key(zoomed, '+');
    await zoomed.waitForTimeout(500);
    near(await ring(zoomed), await ring(paired.near), 1, 'a ring');
    assert.equal(await zoomed.locator('.flow-map').getAttribute('data-level'), '0');
    await key(zoomed, '+');
    await zoomed.waitForTimeout(500);
    assert.equal(await zoomed.locator('.flow-map').getAttribute('data-level'), '1');
    await key(zoomed, '-');
    await zoomed.waitForTimeout(500);
    const [x, y] = await ringOf(zoomed, 1);
    await pan(zoomed, 500 - x, 400 - y);
    await shoot(zoomed, 'names-1440');
    await arrange(zoomed);
    for (let i = 1; i <= 4; i++) { await pan(zoomed, -366, -250); await shoot(zoomed, 'pan-' + i); }
    const [cx, cy] = await ringOf(zoomed, 4);
    assert.ok(cx > 1100 && cx < 1400 && cy > 600 && cy < 800, `Landing CI, in the far corner, is at ${cx}, ${cy}`);
  });

  await check('a station\'s panel opens beside it on that map, and the PM\'s opens', async () => {
    for (const i of [4, 0, 7]) {
      await wide.locator(`[data-station="${i}"] .ring`).click();
      await wide.locator('.flow-panel').waitFor();
      await wide.waitForTimeout(300);
      const panel = await box(wide, '.flow-panel'), map = await box(wide, '.flow-map');
      assert.ok(!meet(panel, await box(wide, `[data-station="${i}"] .ring`)), `the panel is over station ${i}`);
      assert.ok(panel.left >= map.left && panel.right <= map.right, 'the panel is off the canvas');
      await wide.getByRole('button', { name: 'Close details' }).click();
    }
    await wide.locator('.pm-stop .ring').click();
    await wide.waitForTimeout(500);
    assert.equal(await wide.locator('.pm-stop').getAttribute('aria-expanded'), 'true');
  });
}
