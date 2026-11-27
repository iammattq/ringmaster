// T246: Larkspur, the demo reel's made-up project (demo/PROJECT.md), as BoardState files the real board draws.
// `stateFor(name)` builds one step of the story (STEPS, in order); times are minutes before `recordedAt`, which the
// capture's server shifts to now, as board/e2e/fixture-server.mjs does. Everything here is invented.
//   node demo/larkspur.mjs <out dir>     writes every step as <out>/<step>.json (for FIXTURE_STATE, or a look by eye)
import fs from 'node:fs';
import path from 'node:path';

export const RECORDED = '2026-03-10T15:00:00.000Z';
export const STEPS = ['quiet', 'queued', 'working', 'asked', 'look', 'merged', 'released'];
const ago = min => new Date(Date.parse(RECORDED) - min * 60000).toISOString();

const CARDS = {
  T1: ['A watering rhythm for each plant', 'feature'],
  T2: ['One morning note: what needs water today', 'feature'],
  T3: ['The plant screen, second pass', 'polish'],
  T4: ['The plant list works offline and syncs', 'feature'],
  T5: ['A photo a week, as a growth strip', 'feature'],
  T6: ['Light meter: how bright is this window?', 'research'],
  T7: ['The empty garden: a first-run screen', 'polish'],
  T8: ['Share a garden with a housemate', 'feature'],
  T9: ['Search plants by their common name', 'feature'],
  T10: ['Watering streaks reset at midnight in the wrong time zone', 'fix'],
};
const ROLE = { eng1: 'interface', eng2: 'data', eng3: 'design' };
const BRANCH = { T1: 'feat/watering-rhythm', T2: 'feat/morning-note', T3: 'design/plant-screen', T10: 'fix/streak-zone', T4: 'feat/offline', T7: 'design/empty-garden', T9: 'feat/plant-search' };

const D1 = {
  id: 'D1', title: 'Morning note: one note, or one per plant?',
  q: 'Larkspur tells you what needs water. One note at 8:00 lists every plant due today; a note per plant comes at each plant\'s own time. One note is quieter; a note per plant is more exact for plants that like an evening drink.',
  rec: 'One note at 8:00', options: ['One note at 8:00', 'A note per plant'], blocks: 'T2',
};
const L1 = {
  id: 'L1', title: 'The plant screen, second pass',
  what: 'The plant screen after the second pass: the photo large, the next watering as one plain line, the light as a small gauge, the care notes folded away. Slide between the two, then try it on the preview.',
  branch: BRANCH.T3, verifiedAt: '7d2e91c4', screenshot: 'plant-after.png', target: 'plant-before.png',
  link: 'https://preview.larkspur.example/plant/rubber-plant', links: [{ name: 'Preview, the plant screen', url: 'https://preview.larkspur.example/plant/rubber-plant' }],
};

