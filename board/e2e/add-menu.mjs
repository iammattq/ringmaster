// The board's + window (T482, AddMenu.tsx, levain's FabMenu; before it T259's menu) for the e2e scripts: one round
// button at the bottom-right opens one panel, Ask · Task · Idea tabs over one box per tab.
//   const form = await openAdd(p, 'idea');          // the Idea tab's form (a locator), its box focused
//   await sendOf(p, 'idea').click();                 // Save: sends and closes
//   await closeAdd(p);                               // Escape closes
// ids: 'task' (box #add-task-text, verb Queue), 'idea' (#add-todo-text, Save), 'question' (#add-question-text, Ask);
// 'brainstorm' is Ask's tab (T339's brainstorm is a preset on it now).
// `press` is how to press a locator (a tap on the phone): (locator) => Promise.
const pause = ms => new Promise(r => setTimeout(r, ms));

export const MENU = '[data-fab-menu]';
export const TRIGGER = '[data-fab-trigger]';
export const FIELD = { task: '#add-task-text', idea: '#add-todo-text', question: '#add-question-text', brainstorm: '#add-question-text' };
export const VERB = { task: 'Queue', idea: 'Save', question: 'Ask', brainstorm: 'Ask' };
export const TAB = { task: 'Task', idea: 'Idea', question: 'Ask', brainstorm: 'Ask' };
const NOUN = { task: 'task', idea: 'idea', question: 'question', brainstorm: 'question' };

export const isOpen = async p => (await p.locator(MENU).getAttribute('data-open')) === 'true';
export const levelOf = p => p.locator(MENU).getAttribute('data-level');

/** Opens the window on `id`'s tab and returns that tab's form. */
export async function openAdd(p, id, press = l => l.click()) {
  if (!(await isOpen(p))) { await press(p.locator(TRIGGER)); await pause(700); }
  const tab = p.locator('[data-add-tabs]').getByRole('radio', { name: TAB[id], exact: true });
  if ((await tab.getAttribute('aria-checked')) !== 'true') { await press(tab); await pause(300); }
  return p.locator(`[data-add-form="${NOUN[id]}"]`);
}

/** Closes the window: Escape. */
export async function closeAdd(p) {
  for (let i = 0; i < 2 && (await isOpen(p)); i++) { await p.keyboard.press('Escape'); await pause(500); }
}

/** The tab's send button (Queue, Save or Ask). */
export const sendOf = (p, id) => p.locator(`[data-add-form="${NOUN[id]}"]`).getByRole('button', { name: VERB[id], exact: true });
