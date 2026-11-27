// T239 (finding 5 of the v0.16.0 PM review): T237's pick went up as a decide before its look, then needed a re-capture.
// A look without `for` now carries its own choices: `options` and `rec`. The board lists them under the look; Good
// answers with the rec (the answer stays "Good", so its routine merge is the look's existing one), and another option
// answers with its own words, which rings the PM and never merges.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { lookOptions } from "../core/looks.mjs";
import { lookApproves } from "../core/merge.mjs";
import { ItemBody, itemMarkers, lookAnswer, type Item } from "../board/src/items";

const opts = (l: object) => { const look = { id: "L1", what: "w", ...l }; lookOptions(look); return look; };

describe("looks add: a look's options and rec", () => {
  it("takes two or more choices with a rec among them, tidied; a look with neither is untouched", () => {
    expect(opts({ options: [" Card  ground", "Bar ground", "Glass"], rec: "Card ground " })).toMatchObject({ options: ["Card ground", "Bar ground", "Glass"], rec: "Card ground" });
    expect(opts({})).toEqual({ id: "L1", what: "w" });
  });
  it("refuses a rec that isn't an option, one option, repeats, words that read as Good or Needs work, and a look with for", () => {
    expect(() => opts({ options: ["A", "B"], rec: "C" })).toThrow(/L1 not added: "rec" is one of its options, word for word \("A", "B"\)/);
    expect(() => opts({ options: ["A", "B"] })).toThrow(/"rec" is one of its options/);
    expect(() => opts({ rec: "A" })).toThrow(/"options" is a list of the choices/);
    expect(() => opts({ options: ["A"], rec: "A" })).toThrow(/two or more choices/);
    expect(() => opts({ options: ["A", "a"], rec: "A" })).toThrow(/the same choice twice/);
    expect(() => opts({ options: ["Good as is", "B"], rec: "B" })).toThrow(/reads as the look's own answer/);
    expect(() => opts({ options: ["A", "B"], rec: "A", for: "D1" })).toThrow(/a look for D1 takes its decide's options/);
  });
  it("through the CLI: refused with exit 1 and the queue unchanged; added with its options kept", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t239opts-"));
    try {
      const data = root + "/.ringmaster";
      fs.mkdirSync(data); fs.mkdirSync(root + "/shots");
      for (const f of ["a.png", "a-before.png"]) fs.writeFileSync(`${root}/shots/${f}`, "x");
      fs.writeFileSync(data + "/config.json", JSON.stringify({ name: "p", dataDir: ".ringmaster" }));
      const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
      git("init", "-q", "-b", "main"); fs.writeFileSync(root + "/f", "x"); git("add", "f"); git("commit", "-qm", "c");
      const later = new Date(Date.now() + 5000);
      for (const f of ["a.png", "a-before.png"]) fs.utimesSync(`${root}/shots/${f}`, later, later);
      const q = JSON.stringify({ decide: [], look: [] });
      fs.writeFileSync(data + "/decisions.json", q);
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
      const add = (l: object) => spawnSync("node", [path.resolve(__dirname, "../core/looks.mjs"), "add", JSON.stringify({ id: "L1", what: "w", feature: "f", branch: "main", kind: "feature", screenshot: "shots/a.png", target: "shots/a-before.png", ...l })],
        { env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: root + "/state", RINGMASTER_HARNESS: root + "/h", RINGMASTER_CONFIG: root + "/m.json", RINGMASTER_TMP: root + "/tmp" }, encoding: "utf8", cwd: root });
      const bad = add({ options: ["A", "B"], rec: "C" });
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('L1 not added: "rec" is one of its options');
      expect(fs.readFileSync(data + "/decisions.json", "utf8")).toBe(q);
      const good = add({ options: ["A", "B"], rec: "B" });
      expect(good.stderr).not.toContain("not added");
      expect(JSON.parse(fs.readFileSync(data + "/decisions.json", "utf8")).look[0]).toMatchObject({ options: ["A", "B"], rec: "B" });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});

const look = (l: object): Item => ({ kind: "look", id: "L1", title: "t", l: { id: "L1", what: "w", screenshot: "shots/a.png", ...l } });
const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(?:<[^>]+>)*([^<]+)/g)].map(m => m[1]);

describe("the board: a look's options", () => {
  it("lists the choices lettered, the rec marked (T238), their letter buttons then Needs work; the rec's answers Good", () => {
    const l = look({ options: ["Card", "Bar", "Glass"], rec: "Card" });
    const h = html(l);
    expect(h).toMatch(/data-option-row="a"[^>]*data-rec/);
    expect(h).toContain("The recommended option answers Good.");
    expect([...h.matchAll(/data-letter="([a-d])"/g)].map(m => m[1])).toEqual(["a", "b", "c"]);
    // the rows (each a button, its letter first), then the letter buttons and Needs work; no Good
    expect(buttons(h).filter(b => ["Good", "a", "b", "c", "Needs work"].includes(b))).toEqual(["a", "b", "c", "a", "b", "c", "Needs work"]);
    const ll = (l as Extract<Item, { kind: "look" }>).l;
    expect(["Card", "Bar"].map(o => lookAnswer(ll, o))).toEqual(["Good", "Bar"]);
    expect(itemMarkers(look({ options: ["Card", "Bar", "Glass"], rec: "Card" })).map(m => m.label)).toContain("3 options");
  });
  it("a look without options is as before", () => {
    const h = html(look({}));
    expect(h).not.toContain("PM recommends");
    expect(buttons(h).filter(b => ["Good", "Needs work"].includes(b))).toEqual(["Good", "Needs work"]);
    expect(itemMarkers(look({})).map(m => m.label)).not.toContain("options");
  });
  it("only Good merges: another option's words are no approval", () => {
    expect(lookApproves("Good")).toBe(true);
    expect(lookApproves("Bar")).toBe(false);
  });
});
