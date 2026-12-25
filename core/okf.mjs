// The Open Knowledge Format (T939): the shape of every project's knowledge folder, so any OKF reader can open one.
// The spec: https://github.com/GoogleCloudPlatform/knowledge-catalog/blob/main/okf/SPEC.md, version OKF_VERSION.
//
// What it asks of a folder (a bundle), §11:
//   - every .md file but the reserved ones opens with a YAML header (between two `---` lines) that has a `type`
//   - `index.md` and `log.md`, in any folder of it, are its contents list and its history, never knowledge: no header,
//     but for `okf_version` on the index at the bundle's top; a log's `## ` headings are dates
// Any other key may be there, and any may be missing: a reader never refuses a file for one.
//
// Pure: no file, no git, so the board's browser code imports it too. There is no YAML library here. The header reader
// takes the plain forms (a key and its value, quoted or not, lists, maps, blocks of text) and reports a line it can't
// read; it never guesses.

/** The version of the spec we follow. */
export const OKF_VERSION = "0.2";
/** Whether a file's name (with or without .md) is one OKF reserves. */
export const isReserved = (name) => /^(?:index|log)(?:\.md)?$/.test(String(name ?? ""));

/** A text's header and what is under it: { header: the lines between its two `---` lines, null for none, body, lines:
 *  how many lines the header takes, its `---` lines too }. */
export function splitHeader(text) {
  const t = String(text ?? "");
  const m = /^\uFEFF?---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?:\r?\n|$)/.exec(t);
  return m ? { header: m[1], body: t.slice(m[0].length), lines: m[1].split("\n").length + 1 } : { header: null, body: t, lines: 0 };
}

/** The longest header that is read, in characters (a whole concept is at most 12,000), and how deep a list or a map in it
 *  may go: more is named as a problem. */
