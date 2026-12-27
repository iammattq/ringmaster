// The board's own page at 390, to lay the app's pictures beside (T1043). On the PC, with board/dist built (beside.sh):
//   node ios/tools/beside.mjs              the app's sample on the page, in the states frames.txt names: <name>-<light|dark>.png
//   node ios/tools/beside.mjs study        the same with one study in For you as well, opened there
//   node ios/tools/beside.mjs live <dir>   what push.sh studies brought back: that project on the real server, after the app's answers
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../.."), { chromium } = createRequire(`${root}/board/package.json`)("playwright-core");
const [mode, from] = process.argv.slice(2), live = mode === "live", only = new RegExp(process.env.ONLY ?? "."), out = process.env.HEAVY_OUT, dir = fs.mkdtempSync(path.join(os.tmpdir(), "beside-")), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_|CODEX_|ANTHROPIC_|XDG_)/.test(k)));
let run;
if (live) {
  for (const d of ["Trailhead", "previews"]) fs.cpSync(path.join(from, d), `${dir}/${d}`, { recursive: true });
  fs.writeFileSync(`${dir}/machine.json`, JSON.stringify({ designer: "Sam", computer: "studio", projects: [`${dir}/Trailhead`], previewsDir: `${dir}/previews` }));
  run = ["core/board/server.mjs", { RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: `${dir}/state`, RINGMASTER_STATE_ROOT: `${dir}/state`, RINGMASTER_NOTIFY: "off", HOME: `${dir}/home`, RINGMASTER_IDEAS_DIR: `${dir}/ideas`, RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_CLAUDE: "/bin/false", RINGMASTER_BOARD_PORT: "0", RINGMASTER_BOARD_DIST: `${root}/board/dist` }];
} else {
  const s = JSON.parse(fs.readFileSync(`${root}/ios/Ringmaster/Sample/sample-state.json`, "utf8"));
  if (mode === "study") { // as the app's `-study look` (SampleSource.swift)
    const link = "https://example.com/report-photo", title = "A report with a photo";
    s.queue.look.unshift({ id: "L-21", title, what: "A hiker can put one photo on a report. It fades with it.", link, study: true }); s.ideas.find((i) => i.id === "Q9").prototype = { look: "L-21", study: "report-photo", title, url: link };
  }
  fs.writeFileSync(`${dir}/state.json`, JSON.stringify({ ...s, recordedAt: s.at }));
  run = ["board/e2e/fixture-server.mjs", { FIXTURE_STATE: `${dir}/state.json` }];
}
const server = spawn(process.execPath, [path.join(root, run[0])], { env: { ...env, ...run[1] }, stdio: ["ignore", "pipe", "inherit"] });
const base = await new Promise((done, failed) => { let said = ""; server.stdout.on("data", (d) => { said += d; const port = /localhost:(\d+)|127\.0\.0\.1:(\d+)|^(\d+)/m.exec(said); if (port) done(`http://localhost:${port[1] ?? port[2] ?? port[3]}/`); }); server.once("exit", () => failed(new Error(`no board: ${said}`))); });
const b = await chromium.launch({ executablePath: ["/usr/bin/chromium", "/usr/bin/chromium-browser"].find((f) => fs.existsSync(f)), headless: true });

const press = async (l) => { await l.tap(); await pause(500); };
const toList = (p) => press(p.locator("[data-pills] button").first()), list = (p) => p.locator("[data-pane=ideas]").last();
const open = async (p) => { const t = p.locator("[data-answer-toggle]").first(); if (await t.getAttribute("aria-expanded") !== "true") await press(t); };
const SAMPLE = { // a list opens from a chat with nothing new: opening one reads it
  "answers-list": ["Q9", open],
  "answers-refine": ["Q9", async (p) => { await open(p); await press(p.locator("[data-answer-list] [data-verdict]", { hasText: "Refine" }).first()); }],
  "guide-queue": ["Q9", async (p) => press(p.getByRole("button", { name: "Top of reply" }))],
  "guide-cards": ["Q11", open],
  "made-now": ["Q14", async () => {}],
  unread: ["Q9", async (p) => { await toList(p); await press(p.locator("[data-unread-only]")); }],
  rename: ["Q14", async (p) => { await press(p.locator("[data-chat-more]").first()); await press(p.locator("[role=menuitem][data-rename]").first()); }],
  "search-message": ["Q9", async (p) => { await toList(p); await list(p).getByRole("searchbox").fill("battery"); await pause(700); }],
  "search-opened": ["Q9", async (p) => { await toList(p); await list(p).getByRole("searchbox").fill("battery"); await pause(700); await press(list(p).locator('li[data-id="Q14"]').getByRole("button").first()); await pause(900); }],
};
const STUDY = { "foryou-study-sheet": ["Q9", async (p) => {
  const front = p.locator('.fy-deck-card[data-depth="0"]'), its = "A report with a photo";
  await toList(p); await press(p.locator(".fy-bar"));
  for (let i = 0; i < 9 && !(await front.innerText()).includes(its); i++) { await p.keyboard.press("ArrowDown"); await pause(400); }
  await press(front.getByText(its).first()); await p.getByRole("dialog").filter({ hasText: its }).last().waitFor(); await pause(700);
}] };
const LIVE = { "live-chat": ["Q1", async () => {}], "live-list": ["Q1", open], "live-unread": ["Q1", async (p) => { await toList(p); }] };
let bad = 0;
const shoot = async (name, look, [idea, act]) => {
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: look, isMobile: true, hasTouch: true, reducedMotion: "reduce" }), p = await c.newPage(); p.setDefaultTimeout(8000);
  try {
    await p.goto(`${base}?mode=${look}&tab=idea&idea=${idea}`); await p.locator("#rm-startup").waitFor({ state: "detached" }); await p.evaluate(() => document.fonts.ready); await pause(900);
    if (await p.locator("[data-guide-close]").count()) await press(p.locator("[data-guide-close]"));
    await act(p); console.log(`ok: ${name}-${look}`);
    if (live && look === "dark") console.log((await p.locator("body").innerText()).split("\n").filter(Boolean).join(" | ").slice(0, 2500));
  } catch (e) { bad = 1; console.log(`FAILED: ${name}-${look}: ${e.message.split("\n").slice(0, 3).join(" ")}`); }
  await p.screenshot({ path: `${out}/${name}-${look}.png` }); await c.close();
};
const left = Object.entries({ live: LIVE, study: STUDY }[mode] ?? SAMPLE).filter(([n]) => only.test(n)).flatMap(([n, s]) => ["light", "dark"].map((l) => [n, l, s]));
// opening Q14 reads it on the one board they all share, so what does that waits until the others are taken: Unread counts it
const reads = ([n, , [idea]]) => idea === "Q14" || n === "search-opened";
for (const some of [left.filter((x) => !reads(x)), left.filter(reads)]) await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = some.shift());) await shoot(...x); }));
await b.close(); server.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(bad);
