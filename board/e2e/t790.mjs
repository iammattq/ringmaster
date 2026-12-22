// Run from board/ after pnpm build. Exercise the real board over its fixture socket.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';

const out = process.env.HEAVY_OUT;
const sample = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
sample.project.name = 'sample-app';
const ago = minutes => new Date(Date.parse(sample.recordedAt) - minutes * 60000).toISOString();
const cards = ['Compare board layouts', 'Inventory project specs', 'Assign team members', 'Build the Flow view']
  .map((text,i) => ({ id: 'T' + (779 + i), text, at: ago(2 + i * 3) }));
sample.progress = { started: cards, stages: {}, members: {} };
sample.holders = {};
for (const [i,c] of cards.entries()) {
  const who = 'eng' + (i + 1);
  sample.progress.stages[c.id] = { stage: 'building', who };
  sample.progress.members[who] = [c.id];
  sample.holders[c.id] = { kind: 'member', who, lead: who + ' building', at: c.at };
}
sample.landing = 'Landing paused: release freeze';
sample.inReview = [{ id: 'T771', text: 'Resolve old names on holds' }];
sample.progress.stages.T771 = { stage: 'review' };
const file = out + '/fixture.json';
fs.writeFileSync(file, JSON.stringify(sample));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
// The socket remains a controllable sample board. Give the real history
// endpoint its own project with the same ids and no access to host records.
const scratch = fs.mkdtempSync(os.tmpdir() + '/flow-board-');
const root = scratch + '/sample-app';
Object.assign(process.env, {
  RINGMASTER_STATE_ROOT:scratch + '/state', RINGMASTER_CONFIG:scratch + '/machine.json',
  RINGMASTER_HARNESS:scratch + '/h', RINGMASTER_PROJECT:scratch + '/none',
});
fs.mkdirSync(root + '/.ringmaster/metrics',{recursive:true});
fs.writeFileSync(root + '/.ringmaster/config.json',JSON.stringify({name:'sample-app'}));
fs.writeFileSync(process.env.RINGMASTER_CONFIG,JSON.stringify({projects:[root]}));
fs.writeFileSync(root + '/.ringmaster/metrics/events.jsonl',['T779','T780'].map(code =>
  JSON.stringify({code,kind:'back',why:'designer',at:new Date(Date.now()-120000).toISOString()})).join('\n')+'\n');
