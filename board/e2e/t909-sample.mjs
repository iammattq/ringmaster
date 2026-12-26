// The made-up ideas of T1027's pictures and preview (T909's until then): one of each kind the Ideas list has, told as the
// facts core/board/ideas.mjs reads, so every row is worked out by the rule itself and none is written by hand.
//   import { sample } from './t909-sample.mjs'      the facts, as of `now` (t909.mjs)
//   node board/e2e/t909-sample.mjs <file>           their rows, written into a throwaway copy of board/src/sample-data.ts
//                                                   (t909-pc.sh sample): the branch's own sample isn't changed
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const DAY = 24;
/** The facts at `now`; what ended more than ten days before it was put away by the rules before T1027. */
export function sample(now) {
  const at = h => new Date(Date.parse(now) - h * 3_600_000).toISOString();
  const link = name => `http://localhost:4790/${name}/`;
  const page = (card, name, title, h, note) => ({ name, title, card, note, at: at(h), path: `/p/${name}/index.html`, url: link(name) });
  const chat = (id, h, name, text, answer, stand, more = {}) => ({ id, at: at(h), read: at(1), brainstorm: true, text, answer: { at: at(h - 0.1), text: answer, name, stand }, thread: [], ...more });
  const asked = (id, h, text, answer) => ({ id, at: at(h), read: at(1), text, answer: { at: at(h - 0.1), text: answer }, thread: [] });
  const card = (id, text, h, more = {}) => ({ id, text, category: 'feature', at: at(h), ...more });
  const landed = h => ({ finished: { at: at(h), by: 'merge' } });
  return {
    doneFrom: at(10 * DAY), questionsFrom: '2026-01-01T00:00:00.000Z', summaries: {},
    questions: [
      chat('Q940', 50, 'Turning a mirror', 'Should a mirror tile turn with a tap?', 'A tap turning it a quarter is the quickest to learn. A study can show it beside a drag.', 'A tap turns it a quarter', { studies: ['T941'], tasks: ['T942', 'T943'] }),
      chat('Q944', 40, 'Lit from the start', 'Could a level start with the light already on?', 'It could, for the first three levels: it shows the goal before the first move.', 'The first three levels start lit', { tasks: ['T945', 'T946'] }),
      chat('Q950', 30, 'A hint when stuck', 'What if someone is stuck on a level for two minutes?', 'Light the next mirror to turn, faintly, and only once a level.', 'One faint hint a level', { tasks: ['T951', 'T952'] }),
      chat('Q955', 3, 'Two players', 'Could two people solve one level together?', 'Yes, each with mirrors of their own. The hard part is levels that need both.', 'Each player has their own mirrors'),
      chat('Q960', 90, 'Levels people make', 'Could people make levels and share them?', 'A link that holds the whole level is the least work, with nothing to store.', 'A link holds the level', { tasks: ['T961'] }),
      chat('Q965', 120, 'Sound for a solved level', 'What should a solved level sound like?', 'One short chord, the same for each level, so it is known at once.', 'One short chord'),
      chat('Q970', 20 * DAY, 'Undo a move', 'Can a move be undone?', 'Yes, every one back to the start of the level.', 'Every move, back to the start', { tasks: ['T971'] }),
      chat('Q972', 22 * DAY, 'A timer on each level', 'Should there be a timer?', 'It would rush people, and nothing else in the game does.', 'None', { closed: at(21 * DAY), conclusion: { at: at(21 * DAY), text: 'No timer: nothing else in the game rushes people' } }),
      chat('Q974', 60, 'Daily level', 'A new level every day?', 'Possible, but it needs a level a day made and checked.', 'A level a day'),
      asked('Q980', 26, 'Which levels take people the longest?', 'Levels 14 and 19: twice as long as the ones beside them.'),
      asked('Q981', 70, 'Does the game work with no network?', 'Yes, once it has loaded. Nothing after that needs one.'),
      asked('Q982', 12 * DAY, 'How big is the download?', '1.8 MB, most of it the sounds.'),
    ],
    studies: [page('T941', 't941-mirror-turns', 'Turning a mirror: a tap beside a drag', 46, 'A tap is quicker to learn')],
    studiesArchived: [{ ...page('T985', 't985-tile-colours', 'Tile colours in low light', 15 * DAY, 'Two of the five are hard to tell apart'), archived: at(14 * DAY) }],
    studiesDecided: [{ ...page('T987', 't987-level-map', 'A map of the levels', 13 * DAY, 'A path reads better than a grid'), decided: { how: 'go', at: at(12 * DAY) } }],
    taken: [
      card('T941', 'Study: turning a mirror', 48, { category: 'research', question: 'Q940', ...landed(46) }),
      card('T942', 'A tap turns a mirror a quarter', 40, { question: 'Q940', ...landed(20) }), card('T943', 'A turning mirror clicks', 40, { question: 'Q940', ...landed(5) }),
      card('T945', 'The first three levels start lit', 38, { question: 'Q944', ...landed(30) }), card('T946', 'The light fades in', 38, { question: 'Q944', ...landed(9) }),
      card('T951', 'Know when someone is stuck', 28, { question: 'Q950', ...landed(8) }), card('T952', 'Light the next mirror to turn', 28, { question: 'Q950' }),
      card('T961', 'A level in a link', 60, { question: 'Q960' }), card('T971', 'Undo, back to the start', 20 * DAY, { question: 'Q970', ...landed(18 * DAY) }),
      card('T985', 'Study: tile colours in low light', 16 * DAY, { category: 'research', ...landed(15 * DAY) }), card('T987', 'Study: a map of the levels', 14 * DAY, { category: 'research', ...landed(13 * DAY) }),
    ],
    next: [], todo: [{ id: 'T990', text: 'A level that turns by itself', at: at(100) }],
    marks: {
      Q940: { verdict: { how: 'proceed', at: at(44), study: 't941-mirror-turns', title: 'Turning a mirror: a tap beside a drag', url: link('t941-mirror-turns'), cards: ['T941'], own: ['T941'], before: {} } },
      Q960: { parked: { at: at(20), reason: '' } }, Q965: { parked: { at: at(80), reason: 'after the first ten levels' } },
      Q974: { dropped: { at: at(50), reason: 'a level a day is too many to make' } },
    },
    progress: { stages: { T952: { stage: 'building', who: 'eng2' }, T961: { stage: 'building', who: 'eng1' } } },
    queue: { look: [], decide: [], run: [] },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { ideasOf } = await import('../../core/board/ideas.mjs');
  // the sample board's own day, moved to today with everything else on it
  const now = '2026-01-15T15:00:00.000Z', file = process.argv[2], facts = sample(now), { ideas } = ideasOf(facts, Date.parse(now));
  let s = fs.readFileSync(file, 'utf8');
  for (const [mark, rows] of [['const questions = [', facts.questions], ['const ideas: Idea[] = [', ideas]]) {
    if (s.split(mark).length !== 2) throw new Error(`sample-data.ts: "${mark}" isn't there once`);
    s = s.replace(mark, () => `${mark}\n    ...(JSON.parse(${JSON.stringify(JSON.stringify(rows))}) as never[]),`);
  }
  fs.writeFileSync(file, s);
}
