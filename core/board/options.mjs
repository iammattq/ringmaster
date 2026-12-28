// A PM answer's `Options:` block (T238), read the same way by the board (board/src/options.tsx) and the server (a
// brainstorm's pick, T406 step 2): the lettered options, and which one a follow-up picks.

/** An option's letter: a, b, c… */
export const letterOf = (i) => String.fromCharCode(97 + i);

/** The head of the block: "Options:" on a line of its own, bold or not. */
const HEAD = /^\s*(?:\*\*|__)?options:(?:\*\*|__)?\s*$/i;
const LINE = /^\s*([a-d])[.)]\s+(\S.*?)\s*$/i;
const MAX = 4;

/**
 * A PM answer's `Options:` block: the last "Options:" line, then up to four lines lettered in order (`a. <text>`, `b.
 * <text>`; `a)` and capitals read too; blank lines skipped). `body` is the text above the head; `after` what follows the
 * lettered lines from the first one that isn't the next letter (it stays as text). No lettered line under the head, or
 * no head: no options, and `body` is the whole answer.
 * @param {string} text
 * @returns {{ body: string, options: string[], after: string }}
 */
export function parseOptions(text) {
  const lines = String(text ?? "").split("\n");
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (HEAD.test(lines[i])) { at = i; break; }
  const none = { body: text, options: [], after: "" };
  if (at < 0) return none;
  const options = [];
  let i = at + 1;
  for (; i < lines.length && options.length < MAX; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const m = LINE.exec(l);
    if (!m || m[1].toLowerCase() !== letterOf(options.length)) break;
    options.push(m[2]);
  }
  if (!options.length) return none;
  return { body: lines.slice(0, at).join("\n").trimEnd(), options, after: lines.slice(i).join("\n").trim() };
}

/** Options that only mean "leave it" (T1107): the whole option is one of these, never a guess at what it means. */
const IDLE = new Set(["leave it", "leave it alone", "leave it there", "leave it as is", "leave it as it is", "leave as is", "leave them as they are", "leave both as they are", "leave things as they are",
  "keep it as is", "keep it as it is", "keep as is", "keep them as they are", "keep both as they are", "keep things as they are", "do nothing", "change nothing", "no change", "not now"]);
const idle = (option) => IDLE.has(norm(String(option).replace(/[*_]/g, "")).replace(/,?\s+for now$/, ""));
/** Answer `text` as it is saved (T1107): such options off, the rest lettered again, and the block gone with none left. */
export function withoutIdle(text) {
  const { body, options, after } = parseOptions(text), left = options.filter(o => !idle(o));
  if (left.length === options.length || (!left.length && !body.trim() && !after)) return text;
  return [body, left.length ? `Options:\n${left.map((o, i) => `${letterOf(i)}. ${o}`).join("\n")}` : "", after].filter(Boolean).join("\n\n");
}

/** Answer `text` without any `Options:` block (T1108: they weren't checked): with the last one off, one above it would be read. */
export const withoutOptions = (text) => { const { body, options, after } = parseOptions(text); return options.length ? withoutOptions([body, after].filter(s => s.trim()).join("\n\n")) : text; };
/** What a chat's waiting line says while an answer is checked (T1108): the whole line, whichever model answers. */
export const CHECKING = "Opus is checking this answer";

/** One line: whitespace folded. */
const fold = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
const norm = (t) => fold(t).toLowerCase().replace(/[.!]+$/, "");

/**
 * The option a brainstorm follow-up picks (T406 step 2), from the options of the answer it responds to, as one line:
 * the option's words, then ": " and the designer's notes when there are any. null when it picks none.
 *
 * A pick is a follow-up that starts with one of the options' letters marked as a letter: "b", "b.", "b)", "b:" or "b,"
 * (any case) and then nothing or a space; what the board's letter buttons send ("b. <the option>") is one. A follow-up
 * that starts with an option's whole words is one too, when the option is two words or more (a one-word option picks
 * only as the whole follow-up). A bare letter followed by a word ("A sounds right", "a better way…") is not: it reads
 * as ordinary words; nor is a letter in a list of letters ("a, b and c all feel heavy", "a or b?"). The option's words are dropped from the notes when they're repeated.
 * @param {string[]} options
 * @param {string} text
 * @returns {string | null}
 */
export function pickOf(options, text) {
  const i = pickedIn(options, text);
  return i ? i.line : null;
}
/** pickOf's option and its line: { option (as the answer has it), line }, or null. */
export function pickedIn(options, text) {
  const t = fold(text);
  if (!options.length || !t) return null;
  let i = -1, rest = "";
  // a letter in a list of letters ("a, b and c all feel heavy", "a or b?") names several: no pick
  const several = /^[a-d]\s*(?:[,/&]|\bor\b|\band\b)\s*[a-d](?![a-z])/i.test(t);
  const m = several ? null : /^([a-d])(?:[.):,]\s*|$)(.*)$/i.exec(t);
  if (m && letterOf(options.length - 1) >= m[1].toLowerCase()) { i = m[1].toLowerCase().charCodeAt(0) - 97; rest = m[2]; }
  else {
    // the option's words, whole, then nothing or a break (the longest that fits, so "Go" doesn't take "Go ahead"); a
    // one-word option only as the whole follow-up ("No, I meant the other card" doesn't pick "No")
    const by = options.map((o, k) => ({ k, n: norm(o) })).filter(x => x.n && (norm(t) === x.n || x.n.includes(" ") && ( norm(t).startsWith(x.n + ":") || norm(t).startsWith(x.n + ",") || norm(t).startsWith(x.n + " -") || norm(t).startsWith(x.n + " (")))).sort((a, b) => b.n.length - a.n.length)[0];
    if (!by) return null;
    i = by.k; rest = t;
  }
  const option = fold(options[i]);
  // the notes: what follows the option's words when they're repeated, else all that follows the letter
  let notes = fold(rest);
  if (norm(notes).startsWith(norm(option))) notes = notes.slice(option.replace(/[.!]+$/, "").length);
  notes = notes.replace(/^[\s.!:,;—–-]+/, "").trim();
  return { option: options[i], line: notes ? `${option}: ${notes}` : option };
}

