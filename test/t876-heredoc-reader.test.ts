// T876: the guard's shared heredoc reader (heredocs() in core/tool-guard.mjs). A << in quotes, in arithmetic or in a
// comment opens no heredoc, so the lines after it still reach the rules. Read through its three users: the brief rule
// (writesBrief), the feedback rule (readsFeedback) and the cards rule (writesCards, by way of codeText).
import { describe, expect, it } from "vitest";
import { readsFeedback, writesBrief, writesCards } from "../core/tool-guard.mjs";
import { dir, repo } from "./helpers/harness";

const tasks = () => dir + "/tasks", intake = () => dir + "/s/feedback";
const brief = (command: string) => writesBrief("Bash", { command, cwd: repo }, tasks()) !== "";
const feedback = (command: string) => readsFeedback("Bash", { command }, repo, intake());
const cards = (command: string) => writesCards(command, repo + "/private") !== "";
/** Each rule, with a line it refuses. */
const RULES: [string, (c: string) => boolean, () => string][] = [
  ["brief", brief, () => `echo x >> ${tasks()}/T1-a.md`],
  ["feedback", feedback, () => `cat ${intake()}/R-1.json`],
  ["cards", cards, () => "echo '[]' > private/next.json"],
];

it("knows a $'…' whose quote is escaped (T876)", () => {
  // the brief rule only: the feedback rule's own splitter (shellParts) doesn't read a $'…' escape
  expect(brief(`echo $'it\\'s <<EOF'\necho x >> ${tasks()}/T1-a.md`)).toBe(true);
});

