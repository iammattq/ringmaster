// What studies.sh answers, for the stand-in board: an idea's chat with three studies, a build guide and one being made, two
// more whose answers are new, and a question that no idea has. Run by stand-in-board.mjs studies: node ios/tools/studies.mjs <project>.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { guideOf } from "../../core/board/guide.mjs";
import { runsFile } from "../../core/discovery.mjs";
import { ideasRoot, makeIdeaFolder } from "../../core/idea-folder.mjs";
import { projectPaths } from "../../core/paths.mjs";
import { previewsDir, publishPreview, recordPublish } from "../../core/previews.mjs";
import { proc } from "../../core/proc.mjs";

const repo = process.argv[2], p = projectPaths(repo);
for (const [what, at] of [["previews", previewsDir()], ["ideas", ideasRoot(p)]]) if (!path.resolve(at).startsWith(path.dirname(repo) + path.sep)) throw new Error(`the pages would go in this computer's own ${what}`);
const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString(), put = (f, v) => fs.writeFileSync(f, JSON.stringify(v));
execFileSync("git", ["init", "-q", "-b", "main", repo]);
const g = guideOf("Three ways to hold a map open in the wind.\n\nBuild guide: The folding map case\n\n**Goal**: a case that holds the map open.\n\n**Cards**\n- The case\n- Its strap\n\nIt can start any day.");
put(p.questions, [{ id: "Q1", brainstorm: true, at: at(90), text: "A map case for windy days" }, { id: "Q2", followUp: "Q1", at: at(80), text: "Write the guide" }, { id: "Q5", brainstorm: true, at: at(70), text: "A bell for the trail gate" }, { id: "Q6", brainstorm: true, at: at(60), text: "Benches at the lake" }, { id: "Q7", at: at(50), text: "Is the lake road open?" }]);
put(p.questionAnswers, { Q1: { at: at(88), text: "Wind lifts the corner first." }, Q2: { at: at(78), text: g.text, guide: g.guide }, Q5: { at: at(68), text: "Brass rings longest in the rain." }, Q6: { at: at(58), text: "Oak lasts ten winters." }, Q7: { at: at(48), text: "From May, once the snow has gone." } });
for (const [name, title] of [["case-clip", "A clip on each corner"], ["case-strap", "A strap across it"], ["case-magnet", "Magnets in the edge"]]) {
  const page = path.join(makeIdeaFolder(p, "Q1", name), "page"); fs.mkdirSync(page, { recursive: true }); fs.writeFileSync(`${page}/index.html`, `<title>${title}</title>`);
  publishPreview(name, page, { study: true, idea: "Q1" }); recordPublish(name, { project: p.name, idea: "Q1", study: true, title });
}
const run = spawn("sleep", ["900"], { detached: true, stdio: "ignore" }); run.unref();
put(runsFile(p), { n: 1, runs: [{ id: "W1", idea: "Q1", kind: "research", piece: "wind", name: "case-wind", round: 1, title: "How strong the wind is up there", words: "how strong the wind is up there", state: "running", at: at(6), startedAt: at(6), pid: run.pid, start: proc.start(run.pid) }] });
