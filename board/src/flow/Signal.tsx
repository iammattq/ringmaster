import { names, type History } from './model';

import { marks, signalFor, type Signal } from './signals';

export function SignalLine({ station, kind, label, at }: Signal) {
  return <div className="flow-signal" data-signal={kind}>
    <span aria-label={kind}>{marks[kind]}</span> {names[station]} · {label}
    {at && <time dateTime={at}> · {new Date(at).toLocaleString()}</time>}
  </div>;
}

/** `without`: the stations the project doesn't use (T1105): what is told of PR checks is told of Review then, as on the map. */
export function historySignals(h: History, without: number[] = []) {
  const lines: Signal[] = [];
  function add(label: string, at: string, station: number, kind: Signal['kind'], detail?: string) {
    const signal = signalFor(label,at) ?? { station, kind, label, at };
    lines.push(detail ? { ...signal, label:signal.label + ' · ' + detail } : signal);
  }
  let previous = '';
  for (const { state,at } of h.queue) {
    const from = previous && previous[0].toUpperCase() + previous.slice(1);
    const transition = from && signalFor(from + ' → ' + state,at);
    if (transition) lines.push(transition);
    else add(state === 'taken' ? 'Taken' : 'Queue · ' + state,at,0,'Info');
    previous = state;
  }
  for (const { why,notice,at } of h.backs) {
    add(notice ? 'Conflict · automatic notice' : 'Back · ' + (why ?? 'unclassified'),at,2,'Return');
  }
  for (const r of h.rounds) {
    if (r.queuedAt) add('Queued',r.queuedAt,4,'Wait');
    if (r.roundAt) add('Round started',r.roundAt,4,'Go');
    for (const run of r.runs) add('Suite · ' + run.verdict,r.at,4,'Stop',[run.step,run.secs+'s'].join(' · '));
    add('Round · ' + (r.culprit ? 'sent back' : r.outcome),r.at,4,'Stop');
  }
  return lines.map(l => l.station === 3 && without.includes(3) ? { ...l, station:2 } : l).sort((a,b) => Date.parse(a.at!) - Date.parse(b.at!));
}
