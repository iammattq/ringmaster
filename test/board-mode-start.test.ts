// T88: the page's mode (<html>.dark) is set synchronously at start, not left to applyTheme's async import, which
// sets it too since levain v0.3.3 but late, and never if the import fails.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const main = fs.readFileSync(path.join(import.meta.dirname, "..", "board", "src", "main.tsx"), "utf8");

describe("the board's mode at start (T88)", () => {
  it("sets ?mode= or the saved mode synchronously, before applyTheme", () => {
    const set = main.indexOf("setTheme(asked === 'light' || asked === 'dark' ? asked : getTheme());");
    expect(set).toBeGreaterThan(-1);
    expect(set).toBeLessThan(main.indexOf("const started = themeManager.applyTheme("));
    expect(main).toMatch(/import \{[^}]*\bgetTheme\b[^}]*\} from '@levain\/tokens'/);
  });
});
