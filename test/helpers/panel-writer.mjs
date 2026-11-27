// A stand-in for a terminal panel that writes the same data files as the board (the first project's /queue mod, as
// it is during a switch-over's step 3). Its file writes are ported as they are there: plain writes, to-dos matched by
// `at` and text, Queued lines by text, answers written whole from the panel's own memory. Used to check the two
// writers agree; see test/board.test.ts, "two writers".
import fs from "node:fs";

export function panel(data) {
  const f = (n) => `${data}/${n}`;
  const read = (n, d) => { try { return JSON.parse(fs.readFileSync(f(n), "utf8")); } catch { return d; } };
  const write = (n, v) => fs.writeFileSync(f(n), JSON.stringify(v, null, 2) + "\n");
  let answers = {}; // the panel's memory of its answers: it never reads the file back
  const prompts = [];
  const readTodos = () => { const j = read("todo.json", []); return Array.isArray(j) ? j : []; };
  function numberAll() {
    const j = read("board-ids.json", {});
    const ids = { last: { T: 0, Q: 0, F: 0, ...j.last }, queued: { ...j.queued }, done: { ...j.done } };
    const before = JSON.stringify(ids);
    const td = readTodos();
    if (td.some(x => !x.id)) write("todo.json", td.map(x => (x.id ? x : { ...x, id: "T" + ++ids.last.T })));
    const w = read("team-status.json", { people: [], done: [] }), nx = read("next.json", []);
    for (const t of [...nx.map(x => x.text), ...(w.people ?? []).flatMap(p => p.next ?? [])]) if (!(t in ids.queued)) ids.queued[t] = "Q" + ++ids.last.Q;
    for (const t of [...(w.done ?? [])].reverse()) if (!(t in ids.done)) ids.done[t] = "F" + ++ids.last.F;
    if (JSON.stringify(ids) !== before) write("board-ids.json", ids);
  }
  const addTodo = (text) => { write("todo.json", [...readTodos(), { at: new Date().toISOString(), text }]); numberAll(); };
  const queueNext = (text) => { write("next.json", [...read("next.json", []), { at: new Date().toISOString(), text }]); prompts.push("Queued by the designer: " + text); };
  return {
    prompts,
    numberAll,
    addTodo,
    /** Start, Queue or Drop on a to-do, found by its text. */
    take(text, how) {
      const item = readTodos().find(x => x.text === text);
      write("todo.json", readTodos().filter(x => !(x.at === item.at && x.text === item.text)));
      if (how === "start") prompts.push("Start todo: " + text);
      if (how === "queue") queueNext(text);
    },
    /** Move a Queued line up or down, or cancel it back to the to-dos, found by its text. */
    reorder(text, how) {
      const had = read("next.json", []), list = had.map(x => x.text), at = list.indexOf(text);
      const save = (l) => write("next.json", l.map(t => had.find(x => x.text === t)));
      if (how === "cancel") { save(list.filter((_, i) => i !== at)); addTodo(text); return; }
      const to = how === "up" ? at - 1 : at + 1, l = [...list];
      [l[to], l[at]] = [l[at], l[to]];
      save(l);
    },
    answer(id, value) { answers = { ...answers }; if (value) answers[id] = value; else delete answers[id]; write("decisions-answers.json", answers); },
  };
}
