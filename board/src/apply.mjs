// The board's actions applied to a BoardState in memory: the way core/board/actions.mjs applies them to the data files.
// Shared by the demo build (a preview with no server) and the e2e fixture server. Pure: returns a new state, or an error.
//   apply(state, action, now?) → { state } | { error }
import { actionOf, letterOf, parseOptions, pickedIn, settles } from '../../core/board/options.mjs';
import { releasingWords } from '../../core/board/release-words.mjs';
import { doneWord, parkRefusal } from '../../core/board/park-rule.mjs';
import { DROP_ASKS } from '../../core/board/drop-words.mjs';
import { newestGuide, withoutGuide } from '../../core/board/guide.mjs';
import { chatUnread, turnsOf, workNews } from '../../core/board/unread.mjs';
import { buildWords, dropSide, giveTitle, keepLine, openSide, ownWords, saySide, stillWords, unkeepLine, VERDICTS } from '../../core/board/idea-extras.mjs';
/** The turn at which an Ask thread becomes a brainstorm (T406 step 3): as core/board/questions.mjs BRAINSTORM_TURN. */
export const BRAINSTORM_TURN = 3;
/** What was sent from a Knowledge document's rule keeps it (T873): `{doc, rule}`; the server adds the rule's words. */
const fromRule = (a) => (a.passage ? { passage: a.passage } : {});
/** `s` with card `id`'s chat read (T1031, card-chat.mjs cardRead): none of what its unread row said. */
export const readCard = (s, id) => {
  const { unread: _u, title: _t, said: _s, ...c } = s.cardChats?.[id] ?? {};
  return s.cardChats?.[id] ? { ...s, cardChats: { ...s.cardChats, [id]: c } } : s;
};
/** A thread's last question (T105): its last response, or the question itself. */
export const lastOf = (q) => turnsOf(q).at(-1);

const talking = (i) => (i.build ? buildWords(i.build) : 'Talking');
/** Whether a message in idea `i` wakes it, as actions.mjs sleeps: an Active one too, over a Park or Drop. */
const sleeps = (i) => !i.aside && (i.state !== 'active' || !!i.held || !!i.dropped);
/** Idea `i` Active again: picked up, or written in while it was Parked or Done (T1027), as actions.mjs wake. */
function awake(i, now) {
  const { reason: _r, dropped: _d, held: _h, still: _s, ...rest } = i;
  return { ...rest, state: 'active', badge: (i.state === 'active' && i.badge) || talking(i), at: now, events: [...i.events, { at: now, text: 'Picked up' }] };
}
/** The designer wrote in idea `i`: a Parked or Done one is Active again, with the cards its Park took out of Queued back
 *  there (T1027), as actions.mjs wake. */
function wake(s, i, now) {
  const { shelved = [], ...rest } = awake(i, now);
  s.next = [...(s.next ?? []), ...shelved.map(c => ({ ...c, at: now }))];
  s.ideas = s.ideas.map(x => (x === i ? rest : x));
}
/** A press that goes on with idea `i` wakes it as a message does (T1027), as actions.mjs goesOn: all but one dropped and in
 *  Done, which only Pick up brings back. */
const goesOn = (s, i, now) => { if (i && !(i.dropped && i.state === 'done') && sleeps(i)) wake(s, i, now); };
/** What answer `text` to item `id` goes on with, as actions.mjs answeredIdeas; before the answer is saved. */
function answered(s, id, text, now) {
  const it = [...(s.queue?.look ?? []), ...(s.queue?.decide ?? [])].find(x => x.id === id);
  if (ownWords(it, String(text ?? '').trim())) goesOn(s, (s.ideas ?? []).find(i => i.id === s.ideaItems?.[id]), now);
}
/** Question `id`'s answer acted on (T1048), as questions.mjs actedOn: out of For you. */
const acted = (s, id, now) => { const q = (s.questions ?? []).find(x => x.id === id); if (q && !q.brainstorm) q.read = now; };
/** Idea `i` as the designer's Done leaves it (T1027), as actions.mjs ideaDone: what still goes on is said on its row. */
function ended(s, i, now) {
  if (i.state === 'done' && !i.aside) return i;
  acted(s, i.id, now);
  const { badge: _b, you: _y, needs: _n, unread: _u, build: _w, dropped: _d, held: _h, reason: _r, aside: _a, ...rest } = i;
  const queued = i.cards.filter(c => (s.next ?? []).some(t => t.id === c)).length, still = stillWords({ build: (i.track?.Build?.length ?? 0) + (i.track?.['In review']?.length ?? 0), queued });
  return { ...rest, state: 'done', at: now, ...(still ? { still } : {}), events: [...i.events, { at: now, text: 'Done' }] };
}

/**
 * The preview's stand-in for the PM's reply (T105; a check's hook, api.ts SAMPLE_ANSWER): on question `id`'s thread, a
 * Make an idea being written becomes the idea (in To do, linked; the question archived, linked to it), as the server
 * makes it; else a Make a task being written becomes the task (T251: at the end of Queued, linked); else the thread's
 * waiting question is answered. Returns the new state, or null when nothing waits.
 */
export function pmAnswer(state, id, text, now = new Date().toISOString()) {
  const s = structuredClone(state), root = (s.questions ?? []).find(q => q.id === id);
  if (!root) return null;
  // a brainstorm (T339) is never archived by a Make: the card is listed on the answer it came from (`from`, else its first)
  const listOn = (field, id) => { const on = (root.thread ?? []).find(x => x.id === root.from) ?? root; on[field] = [...(on[field] ?? []), id]; delete root.from; };
  if (root.writing) {
    delete root.writing;
    s.ids.last.T++;
    if (root.brainstorm) listOn('ideas', 'T' + s.ids.last.T);
    else { root.idea = 'T' + s.ids.last.T; root.archived ??= now; }
    s.todo.push({ at: now, text, id: 'T' + s.ids.last.T, question: root.id, ...(root.images?.length ? { images: root.images } : {}) });
    return { ...s, at: now };
  }
  // a Make a study (T406) as a Make a task: queued as research, saying it is a study
  for (const [flag, made] of [['writingTask', 'task'], ['writingStudy', 'study']]) {
    if (!root[flag]) continue;
    delete root[flag];
    s.ids.last.T++;
    if (root.brainstorm) listOn(made === 'task' ? 'tasks' : 'studies', 'T' + s.ids.last.T);
    else { root[made] = 'T' + s.ids.last.T; root.archived ??= now; }
    const said = made === 'study' && !/\bstud(y|ies)\b/i.test(text) ? `Study: ${text}` : text;
    s.next.push({ at: now, text: said, id: 'T' + s.ids.last.T, question: root.id, ...(made === 'study' ? { category: 'research' } : {}), ...(root.images?.length ? { images: root.images } : {}) });
    return { ...s, at: now };
  }
  const last = lastOf(root);
  if (last.answer) return null;
  last.answer = { at: now, text };
  return { ...s, at: now };
}

