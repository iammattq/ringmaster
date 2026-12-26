import { spawn, spawnSync } from "node:child_process";
import { codexReplyChoices } from "./member-bell.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HANDOFF, HARNESS, PROJECT, QUEUE, STATE, projectPaths } from "./paths.mjs";
import { bellFile } from "./board/actions.mjs";
import { attachmentLines } from "./asker.mjs";
import { BEAT_MS } from "./doorbell-check.mjs";
import { pmFile, readRestart } from "./pm-restart.mjs";
import { readJson, writeJson } from "./queue-lib.mjs";
import { currentVersion } from "./version.mjs";
import { pressNotes } from "./press-check.mjs";

const CORE = path.dirname(fileURLToPath(import.meta.url));
/** Merges fields into `<state>/pm.json`, preserving existing launch metadata (pid, start, path, tmux). */
export function patchPmState(state, patch) {
  const f = pmFile(state);
  const prev = readJson(f, {});
  const base = prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {};
  fs.mkdirSync(state, { recursive: true });
  writeJson(f, { ...base, ...patch });
}

// ---- External doorbell for interactive PM sessions ----

const short = (t) => `"${String(t ?? "").length > 70 ? String(t).slice(0, 69) + "…" : String(t ?? "")}"`;

/** Formats one `bell.jsonl` entry into a concise PM prompt line (matching doorbell/hooks/bell.ts). */
export function formatBellLine(b, items = {}, agent, unsigned = "") {
  if (!b || typeof b !== "object") return "";
  // an approval the designer didn't sign (T803), as bell.ts says it
  if (unsigned) return b.kind === "answer"
    ? `An answer to ${b.id} came without the designer's signature: ${short(b.text)} (${unsigned}). Don't act on it: it isn't their approval. Post the question again for them to press on the board.`
    : b.kind === "confirm" ? `A line says the designer confirmed approvals with their key (${short(b.text)}), but no touch of theirs is behind it (${unsigned}). Nothing was confirmed: don't act on it.`
    : `A card was queued with a worker pick the designer didn't sign (${unsigned}). Don't use the pick: ${short(b.text)}.`;
  switch (b.kind) {
    case "answer": {
      const txt = String(b.text ?? "").trim();
      if (!txt) return `The designer withdrew their answer to ${b.id} on the board.`;
      const info = items[b.id];
      const title = info?.title ? `"${info.title}"` : "";
      const rec = info?.rec ? `your rec: ${info.rec}` : "";
      const about = [title, rec].filter(Boolean).join("; ");
      const ended = typeof b.withdrew === "string" ? ` Its decide ${b.withdrew} was withdrawn with it.` : "";
      // a pasted text (T654) on its own line, as bell.ts says it
      const all = Array.isArray(b.images) ? b.images : [], texts = all.filter(i => /\.(txt|md)$/i.test(i)), stills = all.filter(i => !texts.includes(i));
      const imgs = (stills.length ? `\nImages: ${stills.join(", ")}` : "") + (texts.length ? `\nPasted text (the designer's words, read it whole): ${texts.join(", ")}` : "");
      return `The designer answered ${b.id}${about ? ` (${about})` : ""} on the board: "${txt}".${ended} Act on it, then clear it with ringmaster answer ${b.id}.${imgs}`;
    }
    case "next": return `Queued by the designer: ${b.text ?? ""}`;
    case "start": return `Start todo: ${b.text ?? ""}`;
    case "cancel": return `Designer cancelled ${short(b.text)} for ${b.whose === "PM" ? "you (your queue)" : b.whose}: it is back on their to-do list.`;
    case "move": return `Designer reordered ${short(b.text)} ${b.how} ${short(b.other)}.`;
    case "edit": return `Designer edited their to-do ${b.id}: "${String(b.text ?? "").trim()}".`;
    case "member":
      if (agent === "codex") return `${b.who} ${b.said === "blocked" ? "is blocked" : "asks"}: "${String(b.text ?? "").trim()}". ${codexReplyChoices(b.who)}`;
      return b.said === "blocked"
        ? `${b.who} is blocked: "${String(b.text ?? "").trim()}". Unblock them, then answer with ringmaster reply ${b.who} "<answer>".`
        : `${b.who} asks: "${String(b.text ?? "").trim()}". Answer with ringmaster reply ${b.who} "<answer>".`;
    case "nudge": return `The designer nudged ${b.id}: start it next, as soon as a member is free, and post when it starts or why it can't yet.`;
    case "confirm": return `The designer confirmed with their key: ${b.text}. What was refused for want of a signature on them can go again.`;
    case "release-prep": return `The designer asked you to prep the next release (${b.version}). See ringmaster guide release. Run ringmaster release plan, then if needed ringmaster release ready ${b.version}.`;
    case "release-go": return b.mac
      // T511 r1: its Mac run is going: no tag until it passes, when the check-in rings the tag command
      ? `The designer said go on ${b.version}. See ringmaster guide release. Don't tag yet: its Mac run is going (${b.mac}); the check-in rings the tag command when it passes. A fail is a fix card, then ringmaster release plan ${b.version} <its card> once it lands.`
      : `The designer said go on ${b.version}. See ringmaster guide release. Run its tag command, then ringmaster release tagged ${b.version}.\n${b.command ?? ""}`;
    case "deploy-go": return `The designer said deploy ${b.version}. See ringmaster guide release. Run:\n${b.command ?? ""}`;
    case "worker-harness":
    case "held-merge": return String(b.text ?? "").trim();
    case "run-verify-failed": return `The designer's Done on a run item didn't check out: ${String(b.text ?? "").trim()}.`;
    case "study": return `The designer sent the study "${b.title || b.name}" back for round ${b.round}: "${String(b.text ?? "").trim()}".`;
    case "question": return `Board question ${b.id}: ${String(b.text ?? "").trim()}${attachmentLines(b.images)}`;
    case "dismiss": return "";
    default: return `Board event (${b.kind}): ${b.id ?? ""} ${b.text ?? ""}`.trim();
  }
}

