// T588: a PM reviewer sub-agent's hand-back, saved by itself. tool-guard's SubagentStop branch (PM only) calls
// saveReview with the hook input; the reviewer's final message is appended to <tasks>/reports/<ID>-review.md, <ID>
// the card the review is about (reviewOf, T1054), or <version>-pm-review.md. The PM commits it.
//
// The SubagentStop input (Claude Code 2.1.330) carries session_id, transcript_path (the PM's), cwd, permission_mode,
// hook_event_name, stop_hook_active, agent_id, agent_type, agent_transcript_path (may be ""), last_assistant_message
// (the last assistant message's text blocks only), background_tasks, session_crons. A reviewer often ends with a
// SubagentHandback tool call, whose message is no text block, so the text comes from the sub-agent's transcript
// (agent_transcript_path, else <session>/subagents/agent-<agent_id>.jsonl beside transcript_path), with
// last_assistant_message as the fallback. The description comes from the transcript's .meta.json.
//
// T606: Claude Code buffers a sub-agent's transcript and writes it about once a second, and SubagentStop fires within
// ~100 ms of the hand-back, so the file the hook reads usually lacks the last message (T589's review: the
// SubagentHandback row is stamped 06:19:24.425, the stop came at 06:19:24.514; nothing else in that transcript had
// text, so nothing saved). A sub-agent told to hand back (the "delivered through SubagentHandback" reminder in its
// first rows) that ends on text gets a stop too (last_assistant_message = that text), then a [handback-send-enforce]
// prompt and a second stop after its SubagentHandback (no last_assistant_message key, stop_hook_active true: a live
// run, 2026-12-12): the old code saved both, two sections. So: wait for the transcript to show how the run ended;
// save a text ending as provisional and a hand-back as final, one section per agent_id (hidden markers around it),
// the hand-back replacing the provisional text; a wait that ends with nothing to save is a logged failure.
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

/** The card of the first brief path (tasks/T…-….md) or report path (reports/T….md) in a prompt; null if none. */
function pathCard(prompt = "") {
  const named = String(prompt).match(/tasks\/(T\d+)-[^\s/]*\.md|reports\/(T\d+)[^\s/]*\.md/);
  return named ? named[1] || named[2] : null;
}
/** The card a prompt is about: its path's (pathCard), else the first T<n> in it; null if none. */
export const cardOf = (prompt = "") => pathCard(prompt) ?? String(prompt).match(/\bT\d+\b/)?.[0] ?? null;

/** What a review is about, which names its file (T1054: v0.79.0's was saved as T1036's, a card its prompt only
 *  mentioned): the card the sub-agent's description names, else the version it names when it says it is that version's PM
 *  review (a read of a question about a version, or a triage of its findings, isn't), else the prompt's pathCard; null
 *  with none of them. */
export function reviewOf(description = "", prompt = "") {
  const says = String(description ?? "");
  return says.match(/\bT\d+\b/)?.[0] ?? (PM_REVIEW.test(says) ? says.match(/\bv\d+\.\d+\.\d+\b/)?.[0] : null) ?? pathCard(prompt);
}
/** A description that says it is a PM review: "PM review of", "release review", "PM transcript review", "Review PM
 *  transcript"; not "PM review question" or the like. */
const PM_REVIEW = /\b(?:PM|release)(?: transcripts?)? review\b(?! (?:question|decide|wording))|\breview (?:the )?PM transcripts?\b/i;

const pad = n => String(n).padStart(2, "0");
const localTime = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** How a transcript ends: the first user prompt, whether the run was told to hand back through SubagentHandback, its
 *  last assistant message with a text or tool call (`kind` "handback" with that call's message, "text", or "tool" for
 *  another call; "" with none yet), and whether a [handback-send-enforce] prompt came after it. */
export function transcriptEnd(file) {
  let rows = [];
  try { rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return {}; } }); } catch {}
  let prompt = "", expectsHandback = false, kind = "", text = "", model = "", enforced = false;
  for (const r of rows) {
    const m = r.message;
    if (!m) continue;
    if (m.role === "user") {
      const t = textOf(m.content);
      if (r.isMeta && /delivered through SubagentHandback/.test(t)) expectsHandback = true;
      else if (r.isMeta && t.startsWith("[handback-send-enforce]")) enforced = true;
      else if (!prompt && t && !r.isMeta) prompt = t;
    }
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const handback = m.content.find(c => c?.type === "tool_use" && c.name === "SubagentHandback");
    const said = textOf(m.content).trim();
    if (handback) { kind = "handback"; text = String(handback.input?.message ?? "").trim(); }
    else if (said) { kind = "text"; text = said; }
    else if (m.content.some(c => c?.type === "tool_use")) { kind = "tool"; text = ""; }
    else continue;
    model = m.model || ""; enforced = false;
  }
  return { prompt, expectsHandback, kind, text, model, enforced };
}

