// T420 (D-imgproc): `ringmaster codex` on an image card (a brief with `Image reference: <path> — controls <roles>`):
// the wrapper attaches and labels the reference (and the edit target) itself, refuses a run that breaks the rules
// before the budget is taken, closes stdin, and records inputs, prompt, output and outcome. A card without the line runs
// exactly as before. The CLI runs against a scratch project with a stand-in codex (CODEX_BIN).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { badExecArgs, readRuns } from "../core/codex.mjs";
import { answerToCarry, answerWords, cardAnswers, carries, imageBrief, lookWords, repeatedAnswers } from "../core/image-card.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, fake: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && k !== "REPORT_NAME" && k !== "CODEX_BIN") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", CODEX_BIN: fake, REPORT_NAME: "eng1", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (rel: string) => path.join(repo, rel);
function write(file: string, value: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value);
}
const runs = () => readRuns(path.join(repo, ".ringmaster"));
const codex = (args: string[], extra: Record<string, string> = {}) => spawnSync("node", [CORE + "/codex.mjs", ...args], { env: env(extra), encoding: "utf8", cwd: repo });
const argsLog = () => fs.readFileSync(dir + "/args.log", "utf8");

/** A small RGB PNG with some variety in it. */
function png(w = 8, h = 6) {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (kind: string, body: Buffer) => { const l = Buffer.alloc(4), c = Buffer.alloc(4), k = Buffer.from(kind); l.writeUInt32BE(body.length); c.writeUInt32BE(crc(Buffer.concat([k, body]))); return Buffer.concat([l, k, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < h; y++) { rows.push(Buffer.from([0])); for (let x = 0; x < w; x++) rows.push(Buffer.from([x * 30, y * 40, 90])); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
/** The stand-in: logs each argument on its own line and where its stdin points, then (with `draw`) writes a PNG to the
 *  path after "save it as " in its last argument, the prompt. */
function standIn(draw = true) {
  write(dir + "/sample.png", png());
  write(fake, `#!/bin/sh
for a in "$@"; do printf '%s\\n' "$a" >> "${dir}/args.log"; done
readlink /proc/self/fd/0 > "${dir}/stdin.txt" 2>/dev/null || echo unknown > "${dir}/stdin.txt"
for last in "$@"; do :; done
${draw ? `out=$(printf '%s\\n' "$last" | sed -n 's/^Make exactly one image and save it as \\(.*\\)\\.$/\\1/p')\n[ -n "$out" ] && cp "${dir}/sample.png" "$out"` : ""}
echo working
exit 0
`);
  fs.chmodSync(fake, 0o755);
}
const BRIEF = "# T5: Boombox\n\nTarget: x.\nImage reference: refs/phoenix.png — controls brushwork, flowing edges, how light follows form\nCodex: 5 runs, medium\n";
const LEDGER_HEAD = "# Decided\n\n## Curiosities\n";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t420-"));
  repo = dir + "/proj";
  fake = dir + "/codex";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "feature/t5-t6-card", repo]);
  write(data("config.json"), JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
  write(data("tasks/T5-boombox.md"), BRIEF);
  write(data("tasks/T6-plain.md"), "# T6: Not pictures\n\nTarget: x.\n");
  write(at("refs/phoenix.png"), png());
  write(at("prompt.txt"), "Draw the boombox in the reference's way of painting.\n");
  fs.mkdirSync(at("out"), { recursive: true });
  standIn();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const img = (out: string, extra: string[] = [], tail: string[] = []) => codex(["T5", "--out", out, "--prompt-file", "prompt.txt", ...extra, "--", ...tail]);
/** A run that was refused before the budget: exit 3, its sentence, and the runs log unchanged. */
function refused(r: ReturnType<typeof codex>, says: string, before = 0) {
  expect(r.status).toBe(3);
  expect(r.stderr).toContain("no run used");
  expect(r.stderr).toContain(says);
  expect(runs()).toHaveLength(before);
}

describe("a card that isn't image work runs as before", () => {
  it("refuses --full-auto before spending but passes other flags and literal prompts through", () => {
    refused(codex(["T6", "--", "--json", "--full-auto", "explore"]), "--full-auto isn't a codex exec flag ringmaster codex knows (-c, --config");
    expect(codex(["T6", "--", "--other", "--", "--full-auto"]).status).toBe(0);
    expect(argsLog().trim().split("\n").slice(-3)).toEqual(["--other", "--", "--full-auto"]);
  });

  it("passes its args through untouched, records no image, and refuses the image flags as unknown", () => {
    const r = codex(["T6", "--", "explore", "three layouts"]);
    expect(r.status).toBe(0);
    expect(argsLog().trim().split("\n")).toEqual(["exec", "-c", "model_reasoning_effort=medium", "explore", "three layouts"]);
    expect(runs()[0].image).toBeUndefined();
    expect(runs()[0].outcome).toBeUndefined();
    const out = codex(["T6", "--out", "out/x.png", "--", "x"]);
    expect(out.status).toBe(2);
    expect(out.stderr).toContain("unexpected --out before --");
    expect(imageBrief("T6", data("tasks"))).toBeNull();
  });
});

describe("an image run", () => {
  it("attaches the reference itself with its role, closes stdin, and records inputs, prompt, output and outcome", () => {
    const r = img("out/run1.png", [], ["-m", "gpt-image", "--skip-git-repo-check"]);
    expect(r.status).toBe(0);
    const args = argsLog().split("\n");
    expect(args.slice(0, 6)).toEqual(["exec", "-c", "model_reasoning_effort=medium", "-m", "gpt-image", "--skip-git-repo-check"]);
    expect(args.slice(6, 9)).toEqual(["--image", at("refs/phoenix.png"), "--"]);
    const prompt = argsLog().slice(argsLog().indexOf("--\n") + 3);
    expect(prompt).toContain("Image 1 (phoenix.png): the designer's reference: it controls brushwork, flowing edges, how light follows form.");
    expect(prompt).toContain("Draw the boombox in the reference's way of painting.");
    expect(fs.readFileSync(dir + "/stdin.txt", "utf8").trim()).toBe("/dev/null");
    const [run] = runs();
    expect(run.outcome).toBe("image");
    expect(run.image.out).toBe(at("out/run1.png"));
    expect(run.image.inputs).toEqual([{ path: at("refs/phoenix.png"), role: expect.stringContaining("controls brushwork"), sha: expect.stringMatching(/^[0-9a-f]{16}$/) }]);
    expect(fs.readFileSync(data(run.image.prompt), "utf8")).toContain("Image 1 (phoenix.png)");
    expect(r.stderr).toContain("the picture is " + at("out/run1.png"));
  });

  it("records a run that made no picture as no image", () => {
    standIn(false);
    expect(img("out/run1.png").status).toBe(0);
    expect(runs()[0].outcome).toBe("no image");
    const s = codex(["status", "T5"]);
    expect(s.stdout).toContain("runs with no image: 1");
  });

  it("after round 1 edits the closest picture (labelled as the edit target), or says why it starts fresh", () => {
    expect(img("out/run1.png").status).toBe(0);
    codex(["go", "T5"], { RINGMASTER_PM: "1" });
    refused(img("out/run2.png"), "after the first, a run edits the closest picture (--edit <image>; the last picture made is " + at("out/run1.png"), 1);
    refused(img("out/run2.png", ["--edit", "out/nope.png"]), "the edit target", 1);
    refused(img("out/run2.png", ["--fresh", " "]), "--fresh needs its reason", 1);
    refused(img("out/run2.png", ["--edit", "out/run1.png", "--fresh", "why"]), "not both", 1);
    expect(img("out/run2.png", ["--edit", "out/run1.png"]).status).toBe(0);
    const second = runs()[1];
    expect(second.image.edit).toBe(at("out/run1.png"));
    expect(second.image.inputs.map((i: { role: string }) => i.role)).toEqual([expect.stringContaining("designer's reference"), expect.stringContaining("the edit target")]);
    expect(fs.readFileSync(data(second.image.prompt), "utf8")).toContain("Image 2 (run1.png): the edit target");
    expect(img("out/run3.png", ["--fresh", "the designer picked a new direction"]).status).toBe(0);
    expect(runs()[2].image.fresh).toBe("the designer picked a new direction");
    const s = codex(["status", "T5"]).stdout;
    expect(s).toContain("image calls: 3");
    expect(s).toContain("resume from: " + at("out/run3.png"));
  });
});

describe("refusals before the budget is taken", () => {
  it("a reference that is missing or not an image", () => {
    fs.rmSync(at("refs/phoenix.png"));
    refused(img("out/a.png"), "the reference " + at("refs/phoenix.png") + " not found");
    write(at("refs/phoenix.png"), "not a picture");
    refused(img("out/a.png"), "isn't a png, jpg or webp");
  });

  it("a brief line out of form", () => {
    write(data("tasks/T5-boombox.md"), BRIEF.replace("— controls", "— keeps"));
    refused(img("out/a.png"), `isn't "Image reference: <path> — controls <roles>"`);
  });

  it("a dropped reference needs the designer's decision in the ledger; with it the run goes without the reference", () => {
    write(data("tasks/T5-boombox.md"), BRIEF + "Image dropped: refs/phoenix.png — D-T5drop\n");
    refused(img("out/a.png"), "drops refs/phoenix.png on D-T5drop, which isn't in the ledger");
    write(data("decided.md"), LEDGER_HEAD + "- D-T5drop · 2026-12-03 · Keep the phoenix? — No, drop it [rec: Keep it · against]\n");
    write(at("prompt.txt"), "Draw it. No, drop it\n");
    expect(img("out/a.png").status).toBe(0);
    expect(runs()[0].image.inputs).toEqual([]);
    expect(argsLog()).not.toContain("--image");
  });

  it("the prompt file, and the output path", () => {
    refused(codex(["T5", "--out", "out/a.png", "--"]), "needs --prompt-file");
    write(at("empty.txt"), "  \n");
    refused(codex(["T5", "--out", "out/a.png", "--prompt-file", "empty.txt", "--"]), "is empty");
    refused(codex(["T5", "--prompt-file", "prompt.txt", "--"]), "needs --out");
    refused(img("nowhere/a.png"), "doesn't exist");
    refused(img("out/a.txt"), "isn't a .png");
    write(at("out/old.png"), png());
    refused(img("out/old.png"), "exists already");
  });

  it("an invalid codex exec invocation: -i, an unknown flag, a prompt after --, a flag without its value", () => {
    refused(img("out/a.png", [], ["-i", "x.png"]), "attached by ringmaster codex itself");
    const removed = img("out/a.png", [], ["--full-auto"]);
    refused(removed, "--full-auto isn't a codex exec flag ringmaster codex knows (-c, --config");
    expect(removed.stderr.match(/--full-auto/g)).toHaveLength(1);
    refused(img("out/a.png", [], ["--imgae", "x.png"]), "--imgae isn't a codex exec flag");
    refused(img("out/a.png", [], ["draw", "it"]), "the prompt goes in --prompt-file");
    refused(img("out/a.png", [], ["-m"]), "-m needs a value");
    expect(badExecArgs(["--model=x", "-s", "workspace-write", "--json"])).toBeNull();
  });

  it("the designer's newest answer, word for word, typos kept", () => {
    write(data("decided.md"), LEDGER_HEAD +
      "- L-T5-boombox2 · 2026-12-02 · Second try — Needs work: It’s just black · Images: /tmp/x.png [look]\n" +
      "- L-T5-boombox3 · 2026-12-02 · As pictures — Needs work: The subject needs to be clear and the style resrtaint. More illustrated [look]\n");
    const no = img("out/a.png");
    refused(no, "doesn't carry the designer's answer L-T5-boombox3 word for word");
    expect(no.stderr).toContain("\n  The subject needs to be clear and the style resrtaint. More illustrated");
    write(at("prompt.txt"), "The designer: \"Needs work: The subject needs to be clear and the style restraint. More illustrated\"\n");
    refused(img("out/a.png"), "L-T5-boombox3"); // the typo corrected isn't their words
    // review 1: the board's "Needs work:" label isn't the designer's words; their notes alone carry them
    write(at("prompt.txt"), "The designer:\nThe subject needs  to be clear\nand the style resrtaint. More illustrated\nNote: fewer highlights.\n");
    expect(img("out/a.png").status).toBe(0);
    expect(runs()[0].image.answer).toBe("L-T5-boombox3");
    // carried once, it isn't asked for again; a newer answer is
    codex(["go", "T5"], { RINGMASTER_PM: "1" });
    write(at("prompt.txt"), "Edit it.\n");
    expect(img("out/b.png", ["--edit", "out/a.png"]).status).toBe(0);
    fs.appendFileSync(data("decided.md"), "- L-T5-boombox4 · 2026-12-03 · Third — Needs work: Not remotely close to my image [look]\n");
    refused(img("out/c.png", ["--edit", "out/b.png"]), "L-T5-boombox4", 2);
  });
});

describe("image-card.mjs", () => {
  it("reads the brief's references, roles and drops", () => {
    write(data("tasks/T5-boombox.md"), BRIEF + "Image reference: refs/game.png – controls palette and setting\nImage dropped: refs/game.png — D9\n");
    expect(imageBrief("T5", data("tasks"))).toEqual({ refs: [{ path: "refs/phoenix.png", roles: "brushwork, flowing edges, how light follows form" }], dropped: [{ path: "refs/game.png", by: "D9" }], problems: [] });
  });

  it("finds the answer to carry, less its images, and takes only look answers, never a decide on the card", () => {
    const f = data("decided.md");
    write(f, LEDGER_HEAD +
      "- Q-T5-go · 2026-12-01 · Go on? — Go on: eng3 draws it [rec: Go on: eng3 draws it · with]\n" +
      "- L-T5-a · 2026-12-01 · A — Needs work: too literal, change the colours [look]\n" +
      "- L-T5-b · 2026-12-02 · B — Needs work: too literal again, change the colours please · Images: /a.png [look]\n" +
      "- L-T9-z · 2026-12-03 · Other card — Needs work: no [look]\n" +
      // review 1: a decide on the card (a budget, a floor), even answered in the designer's own words, isn't asked for
      "- D-T5-budget · 2026-12-03 · Budget? — Spend up to 10 runs, no more [rec: 5 runs · against]\n");
    expect(cardAnswers("T5", f).map((e: { id: string }) => e.id)).toEqual(["L-T5-a", "L-T5-b"]);
    expect(cardAnswers("T5", f)[1].words).toBe("too literal again, change the colours please");
    expect(answerToCarry("T5", [], f)?.id).toBe("L-T5-b");
    expect(answerToCarry("T5", ["L-T5-b"], f)).toBeNull();
    expect(answerWords("Needs work: x · Images: /a.png, /b.png")).toBe("Needs work: x");
    expect(lookWords("Needs work: x · Images: /a.png")).toBe("x");
    expect(lookWords("Good: keep the brushwork")).toBe("keep the brushwork");
    // review 2: the label is stripped only before a colon or a spaced dash; an unspaced dash is part of the words
    expect(lookWords("Good - keep it")).toBe("keep it");
    expect(lookWords("Needs work — too dark")).toBe("too dark");
    expect(lookWords("Good-looking subject, darker sky")).toBe("Good-looking subject, darker sky");
    expect(lookWords("Needs work-in-progress feel")).toBe("Needs work-in-progress feel");
    expect(carries("say  “hi”\nthere", 'say "hi" there')).toBe(true);
    expect(repeatedAnswers("T5", f)).toEqual(["L-T5-b"]);
    // a look line with no [look] mark (T116's first) still counts by its L- id
    write(f, LEDGER_HEAD + "- L-T5-c · 2026-12-03 · C — Needs work: Dude, again too literal\n");
    expect(answerToCarry("T5", [], f)?.words).toBe("Dude, again too literal");
  });
});
