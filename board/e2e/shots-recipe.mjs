// What `ringmaster shots` knows before a browser opens (shots.mjs): the recipe checked, the pictures it will write and
// where. No Playwright here, so it runs on the laptop (test/shots.test.ts). The recipe's shape is in README.md.
import path from 'node:path';

export const WIDTHS = { desktop: [1440, 900], phone: [390, 844] };
export const MODES = ['light', 'dark'];
const KEYS = ['card', 'state', 'patch', 'home', 'query', 'replies', 'widths', 'modes', 'frames'];
const FRAME_KEYS = ['name', 'steps', 'full', 'clip', 'only'];
const text = v => typeof v === 'string' && v.length > 0;
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const TARGET = 'words on the page ("Queued"), or one of {"role": "button", "name": "Pause"}, {"css": ".flow-panel"}, {"label": "Name"}, {"text": "Queued"}';
const target = v => text(v) || (plain(v) && (text(v.css) || text(v.label) || text(v.text) || (text(v.role) && text(v.name))));
/** Each step: whether its value is right, and what to say when it isn't. */
export const STEPS = {
  click: [target, TARGET],
  hover: [target, TARGET],
  waitFor: [target, TARGET],
  centre: [target, `a part of the Flow map to drag to the middle: ${TARGET}`],
  type: [v => plain(v) && target(v.into) && typeof v.text === 'string', '{"into": <the box>, "text": "<what to type>"}'],
  press: [text, 'a key\'s name, like "Escape" or "Enter"'],
  wait: [v => Number.isFinite(v) && v >= 0 && v <= 10000, 'milliseconds, 0 to 10000'],
  station: [v => Number.isInteger(v) && v >= 0, 'the number of a stop on the Flow map, from 0 (Queued)'],
  add: [v => v === 'task' || v === 'question', '"task" or "question": the + window opened on that tab'],
};
const sizeOf = w => WIDTHS[w] ?? (Number.isInteger(w) && w >= 280 && w <= 3840 ? [w, w < 500 ? 844 : 900] : null);

