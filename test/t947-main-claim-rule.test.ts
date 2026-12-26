// T947: "main does it too" about a safety point counts only once the command was put to main's version.
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "../playbook", f), "utf8");
/** The text from one heading up to the next. */
const section = (text: string, heading: string) => (text.split(`\n${heading}\n`)[1] ?? "").split(/\n#+ /)[0];

it("the PM's safety review keeps the point open until the member has tried it on main", () => {
  const line = section(read("pm/review.md"), "### Safety review at every tier").split("\n").find(l => l.includes('"main does it too"')) ?? "";
  expect(line).toContain('"main refuses it too"');
  expect(line).toContain("only after the member has put the command (or input) to main's version and reported the result");
  expect(line).toContain("Until then the point stays open: no `clear`, `--accept` or `--rec dismiss`");
});

it("a member of any kind says how it checked main", () => {
  // the shared part of Reporting, above the Claude and Gemini filing steps, so Codex reads it as its own too
  const line = section(read("MEMBER.md"), "## Reporting").split("\n").find(l => l.includes("main does it too")) ?? "";
  expect(line).toContain("## Security review");
  expect(line).toContain("say how you checked: put the exact command (or input) to main's version");
  expect(line).toContain("report what you tried, main's commit and main's answer");
  expect(line).toContain("Ask a guard about a command, never run it");
  expect(line).toContain("Until you have, the point stays open");
});
