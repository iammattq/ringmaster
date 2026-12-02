// T184: the designer's Claude and Codex usage against their limits (T409: and Gemini's, from agy, a third ring), an icon beside the bell (the designer's card: "the
// same stats as the tool in OmArchy in the bar at the top"). The icon is a small ring (levain's ProgressRing) filled to
// the fullest limit across both agents, the urgent colour at 90% and over, as Omarchy's is; it isn't there at all when
// neither record is (a machine without Omarchy). It opens the bell's popover (HeadPopover.tsx) with a section per
// agent: each limit's name, percent, a meter (levain's ProgressBar) and its reset countdown; then tokens by day for the
// week, today at the bottom in bold, a closed section a tap opens (levain's Accordion; the designer on L-T184); and when the record was written, saying so when it's over an hour old. Tokens by
// model are left out: two agents' limits and weeks already fill the phone's height. The records and their words:
// ../usage.ts; the server reads Omarchy's files (core/board/usage.mjs).
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, ProgressBar, ProgressRing } from '@levain/ui-react';
import { Fragment } from 'react';
import { agentsOf, dayLabel, limitsAgeText, limitsAt, percentText, resetText, tokens, agentTops, updatedText, URGENT, usageLabel, useUsage, type Usage, type UsageRecord } from '../usage';
import { HeadPopover } from './HeadPopover';

// levain's type-* classes bring their own colour and sit outside Tailwind's layers, so a text-[…] class loses to them:
// each line's colour goes inline (as levain's ProgressBar does for its value text)
const ink = (token: string) => ({ color: `var(${token})` });

/** One agent's section of the popover (exported for the markup tests). */
export function Agent({ rec, now }: { rec: UsageRecord; now: number }) {
  const limits = limitsAt(rec, now);
  const peak = Math.max(1, ...rec.days.map(d => d.tokens));
  const updated = updatedText(rec.updatedAt, now);
  const age = limitsAgeText(rec, now);
  return (
    <section data-usage-agent={rec.name} aria-label={rec.name} className="flex flex-col gap-xs">
      <div className="flex items-baseline justify-between gap-xs">
        <h3 className="type-label-sm m-0">{rec.name}</h3>
        {rec.tier && <span className="type-caption" style={ink('--color-text-faint')}>{rec.tier}</span>}
      </div>
      {rec.note && <p className="type-caption m-0" style={ink('--color-text-muted')}>{rec.note}</p>}
      {age && <p data-usage-limits-stale className="type-caption m-0" style={ink('--rm-amber')}>{age}</p>}
      {rec.help && <p data-usage-help className="type-caption m-0" style={ink('--color-text-faint')}>{rec.help}</p>}
      {limits.length > 0 && (
        // T409: two columns, so an agent's Session bar sits beside its Weekly one (both come first in every record);
        // a model's own limit (Claude's Fable Weekly) starts the next row
        <div data-usage-limits className="grid grid-cols-2 gap-x-sm gap-y-xs">
          {limits.map((l, i) => {
            const urgent = l.percent >= URGENT, reset = resetText(l.resetsAt, now);
            return (
              <div key={l.title + i} data-usage-limit={l.title} data-urgent={urgent || undefined} className="flex min-w-0 flex-col gap-3xs">
                <div className="flex items-baseline justify-between gap-xs">
                  <span className="type-caption min-w-0 truncate" style={ink('--color-text-default')}>{l.title}</span>
                  <span data-usage-percent className="type-caption tabular-nums" style={ink(urgent ? '--color-error-fg' : '--color-text-default')}>{percentText(l.percent)}</span>
                </div>
                <ProgressBar size="xs" value={l.percent * 100} tone={urgent ? 'danger' : 'default'} label={`${rec.name}, ${l.title}`} aria-valuetext={percentText(l.percent) + ' used'} />
                {reset && <span className="type-caption truncate" style={ink('--color-text-faint')}>{reset}</span>}
              </div>
            );
          })}
        </div>
      )}
      {rec.days.length > 0 && (
        <Accordion type="single">
          <AccordionItem value="days" data-usage-days className="border-b-0">
            <AccordionTrigger textSize="xs" className="py-3xs" data-usage-days-toggle>
              <span className="type-caption" style={ink('--color-text-faint')}>Tokens by day</span>
            </AccordionTrigger>
            <AccordionContent>
              <div className="flex flex-col gap-3xs">
                {rec.days.map(d => {
                  const label = dayLabel(d.date, now), today = label === 'Today';
                  return (
                    <div key={d.date} data-usage-day={d.date} data-today={today || undefined} className="flex items-center gap-xs">
                      <span className="type-caption w-10 flex-none" style={{ ...ink(today ? '--color-text-default' : '--color-text-faint'), ...(today ? { fontWeight: 600 } : {}) }}>{label}</span>
                      <ProgressBar size="xs" value={d.tokens} max={peak} label={`${label}: ${tokens(d.tokens)} tokens`} aria-valuetext={tokens(d.tokens) + ' tokens'}
                        valueLabel={<span className="inline-block w-12 text-right" style={today ? { fontWeight: 600 } : undefined}>{tokens(d.tokens)}</span>} className="flex-1" />
                    </div>
                  );
                })}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
      <p data-usage-updated data-stale={updated.stale || undefined} className="type-caption m-0" style={ink(updated.stale ? '--rm-amber' : '--color-text-faint')}>{updated.text}</p>
    </section>
  );
}

export function UsageButton() {
  const { usage, now } = useUsage();
  return <UsageView usage={usage} now={now} />;
}

/** The button and popover for given records (the tests render this). */
export function UsageView({ usage, now }: { usage: Usage | null; now: number }) {
  const agents = agentsOf(usage);
  if (!agents.length) return null;
  const tops = agentTops(usage, now);
  const urgent = tops.some(t => (t.limit?.percent ?? 0) >= URGENT);
  const icon = (
    <span data-usage-rings className="flex items-center gap-3xs">
      {tops.map(({ key, limit }) => {
        // levain's ring passes no data- attributes: the checks read each ring's data-tone, in order
        const hot = (limit?.percent ?? 0) >= URGENT;
        return <ProgressRing key={key} size="xs" value={(limit?.percent ?? 0) * 100} tone={hot ? 'danger' : 'default'} decorative className="size-4" />;
      })}
    </span>
  );
  const label = usageLabel(tops);
  return (
    <HeadPopover icon={icon} label={label} title="Usage against your limits" side="right" menu="usage" data-usage={urgent ? 'urgent' : 'ok'}>
      {agents.map(({ key, rec }, i) => (
        <Fragment key={key}>
          {i > 0 && <hr className="notify-rule" />}
          <Agent rec={rec} now={now} />
        </Fragment>
      ))}
    </HeadPopover>
  );
}