export function apply(state, a, now = new Date().toISOString()) {
  const s = structuredClone(state);
  const take = (list, id) => { const i = list.findIndex(t => t.id === id); return i < 0 ? null : list.splice(i, 1)[0]; };
  switch (a.kind) {
    case 'answer': if (a.text?.trim().length > 4000) return { error: 'This answer is too long (4,000 characters at most)' }; answered(s, a.id, a.text, now); if (a.text) s.answers[a.id] = a.text; else delete s.answers[a.id]; break;
    case 'answers': {
      // a look and its decide, answered together (T36): all or nothing
      const given = (a.answers ?? []).map(x => ({ id: x.id, text: String(x.text ?? '').trim() }));
      if (!given.length) return { error: 'no answers' };
      if (given.some(x => !x.text)) return { error: 'an empty answer' };
      if (given.some(x => x.text.length > 4000)) return { error: 'This answer is too long (4,000 characters at most)' };
      // Needs work on a paired look ends the pair (T325): its decide is withdrawn, not answered (actions.mjs pairEnd)
      for (const x of given) {
        const d = /^needs work(?::|$)/i.test(x.text) ? s.queue.look.find(l => l.id === x.id)?.for : undefined;
        if (d && !given.some(y => y.id === d) && !s.answers[d]) s.queue.decide = s.queue.decide.filter(it => it.id !== d);
      }
      for (const x of given) { answered(s, x.id, x.text, now); s.answers[x.id] = x.text; }
      break;
    }
    case 'todo': {
      if (a.text?.trim().length > 2000) return { error: 'This to-do is too long (2,000 characters at most)' };
      if ((a.images ?? []).length > 4) return { error: 'A to-do holds 4 images at most' };
      s.ids.last.T++;
      s.todo.push({ at: now, text: a.text, id: 'T' + s.ids.last.T, ...fromRule(a), ...(a.images?.length ? { images: a.images } : {}) });
      break;
    }
    case 'task': {
      // New task (T251, T408): straight to the end of Queued, numbered as any card
      const text = String(a.text ?? '').trim();
      if (!text) return { error: 'an empty task' };
      if (text.length > 2000) return { error: 'This task is too long (2,000 characters at most)' };
      if ((a.images ?? []).length > 4) return { error: 'A to-do holds 4 images at most' };
      const agent = a.agent === undefined || a.agent === '' ? undefined : a.agent === 'claude' ? 'claude' : a.agent === 'agy' ? 'agy' : null;
      if (agent === null) return { error: `unknown agent ${JSON.stringify(a.agent)}` };
      const rawModel = typeof a.model === 'string' ? a.model.trim().toLowerCase() : '';
      const model = rawModel && rawModel !== 'default' ? rawModel : undefined;
      if (model && !/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(model)) return { error: `invalid model ${JSON.stringify(a.model)}` };
      if (agent === 'agy' && model && /^(opus|sonnet|haiku|fable|claude-)/i.test(model)) return { error: `model "${model}" is a Claude model, not a Gemini/agy model` };
      if (agent !== 'agy' && model && /^gemini-/i.test(model)) return { error: `model "${model}" is a Gemini model (pass agent "agy")` };
      const rawEffort = typeof a.effort === 'string' ? a.effort.trim().toLowerCase() : '';
      const effort = rawEffort && rawEffort !== 'default' ? rawEffort : undefined;
      if (effort && !['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) return { error: `unknown effort ${JSON.stringify(a.effort)}` };
      if (agent === 'agy' && effort === 'max') return { error: 'effort "max" isn\'t offered for Gemini (expected low, medium, high, xhigh)' };
      s.ids.last.T++;
      s.next.push({ at: now, text, id: 'T' + s.ids.last.T, ...fromRule(a), ...(a.images?.length ? { images: a.images } : {}), ...(agent ? { agent } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}) });
      break;
    }
    case 'drop': if (!take(s.todo, a.id)) return { error: 'no such to-do' }; break;
    case 'start': if (!take(s.todo, a.id)) return { error: 'no such to-do' }; break; // the PM takes it from here
    case 'queue': { const t = take(s.todo, a.id); if (!t) return { error: 'no such to-do' }; s.next.push(t); break; }
    case 'unqueue': { const t = take(s.next, a.id); if (!t) return { error: 'no such queued line' }; delete t.hold; delete t.agent; delete t.model; delete t.effort; s.todo.push(t); break; }
    case 'nudge': { const t = take(s.next, a.id); if (!t) return { error: 'no such queued line' }; delete t.hold; s.next.unshift(t); break; }
    case 'category': {
      // a Queued card's category, or an In progress one's (kept in `of`, T213)
      const name = String(a.category ?? '').trim().toLowerCase(), c = s.categories ?? { list: [], of: {} };
      if (!c.list.some(x => x.name === name)) return { error: `${a.category} isn't a category` };
      const t = s.next.find(x => x.id === a.id);
      if (t) t.category = name;
      else if ((c.open ?? []).includes(a.id)) c.of[a.id] = name;
      else return { error: `no Queued or In progress card ${a.id}` };
      break;
    }
    case 'edit': {
      const t = s.todo.find(x => x.id === a.id), text = String(a.text ?? '').trim();
      if (!t) return { error: 'no such to-do' };
      if (!text) return { error: 'an empty to-do' };
      if (text.length > 2000) return { error: 'This to-do is too long (2,000 characters at most)' };
      if (a.images !== undefined && a.images.length > 4) return { error: 'A to-do holds 4 images at most' };
      t.text = text;
      if (a.images !== undefined) { if (a.images.length) t.images = a.images; else delete t.images; }
      break;
    }
    case 'dismiss': {
      if (!s.watch?.runs?.some(r => r.id === a.id)) return { error: 'no such alarm' };
      if (s.watch.runs.some(r => r.id === a.id && r.dismiss === false)) return { error: "this alarm can't be dismissed" };
      s.watch.runs = s.watch.runs.filter(r => r.id !== a.id);
      break;
    }
    case 'release-prep': {
      // "Prep next release" (T61, T635): the count says it asked; a second press changes nothing
      const r = s.releases?.warning;
      if (!r) return { error: 'nothing to prep: the release count is under its caution' };
      if (!r.prep) return { error: 'a version is ready: Release… in its details is your go' };
      r.prep.asked ??= now;
      break;
    }
    case 'release-go': {
      // Release on the release dialog (T87): the cut is given its go (the preview has no PM, so it stays Releasing);
      // its "Cut" item leaves Your work
      const c = s.releases?.cut;
      if (!c) return { error: "there's no release to cut" };
      if (c.version !== a.version) return { error: `the next release is ${c.version}, not ${a.version}` };
      if (!Array.isArray(a.lines)) return { error: "this Release didn't say which lines it showed: reload the board, then Release" };
      if ([...a.lines].sort().join('\n') !== c.lines.map(l => l.text).sort().join('\n')) return { error: `${a.version} changed since you opened it: look again, then Release` };
      c.go ??= now;
      for (const v of s.releases.versions ?? []) if (v.version === c.planned) v.go ??= c.go;
      for (const r of s.queue.run ?? []) if (r.id === `R-cut-${c.planned}` || r.id === `R-cut-${c.version}`) s.answers[r.id] = 'Release';
      break;
    }
    case 'release-hold': {
      // Keep adding on the release dialog (T307): the next version back to planned and held open; its "Cut" item leaves
      // Your work (the preview doesn't renumber it)
      const c = s.releases?.cut;
      if (!c) return { error: "there's no release to cut" };
      if (c.planned !== a.version) return { error: `the next release is ${c.planned}, not ${a.version}` };
      if (c.go) return { error: `${a.version} is releasing (you said go): ${releasingWords(c)}` };
      const v = (s.releases.versions ?? []).find(x => x.version === c.planned);
      if (v?.held) break;
      c.status = 'planned';
      if (v) { v.status = 'planned'; v.held = now; }
      const id = `R-cut-${c.planned}`;
      if (s.queue.run) s.queue.run = s.queue.run.filter(r => r.id !== id);
      delete s.answers[id];
      break;
    }
    case 'deploy-go': {
      // Deploy on a released version (T170): marked deploying (the preview has no PM, so it stays Deploying…)
      const d = s.releases?.deploy;
      if (!d) return { error: 'this project has no deploy command ("deploy" in .ringmaster/config.json)' };
      if (!d.next || d.next.version !== a.version) return { error: d.next ? `the newest release is ${d.next.version}: only it deploys from the board` : `there's no tag ${a.version}: only a released (tagged) version deploys` };
      if (typeof a.command !== 'string') return { error: "this Deploy didn't say which command it showed: reload the board, then Deploy" };
      if (a.command !== d.next.command) return { error: `the deploy command changed since you opened it (it's now: ${d.next.command}): look again, then Deploy` };
      const st = d.versions[a.version] ?? {};
      if (st.deploying) return { error: `${a.version} is already deploying: the PM marks it deployed or failed` };
      delete st.deployFailed;
      d.versions[a.version] = { ...st, deploying: now };
      break;
    }
    case 'pm-restart-force': {
      // Restart anyway (T172): only a stuck PM; the server's steps follow (core/pm-restart.mjs), here it starts `ending`
      if (!s.pm?.stuck) return { error: s.pm ? "The PM isn't stuck: Restart PM waits for it to be between turns" : "The PM isn't running: start it with ringmaster pm" };
      delete s.pm.stuck;
      s.pm.restart = { at: now, updated: now, step: 'ending', forced: true };
      break;
    }
    case 'pm-start': {
      // Start the PM (T954): only with none running; the server's steps follow, here it starts opening
      if (s.pm) return { error: s.pm.restart?.start && s.pm.state === 'down' ? 'The PM is already starting' : 'The PM is already running' };
      s.pm = { state: 'down', since: Date.parse(now), tokens: null, cost: null, restart: { at: now, updated: now, step: 'opening', forced: true, start: true } };
      break;
    }
    case 'pool': {
      if (!Number.isInteger(a.size) || a.size < 1 || a.size > 10) return { error: 'the worker count is a whole number from 1 to 10' };
      s.pool = a.size;
      break;
    }
    case 'worker-harness': {
      const h = a.harness === undefined || a.harness === '' || a.harness === 'pm' ? 'pm' : a.harness === 'claude' || a.harness === 'agy' ? a.harness : null;
      if (!h) return { error: `unknown worker harness ${JSON.stringify(a.harness)}` };
      s.workerHarness = h;
      break;
    }
    case 'question': {
      // a question for the PM (T49): numbered on the Q counter; the preview has no PM, so it stays Waiting.
      // With `about` (T99, Assess): on a To do idea, its text built as the server builds it, the idea's images with it
      if (a.about !== undefined) {
        const idea = s.todo.find(x => x.id === a.about);
        if (!idea) return { error: `no idea ${a.about} in To do` };
        if ((s.questions ?? []).some(q => q.about === idea.id && !q.answer)) return { error: `${idea.id} is already being assessed` };
        const said = idea.text.trim();
        // its images only: a screen recording stays with the idea, as the server's assess leaves it (T229)
        const stills = (idea.images ?? []).filter(i => !/\.(mp4|mov|webm)$/i.test(i) && !/^blob:.*#recording$/.test(i));
        s.ids.last.Q++;
        s.questions = [...(s.questions ?? []), { id: 'Q' + s.ids.last.Q, at: now, about: idea.id, ...(stills.length ? { images: stills } : {}),
          text: `Assess ${idea.id}: ${said}${/[.!?]$/.test(said) ? '' : '.'} Delegate the research to a read-only sub-agent; answer with a first read on feasibility: how hard, what it touches, risks, the open forks.` }];
        break;
      }
      // Respond, Make an idea and Make a task (T105, T251): on an answered thread, shown under its first question; the
      // preview has no PM, so they wait (pmAnswer above stands in for its reply). One idea and one task per question:
      // a Make may follow the other kind's (which archived it); a response, neither
      // Make a study (T406) as Make a task
      // Summarize to doc (T508), as questions.mjs addSummary: a concept draft being written, on an open brainstorm whose
      // thread isn't waiting; the preview has no asker, so it stays being written
      if (a.makeConcept !== undefined) {
        const root = (s.questions ?? []).find(q => q.id === a.makeConcept && q.brainstorm);
        if (!root) return { error: `no brainstorm ${a.makeConcept} on this board` };
        if (root.closed || root.archived) return { error: `${root.id} is ${root.closed ? 'closed' : 'archived'}` };
        if (!lastOf(root).answer) return { error: `${root.id}'s thread is waiting on its answer (${lastOf(root).id})` };
        if ((root.concepts ?? []).some(c => c.writing)) return { error: `${root.id}'s concept is being written` };
        s.ids.last.Q++;
        root.concepts = [...(root.concepts ?? []), { id: 'Q' + s.ids.last.Q, at: now, writing: true }];
        break;
      }
      if (a.makeIdea !== undefined || a.makeTask !== undefined || a.makeStudy !== undefined || a.followUp !== undefined) {
        const id = a.makeIdea ?? a.makeTask ?? a.makeStudy ?? a.followUp;
        const make = a.makeIdea !== undefined ? 'idea' : a.makeTask !== undefined ? 'task' : a.makeStudy !== undefined ? 'study' : '';
        const root = (s.questions ?? []).find(q => q.id === id || (q.thread ?? []).some(x => x.id === id));
        if (!root) return { error: `no question ${id}` };
        // a brainstorm (T339) makes any number of cards, from any answer in it, and stays open for Respond
        const made = root.brainstorm ? '' : make ? (root[make] ? make : '') : ['idea', 'task', 'study'].find(k => root[k]) ?? '';
        // an idea takes a response whatever its question was made into, archived or not (T858), a dropped one aside: threadRefusal's `back`
        const shut = !!made || !!root.closed || (!!root.archived && (!!root.brainstorm || !(make && (root.idea || root.task || root.study))));
        const talks = (s.ideas ?? []).find(i => i.id === root.id), reopens = shut && !make && !!talks;
        if (!make && talks?.dropped && talks.state === 'done') return { error: `${root.id} is dropped: it takes no messages` };
        if (made && !reopens) return { error: `${root.id} is already ${made} ${root[made]}` };
        if (shut && !reopens) return { error: root.closed && !root.brainstorm ? `${root.id} is closed: its conclusion is in decided.md` : `${root.id} is archived: unarchive it first` };
        if (!lastOf(root).answer) return { error: `${root.id} is waiting on its answer` };
        const flag = { idea: 'writing', task: 'writingTask', study: 'writingStudy' };
        const busy = make ? (root[flag[make]] ? make : '') : ['idea', 'task', 'study'].find(k => root[flag[k]]) ?? '';
        if (busy) return { error: `${root.id}'s ${busy} is being written` };
        if (make) {
          if (typeof a.option === 'string' && settles(actionOf(a.option).kind)) return { error: "That option makes no card" };
          s.ids.last.Q++;
          root[flag[make]] = now;
          if (root.brainstorm && id !== root.id && (root.thread ?? []).some(x => x.id === id && x.answer)) root.from = id;
          // an answer's option picked to make it (T646): its row shows it being written
          if (typeof a.option === 'string' && a.option) root.picks = [...(root.picks ?? []), { on: root.from === id ? id : lastOf(root).id, option: a.option, make, at: now, writing: true }];
          goesOn(s, talks, now); // (T1027: one Active over a Park too)
          break;
        }
        const text = String(a.text ?? '').trim();
        // a response's attachments (T669: a long paste kept as a file), as the server's: with one, the words may be none
        const images = Array.isArray(a.images) ? [...new Set(a.images)] : [];
        if (!text && !images.length) return { error: 'an empty question' };
        if (text.length > 2000) return { error: 'This question is too long (2,000 characters at most)' };
        if (images.length > 4) return { error: 'A response holds 4 images at most' };
        // an Ask thread's third turn makes it a brainstorm (T406 step 3), as questions.mjs addFollowUp
        if (!root.brainstorm && (reopens || 1 + (root.thread ?? []).length + 1 >= BRAINSTORM_TURN)) { root.brainstorm = true; root.chatModel ??= 'sonnet'; }
        if (reopens) { delete root.archived; delete root.closed; }
        // a brainstorm's pick (T406 step 2), as questions.mjs addFollowUp: a response picking an option is its conclusion
        // (never a Park, Drop or Decided one, T858: only its press does that)
        const picked = root.brainstorm ? pickedIn(parseOptions(lastOf(root).answer.text).options, text) : null;
        s.ids.last.Q++;
        // a chat that only asked where something is (T1031) says something more: its row is back until the answer
        if (root.brainstorm) s.ideas = s.ideas?.map(i => { if (i.id !== root.id || i.aside !== 'question') return i; const { aside: _a, ...rest } = i; return rest; });
        root.thread = [...(root.thread ?? []), { id: 'Q' + s.ids.last.Q, at: now, text, ...(images.length ? { images } : {}), followUp: root.id, ...(root.chatModel ? { model: root.chatModel } : {}) }];
        if (picked && !settles(actionOf(picked.option).kind)) root.conclusion = { text: picked.line, at: now, from: 'Q' + s.ids.last.Q };
        delete root.done; delete root.unarchived; const seen = [root.read, root.opened].filter(Boolean).sort().at(-1); if (seen) root.seen = seen; delete root.read; delete root.opened;
        if (talks && sleeps(talks)) wake(s, talks, now);
        break;
      }
      const text = String(a.text ?? '').trim();
      if (!text) return { error: 'an empty question' };
      if (text.length > 2000) return { error: 'This question is too long (2,000 characters at most)' };
      // its images (T80): the uploads the page made, as an idea's
      const images = Array.isArray(a.images) ? [...new Set(a.images)] : [];
      if (images.length > 4) return { error: 'A question holds 4 images at most' };
      s.ids.last.Q++;
      s.questions = [...(s.questions ?? []), { id: 'Q' + s.ids.last.Q, at: now, text, ...fromRule(a), ...(images.length ? { images } : {}), ...(a.brainstorm === true ? { brainstorm: true } : {}) }];
      // a Brainstorm is an idea from its first message (T590), as the server's ideasOf (core/board/ideas.mjs) lists it:
      // Active, Talking; the New idea chat waits for it to show (IdeaChat madeBy), then opens it
      if (a.brainstorm === true) s.ideas = [...(s.ideas ?? []), { id: 'Q' + s.ids.last.Q, title: text.split('\n')[0].trim(), state: 'active', from: 'brainstorm', at: now, badge: 'Talking', cards: [], messages: 1, track: {}, events: [] }];
      break;
    }
    case 'question-read': {
      // an answer opened (T406 step 3), or an idea's chat (T633), as questions.mjs questionRead: still in For you (T1048)
      if (s.cardChats?.[a.id]) { Object.assign(s, readCard(s, a.id)); break; } // a card's chat (T1031)
      // a follow-up's id reads its thread (its first question), as on the server
      const q = (s.questions ?? []).find(x => x.id === a.id || (x.thread ?? []).some(f => f.id === a.id));
      if (!q) return { error: 'no such question' };
      if (!lastOf(q).answer && !workNews(q)) return { error: `${q.id}'s thread is waiting on its answer` };
      if (!(q.opened || q.read) || chatUnread(q)) q.opened = now;
      break;
    }
    case 'question-done': {
      const q = (s.questions ?? []).find(x => x.id === a.id);
      if (!q) return { error: 'no such question' };
      if (!q.answer) return { error: 'no answer yet' };
      q.done ??= now;
      break;
    }
    // a study's outcome (T406), as core/board/actions.mjs studyOutcome: on an open study only; Needs work counts a round,
    // Go ahead moves it to the decided
    case 'study-needs-work': case 'study-go': {
      const st = (s.studies ?? []).find(x => x.name === a.name);
      if (!st) return { error: (s.studiesDecided ?? []).some(x => x.name === a.name) ? `${a.name} is decided already` : `no study ${a.name} on this board` };
      const words = String(a.text ?? '').trim();
      const on = (s.ideas ?? []).find(i => i.id === (s.studyIdeas?.[st.name] ?? `study:${st.name}`));
      if (a.kind === 'study-needs-work') {
        if (!words) return { error: 'Say what needs work' };
        st.round = (st.round ?? 1) + 1;
        goesOn(s, on, now);
        break;
      }
      s.studies = s.studies.filter(x => x !== st);
      if (on?.id !== `study:${st.name}`) goesOn(s, on, now);
      s.studiesDecided = [{ ...st, decided: { how: 'go', at: now, ...(words ? { words } : {}) } }, ...(s.studiesDecided ?? [])];
      break;
    }
    // a brainstorm's conclusion (T406 step 2), as questions.mjs brainstormPick / brainstormClose (the decided.md line is
    // the server's): on an open brainstorm only
    case 'brainstorm-pick': case 'brainstorm-close': {
      const q = (s.questions ?? []).find(x => x.id === a.id && x.brainstorm);
      if (!q) return { error: `no brainstorm ${a.id} on this board` };
      if (q.closed) return { error: `${q.id} is closed already` };
      if (q.archived) return { error: `${q.id} is archived: unarchive it first` };
      if (a.kind === 'brainstorm-pick') {
        const r = (q.thread ?? []).find(x => x.id === a.from);
        if (!r) return { error: `${a.from} isn't a response in ${q.id}` };
        q.conclusion = { text: r.text.replace(/\s+/g, ' ').trim(), at: now, from: r.id };
        break;
      }
      const line = String(a.text ?? '').replace(/\s+/g, ' ').trim();
      if (!line) return { error: 'Say the conclusion, in a line' };
      if (line.length > 2000) return { error: `A conclusion is at most 2,000 characters (this one is ${line.length.toLocaleString('en-CA')})` };
      if (q.writing || q.writingTask || q.writingStudy) return { error: `${q.id}'s card is being written: close it once it's made` };
      q.conclusion = { text: line, at: now };
      q.closed = now;
      q.archived ??= now;
      s.ideas = s.ideas?.map(x => (x.id === q.id ? ended(s, x, now) : x));
      break;
    }
    // Start a job → Fable review and Raise (T507), as questions.mjs startReview / raiseJobLimit on the board's shape
    // (`reviews`, the running one marked; `jobs`); the preview has no asker, so a review stays running
    case 'brainstorm-review': case 'brainstorm-raise': {
      const q = (s.questions ?? []).find(x => x.id === a.id && x.brainstorm);
      if (!q) return { error: `no brainstorm ${a.id} on this board` };
      if (q.closed) return { error: `${q.id} is closed already` };
      if (q.archived) return { error: `${q.id} is archived: unarchive it first` };
      const j = q.jobs ?? { spent: 0, limit: 10, left: 10 }, usd = n => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
      if (a.kind === 'brainstorm-raise') {
        if (j.left >= 1) return { error: `${q.id} has ${usd(j.left)} of its ${usd(j.limit)} left` };
        // what's left after an overspend is from the new limit, as the server counts it (10.60 spent of 10: $9.40, not $10)
        q.jobs = { ...j, limit: j.limit + 10, left: Math.max(0, Math.round((j.limit + 10 - j.spent) * 100) / 100) };
        break;
      }
      if ((q.reviews ?? []).some(r => r.running)) return { error: `A Fable review is running on ${q.id} already` };
      if (j.left < 1) return { error: `${usd(j.spent)} of ${usd(j.limit)} spent on ${q.id}'s jobs: raise its limit to start another` };
      q.reviews = [...(q.reviews ?? []), { id: `${q.id}-R${(q.reviews ?? []).length + 1}`, at: now, cap: Math.min(4, j.left), running: true }];
      q.jobs = j;
      break;
    }
    // Park, Drop and Pick up on an idea (T535), as actions.mjs idea-park / idea-pickup say them: the idea's state, reason
    // and badge at once; its cards, track and events are the server's (core/board/ideas.mjs) on the next state
    // and an answer's Park:, Drop: or Decided: option pressed (T858, idea-option): the same with its words, once
    case 'idea-option': case 'idea-park': {
      const i = (s.ideas ?? []).find(x => x.id === a.id);
      let opt = null;
      if (a.kind === 'idea-option') {
        const q = (s.questions ?? []).find(x => x.id === a.id), t = q && [q, ...(q.thread ?? [])].find(x => x.id === a.on);
        if (!q || !i) return { error: `no idea ${a.id} on this board` };
        if (!t?.answer) return { error: `${a.on} isn't an answer in ${a.id}` };
        const k = parseOptions(t.answer.text).options.indexOf(a.option), { kind, words } = actionOf(a.option);
        if (k < 0) return { error: `That option isn't one of ${a.on}'s` };
        if (!settles(kind)) return { error: `Option ${letterOf(k)} of ${a.on} doesn't park, drop or decide the idea` };
        if ((q.picks ?? []).some(x => x.on === a.on && x.option === a.option)) return { error: `Option ${letterOf(k)} of ${a.on} is used already` };
        if (lastOf(q).id !== a.on) return { error: `${a.id} has gone on since ${a.on}: use its last answer` };
        opt = { q, kind, pick: { on: a.on, option: a.option, make: kind, at: now } };
        const line = words.replace(/\s+/g, ' ').trim();
        if (kind === 'decided') {
          if (i.dropped && i.state !== 'active') return { error: `${i.id} is dropped already` };
          Object.assign(q, { conclusion: { text: line, at: now, from: a.on }, picks: [...(q.picks ?? []), opt.pick] });
          s.ideas = s.ideas.map(x => (x === i ? ended(s, i, now) : x));
          break;
        }
        if (kind === 'drop') return { error: DROP_ASKS };
        a = { kind: 'idea-park', id: a.id, how: 'later', reason: line };
      }
      const reason = String(a.reason ?? '').replace(/\s+/g, ' ').trim();
      if (a.how === 'no') return { error: DROP_ASKS };
      if (a.how !== 'later') return { error: 'Park it for later' };
      if (!opt && reason.length > 200) return { error: `A reason is one line of at most 200 characters (this one is ${reason.length})` };
      // a To do note a Brainstorm, question or study made (T661: its own row, `of` that idea) is its card, not an idea
      if (!i || i.of) return { error: `no idea ${a.id} on this board` };
      // the server's rule (T549, parkRefusal): a parked idea can be dropped, a Done one takes neither
      // a Brainstorm, or a question the designer asked (T639: one archived by a Make is Active by its cards)
      const root = i.from === 'brainstorm' || i.from === 'question' ? (s.questions ?? []).find(q => q.id === i.id) : null;
      const study = i.from === 'study' ? [['decided', s.studiesDecided], ['archived', s.studiesArchived]].find(([, l]) => (l ?? []).some(x => `study:${x.name}` === i.id)) : null;
      const done = root ? doneWord(root) : study ? study[0] : '';
      const refused = parkRefusal({ id: i.id, state: i.state, dropped: !!i.dropped, done, aside: !!i.aside }, a.how);
      if (refused) return { error: refused };
      if (opt) opt.q.picks = [...(opt.q.picks ?? []), opt.pick];
      acted(s, i.id, now);
      const { badge: _b, you: _y, needs: _n, unread: _u, dropped: _d, build: _w, reason: _r, aside: _a, held: _h, ...rest } = i;
      const queued = (s.next ?? []).filter(t => t.id && i.cards.includes(t.id));
      s.next = (s.next ?? []).filter(t => !queued.includes(t));
      const shelved = [...(i.shelved ?? []), ...queued.map(t => ({ id: t.id, text: t.text }))];
      s.ideas = s.ideas.map(x => (x !== i ? x : { ...rest, state: 'parked', held: true, ...(reason ? { reason } : {}), at: now, ...(shelved.length ? { shelved } : {}),
        events: [...i.events, { at: now, text: `Parked${reason ? `: ${reason}` : ''}` }] }));
      break;
    }
    // Drop (T1028), as the board shows it once the server has deleted: only the preview, with no server, applies it here
    case 'idea-drop': {
      const i = (s.ideas ?? []).find(x => x.id === a.id);
      if (a.keep) { if (s.drops) delete s.drops[a.id]; break; }
      if (!i || i.of) return { error: `no idea ${a.id} on this board` };
      if (!a.confirm) return { error: DROP_ASKS };
      const one = i.studies?.find(x => x.name === a.study), whole = !one || i.id === `study:${one.name}` || (i.studies.length === 1 && i.cards.every(c => c === one.card || one.cards?.includes(c)));
      const gone = whole ? i.studies ?? [] : [one], cards = whole ? i.cards : gone.flatMap(x => [x.card, ...(x.notes ?? [])].filter(Boolean)), off = (list) => (list ?? []).filter(x => !gone.some(g => g.name === x.name));
      const looks = gone.flatMap(g => [g.look, ...[i.prototype, ...(i.prototypes ?? [])].map(x => x?.study === g.name && x.look)]).filter(Boolean);
      Object.assign(s, { studies: off(s.studies), studiesDecided: off(s.studiesDecided), studiesArchived: off(s.studiesArchived), todo: s.todo.filter(t => !cards.includes(t.id)), next: (s.next ?? []).filter(t => !cards.includes(t.id)) });
      s.queue.look = s.queue.look.filter(l => !looks.includes(l.id));
      s.dropped = [...(s.dropped ?? []), ...(whole ? [i.id] : []), ...gone.map(g => `study:${g.name}`)];
      if (!whole) s.droppedAlone = [...(s.droppedAlone ?? []), ...gone.map(g => `study:${g.name}`)];
      if (whole) {
        s.questions = (s.questions ?? []).filter(q => q.id !== i.id);
        s.ideas = s.ideas.filter(x => x !== i && x.of !== i.id);
        break;
      }
      const { prototype, prototypes = [], badge, you, needs, ...rest } = i, left = [...prototypes, ...(prototype ? [prototype] : [])].filter(x => x.study !== one.name), lead = left.findLast(x => x.look) ?? left.at(-1), others = left.filter(x => x !== lead);
      s.ideas = s.ideas.map(x => (x !== i ? x : { ...rest, ...(looks.includes(needs?.id) ? { badge: talking(i) } : { badge, ...(you ? { you } : {}), ...(needs ? { needs } : {}) }), at: now, cards: i.cards.filter(c => !cards.includes(c)),
        studies: i.studies.filter(x => x !== one), ...(lead ? { prototype: lead } : {}), ...(others.length ? { prototypes: others } : {}) }));
      break;
    }
    // the designer's title for a chat (T1031); emptied, the agent's last name for it is back
    case 'idea-rename': {
      const i = (s.ideas ?? []).find(x => x.id === a.id && x.from !== 'todo'), q = (s.questions ?? []).find(x => x.id === a.id);
      if (!i) return { error: `no chat ${a.id} on this board` };
      const r = giveTitle({}, a.title, now);
      if (r.error) return { error: r.error };
      const name = r.mark.title?.text ?? (q ? turnsOf(q) : []).findLast(t => t.answer?.name && t.answer.stand)?.answer.name;
      if (name) i.name = name; else delete i.name;
      if (r.mark.title) i.renamed = true; else delete i.renamed;
      break;
    }
    // two ideas as one (T1031), as core/board/idea-join.mjs joins them, and back; a decide's join is the board's to show.
    // `held` is what the undo puts back here: the board's own state has none, and brings the two back itself
    case 'idea-join': {
      const ideas = s.ideas ?? [], at = (id) => ideas.find(x => x.id === id), rank = (i) => (i.from === 'todo' ? 2 : i.from === 'study' ? 1 : 0);
      let from = at(a.id), into = at(a.into);
      if (!into || a.id === a.into) return { error: into ? 'That is one and the same idea' : `no idea ${a.into} on this board` };
      if (!from) break;
      if (rank(from) < rank(into)) [from, into] = [into, from];
      if (from.dropped || into.dropped) return { error: `${(from.dropped ? from : into).id} is dropped: nothing can be joined to it` };
      const qs = s.questions ?? [], q = qs.find(x => x.id === from.id), on = qs.find(x => x.id === into.id), time = (l) => [...l].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
      const both = (k) => { const l = [...new Set([...(into[k] ?? []), ...(from[k] ?? [])])]; return l.length || into[k] ? { [k]: l } : {}; }, name = from.name ?? from.title.split('\n')[0];
      const { undo: _u, ...before } = into.joins?.at(-1) ?? {}, joins = [...(into.joins ?? []).slice(0, -1), ...(before.id ? [before] : []), ...(from.joins ?? []).map(({ undo: _, ...j }) => j)];
      const active = [into, from].find(i => i.state === 'active'), parked = [into, from].find(i => i.state === 'parked'), stands = into.state === 'active' ? into : active ?? parked ?? into;
      const { state, badge, you, needs, reason, aside } = stands, { state: _s, badge: _b, you: _y, needs: _n, reason: _r, aside: _a, ...rest } = into;
      const one = {
        ...rest, ...Object.fromEntries(Object.entries({ state, badge, you, needs, reason, aside }).filter(([, v]) => v !== undefined)), at: now, ...both('cards'), ...both('tasks'), ...both('studies'), ...both('kept'),
        messages: (into.messages ?? 0) + (from.messages ?? 0), ...(into.unread || from.unread ? { unread: true } : {}),
        joins: [...joins, { id: from.id, kind: ['chat', 'study', 'note'][rank(from)], at: now, by: 'designer', name, undo: true, held: { ideas: [from, into], questions: [q, on].filter(Boolean), joined: s.joined } }],
        events: [...time([...into.events, ...from.events]), { at: now, join: from.id, text: `You joined “${name}” (${from.id.replace(/^study:/, '')}) to this` }],
      };
      s.ideas = ideas.filter(x => x !== from).map(x => (x === into ? one : x));
      if (q && on) {
        const { thread = [], sides = [], work = [], reviews = [], concepts = [], ...first } = q, more = (k, l) => (l.length ? { [k]: time([...(on[k] ?? []), ...l]) } : {});
        s.questions = qs.filter(x => x !== q).map(x => (x !== on ? x : { ...on, thread: time([...(on.thread ?? []), { ...first, followUp: on.id }, ...thread]), ...more('sides', sides), ...more('work', work), ...more('reviews', reviews), ...more('concepts', concepts) }));
      }
      s.joined = { ...Object.fromEntries(Object.entries(s.joined ?? {}).map(([k, v]) => [k, v === from.id ? into.id : v])), [from.id]: into.id };
      break;
    }
    case 'idea-unjoin': {
      const i = (s.ideas ?? []).find(x => x.id === a.id), last = i?.joins?.at(-1);
      if (!last?.undo) return { error: `nothing was joined to ${a.id}, or something new was said since` };
      delete last.undo;
      if (!last.held) break;
      const { ideas: [from, into], questions, joined } = last.held;
      s.ideas = s.ideas.flatMap(x => (x === i ? [into, from] : [x]));
      s.questions = (s.questions ?? []).flatMap(x => (x.id === into.id && questions.length > 1 ? [questions[1], questions[0]] : [x]));
      s.joined = joined ?? {};
      break;
    }
    // the model picked in an idea's chat (T900), as actions.mjs idea-model
    case 'idea-model': {
      const q = (s.questions ?? []).find(x => x.id === a.id);
      if (!['opus', 'sonnet', 'fable'].includes(a.model)) return { error: "an idea's model is opus, sonnet or fable" };
      if (!q || !(s.ideas ?? []).some(x => x.id === a.id)) return { error: `no idea ${a.id} on this board` };
      q.chatModel = a.model;
      break;
    }
    case 'idea-keep': case 'idea-unkeep': {
      const i = (s.ideas ?? []).find(x => x.id === a.id), q = (s.questions ?? []).find(x => x.id === a.id);
      if (!i || !q) return { error: `no idea ${a.id} on this board` };
      const r = a.kind === 'idea-keep' ? keepLine({ kept: i.kept }, [q, ...(q.thread ?? [])], a, now) : unkeepLine({ kept: i.kept }, a.line);
      if (r.error) return { error: r.error };
      if (r.mark.kept) i.kept = r.mark.kept; else delete i.kept;
      break;
    }
    // side threads (T869, T872), on the idea's first question; the answers are the asker's
    case 'idea-side': case 'idea-side-say': case 'idea-side-back': case 'idea-side-remove': {
      const i = (s.ideas ?? []).find(x => x.id === a.id), q = (s.questions ?? []).find(x => x.id === a.id);
      if (!i || !q) return { error: `no idea ${a.id} on this board` };
      const side = (q.sides ?? []).find(x => x.id === a.side && !x.removed), text = String(a.text ?? '').trim();
      if (a.kind !== 'idea-side' && !side) return { error: `no side thread ${a.side} on ${i.id}` };
      let mark = { sides: q.sides };
      if (a.kind === 'idea-side-remove') {
        if (side.bringing) return { error: `${side.id} is being brought back` };
        mark = dropSide(mark, side.id, side.back, now);
      } else {
        if (i.dropped && i.state === 'done') return { error: `${i.id} is dropped: it takes no messages` };
        if (text.length > 2000) return { error: `This message is ${text.length.toLocaleString('en-CA')} characters; the most is 2,000` };
        if (side && (side.bringing || side.turns.some(t => !t.answer))) return { error: `${side.id} is waiting on its answer` };
        if (a.kind === 'idea-side-back') side.bringing = now;
        else {
          if (!text && side) return { error: 'an empty message' };
          s.ids.last.Q++;
          const id = 'Q' + s.ids.last.Q;
          if (!side) {
            const r = openSide(mark, [q, ...(q.thread ?? [])], a, id, now);
            if (r.error) return { error: r.error };
            mark = r.mark;
          }
          if (text) mark = saySide(mark, side?.id ?? id, { id, at: now, text });
          if (text && sleeps(i)) wake(s, i, now);
        }
      }
      if (mark.sides?.length) q.sides = mark.sides; else delete q.sides;
      break;
    }
    // the verdict on an idea's prototype (T867, T872), as the server's ideaVerdict; what Change goes back to is kept beside
    // the state (`verdictWas`), for a board with no server: with one, Change shows when the server has it
    case 'idea-verdict': {
      const i = (s.ideas ?? []).find(x => x.id === a.id), how = Object.hasOwn(VERDICTS, a.verdict) ? a.verdict : '', aside = how === 'park';
      if (!how) return { error: 'Approve, Refine, Proceed or Park' };
      if (how === 'drop') return { error: DROP_ASKS };
      if (!i) return { error: `no idea ${a.id} on this board` };
      const look = s.queue.look.find(l => l.id === a.look);
      // two studies of one idea can each have an open look (T1028): the one the press names
      const protos = [...(i.prototypes ?? []), ...(i.prototype ? [i.prototype] : [])];
      // or a study with no look up, by its name (T1030): an approved one too for Refine, which opens it again
      const named = x => x.name === a.study && (s.studyIdeas?.[x.name] ?? `study:${x.name}`) === i.id;
      const shut = !a.look && how === 'refine' && (s.studiesDecided ?? []).find(x => named(x) && x.decided?.how === 'go');
      const open = !a.look && ['approve', 'refine'].includes(how) && ((s.studies ?? []).find(named) || shut);
      const bare = open && !protos.some(x => x.study === open.name && x.look) ? { study: open.name, title: open.title, url: open.url } : null;
      const proto = bare ?? protos.find(x => x.look && x.look === a.look);
      if (!proto || (!bare && !look)) return { error: `${a.look || 'That look'} isn't ${i.id}'s open prototype: look again` };
      const words = aside ? String(a.text ?? '').replace(/\s+/g, ' ').trim() : String(a.text ?? '').trim();
      if (how === 'refine' && !words) return { error: 'Say what to change' };
      if (aside && words.length > 200) return { error: `A reason is one line of at most 200 characters (this one is ${words.length})` };
      const { study, title, url } = proto;
      s.verdictWas = { ...s.verdictWas, [i.id]: structuredClone({ ideas: i, queue: s.queue, next: s.next, studies: s.studies, studiesDecided: s.studiesDecided }) };
      s.queue.look = s.queue.look.filter(l => l !== look);
      if (look?.for) s.queue.decide = s.queue.decide.filter(d => d.id !== look.for);
      if (shut && open === shut) {
        const { decided: _dd, ...again } = shut;
        s.studiesDecided = s.studiesDecided.filter(x => x !== shut);
        s.studies = [again, ...(s.studies ?? [])];
      }
      const st = (s.studies ?? []).find(x => x.name === study);
      if (st && how === 'refine') st.round = (st.round ?? 1) + 1;
      // a page a discovery worker made (T1042): it makes the next round, being made at once
      const chat = how === 'refine' ? (s.questions ?? []).find(q => q.work?.some(r => r.name === study)) : null, made = chat?.work.findLast(r => r.name === study);
      if (made && ['waiting', 'running'].includes(made.state)) return { error: 'Its next round is being made already: stop it first, or wait for it' };
      if (made) chat.work = [...chat.work, { id: 'W' + (1 + Math.max(...s.questions.flatMap(q => (q.work ?? []).map(r => Number(r.id.slice(1)) || 0)))), ask: `R-${study}-${now}`, kind: made.kind, title: made.title, name: study, round: made.round + 1, state: 'waiting', at: now, ...(made.url ? { url: made.url } : {}) }];
      if (st && ['approve', 'proceed'].includes(how)) {
        s.studies = s.studies.filter(x => x !== st);
        s.studiesDecided = [{ ...st, decided: { how: 'go', at: now, ...(words ? { words } : {}) } }, ...(s.studiesDecided ?? [])];
      }
      const queued = aside ? (s.next ?? []).filter(t => t.id && i.cards.includes(t.id)) : [];
      if (queued.length) s.next = s.next.filter(t => !queued.includes(t));
      // Refine and Proceed go on with an idea put aside: what its Park took out of Queued is back there (T1027). Approve starts
      // nothing (T1030): the idea stays where it was put
      const rests = how === 'approve' && !!(i.held || i.dropped), back = !aside && !rests && (i.held || i.dropped) ? i.shelved ?? [] : [];
      s.next = [...(s.next ?? []), ...back.map(c => ({ ...c, at: now }))];
      const shelved = back.length ? [] : [...(i.shelved ?? []), ...queued.map(t => ({ id: t.id, text: t.text }))];
      const given = { study, title, url, verdict: { how, at: now, ...(words ? { words } : {}) } };
      const all = bare ? [...protos.filter(x => x.study !== bare.study), given] : protos.map(x => (x === proto ? given : x)), lead = all.findLast(x => x.look) ?? given, others = all.filter(x => x !== lead);
      const { badge: _b, you: _y, dropped: over, held, shelved: _sh, reason: was, prototypes: _p, build: _w, ...rest } = i;
      const reason = aside ? words : rests || i.from === 'study' ? was : '', { needs: _n, aside: _a, still, ...left } = rest;
      // a Proceed keeps it Active while it's built (T909): its queued cards so far, with those of a build nobody has Reviewed,
      // which any other verdict leaves as it is but for the cards it took out of Queued
      const its = [...new Set([...(i.build?.cards ?? []), ...(how === 'proceed' ? i.cards.filter(c => (s.next ?? []).some(t => t.id === c)) : [])])].filter(c => !queued.some(t => t.id === c));
      const count = { landed: i.build?.landed ?? 0, total: its.length, cards: its };
      const build = how === 'proceed' || its.length ? count : null;
      s.ideas = s.ideas.map(x => (x !== i ? x : { ...left, state: how === 'park' || (rests && held) ? 'parked' : rests ? 'done' : 'active',
        ...(how === 'park' ? { held: true } : rests ? { ...(held ? { held } : {}), ...(over ? { dropped: over } : {}), ...(still ? { still } : {}), ...(build ? { build } : {}) } : { ...(build ? { build } : {}), badge: how === 'refine' ? `Round ${made ? made.round + 1 : st?.round ?? 2} being made` : build ? buildWords(build) : 'Talking' }),
        ...(reason && !(build && how !== 'park' && !rests) ? { reason } : {}), at: now, ...(shelved.length ? { shelved } : {}), prototype: lead, ...(others.length ? { prototypes: others } : {}) }));
      if (aside) acted(s, i.id, now);
      break;
    }
    // Stop on what a discovery worker is making (T1042)
    case 'discovery-stop': {
      const w = (s.questions ?? []).flatMap(q => q.work ?? []).find(x => x.id === a.id);
      if (!w) return { error: `nothing called ${a.id} is being made` };
      if (w.state === 'waiting' || w.state === 'running') { Object.assign(w, { state: 'stopped', endedAt: now, why: 'You stopped it.' }); delete w.full; }
      break;
    }
    // Queue and Discard on a build guide (T1030), as the server's guideQueue and guideDiscard
    case 'guide-queue': case 'guide-discard': {
      const q = (s.questions ?? []).find(x => x.id === a.id), t = q && [q, ...(q.thread ?? [])].find(x => x.id === a.on), g = t?.answer?.guide, i = (s.ideas ?? []).find(x => x.id === a.id);
      if (!g || !i) return { error: `no build guide at ${a.on || 'that message'} in ${a.id || 'that idea'}` };
      if (g.discarded) return { error: 'This build guide was discarded' };
      if (!a.digest || g.digest !== a.digest) return { error: 'This build guide has changed since your page showed it: read it again' };
      if (a.kind === 'guide-discard') {
        if (g.queued) return { error: "This build guide is queued, so it can't be discarded" };
        t.answer = withoutGuide(t.answer, now);
        break;
      }
      if (g.queued) break;
      if (i.dropped && i.state === 'done') return { error: `${i.id} is dropped: nothing is queued from it` };
      if (newestGuide(q)?.on !== a.on) return { error: 'There is a newer build guide in this chat: queue that one' };
      if (sleeps(i)) wake(s, i, now);
      g.queued = now;
      const none = { landed: 0, total: 0, cards: [] };
      s.ideas = s.ideas.map(x => (x.id !== i.id ? x : { ...x, at: now, guideBuild: x.guideBuild ?? none, ...(x.build ? {} : { build: none, ...(x.you ? {} : { badge: buildWords(none) }) }), events: [...x.events, { at: now, text: x.guideBuild ? 'Changed build guide queued' : 'Build guide queued' }] }));
      break;
    }
    // Done (T1027), as the server's ideaDone; Reviewed is what an app or tab from before it sends
    case 'idea-done': case 'idea-reviewed': {
      const i = (s.ideas ?? []).find(x => x.id === a.id);
      if (!i || i.of) return { error: `no idea ${a.id} on this board` };
      if (i.dropped && i.state === 'done') return { error: `${i.id} is dropped already` };
      s.ideas = s.ideas.map(x => (x === i ? ended(s, i, now) : x));
      break;
    }
    case 'idea-change': {
      const i = (s.ideas ?? []).find(x => x.id === a.id), v = i?.prototype?.verdict, was = s.verdictWas?.[a.id];
      if (!i) return { error: `no idea ${a.id} on this board` };
      if (!v) return { error: `${i.id} has no verdict to change` };
      if (a.reviewed || v.reviewed) return { error: `${i.id} is done: pick it up to go on with it` };
      if (v.locked) return { error: v.locked };
      if (!was) break;
      s.ideas = s.ideas.map(x => (x === i ? was.ideas : x));
      Object.assign(s, { queue: was.queue, next: was.next, studies: was.studies, studiesDecided: was.studiesDecided });
      delete s.verdictWas[a.id];
      break;
    }
    case 'idea-pickup': {
      const i = (s.ideas ?? []).find(x => x.id === a.id);
      // a To do note a Brainstorm, question or study made (T661: its own row, `of` that idea) is its card, not an idea
      if (!i || i.of) return { error: `no idea ${a.id} on this board` };
      const want = Array.isArray(a.cards) ? a.cards : [];
      const missing = want.filter(c => !(i.shelved ?? []).some(x => x.id === c));
      if (missing.length) return { error: `${missing.join(', ')} ${missing.length === 1 ? "isn't a card" : "aren't cards"} ${i.id} offers back` };
      // a To do note becomes a new Brainstorm (T858: with its chat's first message), the note off To do, as the server's
      if (i.from === 'todo') {
        if (want.length) return { error: `${i.id} has no cards to queue` };
        const note = (s.todo ?? []).find(t => t.id === i.id), said = String(a.text ?? '').trim();
        if (i.dropped && (said || a.images?.length)) return { error: `${i.id} is dropped: it takes no messages` };
        if (said.length > 2000) return { error: 'This message is too long (2,000 characters at most)' };
        const words = note?.text ?? i.title, images = [...new Set([...(note?.images ?? []), ...(Array.isArray(a.images) ? a.images : [])])];
        // the two together are held to a question's limits (T858), as the server's; the note alone always picks up
        const both = said ? `${words}\n\n${said}` : words;
        if (said && both.length > 2000) return { error: `${i.id} and this message together are ${both.length.toLocaleString('en-CA')} characters; the most is 2,000. Pick it up first, then send the message` };
        if (a.images?.length && images.length > 4) return { error: `${i.id} and this message hold ${images.length} images together; the most is 4. Pick it up first, then send the message` };
        s.ids.last.Q++;
        const id = 'Q' + s.ids.last.Q;
        s.todo = (s.todo ?? []).filter(t => t.id !== i.id);
        s.questions = [...(s.questions ?? []), { id, at: now, text: both, ...(images.length ? { images } : {}), brainstorm: true }];
        s.ideas = s.ideas.map(x => (x !== i ? x : { id, title: i.title, state: 'active', from: 'brainstorm', at: now, badge: 'Talking', note: i.id, cards: [], messages: 1, track: {}, events: [{ at: now, text: 'Picked up' }] }));
        break;
      }
      // the first message on a study with no chat starts one, and all it has is that chat's (T1030), as actions.mjs studyChat
      if (i.from === 'study' && (String(a.text ?? '').trim() || a.images?.length)) {
        const said = String(a.text ?? '').trim(), text = [i.title, said].filter(Boolean).join('\n\n');
        if (i.dropped) return { error: `${i.title} is dropped: it takes no messages` };
        if (text.length > 2000) return { error: 'This message is too long (2,000 characters at most)' };
        s.ids.last.Q++;
        if (sleeps(i)) wake(s, i, now);
        const id = 'Q' + s.ids.last.Q, { aside: _a, ...rest } = i.aside ? awake(i, now) : s.ideas.find(x => x.id === i.id);
        const there = map => Object.fromEntries(Object.entries(map ?? {}).map(([k, on]) => [k, on === i.id ? id : on]));
        s.questions = [...(s.questions ?? []), { id, at: now, text, ...(a.images?.length ? { images: a.images } : {}), brainstorm: true, onStudy: i.id.slice(6) }];
        s.ideas = s.ideas.map(x => (x.id !== i.id ? x : { ...rest, id, from: 'brainstorm', at: now, note: i.id, messages: 1 }));
        Object.assign(s, { studyIdeas: { ...there(s.studyIdeas), [i.id.slice(6)]: id }, cardIdea: there(s.cardIdea), itemIdea: there(s.itemIdea), ideaItems: there(s.ideaItems) });
        break;
      }
      const fresh = i.state !== 'active' || !!i.dropped;
      if (!fresh && !want.length) return { error: `${i.id} is Active already` };
      const back = (i.shelved ?? []).filter(c => want.includes(c.id)), left = (i.shelved ?? []).filter(c => !want.includes(c.id));
      s.next = [...(s.next ?? []), ...back.map(c => ({ ...c, at: now }))];
      const { shelved: _s, ...rest } = fresh ? awake(i, now) : { ...i, at: now };
      // every task it has goes back to Queued: its count is known here, else it comes with the board's next state
      const build = !i.build && back.length && back.length === i.cards.length ? { landed: 0, total: back.length, cards: i.cards } : null;
      s.ideas = s.ideas.map(x => (x !== i ? x : { ...rest, ...(build ? { build, badge: buildWords(build) } : {}), ...(left.length ? { shelved: left } : {}) }));
      break;
    }
    // Save on a concept draft (T508), as questions.mjs saveConceptDraft (the shape check is the server's): saving until
    // the PM has run concept save
    case 'concept-save': {
      const q = (s.questions ?? []).find(x => (x.concepts ?? []).some(c => c.id === a.id));
      const c = q?.concepts.find(x => x.id === a.id);
      if (!c) return { error: `no concept draft ${a.id}` };
      if (!c.draft) return { error: `${a.id} is still being written` };
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(a.slug ?? ''))) return { error: `"${a.slug}" can't be a file name: lower-case letters, digits and hyphens, starting with a letter or digit` };
      if (c.save && !c.save.saved && !c.save.branch && !c.save.error) return { error: `${a.id} is being saved as knowledge/${c.save.slug}.md` };
      c.draft = { ...c.draft, text: String(a.text ?? '').replace(/\r/g, '').trim() };
      c.save = { slug: a.slug, at: now, question: q.id };
      break;
    }
    case 'question-archive': case 'question-unarchive': case 'question-dismiss': case 'question-idea': {
      // an answered question (T69): archived, back, dismissed (out of For you, its thread kept: T1048), or made into an idea (the question archived)
      const q = (s.questions ?? []).find(x => x.id === a.id);
      if (!q) return { error: 'no such question' };
      if (!q.answer) return { error: 'no answer yet' };
      if (a.kind === 'question-dismiss') { q.read = now; break; }
      if (a.kind === 'question-unarchive' && q.closed) return { error: `${q.id} is closed: its conclusion is in decided.md` };
      if (a.kind === 'question-unarchive') { delete q.archived; q.unarchived = now; break; }
      if (a.kind === 'question-idea') {
        const text = String(a.text ?? '').trim();
        if (q.idea) return { error: 'already an idea' };
        if (q.closed) return { error: `${q.id} is closed: its conclusion is in decided.md` };
        if (!text) return { error: 'an empty idea' };
        if (text.length > 2000) return { error: 'This idea is too long (2,000 characters at most)' };
        s.ids.last.T++;
        q.idea = 'T' + s.ids.last.T;
        s.todo.push({ at: now, text, id: q.idea, question: q.id, ...(q.images?.length ? { images: q.images } : {}) });
      }
      q.archived ??= now;
      break;
    }
    case 'pm-harness': {
      const h = ['codex', 'agy', 'claude'].includes(a.harness) ? a.harness : null;
      if (!h) return { error: `unknown PM harness ${JSON.stringify(a.harness)}` };
      const rawModel = typeof a.model === 'string' ? a.model.trim().toLowerCase() : '';
      const model = rawModel && rawModel !== 'default' ? rawModel : undefined;
      const rawEffort = typeof a.effort === 'string' ? a.effort.trim().toLowerCase() : '';
      const effort = rawEffort && rawEffort !== 'default' ? rawEffort : undefined;
      s.pmConfig = { harness: h, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
      if (s.pm && a.restart) s.pm = { ...s.pm, harness: h, ...(model ? { model } : {}) };
      break;
    }
    default: return { error: 'unknown action' };
  }
  return { state: { ...s, at: now } };
}
