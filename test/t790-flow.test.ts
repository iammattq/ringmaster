import { expect, it } from 'vitest';
import { createElement } from '../board/node_modules/react';
import { renderToStaticMarkup } from '../board/node_modules/react-dom/server';
import { compareTen, stations, names, type History } from '../board/src/flow/model';
import { SignalLine, historySignals } from '../board/src/flow/Signal';
import { signalFor, type Signal } from '../board/src/flow/signals';
import { layout, branch } from '../board/src/flow/layout';
import type { BoardState } from '../core/types';

// T783 records-r4e.js, grouped by destination and treatment. These are
// expected outputs. Only the label is passed to the app classifier.
const catalogue: [number, Signal['kind'], string[]][] = [
  [0, "Exit", ["Queue · gone", "Blocked → gone", "Free → gone", "Dropped from queue", "Bell · cancel", "Bell · idea"]],
  [0, "Go", ["Queue · free", "Blocked → free", "Startable → free", "Free → taken", "Blocked → taken", "Startable → taken", "Hold · lifted", "Taken", "Taken after a hold", "Taken records", "PM wake · card ready", "Bell · next"]],
  [0, "Info", ["Bell · edit"]],
  [0, "Link", ["Hold · after a card", "Follow-up from another card", "Renamed · old ID saved", "Bell · move"]],
  [0, "Wait", ["Queue · blocked", "Queue · startable", "Blocked → startable", "Free → blocked", "Free → startable", "Startable → blocked", "Hold · designer", "Hold · other", "Hold · freeze", "Hold · member slot", "Hold · release", "Taken without launch record"]],
  [1, "Exit", ["Member · voided", "End requested", "Conflict notice voided", "Stack notice voided", "Bell · dismiss"]],
  [1, "Go", ["Member launched", "Member resumed", "Member · progress", "Member · rebased", "Merged main in", "Rebased onto main", "PC jobs", "Laptop jobs", "Job passed", "Alarm · cleared", "Building now", "Back → Launch", "Back → Resume", "Launch → Launch", "Launch → Resume", "Launch → Taken", "PR closed → Launch", "PR merged → Launch", "PR opened → Launch", "PR opened → Resume", "Resume → Launch", "Resume → Resume", "Resume → Taken", "Taken → Launch", "Taken → Resume"]],
  [1, "Info", ["Tier S", "Tier V", "Tier L", "Tier H", "No close or finish stamp", "Member · answer", "Member · ack", "Card note", "Job · suite", "Job · capture", "Job · build", "Job · no kind", "Job · bench", "Job · repeat", "Bell · nudge", "Bell · card-note", "Bell · worker-harness", "Alarm · acted", "Alarm · not-now"]],
  [1, "Link", ["S batch · multi-card launch", "Stacked · base merged"]],
  [1, "Stop", ["Member · blocked", "Launch refused", "Stop requested", "Conflict notice", "PC down · blocker", "Member silent", "Conflict · automatic notice", "Job exit 1", "Job exit 2", "Job exit 3", "Job exit 23", "PC unavailable · exit 75", "Job exit 76", "Timeout · exit 124", "Job exit 127", "Job exit 128", "Terminated · exit 143", "Job exit 183", "Job exit 254", "Job exit 255", "Refused", "Incident", "Incident · pm-stuck", "Board restart report", "Client error or render report", "Incident · member-alarm"]],
  [1, "Wait", ["Member · question", "Member parked", "PC wait ≥ 1 second", "Bell · member", "Member bell · question", "Member bell · blocked", "PM prompt · including older reports"]],
  [2, "Exit", ["Closed", "Finished by done"]],
  [2, "Go", ["Member · done", "Decision · approved", "Merge decision", "Answered and cleared", "Bell · answer"]],
  [2, "Info", ["Look answered", "Study · look answered", "Decision · approval false", "Decision · no approval field", "Recommendation · with", "Recommendation · against", "Recommendation · own", "Recommendation · unmarked", "Security answer", "Bell · withdrew", "Bell · follow-up", "Bell · make idea", "Bell · make task", "Bell · study", "Bell · images", "Bell · designer", "Question"]],
  [2, "Link", ["Folded into other work", "Replaced"]],
  [2, "Return", ["Reply marked back", "Back · review", "Back · designer", "Back · pictures", "Back · unclassified", "Study · another round", "Back → Back", "Launch → Back", "PR closed → Back", "PR merged → Back", "PR opened → Back", "Resume → Back", "Taken → Back"]],
  [2, "Wait", ["Bell · question", "Status question", "Waiting for PM"]],
  [3, "Exit", ["PR closed", "Back → PR closed", "PR opened → PR closed", "Resume → PR closed"]],
  [3, "Go", ["PR opened", "Back → PR opened", "Launch → PR opened", "PR closed → PR opened", "Resume → PR opened", "Taken → PR opened"]],
  [3, "Link", ["PR · multiple codes"]],
  [3, "Return", ["Back · checks", "Back · conflict", "Conflict · PM return"]],
  [4, "Exit", ["Queue signal · left", "Member → left"]],
  [4, "Go", ["Queue signal · landed", "Round · landed", "Round · landed after a flake", "Round · main red cleared on rerun", "Freeze · resume", "Flake requeue", "Suite · green", "PC → landed"]],
  [4, "Info", ["Empty queue"]],
  [4, "Link", ["Round · split", "Shared files · deferred", "Batch of two or more"]],
  [4, "Return", ["Queue signal · member", "Round · sent back", "Conflict with main", "PC → member"]],
  [4, "Stop", ["Round · unrun", "Round · main red", "Round · paused", "Freeze · pause", "Suite · red", "Suite · unrun"]],
  [4, "Wait", ["Queue signal · PC", "Queue signal · card", "Queue signal · checks", "Queue signal · reviewer", "Queue signal · laptop", "Queue signal · main", "Queue signal · paused", "Round · nothing ready", "Run · whole suite", "Run · rerun", "Run · main alone", "Run · main alone again", "Run · main paused", "Run · card alone", "Card → PC", "Checks → PC", "Laptop → main", "Left → checks", "Left → PC", "Main → PC", "Member → PC", "Member → reviewer", "Paused → PC", "PC → card", "PC → laptop", "Reviewer → checks", "Reviewer → PC", "Bell · held-merge"]],
  [5, "Go", ["Finished by merge", "PR merged", "Back → PR merged", "Launch → PR merged", "PR opened → PR merged", "Resume → PR merged"]],
  [5, "Info", ["Watch", "Repair", "Watch · better", "Watch · same", "Watch · worse", "Watch · too few"]],
  [5, "Stop", ["Incident · main-red", "Main red · including older reports"]],
  [5, "Wait", ["Awaiting release"]],
  [6, "Go", ["Bell · release-go", "Tagged"]],
  [6, "Wait", ["Bell · release-prep"]],
  [7, "Info", ["Deploy unknown"]],
];

