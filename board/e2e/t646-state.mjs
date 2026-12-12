#!/usr/bin/env node
// T646's capture state: the ideas fixture (fixture/ideas.json) with two questions the designer asked in Ask, read by a
// tree's own core/board/ideas.mjs (as t639-state.mjs). Q960, answered with lettered options whose actions are written
// first (the real asker's answer from T646's round trip: a. Task:, b. a plain reply, c. Study:); Q961, an answer whose
// Task: option was picked and made into T88 (its `picks`, as the server's questionsFor gives them).
//   node e2e/t646-state.mjs <tree> <out.json>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [tree, out] = process.argv.slice(2);
if (!tree || !out) { console.error('usage: t646-state.mjs <tree> <out.json>'); process.exit(2); }
const { ideasOf } = await import(path.resolve(tree, 'core/board/ideas.mjs'));
const s = JSON.parse(fs.readFileSync(fileURLToPath(new URL('./fixture/ideas.json', import.meta.url)), 'utf8'));
const NOW = Date.parse(s.recordedAt), ago = min => new Date(NOW - min * 60_000).toISOString();
const TASK = "Task: Rewrite T370's brief to match spec step 7, so saving closes the sheet. Make sure the undo toast from T371 still shows after the sheet closes, and leave T371 as it is.";
const q960 = {
  id: 'Q960', at: ago(30), text: 'Read NOTES.md. T370 does not match the spec step 7; T371 does. Should I rewrite T370 to match, or leave both as they are? Give me the choices.',
  answer: {
    at: ago(28),
    text: "I'd rewrite T370. I only have NOTES.md to go on: there are no T370 or T371 briefs in the data folder, and I haven't seen the spec itself.\n\n- **T370** is \"Rewrite the settings page's save flow.\" Its brief predates the spec. Step 7 of the spec says saving closes the sheet, so the brief is out of date.\n- **T371** is \"Add an undo toast after saving settings.\" NOTES.md says it already matches the spec.\n\nIf the brief stays as it is, a member will build the old save flow and you'll have to correct it afterwards. Leaving both alone only makes sense if you're deliberately changing step 7.\n\nOne thing to check first is how T371's undo toast fits a sheet that closes on save. The toast has to outlive the sheet, so it needs to live in the page, not in the sheet. T370's rewrite should say so.\n\nOptions:\na. " + TASK + "\nb. Leave both as they are\nc. Study: Check T370 and T371 against the whole spec, not only step 7, and list every place where T370's brief disagrees with it.",
  },
};
const q961 = {
  id: 'Q961', at: ago(60), text: 'The search box on the help page loses its text when I switch tabs. Is that a bug or on purpose?',
  answer: {
    at: ago(58),
    text: 'A bug. The box keeps its text in the tab, so switching tabs drops it. Nothing in the spec asks for that.\n\nOptions:\na. Task: Keep the help search\'s text in the page, so switching tabs leaves it as typed.\nb. Leave it: nobody has asked for it\nc. Idea: Remember the last search across visits',
  },
  read: ago(57),
  task: 'T88',
  picks: [{ on: 'Q961', option: "Task: Keep the help search's text in the page, so switching tabs leaves it as typed.", make: 'task', at: ago(57), card: 'T88' }],
};
const r = ideasOf({ questions: [q960, q961], questionsFrom: ago(2 * 1440) }, NOW);
for (const id of ['Q960', 'Q961']) {
  const i = r.ideas.find(x => x.id === id);
  console.log(`${id} from ${tree}: ${i ? `${i.state}${i.badge ? ` (${i.badge})` : ''}${i.unread ? ', unread' : ''}` : 'no idea'}`);
}
const rank = { active: 0, parked: 1, done: 2 };
s.ideas = [...s.ideas, ...r.ideas].sort((x, y) => rank[x.state] - rank[y.state] || (x.state === 'active' ? (y.you ? 1 : 0) - (x.you ? 1 : 0) : 0) || String(y.at ?? '').localeCompare(String(x.at ?? '')));
s.questions.push(q960, q961);
fs.writeFileSync(out, JSON.stringify(s));
