// T878: this branch's checks in the browser, at 1440 (t878.mjs has the board, the pages and the gestures).
export async function checks({ pairs, open, mine, check, shoot, arrange, take, drop, words, windowOf, ringOf, pmRing, assert, ready }) {
  const near = (a, b, most, what) => { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); assert.ok(d <= most, `${what}: ${d.toFixed(1)} px off (${a.map(Math.round)} for ${b.map(Math.round)})`); };
  const at = async (p, stop, to, what, most = 1) => near(await (stop === 'pm' ? pmRing(p) : ringOf(p, stop)), await windowOf(p, to), most, what);
  const kept = p => p.evaluate(() => JSON.parse(localStorage.getItem('rm-flow-stations')));
  /** A station's cards on lanes, and what its count says. */
  const seats = (p, i) => p.evaluate(i => [document.querySelectorAll(i === 1 ? '.rail.branch' : `[data-station="${i}"] .lane-chip`).length, document.querySelector(`[data-fold="${i}"] text`)?.textContent ?? ''], i);

  const [paired, folds, pm, drag] = await Promise.all([pairs(mine, 'after'), open(mine), open(mine), open(mine)]);

  await check('a short line takes the spot, with every card on it', async () => {
    assert.doesNotMatch(paired.said, /No room|longer|too close|would/);
    await at(paired.p, 4, [1240, 488], 'Landing CI let go');
    assert.deepEqual(await seats(paired.p, 4), [4, '']);
  });

  await check('Building\'s branches use the whole leg to Review', async () => {
    // how far from each end of the leg every branch is level
    const ends = (p, from, to) => p.locator('.rail.branch').evaluateAll((all, [from, to]) => all.map(path => {
      const n = 400, long = path.getTotalLength(), points = Array.from({ length: n + 1 }, (_, i) => path.getPointAtLength(long * i / n));
      const flat = points.filter(q => Math.abs(q.y - points[n / 2].y) < .5).map(q => q.x);
      return [Math.min(...flat) - from, to - Math.max(...flat)].map(Math.round);
    }), [from, to]);
    const [long, today] = await Promise.all([ends(paired.fan, 320, 1000), ends(paired.p, 320, 688)]);
    console.log('   level from Building, to Review: ' + JSON.stringify(long) + '; as the map comes: ' + JSON.stringify(today));
    assert.equal(long.length, 7);
    long.forEach((l, i) => l.forEach((v, j) => assert.ok(Math.abs(v - today[i][j]) <= 5, `branch ${i}: ${v} for ${today[i][j]}`)));
  });

  await check('a very short leg folds the cards it has no lane for into a count, and the count opens the station', async () => {
    await arrange(folds);
    await take(folds, 2, [472, 152]);
    assert.doesNotMatch(await words(folds), /No room|too close|would/);
    await at(folds, 2, [472, 152], 'Review in hand');
    await drop(folds);
    await at(folds, 2, [472, 152], 'Review let go');
    assert.deepEqual(await seats(folds, 1), [5, '+3']); // four cards' lanes and the count's
    await arrange(folds); // off
    await folds.mouse.move(5, 5);
    await folds.waitForTimeout(400);
    await shoot(folds, 'fold-1440');
    await folds.locator('[data-fold="1"] rect').click();
    await folds.locator('.flow-panel').waitFor();
    assert.equal(await folds.locator('[data-station="1"]').getAttribute('aria-expanded'), 'true');
    assert.equal(await folds.locator('.flow-panel [data-row]').count(), 7);
  });

  await check('the PM\'s stop drags, keeps its place, is refused on a line and goes back on Reset', async () => {
    const home = await pmRing(pm);
    await arrange(pm);
    await take(pm, 'pm', [883, 325]); // between the grid's steps: it is at the pointer
    await at(pm, 'pm', [883, 325], 'the PM in hand');
    await drop(pm);
    const saved = (await kept(pm)).at(-1);
    assert.equal((await kept(pm)).length, 10);
    await at(pm, 'pm', saved, 'the PM let go');
    assert.equal(await pm.locator('.pm-stop').getAttribute('aria-expanded'), 'false', 'the drag opened its panel');
    await shoot(pm, 'pm-1440');
    await take(pm, 'pm', [500, 152]);
    assert.match(await words(pm), /line would run through PM/);
    await at(pm, 'pm', [500, 152], 'the PM over a refused spot');
    await drop(pm);
    const back = (await kept(pm)).at(-1);
    await at(pm, 'pm', back, 'the PM back from a refused spot');
    await pm.reload({ waitUntil: 'networkidle' });
    await ready(pm);
    await at(pm, 'pm', back, 'the PM after a reload');
    await arrange(pm);
    await pm.getByRole('button', { name: 'Reset', exact: true }).click();
    await pm.waitForTimeout(400);
    near(await pmRing(pm), home, 1, 'the PM after Reset');
    assert.equal(await kept(pm), null);
  });

  await check('an older save, with no place for the PM, opens with the PM on the map', async () => {
    assert.equal((await kept(paired.fan)).length, 9);
    assert.equal(await paired.fan.locator('.pm-stop .ring').count(), 1);
  });

  await check('a station in hand is at the pointer in every picture of a drag, its lines with it', async () => {
    await arrange(drag);
    const stops = [[1464, 430], [1464, 600], [1300, 632], [1386, 536]];
    await drag.mouse.move(...await ringOf(drag, 4));
    await drag.mouse.down();
    for (const [i, to] of stops.entries()) {
      await drag.mouse.move(...await windowOf(drag, to), { steps: 8 });
      await drag.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await at(drag, 4, to, 'Landing CI at stop ' + (i + 1));
      await shoot(drag, 'drag-' + (i + 1));
    }
    await drop(drag);
  });
}
