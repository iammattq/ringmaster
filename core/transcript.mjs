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
 *  prompt (T202: an image note on a fresh session's first /ask turn hid the frame, and the Stop guard sent the turn back). */
function promptEntry(file) {
  for (const line of tail(file).reverse()) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j?.isSidechain || j?.isMeta || j?.message?.role !== "user") continue;
    const c = j.message.content;
    if (typeof c === "string" || (Array.isArray(c) && c.some(b => b.type !== "tool_result"))) return j;
  }
  return null;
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
 *  not only tool results nor a note, as turnPrompt), oldest first. [] if it can't be read. */
export function turnCalls(file) {
  const calls = [];
  for (const line of tail(file).reverse()) {
    let j;
    try { j = JSON.parse(line); } catch { continue; }
    if (j?.isSidechain || j?.isMeta) continue;
    const c = j?.message?.content;
    if (j?.message?.role === "user") {
      const prompt = typeof c === "string" || (Array.isArray(c) && c.some(b => b.type !== "tool_result"));
      if (prompt) break;
      continue;
    }
    if (j?.message?.role === "assistant" && Array.isArray(c)) for (const b of [...c].reverse()) if (b.type === "tool_use") calls.push({ name: b.name, input: b.input ?? {} });
  }
  return calls.reverse();
}
