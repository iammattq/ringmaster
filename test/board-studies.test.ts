// T399: the Studies list under Brainstorms in the Ideas column: a study's card (its face), and the list in Board's source.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { StudyCard, StudyFace, studyState } from "../board/src/ly1/faces";
import { studyText } from "../board/src/ly1/AddMenu";

const board = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/Board.tsx"), "utf8");
const study = { name: "t370-compare", title: "T370: the site on paper tokens", at: new Date().toISOString(), path: "/p/t370-compare/index.html", url: "https://x.ts.net/preview/t370-compare/" };

describe("a study's card (T399)", () => {
  it("Study · its card when recorded, its age, its title; never its project (T403: every card on a board is its project's)", () => {
    const h = renderToStaticMarkup(createElement(StudyFace, { s: { ...study, project: "sample-game", card: "T370" } }));
    expect(h).toContain('aria-label="Study"');
    expect(h).toContain(">Study<");
    expect(h).toContain('data-study-card="true">T370</span>');
    expect(h).not.toContain("sample-game");
    expect(h).toContain(">T370: the site on paper tokens</h3>");
  });
  it("no card when publish didn't record one", () => {
    expect(renderToStaticMarkup(createElement(StudyFace, { s: study }))).not.toContain("data-study-card");
  });
});

describe("the Studies list (T399)", () => {
  it("sits under Brainstorms in Ideas' column, each card its page's link in a new tab", () => {
    expect(board).toMatch(/\{brainstormsBody\}\s*\{studiesBody\}/);
    expect(board).toContain("<StudyCard s={s} i={i} onMake={makeFrom}");
    expect(board).toContain("const studiesBody = (m.studies.length > 0 || m.studiesArchived.length > 0 || m.studiesDecided.length > 0) && (");
    expect(board).toContain("studies={m.studies.length} />");
  });
});

describe("studies, round 2 (T400)", () => {
  const noop = () => {};
  const card = (s: object) => renderToStaticMarkup(createElement(StudyCard, { s: { ...study, ...s } as never, i: 0, onMake: noop, onArchive: noop, onRestore: noop }));

  it("a note shows under the title; none when there isn't one", () => {
    expect(renderToStaticMarkup(createElement(StudyFace, { s: { ...study, note: "B reads best" } }))).toContain('<p class="body" data-study-note="true">B reads best</p>');
    expect(renderToStaticMarkup(createElement(StudyFace, { s: study }))).not.toContain("data-study-note");
  });

  it("the card: its title links the page in a new tab, its menu a quiet trigger; an archived card is dimmed", () => {
    const h = card({ project: "sample-game" });
    expect(h).toContain(`href="${study.url}" target="_blank" rel="noreferrer" class="study-link"`);
    expect(h).toContain('aria-label="T370: the site on paper tokens, opens in a new tab"');
    expect(h).toContain('class="study-menu reveal"');
    expect(h).toContain('aria-label="Actions for T370: the site on paper tokens"');
    expect(h).toContain('class="card study-card"');
    expect(card({ archived: true })).toContain('class="card study-card dim"');
  });

  it("the archived ones sit under Archived · n at the list's foot; the menu's makes open the add menu prefilled", () => {
    expect(board).toContain('aria-controls="studies-archive"');
    expect(board).toContain("{showStudyArchive ? 'Hide archived' : 'Archived'} · {m.studiesArchived.length}");
    expect(board).toContain("m.studiesArchived.map(studyCard)");
    expect(board).toMatch(/<AddMenu [^>]*preset=\{preset\}/);
  });

  it("the prefilled text names the study and links it, absolute", () => {
    expect(studyText("Compared", "/api/study?name=p--s", "https://board.example/x")).toBe("From the study “Compared” (https://board.example/api/study?name=p--s): ");
    expect(studyText("Compared", "https://x.ts.net/preview/a/", "https://board.example/")).toBe("From the study “Compared” (https://x.ts.net/preview/a/): ");
  });
});

describe("a study's outcome (T406)", () => {
  const noop = () => {};
  const yes = async () => true;
  const card = (s: object, onOutcome: unknown = yes) => renderToStaticMarkup(createElement(StudyCard, { s: { ...study, ...s } as never, i: 0, onMake: noop, onArchive: noop, onRestore: noop, onOutcome: onOutcome as never }));
  const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));

  it("an open study's card: Needs work, Go ahead and Drop, each closed until pressed, above the stretched link", () => {
    const h = card({});
    expect(buttons(h)).toEqual(["", "Needs work", "Go ahead", "Drop"]);
    expect(h).toContain('data-study-outcomes="t370-compare"');
    expect(h).toContain('role="group" aria-label="T370: the site on paper tokens: outcome"');
    expect(h.match(/aria-expanded="false"/g)!.length).toBeGreaterThanOrEqual(3);
    expect(h).not.toContain("data-study-box");
    expect(fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/board.css"), "utf8")).toMatch(/\.study-card \.study-outcomes \{ position: relative; z-index: 1;/);
  });

  it("no buttons on an archived study, a decided one, or without onOutcome", () => {
    expect(card({ archived: "t" })).not.toContain("data-study-outcomes");
    expect(card({ decided: { how: "go", at: "t" } })).not.toContain("data-study-outcomes");
    expect(card({}, null)).not.toContain("data-study-outcomes");
  });

  it("Round n once a round went back; a decided card says how, and its menu has no Archive or Restore", () => {
    expect(card({})).not.toContain("data-study-state");
    expect(card({ round: 2 })).toContain('<p class="line" data-study-state="true">Round 2</p>');
    expect(studyState({ decided: { how: "go", at: "t", words: "ship B" } })).toBe("Went ahead: ship B");
    expect(studyState({ decided: { how: "go", at: "t" }, round: 3 })).toBe("Went ahead · Round 3");
    expect(studyState({ decided: { how: "drop", at: "t", words: "not needed" } })).toBe("Dropped: not needed");
    expect(card({ decided: { how: "drop", at: "t", words: "not needed" }, archived: "t" })).toContain("Dropped: not needed");
    // a dropped study is archived but not dimmed (T406 review 1): its reason is what the card is read for
    expect(card({ decided: { how: "drop", at: "t", words: "not needed" }, archived: "t" })).toContain('class="card study-card"');
    // Drop's reason box is two rows, so a wrapped reason's first line stays in view at 390
    expect(fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/faces.tsx"), "utf8")).toContain("label={o.box} rows={2}");
    // the menu (levain Menu) renders its items only when open: its list, in the source
    expect(fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/faces.tsx"), "utf8")).toContain("...(s.decided ? [] : [s.archived ? { value: 'restore', label: 'Restore' } : { value: 'archive', label: 'Archive' }])");
  });

  it("the list: open first, then Decided · n (collapsed, still openable), then Archived; Go ahead opens New task with the study linked", () => {
    const i = board.indexOf("{m.studies.map(studyCard)}"), d = board.indexOf("{m.studiesDecided.map(studyCard)}"), a = board.indexOf("{m.studiesArchived.map(studyCard)}");
    expect(i).toBeGreaterThan(0);
    expect(d).toBeGreaterThan(i);
    expect(a).toBeGreaterThan(d);
    expect(board).toContain("{showDecided ? 'Hide decided' : 'Decided'} · {m.studiesDecided.length}");
    expect(board).toContain("const [showDecided, setShowDecided] = useState(false);");
    expect(board).toMatch(/const ok = await m\.studyGo\(s\.name, text\);\s*if \(ok\) makeFrom\('task', s\);/);
    expect(board).toContain("<CountBadge count={m.studies.length} className=\"count\" />");
  });
});