const { start } = await import('../../core/board/server.mjs');
const board = await start({ port:0, dist:scratch + '/dist', senders:[], readOnly:true });
const browser = await chromium.launch({ executablePath });
try {
  for (const width of [1440,390]) {
    const phone = width === 390, height = phone ? 844 : 900;
    const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: true, colorScheme: 'dark' });
    p.on('pageerror', e => console.error(e));
    let feed;
    await p.route('**/api/flow*', async r => {
      const response = await p.request.get('http://127.0.0.1:' + board.port + '/api/flow' + new URL(r.request().url()).search);
      assert.equal(response.status(),200);
      feed = await response.json();
      await r.fulfill({ response });
    });
    let live;
    await p.routeWebSocket('**/api/live*', socket => {
      live = socket;
      socket.connectToServer();
    });
    await p.goto(url + '/?mode=dark', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    const toggle = p.locator('[data-flow-switch]');
    const shot = name => p.screenshot({ path: out + '/' + name + '-' + width + '-after.png' });
    if (process.argv.includes("--before")) {
      await p.waitForSelector("[data-view-switch]");
      await p.screenshot({path:out+"/switch-"+width+"-before.png"});
      await p.close();
      continue;
    }
    await toggle.waitFor();
    await shot('switch');
    const switchTop = (await toggle.boundingBox()).y;
    await toggle.click();
    await p.waitForSelector('.train');
    await p.waitForTimeout(950);
    assert.equal(feed.cards.T779.backs[0].why,'designer');
    const floating = p.locator('[data-stack="floating"] .fy-bar');
    const checkBar = async (selectors = '.flow-camera, .flow-scale, .flow-panel') => {
      const bar = await floating.boundingBox();
      assert.ok(bar && bar.y + bar.height <= height);
      for (const selector of selectors.split(', ')) {
        const boxes = await p.locator(selector).all();
        assert.ok(boxes.length, 'missing ' + selector);
        for (const box of boxes) {
          const rect = await box.boundingBox();
          assert.ok(rect.y + rect.height <= bar.y || rect.x >= bar.x + bar.width, 'For you overlaps ' + selector);
        }
      }
    };
    assert.equal(await p.locator('.flow-map + .flow-status').innerText(),sample.landing);
    await checkBar(phone ? '.flow-camera, .flow-scale, [data-station="2"] .ring, [data-station="2"] .caption, .rail.branch'
      : '.flow-camera, .flow-scale, .stop .ring, .rail, [data-station="7"] .caption, .flow-map + .flow-status');
    assert.ok(Math.abs((await toggle.boundingBox()).y-switchTop)<2,'switch moved');
    await shot("send-back");
    await p.waitForTimeout(950);
    await shot("moving");
    await p.waitForTimeout(4000);
    await shot('rest');
    assert.equal(await p.locator('[data-station]').count(), 9);
    assert.equal(await p.locator('.train').count(), 4);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
    await p.evaluate(() => {
      window.panelErrors = [];
      const inspect = () => {
        const panel = document.querySelector('.flow-panel');
        if (panel) {
          const style = getComputedStyle(panel);
          const detail = document.querySelector('.flow-map > svg').style.getPropertyValue('--detail');
          if (style.opacity !== '1' || !style.backgroundColor.startsWith('rgb(') || detail !== '1')
            window.panelErrors.push([style.opacity,style.backgroundColor,detail]);
        }
        requestAnimationFrame(inspect);
      };
      inspect();
    });
    const cdp = await p.context().newCDPSession(p);
    const record = async (name, act) => {
      const frames = [];
      const read = ({data,sessionId,metadata}) => {
        frames.push({ image: Buffer.from(data,'base64'), at: metadata.timestamp });
        void cdp.send('Page.screencastFrameAck',{sessionId});
      };
      cdp.on('Page.screencastFrame',read);
      await cdp.send('Page.startScreencast',{format:'jpeg',quality:94,everyNthFrame:1});
      await p.waitForTimeout(100);
      await act();
      await cdp.send('Page.stopScreencast');
      cdp.off('Page.screencastFrame',read);
      const file = out + '/' + name + '-' + width;
      fs.writeFileSync(file+'.json',JSON.stringify(frames.map(f=>f.at)));
      console.log(name,width,frames.length,'painted frames');
      execFileSync('ffmpeg',['-loglevel','error','-y','-f','image2pipe','-framerate','60','-i','-','-c:v','libx264','-crf','15','-pix_fmt','yuv420p',file+'.mp4'],{input:Buffer.concat(frames.map(f=>f.image))});
    };
    const level = async want => {
      await p.waitForTimeout(440);
      assert.equal(await p.locator('.flow-map').getAttribute('data-level'),String(want));
    };
    const press = async (key,n) => {
      const b = p.getByRole('button',{name:key,exact:true});
      if (phone) await b.tap(); else await b.click();
      await level(n);
    };
    await record('buttons',async () => {
      await press('Zoom in',1);
      if (phone) {
        await checkBar('[data-station="2"] .ring');
        // T815: a card's chip rides its lane, clear of the bar or faded out
        await p.waitForTimeout(250);
        const bar = await p.locator('.fy-bar').boundingBox();
        const chips = await p.locator('.lane-chip').evaluateAll(l => l.map(e => { const r = e.querySelector('.ticket').getBoundingClientRect(); return { x: r.left, bottom: r.bottom, shown: +getComputedStyle(e).opacity }; }));
        assert.ok(chips.some(c => c.bottom > bar.y), 'no chip as low as the bar: nothing checked');
        assert.deepEqual(chips.filter(c => c.shown && c.bottom > bar.y && c.x < bar.x + bar.width), [], 'For you overlaps a chip');
      }
      await shot('items');
      await press('Zoom in',2);
      if (phone) {
        await checkBar();
        await checkBar('[data-station="1"] .ring, [data-station="2"] .ring, .rail.branch');
      }
      await shot('details');
      assert.equal(await p.locator('.flow-panel article').count(),4);
      await press('Zoom out',1);
      await press('Zoom out',0);
    });
    if (phone) {
      await press('Zoom in',1);
      await press('Zoom in',2);
      // Keep the same selection through a keyboard-sized resize. At 220px
      // the floating bar starts above the map, so there is no usable gap.
      for (const short of [260,220]) {
        await p.setViewportSize({ width, height:short });
        await level(2);
        const top = await p.locator('.flow-map > svg').evaluate(el => el.getBoundingClientRect().top);
        const bottom = (await floating.boundingBox()).y;
        const ring = await p.locator('[data-station="1"] .ring').boundingBox();
        const center = ring.y + ring.height/2;
        assert.ok(center >= top - 1 && center <= Math.max(top,bottom) + 1, 'Building outside visible map');
        assert.equal(await p.locator('.flow-panel h2').innerText(),'Building');
        if (short === 260) {
          await checkBar('.flow-panel header, [data-station="1"] .ring');
          await shot('details-short');
        }
        else assert.ok(bottom < top, 'expected no room above For you');
      }
      await p.setViewportSize({ width, height });
      await level(2);
      await checkBar();
      await press('Home',0);
    }
    await record('home',async () => {
      await press('Zoom in',1);
      await press('Zoom in',2);
      await press('Home',0);
    });
    const center = async () => {
      const r = await p.locator('.flow-map > svg').boundingBox();
      return [r.x + r.width * (phone ? 86/390 : .4),r.y + r.height * (phone ? .29 : .25)];
    };
    await p.evaluate(() => scrollTo(0,80));
    await p.mouse.move(...await center());
    await p.mouse.wheel(0,-120);
    await level(0);
    assert.equal(await p.evaluate(() => scrollY),0);
    await record('wheel',async () => {
      await p.keyboard.down('Control');
      await p.mouse.move(...await center());
      for (const n of [1,2,1,0]) {
        const inward = n === 2 || (n === 1 && !(await p.locator(".flow-panel").count()));
        for (let i=0;i<8;i++) await p.mouse.wheel(0, inward ? -6 : 6);
        await level(n);
      }
    });
    await p.keyboard.up('Control');
    // T797: the mouse left over a chip by the wheel would show its peek, and a finger would land on it
    await p.mouse.move(0,0);
    await record('pinch',async () => {
      const [x,y] = await center();
      for (const n of [1,2,1,0]) {
        const spread = n === 2 || n === 1 && !(await p.locator('.flow-panel').count());
        for (let step=0;step<=16;step++) {
          const d = spread ? 30 + 1.5*step : 54 - 1.5*step;
          await cdp.send('Input.dispatchTouchEvent',{type:step?'touchMove':'touchStart',touchPoints:[{x:x-d,y,id:1},{x:x+d,y,id:2}]});
        }
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await level(n);
      }
    });
    await p.locator('.flow-scale').click();
    await p.waitForTimeout(4200);
    await shot('ten');
    assert.equal(await p.locator('.train').count(),10);
    await p.locator('.flow-scale').click();
    if (phone) {
      await p.evaluate(() => scrollTo(0,document.body.scrollHeight));
      await p.waitForTimeout(200);
      await record('scrolled',async () => {
        await p.locator('[data-station="5"] .ring').tap();
        await level(1);
        await press('Zoom in',2);
        assert.equal(await p.locator('.flow-panel h2').innerText(),'Ready');
        await shot('scrolled');
        await press('Home',0);
      });
      await p.evaluate(() => scrollTo(0,0));
    }
    const fps = await p.evaluate(async () => {
      const times = [];
      const measure = t => {
        times.push(t);
        if (times.length < 121) requestAnimationFrame(measure);
      };
      requestAnimationFrame(measure);
      for (const key of ['Zoom in','Zoom in','Zoom out','Home']) {
        document.querySelector('button[aria-label="'+key+'"]').click();
        await new Promise(r=>setTimeout(r,550));
      }
      return (times.length-1)*1000/(times.at(-1)-times[0]);
    });
    console.log(width,'zoom rAF',fps);
    // A push while zoomed must move the card without resetting the camera.
    await press('Zoom in',1);
    const updated = await (await p.request.get(url + '/api/state')).json();
    updated.at = new Date(Date.now()+1000).toISOString();
    updated.progress.stages.T771 = { stage:'checks' };
    live.send(JSON.stringify({ type:'state', state:updated }));
    await p.waitForSelector('.flow-transfers text', { state:'attached', timeout:3000 });
    await level(1);
    assert.equal(await p.locator('[data-station="3"] .count').textContent(),'1');
    await press('Home',0);
    assert.deepEqual(await p.evaluate(() => window.panelErrors),[]);
    await p.emulateMedia({ reducedMotion:'reduce' });
    await p.waitForTimeout(100);
    for (let i=0; i<9; i++) {
      const ring = p.locator('[data-station="'+i+'"] .ring');
      await ring.scrollIntoViewIfNeeded();
      await ring.evaluate(el => el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
      // Prod's click opens its panel (T824)
      if (i < 8) {
        await p.waitForSelector('.flow-map[data-level="1"]');
        await p.locator('button[aria-label="Zoom in"]').click();
      }
      await p.waitForSelector('.flow-map[data-level="2"]');
      assert.equal(await p.locator('.flow-panel h2').innerText(), ['Queued','Building','Review','PR checks','Landing CI','Ready','Release','Deploy','Prod'][i]);
      assert.equal(await p.locator('.flow-map > svg').evaluate(s=>s.style.getPropertyValue('--detail')),'1');
      await p.locator('button[aria-label="Home"]').click();
      await p.waitForSelector('.flow-map[data-level="0"]');
    }
    await p.evaluate(() => scrollTo(0,0));
    await press('Zoom in',1);
    if (phone) await p.evaluate(() => scrollTo(0,180));
    await toggle.click();
    assert.equal(await p.locator('.rm-flow').isVisible(), false);
    if (phone) {
      assert.equal(await p.evaluate(() => scrollY),0);
      await shot('return');
    }
    await toggle.click();
    await level(1);
    if (phone) assert.equal(await p.evaluate(() => scrollY),180);
    await p.close();
  }
} finally {
  await browser.close();
  server.kill();
  await board.close();
  fs.rmSync(scratch,{recursive:true,force:true});
}
