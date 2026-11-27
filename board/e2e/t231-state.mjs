#!/usr/bin/env node
// T231's fixture: the sample state with a long Queued (the PM's next items four times over: sixteen cards) beside a short Ideas
// (one note), so a swipe goes from a long column to a short one. Writes the state to <file>:
//   node e2e/t231-state.mjs <file>
import fs from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('usage: t231-state.mjs <file>'); process.exit(2); }
const s = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url), 'utf8'));
const next = [];
for (let i = 0; i < 4; i++) for (const n of s.next) next.push({ ...n, id: `T${100 + next.length}`, text: `${n.text} (${next.length + 1})` });
s.next = next;
s.todo = s.todo.slice(0, 1);
fs.writeFileSync(file, JSON.stringify(s, null, 1));
