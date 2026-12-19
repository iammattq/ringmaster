#!/usr/bin/env node
// PM harness configuration and availability detection ("bring your own PM").
//
// Resolution order (most specific wins):
//   1. <data>/settings.json  `pm: { harness, model?, effort? }`  (per-project, written by the board UI)
//   2. ~/.config/ringmaster/config.json  `pm: { harness, model?, effort? }`  (machine default)
//   3. { harness: "claude" }
//
// CLI:
//   node core/pm-config.mjs get [--data <dir>]       print JSON { harness, model?, effort? }
//   node core/pm-config.mjs harnesses                print JSON { claude: bool, agy: bool }
//   node core/pm-config.mjs worker-harness [--data <dir>] [--pm <harness>] [--card <agent>] [--picked] [--budget] [--tsv]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { claudeDir, codexHome, machine } from "./board/usage-collect.mjs";
import os from "node:os";
import path from "node:path";
import { read as readMachine } from "./machine.mjs";
import { DATA } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

export const PM_HARNESSES = ["claude", "agy", "codex"];
export const WORKER_HARNESSES = ["pm", "claude", "agy", "codex"];
export const PM_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
export const PM_AGY_EFFORTS = ["low", "medium", "high", "xhigh"];
const CLAUDE_MODEL_RE = /^(opus|sonnet|haiku|fable|claude-)/i;
const MODEL_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/i;

/**
 * Validates and normalizes a PM harness config `{ harness, model?, effort? }`.
 * Returns `{ harness, model?, effort? }` or `{ error }`.
 */
