// T380 (L-T377b): the site's opening and its phone hero. The opening runs on a first visit only: OPENING_SCRIPT (run in
// <head> before the first paint) marks <html> with .intro and sets the seen cookie; a later visit, or Reduce Motion,
// gets no .intro and the page shows settled. Round 2 (L-T380s) paced it to the storyboard the designer picked: the ring
// drawn by 2.7 s and held, the word mark, the copy line by line, then the Claude strip and the board (globals.css);
// test/t380-opening-run.test.ts has its turns and skips. On the phone the board is the screen, with one streaming
// terminal glimpsed behind it.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import vm from "node:vm";
import { BEATS, COPY_BEATS, HOLD_MS, INTRO_MS, OPENING_MS, OPENING_SCRIPT, SEEN_COOKIE, STAGE_AT, STAGE_BEATS, STAGE_MS } from "../site/app/ring-intro";
import { canAsk, MEMBERS, type Member } from "../site/app/heroScript";

const css = fs.readFileSync(new URL("../site/app/globals.css", import.meta.url), "utf8");
const phone = css.slice(css.indexOf("@media (max-width: 640px)"));

/** OPENING_SCRIPT run against a stand-in page: its cookie jar, query and media settings. */
function load({ cookie = "", search = "", reduce = false, dark = false } = {}) {
  const classes = new Set<string>();
  const set: string[] = [];
  const document = {
    documentElement: { classList: { add: (c: string) => classes.add(c), toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)), contains: (c: string) => classes.has(c) } },
    get cookie() { return cookie; },
    set cookie(v: string) { set.push(v); },
  };
  const matchMedia = (q: string) => ({ matches: q.includes("reduced-motion") ? reduce : dark, addEventListener() {} });
  vm.runInNewContext(OPENING_SCRIPT, { document, matchMedia, location: { search }, URLSearchParams });
  return { classes, set };
}

describe("the opening, first visit only", () => {
  it("plays on a first visit and sets the seen cookie, first-party for a year", () => {
    const { classes, set } = load();
    expect(classes.has("intro")).toBe(true);
    expect(set).toEqual([`${SEEN_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax`]);
  });

  it("shows the page settled once the cookie is there, among others", () => {
    for (const cookie of [`${SEEN_COOKIE}=1`, `a=b; ${SEEN_COOKIE}=1`, `${SEEN_COOKIE}=1; c=d`]) {
      const { classes, set } = load({ cookie });
      expect(classes.has("intro"), cookie).toBe(false);
      expect(set).toEqual([]);
    }
    expect(load({ cookie: `x${SEEN_COOKIE}=1` }).classes.has("intro")).toBe(true);
  });

  it("shows it settled under Reduce Motion, and sets no cookie", () => {
    const { classes, set } = load({ reduce: true });
    expect(classes.has("intro")).toBe(false);
    expect(set).toEqual([]);
  });

  it("plays again on ?opening=1, for a second look", () => {
    expect(load({ cookie: `${SEEN_COOKIE}=1`, search: "?opening=1" }).classes.has("intro")).toBe(true);
    expect(load({ cookie: `${SEEN_COOKIE}=1`, search: "?opening=1", reduce: true }).classes.has("intro")).toBe(false);
  });

  it("still sets dark mode: ?theme wins, else the viewer's setting", () => {
    expect(load({ dark: true }).classes.has("dark")).toBe(true);
    expect(load({ dark: true, search: "?theme=light" }).classes.has("dark")).toBe(false);
    expect(load({ search: "?theme=dark" }).classes.has("dark")).toBe(true);
  });
});

