// T1028: the PM's doorbell gives a line about an idea whole: a Drop's names every card and ask that went.
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it } from "vitest";

// the plugin's hooks can't be imported by the board's tests: read as the doorbell's runner would, its own imports with it
const HOOKS = path.resolve(__dirname, "../doorbell/hooks");
const load = async (file: string): Promise<Record<string, unknown>> => {
  const seen = new Map<string, string>();
  const url = (f: string): string => {
    // (the pane's file is drawn, and Node can't strip that: the doorbell asks it only whether the PM is idle)
    if (f.endsWith(".tsx")) return "data:text/javascript,export const pmIdle = () => true";
    if (!seen.has(f)) {
      const js = stripTypeScriptTypes(fs.readFileSync(f, "utf8")).replace(/(from\s*)(['"])(\.[^'"]+)\2/g, (_m, from, q, rel) => {
        const at = path.resolve(path.dirname(f), rel), found = [at, `${at}.ts`, `${at}.tsx`].find(x => fs.existsSync(x) && fs.statSync(x).isFile());
        if (!found) throw new Error(`${rel} isn't there, from ${f}`);
        return `${from}${q}${url(found)}${q}`;
      });
      seen.set(f, "data:text/javascript;base64," + Buffer.from(js).toString("base64"));
    }
    return seen.get(f)!;
  };
  return import(url(path.join(HOOKS, file)));
};
const { lineFor } = (await load("bell.ts")) as { lineFor: (b: object) => string };

describe("a line about an idea", () => {
  it.each([
    ["tell", 'The designer pressed "Tell the PM" in the chat Q14. Answer in that chat: ringmaster reply chat Q14b "<answer>".\n\nOn T370, call the button "Resume",  not **Continue**'],
    ["drop", "The designer dropped an idea for good. Out of Queued: T12. Its studies, now deleted: T10, T11, T12. Start, resume or re-look none of them. Put aside when it was parked, now deleted: T40. Off their list, unanswered: L-T11, D-T11paint, 1 more of its own. Gone from To do: T13."],
    ["later", "Parked Q1 (Kites that fold flat, with a tail of three colours and a string of cotton). Out of Queued: T12, T14, T15."],
    ["proceed", "Proceed on Q1 (Kites that fold flat). Build it from the prototype at /preview/t10-fold/, with these words: thinner rods, please, and a longer tail."],
  ])("%s comes whole, once", (how, text) => {
    expect(text.length).toBeGreaterThan(70);
    expect(lineFor({ v: 1, at: "2026-12-26T01:00:00.000Z", kind: "idea", how, text })).toBe(text);
  });
  it("one with no words is said as any other", () => {
    for (const text of [undefined, "", 3]) expect(lineFor({ v: 1, at: "2026-12-26T01:00:00.000Z", kind: "idea", id: "Q1", text })).toMatch(/^The designer did something on the board \(idea: Q1/);
  });
});
