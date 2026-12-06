// Builds board/e2e/fixture/month-t471.json: synthetic rows (projects "sample" and "demo", made-up sessions and cards)
// through month.mjs's daysOf, so the fixture is exactly what /api/month would answer for them. T495: synthetic cards
// (codes S1…, the same two projects, made-up costs) through cardsOf, on their own random stream so the rows stay as
// T471 made them.
import fs from "node:fs";
const root = process.argv[2];
const { cardsOf, daysOf, daysEnding } = await import(root + "/core/board/month.mjs");
let seed = 471;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const END = "2026-12-05";
const days = daysEnding(END);
const NOFILE = new Set([11, 12]), SHORT = new Set([0, 18, 26]), FLAG = 22;
const MODEL = { opus: "claude-opus-4-5", sonnet: "claude-sonnet-4-5", fable: "claude-fable-5-2", haiku: "claude-haiku-4-5" };
const RATE = { opus: 7, sonnet: 1.6, fable: 10, haiku: 0.4 }; // $ per session-hour
const rowsByDay = {};
days.forEach((day, i) => {
  if (NOFILE.has(i)) return;
  const rows = [];
  let sid = 0;
  const session = (o) => {
    const len = o.len ?? int(6, 30), start = o.start ?? int(48, 132 - Math.min(len, 80));
    const slots = []; for (let s = start; s < Math.min(144, start + len); s++) if (rnd() > 0.12 || s === start) slots.push(s);
    const id = `s-${String(i).padStart(2, "0")}-${String(++sid).padStart(2, "0")}`;
    const models = o.models ?? [o.model ?? "opus"];
    models.forEach((m, k) => {
      const mine = models.length > 1 ? slots.filter((_, j) => j % models.length === k || j === 0) : slots;
      const h = mine.length / 6, agent = m === "codex" ? "codex" : m === "gemini" ? "gemini" : "claude";
      const cost = agent === "claude" ? Math.round(h * RATE[m] * (o.mult ?? 1) * (0.8 + rnd() * 0.4) * 1e4) / 1e4 : null;
      const replies = Math.max(1, Math.round(mine.length * (2 + rnd() * 3)));
      const tok = agent === "claude" ? Math.round((cost ?? 0) * 3.1e6) : Math.round(h * 4e6);
      const ctxAt = o.ctx ?? (m === "fable" || i < 12 ? 300000 : i < 16 ? 150000 : 100000);
      const ctx = {}; ctx[ctxAt] = Math.ceil(replies * 0.6); ctx[ctxAt === 0 ? 10000 : ctxAt === 100000 ? 60000 : 200000] = Math.floor(replies * 0.4);
      rows.push({ day, agent, session: id, project: o.project === undefined ? (rnd() < 0.55 ? "sample" : "demo") : o.project, member: o.member ?? `eng${int(1, 6)}`,
        card: o.card === undefined ? `S${int(1, 40)}` : o.card, model: agent === "codex" ? "gpt-codex" : agent === "gemini" ? "gemini-pro" : MODEL[m],
        tokens: { input: Math.round(tok * 0.01), output: Math.round(tok * 0.02), cacheRead: Math.round(tok * 0.92), cacheWrite5m: Math.round(tok * 0.05), cacheWrite1h: 0 },
        cost, pricesAt: "2026-11-03", slots: mine, replies, ctx });
    });
  };
  if (SHORT.has(i)) {
    session({ project: "sample", member: "pm", card: null, len: 10 });
    session({ len: 9, model: "sonnet" });
    if (i === 26) session({ len: 4, model: "codex", project: null, member: null, card: null });
  } else {
    const busy = i > 14 ? int(8, 15) : int(4, 9);
    session({ project: "sample", member: "pm", card: null, len: int(50, 80), start: 50 });
    session({ project: "demo", member: "pm", card: null, len: int(30, 60), start: 60 });
    for (let k = 0; k < busy; k++) {
      const r = rnd();
      const m = i < 12 ? (r < 0.3 ? "fable" : r < 0.9 ? "opus" : "sonnet") : (r < 0.08 ? "fable" : r < 0.85 ? "opus" : r < 0.97 ? "sonnet" : "haiku");
      session(i === FLAG && k < 4 ? { model: "fable", mult: 3.4, card: "S27", ctx: 500000, len: int(20, 34) } : { model: m, ...(r > 0.6 && k % 3 === 0 ? { models: [m, "haiku"] } : {}) });
    }
    if (i % 3 === 0) session({ model: "codex", len: int(4, 12) });
    if (i % 5 === 1) session({ model: "gemini", len: int(3, 8), project: "demo", member: "eng2" });
    if (i % 4 === 2) session({ project: null, member: null, card: null, model: "sonnet", len: int(4, 10) });
  }
  rowsByDay[day] = rows;
});
const { days: list, median } = daysOf(d => rowsByDay[d] ?? null, { end: END });

