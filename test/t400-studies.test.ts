// T400: studies, round 2 (core/previews.mjs): a study's note, the studies kept inside the projects, opening one.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TS = "laptop.example-tail.ts.net";
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const manifest = (dir: string) => JSON.parse(fs.readFileSync(dir + "/.studies.json", "utf8"));

describe("a study's note", () => {
  it("publish --note records it, a republish without one keeps it, previews note changes and removes it", () => {
    const home = tmp("t400-note-"), prev = home + "/p", study = home + "/study";
    put(study + "/index.html", "<title>Compared</title>");
    const proj = home + "/proj";
    put(proj + "/.ringmaster/config.json", JSON.stringify({ name: "sample-game" }));
    put(proj + "/.ringmaster/taken.json", JSON.stringify([{ id: "T9" }]));
    put(home + "/machine.json", JSON.stringify({ previewsDir: prev, remoteHost: TS }));
    const cli = (...args: string[]) => spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), ...args],
      { cwd: proj, encoding: "utf8", env: { ...process.env, RINGMASTER_CONFIG: home + "/machine.json", RINGMASTER_PROJECT: proj } });

    expect(cli("publish", "s1", study, "--note", "  B reads best\n at a glance ", "--card", "T9").status).toBe(0);
    expect(manifest(prev).s1).toMatchObject({ project: "sample-game", card: "T9", note: "B reads best at a glance" });
    expect(cli("publish", "s1", study).status).toBe(0);
    expect(manifest(prev).s1.note).toBe("B reads best at a glance");
    const n = cli("note", "s1", "C wins on the phone");
    expect(n.status).toBe(0);
    expect(manifest(prev).s1).toMatchObject({ project: "sample-game", note: "C wins on the phone" });
    expect(cli("note", "s1", "").status).toBe(0);
    expect(manifest(prev).s1.note).toBeUndefined();
    expect(manifest(prev).s1.project).toBe("sample-game");

    // too long, a bad name, a missing text, a --note with no value
    expect(cli("note", "s1", "x".repeat(201)).status).toBe(1);
    expect(cli("note", "../s1", "x").status).toBe(1);
    expect(cli("note", "s1").status).toBe(2);
    expect(cli("publish", "s2", study, "--note").status).toBe(2);
    expect(cli("publish", "s2", study, "--note", "x".repeat(201)).status).toBe(2);
    expect(fs.existsSync(prev + "/s2")).toBe(false);
  });

  it("a page publish never recorded gets a record holding only the note; the index and the asker's line carry it", async () => {
    const { setNote, studiesIndex } = await import("../core/previews.mjs");
    const { studiesContext } = await import("../core/asker.mjs");
    const prev = tmp("t400-index-");
    put(prev + "/old/index.html", "<title>Old page</title>");
    put(prev + "/plain/index.html", "<title>Plain</title>");
    setNote("old", "the dot reads as a cursor", { dir: prev });
    expect(manifest(prev)).toEqual({ old: { note: "the dot reads as a cursor" } });
    const list = studiesIndex({ dir: prev, remoteHost: TS, port: 4790 });
    expect(list.find(s => s.name === "old")).toMatchObject({ title: "Old page", note: "the dot reads as a cursor" });
    expect(list.find(s => s.name === "plain")!.note).toBeUndefined();
    const text = studiesContext({}, { list });
    expect(text).toContain("- Old page (found: the dot reads as a cursor) · project not recorded");
    expect(text).toContain("- Plain · project not recorded");
    setNote("old", "", { dir: prev });
    expect(manifest(prev)).toEqual({});
  });
});

