// A release's notes in plain words (T536, T506's design: "Release notes become a log in the knowledge base,
// knowledge/releases/<version>.md"). Pure: no file, no git, so the board imports `releaseLine` from here too (the
// release dialog, board/src/release-lists.ts) and the words are written once. core/release.mjs gathers a version's
// lines and writes the files (core/knowledge.mjs says where).
//
// A notes file:
//   ---
//   type: release
//   title: "v0.38.0"
//   description: "December 6, 2026 · minor release · 12 features, 5 fixes since v0.37.0"
//   ---
//
//   # v0.38.0
//
//   December 6, 2026 · minor release · 12 features, 5 fixes since v0.37.0
//
//   ## Breaking        (only when there are any)
//   ## Features
//   - The line in plain words (T506)
//   ## Fixes
//
// The index, knowledge/releases/index.md: every version that has a file, newest first, a link to it with its date and
// counts.
import { headerText } from "./okf.mjs";

/** A task code ("T7", "HF2", "CO1a"); F…, D… and Q… are card numbers and decisions, not tasks (core/stats.mjs). */
const CODE = /\b([A-Z]{1,4}\d+[a-z]?)\b/g;
const notTask = (id) => /^(D|F|Q)\d+$/.test(id);

/**
 * A done line in plain words (T87). The kind prefix ("Fix:", "Breaking:"), a leading task code ("T7: …"), a merge note
 * ("PR #27 merged:", "PR #21 merged (T20):") and the pull-request and task references in brackets go; the task codes
 * are kept, in order, for the end of the line. What's left starts with a capital.
 * @param {string} raw
 * @returns {{ text: string, codes: string[] }}
 */
