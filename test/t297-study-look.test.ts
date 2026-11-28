// T297 (D-T297): a study page reaches the designer as a look whose link opens the page, served by the previews server.
// `looks add` takes `"study": true` with the page's preview address and no screenshot, target or branch, and refuses one
// whose page isn't published; the gate fails it once the page is gone; the card opens the link as its button.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ItemBody, itemMarkers, type Item } from "../board/src/items";

const TS = "laptop.example-tail.ts.net";
let root: string;
const data = () => root + "/.ringmaster";
const previews = () => root + "/previews";
const queue = () => JSON.parse(fs.readFileSync(data() + "/decisions.json", "utf8"));
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t297-"));
  fs.mkdirSync(data());
  fs.writeFileSync(data() + "/config.json", JSON.stringify({ name: "p", dataDir: ".ringmaster" }));
  fs.writeFileSync(data() + "/decisions.json", JSON.stringify({ decide: [{ id: "D1", q: "Which?" }], look: [] }));
  fs.writeFileSync(root + "/m.json", JSON.stringify({ previewsDir: previews(), remoteHost: TS }));
  fs.mkdirSync(previews() + "/t297-study", { recursive: true });
  fs.writeFileSync(previews() + "/t297-study/index.html", "<h1>study</h1>");
  fs.mkdirSync(previews() + "/no-page");
  fs.mkdirSync(root + "/shots");
  fs.writeFileSync(root + "/shots/a.png", "x");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function run(...args: string[]) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) env[k] = v;
  return spawnSync("node", [path.resolve(__dirname, "../core/looks.mjs"), ...args],
    { env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: root + "/state", RINGMASTER_HARNESS: root + "/h", RINGMASTER_CONFIG: root + "/m.json", RINGMASTER_TMP: root + "/tmp" }, encoding: "utf8", cwd: root });
}
const URL_OK = `https://${TS}/preview/t297-study/`;
const add = (look: object, ...flags: string[]) => run("add", JSON.stringify({ id: "L1", what: "the study", feature: "Board", study: true, link: URL_OK, ...look }), ...flags);

describe("looks add: a study look (T297)", () => {
  it("takes a study with its preview link and no screenshot, target or branch; the gate passes it", () => {
    const r = add({});
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain(`L1 added, a study: ${URL_OK}`);
    const [l] = queue().look;
    expect(l).toMatchObject({ id: "L1", study: true, link: URL_OK });
    expect(l.screenshot).toBeUndefined();
    expect(l.verifiedAt).toBeUndefined();
    expect(fs.existsSync(root + "/state/look-screenshots.json")).toBe(false);
    expect(JSON.parse(run("check").stdout)).toEqual({ ok: ["L1"], bad: {} });
  });

  it("takes the localhost address too, and a study for a decide", () => {
    fs.writeFileSync(root + "/m.json", JSON.stringify({ previewsDir: previews() }));
    expect(add({ link: "http://localhost:4790/t297-study/", for: "D1" }).status).toBe(0);
    expect(queue().look[0].for).toBe("D1");
  });

  it("refuses a study for a merge decide (one with a branch), the queue unchanged", () => {
    const q = queue();
    q.decide.push({ id: "D2", q: "Merge?", branch: "feature/x", kind: "feature" });
    fs.writeFileSync(data() + "/decisions.json", JSON.stringify(q));
    const r = add({ for: "D2" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/D2 merges feature\/x/);
    expect(queue().look).toEqual([]);
  });

  it("refuses a study whose page isn't published, or whose link isn't a preview address, the queue unchanged", () => {
    const before = fs.readFileSync(data() + "/decisions.json", "utf8");
    for (const [link, why] of [
      [`https://${TS}/preview/not-there/`, /its page not-there isn't published/],
      [`https://${TS}/preview/no-page/`, /its page no-page isn't published/],
      ["https://example.com/preview/t297-study/", /isn't a preview address/],
      [`https://${TS}/t297-study/`, /isn't a preview address/],
      [`https://${TS}/preview/../t297-study/`, /isn't a preview address|isn't published/],
      ["file:///tmp/study/index.html", /isn't a preview address/],
    ] as const) {
      const r = add({ link });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(why);
    }
    const r = add({ link: undefined });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no link/);
    expect(fs.readFileSync(data() + "/decisions.json", "utf8")).toBe(before);
  });

  it("refuses a study with a capture's fields, and study that isn't true", () => {
    for (const k of ["screenshot", "target", "branch", "noBefore", "recording"]) {
      const r = add({ [k]: k === "branch" ? "main" : "shots/a.png" });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`leave "${k}" off`);
    }
    expect(add({}, "--capture", "shots/a.png").stderr).toMatch(/no --capture/);
    expect(add({ study: "yes" }).stderr).toMatch(/"study" is true/);
    expect(queue().look).toEqual([]);
  });

  it("the gate fails a study once its page is gone", () => {
    expect(add({}).status).toBe(0);
    fs.rmSync(previews() + "/t297-study", { recursive: true });
    expect(JSON.parse(run("check").stdout).bad.L1).toMatch(/isn't published/);
  });
});

const study = (l: object = {}): Item => ({ kind: "look", id: "L1", title: "t", l: { id: "L1", what: "the study", study: true, link: URL_OK, ...l } });
const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));

describe("a study look's card (T297)", () => {
  it("opens the page from one button, with no thumbnail and no second pill for the same link", () => {
    const h = html(study());
    const tag = h.match(/<a[^>]*data-study[^>]*>/)?.[0] ?? "";
    expect(tag).toContain(`href="${URL_OK}"`);
    expect(h).toMatch(/data-study[^>]*>[\s\S]*?Open the study/);
    expect(h.split(URL_OK).length - 1).toBe(1);
    expect(h).not.toMatch(/data-thumb/);
    expect(h).not.toMatch(/Checked on/);
  });
  it("other links still show as pills; the card counts one link and no images", () => {
    const h = html(study({ links: [{ name: "Brief", url: "https://example.com/brief" }] }));
    expect(h).toMatch(/<a href="https:\/\/example.com\/brief"[^>]*>[\s\S]*?Brief<\/a>/);
    const m = itemMarkers(study());
    expect(m.find(x => x.title?.includes("link"))?.label).toBe("1");
    expect(m.find(x => x.title?.includes("image"))).toBeUndefined();
  });
});
