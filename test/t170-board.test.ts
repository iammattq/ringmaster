// T170: a released version's deploy on the board: its words, its states as markup (the confirm's click runs in a real
// browser: board/e2e/t170-capture.mjs), and the deploy-go action in memory (board/src/apply.mjs).
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { apply as typed } from "../board/src/apply.mjs";
import { DeployActions, deployWords, ReleaseActions } from "../board/src/Release";
import { releaseView } from "../board/src/release-lists";
import { day } from "../board/src/time";
import fx from "../board/e2e/fixture/releases.json";

const apply = typed as (s: unknown, a: unknown) => any;
const COMMAND = "git checkout v0.11.0 && vercel deploy --prod";
const deploy = (versions: Record<string, object> = {}, next: object | null = { version: "v0.11.0", command: COMMAND }) => ({ next, versions });
const html = (version: string, d: unknown, onDeploy: unknown = async () => true) => renderToStaticMarkup(createElement(DeployActions, { version, deploy: d as any, onDeploy: onDeploy as any }));
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));
const text = (h: string) => h.replace(/<[^>]+>/g, "");

describe("a deploy in words", () => {
  it("a press outranks a failure, a failure an earlier deploy; the date is the designer's local day", () => {
    expect(deployWords(undefined)).toBeNull();
    expect(deployWords({ deployedAt: "2026-11-25T18:00:00Z" })).toEqual({ tone: "done", text: `Deployed ${day("2026-11-25T18:00:00Z")}` });
    expect(deployWords({ deployedAt: "x", deployFailed: { at: "y", why: "not logged in" } })).toEqual({ tone: "failed", text: "Deploy failed: not logged in" });
    expect(deployWords({ deployFailed: { at: "y", why: "z" }, deploying: "w" })).toEqual({ tone: "busy", text: "Deploying…" });
  });
});

describe("Deploy's states", () => {
  it("the newest tag, never deployed: one green Deploy", () => {
    const h = html("v0.11.0", deploy());
    expect(buttons(h)).toEqual(["Deploy"]);
    expect(h).toContain("release-go");
    expect(h).toContain('data-deploy-step="ask"');
  });
  it("deployed: Deployed <day> and Deploy again", () => {
    const h = html("v0.11.0", deploy({ "v0.11.0": { deployedAt: "2026-11-25T18:00:00Z" } }));
    expect(buttons(h)).toEqual(["Deploy again"]);
    expect(text(h)).toContain(`Deployed ${day("2026-11-25T18:00:00Z")}`);
  });
  it("deploying: no button, Deploying… the PM is running it", () => {
    const h = html("v0.11.0", deploy({ "v0.11.0": { deploying: "2026-11-25T18:00:00Z" } }));
    expect(buttons(h)).toEqual([]);
    expect(text(h)).toContain("Deploying v0.11.0… the PM is running it.");
  });
  it("failed: the reason, and the button comes back", () => {
    const h = html("v0.11.0", deploy({ "v0.11.0": { deployFailed: { at: "x", why: "vercel: not logged in" } } }));
    expect(buttons(h)).toEqual(["Deploy"]);
    expect(text(h)).toContain("Deploy failed: vercel: not logged in");
  });
  it("an older version shows its state but no button; never deployed, nothing", () => {
    const d = deploy({ "v0.10.0": { deployedAt: "2026-11-20T18:00:00Z" } });
    expect(buttons(html("v0.10.0", d))).toEqual([]);
    expect(text(html("v0.10.0", d))).toContain("Deployed");
    expect(html("v0.9.0", d)).toBe("");
  });
  it("no deploy command, or no press to make: nothing", () => {
    expect(html("v0.11.0", null)).toBe("");
    expect(renderToStaticMarkup(createElement(DeployActions, { version: "v0.11.0", deploy: deploy() as any }))).toBe("");
  });
  it("the release dialog, once Released, carries Deploy for its version", () => {
    const v = { ...releaseView((fx as any)["15"].releases)!, version: "v0.11.0" };
    const h = renderToStaticMarkup(createElement(ReleaseActions, { v, phase: "released", onRelease: async () => true, deploy: deploy() as any, onDeploy: async () => true }));
    expect(text(h)).toContain("Released v0.11.0");
    expect(buttons(h)).toEqual(["Deploy"]);
    // not yet released: no Deploy
    expect(buttons(renderToStaticMarkup(createElement(ReleaseActions, { v, phase: "releasing", onRelease: async () => true, deploy: deploy() as any, onDeploy: async () => true })))).toEqual([]);
  });
});

describe("deploy-go, in memory", () => {
  const st = (versions: Record<string, object> = {}, d: unknown = deploy(versions)) => ({ todo: [], next: [], ids: { last: { T: 0, Q: 0, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null, releases: { latest: "v0.11.0", count: 0, lines: [], versions: [], targets: {}, next: "v0.12.0", nextKind: "minor", cut: null, deploy: d } });
  it("marks the newest tag deploying and clears a failure", () => {
    const s = apply(st({ "v0.11.0": { deployFailed: { at: "x", why: "y" }, deployedAt: "z" } }), { kind: "deploy-go", version: "v0.11.0", command: COMMAND }).state;
    expect(s.releases.deploy.versions["v0.11.0"]).toEqual({ deployedAt: "z", deploying: expect.any(String) });
  });
  it("refuses no deploy command, an older version, one already deploying", () => {
    expect(apply(st({}, null), { kind: "deploy-go", version: "v0.11.0", command: COMMAND }).error).toMatch(/no deploy command/);
    expect(apply(st(), { kind: "deploy-go", version: "v0.10.0", command: COMMAND }).error).toMatch(/newest release is v0\.11\.0/);
    expect(apply(st({ "v0.11.0": { deploying: "x" } }), { kind: "deploy-go", version: "v0.11.0", command: COMMAND }).error).toMatch(/already deploying/);
    expect(apply(st(), { kind: "deploy-go", version: "v0.11.0", command: "other" }).error).toMatch(/deploy command changed/);
    expect(apply(st(), { kind: "deploy-go", version: "v0.11.0" }).error).toMatch(/didn't say which command/);
  });
});