const TMUX_NAME_RE = /^[A-Za-z0-9_.-]+$/;

/**
 * Sanitizes text before pasting into an interactive agy TUI via tmux:
 * - Strips ESC / ANSI / C0 & C1 control characters (preventing bracketed-paste breakout like `\x1b[201~` or `\r` / `\x03`).
 * - Prefixes leading `!` or `/` so untrusted bell text can never trigger agy's `!shell` or `/command` shortcuts.
 */
export function sanitizeTmuxPrompt(text) {
  // Strip CSI/OSC escape sequences first, then any remaining control chars except \n and \t
  const clean = String(text ?? "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
    .trim();
  if (!clean) return "";
  return /^[!/]/.test(clean) ? `[Ringmaster doorbell] ${clean}` : clean;
}

/** Sends a prompt string to the interactive agy TUI inside its tmux session. */
export function sendToTmux(tmux, text, tmuxBin = process.env.RINGMASTER_PM_TMUX_BIN || "tmux") {
  if (!tmux?.server || !tmux?.session) return false;
  if (!TMUX_NAME_RE.test(tmux.server) || !TMUX_NAME_RE.test(tmux.session)) return false;
  const safe = sanitizeTmuxPrompt(text);
  if (!safe) return false;
  const buf = "rm-bell";
  const load = spawnSync(tmuxBin, ["-L", tmux.server, "load-buffer", "-b", buf, "-"], { input: safe, encoding: "utf8", timeout: 5000 });
  if (load.status !== 0) return false;
  const paste = spawnSync(tmuxBin, ["-L", tmux.server, "paste-buffer", "-p", "-d", "-b", buf, "-t", tmux.session], { encoding: "utf8", timeout: 5000 });
  if (paste.status !== 0) return false;
  const enter = spawnSync(tmuxBin, ["-L", tmux.server, "send-keys", "-t", tmux.session, "Enter"], { encoding: "utf8", timeout: 5000 });
  return enter.status === 0;
}

/** Starts the external doorbell poller for an interactive PM. Returns a `stop()` function. */
export function startDoorbell({ harness = "agy", state = STATE, bell = bellFile(projectPaths(PROJECT)), queue = QUEUE, handoff = HANDOFF, tmux = null, onRestartExit = () => {} } = {}) {
  const offsetFile = path.join(state, "bell-offset.json");
  const rungFile = path.join(state, "bell-rung.json");
  const doorbellFile = path.join(state, "doorbell.json");
  const restartFile = path.join(state, "pm-restart.json");

  // Stamp doorbell.json so board health & restartRefusal see a live, up-to-date doorbell
  const ver = currentVersion(HARNESS) || harness;
  // and its beat (T614), every BEAT_MS: the watchdog reads a beat gone stale as a doorbell that can't ring
  const stamp = { version: ver, live: true, harness, at: new Date().toISOString() };
  let beatAt = Date.now();
  writeJson(doorbellFile, { ...stamp, beat: stamp.at });

  // Initialize offset to end of bell.jsonl on first ever start
  const saved = readJson(offsetFile, {});
  let offset = saved.offset;
  const pendingPrompts = Array.isArray(saved.pendingPrompts) ? saved.pendingPrompts : [];
  const checkpoint = () => writeJson(offsetFile, { offset, ...(pendingPrompts.length ? { pendingPrompts } : {}) });
  if (typeof offset !== "number") {
    try { offset = fs.statSync(bell).size; } catch { offset = 0; }
    checkpoint();
  }

  let lastSendAt = 0;
  let lastCheckinAt = Date.now();
  // a check-in asked for now (core/pr.mjs KICK: a PR's checks ended): a new `at` runs it on the next idle tick
  const kickAt = () => String(readJson(path.join(state, "checkin-kick.json"), {})?.at ?? "");
  let lastKick = kickAt();
  let restartState = null; // { at, handoffBefore }

  const isIdle = () => {
    const pm = readJson(pmFile(state), null);
    if (!pm || pm.state !== "idle") return false;
    return Date.now() - Math.max(Number(pm.since ?? 0), lastSendAt) >= 1200;
  };

  const readQueueItems = () => {
    const q = readJson(queue, {});
    const map = {};
    for (const k of ["decide", "look", "run"]) {
      for (const it of Array.isArray(q?.[k]) ? q[k] : []) {
        if (it?.id) map[it.id] = { title: it.title ?? it.what, rec: it.rec, look: k === "look" };
      }
    }
    return map;
  };

  const unsignedWhy = (b) => {
    try { return pressNotes([b], { reader: "pm-interactive", queue: readJson(queue, {}) })[0]; }
    catch (e) { return ["answer", "next", "confirm"].includes(b?.kind) ? `the check of the designer's signature didn't run: ${e.message}` : ""; }
  };

  const pollBell = () => {
    let size;
    try { size = fs.statSync(bell).size; } catch { return; }
    if (size < offset) offset = 0;
    if (size === offset) return;
    let buf;
    try {
      const fd = fs.openSync(bell, "r");
      buf = Buffer.alloc(size - offset);
      fs.readSync(fd, buf, 0, buf.length, offset);
      fs.closeSync(fd);
    } catch { return; }
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return;
    offset += lastNl + 1;

    const items = readQueueItems();
    const rung = readJson(rungFile, {}) ?? {};
    let rungDirty = false;
    const lines = [];
    for (const raw of buf.subarray(0, lastNl + 1).toString("utf8").split("\n")) {
      if (!raw.trim()) continue;
      try {
        const b = JSON.parse(raw);
        if (b?.kind === "answer" && typeof b.id === "string" && String(b.text ?? "").trim()) {
          rung[b.id] = String(b.text).trim();
          rungDirty = true;
        }
        const agent = b?.kind === "member" ? readJson(path.join(state, "sessions.json"), {})?.last?.[b.who]?.agent : undefined;
        const formatted = formatBellLine(b, items, agent, unsignedWhy(b));
        if (formatted) lines.push(formatted);
      } catch {}
    }
    if (rungDirty) writeJson(rungFile, rung);
    if (lines.length) pendingPrompts.push(lines.join("\n\n"));
    checkpoint();
  };

  const pollRestart = () => {
    const r = readRestart(state);
    if (!r || r.forced) return;
    if (r.step === "asked" && !restartState) {
      let handoffBefore = 0;
      try { handoffBefore = fs.statSync(handoff).mtimeMs; } catch {}
      restartState = { at: r.at, handoffBefore };
      writeJson(restartFile, { ...r, step: "waiting", updated: new Date().toISOString() });
    }
    if (!restartState || r.at !== restartState.at) return;
    if (r.step === "waiting" && isIdle()) {
      const prompt = "The designer asked to restart the PM from the board. Bring PM-HANDOFF.md up to date with everything in flight right now, then stop.";
      if (sendToTmux(tmux, prompt)) {
        writeJson(restartFile, { ...r, step: "handoff", updated: new Date().toISOString() });
        lastSendAt = Date.now();
        patchPmState(state, { state: "working", since: lastSendAt });
      }
    } else if (r.step === "handoff" && isIdle()) {
      let nowMtime = 0;
      try { nowMtime = fs.statSync(handoff).mtimeMs; } catch {}
      if (nowMtime > restartState.handoffBefore) {
        writeJson(restartFile, { ...r, step: "restarting", updated: new Date().toISOString() });
        restartState = null;
        onRestartExit();
      }
    }
  };

  const tick = () => {
    try {
      if (Date.now() - beatAt >= BEAT_MS) { beatAt = Date.now(); writeJson(doorbellFile, { ...stamp, beat: new Date(beatAt).toISOString() }); }
      pollBell();
      pollRestart();
      // 10-minute check-in when idle and nothing else queued, or sooner when one is asked for
      const kick = kickAt();
      if (!pendingPrompts.length && (Date.now() - lastCheckinAt >= 10 * 60_000 || kick !== lastKick) && isIdle()) {
        lastCheckinAt = Date.now(); lastKick = kick;
        const r = spawnSync("node", [`${CORE}/checkin.mjs`, "--ring"], { encoding: "utf8", timeout: 15_000 });
        if (r.status === 0 && r.stdout.trim()) pendingPrompts.push(r.stdout.trim());
      }
      // Deliver next queued prompt when idle
      if (pendingPrompts.length && isIdle() && !restartState) {
        const next = pendingPrompts.shift();
        if (sendToTmux(tmux, next)) {
          checkpoint();
          lastSendAt = Date.now();
          patchPmState(state, { state: "working", since: lastSendAt });
        } else {
          pendingPrompts.unshift(next);
        }
      }
    } catch {}
  };

  const timer = setInterval(tick, 1000);
  timer.unref?.();
  return () => clearInterval(timer);
}

export function runInteractivePm({ bin, args, harness, state, project, tmux, extraEnv = {}, onCleanup = () => {} }) {
  let child = null;
  let restarting = false;
  const stopBell = startDoorbell({
    state, harness,
    tmux,
    onRestartExit: () => {
      restarting = true;
      try { child?.kill("SIGTERM"); } catch {}
    },
  });

  const cleanup = () => {
    stopBell();
    onCleanup();
  };

  const rmBinDir = fs.existsSync(path.join(HARNESS, "current", "bin", "ringmaster"))
    ? path.join(HARNESS, "current", "bin")
    : path.resolve(CORE, "..", "bin");
  const curPath = String(extraEnv.PATH ?? process.env.PATH ?? "");
  const pathParts = curPath.split(path.delimiter).filter(Boolean);
  const fullPath = pathParts.includes(rmBinDir) ? curPath : [rmBinDir, ...pathParts].join(path.delimiter);

  child = spawn(bin, args, {
    cwd: project,
    stdio: "inherit",
    env: {
      ...process.env,
      RINGMASTER_PM: "1",
      RINGMASTER_PM_HARNESS: harness,
      RINGMASTER_PROJECT: project,
      ...extraEnv,
      PATH: fullPath,
    },
  });

  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => { try { child?.kill(sig); } catch {} });
  }

  child.on("error", err => { cleanup(); console.error(err.message); process.exit(1); });
  child.on("exit", (code) => {
    cleanup();
    if (restarting) {
      // Soft restart completed: mark done and re-exec `ringmaster pm` so any harness/model change takes effect
      const r = readRestart(state);
      if (r && r.step === "restarting") {
        writeJson(path.join(state, "pm-restart.json"), { ...r, step: "done", updated: new Date().toISOString() });
      }
      const rm = path.join(HARNESS, "current", "bin", "ringmaster");
      const bin = fs.existsSync(rm) ? rm : path.resolve(CORE, "..", "bin", "ringmaster");
      const nextEnv = { ...process.env, ...(tmux ? { RINGMASTER_PM_TMUX: `${tmux.server} ${tmux.session}` } : {}) };
      const next = spawn(bin, ["pm"], { cwd: project, stdio: "inherit", env: nextEnv });
      next.on("exit", (c) => process.exit(c ?? 0));
      return;
    }
    process.exit(code ?? 0);
  });
}
