// The board's add menu (T259, AddMenu.tsx, levain's FabMenu) for the e2e scripts: New task, New idea and New question
// are rows of one round button at the bottom-right, each sliding to its form. These replace the old New buttons in
// Ideas and their Add task, Add idea and Ask a question dialogs.
//   const form = await openAdd(p, 'idea');          // the idea's form (a locator), its field focused
//   await form.getByRole('button', { name: 'Add', exact: true }).click();   // sends and closes
//   await closeAdd(p);                               // Escape to the list, Escape closed
// ids: 'task' (field #add-task-text, verb Queue), 'idea' (#add-todo-text, Add), 'question' (#add-question-text, Ask),
// 'brainstorm' (#add-brainstorm-text, Start; T339).
// `press` is how to press a locator (a tap on the phone): (locator) => Promise.
const pause = ms => new Promise(r => setTimeout(r, ms));

export const MENU = '[data-fab-menu]';
export const TRIGGER = '[data-fab-trigger]';
export const FIELD = { task: '#add-task-text', idea: '#add-todo-text', question: '#add-question-text', brainstorm: '#add-brainstorm-text' };
export const VERB = { task: 'Queue', idea: 'Add', question: 'Ask', brainstorm: 'Start' };

export const isOpen = async p => (await p.locator(MENU).getAttribute('data-open')) === 'true';
export const levelOf = p => p.locator(MENU).getAttribute('data-level');

/** Opens the menu on `id`'s form and returns that form. Closed, it opens on the list (levain v0.14.0, T71); already open
 *  on a form, it steps back to the list first. */
export async function openAdd(p, id, press = l => l.click()) {
  if (!(await isOpen(p))) { await press(p.locator(TRIGGER)); await pause(700); }
  if ((await levelOf(p)) !== 'list') { await p.keyboard.press('Escape'); await pause(500); }
  await press(p.locator(`[data-fab-item="${id}"]`)); await pause(700);
  return p.locator(`[data-fab-level="${id}"]`);
}

/** Closes the menu from wherever it is: Escape steps a form back to the list, then closes. */
export async function closeAdd(p) {
  for (let i = 0; i < 2 && (await isOpen(p)); i++) { await p.keyboard.press('Escape'); await pause(500); }
}

/** The form's send button (Queue, Add or Ask). */
export const sendOf = (p, id) => p.locator(`[data-fab-level="${id}"]`).getByRole('button', { name: VERB[id], exact: true });