// T495's cards: from day FIRST_CARD on (earlier days: "cards not recorded yet"), none on days without a file; one costly
// outlier (S27 on the flagged day), one card with no stats file and one with a null cost, and a closed card not counted
let seed2 = 495;
const rnd2 = () => { seed2 = (seed2 * 1103515245 + 12345) % 2147483648; return seed2 / 2147483648; };
const FIRST_CARD = 4;
const taken = { sample: [], demo: [] }, stats = { sample: {}, demo: {} };
let code = 0;
const nextCode = () => { code++; if (code === 27) code++; return `S${code}`; };
const finishAt = (day, hour) => { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d, hour, Math.floor(rnd2() * 60)).toISOString(); };
days.forEach((day, i) => {
  if (i < FIRST_CARD || NOFILE.has(i)) return;
  const n = i === FLAG ? 3 : Math.floor(rnd2() * 3) + (i > 14 ? 1 : 0);
  for (let k = 0; k < n; k++) {
    const id = i === FLAG && k === 0 ? "S27" : nextCode();
    const project = rnd2() < 0.55 ? "sample" : "demo";
    taken[project].push({ id, text: `card ${id}`, at: finishAt(day, 8), finished: { by: "merge", at: finishAt(day, 10 + Math.floor(rnd2() * 10)) } });
    stats[project][id] = { id, cost: id === "S27" ? 48.6 : Math.round((1.2 + rnd2() * rnd2() * 11) * 100) / 100 };
  }
});
delete stats.demo[taken.demo.find(c => c.id !== "S27").id]; // no stats file
stats.sample[taken.sample.find(c => c.id !== "S27").id].cost = null; // a null cost
taken.sample.push({ id: "S99", text: "closed", at: finishAt(days[25], 8), closed: { why: "not needed", at: finishAt(days[25], 9) }, finished: { by: "done", at: finishAt(days[25], 10) } });
const { perDay, cards, cardCost, cardsSince } = cardsOf(["sample", "demo"].map(name => ({ name, taken: taken[name], stats: stats[name] })), days);
for (const d of list) d.cards = perDay[d.day] ?? {};
const out = { end: END, days: list, median, since: days.find((d, i) => !NOFILE.has(i)), cards, cardCost, cardsSince };
fs.writeFileSync(root + "/board/e2e/fixture/month-t471.json", JSON.stringify(out, null, 1) + "\n");
console.log("median", median, "flagged", list.filter(d => d.flagged).map(d => [d.day, d.costPerHour, d.mainModel, d.topCard]),
  "short", list.filter(d => d.recorded && d.costPerHour === null).map(d => [d.day, d.pricedHours]), "nofile", list.filter(d => !d.recorded).map(d => d.day),
  "cards", cards.length, cardCost, cardsSince, "bytes", fs.statSync(root + "/board/e2e/fixture/month-t471.json").size);
console.log(list.map(d => `${d.day} h${d.sessionHours} pk${d.peak} cph${d.costPerHour}`).join("\n"));
