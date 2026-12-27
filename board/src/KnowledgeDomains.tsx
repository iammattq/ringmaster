// Knowledge's documents in containers by domain (T948): one container a domain, in the order the project lists them, each
// with its icon, its colour and how many documents it holds. They start closed; which ones you opened is kept in this
// browser, by project. A domain with no document yet is there, greyed, with nothing to open.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { motion as motionFor } from '@levain/tokens';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ChartColumn, ChevronDown, Cpu, Factory, Flag, FileText, Gauge, Gem, GitMerge, Globe, LayoutDashboard, MessagesSquare, MonitorSmartphone, Music, Palette, Tag,
  Users, Wrench, type LucideIcon,
} from 'lucide-react';
import { plural } from './DocView';
import { Collapse, Count } from './ly1/columns';

export interface Domain { key: string; name: string }

/** The domains' colours: levain's own that say nothing else on the board, and mixes of two of them where nine need more.
 *  The board's amber (waiting on you) and red (failed) are left out: olive has caution's token in it, too green to read as amber. Each is 3:1 or more on its tile, light and dark. */
const mix = (a: string, share: number, b: string) => `color-mix(in srgb, var(--color-${a}) ${share}%, var(--color-${b}))`;
export const COLORS = {
  indigo: 'var(--color-text-link)', blue: 'var(--color-spectrum-cool)', teal: mix('info', 60, 'success-fg'), green: mix('success', 60, 'success-fg'),
  olive: mix('success-fg', 40, 'caution-fg'), terracotta: 'var(--color-spectrum-warm)', rose: mix('spectrum-warm', 50, 'spectrum-vivid'),
  purple: 'var(--color-spectrum-vivid)', grey: 'var(--color-text-muted)',
};
type Look = { Icon: LucideIcon; color: keyof typeof COLORS };
/** Each domain's icon and colour, by its key. The same subject in two projects looks the same in both. */
export const LOOKS: Record<string, Look> = {
  // a tool's
  board: { Icon: LayoutDashboard, color: 'indigo' }, look: { Icon: Palette, color: 'purple' }, conversation: { Icon: MessagesSquare, color: 'rose' },
  team: { Icon: Users, color: 'terracotta' }, landing: { Icon: GitMerge, color: 'green' }, release: { Icon: Tag, color: 'teal' },
  machine: { Icon: Cpu, color: 'grey' }, cost: { Icon: ChartColumn, color: 'olive' }, reach: { Icon: Globe, color: 'blue' },
  // a game's
  mechanics: { Icon: Factory, color: 'terracotta' }, economy: { Icon: Gem, color: 'olive' }, progression: { Icon: Flag, color: 'indigo' },
  art: { Icon: Palette, color: 'purple' }, audio: { Icon: Music, color: 'rose' }, tech: { Icon: Gauge, color: 'teal' },
  platform: { Icon: MonitorSmartphone, color: 'blue' }, harness: { Icon: Wrench, color: 'grey' },
};
const OTHER: Look = { Icon: FileText, color: 'grey' };
export const lookOf = (key: string): Look => (Object.hasOwn(LOOKS, key) ? LOOKS[key]! : OTHER);

/** The domains you have open, kept in this browser under the project's name: none at first, or with storage out of reach. */
export function useOpenDomains(project: string) {
  const at = 'ringmaster:domains:' + project;
  const [open, set] = useState<string[]>(() => { try { const v: unknown = JSON.parse(localStorage.getItem(at) ?? '[]'); return Array.isArray(v) ? v.filter(k => typeof k === 'string') : []; } catch { return []; } });
  useEffect(() => { try { if (open.length) localStorage.setItem(at, JSON.stringify(open)); else localStorage.removeItem(at); } catch { /* kept for this page only */ } }, [at, open]);
  return {
    open,
    show: (key: string) => set(o => (o.includes(key) ? o : [...o, key])),
    toggle: (key: string) => set(o => (o.includes(key) ? o.filter(k => k !== key) : [...o, key])),
  };
}

/** One domain: its head, all of it the button, over its documents (`children`). With none, the head alone, no button. */
export function DomainBox({ domain, n, open, onToggle, children }: { domain: Domain; n: number; open: boolean; onToggle: () => void; children: ReactNode }) {
  const reduce = useReducedMotion(), { Icon, color } = lookOf(domain.key), id = 'domain-' + domain.key;
  const head = <>
    <span className="rm-domain-icon" aria-hidden><Icon size={16} strokeWidth={1.75} /></span>
    <span className="rm-domain-name">{domain.name}</span>
    <span aria-hidden><Count n={n} /></span><span className="sr-only">, {plural(n, 'document')}</span>
  </>;
  return (
    <section data-domain={domain.key} data-empty={!n || undefined} className="rm-domain" style={{ '--rm-domain': COLORS[color] } as CSSProperties}>
      <h2>
        {n ? (
          <button type="button" data-domain-head aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} className="rm-domain-head">
            {head}
            <motion.span aria-hidden className="rm-domain-chevron" initial={false} animate={{ rotate: open ? 0 : -90 }} transition={motionFor('collapse', reduce)}><ChevronDown size={18} /></motion.span>
          </button>
        ) : <span className="rm-domain-head">{head}</span>}
      </h2>
      <Collapse id={id} collapsed={!open || !n}><div className="rm-domain-docs">{children}</div></Collapse>
    </section>
  );
}
