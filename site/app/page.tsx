// ringmasterai.dev's home page (T368, T370, T413). A static page on Levain DS; the hero and Copy button are client components.
import { Ring, Wordmark } from './Brand';
import { Install } from './CopyButton';
import { RingIntro } from './RingIntro';
import { Hero } from './Hero';
import { Cluster, Stack, Tag } from './ui';

const DOCS = 'https://github.com/iammattq/ringmaster/tree/main/docs';
const REPO = 'https://github.com/iammattq/ringmaster';

export default function Home() {
  return <>
    <div className="wrap">
      <Cluster as="nav" justify="between" align="center" className="nav">
        <a href="#top" aria-label="Ringmaster"><Ring /></a>
        <Cluster gap="lg" align="center" className="links">
          <a href={DOCS}>Docs</a>
          <a className="gh" href={REPO}>GitHub</a>
        </Cluster>
      </Cluster>
    </div>

    <header className="hero" id="top">
      <Stack gap="sm" className="wrap lockup">
        <RingIntro />
        <div className="markrow"><Wordmark /><Tag variant="muted" size="sm" className="beta">Beta</Tag></div>
        <h1>Run a team of coding agents, <span className="soft">not a wall of terminals.</span></h1>
        <p className="sub">Ringmaster puts parallel Claude Code, Gemini, and Codex sessions behind one local board. A PM briefs and reviews in separate worktrees; you only step in for decisions, visual diffs, and merges.</p>
        <Install />
        <p className="small">Pre-1.0 beta · Linux &amp; macOS · Needs Claude Code, git, Node &amp; pnpm · <a href={DOCS}>Docs</a></p>
      </Stack>

      <div className="wrap">
        <Hero />
        <p className="stage-cap"><b>Try it.</b> Open the question on the board, answer it, and watch that engineer get back to work.</p>
      </div>
    </header>
  </>;
}
