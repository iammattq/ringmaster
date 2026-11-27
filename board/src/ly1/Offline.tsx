// T173: the board on a bad connection, as two levain Notices under the header (levain v0.12.0). A quiet "Offline,
// reconnecting…" (muted, a status) once the live socket has been down for OFFLINE_LINE_MS (a blip says nothing), gone
// when it's back; and an action the network lost (error, an alert with Dismiss), until it's dismissed or the next action
// goes through. The board shown stays as it was.
import { Notice } from '@levain/ui-react';
import { useEffect, useState } from 'react';
import { OFFLINE_LINE_MS, OFFLINE_TEXT } from '../connection';

/** Whether the socket has been down for OFFLINE_LINE_MS: false again the moment it's back. */
export function useOffline(connected: boolean): boolean {
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (connected) { setLong(false); return; }
    const t = setTimeout(() => setLong(true), OFFLINE_LINE_MS);
    return () => clearTimeout(t);
  }, [connected]);
  return long && !connected;
}

/** The line while offline. */
export function OfflineLine() {
  return <Notice data-offline="">{OFFLINE_TEXT}</Notice>;
}

/** An action the network lost, with Dismiss. */
export function LostLine({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  return <Notice tone="error" data-lost="" onDismiss={onDismiss}>{text}</Notice>;
}

/** Both, stacked under the header, at the page's side margins (`className`); nothing when there's neither. */
export function ConnectionNotices({ offline, lost, onDismiss, className = '' }: { offline: boolean; lost: string | null; onDismiss: () => void; className?: string }) {
  if (!offline && !lost) return null;
  return (
    <div className={'flex flex-col gap-2xs ' + className}>
      {offline && <OfflineLine />}
      {lost && <LostLine text={lost} onDismiss={onDismiss} />}
    </div>
  );
}
