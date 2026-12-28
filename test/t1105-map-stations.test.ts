// T1105: the Flow map shows PR checks and Landing CI only for a project that uses them, by its own config, or while a card
// is at one. The rule is the server's (core/board/map-stations.mjs), on the board's state as `mapStations`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "map-stations-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { mapStations } = await import("../core/board/map-stations.mjs");
const { readState } = await import("../core/board/state.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };

const devRemote = "https://github.com/lantern/lantern-dev";
describe("which of the two stations a project uses", () => {
  it.each([
    ["a devRemote: both", { devRemote }, true, true],
    ["no devRemote: neither", {}, false, false],
    ["an empty or blank devRemote is none", { devRemote: "  " }, false, false],
    ["a devRemote that isn't text is none", { devRemote: true }, false, false],
    ["landing on without a devRemote: Landing CI alone", { landing: true }, false, true],
    ["landing off with a devRemote: PR checks alone", { devRemote, landing: false }, true, false],
    ["landing off without one", { landing: false }, false, false],
    ["a bad landing counts as used", { landing: "yes" }, false, true],
    ["a landing of null is a bad one", { devRemote, landing: null }, true, true],
    ["no config at all", undefined, false, false],
  ])("%s", (_, config, checks, landing) => expect(mapStations(config)).toEqual({ checks, landing }));

  it("is on the board's state, from that project's own config", () => {
    const repo = (name: string, more: object) => { put(`${dir}/${name}/.ringmaster/config.json`, { name, ...more }); return `${dir}/${name}`; };
    const all = [repo("lantern", { devRemote }), repo("kite", { landing: true }), repo("moss", {})];
    put(dir + "/machine.json", { projects: all });
    expect(all.map(p => readState(p).mapStations)).toEqual([{ checks: true, landing: true }, { checks: false, landing: true }, { checks: false, landing: false }]);
  });
});
