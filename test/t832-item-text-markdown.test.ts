// T832: a decide's question, a look's text and a run's text and note read as the PM wrote them: paragraphs, lists, bold.
// A card's short preview says the same words plainly, plain text is as it was, and ask and looks add keep the line breaks.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemBody, type Item } from "../board/src/items";
import { AlarmFace, ItemFace } from "../board/src/ly1/faces";
import { Markdown } from "../board/src/markdown";
import { plainText } from "../board/src/mdBlocks";

const TEXT = "The map runs to the **bottom**.\n\nWhat moved:\n- For you floats\n- `+` floats too";
const HTML = '<p>The map runs to the <strong>bottom</strong>.</p><p>What moved:</p><ul><li>For you floats</li><li><code class="md-code">+</code> floats too</li></ul>';
const items = (text: string, own: string | null = "t"): Item[] => {
  const title = own ?? undefined;
  return [
    { kind: "decide", id: "D1", title: title ?? plainText(text), d: { id: "D1", title, q: text, options: ["A", "B"] } },
    { kind: "look", id: "L1", title: title ?? plainText(text), l: { id: "L1", title, what: text } },
    { kind: "run", id: "R1", title: title ?? plainText(text), r: { id: "R1", title, what: text, commands: [], note: text } },
  ];
};
const body = (item: Item) => renderToStaticMarkup(createElement(ItemBody, { item, project: "p", answer: async () => true }));
const face = (it: Item) => renderToStaticMarkup(createElement(ItemFace, { it }));

describe("an opened item", () => {
  it("draws its text as Markdown, a run's note too, small and muted", () => {
    for (const it of items(TEXT)) expect(body(it), it.kind).toContain(`<div class="md type-body">${HTML}</div>`);
    expect(body(items(TEXT)[2]!)).toContain(`<div class="md type-body-sm text-[var(--color-text-muted)]">${HTML}</div>`);
  });
  it("plain text is one paragraph, its words untouched", () => {
    const plain = "Run T825_LIVE_B64=x with HEAVY_OUT_DIR, over *.mjs and *.sh: 3 * 4 * 5 (1440x900).";
    for (const it of items(plain)) expect(body(it), it.kind).toContain(`<div class="md type-body"><p>${plain}</p></div>`);
  });
});

describe("a card's preview", () => {
  it("says the text in plain words", () => {
    for (const it of items(TEXT)) expect(face(it), it.kind).toContain('<p class="line">The map runs to the bottom. What moved: For you floats · + floats too</p>');
    expect(renderToStaticMarkup(createElement(AlarmFace, { r: { id: "W1", title: "t", what: "**Down** since 9", commands: [] } }))).toContain('<p class="line">Down since 9</p>');
  });
  it("an item with no title of its own isn't said twice", () => {
    expect(face(items(TEXT, null)[0]!)).toContain('<p class="line">2 options</p>');
  });
});

describe("plainText", () => {
  it("drops the marks and keeps plain text as it is", () => {
    expect(plainText("# Why\n\n_so_ **a `b`** [here](https://x.test)\n\n---\n\n1. one\n2. two\n\n| A | B |\n|---|---|\n| 1 | 2 |")).toBe("Why so a b here one · two A · B · 1 · 2");
    for (const s of ["", "Keep a_b_c, *.ts and *.md, 2 * 3 * 4", "One line.\nAnother."]) expect(plainText(s)).toBe(s);
  });
});