const WAIT_MS = 3000; // past Claude Code's 1 s transcript flush, well inside a hook's time
const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return -1; } };

/** The transcript once it shows this stop: re-read (when its size changes) until it ends on a hand-back, or on the
 *  text the hook was given with no enforce prompt after it, or `waitMs` passes (`timedOut`). A transcript with no
 *  hand-back reminder is taken as read. */
function settled(file, input, { waitMs = WAIT_MS, sleep = nap } = {}) {
  const last = String(input.last_assistant_message ?? "").trim();
  const until = Date.now() + waitMs;
  let size = sizeOf(file), t = transcriptEnd(file);
  for (;;) {
    const done = !t.expectsHandback || t.kind === "handback" || (last && t.kind === "text" && t.text === last && !t.enforced);
    if (done) return { ...t, timedOut: false };
    if (Date.now() >= until) return { ...t, timedOut: true };
    sleep(50);
    const now = sizeOf(file);
    if (now !== size) { size = now; t = transcriptEnd(file); }
  }
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Saves a reviewer's hand-back in <tasks>/reports/, <ID>-review.md or <version>-pm-review.md (reviewOf), one
 *  section per agent_id: a text ending as provisional, a SubagentHandback as final (replacing the provisional text; a
 *  second stop for it adds nothing). Returns the file written, or null when there is nothing to do (not a reviewer,
 *  already saved). Throws when the wait ends with nothing to save, when nothing says what the review is about, or on a
 *  failed write; saveReview logs each. `opts` ({ waitMs, sleep }) is for tests. */
export function appendReview(input, tasks, now = new Date(), opts = {}) {
  if (input?.agent_type !== "reviewer") return null;
  const file = agentTranscript(input);
  const t = file ? settled(file, input, opts) : { prompt: "", kind: "", text: "", model: "", timedOut: false };
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, ".meta.json"), "utf8")) ?? {}; } catch {}
  const about = reviewOf(meta.description, t.prompt);
  const final = t.kind === "handback";
  const text = t.kind === "handback" || t.kind === "text" ? t.text : String(input.last_assistant_message ?? "").trim();
  if (!text) {
    if (t.timedOut) throw new Error(`no hand-back for ${about ?? "a review"} from agent ${input.agent_id ?? "?"} after ${opts.waitMs ?? WAIT_MS} ms`);
    return null;
  }
  if (!about) throw new Error(`not saved, no card or version's PM review named by "${meta.description ?? ""}" and no brief or report path in the prompt (agent ${input.agent_id ?? "?"})`);
  const out = path.join(tasks, "reports", `${about}${about.startsWith("v") ? "-pm" : ""}-review.md`);
  const before = fs.existsSync(out) ? fs.readFileSync(out, "utf8") : "";
  const agent = String(input.agent_id ?? "");
  const head = [localTime(now), t.model || meta.model, meta.description].filter(Boolean).join(" · ");
  const mark = agent ? ` <!-- review ${agent}${final ? "" : " text"} -->` : "";
  const section = `## ${head}${mark}\n\n${text}\n${agent ? `<!-- /review ${agent} -->\n` : ""}`;
  if (agent) {
    const a = escape(agent);
    const had = before.match(new RegExp(`^## [^\\n]*<!-- review ${a}( text)? -->\\n[\\s\\S]*?^<!-- /review ${a} -->\\n?`, "m"));
    if (had) {
      if (!had[1] || !final) return null; // the hand-back is in already, or the provisional text is
      fs.writeFileSync(out, before.slice(0, had.index) + section + before.slice(had.index + had[0].length));
      return out;
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const gap = !before ? "" : before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  fs.appendFileSync(out, gap + section);
  return out;
}

/** appendReview that never throws: a failure goes to `log` as one line. */
export function saveReview(input, tasks, log = () => {}, now = new Date(), opts = {}) {
  try { return appendReview(input, tasks, now, opts); }
  catch (e) { try { log(`review-save: ${e?.message ?? e}`); } catch {} return null; }
}
