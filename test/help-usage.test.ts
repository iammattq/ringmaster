// T465 (D-T464 A): `ringmaster status --help` printed a stack trace (the JSON parse), and `ringmaster next add --help`
// queued a card named "--help". Each now prints its usage and writes nothing.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, PM, data, env, read, write } from "./helpers/harness";

const run = (script: string, ...a: string[]) => {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...a], { env: env(PM), encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const boardText = () => fs.readFileSync(data("team-status.json"), "utf8");

describe("ringmaster status --help (T465)", () => {
  it("--help and -h print the usage, naming the JSON form and the park, and write nothing", () => {
    const before = boardText();
    for (const flag of ["--help", "-h"]) {
      const r = run("status", flag);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain(`ringmaster status '{"<name>":"<now>"|null, ...}'`);
      expect(r.out).toContain("--park <name>");
      expect(r.err).not.toMatch(/SyntaxError|at JSON\.parse/);
    }
    expect(boardText()).toBe(before);
  });

  it("an argument that isn't JSON is refused with the usage, not a stack trace", () => {
    const r = run("status", "eng1 is on T5");
    expect(r.code).toBe(2);
    expect(r.err).toContain("not JSON: eng1 is on T5");
    expect(r.err).toContain("usage: ringmaster status");
    expect(r.err).not.toMatch(/SyntaxError|at JSON\.parse/);
  });

  it("no argument is still a usage error", () => {
    const r = run("status");
    expect(r.code).toBe(2);
    expect(r.err).toContain("usage: ringmaster status");
  });

  it("a JSON object still sets the line", () => {
    write(data("team-status.json"), { updated: "x", people: [{ who: "eng1" }], done: [] });
    const r = run("status", '{"eng1": "T5: the rim"}');
    expect(r.code, r.err).toBe(0);
    expect(read(data("team-status.json")).people[0].now).toBe("T5: the rim");
  });
});

describe("ringmaster next add --help (T465)", () => {
  it("add --help and add -h print add's usage and queue no card", () => {
    for (const flag of ["--help", "-h"]) {
      const r = run("next", "add", flag);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain("usage: ringmaster next add '<text>'");
      expect(r.out).toContain('--hold "<reason>"');
    }
    expect(fs.existsSync(data("next.json")) ? read(data("next.json")) : []).toEqual([]);
  });

  it("--help after the text queues nothing either", () => {
    const r = run("next", "add", "the rim glows", "--help");
    expect(r.code).toBe(0);
    expect(fs.existsSync(data("next.json")) ? read(data("next.json")) : []).toEqual([]);
  });

  it("next --help prints the whole usage, hold's reason included", () => {
    const r = run("next", "--help");
    expect(r.code).toBe(0);
    expect(r.out).toContain('hold <n|id> "<reason>"');
  });

  it("a plain add still queues the card", () => {
    const r = run("next", "add", "the rim glows");
    expect(r.code, r.err).toBe(0);
    expect(read(data("next.json"))[0]).toMatchObject({ text: "the rim glows" });
  });
});
