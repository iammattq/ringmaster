// The mark beside the project switcher (T76): one glyph summing up the OTHER registered projects. Something waiting on
// the designer in any of them (waiting or blocked) wins over a member working in one; else it's idle. Its name says
// what it shows, project by project. With one project there is no mark (nor a switcher). Waiting is the Your work items
// the designer hasn't viewed there (T252, core/board/state.mjs alerts): viewed, the mark falls back to working or idle.
import type { Project } from '../../core/types';

export type OthersState = 'idle' | 'working' | 'waiting';

const has = (p: Project) => [p.waiting ? `${p.waiting} waiting for you` : '', p.blocked ? `${p.blocked} blocked` : ''].filter(Boolean).join(', ');

/** The mark's state and accessible name, from every project but the shown one; null when there is no other. */
export function othersOf(projects: Project[], current: string): { state: OthersState; label: string } | null {
  const others = projects.filter(p => p.name !== current);
  if (!others.length) return null;
  const state: OthersState = others.some(p => p.waiting || p.blocked) ? 'waiting' : others.some(p => p.working) ? 'working' : 'idle';
  const lines = others.map(p => {
    const parts = [p.working ? 'is working' : '', has(p) ? `has ${has(p)}` : ''].filter(Boolean);
    return parts.length ? `${p.name} ${parts.join(' and ')}` : '';
  }).filter(Boolean);
  return { state, label: `Other projects: ${lines.length ? lines.join('; ') : 'nothing happening'}` };
}