/** Each step's story: what's in Ideas and Queued, who works on what at which stage, the queue, the PM's lines. */
const STORY = {
  quiet: {
    todo: ['T10', 'T9', 'T8', 'T7', 'T6', 'T5', 'T4', 'T3', 'T2', 'T1'], next: [], work: {},
    pm: 'Reading the new ideas', log: [[2, 'Reading the new ideas', 'reviewing']],
  },
  queued: {
    todo: ['T8', 'T6', 'T5'], next: [['T1', 'briefed'], ['T2', 'briefed'], ['T3', 'briefed'], ['T10', 'queued'], ['T4', 'queued'], ['T9', 'queued'], ['T7', 'queued']], work: {},
    pm: 'Briefing T1, T2 and T3', log: [[1, 'Briefed T3: the plant screen, second pass', 'started'], [3, 'Briefed T2: the morning note', 'started'], [5, 'Briefed T1: a watering rhythm', 'started'], [9, 'Queued seven ideas from Sam', 'reviewing']],
  },
  working: {
    todo: ['T8', 'T6', 'T5'], next: [['T4', 'briefed'], ['T9', 'briefed'], ['T7', 'queued']],
    work: {
      eng1: { id: 'T1', stage: 'building', step: 3, steps: 4, since: 48, line: 'T1 step 3: the rhythm follows the light; a north window waters half as often' },
      eng2: { id: 'T2', stage: 'building', step: 2, steps: 3, since: 41, line: 'T2 step 2: the note lists today\'s plants, grouped by room' },
      eng3: { id: 'T3', stage: 'building', step: 2, steps: 3, since: 36, line: 'T3 step 2: the photo leads; the next watering as one line' },
    },
    pm: 'Reviewing T10', log: [[2, 'Reviewing T10: the streak fix', 'reviewing'], [14, 'Merged T10: streaks reset at local midnight', 'merged'], [36, 'Started T3: the plant screen, second pass', 'started'], [41, 'Started T2: the morning note', 'started'], [48, 'Started T1: a watering rhythm', 'started']],
    done: ['T10'],
  },
  asked: {
    todo: ['T8', 'T6', 'T5'], next: [['T4', 'briefed'], ['T9', 'briefed'], ['T7', 'queued']],
    work: {
      eng1: { id: 'T1', stage: 'building', step: 4, steps: 4, since: 56, line: 'T1 step 4: the schedule screen, one row a plant; checks green' },
      eng2: { id: 'T2', stage: 'you', since: 49, asked: 4, line: 'T2: one note at 8:00, or a note per plant? Asked Sam as D1' },
      eng3: { id: 'T3', stage: 'building', step: 3, steps: 3, since: 44, line: 'T3 step 3: the light gauge; the care notes fold away' },
    },
    decide: [D1],
    pm: 'Waiting on Sam for D1', log: [[4, 'Asked Sam D1: one morning note, or one per plant?', 'waiting'], [10, 'Reviewing T1 step 3', 'reviewing'], [22, 'Merged T10: streaks reset at local midnight', 'merged'], [44, 'Started T3: the plant screen, second pass', 'started'], [49, 'Started T2: the morning note', 'started']],
    done: ['T10'],
  },
  look: {
    todo: ['T8', 'T6', 'T5'], next: [['T4', 'briefed'], ['T9', 'briefed'], ['T7', 'queued']],
    work: {
      eng1: { id: 'T1', stage: 'review', since: 63, line: 'T1: a watering rhythm for each plant; checks green; preview /t1/' },
      eng2: { id: 'T2', stage: 'building', step: 3, steps: 3, since: 56, line: 'T2 step 3: one note at 8:00 (D1); quiet hours respected' },
      eng3: { id: 'T3', stage: 'you', since: 51, look: true, line: 'T3: the plant screen, second pass; a look for Sam (L1)' },
    },
    look: [L1],
    pm: 'Reviewing T1', log: [[1, 'Asked Sam L1: the plant screen, second pass', 'waiting'], [3, 'Reviewing T1: a watering rhythm', 'reviewing'], [6, 'Sam answered D1: one note at 8:00', 'merged'], [29, 'Merged T10: streaks reset at local midnight', 'merged'], [51, 'Started T3: the plant screen, second pass', 'started']],
    done: ['T10'],
  },
  merged: {
    todo: ['T8', 'T6', 'T5'], next: [['T7', 'briefed']],
    work: {
      eng1: { id: 'T9', stage: 'building', step: 1, steps: 3, since: 6, line: 'T9 step 1: common names from the plant list, any word matches' },
      eng2: { id: 'T4', stage: 'building', step: 1, steps: 4, since: 4, line: 'T4 step 1: the plant list kept on the phone; edits queue offline' },
    },
    pm: 'Release v0.2.0: notes first', log: [[1, 'Merged T2: one morning note at 8:00', 'merged'], [3, 'Merged T1: a watering rhythm for each plant', 'merged'], [5, 'Merged T3: the plant screen, second pass', 'merged'], [6, 'Started T4: offline sync', 'started'], [8, 'Sam answered L1: Good', 'merged']],
    done: ['T10', 'T3', 'T1', 'T2'],
  },
};

// released: the merged board a few minutes on, v0.2.0 tagged (its four lines, their cost and time on Releases)
STORY.released = { ...STORY.merged, released: true, pm: 'Released v0.2.0',
  log: [[0, 'Released v0.2.0: 2 features, 2 fixes', 'merged'], ...STORY.merged.log.slice(0, 4)] };
const V2 = { tag: 'v0.2.0', date: RECORDED.slice(0, 10), count: 4, gapDays: 8,
  totals: { tasks: 4, wallMs: 4.6 * 3600e3, activeMs: 3.1 * 3600e3, tokens: { input: 1.9e6, output: 0.41e6, cacheWrite: 2.2e6, cacheRead: 19.5e6 }, cost: 21.84, costUnknown: 0 },
  decisions: { with: 2, against: 0, own: 0, none: 0 } };

const text = id => CARDS[id][0];
const DONE = { T10: 'Watering streaks reset at local midnight (3fa81c2)', T3: 'The plant screen: the photo leads, the next watering in one line (b71e0d4)', T1: 'A watering rhythm for each plant, from its light (9c4a6e1)', T2: 'One morning note at 8:00 with what needs water (e05b37a)' };
const EARLIER = ['v0.1.0 released: accounts, plants and photos', 'Add a plant from a photo, a name and its window', 'Sign-in by email code', 'First deploy: a preview per branch'];

