// ringmasterai.dev's home page (T368, T369 copy). A static page; the hero and the Copy buttons are client components.
import { Ring, Wordmark } from './Brand';
import { Install } from './CopyButton';
import { RingIntro } from './RingIntro';
import { Hero } from './Hero';
import { Tag } from './ui';

const DOCS = 'https://github.com/iammattq/ringmaster/tree/main/docs';
const REPO = 'https://github.com/iammattq/ringmaster';

export default function Home() {
  return <>
    <div className="wrap">
      <nav className="nav">
        <a href="#top" aria-label="Ringmaster"><Ring /></a>
        <div className="links"><a href="#how">How it works</a><a href="#start">Get started</a><a href={DOCS}>Docs</a><a className="gh" href={REPO}>GitHub</a></div>
      </nav>
    </div>

    <header className="hero" id="top">
      <div className="wrap lockup">
        <RingIntro />
        <div className="markrow"><Wordmark /><span className="beta">Beta</span></div>
        <h1>Stop losing your ideas <span className="soft">in a sea of agent text.</span></h1>
        <p className="sub">Ringmaster puts every Claude Code session on your projects behind one board. A PM hands out the work, and the board shows only what needs you. We call it an AUI: an agent interface.</p>
        <Install />
        <p className="small">Ringmaster is in beta (pre-1.0). It&apos;s used every day, but expect changes and rough edges.</p>
        <p className="small">For Linux and macOS. Uses Claude Code. <a href="#start">What else it needs</a></p>
      </div>

      <div className="wrap">
        <Hero />
        <p className="stage-cap"><b>Try it.</b> Open the question on the board, answer it, and watch that engineer get back to work.</p>
      </div>
    </header>

    <div className="wrap" id="how">
      <section className="aui">
        <div className="num">01</div>
        <h2>What&apos;s an AUI? <span className="soft">An interface for your agents.</span></h2>
        <p className="lede">Run a few agents across a few projects and the questions get lost. Where was that message? What was that list Claude gave you? What did that agent want you to do again? An agent interface gives the work a shape, so you don&apos;t have to dig through scrollback.</p>
        <div className="points">
          <div><h3>Tasks, not walls of text</h3><p>Every piece of work is a card with a name, an owner and a state.</p></div>
          <div><h3>Only what needs you</h3><p>Questions, reviews and jobs only you can do. Everything else stays off your plate.</p></div>
          <div><h3>Every agent at a glance</h3><p>See who is working, who is waiting on you, and what just shipped.</p></div>
        </div>
      </section>

      <section className="team-sec">
        <div className="num">02</div>
        <h2>Meet <span className="soft">your team.</span></h2>
        <div className="team">
          <div className="role"><Ring className="r-you" /><h3>You</h3><div className="as">the designer</div><p>You bring the ideas and make the calls. Nothing merges without your word.</p></div>
          <div className="role"><Ring className="r-pm" /><h3>The PM</h3><div className="as">project manager</div><p>Turns your ideas into tasks, writes the briefs, hands them out, and merges when you say so.</p></div>
          <div className="role"><Ring className="r-eng" /><h3>The engineers</h3><div className="as">eng1, eng2, eng3…</div><p>Each engineer takes one task, works in its own git worktree, and reports back. Engineers never merge.</p></div>
          <div className="role"><Ring className="r-adv" /><h3>The Advisor</h3><div className="as">your thinking partner</div><p>Ask the Advisor anything on the board, or talk an idea through, while the PM keeps working.</p></div>
        </div>
      </section>

      <section className="chapter flip">
        <div>
          <div className="num">03</div>
          <h2>What did Claude want again? <span className="soft">Check the board.</span></h2>
          <p>When an engineer needs a call from you, the PM puts the question on your board with a recommended answer. Take the pick, choose another, or write your own. Everyone else keeps working.</p>
        </div>
        <div className="shot">
          <div className="dlg">
            <div className="meta"><span data-levain-scheme="light"><Tag variant="caution" size="sm">Decide</Tag></span>D1 · eng2 asks · holds up T2</div>
            <h3>Weekly letter: one letter, or one per artist?</h3>
            <p className="q">One letter on Friday means fewer emails.</p>
            <div className="opt pick"><span className="k">1</span>One letter on Friday<span className="rec">PM recommends</span></div>
            <div className="opt"><span className="k">2</span>A letter per artist</div>
            <div className="send">Send</div>
          </div>
        </div>
      </section>

      <section className="chapter">
        <div>
          <div className="num">04</div>
          <h2>See every change <span className="soft">before it lands.</span></h2>
          <p>Visual work shows up as a look: before and after, on a slider. Tap Good or Needs work. Engineers never merge. The PM merges when you say so, and ships releases the same way.</p>
        </div>
        <div className="shot">
          <div className="slider">
            <div className="half"><div className="sq"></div><div className="ln" style={{ width: '60%' }}></div><div className="ln" style={{ width: '40%' }}></div></div>
            <div className="half after"><div className="sq"></div><div className="ln" style={{ width: '70%' }}></div><div className="ln" style={{ width: '50%' }}></div></div>
            <span className="lbl l">Before</span><span className="lbl r">After</span>
            <div className="handle"></div>
            <div className="stamp">Merged.</div>
          </div>
        </div>
      </section>

      <section className="chapter flip">
        <div>
          <div className="num">05</div>
          <h2>Answer <span className="soft">from your phone.</span></h2>
          <p>Open your board on your phone over Tailscale. Make the call from the couch, and the team carries on at your desk.</p>
        </div>
        <div className="shot">
          <div className="phone" data-levain-scheme="dark"><div className="scr">
            <div className="pq">Weekly letter: one letter, or one per artist?<div className="o pick">1 · One letter on Friday</div><div className="o">2 · A letter per artist</div><div className="ps">Send</div></div>
          </div></div>
        </div>
      </section>

      <section className="start" id="start">
        <div className="num">06</div>
        <h2>Get started <span className="soft">in three steps.</span></h2>
        <ol className="steps">
          <li><div className="n">1</div><h3>Install</h3><p>Run the line below. If node or git is missing, the installer offers to add it.</p></li>
          <li><div className="n">2</div><h3>Set up</h3><p>The setup offers pnpm and Claude Code, adds your first project, and opens your board at <code className="mono">localhost:4777</code>.</p></li>
          <li><div className="n">3</div><h3>Hand over work</h3><p>Tell the PM what you want. The PM proposes a plan and waits for your go before any engineer starts.</p></li>
        </ol>
        <Install />
        <p className="needs">Runs on Linux with systemd, or macOS 12.3 or later with Homebrew. You&apos;ll need Claude Code, node, pnpm and git. The installer also gives your Claude Code <a href={REPO + '/blob/main/skills/ringmaster-board/SKILL.md'}>a skill that explains the board</a>.</p>
      </section>
    </div>

    <section className="close"><div className="wrap"><h2>Bring any idea. Talk it through. <span className="soft">Build the project you&apos;ve always wanted.</span></h2></div></section>

    <footer>
      <div className="wrap">
        <Ring />
        <Wordmark />
        <div className="repo mono">github.com/iammattq/ringmaster</div>
        <div className="links"><a href="#how">How it works</a><a href="#start">Get started</a><a href={DOCS}>Docs</a><a href={REPO}>GitHub</a><a href={REPO + '/blob/main/LICENSE'}>Licence</a></div>
        <p className="note">Beta: one person&apos;s working tool, shared as is. Free for personal and non-commercial use under the PolyForm Noncommercial licence.</p>
      </div>
    </footer>
  </>;
}