describe("the text keeps its own characters", () => {
  const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
  it("globs, powers and file names are plain, on the page and on a card", () => {
    for (const s of ["src/*.ts, test/*.ts", "(*.ts,*.js)", "2**8 and 3**9", "see __init__.py", "test/__tests__/a and b/__tests__/c", "src/**/*.ts and **/*.md", "5 * 3 * 2", "_a/_b", "src/*foo*/b", "lib*/*test*", "(*foo,*bar)", "__tests__/a.test.ts", "__tests__/__mocks__", "__init__/__main__.py", "__pycache__/*.pyc", "pass *args, then 2*3", "*.test* and *.spec*"]) {
      expect(html(s), s).toBe(`<div class="md type-body"><p>${s}</p></div>`);
      expect(plainText(s), s).toBe(s);
    }
  });
  it("marks on both sides of a slash work, on the page and on a card", () => {
    expect(html("**Good**/**Needs work**")).toContain("<p><strong>Good</strong>/<strong>Needs work</strong></p>");
    expect(html("_a_/_b_, *c*/*d*")).toContain("<p><em>a</em>/<em>b</em>, <em>c</em>/<em>d</em></p>");
    expect(html("**Good**/not yet, _this_/that")).toContain("<p><strong>Good</strong>/not yet, <em>this</em>/that</p>");
    expect(plainText("**Good**/**Needs work**, _a_/_b_")).toBe("Good/Needs work, a/b");
    expect(plainText("**a**/**b**/_c_")).toBe("a/b/c");
  });
  it("a numbered list keeps its numbers across blank lines", () => {
    expect(html("1. one\n\n2. two")).toContain('<ol><li>one</li></ol><ol start="2"><li>two</li></ol>');
  });
  it("a link the page can't open says its address", () => {
    expect(html("[the report](private/tasks/T1.md)")).toContain("<p>the report (private/tasks/T1.md)</p>");
  });
  it("marks round a word still work", () => {
    expect(html("**T50**s, *T825*s, **.ringmaster**, (*so*).")).toContain("<p><strong>T50</strong>s, <em>T825</em>s, <strong>.ringmaster</strong>, (<em>so</em>).</p>");
    expect(html("a__b__c and x_y_z")).toContain("<p>a__b__c and x_y_z</p>");
    expect(html("(_so_) __very__ *near* it")).toContain("<p>(<em>so</em>) <strong>very</strong> <em>near</em> it</p>");
  });
});

describe("the commands", () => {
  it("ask (a decide and a run) and looks add keep the line breaks", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t832-"));
    try {
      const data = root + "/.ringmaster";
      fs.mkdirSync(data); fs.mkdirSync(root + "/shots");
      fs.writeFileSync(data + "/config.json", JSON.stringify({ name: "p", dataDir: ".ringmaster" }));
      fs.writeFileSync(data + "/decisions.json", JSON.stringify({ decide: [], look: [], run: [] }));
      const git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: root });
      git("init", "-q", "-b", "main"); fs.writeFileSync(root + "/f", "x"); git("add", "f"); git("commit", "-qm", "c");
      const later = new Date(Date.now() + 5000);
      for (const f of ["a.png", "a-before.png"]) { fs.writeFileSync(`${root}/shots/${f}`, "x"); fs.utimesSync(`${root}/shots/${f}`, later, later); }
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) env[k] = v;
      const run = (script: string, ...args: string[]) => {
        const r = spawnSync("node", [path.resolve(__dirname, "../core/" + script), ...args], { encoding: "utf8", cwd: root,
          env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: root + "/state", RINGMASTER_HARNESS: root + "/h", RINGMASTER_CONFIG: root + "/m.json", RINGMASTER_TMP: root + "/tmp" } });
        expect(r.status, r.stderr).toBe(0);
      };
      run("ask.mjs", JSON.stringify({ id: "D1", feature: "f", title: "t", q: TEXT, rec: "A", options: ["A", "B"], newBecause: "new" }));
      run("ask.mjs", JSON.stringify({ kind: "run", id: "R1", title: "t", what: TEXT, checked: "ran it", commands: ["true"] }));
      run("looks.mjs", "add", JSON.stringify({ id: "L1", title: "t", what: TEXT, feature: "f", branch: "main", kind: "feature", screenshot: "shots/a.png", target: "shots/a-before.png" }));
      const q = JSON.parse(fs.readFileSync(data + "/decisions.json", "utf8"));
      expect(q.decide[0].q).toBe(TEXT);
      expect(q.look[0].what).toBe(TEXT);
      expect(q.run[0].what).toBe(TEXT + " Checked: ran it");
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
