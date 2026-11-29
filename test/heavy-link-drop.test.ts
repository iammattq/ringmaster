// `ringmaster heavy` (core/heavy.mjs): a job whose link to the pc drops (T284), end to end with SSH stubbed (split from
// heavy.test.ts, T335; the setup is test/helpers/heavy-e2e.ts's).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("ringmaster heavy end to end, ssh stubbed", () => {
  const h = heavyE2E();
  let dir: string, laptop: string, home: string;
  beforeEach(() => ({ dir, laptop, home } = h.paths()));
  const { heavy } = h;

  describe("a job whose link to the pc drops (T284)", () => {
    const cards = () => dir + "/locks/heavy-jobs";
    const cardsNow = () => (fs.existsSync(cards()) ? fs.readdirSync(cards()).map((f) => JSON.parse(fs.readFileSync(`${cards()}/${f}`, "utf8"))) : []);
    beforeEach(() => fs.writeFileSync(laptop + "/long.sh", "echo started; sleep 30; echo never\n"));

    it("stops within the keepalive's window with exit 76 and the line, and leaves a lost card", { timeout: 20_000 }, () => {
      // 15 s x 4 keepalives at 60 to the second: ssh gives up 1 s after the pc goes silent
      const r = heavy(["t284", "--kind", "suite", "--on", "pc", "bash", "long.sh"], { STUB_DROP: "2.5", STUB_DROP_ON: "long.sh", STUB_SCALE: "60" });
      const gaveUp = Date.now() / 1000 - Number(fs.readFileSync(home + "/dropped-at", "utf8"));
      expect(r.code).toBe(76);
      expect(r.out).toContain("started");
      expect(r.out).not.toContain("never");
      expect(r.err).toContain("Timeout, server pc-host not responding.");
      expect(r.err).toContain("ringmaster heavy: lost the PC after 1 min: the link dropped");
      expect(r.err).toContain("Exit 76.");
      expect(r.out).toMatch(/on the pc \(exit 76\)/);
      expect(gaveUp).toBeLessThan(5);
      expect(cardsNow()).toEqual([expect.objectContaining({ tree: fs.realpathSync(laptop), label: "t284", machine: "pc", state: "lost", lost: "lost the PC after 1 min" })]);
      // the laptop's pc slot went with it
      expect(execFileSync("flock", ["-n", dir + "/locks/heavy-pc.lock", "true"]).toString()).toBe("");
      // the member's next job in that tree takes the lost card down
      fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
      expect(heavy(["t284", "--kind", "suite", "--on", "pc", "bash", "ok.sh"]).code).toBe(0);
      expect(cardsNow()).toEqual([]);
    });

    it("passes the keepalive to the job's ssh: without one the stand-in hangs, as a real dropped link does", { timeout: 20_000 }, () => {
      // the stand-in gives up only when told a keepalive; heavy tells it, so this ends rather than hanging 30 s
      const t = Date.now();
      const r = heavy(["t284", "--on", "pc", "bash", "long.sh"], { STUB_DROP: "0.2", STUB_DROP_ON: "long.sh", STUB_SCALE: "60" });
      expect(r.code).toBe(76);
      expect(Date.now() - t).toBeLessThan(15_000);
    });

    it("keeps a command's own exit codes: 0, a failure, even its own 255", () => {
      fs.writeFileSync(laptop + "/ok.sh", "echo ok\n");
      fs.writeFileSync(laptop + "/x255.sh", "exit 255\n");
      expect(heavy(["t", "--on", "pc", "bash", "ok.sh"]).code).toBe(0);
      expect(heavy(["t", "--on", "pc", "bash", "job.sh"]).code).toBe(3);
      const own = heavy(["t", "--on", "pc", "bash", "x255.sh"]);
      expect(own.code).toBe(255);
      expect(own.err).not.toContain("lost the PC");
      expect(cardsNow()).toEqual([]);
    });
  });
});
