import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { fixInPlace } from "../core/tool-guard.mjs";

const scratch = "/tmp/claude-1000/t738/scratchpad";
const setup = `S=${scratch}`;
const ask = 'ringmaster ask "$(cat $S/d.json)"';
const write = "cat > $S/d.json <<'EOF'\n{}\nEOF";

it.each([
  ["a", "ringmaster reviewed fix/x abc 2>&1 | tail -3; timeout 110 ringmaster pr review fix/x review.md; ringmaster ask d"],
  ["b", `cat > "$TMPDIR/r725.json" 2>/dev/null || true; F=${scratch}/r725.json; mkdir -p "$(dirname "$F")"; cat > "$F" <<'EOF'\n{}\nEOF\nringmaster ask "$(cat "$F")"`],
  ["c", `grep -n "reviewApproval" .ringmaster/config.json; ringmaster ask "$(cat ${scratch}/d-t727m.json)"`],
  ["g", "cat >> private/minors.md <<'EOF'\nentry\nEOF\nringmaster ask d"],
])("keeps %s refused and supplies the corrected call", (_, command) => {
  const fixed = command.replace(" | tail -3", "").replaceAll("; ", " && ").replace(" || ", " && ").replace("<<'EOF'", "<<'EOF' &&");
  expect(fixInPlace(command).deny).toContain("Send this call instead:\n\n" + fixed);
});

const review = write.replace("d.json", "t735-pr.md").replace("{}", "review");
const look = ' --look "$(cat $S/l.json)" --capture x.png';
const joined = (doc: string) => doc.replace("<<'EOF'", "<<'EOF' &&");

it.each([
  ["d", `${setup}; ${ask}${look}`, `${setup} && ${ask}${look}`],
  ["d newline", `${setup}\n${ask}`, `${setup} && ${ask}`],
  ["e", `${setup} && ${write}\n${ask}`, `${setup} && ${joined(write)}\n${ask}`],
  ["f", `${setup}\n${review}\n${write}\n${ask}`, `${setup} && ${joined(review)}\n${joined(write)}\n${ask}`],
])("joins %s, preserves ask's exit and stops on failure", (_, command, expected) => {
  const dir = mkdtempSync("/tmp/t738-");
  try {
    if (!command.includes(write)) writeFileSync(dir + "/d.json", "{}");
    writeFileSync(dir + "/l.json", "look");
    const fixed = fixInPlace(command.replace(scratch, dir)).command;
    expect(fixed).toBe(expected.replace(scratch, dir));
    expect(fixInPlace(fixed)).toEqual({});
    const run = (script: string) => spawnSync("bash", ["-c", `ringmaster() { echo "$@"; return 37; }\n${script}`], { encoding: "utf8" });
    expect(run(fixed)).toMatchObject({ status: 37, stdout: command.includes(look) ? "ask {} --look look --capture x.png\n" : "ask {}\n" });
    const failed = run("readonly S\n" + fixed);
    expect(failed.status).not.toBe(0);
    expect(failed.stdout).toBe("");
    if (command.includes(write)) {
      const missing = run(fixed.replace(dir, dir + "/missing"));
      expect(missing.status).not.toBe(0);
      expect(missing.stdout).toBe("");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  "S=core", "S=/tmp/../core", "S=$(mktemp -d)", "S=$TMPDIR", "S=core; " + setup,
  setup + "; S=core", setup + "; " + setup, setup + " || true", setup + " & true",
])("does not resolve %s", prefix => {
  expect(fixInPlace(`${prefix}; ${write}\n${ask}`).deny).toContain("Join each command");
});

it.each(["PIPESTATUS", "EPOCHSECONDS", "PWD"])("does not treat Bash's %s as a stable directory", name => {
  expect(fixInPlace(`${name}=${scratch}; ${write.replace("$S", "$" + name)}\nringmaster ask d`).deny).toContain("Join each command");
});

it("keeps separators, unsafe paths and other gates outside the new rule", () => {
  for (const command of [
    `${setup} || ${ask}`, `${setup} & ${ask}`, `${write}\n${setup}; ${ask}`,
    `${setup}; ${write.replace("d.json", "../d.json")}\n${ask}`,
    `${setup}; ${write.replace("d.json", "d.json > core/x")}\n${ask}`,
    `ringmaster withdraw D1 why; ${ask}`, `${setup}; ${ask}; ls`,
  ]) expect(fixInPlace(command).deny, command).toBeTruthy();
  for (const gate of ["ringmaster merge fix/x", "ringmaster withdraw D1 why"]) {
    expect(fixInPlace(`${setup}; ${gate}`).deny).toContain("Before " + gate.split(" ").slice(0, 2).join(" "));
    expect(fixInPlace(`${setup} && ${write}\n${gate}`).deny).toContain("Call 2:");
    expect(fixInPlace(`${setup} && ${gate}`)).toEqual({});
  }
});