describe.each(RULES)("the %s rule and a << (T876)", (_name, refuses, bad) => {
  it("reads the lines after a << that opens no heredoc", () => {
    for (const head of [
      `echo "x <<EOF"`, `echo 'x <<EOF'`, `echo "a <<EOF b"`, `echo "it's <<EOF"`, `echo "a \\" <<EOF"`, `echo $'a <<EOF'`, "echo \\<<EOF\nx\nEOF",
      "echo $((a<<b))", `echo "$((a<<b))"`, "echo $(( (a<<b) + 1 ))", "echo $(( (1+2)<<b ))", "((x=a<<b))", "for ((i=a<<b; i<9; i++)); do :; done",
      "echo x # see <<EOF", "echo x <<<EOF", "cat <<<'EOF'", `echo "\${x:-"a"} <<EOF"`, `echo "$(echo "a <<EOF")"`, "echo `echo 'a <<EOF'`",
      // a quote the line before opened
      `git commit -m "one\ntwo <<EOF\nthree"`, `git commit -m 'one\ntwo <<EOF'`,
    ]) expect(refuses(`${head}\n${bad()}`), head).toBe(true);
  });

  it("still takes a real heredoc's body as data for cat and as a script for bash", () => {
    for (const [open, end] of [["<<EOF", "EOF"], ["<<'EOF'", "EOF"], [`<<"EOF"`, "EOF"], ["<<-EOF", "\tEOF"], ["<< EOF", "EOF"]]) {
      expect(refuses(`cat ${open}\n${bad()}\n${end}`), `cat ${open}`).toBe(false);
      expect(refuses(`cat ${open}\nx\n${end}\n${bad()}`), `after cat ${open}`).toBe(true);
      expect(refuses(`bash ${open}\n${bad()}\n${end}`), `bash ${open}`).toBe(true);
    }
    for (const c of [
      // beside quotes, arithmetic and a comment; in a substitution, quoted or not; after a quote that closed lines earlier
      `echo "a <<X" 'b <<Y' $((1<<c)); cat <<'EOF'\n${bad()}\nEOF`, `cat <<'EOF' # don't\n${bad()}\nEOF`, `echo x # don't\ncat <<'EOF'\n${bad()}\nEOF`,
      `git commit -m "$(cat <<'EOF'\nT1: it's "done"\n${bad()}\nEOF\n)"`, `x=$(cat <<'EOF'\n${bad()}\nEOF\n)`, `(cat <<'EOF'\n${bad()}\nEOF\n)`,
      `echo "one\ntwo"\ncat <<'EOF'\n${bad()}\nEOF`, `echo \${#x} \${x#\\'}; cat <<'EOF'\n${bad()}\nEOF`,
      `cat <<'EOF'\nit's\nEOF\ncat <<'EOF'\n${bad()}\nEOF`,
    ]) expect(refuses(c), c).toBe(false);
    expect(refuses(`git commit -m "$(cat <<'EOF'\nT1\nEOF\n)"\n${bad()}`)).toBe(true);
  });

  it("still finds a real heredoc after an escaped space, in a <( ) and in nested subshells (security review)", () => {
    for (const head of ["echo a\\ #; bash <<'E'", "echo a\\\n#; bash <<'E'", "echo \\$'a\\'; bash <<'E'", "echo $$'a\\'; bash <<'E'", "echo x \\\n# don't\nbash <<'E'", "echo a\u00a0#; bash <<'E'", "echo a\\ \\\n#; bash <<'E'", "cat <((bash <<'E'", "((bash <<'E'", "echo $((bash <<'E'", `echo "$((bash <<'E'`]) {
      const end = { "cat <((": "\n))", "((bash ": "\n) )", "echo $(": "\n) )", 'echo "$': '\n) )"' }[head.slice(0, 7)] ?? "";
      expect(refuses(`${head}\n${bad()}\nE${end}`), head).toBe(true);
      expect(refuses(`${head.replace("bash", "cat")}\n${bad()}\nE${end}`), head.replace("bash", "cat")).toBe(false);
    }
  });

  it("still finds a real heredoc in a quoted $( ) after a case's patterns (security review)", () => {
    for (const [head, end] of [
      [`x="$(case $y in a) echo;; (b) echo;; esac; bash <<'E'`, '\n)"'],
      [`x="$(case $y in a) bash <<'E'`, '\n;; esac)"'],
      [`x="$(\ncase $y in\na) case $z in b) ;; esac;;\nc)\nbash <<'E'`, '\n;; esac)"'],
      [`x="$(echo case a in b)"; echo "<<E"; bash <<'E'`, ""],
      [`x="$(case $y in a) ;; esac)"; echo "<<F"; bash <<'E'`, ""],
    ]) {
      expect(refuses(`${head}\n${bad()}\nE${end}`), head).toBe(true);
      expect(refuses(`${head.replace("bash", "cat")}\n${bad()}\nE${end}`), head.replace("bash", "cat")).toBe(false);
    }
  });

  it("still finds a real heredoc after a case that is a condition, in a quoted $( ) (T876 review)", () => {
    for (const [head, end] of [
      [`x="$(if case $y in a) true;; esac; then bash <<'E'`, '\nfi)"'],
      [`x="$(if false; then :; elif case $y in a) true;; esac; then bash <<'E'`, '\nfi)"'],
      [`x="$(while case $y in a) true;; esac; do bash <<'E'`, '\ndone)"'],
      [`x="$(until case $y in a) true;; esac; do bash <<'E'`, '\ndone)"'],
    ]) {
      expect(refuses(`${head}\n${bad()}\nE${end}`), head).toBe(true);
      expect(refuses(`${head.replace("bash", "cat")}\n${bad()}\nE${end}`), head.replace("bash", "cat")).toBe(false);
    }
  });

  it("still finds a real heredoc after a $$ before a { or a ( (T876 review)", () => {
    for (const head of ["echo $${; bash <<'E'", `echo "$$\{"; bash <<'E'`, `echo "$$("; bash <<'E'`, "echo $$${x}; bash <<'E'", "echo \\$${x}; bash <<'E'"]) {
      expect(refuses(`${head}\n${bad()}\nE`), head).toBe(true);
      expect(refuses(`${head.replace("bash", "cat")}\n${bad()}\nE`), head.replace("bash", "cat")).toBe(false);
    }
    // the third $ does open a ${…}, whose << is text
    expect(refuses(`echo $$\${x:-<<EOF}\n${bad()}`)).toBe(true);
  });

  it("takes two bodies on one line in order", () => {
    expect(refuses(`cat <<A <<B\n${bad()}\nA\n${bad()}\nB`)).toBe(false);
    expect(refuses(`cat <<A <<B\nx\nA\ny\nB\n${bad()}`)).toBe(true);
    expect(refuses(`bash <<A <<B\nx\nA\n${bad()}\nB`)).toBe(true);
  });
});
