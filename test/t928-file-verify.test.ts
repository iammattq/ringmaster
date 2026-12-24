// T928: `ask --file` never posts a command the PM's tool call doesn't show, a --file is read safely, and a run card says
// what its Done will run.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { ItemBody, type Item } from "../board/src/items";
import { ItemFace } from "../board/src/ly1/faces";
import { jsonFromFile } from "../core/looks.mjs";
import { CORE, PM, data, dir, env, read, repo, write } from "./helpers/harness";

const said = (r: ReturnType<typeof spawnSync>) => ({ code: r.status, out: String(r.stdout), err: String(r.stderr) });
const node = (script: string, ...a: string[]) => said(spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: env(PM), encoding: "utf8", cwd: repo, timeout: 20_000 }));
const bash = (line: string) => said(spawnSync("bash", ["-c", line], { env: env(PM), encoding: "utf8", cwd: repo, timeout: 20_000 }));
const RUN = { kind: "run", id: "R-pub", title: "Publish the study", what: "Publish it.", checked: "eng5 built the bundle", commands: ["echo hi"] };
const DECIDE = { id: "D-T1a", title: "Which colour for the header?", q: "It's two colours: which one?", rec: "Blue", options: ["Blue", "Red"], newBecause: "no colour is settled" };
const file = () => dir + "/item.json";
const queue = () => read(data("decisions.json"));
beforeEach(() => write(data("decisions.json"), { decide: [], look: [], run: [] }));

describe("1: a file never carries a verify", () => {
  it.each([["a run item", RUN], ["a decide", DECIDE]])("%s with one is refused, saying to pass it inline", (_, item) => {
    for (const verify of ["touch /tmp/t928-ran", "", null, 3]) {
      write(file(), { ...item, verify });
      const r = node("ask", "--file", file());
      expect(r.code, JSON.stringify(verify)).toBe(1);
      expect(r.err).toContain(`${item.id} not added: it carries "verify"`);
      expect(r.err).toContain("inline");
      expect(queue()).toEqual({ decide: [], look: [], run: [] });
    }
  });
  it("from a process substitution too", () => {
    write(file(), { ...RUN, verify: "true" });
    expect(bash(`node ${CORE}/ask.mjs --file <(cat ${file()})`)).toMatchObject({ code: 1, err: expect.stringContaining('it carries "verify"') });
  });
  it("without one the file posts, and inline keeps its verify", () => {
    write(file(), RUN);
    const r = node("ask", "--file", file());
    expect(r.code, r.err).toBe(0);
    const inline = node("ask", JSON.stringify({ ...RUN, id: "R-two", verify: " true " }));
    expect(inline.code, inline.err).toBe(0);
    expect(queue().run.map((x: { verify?: string }) => x.verify)).toEqual([undefined, "true"]);
  });
});