export function parsePmConfig({ harness: rawHarness, model: rawModel, effort: rawEffort } = {}) {
  const h = rawHarness === undefined || rawHarness === "" ? "claude" : String(rawHarness).trim().toLowerCase();
  if (!PM_HARNESSES.includes(h)) return { error: `unknown PM harness ${JSON.stringify(rawHarness)} (expected ${PM_HARNESSES.join(", ")})` };
  let model;
  if (rawModel !== undefined && rawModel !== "") {
    if (typeof rawModel !== "string") return { error: `invalid model ${JSON.stringify(rawModel)}` };
    const m = rawModel.trim().toLowerCase();
    if (m && m !== "default") {
      if (!MODEL_RE.test(m)) return { error: `invalid model ${JSON.stringify(rawModel)}` };
      if (h === "codex" && CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" is a Claude model` };
      if (h === "agy" && CLAUDE_MODEL_RE.test(m)) return { error: `model "${m}" is a Claude model, not a Gemini/agy model` };
      if (h !== "agy" && /^gemini-/i.test(m)) return { error: `model "${m}" is a Gemini model (select harness "agy")` };
      model = m;
    }
  }
  let effort;
  if (rawEffort !== undefined && rawEffort !== "") {
    if (typeof rawEffort !== "string") return { error: `unknown effort ${JSON.stringify(rawEffort)}` };
    const e = rawEffort.trim().toLowerCase();
    if (e && e !== "default") {
      if (!PM_EFFORTS.includes(e)) return { error: `unknown effort ${JSON.stringify(rawEffort)} (expected ${PM_EFFORTS.join(", ")})` };
      if (h === "agy" && !PM_AGY_EFFORTS.includes(e)) return { error: `effort "${e}" isn't offered for Gemini (expected ${PM_AGY_EFFORTS.join(", ")})` };
      if (h === "codex" && e === "max") return { error: "unsupported Codex effort: max" };
      effort = e;
    }
  }
  return { harness: h, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Reads the effective PM config for a project (`<data>/settings.json` -> machine config -> claude default). */
export function pmConfigOf(dataDir = DATA, machine = readMachine()) {
  const settings = dataDir ? readJson(path.join(dataDir, "settings.json"), {}) : {};
  const raw = settings?.pm && typeof settings.pm === "object"
    ? settings.pm
    : machine?.pm && typeof machine.pm === "object"
      ? machine.pm
      : { harness: "claude" };
  const parsed = parsePmConfig(raw);
  return parsed.error ? { harness: "claude" } : parsed;
}

// Match AddMenu's live PM precedence. Codex uses an isolated home, so
// carry over only the PM CLI's two top-level model settings.
export function featureDefault(live, config, home = codexHome(machine())) {
  const agent = live?.harness || config.harness;
  const same = config.harness === agent ? config : {};
  let model = live?.model || same.model, effort = same.effort;
  if (agent === "claude" && (!model || !effort)) {
    // Claude reads its own settings on launch. Surface and pin known choices
    // without forwarding unrelated settings or guessing at custom aliases.
    const settings = readJson(path.join(claudeDir(machine()), "settings.json"), {});
    const cliModel = process.env.ANTHROPIC_MODEL || settings?.model;
    const cliEffort = process.env.CLAUDE_CODE_EFFORT_LEVEL || settings?.effortLevel;
    if (typeof cliModel === "string" && CLAUDE_MODEL_RE.test(cliModel) && MODEL_RE.test(cliModel)) model ||= cliModel;
    if (PM_EFFORTS.includes(cliEffort)) effort ||= cliEffort;
  }
  if (agent === "codex" && (!model || !effort)) {
    let content = "";
    try { content = fs.readFileSync(path.join(home, "config.toml"), "utf8"); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
    for (const line of content.split("\n")) {
      if (/^\s*\[/.test(line)) break;
      const match = /^\s*(model|model_reasoning_effort)\s*=\s*["']([a-z0-9._-]+)["']\s*(?:#.*)?$/i.exec(line);
      if (match?.[1] === "model") model ||= match[2];
      if (match?.[1] === "model_reasoning_effort") effort ||= match[2];
    }
  }
  return { agent, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** Saves the per-project PM config into `<data>/settings.json`, keeping other settings intact. */
export function savePmConfig(dataDir, config) {
  const parsed = parsePmConfig(config);
  if (parsed.error) return parsed;
  const file = path.join(dataDir, "settings.json");
  const prev = readJson(file, {});
  writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), pm: parsed });
  return parsed;
}

/** Validates and normalizes the default worker harness setting (`"pm"` / omitted = match PM, `"claude"`, `"agy"`, `"codex"`). */
export function parseWorkerHarness(raw) {
  if (raw === undefined || raw === null || raw === "") return { workerHarness: "pm" };
  if (typeof raw !== "string") return { error: `unknown worker harness ${JSON.stringify(raw)} (expected ${WORKER_HARNESSES.join(", ")})` };
  const h = raw.trim().toLowerCase();
  if (!h || h === "pm") return { workerHarness: "pm" };
  if (h === "claude" || h === "agy" || h === "codex") return { workerHarness: h };
  return { error: `unknown worker harness ${JSON.stringify(raw)} (expected ${WORKER_HARNESSES.join(", ")})` };
}

/** Reads the per-project default worker harness from `<data>/settings.json` (`"pm"` when omitted or invalid). */
export function workerHarnessOf(dataDir = DATA) {
  const settings = dataDir ? readJson(path.join(dataDir, "settings.json"), {}) : {};
  const parsed = parseWorkerHarness(settings?.workerHarness);
  return parsed.error ? "pm" : parsed.workerHarness;
}

/** Saves the per-project default worker harness into `<data>/settings.json`, keeping other settings intact. */
export function saveWorkerHarness(dataDir, harness) {
  const parsed = parseWorkerHarness(harness);
  if (parsed.error) return parsed;
  const file = path.join(dataDir, "settings.json");
  const prev = readJson(file, {});
  writeJson(file, { ...(prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {}), workerHarness: parsed.workerHarness });
  return parsed;
}

/**
 * Resolves a fresh card first, then the default worker agent (`"claude"` | `"agy"` | `"codex"`) from project `settings.json` `workerHarness`
 * and the PM harness (`pmHarness` env override, else `pmConfigOf(dataDir, machine).harness`).
 * Codex PM still maps to `"claude"`: a Codex worker (T645) is the setting's or a card's pick, never matched from the PM.
 */
export function resolveWorkerHarness({ dataDir = DATA, pmHarness = "", machine = readMachine(), cardAgent = "", cardPick = false, codexBudget = false } = {}) {
  const workerHarness = workerHarnessOf(dataDir);
  // parsePick accepts only Claude models without an agent. Older picker drafts
  // and CLI cards can also specify just Claude effort.
  if (cardAgent || cardPick) {
    if (cardAgent && !["claude", "agy", "codex"].includes(cardAgent)) throw new Error("Unknown worker on the card. Set its agent to claude, agy or codex.");
    return { workerHarness, agent: cardAgent || "claude", source: "card" };
  }
  const pm = (String(pmHarness || "").trim().toLowerCase()) || pmConfigOf(dataDir, machine).harness;
  if (codexBudget && (workerHarness === "pm" ? pm : workerHarness) === "codex") {
    return { workerHarness, agent: "claude", source: "budget" };
  }
  if (workerHarness !== "pm") {
    return { workerHarness, agent: workerHarness, source: "setting" };
  }
  return { workerHarness: "pm", agent: pm === "agy" ? "agy" : "claude", source: "pm" };
}

const workerNames = { claude: "Claude", agy: "Gemini", codex: "Codex" };

/** Check the effective worker against the same default at add and at fresh launch.
 * A model without an agent is Claude's, as is max. Shared efforts follow the default. */
export function freshWorker({ name, override, designer, ...options }) {
  const cardAgent = options.cardAgent || (options.cardPick ? "claude" : "");
  if (!override && !cardAgent) return resolveWorkerHarness(options); // includes the automatic budget fallback
  const base = resolveWorkerHarness({ dataDir: options.dataDir, pmHarness: options.pmHarness });
  const pick = { agent: override || cardAgent, source: override ? "env" : "card" };
  if (!workerNames[pick.agent]) throw new Error("Unknown worker on the card. Set its agent to claude, agy or codex.");
  if (pick.agent !== base.agent && !(designer && cardAgent === pick.agent)) {
    const requested = workerNames[pick.agent];
    throw new Error(`The board default is ${workerNames[base.agent]}. ${requested} was requested for ${name}. Ask the designer "Can you add ${name} from New task on the board with ${requested} selected?"`);
  }
  return pick;
}

/** Builds a PATH that also covers common user-local / mise / Homebrew install dirs (systemd services have a minimal PATH). */
export function augmentedPath(extraPath = "", basePath = process.env.PATH || "", home = os.homedir()) {
  const dirs = [
    ...(extraPath ? String(extraPath).split(path.delimiter) : []),
    ...(basePath ? String(basePath).split(path.delimiter) : []),
    path.join(home, ".local", "bin"),
    path.join(home, ".local", "share", "mise", "shims"),
    path.join(home, ".local", "share", "mise", "installs", "claude", "latest"),
    path.join(home, ".local", "share", "mise", "installs", "antigravity-cli", "latest"),
    path.join(home, ".local", "share", "mise", "installs", "codex", "latest", "bin"),
    path.join(home, ".gemini", "antigravity-cli", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter(Boolean);
  return [...new Set(dirs)].join(path.delimiter);
}

/** Checks whether a CLI binary is runnable on the augmented PATH. */
function hasBin(bin, extraPath = "") {
  if (!bin) return false;
  const r = spawnSync("bash", ["-c", 'type -P -- "$1" >/dev/null 2>&1', "--", bin], {
    encoding: "utf8",
    timeout: 3000,
    env: { ...process.env, PATH: augmentedPath(extraPath) },
  });
  return r.status === 0;
}

let cached = null;
const CACHE_MS = 60_000;

/**
 * Detects which PM-capable harnesses are installed on this machine.
 * Cached for 60 s so `readState()` stays fast; pass `{ fresh: true }` to bypass cache.
 */
export function detectHarnesses({ fresh = false, now = Date.now(), extraPath = "" } = {}) {
  if (!fresh && cached && cached.extraPath === extraPath && now - cached.at < CACHE_MS) return cached.value;
  const value = {
    claude: hasBin(process.env.CLAUDE_BIN || "claude", extraPath),
    codex: hasBin(process.env.CODEX_BIN || "codex", extraPath),
    agy: hasBin(process.env.AGY_BIN || "agy", extraPath),
  };
  cached = { at: now, extraPath, value };
  return value;
}

/** Clears the harness detection cache (tests). */
export function clearHarnessCache() { cached = null; }

if (isMain(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "get") {
    const i = rest.indexOf("--data");
    const dataDir = i >= 0 && rest[i + 1] ? rest[i + 1] : DATA;
    console.log(JSON.stringify(pmConfigOf(dataDir)));
  } else if (cmd === "harness-path") {
    console.log(augmentedPath());
  } else if (cmd === "harnesses") {
    console.log(JSON.stringify(detectHarnesses({ fresh: true })));
  } else if (cmd === "worker-harness") {
    const di = rest.indexOf("--data");
    const dataDir = di >= 0 && rest[di + 1] ? rest[di + 1] : DATA;
    const pi = rest.indexOf("--pm");
    const pmHarness = pi >= 0 && rest[pi + 1] ? rest[pi + 1] : "";
    const ci = rest.indexOf("--card");
    let res;
    const options = { dataDir, pmHarness, cardAgent: ci < 0 ? "" : rest[ci + 1], cardPick: rest.includes("--picked"), codexBudget: rest.includes("--budget") };
    const check = rest.find(arg => arg.startsWith("--fresh="));
    try {
      res = !check ? resolveWorkerHarness(options) : freshWorker({
        ...options, name: check.slice("--fresh=".length), override: process.env.AGENT, designer: rest.includes("--designer"),
      });
    }
    catch (error) { console.error(error.message); process.exit(2); }
    if (rest.includes("--tsv")) console.log(`${res.agent}\t${res.source}`);
    else console.log(JSON.stringify(res));
  } else {
    console.error("usage: pm-config.mjs get [--data <dir>] | harnesses | worker-harness [--data <dir>] [--pm <harness>] [--card <agent>] [--picked] [--budget] [--tsv]");
    process.exit(2);
  }
}
