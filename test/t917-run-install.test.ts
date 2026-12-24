// T917 (D-rev067, finding 8): the designer got `cd ~/Projects/ringmaster && ringmaster install`, untried, and it failed
// (R-T908install). A run item that runs `ringmaster install` calls a checkout's bin/ringmaster by its full path, and its
// `checked` names a dry run.
import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, data, dir, env, read, repo, write } from "./helpers/harness";

const OWN = "/home/me/Projects/ringmaster/bin/ringmaster";
const DRY = "dry run with a scratch HOME installed it cleanly";
const ask = (commands: string[], checked = DRY, extra: object = {}) => spawnSync("node", [`${CORE}/ask.mjs`, JSON.stringify({ kind: "run", id: "R-in", title: "Install the new version", what: "Run it.", checked, commands, ...extra })], { env: env(), encoding: "utf8", cwd: repo });
const runs = () => read(data("decisions.json")).run;
beforeEach(() => write(dir + "/machine.json", { source: "/home/me/Projects/ringmaster" }));

describe("ask: a run item that runs ringmaster install (T917)", () => {
  for (const cmd of [
    "cd ~/Projects/ringmaster && ringmaster install",
    "ringmaster install",
    "RINGMASTER_NO_TIMER=1 ringmaster  install",
    "./bin/ringmaster install",
    "~/Projects/ringmaster/bin/ringmaster install",
    "ssh mac 'ringmaster install'",
    "'ringmaster' install",
    'ringmaster "install"',
    "ringmaster 'install'",
    "ringmaster \\\n install",
    // the installed copy and its link aren't a checkout
    "/home/me/.local/bin/ringmaster install",
    "/home/me/.local/share/ringmaster/current/bin/ringmaster install",
    `${OWN} install && ringmaster install`,
  ]) {
    it(`refuses: ${JSON.stringify(cmd)}`, () => {
      const r = ask(["echo first", cmd]);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/^R-in not added: its commands run ".*ringmaster install", which only works from a Ringmaster checkout/);
      expect(r.stderr).toContain(`${OWN} install`);
      expect(runs()).toEqual([]);
    });
  }

  it("takes a checkout's bin/ringmaster by its full path, with a dry run in checked", () => {
    for (const [i, cmd] of [`${OWN} install`, `cd /tmp && ${OWN} install`, `"/Users/me/My Code/ringmaster/bin/ringmaster" install`, `ssh mac '${OWN} install'`].entries()) {
      const r = ask([cmd], i % 2 ? DRY : "Dry-run on the laptop: fine", { id: `R-${i}` });
      expect(r.status, `${cmd}: ${r.stderr}`).toBe(0);
    }
    expect(runs()).toHaveLength(4);
  });

  it("refuses one whose checked names no dry run", () => {
    for (const checked of ["a member read the script", "no dry run was done", "sent without a dry run", "the dry run was skipped", "dry run failed"]) {
      const r = ask([`${OWN} install`], checked);
      expect(r.status, checked).toBe(1);
      expect(r.stderr).toMatch(/^R-in not added: it runs ringmaster install, so "checked" names the dry run/);
      // the recipe leaves the live harness and machine config alone, whatever the shell has set
      expect(r.stderr).toContain(`env -i PATH="$PATH" HOME=<an empty folder> RINGMASTER_NO_TIMER=1 ${OWN} install`);
    }
    expect(runs()).toEqual([]);
  });

  it("says both reasons at once", () => {
    const r = ask(["ringmaster install"], "looked at it");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("only works from a Ringmaster checkout");
    expect(r.stderr).toContain("names the dry run");
  });

  it("leaves other commands alone", () => {
    const r = ask(["ringmaster sync", "pnpm install", "cd /srv/ringmaster\ninstall -m 755 a b", "ringmaster install-hooks", "/srv/not-ringmaster install", "bash ~/ringmaster/install.sh"], "a member ran them");
    expect(r.status, r.stderr).toBe(0);
  });
});
