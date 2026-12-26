// T368, T370: the site's deploy (site/build.sh, run by vercel.json) is the Next.js static export in site/, on levain DS (T388: site/deploy.sh puts it live).
// It serves the repo's own install.sh at /install.sh and the pinned levain's generated themes at /levain/themes.css, both
// byte for byte, so neither can drift; site/ names no colour of its own; and levain is pinned where the board pins it.
// The build needs site/node_modules: `pnpm install --dir site` by hand; on the PC, ringmaster heavy installs it itself, since it
// installs from every pnpm-lock.yaml at the root or one folder down when one changes or its node_modules is missing (core/heavy.mjs, remoteScript).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
// reads: site vercel.json .vercelignore install.sh
const SITE = `${ROOT}/site`;
const LEVAIN = `${SITE}/node_modules/@levain/tokens`;
const json = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

/** Every source file in site/ that's ours: not installed, built, locked or captured. */
function sources(dir = SITE): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) return ["node_modules", ".next", "out"].includes(e.name) ? [] : sources(f);
    return e.name === "pnpm-lock.yaml" || e.name === "next-env.d.ts" ? [] : [f];
  });
}

/** Colour literals: #rgb, #rrggbb, #rrggbbaa, rgb()/rgba()/hsl()/hsla(). */
const RAW_COLOUR = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b(?![0-9a-z_-])|\b(?:rgba?|hsla?)\(/gi;

describe("the site's sources", () => {
  it("name no colour: every one is a levain token", () => {
    const hits = sources().flatMap(f => {
      const text = fs.readFileSync(f, "utf8");
      return [...text.matchAll(RAW_COLOUR)].map(m => `${path.relative(ROOT, f)}:${text.slice(0, m.index).split("\n").length}: ${m[0]}`);
    });
    expect(hits).toEqual([]);
  });

  it("the colour check catches a hex or rgb value, and lets the page's anchors by", () => {
    const find = (s: string) => [...s.matchAll(RAW_COLOUR)].map(m => m[0]);
    expect(find("color: #3A4FC8; background: #fff; box-shadow: 0 0 0 1px rgba(0,0,0,.1)")).toEqual(["#3A4FC8", "#fff", "rgba("]);
    expect(find('href="#start" href="#top" href="#how" href="#fade"')).toEqual([]);
  });

  it("pin levain at the board's commit", () => {
    const site = json(`${SITE}/package.json`).dependencies, board = json(`${ROOT}/board/package.json`).dependencies;
    for (const p of ["@levain/tokens", "@levain/ui-react"]) expect(site[p], p).toBe(board[p]);
    const commit = site["@levain/tokens"].match(/#([0-9a-f]{40})/)?.[1];
    expect(commit).toBeTruthy();
    expect(fs.readFileSync(`${SITE}/pnpm-lock.yaml`, "utf8")).toContain(`levain-ds/tar.gz/${commit}#path:packages/tokens`);
  });

  it("has vercel.json install site/'s packages, run that build and publish its folder", () => {
    const v = json(`${ROOT}/vercel.json`);
    // T388: with no lockfile at the upload's root, Vercel's own pnpm is too old for site/'s lockfile: site/'s pnpm runs it
    const pnpm = json(`${SITE}/package.json`).packageManager;
    expect(pnpm).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
    expect(v.installCommand).toBe(`npx --yes ${pnpm} install --dir site --frozen-lockfile`);
    expect(v.buildCommand).toBe("site/build.sh dist");
    expect(v.outputDirectory).toBe("dist");
  });

  it("has .vercelignore let up only vercel.json, install.sh and site/'s sources (T388)", () => {
    const rules = fs.readFileSync(`${ROOT}/.vercelignore`, "utf8").split("\n").filter(l => l && !l.startsWith("#"));
    expect(rules[0]).toBe("/*");
    expect(rules.filter(r => r.startsWith("!"))).toEqual(["!/vercel.json", "!/install.sh", "!/site"]);
    for (const r of ["/site/node_modules", "/site/out", "/site/.next", "/site/deploy.sh", "/site/capture.mjs", "/site/storyboard.mjs", "/site/**/.*"]) expect(rules, r).toContain(r);
  });
});

describe("the build", () => {
  let out = "";
  let html = "";
  beforeAll(() => {
    out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "t370-site-")), "dist");
    const r = spawnSync("bash", [`${SITE}/build.sh`, out], { encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    html = fs.readFileSync(`${out}/index.html`, "utf8");
  }, 300_000);
  afterAll(() => { if (out) fs.rmSync(path.dirname(out), { recursive: true, force: true }); });

  it("serves install.sh byte for byte the repo's", () => {
    expect(fs.readFileSync(`${out}/install.sh`)).toEqual(fs.readFileSync(`${ROOT}/install.sh`));
    expect(html).toContain("curl -fsSL https://ringmasterai.dev/install.sh | bash");
  });

  it("serves levain's themes byte for byte the pinned commit's, and the page links them and wears Cobalt Warm", () => {
    expect(fs.readFileSync(`${out}/levain/themes.css`)).toEqual(fs.readFileSync(`${LEVAIN}/generated/themes.css`));
    expect(html).toContain('href="/levain/themes.css"');
    expect(html).toContain('data-levain-theme="cobalt-warm"');
    expect(fs.readFileSync(`${out}/levain/themes.css`, "utf8")).toContain('[data-levain-theme="cobalt-warm"]');
  });

  it("inlines levain's Inter type preset (Default), with its desktop sizes from md", () => {
    const preset = Object.values(json(`${LEVAIN}/generated/typographyV2.json`) as Record<string, { name: string; vars: Record<string, string> }>).find(p => p.name === "Default")!;
    expect(html).toContain(`--type-family-sans:${preset.vars["type-family-sans"]};`);
    // levain generates the display's and headings' desktop sizes but applies none of them; the page switches them at md
    expect(html).toContain("@media (min-width:48rem){:root{--type-display-size:var(--type-display-size-md);");
  });

  it("has every file the page links to", () => {
    for (const ref of [...html.matchAll(/(?:src|href)="(\/[^"#:]*)"/g)].map(m => m[1])) expect(fs.existsSync(`${out}${ref}`), ref).toBe(true);
  });

  it("holds the shared scales from levain's shared.css, so the page's var(--space-*) and var(--type-size-*) resolve", () => {
    const css = fs.readdirSync(`${out}/_next/static`, { recursive: true }).map(String).filter(f => f.endsWith(".css")).map(f => fs.readFileSync(`${out}/_next/static/${f}`, "utf8")).join("\n");
    for (const v of ["--space-md:", "--type-size-8xl:", "--radius-xl:", "--duration-shift:", "--container-page:"]) expect(css, v).toContain(v);
  });

  it("renders the simplified homepage with approved developer copy, Levain layout, and nothing below the demo (T413)", () => {
    expect(html).toContain("Run a team of coding agents,");
    expect(html).toContain("not a wall of terminals.");
    expect(html).toContain("Ringmaster puts parallel Claude Code, Gemini, and Codex sessions behind one local board.");
    expect(html).toContain("Pre-1.0 beta · Linux &amp; macOS · Needs Claude Code, git, Node &amp; pnpm · ");
    expect(html).toContain("Try it.");
    expect(html).toContain("data-stack=");
    expect(html).toContain("data-cluster=");
    expect(html).not.toContain('id="how"');
    expect(html).not.toContain('id="start"');
    expect(html).not.toContain("<footer");
  });
});
