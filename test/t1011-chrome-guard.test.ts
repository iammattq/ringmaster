// T1011: agents' Chrome tool is refused on the board's own addresses (core/tool-guard.mjs boardAddress), for the PM and
// for members, and stays open on the previews' port and everywhere else.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { boardAddress, boardAddressRefusal } from "../core/tool-guard.mjs";
import { CORE, PM, ROOT, config, data, dir, env, git, repo } from "./helpers/harness";

const at = { port: 4777, remoteHost: "laptop.example-tail.ts.net" };
const NAV = "mcp__claude-in-chrome__navigate", BATCH = "mcp__claude-in-chrome__browser_batch";
const opens = (url: unknown) => boardAddress(NAV, { url, tabId: 1 }, at);

describe("the board's addresses", () => {
  it.each(["http://localhost:4777/", "http://localhost:4777/preview/feature-x/", "localhost:4777", " HTTP://LocalHost:4777/#/deck", "https://localhost:4777/", "http://localhost.:4777/",
    "http://127.0.0.1:4777/api/state", "127.0.0.1:4777", "http://127.1:4777/", "http://2130706433:4777/", "http://[::1]:4777/", "http://0.0.0.0:4777/", "http:localhost:4777", "view-source:http://localhost:4777/",
    "https://laptop.example-tail.ts.net", "https://laptop.example-tail.ts.net/preview/feature-x/", "laptop.example-tail.ts.net/p/ringmaster", "http://LAPTOP.example-tail.ts.net:4777/", "http://me@localhost:4777/"])("refuses %s", (url) => {
    expect(opens(url)).toBeInstanceOf(URL);
  });

  it.each(["http://localhost:4790/feature-x/", "http://127.0.0.1:4790/", "http://localhost:3000/", "http://localhost/", "https://laptop.example-tail.ts.net:8443/", "https://other.example-tail.ts.net/",
    "https://example.com/?next=http://localhost:4777/", "http://localhost:4777.example.com/", "back", "forward", "", undefined, 5, "http://"])("lets %s through", (url) => {
    expect(opens(url)).toBeNull();
  });

  it("reads the board's port and tailnet name it is given", () => {
    expect(boardAddress(NAV, { url: "http://localhost:4777/" }, { port: 5000, remoteHost: "" })).toBeNull();
    expect(boardAddress(NAV, { url: "http://localhost:5000/" }, { port: 5000, remoteHost: "" })).toBeInstanceOf(URL);
  });

  it("finds one inside a batch, and no batch or tool that opens nothing", () => {
    const shot = { name: "computer", input: { action: "screenshot", tabId: 1 } }, go = (url: string) => ({ name: "navigate", input: { url, tabId: 1 } });
    expect(boardAddress(BATCH, { actions: [go("http://localhost:4790/x/"), shot, go("http://localhost:4777/")] }, at)).toBeInstanceOf(URL);
    for (const actions of [[go("http://localhost:4790/x/"), shot], [shot], [], undefined, "x", [null, {}]]) expect(boardAddress(BATCH, { actions }, at)).toBeNull();
    expect(boardAddress("mcp__claude-in-chrome__computer", { url: "http://localhost:4777/" }, at)).toBeNull();
    for (const t of [null, undefined]) for (const tool of [NAV, BATCH]) expect(boardAddress(tool, t, at)).toBeNull();
  });

  it("says where the same preview opens, or where previews do", () => {
    expect(boardAddressRefusal(new URL("https://laptop.example-tail.ts.net/preview/feature-x/a.html?t=1#b"), 4790)).toContain("http://localhost:4790/feature-x/a.html?t=1#b");
    for (const p of ["/", "/preview/", "/preview/..%2f/"]) expect(boardAddressRefusal(new URL("http://localhost:4777" + p), 4790)).toContain("http://localhost:4790/<name>/");
  });
});

describe("the hook", () => {
  beforeEach(() => { config(); git("init", "-q", "-b", "main"); });
  const call = (tool_name: string, tool_input: unknown, extra: Record<string, string>) => {
    const r = spawnSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd: repo }), encoding: "utf8",
      env: env({ RINGMASTER_STATE_ROOT: dir + "/s", RINGMASTER_HOOK: "1", RINGMASTER_BOARD_PORT: "4777", ...extra }) });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  it.each([["the PM", PM], ["a member", { RINGMASTER_SLOT: "eng2" }]] as [string, Record<string, string>][])("refuses %s the board and counts it, and lets a preview open", (_who, extra) => {
    expect(call(NAV, { url: "http://localhost:4790/x/" }, extra)).toBeNull();
    expect(call(NAV, { url: "http://localhost:4777/" }, extra)?.permissionDecision).toBe("deny");
    expect(call(BATCH, { actions: [{ name: "navigate", input: { url: "localhost:4777" } }] }, extra)?.permissionDecision).toBe("deny");
    const rules = fs.readdirSync(data("metrics")).flatMap(f => fs.readFileSync(data("metrics/" + f), "utf8").trim().split("\n")).map(l => JSON.parse(l)).filter(e => e.kind === "refused").map(e => e.rule);
    expect(rules).toEqual(["board-in-chrome", "board-in-chrome"]);
  });

  it("is wired to the tools that open an address, and to no other Chrome tool", () => {
    for (const f of ["pm-settings.json", "team-settings.json"]) {
      const hooks = JSON.parse(fs.readFileSync(`${ROOT}/core/settings/${f}`, "utf8")).hooks.PreToolUse as { matcher: string; hooks: { command: string }[] }[];
      const m = hooks.filter(h => h.hooks.some(x => x.command.includes("tool-guard.mjs"))).map(h => h.matcher).join("|");
      expect(m.split("|").filter(x => x.includes("chrome")), f).toEqual([NAV, BATCH]);
    }
  });
});
