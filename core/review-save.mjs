// T588: a PM reviewer sub-agent's hand-back, saved by itself. tool-guard's SubagentStop branch (PM only) calls
// saveReview with the hook input; the reviewer's final message is appended to <tasks>/reports/<ID>-review.md, the card
// taken from the reviewer's own first prompt. The PM commits it.
//
// The SubagentStop input (Claude Code 2.1.330) carries session_id, transcript_path (the PM's), cwd, permission_mode,
// hook_event_name, stop_hook_active, agent_id, agent_type, agent_transcript_path (may be ""), last_assistant_message
// (the last assistant message's text blocks only), background_tasks, session_crons. A reviewer often ends with a
// SubagentHandback tool call, whose message is no text block, so the text comes from the sub-agent's transcript
// (agent_transcript_path, else <session>/subagents/agent-<agent_id>.jsonl beside transcript_path), with
// last_assistant_message as the fallback. The description comes from the transcript's .meta.json.
import fs from "node:fs";
import path from "node:path";

/** The sub-agent's transcript: the input's own path, else the one Claude Code keeps beside the session's. */
export function agentTranscript(input = {}) {
  if (input.agent_transcript_path) return input.agent_transcript_path;
  if (!input.transcript_path || !input.agent_id) return "";
  const t = input.transcript_path;
  return path.join(path.dirname(t), path.basename(t, ".jsonl"), "subagents", `agent-${input.agent_id}.jsonl`);
}

const textOf = content => typeof content === "string" ? content
  : Array.isArray(content) ? content.filter(c => c?.type === "text").map(c => c.text).join("\n") : "";

/** From a transcript's lines: the first user prompt, the last assistant hand-back (a SubagentHandback's message, else
 *  its text) and that message's model. */
export function readTranscript(file) {
  let rows = [];
  try { rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }); } catch {}
  let prompt = "", text = "", model = "";
  for (const r of rows) {
    const m = r.message;
    if (!m) continue;
    if (m.role === "user" && !prompt) prompt = textOf(m.content);
    if (m.role === "assistant") {
      const handback = Array.isArray(m.content) ? m.content.find(c => c?.type === "tool_use" && c.name === "SubagentHandback") : null;
      const t = handback ? String(handback.input?.message ?? "") : textOf(m.content);
      if (t.trim()) { text = t.trim(); model = m.model || model; }
    }
  }
  return { prompt, text, model };
}

/** The card a prompt is about: the first ID named by a brief path (tasks/T…-….md) or a report path (reports/T….md),
 *  else the first T<n> in it; null if none. */
export function cardOf(prompt = "") {
  const named = String(prompt).match(/tasks\/(T\d+)-[^\s/]*\.md|reports\/(T\d+)[^\s/]*\.md/);
  if (named) return named[1] || named[2];
  return String(prompt).match(/\bT\d+\b/)?.[0] ?? null;
}

const pad = n => String(n).padStart(2, "0");
const localTime = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Appends a reviewer's hand-back to <tasks>/reports/<ID>-review.md. Returns the file written, or null when there is
 *  nothing to save (not a reviewer, no card, no text). Throws on a failed write; saveReview catches. */
export function appendReview(input, tasks, now = new Date()) {
  if (input?.agent_type !== "reviewer") return null;
  const file = agentTranscript(input);
  const t = file ? readTranscript(file) : { prompt: "", text: "", model: "" };
  const text = t.text || String(input.last_assistant_message ?? "").trim();
  const id = cardOf(t.prompt);
  if (!id || !text) return null;
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch {}
  const head = [localTime(now), t.model || meta.model, meta.description].filter(Boolean).join(" · ");
  const out = path.join(tasks, "reports", `${id}-review.md`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const before = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  const gap = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  fs.appendFileSync(out, `${gap}## ${head}\n\n${text}\n`);
  return out;
}

/** appendReview that never throws: a failure goes to `log` as one line. */
export function saveReview(input, tasks, log = () => {}, now = new Date()) {
  try { return appendReview(input, tasks, now); }
  catch (e) { try { log(`review-save: ${e?.message ?? e}`); } catch {} return null; }
}