/** The recipe with its defaults filled in, or an Error listing everything wrong with it, in plain words. */
export function parseRecipe(raw) {
  const bad = [], say = m => bad.push(m);
  if (!plain(raw)) throw new Error('a recipe is a JSON object: { "card": "T17", "state": "sample", "frames": [ … ] }');
  for (const k of Object.keys(raw)) if (!KEYS.includes(k)) say(`"${k}" is not part of a recipe. Allowed: ${KEYS.join(', ')}`);
  if (!/^[A-Z][A-Za-z0-9-]*$/.test(raw.card ?? '')) say('"card" is the card\'s ID, like "T17"');
  const state = raw.state ?? 'sample';
  if (!text(state)) say('"state" is "sample", a fixture\'s name ("ideas"), a state file beside the recipe ("./board.json"), or "real"');
  if (state === 'real' && raw.patch) say('"patch" changes a sample board; "real" has none (give it a "home" folder)');
  if (state !== 'real' && raw.home) say('"home" is for "state": "real"');
  if (raw.patch !== undefined && !plain(raw.patch)) say('"patch" is an object laid over the state: a null removes a key, a list replaces a list');
  if (raw.home !== undefined && !text(raw.home)) say('"home" is a folder beside the recipe, copied in as the scratch home');
  if (raw.query !== undefined && !/^\?/.test(raw.query)) say('"query" starts with ?, like "?tab=idea"');
  if (raw.replies !== undefined && !(plain(raw.replies) && Object.keys(raw.replies).every(k => k.startsWith('/')))) say('"replies" is { "/api/path": <the JSON it answers> }');
  const widths = raw.widths ?? Object.keys(WIDTHS), modes = raw.modes ?? MODES;
  if (!Array.isArray(widths) || !widths.length || !widths.every(sizeOf)) say('"widths" is a list of "desktop" (1440), "phone" (390) or a number of pixels from 280 to 3840');
  if (!Array.isArray(modes) || !modes.length || !modes.every(m => MODES.includes(m))) say('"modes" is a list of "light" and "dark"');
  if (!Array.isArray(raw.frames) || !raw.frames.length) say('"frames" is a list of at least one { "name": "…", "steps": [ … ] }');
  const seen = new Set();
  for (const [i, f] of (Array.isArray(raw.frames) ? raw.frames : []).entries()) {
    const at = `frame ${i + 1}${plain(f) && text(f.name) ? ` ("${f.name}")` : ''}`;
    if (!plain(f)) { say(`${at} is not an object: { "name": "…", "steps": [ … ] }`); continue; }
    for (const k of Object.keys(f)) if (!FRAME_KEYS.includes(k)) say(`${at}: "${k}" is not part of a frame. Allowed: ${FRAME_KEYS.join(', ')}`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.name ?? '')) say(`${at}: "name" is lower-case words joined by dashes, like "queued-list"`);
    else if (/(^|-)(before|after)(-|$)/.test(f.name)) say(`${at}: leave "before" and "after" out of the name; --side adds them`);
    else if (seen.has(f.name)) say(`${at}: another frame has this name`);
    seen.add(f.name);
    if (f.full !== undefined && typeof f.full !== 'boolean') say(`${at}: "full" is true (the whole page, scrolled out) or false`);
    if (f.clip !== undefined && !text(f.clip)) say(`${at}: "clip" is a CSS selector: the picture is of that part alone`);
    if (f.full && f.clip) say(`${at}: "full" or "clip", not both`);
    if (f.only !== undefined && !(Array.isArray(f.only) && f.only.length && f.only.every(o => widths.some(w => modes.some(m => o === `${w}-${m}`))))) say(`${at}: "only" is a list of <width>-<mode> from the recipe's own, like ["${widths[0]}-${modes[0]}"]`);
    if (f.steps !== undefined && !Array.isArray(f.steps)) say(`${at}: "steps" is a list`);
    for (const [j, s] of (Array.isArray(f.steps) ? f.steps : []).entries()) {
      const where = `${at}, step ${j + 1}`, kinds = plain(s) ? Object.keys(s).filter(k => k !== 'on') : [];
      if (kinds.length !== 1 || !STEPS[kinds[0]]) { say(`${where}: a step is one of ${Object.keys(STEPS).join(', ')}, like {"click": "Queued"}; got ${JSON.stringify(s)}`); continue; }
      const [ok, allowed] = STEPS[kinds[0]];
      if (!ok(s[kinds[0]])) say(`${where}: "${kinds[0]}" takes ${allowed}; got ${JSON.stringify(s[kinds[0]])}`);
      if (s.on !== undefined && s.on !== 'phone' && s.on !== 'desktop') say(`${where}: "on" is "phone" or "desktop" (the step runs at that kind of width alone)`);
    }
  }
  if (bad.length) throw new Error(bad.join('\n'));
  return { ...raw, state, query: raw.query ?? '', widths, modes, frames: raw.frames.map(f => ({ steps: [], ...f })) };
}

/** Every picture a recipe takes, in order: { frame, width, height, label, mode, phone, file }. */
export function plan(recipe, side = 'after') {
  if (side !== 'before' && side !== 'after') throw new Error('--side is before or after');
  return recipe.frames.flatMap(frame => recipe.widths.flatMap(label => recipe.modes.filter(mode => !frame.only || frame.only.includes(`${label}-${mode}`)).map(mode => {
    const [width, height] = sizeOf(label);
    return { frame, width, height, label, mode, phone: width < 500, file: `${frame.name}-${label}-${mode}${side === 'before' ? '-before' : ''}.png` };
  })));
}

/** Where the pictures go: --out, else the job's HEAVY_OUT, else the card's report folder. */
export function outDir({ out, env = {}, tasks, card }) {
  if (out) return path.resolve(out);
  if (env.HEAVY_OUT) return env.HEAVY_OUT;
  if (!tasks) throw new Error('no project here to find the card\'s report folder in: give --out <dir>');
  return path.join(tasks, 'reports', card);
}

/** `patch` laid over `state` (a JSON merge patch): a null removes a key, an object goes deeper, anything else replaces. */
export function merge(state, patch) {
  if (!plain(patch)) return patch;
  const to = plain(state) ? { ...state } : {};
  for (const [k, v] of Object.entries(patch)) { if (v === null) delete to[k]; else to[k] = merge(to[k], v); }
  return to;
}

/** A step in a few words, for the line that says where a run stopped. */
export const stepWords = s => { const k = Object.keys(s).find(k => k !== 'on'); return `${k} ${JSON.stringify(s[k])}`; };