describe("project studies", () => {
  beforeEach(async () => { (await import("../core/previews.mjs")).forgetScans(); });

  const project = () => {
    const root = tmp("t400-proj-");
    put(root + "/pages/intro-study/index.html", "<title>Intro study</title>");
    put(root + "/pages/intro-study/assets/a.js", "1");
    put(root + "/pages/intro-study/inner/study/index.html", "<title>nested</title>"); // inside a study: not its own
    put(root + "/private/attachments/T368/study/index.html", "<title>T368 · three directions</title>");
    put(root + "/private/attachments/T256/study/a.png", "png"); // no index.html
    put(root + "/studies/index.html", "<title>Studies home</title>");
    put(root + "/app/index.html", "<title>an app</title>"); // not a study folder's name
    put(root + "/node_modules/x/study/index.html", "<title>dep</title>");
    put(root + "/.claude/worktrees/a/pages/intro-study/index.html", "<title>dot folder</title>");
    put(root + "/eng1-team/pages/intro-study/index.html", "<title>a worktree</title>");
    put(root + "/a/b/c/d/e/f/deep-study/index.html", "<title>too deep</title>");
    return root;
  };

  it("finds the folders named study, studies or *-study holding an index.html, skipping worktrees, dependencies and dot folders", async () => {
    const { scanProject } = await import("../core/previews.mjs");
    const root = project();
    expect(scanProject(root).map(f => path.relative(root, f))).toEqual(["pages/intro-study", "private/attachments/T368/study", "studies"]);
    // a worktree's root is never scanned: one study isn't listed once per member
    const team = tmp("t400-") + "/sample-game-team/eng1";
    put(team + "/pages/intro-study/index.html", "<title>x</title>");
    expect(scanProject(team)).toEqual([]);
  });

  it("are listed with their project, titled from the page, each opened through the board's link; a note reaches them", async () => {
    const { studiesIndex, setNote } = await import("../core/previews.mjs");
    const root = project(), prev = tmp("t400-prev-");
    fs.utimesSync(root + "/pages/intro-study/index.html", new Date("2026-11-20T10:00:00Z"), new Date("2026-11-20T10:00:00Z"));
    put(prev + "/own/index.html", "<title>Own</title>");
    setNote("sample-game--pages-intro-study", "the slow reveal wins", { dir: prev });
    const list = studiesIndex({ dir: prev, projects: [{ name: "sample-game", root }, { name: "gone", root: root + "/nope" }], remoteHost: TS, port: 4790 });
    expect(list.map(s => s.name).sort()).toEqual(["own", "sample-game--pages-intro-study", "sample-game--private-attachments-T368-study", "sample-game--studies"]);
    expect(list.find(s => s.name === "sample-game--pages-intro-study")).toEqual({
      name: "sample-game--pages-intro-study", title: "Intro study", note: "the slow reveal wins", project: "sample-game", at: "2026-11-20T10:00:00.000Z",
      path: `${root}/pages/intro-study/index.html`, source: `${root}/pages/intro-study`, url: "/api/study?name=sample-game--pages-intro-study",
    });
  });

  it("copies all 30 pictures in a project study without a limit notice", async () => {
    const { openProjectStudy } = await import("../core/previews.mjs");
    const root = project(), dir = tmp("t400-prev-"), name = "sample-game--pages-intro-study";
    for (let i = 0; i < 30; i++) put(`${root}/pages/intro-study/frames/${i}.png`, "picture");
    const stderr = vi.spyOn(console, "error");
    try {
      openProjectStudy(name, { projects: [{ name: "sample-game", root }], dir });
      expect(fs.readdirSync(`${dir}/${name}/frames`)).toHaveLength(30);
      expect(stderr).not.toHaveBeenCalled();
    } finally {
      stderr.mockRestore();
    }
  });

  it("opening one copies it into the previews folder once, again only when a file in it is newer, and it lists once", async () => {
    const { openProjectStudy, studiesIndex } = await import("../core/previews.mjs");
    const root = project(), prev = tmp("t400-prev-");
    const projects = [{ name: "sample-game", root }];
    const name = "sample-game--pages-intro-study";
    expect(openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 })).toBe(`https://${TS}/preview/${name}/`);
    expect(fs.readFileSync(`${prev}/${name}/assets/a.js`, "utf8")).toBe("1");
    expect(manifest(prev)[name]).toMatchObject({ project: "sample-game", source: `${root}/pages/intro-study` });
    const copied = manifest(prev)[name].copied;

    // unchanged: no copy (a file put in the copy stays)
    put(`${prev}/${name}/marker`, "kept");
    openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 });
    expect(fs.existsSync(`${prev}/${name}/marker`)).toBe(true);
    expect(manifest(prev)[name].copied).toBe(copied);

    // a newer file in the study: copied again, whole
    const later = new Date(Date.parse(copied) + 60_000);
    put(root + "/pages/intro-study/assets/a.js", "2");
    fs.utimesSync(root + "/pages/intro-study/assets/a.js", later, later);
    openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 });
    expect(fs.readFileSync(`${prev}/${name}/assets/a.js`, "utf8")).toBe("2");
    expect(fs.existsSync(`${prev}/${name}/marker`)).toBe(false);

    // listed once, as the project's (not again as a page in the previews folder)
    expect(studiesIndex({ dir: prev, projects, remoteHost: TS, port: 4790 }).filter(s => s.name === name)).toHaveLength(1);
    expect(() => openProjectStudy("sample-game--nope", { projects, dir: prev })).toThrow(/no project study/);

    // a file deleted from the study (only its folder's time changes): copied again, without it
    const later2 = new Date(Date.parse(manifest(prev)[name].copied) + 120_000);
    fs.rmSync(root + "/pages/intro-study/assets/a.js");
    fs.utimesSync(root + "/pages/intro-study/assets", later2, later2);
    openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 });
    expect(fs.existsSync(`${prev}/${name}/assets/a.js`)).toBe(false);
  });

  it("two folders making one name: the first keeps it, the other is skipped", async () => {
    const { projectStudies } = await import("../core/previews.mjs");
    const root = tmp("t400-dup-");
    put(root + "/pages/intro-study/index.html", "<title>slash</title>");
    put(root + "/pages-intro-study/index.html", "<title>dash</title>");
    const list = projectStudies([{ name: "sample-game", root }]);
    expect(list.map(s => s.name)).toEqual(["sample-game--pages-intro-study"]);
    expect(list).toHaveLength(1);
  });

  it("never copies over a page of that name published by hand; that page keeps the name in the list", async () => {
    const { openProjectStudy, recordPublish, studiesIndex } = await import("../core/previews.mjs");
    const root = project(), prev = tmp("t400-prev-");
    const projects = [{ name: "sample-game", root }], name = "sample-game--pages-intro-study";
    put(`${prev}/${name}/index.html`, "<title>by hand</title>");
    expect(() => openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 })).toThrow(/published by hand/);
    recordPublish(name, { project: "sample-game", dir: prev });
    expect(() => openProjectStudy(name, { projects, dir: prev, remoteHost: TS, port: 4790 })).toThrow(/published by hand/);
    expect(fs.readFileSync(`${prev}/${name}/index.html`, "utf8")).toBe("<title>by hand</title>");
    const mine = studiesIndex({ dir: prev, projects, remoteHost: TS, port: 4790 }).filter(s => s.name === name);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: "by hand" });
    expect(mine[0].source).toBeUndefined();
  });
});