it('renders every T783 signal with its station and treatment', () => {
  let n = 0;
  for (const [station,kind,labels] of catalogue) for (const label of labels) {
    const signal = signalFor(label);
    expect(signal,label).toMatchObject({ station,kind,label });
    const markup = renderToStaticMarkup(createElement(SignalLine, signal!));
    expect(markup).toContain(names[station]);
    expect(markup).toContain(label);
    expect(markup).toContain('data-signal="' + kind + '"');
    n++;
  }
  expect(n).toBe(246);
});

const at = '2026-12-21T12:00:00Z';
it('places each live stage once with waits, failure, release and unknown deployment', () => {
  const stages = ['queued','briefed','building','review','checks','you','landing','merged'];
  const cards = stages.map((text,i) => ({ id:'T'+i,text,at }));
  const state = {
    next:[{ ...cards[0],hold:{ reason:'Freeze' } },cards[1]],
    progress:{ stages:Object.fromEntries(cards.map(c => [c.id,{ stage:c.text }])), started:cards.slice(2),
      members:{ eng4:['T2'] } },
    inReview:[cards[3]], waiting:{ eng4:{ kind:'blocked',text:'PC down' } },
    completed:{ releases:[{ tag:'v1',date:'2026-12-20',count:2 }],
      lines:[{ text:'v1 released: one fix',release:'v1' },{ text:'shipped (T8)',release:'v1' }] },
    landing:'Landing paused: freeze',
  } as unknown as BoardState;
  state.progress.stages.T999 = { stage:'review' }; // a closed card retains its last stage
  const stops = stations(state,undefined,Date.parse(at));
  expect(stops.map(s=>s.cards.map(c=>c.id))).toEqual([['T0','T1'],['T2'],['T3','T5'],['T4'],['T6'],['T7'],[],['T8'],[]]);
  expect(stops[1].cards[0]).toMatchObject({ wait:'PC down',member:'eng4',failed:true });
  expect(stops[4].tone).toBe('stop');
  expect(stops[8].caption).toBe('Not recorded');
  expect(stops[8].count).toBe('?');
  expect(compareTen(stops)[1].cards).toHaveLength(10);
  expect(stops[1].cards).toHaveLength(1);
});

it('distinguishes automatic conflicts, PM send-backs and split rounds', () => {
  const history: History = {
    backs:[{ at,why:'conflict',notice:'rebase' },{ at,why:'conflict',notice:null }],
    queue:[{ at,state:'gone' }],
    rounds:[{ at,started:at,roundAt:null,queuedAt:null,outcome:'split',culprit:false,runs:[] }],
  };
  expect(historySignals(history).map(e=>[e.station,e.kind])).toEqual([[0,'Exit'],[1,'Stop'],[3,'Return'],[4,'Link']]);
});

it('classifies feed transitions and suite outcomes with the same vocabulary', () => {
  const lines = historySignals({
    queue:['blocked','free','taken'].map(state => ({ state,at })), backs:[],
    rounds:[{ at,started:at,roundAt:null,queuedAt:null,outcome:'main red',culprit:false,
      runs:[{ step:'whole suite',verdict:'red',secs:9 }] }],
  });
  expect(lines.map(s => [s.label,s.station,s.kind])).toEqual([
    ['Queue · blocked',0,'Wait'],['Blocked → free',0,'Go'],['Free → taken',0,'Go'],
    ['Suite · red · whole suite · 9s',4,'Stop'],['Round · main red',4,'Stop'],
  ]);
});

it('keeps the phone stations on a single scrollable line, with distinct tracks for ten', () => {
  expect(new Set(layout(true).stops.map(s=>s[0])).size).toBe(1);
  expect(layout(true).height).toBeGreaterThan(844);
  for (const phone of [true,false]) {
    const paths = Array.from({ length:10 },(_,i)=>branch(phone,i,10).d);
    expect(new Set(paths).size).toBe(10);
  }
});
