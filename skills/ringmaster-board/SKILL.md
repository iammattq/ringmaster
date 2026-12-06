---
name: ringmaster-board
description: How the Ringmaster board works, for the person (the designer) who answers on it. Use when someone asks how the board works, what a column or card means, what a decide, a look or a run wants from them, what a status ring means, or how to add an idea, answer a question, compare a before and after, merge, or release. A short map that points into Ringmaster's docs/ for the detail.
---

# The Ringmaster board

Ringmaster runs a project with one Claude Code **PM** session and a team of **member** sessions. A person, the
**designer**, steers it through a web board at http://localhost:4777. The PM writes briefs, opens members, reviews and
merges; members do one task each on their own branch and never merge. The board shows only what needs the designer.

Answer from what's below, and read the linked page when someone wants more. If something here disagrees with what the
person sees on their board, believe the board and say so.

## The layout

The header has three tabs: **Work board**, **Releases** and **Metrics**. On the Work board:

- **Your work**, across the top: everything waiting on the designer, as a stack. **Show all N** spreads it out;
  **Stack** folds it again.
- **Ideas**: the left column. At its top, **Ask** (a box for a question, its threads under it), then Brainstorms,
  Studies, and **Later** (parked ideas, not approved work, folded to its count). On a computer it folds into a rail at
  the left.
- **Queued**: approved work, in order, waiting for a member.
- **In progress**: one card per member at work, its latest progress line under it, and a count like "3 / 4" (members
  working / the pool's size). The PM's own strip sits above the columns.

**Releases** lists the work that landed and isn't released yet, with earlier releases behind a filter; **Metrics**
shows each release's figures. On a phone, Your work spreads out on top and the columns sit behind tabs, one at a time.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md),
[the README's screenshots](https://github.com/iammattq/ringmaster/blob/main/README.md)

## The rings

Each card leads with a small glyph, and each column's head carries its column's glyph, so the heads are the legend.
Plain grey is normal; colour means look now.

| Glyph | Means |
|---|---|
| dashed ring | an idea (Ideas has a lightbulb on its head) |
| numbered list | queued, not started |
| three arcs, turning / still | a member working / idle |
| faint ring, one wide gap | a member that's gone silent |
| ring with a centre dot | waiting on you (amber when it blocks running work) |
| ring with a bar, red | blocked, or an alarm |
| ring with an upright bar and dot, amber | a warning, such as a release warning |
| ring with a question mark | a question you asked |
| closed ring with a check | done |

Hover a glyph, or open the card: the dialog's head names the status in words.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md)

## What each card in Your work wants

- **decide**: a question whose answer changes what gets built. It shows the PM's options, one tagged
  **Recommended**. Pick one, or answer in your own words (or both), then **Send**.
- **look**: something to see: a screenshot, a preview link, or a before and after. Answer **Good** or
  **Needs work**. Needs work always needs words saying what's wrong; it won't send without them.
- **run**: something only you can do on your own machine, such as a login or a token. It lists the commands, each with a
  copy button. Do them, then press **Done**, or say what happened. A permission prompt has **Allow** and **Deny**
  instead.
- A look made for a decide sits pinned over it as one card: give the look's verdict first (Good goes on to the decide,
  Needs work with its words sends at once), then the decide.
- An **answer** to a question you asked shows here too; **Done** puts it away.
- A **Cut** card says a version is ready to release.

Your answer rings the PM, which acts on it. Routine answers don't wait for the PM at all (see Merging below).

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md)

## The usual moves

**Ask, make a task or save an idea.** The round button at the bottom right opens the + window: one box with tabs
at the top. Type, pick a tab, send. It opens on the tab you used last.

- **Ask** asks the PM about the work (the box at the top of Ideas does too). It answers in Your work and doesn't act
  on it; once you've read the answer it folds to one line. Reply, and at your third message the thread becomes a
  brainstorm, in Brainstorms: make ideas and tasks from any answer there.
- **Task** goes straight to Queued, for the PM to brief.
- **Idea** parks it in Later. Open the idea for **Queue** (to Queued), **Assess** (the PM's first read on
  whether it's doable; the answer shows on the card), **Start** (tell the PM to start it now) or **Drop**.

Paste a screenshot to attach it. Each tab keeps its own draft through a close or a reload until it's sent; switching
to a tab with nothing in it takes what you typed along. A task or idea's chat starts with the words you filed it with.
You can also just tell the PM in its terminal. Either way it proposes the task and waits for your go before a member starts.

**Answer a decide.** Open it from Your work, read the options, pick or write, Send.

**Compare a before and after.** A look shows its After as a thumbnail. Open it: when the two images are the same
shape they open in a slider (drag across to compare); otherwise they sit side by side. The left one is labelled
**Before** (main today), or **Reference** when the work copies a design.

**Merge.** You don't merge by hand. "Merge" on a merge decide, or **Good** on a look that has a branch, runs the merge
itself: a guard, the git merge, the done line, the board. The PM hears about it afterwards. Needs work, notes on a Good,
or any other answer rings the PM, which acts on your words.

**Release.** When a version is ready, a **Cut** card appears in Your work, and the Releases tab has the next version's Release button too. Pressing
**Release** is your go; the PM tags it. A project with a deploy command gets a **Deploy** button that asks first.

More: [A day with it](https://github.com/iammattq/ringmaster/blob/main/docs/day.md),
[Commands](https://github.com/iammattq/ringmaster/blob/main/docs/commands.md)

## Members and the pool

Members are named eng1, eng2… (the pool) or by role. Each works one task in its own git worktree and window, commits as
it goes, and reports done; its latest line shows under its card in In progress. The pool's size is the settings button
at the right of the In progress head.

More: [The members and the pool](https://github.com/iammattq/ringmaster/blob/main/docs/members.md),
[Heavy jobs](https://github.com/iammattq/ringmaster/blob/main/docs/heavy-jobs.md)

## Starting and fixing

`ringmaster pm` in a project starts the PM; the board runs as a service. A board on a phone goes through Tailscale.
When something looks wrong (an old page, a refused command, a member that won't open), the troubleshooting page lists
the messages and what to do.

More: [Install](https://github.com/iammattq/ringmaster/blob/main/docs/install.md),
[Add it to a project](https://github.com/iammattq/ringmaster/blob/main/docs/projects.md),
[Connecting remotely](https://github.com/iammattq/ringmaster/blob/main/docs/remote.md),
[Troubleshooting](https://github.com/iammattq/ringmaster/blob/main/docs/troubleshooting.md),
[Layout of the repo](https://github.com/iammattq/ringmaster/blob/main/docs/layout.md)