// T403: a board lists only its own project's studies; the pages published before publish recorded one get one.
describe("each board's studies (T403)", () => {
  beforeEach(async () => { (await import("../core/previews.mjs")).forgetScans(); });

  // three projects, each with its data and tasks folders, and a previews folder with recorded and unrecorded pages
  const fixture = () => {
    const home = tmp("t403-"), prev = home + "/previews";
    const proj = (name: string) => {
      const root = `${home}/${name}`;
      fs.mkdirSync(root + "/private/tasks/reports", { recursive: true });
      return { name, root, data: root + "/private", tasks: root + "/private/tasks" };
    };
    const game = proj("sample-game"), tool = proj("sample-tool"), lib = proj("sample-lib");
    put(game.root + "/pages/intro-study/index.html", "<title>Intro study</title>");
    put(tool.root + "/studies/index.html", "<title>Tool studies</title>");
    for (const n of ["g-recorded", "t-recorded", "t12-sonar", "t30-fog", "map-review", "t44-wide", "clash", "lone", "t9"]) put(`${prev}/${n}/index.html`, `<title>${n}</title>`);
    put(prev + "/.studies.json", JSON.stringify({ "g-recorded": { project: "sample-game", at: "2026-11-01T00:00:00Z" }, "t-recorded": { project: "sample-tool", note: "kept", at: "2026-11-02T00:00:00Z" } }));
    // card: both have a T12, only the game's brief is named with "sonar"
    put(game.tasks + "/T12-ore-sonar.md", "# T12");
    put(tool.tasks + "/T12-usage.md", "# T12");
    // address: the tool's decisions link t30-fog
    put(tool.data + "/decisions.json", JSON.stringify([{ id: "L1", link: "https://x.ts.net/preview/t30-fog/" }]));
    // task: the lib's report names map-review
    put(lib.tasks + "/reports/T5.md", "Published as map-review.");
    // t44-wide: the lib's address, but the game's T44 brief is named "wide": two projects, unmatched
    put(lib.data + "/decided.md", "see /preview/t44-wide/");
    put(game.tasks + "/T44-wide-view.md", "# T44");
    // clash: linked by two projects' data: no layer names one project
    put(game.data + "/decided.md", "/preview/clash/");
    put(tool.data + "/decided.md", "/preview/clash/");
    // a list of studies names them all: it counts for none of them (lone stays unmatched)
    put(game.tasks + "/reports/T99.md", "- /preview/lone/ - t12-sonar - t30-fog - map-review - t44-wide");
    return { prev, game, tool, lib, projects: [game, tool, lib] };
  };

  it("the backfill matches by address, card or task, leaves a disagreement and a list's mention unmatched, and writes only with write", async () => {
    const { backfillProjects } = await import("../core/previews.mjs");
    const { prev, projects } = fixture();
    const before = fs.readFileSync(prev + "/.studies.json", "utf8");
    const dry = backfillProjects({ dir: prev, projects });
    expect(Object.fromEntries(dry.matched.map(x => [x.name, `${x.project} ${x.by}`]))).toEqual({
      "t12-sonar": "sample-game card", "t30-fog": "sample-tool address", "map-review": "sample-lib task",
    });
    expect(Object.fromEntries(dry.unmatched.map(x => [x.name, x.found]))).toEqual({
      "t44-wide": { address: "sample-lib", card: "sample-game", task: null },
      clash: { address: null, card: null, task: null },
      lone: { address: null, card: null, task: null },
      t9: { address: null, card: null, task: null },
    });
    expect(fs.readFileSync(prev + "/.studies.json", "utf8")).toBe(before);

    backfillProjects({ dir: prev, projects, write: true });
    const m = manifest(prev);
    expect(m["t12-sonar"]).toEqual({ project: "sample-game" });
    expect(m["t30-fog"]).toEqual({ project: "sample-tool" });
    expect(m["t-recorded"]).toEqual({ project: "sample-tool", note: "kept", at: "2026-11-02T00:00:00Z" });
    expect(m.clash).toBeUndefined();
    // a second run finds only the unmatched again
    expect(backfillProjects({ dir: prev, projects }).matched).toEqual([]);
  });

  it("--write never overwrites a project recorded after the index was read", async () => {
    const { backfillProjects, recordPublish } = await import("../core/previews.mjs");
    const { prev, projects } = fixture();
    const r = backfillProjects({ dir: prev, projects, write: true, beforeWrite: () => recordPublish("t30-fog", { project: "sample-lib", card: "T30", dir: prev, at: "2026-11-05T00:00:00Z" }) });
    expect(r.matched.find(x => x.name === "t30-fog")).toMatchObject({ project: "sample-tool", skipped: true });
    expect(manifest(prev)["t30-fog"]).toEqual({ project: "sample-lib", card: "T30", at: "2026-11-05T00:00:00Z" });
    expect(manifest(prev)["t12-sonar"]).toEqual({ project: "sample-game" });
  });

  it("a board's list holds its project's pages, the pages a study look on its queue links, and its own project studies", async () => {
    const { backfillProjects, studiesIndex } = await import("../core/previews.mjs");
    const { prev, projects } = fixture();
    backfillProjects({ dir: prev, projects, write: true });
    const board = (project: string, looks: object[] = []) => studiesIndex({ dir: prev, projects, project, looks, remoteHost: TS, port: 4790 }).map(s => s.name).sort();
    expect(board("sample-game")).toEqual(["g-recorded", "sample-game--pages-intro-study", "t12-sonar"]);
    expect(board("sample-tool")).toEqual(["sample-tool--studies", "t-recorded", "t30-fog"]);
    expect(board("sample-lib")).toEqual(["map-review"]);
    // an unmatched page a study look on this board's queue links stays on that board
    expect(board("sample-lib", [{ study: true, link: `https://${TS}/preview/lone/`, title: "Lone" }])).toEqual(["lone", "map-review"]);
    // no project given (the asker's and a study member's index): every page, as before
    expect(studiesIndex({ dir: prev, projects, remoteHost: TS, port: 4790 })).toHaveLength(11);
  });
});
