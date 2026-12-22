// T783 log vocabulary. Match transitions by destination, except that taking
// a queued card and taking one after a launch belong to different stations.
export const marks = { Go: '→', Wait: 'Ⅱ', Stop: '!', Return: '↶', Link: '=', Exit: '×', Info: '·' };
export type Signal = { station: number; kind: keyof typeof marks; label: string; at?: string };

const cases = new Map<string, Pick<Signal, 'station' | 'kind'>>();
function register(station: number, kind: Signal['kind'], ...labels: string[]) {
  for (const label of labels) cases.set(label, { station, kind });
}
register(0,'Exit','Queue · gone','Dropped from queue','Bell · cancel','Bell · idea');
register(0,'Go','Queue · free','Hold · lifted','Taken','Taken after a hold','Taken records','PM wake · card ready','Bell · next');
register(0,'Info','Bell · edit');
register(0,'Link','Hold · after a card','Follow-up from another card','Renamed · old ID saved','Bell · move');
register(0,'Wait','Queue · blocked','Queue · startable','Taken without launch record');
register(1,'Exit','Member · voided','End requested','Conflict notice voided','Stack notice voided','Bell · dismiss');
register(1,'Go','Member launched','Member resumed','Member · progress','Member · rebased','Merged main in','Rebased onto main','PC jobs','Laptop jobs','Job passed','Alarm · cleared','Building now');
register(1,'Info','No close or finish stamp','Member · answer','Member · ack','Card note','Bell · nudge','Bell · card-note','Bell · worker-harness','Alarm · acted','Alarm · not-now');
register(1,'Link','S batch · multi-card launch','Stacked · base merged');
register(1,'Stop','Member · blocked','Launch refused','Stop requested','Conflict notice','PC down · blocker','Member silent','Conflict · automatic notice',
  'Refused','Incident','Incident · pm-stuck','Board restart report','Client error or render report','Incident · member-alarm');
register(1,'Wait','Member · question','Member parked','PC wait ≥ 1 second','Bell · member','Member bell · question','Member bell · blocked','PM prompt · including older reports');
register(2,'Exit','Closed','Finished by done');
register(2,'Go','Member · done','Decision · approved','Merge decision','Answered and cleared','Bell · answer');
register(2,'Info','Look answered','Study · look answered','Decision · approval false','Decision · no approval field','Security answer','Question',
  'Bell · withdrew','Bell · follow-up','Bell · make idea','Bell · make task','Bell · study','Bell · images','Bell · designer');
register(2,'Link','Folded into other work','Replaced');
register(2,'Return','Reply marked back','Back · review','Back · designer','Back · pictures','Back · unclassified','Study · another round');
register(2,'Wait','Bell · question','Status question','Waiting for PM');
register(3,'Exit','PR closed');
register(3,'Go','PR opened');
register(3,'Link','PR · multiple codes');
register(3,'Return','Back · checks','Back · conflict','Conflict · PM return');
register(4,'Exit','Queue signal · left');
register(4,'Go','Queue signal · landed','Round · landed','Round · landed after a flake','Round · main red cleared on rerun','Round · already passed','Freeze · resume','Flake requeue','Suite · green');
register(4,'Info','Empty queue');
register(4,'Link','Round · split','Shared files · deferred','Batch of two or more');
register(4,'Return','Queue signal · member','Round · sent back','Conflict with main');
register(4,'Stop','Round · unrun','Round · main red','Round · paused','Freeze · pause','Suite · red','Suite · unrun');
register(4,'Wait','Round · nothing ready','Bell · held-merge');
register(5,'Go','Finished by merge','PR merged');
register(5,'Info','Watch','Repair');
register(5,'Stop','Incident · main-red','Main red · including older reports');
register(5,'Wait','Awaiting release');
register(6,'Go','Bell · release-go','Tagged');
register(6,'Wait','Bell · release-prep');
register(7,'Info','Deploy unknown');

export function signalFor(label: string, at?: string): Signal | undefined {
  const [from, to] = label.split(' → ');
  const line = (station: number, kind: Signal['kind']): Signal => ({ station, kind, label, at });
  if (to === 'Back') return line(2,'Return');
  if (['Launch','Resume','Taken'].includes(to)) return line(1,'Go');
  if (to && /^(Free|Blocked|Startable)$/.test(from))
    return line(0,to === 'gone' ? 'Exit' : ['free','taken'].includes(to) ? 'Go' : 'Wait');
  const key = to ? to.startsWith('PR ') ? to : 'Queue signal · ' + to : label;
  const found = cases.get(key);
  if (found) return line(found.station,found.kind);
  if (/^Hold · /.test(key)) return line(0,'Wait');
  if (/^(Tier |Job · )/.test(key)) return line(1,'Info');
  if (/exit [1-9]\d*$/.test(key)) return line(1,'Stop');
  if (/^Recommendation · /.test(key)) return line(2,'Info');
  if (/^(Queue signal|Run) · /.test(key)) return line(4,'Wait');
  if (/^Watch · /.test(key)) return line(5,'Info');
}