/** What an option does when picked (T646): its prefix, "Task:", "Study:" or "Idea:" (any case, bold or not), names the
 *  card the board makes from its words in one press; "Park:" or "Drop:" (T858) settles the idea the chat is about, its
 *  words the reason; "Decided:", on an answer from before T1027, does what Done does, its words the conclusion; "Tell the PM:" (T1107) sends the PM its words; an option with none is a reply. */
const ACTION = /^\s*(?:\*\*|__)?(task|study|idea|park|drop|decided|tell\s+the\s+pm)(?:\*\*|__)?\s*:(?:\*\*|__)?\s*(\S[\s\S]*?)\s*$/i;

/**
 * An option's action (T646, T858): { kind, words } for a prefixed one ("Task: rewrite T370" is a task whose words are
 * "rewrite T370"), { kind: null, words: <the whole option> } for a reply.
 * @param {string} option
 * @returns {{ kind: "task" | "study" | "idea" | "park" | "drop" | "decided" | "tell" | null, words: string }}
 */
export function actionOf(option) {
  const m = ACTION.exec(String(option ?? ""));
  return m ? { kind: /** @type {"task" | "study" | "idea" | "park" | "drop" | "decided" | "tell"} */ (m[1].toLowerCase().split(/\s/)[0]), words: m[2] } : { kind: null, words: String(option ?? "").trim() };
}
/** Whether an option's kind settles its idea (T858: Park, Drop, Decided) rather than making a card.
 * @param {string | null | undefined} kind
 * @returns {kind is "park" | "drop" | "decided"} */
export const settles = (kind) => kind === "park" || kind === "drop" || kind === "decided";

/** The worker an option names (T782): a trailing `[worker: <agent>]` or `[worker: <agent> <model>]` tag, the agent
 *  claude, codex or gemini (agy too). "Study: map the flows [worker: codex gpt-6.3-astra]" is a study the designer's
 *  press starts on Codex · Astra 6.3. It sits at the end, so the Task:/Study:/Idea: prefix still leads. */
const WORKER = /\s*\[worker:\s*([^\]]*)\][\s.!?,;:]*$/i; // trailing punctuation after the tag ("[worker: codex].") still reads
const WORKER_AGENT = { claude: "claude", codex: "codex", gemini: "agy", agy: "agy" };

/**
 * An option's worker (T782): { agent, model?, words } (the words without the tag) for a tagged option, { words } for
 * one with none, { error } for a tag that names no worker this board runs.
 * @param {string} option
 * @returns {{ agent?: "claude" | "codex" | "agy", model?: string, words: string, error?: string }}
 */
export function workerOf(option) {
  const s = String(option ?? "");
  const m = WORKER.exec(s);
  if (!m) return { words: s.trim() };
  const [name, model, ...more] = m[1].trim().split(/\s+/).filter(Boolean);
  const agent = WORKER_AGENT[String(name ?? "").toLowerCase()];
  if (!agent || more.length) return { words: s.trim(), error: `The option's worker tag "${m[0].trim()}" names no worker: write [worker: claude|codex|gemini] or [worker: codex <model>]` };
  return { agent, ...(model ? { model: model.toLowerCase() } : {}), words: s.slice(0, m.index).trim() };
}

/** The option an answer is: its text is one of `options`, whole or with notes after a ": " (how the board sends a press);
 *  undefined when it is the designer's own words.
 * @param {unknown} options
 * @param {unknown} text
 * @returns {string | undefined} */
export function pressedOption(options, text) {
  const t = String(text ?? "").trim();
  return (Array.isArray(options) ? options : []).filter(x => typeof x === "string" && x.trim()).map(x => x.trim())
    .filter(x => t === x || t.startsWith(x + ": ")).sort((a, b) => b.length - a.length)[0];
}

/** A card made from a rule (T873) is held with this while it is sorted. */
export const SORTING = "Being sorted: does it change the rule, or only its words?";
/** A card's text for the PM, with what is known of it: its label, and its hold. */
export const sortedText = (item, why = "") => (item.passage ? `${item.text}\n\n${[
  item.sort && item.sort !== "sorting" ? `Sorted: ${item.sort}.${why ? ` ${why}` : ""}` : item.hold ? "" : "Not sorted: say whether it changes the rule or only its words, and ask before the rule's words change.",
  item.hold ? `Held, don't start it: ${item.hold.reason}` : ""].filter(Boolean).join(" ")}` : item.text);
