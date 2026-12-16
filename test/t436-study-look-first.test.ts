// T436: a study's look goes up at the member's first done. A review send-back on a card whose study page was published
// after its last look (or with no look yet) is refused unless it says what stops the designer seeing or hearing it
// (--blocks); a look newer than the page, a card with no study page, or another kind of send-back goes through.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, dir, repo, env, data, write, read, claudeRuns } from "./helpers/harness";
// @ts-expect-error a plain .mjs module
import { recordPublish } from "../core/previews.mjs";

const BR = "t251-burst-audition";
const reply = (...a: string[]) => spawnSync("node", [CORE + "/reply.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
const backs = () => fs.readFileSync(data("inbox/eng3.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(l => l.back);
const previews = () => `${dir}/previews`;
/** A study page published for `card` at `at` (as previews publish --card records it). */
const page = (card: string, at: string, project = "proj", study = true) => write(`${previews()}/.studies.json`, { "t251-burst": { project, card, at, ...(study ? { study } : {}) } });
const openLook = (asked: string) => write(data("decisions.json"), { decide: [], run: [], look: [{ id: "L-T251-listen", title: "Burst sounds", study: true, link: "http://x/", asked }] });
const answered = (asked: string) => write(data("metrics/events.jsonl"), JSON.stringify({ kind: "answered", id: "L-T251-listen", code: "T251", asked, answered: asked }) + "\n");

describe("reply --back waits for a study's look (T436)", () => {
  beforeEach(() => {
    write(`${dir}/machine.json`, { previewsDir: previews() });
    fs.mkdirSync(previews(), { recursive: true });
    claudeRuns("eng3");
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.writeFileSync(data("inbox/eng3.jsonl"), JSON.stringify({ at: "2026-12-04T19:53:00Z", kind: "done", text: "T251: six bursts", branch: BR }) + "\n");
  });

  it("refuses a review send-back with a published page and no look, recording nothing", () => {
    page("T251", "2026-12-04T19:47:00Z");
    for (const a of [["--back", "--why", "review", "--class", "requirement", "eng3", "fix the onsets"]]) {
      const r = reply(...a);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain("Post the study look first");
      expect(r.stderr).toContain("no look yet");
    }
    expect(backs()).toEqual([]);
    expect(fs.existsSync(data("metrics/events.jsonl"))).toBe(false);
  });

  it("refuses when the page was republished after the card's last look", () => {
    page("T251", "2026-12-04T20:19:00Z");
    answered("2026-12-04T19:50:00Z");
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "fix the onsets");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("after its last look");
  });

  it("lets it through with --blocks, which goes on the line and the back event", () => {
    page("T251", "2026-12-04T19:47:00Z");
    const r = reply("--back", "--why", "review", "--class", "requirement", "--blocks", "the page is black on load", "eng3", "fix the load");
    expect(r.status, r.stderr).toBe(0);
    expect(backs().at(-1)).toMatchObject({ text: "fix the load", blocks: "the page is black on load", branch: BR });
    const ev = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).find(e => e.kind === "back");
    expect(ev).toMatchObject({ code: "T251", why: "review", blocks: "the page is black on load" });
  });

  it("--blocks needs words (not the next flag) and goes with --back", () => {
    expect(reply("--back", "--why", "review", "--class", "requirement", "--blocks", "", "eng3", "x").status).toBe(2);
    expect(reply("--back", "--blocks", "--why", "review", "eng3", "x").status).toBe(2);
    expect(reply("--blocks", "crash", "eng3", "x").status).toBe(2);
  });

  it("lets it through once a look newer than the page exists: open or answered", () => {
    page("T251", "2026-12-04T19:47:00Z");
    openLook("2026-12-04T19:50:00Z");
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 2").status).toBe(0);
    openLook("2026-12-04T19:40:00Z"); // older than the page: refused again
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 3").status).toBe(2);
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    answered("2026-12-04T19:55:00Z");
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 3").status).toBe(0);
  });

  it("lets it through for a card with no study page: none, another card's, another project's", () => {
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "a").status).toBe(0);
    page("T250", "2026-12-04T19:47:00Z");
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "b").status).toBe(0);
    page("T251", "2026-12-04T19:47:00Z", "demo");
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "c").status).toBe(0);
    expect(backs().map(l => l.text)).toEqual(["a", "b", "c"]);
  });

  it("a page published for a non-study card (no study mark: a site, a game preview) keeps review-first", () => {
    page("T251", "2026-12-04T19:47:00Z", "proj", false);
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 2 fixes").status).toBe(0);
  });

  it("an open look naming no card counts through its paired decide", () => {
    page("T251", "2026-12-04T19:47:00Z");
    write(data("decisions.json"), { run: [], decide: [{ id: "D-burst", title: "Which burst? (T251)", asked: "2026-12-04T19:49:00Z" }], look: [{ id: "L9", title: "Bursts", for: "D-burst", study: true, link: "http://x/", asked: "2026-12-04T19:50:00Z" }] });
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 2").status).toBe(0);
  });

  it("a decisions.json whose looks aren't a list doesn't crash it: no look on the card, so it still refuses", () => {
    page("T251", "2026-12-04T19:47:00Z");
    write(data("decisions.json"), { decide: [], run: [], look: { L1: {} } });
    const r = reply("--back", "--why", "review", "--class", "requirement", "eng3", "x");
    expect(r.stderr).not.toMatch(/TypeError/);
    expect(r.status).toBe(2); // no look on the card: still waits for it
  });

  it("a paired look, once answered, still counts: its answered event carries the decide's card", () => {
    page("T251", "2026-12-04T19:47:00Z");
    write(data("decisions.json"), { run: [], decide: [{ id: "D-burst", title: "Which burst? (T251)", asked: "2026-12-04T19:49:00Z" }], look: [{ id: "L9", title: "Bursts", for: "D-burst", study: true, link: "http://x/", asked: "2026-12-04T19:50:00Z" }] });
    const a = spawnSync("node", [CORE + "/answer.mjs", "L9", "Good"], { env: env(), encoding: "utf8", cwd: repo });
    expect(a.status, a.stderr).toBe(0);
    expect(read(data("decisions.json")).look).toEqual([]);
    const ev = fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).find(e => e.id === "L9");
    expect(ev).toMatchObject({ kind: "answered", code: "T251", asked: "2026-12-04T19:50:00Z" });
    expect(reply("--back", "--why", "review", "--class", "requirement", "eng3", "round 2").status).toBe(0);
  });

  it("the previews publish CLI records the study mark with --study, none without it, and keeps it on a republish", () => {
    write(data("taken.json"), [{ id: "T251" }, { id: "T413" }]);
    const folder = `${dir}/study`;
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(`${folder}/index.html`, "<title>Bursts</title>");
    const publish = (...a: string[]) => spawnSync("node", [CORE + "/previews.mjs", "publish", ...a], { env: env(), encoding: "utf8", cwd: repo });
    expect(publish("s1", folder, "--card", "T251", "--study").status).toBe(0);
    expect(publish("s2", folder, "--card", "T413").status).toBe(0);
    expect(publish("s1", folder, "--card", "T251").status).toBe(0);
    const m = read(`${previews()}/.studies.json`);
    expect(m.s1).toMatchObject({ project: "proj", card: "T251", study: true });
    expect(m.s2).toMatchObject({ project: "proj", card: "T413" });
    expect(m.s2.study).toBeUndefined();
    expect(publish("s3", folder, "--study", "extra").status).toBe(2);
  });

  it("previews publish --study marks the page, and a republish without it keeps the mark", () => {
    recordPublish("p1", { project: "proj", card: "T251", study: true, dir: previews() });
    recordPublish("p1", { project: "proj", card: "T251", dir: previews() });
    recordPublish("p2", { project: "proj", card: "T413", dir: previews() });
    const m = read(`${previews()}/.studies.json`);
    expect(m.p1.study).toBe(true);
    expect(m.p2.study).toBeUndefined();
  });

  it("only review send-backs wait: conflict, checks and the rest go through", () => {
    page("T251", "2026-12-04T19:47:00Z");
    expect(reply("--back", "--why", "conflict", "eng3", "main moved").status).toBe(0);
    expect(reply("--back", "--why", "checks", "eng3", "tests red").status).toBe(0);
  });
});
