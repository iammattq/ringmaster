'use client';
// The install line's Copy: its label reads "Copied" for a moment after a copy.
import { useEffect, useRef, useState } from 'react';

export const INSTALL = 'curl -fsSL https://ringmasterai.dev/install.sh | bash';

export function Install() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    const done = () => { setCopied(true); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(false), 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(INSTALL).then(done, done); else done();
  };
  return (
    <div className="install">
      <code className="mono"><span className="p">$</span>{INSTALL}</code>
      <button className="copy" onClick={copy} data-copied={copied || undefined} aria-label="Copy the install line">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" /></svg>
        <span className="copy-label">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  );
}
