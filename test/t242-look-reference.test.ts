// T242: a look shows one thumbnail, the After picture, and tapping it opens the before-and-after slider (Before | After,
// or Reference | After when the look copies a design: `"reference": true` on looks add). `looks add` refuses a
// `reference` that isn't a boolean. The dialog's markup here; the slider itself runs in board/e2e/t242-capture.mjs.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ItemBody, itemMarkers, type Item } from "../board/src/items";

let root: string;
const data = () => root + "/.ringmaster";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t242-"));
  fs.mkdirSync(root + "/shots");
  for (const f of ["row-after.png", "row-before.png"]) fs.writeFileSync(`${root}/shots/${f}`, "x");
  fs.mkdirSync(data());
  fs.writeFileSync(data() + "/config.json", JSON.stringify({ name: "p", dataDir: ".ringmaster" }));
  fs.writeFileSync(data() + "/decisions.json", JSON.stringify({ decide: [], look: [] }));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function add(look: object) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) env[k] = v;
  return spawnSync("node", [path.resolve(__dirname, "../core/looks.mjs"), "add", JSON.stringify({ id: "L1", what: "the row", target: "shots/row-before.png", ...look }), "--capture", "shots/row-after.png"],
    { env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: root + "/state", RINGMASTER_HARNESS: root + "/h", RINGMASTER_CONFIG: root + "/m.json", RINGMASTER_TMP: root + "/tmp" }, encoding: "utf8", cwd: root });
}

describe("looks add: a look's reference flag (T242)", () => {
  it("refuses a reference that isn't true or false, the queue unchanged", () => {
    const q = fs.readFileSync(data() + "/decisions.json", "utf8");
    for (const bad of ["yes", 1, null, "true"]) {
      const r = add({ reference: bad });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`L1 not added: "reference" is true (the target is a design the work copies) or false, not ${JSON.stringify(bad)}`);
    }
    expect(fs.readFileSync(data() + "/decisions.json", "utf8")).toBe(q);
  });
});

const look = (l: object): Item => ({ kind: "look", id: "L1", title: "t", l: { id: "L1", what: "w", screenshot: "shots/a.png", target: "shots/b.png", ...l } });
const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));
const thumbs = (h: string) => h.match(/data-thumb="true"[^>]*>/g) ?? [];

describe("a look's dialog: one After thumbnail (T242)", () => {
  it("a paired look: one thumbnail, the After, a button that opens the pair; the Before isn't a thumbnail", () => {
    const h = html(look({}));
    expect(thumbs(h)).toHaveLength(1);
    expect(thumbs(h)[0]).toMatch(/<button[^>]*aria-label="View After"|aria-label="View After"/);
    expect(h).toMatch(/<img[^>]*alt="After"/);
    expect(h).not.toMatch(/alt="(Before|Target|This build|Reference)"/);
  });
  it("a reference look: the same one After thumbnail", () => {
    const h = html(look({ reference: true }));
    expect(thumbs(h)).toHaveLength(1);
    expect(h).toMatch(/<img[^>]*alt="After"/);
  });
  it("a noBefore look keeps its one After thumbnail; its non-image target is a link", () => {
    const h = html(look({ target: "https://example.com/brief", noBefore: "a brand-new screen" }));
    expect(thumbs(h)).toHaveLength(1);
    expect(h).toMatch(/<img[^>]*alt="After"/);
    expect(h).toMatch(/<a href="https:\/\/example.com\/brief"[^>]*>[\s\S]*?Target<\/a>/);
  });
  it("D-T242label: no word under the look's one picture (paired, reference or noBefore); its alt still says After", () => {
    for (const l of [{}, { reference: true }, { target: "https://example.com/brief", noBefore: "new" }]) {
      const h = html(look(l));
      expect(h).not.toMatch(/<span class="type-caption block truncate[^"]*">After<\/span>/);
      expect(h).not.toMatch(/>After</);
      expect(h).toMatch(/<img[^>]*alt="After"/);
    }
  });
  it("a noBefore look's image target keeps its Target caption", () => {
    expect(html(look({ target: "shots/b.png", noBefore: "new" }))).toMatch(/<span class="type-caption block truncate[^"]*">Target<\/span>/);
  });
  it("the card's image count follows: 1 for a paired look", () => {
    expect(itemMarkers(look({})).find(m => m.title?.includes("image"))?.label).toBe("1");
  });
});