export const MAX_HEADER = 12_000;
const MAX_DEPTH = 20;
const KEY = /^("[^"\\]+"|'[^']+'|[\p{L}\p{N}_$][\p{L}\p{M}\p{N}_.$/ -]*?)[ \t]*:(?:[ \t]+(.*))?$/u;
const END = "(?:\\s+#.*|\\s*)$";
const DOUBLE = new RegExp(`^"((?:[^"\\\\]|\\\\[\\s\\S])*)"${END}`), SINGLE = new RegExp(`^'((?:[^']|'')*)'${END}`);
const BLOCK = new RegExp(`^([|>])[-+0-9]{0,2}${END}`), DASH = /^-(?:\s|$)/;
const indent = (l) => /^ */.exec(l)[0].length, blank = (l) => !l.trim(), note = (l) => /^\s*#/.test(l);
/** Lines carried on as YAML folds them: a line end is a space, an empty line a new line. */
const fold = (lines) => lines.map(l => l.trim()).reduce((out, l) => (!l ? `${out}\n` : !out || out.endsWith("\n") ? out + l : `${out} ${l}`), "");
/** Whether `s`, which opens with a bracket, closes it, with nothing but a comment after. */
function closes(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const quoted = /[[{,:\s]/.test(s[i - 1] ?? "") && /^(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|'')*')/.exec(s.slice(i));
    if (quoted) i += quoted[0].length - 1;
    else if ("[{".includes(s[i])) depth++;
    else if ("]}".includes(s[i]) && --depth === 0) return /^(?:\s+#.*|\s*)$/.test(s.slice(i + 1));
  }
  return false;
}

/** The value that starts with `written` and goes on over the lines `under` it: { value: its text, or null for none, a
 *  list or a map; why: "" or what is wrong with it }. `depth`: how many lists and maps it is in. */
function valueOf(written, under = [], depth = 0) {
  const s = String(written ?? "").trim(), live = under.filter(l => !blank(l) && !note(l)), text = (value, why = "") => ({ value, why });
  const block = BLOCK.exec(s);
  if (block) {
    const by = indent(under.find(l => !blank(l)) ?? ""), lines = under.map(l => l.slice(Math.min(by, indent(l))));
    return text((block[1] === ">" ? fold(lines) : lines.join("\n")).trimEnd());
  }
  if (!s || s.startsWith("#")) {
    if (!live.length) return text(null);
    const first = under.indexOf(live[0]), l = live[0].trim();
    return DASH.test(l) || KEY.test(l) ? text(null, nested(under.slice(first), depth + 1)) : valueOf(l, under.slice(first + 1), depth);
  }
  if (s[0] === '"' || s[0] === "'") {
    const form = s[0] === '"' ? DOUBLE : SINGLE, one = form.exec(s), m = one ?? form.exec(fold([s, ...under]));
    if (!m) return text("", "has quotes that don't close");
    if (one && live.length) return text("", "carries on after its quotes close");
    if (form === SINGLE) return text(m[1].replaceAll("''", "'"));
    try { return text(JSON.parse(`"${m[1].replace(/\\(?:x([0-9a-f]{2})|[\s\S])/gi, (all, x) => (x ? `\\u00${x}` : all)).replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`)); } catch { return text(m[1]); }
  }
  if (s[0] === "[" || s[0] === "{") return text(null, closes([s, ...live].join("\n")) ? "" : "has a bracket that doesn't close");
  if (/^(?:[@`%&*!,\]}|>]|[-?:](?:\s|$))/.test(s)) return text("", `starts with ${s[0]}, so it needs quotes`);
  if (/^(?:~|null|Null|NULL)(?:\s+#.*)?$/.test(s) && !live.length) return text(null);
  const plain = fold([s, ...under.filter(l => !note(l))].map(l => l.replace(/\s+#.*$/, ""))).trimEnd();
  return text(plain, /:(?:\s|$)/.test(plain) ? "has a colon in it, so it needs quotes" : "");
}

/** What is wrong with a list or a map, whose first line is lines[0]; "" for nothing. */
function nested(lines, depth) {
  if (depth > MAX_DEPTH) return `goes more than ${MAX_DEPTH} levels deep`;
  const at = indent(lines[0]), parts = [];
  let open = "";
  for (const l of lines) {
    const own = !blank(l) && indent(l) === at && !(open === "key" && DASH.test(l.trim()));
    if (own && note(l)) continue;
    if (own) { parts.push([l]); open = DASH.test(l.trim()) ? "item" : KEY.exec(l.trim())?.[2] ? "" : "key"; }
    else if (!blank(l) && !note(l) && indent(l) < at) return "has a line that isn't lined up with the rest";
    else parts.at(-1).push(l);
  }
  for (const [l, ...under] of parts) {
    const item = DASH.test(l.trim()), rest = item ? l.replace("-", " ") : l, t = rest.trim(), key = KEY.exec(t);
    if (!item && !key) return "has a line that isn't a key and its value";
    const why = item && (DASH.test(t) || key) ? nested([rest, ...under], depth + 1) : valueOf(item ? t : key[2], under, depth).why;
    if (why) return why;
  }
  return "";
}

/**
 * A header's fields, in order: { fields: [{ key, value, raw, bad }], problems: [what is wrong, by the file's line] }.
 * `value` is its text, or null for none, a list or a map; `raw` its lines as they are written, with the comment lines
 * above it; `bad` whether one of them couldn't be read. The usual forms of YAML are read, not all of it: a tag (!), an
 * anchor (&, *) and a ? key are named as wrong. Nothing is read of a header over MAX_HEADER (`long`).
 */
export function readHeader(header) {
  const fields = [], problems = [], keys = new Set();
  if (String(header ?? "").length > MAX_HEADER) return { fields, problems: [`line 1 starts a header over ${MAX_HEADER} characters long`], long: true };
  let cur = null, above = [];
  const wrong = (n, why) => { problems.push([n, why]); if (cur) cur.bad = true; };
  String(header ?? "").replace(/\n$/, "").split("\n").forEach((line, i) => {
    const l = line.replace(/\r$/, ""), n = i + 2, first = cur?.first.trim() ?? "";
    if (blank(l) || /^#/.test(l)) { above.push(l); return; }
    // what goes on under a key: anything further in, a list's items, and the end of a bracket
    if (/^\s/.test(l) || (DASH.test(l) && (!first || first.startsWith("#"))) || (/^[\]}]/.test(l) && /^[[{]/.test(first))) {
      if (!cur) { wrong(n, "isn't a key and its value"); return; }
      cur.raw.push(...above, l); above = [];
      if (/^ *\t/.test(l) && !BLOCK.test(first)) wrong(n, "is indented with a tab");
      return;
    }
    const m = KEY.exec(l);
    if (!m) { wrong(n, "isn't a key and its value"); return; }
    const key = m[1].replace(/^["']|["']$/g, ""), twice = keys.has(key);
    keys.add(key);
    cur = { key, first: m[2] ?? "", n, from: above.length + 1, raw: [...above, l], bad: false }; above = [];
    fields.push(cur);
    if (twice) wrong(n, `has ${key} a second time`);
  });
  if (cur) cur.raw.push(...above);
  return {
    fields: fields.map(({ key, first, n, from, raw, bad }) => {
      const { value, why } = valueOf(first, raw.slice(from));
      if (why && !bad) problems.push([n, `(${key}) ${why}`]);
      return { key, value, raw, bad: bad || !!why };
    }),
    problems: problems.sort((a, b) => a[0] - b[0]).map(([n, why]) => `line ${n} ${why}`),
  };
}

/** The keys whose values are one plain word, written without quotes. */
const WORDS = new Set(["type", "status"]);
/** One field as a header line. Any other text is quoted, always: a title with a colon in it is broken YAML without. */
const fieldLine = ([key, value]) => `${key}: ${WORDS.has(key) && /^[a-z][a-z0-9-]*$/.test(value) ? value : JSON.stringify(String(value))}`;
/** A header holding `fields` ([[key, value]]; one with no value is left out), its two `---` lines and the line end. */
export const headerText = (fields) => `---\n${fields.filter(([, v]) => v !== "" && v != null).map(fieldLine).join("\n")}\n---\n`;

/** `text` with `fields` set in its header. Its other fields stay as they are written, and so do those of `old`, an
 *  earlier text of the same file, that it doesn't have. A line that can't be read is never carried over from `old`;
 *  one whose whole header is too long to read throws, as its fields would be lost. */
export function withFields(text, fields, old = "") {
  const { header, body } = splitHeader(text), set = new Set(fields.map(([k]) => k));
  const mine = readHeader(header).fields.filter(f => !set.has(f.key)), have = new Set([...set, ...mine.map(f => f.key)]);
  const was = readHeader(splitHeader(old).header);
  if (was.long) throw new Error(`the header of the file that is there is over ${MAX_HEADER} characters long, so its keys can't be kept: shorten it first`);
  const kept = was.fields.filter(f => !have.has(f.key) && !f.bad);
  const rest = [...mine, ...kept].flatMap(f => f.raw.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "").split("\n"));
  return `${headerText(fields).replace(/---\n$/, "")}${rest.map(l => `${l}\n`).join("")}---\n${body}`;
}

/** What each folder in a bundle holds, for its index. */
const PARTS = {
  documents: "* [Documents](documents/) - The rules on each subject, with the decisions they rest on.",
  releases: "* [Releases](releases/) - What each release changed, in plain words.",
};
/** The index at a bundle's top, for one that holds `parts` ("documents", "releases"). It names folders only, so saving a
 *  concept never has to change it (a public concept's branch may change that one file and no other, D-T508save). */
export const rootIndex = (parts) => `${headerText([["okf_version", OKF_VERSION]])}\n# Knowledge\n\n${Object.keys(PARTS).filter(k => parts.includes(k)).map(k => PARTS[k]).join("\n")}\n`;

/** What keeps the file at `rel` (its path in the bundle, with /) from conforming to OKF (§11), as plain lines; [] when it does. */
export function okfProblems(rel, text) {
  const name = String(rel).split("/").at(-1), { header, body } = splitHeader(text);
  const { fields, problems, long } = readHeader(header);
  if (isReserved(name)) {
    const out = [];
    if (rel === "index.md") {
      out.push(...problems.map(w => `its header can't be read: ${w}`));
      const extra = fields.map(f => f.key).filter(k => k !== "okf_version");
      if (extra.length) out.push(`its header may hold okf_version only (not ${extra.join(", ")})`);
    } else if (header !== null) out.push("OKF keeps this name for a list or a log, which has no header");
    if (name === "log.md") out.push(...body.split("\n").flatMap(l => /^##[ \t]+(.+?)\s*$/.exec(l)?.[1] ?? []).filter(h => !/^\d{4}-\d{2}-\d{2}$/.test(h)).map(h => `its heading "${h}" isn't a date (YYYY-MM-DD)`));
    return out;
  }
  if (header === null) return ["it has no header (type: … between two --- lines at its top)"];
  const out = problems.map(w => `its header can't be read: ${w}`);
  if (!long && !fields.find(f => f.key === "type")?.value?.trim()) out.push("its header has no type");
  return out;
}