export function stateFor(name) {
  const s = STORY[name];
  if (!s) throw new Error(`no step ${name}: ${STEPS.join(', ')}`);
  const members = Object.keys(s.work), done = (s.done ?? []).map(id => DONE[id]);
  const doneLines = [...done.slice().reverse(), ...EARLIER];
  let f = 0;
  const doneIds = Object.fromEntries(doneLines.slice().reverse().map(t => [t, `F${++f}`]));
  const waiting = (s.decide?.length ?? 0) + (s.look?.length ?? 0);
  return {
    pool: 4,
    recordedAt: RECORDED,
    project: { name: 'larkspur', root: '/larkspur' },
    projects: [{ name: 'larkspur', root: '/larkspur', waiting, blocked: 0, working: members.length > 0 }],
    designer: 'Sam',
    environments: [{ name: 'Local', url: 'http://localhost:5173' }, { name: 'Preview', url: 'https://preview.larkspur.example' }, { name: 'Live', url: 'https://larkspur.example' }],
    queue: { updated: ago(1), decide: s.decide ?? [], look: s.look ?? [], run: [] },
    answers: {},
    work: {
      updated: ago(1),
      people: [
        { who: 'PM', now: s.pm, since: ago(s.log[0][0]), next: name === 'merged' ? ['Release v0.2.0: notes first'] : [] },
        ...members.map(m => ({ who: `${m} (${ROLE[m]})`, now: `${s.work[m].id}: ${text(s.work[m].id)} (${BRANCH[s.work[m].id]})`, since: ago(s.work[m].since), next: [], tree: `~/larkspur-team/${m}` })),
      ],
      done: doneLines,
    },
    // To do: newest first, a few minutes apart
    todo: s.todo.map((id, i) => ({ at: ago(70 + i * 9), text: text(id), id })),
    next: s.next.map(([id], i) => ({ at: ago(30 - i), text: text(id), id, category: CARDS[id][1] })),
    ids: { last: { T: 10, Q: 1, F: f }, queued: name === 'merged' ? { 'Release v0.2.0: notes first': 'Q1' } : {}, done: doneIds },
    inbox: Object.fromEntries(members.map(m => [m, { at: ago(s.work[m].asked ?? 2), kind: s.work[m].stage === 'you' && !s.work[m].look ? 'question' : s.work[m].stage === 'review' ? 'done' : 'progress', text: s.work[m].line }])),
    watch: {
      at: ago(0.5),
      people: Object.fromEntries(members.map(m => [m, { state: s.work[m].stage === 'review' ? 'done' : 'active', lastSeen: ago(0.5), alive: true, branch: BRANCH[s.work[m].id] }])),
      runs: [], agents: [], builds: 0,
    },
    release: s.released ? 'v0.2.0' : 'v0.1.0',
    sync: { hash: 'c4d5e6f7a8', ok: true, at: ago(3) },
    completed: {
      releases: [...(s.released ? [V2] : []), { tag: 'v0.1.0', date: '2026-03-02', count: 4, gapDays: null }],
      lines: [
        ...done.map(t => ({ text: t, id: doneIds[t], release: s.released ? 'v0.2.0' : null, by: s.released ? 'position' : 'none' })),
        ...EARLIER.map(t => ({ text: t, id: doneIds[t], release: 'v0.1.0', by: 'position' })),
      ],
      stats: s.released ? { releases: 2, averageGapDays: 8, unreleased: 0, placed: doneLines.length, total: doneLines.length }
        : { releases: 1, averageGapDays: null, unreleased: done.length, placed: EARLIER.length, total: doneLines.length },
      unreleasedTotals: { tasks: 0, wallMs: 0, activeMs: 0, tokens: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 }, cost: 0, costUnknown: 0 },
      decisions: s.released ? [
        { id: 'D1', date: RECORDED.slice(0, 10), title: 'Morning note: one note, or one per plant?', answer: 'One note at 8:00', rec: 'One note at 8:00', bucket: 'with', release: 'v0.2.0' },
        { id: 'L1', date: RECORDED.slice(0, 10), title: 'The plant screen, second pass', answer: 'Good', rec: 'Good', bucket: 'with', release: 'v0.2.0' },
      ] : [], unreleasedDecisions: { with: 0, against: 0, own: 0, none: 0 },
    },
    at: RECORDED,
    version: 'c4d5e6f7a8',
    doorbell: { version: 'c4d5e6f7a8', current: 'c4d5e6f7a8', behind: false },
    pmLog: s.log.map(([min, t, kind]) => ({ at: ago(min), text: t, kind })),
    progress: {
      stages: {
        ...Object.fromEntries(s.next.map(([id, stage]) => [id, { stage }])),
        ...Object.fromEntries(members.map(m => { const w = s.work[m]; return [w.id, { stage: w.stage, who: m, ...(w.step ? { step: w.step } : {}), ...(w.steps ? { steps: w.steps } : {}) }]; })),
      },
      started: members.map(m => ({ id: s.work[m].id, text: text(s.work[m].id), at: ago(s.work[m].since + 2) })),
      members: Object.fromEntries(members.map(m => [m, [s.work[m].id]])),
    },
    categories: {
      list: [{ name: 'feature', meaning: 'new behaviour' }, { name: 'fix', meaning: 'something broken' }, { name: 'polish', meaning: 'a visual or motion refinement of something that works' }, { name: 'research', meaning: 'a report, no code' }],
      of: Object.fromEntries(Object.entries(CARDS).map(([id, [, c]]) => [id, c])),
      open: members.map(m => s.work[m].id),
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = path.resolve(process.argv[2] ?? 'demo/states');
  fs.mkdirSync(out, { recursive: true });
  for (const n of STEPS) fs.writeFileSync(path.join(out, `${n}.json`), JSON.stringify(stateFor(n), null, 1) + '\n');
  console.log(`${STEPS.length} states in ${out}`);
}
