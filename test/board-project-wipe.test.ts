// T260: switching projects wipes the board under the bar out at 45°, shows the launch loop's ring only when the new
// board is slow, and wipes the new one in. The state is ProjectWipe.tsx's pure steps; the wiring is checked in source.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { named, sameProject } from "../board/src/api";
import { bandMask, boardMask, leg, LOADER_MIN_MS, loaderLeft, onEnd, onInput, startWipe, WIPE_MS, type WipeInput, type WipeState } from "../board/src/ly1/ProjectWipe";

const src = (f: string) => fs.readFileSync(new URL(`../board/src/${f}`, import.meta.url), "utf8");
type S = { project: { name: string }; v?: number };
const st = (name: string, v = 0): S => ({ project: { name }, v });
const at = (live: S, switching: string | null, now = 0): WipeInput<S> => ({ live, switching, now });
/** Runs inputs through onInput, as the hook does on each render. */
const feed = (w: WipeState<S>, ...ins: WipeInput<S>[]) => ins.reduce(onInput, w);

describe("a switch's steps (T260)", () => {
  const old = st("ringmaster"), neu = st("sample-game");
  it("idle follows the live board; a pick starts the wipe-out with the old board held", () => {
    const w0 = startWipe(old);
    const upd = st("ringmaster", 1);
    expect(onInput(w0, at(upd, null)).shown).toBe(upd);
    expect(onInput(w0, at(old, null))).toBe(w0); // nothing new: the same object (the hook runs it in render)
    const w = onInput(w0, at(old, "sample-game"));
    expect(w).toMatchObject({ phase: "out", shown: old });
  });
  it("a fast switch: the new board arrives mid wipe-out, stays held off until the wipe-out ends, then wipes in, no loader", () => {
    let w = feed(startWipe(old), at(old, "sample-game"), at(neu, null));
    expect(w).toMatchObject({ phase: "out", shown: old });
    w = onEnd(w, at(neu, null, 400));
    expect(w).toMatchObject({ phase: "in", shown: neu, loaderAt: null });
    w = onEnd(w, at(neu, null, 900));
    expect(w).toMatchObject({ phase: "idle", shown: neu });
  });
  it("a slow switch: the loader shows when the wipe-out ends, and stays its least time once the board is there", () => {
    let w = feed(startWipe(old), at(old, "sample-game"));
    w = onEnd(w, at(old, "sample-game", 460));
    expect(w).toMatchObject({ phase: "loader", loaderAt: 460, shown: old });
    // the board arrives 1 s into the loader: it waits out the least time
    w = onInput(w, at(neu, null, 1460));
    expect(w.phase).toBe("loader");
    expect(loaderLeft(w, 1460)).toBe(LOADER_MIN_MS - 1000);
    w = onInput(w, at(neu, null, 460 + LOADER_MIN_MS));
    expect(w).toMatchObject({ phase: "in", shown: neu });
    // arriving after the least time: in at once
    let v = onEnd(feed(startWipe(old), at(old, "sample-game")), at(old, "sample-game", 460));
    v = onInput(v, at(neu, null, 460 + LOADER_MIN_MS + 2000));
    expect(v.phase).toBe("in");
    expect(LOADER_MIN_MS).toBe(1500);
  });
  it("a second pick retargets: mid wipe-out it runs on to the newest; mid wipe-in it turns back and waits for the newest", () => {
    const third = st("sample-lab");
    // mid wipe-out: the first's board lands, then a second pick: still out, ends on the loader until the newest is there
    let w = feed(startWipe(old), at(old, "sample-game"), at(neu, null), at(neu, "sample-lab"));
    expect(w.phase).toBe("out");
    w = onEnd(w, at(neu, "sample-lab", 460));
    expect(w.phase).toBe("loader");
    w = onInput(w, at(third, null, 460 + LOADER_MIN_MS));
    expect(w).toMatchObject({ phase: "in", shown: third });
    // mid wipe-in: a pick turns it back, then the next board comes in (straight away when it's there by then)
    w = onInput(w, at(third, "ringmaster", 2100));
    expect(w).toMatchObject({ phase: "retreat", shown: third });
    w = onInput(w, at(old, null, 2200));
    expect(w.phase).toBe("retreat");
    w = onEnd(w, at(old, null, 2300));
    expect(w).toMatchObject({ phase: "in", shown: old });
    // a pick back to the board coming in: it comes in again from where it is
    let r = feed(startWipe(old), at(old, "sample-game"), at(neu, null));
    r = onEnd(r, at(neu, null, 460));
    r = feed(r, at(neu, "ringmaster", 500), at(neu, null, 520));
    expect(r).toMatchObject({ phase: "in", shown: neu });
    // no queue: an older pick's board never comes in once a newer pick is on its way
    expect(leg("retreat")).toEqual({ mode: "in", to: 0 });
  });
  it("a slow switch's wipe-in turned back keeps its loader: the same start, so the least time isn't owed again", () => {
    let w = onEnd(feed(startWipe(old), at(old, "sample-game")), at(old, "sample-game", 460));
    w = onInput(w, at(neu, null, 460 + LOADER_MIN_MS));
    expect(w).toMatchObject({ phase: "in", loaderAt: 460 });
    // a pick mid wipe-in: it turns back, and the loader's start goes with it
    w = onInput(w, at(neu, "sample-lab", 2100));
    expect(w).toMatchObject({ phase: "retreat", loaderAt: 460 });
    w = onEnd(w, at(neu, "sample-lab", 2300));
    expect(w).toMatchObject({ phase: "loader", loaderAt: 460 });
    expect(loaderLeft(w, 2300)).toBe(0);
    // the newest board arrives: in at once, no second 1.5 s
    w = onInput(w, at(st("sample-lab"), null, 2400));
    expect(w.phase).toBe("in");
    // and the loader stays mounted (one element, its loop running on) through in and retreat when it was up
    const wipe = src("ly1/ProjectWipe.tsx");
    expect(wipe).toMatch(/\(phase === 'loader' \|\| \(\(phase === 'in' \|\| phase === 'retreat'\) && hadLoader\.current\)\)/);
    expect(wipe).toMatch(/phase === 'in' \|\| phase === 'retreat' \? boardMask\('out', v\)/);
  });
  it("a refused switch: mid wipe-out the old board wipes back; from the loader it wipes in again; the switcher goes back", () => {
    let w = feed(startWipe(old), at(old, "nope"), at(old, null));
    expect(w).toMatchObject({ phase: "back", shown: old });
    expect(leg("back")).toEqual({ mode: "out", to: 0 });
    expect(onEnd(w, at(old, null))).toMatchObject({ phase: "idle", shown: old });
    let v = onEnd(feed(startWipe(old), at(old, "nope")), at(old, "nope", 460));
    v = onInput(v, at(old, null, 460 + LOADER_MIN_MS));
    expect(v).toMatchObject({ phase: "in", shown: old });
    // api.ts: a refusal drops the target, so the bar's name is the board's again
    const api = src("api.ts");
    expect(api).toMatch(/const back = \(why: string\) => \{\s*setTarget\(null\);/);
    expect(src("ly1/Board.tsx")).toMatch(/const heading = board\.switching \|\| liveState\.project\.name;/);
  });
  it("Reduce Motion: no wipe, no blur, a quick cross-fade each way; the loader is the still ring", () => {
    const wipe = src("ly1/ProjectWipe.tsx");
    expect(wipe).toMatch(/const ms = reduce \? FADE_MS : WIPE_MS;/);
    expect(wipe).toMatch(/s\.opacity = String\(m === 'out' \? 1 - v : v\);/);
    expect(wipe).toMatch(/on && !reduce && phase !== 'loader'/);
    expect(wipe).toMatch(/<RingLoader still=\{reduce\} \/>/);
  });
});

describe("the wipe's look (T260)", () => {
  it("one diagonal, top-left to bottom-right, both ways, with a 12% feathered band; about 620 ms each", () => {
    expect(WIPE_MS).toBe(620);
    // out: at 0 the board is whole (all past the edge), at 1 all gone
    expect(boardMask("out", 0)).toBe("linear-gradient(135deg, transparent -12%, #000 0%)");
    expect(boardMask("out", 1)).toBe("linear-gradient(135deg, transparent 100%, #000 112%)");
    // in: the same way; at 0 nothing, at 1 the whole board
    expect(boardMask("in", 0)).toBe("linear-gradient(135deg, #000 -12%, transparent 0%)");
    expect(boardMask("in", 1)).toBe("linear-gradient(135deg, #000 100%, transparent 112%)");
    expect(bandMask(0.5)).toBe("linear-gradient(135deg, transparent 44%, #000 50%, transparent 56%)");
  });
  it("the bar never moves: only what's under it is in the wipe, on desktop and the phone", () => {
    const board = src("ly1/Board.tsx");
    const desk = board.slice(board.indexOf("// the page scrolls as one (D242)"), board.indexOf("/** A member who is operating"));
    expect(desk.indexOf("</header>")).toBeLessThan(desk.indexOf("<ProjectWipe"));
    const phone = board.slice(board.indexOf("function Phone("));
    expect(phone.indexOf("</header>")).toBeLessThan(phone.indexOf("<ProjectWipe"));
    expect(phone).toMatch(/current=\{heading\}/);
    expect(board).toMatch(/<Switcher current=\{heading\}/);
  });
});

describe("api.ts's switching (T260)", () => {
  const api = src("api.ts");
  it("set at the pick, cleared when its board is the state, and a pick back to the board shown drops the first's reply", () => {
    expect(api).toMatch(/if \(sameProject\(want, nameRef\.current, defaultName\)\) \{ asked\+\+; setTarget\(null\); return; \}\s*setTarget\(named\(want, defaultName\)\);/);
    expect(api).toMatch(/setState\(s\);\s*setTarget\(null\);/);
    expect(api).toMatch(/switching: target \}/);
  });
  it("Back or Forward to the bare address (no ?project=) names the default project at once, by the name it showed there", () => {
    // '' is the bare address: once the page has shown the default there, it's that project's name, not ''
    expect(named("", "sample-app")).toBe("sample-app");
    expect(named("sample-site", "sample-app")).toBe("sample-site");
    // the page never saw the bare address (it can't Back to one then): '' stays, and the bar keeps the live name
    expect(named("", null)).toBe("");
    // the bare address and the default's own name are the same project: no switch between them
    expect(sameProject("", "sample-app", "sample-app")).toBe(true);
    expect(sameProject("sample-app", "", "sample-app")).toBe(true);
    expect(sameProject("", "sample-site", "sample-app")).toBe(false);
    // the name is learnt from the bare address's first board, in the live page and the preview
    const api = src("api.ts");
    expect(api.match(/if \(!name\) defaultName = s\.project\.name/g)).toHaveLength(2);
  });
  it("no capture hook ships: the loader's loop runs on the clock alone", () => {
    expect(src("ly1/RingLoader.tsx")).not.toMatch(/rmWipeAt|window/);
  });
});
