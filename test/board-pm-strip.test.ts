// T137/T139: the PM's strip drawn alone. Its head holds the vitals and opens the PM's dialog; Restart PM shows at its
// right end only when offered (red, turning, with T76's rays: board.css) or while a restart runs, never otherwise; the
// lines carry their kind's icon, at most 5, newest first (T840). The strip is a
// recessed well (a hairline, a ground below the column's); the newest line's icon loops in its kind's way, in CSS alone.
// Reduced motion stills every loop (the global rule in board.css).
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import type { PmVitals } from "../core/types";
import { CI_QUEUE, PmStrip, pmLines, PM_KINDS } from "../board/src/ly1/PmLog";

const noop = () => {};
const draw = (pm: PmVitals | null, log = [{ at: new Date().toISOString(), text: "Reviewing T5", kind: "reviewing" as const }]) =>
  renderToStaticMarkup(createElement(PmStrip, { log, pm, onOpen: noop }));
const pm = (o: Partial<PmVitals> = {}): PmVitals => ({ state: "idle", since: Date.now() - 60_000, tokens: 100_000, cost: 2.5, ...o });
const css = fs.readFileSync(path.join(__dirname, "../board/src/ly1/board.css"), "utf8");

describe("the PM's strip", () => {
  it("is a quiet section named PM statuses: the head (PM, glyph, word, timer, ring; no cost, T625) as the dialog's button", () => {
    const h = draw(pm());
    expect(h).toMatch(/^<section class="pm-log" aria-label="PM statuses" data-pm-log/);
    expect(h).toMatch(/<button type="button" class="pm-open"[^>]*aria-haspopup="dialog"[^>]*aria-label="The PM is idle, for [^"]+"/);
    expect(h).toContain('<span class="pm-name">PM</span>');
    expect(h).toContain("data-pm-timer");
    expect(h).not.toContain("data-pm-cost");
    expect(h).not.toMatch(/>\$2\.50</);
    expect(h).toContain("this conversation has cost about $2.50");
  });
  it("is a recessed well (L-T137b): a hairline and a ground below the column's, in levain tokens, no shadow", () => {
    const rule = css.match(/\.rmb \.pm-log \{[^}]*\}/)![0];
    expect(rule).toMatch(/border: 1px solid var\(--rm-pm-rim\)/);
    expect(rule).toMatch(/background: var\(--rm-pm-well\)/);
    expect(rule).not.toMatch(/box-shadow/);
    expect(css).toMatch(/\.rmb \{ --rm-pm-well: var\(--color-surface-canvas\); --rm-pm-rim: var\(--color-border-subtle\); \}/);
    expect(css).toMatch(/html:not\(\.dark\) \.rmb \{ --rm-pm-well: color-mix\(in srgb, var\(--color-border-subtle\) 95%, var\(--color-text-emphasis\)\); --rm-pm-rim: var\(--color-border-default\); \}/);
  });
  it("icons: each eases in as its line mounts; only the newest (first, T840) line's loops, each kind its own, CSS only", () => {
    expect(css).toMatch(/\.rmb \.pm-kind \{ animation: rm-pm-in 200ms/);
    // T148: every 3 s, from the start (no delay), so the first move comes at once
    expect(css).toMatch(/\.pm-lines li:first-child \.pm-kind > \.lucide \{ animation: var\(--rm-pm-loop, none\) 3000ms [a-z-]+ infinite; \}/);
    for (const k of Object.keys(PM_KINDS)) expect(css).toMatch(new RegExp(`li\\[data-kind='${k}'\\][^{]*\\{ --rm-pm-loop: rm-pm-[a-z]+; \\}`));
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.rmb \*[^{]*\{ animation: none !important; \}/);
  });
  it("T148: each kind's icon has its colour from levain's tokens (no hex), the line's words keep theirs", () => {
    const tint: Record<string, string> = {
      merged: "var(--color-success-fg)", released: "var(--color-success-fg)", started: "var(--color-info-fg)", waiting: "var(--rm-amber)",
      back: "var(--color-spectrum-warm)", answered: "var(--color-spectrum-warm)", reviewing: "var(--color-spectrum-vivid)", other: "var(--color-text-faint)",
    };
    expect(Object.keys(tint).sort()).toEqual(Object.keys(PM_KINDS).sort());
    for (const [k, v] of Object.entries(tint)) {
      const rule = css.match(new RegExp(`[^}]*li\\[data-kind='${k}'\\][^{]*\\{ --rm-pm-tint: ([^;]+); \\}`));
      expect(rule?.[1], k).toBe(v);
    }
    expect(css).toMatch(/\.rmb \.pm-kind \{ color: var\(--rm-pm-tint, var\(--color-text-muted\)\); \}/);
    expect(css).not.toMatch(/--rm-pm-tint: #/);
    expect(css).not.toMatch(/\.pm-text \{[^}]*--rm-pm-tint/);
  });
  it("T148: each loop moves plainly: a turn, a squash, a shift of 3 px or more, a scale of 1.4 or a fade to 0.3", () => {
    const kf = (n: string) => css.match(new RegExp(`@keyframes ${n} \\{([^\\n]*)\\}\\n`))![1];
    expect(kf("rm-pm-blink")).toMatch(/scaleY\(0\.1\)/);
    expect(kf("rm-pm-turn")).toMatch(/rotate\(180deg\)/);
    expect(kf("rm-pm-tip")).toMatch(/translateX\(-3px\) rotate\(-24deg\)/);
    expect(kf("rm-pm-nudge")).toMatch(/translateX\(4px\)/);
    expect(kf("rm-pm-swing")).toMatch(/rotate\(24deg\)/);
    expect(kf("rm-pm-pulse")).toMatch(/scale\(1\.4\)/);
    expect(kf("rm-pm-breathe")).toMatch(/opacity: 0\.3/);
  });
  it("T517: the landing queue's line is pinned under the PM's lines as its own kind, CI queue, outside the 5, its words whole on hover", () => {
    const line = "Landed T310, T313 · T311 sent back: 2 tests failed (test/fog.test.ts, test/lamp.test.ts)";
    const five = Array.from({ length: 7 }, (_, i) => ({ at: "2026-11-24T12:00:00Z", text: `l${i}`, kind: "other" as const }));
    const h = renderToStaticMarkup(createElement(PmStrip, { log: five, landing: line, pm: pm(), onOpen: noop }));
    expect(CI_QUEUE.word).toBe("CI queue");
    expect(h.match(/<li /g)).toHaveLength(6);
    // the PM's 5 in their list, then the CI queue line in its own, last: its kind, word and lucide icon, its text as its title, no age
    expect(h).toMatch(/<\/ol><ol class="pm-lines" data-landing="true"><li data-kind="ci-queue"><span class="pm-kind" role="img" aria-label="CI queue" title="CI queue"><svg[^>]*lucide-list-ordered[^>]*>.*?<\/svg><\/span><span class="pm-text" title="Landed T310, T313 · T311 sent back: 2 tests failed \(test\/fog.test.ts, test\/lamp.test.ts\)">Landed T310[^<]*<\/span><\/li><\/ol><\/section>$/);
    // still shown with no PM lines; none with no line
    expect(renderToStaticMarkup(createElement(PmStrip, { landing: line, pm: null, onOpen: noop }))).toContain('data-kind="ci-queue"');
    expect(draw(pm())).not.toContain("data-landing");
    // its tint from levain's tokens, and no loop of its own (the PM's newest keeps the strip's one loop)
    expect(css).toMatch(/li\[data-kind='ci-queue'\] \{ --rm-pm-tint: var\(--color-info-fg\); \}/);
    expect(css).not.toMatch(/li\[data-kind='ci-queue'\][^{]*\{ --rm-pm-loop/);
  });
  it("T517: the top bar no longer carries the landing line", () => {
    // T541: the bar is the shape's; the landing line is In review's (T540), never the PM strip's or the bar's
    const shape = fs.readFileSync(path.join(__dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
    for (const header of shape.match(/<header ref=\{bar\}[\s\S]*?<\/header>/g)!) expect(header).not.toMatch(/landing/);
    const board = fs.readFileSync(path.join(__dirname, "../board/src/ly1/Board.tsx"), "utf8");
    expect(board).not.toMatch(/<PmStrip [^>]*landing=/);
    const kanban = fs.readFileSync(path.join(__dirname, "../board/src/ly1/shape/Kanban.tsx"), "utf8");
    expect(kanban).toContain("<LandingLine landing={state.landing} progress={state.landingProgress} />");
  });
  it("with no PM running, the head says so, still a button", () => {
    const h = draw(null);
    expect(h).toMatch(/<button type="button" class="pm-open"[^>]*aria-label="The PM isn&#x27;t running"/);
    expect(h).not.toContain("data-pm-vitals");
  });
  it("each line has its kind's icon, named by its word, and its age", () => {
    const h = draw(pm());
    expect(h).toMatch(/<li data-kind="reviewing"><span class="pm-kind" role="img" aria-label="Reviewing"/);
    expect(h).toContain('class="pm-age"');
    expect(Object.keys(PM_KINDS).sort()).toEqual(["answered", "back", "merged", "other", "released", "reviewing", "started", "waiting"]);
  });
  it("shows the newest 5 lines, newest first (T840), else the PM's now alone as a plain dot, else none", () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ at: "2026-11-24T12:00:00Z", text: `l${i}`, kind: "other" as const }));
    expect(pmLines(seven).map(l => l.text)).toEqual(["l0", "l1", "l2", "l3", "l4"]);
    expect(pmLines([], "Tidying", "2026-11-24T12:00:00Z")).toEqual([{ at: "2026-11-24T12:00:00Z", text: "Tidying", kind: "other" }]);
    expect(pmLines(undefined)).toEqual([]);
    expect(draw(pm(), [])).not.toContain("<ol");
    // drawn in that order, under the head
    expect(draw(pm(), seven)).toMatch(/data-pm-head[\s\S]*>l0<[\s\S]*>l1<[\s\S]*>l4</);
  });
  it("T840: a gap between lines, levain's 2xs, and none between a line's own rows", () => {
    expect(css).toMatch(/\.rmb \.pm-lines \{[^}]*gap: var\(--spacing-2xs\);/);
  });
});

describe("Restart PM in the head (T139)", () => {
  it("hides when not offered and nothing runs", () => {
    expect(draw(pm())).not.toContain("pm-restart-icon");
  });
  it("offered (red context, T150: only then): red, turning, with rays; no cost on the line", () => {
    for (const h of [draw(pm({ tokens: 320_000 })), draw(pm({ tokens: 320_000, compactions: 2 }))]) {
      expect(h).toMatch(/class="pm-restart-icon"[^>]*data-offered="true"/);
      expect(h).toContain('class="pm-restart-turn"');
      expect(h).toContain("data-restart-rays");
      expect(h).not.toContain("data-pm-cost");
    }
  });
  it("T150: not after compactions under red (2, 5)", () => {
    for (const compactions of [2, 5]) expect(draw(pm({ tokens: 299_999, compactions }))).not.toContain("pm-restart-icon");
  });
  it("while a restart runs it shows, not as the offer", () => {
    const h = draw(pm({ restart: { at: new Date().toISOString(), updated: new Date().toISOString(), step: "handoff" } }));
    expect(h).toContain("pm-restart");
    expect(h).not.toContain("data-offered");
  });
  it("board.css: red, one turn then the rays, about 3 s still, looping; reduced motion stills it", () => {
    expect(css).toMatch(/\.pm-restart-icon\[data-offered\][^{]*\{[^}]*--rm-red/);
    expect(css).toMatch(/@keyframes rm-restart-turn/);
    expect(css).toMatch(/@keyframes rm-restart-ray/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*animation: none/);
  });
  it("T150: the burst sits in 1.25rem (was 1.75rem); its rays thinner (0.7 of that 16 grid, about 0.9 px; were 0.85 of 1.75rem's, about 1.5 px) and starting closer (2.25 of 16 from 5.75 out, to the box's edge)", () => {
    expect(css).toMatch(/\.pm-restart-rays \{[^}]*width: 1\.25rem; height: 1\.25rem;/);
    expect(css).toMatch(/\.pm-restart-rays \.ray \{[^}]*stroke-width: 0\.7;/);
    const h = draw(pm({ tokens: 320_000 }));
    const rays = [...h.matchAll(/<path class="ray" d="M([\d.]+) ([\d.]+) L([\d.]+) ([\d.]+)"/g)].map(m => m.slice(1).map(Number));
    expect(rays).toHaveLength(8);
    for (const [x1, y1, x2, y2] of rays) {
      expect(Math.hypot(x1 - 8, y1 - 8)).toBeCloseTo(5.75, 1);
      expect(Math.hypot(x2 - x1, y2 - y1)).toBeCloseTo(2.25, 1);
    }
  });
});