export function releaseLine(raw) {
  let t = raw.trim().replace(/^(Fix|Breaking):\s*/i, "");
  const tasks = [...new Set([...t.matchAll(CODE)].map(m => m[1]).filter(c => !notTask(c)))];
  // no task code: the pull request's number keeps the line's reference ("PR #46")
  const pr = /\bPR\s*#(\d+)/i.exec(t);
  const codes = tasks.length ? tasks : pr ? [`PR #${pr[1]}`] : [];
  // "PR #27 merged:", "PR #21 merged (T20):", "T7:" at the start
  t = t.replace(/^PR\s*#\d+\s+merged\b\s*(\([^)]*\))?\s*:?\s*/i, "").replace(/^[A-Z]{1,4}\d+[a-z]?\s*:\s*/, "");
  // a trailing bracket of references only: "(PR #29)", "(T6)", "(PR #28, T22+T23)", "(B7)"
  t = t.replace(/\s*\(((PR\s*#\d+|[A-Z]{1,4}\d+[a-z]?|[0-9a-f]{7,40})[\s,+&]*(and\s+)?)+\)\s*$/i, "");
  t = t.trim().replace(/[;,.]\s*$/, "");
  return { text: t ? t[0].toUpperCase() + t.slice(1) : raw.trim(), codes };
}

/** One reference in a done line's closing bracket: a card, a decision or a look ("D-T512m", "L-T506"), a pull request,
 *  a commit, who did it ("eng4", "PM", "lev", "fable", "harness"), or the old "merged". */
const REF = /^(PR\s*#\d+|[A-Z]{1,4}\d+[a-z]?|[DLQ]-[\w-]+|eng\d+|pm|lev|fable|harness|merged|[0-9a-f]{7,40})$/i;
/** A card's number where it stands on its own: not the tail of a decision ("D-T512m") or the start of a version
 *  ("V0.6.0"). */
const CARD = /(?<![-\w.])([A-Z]{1,4}\d+[a-z]?)\b(?![.-]\d)/g;
/**
 * A done line for a notes file: `releaseLine`'s words, with the board's whole closing bracket of references gone
 * ("(T512, D-T512m, eng1)": the decision and the member aren't the reader's) and only card numbers kept for the end,
 * or the pull request's number when there's no card.
 * @param {string} raw
 * @returns {{ text: string, codes: string[] }}
 */
export function notesLine(raw) {
  let t = raw.trim();
  const m = /\s*\(([^()]*)\)\s*$/.exec(t);
  const parts = m ? m[1].split(/\s*[,;+&]\s*|\s+and\s+/).map(x => x.trim()).filter(Boolean) : [];
  if (parts.length && parts.every(x => REF.test(x))) t = t.slice(0, m.index);
  const cards = [...new Set([...raw.matchAll(CARD)].map(x => x[1]).filter(c => !notTask(c)))];
  const pr = /\bPR\s*#(\d+)/i.exec(raw);
  return { text: releaseLine(t || raw).text, codes: cards.length ? cards : pr ? [`PR #${pr[1]}`] : [] };
}

/** A done line's kind, from its prefix (core/release.mjs kindOf). */
const lineKind = (text) => (/^\s*Breaking:/i.test(text) ? "breaking" : /^\s*Fix:/i.test(text) ? "fix" : "feature");
const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? "")); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
/** The kind of release `version` is after `since` (null: none yet, 0.0.0), from the numbers, as D278 made them. */
export function releaseKindOf(version, since) {
  const v = parse(version) ?? [0, 0, 0], b = parse(since) ?? [0, 0, 0];
  return v[0] !== b[0] ? "major" : v[1] !== b[1] ? "minor" : "patch";
}

/** How many of each kind `lines` (done lines' text) hold: { breaking, features, fixes }. */
export function countsOf(lines) {
  const n = (k) => lines.filter(l => lineKind(l) === k).length;
  return { breaking: n("breaking"), features: n("feature"), fixes: n("fix") };
}
const some = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** The counts in words, the kinds with none left out: "1 breaking change, 12 features, 5 fixes"; "" for none. */
export const countWords = (c) => [c.breaking && some(c.breaking, "breaking change", "breaking changes"), c.features && some(c.features, "feature", "features"), c.fixes && some(c.fixes, "fix", "fixes")].filter(Boolean).join(", ");
/** An ISO time as "December 6, 2026" (in `timeZone`; the machine's when not given); "" when it isn't a time. */
export function dayWords(at, timeZone) {
  const ms = at ? Date.parse(at) : NaN;
  return Number.isFinite(ms) ? new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", ...(timeZone ? { timeZone } : {}) }).format(ms) : "";
}

/**
 * A version's notes file. `lines`: its done lines' text, oldest first (release lines and version bumps already left
 * out). `since`: the version before it (null: the first). `at`: when it was tagged (ISO). With no lines the file says
 * so; it never invents a list.
 * @param {string} version
 * @param {string[]} lines
 * @param {{ since?: string | null, at?: string | null, timeZone?: string }} [o]
 */
export function notesOf(version, lines, { since = null, at = null, timeZone } = {}) {
  const counts = countWords(countsOf(lines));
  const summary = [dayWords(at, timeZone), `${releaseKindOf(version, since)} release`, counts ? `${counts}${since ? ` since ${since}` : ""}` : ""].filter(Boolean).join(" · ");
  const part = (kind, label) => {
    const ls = lines.filter(l => lineKind(l) === kind).map(l => { const { text, codes } = notesLine(l); return `- ${text}${codes.length ? ` (${codes.join(", ")})` : ""}`; });
    return ls.length ? `## ${label}\n\n${ls.join("\n")}\n` : "";
  };
  const body = [part("breaking", "Breaking"), part("feature", "Features"), part("fix", "Fixes")].filter(Boolean).join("\n")
    || "No features or fixes are on record for this release.\n";
  return `${headerText([["type", "release"], ["title", version], ["description", summary]])}\n# ${version}\n\n${summary}\n\n${body}`;
}

/**
 * The index file: `entries` ([{ version, at, lines }], any order), newest version first, each a link to its file with
 * its date and counts.
 * @param {{ version: string, at?: string | null, lines: string[] }[]} entries
 * @param {{ timeZone?: string }} [o]
 */
export function indexOf(entries, { timeZone } = {}) {
  const cmp = (a, b) => { const x = parse(a.version) ?? [0, 0, 0], y = parse(b.version) ?? [0, 0, 0]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
  const rows = [...entries].sort(cmp).map(e => `- ${[`[${e.version}](${e.version}.md)`, dayWords(e.at, timeZone), countWords(countsOf(e.lines)) || "no lines on record"].filter(Boolean).join(" · ")}`);
  return `# Releases\n\n${rows.length ? rows.join("\n") : "No release has notes yet."}\n`;
}
