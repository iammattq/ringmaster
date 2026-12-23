import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { captureCard, captureLimit, pictures } from "../core/capture-limit.mjs";
import { heavyE2E } from "./helpers/heavy-e2e";

describe("T745 picture limits", () => {
  const h = heavyE2E();
  const branch = "feature/t745-pictures";
  function back(text = "Redo the landing") {
    const data = h.paths().laptop + "/.ringmaster";
    for (const sub of ["metrics", "inbox"]) fs.mkdirSync(data + "/" + sub, { recursive: true });
    fs.appendFileSync(data + "/metrics/events.jsonl", JSON.stringify({ kind: "back", branch, code: "T745", member: "eng4" }) + "\n");
    fs.appendFileSync(data + "/inbox/eng4.jsonl", JSON.stringify({ kind: "answer", branch, back: true, text }) + "\n");
  }
  function capture(n: number, out = "frames", env = {}, flags: string[] = []) {
    return h.heavy(["frames", "--kind", "capture", "--out", out, ...flags, "bash", "-c",
      `mkdir -p ${out}/sub && touch ${out}/sub/{1..${n}}.PNG ${out}/film.mp4`], { HEAVY_BRANCH: branch, ...env });
  }
  function publish(...args: string[]) {
    return pageCLI("--card", "T745", ...args);
  }
  function pageCLI(...args: string[]) {
    const { dir, laptop } = h.paths();
    fs.writeFileSync(dir + "/machine.json", JSON.stringify({ previewsDir: dir + "/published" }));
    return spawnSync("node", [path.resolve(__dirname, "../core/previews.mjs"), "publish", "gallery", dir + "/page", ...args],
      { cwd: laptop, env: h.env(), encoding: "utf8" });
  }
  function gallery(n: number) {
    const { dir, laptop } = h.paths();
    fs.writeFileSync(laptop + "/.ringmaster/taken.json", JSON.stringify([{ id: "T745", text: "Implement the opening from the study" }]));
    fs.mkdirSync(dir + "/page", { recursive: true });
    fs.writeFileSync(dir + "/page/index.html", "");
    for (let i = 0; i < n; i++) fs.writeFileSync(dir + "/page/" + i + ".gif", "");
  }
  const advice = "keep the frames the brief or the send-back names and delete the rest, then publish; a higher limit is the designer's";

  const times = () => JSON.parse(fs.readFileSync(h.paths().dir + "/state/heavy-times.jsonl", "utf8").trim().split("\n").at(-1)!);
  const names = (from: number, to: number, folder = "frames") =>
    Array.from({ length: to - from + 1 }, (_, i) => `${folder}/sub/${from + i}.PNG`).join(", ");

  it.each([24, 8])("keeps 30 synced pictures over a limit of %i and exits 0, naming those past it (T774)", (limit) => {
    if (limit === 8) back();
    const result = h.paths().dir + "/result.json";
    const r = capture(30, "frames", { HEAVY_RESULT: result });
    for (let i = 1; i <= 30; i++) expect(fs.existsSync(h.paths().laptop + `/frames/sub/${i}.PNG`)).toBe(true);
    expect(r.code).toBe(0);
    const over = 30 - limit;
    const line = r.err.split("\n").find(l => l.includes("over the limit"))!;
    expect(line).toContain(`30 of ${limit} pictures: ${over} over the limit of ${limit}.`);
    expect(line).toContain(`: ${names(limit + 1, 30)}. The capture passed: don't run it again`);
    expect(r.out).toMatch(new RegExp(`\\(exit 0\\).*; 30 of ${limit} pictures, ${over} over the limit`));
    expect(times()).toMatchObject({ code: 0, card: "T745", warning: `30 of ${limit} pictures, ${over} over the limit` });
    expect(JSON.parse(fs.readFileSync(result, "utf8"))).toMatchObject({ ran: true, code: 0, filesReturned: true });
    console.log(line);
  });

  it("keeps a failed capture's own exit code, with or without pictures over the limit (T774)", () => {
    const run = (script: string) => h.heavy(["frames", "--kind", "capture", "--out", "frames", "bash", "-c", script], { HEAVY_BRANCH: branch });
    const none = run("exit 1");
    expect(none.code).toBe(1);
    expect(none.err).not.toContain("over the limit");
    expect(times().warning).toBeUndefined();
    const some = run("mkdir -p frames && touch frames/{1..25}.png; exit 3");
    expect(some.code).toBe(3);
    expect(some.err).toContain("25 of 24 pictures");
    expect(some.err).not.toContain("The capture passed");
    expect(times()).toMatchObject({ code: 3, warning: "25 of 24 pictures, 1 over the limit" });
  });

  it("names the newest pictures past a round's limit, a frame taken again as such (T774)", () => {
    expect(capture(23).err).not.toContain("over the limit");
    const r = h.heavy(["frames", "--kind", "capture", "--out", "frames", "bash", "-c",
      "echo new > frames/sub/1.PNG; echo new > frames/sub/30.PNG"], { HEAVY_BRANCH: branch });
    expect(r.err).toContain("25 of 24 pictures");
    expect(r.err).toContain(": frames/sub/30.PNG. The capture passed");
    const again = h.heavy(["frames", "--kind", "capture", "--out", "frames", "bash", "-c",
      "echo newer > frames/sub/2.PNG"], { HEAVY_BRANCH: branch });
    expect(again.err).toMatch(/leave them out .*: frames\/sub\/30\.PNG\. Taken again, so counted again: frames\/sub\/2\.PNG\. The capture passed/);
    expect(again.code).toBe(0);
  });

  it("never says to leave out a frame when a whole round is only taken again (T774)", () => {
    capture(24);
    const r = h.heavy(["frames", "--kind", "capture", "--out", "frames", "bash", "-c",
      "for i in {1..24}; do echo new > frames/sub/$i.PNG; done"], { HEAVY_BRANCH: branch });
    expect(r.code).toBe(0);
    expect(r.err).toContain("48 of 24 pictures");
    expect(r.err).not.toContain("leave them out");
    expect(r.err).toContain(`Taken again, so counted again: ${names(1, 24)}.`);
  });

  it("refuses a 30-picture publish before replacing a preview", () => {
    const { dir } = h.paths();
    gallery(0);
    fs.writeFileSync(dir + "/page/index.html", "old");
    expect(publish().status).toBe(0);
    fs.writeFileSync(dir + "/page/index.html", "new");
    for (let i = 0; i < 30; i++) fs.writeFileSync(dir + "/page/" + i + ".jpg", "");
    const r = publish();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`30 of 24 pictures: ${advice}`);
    console.log(r.stderr.trim());
    expect(fs.readFileSync(dir + "/published/gallery/index.html", "utf8")).toBe("old");
  });

  it("shares a tally across folders and resets it for the latest send-back", () => {
    expect(capture(20).out).toContain("20 of 24 pictures");
    expect(capture(4, "more").out).toContain("24 of 24 pictures");
    expect(capture(1, "extra").err).toContain("25 of 24 pictures");
    back("Redo the landing\nCaptures: 3");
    expect(capture(3, "redo").out).toContain("3 of 3 pictures");
    back();
    expect(capture(8, "last").out).toContain("8 of 8 pictures");
  });

  it("counts replacements but leaves untouched local pictures out of the next sync", () => {
    const folder = h.paths().laptop + "/frames";
    expect(capture(3).out).toContain("3 of 24 pictures");
    fs.writeFileSync(folder + "/old.png", "previous round");
    fs.utimesSync(folder + "/old.png", 1, 1);
    const r = h.heavy(["frames", "--kind", "capture", "--out", "frames", "bash", "-c",
      "echo new > frames/sub/1.PNG && echo new > frames/sub/2.PNG"], { HEAVY_BRANCH: branch });
    expect(r.out).toContain("5 of 24 pictures");
  });

  it("uses a known explicit card on an unnamed branch and counts the launcher's actual sync folder", () => {
    const { dir, laptop } = h.paths();
    fs.mkdirSync(laptop + "/.ringmaster/tasks");
    fs.writeFileSync(laptop + "/.ringmaster/tasks/T123-other.md", "Captures: 1");
    const r = capture(2, "out", { HEAVY_BRANCH: "main", HEAVY_OUT_LOCAL: dir + "/returned" }, ["--card", "T123"]);
    expect(r.err).toContain("2 of 1 pictures");
    expect(fs.existsSync(dir + "/returned/sub/2.PNG")).toBe(true);
  });

  it("finds the label, then the worktree assignment or board line", () => {
    const { dir, laptop } = h.paths();
    const job = { branch: "feature/wire-mix", label: "wire-mix-capture", top: laptop };
    fs.writeFileSync(dir + "/team-status.json", JSON.stringify({ people: [{ tree: laptop, who: "eng9 (art)", now: "T123: landing" }] }));
    expect(captureCard(job, dir, dir)).toBe("T123");
    fs.writeFileSync(dir + "/sessions.json", JSON.stringify({ last: { eng9: { task: "/tasks/T546-wire-mix.md" } } }));
    expect(captureCard(job, dir, dir)).toBe("T546");
    expect(captureCard({ ...job, label: "before-t234-check" }, dir, dir)).toBe("T234");
    expect(captureCard({ ...job, label: "t234-check", branch }, dir, dir)).toBe("T745");
  });

  it("checks each unnamed job separately", () => {
    const env = { HEAVY_BRANCH: "main" };
    const r = capture(25, "first", env);
    expect(r.out).toContain("no card found: default limit");
    expect(r.err).toContain(`25 of 24 pictures: 1 over the limit of 24.`);
    expect(r.err).toContain(`: ${names(25, 25, "first")}. The capture passed`);
    expect(r.code).toBe(0);
    expect(capture(24, "next", env).code).toBe(0);
  });

  it("requires a brief decision above 48 even for a send-back and ignores rebase notices", () => {
    const data = h.paths().laptop + "/.ringmaster";
    fs.mkdirSync(data + "/tasks");
    const file = data + "/tasks/T745-test.md";
    fs.writeFileSync(file, "Captures: 60");
    expect(() => captureLimit("T745", data)).toThrow(/decision ID/);
    fs.writeFileSync(file, "Captures: 60 (D-raise)");
    const refusal = capture(1);
    expect(refusal.code).toBe(2);
    expect(refusal.err).toContain("decision ID");
    console.log(refusal.err.trim());
    fs.writeFileSync(data + "/decided.md", "## Pictures\n- D-raise · 2026-12-14 · More pictures? — Yes\n");
    expect(captureLimit("T745", data)).toMatchObject({ limit: 60, round: 1 });
    back("Captures: 55");
    fs.appendFileSync(data + "/metrics/events.jsonl", JSON.stringify({ kind: "back", code: "T745", notice: "rebase" }));
    expect(captureLimit("t745", data)).toMatchObject({ limit: 55, round: 2 });
    back("Captures: 61 (D-other)");
    expect(() => captureLimit("T745", data)).toThrow(/decision ID/);
  });

  it("adds the new publication allowance to the kept pictures", () => {
    gallery(20);
    expect(publish().status).toBe(0);
    back();
    expect(publish().status).toBe(0);
    gallery(24);
    expect(publish().status).toBe(0);
    gallery(36);
    expect(publish().stderr).toContain("36 of 32 pictures");
  });

  it("sums distinct overrides and the latest default", () => {
    const data = h.paths().laptop + "/.ringmaster";
    fs.mkdirSync(data + "/tasks");
    fs.writeFileSync(data + "/tasks/T745-test.md", "Captures: 12");
    back("Captures: 4");
    back("Captures: 6");
    back();
    expect(captureLimit("T745", data)).toMatchObject({ limit: 8, publishLimit: 30 });
    gallery(31);
    expect(publish().stderr).toContain("31 of 30 pictures");
  });

  it("skips built apps while the same capture set is limited", () => {
    gallery(30);
    expect(publish().status).toBe(1);
    fs.writeFileSync(h.paths().dir + "/page/manifest.webmanifest", "{}");
    expect(publish().status).toBe(0);
    expect(pageCLI().status).toBe(0);
  });

  it("refuses unknown cards and explicit IDs conflicting with a branch or label", () => {
    const { laptop } = h.paths();
    gallery(1);
    fs.writeFileSync(laptop + "/.ringmaster/next.json", JSON.stringify([{ id: "T123", category: "study" }]));
    expect(capture(1, "out", {}, ["--card", "T123"]).code).toBe(2);
    expect(capture(1, "out", { HEAVY_BRANCH: "main" }, ["--card", "T999"]).err).toContain("unknown card");
    expect(pageCLI("--card", "T999").stderr).toContain("unknown card");
    expect(() => captureCard({ card: "T123", label: "t745-pair" }, laptop + "/.ringmaster")).toThrow(/disagrees/);
  });

  it("enforces the default on unnamed publications and reports it", () => {
    gallery(24);
    const ok = pageCLI();
    expect(ok.status).toBe(0);
    expect(ok.stderr).toContain("no card found: default limit");
    gallery(25);
    expect(pageCLI("--study").stderr).toContain("25 of 24 pictures");
  });

  it("ignores study flags, old marks and incidental mentions even without a category", () => {
    const data = h.paths().laptop + "/.ringmaster";
    gallery(1);
    expect(publish("--study").status).toBe(0);
    gallery(30);
    fs.mkdirSync(data + "/tasks");
    const file = data + "/tasks/T745-test.md";
    fs.writeFileSync(file, "# T745: Implement the study");
    expect(publish().stderr).toContain("30 of 24 pictures");
    expect(publish("--study").status).toBe(1);
    expect(captureLimit("T745", data).limit).toBe(24);
    fs.writeFileSync(file, "# T745: Study: colour");
    expect(capture(30).out).toContain("study: no picture limit");
    expect(publish().status).toBe(0);
  });

  it("keeps a leading Study: in a brief without a card code in the heading", () => {
    const data = h.paths().laptop + "/.ringmaster";
    fs.mkdirSync(data + "/tasks");
    fs.writeFileSync(data + "/tasks/T745-colour.md", "# Study: colour");
    expect(captureLimit("T745", data).study).toBe(true);
  });

  it("recognizes study requests by category or leading text", () => {
    const data = h.paths().laptop + "/.ringmaster";
    for (const item of [{ category: "research" }, { category: "study" }, { text: "Study: colour" }]) {
      fs.writeFileSync(data + "/taken.json", JSON.stringify([{ id: "T745", ...item }]));
      expect(captureLimit("T745", data).study).toBe(true);
    }
  });

  it("drops pruned pictures from the round even on a job with no new frames", () => {
    expect(capture(25).err).toContain("25 of 24 pictures");
    const folder = h.paths().laptop + "/frames/sub/";
    fs.unlinkSync(folder + "24.PNG");
    fs.unlinkSync(folder + "25.PNG");
    const r = h.heavy(["frames", "--kind", "capture", "--out", "empty", "mkdir", "-p", "empty"], { HEAVY_BRANCH: branch });
    expect(r.code).toBe(0);
    expect(r.out).toContain("23 of 24 pictures");
    expect(capture(1, "extra").code).toBe(0);
  });

  it("counts only the picture formats and skips links and unpublished dotfiles", () => {
    const folder = h.paths().dir + "/pictures";
    fs.mkdirSync(folder);
    for (const name of ["a.png", "a.jpg", "a.JPEG", "a.webp", "a.GIF", ".a.png", "a.mp4", "a.svg"]) fs.writeFileSync(folder + "/" + name, "");
    fs.symlinkSync(folder, folder + "/loop");
    fs.symlinkSync(folder + "/a.png", folder + "/copy.png");
    expect(pictures(folder).size).toBe(6);
    expect(pictures(folder, true).size).toBe(5);
  });
});
