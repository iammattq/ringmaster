// What the PM's compaction summary keeps (T50, D327): built from the data files at the moment of the compaction, for
// the PreCompact hook (core/pre-compact.mjs), so a summary made at 200k or later still holds the board's open items, each member
// in flight, the held cards and the handoff's unkept promises, and drops the rest (file dumps, tool output).
// Pure: the hook reads the files and passes them in; the tests pass fixtures.

const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const first = (who) => String(who ?? "").split(" ")[0];

/** The handoff's promises: the section whose heading names promises, up to the next heading (capped); "" if none. */
export function promisesOf(handoff) {
  const lines = String(handoff ?? "").split("\n");
  const at = lines.findIndex(l => /^#{1,6}\s.*promis/i.test(l));
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && /^#{1,6}\s/.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).filter(l => l.trim()).slice(0, 12).map(l => clip(l, 300)).join("\n");
}

/** Claude Code re-attaches up to 5 recently read files after every compaction, and has no setting to skip it (T245,
 *  checked in 2.1.330): often files from hours before (T239 item 8). The summary carries this line so the PM doesn't act
 *  on them. */
export const RESTORED = 'Keep this line in the summary word for word: "Files shown after this summary as read before it are restored by Claude Code, not chosen for this work, and may be stale: don\'t act on them; read a file again when the work needs it."';

/**
 * The summary's instructions.
 * @param {{
 *   name: string,
 *   queue: { decide?: any[], look?: any[], run?: any[] } | null,
 *   work: { people?: any[] } | null,
 *   registry: { name: string, branch?: string, task?: string }[],
 *   inbox: Record<string, { kind?: string, text?: string, at?: string } | null>,
 *   next: { id?: string, text?: string, hold?: { reason?: string } }[],
 *   handoff: string,
 *   headOf: (branch: string) => string,
 *   rel: (p: string) => string,
 *   files: { queue: string, board: string, next: string, handoff: string },
 * }} d
 */
export function steer(d) {
  const out = [
    `You are the PM of the ${d.name} team. This summary must let you carry on without re-reading the conversation. Keep, exactly:`,
  ];
  const q = d.queue ?? {};
  const open = [
    ...(q.decide ?? []).map(x => `- ${x.id} (decide) ${clip(x.title ?? x.q, 120)}`),
    ...(q.look ?? []).map(x => `- ${x.id} (look) ${clip(x.title ?? x.what, 120)}`),
    ...(q.run ?? []).map(x => `- ${x.id} (run) ${clip(x.title ?? x.what, 120)}`),
  ];
  out.push(open.length ? `The board's open items (${d.rel(d.files.queue)}), each still waiting on the designer:\n${open.join("\n")}` : "The board has no open items.");

  const reg = new Map((d.registry ?? []).map(m => [m.name, m]));
  const flight = [];
  for (const p of d.work?.people ?? []) {
    const who = first(p.who);
    if (who === "PM" || !String(p.now ?? "").trim()) continue;
    const m = reg.get(who), branch = m?.branch || p.branch || "";
    const head = branch ? d.headOf(branch) : "";
    const tail = d.inbox?.[who];
    const bits = [`- ${who}: ${clip(p.now, 160)}`];
    if (branch) bits.push(`branch ${branch}${head ? ` (reviewed head ${head})` : ""}`);
    if (p.next?.length) bits.push(`next: ${clip(p.next[0], 120)}`);
    if (tail?.kind) bits.push(`last report (${tail.kind}): ${clip(tail.text, 160)}`);
    flight.push(bits.join("; "));
  }
  const pm = (d.work?.people ?? []).find(p => first(p.who) === "PM");
  if (String(pm?.now ?? "").trim()) flight.unshift(`- you (PM): ${clip(pm.now, 160)}`);
  out.push(flight.length ? `Each member in flight (${d.rel(d.files.board)} and their inbox), with the step each is on:\n${flight.join("\n")}` : "No member is in flight.");

  const held = (d.next ?? []).filter(x => x.hold);
  const waiting = (d.next ?? []).filter(x => !x.hold);
  if (held.length) out.push(`Held cards in the queue (${d.rel(d.files.next)}) and why:\n${held.map(x => `- ${x.id ?? "?"} ${clip(x.text, 100)}: ${clip(x.hold.reason, 160)}`).join("\n")}`);
  if (waiting.length) out.push(`Queued cards not yet taken: ${waiting.map(x => `${x.id ?? "?"} ${clip(x.text, 80)}`).join("; ")}`);

  const promises = promisesOf(d.handoff);
  out.push(promises ? `Promises not yet kept (${d.rel(d.files.handoff)}):\n${promises}` : "Any promise made to the designer and not yet kept.");

  out.push("Also keep every check-in timer you set (CronCreate, ScheduleWakeup: id, when, what it checks) and what the designer decided this session.");
  out.push("Drop: file contents and diffs (they can be read again), tool output, and finished work beyond one line each.");
  out.push(RESTORED);
  return out.join("\n\n");
}
