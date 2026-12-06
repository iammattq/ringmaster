// The page's shell: levain's Cobalt Warm theme on <html>, its colours linked before anything paints (/levain/themes.css,
// levain's README "Colour before JavaScript"), its Inter type preset inlined, and dark mode set before the first paint:
// ?theme=light|dark wins (the captures use it), otherwise the viewer's own setting, followed live; and .intro on a first
// visit when motion is allowed, so the hero waits for its opening (RingIntro, T380); both are ring-intro.ts's
// OPENING_SCRIPT. The themes link carries the base path (T379: the tailnet preview's /preview/site; empty for the real site).
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/700.css';
import './globals.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { typeCss } from './levain';
import { OPENING_SCRIPT } from './ring-intro';

export const metadata: Metadata = {
  title: 'Ringmaster · Run a team of coding agents, not a wall of terminals',
  description: 'Ringmaster puts parallel Claude Code, Gemini, and Codex sessions behind one local board. A PM briefs and reviews in separate worktrees; you only step in for decisions, visual diffs, and merges.',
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