describe("2: what --file reads", () => {
  const from = (f: string) => { const args = ["--file", f]; return { wrong: jsonFromFile(args, 0), args }; };
  it("a named pipe, a folder, a device, a link and standard input are refused at once", () => {
    write(file(), DECIDE);
    fs.symlinkSync(file(), dir + "/link.json");
    spawnSync("mkfifo", [dir + "/pipe.json"]);
    for (const f of [dir + "/pipe.json", dir, "/dev/zero", dir + "/link.json", "/dev/stdin", "/dev/fd/0"]) {
      const r = node("ask", "--file", f);
      expect(r.code, f).toBe(2);
      expect(r.err, f).toContain(`${f} isn't a regular file`);
    }
  });
  it("the shell's own <(…) posts, for ask and for looks add", () => {
    write(file(), DECIDE);
    const r = bash(`node ${CORE}/ask.mjs --file <(cat ${file()})`);
    expect(r.code, r.err).toBe(0);
    expect(queue().decide.map((x: { id: string }) => x.id)).toEqual(["D-T1a"]);
    write(file(), { id: "L-T1", title: "The header", what: "The new header", branch: "feature/none", screenshot: "gone.png", target: "x.png" });
    expect(bash(`node ${CORE}/looks.mjs add --file <(cat ${file()})`).err).toContain("branch feature/none not found");
  });
  it("up to 1 MB, from a file or a <(…)", () => {
    const of = (bytes: number) => '"' + "a".repeat(bytes - 2) + '"';
    write(file(), of(1024 * 1024));
    expect(from(file())).toEqual({ wrong: "", args: [of(1024 * 1024)] });
    write(file(), of(1024 * 1024 + 1));
    expect(from(file()).wrong).toBe(`${file()} is over 1 MB, too big for an item`);
    expect(bash(`node ${CORE}/ask.mjs --file <(cat /dev/zero)`)).toMatchObject({ code: 2, err: expect.stringContaining("is over 1 MB") });
  });
  it("bad JSON is named by its file and place, with none of its text", () => {
    const bad: [string, string][] = [
      ["SECRET=hunter2", "line 1, column 1"],
      ['{\n  "a": 1,\n  "q": he said', "line 3, column 8"],
      ['{"q": "he said "yes" now"}', "line 1, column 17"],
      ['{"a": 1,}', "line 1, column 9"],
      ["[1, 2", "line 1, column 6"],
      ['{"a" 1}', "line 1, column 6"],
      ['{"a": 1} secret', "line 1, column 10"],
      ['{"a": "one\ntwo"}', "line 1, column 11"],
      ['["\\x"]', "line 1, column 3"],
      ["[1, 01]", "line 1, column 6"],
      ["[1}", "line 1, column 3"],
      ["", "line 1, column 1"],
      ["[".repeat(200_000), "line 1, column 200001"],
    ];
    for (const [text, place] of bad) {
      write(file(), text);
      expect(from(file()).wrong, text.slice(0, 40)).toBe(`${file()} isn't valid JSON: it breaks at ${place}`);
    }
  });
  it("the place is where JSON.parse itself says, when it says", () => {
    const good = '{"a": [1, -2.5e3, true, null, {"b\\n\\u00e9": "x"}], "c": {}, "d": []}';
    let compared = 0;
    for (let i = 0; i < good.length; i++) for (const text of [good.slice(0, i), good.slice(0, i) + "," + good.slice(i), good.slice(0, i) + good.slice(i + 1)]) {
      let why = "";
      try { JSON.parse(text); } catch (e) { why = (e as Error).message; }
      write(file(), text);
      const { wrong } = from(file());
      expect(wrong === "", text).toBe(why === "");
      const at = / at position (\d+)/.exec(why)?.[1];
      // inside a number, a word or an escape the item's reader names its start
      if (at === undefined || /number|escape|token/i.test(why)) continue;
      compared++;
      expect(wrong, text).toContain(`column ${Number(at) + 1}`);
    }
    expect(compared).toBeGreaterThan(50);
  });
});

describe("3: a run card says what Done will run", () => {
  const verify = 'test -f "dist/index.json" && echo <ok>', escaped = "test -f &quot;dist/index.json&quot; &amp;&amp; echo &lt;ok&gt;";
  const item = (extra: object): Item => ({ kind: "run", id: "R1", title: "Publish", r: { id: "R1", title: "Publish", what: "Do it.", commands: ["echo hi"], ...extra } });
  const body = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, project: "p", answer: async () => true }));
  const face = (it: Item) => renderToStaticMarkup(createElement(ItemFace, { it }));
  it("under its steps when opened, and on its For you card", () => {
    const html = body(item({ verify }));
    expect(html).toMatch(/<\/ol><p [^>]*data-run-verify/);
    expect(html).toContain(escaped);
    expect(face(item({ verify }))).toMatch(/data-run-verify/);
    expect(face(item({ verify }))).toContain(escaped);
  });
  it("nothing without one", () => {
    for (const extra of [{}, { verify: " " }]) for (const html of [body(item(extra)), face(item(extra))]) expect(html).not.toContain("data-run-verify");
  });
});