describe("the opening's order, the storyboard's timeline", () => {
  const on = (state: string, sel: string) => `.intro .hero:has([data-intro][data-state="${state}"]) ${sel} { animation: `;
  it("holds on the logo 600 ms, then the word mark, the copy line by line, then the stage: 8 s in all", () => {
    expect(INTRO_MS + HOLD_MS).toBe(COPY_BEATS.markrow[0]);
    expect(COPY_BEATS).toEqual({ markrow: [3300, 700], h1: [4200, 700], sub: [5000, 600], install: [5700, 600] });
    expect([STAGE_AT, STAGE_MS, OPENING_MS]).toEqual([6500, 1500, 8000]);
    expect(STAGE_BEATS).toEqual({ strip: [0, 600], board: [700, 800] });
    expect(STAGE_BEATS.board[0] + STAGE_BEATS.board[1]).toBe(STAGE_MS);
  });

  it("lets each beat land before the next starts", () => {
    const beats = [[BEATS.ride, INTRO_MS - BEATS.ride], ...Object.values(COPY_BEATS), ...Object.values(STAGE_BEATS).map(([a, l]) => [STAGE_AT + a, l])];
    for (let i = 1; i < beats.length; i++) expect(beats[i][0], `beat ${i}`).toBeGreaterThanOrEqual(beats[i - 1][0] + beats[i - 1][1]);
  });

  it("fades the word mark and the copy at their times while the ring plays, levain's ease-out, the stage hidden", () => {
    const sel = { markrow: ".lockup > .markrow", h1: ".lockup > h1", sub: ".lockup > .sub", install: ".lockup > :is(.install, .small)" };
    for (const [k, [at, len]] of Object.entries(COPY_BEATS)) expect(css).toContain(`${on("playing", sel[k as keyof typeof sel])}fade-in ${len}ms var(--ease-out) ${at}ms both; }`);
    expect(css).toContain('.intro .hero:has([data-intro][data-state="playing"]) .lockup ~ .wrap { opacity: 0; }');
  });

  it("at the stage's turn, the Claude strip, then the board rising 16 px (translate, so its centring holds)", () => {
    expect(css).toContain(`${on("stage", ".stage .term")}fade-in ${STAGE_BEATS.strip[1]}ms var(--ease-out) both; }`);
    expect(css).toContain(`${on("stage", ":is(.stage .win, .stage-cap)")}opening-rise ${STAGE_BEATS.board[1]}ms var(--ease-out) ${STAGE_BEATS.board[0]}ms both; }`);
    expect(css).toMatch(/@keyframes opening-rise \{ from \{ opacity: 0; translate: 0 16px; \} \}/);
  });

  it("shows everything anyway if the script never runs", () => {
    expect(css).toContain('.intro .hero:has([data-intro][data-state="wait"]) :is(.lockup > :not([data-intro]), .lockup ~ .wrap) { animation: opening-hold 2.5s; }');
    expect(css).toMatch(/@keyframes opening-hold \{ from, to \{ opacity: 0; \} \}/);
  });
});

describe("the phone hero", () => {
  it("is the board in the page's flow, with one terminal behind it showing only a strip", () => {
    expect(phone).toMatch(/\.t2, \.t3 \{ display: none; \}/);
    expect(phone).toMatch(/\.win \{ position: relative;[^}]*transform: none;/);
    // the glimpse is the stage's padding: a top margin on the board would collapse through the stage and hide it
    expect(phone).toMatch(/\.stage \{ height: auto; margin-top: 72px; padding-top: 92px; \}/);
    expect(phone).not.toMatch(/\.win \{[^}]*margin-top/);
  });

  it("asks only from the hidden members on the phone, so the glimpsed terminal keeps streaming; everyone on a wide screen", () => {
    const phoneHidden = (m: Member) => m !== "eng1";
    expect(MEMBERS.filter(m => canAsk(m, phoneHidden))).toEqual(["eng2", "eng3"]);
    expect(MEMBERS.filter(m => canAsk(m, () => false))).toEqual(MEMBERS);
  });
});

describe("the page scrolls freely past the stage (review 3, L-T380b: a scroll fight)", () => {
  it("nothing in the stage anchors the scroll: the streaming terminal lines would pull the page back a line each", () => {
    expect(css).toMatch(/\.stage \{ overflow-anchor: none; \}/);
  });
});
