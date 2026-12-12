// @vitest-environment jsdom
// T564: the T540 recheck's three minors on the kanban, held in its stylesheet (jsdom draws no layout; the pictures in
// the report show them at 1440, 1024 and 402): the column heads on one line at every width, the amber line of an In
// review card whole (a second line, never a cut lead), and the PM strip's lines on two lines that break between words.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { wholeWords } from "../board/src/ly1/PmLog";

const css = fs.readFileSync(path.resolve("board/src/ly1/shape/kanban.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The stylesheet with every @media and @container block taken out: what holds at every width. */
function everyWidth(text: string): string {
  let out = "", i = 0;
  while (i < text.length) {
    const at = text.indexOf("@", i);
    if (at < 0) { out += text.slice(i); break; }
    out += text.slice(i, at);
    let j = text.indexOf("{", at), depth = 1;
    for (j++; depth > 0 && j < text.length; j++) depth += text[j] === "{" ? 1 : text[j] === "}" ? -1 : 0;
    i = j;
  }
  return out;
}

/** The declarations of the rule with exactly this selector, in the rules that hold at every width. */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`).exec(everyWidth(css));
  expect(m, selector).not.toBeNull();
  return m![1]!;
}

describe("T564: the kanban's recheck minors", () => {
  it("a column head's title stays on one line at every width, cut with an ellipsis (not only under 1280)", () => {
    const h2 = rule("[data-shape] [data-column-head] h2");
    expect(h2).toMatch(/white-space:\s*nowrap/);
    expect(h2).toMatch(/text-overflow:\s*ellipsis/);
    expect(h2).toMatch(/overflow:\s*hidden/);
    expect(h2).toMatch(/min-width:\s*0/);
  });

  it("an In review card's amber line takes a second line at every width rather than cut its words; its age stays whole", () => {
    const line = rule(".rmb .card:has(.kb-meta) .kb-you-line");
    expect(line).toMatch(/white-space:\s*normal/);
    expect(line).toMatch(/-webkit-line-clamp:\s*2/);
    // the amber line is a .status-line too: the narrow block's `overflow-wrap: anywhere` (same weight, earlier) reaches it
    // under 1280, so its own rule must take the break back to between words
    expect(css).toMatch(/\.rmb \.card:has\(\.kb-meta\) \.status-line \{[^}]*overflow-wrap:\s*anywhere/);
    expect(line).toMatch(/overflow-wrap:\s*normal/);
    expect(css.indexOf(".rmb .card:has(.kb-meta) .kb-you-line {")).toBeGreaterThan(css.indexOf(".rmb .card:has(.kb-meta) .status-line {"));
    expect(rule(".rmb .card:has(.kb-meta) .kb-you-line .status-age")).toMatch(/white-space:\s*nowrap/);
    // it comes after the narrow block's status-line rules (same weight), so its whole age wins there too
    expect(css.lastIndexOf(".rmb .card:has(.kb-meta) .kb-you-line .status-age")).toBeGreaterThan(css.indexOf(".rmb .card:has(.kb-meta) .status-line .status-age"));
  });

  it("the PM strip's lines in the kanban take two lines that break between words, at every width", () => {
    const text = rule(".rmb .kb-strip .pm-text");
    expect(text).toMatch(/white-space:\s*normal/);
    expect(text).toMatch(/-webkit-line-clamp:\s*2/);
    // a whole word before the ellipsis: never broken inside a word
    expect(text).not.toMatch(/overflow-wrap:\s*anywhere|word-break:\s*break-all/);
  });
});

describe("T564: a PM line too long for its two lines ends on a whole word", () => {
  // jsdom draws nothing: a box of `cols` characters a line, two lines, its heights from its words (the probe's own)
  function box(cols: number) {
    const li = document.createElement("li"), el = document.createElement("span");
    el.className = "pm-text";
    li.appendChild(el); document.body.appendChild(li);
    Object.defineProperty(el, "clientWidth", { get: () => cols * 7 });
    const lines = (t: string) => {
      let n = 1, at = 0;
      for (const w of t.split(" ")) { const len = (at ? at + 1 : 0) + w.length; if (len > cols && at) { n++; at = w.length; } else at = len; }
      return n;
    };
    const desc = (k: "scrollHeight" | "clientHeight") => Object.getOwnPropertyDescriptor(HTMLElement.prototype, k);
    const saved = { s: desc("scrollHeight"), c: desc("clientHeight") };
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get(this: HTMLElement) { return lines(this.textContent ?? "") * 20; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return Math.min(2, lines(this.textContent ?? "")) * 20; } });
    const done = () => {
      li.remove();
      for (const [k, d] of [["scrollHeight", saved.s], ["clientHeight", saved.c]] as const) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d); else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    };
    return { el, li, done };
  }

  it("a line that fits is left whole; one that doesn't ends on its last whole word, an id never cut", () => {
    const { el, li, done } = box(16);
    try {
      expect(wholeWords(el, "Started T522: Show")).toBe("Started T522: Show");
      expect(wholeWords(el, "Started T522: Show the dry input")).toBe("Started T522: Show the dry…");
      // the id whole, and the ":" after it goes before the ellipsis
      expect(wholeWords(el, "Asked the designer L-T520: T520 · Light fades 10% per tile")).toBe("Asked the designer L-T520…");
      expect(wholeWords(el, "Merged T514: a b c d e f g h i j k")).toMatch(/^Merged T514: [a-k ]*[a-k]…$/);
      // the hidden copy is gone afterwards
      expect(li.children.length).toBe(1);
    } finally { done(); }
  });

  it("a box with no width yet (not laid out) keeps the whole line, for the CSS to cut", () => {
    const span = document.createElement("span");
    expect(wholeWords(span, "Asked the designer L-T520: T520 · Light fades 10% per tile")).toBe("Asked the designer L-T520: T520 · Light fades 10% per tile");
  });
});
