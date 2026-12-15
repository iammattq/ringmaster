// Reading a Claude Code transcript (<session>.jsonl) from outside the session: its tail only, since transcripts grow
// large. The PM's guard (core/pm-guard.mjs) and the board (core/board/pulse.mjs, core/board/pm.mjs) share it.
// lastContext also reads an agy member's transcript (T235: ~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/
// transcript_full.jsonl, one line per step), where each model call is a PLANNER_RESPONSE line with its own token counts.
import fs from "node:fs";

/** A transcript's last lines (its last `bytes`, 2 MB by default); [] if it can't be read. */
export function tail(file, bytes = 2_000_000) {
  if (!file) return [];
  try {
    const fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size, len = Math.min(size, bytes), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    return buf.toString("utf8").split("\n");
  } catch { return []; }
}

/** A transcript's lines back to `since` (ms): its tail, doubled from `bytes` until the first timestamp it holds is at or
 *  before `since`, or it is the whole file, or `max` (T362: the Stop guard's 2 MB tail missed a member's message that came
 *  in before a turn of captures, so `heard` lacked it and the check-in rang its done; 9 of 122 check-ins). */
export function tailSince(file, since, bytes = 2_000_000, max = 64_000_000) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return []; }
  for (let n = bytes; ; n *= 2) {
    const lines = tail(file, n);
    if (n >= size || n >= max) return lines;
    for (const l of lines) {
      const t = Date.parse(/"timestamp":"([^"]+)"/.exec(l)?.[1]);
      if (t) { if (t <= since) return lines; break; }
    }
  }
}

/** The live handoff and the board's context buckets share the member settings. */
export function memberLimits() {
  let limits = {};
  try { limits = JSON.parse(fs.readFileSync(new URL("./settings/context-limits.json", import.meta.url), "utf8")).members ?? {}; } catch {}
  return { askAt: 185_000, compactAt: 200_000, ...limits };
}

// Codex includes cache reads and writes in input, and reasoning in output.
// Rate-limit snapshots without last_token_usage carry no consumption.
export function codexUsage(e) {
  let p = e?.payload ?? e;
  if (e?.type === "response_item") p = p?.payload ?? p;
  const u = p?.info?.last_token_usage;
  if (p?.type !== "token_count" || !Number.isFinite(u?.input_tokens)) return null;
  const count = v => Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  const ctx = count(u.input_tokens);
  const cacheRead = Math.min(ctx, count(u.cached_input_tokens));
  const cacheWrite5m = Math.min(ctx - cacheRead, count(u.cache_write_input_tokens));
  const tokens = { input: ctx - cacheRead - cacheWrite5m, output: count(u.output_tokens), cacheRead, cacheWrite5m, cacheWrite1h: 0 };
  return { ctx, tokens, total: p.info.total_token_usage };
}

/** The context of the newest reply in a transcript, in tokens (input + cache read + cache creation); 0 if it can't be
 *  read. Reads only the file's tail. */
export function lastContext(file, bytes) {
  const lines = tail(file, bytes);
  for (let i = lines.length - 1; i >= 0; i--) {
    // agy: the newest model call's input (new + cached); a compaction's CHECKPOINT line counts its summary call, not the context
    if (lines[i].includes('"PLANNER_RESPONSE"')) {
      try { const j = JSON.parse(lines[i]); if (j.type === "PLANNER_RESPONSE" && Number.isFinite(j.input_tokens)) return j.input_tokens + (j.cache_read_tokens ?? 0); } catch {}
      continue;
    }
    if (lines[i].includes('"token_count"')) {
      try {
        const usage = codexUsage(JSON.parse(lines[i]));
        if (usage) return usage.ctx;
      } catch {}
      continue;
    }
    if (!lines[i].includes('"usage"')) continue;
    try {
      const j = JSON.parse(lines[i]), u = j?.message?.usage;
      if (u && !j.isSidechain) return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    } catch {}
  }
  return 0;
}

/** The text of the newest assistant message in a transcript (its tail), or "". */
export function lastText(file) {
  for (const line of tail(file).reverse()) {
    if (!line.includes('"assistant"')) continue;
    try {
      const j = JSON.parse(line);
      if (j.isSidechain || j.message?.role !== "assistant") continue;
      const c = j.message.content;
      const text = typeof c === "string" ? c : (c ?? []).filter(b => b.type === "text").map(b => b.text).join("\n");
      if (text) return text;
    } catch {}
  }
  return "";
}

/** The transcript's current turn's prompt entry: its newest user entry that is not only tool results; null if none.
 *  Claude Code's own notes in user entries (isMeta: an image's size after a Read, "Stop hook feedback: …") are not a
 *  prompt (T202: an image note on a fresh session's first /ask turn hid the frame, and the Stop guard sent the turn back).
 *  Nor is a copy of a request Claude Code keeps beside the turn (`"type": "api-request-blob"`, a user message with no
 *  time, T362): taken for the prompt, the turn had no start, so the Stop guard stamped nothing and the check-in rang for
 *  items the PM had just handled (8 of 122 check-ins, 11-25 to 11-30). */
function promptEntry(file, bytes = 2_000_000, max = 64_000_000) {
  // a turn that read captures can put more than 2 MB after its prompt: the tail doubles until it holds one (T362)
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return null; }
  for (let n = bytes; ; n *= 2) {
    for (const line of tail(file, n).reverse()) {
      let j;
      try { j = JSON.parse(line); } catch { continue; }
      if ((j?.type && j.type !== "user") || j?.isSidechain || j?.isMeta || j?.message?.role !== "user") continue;
      const c = j.message.content;
      if (typeof c === "string" || (Array.isArray(c) && c.some(b => b.type !== "tool_result"))) return j;
    }
    if (n >= size || n >= max) return null;
  }
}

/** The text of the transcript's current turn's prompt; "" if none. */
export function turnPrompt(file) {
  const c = promptEntry(file)?.message?.content;
  if (typeof c === "string") return c;
  return Array.isArray(c) ? c.filter(b => b.type === "text").map(b => b.text).join("\n") : "";
}

/** When the transcript's current turn began (its prompt's timestamp, ms); 0 if unknown. */
export function turnStart(file) {
  return Date.parse(promptEntry(file)?.timestamp) || 0;
}

/** The tool calls ({ name, input }) of the transcript's current turn: those after its newest prompt (a user entry that is
 *  not only tool results nor a note, and typed user or untyped, as promptEntry: an api-request-blob mid-turn is skipped,
 *  T362), oldest first. [] if it can't be read. */
export function turnCalls(file) {
  const calls = [];
  for (const line of tail(file).reverse()) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j?.isSidechain || j?.isMeta) continue;
    const c = j?.message?.content;
    if (j?.message?.role === "user") {
      if (j.type && j.type !== "user") continue;
      const prompt = typeof c === "string" || (Array.isArray(c) && c.some(b => b.type !== "tool_result"));
      if (prompt) break;
      continue;
    }
    if (j?.message?.role === "assistant" && Array.isArray(c)) for (const b of [...c].reverse()) if (b.type === "tool_use") calls.push({ name: b.name, input: b.input ?? {} });
  }
  return calls.reverse();
}
