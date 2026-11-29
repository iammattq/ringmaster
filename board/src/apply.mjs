// The board's actions applied to a BoardState in memory: the way core/board/actions.mjs applies them to the data files.
// Shared by the demo build (a preview with no server) and the e2e fixture server. Pure: returns a new state, or an error.
//   apply(state, action, now?) → { state } | { error }
/** A thread's last question (T105): its last response, or the question itself. */
export const lastOf = (q) => q.thread?.at(-1) ?? q;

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
  if (root.writingTask) {
    delete root.writingTask;
    s.ids.last.T++;
    if (root.brainstorm) listOn('tasks', 'T' + s.ids.last.T);
    else { root.task = 'T' + s.ids.last.T; root.archived ??= now; }
    s.next.push({ at: now, text, id: 'T' + s.ids.last.T, question: root.id, ...(root.images?.length ? { images: root.images } : {}) });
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
  const place = (list, t, before) => { const i = before ? list.findIndex(x => x.id === before) : -1; list.splice(i < 0 ? list.length : i, 0, t); };
  switch (a.kind) {
    case 'answer': if (a.text?.trim().length > 4000) return { error: 'This answer is too long (4,000 characters at most)' }; if (a.text) s.answers[a.id] = a.text; else delete s.answers[a.id]; break;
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
      for (const x of given) s.answers[x.id] = x.text;
      break;
    }
    case 'todo': {
      if (a.text?.trim().length > 2000) return { error: 'This to-do is too long (2,000 characters at most)' };
      if ((a.images ?? []).length > 4) return { error: 'A to-do holds 4 images at most' };
      s.ids.last.T++;
      s.todo.push({ at: now, text: a.text, id: 'T' + s.ids.last.T, ...(a.images?.length ? { images: a.images } : {}) });
      break;
    }
    case 'task': {
      // New task (T251): straight to the end of Queued, numbered as any card
      const text = String(a.text ?? '').trim();
      if (!text) return { error: 'an empty task' };
      if (text.length > 2000) return { error: 'This task is too long (2,000 characters at most)' };
      if ((a.images ?? []).length > 4) return { error: 'A to-do holds 4 images at most' };
      s.ids.last.T++;
      s.next.push({ at: now, text, id: 'T' + s.ids.last.T, ...(a.images?.length ? { images: a.images } : {}) });
      break;
    }
    case 'drop': if (!take(s.todo, a.id)) return { error: 'no such to-do' }; break;
    case 'start': if (!take(s.todo, a.id)) return { error: 'no such to-do' }; break; // the PM takes it from here
    case 'queue': { const t = take(s.todo, a.id); if (!t) return { error: 'no such to-do' }; place(s.next, t, a.before); break; }
    case 'unqueue': { const t = take(s.next, a.id); if (!t) return { error: 'no such queued line' }; delete t.hold; s.todo.push(t); break; }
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
    case 'move': {
      // To do as shown is newest first (todo reversed): `before` names a line in that order
      if (s.todo.some(t => t.id === a.id)) { const shown = s.todo.reverse(), t = take(shown, a.id); place(shown, t, a.before); s.todo = shown.reverse(); break; }
      const t = take(s.next, a.id); if (!t) return { error: 'no such line' }; place(s.next, t, a.before); break;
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
      // "Prep next release" (T61): the warning says it asked; a second press changes nothing
      const r = s.watch?.runs?.find(x => x.id === a.id);
      if (!r) return { error: 'no such alarm' };
      if (!r.prep) return { error: 'a version is ready: its Cut item is in Your work' };
      r.prep.asked ??= now;
      break;
    }
    case 'suite-rerun': {
      // Rerun on the Main is red card (T156): the card says Rerunning (the preview runs no suite)
      const r = s.watch?.runs?.find(x => x.id === a.id);
      if (!r || r.auto !== 'suite') return { error: 'no red suite to rerun' };
      if (r.rerun) return { error: `a run is already going (${r.rerun.label})` };
      r.rerun = { at: now, label: 'main suite after a rerun' };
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
      if (c.go) return { error: `${a.version} is releasing (you said go): the PM is tagging it` };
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
    case 'pool': {
      if (!Number.isInteger(a.size) || a.size < 1 || a.size > 10) return { error: 'the worker count is a whole number from 1 to 10' };
      s.pool = a.size;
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
      if (a.makeIdea !== undefined || a.makeTask !== undefined || a.followUp !== undefined) {
        const id = a.makeIdea ?? a.makeTask ?? a.followUp;
        const make = a.makeIdea !== undefined ? 'idea' : a.makeTask !== undefined ? 'task' : '';
        const root = (s.questions ?? []).find(q => q.id === id || (q.thread ?? []).some(x => x.id === id));
        if (!root) return { error: `no question ${id}` };
        // a brainstorm (T339) makes any number of cards, from any answer in it, and stays open for Respond
        const made = root.brainstorm ? '' : make ? (root[make] ? make : '') : root.idea ? 'idea' : root.task ? 'task' : '';
        if (made) return { error: `${root.id} is already ${made} ${root[made]}` };
        if (root.archived && (root.brainstorm || !(make && (root.idea || root.task)))) return { error: `${root.id} is archived: unarchive it first` };
        if (!lastOf(root).answer) return { error: `${root.id} is waiting on its answer` };
        if (make === 'task' ? root.writingTask : make === 'idea' ? root.writing : root.writing || root.writingTask) return { error: `${root.id}'s ${make || (root.writing ? 'idea' : 'task')} is being written` };
        if (make) {
          s.ids.last.Q++;
          root[make === 'idea' ? 'writing' : 'writingTask'] = now;
          if (root.brainstorm && id !== root.id && (root.thread ?? []).some(x => x.id === id && x.answer)) root.from = id;
          break;
        }
        const text = String(a.text ?? '').trim();
        if (!text) return { error: 'an empty question' };
        if (text.length > 2000) return { error: 'This question is too long (2,000 characters at most)' };
        s.ids.last.Q++;
        root.thread = [...(root.thread ?? []), { id: 'Q' + s.ids.last.Q, at: now, text, followUp: root.id }];
        delete root.done; delete root.unarchived;
        break;
      }
      const text = String(a.text ?? '').trim();
      if (!text) return { error: 'an empty question' };
      if (text.length > 2000) return { error: 'This question is too long (2,000 characters at most)' };
      // its images (T80): the uploads the page made, as an idea's
      const images = Array.isArray(a.images) ? [...new Set(a.images)] : [];
      if (images.length > 4) return { error: 'A question holds 4 images at most' };
      s.ids.last.Q++;
      s.questions = [...(s.questions ?? []), { id: 'Q' + s.ids.last.Q, at: now, text, ...(images.length ? { images } : {}), ...(a.brainstorm === true ? { brainstorm: true } : {}) }];
      break;
    }
    case 'question-done': {
      const q = (s.questions ?? []).find(x => x.id === a.id);
      if (!q) return { error: 'no such question' };
      if (!q.answer) return { error: 'no answer yet' };
      q.done ??= now;
      break;
    }
    case 'question-archive': case 'question-unarchive': case 'question-dismiss': case 'question-idea': {
      // an answered question (T69): archived, back, dismissed (gone), or made into an idea (the question archived)
      const q = (s.questions ?? []).find(x => x.id === a.id);
      if (!q) return { error: 'no such question' };
      if (!q.answer) return { error: 'no answer yet' };
      if (a.kind === 'question-dismiss') { s.questions = s.questions.filter(x => x !== q); break; }
      if (a.kind === 'question-unarchive') { delete q.archived; q.unarchived = now; break; }
      if (a.kind === 'question-idea') {
        const text = String(a.text ?? '').trim();
        if (q.idea) return { error: 'already an idea' };
        if (!text) return { error: 'an empty idea' };
        if (text.length > 2000) return { error: 'This idea is too long (2,000 characters at most)' };
        s.ids.last.T++;
        q.idea = 'T' + s.ids.last.T;
        s.todo.push({ at: now, text, id: q.idea, question: q.id, ...(q.images?.length ? { images: q.images } : {}) });
      }
      q.archived ??= now;
      break;
    }
    default: return { error: 'unknown action' };
  }
  return { state: { ...s, at: now } };
}
