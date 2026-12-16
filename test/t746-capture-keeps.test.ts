import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("interrupted PC captures", () => {
  const h = heavyE2E();
  const args = ["frames", "--kind", "capture", "--on", "pc", "--out", "frames"];
  const env = { HEAVY_BRANCH: "feature/t746-capture-keeps" };

  it.each([143, 124, 76])("keeps the pair on exit %i and resumes without counting it twice", { timeout: 30000 }, async (code) => {
    const { dir, laptop, home } = h.paths();
    fs.writeFileSync(laptop + "/.gitignore", "frames/\n");
    fs.writeFileSync(laptop + "/capture.sh", `
      echo before > frames/a.png
      echo after > frames/b.png
      sleep 15
    `);
    const job = h.heavyAsync([...args, "--limit", code === 124 ? "0.016" : "none", "bash", "capture.sh"],
      code === 76 ? { ...env, STUB_DROP: "2", STUB_DROP_ON: "capture.sh", STUB_SCALE: "60" } : env);
    if (code === 143) {
      const cards = dir + "/locks/heavy-jobs";
      await expect.poll(() => fs.existsSync(home + "/proj/frames/b.png"), { timeout: 8000 }).toBe(true);
      const pid = Number(fs.readdirSync(cards)[0].replace(/\.json$/, ""));
      process.kill(pid, "SIGTERM");
    }
    const r = await job;
    expect(r.code).toBe(code);
    expect(fs.existsSync(laptop + "/frames/a.png")).toBe(true);
    expect(fs.readFileSync(laptop + "/frames/b.png", "utf8")).toBe("after\n");
    expect(r.err).toContain("cut off: 2 files kept in ");
    console.log(code, r.err.split("\n").find(line => line.includes("cut off:")));
    expect(r.out).toContain("2 of 24 pictures");
    const resumed = h.heavy([...args, "--resume", "bash", "-ec", `
      cd "$HEAVY_OUT"
      test "$(cat a.png)" = before
      test "$(cat b.png)" = after
      echo new > c.png
    `], env);
    expect(resumed.code).toBe(0);
    expect(resumed.out).toContain("3 of 24 pictures");
    expect(fs.readFileSync(laptop + "/frames/c.png", "utf8")).toBe("new\n");
  });

  it("waits for the PC shutdown trap and returns only to the launcher folder", { timeout: 20000 }, async () => {
    const { dir, laptop, home } = h.paths();
    const local = dir + "/returned";
    const job = h.heavyAsync([...args, "bash", "-c", `
      trap 'sleep 0.3; echo finished > "$HEAVY_OUT/end.png"; exit' TERM
      touch "$HEAVY_OUT/ready"
      sleep 10
    `], { ...env, HEAVY_OUT_LOCAL: local, HEAVY_RESULT: dir + "/result.json" });
    await expect.poll(() => fs.existsSync(home + "/proj/frames/ready"), { timeout: 8000 }).toBe(true);
    const pid = Number(fs.readdirSync(dir + "/locks/heavy-jobs")[0].replace(/\.json$/, ""));
    process.kill(pid, "SIGTERM");
    expect((await job).code).toBe(143);
    expect(fs.readFileSync(local + "/end.png", "utf8")).toBe("finished\n");
    expect(fs.existsSync(laptop + "/frames")).toBe(false);
    expect(JSON.parse(fs.readFileSync(dir + "/result.json", "utf8"))).toMatchObject({ ran: false, filesReturned: true });
  });

  it("reports a failed recovery once and preserves the exit code", () => {
    const r = h.heavy([...args, "--limit", "0.016", "sleep", "10"], { ...env, HEAVY_RSYNC: "false" });
    expect(r.code).toBe(124);
    expect(r.err.match(/cut off:.*$/gm)).toEqual(["cut off: couldn't bring back frames from the pc"]);
  });

  it.each(["missing", "empty"])("warns once and runs normally with a %s launcher folder", (state) => {
    const local = h.paths().dir + "/returned";
    if (state === "empty") fs.mkdirSync(local);
    const r = h.heavy([...args, "--resume", "bash", "-c", 'echo done > "$HEAVY_OUT/new.png"; exit 3'],
      { ...env, HEAVY_OUT_LOCAL: local });
    expect(r.err.match(/nothing to resume from:.*$/gm)).toEqual([`nothing to resume from: ${local} is empty`]);
    expect(r.code).toBe(3);
    expect(fs.readFileSync(local + "/new.png", "utf8")).toBe("done\n");
  });

  it("sweeps only day-old seed directories directly under the PC home", () => {
    const { home, laptop } = h.paths();
    const old = new Date(Date.now() - 25 * 3600_000);
    const stale = home + "/.heavy-seed-abandoned";
    const keep = [home + "/.heavy-seed", home + "/other/.heavy-seed-nested"];
    for (const folder of [stale, ...keep, laptop + "/frames"]) {
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(folder + "/a.png", "frame");
      fs.utimesSync(folder, old, old);
    }
    fs.mkdirSync(home + "/.heavy-seed-recent");
    fs.symlinkSync(keep[0], home + "/.heavy-seed-link");
    fs.writeFileSync(home + "/.heavy-seed-file", "");
    fs.utimesSync(home + "/.heavy-seed-file", old, old);
    const r = h.heavy([...args, "--resume", "bash", "-c", 'test -f "$HEAVY_OUT/a.png"'], env);
    expect(r.code).toBe(0);
    expect(fs.existsSync(stale)).toBe(false);
    for (const folder of keep) expect(fs.existsSync(folder + "/a.png")).toBe(true);
    expect(fs.readdirSync(home).filter(n => n.startsWith(".heavy-seed-")).sort())
      .toEqual([".heavy-seed-file", ".heavy-seed-link", ".heavy-seed-recent"]);
  });

  it.each(["deadline", "second SIGTERM"])("ends a stalled recovery on %s and releases the laptop slot", { timeout: 20000 }, async (reason) => {
    const { dir, home } = h.paths();
    const stall = dir + "/rsync";
    fs.writeFileSync(stall, '#!/bin/sh\ntouch "$STUB_HOME/recovering"\nsleep 12\n', { mode: 0o755 });
    const deadline = reason === "deadline";
    const job = h.heavyAsync([...args, "bash", "-c", 'touch "$HEAVY_OUT/ready"; sleep 10'],
      { ...env, HEAVY_RSYNC: stall, HEAVY_RECOVERY_MS: deadline ? "1500" : "10000" });
    await expect.poll(() => fs.existsSync(home + "/proj/frames/ready"), { timeout: 8000 }).toBe(true);
    const pid = Number(fs.readdirSync(dir + "/locks/heavy-jobs")[0].replace(/\.json$/, ""));
    const start = Date.now();
    process.kill(pid, "SIGTERM");
    await expect.poll(() => fs.existsSync(home + "/recovering"), { timeout: 4000 }).toBe(true);
    if (!deadline) process.kill(pid, "SIGTERM");
    const r = await job;
    const elapsed = Date.now() - start;
    if (deadline) expect(elapsed).toBeGreaterThanOrEqual(1400);
    expect(elapsed).toBeLessThan(5000);
    expect(r.code).toBe(143);
    expect(r.err).toContain("cut off: couldn't bring back frames from the pc");
    expect(h.sh(dir, "flock", "-n", dir + "/locks/heavy-pc.lock", "true")).toBe("");
  });

  it("requires a capture and explicit --out to resume", () => {
    for (const flags of [["--kind", "suite", "--out", "frames"], ["--kind", "capture"]]) {
      const r = h.heavy(["frames", ...flags, "--resume", "true"], { CAPDIR: "frames" });
      expect(r.code).toBe(2);
      expect(r.err).toContain("--resume");
    }
  });
});
