// The page's shell: levain's Cobalt Warm theme on <html>, its colours linked before anything paints (/levain/themes.css,
// levain's README "Colour before JavaScript"), its Inter type preset inlined, and dark mode set before the first paint:
// ?theme=light|dark wins (the captures use it), otherwise the viewer's own setting, followed live; and .intro on a first
// visit when motion is allowed, so the hero waits for its opening (RingIntro, T380); both are ringIntro.ts's
// OPENING_SCRIPT. The themes link carries the base path (T379: the tailnet preview's /preview/site; empty for the real site).
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css'; // the before's headings (D-T370back)
import '@fontsource/inter/700.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { typeCss } from './levain';
import { OPENING_SCRIPT } from './ringIntro';

export const metadata: Metadata = {
  title: 'Ringmaster · Stop losing your ideas in a sea of agent text',
  description: 'Ringmaster puts every Claude Code session on your projects behind one board. A PM hands out the work, and the board shows only what needs you. Beta.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };


export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-levain-theme="cobalt-warm" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: OPENING_SCRIPT }} />
        <link rel="stylesheet" href={`${process.env.BASE_PATH ?? ''}/levain/themes.css`} />
        <style dangerouslySetInnerHTML={{ __html: typeCss() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
